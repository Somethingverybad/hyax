from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from chat.models import ChatAction


# The wire format stays a regular targeted action. Only test clients map slugs to local scenes.
EDITS = [
    ("gigachad", "🗿", "Gigachad", "признаёт {whom} гигачадом", "Gigachad", "crowns {whom} a Gigachad", "기가채드", "{whom} 님을 기가채드로 인정해요"),
    ("mewing", "🤫", "Мьюинг", "показывает {whom} мьюинг", "Mewing", "shows {whom} how to mew", "뮤잉", "{whom} 님에게 뮤잉을 보여 줘요"),
    ("sigma", "👑", "Сигма", "присваивает {whom} титул сигмы", "Sigma", "names {whom} a sigma", "시그마", "{whom} 님에게 시그마 칭호를 줘요"),
    ("farm", "🌀", "Aura Farm", "прокачивает ауру {whom}", "Aura Farm", "boosts {whom}’s aura", "아우라 충전", "{whom} 님의 아우라를 충전해요"),
    ("minus", "🥀", "Минус аура", "обнуляет ауру {whom}", "Minus Aura", "drains {whom}’s aura", "아우라 차감", "{whom} 님의 아우라를 흡수해요"),
    ("overdrive", "⚡", "Overdrive", "заряжает {whom} молнией", "Overdrive", "supercharges {whom}", "오버드라이브", "{whom} 님에게 번개의 힘을 줘요"),
    ("cold", "🧊", "Заморозить", "замораживает {whom}", "Cold", "freezes {whom}", "얼리기", "{whom} 님을 얼려요"),
    ("nuke", "☢️", "Nuke", "устраивает для {whom} ядерный взрыв", "Nuke", "sets off a blast for {whom}", "핵폭발", "{whom} 님에게 폭발 이펙트를 보내요"),
    ("check", "🗿", "Chad Check", "проверяет {whom} на гигачадство", "Chad Check", "runs a Chad Check on {whom}", "채드 테스트", "{whom} 님의 기가채드력을 측정해요"),
    ("cooked", "💀", "Прожарить", "прожаривает {whom}", "Cooked", "roasts {whom}", "로스팅", "{whom} 님을 제대로 구워요"),
    ("ascend", "🌌", "Вознести", "возносит {whom} к звёздам", "Ascend", "sends {whom} to the stars", "승천", "{whom} 님을 별까지 올려 보내요"),
    ("cinema", "🎬", "Absolute Cinema", "аплодирует {whom} стоя", "Absolute Cinema", "gives {whom} a standing ovation", "앱솔루트 시네마", "{whom} 님에게 기립 박수를 보내요"),
]


# Legacy Russian third-person text, search and previews append the nickname last.
VERBS = {
    "gigachad": "посвящает в гигачады",
    "mewing": "показывает мьюинг для",
    "sigma": "присваивает титул сигмы для",
    "overdrive": "заряжает молнией",
    "nuke": "устраивает ядерный взрыв для",
    "check": "запускает Chad Check для",
    "ascend": "возносит к звёздам",
    "cinema": "стоя аплодирует",
}


class Command(BaseCommand):
    help = "Register Premium test scenes with legacy pop fallback"

    @transaction.atomic
    def handle(self, **options):
        for key, emoji, name, ru, en_name, en, ko_name, ko in EDITS:
            fields = dict(name=name, name_en=en_name, name_ko=ko_name, emoji=emoji,
                          verb=VERBS.get(key, ru.removesuffix(" {whom}")), premium=True, fx="pop")
            for lang, line in (("ru", ru), ("en", en), ("ko", ko)):
                template = ("@{who} 님이 " if lang == "ko" else "@{who} ") + line.replace("{whom}", "@{whom}")
                for suffix in ("_self", "_you", ""):
                    if lang != "ru" or suffix:
                        fields[f"phrase_{lang}{suffix}"] = template
            action, _ = ChatAction.objects.get_or_create(slug="edit-" + key, defaults=fields)
            if not action.premium or action.fx != "pop" or action.solo:
                raise CommandError(f"Incompatible action {action.slug}")
        self.stdout.write(f"{len(EDITS)} Premium actions registered")
