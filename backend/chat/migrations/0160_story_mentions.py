from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("chat", "0159_collectible_auto_until"),
    ]

    operations = [
        migrations.AddField(
            model_name="story",
            name="mentions",
            field=models.JSONField(blank=True, default=list),
        ),
    ]
