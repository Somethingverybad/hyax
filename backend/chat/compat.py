"""Слой обратной совместимости и определения актуальной сборки клиента.

Позволяет:
1. Узнавать номер сборки вызывающего клиента (`client_build(request)`) из
   DeviceJWTAuthentication (кэшировано по did) или заголовка X-App-Build.
2. Ограничивать выдачу новых/несовместимых полей и значений старым клиентам
   через `client_supports(request, min_build)` (по аналогии с VpnNode.min_build).
3. Получать актуальный номер опубликованной сборки из OTA-манифеста в S3
   (с коротким кэшем и безопасным фоллбэком на локальную БД).
"""
import json
import threading
import time
import urllib.request

from django.db.models import Max

OTA_MANIFEST_URL = "https://storage.yandexcloud.net/hyax-public/ota/manifest.json"
MANIFEST_CACHE_TTL = 60

# Реестр минимальных сборок для фич, требующих осторожной выкатки.
COMPAT_MIN_BUILDS = {
    "vibe_title": 1415,
    "device_ping": 1416,
    "pet_acc_gift": 1460,
    "pet_rpg": 1485,
}

_manifest_lock = threading.Lock()
_manifest_cache = {"expires": 0.0, "data": None}


def parse_build(value) -> int:
    """Безопасный разбор номера сборки (целое 0..9_999_999)."""
    if value is None or isinstance(value, bool):
        return 0
    try:
        n = int(str(value).strip())
    except (TypeError, ValueError):
        return 0
    if n < 0:
        return 0
    return min(n, 9_999_999)


def client_build(request) -> int:
    """Номер сборки клиента из request (кэш DeviceJWTAuthentication, X-App-Build или X-Requested-With)."""
    if request is None:
        return 0
    cached = parse_build(getattr(request, "client_build", 0))
    if cached > 0:
        return cached
    meta = getattr(request, "META", None) or {}
    from_hdr = parse_build(meta.get("HTTP_X_APP_BUILD"))
    if from_hdr > 0:
        return from_hdr
    xrw = str(meta.get("HTTP_X_REQUESTED_WITH") or "").strip()
    if xrw.startswith("wyx-build-"):
        return parse_build(xrw[len("wyx-build-"):])
    return 0


def client_supports(request, min_build: int, *, allow_unknown: bool = False) -> bool:
    """Проверяет, поддерживает ли клиент фичу начиная с `min_build`."""
    if min_build <= 0:
        return True
    build = client_build(request)
    if build == 0:
        return allow_unknown
    return build >= min_build


def latest_published_build(force: bool = False) -> dict:
    """Актуальная опубликованная сборка из OTA-манифеста (кэш 60с, фоллбэк на БД)."""
    now = time.time()
    with _manifest_lock:
        if not force and _manifest_cache["data"] and _manifest_cache["expires"] > now:
            return dict(_manifest_cache["data"])

    fetched = None
    try:
        req = urllib.request.Request(
            f"{OTA_MANIFEST_URL}?t={int(now)}",
            headers={"User-Agent": "hyax-backend/1.0"},
        )
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            if resp.status == 200:
                raw = json.loads(resp.read(16384).decode("utf-8"))
                build = parse_build(raw.get("build"))
                version = str(raw.get("version") or "").strip()[:32]
                if build > 0:
                    fetched = {
                        "build": build,
                        "version": version,
                        "min_native": raw.get("min_native") if isinstance(raw.get("min_native"), dict) else {},
                        "source": "ota",
                    }
    except Exception:
        fetched = None

    if fetched:
        with _manifest_lock:
            _manifest_cache["data"] = fetched
            _manifest_cache["expires"] = now + MANIFEST_CACHE_TTL
        return dict(fetched)

    # Если S3 временно недоступен — возвращаем последний успешный снимок, если он был.
    with _manifest_lock:
        if _manifest_cache["data"]:
            return dict(_manifest_cache["data"])

    # Последний резерв — максимальный известный app_build среди активных устройств в БД.
    from .models import Device
    agg = Device.objects.filter(revoked_at__isnull=True, app_build__gt=0).aggregate(m=Max("app_build"))
    max_b = parse_build(agg.get("m"))
    version = ""
    if max_b > 0:
        ver = (
            Device.objects.filter(revoked_at__isnull=True, app_build=max_b)
            .exclude(app_version="")
            .values_list("app_version", flat=True)
            .first()
        )
        if ver:
            version = f"{ver}-{max_b}"
    return {"build": max_b, "version": version, "min_native": {}, "source": "fallback"}
