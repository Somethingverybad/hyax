import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0173_vpn_node_agent_and_samples"),
    ]

    operations = [
        migrations.CreateModel(
            name="Room",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("name", models.CharField(max_length=120)),
                ("cover_url", models.CharField(blank=True, default="", max_length=500)),
                ("visibility", models.CharField(choices=[("public", "Для всех"), ("contacts", "Для контактов"), ("link", "По ссылке")], default="contacts", max_length=16)),
                ("password_hash", models.CharField(blank=True, default="", max_length=255)),
                ("password_version", models.PositiveIntegerField(default=1)),
                ("mode", models.CharField(choices=[("idle", "Ожидание"), ("music", "Музыка"), ("video", "Видео")], default="idle", max_length=16)),
                ("anchor_position", models.IntegerField(default=0)),
                ("anchor_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("paused_at", models.DateTimeField(blank=True, null=True)),
                ("shuffle", models.BooleanField(default=False)),
                ("shuffle_order", models.JSONField(blank=True, null=True)),
                ("video_name", models.CharField(blank=True, default="", max_length=255)),
                ("video_size", models.BigIntegerField(default=0)),
                ("video_duration", models.FloatField(default=0.0)),
                ("video_position", models.FloatField(default=0.0)),
                ("video_playing", models.BooleanField(default=False)),
                ("video_updated_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("legacy_station_id", models.UUIDField(blank=True, db_index=True, null=True)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("anchor_track", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to="chat.playlisttrack")),
                ("channel", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="rooms", to="chat.chat")),
                ("owner", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="rooms", to="chat.profile")),
                ("playlist", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="rooms", to="chat.playlist")),
            ],
        ),
        migrations.CreateModel(
            name="RoomAccess",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("password_version", models.PositiveIntegerField(default=1)),
                ("unlocked_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("profile", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="room_accesses", to="chat.profile")),
                ("room", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="accesses", to="chat.room")),
            ],
            options={
                "unique_together": {("room", "profile")},
            },
        ),
        migrations.CreateModel(
            name="RoomBan",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("banned_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to="chat.profile")),
                ("profile", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="room_bans", to="chat.profile")),
                ("room", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="bans", to="chat.room")),
            ],
            options={
                "unique_together": {("room", "profile")},
            },
        ),
        migrations.CreateModel(
            name="RoomMessage",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("text", models.CharField(max_length=500)),
                ("created_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("room", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="messages", to="chat.room")),
                ("sender", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="+", to="chat.profile")),
            ],
            options={
                "ordering": ("created_at",),
            },
        ),
        migrations.CreateModel(
            name="RoomParticipant",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("video_ready", models.BooleanField(default=False)),
                ("video_file_name", models.CharField(blank=True, default="", max_length=255)),
                ("video_file_size", models.BigIntegerField(default=0)),
                ("seen_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
                ("profile", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="+", to="chat.profile")),
                ("room", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="participants", to="chat.room")),
            ],
            options={
                "unique_together": {("room", "profile")},
            },
        ),
    ]
