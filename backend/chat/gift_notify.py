"""Пуш-уведомления о выдаче подарков: аур, лимитированных питомцев и коллекционных карточек."""
from __future__ import annotations

import logging

from .models import Profile

logger = logging.getLogger(__name__)

AURA_NAMES = {
    "neon": "Неон",
    "pixel_fire": "Пиксельное пламя",
    "garland": "Гирлянда",
}


def _first_note_line(note: str) -> str:
    for line in (note or "").splitlines():
        clean = line.strip()
        if clean:
            return clean
    return ""


def _send_gift_push(profile: Profile | None, title: str, body: str, extra: dict[str, str], note: str = "") -> None:
    if not profile or profile.is_bot:
        return
    try:
        from .fcm import notify_profiles
        from .i18n import clip

        note_line = _first_note_line(note)
        full_body = f"{body} — {note_line}" if note_line else body
        notify_profiles([profile], title=title, body=clip(full_body, 150), extra=extra)
    except Exception:
        logger.exception("gift push failed for user=%s extra=%s", getattr(profile, "username", None), extra)


def notify_aura_gift(profile: Profile, style: str, note: str = "") -> None:
    """Отправить пуш о подаренной ауре."""
    name = AURA_NAMES.get(style, style)
    _send_gift_push(
        profile,
        title="🎁 Новый подарок в WYX",
        body=f"Тебе подарили ауру «{name}»",
        extra={"kind": "gift", "gift_kind": "aura", "style": style},
        note=note,
    )


def notify_icon_gift(profile: Profile, icon_id: str, title: str = "", serial: int = 0, note: str = "") -> None:
    """Отправить пуш о подаренной иконке приложения."""
    extra = {"kind": "gift", "gift_kind": "icon", "icon_id": icon_id}
    if serial:
        extra["serial"] = str(serial)
    name = title or icon_id
    _send_gift_push(
        profile,
        title="🎁 Новая иконка в подарок",
        body=f"Тебе подарили иконку приложения «{name}»",
        extra=extra,
        note=note,
    )


def notify_pet_gift(profile: Profile, species: str, serial: int = 0, note: str = "") -> None:
    """Отправить пуш о подаренном лимитированном питомце или украшении (acc:*)."""
    extra = {"kind": "gift", "gift_kind": "pet", "species": species}
    if serial:
        extra["serial"] = str(serial)
    if species.startswith("acc:"):
        acc_id = species[4:]
        if acc_id == "santa_hat":
            title = "🎅 Новогодний подарок в WYX"
            body = "Тебе подарили новогоднюю шапку для питомца!"
        else:
            title = "🎁 Новое украшение в подарок"
            body = "Тебе подарили украшение для питомца"
    else:
        from .pet_editions import PET_DISPLAY_NAMES
        pet_name = PET_DISPLAY_NAMES.get(species)
        title = "🎁 Новый питомец в подарок"
        body = f"Тебе подарили питомца «{pet_name}»" if pet_name else "Тебе подарили лимитированного питомца"
    _send_gift_push(
        profile,
        title=title,
        body=body,
        extra=extra,
        note=note,
    )


def notify_card_gift(profile: Profile, title: str, serial: int = 0, note: str = "") -> None:
    """Отправить пуш о выданной коллекционной карточке."""
    extra = {"kind": "gift", "gift_kind": "card"}
    if serial:
        extra["serial"] = str(serial)
    _send_gift_push(
        profile,
        title="🎁 Новая карточка в подарок",
        body=f"Тебе выдали коллекционную карточку «{title}»",
        extra=extra,
        note=note,
    )


def emit_user_event(profile: Profile, kind: str, payload: dict):
    """Создать системное событие UserEvent и отправить его по WebSocket на все активные устройства."""
    from .models import UserEvent

    ev = UserEvent.objects.create(user=profile, kind=kind, payload=payload or {})
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer

        layer = get_channel_layer()
        if layer:
            async_to_sync(layer.group_send)(
                f"user_{profile.id}",
                {
                    "type": "notification",
                    "data": {
                        "type": "user_event",
                        "event": {
                            "id": str(ev.id),
                            "kind": ev.kind,
                            "payload": ev.payload,
                            "created_at": ev.created_at.isoformat(),
                        },
                    },
                },
            )
    except Exception:
        logger.exception("user_event ws failed for user=%s kind=%s", getattr(profile, "username", None), kind)
    return ev


def notify_premium_gift(profile: Profile, from_username: str = "WYX", period: str = "1 месяц") -> None:
    """Отправить системное событие UserEvent и пуш о подаренной подписке WYX Premium."""
    payload = {"from_username": from_username, "period": period}
    ev = emit_user_event(profile, "premium_gift", payload)
    _send_gift_push(
        profile,
        title="👑 Подарок WYX Premium",
        body=f"Вам подарили WYX Premium ({period}) от @{from_username}",
        extra={"kind": "gift", "gift_kind": "premium", "id": str(ev.id), "from_username": from_username, "period": period},
    )


def effective_profile_vibe(profile: Profile) -> int:
    """Реальный вайб пользователя (с учётом режима тишины vibe_saved)."""
    from .models import VIBE_SILENT

    if getattr(profile, "vibe_saved", None) is not None:
        return int(profile.vibe_saved + (profile.vibe - VIBE_SILENT))
    return int(profile.vibe or 0)


def notify_vibe_reward(
    profile: Profile,
    *,
    points: int,
    vibe_before: int,
    vibe_after: int,
    pzd_delta: int = 0,
    subtitle: str = "",
    reason: str = "",
    friends: list[dict] | None = None,
    send_push: bool = False,
    push_title: str = "",
    push_body: str = "",
):
    """Создать скрытый UserEvent(kind='vibe_reward') для показа анимации начисления вайба.

    Старые версии клиента (<= 1469) игнорируют незнакомый kind и не вызывают ackEvent,
    поэтому анимация гарантированно дождётся обновления бандла и покажется при первом запуске.
    """
    payload = {
        "points": int(points),
        "pzd_delta": max(0, int(pzd_delta)),
        "vibe_before": int(vibe_before),
        "vibe_after": int(vibe_after),
        "subtitle": subtitle or "",
        "reason": reason or "",
        "friends": friends or [],
    }
    ev = emit_user_event(profile, "vibe_reward", payload)
    if send_push:
        _send_gift_push(
            profile,
            title=push_title or f"🎉 +{int(points)} вайба!",
            body=push_body or reason or "Вам начислен бонус вайба в WYX",
            extra={"kind": "vibe", "profile_id": str(profile.id), "event_id": str(ev.id)},
        )
    return ev
