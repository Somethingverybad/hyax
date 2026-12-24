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
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import (
    Block,
    Chat,
    ChatParticipant,
    Message,
    Playlist,
    PlaylistCollaborator,
    PlaylistTrack,
    Profile,
    Room,
    RoomAccess,
    RoomBan,
    RoomMember,
    RoomMemeItem,
    RoomMessage,
    RoomParticipant,
    RoomSuggestion,
    RoomTorrentJob,
    RoomVideoItem,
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
    return {
        "id": str(p.id),
        "username": p.username,
        "avatar_url": p.avatar_url or "",
    }


def _is_owner_role(room: Room, me) -> bool:
    if not me:
        return False
    if room.group_chat_id:
        return room.group_chat.creator_id == me.id
    if room.channel_id:
        return ChatParticipant.objects.filter(
            chat_id=room.channel_id, user=me, role__in=("owner", "admin")
        ).exists()
    return room.owner_id == me.id


def _role_of(room: Room, me) -> str:
    if not me:
        return "listener"
    if _is_owner_role(room, me):
        return "owner"
    m = RoomMember.objects.filter(room=room, profile=me).first()
    if m and m.role in ("moderator", "dj"):
        return m.role
    return "listener"


def _can_control(room: Room, me) -> bool:
    return _role_of(room, me) in ("owner", "moderator")


def _can_direct_add(room: Room, me) -> bool:
    if not me or me.is_bot:
        return False
    role = _role_of(room, me)
    if role in ("owner", "moderator", "dj"):
        return True
    return (room.guest_policy or "suggest") == "add"


def _can_suggest(room: Room, me) -> bool:
    if not me or me.is_bot:
        return False
    return (room.guest_policy or "suggest") == "suggest"


def _owner_ids(room: Room) -> set[str]:
    if room.group_chat_id:
        return {str(room.group_chat.creator_id)}
    if room.channel_id:
        return {
            str(uid)
            for uid in ChatParticipant.objects.filter(
                chat_id=room.channel_id, role__in=("owner", "admin")
            ).values_list("user_id", flat=True)
        }
    return {str(room.owner_id)}


def _moderator_ids(room: Room) -> set[str]:
    return {
        str(uid)
        for uid in RoomMember.objects.filter(room=room, role="moderator").values_list(
            "profile_id", flat=True
        )
    }


def _dj_ids(room: Room) -> set[str]:
    return {
        str(uid)
        for uid in RoomMember.objects.filter(room=room, role="dj").values_list(
            "profile_id", flat=True
        )
    }


def _controller_ids(room: Room) -> set[str]:
    return _owner_ids(room) | _moderator_ids(room)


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


# Same as grouprights.is_group_chat: adding a third participant to a
# direct chat sets is_group without changing its original kind.
_GROUP_KINDS = ("group", "direct")


def _resolve_room(pk, me, *, allow_idle=False) -> Room | None:
    try:
        uid = uuid.UUID(str(pk))
    except (ValueError, TypeError):
        return None
    qs = Room.objects.select_related("owner", "channel", "playlist", "group_chat")
    if not me or me.is_bot:
        qs = qs.filter(group_chat=None)
    else:
        groups = ChatParticipant.objects.filter(user=me, chat__is_group=True, chat__kind__in=_GROUP_KINDS).values("chat_id")
        qs = qs.filter(Q(group_chat=None) | Q(group_chat_id__in=groups))
    if not allow_idle:
        qs = qs.exclude(group_chat__isnull=False, mode="idle")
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
            Room.objects.filter(group_chat=None).exclude(id__in=banned_ids)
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
        Room.objects.filter(group_chat=None).exclude(id__in=banned_ids)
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
    owners = _owner_ids(room)
    mods = _moderator_ids(room)
    djs = _dj_ids(room)

    def _p_role(pid: str) -> str:
        if pid in owners:
            return "owner"
        if pid in mods:
            return "moderator"
        if pid in djs:
            return "dj"
        return "listener"

    rank = {"owner": 0, "moderator": 1, "dj": 2, "listener": 3}
    rows.sort(key=lambda r: rank.get(_p_role(str(r.profile_id)), 3))
    return [
        {
            "id": str(r.profile_id),
            "username": r.profile.username,
            "avatar_url": r.profile.avatar_url or "",
            "video_ready": bool(r.video_ready),
            "video_file_name": r.video_file_name or "",
            "video_file_size": int(r.video_file_size or 0),
            "is_owner": str(r.profile_id) in owners,
            "role": _p_role(str(r.profile_id)),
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
        "subtitle_url": room.video_subtitle_url or "",
        "signed_subtitle_url": _signed_video_url(room.video_subtitle_url or ""),
        "name": room.video_name or "",
        "size": int(room.video_size or 0),
        "duration": float(room.video_duration or 0.0),
        "position": float(room.video_position or 0.0),
        "playing": bool(room.video_playing),
        "updated_at": _ms(room.video_updated_at),
    }


def _video_queue_payload(room: Room) -> list[dict]:
    items = room.video_queue.select_related("added_by").all()[:100]
    return [
        {
            "id": str(v.id),
            "url": v.url,
            "signed_url": _signed_video_url(v.url),
            "subtitle_url": v.subtitle_url or "",
            "signed_subtitle_url": _signed_video_url(v.subtitle_url or ""),
            "title": v.title or "Видео",
            "duration": int(v.duration or 0),
            "position": int(v.position or 0),
            "added_by": _brief(v.added_by) if v.added_by else None,
            "created_at": _ms(v.created_at),
        }
        for v in items
    ]


def _memes_payload(room: Room, now=None) -> dict:
    now = now or timezone.now()
    items = list(room.memes.select_related("added_by").all()[:200])
    count = len(items)
    interval = max(2, min(60, int(room.meme_interval or 8)))
    idx = 0
    if count > 0:
        base_idx = int(room.meme_index or 0) % count
        if room.meme_playing and room.meme_updated_at:
            elapsed = max(0.0, (now - room.meme_updated_at).total_seconds())
            steps = int(elapsed // interval)
            idx = (base_idx + steps) % count
        else:
            idx = base_idx
    return {
        "index": idx,
        "interval": interval,
        "playing": bool(room.meme_playing),
        "updated_at": _ms(room.meme_updated_at),
        "count": count,
        "items": [
            {
                "id": str(m.id),
                "url": m.url,
                "signed_url": _signed_video_url(m.url),
                "caption": m.caption or "",
                "position": int(m.position or 0),
                "added_by": _brief(m.added_by) if m.added_by else None,
                "created_at": _ms(m.created_at),
            }
            for m in items
        ],
    }


def _members_payload(room: Room) -> list[dict]:
    rows = room.members.select_related("profile").all()
    return [
        {**_brief(m.profile), "role": m.role}
        for m in rows
    ]


def _serialize_suggestion(s: RoomSuggestion) -> dict:
    return {
        "id": str(s.id),
        "kind": s.kind,
        "url": s.url,
        "signed_url": _signed_video_url(s.url),
        "title": s.title or "",
        "artist": s.artist or "",
        "duration": int(s.duration or 0),
        "caption": s.caption or "",
        "status": s.status,
        "submitted_by": _brief(s.submitted_by),
        "reviewed_by": _brief(s.reviewed_by) if s.reviewed_by else None,
        "created_at": _ms(s.created_at),
    }


def _suggestions_payload(room: Room, me=None, can_control: bool = False) -> list[dict]:
    qs = room.suggestions.select_related("submitted_by", "reviewed_by")
    if not can_control:
        if not me:
            return []
        qs = qs.filter(submitted_by=me)
    pending = list(qs.filter(status="pending").order_by("created_at")[:80])
    recent = list(qs.exclude(status="pending").order_by("-reviewed_at", "-created_at")[:20])
    return [_serialize_suggestion(s) for s in pending + recent]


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
        "group_chat_id": str(room.group_chat_id) if room.group_chat_id else None,
        "name": (room.group_chat.name or "Группа") if room.group_chat_id else room.name,
        "cover_url": _room_cover(room),
        "visibility": room.visibility,
        "guest_policy": room.guest_policy or "suggest",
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


def _torrent_jobs_payload(room: Room) -> list[dict]:
    rows = room.torrent_jobs.select_related("submitted_by", "approved_by")[:12]
    return [
        {
            "id": str(j.id),
            "source_kind": j.source_kind,
            "source_url": j.source_url or "",
            "info_hash": j.info_hash or "",
            "title": j.title or j.selected_file_name or "Торрент",
            "selected_file_index": j.selected_file_index,
            "selected_file_name": j.selected_file_name or "",
            "total_bytes": int(j.total_bytes or 0),
            "downloaded_bytes": int(j.downloaded_bytes or 0),
            "progress": float(j.progress or 0.0),
            "download_rate": int(j.download_rate or 0),
            "peers": int(j.peers or 0),
            "status": j.status,
            "error": j.error or "",
            "play_now": bool(j.play_now),
            "assigned_node": j.assigned_node or "",
            "worker_node": j.worker_node or "",
            "video_item_id": str(j.video_item_id) if j.video_item_id else None,
            "submitted_by": _brief(j.submitted_by),
            "created_at": _ms(j.created_at),
        }
        for j in rows
    ]


def room_summary(room: Room, me, now=None) -> dict:
    now = now or timezone.now()
    unlocked = _has_unlocked(room, me)
    participants = _active_participants(room, now)
    info = _base_room_dict(room, now)
    role = _role_of(room, me)
    info["mine"] = room.owner_id == me.id
    info["my_role"] = role
    info["can_control"] = role in ("owner", "moderator")
    info["can_direct_add"] = _can_direct_add(room, me)
    info["can_suggest"] = _can_suggest(room, me)
    info["can_manage_roles"] = role == "owner"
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
                "memes_count": 0,
                "video_queue_count": 0,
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
            "memes_count": room.memes.count(),
            "video_queue_count": room.video_queue.count(),
        }
    )
    return info


def room_state(room: Room, me) -> dict:
    now = timezone.now()
    unlocked = _has_unlocked(room, me)
    role = _role_of(room, me)
    can_control = role in ("owner", "moderator")
    participants = _active_participants(room, now)
    info = _base_room_dict(room, now)
    info["mine"] = room.owner_id == me.id
    info["my_role"] = role
    info["can_control"] = can_control
    info["can_direct_add"] = _can_direct_add(room, me)
    info["can_suggest"] = _can_suggest(room, me)
    info["can_manage_roles"] = role == "owner"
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
            "video_queue": [],
            "torrent_jobs": [],
            "memes": None,
            "suggestions": [],
            "members": [],
            "participants": [],
            "messages": [],
            "bans": [],
        }

    music, now_title, now_artist, tracks_count = _music_payload(room, now, full=True)
    video_queue = _video_queue_payload(room)
    memes = _memes_payload(room, now)
    suggestions = _suggestions_payload(room, me, can_control=can_control)
    info["now_title"] = now_title
    info["now_artist"] = now_artist
    info["tracks_count"] = tracks_count
    info["video_name"] = room.video_name if room.mode == "video" else ""
    info["video_playing"] = bool(room.video_playing) if room.mode == "video" else False
    info["memes_count"] = memes["count"]
    info["video_queue_count"] = len(video_queue)
    info["pending_suggestions_count"] = sum(1 for s in suggestions if s["status"] == "pending")

    bans = []
    if can_control:
        ban_rows = RoomBan.objects.filter(room=room).select_related("profile").order_by("-created_at")
        bans = [_brief(b.profile) for b in ban_rows]

    return {
        "room": info,
        "server_now": _ms(now),
        "music": music,
        "video": _video_payload(room),
        "video_queue": video_queue,
        "torrent_jobs": _torrent_jobs_payload(room),
        "memes": memes,
        "suggestions": suggestions,
        "members": _members_payload(room),
        "participants": participants,
        "messages": _messages_payload(room),
        "bans": bans,
    }


def _neutral_room_state(room: Room) -> dict:
    now = timezone.now()
    participants = _active_participants(room, now)
    music, now_title, now_artist, tracks_count = _music_payload(room, now, full=True)
    video_queue = _video_queue_payload(room)
    memes = _memes_payload(room, now)
    all_suggestions = _suggestions_payload(room, me=None, can_control=True)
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
    info["memes_count"] = memes["count"]
    info["video_queue_count"] = len(video_queue)

    return {
        "room": info,
        "server_now": _ms(now),
        "music": music,
        "video": _video_payload(room),
        "video_queue": video_queue,
        "torrent_jobs": _torrent_jobs_payload(room),
        "memes": memes,
        "all_suggestions": all_suggestions,
        "members": _members_payload(room),
        "participants": participants,
        "owner_ids": list(_owner_ids(room)),
        "moderator_ids": list(_moderator_ids(room)),
        "dj_ids": list(_dj_ids(room)),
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


def _accessible_playlist(me, playlist_id):
    pl = Playlist.objects.filter(id=playlist_id).select_related("owner").first()
    if not pl or not me:
        return None
    if pl.owner_id == me.id or PlaylistCollaborator.objects.filter(playlist=pl, profile=me).exists():
        return pl
    return None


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


class GroupRoomView(APIView):
    """The group owns one permanent room. Only its creator chooses hosts."""
    permission_classes = [permissions.IsAuthenticated]

    def _summary(self, chat, room, me):
        owner = chat.creator_id == me.id
        hosts = list(room.members.filter(role="moderator").values_list("profile_id", flat=True)) if room else []
        live = bool(room and room.mode != "idle")
        return Response({
            "id": str(room.id) if room else None,
            "owner": owner,
            "can_start": owner or me.id in hosts,
            "hosts": [str(uid) for uid in hosts],
            "mode": room.mode if live else "idle",
            "count": room.participants.filter(seen_at__gte=timezone.now() - LISTENER_TTL).count() if live else 0,
        })

    def get(self, request, pk):
        me = _me(request)
        chat = Chat.objects.filter(pk=pk, is_group=True, kind__in=_GROUP_KINDS, participants=me).first() if me and not me.is_bot else None
        if not chat:
            return Response(status=404)
        room = Room.objects.filter(group_chat=chat).first()
        if room and _is_banned(room, me):
            return Response(status=403)
        return self._summary(chat, room, me)

    @transaction.atomic
    def post(self, request, pk):
        me = _me(request)
        if not me or me.is_bot:
            return Response(status=403)
        chat = Chat.objects.select_for_update().filter(pk=pk, is_group=True, kind__in=_GROUP_KINDS, creator=me).first()
        if not chat or not ChatParticipant.objects.filter(chat=chat, user=me).exists():
            return Response(status=403)
        ids = request.data.get("hosts", [])
        if not isinstance(ids, list):
            return Response(status=400)
        try:
            hosts = {uuid.UUID(str(uid)) for uid in ids}
        except ValueError:
            return Response(status=400)
        valid = ChatParticipant.objects.select_for_update().filter(
            chat=chat, user_id__in=hosts, user__is_bot=False
        ).values_list("user_id", flat=True)
        if me.id in hosts or set(valid) != hosts:
            return Response({"error": "Выберите ведущих из участников группы"}, status=400)
        if request.method == "PUT" and not Room.objects.filter(group_chat=chat).exists():
            return Response(status=404)
        room, created = Room.objects.get_or_create(
            group_chat=chat, defaults={"owner": me, "name": chat.name or "Группа",
                                      "visibility": "link", "guest_policy": "suggest"},
        )
        if not created and request.method == "POST":
            return self._summary(chat, room, me)
        room.members.exclude(profile_id__in=hosts).delete()
        RoomMember.objects.bulk_create([
            RoomMember(room=room, profile_id=uid, role="moderator", assigned_by=me)
            for uid in hosts
        ], ignore_conflicts=True)
        if room.mode != "idle":
            transaction.on_commit(lambda: broadcast_room(room))
        return self._summary(chat, room, me)

    put = post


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
        if mode not in ("idle", "music", "video", "memes"):
            return Response({"error": "Неверный режим"}, status=400)
        guest_policy = request.data.get("guest_policy") or "suggest"
        if guest_policy not in ("listen", "suggest", "add"):
            return Response({"error": "Неверные права гостей"}, status=400)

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
            playlist = _accessible_playlist(me, request.data.get("playlist_id"))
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
            guest_policy=guest_policy,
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
        room = _resolve_room(pk, me)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if _is_banned(room, me) and not _can_control(room, me):
            return Response(
                {"error": "Вы заблокированы в этой комнате", "banned": True}, status=403
            )
        return Response(room_state(room, me))

    def patch(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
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

        if "guest_policy" in request.data:
            gp = request.data.get("guest_policy")
            if gp not in ("listen", "suggest", "add"):
                return Response({"error": "Неверные права гостей"}, status=400)
            room.guest_policy = gp
            update_fields.append("guest_policy")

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
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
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
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if not _can_control(room, me):
            return Response({"error": "Нет прав на управление"}, status=403)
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
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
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
        room = _resolve_room(pk, me)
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
        room = _resolve_room(pk, me, allow_idle=True)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if not _can_control(room, me):
            return Response({"error": "Нет прав на управление"}, status=403)

        mode = request.data.get("mode")
        if mode not in ("idle", "music", "video", "memes"):
            return Response({"error": "Неверный режим"}, status=400)

        now = timezone.now()
        if mode == "music":
            playlist_id = request.data.get("playlist_id")
            if playlist_id:
                pl = _accessible_playlist(me, playlist_id)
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
            room.video_updated_at = now
        elif mode == "video":
            if room.mode == "music" and not room.paused_at:
                room.paused_at = now
            room.mode = "video"
            if "video_url" in request.data:
                clean_url = _clean_room_video_url(request.data.get("video_url"))
                if clean_url is None:
                    return Response({"error": "Некорректная ссылка на видео"}, status=400)
                room.video_url = clean_url
                room.video_last_played_at = now
            if "video_name" in request.data:
                room.video_name = str(request.data.get("video_name") or "")[:255]
                room.video_size = max(0, int(request.data.get("video_size") or 0))
                room.video_duration = max(0.0, float(request.data.get("video_duration") or 0.0))
                room.video_position = 0.0
                room.video_playing = False
                room.video_updated_at = now
        elif mode == "memes":
            if room.mode == "music" and not room.paused_at:
                room.paused_at = now
            room.mode = "memes"
            if room.group_chat_id:
                room.meme_playing = True
            room.video_playing = False
            room.video_updated_at = now
            room.meme_updated_at = now
        else:
            if room.mode == "music" and not room.paused_at:
                room.paused_at = now
            room.mode = "idle"
            room.video_playing = False
            room.video_updated_at = now

        if room.group_chat_id and mode == "idle":
            room.meme_playing = False
            with transaction.atomic():
                room.save()
                room.participants.all().delete()
                transaction.on_commit(lambda: _broadcast_event(room.id, "room_closed_event", {"session": True}))
            return Response(room_state(room, me))
        room.save()
        broadcast_room(room)
        return Response(room_state(room, me))


class RoomControlView(APIView):
    """Управление воспроизведением музыки и видео в комнате (только владелец/админ)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if not _can_control(room, me):
            return Response({"error": "Нет прав на управление"}, status=403)

        action = request.data.get("action")
        now = timezone.now()

        # ---- Управление видео ----
        if action in (
            "video_set",
            "video_play",
            "video_pause",
            "video_seek",
            "video_stop",
            "video_clear",
            "video_play_item",
            "video_next",
            "video_prev",
            "video_ended",
            "video_reorder",
        ):
            if room.mode != "video" and action not in ("video_set", "video_play_item", "video_next", "video_prev"):
                return Response({"error": "Комната не в режиме видео"}, status=400)

            def _activate_queue_item(item: RoomVideoItem, playing: bool = True) -> None:
                room.mode = "video"
                room.video_url = item.url
                room.video_subtitle_url = item.subtitle_url or ""
                room.video_name = item.title or "Видео"
                room.video_size = 0
                room.video_duration = float(item.duration or 0.0)
                room.video_position = 0.0
                room.video_playing = playing
                room.video_updated_at = now
                room.video_last_played_at = now
                item.last_played_at = now
                item.save(update_fields=["last_played_at"])

            if action == "video_play_item":
                item = RoomVideoItem.objects.filter(room=room, id=request.data.get("item_id")).first()
                if not item:
                    return Response({"error": "Видео в очереди не найдено"}, status=404)
                _activate_queue_item(item, playing=True)
            elif action in ("video_next", "video_prev", "video_ended"):
                items = list(room.video_queue.all()[:100])
                if not items:
                    if action == "video_ended":
                        room.video_playing = False
                        room.video_updated_at = now
                    else:
                        return Response({"error": "Очередь видео пуста"}, status=400)
                else:
                    cur_idx = next((idx for idx, it in enumerate(items) if it.url == room.video_url), -1)
                    if action == "video_ended":
                        if cur_idx == -1:
                            nxt = items[0]
                            _activate_queue_item(nxt, playing=True)
                        elif cur_idx + 1 < len(items):
                            nxt = items[cur_idx + 1]
                            _activate_queue_item(nxt, playing=True)
                        else:
                            room.video_playing = False
                            room.video_updated_at = now
                    elif action == "video_next":
                        nxt = items[(cur_idx + 1) % len(items)]
                        _activate_queue_item(nxt, playing=True)
                    else:
                        prv = items[(cur_idx - 1) % len(items)] if cur_idx >= 0 else items[-1]
                        _activate_queue_item(prv, playing=True)
            elif action == "video_reorder":
                ids = request.data.get("ids")
                if not isinstance(ids, list) or len(ids) > 200:
                    return Response({"error": "Нужен список ids"}, status=400)
                items = list(room.video_queue.all())
                by_id = {str(it.id): it for it in items}
                order, seen = [], set()
                for rid in ids:
                    it = by_id.get(str(rid))
                    if it and it.id not in seen:
                        order.append(it)
                        seen.add(it.id)
                order += [it for it in items if it.id not in seen]
                changed = []
                for pos, it in enumerate(order, start=1):
                    if it.position != pos:
                        it.position = pos
                        changed.append(it)
                if changed:
                    RoomVideoItem.objects.bulk_update(changed, ["position"])
            elif action == "video_set":
                if "url" in request.data:
                    clean_url = _clean_room_video_url(request.data.get("url"))
                    if clean_url is None:
                        return Response({"error": "Некорректная ссылка на видео"}, status=400)
                    room.video_url = clean_url
                room.video_subtitle_url = ""
                room.mode = "video"
                room.video_name = str(request.data.get("name") or "")[:255]
                room.video_size = max(0, int(request.data.get("size") or 0))
                room.video_duration = max(0.0, float(request.data.get("duration") or 0.0))
                room.video_position = 0.0
                room.video_playing = False
                room.video_updated_at = now
                room.video_last_played_at = now
            elif action == "video_clear":
                room.video_url = ""
                room.video_subtitle_url = ""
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
                room.video_last_played_at = now
                if room.video_url:
                    RoomVideoItem.objects.filter(room=room, url=room.video_url).update(last_played_at=now)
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

        # ---- Управление мемами ----
        if action in ("meme_play", "meme_pause", "meme_next", "meme_prev", "meme_goto", "meme_interval"):
            items = list(room.memes.all()[:200])
            count = len(items)
            cur_state = _memes_payload(room, now)
            cur_idx = cur_state["index"] if count else 0
            if action == "meme_play":
                room.mode = "memes"
                room.meme_index = cur_idx
                room.meme_playing = True
                room.meme_updated_at = now
            elif action == "meme_pause":
                room.meme_index = cur_idx
                room.meme_playing = False
                room.meme_updated_at = now
            elif action == "meme_next":
                room.meme_index = (cur_idx + 1) % count if count else 0
                room.meme_updated_at = now
            elif action == "meme_prev":
                room.meme_index = (cur_idx - 1) % count if count else 0
                room.meme_updated_at = now
            elif action == "meme_goto":
                target_id = str(request.data.get("item_id") or "")
                idx_param = request.data.get("index")
                if target_id:
                    found = next((k for k, m in enumerate(items) if str(m.id) == target_id), None)
                    if found is None:
                        return Response({"error": "Мем не найден"}, status=404)
                    room.meme_index = found
                elif idx_param is not None:
                    room.meme_index = (int(idx_param) % count) if count else 0
                room.mode = "memes"
                room.meme_updated_at = now
            elif action == "meme_interval":
                try:
                    iv = int(request.data.get("interval") or 8)
                except (TypeError, ValueError):
                    return Response({"error": "Неверный интервал"}, status=400)
                iv = max(3, min(30, iv))
                room.meme_index = cur_idx
                room.meme_interval = iv
                room.meme_updated_at = now
            room.save(update_fields=["mode", "meme_index", "meme_interval", "meme_playing", "meme_updated_at", "updated_at"])
            broadcast_room(room)
            return Response(room_state(room, me))

        # ---- Управление музыкой ----
        if action == "playlist":
            pl = _accessible_playlist(me, request.data.get("playlist_id"))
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
        room = _resolve_room(pk, me)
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
        room = _resolve_room(pk, me)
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
        room = _resolve_room(pk, me)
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
        room = _resolve_room(pk, me)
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
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if not _can_control(room, me):
            return Response({"error": "Нет прав на управление"}, status=403)
        target_id = request.data.get("user_id")
        if not target_id or str(target_id) in _owner_ids(room):
            return Response({"error": "Нельзя выгнать владельца"}, status=400)
        if not _is_owner_role(room, me) and str(target_id) in _moderator_ids(room):
            return Response({"error": "Модератора может выгнать только владелец"}, status=403)
        ban = bool(request.data.get("ban"))

        RoomParticipant.objects.filter(room=room, profile_id=target_id).delete()
        RoomMember.objects.filter(room=room, profile_id=target_id).delete()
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
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if not _can_control(room, me):
            return Response({"error": "Нет прав на управление"}, status=403)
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
    if not me:
        return False
    rooms_qs = visible_rooms(me)
    music_rooms = rooms_qs.filter(mode="music")
    qs = PlaylistTrack.objects.filter(playlist__rooms__in=music_rooms)
    if file_url is not None:
        if qs.filter(file_url=file_url).exists():
            return True
        for r in rooms_qs:
            if not _has_unlocked(r, me):
                continue
            if r.suggestions.filter(kind="track", url=file_url).filter(
                Q(submitted_by=me) | Q(status="pending")
            ).exists():
                return True
        return False
    if track_id is not None:
        return qs.filter(id=track_id).exists()
    return False


def video_in_room_for(me, file_url: str) -> bool:
    if not me or not file_url:
        return False
    for r in visible_rooms(me):
        if not _has_unlocked(r, me):
            continue
        if r.video_url == file_url or r.video_subtitle_url == file_url:
            return True
        if r.video_queue.filter(Q(url=file_url) | Q(subtitle_url=file_url)).exists():
            return True
        if r.memes.filter(url=file_url).exists():
            return True
        if r.suggestions.filter(url=file_url).exists() and (
            _can_control(r, me) or r.suggestions.filter(url=file_url, submitted_by=me).exists()
        ):
            return True
    return False


def broadcast_playlist_rooms(playlist_id) -> None:
    if not playlist_id:
        return
    for room in Room.objects.filter(mode="music", playlist_id=playlist_id).select_related("owner", "channel", "playlist"):
        broadcast_room(room)


_ROOM_VIDEO_EXTS = (".mp4", ".webm", ".mov", ".mkv", ".m4v")
_ROOM_MEME_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif")
_ROOM_AUDIO_EXTS = (".mp3", ".m4a", ".aac", ".flac", ".wav", ".ogg", ".opus", ".weba", ".webm")
_MAX_ROOM_VIDEO_BYTES = 5 * 1024 * 1024 * 1024
_MAX_ROOM_MEME_BYTES = 20 * 1024 * 1024


def _ensure_room_playlist(room: Room) -> Playlist:
    if room.playlist_id:
        return room.playlist
    pl = Playlist.objects.create(owner=room.owner, name=f"{room.name[:44]} · треки")
    room.playlist = pl
    room.save(update_fields=["playlist", "updated_at"])
    return pl


def _add_track_to_room(room: Room, url: str, title: str, artist: str, duration: float, added_by, source_msg=None, play_next: bool = False):
    pl = _ensure_room_playlist(room)
    rooms_before_playlist_change(pl.id)
    exists = pl.tracks.filter(file_url=url).exists()
    pos = room_next_position(pl) if play_next and not exists else None
    if pos is None:
        pos = (pl.tracks.order_by("-position").values_list("position", flat=True).first() or 0) + 1
    track, created = PlaylistTrack.objects.get_or_create(
        playlist=pl,
        file_url=url,
        defaults={
            "source": source_msg,
            "title": (title or "Без названия")[:200],
            "artist": (artist or "")[:200],
            "duration": float(duration or 0.0),
            "position": pos,
            "added_by": added_by,
        },
    )
    if created and not track.duration:
        try:
            from .radio import fill_track_duration
            fill_track_duration(track)
        except Exception:
            pass
    if room.mode == "music" and not room.anchor_track_id:
        _init_music_on_room(room, pl, shuffle=room.shuffle)
        room.save(update_fields=["playlist", "anchor_track", "anchor_position", "anchor_at", "updated_at"])
    return track


class RoomMembersView(APIView):
    """GET — роли участников, POST {user_id?, username?, role} — назначить moderator/dj/listener,
    DELETE {user_id?} — сбросить роль (только владелец комнаты/админ канала)."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room or not _has_unlocked(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        return Response({"members": _members_payload(room)})

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
        if not room or not _is_owner_role(room, me):
            return Response({"error": "Управлять ролями может только владелец"}, status=403)
        role = str(request.data.get("role") or "").strip()
        if role not in ("moderator", "dj", "listener"):
            return Response({"error": "Неверная роль"}, status=400)

        uid = str(request.data.get("user_id") or "").strip()
        uname = str(request.data.get("username") or "").strip().lstrip("@")
        target = None
        if uid:
            try:
                target = Profile.objects.filter(id=uuid.UUID(uid)).first()
            except ValueError:
                target = None
        elif uname:
            target = Profile.objects.filter(username__iexact=uname).first()
        if not target:
            return Response({"error": "Пользователь не найден"}, status=404)
        if str(target.id) in _owner_ids(room):
            return Response({"error": "Роль владельца изменить нельзя"}, status=400)
        if target.is_bot:
            return Response({"error": "Боту нельзя выдать роль"}, status=400)
        if Block.objects.filter(Q(blocker=me, blocked=target) | Q(blocker=target, blocked=me)).exists():
            return Response({"error": "Пользователь в чёрном списке"}, status=403)

        if role == "listener":
            RoomMember.objects.filter(room=room, profile=target).delete()
        else:
            RoomMember.objects.update_or_create(
                room=room,
                profile=target,
                defaults={"role": role, "assigned_by": me},
            )
        broadcast_room(room)
        return Response(room_state(room, me))

    def delete(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if room and room.group_chat_id:
            return Response({"error": "Управляйте комнатой из группы"}, status=403)
        if not room or not _is_owner_role(room, me):
            return Response({"error": "Управлять ролями может только владелец"}, status=403)
        uid = str(request.data.get("user_id") or request.query_params.get("user_id") or "").strip()
        if uid:
            RoomMember.objects.filter(room=room, profile_id=uid).delete()
        broadcast_room(room)
        return Response(room_state(room, me))


class RoomContentView(APIView):
    """POST — добавить или предложить трек / видео / мем (multipart файл, message_id, track_id или url).
    DELETE — удалить свой элемент (или любой, если контроллер)."""
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, pk):
        from .views import _can_see_chat, _probe_audio
        from .s3 import s3_enabled, upload_file as s3_upload
        me = _me(request)
        if not me or me.is_bot:
            return Response({"error": "Нет доступа"}, status=403)
        room = _resolve_room(pk, me)
        if not room:
            return Response({"error": "Комната не найдена"}, status=404)
        if _is_banned(room, me) and not _can_control(room, me):
            return Response({"error": "Вы заблокированы в этой комнате"}, status=403)
        if not _has_unlocked(room, me):
            return Response({"error": "Нужен пароль комнаты"}, status=403)

        can_ctrl = _can_control(room, me)
        direct = _can_direct_add(room, me)
        can_sugg = _can_suggest(room, me)
        if not direct and not can_sugg:
            return Response({"error": "Владелец запретил добавлять контент"}, status=403)

        kind = str(request.data.get("kind") or "").strip()
        if kind not in ("track", "video", "meme"):
            return Response({"error": "Укажите kind: track | video | meme"}, status=400)

        force_suggest = request.data.get("suggest") in (True, "true", "1", 1)
        is_direct = direct and not force_suggest
        play_now = can_ctrl and (request.data.get("play_now") in (True, "true", "1", 1))
        play_next = request.data.get("next") in (True, "true", "1", 1)
        now = timezone.now()

        url = ""
        title = str(request.data.get("title") or "").strip()[:240]
        artist = str(request.data.get("artist") or "").strip()[:160]
        caption = str(request.data.get("caption") or "").strip()[:300]
        duration = 0.0
        try:
            duration = max(0.0, float(request.data.get("duration") or 0.0))
        except (TypeError, ValueError):
            duration = 0.0
        src_msg = None
        f = request.FILES.get("file")

        if f:
            ext = os.path.splitext(f.name or "")[1].lower()
            if kind == "video":
                if f.size > _MAX_ROOM_VIDEO_BYTES:
                    return Response({"error": "Видео больше 5 ГБ"}, status=400)
                if ext not in _ROOM_VIDEO_EXTS:
                    return Response({"error": "Неподдерживаемый формат видео"}, status=400)
                subdir = "rooms_videos"
            elif kind == "meme":
                if f.size > _MAX_ROOM_MEME_BYTES:
                    return Response({"error": "Картинка больше 20 МБ"}, status=400)
                if ext not in _ROOM_MEME_EXTS:
                    return Response({"error": "Только картинки и GIF"}, status=400)
                subdir = "rooms_memes"
            else:
                if ext not in _ROOM_AUDIO_EXTS:
                    return Response({"error": "Неподдерживаемый формат аудио"}, status=400)
                subdir = "music"

            rel = os.path.join(subdir, f"{uuid.uuid4()}{ext}")
            full = os.path.join(settings.MEDIA_ROOT, rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb+") as dst:
                for chunk in f.chunks():
                    dst.write(chunk)
            if kind == "track":
                d, tag_t, tag_a = _probe_audio(full)
                if not d:
                    os.remove(full)
                    return Response({"error": "Не удалось прочитать аудиофайл"}, status=400)
                duration = round(d, 2)
                if not title:
                    title = tag_t or os.path.splitext(f.name or "")[0] or "Трек"
                if not artist:
                    artist = tag_a
            elif not title:
                title = os.path.splitext(f.name or "")[0] or ("Видео" if kind == "video" else "Мем")
            url = f"/media/{rel}"
            if s3_enabled():
                try:
                    url = s3_upload(full, rel)
                    os.remove(full)
                except Exception:
                    logger.exception("rooms: S3 upload failed for %s", rel)
        elif request.data.get("message_id"):
            try:
                mid = uuid.UUID(str(request.data.get("message_id")))
            except ValueError:
                return Response({"error": "Неверный ID сообщения"}, status=400)
            src_msg = Message.objects.filter(id=mid).select_related("chat").first()
            if not src_msg or src_msg.deleted_for_all or not _can_see_chat(src_msg.chat, me):
                return Response({"error": "Сообщение не найдено"}, status=404)
            raw_url = (
                (src_msg.video_url or src_msg.file_url or "")
                if kind == "video"
                else (src_msg.file_url or src_msg.video_url or "")
            ).strip()
            if not raw_url:
                return Response({"error": "В сообщении нет медиафайла"}, status=400)
            url = raw_url
            if not title:
                title = (src_msg.file_name or "").strip()[:240] or ("Видео" if kind == "video" else "Трек")
            if kind == "meme" and not caption:
                caption = (src_msg.content or "").strip()[:300]
        elif request.data.get("track_id"):
            try:
                tid = uuid.UUID(str(request.data.get("track_id")))
            except ValueError:
                return Response({"error": "Неверный ID трека"}, status=400)
            src_tr = PlaylistTrack.objects.filter(id=tid).select_related("playlist", "playlist__owner").first()
            if not src_tr:
                return Response({"error": "Трек не найден"}, status=404)
            from .views import _public_playlist
            if not (
                src_tr.playlist.owner_id == me.id
                or PlaylistCollaborator.objects.filter(playlist=src_tr.playlist, profile=me).exists()
                or (src_tr.playlist.is_public and _public_playlist(me, src_tr.playlist_id))
                or track_in_room_for(me, track_id=src_tr.id)
            ):
                return Response({"error": "Трек не найден"}, status=404)
            url = src_tr.file_url
            title = title or src_tr.title
            artist = artist or src_tr.artist
            duration = duration or src_tr.duration
            src_msg = src_tr.source
        elif request.data.get("url"):
            clean = _clean_room_video_url(request.data.get("url"))
            if not clean:
                return Response({"error": "Некорректная ссылка"}, status=400)
            url = clean
        else:
            return Response({"error": "Не передан файл или ссылка"}, status=400)

        if not is_direct:
            sugg = RoomSuggestion.objects.create(
                room=room,
                kind=kind,
                url=url,
                title=title[:240],
                artist=artist[:160],
                duration=int(round(duration)),
                caption=caption[:300],
                source_message_id=src_msg.id if src_msg else None,
                submitted_by=me,
            )
            broadcast_room(room)
            return Response({"suggested": True, "suggestion": _serialize_suggestion(sugg), **room_state(room, me)}, status=201)

        if kind == "track":
            _add_track_to_room(room, url, title, artist, duration, me, source_msg=src_msg, play_next=play_next)
            if play_now:
                room.mode = "music"
                room.video_playing = False
                room.save(update_fields=["mode", "video_playing", "updated_at"])
        elif kind == "video":
            last_pos = room.video_queue.order_by("-position").values_list("position", flat=True).first() or 0
            item = RoomVideoItem.objects.create(
                room=room,
                url=url,
                title=(title or "Видео")[:240],
                duration=int(round(duration)),
                position=last_pos + 1,
                added_by=me,
                last_played_at=now,
            )
            if play_now or (can_ctrl and room.mode == "video" and not room.video_url):
                room.mode = "video"
                room.video_url = item.url
                room.video_name = item.title
                room.video_size = 0
                room.video_duration = float(item.duration or 0.0)
                room.video_position = 0.0
                room.video_playing = bool(play_now)
                room.video_updated_at = now
                room.video_last_played_at = now
                room.save(update_fields=["mode", "video_url", "video_name", "video_size", "video_duration", "video_position", "video_playing", "video_updated_at", "video_last_played_at", "updated_at"])
        else:
            last_pos = room.memes.order_by("-position").values_list("position", flat=True).first() or 0
            item = RoomMemeItem.objects.create(
                room=room,
                url=url,
                caption=(caption or title)[:300],
                position=last_pos + 1,
                added_by=me,
            )
            if play_now:
                idx = max(0, room.memes.count() - 1)
                room.mode = "memes"
                room.meme_index = idx
                room.meme_playing = True
                room.meme_updated_at = now
                room.save(update_fields=["mode", "meme_index", "meme_playing", "meme_updated_at", "updated_at"])

        broadcast_room(room)
        return Response({"suggested": False, **room_state(room, me)}, status=201)

    def delete(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room or not _has_unlocked(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        kind = str(request.data.get("kind") or request.query_params.get("kind") or "").strip()
        item_id = str(request.data.get("item_id") or request.query_params.get("item_id") or "").strip()
        can_ctrl = _can_control(room, me)
        if kind == "video":
            row = RoomVideoItem.objects.filter(room=room, id=item_id).first()
            if not row or (not can_ctrl and row.added_by_id != me.id):
                return Response({"error": "Видео не найдено"}, status=404)
            row.delete()
        elif kind == "meme":
            row = RoomMemeItem.objects.filter(room=room, id=item_id).first()
            if not row or (not can_ctrl and row.added_by_id != me.id):
                return Response({"error": "Мем не найден"}, status=404)
            row.delete()
            total = room.memes.count()
            if room.meme_index >= total:
                room.meme_index = max(0, total - 1)
                room.meme_updated_at = timezone.now()
                room.save(update_fields=["meme_index", "meme_updated_at", "updated_at"])
        elif kind == "track" and room.playlist_id:
            row = PlaylistTrack.objects.filter(playlist_id=room.playlist_id, id=item_id).first()
            if not row or (not can_ctrl and row.added_by_id != me.id):
                return Response({"error": "Трек не найден"}, status=404)
            from .radio import before_track_removed
            before_track_removed(row)
            rooms_before_track_removed(row)
            row.delete()
        else:
            return Response({"error": "Неверные параметры"}, status=400)
        broadcast_room(room)
        return Response(room_state(room, me))


class RoomSuggestionsView(APIView):
    """GET — предложения комнаты; POST {suggestion_id, action: 'approve'|'reject', mode?} — рассмотреть;
    DELETE {suggestion_id} — отозвать своё или удалить."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room or not _has_unlocked(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        return Response({"suggestions": _suggestions_payload(room, me, can_control=_can_control(room, me))})

    def post(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room or not _can_control(room, me):
            return Response({"error": "Нет прав"}, status=403)
        sid = request.data.get("suggestion_id")
        action = str(request.data.get("action") or "").strip()
        mode = str(request.data.get("mode") or "").strip()
        s = RoomSuggestion.objects.filter(room=room, id=sid).first()
        if not s:
            return Response({"error": "Предложение не найдено"}, status=404)
        if s.status != "pending":
            return Response({"error": "Предложение уже рассмотрено"}, status=400)
        now = timezone.now()
        if action == "reject":
            s.status = "rejected"
            s.reviewed_by = me
            s.reviewed_at = now
            s.save(update_fields=["status", "reviewed_by", "reviewed_at"])
            broadcast_room(room)
            return Response(room_state(room, me))
        if action != "approve":
            return Response({"error": "Неверное действие"}, status=400)

        src_msg = Message.objects.filter(id=s.source_message_id).first() if s.source_message_id else None
        if s.kind == "track":
            _add_track_to_room(room, s.url, s.title, s.artist, float(s.duration or 0), s.submitted_by, source_msg=src_msg, play_next=(mode == "next"))
        elif s.kind == "video":
            last_pos = room.video_queue.order_by("-position").values_list("position", flat=True).first() or 0
            item = RoomVideoItem.objects.create(
                room=room,
                url=s.url,
                title=s.title or "Видео",
                duration=s.duration,
                position=last_pos + 1,
                added_by=s.submitted_by,
                last_played_at=now,
            )
            if mode == "now" or (room.mode == "video" and not room.video_url):
                room.mode = "video"
                room.video_url = item.url
                room.video_name = item.title
                room.video_size = 0
                room.video_duration = float(item.duration or 0.0)
                room.video_position = 0.0
                room.video_playing = mode == "now"
                room.video_updated_at = now
                room.video_last_played_at = now
                room.save(update_fields=["mode", "video_url", "video_name", "video_size", "video_duration", "video_position", "video_playing", "video_updated_at", "video_last_played_at", "updated_at"])
        elif s.kind == "meme":
            last_pos = room.memes.order_by("-position").values_list("position", flat=True).first() or 0
            RoomMemeItem.objects.create(
                room=room,
                url=s.url,
                caption=s.caption or s.title,
                position=last_pos + 1,
                added_by=s.submitted_by,
            )
            if mode == "now":
                room.mode = "memes"
                room.meme_index = max(0, room.memes.count() - 1)
                room.meme_playing = True
                room.meme_updated_at = now
                room.save(update_fields=["mode", "meme_index", "meme_playing", "meme_updated_at", "updated_at"])

        s.status = "approved"
        s.reviewed_by = me
        s.reviewed_at = now
        s.save(update_fields=["status", "reviewed_by", "reviewed_at"])
        broadcast_room(room)
        return Response(room_state(room, me))

    def delete(self, request, pk):
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room or not _has_unlocked(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        sid = request.data.get("suggestion_id") or request.query_params.get("suggestion_id")
        s = RoomSuggestion.objects.filter(room=room, id=sid).first()
        if not s:
            return Response({"error": "Предложение не найдено"}, status=404)
        if not _can_control(room, me) and not (s.submitted_by_id == me.id and s.status == "pending"):
            return Response({"error": "Нет прав"}, status=403)
        s.delete()
        broadcast_room(room)
        return Response(room_state(room, me))


def _url_still_referenced(url: str) -> bool:
    if not url:
        return True
    if Message.objects.filter(Q(file_url=url) | Q(video_url=url) | Q(poster_url=url)).exists():
        return True
    if PlaylistTrack.objects.filter(file_url=url).exists():
        return True
    if Room.objects.filter(Q(video_url=url) | Q(video_subtitle_url=url)).exists():
        return True
    if RoomVideoItem.objects.filter(Q(url=url) | Q(subtitle_url=url)).exists():
        return True
    if RoomSuggestion.objects.filter(url=url, status="pending").exists():
        return True
    return False


def _delete_stored_media(url: str) -> None:
    if url.startswith("s3://"):
        from .s3 import delete_file as s3_delete, s3_enabled
        if s3_enabled():
            s3_delete(url[len("s3://"):])
        return
    if url.startswith("/media/rooms_videos/") or url.startswith("/media/rooms_memes/"):
        path = os.path.join(settings.MEDIA_ROOT, url[len("/media/"):])
        try:
            if os.path.isfile(path):
                os.remove(path)
        except OSError:
            logger.warning("rooms cleanup: не удалось удалить %s", path)


def cleanup_unused_room_videos(days: int = 7) -> int:
    """Удаляет видео комнат, не запускавшиеся > 7 дней, если файл больше нигде не используется."""
    cutoff = timezone.now() - timedelta(days=days)
    candidates = set()
    stale_items = RoomVideoItem.objects.filter(
        Q(last_played_at__lt=cutoff) | Q(last_played_at__isnull=True, created_at__lt=cutoff)
    )
    for item in stale_items:
        if item.url:
            candidates.add(item.url)
        if item.subtitle_url:
            candidates.add(item.subtitle_url)
    stale_items.delete()

    stale_rooms = Room.objects.exclude(video_url="").filter(
        video_playing=False
    ).filter(
        Q(video_last_played_at__lt=cutoff) | Q(video_last_played_at__isnull=True, video_updated_at__lt=cutoff)
    )
    for room in stale_rooms:
        candidates.add(room.video_url)
        if room.video_subtitle_url:
            candidates.add(room.video_subtitle_url)
        room.video_url = ""
        room.video_subtitle_url = ""
        room.video_name = ""
        room.video_size = 0
        room.video_duration = 0.0
        room.video_position = 0.0
        room.video_playing = False
        room.video_updated_at = timezone.now()
        room.save(update_fields=["video_url", "video_subtitle_url", "video_name", "video_size", "video_duration", "video_position", "video_playing", "video_updated_at", "updated_at"])
        broadcast_room(room)

    removed = 0
    for url in candidates:
        if not (url.startswith("s3://rooms_videos/") or url.startswith("/media/rooms_videos/")):
            continue
        if not _url_still_referenced(url):
            _delete_stored_media(url)
            removed += 1
    return removed


_cleanup_started = False
_cleanup_lock = None


def _cleanup_loop():
    import time
    from django.db import close_old_connections
    interval = 6 * 3600
    while True:
        time.sleep(interval)
        try:
            close_old_connections()
            n = cleanup_unused_room_videos()
            if n:
                logger.info("rooms cleanup: удалено старых видео: %s", n)
        except Exception:
            logger.exception("rooms cleanup loop")
        finally:
            close_old_connections()


def start_room_cleanup():
    global _cleanup_started, _cleanup_lock
    import threading
    if os.environ.get("HYAX_SCHEDULER_OFF"):
        return
    if _cleanup_lock is None:
        _cleanup_lock = threading.Lock()
    with _cleanup_lock:
        if _cleanup_started:
            return
        _cleanup_started = True
    threading.Thread(target=_cleanup_loop, name="rooms-video-cleanup", daemon=True).start()


def _check_room_torrent_access(room: Room | None, me):
    if not me or me.is_bot:
        return Response({"error": "Нет доступа"}, status=403)
    if not room:
        return Response({"error": "Комната не найдена"}, status=404)
    if _is_banned(room, me) and not _can_control(room, me):
        return Response({"error": "Вы заблокированы в этой комнате"}, status=403)
    if not _has_unlocked(room, me):
        return Response({"error": "Нужен пароль комнаты"}, status=403)
    if not _can_direct_add(room, me) and not _can_suggest(room, me):
        return Response({"error": "Владелец запретил добавлять контент"}, status=403)
    return None


class RoomTorrentInspectView(APIView):
    """POST multipart {file} — прочитать и проверить .torrent-файл без загрузки."""
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, pk):
        from .torrents import MAX_TORRENT_META_BYTES, MAX_VIDEO_BYTES, TorrentValidationError, parse_torrent_bytes, validate_torrent_files
        me = _me(request)
        room = _resolve_room(pk, me)
        err = _check_room_torrent_access(room, me)
        if err:
            return err
        f = request.FILES.get("file")
        if not f:
            return Response({"error": "Торрент-файл не передан"}, status=400)
        if f.size > MAX_TORRENT_META_BYTES:
            return Response({"error": "Торрент-файл больше 2 МБ"}, status=400)
        if os.path.splitext(f.name or "")[1].lower() != ".torrent":
            return Response({"error": "Нужен файл с расширением .torrent"}, status=400)
        try:
            raw = f.read()
            parsed = parse_torrent_bytes(raw)
            chosen, candidates = validate_torrent_files(parsed["files"])
        except TorrentValidationError as e:
            return Response({"error": str(e)}, status=400)
        return Response({
            "name": parsed["name"],
            "info_hash": parsed["info_hash"],
            "default_index": chosen["index"],
            "files": [
                {
                    "index": c["index"],
                    "name": c["name"],
                    "path": c["path"],
                    "size": int(c["size"]),
                    "too_large": int(c["size"]) > MAX_VIDEO_BYTES,
                }
                for c in candidates
            ],
        })


class RoomTorrentView(APIView):
    """POST — поставить .torrent-файл или magnet-ссылку на скачивание (или в предложку)."""
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, pk):
        import base64
        from .torrents import (
            ACTIVE_JOB_STATUSES,
            MAX_TORRENT_META_BYTES,
            TorrentValidationError,
            parse_magnet_uri,
            parse_torrent_bytes,
            pick_best_storage_node,
            validate_torrent_files,
            validate_video_url,
        )
        me = _me(request)
        room = _resolve_room(pk, me)
        err = _check_room_torrent_access(room, me)
        if err:
            return err

        if RoomTorrentJob.objects.filter(room=room, status__in=ACTIVE_JOB_STATUSES).count() >= 2:
            return Response({"error": "В комнате уже идут 2 загрузки, дождитесь окончания"}, status=429)

        can_ctrl = _can_control(room, me)
        is_direct = _can_direct_add(room, me)
        play_now = can_ctrl and (request.data.get("play_now") in (True, "true", "1", 1))
        title_override = str(request.data.get("title") or "").strip()[:240]
        raw_idx = request.data.get("file_index")
        file_index = None
        if raw_idx not in (None, ""):
            try:
                file_index = int(raw_idx)
            except (TypeError, ValueError):
                return Response({"error": "Неверный индекс файла"}, status=400)

        f = request.FILES.get("file")
        magnet_raw = str(request.data.get("magnet_uri") or "").strip()
        source_url_raw = str(request.data.get("source_url") or request.data.get("url") or "").strip()
        source_url = ""

        if f:
            if f.size > MAX_TORRENT_META_BYTES:
                return Response({"error": "Торрент-файл больше 2 МБ"}, status=400)
            if os.path.splitext(f.name or "")[1].lower() != ".torrent":
                return Response({"error": "Нужен файл .torrent"}, status=400)
            raw = f.read()
            try:
                parsed = parse_torrent_bytes(raw)
                chosen, _ = validate_torrent_files(parsed["files"], file_index)
            except TorrentValidationError as e:
                return Response({"error": str(e)}, status=400)

            source_kind = "torrent"
            torrent_b64 = base64.b64encode(raw).decode("ascii")
            magnet_uri = ""
            info_hash = parsed["info_hash"]
            title = title_override or parsed["name"] or os.path.splitext(chosen["name"])[0]
            sel_idx = int(chosen["index"])
            sel_name = chosen["name"][:260]
            total_bytes = int(chosen["size"])
        elif magnet_raw:
            try:
                parsed_m = parse_magnet_uri(magnet_raw)
            except TorrentValidationError as e:
                return Response({"error": str(e)}, status=400)
            source_kind = "magnet"
            torrent_b64 = ""
            magnet_uri = parsed_m["magnet_uri"]
            info_hash = parsed_m["info_hash"]
            title = title_override or parsed_m["title"] or f"Magnet {info_hash[:8]}"
            sel_idx = file_index
            sel_name = ""
            total_bytes = 0
        elif source_url_raw:
            try:
                source_url = validate_video_url(source_url_raw)
            except TorrentValidationError as e:
                return Response({"error": str(e)}, status=400)
            source_kind = "url"
            torrent_b64 = ""
            magnet_uri = ""
            info_hash = ""
            title = title_override or source_url_raw[:200]
            sel_idx = None
            sel_name = ""
            total_bytes = 0
        else:
            return Response({"error": "Передайте .torrent-файл, magnet_uri или ссылку на видео"}, status=400)

        assigned_node = ""
        if is_direct:
            node = pick_best_storage_node(total_bytes, source_kind=source_kind)
            if not node:
                return Response({"error": "Нет свободной ноды хранения для загрузки"}, status=503)
            assigned_node = node.node_id

        job = RoomTorrentJob.objects.create(
            room=room,
            submitted_by=me,
            source_kind=source_kind,
            magnet_uri=magnet_uri,
            source_url=source_url,
            torrent_b64=torrent_b64,
            info_hash=info_hash,
            title=title[:240],
            selected_file_index=sel_idx,
            selected_file_name=sel_name,
            total_bytes=total_bytes,
            status="queued" if is_direct else "awaiting_approval",
            play_now=play_now,
            assigned_node=assigned_node,
        )
        broadcast_room(room)
        return Response({"job_id": str(job.id), "awaiting_approval": not is_direct, **room_state(room, me)}, status=201)


class RoomTorrentJobActionView(APIView):
    """POST {action: 'approve'|'reject', play_now?} — рассмотреть; DELETE — отменить."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk, job_id):
        from .torrents import ACTIVE_JOB_STATUSES, pick_best_storage_node
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room or not _can_control(room, me):
            return Response({"error": "Нет прав"}, status=403)
        job = RoomTorrentJob.objects.filter(room=room, id=job_id).first()
        if not job:
            return Response({"error": "Загрузка не найдена"}, status=404)
        if job.status != "awaiting_approval":
            return Response({"error": "Загрузка уже обработана"}, status=400)

        action = str(request.data.get("action") or "").strip()
        if action == "reject":
            job.status = "cancelled"
            job.torrent_b64 = ""
            job.approved_by = me
            job.save(update_fields=["status", "torrent_b64", "approved_by", "updated_at"])
            broadcast_room(room)
            return Response(room_state(room, me))
        if action != "approve":
            return Response({"error": "Неверное действие"}, status=400)

        if RoomTorrentJob.objects.filter(room=room, status__in=ACTIVE_JOB_STATUSES).count() >= 2:
            return Response({"error": "В комнате уже идут 2 загрузки"}, status=429)
        node = pick_best_storage_node(job.total_bytes, source_kind=job.source_kind)
        if not node:
            return Response({"error": "Нет свободной ноды хранения"}, status=503)

        job.status = "queued"
        job.approved_by = me
        job.assigned_node = node.node_id
        if "play_now" in request.data:
            job.play_now = bool(request.data.get("play_now"))
        job.save(update_fields=["status", "approved_by", "assigned_node", "play_now", "updated_at"])
        broadcast_room(room)
        return Response(room_state(room, me))

    def delete(self, request, pk, job_id):
        me = _me(request)
        room = _resolve_room(pk, me)
        if not room or not _has_unlocked(room, me):
            return Response({"error": "Комната не найдена"}, status=404)
        job = RoomTorrentJob.objects.filter(room=room, id=job_id).first()
        if not job:
            return Response({"error": "Загрузка не найдена"}, status=404)
        if not _can_control(room, me) and job.submitted_by_id != me.id:
            return Response({"error": "Нет прав"}, status=403)
        if job.status not in ("ready", "failed", "cancelled"):
            job.status = "cancelled"
            job.torrent_b64 = ""
            job.save(update_fields=["status", "torrent_b64", "updated_at"])
            broadcast_room(room)
        return Response(room_state(room, me))
