"""Реферальная система WYX: +500 вайба за каждого приглашённого живого друга.

Трёхслойная атрибуция (чтобы узнавать, кто кого пригласил, на всех платформах —
включая iOS App Store, APK и десктоп, где стор/установщик теряет query-параметры):

1. Прямая ссылка / диплинк:
   https://wyx.su/r/<ник_или_код> → в вебе ведёт на /auth?mode=register&ref=...,
   а с установленным WYX открывает whoyax://r/<ник_или_код> (или /r/<ник_или_код>).
2. Серверный Deferred Deep Link (IP + семейство ОС):
   При открытии https://wyx.su/r/<ref> в браузере сервер сохраняет ReferralClick
   (inviter, ip, os_family, expires_at=+6ч). Когда друг скачивает приложение и
   открывает регистрацию из той же сети, GET /api/referrals/detect/ и POST /api/auth/register/
   автоматически находят свежий клик и подставляют пригласившего без лишних действий.
3. Ручной ввод @ника или кода (подстраховка при смене Wi-Fi → LTE):
   На экране регистрации или на онбординге (в первые 24 часа после создания аккаунта)
   можно вручную указать @ник или код пригласившего друга.

Защита от твинков и накрутки:
• Уникальность устройства: если приглашённый входит с устройства (Device.device_id или
  PushToken.device_id / PushToken.token), которое уже использовалось пригласившим или
  любым ранее созданным аккаунтом, реферал помечается как дубликат устройства (reject_reason="shared_device").
• Реальная активность: бонус +500 вайба начисляется не в момент пустой регистрации, а
  автоматически после того, как приглашённый написал сообщения минимум в 3 разных живых чатах
  с реальными людьми (с дедупликацией собеседников между личкой, секретным чатом и группами).
"""
from __future__ import annotations

from datetime import timedelta
import logging
import re
import secrets

from django.db import IntegrityError, transaction
from django.db.models import F, Q, Sum
from django.http import HttpResponse
from django.utils import timezone
from django.utils.html import escape
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Chat, ChatParticipant, Device, Message, Profile, PushToken, Referral, ReferralClick

logger = logging.getLogger(__name__)

REFERRAL_VIBE = 500
REQUIRED_ACTIVE_CHATS = 3
CLICK_TTL_HOURS = 6
CLAIM_WINDOW_HOURS = 24
MAX_REWARDED_PER_IP_PER_DAY = 5
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _me(request) -> Profile | None:
    return getattr(request.user, "profile", None)


def client_ip(request) -> str:
    xff = (request.META.get("HTTP_X_FORWARDED_FOR") or "").strip()
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first[:64]
    xri = (request.META.get("HTTP_X_REAL_IP") or "").strip()
    if xri:
        return xri[:64]
    return (request.META.get("REMOTE_ADDR") or "").strip()[:64]


def detect_os_family(user_agent: str) -> str:
    """Единое семейство ОС и для мобильного/десктопного браузера, и для WebView/Electron приложения."""
    ua = (user_agent or "").lower()
    if "iphone" in ua or "ipad" in ua or "ipod" in ua:
        return "ios"
    if "android" in ua:
        return "android"
    if "macintosh" in ua or "mac os x" in ua:
        return "mac"
    if "windows" in ua:
        return "windows"
    if "linux" in ua or "x11" in ua:
        return "linux"
    return "other"


def ensure_referral_code(profile: Profile) -> str:
    if profile.referral_code:
        return profile.referral_code
    for _ in range(12):
        cand = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(8))
        if not Profile.objects.filter(referral_code__iexact=cand).exists():
            try:
                Profile.objects.filter(pk=profile.pk, referral_code__isnull=True).update(referral_code=cand)
                profile.refresh_from_db(fields=["referral_code"])
                if profile.referral_code:
                    return profile.referral_code
            except IntegrityError:
                continue
    return profile.username


def clean_ref_token(raw: str | None) -> str:
    s = (raw or "").strip()
    if not s:
        return ""
    m = re.search(r"/(?:r|u)/([^/?#\s]+)", s)
    if m:
        s = m.group(1)
    s = s.strip().lstrip("@").strip("/")
    return s[:64]


def resolve_inviter(raw_ref: str | None) -> Profile | None:
    token = clean_ref_token(raw_ref)
    if not token:
        return None
    p = Profile.objects.filter(referral_code__iexact=token, is_bot=False, deactivated_at__isnull=True).first()
    if p:
        return p
    return Profile.objects.filter(username__iexact=token, is_bot=False, deactivated_at__isnull=True).first()


def record_referral_click(request, inviter: Profile) -> ReferralClick | None:
    ip = client_ip(request)
    if not ip or not inviter or inviter.is_bot:
        return None
    ua = (request.META.get("HTTP_USER_AGENT") or "").strip()
    os_fam = detect_os_family(ua)
    now = timezone.now()
    ReferralClick.objects.filter(expires_at__lt=now - timedelta(hours=48)).delete()
    return ReferralClick.objects.create(
        inviter=inviter,
        ip=ip,
        os_family=os_fam,
        ua_hint=ua[:200],
        created_at=now,
        expires_at=now + timedelta(hours=CLICK_TTL_HOURS),
    )


def find_deferred_click(request) -> ReferralClick | None:
    ip = client_ip(request)
    if not ip:
        return None
    os_fam = detect_os_family(request.META.get("HTTP_USER_AGENT") or "")
    now = timezone.now()
    qs = ReferralClick.objects.select_related("inviter").filter(
        ip=ip,
        consumed_at__isnull=True,
        expires_at__gt=now,
        inviter__is_bot=False,
        inviter__deactivated_at__isnull=True,
    )
    exact = qs.filter(os_family=os_fam).order_by("-created_at").first()
    if exact:
        return exact
    return qs.order_by("-created_at").first()


def match_pending_inviter(request, explicit_ref: str = "") -> tuple[Profile | None, str, ReferralClick | None]:
    """Возвращает (inviter, source, click): сначала прямая ссылка/код, затем серверный Deferred Deep Link."""
    if explicit_ref and clean_ref_token(explicit_ref):
        inv = resolve_inviter(explicit_ref)
        if inv:
            return inv, "link", None
    click = find_deferred_click(request)
    if click and click.inviter:
        return click.inviter, "deferred", click
    return None, "", None


def inviter_brief(p: Profile | None) -> dict | None:
    if not p:
        return None
    return {
        "id": str(p.id),
        "username": p.username,
        "avatar_url": p.avatar_url,
    }


def get_profile_device_fingerprints(profile: Profile) -> tuple[set[str], set[str]]:
    """Возвращает (device_ids, push_tokens) пользователя из Device и PushToken."""
    dids = {
        d.strip()
        for d in Device.objects.filter(profile=profile).values_list("device_id", flat=True)
        if d and d.strip()
    }
    push_rows = list(PushToken.objects.filter(user=profile).values_list("device_id", "token"))
    tokens: set[str] = set()
    for pdid, ptok in push_rows:
        if pdid and pdid.strip():
            dids.add(pdid.strip())
        if ptok and ptok.strip():
            tokens.add(ptok.strip())
    return dids, tokens


def check_device_uniqueness(invitee: Profile, inviter: Profile) -> tuple[bool, bool]:
    """Проверяет уникальность железа приглашённого.
    Возвращает (has_any_device, is_shared_with_inviter_or_older_account).
    """
    dids, tokens = get_profile_device_fingerprints(invitee)
    if not dids and not tokens:
        return False, False

    older_profile_q = Q(profile_id=inviter.id) | Q(profile__created_at__lt=invitee.created_at)
    if dids and (
        Device.objects.filter(device_id__in=dids, profile__is_bot=False)
        .filter(older_profile_q)
        .exclude(profile_id=invitee.id)
        .exists()
    ):
        return True, True

    older_push_q = Q(user_id=inviter.id) | Q(user__created_at__lt=invitee.created_at)
    push_match_q = Q()
    if dids:
        push_match_q |= Q(device_id__in=dids)
    if tokens:
        push_match_q |= Q(token__in=tokens)

    if push_match_q and (
        PushToken.objects.filter(user__is_bot=False)
        .filter(older_push_q)
        .exclude(user_id=invitee.id)
        .filter(push_match_q)
        .exists()
    ):
        return True, True

    return True, False


def count_qualifying_active_chats(invitee: Profile) -> int:
    """Считает количество уникальных живых чатов с реальными людьми (direct/secret/group),
    в которых приглашённый сам написал хотя бы одно сообщение.

    Защита от обхода:
    • Боты, каналы, Стена, Избранное, Долгий ящик и непринятые запросы исключены.
    • Аккаунты, делившие одно устройство (device_id / push token) с приглашённым, не считаются живыми собеседниками.
    • Личка, секретный чат и группа из тех же самых людей считаются как 1 уникальный круг собеседников
      (frozenset человеческих участников), чтобы нельзя было создать 3 пустые группы с одним другом.
    • В группе должно быть хотя бы одно сообщение и от другого живого участника.
    """
    if not invitee or invitee.is_bot:
        return 0

    sent_chat_ids = list(
        Message.objects.filter(
            sender=invitee,
            deleted_for_all=False,
            chat__kind__in=("direct", "group", "secret"),
            chat__pending_for__isnull=True,
        )
        .values_list("chat_id", flat=True)
        .distinct()
    )
    if not sent_chat_ids:
        return 0

    dids, tokens = get_profile_device_fingerprints(invitee)
    same_device_ids: set = {invitee.id}
    if dids:
        same_device_ids.update(
            Device.objects.filter(device_id__in=dids).values_list("profile_id", flat=True)
        )
        same_device_ids.update(
            PushToken.objects.filter(device_id__in=dids).values_list("user_id", flat=True)
        )
    if tokens:
        same_device_ids.update(
            PushToken.objects.filter(token__in=tokens).values_list("user_id", flat=True)
        )

    chats = list(Chat.objects.filter(id__in=sent_chat_ids).only("id", "kind", "is_group"))
    distinct_peer_sets: set[frozenset] = set()

    for ch in chats:
        other_human_ids = [
            uid
            for uid in ChatParticipant.objects.filter(
                chat=ch,
                user__is_bot=False,
                user__deactivated_at__isnull=True,
            ).values_list("user_id", flat=True)
            if uid not in same_device_ids
        ]
        if not other_human_ids:
            continue

        if ch.is_group or ch.kind == "group":
            # В группе должен общаться хотя бы ещё один реальный человек не с устройства новичка.
            other_spoke = (
                Message.objects.filter(
                    chat=ch,
                    deleted_for_all=False,
                    sender__is_bot=False,
                    sender__deactivated_at__isnull=True,
                )
                .exclude(sender_id__in=same_device_ids)
                .exists()
            )
            if not other_spoke:
                continue

        distinct_peer_sets.add(frozenset(other_human_ids))

    return len(distinct_peer_sets)


def apply_referral(
    invitee: Profile,
    inviter: Profile,
    *,
    source: str = "link",
    ip: str = "",
    click: ReferralClick | None = None,
) -> Referral | None:
    """Привязать приглашённого к пригласившему (в статусе ожидания активности).
    Сам бонус +500 вайба разблокируется автоматически через maybe_unlock_referral_reward(),
    когда приглашённый войдёт с уникального устройства и пообщается минимум в 3 живых чатах.
    """
    if not invitee or not inviter or invitee.is_bot or inviter.is_bot:
        return None
    if invitee.id == inviter.id:
        return None

    now = timezone.now()
    with transaction.atomic():
        if Referral.objects.filter(invitee=invitee).exists():
            return None

        _, is_shared = check_device_uniqueness(invitee, inviter)
        reject_reason = "shared_device" if is_shared else ""

        try:
            ref_obj = Referral.objects.create(
                inviter=inviter,
                invitee=invitee,
                source=source if source in ("link", "deferred", "manual") else "link",
                points=0,
                rewarded_at=None,
                reject_reason=reject_reason,
                ip=(ip or "")[:64],
                created_at=now,
            )
        except IntegrityError:
            return None

        if click is not None:
            ReferralClick.objects.filter(pk=click.pk, consumed_at__isnull=True).update(
                consumed_at=now,
                consumed_by=invitee,
            )
        elif ip:
            latest_click = (
                ReferralClick.objects.filter(inviter=inviter, ip=ip, consumed_at__isnull=True, expires_at__gt=now)
                .order_by("-created_at")
                .first()
            )
            if latest_click:
                ReferralClick.objects.filter(pk=latest_click.pk).update(consumed_at=now, consumed_by=invitee)

        inviter_id = inviter.id
        invitee_username = invitee.username

        if not reject_reason:
            def _notify_joined():
                try:
                    from .fcm import notify_profiles

                    fresh = Profile.objects.filter(pk=inviter_id).first()
                    if not fresh:
                        return
                    notify_profiles(
                        [fresh],
                        title=f"👋 @{invitee_username} присоединился по приглашению",
                        body=f"+{REFERRAL_VIBE} вайба начислится, когда друг начнёт общаться в {REQUIRED_ACTIVE_CHATS} чатах",
                        extra={"kind": "vibe", "profile_id": str(fresh.id)},
                    )
                except Exception:
                    logger.exception("referral join notify failed inviter=%s invitee=%s", inviter_id, invitee_username)

            transaction.on_commit(_notify_joined)

    logger.info(
        "referral attached (pending %d chats): @%s invited @%s (source=%s, reject=%s)",
        REQUIRED_ACTIVE_CHATS,
        inviter.username,
        invitee.username,
        source,
        reject_reason or "none",
    )
    # Если при ручной привязке на онбординге человек уже успел написать в 3 чатах — проверим сразу.
    maybe_unlock_referral_reward(invitee)
    ref_obj.refresh_from_db()
    return ref_obj


def maybe_unlock_referral_reward(invitee: Profile) -> Referral | None:
    """Проверяет ожидающий реферал пользователя и начисляет пригласившему +500 вайба,
    если устройство уникально и у приглашённого есть >= 3 активных чатов с реальными людьми.
    """
    if not invitee or invitee.is_bot:
        return None

    pending = (
        Referral.objects.filter(
            invitee=invitee,
            points=0,
            rewarded_at__isnull=True,
            reject_reason="",
        )
        .select_related("inviter")
        .first()
    )
    if not pending:
        return None

    has_device, is_shared = check_device_uniqueness(invitee, pending.inviter)
    if is_shared:
        Referral.objects.filter(pk=pending.pk, points=0, rewarded_at__isnull=True).update(
            reject_reason="shared_device"
        )
        logger.info(
            "referral rejected (shared_device): @%s -> @%s",
            pending.inviter.username,
            invitee.username,
        )
        return None

    if not has_device:
        return pending

    active_chats = count_qualifying_active_chats(invitee)
    if active_chats < REQUIRED_ACTIVE_CHATS:
        return pending

    now = timezone.now()
    with transaction.atomic():
        locked = (
            Referral.objects.select_for_update()
            .select_related("inviter", "invitee")
            .filter(
                pk=pending.pk,
                points=0,
                rewarded_at__isnull=True,
                reject_reason="",
            )
            .first()
        )
        if not locked:
            return None

        _, is_shared_now = check_device_uniqueness(locked.invitee, locked.inviter)
        if is_shared_now:
            locked.reject_reason = "shared_device"
            locked.save(update_fields=["reject_reason"])
            return None

        if locked.ip:
            recent_same_ip = Referral.objects.filter(
                inviter=locked.inviter,
                ip=locked.ip,
                points__gt=0,
                rewarded_at__gte=now - timedelta(hours=24),
            ).count()
            if recent_same_ip >= MAX_REWARDED_PER_IP_PER_DAY:
                locked.reject_reason = "ip_limit"
                locked.save(update_fields=["reject_reason"])
                return None

        pts = REFERRAL_VIBE
        locked.points = pts
        locked.rewarded_at = now
        locked.save(update_fields=["points", "rewarded_at"])

        from .gift_notify import effective_profile_vibe, notify_vibe_reward

        inviter_before = Profile.objects.filter(pk=locked.inviter_id).first()
        vibe_before = effective_profile_vibe(inviter_before) if inviter_before else 0
        pzd_before = int(inviter_before.pzd_balance or 0) if inviter_before else 0

        Profile.objects.filter(pk=locked.inviter_id).update(vibe=F("vibe") + pts)

        inviter_id = locked.inviter_id
        inviter_username = locked.inviter.username
        invitee_id = str(locked.invitee.id)
        invitee_username = locked.invitee.username
        invitee_avatar = locked.invitee.avatar_url

        def _after_commit():
            try:
                from .fcm import notify_profiles
                from .views import _user_event, sync_vibe_pzd

                fresh = Profile.objects.filter(pk=inviter_id).first()
                if not fresh:
                    return
                fresh = sync_vibe_pzd(fresh)
                vibe_after = effective_profile_vibe(fresh)
                pzd_delta = max(pts // 100, int(fresh.pzd_balance or 0) - pzd_before)
                reason = f"Друг @{invitee_username} начал активно общаться по приглашению"
                _user_event(
                    [fresh.id],
                    {
                        "type": "vibe",
                        "vibe": fresh.vibe,
                        "pzd_balance": fresh.pzd_balance,
                        "points": pts,
                        "reason": reason,
                    },
                )
                notify_vibe_reward(
                    fresh,
                    points=pts,
                    vibe_before=vibe_before,
                    vibe_after=vibe_after,
                    pzd_delta=pzd_delta,
                    subtitle="БОНУС ЗА ДРУГА",
                    reason="Друг начал активно общаться в 3 чатах WYX",
                    friends=[
                        {
                            "id": invitee_id,
                            "username": invitee_username,
                            "avatar_url": invitee_avatar,
                        }
                    ],
                    send_push=False,
                )
                notify_profiles(
                    [fresh],
                    title=f"🎉 +{pts} вайба за друга!",
                    body=f"@{invitee_username} пообщался в {REQUIRED_ACTIVE_CHATS} чатах — бонус начислен",
                    extra={"kind": "vibe", "profile_id": str(fresh.id)},
                )
            except Exception:
                logger.exception("referral unlock notify failed inviter=%s invitee=%s", inviter_id, invitee_username)

        transaction.on_commit(_after_commit)

    logger.info(
        "referral unlocked: @%s earned +%d vibe for @%s (%d active chats)",
        inviter_username,
        pts,
        invitee_username,
        active_chats,
    )
    return locked


_INVITE_TEXT = {
    "ru": {
        "title": "@{u} приглашает тебя в WYX",
        "desc": "Скачай приложение или открой веб-версию — при регистрации мы автоматически узнаем приглашение от @{u}.",
        "get": "Скачать WYX",
        "web": "Открыть веб-версию",
        "open": "Уже есть WYX",
        "copy_hint": "Если сменишь сеть после скачивания, укажи при регистрации:",
        "copied": "Скопировано!",
        "missing": "Ссылка приглашения не найдена",
        "missing_desc": "Проверьте правильность ссылки или попросите друга прислать её заново.",
    },
    "en": {
        "title": "@{u} invites you to WYX",
        "desc": "Download the app or open the web version — your invite from @{u} will be matched automatically when you sign up.",
        "get": "Download WYX",
        "web": "Open Web Version",
        "open": "Already have WYX",
        "copy_hint": "If you switch networks before signing up, enter this handle:",
        "copied": "Copied!",
        "missing": "Invite link not found",
        "missing_desc": "Please check the link or ask your friend to send it again.",
    },
    "ko": {
        "title": "@{u}님이 WYX에 초대했어요",
        "desc": "앱을 다운로드하거나 웹 버전을 여세요 — 가입할 때 @{u}님의 초대가 자동으로 연결돼요.",
        "get": "WYX 다운로드",
        "web": "웹 버전 열기",
        "open": "이미 WYX가 있어요",
        "copy_hint": "네트워크가 바뀌면 가입 시 아래 아이디를 입력해 주세요:",
        "copied": "복사됨!",
        "missing": "초대 링크를 찾을 수 없어요",
        "missing_desc": "링크를 다시 확인해 주세요.",
    },
}


def wyx_referral_page(request, ref: str):
    """https://wyx.su/r/<ник_или_код>: записывает ReferralClick (Deferred Deep Link)
    и показывает карточку приглашения со ссылками на скачивание и веб-регистрацию."""
    from urllib.parse import quote
    from .webapp import WEB_ORIGIN, _abs_image, _page_lang

    lang = _page_lang(request)
    T = _INVITE_TEXT[lang]
    inviter = resolve_inviter(ref)
    if not inviter:
        html = f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(T['missing'])} — WYX</title><link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/style.css">
<style>.u{{max-width:420px;margin:64px auto;padding:0 16px;text-align:center}}</style></head>
<body><main class="u"><img src="/mark.svg" alt="" width="72" height="72"><h1>{escape(T['missing'])}</h1>
<p>{escape(T['missing_desc'])}</p><p><a class="pill primary" href="/">{escape(T['get'])}</a></p></main></body></html>"""
        return HttpResponse(html, content_type="text/html; charset=utf-8", status=404)

    try:
        record_referral_click(request, inviter)
    except Exception:
        logger.exception("referral click record failed for %s", inviter.username)

    code = ensure_referral_code(inviter)
    image = _abs_image(inviter.avatar_url)
    title = T["title"].format(u=inviter.username)
    desc = T["desc"].format(u=inviter.username)
    og_image = f'<meta property="og:image" content="{escape(image)}">' if image else ""
    ava_html = (f'<img class="ava" src="{escape(image)}" alt="">' if image
                else '<img class="ava" src="/mark.svg" alt="">')
    web_url = f"{WEB_ORIGIN}/auth?mode=register&ref={quote(inviter.username)}"
    deep_url = f"whoyax://r/{quote(inviter.username)}"
    handle = f"@{inviter.username}"

    html = f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} — WYX</title>
<meta property="og:title" content="{escape(title)}">
<meta property="og:description" content="{escape(desc)}">
<meta property="og:site_name" content="WYX">{og_image}
<link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/style.css">
<style>
.u{{max-width:440px;margin:48px auto;padding:0 16px;text-align:center}}
.u .ava{{width:108px;height:108px;border-radius:28px;object-fit:cover;background:var(--card,#1b241e);box-shadow:0 12px 32px rgba(0,0,0,.22)}}
.u h1{{margin:18px 0 8px;font-size:24px;line-height:1.25;color:var(--title);overflow-wrap:anywhere}}
.u .desc{{margin:0 0 22px;color:var(--muted);font-size:15px;line-height:1.45}}
.u .cta{{display:flex;flex-direction:column;gap:10px;align-items:stretch;maxwidth:300px;max-width:300px;margin:0 auto}}
.u .cta .pill{{justify-content:center;text-align:center}}
.u .fallback{{margin-top:24px;padding:12px 14px;border-radius:16px;background:rgba(127,127,127,.08);font-size:13px;color:var(--muted)}}
.u .code-btn{{margin-top:8px;display:inline-flex;align-items:center;gap:6px;padding:6px 14px;border-radius:999px;border:1px solid rgba(127,127,127,.25);background:transparent;color:inherit;font-weight:600;font-size:14px;cursor:pointer}}
</style></head>
<body><header class="top"><div class="wrap"><a class="brand" href="/" aria-label="WYX"><img src="/mark.svg" alt="" width="30" height="30"><span>WYX</span></a></div></header>
<main class="u">{ava_html}
<h1>{escape(title)}</h1>
<p class="desc">{escape(desc)}</p>
<div class="cta">
  <a class="pill primary" href="/#download">{escape(T['get'])}</a>
  <a class="pill" href="{escape(web_url)}">{escape(T['web'])}</a>
  <a class="pill" href="{escape(deep_url)}">{escape(T['open'])}</a>
</div>
<div class="fallback">
  <div>{escape(T['copy_hint'])}</div>
  <button type="button" class="code-btn" id="copyRef" data-ref="{escape(handle)}" data-code="{escape(code)}">{escape(handle)}</button>
</div>
</main>
<script>
document.getElementById('copyRef')?.addEventListener('click', function() {{
  var btn = this, val = btn.getAttribute('data-ref') || '';
  if (navigator.clipboard && navigator.clipboard.writeText) {{
    navigator.clipboard.writeText(val).then(function() {{
      var prev = btn.textContent;
      btn.textContent = {repr(T['copied'])};
      setTimeout(function() {{ btn.textContent = prev; }}, 1600);
    }});
  }}
}});
</script></body></html>"""
    resp = HttpResponse(html, content_type="text/html; charset=utf-8", status=200)
    resp["Cache-Control"] = "no-store"
    return resp


class ReferralDetectView(APIView):
    """GET /api/referrals/detect/?ref=... — определяет пригласившего для экрана регистрации
    (по явному параметру ref или по свежему серверному клику IP + ОС)."""
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        raw_ref = (request.query_params.get("ref") or "").strip()
        inviter, source, _ = match_pending_inviter(request, explicit_ref=raw_ref)
        return Response({
            "inviter": inviter_brief(inviter),
            "source": source,
            "explicit_valid": bool(resolve_inviter(raw_ref)) if raw_ref else None,
        })


class ReferralClaimView(APIView):
    """POST /api/referrals/claim/ {ref} — привязать пригласившего вручную на онбординге
    (в первые 24 часа после регистрации, если не подтянулось автоматически)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        me = _me(request)
        if not me or me.is_bot:
            return Response({"error": "Нет профиля"}, status=403)
        if Referral.objects.filter(invitee=me).exists():
            existing = Referral.objects.select_related("inviter").get(invitee=me)
            return Response({"ok": True, "inviter": inviter_brief(existing.inviter), "already": True})
        if timezone.now() - me.created_at > timedelta(hours=CLAIM_WINDOW_HOURS):
            return Response({"error": "Указать пригласившего можно только при регистрации"}, status=400)
        raw_ref = str(request.data.get("ref") or "").strip()
        inviter = resolve_inviter(raw_ref)
        if not inviter:
            return Response({"error": "Пользователь с таким ником или кодом не найден"}, status=404)
        if inviter.id == me.id:
            return Response({"error": "Нельзя указать самого себя"}, status=400)
        ref_obj = apply_referral(me, inviter, source="manual", ip=client_ip(request))
        if not ref_obj:
            return Response({"error": "Не удалось привязать приглашение"}, status=400)
        return Response({"ok": True, "inviter": inviter_brief(inviter), "points": ref_obj.points})


class MyReferralsView(APIView):
    """GET /api/referrals/mine/ — моя реферальная ссылка, статистика и список приглашённых друзей."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        from urllib.parse import quote
        from .webapp import WYX_ORIGIN

        me = _me(request)
        if not me or me.is_bot:
            return Response({"error": "Нет профиля"}, status=403)
        code = ensure_referral_code(me)

        # Проверяем ожидающих рефералов на случай выполнения условий.
        for pending_ref in list(
            Referral.objects.filter(inviter=me, points=0, rewarded_at__isnull=True, reject_reason="")
            .select_related("invitee")[:50]
        ):
            maybe_unlock_referral_reward(pending_ref.invitee)

        sent_list = list(
            Referral.objects.filter(inviter=me).select_related("invitee").order_by("-created_at")[:200]
        )
        total_vibe = Referral.objects.filter(inviter=me).aggregate(s=Sum("points"))["s"] or 0
        invited_count = Referral.objects.filter(inviter=me).count()
        rewarded_count = Referral.objects.filter(inviter=me, points__gt=0).count()

        items = []
        for r in sent_list:
            if r.points > 0:
                item_status = "rewarded"
                active_chats = REQUIRED_ACTIVE_CHATS
            elif r.reject_reason:
                item_status = "rejected"
                active_chats = 0
            else:
                item_status = "pending"
                active_chats = min(REQUIRED_ACTIVE_CHATS, count_qualifying_active_chats(r.invitee))
            items.append({
                "id": str(r.invitee.id),
                "username": r.invitee.username,
                "avatar_url": r.invitee.avatar_url,
                "points": r.points,
                "status": item_status,
                "reject_reason": r.reject_reason or None,
                "active_chats": active_chats,
                "required_chats": REQUIRED_ACTIVE_CHATS,
                "source": r.source,
                "created_at": r.created_at.isoformat(),
                "rewarded_at": r.rewarded_at.isoformat() if r.rewarded_at else None,
            })

        rec = Referral.objects.filter(invitee=me).select_related("inviter").first()
        return Response({
            "code": code,
            "username": me.username,
            "link": f"{WYX_ORIGIN}/r/{quote(me.username)}",
            "code_link": f"{WYX_ORIGIN}/r/{quote(code)}",
            "reward_vibe": REFERRAL_VIBE,
            "required_chats": REQUIRED_ACTIVE_CHATS,
            "invited_count": invited_count,
            "rewarded_count": rewarded_count,
            "total_vibe": int(total_vibe),
            "invited_by": inviter_brief(rec.inviter) if rec else None,
            "items": items,
        })
