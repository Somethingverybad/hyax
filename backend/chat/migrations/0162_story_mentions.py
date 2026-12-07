from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("chat", "0161_collectible_font"),
    ]

    operations = [
        migrations.AddField(
            model_name="story",
            name="mentions",
            field=models.JSONField(blank=True, default=list),
        ),
    ]
