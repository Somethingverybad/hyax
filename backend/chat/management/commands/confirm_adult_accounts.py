from django.core.management.base import BaseCommand

from chat.age_verify import confirm_non_review_accounts


class Command(BaseCommand):
    help = "Подтверждает возраст (allow_adult=True) всем живым аккаунтам, кроме ревью-аккаунтов сторов."

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Только показать список аккаунтов без записи в БД.",
        )

    def handle(self, *args, **options):
        dry_run = bool(options.get("dry_run"))
        res = confirm_non_review_accounts(dry_run=dry_run)
        prefix = "[DRY-RUN] " if dry_run else ""
        self.stdout.write(
            f"{prefix}Подтверждено аккаунтов: {res['confirmed_count']}"
        )
        if res["confirmed_usernames"]:
            self.stdout.write("  + " + ", ".join(f"@{u}" for u in res["confirmed_usernames"]))
        self.stdout.write(
            f"{prefix}Оставлены в режиме 4+ (ревью-аккаунты): {len(res['skipped_reviews'])}"
            + (f" ({', '.join('@' + u for u in res['skipped_reviews'])})" if res["skipped_reviews"] else "")
        )
        if res["reset_reviews"]:
            self.stdout.write(
                self.style.WARNING(
                    f"{prefix}Сброшен allow_adult=False у ревью-аккаунтов: {', '.join('@' + u for u in res['reset_reviews'])}"
                )
            )
