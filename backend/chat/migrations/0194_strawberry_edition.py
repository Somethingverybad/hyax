from django.db import migrations


def seed_strawberry(apps, schema_editor):
    # Клубничная фея (Страв / Берри): платный питомец без лимита тиража за 20 PZD.
    PetEdition = apps.get_model("chat", "PetEdition")
    PetEdition.objects.update_or_create(
        species="strawberry",
        defaults={
            "edition_size": 0,
            "auto": "manual",
            "price_pzd": 20,
            "active": True,
        },
    )


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0193_pet_zero_rpg"),
    ]

    operations = [
        migrations.RunPython(seed_strawberry, migrations.RunPython.noop),
    ]
