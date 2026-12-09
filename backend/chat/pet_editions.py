"""Лимитированные питомцы: пронумерованный тираж, способ выдачи, окно подарка.

Вид (PetEdition) — тираж edition_size (0 — без лимита) и как выдаётся:
- premium — сам приходит подписчикам WYX Premium, пока тираж не кончился;
- all — всем;
- manual — только выдачей (админ, позже — за достижения).
Экземпляр (PetUnlock) — номер в тираже у человека, навсегда: после конца
премиума питомец остаётся (решение пользователя 01.12: «100, остаётся навсегда»).

Автовыдача ленивая — при запросе подарков (клиент спрашивает при входе) и сразу
после оплаты премиума (premium.py): фоновых задач не нужно, а подписчики,
купившие премиум до появления вида, тоже получают.

Клиент показывает непросмотренный экземпляр в окне подарка (как коллекционные
карточки); «Принять» отмечает просмотр и делает этот вид текущим питомцем.
"""
from __future__ import annotations

import logging

from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Pet, PetEdition, PetUnlock, Profile

logger = logging.getLogger(__name__)

AUTO_MODES = ("premium", "all", "manual")
SOURCES = ("premium", "all", "grant", "achievement")
NOTE_MAX = 300


class SoldOut(Exception):
    pass


def owned_species(profile: Profile) -> set[str]:
    if not profile:
        return set()
    return set(PetUnlock.objects.filter(owner=profile).values_list("edition__species", flat=True))


def issue(edition: PetEdition, profile: Profile, source: str = "grant", note: str = "", notify: bool = True) -> PetUnlock:
    """Выдать экземпляр: номер — следующий в тираже. Уже есть — вернуть его.
    Тираж кончился — SoldOut. Номер и счётчик меняются под блокировкой вида."""
    with transaction.atomic():
        ed = PetEdition.objects.select_for_update().get(pk=edition.pk)
        have = PetUnlock.objects.filter(edition=ed, owner=profile).first()
        if have:
            return have
        if ed.edition_size and ed.issued_count >= ed.edition_size:
            raise SoldOut(ed.species)
        try:
            with transaction.atomic():
                unlock = PetUnlock.objects.create(edition=ed, owner=profile, serial=ed.issued_count + 1,
                                                  source=source if source in SOURCES else "grant", note=(note or "")[:NOTE_MAX])
        except IntegrityError:  # гонка двух запросов одного человека
            return PetUnlock.objects.get(edition=ed, owner=profile)
        PetEdition.objects.filter(pk=ed.pk).update(issued_count=F("issued_count") + 1)
    logger.info("pet edition: %s №%s → %s (%s)", ed.species, unlock.serial, profile.username, source)
    if notify:
        from .gift_notify import notify_pet_gift
        notify_pet_gift(profile, ed.species, unlock.serial, unlock.note)
    return unlock


def auto_issue(profile: Profile, notify: bool = False) -> list[PetUnlock]:
    """Выдать всё, что положено человеку сейчас: виды «всем» и «премиум» (если подписка
    активна), которых у него нет и тираж не кончился. Ошибки не роняют вызывающего."""
    if not profile or profile.is_bot:
        return []
    from .serializers import is_premium_profile
    modes = ["all"] + (["premium"] if is_premium_profile(profile) else [])
    have = owned_species(profile)
    out = []
    for ed in PetEdition.objects.filter(active=True, auto__in=modes).exclude(species__in=have):
        if ed.edition_size and ed.issued_count >= ed.edition_size:
            continue
        try:
            out.append(issue(ed, profile, source=ed.auto, notify=notify))
        except SoldOut:
            continue
        except Exception:
            logger.exception("pet edition: автовыдача %s упала", ed.species)
    return out


def unlock_json(u: PetUnlock) -> dict:
    ed = u.edition
    return {"id": str(u.id), "species": ed.species, "serial": u.serial, "edition_size": ed.edition_size,
            "source": u.source, "note": u.note, "issued_at": u.issued_at.isoformat(),
            "seen": u.seen_at is not None}


def edition_of(profile: Profile, species: str) -> dict | None:
    """«№17 / 100» для карточки питомца, если вид лимитированный и экземпляр у хозяина."""
    u = PetUnlock.objects.filter(owner=profile, edition__species=species).select_related("edition").first()
    return {"serial": u.serial, "edition_size": u.edition.edition_size} if u else None


def _me(request):
    return getattr(request.user, "profile", None)


class PetGiftsView(APIView):
    """GET /api/pets/gifts/ — мои лимитированные питомцы (сначала выдаёт положенное).
    Непросмотренные (seen=false) клиент показывает в окне подарка."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        if not me:
            return Response({"gifts": []})
        auto_issue(me)
        unlocks = PetUnlock.objects.filter(owner=me).select_related("edition")
        have = {u.edition.species for u in unlocks}
        # Витрина: сколько осталось и кому положено — чтобы показать лимитку закрытой.
        editions = [{"species": e.species, "edition_size": e.edition_size, "issued": e.issued_count,
                     "auto": e.auto, "owned": e.species in have}
                    for e in PetEdition.objects.filter(active=True)]
        return Response({"gifts": [unlock_json(u) for u in unlocks], "editions": editions})


class PetGiftAcceptView(APIView):
    """POST /api/pets/gifts/<id>/accept/ {apply?: true} — подарок показан; apply —
    сделать этот вид моим питомцем (нет питомца — завести)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        from .pets import pet_json
        me = _me(request)
        u = PetUnlock.objects.filter(id=pk, owner=me).select_related("edition").first() if me else None
        if not u:
            return Response({"error": "Подарок не найден"}, status=404)
        if u.seen_at is None:
            u.seen_at = timezone.now()
            u.save(update_fields=["seen_at"])
        pet = Pet.objects.filter(owner=me).first()
        if request.data.get("apply", True):
            species = u.edition.species
            if not pet:
                pet = Pet.objects.create(owner=me, species=species)
            elif pet.species != species:
                pet.species = species
                pet.accessories = None
                pet.color = ""
                pet.save(update_fields=["species", "accessories", "color"])
        return Response({"gift": unlock_json(u), "pet": pet_json(pet, me) if pet else None})


class PetGiftGrantView(APIView):
    """POST /api/pets/gifts/grant/ {profile_id, species, note?} — выдать экземпляр
    вручную (только админ): за достижения, конкурсы, «выборочно»."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .serializers import is_admin_profile
        me = _me(request)
        if not me or not is_admin_profile(me):
            return Response({"error": "Только для админов"}, status=403)
        target = Profile.objects.filter(id=request.data.get("profile_id")).first()
        ed = PetEdition.objects.filter(species=request.data.get("species")).first()
        if not target or target.is_bot or not ed:
            return Response({"error": "Нет такого человека или питомца"}, status=400)
        try:
            u = issue(ed, target, source="grant", note=str(request.data.get("note") or ""))
        except SoldOut:
            return Response({"error": "Тираж закончился"}, status=409)
        return Response({"gift": unlock_json(u)})
