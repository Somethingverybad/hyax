import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0180_message_client_meta"),
    ]

    operations = [
        migrations.AddField(
            model_name="playlist",
            name="contribute_policy",
            field=models.CharField(
                choices=[
                    ("owner", "Только владелец"),
                    ("contacts", "Контакты"),
                    ("link", "Все по ссылке"),
                ],
                default="owner",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="playlisttrack",
            name="added_by",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="added_playlist_tracks",
                to="chat.profile",
            ),
        ),
        migrations.AlterField(
            model_name="room",
            name="mode",
            field=models.CharField(
                choices=[
                    ("idle", "Ожидание"),
                    ("music", "Музыка"),
                    ("video", "Видео"),
                    ("memes", "Мемы"),
                ],
                default="idle",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="room",
            name="guest_policy",
            field=models.CharField(
                choices=[
                    ("listen", "Только слушать"),
                    ("suggest", "Предлагать"),
                    ("add", "Добавлять сразу"),
                ],
                default="suggest",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="room",
            name="video_last_played_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="room",
            name="meme_index",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="room",
            name="meme_interval",
            field=models.PositiveSmallIntegerField(default=8),
        ),
        migrations.AddField(
            model_name="room",
            name="meme_playing",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="room",
            name="meme_updated_at",
            field=models.DateTimeField(default=django.utils.timezone.now),
        ),
        migrations.CreateModel(
            name="PlaylistCollaborator",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                (
                    "added_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="+",
                        to="chat.profile",
                    ),
                ),
                (
                    "playlist",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="collaborators",
                        to="chat.playlist",
                    ),
                ),
                (
                    "profile",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="collab_playlists",
                        to="chat.profile",
                    ),
                ),
            ],
            options={
                "ordering": ["created_at"],
                "unique_together": {("playlist", "profile")},
            },
        ),
        migrations.CreateModel(
            name="RoomMember",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "role",
                    models.CharField(
                        choices=[("moderator", "Модератор"), ("dj", "DJ")],
                        default="dj",
                        max_length=16,
                    ),
                ),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                (
                    "assigned_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="+",
                        to="chat.profile",
                    ),
                ),
                (
                    "profile",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="room_memberships",
                        to="chat.profile",
                    ),
                ),
                (
                    "room",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="members",
                        to="chat.room",
                    ),
                ),
            ],
            options={
                "ordering": ["created_at"],
                "unique_together": {("room", "profile")},
            },
        ),
        migrations.CreateModel(
            name="RoomVideoItem",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("url", models.TextField()),
                ("title", models.CharField(blank=True, default="", max_length=240)),
                ("duration", models.IntegerField(default=0)),
                ("position", models.IntegerField(default=0)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("last_played_at", models.DateTimeField(blank=True, null=True)),
                (
                    "added_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="room_video_items",
                        to="chat.profile",
                    ),
                ),
                (
                    "room",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="video_queue",
                        to="chat.room",
                    ),
                ),
            ],
            options={
                "ordering": ["position", "created_at"],
            },
        ),
        migrations.CreateModel(
            name="RoomMemeItem",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("url", models.TextField()),
                ("caption", models.CharField(blank=True, default="", max_length=300)),
                ("position", models.IntegerField(default=0)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                (
                    "added_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="room_meme_items",
                        to="chat.profile",
                    ),
                ),
                (
                    "room",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="memes",
                        to="chat.room",
                    ),
                ),
            ],
            options={
                "ordering": ["position", "created_at"],
            },
        ),
        migrations.CreateModel(
            name="RoomSuggestion",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "kind",
                    models.CharField(
                        choices=[("track", "Трек"), ("video", "Видео"), ("meme", "Мем")],
                        max_length=16,
                    ),
                ),
                ("url", models.TextField()),
                ("title", models.CharField(blank=True, default="", max_length=240)),
                ("artist", models.CharField(blank=True, default="", max_length=160)),
                ("duration", models.IntegerField(default=0)),
                ("caption", models.CharField(blank=True, default="", max_length=300)),
                ("source_message_id", models.UUIDField(blank=True, null=True)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("pending", "На рассмотрении"),
                            ("approved", "Принято"),
                            ("rejected", "Отклонено"),
                        ],
                        db_index=True,
                        default="pending",
                        max_length=16,
                    ),
                ),
                ("reviewed_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                (
                    "reviewed_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="reviewed_room_suggestions",
                        to="chat.profile",
                    ),
                ),
                (
                    "room",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="suggestions",
                        to="chat.room",
                    ),
                ),
                (
                    "submitted_by",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="room_suggestions",
                        to="chat.profile",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
    ]
