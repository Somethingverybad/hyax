"""Суточные истории Premium для людей с общей личной перепиской."""
import os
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
        if not file or file.size > 25 * 1024 * 1024:
            return Response({"error": "Нужен файл до 25 МБ"}, status=400)
        ext = os.path.splitext(file.name)[1].lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp", ".mp4"):
            return Response({"error": "Поддерживаются JPG, PNG, WebP и MP4"}, status=400)
        kind = "video" if ext == ".mp4" else "image"
        if kind == "image":
            from PIL import Image
            try:
                image = Image.open(file)
                image.verify()
                if image.width > 8000 or image.height > 8000:
                    raise ValueError("too large")
                file.seek(0)
            except (OSError, ValueError):
                return Response({"error": "Повреждённое изображение"}, status=400)
        else:
            header = file.read(16)
            file.seek(0)
            if b"ftyp" not in header:
                return Response({"error": "Некорректный MP4"}, status=400)
        rel = f"stories/{profile.id}/{uuid.uuid4().hex}{ext}"
        path = os.path.join(settings.MEDIA_ROOT, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as out:
            for chunk in file.chunks():
                out.write(chunk)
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
