"""Общий расчёт доступа. Оплаченный срок на Profile меняет только биллинг."""
from datetime import timedelta

from django.utils import timezone


def premium_status(profile):
    now = timezone.now()
    until = getattr(profile, "premium_until", None)
    lifetime = False
    grants = getattr(profile, "premium_grants", None)
    if grants is not None and not profile._state.adding:
        for grant in grants.all():
            if not grant.active_at(now):
                continue
            if grant.expires_at is None:
                lifetime = True
                break
            if not until or grant.expires_at > until:
                until = grant.expires_at
    return {
        "is_premium": lifetime or getattr(profile, "role", "") == "premium" or bool(until and until > now),
        "premium_lifetime": lifetime,
        "premium_until": until.isoformat() if until and not lifetime else None,
    }


def is_premium_profile(profile):
    if getattr(profile, "role", "") == "premium":
        return True
    paid = getattr(profile, "premium_until", None)
    if paid and paid > timezone.now():
        return True
    return premium_status(profile)["is_premium"]


def monitoring_orders(profiles, now):
    """Пакетный поиск для всего списка. Сопоставляем заказ с текущим сроком, не по нику."""
    from django.db.models import F
    from .models import PremiumOrder

    ids = {p.pk: p.premium_until for p in profiles if p.premium_until and p.premium_until > now}
    orders = {}
    for order in (PremiumOrder.objects.filter(
            profile_id__in=list(ids), entitlement_until=F("profile__premium_until"),
            status__in=[PremiumOrder.PAID, PremiumOrder.CANCELLED])
            .only("profile_id", "buyer_id", "provider", "periodicity", "paid_at", "applied_events", "contract_id")
            .order_by("-paid_at", "-pk")):
        orders.setdefault(order.profile_id, order)
    # Старый обработчик Lava записывал paid_at и срок профиля от одного now.
    # Для месячного тарифа без продления разница составляла ровно 31 день.
    missing = ids.keys() - orders.keys()
    if missing:
        ambiguous = set()
        for order in PremiumOrder.objects.filter(
                profile_id__in=missing, entitlement_until__isnull=True,
                provider="lava", status=PremiumOrder.PAID, periodicity="MONTHLY",
                paid_at__isnull=False, last_event="payment.success").exclude(contract_id=""):
            event = order.raw_webhook
            if (not isinstance(event, dict) or event.get("eventType") != "payment.success"
                    or not order.contract_id or event.get("contractId") != order.contract_id
                    or "manual:simulated_purchase" in (order.applied_events or [])
                    or order.paid_at + timedelta(days=31) != ids[order.profile_id]):
                continue
            if order.profile_id in orders:
                ambiguous.add(order.profile_id)
            orders[order.profile_id] = order
        for pk in ambiguous:
            del orders[pk]
    return orders


def monitoring_premium(profile, orders, now):
    """Только для Мониторинга. Не отдаём почту, реквизиты, идентификаторы и сырые события."""
    sources = []
    for grant in profile.premium_grants.all():
        if grant.active_at(now):
            sources.append({"kind": grant.source, "until": grant.expires_at, "since": grant.created_at})
    if profile.role == "premium":
        sources.append({"kind": "role", "until": None})
    if profile.premium_until and profile.premium_until > now:
        order = orders.get(profile.pk)
        source = {"kind": "unknown", "until": profile.premium_until}
        if order:
            if "manual:simulated_purchase" in (order.applied_events or []):
                source.update(kind="simulation", since=order.paid_at)
            elif order.contract_id and order.paid_at:
                source.update(kind="gift" if order.buyer_id and order.buyer_id != profile.pk else "purchase",
                              provider=order.provider, period=order.periodicity, since=order.paid_at)
        sources.append(source)
    # Сначала бессрочные права, затем самые поздние сроки.
    sources.sort(key=lambda s: (s["until"] is None, s["until"] or now), reverse=True)
    return {"is_premium": bool(sources), "premium_sources": sources}
