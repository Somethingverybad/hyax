"""Безопасная загрузка торрент-файлов и magnet-ссылок для комнат (Этап 2).

Поток работы:
1. При загрузке .torrent на любую ноду чистый Python-парсер (bencode) без
   внешних библиотек извлекает info_hash и список файлов, отклоняет
   исполняемые файлы, симлинки, обход путей и файлы > 5 ГБ.
2. Распределитель хранения (StorageNode) выбирает здоровую ноду с libtorrent
   и наибольшим свободным местом (с обязательным резервом 5 ГБ). На данный
   момент это Windows-нода хранения (10.10.0.2), тогда как Core-нода (diwatch)
   не тратит свой небольшой диск под 5 ГБ торренты.
3. Воркер на выбранной ноде качает ТОЛЬКО выбранный видеофайл в изолированный
   временный каталог, проверяет реальный контейнер и потоки через ffprobe,
   при необходимости быстро перепаковывает MKV/не-AAC в MP4 (-c:v copy),
   загружает через S3 multipart в s3://rooms_videos/..., сразу удаляет
   временные файлы, добавляет RoomVideoItem и рассылает обновление комнаты.
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import platform
import re
import shutil
import socket
import subprocess
import threading
import time
import uuid
from datetime import timedelta

from django.conf import settings
from django.db import close_old_connections, transaction
from django.db.models import Q
from django.utils import timezone

logger = logging.getLogger(__name__)

MAX_TORRENT_META_BYTES = 2 * 1024 * 1024
MAX_VIDEO_BYTES = 5 * 1024 * 1024 * 1024
MIN_FREE_RESERVE_BYTES = 5 * 1024 * 1024 * 1024
MAX_CONCURRENT_PER_NODE = 2
NODE_STALE_SECONDS = 180
HEARTBEAT_EVERY_SECONDS = 30
JOB_STUCK_SECONDS = 240
META_TIMEOUT_SECONDS = 120
STALL_TIMEOUT_SECONDS = 180
DOWNLOAD_HARD_TIMEOUT_SECONDS = 45 * 60

ALLOWED_VIDEO_EXTS = {".mp4", ".mkv", ".webm", ".mov", ".m4v"}
ALLOWED_SUB_EXTS = {".srt", ".vtt"}
MAX_SUB_BYTES = 5 * 1024 * 1024
FORBIDDEN_EXTS = {
    ".exe", ".bat", ".cmd", ".com", ".msi", ".msp", ".ps1", ".psm1",
    ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".sh", ".bash", ".zsh",
    ".py", ".pyc", ".rb", ".pl", ".php", ".dll", ".so", ".dylib",
    ".scr", ".pif", ".hta", ".jar", ".apk", ".ipa", ".dmg", ".pkg",
    ".app", ".iso", ".img", ".lnk", ".reg", ".inf", ".cpl", ".sys", ".drv", ".elf",
}
ALLOWED_FFPROBE_FORMATS = {"mp4", "mov", "m4a", "3gp", "3g2", "mj2", "matroska", "webm"}
ACTIVE_JOB_STATUSES = ("queued", "fetching_meta", "downloading", "verifying", "uploading")
RUNNING_JOB_STATUSES = ("fetching_meta", "downloading", "verifying", "uploading")

MAGNET_RE = re.compile(
    r"^magnet:\?.*xt=urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})(?:&|$)",
    re.IGNORECASE,
)
DN_RE = re.compile(r"(?:^|&)dn=([^&]+)", re.IGNORECASE)


class TorrentValidationError(ValueError):
    """Ошибка проверки торрента, файла, размера или видеоконтейнера."""


def _has_libtorrent() -> bool:
    try:
        import libtorrent  # noqa: F401
        return True
    except Exception:
        return False


def _has_ytdlp() -> bool:
    try:
        import yt_dlp  # noqa: F401
        return True
    except Exception:
        return False


def validate_video_url(raw: str) -> str:
    import ipaddress
    from urllib.parse import urlparse

    s = str(raw or "").strip()
    if not s or len(s) > 2000:
        raise TorrentValidationError("Ссылка на видео пустая или длиннее 2000 символов")
    p = urlparse(s)
    if p.scheme.lower() not in ("http", "https") or not p.hostname:
        raise TorrentValidationError("Разрешены только http:// и https:// ссылки")
    host = p.hostname.lower().rstrip(".")
    if host in ("localhost", "ip6-localhost") or host.endswith((".local", ".internal", ".localhost")):
        raise TorrentValidationError("Недопустимый адрес источника")
    try:
        infos = socket.getaddrinfo(host, p.port or (443 if p.scheme.lower() == "https" else 80), type=socket.SOCK_STREAM)
    except Exception as e:
        raise TorrentValidationError("Не удалось разрешить домен ссылки") from e
    if not infos:
        raise TorrentValidationError("Домен не вернул IP-адрес")
    for fam, _, _, _, sockaddr in infos:
        ip_str = sockaddr[0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError as e:
            raise TorrentValidationError("Некорректный IP источника") from e
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise TorrentValidationError("Ссылка ведёт во внутреннюю или недопустимую сеть")
    return s


def pick_matching_subtitle(files: list[dict], chosen_video: dict) -> dict | None:
    if not files or not chosen_video:
        return None
    v_path = str(chosen_video.get("path") or "")
    v_dir = "/".join(v_path.split("/")[:-1])
    v_stem = os.path.splitext(str(chosen_video.get("name") or ""))[0].lower()
    subs = [
        f for f in files
        if not f.get("is_symlink")
        and (f.get("ext") or os.path.splitext(f.get("name") or "")[1]).lower() in ALLOWED_SUB_EXTS
        and 0 < int(f.get("size") or 0) <= MAX_SUB_BYTES
    ]
    if not subs:
        return None

    def _score(s: dict) -> tuple[int, int, int, int]:
        sp = str(s.get("path") or "")
        s_dir = "/".join(sp.split("/")[:-1])
        s_name = os.path.splitext(str(s.get("name") or ""))[0].lower()
        same_dir = 1 if s_dir == v_dir else 0
        stem_match = 1 if v_stem and (s_name == v_stem or s_name.startswith(v_stem)) else 0
        ru_hint = 1 if re.search(r"(^|[.\s_\-\[])(ru|rus|russian)([.\s_\-\]]|$)", s_name) else 0
        is_vtt = 1 if (s.get("ext") or "").lower() == ".vtt" else 0
        return (same_dir, stem_match, ru_hint, is_vtt)

    return max(subs, key=_score)


def srt_to_vtt(raw: bytes) -> bytes:
    if not raw:
        return b""
    text = None
    for enc in ("utf-8-sig", "utf-8", "cp1251", "latin-1"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        text = raw.decode("utf-8", errors="replace")
    text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    if text.lstrip().startswith("WEBVTT"):
        return text.encode("utf-8")
    # Конвертируем таймкоды SRT `00:01:23,456 --> 00:01:25,000` в WebVTT `.`
    converted = re.sub(
        r"(\d{1,2}:\d{2}:\d{2}),(\d{3})",
        r"\1.\2",
        text,
    )
    return ("WEBVTT\n\n" + converted).encode("utf-8")


def get_node_id() -> str:
    return (
        os.getenv("WYX_NODE_ID", "").strip()
        or socket.gethostname()
        or platform.node()
        or "node"
    )[:128]


def get_work_root() -> str:
    root = os.getenv("WYX_TORRENT_TMP", "").strip()
    if root:
        return root
    return os.path.join(settings.MEDIA_ROOT, "torrent_tmp")


# ---- Чистый Python-парсер bencode (без сторонних зависимостей) ----

def _decode_bencode(raw: bytes, idx: int = 0, depth: int = 0, capture_info: dict | None = None):
    if depth > 32:
        raise TorrentValidationError("Слишком глубокая структура торрент-файла")
    if idx >= len(raw):
        raise TorrentValidationError("Неожиданный конец торрент-файла")
    ch = raw[idx : idx + 1]
    if ch == b"i":
        end = raw.find(b"e", idx + 1)
        if end == -1:
            raise TorrentValidationError("Повреждённое число в торренте")
        num_bytes = raw[idx + 1 : end]
        if not num_bytes or (num_bytes.startswith(b"-0")) or (len(num_bytes) > 1 and num_bytes.startswith(b"0")):
            raise TorrentValidationError("Некорректное число в торренте")
        try:
            return int(num_bytes), end + 1
        except ValueError as e:
            raise TorrentValidationError("Некорректное число в торренте") from e
    if ch == b"l":
        res = []
        pos = idx + 1
        while pos < len(raw) and raw[pos : pos + 1] != b"e":
            item, pos = _decode_bencode(raw, pos, depth + 1, capture_info)
            res.append(item)
        if pos >= len(raw):
            raise TorrentValidationError("Незакрытый список в торренте")
        return res, pos + 1
    if ch == b"d":
        res = {}
        pos = idx + 1
        while pos < len(raw) and raw[pos : pos + 1] != b"e":
            key, pos = _decode_bencode(raw, pos, depth + 1, None)
            if not isinstance(key, bytes):
                raise TorrentValidationError("Ключ словаря торрента должен быть строкой")
            val_start = pos
            val, pos = _decode_bencode(raw, pos, depth + 1, capture_info)
            if capture_info is not None and depth == 0 and key == b"info":
                capture_info["start"] = val_start
                capture_info["end"] = pos
            res[key] = val
        if pos >= len(raw):
            raise TorrentValidationError("Незакрытый словарь в торренте")
        return res, pos + 1
    colon = raw.find(b":", idx)
    if colon == -1:
        raise TorrentValidationError("Некорректная строка в торренте")
    try:
        length = int(raw[idx:colon])
    except ValueError as e:
        raise TorrentValidationError("Некорректная длина строки в торренте") from e
    if length < 0 or colon + 1 + length > len(raw):
        raise TorrentValidationError("Повреждённая длина данных в торренте")
    start = colon + 1
    return raw[start : start + length], start + length


def _norm_segment(raw: bytes | str) -> str:
    if isinstance(raw, bytes):
        return raw.decode("utf-8", errors="replace")
    return str(raw)


def _normalize_file_entry(index: int, parts: list[str], size: int, is_symlink: bool = False) -> dict:
    clean_parts = [p for p in parts if p != ""]
    rel_path = "/".join(clean_parts)
    name = clean_parts[-1] if clean_parts else ""
    ext = os.path.splitext(name)[1].lower()
    return {
        "index": index,
        "parts": clean_parts,
        "path": rel_path,
        "name": name,
        "ext": ext,
        "size": int(size),
        "is_symlink": bool(is_symlink),
    }


def parse_torrent_bytes(raw: bytes) -> dict:
    """Разбирает .torrent, проверяет структуру и возвращает info_hash, name и список файлов."""
    if not raw or len(raw) > MAX_TORRENT_META_BYTES:
        raise TorrentValidationError("Торрент-файл пустой или больше 2 МБ")
    cap: dict = {}
    root, end = _decode_bencode(raw, 0, 0, cap)
    if not isinstance(root, dict) or "start" not in cap or "end" not in cap:
        raise TorrentValidationError("В файле отсутствует раздел info")
    info = root.get(b"info")
    if not isinstance(info, dict):
        raise TorrentValidationError("Повреждён раздел info")
    info_raw = raw[cap["start"] : cap["end"]]
    info_hash = hashlib.sha1(info_raw).hexdigest().lower()
    root_name = _norm_segment(info.get(b"name.utf-8") or info.get(b"name") or b"video")

    files: list[dict] = []
    if b"files" in info:
        raw_files = info.get(b"files")
        if not isinstance(raw_files, list) or not raw_files:
            raise TorrentValidationError("Список файлов торрента пуст")
        for idx, item in enumerate(raw_files):
            if not isinstance(item, dict):
                raise TorrentValidationError("Повреждённая запись файла в торренте")
            path_list = item.get(b"path.utf-8") or item.get(b"path")
            if not isinstance(path_list, list) or not path_list:
                raise TorrentValidationError("Отсутствует путь файла в торренте")
            attr = item.get(b"attr") or b""
            is_sym = b"l" in attr or item.get(b"symlink path") is not None
            parts = [_norm_segment(p) for p in path_list]
            files.append(_normalize_file_entry(idx, parts, int(item.get(b"length") or 0), is_sym))
    else:
        size = int(info.get(b"length") or 0)
        attr = info.get(b"attr") or b""
        is_sym = b"l" in attr or info.get(b"symlink path") is not None
        files.append(_normalize_file_entry(0, [root_name], size, is_sym))

    return {
        "info_hash": info_hash,
        "name": root_name[:240],
        "files": files,
    }


def parse_magnet_uri(uri: str) -> dict:
    s = str(uri or "").strip()
    if len(s) > 2000:
        raise TorrentValidationError("Magnet-ссылка слишком длинная")
    m = MAGNET_RE.match(s)
    if not m:
        raise TorrentValidationError("Некорректная magnet-ссылка (нужен xt=urn:btih:...)")
    raw_hash = m.group(1)
    if len(raw_hash) == 32:
        try:
            info_hash = base64.b32decode(raw_hash.upper()).hex().lower()
        except Exception as e:
            raise TorrentValidationError("Некорректный base32-хеш magnet-ссылки") from e
    else:
        info_hash = raw_hash.lower()
    title = ""
    dn_m = DN_RE.search(s)
    if dn_m:
        from urllib.parse import unquote_plus
        title = unquote_plus(dn_m.group(1)).strip()[:240]
    return {"magnet_uri": s, "info_hash": info_hash, "title": title}


def validate_torrent_files(files: list[dict], selected_index: int | None = None) -> tuple[dict, list[dict]]:
    """Проверяет безопасность путей/расширений и выбирает видеофайл (<= 5 ГБ)."""
    if not files:
        raise TorrentValidationError("В торренте нет файлов")

    for f in files:
        if f.get("is_symlink"):
            raise TorrentValidationError("Торрент содержит символические ссылки")
        path = str(f.get("path") or "")
        if not path or "\x00" in path or path.startswith(("/", "\\")):
            raise TorrentValidationError("Недопустимый путь файла в торренте")
        parts = f.get("parts") or path.replace("\\", "/").split("/")
        for seg in parts:
            if not seg or seg in (".", "..") or ":" in seg or "\\" in seg:
                raise TorrentValidationError("Недопустимое имя или путь файла в торренте")
        ext = (f.get("ext") or os.path.splitext(f.get("name") or "")[1]).lower()
        if ext in FORBIDDEN_EXTS:
            raise TorrentValidationError(f"Запрещённый потенциально опасный файл ({ext})")

    candidates = [
        f for f in files
        if (f.get("ext") or os.path.splitext(f.get("name") or "")[1]).lower() in ALLOWED_VIDEO_EXTS
        and int(f.get("size") or 0) > 0
    ]
    if not candidates:
        raise TorrentValidationError("В торренте нет поддерживаемых видеофайлов (.mp4, .mkv, .webm, .mov, .m4v)")

    if selected_index is not None:
        chosen = next((f for f in candidates if int(f["index"]) == int(selected_index)), None)
        if not chosen:
            raise TorrentValidationError("Выбранный файл не найден среди допустимых видео")
        if int(chosen["size"]) > MAX_VIDEO_BYTES:
            raise TorrentValidationError("Выбранное видео превышает лимит 5 ГБ")
        return chosen, candidates

    valid = [f for f in candidates if int(f["size"]) <= MAX_VIDEO_BYTES]
    if not valid:
        raise TorrentValidationError("Видео в торренте превышает лимит 5 ГБ")
    chosen = max(valid, key=lambda x: int(x["size"]))
    return chosen, candidates


def validate_video_container(file_path: str) -> dict:
    """Проверяет реальный файл на диске через ffprobe (без доверяния только расширению)."""
    if not file_path or os.path.islink(file_path) or not os.path.isfile(file_path):
        raise TorrentValidationError("Видеофайл не найден на диске")
    size = os.path.getsize(file_path)
    if size <= 0 or size > MAX_VIDEO_BYTES:
        raise TorrentValidationError("Размер видеофайла вне допустимого диапазона (0..5 ГБ)")

    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v", "error",
                "-print_format", "json",
                "-show_entries", "format=format_name,duration,size:stream=codec_type,codec_name,width,height",
                file_path,
            ],
            capture_output=True,
            text=True,
            timeout=30,
            shell=False,
        )
    except Exception as e:
        raise TorrentValidationError("Не удалось запустить проверку контейнера (ffprobe)") from e

    if proc.returncode != 0:
        raise TorrentValidationError("Скачанный файл не является корректным видео")

    try:
        data = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError as e:
        raise TorrentValidationError("Повреждённый заголовок видеофайла") from e

    fmt = data.get("format") or {}
    raw_fmt_names = {x.strip().lower() for x in str(fmt.get("format_name") or "").split(",") if x.strip()}
    if not (raw_fmt_names & ALLOWED_FFPROBE_FORMATS):
        raise TorrentValidationError("Недопустимый формат медиаконтейнера")

    try:
        duration = float(fmt.get("duration") or 0.0)
    except (TypeError, ValueError):
        duration = 0.0
    if duration <= 0:
        raise TorrentValidationError("Видео имеет нулевую длительность")

    streams = data.get("streams") or []
    video_streams = [
        s for s in streams
        if s.get("codec_type") == "video" and int(s.get("width") or 0) > 0 and int(s.get("height") or 0) > 0
    ]
    if not video_streams:
        raise TorrentValidationError("В файле отсутствует видеопоток")

    audio_streams = [s for s in streams if s.get("codec_type") == "audio"]
    video_codecs = [str(s.get("codec_name") or "").lower() for s in video_streams]
    audio_codecs = [str(s.get("codec_name") or "").lower() for s in audio_streams]

    needs_remux = ("matroska" in raw_fmt_names) or any(
        ac not in ("aac", "mp3", "opus", "vorbis", "") for ac in audio_codecs
    )
    return {
        "duration": round(duration, 2),
        "size": size,
        "formats": sorted(raw_fmt_names),
        "video_codecs": video_codecs,
        "audio_codecs": audio_codecs,
        "needs_remux": needs_remux,
    }


def maybe_remux_for_web(src_path: str, meta: dict, work_dir: str) -> tuple[str, str]:
    """Перепаковывает MKV / AC3 в браузерный MP4 без перекодирования видео (-c:v copy)."""
    ext = os.path.splitext(src_path)[1].lower()
    if not meta.get("needs_remux") and ext in (".mp4", ".webm", ".mov", ".m4v"):
        return src_path, ext

    vcodecs = set(meta.get("video_codecs") or [])
    if vcodecs & {"h264", "hevc", "h265", "vp9", "av1", "mpeg4"}:
        out_path = os.path.join(work_dir, f"web_{uuid.uuid4().hex[:8]}.mp4")
        try:
            proc = subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i", src_path,
                    "-map", "0:v:0",
                    "-map", "0:a:0?",
                    "-c:v", "copy",
                    "-c:a", "aac",
                    "-b:a", "192k",
                    "-movflags", "+faststart",
                    out_path,
                ],
                capture_output=True,
                text=True,
                timeout=600,
                shell=False,
            )
            if proc.returncode == 0 and os.path.isfile(out_path):
                sz = os.path.getsize(out_path)
                if 0 < sz <= MAX_VIDEO_BYTES:
                    return out_path, ".mp4"
        except Exception:
            logger.exception("torrents: ошибка remux для %s", src_path)

    if ext in (".mp4", ".webm", ".mov", ".m4v"):
        return src_path, ext
    raise TorrentValidationError("Формат видео в MKV не удалось перепаковать для браузера")


# ---- Распределитель нод хранения ----

def refresh_node_storage():
    from .models import RoomTorrentJob, StorageNode
    from .s3 import s3_enabled

    work_root = get_work_root()
    os.makedirs(work_root, exist_ok=True)
    usage = shutil.disk_usage(work_root)
    nid = get_node_id()
    active = RoomTorrentJob.objects.filter(worker_node=nid, status__in=RUNNING_JOB_STATUSES).count()
    node, _ = StorageNode.objects.update_or_create(
        node_id=nid,
        defaults={
            "platform": platform.system().lower(),
            "free_bytes": int(usage.free),
            "total_bytes": int(usage.total),
            "has_libtorrent": _has_libtorrent(),
            "has_ytdlp": _has_ytdlp(),
            "has_s3": s3_enabled(),
            "active_jobs": active,
            "updated_at": timezone.now(),
        },
    )
    return node


def pick_best_storage_node(required_bytes: int = 0, source_kind: str = "torrent"):
    from .models import RoomTorrentJob, StorageNode

    cutoff = timezone.now() - timedelta(seconds=NODE_STALE_SECONDS)
    qs = StorageNode.objects.filter(
        updated_at__gte=cutoff,
        active_jobs__lt=MAX_CONCURRENT_PER_NODE,
    )
    if source_kind == "url":
        qs = qs.filter(has_ytdlp=True)
    else:
        qs = qs.filter(has_libtorrent=True)
    nodes = list(qs.order_by("-free_bytes"))
    if not nodes:
        return None

    needed = (
        max(int(required_bytes * 1.5), 256 * 1024 * 1024)
        if required_bytes > 0
        else 6 * 1024 * 1024 * 1024
    )

    best = None
    best_avail = -1
    for node in nodes:
        active_jobs = list(
            RoomTorrentJob.objects.filter(
                assigned_node=node.node_id,
                status__in=ACTIVE_JOB_STATUSES,
            ).only("total_bytes")
        )
        if len(active_jobs) >= MAX_CONCURRENT_PER_NODE:
            continue
        reserved = sum(
            (int(j.total_bytes * 1.5) if j.total_bytes > 0 else 5 * 1024 * 1024 * 1024)
            for j in active_jobs
        )
        avail = int(node.free_bytes) - reserved
        if avail - needed >= MIN_FREE_RESERVE_BYTES and avail > best_avail:
            best = node
            best_avail = avail
    return best


# ---- Воркер скачивания ----

def _broadcast_job_room(job_id) -> None:
    from .models import RoomTorrentJob
    from .rooms import broadcast_room

    job = RoomTorrentJob.objects.filter(id=job_id).select_related("room", "room__owner", "room__channel", "room__playlist").first()
    if job and job.room:
        broadcast_room(job.room)


def _fail_job(job_id, error_msg: str) -> None:
    from .models import RoomTorrentJob

    RoomTorrentJob.objects.filter(id=job_id).update(
        status="failed",
        error=str(error_msg or "Ошибка загрузки")[:400],
        torrent_b64="",
        download_rate=0,
        updated_at=timezone.now(),
    )
    _broadcast_job_room(job_id)


def _recover_stuck_jobs(node_id: str) -> None:
    from .models import RoomTorrentJob

    cutoff = timezone.now() - timedelta(seconds=JOB_STUCK_SECONDS)
    stuck = list(
        RoomTorrentJob.objects.filter(worker_node=node_id, status__in=RUNNING_JOB_STATUSES)
        .filter(Q(heartbeat_at__lt=cutoff) | Q(heartbeat_at__isnull=True, updated_at__lt=cutoff))
    )
    work_root = get_work_root()
    for j in stuck:
        shutil.rmtree(os.path.join(work_root, str(j.id)), ignore_errors=True)
        _fail_job(j.id, "Загрузка прервалась из-за перезапуска сервера")


def _claim_next_job(node_id: str):
    from .models import RoomTorrentJob, StorageNode

    now = timezone.now()
    offline_cutoff = now - timedelta(seconds=NODE_STALE_SECONDS)
    with transaction.atomic():
        if RoomTorrentJob.objects.filter(worker_node=node_id, status__in=RUNNING_JOB_STATUSES).count() >= MAX_CONCURRENT_PER_NODE:
            return None
        offline_nodes = list(
            StorageNode.objects.filter(updated_at__lt=offline_cutoff).values_list("node_id", flat=True)
        )
        allowed_kinds = []
        if _has_libtorrent():
            allowed_kinds.extend(["torrent", "magnet"])
        if _has_ytdlp():
            allowed_kinds.append("url")
        if not allowed_kinds:
            return None
        qs = RoomTorrentJob.objects.select_for_update(skip_locked=True).filter(
            status="queued",
            source_kind__in=allowed_kinds,
        ).filter(
            Q(assigned_node="") | Q(assigned_node=node_id) | Q(assigned_node__in=offline_nodes)
        ).order_by("created_at")
        job = qs.first()
        if not job:
            return None

        usage = shutil.disk_usage(get_work_root())
        req = max(int(job.total_bytes * 1.5), 512 * 1024 * 1024) if job.total_bytes > 0 else 6 * 1024**3
        if usage.free - req < MIN_FREE_RESERVE_BYTES:
            return None

        job.status = "fetching_meta" if job.source_kind == "magnet" else "downloading"
        job.assigned_node = node_id
        job.worker_node = node_id
        job.heartbeat_at = now
        job.save(update_fields=["status", "assigned_node", "worker_node", "heartbeat_at", "updated_at"])
        return job


def _extract_lt_files(ti) -> list[dict]:
    fs = ti.files()
    out = []
    sym_flag = getattr(fs, "flag_symlink", 0)
    for i in range(fs.num_files()):
        rel = str(fs.file_path(i)).replace("\\", "/")
        is_sym = bool(sym_flag and hasattr(fs, "file_flags") and (fs.file_flags(i) & sym_flag))
        parts = [p for p in rel.split("/") if p != ""]
        out.append(_normalize_file_entry(i, parts, int(fs.file_size(i)), is_sym))
    return out


def _download_from_url(job, work_dir: str) -> tuple[str, str | None, str]:
    import yt_dlp
    from urllib.parse import urlparse
    from .models import RoomTorrentJob

    url = validate_video_url(job.source_url)
    host = (urlparse(url).hostname or "").lower()
    proxy = ""
    if any(d in host for d in ("youtube.com", "youtu.be", "googlevideo.com", "vimeo.com", "twitch.tv", "x.com", "twitter.com", "instagram.com", "tiktok.com")):
        proxy = (
            os.getenv("YTDLP_PROXY", "").strip()
            or os.getenv("LINK_PROXY", "").strip()
            or ("http://10.10.0.1:8888" if platform.system().lower() == "windows" else "")
        )

    last_hb = 0.0
    resolved_title = ""

    def _hook(d):
        nonlocal last_hb
        if RoomTorrentJob.objects.filter(id=job.id, status="cancelled").exists():
            raise TorrentValidationError("Загрузка отменена")
        now_m = time.monotonic()
        if now_m - last_hb < 2.0 and d.get("status") != "finished":
            return
        last_hb = now_m
        total = int(d.get("total_bytes") or d.get("total_bytes_estimate") or 0)
        done = int(d.get("downloaded_bytes") or 0)
        if done > MAX_VIDEO_BYTES + 16 * 1024 * 1024 or total > MAX_VIDEO_BYTES:
            raise TorrentValidationError("Видео по ссылке превышает лимит 5 ГБ")
        pct = round(min(99.9, (done / max(total, 1)) * 100.0), 1) if total > 0 else 0.0
        rate = max(0, int(d.get("speed") or 0))
        RoomTorrentJob.objects.filter(id=job.id).update(
            downloaded_bytes=done,
            total_bytes=total,
            progress=pct,
            download_rate=rate,
            heartbeat_at=timezone.now(),
        )
        _broadcast_job_room(job.id)

    ydl_opts = {
        "outtmpl": os.path.join(work_dir, "%(id)s.%(ext)s"),
        "format": "bv*[ext=mp4][height<=1080]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/best",
        "merge_output_format": "mp4",
        "noplaylist": True,
        "max_filesize": MAX_VIDEO_BYTES,
        "writesubtitles": True,
        "subtitleslangs": ["ru", "en"],
        "subtitlesformat": "vtt/srt",
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "progress_hooks": [_hook],
    }
    if proxy:
        ydl_opts["proxy"] = proxy

    RoomTorrentJob.objects.filter(id=job.id).update(status="downloading", heartbeat_at=timezone.now())
    _broadcast_job_room(job.id)

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        resolved_title = str((info or {}).get("title") or "")[:240]

    video_path = None
    sub_path = None
    for root, _, fnames in os.walk(work_dir):
        for fn in fnames:
            full = os.path.join(root, fn)
            ext = os.path.splitext(fn)[1].lower()
            if ext in ALLOWED_VIDEO_EXTS:
                if not video_path or os.path.getsize(full) > os.path.getsize(video_path):
                    video_path = full
            elif ext in ALLOWED_SUB_EXTS and 0 < os.path.getsize(full) <= MAX_SUB_BYTES:
                if not sub_path or ".ru." in fn.lower():
                    sub_path = full
    if not video_path:
        raise TorrentValidationError("По ссылке не удалось скачать видеофайл")
    return video_path, sub_path, resolved_title


def _process_job(job_id) -> None:
    from .models import Room, RoomTorrentJob, RoomVideoItem
    from .rooms import _can_control
    from .s3 import s3_enabled, upload_file as s3_upload

    node_id = get_node_id()
    job = RoomTorrentJob.objects.filter(id=job_id).select_related("room", "submitted_by", "approved_by").first()
    if not job or job.status == "cancelled":
        return

    work_dir = os.path.join(get_work_root(), str(job.id))
    os.makedirs(work_dir, exist_ok=True)
    ses = None
    handle = None
    last_broadcast = 0.0

    try:
        sub_src = None
        chosen = {"name": job.title or "Видео"}

        if job.source_kind == "url":
            local_src, sub_src, resolved_title = _download_from_url(job, work_dir)
            chosen = {"name": resolved_title or os.path.basename(local_src)}
            if resolved_title and (not job.title or job.title.startswith("http")):
                job.title = resolved_title
                RoomTorrentJob.objects.filter(id=job.id).update(title=resolved_title)
        else:
            import libtorrent as lt
            ses = lt.session({
                "listen_interfaces": "0.0.0.0:0",
                "enable_dht": True,
                "enable_lsd": False,
                "enable_upnp": False,
                "enable_natpmp": False,
            })
            chosen_sub = None
            if job.source_kind == "magnet":
                atp = lt.parse_magnet_uri(job.magnet_uri)
                atp.save_path = work_dir
                atp.flags |= lt.torrent_flags.upload_mode | lt.torrent_flags.default_dont_download
                handle = ses.add_torrent(atp)
                _broadcast_job_room(job.id)

                meta_start = time.monotonic()
                while not handle.status().has_metadata:
                    if RoomTorrentJob.objects.filter(id=job.id, status="cancelled").exists():
                        return
                    if time.monotonic() - meta_start > META_TIMEOUT_SECONDS:
                        raise TorrentValidationError("Таймаут ожидания метаданных magnet-ссылки (нет пиров)")
                    st = handle.status()
                    RoomTorrentJob.objects.filter(id=job.id).update(
                        peers=max(0, int(st.num_peers)),
                        heartbeat_at=timezone.now(),
                    )
                    time.sleep(1.5)

                ti = handle.torrent_file()
                files = _extract_lt_files(ti)
                chosen, _ = validate_torrent_files(files, job.selected_file_index)
                chosen_sub = pick_matching_subtitle(files, chosen)
                fs = ti.files()
                priorities = [
                    4 if (i == chosen["index"] or (chosen_sub and i == chosen_sub["index"])) else 0
                    for i in range(fs.num_files())
                ]
                handle.prioritize_files(priorities)
                handle.unset_flags(lt.torrent_flags.upload_mode)
                RoomTorrentJob.objects.filter(id=job.id).update(
                    status="downloading",
                    selected_file_index=chosen["index"],
                    selected_file_name=chosen["name"][:260],
                    title=(job.title or ti.name() or chosen["name"])[:240],
                    total_bytes=int(chosen["size"]),
                    heartbeat_at=timezone.now(),
                )
                _broadcast_job_room(job.id)
            else:
                raw_torrent = base64.b64decode(job.torrent_b64.encode("ascii"))
                parsed = parse_torrent_bytes(raw_torrent)
                chosen, _ = validate_torrent_files(parsed["files"], job.selected_file_index)
                chosen_sub = pick_matching_subtitle(parsed["files"], chosen)
                ti = lt.torrent_info(raw_torrent)
                atp = lt.add_torrent_params()
                atp.ti = ti
                atp.save_path = work_dir
                atp.flags |= lt.torrent_flags.default_dont_download
                handle = ses.add_torrent(atp)
                fs = ti.files()
                priorities = [
                    4 if (i == chosen["index"] or (chosen_sub and i == chosen_sub["index"])) else 0
                    for i in range(fs.num_files())
                ]
                handle.prioritize_files(priorities)
                RoomTorrentJob.objects.filter(id=job.id).update(
                    status="downloading",
                    selected_file_index=chosen["index"],
                    selected_file_name=chosen["name"][:260],
                    total_bytes=int(chosen["size"]),
                    heartbeat_at=timezone.now(),
                )
                _broadcast_job_room(job.id)

            dl_start = time.monotonic()
            last_progress_ts = dl_start
            last_done = 0

            while True:
                if RoomTorrentJob.objects.filter(id=job.id, status="cancelled").exists():
                    return
                now_mono = time.monotonic()
                if now_mono - dl_start > DOWNLOAD_HARD_TIMEOUT_SECONDS:
                    raise TorrentValidationError("Превышено максимальное время скачивания (45 минут)")

                st = handle.status()
                done = int(st.total_wanted_done)
                wanted = max(int(chosen["size"]), int(st.total_wanted), 1)
                if done > MAX_VIDEO_BYTES + 24 * 1024 * 1024:
                    raise TorrentValidationError("Объём скачиваемых данных превысил лимит 5 ГБ")
                if done > last_done:
                    last_done = done
                    last_progress_ts = now_mono
                elif now_mono - last_progress_ts > STALL_TIMEOUT_SECONDS and not st.is_seeding:
                    raise TorrentValidationError("Скачивание остановилось (нет раздающих пиров)")

                pct = round(min(99.9, (done / wanted) * 100.0), 1)
                fp = handle.file_progress()
                vid_done = fp[chosen["index"]] >= chosen["size"]
                sub_done = (not chosen_sub) or (fp[chosen_sub["index"]] >= chosen_sub["size"])
                finished_file = st.is_seeding or (st.total_wanted > 0 and vid_done and sub_done)
                RoomTorrentJob.objects.filter(id=job.id).update(
                    downloaded_bytes=done,
                    total_bytes=wanted,
                    progress=pct,
                    download_rate=max(0, int(st.download_rate)),
                    peers=max(0, int(st.num_peers)),
                    heartbeat_at=timezone.now(),
                )
                if now_mono - last_broadcast >= 2.5:
                    _broadcast_job_room(job.id)
                    last_broadcast = now_mono

                if finished_file:
                    break
                time.sleep(2.0)

            try:
                ses.remove_torrent(handle)
            except Exception:
                pass
            handle = None

            local_src = os.path.abspath(os.path.join(work_dir, *chosen["path"].replace("\\", "/").split("/")))
            if not local_src.startswith(os.path.abspath(work_dir) + os.sep):
                raise TorrentValidationError("Некорректный путь скачанного файла")
            if chosen_sub:
                cand_sub = os.path.abspath(os.path.join(work_dir, *chosen_sub["path"].replace("\\", "/").split("/")))
                if cand_sub.startswith(os.path.abspath(work_dir) + os.sep) and os.path.isfile(cand_sub):
                    sub_src = cand_sub

        RoomTorrentJob.objects.filter(id=job.id).update(
            status="verifying",
            progress=100.0,
            download_rate=0,
            heartbeat_at=timezone.now(),
        )
        _broadcast_job_room(job.id)

        meta = validate_video_container(local_src)
        upload_src, out_ext = maybe_remux_for_web(local_src, meta, work_dir)
        final_size = max(1, os.path.getsize(upload_src))

        RoomTorrentJob.objects.filter(id=job.id).update(
            status="uploading",
            progress=0.0,
            heartbeat_at=timezone.now(),
        )
        _broadcast_job_room(job.id)

        rel_key = f"rooms_videos/{uuid.uuid4()}{out_ext}"
        uploaded_bytes = 0
        last_up_ts = time.monotonic()

        def _on_s3_chunk(n: int):
            nonlocal uploaded_bytes, last_up_ts
            uploaded_bytes += n
            now_m = time.monotonic()
            if now_m - last_up_ts >= 2.0:
                last_up_ts = now_m
                pct_up = round(min(99.9, (uploaded_bytes / final_size) * 100.0), 1)
                RoomTorrentJob.objects.filter(id=job.id).update(
                    progress=pct_up,
                    heartbeat_at=timezone.now(),
                )
                _broadcast_job_room(job.id)

        if s3_enabled():
            stored_url = s3_upload(upload_src, rel_key, progress_cb=_on_s3_chunk)
        else:
            dst_dir = os.path.join(settings.MEDIA_ROOT, "rooms_videos")
            os.makedirs(dst_dir, exist_ok=True)
            dst_path = os.path.join(settings.MEDIA_ROOT, rel_key)
            shutil.move(upload_src, dst_path)
            stored_url = f"/media/{rel_key}"

        stored_sub_url = ""
        if sub_src and os.path.isfile(sub_src) and 0 < os.path.getsize(sub_src) <= MAX_SUB_BYTES:
            try:
                with open(sub_src, "rb") as sf:
                    vtt_bytes = srt_to_vtt(sf.read())
                if vtt_bytes:
                    vtt_local = os.path.join(work_dir, f"{uuid.uuid4()}.vtt")
                    with open(vtt_local, "wb") as vf:
                        vf.write(vtt_bytes)
                    sub_rel = f"rooms_videos/{uuid.uuid4()}.vtt"
                    if s3_enabled():
                        stored_sub_url = s3_upload(vtt_local, sub_rel, content_type="text/vtt; charset=utf-8")
                    else:
                        dst_dir = os.path.join(settings.MEDIA_ROOT, "rooms_videos")
                        os.makedirs(dst_dir, exist_ok=True)
                        shutil.move(vtt_local, os.path.join(settings.MEDIA_ROOT, sub_rel))
                        stored_sub_url = f"/media/{sub_rel}"
            except Exception:
                logger.exception("torrents: не удалось сохранить субтитры для %s", job_id)

        now = timezone.now()
        job.refresh_from_db()
        if job.status == "cancelled":
            return

        room = Room.objects.select_related("owner", "channel", "playlist").filter(id=job.room_id).first()
        if not room:
            return

        last_pos = room.video_queue.order_by("-position").values_list("position", flat=True).first() or 0
        title_final = (job.title or os.path.splitext(chosen["name"])[0] or "Видео")[:240]
        v_item = RoomVideoItem.objects.create(
            room=room,
            url=stored_url,
            subtitle_url=stored_sub_url,
            title=title_final,
            duration=int(round(meta["duration"])),
            position=last_pos + 1,
            added_by=job.submitted_by,
            last_played_at=now,
        )

        can_auto_play = bool(
            job.play_now and (job.approved_by_id or _can_control(room, job.submitted_by))
        )
        if room.group_chat_id and room.mode == "idle":
            can_auto_play = False
        if can_auto_play or (room.mode == "video" and not room.video_url):
            room.mode = "video"
            room.video_url = v_item.url
            room.video_subtitle_url = v_item.subtitle_url
            room.video_name = v_item.title
            room.video_size = final_size
            room.video_duration = float(meta["duration"])
            room.video_position = 0.0
            room.video_playing = bool(can_auto_play)
            room.video_updated_at = now
            room.video_last_played_at = now
            room.save(update_fields=[
                "mode", "video_url", "video_subtitle_url", "video_name", "video_size", "video_duration",
                "video_position", "video_playing", "video_updated_at", "video_last_played_at", "updated_at",
            ])

        RoomTorrentJob.objects.filter(id=job.id).update(
            status="ready",
            progress=100.0,
            download_rate=0,
            video_item=v_item,
            torrent_b64="",
            heartbeat_at=now,
        )
        _broadcast_job_room(job.id)
    except TorrentValidationError as e:
        _fail_job(job.id, str(e))
    except Exception as e:
        logger.exception("torrents: сбой загрузки %s", job_id)
        _fail_job(job.id, f"Ошибка загрузки: {e}")
    finally:
        try:
            if ses is not None and handle is not None:
                ses.remove_torrent(handle)
        except Exception:
            pass
        shutil.rmtree(work_dir, ignore_errors=True)
        refresh_node_storage()


_worker_started = False
_worker_lock = threading.Lock()


def _worker_loop():
    node_id = get_node_id()
    last_hb = 0.0
    try:
        refresh_node_storage()
        last_hb = time.monotonic()
        if _has_libtorrent() or _has_ytdlp():
            _recover_stuck_jobs(node_id)
    except Exception:
        logger.exception("torrents: init node")

    while True:
        try:
            close_old_connections()
            now_m = time.monotonic()
            if now_m - last_hb >= HEARTBEAT_EVERY_SECONDS:
                refresh_node_storage()
                last_hb = now_m

            if _has_libtorrent() or _has_ytdlp():
                job = _claim_next_job(node_id)
                if job is not None:
                    _process_job(job.id)
                    continue
        except Exception:
            logger.exception("torrents: loop error")
        finally:
            close_old_connections()
        time.sleep(3.0)


def start_torrent_worker():
    global _worker_started
    if os.environ.get("HYAX_SCHEDULER_OFF"):
        return
    with _worker_lock:
        if _worker_started:
            return
        _worker_started = True
    threading.Thread(target=_worker_loop, name="rooms-torrent-worker", daemon=True).start()
