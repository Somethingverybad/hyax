import base64
import subprocess
import tempfile
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase

from .models import Idea, Message
from .ideabox import IDEAS_CHAT_NAME, relay_staff_reply
from .tests import make_user, client_for


class BestiaryTests(TestCase):
    def setUp(self):
        self.author = make_user("pet_author")
        self.other = make_user("pet_reader")
        self.client = client_for(self.author)
        self.url = "/api/upload/bestiary/"

    def test_public_vote_and_separate_feeds(self):
        Idea.objects.create(author=self.author, text="Regular idea")
        response = self.client.post(self.url, {"text": "Sleepy owl"}, format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        pk = response.data["idea"]["id"]
        copy = Message.objects.get(chat__name=IDEAS_CHAT_NAME)
        self.assertIn("Sleepy owl", copy.content)
        self.assertEqual(copy.forwarded_from, self.author)
        self.assertFalse(copy.file_url)
        self.assertFalse(copy.album_id)
        for section, expected in (("", "Regular idea"), ("&section=bestiary", "Sleepy owl")):
            for sort in ["top", "mine", "new"]:
                rows = self.client.get("/api/ideas/?sort=" + sort + section).data["items"]
                self.assertEqual([i["text"] for i in rows], [expected])
        url = f"/api/ideas/{pk}/vote/"
        self.assertEqual(self.client.post(url, {"value": 1}).status_code, 409)
        other = client_for(self.other)
        self.assertEqual(other.post(url, {"value": 1}).data["idea"]["likes"], 1)
        self.assertEqual(other.post(url, {"value": 1}).status_code, 409)
        self.author.refresh_from_db()
        self.other.refresh_from_db()
        self.assertEqual((self.author.vibe, self.other.vibe), (10, 5))
        Idea.objects.filter(pk=pk).update(status="hidden")
        self.assertEqual(other.get("/api/ideas/?section=bestiary").data["items"], [])

    def test_invalid_uploads(self):
        for files in ({"a": SimpleUploadedFile("bad.jpg", b"bad", "image/jpeg")},
                      {str(i): SimpleUploadedFile("img.png", b"x") for i in range(7)}):
            r = self.client.post(self.url, {"text": "Turtle", **files}, format="multipart")
            self.assertEqual(r.status_code, 400)
        self.assertFalse(Idea.objects.exists())

    def test_photo_and_video(self):
        photo = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
        video = subprocess.check_output(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
            "color=size=64x64:duration=1", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"])
        with tempfile.TemporaryDirectory() as root, self.settings(MEDIA_ROOT=root), patch("chat.views.s3_enabled", return_value=False):
            staff = make_user("pet_admin", role="admin")
            with patch("chat.views._notify_new_message") as push, patch("chat.views._socket_new_message") as socket, self.captureOnCommitCallbacks(execute=True):
                r = self.client.post(self.url, {"text": "Green frog",
                    "media0": SimpleUploadedFile("frog.png", photo, "image/png"),
                    "media1": SimpleUploadedFile("frog.mp4", video, "video/mp4")}, format="multipart")
            self.assertEqual(r.status_code, 201, r.data)
            item = client_for(self.other).get("/api/ideas/?section=bestiary").data["items"][0]
            self.assertEqual([x["kind"] for x in item["pet_media"]], ["image", "video"])
            self.assertNotIn("author", item)

            first, second = Message.objects.filter(chat__name=IDEAS_CHAT_NAME).order_by("created_at")
            self.assertIn("Бестиарий", first.content)
            self.assertIn("Green frog", first.content)
            self.assertTrue(first.album_id)
            self.assertEqual(first.album_id, second.album_id)
            self.assertNotEqual(first.album_id, first.origin_message.album_id)
            for msg, media in zip([first, second], item["pet_media"]):
                self.assertEqual(msg.forwarded_from, self.author)
                self.assertEqual(msg.forwarded_title, self.author.username)
                self.assertEqual(msg.file_url, media["url"])
                self.assertEqual(msg.poster_url, media["poster"])
                self.assertTrue(msg.file_size)
                self.assertEqual(msg.origin_message.sender, self.author)
            self.assertTrue(first.chat.participants.filter(pk=staff.pk).exists())
            self.assertFalse(first.chat.participants.filter(pk=self.other.pk).exists())
            push.assert_called_once_with(first, first.sender, None)
            socket.assert_called_once_with(second, None)
            reply = Message.objects.create(chat=second.chat, sender=staff, reply_to=second, content="Thanks!")
            with patch("chat.views._notify_new_message"):
                self.assertEqual(relay_staff_reply(reply).reply_to, second.origin_message)

    def test_delivery_failure_rolls_back_submission(self):
        with patch("chat.views._forward_copy", side_effect=RuntimeError("failed")):
            with self.assertRaises(RuntimeError):
                self.client.post(self.url, {"text": "Fox"}, format="multipart")
        self.assertFalse(Idea.objects.exists())
        self.assertFalse(Message.objects.filter(chat__name=IDEAS_CHAT_NAME).exists())
