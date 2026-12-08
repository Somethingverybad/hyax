from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from chat.account import purge_profile
from chat.models import Profile


class Command(BaseCommand):
    help = "Окончательно удаляет отключённые более 30 дней назад аккаунты и их медиа."

    def add_arguments(self, parser):
        parser.add_argument("--days", type=int, default=30, help="Через сколько дней чистить (по умолчанию 30)")
        parser.add_argument("--dry-run", action="store_true", help="Только показать список, не удалять")

    def handle(self, *args, **options):
        days = max(1, int(options["days"]))
        cutoff = timezone.now() - timedelta(days=days)
        qs = Profile.objects.filter(deactivated_at__isnull=False, deactivated_at__lte=cutoff, is_bot=False).select_related("user")
        count = qs.count()
        if options["dry_run"]:
            for p in qs:
                self.stdout.write(f"[dry-run] {p.username} (deactivated_at={p.deactivated_at.isoformat()})")
            self.stdout.write(f"Всего к удалению: {count}")
            return
        purged = 0
        for p in list(qs):
            uname = p.username
            purge_profile(p)
            purged += 1
            self.stdout.write(f"Удалён: {uname}")
        self.stdout.write(self.style.SUCCESS(f"Готово: удалено {purged}"))
