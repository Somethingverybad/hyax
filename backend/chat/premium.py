"""WYX Premium: оплата подписки через lava.top и приём вебхуков.

Поток покупки (на сайте https://wyx.su/premium):
1. Пользователь вводит ник или логин WYX — GET /api/premium/lookup/?q=...
   подтверждает аккаунт (аватар + ник + текущий статус подписки).
2. Выбирает период (1 мес / 3 мес / 6 мес / год) и email для чека —
   POST /api/premium/checkout/ вызывает POST https://gate.lava.top/api/v3/invoice,
   сохраняет PremiumOrder(contract_id=..., profile=...) и отдаёт payment_url.
3. После оплаты lava.top присылает вебхук POST /api/premium/lava/webhook/
   с заголовком X-Api-Key (= LAVA_WEBHOOK_SECRET):
   - payment.success / subscription.recurring.payment.success → продлеваем
     Profile.premium_until (идемпотентно по eventType + contractId);
   - subscription.cancelled → помечаем отмену автопродления (оплаченный срок
     остаётся до конца premium_until);
   - refund.success / chargeback.initiated → отключаем premium_until.
4. После возврата с lava.top страница /premium?status=success опрашивает
   GET /api/premium/order/<uuid>/ и показывает подтверждение активации.
"""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal, InvalidOperation
import hmac
import json
import logging
import os
import re
import urllib.error
import urllib.request

from django.core.cache import cache
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import PremiumOrder, Profile
from .serializers import is_premium_profile
from .premium_notifications import deliver_purchase_notification
from .yookassa import (
    YOOKASSA_METHODS,
    create_yookassa_payment,
    fetch_yookassa_payment,
    fetch_yookassa_refund,
    is_yookassa_configured,
    is_yookassa_ip,
    payment_methods_catalog,
)

logger = logging.getLogger(__name__)

LAVA_GATE = "https://gate.lava.top"
ONE_TIME_PRODUCT_ID = "87d1503b-598f-431b-842d-c64a11ab9665"
ONE_TIME_OFFER_ID = "6cc415b1-bc64-4010-803a-3a2dea57417d"
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
CURRENCIES = ("RUB", "USD", "EUR")
PREMIUM_GIFT_VIBE = 1000

# Небольшой запас в 1–2 дня, чтобы при автопродлении не возникало «дыр».
PERIOD_DAYS: dict[str, int] = {
    "ONE_TIME": 31,
    "MONTHLY": 31,
    "PERIOD_90_DAYS": 92,
    "PERIOD_180_DAYS": 183,
    "PERIOD_YEAR": 366,
}

PLANS = [
    {"periodicity": "ONE_TIME", "months": 1, "rub": 149, "badge": "Без автопродления"},
    {"periodicity": "MONTHLY", "months": 1, "rub": 149, "badge": ""},
    {"periodicity": "PERIOD_90_DAYS", "months": 3, "rub": 400, "badge": "-11%"},
    {"periodicity": "PERIOD_180_DAYS", "months": 6, "rub": 600, "badge": "-33%"},
    {"periodicity": "PERIOD_YEAR", "months": 12, "rub": 1000, "badge": "-44%"},
]

PERIOD_ALIASES: dict[str, str] = {
    "ONE_TIME": "ONE_TIME",
    "MONTHLY": "MONTHLY",
    "MONTH": "MONTHLY",
    "1M": "MONTHLY",
    "ONE_MONTH": "MONTHLY",
    "PERIOD_90_DAYS": "PERIOD_90_DAYS",
    "90_DAYS": "PERIOD_90_DAYS",
    "QUARTERLY": "PERIOD_90_DAYS",
    "3M": "PERIOD_90_DAYS",
    "PERIOD_180_DAYS": "PERIOD_180_DAYS",
    "180_DAYS": "PERIOD_180_DAYS",
    "SEMIANNUAL": "PERIOD_180_DAYS",
    "6M": "PERIOD_180_DAYS",
    "PERIOD_YEAR": "PERIOD_YEAR",
    "YEARLY": "PERIOD_YEAR",
    "ANNUAL": "PERIOD_YEAR",
    "1Y": "PERIOD_YEAR",
    "12M": "PERIOD_YEAR",
}


def _env(name: str, default: str = "") -> str:
    return (os.getenv(name) or default).strip()


def _client_ip(request) -> str:
    fwd = request.META.get("HTTP_X_FORWARDED_FOR") or ""
    return (fwd.split(",")[0].strip() or request.META.get("REMOTE_ADDR") or "unknown")[:64]


def _rate_limit(scope: str, key: str, limit: int, window_s: int = 60) -> bool:
    """True, если лимит превышен."""
    ck = f"rl:prem:{scope}:{key}"
    cur = cache.get(ck)
    if cur is None:
        cache.set(ck, 1, window_s)
        return False
    if cur >= limit:
        return True
    try:
        cache.incr(ck)
    except Exception:
        cache.set(ck, int(cur) + 1, window_s)
    return False


def _norm_periodicity(raw: str | None) -> str:
    if not raw:
        return ""
    return PERIOD_ALIASES.get(str(raw).strip().upper(), "")


def _infer_periodicity(raw_periodicity: str | None, fallback: str | None, amount: Decimal | None, currency: str) -> str:
    p = _norm_periodicity(raw_periodicity) or _norm_periodicity(fallback)
    if p:
        return p
    if amount is not None and currency.upper() == "RUB":
        if amount >= Decimal("900"):
            return "PERIOD_YEAR"
        if amount >= Decimal("550"):
            return "PERIOD_180_DAYS"
        if amount >= Decimal("350"):
            return "PERIOD_90_DAYS"
    return "MONTHLY"


def _to_decimal(val) -> Decimal | None:
    if val is None or val == "":
        return None
    try:
        return Decimal(str(val))
    except (InvalidOperation, ValueError, TypeError):
        return None


def _find_profile_by_handle(raw: str) -> Profile | None:
    q = (raw or "").strip().lstrip("@")
    if len(q) < 2 or len(q) > 64:
        return None
    qs = Profile.objects.select_related("user").filter(is_bot=False)
    # Сначала ищем по актуальному публичному нику Profile.username (уникален),
    # чтобы старый логин user.username переименованного аккаунта не перехватывал чужой ник.
    exact = qs.filter(username__exact=q).first()
    if exact:
        return exact
    by_nick = qs.filter(username__iexact=q).first()
    if by_nick:
        return by_nick
    return qs.filter(user__username__iexact=q).first()


def _create_lava_invoice(*, email: str, offer_id: str, currency: str, periodicity: str, lang: str) -> dict:
    api_key = _env("LAVA_API_KEY")
    if not api_key:
        raise RuntimeError("Оплата временно не настроена")
    norm_lang = (lang or "ru").strip().lower()[:2]
    return_base = f"https://wyx.su/{norm_lang}/premium" if norm_lang in ("en", "ko") else "https://wyx.su/premium"
    body = {
        "email": email,
        "offerId": offer_id,
        "currency": currency,
        "periodicity": periodicity,
        "buyerLanguage": "RU" if norm_lang == "ru" else "EN",
        "successful_return_url": f"{return_base}?status=success",
        "failure_return_url": f"{return_base}?status=failed",
        "cancel_return_url": f"{return_base}?status=cancelled",
    }
    req = urllib.request.Request(
        f"{LAVA_GATE}/api/v3/invoice",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "X-Api-Key": api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:500]
        except Exception:
            pass
        logger.warning("lava invoice HTTP %s: %s", exc.code, err_body)
        raise RuntimeError(f"Платёжный шлюз отклонил запрос (HTTP {exc.code})") from exc
    except Exception as exc:
        logger.exception("lava invoice error")
        raise RuntimeError("Не удалось связаться с платёжным шлюзом") from exc


def award_premium_gift_vibe(order_id) -> bool:
    """Начислить дарителю +1000 вайба за подаренный WYX Premium (идемпотентно)."""
    from .models import VibeAdjustment
    from .views import _user_event, sync_vibe_pzd

    with transaction.atomic():
        order = (
            PremiumOrder.objects.select_for_update(of=("self",))
            .select_related("profile", "buyer")
            .filter(pk=order_id)
            .first()
        )
        if (
            not order
            or order.status != PremiumOrder.PAID
            or not order.buyer_id
            or order.buyer_id == order.profile_id
            or order.gift_vibe_awarded
        ):
            return False

        order.gift_vibe_awarded = True
        order.save(update_fields=["gift_vibe_awarded", "updated_at"])

        Profile.objects.filter(pk=order.buyer_id).update(vibe=F("vibe") + PREMIUM_GIFT_VIBE)
        VibeAdjustment.objects.create(
            admin=None,
            target_id=order.buyer_id,
            points=PREMIUM_GIFT_VIBE,
            reason=f"Подарок WYX Premium для @{order.profile.username}"[:160],
        )
        buyer = Profile.objects.get(pk=order.buyer_id)
        buyer_id = buyer.id
        new_vibe = buyer.vibe
        recipient_username = order.profile.username

        def _after_commit():
            try:
                b = Profile.objects.filter(pk=buyer_id).first()
                if b:
                    sync_vibe_pzd(b)
                    _user_event([b.id], {"type": "vibe", "vibe": b.vibe})
            except Exception:
                logger.exception("premium gift vibe post-commit failed for buyer=%s", buyer_id)

        transaction.on_commit(_after_commit)

    logger.info(
        "premium gift vibe: +%d → %s (vibe=%s, for %s, order=%s)",
        PREMIUM_GIFT_VIBE, buyer.username, new_vibe, recipient_username, order_id,
    )
    return True


def _notify_premium_change(profile: Profile) -> None:
    """Сообщаем открытым устройствам пользователя, что статус Premium обновился."""
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer

        layer = get_channel_layer()
        if not layer:
            return
        async_to_sync(layer.group_send)(
            f"user_{profile.id}",
            {
                "type": "notification",
                "data": {
                    "type": "premium_updated",
                    "is_premium": is_premium_profile(profile),
                    "premium_until": profile.premium_until.isoformat() if profile.premium_until else None,
                },
            },
        )
        logger.info("premium_updated sent to user_%s (is_premium=%s)", profile.id, is_premium_profile(profile))
    except Exception:
        logger.exception("premium_updated notify failed for %s", profile.id)


class PremiumPlansView(APIView):
    """GET /api/premium/plans/ — тарифы и доступность оплаты (ЮKassa СБП / T-Pay + резервный Lava)."""
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        me = getattr(request.user, "profile", None) if getattr(request, "user", None) and request.user.is_authenticated else None
        if me:
            reconcile_profile_yookassa_premium(me)
        lang = (request.query_params.get("lang") or "ru").strip().lower()[:2]
        is_ru = lang == "ru"
        product_id = _env("LAVA_PREMIUM_PRODUCT_ID")
        offer_id = _env("LAVA_PREMIUM_OFFER_ID")
        lava_ok = bool(_env("LAVA_API_KEY") and (offer_id or ONE_TIME_OFFER_ID))
        yookassa_ok = is_yookassa_configured() if is_ru else False
        methods, default_method = payment_methods_catalog(yookassa_ok=yookassa_ok, lava_ok=lava_ok, lang=lang)
        currencies = list(CURRENCIES) if is_ru else ["USD", "EUR"]
        direct_url = f"https://app.lava.top/products/{product_id}/{offer_id}" if (product_id and offer_id) else ""
        return Response({
            "enabled": bool(yookassa_ok or lava_ok),
            "providers": {"yookassa": yookassa_ok, "lava": lava_ok},
            "payment_methods": methods,
            "default_method": default_method,
            "currencies": currencies,
            "plans": PLANS,
            "direct_url": direct_url,
        })


class PremiumLookupView(APIView):
    """GET /api/premium/lookup/?q=<ник_или_логин> — проверить аккаунт перед оплатой."""
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        if _rate_limit("lookup", _client_ip(request), limit=30, window_s=60):
            return Response({"error": "Слишком много запросов, подождите минуту"}, status=429)
        q = request.query_params.get("q") or ""
        profile = _find_profile_by_handle(q)
        if not profile:
            return Response({"error": "Аккаунт с таким ником или логином не найден"}, status=404)
        reconcile_profile_yookassa_premium(profile)
        profile.refresh_from_db(fields=["premium_until"])
        return Response({
            "id": str(profile.id),
            "username": profile.username,
            "avatar_url": profile.avatar_url or None,
            "is_premium": is_premium_profile(profile),
            "premium_until": profile.premium_until.isoformat() if profile.premium_until else None,
        })


def _activate_premium_order_in_tx(
    order: PremiumOrder,
    *,
    event_key: str,
    event_type: str,
    raw_data: dict,
    amount: Decimal | None = None,
    currency: str = "",
    buyer_email: str = "",
    periodicity_override: str | None = None,
) -> str:
    """Активирует/продлевает WYX Premium по заказу (внутри transaction.atomic с select_for_update на order)."""
    applied = list(order.applied_events or [])
    if event_key in applied or order.status == PremiumOrder.PAID:
        return "duplicate"

    now = timezone.now()
    periodicity = periodicity_override or order.periodicity or "MONTHLY"
    days = PERIOD_DAYS.get(periodicity, 31)

    profile = Profile.objects.select_for_update().select_related("user").get(pk=order.profile_id)
    base_time = profile.premium_until if (profile.premium_until and profile.premium_until > now) else now
    profile.premium_until = base_time + timedelta(days=days)
    profile.allow_adult = True
    profile.save(update_fields=["premium_until", "allow_adult"])
    transaction.on_commit(lambda pid=profile.pk: _premium_pet_gifts(pid))

    applied.append(event_key)
    order.applied_events = applied[-50:]
    order.status = PremiumOrder.PAID
    order.periodicity = periodicity
    if amount is not None:
        order.amount = amount
    if currency:
        order.currency = currency
    if buyer_email and not order.buyer_email:
        order.buyer_email = buyer_email
    order.paid_at = now
    order.entitlement_until = profile.premium_until
    order.purchase_notified_at = None
    order.reminder_sent_at = None
    order.last_event = event_type[:64]
    order.raw_webhook = raw_data
    order.save()

    if order.buyer_id and order.buyer_id != order.profile_id and not order.gift_vibe_awarded:
        award_premium_gift_vibe(order.pk)

    transaction.on_commit(lambda p=profile: _notify_premium_change(p))
    transaction.on_commit(lambda oid=order.pk: deliver_purchase_notification(oid))
    logger.info(
        "premium activated (%s): %s until %s (%s)",
        order.provider, profile.username, profile.premium_until.isoformat(), periodicity,
    )
    return "activated"


def _revoke_premium_order_in_tx(order: PremiumOrder, *, event_type: str, raw_data: dict) -> None:
    profile = Profile.objects.select_for_update().select_related("user").get(pk=order.profile_id)
    profile.premium_until = None
    update_fields = ["premium_until"]
    if profile.role == Profile.ROLE_PREMIUM:
        profile.role = Profile.ROLE_USER
        update_fields.append("role")
    profile.save(update_fields=update_fields)

    order.status = PremiumOrder.REFUNDED
    order.last_event = event_type[:64]
    order.raw_webhook = raw_data
    order.save(update_fields=["status", "last_event", "raw_webhook", "updated_at"])
    transaction.on_commit(lambda p=profile: _notify_premium_change(p))
    logger.info("premium revoked (%s): %s (%s)", order.provider, profile.username, event_type)


def reconcile_profile_yookassa_premium(profile: Profile | None) -> None:
    """Досинхронизация свежих PENDING-заказов ЮKassa для аккаунта (если вкладку банка закрыли без редиректа)."""
    if not profile or not is_yookassa_configured():
        return
    ck = f"yk:rec:prem:{profile.id}"
    if cache.get(ck):
        return
    cache.set(ck, 1, 10)
    cutoff = timezone.now() - timedelta(hours=48)
    ids = list(
        PremiumOrder.objects.filter(
            profile=profile,
            status=PremiumOrder.PENDING,
            provider__startswith="yookassa",
            created_at__gte=cutoff,
        )
        .exclude(contract_id="")
        .order_by("-created_at")
        .values_list("id", flat=True)[:3]
    )
    for oid in ids:
        try:
            sync_yookassa_premium_order(oid)
        except Exception:
            logger.exception("reconcile_profile_yookassa_premium failed for order=%s", oid)


def sync_yookassa_premium_order(order_id) -> None:
    """Сверяет статус ожидающего заказа ЮKassa через GET /v3/payments/<id> (с защитой от частых опросов)."""
    ck = f"yk:sync:prem:{order_id}"
    if cache.get(ck):
        return
    cache.set(ck, 1, 3)

    cand = PremiumOrder.objects.filter(pk=order_id).only("id", "provider", "status", "contract_id").first()
    if not cand or cand.status != PremiumOrder.PENDING or not (cand.provider or "").startswith("yookassa") or not cand.contract_id:
        return

    payment = fetch_yookassa_payment(cand.contract_id)
    if not isinstance(payment, dict):
        return
    yk_status = str(payment.get("status") or "").strip().lower()
    yk_paid = bool(payment.get("paid"))
    amt_obj = payment.get("amount") if isinstance(payment.get("amount"), dict) else {}
    amt_dec = _to_decimal(amt_obj.get("value"))
    cur_str = str(amt_obj.get("currency") or "RUB").strip().upper()[:8]

    with transaction.atomic():
        order = PremiumOrder.objects.select_for_update().filter(pk=order_id).first()
        if not order:
            return
        if yk_status == "succeeded" and yk_paid:
            _activate_premium_order_in_tx(
                order,
                event_key=f"payment.succeeded:{order.contract_id}",
                event_type="payment.succeeded",
                raw_data=payment,
                amount=amt_dec,
                currency=cur_str,
            )
        elif yk_status == "canceled" and order.status == PremiumOrder.PENDING:
            order.status = PremiumOrder.CANCELLED
            order.last_event = "payment.canceled"
            order.raw_webhook = payment
            order.save(update_fields=["status", "last_event", "raw_webhook", "updated_at"])


class PremiumCheckoutView(APIView):
    """POST /api/premium/checkout/ — создать платёж в ЮKassa (СБП / T-Pay) или счёт в lava.top (резерв)."""
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        if _rate_limit("checkout", _client_ip(request), limit=10, window_s=60):
            return Response({"error": "Слишком много попыток, подождите минуту"}, status=429)

        d = request.data if isinstance(request.data, dict) else {}
        email = str(d.get("email") or "").strip().lower()
        if not EMAIL_RE.match(email) or len(email) > 254:
            return Response({"error": "Введите корректный email для чека"}, status=400)

        periodicity = _norm_periodicity(d.get("periodicity")) or "MONTHLY"
        if periodicity not in PERIOD_DAYS:
            return Response({"error": "Неверный период подписки"}, status=400)

        currency = str(d.get("currency") or "RUB").strip().upper()
        if currency not in CURRENCIES:
            currency = "RUB"

        lang = str(d.get("lang") or "ru").strip().lower()[:2]
        raw_method = str(d.get("payment_method") or "").strip().lower()
        yk_ok = is_yookassa_configured()
        if not raw_method:
            raw_method = "sbp" if (yk_ok and currency == "RUB") else "lava"

        # Если запрос авторизован JWT — запоминаем дарителя (buyer); получателя берём из username или самого дарителя.
        buyer_profile = None
        if getattr(request, "user", None) and request.user.is_authenticated:
            buyer_profile = getattr(request.user, "profile", None)
        if buyer_profile and not buyer_profile.allow_adult:
            return Response({"error": "Покупки недоступны в режиме 4+"}, status=403)
        profile = buyer_profile
        if not profile or d.get("username"):
            profile = _find_profile_by_handle(str(d.get("username") or ""))
        if not profile:
            return Response({"error": "Укажите существующий ник или логин WYX"}, status=404)

        if raw_method in YOOKASSA_METHODS:
            if currency != "RUB":
                return Response(
                    {"error": "СБП и T-Pay работают в рублях (RUB). Для оплаты в USD/EUR выберите резервный способ (Lava)."},
                    status=400,
                )
            if not yk_ok:
                return Response(
                    {"error": "Оплата через ЮKassa сейчас настраивается — воспользуйтесь резервным способом (Lava)"},
                    status=503,
                )
            plan_obj = next((p for p in PLANS if p["periodicity"] == periodicity), PLANS[0])
            rub_amount = Decimal(str(plan_obj["rub"]))
            months = int(plan_obj.get("months") or 1)
            period_label = "1 год" if months == 12 else f"{months} мес."
            import uuid as _uuid
            order_uuid = _uuid.uuid4()
            try:
                yk = create_yookassa_payment(
                    amount_rub=rub_amount,
                    method=raw_method,
                    description=f"WYX Premium ({period_label}) для @{profile.username}",
                    return_url=f"https://wyx.su/premium?status=success&order_id={order_uuid}",
                    email=email,
                    metadata={
                        "kind": "premium",
                        "order_id": str(order_uuid),
                        "profile_id": str(profile.id),
                        "periodicity": periodicity,
                        "method": raw_method,
                    },
                )
            except RuntimeError as exc:
                return Response({"error": str(exc)}, status=502)

            prov_name = f"yookassa_{raw_method}" if raw_method in ("sbp", "tpay") else "yookassa"
            order = PremiumOrder.objects.create(
                id=order_uuid,
                profile=profile,
                buyer=buyer_profile,
                provider=prov_name,
                contract_id=yk["id"],
                offer_id=raw_method,
                periodicity=periodicity,
                currency="RUB",
                amount=yk["amount"],
                buyer_email=email,
                status=PremiumOrder.PENDING,
                payment_url=yk["payment_url"],
            )
            return Response({
                "order_id": str(order.id),
                "contract_id": yk["id"],
                "payment_url": yk["payment_url"],
                "provider": prov_name,
            }, status=201)

        offer_id = ONE_TIME_OFFER_ID if periodicity == "ONE_TIME" else _env("LAVA_PREMIUM_OFFER_ID")
        if not offer_id or not _env("LAVA_API_KEY"):
            return Response({"error": "Оплата временно недоступна"}, status=503)

        try:
            invoice = _create_lava_invoice(
                email=email,
                offer_id=offer_id,
                currency=currency,
                periodicity=periodicity,
                lang=lang,
            )
        except RuntimeError as exc:
            return Response({"error": str(exc)}, status=502)

        contract_id = str(invoice.get("id") or invoice.get("contractId") or "").strip()
        payment_url = str(invoice.get("paymentUrl") or invoice.get("payment_url") or "").strip()
        if not contract_id or not payment_url:
            logger.warning("lava invoice unexpected response: %s", str(invoice)[:400])
            return Response({"error": "Платёжный шлюз не вернул ссылку на оплату"}, status=502)

        amount_obj = invoice.get("amountTotal") if isinstance(invoice.get("amountTotal"), dict) else None
        amount = _to_decimal((amount_obj or {}).get("amount") if amount_obj else invoice.get("amount"))

        order = PremiumOrder.objects.create(
            profile=profile,
            buyer=buyer_profile,
            provider="lava",
            contract_id=contract_id,
            offer_id=offer_id,
            periodicity=periodicity,
            currency=currency,
            amount=amount,
            buyer_email=email,
            status=PremiumOrder.PENDING,
            payment_url=payment_url,
        )
        return Response({
            "order_id": str(order.id),
            "contract_id": contract_id,
            "payment_url": payment_url,
            "provider": "lava",
        }, status=201)


class PremiumOrderStatusView(APIView):
    """GET /api/premium/order/<uuid:pk>/ — проверка статуса после возврата с оплаты."""
    permission_classes = [permissions.AllowAny]

    def get(self, request, pk):
        order = PremiumOrder.objects.select_related("profile", "profile__user").filter(id=pk).first()
        if not order:
            return Response({"error": "Заказ не найден"}, status=404)
        if order.status == PremiumOrder.PENDING and (order.provider or "").startswith("yookassa"):
            sync_yookassa_premium_order(order.id)
            order = PremiumOrder.objects.select_related("profile", "profile__user").filter(id=pk).first() or order
        p = order.profile
        return Response({
            "order_id": str(order.id),
            "status": order.status,
            "provider": order.provider,
            "periodicity": order.periodicity,
            "username": p.username,
            "is_premium": is_premium_profile(p),
            "premium_until": p.premium_until.isoformat() if p.premium_until else None,
        })


class LavaWebhookView(APIView):
    """POST /api/premium/lava/webhook/ — приём событий от lava.top.

    Проверка подлинности: заголовок X-Api-Key должен совпадать с LAVA_WEBHOOK_SECRET.
    """
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        expected = _env("LAVA_WEBHOOK_SECRET")
        got = (request.headers.get("X-Api-Key") or request.META.get("HTTP_X_API_KEY") or "").strip()
        if not expected or not got or not hmac.compare_digest(got, expected):
            logger.warning("lava webhook: invalid X-Api-Key from %s", _client_ip(request))
            return Response({"error": "Forbidden"}, status=403)

        data = request.data if isinstance(request.data, dict) else {}
        event_type = str(data.get("eventType") or data.get("event_type") or "").strip().lower()
        contract_id = str(data.get("contractId") or data.get("contract_id") or data.get("id") or "").strip()
        parent_id = str(data.get("parentContractId") or data.get("parent_contract_id") or "").strip()
        buyer = data.get("buyer") if isinstance(data.get("buyer"), dict) else {}
        buyer_email = str(buyer.get("email") or data.get("email") or "").strip().lower()
        currency = str(data.get("currency") or "RUB").strip().upper()[:8]
        amount = _to_decimal(data.get("amount"))
        raw_periodicity = data.get("periodicity")
        product = data.get("product") if isinstance(data.get("product"), dict) else {}
        direct_one_time = str(product.get("id") or data.get("productId") or "") == ONE_TIME_PRODUCT_ID

        logger.info(
            "lava webhook: event=%s contract=%s parent=%s amount=%s %s",
            event_type, contract_id[:16], parent_id[:16], amount, currency,
        )

        if not event_type:
            return Response({"ok": True, "ignored": "no eventType"})

        # Сначала проверяем, не оплата ли это пакета монет PZD (единый вебхук lava.top).
        from .pzd import handle_pzd_webhook
        pzd_resp = handle_pzd_webhook(event_type, contract_id, data)
        if pzd_resp is not None:
            return pzd_resp

        with transaction.atomic():
            order = None
            if contract_id:
                order = PremiumOrder.objects.select_for_update().select_related("profile", "profile__user").filter(contract_id=contract_id).first()
            if not order and parent_id:
                order = PremiumOrder.objects.select_for_update().select_related("profile", "profile__user").filter(contract_id=parent_id).first()
            if not order and parent_id:
                order = PremiumOrder.objects.select_for_update().select_related("profile", "profile__user").filter(parent_contract_id=parent_id).first()

            # Фолбэк для прямой покупки со страницы app.lava.top (минуя wyx.su/premium):
            # ищем профиль по привязанной почте покупателя.
            if not order and buyer_email and contract_id:
                profile = (
                    Profile.objects.select_related("user")
                    .filter(is_bot=False, email__iexact=buyer_email, email_verified_at__isnull=False)
                    .first()
                ) or (
                    Profile.objects.select_related("user")
                    .filter(is_bot=False, email__iexact=buyer_email)
                    .first()
                )
                if profile:
                    periodicity = "ONE_TIME" if direct_one_time else _infer_periodicity(raw_periodicity, None, amount, currency)
                    order = PremiumOrder.objects.create(
                        profile=profile,
                        provider="lava",
                        contract_id=contract_id,
                        parent_contract_id=parent_id,
                        offer_id=ONE_TIME_OFFER_ID if periodicity == "ONE_TIME" else _env("LAVA_PREMIUM_OFFER_ID"),
                        periodicity=periodicity,
                        currency=currency,
                        amount=amount,
                        buyer_email=buyer_email,
                        status=PremiumOrder.PENDING,
                    )

            if not order:
                logger.warning(
                    "lava webhook: order not found (event=%s contract=%s parent=%s email_present=%s)",
                    event_type, contract_id, parent_id, bool(buyer_email),
                )
                return Response({"ok": True, "unmatched": True})

            event_key = f"{event_type}:{contract_id or parent_id}"
            applied = list(order.applied_events or [])
            now = timezone.now()

            if event_type in ("payment.success", "subscription.recurring.payment.success"):
                if event_key in applied:
                    return Response({"ok": True, "duplicate": True})

                periodicity = "ONE_TIME" if direct_one_time else _infer_periodicity(raw_periodicity, order.periodicity, amount or order.amount, currency or order.currency)
                days = PERIOD_DAYS.get(periodicity, 31)

                profile = Profile.objects.select_for_update().select_related("user").get(pk=order.profile_id)
                base_time = profile.premium_until if (profile.premium_until and profile.premium_until > now) else now
                profile.premium_until = base_time + timedelta(days=days)
                # Оплата картой = совершеннолетний: покупка премиума сама подтверждает возраст 18+.
                profile.allow_adult = True
                profile.save(update_fields=["premium_until", "allow_adult"])
                # Лимитированные питомцы (Миса-Миса) и ауры-подарки для подписчиков — сразу после оплаты.
                transaction.on_commit(lambda pid=profile.pk: _premium_pet_gifts(pid))

                applied.append(event_key)
                order.applied_events = applied[-50:]
                order.status = PremiumOrder.PAID
                order.periodicity = periodicity
                if amount is not None:
                    order.amount = amount
                if currency:
                    order.currency = currency
                if buyer_email and not order.buyer_email:
                    order.buyer_email = buyer_email
                order.paid_at = now
                order.entitlement_until = profile.premium_until
                order.purchase_notified_at = None
                order.reminder_sent_at = None
                order.last_event = event_type[:64]
                order.raw_webhook = data
                order.save()

                if order.buyer_id and order.buyer_id != order.profile_id and not order.gift_vibe_awarded:
                    award_premium_gift_vibe(order.pk)

                transaction.on_commit(lambda p=profile: _notify_premium_change(p))
                transaction.on_commit(lambda oid=order.pk: deliver_purchase_notification(oid))
                logger.info(
                    "lava webhook: activated premium for %s until %s (%s)",
                    profile.username, profile.premium_until.isoformat(), periodicity,
                )
                return Response({"ok": True, "status": "activated"})

            if event_type == "subscription.cancelled":
                # Не отключаем оплаченный срок досрочно — просто фиксируем отмену автопродления.
                order.status = PremiumOrder.CANCELLED
                order.last_event = event_type[:64]
                order.raw_webhook = data
                order.save(update_fields=["status", "last_event", "raw_webhook", "updated_at"])
                return Response({"ok": True, "status": "cancelled"})

            if event_type in ("payment.failed", "subscription.recurring.payment.failed"):
                if order.status == PremiumOrder.PENDING:
                    order.status = PremiumOrder.FAILED
                order.last_event = event_type[:64]
                order.raw_webhook = data
                order.save(update_fields=["status", "last_event", "raw_webhook", "updated_at"])
                return Response({"ok": True, "status": "failed"})

            if event_type in ("refund.success", "chargeback.initiated"):
                profile = Profile.objects.select_for_update().select_related("user").get(pk=order.profile_id)
                profile.premium_until = None
                update_fields = ["premium_until"]
                if profile.role == Profile.ROLE_PREMIUM:
                    profile.role = Profile.ROLE_USER
                    update_fields.append("role")
                profile.save(update_fields=update_fields)

                order.status = PremiumOrder.REFUNDED
                order.last_event = event_type[:64]
                order.raw_webhook = data
                order.save(update_fields=["status", "last_event", "raw_webhook", "updated_at"])
                transaction.on_commit(lambda p=profile: _notify_premium_change(p))
                logger.info("lava webhook: revoked premium for %s (%s)", profile.username, event_type)
                return Response({"ok": True, "status": "refunded"})

            order.last_event = event_type[:64]
            order.raw_webhook = data
            order.save(update_fields=["last_event", "raw_webhook", "updated_at"])
            return Response({"ok": True, "ignored": event_type})


class YooKassaWebhookView(APIView):
    """POST /api/premium/yookassa/webhook/ — приём HTTP-уведомлений ЮKassa (Premium + PZD).

    Подлинность проверяется двумя слоями:
    1) сверка IP отправителя с официальными подсетями ЮKassa (предупреждение в лог);
    2) обязательный прямой запрос GET https://api.yookassa.ru/v3/payments/<id> (или /refunds/<id>)
       с серверной Basic-авторизацией shopId:secretKey перед любым изменением баланса или подписки.
    """
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        ip = _client_ip(request)
        if not is_yookassa_configured():
            logger.warning("yookassa webhook received while not configured (ip=%s)", ip)
            return Response({"error": "Not configured"}, status=503)
        if not is_yookassa_ip(ip):
            logger.warning("yookassa webhook from non-allowlisted IP %s — verifying via API", ip)

        data = request.data if isinstance(request.data, dict) else {}
        event_type = str(data.get("event") or "").strip().lower()
        obj = data.get("object") if isinstance(data.get("object"), dict) else {}
        obj_id = str(obj.get("id") or "").strip()

        if not event_type or not obj_id:
            return Response({"ok": True, "ignored": "empty"})

        if event_type == "refund.succeeded":
            verified_refund = fetch_yookassa_refund(obj_id)
            if not isinstance(verified_refund, dict) or str(verified_refund.get("status") or "").lower() != "succeeded":
                logger.warning("yookassa refund webhook verification failed for refund=%s ip=%s", obj_id, ip)
                return Response({"error": "Verification failed"}, status=400)
            payment_id = str(verified_refund.get("payment_id") or obj.get("payment_id") or "").strip()
            if not payment_id:
                return Response({"ok": True, "ignored": "no payment_id"})

            from .pzd import handle_yookassa_pzd_event
            pzd_resp = handle_yookassa_pzd_event("refund.succeeded", payment_id, verified_refund, refund_id=obj_id)
            if pzd_resp is not None:
                return pzd_resp

            with transaction.atomic():
                order = PremiumOrder.objects.select_for_update().filter(contract_id=payment_id).first()
                if not order:
                    return Response({"ok": True, "unmatched": True})
                event_key = f"refund.succeeded:{obj_id}"
                applied = list(order.applied_events or [])
                if event_key in applied:
                    return Response({"ok": True, "duplicate": True})
                applied.append(event_key)
                order.applied_events = applied[-50:]
                _revoke_premium_order_in_tx(order, event_type="refund.succeeded", raw_data=verified_refund)
                return Response({"ok": True, "status": "refunded"})

        # События платежа: payment.succeeded / payment.canceled / payment.waiting_for_capture
        verified_payment = fetch_yookassa_payment(obj_id)
        if not isinstance(verified_payment, dict):
            logger.warning("yookassa payment webhook verification failed for payment=%s ip=%s", obj_id, ip)
            return Response({"error": "Verification failed"}, status=400)

        real_status = str(verified_payment.get("status") or "").strip().lower()
        real_paid = bool(verified_payment.get("paid"))
        amt_obj = verified_payment.get("amount") if isinstance(verified_payment.get("amount"), dict) else {}
        amt_dec = _to_decimal(amt_obj.get("value"))
        cur_str = str(amt_obj.get("currency") or "RUB").strip().upper()[:8]

        from .pzd import handle_yookassa_pzd_event
        pzd_resp = handle_yookassa_pzd_event(event_type, obj_id, verified_payment)
        if pzd_resp is not None:
            return pzd_resp

        with transaction.atomic():
            order = PremiumOrder.objects.select_for_update().filter(contract_id=obj_id).first()
            if not order:
                meta = verified_payment.get("metadata") if isinstance(verified_payment.get("metadata"), dict) else {}
                meta_oid = str(meta.get("order_id") or "").strip()
                if meta_oid:
                    try:
                        order = PremiumOrder.objects.select_for_update().filter(pk=meta_oid).first()
                    except Exception:
                        order = None
            if not order:
                logger.warning("yookassa webhook: order not found payment=%s event=%s", obj_id, event_type)
                return Response({"ok": True, "unmatched": True})

            if real_status == "succeeded" and real_paid:
                res_state = _activate_premium_order_in_tx(
                    order,
                    event_key=f"payment.succeeded:{obj_id}",
                    event_type="payment.succeeded",
                    raw_data=verified_payment,
                    amount=amt_dec,
                    currency=cur_str,
                )
                return Response({"ok": True, "status": res_state})

            if real_status == "canceled":
                if order.status == PremiumOrder.PENDING:
                    order.status = PremiumOrder.CANCELLED
                order.last_event = "payment.canceled"
                order.raw_webhook = verified_payment
                order.save(update_fields=["status", "last_event", "raw_webhook", "updated_at"])
                return Response({"ok": True, "status": "cancelled"})

            order.last_event = event_type[:64]
            order.raw_webhook = verified_payment
            order.save(update_fields=["last_event", "raw_webhook", "updated_at"])
            return Response({"ok": True, "ignored": event_type})


def _premium_pet_gifts(profile_id):
    try:
        from .pet_editions import auto_issue
        auto_issue(Profile.objects.get(pk=profile_id))
    except Exception:
        logger.exception("premium: выдача лимитированных питомцев упала")
    # Ауры-подарки подписчикам (неон, пиксельное пламя) — тоже сразу.
    try:
        from .aura_gifts import auto_give
        auto_give(Profile.objects.get(pk=profile_id))
    except Exception:
        logger.exception("premium: выдача аур-подарков упала")
    # Коллекционные карточки подписчикам (открытые серии WYX Premium).
    try:
        from .collectibles import auto_issue_cards
        auto_issue_cards(Profile.objects.get(pk=profile_id))
    except Exception:
        logger.exception("premium: выдача коллекционных карточек упала")
    # Иконки приложения для WYX Premium (выдаются только если у издания auto="premium").
    try:
        from .icon_gifts import auto_give_icons
        auto_give_icons(Profile.objects.get(pk=profile_id))
    except Exception:
        logger.exception("premium: выдача иконок-подарков упала")
