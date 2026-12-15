from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0182_rooms_stage2_torrents_storage"),
    ]

    operations = [
        migrations.AddField(
            model_name="room",
            name="video_subtitle_url",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="roomvideoitem",
            name="subtitle_url",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="storagenode",
            name="has_ytdlp",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="roomtorrentjob",
            name="source_url",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AlterField(
            model_name="roomtorrentjob",
            name="source_kind",
            field=models.CharField(
                choices=[
                    ("torrent", "Торрент-файл"),
                    ("magnet", "Magnet-ссылка"),
                    ("url", "Ссылка на видео"),
                ],
                default="torrent",
                max_length=16,
            ),
        ),
    ]
