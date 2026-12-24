from django.core.management.base import BaseCommand, CommandError
from chat.models import ChatAction


class Command(BaseCommand):
    help = "Register the test OTA Mog action and sync its localized captions."

    def handle(self, **options):
        captions = {"verb": "могает", "name": "Могнуть", "name_en": "Mog", "name_ko": "모깅"}
        for lang, template in {
            "ru": "@{who} могает @{whom}",
            "en": "@{who} mogs @{whom}",
            "ko": "@{who} 님이 @{whom} 님을 압도해요",
        }.items():
            for suffix in ("_self", "_you", ""):
                if lang != "ru" or suffix:
                    captions[f"phrase_{lang}{suffix}"] = template
        action, created = ChatAction.objects.get_or_create(slug="mog", defaults={
            **captions, "emoji": "🗿", "premium": True, "fx": "pop",
        })
        if not action.premium or not action.is_active or action.solo or action.fx != "pop":
            raise CommandError("Existing mog action has incompatible settings")
        if not created:
            ChatAction.objects.filter(pk=action.pk).update(**captions)
        self.stdout.write("Mog created" if created else "Mog captions synced")
