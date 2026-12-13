from django.db import migrations


def seed(apps, schema_editor):
    # Червяк (хип-хоп маньяк): лимитка на 100 экземпляров, только ручной выдачей.
    apps.get_model("chat", "PetEdition").objects.get_or_create(
        species="worm", defaults={"edition_size": 100, "auto": "manual"})


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0171_profile_pzd_vibe_claimed"),
    ]

    operations = [
        migrations.RunPython(seed, migrations.RunPython.noop),
    ]
