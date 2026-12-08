from django.db import migrations


def seed(apps, schema_editor):
    # Снеговик и новогодний колпак: ивентовые подарки, ручная выдача.
    PetEdition = apps.get_model("chat", "PetEdition")
    for sp in ("snowman", "acc:santa_hat"):
        PetEdition.objects.get_or_create(
            species=sp, defaults={"edition_size": 0, "auto": "manual"})


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0163_profile_chat_row_bg"),
    ]

    operations = [
        migrations.RunPython(seed, migrations.RunPython.noop),
    ]
