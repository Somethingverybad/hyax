from datetime import timedelta

from django.contrib.auth.models import User
from django.test import TestCase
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
