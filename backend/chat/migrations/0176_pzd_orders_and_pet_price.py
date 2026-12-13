import uuid

import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


def set_worm_price(apps, schema_editor):
    PetEdition = apps.get_model("chat", "PetEdition")
    PetEdition.objects.filter(species="worm").update(price_pzd=10)


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0175_migrate_air_and_public_playlists_to_rooms"),
    ]

    operations = [
        migrations.AddField(
            model_name="petedition",
            name="price_pzd",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.CreateModel(
            name="PzdOrder",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("pack_id", models.CharField(max_length=32)),
                ("pzd_amount", models.PositiveIntegerField()),
                ("provider", models.CharField(default="lava", max_length=16)),
                ("contract_id", models.CharField(db_index=True, max_length=128, unique=True)),
                ("offer_id", models.CharField(blank=True, default="", max_length=128)),
                ("currency", models.CharField(default="RUB", max_length=8)),
                ("amount", models.DecimalField(blank=True, decimal_places=2, max_digits=10, null=True)),
                ("buyer_email", models.EmailField(blank=True, default="", max_length=254)),
                ("status", models.CharField(db_index=True, default="pending", max_length=24)),
                ("payment_url", models.TextField(blank=True, default="")),
                ("applied_events", models.JSONField(blank=True, default=list)),
                ("raw_webhook", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("paid_at", models.DateTimeField(blank=True, null=True)),
                ("profile", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="pzd_orders", to="chat.profile")),
            ],
            options={"ordering": ("-created_at",)},
        ),
        migrations.RunPython(set_worm_price, migrations.RunPython.noop),
    ]
