from django.db import migrations


def migrate_to_rooms(apps, schema_editor):
    Station = apps.get_model("chat", "Station")
    Playlist = apps.get_model("chat", "Playlist")
    PlaylistTrack = apps.get_model("chat", "PlaylistTrack")
    Room = apps.get_model("chat", "Room")

    seen_playlists = set()

    # 1. Активные эфиры (Station) переносим в Room в режиме music, сохраняя расписание и legacy_station_id.
    for st in Station.objects.select_related("playlist", "channel", "owner").all():
        seen_playlists.add(st.playlist_id)
        name = (st.channel.name if st.channel_id else st.playlist.name) or "Комната"
        cover = (st.playlist.cover_url or "") if st.playlist_id else ""
        Room.objects.create(
            owner_id=st.owner_id,
            channel_id=st.channel_id,
            name=name[:120],
            cover_url=cover[:500],
            visibility="contacts",
            mode="music",
            playlist_id=st.playlist_id,
            anchor_track_id=st.anchor_track_id,
            anchor_position=st.anchor_position,
            anchor_at=st.anchor_at,
            paused_at=st.paused_at,
            shuffle=st.shuffle,
            shuffle_order=st.shuffle_order,
            legacy_station_id=st.id,
        )

    # 2. Публичные плейлисты (is_public=True), для которых ещё нет комнаты,
    #    переносим в Room в режиме music на паузе с первого трека (если есть треки).
    for pl in Playlist.objects.filter(is_public=True).exclude(id__in=seen_playlists):
        first_track = PlaylistTrack.objects.filter(playlist_id=pl.id).order_by("position", "added_at").first()
        if not first_track:
            continue
        Room.objects.create(
            owner_id=pl.owner_id,
            name=(pl.name or "Комната")[:120],
            cover_url=(pl.cover_url or "")[:500],
            visibility="contacts",
            mode="music",
            playlist_id=pl.id,
            anchor_track_id=first_track.id,
            anchor_position=first_track.position,
            anchor_at=pl.created_at,
            paused_at=pl.created_at,
        )


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0173_rooms"),
    ]

    operations = [
        migrations.RunPython(migrate_to_rooms, migrations.RunPython.noop),
    ]
