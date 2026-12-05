from datetime import timedelta
import os
import stat
import subprocess
import tempfile

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Block, Chat, ChatParticipant, Profile, Story


def user(name, premium=False):
    u = User.objects.create_user(username=name, password="pass")
    return Profile.objects.create(user=u, username=name,
                                  premium_until=timezone.now() + timedelta(days=1) if premium else None)


def client(profile):
    c = APIClient()
    c.force_authenticate(user=profile.user)
    return c


class StoriesTests(TestCase):
    def test_mp4_upload_accepts_two_minutes_and_rejects_longer(self):
        author = user("premium", True)
        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            for duration, expected in ((120, 201), (121, 400)):
                source = os.path.join(root, f"source-{duration}.mp4")
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=16x16:r=1",
                                "-t", str(duration), "-c:v", "libx264", "-pix_fmt", "yuv420p", source], check=True)
                with open(source, "rb") as f:
                    upload = SimpleUploadedFile("video.mp4", f.read(), content_type="video/mp4")
                response = client(author).post("/api/stories/", {"file": upload}, format="multipart")
                self.assertEqual(response.status_code, expected, response.data)
                if expected == 201:
                    published = os.path.join(root, response.data["media_url"].removeprefix("/media/"))
                    self.assertEqual(stat.S_IMODE(os.stat(published).st_mode), 0o644)
                if expected == 400:
                    self.assertIn("2 минут", response.data["error"])

    def test_premium_only_and_expiry_and_contacts(self):
        author, contact, stranger = user("author", True), user("contact"), user("stranger")
        chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=chat, user=author)
        ChatParticipant.objects.create(chat=chat, user=contact)
        now = timezone.now()
        live = Story.objects.create(author=author, media_url="/media/stories/test.jpg", kind="image", expires_at=now + timedelta(hours=1))
        Story.objects.create(author=author, media_url="/media/stories/old.jpg", kind="image", expires_at=now - timedelta(seconds=1))
        self.assertEqual([s["id"] for s in client(contact).get("/api/stories/").data], [str(live.id)])
        self.assertEqual(client(stranger).get("/api/stories/").data, [])
        self.assertEqual(client(contact).post("/api/stories/", {}).status_code, 403)
        self.assertEqual(client(contact).delete(f"/api/stories/{live.id}/").status_code, 404)
        Block.objects.create(blocker=contact, blocked=author)
        self.assertEqual(client(contact).get("/api/stories/").data, [])
        self.assertEqual(client(author).delete(f"/api/stories/{live.id}/").status_code, 204)
