from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from .models import Playlist, Profile
from .views import PlaylistTrackUploadView


class BotUploadTests(TestCase):
    def test_bot_can_only_upload_to_own_playlist(self):
        from django.contrib.auth.models import User
        bot = Profile.objects.create(user=User.objects.create(username='test_radio'),
                                     username='test_radio', is_bot=True)
        other = Profile.objects.create(user=User.objects.create(username='other'), username='other')
        for owner, status in ((bot, 400), (other, 404)):
            pl = Playlist.objects.create(owner=owner, name='Test', share_token='test-link', contribute_policy='link')
            req = APIRequestFactory().post('/', {'token': 'test-link'}, format='multipart')
            force_authenticate(req, user=bot.user)
            result = PlaylistTrackUploadView.as_view()(req, pk=pl.pk)
            self.assertEqual(result.status_code, status)
            if owner == bot:
                self.assertEqual(result.data['error'], 'Нет файла')
