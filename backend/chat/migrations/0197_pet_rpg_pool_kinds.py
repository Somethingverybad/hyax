from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0196_pet_rpg_pool"),
    ]

    operations = [
        migrations.AlterField(
            model_name="petrpgpoolentry",
            name="kind",
            field=models.CharField(
                choices=[
                    ("thought", "Мысль"),
                    ("location", "Локация"),
                    ("monster", "Монстр"),
                    ("event", "Событие"),
                    ("item", "Предмет"),
                ],
                db_index=True,
                max_length=16,
            ),
        ),
        migrations.AlterField(
            model_name="petrpgpoolentry",
            name="source",
            field=models.CharField(default="studio", max_length=24),
        ),
    ]
