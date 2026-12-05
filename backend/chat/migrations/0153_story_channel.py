from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("chat", "0152_message_video_parallelogram")]

    operations = [
        migrations.AddField(
            model_name="story",
            name="channel",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="stories", to="chat.chat"),
        ),
    ]
