"""Жалобы: приём, доставка в системный чат и состав получателей.

Жалоба не уходит в отдельную «панель модератора», которую надо не забывать
открывать. Она приходит сообщением в чат «Жалобы» — обычный чат приложения,
куда попадают все с ролью support или admin. Разбор идёт там же, где и вся
остальная переписка, и уведомление приходит так же, как обычное сообщение.

Отправитель — системный бот: у сообщений должен быть автор, а подставлять
жалобщика нельзя (в чате его имя видеть незачем, да и отвечать ему оттуда
некому).
"""
import logging
from uuid import UUID
from urllib.parse import quote

from django.urls import reverse

from django.contrib.auth.models import User

from .models import Chat, ChatParticipant, Message, Profile, Report

logger = logging.getLogger(__name__)

SYSTEM_BOT_USERNAME = "reports"
REPORTS_CHAT_NAME = "Жалобы"
SYSTEM_KIND = "system"


def system_bot():
    """Бот-отправитель системных сообщений. Владельца у него нет: он ничей."""
    bot = Profile.objects.filter(username=SYSTEM_BOT_USERNAME, is_bot=True).first()
    if bot:
        return bot
    user = User.objects.filter(username=SYSTEM_BOT_USERNAME).first()
    if not user:
        user = User.objects.create(username=SYSTEM_BOT_USERNAME, email=f"{SYSTEM_BOT_USERNAME}@bot.local", is_active=False)
        user.set_unusable_password()
        user.save()
    return Profile.objects.create(
        user=user,
        username=SYSTEM_BOT_USERNAME,
        is_bot=True,
        bio="Системный бот: присылает жалобы пользователей",
    )


BUGS_CHAT_NAME = "Баг-репорты"


def system_chat(name):
    """Системный чат с данным именем. Создаётся при первом обращении."""
    chat = Chat.objects.filter(kind=SYSTEM_KIND, name=name).first()
    if not chat:
        chat = Chat.objects.create(kind=SYSTEM_KIND, name=name, is_group=True)
    return chat


def reports_chat():
    """Системный чат «Жалобы»."""
    return system_chat(REPORTS_CHAT_NAME)


def sync_staff_membership(chat=None):
    """Состав системного чата = бот плюс все с ролью support/admin.

    Без аргумента пересобирает все системные чаты. Вызывается при выдаче роли
    и при каждой доставке: роль могли поменять в админке, и новый человек
    должен увидеть чаты без ручных действий. Тех, у кого роль забрали, убираем
    — иначе он остался бы с доступом.
    """
    if chat is None:
        for c in Chat.objects.filter(kind=SYSTEM_KIND):
            sync_staff_membership(c)
        return reports_chat()
    staff = set(
        Profile.objects.filter(role__in=[Profile.ROLE_SUPPORT, Profile.ROLE_ADMIN]).values_list("id", flat=True)
    )
    staff.add(system_bot().id)

    # У ChatParticipant участник лежит в поле user (это Profile), а его role —
    # про место в чате (owner/member), не про роль профиля. Не путать.
    current = set(ChatParticipant.objects.filter(chat=chat).values_list("user_id", flat=True))
    for pid in staff - current:
        ChatParticipant.objects.get_or_create(chat=chat, user_id=pid)
    if current - staff:
        ChatParticipant.objects.filter(chat=chat, user_id__in=list(current - staff)).delete()
    return chat


def report_target_path(report):
    """Только зарегистрированные карточки админки. Старые ID могут быть произвольными."""
    model = {
        "message": "message", "chat": "chat", "user": "profile",
        "sound_pack": "soundpack", "sticker_pack": "stickerpack", "theme": "theme",
    }.get(report.target_type)
    try:
        pk = UUID(str(report.target_id))
    except ValueError:
        return None
    return reverse(f"admin:chat_{model}_change", args=[pk]) if model else None


def _describe(report):
    who = report.reporter.username if report.reporter else "неизвестно"
    lines = [
        f"🚩 {report.get_reason_display()}",
        f"На что: {report.get_target_type_display()}",
        report.snapshot or "Объект недоступен, снимка нет",
        f"От: {who}",
    ]
    if report.target_profile:
        lines.append(f"На кого: {report.target_profile.username}")
    if report.comment:
        lines.append(f"Комментарий: {report.comment}")
    path = report_target_path(report)
    if path and report.snapshot:
        route = {"theme": "t", "sound_pack": "sp", "sticker_pack": "stp"}.get(report.target_type)
        if route:
            lines.append(f"https://wyx.su/{route}/{report.target_id}")
        elif report.target_type == "user" and report.target_profile:
            lines.append("https://wyx.su/u/" + quote(report.target_profile.username, safe=""))
        lines.append(f"Открыть в админке: https://hyax.ru{path}")
    lines.extend([f"ID объекта: {report.target_id}", f"id жалобы: {report.id}"])
    return "\n".join(lines)


def deliver_bug(bug, origin):
    """Баг-репорт — сообщением в чат «Баг-репорты». origin — базовый URL API,
    чтобы ссылки на скриншот и лог открывались из чата."""
    try:
        chat = sync_staff_membership(system_chat(BUGS_CHAT_NAME))
        meta = bug.meta or {}
        who = bug.reporter.username if bug.reporter else "неизвестно"
        lines = [
            f"🐞 Баг-репорт от {who}",
            # Веб-бандл (app_build) мог прийти по воздуху и быть новее
            # установленной сборки (native_build) — тогда видно обе.
            f"{meta.get('platform', '?')} · {meta.get('app_version', '?')} (сборка {meta.get('app_build', '?')}"
            + (f", приложение {meta['native_build']}" if meta.get('native_build') and str(meta.get('native_build')) != str(meta.get('app_build')) else "")
            + ")"
            # Сборка из Google Play: обновления только через магазин, по воздуху не приходят.
            + (" · Google Play" if meta.get("distribution") == "play" else ""),
        ]
        if meta.get("device"):
            lines.append(f"Устройство: {meta['device']}")
        if meta.get("screen"):
            lines.append(f"Экран: {meta['screen']}")
        if bug.description:
            lines.append("")
            lines.append(bug.description)
        lines.append("")
        if bug.screenshot_url:
            lines.append(f"Скриншот: {origin}{bug.screenshot_url}")
        if bug.log_url:
            lines.append(f"Лог: {origin}{bug.log_url}")
        lines.append(f"id: {bug.id}")
        return Message.objects.create(chat=chat, sender=system_bot(), content="\n".join(lines))
    except Exception:
        logger.exception("Баг-репорт %s сохранён, но не доставлен в чат", bug.id)
        return None


def _post_staff(text):
    """Сообщение в чат «Жалобы» — с пушем модераторам: жалобу надо разобрать
    в течение суток (правило App Store 1.2), молча в чате её легко пропустить."""
    from django.utils import timezone
    from .views import _notify_new_message
    chat = sync_staff_membership()
    bot = system_bot()
    m = Message.objects.create(chat=chat, sender=bot, content=text)
    Chat.objects.filter(id=chat.id).update(updated_at=timezone.now())
    try:
        _notify_new_message(m, bot, None)
    except Exception:
        logger.exception("Пуш модераторам не ушёл (сообщение %s)", m.id)
    return m


def deliver(report: Report):
    """Кладёт жалобу сообщением в чат «Жалобы» и шлёт пуш модераторам. Ошибку
    глотаем намеренно: жалоба уже сохранена в базе, и сбой доставки не должен
    возвращать пользователю ошибку отправки."""
    try:
        return _post_staff(_describe(report))
    except Exception:
        logger.exception("Жалоба %s сохранена, но не доставлена в чат", report.id)
        return None


def deliver_block(blocker: Profile, blocked: Profile):
    """Блокировка — тоже сигнал модераторам (App Store 1.2: «blocking should also
    notify the developer»): кто кого и где посмотреть."""
    try:
        return _post_staff("\n".join([
            "🚫 Блокировка",
            f"Кто: {blocker.username}",
            f"Кого: {blocked.username} (id {blocked.id})",
            "Проверьте недавние сообщения и посты — при нарушении правил удалите и заблокируйте.",
        ]))
    except Exception:
        logger.exception("Блокировка %s → %s не доставлена в чат", blocker.id, blocked.id)
        return None


# Политика конфиденциальности обещает: жалобы и баг-репорты — до 12 месяцев,
# в том числе после удаления аккаунта. Вместе с ними уходят их сообщения в
# системных чатах (там логин отправителя и описание) и файлы баг-репорта.
KEEP_REPORTS_DAYS = 365


def purge_old_reports(days=KEEP_REPORTS_DAYS):
    """Удаляет жалобы, баг-репорты и сообщения системных чатов старше days.
    Зовёт сэмплер метрик (chat/metrics.py) раз в несколько часов."""
    import os
    import shutil
    from datetime import timedelta

    from django.conf import settings
    from django.utils import timezone

    from .models import BugReport

    cutoff = timezone.now() - timedelta(days=days)
    bugs = list(BugReport.objects.filter(created_at__lt=cutoff).values_list("id", flat=True))
    for bug_id in bugs:
        shutil.rmtree(os.path.join(settings.MEDIA_ROOT, "bugreports", str(bug_id)), ignore_errors=True)
    if bugs:
        BugReport.objects.filter(id__in=bugs).delete()
    n_reports = Report.objects.filter(created_at__lt=cutoff).delete()[0]
    n_msgs = Message.objects.filter(chat__kind=SYSTEM_KIND, created_at__lt=cutoff).delete()[0]
    if bugs or n_reports or n_msgs:
        logger.info("moderation: старше %s дн. удалено — баг-репорты %s, жалобы %s, сообщения %s", days, len(bugs), n_reports, n_msgs)
    return len(bugs), n_reports, n_msgs


# ---- Блокировка ----

def blocked_ids(profile):
    """Кого этот профиль заблокировал. Их сообщения ему не показываем,
    их пуши до него не доходят — во всех точках выдачи, а не только в одной."""
    from .models import Block
    return set(Block.objects.filter(blocker=profile).values_list("blocked_id", flat=True))


def can_see_saved(owner_id, viewer_id) -> bool:
    """Видит ли viewer сохранёнки owner'а. Своё видно всегда; «все» — любому
    вошедшему, «избранные» — только из списка SavedViewer, «никто» — никому.
    Правило одно на все точки выдачи: и список в профиле, и сама картинка по
    подписанной ссылке (см. SavedImagesView, MediaSignView)."""
    from .models import Profile, SavedViewer
    if str(owner_id) == str(viewer_id):
        return True
    mode = Profile.objects.filter(id=owner_id).values_list("saved_visibility", flat=True).first()
    if mode is None or mode == "all":
        return True
    if mode == "none":
        return False
    return SavedViewer.objects.filter(owner_id=owner_id, viewer_id=viewer_id).exists()


def blocked_either_way(a_id, b_id):
    """Есть ли блокировка между двумя людьми в любую сторону: личку в таком
    случае не открываем — иначе заблокированный писал бы в пустоту, а
    заблокировавший получал бы «новый чат» от того, кого закрыл."""
    from .models import Block
    from django.db.models import Q
    return Block.objects.filter(
        Q(blocker_id=a_id, blocked_id=b_id) | Q(blocker_id=b_id, blocked_id=a_id)
    ).exists()
