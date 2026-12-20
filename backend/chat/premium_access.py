"""Общий расчёт доступа. Оплаченный срок на Profile меняет только биллинг."""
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
