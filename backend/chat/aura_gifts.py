"""Ауры в подарок: стиль ауры выдаётся человеку навсегда и показывается в окне подарка.

Не лимитки — без тиража и номеров (решение пользователя 06.12: «ауры будут
просто как подарки, не лимитки»). Кому что положено — GIFT_STYLES:
- premium — сам приходит подписчикам WYX Premium (неон, пиксельное пламя);
- all — всем;
- manual — только выдачей админом. Гирлянда пока manual: «попозже выдадим
  всем под новый год» — тогда переключить на all.
Подарок остаётся и после конца премиума, как лимитированные питомцы.

Выдача ленивая — при запросе подарков (клиент спрашивает при входе) и сразу
после оплаты премиума (premium.py). Надеть можно только свой стиль
(serializers.validate_aura_style), поэтому при показе чужой ауры сервер
доверяет сохранённому стилю — без запроса на каждого человека в списке.
"""
from __future__ import annotations

import logging

from django.db import IntegrityError
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AuraGift, Profile

logger = logging.getLogger(__name__)

GIFT_STYLES = {"neon": "premium", "pixel_fire": "premium", "garland": "manual"}
STYLES = ("classic",) + tuple(GIFT_STYLES)
SOURCES = ("premium", "all", "grant", "achievement")
NOTE_MAX = 300


def shown_style(style: str | None) -> str:
    """Стиль для показа другим. Старые экспериментальные (pixel, pixel_spark) и
    неизвестные — обычное пламя."""
    return style if style in GIFT_STYLES else "classic"


def owned_styles(profile: Profile) -> set[str]:
    if not profile:
        return set()
    return set(AuraGift.objects.filter(owner=profile).values_list("style", flat=True))


def give(profile: Profile, style: str, source: str = "grant", note: str = "", notify: bool = True, gifted_by: Profile | None = None) -> AuraGift:
    """Выдать стиль (уже есть — вернуть имеющийся подарок)."""
    have = AuraGift.objects.filter(owner=profile, style=style).first()
    if have:
        return have
    try:
        gift = AuraGift.objects.create(owner=profile, style=style, gifted_by=gifted_by,
                                       source=source if source in SOURCES else "grant",
                                       note=(note or "")[:NOTE_MAX])
    except IntegrityError:  # гонка двух запросов одного человека
        return AuraGift.objects.get(owner=profile, style=style)
    logger.info("aura gift: %s → %s (%s)", style, profile.username, source)
    if notify:
        from .gift_notify import notify_aura_gift
        notify_aura_gift(profile, style, gift.note)
    return gift


def auto_give(profile: Profile, notify: bool = False) -> list[AuraGift]:
    """Выдать положенное сейчас: стили «всем» и «премиум» (если подписка активна),
    а также новогоднюю гирлянду для зарегистрировавшихся до 1 января."""
    if not profile or profile.is_bot:
        return []
    from .pet_editions import DECEMBER_HOLIDAY_AURA_STYLES, DECEMBER_HOLIDAY_NOTE, is_december_holiday_eligible
    from .serializers import is_premium_profile
    modes = {"all"} | ({"premium"} if is_premium_profile(profile) else set())
    have = owned_styles(profile)
    out = []
    for style, mode in GIFT_STYLES.items():
        if mode in modes and style not in have:
            try:
                out.append(give(profile, style, source=mode, notify=notify))
                have.add(style)
            except Exception:
                logger.exception("aura gift: автовыдача %s упала", style)
    if is_december_holiday_eligible(profile):
        for style in DECEMBER_HOLIDAY_AURA_STYLES:
            if style in have or style not in GIFT_STYLES:
                continue
            try:
                out.append(give(profile, style, source="all", note=DECEMBER_HOLIDAY_NOTE, notify=notify))
                have.add(style)
            except Exception:
                logger.exception("aura gift: новогодняя автовыдача %s упала", style)
    return out


def gift_json(g: AuraGift) -> dict:
    return {"id": str(g.id), "style": g.style, "source": g.source, "note": g.note,
            "issued_at": g.issued_at.isoformat(), "seen": g.seen_at is not None}


def _me(request):
    return getattr(request.user, "profile", None)


def _push_aura_gift_ws(profile_id, gift_data: dict) -> None:
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        layer = get_channel_layer()
        if layer:
            async_to_sync(layer.group_send)(
                f"user_{profile_id}",
                {"type": "notification", "data": {"type": "aura_gift", "gift": gift_data}},
            )
    except Exception:
        logger.exception("aura gift ws push failed for user=%s", profile_id)


def _post_aura_gift_chat_message(request, sender: Profile, target: Profile, style: str, clean_note: str, chat_id: str = ""):
    """Отправляет в чат сообщение о подаренной ауре."""
    from .gift_notify import AURA_NAMES
    from .models import Chat, ChatParticipant, Message
    from .views import _notify_new_message

    chat = None
    if chat_id:
        try:
            cand = Chat.objects.filter(id=chat_id, kind__in=("direct", "group")).first()
            if cand and ChatParticipant.objects.filter(chat=cand, user=sender).exists():
                chat = cand
        except Exception:
            chat = None
    if not chat:
        sender_chats = ChatParticipant.objects.filter(user=sender, chat__kind="direct").values_list("chat_id", flat=True)
        chat = (
            Chat.objects.filter(id__in=sender_chats, kind="direct", participants=target)
            .order_by("-updated_at")
            .first()
        )
    if not chat:
        return None

    title = AURA_NAMES.get(style, style)
    text = f"🎁 @{sender.username} подарил(а) ауру «{title}»"
    if clean_note:
        text = f"{text}\n«{clean_note}»"
    msg = Message.objects.create(chat=chat, sender=sender, content=text)
    Chat.objects.filter(id=chat.id).update(updated_at=timezone.now())
    try:
        _notify_new_message(msg, sender, request)
    except Exception:
        logger.exception("aura gift chat notify failed msg=%s", msg.id)
    return msg


class AuraGiftsView(APIView):
    """GET /api/auras/gifts/?target_id=<uuid> — мои ауры-подарки (сначала выдаёт положенное)
    и каталог подарочных стилей аур для окна «Подарки»."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        if not me:
            return Response({"gifts": [], "catalog": [], "is_admin": False})
        auto_give(me)
        gifts = list(AuraGift.objects.filter(owner=me))
        have = {g.style for g in gifts}
        target_id = (request.query_params.get("target_id") or "").strip()
        target_have: set[str] | None = None
        if target_id:
            try:
                target_have = set(AuraGift.objects.filter(owner_id=target_id).values_list("style", flat=True))
            except Exception:
                target_have = set()

        from .gift_notify import AURA_NAMES
        from .serializers import is_admin_profile
        is_admin = is_admin_profile(me)
        catalog = []
        for st, mode in GIFT_STYLES.items():
            item = {
                "style": st,
                "title": AURA_NAMES.get(st, st),
                "auto": mode,
                "owned": st in have,
            }
            if target_have is not None:
                item["target_owned"] = st in target_have
            catalog.append(item)

        return Response({
            "gifts": [gift_json(g) for g in gifts],
            "catalog": catalog,
            "is_admin": is_admin,
        })


class AuraGiftAcceptView(APIView):
    """POST /api/auras/gifts/<id>/accept/ {apply?: true} — подарок показан; apply —
    надеть эту ауру."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        g = AuraGift.objects.filter(id=pk, owner=me).first() if me else None
        if not g:
            return Response({"error": "Подарок не найден"}, status=404)
        if g.seen_at is None:
            g.seen_at = timezone.now()
            g.save(update_fields=["seen_at"])
        if request.data.get("apply", True) and me.aura_style != g.style:
            me.aura_style = g.style
            me.identity_updated_at = timezone.now()   # собеседники подхватят новую ауру
            me.save(update_fields=["aura_style", "identity_updated_at"])
        return Response({"gift": gift_json(g), "aura_style": me.aura_style})


class AuraGiftGrantView(APIView):
    """POST /api/auras/gifts/grant/ {profile_id, style, note?, chat_id?, from_gift_sheet?} — выдать ауру вручную
    (только админ): гирлянда под Новый год, конкурсы, достижения, окно «Подарки»."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .serializers import is_admin_profile
        me = _me(request)
        if not me or not is_admin_profile(me):
            return Response({"error": "Только для админов"}, status=403)
        target = Profile.objects.filter(id=request.data.get("profile_id")).first()
        style = str(request.data.get("style") or "").strip()
        if not target or target.is_bot or style not in GIFT_STYLES:
            return Response({"error": "Нет такого человека или ауры"}, status=400)

        is_other = target.id != me.id
        if AuraGift.objects.filter(owner=target, style=style).exists():
            msg = f"У @{target.username} уже есть эта аура" if is_other else "У вас уже есть эта аура"
            return Response({"error": msg, "code": "already_owned"}, status=409)

        clean_note = " ".join(str(request.data.get("note") or "").split())[:200]
        chat_id = str(request.data.get("chat_id") or "").strip()
        from_gift_sheet = bool(request.data.get("from_gift_sheet") or chat_id)

        if is_other and not clean_note.startswith("От @"):
            full_note = f"От @{me.username}: {clean_note}" if clean_note else f"От @{me.username}"
        else:
            full_note = clean_note

        g = give(target, style, source="grant", note=full_note, notify=True, gifted_by=me if is_other else None)
        payload = gift_json(g)
        _push_aura_gift_ws(target.id, payload)

        chat_msg = None
        if is_other and from_gift_sheet:
            chat_msg = _post_aura_gift_chat_message(request, me, target, style, clean_note, chat_id)

        return Response({
            "gift": payload,
            "message_id": str(chat_msg.id) if chat_msg else None,
        })
