from django.db import migrations


def seed(apps, schema_editor):
    # Попои: 100 экземпляров, ручная выдача админом или за события.
    apps.get_model("chat", "PetEdition").objects.get_or_create(
        species="popoi", defaults={"edition_size": 100, "auto": "manual"})


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0156_premiumorder_entitlement_until_and_more"),
    ]

    operations = [
        migrations.RunPython(seed, migrations.RunPython.noop),
    ]
