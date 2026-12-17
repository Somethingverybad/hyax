"""Устройства и сеансы: кто вошёл в аккаунт, выход с конкретного устройства
и со всех сразу.

Токен несёт claim did (device_id клиента). На каждом запросе
DeviceJWTAuthentication сверяет: устройство не отозвано (Device.revoked_at)
и токен выдан не раньше Profile.sessions_valid_from (это «выйти со всех»,
накрывает и старые токены без did). Проверка кэшируется на 20 секунд в
процессе — одного лишнего запроса к базе на каждый вызов API не нужно.

Отозванное устройство получает по личному сокету {"type": "session_revoked"}
и само стирает кэш и выходит (клиент: lib/forceLogout.ts).
"""
from django.utils import timezone
from rest_framework import exceptions, permissions
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken

from .compat import latest_published_build, parse_build
from .models import Device, Profile, PushToken

from .device_auth import DEVICE_RE, _cache, check_token  # noqa: F401

VALID_PLATFORMS = {"ios", "android", "desktop", "web"}
VALID_CHANNELS = {"main", "test", "web", ""}


class DeviceTokenRefreshSerializer(TokenRefreshSerializer):
    """Обновление access по refresh — с той же проверкой сеанса."""
    def validate(self, attrs):
        refresh = RefreshToken(attrs["refresh"])
        user_id = refresh.get("user_id")
        pid = Profile.objects.filter(user_id=user_id).values_list("id", flat=True).first()
        if pid:
            check_token(pid, refresh.payload)
            did = refresh.get("did")
            if did:
                Device.objects.filter(profile_id=pid, device_id=did).update(last_seen=timezone.now())
        return super().validate(attrs)


def attach_device(user, data):
    """При входе: запомнить устройство и вернуть did для claim (или '')."""
    did = (data.get("device_id") or "").strip()
    if not DEVICE_RE.match(did):
        return ""
    profile = getattr(user, "profile", None)
    if not profile:
        return ""
    now = timezone.now()
    app_build = parse_build(data.get("app_build"))
    native_build = str(data.get("native_build") or "").strip()[:32]
    ota_channel = str(data.get("ota_channel") or "").strip()[:16]
    if ota_channel not in VALID_CHANNELS:
        ota_channel = ""
    defaults = {
        "name": (data.get("device_name") or "")[:120],
        "platform": (data.get("platform") or "")[:16],
        "app_version": (data.get("app_version") or "")[:32],
        "app_build": app_build,
        "native_build": native_build,
        "ota_channel": ota_channel,
        "last_seen": now,
        "revoked_at": None,
    }
    if app_build > 0:
        defaults["build_reported_at"] = now
    Device.objects.update_or_create(
        profile=profile, device_id=did,
        defaults=defaults,
    )
    _cache.pop((profile.id, did), None)
    try:
        from .referrals import maybe_unlock_referral_reward
        maybe_unlock_referral_reward(profile)
    except Exception:
        pass
    return did


def _notify(profile, data):
    from asgiref.sync import async_to_sync
    from channels.layers import get_channel_layer
    layer = get_channel_layer()
    if not layer:
        return
    try:
        async_to_sync(layer.group_send)(f"user_{profile.id}", {"type": "notification", "data": {"type": "session_revoked", **data}})
    except Exception:
        pass


def _current_did(request):
    tok = getattr(request, "auth", None)
    try:
        return tok.get("did") or "" if tok is not None else ""
    except Exception:
        return ""


class DevicesView(APIView):
    """GET — устройства с действующим входом; текущее помечено."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = getattr(request.user, "profile", None)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        cur = _current_did(request)
        rows = Device.objects.filter(profile=me, revoked_at__isnull=True).order_by("-last_seen")
        return Response({
            "current": cur,
            "devices": [{
                "device_id": d.device_id, "name": d.name, "platform": d.platform, "app_version": d.app_version,
                "app_build": d.app_build, "native_build": d.native_build,
                "created_at": d.created_at.isoformat(), "last_seen": d.last_seen.isoformat(), "current": d.device_id == cur,
            } for d in rows],
        })


class DevicePingView(APIView):
    """POST account/devices/ping/ — фиксация текущей версии, билда и канала OTA."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        me = getattr(request.user, "profile", None)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        data = request.data if isinstance(request.data, dict) else {}
        did = _current_did(request) or str(data.get("device_id") or "").strip()
        if not did or not DEVICE_RE.match(did):
            return Response({"error": "Некорректный идентификатор устройства"}, status=400)

        existing = Device.objects.filter(profile=me, device_id=did).first()
        if existing and existing.revoked_at is not None:
            return Response({"detail": "Сеанс завершён — войдите снова", "code": "session_revoked"}, status=401)

        now = timezone.now()
        app_version = str(data.get("app_version") or "").strip()[:32]
        app_build = parse_build(data.get("app_build"))
        native_build = str(data.get("native_build") or "").strip()[:32]
        ota_channel = str(data.get("ota_channel") or "").strip()[:16]
        if ota_channel not in VALID_CHANNELS:
            ota_channel = ""
        platform = str(data.get("platform") or "").strip().lower()[:16]
        name = str(data.get("device_name") or "").strip()[:120]

        if existing:
            fields = ["last_seen"]
            existing.last_seen = now
            if app_version:
                existing.app_version = app_version
                fields.append("app_version")
            if app_build > 0:
                existing.app_build = app_build
                existing.build_reported_at = now
                fields.extend(["app_build", "build_reported_at"])
            if native_build:
                existing.native_build = native_build
                fields.append("native_build")
            if ota_channel or data.get("ota_channel") == "":
                existing.ota_channel = ota_channel
                fields.append("ota_channel")
            if platform in VALID_PLATFORMS:
                existing.platform = platform
                fields.append("platform")
            if name:
                existing.name = name
                fields.append("name")
            existing.save(update_fields=list(dict.fromkeys(fields)))
            reported_build = existing.app_build
        else:
            Device.objects.create(
                profile=me,
                device_id=did,
                name=name,
                platform=platform if platform in VALID_PLATFORMS else "",
                app_version=app_version,
                app_build=app_build,
                native_build=native_build,
                ota_channel=ota_channel,
                last_seen=now,
                build_reported_at=now if app_build > 0 else None,
            )
            reported_build = app_build

        _cache.pop((me.id, did), None)
        latest = latest_published_build()
        return Response({
            "ok": True,
            "app_build": reported_build,
            "latest_build": latest["build"],
            "latest_version": latest["version"],
        })


class DeviceRevokeView(APIView):
    """POST account/devices/<device_id>/revoke/ — завершить сеанс на устройстве."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, device_id):
        me = getattr(request.user, "profile", None)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        d = Device.objects.filter(profile=me, device_id=device_id).first()
        if not d:
            return Response({"error": "Устройство не найдено"}, status=404)
        d.revoked_at = timezone.now()
        d.save(update_fields=["revoked_at"])
        _cache.pop((me.id, device_id), None)
        PushToken.objects.filter(user=me, device_id=device_id).delete()  # пуши туда больше не идут
        _notify(me, {"device_id": device_id})
        return Response({"ok": True, "self": device_id == _current_did(request)})


class DevicesRevokeOthersView(APIView):
    """POST account/devices/revoke-others/ — выйти везде, кроме этого устройства.
    Старые токены без did тоже перестают работать (sessions_valid_from)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        me = getattr(request.user, "profile", None)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        cur = _current_did(request)
        now = timezone.now()
        n = Device.objects.filter(profile=me, revoked_at__isnull=True).exclude(device_id=cur).update(revoked_at=now)
        # Пуш-токены остальных устройств — долой; без device_id (старые клиенты) тоже:
        # кому из них можно доверять, уже не известно, перерегистрируются при запуске.
        PushToken.objects.filter(user=me).exclude(device_id=cur).delete()
        me.sessions_valid_from = now
        me.save(update_fields=["sessions_valid_from"])
        # Текущий токен выдан раньше now — переоформляем его, чтобы это
        # устройство не вылетело вместе с остальными.
        for k in [k for k in _cache if k[0] == me.id]:
            _cache.pop(k, None)
        refresh = RefreshToken.for_user(request.user)
        if cur:
            refresh["did"] = cur
            Device.objects.filter(profile=me, device_id=cur).update(revoked_at=None, last_seen=now)
        _notify(me, {"all_except": cur})
        return Response({"ok": True, "revoked": n, "refresh": str(refresh), "access": str(refresh.access_token)})
