from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0179_device_build_metrics"),
    ]

    operations = [
        migrations.AddField(
            model_name="message",
            name="client_id",
            field=models.CharField(blank=True, max_length=64, null=True),
        ),
        migrations.AddField(
            model_name="message",
            name="client_sent_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddConstraint(
            model_name="message",
            constraint=models.UniqueConstraint(
                condition=models.Q(("client_id__isnull", False)),
                fields=("chat", "sender", "client_id"),
                name="msg_chat_sender_client_id_uniq",
            ),
        ),
    ]
