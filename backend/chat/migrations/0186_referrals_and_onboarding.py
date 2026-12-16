import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0185_app_icon_gifts"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="onboarding_done",
            field=models.BooleanField(db_default=True, default=True),
        ),
        migrations.AddField(
            model_name="profile",
            name="referral_code",
            field=models.CharField(blank=True, db_index=True, max_length=16, null=True, unique=True),
        ),
        migrations.CreateModel(
            name="ReferralClick",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("ip", models.CharField(db_index=True, max_length=64)),
                ("os_family", models.CharField(db_index=True, default="", max_length=16)),
                ("ua_hint", models.CharField(blank=True, default="", max_length=200)),
                ("created_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("expires_at", models.DateTimeField(db_index=True)),
                ("consumed_at", models.DateTimeField(blank=True, null=True)),
                ("consumed_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to="chat.profile")),
                ("inviter", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="referral_clicks", to="chat.profile")),
            ],
            options={
                "ordering": ("-created_at",),
            },
        ),
        migrations.CreateModel(
            name="Referral",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("source", models.CharField(default="link", max_length=16)),
                ("points", models.PositiveIntegerField(default=500)),
                ("ip", models.CharField(blank=True, default="", max_length=64)),
                ("created_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("invitee", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name="referral_received", to="chat.profile")),
                ("inviter", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="referrals_sent", to="chat.profile")),
            ],
            options={
                "ordering": ("-created_at",),
            },
        ),
    ]
