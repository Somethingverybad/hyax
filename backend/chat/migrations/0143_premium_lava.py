import uuid

import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0142_vpndirectshare"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="premium_until",
            field=models.DateTimeField(blank=True, db_index=True, null=True),
        ),
        migrations.CreateModel(
            name="PremiumOrder",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("provider", models.CharField(default="lava", max_length=16)),
                ("contract_id", models.CharField(db_index=True, max_length=128, unique=True)),
                ("parent_contract_id", models.CharField(blank=True, db_index=True, default="", max_length=128)),
                ("offer_id", models.CharField(blank=True, default="", max_length=128)),
                ("periodicity", models.CharField(default="MONTHLY", max_length=32)),
                ("currency", models.CharField(default="RUB", max_length=8)),
                ("amount", models.DecimalField(blank=True, decimal_places=2, max_digits=10, null=True)),
                ("buyer_email", models.EmailField(blank=True, default="", max_length=254)),
                ("status", models.CharField(db_index=True, default="pending", max_length=24)),
                ("payment_url", models.TextField(blank=True, default="")),
                ("applied_events", models.JSONField(blank=True, default=list)),
                ("last_event", models.CharField(blank=True, default="", max_length=64)),
                ("raw_webhook", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("paid_at", models.DateTimeField(blank=True, null=True)),
                ("profile", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="premium_orders", to="chat.profile")),
            ],
            options={"ordering": ("-created_at",)},
        ),
    ]
