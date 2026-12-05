"""Суточные истории Premium для людей с общей личной перепиской."""
import os
import json
import subprocess
import tempfile
import uuid
from datetime import timedelta

from django.conf import settings
from django.db.models import Q
from django.utils import timezone
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Block, ChatParticipant, Story
from .serializers import is_premium_profile


def visible_stories(profile):
    contacts = ChatParticipant.objects.filter(
        chat__kind="direct", chat__participants=profile,
    ).exclude(user=profile).values("user_id")
    blocked = Block.objects.filter(Q(blocker=profile) | Q(blocked=profile)).values_list("blocker_id", "blocked_id")
    excluded = set()
    for blocker, blocked_id in blocked:
        excluded.add(blocked_id if blocker == profile.id else blocker)
    return Story.objects.filter(expires_at__gt=timezone.now()).filter(
        Q(author=profile) | Q(author_id__in=contacts)
    ).exclude(author_id__in=excluded).select_related("author").distinct()


def payload(story):
    return {"id": str(story.id), "author_id": str(story.author_id),
            "username": story.author.username, "avatar_url": story.author.avatar_url,
            "media_url": story.media_url, "kind": story.kind,
            "created_at": story.created_at.isoformat(), "expires_at": story.expires_at.isoformat()}


class StoriesView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def get(self, request):
        return Response([payload(s) for s in visible_stories(request.user.profile).order_by("author__username", "created_at")[:200]])

    def post(self, request):
        profile = request.user.profile
        if not is_premium_profile(profile):
            return Response({"error": "Истории доступны Premium"}, status=403)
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
