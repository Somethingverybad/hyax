"""Личные уведомления о покупке Premium и окончании разового периода."""
from datetime import timedelta
import logging
import secrets

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone

from .models import Chat, ChatParticipant, Message, PremiumOrder, Profile

logger = logging.getLogger(__name__)
BOT_NAME = "WYX_premium"
BOT_LOGIN = "wyx_premium_bot"


def premium_bot() -> Profile:
    bot = Profile.objects.filter(username=BOT_NAME, is_bot=True).first()
    if not bot:
        User = get_user_model()
        user, created = User.objects.get_or_create(username=BOT_LOGIN, defaults={"is_active": False})
        if created:
            user.set_unusable_password()
            user.save(update_fields=["password"])
        bot, _ = Profile.objects.get_or_create(user=user, defaults={
            "username": BOT_NAME, "is_bot": True, "readonly_bot": True,
            "hide_from_search": True,
            "bot_token": secrets.token_urlsafe(32),
            "bio": "Уведомления о покупках и сроке действия WYX Premium.",
        })
    fields = []
    official_avatar = (Chat.objects.filter(kind="channel", username__iexact="WYX_official")
                       .values_list("avatar_url", flat=True).first())
    if official_avatar and bot.avatar_url != official_avatar:
        bot.avatar_url = official_avatar
        fields.append("avatar_url")
    if not bot.hide_from_search:
        bot.hide_from_search = True
        fields.append("hide_from_search")
    if fields:
        bot.save(update_fields=fields)
    return bot


def _send(profile: Profile, body: str, buttons=None) -> None:
    bot = premium_bot()
    chat = (Chat.objects.filter(kind="direct", participants=bot, bot_started=True)
            .filter(participants=profile).first())
    if chat is None:
        chat = Chat.objects.create(kind="direct", is_group=False, creator=bot, bot_started=True)
        ChatParticipant.objects.create(chat=chat, user=bot)
        ChatParticipant.objects.create(chat=chat, user=profile)
    if buttons is None:
        buttons = [[{"text": "Продлить", "data": "premium:open"}]]
    message = Message.objects.create(chat=chat, sender=bot, content=body, buttons=buttons)
    Chat.objects.filter(pk=chat.pk).update(updated_at=timezone.now())
    def notify():
        try:
            from .views import _notify_new_message
            _notify_new_message(message, bot, None)
        except Exception:
            logger.exception("premium: push failed for %s", profile.pk)
    transaction.on_commit(notify)


def _notify_admins_purchase(order: PremiumOrder, date: str) -> None:
    try:
        admins = (Profile.objects.filter(Q(role="admin") | Q(user__is_superuser=True), is_bot=False)
                  .exclude(pk=order.profile_id).distinct())
        amount_str = f" · {order.amount} {order.currency}" if order.amount else ""
        admin_body = (
            f"Новая покупка WYX Premium!\n"
            f"Пользователь: @{order.profile.username}\n"
            f"Тариф: {order.periodicity}{amount_str}\n"
            f"Активен до: {date}"
        )
        for admin in admins:
            _send(admin, admin_body, buttons=[])
    except Exception:
        logger.exception("premium: admin purchase notify failed for order=%s", order.pk)


def deliver_purchase_notification(order_id) -> bool:
    with transaction.atomic():
        order = (PremiumOrder.objects.select_for_update().select_related("profile")
                 .filter(pk=order_id, status=PremiumOrder.PAID,
                         purchase_notified_at__isnull=True, entitlement_until__isnull=False).first())
        if not order:
            return False
        date = timezone.localtime(order.entitlement_until).strftime("%d.%m.%Y")
        kind = "Разовая покупка, автопродления нет." if order.periodicity == "ONE_TIME" else "Подписка оплачена."
        _send(order.profile, f"WYX Premium активирован до {date}.\n{kind}")
        _notify_admins_purchase(order, date)
        order.purchase_notified_at = timezone.now()
        order.save(update_fields=["purchase_notified_at", "updated_at"])
        return True


def deliver_pending_purchase_notifications(limit=50) -> int:
    ids = list(PremiumOrder.objects.filter(
        status=PremiumOrder.PAID, purchase_notified_at__isnull=True,
        entitlement_until__isnull=False,
    ).order_by("paid_at").values_list("pk", flat=True)[:limit])
    return sum(deliver_purchase_notification(order_id) for order_id in ids)


def deliver_due_reminders(now=None, limit=50) -> int:
    now = now or timezone.now()
    from django.db.models import Exists, OuterRef, Q
    from .models import PremiumGrant
    extended = PremiumGrant.objects.filter(profile_id=OuterRef("profile_id"), revoked_at=None).filter(
        Q(expires_at=None) | Q(expires_at__gt=OuterRef("entitlement_until")))
    due = PremiumOrder.objects.exclude(profile__role="premium").filter(~Exists(extended))
    ids = list(due.filter(
        periodicity="ONE_TIME", status=PremiumOrder.PAID,
        reminder_sent_at__isnull=True, entitlement_until__gt=now,
        entitlement_until__lte=now + timedelta(days=3),
        profile__premium_until=F("entitlement_until"),
    ).order_by("entitlement_until").values_list("pk", flat=True)[:limit])
    sent = 0
    for order_id in ids:
        with transaction.atomic():
            order = (due.select_for_update().select_related("profile")
                     .filter(pk=order_id, periodicity="ONE_TIME", status=PremiumOrder.PAID,
                             reminder_sent_at__isnull=True, entitlement_until__gt=now,
                             entitlement_until__lte=now + timedelta(days=3),
                             profile__premium_until=F("entitlement_until")).first())
            if not order:
                continue
            date = timezone.localtime(order.entitlement_until).strftime("%d.%m.%Y")
            _send(order.profile, f"WYX Premium закончится {date} — через 3 дня или раньше. Продлить можно в Профиль → WYX Premium.")
            order.reminder_sent_at = timezone.now()
            order.save(update_fields=["reminder_sent_at", "updated_at"])
            sent += 1
    return sent
