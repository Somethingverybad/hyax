from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0178_gift_counters_and_vibe_title"),
    ]

    operations = [
        migrations.AddField(
            model_name="device",
            name="app_build",
            field=models.PositiveIntegerField(db_index=True, default=0),
        ),
        migrations.AddField(
            model_name="device",
            name="native_build",
            field=models.CharField(blank=True, default="", max_length=32),
        ),
        migrations.AddField(
            model_name="device",
            name="ota_channel",
            field=models.CharField(blank=True, default="", max_length=16),
        ),
        migrations.AddField(
            model_name="device",
            name="build_reported_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
