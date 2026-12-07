from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0159_collectible_auto_until"),
    ]

    operations = [
        migrations.AddField(
            model_name="collectibleseries",
            name="back_artwork_ref",
            field=models.CharField(blank=True, default="", max_length=240),
        ),
        migrations.AddField(
            model_name="collectibleseries",
            name="design",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
