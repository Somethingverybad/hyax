"""Суточные истории Premium для собеседников, подтвердивших 18+."""
import os
import json
import math
import subprocess
import tempfile
import uuid
from datetime import timedelta

from django.conf import settings
from django.db.models import Count, Exists, OuterRef, Q
from django.utils import timezone
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Block, Chat, ChatParticipant, Message, Profile, PromoStoryView, Story, StoryComment, StoryLike, StorySeen
from .serializers import is_admin_profile, is_premium_profile
from .story_motion import MOTION_ERROR, PHOTO_MOTION_SECONDS, STICKER_FPS, motion_filters, read_motion

WYX_CHANNEL_ID = uuid.UUID("c6e7f716-fbf6-425e-89b9-7630f1b6c540")


def can_manage_story(story, profile):
    if story.channel_id:
        return ChatParticipant.objects.filter(chat_id=story.channel_id, user=profile, role__in=("owner", "admin")).exists()
    return story.author_id == profile.id


def render_story(source, target, kind, frame, overlay_path, start, end, motion=()):
    command = ["ffmpeg", "-nostdin", "-y", "-v", "error"]
    if start:
        command += ["-ss", str(start)]
    command += ["-i", source]
    if overlay_path:
        command += ["-i", overlay_path]
    for path, _ in motion:
        command += ["-framerate", str(STICKER_FPS), "-f", "image2", "-i", path]
    image_motion = bool(motion) and kind == "image"
    if image_motion:
        end = PHOTO_MOTION_SECONDS
    if end is not None:
        command += ["-t", str(end - start)]

    if frame:
        if frame == "cover":
            framing = "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280"
        else:
            framing = "scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:1280:(ow-iw)/2:(oh-ih)/2"
        framing += ",setsar=1"
        if motion:
            filters, result = motion_filters(framing, image_motion, motion)
            command += ["-filter_complex_threads", "1", "-filter_complex", filters, "-map", result]
        elif overlay_path:
            command += ["-filter_complex_threads", "1", "-filter_complex",
                        f"[0:v:0]{framing}[base];[base][1:v:0]overlay[out]", "-map", "[out]"]
        else:
            command += ["-map", "0:v:0", "-vf", framing]
    else:
        command += ["-map", "0:v:0"]
    if kind == "video" or image_motion:
        command += ["-map", "0:a:0?", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast",
                    "-crf", "25", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"]
    else:
        command += ["-frames:v", "1", "-q:v", "3", "-update", "1"]
    subprocess.run([*command, target], capture_output=True, timeout=180, check=True)


def story_contacts(profile):
    messages = Message.objects.filter(chat_id=OuterRef("chat_id"), deleted_for_all=False)
    blocked = Block.objects.filter(Q(blocker=profile) | Q(blocked=profile)).values_list("blocker_id", "blocked_id")
    excluded = {blocked_id if blocker == profile.id else blocker for blocker, blocked_id in blocked}
    return ChatParticipant.objects.filter(
        chat__kind="direct", chat__pending_for__isnull=True, chat__participants=profile,
        user__allow_adult=True,
    ).exclude(user_id__in={profile.id, *excluded}).filter(Exists(messages)).values("user_id")


def visible_stories(profile):
    public = Q(channel_id=WYX_CHANNEL_ID)
    if profile.allow_adult:
        subscriptions = ChatParticipant.objects.filter(user=profile, chat__kind="channel").values("chat_id")
        public |= Q(channel_id__in=subscriptions)
        public |= Q(channel__isnull=True) & (
            Q(author=profile) | (Q(author_id__in=story_contacts(profile))
            & (Q(audience__isnull=True) | Q(audience__contains=[str(profile.id)])))
        )
    return Story.objects.filter(expires_at__gt=timezone.now()).filter(public).select_related("author", "channel")


def payload(story, owner=False):
    channel = story.channel
    return {"id": str(story.id), "author_id": str(story.channel_id or story.author_id),
            "channel_id": str(story.channel_id) if channel else None, "can_manage": owner,
            "username": channel.name if channel else story.author.username,
            "avatar_url": channel.avatar_url if channel else story.author.avatar_url,
            "media_url": story.media_url, "kind": story.kind,
            "created_at": story.created_at.isoformat(), "expires_at": story.expires_at.isoformat(),
            "likes_count": getattr(story, "likes_count", 0),
            "comments_count": getattr(story, "comments_count", 0),
            "liked_by_me": getattr(story, "liked_by_me", False),
            "caption": story.caption, "seen": owner or getattr(story, "seen", False),
            "restricted_audience": story.audience is not None,
            "mentions": story.mentions or [],
            **({"audience": story.audience} if owner else {})}


def parse_mentions(value):
    if value is None or value == "":
        return []
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, list) or len(value) > 20:
        raise ValueError("Можно отметить не более 20 человек")
    ids = []
    seen_ids = set()
    for item in value:
        raw_id = item.get("user_id") if isinstance(item, dict) else item
        if not isinstance(raw_id, str):
            raise ValueError("Некорректное упоминание")
        uid = str(uuid.UUID(raw_id))
        if uid not in seen_ids:
            seen_ids.add(uid)
            ids.append(uid)
    if not ids:
        return []
    by_id = {str(p.id): p for p in Profile.objects.filter(id__in=ids)}
    return [{"user_id": uid, "username": by_id[uid].username} for uid in ids if uid in by_id]


def parse_caption(value):
    if not isinstance(value, str) or len(value.strip()) > 2048:
        raise ValueError("Подпись должна быть не длиннее 2048 символов")
    return value.strip()


def parse_audience(value, profile):
    if isinstance(value, str):
        value = json.loads(value)
    if value is None:
        return None
    if not isinstance(value, list) or not value or len(value) > 1000:
        raise ValueError("Выберите хотя бы одного собеседника")
    try:
        ids = {str(uuid.UUID(i)) for i in value if isinstance(i, str)}
    except ValueError:
        raise ValueError("В списке аудитории есть неверный профиль") from None
    if not ids or any(not isinstance(i, str) for i in value):
        raise ValueError("В списке аудитории есть неверный профиль")
    eligible = {str(i) for i in story_contacts(profile).filter(user_id__in=ids).values_list("user_id", flat=True)}
    if ids != eligible:
        raise ValueError("Выберите собеседников с подтверждённым возрастом 18+")
    return sorted(ids)


def story_for_viewer(profile, pk):
    return visible_stories(profile).filter(pk=pk).first()


def comment_payload(comment):
    return {"id": str(comment.id), "author_id": str(comment.author_id),
            "username": comment.author.username, "avatar_url": comment.author.avatar_url,
            "text": comment.text, "created_at": comment.created_at.isoformat()}


class StoriesView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def get(self, request):
        profile = request.user.profile
        stories = visible_stories(profile).annotate(
            likes_count=Count("likes", distinct=True),
            comments_count=Count("comments", distinct=True),
            liked_by_me=Exists(StoryLike.objects.filter(story_id=OuterRef("pk"), user=profile)),
            seen=Exists(StorySeen.objects.filter(story_id=OuterRef("pk"), viewer=profile)),
        ).order_by("created_at")[:200]
        return Response([payload(s, owner=can_manage_story(s, profile)) for s in stories])

    def post(self, request):
        profile = request.user.profile
        if not profile.allow_adult:
            return Response({"error": "Подтвердите возраст 18+ в настройках профиля"}, status=403)
        if not is_premium_profile(profile):
            return Response({"error": "Доступно для премиум"}, status=403)
        channel = None
        channel_id = request.data.get("channel_id")
        if channel_id:
            try:
                channel = Chat.objects.filter(pk=uuid.UUID(str(channel_id)), kind="channel", tg_username__isnull=True).first()
            except (TypeError, ValueError):
                pass
            if not channel or not ChatParticipant.objects.filter(chat=channel, user=profile, role__in=("owner", "admin")).exists():
                return Response({"error": "Нет прав публиковать историю от имени канала"}, status=403)
        try:
            caption = parse_caption(request.data.get("caption", ""))
            audience = None if channel else parse_audience(request.data.get("audience"), profile)
            mentions = parse_mentions(request.data.get("mentions"))
            hours = str(request.data.get("hours", "24"))
            if hours not in ("6", "12", "24", "48"):
                raise ValueError("Выберите срок 6, 12, 24 или 48 часов")
        except json.JSONDecodeError:
            return Response({"error": "Не удалось прочитать список аудитории"}, status=400)
        except ValueError as e:
            return Response({"error": str(e)}, status=400)
        file = request.FILES.get("file")
        if not file:
            return Response({"error": "Выберите фото или видео"}, status=400)
        ext = os.path.splitext(file.name)[1].lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".mp4", ".mov"):
            return Response({"error": "Поддерживаются JPG, PNG, WebP, HEIC, MP4 и MOV"}, status=400)
        kind = "video" if ext in (".mp4", ".mov") else "image"
        limit_mb = 150 if kind == "video" else 25
        if file.size > limit_mb * 1024 * 1024:
            return Response({"error": f"Файл слишком большой: максимум {limit_mb} МБ"}, status=400)
        frame = request.data.get("frame", "")
        overlay = request.FILES.get("overlay")
        if frame not in ("", "fit", "cover") or (overlay and not frame):
            return Response({"error": "Некорректный кадр истории"}, status=400)
        if overlay:
            header = overlay.read(24)
            overlay.seek(0)
            if (overlay.size > 4 * 1024 * 1024 or header[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
                    or header[16:24] != b"\x00\x00\x02\xd0\x00\x00\x05\x00"):
                return Response({"error": "Не удалось прочитать оформление истории"}, status=400)
        try:
            motion = read_motion(request.data.get("motion"), request.FILES.getlist("motion_layer"))
            if motion and (not frame or overlay):
                raise ValueError(MOTION_ERROR)
        except ValueError:
            return Response({"error": MOTION_ERROR}, status=400)
        trim = kind == "video" and "end" in request.data
        start, end = 0, None
        if trim:
            try:
                start = float(request.data.get("start", 0))
                end = float(request.data["end"])
                if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end - start < 0.49:
                    raise ValueError("invalid trim")
            except (TypeError, ValueError):
                return Response({"error": "Проверьте начало и конец видео"}, status=400)
        directory = os.path.join(settings.MEDIA_ROOT, "stories", str(profile.id))
        os.makedirs(directory, exist_ok=True)
        paths = []
        try:
            with tempfile.NamedTemporaryFile(dir=directory, suffix=ext, delete=False) as tmp:
                path = tmp.name
                paths.append(path)
                for chunk in file.chunks():
                    tmp.write(chunk)
            probe = subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", path],
                capture_output=True, text=True, timeout=20, check=True,
            )
            info = json.loads(probe.stdout)
            video = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)
            if not video or not video.get("width") or not video.get("height"):
                return Response({"error": "Не удалось прочитать фото или видео"}, status=400)
            if kind == "video":
                duration = float(info.get("format", {}).get("duration") or 0)
                if not math.isfinite(duration) or duration <= 0:
                    return Response({"error": "Не удалось определить длительность видео"}, status=400)
                if end is not None:
                    if end > duration + 0.5 or start >= duration:
                        return Response({"error": "Фрагмент выходит за границы видео"}, status=400)
                    end = min(end, duration)
                if (end - start if end is not None else duration) > 120.5:
                    return Response({"error": "История может длиться не более 2 минут"}, status=400)
            if frame or trim or ext in (".heic", ".heif", ".mov"):
                overlay_path = None
                if overlay:
                    with tempfile.NamedTemporaryFile(dir=directory, suffix=".png", delete=False) as tmp:
                        overlay_path = tmp.name
                        paths.append(overlay_path)
                        for chunk in overlay.chunks():
                            tmp.write(chunk)
                motion_paths = []
                for upload, animation in motion:
                    with tempfile.NamedTemporaryFile(dir=directory, suffix=".png", delete=False) as tmp:
                        paths.append(tmp.name)
                        for chunk in upload.chunks():
                            tmp.write(chunk)
                        motion_paths.append((tmp.name, animation))
                ext = ".mp4" if kind == "video" or motion else ".jpg"
                converted = path + ext
                paths.append(converted)
                render_story(path, converted, kind, frame, overlay_path, start, end, motion_paths)
                path = converted
                if motion:
                    kind = "video"
            rel = f"stories/{profile.id}/{uuid.uuid4().hex}{ext}"
            published = os.path.join(settings.MEDIA_ROOT, rel)
            os.replace(path, published)
            # NamedTemporaryFile создаётся с 0600; nginx раздаёт /media/
            # другим пользователем и иначе отвечает 403 на готовую историю.
            os.chmod(published, 0o644)
        except (subprocess.SubprocessError, ValueError, OSError):
            return Response({"error": "Не удалось обработать файл. Попробуйте другое фото или видео"}, status=400)
        finally:
            for temporary in paths:
                if os.path.exists(temporary):
                    os.remove(temporary)
        story = Story.objects.create(author=profile, channel=channel, media_url=f"{settings.MEDIA_URL}{rel}", kind=kind,
                                     caption=caption, audience=audience, mentions=mentions,
                                     expires_at=timezone.now() + timedelta(hours=int(hours)))
        return Response(payload(story, owner=True), status=201)


class StoryView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request, pk):
        profile = request.user.profile
        if not profile.allow_adult:
            return Response(status=404)
        story = Story.objects.select_related("channel").filter(pk=pk, expires_at__gt=timezone.now()).first()
        if not story or not can_manage_story(story, profile):
            return Response(status=404)
        changes = {}
        try:
            if "caption" in request.data:
                changes["caption"] = parse_caption(request.data["caption"])
            if "audience" in request.data:
                if story.channel_id:
                    return Response({"error": "Аудиторию истории канала изменить нельзя"}, status=400)
                changes["audience"] = parse_audience(request.data["audience"], profile)
        except json.JSONDecodeError:
            return Response({"error": "Не удалось прочитать список аудитории"}, status=400)
        except ValueError as e:
            return Response({"error": str(e)}, status=400)
        if changes:
            Story.objects.filter(pk=pk).update(**changes)
        return Response({**changes, "restricted_audience": changes.get("audience", story.audience) is not None})

    def delete(self, request, pk):
        story = Story.objects.select_related("channel").filter(pk=pk).first()
        if not story or not can_manage_story(story, request.user.profile):
            return Response(status=404)
        story.delete()
        return Response(status=204)


class StoryContactsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = request.user.profile
        if not profile.allow_adult:
            return Response([])
        contacts = Profile.objects.filter(id__in=story_contacts(profile)).order_by("username", "id")
        return Response(list(contacts.values("id", "username", "avatar_url")))


class StoryViewsView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        profile = request.user.profile
        story = story_for_viewer(profile, pk)
        if not story:
            return Response(status=404)
        if not can_manage_story(story, profile):
            StorySeen.objects.get_or_create(story=story, viewer=profile)
        return Response(status=204)

    def get(self, request, pk):
        profile = request.user.profile
        if not profile.allow_adult:
            return Response(status=404)
        story = Story.objects.select_related("channel").filter(pk=pk).first()
        if not story or not can_manage_story(story, profile):
            return Response(status=404)
        rows = story.views.select_related("viewer").order_by("-viewed_at")
        liked_ids = set(story.likes.values_list("user_id", flat=True))
        return Response({"count": rows.count(), "viewers": [
            {"id": str(row.viewer_id), "username": row.viewer.username, "avatar_url": row.viewer.avatar_url,
             "viewed_at": row.viewed_at.isoformat(), "liked": row.viewer_id in liked_ids}
            for row in rows[:200]
        ]})


class StoryLikeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        story = story_for_viewer(request.user.profile, pk)
        if not story:
            return Response(status=404)
        StoryLike.objects.get_or_create(story=story, user=request.user.profile)
        return Response({"likes_count": story.likes.count(), "liked_by_me": True})

    def delete(self, request, pk):
        story = story_for_viewer(request.user.profile, pk)
        if not story:
            return Response(status=404)
        StoryLike.objects.filter(story=story, user=request.user.profile).delete()
        return Response({"likes_count": story.likes.count(), "liked_by_me": False})


class StoryCommentsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        story = story_for_viewer(request.user.profile, pk)
        if not story:
            return Response(status=404)
        comments = StoryComment.objects.filter(story=story).select_related("author").order_by("-created_at", "-id")[:100]
        return Response([comment_payload(c) for c in reversed(list(comments))])

    def post(self, request, pk):
        story = story_for_viewer(request.user.profile, pk)
        if not story:
            return Response(status=404)
        text = request.data.get("text", "")
        if not isinstance(text, str) or not text.strip() or len(text.strip()) > 500:
            return Response({"error": "Комментарий должен содержать от 1 до 500 символов"}, status=400)
        comment = StoryComment.objects.create(story=story, author=request.user.profile, text=text.strip())
        return Response(comment_payload(comment), status=201)


class StoryCommentView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk, comment_id):
        story = story_for_viewer(request.user.profile, pk)
        if not story:
            return Response(status=404)
        comment = StoryComment.objects.filter(story=story, pk=comment_id).first()
        if not comment or (request.user.profile.id != comment.author_id and not can_manage_story(story, request.user.profile)):
            return Response(status=404)
        comment.delete()
        return Response(status=204)


class PromoStoryViewsView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, slug):
        PromoStoryView.objects.get_or_create(slug=slug, viewer=request.user.profile)
        return Response({"ok": True})

    def get(self, request, slug):
        if not is_admin_profile(request.user.profile):
            return Response({"error": "Forbidden"}, status=403)
        qs = PromoStoryView.objects.filter(slug=slug)
        rows = qs.select_related("viewer").order_by("-viewed_at")[:500]
        return Response({
            "count": qs.count(),
            "viewers": [
                {
                    "id": str(v.viewer_id),
                    "username": v.viewer.username,
                    "avatar_url": v.viewer.avatar_url or "",
                    "viewed_at": v.viewed_at.isoformat(),
                }
                for v in rows
            ],
        })
