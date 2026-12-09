from django.db import migrations


def seed(apps, schema_editor):
    # Ёлка: ивентовый подарочный питомец, ручная выдача.
    apps.get_model("chat", "PetEdition").objects.get_or_create(
        species="tree", defaults={"edition_size": 0, "auto": "manual"})


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0167_collectible_card_seen"),
    ]

    operations = [
        migrations.RunPython(seed, migrations.RunPython.noop),
    ]
