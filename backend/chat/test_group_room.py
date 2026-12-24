from asgiref.sync import async_to_sync
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.test import TransactionTestCase
from rest_framework_simplejwt.tokens import AccessToken
from .routing import websocket_urlpatterns
from rest_framework.test import APITestCase
from .test_rooms import _make_user
from .models import Chat, ChatParticipant, Room, RoomMember, RoomParticipant, Playlist, PlaylistTrack
from .consumers import _room_join_state


class GroupRoomTests(APITestCase):
    def setUp(self):
        self.owner, self.host, self.admin, self.other = [_make_user(n)[1] for n in ("owner", "host", "admin", "other")]
        self.group = Chat.objects.create(name="Our group", creator=self.owner, kind="group", is_group=True)
        for p, role in [(self.owner, "owner"), (self.host, "member"), (self.admin, "admin")]:
            ChatParticipant.objects.create(chat=self.group, user=p, role=role)
        self.url = f"/api/rooms/group/{self.group.id}/"
        self.hosts = {"hosts": [str(self.host.id)]}

    def as_user(self, p):
        self.client.force_authenticate(p.user)
        return self.client

    def create(self):
        response = self.as_user(self.owner).post(self.url, self.hosts, format="json")
        self.assertEqual(response.status_code, 200)
        self.rid = response.data["id"]
        self.path = f"/api/rooms/{self.rid}/"

    def mode(self, who, mode, **kwargs):
        return self.as_user(who).post(self.path + "mode/", {"mode": mode, **kwargs}, format="json")

    def test_converted_direct_group(self):
        Chat.objects.filter(pk=self.group.pk).update(kind="direct")
        self.assertTrue(self.as_user(self.owner).get(self.url).data["owner"])
        self.create()
        self.assertEqual(self.mode(self.host, "video").status_code, 200)
        self.assertEqual(self.as_user(self.admin).get(self.path).status_code, 200)
        self.assertEqual(self.as_user(self.other).get(self.path).status_code, 404)
        self.assertEqual(_room_join_state(self.rid, self.admin.user)[2], "ok")

    def test_direct_and_channel_cannot_create(self):
        for kind, group in [("direct", False), ("channel", True)]:
            Chat.objects.filter(pk=self.group.pk).update(kind=kind, is_group=group)
            self.assertEqual(self.as_user(self.owner).get(self.url).status_code, 404)
            self.assertEqual(self.client.post(self.url).status_code, 403)
        self.assertFalse(Room.objects.exists())

    def test_create_and_reopen(self):
        self.assertEqual(self.as_user(self.admin).post(self.url).status_code, 403)
        self.assertEqual(self.as_user(self.owner).post(self.url, {"hosts":[str(self.other.id)]}, format="json").status_code, 400)
        self.create()
        self.assertEqual(self.client.post(self.url).data["id"], self.rid)
        self.assertEqual(Room.objects.count(), 1)
        self.assertEqual(self.mode(self.admin, "video").status_code, 403)
        self.assertEqual(self.mode(self.host, "video").status_code, 200)
        self.assertEqual(self.as_user(self.admin).get(self.path).status_code, 200)
        self.assertEqual(self.client.post(self.path + "participant/").status_code, 200)
        self.assertEqual(self.as_user(self.host).get(self.url).data["count"], 1)
        self.assertEqual(self.mode(self.owner, "idle").status_code, 200)
        self.assertFalse(RoomParticipant.objects.exists())
        self.assertEqual(self.client.get(self.path).status_code, 404)
        self.assertEqual(self.mode(self.host, "memes").status_code, 200)
        self.assertEqual(self.client.get(self.url).data["id"], self.rid)

    def test_private_and_revoked(self):
        self.create()
        self.mode(self.owner, "video")
        self.assertEqual(self.as_user(self.other).get(self.url).status_code, 404)
        self.assertEqual(self.client.get(self.path).status_code, 404)
        self.assertEqual(self.client.get("/api/rooms/").data["rooms"], [])
        self.assertNotEqual(_room_join_state(self.rid, self.other.user)[2], "ok")
        self.assertEqual(_room_join_state(self.rid, self.host.user)[2], "ok")
        self.assertEqual(self.as_user(self.host).patch(self.path, {"visibility":"public"}).status_code, 403)
        self.assertEqual(self.client.delete(self.path).status_code, 403)
        self.assertEqual(self.client.put(self.url, {"hosts":[]}, format="json").status_code, 403)
        ChatParticipant.objects.get(chat=self.group, user=self.host).delete()
        self.assertFalse(RoomMember.objects.exists())
        self.assertEqual(self.client.get(self.path).status_code, 404)
        self.assertNotEqual(_room_join_state(self.rid, self.host.user)[2], "ok")
        ChatParticipant.objects.create(chat=self.group, user=self.host)
        self.assertEqual(self.mode(self.host, "idle").status_code, 403)
        self.group.delete()
        self.assertFalse(Room.objects.exists())

    def test_host_replacement_and_music(self):
        self.create()
        self.assertEqual(self.client.put(self.url, {"hosts":[str(self.admin.id)]}, format="json").status_code, 200)
        self.assertEqual(self.mode(self.host, "memes").status_code, 403)
        playlist = Playlist.objects.create(owner=self.admin, name="Test")
        PlaylistTrack.objects.create(playlist=playlist, title="Test", file_url="/test", duration=45)
        self.assertEqual(self.mode(self.admin, "music", playlist_id=str(playlist.pk)).status_code, 200)
        self.assertEqual(self.client.get(self.url).data["mode"], "music")


class GroupRoomSocketTests(TransactionTestCase):
    def test_removal_disconnects_and_blocks_reconnect(self):
        _, owner = _make_user("leader")
        user, member = _make_user("listener")
        chat = Chat.objects.create(creator=owner, kind="group", is_group=True)
        ChatParticipant.objects.create(chat=chat, user=owner)
        cp = ChatParticipant.objects.create(chat=chat, user=member)
        room = Room.objects.create(group_chat=chat, owner=owner, mode="video", name="test")
        url = f"/ws/room/{room.pk}/?token={AccessToken.for_user(user)}"
        app = URLRouter(websocket_urlpatterns)

        async def run():
            socket = WebsocketCommunicator(app, url)
            self.assertTrue((await socket.connect())[0])
            self.assertEqual((await socket.receive_json_from())["type"], "room.state")
            await cp.adelete()
            self.assertEqual((await socket.receive_json_from(timeout=3))["type"], "room.kicked")
            self.assertEqual((await socket.receive_output())["type"], "websocket.close")
            await socket.disconnect()
            retry = WebsocketCommunicator(app, url)
            self.assertFalse((await retry.connect())[0])
            await retry.disconnect()

        async_to_sync(run)()
