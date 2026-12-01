import uuid

import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


def seed(apps, schema_editor):
    # Миса-Миса: 100 экземпляров, сама приходит подписчикам WYX Premium.
    apps.get_model("chat", "PetEdition").objects.get_or_create(
        species="misa", defaults={"edition_size": 100, "auto": "premium"})


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0147_collectible_card_back"),
    ]

    operations = [
        migrations.CreateModel(
            name="PetEdition",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("species", models.CharField(max_length=24, unique=True)),
                ("edition_size", models.PositiveIntegerField(default=100)),
                ("issued_count", models.PositiveIntegerField(default=0)),
                ("auto", models.CharField(default="manual", max_length=16)),
                ("active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
            ],
        ),
        migrations.CreateModel(
            name="PetUnlock",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("serial", models.PositiveIntegerField()),
                ("source", models.CharField(default="grant", max_length=16)),
                ("note", models.CharField(blank=True, default="", max_length=300)),
                ("issued_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("seen_at", models.DateTimeField(blank=True, null=True)),
                ("edition", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="copies", to="chat.petedition")),
                ("owner", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="pet_unlocks", to="chat.profile")),
            ],
            options={"ordering": ("-issued_at",)},
        ),
        migrations.AddConstraint(
            model_name="petunlock",
            constraint=models.UniqueConstraint(fields=("edition", "owner"), name="unique_pet_unlock_owner"),
        ),
        migrations.AddConstraint(
            model_name="petunlock",
            constraint=models.UniqueConstraint(fields=("edition", "serial"), name="unique_pet_unlock_serial"),
        ),
        migrations.RunPython(seed, migrations.RunPython.noop),
    ]
