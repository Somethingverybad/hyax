"""Подарочные иконки приложения: выдача админом, покупка/подарок за PZD и автовыдача за WYX Premium.

Каталог (AppIconEdition):
- icon_id — совпадает с id в фронтовом APP_ICONS ("dark-glass", "new-year" и будущие);
- auto: "premium" — выдаётся подписчикам WYX Premium навсегда, "all" — всем, "manual" — вручную/подарком;
- price_pzd: > 0 — можно купить себе или подарить другу за PZD; 0 — только выдача админом / автовыдача;
- edition_size: 0 — без лимита (по умолчанию), > 0 — лимитированный тираж с номером serial.

Пока нативная сборка с новыми иконками не вышла в публичный релиз App Store, у всех иконок
auto="manual", чтобы никому ничего не рассылалось автоматически раньше времени.
"""
from __future__ import annotations

import logging

from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AppIconEdition, AppIconGift, Profile

logger = logging.getLogger(__name__)

AUTO_MODES = ("premium", "all", "manual")
SOURCES = ("premium", "all", "grant", "achievement", "buy", "gift")
NOTE_MAX = 300

ICON_DISPLAY_NAMES = {
    "dark-glass": "Тёмное стекло",
    "new-year": "Новогодняя",
}

DECEMBER_HOLIDAY_ICON_IDS = ("new-year",)


class IconSoldOut(Exception):
    pass


def _me(request) -> Profile | None:
    return getattr(request.user, "profile", None)


def icon_title(ed: AppIconEdition) -> str:
    return (ed.title or "").strip() or ICON_DISPLAY_NAMES.get(ed.icon_id, ed.icon_id)


def owned_icons(profile: Profile | None) -> set[str]:
    if not profile:
        return set()
    return set(AppIconGift.objects.filter(owner=profile).values_list("edition__icon_id", flat=True))


def gift_json(g: AppIconGift) -> dict:
    ed = g.edition
    return {
        "id": str(g.id),
        "icon_id": ed.icon_id,
        "title": icon_title(ed),
        "serial": g.serial,
        "edition_size": ed.edition_size,
        "source": g.source,
        "note": g.note,
        "issued_at": g.issued_at.isoformat(),
        "seen": g.seen_at is not None,
    }


def issue_icon(
    edition: AppIconEdition,
    profile: Profile,
    source: str = "grant",
    note: str = "",
    notify: bool = True,
    gifted_by: Profile | None = None,
    mark_seen: bool = False,
) -> tuple[AppIconGift, bool]:
    """Выдать иконку пользователю. Возвращает (gift, created)."""
    with transaction.atomic():
        ed = AppIconEdition.objects.select_for_update().get(pk=edition.pk)
        have = AppIconGift.objects.filter(edition=ed, owner=profile).select_related("edition").first()
        if have:
            return have, False
        if ed.edition_size and ed.issued_count >= ed.edition_size:
            raise IconSoldOut(ed.icon_id)
        serial = ed.issued_count + 1
        try:
            with transaction.atomic():
                gift = AppIconGift.objects.create(
                    edition=ed,
                    owner=profile,
                    gifted_by=gifted_by,
                    serial=serial,
                    source=source if source in SOURCES else "grant",
                    note=(note or "")[:NOTE_MAX],
                    seen_at=timezone.now() if mark_seen else None,
                )
        except IntegrityError:
            return AppIconGift.objects.select_related("edition").get(edition=ed, owner=profile), False
        AppIconEdition.objects.filter(pk=ed.pk).update(issued_count=F("issued_count") + 1)
        gift.edition = ed

    logger.info("icon gift: %s №%s → %s (%s)", ed.icon_id, gift.serial, profile.username, source)
    if notify:
        from .gift_notify import notify_icon_gift
        notify_icon_gift(profile, ed.icon_id, icon_title(ed), gift.serial if ed.edition_size else 0, gift.note)
    return gift, True


def auto_give_icons(profile: Profile | None, notify: bool = False) -> list[AppIconGift]:
    """Автоматически выдать положенные иконки (auto in {'all', 'premium'}) и новогоднюю иконку до 1 января."""
    if not profile or profile.is_bot or profile.deactivated_at is not None:
        return []
    from .age_verify import is_review_account
    if is_review_account(profile.username):
        return []
    from .pet_editions import DECEMBER_HOLIDAY_NOTE, is_december_holiday_eligible
    from .serializers import is_premium_profile
    modes = ["all"] + (["premium"] if is_premium_profile(profile) else [])
    have = owned_icons(profile)
    out: list[AppIconGift] = []
    for ed in AppIconEdition.objects.filter(active=True, auto__in=modes).exclude(icon_id__in=have):
        if ed.edition_size and ed.issued_count >= ed.edition_size:
            continue
        try:
            g, created = issue_icon(ed, profile, source=ed.auto, notify=notify)
            if created:
                out.append(g)
                have.add(ed.icon_id)
        except IconSoldOut:
            continue
        except Exception:
            logger.exception("icon gift: автовыдача %s упала", ed.icon_id)

    if is_december_holiday_eligible(profile):
        for icon_id in DECEMBER_HOLIDAY_ICON_IDS:
            if icon_id in have:
                continue
            ed = AppIconEdition.objects.filter(active=True, icon_id=icon_id).first()
            if not ed or (ed.edition_size and ed.issued_count >= ed.edition_size):
                continue
            try:
                g, created = issue_icon(ed, profile, source="all", note=DECEMBER_HOLIDAY_NOTE, notify=notify)
                if created:
                    out.append(g)
                    have.add(icon_id)
            except IconSoldOut:
                continue
            except Exception:
                logger.exception("icon gift: новогодняя автовыдача %s упала", icon_id)
    return out


def _push_icon_gift_ws(profile_id, gift_data: dict) -> None:
    try:
        from .models import Device
        unsafe_live_android = Device.objects.filter(
            profile_id=profile_id,
            platform="android",
            revoked_at__isnull=True,
            app_build__lt=1483,
        ).exclude(native_build="").values_list("native_build", flat=True)
        if any((nb or "").isdigit() and 1450 <= int(nb) < 1483 for nb in unsafe_live_android):
            return
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        layer = get_channel_layer()
        if layer:
            async_to_sync(layer.group_send)(
                f"user_{profile_id}",
                {"type": "notification", "data": {"type": "icon_gift", "gift": gift_data}},
            )
    except Exception:
        logger.exception("icon gift ws push failed for user=%s", profile_id)


def _post_icon_gift_chat_message(request, sender: Profile, target: Profile, ed: AppIconEdition, serial: int, clean_note: str, chat_id: str = ""):
    """Отправляет в чат сообщение о подаренной иконке приложения."""
    from .models import Chat, ChatParticipant, Message
    from .views import _notify_new_message

    chat = None
    if chat_id:
        try:
            cand = Chat.objects.filter(id=chat_id, kind__in=("direct", "group")).first()
            if cand and ChatParticipant.objects.filter(chat=cand, user=sender).exists():
                chat = cand
        except Exception:
            chat = None
    if not chat:
        sender_chats = ChatParticipant.objects.filter(user=sender, chat__kind="direct").values_list("chat_id", flat=True)
        chat = (
            Chat.objects.filter(id__in=sender_chats, kind="direct", participants=target)
            .order_by("-updated_at")
            .first()
        )
    if not chat:
        return None

    title = icon_title(ed)
    serial_part = f" №{serial}" if (ed.edition_size and serial) else ""
    text = f"🎁 @{sender.username} подарил(а) иконку «{title}»{serial_part}"
    if clean_note:
        text = f"{text}\n«{clean_note}»"
    msg = Message.objects.create(chat=chat, sender=sender, content=text)
    Chat.objects.filter(id=chat.id).update(updated_at=timezone.now())
    try:
        _notify_new_message(msg, sender, request)
    except Exception:
        logger.exception("icon gift chat notify failed msg=%s", msg.id)
    return msg


class AppIconGiftsView(APIView):
    """GET /api/icons/gifts/?target_id=<uuid>&capable=1 — мои подарочные иконки и каталог."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        me = _me(request)
        if not me:
            return Response({"gifts": [], "editions": [], "is_admin": False})
        # Автовыдачу запускаем только если клиент подтверждает поддержку иконок (?capable=1),
        # чтобы старые мобильные сборки без нативных иконок не получали подарок раньше обновления.
        if request.query_params.get("capable") in ("1", "true", "yes"):
            auto_give_icons(me)
        gifts = list(AppIconGift.objects.filter(owner=me).select_related("edition"))
        have = {g.edition.icon_id for g in gifts}
        target_id = (request.query_params.get("target_id") or "").strip()
        target_have: set[str] | None = None
        if target_id:
            try:
                target_have = set(
                    AppIconGift.objects.filter(owner_id=target_id).values_list("edition__icon_id", flat=True)
                )
            except Exception:
                target_have = set()

        from .serializers import is_admin_profile
        is_admin = is_admin_profile(me)
        show_purchases = bool(me.allow_adult) or is_admin
        editions = []
        for e in AppIconEdition.objects.filter(active=True).order_by("created_at", "icon_id"):
            item = {
                "icon_id": e.icon_id,
                "title": icon_title(e),
                "edition_size": e.edition_size,
                "issued": e.issued_count,
                "price_pzd": e.price_pzd if show_purchases else 0,
                "auto": ("manual" if (not show_purchases and e.auto == "premium") else e.auto),
                "owned": e.icon_id in have,
            }
            if target_have is not None:
                item["target_owned"] = e.icon_id in target_have
            editions.append(item)

        ua = (request.META.get("HTTP_USER_AGENT") or "").lower()
        is_android_wv = "android" in ua and ("; wv)" in ua or "wv/" in ua)
        hide_unseen_on_unsafe_android = False
        if is_android_wv:
            from .models import Device
            has_safe_apk = any(
                (nb or "").isdigit() and int(nb) >= 1483
                for nb in Device.objects.filter(profile=me, platform="android", revoked_at__isnull=True).values_list("native_build", flat=True)
            )
            if not has_safe_apk:
                hide_unseen_on_unsafe_android = True

        serialized_gifts = []
        for g in gifts:
            item = gift_json(g)
            if hide_unseen_on_unsafe_android and not item["seen"]:
                item["seen"] = True
            serialized_gifts.append(item)

        return Response({
            "gifts": serialized_gifts,
            "editions": editions,
            "is_admin": is_admin,
        })


class AppIconGiftAcceptView(APIView):
    """POST /api/icons/gifts/<id>/accept/ {apply?: true} — подарок просмотрен."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        me = _me(request)
        g = AppIconGift.objects.filter(id=pk, owner=me).select_related("edition").first() if me else None
        if not g:
            return Response({"error": "Подарок не найден"}, status=404)
        if g.seen_at is None:
            g.seen_at = timezone.now()
            g.save(update_fields=["seen_at"])
        return Response({"gift": gift_json(g), "icon_id": g.edition.icon_id})


class AppIconGiftGrantView(APIView):
    """POST /api/icons/gifts/grant/ {icon_id, profile_id? | username? | usernames? | all_users?, note?}
    Выдача иконки админом (одному человеку, списку или всем пользователям к празднику)."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .serializers import is_admin_profile
        me = _me(request)
        if not me or not is_admin_profile(me):
            return Response({"error": "Только для админов"}, status=403)

        icon_id = str(request.data.get("icon_id") or "").strip()
        ed = AppIconEdition.objects.filter(icon_id=icon_id).first()
        if not ed:
            return Response({"error": "Нет такой иконки"}, status=400)

        raw_note = " ".join(str(request.data.get("note") or "").split())[:200]
        all_users = bool(request.data.get("all_users"))
        targets: list[Profile] = []
        if all_users:
            from .age_verify import is_review_account
            already = set(AppIconGift.objects.filter(edition=ed).values_list("owner_id", flat=True))
            targets = [
                p for p in Profile.objects.filter(is_bot=False, deactivated_at__isnull=True).exclude(id__in=already)
                if not is_review_account(p.username)
            ]
        elif isinstance(request.data.get("usernames"), list):
            names = [str(x).strip().lstrip("@") for x in request.data.get("usernames") if str(x).strip()]
            targets = list(Profile.objects.filter(username__in=names, is_bot=False))
        elif request.data.get("username"):
            uname = str(request.data.get("username")).strip().lstrip("@")
            t = Profile.objects.filter(username__iexact=uname, is_bot=False).first()
            if t:
                targets = [t]
        elif request.data.get("profile_id"):
            t = Profile.objects.filter(id=request.data.get("profile_id"), is_bot=False).first()
            if t:
                targets = [t]

        if not targets and not all_users:
            return Response({"error": "Получатель не найден"}, status=404)

        issued = []
        for target in targets:
            is_other = target.id != me.id
            full_note = (f"От @{me.username}: {raw_note}" if raw_note else (f"От @{me.username}" if is_other and not all_users else ""))
            try:
                g, created = issue_icon(ed, target, source="grant", note=full_note or raw_note, notify=created_notify(all_users), gifted_by=me if is_other else None)
            except IconSoldOut:
                break
            payload = gift_json(g)
            if created:
                _push_icon_gift_ws(target.id, payload)
                issued.append(payload)

        if len(targets) == 1 and not all_users:
            g = AppIconGift.objects.filter(edition=ed, owner=targets[0]).select_related("edition").first()
            return Response({"gift": gift_json(g) if g else None, "issued_count": len(issued)})
        return Response({"issued_count": len(issued)})


def created_notify(all_users: bool) -> bool:
    return not all_users


class AppIconGiftSendView(APIView):
    """POST /api/icons/gifts/send/ {icon_id, target_id?, chat_id?, note?, apply?, admin_grant?}
    Купить иконку за PZD (себе или другу) либо бесплатно подарить от имени админа из окна «Подарки»."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .gift_notify import notify_icon_gift
        from .models import PzdTransaction
        from .pzd import _push_pzd_ws
        from .serializers import is_admin_profile
        from .views import sync_vibe_pzd

        me = _me(request)
        if not me or me.is_bot:
            return Response({"error": "Нет профиля"}, status=403)

        is_admin = is_admin_profile(me)
        if not me.allow_adult and not is_admin:
            return Response({"error": "Покупки недоступны в режиме 4+"}, status=403)

        icon_id = str(request.data.get("icon_id") or "").strip()
        target_id = str(request.data.get("target_id") or "").strip()
        chat_id = str(request.data.get("chat_id") or "").strip()
        clean_note = " ".join(str(request.data.get("note") or "").split())[:200]
        is_gift = bool(target_id and target_id != str(me.id))
        admin_grant = bool(is_admin and request.data.get("admin_grant"))

        if not admin_grant:
            me = sync_vibe_pzd(me)

        if is_gift:
            if not admin_grant:
                from .pzd import can_gift_with_pzd
                ok_gift, days_left = can_gift_with_pzd(me)
                if not ok_gift:
                    return Response(
                        {
                            "error": f"Дарить за PZD можно через {days_left} дн. после регистрации (или сразу с WYX Premium / после пополнения PZD)",
                            "code": "account_too_new",
                            "days_left": days_left,
                        },
                        status=403,
                    )
            target = Profile.objects.filter(id=target_id, is_bot=False).first()
            if not target:
                return Response({"error": "Получатель не найден"}, status=404)
        else:
            target = me

        charged = 0
        with transaction.atomic():
            buyer = Profile.objects.select_for_update().get(pk=me.pk)
            ed = AppIconEdition.objects.select_for_update().filter(icon_id=icon_id, active=True).first()
            if not ed:
                return Response({"error": "Такой иконки нет в каталоге"}, status=400)
            if not admin_grant and ed.price_pzd <= 0:
                return Response({"error": "Эту иконку нельзя купить за PZD"}, status=400)

            if AppIconGift.objects.filter(edition=ed, owner=target).exists():
                msg = f"У @{target.username} уже есть эта иконка" if is_gift else "У вас уже есть эта иконка"
                return Response({"error": msg, "code": "already_owned"}, status=409)

            if ed.edition_size and ed.issued_count >= ed.edition_size:
                return Response({"error": "Тираж закончился", "code": "sold_out"}, status=409)

            bal = buyer.pzd_balance or 0
            if not admin_grant:
                price = ed.price_pzd
                if bal < price:
                    return Response(
                        {
                            "error": f"Недостаточно PZD (нужно {price}, на балансе {bal})",
                            "code": "insufficient_pzd",
                            "need": price,
                            "balance": bal,
                        },
                        status=402,
                    )
                buyer.pzd_balance = bal - price
                buyer.save(update_fields=["pzd_balance"])
                charged = price

            serial = ed.issued_count + 1
            gift_note = ""
            if is_gift:
                gift_note = f"От @{buyer.username}: {clean_note}" if clean_note else f"От @{buyer.username}"
            elif clean_note:
                gift_note = clean_note
            gift = AppIconGift.objects.create(
                edition=ed,
                owner=target,
                gifted_by=buyer if is_gift else None,
                serial=serial,
                source="grant" if admin_grant else ("gift" if is_gift else "buy"),
                note=gift_note[:NOTE_MAX],
                seen_at=None if (is_gift or admin_grant) else timezone.now(),
            )
            AppIconEdition.objects.filter(pk=ed.pk).update(issued_count=F("issued_count") + 1)
            gift.edition = ed

            if charged > 0:
                PzdTransaction.objects.create(
                    user=buyer,
                    amount=-charged,
                    kind="icon_gift" if is_gift else "icon_buy",
                    meta={
                        "icon_id": ed.icon_id,
                        "serial": serial,
                        **({"to_username": target.username, "to_id": str(target.id)} if is_gift else {}),
                    },
                )

            new_balance = buyer.pzd_balance or 0
            new_vibe = buyer.vibe or 0

        gift_payload = gift_json(gift)
        if charged > 0:
            _push_pzd_ws(me.id, new_balance, new_vibe, -charged)

        chat_msg = None
        if is_gift:
            notify_icon_gift(target, ed.icon_id, icon_title(ed), gift.serial if ed.edition_size else 0, gift.note)
            _push_icon_gift_ws(target.id, gift_payload)
            chat_msg = _post_icon_gift_chat_message(request, me, target, ed, gift.serial, clean_note, chat_id)
        elif admin_grant:
            _push_icon_gift_ws(target.id, gift_payload)

        return Response({
            "gift": gift_payload,
            "balance": new_balance,
            "message_id": str(chat_msg.id) if chat_msg else None,
        })
