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

from .models import Block, Chat, ChatParticipant, Message, Profile, Story, StoryComment, StoryLike


def user(name, premium=False, allow_adult=True):
    u = User.objects.create_user(username=name, password="pass")
    return Profile.objects.create(user=u, username=name, allow_adult=allow_adult,
                                  premium_until=timezone.now() + timedelta(days=1) if premium else None)


def client(profile):
    c = APIClient()
    c.force_authenticate(user=profile.user)
    return c


class StoriesTests(TestCase):
    def test_likes_and_comments_follow_story_visibility_and_permissions(self):
        author, contact = user("author", True), user("contact")
        stranger = user("stranger", allow_adult=False)
        chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=chat, user=author)
        ChatParticipant.objects.create(chat=chat, user=contact)
        Message.objects.create(chat=chat, sender=author, content="Привет")
        story = Story.objects.create(author=author, media_url="/media/stories/test.jpg", kind="image",
                                     expires_at=timezone.now() + timedelta(hours=1))
        like_url = f"/api/stories/{story.id}/like/"
        comments_url = f"/api/stories/{story.id}/comments/"
        self.assertEqual(client(stranger).post(like_url).status_code, 404)
        self.assertEqual(client(stranger).get(comments_url).status_code, 404)
        self.assertEqual(client(contact).post(like_url).data, {"likes_count": 1, "liked_by_me": True})
        self.assertEqual(client(contact).post(like_url).data["likes_count"], 1)
        self.assertEqual(StoryLike.objects.filter(story=story).count(), 1)
        forwarded = client(contact).post("/api/messages/", {"chat": str(chat.id), "content": "История @author",
                                                          "file_url": story.media_url, "file_name": "test.jpg", "file_size": 0}, format="json")
        self.assertEqual(forwarded.status_code, 201, forwarded.data)
        self.assertEqual(forwarded.data["file_url"], story.media_url)
        listed = client(contact).get("/api/stories/").data[0]
        self.assertTrue(listed["liked_by_me"])
        self.assertEqual(listed["likes_count"], 1)
        self.assertEqual(client(contact).post(comments_url, {"text": "  Привет!  "}, format="json").status_code, 201)
        comment = StoryComment.objects.get(story=story)
        self.assertEqual(comment.text, "Привет!")
        self.assertEqual(client(author).get(comments_url).data[0]["text"], "Привет!")
        self.assertEqual(client(author).get("/api/stories/").data[0]["comments_count"], 1)
        self.assertEqual(client(contact).post(comments_url, {"text": " "}, format="json").status_code, 400)
        self.assertEqual(client(stranger).delete(f"{comments_url}{comment.id}/").status_code, 404)
        self.assertEqual(client(author).delete(f"{comments_url}{comment.id}/").status_code, 204)
        self.assertEqual(client(contact).delete(like_url).data, {"likes_count": 0, "liked_by_me": False})
        Block.objects.create(blocker=contact, blocked=author)
        self.assertEqual(client(contact).post(like_url).status_code, 404)
        self.assertEqual(client(contact).post(comments_url, {"text": "Снова"}, format="json").status_code, 404)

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

    def test_adult_contacts_can_view_without_premium(self):
        author = user("author", True)
        reader = user("reader")
        unconfirmed = user("unconfirmed", True, allow_adult=False)
        now = timezone.now()
        live = Story.objects.create(author=author, media_url="/media/stories/test.jpg", kind="image", expires_at=now + timedelta(hours=1))
        Story.objects.create(author=author, media_url="/media/stories/old.jpg", kind="image", expires_at=now - timedelta(seconds=1))
        url = f"/api/stories/{live.id}/"
        self.assertEqual(client(reader).get("/api/stories/").data, [])
        self.assertEqual(client(reader).post(f"{url}like/").status_code, 404)
        self.assertEqual(client(reader).get(f"{url}comments/").status_code, 404)
        chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=chat, user=author)
        ChatParticipant.objects.create(chat=chat, user=reader)
        self.assertEqual(client(reader).get("/api/stories/").data, [])
        Message.objects.create(chat=chat, sender=author, content="Привет")
        unconfirmed_chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=unconfirmed_chat, user=author)
        ChatParticipant.objects.create(chat=unconfirmed_chat, user=unconfirmed)
        Message.objects.create(chat=unconfirmed_chat, sender=author, content="Привет")
        self.assertEqual([s["id"] for s in client(reader).get("/api/stories/").data], [str(live.id)])
        self.assertEqual(client(unconfirmed).get("/api/stories/").data, [])
        self.assertEqual(client(unconfirmed).post("/api/stories/", {}).status_code, 403)
        self.assertEqual(client(reader).post("/api/stories/", {}).status_code, 403)
        self.assertEqual(client(reader).post(f"/api/stories/{live.id}/like/").status_code, 200)
        self.assertEqual(client(reader).delete(f"/api/stories/{live.id}/").status_code, 404)
        Block.objects.create(blocker=author, blocked=reader)
        self.assertEqual(client(reader).get("/api/stories/").data, [])
        self.assertEqual(client(author).delete(f"/api/stories/{live.id}/").status_code, 204)
