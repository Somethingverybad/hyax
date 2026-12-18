import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0189_bloodsucker_edition"),
    ]

    operations = [
        migrations.CreateModel(
            name="WyxMailbox",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("local_part", models.CharField(db_index=True, max_length=128)),
                ("domain", models.CharField(default="wyx.su", max_length=128)),
                ("display_name", models.CharField(blank=True, default="", max_length=120)),
                ("is_catch_all", models.BooleanField(db_index=True, default=False)),
                ("is_default_from", models.BooleanField(default=False)),
                ("is_active", models.BooleanField(db_index=True, default=True)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                (
                    "profile",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="wyx_mailboxes",
                        to="chat.profile",
                    ),
                ),
            ],
            options={
                "ordering": ["-is_default_from", "is_catch_all", "local_part"],
            },
        ),
        migrations.CreateModel(
            name="WyxMailMessage",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "direction",
                    models.CharField(
                        choices=[("in", "Входящее"), ("out", "Исходящее")],
                        db_index=True,
                        max_length=8,
                    ),
                ),
                ("resend_id", models.CharField(blank=True, db_index=True, default="", max_length=128)),
                ("rfc_message_id", models.CharField(blank=True, db_index=True, default="", max_length=512)),
                ("in_reply_to", models.CharField(blank=True, default="", max_length=512)),
                ("references_hdr", models.TextField(blank=True, default="")),
                ("from_email", models.CharField(blank=True, default="", max_length=320)),
                ("from_address", models.CharField(blank=True, db_index=True, default="", max_length=254)),
                ("reply_to_address", models.CharField(blank=True, default="", max_length=254)),
                ("delivered_to", models.CharField(blank=True, default="", max_length=254)),
                ("to_addresses", models.JSONField(blank=True, default=list)),
                ("cc_addresses", models.JSONField(blank=True, default=list)),
                ("subject", models.CharField(blank=True, default="", max_length=998)),
                ("text_body", models.TextField(blank=True, default="")),
                ("html_body", models.TextField(blank=True, default="")),
                ("attachments_meta", models.JSONField(blank=True, default=list)),
                ("auth_results", models.JSONField(blank=True, default=dict)),
                ("chat_messages", models.JSONField(blank=True, default=list)),
                ("created_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                (
                    "chat_message",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="wyx_mail_entries",
                        to="chat.message",
                    ),
                ),
                (
                    "mailbox",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="messages",
                        to="chat.wyxmailbox",
                    ),
                ),
                (
                    "profile",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="wyx_mail_messages",
                        to="chat.profile",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
        migrations.AddConstraint(
            model_name="wyxmailbox",
            constraint=models.UniqueConstraint(fields=("local_part", "domain"), name="uniq_wyx_mailbox_addr"),
        ),
        migrations.AddConstraint(
            model_name="wyxmailmessage",
            constraint=models.UniqueConstraint(
                condition=models.Q(("resend_id", ""), _negated=True),
                fields=("direction", "resend_id", "profile"),
                name="uniq_wyx_mail_resend_per_profile",
            ),
        ),
    ]
