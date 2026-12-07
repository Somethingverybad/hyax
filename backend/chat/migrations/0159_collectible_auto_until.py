from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0158_pet_tap_sound"),
    ]

    operations = [
        migrations.AddField(
            model_name="collectibleseries",
            name="auto",
            field=models.CharField(default="manual", max_length=16),
        ),
        migrations.AddField(
            model_name="collectibleseries",
            name="holo_watermark",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="collectibleseries",
            name="issue_until",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
