from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("chat", "0206_group_room")]
    operations = [
        migrations.AddField(
            model_name="idea", name="pet_media",
            field=models.JSONField(null=True, blank=True),
        ),
    ]
