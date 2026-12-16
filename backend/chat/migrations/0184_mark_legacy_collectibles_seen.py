from django.db import migrations, models


def mark_legacy_cards_seen(apps, schema_editor):
    CollectibleCard = apps.get_model("chat", "CollectibleCard")
    CollectibleCard.objects.filter(seen_revision__isnull=True).update(
        seen_revision=models.F("reveal_revision")
    )


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0183_rooms_stage3_subs_url_queue"),
    ]

    operations = [
        migrations.RunPython(mark_legacy_cards_seen, migrations.RunPython.noop),
    ]
