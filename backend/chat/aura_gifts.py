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
    """Выдать положенное сейчас: стили «всем» и «премиум» (если подписка активна)."""
    if not profile or profile.is_bot:
        return []
    from .serializers import is_premium_profile
    modes = {"all"} | ({"premium"} if is_premium_profile(profile) else set())
    have = owned_styles(profile)
    out = []
    for style, mode in GIFT_STYLES.items():
        if mode in modes and style not in have:
            try:
                out.append(give(profile, style, source=mode, notify=notify))
            except Exception:
                logger.exception("aura gift: автовыдача %s упала", style)
    return out


def gift_json(g: AuraGift) -> dict:
    return {"id": str(g.id), "style": g.style, "source": g.source, "note": g.note,
            "issued_at": g.issued_at.isoformat(), "seen": g.seen_at is not None}


def _me(request):
    return getattr(request.user, "profile", None)


class AuraGiftsView(APIView):
    """GET /api/auras/gifts/ — мои ауры-подарки (сначала выдаёт положенное).
    Непросмотренные (seen=false) клиент показывает в окне подарка."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        if not me:
            return Response({"gifts": []})
        auto_give(me)
        return Response({"gifts": [gift_json(g) for g in AuraGift.objects.filter(owner=me)]})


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
    """POST /api/auras/gifts/grant/ {profile_id, style, note?} — выдать ауру вручную
    (только админ): гирлянда под Новый год, конкурсы, достижения."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .serializers import is_admin_profile
        me = _me(request)
        if not me or not is_admin_profile(me):
            return Response({"error": "Только для админов"}, status=403)
        target = Profile.objects.filter(id=request.data.get("profile_id")).first()
        style = request.data.get("style")
        if not target or target.is_bot or style not in GIFT_STYLES:
            return Response({"error": "Нет такого человека или ауры"}, status=400)
        return Response({"gift": gift_json(give(target, style, source="grant", note=str(request.data.get("note") or ""), gifted_by=me))})
