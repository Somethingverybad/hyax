"""Комнаты совместного просмотра и прослушивания.

Единая сущность Room заменяет «Эфиры» (Station) и «Плейлисты собеседников»:
- mode = 'idle'  — ожидание (режим не выбран)
- mode = 'music' — серверный плейлист с мгновенной синхронизацией и перемоткой
- mode = 'video' — локальный видеофайл у каждого участника с синхронным таймингом

Вся реалтайм-доставка идёт через RoomConsumer (ws/room/<id>/), плюс
heartbeat RoomParticipantView на случай кратковременных обрывов.
"""
from __future__ import annotations

import logging
import os
import random
import uuid
from datetime import timedelta

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import permissions
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import (
    Block,
    Chat,
    ChatParticipant,
    Playlist,
    PlaylistTrack,
    Room,
    RoomAccess,
    RoomBan,
    RoomMessage,
    RoomParticipant,
)
from .radio import (
    LISTENER_TTL,
    MIN_DURATION,
    UPCOMING,
    _following,
    _ms,
    _new_round,
    _queue,
    _rebase,
    fill_durations,
    fill_durations_later,
)
from .serializers import PlaylistTrackSerializer

logger = logging.getLogger(__name__)

ROOM_CHAT_LIMIT = 100


def _me(request):
    from .views import _prof
    return _prof(request)


def _brief(p):
    return {"id": str(p.id), "username": p.username, "avatar_url": p.avatar_url}


def _can_control(room: Room, me) -> bool:
    if not me:
        return False
    if room.channel_id:
        return ChatParticipant.objects.filter(
            chat_id=room.channel_id, user=me, role__in=("owner", "admin")
        ).exists()
    return room.owner_id == me.id


def _controller_ids(room: Room) -> set[str]:
    if room.channel_id:
        return {
            str(uid)
            for uid in ChatParticipant.objects.filter(
                chat_id=room.channel_id, role__in=("owner", "admin")
            ).values_list("user_id", flat=True)
        }
    return {str(room.owner_id)}


def _is_banned(room: Room, me) -> bool:
    if not me:
        return False
    return RoomBan.objects.filter(room=room, profile=me).exists()


def _has_unlocked(room: Room, me) -> bool:
    if not room.has_password:
        return True
    if _can_control(room, me):
        return True
    return RoomAccess.objects.filter(
        room=room, profile=me, password_version=room.password_version
    ).exists()


def _resolve_room(pk) -> Room | None:
    try:
        uid = uuid.UUID(str(pk))
    except (ValueError, TypeError):
        return None
    qs = Room.objects.select_related("owner", "channel", "playlist")
    return qs.filter(id=uid).first() or qs.filter(legacy_station_id=uid).first()


def visible_rooms(me):
    """Комнаты в списке: свои, каналов где состою, контактов (visibility='contacts'),
    публичные (visibility='public', без заблокированных), а также уже посещённые по ссылке."""
    from .views import _music_contacts

    if not me:
        return Room.objects.none()
    banned_ids = RoomBan.objects.filter(profile=me).values_list("room_id", flat=True)
    if me.is_bot:
        admins = list(
            ChatParticipant.objects.filter(
                user=me, chat__kind="channel", role__in=("owner", "admin")
            ).values_list("chat_id", flat=True)
        )
        return (
            Room.objects.exclude(id__in=banned_ids)
            .filter(Q(owner=me) | Q(channel_id__in=admins))
            .select_related("owner", "channel", "playlist")
        )

    dj = set(
        ChatParticipant.objects.filter(
            chat__participants=me,
            chat__kind="direct",
            chat__bot_started=True,
            user__is_bot=True,
        ).values_list("user_id", flat=True)
    )
    owners = _music_contacts(me) | dj | {me.id}
    channels = list(
        ChatParticipant.objects.filter(user=me, chat__kind="channel").values_list(
            "chat_id", flat=True
        )
    )
    blocked_users = set(
        Block.objects.filter(blocker=me).values_list("blocked_id", flat=True)
    ) | set(
        Block.objects.filter(blocked=me).values_list("blocker_id", flat=True)
    )
    return (
        Room.objects.exclude(id__in=banned_ids)
        .filter(
            Q(owner=me)
            | Q(channel_id__in=channels)
            | (Q(visibility="contacts", channel__isnull=True, owner_id__in=owners))
            | (Q(visibility="public") & ~Q(owner_id__in=blocked_users))
            | Q(participants__profile=me)
            | Q(accesses__profile=me)
        )
        .distinct()
        .select_related("owner", "channel", "playlist")
    )


def _room_cover(room: Room) -> str | None:
    if room.cover_url:
        return room.cover_url
    if room.playlist_id and room.playlist.cover_url:
        return room.playlist.cover_url
    return None


def _active_participants(room: Room, now):
    rows = list(
        RoomParticipant.objects.filter(room=room, seen_at__gte=now - LISTENER_TTL)
        .select_related("profile")
        .order_by("-seen_at")
    )
    rows.sort(key=lambda r: (r.profile_id != room.owner_id,))
    return [
        {
            "id": str(r.profile_id),
            "username": r.profile.username,
            "avatar_url": r.profile.avatar_url,
            "video_ready": bool(r.video_ready),
            "video_file_name": r.video_file_name or "",
            "video_file_size": int(r.video_file_size or 0),
            "is_owner": r.profile_id == room.owner_id,
        }
        for r in rows
    ]


def _music_payload(room: Room, now, *, full=True):
    if room.mode != "music" or not room.playlist_id:
        return None, "", "", 0
    tracks, idx = _rebase(room, now)
    cur = tracks[idx] if idx is not None else None
    now_title = cur.title if cur else ""
    now_artist = cur.artist if cur else ""
    tracks_count = len(tracks)
    if not full:
        return None, now_title, now_artist, tracks_count
    music = {
        "playlist_id": str(room.playlist_id),
        "playlist_name": room.playlist.name if room.playlist_id else "",
        "paused": bool(room.paused_at),
        "shuffle": bool(room.shuffle),
        "tracks_count": tracks_count,
        "now": None,
        "next": [],
        "tracks": PlaylistTrackSerializer(tracks[:200], many=True).data,
    }
    if cur is not None:
        now_item = {
            "track": PlaylistTrackSerializer(cur).data,
            "started_at": _ms(room.anchor_at),
        }
        if room.paused_at:
            now_item["position"] = max(0.0, (room.paused_at - room.anchor_at).total_seconds())
        music["now"] = now_item
        t = room.anchor_at + timedelta(seconds=cur.duration)
        j = idx
        for _ in range(min(UPCOMING, len(tracks) - 1)):
            j = (j + 1) % len(tracks)
            music["next"].append(
                {
                    "track": PlaylistTrackSerializer(tracks[j]).data,
                    "started_at": _ms(t),
                }
            )
            t += timedelta(seconds=tracks[j].duration)
    return music, now_title, now_artist, tracks_count


def _clean_room_video_url(raw) -> str | None:
    if raw is None:
        return ""
    s = str(raw).strip().replace("\\", "/")
    if not s:
        return ""
    if ".." in s or len(s) > 500:
        return None
    if s.startswith("s3://") or s.startswith("/media/"):
        return s
    return None


def _signed_video_url(raw: str) -> str:
    if not raw:
        return ""
    if raw.startswith("s3://"):
        from .s3 import presigned_get_cached, s3_enabled
        if s3_enabled():
            try:
                return presigned_get_cached(raw[len("s3://"):])
            except Exception:
                logger.exception("rooms: presigned_get_cached failed for %s", raw)
                return ""
        return ""
    return raw


def _video_payload(room: Room):
    return {
        "url": room.video_url or "",
        "signed_url": _signed_video_url(room.video_url or ""),
        "name": room.video_name or "",
        "size": int(room.video_size or 0),
        "duration": float(room.video_duration or 0.0),
        "position": float(room.video_position or 0.0),
        "playing": bool(room.video_playing),
        "updated_at": _ms(room.video_updated_at),
    }


def _messages_payload(room: Room):
    rows = list(
        RoomMessage.objects.filter(room=room)
        .select_related("sender")
        .order_by("-created_at")[:ROOM_CHAT_LIMIT]
    )
    rows.reverse()
    return [
        {
            "id": str(m.id),
            "sender": _brief(m.sender),
            "text": m.text,
            "created_at": _ms(m.created_at),
        }
        for m in rows
    ]


def _base_room_dict(room: Room, now):
    return {
        "id": str(room.id),
        "name": room.name,
        "cover_url": _room_cover(room),
        "visibility": room.visibility,
        "has_password": room.has_password,
        "password_version": room.password_version,
        "mode": room.mode,
        "owner": _brief(room.owner),
        "channel": (
            {
                "id": str(room.channel.id),
                "name": room.channel.name,
                "avatar_url": room.channel.avatar_url,
            }
            if room.channel_id
            else None
        ),
        "playlist_id": str(room.playlist_id) if room.playlist_id else None,
        "paused": bool(room.paused_at),
        "shuffle": bool(room.shuffle),
        "legacy_station_id": str(room.legacy_station_id) if room.legacy_station_id else None,
        "created_at": _ms(room.created_at),
    }


def room_summary(room: Room, me, now=None) -> dict:
    now = now or timezone.now()
    unlocked = _has_unlocked(room, me)
    participants = _active_participants(room, now)
    info = _base_room_dict(room, now)
    info["mine"] = room.owner_id == me.id
    info["can_control"] = _can_control(room, me)
    info["unlocked"] = unlocked
    info["participants_count"] = len(participants)
    info["participants_preview"] = [
        {"id": p["id"], "username": p["username"], "avatar_url": p["avatar_url"]}
        for p in participants[:5]
    ]
    if not unlocked:
        info.update(
            {
                "now_title": "",
                "now_artist": "",
                "tracks_count": 0,
                "video_name": "",
                "video_playing": False,
            }
        )
        return info

    _, now_title, now_artist, tracks_count = _music_payload(room, now, full=False)
    info.update(
        {
            "now_title": now_title,
            "now_artist": now_artist,
            "tracks_count": tracks_count,
            "video_name": room.video_name if room.mode == "video" else "",
            "video_playing": bool(room.video_playing) if room.mode == "video" else False,
        }
    )
    return info


def room_state(room: Room, me) -> dict:
    now = timezone.now()
    unlocked = _has_unlocked(room, me)
    can_control = _can_control(room, me)
    participants = _active_participants(room, now)
    info = _base_room_dict(room, now)
    info["mine"] = room.owner_id == me.id
    info["can_control"] = can_control
    info["unlocked"] = unlocked
    info["participants_count"] = len(participants)
    info["participants_preview"] = [
        {"id": p["id"], "username": p["username"], "avatar_url": p["avatar_url"]}
        for p in participants[:5]
    ]

    if not unlocked:
        return {
            "room": info,
            "server_now": _ms(now),
            "music": None,
            "video": None,
            "participants": [],
            "messages": [],
            "bans": [],
        }

    music, now_title, now_artist, tracks_count = _music_payload(room, now, full=True)
    info["now_title"] = now_title
    info["now_artist"] = now_artist
    info["tracks_count"] = tracks_count
    info["video_name"] = room.video_name if room.mode == "video" else ""
    info["video_playing"] = bool(room.video_playing) if room.mode == "video" else False

    bans = []
    if can_control:
        ban_rows = RoomBan.objects.filter(room=room).select_related("profile").order_by("-created_at")
        bans = [_brief(b.profile) for b in ban_rows]

    return {
        "room": info,
        "server_now": _ms(now),
        "music": music,
        "video": _video_payload(room),
        "participants": participants,
        "messages": _messages_payload(room),
        "bans": bans,
    }


def _neutral_room_state(room: Room) -> dict:
    now = timezone.now()
    participants = _active_participants(room, now)
    music, now_title, now_artist, tracks_count = _music_payload(room, now, full=True)
    info = _base_room_dict(room, now)
    info["participants_count"] = len(participants)
    info["participants_preview"] = [
        {"id": p["id"], "username": p["username"], "avatar_url": p["avatar_url"]}
        for p in participants[:5]
    ]
    info["now_title"] = now_title
    info["now_artist"] = now_artist
    info["tracks_count"] = tracks_count
    info["video_name"] = room.video_name if room.mode == "video" else ""
    info["video_playing"] = bool(room.video_playing) if room.mode == "video" else False

    return {
        "room": info,
        "server_now": _ms(now),
        "music": music,
        "video": _video_payload(room),
        "participants": participants,
        "control_ids": list(_controller_ids(room)),
    }


def broadcast_room(room: Room) -> None:
    """Рассылает актуальное состояние комнаты всем подключённым по WebSocket."""
    try:
        layer = get_channel_layer()
        if not layer:
            return
        payload = _neutral_room_state(room)
        async_to_sync(layer.group_send)(
            f"room_{room.id}",
            {"type": "room_state_event", "payload": payload},
        )
    except Exception:
        logger.exception("rooms: не удалось разослать состояние %s", room.id)


def _broadcast_event(room_id, event_type: str, data: dict) -> None:
    try:
        layer = get_channel_layer()
        if not layer:
            return
        async_to_sync(layer.group_send)(
            f"room_{room_id}",
            {"type": event_type, "payload": data},
        )
    except Exception:
        logger.exception("rooms: не удалось отправить событие %s в %s", event_type, room_id)


def _init_music_on_room(room: Room, pl: Playlist, shuffle: bool = False) -> None:
    fill_durations(pl.id, limit=5)
    fill_durations_later(pl.id)
    room.playlist = pl
    room.shuffle = shuffle
    room.shuffle_order = None
    room.paused_at = None
    tracks = _queue(room)
    now = timezone.now()
    if shuffle and tracks:
        tracks = _new_round(room, tracks)
    if tracks:
        room.anchor_track = tracks[0]
        room.anchor_position = tracks[0].position
    else:
        room.anchor_track = None
        room.anchor_position = 0
    room.anchor_at = now


def _drop_room_cover(room: Room) -> None:
    if not room.cover_url or not room.cover_url.startswith("/media/rooms/"):
        return
    path = os.path.join(settings.MEDIA_ROOT, room.cover_url[len("/media/"):])
    try:
        if os.path.isfile(path):
            os.remove(path)
    except OSError:
        logger.warning("rooms: не удалилась обложка %s", path)


def auto_pause_video_if_controller_left(room_id, remaining_profile_ids: set[str]) -> None:
    """Если все контроллеры (владелец / админы канала) вышли из комнаты во время
    воспроизведения видео — ставим видео на паузу и обновляем остальных участников."""
    with transaction.atomic():
        room = Room.objects.select_for_update().filter(id=room_id).first()
        if not room or room.mode != "video" or not room.video_playing:
            return
        if _controller_ids(room) & remaining_profile_ids:
            return
        now = timezone.now()
        elapsed = max(0.0, (now - room.video_updated_at).total_seconds())
        new_pos = room.video_position + elapsed
        if room.video_duration > 0:
            new_pos = min(new_pos, room.video_duration)
        room.video_position = round(new_pos, 3)
        room.video_playing = False
        room.video_updated_at = now
        room.save(update_fields=["video_position", "video_playing", "video_updated_at", "updated_at"])
    broadcast_room(room)


# ---- Эндпоинты ----


class RoomsView(APIView):
    """GET — список видимых комнат + каналы, от имени которых можно создать.
    POST — создать комнату {name, visibility?, password?, mode?, playlist_id?, channel_id?, shuffle?}."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        now = timezone.now()
        rows = [room_summary(r, me, now) for r in visible_rooms(me)[:150]]
        rows.sort(
            key=lambda r: (
                not r["mine"],
                -(r["participants_count"] or 0),
                -(r.get("created_at") or 0),
            )
        )
        channels = Chat.objects.filter(
            kind="channel",
            chatparticipant__user=me,
            chatparticipant__role__in=("owner", "admin"),
        ).distinct()
        return Response(
            {
                "rooms": rows,
                "channels": [
                    {"id": str(c.id), "name": c.name, "avatar_url": c.avatar_url}
                    for c in channels
                ],
            }
        )

    def post(self, request):
        me = _me(request)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)

        name = str(request.data.get("name") or "").strip()[:120]
        if not name:
            return Response({"error": "Введите название комнаты"}, status=400)

        visibility = request.data.get("visibility") or "contacts"
        if visibility not in ("public", "contacts", "link"):
            return Response({"error": "Неверная видимость"}, status=400)

        mode = request.data.get("mode") or ("music" if request.data.get("playlist_id") else "idle")
        if mode not in ("idle", "music", "video"):
            return Response({"error": "Неверный режим"}, status=400)

        channel = None
        if request.data.get("channel_id"):
            channel = Chat.objects.filter(
                id=request.data.get("channel_id"), kind="channel"
            ).first()
            if not channel or not ChatParticipant.objects.filter(
                chat=channel, user=me, role__in=("owner", "admin")
            ).exists():
                return Response(
                    {"error": "Комнату канала создают только его админы"}, status=403
                )

        playlist = None
        if request.data.get("playlist_id"):
            playlist = Playlist.objects.filter(
                id=request.data.get("playlist_id"), owner=me
            ).first()
            if not playlist:
                return Response({"error": "Плейлист не найден"}, status=404)
        elif mode == "music":
            return Response({"error": "Выберите плейлист для режима музыки"}, status=400)

        password = request.data.get("password")
        pw_hash = make_password(str(password)) if password else ""

        shuffle = bool(request.data.get("shuffle"))
        room = Room(
            owner=me,
            channel=channel,
            name=name,
            visibility=visibility,
            password_hash=pw_hash,
            mode=mode,
        )
        if mode == "music" and playlist:
            _init_music_on_room(room, playlist, shuffle=shuffle)
        room.save()
        return Response(room_state(room, me), status=201)


class RoomDetailView(APIView):
    """GET — состояние комнаты (учитывая блокировку паролем и бан).
    PATCH — изменить настройки (название, видимость, пароль, обложку).
    DELETE — удалить комнату."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        me = _me(request)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        room = _resolve_room(pk)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if _is_banned(room, me) and not _can_control(room, me):
            return Response(
                {"error": "Вы заблокированы в этой комнате", "banned": True}, status=403
            )
        return Response(room_state(room, me))

    def patch(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)

        update_fields = ["updated_at"]
        if "name" in request.data:
            name = str(request.data.get("name") or "").strip()[:120]
            if not name:
                return Response({"error": "Введите название комнаты"}, status=400)
            room.name = name
            update_fields.append("name")

        if "visibility" in request.data:
            vis = request.data.get("visibility")
            if vis not in ("public", "contacts", "link"):
                return Response({"error": "Неверная видимость"}, status=400)
            room.visibility = vis
            update_fields.append("visibility")

        password_changed = False
        if "password" in request.data:
            pw = request.data.get("password")
            if pw is None or pw == "":
                if room.password_hash:
                    room.password_hash = ""
                    room.password_version += 1
                    update_fields.extend(["password_hash", "password_version"])
                    password_changed = True
            else:
                room.password_hash = make_password(str(pw))
                room.password_version += 1
                update_fields.extend(["password_hash", "password_version"])
                password_changed = True

        if "cover_url" in request.data and not request.data.get("cover_url"):
            _drop_room_cover(room)
            room.cover_url = ""
            update_fields.append("cover_url")

        room.save(update_fields=list(dict.fromkeys(update_fields)))
        if password_changed and room.has_password:
            _broadcast_event(
                room.id,
                "room_relock_event",
                {
                    "password_version": room.password_version,
                    "control_ids": list(_controller_ids(room)),
                },
            )
        broadcast_room(room)
        return Response(room_state(room, me))

    def delete(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        room_id = str(room.id)
        _drop_room_cover(room)
        room.delete()
        _broadcast_event(room_id, "room_closed_event", {"room_id": room_id})
        return Response(status=204)


class RoomCoverView(APIView):
    """POST — загрузить кастомную обложку комнаты; DELETE — сбросить."""
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        f = request.FILES.get("file")
        if not f:
            return Response({"error": "Файл не передан"}, status=400)
        if f.size > 5 * 1024 * 1024:
            return Response({"error": "Файл больше 5 МБ"}, status=400)
        ext = os.path.splitext(f.name)[1].lower()
        if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
            return Response({"error": "Только картинки"}, status=400)
        target = os.path.join(settings.MEDIA_ROOT, "rooms")
        os.makedirs(target, exist_ok=True)
        _drop_room_cover(room)
        rel = os.path.join("rooms", f"room_{room.id}_{uuid.uuid4().hex[:8]}{ext}")
        with open(os.path.join(settings.MEDIA_ROOT, rel), "wb+") as dst:
            for chunk in f.chunks():
                dst.write(chunk)
        room.cover_url = f"/media/{rel}"
        room.save(update_fields=["cover_url", "updated_at"])
        broadcast_room(room)
        return Response(room_state(room, me))

    def delete(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        _drop_room_cover(room)
        room.cover_url = ""
        room.save(update_fields=["cover_url", "updated_at"])
        broadcast_room(room)
        return Response(room_state(room, me))


class RoomUnlockView(APIView):
    """POST {password} — проверить пароль и запомнить доступ для текущей версии пароля."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        room = _resolve_room(pk)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if _is_banned(room, me) and not _can_control(room, me):
            return Response(
                {"error": "Вы заблокированы в этой комнате", "banned": True}, status=403
            )
        if not room.has_password:
            return Response(room_state(room, me))
        pw = str(request.data.get("password") or "")
        if not check_password(pw, room.password_hash):
            return Response({"error": "Неверный пароль"}, status=403)
        RoomAccess.objects.update_or_create(
            room=room,
            profile=me,
            defaults={
                "password_version": room.password_version,
                "unlocked_at": timezone.now(),
            },
        )
        return Response(room_state(room, me))


class RoomModeView(APIView):
    """POST {mode: 'idle'|'music'|'video', playlist_id?, shuffle?, video_name?, video_size?, video_duration?}."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)

        mode = request.data.get("mode")
        if mode not in ("idle", "music", "video"):
            return Response({"error": "Неверный режим"}, status=400)

        now = timezone.now()
        if mode == "music":
            playlist_id = request.data.get("playlist_id")
            if playlist_id:
                pl = Playlist.objects.filter(id=playlist_id, owner=me).first()
                if not pl:
                    return Response({"error": "Плейлист не найден"}, status=404)
                shuffle = (
                    bool(request.data.get("shuffle"))
                    if "shuffle" in request.data
                    else room.shuffle
                )
                _init_music_on_room(room, pl, shuffle=shuffle)
            elif room.playlist_id:
                fill_durations(room.playlist_id, limit=5)
                fill_durations_later(room.playlist_id)
                if room.paused_at:
                    room.anchor_at += now - room.paused_at
                    room.paused_at = None
                _rebase(room, now)
            else:
                return Response({"error": "Выберите плейлист для режима музыки"}, status=400)
            room.mode = "music"
            room.video_playing = False
        elif mode == "video":
            if room.mode == "music" and not room.paused_at:
                room.paused_at = now
            room.mode = "video"
            if "video_url" in request.data:
                clean_url = _clean_room_video_url(request.data.get("video_url"))
                if clean_url is None:
                    return Response({"error": "Некорректная ссылка на видео"}, status=400)
                room.video_url = clean_url
            if "video_name" in request.data:
                room.video_name = str(request.data.get("video_name") or "")[:255]
                room.video_size = max(0, int(request.data.get("video_size") or 0))
                room.video_duration = max(0.0, float(request.data.get("video_duration") or 0.0))
                room.video_position = 0.0
                room.video_playing = False
                room.video_updated_at = now
        else:
            if room.mode == "music" and not room.paused_at:
                room.paused_at = now
            room.mode = "idle"
            room.video_playing = False
            room.video_updated_at = now

        room.save()
        broadcast_room(room)
        return Response(room_state(room, me))


class RoomControlView(APIView):
    """Управление воспроизведением музыки и видео в комнате (только владелец/админ)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)

        action = request.data.get("action")
        now = timezone.now()

        # ---- Управление видео ----
        if action in ("video_set", "video_play", "video_pause", "video_seek", "video_stop", "video_clear"):
            if room.mode != "video" and action != "video_set":
                return Response({"error": "Комната не в режиме видео"}, status=400)
            if action == "video_set":
                if "url" in request.data:
                    clean_url = _clean_room_video_url(request.data.get("url"))
                    if clean_url is None:
                        return Response({"error": "Некорректная ссылка на видео"}, status=400)
                    room.video_url = clean_url
                room.mode = "video"
                room.video_name = str(request.data.get("name") or "")[:255]
                room.video_size = max(0, int(request.data.get("size") or 0))
                room.video_duration = max(0.0, float(request.data.get("duration") or 0.0))
                room.video_position = 0.0
                room.video_playing = False
                room.video_updated_at = now
            elif action == "video_clear":
                room.video_url = ""
                room.video_name = ""
                room.video_size = 0
                room.video_duration = 0.0
                room.video_position = 0.0
                room.video_playing = False
                room.video_updated_at = now
            elif action == "video_play":
                if "position" in request.data and request.data.get("position") is not None:
                    pos = max(0.0, float(request.data.get("position") or 0.0))
                elif room.video_playing:
                    pos = room.video_position + max(0.0, (now - room.video_updated_at).total_seconds())
                else:
                    pos = room.video_position
                if room.video_duration > 0:
                    pos = min(pos, room.video_duration)
                room.video_position = round(pos, 3)
                room.video_playing = True
                room.video_updated_at = now
            elif action == "video_pause":
                if "position" in request.data and request.data.get("position") is not None:
                    pos = max(0.0, float(request.data.get("position") or 0.0))
                elif room.video_playing:
                    pos = room.video_position + max(0.0, (now - room.video_updated_at).total_seconds())
                else:
                    pos = room.video_position
                if room.video_duration > 0:
                    pos = min(pos, room.video_duration)
                room.video_position = round(pos, 3)
                room.video_playing = False
                room.video_updated_at = now
            elif action == "video_seek":
                pos = max(0.0, float(request.data.get("position") or 0.0))
                if room.video_duration > 0:
                    pos = min(pos, room.video_duration)
                room.video_position = round(pos, 3)
                room.video_updated_at = now
            elif action == "video_stop":
                room.video_playing = False
                room.video_position = 0.0
                room.video_updated_at = now

            room.save()
            broadcast_room(room)
            return Response(room_state(room, me))

        # ---- Управление музыкой ----
        if action == "playlist":
            pl = Playlist.objects.filter(id=request.data.get("playlist_id"), owner=me).first()
            if not pl:
                return Response({"error": "Плейлист не найден"}, status=404)
            room.mode = "music"
            _init_music_on_room(room, pl, shuffle=room.shuffle)
            room.save()
            broadcast_room(room)
            return Response(room_state(room, me))

        if room.mode != "music" or not room.playlist_id:
            return Response({"error": "Комната не в режиме музыки"}, status=400)

        tracks, i = _rebase(room, now)
        if i is None:
            return Response({"error": "В плейлисте нет треков"}, status=400)

        if action == "skip":
            nxt = _following(room, tracks, i)
            room.anchor_track = nxt
            room.anchor_position = nxt.position
            room.anchor_at = room.paused_at or now
            room.save(update_fields=["anchor_track", "anchor_position", "anchor_at", "shuffle_order", "updated_at"])
        elif action == "prev":
            prv = tracks[(i - 1) % len(tracks)]
            room.anchor_track = prv
            room.anchor_position = prv.position
            room.anchor_at = room.paused_at or now
            room.save(update_fields=["anchor_track", "anchor_position", "anchor_at", "updated_at"])
        elif action == "seek":
            cur = tracks[i]
            try:
                pos = float(request.data.get("position") or 0.0)
            except (TypeError, ValueError):
                return Response({"error": "Неверная позиция"}, status=400)
            pos = max(0.0, min(pos, max(0.0, float(cur.duration) - 0.1)))
            ref = room.paused_at or now
            room.anchor_track = cur
            room.anchor_position = cur.position
            room.anchor_at = ref - timedelta(seconds=pos)
            room.save(update_fields=["anchor_track", "anchor_position", "anchor_at", "updated_at"])
        elif action == "shuffle":
            on = request.data.get("on")
            on = (not room.shuffle) if on is None else on in (True, "true", "1", 1)
            if on != room.shuffle:
                room.shuffle = on
                cur = tracks[i]
                rest = [t for t in tracks if t.id != cur.id]
                random.shuffle(rest)
                room.shuffle_order = [str(t.id) for t in [cur, *rest]] if on else None
                room.save(update_fields=["shuffle", "shuffle_order", "updated_at"])
        elif action == "play":
            track_id = request.data.get("track_id")
            if track_id:
                target = next((t for t in tracks if str(t.id) == str(track_id)), None)
                if not target:
                    return Response({"error": "Трека нет в плейлисте"}, status=404)
                room.anchor_track = target
                room.anchor_position = target.position
                room.anchor_at = now
                room.paused_at = None
                room.save(update_fields=["anchor_track", "anchor_position", "anchor_at", "paused_at", "updated_at"])
            elif room.paused_at:
                room.anchor_at += now - room.paused_at
                room.paused_at = None
                room.save(update_fields=["anchor_at", "paused_at", "updated_at"])
        elif action == "pause":
            if not room.paused_at:
                room.paused_at = now
                room.save(update_fields=["paused_at", "updated_at"])
        elif action == "resume":
            if room.paused_at:
                room.anchor_at += now - room.paused_at
                room.paused_at = None
                room.save(update_fields=["anchor_at", "paused_at", "updated_at"])
        else:
            return Response({"error": "Неизвестное действие"}, status=400)

        broadcast_room(room)
        return Response(room_state(room, me))


class RoomParticipantView(APIView):
    """POST — присутствие и готовность видео ({video_ready?, video_file_name?, video_file_size?});
    DELETE — выйти из комнаты."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        room = _resolve_room(pk)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if _is_banned(room, me) and not _can_control(room, me):
            return Response({"error": "Вы заблокированы в этой комнате", "banned": True}, status=403)
        if not _has_unlocked(room, me):
            return Response({"error": "Нужен пароль комнаты"}, status=403)
        if me.is_bot:
            return Response({"error": "Боты комнаты не слушают"}, status=403)

        defaults = {"seen_at": timezone.now()}
        if "video_ready" in request.data:
            defaults["video_ready"] = bool(request.data.get("video_ready"))
        if "video_file_name" in request.data:
            defaults["video_file_name"] = str(request.data.get("video_file_name") or "")[:255]
        if "video_file_size" in request.data:
            defaults["video_file_size"] = max(0, int(request.data.get("video_file_size") or 0))

        prev = RoomParticipant.objects.filter(room=room, profile=me).first()
        changed = prev is None or (
            ("video_ready" in defaults and prev.video_ready != defaults["video_ready"])
            or ("video_file_name" in defaults and prev.video_file_name != defaults["video_file_name"])
            or (prev.seen_at < timezone.now() - LISTENER_TTL)
        )

        _, joined = RoomParticipant.objects.update_or_create(
            room=room, profile=me, defaults=defaults
        )
        if joined and room.mode == "music" and room.playlist_id:
            try:
                from .playlist_stats import count_play
                count_play(room.playlist, me)
            except Exception:
                logger.exception("rooms: прослушивание плейлиста не засчитано")

        if changed:
            broadcast_room(room)
        return Response(room_state(room, me))

    def delete(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room:
            return Response(status=204)
        deleted, _ = RoomParticipant.objects.filter(room=room, profile=me).delete()
        if deleted:
            broadcast_room(room)
        return Response(status=204)


class RoomChatView(APIView):
    """POST {text} — отправить эфемерное сообщение в мини-чат комнаты."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if _is_banned(room, me) and not _can_control(room, me):
            return Response({"error": "Вы заблокированы в этой комнате"}, status=403)
        if not _has_unlocked(room, me):
            return Response({"error": "Нужен пароль комнаты"}, status=403)
        text = str(request.data.get("text") or "").strip()[:500]
        if not text:
            return Response({"error": "Пустое сообщение"}, status=400)

        msg = RoomMessage.objects.create(room=room, sender=me, text=text)
        extra_ids = list(
            RoomMessage.objects.filter(room=room)
            .order_by("-created_at")
            .values_list("id", flat=True)[ROOM_CHAT_LIMIT:]
        )
        if extra_ids:
            RoomMessage.objects.filter(id__in=extra_ids).delete()

        payload = {
            "id": str(msg.id),
            "sender": _brief(me),
            "text": msg.text,
            "created_at": _ms(msg.created_at),
        }
        _broadcast_event(room.id, "room_chat_event", payload)
        return Response(payload, status=201)


class RoomReactionView(APIView):
    """POST {emoji} — пустить плавающую реакцию в комнату."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if _is_banned(room, me) and not _can_control(room, me):
            return Response({"error": "Вы заблокированы в этой комнате"}, status=403)
        if not _has_unlocked(room, me):
            return Response({"error": "Нужен пароль комнаты"}, status=403)
        emoji = str(request.data.get("emoji") or "").strip()[:16]
        if not emoji:
            return Response({"error": "Выберите эмодзи"}, status=400)
        payload = {
            "id": str(uuid.uuid4()),
            "emoji": emoji,
            "sender": _brief(me),
            "created_at": _ms(timezone.now()),
        }
        _broadcast_event(room.id, "room_reaction_event", payload)
        return Response(payload)


class RoomKickView(APIView):
    """POST {user_id, ban?: bool} — выгнать или забанить участника комнаты."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        target_id = request.data.get("user_id")
        if not target_id or str(target_id) == str(room.owner_id):
            return Response({"error": "Нельзя выгнать владельца"}, status=400)
        ban = bool(request.data.get("ban"))

        RoomParticipant.objects.filter(room=room, profile_id=target_id).delete()
        if ban:
            from .models import Profile
            target = Profile.objects.filter(id=target_id).first()
            if not target:
                return Response({"error": "Пользователь не найден"}, status=404)
            RoomBan.objects.get_or_create(room=room, profile=target, defaults={"banned_by": me})
            RoomAccess.objects.filter(room=room, profile=target).delete()

        _broadcast_event(
            room.id,
            "room_kicked_event",
            {"user_id": str(target_id), "banned": ban},
        )
        broadcast_room(room)
        return Response(room_state(room, me))


class RoomUnbanView(APIView):
    """POST {user_id} — разблокировать участника в комнате."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk)
        if not room or not _can_control(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        target_id = request.data.get("user_id")
        if target_id:
            RoomBan.objects.filter(room=room, profile_id=target_id).delete()
        broadcast_room(room)
        return Response(room_state(room, me))


# ---- Хуки для плейлистов (вызываются из radio.py / views.py) ----


def rooms_before_playlist_change(playlist_id) -> None:
    now = timezone.now()
    for room in Room.objects.filter(mode="music", playlist_id=playlist_id):
        _rebase(room, now)


def rooms_before_track_removed(track) -> None:
    now = timezone.now()
    for room in Room.objects.filter(mode="music", playlist_id=track.playlist_id):
        tracks, i = _rebase(room, now)
        if i is None or tracks[i].id != track.id:
            continue
        rest = [t for t in tracks if t.id != track.id]
        if not rest:
            continue
        nxt = _following(room, tracks, i, pool=rest)
        room.anchor_track = nxt
        room.anchor_position = nxt.position
        room.anchor_at = room.paused_at or now
        room.save(update_fields=["anchor_track", "anchor_position", "anchor_at", "shuffle_order", "updated_at"])


def room_next_position(playlist) -> int | None:
    room = Room.objects.filter(mode="music", playlist=playlist).first()
    if not room:
        return None
    from django.db.models import F
    tracks, i = _rebase(room, timezone.now())
    if i is None:
        return None
    p = tracks[i].position
    PlaylistTrack.objects.filter(playlist=playlist, position__gt=p).update(position=F("position") + 1)
    Room.objects.filter(mode="music", playlist=playlist, anchor_position__gt=p).update(
        anchor_position=F("anchor_position") + 1
    )
    return p + 1


def track_in_room_for(me, *, file_url=None, track_id=None) -> bool:
    rooms_qs = visible_rooms(me).filter(mode="music")
    qs = PlaylistTrack.objects.filter(playlist__rooms__in=rooms_qs)
    if file_url is not None:
        qs = qs.filter(file_url=file_url)
    if track_id is not None:
        qs = qs.filter(id=track_id)
    return qs.exists()


def video_in_room_for(me, file_url: str) -> bool:
    if not me or not file_url:
        return False
    for r in visible_rooms(me).filter(video_url=file_url):
        if _has_unlocked(r, me):
            return True
    return False
