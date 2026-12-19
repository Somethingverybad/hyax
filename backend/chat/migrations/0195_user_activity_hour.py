from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0194_strawberry_edition"),
    ]

    operations = [
        migrations.CreateModel(
            name="UserActivityHour",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("hour", models.DateTimeField(db_index=True)),
                ("active_minutes", models.PositiveSmallIntegerField(default=0)),
                ("connected_minutes", models.PositiveSmallIntegerField(default=0)),
                (
                    "profile",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="activity_hours",
                        to="chat.profile",
                    ),
                ),
            ],
            options={
                "indexes": [
                    models.Index(fields=["profile", "hour"], name="user_act_prof_hour_idx"),
                ],
                "constraints": [
                    models.UniqueConstraint(fields=["profile", "hour"], name="user_activity_hour_uniq"),
                ],
            },
        ),
    ]
