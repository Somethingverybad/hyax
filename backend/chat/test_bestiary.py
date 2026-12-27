import base64
import subprocess
import tempfile
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase

from .models import Idea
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
            r = self.client.post(self.url, {"text": "Green frog",
                "media0": SimpleUploadedFile("frog.png", photo, "image/png"),
                "media1": SimpleUploadedFile("frog.mp4", video, "video/mp4")}, format="multipart")
            self.assertEqual(r.status_code, 201, r.data)
            item = client_for(self.other).get("/api/ideas/?section=bestiary").data["items"][0]
            self.assertEqual([x["kind"] for x in item["pet_media"]], ["image", "video"])
            self.assertNotIn("author", item)
