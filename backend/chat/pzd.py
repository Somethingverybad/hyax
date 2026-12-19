"""Экономика PZD: пакеты пополнения через lava.top и начисление вайба за сообщения.

Курс: 1 PZD ≈ 10 ₽; +1 PZD автоматически за каждые 100 вайба (views.sync_vibe_pzd).
Офферы Lava задаются переменными окружения LAVA_PZD_OFFER_10 / 25 / 60 / 150.
Вебхук — общий с WYX Premium (POST /api/premium/lava/webhook/ вызывает handle_pzd_webhook).
"""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
import logging
import os
import urllib.error

from django.core.cache import cache
from django.db import models, transaction
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import ChatParticipant, Profile, PzdOrder, PzdTransaction
from .premium import CURRENCIES, EMAIL_RE, _client_ip, _create_lava_invoice, _rate_limit, _to_decimal
from .yookassa import (
    YOOKASSA_METHODS,
    create_yookassa_payment,
    fetch_yookassa_payment,
    is_yookassa_configured,
    payment_methods_catalog,
)

logger = logging.getLogger(__name__)

# Пакеты пополнения PZD в lava.top (1 PZD ≈ 10 ₽, бонус на крупных паках).
# Офферы поддерживают RUB, USD и EUR (международные карты и PayPal).
PZD_PACKS = [
    {"id": "pzd_10", "pzd": 10, "rub": 99, "usd": 1.2, "eur": 1.11, "badge": "", "env": "LAVA_PZD_OFFER_10", "default_offer": "08bd00d5-6f70-407a-b737-4f560cefc675"},
    {"id": "pzd_25", "pzd": 25, "rub": 229, "usd": 2.77, "eur": 2.56, "badge": "+9%", "env": "LAVA_PZD_OFFER_25", "default_offer": "bb7fe519-67e7-4201-926b-8de0923a37d6"},
    {"id": "pzd_60", "pzd": 60, "rub": 499, "usd": 6.04, "eur": 5.59, "badge": "+20%", "env": "LAVA_PZD_OFFER_60", "default_offer": "5097777d-7a87-437d-995c-bd12499fbda0"},
    {"id": "pzd_150", "pzd": 150, "rub": 999, "usd": 12.09, "eur": 11.19, "badge": "+50%", "env": "LAVA_PZD_OFFER_150", "default_offer": "1f77d822-b07b-4ad5-bbe5-9c382da8edf5"},
]
PZD_PACK_BY_ID = {p["id"]: p for p in PZD_PACKS}

# Вайб за общение: прогрессивная кривая (новичкам быстрее, дальше сложнее) + анти-смурф защита.
MSG_VIBE_TIERS = (
    (50, 3),      # 0..49 вайба → 3 сообщения за +1 вайб
    (150, 6),     # 50..149 → 6 сообщений
    (500, 10),    # 150..499 → 10 сообщений
    (1500, 18),   # 500..1499 → 18 сообщений
)
MSG_VIBE_MAX_STEP = 30  # 1500+ вайба → 30 сообщений
MSG_VIBE_DAILY_CAP = 10
MSG_VIBE_CHAT_DAILY_CAP = 5
MSG_VIBE_COOLDOWN_S = 3
MSG_VIBE_CHAT_KINDS = ("direct", "group", "secret")
GIFT_MIN_ACCOUNT_DAYS = 14


def msg_vibe_step_for(vibe: int) -> int:
    v = max(0, int(vibe or 0))
    for ceiling, step in MSG_VIBE_TIERS:
        if v < ceiling:
            return step
    return MSG_VIBE_MAX_STEP


def can_gift_with_pzd(profile: Profile) -> tuple[bool, int]:
    """Проверка анти-смурф для дарения другим за PZD:
    разрешено, если аккаунту ≥ 14 дней, или есть WYX Premium, или был донат PZD.
    Возвращает (allowed, days_left)."""
    from .serializers import is_premium_profile

    if not profile:
        return False, GIFT_MIN_ACCOUNT_DAYS
    if is_premium_profile(profile):
        return True, 0
    if PzdOrder.objects.filter(profile=profile, status=PzdOrder.PAID).exists():
        return True, 0
    age = timezone.now() - profile.created_at
    if age.days >= GIFT_MIN_ACCOUNT_DAYS:
        return True, 0
    return False, max(1, GIFT_MIN_ACCOUNT_DAYS - age.days)


def _env(name: str) -> str:
    return (os.getenv(name) or "").strip()


def _pack_offer(pack: dict) -> str:
    return _env(pack["env"]) or pack.get("default_offer", "")


def _push_pzd_ws(profile_id, balance: int, vibe: int, delta: int) -> None:
    try:
        if not Profile.objects.filter(id=profile_id, allow_adult=True).exists():
            return
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        layer = get_channel_layer()
        if layer:
            async_to_sync(layer.group_send)(
                f"user_{profile_id}",
                {
                    "type": "notification",
                    "data": {
                        "type": "pzd_updated",
                        "balance": balance,
                        "vibe": vibe,
                        "delta": delta,
                    },
                },
            )
    except Exception:
        logger.exception("pzd: ws push failed for user=%s", profile_id)


def award_message_vibe(chat, profile: Profile) -> bool:
    """Начисляет +1 вайб по прогрессивной кривой за сообщения в чатах с живыми людьми.
    Защита: кулдаун 3 сек, не больше +5/сутки в одном чате, не больше +10/сутки всего."""
    if not profile or profile.is_bot or not chat:
        return False
    if getattr(chat, "kind", "") not in MSG_VIBE_CHAT_KINDS:
        return False
    # Защита от накрутки в «Избранном» и диалогах с ботами.
    if chat.kind in ("direct", "secret"):
        has_human_peer = (
            ChatParticipant.objects.filter(chat=chat, user__is_bot=False)
            .exclude(user_id=profile.id)
            .exists()
        )
        if not has_human_peer:
            return False

    # Кулдаун между засчитываемыми сообщениями — от спама «а/б/в» за секунду.
    cd_key = f"vibe:msg:cd:{profile.id}"
    if not cache.add(cd_key, 1, MSG_VIBE_COOLDOWN_S):
        return False

    day = timezone.now().strftime("%Y%m%d")
    cap_key = f"vibe:msg:cap:{profile.id}:{day}"
    chat_cap_key = f"vibe:msg:chatcap:{profile.id}:{chat.id}:{day}"
    prog_key = f"vibe:msg:prog:{profile.id}"

    if int(cache.get(cap_key) or 0) >= MSG_VIBE_DAILY_CAP:
        return False
    if int(cache.get(chat_cap_key) or 0) >= MSG_VIBE_CHAT_DAILY_CAP:
        return False

    try:
        if cache.add(prog_key, 1, 86400 * 7):
            prog = 1
        else:
            prog = int(cache.incr(prog_key))
    except Exception:
        prog = int(cache.get(prog_key) or 0) + 1
        cache.set(prog_key, prog, 86400 * 7)

    step = msg_vibe_step_for(profile.vibe)
    if prog < step:
        return False

    # Списываем шаг из прогресса и проверяем суточные капы.
    cache.set(prog_key, max(0, prog - step), 86400 * 7)

    try:
        awarded = 1 if cache.add(cap_key, 1, 172800) else int(cache.incr(cap_key))
    except Exception:
        awarded = int(cache.get(cap_key) or 0) + 1
        cache.set(cap_key, awarded, 172800)
    if awarded > MSG_VIBE_DAILY_CAP:
        return False

    try:
        chat_awarded = 1 if cache.add(chat_cap_key, 1, 172800) else int(cache.incr(chat_cap_key))
    except Exception:
        chat_awarded = int(cache.get(chat_cap_key) or 0) + 1
        cache.set(chat_cap_key, chat_awarded, 172800)
    if chat_awarded > MSG_VIBE_CHAT_DAILY_CAP:
        return False

    try:
        from .views import sync_vibe_pzd
        Profile.objects.filter(id=profile.id).update(vibe=models.F("vibe") + 1)
        profile.refresh_from_db(fields=["vibe", "pzd_balance", "pzd_vibe_claimed"])
        sync_vibe_pzd(profile)
        return True
    except Exception:
        logger.exception("msg vibe: award failed for user=%s", profile.id)
        return False


class PzdPacksView(APIView):
    """GET /api/pzd/packs/ — список тарифов пополнения PZD (ЮKassa СБП / T-Pay + резервный Lava)."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = getattr(request.user, "profile", None)
        if not me or not me.allow_adult:
            return Response({"error": "Недоступно в режиме 4+"}, status=403)
        reconcile_profile_yookassa_pzd(me)
        lang = (request.query_params.get("lang") or "ru").strip().lower()[:2]
        is_ru = lang == "ru"
        has_lava = bool(_env("LAVA_API_KEY"))
        has_yookassa = is_yookassa_configured() if is_ru else False
        methods, default_method = payment_methods_catalog(yookassa_ok=has_yookassa, lava_ok=has_lava, lang=lang)
        currencies = list(CURRENCIES) if is_ru else ["USD", "EUR"]
        packs = []
        for p in PZD_PACKS:
            lava_enabled = bool(has_lava and _pack_offer(p))
            enabled = bool(has_yookassa or lava_enabled) if is_ru else lava_enabled
            packs.append({
                "id": p["id"],
                "pzd": p["pzd"],
                "rub": p["rub"],
                "usd": p["usd"],
                "eur": p["eur"],
                "badge": p["badge"],
                "enabled": enabled,
                "yookassa_enabled": has_yookassa,
                "lava_enabled": lava_enabled,
            })
        return Response({
            "packs": packs,
            "currencies": currencies,
            "providers": {"yookassa": has_yookassa, "lava": has_lava},
            "payment_methods": methods,
            "default_method": default_method,
            "any_enabled": any(p["enabled"] for p in packs),
            "msg_vibe_step": msg_vibe_step_for(me.vibe if me else 0),
            "msg_vibe_daily_cap": MSG_VIBE_DAILY_CAP,
            "msg_vibe_chat_cap": MSG_VIBE_CHAT_DAILY_CAP,
        })


def _credit_pzd_order_in_tx(order: PzdOrder, *, event_key: str, tx_kind: str, raw_data: dict) -> str:
    applied = list(order.applied_events or [])
    if event_key in applied or order.status == PzdOrder.PAID:
        return "duplicate"

    now = timezone.now()
    profile = Profile.objects.select_for_update().get(pk=order.profile_id)
    profile.pzd_balance = (profile.pzd_balance or 0) + order.pzd_amount
    profile.save(update_fields=["pzd_balance"])

    PzdTransaction.objects.create(
        user=profile,
        amount=order.pzd_amount,
        kind=tx_kind,
        meta={"order_id": str(order.id), "pack_id": order.pack_id, "amount": str(order.amount or ""), "provider": order.provider},
    )
    applied.append(event_key)
    order.status = PzdOrder.PAID
    order.paid_at = order.paid_at or now
    order.applied_events = applied[-50:]
    order.raw_webhook = raw_data
    order.save(update_fields=["status", "paid_at", "applied_events", "raw_webhook", "updated_at"])

    new_bal = profile.pzd_balance
    new_vibe = profile.vibe or 0
    delta = order.pzd_amount
    pid = profile.id
    transaction.on_commit(lambda: _push_pzd_ws(pid, new_bal, new_vibe, delta))
    logger.info("pzd credited (%s): +%s PZD to %s (order=%s)", order.provider, order.pzd_amount, profile.username, order.id)
    return "paid"


def _refund_pzd_order_in_tx(order: PzdOrder, *, event_key: str, tx_kind: str, raw_data: dict) -> str:
    applied = list(order.applied_events or [])
    if event_key in applied:
        return "duplicate"
    was_paid = order.status == PzdOrder.PAID
    applied.append(event_key)
    order.status = PzdOrder.REFUNDED
    order.applied_events = applied[-50:]
    order.raw_webhook = raw_data
    order.save(update_fields=["status", "applied_events", "raw_webhook", "updated_at"])
    if was_paid:
        profile = Profile.objects.select_for_update().get(pk=order.profile_id)
        deduct = min(profile.pzd_balance or 0, order.pzd_amount)
        if deduct > 0:
            profile.pzd_balance -= deduct
            profile.save(update_fields=["pzd_balance"])
            PzdTransaction.objects.create(
                user=profile,
                amount=-deduct,
                kind=tx_kind,
                meta={"order_id": str(order.id), "pack_id": order.pack_id, "provider": order.provider},
            )
            new_bal = profile.pzd_balance
            new_vibe = profile.vibe or 0
            pid = profile.id
            transaction.on_commit(lambda: _push_pzd_ws(pid, new_bal, new_vibe, -deduct))
    return "refunded"


def reconcile_profile_yookassa_pzd(profile: Profile | None) -> None:
    """Досинхронизация свежих PENDING-заказов ЮKassa (на случай закрытия вкладки банка без редиректа)."""
    if not profile or not is_yookassa_configured():
        return
    ck = f"yk:rec:pzd:{profile.id}"
    if cache.get(ck):
        return
    cache.set(ck, 1, 10)
    cutoff = timezone.now() - timedelta(hours=48)
    ids = list(
        PzdOrder.objects.filter(
            profile=profile,
            status=PzdOrder.PENDING,
            provider__startswith="yookassa",
            created_at__gte=cutoff,
        )
        .exclude(contract_id="")
        .order_by("-created_at")
        .values_list("id", flat=True)[:3]
    )
    for oid in ids:
        try:
            sync_yookassa_pzd_order(oid)
        except Exception:
            logger.exception("reconcile_profile_yookassa_pzd failed for order=%s", oid)


def sync_yookassa_pzd_order(order_id) -> None:
    ck = f"yk:sync:pzd:{order_id}"
    if cache.get(ck):
        return
    cache.set(ck, 1, 3)

    cand = PzdOrder.objects.filter(pk=order_id).only("id", "provider", "status", "contract_id").first()
    if not cand or cand.status != PzdOrder.PENDING or not (cand.provider or "").startswith("yookassa") or not cand.contract_id:
        return

    payment = fetch_yookassa_payment(cand.contract_id)
    if not isinstance(payment, dict):
        return
    yk_status = str(payment.get("status") or "").strip().lower()
    yk_paid = bool(payment.get("paid"))

    with transaction.atomic():
        order = PzdOrder.objects.select_for_update().filter(pk=order_id).first()
        if not order:
            return
        if yk_status == "succeeded" and yk_paid:
            _credit_pzd_order_in_tx(
                order,
                event_key=f"payment.succeeded:{order.contract_id}",
                tx_kind="yookassa_topup",
                raw_data=payment,
            )
        elif yk_status == "canceled" and order.status == PzdOrder.PENDING:
            order.status = PzdOrder.CANCELLED
            order.raw_webhook = payment
            order.save(update_fields=["status", "raw_webhook", "updated_at"])


def handle_yookassa_pzd_event(event_type: str, payment_id: str, verified_data: dict, *, refund_id: str = "") -> Response | None:
    """Обрабатывает событие ЮKassa, если payment_id относится к заказу PZD. Иначе None."""
    if not payment_id:
        return None
    with transaction.atomic():
        order = PzdOrder.objects.select_for_update().select_related("profile").filter(contract_id=payment_id).first()
        if not order:
            meta = verified_data.get("metadata") if isinstance(verified_data.get("metadata"), dict) else {}
            if meta.get("kind") == "pzd" and meta.get("order_id"):
                try:
                    order = PzdOrder.objects.select_for_update().select_related("profile").filter(pk=meta.get("order_id")).first()
                except Exception:
                    order = None
        if not order:
            return None

        if event_type == "refund.succeeded":
            res_state = _refund_pzd_order_in_tx(
                order,
                event_key=f"refund.succeeded:{refund_id or payment_id}",
                tx_kind="yookassa_refund",
                raw_data=verified_data,
            )
            return Response({"ok": True, "kind": "pzd", "status": res_state})

        real_status = str(verified_data.get("status") or "").strip().lower()
        real_paid = bool(verified_data.get("paid"))
        if real_status == "succeeded" and real_paid:
            res_state = _credit_pzd_order_in_tx(
                order,
                event_key=f"payment.succeeded:{payment_id}",
                tx_kind="yookassa_topup",
                raw_data=verified_data,
            )
            return Response({"ok": True, "kind": "pzd", "status": res_state, "pzd_amount": order.pzd_amount})

        if real_status == "canceled":
            if order.status == PzdOrder.PENDING:
                order.status = PzdOrder.CANCELLED
                order.raw_webhook = verified_data
                order.save(update_fields=["status", "raw_webhook", "updated_at"])
            return Response({"ok": True, "kind": "pzd", "status": order.status})

        order.raw_webhook = verified_data
        order.save(update_fields=["raw_webhook", "updated_at"])
        return Response({"ok": True, "kind": "pzd", "ignored": event_type})


class PzdCheckoutView(APIView):
    """POST /api/pzd/checkout/ {pack_id, email, currency?, lang?, payment_method?} — создать платёж PZD (ЮKassa СБП/T-Pay или резервный Lava)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        ip = _client_ip(request)
        if _rate_limit("pzd_checkout", ip, limit=15, window_s=60):
            return Response({"error": "Слишком много попыток, подождите минуту"}, status=429)

        me = getattr(request.user, "profile", None)
        if not me or me.is_bot:
            return Response({"error": "Профиль не найден"}, status=400)
        if not me.allow_adult:
            return Response({"error": "Покупки недоступны в режиме 4+"}, status=403)

        pack_id = str(request.data.get("pack_id") or "").strip()
        pack = PZD_PACK_BY_ID.get(pack_id)
        if not pack:
            return Response({"error": "Неизвестный пакет PZD"}, status=400)

        email = str(request.data.get("email") or "").strip()
        if not EMAIL_RE.match(email):
            return Response({"error": "Укажите корректный email для чека"}, status=400)

        currency = str(request.data.get("currency") or "RUB").strip().upper()
        if currency not in CURRENCIES:
            currency = "RUB"
        lang = str(request.data.get("lang") or "RU").strip().upper()
        if lang not in ("RU", "EN", "ES"):
            lang = "RU"

        raw_method = str(request.data.get("payment_method") or "").strip().lower()
        yk_ok = is_yookassa_configured()
        if not raw_method:
            raw_method = "sbp" if (yk_ok and currency == "RUB") else "lava"

        if raw_method in YOOKASSA_METHODS:
            if currency != "RUB":
                return Response(
                    {"error": "СБП и T-Pay доступны только в рублях (RUB). Для оплаты в USD/EUR выберите резервный способ (Lava)."},
                    status=400,
                )
            if not yk_ok:
                return Response(
                    {"error": "Оплата через ЮKassa сейчас настраивается — выберите резервный способ (Lava)"},
                    status=503,
                )
            import uuid as _uuid
            order_uuid = _uuid.uuid4()
            try:
                yk = create_yookassa_payment(
                    amount_rub=Decimal(str(pack["rub"])),
                    method=raw_method,
                    description=f"Пополнение {pack['pzd']} PZD в WYX (@{me.username})",
                    return_url=f"https://hyax.ru/profile/pzd?status=success&order_id={order_uuid}",
                    email=email,
                    metadata={
                        "kind": "pzd",
                        "order_id": str(order_uuid),
                        "pack_id": pack["id"],
                        "profile_id": str(me.id),
                        "method": raw_method,
                    },
                )
            except RuntimeError as exc:
                return Response({"error": str(exc)}, status=502)

            prov_name = f"yookassa_{raw_method}" if raw_method in ("sbp", "tpay") else "yookassa"
            order = PzdOrder.objects.create(
                id=order_uuid,
                profile=me,
                pack_id=pack["id"],
                pzd_amount=pack["pzd"],
                provider=prov_name,
                contract_id=yk["id"],
                offer_id=raw_method,
                currency="RUB",
                amount=yk["amount"],
                buyer_email=email,
                status=PzdOrder.PENDING,
                payment_url=yk["payment_url"],
            )
            return Response({
                "order_id": str(order.id),
                "payment_url": yk["payment_url"],
                "pzd_amount": pack["pzd"],
                "rub": pack["rub"],
                "provider": prov_name,
            })

        offer_id = _pack_offer(pack)
        if not offer_id or not _env("LAVA_API_KEY"):
            return Response({"error": "Этот пакет PZD пока не подключён к оплате"}, status=503)

        try:
            invoice = _create_lava_invoice(
                email=email,
                offer_id=offer_id,
                currency=currency,
                periodicity="ONE_TIME",
                lang=lang,
            )
        except urllib.error.HTTPError:
            return Response({"error": "Не удалось создать платёж, попробуйте чуть позже"}, status=502)
        except Exception:
            return Response({"error": "Платёжный сервис временно недоступен"}, status=502)

        contract_id = str(invoice.get("id") or invoice.get("contractId") or "").strip()
        payment_url = str(invoice.get("paymentUrl") or invoice.get("payment_url") or "").strip()
        if not contract_id or not payment_url:
            logger.warning("lava pzd invoice unexpected response: %s", str(invoice)[:400])
            return Response({"error": "Платёжный сервис вернул неполный ответ"}, status=502)

        fallback_amt = pack["usd"] if currency == "USD" else pack["eur"] if currency == "EUR" else pack["rub"]
        amount = _to_decimal(invoice.get("amount")) or Decimal(str(fallback_amt))
        order = PzdOrder.objects.create(
            profile=me,
            pack_id=pack["id"],
            pzd_amount=pack["pzd"],
            provider="lava",
            contract_id=contract_id,
            offer_id=offer_id,
            currency=currency,
            amount=amount,
            buyer_email=email,
            status=PzdOrder.PENDING,
            payment_url=payment_url,
        )
        return Response({
            "order_id": str(order.id),
            "payment_url": payment_url,
            "pzd_amount": pack["pzd"],
            "rub": pack["rub"],
            "provider": "lava",
        })


class PzdOrderStatusView(APIView):
    """GET /api/pzd/order/<uuid>/ — проверить статус заказа PZD после возврата из ЮKassa или Lava."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        me = getattr(request.user, "profile", None)
        order = PzdOrder.objects.filter(id=pk, profile=me).first() if me else None
        if not order:
            return Response({"error": "Заказ не найден"}, status=404)
        if order.status == PzdOrder.PENDING and (order.provider or "").startswith("yookassa"):
            sync_yookassa_pzd_order(order.id)
            order = PzdOrder.objects.filter(id=pk, profile=me).first() or order
        me.refresh_from_db(fields=["pzd_balance"])
        return Response({
            "order_id": str(order.id),
            "status": order.status,
            "provider": order.provider,
            "pzd_amount": order.pzd_amount,
            "balance": me.pzd_balance,
            "paid_at": order.paid_at.isoformat() if order.paid_at else None,
        })


def handle_pzd_webhook(event_type: str, contract_id: str, raw_data: dict) -> Response | None:
    """Обрабатывает вебхук lava.top, если contract_id относится к заказу PZD. Иначе None."""
    if not contract_id:
        return None
    with transaction.atomic():
        order = PzdOrder.objects.select_for_update().select_related("profile").filter(contract_id=contract_id).first()
        if not order:
            return None

        event_key = f"{event_type}:{contract_id}"
        applied = list(order.applied_events or [])
        now = timezone.now()

        if event_type in ("payment.success", "subscription.recurring.payment.success"):
            if event_key in applied or order.status == PzdOrder.PAID:
                return Response({"ok": True, "duplicate": True, "kind": "pzd"})

            profile = Profile.objects.select_for_update().get(pk=order.profile_id)
            profile.pzd_balance = (profile.pzd_balance or 0) + order.pzd_amount
            profile.save(update_fields=["pzd_balance"])

            PzdTransaction.objects.create(
                user=profile,
                amount=order.pzd_amount,
                kind="lava_topup",
                meta={"order_id": str(order.id), "pack_id": order.pack_id, "amount": str(order.amount or "")},
            )
            applied.append(event_key)
            order.status = PzdOrder.PAID
            order.paid_at = order.paid_at or now
            order.applied_events = applied
            order.raw_webhook = raw_data
            order.save(update_fields=["status", "paid_at", "applied_events", "raw_webhook", "updated_at"])

            new_bal = profile.pzd_balance
            new_vibe = profile.vibe or 0
            delta = order.pzd_amount
            pid = profile.id
            transaction.on_commit(lambda: _push_pzd_ws(pid, new_bal, new_vibe, delta))
            logger.info("lava pzd webhook: credited +%s PZD to %s (order=%s)", order.pzd_amount, profile.username, order.id)
            return Response({"ok": True, "kind": "pzd", "pzd_amount": order.pzd_amount})

        if event_type in ("payment.failed", "payment.cancelled"):
            order.status = PzdOrder.FAILED if "failed" in event_type else PzdOrder.CANCELLED
            order.raw_webhook = raw_data
            order.save(update_fields=["status", "raw_webhook", "updated_at"])
            return Response({"ok": True, "kind": "pzd", "status": order.status})

        if event_type in ("refund.success", "chargeback.initiated"):
            if event_key in applied:
                return Response({"ok": True, "duplicate": True, "kind": "pzd"})
            was_paid = order.status == PzdOrder.PAID
            applied.append(event_key)
            order.status = PzdOrder.REFUNDED
            order.applied_events = applied
            order.raw_webhook = raw_data
            order.save(update_fields=["status", "applied_events", "raw_webhook", "updated_at"])
            if was_paid:
                profile = Profile.objects.select_for_update().get(pk=order.profile_id)
                deduct = min(profile.pzd_balance or 0, order.pzd_amount)
                if deduct > 0:
                    profile.pzd_balance -= deduct
                    profile.save(update_fields=["pzd_balance"])
                    PzdTransaction.objects.create(
                        user=profile,
                        amount=-deduct,
                        kind="lava_refund",
                        meta={"order_id": str(order.id), "pack_id": order.pack_id},
                    )
                    new_bal = profile.pzd_balance
                    new_vibe = profile.vibe or 0
                    pid = profile.id
                    transaction.on_commit(lambda: _push_pzd_ws(pid, new_bal, new_vibe, -deduct))
            return Response({"ok": True, "kind": "pzd", "status": order.status})

        order.raw_webhook = raw_data
        order.save(update_fields=["raw_webhook", "updated_at"])
        return Response({"ok": True, "kind": "pzd", "ignored": event_type})
