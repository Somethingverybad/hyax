import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0157_popoi_edition"),
    ]

    operations = [
        migrations.AddField(
            model_name="pet",
            name="custom_tap_sound",
            field=models.FileField(blank=True, null=True, upload_to="pet_sounds/"),
        ),
        migrations.AddField(
            model_name="pet",
            name="tap_sound",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="pets",
                to="chat.notificationsound",
            ),
        ),
    ]
