import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


def seed_icon_editions(apps, schema_editor):
    AppIconEdition = apps.get_model("chat", "AppIconEdition")
    # Пока нативное обновление с иконками не вышло в публичный релиз App Store,
    # обе иконки держим в режиме auto="manual" (никому автоматически не рассылаем).
    # После релиза 1.1.55 в App Store у "dark-glass" можно переключить auto="premium".
    defaults = [
        ("dark-glass", "Тёмное стекло", "manual", 0),
        ("new-year", "Новогодняя", "manual", 0),
    ]
    for icon_id, title, auto_mode, price_pzd in defaults:
        AppIconEdition.objects.get_or_create(
            icon_id=icon_id,
            defaults={
                "title": title,
                "edition_size": 0,
                "issued_count": 0,
                "price_pzd": price_pzd,
                "auto": auto_mode,
                "active": True,
            },
        )


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0184_mark_legacy_collectibles_seen"),
    ]

    operations = [
        migrations.CreateModel(
            name="AppIconEdition",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("icon_id", models.CharField(max_length=32, unique=True)),
                ("title", models.CharField(default="", max_length=64)),
                ("edition_size", models.PositiveIntegerField(default=0)),
                ("issued_count", models.PositiveIntegerField(default=0)),
                ("price_pzd", models.PositiveIntegerField(default=0)),
                ("auto", models.CharField(default="manual", max_length=16)),
                ("active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
            ],
        ),
        migrations.CreateModel(
            name="AppIconGift",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("serial", models.PositiveIntegerField(default=0)),
                ("source", models.CharField(default="grant", max_length=16)),
                ("note", models.CharField(blank=True, default="", max_length=300)),
                ("issued_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("seen_at", models.DateTimeField(blank=True, null=True)),
                ("edition", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="gifts", to="chat.appiconedition")),
                ("gifted_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="icon_gifts_sent", to="chat.profile")),
                ("owner", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="icon_gifts", to="chat.profile")),
            ],
            options={
                "ordering": ("-issued_at",),
                "constraints": [
                    models.UniqueConstraint(fields=("edition", "owner"), name="unique_app_icon_gift_owner"),
                ],
            },
        ),
        migrations.RunPython(seed_icon_editions, migrations.RunPython.noop),
    ]
