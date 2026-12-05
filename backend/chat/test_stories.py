from datetime import timedelta
import json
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
    def test_premium_admin_can_publish_as_channel(self):
        owner = user("publishing_owner", premium=True)
        admin = user("publishing_admin", premium=True)
        channel = Chat.objects.create(kind="channel", name="Новости")
        ChatParticipant.objects.create(chat=channel, user=owner, role="owner")
        ChatParticipant.objects.create(chat=channel, user=admin, role="admin")
        photo = subprocess.check_output([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=blue:s=160x90",
            "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-",
        ])
        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            response = client(admin).post("/api/stories/", {
                "channel_id": str(channel.id), "file": SimpleUploadedFile("test.jpg", photo, content_type="image/jpeg"),
            }, format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["author_id"], str(channel.id))
        self.assertEqual(response.data["username"], channel.name)
        self.assertTrue(response.data["can_manage"])
        self.assertEqual(Story.objects.get(id=response.data["id"]).author_id, admin.id)

    def test_channel_stories_respect_admins_subscribers_and_official_public_access(self):
        owner = user("channel_owner", premium=True)
        admin = user("channel_admin", premium=True)
        subscriber = user("channel_subscriber", premium=True)
        outsider = user("channel_outsider")
        minor = user("channel_minor", allow_adult=False)
        ordinary = Chat.objects.create(kind="channel", name="Другой канал")
        official = Chat.objects.create(id="c6e7f716-fbf6-425e-89b9-7630f1b6c540", kind="channel", name="WYX")
        for channel in (ordinary, official):
            ChatParticipant.objects.create(chat=channel, user=owner, role="owner")
            ChatParticipant.objects.create(chat=channel, user=admin, role="admin")
            ChatParticipant.objects.create(chat=channel, user=subscriber, role="subscriber")
        own = Story.objects.create(author=owner, channel=ordinary, media_url="/media/stories/own.jpg",
                                   kind="image", expires_at=timezone.now() + timedelta(hours=1))
        public = Story.objects.create(author=admin, channel=official, media_url="/media/stories/official.jpg",
                                      kind="image", expires_at=timezone.now() + timedelta(hours=1))
        get_ids = lambda profile: {row["id"] for row in client(profile).get("/api/stories/").data}
        self.assertEqual(get_ids(subscriber), {str(own.id), str(public.id)})
        self.assertEqual(get_ids(outsider), {str(public.id)})
        self.assertEqual(get_ids(minor), {str(public.id)})
        listed = client(subscriber).get("/api/stories/").data[0]
        self.assertEqual(listed["author_id"], str(ordinary.id))
        self.assertEqual(listed["username"], ordinary.name)
        self.assertFalse(listed["can_manage"])
        self.assertEqual(client(subscriber).delete(f"/api/stories/{own.id}/").status_code, 404)
        self.assertEqual(client(admin).patch(f"/api/stories/{own.id}/", {"caption": "Новое"}, format="json").status_code, 200)
        self.assertEqual(client(admin).get(f"/api/stories/{own.id}/views/").status_code, 200)
        self.assertEqual(client(minor).post(f"/api/stories/{public.id}/like/").status_code, 200)
        self.assertEqual(client(owner).post("/api/stories/", {"channel_id": str(ordinary.id)}, format="multipart").status_code, 400)
        self.assertEqual(client(subscriber).post("/api/stories/", {"channel_id": str(ordinary.id)}, format="multipart").status_code, 403)
        self.assertEqual(client(admin).delete(f"/api/stories/{own.id}/").status_code, 204)

    def test_editor_renders_photo_and_trimmed_video_with_overlay(self):
        author = user("premium_editor", True)

        def ffmpeg(*args):
            return subprocess.check_output(["ffmpeg", "-v", "error", *args])

        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            overlay = ffmpeg("-f", "lavfi", "-i", "color=red:s=720x1280,format=rgba,colorchannelmixer=aa=0.9",
                             "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "-")
            for kind in ("image", "video"):
                with self.subTest(kind=kind):
                    source = os.path.join(root, "source.jpg" if kind == "image" else "source.mp4")
                    if kind == "image":
                        ffmpeg("-f", "lavfi", "-i", "color=blue:s=160x90", "-frames:v", "1", "-update", "1", source)
                    else:
                        ffmpeg("-f", "lavfi", "-i", "color=blue:s=160x90:r=12",
                               "-f", "lavfi", "-i", "sine=frequency=330", "-t", "3",
                               "-c:v", "libx264", "-c:a", "aac", source)
                    with open(source, "rb") as media:
                        upload = SimpleUploadedFile(os.path.basename(source), media.read())
                    data = {
                        "file": upload, "frame": "fit" if kind == "image" else "cover",
                        "overlay": SimpleUploadedFile("overlay.png", overlay, content_type="image/png"),
                    }
                    if kind == "video":
                        data.update(start="0.5", end="2.0")
                    response = client(author).post("/api/stories/", data, format="multipart")
                    self.assertEqual(response.status_code, 201, response.data)
                    path = os.path.join(root, response.data["media_url"].removeprefix("/media/"))
                    info = json.loads(subprocess.check_output(
                        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", path]
                    ))
                    stream = next(s for s in info["streams"] if s["codec_type"] == "video")
                    self.assertEqual((stream["width"], stream["height"]), (720, 1280))
                    rgb = ffmpeg("-i", path, "-vf", "crop=2:2:360:640,format=rgb24", "-frames:v", "1",
                                 "-c:v", "rawvideo", "-f", "rawvideo", "-")
                    self.assertGreater(rgb[0], rgb[2] + 100)
                    if kind == "video":
                        self.assertAlmostEqual(float(info["format"]["duration"]), 1.5, delta=0.1)
                        self.assertTrue(any(s["codec_type"] == "audio" for s in info["streams"]))

    def test_animated_sticker_on_photo_is_published_as_motion_video(self):
        author = user("premium_motion", True)

        def ffmpeg(*args):
            return subprocess.check_output(["ffmpeg", "-v", "error", *args])

        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            photo = ffmpeg("-f", "lavfi", "-i", "color=black:s=360x640", "-frames:v", "1",
                           "-f", "image2pipe", "-c:v", "png", "-")
            atlas = ffmpeg("-f", "lavfi", "-i", "color=red:s=64x64",
                           "-f", "lavfi", "-i", "color=lime:s=64x64", "-filter_complex", "hstack",
                           "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-")
            motion = {"tileWidth": 64, "tileHeight": 64, "frames": 2, "columns": 2,
                      "width": 130, "height": 130, "x": 360, "y": 640, "angle": .35}
            response = client(author).post("/api/stories/", {
                "file": SimpleUploadedFile("photo.png", photo),
                "frame": "fit",
                "motion": json.dumps([motion]),
                "motion_layer": SimpleUploadedFile("layer.png", atlas),
            }, format="multipart")
            self.assertEqual(response.status_code, 201, response.data)
            self.assertEqual(response.data["kind"], "video")
            published = os.path.join(root, response.data["media_url"].removeprefix("/media/"))
            pixels = ffmpeg("-i", published, "-t", "0.5", "-vf", "crop=2:2:360:640,format=rgb24",
                            "-f", "rawvideo", "-")
            colors = list(zip(pixels[::12], pixels[1::12], pixels[2::12]))
            self.assertTrue(any(red > 200 and green < 50 for red, green, _ in colors))
            self.assertTrue(any(red < 50 and green > 200 for red, green, _ in colors))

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

    def test_selected_audience_and_views_are_enforced_by_api(self):
        author = user("author", True)
        selected, other, outsider = user("selected"), user("other"), user("outsider")
        for contact in (selected, other):
            chat = Chat.objects.create(kind="direct")
            ChatParticipant.objects.create(chat=chat, user=author)
            ChatParticipant.objects.create(chat=chat, user=contact)
            Message.objects.create(chat=chat, sender=author, content="Привет")
        story = Story.objects.create(author=author, media_url="/media/stories/test.jpg", kind="image",
                                     expires_at=timezone.now() + timedelta(hours=1))
        url = f"/api/stories/{story.id}/"
        self.assertEqual(client(author).patch(url, {"audience": [str(outsider.id)]}, format="json").status_code, 400)
        self.assertEqual(client(author).patch(url, {"audience": [str(selected.id)], "caption": "Подпись"},
                                               format="json").status_code, 200)
        self.assertEqual(client(other).get("/api/stories/").data, [])
        self.assertEqual(client(other).post(f"{url}views/").status_code, 404)
        self.assertEqual(client(selected).get(f"{url}views/").status_code, 404)
        visible = client(selected).get("/api/stories/").data[0]
        self.assertEqual(visible["caption"], "Подпись")
        self.assertNotIn("audience", visible)
        self.assertFalse(visible["seen"])
        for _ in range(2):
            self.assertEqual(client(selected).post(f"{url}views/").status_code, 204)
        self.assertTrue(client(selected).get("/api/stories/").data[0]["seen"])
        views = client(author).get(f"{url}views/").data
        self.assertEqual(views["count"], 1)
        self.assertEqual(views["viewers"][0]["id"], str(selected.id))
