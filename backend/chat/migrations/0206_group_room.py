from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('chat', '0205_postcomment_edited_at')]
    operations = [
        migrations.AddField(
            model_name="room", name="group_chat",
            field=models.OneToOneField("chat.Chat", on_delete=models.CASCADE,
                                       null=True, blank=True, related_name="group_room"),
        ),
    ]
