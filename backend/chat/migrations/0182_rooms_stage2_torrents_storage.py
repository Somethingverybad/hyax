import uuid
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0181_rooms_stage1_collab_memes_roles"),
    ]

    operations = [
        migrations.CreateModel(
            name="StorageNode",
            fields=[
                ("node_id", models.CharField(max_length=128, primary_key=True, serialize=False)),
                ("platform", models.CharField(blank=True, default="", max_length=32)),
                ("free_bytes", models.BigIntegerField(default=0)),
                ("total_bytes", models.BigIntegerField(default=0)),
                ("has_libtorrent", models.BooleanField(default=False)),
                ("has_s3", models.BooleanField(default=False)),
                ("active_jobs", models.PositiveSmallIntegerField(default=0)),
                ("updated_at", models.DateTimeField(db_index=True, default=django.utils.timezone.now)),
            ],
        ),
        migrations.CreateModel(
            name="RoomTorrentJob",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "source_kind",
                    models.CharField(
                        choices=[("torrent", "Торрент-файл"), ("magnet", "Magnet-ссылка")],
                        default="torrent",
                        max_length=16,
                    ),
                ),
                ("magnet_uri", models.TextField(blank=True, default="")),
                ("torrent_b64", models.TextField(blank=True, default="")),
                ("info_hash", models.CharField(blank=True, db_index=True, default="", max_length=64)),
                ("title", models.CharField(blank=True, default="", max_length=240)),
                ("selected_file_index", models.IntegerField(blank=True, null=True)),
                ("selected_file_name", models.CharField(blank=True, default="", max_length=260)),
                ("total_bytes", models.BigIntegerField(default=0)),
                ("downloaded_bytes", models.BigIntegerField(default=0)),
                ("progress", models.FloatField(default=0.0)),
                ("download_rate", models.BigIntegerField(default=0)),
                ("peers", models.PositiveIntegerField(default=0)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("awaiting_approval", "Ожидает одобрения"),
                            ("queued", "В очереди"),
                            ("fetching_meta", "Получение метаданных"),
                            ("downloading", "Скачивание"),
                            ("verifying", "Проверка видео"),
                            ("uploading", "Загрузка в хранилище"),
                            ("ready", "Готово"),
                            ("failed", "Ошибка"),
                            ("cancelled", "Отменено"),
                        ],
                        db_index=True,
                        default="queued",
                        max_length=24,
                    ),
                ),
                ("error", models.CharField(blank=True, default="", max_length=400)),
                ("play_now", models.BooleanField(default=False)),
                ("assigned_node", models.CharField(blank=True, db_index=True, default="", max_length=128)),
                ("worker_node", models.CharField(blank=True, default="", max_length=128)),
                ("heartbeat_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "approved_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="+",
                        to="chat.profile",
                    ),
                ),
                (
                    "room",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="torrent_jobs",
                        to="chat.room",
                    ),
                ),
                (
                    "submitted_by",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="room_torrent_jobs",
                        to="chat.profile",
                    ),
                ),
                (
                    "video_item",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="torrent_jobs",
                        to="chat.roomvideoitem",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
            },
        ),
    ]
