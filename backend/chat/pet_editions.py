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

from datetime import datetime
import logging
from zoneinfo import ZoneInfo

from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Pet, PetEdition, PetUnlock, Profile

logger = logging.getLogger(__name__)

AUTO_MODES = ("premium", "all", "manual", "expedition")
SOURCES = ("premium", "all", "grant", "achievement", "buy", "gift", "expedition")
NOTE_MAX = 300
PET_DISPLAY_NAMES = {
    "misa": "Миса-Миса",
    "popoi": "Попой",
    "snowman": "Снеговик",
    "tree": "Ёлка",
    "worm": "Червяк",
    "bloodsucker": "Кровосос",
    "strawberry": "Клубничная фея",
}
ACC_DISPLAY_NAMES = {
    "santa_hat": "Новогодняя шапка",
    "bow_head": "Бантик",
    "flower": "Цветок",
    "crown": "Корона",
    "hat": "Шляпа",
    "headband": "Повязка",
    "top_hat": "Цилиндр",
    "star": "Звезда",
    "cap": "Кепка",
    "headphones": "Наушники",
    "bandana": "Бандана",
    "ushanka": "Ушанка",
    "berry_hat": "Клубничная шляпка",
    "flower_crown": "Цветочный венок",
}
HEAD_ACCESSORIES = {
    "bow_head", "flower", "crown", "hat", "headband",
    "top_hat", "star", "cap", "headphones", "bandana", "ushanka",
    "berry_hat", "flower_crown", "santa_hat",
}
SANTA_HAT_UNSUPPORTED = {"worm"}

# До 1 января 2027 00:00 МСК всем, кто успел зарегистрироваться до конца декабря,
# автоматически выдаём новогоднюю шапку, ауру «Гирлянда», ёлку и снеговика.
# С наступлением 1 января автовыдача прекращается автоматически.
NEW_YEAR_CUTOFF_MSK = datetime(2027, 1, 1, 0, 0, 0, tzinfo=ZoneInfo("Europe/Moscow"))
DECEMBER_HOLIDAY_PET_SPECIES = ("acc:santa_hat", "tree", "snowman")
DECEMBER_HOLIDAY_AURA_STYLES = ("garland",)
DECEMBER_HOLIDAY_NOTE = "Новогодний подарок WYX 🎄"


def is_december_holiday_eligible(profile: Profile | None, now=None) -> bool:
    if not profile or profile.is_bot or profile.deactivated_at is not None:
        return False
    cur = now or timezone.now()
    if cur >= NEW_YEAR_CUTOFF_MSK:
        return False
    return profile.created_at < NEW_YEAR_CUTOFF_MSK


class SoldOut(Exception):
    pass


def owned_species(profile: Profile) -> set[str]:
    if not profile:
        return set()
    return set(PetUnlock.objects.filter(owner=profile).values_list("edition__species", flat=True))


def issue(edition: PetEdition, profile: Profile, source: str = "grant", note: str = "", notify: bool = True, gifted_by: Profile | None = None) -> PetUnlock:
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
                                                  gifted_by=gifted_by,
                                                  source=source if source in SOURCES else "grant", note=(note or "")[:NOTE_MAX])
        except IntegrityError:  # гонка двух запросов одного человека
            return PetUnlock.objects.get(edition=ed, owner=profile)
        PetEdition.objects.filter(pk=ed.pk).update(issued_count=F("issued_count") + 1)
    logger.info("pet edition: %s №%s → %s (%s)", ed.species, unlock.serial, profile.username, source)
    if notify:
        from .gift_notify import notify_pet_gift
        notify_pet_gift(profile, ed.species, unlock.serial if ed.edition_size else 0, unlock.note)
    return unlock


def auto_issue(profile: Profile, notify: bool = False) -> list[PetUnlock]:
    """Выдать всё, что положено человеку сейчас: виды «всем» и «премиум» (если подписка
    активна), а также новогодние подарки для зарегистрировавшихся до 1 января."""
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
            u = issue(ed, profile, source=ed.auto, notify=notify)
            out.append(u)
            have.add(ed.species)
        except SoldOut:
            continue
        except Exception:
            logger.exception("pet edition: автовыдача %s упала", ed.species)

    if is_december_holiday_eligible(profile):
        for sp in DECEMBER_HOLIDAY_PET_SPECIES:
            if sp in have:
                continue
            ed = PetEdition.objects.filter(active=True, species=sp).first()
            if not ed or (ed.edition_size and ed.issued_count >= ed.edition_size):
                continue
            try:
                u = issue(ed, profile, source="all", note=DECEMBER_HOLIDAY_NOTE, notify=notify)
                out.append(u)
                have.add(sp)
            except SoldOut:
                continue
            except Exception:
                logger.exception("pet edition: новогодняя автовыдача %s упала", sp)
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


def pick_expedition_accessory(profile: Profile, *, rng=None) -> PetEdition | None:
    """Выбрать доступное походное украшение acc:* (auto='expedition'), которого у пользователя ещё нет."""
    import random as _random
    from django.db.models import Q
    if not profile or profile.is_bot:
        return None
    have = owned_species(profile)
    candidates = list(
        PetEdition.objects
        .filter(active=True, auto="expedition", species__startswith="acc:")
        .filter(Q(edition_size=0) | Q(issued_count__lt=F("edition_size")))
        .exclude(species__in=have)
    )
    if not candidates:
        return None
    r = rng or _random
    return r.choice(candidates)


def mint_expedition_accessory(profile: Profile, *, species: str | None = None, pet_name: str = "", mark_seen: bool = True, rng=None) -> PetUnlock | None:
    """Выдать походное украшение acc:* без дублей и в рамках тиража."""
    if not profile or profile.is_bot:
        return None
    if not species:
        picked = pick_expedition_accessory(profile, rng=rng)
        if not picked:
            return None
        species = picked.species
    if not species.startswith("acc:"):
        return None
    ed = PetEdition.objects.filter(active=True, auto="expedition", species=species).first()
    if not ed:
        return None
    if PetUnlock.objects.filter(edition=ed, owner=profile).exists():
        return None
    note = f"Принёс из похода питомец {pet_name}" if pet_name else "Найдено в походе питомца"
    try:
        u = issue(ed, profile, source="expedition", note=note, notify=False)
    except SoldOut:
        return None
    if mark_seen and u.seen_at is None:
        u.seen_at = timezone.now()
        u.save(update_fields=["seen_at"])
    return u


def pick_expedition_pet_friend(profile: Profile, *, exclude_species: str | None = None, rng=None) -> PetEdition | None:
    """Выбрать случайного платного или лимитного питомца (не acc:*), которого ещё нет у хозяина
    и у которого не кончился тираж — для редкой находки «подружился и привёл домой»."""
    import random as _random
    from django.db.models import Q
    if not profile or profile.is_bot:
        return None
    have = owned_species(profile)
    if exclude_species:
        have.add(exclude_species)
    candidates = list(
        PetEdition.objects
        .filter(active=True)
        .exclude(species__startswith="acc:")
        .filter(Q(price_pzd__gt=0) | Q(edition_size__gt=0))
        .filter(Q(edition_size=0) | Q(issued_count__lt=F("edition_size")))
        .exclude(species__in=have)
    )
    if not candidates:
        return None
    r = rng or _random
    return r.choice(candidates)


def mint_expedition_pet_friend(
    profile: Profile,
    *,
    species: str | None = None,
    pet_name: str = "",
    mark_seen: bool = True,
    rng=None,
) -> PetUnlock | None:
    """Разблокировать хозяину платного/лимитного питомца, которого привёл из похода его питомец."""
    from django.db.models import Q
    if not profile or profile.is_bot:
        return None
    if not species:
        picked = pick_expedition_pet_friend(profile, rng=rng)
        if not picked:
            return None
        species = picked.species
    if not species or species.startswith("acc:"):
        return None
    ed = (
        PetEdition.objects
        .filter(active=True, species=species)
        .filter(Q(price_pzd__gt=0) | Q(edition_size__gt=0))
        .first()
    )
    if not ed:
        return None
    if PetUnlock.objects.filter(edition=ed, owner=profile).exists():
        return None
    note = f"Подружился в походе и привёл {pet_name}" if pet_name else "Приведён из похода питомца"
    try:
        u = issue(ed, profile, source="expedition", note=note, notify=False)
    except SoldOut:
        return None
    if mark_seen and u.seen_at is None:
        u.seen_at = timezone.now()
        u.save(update_fields=["seen_at"])
    return u


def _me(request):
    return getattr(request.user, "profile", None)


class PetGiftsView(APIView):
    """GET /api/pets/gifts/ — мои лимитированные питомцы (сначала выдаёт положенное).
    Непросмотренные (seen=false) клиент показывает в окне подарка.
    Опционально ?target_id=<uuid> — добавляет target_owned для экрана «Подарки» другу."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        if not me:
            return Response({"gifts": []})
        auto_issue(me)
        unlocks = PetUnlock.objects.filter(owner=me).select_related("edition")
        have = {u.edition.species for u in unlocks}
        target_id = (request.query_params.get("target_id") or "").strip()
        target_have: set[str] | None = None
        if target_id:
            try:
                target_have = set(
                    PetUnlock.objects.filter(owner_id=target_id).values_list("edition__species", flat=True)
                )
            except Exception:
                target_have = set()
        # Витрина: сколько осталось, цена в PZD и кому положено.
        from .compat import COMPAT_MIN_BUILDS, client_supports
        from .serializers import is_admin_profile
        is_admin = is_admin_profile(me)
        supports_acc_gift = client_supports(request, COMPAT_MIN_BUILDS["pet_acc_gift"])
        supports_rpg = client_supports(request, COMPAT_MIN_BUILDS["pet_rpg"])
        show_purchases = bool(me.allow_adult) or is_admin
        editions = []
        for e in PetEdition.objects.filter(active=True):
            auto_mode = e.auto
            if not show_purchases and auto_mode == "premium":
                auto_mode = "manual"
            if not supports_rpg and auto_mode == "expedition":
                auto_mode = "manual"
            item = {
                "species": e.species,
                "edition_size": e.edition_size,
                "issued": e.issued_count,
                "price_pzd": e.price_pzd if show_purchases else 0,
                "auto": auto_mode,
                "owned": e.species in have,
            }
            if target_have is not None:
                item["target_owned"] = e.species in target_have
            editions.append(item)
        gifts_payload = []
        for u in unlocks:
            item = unlock_json(u)
            # Старые клиенты (< 1460) не умеют рисовать подарки-украшения acc:* в окне подарка
            # (показывают пустой квадрат) — скрываем модалку до обновления, оставляя сам предмет
            # доступным в гардеробе питомца.
            if u.edition.species.startswith("acc:") and not supports_acc_gift:
                item["seen"] = True
            gifts_payload.append(item)
        return Response({"gifts": gifts_payload, "editions": editions, "is_admin": is_admin})


class PetGiftAcceptView(APIView):
    """POST /api/pets/gifts/<id>/accept/ {apply?: true} — подарок показан; apply —
    сделать этот вид моим питомцем (нет питомца — завести) или надеть украшение acc:*."""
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
            if species.startswith("acc:"):
                acc_id = species[4:]
                if pet and acc_id and not (acc_id == "santa_hat" and pet.species in SANTA_HAT_UNSUPPORTED):
                    current = list(pet.accessories) if isinstance(pet.accessories, list) else []
                    if acc_id in HEAD_ACCESSORIES:
                        current = [a for a in current if a not in HEAD_ACCESSORIES]
                    if acc_id not in current:
                        current.append(acc_id)
                    pet.accessories = current
                    pet.save(update_fields=["accessories"])
            elif not pet:
                pet = Pet.objects.create(owner=me, species=species)
            elif pet.species != species:
                old_sp = pet.species
                pet.species = species
                pet.accessories = None
                pet.color = ""
                pet.save(update_fields=["species", "accessories", "color"])
                from .pet_rpg import handle_species_change
                handle_species_change(pet, old_sp, species, request=request)
        return Response({"gift": unlock_json(u), "pet": pet_json(pet, me, request=request) if pet else None})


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
        existed = PetUnlock.objects.filter(edition=ed, owner=target).exists()
        try:
            u = issue(ed, target, source="grant", note=str(request.data.get("note") or ""), gifted_by=me)
        except SoldOut:
            return Response({"error": "Тираж закончился"}, status=409)
        payload = unlock_json(u)
        if not existed:
            _push_pet_gift_ws(target.id, payload)
        return Response({"gift": payload})


def _push_pet_gift_ws(profile_id, gift_data: dict) -> None:
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        layer = get_channel_layer()
        if layer:
            async_to_sync(layer.group_send)(
                f"user_{profile_id}",
                {"type": "notification", "data": {"type": "pet_gift", "gift": gift_data}},
            )
    except Exception:
        logger.exception("pet gift ws push failed for user=%s", profile_id)


def _post_gift_chat_message(request, sender: Profile, target: Profile, species: str, serial: int, clean_note: str, chat_id: str = ""):
    """Отправляет в чат сообщение о подарке питомца."""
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
        # Ищем существующую личку между дарителем и получателем.
        sender_chats = ChatParticipant.objects.filter(user=sender, chat__kind="direct").values_list("chat_id", flat=True)
        chat = (
            Chat.objects.filter(id__in=sender_chats, kind="direct", participants=target)
            .order_by("-updated_at")
            .first()
        )
    if not chat:
        return None

    if species.startswith("acc:"):
        acc_id = species[4:]
        acc_name = ACC_DISPLAY_NAMES.get(acc_id, acc_id)
        text = f"🎁 @{sender.username} подарил(а) украшение «{acc_name}»"
    else:
        pet_name = PET_DISPLAY_NAMES.get(species, species)
        ed_obj = PetEdition.objects.filter(species=species).only("edition_size").first()
        serial_part = f" №{serial}" if (serial and (not ed_obj or ed_obj.edition_size > 0)) else ""
        text = f"🎁 @{sender.username} подарил(а) питомца «{pet_name}»{serial_part}"
    if clean_note:
        text = f"{text}\n«{clean_note}»"
    msg = Message.objects.create(chat=chat, sender=sender, content=text)
    Chat.objects.filter(id=chat.id).update(updated_at=timezone.now())
    try:
        _notify_new_message(msg, sender, request)
    except Exception:
        logger.exception("pet gift chat notify failed msg=%s", msg.id)
    return msg


class PetEditionBuyView(APIView):
    """POST /api/pets/editions/buy/ {species, target_id?, chat_id?, note?, apply?}
    Купить лимитированного питомца за PZD — себе или в подарок другу."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .gift_notify import notify_pet_gift
        from .models import PzdTransaction
        from .pets import pet_json
        from .pzd import _push_pzd_ws
        from .serializers import is_admin_profile
        from .views import sync_vibe_pzd

        me = _me(request)
        if not me or me.is_bot:
            return Response({"error": "Нет профиля"}, status=403)

        is_admin = is_admin_profile(me)
        if not me.allow_adult and not is_admin:
            return Response({"error": "Покупки недоступны в режиме 4+"}, status=403)

        species = str(request.data.get("species") or "").strip()
        target_id = str(request.data.get("target_id") or "").strip()
        chat_id = str(request.data.get("chat_id") or "").strip()
        clean_note = " ".join(str(request.data.get("note") or "").split())[:200]
        apply_self = bool(request.data.get("apply", True))
        is_gift = bool(target_id and target_id != str(me.id))
        admin_gift = bool(is_admin and request.data.get("admin_grant"))

        # Досинхронизируем PZD за вайб перед проверкой баланса.
        if not admin_gift:
            me = sync_vibe_pzd(me)

        if is_gift:
            if not admin_gift:
                from .pzd import can_gift_with_pzd
                ok_gift, days_left = can_gift_with_pzd(me)
                if not ok_gift:
                    return Response(
                        {
                            "error": f"Дарить за PZD можно через {days_left} дн. после регистрации (или сразу с WYX Premium / после пополнения PZD)",
                            "code": "account_too_new",
                            "days_left": days_left,
                        },
                        status=403,
                    )
            target = Profile.objects.filter(id=target_id, is_bot=False).first()
            if not target:
                return Response({"error": "Получатель не найден"}, status=404)
        else:
            target = me

        reincarnated_from = None
        pet_obj = None
        charged = 0
        with transaction.atomic():
            buyer = Profile.objects.select_for_update().get(pk=me.pk)
            ed = PetEdition.objects.select_for_update().filter(species=species, active=True).first()
            if not ed or (ed.species.startswith("acc:") and not admin_gift and ed.price_pzd <= 0):
                return Response({"error": "Такого предмета нет в продаже"}, status=400)
            if not admin_gift and ed.price_pzd <= 0:
                return Response({"error": "Этот предмет нельзя купить за PZD"}, status=400)

            if PetUnlock.objects.filter(edition=ed, owner=target).exists():
                is_acc = ed.species.startswith("acc:")
                if is_acc:
                    msg = f"У @{target.username} уже есть это украшение" if is_gift else "У вас уже есть это украшение"
                else:
                    msg = f"У @{target.username} уже есть этот питомец" if is_gift else "У вас уже есть этот питомец"
                return Response({"error": msg, "code": "already_owned"}, status=409)

            if ed.edition_size and ed.issued_count >= ed.edition_size:
                return Response({"error": "Тираж закончился", "code": "sold_out"}, status=409)

            bal = buyer.pzd_balance or 0
            if not admin_gift:
                price = ed.price_pzd
                if bal < price:
                    return Response(
                        {"error": f"Недостаточно PZD (нужно {price}, на балансе {bal})",
                         "code": "insufficient_pzd", "need": price, "balance": bal},
                        status=402,
                    )
                buyer.pzd_balance = bal - price
                buyer.save(update_fields=["pzd_balance"])
                charged = price

            serial = ed.issued_count + 1
            unlock_note = ""
            if is_gift:
                unlock_note = f"От @{buyer.username}: {clean_note}" if clean_note else f"От @{buyer.username}"
            unlock = PetUnlock.objects.create(
                edition=ed,
                owner=target,
                gifted_by=buyer if is_gift else None,
                serial=serial,
                source="grant" if admin_gift else ("gift" if is_gift else "buy"),
                note=unlock_note[:NOTE_MAX],
                seen_at=None if is_gift else timezone.now(),
            )
            PetEdition.objects.filter(pk=ed.pk).update(issued_count=F("issued_count") + 1)

            if charged > 0:
                PzdTransaction.objects.create(
                    user=buyer,
                    amount=-charged,
                    kind="pet_gift" if is_gift else "pet_buy",
                    meta={
                        "species": ed.species,
                        "serial": serial,
                        **({"to_username": target.username, "to_id": str(target.id)} if is_gift else {}),
                    },
                )

            if not is_gift and apply_self:
                pet_obj = Pet.objects.filter(owner=buyer).first()
                if ed.species.startswith("acc:"):
                    acc_id = ed.species[4:]
                    if pet_obj and acc_id and not (acc_id == "santa_hat" and pet_obj.species in SANTA_HAT_UNSUPPORTED):
                        current = list(pet_obj.accessories) if isinstance(pet_obj.accessories, list) else []
                        if acc_id in HEAD_ACCESSORIES:
                            current = [a for a in current if a not in HEAD_ACCESSORIES]
                        if acc_id not in current:
                            current.append(acc_id)
                        pet_obj.accessories = current
                        pet_obj.save(update_fields=["accessories"])
                elif not pet_obj:
                    pet_obj = Pet.objects.create(owner=buyer, species=ed.species)
                elif pet_obj.species != ed.species:
                    reincarnated_from = pet_obj.species
                    pet_obj.species = ed.species
                    pet_obj.accessories = None
                    pet_obj.color = ""
                    pet_obj.save(update_fields=["species", "accessories", "color"])

            new_balance = buyer.pzd_balance or 0
            new_vibe = buyer.vibe or 0

        if reincarnated_from and pet_obj:
            from .pet_rpg import handle_species_change
            handle_species_change(pet_obj, reincarnated_from, pet_obj.species, request=request)

        gift_payload = unlock_json(unlock)
        if charged > 0:
            _push_pzd_ws(me.id, new_balance, new_vibe, -charged)

        chat_msg = None
        if is_gift:
            notify_pet_gift(target, ed.species, unlock.serial if ed.edition_size else 0, unlock.note)
            _push_pet_gift_ws(target.id, gift_payload)
            chat_msg = _post_gift_chat_message(request, me, target, ed.species, unlock.serial, clean_note, chat_id)

        return Response({
            "gift": gift_payload,
            "balance": new_balance,
            "pet": pet_json(pet_obj, me, request=request) if pet_obj else None,
            "message_id": str(chat_msg.id) if chat_msg else None,
        })
