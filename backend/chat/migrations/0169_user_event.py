import uuid
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0168_tree_edition"),
    ]

    operations = [
        migrations.CreateModel(
            name="UserEvent",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("kind", models.CharField(db_index=True, max_length=40)),
                ("payload", models.JSONField(blank=True, default=dict)),
                ("seen_devices", models.JSONField(blank=True, default=list)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                ("acked_at", models.DateTimeField(blank=True, db_index=True, null=True)),
                ("acked_device", models.CharField(blank=True, default="", max_length=120)),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="system_events",
                        to="chat.profile",
                    ),
                ),
            ],
            options={
                "ordering": ("created_at",),
            },
        ),
    ]
