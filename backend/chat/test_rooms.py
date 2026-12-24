from datetime import timedelta
import uuid

from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.tokens import AccessToken

from chat.models import (
    Chat,
    ChatParticipant,
    Playlist,
    PlaylistTrack,
    Profile,
    Room,
    RoomAccess,
    RoomBan,
    RoomMessage,
    RoomParticipant,
    Station,
)
from chat.routing import websocket_urlpatterns
from channels.routing import URLRouter

User = get_user_model()


def _make_user(username):
    u = User.objects.create_user(username=username, password="pw")
    p = Profile.objects.create(user=u, username=username)
    return u, p


class RoomsApiTests(APITestCase):
    def setUp(self):
        self.u_owner, self.owner = _make_user("room_owner")
        self.u_friend, self.friend = _make_user("room_friend")
        self.u_stranger, self.stranger = _make_user("room_stranger")

        self.dm = Chat.objects.create(kind="direct", name="")
        ChatParticipant.objects.create(chat=self.dm, user=self.owner)
        ChatParticipant.objects.create(chat=self.dm, user=self.friend)

        self.pl = Playlist.objects.create(owner=self.owner, name="Mix")
        self.t1 = PlaylistTrack.objects.create(
            playlist=self.pl,
            title="Track 1",
            artist="Artist 1",
            file_url="/media/a1.mp3",
            duration=120.0,
            position=1,
        )
        self.t2 = PlaylistTrack.objects.create(
            playlist=self.pl,
            title="Track 2",
            artist="Artist 2",
            file_url="/media/a2.mp3",
            duration=180.0,
            position=2,
        )

        self.c_owner = APIClient()
        self.c_owner.force_authenticate(user=self.u_owner)
        self.c_friend = APIClient()
        self.c_friend.force_authenticate(user=self.u_friend)
        self.c_stranger = APIClient()
        self.c_stranger.force_authenticate(user=self.u_stranger)

    def test_visibility_and_password_unlock_and_re_lock(self):
        r = self.c_owner.post(
            "/api/rooms/",
            {"name": "Чилл-зона", "visibility": "contacts", "password": "secret"},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        room_id = r.data["room"]["id"]
        self.assertTrue(r.data["room"]["has_password"])
        self.assertTrue(r.data["room"]["unlocked"])

        # Friend sees in list; stranger does not
        res_f = self.c_friend.get("/api/rooms/")
        self.assertEqual([x["id"] for x in res_f.data["rooms"]], [room_id])
        res_s = self.c_stranger.get("/api/rooms/")
        self.assertEqual(res_s.data["rooms"], [])

        # Locked state hides details for friend before unlock
        det_locked = self.c_friend.get(f"/api/rooms/{room_id}/")
        self.assertFalse(det_locked.data["room"]["unlocked"])
        self.assertIsNone(det_locked.data["video"])

        # Wrong password -> 403
        bad = self.c_friend.post(f"/api/rooms/{room_id}/unlock/", {"password": "wrong"}, format="json")
        self.assertEqual(bad.status_code, 403)

        # Correct password -> unlocked
        ok = self.c_friend.post(f"/api/rooms/{room_id}/unlock/", {"password": "secret"}, format="json")
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok.data["room"]["unlocked"])

        # Owner changes password -> password_version increments, friend gets re-locked
        upd = self.c_owner.patch(f"/api/rooms/{room_id}/", {"password": "newpw"}, format="json")
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.data["room"]["password_version"], 2)

        det_relocked = self.c_friend.get(f"/api/rooms/{room_id}/")
        self.assertFalse(det_relocked.data["room"]["unlocked"])

    def test_music_seek_pause_resume_skip_prev_and_permissions(self):
        r = self.c_owner.post(
            "/api/rooms/",
            {"name": "Музыкальная", "visibility": "public", "mode": "music", "playlist_id": str(self.pl.id)},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        room_id = r.data["room"]["id"]
        self.assertEqual(r.data["music"]["now"]["track"]["id"], str(self.t1.id))

        # Stranger sees public room and cannot control it
        self.assertEqual([x["id"] for x in self.c_stranger.get("/api/rooms/").data["rooms"]], [room_id])
        forb = self.c_stranger.post(f"/api/rooms/{room_id}/control/", {"action": "skip"}, format="json")
        self.assertEqual(forb.status_code, 403)

        # Owner seeks to 45s on Track 1 then pauses
        sk = self.c_owner.post(f"/api/rooms/{room_id}/control/", {"action": "seek", "position": 45}, format="json")
        self.assertEqual(sk.status_code, 200)
        ps = self.c_owner.post(f"/api/rooms/{room_id}/control/", {"action": "pause"}, format="json")
        self.assertTrue(ps.data["room"]["paused"])
        self.assertAlmostEqual(ps.data["music"]["now"]["position"], 45.0, delta=1.5)

        # Resume keeps position
        rs = self.c_owner.post(f"/api/rooms/{room_id}/control/", {"action": "resume"}, format="json")
        self.assertFalse(rs.data["room"]["paused"])

        # Skip -> Track 2; prev -> Track 1
        skp = self.c_owner.post(f"/api/rooms/{room_id}/control/", {"action": "skip"}, format="json")
        self.assertEqual(skp.data["music"]["now"]["track"]["id"], str(self.t2.id))
        prv = self.c_owner.post(f"/api/rooms/{room_id}/control/", {"action": "prev"}, format="json")
        self.assertEqual(prv.data["music"]["now"]["track"]["id"], str(self.t1.id))

    def test_video_mode_participant_readiness_chat_and_kick_ban(self):
        r = self.c_owner.post("/api/rooms/", {"name": "Кино", "visibility": "link", "mode": "video"}, format="json")
        self.assertEqual(r.status_code, 201)
        room_id = r.data["room"]["id"]

        # visibility=link does not appear in list for stranger before visit
        self.assertEqual(self.c_stranger.get("/api/rooms/").data["rooms"], [])

        # Owner sets video metadata & plays at 30s
        self.c_owner.post(
            f"/api/rooms/{room_id}/control/",
            {"action": "video_set", "name": "movie.mp4", "size": 123456, "duration": 600},
            format="json",
        )
        vp = self.c_owner.post(
            f"/api/rooms/{room_id}/control/",
            {"action": "video_play", "position": 30},
            format="json",
        )
        self.assertTrue(vp.data["video"]["playing"])
        self.assertEqual(vp.data["video"]["position"], 30.0)
        self.assertEqual(vp.data["video"]["name"], "movie.mp4")

        # Friend sends video readiness & chat message
        p_res = self.c_friend.post(
            f"/api/rooms/{room_id}/participant/",
            {"video_ready": True, "video_file_name": "movie.mp4", "video_file_size": 123456},
            format="json",
        )
        self.assertEqual(p_res.status_code, 200)
        self.assertTrue(any(p["id"] == str(self.friend.id) and p["video_ready"] for p in p_res.data["participants"]))

        c_res = self.c_friend.post(f"/api/rooms/{room_id}/chat/", {"text": "Погнали!"}, format="json")
        self.assertEqual(c_res.status_code, 201)
        det = self.c_owner.get(f"/api/rooms/{room_id}/")
        self.assertEqual(det.data["messages"][-1]["text"], "Погнали!")

        # Owner kicks & bans friend
        k_res = self.c_owner.post(
            f"/api/rooms/{room_id}/kick/",
            {"user_id": str(self.friend.id), "ban": True},
            format="json",
        )
        self.assertEqual(k_res.status_code, 200)
        self.assertEqual(self.c_friend.get(f"/api/rooms/{room_id}/").status_code, 403)
        self.assertEqual(self.c_friend.get("/api/rooms/").data["rooms"], [])

        # Unban restores access
        self.c_owner.post(f"/api/rooms/{room_id}/unban/", {"user_id": str(self.friend.id)}, format="json")
        self.assertEqual(self.c_friend.get(f"/api/rooms/{room_id}/").status_code, 200)

    def test_video_server_url_validation_and_clear(self):
        r = self.c_owner.post("/api/rooms/", {"name": "Server Kino", "visibility": "public", "mode": "video"}, format="json")
        self.assertEqual(r.status_code, 201)
        room_id = r.data["room"]["id"]

        # Reject external URL
        bad = self.c_owner.post(
            f"/api/rooms/{room_id}/control/",
            {"action": "video_set", "url": "https://evil.com/x.mp4", "name": "x.mp4"},
            format="json",
        )
        self.assertEqual(bad.status_code, 400)

        # Accept s3:// video URL
        ok = self.c_owner.post(
            f"/api/rooms/{room_id}/control/",
            {"action": "video_set", "url": "s3://messages/test.mp4", "name": "test.mp4", "size": 555, "duration": 90},
            format="json",
        )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.data["video"]["url"], "s3://messages/test.mp4")

        det = self.c_friend.get(f"/api/rooms/{room_id}/")
        self.assertEqual(det.status_code, 200)
        self.assertEqual(det.data["video"]["url"], "s3://messages/test.mp4")

        # video_clear resets url and state
        clr = self.c_owner.post(f"/api/rooms/{room_id}/control/", {"action": "video_clear"}, format="json")
        self.assertEqual(clr.status_code, 200)
        self.assertEqual(clr.data["video"]["url"], "")
        self.assertEqual(clr.data["video"]["name"], "")
        self.assertFalse(clr.data["video"]["playing"])


class RoomWebsocketTests(TransactionTestCase):
    def test_ws_broadcast_and_controller_disconnect_pauses_video(self):
        import asyncio

        u_owner, owner = _make_user("ws_owner")
        u_guest, guest = _make_user("ws_guest")
        room = Room.objects.create(
            owner=owner,
            name="WS Kino",
            visibility="public",
            mode="video",
            video_name="film.mp4",
            video_size=1000,
            video_duration=500.0,
            video_position=12.0,
            video_playing=True,
            video_updated_at=timezone.now() - timedelta(seconds=3),
        )
        tok_owner = str(AccessToken.for_user(u_owner))
        tok_guest = str(AccessToken.for_user(u_guest))
        app = URLRouter(websocket_urlpatterns)

        async def run():
            c_owner = WebsocketCommunicator(app, f"/ws/room/{room.id}/?token={tok_owner}")
            c_guest = WebsocketCommunicator(app, f"/ws/room/{room.id}/?token={tok_guest}")
            ok1, _ = await c_owner.connect()
            ok2, _ = await c_guest.connect()
            self.assertTrue(ok1)
            self.assertTrue(ok2)

            init1 = await c_owner.receive_json_from()
            init2 = await c_guest.receive_json_from()
            self.assertEqual(init1["type"], "room.state")
            self.assertTrue(init1["room"]["can_control"])
            self.assertFalse(init2["room"]["can_control"])

            # Ping / pong clock check (both ping keepalive and room.ping clock sync)
            await c_guest.send_json_to({"type": "ping"})
            pong_keepalive = await c_guest.receive_json_from()
            self.assertEqual(pong_keepalive["type"], "pong")

            await c_guest.send_json_to({"type": "room.ping", "client_ts": 12345})
            pong = await c_guest.receive_json_from()
            self.assertEqual(pong["type"], "room.pong")
            self.assertEqual(pong["client_ts"], 12345)

            # Owner disconnects -> guest receives auto-paused video state
            await c_owner.disconnect()
            ev = await c_guest.receive_json_from(timeout=3)
            self.assertEqual(ev["type"], "room.state")
            self.assertFalse(ev["video"]["playing"])
            self.assertGreaterEqual(ev["video"]["position"], 14.0)
            await c_guest.disconnect()

        asyncio.run(run())


class RoomDataMigrationTests(TransactionTestCase):
    def test_0174_migrates_stations_and_public_playlists(self):
        u1, p1 = _make_user("mig_u1")
        pl1 = Playlist.objects.create(owner=p1, name="Live Air", is_public=True)
        tr1 = PlaylistTrack.objects.create(playlist=pl1, title="A", file_url="/media/a.mp3", duration=100, position=1)
        st = Station.objects.create(owner=p1, playlist=pl1, anchor_track=tr1, anchor_position=1)

        pl2 = Playlist.objects.create(owner=p1, name="Public Only", is_public=True)
        tr2 = PlaylistTrack.objects.create(playlist=pl2, title="B", file_url="/media/b.mp3", duration=90, position=1)

        # Clear rooms and re-run 0175 forward logic directly against DB
        Room.objects.all().delete()
        from importlib import import_module
        mig = import_module("chat.migrations.0175_migrate_air_and_public_playlists_to_rooms")
        from django.apps import apps
        mig.migrate_to_rooms(apps, connection.schema_editor())

        r1 = Room.objects.filter(legacy_station_id=st.id).first()
        self.assertIsNotNone(r1)
        self.assertEqual(r1.mode, "music")
        self.assertIsNone(r1.paused_at)

        r2 = Room.objects.filter(playlist=pl2).first()
        self.assertIsNotNone(r2)
        self.assertEqual(r2.mode, "music")
        self.assertIsNotNone(r2.paused_at)
        self.assertEqual(r2.anchor_track_id, tr2.id)
