"""Public pet suggestions. Only server-processed attachments enter the feed."""
from pathlib import Path
import subprocess
import tempfile
import uuid
import shutil

from django.conf import settings
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .ideabox import MIN_IDEA_LEN, _me, idea_payload
from .models import Idea


def _prepare(upload, directory):
    stem = directory / uuid.uuid4().hex
    formats = {
        "video/mp4": "mov", "video/quicktime": "mov", "video/webm": "matroska",
        "image/jpeg": "jpeg_pipe", "image/png": "png_pipe", "image/webp": "webp_pipe",
    }
    fmt = formats.get(upload.content_type)
    if not fmt:
        raise ValueError
    video = upload.content_type.startswith("video/")
    source = stem.with_suffix(".in")
    with source.open("wb") as dst:
        for chunk in upload.chunks():
            dst.write(chunk)
    path = stem.with_suffix((".webm" if fmt == "matroska" else ".mp4") if video else ".webp")
    # Use the same ffmpeg as chat uploads. Never accept playlists, URLs or extra streams.
    options = (["-map", "0:a:0?", "-c", "copy"] if video else [
        "-frames:v", "1", "-vf", "scale=w='min(2048,iw)':h='min(2048,ih)':force_original_aspect_ratio=decrease",
        "-c:v", "libwebp", "-quality", "88",
    ])
    if fmt == "mov":
        options += ["-movflags", "+faststart"]
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file",
        "-f", fmt, "-threads", "2", "-max_pixels", "32000000", "-i", str(source),
        "-map", "0:V:0", "-map_metadata", "-1", "-map_chapters", "-1",
        *options, "-threads", "2", str(path),
    ], check=True, timeout=20, stderr=subprocess.DEVNULL)
    if not path.stat().st_size:
        raise ValueError
    return "video" if video else "image", path


class BestiaryView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser]

    def post(self, request):
        from .views import _finalize_file
        me = _me(request)
        if not me:
            return Response({"error": "Нет профиля"}, status=403)
        text = str(request.data.get("text") or "").strip()
        files = list(request.FILES.values())
        if not MIN_IDEA_LEN <= len(text) <= 4000:
            return Response({"error": "Опишите питомца в 3–4000 символах"}, status=400)
        if (len(files) > 6 or any(len(request.FILES.getlist(k)) != 1 for k in request.FILES)
                or sum(f.size for f in files) > 30 * 1024 * 1024):
            return Response({"error": "До 6 файлов, всего до 30 МБ"}, status=400)
        media = []
        with tempfile.TemporaryDirectory() as tmp:
            try:
                prepared = [_prepare(f, Path(tmp)) for f in files]
            except (ValueError, OSError, subprocess.SubprocessError):
                return Response({"error": "Не удалось прочитать фото или видео"}, status=400)
            for kind, path in prepared:
                relative = "messages/" + path.name
                dest = Path(settings.MEDIA_ROOT) / relative
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(path), dest)
                result = _finalize_file(relative, path.name, dest.stat().st_size, path.suffix, "", False)
                media.append({"kind": kind, "url": result["file_url"], "poster": result["poster_url"]})
        idea = Idea.objects.create(author=me, text=text, pet_media=media)
        return Response({"idea": idea_payload(idea, me, {})}, status=201)
