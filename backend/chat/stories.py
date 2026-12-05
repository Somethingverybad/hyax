"""Суточные истории Premium для собеседников, подтвердивших 18+."""
import os
import json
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

from .models import Block, ChatParticipant, Message, Story, StoryComment, StoryLike
from .serializers import is_premium_profile


def visible_stories(profile):
    if not profile.allow_adult:
        return Story.objects.none()

    messages = Message.objects.filter(chat_id=OuterRef("chat_id"), deleted_for_all=False)
    contacts = ChatParticipant.objects.filter(
        chat__kind="direct", chat__pending_for__isnull=True, chat__participants=profile,
    ).exclude(user=profile).filter(Exists(messages)).values("user_id")

    blocked = Block.objects.filter(Q(blocker=profile) | Q(blocked=profile)).values_list("blocker_id", "blocked_id")
    excluded = set()
    for blocker, blocked_id in blocked:
        excluded.add(blocked_id if blocker == profile.id else blocker)
    return Story.objects.filter(expires_at__gt=timezone.now()).filter(
        Q(author=profile) | Q(author_id__in=contacts)
    ).exclude(
        author_id__in=excluded
    ).select_related("author")


def payload(story):
    return {"id": str(story.id), "author_id": str(story.author_id),
            "username": story.author.username, "avatar_url": story.author.avatar_url,
            "media_url": story.media_url, "kind": story.kind,
            "created_at": story.created_at.isoformat(), "expires_at": story.expires_at.isoformat(),
            "likes_count": getattr(story, "likes_count", 0),
            "comments_count": getattr(story, "comments_count", 0),
            "liked_by_me": getattr(story, "liked_by_me", False)}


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
        ).order_by("author__username", "created_at")[:200]
        return Response([payload(s) for s in stories])

    def post(self, request):
        profile = request.user.profile
        if not profile.allow_adult:
            return Response({"error": "Подтвердите возраст 18+ в настройках профиля"}, status=403)
        if not is_premium_profile(profile):
            return Response({"error": "Доступно для премиум"}, status=403)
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
        directory = os.path.join(settings.MEDIA_ROOT, "stories", str(profile.id))
        os.makedirs(directory, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=directory, suffix=ext, delete=False) as tmp:
            path = tmp.name
            for chunk in file.chunks():
                tmp.write(chunk)
        try:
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
                if duration <= 0:
                    return Response({"error": "Не удалось определить длительность видео"}, status=400)
                if duration > 120.5:
                    return Response({"error": "История может длиться не более 2 минут"}, status=400)
            if ext in (".heic", ".heif", ".mov"):
                converted = f"{path}.{'mp4' if kind == 'video' else 'jpg'}"
                command = (["ffmpeg", "-y", "-v", "error", "-i", path, "-frames:v", "1", "-q:v", "3", converted]
                           if kind == "image" else
                           ["ffmpeg", "-y", "-v", "error", "-i", path, "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
                            "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", converted])
                subprocess.run(command, capture_output=True, timeout=180, check=True)
                os.remove(path)
                path = converted
                ext = ".mp4" if kind == "video" else ".jpg"
            rel = f"stories/{profile.id}/{uuid.uuid4().hex}{ext}"
            published = os.path.join(settings.MEDIA_ROOT, rel)
            os.replace(path, published)
            # NamedTemporaryFile создаётся с 0600; nginx раздаёт /media/
            # другим пользователем и иначе отвечает 403 на готовую историю.
            os.chmod(published, 0o644)
        except (subprocess.SubprocessError, ValueError, OSError):
            return Response({"error": "Не удалось обработать файл. Попробуйте другое фото или видео"}, status=400)
        finally:
            if os.path.exists(path):
                os.remove(path)
        story = Story.objects.create(author=profile, media_url=f"{settings.MEDIA_URL}{rel}", kind=kind,
                                     expires_at=timezone.now() + timedelta(hours=24))
        return Response(payload(story), status=201)


class StoryView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk):
        story = Story.objects.filter(pk=pk, author=request.user.profile).first()
        if not story:
            return Response(status=404)
        story.delete()
        return Response(status=204)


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
        if not comment or request.user.profile.id not in (comment.author_id, story.author_id):
            return Response(status=404)
        comment.delete()
        return Response(status=204)
