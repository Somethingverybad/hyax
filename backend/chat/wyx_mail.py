"""Почтовый модуль @wyx.su в WYX.

Как устроено:
• Входящие письма принимает Resend Inbound на домене wyx.su (MX → inbound-smtp.eu-west-1.amazonaws.com)
  и шлёт подписанный Svix-вебхук POST /api/mail/webhook/ (событие email.received).
• Сервер проверяет подпись RESEND_WEBHOOK_SECRET, забирает тело письма и вложения через
  Resend Receiving API, находит владельца ящика WyxMailbox (точный адрес или catch-all '*',
  кроме служебных noreply@ / bounces@), сохраняет WyxMailMessage и мгновенно уведомляет
  клиента по личному WebSocket (тип wyx_mail) и FCM/APNs пушем.
• Пользователи с WYX Premium (либо с флагом Profile.wyx_mail_granted из Django-админки)
  могут создать себе личный ящик @wyx.su (со своим никнеймом или другим свободным именем;
  при последующей смене ника в WYX адрес ящика не меняется).
• Почтовый модуль работает через собственные REST-эндпоинты /api/mail/* (список
  корреспондентов, фильтры Все / Непрочитанные / Коды / Отправленные / Архив, лента
  переписки с безопасным встроенным просмотром HTML, отправка и ответы с файлами).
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
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.contrib.auth.models import User
from django.db import IntegrityError, models, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import permissions
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .bgthread import spawn
from .fcm import notify_profiles
from .models import Chat, ChatParticipant, Message, Profile, WyxMailbox, WyxMailMessage
from .s3 import _cfg as s3_cfg, _client as s3_client, presigned_get_cached, s3_enabled, upload_file as s3_upload
from .serializers import is_admin_profile, is_premium_profile

log = logging.getLogger(__name__)

MAIL_DOMAIN = "wyx.su"
BOT_LOGIN = "wyx_mail_bot"
BOT_USERNAME = "Почта WYX"
BOT_BIO = "Личная почта @wyx.su в WYX."

RESERVED_LOCALS = frozenset({"noreply", "no-reply", "bounces", "mailer-daemon"})
PROTECTED_LOCALS = frozenset({
    # Руководство и управление
    "admin", "admins", "administrator", "administrators", "director", "directors",
    "ceo", "cto", "cfo", "coo", "cmo", "ciso", "founder", "founders", "cofounder",
    "owner", "owners", "boss", "president", "vp", "head", "chief", "lead",
    "manager", "management", "executive", "board", "office", "hq",
    "partner", "partners", "partnership", "investor", "investors",
    # Бренд и команда
    "wyx", "hyax", "whoyax", "eviltree", "official", "team", "staff", "crew",
    "moderator", "moderators", "mod", "mods", "community",
    # Поддержка, контакты, PR и отделы
    "support", "help", "helpdesk", "care", "service", "customer", "customers",
    "contact", "contacts", "hello", "hi", "welcome", "info", "feedback", "ideas",
    "press", "pr", "media", "marketing", "ads", "advertising", "promo",
    "sales", "business", "b2b", "hr", "jobs", "career", "careers", "work", "talent",
    "dev", "devs", "developer", "developers", "engineering", "product", "design", "qa",
    # Финансы, право и безопасность
    "billing", "pay", "payment", "payments", "finance", "accounting",
    "invoice", "invoices", "refund", "refunds", "shop", "store", "premium", "vip",
    "legal", "law", "privacy", "terms", "policy", "compliance", "gdpr", "dmca", "copyright",
    "abuse", "security", "sec", "cert", "trust", "safety", "report", "reports", "fraud",
    # Почта и инфраструктура
    "postmaster", "hostmaster", "webmaster", "root", "sysadmin", "ops", "devops", "sre",
    "system", "bot", "bots", "mail", "email", "inbox", "smtp", "imap", "pop", "pop3", "mx", "dns",
    "api", "app", "apps", "web", "www", "cdn", "static", "assets", "media-bot",
    "auth", "login", "signin", "signup", "sso", "oauth", "verify", "verification",
    "code", "codes", "otp", "notify", "notification", "notifications", "alert", "alerts",
    "news", "newsletter", "updates", "update", "release", "releases", "status",
})
LOCAL_PART_RE = re.compile(r"^[a-z0-9][a-z0-9._+-]{0,62}$")
USER_LOCAL_PART_RE = re.compile(r"^[a-z0-9](?:[a-z0-9._+-]{0,30}[a-z0-9])?$")
EMAIL_ADDR_RE = re.compile(r"^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]{2,}$")
VALID_MAIL_MODES = ("settings", "dock", "chats", "both")
MAX_BODY_CHARS = 3600
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
MAX_ATTACHMENTS_COUNT = 10
SVIX_TOLERANCE_SEC = 300


def _u16(s: str) -> int:
    return len(s.encode("utf-16-le")) // 2


def is_mail_eligible(profile: Profile | None) -> bool:
    if not profile or profile.is_bot:
        return False
    if is_premium_profile(profile) or is_admin_profile(profile) or getattr(profile, "wyx_mail_granted", False):
        return True
    return WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True).exists()


def _is_protected_local_owner(profile: Profile | None) -> bool:
    if not profile or profile.is_bot:
        return False
    return (profile.username or "").strip().lower() == "eviltree"


def max_mailboxes_for(profile: Profile | None) -> int:
    """Максимальное число точных ящиков @wyx.su на профиль.
    Сейчас создание нескольких ящиков включено только для @EvilTree
    (либо если в будущем админ вручную поднимет wyx_mail_max_boxes > 1)."""
    if not profile or profile.is_bot:
        return 0
    if (profile.username or "").strip().lower() == "eviltree":
        return 100
    return max(1, int(getattr(profile, "wyx_mail_max_boxes", 1) or 1))


def can_multi_mailbox(profile: Profile | None) -> bool:
    return max_mailboxes_for(profile) > 1


def suggest_local_from_username(username: str) -> str:
    cleaned = re.sub(r"[^a-z0-9._+-]+", "", (username or "").strip().lower())
    cleaned = re.sub(r"\.{2,}", ".", cleaned).strip("._+-")
    return cleaned[:32]


def validate_requested_local_part(raw_local: str, profile: Profile | None = None) -> tuple[bool, str, str]:
    """Проверяет желаемое имя ящика @wyx.su.
    Возвращает (доступен_ли, нормализованный_local_part, причина_или_пусто)."""
    val = (raw_local or "").strip().lower()
    if "@" in val:
        local, dom = val.split("@", 1)
        if dom and dom != MAIL_DOMAIN:
            return False, local, f"Допустим только домен @{MAIL_DOMAIN}"
        val = local
    val = val.strip()
    if len(val) < 2:
        return False, val, "Минимум 2 символа (латиница, цифры, точка, дефис или _)"
    if len(val) > 32:
        return False, val, "Максимум 32 символа до @wyx.su"
    if ".." in val or not USER_LOCAL_PART_RE.match(val):
        return False, val, "Используйте латинские буквы a–z, цифры и символы . _ -"
    if val in RESERVED_LOCALS:
        return False, val, "Этот служебный адрес зарезервирован"
    if val in PROTECTED_LOCALS and not _is_protected_local_owner(profile):
        return False, val, "Этот системный адрес зарезервирован"

    existing = WyxMailbox.objects.filter(local_part=val, domain=MAIL_DOMAIN).first()
    if existing:
        if profile and existing.profile_id == profile.id:
            return True, val, "already_yours"
        return False, val, "Этот адрес уже занят"
    return True, val, ""


# ---------------------------------------------------------------------------
# Совместимость со старыми импортами системного бота
# ---------------------------------------------------------------------------

_avatar_attempted = False


def _write_envelope_png(path: str, size: int = 256) -> None:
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
        rows.append(0)
        t = y / (size - 1)
        bg_r = int(20 + 18 * (1 - t))
        bg_g = int(56 + 38 * (1 - t))
        bg_b = int(44 + 26 * (1 - t))
        for x in range(size):
            r, g, b = bg_r, bg_g, bg_b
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


def _help_text(profile: Profile) -> str:
    boxes = list(WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True))
    exact = [b.address for b in boxes if not b.is_catch_all]
    addr_summary = ", ".join(exact) if exact else f"*@{MAIL_DOMAIN}"
    return f"📬 Почта WYX\n\nВаши адреса: {addr_summary}\nОткройте модуль «Почта» в WYX для чтения и отправки писем."


def maybe_handle_mail_bot_chat_message(message: Message, sender_profile: Profile) -> bool:
    """Если у пользователя остался старый чат с ботом — подсказываем про новый модуль Почты."""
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
    spawn(
        _bot_send,
        sender_profile,
        "📬 Почта @wyx.su переехала в отдельный модуль!\nОткройте раздел «Почта» в Настройках или в нижнем меню WYX.",
    )
    return True


def handle_mail_press(msg: Message, profile: Profile, data: str, request=None) -> dict:
    return {"ok": True, "toast": "Откройте письмо в модуле «Почта»", "toast_kind": "info"}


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


def _parse_addr_full(raw: str) -> tuple[str, str, str]:
    """Возвращает (красивая строка 'Имя <a@b.c>', чистое 'Имя', чистый email 'a@b.c')."""
    decoded = _decode_mime_words((raw or "").strip())
    name, addr = email.utils.parseaddr(decoded)
    addr = (addr or "").strip().lower()
    name = " ".join((name or "").split()).strip('"')
    if not addr and EMAIL_ADDR_RE.match(decoded.lower()):
        addr = decoded.lower()
    if name and addr and name.lower() != addr:
        return f"{name} <{addr}>", name, addr
    return addr or decoded, "", addr


def _format_addr(raw: str) -> tuple[str, str]:
    pretty, _, addr = _parse_addr_full(raw)
    return pretty, addr


def _extract_emails(values) -> list[str]:
    if not values:
        return []
    if isinstance(values, str):
        values = [values]
    out: list[str] = []
    for _, addr in email.utils.getaddresses([_decode_mime_words(str(v)) for v in values if v]):
        clean = (addr or "").strip().lower()
        if clean and EMAIL_ADDR_RE.match(clean) and clean not in out:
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
# Файлы, подпись S3-ссылок и сериализация писем + WebSocket-события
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
        "content_type": ctype,
    }


def _sign_attachment_url(raw_url: str) -> str:
    url = (raw_url or "").strip()
    if url.startswith("s3://"):
        try:
            return presigned_get_cached(url[len("s3://"):])
        except Exception:
            log.exception("wyx_mail: не удалось подписать S3-ссылку %s", url)
    return url


def _unread_mail_count(profile: Profile) -> int:
    return WyxMailMessage.objects.filter(
        profile=profile,
        direction=WyxMailMessage.DIRECTION_IN,
        is_read=False,
        is_archived=False,
    ).count()


def _broadcast_mail_ws(profile_id: uuid.UUID | str, payload: dict) -> None:
    try:
        layer = get_channel_layer()
        if not layer:
            return
        async_to_sync(layer.group_send)(
            f"user_{profile_id}",
            {
                "type": "notification",
                "data": payload,
            },
        )
    except Exception:
        log.exception("wyx_mail: не удалось отправить WS-событие пользователю %s", profile_id)


def serialize_mail_message(row: WyxMailMessage, *, include_html: bool = True) -> dict:
    atts_out = []
    for item in (row.attachments_meta if isinstance(row.attachments_meta, list) else []):
        if not isinstance(item, dict):
            continue
        raw_u = str(item.get("url") or item.get("file_url") or "")
        name = str(item.get("name") or item.get("file_name") or "attachment")
        ctype = str(item.get("content_type") or mimetypes.guess_type(name)[0] or "application/octet-stream")
        atts_out.append({
            "name": name,
            "size": int(item.get("size") or item.get("file_size") or 0),
            "url": _sign_attachment_url(raw_u),
            "content_type": ctype,
            "width": item.get("width") or item.get("file_width"),
            "height": item.get("height") or item.get("file_height"),
        })
    return {
        "id": str(row.id),
        "direction": row.direction,
        "correspondent": row.correspondent,
        "correspondent_name": row.correspondent_name,
        "from_email": row.from_email,
        "from_address": row.from_address,
        "reply_to_address": row.reply_to_address,
        "delivered_to": row.delivered_to,
        "to_addresses": row.to_addresses if isinstance(row.to_addresses, list) else [],
        "cc_addresses": row.cc_addresses if isinstance(row.cc_addresses, list) else [],
        "subject": row.subject or "",
        "text_body": row.text_body or "",
        "has_html": bool(row.html_body),
        "html_body": (row.html_body or "") if include_html else "",
        "otp_code": row.otp_code or "",
        "is_read": bool(row.is_read),
        "is_archived": bool(row.is_archived),
        "attachments": atts_out,
        "auth_results": row.auth_results if isinstance(row.auth_results, dict) else {},
        "created_at": row.created_at.isoformat() if row.created_at else timezone.now().isoformat(),
    }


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
    """Забирает входящее письмо из Resend по email_id, сохраняет в почтовый модуль
    и шлёт живое уведомление по WebSocket + пуш."""
    email_id = (email_id or "").strip()
    if not email_id:
        return 0

    detail = _fetch_resend_json(f"https://api.resend.com/emails/receiving/{email_id}")
    if not detail or not isinstance(detail, dict):
        return 0

    hdrs = detail.get("headers") if isinstance(detail.get("headers"), dict) else {}
    raw_from = hdrs.get("from") or detail.get("from") or ""
    pretty_from, sender_name, bare_from = _parse_addr_full(str(raw_from))

    reply_candidates = _extract_emails(detail.get("reply_to")) or _extract_emails(hdrs.get("reply-to"))
    reply_to_addr = reply_candidates[0] if reply_candidates else bare_from

    to_list = _extract_emails(detail.get("to")) or _extract_emails(hdrs.get("to"))
    cc_list = _extract_emails(detail.get("cc")) or _extract_emails(hdrs.get("cc"))
    bcc_list = _extract_emails(detail.get("bcc"))
    received_for = _extract_emails(detail.get("received_for"))

    all_envelope_targets: list[str] = []
    for pool in (received_for, to_list, cc_list, bcc_list):
        for a in pool:
            if a not in all_envelope_targets:
                all_envelope_targets.append(a)

    targets = resolve_recipients_for_addresses(all_envelope_targets)
    if not targets:
        log.info("wyx_mail: письмо %s (%s) — нет привязанных ящиков", email_id, all_envelope_targets)
        return 0

    subject = _decode_mime_words(str(detail.get("subject") or hdrs.get("subject") or "")).strip()
    rfc_mid = str(detail.get("message_id") or hdrs.get("message-id") or "").strip()
    in_reply_to = str(hdrs.get("in-reply-to") or "").strip()
    references_hdr = str(hdrs.get("references") or "").strip()

    raw_text = str(detail.get("text") or "")
    raw_html = str(detail.get("html") or "")
    plain_from_text = clean_plain_text(raw_text)
    plain_from_html = html_to_readable_text(raw_html) if raw_html else ""
    if plain_from_html and (not plain_from_text or (len(plain_from_html) > len(plain_from_text) * 2 and len(plain_from_text) < 120)):
        display_body = plain_from_html
    else:
        display_body = plain_from_text or plain_from_html or "(пустое письмо)"

    otp = extract_otp_code(subject, display_body) or ""
    auth_info = detail.get("authentication") if isinstance(detail.get("authentication"), dict) else {}
    att_list = detail.get("attachments") if isinstance(detail.get("attachments"), list) else []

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
            if disp == "inline" and 0 < size_hint < 350 and ctype.startswith("image/"):
                continue
            if not dl_url or size_hint > MAX_ATTACHMENT_BYTES:
                continue
            try:
                r = httpx.get(dl_url, timeout=30, follow_redirects=True)
                if r.status_code == 200 and 0 < len(r.content) <= MAX_ATTACHMENT_BYTES:
                    stored = _store_bytes_as_chat_file(r.content, fname, ctype)
                    stored_attachments.append(stored)
            except Exception:
                log.exception("wyx_mail: не удалось скачать вложение %s письма %s", fname, email_id)

    peer_addr = (bare_from or reply_to_addr or "unknown@unknown").strip().lower()[:254]
    peer_name = (sender_name or "")[:160]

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
                correspondent=peer_addr,
                correspondent_name=peer_name,
                otp_code=otp[:32],
                is_read=False,
                is_archived=False,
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
                    {
                        "name": a["file_name"],
                        "size": a["file_size"],
                        "url": a["file_url"],
                        "content_type": a.get("content_type", ""),
                        "width": a.get("file_width"),
                        "height": a.get("file_height"),
                    }
                    for a in stored_attachments
                ],
                auth_results=auth_info,
            )
        except IntegrityError:
            continue

        # Новое входящее письмо возвращает переписку из архива во входящие.
        WyxMailMessage.objects.filter(profile=profile, correspondent=peer_addr, is_archived=True).update(is_archived=False)

        unread_total = _unread_mail_count(profile)
        _broadcast_mail_ws(
            profile.id,
            {
                "type": "wyx_mail",
                "action": "received",
                "unread_count": unread_total,
                "correspondent": mail_row.correspondent,
                "correspondent_name": mail_row.correspondent_name,
                "subject": mail_row.subject or "(без темы)",
                "otp_code": mail_row.otp_code,
                "delivered_to": mail_row.delivered_to,
                "message": serialize_mail_message(mail_row, include_html=False),
            },
        )

        try:
            sender_title = f"✉️ {mail_row.correspondent_name or mail_row.correspondent}"[:80]
            if mail_row.otp_code:
                push_body = f"🔑 Код: {mail_row.otp_code} · {mail_row.subject or 'Письмо'}"
            else:
                push_body = mail_row.subject or (mail_row.text_body or "")[:140] or "Новое письмо"
            notify_profiles(
                Profile.objects.filter(id=profile.id),
                title=sender_title,
                body=push_body[:160],
                extra={
                    "kind": "wyx_mail",
                    "peer": mail_row.correspondent,
                    "mail_id": str(mail_row.id),
                },
                hide_body_for=() if getattr(profile, "push_preview", True) else (profile.id,),
            )
        except Exception:
            log.exception("wyx_mail: не удалось отправить FCM-пуш для письма %s", mail_row.id)

        delivered_count += 1
        log.info("wyx_mail: доставлено письмо %s (%s -> %s) профилю %s", email_id, bare_from, primary_to, profile.username)

    return delivered_count


def sync_recent_resend_inbox(limit: int = 20) -> int:
    """Подтягивает последние письма из Resend Receiving API (на случай пропущенных вебхуков)."""
    resp = _fetch_resend_json(f"https://api.resend.com/emails/receiving?limit={min(max(limit, 1), 100)}")
    items = resp.get("data") if isinstance(resp, dict) and isinstance(resp.get("data"), list) else []
    delivered = 0
    for item in reversed(items):
        eid = str(item.get("id") or "").strip()
        if eid and not WyxMailMessage.objects.filter(direction=WyxMailMessage.DIRECTION_IN, resend_id=eid).exists():
            delivered += process_inbound_email_by_id(eid)
    return delivered


# ---------------------------------------------------------------------------
# Отправка писем через Resend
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
    fallback_local = suggest_local_from_username(profile.username) or "mail"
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
    attachments: list[tuple[str, bytes]] | None = None,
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
    if attachments:
        payload["attachments"] = [
            {
                "filename": fname,
                "content": base64.b64encode(raw_bytes).decode("ascii"),
            }
            for fname, raw_bytes in attachments
        ]
    r = httpx.post("https://api.resend.com/emails", headers=api_headers, json=payload, timeout=30)
    if r.status_code >= 300:
        log.error("wyx_mail: ошибка отправки Resend %s: %s", r.status_code, r.text[:400])
        raise RuntimeError(f"Почтовый сервер отклонил отправку ({r.status_code})")
    return str(r.json().get("id") or "")


# ---------------------------------------------------------------------------
# REST API почтового модуля WYX (/api/mail/*)
# ---------------------------------------------------------------------------

def _get_profile(request) -> Profile | None:
    u = getattr(request, "user", None)
    if not u or not u.is_authenticated:
        return None
    return getattr(u, "profile", None)


class WyxMailCheckAddressView(APIView):
    """GET /api/mail/check-address/?local=... — проверка доступности имени ящика @wyx.su."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        profile = _get_profile(request)
        if not profile or not is_mail_eligible(profile):
            return Response({"error": "Почта @wyx.su доступна с подпиской WYX Premium"}, status=403)
        raw = request.query_params.get("local") or ""
        ok, local, reason = validate_requested_local_part(raw, profile)
        return Response({
            "available": ok,
            "local_part": local,
            "address": f"{local}@{MAIL_DOMAIN}" if local else "",
            "reason": "" if reason == "already_yours" else reason,
            "already_yours": reason == "already_yours",
        })


class WyxMailSetupView(APIView):
    """POST /api/mail/setup/ — создание личного ящика @wyx.su и сохранение настроек онбординга."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        profile = _get_profile(request)
        if not profile or not is_mail_eligible(profile):
            return Response({"error": "Почта @wyx.su доступна с подпиской WYX Premium"}, status=403)

        data = request.data if isinstance(request.data, dict) else {}
        req_local = str(data.get("local_part") or "").strip()
        req_mode = str(data.get("mode") or "").strip()
        req_disp = str(data.get("display_name") or profile.username).strip()[:120]

        existing_exact = WyxMailbox.objects.filter(
            profile=profile, domain=MAIL_DOMAIN, is_catch_all=False, is_active=True
        ).first()

        if existing_exact:
            if req_local:
                norm_req = req_local.lower().split("@", 1)[0].strip()
                if norm_req and norm_req != existing_exact.local_part:
                    return Response({"error": "У вас уже создан почтовый ящик @wyx.su"}, status=400)
            if "display_name" in data and req_disp:
                WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN).update(display_name=req_disp)
                existing_exact.refresh_from_db()
            upd_fields = []
            if not profile.wyx_mail_onboarded:
                profile.wyx_mail_onboarded = True
                upd_fields.append("wyx_mail_onboarded")
            if req_mode in VALID_MAIL_MODES and profile.wyx_mail_mode != req_mode:
                profile.wyx_mail_mode = req_mode
                upd_fields.append("wyx_mail_mode")
            if upd_fields:
                profile.save(update_fields=upd_fields)
            return Response({
                "ok": True,
                "created": False,
                "address": existing_exact.address,
                "display_name": existing_exact.display_name or profile.username,
                "mode": profile.wyx_mail_mode,
                "onboarded": True,
            })

        target_local = req_local or suggest_local_from_username(profile.username)
        ok, clean_local, reason = validate_requested_local_part(target_local, profile)
        if not ok:
            return Response({"error": reason or "Недопустимый адрес ящика"}, status=400)

        with transaction.atomic():
            if WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_catch_all=False, is_active=True).exists():
                return Response({"error": "У вас уже создан почтовый ящик @wyx.su"}, status=400)
            try:
                mb = WyxMailbox.objects.create(
                    profile=profile,
                    local_part=clean_local,
                    domain=MAIL_DOMAIN,
                    display_name=req_disp or profile.username,
                    is_catch_all=False,
                    is_default_from=True,
                    is_active=True,
                )
            except IntegrityError:
                return Response({"error": "Этот адрес уже занят"}, status=400)

            profile.wyx_mail_onboarded = True
            upd = ["wyx_mail_onboarded"]
            if req_mode in VALID_MAIL_MODES:
                profile.wyx_mail_mode = req_mode
                upd.append("wyx_mail_mode")
            profile.save(update_fields=upd)

        return Response({
            "ok": True,
            "created": True,
            "address": mb.address,
            "display_name": mb.display_name or profile.username,
            "mode": profile.wyx_mail_mode,
            "onboarded": True,
        }, status=201)


class WyxMailOverviewView(APIView):
    """GET /api/mail/overview/ — список корреспондентов, фильтры, счётчики и ящики пользователя."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        profile = _get_profile(request)
        if not profile:
            return Response({"error": "Требуется вход"}, status=401)

        eligible = is_mail_eligible(profile)
        boxes = list(WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True))
        exact_boxes = [b for b in boxes if not b.is_catch_all]
        max_boxes = max_mailboxes_for(profile)
        multi_enabled = max_boxes > 1
        can_create_more = eligible and len(exact_boxes) < max_boxes
        has_mailbox = len(boxes) > 0
        from_addr, disp_name, default_mb = _allowed_from_address(profile)
        suggested = suggest_local_from_username(profile.username)
        sug_ok, sug_clean, _ = validate_requested_local_part(suggested, profile) if suggested else (False, "", "")

        if not has_mailbox:
            return Response({
                "eligible": eligible,
                "has_mailbox": False,
                "onboarded": bool(profile.wyx_mail_onboarded),
                "mode": profile.wyx_mail_mode or "settings",
                "can_multi_mailbox": multi_enabled,
                "can_create_mailbox": can_create_more,
                "max_mailboxes": max_boxes,
                "suggested_local": sug_clean if sug_ok else suggested,
                "suggested_available": sug_ok,
                "default_from": "",
                "display_name": profile.username,
                "has_catch_all": False,
                "unread_count": 0,
                "view_unread_count": 0,
                "codes_count": 0,
                "archived_count": 0,
                "mailboxes": [],
                "aliases": [],
                "contacts": [],
            })

        flt = (request.query_params.get("filter") or "all").strip().lower()
        alias_flt = (request.query_params.get("alias") or "").strip().lower()
        q = (request.query_params.get("q") or "").strip().lower()

        rows = list(
            WyxMailMessage.objects.filter(profile=profile)
            .only(
                "id", "direction", "correspondent", "correspondent_name",
                "from_email", "from_address", "delivered_to", "to_addresses",
                "subject", "text_body", "otp_code", "attachments_meta",
                "is_read", "is_archived", "created_at",
            )
            .order_by("-created_at")[:2500]
        )

        # Собираем все известные свои адреса @wyx.su и их счётчики.
        alias_unread: dict[str, int] = {}
        alias_total: dict[str, int] = {}
        known_aliases: list[str] = []
        for b in exact_boxes:
            a = b.address.lower()
            if a not in known_aliases:
                known_aliases.append(a)
                alias_unread[a] = 0
                alias_total[a] = 0

        unread_total = 0
        view_unread_total = 0
        codes_peers: set[str] = set()
        archived_peers: set[str] = set()
        active_peers: set[str] = set()

        for r in rows:
            peer = (r.correspondent or r.from_address or (r.to_addresses[0] if r.to_addresses else "") or "").strip().lower()
            if not peer:
                continue
            my_addr = (r.delivered_to if r.direction == "in" else r.from_address).strip().lower()
            if my_addr.endswith(f"@{MAIL_DOMAIN}") and my_addr not in known_aliases:
                known_aliases.append(my_addr)
                alias_unread.setdefault(my_addr, 0)
                alias_total.setdefault(my_addr, 0)

            if not r.is_archived and my_addr in alias_total:
                alias_total[my_addr] += 1

            if not r.is_archived and r.direction == "in" and not r.is_read:
                unread_total += 1
                if my_addr in alias_unread:
                    alias_unread[my_addr] += 1

            if alias_flt and my_addr != alias_flt:
                continue

            if r.is_archived:
                if peer not in active_peers:
                    archived_peers.add(peer)
            else:
                active_peers.add(peer)
                archived_peers.discard(peer)
                if r.direction == "in" and not r.is_read:
                    view_unread_total += 1
                if r.otp_code:
                    codes_peers.add(peer)

        # Группируем письма по корреспонденту с учётом фильтра alias и поискового запроса q.
        grouped: dict[str, dict] = {}
        for r in rows:
            peer = (r.correspondent or r.from_address or (r.to_addresses[0] if r.to_addresses else "") or "").strip().lower()
            if not peer:
                continue
            my_addr = (r.delivered_to if r.direction == "in" else r.from_address).strip().lower()
            if alias_flt and my_addr != alias_flt:
                continue
            if q:
                hay = f"{peer}\n{r.correspondent_name}\n{r.subject}\n{r.otp_code}\n{my_addr}\n{(r.text_body or '')[:800]}".lower()
                if q not in hay:
                    continue

            if flt == "archived":
                if not r.is_archived:
                    continue
            else:
                if r.is_archived:
                    continue
                if flt == "codes" and not r.otp_code:
                    continue
                if flt == "sent" and r.direction != "out":
                    continue

            g = grouped.get(peer)
            if g is None:
                snippet_clean = " ".join((r.text_body or "").split())[:140]
                g = {
                    "peer": peer,
                    "name": r.correspondent_name or "",
                    "last_subject": r.subject or "(без темы)",
                    "snippet": snippet_clean,
                    "last_direction": r.direction,
                    "last_at": r.created_at.isoformat() if r.created_at else "",
                    "delivered_to": my_addr,
                    "unread_count": 0,
                    "total_count": 0,
                    "latest_otp": r.otp_code or "",
                    "has_attachments": bool(r.attachments_meta),
                    "is_archived": bool(r.is_archived),
                }
                grouped[peer] = g

            g["total_count"] += 1
            if not g["name"] and r.correspondent_name:
                g["name"] = r.correspondent_name
            if not g["latest_otp"] and r.otp_code:
                g["latest_otp"] = r.otp_code
            if r.attachments_meta:
                g["has_attachments"] = True
            if r.direction == "in" and not r.is_read and not r.is_archived:
                g["unread_count"] += 1

        contacts = list(grouped.values())
        if flt == "unread":
            contacts = [c for c in contacts if c["unread_count"] > 0]

        return Response({
            "eligible": eligible,
            "has_mailbox": True,
            "onboarded": bool(profile.wyx_mail_onboarded),
            "mode": profile.wyx_mail_mode or "settings",
            "can_multi_mailbox": multi_enabled,
            "can_create_mailbox": can_create_more,
            "max_mailboxes": max_boxes,
            "suggested_local": sug_clean if sug_ok else suggested,
            "suggested_available": sug_ok,
            "default_from": from_addr or "",
            "display_name": disp_name or profile.username,
            "has_catch_all": any(b.is_catch_all for b in boxes),
            "unread_count": unread_total,
            "view_unread_count": view_unread_total if alias_flt else unread_total,
            "codes_count": len(codes_peers),
            "archived_count": len(archived_peers),
            "mailboxes": [
                {
                    "id": str(b.id),
                    "address": b.address,
                    "local_part": b.local_part,
                    "domain": b.domain,
                    "display_name": b.display_name or profile.username,
                    "is_catch_all": b.is_catch_all,
                    "is_default_from": b.is_default_from,
                    "unread_count": alias_unread.get(b.address.lower(), 0),
                    "total_count": alias_total.get(b.address.lower(), 0),
                }
                for b in boxes
            ],
            "aliases": [
                {
                    "address": a,
                    "unread_count": alias_unread.get(a, 0),
                    "is_primary": a == (from_addr or "").lower(),
                }
                for a in known_aliases
            ],
            "contacts": contacts,
        })


class WyxMailThreadView(APIView):
    """GET /api/mail/thread/?peer=<email>&mark_read=1 — вся переписка с почтовым адресом."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        profile = _get_profile(request)
        if not profile or not is_mail_eligible(profile):
            return Response({"error": "Нет доступа к почте"}, status=403)

        peer = (request.query_params.get("peer") or "").strip().lower()
        alias_flt = (request.query_params.get("alias") or "").strip().lower()
        if not peer:
            return Response({"error": "Укажите адрес корреспондента"}, status=400)

        base_qs = WyxMailMessage.objects.filter(profile=profile).filter(
            Q(correspondent=peer) | Q(correspondent="", from_address=peer)
        )
        if alias_flt:
            base_qs = base_qs.filter(Q(delivered_to__iexact=alias_flt) | Q(from_address__iexact=alias_flt))

        rows = list(base_qs.order_by("created_at"))

        mark_read = (request.query_params.get("mark_read") or "1").strip() != "0"
        if mark_read and rows:
            read_qs = WyxMailMessage.objects.filter(
                profile=profile,
                correspondent=peer,
                direction=WyxMailMessage.DIRECTION_IN,
                is_read=False,
            )
            if alias_flt:
                read_qs = read_qs.filter(delivered_to__iexact=alias_flt)
            updated = read_qs.update(is_read=True)
            if updated:
                for r in rows:
                    if r.direction == WyxMailMessage.DIRECTION_IN:
                        r.is_read = True
                _broadcast_mail_ws(
                    profile.id,
                    {
                        "type": "wyx_mail",
                        "action": "read",
                        "correspondent": peer,
                        "unread_count": _unread_mail_count(profile),
                    },
                )

        default_from, _, _ = _allowed_from_address(profile, alias_flt or None)
        best_name = ""
        reply_from = default_from or ""
        latest_subject = ""
        latest_id = ""
        is_archived = bool(rows) and all(r.is_archived for r in rows)

        for r in rows:
            if r.correspondent_name:
                best_name = r.correspondent_name
            if r.subject:
                latest_subject = r.subject
            latest_id = str(r.id)
            cand_my = (r.delivered_to if r.direction == "in" else r.from_address).strip().lower()
            if cand_my.endswith(f"@{MAIL_DOMAIN}"):
                reply_from = cand_my

        return Response({
            "peer": peer,
            "name": best_name,
            "is_archived": is_archived,
            "reply_from": reply_from,
            "latest_subject": latest_subject,
            "latest_message_id": latest_id,
            "messages": [serialize_mail_message(r, include_html=True) for r in rows],
        })


class WyxMailSendView(APIView):
    """POST /api/mail/send/ — отправка нового письма или ответа (JSON и multipart с файлами)."""

    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        profile = _get_profile(request)
        if not profile or not is_mail_eligible(profile):
            return Response({"error": "Нет доступа к почте"}, status=403)

        data = request.data
        raw_to = data.get("to")
        if isinstance(raw_to, str) and raw_to.strip().startswith("["):
            try:
                raw_to = json.loads(raw_to)
            except Exception:
                pass
        to_list = _extract_emails(raw_to)
        if not to_list:
            return Response({"error": "Укажите корректный email получателя"}, status=400)
        if len(to_list) > 10:
            return Response({"error": "Не более 10 получателей за раз"}, status=400)

        raw_cc = data.get("cc")
        if isinstance(raw_cc, str) and raw_cc.strip().startswith("["):
            try:
                raw_cc = json.loads(raw_cc)
            except Exception:
                pass
        cc_list = [x for x in _extract_emails(raw_cc) if x not in to_list][:10]

        requested_from = str(data.get("from_address") or "").strip() or None
        subject = str(data.get("subject") or "").strip()[:998]
        body_text = str(data.get("text") or "").replace("\r\n", "\n").strip()
        reply_to_id = str(data.get("reply_to_id") or "").strip()

        uploaded_files = request.FILES.getlist("files") if hasattr(request, "FILES") else []
        if len(uploaded_files) > MAX_ATTACHMENTS_COUNT:
            return Response({"error": f"Максимум {MAX_ATTACHMENTS_COUNT} вложений в одном письме"}, status=400)

        total_bytes = 0
        resend_attachments: list[tuple[str, bytes]] = []
        stored_meta: list[dict] = []
        for uf in uploaded_files:
            raw_bytes = uf.read(MAX_ATTACHMENT_BYTES + 1)
            total_bytes += len(raw_bytes)
            if len(raw_bytes) == 0:
                continue
            if total_bytes > MAX_ATTACHMENT_BYTES:
                return Response({"error": "Общий размер вложений превышает 25 МБ"}, status=400)
            fname = _safe_filename(getattr(uf, "name", "") or "attachment")
            stored = _store_bytes_as_chat_file(raw_bytes, fname, getattr(uf, "content_type", None))
            resend_attachments.append((stored["file_name"], raw_bytes))
            stored_meta.append({
                "name": stored["file_name"],
                "size": stored["file_size"],
                "url": stored["file_url"],
                "content_type": stored.get("content_type", ""),
                "width": stored.get("file_width"),
                "height": stored.get("file_height"),
            })

        if not body_text and not resend_attachments:
            return Response({"error": "Напишите текст письма или прикрепите файл"}, status=400)

        parent_mail = None
        if reply_to_id and len(reply_to_id) == 36:
            parent_mail = WyxMailMessage.objects.filter(id=reply_to_id, profile=profile).first()

        preferred_from = requested_from or (parent_mail.delivered_to if parent_mail and parent_mail.direction == "in" else None)
        from_addr, disp_name, mb = _allowed_from_address(profile, preferred_from)
        if not from_addr or not mb:
            return Response({"error": "Сначала создайте почтовый ящик @wyx.su"}, status=400)

        if not subject:
            if parent_mail and parent_mail.subject:
                orig = parent_mail.subject.strip()
                subject = orig if re.match(r"^re\s*:", orig, re.I) else f"Re: {orig}"
            elif resend_attachments:
                subject = resend_attachments[0][0]
            else:
                subject = "(без темы)"

        out_msg_id = f"<{uuid.uuid4()}@{MAIL_DOMAIN}>"
        rfc_headers: dict[str, str] = {"Message-ID": out_msg_id}
        in_reply_hdr = ""
        refs_hdr = ""
        if parent_mail and parent_mail.rfc_message_id:
            in_reply_hdr = parent_mail.rfc_message_id
            refs_hdr = f"{parent_mail.references_hdr} {parent_mail.rfc_message_id}".strip()
            rfc_headers["In-Reply-To"] = in_reply_hdr
            rfc_headers["References"] = refs_hdr

        from_formatted = f"{disp_name} <{from_addr}>" if disp_name else from_addr
        try:
            resend_id = _send_via_resend(
                from_formatted=from_formatted,
                reply_to=from_addr,
                to_list=to_list,
                cc_list=cc_list or None,
                subject=subject,
                text_body=body_text or (f"Вложение: {resend_attachments[0][0]}" if resend_attachments else " "),
                headers=rfc_headers,
                attachments=resend_attachments or None,
            )
        except Exception as e:
            return Response({"error": str(e) or "Не удалось отправить письмо"}, status=502)

        primary_peer = to_list[0].lower()
        existing_name = (
            WyxMailMessage.objects.filter(profile=profile, correspondent=primary_peer)
            .exclude(correspondent_name="")
            .values_list("correspondent_name", flat=True)
            .first()
            or ""
        )

        row = WyxMailMessage.objects.create(
            profile=profile,
            mailbox=mb,
            direction=WyxMailMessage.DIRECTION_OUT,
            correspondent=primary_peer[:254],
            correspondent_name=existing_name[:160],
            is_read=True,
            is_archived=False,
            resend_id=resend_id,
            rfc_message_id=out_msg_id,
            in_reply_to=in_reply_hdr[:512],
            references_hdr=refs_hdr,
            from_email=from_formatted[:320],
            from_address=from_addr[:254],
            reply_to_address=from_addr[:254],
            delivered_to=from_addr[:254],
            to_addresses=to_list,
            cc_addresses=cc_list,
            subject=subject[:998],
            text_body=body_text,
            html_body=_plain_to_html(body_text) if body_text else "",
            attachments_meta=stored_meta,
        )

        WyxMailMessage.objects.filter(profile=profile, correspondent=primary_peer, is_archived=True).update(is_archived=False)

        serialized = serialize_mail_message(row, include_html=True)
        _broadcast_mail_ws(
            profile.id,
            {
                "type": "wyx_mail",
                "action": "sent",
                "unread_count": _unread_mail_count(profile),
                "correspondent": row.correspondent,
                "message": serialize_mail_message(row, include_html=False),
            },
        )
        return Response({"ok": True, "message": serialized}, status=201)


class WyxMailActionView(APIView):
    """POST /api/mail/actions/ — архив, прочтение, удаление, синхронизация и имя отправителя."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        profile = _get_profile(request)
        if not profile or not is_mail_eligible(profile):
            return Response({"error": "Нет доступа к почте"}, status=403)

        data = request.data if isinstance(request.data, dict) else {}
        action = str(data.get("action") or "").strip().lower()
        peer = str(data.get("peer") or "").strip().lower()
        msg_id = str(data.get("message_id") or "").strip()

        if action == "sync":
            added = sync_recent_resend_inbox(25)
            unread = _unread_mail_count(profile)
            return Response({"ok": True, "added": added, "unread_count": unread})

        if action == "set_name":
            new_name = " ".join(str(data.get("display_name") or "").split())[:80]
            if not new_name:
                return Response({"error": "Укажите имя отправителя"}, status=400)
            mb_id = str(data.get("mailbox_id") or "").strip()
            mb_addr = str(data.get("address") or "").strip().lower()
            target_qs = WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_active=True)
            if mb_id and len(mb_id) == 36:
                target_qs = target_qs.filter(id=mb_id)
            elif mb_addr:
                local_only = mb_addr.split("@", 1)[0]
                target_qs = target_qs.filter(local_part=local_only)
            else:
                default_box = target_qs.filter(is_default_from=True, is_catch_all=False).first() or target_qs.filter(is_catch_all=False).first()
                if default_box:
                    target_qs = target_qs.filter(id=default_box.id)
            target_qs.update(display_name=new_name)
            return Response({"ok": True, "display_name": new_name})

        if action == "create_mailbox":
            max_boxes = max_mailboxes_for(profile)
            exact_boxes = list(
                WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN, is_catch_all=False, is_active=True)
            )
            if len(exact_boxes) >= max_boxes:
                return Response({"error": "Создание дополнительных почтовых ящиков сейчас недоступно"}, status=403)
            raw_local = str(data.get("local_part") or "").strip()
            ok, clean_local, reason = validate_requested_local_part(raw_local, profile)
            if not ok:
                return Response({"error": reason or "Недопустимый адрес ящика"}, status=400)
            if reason == "already_yours":
                return Response({"error": "Этот почтовый ящик уже добавлен"}, status=400)
            disp_name = " ".join(str(data.get("display_name") or profile.username).split())[:80] or profile.username
            make_default = bool(data.get("make_default")) or len(exact_boxes) == 0
            with transaction.atomic():
                cur_count = WyxMailbox.objects.filter(
                    profile=profile, domain=MAIL_DOMAIN, is_catch_all=False, is_active=True
                ).count()
                if cur_count >= max_boxes:
                    return Response({"error": "Достигнут лимит почтовых ящиков"}, status=403)
                if make_default:
                    WyxMailbox.objects.filter(
                        profile=profile, domain=MAIL_DOMAIN, is_catch_all=False
                    ).update(is_default_from=False)
                try:
                    mb = WyxMailbox.objects.create(
                        profile=profile,
                        local_part=clean_local,
                        domain=MAIL_DOMAIN,
                        display_name=disp_name,
                        is_catch_all=False,
                        is_default_from=make_default,
                        is_active=True,
                    )
                except IntegrityError:
                    return Response({"error": "Этот адрес уже занят"}, status=400)
            return Response({
                "ok": True,
                "mailbox": {
                    "id": str(mb.id),
                    "address": mb.address,
                    "local_part": mb.local_part,
                    "domain": mb.domain,
                    "display_name": mb.display_name or profile.username,
                    "is_catch_all": False,
                    "is_default_from": mb.is_default_from,
                    "unread_count": 0,
                    "total_count": 0,
                },
            }, status=201)

        if action == "set_default_mailbox":
            mb_id = str(data.get("mailbox_id") or "").strip()
            mb = (
                WyxMailbox.objects.filter(
                    id=mb_id, profile=profile, domain=MAIL_DOMAIN, is_catch_all=False, is_active=True
                ).first()
                if len(mb_id) == 36
                else None
            )
            if not mb:
                return Response({"error": "Почтовый ящик не найден"}, status=404)
            with transaction.atomic():
                WyxMailbox.objects.filter(
                    profile=profile, domain=MAIL_DOMAIN, is_catch_all=False
                ).update(is_default_from=False)
                mb.is_default_from = True
                mb.save(update_fields=["is_default_from"])
            return Response({"ok": True, "default_from": mb.address})

        if action == "delete_mailbox":
            mb_id = str(data.get("mailbox_id") or "").strip()
            mb = (
                WyxMailbox.objects.filter(
                    id=mb_id, profile=profile, domain=MAIL_DOMAIN, is_catch_all=False, is_active=True
                ).first()
                if len(mb_id) == 36
                else None
            )
            if not mb:
                return Response({"error": "Почтовый ящик не найден"}, status=404)
            remaining = list(
                WyxMailbox.objects.filter(
                    profile=profile, domain=MAIL_DOMAIN, is_catch_all=False, is_active=True
                ).exclude(id=mb.id)
            )
            if not remaining:
                return Response({"error": "Нельзя удалить единственный почтовый ящик"}, status=400)
            was_default = mb.is_default_from
            mb.delete()
            if was_default and remaining:
                nxt = remaining[0]
                nxt.is_default_from = True
                nxt.save(update_fields=["is_default_from"])
            return Response({"ok": True, "default_from": remaining[0].address})

        if action == "set_mode":
            mode = str(data.get("mode") or "").strip()
            if mode not in VALID_MAIL_MODES:
                return Response({"error": "Недопустимый режим отображения"}, status=400)
            profile.wyx_mail_mode = mode
            profile.wyx_mail_onboarded = True
            profile.save(update_fields=["wyx_mail_mode", "wyx_mail_onboarded"])
            return Response({"ok": True, "mode": mode, "onboarded": True})

        if action == "mark_all_read":
            WyxMailMessage.objects.filter(
                profile=profile, direction=WyxMailMessage.DIRECTION_IN, is_read=False
            ).update(is_read=True)
            _broadcast_mail_ws(profile.id, {"type": "wyx_mail", "action": "read_all", "unread_count": 0})
            return Response({"ok": True, "unread_count": 0})

        qs = WyxMailMessage.objects.filter(profile=profile)
        if msg_id and len(msg_id) == 36:
            qs = qs.filter(id=msg_id)
        elif peer:
            qs = qs.filter(Q(correspondent=peer) | Q(correspondent="", from_address=peer))
        else:
            return Response({"error": "Укажите peer или message_id"}, status=400)

        if action == "archive":
            updated = qs.update(is_archived=True, is_read=True)
        elif action == "unarchive":
            updated = qs.update(is_archived=False)
        elif action == "mark_read":
            updated = qs.filter(direction=WyxMailMessage.DIRECTION_IN, is_read=False).update(is_read=True)
        elif action == "mark_unread":
            latest_in = qs.filter(direction=WyxMailMessage.DIRECTION_IN).order_by("-created_at").first()
            if latest_in:
                latest_in.is_read = False
                latest_in.save(update_fields=["is_read"])
                updated = 1
            else:
                updated = 0
        elif action == "delete":
            updated, _ = qs.delete()
        else:
            return Response({"error": "Неизвестное действие"}, status=400)

        unread = _unread_mail_count(profile)
        _broadcast_mail_ws(
            profile.id,
            {
                "type": "wyx_mail",
                "action": action,
                "correspondent": peer,
                "message_id": msg_id,
                "unread_count": unread,
            },
        )
        return Response({"ok": True, "updated": updated, "unread_count": unread})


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
