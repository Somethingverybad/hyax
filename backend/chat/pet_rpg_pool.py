"""Ручной словарь Zero-RPG из Студии (локации, мысли, монстры, события, предметы).

Хранится в модели PetRpgPoolEntry и управляется администраторами через
/studio#/pet-rpg (API /api/pets/rpg/studio/pool/).
"""
from __future__ import annotations

import hashlib
import logging
import re
import uuid

from django.core.cache import cache
from django.db import IntegrityError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import PetRpgPoolEntry
from .serializers import is_admin_profile

logger = logging.getLogger(__name__)

VALID_KINDS = (
    PetRpgPoolEntry.KIND_REACTION,
    PetRpgPoolEntry.KIND_ENCOUNTER,
    PetRpgPoolEntry.KIND_THOUGHT,
    PetRpgPoolEntry.KIND_LOCATION,
    PetRpgPoolEntry.KIND_MONSTER,
    PetRpgPoolEntry.KIND_EVENT,
    PetRpgPoolEntry.KIND_ITEM,
)
VALID_TIERS = ("common", "uncommon", "rare")
VALID_ITEM_CATEGORIES = ("snack", "talisman", "artifact", "junk")
VALID_ITEM_RARITIES = ("common", "uncommon", "rare", "epic")
DEFAULT_ITEM_VALUE = {"common": 8, "uncommon": 18, "rare": 30, "epic": 45}
ENCOUNTER_VARS = {
    "campfire": ("owner", "pet", "species"),
    "trade": ("owner", "pet", "species", "given", "got"),
    "shared_food": ("owner", "pet", "species", "given"),
    "received_food": ("owner", "pet", "species", "got"),
    "monster_chat": ("monster",),
    "monster_sale": ("monster", "given", "xp"),
    "monster_trade": ("monster", "given", "got"),
    "monster_gift": ("monster", "got"),
}
REACTIONS = {
    "find": "Находка предмета", "no_room": "Находка не поместилась",
    "eat_snack": "Перекус", "sell_junk": "Продажа находки", "talisman": "Применение талисмана",
    "visit": "Вход в чат", "trick": "Фокус",
    "idle": "Бездействие", "depart": "Начало похода", "hunger_depart": "Побег за едой",
    "return": "Возвращение", "hunger_return": "Возвращение из голодного рейда", "recall": "Отзыв домой",
    "battle_win": "Победа", "battle_loss": "Поражение", "trophy": "Трофей для хозяина",
    "friend": "Новый питомец", "bag_upgrade": "Новая сумка", "level_up": "Новый уровень",
    "letter": "Весточка из дома", "parcel": "Посылка", "reincarnation": "Смена вида",
    "feed": "Хозяин покормил", "pet": "Хозяин погладил",
    "guest_feed": "Угостили в гостях", "guest_pet": "Погладили в гостях",
}
ITEM_REACTIONS = ("find", "no_room", "eat_snack", "sell_junk", "talisman")
THOUGHT_MODES = ("all", "expedition", "hunger", "roam", "follow")
ALLOWED_VARS = frozenset({"loc", "bag", "bag_type", "bag_acc", "bag_in", "bag_into", "Bag_in", "item"})
_BRACE_RE = re.compile(r"\{([^{}]*)\}")

POOL_CACHE_TTL = 60


def _cache_key(kind: str) -> str:
    return f"pet:rpg:pool:v5:{kind}"


def invalidate_pool_cache(kind: str | None = None) -> None:
    kinds = (kind,) if kind else VALID_KINDS
    for k in kinds:
        cache.delete(_cache_key(k))
    cache.delete("pet:rpg:pool:v5:loc_map")


def _clean_text(s: object, max_len: int = 240) -> str:
    txt = str(s or "").strip()
    txt = re.sub(r"<[^>]+>", "", txt)
    txt = " ".join(txt.split())
    return txt[:max_len]


def _validate_ru_template(ru: str, allowed=ALLOWED_VARS, *, gender=True) -> str | None:
    """Проверить русскую строку на (а)/(ла), непарные скобки и неизвестные переменные."""
    if "(а)" in ru or "(ла)" in ru or "/а)" in ru:
        return "Вместо (а)/(ла) используйте разметку {муж|жен}, например {пошёл|пошла}"
    if any(c in _BRACE_RE.sub("", ru) for c in "{}"):
        return "Непарные фигурные скобки { }"
    for m in _BRACE_RE.finditer(ru):
        inner = m.group(1)
        if gender and "|" in inner:
            parts = inner.split("|")
            if len(parts) != 2 or not parts[0].strip() or not parts[1].strip():
                return f"Некорректная форма рода {{{inner}}} — используйте {{муж|жен}}"
        elif inner not in allowed:
            return f"Недоступная вставка {{{inner}}}"
    return None


def _code_for(kind: str, ru_text: str) -> str:
    norm = " ".join((ru_text or "").lower().split())
    h = hashlib.sha1(f"{kind}:{norm}".encode("utf-8")).hexdigest()[:12]
    prefix = {"reaction": "rx", "encounter": "ec", "thought": "th", "location": "loc", "monster": "mn", "event": "ev", "item": "it"}.get(kind, kind[:2])
    return f"{prefix}_{h}"


def _serialize_entry(entry: PetRpgPoolEntry) -> dict:
    return {
        "id": str(entry.id),
        "kind": entry.kind,
        "code": entry.code,
        "payload": entry.payload if isinstance(entry.payload, dict) else {},
        "source": entry.source,
        "created_at": entry.created_at.isoformat(),
    }


LOCATION_KINDS = ("monster", "event", "item")


def _selection(raw, kind):
    """Нет поля / null — общий список, [] — ничего, иначе только выбранные коды."""
    codes = raw.get(f"{kind}_codes")
    if codes is None:
        return None, None
    if not isinstance(codes, list) or not all(isinstance(c, str) for c in codes):
        return None, "Некорректный список записей"
    known = set(PetRpgPoolEntry.objects.filter(kind=kind).values_list("code", flat=True))
    if kind == "item":
        from .pet_rpg_text import PET_ITEMS
        known.update(it["code"] for it in PET_ITEMS)
    if set(codes) - known:
        title = {"monster": "монстров", "item": "предметов", "event": "событий"}[kind]
        return None, f"Обновите список {title} — выбранная запись не найдена"
    return list(dict.fromkeys(codes)), None


def _monster_options(raw, species_names):
    options = {}
    codes, error = _selection(raw, "item")
    if error:
        return None, error
    if codes is not None:
        options["item_codes"] = codes

    scenes = raw.get("dialogues", [])
    if not isinstance(scenes, list) or len(scenes) > 50:
        return None, "Допускается до 50 диалогов на монстра"
    for index, scene in enumerate(scenes, 1):
        if not isinstance(scene, dict):
            return None, f"Недопустимый диалог №{index}"
        species = scene.get("species", "all")
        if not isinstance(species, str) or (species != "all" and species not in species_names):
            return None, f"Неизвестный вид питомца в диалоге №{index}"
        cleaned = {"species": species}
        for lang in ("ru", "en", "ko"):
            pair = scene.get(lang, {})
            if not isinstance(pair, dict):
                return None, f"Некорректный перевод в диалоге №{index}"
            values = {}
            for field in ("line", "reaction"):
                value = pair.get(field, "")
                if not isinstance(value, str) or len(value.strip()) > 180:
                    return None, f"Диалог №{index} — до 180 символов на фразу"
                value = _clean_text(value, 180)
                error = _validate_ru_template(value, (), gender=lang == "ru")
                if error:
                    return None, f"Диалог №{index} ({lang.upper()}): {error}"
                if value:
                    values[field] = value
            if not values and lang != "ru":
                continue
            if len(values) != 2:
                return None, f"Диалог №{index} ({lang.upper()}) — заполните и реплику монстра, и реакцию питомца"
            cleaned[lang] = values
        options.setdefault("dialogues", []).append(cleaned)
    return options, None


def _clean_payload(kind: str, data: dict, existing: PetRpgPoolEntry | None = None) -> tuple[dict | None, str | None, str | None]:
    """Валидация входа из Студии для любого типа записи.
    Возвращает (payload, code, error)."""
    from .pet_rpg_text import SPECIES_NAMES

    raw = data.get("payload") if isinstance(data.get("payload"), dict) else data
    if not isinstance(raw, dict):
        return None, None, "Некорректные данные"

    if existing:
        previous = existing.payload
        if "name" in previous:
            names = raw.get("name", raw)
            if not isinstance(names, dict):
                return None, None, "Некорректное название"
            raw = {**previous, **raw, "name": {**previous["name"], **names}}
        else:
            raw = {**previous, **raw}

    if kind in ("thought", "event", "encounter", "reaction"):
        ru = _clean_text(raw.get("ru"), 220)
        if len(ru) < 3:
            return None, None, "Введите текст на русском (минимум 3 символа)"
        payload = {lang: _clean_text(raw.get(lang), 220) or ru for lang in ("ru", "en", "ko")}
        allowed = ALLOWED_VARS
        if kind == "reaction":
            action = _clean_text(raw.get("action"), 24)
            if action not in REACTIONS:
                return None, None, "Выберите действие"
            sp = _clean_text(raw.get("species", "all"), 24).lower()
            if sp != "all" and sp not in SPECIES_NAMES:
                return None, None, "Неизвестный вид питомца"
            payload.update(action=action, species=sp)
            allowed = ALLOWED_VARS - {"loc", "item"}
            if action in ITEM_REACTIONS:
                allowed = allowed | {"item"}
                if raw.get("item_code"):
                    codes, error = _selection({"item_codes": [raw["item_code"]]}, "item")
                    if error:
                        return None, None, error
                    payload["item_code"] = codes[0]
            elif raw.get("item_code"):
                return None, None, "Для этой реплики нельзя выбрать предмет"
        elif kind == "encounter":
            action = _clean_text(raw.get("action"), 24)
            if action not in ENCOUNTER_VARS:
                return None, None, "Выберите тип встречи"
            payload["action"] = action
            allowed = ENCOUNTER_VARS[action]
        else:
            default = "all" if kind == "thought" else "expedition"
            mode = raw.get("mode", default)
            if mode not in (THOUGHT_MODES if kind == "thought" else ("expedition", "hunger")):
                return None, None, "Неизвестный режим"
            payload["mode"] = mode
            if kind == "thought":
                sp = _clean_text(raw.get("species", "all"), 24).lower()
                if sp != "all" and sp not in SPECIES_NAMES:
                    return None, None, "Неизвестный вид питомца"
                payload["species"] = sp
            else:
                allowed = ALLOWED_VARS - {"item"}
                if raw.get("location_only"):
                    payload["location_only"] = True
        for lang in ("ru", "en", "ko"):
            err = _validate_ru_template(payload[lang], allowed, gender=payload[lang] == ru)
            if err:
                return None, None, f"{lang.upper()}: {err}"
        key = payload.get("action", payload.get("species", ""))
        if kind == "reaction":
            key = f"{key}:{payload['species']}:{payload.get('item_code', '')}"
        code = existing.code if existing else _code_for(kind, f"{key}:{ru}")
        return payload, code, None

    if kind == PetRpgPoolEntry.KIND_LOCATION:
        name_raw = raw.get("name") if isinstance(raw.get("name"), dict) else raw
        ru = _clean_text(name_raw.get("ru"), 80)
        if len(ru) < 2:
            return None, None, "Введите название локации (минимум 2 символа)"
        en = _clean_text(name_raw.get("en"), 80) or ru
        ko = _clean_text(name_raw.get("ko"), 80) or ru
        emoji = _clean_text(raw.get("emoji"), 8) or "📍"
        hunger_ok = bool(raw.get("hunger_ok"))
        code = existing.code if existing else _code_for(kind, ru)
        payload = {
            "id": code,
            "emoji": emoji,
            "hunger_ok": hunger_ok,
            "name": {"ru": ru, "en": en, "ko": ko},
        }
        for target in LOCATION_KINDS:
            codes, error = _selection(raw, target)
            if error:
                return None, None, error
            if codes is not None:
                payload[f"{target}_codes"] = codes
        return payload, code, None

    if kind == PetRpgPoolEntry.KIND_MONSTER:
        name_raw = raw.get("name") if isinstance(raw.get("name"), dict) else raw
        ru = _clean_text(name_raw.get("ru"), 80)
        if len(ru) < 2:
            return None, None, "Введите имя монстра (минимум 2 символа)"
        en = _clean_text(name_raw.get("en"), 80) or ru
        ko = _clean_text(name_raw.get("ko"), 80) or ru
        emoji = _clean_text(raw.get("emoji"), 8) or "👾"
        options, error = _monster_options(raw, SPECIES_NAMES)
        if error:
            return None, None, error
        attitude = raw.get("attitude", "hostile")
        if attitude not in ("hostile", "neutral", "friendly"):
            return None, None, "Неизвестное отношение монстра"
        tier = _clean_text(raw.get("tier") or "common", 16).lower()
        if tier not in VALID_TIERS:
            tier = "common"
        code = existing.code if existing else _code_for(kind, ru)
        payload = {
            "code": code,
            "emoji": emoji,
            "tier": tier,
            "attitude": attitude,
            **options,
            "name": {"ru": ru, "en": en, "ko": ko},
        }
        return payload, code, None

    if kind == PetRpgPoolEntry.KIND_ITEM:
        name_raw = raw.get("name") if isinstance(raw.get("name"), dict) else raw
        ru = _clean_text(name_raw.get("ru"), 80)
        if len(ru) < 2:
            return None, None, "Введите название предмета (минимум 2 символа)"
        en = _clean_text(name_raw.get("en"), 80) or ru
        ko = _clean_text(name_raw.get("ko"), 80) or ru
        emoji = _clean_text(raw.get("emoji"), 8) or "🎒"
        category = _clean_text(raw.get("category") or "junk", 16).lower()
        if category not in VALID_ITEM_CATEGORIES:
            category = "junk"
        rarity = _clean_text(raw.get("rarity") or "common", 16).lower()
        if rarity not in VALID_ITEM_RARITIES:
            rarity = "common"
        try:
            value = int(raw.get("value")) if raw.get("value") not in (None, "") else DEFAULT_ITEM_VALUE[rarity]
        except (TypeError, ValueError):
            value = DEFAULT_ITEM_VALUE[rarity]
        value = max(1, min(100, value))
        code = existing.code if existing else _code_for(kind, ru)
        payload = {
            "code": code,
            "emoji": emoji,
            "category": category,
            "rarity": rarity,
            "value": value,
            "name": {"ru": ru, "en": en, "ko": ko},
        }
        return payload, code, None

    return None, None, "Неизвестный тип таблицы"


# ── Кэшируемые выборки для движка Zero-RPG ──────────────────────────────────

def get_dynamic_entries(kind: str, limit: int | None = None) -> list[dict]:
    """Вернуть записи указанного типа из таблицы Студии (с коротким кэшем)."""
    key = _cache_key(kind)
    cached = cache.get(key)
    if cached is not None:
        return cached[:limit]
    try:
        rows = list(
            PetRpgPoolEntry.objects.filter(kind=kind)
            .order_by("-created_at")
            .values("code", "payload")
        )
    except Exception:
        return []
    out: list[dict] = []
    for row in rows:
        p = row["payload"]
        if not isinstance(p, dict):
            continue
        item = dict(p)
        if kind == PetRpgPoolEntry.KIND_LOCATION and not item.get("id"):
            item["id"] = row["code"]
        if kind in LOCATION_KINDS:
            item["code"] = row["code"]
        out.append(item)
    cache.set(key, out, POOL_CACHE_TTL)
    return out[:limit]


def get_dynamic_locations() -> list[dict]:
    out = []
    for loc in get_dynamic_entries(PetRpgPoolEntry.KIND_LOCATION):
        nm = loc.get("name")
        if isinstance(nm, dict) and nm.get("ru") and loc.get("id"):
            ru = nm["ru"]
            out.append({
                "id": str(loc["id"]),
                **{k: loc[k] for k in ("monster_codes", "event_codes", "item_codes") if k in loc},
                "emoji": str(loc.get("emoji") or "📍"),
                "hunger_ok": bool(loc.get("hunger_ok")),
                "name": {"ru": ru, "en": nm.get("en") or ru, "ko": nm.get("ko") or ru},
            })
    return out


def resolve_custom_location(loc_id: str) -> dict | None:
    if not loc_id:
        return None
    lmap = cache.get("pet:rpg:pool:v5:loc_map")
    if lmap is None:
        lmap = {loc["id"]: loc for loc in get_dynamic_locations()}
        cache.set("pet:rpg:pool:v5:loc_map", lmap, POOL_CACHE_TTL)
    return lmap.get(loc_id)


def get_dynamic_items() -> list[dict]:
    out = []
    for it in get_dynamic_entries(PetRpgPoolEntry.KIND_ITEM):
        nm = it.get("name")
        if isinstance(nm, dict) and nm.get("ru") and it.get("code"):
            ru = nm["ru"]
            cat = it.get("category") if it.get("category") in VALID_ITEM_CATEGORIES else "junk"
            rar = it.get("rarity") if it.get("rarity") in VALID_ITEM_RARITIES else "common"
            out.append({
                "code": str(it["code"]),
                "category": cat,
                "rarity": rar,
                "emoji": str(it.get("emoji") or "🎒"),
                "value": max(1, min(100, int(it.get("value") or DEFAULT_ITEM_VALUE[rar]))),
                "name": {"ru": ru, "en": nm.get("en") or ru, "ko": nm.get("ko") or ru},
            })
    return out


def location_entries(location: dict, kind: str, *, hunger=False) -> list[dict]:
    """Ограничения места касаются находок на тропе. У монстров свой список добычи."""
    if kind == "item":
        from .pet_rpg_text import PET_ITEMS
        entries = list(PET_ITEMS) + get_dynamic_items()
        if hunger:
            entries = [it for it in entries if it["category"] in ("junk", "snack")]
    else:
        entries = get_dynamic_entries(kind)
    codes = location.get(f"{kind}_codes")
    if codes is None:
        return [e for e in entries if not e.get("location_only")]
    allowed = set(codes)
    return [e for e in entries if e["code"] in allowed]


def reaction_templates(action, species, item_code=None, *, specific_only=False):
    """Приоритет точного предмета, затем вида питомца, затем общих фраз."""
    if action not in REACTIONS:
        return []
    candidates = []
    best = -1
    for row in get_dynamic_entries("reaction"):
        if row.get("action") != action or row.get("species", "all") not in ("all", species):
            continue
        target = row.get("item_code")
        if (target and target != item_code) or (specific_only and not target):
            continue
        priority = 2 * bool(target) + (row.get("species") == species)
        if priority > best:
            best, candidates = priority, []
        if priority == best:
            candidates.append(row)
    return candidates


def get_dynamic_thoughts(species: str | None = None) -> tuple[list[dict], list[dict]]:
    """Разделяет мысли из Студии на (под конкретный вид, общие для всех видов)."""
    sp_list: list[dict] = []
    common_list: list[dict] = []
    for th in get_dynamic_entries(PetRpgPoolEntry.KIND_THOUGHT):
        ru = th.get("ru")
        if not ru:
            continue
        sp = str(th.get("species") or "all").lower()
        if sp and sp != "all":
            if species and sp == species:
                sp_list.append(th)
        else:
            common_list.append(th)
    common_list.extend(reaction_templates("idle", species))
    return sp_list, common_list


def _builtins_snapshot() -> dict:
    from .pet_rpg_text import PET_ITEMS, SPECIES_NAMES

    return {
        "reaction": [],
        "thought": [],
        "encounter": [],
        "location": [],
        "monster": [],
        "event": [],
        "item": list(PET_ITEMS),
        "species": [{"id": "all", "label": "Все виды"}] + [
            {"id": k, "label": v["ru"]} for k, v in SPECIES_NAMES.items()
        ],
    }


# ── API для Студии (/studio#/pet-rpg) ───────────────────────────────────────

class PetRpgStudioPoolView(APIView):
    """GET / POST /api/pets/rpg/studio/pool/ — управление таблицами словаря Zero-RPG (только админ)."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        me = getattr(request.user, "profile", None)
        if not me or not is_admin_profile(me):
            return Response({"error": "Редактор словаря питомцев доступен только администратору"}, status=403)
        kind = (request.query_params.get("kind") or "").strip().lower()
        qs = PetRpgPoolEntry.objects.all().order_by("-created_at")
        if kind in VALID_KINDS:
            qs = qs.filter(kind=kind)
        entries = [_serialize_entry(e) for e in qs]
        counts = {k: 0 for k in VALID_KINDS}
        for e in entries:
            if e["kind"] in counts:
                counts[e["kind"]] += 1
        snap = _builtins_snapshot()
        return Response({
            "entries": entries,
            "counts": counts,
            "species": snap["species"],
            "encounter_vars": ENCOUNTER_VARS,
            "reaction_actions": REACTIONS,
            "item_reactions": ITEM_REACTIONS,
            "builtins": {k: snap[k] for k in VALID_KINDS},
        })

    def post(self, request):
        me = getattr(request.user, "profile", None)
        if not me or not is_admin_profile(me):
            return Response({"error": "Редактор словаря питомцев доступен только администратору"}, status=403)
        kind = _clean_text(request.data.get("kind"), 16).lower()
        if kind not in VALID_KINDS:
            return Response({"error": "Укажите тип записи (thought, location, monster, event, encounter, item, reaction)"}, status=400)
        payload, code, err = _clean_payload(kind, request.data)
        if err or payload is None or not code:
            return Response({"error": err or "Некорректные данные"}, status=400)
        if PetRpgPoolEntry.objects.filter(code=code).exists():
            return Response({"error": "Такая запись уже есть в таблице"}, status=409)
        try:
            entry = PetRpgPoolEntry.objects.create(
                kind=kind,
                code=code,
                payload=payload,
                source="studio",
            )
        except IntegrityError:
            code = f"{code}_{uuid.uuid4().hex[:4]}"
            if kind == PetRpgPoolEntry.KIND_LOCATION:
                payload["id"] = code
            elif kind in (PetRpgPoolEntry.KIND_MONSTER, PetRpgPoolEntry.KIND_ITEM):
                payload["code"] = code
            entry = PetRpgPoolEntry.objects.create(
                kind=kind,
                code=code,
                payload=payload,
                source="studio",
            )
        invalidate_pool_cache(kind)
        return Response({"entry": _serialize_entry(entry)}, status=201)


class PetRpgStudioPoolDetailView(APIView):
    """PATCH / DELETE /api/pets/rpg/studio/pool/<uuid:pk>/ — редактирование и удаление записи."""
    permission_classes = [IsAuthenticated]

    def patch(self, request, pk):
        me = getattr(request.user, "profile", None)
        if not me or not is_admin_profile(me):
            return Response({"error": "Редактор словаря питомцев доступен только администратору"}, status=403)
        entry = PetRpgPoolEntry.objects.filter(pk=pk).first()
        if not entry:
            return Response({"error": "Запись не найдена"}, status=404)
        payload, _code, err = _clean_payload(entry.kind, request.data, existing=entry)
        if err or payload is None:
            return Response({"error": err or "Некорректные данные"}, status=400)
        entry.payload = payload
        entry.source = "studio"
        entry.save(update_fields=["payload", "source"])
        invalidate_pool_cache(entry.kind)
        return Response({"entry": _serialize_entry(entry)})

    def delete(self, request, pk):
        me = getattr(request.user, "profile", None)
        if not me or not is_admin_profile(me):
            return Response({"error": "Редактор словаря питомцев доступен только администратору"}, status=403)
        entry = PetRpgPoolEntry.objects.filter(pk=pk).first()
        if not entry:
            return Response({"error": "Запись не найдена"}, status=404)
        kind = entry.kind
        if kind in LOCATION_KINDS:
            places = PetRpgPoolEntry.objects.filter(kind="location").values_list("payload", flat=True)
            linked = [p["name"]["ru"] for p in places if entry.code in (p.get(f"{kind}_codes") or [])]
            if linked:
                return Response({"error": "Сначала уберите запись из локаций — " + ", ".join(linked)}, status=409)
        if kind == "location":
            from .models import PetExpedition
            if PetExpedition.objects.filter(location_id=entry.code, status=PetExpedition.STATUS_ACTIVE).exists():
                return Response({"error": "В этой локации ещё есть питомцы. Дождитесь конца походов."}, status=409)
        if kind == "item":
            if PetRpgPoolEntry.objects.filter(kind="reaction", payload__item_code=entry.code).exists():
                return Response({"error": "Сначала отвяжите предмет во вкладке «Реплики»"}, status=409)
            for monster in PetRpgPoolEntry.objects.filter(kind="monster").values_list("payload", flat=True):
                if entry.code in (monster.get("item_codes") or []):
                    name = monster["name"]["ru"]
                    return Response({"error": f"Сначала уберите предмет из списка монстра «{name}»"}, status=409)
        entry.delete()
        invalidate_pool_cache(kind)
        return Response({"ok": True})
