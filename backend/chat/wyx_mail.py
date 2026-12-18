"""Почтовый модуль @wyx.su и системный бот «Почта WYX».

Как устроено:
• Входящие письма принимает Resend Inbound на домене wyx.su (MX → inbound-smtp.eu-west-1.amazonaws.com)
  и шлёт подписанный Svix-вебхук POST /api/mail/webhook/ (событие email.received).
• Сервер проверяет подпись RESEND_WEBHOOK_SECRET, забирает тело письма и вложения через
  Resend Receiving API, находит владельца ящика WyxMailbox (точный адрес или catch-all '*',
  кроме служебных noreply@ / bounces@) и доставляет письмо в личный чат с ботом «Почта WYX».
• Вложения скачиваются в S3 / media и приходят следом реплаем к письму (картинки — превью,
  документы — карточкой файла). Для HTML-писем доступна кнопка «📄 HTML-версия».
• Если пользователь отвечает (Reply) на любое сообщение письма в чате с ботом (текстом и/или
  с прикреплённым файлом) — бот отправляет полноценный email-ответ с нужного адреса @wyx.su
  с заголовками In-Reply-To / References, чтобы цепочка не рвалась в почтовых клиентах.
• Если пользователь пишет боту без реплая — можно отправить новое письмо:
    кому@домен | Тема письма
    Текст письма…
  либо в шапочном формате (От: / Кому: / Копия: / Тема:).
"""
from __future__ import annotations

import base64
import email.header
import email.utils
import hashlib
import hmac
import html as html_mod
import json
import logging
import mimetypes
import os
import re
import secrets
import time
import uuid
from html.parser import HTMLParser

import httpx
from django.conf import settings
from django.contrib.auth.models import User
from django.db import IntegrityError, models, transaction
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .bgthread import spawn
from .models import Chat, ChatParticipant, Message, Profile, WyxMailbox, WyxMailMessage
from .s3 import _cfg as s3_cfg, _client as s3_client, s3_enabled, upload_file as s3_upload

log = logging.getLogger(__name__)

MAIL_DOMAIN = "wyx.su"
BOT_LOGIN = "wyx_mail_bot"
BOT_USERNAME = "Почта WYX"
BOT_BIO = "Личная почта @wyx.su в WYX: входящие письма, вложения, ответы свайпом «Ответить» и отправка писем."

RESERVED_LOCALS = frozenset({"noreply", "no-reply", "bounces", "mailer-daemon"})
LOCAL_PART_RE = re.compile(r"^[a-z0-9][a-z0-9._+-]{0,62}$")
EMAIL_ADDR_RE = re.compile(r"^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]{2,}$")
MAX_BODY_CHARS = 3600
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
SVIX_TOLERANCE_SEC = 300


def _u16(s: str) -> int:
    return len(s.encode("utf-16-le")) // 2


_avatar_attempted = False


def _write_envelope_png(path: str, size: int = 256) -> None:
    """Генерирует PNG-аватар бота (тёмно-изумрудный градиент + лаймовый конверт) чистым stdlib."""
    import struct
    import zlib

    rows = bytearray()
    pad_x0, pad_x1 = int(size * 0.19), int(size * 0.81)
    pad_y0, pad_y1 = int(size * 0.29), int(size * 0.72)
    mid_x, mid_y = size // 2, (pad_y0 + pad_y1) // 2 + int(size * 0.025)
    stroke = max(3, size // 34)
    radius = int(size * 0.07)

    def dist_seg(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
        vx, vy = bx - ax, by - ay
        wx, wy = px - ax, py - ay
        c1 = vx * wx + vy * wy
        if c1 <= 0:
            return ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
        c2 = vx * vx + vy * vy
        if c2 <= c1:
            return ((px - bx) ** 2 + (py - by) ** 2) ** 0.5
        b = c1 / c2
        qx, qy = ax + b * vx, ay + b * vy
        return ((px - qx) ** 2 + (py - qy) ** 2) ** 0.5

    for y in range(size):
        rows.append(0)  # filter type 0
        t = y / (size - 1)
        bg_r = int(20 + 18 * (1 - t))
        bg_g = int(56 + 38 * (1 - t))
        bg_b = int(44 + 26 * (1 - t))
        for x in range(size):
            r, g, b = bg_r, bg_g, bg_b
            # Скруглённый прямоугольник конверта
            in_box = pad_x0 <= x <= pad_x1 and pad_y0 <= y <= pad_y1
            if in_box:
                cx = min(max(x, pad_x0 + radius), pad_x1 - radius)
                cy = min(max(y, pad_y0 + radius), pad_y1 - radius)
                cd = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
                if cd <= radius:
                    r, g, b = 34, 84, 66
                    on_border = (
                        (radius - stroke <= cd <= radius and (x < pad_x0 + radius or x > pad_x1 - radius) and (y < pad_y0 + radius or y > pad_y1 - radius))
                        or (pad_x0 + radius <= x <= pad_x1 - radius and (y - pad_y0 < stroke or pad_y1 - y < stroke))
                        or (pad_y0 + radius <= y <= pad_y1 - radius and (x - pad_x0 < stroke or pad_x1 - x < stroke))
                    )
                    d_flap = min(
                        dist_seg(x, y, pad_x0 + stroke, pad_y0 + stroke, mid_x, mid_y),
                        dist_seg(x, y, mid_x, mid_y, pad_x1 - stroke, pad_y0 + stroke),
                    )
                    if on_border or d_flap <= stroke * 0.72:
                        r, g, b = 168, 238, 108
            rows.extend((r, g, b, 255))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack("!IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def _ensure_bot_avatar(bot: Profile) -> None:
    """Рисует аккуратную стеклянную иконку конверта @wyx.su для бота, если аватар ещё не задан."""
    global _avatar_attempted
    if bot.avatar_url or _avatar_attempted:
        return
    _avatar_attempted = True
    try:
        rel = "avatars/wyx_mail_bot.png"
        full = os.path.join(settings.MEDIA_ROOT, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        if not os.path.isfile(full):
            _write_envelope_png(full, 256)
        bot.avatar_url = f"/media/{rel}"
        bot.save(update_fields=["avatar_url"])
    except Exception:
        log.exception("wyx_mail: не удалось создать аватар бота")


def mail_bot() -> Profile:
    user = User.objects.filter(username=BOT_LOGIN).first()
    if user and hasattr(user, "profile"):
        bot = user.profile
        if not bot.avatar_url:
            _ensure_bot_avatar(bot)
        return bot
    if not user:
        user = User.objects.create(username=BOT_LOGIN, email=f"{BOT_LOGIN}@bot.local", is_active=False)
        user.set_unusable_password()
        user.save()
    name = BOT_USERNAME
    if Profile.objects.filter(username__iexact=name).exists():
        name = "WYX Почта"
    bot = Profile.objects.create(
        user=user,
        username=name,
        is_bot=True,
        bio=BOT_BIO,
        bot_token=secrets.token_urlsafe(32),
    )
    _ensure_bot_avatar(bot)
    return bot


def is_mail_bot(profile: Profile | None) -> bool:
    return bool(
        profile
        and profile.is_bot
        and profile.user_id
        and User.objects.filter(id=profile.user_id, username=BOT_LOGIN).exists()
    )


def mail_chat(profile: Profile, bot: Profile | None = None) -> Chat:
    bot = bot or mail_bot()
    chat = Chat.objects.filter(kind="direct", participants=profile).filter(participants=bot).first()
    if chat:
        if not chat.bot_started:
            Chat.objects.filter(id=chat.id).update(bot_started=True)
        return chat
    with transaction.atomic():
        chat = Chat.objects.create(kind="direct", bot_started=True)
        ChatParticipant.objects.create(chat=chat, user=profile)
        ChatParticipant.objects.create(chat=chat, user=bot)
    return chat


def _bot_send(
    profile: Profile,
    text: str | None = None,
    *,
    entities: list | None = None,
    buttons: list | None = None,
    reply_to: Message | None = None,
    file_url: str | None = None,
    file_name: str | None = None,
    file_size: int | None = None,
    file_width: int | None = None,
    file_height: int | None = None,
) -> Message:
    bot = mail_bot()
    chat = mail_chat(profile, bot)
    if entities is None and text:
        first_line = text.split("\n", 1)[0]
        if first_line:
            entities = [{"type": "bold", "offset": 0, "length": _u16(first_line)}]
    msg = Message.objects.create(
        chat=chat,
        sender=bot,
        content=text,
        entities=entities or [],
        buttons=buttons or [],
        reply_to=reply_to,
        file_url=file_url,
        file_name=file_name,
        file_size=file_size,
        file_width=file_width,
        file_height=file_height,
    )
    Chat.objects.filter(id=chat.id).update(updated_at=timezone.now())
    from .views import _notify_new_message

    try:
        _notify_new_message(msg, bot, None)
    except Exception:
        log.exception("wyx_mail: не удалось разослать уведомление о сообщении бота")
    return msg


# ---------------------------------------------------------------------------
# Разбор MIME-заголовков, HTML → читаемый текст и поиск одноразовых кодов
# ---------------------------------------------------------------------------

def _decode_mime_words(value: str) -> str:
    if not value or "=?" not in value:
        return value or ""
    parts = []
    try:
        for chunk, enc in email.header.decode_header(value):
            if isinstance(chunk, bytes):
                parts.append(chunk.decode(enc or "utf-8", errors="replace"))
            else:
                parts.append(str(chunk))
        return "".join(parts)
    except Exception:
        return value


def _format_addr(raw: str) -> tuple[str, str]:
    """Возвращает (красивая строка 'Имя <a@b.c>' или 'a@b.c', чистый email 'a@b.c')."""
    decoded = _decode_mime_words((raw or "").strip())
    name, addr = email.utils.parseaddr(decoded)
    addr = (addr or "").strip().lower()
    name = " ".join((name or "").split()).strip('"')
    if not addr and EMAIL_ADDR_RE.match(decoded.lower()):
        addr = decoded.lower()
    if name and addr and name.lower() != addr:
        return f"{name} <{addr}>", addr
    return addr or decoded, addr


def _extract_emails(values) -> list[str]:
    if not values:
        return []
    if isinstance(values, str):
        values = [values]
    out: list[str] = []
    for _, addr in email.utils.getaddresses([_decode_mime_words(str(v)) for v in values if v]):
        clean = (addr or "").strip().lower()
        if clean and "@" in clean and clean not in out:
            out.append(clean)
    return out


INVISIBLE_RE = re.compile(r"[\u200b\u200c\u200d\u2060\ufeff\u034f\u00ad]+")
HIDDEN_STYLE_RE = re.compile(r"(?:display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all|max-height\s*:\s*0(?:px)?)", re.I)


class _ReadableHTMLParser(HTMLParser):
    BLOCK_BREAKS = {"p", "div", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "section", "article", "header", "footer", "table"}
    SKIP_TAGS = {"head", "style", "script", "noscript", "svg", "title", "meta", "link"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skip_depth = 0
        self.hidden_stack: list[bool] = []
        self.link_stack: list[tuple[str, int]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]):
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self.skip_depth += 1
            return
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        style = attr_map.get("style", "")
        is_hidden = bool(self.hidden_stack and self.hidden_stack[-1]) or bool(HIDDEN_STYLE_RE.search(style)) or attr_map.get("aria-hidden") == "true"
        self.hidden_stack.append(is_hidden)
        if self.skip_depth or is_hidden:
            return
        if t == "br":
            self.parts.append("\n")
        elif t == "hr":
            self.parts.append("\n──────────\n")
        elif t == "li":
            self.parts.append("\n• ")
        elif t in ("td", "th"):
            if self.parts and not self.parts[-1].endswith(("\n", " ", "\t")):
                self.parts.append("  ")
        elif t in self.BLOCK_BREAKS:
            self.parts.append("\n")
        elif t == "a":
            href = attr_map.get("href", "").strip()
            self.link_stack.append((href, len(self.parts)))

    def handle_endtag(self, tag: str):
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self.skip_depth = max(0, self.skip_depth - 1)
            return
        was_hidden = self.hidden_stack.pop() if self.hidden_stack else False
        if self.skip_depth or was_hidden:
            if t == "a" and self.link_stack:
                self.link_stack.pop()
            return
        if t == "a" and self.link_stack:
            href, start_idx = self.link_stack.pop()
            if href.startswith(("http://", "https://")):
                label = "".join(self.parts[start_idx:]).strip()
                if not label:
                    self.parts.append(href)
                elif href not in label and label.lower() not in href.lower():
                    self.parts.append(f" ({href})")
        elif t in self.BLOCK_BREAKS or t == "li":
            self.parts.append("\n")

    def handle_data(self, data: str):
        if self.skip_depth or (self.hidden_stack and self.hidden_stack[-1]):
            return
        cleaned = INVISIBLE_RE.sub("", data)
        if not cleaned:
            return
        # Схлопываем внутренние переносы HTML-вёрстки в пробелы
        collapsed = re.sub(r"[ \t\r\n]+", " ", cleaned)
        if collapsed:
            self.parts.append(collapsed)


def html_to_readable_text(raw_html: str) -> str:
    if not raw_html:
        return ""
    parser = _ReadableHTMLParser()
    try:
        parser.feed(raw_html)
        parser.close()
    except Exception:
        text = re.sub(r"<[^>]+>", " ", raw_html)
        return html_mod.unescape(re.sub(r"\s+", " ", text)).strip()
    raw = "".join(parser.parts)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in raw.splitlines()]
    out_lines: list[str] = []
    blank_run = 0
    for ln in lines:
        if not ln:
            blank_run += 1
            if blank_run <= 1 and out_lines:
                out_lines.append("")
        else:
            blank_run = 0
            out_lines.append(ln)
    return "\n".join(out_lines).strip()


def clean_plain_text(raw_text: str) -> str:
    if not raw_text:
        return ""
    cleaned = INVISIBLE_RE.sub("", raw_text.replace("\r\n", "\n").replace("\r", "\n"))
    lines = [ln.rstrip() for ln in cleaned.split("\n")]
    out: list[str] = []
    blank = 0
    for ln in lines:
        if not ln.strip():
            blank += 1
            if blank <= 1 and out:
                out.append("")
        else:
            blank = 0
            out.append(ln)
    return "\n".join(out).strip()


OTP_CONTEXT_RE = re.compile(
    r"(?:код|code|otp|pin|парол[ьяю]|подтвержд|verif|confirm|login|вход|одноразов)",
    re.I,
)
OTP_NEAR_RE = re.compile(
    r"(?:код|code|otp|pin)[^\n\d]{0,32}(?<!\d)(\d{4,8})(?!\d)",
    re.I,
)
OTP_STANDALONE_LINE_RE = re.compile(r"^\s*(\d{4,8})\s*$", re.M)


def extract_otp_code(subject: str, body: str) -> str | None:
    sample = f"{subject}\n{body[:1600]}"
    if not OTP_CONTEXT_RE.search(sample):
        return None
    for m in OTP_NEAR_RE.finditer(sample):
        val = m.group(1)
        if not (len(val) == 4 and 2020 <= int(val) <= 2035):
            return val
    for m in OTP_STANDALONE_LINE_RE.finditer(body[:1200]):
        val = m.group(1)
        if not (len(val) == 4 and 2020 <= int(val) <= 2035):
            return val
    return None


# ---------------------------------------------------------------------------
# Работа с файлами (S3 + локальное хранилище)
# ---------------------------------------------------------------------------

def _safe_filename(name: str, fallback: str = "attachment.bin") -> str:
    clean = os.path.basename((name or "").replace("\\", "/")).strip()
    clean = re.sub(r"[\x00-\x1f<>:\"|?*]+", "_", clean)
    return (clean or fallback)[:140]


def _store_bytes_as_chat_file(data: bytes, filename: str, content_type: str | None = None) -> dict:
    safe_name = _safe_filename(filename)
    _, ext = os.path.splitext(safe_name)
    if not ext and content_type:
        ext = mimetypes.guess_extension(content_type.split(";")[0].strip()) or ""
        if ext and not safe_name.endswith(ext):
            safe_name = f"{safe_name}{ext}"
    rel = f"messages/{uuid.uuid4()}{(ext or '')[:12]}"
    tmp_path = os.path.join(settings.MEDIA_ROOT, rel)
    os.makedirs(os.path.dirname(tmp_path), exist_ok=True)
    with open(tmp_path, "wb") as f:
        f.write(data)

    dims = None
    try:
        from .views import _probe_dims

        dims = _probe_dims(tmp_path)
    except Exception:
        dims = None

    file_url = f"/media/{rel}"
    ctype = content_type or mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
    if s3_enabled():
        try:
            file_url = s3_upload(tmp_path, rel, ctype)
            os.remove(tmp_path)
        except Exception:
            log.exception("wyx_mail: S3 недоступен для вложения, оставляю локально")

    return {
        "file_url": file_url,
        "file_name": safe_name,
        "file_size": len(data),
        "file_width": dims[0] if dims else None,
        "file_height": dims[1] if dims else None,
    }


def _read_chat_attachment_bytes(msg: Message) -> tuple[str, bytes] | None:
    url = (msg.file_url or msg.voice_url or msg.video_url or "").strip()
    if not url:
        return None
    default_name = "voice.m4a" if msg.voice_url else "video.mp4" if msg.video_url else "attachment"
    fname = _safe_filename(msg.file_name or os.path.basename(url.split("?")[0]) or default_name, default_name)
    try:
        if url.startswith("s3://"):
            key = url[len("s3://"):]
            c = s3_cfg()
            cl = s3_client(c)
            obj = cl.get_object(Bucket=c["bucket"], Key=key)
            data = obj["Body"].read(MAX_ATTACHMENT_BYTES + 1)
        elif url.startswith(settings.MEDIA_URL):
            root = os.path.realpath(settings.MEDIA_ROOT)
            path = os.path.realpath(os.path.join(root, url[len(settings.MEDIA_URL):]))
            if not path.startswith(root + os.sep) or not os.path.isfile(path):
                return None
            with open(path, "rb") as f:
                data = f.read(MAX_ATTACHMENT_BYTES + 1)
        else:
            return None
        if not data or len(data) > MAX_ATTACHMENT_BYTES:
            return None
        return fname, data
    except Exception:
        log.exception("wyx_mail: не удалось прочитать вложение сообщения %s", msg.id)
        return None


# ---------------------------------------------------------------------------
# Маршрутизация адресов @wyx.su и приём входящих из Resend
# ---------------------------------------------------------------------------

def _resend_headers() -> dict[str, str]:
    key = os.environ.get("RESEND_API_KEY", "").strip()
    if not key:
        raise RuntimeError("RESEND_API_KEY не задан")
    return {"Authorization": f"Bearer {key}"}


def resolve_recipients_for_addresses(addresses: list[str]) -> list[tuple[Profile, WyxMailbox, list[str]]]:
    """Сопоставляет список адресов письма с активными ящиками WyxMailbox.
    Возвращает [(profile, primary_mailbox, [доставленные_адреса_этого_профиля])]."""
    wyx_addrs: list[tuple[str, str]] = []
    for addr in addresses:
        a = (addr or "").strip().lower()
        if "@" not in a:
            continue
        local, dom = a.rsplit("@", 1)
        if dom != MAIL_DOMAIN or not local or local in RESERVED_LOCALS:
            continue
        if (local, a) not in wyx_addrs:
            wyx_addrs.append((local, a))

    if not wyx_addrs:
        return []

    locals_only = [loc for loc, _ in wyx_addrs]
    exact_boxes = {
        mb.local_part: mb
        for mb in WyxMailbox.objects.select_related("profile")
        .filter(domain=MAIL_DOMAIN, is_active=True, is_catch_all=False, local_part__in=locals_only)
    }
    catch_all_box = (
        WyxMailbox.objects.select_related("profile")
        .filter(domain=MAIL_DOMAIN, is_active=True, is_catch_all=True)
        .first()
    )

    by_profile: dict[uuid.UUID, tuple[Profile, WyxMailbox, list[str]]] = {}
    for local, full_addr in wyx_addrs:
        mb = exact_boxes.get(local) or catch_all_box
        if not mb or not mb.profile or mb.profile.deactivated_at is not None:
            continue
        pid = mb.profile.id
        if pid not in by_profile:
            by_profile[pid] = (mb.profile, mb, [full_addr])
        else:
            prev_prof, prev_mb, prev_list = by_profile[pid]
            # Точный ящик приоритетнее catch-all как основной
            chosen_mb = mb if (prev_mb.is_catch_all and not mb.is_catch_all) else prev_mb
            if full_addr not in prev_list:
                prev_list.append(full_addr)
            by_profile[pid] = (prev_prof, chosen_mb, prev_list)

    return list(by_profile.values())


def _fetch_resend_json(url: str) -> dict | None:
    headers = _resend_headers()
    for attempt in range(3):
        try:
            r = httpx.get(url, headers=headers, timeout=20)
            if r.status_code == 200:
                return r.json()
            if r.status_code in (429, 500, 502, 503, 504) and attempt < 2:
                time.sleep(0.8 * (attempt + 1))
                continue
            log.error("wyx_mail: GET %s -> %s %s", url, r.status_code, r.text[:240])
            return None
        except Exception:
            if attempt == 2:
                log.exception("wyx_mail: ошибка запроса %s", url)
                return None
            time.sleep(0.8 * (attempt + 1))
    return None


def process_inbound_email_by_id(email_id: str) -> int:
    """Забирает входящее письмо из Resend по email_id и доставляет владельцам ящиков.
    Возвращает число доставленных копий."""
    email_id = (email_id or "").strip()
    if not email_id:
        return 0

    detail = _fetch_resend_json(f"https://api.resend.com/emails/receiving/{email_id}")
    if not detail or not isinstance(detail, dict):
        return 0

    hdrs = detail.get("headers") if isinstance(detail.get("headers"), dict) else {}
    raw_from = hdrs.get("from") or detail.get("from") or ""
    pretty_from, bare_from = _format_addr(str(raw_from))

    reply_candidates = _extract_emails(detail.get("reply_to")) or _extract_emails(hdrs.get("reply-to"))
    reply_to_addr = reply_candidates[0] if reply_candidates else bare_from

    to_list = _extract_emails(detail.get("to")) or _extract_emails(hdrs.get("to"))
    cc_list = _extract_emails(detail.get("cc")) or _extract_emails(hdrs.get("cc"))
    bcc_list = _extract_emails(detail.get("bcc"))
    received_for = _extract_emails(detail.get("received_for"))

    all_Envelope_targets = []
    for pool in (received_for, to_list, cc_list, bcc_list):
        for a in pool:
            if a not in all_Envelope_targets:
                all_Envelope_targets.append(a)

    targets = resolve_recipients_for_addresses(all_Envelope_targets)
    if not targets:
        log.info("wyx_mail: письмо %s (%s) — нет привязанных ящиков", email_id, all_Envelope_targets)
        return 0

    subject = _decode_mime_words(str(detail.get("subject") or hdrs.get("subject") or "")).strip()
    rfc_mid = str(detail.get("message_id") or hdrs.get("message-id") or "").strip()
    in_reply_to = str(hdrs.get("in-reply-to") or "").strip()
    references_hdr = str(hdrs.get("references") or "").strip()

    raw_text = str(detail.get("text") or "")
    raw_html = str(detail.get("html") or "")
    plain_from_text = clean_plain_text(raw_text)
    plain_from_html = html_to_readable_text(raw_html) if raw_html else ""
    # Некоторые сервисы кладут в text одну заглушку «View in browser», а всё письмо — в HTML.
    if plain_from_html and (not plain_from_text or (len(plain_from_html) > len(plain_from_text) * 2 and len(plain_from_text) < 120)):
        display_body = plain_from_html
    else:
        display_body = plain_from_text or plain_from_html or "(пустое письмо)"

    otp = extract_otp_code(subject, display_body)
    auth_info = detail.get("authentication") if isinstance(detail.get("authentication"), dict) else {}
    att_list = detail.get("attachments") if isinstance(detail.get("attachments"), list) else []

    # Скачиваем вложения один раз (если есть) и переиспользуем для получателей.
    stored_attachments: list[dict] = []
    if att_list:
        att_resp = _fetch_resend_json(f"https://api.resend.com/emails/receiving/{email_id}/attachments")
        items = att_resp.get("data") if isinstance(att_resp, dict) and isinstance(att_resp.get("data"), list) else []
        for item in items:
            dl_url = str(item.get("download_url") or "").strip()
            fname = str(item.get("filename") or "attachment").strip()
            ctype = str(item.get("content_type") or "application/octet-stream").strip()
            disp = str(item.get("content_disposition") or "").lower()
            size_hint = int(item.get("size") or 0)
            # Отсекаем крохотные inline-пиксели трекинга (1x1 gif/png < 350 байт без имени файла)
            if disp == "inline" and 0 < size_hint < 350 and ctype.startswith("image/"):
                continue
            if not dl_url or size_hint > MAX_ATTACHMENT_BYTES:
                continue
            try:
                r = httpx.get(dl_url, timeout=30, follow_redirects=True)
                if r.status_code == 200 and 0 < len(r.content) <= MAX_ATTACHMENT_BYTES:
                    stored = _store_bytes_as_chat_file(r.content, fname, ctype)
                    stored["content_type"] = ctype
                    stored_attachments.append(stored)
            except Exception:
                log.exception("wyx_mail: не удалось скачать вложение %s письма %s", fname, email_id)

    delivered_count = 0
    for profile, mailbox, matched_addrs in targets:
        if WyxMailMessage.objects.filter(direction=WyxMailMessage.DIRECTION_IN, resend_id=email_id, profile=profile).exists():
            continue

        primary_to = matched_addrs[0]
        try:
            mail_row = WyxMailMessage.objects.create(
                profile=profile,
                mailbox=mailbox,
                direction=WyxMailMessage.DIRECTION_IN,
                resend_id=email_id,
                rfc_message_id=rfc_mid[:512],
                in_reply_to=in_reply_to[:512],
                references_hdr=references_hdr,
                from_email=pretty_from[:320],
                from_address=bare_from[:254],
                reply_to_address=(reply_to_addr or bare_from)[:254],
                delivered_to=primary_to[:254],
                to_addresses=to_list or matched_addrs,
                cc_addresses=cc_list,
                subject=subject[:998],
                text_body=display_body,
                html_body=raw_html,
                attachments_meta=[
                    {"name": a["file_name"], "size": a["file_size"], "url": a["file_url"]}
                    for a in stored_attachments
                ],
                auth_results=auth_info,
            )
        except IntegrityError:
            continue

        subj_line = f"📩 {subject or '(без темы)'}"
        header_lines = [
            subj_line,
            f"От: {pretty_from or bare_from or 'неизвестно'}",
            f"Кому: {', '.join(matched_addrs)}",
        ]
        if cc_list:
            header_lines.append(f"Копия: {', '.join(cc_list[:4])}")
        if stored_attachments:
            header_lines.append(f"Вложения: {len(stored_attachments)} шт.")

        entities = [{"type": "bold", "offset": 0, "length": _u16(subj_line)}]

        if otp:
            prefix_before_otp = "\n".join(header_lines) + "\n🔑 Код: "
            code_offset = _u16(prefix_before_otp)
            header_lines.append(f"🔑 Код: {otp}")
            entities.append({"type": "code", "offset": code_offset, "length": _u16(otp)})

        truncated = len(display_body) > MAX_BODY_CHARS
        shown_body = (
            display_body[:MAX_BODY_CHARS].rstrip() + "\n\n… (письмо сокращено — полный текст по кнопке ниже)"
            if truncated
            else display_body
        )
        full_text = "\n".join(header_lines) + "\n\n" + shown_body

        btn_row = []
        if truncated:
            btn_row.append({"text": "📜 Весь текст", "data": f"wm:txt:{mail_row.id}"})
        if raw_html:
            btn_row.append({"text": "📄 HTML-оригинал", "data": f"wm:html:{mail_row.id}"})
        buttons = [btn_row] if btn_row else []

        main_msg = _bot_send(profile, full_text, entities=entities, buttons=buttons)
        msg_ids = [str(main_msg.id)]

        for att in stored_attachments:
            att_msg = _bot_send(
                profile,
                None,
                entities=[],
                reply_to=main_msg,
                file_url=att["file_url"],
                file_name=att["file_name"],
                file_size=att["file_size"],
                file_width=att["file_width"],
                file_height=att["file_height"],
            )
            msg_ids.append(str(att_msg.id))

        mail_row.chat_message = main_msg
        mail_row.chat_messages = msg_ids
        mail_row.save(update_fields=["chat_message", "chat_messages"])
        delivered_count += 1
        log.info("wyx_mail: доставлено письмо %s (%s -> %s) профилю %s", email_id, bare_from, primary_to, profile.username)

    return delivered_count


# ---------------------------------------------------------------------------
# Отправка писем и ответов через Resend + команды пользователя в чате с ботом
# ---------------------------------------------------------------------------

def _allowed_from_address(profile: Profile, requested_from: str | None = None) -> tuple[str, str, WyxMailbox] | tuple[None, None, None]:
    """Проверяет и возвращает (bare_from_email, display_name, mailbox) для отправки."""
    boxes = list(WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True))
    if not boxes:
        return None, None, None

    default_box = (
        next((b for b in boxes if b.is_default_from and not b.is_catch_all), None)
        or next((b for b in boxes if not b.is_catch_all), None)
        or boxes[0]
    )
    catch_all = next((b for b in boxes if b.is_catch_all), None)
    exact_map = {b.local_part: b for b in boxes if not b.is_catch_all}

    if requested_from:
        req = requested_from.strip().lower()
        local = req.split("@", 1)[0] if "@" in req else req
        dom = req.split("@", 1)[1] if "@" in req else MAIL_DOMAIN
        if dom == MAIL_DOMAIN and local not in RESERVED_LOCALS and LOCAL_PART_RE.match(local):
            if local in exact_map:
                mb = exact_map[local]
                return f"{local}@{MAIL_DOMAIN}", (mb.display_name or profile.username), mb
            if catch_all:
                return f"{local}@{MAIL_DOMAIN}", (catch_all.display_name or default_box.display_name or profile.username), catch_all

    if not default_box.is_catch_all:
        return default_box.address, (default_box.display_name or profile.username), default_box
    fallback_local = re.sub(r"[^a-z0-9._+-]+", "", profile.username.lower()) or "mail"
    if fallback_local in RESERVED_LOCALS:
        fallback_local = "mail"
    return f"{fallback_local}@{MAIL_DOMAIN}", (default_box.display_name or profile.username), default_box


def _plain_to_html(text: str) -> str:
    escaped = html_mod.escape(text or "", quote=False)
    paragraphs = [p.replace("\n", "<br>") for p in escaped.split("\n\n") if p.strip()]
    inner = "".join(f"<p style=\"margin:0 0 12px 0;line-height:1.5\">{p}</p>" for p in paragraphs) or "<p></p>"
    return f"<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;color:#111\">{inner}</div>"


def _send_via_resend(
    *,
    from_formatted: str,
    reply_to: str,
    to_list: list[str],
    cc_list: list[str] | None,
    subject: str,
    text_body: str,
    headers: dict[str, str] | None = None,
    attachment: tuple[str, bytes] | None = None,
) -> str:
    api_headers = _resend_headers()
    payload: dict = {
        "from": from_formatted,
        "to": to_list,
        "reply_to": reply_to,
        "subject": subject or "(без темы)",
        "text": text_body or " ",
        "html": _plain_to_html(text_body),
    }
    if cc_list:
        payload["cc"] = cc_list
    if headers:
        payload["headers"] = {k: v for k, v in headers.items() if v}
    if attachment:
        fname, raw_bytes = attachment
        payload["attachments"] = [
            {
                "filename": fname,
                "content": base64.b64encode(raw_bytes).decode("ascii"),
            }
        ]
    r = httpx.post("https://api.resend.com/emails", headers=api_headers, json=payload, timeout=25)
    if r.status_code >= 300:
        log.error("wyx_mail: ошибка отправки Resend %s: %s", r.status_code, r.text[:400])
        raise RuntimeError(f"Почтовый сервер отклонил отправку ({r.status_code})")
    return str(r.json().get("id") or "")


def _find_mail_for_reply(profile: Profile, reply_msg_id: uuid.UUID | str | None) -> WyxMailMessage | None:
    cur_id = str(reply_msg_id or "")
    visited = set()
    while cur_id and cur_id not in visited and len(visited) < 6:
        visited.add(cur_id)
        direct = WyxMailMessage.objects.filter(profile=profile, chat_message_id=cur_id).first()
        if direct:
            return direct
        for cand in WyxMailMessage.objects.filter(profile=profile, chat_messages__icontains=cur_id)[:5]:
            if cur_id in (cand.chat_messages or []):
                return cand
        parent = Message.objects.filter(id=cur_id).only("id", "reply_to_id").first()
        cur_id = str(parent.reply_to_id) if parent and parent.reply_to_id else ""
    return None


def _help_text(profile: Profile) -> str:
    boxes = list(WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True))
    exact = [b.address for b in boxes if not b.is_catch_all]
    has_catch_all = any(b.is_catch_all for b in boxes)
    addr_summary = ", ".join(exact) if exact else ""
    if has_catch_all:
        addr_summary = f"{addr_summary} + все свободные *@wyx.su (catch-all)" if addr_summary else "все адреса *@wyx.su (catch-all)"

    return (
        "📬 Почта WYX\n\n"
        f"Ваши адреса: {addr_summary}\n\n"
        "• Ответить на письмо — смахните «Ответить» (Reply) на любое входящее письмо и напишите текст (можно прикрепить файл или фото).\n\n"
        "• Написать новое письмо:\n"
        "кому@домен.рф | Тема письма\n"
        "Текст письма…\n\n"
        "• Написать с любого своего адреса @wyx.su:\n"
        "support@wyx.su -> кому@домен.рф | Тема\n"
        "Текст письма…\n\n"
        "Команды:\n"
        "/box — мои адреса и статистика\n"
        "/name Имя — сменить имя отправителя\n"
        "/sync — проверить и подтянуть письма"
    )


def _parse_new_email_draft(raw: str) -> dict | None:
    """Разбирает текст нового письма (шапочный формат или быстрый формат с '|')."""
    text = (raw or "").replace("\r\n", "\n").strip()
    if not text:
        return None

    lines = text.split("\n")
    first = lines[0].strip()

    # Вариант 1: Шапочный формат (Кому: ... / Тема: ... / От: ... / Копия: ...)
    if re.match(r"^(кому|to|от|from)\s*:", first, re.I):
        hdrs: dict[str, str] = {}
        idx = 0
        while idx < len(lines):
            ln = lines[idx].strip()
            if not ln:
                idx += 1
                break
            m = re.match(r"^(кому|to|от|from|копия|cc|тема|subject)\s*:\s*(.+)$", ln, re.I)
            if not m:
                break
            key = m.group(1).lower()
            hdrs[key] = m.group(2).strip()
            idx += 1
        to_list = _extract_emails(hdrs.get("кому") or hdrs.get("to") or "")
        if not to_list:
            return None
        cc_list = _extract_emails(hdrs.get("копия") or hdrs.get("cc") or "")
        from_req = (hdrs.get("от") or hdrs.get("from") or "").strip() or None
        subj = (hdrs.get("тема") or hdrs.get("subject") or "").strip()
        body = "\n".join(lines[idx:]).strip()
        return {"from": from_req, "to": to_list, "cc": cc_list, "subject": subj, "body": body}

    # Вариант 2: [alias@wyx.su ->] user@example.com [| Тема]
    from_req = None
    header_part = first
    arrow = re.match(r"^([a-z0-9._+-]+(?:@wyx\.su)?)\s*(?:->|→)\s*(.+)$", first, re.I)
    if arrow:
        from_req = arrow.group(1).strip()
        header_part = arrow.group(2).strip()

    if "|" in header_part:
        to_part, subj = header_part.split("|", 1)
        to_list = _extract_emails(to_part)
        if to_list:
            body = "\n".join(lines[1:]).strip()
            return {"from": from_req, "to": to_list, "cc": [], "subject": subj.strip(), "body": body}

    # Вариант 3: Первая строка — просто email получателя, со второй — текст
    to_list = _extract_emails(header_part)
    if to_list and all(EMAIL_ADDR_RE.match(x) for x in to_list):
        body = "\n".join(lines[1:]).strip()
        auto_subj = (body.split("\n", 1)[0][:72] if body else "")
        return {"from": from_req, "to": to_list, "cc": [], "subject": auto_subj, "body": body}

    return None


def sync_recent_resend_inbox(limit: int = 20) -> int:
    """Подтягивает последние письма из Resend Receiving API (на случай пропущенных до включения вебхука)."""
    resp = _fetch_resend_json(f"https://api.resend.com/emails/receiving?limit={min(max(limit, 1), 100)}")
    items = resp.get("data") if isinstance(resp, dict) and isinstance(resp.get("data"), list) else []
    delivered = 0
    for item in reversed(items):
        eid = str(item.get("id") or "").strip()
        if eid and not WyxMailMessage.objects.filter(direction=WyxMailMessage.DIRECTION_IN, resend_id=eid).exists():
            delivered += process_inbound_email_by_id(eid)
    return delivered


def _process_user_message_job(message_id: str, profile_id: str) -> None:
    msg = Message.objects.select_related("chat").filter(id=message_id).first()
    profile = Profile.objects.filter(id=profile_id).first()
    if not msg or not profile:
        return

    has_box = WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True).exists()
    if not has_box:
        _bot_send(
            profile,
            "🔒 Почта @wyx.su\n\nЛичные почтовые ящики @wyx.su сейчас работают в закрытом тестировании и скоро станут доступны.",
            reply_to=msg,
        )
        return

    raw_text = (msg.content or "").strip()
    lower = raw_text.lower()

    # 1. Команды управления
    if lower in ("/start", "/help", "?", "помощь", "меню") and not msg.reply_to_id:
        _bot_send(profile, _help_text(profile))
        return

    if (lower in ("/box", "/aliases", "/mail", "ящик") or lower.startswith("/box ")) and not msg.reply_to_id:
        boxes = list(WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True))
        in_cnt = WyxMailMessage.objects.filter(profile=profile, direction=WyxMailMessage.DIRECTION_IN).count()
        out_cnt = WyxMailMessage.objects.filter(profile=profile, direction=WyxMailMessage.DIRECTION_OUT).count()
        from_addr, disp_name, _ = _allowed_from_address(profile)
        lines = [
            "📬 Ваши ящики @wyx.su",
            "",
            f"Отправитель по умолчанию: {disp_name} <{from_addr}>",
            "Активные адреса:",
        ]
        for b in boxes:
            if b.is_catch_all:
                lines.append(f"• *@{b.domain} (все свободные адреса, кроме noreply@)")
            else:
                lines.append(f"• {b.address}" + (" — основной" if b.is_default_from else ""))
        lines.append("")
        lines.append(f"Получено писем: {in_cnt} · Отправлено: {out_cnt}")
        _bot_send(profile, "\n".join(lines), reply_to=msg)
        return

    if lower.startswith("/name ") and not msg.reply_to_id:
        new_name = raw_text[6:].strip()[:80]
        if not new_name:
            _bot_send(profile, "Укажите имя после команды: `/name Ваше Имя`", reply_to=msg)
            return
        WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN).update(display_name=new_name)
        from_addr, _, _ = _allowed_from_address(profile)
        _bot_send(profile, f"✅ Имя отправителя обновлено\nТеперь письма уходят от: {new_name} <{from_addr}>", reply_to=msg)
        return

    if lower in ("/sync", "/check") and not msg.reply_to_id:
        try:
            added = sync_recent_resend_inbox(25)
            _bot_send(
                profile,
                f"🔄 Проверка завершена\nНовых писем подтянуто: {added}" if added else "🔄 Новых писем нет\nВсе входящие уже в чате.",
                reply_to=msg,
            )
        except Exception as e:
            _bot_send(profile, f"❌ Ошибка синхронизации\n{e}", reply_to=msg)
        return

    attachment = _read_chat_attachment_bytes(msg)

    # 2. Ответ реплаем на письмо в чате
    if msg.reply_to_id:
        parent_mail = _find_mail_for_reply(profile, msg.reply_to_id)
        if not parent_mail:
            _bot_send(
                profile,
                "⚠️ Не нашёл письмо для ответа\nОтветьте реплаем на сообщение с письмом или отправьте новое: `кому@домен | Тема`",
                reply_to=msg,
            )
            return

        body_text = raw_text
        requested_from = None
        first_ln = body_text.split("\n", 1)[0].strip() if body_text else ""
        m_from = re.match(r"^(?:от|from)\s*:\s*(\S+)\s*$", first_ln, re.I)
        if m_from:
            requested_from = m_from.group(1)
            body_text = body_text.split("\n", 1)[1].strip() if "\n" in body_text else ""

        if not body_text and not attachment:
            _bot_send(profile, "⚠️ Пустой ответ\nНапишите текст ответа или прикрепите файл.", reply_to=msg)
            return

        preferred_from = requested_from or parent_mail.delivered_to
        from_addr, disp_name, mb = _allowed_from_address(profile, preferred_from)
        if not from_addr or not mb:
            _bot_send(profile, "❌ Нет активного адреса @wyx.su для отправки", reply_to=msg)
            return

        if parent_mail.direction == WyxMailMessage.DIRECTION_IN:
            to_list = [parent_mail.reply_to_address or parent_mail.from_address]
        else:
            to_list = list(parent_mail.to_addresses or [])
        to_list = [x for x in to_list if x and "@" in x]
        if not to_list:
            _bot_send(profile, "❌ У исходного письма не указан обратный адрес", reply_to=msg)
            return

        orig_subj = (parent_mail.subject or "").strip()
        subj = orig_subj if re.match(r"^re\s*:", orig_subj, re.I) else f"Re: {orig_subj or '(без темы)'}"

        rfc_headers: dict[str, str] = {}
        out_msg_id = f"<{uuid.uuid4()}@{MAIL_DOMAIN}>"
        rfc_headers["Message-ID"] = out_msg_id
        if parent_mail.rfc_message_id:
            rfc_headers["In-Reply-To"] = parent_mail.rfc_message_id
            refs = f"{parent_mail.references_hdr} {parent_mail.rfc_message_id}".strip()
            rfc_headers["References"] = refs

        from_formatted = f"{disp_name} <{from_addr}>" if disp_name else from_addr
        try:
            resend_id = _send_via_resend(
                from_formatted=from_formatted,
                reply_to=from_addr,
                to_list=to_list,
                cc_list=None,
                subject=subj,
                text_body=body_text or (f"Вложение: {attachment[0]}" if attachment else ""),
                headers=rfc_headers,
                attachment=attachment,
            )
        except Exception as e:
            _bot_send(profile, f"❌ Не удалось отправить ответ\n{e}", reply_to=msg)
            return

        confirm = _bot_send(
            profile,
            f"✅ Ответ отправлен\nКому: {', '.join(to_list)}\nОт: {from_formatted}\nТема: {subj}"
            + (f"\nФайл: {attachment[0]}" if attachment else ""),
            reply_to=msg,
        )
        WyxMailMessage.objects.create(
            profile=profile,
            mailbox=mb,
            direction=WyxMailMessage.DIRECTION_OUT,
            resend_id=resend_id,
            rfc_message_id=out_msg_id,
            in_reply_to=parent_mail.rfc_message_id,
            references_hdr=rfc_headers.get("References", ""),
            from_email=from_formatted,
            from_address=from_addr,
            reply_to_address=from_addr,
            delivered_to=from_addr,
            to_addresses=to_list,
            subject=subj,
            text_body=body_text,
            chat_message=confirm,
            chat_messages=[str(msg.id), str(confirm.id)],
        )
        return

    # 3. Новое письмо без реплая
    draft = _parse_new_email_draft(raw_text)
    if not draft:
        _bot_send(
            profile,
            "✍️ Как отправить письмо\n\n"
            "• Чтобы ответить — смахните «Ответить» на нужное письмо.\n"
            "• Чтобы написать новое:\n"
            "`кому@домен.рф | Тема письма`\n"
            "`Текст письма…`\n\n"
            "Или отправьте `/help` для всех команд.",
            reply_to=msg,
        )
        return

    if not draft["body"] and not attachment:
        _bot_send(
            profile,
            "⚠️ Добавьте текст письма со второй строки (или прикрепите файл):\n"
            f"`{draft['to'][0]} | {draft['subject'] or 'Тема'}`\n`Текст письма…`",
            reply_to=msg,
        )
        return

    from_addr, disp_name, mb = _allowed_from_address(profile, draft.get("from"))
    if not from_addr or not mb:
        _bot_send(profile, "❌ Нет активного адреса @wyx.su для отправки", reply_to=msg)
        return

    subj = draft["subject"] or (attachment[0] if attachment else f"Сообщение от {disp_name}")
    out_msg_id = f"<{uuid.uuid4()}@{MAIL_DOMAIN}>"
    from_formatted = f"{disp_name} <{from_addr}>" if disp_name else from_addr
    try:
        resend_id = _send_via_resend(
            from_formatted=from_formatted,
            reply_to=from_addr,
            to_list=draft["to"],
            cc_list=draft["cc"] or None,
            subject=subj,
            text_body=draft["body"] or (f"Вложение: {attachment[0]}" if attachment else ""),
            headers={"Message-ID": out_msg_id},
            attachment=attachment,
        )
    except Exception as e:
        _bot_send(profile, f"❌ Не удалось отправить письмо\n{e}", reply_to=msg)
        return

    confirm = _bot_send(
        profile,
        f"✅ Письмо отправлено\nКому: {', '.join(draft['to'])}"
        + (f"\nКопия: {', '.join(draft['cc'])}" if draft["cc"] else "")
        + f"\nОт: {from_formatted}\nТема: {subj}"
        + (f"\nФайл: {attachment[0]}" if attachment else ""),
        reply_to=msg,
    )
    WyxMailMessage.objects.create(
        profile=profile,
        mailbox=mb,
        direction=WyxMailMessage.DIRECTION_OUT,
        resend_id=resend_id,
        rfc_message_id=out_msg_id,
        from_email=from_formatted,
        from_address=from_addr,
        reply_to_address=from_addr,
        delivered_to=from_addr,
        to_addresses=draft["to"],
        cc_addresses=draft["cc"],
        subject=subj,
        text_body=draft["body"],
        chat_message=confirm,
        chat_messages=[str(msg.id), str(confirm.id)],
    )


def maybe_handle_mail_bot_chat_message(message: Message, sender_profile: Profile) -> bool:
    """Вызывается из MessageViewSet.perform_create: если человек написал в личку боту «Почта WYX»."""
    if not message or not sender_profile or sender_profile.is_bot:
        return False
    chat = message.chat
    if not chat or chat.kind != "direct" or chat.is_group:
        return False
    bot_user = User.objects.filter(username=BOT_LOGIN).only("id").first()
    if not bot_user:
        return False
    if not ChatParticipant.objects.filter(chat=chat, user__user_id=bot_user.id, user__is_bot=True).exists():
        return False
    spawn(_process_user_message_job, str(message.id), str(sender_profile.id))
    return True


def handle_mail_press(msg: Message, profile: Profile, data: str, request=None) -> dict:
    """Обработка кнопок «📄 HTML-оригинал» и «📜 Весь текст» под сообщением бота «Почта WYX»."""
    parts = (data or "").split(":")
    if len(parts) != 3 or parts[0] != "wm" or parts[1] not in ("html", "txt"):
        return {"error": "Такой кнопки нет"}
    kind, mail_id = parts[1], parts[2]
    mail_row = WyxMailMessage.objects.filter(id=mail_id, profile=profile).first() if len(mail_id) == 36 else None
    if not mail_row:
        return {"error": "Письмо не найдено"}

    slug = re.sub(r"[^a-zA-Zа-яА-ЯёЁ0-9._-]+", "_", (mail_row.subject or "email").strip())[:50].strip("_") or "email"
    if kind == "html":
        if not mail_row.html_body:
            return {"ok": True, "toast": "У этого письма нет HTML-версии", "toast_kind": "error"}
        raw = mail_row.html_body
        if "<meta charset" not in raw.lower():
            raw = f"<!doctype html><html><head><meta charset=\"utf-8\"><title>{html_mod.escape(mail_row.subject or 'Письмо')}</title></head><body>{raw}</body></html>"
        stored = _store_bytes_as_chat_file(raw.encode("utf-8"), f"{slug}.html", "text/html; charset=utf-8")
        label = "HTML-оригинал отправлен файлом"
    else:
        raw = (mail_row.text_body or "").encode("utf-8")
        stored = _store_bytes_as_chat_file(raw, f"{slug}.txt", "text/plain; charset=utf-8")
        label = "Полный текст отправлен файлом"

    sent = _bot_send(
        profile,
        None,
        entities=[],
        reply_to=msg,
        file_url=stored["file_url"],
        file_name=stored["file_name"],
        file_size=stored["file_size"],
    )
    ids = list(mail_row.chat_messages or [])
    ids.append(str(sent.id))
    mail_row.chat_messages = ids
    mail_row.save(update_fields=["chat_messages"])
    return {"ok": True, "toast": label, "toast_kind": "success"}


# ---------------------------------------------------------------------------
# Подписанный вебхук Resend Inbound (Svix HMAC-SHA256)
# ---------------------------------------------------------------------------

def verify_svix_signature(raw_body: bytes, meta: dict, secret: str) -> bool:
    msg_id = (meta.get("HTTP_SVIX_ID") or meta.get("HTTP_WEBHOOK_ID") or "").strip()
    msg_ts = (meta.get("HTTP_SVIX_TIMESTAMP") or meta.get("HTTP_WEBHOOK_TIMESTAMP") or "").strip()
    msg_sig = (meta.get("HTTP_SVIX_SIGNATURE") or meta.get("HTTP_WEBHOOK_SIGNATURE") or "").strip()
    if not msg_id or not msg_ts or not msg_sig or not secret:
        return False
    try:
        ts_int = int(msg_ts)
    except ValueError:
        return False
    if abs(time.time() - ts_int) > SVIX_TOLERANCE_SEC:
        return False
    raw_key = secret[len("whsec_"):] if secret.startswith("whsec_") else secret
    try:
        key = base64.b64decode(raw_key)
    except Exception:
        return False
    signed = f"{msg_id}.{msg_ts}.".encode("utf-8") + raw_body
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode("ascii")
    for part in msg_sig.split():
        if "," in part:
            ver, cand = part.split(",", 1)
            if ver == "v1" and hmac.compare_digest(expected, cand):
                return True
    return False


class ResendInboundWebhookView(APIView):
    """POST /api/mail/webhook/ — вебхук входящих писем от Resend (email.received)."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        raw_body = request.body or b""
        secret = os.environ.get("RESEND_WEBHOOK_SECRET", "").strip()
        if not secret:
            log.error("wyx_mail webhook: RESEND_WEBHOOK_SECRET не настроен")
            return Response({"error": "Webhook secret not configured"}, status=503)

        if not verify_svix_signature(raw_body, request.META, secret):
            log.warning("wyx_mail webhook: неверная подпись Svix")
            return Response({"error": "Invalid signature"}, status=401)

        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception:
            return Response({"error": "Invalid JSON"}, status=400)

        event_type = str(payload.get("type") or "")
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        if event_type == "email.received":
            email_id = str(data.get("email_id") or "").strip()
            if email_id:
                spawn(process_inbound_email_by_id, email_id)
                return Response({"ok": True, "queued": email_id})

        return Response({"ok": True, "ignored": event_type})
