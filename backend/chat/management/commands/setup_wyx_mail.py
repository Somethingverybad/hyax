"""Настройка системного бота «Почта WYX» и выдача ящиков @wyx.su пользователям."""
from django.core.management.base import BaseCommand, CommandError

from chat.models import Profile, WyxMailbox
from chat.wyx_mail import (
    LOCAL_PART_RE,
    MAIL_DOMAIN,
    RESERVED_LOCALS,
    _bot_send,
    _help_text,
    mail_bot,
    mail_chat,
    sync_recent_resend_inbox,
)


class Command(BaseCommand):
    help = "Создаёт бота «Почта WYX», привязывает ящик @wyx.su (и опционально catch-all) пользователю и шлёт приветствие."

    def add_arguments(self, parser):
        parser.add_argument("--user", required=True, help="Ник пользователя WYX (например, EvilTree)")
        parser.add_argument("--address", default="", help="Локальная часть ящика (по умолчанию — ник в нижнем регистре)")
        parser.add_argument("--display-name", default="", help="Имя отправителя (по умолчанию — ник профиля)")
        parser.add_argument("--catch-all", action="store_true", help="Направить пользователю также все свободные *@wyx.su")
        parser.add_argument("--welcome", action="store_true", help="Отправить приветственное сообщение от бота «Почта WYX»")
        parser.add_argument("--sync-existing", action="store_true", help="Подтянуть уже лежащие во входящих Resend письма")

    def handle(self, *args, **opts):
        uname = opts["user"].strip().lstrip("@")
        profile = Profile.objects.filter(username__iexact=uname, is_bot=False).first()
        if not profile:
            raise CommandError(f"Профиль @{uname} не найден")

        local = (opts["address"] or profile.username).strip().lower()
        if "@" in local:
            local = local.split("@", 1)[0]
        if local in RESERVED_LOCALS or not LOCAL_PART_RE.match(local):
            raise CommandError(f"Недопустимый адрес ящика: {local}@{MAIL_DOMAIN}")

        disp = (opts["display_name"] or profile.username).strip()[:120]

        WyxMailbox.objects.filter(profile=profile, domain=MAIL_DOMAIN).update(is_default_from=False)
        mb, created = WyxMailbox.objects.update_or_create(
            local_part=local,
            domain=MAIL_DOMAIN,
            defaults={
                "profile": profile,
                "display_name": disp,
                "is_catch_all": False,
                "is_default_from": True,
                "is_active": True,
            },
        )
        self.stdout.write(self.style.SUCCESS(f"{'Создан' if created else 'Обновлён'} ящик {mb.address} -> @{profile.username}"))

        if opts["catch_all"]:
            ca, ca_created = WyxMailbox.objects.update_or_create(
                local_part="*",
                domain=MAIL_DOMAIN,
                defaults={
                    "profile": profile,
                    "display_name": disp,
                    "is_catch_all": True,
                    "is_default_from": False,
                    "is_active": True,
                },
            )
            self.stdout.write(self.style.SUCCESS(f"{'Включён' if ca_created else 'Обновлён'} catch-all *@{MAIL_DOMAIN} -> @{profile.username}"))

        if opts["welcome"]:
            bot = mail_bot()
            mail_chat(profile, bot)
            _bot_send(profile, _help_text(profile))
            self.stdout.write(self.style.SUCCESS(f"Отправлено приветствие от «{bot.username}» пользователю @{profile.username}"))

        if opts["sync_existing"]:
            cnt = sync_recent_resend_inbox(25)
            self.stdout.write(self.style.SUCCESS(f"Синхронизировано существующих писем из Resend: {cnt}"))
