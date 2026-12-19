"""Автопополнение словаря Zero-RPG (мысли, монстры, события) через OpenRouter.

Раз в неделю (из минутного цикла pets.maybe_send_reminders в фоновом потоке
bgthread.spawn) запрашивает 20 новых коротких записей в ироничном стиле:
- 10 спокойных мыслей для дневника (`kind="thought"`)
- 6 абсурдных монстров для битв в походах (`kind="monster"`)
- 4 дорожных события (`kind="event"`)
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re

import httpx

from .models import PetRpgPoolEntry

logger = logging.getLogger(__name__)

MAX_POOL_PER_KIND = 300
DEFAULT_POOL_MODEL = "openai/gpt-4o"


def _code_for(kind: str, ru_text: str) -> str:
    norm = " ".join((ru_text or "").lower().split())
    h = hashlib.sha1(f"{kind}:{norm}".encode("utf-8")).hexdigest()[:16]
    return f"{kind[:2]}_{h}"


def _clean_text(s: object, max_len: int = 220) -> str:
    txt = str(s or "").strip()
    txt = re.sub(r"<[^>]+>", "", txt)
    txt = " ".join(txt.split())
    return txt[:max_len]


def _bad_ru(ru: str) -> bool:
    """Отсеиваем кривые формы вроде забыл(а), нашёл(ла) и непарные скобки."""
    if "(а)" in ru or "(ла)" in ru or "/а)" in ru:
        return True
    if ru.count("{") != ru.count("}"):
        return True
    return False


def _extract_json(raw: str) -> dict:
    s = (raw or "").strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*|\s*```$", "", s, flags=re.I | re.S).strip()
    m = re.search(r"\{.*\}", s, flags=re.S)
    if not m:
        raise ValueError("no JSON object in OpenRouter response")
    return json.loads(m.group(0))


def _trim_pool(kind: str) -> None:
    overflow = list(
        PetRpgPoolEntry.objects.filter(kind=kind)
        .order_by("-created_at")
        .values_list("id", flat=True)[MAX_POOL_PER_KIND:]
    )
    if overflow:
        PetRpgPoolEntry.objects.filter(id__in=overflow).delete()


def refill_rpg_pool(
    *,
    thoughts_count: int = 10,
    monsters_count: int = 6,
    events_count: int = 4,
    timeout: float = 25.0,
) -> dict:
    """Сгенерировать и сохранить в БД новую пачку мыслей, монстров и событий через OpenRouter."""
    from .translate import _openrouter_key, _openrouter_on, _ssl_for

    if not _openrouter_on():
        logger.info("pet_rpg_pool: OpenRouter not configured, skipping refill")
        return {"ok": False, "reason": "not_configured", "added": 0}

    model = (
        os.environ.get("PET_RPG_POOL_MODEL")
        or DEFAULT_POOL_MODEL
    )
    base = (os.environ.get("OPENROUTER_BASE_URL") or "https://openrouter.ai/api/v1").rstrip("/")
    headers = {"HTTP-Referer": "https://wyx.su", "X-Title": "WYX"}
    if _openrouter_key():
        headers["Authorization"] = f"Bearer {_openrouter_key()}"
    if os.environ.get("OPENROUTER_RELAY_TOKEN"):
        headers["X-Relay-Token"] = os.environ["OPENROUTER_RELAY_TOKEN"]

    system = (
        "You are a sharp, genuinely funny Russian comedy writer creating short idle Zero-RPG pet diary lines "
        "for a messenger app. Think crisp, witty, absurd everyday humor in natural idiomatic Russian (not stiff translated English). "
        "Avoid clichés like 'статистика говорит', 'новый скилл', 'система достижений'. Make each line punchy and memorable. "
        "Do NOT mention 'Godville' or copyrighted game names. No profanity, no politics. "
        "CRITICAL Russian grammar rule: NEVER write (а) or (ла) or /(а). "
        "If a Russian past-tense verb refers to the pet itself, ALWAYS use ONLY curly tokens {муж|жен}, e.g. {пошёл|пошла}, {думал|думала}, {нашёл|нашла}, {решил|решила}. "
        "Do NOT apply {муж|жен} to inanimate objects (e.g. write 'сундук был пуст', NOT 'сундук {был|была} пуст'). "
        "Reply with STRICT valid JSON only, no markdown fences."
    )
    user = (
        f"Generate exactly:\n"
        f"- {thoughts_count} entries in \"thoughts\": array of {{\"ru\": \"...\", \"en\": \"...\", \"ko\": \"...\"}} (short 1-2 sentence diary thoughts, max 160 chars)\n"
        f"- {monsters_count} entries in \"monsters\": array of {{\"emoji\": \"1 emoji\", \"tier\": \"common|uncommon|rare\", \"name\": {{\"ru\": \"...\", \"en\": \"...\", \"ko\": \"...\"}}}} (funny absurd monster names)\n"
        f"- {events_count} entries in \"events\": array of {{\"ru\": \"...\", \"en\": \"...\", \"ko\": \"...\"}} (short trail encounter events, max 160 chars)\n"
    )

    try:
        r = httpx.post(
            f"{base}/chat/completions",
            headers=headers,
            json={
                "model": model,
                "temperature": 0.95,
                "max_tokens": 2200,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
            },
            timeout=timeout,
            verify=_ssl_for(os.environ.get("OPENROUTER_RELAY_CA") or ""),
        )
        r.raise_for_status()
        content = r.json()["choices"][0]["message"]["content"]
        data = _extract_json(content)
    except Exception as e:
        logger.warning("pet_rpg_pool: refill failed (%s: %s)", type(e).__name__, e)
        return {"ok": False, "reason": type(e).__name__, "added": 0}

    added = {"thought": 0, "monster": 0, "event": 0}

    for item in (data.get("thoughts") or [])[:thoughts_count]:
        if not isinstance(item, dict):
            continue
        ru = _clean_text(item.get("ru"), 180)
        en = _clean_text(item.get("en"), 180)
        ko = _clean_text(item.get("ko"), 180)
        if len(ru) < 8 or not en or not ko or _bad_ru(ru):
            continue
        code = _code_for("thought", ru)
        _, created = PetRpgPoolEntry.objects.get_or_create(
            code=code,
            defaults={"kind": PetRpgPoolEntry.KIND_THOUGHT, "payload": {"ru": ru, "en": en, "ko": ko}, "source": "openrouter"},
        )
        if created:
            added["thought"] += 1

    for item in (data.get("monsters") or [])[:monsters_count]:
        if not isinstance(item, dict):
            continue
        name = item.get("name")
        if not isinstance(name, dict):
            continue
        ru = _clean_text(name.get("ru"), 60)
        en = _clean_text(name.get("en"), 60)
        ko = _clean_text(name.get("ko"), 60)
        emoji = _clean_text(item.get("emoji"), 8) or "👾"
        tier = str(item.get("tier") or "common").lower()
        if tier not in ("common", "uncommon", "rare"):
            tier = "common"
        if len(ru) < 3 or not en or not ko:
            continue
        code = _code_for("monster", ru)
        _, created = PetRpgPoolEntry.objects.get_or_create(
            code=code,
            defaults={
                "kind": PetRpgPoolEntry.KIND_MONSTER,
                "payload": {"emoji": emoji, "tier": tier, "name": {"ru": ru, "en": en, "ko": ko}},
                "source": "openrouter",
            },
        )
        if created:
            added["monster"] += 1

    for item in (data.get("events") or [])[:events_count]:
        if not isinstance(item, dict):
            continue
        ru = _clean_text(item.get("ru"), 180)
        en = _clean_text(item.get("en"), 180)
        ko = _clean_text(item.get("ko"), 180)
        if len(ru) < 8 or not en or not ko or _bad_ru(ru):
            continue
        code = _code_for("event", ru)
        _, created = PetRpgPoolEntry.objects.get_or_create(
            code=code,
            defaults={"kind": PetRpgPoolEntry.KIND_EVENT, "payload": {"ru": ru, "en": en, "ko": ko}, "source": "openrouter"},
        )
        if created:
            added["event"] += 1

    for k in ("thought", "monster", "event"):
        _trim_pool(k)

    total = sum(added.values())
    logger.info("pet_rpg_pool: refilled %s items via %s (%s)", total, model, added)
    return {"ok": True, "model": model, "added": total, "breakdown": added}


def get_dynamic_entries(kind: str, limit: int = 80) -> list[dict]:
    """Вернуть свежие записи указанного типа из автопополняемого пула."""
    return list(
        PetRpgPoolEntry.objects.filter(kind=kind)
        .order_by("-created_at")
        .values_list("payload", flat=True)[:limit]
    )
