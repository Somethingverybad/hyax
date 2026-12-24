"""Zero-RPG система питомцев WYX «Походы и дневник» в духе Годвиля.

Ключевые правила:
- follow_owner = True: питомец следует за хозяином по открытым чатам и сам в
  обычные походы не уходит. Включение follow_owner посреди обычного похода
  досрочно сворачивает лагерь, сохраняя весь найденный лут, трофеи и опыт.
- follow_owner = False (самовыгул): питомец может сам заглянуть в активный чат
  хозяина или уйти в поход на 1,5–3 ч (до 3 авто-вылазок в сутки, когда сыт),
  плюс доступна кнопка «Отправить сейчас».
- Голодный промысел (current_level < 30): срабатывает ДАЖЕ при follow_owner=True —
  питомец сбегает на 4–6 ч, иронично костерит хозяина в дневнике и с шансом либо
  находит перекус (поднимая сытость до ~40), либо возвращается пустым и ещё злее.
  Реальный дроп PZD / карточек / украшений в голодном рейде строго 0%.
- Прогресс (rpg_level, xp, bag_tier, pockets, bond, дневник) живёт на Pet —
  сохраняется при смене вида и сбрасывается только при удалении питомца.
- Любая находка занимает слот в карманах/рюкзаке (3 → 8 слотов). Трофеи для
  хозяина (карточки auto='expedition', украшения acc:*, PZD) выдаются по
  возвращении с освобождением слота и праздничной модалкой (UserEvent 'pet_trophy').
"""
from __future__ import annotations

from datetime import datetime, timedelta
import logging
import random
import uuid
from zoneinfo import ZoneInfo

from django.core.cache import cache
from django.db import models, transaction
from django.db.models import F, Q, Sum
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .i18n import L
from .models import (
    Block,
    Chat,
    ChatParticipant,
    CollectibleCard,
    Friendship,
    Message,
    Pet,
    PetDiaryEntry,
    PetExpedition,
    Profile,
    PzdTransaction,
)
from .pet_rpg_text import (
    BAG_TIERS,
    LETTER_DELIVERIES,
    UNKNOWN_LOCATION,
    action_text,
    bag_info,
    build_bag_upgrade_text,
    build_battle_text,
    build_depart_text,
    build_encounter_text,
    build_item_found_text,
    build_item_use_text,
    build_letter_entry_texts,
    build_level_up_text,
    build_parcel_text,
    build_pet_friend_found_text,
    build_reincarnation_text,
    build_return_text,
    build_thought_text,
    build_trail_event_text,
    build_trophy_found_text,
    generate_letter_reply,
    location_info,
    norm_lang,
    pick_encounter_template,
    species_label,
)

logger = logging.getLogger(__name__)

MSK = ZoneInfo("Europe/Moscow")

# ── Баланс и лимиты ──────────────────────────────────────────────────────────
HUNGER_THRESHOLD = 30.0
HUNGER_FORAGE_LEVEL = 40.0
HUNGER_RAID_COOLDOWN = timedelta(hours=6)

NORMAL_DURATION_MIN = (90, 180)      # 1,5–3 часа
HUNGER_DURATION_MIN = (240, 360)     # 4–6 часов
STEP_INTERVAL_MIN = (22, 36)         # шаг дневника каждые ~25–35 мин
MAX_STEPS_PER_TRIP = 8
THOUGHT_INTERVAL = timedelta(minutes=2)  # спокойные мысли в дневнике раз в 2 минуты
DIARY_WINDOW = 20  # Все типы записей вместе. История находок запрашивается отдельно.

AUTO_EXPEDITIONS_DAILY_CAP = 3
MANUAL_EXPEDITIONS_DAILY_CAP = 12
AUTO_START_CHANCE = 0.42             # шанс авто-старта в ежечасном тике (сытый самовыгул)

# Экономика PZD и дропа
PZD_WEEKLY_CAP = 3                   # жёсткий кап PZD в неделю на аккаунт
PZD_MIN_CARE_LEVEL = 65.0            # PZD падает только при хорошем уходе
PZD_STEP_BASE_CHANCE = 0.014         # ~5–6% за полный сытый поход из 4 шагов
PET_FRIEND_MIN_CARE_LEVEL = 65.0     # привести нового друга может только ухоженный питомец
PET_FRIEND_STEP_BASE_CHANCE = 0.004  # ~1,6% за сытый поход (до ~3,5% при макс. удаче)
PET_FRIEND_STEP_MAX_CHANCE = 0.009
PET_FRIEND_COOLDOWN_DAYS = 14        # не чаще 1 нового питомца из похода раз в 14 дней
CARD_STEP_BASE_CHANCE = 0.06
ACC_STEP_BASE_CHANCE = 0.05
BAG_UPGRADE_STEP_CHANCE = 0.07
ENCOUNTER_STEP_CHANCE = 0.30

# Шкала «Внимание / Связь» (бесплатная, без покупки за PZD)
BOND_MAX = 100
BOND_CARE_OWNER = 25
BOND_CARE_GUEST = 10
BOND_MSG_GAIN = 3
BOND_MSG_COOLDOWN_S = 60
BOND_MSG_DAILY_CAP = 30

PARCEL_BOND_COST = 20
PARCEL_MAX_PER_TRIP = 3
PARCEL_CARE_GAIN = 18.0
PARCEL_LUCK_GAIN = 0.15
PARCEL_XP_GAIN = 8

LETTER_BOND_COST = 15
LETTER_MAX_PER_TRIP = 5
LETTER_LUCK_GAIN = 0.06
LETTER_XP_GAIN = 10
LETTER_TEXT_MAX = 160

# Тихие ночные часы для RPG-пушей (23:00–08:00 МСК)
QUIET_START_HOUR = 23
QUIET_END_HOUR = 8
RPG_PUSH_COOLDOWN = timedelta(hours=2)


# ── Вспомогательные функции ──────────────────────────────────────────────────

def xp_for_next_level(level: int) -> int:
    lv = max(1, int(level or 1))
    return 100 + (lv - 1) * 45


def pocket_capacity(pet: Pet) -> int:
    return int(bag_info(pet.bag_tier)["slots"])


def _msk_day_key(now=None) -> str:
    cur = (now or timezone.now()).astimezone(MSK)
    return cur.strftime("%Y%m%d")


def _iso_week_key(now=None) -> str:
    cur = (now or timezone.now()).astimezone(MSK)
    iso = cur.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def _iso_week_start(now=None) -> datetime:
    cur = (now or timezone.now()).astimezone(MSK)
    monday = (cur - timedelta(days=cur.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return monday


def is_quiet_hours(now=None) -> bool:
    cur = (now or timezone.now()).astimezone(MSK)
    return cur.hour >= QUIET_START_HOUR or cur.hour < QUIET_END_HOUR


def owner_lang(pet: Pet) -> str:
    return norm_lang(getattr(pet.owner, "language", "") if pet.owner_id else "ru")


def pet_display_name(pet: Pet, lang: str = "ru") -> str:
    return pet.name or species_label(pet.species, lang)


def _entry_text_for(entry: PetDiaryEntry, lang: str) -> str:
    texts = entry.texts if isinstance(entry.texts, dict) else {}
    return texts.get(lang) or texts.get("ru") or entry.text


def _diary(pet):
    return PetDiaryEntry.objects.filter(pet=pet).order_by("-created_at", "-id")


def _trim_diary(pet):
    # Первые 20 — вместе с находками.
    window = _diary(pet).values("pk")[:DIARY_WINDOW]
    PetDiaryEntry.objects.filter(pet=pet, in_history=False).exclude(pk__in=window).delete()


def _add_diary(
    pet: Pet,
    kind: str,
    texts: dict[str, str],
    *,
    exp: PetExpedition | None = None,
    location_id: str = "",
    meta: dict | None = None,
    created_at=None,
    item=None,
) -> PetDiaryEntry:
    # Сохраняем факты (опыт, участники, текст письма) и добавляем реплику к той же записи.
    info = meta or {}
    action = kind
    if kind == "battle":
        action = "battle_win" if info.get("won") else "battle_loss"
    elif kind == "item_use":
        action = info.get("action")
    elif kind == "loot":
        action = "friend" if info.get("trophy_kind") == "trophy_pet" else "trophy" if info.get("trophy_kind") else "find"

    remark = action_text(pet, action, item)
    if item and kind in ("battle", "letter", "encounter"):
        remark = action_text(pet, "find", item, specific_only=True) or remark
    if remark:
        if action == "find" and not info.get("evicted"):
            texts = remark
        else:
            texts = {lang: f"{text} {remark[lang]}" for lang, text in texts.items()}
    lang = owner_lang(pet)
    primary = texts.get(lang) or texts.get("ru") or next(iter(texts.values()), "")
    keep = kind in ("loot", "bag_upgrade") or (
        kind in ("encounter", "battle") and bool(info.get("item_code") or info.get("action") == "trade")
    )
    if kind in ("return", "recall", "hunger_return"):
        keep = any(t.get("kind") == "pet" for t in info.get("trophies", []))
    entry = PetDiaryEntry.objects.create(
        pet=pet, in_history=keep,
        expedition=exp,
        kind=kind,
        species=pet.species,
        location_id=location_id or (exp.location_id if exp else ""),
        text=primary,
        texts=texts,
        meta=meta or {},
        created_at=created_at or timezone.now(),
    )
    _trim_diary(pet)
    return entry


def _push_pet_rpg_ws(pet: Pet, extra: dict | None = None) -> None:
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        from .pets import pet_json

        layer = get_channel_layer()
        if not layer:
            return
        data = {
            "type": "pet_rpg",
            "pet": pet_json(pet, pet.owner, include_rpg=True),
            **(extra or {}),
        }
        async_to_sync(layer.group_send)(f"user_{pet.owner_id}", {"type": "notification", "data": data})
    except Exception:
        logger.exception("pet_rpg: ws push failed for pet=%s", pet.id)


def _maybe_send_rpg_push(
    pet: Pet,
    *,
    title,
    body,
    kind: str,
    now=None,
    require_offline: bool = False,
    bypass_cooldown: bool = False,
) -> bool:
    """Отправка пуша о походе с учётом notify_pet, ночных часов и анти-спама."""
    from .fcm import notify_profiles
    from .presence import is_online

    now = now or timezone.now()
    owner = pet.owner
    if not owner or owner.is_bot or owner.deactivated_at is not None:
        return False
    if not owner.notify_pet:
        return False
    if is_quiet_hours(now):
        return False
    if require_offline and is_online(owner.id):
        return False
    if not bypass_cooldown and pet.rpg_push_at and (now - pet.rpg_push_at) < RPG_PUSH_COOLDOWN:
        return False
    try:
        notify_profiles(
            Profile.objects.filter(id=owner.id),
            title=title,
            body=body,
            extra={"kind": "pet", "pet_id": str(pet.id), "tab": "rpg", "rpg_event": kind},
        )
        Pet.objects.filter(id=pet.id).update(rpg_push_at=now)
        pet.rpg_push_at = now
        return True
    except Exception:
        logger.exception("pet_rpg: push failed pet=%s kind=%s", pet.id, kind)
        return False


def add_bond(pet: Pet, amount: int) -> int:
    """Пополнить бесплатную шкалу «Внимание / Связь» (0..100)."""
    if amount <= 0:
        return int(pet.bond or 0)
    new_val = min(BOND_MAX, int(pet.bond or 0) + int(amount))
    if new_val != pet.bond:
        pet.bond = new_val
        Pet.objects.filter(id=pet.id).update(bond=new_val)
    return new_val


def award_message_bond(profile: Profile) -> int:
    """Начислить немного связи за живое общение в чатах (с кулдауном и суточным капом)."""
    if not profile or profile.is_bot:
        return 0
    cd_key = f"pet:bond:msg:cd:{profile.id}"
    if not cache.add(cd_key, 1, BOND_MSG_COOLDOWN_S):
        return 0
    day = _msk_day_key()
    cap_key = f"pet:bond:msg:cap:{profile.id}:{day}"
    cur_daily = int(cache.get(cap_key) or 0)
    if cur_daily >= BOND_MSG_DAILY_CAP:
        return 0
    pet = Pet.objects.filter(owner=profile).only("id", "bond").first()
    if not pet or (pet.bond or 0) >= BOND_MAX:
        return 0
    gain = min(BOND_MSG_GAIN, BOND_MSG_DAILY_CAP - cur_daily)
    cache.set(cap_key, cur_daily + gain, 172800)
    add_bond(pet, gain)
    return gain


def add_xp(pet: Pet, amount: int, *, exp: PetExpedition | None = None, now=None, rng: random.Random | None = None) -> bool:
    """Добавить опыт питомцу и при достижении порога поднять rpg_level."""
    if amount <= 0:
        return False
    now = now or timezone.now()
    rng = rng or random.Random()
    pet.xp = int(pet.xp or 0) + int(amount)
    leveled = False
    while pet.xp >= xp_for_next_level(pet.rpg_level):
        pet.xp -= xp_for_next_level(pet.rpg_level)
        pet.rpg_level = int(pet.rpg_level or 1) + 1
        leveled = True
        _add_diary(
            pet,
            "level_up",
            build_level_up_text(pet.species, pet.rpg_level, rng, sex=pet.sex),
            exp=exp,
            meta={"rpg_level": pet.rpg_level},
            created_at=now,
        )
    if exp is not None:
        exp.xp_earned = int(exp.xp_earned or 0) + int(amount)
    return leveled


def weekly_pzd_earned(owner: Profile, pet: Pet | None = None, now=None) -> int:
    """Сколько PZD аккаунт уже получил из походов питомца на этой неделе (ISO-неделя).
    Считаем по PzdTransaction + счётчику питомца, чтобы удаление/пересоздание питомца не сбрасывало кап."""
    now = now or timezone.now()
    week_start = _iso_week_start(now)
    tx_sum = int(
        PzdTransaction.objects.filter(
            user=owner,
            kind="pet_expedition",
            amount__gt=0,
            created_at__gte=week_start,
        ).aggregate(total=Sum("amount"))["total"] or 0
    )
    pet_sum = 0
    if pet is not None and pet.pzd_week_key == _iso_week_key(now):
        pet_sum = int(pet.pzd_week_earned or 0)
    return max(tx_sum, pet_sum)


def _normalize_pockets(pet: Pet) -> list[dict]:
    raw = pet.pockets if isinstance(pet.pockets, list) else []
    cap = pocket_capacity(pet)
    return [dict(x) for x in raw if isinstance(x, dict)][:cap]


def _talisman_luck_bonus(pockets: list[dict]) -> float:
    cnt = sum(1 for it in pockets if it.get("kind") == "pet_item" and it.get("category") == "talisman")
    return min(0.10, cnt * 0.03)


def make_pet_item(template: dict, now=None) -> dict:
    return {
        "id": uuid.uuid4().hex[:12],
        "kind": "pet_item",
        "code": template["code"],
        "category": template["category"],
        "rarity": template["rarity"],
        "emoji": template["emoji"],
        "value": template["value"],
        "name": dict(template["name"]),
        "acquired_at": (now or timezone.now()).isoformat(),
    }


def try_add_to_pockets(
    pet: Pet,
    item: dict,
    *,
    allow_evict_junk: bool = True,
) -> tuple[bool, dict | None]:
    """Положить предмет в карман/рюкзак с учётом вместимости bag_tier.
    Возвращает (added, evicted_item). Трофеи для хозяина никогда не выкидываются."""
    pockets = _normalize_pockets(pet)
    cap = pocket_capacity(pet)
    if len(pockets) < cap:
        pockets.append(item)
        pet.pockets = pockets
        return True, None
    if not allow_evict_junk:
        return False, None

    is_trophy = str(item.get("kind", "")).startswith("trophy_")
    pet_items = [(i, it) for i, it in enumerate(pockets) if it.get("kind") == "pet_item"]
    if not pet_items:
        return False, None
    # Выкидываем самый дешёвый собственный предмет питомца
    weakest_idx, weakest = min(pet_items, key=lambda pair: int(pair[1].get("value") or 0))
    if not is_trophy and int(weakest.get("value") or 0) >= int(item.get("value") or 0):
        return False, None
    evicted = pockets.pop(weakest_idx)
    pockets.append(item)
    pet.pockets = pockets
    return True, evicted


def _active_expedition(pet: Pet) -> PetExpedition | None:
    return PetExpedition.objects.filter(pet=pet, status=PetExpedition.STATUS_ACTIVE).order_by("-started_at").first()


def _leave_chat_silently(pet: Pet) -> None:
    """Убрать питомца из чата при уходе в экспедицию."""
    from .pets import _tell_members

    if not pet.chat_id:
        return
    old = pet.chat_id
    pet.last_chat_id = old
    pet.last_chat_at = timezone.now()
    pet.chat = None
    pet.chat_at = None
    pet.save(update_fields=["chat", "chat_at", "last_chat", "last_chat_at"])
    _tell_members(pet, [old], old)


def _pick_location(hunger: bool, rng: random.Random) -> dict:
    from .pet_rpg_pool import get_dynamic_locations

    all_locs = get_dynamic_locations() or [UNKNOWN_LOCATION]
    if hunger:
        pool = [loc for loc in all_locs if loc.get("hunger_ok")]
        if not pool:
            pool = [UNKNOWN_LOCATION]
        # Переулок холодильников выпадает чаще в голодном рейде
        weights = [3 if loc["id"] == "fridge_alley" else 1 for loc in pool]
        return rng.choices(pool, weights=weights, k=1)[0]
    return rng.choice(all_locs)


# ── Социальные встречи с питомцами друзей и участников общих чатов ──────────

def _social_peer_ids(owner_id) -> set:
    """ID профилей друзей и участников общих чатов (без ботов и чёрного списка)."""
    friend_ids = set(
        Friendship.objects.filter(user_id=owner_id, status="accepted").values_list("friend_id", flat=True)
    ) | set(
        Friendship.objects.filter(friend_id=owner_id, status="accepted").values_list("user_id", flat=True)
    )
    my_chats = list(
        ChatParticipant.objects.filter(
            user_id=owner_id,
            chat__kind__in=("direct", "group", "secret"),
        ).values_list("chat_id", flat=True)[:200]
    )
    co_chat_ids = set()
    if my_chats:
        co_chat_ids = set(
            ChatParticipant.objects.filter(
                chat_id__in=my_chats,
                user__is_bot=False,
                user__deactivated_at__isnull=True,
            ).exclude(user_id=owner_id).values_list("user_id", flat=True)[:300]
        )
    peers = friend_ids | co_chat_ids
    peers.discard(owner_id)
    if not peers:
        return set()
    blocked = set(Block.objects.filter(blocker_id=owner_id, blocked_id__in=peers).values_list("blocked_id", flat=True))
    blocked |= set(Block.objects.filter(blocked_id=owner_id, blocker_id__in=peers).values_list("blocker_id", flat=True))
    return peers - blocked


def _try_social_encounter(pet: Pet, exp: PetExpedition, now, rng: random.Random) -> bool:
    """Если одновременно в походе есть питомец друга/собеседника — устраиваем встречу у костра."""
    from .pets import current_level

    peer_owner_ids = _social_peer_ids(pet.owner_id)
    if not peer_owner_ids:
        return False
    seen = set(str(x) for x in (exp.encountered_pets or []))
    candidates = list(
        PetExpedition.objects.select_related("pet", "pet__owner")
        .filter(status=PetExpedition.STATUS_ACTIVE, pet__owner_id__in=peer_owner_ids)
        .exclude(pet_id=pet.id)
        .exclude(pet_id__in=list(seen))[:15]
    )
    if not candidates:
        return False
    candidate = rng.choice(candidates)
    # Не ждём встречный шаг второго питомца, иначе два похода могут
    # заблокировать друг друга. После захвата перечитываем оба состояния.
    other_pet = Pet.objects.select_for_update(skip_locked=True).filter(pk=candidate.pet_id).first()
    if other_pet is None:
        return False
    other_exp = PetExpedition.objects.filter(
        pk=candidate.pk, pet=other_pet, status=PetExpedition.STATUS_ACTIVE,
    ).first()
    if other_exp is None:
        return False
    if str(pet.id) in set(str(x) for x in (other_exp.encountered_pets or [])):
        return False

    my_pockets = _normalize_pockets(pet)
    other_pockets = _normalize_pockets(other_pet)
    my_items = [(i, it) for i, it in enumerate(my_pockets) if it.get("kind") == "pet_item"]
    other_items = [(i, it) for i, it in enumerate(other_pockets) if it.get("kind") == "pet_item"]
    my_snacks = [(i, it) for i, it in my_items if it.get("category") == "snack"]
    other_snacks = [(i, it) for i, it in other_items if it.get("category") == "snack"]

    my_lv = current_level(pet, now)
    other_lv = current_level(other_pet, now)

    action_self = "campfire"
    action_other = "campfire"
    given_self = None
    got_self = None

    if my_items and other_items and rng.random() < 0.55:
        # Обмен предметами из карманов!
        i1, item1 = rng.choice(my_items)
        i2, item2 = rng.choice(other_items)
        my_pockets[i1] = item2
        other_pockets[i2] = item1
        pet.pockets = my_pockets
        other_pet.pockets = other_pockets
        action_self = action_other = "trade"
        given_self, got_self = item1, item2
    elif my_snacks and other_lv < my_lv - 10:
        i1, snack = rng.choice(my_snacks)
        my_pockets.pop(i1)
        pet.pockets = my_pockets
        other_pet.level = min(100.0, other_lv + 12.0)
        other_pet.level_at = now
        action_self = "shared_food"
        action_other = "received_food"
        given_self = snack
    elif other_snacks and my_lv < other_lv - 10:
        i2, snack = rng.choice(other_snacks)
        other_pockets.pop(i2)
        other_pet.pockets = other_pockets
        pet.level = min(100.0, my_lv + 12.0)
        pet.level_at = now
        action_self = "received_food"
        action_other = "shared_food"
        got_self = snack

    xp_gain = rng.randint(18, 25)
    add_xp(pet, xp_gain, exp=exp, now=now, rng=rng)
    add_xp(other_pet, xp_gain, exp=other_exp, now=now, rng=rng)

    exp.encountered_pets = list(exp.encountered_pets or []) + [str(other_pet.id)]
    other_exp.encountered_pets = list(other_exp.encountered_pets or []) + [str(pet.id)]

    my_name = pet_display_name(pet, owner_lang(other_pet))
    other_name = pet_display_name(other_pet, owner_lang(pet))

    # Одна сцена для обоих дневников. Угощение описываем с разных сторон.
    template = pick_encounter_template(action_self, rng, pet.pk)
    texts_self = build_encounter_text(
        pet.species,
        other_pet.owner.username,
        other_name,
        other_pet.species,
        action_self,
        template=template,
        given_item=given_self,
        got_item=got_self,
        rng=rng,
        sex=pet.sex,
    )
    texts_other = build_encounter_text(
        other_pet.species,
        pet.owner.username,
        my_name,
        pet.species,
        action_other,
        pet_id=other_pet.pk,
        template=template if action_other == action_self else None,
        given_item=got_self,
        got_item=given_self,
        rng=rng,
        sex=other_pet.sex,
    )

    _add_diary(
        pet,
        "encounter",
        texts_self,
        item=got_self if action_self == "trade" else None,
        exp=exp,
        meta={
            "peer_username": other_pet.owner.username,
            "peer_pet_name": other_name,
            "peer_species": other_pet.species,
            "action": action_self,
            "xp": xp_gain,
        },
        created_at=now,
    )
    _add_diary(
        other_pet,
        "encounter",
        texts_other,
        item=given_self if action_other == "trade" else None,
        exp=other_exp,
        meta={
            "peer_username": pet.owner.username,
            "peer_pet_name": my_name,
            "peer_species": pet.species,
            "action": action_other,
            "xp": xp_gain,
        },
        created_at=now,
    )

    other_pet.save(update_fields=["pockets", "level", "level_at", "xp", "rpg_level"])
    other_exp.save(update_fields=["encountered_pets", "xp_earned"])
    return True


# ── Старт, шаги и завершение похода ──────────────────────────────────────────

class RpgError(Exception):
    def __init__(self, message: str, code: str = "rpg_error", status: int = 400):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status


def start_expedition(
    pet: Pet,
    *,
    kind: str = PetExpedition.KIND_NORMAL,
    trigger: str = "manual",
    now=None,
    send_push: bool = False,
    rng: random.Random | None = None,
) -> PetExpedition:
    """Запустить новый поход (обычный 1,5–3 ч или голодный промысел 4–6 ч)."""
    from .pets import current_level

    now = now or timezone.now()
    rng = rng or random.Random()

    with transaction.atomic():
        pet = Pet.objects.select_for_update().select_related("owner").get(id=pet.id)
        existing = _active_expedition(pet)
        if existing:
            raise RpgError("Питомец уже в походе", code="already_in_expedition", status=409)

        lv = current_level(pet, now)
        is_hunger = kind == PetExpedition.KIND_HUNGER
        if not is_hunger:
            if pet.follow_owner:
                raise RpgError("Выключите «Ходит со мной», чтобы отпустить питомца в поход", code="follow_mode_on", status=409)
            if lv < HUNGER_THRESHOLD:
                raise RpgError("Питомец слишком голоден для обычного похода", code="too_hungry", status=409)

        day_key = _msk_day_key(now)
        if not is_hunger and trigger == "auto":
            if pet.auto_expeditions_day != day_key:
                pet.auto_expeditions_day = day_key
                pet.auto_expeditions_count = 0
            if pet.auto_expeditions_count >= AUTO_EXPEDITIONS_DAILY_CAP:
                raise RpgError("Лимит авто-походов на сегодня исчерпан", code="auto_cap", status=429)
            pet.auto_expeditions_count += 1
        elif not is_hunger and trigger == "manual":
            if pet.manual_expeditions_day != day_key:
                pet.manual_expeditions_day = day_key
                pet.manual_expeditions_count = 0
            if pet.manual_expeditions_count >= MANUAL_EXPEDITIONS_DAILY_CAP:
                raise RpgError("Питомец сегодня уже набегался — отдохните до завтра", code="daily_cap", status=429)
            pet.manual_expeditions_count += 1

        dur_min = rng.randint(*(HUNGER_DURATION_MIN if is_hunger else NORMAL_DURATION_MIN))
        first_step = rng.randint(*STEP_INTERVAL_MIN)
        loc = _pick_location(is_hunger, rng)

        # Стартовый бонус удачи: хороший уход (>= 80) + талисманы в карманах
        luck = 0.0
        if not is_hunger:
            if lv >= 80:
                luck += 0.08
            elif lv >= 65:
                luck += 0.04
            luck += _talisman_luck_bonus(_normalize_pockets(pet))

        exp = PetExpedition.objects.create(
            pet=pet,
            kind=kind,
            trigger=trigger,
            status=PetExpedition.STATUS_ACTIVE,
            location_id=loc["id"],
            started_at=now,
            ends_at=now + timedelta(minutes=dur_min),
            next_step_at=min(now + timedelta(minutes=first_step), now + timedelta(minutes=dur_min)),
            luck_bonus=round(luck, 3),
        )
        pet.save(update_fields=[
            "auto_expeditions_day", "auto_expeditions_count",
            "manual_expeditions_day", "manual_expeditions_count",
        ])

        _add_diary(
            pet,
            "hunger_depart" if is_hunger else "depart",
            build_depart_text(pet.species, loc["id"], is_hunger, rng, sex=pet.sex, bag_tier=int(pet.bag_tier or 0)),
            exp=exp,
            location_id=loc["id"],
            meta={"duration_min": dur_min, "trigger": trigger},
            created_at=now,
        )

    _leave_chat_silently(pet)
    _push_pet_rpg_ws(pet, {"event": "expedition_started", "expedition_id": str(exp.id)})
    # Пуши о старте/голодном побеге отключены: пушим только реальные находки для хозяина
    # (PZD, карточка, украшение или новый приведённый питомец) при возвращении.
    return exp


def _can_befriend_pet(owner: Profile | None, now) -> bool:
    """Анти-смурф и кулдаун на редкую находку платного/лимитного питомца в походе."""
    from .models import PetUnlock
    from .pzd import can_gift_with_pzd

    if not owner or owner.is_bot or owner.deactivated_at is not None:
        return False
    ok, _ = can_gift_with_pzd(owner)
    if not ok:
        return False
    since = now - timedelta(days=PET_FRIEND_COOLDOWN_DAYS)
    return not (
        PetUnlock.objects
        .filter(owner=owner, source="expedition", issued_at__gte=since)
        .exclude(edition__species__startswith="acc:")
        .exists()
    )


def _has_trophy_kind(pockets: list[dict], kind: str) -> bool:
    return any(it.get("kind") == kind for it in pockets)


def _roll_trophy_for_step(pet: Pet, exp: PetExpedition, now, rng: random.Random) -> dict | None:
    """Попробовать найти трофей для хозяина в обычном (сытом!) походе.
    В голодном рейде (kind='hunger') ВСЕГДА возвращает None (0%)."""
    from .collectibles import pick_expedition_series
    from .pet_editions import ACC_DISPLAY_NAMES, pick_expedition_accessory, pick_expedition_pet_friend
    from .pets import current_level
    from .pzd import can_gift_with_pzd

    if exp.kind != PetExpedition.KIND_NORMAL:
        return None

    pockets = _normalize_pockets(pet)
    luck = max(0.0, float(exp.luck_bonus or 0.0)) + _talisman_luck_bonus(pockets)
    lv = current_level(pet, now)

    # 0. Редкий джекпот: подружиться с другим платным/лимитным питомцем и привести к хозяину
    if not _has_trophy_kind(pockets, "trophy_pet") and lv >= PET_FRIEND_MIN_CARE_LEVEL and _can_befriend_pet(pet.owner, now):
        pet_chance = min(PET_FRIEND_STEP_MAX_CHANCE, PET_FRIEND_STEP_BASE_CHANCE + luck * 0.015)
        if rng.random() < pet_chance:
            ed = pick_expedition_pet_friend(pet.owner, exclude_species=pet.species, rng=rng)
            if ed:
                names = {lang: species_label(ed.species, lang) for lang in ("ru", "en", "ko")}
                return {
                    "id": uuid.uuid4().hex[:12],
                    "kind": "trophy_pet",
                    "code": f"pet:{ed.species}",
                    "category": "trophy",
                    "rarity": "legendary",
                    "emoji": "🐾",
                    "value": 1000,
                    "name": {
                        "ru": f"Новый друг: {names['ru']}",
                        "en": f"New friend: {names['en']}",
                        "ko": f"새 친구: {names['ko']}",
                    },
                    "meta": {
                        "species": ed.species,
                        "name": names,
                        "edition_size": ed.edition_size,
                        "price_pzd": ed.price_pzd,
                    },
                    "acquired_at": now.isoformat(),
                }

    # 1. Коллекционная карточка из Студии (auto='expedition')
    if not _has_trophy_kind(pockets, "trophy_card"):
        card_chance = min(0.28, CARD_STEP_BASE_CHANCE + luck * 0.14)
        if rng.random() < card_chance:
            series = pick_expedition_series(pet.owner, rng=rng)
            if series:
                return {
                    "id": uuid.uuid4().hex[:12],
                    "kind": "trophy_card",
                    "code": str(series.id),
                    "category": "trophy",
                    "rarity": series.rarity,
                    "emoji": "🃏",
                    "value": 999,
                    "name": {
                        "ru": f"Карточка «{series.title}»",
                        "en": f"Card “{series.title}”",
                        "ko": f"카드 「{series.title}」",
                    },
                    "meta": {"series_id": str(series.id), "title": series.title, "rarity": series.rarity},
                    "acquired_at": now.isoformat(),
                }

    # 2. Походное украшение acc:* (auto='expedition', без дублей)
    if not _has_trophy_kind(pockets, "trophy_acc"):
        acc_chance = min(0.22, ACC_STEP_BASE_CHANCE + luck * 0.12)
        if rng.random() < acc_chance:
            ed = pick_expedition_accessory(pet.owner, rng=rng)
            if ed:
                acc_id = ed.species[4:]
                acc_ru = ACC_DISPLAY_NAMES.get(acc_id, acc_id)
                return {
                    "id": uuid.uuid4().hex[:12],
                    "kind": "trophy_acc",
                    "code": ed.species,
                    "category": "trophy",
                    "rarity": "epic",
                    "emoji": "🎩",
                    "value": 999,
                    "name": {
                        "ru": f"Украшение «{acc_ru}»",
                        "en": f"Accessory “{acc_ru}”",
                        "ko": f"액세서리 「{acc_ru}」",
                    },
                    "meta": {"species": ed.species, "acc_id": acc_id, "title": acc_ru},
                    "acquired_at": now.isoformat(),
                }

    # 3. Монеты PZD: редко (~5% за сытый поход при хорошем уходе), кап 3/неделю и can_gift_with_pzd
    if not _has_trophy_kind(pockets, "trophy_pzd") and lv >= PZD_MIN_CARE_LEVEL:
        ok_pzd, _ = can_gift_with_pzd(pet.owner)
        if ok_pzd:
            already = weekly_pzd_earned(pet.owner, pet, now)
            remaining = max(0, PZD_WEEKLY_CAP - already)
            if remaining > 0:
                pzd_chance = min(0.032, PZD_STEP_BASE_CHANCE + luck * 0.025)
                if rng.random() < pzd_chance:
                    amt = min(remaining, 2 if (remaining >= 2 and rng.random() < 0.25) else 1)
                    return {
                        "id": uuid.uuid4().hex[:12],
                        "kind": "trophy_pzd",
                        "code": f"pzd_{amt}",
                        "category": "trophy",
                        "rarity": "legendary",
                        "emoji": "🪙",
                        "value": 999,
                        "name": {
                            "ru": f"{amt} PZD",
                            "en": f"{amt} PZD",
                            "ko": f"{amt} PZD",
                        },
                        "meta": {"amount": amt},
                        "acquired_at": now.isoformat(),
                    }

    return None


def _try_autonomous_item_action(pet: Pet, exp: PetExpedition, now, rng: random.Random) -> bool:
    """Zero-RPG самоуправление карманами: питомец сам ест заначку, продаёт хлам или трёт талисман."""
    from .pets import current_level

    pockets = _normalize_pockets(pet)
    pet_items = [(i, it) for i, it in enumerate(pockets) if it.get("kind") == "pet_item"]
    if not pet_items:
        return False

    lv = current_level(pet, now)
    snacks = [(i, it) for i, it in pet_items if it.get("category") == "snack"]
    if snacks and lv < 65 and rng.random() < 0.55:
        idx, snack = rng.choice(snacks)
        pockets.pop(idx)
        pet.pockets = pockets
        pet.level = min(100.0, lv + rng.uniform(8.0, 14.0))
        pet.level_at = now
        _add_diary(
            pet,
            "item_use",
            build_item_use_text(pet.species, "eat_snack", snack["name"], snack["emoji"], rng=rng, sex=pet.sex),
            exp=exp,
            item=snack,
            meta={"action": "eat_snack", "item": snack["code"]},
            created_at=now,
        )
        return True

    cap = pocket_capacity(pet)
    junk = [(i, it) for i, it in pet_items if it.get("category") in ("junk", "artifact")]
    if junk and (len(pockets) >= cap or rng.random() < 0.25):
        idx, it = min(junk, key=lambda pair: int(pair[1].get("value") or 0))
        pockets.pop(idx)
        pet.pockets = pockets
        xp_gain = max(10, int(it.get("value") or 6) // 2 + 8)
        add_xp(pet, xp_gain, exp=exp, now=now, rng=rng)
        _add_diary(
            pet,
            "item_use",
            build_item_use_text(pet.species, "sell_junk", it["name"], it["emoji"], xp_gain=xp_gain, rng=rng, sex=pet.sex),
            exp=exp,
            item=it,
            meta={"action": "sell_junk", "item": it["code"], "xp": xp_gain},
            created_at=now,
        )
        return True

    talismans = [it for _, it in pet_items if it.get("category") == "talisman"]
    if talismans and rng.random() < 0.20:
        t_item = rng.choice(talismans)
        exp.luck_bonus = min(0.50, float(exp.luck_bonus or 0.0) + 0.03)
        _add_diary(
            pet,
            "item_use",
            build_item_use_text(pet.species, "talisman", t_item["name"], t_item["emoji"], rng=rng, sex=pet.sex),
            exp=exp,
            item=t_item,
            meta={"action": "talisman", "item": t_item["code"]},
            created_at=now,
        )
        return True

    return False


def _peaceful_encounter(pet: Pet, exp: PetExpedition, monster: dict, offer: dict | None, now, rng) -> None:
    """Мирная встреча. Торгуем только барахлом, трофеи хозяина неприкосновенны."""
    action = "monster_chat"
    given = got = None
    xp = 0
    if monster["attitude"] == "friendly" and offer:
        added, _ = try_add_to_pockets(pet, offer, allow_evict_junk=False)
        if added:
            action, got = "monster_gift", offer
    elif monster["attitude"] == "neutral":
        pockets = _normalize_pockets(pet)
        junk = [(i, it) for i, it in enumerate(pockets)
                if it.get("kind") == "pet_item" and it.get("category") == "junk"]
        if junk:
            idx, given = min(junk, key=lambda pair: pair[1]["value"])
            if offer and offer["code"] != given["code"] and offer["value"] >= given["value"] and rng.random() < 0.5:
                action, got = "monster_trade", offer
                pockets[idx] = got
            else:
                action = "monster_sale"
                pockets.pop(idx)
                xp = max(10, int(given["value"]) // 2 + 8)
                add_xp(pet, xp, exp=exp, now=now, rng=rng)
            pet.pockets = pockets

    texts = build_encounter_text(
        pet.species, "", "", "", action, given, got, rng=rng, sex=pet.sex, monster=monster, xp=xp, pet_id=pet.pk,
    )
    _add_diary(
        pet, "encounter", texts, exp=exp, created_at=now, item=got,
        meta={"action": action, "monster": monster["name"], "emoji": monster["emoji"],
              "attitude": monster["attitude"], "xp": xp,
              "given": given["code"] if given else None, "item_code": got["code"] if got else None},
    )


def step_expedition(pet: Pet, exp: PetExpedition, now=None, *, rng: random.Random | None = None) -> PetExpedition:
    """Выполнить один игровой шаг экспедиции (событие, лут, встреча, авто-предмет или апгрейд сумки)."""
    now = now or timezone.now()
    rng = rng or random.Random()
    if exp.status != PetExpedition.STATUS_ACTIVE:
        return exp

    is_hunger = exp.kind == PetExpedition.KIND_HUNGER
    exp.steps_done = int(exp.steps_done or 0) + 1
    xp_gain = rng.randint(6, 11) if is_hunger else rng.randint(10, 18)
    add_xp(pet, xp_gain, exp=exp, now=now, rng=rng)

    handled = False

    # 1. Встреча с питомцем друга/участника общего чата
    if rng.random() < ENCOUNTER_STEP_CHANCE:
        handled = _try_social_encounter(pet, exp, now, rng)

    # 2. Апгрейд сумки (только в сытом походе)
    if not handled and not is_hunger and pet.bag_tier < len(BAG_TIERS) - 1:
        next_bag = BAG_TIERS[pet.bag_tier + 1]
        lvl_ok = pet.rpg_level >= next_bag["min_level"]
        early_ok = pet.rpg_level >= max(1, next_bag["min_level"] - 1)
        chance = BAG_UPGRADE_STEP_CHANCE + float(exp.luck_bonus or 0.0) * 0.12
        if (lvl_ok and rng.random() < chance) or (early_ok and rng.random() < chance * 0.25):
            pet.bag_tier = next_bag["tier"]
            _add_diary(
                pet,
                "bag_upgrade",
                build_bag_upgrade_text(pet.species, next_bag, rng, sex=pet.sex),
                exp=exp,
                meta={"bag_tier": next_bag["tier"], "slots": next_bag["slots"], "bag_code": next_bag["code"]},
                created_at=now,
            )
            summary = list(exp.loot_summary or [])
            summary.append({
                "kind": "bag_upgrade",
                "tier": next_bag["tier"],
                "slots": next_bag["slots"],
                "emoji": next_bag["emoji"],
                "name": next_bag["name"],
            })
            exp.loot_summary = summary
            handled = True

    # 3. Попытка найти трофей для хозяина (строго 0% в голодном рейде!)
    if not handled and not is_hunger:
        trophy = _roll_trophy_for_step(pet, exp, now, rng)
        if trophy:
            added, _ = try_add_to_pockets(pet, trophy, allow_evict_junk=True)
            if added:
                if trophy["kind"] == "trophy_pet":
                    diary_texts = build_pet_friend_found_text(
                        pet.species,
                        trophy["meta"]["name"],
                        rng,
                        sex=pet.sex,
                    )
                else:
                    diary_texts = build_trophy_found_text(pet.species, trophy["name"], trophy["emoji"], rng, sex=pet.sex)
                _add_diary(
                    pet,
                    "loot",
                    diary_texts,
                    exp=exp,
                    meta={"trophy_kind": trophy["kind"], "trophy": trophy["meta"]},
                    created_at=now,
                )
                handled = True

    from .pet_rpg_pool import location_entries
    location = location_info(exp.location_id)

    def _roll_pet_item(monster=None) -> dict | None:
        pool = location_entries(monster or location, "item", hunger=is_hunger)
        if not pool:
            return None
        weights = [
            45 if it["rarity"] == "common" else (28 if it["rarity"] == "uncommon" else (14 if it["rarity"] == "rare" else 5))
            for it in pool
        ]
        return make_pet_item(rng.choices(pool, weights=weights, k=1)[0], now=now)

    # 3b. Битва с монстром (встроенные + добавленные в Студии).
    # Гарантируем минимум 1 стычку за поход: если к 2-му шагу (или к финальному шагу)
    # боя ещё не было — запускаем его обязательно.
    if not handled:
        has_battle = exp.had_battle
        is_last_step = (now + timedelta(minutes=STEP_INTERVAL_MIN[1])) >= exp.ends_at
        force_battle = (not has_battle) and (exp.steps_done >= 2 or is_last_step)
        if has_battle:
            battle_chance = 0.10 if is_hunger else 0.16
        else:
            battle_chance = 0.20 if is_hunger else 0.32
        if force_battle or rng.random() < battle_chance:
            monsters = location_entries(location, "monster")
            if force_battle:
                monsters = [m for m in monsters if m.get("attitude", "hostile") == "hostile"] or monsters
            monster = rng.choice(monsters) if monsters else None
            if monster and monster.get("attitude") in ("neutral", "friendly"):
                _peaceful_encounter(pet, exp, monster, _roll_pet_item(monster), now, rng)
                handled = True
            elif monster:
                exp.had_battle = True
                win_chance = 0.55 if is_hunger else min(0.88, 0.72 + float(exp.luck_bonus or 0.0) * 0.25)
                won = rng.random() < win_chance
                battle_xp = rng.randint(14, 26) if won else rng.randint(5, 8)
                add_xp(pet, battle_xp, exp=exp, now=now, rng=rng)
                loot_item = None
                if won and not is_hunger and rng.random() < 0.35:
                    cand = _roll_pet_item(monster)
                    if cand and try_add_to_pockets(pet, cand, allow_evict_junk=True)[0]:
                        loot_item = cand
                _add_diary(
                    pet,
                    "battle",
                    build_battle_text(
                        pet.species,
                        monster,
                        won=won,
                        pet_id=pet.pk,
                        xp_gain=battle_xp,
                        location_id=exp.location_id,
                        sex=pet.sex,
                        loot_item=loot_item,
                        bag_tier=int(pet.bag_tier or 0),
                        rng=rng,
                    ),
                    exp=exp,
                    location_id=exp.location_id,
                    item=loot_item,
                    meta={
                        "monster": monster.get("name"),
                        "emoji": monster.get("emoji"),
                        "won": won,
                        "xp": battle_xp,
                        **({"item_code": loot_item["code"]} if loot_item else {}),
                    },
                    created_at=now,
                )
                handled = True

    # 4. Самоуправление собственными вещами питомца
    if not handled and rng.random() < 0.30:
        handled = _try_autonomous_item_action(pet, exp, now, rng)

    # 5. Находка собственного предмета питомца (встроенные + добавленные в Студии)
    if not handled and rng.random() < (0.25 if is_hunger else 0.45) and (item := _roll_pet_item()):
        added, evicted = try_add_to_pockets(pet, item, allow_evict_junk=True)
        if added:
            _add_diary(
                pet,
                "loot",
                build_item_found_text(
                    pet.species,
                    item["name"],
                    item["emoji"],
                    evicted["name"] if evicted else None,
                    rng,
                    sex=pet.sex,
                    bag_tier=int(pet.bag_tier or 0),
                ),
                exp=exp,
                item=item,
                meta={"item_code": item["code"], "category": item["category"], "evicted": evicted["code"] if evicted else None},
                created_at=now,
            )
            handled = True
        else:
            skipped = action_text(pet, "no_room", item)
            if skipped:
                _add_diary(pet, "event", skipped, exp=exp, meta={"skipped_item": item["code"]}, created_at=now)
                handled = True

    # 6. Обычное приключение / ворчание в дневнике
    if not handled:
        _add_diary(
            pet,
            "hunger_event" if is_hunger else "event",
            build_trail_event_text(
                pet.species,
                exp.location_id,
                is_hunger,
                exp.parcel_count > 0,
                rng,
                pet_id=pet.pk,
                sex=pet.sex,
                bag_tier=int(pet.bag_tier or 0),
            ),
            exp=exp,
            meta={"xp": xp_gain},
            created_at=now,
        )

    step_delta = timedelta(minutes=rng.randint(*STEP_INTERVAL_MIN))
    exp.next_step_at = min(now + step_delta, exp.ends_at)
    pet.save(update_fields=["pockets", "bag_tier", "xp", "rpg_level", "level", "level_at"])
    exp.save(update_fields=["steps_done", "had_battle", "next_step_at", "luck_bonus", "xp_earned", "encountered_pets", "loot_summary"])
    return exp


def _deliver_pockets_trophies(pet: Pet, exp: PetExpedition, now, rng: random.Random) -> list[dict]:
    """Передать хозяину все трофеи из карманов, начислить в профиль и освободить слоты."""
    from .collectibles import card_data, mint_expedition_card
    from .pet_editions import ACC_DISPLAY_NAMES, mint_expedition_accessory, mint_expedition_pet_friend
    from .pzd import _push_pzd_ws, can_gift_with_pzd

    pockets = _normalize_pockets(pet)
    kept: list[dict] = []
    delivered: list[dict] = []
    pet_name = pet_display_name(pet, owner_lang(pet))

    for item in pockets:
        kind = item.get("kind")
        if not str(kind).startswith("trophy_"):
            kept.append(item)
            continue
        # В голодном рейде реальные трофеи не начисляются никогда
        if exp.kind != PetExpedition.KIND_NORMAL:
            continue

        meta = item.get("meta") if isinstance(item.get("meta"), dict) else {}

        if kind == "trophy_card":
            series_id = meta.get("series_id")
            card = mint_expedition_card(pet.owner, series_id=series_id, pet_name=pet_name, mark_seen=True, rng=rng)
            if card:
                delivered.append({
                    "kind": "card",
                    "emoji": "🃏",
                    "card": card_data(card),
                    "title": card.series.title,
                    "serial": card.serial,
                    "edition_size": card.series.edition_size,
                })
        elif kind == "trophy_acc":
            acc_species = str(meta.get("species") or "")
            unlock = mint_expedition_accessory(pet.owner, species=acc_species, pet_name=pet_name, mark_seen=True, rng=rng)
            if unlock:
                acc_id = unlock.edition.species[4:]
                delivered.append({
                    "kind": "acc",
                    "emoji": "🎩",
                    "species": unlock.edition.species,
                    "acc_id": acc_id,
                    "title": ACC_DISPLAY_NAMES.get(acc_id, acc_id),
                    "serial": unlock.serial,
                    "edition_size": unlock.edition.edition_size,
                })
        elif kind == "trophy_pzd":
            want = max(1, min(2, int(meta.get("amount") or 1)))
            ok_pzd, _ = can_gift_with_pzd(pet.owner)
            if not ok_pzd:
                continue
            week_key = _iso_week_key(now)
            with transaction.atomic():
                owner_locked = Profile.objects.select_for_update().get(pk=pet.owner_id)
                already = weekly_pzd_earned(owner_locked, pet, now)
                grant = min(want, max(0, PZD_WEEKLY_CAP - already))
                if grant > 0:
                    owner_locked.pzd_balance = (owner_locked.pzd_balance or 0) + grant
                    owner_locked.save(update_fields=["pzd_balance"])
                    PzdTransaction.objects.create(
                        user=owner_locked,
                        amount=grant,
                        kind="pet_expedition",
                        meta={
                            "pet_id": str(pet.id),
                            "expedition_id": str(exp.id),
                            "species": pet.species,
                            "location": exp.location_id,
                        },
                    )
                    if pet.pzd_week_key != week_key:
                        pet.pzd_week_key = week_key
                        pet.pzd_week_earned = grant
                    else:
                        pet.pzd_week_earned = int(pet.pzd_week_earned or 0) + grant
                    new_bal = owner_locked.pzd_balance
                    new_vibe = owner_locked.vibe or 0
                else:
                    new_bal = None
                    new_vibe = 0
            if grant > 0 and new_bal is not None:
                _push_pzd_ws(pet.owner_id, new_bal, new_vibe, grant)
                delivered.append({
                    "kind": "pzd",
                    "emoji": "🪙",
                    "amount": grant,
                    "balance": new_bal,
                    "title": f"+{grant} PZD",
                })
        elif kind == "trophy_pet":
            if not _can_befriend_pet(pet.owner, now):
                continue
            friend_sp = str(meta.get("species") or "")
            unlock = mint_expedition_pet_friend(
                pet.owner,
                species=friend_sp,
                pet_name=pet_name,
                mark_seen=True,
                rng=rng,
            )
            if unlock:
                sp = unlock.edition.species
                names = {lang: species_label(sp, lang) for lang in ("ru", "en", "ko")}
                delivered.append({
                    "kind": "pet",
                    "emoji": "🐾",
                    "species": sp,
                    "title": names.get(owner_lang(pet)) or names["ru"],
                    "name": names,
                    "serial": unlock.serial if unlock.edition.edition_size else 0,
                    "edition_size": unlock.edition.edition_size,
                    "unlock_id": str(unlock.id),
                })

    pet.pockets = kept
    return delivered


def complete_expedition(
    pet: Pet,
    exp: PetExpedition,
    *,
    recalled: bool = False,
    now=None,
    send_push: bool = True,
    rng: random.Random | None = None,
) -> dict:
    """Завершить поход: раздать трофеи, начислить итоговый опыт, обработать голодный промысел."""
    from .gift_notify import emit_user_event
    from .pets import current_level

    now = now or timezone.now()
    rng = rng or random.Random()
    if exp.status != PetExpedition.STATUS_ACTIVE:
        return {"expedition": exp, "trophies": list(exp.loot_summary or [])}

    is_hunger = exp.kind == PetExpedition.KIND_HUNGER
    delivered = _deliver_pockets_trophies(pet, exp, now, rng)

    # Итоговый опыт за возвращение
    if is_hunger:
        finish_xp = rng.randint(14, 24)
    elif recalled:
        total_s = max(60.0, (exp.ends_at - exp.started_at).total_seconds())
        elapsed_ratio = max(0.15, min(1.0, (now - exp.started_at).total_seconds() / total_s))
        finish_xp = max(10, int(round(45 * elapsed_ratio)))
    else:
        finish_xp = rng.randint(35, 58)
    add_xp(pet, finish_xp, exp=exp, now=now, rng=rng)

    # Итог голодного промысла: шанс добыть перекус (~40 сытости) или вернуться злее
    hunger_found_food = False
    if is_hunger:
        forage_chance = 0.85 if exp.parcel_count > 0 else 0.55
        hunger_found_food = rng.random() < forage_chance
        if hunger_found_food:
            lv = current_level(pet, now)
            if lv < HUNGER_FORAGE_LEVEL:
                pet.level = HUNGER_FORAGE_LEVEL
                pet.level_at = now
        pet.last_hunger_raid_at = now
        exp.hunger_found_food = hunger_found_food

    existing_summary = list(exp.loot_summary or [])
    all_trophies = existing_summary + delivered

    exp.status = PetExpedition.STATUS_RECALLED if recalled else PetExpedition.STATUS_COMPLETED
    exp.finished_at = now
    exp.loot_summary = all_trophies
    exp.save(update_fields=["status", "finished_at", "loot_summary", "xp_earned", "hunger_found_food"])

    pet.expeditions_completed = int(pet.expeditions_completed or 0) + 1
    pet.save(update_fields=[
        "pockets", "xp", "rpg_level", "level", "level_at",
        "expeditions_completed", "last_hunger_raid_at",
        "pzd_week_key", "pzd_week_earned",
    ])

    loc = location_info(exp.location_id)
    entry_kind = "hunger_return" if is_hunger else ("recall" if recalled else "return")
    _add_diary(
        pet,
        entry_kind,
        build_return_text(
            pet.species,
            exp.location_id,
            recalled=recalled,
            hunger=is_hunger,
            hunger_found_food=hunger_found_food,
            trophies_count=len(delivered),
            xp_earned=exp.xp_earned,
            rng=rng,
            sex=pet.sex,
            bag_tier=int(pet.bag_tier or 0),
        ),
        exp=exp,
        meta={
            "recalled": recalled,
            "xp": exp.xp_earned,
            "trophies": all_trophies,
            "hunger_found_food": hunger_found_food,
        },
        created_at=now,
    )

    # Если притащил трофеи или новый рюкзак — шлём UserEvent для анимированной модалки улова!
    if all_trophies:
        lang = owner_lang(pet)
        emit_user_event(
            pet.owner,
            "pet_trophy",
            {
                "expedition_id": str(exp.id),
                "pet_id": str(pet.id),
                "pet_name": pet_display_name(pet, lang),
                "species": pet.species,
                "color": pet.color,
                "sex": pet.sex,
                "accessories": pet.accessories,
                "rpg_level": pet.rpg_level,
                "location_id": exp.location_id,
                "location_name": loc["name"],
                "location_emoji": loc["emoji"],
                "xp_earned": exp.xp_earned,
                "recalled": recalled,
                "trophies": all_trophies,
            },
        )

    _push_pet_rpg_ws(pet, {"event": "expedition_finished", "expedition_id": str(exp.id), "trophies": all_trophies})

    # Пуши — только за ценные находки для хозяина: PZD, предмет (украшение),
    # карточку или нового приведённого питомца. За обычный уход/возврат,
    # голодный рейд или апгрейд сумки пуш не шлём.
    notifiable = [tr for tr in delivered if tr.get("kind") in ("pzd", "acc", "card", "pet")]
    if send_push and notifiable:
        name = pet_display_name(pet, owner_lang(pet))
        if any(tr.get("kind") == "pet" for tr in notifiable):
            _maybe_send_rpg_push(
                pet,
                title=L("Питомец привёл нового друга!"),
                body=L("{name} подружился в походе и привёл нового питомца — загляните познакомиться!", name=name),
                kind="pet_friend_return",
                now=now,
                require_offline=False,
                bypass_cooldown=True,
            )
        else:
            _maybe_send_rpg_push(
                pet,
                title=L("Питомец кое-что приволок!"),
                body=L("{name} вернулся из похода с трофеями — загляните забрать!", name=name),
                kind="trophy_return",
                now=now,
                require_offline=False,
                bypass_cooldown=True,
            )
    return {"expedition": exp, "trophies": all_trophies}


@transaction.atomic
def _process_expedition(pet_id, expedition_id, now, rng, *, recall=False, send_push=False):
    # Дневник, фоновые задачи и несколько клиентов могут догонять один шаг.
    # Сначала блокируем питомца, затем читаем актуальные карманы и курсор похода.
    pet = Pet.objects.select_for_update().get(pk=pet_id)
    exp = PetExpedition.objects.filter(
        pk=expedition_id, pet=pet, status=PetExpedition.STATUS_ACTIVE,
    ).first()
    if exp is None or (recall and exp.kind != PetExpedition.KIND_NORMAL):
        return None
    while (
        exp.status == PetExpedition.STATUS_ACTIVE
        and exp.next_step_at <= now
        and exp.next_step_at < exp.ends_at
        and exp.steps_done < MAX_STEPS_PER_TRIP
    ):
        step_expedition(pet, exp, now=exp.next_step_at, rng=rng)
    if exp.status == PetExpedition.STATUS_ACTIVE and (recall or exp.ends_at <= now):
        return complete_expedition(
            pet, exp, recalled=recall, now=now if recall else exp.ends_at,
            send_push=send_push, rng=rng,
        )
    return None


def recall_normal_expedition(pet: Pet, now=None, *, rng: random.Random | None = None) -> dict | None:
    """Досрочно свернуть обычный поход с сохранением добычи."""
    exp = _active_expedition(pet)
    if not exp or exp.kind != PetExpedition.KIND_NORMAL:
        return None
    return _process_expedition(pet.pk, exp.pk, now or timezone.now(), rng or random.Random(), recall=True)


def advance_pet_rpg(
    pet: Pet,
    now=None,
    *,
    allow_auto_start: bool = False,
    send_push: bool = False,
    rng: random.Random | None = None,
) -> Pet:
    """Догнать состояние походов питомца до момента now (шаги, завершение, голодный побег, авто-старт)."""
    from .pets import current_level

    now = now or timezone.now()
    rng = rng or random.Random()

    exp = _active_expedition(pet)
    if exp:
        if exp.next_step_at <= now or exp.ends_at <= now:
            _process_expedition(pet.pk, exp.pk, now, rng, send_push=send_push)
        pet.refresh_from_db()
        return pet

    lv = current_level(pet, now)
    # Голодный промысел: срабатывает ДАЖЕ при follow_owner = True!
    if lv < HUNGER_THRESHOLD:
        cooldown_ok = not pet.last_hunger_raid_at or (now - pet.last_hunger_raid_at) >= HUNGER_RAID_COOLDOWN
        if cooldown_ok:
            try:
                start_expedition(
                    pet,
                    kind=PetExpedition.KIND_HUNGER,
                    trigger="hunger",
                    now=now,
                    send_push=send_push,
                    rng=rng,
                )
            except RpgError:
                pass
        return pet

    # Самовыгул: авто-старт обычного похода (до 3 в сутки)
    if allow_auto_start and not pet.follow_owner:
        day_key = _msk_day_key(now)
        used = pet.auto_expeditions_count if pet.auto_expeditions_day == day_key else 0
        if used < AUTO_EXPEDITIONS_DAILY_CAP and rng.random() < AUTO_START_CHANCE:
            try:
                start_expedition(
                    pet,
                    kind=PetExpedition.KIND_NORMAL,
                    trigger="auto",
                    now=now,
                    send_push=send_push,
                    rng=rng,
                )
            except RpgError:
                pass
    return pet


def run_hourly_pet_rpg(
    now=None,
    *,
    rng: random.Random | None = None,
    only_supported_clients: bool = False,
) -> dict:
    """Ежечасный цикл Zero-RPG (вызывается из pets.send_reminders):
    догоняет активные вылазки, запускает голодный промысел и авто-походы на самовыгуле."""
    now = now or timezone.now()
    rng = rng or random.Random()
    stats = {"checked": 0, "started_normal": 0, "started_hunger": 0, "completed": 0}
    qs = Pet.objects.select_related("owner").filter(
        owner__is_bot=False,
        owner__deactivated_at__isnull=True,
    )
    if only_supported_clients:
        from .compat import COMPAT_MIN_BUILDS
        from .models import Device
        min_build = COMPAT_MIN_BUILDS["pet_rpg"]
        eligible_ids = (
            Device.objects.filter(revoked_at__isnull=True, app_build__gte=min_build)
            .values_list("profile_id", flat=True)
            .distinct()
        )
        qs = qs.filter(owner_id__in=eligible_ids)
    pets = qs[:1000]
    for pet in pets:
        stats["checked"] += 1
        had_active = _active_expedition(pet) is not None
        try:
            advance_pet_rpg(pet, now=now, allow_auto_start=True, send_push=True, rng=rng)
            cur = _active_expedition(pet)
            if had_active and not cur:
                stats["completed"] += 1
            elif not had_active and cur:
                if cur.kind == PetExpedition.KIND_HUNGER:
                    stats["started_hunger"] += 1
                else:
                    stats["started_normal"] += 1
        except Exception:
            logger.exception("pet_rpg: hourly tick failed pet=%s", pet.id)
    return stats


def record_pet_action(pet, action, now):
    texts = action_text(pet, action)
    if texts:
        _add_diary(pet, "thought", texts, meta={"action": action}, created_at=now)


def maybe_post_pet_thought(
    pet: Pet,
    now=None,
    *,
    emit_ws: bool = True,
    rng: random.Random | None = None,
) -> PetDiaryEntry | None:
    """Если с последней записи дневника прошло >= 2 минут — добавить короткую
    спокойную мысль питомца в его характере (без пуша, без накрутки задним числом)."""
    now = now or timezone.now()
    rng = rng or random.Random()

    created_entry: PetDiaryEntry | None = None
    with transaction.atomic():
        locked = Pet.objects.select_for_update().select_related("owner").filter(id=pet.id).first()
        if not locked:
            return None
        last_entry = PetDiaryEntry.objects.filter(pet=locked).order_by("-created_at").first()
        if last_entry and (now - last_entry.created_at) < THOUGHT_INTERVAL:
            return None

        exp = _active_expedition(locked)
        if exp:
            mode = "hunger" if exp.kind == PetExpedition.KIND_HUNGER else "expedition"
            loc_id = exp.location_id
        else:
            mode = "follow" if locked.follow_owner else "roam"
            loc_id = ""

        pockets = _normalize_pockets(locked)
        own_items = [it for it in pockets if not str(it.get("kind", "")).startswith("trophy_")]
        pocket_item = rng.choice(own_items) if own_items else None
        avoid = list(
            _diary(locked).values_list("texts__ru", flat=True)[:DIARY_WINDOW]
        )
        texts = build_thought_text(
            locked.species,
            mode=mode,
            location_id=loc_id,
            bag_tier=int(locked.bag_tier or 0),
            pocket_item=pocket_item,
            sex=locked.sex,
            avoid=avoid,
            rng=rng,
        )
        if not texts:
            return None
        created_entry = _add_diary(
            locked,
            kind="thought",
            texts=texts,
            exp=exp,
            location_id=loc_id,
            meta={"mode": mode},
            created_at=now,
        )

    if created_entry and emit_ws:
        pet.refresh_from_db()
        _push_pet_rpg_ws(pet, {"event": "thought", "entry_id": str(created_entry.id)})
    return created_entry


def run_pet_thoughts_tick(
    now=None,
    *,
    only_online: bool = True,
    only_supported_clients: bool = False,
    rng: random.Random | None = None,
) -> int:
    """Тик раз в 2 минуты (из минутного цикла metrics.py):
    для питомцев пользователей в сети догоняет шаги похода и постит спокойную мысль в дневник."""
    from .presence import is_online

    now = now or timezone.now()
    rng = rng or random.Random()
    posted = 0
    qs = Pet.objects.select_related("owner").filter(
        owner__is_bot=False,
        owner__deactivated_at__isnull=True,
    )
    if only_supported_clients:
        from .compat import COMPAT_MIN_BUILDS
        from .models import Device
        min_build = COMPAT_MIN_BUILDS["pet_rpg"]
        eligible_ids = (
            Device.objects.filter(revoked_at__isnull=True, app_build__gte=min_build)
            .values_list("profile_id", flat=True)
            .distinct()
        )
        qs = qs.filter(owner_id__in=eligible_ids)
    pets = qs[:1000]
    for pet in pets:
        if only_online and not is_online(pet.owner_id):
            continue
        try:
            advance_pet_rpg(pet, now=now, allow_auto_start=False, send_push=True, rng=rng)
            pet.refresh_from_db()
            if maybe_post_pet_thought(pet, now=now, emit_ws=True, rng=rng):
                posted += 1
        except Exception:
            logger.exception("pet_rpg: thought tick failed pet=%s", pet.id)
    return posted


# ── Косвенные действия хозяина: «Посылка» и «Весточка из дома» ──────────────

def send_parcel(pet: Pet, me: Profile, now=None, *, rng: random.Random | None = None) -> dict:
    """📦 Посылка с гостинцем: кормит в дороге, смягчает ворчание в голодном рейде и баффает удачу."""
    from .pets import current_level

    now = now or timezone.now()
    rng = rng or random.Random()
    with transaction.atomic():
        pet = Pet.objects.select_for_update().select_related("owner").get(id=pet.id)
        if pet.owner_id != me.id:
            raise RpgError("Это не ваш питомец", status=403)
        exp = _active_expedition(pet)
        if not exp:
            raise RpgError("Питомец сейчас не в походе", code="not_in_expedition", status=409)
        if exp.parcel_count >= PARCEL_MAX_PER_TRIP:
            raise RpgError("На этот поход посылок уже хватит — рюкзак лопнет!", code="parcel_limit", status=429)
        if int(pet.bond or 0) < PARCEL_BOND_COST:
            raise RpgError(
                f"Не хватает внимания ({pet.bond}/{PARCEL_BOND_COST}) — покормите питомца или пообщайтесь в чатах",
                code="low_bond",
                status=400,
            )
        pet.bond = int(pet.bond) - PARCEL_BOND_COST
        pet.level = min(100.0, current_level(pet, now) + PARCEL_CARE_GAIN)
        pet.level_at = now
        exp.parcel_count = int(exp.parcel_count or 0) + 1
        exp.luck_bonus = min(0.50, round(float(exp.luck_bonus or 0.0) + PARCEL_LUCK_GAIN, 3))
        add_xp(pet, PARCEL_XP_GAIN, exp=exp, now=now, rng=rng)
        pet.save(update_fields=["bond", "level", "level_at", "xp", "rpg_level"])
        exp.save(update_fields=["parcel_count", "luck_bonus", "xp_earned"])

        entry = _add_diary(
            pet,
            "parcel",
            build_parcel_text(pet.species, exp.kind == PetExpedition.KIND_HUNGER, rng, sex=pet.sex),
            exp=exp,
            meta={"bond_spent": PARCEL_BOND_COST, "care_gain": PARCEL_CARE_GAIN, "xp": PARCEL_XP_GAIN},
            created_at=now,
        )
    _push_pet_rpg_ws(pet, {"event": "parcel_sent", "entry_id": str(entry.id)})
    return {"entry": entry, "pet": pet, "expedition": exp}


def send_letter(pet: Pet, me: Profile, text: str, now=None, *, rng: random.Random | None = None) -> dict:
    """📩 Весточка из дома: доходит через случайности, подталкивает событие и вызывает остроумный ответ (Haiku / шаблон)."""
    now = now or timezone.now()
    rng = rng or random.Random()
    clean = " ".join(str(text or "").split())[:LETTER_TEXT_MAX]
    if not clean:
        raise RpgError("Напишите короткую фразу для питомца", code="empty_letter", status=400)

    # Сначала атомарно списываем связь и фиксируем весточку, потом дергаем LLM вне транзакции БД!
    with transaction.atomic():
        pet = Pet.objects.select_for_update().select_related("owner").get(id=pet.id)
        if pet.owner_id != me.id:
            raise RpgError("Это не ваш питомец", status=403)
        exp = _active_expedition(pet)
        if not exp:
            raise RpgError("Питомец сейчас не в походе", code="not_in_expedition", status=409)
        if exp.letter_count >= LETTER_MAX_PER_TRIP:
            raise RpgError("Голубиная почта устала — на этот поход весточек уже достаточно", code="letter_limit", status=429)
        if int(pet.bond or 0) < LETTER_BOND_COST:
            raise RpgError(
                f"Не хватает внимания ({pet.bond}/{LETTER_BOND_COST}) — покормите питомца или пообщайтесь в чатах",
                code="low_bond",
                status=400,
            )

        pet.bond = int(pet.bond) - LETTER_BOND_COST
        exp.letter_count = int(exp.letter_count or 0) + 1
        exp.luck_bonus = min(0.50, round(float(exp.luck_bonus or 0.0) + LETTER_LUCK_GAIN, 3))

        # Подталкиваем событие: по ключевым словам или случайно
        low = clean.lower()
        stash_item = None
        effect_kind = "luck"
        if any(w in low for w in ("дом", "быстр", "скор", "возвращ", "home", "hurry", "fast", "빨리", "집")):
            effect_kind = "speed"
            remaining = (exp.ends_at - now).total_seconds()
            if remaining > 900:
                exp.ends_at = max(now + timedelta(minutes=10), exp.ends_at - timedelta(minutes=12))
        elif rng.random() < 0.45:
            from .pet_rpg_pool import location_entries
            choices = location_entries(location_info(exp.location_id), "item", hunger=exp.kind == PetExpedition.KIND_HUNGER)
            if choices:
                chosen = make_pet_item(rng.choice(choices), now=now)
                if try_add_to_pockets(pet, chosen, allow_evict_junk=True)[0]:
                    effect_kind = "stash"
                    stash_item = chosen

        add_xp(pet, LETTER_XP_GAIN, exp=exp, now=now, rng=rng)
        pet.save(update_fields=["bond", "pockets", "xp", "rpg_level"])
        exp.save(update_fields=["letter_count", "luck_bonus", "ends_at", "xp_earned"])

        species_snap = pet.species
        sex_snap = pet.sex
        name_snap = pet_display_name(pet, owner_lang(pet))
        loc_snap = exp.location_id
        hunger_snap = exp.kind == PetExpedition.KIND_HUNGER
        lang = owner_lang(pet)

    delivery = rng.choice(LETTER_DELIVERIES)
    reply_text, ai_generated = generate_letter_reply(
        species=species_snap,
        pet_name=name_snap,
        location_id=loc_snap,
        delivery_text=delivery[lang],
        owner_text=clean,
        lang=lang,
        hunger=hunger_snap,
        sex=sex_snap,
        rng=rng,
    )
    texts = build_letter_entry_texts(species_snap, delivery, clean, reply_text, lang, effect_kind, rng, sex=sex_snap)
    entry = _add_diary(
        pet,
        "letter",
        texts,
        exp=exp,
        location_id=loc_snap,
        meta={
            "letter_text": clean,
            "reply": reply_text,
            "delivery": delivery["code"],
            "effect": effect_kind,
            "ai_generated": ai_generated,
            "bond_spent": LETTER_BOND_COST,
            "xp": LETTER_XP_GAIN,
        },
        created_at=now,
    )
    if stash_item:
        _add_diary(
            pet, "loot", build_item_found_text(
                pet.species, stash_item["name"], stash_item["emoji"], None, rng,
                sex=pet.sex, bag_tier=pet.bag_tier,
            ), exp=exp, item=stash_item, meta={"item_code": stash_item["code"], "source": "stash"},
            created_at=now + timedelta(microseconds=1),
        )
    _push_pet_rpg_ws(pet, {"event": "letter_replied", "entry_id": str(entry.id)})
    return {"entry": entry, "reply": reply_text, "ai_generated": ai_generated, "pet": pet, "expedition": exp}


# ── Смена вида: ироничная заметка о перевоплощении в дневник и активный чат ──

def handle_species_change(
    pet: Pet,
    old_species: str,
    new_species: str,
    *,
    active_chat_id: str | None = None,
    request=None,
) -> PetDiaryEntry | None:
    """После смены облика в гардеробе: запись о перевоплощении в дневник + реплика в активный чат хозяина."""
    from .views import _notify_new_message
    if request is not None:
        from .compat import COMPAT_MIN_BUILDS, client_supports
        if not client_supports(request, COMPAT_MIN_BUILDS["pet_rpg"]):
            return None

    now = timezone.now()
    texts = build_reincarnation_text(old_species, new_species, sex=pet.sex)
    entry = _add_diary(
        pet,
        "reincarnation",
        texts,
        meta={"old_species": old_species, "new_species": new_species},
        created_at=now,
    )

    # Определяем активный чат хозяина (не секретный и не канал)
    target_chat = None
    if pet.chat_id:
        cand = Chat.objects.filter(id=pet.chat_id, kind__in=("direct", "group", "saved")).first()
        if cand:
            target_chat = cand
    if not target_chat and active_chat_id:
        try:
            cand = Chat.objects.filter(id=active_chat_id, kind__in=("direct", "group", "saved")).first()
            if cand and ChatParticipant.objects.filter(chat=cand, user=pet.owner).exists():
                target_chat = cand
        except Exception:
            target_chat = None
    if not target_chat and pet.last_chat_id and pet.last_chat_at and (now - pet.last_chat_at) <= timedelta(minutes=20):
        cand = Chat.objects.filter(id=pet.last_chat_id, kind__in=("direct", "group", "saved")).first()
        if cand and ChatParticipant.objects.filter(chat=cand, user=pet.owner).exists():
            target_chat = cand

    if target_chat:
        lang = owner_lang(pet)
        sp_name = species_label(new_species, lang)
        p_name = pet_display_name(pet, lang)
        note_body = texts.get(lang) or texts["ru"]
        header_map = {
            "ru": f"📓 Дневник питомца · {p_name} ({sp_name}, Ур. {pet.rpg_level})",
            "en": f"📓 Pet Diary · {p_name} ({sp_name}, Lv. {pet.rpg_level})",
            "ko": f"📓 펫 일기 · {p_name} ({sp_name}, Lv. {pet.rpg_level})",
        }
        msg_text = f"{header_map[lang]}\n«{note_body}»"
        try:
            msg = Message.objects.create(chat=target_chat, sender=pet.owner, content=msg_text)
            Chat.objects.filter(id=target_chat.id).update(updated_at=now)
            _notify_new_message(msg, pet.owner, request)
        except Exception:
            logger.exception("pet_rpg: reincarnation chat post failed pet=%s chat=%s", pet.id, target_chat.id)
    return entry


# ── Визит в активный чат на самовыгуле ───────────────────────────────────────

def visit_active_chat(pet: Pet, me: Profile, chat_id: str | None) -> tuple[Pet, bool]:
    """Сообщить серверу об открытом чате хозяина.
    При follow_owner=True — переводит питомца (если не в голодном рейде).
    При follow_owner=False — запоминает last_chat, и если питомец свободен (не в походе),
    он с шансом сам заглядывает в этот чат погулять."""
    from .pets import ChatFull, NotInChat, move

    now = timezone.now()
    if not chat_id:
        return pet, False

    chat = None
    try:
        chat = Chat.objects.filter(id=chat_id, kind__in=("direct", "group", "secret")).first()
    except Exception:
        return pet, False
    if not chat or not ChatParticipant.objects.filter(chat=chat, user=me).exists():
        return pet, False

    pet.last_chat = chat
    pet.last_chat_at = now
    pet.save(update_fields=["last_chat", "last_chat_at"])

    exp = _active_expedition(pet)
    if exp:
        return pet, False

    if pet.follow_owner:
        try:
            pet = move(pet, me, str(chat.id))
            return pet, True
        except (NotInChat, ChatFull):
            return pet, False

    # Самовыгул: если питомец дома и не в походе, может сам заглянуть в активный чат хозяина
    if pet.chat_id == chat.id:
        return pet, True
    cd_key = f"pet:roam_visit:{pet.id}:{chat.id}"
    if cache.add(cd_key, 1, 300):
        # 45% шанс заглянуть пообщаться к хозяину на самовыгуле
        if random.random() < 0.45:
            try:
                pet = move(pet, me, str(chat.id))
                return pet, True
            except (NotInChat, ChatFull):
                return pet, False
    return pet, False


# ── Сериализация для API ─────────────────────────────────────────────────────

def diary_entry_json(entry: PetDiaryEntry, lang: str = "ru") -> dict:
    loc = LOCATION_BY_ID_SAFE(entry.location_id)
    return {
        "id": str(entry.id),
        "kind": entry.kind,
        "species": entry.species,
        "location_id": entry.location_id,
        "location_name": loc["name"] if loc else None,
        "location_emoji": loc["emoji"] if loc else "",
        "text": _entry_text_for(entry, lang),
        "texts": entry.texts or {"ru": entry.text},
        "meta": entry.meta or {},
        "created_at": entry.created_at.isoformat(),
    }


def LOCATION_BY_ID_SAFE(loc_id: str) -> dict | None:
    if not loc_id:
        return None
    from .pet_rpg_pool import resolve_custom_location
    return resolve_custom_location(loc_id)


def expedition_json(exp: PetExpedition, now=None) -> dict:
    now = now or timezone.now()
    loc = location_info(exp.location_id)
    rem_s = max(0, int((exp.ends_at - now).total_seconds()))
    total_s = max(1, int((exp.ends_at - exp.started_at).total_seconds()))
    progress = max(0.0, min(1.0, 1.0 - rem_s / total_s))
    return {
        "id": str(exp.id),
        "kind": exp.kind,
        "trigger": exp.trigger,
        "status": exp.status,
        "location_id": exp.location_id,
        "location_name": loc["name"],
        "location_emoji": loc["emoji"],
        "started_at": exp.started_at.isoformat(),
        "ends_at": exp.ends_at.isoformat(),
        "remaining_sec": rem_s,
        "remaining_min": max(1, (rem_s + 59) // 60) if rem_s > 0 else 0,
        "progress": round(progress, 3),
        "steps_done": exp.steps_done,
        "parcel_count": exp.parcel_count,
        "parcel_max": PARCEL_MAX_PER_TRIP,
        "letter_count": exp.letter_count,
        "letter_max": LETTER_MAX_PER_TRIP,
        "xp_earned": exp.xp_earned,
    }


def rpg_summary_json(pet: Pet, viewer: Profile | None = None, now=None) -> dict:
    now = now or timezone.now()
    bag = bag_info(pet.bag_tier)
    pockets = _normalize_pockets(pet)
    exp = _active_expedition(pet)
    if exp:
        status = "hunger_raid" if exp.kind == PetExpedition.KIND_HUNGER else "expedition"
    elif pet.follow_owner:
        status = "following"
    else:
        status = "roaming"
    trophies_pending = sum(1 for it in pockets if str(it.get("kind", "")).startswith("trophy_"))
    return {
        "rpg_level": int(pet.rpg_level or 1),
        "xp": int(pet.xp or 0),
        "xp_next": xp_for_next_level(pet.rpg_level),
        "bag_tier": bag["tier"],
        "bag_code": bag["code"],
        "bag_name": bag["name"],
        "bag_emoji": bag["emoji"],
        "slots_used": len(pockets),
        "slots_total": bag["slots"],
        "trophies_pending": trophies_pending,
        "bond": int(pet.bond or 0),
        "bond_max": BOND_MAX,
        "status": status,
        "follow_owner": bool(pet.follow_owner),
        "expeditions_completed": int(pet.expeditions_completed or 0),
        "active_expedition": expedition_json(exp, now) if exp else None,
    }


def rpg_full_json(pet: Pet, me: Profile, now=None, limit: int = DIARY_WINDOW) -> dict:
    from .pets import current_level, pet_json
    from .pzd import can_gift_with_pzd

    now = now or timezone.now()
    lang = norm_lang(getattr(me, "language", "ru"))
    summary = rpg_summary_json(pet, me, now)
    pockets = _normalize_pockets(pet)
    exp = _active_expedition(pet)
    lv = current_level(pet, now)
    ok_pzd, pzd_days_left = can_gift_with_pzd(me)

    entries = list(_diary(pet)[:min(limit, DIARY_WINDOW)])
    return {
        "pet": pet_json(pet, me, now=now, include_rpg=True),
        "summary": summary,
        "pockets": pockets,
        "equipment": pet.equipment if isinstance(pet.equipment, dict) else {},
        "bag_tiers": list(BAG_TIERS),
        "diary": [diary_entry_json(e, lang) for e in entries],
        "can_send_now": bool(not exp and not pet.follow_owner and lv >= HUNGER_THRESHOLD),
        "can_parcel": bool(exp and exp.parcel_count < PARCEL_MAX_PER_TRIP and int(pet.bond or 0) >= PARCEL_BOND_COST),
        "can_letter": bool(exp and exp.letter_count < LETTER_MAX_PER_TRIP and int(pet.bond or 0) >= LETTER_BOND_COST),
        "parcel_cost": PARCEL_BOND_COST,
        "letter_cost": LETTER_BOND_COST,
        "pzd_eligible": ok_pzd,
        "pzd_days_left": pzd_days_left,
        "pzd_weekly_earned": weekly_pzd_earned(me, pet, now),
        "pzd_weekly_cap": PZD_WEEKLY_CAP,
    }


# ── API Views ────────────────────────────────────────────────────────────────

def _me(request):
    return getattr(request.user, "profile", None)


class PetRpgStateView(APIView):
    """GET /api/pets/rpg/ — полное состояние Zero-RPG, карманов, текущей вылазки и дневника."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        pet = Pet.objects.select_related("owner").filter(owner=me).first() if me else None
        if not pet:
            return Response({"error": "Питомца нет"}, status=404)
        advance_pet_rpg(pet, allow_auto_start=False, send_push=False)
        pet.refresh_from_db()
        maybe_post_pet_thought(pet, emit_ws=False)
        pet.refresh_from_db()
        try:
            limit = max(1, min(100, int(request.query_params.get("limit", 40))))
        except (TypeError, ValueError):
            limit = 40
        return Response(rpg_full_json(pet, me, limit=limit))


class PetRpgStartView(APIView):
    """POST /api/pets/rpg/start/ — кнопка «Отправить сейчас» в режиме самовыгула."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        me = _me(request)
        pet = Pet.objects.select_related("owner").filter(owner=me).first() if me else None
        if not pet:
            return Response({"error": "Питомца нет"}, status=404)
        advance_pet_rpg(pet, allow_auto_start=False, send_push=False)
        pet.refresh_from_db()
        try:
            start_expedition(pet, kind=PetExpedition.KIND_NORMAL, trigger="manual", send_push=False)
        except RpgError as e:
            return Response({"error": e.message, "code": e.code}, status=e.status)
        pet.refresh_from_db()
        return Response(rpg_full_json(pet, me), status=201)


class PetRpgParcelView(APIView):
    """POST /api/pets/rpg/parcel/ — отправить «📦 Посылку с гостинцем» в активный поход."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        me = _me(request)
        pet = Pet.objects.select_related("owner").filter(owner=me).first() if me else None
        if not pet:
            return Response({"error": "Питомца нет"}, status=404)
        advance_pet_rpg(pet, allow_auto_start=False, send_push=False)
        pet.refresh_from_db()
        try:
            res = send_parcel(pet, me)
        except RpgError as e:
            return Response({"error": e.message, "code": e.code}, status=e.status)
        pet.refresh_from_db()
        lang = norm_lang(getattr(me, "language", "ru"))
        return Response({
            **rpg_full_json(pet, me),
            "entry": diary_entry_json(res["entry"], lang),
        })


class PetRpgLetterView(APIView):
    """POST /api/pets/rpg/letter/ {text} — отправить «📩 Весточку из дома» с ответом питомца."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        me = _me(request)
        pet = Pet.objects.select_related("owner").filter(owner=me).first() if me else None
        if not pet:
            return Response({"error": "Питомца нет"}, status=404)
        advance_pet_rpg(pet, allow_auto_start=False, send_push=False)
        pet.refresh_from_db()
        try:
            res = send_letter(pet, me, request.data.get("text", ""))
        except RpgError as e:
            return Response({"error": e.message, "code": e.code}, status=e.status)
        pet.refresh_from_db()
        lang = norm_lang(getattr(me, "language", "ru"))
        return Response({
            **rpg_full_json(pet, me),
            "entry": diary_entry_json(res["entry"], lang),
            "reply": res["reply"],
            "ai_generated": res["ai_generated"],
        })


class PetRpgVisitView(APIView):
    """POST /api/pets/rpg/visit/ {chat_id} — отметить активный чат хозяина (для самовыгула и перевоплощений)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .pets import pet_json

        me = _me(request)
        pet = Pet.objects.select_related("owner").filter(owner=me).first() if me else None
        if not pet:
            return Response({"pet": None, "visited": False})
        advance_pet_rpg(pet, allow_auto_start=False, send_push=False)
        pet.refresh_from_db()
        pet, visited = visit_active_chat(pet, me, request.data.get("chat_id"))
        return Response({"pet": pet_json(pet, me, include_rpg=True), "visited": visited})


class PetRpgDiaryView(APIView):
    """Окно дневника или отдельный архив находок (?history=1)."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        pet = Pet.objects.filter(owner=me).first() if me else None
        if not pet:
            return Response({"entries": [], "has_more": False})
        try:
            limit = max(1, min(DIARY_WINDOW, int(request.query_params.get("limit", DIARY_WINDOW))))
        except (TypeError, ValueError):
            limit = DIARY_WINDOW
        qs = _diary(pet)
        if request.query_params.get("history") == "1":
            qs = qs.filter(in_history=True)
        else:
            qs = qs.filter(pk__in=qs.values("pk")[:DIARY_WINDOW])
        before = (request.query_params.get("before") or "").strip()
        if before:
            try:
                dt = datetime.fromisoformat(before.replace("Z", "+00:00"))
                if timezone.is_naive(dt):
                    dt = timezone.make_aware(dt)
                earlier = Q(created_at__lt=dt)
                if request.query_params.get("before_id"):
                    earlier |= Q(created_at=dt, pk__lt=uuid.UUID(request.query_params["before_id"]))
                qs = qs.filter(earlier)
            except ValueError:
                return Response({"error": "Некорректный указатель страницы"}, status=400)
        rows = list(qs[:limit + 1])
        has_more = len(rows) > limit
        rows = rows[:limit]
        lang = norm_lang(getattr(me, "language", "ru"))
        return Response({
            "entries": [diary_entry_json(e, lang) for e in rows],
            "has_more": has_more,
        })
