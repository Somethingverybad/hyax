"""Правила автоподтверждения возраста (Profile.allow_adult) с исключением ревью-аккаунтов сторов."""
from __future__ import annotations

from .models import Profile

REVIEW_EXACT_USERNAMES = {
    "apple_review",
    "apple_review_peer",
    "google_review",
    "google_review_peer",
    "rustore_review",
    "rustore_review_peer",
    "huawei_review",
    "appstore_review",
}

REVIEW_PREFIXES = (
    "apple_review",
    "google_review",
    "rustore_review",
    "huawei_review",
    "appstore_review",
    "play_review",
    "store_review",
)


def is_review_account(username: str | None) -> bool:
    """Возвращает True для тестовых аккаунтов модерации сторов (App Store, Google Play, RuStore).
    Для них всегда должен сохраняться режим 4+ (allow_adult=False).
    """
    u = (username or "").strip().lower()
    if not u:
        return False
    if u in REVIEW_EXACT_USERNAMES:
        return True
    if any(u.startswith(pref) for pref in REVIEW_PREFIXES):
        return True
    if "review" in u:
        return True
    return False


def confirm_non_review_accounts(*, dry_run: bool = False) -> dict:
    """Подтверждает возраст (allow_adult=True) всем живым пользователям, кроме ревью-аккаунтов,
    и гарантирует allow_adult=False у всех ревью-аккаунтов.
    """
    confirmed_usernames: list[str] = []
    skipped_reviews: list[str] = []
    reset_reviews: list[str] = []

    qs = Profile.objects.filter(is_bot=False, deactivated_at__isnull=True).order_by("created_at")
    to_confirm_ids = []
    to_reset_review_ids = []

    for p in qs:
        if is_review_account(p.username):
            if p.allow_adult:
                reset_reviews.append(p.username)
                to_reset_review_ids.append(p.id)
            else:
                skipped_reviews.append(p.username)
        else:
            if not p.allow_adult:
                confirmed_usernames.append(p.username)
                to_confirm_ids.append(p.id)

    if not dry_run:
        if to_confirm_ids:
            Profile.objects.filter(id__in=to_confirm_ids).update(allow_adult=True)
        if to_reset_review_ids:
            Profile.objects.filter(id__in=to_reset_review_ids).update(allow_adult=False)

    return {
        "dry_run": dry_run,
        "confirmed_count": len(confirmed_usernames),
        "confirmed_usernames": confirmed_usernames,
        "skipped_reviews": skipped_reviews,
        "reset_reviews": reset_reviews,
    }
