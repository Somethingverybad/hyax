from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone
import uuid


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0192_profile_wyx_mail_max_boxes"),
    ]

    operations = [
        migrations.AddField(
            model_name="pet",
            name="follow_owner",
            field=models.BooleanField(db_default=False, default=False),
        ),
        migrations.AddField(
            model_name="pet",
            name="last_chat",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="+",
                to="chat.chat",
            ),
        ),
        migrations.AddField(
            model_name="pet",
            name="last_chat_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="pet",
            name="rpg_level",
            field=models.PositiveIntegerField(db_default=1, default=1),
        ),
        migrations.AddField(
            model_name="pet",
            name="xp",
            field=models.PositiveIntegerField(db_default=0, default=0),
        ),
        migrations.AddField(
            model_name="pet",
            name="bag_tier",
            field=models.PositiveSmallIntegerField(db_default=0, default=0),
        ),
        migrations.AddField(
            model_name="pet",
            name="pockets",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name="pet",
            name="equipment",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="pet",
            name="bond",
            field=models.PositiveSmallIntegerField(db_default=40, default=40),
        ),
        migrations.AddField(
            model_name="pet",
            name="expeditions_completed",
            field=models.PositiveIntegerField(db_default=0, default=0),
        ),
        migrations.AddField(
            model_name="pet",
            name="auto_expeditions_day",
            field=models.CharField(blank=True, default="", max_length=8),
        ),
        migrations.AddField(
            model_name="pet",
            name="auto_expeditions_count",
            field=models.PositiveSmallIntegerField(db_default=0, default=0),
        ),
        migrations.AddField(
            model_name="pet",
            name="manual_expeditions_day",
            field=models.CharField(blank=True, default="", max_length=8),
        ),
        migrations.AddField(
            model_name="pet",
            name="manual_expeditions_count",
            field=models.PositiveSmallIntegerField(db_default=0, default=0),
        ),
        migrations.AddField(
            model_name="pet",
            name="last_hunger_raid_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="pet",
            name="pzd_week_key",
            field=models.CharField(blank=True, default="", max_length=10),
        ),
        migrations.AddField(
            model_name="pet",
            name="pzd_week_earned",
            field=models.PositiveSmallIntegerField(db_default=0, default=0),
        ),
        migrations.AddField(
            model_name="pet",
            name="rpg_push_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.CreateModel(
            name="PetExpedition",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "kind",
                    models.CharField(
                        choices=[("normal", "Обычный поход"), ("hunger", "Голодный промысел")],
                        db_index=True,
                        default="normal",
                        max_length=16,
                    ),
                ),
                ("trigger", models.CharField(default="auto", max_length=16)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("active", "В пути"),
                            ("completed", "Завершён"),
                            ("recalled", "Отозван хозяином"),
                        ],
                        db_index=True,
                        default="active",
                        max_length=16,
                    ),
                ),
                ("location_id", models.CharField(default="dump", max_length=32)),
                ("started_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("ends_at", models.DateTimeField(db_index=True)),
                ("finished_at", models.DateTimeField(blank=True, null=True)),
                ("next_step_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("steps_done", models.PositiveSmallIntegerField(default=0)),
                ("luck_bonus", models.FloatField(default=0.0)),
                ("parcel_count", models.PositiveSmallIntegerField(default=0)),
                ("letter_count", models.PositiveSmallIntegerField(default=0)),
                ("xp_earned", models.PositiveIntegerField(default=0)),
                ("encountered_pets", models.JSONField(blank=True, default=list)),
                ("loot_summary", models.JSONField(blank=True, default=list)),
                ("hunger_found_food", models.BooleanField(default=False)),
                (
                    "pet",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="expeditions",
                        to="chat.pet",
                    ),
                ),
            ],
            options={
                "ordering": ("-started_at",),
            },
        ),
        migrations.AddIndex(
            model_name="petexpedition",
            index=models.Index(fields=["pet", "status", "-started_at"], name="petexp_pet_status_idx"),
        ),
        migrations.AddIndex(
            model_name="petexpedition",
            index=models.Index(fields=["status", "ends_at"], name="petexp_status_ends_idx"),
        ),
        migrations.CreateModel(
            name="PetDiaryEntry",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("kind", models.CharField(db_index=True, default="event", max_length=24)),
                ("species", models.CharField(default="cat", max_length=24)),
                ("location_id", models.CharField(blank=True, default="", max_length=32)),
                ("text", models.TextField()),
                ("texts", models.JSONField(blank=True, default=dict)),
                ("meta", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                (
                    "expedition",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="entries",
                        to="chat.petexpedition",
                    ),
                ),
                (
                    "pet",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="diary_entries",
                        to="chat.pet",
                    ),
                ),
            ],
            options={
                "ordering": ("-created_at",),
            },
        ),
        migrations.AddIndex(
            model_name="petdiaryentry",
            index=models.Index(fields=["pet", "-created_at"], name="petdiary_pet_created_idx"),
        ),
    ]
