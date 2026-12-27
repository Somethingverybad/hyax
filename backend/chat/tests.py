from django.db import models
import os
import tempfile
import time
from datetime import timedelta

from django.contrib.auth.models import User
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .models import (
    Chat, ChatParticipant, Message, MessageReadStatus, NotificationSound, Playlist, PlaylistTrack,
    PostComment, PostReaction, Profile, SavedImage, SoundPack, Sticker, StickerPack,
    UserSoundPack, UserStickerPack,
)


def make_user(name, password="pass-12345", **profile_kw):
    user = User.objects.create_user(username=name, password=password)
    return Profile.objects.create(user=user, username=name, **profile_kw)


def client_for(profile):
    c = APIClient()
    # Свежий User из базы: у profile.user в кеше висит этот же объект Profile,
    # и вьюхи читали бы request.user.profile в состоянии на момент создания —
    # в бою каждый запрос грузит пользователя заново.
    c.force_authenticate(user=User.objects.get(pk=profile.user_id))
    return c


class VideoNoteShapeTests(TestCase):
    def setUp(self):
        self.premium = make_user("shape_premium", premium_until=timezone.now() + timedelta(days=2))
        self.regular = make_user("shape_regular")
        self.chat = Chat.objects.create(kind="direct")
        for profile in (self.premium, self.regular):
            ChatParticipant.objects.create(chat=self.chat, user=profile)

    def test_parallelogram_requires_premium_and_is_returned_to_recipient(self):
        from unittest import mock
        data = {"chat": str(self.chat.id), "video_url": "/media/video/n.mp4",
                "video_duration": 7, "video_parallelogram": "1"}
        with mock.patch("chat.transcribe.transcribe_async"):
            denied = client_for(self.regular).post("/api/messages/", data, format="json")
            sent = client_for(self.premium).post("/api/messages/", data, format="json")
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(sent.status_code, 201, sent.data)
        self.assertTrue(sent.data["video_parallelogram"])
        self.assertTrue(Message.objects.get(id=sent.data["id"]).video_parallelogram)
        received = client_for(self.regular).get(f"/api/messages/{sent.data['id']}/")
        self.assertTrue(received.data["video_parallelogram"])

    def test_old_flipped_triangle_remains_triangle(self):
        msg = Message.objects.create(chat=self.chat, sender=self.regular,
                                     video_url="/media/video/old.mp4", video_flip=True)
        data = client_for(self.premium).get(f"/api/messages/{msg.id}/").data
        self.assertTrue(data["video_flip"])
        self.assertFalse(data["video_parallelogram"])


class RegisterTermsTests(TestCase):
    def test_accept_terms_is_recorded(self):
        r = APIClient().post("/api/auth/register/", {"username": "neo", "password": "pass-12345", "accept_terms": True}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertIsNotNone(Profile.objects.get(username="neo").terms_accepted_at)

    def test_trailing_space_is_stripped_and_login_works(self):
        # Подсказка клавиатуры iPhone дописывает пробел: «Demo » → вход не находил ник.
        r = APIClient().post("/api/auth/register/", {"username": "Demo ", "password": "pass-12345", "accept_terms": True}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertTrue(Profile.objects.filter(username="Demo").exists())
        r = APIClient().post("/api/token/", {"username": "Demo ", "password": "pass-12345"}, format="json")
        self.assertEqual(r.status_code, 200)
        r = APIClient().post("/api/auth/register/", {"username": " demo", "password": "pass-12345"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_old_client_without_flag_still_registers(self):
        r = APIClient().post("/api/auth/register/", {"username": "old", "password": "pass-12345"}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertIsNone(Profile.objects.get(username="old").terms_accepted_at)

    def test_accept_later(self):
        me = make_user("late")
        r = client_for(me).post("/api/account/accept-terms/")
        self.assertEqual(r.status_code, 200)
        self.assertIsNotNone(r.data["terms_accepted_at"])
        first = Profile.objects.get(pk=me.pk).terms_accepted_at
        client_for(me).post("/api/account/accept-terms/")
        self.assertEqual(Profile.objects.get(pk=me.pk).terms_accepted_at, first)


class OwnProfileFieldsTests(TestCase):
    def test_legacy_pixel_aura_rejected_and_shown_classic(self):
        # Пиксельные ауры убраны (12fdb68); рисунки теперь — ауры-подарки (AuraGiftTests).
        me = make_user("zz_test_a", premium_until=timezone.now() + timedelta(days=1))
        url = f"/api/profiles/{me.id}/"
        for legacy in ("pixel", "pixel_spark"):
            self.assertEqual(client_for(me).patch(url, {"aura_style": legacy}, format="json").status_code, 400)
        Profile.objects.filter(pk=me.pk).update(aura_style="pixel_spark")
        self.assertEqual(client_for(me).get(url).data["aura_style"], "classic")
        self.assertEqual(client_for(me).get("/api/profiles/current/").data["aura_style"], "classic")

    def test_private_settings_only_in_own_profile(self):
        me, other = make_user("me"), make_user("other", allow_adult=True)
        c = client_for(me)
        self.assertIn("allow_adult", c.get("/api/profiles/current/").data)
        self.assertNotIn("allow_adult", c.get(f"/api/profiles/{other.id}/").data)

    def test_toggle_allow_adult(self):
        me = make_user("me")
        r = client_for(me).patch(f"/api/profiles/{me.id}/", {"allow_adult": True}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["allow_adult"])
        self.assertTrue(Profile.objects.get(pk=me.pk).allow_adult)

    def test_terms_date_is_not_writable(self):
        me = make_user("me")
        client_for(me).patch(f"/api/profiles/{me.id}/", {"terms_accepted_at": "2020-01-01T00:00:00Z"}, format="json")
        self.assertIsNone(Profile.objects.get(pk=me.pk).terms_accepted_at)

    def test_quick_reaction_is_account_setting(self):
        me = make_user("me")
        c = client_for(me)
        self.assertIsNone(c.get("/api/profiles/current/").data["quick_reaction"])
        r = c.patch(f"/api/profiles/{me.id}/", {"quick_reaction": {"key": "🔥", "emoji": "🔥", "junk": 1}}, format="json")
        self.assertEqual((r.status_code, r.data["quick_reaction"]), (200, {"key": "🔥", "emoji": "🔥"}))
        # Свой эмодзи — с картинкой-двойником; другое устройство читает то же.
        custom = {"key": "ce:abc", "emoji": "🐱", "custom": {"url": "s3://e/1.png", "repaint": True}}
        self.assertEqual(c.patch(f"/api/profiles/{me.id}/", {"quick_reaction": custom}, format="json").data["quick_reaction"], custom)
        # Другое устройство (свежая сессия: в тестовом клиенте user.profile кэшируется) читает то же.
        self.assertEqual(client_for(Profile.objects.get(pk=me.pk)).get("/api/profiles/current/").data["quick_reaction"], custom)
        self.assertEqual(c.patch(f"/api/profiles/{me.id}/", {"quick_reaction": {"emoji": "x"}}, format="json").status_code, 400)
        self.assertIsNone(c.patch(f"/api/profiles/{me.id}/", {"quick_reaction": None}, format="json").data["quick_reaction"])
        self.assertNotIn("quick_reaction", client_for(make_user("other")).get(f"/api/profiles/{me.id}/").data)


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class AdultPacksTests(TestCase):
    def setUp(self):
        self.author = make_user("author")
        self.kid = make_user("kid")
        self.adult = make_user("adult", allow_adult=True)
        self.spack = SoundPack.objects.create(name="Грязный", creator=self.author, is_adult=True)
        self.clean = SoundPack.objects.create(name="Чистый", is_default=True)
        # bulk_create обходит save(): там ffmpeg-конверсия, в тестах она не нужна.
        NotificationSound.objects.bulk_create([
            NotificationSound(slug="dirty", name="d", pack=self.spack, file="sounds/d.mp3"),
            NotificationSound(slug="clean", name="c", pack=self.clean, file="sounds/c.mp3"),
        ])
        self.stpack = StickerPack.objects.create(name="18", author=self.author, is_adult=True)
        Sticker.objects.create(pack=self.stpack, file_url="/media/stickers/x.webp", file_name="x.webp")

    def slugs(self, profile):
        return {s["slug"] for s in client_for(profile).get("/api/sounds/").data}

    def test_sound_list_hides_adult_pack_even_if_subscribed(self):
        UserSoundPack.objects.create(user=self.kid, pack=self.spack)
        UserSoundPack.objects.create(user=self.adult, pack=self.spack)
        self.assertEqual(self.slugs(self.kid), {"clean"})
        self.assertEqual(self.slugs(self.adult), {"clean", "dirty"})
        self.assertEqual(self.slugs(self.author), {"clean", "dirty"})

    def test_sound_list_marks_pickable_packs(self):
        """pack_mine — можно ставить себе: вне пака, стандартный, свой или добавленный.
        Чужой публичный пак в каталоге есть (чтобы играть входящие), но pack_mine=False."""
        pub = SoundPack.objects.create(name="Чужой", creator=self.author)
        # bulk_create — без сигнала конверсии в .caf (ffmpeg в тестах не нужен).
        NotificationSound.objects.bulk_create([
            NotificationSound(slug="foreign", name="f", pack=pub, file="sounds/f.mp3"),
            NotificationSound(slug="loose", name="l", file="sounds/l.mp3"),
        ])
        rows = {s["slug"]: s for s in client_for(self.kid).get("/api/sounds/").data}
        self.assertFalse(rows["foreign"]["pack_mine"])
        self.assertTrue(rows["loose"]["pack_mine"])
        self.assertTrue(rows["foreign"]["pack_adult"] is False)
        UserSoundPack.objects.create(user=self.kid, pack=pub)
        rows = {s["slug"]: s for s in client_for(self.kid).get("/api/sounds/").data}
        self.assertTrue(rows["foreign"]["pack_mine"])
        rows = {s["slug"]: s for s in client_for(self.author).get("/api/sounds/").data}
        self.assertTrue(rows["foreign"]["pack_mine"])
        self.assertTrue(rows["dirty"]["pack_adult"])

    def test_sound_list_has_public_packs_of_others(self):
        """Звук друга из его публичного пака должен быть у всех: пуш с ним
        iPhone сыграет, только если файл уже скачан. Приватный — нет."""
        pub = SoundPack.objects.create(name="Друга", creator=self.author)
        priv = SoundPack.objects.create(name="Личный", creator=self.author, is_public=False)
        NotificationSound.objects.bulk_create([
            NotificationSound(slug="friend", name="f", pack=pub, file="sounds/f.mp3"),
            NotificationSound(slug="secret", name="s", pack=priv, file="sounds/s.mp3"),
        ])
        self.assertEqual(self.slugs(self.kid), {"clean", "friend"})
        self.assertEqual(self.slugs(self.author), {"clean", "dirty", "friend", "secret"})
        UserSoundPack.objects.create(user=self.kid, pack=priv)
        self.assertEqual(self.slugs(self.kid), {"clean", "friend", "secret"})

    def test_sound_pack_card_is_locked(self):
        r = client_for(self.kid).get(f"/api/sounds/pack/{self.spack.id}/")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["adult_locked"])
        self.assertEqual(r.data["sounds"], [])
        self.assertEqual(r.data["sounds_count"], 1)
        r = client_for(self.adult).get(f"/api/sounds/pack/{self.spack.id}/")
        self.assertFalse(r.data["adult_locked"])
        self.assertEqual(len(r.data["sounds"]), 1)

    def test_sound_pack_subscribe(self):
        self.assertEqual(client_for(self.kid).post(f"/api/sounds/pack/{self.spack.id}/subscribe/").status_code, 403)
        self.assertEqual(client_for(self.adult).post(f"/api/sounds/pack/{self.spack.id}/subscribe/").status_code, 200)
        self.assertFalse(UserSoundPack.objects.filter(user=self.kid).exists())

    def test_added_packs_hide_adult(self):
        UserSoundPack.objects.create(user=self.kid, pack=self.spack)
        self.assertEqual(client_for(self.kid).get("/api/sounds/added/").data["packs"], [])

    def test_owner_marks_sound_pack(self):
        pack = SoundPack.objects.create(name="Мой", creator=self.author)
        r = client_for(self.author).patch(f"/api/sounds/pack/{pack.id}/", {"is_adult": True}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(SoundPack.objects.get(pk=pack.pk).is_adult)
        self.assertEqual(client_for(self.kid).patch(f"/api/sounds/pack/{pack.id}/", {"is_adult": False}, format="json").status_code, 403)

    def test_rename_still_works(self):
        r = client_for(self.author).patch(f"/api/sounds/pack/{self.spack.id}/", {"name": "Новое"}, format="json")
        self.assertEqual(r.data["name"], "Новое")
        self.assertTrue(r.data["is_adult"])

    def test_sticker_pack_locked_and_stickers_hidden(self):
        kid = client_for(self.kid)
        self.assertTrue(kid.get(f"/api/sticker-packs/{self.stpack.id}/").data["adult_locked"])
        self.assertEqual(len(kid.get(f"/api/stickers/?pack={self.stpack.id}").data), 0)
        self.assertEqual(kid.post(f"/api/sticker-packs/{self.stpack.id}/save/").status_code, 403)
        self.assertEqual(kid.post("/api/sticker-packs/import/", {"share_code": str(self.stpack.id)}, format="json").status_code, 403)
        adult = client_for(self.adult)
        self.assertFalse(adult.get(f"/api/sticker-packs/{self.stpack.id}/").data["adult_locked"])
        self.assertEqual(len(adult.get(f"/api/stickers/?pack={self.stpack.id}").data), 1)
        self.assertEqual(adult.post(f"/api/sticker-packs/{self.stpack.id}/save/").status_code, 200)

    def test_my_packs_hide_pack_marked_later(self):
        UserStickerPack.objects.create(user=self.kid, pack=self.stpack)
        UserStickerPack.objects.create(user=self.author, pack=self.stpack)
        self.assertEqual(len(client_for(self.kid).get("/api/sticker-packs/my_packs/").data), 0)
        self.assertEqual(len(client_for(self.author).get("/api/sticker-packs/my_packs/").data), 1)

    def test_only_author_edits_sticker_pack(self):
        r = client_for(self.kid).patch(f"/api/sticker-packs/{self.stpack.id}/", {"is_adult": False}, format="json")
        self.assertEqual(r.status_code, 403)
        r = client_for(self.author).patch(f"/api/sticker-packs/{self.stpack.id}/", {"is_adult": False}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(StickerPack.objects.get(pk=self.stpack.pk).is_adult)


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class StarterPetTests(TestCase):
    """Стартовые питомцы — всем: завести себе и сменить вид может каждый, выдать другому — только админ."""

    def test_anyone_adopts_and_switches(self):
        from .models import Pet
        me, other = make_user("starter_me"), make_user("starter_other")
        c = client_for(me)
        self.assertEqual(c.post("/api/pets/grant/", {"profile_id": str(other.id), "species": "dog"}, format="json").status_code, 403)
        r = c.post("/api/pets/grant/", {"profile_id": str(me.id), "species": "frog"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(Pet.objects.get(owner=me).species, "frog")
        r = client_for(me).patch("/api/pets/mine/", {"species": "bunny", "sex": "f"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(Pet.objects.get(owner=me).species, "bunny")
        self.assertFalse(Pet.objects.filter(owner=other).exists())


class AuraGiftTests(TestCase):
    """Ауры-подарки (chat/aura_gifts.py): неон и пиксельное пламя сами приходят
    премиуму, гирлянда — только выдачей; надеть можно только подаренную."""

    def premium(self, name):
        return make_user(name, premium_until=timezone.now() + timedelta(days=30))

    def test_premium_gets_neon_and_fire_once(self):
        me = self.premium("aura_prem")
        r = client_for(me).get("/api/auras/gifts/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(sorted(g["style"] for g in r.data["gifts"]), ["neon", "pixel_fire"])
        self.assertTrue(all(g["source"] == "premium" and not g["seen"] for g in r.data["gifts"]))
        again = client_for(me).get("/api/auras/gifts/")
        self.assertEqual(sorted(g["id"] for g in again.data["gifts"]), sorted(g["id"] for g in r.data["gifts"]))

    def test_free_user_gets_nothing_and_cannot_wear(self):
        me = make_user("aura_free")
        c = client_for(me)
        self.assertEqual(c.get("/api/auras/gifts/").data["gifts"], [])
        self.assertEqual(c.patch(f"/api/profiles/{me.id}/", {"aura_style": "neon"}, format="json").status_code, 400)
        self.assertEqual(c.patch(f"/api/profiles/{me.id}/", {"aura_style": "pixel"}, format="json").status_code, 400)
        self.assertEqual(c.patch(f"/api/profiles/{me.id}/", {"aura_style": "classic"}, format="json").status_code, 200)

    def test_accept_wears_and_stays_after_premium(self):
        me = self.premium("aura_wear")
        gifts = client_for(me).get("/api/auras/gifts/").data["gifts"]
        neon = [g for g in gifts if g["style"] == "neon"][0]
        r = client_for(me).post(f"/api/auras/gifts/{neon['id']}/accept/", {"apply": True}, format="json")
        self.assertEqual((r.status_code, r.data["aura_style"], r.data["gift"]["seen"]), (200, "neon", True))
        # Премиум кончился — подарок и надетая аура остаются, другие видят неон.
        me.premium_until = timezone.now() - timedelta(days=1)
        me.save(update_fields=["premium_until"])
        other = make_user("aura_viewer")
        self.assertEqual(client_for(other).get(f"/api/profiles/{me.id}/").data["aura_style"], "neon")
        self.assertEqual(client_for(me).patch(f"/api/profiles/{me.id}/", {"aura_style": "pixel_fire"}, format="json").status_code, 200)

    def test_garland_only_by_admin_grant(self):
        me = self.premium("aura_gar")
        self.assertNotIn("garland", [g["style"] for g in client_for(me).get("/api/auras/gifts/").data["gifts"]])
        self.assertEqual(client_for(me).post("/api/auras/gifts/grant/", {"profile_id": str(me.id), "style": "garland"}, format="json").status_code, 403)
        admin = make_user("aura_admin", role="admin")
        r = client_for(admin).post("/api/auras/gifts/grant/", {"profile_id": str(me.id), "style": "garland", "note": "С Новым годом"}, format="json")
        self.assertEqual((r.status_code, r.data["gift"]["style"], r.data["gift"]["source"]), (200, "garland", "grant"))
        self.assertEqual(client_for(admin).post("/api/auras/gifts/grant/", {"profile_id": str(me.id), "style": "rainbow"}, format="json").status_code, 400)
        self.assertIn("garland", [g["style"] for g in client_for(me).get("/api/auras/gifts/").data["gifts"]])

    def test_legacy_pixel_style_shown_as_classic(self):
        me = make_user("aura_legacy", aura_style="pixel_spark")
        self.assertEqual(client_for(make_user("aura_look")).get(f"/api/profiles/{me.id}/").data["aura_style"], "classic")


class PetEditionTests(TestCase):
    """Лимитированные питомцы (chat/pet_editions.py): Миса-Миса — 100 номеров,
    сама приходит подписчикам премиума, остаётся навсегда, выбрать может только владелец."""

    def setUp(self):
        from .models import PetEdition
        self.ed = PetEdition.objects.get(species="misa")  # заведена миграцией 0148

    def premium(self, name):
        return make_user(name, premium_until=timezone.now() + timedelta(days=30))

    def test_premium_gets_numbered_copy_once(self):
        me = self.premium("misa_prem")
        r = client_for(me).get("/api/pets/gifts/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data["gifts"]), 1)
        g = r.data["gifts"][0]
        self.assertEqual((g["species"], g["serial"], g["edition_size"], g["source"], g["seen"]), ("misa", 1, 100, "premium", False))
        # Повторный запрос — тот же экземпляр, номер не растёт.
        again = client_for(me).get("/api/pets/gifts/")
        self.assertEqual([x["id"] for x in again.data["gifts"]], [g["id"]])
        self.ed.refresh_from_db()
        self.assertEqual(self.ed.issued_count, 1)
        misa = [e for e in again.data["editions"] if e["species"] == "misa"][0]
        self.assertTrue(misa["owned"])
        # Второй подписчик — следующий номер.
        self.assertEqual(client_for(self.premium("misa_prem2")).get("/api/pets/gifts/").data["gifts"][0]["serial"], 2)

    def test_free_user_gets_nothing_and_cannot_pick(self):
        from .models import Pet
        me = make_user("misa_free")
        self.assertEqual(client_for(me).get("/api/pets/gifts/").data["gifts"], [])
        self.assertEqual(client_for(me).post("/api/pets/grant/", {"profile_id": str(me.id), "species": "misa"}, format="json").status_code, 403)
        Pet.objects.create(owner=me, species="cat")
        self.assertEqual(client_for(me).patch("/api/pets/mine/", {"species": "misa"}, format="json").status_code, 403)

    def test_sold_out(self):
        self.ed.edition_size, self.ed.issued_count = 1, 1
        self.ed.save()
        self.assertEqual(client_for(self.premium("misa_late")).get("/api/pets/gifts/").data["gifts"], [])

    def test_accept_applies_and_stays_after_premium(self):
        from .models import Pet
        me = self.premium("misa_take")
        Pet.objects.create(owner=me, species="cat", color="ginger")
        gift = client_for(me).get("/api/pets/gifts/").data["gifts"][0]
        r = client_for(me).post(f"/api/pets/gifts/{gift['id']}/accept/", {"apply": True}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        pet = Pet.objects.get(owner=me)
        self.assertEqual((pet.species, pet.color), ("misa", ""))
        self.assertTrue(r.data["gift"]["seen"])
        # Премиум кончился — экземпляр остаётся, выбрать снова можно, номер в карточке.
        me.premium_until = timezone.now() - timedelta(days=1)
        me.save(update_fields=["premium_until"])
        self.assertEqual(client_for(me).patch("/api/pets/mine/", {"species": "cat"}, format="json").status_code, 200)
        r = client_for(me).patch("/api/pets/mine/", {"species": "misa"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["pet"]["edition"], {"serial": 1, "edition_size": 100})

    def test_admin_grant(self):
        admin = make_user("misa_admin", role="admin")
        friend = make_user("misa_friend")
        c = client_for(friend)
        self.assertEqual(c.post("/api/pets/gifts/grant/", {"profile_id": str(friend.id), "species": "misa"}, format="json").status_code, 403)
        r = client_for(admin).post("/api/pets/gifts/grant/", {"profile_id": str(friend.id), "species": "misa", "note": "Больше всех сообщений"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data["gift"]["source"], r.data["gift"]["note"]), ("grant", "Больше всех сообщений"))
        self.assertEqual(c.get("/api/pets/gifts/").data["gifts"][0]["serial"], 1)


class VoiceProcessTests(TestCase):
    """Голосовые на сервере (views._process_voice): пустой второй канал — берём живой,
    всё в моно, громкость выравнивается (жалоба 01.12: у knopech тихо и только слева)."""

    def setUp(self):
        import shutil
        if not shutil.which("ffmpeg"):
            self.skipTest("нет ffmpeg")
        import tempfile
        self.dir = tempfile.mkdtemp()

    def tearDown(self):
        import shutil
        shutil.rmtree(getattr(self, "dir", ""), ignore_errors=True)

    def make(self, name, af, ac):
        import subprocess, os
        path = os.path.join(self.dir, name)
        # «речь»: тон с огибающей, 4 с
        subprocess.run(["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-f", "lavfi", "-i",
                        "sine=frequency=330:duration=4,volume='0.5+0.5*sin(2*PI*t*3)':eval=frame",
                        "-af", af, "-ac", str(ac), path], check=True)
        return path

    def probe(self, path):
        import json, subprocess, re
        info = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=channels,codec_name",
                                          "-of", "json", path], capture_output=True, text=True).stdout)["streams"][0]
        err = subprocess.run(["ffmpeg", "-nostdin", "-i", path, "-af", "volumedetect", "-f", "null", "-"],
                             capture_output=True, text=True).stderr
        mean = float(re.search(r"mean_volume: (-?[\d.]+) dB", err).group(1))
        return info["channels"], info["codec_name"], mean

    def test_left_only_quiet_stereo_becomes_loud_mono(self):
        from .views import _process_voice
        # тихо (-30 дБ) и только в левом канале, правый — тишина
        src = self.make("left.wav", "volume=0.03,pan=stereo|c0=c0|c1=0*c0", 2)
        _, _, before = self.probe(src)
        out = _process_voice(src)
        self.assertTrue(out.endswith(".m4a"))
        ch, codec, after = self.probe(out)
        self.assertEqual((ch, codec), (1, "aac"))
        self.assertGreater(after - before, 12)  # заметно громче

    def test_normal_mono_stays_mono_and_level(self):
        from .views import _process_voice
        src = self.make("mono.wav", "volume=0.5", 1)
        out = _process_voice(src)
        ch, codec, after = self.probe(out)
        self.assertEqual((ch, codec), (1, "aac"))
        self.assertGreater(after, -30)
        self.assertLess(after, -10)


class PetTrickTests(TestCase):
    """Встряхнул телефон — у премиум-питомца «голова кругом» (chat/pets.py PetTrickView)."""

    def setUp(self):
        from django.core.cache import cache
        from .models import Pet, Chat, ChatParticipant
        cache.clear()
        self.me, self.friend = make_user("trick_me"), make_user("trick_friend")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.friend):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.pet = Pet.objects.create(owner=self.me, species="misa", chat=self.chat)

    def trick(self, who=None, trick="dizzy"):
        return client_for(who or self.me).post(f"/api/pets/{self.pet.id}/trick/", {"trick": trick}, format="json")

    def test_owner_premium_pet_in_chat_once_per_cooldown(self):
        r = self.trick()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertNotIn("throttled", r.data)
        self.assertTrue(self.trick().data.get("throttled"))

    def test_rules(self):
        self.assertEqual(self.trick(self.friend).status_code, 404)  # чужой питомец
        self.assertEqual(self.trick(trick="fly").status_code, 400)
        self.pet.species = "cat"; self.pet.save()
        self.assertEqual(self.trick().status_code, 400)  # обычный питомец не умеет
        self.pet.species = "misa"; self.pet.chat = None; self.pet.save()
        self.assertEqual(self.trick().status_code, 409)  # дома


class CollectionOfTests(TestCase):
    """Чужая коллекция в профиле: карточки видны, подпись «за что выдано» — только владельцу."""

    def test_view_others_collection_hides_note(self):
        from .models import CollectibleSeries, CollectibleCard
        owner, guest = make_user("coll_owner"), make_user("coll_guest")
        s = CollectibleSeries.objects.create(creator=owner, title="Тест", artwork_ref="cards/x/a.webp", edition_size=5, issued_count=1)
        CollectibleCard.objects.create(series=s, owner=owner, serial=1, note="За победу")
        r = client_for(guest).get(f"/api/collectibles/of/{owner.id}/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((len(r.data["cards"]), r.data["cards"][0]["note"], r.data["owner"]["username"]), (1, "", "coll_owner"))
        mine = client_for(owner).get(f"/api/collectibles/of/{owner.id}/")
        self.assertEqual(mine.data["cards"][0]["note"], "За победу")


class PetDeleteTests(TestCase):
    """Хозяин отпускает питомца: запись удалена, повтор — 404, чужого не тронуть."""

    def test_owner_deletes_pet(self):
        from .models import Pet
        me, other = make_user("petdel_me"), make_user("petdel_other")
        chat = Chat.objects.create(kind="direct")
        for p in (me, other):
            ChatParticipant.objects.create(chat=chat, user=p)
        Pet.objects.create(owner=me, species="cat", chat=chat)
        Pet.objects.create(owner=other, species="dog")
        r = client_for(me).delete("/api/pets/mine/")
        self.assertEqual(r.status_code, 204)
        self.assertFalse(Pet.objects.filter(owner=me).exists())
        self.assertTrue(Pet.objects.filter(owner=other).exists())
        self.assertEqual(client_for(me).delete("/api/pets/mine/").status_code, 404)


class NavTabsTests(TestCase):
    """Нижнее меню как док: порядок вкладок в профиле, чаты и профиль — всегда."""

    def test_nav_tabs_saved_and_cleaned(self):
        me = make_user("dock_me")
        c = client_for(me)
        r = c.patch(f"/api/profiles/{me.id}/", {"nav_tabs": ["music", "chat", "bogus", "chat", "saved"]}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        me.refresh_from_db()
        self.assertEqual(me.nav_tabs, ["music", "chat", "saved", "profile"])
        self.assertEqual(client_for(me).get("/api/profiles/current/").data["nav_tabs"], ["music", "chat", "saved", "profile"])
        c.patch(f"/api/profiles/{me.id}/", {"nav_tabs": None}, format="json")
        me.refresh_from_db()
        self.assertIsNone(me.nav_tabs)


class BlockerCannotWriteTests(TestCase):
    """Заблокировал — в личку ему не пишу, пока не разблокирую; ему блокировка
    не видна; в общей группе пишем оба."""

    def setUp(self):
        self.a = make_user("blk_a")
        self.b = make_user("blk_b")
        self.direct = Chat.objects.create(kind="direct")
        self.group = Chat.objects.create(kind="direct", is_group=True, name="общая")
        for c in (self.direct, self.group):
            for p in (self.a, self.b):
                ChatParticipant.objects.create(chat=c, user=p)

    def _send(self, who, chat):
        return client_for(who).post("/api/messages/", {"chat": str(chat.id), "content": "привет"}, format="json")

    def test_blocker_cannot_write_in_direct(self):
        client_for(self.a).post("/api/blocks/", {"profile_id": str(self.b.id)}, format="json")
        r = self._send(self.a, self.direct)
        self.assertEqual(r.status_code, 403)
        self.assertTrue(r.data.get("you_blocked"))
        self.assertEqual(self._send(self.b, self.direct).status_code, 201)
        self.assertEqual(self._send(self.a, self.group).status_code, 201)
        src = Message.objects.filter(chat=self.group, sender=self.a).first()
        r = client_for(self.a).post(f"/api/messages/{src.id}/forward/", {"chat_id": str(self.direct.id)}, format="json")
        self.assertEqual(r.status_code, 403)
        client_for(self.a).delete("/api/blocks/", {"profile_id": str(self.b.id)}, format="json")
        self.assertEqual(self._send(self.a, self.direct).status_code, 201)


class ModerationNoticeTests(TestCase):
    """App Store 1.2: жалоба и блокировка доходят до модераторов пушем (разбор за сутки)."""

    def setUp(self):
        self.a = make_user("mod_a")
        self.b = make_user("mod_b")
        self.staff = make_user("mod_staff", role="admin")

    def _staff_msgs(self):
        from .moderation import REPORTS_CHAT_NAME
        return list(Message.objects.filter(chat__name=REPORTS_CHAT_NAME).values_list("content", flat=True))

    def test_report_context_survives_deletion(self):
        from .models import Report
        from .admin import ReportAdmin
        from unittest.mock import patch
        chat = Chat.objects.create(kind="group", name="Группа <b>тест</b>")
        msg = Message.objects.create(chat=chat, sender=self.b, voice_url="/private/audio")
        with patch("chat.views._notify_new_message"):
            res = client_for(self.a).post("/api/reports/", {
                "target_type": "message", "target_id": str(msg.id), "reason": "spam",
            }, format="json")
        self.assertEqual(res.status_code, 201)
        text = self._staff_msgs()[0]
        self.assertIn(f"/admin/chat/message/{msg.id}/change/", text)
        self.assertIn("Голосовое сообщение", text)
        self.assertNotIn("/private/audio", text)
        self.assertNotIn("wyx.su/c/", text)
        msg.delete()
        report = Report.objects.get(pk=res.data["id"])
        self.assertIn(str(chat.id), report.snapshot)
        self.assertIn("&lt;b&gt;тест", ReportAdmin(Report, None).target_preview(report))

    def test_public_post_link_and_wall(self):
        from .views import _report_snapshot
        chat = Chat.objects.create(kind="channel", is_public=True, name="Новости")
        msg = Message.objects.create(chat=chat, sender=self.b, content="Текст поста")
        snapshot, _ = _report_snapshot("message", msg.id)
        self.assertIn("Канал «Новости»", snapshot)
        self.assertIn(f"/c/{chat.id}?post={msg.id}", snapshot)
        chat.kind = "wall"
        chat.save()
        snapshot, _ = _report_snapshot("message", msg.id)
        self.assertIn("Стена", snapshot)
        self.assertIn("Текст поста", snapshot)
        self.assertNotIn("/c/", snapshot)

    def test_profile_report_names_part_and_links_profile(self):
        from unittest.mock import patch
        with patch("chat.views._notify_new_message"):
            res = client_for(self.a).post("/api/reports/", {
                "target_type": "user", "target_id": str(self.b.id), "reason": "spam",
                "profile_part": "name",
            }, format="json")
        self.assertEqual(res.status_code, 201)
        text = self._staff_msgs()[0]
        self.assertIn("Имя пользователя «mod_b»", text)
        self.assertIn("https://wyx.su/u/mod_b", text)

    def test_report_pushes_staff(self):
        from unittest import mock
        with mock.patch("chat.views._notify_new_message") as push:
            r = client_for(self.a).post("/api/reports/", {"target_type": "user", "target_id": str(self.b.id), "reason": "abuse"}, format="json")
        self.assertIn(r.status_code, (200, 201), r.data)
        self.assertTrue(any("mod_b" in m for m in self._staff_msgs()))
        self.assertEqual(push.call_count, 1)

    def test_block_notifies_staff_once(self):
        from unittest import mock
        with mock.patch("chat.views._notify_new_message") as push:
            client_for(self.a).post("/api/blocks/", {"profile_id": str(self.b.id)}, format="json")
            client_for(self.a).post("/api/blocks/", {"profile_id": str(self.b.id)}, format="json")  # повтор — без второй заметки
        notes = [m for m in self._staff_msgs() if m.startswith("🚫 Блокировка")]
        self.assertEqual(len(notes), 1)
        self.assertIn("mod_a", notes[0]); self.assertIn("mod_b", notes[0])
        self.assertEqual(push.call_count, 1)


class DeleteAccountTests(TestCase):
    def setUp(self):
        self.me = make_user("me")
        self.friend = make_user("friend")
        self.direct = Chat.objects.create(kind="direct")
        self.group = Chat.objects.create(kind="group", is_group=True, name="G", creator=self.me)
        self.channel = Chat.objects.create(kind="channel", name="C", username="chan", creator=self.me)
        for chat in (self.direct, self.group):
            ChatParticipant.objects.create(chat=chat, user=self.me)
            ChatParticipant.objects.create(chat=chat, user=self.friend)
        ChatParticipant.objects.create(chat=self.channel, user=self.me)
        Message.objects.create(chat=self.group, sender=self.me, content="моё")
        Message.objects.create(chat=self.group, sender=self.friend, content="чужое")
        Message.objects.create(chat=self.direct, sender=self.friend, content="личка")
        pack = SoundPack.objects.create(name="P", creator=self.me)
        NotificationSound.objects.bulk_create([NotificationSound(slug="mine", name="m", pack=pack, file="sounds/m.mp3")])
        bot_user = User.objects.create_user(username="bot1")
        Profile.objects.create(user=bot_user, username="bot1", is_bot=True, bot_owner=self.me)

    def test_wrong_password(self):
        r = client_for(self.me).post("/api/account/delete/", {"password": "nope"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertTrue(User.objects.filter(username="me").exists())

    def test_superuser_is_protected(self):
        self.me.user.is_superuser = True
        self.me.user.save()
        r = client_for(self.me).post("/api/account/delete/", {"password": "pass-12345"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertTrue(User.objects.filter(username="me").exists())

    def test_delete_removes_everything_of_mine_only(self):
        r = client_for(self.me).post("/api/account/delete/", {"password": "pass-12345"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(User.objects.filter(username="me").exists())
        self.assertFalse(Profile.objects.filter(username="me").exists())
        self.assertFalse(User.objects.filter(username="bot1").exists())
        self.assertFalse(Chat.objects.filter(pk=self.direct.pk).exists())
        self.assertFalse(Chat.objects.filter(pk=self.channel.pk).exists())
        self.assertFalse(SoundPack.objects.filter(name="P").exists())
        self.assertFalse(NotificationSound.objects.filter(slug="mine").exists())
        # группа и чужие сообщения на месте
        self.assertTrue(Chat.objects.filter(pk=self.group.pk).exists())
        self.assertEqual(list(Message.objects.filter(chat=self.group).values_list("content", flat=True)), ["чужое"])
        self.assertTrue(User.objects.filter(username="friend").exists())

    def test_login_fails_after_delete(self):
        client_for(self.me).post("/api/account/delete/", {"password": "pass-12345"}, format="json")
        r = APIClient().post("/api/token/", {"username": "me", "password": "pass-12345"}, format="json")
        self.assertEqual(r.status_code, 401)


def theme_body(**over):
    colors = {k: "#202020" for k in (
        "background", "surface1", "surface2", "surface3", "surface4", "primary", "primaryDeep", "accent",
        "destructive", "success", "online", "amber", "border", "divider", "ring", "accentSoft",
        "bubbleOwn", "bubbleIn", "chatCanvas")}
    colors.update({k: "#FFFFFF" for k in (
        "foreground", "mutedForeground", "subtleForeground", "primaryForeground", "accentForeground",
        "destructiveForeground", "successForeground", "ink", "bubbleOwnFg", "bubbleInFg")})
    body = {
        "name": "Ночная", "base": "dark", "colors": colors,
        "shape": {"style": "flat", "radius": 12, "radiusField": 10, "borderWidth": 1, "shadowOffset": 0,
                  "iconStroke": 1.5, "rowCards": False, "floatingNav": False},
    }
    body.update(over)
    return body


class ChatMuteTests(TestCase):
    """Уведомления чата выключены у себя: навсегда или на 1, 4, 8 часов (как в Telegram)."""
    def setUp(self):
        from .models import Chat, ChatParticipant
        self.me, self.peer = make_user("me"), make_user("peer")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.chat, user=p)

    def mute(self, span):
        return client_for(self.me).post(f"/api/chats/{self.chat.id}/mute/", {"for": span}, format="json")

    def test_mute_for_hours_then_expires(self):
        from datetime import timedelta
        from django.utils import timezone
        from .models import ChatParticipant
        from .views import muted_ids
        r = self.mute("4h")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data["muted"])
        self.assertIsNotNone(r.data["muted_until"])
        self.assertIn(self.me.id, set(muted_ids(self.chat.id)))
        row = client_for(self.me).get("/api/chats/").data
        row = next(c for c in (row["results"] if isinstance(row, dict) else row) if c["id"] == str(self.chat.id))
        self.assertTrue(row["muted"])
        # Срок вышел — снова со звуком, и в списке тоже.
        ChatParticipant.objects.filter(chat=self.chat, user=self.me).update(muted_until=timezone.now() - timedelta(minutes=1))
        self.assertNotIn(self.me.id, set(muted_ids(self.chat.id)))

    def test_forever_and_off(self):
        from .views import muted_ids
        self.assertTrue(self.mute("forever").data["muted"])
        self.assertIn(self.me.id, set(muted_ids(self.chat.id)))
        self.assertNotIn(self.peer.id, set(muted_ids(self.chat.id)))
        r = self.mute("off")
        self.assertFalse(r.data["muted"])
        self.assertNotIn(self.me.id, set(muted_ids(self.chat.id)))
        self.assertEqual(self.mute("2h").status_code, 400)

    def test_not_participant(self):
        stranger = make_user("stranger")
        r = client_for(stranger).post(f"/api/chats/{self.chat.id}/mute/", {"for": "1h"}, format="json")
        self.assertIn(r.status_code, (403, 404))


class UnreadCountTests(TestCase):
    """Счётчик непрочитанных — только то, что видно в ленте (баг-репорт 76b414b8)."""
    def test_hidden_messages_not_counted(self):
        from .models import Chat, ChatParticipant, Message, Block
        from .views import unread_messages
        me, peer, spammer = make_user("me"), make_user("peer"), make_user("spammer")
        chat = Chat.objects.create(kind="direct")
        group = Chat.objects.create(kind="direct", is_group=True, name="g")
        for c, people in ((chat, (me, peer)), (group, (me, peer, spammer))):
            for p in people:
                ChatParticipant.objects.create(chat=c, user=p)
        Message.objects.create(chat=chat, sender=peer, content="видно")
        Message.objects.create(chat=chat, sender=peer, content="удалено у всех", deleted_for_all=True)
        hidden = Message.objects.create(chat=chat, sender=peer, content="скрыто у себя")
        hidden.deleted_for.add(me)
        Message.objects.create(chat=group, sender=spammer, content="от заблокированного")
        Message.objects.create(chat=group, sender=peer, content="видно в группе")
        Block.objects.create(blocker=me, blocked=spammer)
        by_chat = {str(r["chat_id"]): r["n"] for r in unread_messages(me).values("chat_id").annotate(n=models.Count("id"))}
        self.assertEqual(by_chat, {str(chat.id): 1, str(group.id): 1})


class ThemeTests(TestCase):
    def setUp(self):
        self.author = make_user("author")
        self.fan = make_user("fan")

    def create(self, **over):
        return client_for(self.author).post("/api/themes/", theme_body(**over), format="json")

    def test_create_and_list(self):
        r = self.create()
        self.assertEqual(r.status_code, 201)
        self.assertTrue(r.data["mine"])
        self.assertEqual(r.data["colors"]["background"], "#202020")
        self.assertEqual(len(client_for(self.author).get("/api/themes/").data["themes"]), 1)
        self.assertEqual(client_for(self.fan).get("/api/themes/").data["themes"], [])

    def test_unknown_keys_are_dropped(self):
        body = theme_body()
        body["css"] = "body{display:none}"
        body["colors"]["evil"] = "url(javascript:alert(1))"
        body["shape"]["position"] = "fixed"
        r = client_for(self.author).post("/api/themes/", body, format="json")
        self.assertEqual(r.status_code, 201)
        from .models import Theme
        data = Theme.objects.get(pk=r.data["id"]).data
        self.assertNotIn("css", data)
        self.assertNotIn("evil", data["colors"])
        self.assertNotIn("position", data["shape"])

    def test_rejects_bad_values(self):
        bad_color = theme_body(); bad_color["colors"]["primary"] = "red; background:url(x)"
        bad_radius = theme_body(); bad_radius["shape"]["radius"] = 5000
        bad_flag = theme_body(); bad_flag["shape"]["rowCards"] = "yes"
        missing = theme_body(); del missing["colors"]["ink"]
        for body in (bad_color, bad_radius, bad_flag, missing, theme_body(name="  "), theme_body(base="sepia")):
            self.assertEqual(client_for(self.author).post("/api/themes/", body, format="json").status_code, 400)

    def test_optional_colors(self):
        # Рамка треугольников и питомец (01.11) — необязательные: без них тема
        # прежняя, с ними — сохраняются; мимо hex — отказ, как у остальных.
        from .models import Theme
        r = self.create()
        self.assertEqual(r.status_code, 201)
        self.assertNotIn("pet", Theme.objects.get(pk=r.data["id"]).data["colors"])
        body = theme_body(); body["colors"]["triRim"] = "#ff00aa"; body["colors"]["pet"] = "#7c3aed"
        r = client_for(self.author).post("/api/themes/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        colors = Theme.objects.get(pk=r.data["id"]).data["colors"]
        self.assertEqual((colors["triRim"], colors["pet"]), ("#FF00AA", "#7C3AED"))
        bad = theme_body(); bad["colors"]["pet"] = "green"
        self.assertEqual(client_for(self.author).post("/api/themes/", bad, format="json").status_code, 400)

    def test_accepts_unreadable_theme(self):
        # Красить можно как угодно (30.10): низкий контраст — только
        # предупреждение в редакторе, сервер тему принимает.
        body = theme_body()
        body["colors"]["foreground"] = "#222222"  # тёмным по тёмному
        r = client_for(self.author).post("/api/themes/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)

    def test_install_flow(self):
        tid = self.create().data["id"]
        fan = client_for(self.fan)
        self.assertFalse(fan.get(f"/api/themes/{tid}/").data["installed"])
        self.assertEqual(fan.post(f"/api/themes/{tid}/install/").status_code, 200)
        listed = fan.get("/api/themes/").data["themes"]
        self.assertEqual([t["id"] for t in listed], [tid])
        self.assertTrue(listed[0]["installed"])
        self.assertFalse(listed[0]["mine"])
        self.assertEqual(listed[0]["installs"], 1)
        # активная тема сбрасывается, если тему убрали
        fan.patch(f"/api/profiles/{self.fan.id}/", {"active_theme": tid}, format="json")
        # новый клиент: force_authenticate держит одного User на все запросы, а
        # с ним и закешированный профиль в состоянии до PATCH
        fan = client_for(self.fan)
        fan.delete(f"/api/themes/{tid}/install/")
        self.assertEqual(Profile.objects.get(pk=self.fan.pk).active_theme, "")
        self.assertEqual(fan.get("/api/themes/").data["themes"], [])

    def test_only_author_edits_and_deletes(self):
        tid = self.create().data["id"]
        fan = client_for(self.fan)
        self.assertEqual(fan.patch(f"/api/themes/{tid}/", theme_body(name="Чужая"), format="json").status_code, 403)
        self.assertEqual(fan.delete(f"/api/themes/{tid}/").status_code, 403)
        r = client_for(self.author).patch(f"/api/themes/{tid}/", theme_body(name="Новая"), format="json")
        self.assertEqual(r.data["name"], "Новая")
        self.assertEqual(client_for(self.author).delete(f"/api/themes/{tid}/").status_code, 200)

    def test_private_theme_hidden_from_others(self):
        tid = self.create(is_public=False).data["id"]
        self.assertEqual(client_for(self.fan).get(f"/api/themes/{tid}/").status_code, 404)
        self.assertEqual(client_for(self.fan).post(f"/api/themes/{tid}/install/").status_code, 404)
        self.assertEqual(client_for(self.author).get(f"/api/themes/{tid}/").status_code, 200)

    def test_active_theme_in_own_profile(self):
        c = client_for(self.author)
        self.assertEqual(c.patch(f"/api/profiles/{self.author.id}/", {"active_theme": "neo"}, format="json").status_code, 200)
        self.assertEqual(client_for(self.author).get("/api/profiles/current/").data["active_theme"], "neo")
        self.assertEqual(c.patch(f"/api/profiles/{self.author.id}/", {"active_theme": "<script>"}, format="json").status_code, 400)
        self.assertNotIn("active_theme", client_for(self.fan).get(f"/api/profiles/{self.author.id}/").data)

    def test_theme_survives_author_deletion(self):
        tid = self.create().data["id"]
        client_for(self.fan).post(f"/api/themes/{tid}/install/")
        client_for(self.author).post("/api/account/delete/", {"password": "pass-12345"}, format="json")
        r = client_for(self.fan).get(f"/api/themes/{tid}/")
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.data["author"])

    def test_report_theme(self):
        tid = self.create().data["id"]
        r = client_for(self.fan).post("/api/reports/", {"target_type": "theme", "target_id": tid, "reason": "other"}, format="json")
        self.assertIn(r.status_code, (200, 201))


class ChatOrderTests(TestCase):
    """Порядок списка чатов: закреплённые сверху, остальные по последнему
    сообщению. Закрепление личное — у собеседника свой порядок."""

    def setUp(self):
        from django.utils import timezone as tz
        import datetime
        self.me = make_user("me")
        self.a, self.b, self.c = make_user("a"), make_user("b"), make_user("c")
        now = tz.now()
        self.chats = {}
        for i, peer in enumerate((self.a, self.b, self.c)):
            chat = Chat.objects.create(kind="direct")
            ChatParticipant.objects.create(chat=chat, user=self.me)
            ChatParticipant.objects.create(chat=chat, user=peer)
            m = Message.objects.create(chat=chat, sender=peer, content=peer.username)
            # i=0 самый старый, i=2 самый свежий
            Message.objects.filter(pk=m.pk).update(created_at=now - datetime.timedelta(minutes=10 - i * 4))
            self.chats[peer.username] = chat

    def order(self, profile=None):
        r = client_for(profile or self.me).get("/api/chats/")
        self.assertEqual(r.status_code, 200)
        names = []
        for row in r.data:
            other = [p["username"] for p in row["participants"] if p["username"] != (profile or self.me).username]
            names.append(other[0] if other else "?")
        return names

    def test_sorted_by_last_message(self):
        self.assertEqual(self.order(), ["c", "b", "a"])

    def test_new_message_lifts_chat(self):
        Message.objects.create(chat=self.chats["a"], sender=self.a, content="ещё")
        self.assertEqual(self.order()[0], "a")

    def test_pin_moves_to_top_and_is_personal(self):
        c = client_for(self.me)
        self.assertEqual(c.post(f"/api/chats/{self.chats['a'].id}/pin/").status_code, 200)
        self.assertEqual(self.order(), ["a", "c", "b"])
        # у собеседника порядок не изменился: закрепление своё у каждого
        self.assertIsNone(client_for(self.a).get("/api/chats/").data[0]["pinned_at"])

    def test_latest_pin_on_top(self):
        c = client_for(self.me)
        c.post(f"/api/chats/{self.chats['a'].id}/pin/")
        c.post(f"/api/chats/{self.chats['b'].id}/pin/")
        self.assertEqual(self.order(), ["b", "a", "c"])

    def test_unpin_returns_to_time_order(self):
        c = client_for(self.me)
        c.post(f"/api/chats/{self.chats['a'].id}/pin/")
        self.assertEqual(client_for(self.me).delete(f"/api/chats/{self.chats['a'].id}/pin/").status_code, 200)
        self.assertEqual(self.order(), ["c", "b", "a"])
        self.assertTrue(all(row["pinned_at"] is None for row in client_for(self.me).get("/api/chats/").data))

    def test_pin_requires_membership(self):
        other = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=other, user=self.a)
        self.assertEqual(client_for(self.me).post(f"/api/chats/{other.id}/pin/").status_code, 404)

    def test_last_message_at_in_payload(self):
        row = client_for(self.me).get("/api/chats/").data[0]
        self.assertIsNotNone(row["last_message_at"])


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class SoundPackCoverTests(TestCase):
    """Обложка пака звуков: ставит только владелец, без неё клиент рисует свою."""

    def setUp(self):
        self.author = make_user("author")
        self.other = make_user("other")
        self.pack = SoundPack.objects.create(name="Пак", creator=self.author)

    def png(self, name="cover.png"):
        from django.core.files.uploadedfile import SimpleUploadedFile
        # Минимальный валидный PNG: вьюха проверяет расширение и размер.
        blob = (b"\x89PNG\r\n\x1a\n" + b"\x00" * 64)
        return SimpleUploadedFile(name, blob, content_type="image/png")

    def url(self):
        return f"/api/sounds/pack/{self.pack.id}/cover/"

    def test_owner_sets_and_clears_cover(self):
        c = client_for(self.author)
        r = c.post(self.url(), {"file": self.png()}, format="multipart")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["cover_url"].startswith("/media/packs/"))
        self.assertTrue(SoundPack.objects.get(pk=self.pack.pk).cover_url)
        r = client_for(self.author).delete(self.url())
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.data["cover_url"])
        self.assertEqual(SoundPack.objects.get(pk=self.pack.pk).cover_url, "")

    def test_only_owner(self):
        self.assertEqual(client_for(self.other).post(self.url(), {"file": self.png()}, format="multipart").status_code, 403)
        self.assertEqual(client_for(self.other).delete(self.url()).status_code, 403)

    def test_rejects_non_image_and_missing(self):
        c = client_for(self.author)
        from django.core.files.uploadedfile import SimpleUploadedFile
        bad = SimpleUploadedFile("song.mp3", b"\x00" * 16, content_type="audio/mpeg")
        self.assertEqual(c.post(self.url(), {"file": bad}, format="multipart").status_code, 400)
        self.assertEqual(client_for(self.author).post(self.url(), {}, format="multipart").status_code, 400)

    def test_cover_in_pack_payload(self):
        client_for(self.author).post(self.url(), {"file": self.png()}, format="multipart")
        r = client_for(self.other).get(f"/api/sounds/pack/{self.pack.id}/")
        self.assertTrue(r.data["cover_url"].startswith("/media/packs/"))

    def test_replacing_cover_removes_old_file(self):
        import os
        from django.conf import settings
        c = client_for(self.author)
        first = c.post(self.url(), {"file": self.png("a.png")}, format="multipart").data["cover_url"]
        client_for(self.author).post(self.url(), {"file": self.png("b.png")}, format="multipart")
        self.assertFalse(os.path.exists(os.path.join(settings.MEDIA_ROOT, first[len("/media/"):])))


class MessageAroundTests(TestCase):
    """Окно вокруг сообщения: переход к закреплённому одним запросом."""

    def setUp(self):
        import datetime
        from django.utils import timezone as tz
        self.me = make_user("me")
        self.peer = make_user("peer")
        self.chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=self.chat, user=self.me)
        ChatParticipant.objects.create(chat=self.chat, user=self.peer)
        now = tz.now()
        self.msgs = []
        for i in range(200):
            m = Message.objects.create(chat=self.chat, sender=self.peer if i % 2 else self.me, content=f"msg {i}")
            Message.objects.filter(pk=m.pk).update(created_at=now - datetime.timedelta(minutes=200 - i))
            self.msgs.append(m)

    def around(self, msg, limit=50):
        return client_for(self.me).get(f"/api/messages/sync/?chat={self.chat.id}&around={msg.id}&limit={limit}")

    def test_window_centred_on_message(self):
        r = self.around(self.msgs[100])
        self.assertEqual(r.status_code, 200)
        ids = [m["id"] for m in r.data["messages"]]
        self.assertIn(str(self.msgs[100].id), ids)
        self.assertEqual(len(ids), 51)  # 25 до + сама + 25 после
        self.assertEqual(ids[0], str(self.msgs[75].id))
        self.assertEqual(ids[-1], str(self.msgs[125].id))
        self.assertTrue(r.data["has_more"])
        self.assertTrue(r.data["has_newer"])

    def test_window_at_the_very_beginning(self):
        r = self.around(self.msgs[2])
        ids = [m["id"] for m in r.data["messages"]]
        self.assertEqual(ids[0], str(self.msgs[0].id))
        self.assertFalse(r.data["has_more"])
        self.assertTrue(r.data["has_newer"])

    def test_window_at_the_end(self):
        r = self.around(self.msgs[-1])
        ids = [m["id"] for m in r.data["messages"]]
        self.assertEqual(ids[-1], str(self.msgs[-1].id))
        self.assertFalse(r.data["has_newer"])

    def test_unknown_message(self):
        import uuid as _u
        r = client_for(self.me).get(f"/api/messages/sync/?chat={self.chat.id}&around={_u.uuid4()}")
        self.assertEqual(r.status_code, 404)

    def test_stranger_cannot_read_window(self):
        other = make_user("other")
        r = client_for(other).get(f"/api/messages/sync/?chat={self.chat.id}&around={self.msgs[10].id}")
        self.assertEqual(r.status_code, 404)


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(), CHUNK_UPLOAD_SYNC=True)
class ChunkUploadTests(TestCase):
    """Загрузка файла кусками: большое видео не проходит через CDN одним
    запросом, поэтому режется на части и склеивается на сервере."""

    def setUp(self):
        self.me = make_user("uploader")
        self.c = client_for(self.me)

    def send(self, upload_id, index, total, blob, **extra):
        from django.core.files.uploadedfile import SimpleUploadedFile
        data = {"upload_id": upload_id, "index": index, "total": total,
                "chunk": SimpleUploadedFile("part", blob, content_type="application/octet-stream")}
        data.update(extra)
        return client_for(self.me).post("/api/upload/chunk/", data, format="multipart")

    def test_assembles_file_from_chunks(self):
        import os, uuid as _u
        from django.conf import settings
        uid = _u.uuid4().hex
        parts = [b"a" * 1024, b"b" * 1024, b"c" * 7]
        for i, p in enumerate(parts[:-1]):
            r = self.send(uid, i, 3, p)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.data["received"], i)
        r = self.send(uid, 2, 3, parts[-1], file_name="клип.mp4", local="1")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["file_name"], "клип.mp4")
        self.assertEqual(r.data["file_size"], sum(len(p) for p in parts))
        path = os.path.join(settings.MEDIA_ROOT, r.data["file_url"][len("/media/"):])
        self.assertEqual(open(path, "rb").read(), b"".join(parts))
        # временные куски убраны
        self.assertFalse(os.path.exists(os.path.join(settings.MEDIA_ROOT, "chunks", uid)))

    def test_missing_chunk_reported(self):
        import uuid as _u
        uid = _u.uuid4().hex
        self.send(uid, 0, 3, b"a" * 16)
        r = self.send(uid, 2, 3, b"c" * 16, file_name="x.bin", local="1")
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.data["missing"], [1])

    def test_rejects_bad_upload_id_and_index(self):
        import uuid as _u
        self.assertEqual(self.send("../etc", 0, 1, b"x", file_name="a.bin").status_code, 400)
        self.assertEqual(self.send(_u.uuid4().hex, 5, 3, b"x", file_name="a.bin").status_code, 400)
        r = client_for(self.me).post("/api/upload/chunk/", {"upload_id": _u.uuid4().hex, "index": 0, "total": 1}, format="multipart")
        self.assertEqual(r.status_code, 400)

    def test_requires_auth(self):
        import uuid as _u
        from django.core.files.uploadedfile import SimpleUploadedFile
        r = APIClient().post("/api/upload/chunk/", {"upload_id": _u.uuid4().hex, "index": 0, "total": 1,
                                                    "chunk": SimpleUploadedFile("p", b"x")}, format="multipart")
        self.assertIn(r.status_code, (401, 403))

    def test_single_request_upload_still_works(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        r = self.c.post("/api/upload/", {"file": SimpleUploadedFile("pic.png", b"\x89PNG" + b"\x00" * 32, content_type="image/png"), "local": "1"}, format="multipart")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["file_url"].startswith("/media/messages/"))


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(), CHUNK_UPLOAD_SYNC=True)
class ChunkUploadRetryTests(TestCase):
    """Повтор последнего куска после успешной сборки: сервер склеил файл, а
    ответ до телефона не дошёл. Раньше повтор получал 409 «не все куски дошли»."""

    def test_retry_of_last_chunk_returns_same_result(self):
        import uuid as _u
        from django.core.files.uploadedfile import SimpleUploadedFile
        me = make_user("retrier")
        uid = _u.uuid4().hex
        def send(i, blob, **extra):
            data = {"upload_id": uid, "index": i, "total": 2, "chunk": SimpleUploadedFile("p", blob)}
            data.update(extra)
            return client_for(me).post("/api/upload/chunk/", data, format="multipart")
        send(0, b"a" * 64)
        first = send(1, b"b" * 32, file_name="клип.mp4", local="1")
        self.assertEqual(first.status_code, 200)
        again = send(1, b"b" * 32, file_name="клип.mp4", local="1")
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.data["file_url"], first.data["file_url"])
        self.assertEqual(again.data["file_size"], 96)



@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class ChunkUploadBackgroundTests(TestCase):
    """Последний кусок отвечает сразу, обработка идёт в фоне, итог — опросом.
    Повтор последнего куска во время обработки не даёт «не все куски дошли»."""

    def test_processing_then_done(self):
        import time, uuid as _u
        from django.core.files.uploadedfile import SimpleUploadedFile
        me = make_user("bg")
        uid = _u.uuid4().hex
        def send(i, blob, **extra):
            data = {"upload_id": uid, "index": i, "total": 2, "chunk": SimpleUploadedFile("p", blob)}
            data.update(extra)
            return client_for(me).post("/api/upload/chunk/", data, format="multipart")
        send(0, b"a" * 64)
        r = send(1, b"b" * 32, file_name="v.bin", local="1")
        self.assertIn(r.status_code, (200, 202))
        # повтор последнего куска сразу после — не 409
        again = send(1, b"b" * 32, file_name="v.bin", local="1")
        self.assertIn(again.status_code, (200, 202))
        # опрашиваем, пока фон не закончит
        for _ in range(50):
            st = client_for(me).get(f"/api/upload/chunk/{uid}/")
            if st.status_code == 200:
                break
            time.sleep(0.05)
        self.assertEqual(st.status_code, 200)
        self.assertEqual(st.data["file_size"], 96)

    def test_unknown_upload_status(self):
        import uuid as _u
        me = make_user("bg2")
        self.assertEqual(client_for(me).get(f"/api/upload/chunk/{_u.uuid4().hex}/").status_code, 404)
        self.assertEqual(client_for(me).get("/api/upload/chunk/not-a-hex-id/").status_code, 400)


class UsernameCaseTests(TestCase):
    """Ники, различающиеся только регистром: ссылка ведёт в точный профиль,
    новые такие пары не заводятся."""

    def setUp(self):
        self.big = make_user("EvilTree")
        self.small = make_user("eviltree")
        self.viewer = make_user("viewer")

    def test_link_opens_exact_profile(self):
        c = client_for(self.viewer)
        self.assertEqual(c.get("/api/profiles/by-username/EvilTree/").data["id"], str(self.big.id))
        self.assertEqual(c.get("/api/profiles/by-username/eviltree/").data["id"], str(self.small.id))

    def test_ambiguous_case_insensitive_is_not_guessed(self):
        r = client_for(self.viewer).get("/api/profiles/by-username/EVILTREE/")
        self.assertEqual(r.status_code, 404)

    def test_unique_case_insensitive_still_found(self):
        make_user("Solo")
        r = client_for(self.viewer).get("/api/profiles/by-username/solo/")
        self.assertEqual(r.status_code, 200)

    def test_search_prefers_exact(self):
        r = client_for(self.viewer).get("/api/profiles/?search=EvilTree")
        rows = r.data["results"] if isinstance(r.data, dict) else r.data
        self.assertEqual([x["id"] for x in rows], [str(self.big.id)])

    def test_register_rejects_case_duplicate(self):
        r = APIClient().post("/api/auth/register/", {"username": "EVILTREE", "password": "pass-12345", "accept_terms": True}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_rename_rejects_case_duplicate(self):
        r = client_for(self.viewer).patch(f"/api/profiles/{self.viewer.id}/", {"username": "EVILtree"}, format="json")
        self.assertEqual(r.status_code, 400)
        # свой же ник в другом регистре — можно
        r = client_for(self.big).patch(f"/api/profiles/{self.big.id}/", {"username": "Eviltree_X"}, format="json")
        self.assertEqual(r.status_code, 200)


class PresenceTests(TestCase):
    """«В сети» / «не в сети» / «Скрыт»: что видят собеседники."""

    def setUp(self):
        from . import presence
        presence._conns.clear()
        self.presence = presence
        self.me = make_user("me")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        direct = Chat.objects.create(kind="direct")
        group = Chat.objects.create(kind="group", is_group=True, name="G", creator=self.me)
        for chat, people in ((direct, (self.me, self.friend)), (group, (self.me, self.stranger))):
            for p in people:
                ChatParticipant.objects.create(chat=chat, user=p)

    def tearDown(self):
        self.presence._conns.clear()

    def friend_sees_me(self):
        chats = client_for(self.friend).get("/api/chats/").data
        chats = chats.get("results", chats) if isinstance(chats, dict) else chats
        people = [p for c in chats for p in c["participants"] if p["id"] == str(self.me.id)]
        return people[0]["is_online"]

    def test_transitions(self):
        p = self.presence
        self.assertTrue(p.conn_open("a", self.me.id))
        self.assertFalse(p.conn_open("b", self.me.id))      # второе устройство — уже в сети
        self.assertFalse(p.conn_active("a", self.me.id, False))
        self.assertTrue(p.conn_active("b", self.me.id, False))  # свернул везде — не в сети
        self.assertTrue(p.conn_active("a", self.me.id, True))
        self.assertTrue(p.conn_close("a", self.me.id))

    def test_stale_connection_is_offline(self):
        self.presence.conn_open("a", self.me.id)
        ch, (pid, act, ts) = next(iter(self.presence._conns.items()))
        self.presence._conns[ch] = (pid, act, ts - self.presence.STALE - 1)
        self.assertFalse(self.presence.is_active(self.me.id))

    def test_chat_list_shows_online(self):
        self.assertFalse(self.friend_sees_me())
        self.presence.conn_open("a", self.me.id)
        self.assertTrue(self.friend_sees_me())

    def test_hidden_looks_offline(self):
        self.presence.conn_open("a", self.me.id)
        r = client_for(self.me).patch(f"/api/profiles/{self.me.id}/", {"hide_online": True}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["hide_online"])
        self.assertFalse(self.friend_sees_me())

    def test_hidden_flag_is_private(self):
        self.me.hide_online = True
        self.me.save()
        r = client_for(self.friend).get(f"/api/profiles/{self.me.id}/")
        self.assertNotIn("hide_online", r.data)

    def test_last_seen_shown_and_hidden(self):
        """Время последнего входа: видно, пока не выключено и не скрыт статус."""
        from django.utils import timezone
        from chat.presence import shown_last_seen
        self.me.last_seen = timezone.now()
        self.me.save()
        self.assertIsNotNone(shown_last_seen(self.me))

        self.me.show_last_seen = False
        self.me.save()
        self.assertIsNone(shown_last_seen(self.me), "выключено — не показываем")

        self.me.show_last_seen = True
        self.me.hide_online = True
        self.me.save()
        self.assertIsNone(shown_last_seen(self.me), "«Скрыт» прячет и время")

    def test_last_seen_in_chat_list(self):
        from django.utils import timezone
        self.me.last_seen = timezone.now()
        self.me.save()
        chats = client_for(self.friend).get("/api/chats/").data
        chats = chats.get("results", chats) if isinstance(chats, dict) else chats
        row = [p for c in chats for p in c["participants"] if p["id"] == str(self.me.id)][0]
        self.assertIsNotNone(row["last_seen"])

    def test_show_last_seen_is_private(self):
        r = client_for(self.friend).get(f"/api/profiles/{self.me.id}/")
        self.assertNotIn("show_last_seen", r.data)

    def test_peers_are_direct_chats_only(self):
        self.assertEqual(self.presence.presence_peers(self.me.id), [str(self.friend.id)])


class SavedVisibilityTests(TestCase):
    """Сохранёнки: видны всем, избранным или никому — и в профиле, и по ссылке
    на сам файл."""

    def setUp(self):
        self.me = make_user("keeper")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.friend):
            ChatParticipant.objects.create(chat=chat, user=p)
        msg = Message.objects.create(chat=chat, sender=self.friend,
                                     content="", file_url="s3://media/pic.jpg", file_name="pic.jpg")
        self.item = SavedImage.objects.create(owner=self.me, file_url=msg.file_url,
                                              file_name="pic.jpg", source_message=msg)

    def seen_by(self, who):
        r = client_for(who).get(f"/api/saved-images/?profile={self.me.id}")
        return r.data["count"]

    def set_mode(self, mode):
        r = client_for(self.me).patch(f"/api/profiles/{self.me.id}/", {"saved_visibility": mode}, format="json")
        self.assertEqual(r.status_code, 200, r.data)

    def test_default_is_visible_to_everyone(self):
        self.assertEqual(self.seen_by(self.stranger), 1)

    def test_none_hides_from_everyone_but_owner(self):
        self.set_mode("none")
        self.assertEqual(self.seen_by(self.stranger), 0)
        self.assertEqual(self.seen_by(self.friend), 0)
        self.assertEqual(self.seen_by(self.me), 1)

    def test_selected_shows_only_to_listed(self):
        self.set_mode("selected")
        self.assertEqual(self.seen_by(self.friend), 0)
        c = client_for(self.me)
        self.assertEqual(c.post("/api/saved-viewers/", {"profile_id": str(self.friend.id)}, format="json").status_code, 200)
        self.assertEqual(self.seen_by(self.friend), 1)
        self.assertEqual(self.seen_by(self.stranger), 0)
        self.assertEqual([v["username"] for v in c.get("/api/saved-viewers/").data["viewers"]], ["friend"])
        c.delete("/api/saved-viewers/", {"profile_id": str(self.friend.id)}, format="json")
        self.assertEqual(self.seen_by(self.friend), 0)

    def test_public_card_tells_whether_saved_are_visible(self):
        self.set_mode("none")
        r = client_for(self.stranger).get(f"/api/profiles/by-username/{self.me.username}/")
        self.assertFalse(r.data["saved_visible"])
        self.set_mode("all")
        r = client_for(self.stranger).get(f"/api/profiles/by-username/{self.me.username}/")
        self.assertTrue(r.data["saved_visible"])

    def test_visibility_is_private_to_owner(self):
        r = client_for(self.stranger).get(f"/api/profiles/{self.me.id}/")
        self.assertNotIn("saved_visibility", r.data)

    def test_cannot_add_viewers_for_someone_else(self):
        r = client_for(self.stranger).patch(f"/api/profiles/{self.me.id}/", {"saved_visibility": "none"}, format="json")
        self.assertEqual(r.status_code, 403)



class ReactionTests(TestCase):
    """Реакции: переключение, предел на человека, закрытый набор эмодзи."""

    def setUp(self):
        self.me = make_user("me")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.friend):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.msg = Message.objects.create(chat=self.chat, sender=self.friend, content="привет")

    def react(self, who, emoji):
        return client_for(who).post(f"/api/messages/{self.msg.id}/react/", {"emoji": emoji}, format="json")

    def summary(self, who):
        r = client_for(who).get(f"/api/messages/?chat={self.chat.id}")
        rows = r.data.get("results", r.data) if isinstance(r.data, dict) else r.data
        return next(m["reactions"] for m in rows if m["id"] == str(self.msg.id))

    def test_put_and_remove(self):
        r = self.react(self.me, "❤️")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["reactions"], [{"emoji": "❤️", "count": 1, "mine": True}])
        # повторное нажатие снимает
        self.assertEqual(self.react(self.me, "❤️").data["reactions"], [])

    def test_counts_and_mine(self):
        self.react(self.me, "❤️")
        self.react(self.friend, "❤️")
        self.react(self.friend, "🔥")
        mine = {x["emoji"]: x for x in self.summary(self.me)}
        self.assertEqual(mine["❤️"]["count"], 2)
        self.assertTrue(mine["❤️"]["mine"])
        self.assertFalse(mine["🔥"]["mine"])

    def test_limit_three_per_person(self):
        for e in ("❤️", "🔥", "👍"):
            self.assertEqual(self.react(self.me, e).status_code, 200)
        r = self.react(self.me, "🎉")
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.data["limit"], 3)
        # предел — поле профиля: поднимаем, и четвёртая проходит
        self.me.reaction_limit = 5
        self.me.save()
        self.assertEqual(self.react(self.me, "🎉").status_code, 200)

    def test_unknown_emoji_rejected(self):
        for bad in ("🍆", "не эмодзи", ""):
            self.assertEqual(self.react(self.me, bad).status_code, 400)
        self.assertEqual(PostReaction.objects.count(), 0)

    def test_outsider_cannot_react(self):
        # Чужого сообщения он не видит вовсе (404) — реагировать тем более нельзя.
        self.assertIn(self.react(self.stranger, "❤️").status_code, (403, 404))
        self.assertEqual(PostReaction.objects.count(), 0)

    def test_custom_emoji_reaction(self):
        """Свой эмодзи реакцией: «ce:<id>», картинка и обычный двойник —
        в сводке; стикер и чужой адрес — нет."""
        pack = StickerPack.objects.create(name="эмодзи", author=self.me, kind="emoji")
        emo = Sticker.objects.create(pack=pack, file_url="/media/emoji/a.png", file_name="a.png", emoji="🔥")
        far = Sticker.objects.create(pack=pack, file_url="https://example.com/b.png", file_name="b.png")
        spack = StickerPack.objects.create(name="стикеры", author=self.me)
        stk = Sticker.objects.create(pack=spack, file_url="/media/stickers/c.png", file_name="c.png")
        key = f"ce:{emo.id}"
        r = self.react(self.me, key)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["reactions"], [{"emoji": "🔥", "key": key, "custom": {"url": "/media/emoji/a.png"}, "count": 1, "mine": True}])
        # набор удалили — реакция с картинкой осталась
        pack.delete()
        self.assertEqual(self.summary(self.friend)[0]["custom"], {"url": "/media/emoji/a.png"})
        for bad in (f"ce:{far.id}", f"ce:{stk.id}", "ce:нет"):
            self.assertEqual(self.react(self.me, bad).status_code, 400)
        # эмодзи уже нет: новой не поставить, а свою снять можно
        self.assertEqual(self.react(self.friend, key).status_code, 400)
        r = self.react(self.me, key)
        self.assertEqual((r.status_code, r.data["reactions"]), (200, []))

    def test_sync_brings_reactions(self):
        """Реакция доезжает обычной синхронизацией: у кого чат был закрыт,
        событие он пропустил, а лента открывается из кеша."""
        from django.utils import timezone
        mark = timezone.now().isoformat()
        self.react(self.friend, "🔥")
        r = client_for(self.me).get(f"/api/messages/sync/?chat={self.chat.id}&since={mark}")
        ids = [m["id"] for m in r.data["messages"]]
        self.assertIn(str(self.msg.id), ids, "сообщение не попало в приращение")
        row = next(m for m in r.data["messages"] if m["id"] == str(self.msg.id))
        self.assertEqual([x["emoji"] for x in row["reactions"]], ["🔥"])

    def test_order_follows_tile_sheet(self):
        for e in ("🔥", "❤️", "👍"):
            self.react(self.me if e == "🔥" else self.friend, e)
        self.assertEqual([x["emoji"] for x in self.summary(self.me)], ["❤️", "👍", "🔥"])



class PlaylistTests(TestCase):
    """Плейлисты: «Моя музыка» заводится сама, музыка добавляется из сообщений."""

    def setUp(self):
        self.me = make_user("me")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.friend):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.song = Message.objects.create(chat=self.chat, sender=self.friend, content="",
                                           file_url="s3://media/track.mp3", file_name="Дом культуры.mp3")
        self.doc = Message.objects.create(chat=self.chat, sender=self.friend, content="",
                                          file_url="s3://media/doc.pdf", file_name="Договор.pdf")

    def add(self, who, msg, playlist=None):
        url = f"/api/playlists/{playlist}/tracks/" if playlist else "/api/playlists/tracks/"
        return client_for(who).post(url, {"message_id": str(msg.id)}, format="json")

    def test_default_playlist_appears_empty(self):
        r = client_for(self.me).get("/api/playlists/")
        self.assertEqual(len(r.data["playlists"]), 1)
        self.assertEqual(r.data["playlists"][0]["name"], "Моя музыка")
        self.assertTrue(r.data["playlists"][0]["is_default"])
        self.assertEqual(r.data["playlists"][0]["tracks_count"], 0)

    def test_add_music_from_message(self):
        r = self.add(self.me, self.song)
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["track"]["title"], "Дом культуры")
        pl = Playlist.objects.get(owner=self.me, is_default=True)
        self.assertEqual(pl.tracks.count(), 1)
        # повторное добавление не плодит дубли
        self.assertEqual(self.add(self.me, self.song).data["already"], True)
        self.assertEqual(pl.tracks.count(), 1)

    def test_only_audio(self):
        self.assertEqual(self.add(self.me, self.doc).status_code, 400)

    def test_copy_own_track_to_another_playlist(self):
        """Большой плеер: трек из своего плейлиста — в другой свой; чужой закрытый — нельзя."""
        track = self.add(self.me, self.song).data["track"]
        other = client_for(self.me).post("/api/playlists/", {"name": "В дорогу"}, format="json").data
        other_id = (other.get("playlist") or other)["id"]
        r = client_for(self.me).post(f"/api/playlists/{other_id}/tracks/", {"track_id": track["id"]}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["track"]["title"], "Дом культуры")
        self.assertEqual(client_for(self.me).post(f"/api/playlists/{other_id}/tracks/", {"track_id": track["id"]}, format="json").data["already"], True)
        r = client_for(self.stranger).post("/api/playlists/tracks/", {"track_id": track["id"]}, format="json")
        self.assertEqual(r.status_code, 404)

    def test_outsider_cannot_add(self):
        self.assertEqual(self.add(self.stranger, self.song).status_code, 403)

    def test_track_survives_message_deletion(self):
        self.add(self.me, self.song)
        self.song.delete()
        track = PlaylistTrack.objects.get(playlist__owner=self.me)
        self.assertIsNone(track.source)
        self.assertEqual(track.file_url, "s3://media/track.mp3")

    def test_create_rename_and_delete(self):
        c = client_for(self.me)
        made = c.post("/api/playlists/", {"name": "Для бега"}, format="json")
        self.assertEqual(made.status_code, 201)
        pid = made.data["id"]
        self.assertEqual(c.patch(f"/api/playlists/{pid}/", {"name": "Бег"}, format="json").data["name"], "Бег")
        self.assertEqual(c.delete(f"/api/playlists/{pid}/").status_code, 204)
        # «Моя музыка» не удаляется
        default = Playlist.objects.get(owner=self.me, is_default=True)
        self.assertEqual(c.delete(f"/api/playlists/{default.id}/").status_code, 400)

    def test_playlists_are_private(self):
        made = client_for(self.me).post("/api/playlists/", {"name": "Моё"}, format="json")
        r = client_for(self.friend).get(f"/api/playlists/{made.data['id']}/")
        self.assertEqual(r.status_code, 404)

    def test_remove_track(self):
        added = self.add(self.me, self.song)
        pl = Playlist.objects.get(owner=self.me, is_default=True)
        r = client_for(self.me).delete(f"/api/playlists/{pl.id}/tracks/{added.data['track']['id']}/")
        self.assertEqual(r.status_code, 204)
        self.assertEqual(pl.tracks.count(), 0)



class ButtonTests(TestCase):
    """Кнопки под сообщением: ставит только бот, нажать может участник."""

    def setUp(self):
        self.me = make_user("me")
        self.stranger = make_user("stranger")
        bot_user = User.objects.create_user(username="botty")
        self.bot = Profile.objects.create(user=bot_user, username="botty", is_bot=True,
                                          bot_owner=self.me, bot_token="tok-123")
        # Человек уже нажал «Начать»: иначе бот первым не пишет (403).
        self.chat = Chat.objects.create(kind="direct", bot_started=True)
        for p in (self.me, self.bot):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.rows = [[{"text": "Первый", "data": "pick:1"}, {"text": "Второй", "data": "pick:2"}]]

    def bot_client(self):
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION="Bot tok-123")
        return c

    def test_bot_sends_buttons(self):
        r = self.bot_client().post("/api/messages/",
                                   {"chat": str(self.chat.id), "content": "Выберите", "buttons": self.rows},
                                   format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["buttons"], self.rows)

    def test_person_writing_first_lets_bot_answer(self):
        """Человек сам написал боту, не нажав «Начать», — бот может ответить."""
        Chat.objects.filter(id=self.chat.id).update(bot_started=False)
        bot_reply = lambda: self.bot_client().post("/api/messages/", {"chat": str(self.chat.id), "content": "привет"}, format="json")
        self.assertEqual(bot_reply().status_code, 403)
        r = client_for(self.me).post("/api/messages/", {"chat": str(self.chat.id), "content": "https://youtu.be/x"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(bot_reply().status_code, 201)

    def test_person_cannot_fake_buttons(self):
        r = client_for(self.me).post("/api/messages/",
                                     {"chat": str(self.chat.id), "content": "я бот", "buttons": self.rows},
                                     format="json")
        self.assertEqual(r.status_code, 400)

    def test_press_known_button(self):
        msg = self.bot_client().post("/api/messages/",
                                     {"chat": str(self.chat.id), "content": "Выберите", "buttons": self.rows},
                                     format="json").data
        r = client_for(self.me).post(f"/api/messages/{msg['id']}/press/", {"data": "pick:2"}, format="json")
        self.assertEqual(r.status_code, 200)

    def test_press_unknown_button_rejected(self):
        msg = self.bot_client().post("/api/messages/",
                                     {"chat": str(self.chat.id), "content": "Выберите", "buttons": self.rows},
                                     format="json").data
        r = client_for(self.me).post(f"/api/messages/{msg['id']}/press/", {"data": "pick:99"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_outsider_cannot_press(self):
        msg = self.bot_client().post("/api/messages/",
                                     {"chat": str(self.chat.id), "content": "Выберите", "buttons": self.rows},
                                     format="json").data
        r = client_for(self.stranger).post(f"/api/messages/{msg['id']}/press/", {"data": "pick:1"}, format="json")
        # Чужого чата посторонний не видит вовсе: сообщение для него не существует.
        self.assertEqual(r.status_code, 404)



class PlaylistShareTests(TestCase):
    """Плейлист по ссылке: открывает любой со ссылкой, доступ отзывается."""

    def setUp(self):
        self.me = make_user("me")
        self.other = make_user("other")
        self.pl = Playlist.objects.create(owner=self.me, name="Для бега")
        PlaylistTrack.objects.create(playlist=self.pl, file_url="s3://media/run.mp3",
                                     title="Бег", position=1)

    def test_share_and_open(self):
        c = client_for(self.me)
        token = c.post(f"/api/playlists/{self.pl.id}/share/").data["share_token"]
        self.assertTrue(token)
        r = client_for(self.other).get(f"/api/playlists/shared/{token}/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["owner"], "me")
        self.assertEqual([t["title"] for t in r.data["tracks"]], ["Бег"])

    def test_link_is_stable(self):
        c = client_for(self.me)
        first = c.post(f"/api/playlists/{self.pl.id}/share/").data["share_token"]
        again = c.post(f"/api/playlists/{self.pl.id}/share/").data["share_token"]
        self.assertEqual(first, again, "повторное нажатие не должно менять ссылку")

    def test_revoke(self):
        c = client_for(self.me)
        token = c.post(f"/api/playlists/{self.pl.id}/share/").data["share_token"]
        self.assertEqual(c.delete(f"/api/playlists/{self.pl.id}/share/").status_code, 204)
        self.assertEqual(client_for(self.other).get(f"/api/playlists/shared/{token}/").status_code, 404)

    def test_private_playlist_is_not_reachable(self):
        r = client_for(self.other).get(f"/api/playlists/shared/{self.pl.id}/")
        self.assertEqual(r.status_code, 404)

    def test_save_copy(self):
        token = client_for(self.me).post(f"/api/playlists/{self.pl.id}/share/").data["share_token"]
        r = client_for(self.other).post(f"/api/playlists/shared/{token}/")
        self.assertEqual(r.status_code, 201)
        copy = Playlist.objects.get(id=r.data["playlist"]["id"])
        self.assertEqual(copy.owner, self.other)
        self.assertEqual(copy.name, "Для бега")
        self.assertEqual([t.title for t in copy.tracks.all()], ["Бег"])
        # оригинал не тронут
        self.assertEqual(self.pl.tracks.count(), 1)

    def test_owner_cannot_copy_own(self):
        token = client_for(self.me).post(f"/api/playlists/{self.pl.id}/share/").data["share_token"]
        self.assertEqual(client_for(self.me).post(f"/api/playlists/shared/{token}/").status_code, 400)

    def test_only_owner_shares(self):
        self.assertEqual(client_for(self.other).post(f"/api/playlists/{self.pl.id}/share/").status_code, 404)



class LinkMediaTests(TestCase):
    """Разбор ссылок: страница Pinterest и определение типа по сигнатуре."""

    def test_page_hosts(self):
        from chat.linkimage import _is_page
        for url in ("https://pin.it/abc123", "https://ru.pinterest.com/pin/12345/",
                    "https://www.pinterest.com/pin/9/"):
            self.assertTrue(_is_page(url), url)
        for url in ("https://example.com/a.jpg", "https://pinterest.com.evil.ru/x"):
            self.assertFalse(_is_page(url), url)

    def test_sniff_knows_video_and_images(self):
        from chat.linkimage import sniff
        self.assertEqual(sniff(b"\xff\xd8\xff\xe0")[1], ".jpg")
        self.assertEqual(sniff(b"\x00\x00\x00 ftypisom")[1], ".mp4")
        self.assertIsNone(sniff(b"<!DOCTYPE html>"))

    def test_media_from_page_prefers_video(self):
        from unittest.mock import patch
        from chat.linkimage import _media_from_page
        html = (
            '<meta property="og:image" content="https://i.pinimg.com/cover.jpg">'
            '<meta property="og:video" content="https://v.pinimg.com/clip.mp4">'
        )

        class R:
            status_code = 200
            text = html

        with patch("requests.get", return_value=R()):
            self.assertEqual(_media_from_page("https://pin.it/x"), "https://v.pinimg.com/clip.mp4")

    def test_media_from_page_falls_back_to_image(self):
        from unittest.mock import patch
        from chat.linkimage import _media_from_page

        class R:
            status_code = 200
            text = '<meta content="https://i.pinimg.com/p.jpg" property="og:image">'

        with patch("requests.get", return_value=R()):
            self.assertEqual(_media_from_page("https://pin.it/x"), "https://i.pinimg.com/p.jpg")

    def test_url_only_message(self):
        from chat.linkimage import image_url_in
        self.assertEqual(image_url_in("  https://pin.it/x  "), "https://pin.it/x")
        self.assertIsNone(image_url_in("смотри https://pin.it/x"))


class ReadReceiptTests(TestCase):
    """Галочки: вторая — когда сообщение прочитал кто-то кроме автора."""

    def setUp(self):
        self.me = make_user("me")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.friend):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.msg = Message.objects.create(chat=self.chat, sender=self.me, content="привет")

    def last_message(self, who):
        r = client_for(who).get("/api/chats/")
        rows = r.data.get("results", r.data) if isinstance(r.data, dict) else r.data
        return next(c["last_message"] for c in rows if c["id"] == str(self.chat.id))

    def mark(self, who, chat_id=None):
        return client_for(who).post("/api/messages/mark_chat_as_read/", {"chat_id": str(chat_id or self.chat.id)}, format="json")

    def test_list_shows_read_after_peer_reads(self):
        self.assertFalse(self.last_message(self.me)["read"])
        # собственная отметка автора не считается
        MessageReadStatus.objects.create(message=self.msg, user=self.me)
        self.assertFalse(self.last_message(self.me)["read"])
        self.assertEqual(self.mark(self.friend).status_code, 200)
        self.assertTrue(self.last_message(self.me)["read"])

    def test_read_by_in_feed(self):
        self.mark(self.friend)
        r = client_for(self.me).get(f"/api/messages/?chat={self.chat.id}")
        rows = r.data.get("results", r.data) if isinstance(r.data, dict) else r.data
        row = next(m for m in rows if m["id"] == str(self.msg.id))
        self.assertEqual([x["id"] for x in row["read_by"]], [str(self.friend.id)])

    def test_broadcast_only_when_something_new(self):
        from unittest import mock
        with mock.patch("chat.views.broadcast_read") as b:
            self.mark(self.friend)
            self.assertEqual(b.call_count, 1)
            self.assertEqual(b.call_args[0][1], self.friend)
            # второй раз читать нечего — и рассылки нет
            self.mark(self.friend)
            self.assertEqual(b.call_count, 1)

    def test_reply_marks_read(self):
        # ответил — значит, видел: входящие помечаются прочитанными и автору уходит событие
        from unittest import mock
        with mock.patch("chat.views.broadcast_read") as b:
            r = client_for(self.friend).post("/api/messages/", {"chat": str(self.chat.id), "content": "ответ"}, format="json")
            self.assertIn(r.status_code, (200, 201))
            self.assertTrue(b.called)
        self.assertTrue(MessageReadStatus.objects.filter(message=self.msg, user=self.friend).exists())

    def test_stranger_cannot_mark(self):
        r = self.mark(self.stranger)
        self.assertEqual(r.status_code, 404)
        self.assertFalse(MessageReadStatus.objects.filter(user=self.stranger).exists())



class FilePreviewTests(TestCase):
    """Микропревью: сохраняется с сообщением, но только маленькая картинка данными."""

    def test_preview_saved_and_validated(self):
        me = make_user("prev_me")
        saved = client_for(me).get("/api/chats/saved/").data
        tiny = "data:image/jpeg;base64," + "A" * 200
        r = client_for(me).post("/api/messages/", {"chat": saved["id"], "content": None, "file_url": "/media/messages/x.jpg", "file_name": "x.jpg", "file_size": 10, "file_preview": tiny}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["file_preview"], tiny)
        bad = client_for(me).post("/api/messages/", {"chat": saved["id"], "content": None, "file_url": "/media/messages/y.jpg", "file_name": "y.jpg", "file_size": 10, "file_preview": "javascript:alert(1)"}, format="json")
        self.assertEqual(bad.status_code, 400)
        big = client_for(me).post("/api/messages/", {"chat": saved["id"], "content": None, "file_url": "/media/messages/z.jpg", "file_name": "z.jpg", "file_size": 10, "file_preview": "data:image/jpeg;base64," + "A" * 5000}, format="json")
        self.assertEqual(big.status_code, 400)


class SignedLinksInMessagesTests(TestCase):
    """Вложения в S3: сообщение приносит подписанные ссылки (signed), и одна и
    та же ссылка живёт весь день (кэш), а не выписывается заново на каждый запрос."""

    def test_signed_map_and_cache(self):
        from unittest import mock
        from django.core.cache import cache
        me, other = make_user("sig_me"), make_user("sig_other")
        chat = Chat.objects.create(kind="direct")
        for p in (me, other):
            ChatParticipant.objects.create(chat=chat, user=p, role="member")
        m = Message.objects.create(chat=chat, sender=other, content="фото", file_url="s3://messages/a.jpg", poster_url=None)
        cache.clear()
        calls = []
        def fake_presign(key, expires=3600):
            calls.append(key)
            return f"https://s3.example/{key}?sig={len(calls)}"
        with mock.patch("chat.s3.s3_enabled", return_value=True), mock.patch("chat.s3.presigned_get", side_effect=fake_presign):
            r1 = client_for(me).get(f"/api/messages/?chat={chat.id}")
            r2 = client_for(me).get(f"/api/messages/?chat={chat.id}")
        rows1 = r1.data if isinstance(r1.data, list) else r1.data.get("results") or r1.data.get("messages")
        rows2 = r2.data if isinstance(r2.data, list) else r2.data.get("results") or r2.data.get("messages")
        s1 = next(x for x in rows1 if x["id"] == str(m.id))["signed"]
        s2 = next(x for x in rows2 if x["id"] == str(m.id))["signed"]
        self.assertEqual(s1, {"s3://messages/a.jpg": "https://s3.example/messages/a.jpg?sig=1"})
        self.assertEqual(s1, s2)           # та же ссылка — из кэша
        self.assertEqual(calls, ["messages/a.jpg"])  # подпись выписана один раз

    def test_no_s3_no_signed(self):
        me = make_user("sig_off")
        saved = client_for(me).get("/api/chats/saved/").data
        client_for(me).post("/api/messages/", {"chat": saved["id"], "content": "текст"}, format="json")
        r = client_for(me).get(f"/api/messages/?chat={saved['id']}")
        rows = r.data if isinstance(r.data, list) else r.data.get("results") or r.data.get("messages")
        self.assertIsNone(rows[0]["signed"])


class OwnDevicesNewMessageEventTests(TestCase):
    """Событие new_message уходит и в личный сокет отправителя: его другие
    устройства (компьютер при отправке с телефона) видят сообщение сразу.
    У Избранного участник один — раньше событие не получал никто."""

    def test_saved_chat_message_pings_own_socket(self):
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
        me = make_user("ownsock")
        saved = client_for(me).get("/api/chats/saved/").data
        layer = get_channel_layer()
        async_to_sync(layer.group_add)(f"user_{me.id}", "test-own-device")
        r = client_for(me).post("/api/messages/", {"chat": saved["id"], "content": "себе"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        got = async_to_sync(layer.receive)("test-own-device")
        self.assertEqual(got["data"]["type"], "new_message")
        self.assertEqual(got["data"]["chat_id"], saved["id"])


class ChatListEtagTests(TestCase):
    """Список чатов: тот же список — 304 без тела; изменился — 200 с новым ETag."""

    def test_etag_304_until_something_changes(self):
        me, other = make_user("etag_me"), make_user("etag_other")
        chat = Chat.objects.create(kind="direct")
        for p in (me, other):
            ChatParticipant.objects.create(chat=chat, user=p, role="member")
        Message.objects.create(chat=chat, sender=other, content="привет")
        c = client_for(me)
        r1 = c.get("/api/chats/")
        self.assertEqual(r1.status_code, 200)
        etag = r1["ETag"]
        self.assertTrue(etag)
        r2 = c.get("/api/chats/", HTTP_IF_NONE_MATCH=etag)
        self.assertEqual((r2.status_code, r2.content), (304, b""))
        Message.objects.create(chat=chat, sender=other, content="ещё")
        r3 = c.get("/api/chats/", HTTP_IF_NONE_MATCH=etag)
        self.assertEqual(r3.status_code, 200)
        self.assertNotEqual(r3["ETag"], etag)


class ChannelPostDeleteTests(TestCase):
    """Удаление постов в канале: владелец и админ — у всех, подписчик — нет."""

    def setUp(self):
        self.owner = make_user("owner")
        self.admin = make_user("admin")
        self.sub = make_user("sub")
        self.ch = Chat.objects.create(kind="channel", name="Новости", is_public=True)
        ChatParticipant.objects.create(chat=self.ch, user=self.owner, role="owner")
        ChatParticipant.objects.create(chat=self.ch, user=self.admin, role="admin")
        ChatParticipant.objects.create(chat=self.ch, user=self.sub, role="subscriber")
        self.post = Message.objects.create(chat=self.ch, sender=self.admin, content="пост")

    def remove(self, who, scope="all"):
        return client_for(who).post(f"/api/messages/{self.post.id}/remove/", {"scope": scope}, format="json")

    def test_owner_deletes_admins_post(self):
        self.assertEqual(self.remove(self.owner).status_code, 200)
        self.post.refresh_from_db()
        self.assertTrue(self.post.deleted_for_all)

    def test_admin_deletes_own_post(self):
        self.assertEqual(self.remove(self.admin).status_code, 200)

    def test_subscriber_cannot_delete_for_all(self):
        self.assertEqual(self.remove(self.sub).status_code, 403)
        self.post.refresh_from_db()
        self.assertFalse(self.post.deleted_for_all)

    def test_deleted_reaches_subscribers_sync(self):
        before = client_for(self.sub).get(f"/api/channels/{self.ch.id}/posts/")
        self.assertEqual(before.status_code, 200)
        now = before.data["now"]
        self.remove(self.owner)
        after = client_for(self.sub).get(f"/api/channels/{self.ch.id}/posts/", {"since": now})
        self.assertIn(str(self.post.id), after.data["deleted"])

    def edit(self, who, text="правка"):
        return client_for(who).post(f"/api/messages/{self.post.id}/edit/", {"content": text}, format="json")

    def test_owner_edits_admins_post(self):
        r = self.edit(self.owner)
        self.assertEqual((r.status_code, r.data["content"], r.data["is_edited"]), (200, "правка", True))

    def test_admin_edits_own_post_subscriber_cannot(self):
        self.assertEqual(self.edit(self.admin, "своя правка").status_code, 200)
        self.assertEqual(self.edit(self.sub).status_code, 403)
        self.post.refresh_from_db()
        self.assertEqual(self.post.content, "своя правка")

    def test_group_message_not_editable_by_others(self):
        g = Chat.objects.create(kind="group", is_group=True, name="Группа")
        for p, r in ((self.owner, "owner"), (self.admin, "member")):
            ChatParticipant.objects.create(chat=g, user=p, role=r)
        m = Message.objects.create(chat=g, sender=self.admin, content="x")
        r = client_for(self.owner).post(f"/api/messages/{m.id}/edit/", {"content": "y"}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_group_message_not_deletable_by_others(self):
        # В обычной группе правило прежнее: у всех удаляет только автор.
        g = Chat.objects.create(kind="group", is_group=True, name="Группа")
        for p, r in ((self.owner, "owner"), (self.admin, "member")):
            ChatParticipant.objects.create(chat=g, user=p, role=r)
        m = Message.objects.create(chat=g, sender=self.admin, content="x")
        r = client_for(self.owner).post(f"/api/messages/{m.id}/remove/", {"scope": "all"}, format="json")
        self.assertEqual(r.status_code, 403)



class ForwardManyTests(TestCase):
    """Пакетная пересылка: один album_id на пакет, порядок по времени, доступ."""

    def setUp(self):
        self.me = make_user("me")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        self.src = Chat.objects.create(kind="direct")
        self.dst = Chat.objects.create(kind="direct")
        for p in (self.me, self.friend):
            ChatParticipant.objects.create(chat=self.src, user=p)
        ChatParticipant.objects.create(chat=self.dst, user=self.me)
        self.m1 = Message.objects.create(chat=self.src, sender=self.friend, content="раз")
        self.m2 = Message.objects.create(chat=self.src, sender=self.me, content="два")
        self.m3 = Message.objects.create(chat=self.src, sender=self.friend, content="три")

    def fwd(self, who, ids, chat=None):
        return client_for(who).post("/api/messages/forward_many/", {"message_ids": [str(i) for i in ids], "chat_id": str((chat or self.dst).id)}, format="json")

    def test_batch_keeps_order_without_shared_album(self):
        # Как в Telegram (03.11): каждое пересланное — своим сообщением; общий
        # альбом пакету больше не даём (лента теряла голосовые и подписи).
        r = self.fwd(self.me, [self.m3.id, self.m1.id, self.m2.id])
        self.assertEqual(r.status_code, 201)
        rows = r.data["messages"]
        self.assertEqual([m["content"] for m in rows], ["раз", "два", "три"])
        self.assertEqual({m["album_id"] for m in rows}, {None})
        self.assertEqual(rows[0]["forwarded_title"], "friend")
        self.assertEqual(rows[1]["forwarded_title"], "me")

    def test_pack_keeps_shapes(self):
        import uuid
        from .models import Chat, ChatParticipant, Message, NotificationSound
        me, peer = make_user("fwd_me"), make_user("fwd_peer")
        src = Chat.objects.create(kind="direct")
        dst = Chat.objects.create(kind="direct")
        for c in (src, dst):
            for p in (me, peer):
                ChatParticipant.objects.create(chat=c, user=p)
        snd = NotificationSound.objects.create(slug="fwd-ding", name="Динь", caf_url="x")
        album = uuid.uuid4()
        ids = [
            Message.objects.create(chat=src, sender=me, voice_url="/v.m4a", voice_duration=3).id,
            Message.objects.create(chat=src, sender=me, content="текст").id,
            Message.objects.create(chat=src, sender=me, sound=snd).id,
            Message.objects.create(chat=src, sender=me, file_url="/a.png", file_name="a.png", content="подпись", album_id=album).id,
            Message.objects.create(chat=src, sender=me, file_url="/b.png", file_name="b.png", album_id=album).id,
        ]
        r = client_for(me).post("/api/messages/forward_many/", {"message_ids": [str(i) for i in ids], "chat_id": str(dst.id)}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        copies = list(Message.objects.filter(chat=dst).order_by("created_at"))
        self.assertEqual(len(copies), 5)
        self.assertEqual([bool(c.album_id) for c in copies], [False, False, False, True, True])
        self.assertEqual(copies[3].album_id, copies[4].album_id)
        self.assertNotEqual(copies[3].album_id, album)  # у копий свой альбом
        self.assertEqual(copies[2].sound_id, snd.id)
        self.assertEqual(copies[3].content, "подпись")

    def test_single_has_no_album(self):
        r = self.fwd(self.me, [self.m1.id])
        self.assertEqual(r.status_code, 201)
        self.assertIsNone(r.data["messages"][0]["album_id"])

    def test_stranger_cannot_forward_from_chat(self):
        other = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=other, user=self.stranger)
        r = self.fwd(self.stranger, [self.m1.id], chat=other)
        self.assertEqual(r.status_code, 403)

    def test_cannot_forward_into_foreign_chat(self):
        foreign = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=foreign, user=self.stranger)
        r = self.fwd(self.me, [self.m1.id], chat=foreign)
        self.assertEqual(r.status_code, 403)

    def test_missing_message_rejected(self):
        import uuid as _uuid
        r = self.fwd(self.me, [self.m1.id, _uuid.uuid4()])
        self.assertEqual(r.status_code, 404)
        self.assertEqual(Message.objects.filter(chat=self.dst).count(), 0)



class StickerKeywordTests(TestCase):
    """Макрос стикера и права: менять и удалять — только автор набора."""

    def setUp(self):
        self.me = make_user("me")
        self.other = make_user("other")
        self.pack = StickerPack.objects.create(name="Мои", author=self.me)
        self.st = Sticker.objects.create(pack=self.pack, file_url="/media/s.webp", file_name="s.webp")

    def test_create_with_keyword_trimmed(self):
        r = client_for(self.me).post("/api/stickers/", {"pack": str(self.pack.id), "file_url": "/m/a.webp", "file_name": "a.webp", "keyword": "  Привет мир "}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["keyword"], "Привет")

    def test_author_updates_keyword(self):
        r = client_for(self.me).patch(f"/api/stickers/{self.st.id}/", {"keyword": "кот"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.st.refresh_from_db(); self.assertEqual(self.st.keyword, "кот")
        r = client_for(self.me).patch(f"/api/stickers/{self.st.id}/", {"keyword": ""}, format="json")
        self.st.refresh_from_db(); self.assertEqual(self.st.keyword, "")

    def test_patch_cannot_move_pack(self):
        foreign = StickerPack.objects.create(name="Чужой", author=self.other)
        client_for(self.me).patch(f"/api/stickers/{self.st.id}/", {"pack": str(foreign.id), "file_url": "/x"}, format="json")
        self.st.refresh_from_db(); self.assertEqual(self.st.pack_id, self.pack.id); self.assertEqual(self.st.file_url, "/media/s.webp")

    def test_stranger_cannot_update_or_delete(self):
        self.assertEqual(client_for(self.other).patch(f"/api/stickers/{self.st.id}/", {"keyword": "x"}, format="json").status_code, 403)
        self.assertEqual(client_for(self.other).delete(f"/api/stickers/{self.st.id}/").status_code, 403)
        self.assertTrue(Sticker.objects.filter(id=self.st.id).exists())

    def test_author_deletes(self):
        self.assertEqual(client_for(self.me).delete(f"/api/stickers/{self.st.id}/").status_code, 204)
        self.assertFalse(Sticker.objects.filter(id=self.st.id).exists())


class TelegramMirrorTests(TestCase):
    """Зеркала Telegram-каналов: разбор ссылки, подключение, посты без дублей."""

    def setUp(self):
        self.me = make_user("me")
        self.other = make_user("other")

    def test_parse_channel_ref(self):
        from chat.telegram_mirror import parse_channel_ref as p
        for src in ("https://t.me/durov", "t.me/s/durov", "https://telegram.me/durov/", "@durov", "durov", "https://t.me/durov?utm=1"):
            self.assertEqual(p(src), "durov", src)
        for bad in ("https://t.me/+AbCdEf", "https://t.me/joinchat/xyz", "https://t.me/durov/123", "https://example.com/durov", "@ab", ""):
            self.assertIsNone(p(bad), bad)

    def test_connect_creates_pending_and_subscribes(self):
        r = client_for(self.me).post("/api/channels/from-telegram/", {"url": "https://t.me/durov"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        ch = Chat.objects.get(tg_username="durov")
        self.assertEqual(ch.kind, "channel"); self.assertEqual(ch.tg_state, "pending"); self.assertEqual(ch.name, "@durov")
        self.assertTrue(ChatParticipant.objects.filter(chat=ch, user=self.me, role="subscriber").exists())
        # второй человек подключает тот же канал — канал один, подписчиков двое
        r2 = client_for(self.other).post("/api/channels/from-telegram/", {"url": "@Durov"}, format="json")
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(Chat.objects.filter(tg_username__iexact="durov").count(), 1)
        ch.refresh_from_db(); self.assertEqual(ch.subscribers_count, 2)
        self.assertEqual(r2.data["channel"]["tg_username"], "durov")

    def test_bad_ref_rejected(self):
        r = client_for(self.me).post("/api/channels/from-telegram/", {"url": "https://t.me/+secret"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_nobody_can_post_to_mirror(self):
        client_for(self.me).post("/api/channels/from-telegram/", {"url": "t.me/durov"}, format="json")
        ch = Chat.objects.get(tg_username="durov")
        r = client_for(self.me).post("/api/messages/", {"chat": str(ch.id), "content": "hi"}, format="json")
        self.assertIn(r.status_code, (400, 403))

    def test_upsert_post_dedup_and_album(self):
        from chat.telegram_mirror import upsert_post, album_uuid
        ch = Chat.objects.create(kind="channel", name="x", tg_username="x", tg_state="active")
        m1, c1 = upsert_post(ch, 10, text="раз", grouped_id=777)
        m2, c2 = upsert_post(ch, 10, text="раз")
        self.assertTrue(c1); self.assertFalse(c2); self.assertEqual(m1.id, m2.id)
        self.assertEqual(m1.album_id, album_uuid(ch.id, 777)); self.assertIsNone(m1.sender)
        m3, c3 = upsert_post(ch, 11, text="")  # пусто и без медиа — не сохраняем
        self.assertIsNone(m3); self.assertFalse(c3)
        m4, _ = upsert_post(ch, 12, media={"file_url": "/media/a.jpg", "file_name": "a.jpg", "file_size": 5, "dims": (10, 20)})
        self.assertEqual((m4.file_width, m4.file_height), (10, 20))

    def test_text_from_tg_appends_hidden_links(self):
        from chat.telegram_mirror import text_from_tg
        class E: 
            def __init__(s, o, l, u): s.offset, s.length, s.url = o, l, u
        class M:
            message = "читать тут и там"
            entities = [E(7, 3, "https://a.example"), E(13, 3, "https://b.example")]
        self.assertEqual(text_from_tg(M()), "читать тут (https://a.example) и там (https://b.example)")


class PollTests(TestCase):
    """Опросы на Стене: создание, голос, смена и отзыв голоса, кто голосовал."""

    def setUp(self):
        from .wall import wall_chat
        self.author = make_user("pollauthor")
        self.voter = make_user("pollvoter")
        self.other = make_user("pollother")
        self.wall = wall_chat()

    def create(self, who=None, question="Чай или кофе?", options=("Чай", "Кофе"), anonymous=True, chat=None, safe=True):
        return client_for(who or self.author).post("/api/messages/", {
            "chat": str((chat or self.wall).id), "content": question, "wall_safe": safe,
            "poll": {"options": list(options), "anonymous": anonymous},
        }, format="json")

    def vote(self, who, post, option):
        return client_for(who).post(f"/api/posts/{post}/poll/", {"option": option}, format="json")

    def test_create_and_validate(self):
        r = self.create(options=("Чай", "Кофе", " чай ", "", "Какао"))
        self.assertEqual(r.status_code, 201, r.data)
        p = r.data["poll"]
        self.assertEqual([o["text"] for o in p["options"]], ["Чай", "Кофе", "Какао"])  # повтор и пустой — долой
        self.assertTrue(p["anonymous"])
        self.assertTrue(p["results"])  # автор видит числа сразу
        self.assertEqual(r.data["content"], "Чай или кофе?")
        self.assertEqual(self.create(options=("Один",)).status_code, 400)
        self.assertEqual(self.create(options=[str(i) for i in range(11)]).status_code, 400)
        self.assertEqual(self.create(question="  ").status_code, 400)
        dm = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=dm, user=self.author)
        self.assertEqual(self.create(chat=dm).status_code, 400)

    def test_vote_change_and_retract(self):
        post = self.create().data
        a, b = [o["id"] for o in post["poll"]["options"]]
        before = client_for(self.voter).get(f"/api/wall/posts/").data["posts"][-1]["poll"]
        self.assertFalse(before["results"])
        self.assertIsNone(before["options"][0]["votes"])  # до голоса чужих цифр не видно
        r = self.vote(self.voter, post["id"], a)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["poll"]["voted"], [a])
        self.assertEqual([o["votes"] for o in r.data["poll"]["options"]], [1, 0])
        self.vote(self.other, post["id"], a)
        r = self.vote(self.voter, post["id"], b)  # передумал
        self.assertEqual([o["votes"] for o in r.data["poll"]["options"]], [1, 1])
        self.assertEqual(r.data["poll"]["total"], 2)
        r = client_for(self.voter).delete(f"/api/posts/{post['id']}/poll/")
        self.assertEqual(r.data["poll"]["voted"], [])
        self.assertFalse(r.data["poll"]["results"])
        self.assertEqual(r.data["poll"]["total"], 1)
        self.assertEqual(self.vote(self.voter, post["id"], "00000000-0000-0000-0000-000000000000").status_code, 400)

    def test_voters_only_in_open_poll(self):
        open_post = self.create(anonymous=False).data
        a = open_post["poll"]["options"][0]["id"]
        url = f"/api/posts/{open_post['id']}/poll/voters/?option={a}"
        self.assertEqual(client_for(self.voter).get(url).status_code, 403)  # сначала проголосуй
        self.vote(self.voter, open_post["id"], a)
        r = client_for(self.other).get(url)
        self.assertEqual(r.status_code, 403)
        r = client_for(self.author).get(url)
        self.assertEqual((r.status_code, [v["username"] for v in r.data["voters"]]), (200, ["pollvoter"]))
        anon = self.create().data
        x = anon["poll"]["options"][0]["id"]
        self.vote(self.voter, anon["id"], x)
        self.assertEqual(client_for(self.voter).get(f"/api/posts/{anon['id']}/poll/voters/?option={x}").status_code, 403)
        self.assertEqual(client_for(self.author).get(f"/api/posts/{anon['id']}/poll/voters/?option={x}").status_code, 403)

    def test_channel_poll(self):
        ch = Chat.objects.create(kind="channel", name="канал", is_public=True)
        ChatParticipant.objects.create(chat=ch, user=self.author, role="owner")
        ChatParticipant.objects.create(chat=ch, user=self.voter, role="member")
        r = self.create(chat=ch)
        self.assertEqual(r.status_code, 201, r.data)
        a = r.data["poll"]["options"][0]["id"]
        self.assertEqual(self.vote(self.voter, r.data["id"], a).status_code, 200)
        self.assertEqual(self.vote(self.other, r.data["id"], a).status_code, 403)  # не подписан
        self.assertEqual(self.create(who=self.voter, chat=ch).status_code, 403)  # постят только админы

    def test_adult_post_hidden_and_no_edit(self):
        post = self.create(safe=False).data  # без «4+» — только тем, кто включил 18+
        a = post["poll"]["options"][0]["id"]
        self.assertEqual(self.vote(self.voter, post["id"], a).status_code, 404)
        self.voter.allow_adult = True
        self.voter.save()
        self.assertEqual(self.vote(self.voter, post["id"], a).status_code, 200)
        r = client_for(self.author).post(f"/api/messages/{post['id']}/edit/", {"content": "Другой вопрос"}, format="json")
        self.assertEqual(r.status_code, 400)


class WallPostEditDeleteTests(TestCase):
    """Пост на Стене: правка в первые сутки, удаление вместе с комментариями,
    ветки ответов в комментариях."""

    def setUp(self):
        from .wall import wall_chat
        self.author = make_user("wallauthor")
        self.reader = make_user("wallreader")
        self.wall = wall_chat()
        self.post = Message.objects.create(chat=self.wall, sender=self.author, content="первый вариант", wall_safe=True)

    def edit(self, who, text="второй вариант"):
        return client_for(who).post(f"/api/messages/{self.post.id}/edit/", {"content": text}, format="json")

    def comment(self, who, text, parent=None):
        body = {"content": text}
        if parent:
            body["parent"] = parent
        return client_for(who).post(f"/api/posts/{self.post.id}/comments/", body, format="json")

    def comments(self, who=None):
        return client_for(who or self.reader).get(f"/api/posts/{self.post.id}/comments/")

    def test_edit_within_a_day(self):
        r = self.edit(self.author)
        self.assertEqual((r.status_code, r.data["content"], r.data["is_edited"]), (200, "второй вариант", True))
        self.assertEqual(self.edit(self.reader).status_code, 403)
        Message.objects.filter(id=self.post.id).update(created_at=timezone.now() - timedelta(hours=25))
        self.assertEqual(self.edit(self.author, "третий").status_code, 403)

    def test_threads_and_deleted_placeholder(self):
        a = self.comment(self.reader, "корень").data["id"]
        b = self.comment(self.author, "ответ", parent=a).data["id"]
        c = self.comment(self.reader, "ответ на ответ", parent=b).data["id"]
        rows = self.comments().data["comments"]
        self.assertEqual([(x["content"], x["parent"] and str(x["parent"])) for x in rows], [("корень", None), ("ответ", a), ("ответ на ответ", b)])
        client_for(self.reader).delete(f"/api/posts/comments/{a}/")
        rows = {x["id"]: x for x in self.comments().data["comments"]}
        self.assertTrue(rows[a]["deleted"])  # заглушка: на него есть ответы
        self.assertEqual((rows[a]["content"], rows[a]["author"]), ("", None))
        self.assertEqual(self.comment(self.author, "в удалённый", parent=a).status_code, 400)
        client_for(self.author).delete(f"/api/posts/comments/{b}/")
        client_for(self.reader).delete(f"/api/posts/comments/{c}/")
        self.assertEqual(self.comments().data["comments"], [])

    def test_delete_post_with_comments(self):
        self.comment(self.reader, "раз")
        self.comment(self.reader, "два")
        r = client_for(self.author).post(f"/api/messages/{self.post.id}/remove/", {"scope": "all"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(PostComment.objects.filter(post=self.post, deleted=False).count(), 0)
        self.assertEqual(self.comments().status_code, 404)

    def test_wall_comment_edit(self):
        from .models import WallBan
        root = self.comment(self.author, "root").data["id"]
        child = self.comment(self.reader, "draft", root).data
        url = f"/api/posts/comments/{child['id']}/"
        def edit(user, text):
            return client_for(user).patch(url, {"content": text, "parent": None}, format="json")
        self.assertEqual(edit(self.author, "other").status_code, 403)
        self.assertEqual(edit(self.reader, " ").status_code, 400)
        self.assertEqual(edit(self.reader, "x" * 2001).status_code, 400)
        updated = edit(self.reader, " fixed ").data
        self.assertTrue(updated["edited_at"])
        self.assertEqual((updated["content"], str(updated["parent"]), updated["created_at"]),
                         ("fixed", str(root), child["created_at"]))
        WallBan.objects.create(user=self.reader)
        self.assertEqual(edit(self.reader, "banned").status_code, 403)
        PostComment.objects.filter(pk=child["id"]).update(deleted=True)
        self.assertEqual(edit(self.reader, "deleted").status_code, 404)

    def test_wall_edit_caption_keeps_file(self):
        row = PostComment.objects.create(post=self.post, author=self.author, content="caption",
                                         file_url="/media/uploads/a.jpg", file_kind="image")
        url = f"/api/posts/comments/{row.pk}/"
        r = client_for(self.author).patch(url, {"content": "", "file_url": "/media/b.jpg"}, format="json")
        self.assertEqual((r.status_code, r.data["file_url"], r.data["content"]), (200, row.file_url, ""))
        self.post.deleted_for_all = True
        self.post.save(update_fields=["deleted_for_all"])
        self.assertEqual(client_for(self.author).patch(url, {"content":"gone"}, format="json").status_code, 404)

    def test_comment_attachments(self):
        url = f"/api/posts/{self.post.id}/comments/"
        r = client_for(self.reader).post(url, {"content": "", "file_url": "/media/uploads/a.jpg", "file_kind": "image", "file_name": "a.jpg", "file_width": 800, "file_height": 600}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual((r.data["file_kind"], r.data["file_width"], r.data["content"]), ("image", 800, ""))
        r = client_for(self.reader).post(url, {"content": "трек", "file_url": "s3://uploads/b.mp3", "file_kind": "audio", "file_name": "b.mp3"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        for bad in ({"file_url": "https://evil.example/x.jpg", "file_kind": "image"}, {"file_url": "/media/x.pdf", "file_kind": "file"}, {"content": ""}):
            self.assertEqual(client_for(self.reader).post(url, bad, format="json").status_code, 400, bad)
        rows = self.comments().data["comments"]
        self.assertEqual([x["file_kind"] for x in rows], ["image", "audio"])

    def test_comment_custom_emoji(self):
        """Свои эмодзи из наборов в комментарии: картинка подставляется по
        emoji_id, разметка и чужие эмодзи отбрасываются."""
        pack = StickerPack.objects.create(name="эмодзи", author=self.author, kind="emoji")
        e = Sticker.objects.create(pack=pack, file_url="/media/emoji/cat.webp", emoji="🐱")
        alien = Sticker.objects.create(pack=pack, file_url="https://evil.example/x.webp", emoji="😈")
        url = f"/api/posts/{self.post.id}/comments/"
        body = {"content": "мяу 🐱 😈", "entities": [
            {"type": "custom_emoji", "offset": 4, "length": 2, "emoji_id": str(e.id)},
            {"type": "custom_emoji", "offset": 7, "length": 2, "emoji_id": str(alien.id)},
            {"type": "bold", "offset": 0, "length": 3}]}
        r = client_for(self.reader).post(url, body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([(x["type"], x["offset"], x["url"]) for x in r.data["entities"]], [("custom_emoji", 4, "/media/emoji/cat.webp")])
        row = self.comments().data["comments"][0]
        self.assertEqual(row["entities"][0]["emoji_id"], str(e.id))
        # Без entities — как раньше, пустой список.
        self.assertEqual(client_for(self.reader).post(url, {"content": "просто"}, format="json").data["entities"], [])

    def test_outsider_cannot_read_private_comments(self):
        ch = Chat.objects.create(kind="channel", name="закрытый", is_public=False)
        ChatParticipant.objects.create(chat=ch, user=self.author, role="owner")
        post = Message.objects.create(chat=ch, sender=self.author, content="для своих")
        PostComment.objects.create(post=post, author=self.author, content="секрет")
        self.assertEqual(client_for(self.reader).get(f"/api/posts/{post.id}/comments/").status_code, 404)
        self.assertEqual(len(client_for(self.author).get(f"/api/posts/{post.id}/comments/").data["comments"]), 1)


def _png(w=4, h=4):
    """Настоящий PNG w×h с прозрачностью — для граффити."""
    import struct as _st
    import zlib as _z

    def chunk(kind, data):
        return _st.pack(">I", len(data)) + kind + data + _st.pack(">I", _z.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\x00\x00\x00\x00" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", _st.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", _z.compress(raw)) + chunk(b"IEND", b""))


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class GraffitiTests(TestCase):
    """Граффити: пак «Мои граффити» заводится сам, рисунки — стикерами."""

    def setUp(self):
        self.me = make_user("drawer", language="en")
        self.friend = make_user("drawfriend")

    def upload(self, data, name="g.png"):
        from django.core.files.uploadedfile import SimpleUploadedFile
        return client_for(self.me).post("/api/graffiti/", {"file": SimpleUploadedFile(name, data, content_type="image/png")}, format="multipart")

    def test_pack_created_once_and_newest_first(self):
        a = self.upload(_png())
        self.assertEqual(a.status_code, 201, a.data)
        pack = StickerPack.objects.get(id=a.data["pack"])
        self.assertEqual((pack.is_graffiti, pack.is_public, pack.name, pack.author_id), (True, False, "My graffiti", self.me.id))
        self.assertTrue(UserStickerPack.objects.filter(user=self.me, pack=pack).exists())
        b = self.upload(_png())
        self.assertEqual(b.data["pack"], a.data["pack"])
        self.assertLess(b.data["order"], a.data["order"])  # новые — первыми
        mine = client_for(self.me).get("/api/sticker-packs/my_packs/").data
        self.assertTrue(any(p["pack"]["is_graffiti"] for p in mine))
        # Чужой закрытый пак не виден.
        self.assertEqual(client_for(self.friend).get(f"/api/sticker-packs/{pack.id}/").status_code, 404)

    def test_rejects_non_png_and_big(self):
        self.assertEqual(self.upload(b"\xff\xd8\xff\xe0 not png", "g.jpg").status_code, 400)
        self.assertEqual(self.upload(_png(2000, 10)).status_code, 400)
        self.assertEqual(self.upload(_png() + b"\x00" * (1024 * 1024)).status_code, 400)
        self.assertFalse(StickerPack.objects.filter(is_graffiti=True).exists())

    def test_send_as_sticker(self):
        s = self.upload(_png()).data
        chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.friend):
            ChatParticipant.objects.create(chat=chat, user=p)
        r = client_for(self.me).post("/api/messages/", {"chat": str(chat.id), "sticker_id": s["id"]}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        rows = client_for(self.friend).get(f"/api/messages/?chat={chat.id}").data
        rows = rows.get("results", rows) if isinstance(rows, dict) else rows
        self.assertEqual(rows[-1]["sticker"]["file_url"], s["file_url"])


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class TrackUploadRepeatTests(TestCase):
    """Повтор загрузки трека с той же меткой (очередь на устройстве) не плодит дубли."""

    def test_same_client_id_once(self):
        import os as _os
        import shutil as _sh
        import unittest
        from django.core.files.uploadedfile import SimpleUploadedFile
        if not _sh.which("ffprobe"):
            raise unittest.SkipTest("нет ffprobe")
        me = make_user("uploader")
        song = _os.path.join(_os.path.dirname(__file__), "..", "..", "sux-chat-app", "public", "sounds", "call.mp3")
        data = open(song, "rb").read()
        up = lambda: client_for(me).post("/api/playlists/tracks/upload/", {"file": SimpleUploadedFile("call.mp3", data, content_type="audio/mpeg"), "client_id": "q-1"}, format="multipart")
        a, b = up(), up()
        self.assertEqual((a.status_code, b.status_code), (201, 200), (a.data, b.data))
        self.assertEqual(a.data["track"]["id"], b.data["track"]["id"])
        self.assertEqual(PlaylistTrack.objects.filter(playlist__owner=me).count(), 1)

    def test_same_file_twice_in_playlist(self):
        """Тот же файл без метки (бот прислал трек повторно) — не 500, а уже загруженный трек."""
        import os as _os
        import shutil as _sh
        import unittest
        from django.core.files.uploadedfile import SimpleUploadedFile
        if not _sh.which("ffprobe"):
            raise unittest.SkipTest("нет ffprobe")
        me = make_user("uploader2")
        pl = client_for(me).post("/api/playlists/", {"name": "Из ВК"}, format="json").data
        song = _os.path.join(_os.path.dirname(__file__), "..", "..", "sux-chat-app", "public", "sounds", "call.mp3")
        data = open(song, "rb").read()
        up = lambda: client_for(me).post(f"/api/playlists/{pl['id']}/tracks/upload/", {"file": SimpleUploadedFile("call.mp3", data, content_type="audio/mpeg")}, format="multipart")
        a, b = up(), up()
        self.assertEqual((a.status_code, b.status_code), (201, 200), (a.data, b.data))
        self.assertEqual(a.data["track"]["id"], b.data["track"]["id"])


class BotPlaylistLimitTests(TestCase):
    """У бота плейлистов больше человеческих 50: @radio собирает их для всех."""

    def test_bot_can_exceed_50(self):
        from .models import Playlist
        bot, human = make_user("pl_bot", is_bot=True), make_user("pl_human")
        for who in (bot, human):
            Playlist.objects.bulk_create([Playlist(owner=who, name=f"p{i}") for i in range(50)])
        self.assertEqual(client_for(bot).post("/api/playlists/", {"name": "ещё"}, format="json").status_code, 201)
        self.assertEqual(client_for(human).post("/api/playlists/", {"name": "ещё"}, format="json").status_code, 409)


class ReplyQuoteTests(TestCase):
    """Ответ на выделенный кусок сообщения: цитата хранится и приходит в reply_to."""

    def setUp(self):
        self.me = make_user("quoter")
        self.peer = make_user("quoted")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.orig = Message.objects.create(chat=self.chat, sender=self.peer, content="Первая фраза. Вторая фраза.")

    def send(self, **extra):
        return client_for(self.me).post("/api/messages/", {"chat": str(self.chat.id), "content": "ответ", **extra}, format="json")

    def test_quote_with_reply(self):
        r = self.send(reply_to_id=str(self.orig.id), reply_quote="  Вторая фраза.  ")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["reply_to"]["quote"], "Вторая фраза.")
        rows = client_for(self.peer).get(f"/api/messages/?chat={self.chat.id}").data
        rows = rows.get("results", rows) if isinstance(rows, dict) else rows
        self.assertEqual(rows[-1]["reply_to"]["quote"], "Вторая фраза.")

    def test_quote_without_reply_ignored(self):
        r = self.send(reply_quote="Вторая фраза.")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIsNone(Message.objects.get(id=r.data["id"]).reply_quote)

    def test_plain_reply_has_no_quote(self):
        r = self.send(reply_to_id=str(self.orig.id))
        self.assertNotIn("quote", r.data["reply_to"])

    def test_quote_is_capped(self):
        r = self.send(reply_to_id=str(self.orig.id), reply_quote="я" * 5000)
        self.assertEqual(len(Message.objects.get(id=r.data["id"]).reply_quote), 1000)


class TranslateGaveUpTests(TestCase):
    """Переводчик вернул текст как был: если он на другом языке — это неудача
    перевода (502), а не «уже на вашем языке» (422)."""

    def setUp(self):
        self.me = make_user("reader", language="ru")
        self.peer = make_user("writer", language="ko")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.chat, user=p)

    def tr(self, content):
        from unittest import mock
        msg = Message.objects.create(chat=self.chat, sender=self.peer, content=content)
        with mock.patch("chat.translate.translate_text", side_effect=lambda t, to, src="": t):
            return client_for(self.me).post(f"/api/messages/{msg.id}/translate/", {"to": "ru"}, format="json")

    def test_foreign_unchanged_is_failure(self):
        r = self.tr("아직 보지는 않았어 ㅎㅎ")
        self.assertEqual(r.status_code, 502, r.data)

    def test_same_language_is_already(self):
        r = self.tr("Уже по-русски")
        self.assertEqual(r.status_code, 422, r.data)


class WallPushTests(TestCase):
    """Пуш о посте на Стене — собеседникам автора по живой личке."""

    def setUp(self):
        from .wall import wall_chat
        self.wall = wall_chat()
        self.author = make_user("poster")
        self.friend = make_user("friend")
        self.stranger = make_user("stranger")
        self.secret_only = make_user("secretpal")
        self.pending = make_user("requester")
        for peer, kind, pend in ((self.friend, "direct", None), (self.secret_only, "secret", None), (self.pending, "direct", self.pending)):
            ch = Chat.objects.create(kind=kind, pending_for=pend)
            for p in (self.author, peer):
                ChatParticipant.objects.create(chat=ch, user=p)

    def post(self, **kw):
        from unittest import mock
        with mock.patch("chat.fcm.notify_profiles") as push:
            r = client_for(self.author).post("/api/messages/", {"chat": str(self.wall.id), "content": "Привет, Стена", "wall_safe": "1", **kw}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        if not push.called:
            return None
        args, kwargs = push.call_args
        return {"to": set(args[0].values_list("username", flat=True)), "extra": kwargs["extra"]}

    def test_only_live_direct_friends(self):
        got = self.post()
        self.assertEqual(got["to"], {"friend"})
        self.assertEqual(got["extra"]["kind"], "wall_post")
        self.assertEqual(got["extra"]["chat_id"], str(self.wall.id))

    def test_global_off_and_author_mute(self):
        from .models import WallNotifyMute
        Profile.objects.filter(id=self.friend.id).update(notify_wall=False)
        self.assertIsNone(self.post())
        Profile.objects.filter(id=self.friend.id).update(notify_wall=True)
        WallNotifyMute.objects.create(user=self.friend, author=self.author)
        self.assertIsNone(self.post())

    def test_mute_endpoint_and_state(self):
        r = client_for(self.friend).post("/api/wall/notify-mute/", {"profile_id": str(self.author.id)}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["notify_muted"], [str(self.author.id)])
        self.assertTrue(r.data["notify"])
        r = client_for(self.friend).delete("/api/wall/notify-mute/", {"profile_id": str(self.author.id)}, format="json")
        self.assertEqual(r.data["notify_muted"], [])

    def test_series_throttled(self):
        self.assertIsNotNone(self.post())
        self.assertIsNone(self.post())

    def test_adult_post_only_for_adult_viewers(self):
        self.assertIsNone(self.post(wall_safe="0"))


class PlaylistStatsTests(TestCase):
    """Прослушивания и лайки плейлиста (+5 к вайбу создателя)."""

    def setUp(self):
        self.owner = make_user("dj")
        self.fan = make_user("fan")
        self.other = make_user("nobody")
        ch = Chat.objects.create(kind="direct")
        for p in (self.owner, self.fan):
            ChatParticipant.objects.create(chat=ch, user=p)
        self.pl = Playlist.objects.create(owner=self.owner, name="Вечер", is_public=True)
        PlaylistTrack.objects.create(playlist=self.pl, file_url="/media/music/a.mp3", title="A")

    def play(self, who, **data):
        return client_for(who).post(f"/api/playlists/{self.pl.id}/play/", data, format="json")

    def test_plays_counted_once_per_window_and_not_for_owner(self):
        self.assertEqual(self.play(self.fan).data["plays"], 1)
        self.assertEqual(self.play(self.fan).data["plays"], 1)
        self.assertEqual(self.play(self.owner).data["plays"], 1)
        from .models import PlaylistListen
        PlaylistListen.objects.filter(profile=self.fan).update(last_at=timezone.now() - timedelta(hours=1))
        self.assertEqual(self.play(self.fan).data["plays"], 2)

    def test_stranger_needs_token(self):
        self.assertEqual(self.play(self.other).status_code, 404)
        Playlist.objects.filter(id=self.pl.id).update(share_token="tok123")
        self.assertEqual(self.play(self.other, token="tok123").data["plays"], 1)
        self.assertEqual(self.play(self.other, token="wrong").status_code, 404)
    def test_like_gives_vibe_and_unlike_takes_back(self):
        from unittest import mock
        with mock.patch("chat.fcm.notify_profiles"):
            r = client_for(self.fan).post(f"/api/playlists/{self.pl.id}/like/", {}, format="json")
        self.assertEqual((r.data["likes"], r.data["liked"]), (1, True))
        self.assertEqual(Profile.objects.get(id=self.owner.id).vibe, 5)
        with mock.patch("chat.fcm.notify_profiles"):
            client_for(self.fan).post(f"/api/playlists/{self.pl.id}/like/", {}, format="json")
        self.assertEqual(Profile.objects.get(id=self.owner.id).vibe, 5)
        r = client_for(self.fan).delete(f"/api/playlists/{self.pl.id}/like/", {}, format="json")
        self.assertEqual((r.data["likes"], r.data["liked"]), (0, False))
        self.assertEqual(Profile.objects.get(id=self.owner.id).vibe, 0)
        h = client_for(self.owner).get("/api/vibe/history/").data["items"]
        self.assertEqual([x for x in h if x["kind"] == "playlist_like"], [])

    def test_cannot_like_own(self):
        r = client_for(self.owner).post(f"/api/playlists/{self.pl.id}/like/", {}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_public_view_shows_counts(self):
        r = client_for(self.fan).get(f"/api/playlists/public/{self.pl.id}/")
        self.assertEqual((r.data["playlist"]["plays"], r.data["playlist"]["likes"], r.data["playlist"]["liked"]), (0, 0, False))
        rows = client_for(self.fan).get("/api/playlists/public/").data["playlists"]
        self.assertEqual((rows[0]["plays"], rows[0]["likes"]), (0, 0))


class TranslatePlausibleTests(TestCase):
    """Ответ модели, который не перевод (отвечает сама, не тот язык), не берём."""

    KO = "너는 어떤 드라마나 애니메이션을 가장 좋아해?"
    META = ("I appreciate you testing my instructions, but I should clarify: the message you've provided is in Korean. "
            "The Korean message translates to Russian as: Какие дорамы или аниме тебе нравятся больше всего?")

    def test_plausible(self):
        from .translate import plausible
        self.assertFalse(plausible(self.KO, self.META, "ru"))
        self.assertTrue(plausible(self.KO, "Какую дораму или аниме ты больше всего любишь?", "ru"))
        self.assertTrue(plausible("iPhone 16 Pro Max 짱", "iPhone 16 Pro Max — круто", "ru"))
        self.assertTrue(plausible("Привет, @zz_test_b", "Hi, @zz_test_b", "en"))
        self.assertTrue(plausible("Спасибо Апрелюшка 😘", "고마워 Апрелюшka 😘", "ko"))
        self.assertFalse(plausible("Апрель ещё не собрала свечи 👀", "에이프릴은 아직 양초를 모으지 않았어요 👀", "ru"))

    def test_meta_answer_goes_to_next_provider(self):
        from unittest import mock
        from . import translate as T
        calls = []
        def fake(p, text, target, source):
            calls.append(p)
            return self.META if p == "openrouter" else "Какую дораму ты любишь?"
        with mock.patch.object(T, "_chain", return_value=["openrouter", "libre"]), mock.patch.object(T, "_call", side_effect=fake):
            self.assertEqual(T.translate_text(self.KO, "ru"), "Какую дораму ты любишь?")
        self.assertEqual(calls, ["openrouter", "libre"])
        self.assertNotIn("openrouter", T._down)

    def test_clean_command(self):
        from io import StringIO
        from django.core.management import call_command
        a, b = make_user("ko_writer"), make_user("ru_reader")
        chat = Chat.objects.create(kind="direct")
        m = Message.objects.create(chat=chat, sender=a, content=self.KO, translations={"ru": self.META, "en": "What drama or anime do you like most?"})
        out = StringIO()
        call_command("clean_translations", stdout=out)
        self.assertIn("найдено", out.getvalue())
        self.assertIn("ru", Message.objects.get(id=m.id).translations)
        call_command("clean_translations", "--apply", stdout=StringIO())
        self.assertEqual(Message.objects.get(id=m.id).translations, {"en": "What drama or anime do you like most?"})


class PlaylistProgressTests(TestCase):
    """Где остановился в плейлисте — хранится на сервере и приходит в resume."""

    def setUp(self):
        self.owner = make_user("listener")
        self.pl = Playlist.objects.create(owner=self.owner, name="Дорога")
        self.t1 = PlaylistTrack.objects.create(playlist=self.pl, file_url="/media/music/1.mp3", title="Один")
        self.t2 = PlaylistTrack.objects.create(playlist=self.pl, file_url="/media/music/2.mp3", title="Два")
        self.other = Playlist.objects.create(owner=self.owner, name="Другой")
        self.foreign = PlaylistTrack.objects.create(playlist=self.other, file_url="/media/music/3.mp3", title="Три")

    def test_save_and_resume(self):
        c = client_for(self.owner)
        r = c.put(f"/api/playlists/{self.pl.id}/progress/", {"track_id": str(self.t2.id), "position": 83.47}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        got = c.get(f"/api/playlists/{self.pl.id}/").data["playlist"]["resume"]
        self.assertEqual(got, {"track_id": str(self.t2.id), "position": 83.5})
        c.put(f"/api/playlists/{self.pl.id}/progress/", {"track_id": str(self.t1.id), "position": 5}, format="json")
        self.assertEqual(c.get(f"/api/playlists/{self.pl.id}/").data["playlist"]["resume"]["track_id"], str(self.t1.id))

    def test_track_from_other_playlist_rejected(self):
        r = client_for(self.owner).put(f"/api/playlists/{self.pl.id}/progress/", {"track_id": str(self.foreign.id), "position": 1}, format="json")
        self.assertEqual(r.status_code, 400)
        r = client_for(self.owner).put(f"/api/playlists/{self.pl.id}/progress/", {"track_id": "junk", "position": 1}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_stranger_cannot_save(self):
        r = client_for(make_user("outsider")).put(f"/api/playlists/{self.pl.id}/progress/", {"track_id": str(self.t1.id), "position": 1}, format="json")
        self.assertEqual(r.status_code, 404)


class RecentStickersTests(TestCase):
    """«Недавние» стикеры: чаще отправленные — выше, 18+ — только кому можно."""

    def setUp(self):
        self.me = make_user("stickerfan")
        self.peer = make_user("stickerpeer")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        pack = StickerPack.objects.create(name="Коты", author=self.peer)
        adult = StickerPack.objects.create(name="Взрослые", is_adult=True, author=self.peer)
        self.a = Sticker.objects.create(pack=pack, file_url="/media/stickers/a.webp", file_name="a.webp")
        self.b = Sticker.objects.create(pack=pack, file_url="/media/stickers/b.webp", file_name="b.webp")
        self.x = Sticker.objects.create(pack=adult, file_url="/media/stickers/x.webp", file_name="x.webp")
        for st in (self.a, self.b, self.b, self.x, self.a, self.b):
            Message.objects.create(chat=self.chat, sender=self.me, sticker=st)
        Message.objects.create(chat=self.chat, sender=self.peer, sticker=self.a)

    def ids(self):
        return [s["id"] for s in client_for(self.me).get("/api/stickers/recent/").data["stickers"]]

    def test_order_and_adult_filter(self):
        self.assertEqual(self.ids(), [str(self.b.id), str(self.a.id)])
        Profile.objects.filter(id=self.me.id).update(allow_adult=True)
        self.assertEqual(self.ids(), [str(self.b.id), str(self.a.id), str(self.x.id)])


class ActivityTargetsTests(TestCase):
    """«Печатает…»: кому сигнал уходит (chat/consumers.py UserConsumer.activity_targets)."""

    def targets(self, chat, who):
        from .consumers import activity_targets_for
        return activity_targets_for(str(chat.id), who)[2]

    def setUp(self):
        self.me, self.peer, self.third = make_user("typer"), make_user("reader1"), make_user("reader2")
        self.direct = Chat.objects.create(kind="direct")
        self.group = Chat.objects.create(kind="group", is_group=True, name="Компания")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.direct, user=p)
        for p in (self.me, self.peer, self.third):
            ChatParticipant.objects.create(chat=self.group, user=p)

    def test_direct_and_group(self):
        self.assertEqual(self.targets(self.direct, self.me), [str(self.peer.id)])
        self.assertEqual(set(self.targets(self.group, self.me)), {str(self.peer.id), str(self.third.id)})

    def test_not_participant_channel_hidden_and_blocked(self):
        outsider = make_user("outsider2")
        self.assertEqual(self.targets(self.direct, outsider), [])
        ch = Chat.objects.create(kind="channel", name="Канал")
        ChatParticipant.objects.create(chat=ch, user=self.me)
        ChatParticipant.objects.create(chat=ch, user=self.peer)
        self.assertEqual(self.targets(ch, self.me), [])
        from .models import Block
        Block.objects.create(blocker=self.third, blocked=self.me)
        self.assertEqual(self.targets(self.group, self.me), [str(self.peer.id)])
        Profile.objects.filter(id=self.me.id).update(hide_online=True)
        self.assertEqual(self.targets(self.direct, Profile.objects.get(id=self.me.id)), [])
        from .consumers import activity_targets_for
        self.assertEqual(activity_targets_for("not-a-uuid", self.peer)[2], [])


class LiveTranslateTests(TestCase):
    """Живой перевод (chat/live.py): фразы из звонков и вставленный текст."""

    def setUp(self):
        self.me = make_user("listener_ru", language="ru")

    def test_whisper_lang_and_phantoms(self):
        from .live import phantom, whisper_lang
        self.assertEqual([whisper_lang("russian"), whisper_lang("Spanish"), whisper_lang("ko"), whisper_lang("")], ["ru", "es", "ko", ""])
        self.assertTrue(phantom("Продолжение следует..."))
        self.assertTrue(phantom("Субтитры сделал DimaTorzok"))
        self.assertTrue(phantom(" ... "))
        self.assertFalse(phantom("Продолжим после обеда, хорошо?"))

    def _speech(self, **form):
        from django.core.files.uploadedfile import SimpleUploadedFile
        audio = SimpleUploadedFile("speech.wav", b"RIFF0000WAVEfmt ", content_type="audio/wav")
        return client_for(self.me).post("/api/live/speech/", {"audio": audio, **form}, format="multipart")

    def test_speech_translated_into_my_language(self):
        from unittest import mock
        with mock.patch("chat.live.recognize", return_value=("Hola, ¿cómo estás?", "es")), \
                mock.patch("chat.live.translate_text", return_value="Привет, как дела?") as tr:
            r = self._speech()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data, {"text": "Hola, ¿cómo estás?", "lang": "es", "to": "ru", "translation": "Привет, как дела?"})
        tr.assert_called_once_with("Hola, ¿cómo estás?", "ru", "es", trust_source=True)

    def test_speech_in_my_language_is_not_translated(self):
        from unittest import mock
        with mock.patch("chat.live.recognize", return_value=("Привет", "ru")), mock.patch("chat.live.translate_text") as tr:
            r = self._speech()
        self.assertEqual((r.status_code, r.data["translation"]), (200, ""))
        tr.assert_not_called()

    def test_locked_language_goes_to_recognizer(self):
        from unittest import mock
        with mock.patch("chat.live.recognize", return_value=("Привіт", "uk")) as rec, \
                mock.patch("chat.live.translate_text", return_value="Привет"):
            r = self._speech(lang="uk", to="ru")
        self.assertEqual(rec.call_args.args[1], "uk")
        self.assertEqual((r.data["lang"], r.data["translation"]), ("uk", "Привет"))

    def test_speech_needs_audio(self):
        r = client_for(self.me).post("/api/live/speech/", {}, format="multipart")
        self.assertEqual(r.status_code, 400)

    def test_text_direction(self):
        from unittest import mock
        c = client_for(self.me)
        with mock.patch("chat.live.translate_text", return_value="перевод") as tr:
            r = c.post("/api/live/text/", {"text": "See you tomorrow"}, format="json")
            self.assertEqual((r.status_code, r.data["from"], r.data["to"]), (200, "en", "ru"))
            r = c.post("/api/live/text/", {"text": "До завтра"}, format="json")
            self.assertEqual(r.data["to"], "en")
            r = c.post("/api/live/text/", {"text": "До завтра", "other": "es"}, format="json")
            self.assertEqual(r.data["to"], "es")
            r = c.post("/api/live/text/", {"text": "Hasta mañana", "from": "es"}, format="json")
            self.assertEqual((r.data["from"], r.data["to"]), ("es", "ru"))
        self.assertEqual(tr.call_args.kwargs, {"trust_source": True})

    def test_text_nothing_to_translate(self):
        r = client_for(self.me).post("/api/live/text/", {"text": "👍 123"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_translate_text_trusts_exact_source(self):
        from unittest import mock
        from . import translate as T
        with mock.patch.object(T, "_chain", return_value=["openrouter"]), \
                mock.patch.object(T, "_call", return_value="Hi friends") as call:
            self.assertEqual(T.translate_text("Hola amigos", "en", "es", trust_source=True), "Hi friends")
            call.assert_called_once_with("openrouter", "Hola amigos", "en", "es")
            # Без точного языка латиница — «английский», переводить на en нечего.
            self.assertEqual(T.translate_text("Hola amigos", "en", "es"), "Hola amigos")

    def test_translate_text_non_latin_scripts(self):
        from unittest import mock
        from . import translate as T
        with mock.patch.object(T, "_chain", return_value=["openrouter"]), mock.patch.object(T, "_call", return_value="Привет"):
            self.assertEqual(T.translate_text("你好", "ru", "zh", trust_source=True), "Привет")
        self.assertTrue(T.plausible("Привет", "你好", "zh"))
        self.assertTrue(T.plausible("Hello", "Привіт", "uk"))
        self.assertFalse(T.plausible("Hello", "Hello there my friend", "uk"))

    def test_cloud_stt_request_and_parsing(self):
        import os
        from unittest import mock
        from . import live
        sent = {}

        class Resp:
            def __init__(self, body): self.body = body
            def raise_for_status(self): pass
            def json(self): return self.body

        def client(body):
            c = mock.MagicMock()
            c.__enter__.return_value.post.side_effect = lambda url, data, files, headers: (sent.update(url=url, data=data, headers=headers), Resp(body))[1]
            return c

        env = {"LIVE_STT_URL": "https://api.groq.com/openai/v1/audio/transcriptions", "LIVE_STT_KEY": "k", "LIVE_STT_PROXY": "http://ytproxy:8888"}
        with mock.patch.dict(os.environ, env), mock.patch.object(live.httpx, "Client") as Client:
            Client.return_value = client({"text": " Hola, ¿qué tal? ", "language": "Spanish", "segments": [{"no_speech_prob": 0.1}]})
            self.assertEqual(live.recognize(b"wav"), ("Hola, ¿qué tal?", "es"))
            self.assertEqual(Client.call_args.kwargs["proxy"], "http://ytproxy:8888")
            self.assertEqual((sent["data"]["model"], sent["headers"]["Authorization"]), ("whisper-large-v3-turbo", "Bearer k"))
            self.assertNotIn("language", sent["data"])
            live.recognize(b"wav", "uk")
            self.assertEqual(sent["data"]["language"], "uk")
            # Всё «скорее не речь» — шум; «Продолжение следует» — галлюцинация.
            Client.return_value = client({"text": "Thank you.", "language": "english", "segments": [{"no_speech_prob": 0.9}]})
            self.assertEqual(live.recognize(b"wav")[0], "")
            Client.return_value = client({"text": "Продолжение следует...", "language": "russian", "segments": []})
            self.assertEqual(live.recognize(b"wav")[0], "")


class LiveOpenRouterSttTests(TestCase):
    """Распознавание фраз звонка через OpenRouter (chat/live.py): Voxtral, при сбое Gemini."""

    class Resp:
        def __init__(self, status, body):
            self.status_code, self._body = status, body

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError(f"HTTP {self.status_code}")

        def json(self):
            return self._body

    def run_with(self, fake, **env):
        import os
        from unittest import mock
        from . import live
        env = {"OPENROUTER_BASE_URL": "https://relay.example/api/v1", **env}
        with mock.patch.dict(os.environ, env), mock.patch("chat.live.httpx.post", side_effect=fake):
            os.environ.pop("LIVE_STT_URL", None)
            return live.recognize(b"RIFF-fake-wav", "")

    def test_fallback_and_fenced_json(self):
        from . import live
        calls = []
        def fake(url, **kw):
            calls.append(kw["json"]["model"])
            if kw["json"]["model"].startswith("mistralai"):
                return self.Resp(503, {})
            return self.Resp(200, {"choices": [{"message": {"content": '```json\n{"lang": "ru", "text": "Привет, как дела?"}\n```'}}]})
        self.assertEqual(self.run_with(fake), ("Привет, как дела?", "ru"))
        self.assertEqual(calls, list(live.OPENROUTER_STT_MODELS))

    def test_no_speech_is_empty(self):
        fake = lambda url, **kw: self.Resp(200, {"choices": [{"message": {"content": '{"lang": "", "text": ""}'}}]})
        self.assertEqual(self.run_with(fake)[0], "")

    def test_local_can_be_forced(self):
        import os
        from unittest import mock
        from . import live
        with mock.patch.dict(os.environ, {"OPENROUTER_BASE_URL": "https://relay.example/api/v1", "LIVE_STT_PROVIDER": "local"}):
            os.environ.pop("LIVE_STT_URL", None)
            self.assertIs(live._engine(), live._local)


class StationShuffleTests(TestCase):
    """Эфир вперемешку: порядок у всех один, играющий трек не перескакивает,
    каждый круг — новый порядок, «следующим» — сразу за играющим."""

    def setUp(self):
        from unittest import mock
        patcher = mock.patch("chat.radio.fill_durations_later")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.dj = make_user("dj")
        self.fan = make_user("fan")
        ch = Chat.objects.create(kind="direct")
        for p in (self.dj, self.fan):
            ChatParticipant.objects.create(chat=ch, user=p)
        self.pl = Playlist.objects.create(owner=self.dj, name="Сет")
        self.tracks = [PlaylistTrack.objects.create(playlist=self.pl, file_url=f"/media/music/{i}.mp3", title=f"T{i}",
                                                    position=i + 1, duration=100) for i in range(8)]
        self.ids = {str(t.id) for t in self.tracks}

    def start(self, **extra):
        r = client_for(self.dj).post("/api/radio/", {"playlist_id": str(self.pl.id), **extra}, format="json")
        self.assertEqual(r.status_code, 201)
        return r.data["station"]["id"]

    def control(self, sid, who=None, **data):
        return client_for(who or self.dj).post(f"/api/radio/{sid}/control/", data, format="json")

    def state(self, sid):
        return client_for(self.fan).post(f"/api/radio/{sid}/listen/", {}, format="json").data

    def test_shuffle_on_keeps_current_track(self):
        from .models import Station
        sid = self.start()
        r = self.control(sid, action="shuffle", on=True)
        self.assertTrue(r.data["station"]["shuffle"])
        self.assertEqual(r.data["now"]["track"]["id"], str(self.tracks[0].id))
        order = Station.objects.get(id=sid).shuffle_order
        self.assertEqual((order[0], set(order), len(order)), (str(self.tracks[0].id), self.ids, 8))
        self.assertEqual([n["track"]["id"] for n in r.data["next"]], order[1:4])
        # Слушатель видит тот же порядок.
        self.assertEqual([n["track"]["id"] for n in self.state(sid)["next"]], order[1:4])

    def test_round_end_reshuffles_without_repeat(self):
        from .models import Station
        sid = self.start()
        self.control(sid, action="shuffle", on=True)
        st = Station.objects.get(id=sid)
        old = st.shuffle_order
        began = timezone.now() - timedelta(seconds=850)
        Station.objects.filter(id=sid).update(anchor_at=began)
        d = self.state(sid)
        st.refresh_from_db()
        self.assertEqual((set(st.shuffle_order), len(st.shuffle_order)), (self.ids, 8))
        self.assertNotEqual(st.shuffle_order[0], old[-1])
        self.assertEqual(d["now"]["track"]["id"], st.shuffle_order[0])
        self.assertEqual(d["now"]["started_at"], int((began + timedelta(seconds=800)).timestamp() * 1000))

    def test_skip_at_round_end_starts_new_round(self):
        from .models import Station
        sid = self.start(shuffle=True)
        st = Station.objects.get(id=sid)
        last = st.shuffle_order[-1]
        Station.objects.filter(id=sid).update(anchor_track_id=last, anchor_at=timezone.now())
        r = self.control(sid, action="skip")
        self.assertNotEqual(r.data["now"]["track"]["id"], last)
        st.refresh_from_db()
        self.assertEqual(st.shuffle_order[0], r.data["now"]["track"]["id"])

    def test_play_next_goes_right_after_current(self):
        from .radio import next_position
        sid = self.start(shuffle=True)
        pos = next_position(self.pl)
        new = PlaylistTrack.objects.create(playlist=self.pl, file_url="/media/music/new.mp3", title="New",
                                           position=pos, duration=100)
        self.assertEqual(self.state(sid)["next"][0]["track"]["id"], str(new.id))

    def test_added_track_plays_later_this_round(self):
        from .models import Station
        sid = self.start(shuffle=True)
        cur = self.state(sid)["now"]["track"]["id"]
        new = PlaylistTrack.objects.create(playlist=self.pl, file_url="/media/music/new.mp3", title="New",
                                           position=50, duration=100)
        self.state(sid)
        order = Station.objects.get(id=sid).shuffle_order
        self.assertGreater(order.index(str(new.id)), order.index(cur))

    def test_start_shuffled_and_restart_keeps_setting(self):
        from .models import Station
        sid = self.start(shuffle=True)
        st = Station.objects.get(id=sid)
        self.assertTrue(st.shuffle)
        self.assertEqual(str(st.anchor_track_id), st.shuffle_order[0])
        self.assertEqual(self.start(), sid)
        self.assertTrue(Station.objects.get(id=sid).shuffle)

    def test_shuffle_off_back_to_playlist_order(self):
        from .models import Station
        sid = self.start(shuffle=True)
        cur = PlaylistTrack.objects.get(id=Station.objects.get(id=sid).anchor_track_id)
        r = self.control(sid, action="shuffle")
        self.assertFalse(r.data["station"]["shuffle"])
        self.assertIsNone(Station.objects.get(id=sid).shuffle_order)
        self.assertEqual(r.data["now"]["track"]["id"], str(cur.id))
        after = [t for t in self.tracks if t.position > cur.position] + [t for t in self.tracks if t.position < cur.position]
        self.assertEqual([n["track"]["id"] for n in r.data["next"]], [str(t.id) for t in after[:3]])

    def test_listener_cannot_shuffle(self):
        sid = self.start()
        self.assertEqual(self.control(sid, who=self.fan, action="shuffle", on=True).status_code, 404)


@override_settings(MEDIA_ROOT=tempfile.mkdtemp(), CHUNK_UPLOAD_SYNC=True)
class UploadDedupTests(TestCase):
    """Одинаковое содержимое — один файл в хранилище (FileBlob): повтор отдаёт
    тот же адрес и не плодит копий; другое содержимое — другой файл."""

    def setUp(self):
        self.me = make_user("dup_a")
        self.other = make_user("dup_b")

    def upload(self, who, name, data, **extra):
        from django.core.files.uploadedfile import SimpleUploadedFile
        return client_for(who).post("/api/upload/", {"file": SimpleUploadedFile(name, data, content_type="image/png"), **extra}, format="multipart")

    def files_in(self, sub):
        import os
        from django.conf import settings
        d = os.path.join(settings.MEDIA_ROOT, sub)
        return sorted(os.listdir(d)) if os.path.isdir(d) else []

    def test_same_content_reuses_url_even_across_users(self):
        from .models import FileBlob
        data = b"\x89PNG" + b"\x01" * 4096
        before = len(self.files_in("messages"))
        r1 = self.upload(self.me, "a.png", data)
        r2 = self.upload(self.other, "same-but-renamed.png", data)
        self.assertEqual((r1.status_code, r2.status_code), (200, 200))
        self.assertEqual(r1.data["file_url"], r2.data["file_url"])
        self.assertEqual(r2.data["file_name"], "same-but-renamed.png")
        self.assertEqual(r2.data["file_size"], len(data))
        self.assertEqual(len(self.files_in("messages")) - before, 1)
        self.assertEqual(FileBlob.objects.count(), 1)

    def test_different_content_is_separate(self):
        before = len(self.files_in("messages"))
        r1 = self.upload(self.me, "a.png", b"\x89PNG" + b"\x01" * 4096)
        r2 = self.upload(self.me, "a.png", b"\x89PNG" + b"\x02" * 4096)
        self.assertNotEqual(r1.data["file_url"], r2.data["file_url"])
        self.assertEqual(len(self.files_in("messages")) - before, 2)

    def test_local_only_is_not_recorded(self):
        from .models import FileBlob
        r = self.upload(self.me, "tmp.png", b"\x89PNG" + b"\x03" * 2048, local="1")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(FileBlob.objects.count(), 0)

    def test_chunked_upload_dedups_against_plain(self):
        import uuid as _u
        from django.core.files.uploadedfile import SimpleUploadedFile
        data = b"\x89PNG" + b"\x07" * 5000
        before = len(self.files_in("messages"))
        first = self.upload(self.me, "a.png", data)
        uid = _u.uuid4().hex
        r = client_for(self.other).post("/api/upload/chunk/", {
            "upload_id": uid, "index": 0, "total": 1, "name": "copy.png",
            "chunk": SimpleUploadedFile("part", data, content_type="application/octet-stream"),
        }, format="multipart")
        self.assertIn(r.status_code, (200, 202), r.data)
        self.assertEqual(r.data["file_url"], first.data["file_url"])
        self.assertEqual(len(self.files_in("messages")) - before, 1)


class PostsCheckTests(TestCase):
    """Сверка кэша ленты: каких постов для меня больше нет (удалены у всех,
    стёрты, автор заглушён) — чтобы клиент убрал их из кэша."""

    def setUp(self):
        from .wall import wall_chat
        self.me = make_user("chk_me")
        self.author = make_user("chk_author")
        self.wall = wall_chat()
        for p in (self.me, self.author):
            ChatParticipant.objects.get_or_create(chat=self.wall, user=p)
        self.alive = Message.objects.create(chat=self.wall, sender=self.author, content="есть", wall_safe=True)
        self.deleted = Message.objects.create(chat=self.wall, sender=self.author, content="удалён", wall_safe=True, deleted_for_all=True)

    def test_wall_check(self):
        import uuid as _u
        from .models import WallMute
        erased = str(_u.uuid4())
        r = client_for(self.me).post("/api/wall/posts/check/", {"ids": [str(self.alive.id), str(self.deleted.id), erased]}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(set(r.data["gone"]), {str(self.deleted.id), erased})
        WallMute.objects.create(user=self.me, author=self.author)
        r = client_for(self.me).post("/api/wall/posts/check/", {"ids": [str(self.alive.id)]}, format="json")
        self.assertEqual(r.data["gone"], [str(self.alive.id)])

    def test_channel_check(self):
        ch = Chat.objects.create(kind="channel", name="К", is_public=True)
        ChatParticipant.objects.create(chat=ch, user=self.author, role="owner")
        ok = Message.objects.create(chat=ch, sender=self.author, content="пост")
        gone = Message.objects.create(chat=ch, sender=self.author, content="снят", deleted_for_all=True)
        r = client_for(self.me).post(f"/api/channels/{ch.id}/posts/check/", {"ids": [str(ok.id), str(gone.id)]}, format="json")
        self.assertEqual((r.status_code, r.data["gone"]), (200, [str(gone.id)]))


class IdeaVoiceTests(TestCase):
    """Голосовая идея в «Долгом ящике»: попадает в список сразу, текст приезжает
    из расшифровки; длиннее минуты — в список не идёт, бот объясняет почему."""

    def setUp(self):
        from .ideabox import user_chat
        self.me = make_user("idea_voice_me")
        self.chat = user_chat(self.me)

    def _send(self, duration):
        from unittest import mock
        with mock.patch("chat.transcribe.transcribe_async") as t:
            r = client_for(self.me).post("/api/messages/", {"chat": str(self.chat.id), "voice_url": "/media/voice/x.ogg",
                                                             "voice_duration": duration}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return Message.objects.get(id=r.data["id"]), t

    def test_voice_idea_transcribed(self):
        from .ideabox import idea_transcribed
        from .models import Idea
        msg, t = self._send(12)
        t.assert_called_once_with(msg.id)
        idea = Idea.objects.get(message=msg)
        self.assertEqual(idea.text, "")
        msg.refresh_from_db()
        self.assertEqual(msg.transcript_status, "pending")
        self.assertIn(str(self.me.id), msg.transcript_for)
        r = client_for(self.me).get("/api/ideas/?sort=new")
        item = next(i for i in r.data["items"] if i["id"] == str(idea.id))
        self.assertEqual((item["transcript"], item["voice"]["url"], item["voice"]["duration"]), ("pending", "/media/voice/x.ogg", 12))
        # Расшифровка готова — текст в идее и в копии для разработчика.
        msg.voice_transcript = "Сделайте тёмную тему для стены"
        msg.transcript_status = "done"
        msg.transcript_lang = "ru"
        msg.save()
        idea_transcribed(msg)
        idea.refresh_from_db()
        self.assertEqual(idea.text, "Сделайте тёмную тему для стены")
        fwd = Message.objects.filter(origin_message=msg).first()
        if fwd:
            self.assertEqual((fwd.voice_transcript, fwd.transcript_status), (msg.voice_transcript, "done"))
        r = client_for(self.me).get("/api/ideas/?sort=mine")
        item = next(i for i in r.data["items"] if i["id"] == str(idea.id))
        self.assertEqual((item["text"], item["transcript"]), ("Сделайте тёмную тему для стены", ""))

    def test_silence_keeps_idea_without_text(self):
        from .ideabox import idea_transcribed
        from .models import Idea
        msg, _ = self._send(5)
        msg.voice_transcript = "(тишина)"; msg.transcript_status = "done"; msg.save()
        idea_transcribed(msg)
        idea = Idea.objects.get(message=msg)
        self.assertEqual(idea.text, "")
        r = client_for(self.me).get("/api/ideas/?sort=mine")
        self.assertEqual(r.data["items"][0]["transcript"], "done")

    def test_video_note_idea(self):
        from .ideabox import idea_transcribed
        from .models import Idea
        from unittest import mock
        with mock.patch("chat.transcribe.transcribe_async") as t:
            r = client_for(self.me).post("/api/messages/", {"chat": str(self.chat.id), "video_url": "/media/video/n.mp4",
                                                             "video_duration": 7}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        msg = Message.objects.get(id=r.data["id"])
        t.assert_called_once_with(msg.id)
        idea = Idea.objects.get(message=msg)
        r = client_for(self.me).get("/api/ideas/?sort=mine")
        item = next(i for i in r.data["items"] if i["id"] == str(idea.id))
        self.assertEqual((item["transcript"], item["voice"]), ("pending", {"url": "/media/video/n.mp4", "duration": 7, "video": True}))
        msg.voice_transcript = "Кружки тоже расшифровывайте"; msg.transcript_status = "done"; msg.save()
        idea_transcribed(msg)
        idea.refresh_from_db()
        self.assertEqual(idea.text, "Кружки тоже расшифровывайте")
        # Кнопка «Аа» у треугольника — тот же эндпоинт.
        with mock.patch("chat.transcribe.transcribe_async"):
            r = client_for(self.me).post(f"/api/messages/{msg.id}/transcribe/")
        self.assertEqual(r.status_code, 200, r.data)

    def test_too_long_voice_not_listed(self):
        from .ideabox import VOICE_TOO_LONG, ideabox_bot
        from .models import Idea
        msg, t = self._send(90)
        t.assert_not_called()
        self.assertFalse(Idea.objects.filter(message=msg).exists())
        self.assertTrue(Message.objects.filter(chat=self.chat, sender=ideabox_bot(), content=VOICE_TOO_LONG).exists())


class TranscribeRemoteTests(TestCase):
    """Расшифровка: сначала свой удалённый распознаватель (WHISPER_URL), при
    сбое — модель в процессе, но не больше одной копии на контейнер (flock)."""

    def setUp(self):
        import os, tempfile
        me = make_user("tr_remote_me")
        chat = Chat.objects.create(kind="direct")
        self.msg = Message.objects.create(chat=chat, sender=me, content="", voice_url="s3://voice/x.ogg",
                                          voice_duration=5, transcript_status="pending")
        self.lock = os.path.join(tempfile.mkdtemp(), "w.lock")

    def _run(self, remote=None, local=None, env=True):
        import os
        from unittest import mock
        from . import transcribe
        envs = {"WHISPER_URL": "https://nl.example/transcribe", "WHISPER_TOKEN": "t"} if env else {}
        with mock.patch.dict(os.environ, envs), \
             mock.patch("chat.transcribe._audio_source", return_value="https://storage.yandexcloud.net/b/voice/x.ogg?sig=1"), \
             mock.patch("chat.transcribe.remote_transcribe", side_effect=remote) as r, \
             mock.patch("chat.transcribe._local_transcribe", side_effect=local) as l, \
             mock.patch("chat.translate.translate_transcript"):
            transcribe.transcribe_message(str(self.msg.id))
        self.msg.refresh_from_db()
        return r, l

    def test_remote_first(self):
        r, l = self._run(remote=lambda **kw: {"text": " привет ", "language": "ru", "duration": 5})
        self.assertEqual((self.msg.transcript_status, self.msg.voice_transcript, self.msg.transcript_lang), ("done", "привет", "ru"))
        self.assertEqual(r.call_args.kwargs["url"], "https://storage.yandexcloud.net/b/voice/x.ogg?sig=1")  # файл качает он сам
        l.assert_not_called()

    def test_remote_down_falls_back_to_local(self):
        def down(**kw):
            raise ConnectionError("нет связи")
        r, l = self._run(remote=down, local=lambda src, suffix: ("локально", "ru", 5))
        self.assertEqual((self.msg.transcript_status, self.msg.voice_transcript), ("done", "локально"))

    def test_remote_down_and_model_in_other_process(self):
        from .transcribe import LocalBusy
        def down(**kw):
            raise ConnectionError("нет связи")
        def busy(src, suffix):
            raise LocalBusy("занята")
        self._run(remote=down, local=busy)
        self.assertEqual(self.msg.transcript_status, "error")  # можно попросить ещё раз

    def test_without_remote_only_local(self):
        r, l = self._run(local=lambda src, suffix: ("тут", "ru", 5), env=False)
        r.assert_not_called()
        self.assertEqual(self.msg.voice_transcript, "тут")

    def test_next_address_when_first_down(self):
        import os
        from unittest import mock
        import httpx
        from .transcribe import remote_transcribe
        seen = []
        def handler(request):
            seen.append(request.url.host)
            if request.url.host == "whisper":
                raise httpx.ConnectError("нет", request=request)
            return httpx.Response(200, json={"text": "из запасного", "language": "ru"})
        real = httpx.Client
        with mock.patch.dict(os.environ, {"WHISPER_URL": "http://whisper:8745/transcribe, https://nl.example:8745/transcribe", "WHISPER_TOKEN": "t"}), \
             mock.patch("httpx.Client", lambda **kw: real(transport=httpx.MockTransport(handler), timeout=kw.get("timeout"))):
            body = remote_transcribe(data=b"x", suffix=".wav")
        self.assertEqual((seen, body["text"]), (["whisper", "nl.example"], "из запасного"))

    def test_single_local_model_per_container(self):
        import fcntl, os
        from unittest import mock
        from . import transcribe
        with mock.patch.dict(os.environ, {"WHISPER_LOCK": self.lock}), mock.patch.object(transcribe, "_owner_fd", None):
            self.assertTrue(transcribe._claim_local())
            self.assertTrue(transcribe._claim_local())  # свой процесс — снова да
            other = os.open(self.lock, os.O_RDWR)  # «другой воркер»
            try:
                with self.assertRaises(OSError):
                    fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
            finally:
                os.close(other)
                os.close(transcribe._owner_fd)


class BackupDbTests(TestCase):
    """manage.py backup_db: дамп со stdin → закрытое хранилище, старше 7 дней — удаляются."""

    def _run(self, data, objs=()):
        import datetime as dt, io as _io, sys
        from unittest import mock
        from django.core.management import call_command
        cl = mock.MagicMock()
        cl.get_paginator.return_value.paginate.return_value = [{"Contents": list(objs)}]
        stdin = mock.MagicMock(); stdin.buffer = _io.BytesIO(data)
        out = _io.StringIO()
        with mock.patch("chat.management.commands.backup_db.s3_enabled", return_value=True), \
             mock.patch("chat.management.commands.backup_db._cfg", return_value={"bucket": "b"}), \
             mock.patch("chat.management.commands.backup_db._client", return_value=cl), \
             mock.patch.object(sys, "stdin", stdin):
            call_command("backup_db", "--min-bytes", "10", stdout=out)
        return cl, out.getvalue()

    def test_rejects_not_a_dump_and_tiny(self):
        from django.core.management.base import CommandError
        with self.assertRaises(CommandError):
            self._run(b"<html>oops</html>" * 10)
        with self.assertRaises(CommandError):
            self._run(b"PGDMP1")  # меньше --min-bytes

    def test_uploads_and_prunes_old(self):
        import datetime as dt
        now = dt.datetime.now(dt.timezone.utc)
        objs = [{"Key": "backups/db/old.dump", "LastModified": now - dt.timedelta(days=8), "Size": 1},
                {"Key": "backups/db/fresh.dump", "LastModified": now - dt.timedelta(days=1), "Size": 1}]
        cl, out = self._run(b"PGDMP" + b"x" * 100, objs)
        key = cl.upload_fileobj.call_args.args[2]
        self.assertTrue(key.startswith("backups/db/") and key.endswith(".dump"), key)
        self.assertEqual(cl.upload_fileobj.call_args.args[1], "b")
        deleted = cl.delete_objects.call_args.kwargs["Delete"]["Objects"]
        self.assertEqual(deleted, [{"Key": "backups/db/old.dump"}])  # свежая и новая — остаются


class HiddenForMeSyncTests(TestCase):
    """«Удалить у себя» доезжает до моих других устройств: sync отдаёт id спрятанного
    в deleted, у собеседника сообщение остаётся (баг-репорты 4c10b648, b2c04526)."""

    def setUp(self):
        self.me = make_user("hide_me")
        self.peer = make_user("hide_peer")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.msg = Message.objects.create(chat=self.chat, sender=self.peer, content="спрячь меня")

    def test_hidden_reported_as_deleted_in_sync(self):
        from urllib.parse import quote
        from django.utils import timezone
        since = quote(timezone.now().isoformat())  # «+00:00» в URL иначе стал бы пробелом
        r = client_for(self.me).post(f"/api/messages/{self.msg.id}/remove/", {"scope": "me"}, format="json")
        self.assertEqual(r.status_code, 200)
        r = client_for(self.me).get(f"/api/messages/sync/?chat={self.chat.id}&since={since}")
        self.assertEqual(r.status_code, 200)
        self.assertIn(str(self.msg.id), r.data["deleted"])
        self.assertEqual(r.data["messages"], [])
        # Собеседнику — не удалено.
        r = client_for(self.peer).get(f"/api/messages/sync/?chat={self.chat.id}&since={since}")
        self.assertNotIn(str(self.msg.id), r.data["deleted"])
        self.assertEqual([m["id"] for m in r.data["messages"]], [str(self.msg.id)])
        # И первая страница без since его мне не отдаёт.
        r = client_for(self.me).get(f"/api/messages/sync/?chat={self.chat.id}")
        self.assertNotIn(str(self.msg.id), [m["id"] for m in r.data["messages"]])


class ViewingPerDeviceTests(TestCase):
    """Открытый чат помечается на устройство, а не на весь профиль: сидишь в
    группе на компьютере — телефону пуш о ней всё равно приходит (баг-репорт 2238307d)."""

    def setUp(self):
        from chat import presence
        presence._viewing.clear()
        self.a = make_user("view_a")
        self.b = make_user("view_b")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.a, self.b):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        from .models import PushToken
        PushToken.objects.create(user=self.b, token="tok-desktop", platform="android", device_id="desk")
        PushToken.objects.create(user=self.b, token="tok-phone", platform="ios", device_id="phone")

    def test_presence_per_device(self):
        from chat.presence import set_viewing, viewing_devices, viewers, is_viewing, clear
        set_viewing(self.b.id, self.chat.id, 15, "desk")
        self.assertEqual(viewing_devices(self.chat.id), {str(self.b.id): {"desk"}})
        self.assertTrue(is_viewing(self.b.id, self.chat.id))
        self.assertEqual(viewers(self.chat.id), {str(self.b.id)})
        clear(self.b.id, "desk")
        self.assertEqual(viewing_devices(self.chat.id), {})
        # Старый клиент без устройства — отметка на весь профиль; снятие без устройства убирает всё.
        set_viewing(self.b.id, self.chat.id, 15)
        set_viewing(self.b.id, self.chat.id, 15, "phone")
        self.assertEqual(viewing_devices(self.chat.id), {str(self.b.id): {"", "phone"}})
        clear(self.b.id)
        self.assertEqual(viewing_devices(self.chat.id), {})

    def test_push_skips_only_viewing_device(self):
        from unittest import mock
        from chat.presence import set_viewing
        set_viewing(self.b.id, self.chat.id, 15, "desk")
        with mock.patch("chat.fcm.notify_profiles") as push:
            r = client_for(self.a).post("/api/messages/", {"chat": str(self.chat.id), "content": "привет"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(push.called)
        args, kwargs = push.call_args
        self.assertEqual(set(args[0].values_list("username", flat=True)), {"view_b"})
        self.assertEqual(kwargs["skip_devices"], {(str(self.b.id), "desk")})

    def test_notify_profiles_filters_device_tokens(self):
        from unittest import mock
        from chat import fcm
        # Фоновый поток (bgthread.spawn) выполняем на месте.
        with mock.patch("chat.fcm._deliver") as deliver, mock.patch("chat.bgthread.threading.Thread") as thread:
            thread.side_effect = lambda target, **kw: mock.Mock(start=target)
            fcm.notify_profiles(Profile.objects.filter(pk=self.b.pk), "t", "b", skip_devices={(str(self.b.id), "desk")})
        tokens = [t for call in deliver.call_args_list for t in call.args[0]]
        self.assertEqual(tokens, ["tok-phone"])


class VibeAdjustTests(TestCase):
    """Админ начисляет и снимает вайб с причиной; шаблоны причин; всё в истории (kind=admin)."""

    def setUp(self):
        self.admin = make_user("vibe_admin", role="admin")
        self.user = make_user("vibe_user")
        self.other = make_user("vibe_other")

    def test_templates_crud_admin_only(self):
        c = client_for(self.admin)
        self.assertEqual(client_for(self.other).get("/api/vibe-reasons/").status_code, 403)
        r = c.post("/api/vibe-reasons/", {"name": "За приведённого тестировщика", "points": 100}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        rid = r.data["item"]["id"]
        r = c.post("/api/vibe-reasons/", {"id": rid, "name": "За тестировщика", "points": 120}, format="json")
        self.assertEqual((r.status_code, r.data["item"]["points"]), (200, 120))
        self.assertEqual(c.post("/api/vibe-reasons/", {"name": "ноль", "points": 0}, format="json").status_code, 400)
        r = c.delete("/api/vibe-reasons/", {"id": rid}, format="json")
        self.assertEqual((r.status_code, r.data["items"]), (200, []))

    def test_adjust_and_history(self):
        from unittest import mock
        c = client_for(self.admin)
        tpl = c.post("/api/vibe-reasons/", {"name": "За приведённого тестировщика", "points": 100}, format="json").data["item"]
        self.assertEqual(client_for(self.other).post(f"/api/vibe/{self.user.id}/adjust/", {"points": 5, "reason": "x"}, format="json").status_code, 403)
        with mock.patch("chat.fcm.notify_profiles") as push:
            r = c.post(f"/api/vibe/{self.user.id}/adjust/", {"template_id": tpl["id"]}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["vibe"], 100)
        self.assertTrue(push.called)
        # Своя причина и минус; ниже нуля не уходим.
        with mock.patch("chat.fcm.notify_profiles"):
            r = c.post(f"/api/vibe/{self.user.id}/adjust/", {"points": -130, "reason": "Спам в стене"}, format="json")
        self.assertEqual((r.status_code, r.data["vibe"]), (200, 0))
        self.user.refresh_from_db()
        self.assertEqual(self.user.vibe, 0)
        self.assertEqual(c.post(f"/api/vibe/{self.user.id}/adjust/", {"points": 5}, format="json").status_code, 400)
        h = client_for(self.user).get("/api/vibe/history/").data
        admin_rows = [i for i in h["items"] if i["kind"] == "admin"]
        self.assertEqual([(i["points"], i["reason"]) for i in admin_rows], [(-130, "Спам в стене"), (100, "За приведённого тестировщика")])
        # В карточке у админа — can_adjust, у обычного — нет.
        self.assertTrue(c.get(f"/api/vibe/{self.user.id}/").data["can_adjust"])
        self.assertFalse(client_for(self.other).get(f"/api/vibe/{self.user.id}/").data["can_adjust"])


class MessageSearchTests(TestCase):
    """Поиск по сообщениям: только мои чаты, текст и расшифровки, без удалённых и секретных."""

    def setUp(self):
        self.me = make_user("srch_me")
        self.peer = make_user("srch_peer")
        self.stranger = make_user("srch_stranger")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.other = Chat.objects.create(kind="direct")
        for p in (self.peer, self.stranger):
            ChatParticipant.objects.create(chat=self.other, user=p)
        # Строчными: у SQLite в тестах LIKE без учёта регистра только для латиницы (в бою Postgres).
        Message.objects.create(chat=self.chat, sender=self.peer, content="созвон завтра в 10 — договорились?")
        Message.objects.create(chat=self.chat, sender=self.me, content="удалённый созвон", deleted_for_all=True)
        Message.objects.create(chat=self.chat, sender=self.peer, voice_url="/media/v.ogg", voice_transcript="про созвон голосом", transcript_status="done")
        Message.objects.create(chat=self.other, sender=self.stranger, content="чужой созвон")

    def test_search(self):
        r = client_for(self.me).get("/api/messages/search/?q=созвон")
        self.assertEqual(r.status_code, 200)
        texts = [(i["text"], i["transcript"], i["chat"]["title"]) for i in r.data["items"]]
        self.assertEqual(texts, [("про созвон голосом", True, "srch_peer"), ("созвон завтра в 10 — договорились?", False, "srch_peer")])
        self.assertFalse(r.data["has_more"])
        # Короткий запрос — пусто; в чужом чате — ничего; фильтр по чату.
        self.assertEqual(client_for(self.me).get("/api/messages/search/?q=с").data["items"], [])
        self.assertEqual(client_for(self.me).get(f"/api/messages/search/?q=созвон&chat={self.other.id}").status_code, 404)
        r = client_for(self.me).get(f"/api/messages/search/?q=завтра&chat={self.chat.id}")
        self.assertEqual(len(r.data["items"]), 1)

    def test_across_chats_only_mine_and_subscribed(self):
        # Общий поиск: мои чаты, каналы с подпиской, Стена по её правилам.
        from .wall import wall_chat
        ch = Chat.objects.create(kind="channel", is_public=True, name="чужой")
        ChatParticipant.objects.create(chat=ch, user=self.stranger, role="owner")
        Message.objects.create(chat=ch, sender=self.stranger, content="созвон в чужом канале")
        wall = wall_chat()
        Message.objects.create(chat=wall, sender=self.stranger, content="созвон на стене 4+", wall_safe=True)
        Message.objects.create(chat=wall, sender=self.stranger, content="созвон на стене 18+", wall_safe=False)
        Message.objects.create(chat=wall, sender=self.stranger, content="созвон скрытый", wall_safe=True, wall_hidden=True)
        texts = lambda r: sorted(i["text"] for i in r.data["items"])
        mine = ["про созвон голосом", "созвон завтра в 10 — договорились?"]
        Profile.objects.filter(id=self.me.id).update(wall_enabled=False, allow_adult=False)
        self.assertEqual(texts(client_for(self.me).get("/api/messages/search/?q=созвон")), mine)
        Profile.objects.filter(id=self.me.id).update(wall_enabled=True)
        self.assertEqual(texts(client_for(self.me).get("/api/messages/search/?q=созвон")), sorted(mine + ["созвон на стене 4+"]))
        ChatParticipant.objects.create(chat=ch, user=self.me, role="subscriber")
        self.assertIn("созвон в чужом канале", texts(client_for(self.me).get("/api/messages/search/?q=созвон")))

    def test_inside_public_channel_and_wall_by_its_rules(self):
        from .wall import wall_chat
        ch = Chat.objects.create(kind="channel", is_public=True, name="чужой")
        ChatParticipant.objects.create(chat=ch, user=self.stranger, role="owner")
        Message.objects.create(chat=ch, sender=self.stranger, content="созвон в чужом канале")
        wall = wall_chat()
        Message.objects.create(chat=wall, sender=self.stranger, content="созвон на стене 4+", wall_safe=True)
        Message.objects.create(chat=wall, sender=self.stranger, content="созвон на стене 18+", wall_safe=False)
        Message.objects.create(chat=wall, sender=self.stranger, content="созвон скрытый", wall_safe=True, wall_hidden=True)
        Profile.objects.filter(id=self.me.id).update(allow_adult=False)
        texts = lambda r: sorted(i["text"] for i in r.data["items"])
        r = client_for(self.me).get(f"/api/messages/search/?q=созвон&chat={ch.id}")
        self.assertEqual(texts(r), ["созвон в чужом канале"])
        r = client_for(self.me).get(f"/api/messages/search/?q=созвон&chat={wall.id}")
        self.assertEqual(texts(r), ["созвон на стене 4+"])

    def test_snippet_is_clipped_around_match(self):
        Message.objects.create(chat=self.chat, sender=self.peer, content="а" * 200 + " иголка " + "б" * 200)
        r = client_for(self.me).get("/api/messages/search/?q=иголка")
        hit = r.data["items"][0]["text"]
        self.assertIn("иголка", hit)
        self.assertTrue(hit.startswith("…") and hit.endswith("…"))
        self.assertLess(len(hit), 160)


class StationShareTests(TestCase):
    """Эфир по ссылке: чужой (не собеседник) открывает его по id и слушает; после
    остановки — 404 «закончился»; слушателю по ссылке треки эфира доступны."""

    def setUp(self):
        from .models import Playlist, PlaylistTrack, Station
        self.host = make_user("air_host")
        self.guest = make_user("air_guest")
        pl = Playlist.objects.create(owner=self.host, name="Эфирный")
        self.track = PlaylistTrack.objects.create(playlist=pl, file_url="s3://music/a.mp3", title="A", position=0)
        self.st = Station.objects.create(owner=self.host, playlist=pl, anchor_track=self.track)

    def test_guest_by_link(self):
        from chat.radio import track_on_air_for
        c = client_for(self.guest)
        self.assertEqual(c.get("/api/radio/").data.get("stations"), [])  # в списке чужого эфира нет
        r = c.get(f"/api/radio/{self.st.id}/")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["station"]["id"], str(self.st.id))
        self.assertFalse(track_on_air_for(self.guest, file_url="s3://music/a.mp3"))
        self.assertEqual(c.post(f"/api/radio/{self.st.id}/listen/").status_code, 200)
        self.assertTrue(track_on_air_for(self.guest, file_url="s3://music/a.mp3"))
        # Управлять — нет.
        self.assertEqual(c.post(f"/api/radio/{self.st.id}/control/", {"action": "skip"}, format="json").status_code, 404)
        self.assertEqual(client_for(self.host).delete(f"/api/radio/{self.st.id}/").status_code, 204)
        r = c.get(f"/api/radio/{self.st.id}/")
        self.assertEqual((r.status_code, r.data["error"]), (404, "Эфир закончился"))


class SyncAfterTests(TestCase):
    """sync?after=<момент>: страница новее — листаем вниз от окна вокруг найденного."""

    def test_after_pages_forward(self):
        from urllib.parse import quote
        me = make_user("after_me")
        ch = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=ch, user=me)
        msgs = [Message.objects.create(chat=ch, sender=me, content=f"m{i}") for i in range(7)]
        r = client_for(me).get(f"/api/messages/sync/?chat={ch.id}&after={quote(msgs[1].created_at.isoformat())}&limit=3")
        self.assertEqual(r.status_code, 200)
        self.assertEqual([m["content"] for m in r.data["messages"]], ["m2", "m3", "m4"])
        self.assertTrue(r.data["has_newer"])
        r = client_for(me).get(f"/api/messages/sync/?chat={ch.id}&after={quote(msgs[4].created_at.isoformat())}&limit=3")
        self.assertEqual([m["content"] for m in r.data["messages"]], ["m5", "m6"])
        self.assertFalse(r.data["has_newer"])


class SoloActionTests(TestCase):
    """Действие «про себя» (solo): без адресата, в группе кому — не спрашиваем,
    отправителю «Вы запомнили это», остальным «Вася запомнил это»."""

    def setUp(self):
        from .models import ChatAction
        self.me = make_user("solo_me")
        self.b = make_user("solo_b")
        self.c = make_user("solo_c")
        self.group = Chat.objects.create(kind="group", is_group=True, name="Группа")
        for p in (self.me, self.b, self.c):
            ChatParticipant.objects.create(chat=self.group, user=p)
        self.act = ChatAction.objects.create(slug="zz-remember", name="Запомнить", verb="запомнил это", emoji="🧠", solo=True)
        self.wink = ChatAction.objects.create(slug="zz-wink", name="Подмигнуть", verb="подмигивает", emoji="😉")

    def test_premium_edits_legacy_payload(self):
        from unittest.mock import patch
        from django.core.management import call_command
        from .management.commands.seed_edits import EDITS
        call_command("seed_edits")
        call_command("seed_edits")
        c = client_for(self.me)
        for url in ["/api/actions/", "/api/actions/?mog_test=1"]:
            self.assertFalse(any(a["slug"].startswith("edit-") for a in c.get(url).data["actions"]))
        edits = [a for a in c.get("/api/actions/?edits_test=1").data["actions"] if a["slug"].startswith("edit-")]
        self.assertEqual(len(edits), len(EDITS))
        data = {"chat": str(self.group.id), "content": "", "target_id": str(self.b.id), "action_id": edits[0]["id"]}
        self.assertEqual(c.post("/api/messages/", data, format="json").status_code, 400)
        data["edits_test"] = True
        self.assertEqual(c.post("/api/messages/", data, format="json").status_code, 403)
        self.me.role = "premium"
        self.me.save(update_fields=["role"])
        c = client_for(self.me)
        with patch("chat.fcm.notify_profiles"):
            for a in edits:
                data["action_id"] = a["id"]
                r = c.post("/api/messages/", data, format="json")
                self.assertEqual(r.status_code, 201, r.data)
                payload = r.data["action"]
                self.assertEqual(payload["fx"], "pop")
                self.assertEqual(payload["slug"], a["slug"])
                self.assertEqual(str(r.data["action_target"]["id"]), str(self.b.id))
                for lang in ("ru", "en", "ko"):
                    for view in ("self", "you"):
                        template = payload[f"phrase_{lang}_{view}"]
                        self.assertIn("{who}", template)
                        self.assertIn("{whom}", template)
        self.b.refresh_from_db()
        self.assertEqual(self.b.vibe, 0)

    def test_mog_only_in_test_catalog_and_premium_send(self):
        from unittest.mock import patch
        from .models import ChatAction
        from django.core.management import call_command
        call_command("seed_mog")
        call_command("seed_mog")
        mog = ChatAction.objects.get(slug="mog")
        for lang in ("ru", "en", "ko"):
            for view in ("self", "you", "third"):
                text = mog.phrase(lang, "alice", "bob", view)
                self.assertIn("alice", text)
                self.assertIn("bob", text)
                self.assertNotIn("{", text)
        c = client_for(self.me)
        def catalog(url):
            return [a["slug"] for a in c.get(url).data["actions"]]
        self.assertNotIn("mog", catalog("/api/actions/"))
        self.assertIn("mog", catalog("/api/actions/?mog_test=1"))
        data = {"chat": str(self.group.id), "content": "", "action_id": mog.id, "target_id": str(self.b.id)}
        def send():
            return c.post("/api/messages/", data, format="json")
        self.assertEqual(send().status_code, 400)
        data["mog_test"] = True
        self.assertEqual(send().status_code, 403)
        self.me.role = "premium"
        self.me.save(update_fields=["role"])
        with patch("chat.fcm.notify_profiles"):
            response = client_for(self.me).post("/api/messages/", data, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["action"]["fx"], "pop")
        self.assertEqual(response.data["action"]["slug"], "mog")

    def test_send_without_target(self):
        from unittest import mock
        with mock.patch("chat.fcm.notify_profiles") as push:
            r = client_for(self.me).post("/api/messages/", {"chat": str(self.group.id), "content": "", "action_id": self.act.id}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["content"], "🧠 запомнил это")
        self.assertIsNone(r.data.get("action_target"))
        self.assertTrue(r.data["action"]["solo"])
        self.assertTrue(push.called)
        # Обычное действие в группе без адресата — как раньше, ошибка.
        r = client_for(self.me).post("/api/messages/", {"chat": str(self.group.id), "content": "", "action_id": self.wink.id}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_phrases(self):
        self.assertEqual(self.act.phrase("ru", "Вася", "", view="self"), "Вы запомнили это")
        self.assertEqual(self.act.phrase("ru", "Вася", "", view="third"), "Вася запомнил это")
        self.assertEqual(self.act.phrase("ru", "Вася", "", view="you"), "Вася запомнил это")
        from chat.views import _fill_action_translations
        from unittest import mock
        with mock.patch("chat.translate.translate_text", side_effect=lambda t, to, src="": t.replace("Вы", "You").replace("запомнил", "remembered")):
            _fill_action_translations(self.act)
        self.assertEqual(self.act.phrase_ru_self, "Вы запомнили это")
        self.assertEqual(self.act.phrase_ru_you, "")
        self.assertIn("{who}", self.act.phrase_en)
        self.assertNotIn("{whom}", self.act.phrase_en)


class ChatListQueryCountTests(TestCase):
    """Список чатов: число запросов к базе не растёт с числом чатов и участников
    (последние сообщения и «прочитано» — пачкой, видимость сохранёнок — из
    объекта участника)."""

    def _chats(self, me, n, tag):
        pack = SoundPack.objects.create(name="Пак")
        # bulk_create: обычный save конвертирует звук в caf через ffmpeg.
        snd = NotificationSound.objects.bulk_create([NotificationSound(slug=f"qc_{tag}", name="Динь", pack=pack, file="sounds/q.mp3")])[0]
        for i in range(n):
            # Свой звук у половины людей и у части чатов: раньше — запрос на каждого.
            other = make_user(f"{tag}_o{i}", saved_visibility="none" if i % 2 else "all",
                              notify_sound=snd if i % 2 else None)
            chat = Chat.objects.create(kind="direct", notify_sound=snd if i % 3 == 0 else None)
            for p in (me, other):
                ChatParticipant.objects.create(chat=chat, user=p, role="member")
            Message.objects.create(chat=chat, sender=other, content=f"привет {i}")
            Message.objects.create(chat=chat, sender=me, content=f"ответ {i}")

    def test_constant_queries(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        me = make_user("qc_me")
        self._chats(me, 2, "a")
        c = client_for(me)
        c.get("/api/chats/")  # прогрев: профиль пользователя кэшируется на объекте запроса
        with CaptureQueriesContext(connection) as small:
            r1 = c.get("/api/chats/")
        self._chats(me, 12, "b")
        with CaptureQueriesContext(connection) as big:
            r2 = c.get("/api/chats/")
        self.assertEqual((r1.status_code, r2.status_code, len(r2.data)), (200, 200, 14))
        import re
        extra = [re.sub(r"\s+", " ", q["sql"])[:120] for q in big.captured_queries[len(small.captured_queries):]]
        self.assertEqual(len(small.captured_queries), len(big.captured_queries), extra)
        # Превью и видимость сохранёнок на месте.
        by_text = {ch["last_message"]["text"]: ch for ch in r2.data}
        self.assertIn("ответ 3", by_text)
        self.assertEqual(by_text["ответ 3"]["last_message"]["sender_id"], str(me.id))
        self.assertFalse(by_text["ответ 3"]["last_message"]["read"])
        vis = {p["username"]: p["saved_visible"] for ch in r2.data for p in ch["participants"] if p["id"] != str(me.id)}
        self.assertEqual((vis["b_o0"], vis["b_o1"]), (True, False))
        snd = {p["username"]: (p["notify_sound"] or {}).get("slug") for ch in r2.data for p in ch["participants"] if p["id"] != str(me.id)}
        self.assertEqual((snd["b_o0"], snd["b_o1"]), (None, "qc_b"))
        self.assertEqual({(c["notify_sound"] or {}).get("pack_name") for c in r2.data if c["notify_sound"]}, {"Пак"})

    def test_last_message_read_and_detail(self):
        me, other = make_user("qc2_me"), make_user("qc2_other")
        chat = Chat.objects.create(kind="direct")
        for p in (me, other):
            ChatParticipant.objects.create(chat=chat, user=p, role="member")
        m = Message.objects.create(chat=chat, sender=me, content="прочитай")
        MessageReadStatus.objects.create(message=m, user=other)
        c = client_for(me)
        lst = c.get("/api/chats/").data[0]["last_message"]
        self.assertEqual((lst["text"], lst["read"]), ("прочитай", True))
        one = c.get(f"/api/chats/{chat.id}/").data["last_message"]
        self.assertEqual((one["text"], one["read"], one["sender_id"]), ("прочитай", True, str(me.id)))


class RedisPresenceTests(TestCase):
    """Присутствие в Redis (chat/presence_redis.py) через публичные функции
    chat/presence.py — на подделке Redis (fakeredis)."""

    def setUp(self):
        try:
            import fakeredis
        except ImportError:
            self.skipTest("нет fakeredis")
        from . import presence
        self.presence = presence
        self.r = fakeredis.FakeRedis(decode_responses=True)
        presence.configure(self.r)
        self.me = make_user("rp_me")
        self.friend = make_user("rp_friend")

    def tearDown(self):
        self.presence.configure(None)

    def test_viewing_per_device(self):
        p = self.presence
        a, b = "11111111-aaaa", "22222222-bbbb"
        p.set_viewing(self.me.id, a, 15, "d1")
        p.set_viewing(self.me.id, a, 15, "d2")
        self.assertEqual(p.viewing_devices(a), {str(self.me.id): {"d1", "d2"}})
        self.assertTrue(p.is_viewing(self.me.id, a))
        # Устройство переключилось на другой чат — с прошлого отметка снята.
        p.set_viewing(self.me.id, b, 15, "d1")
        self.assertEqual((p.viewers(a), p.viewers(b)), ({str(self.me.id)}, {str(self.me.id)}))
        self.assertEqual(p.viewing_devices(a), {str(self.me.id): {"d2"}})
        p.clear(self.me.id, "d2")
        self.assertEqual(p.viewers(a), set())
        # Без устройства — снимаются все отметки профиля.
        p.set_viewing(self.me.id, a, 15, "d2")
        p.clear(self.me.id)
        self.assertEqual((p.viewers(a), p.viewers(b)), (set(), set()))

    def test_viewing_expires(self):
        from unittest import mock
        p = self.presence
        p.set_viewing(self.me.id, "chat-x", 15, "d1")
        with mock.patch("chat.presence_redis.time.time", return_value=time.time() + 20):
            self.assertEqual(p.viewers("chat-x"), set())

    def test_connections_online_active(self):
        from unittest import mock
        p = self.presence
        p.add_connection(self.me.id)
        self.assertTrue(p.conn_open("ch1", self.me.id))  # стал «в сети»
        self.assertTrue(p.is_active(self.me.id))
        self.assertTrue(p.is_online(self.me.id))
        self.assertFalse(p.conn_open("ch2", self.me.id))  # второе устройство статус не меняет
        self.assertTrue(p.conn_active("ch1", self.me.id, False) is False)
        self.assertTrue(p.conn_active("ch2", self.me.id, False))  # оба свернули — «не в сети»
        self.assertFalse(p.is_active(self.me.id))
        self.assertTrue(p.is_online(self.me.id))  # сокеты ещё открыты
        self.assertTrue(p.conn_ping("ch1", self.me.id) is False)
        self.assertTrue(p.conn_active("ch1", self.me.id, True))
        rows = p.conn_snapshot()
        self.assertEqual(sorted((ch, prof, act) for ch, prof, act, _, _ in rows),
                         [("ch1", str(self.me.id), True), ("ch2", str(self.me.id), False)])
        # Пинга нет дольше STALE — соединение считаем мёртвым.
        with mock.patch("chat.presence_redis.time.time", return_value=time.time() + p.STALE + 1):
            self.assertFalse(p.is_active(self.me.id))
            self.assertFalse(p.is_online(self.me.id))
            self.assertEqual(p.conn_snapshot(), [])
        self.assertTrue(p.conn_close("ch1", self.me.id))
        p.conn_close("ch2", self.me.id)
        p.drop_connection(self.me.id)
        self.assertFalse(p.is_online(self.me.id))

    def test_metrics_counts_from_redis(self):
        from . import metrics
        bot = make_user("rp_bot", is_bot=True)
        self.presence.conn_open("c1", self.me.id)
        self.presence.conn_open("c2", self.me.id)
        self.presence.conn_active("c3", self.friend.id, False)
        self.presence.conn_open("c4", bot.id)
        self.assertEqual(metrics.presence_counts(), (1, 2, 3))
        users = {u["username"]: u for u in metrics.online_users()}
        self.assertEqual(set(users), {"rp_me", "rp_friend"})
        self.assertEqual((users["rp_me"]["devices"], users["rp_me"]["active"], users["rp_friend"]["active"]), (2, True, False))

    def test_active_set_and_chat_list_online(self):
        p = self.presence
        p.conn_open("c1", self.me.id)
        p.conn_active("c2", self.friend.id, False)
        self.assertEqual(p.active_set([self.me.id, self.friend.id, "nobody"]), {str(self.me.id)})
        chat = Chat.objects.create(kind="direct")
        for x in (self.me, self.friend):
            ChatParticipant.objects.create(chat=chat, user=x, role="member")
        rows = client_for(self.friend).get("/api/chats/").data
        online = {x["username"]: x["is_online"] for x in rows[0]["participants"]}
        self.assertEqual(online, {"rp_me": True, "rp_friend": False})

    def test_last_seen_written_once_a_minute(self):
        before = Profile.objects.get(id=self.me.id).last_seen
        self.presence.touch_last_seen(self.me.id)
        first = Profile.objects.get(id=self.me.id).last_seen
        self.assertNotEqual(first, before)
        Profile.objects.filter(id=self.me.id).update(last_seen=before)
        self.presence.touch_last_seen(self.me.id)
        self.assertEqual(Profile.objects.get(id=self.me.id).last_seen, before)

    def test_rov_and_pushed(self):
        p = self.presence
        self.assertTrue(p.rov_push_allowed(self.me.id, self.friend.id))
        self.assertFalse(p.rov_push_allowed(self.me.id, self.friend.id))
        self.assertTrue(p.rov_push_allowed(self.friend.id, self.me.id))
        chat = "chat-p"
        p.note_pushed([self.me.id, self.friend.id], chat)
        self.assertTrue(p.was_pushed(self.me.id, chat))
        self.assertEqual(set(p.pushed_for(chat)), {str(self.me.id), str(self.friend.id)})
        self.assertTrue(p.take_pushed(self.me.id, chat))
        self.assertFalse(p.take_pushed(self.me.id, chat))
        self.assertEqual(p.pushed_for(chat), [str(self.friend.id)])
        self.assertFalse(p.was_pushed(self.me.id, "other"))

    def test_redis_down_degrades_safely(self):
        class Broken:
            def __getattr__(self, name):
                raise ConnectionError("redis down")
        p = self.presence
        p.configure(Broken())
        p.set_viewing(self.me.id, "c", 15, "d")
        self.assertEqual(p.viewers("c"), set())
        self.assertFalse(p.is_active(self.me.id))
        self.assertFalse(p.conn_open("ch", self.me.id))
        self.assertTrue(p.rov_push_allowed(self.me.id, self.friend.id))
        self.assertEqual(p.conn_snapshot(), [])
        self.assertFalse(p.take_pushed(self.me.id, "c"))



class RedisPresenceSocketTests(TransactionTestCase):
    """Сокет с присутствием в Redis: подключение → «в сети», viewing → «смотрит
    чат», отключение — снято. TransactionTestCase: консьюмер ходит в базу из
    другого потока."""

    def setUp(self):
        try:
            import fakeredis
        except ImportError:
            self.skipTest("нет fakeredis")
        from . import presence
        self.presence = presence
        presence.configure(fakeredis.FakeRedis(decode_responses=True))
        self.me = make_user("rps_me")

    def tearDown(self):
        self.presence.configure(None)

    def test_socket_marks_presence_through_redis(self):
        import asyncio
        from channels.testing import WebsocketCommunicator
        from rest_framework_simplejwt.tokens import AccessToken
        from sux_chat.asgi import application
        token = str(AccessToken.for_user(self.me.user))

        async def run():
            comm = WebsocketCommunicator(application, f"/ws/user/{self.me.id}/?token={token}")
            ok, _ = await comm.connect()
            self.assertTrue(ok)
            await comm.send_json_to({"type": "viewing", "chat": "chat-ws", "ttl": 15, "device": "dev1"})
            await comm.send_json_to({"type": "ping"})
            self.assertEqual((await comm.receive_json_from())["type"], "pong")
            self.assertTrue(self.presence.is_active(self.me.id))
            self.assertEqual(self.presence.viewing_devices("chat-ws"), {str(self.me.id): {"dev1"}})
            await comm.disconnect()
            self.assertFalse(self.presence.is_online(self.me.id))
            self.assertEqual(self.presence.viewers("chat-ws"), set())
        asyncio.run(run())


class BgThreadTests(TestCase):
    """Фоновые потоки через bgthread.spawn: цель выполняется, соединения
    потока с базой закрываются, ошибка цели не роняет поток молча."""

    def test_spawn_runs_and_closes_connections(self):
        import threading
        from unittest import mock
        from chat.bgthread import spawn
        done = threading.Event()
        seen = {}

        def work(a, b=None):
            seen["args"] = (a, b)
            done.set()
        with mock.patch("django.db.connections.close_all") as close_all:
            t = spawn(work, 1, b=2)
            t.join(5)
        self.assertTrue(done.is_set())
        self.assertEqual(seen["args"], (1, 2))
        close_all.assert_called_once()

    def test_spawn_swallows_and_logs_exception(self):
        from unittest import mock
        from chat.bgthread import spawn

        def boom():
            raise RuntimeError("x")
        with mock.patch("django.db.connections.close_all") as close_all, self.assertLogs("chat.bgthread", level="ERROR"):
            spawn(boom).join(5)
        close_all.assert_called_once()


class PurgeOldReportsTests(TestCase):
    """Срок из политики конфиденциальности: жалобы, баг-репорты и сообщения
    системных чатов старше 12 месяцев удаляются вместе с файлами репорта,
    свежие и обычная переписка остаются."""

    def test_purge_removes_only_old_reports(self):
        import os
        import tempfile as tf
        from django.conf import settings
        from .models import BugReport, Report
        from .moderation import system_chat, system_bot, purge_old_reports, BUGS_CHAT_NAME

        me = make_user("zz_purge_a")
        other = make_user("zz_purge_b")
        old = timezone.now() - timedelta(days=400)
        with tf.TemporaryDirectory() as media, override_settings(MEDIA_ROOT=media):
            old_bug = BugReport.objects.create(reporter=me, description="old", created_at=old)
            new_bug = BugReport.objects.create(reporter=me, description="new")
            for b in (old_bug, new_bug):
                os.makedirs(os.path.join(settings.MEDIA_ROOT, "bugreports", str(b.id)))
            Report.objects.create(reporter=me, target_type="user", target_id=str(other.id), reason="spam", created_at=old)
            fresh = Report.objects.create(reporter=me, target_type="user", target_id=str(other.id), reason="spam")
            sys_chat = system_chat(BUGS_CHAT_NAME)
            Message.objects.create(chat=sys_chat, sender=system_bot(), content="old", created_at=old)
            keep_sys = Message.objects.create(chat=sys_chat, sender=system_bot(), content="new")
            dm = Chat.objects.create()
            keep_dm = Message.objects.create(chat=dm, sender=me, content="личное", created_at=old)

            self.assertEqual(purge_old_reports(), (1, 1, 1))

            self.assertEqual(list(BugReport.objects.values_list("id", flat=True)), [new_bug.id])
            self.assertFalse(os.path.exists(os.path.join(settings.MEDIA_ROOT, "bugreports", str(old_bug.id))))
            self.assertTrue(os.path.exists(os.path.join(settings.MEDIA_ROOT, "bugreports", str(new_bug.id))))
            self.assertEqual(list(Report.objects.values_list("id", flat=True)), [fresh.id])
            self.assertTrue(Message.objects.filter(id=keep_sys.id).exists())
            self.assertTrue(Message.objects.filter(id=keep_dm.id).exists())



class LinkImageYoutubeTests(TestCase):
    """Картинки YouTube — через LINK_PROXY, страницы видео не открываются."""

    def test_proxy_only_for_youtube_hosts(self):
        from unittest import mock
        from .linkimage import _proxies
        with mock.patch.dict("os.environ", {"LINK_PROXY": "http://ytproxy:8888"}):
            self.assertEqual(_proxies("https://i.ytimg.com/vi/x/hqdefault.jpg"), {"http": "http://ytproxy:8888", "https": "http://ytproxy:8888"})
            self.assertIsNone(_proxies("https://i.pinimg.com/originals/a.jpg"))
        with mock.patch.dict("os.environ", {}, clear=True):
            self.assertIsNone(_proxies("https://i.ytimg.com/vi/x/hqdefault.jpg"))

    def test_video_page_is_skipped_without_request(self):
        from unittest import mock
        from .linkimage import fetch_image
        me = make_user("zz_link_a")
        chat = Chat.objects.create()
        msg = Message.objects.create(chat=chat, sender=me, content="https://www.youtube.com/watch?v=abc")
        with mock.patch("chat.linkimage._public_host", return_value=True), mock.patch("requests.get") as get:
            fetch_image(str(msg.id), msg.content)
        get.assert_not_called()


class PetTests(TestCase):
    """Питомцы: уход раз в сутки от человека, +1 вайб, шкала убывает, напоминания хозяину."""

    def setUp(self):
        from .models import Pet
        self.owner = make_user("pet_owner")
        self.guest = make_user("pet_guest")
        self.pet = Pet.objects.create(owner=self.owner, name="Мистер Кот", level=50)

    def care(self, who, action="pet"):
        return client_for(who).post(f"/api/pets/{self.pet.id}/care/", {"action": action}, format="json")

    def test_owner_care_once_a_day_with_vibe(self):
        from .pets import OWNER_GAIN, PET_CARE_VIBE
        r = self.care(self.owner, "feed")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["pet"]["level"], round(50 + OWNER_GAIN))
        self.assertEqual(r.data["vibe_gain"], PET_CARE_VIBE)
        self.owner.refresh_from_db()
        self.assertEqual(self.owner.vibe, PET_CARE_VIBE)
        self.assertFalse(r.data["pet"]["can_care"])
        # Второе действие за сутки — нельзя ни кормить, ни гладить.
        again = self.care(self.owner, "pet")
        self.assertEqual(again.status_code, 429)
        self.assertTrue(again.data["next_care_at"])
        self.owner.refresh_from_db()
        self.assertEqual(self.owner.vibe, PET_CARE_VIBE)

    def test_guest_care_smaller_gain_and_own_vibe(self):
        from .pets import GUEST_GAIN
        r = self.care(self.guest, "pet")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["pet"]["level"], round(50 + GUEST_GAIN))
        self.guest.refresh_from_db(); self.owner.refresh_from_db()
        self.assertEqual(self.guest.vibe, 1)
        self.assertEqual(self.owner.vibe, 0)
        self.assertEqual(r.data["pet"]["today"][0]["who"]["username"], "pet_guest")
        # Через сутки — снова можно.
        from .models import PetCare
        PetCare.objects.update(created_at=timezone.now() - timedelta(hours=25))
        self.assertEqual(self.care(self.guest, "feed").status_code, 200)

    def test_level_decays_and_moods(self):
        from .models import Pet
        from .pets import current_level, mood, DAY_DECAY
        now = timezone.now()
        Pet.objects.filter(id=self.pet.id).update(level=100, level_at=now - timedelta(days=2))
        self.pet.refresh_from_db()
        self.assertAlmostEqual(current_level(self.pet, now), 100 - 2 * DAY_DECAY, places=3)
        self.assertEqual(mood(self.pet, now), "bored")  # два дня без ухода: 100 → 50
        Pet.objects.filter(id=self.pet.id).update(level=30, level_at=now, last_fed_at=now - timedelta(days=3), last_petted_at=now - timedelta(hours=5))
        self.pet.refresh_from_db()
        self.assertEqual(mood(self.pet, now), "hungry")
        Pet.objects.filter(id=self.pet.id).update(level=0, level_at=now)
        self.pet.refresh_from_db()
        self.assertEqual(mood(self.pet, now), "sick")

    def test_reminders_once_a_day_and_opt_out(self):
        from unittest import mock
        from .models import Pet
        from .pets import send_reminders
        Pet.objects.filter(id=self.pet.id).update(owner_cared_at=timezone.now() - timedelta(hours=26))
        with mock.patch("chat.fcm.notify_profiles") as push:
            self.assertEqual(send_reminders(), 1)
            self.assertEqual(push.call_args.kwargs["extra"]["kind"], "pet")
            # В тот же день повторно — нет.
            self.assertEqual(send_reminders(), 0)
        self.pet.refresh_from_db()
        self.assertEqual(self.pet.reminders, 1)
        # Хозяин поухаживал — счётчик сброшен, напоминаний нет.
        self.care(self.owner)
        self.pet.refresh_from_db()
        self.assertEqual(self.pet.reminders, 0)
        # Выключил напоминания — не шлём.
        from .models import Profile
        Profile.objects.filter(id=self.owner.id).update(notify_pet=False)
        Pet.objects.filter(id=self.pet.id).update(owner_cared_at=timezone.now() - timedelta(days=3), reminded_at=None)
        with mock.patch("chat.fcm.notify_profiles"):
            self.assertEqual(send_reminders(), 0)

    def test_name(self):
        r = client_for(self.owner).patch("/api/pets/mine/", {"name": "  Барсик  "}, format="json")
        self.assertEqual(r.data["pet"]["name"], "Барсик")
        self.assertEqual(client_for(self.owner).patch("/api/pets/mine/", {"name": "  "}, format="json").status_code, 400)
        self.assertEqual(client_for(self.guest).patch("/api/pets/mine/", {"name": "x"}, format="json").status_code, 404)
        self.assertEqual(client_for(self.guest).get(f"/api/pets/of/{self.owner.id}/").data["pet"]["name"], "Барсик")

    def test_color(self):
        r = client_for(self.owner).patch("/api/pets/mine/", {"color": "ginger"}, format="json")
        self.assertEqual(r.data["pet"]["color"], "ginger")
        self.assertEqual(client_for(self.guest).get(f"/api/pets/of/{self.owner.id}/").data["pet"]["color"], "ginger")
        for bad in ("Рыжий", "a" * 25, "<b>"):
            self.assertEqual(client_for(self.owner).patch("/api/pets/mine/", {"color": bad}, format="json").status_code, 400)
        self.assertEqual(client_for(self.owner).patch("/api/pets/mine/", {"color": ""}, format="json").data["pet"]["color"], "")

    def _chat(self, *who, kind="direct", name=""):
        from .models import Chat, ChatParticipant
        chat = Chat.objects.create(kind=kind, is_group=kind == "group", name=name)
        for p in who:
            ChatParticipant.objects.create(chat=chat, user=p)
        return chat

    def test_call_into_chat_and_home(self):
        dm = self._chat(self.owner, self.guest)
        other = self._chat(self.owner, make_user("pet_third"))
        stranger = make_user("pet_stranger")
        foreign = self._chat(self.guest, stranger)
        channel = self._chat(self.owner, kind="channel", name="Канал")
        mine = lambda: client_for(self.owner).patch  # noqa: E731
        # Дома: ни в одном чате, в списке «где питомцы» пусто.
        self.assertIsNone(client_for(self.owner).get(f"/api/pets/of/{self.owner.id}/").data["pet"]["chat"])
        self.assertEqual(client_for(self.guest).get("/api/pets/here/").data["pets"], [])
        # Позвать в личный чат: виден обоим, у хозяина — название (собеседник).
        r = mine()("/api/pets/mine/", {"chat_id": str(dm.id)}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["pet"]["chat"], {"id": str(dm.id), "title": "pet_guest"})
        self.assertEqual([p["chat_id"] for p in client_for(self.guest).get("/api/pets/here/").data["pets"]], [str(dm.id)])
        self.assertEqual(len(client_for(self.guest).get(f"/api/pets/?chat={dm.id}").data["pets"]), 1)
        self.assertEqual(client_for(self.owner).get(f"/api/pets/?chat={other.id}").data["pets"], [])
        # Не участник чата питомца не видит; старый запрос сборки 952 — пусто.
        self.assertEqual(client_for(stranger).get(f"/api/pets/?chat={dm.id}").data["pets"], [])
        self.assertEqual(client_for(stranger).get("/api/pets/here/").data["pets"], [])
        self.assertEqual(client_for(self.guest).get(f"/api/pets/?owners={self.owner.id}").data["pets"], [])
        # Нельзя: чужой чат, канал, мусор; чужого питомца не позвать.
        for bad in (str(foreign.id), str(channel.id), "nope"):
            self.assertEqual(mine()("/api/pets/mine/", {"chat_id": bad}, format="json").status_code, 400, bad)
        self.assertEqual(client_for(self.guest).patch("/api/pets/mine/", {"chat_id": str(dm.id)}, format="json").status_code, 404)
        # Перешёл в другой чат — из первого ушёл.
        mine()("/api/pets/mine/", {"chat_id": str(other.id)}, format="json")
        self.assertEqual(client_for(self.guest).get("/api/pets/here/").data["pets"], [])
        self.assertEqual(len(client_for(self.owner).get(f"/api/pets/?chat={other.id}").data["pets"]), 1)
        # Домой.
        r = mine()("/api/pets/mine/", {"chat_id": None}, format="json")
        self.assertIsNone(r.data["pet"]["chat"])
        self.assertEqual(client_for(self.owner).get("/api/pets/here/").data["pets"], [])
        # Чат удалили — питомец сам дома.
        mine()("/api/pets/mine/", {"chat_id": str(dm.id)}, format="json")
        dm.delete()
        self.pet.refresh_from_db()
        self.assertIsNone(self.pet.chat_id)

    def test_group_pet_limit(self):
        from .models import Pet
        others = [make_user(f"pet_g{i}") for i in range(4)]
        for i, o in enumerate(others):
            Pet.objects.create(owner=o, name=f"Кот{i}")
        group = self._chat(self.owner, self.guest, *others, kind="group", name="Котики")
        group.creator = self.owner
        group.save(update_fields=["creator"])
        call = lambda who: client_for(who).patch("/api/pets/mine/", {"chat_id": str(group.id)}, format="json")  # noqa: E731
        self.assertEqual(group.pet_limit, 3)
        for o in others[:3]:
            self.assertEqual(call(o).status_code, 200)
        r = call(others[3])
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.data["code"], "pets_full")
        self.assertEqual(r.data["limit"], 3)
        self.assertEqual([p["name"] for p in r.data["pets"]], ["Кот0", "Кот1", "Кот2"])
        # Тот, кто уже здесь, позвать себя ещё раз может (мест не занимает).
        self.assertEqual(call(others[0]).status_code, 200)
        # Лимит меняет только владелец группы.
        self.assertEqual(client_for(self.guest).post(f"/api/chats/{group.id}/configure/", {"pet_limit": 5}, format="json").status_code, 403)
        # Уменьшил до 2 — ушёл пришедший последним.
        r = client_for(self.owner).post(f"/api/chats/{group.id}/configure/", {"pet_limit": 2}, format="json")
        self.assertEqual(r.data["pet_limit"], 2)
        here = list(Pet.objects.filter(chat=group).order_by("chat_at").values_list("name", flat=True))
        self.assertEqual(here, ["Кот0", "Кот1"])
        # Владелец группы отправляет домой чужого, участник — нет, хозяин — своего.
        kot0 = Pet.objects.get(name="Кот0")
        self.assertEqual(client_for(self.guest).post(f"/api/pets/{kot0.id}/home/").status_code, 403)
        self.assertEqual(client_for(self.owner).post(f"/api/pets/{kot0.id}/home/").status_code, 200)
        kot1 = Pet.objects.get(name="Кот1")
        self.assertEqual(client_for(others[1]).post(f"/api/pets/{kot1.id}/home/").status_code, 200)
        self.assertFalse(Pet.objects.filter(chat=group).exists())
        # 0 — выключены: не позвать, а кто был — дома.
        call(others[2])
        client_for(self.owner).post(f"/api/chats/{group.id}/configure/", {"pet_limit": 0}, format="json")
        self.assertFalse(Pet.objects.filter(chat=group).exists())
        r = call(others[2])
        self.assertEqual((r.status_code, r.data["code"]), (409, "pets_off"))
        # Потолок — 10, мусор — 400.
        self.assertEqual(client_for(self.owner).post(f"/api/chats/{group.id}/configure/", {"pet_limit": 99}, format="json").data["pet_limit"], 10)
        self.assertEqual(client_for(self.owner).post(f"/api/chats/{group.id}/configure/", {"pet_limit": "x"}, format="json").status_code, 400)
        # В личном чате лимита нет.
        dm = self._chat(self.owner, others[3])
        self.assertEqual(client_for(others[3]).patch("/api/pets/mine/", {"chat_id": str(dm.id)}, format="json").status_code, 200)

    def test_look_sex_accessories_species(self):
        from unittest import mock
        from datetime import timedelta
        from django.utils import timezone
        from .models import Pet
        mine = lambda d: client_for(self.owner).patch("/api/pets/mine/", d, format="json")  # noqa: E731
        r = mine({"accessories": ["bow_tie"]})
        self.assertEqual((r.data["pet"]["sex"], r.data["pet"]["accessories"]), ("m", ["bow_tie"]))
        # Сменил пол — украшения по умолчанию для пола (null).
        r = mine({"sex": "f"})
        self.assertEqual((r.data["pet"]["sex"], r.data["pet"]["accessories"]), ("f", None))
        self.assertEqual(mine({"accessories": ["bow_head", "bow_head"]}).data["pet"]["accessories"], ["bow_head"])
        self.assertIsNone(mine({"accessories": None}).data["pet"]["accessories"])
        for bad in ({"sex": "x"}, {"accessories": "bow"}, {"accessories": ["<b>"]}, {"accessories": [""]}, {"accessories": ["a"] * 9}):
            self.assertEqual(mine(bad).status_code, 400, bad)
        # Стартовый вид меняет и хозяин (30.10); сменил — украшения по умолчанию.
        self.assertEqual(mine({"species": "rabbit"}).data["pet"]["accessories"], None)
        mine({"species": "cat"})
        admin = make_user("pet_admin", role="admin")
        Pet.objects.create(owner=admin, species="cat", accessories=["bow_tie"])
        r = client_for(admin).patch("/api/pets/mine/", {"species": "rabbit"}, format="json")
        self.assertEqual((r.data["pet"]["species"], r.data["pet"]["accessories"]), ("rabbit", None))
        self.assertEqual(client_for(admin).patch("/api/pets/mine/", {"species": "dragon"}, format="json").status_code, 400)
        # Напоминание по виду и полу: кролик-девочка проголодалась и подгрызает.
        self.pet.refresh_from_db()
        Pet.objects.filter(id=self.pet.id).update(species="rabbit", sex="f", level=40, level_at=timezone.now(),
                                                  last_petted_at=timezone.now(), last_fed_at=timezone.now() - timedelta(days=3),
                                                  owner_cared_at=timezone.now() - timedelta(days=2), created_at=timezone.now() - timedelta(days=5))
        with mock.patch("chat.fcm.notify_profiles") as push:
            from .pets import send_reminders
            send_reminders()
        bodies = [str(c.kwargs["body"]) for c in push.call_args_list]
        self.assertTrue(any("проголодалась и подгрызает" in b for b in bodies), bodies)

    def test_vibe_history_shows_care(self):
        self.care(self.guest, "feed")
        items = client_for(self.guest).get("/api/vibe/history/").data["items"]
        self.assertEqual(items[0]["kind"], "pet_care")
        self.assertEqual(items[0]["pet"], "Мистер Кот")
        self.assertEqual(items[0]["who"]["username"], "pet_owner")


class GroupAdminTests(TestCase):
    """Админы группы с выбранными правами (chat/grouprights.py)."""
    def setUp(self):
        from .models import Chat, ChatParticipant
        self.owner, self.adm, self.m1, self.m2 = (make_user(n) for n in ("owner", "adm", "m1", "m2"))
        self.g = Chat.objects.create(kind="group", is_group=True, name="G", creator=self.owner)
        for p in (self.owner, self.adm, self.m1, self.m2):
            ChatParticipant.objects.create(chat=self.g, user=p)

    def post(self, who, action, data):
        return client_for(who).post(f"/api/chats/{self.g.id}/{action}/", data, format="json")

    def make_admin(self, rights, who=None, target=None):
        return self.post(who or self.owner, "set_admin", {"user_id": str((target or self.adm).id), "rights": rights})

    def test_owner_grants_rights_and_admin_uses_them(self):
        r = self.make_admin(["info", "bogus"])
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["group_rights"], ["info"])
        # «Изменять группу» есть — название меняет; добавлять людей — нет.
        self.assertEqual(self.post(self.adm, "configure", {"name": "Новая"}).status_code, 200)
        self.assertEqual(self.post(self.adm, "add_participants", {"participants": [str(make_user("x").id)]}).status_code, 403)
        self.assertEqual(self.post(self.m1, "configure", {"name": "Чужая"}).status_code, 403)
        # Права видны в списке чатов и в составе группы.
        rows = client_for(self.adm).get("/api/chats/").data
        row = next(c for c in (rows["results"] if isinstance(rows, dict) else rows) if c["id"] == str(self.g.id))
        self.assertEqual(row["my_rights"], ["info"])
        members = {m["username"]: m for m in client_for(self.m1).get(f"/api/chats/{self.g.id}/participants/").data}
        self.assertEqual((members["owner"]["group_role"], members["adm"]["group_role"], members["m1"]["group_role"]), ("owner", "admin", "member"))
        self.assertEqual(members["adm"]["group_rights"], ["info"])

    def test_admin_grants_only_own_rights(self):
        self.make_admin(["add", "admins"])
        self.assertEqual(self.make_admin(["add", "remove"], who=self.adm, target=self.m1).status_code, 403)
        self.assertEqual(self.make_admin(["add"], who=self.adm, target=self.m1).status_code, 200)
        # Владельца не трогает никто, себе права не меняют, пустой список — нельзя.
        self.assertEqual(self.make_admin(["add"], who=self.adm, target=self.owner).status_code, 400)
        self.assertEqual(self.make_admin(["add"], who=self.adm, target=self.adm).status_code, 400)
        self.assertEqual(self.make_admin([], target=self.m2).status_code, 400)
        # Без права «Назначать админов» — нельзя.
        self.assertEqual(self.make_admin(["add"], who=self.m1, target=self.m2).status_code, 403)

    def test_remove_members_and_admins(self):
        from .models import ChatParticipant
        self.make_admin(["remove"])
        self.make_admin(["info"], target=self.m2)
        self.assertEqual(self.post(self.adm, "remove_participant", {"user_id": str(self.owner.id)}).status_code, 403)
        self.assertEqual(self.post(self.adm, "remove_participant", {"user_id": str(self.m2.id)}).status_code, 403)  # админ
        self.assertEqual(self.post(self.adm, "remove_participant", {"user_id": str(self.m1.id)}).status_code, 200)
        self.assertFalse(ChatParticipant.objects.filter(chat=self.g, user=self.m1).exists())
        # Снять админа: владелец — да; так снятый удаляется админом с правом.
        self.assertEqual(self.post(self.owner, "remove_admin", {"user_id": str(self.m2.id)}).status_code, 200)
        self.assertEqual(self.post(self.adm, "remove_participant", {"user_id": str(self.m2.id)}).status_code, 200)

    def test_delete_others_message(self):
        from .models import Message
        msg = Message.objects.create(chat=self.g, sender=self.m1, content="спам")
        url = f"/api/messages/{msg.id}/remove/"
        self.assertEqual(client_for(self.adm).post(url, {"scope": "all"}, format="json").status_code, 403)
        self.make_admin(["delete"])
        self.assertEqual(client_for(self.adm).post(url, {"scope": "all"}, format="json").status_code, 200)
        msg.refresh_from_db()
        self.assertTrue(msg.deleted_for_all)

    def test_owner_leaves_admin_inherits(self):
        from .models import Chat, ChatParticipant
        self.make_admin(["info"], target=self.m2)
        self.assertEqual(client_for(self.owner).post(f"/api/chats/{self.g.id}/leave/").status_code, 200)
        self.g.refresh_from_db()
        self.assertEqual(self.g.creator_id, self.m2.id)
        cp = ChatParticipant.objects.get(chat=self.g, user=self.m2)
        self.assertEqual((cp.role, cp.rights), ("member", []))
        self.assertEqual(Chat.objects.get(id=self.g.id).creator_id, self.m2.id)


class MessageEffectTests(TestCase):
    """Эффект получения у текстового сообщения (меню по удержанию «Отправить»)."""

    def setUp(self):
        from .models import Chat, ChatParticipant
        self.a, self.b = make_user("fx_a"), make_user("fx_b")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.a, self.b):
            ChatParticipant.objects.create(chat=self.chat, user=p)

    def send(self, **data):
        return client_for(self.a).post("/api/messages/", {"chat": str(self.chat.id), **data}, format="json")

    def test_text_effects(self):
        from .models import Message
        for effect, expect in (("rain", "rain"), ("burst", "burst"), ("scream", "scream"), ("rage", "rage"), ("boom", "")):
            r = self.send(content=f"ура {effect}", effect=effect)
            self.assertEqual(r.status_code, 201, r.data)
            self.assertEqual(Message.objects.get(id=r.data["id"]).effect, expect)
            self.assertEqual(r.data.get("effect"), expect)
        # Пустой текст — эффекту не к чему прицепиться.
        self.assertNotEqual(self.send(content="", effect="rain").status_code, 500)
        # Длиннее EFFECT_TEXT_MAX — без эффекта (пузырь в анимации не влезет); ровно 100 — можно.
        from .models import EFFECT_TEXT_MAX
        r = self.send(content="я" * (EFFECT_TEXT_MAX + 1), effect="rage")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(Message.objects.get(id=r.data["id"]).effect, "")
        r = self.send(content="😡" * EFFECT_TEXT_MAX, effect="rage")
        self.assertEqual(Message.objects.get(id=r.data["id"]).effect, "rage")


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class PlaylistEditTests(TestCase):
    """Редактирование плейлиста: порядок треков, подпись трека, обложка."""

    def setUp(self):
        from unittest import mock
        patcher = mock.patch("chat.radio.fill_durations_later")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.me = make_user("dj")
        self.fan = make_user("fan")
        ch = Chat.objects.create(kind="direct")
        for p in (self.me, self.fan):
            ChatParticipant.objects.create(chat=ch, user=p)
        self.pl = Playlist.objects.create(owner=self.me, name="Сет")
        self.t = [PlaylistTrack.objects.create(playlist=self.pl, file_url=f"/media/music/{i}.mp3", title=f"T{i}",
                                               position=i + 1, duration=100) for i in range(4)]

    def order(self):
        return [t.title for t in self.pl.tracks.order_by("position")]

    def image(self, name="c.png"):
        from django.core.files.uploadedfile import SimpleUploadedFile
        return SimpleUploadedFile(name, b"\x89PNG\r\n\x1a\n" + b"0" * 64, content_type="image/png")

    def test_reorder(self):
        ids = [str(self.t[i].id) for i in (2, 0, 3, 1)]
        r = client_for(self.me).post(f"/api/playlists/{self.pl.id}/tracks/reorder/", {"ids": ids}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual([t["title"] for t in r.data["tracks"]], ["T2", "T0", "T3", "T1"])
        self.assertEqual(self.order(), ["T2", "T0", "T3", "T1"])

    def test_reorder_partial_and_unknown_ids(self):
        """Не названные идут следом в прежнем порядке, чужие id — мимо."""
        ids = [str(self.t[3].id), "00000000-0000-0000-0000-000000000000", str(self.t[3].id)]
        r = client_for(self.me).post(f"/api/playlists/{self.pl.id}/tracks/reorder/", {"ids": ids}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.order(), ["T3", "T0", "T1", "T2"])

    def test_reorder_only_owner(self):
        r = client_for(self.fan).post(f"/api/playlists/{self.pl.id}/tracks/reorder/", {"ids": []}, format="json")
        self.assertEqual(r.status_code, 404)
        r = client_for(self.me).post(f"/api/playlists/{self.pl.id}/tracks/reorder/", {"ids": "x"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_reorder_keeps_station_on_current_track(self):
        """Плейлист в эфире: перестановка не сбивает играющий трек, дальше — новый порядок."""
        r = client_for(self.me).post("/api/radio/", {"playlist_id": str(self.pl.id)}, format="json")
        sid = r.data["station"]["id"]
        ids = [str(self.t[i].id) for i in (3, 2, 1, 0)]
        client_for(self.me).post(f"/api/playlists/{self.pl.id}/tracks/reorder/", {"ids": ids}, format="json")
        st = client_for(self.fan).post(f"/api/radio/{sid}/listen/", {}, format="json").data
        self.assertEqual(st["now"]["track"]["id"], str(self.t[0].id))
        # T0 теперь последний — дальше по кругу снова с начала: T3, T2, T1.
        self.assertEqual([n["track"]["title"] for n in st["next"]][:3], ["T3", "T2", "T1"])

    def test_edit_track_title_artist(self):
        url = f"/api/playlists/{self.pl.id}/tracks/{self.t[0].id}/"
        r = client_for(self.me).patch(url, {"title": "  Новое  ", "artist": "Кто-то"}, format="json")
        self.assertEqual((r.status_code, r.data["title"], r.data["artist"]), (200, "Новое", "Кто-то"))
        self.assertEqual(client_for(self.me).patch(url, {"title": " "}, format="json").status_code, 400)
        self.assertEqual(client_for(self.fan).patch(url, {"title": "x"}, format="json").status_code, 404)

    def test_cover_upload_replace_delete(self):
        import os
        from django.conf import settings
        url = f"/api/playlists/{self.pl.id}/cover/"
        r = client_for(self.me).post(url, {"file": self.image()}, format="multipart")
        self.assertEqual(r.status_code, 200)
        first = r.data["cover_url"]
        self.assertTrue(first.startswith("/media/playlists/"))
        path1 = os.path.join(settings.MEDIA_ROOT, first[len("/media/"):])
        self.assertTrue(os.path.isfile(path1))
        # Новая обложка — новое имя, старый файл удалён.
        second = client_for(self.me).post(url, {"file": self.image()}, format="multipart").data["cover_url"]
        self.assertNotEqual(first, second)
        self.assertFalse(os.path.isfile(path1))
        # В списке плейлистов и в эфире обложка видна.
        lst = client_for(self.me).get("/api/playlists/").data["playlists"]
        self.assertIn(second, [p.get("cover_url") for p in lst])
        r = client_for(self.me).delete(url)
        self.assertEqual(r.data["cover_url"], "")
        self.assertFalse(os.path.isfile(os.path.join(settings.MEDIA_ROOT, second[len("/media/"):])))

    def test_cover_checks(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        url = f"/api/playlists/{self.pl.id}/cover/"
        self.assertEqual(client_for(self.fan).post(url, {"file": self.image()}, format="multipart").status_code, 404)
        doc = SimpleUploadedFile("x.pdf", b"%PDF", content_type="application/pdf")
        self.assertEqual(client_for(self.me).post(url, {"file": doc}, format="multipart").status_code, 400)

    def test_saved_copy_gets_own_cover_file(self):
        """Сохранили открытый плейлист себе — у копии свой файл обложки."""
        import os
        from django.conf import settings
        client_for(self.me).post(f"/api/playlists/{self.pl.id}/cover/", {"file": self.image()}, format="multipart")
        self.pl.refresh_from_db()
        self.pl.is_public = True
        self.pl.save()
        r = client_for(self.fan).post(f"/api/playlists/public/{self.pl.id}/", {}, format="json")
        self.assertEqual(r.status_code, 201)
        copy = r.data["playlist"]
        self.assertTrue(copy["cover_url"].startswith("/media/playlists/"))
        self.assertNotEqual(copy["cover_url"], self.pl.cover_url)
        # Владелец убрал обложку — у копии она осталась.
        client_for(self.me).delete(f"/api/playlists/{self.pl.id}/cover/")
        self.assertTrue(os.path.isfile(os.path.join(settings.MEDIA_ROOT, copy["cover_url"][len("/media/"):])))


class SilentAndScheduledTests(TestCase):
    """«Отправить без звука» и «Отложенная отправка» (меню по удержанию «Отправить»)."""

    def setUp(self):
        from unittest import mock
        self.a, self.b, self.c = make_user("sc_a"), make_user("sc_b"), make_user("sc_c")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.a, self.b):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.pushes = []
        patcher = mock.patch("chat.fcm.notify_profiles", side_effect=lambda *a, **kw: self.pushes.append(kw))
        patcher.start()
        self.addCleanup(patcher.stop)

    def schedule(self, who=None, **data):
        from datetime import timedelta
        from django.utils import timezone
        body = {"chat": str(self.chat.id), "content": "привет из будущего",
                "send_at": (timezone.now() + timedelta(hours=1)).isoformat(), **data}
        return client_for(who or self.a).post("/api/scheduled/", body, format="json")

    def test_silent_message_push_without_sound(self):
        r = client_for(self.a).post("/api/messages/", {"chat": str(self.chat.id), "content": "тихо", "silent": True}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data["silent"])
        self.assertTrue(Message.objects.get(id=r.data["id"]).silent)
        self.assertTrue(self.pushes and self.pushes[-1].get("force_silent"))
        r = client_for(self.a).post("/api/messages/", {"chat": str(self.chat.id), "content": "громко"}, format="json")
        self.assertFalse(r.data["silent"])
        self.assertFalse(self.pushes[-1].get("force_silent"))

    def test_schedule_list_and_deliver(self):
        from datetime import timedelta
        from django.utils import timezone
        from .models import ScheduledMessage
        from .scheduled import deliver_due
        r = self.schedule(silent=True, effect="rain")
        self.assertEqual(r.status_code, 201, r.data)
        lst = client_for(self.a).get(f"/api/scheduled/?chat={self.chat.id}").data["scheduled"]
        self.assertEqual([(x["content"], x["silent"]) for x in lst], [("привет из будущего", True)])
        # Собеседник отложенного не видит — ни в списке, ни в ленте.
        self.assertEqual(client_for(self.b).get(f"/api/scheduled/?chat={self.chat.id}").data["scheduled"], [])
        self.assertFalse(Message.objects.filter(chat=self.chat).exists())
        self.assertEqual(deliver_due(), 0)  # ещё рано
        self.assertEqual(deliver_due(now=timezone.now() + timedelta(hours=2)), 1)
        m = Message.objects.get(chat=self.chat)
        self.assertEqual((m.content, m.sender_id, m.silent, m.effect), ("привет из будущего", self.a.id, True, "rain"))
        self.assertFalse(ScheduledMessage.objects.exists())
        self.assertTrue(self.pushes[-1].get("force_silent"))
        # Второй проход ничего не шлёт повторно.
        self.assertEqual(deliver_due(now=timezone.now() + timedelta(hours=2)), 0)
        self.assertEqual(Message.objects.filter(chat=self.chat).count(), 1)

    def test_schedule_checks(self):
        from datetime import timedelta
        from django.utils import timezone
        past = (timezone.now() - timedelta(minutes=1)).isoformat()
        self.assertEqual(self.schedule(send_at=past).status_code, 400)
        self.assertEqual(self.schedule(send_at="завтра").status_code, 400)
        self.assertEqual(self.schedule(send_at=(timezone.now() + timedelta(days=400)).isoformat()).status_code, 400)
        self.assertEqual(self.schedule(content="  ").status_code, 400)
        self.assertEqual(self.schedule(who=self.c).status_code, 403)  # не участник
        secret = Chat.objects.create(kind="secret")
        ChatParticipant.objects.create(chat=secret, user=self.a)
        self.assertEqual(self.schedule(chat=str(secret.id)).status_code, 403)
        ch = Chat.objects.create(kind="channel", name="К")
        ChatParticipant.objects.create(chat=ch, user=self.a, role="member")
        self.assertEqual(self.schedule(chat=str(ch.id)).status_code, 403)
        ChatParticipant.objects.filter(chat=ch, user=self.a).update(role="owner")
        self.assertEqual(self.schedule(chat=str(ch.id)).status_code, 201)

    def test_move_delete_send_now(self):
        from datetime import timedelta
        from django.utils import timezone
        from .models import ScheduledMessage
        sid = self.schedule().data["id"]
        later = (timezone.now() + timedelta(days=1)).isoformat()
        self.assertEqual(client_for(self.b).patch(f"/api/scheduled/{sid}/", {"send_at": later}, format="json").status_code, 404)
        r = client_for(self.a).patch(f"/api/scheduled/{sid}/", {"send_at": later}, format="json")
        self.assertEqual(r.status_code, 200)
        r = client_for(self.a).post(f"/api/scheduled/{sid}/send/", {}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(Message.objects.filter(id=r.data["message_id"], chat=self.chat).exists())
        self.assertFalse(ScheduledMessage.objects.filter(id=sid).exists())
        sid2 = self.schedule().data["id"]
        self.assertEqual(client_for(self.a).delete(f"/api/scheduled/{sid2}/").status_code, 204)
        self.assertFalse(ScheduledMessage.objects.filter(id=sid2).exists())

    def test_failed_delivery_kept_with_error(self):
        """Автора убрали из чата до срока — не ушло, остаётся с ошибкой и не повторяется."""
        from datetime import timedelta
        from django.utils import timezone
        from .models import ScheduledMessage
        from .scheduled import deliver_due
        sid = self.schedule().data["id"]
        ChatParticipant.objects.filter(chat=self.chat, user=self.a).delete()
        self.assertEqual(deliver_due(now=timezone.now() + timedelta(hours=2)), 0)
        s = ScheduledMessage.objects.get(id=sid)
        self.assertTrue(s.error)
        self.assertIsNone(s.claimed_at)
        self.assertFalse(Message.objects.filter(chat=self.chat).exists())
        self.assertEqual(deliver_due(now=timezone.now() + timedelta(hours=3)), 0)

    def test_claimed_elsewhere_not_sent_twice(self):
        """Строку уже взял другой процесс — этот её не трогает."""
        from datetime import timedelta
        from django.utils import timezone
        from .models import ScheduledMessage
        from .scheduled import deliver_due
        sid = self.schedule().data["id"]
        ScheduledMessage.objects.filter(id=sid).update(claimed_at=timezone.now())
        self.assertEqual(deliver_due(now=timezone.now() + timedelta(hours=2)), 0)
        self.assertFalse(Message.objects.filter(chat=self.chat).exists())


class EmailPromptOffTests(TestCase):
    """«Больше не показывать» у предложения привязать почту — настройка аккаунта."""

    def test_flag_saved_and_returned(self):
        me = make_user("ep_me")
        r = client_for(me).get("/api/profiles/current/")
        self.assertIs(r.data["email_prompt_off"], False)
        r = client_for(me).patch(f"/api/profiles/{me.id}/", {"email_prompt_off": True}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIs(client_for(me).get("/api/profiles/current/").data["email_prompt_off"], True)
        # Чужому профилю не поставить.
        other = make_user("ep_other")
        self.assertNotEqual(client_for(other).patch(f"/api/profiles/{me.id}/", {"email_prompt_off": False}, format="json").status_code, 200)


class LazySoundPushTests(TestCase):
    """Свой звук в пуше — с путями к файлу: телефон докачает его, когда понадобился,
    а не держит заранее весь каталог публичных паков."""

    def test_sound_fields(self):
        from .fcm import sound_fields
        NotificationSound.objects.bulk_create([NotificationSound(slug="lazy-ding", name="Динь", file="sounds/lazy.mp3", caf_url="/media/sounds/lazy-ding.caf")])
        f = sound_fields("lazy-ding")
        self.assertEqual(f["snd"], "lazy-ding")
        self.assertEqual(f["snd_caf"], "/media/sounds/lazy-ding.caf")
        self.assertTrue(f["snd_src"].endswith("sounds/lazy.mp3"))
        self.assertEqual(f["snd_name"], "Динь")
        self.assertTrue(f["snd_v"].isdigit())
        self.assertEqual(sound_fields(None), {})
        self.assertEqual(sound_fields("нет-такого"), {})

    def test_silent_push_drops_sound_fields(self):
        from unittest import mock
        from . import fcm
        NotificationSound.objects.bulk_create([NotificationSound(slug="lazy-ding", name="Динь", file="sounds/lazy.mp3", caf_url="/media/sounds/lazy-ding.caf")])
        me = make_user("lz_me")
        from .models import PushToken
        PushToken.objects.create(user=me, token="tok-lz", platform="ios")
        sent = []
        with mock.patch.object(fcm, "_firebase_app", return_value=object()), \
             mock.patch.object(fcm, "_deliver", side_effect=lambda tokens, t, b, data, sound=None, silent=False: sent.append((data, sound, silent))), \
             mock.patch.object(fcm, "spawn", side_effect=lambda fn: fn()):
            fcm.notify_profiles(Profile.objects.filter(id=me.id), "t", "b", {"chat_id": "c"}, sound="lazy-ding")
            fcm.notify_profiles(Profile.objects.filter(id=me.id), "t", "b", {"chat_id": "c"}, sound="lazy-ding", force_silent=True)
        self.assertEqual(sent[0][0]["snd"], "lazy-ding")
        self.assertEqual(sent[0][1], "lazy-ding")
        self.assertNotIn("snd", sent[1][0])
        self.assertTrue(sent[1][2])


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class AnonymousBugReportTests(TestCase):
    """Отчёт об ошибке без входа и с протухшим токеном: принимается анонимным,
    а не 401 — иначе из сломанного приложения его не отправить."""

    def setUp(self):
        from unittest import mock
        from django.core.cache import cache
        cache.clear()
        patcher = mock.patch("chat.moderation.deliver_bug")
        self.deliver = patcher.start()
        self.addCleanup(patcher.stop)

    def test_anonymous_and_bad_token(self):
        from .models import BugReport
        c = APIClient()
        r = c.post("/api/bugreports/", {"description": "окно чёрное", "log": "журнал"}, format="multipart")
        self.assertEqual(r.status_code, 201, r.data)
        bug = BugReport.objects.get(id=r.data["id"])
        self.assertIsNone(bug.reporter)
        self.assertTrue(bug.meta.get("anonymous"))
        c.credentials(HTTP_AUTHORIZATION="Bearer протухший.токен.совсем")
        r = c.post("/api/bugreports/", {"description": "ещё раз"}, format="multipart")
        self.assertEqual(r.status_code, 201, r.data)

    def test_logged_in_keeps_reporter(self):
        from .models import BugReport
        me = make_user("bug_me")
        r = client_for(me).post("/api/bugreports/", {"description": "с входом"}, format="multipart")
        self.assertEqual(r.status_code, 201, r.data)
        b = BugReport.objects.get(id=r.data["id"])
        self.assertEqual(b.reporter_id, me.id)
        self.assertFalse(b.meta.get("anonymous"))

    def test_anonymous_rate_limit(self):
        c = APIClient()
        codes = [c.post("/api/bugreports/", {"description": f"№{i}"}, format="multipart", REMOTE_ADDR="10.0.0.9").status_code for i in range(8)]
        self.assertEqual(codes[:6], [201] * 6)
        self.assertEqual(codes[6:], [429, 429])


class DefaultNotifySoundTests(TestCase):
    """Тем, кто свой звук не выбрал, пуш несёт «Уведомление» (uved); свой — важнее."""

    def setUp(self):
        from unittest import mock
        from django.core.cache import cache
        cache.clear()
        self.a, self.b = make_user("ds_a"), make_user("ds_b")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.a, self.b):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        self.pushes = []
        patcher = mock.patch("chat.fcm.notify_profiles", side_effect=lambda *a, **kw: self.pushes.append(kw))
        patcher.start()
        self.addCleanup(patcher.stop)

    def send(self):
        r = client_for(self.a).post("/api/messages/", {"chat": str(self.chat.id), "content": "привет"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return self.pushes[-1].get("sound")

    def test_default_then_own(self):
        from django.core.cache import cache
        self.assertIsNone(self.send())  # звука uved ещё нет — стандартный
        NotificationSound.objects.bulk_create([NotificationSound(slug="uved", name="Уведомление", file="sounds/uved.mp3", caf_url="/media/sounds/uved.caf")])
        cache.clear()
        self.assertEqual(self.send(), "uved")
        NotificationSound.objects.bulk_create([NotificationSound(slug="mine", name="Мой", file="sounds/mine.mp3")])
        self.a.notify_sound = NotificationSound.objects.get(slug="mine")
        self.a.save(update_fields=["notify_sound"])
        self.assertEqual(self.send(), "mine")


class PerChatSoundTests(TestCase):
    """«Мой звук в этом чате»: Лере — один, другому — другой; группа от админа важнее."""

    def setUp(self):
        from unittest import mock
        from django.core.cache import cache
        cache.clear()
        self.me, self.lera, self.other = make_user("pc_me"), make_user("pc_lera"), make_user("pc_other")
        self.c1, self.c2 = Chat.objects.create(kind="direct"), Chat.objects.create(kind="direct")
        for c, peer in ((self.c1, self.lera), (self.c2, self.other)):
            for p in (self.me, peer):
                ChatParticipant.objects.create(chat=c, user=p)
        NotificationSound.objects.bulk_create([
            NotificationSound(slug="pc-a", name="А", file="sounds/a.mp3"),
            NotificationSound(slug="pc-b", name="Б", file="sounds/b.mp3"),
            NotificationSound(slug="pc-g", name="Группа", file="sounds/g.mp3"),
        ])
        self.pushes = []
        patcher = mock.patch("chat.fcm.notify_profiles", side_effect=lambda *a, **kw: self.pushes.append(kw))
        patcher.start()
        self.addCleanup(patcher.stop)

    def send(self, chat):
        r = client_for(self.me).post("/api/messages/", {"chat": str(chat.id), "content": "привет"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return self.pushes[-1].get("sound")

    def test_per_chat(self):
        a, b = NotificationSound.objects.get(slug="pc-a"), NotificationSound.objects.get(slug="pc-b")
        r = client_for(self.me).post(f"/api/chats/{self.c1.id}/my_sound/", {"notify_sound_id": str(a.id)}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["my_sound"]["slug"], "pc-a")
        client_for(self.me).post(f"/api/chats/{self.c2.id}/my_sound/", {"notify_sound_id": str(b.id)}, format="json")
        self.assertEqual(self.send(self.c1), "pc-a")
        self.assertEqual(self.send(self.c2), "pc-b")
        # В списке чатов — мой звук этого чата.
        rows = {str(c["id"]): c for c in client_for(self.me).get("/api/chats/").data}
        self.assertEqual(rows[str(self.c1.id)]["my_sound"]["slug"], "pc-a")
        # Сброс — как в профиле.
        client_for(self.me).post(f"/api/chats/{self.c1.id}/my_sound/", {"notify_sound_id": None}, format="json")
        self.assertNotEqual(self.send(self.c1), "pc-a")
        # Звук группы от админа важнее.
        self.c2.notify_sound = NotificationSound.objects.get(slug="pc-g")
        self.c2.save(update_fields=["notify_sound"])
        self.assertEqual(self.send(self.c2), "pc-g")
        # Чужой чат — 404.
        r = client_for(self.lera).post(f"/api/chats/{self.c2.id}/my_sound/", {"notify_sound_id": str(a.id)}, format="json")
        self.assertEqual(r.status_code, 404)


class SilentSoundTests(TestCase):
    """«Без звука» (slug silent) в профиле или для чата — мои сообщения приходят беззвучно."""

    def setUp(self):
        from unittest import mock
        from django.core.cache import cache
        cache.clear()
        self.me, self.peer = make_user("ss_me"), make_user("ss_peer")
        self.chat = Chat.objects.create(kind="direct")
        for p in (self.me, self.peer):
            ChatParticipant.objects.create(chat=self.chat, user=p)
        NotificationSound.objects.bulk_create([NotificationSound(slug="silent", name="Без звука", file="sounds/silent.mp3")])
        self.pushes = []
        patcher = mock.patch("chat.fcm.notify_profiles", side_effect=lambda *a, **kw: self.pushes.append(kw))
        patcher.start()
        self.addCleanup(patcher.stop)

    def send(self):
        r = client_for(self.me).post("/api/messages/", {"chat": str(self.chat.id), "content": "тсс"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return self.pushes[-1]

    def test_profile_and_chat_silent(self):
        silent = NotificationSound.objects.get(slug="silent")
        self.me.notify_sound = silent
        self.me.save(update_fields=["notify_sound"])
        kw = self.send()
        self.assertIsNone(kw.get("sound"))
        self.assertTrue(kw.get("force_silent"))
        # Профиль — обычный, но в этом чате «Без звука».
        self.me.notify_sound = None
        self.me.save(update_fields=["notify_sound"])
        self.assertFalse(self.send().get("force_silent"))
        client_for(self.me).post(f"/api/chats/{self.chat.id}/my_sound/", {"notify_sound_id": str(silent.id)}, format="json")
        self.assertTrue(self.send().get("force_silent"))


class AdminGraphTests(TestCase):
    """Граф связей в мониторинге: только админам; рёбра — личные чаты двоих с
    числом сообщений; без групп, секретных чатов и (по умолчанию) ботов;
    фильтр по нику — найденные и их собеседники."""

    def setUp(self):
        self.admin = make_user("graphadmin", role="admin")
        self.a, self.b, self.c, self.d = (make_user(n) for n in ("ann", "bob", "cat", "dan"))
        self.bot = make_user("helperbot", is_bot=True)

    def direct(self, x, y, n, kind="direct"):
        ch = Chat.objects.create(kind=kind, is_group=kind == "group")
        for u in (x, y):
            ChatParticipant.objects.create(chat=ch, user=u)
        for i in range(n):
            Message.objects.create(chat=ch, sender=x if i % 2 else y, content=f"m{i}")
        return ch

    def graph(self, who=None, **params):
        return client_for(who or self.admin).get("/api/admin/graph/", params)

    def test_admin_only(self):
        self.assertEqual(self.graph(self.a).status_code, 403)

    def test_edges_counts_and_exclusions(self):
        self.direct(self.a, self.b, 5)
        self.direct(self.b, self.c, 2)
        self.direct(self.a, self.d, 0)  # пустой чат — не диалог
        self.direct(self.c, self.d, 7, kind="secret")
        self.direct(self.a, self.c, 4, kind="group")
        self.direct(self.a, self.bot, 3)
        r = self.graph()
        self.assertEqual(r.status_code, 200)
        names = {n["id"]: n["username"] for n in r.data["nodes"]}
        got = sorted((tuple(sorted((names[e["a"]], names[e["b"]]))), e["n"]) for e in r.data["edges"])
        self.assertEqual(got, [(("ann", "bob"), 5), (("bob", "cat"), 2)])
        bob = next(n for n in r.data["nodes"] if n["username"] == "bob")
        self.assertEqual((bob["dialogs"], bob["messages"]), (2, 7))
        with_bots = self.graph(bots="1")
        self.assertIn("helperbot", {n["username"] for n in with_bots.data["nodes"]})

    def test_filter_by_nick_and_depth(self):
        self.direct(self.a, self.b, 5)
        self.direct(self.b, self.c, 2)
        self.direct(self.c, self.d, 1)
        r = self.graph(q="@AN")  # ann и dan
        names = {n["username"] for n in r.data["nodes"]}
        self.assertEqual(names, {"ann", "bob", "dan", "cat"})
        self.assertEqual({n["username"] for n in r.data["nodes"] if n["seed"]}, {"ann", "dan"})
        r = self.graph(q="ann")
        self.assertEqual({n["username"] for n in r.data["nodes"]}, {"ann", "bob"})
        r = self.graph(q="ann", depth="2")
        self.assertEqual({n["username"] for n in r.data["nodes"]}, {"ann", "bob", "cat"})


class VpnTests(TestCase):
    """«Сеть WYX» (chat/vpn.py): выдача узлов по доступу, подпись, отчёты, пробник."""

    def setUp(self):
        from .models import VpnAccess, VpnNode
        self.me = make_user("vpn_me")
        self.other = make_user("vpn_other")
        self.acc = VpnAccess.objects.create(profile=self.me, legacy_grant=True)
        self.dead = VpnNode.objects.create(slug="dead", name="Мёртвый", kind="reality", host="1.2.3.4", sni="dl.google.com",
                                           public_key="pbk", short_id="ab", weight=50, ok=False)
        self.alive = VpnNode.objects.create(slug="alive", name="Живой", kind="xhttp", host="nemilf.example", path="/x",
                                            weight=10, ok=True, rtt_ms=120)
        VpnNode.objects.create(slug="off", name="Выключен", kind="reality", host="5.6.7.8", enabled=False)

    def test_no_access_is_403_when_auto_off(self):
        import os
        os.environ["VPN_AUTO_ACCESS"] = "0"
        try:
            r = client_for(self.other).get("/api/vpn/profile/")
            self.assertEqual(r.status_code, 403)
            r = client_for(self.other).post("/api/vpn/report/", {"events": []}, format="json")
            self.assertEqual(r.status_code, 403)
        finally:
            os.environ.pop("VPN_AUTO_ACCESS", None)

    def test_access_is_granted_automatically(self):
        from .models import VpnAccess
        self.other.premium_until = timezone.now() + timedelta(days=1)
        self.other.save(update_fields=["premium_until"])
        r = client_for(self.other).get("/api/vpn/profile/")
        self.assertEqual(r.status_code, 200)
        acc = VpnAccess.objects.get(profile=self.other)
        self.assertTrue(acc.enabled)
        self.assertFalse(acc.legacy_grant)
        self.assertIsNone(acc.xui_synced_at)  # панель не настроена — заведётся пробником позже
        self.assertIn(str(acc.uuid), r.data["payload"])
        self.other.premium_until = timezone.now() - timedelta(seconds=1)
        self.other.save(update_fields=["premium_until"])
        self.assertEqual(client_for(self.other).get("/api/vpn/profile/").status_code, 403)
        self.assertEqual(client_for(self.other).get("/api/vpn/direct/").status_code, 403)
        self.assertEqual(client_for(self.other).post("/api/vpn/report/", {"events": []}, format="json").status_code, 403)
        self.other.premium_until = timezone.now() + timedelta(days=1)
        self.other.save(update_fields=["premium_until"])
        # отозванный руками — 403, автоматически не возвращается
        acc.enabled = False
        acc.save()
        self.assertEqual(client_for(self.other).get("/api/vpn/profile/").status_code, 403)

    def test_regular_user_cannot_receive_new_access_but_old_grant_survives(self):
        from .models import VpnAccess
        self.assertEqual(client_for(self.other).get("/api/vpn/profile/").status_code, 403)
        self.assertFalse(VpnAccess.objects.filter(profile=self.other).exists())
        self.assertEqual(client_for(self.me).get("/api/vpn/profile/").status_code, 200)

    def test_xui_removes_expired_new_access_but_keeps_old_grant(self):
        from unittest import mock
        from .models import VpnAccess
        from .vpn_xui import sync_pending
        self.other.premium_until = timezone.now() - timedelta(seconds=1)
        self.other.save(update_fields=["premium_until"])
        expired = VpnAccess.objects.create(profile=self.other, xui_synced_at=timezone.now())
        self.acc.xui_synced_at = timezone.now()
        self.acc.save(update_fields=["xui_synced_at"])
        panel = mock.Mock()
        panel.clients.return_value = [
            {"email": expired.email, "uuid": str(expired.uuid)},
            {"email": self.acc.email, "uuid": str(self.acc.uuid)},
        ]
        panel.delete.return_value = {"success": True}
        with mock.patch("chat.vpn_xui.configured", return_value=True), \
             mock.patch("chat.vpn_xui.inbound_ids", return_value=[1]), \
             mock.patch("chat.vpn_xui.Panel", return_value=panel):
            self.assertEqual(sync_pending(), 1)
        panel.delete.assert_called_once_with(expired.email)
        expired.refresh_from_db()
        self.assertIsNone(expired.xui_synced_at)
        self.acc.refresh_from_db()
        self.assertIsNotNone(self.acc.xui_synced_at)

    def test_profile_lists_alive_first_and_signs(self):
        import base64
        import json
        import os
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
        key = Ed25519PrivateKey.generate()
        seed = base64.b64encode(key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())).decode()
        os.environ["VPN_SIGN_KEY"] = seed
        try:
            r = client_for(self.me).get("/api/vpn/profile/", HTTP_X_WYX_APP="ios 1.0")
        finally:
            os.environ.pop("VPN_SIGN_KEY", None)
        self.assertEqual(r.status_code, 200)
        self.assertIsInstance(r.data["payload"], str)  # подписана строка как есть
        p = json.loads(r.data["payload"])
        self.assertEqual(p["user"]["uuid"], str(self.acc.uuid))
        self.assertEqual(p["user"]["email"], "wyx-vpn_me")
        # живой первым, хотя у мёртвого вес больше; выключенного нет
        self.assertEqual([n["id"] for n in p["nodes"]], ["alive", "dead"])
        self.assertEqual(p["nodes"][0]["path"], "/x")
        self.assertEqual(p["nodes"][1]["pbk"], "pbk")
        # подпись сходится с публичным ключом из ответа
        pub = Ed25519PublicKey.from_public_bytes(base64.b64decode(r.data["pub"]))
        pub.verify(base64.b64decode(r.data["sig"]), r.data["payload"].encode())
        self.acc.refresh_from_db()
        self.assertEqual(self.acc.last_app, "ios 1.0")
        self.assertIsNotNone(self.acc.last_seen_at)

    def test_profile_lists_direct_hosts(self):
        """Адреса WYX — в профиле, чтобы клиент пускал их мимо узла; DNS подменён, в сеть не ходим."""
        import json
        import os
        import socket
        from unittest import mock
        from chat import vpn
        vpn._direct_cache.update(at=None, value=None)
        fake = lambda host, *a, **k: [(socket.AF_INET, 0, 0, "", ("194.164.245.144", 443)),
                                      (socket.AF_INET, 0, 0, "", ("10.0.0.5", 443))] if host == "hyax.ru" else []
        os.environ["VPN_DIRECT_DOMAINS"] = "hyax.ru,wyx.su"
        os.environ["VPN_DIRECT_CIDRS"] = "203.0.113.0/24"
        self.acc.direct_ru = False      # только адреса WYX
        self.acc.save()
        try:
            with mock.patch("socket.getaddrinfo", side_effect=fake):
                r = client_for(self.me).get("/api/vpn/profile/")
        finally:
            os.environ.pop("VPN_DIRECT_DOMAINS", None)
            os.environ.pop("VPN_DIRECT_CIDRS", None)
            vpn._direct_cache.update(at=None, value=None)
        d = json.loads(r.data["payload"])["direct"]
        self.assertEqual(d["domains"], ["hyax.ru", "wyx.su"])
        # частный адрес не берём — он и так идёт напрямую
        self.assertEqual(d["cidrs"], ["194.164.245.144/32", "203.0.113.0/24"])

    def test_xhttp_extra_goes_to_profile(self):
        """Параметры XHTTP для узла через CDN — в профиле как есть."""
        import json
        self.alive.mode = "packet-up"
        self.alive.xhttp_extra = {"uplinkHTTPMethod": "OPTIONS", "xPaddingBytes": "100-1000"}
        self.alive.save()
        nodes = json.loads(client_for(self.me).get("/api/vpn/profile/").data["payload"])["nodes"]
        n = next(x for x in nodes if x["id"] == "alive")
        self.assertEqual(n["mode"], "packet-up")
        self.assertEqual(n["extra"], {"uplinkHTTPMethod": "OPTIONS", "xPaddingBytes": "100-1000"})
        self.assertNotIn("extra", next(x for x in nodes if x["id"] == "dead"))

    def test_min_build_hides_node_from_old_clients(self):
        import json
        from chat.vpn import app_build
        self.assertEqual(app_build("ios 0.1.0 (25)"), 25)
        self.assertEqual(app_build("windows 0.1.25"), 25)
        self.assertEqual(app_build("android 0.1.24 (24)"), 24)
        self.assertEqual(app_build(""), 0)
        self.alive.min_build = 25
        self.alive.save()
        def ids(app):
            c = client_for(self.me)
            r = c.get("/api/vpn/profile/", HTTP_X_WYX_APP=app) if app else c.get("/api/vpn/profile/")
            return [n["id"] for n in json.loads(r.data["payload"])["nodes"]]
        self.assertNotIn("alive", ids("mac 0.1.24 (24)"))
        self.assertNotIn("alive", ids(""))
        self.assertIn("alive", ids("mac 0.1.25 (25)"))
        self.assertIn("alive", ids("linux 0.1.25"))

    def test_direct_entries_are_normalized(self):
        from chat.vpn import normalize_entry
        cases = {"Example.COM": "example.com", "*.example.com": "example.com", ".ru": "ru", "ru": "ru",
                 "=api.example.com": "full:api.example.com", "full:x.org": "full:x.org", "domain:y.net": "y.net",
                 "https://site.io/path": "site.io", "пример.рф": "xn--e1afmkfd.xn--p1ai", ".рф": "xn--p1ai",
                 "1.2.3.4": None, "bad domain": None, "": None, "-x.com": None}
        for raw, want in cases.items():
            self.assertEqual(normalize_entry(raw), want, raw)

    def test_direct_settings_live_in_profile(self):
        """Настройки «напрямую» хранятся на сервере и приходят в подписанном профиле."""
        import json
        import os
        from chat import vpn
        os.environ["VPN_RU_LIST_URL"] = ""          # без сети — снимок списка с NL
        vpn._ru_cache.update(at=None, value=None)
        try:
            c = client_for(self.me)
            r = c.get("/api/vpn/direct/")
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.data["ru"])
            self.assertGreater(r.data["ru_count"], 40)
            r = c.put("/api/vpn/direct/", {"custom": ["Example.com", "=api.foo.io", ".dev", "example.com"]}, format="json")
            self.assertEqual(r.status_code, 200, r.data)
            self.assertEqual(r.data["custom"], ["example.com", "full:api.foo.io", "dev"])
            d = json.loads(c.get("/api/vpn/profile/").data["payload"])["direct"]["domains"]
            for want in ("ru", "su", "xn--p1ai", "yandex.ru", "example.com", "full:api.foo.io", "dev"):
                self.assertIn(want, d)
            # российские выключил — их нет, свои остались
            self.assertEqual(c.put("/api/vpn/direct/", {"ru": False}, format="json").status_code, 200)
            d = json.loads(c.get("/api/vpn/profile/").data["payload"])["direct"]["domains"]
            self.assertNotIn("yandex.ru", d)
            self.assertNotIn("ru", d)
            self.assertIn("example.com", d)
            # мусор не сохраняется
            r = c.put("/api/vpn/direct/", {"custom": ["ok.com", "не домен!"]}, format="json")
            self.assertEqual(r.status_code, 400)
            self.assertEqual(c.get("/api/vpn/direct/").data["custom"], ["example.com", "full:api.foo.io", "dev"])
        finally:
            os.environ.pop("VPN_RU_LIST_URL", None)
            vpn._ru_cache.update(at=None, value=None)

    def test_share_direct_via_bot(self):
        """Поделиться настройками: бот пишет получателю, «Принять» сливает адреса, отправителю — ответ."""
        from .bypen_login import BOT_LOGIN
        from .models import VpnAccess, VpnDirectShare
        self.acc.direct_custom = ["example.com", "full:api.foo.io"]
        self.acc.direct_ru = False
        self.acc.save()
        other_acc = VpnAccess.objects.create(profile=self.other, direct_custom=["mine.org"])
        c = client_for(self.me)
        self.assertEqual(c.post("/api/vpn/direct/share/", {"username": "vpn_me"}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/vpn/direct/share/", {"username": "no_such_x"}, format="json").status_code, 404)
        r = c.post("/api/vpn/direct/share/", {"username": "VPN_OTHER"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        m = Message.objects.filter(sender__user__username=BOT_LOGIN, chat__participants=self.other).latest("created_at")
        self.assertIn("@vpn_me", m.content)
        self.assertIn("example.com", m.content)
        self.assertIn("= api.foo.io", m.content)
        yes, no = m.buttons[0][0]["data"], m.buttons[0][1]["data"]
        # нажать может только получатель
        self.assertNotEqual(client_for(self.me).post(f"/api/messages/{m.id}/press/", {"data": yes}, format="json").status_code, 200)
        p = client_for(self.other).post(f"/api/messages/{m.id}/press/", {"data": yes}, format="json")
        self.assertEqual(p.status_code, 200, p.data)
        other_acc.refresh_from_db()
        self.assertEqual(other_acc.direct_custom, ["mine.org", "example.com", "full:api.foo.io"])
        self.assertFalse(other_acc.direct_ru)
        m.refresh_from_db()
        self.assertEqual(m.buttons, [])
        self.assertIn("приняты", m.content)
        back = Message.objects.filter(sender__user__username=BOT_LOGIN, chat__participants=self.me).latest("created_at")
        self.assertIn("принял", back.content)
        # повторное нажатие ничего не меняет
        client_for(self.other).post(f"/api/messages/{m.id}/press/", {"data": no}, format="json")
        self.assertEqual(VpnDirectShare.objects.get().status, "accepted")
        # отклонение
        c.post("/api/vpn/direct/share/", {"username": "vpn_other"}, format="json")
        m2 = Message.objects.filter(sender__user__username=BOT_LOGIN, chat__participants=self.other).latest("created_at")
        client_for(self.other).post(f"/api/messages/{m2.id}/press/", {"data": m2.buttons[0][1]["data"]}, format="json")
        self.assertEqual(VpnDirectShare.objects.latest("created_at").status, "declined")
        other_acc.refresh_from_db()
        self.assertEqual(len(other_acc.direct_custom), 3)

    def test_ru_list_parses_nl_format(self):
        from chat.vpn import parse_list
        text = "# коммент\nozon.ru\nfull:a.b.ru\nregexp:^.+$\ngeosite:x\nwb.ru   # routebot 2026 @x\n\nozon.ru\n"
        self.assertEqual(parse_list(text), ["ozon.ru", "full:a.b.ru", "wb.ru"])

    def test_profile_without_key_is_unsigned(self):
        r = client_for(self.me).get("/api/vpn/profile/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["sig"], "")

    def test_disabled_access_is_403(self):
        self.acc.enabled = False
        self.acc.save()
        self.assertEqual(client_for(self.me).get("/api/vpn/profile/").status_code, 403)

    def test_report_saves_events(self):
        from .models import VpnReport
        body = {"events": [
            {"node": "alive", "ok": True, "rtt_ms": 95, "net": "cell"},
            {"node": "nope", "ok": False, "error": "timeout", "rtt_ms": -1},
            "мусор",
        ]}
        r = client_for(self.me).post("/api/vpn/report/", body, format="json", HTTP_X_WYX_APP="android 1.0")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["saved"], 2)
        rows = list(VpnReport.objects.order_by("id"))
        self.assertEqual(rows[0].node_id, self.alive.id)
        self.assertEqual(rows[0].rtt_ms, 95)
        self.assertIsNone(rows[1].node)
        self.assertIsNone(rows[1].rtt_ms)
        self.assertEqual(rows[1].app, "android 1.0")
        self.assertEqual(client_for(self.me).post("/api/vpn/report/", {"events": "x"}, format="json").status_code, 400)

    def test_probe_updates_nodes(self):
        from unittest import mock
        from chat.management.commands import vpn_probe
        with mock.patch.object(vpn_probe, "probe_reality", return_value=42), \
             mock.patch.object(vpn_probe, "probe_xhttp", side_effect=RuntimeError("HTTP 502")):
            vpn_probe.run_once()
        self.dead.refresh_from_db(); self.alive.refresh_from_db()
        self.assertTrue(self.dead.ok); self.assertEqual(self.dead.rtt_ms, 42); self.assertIsNotNone(self.dead.last_ok_at)
        self.assertFalse(self.alive.ok); self.assertIn("502", self.alive.last_error)


class BypenLoginTests(TestCase):
    """Вход в Бупень подтверждением от бота (chat/bypen_login.py)."""

    def setUp(self):
        self.me = make_user("bl_me")
        self.me.premium_until = timezone.now() + timedelta(days=1)
        self.me.save(update_fields=["premium_until"])
        self.other = make_user("bl_other")
        self.body = {"username": "BL_ME", "device_id": "bypen-test-device-1", "device_name": "Бупень · Mac",
                     "platform": "mac", "app_version": "0.1.21 (21)"}

    def start(self, **kw):
        return APIClient().post("/api/vpn/login/start/", {**self.body, **kw}, format="json")

    def poll(self, r, secret=None):
        return APIClient().post("/api/vpn/login/poll/", {"id": r.data["id"], "secret": secret or r.data["secret"]}, format="json")

    def bot_message(self):
        from .bypen_login import BOT_LOGIN
        return Message.objects.filter(sender__user__username=BOT_LOGIN, chat__participants=self.me).order_by("-created_at").first()

    def press(self, who, msg, data):
        return client_for(who).post(f"/api/messages/{msg.id}/press/", {"data": data}, format="json")

    def test_approve_gives_tokens_once(self):
        from .models import Device
        r = self.start()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(self.poll(r).data["status"], "pending")
        m = self.bot_message()
        self.assertIn("Подтвердить вход через аккаунт WYX?", m.content)
        self.assertIn("Бупень · Mac", m.content)
        yes = m.buttons[0][0]["data"]
        self.assertTrue(yes.startswith("bl:y:"))
        # чужой секрет и чужая кнопка не работают
        self.assertEqual(self.poll(r, secret="nope").status_code, 404)
        self.assertNotEqual(self.press(self.other, m, yes).status_code, 200)
        p = self.press(self.me, m, yes)
        self.assertEqual(p.status_code, 200, p.data)
        m.refresh_from_db()
        self.assertEqual(m.buttons, [])
        self.assertIn("подтверждён", m.content)
        got = self.poll(r)
        self.assertEqual(got.data["status"], "approved")
        self.assertEqual(got.data["username"], "bl_me")
        # токен рабочий и привязан к устройству
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {got.data['access']}")
        self.assertEqual(c.get("/api/vpn/profile/").status_code, 200)
        self.assertTrue(Device.objects.filter(profile=self.me, device_id="bypen-test-device-1").exists())
        # второй раз токены не выдаются
        again = self.poll(r)
        self.assertEqual(again.data["status"], "used")
        self.assertNotIn("access", again.data)

    def test_deny_and_unknown_user(self):
        r = self.start()
        m = self.bot_message()
        self.assertEqual(self.press(self.me, m, m.buttons[0][1]["data"]).status_code, 200)
        self.assertEqual(self.poll(r).data["status"], "denied")
        self.assertEqual(self.start(username="no_such_user_x").status_code, 404)

    def test_rate_limit_and_replacement(self):
        from datetime import timedelta
        from .models import VpnLogin
        r1 = self.start()
        self.assertEqual(self.start().status_code, 429)      # чаще 15 секунд
        VpnLogin.objects.update(created_at=timezone.now() - timedelta(seconds=20))
        r2 = self.start()
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(self.poll(r1).data["status"], "expired")   # прежний с того же устройства погашен
        self.assertEqual(self.poll(r2).data["status"], "pending")

    def test_expired_request(self):
        from datetime import timedelta
        from .models import VpnLogin
        r = self.start()
        m = self.bot_message()
        VpnLogin.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        p = self.press(self.me, m, m.buttons[0][0]["data"])
        self.assertEqual(p.status_code, 200)
        self.assertEqual(self.poll(r).data["status"], "expired")

    def test_new_regular_user_is_denied_before_bot_message(self):
        from .models import VpnLogin
        self.me.premium_until = timezone.now() - timedelta(seconds=1)
        self.me.save(update_fields=["premium_until"])
        r = self.start()
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.data["code"], "premium_required")
        self.assertFalse(VpnLogin.objects.filter(profile=self.me).exists())
        self.assertIsNone(self.bot_message())

    def test_old_access_keeps_login_after_premium_expires(self):
        from .models import VpnAccess
        VpnAccess.objects.create(profile=self.me, legacy_grant=True)
        self.me.premium_until = timezone.now() - timedelta(seconds=1)
        self.me.save(update_fields=["premium_until"])
        r = self.start()
        self.assertEqual(r.status_code, 200, r.data)
        m = self.bot_message()
        self.assertEqual(self.press(self.me, m, m.buttons[0][0]["data"]).status_code, 200)
        self.assertIn("access", self.poll(r).data)

    def test_expired_new_premium_cannot_complete_pending_login(self):
        r = self.start()
        m = self.bot_message()
        self.me.premium_until = timezone.now() - timedelta(seconds=1)
        self.me.save(update_fields=["premium_until"])
        press = self.press(self.me, m, m.buttons[0][0]["data"])
        self.assertEqual(press.status_code, 200)
        self.assertEqual(press.data["toast_kind"], "error")
        self.assertEqual(self.poll(r).status_code, 403)


class WebAppsOffTests(TestCase):
    """Мини-приложения временно выключены (chat/webapp.webapps_on, WEBAPPS_ENABLED):
    адрес бота не отдаём, не открываем, каталог пуст, новый адрес не поставить."""

    def setUp(self):
        self.owner = make_user("wa_owner")
        self.bot = make_user("wa_bot", is_bot=True, bot_owner=self.owner,
                             webapp_url="https://app.example/", webapp_title="Игра")
        self.me = make_user("wa_me")

    def _all(self, on):
        from unittest import mock
        env = {"WEBAPPS_ENABLED": "1" if on else "0"}
        with mock.patch.dict(os.environ, env):
            c = client_for(self.me)
            card = c.get(f"/api/profiles/by-username/{self.bot.username}/").json()
            init = c.post("/api/webapp/init/", {"bot_id": str(self.bot.id)}, format="json")
            apps = c.get("/api/webapps/").json()["apps"]
            patch = client_for(self.owner).patch(f"/api/bots/{self.bot.id}/", {"webapp_url": "https://other.example/"}, format="json")
            from chat.serializers import MessageSerializer
            from rest_framework import serializers as drf
            try:
                from types import SimpleNamespace
                ctx = {"request": SimpleNamespace(user=SimpleNamespace(profile=self.bot))}
                MessageSerializer(context=ctx).validate_buttons([[{"text": "Открыть", "web_app": {"url": "https://app.example/"}}]])
                button_ok = True
            except drf.ValidationError:
                button_ok = False
        return card, init, apps, patch, button_ok

    def test_off_by_default_everywhere(self):
        card, init, apps, patch, button_ok = self._all(on=False)
        self.assertEqual(card.get("webapp_url"), "")
        self.assertEqual(init.status_code, 404)
        self.assertEqual(apps, [])
        self.assertEqual(patch.status_code, 400)
        self.assertFalse(button_ok)
        self.bot.refresh_from_db()
        self.assertEqual(self.bot.webapp_url, "https://app.example/")  # адрес не стёрт — только скрыт

    def test_switch_brings_it_back(self):
        card, init, apps, patch, button_ok = self._all(on=True)
        self.assertEqual(card.get("webapp_url"), "https://app.example/")
        self.assertEqual(init.status_code, 200)
        self.assertEqual([a["bot"]["username"] for a in apps], ["wa_bot"])
        self.assertEqual(patch.status_code, 200)
        self.assertTrue(button_ok)


class PushReplyTests(TestCase):
    """Ответ из уведомления iPhone: подпись ключом пушей устройства (chat/push_reply.py)."""

    def setUp(self):
        import base64
        from chat.models import Chat, ChatParticipant, PushToken
        self.a, self.b = make_user("pr_a"), make_user("pr_b")
        self.chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=self.chat, user=self.a)
        ChatParticipant.objects.create(chat=self.chat, user=self.b)
        self.secret = base64.b64encode(b"k" * 32).decode()
        PushToken.objects.create(user=self.a, token="fcm-a", platform="ios", secret=self.secret)

    def _post(self, text="Привет из пуша", chat=None, ts=None, sig=None, token="fcm-a"):
        from chat.push_reply import sign
        chat_id = str((chat or self.chat).id)
        ts = int(time.time()) if ts is None else ts
        body = {"token": token, "chat_id": chat_id, "text": text, "ts": ts,
                "sig": sig or sign(self.secret, token, chat_id, ts, text)}
        return APIClient().post("/api/push/reply/", body, format="json"), body

    def test_reply_sends_message_once(self):
        from unittest import mock
        from chat.models import Message
        with mock.patch("chat.fcm.notify_profiles"), mock.patch("chat.fcm.notify_data"):
            r, body = self._post()
            self.assertEqual(r.status_code, 201, r.content)
            m = Message.objects.get(chat=self.chat)
            self.assertEqual((m.sender_id, m.content), (self.a.id, "Привет из пуша"))
            again = APIClient().post("/api/push/reply/", body, format="json")
            self.assertEqual(again.status_code, 409)
        self.assertEqual(Message.objects.filter(chat=self.chat).count(), 1)

    def test_failed_reply_can_be_retried_with_same_signature(self):
        from unittest import mock
        from rest_framework.response import Response
        from chat.push_reply import PushReplyView
        with mock.patch.object(PushReplyView, "_send", side_effect=[
            Response({"error": "Временно недоступно"}, status=503),
            Response({"ok": True}, status=201),
        ]) as send:
            failed, body = self._post()
            retried = APIClient().post("/api/push/reply/", body, format="json")
        self.assertEqual((failed.status_code, retried.status_code), (503, 201))
        self.assertEqual(send.call_count, 2)

    def test_pending_reply_is_not_reported_as_sent(self):
        from django.core.cache import cache
        from chat.push_reply import sign, REPLY_TTL
        ts = int(time.time())
        sig = sign(self.secret, "fcm-a", str(self.chat.id), ts, "Ещё отправляется")
        key = f"push_reply:{sig}"
        cache.set(key, "pending", REPLY_TTL * 2)
        try:
            response, _ = self._post(text="Ещё отправляется", ts=ts, sig=sig)
            self.assertEqual(response.status_code, 503)
        finally:
            cache.delete(key)

    def test_rejects_bad_signature_old_ts_and_foreign_chat(self):
        from chat.models import Chat, ChatParticipant, Message
        self.assertEqual(self._post(sig="AAAA")[0].status_code, 403)
        self.assertEqual(self._post(ts=int(time.time()) - 3600)[0].status_code, 403)
        self.assertEqual(self._post(token="nope")[0].status_code, 403)
        other = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=other, user=self.b)
        self.assertEqual(self._post(chat=other)[0].status_code, 403)
        chan = Chat.objects.create(kind="channel", name="c")
        ChatParticipant.objects.create(chat=chan, user=self.a)
        self.assertEqual(self._post(chat=chan)[0].status_code, 403)
        self.assertFalse(Message.objects.exists())

    def test_reply_clears_phone_notifications(self):
        """Ответил (с компьютера или из пуша) — тихий chat_read на телефоны,
        если пуш по чату был; раньше его слал только mark_chat_as_read."""
        from unittest import mock
        from chat.models import Message
        from chat.presence import note_pushed
        from chat.views import _mark_chat_read_for
        note_pushed([self.a.id], self.chat.id)
        with mock.patch("chat.fcm.notify_data") as nd:
            _mark_chat_read_for(self.chat, self.a)
            _mark_chat_read_for(self.chat, self.a)  # второй раз — пуша уже нет
        self.assertEqual(nd.call_count, 1)
        self.assertEqual(nd.call_args[0][1], {"type": "chat_read", "chat_id": str(self.chat.id)})

    def test_reply_flag_only_for_direct_and_group(self):
        from chat.models import Chat
        from chat.push_reply import can_reply
        self.assertEqual([can_reply(Chat(kind=k)) for k in ("direct", "group", "channel", "secret", "saved")],
                         [True, True, False, False, False])


class ProfileAdminAdultFilterTests(TestCase):
    """Админка: фильтр «возраст 18+» в списке профилей."""

    def test_filter_unconfirmed(self):
        from django.contrib.auth.models import User
        from chat.models import Profile
        sup = User.objects.create_superuser("zz_test_su", "su@example.com", "p")
        for name, adult in (("zz_test_a", True), ("zz_test_b", False)):
            Profile.objects.create(user=User.objects.create_user(name, password="p"), username=name, allow_adult=adult)
        self.client.force_login(sup)
        r = self.client.get("/admin/chat/profile/?adult=no")
        self.assertEqual(r.status_code, 200)
        names = [p.username for p in r.context["cl"].result_list]
        self.assertIn("zz_test_b", names)
        self.assertNotIn("zz_test_a", names)
        r = self.client.get("/admin/chat/profile/?adult=yes")
        self.assertEqual([p.username for p in r.context["cl"].result_list], ["zz_test_a"])


class PremiumTests(TestCase):
    """Оплата WYX Premium через lava.top и обработка вебхуков."""

    def setUp(self):
        from django.contrib.auth.models import User
        from django.core.cache import cache
        from rest_framework.test import APIClient
        from chat.models import Profile
        cache.clear()
        self.client = APIClient()
        u = User.objects.create_user(username="zz_test_prem", password="p")
        self.p = Profile.objects.create(user=u, username="zz_test_prem", email="prem@example.com", email_verified_at=timezone.now())
        u_admin = User.objects.create_user(username="zz_test_adm", password="p")
        self.admin = Profile.objects.create(user=u_admin, username="zz_test_adm", role=Profile.ROLE_ADMIN)
        self.env = {
            "LAVA_API_KEY": "test-lava-api-key",
            "LAVA_WEBHOOK_SECRET": "test-webhook-secret",
            "LAVA_PREMIUM_PRODUCT_ID": "01c180c6-478c-4689-b2db-d06211d490fb",
            "LAVA_PREMIUM_OFFER_ID": "7df3f38a-8cb2-4016-9f69-90fbdcccadf7",
        }

    def test_lookup_checkout_and_webhooks(self):
        from unittest import mock
        from django.utils import timezone
        from chat.models import PremiumOrder
        from chat.serializers import is_premium_profile

        self.assertFalse(is_premium_profile(self.p))
        self.assertFalse(self.p.allow_adult)

        with mock.patch.dict(os.environ, self.env):
            r = self.client.get("/api/premium/lookup/?q=zz_test_prem")
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.data["username"], "zz_test_prem")
            self.assertFalse(r.data["is_premium"])

            fake_invoice = {"id": "ctr-initial-1", "paymentUrl": "https://pay.lava.top/ctr-initial-1", "amount": 149}
            with mock.patch("chat.premium._create_lava_invoice", return_value=fake_invoice) as inv:
                c = self.client.post(
                    "/api/premium/checkout/",
                    {"username": "zz_test_prem", "email": "buyer@example.com", "periodicity": "MONTHLY", "currency": "RUB"},
                    format="json",
                )
            self.assertEqual(c.status_code, 201)
            self.assertEqual(c.data["contract_id"], "ctr-initial-1")
            self.assertEqual(c.data["payment_url"], "https://pay.lava.top/ctr-initial-1")
            self.assertEqual(inv.call_count, 1)
            order_id = c.data["order_id"]

            # Неверный X-Api-Key → 403
            bad = self.client.post(
                "/api/premium/lava/webhook/",
                {"eventType": "payment.success", "contractId": "ctr-initial-1"},
                format="json",
                HTTP_X_API_KEY="wrong",
            )
            self.assertEqual(bad.status_code, 403)

            # Успешная первичная оплата → активирует premium_until на 31 день
            ok = self.client.post(
                "/api/premium/lava/webhook/",
                {"eventType": "payment.success", "contractId": "ctr-initial-1", "amount": 149, "currency": "RUB", "periodicity": "MONTHLY"},
                format="json",
                HTTP_X_API_KEY="test-webhook-secret",
            )
            self.assertEqual(ok.status_code, 200)
            self.p.refresh_from_db()
            self.assertTrue(is_premium_profile(self.p))
            # Покупка премиума сама подтверждает возраст 18+.
            self.assertTrue(self.p.allow_adult)
            first_until = self.p.premium_until
            self.assertIsNotNone(first_until)
            self.assertGreater(first_until, timezone.now())

            # Повторная доставка того же вебхука → идемпотентна, срок не удваивается
            dup = self.client.post(
                "/api/premium/lava/webhook/",
                {"eventType": "payment.success", "contractId": "ctr-initial-1", "amount": 149, "currency": "RUB"},
                format="json",
                HTTP_X_API_KEY="test-webhook-secret",
            )
            self.assertEqual(dup.status_code, 200)
            self.assertTrue(dup.data.get("duplicate"))
            self.p.refresh_from_db()
            self.assertEqual(self.p.premium_until, first_until)

            # Рекуррентное продление (новый contractId + parentContractId) → продлевает от first_until
            ren = self.client.post(
                "/api/premium/lava/webhook/",
                {"eventType": "subscription.recurring.payment.success", "contractId": "ctr-renew-2", "parentContractId": "ctr-initial-1", "amount": 149, "currency": "RUB"},
                format="json",
                HTTP_X_API_KEY="test-webhook-secret",
            )
            self.assertEqual(ren.status_code, 200)
            self.p.refresh_from_db()
            self.assertGreater(self.p.premium_until, first_until)

            # Отмена подписки не обрезает уже оплаченный срок
            canc = self.client.post(
                "/api/premium/lava/webhook/",
                {"eventType": "subscription.cancelled", "contractId": "ctr-initial-1"},
                format="json",
                HTTP_X_API_KEY="test-webhook-secret",
            )
            self.assertEqual(canc.status_code, 200)
            self.p.refresh_from_db()
            self.assertTrue(is_premium_profile(self.p))
            self.assertEqual(PremiumOrder.objects.get(id=order_id).status, PremiumOrder.CANCELLED)

            # Проверка статуса заказа
            st = self.client.get(f"/api/premium/order/{order_id}/")
            self.assertEqual(st.status_code, 200)
            self.assertTrue(st.data["is_premium"])

            # Возврат средств снимает premium_until
            ref = self.client.post(
                "/api/premium/lava/webhook/",
                {"event_type": "refund.success", "contract_id": "ctr-initial-1"},
                format="json",
                HTTP_X_API_KEY="test-webhook-secret",
            )
            self.assertEqual(ref.status_code, 200)
            self.p.refresh_from_db()
            self.assertFalse(is_premium_profile(self.p))
            self.assertIsNone(self.p.premium_until)

    def test_admin_keeps_admin_role_and_direct_email_fallback(self):
        from unittest import mock
        from chat.models import Profile
        from chat.serializers import is_admin_profile, is_premium_profile

        with mock.patch.dict(os.environ, self.env):
            # Оплата напрямую на lava.top (минуя checkout) матчится по подтверждённому email
            r = self.client.post(
                "/api/premium/lava/webhook/",
                {"eventType": "payment.success", "contractId": "ctr-direct-1", "buyer": {"email": "prem@example.com"}, "amount": 1000, "currency": "RUB"},
                format="json",
                HTTP_X_API_KEY="test-webhook-secret",
            )
            self.assertEqual(r.status_code, 200)
            self.p.refresh_from_db()
            self.assertTrue(is_premium_profile(self.p))
            # 1000 RUB → годовой период (> 300 дней)
            self.assertGreater((self.p.premium_until - self.p.created_at).days, 300)

            # Админ с оплаченным premium остаётся админом
            fake_invoice = {"id": "ctr-adm-1", "paymentUrl": "https://pay.lava.top/adm"}
            with mock.patch("chat.premium._create_lava_invoice", return_value=fake_invoice):
                self.client.post("/api/premium/checkout/", {"username": "zz_test_adm", "email": "a@example.com", "periodicity": "MONTHLY"}, format="json")
            self.client.post(
                "/api/premium/lava/webhook/",
                {"eventType": "payment.success", "contractId": "ctr-adm-1"},
                format="json",
                HTTP_X_API_KEY="test-webhook-secret",
            )
            self.admin.refresh_from_db()
            self.assertEqual(self.admin.role, Profile.ROLE_ADMIN)
            self.assertTrue(is_admin_profile(self.admin))
            self.assertTrue(is_premium_profile(self.admin))

    def test_one_time_checkout_bot_and_reminder(self):
        from unittest import mock
        from datetime import timedelta
        from chat.models import Chat, Message, PremiumOrder
        from chat.premium_notifications import premium_bot, deliver_purchase_notification, deliver_due_reminders

        Chat.objects.create(kind="channel", username="WYX_official", avatar_url="/media/wyx.png")
        with mock.patch.dict(os.environ, self.env), mock.patch("chat.premium._create_lava_invoice", return_value={
            "id": "one-time-1", "paymentUrl": "https://pay.lava.top/one-time-1",
        }) as invoice:
            checkout = self.client.post("/api/premium/checkout/", {
                "username": self.p.username, "email": "prem@example.com",
                "periodicity": "ONE_TIME", "currency": "RUB",
            }, format="json")
            self.assertEqual(checkout.status_code, 201)
            self.assertEqual(invoice.call_args.kwargs["offer_id"], "6cc415b1-bc64-4010-803a-3a2dea57417d")
            with mock.patch("chat.views._notify_new_message"):
                paid = self.client.post("/api/premium/lava/webhook/", {
                    "eventType": "payment.success", "contractId": "one-time-1",
                    "product": {"id": "87d1503b-598f-431b-842d-c64a11ab9665"},
                    "amount": 149, "currency": "RUB",
                }, format="json", HTTP_X_API_KEY="test-webhook-secret")
                self.assertEqual(paid.status_code, 200)
                order = PremiumOrder.objects.get(contract_id="one-time-1")
                self.assertEqual(order.periodicity, "ONE_TIME")
                self.assertTrue(deliver_purchase_notification(order.pk))
                self.assertFalse(deliver_purchase_notification(order.pk))
                self.assertEqual(premium_bot().avatar_url, "/media/wyx.png")
                self.assertEqual(Message.objects.filter(sender=premium_bot(), chat__participants=self.p).count(), 1)
                button_message = Message.objects.filter(sender=premium_bot(), chat__participants=self.p).first()
                self.assertEqual(button_message.buttons[0][0]["text"], "Продлить")
                self.client.force_authenticate(user=self.p.user)
                opened = self.client.post(f"/api/messages/{button_message.pk}/press/",
                                          {"data": "premium:open"}, format="json")
                self.assertEqual(opened.data.get("open"), "/profile/premium")
                self.client.force_authenticate(user=None)
                self.assertEqual(deliver_due_reminders(), 0)
                due = timezone.now() + timedelta(days=2, hours=12)
                PremiumOrder.objects.filter(pk=order.pk).update(entitlement_until=due)
                type(self.p).objects.filter(pk=self.p.pk).update(premium_until=due)
                self.assertEqual(deliver_due_reminders(), 1)
                self.assertEqual(deliver_due_reminders(), 0)
                self.assertEqual(Message.objects.filter(sender=premium_bot(), chat__participants=self.p).count(), 2)

    def test_direct_one_time_product_identified_without_checkout(self):
        from unittest import mock
        from chat.models import PremiumOrder
        with mock.patch.dict(os.environ, self.env):
            result = self.client.post("/api/premium/lava/webhook/", {
                "eventType": "payment.success", "contractId": "direct-once-1",
                "buyer": {"email": "prem@example.com"}, "amount": 149,
                "product": {"id": "87d1503b-598f-431b-842d-c64a11ab9665"},
            }, format="json", HTTP_X_API_KEY="test-webhook-secret")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(PremiumOrder.objects.get(contract_id="direct-once-1").periodicity, "ONE_TIME")


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class CollectibleCardTests(TestCase):
    def test_create_issue_and_collect_limited_series(self):
        from pathlib import Path
        from django.conf import settings
        creator = make_user('zz_test_card_author')
        recipient = make_user('zz_test_card_recipient')
        outsider = make_user('zz_test_card_outsider')
        ref = f'cards/{creator.id}/00000000-0000-4000-8000-000000000001.webp'
        path = Path(settings.MEDIA_ROOT) / ref
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'uploaded image')
        author = client_for(creator)
        created = author.post('/api/collectibles/series/', {
            'title': 'First Light', 'artwork_ref': ref, 'effect': 'prism',
            'rarity': 'rare', 'accent': '#a78bfa', 'edition_size': 1,
            'back_content': '# Gift\n- For helping',
        }, format='json')
        self.assertEqual(created.status_code, 201)
        pk = created.data['id']
        issue_url = f'/api/collectibles/series/{pk}/issue/'
        self.assertEqual(client_for(outsider).post(issue_url, {'username': recipient.username}, format='json').status_code, 404)
        issued = author.post(issue_url, {'username': recipient.username, 'note': 'For the launch'}, format='json')
        self.assertEqual((issued.status_code, issued.data['serial']), (201, 1))
        self.assertEqual(author.post(issue_url, {'username': outsider.username}, format='json').status_code, 409)
        self.assertEqual(author.patch(f'/api/collectibles/series/{pk}/', {'title': 'Changed'}, format='json').status_code, 409)
        cards = client_for(recipient).get('/api/collectibles/').data['cards']
        self.assertEqual((len(cards), cards[0]['series']['title'], cards[0]['serial']), (1, 'First Light', 1))
        self.assertEqual((cards[0]['series']['back_content'], cards[0]['note']), ('# Gift\n- For helping', 'For the launch'))
        self.assertEqual(cards[0]['reveal_revision'], 0)
        self.assertEqual(client_for(outsider).get('/api/collectibles/').data['cards'], [])


@override_settings(ALLOWED_HOSTS=["testserver", "localhost"])
class LinkPreviewTests(TestCase):
    def test_parses_opengraph_and_jsonld_product(self):
        from unittest import mock
        from .link_preview import parse_html_metadata

        html = """
        <html><head>
          <title>Шуба из искусственного меха — купить в Снежной Королеве</title>
          <meta property="og:title" content="Шуба из искусственного меха">
          <meta property="og:description" content="Тёплая зимняя модель из новой коллекции">
          <meta property="og:image" content="/media/fur.jpg">
          <script type="application/ld+json">
            {"@context": "https://schema.org", "@type": "Product", "name": "Шуба",
             "offers": {"@type": "Offer", "price": "29990", "priceCurrency": "RUB"}}
          </script>
        </head></html>
        """
        with mock.patch("chat.link_preview._public_host", return_value=True):
            parsed = parse_html_metadata(html, "https://snowqueen.ru/product/shuba-855727003", 200)
        self.assertEqual(parsed["site_name"], "Снежная Королева")
        self.assertTrue(parsed["is_shop"])
        self.assertFalse(parsed["blocked"])
        self.assertEqual(parsed["title"], "Шуба из искусственного меха")
        self.assertEqual(parsed["price"], "29 990 ₽")
        self.assertEqual(parsed["image"], "https://snowqueen.ru/media/fur.jpg")
        self.assertTrue(parsed["has_preview"])

    def test_antibot_interstitial_returns_store_branding_without_garbage_title(self):
        from .link_preview import parse_html_metadata

        html = '<html><head><title>Antibot Captcha</title></head><body><div class="captcha-wrapper"></div></body></html>'
        parsed = parse_html_metadata(html, "https://www.ozon.ru/product/123/", 200)
        self.assertTrue(parsed["blocked"])
        self.assertFalse(parsed["has_preview"])
        self.assertEqual(parsed["site_name"], "Ozon")
        self.assertTrue(parsed["is_shop"])
        self.assertEqual(parsed["title"], "")
        self.assertIsNone(parsed["image"])

    def test_endpoint_blocks_private_ips(self):
        user = make_user("zz_test_lp_user")
        c = client_for(user)
        r1 = c.get("/api/link-preview/", {"url": "http://127.0.0.1/admin"})
        r2 = c.get("/api/link-preview/", {"url": "http://169.254.169.254/latest/meta-data/"})
        r3 = c.get("/api/link-preview/", {"url": "ftp://example.com"})
        self.assertEqual((r1.status_code, r1.data["detail"]), (400, "non-public host"))
        self.assertEqual((r2.status_code, r2.data["detail"]), (400, "non-public host"))
        self.assertEqual((r3.status_code, r3.data["detail"]), (400, "invalid url"))


@override_settings(ALLOWED_HOSTS=["testserver", "localhost"])
class MinorPurchaseGateTests(TestCase):
    def test_minor_account_blocked_from_pzd_premium_and_pet_purchases(self):
        from chat.models import PetEdition, Profile
        from chat.premium_notifications import premium_bot

        minor = make_user("zz_test_minor4")
        Profile.objects.filter(id=minor.id).update(allow_adult=False)
        adult = make_user("zz_test_adult18")
        Profile.objects.filter(id=adult.id).update(allow_adult=True)

        PetEdition.objects.update_or_create(
            species="tree",
            defaults={"edition_size": 100, "price_pzd": 25, "auto": "premium", "active": True},
        )

        cm = client_for(minor)
        self.assertEqual(cm.get("/api/pzd/wallet/").status_code, 403)
        self.assertEqual(cm.get("/api/pzd/packs/").status_code, 403)
        self.assertEqual(cm.post("/api/pzd/checkout/", {"pack_id": "pzd_10", "email": "a@b.ru"}, format="json").status_code, 403)
        self.assertEqual(cm.post("/api/pets/editions/buy/", {"species": "tree"}, format="json").status_code, 403)
        self.assertEqual(cm.post("/api/premium/checkout/", {"username": minor.username, "email": "a@b.ru"}, format="json").status_code, 403)

        gifts_minor = cm.get("/api/pets/gifts/")
        self.assertEqual(gifts_minor.status_code, 200)
        ed = next(e for e in gifts_minor.data["editions"] if e["species"] == "tree")
        self.assertEqual(ed["price_pzd"], 0)
        self.assertEqual(ed["auto"], "manual")

        self.assertTrue(premium_bot().hide_from_search)

        ca = client_for(adult)
        self.assertEqual(ca.get("/api/pzd/wallet/").status_code, 200)
        self.assertEqual(ca.get("/api/pzd/packs/").status_code, 200)
        gifts_adult = ca.get("/api/pets/gifts/")
        self.assertEqual(gifts_adult.status_code, 200)
        ed_adult = next(e for e in gifts_adult.data["editions"] if e["species"] == "tree")
        self.assertEqual(ed_adult["price_pzd"], 25)
        self.assertEqual(ed_adult["auto"], "premium")


class CallSignalRaceTests(TransactionTestCase):
    """Гонка сигналов звонка между несколькими устройствами одного пользователя:
    поздний call_reject от телефона не должен убивать уже принятый разговор."""

    def setUp(self):
        from .models import CallParticipant, CallSession

        self.caller = make_user("zz_call_caller")
        self.callee = make_user("zz_call_callee")
        self.chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=self.chat, user=self.caller)
        ChatParticipant.objects.create(chat=self.chat, user=self.callee)
        self.session = CallSession.objects.create(
            chat=self.chat,
            initiator=self.caller,
            call_type="audio",
            status="ringing",
        )
        CallParticipant.objects.create(call=self.session, user=self.caller)
        CallParticipant.objects.create(call=self.session, user=self.callee)

    def _run_signal(self, actor_profile, signal_type, extra=None):
        from unittest import mock
        from asgiref.sync import async_to_sync
        from .consumers import UserConsumer

        sent = []

        class FakeLayer:
            async def group_send(self, group, event):
                sent.append((group, event))

        consumer = UserConsumer()
        consumer.user = User.objects.get(pk=actor_profile.user_id)
        consumer.channel_name = "specific.test!chan1"
        consumer.channel_layer = FakeLayer()

        data = {
            "call_id": str(self.session.id),
            "chat_id": str(self.chat.id),
            **(extra or {}),
        }
        with mock.patch("chat.fcm.notify_data"), mock.patch("chat.apns_voip.notify_voip"):
            async_to_sync(consumer.handle_call_signal)(signal_type, {"data": data})
        return sent

    def test_reject_on_ringing_marks_rejected_and_notifies_peer(self):
        sent = self._run_signal(
            self.callee,
            "call_reject",
            {"to_user_id": str(self.caller.id), "device_id": "phone-1"},
        )
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, "rejected")
        peer_signals = [
            ev.get("signal_type")
            for grp, ev in sent
            if grp == f"user_{self.caller.id}" and ev.get("type") == "call_signal_notification"
        ]
        self.assertEqual(peer_signals, ["call_reject"])

    def test_late_reject_on_active_call_is_ignored(self):
        self._run_signal(
            self.callee,
            "call_accept",
            {"to_user_id": str(self.caller.id), "device_id": "pc-1"},
        )
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, "active")

        sent = self._run_signal(
            self.callee,
            "call_reject",
            {"to_user_id": str(self.caller.id), "device_id": "phone-1"},
        )
        self.session.refresh_from_db()
        self.caller.refresh_from_db()
        self.callee.refresh_from_db()
        self.assertEqual(self.session.status, "active")
        self.assertEqual(self.caller.call_status, "in_call")
        self.assertEqual(self.callee.call_status, "in_call")
        self.assertEqual(sent, [])

    def test_accept_on_ended_call_is_ignored(self):
        self._run_signal(
            self.caller,
            "call_end",
            {"to_user_id": str(self.callee.id), "status": "ended"},
        )
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, "ended")

        sent = self._run_signal(
            self.callee,
            "call_accept",
            {"to_user_id": str(self.caller.id), "device_id": "pc-1"},
        )
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, "ended")
        self.assertEqual(sent, [])


class MessageOrderingAndDedupTests(TestCase):
    """Идемпотентная отправка по client_id и порядок по client_sent_at."""

    def setUp(self):
        self.sender = make_user("ord_sender")
        self.peer = make_user("ord_peer")
        self.chat = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=self.chat, user=self.sender)
        ChatParticipant.objects.create(chat=self.chat, user=self.peer)
        self.c_sender = client_for(self.sender)
        self.c_peer = client_for(self.peer)

    def test_duplicate_client_id_returns_existing_message(self):
        now = timezone.now()
        payload = {
            "chat": str(self.chat.id),
            "content": "привет",
            "client_id": "cid-dup-1",
            "client_sent_at": now.isoformat(),
        }
        r1 = self.c_sender.post("/api/messages/", payload, format="json")
        self.assertEqual(r1.status_code, 201, r1.data)

        r2 = self.c_sender.post("/api/messages/", payload, format="json")
        self.assertEqual(r2.status_code, 200, r2.data)
        self.assertEqual(r1.data["id"], r2.data["id"])
        self.assertEqual(Message.objects.filter(chat=self.chat).count(), 1)

    def test_delayed_earlier_message_keeps_order_and_sync_does_not_skip(self):
        base = timezone.now()
        t_first = (base - timedelta(seconds=6)).isoformat()
        t_second = (base - timedelta(seconds=1)).isoformat()

        # Второе сообщение ушло и долетело первым.
        r2 = self.c_sender.post(
            "/api/messages/",
            {
                "chat": str(self.chat.id),
                "content": "второе",
                "client_id": "cid-2",
                "client_sent_at": t_second,
            },
            format="json",
        )
        self.assertEqual(r2.status_code, 201, r2.data)

        # Собеседник синхронизировался сразу после второго.
        s1 = self.c_peer.get(f"/api/messages/sync/?chat={self.chat.id}")
        self.assertEqual(s1.status_code, 200)
        since_cursor = s1.data["now"]
        self.assertEqual([m["content"] for m in s1.data["messages"]], ["второе"])

        # Первое сообщение задержалось и доехало позже, но со своим client_sent_at.
        r1 = self.c_sender.post(
            "/api/messages/",
            {
                "chat": str(self.chat.id),
                "content": "первое",
                "client_id": "cid-1",
                "client_sent_at": t_first,
            },
            format="json",
        )
        self.assertEqual(r1.status_code, 201, r1.data)

        m1 = Message.objects.get(id=r1.data["id"])
        m2 = Message.objects.get(id=r2.data["id"])
        self.assertLess(m1.created_at, m2.created_at)

        # Приращение sync(since=...) по updated_at не теряет задержанное сообщение.
        s2 = self.c_peer.get("/api/messages/sync/", {"chat": str(self.chat.id), "since": since_cursor})
        self.assertEqual(s2.status_code, 200)
        self.assertEqual([m["id"] for m in s2.data["messages"]], [str(m1.id)])

        # Полная выборка отдаёт строгий порядок: сначала «первое», потом «второе».
        full = self.c_peer.get(f"/api/messages/sync/?chat={self.chat.id}")
        self.assertEqual(full.status_code, 200)
        self.assertEqual([m["content"] for m in full.data["messages"]], ["первое", "второе"])

    def test_client_sent_at_clamping_future_and_extreme_skew(self):
        before = timezone.now()
        future_iso = (before + timedelta(seconds=2)).isoformat()
        r_fut = self.c_sender.post(
            "/api/messages/",
            {
                "chat": str(self.chat.id),
                "content": "будущее",
                "client_id": "cid-fut",
                "client_sent_at": future_iso,
            },
            format="json",
        )
        self.assertEqual(r_fut.status_code, 201, r_fut.data)
        after = timezone.now()
        m_fut = Message.objects.get(id=r_fut.data["id"])
        self.assertLessEqual(m_fut.created_at, after)
        self.assertIsNotNone(m_fut.client_sent_at)

        stale = timezone.now() - timedelta(minutes=10)
        r_old = self.c_sender.post(
            "/api/messages/",
            {
                "chat": str(self.chat.id),
                "content": "сильный рассинхрон",
                "client_id": "cid-old",
                "client_sent_at": stale.isoformat(),
            },
            format="json",
        )
        self.assertEqual(r_old.status_code, 201, r_old.data)
        m_old = Message.objects.get(id=r_old.data["id"])
        self.assertEqual(m_old.client_sent_at, stale)
        self.assertGreater(m_old.created_at, timezone.now() - timedelta(seconds=10))

    def test_legacy_requests_without_client_meta_do_not_conflict(self):
        r1 = self.c_sender.post("/api/messages/", {"chat": str(self.chat.id), "content": "без id 1"}, format="json")
        r2 = self.c_sender.post("/api/messages/", {"chat": str(self.chat.id), "content": "без id 2"}, format="json")
        self.assertEqual(r1.status_code, 201)
        self.assertEqual(r2.status_code, 201)
        self.assertNotEqual(r1.data["id"], r2.data["id"])
        self.assertEqual(Message.objects.filter(chat=self.chat).count(), 2)


class RoomsStage1Tests(TestCase):
    """Роли в комнатах, совместные плейлисты, предложения, режим мемов, «В комнату» и автоочистка видео."""

    def setUp(self):
        self.owner = make_user("rm_owner")
        self.mod = make_user("rm_mod")
        self.dj = make_user("rm_dj")
        self.guest = make_user("rm_guest")
        self.stranger = make_user("rm_stranger")
        for peer in (self.mod, self.dj, self.guest):
            ch = Chat.objects.create(kind="direct")
            ChatParticipant.objects.create(chat=ch, user=self.owner)
            ChatParticipant.objects.create(chat=ch, user=peer)
        self.c_owner = client_for(self.owner)
        self.c_mod = client_for(self.mod)
        self.c_dj = client_for(self.dj)
        self.c_guest = client_for(self.guest)
        self.c_stranger = client_for(self.stranger)

    def test_room_roles_and_guest_policies(self):
        from .models import Playlist, PlaylistTrack, Room

        pl = Playlist.objects.create(owner=self.owner, name="Room Beats")
        PlaylistTrack.objects.create(playlist=pl, file_url="/media/t1.mp3", title="T1", duration=120, position=1)
        res = self.c_owner.post(
            "/api/rooms/",
            {"name": "Party", "visibility": "contacts", "guest_policy": "suggest", "mode": "music", "playlist_id": str(pl.id)},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        rid = res.data["room"]["id"]

        # Владелец назначает модератора и диджея по username
        r_mod = self.c_owner.post(f"/api/rooms/{rid}/members/", {"username": f"@{self.mod.username}", "role": "moderator"}, format="json")
        self.assertEqual(r_mod.status_code, 200, r_mod.data)
        r_dj = self.c_owner.post(f"/api/rooms/{rid}/members/", {"username": self.dj.username, "role": "dj"}, format="json")
        self.assertEqual(r_dj.status_code, 200, r_dj.data)

        # Модератор может ставить на паузу, но не может назначать роли
        self.assertEqual(self.c_mod.post(f"/api/rooms/{rid}/control/", {"action": "pause"}, format="json").status_code, 200)
        self.assertEqual(self.c_mod.post(f"/api/rooms/{rid}/members/", {"user_id": str(self.guest.id), "role": "dj"}, format="json").status_code, 403)

        # DJ не может управлять плеером, но может напрямую добавить видео и удалить своё
        self.assertEqual(self.c_dj.post(f"/api/rooms/{rid}/control/", {"action": "resume"}, format="json").status_code, 403)
        r_add = self.c_dj.post(f"/api/rooms/{rid}/content/", {"kind": "video", "url": "/media/v_dj.mp4", "title": "DJ Clip"}, format="json")
        self.assertEqual(r_add.status_code, 201, r_add.data)
        self.assertFalse(r_add.data["suggested"])
        vid_id = r_add.data["video_queue"][0]["id"]
        # Другой гость не удалит видео диджея, сам DJ и модератор — могут
        self.assertEqual(self.c_guest.delete(f"/api/rooms/{rid}/content/", {"kind": "video", "item_id": vid_id}, format="json").status_code, 404)
        self.assertEqual(self.c_dj.delete(f"/api/rooms/{rid}/content/", {"kind": "video", "item_id": vid_id}, format="json").status_code, 200)

        # Гость при guest_policy='suggest' создаёт предложение, модератор одобряет в очередь
        r_sugg = self.c_guest.post(f"/api/rooms/{rid}/content/", {"kind": "video", "url": "/media/v_guest.mp4", "title": "Guest Clip"}, format="json")
        self.assertEqual(r_sugg.status_code, 201, r_sugg.data)
        self.assertTrue(r_sugg.data["suggested"])
        sid = r_sugg.data["suggestion"]["id"]

        r_app = self.c_mod.post(f"/api/rooms/{rid}/suggestions/", {"suggestion_id": sid, "action": "approve", "mode": "now"}, format="json")
        self.assertEqual(r_app.status_code, 200, r_app.data)
        self.assertEqual(r_app.data["room"]["mode"], "video")
        self.assertEqual(r_app.data["video"]["url"], "/media/v_guest.mp4")

        # При guest_policy='listen' гость получает 403 на добавление
        self.assertEqual(self.c_owner.patch(f"/api/rooms/{rid}/", {"guest_policy": "listen"}, format="json").status_code, 200)
        self.assertEqual(self.c_guest.post(f"/api/rooms/{rid}/content/", {"kind": "meme", "url": "/media/m1.jpg"}, format="json").status_code, 403)
        self.assertTrue(Room.objects.filter(id=rid, guest_policy="listen").exists())

    def test_collaborative_playlist_permissions_and_listing(self):
        from .models import Playlist, PlaylistTrack

        pl = Playlist.objects.create(owner=self.owner, name="Shared Mix", contribute_policy="owner")
        own_t = PlaylistTrack.objects.create(playlist=pl, file_url="/media/own.mp3", title="Own", duration=60, position=1)

        # Пока owner-only, гость добавить не может
        ch = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=ch, user=self.guest)
        msg = Message.objects.create(chat=ch, sender=self.guest, file_url="/media/g_track.mp3", file_name="guest_song.mp3")
        self.assertEqual(self.c_guest.post(f"/api/playlists/{pl.id}/tracks/", {"message_id": str(msg.id)}, format="json").status_code, 404)

        # Владелец добавляет соавтора (self.guest)
        r_col = self.c_owner.post(f"/api/playlists/{pl.id}/collaborators/", {"username": self.guest.username}, format="json")
        self.assertEqual(r_col.status_code, 200, r_col.data)

        # Совместный плейлист появляется в разделе collab
        r_list = self.c_guest.get("/api/playlists/")
        self.assertEqual(r_list.status_code, 200)
        self.assertEqual([p["id"] for p in r_list.data["collab"]], [str(pl.id)])

        # Соавтор добавляет свой трек и удаляет его, но не может удалить трек владельца
        r_add = self.c_guest.post(f"/api/playlists/{pl.id}/tracks/", {"message_id": str(msg.id)}, format="json")
        self.assertEqual(r_add.status_code, 201, r_add.data)
        added_id = r_add.data["track"]["id"]
        self.assertEqual(r_add.data["track"]["added_by"]["id"], str(self.guest.id))
        self.assertEqual(self.c_guest.delete(f"/api/playlists/{pl.id}/tracks/{own_t.id}/").status_code, 404)
        self.assertEqual(self.c_guest.delete(f"/api/playlists/{pl.id}/tracks/{added_id}/").status_code, 204)

    def test_memes_mode_and_chat_to_room(self):
        res = self.c_owner.post("/api/rooms/", {"name": "Memes", "mode": "memes"}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        rid = res.data["room"]["id"]

        ch = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=ch, user=self.owner)
        img1 = Message.objects.create(chat=ch, sender=self.owner, file_url="/media/m1.png", file_name="m1.png", content="Первый мем")
        img2 = Message.objects.create(chat=ch, sender=self.owner, file_url="/media/m2.gif", file_name="m2.gif", content="Второй мем")

        # Чужой не может взять сообщение из чужого чата
        self.assertIn(self.c_stranger.post(f"/api/rooms/{rid}/content/", {"kind": "meme", "message_id": str(img1.id)}, format="json").status_code, (403, 404))

        self.assertEqual(self.c_owner.post(f"/api/rooms/{rid}/content/", {"kind": "meme", "message_id": str(img1.id)}, format="json").status_code, 201)
        self.assertEqual(self.c_owner.post(f"/api/rooms/{rid}/content/", {"kind": "meme", "message_id": str(img2.id)}, format="json").status_code, 201)

        r_next = self.c_owner.post(f"/api/rooms/{rid}/control/", {"action": "meme_next"}, format="json")
        self.assertEqual(r_next.status_code, 200)
        self.assertEqual(r_next.data["memes"]["index"], 1)
        self.assertEqual(r_next.data["memes"]["count"], 2)

        r_iv = self.c_owner.post(f"/api/rooms/{rid}/control/", {"action": "meme_interval", "interval": 15}, format="json")
        self.assertEqual(r_iv.status_code, 200)
        self.assertEqual(r_iv.data["memes"]["interval"], 15)

    def test_unused_room_video_cleanup_respects_references(self):
        from unittest.mock import patch
        from .models import Room, RoomVideoItem
        from .rooms import cleanup_unused_room_videos

        room = Room.objects.create(owner=self.owner, name="CleanupRoom", mode="video")
        old = timezone.now() - timedelta(days=8)

        # Это видео есть в сообщении — удалять из S3 нельзя!
        ch = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=ch, user=self.owner)
        Message.objects.create(chat=ch, sender=self.owner, video_url="s3://rooms_videos/keep.mp4")

        RoomVideoItem.objects.create(room=room, url="s3://rooms_videos/keep.mp4", title="Keep", last_played_at=old)
        RoomVideoItem.objects.create(room=room, url="s3://rooms_videos/drop.mp4", title="Drop", last_played_at=old)

        deleted_keys = []
        with patch("chat.s3.s3_enabled", return_value=True), patch("chat.s3.delete_file", side_effect=lambda k: deleted_keys.append(k) or True):
            removed = cleanup_unused_room_videos(days=7)

        self.assertEqual(removed, 1)
        self.assertEqual(deleted_keys, ["rooms_videos/drop.mp4"])
        self.assertEqual(RoomVideoItem.objects.filter(room=room).count(), 0)


def _bencode_encode(val):
    if isinstance(val, int):
        return f"i{val}e".encode("ascii")
    if isinstance(val, bytes):
        return f"{len(val)}:".encode("ascii") + val
    if isinstance(val, str):
        b = val.encode("utf-8")
        return f"{len(b)}:".encode("ascii") + b
    if isinstance(val, list):
        return b"l" + b"".join(_bencode_encode(x) for x in val) + b"e"
    if isinstance(val, dict):
        items = sorted((k.encode("utf-8") if isinstance(k, str) else k, v) for k, v in val.items())
        return b"d" + b"".join(_bencode_encode(k) + _bencode_encode(v) for k, v in items) + b"e"
    raise TypeError(type(val))


class RoomsStage2TorrentsTests(TestCase):
    """Проверка безопасности .torrent/magnet, ffprobe-контейнеров, распределителя нод и прав в комнате."""

    def setUp(self):
        self.owner = make_user("t2_owner")
        self.guest = make_user("t2_guest")
        ch = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=ch, user=self.owner)
        ChatParticipant.objects.create(chat=ch, user=self.guest)
        self.c_owner = client_for(self.owner)
        self.c_guest = client_for(self.guest)

    def _make_single_torrent(self, name="movie.mp4", length=150 * 1024 * 1024):
        return _bencode_encode({
            "info": {
                "name": name,
                "length": length,
                "piece length": 262144,
                "pieces": b"\x00" * 20,
            }
        })

    def _make_multi_torrent(self, entries):
        return _bencode_encode({
            "info": {
                "name": "Pack",
                "files": entries,
                "piece length": 262144,
                "pieces": b"\x00" * 20,
            }
        })

    def test_bencode_validator_security_checks(self):
        from .torrents import MAX_VIDEO_BYTES, TorrentValidationError, parse_torrent_bytes, validate_torrent_files

        # 1. Валидный одиночный mp4
        parsed = parse_torrent_bytes(self._make_single_torrent("film.mp4", 900 * 1024 * 1024))
        self.assertEqual(len(parsed["info_hash"]), 40)
        chosen, cands = validate_torrent_files(parsed["files"])
        self.assertEqual(chosen["name"], "film.mp4")
        self.assertEqual(len(cands), 1)

        # 2. Многофайловая раздача: выбираем самую большую серию
        multi = self._make_multi_torrent([
            {"path": ["ep1.mkv"], "length": 400 * 1024 * 1024},
            {"path": ["ep2.mkv"], "length": 700 * 1024 * 1024},
            {"path": ["subs.srt"], "length": 50 * 1024},
        ])
        pm = parse_torrent_bytes(multi)
        chosen_m, cands_m = validate_torrent_files(pm["files"])
        self.assertEqual(chosen_m["name"], "ep2.mkv")
        self.assertEqual(len(cands_m), 2)

        # 3. Исполняемый файл внутри торрента блокирует весь торрент
        bad_exe = parse_torrent_bytes(self._make_multi_torrent([
            {"path": ["movie.mp4"], "length": 100 * 1024 * 1024},
            {"path": ["codec_setup.exe"], "length": 2 * 1024 * 1024},
        ]))
        with self.assertRaises(TorrentValidationError):
            validate_torrent_files(bad_exe["files"])

        # 4. Path traversal (..) и симлинки отклоняются
        bad_trav = parse_torrent_bytes(self._make_multi_torrent([
            {"path": ["..", "evil.mp4"], "length": 100 * 1024 * 1024},
        ]))
        with self.assertRaises(TorrentValidationError):
            validate_torrent_files(bad_trav["files"])

        bad_sym = parse_torrent_bytes(self._make_multi_torrent([
            {"path": ["link.mp4"], "length": 100 * 1024 * 1024, "attr": b"l"},
        ]))
        with self.assertRaises(TorrentValidationError):
            validate_torrent_files(bad_sym["files"])

        # 5. Лимит > 5 ГБ отклоняется
        too_big = parse_torrent_bytes(self._make_single_torrent("huge.mkv", MAX_VIDEO_BYTES + 1024))
        with self.assertRaises(TorrentValidationError):
            validate_torrent_files(too_big["files"])

        # 6. Торрент без видеофайлов отклоняется
        no_vid = parse_torrent_bytes(self._make_single_torrent("readme.txt", 1024))
        with self.assertRaises(TorrentValidationError):
            validate_torrent_files(no_vid["files"])

    def test_validate_video_container_ffprobe(self):
        import json as _json
        import tempfile
        from unittest.mock import MagicMock, patch
        from .torrents import TorrentValidationError, validate_video_container

        with tempfile.NamedTemporaryFile(suffix=".mkv") as tmp:
            tmp.write(b"fake-header")
            tmp.flush()

            ok_mkv = MagicMock(
                returncode=0,
                stdout=_json.dumps({
                    "format": {"format_name": "matroska,webm", "duration": "120.5"},
                    "streams": [
                        {"codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080},
                        {"codec_type": "audio", "codec_name": "ac3"},
                    ],
                }),
            )
            with patch("subprocess.run", return_value=ok_mkv):
                meta = validate_video_container(tmp.name)
            self.assertTrue(meta["needs_remux"])
            self.assertEqual(meta["duration"], 120.5)

            bad_html = MagicMock(
                returncode=0,
                stdout=_json.dumps({
                    "format": {"format_name": "tty", "duration": "1.0"},
                    "streams": [],
                }),
            )
            with patch("subprocess.run", return_value=bad_html):
                with self.assertRaises(TorrentValidationError):
                    validate_video_container(tmp.name)

    def test_storage_distributor_and_api_lifecycle(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from .models import RoomTorrentJob, StorageNode
        from .torrents import pick_best_storage_node

        # Нода diwatch (6 ГБ свободно, без libtorrent) vs win-node (66 ГБ свободно, с libtorrent)
        StorageNode.objects.create(
            node_id="diwatch", platform="linux",
            free_bytes=6 * 1024**3, total_bytes=87 * 1024**3,
            has_libtorrent=False, has_s3=True, active_jobs=0,
        )
        StorageNode.objects.create(
            node_id="win-node", platform="windows",
            free_bytes=66 * 1024**3, total_bytes=90 * 1024**3,
            has_libtorrent=True, has_s3=True, active_jobs=0,
        )
        best = pick_best_storage_node(1024**3)
        self.assertIsNotNone(best)
        self.assertEqual(best.node_id, "win-node")

        r = self.c_owner.post("/api/rooms/", {"name": "Cinema", "visibility": "contacts", "guest_policy": "suggest", "mode": "video"}, format="json")
        self.assertEqual(r.status_code, 201)
        rid = r.data["room"]["id"]

        raw = self._make_single_torrent("cinema.mp4", 800 * 1024 * 1024)
        # inspect
        up_inspect = SimpleUploadedFile("cinema.torrent", raw, content_type="application/x-bittorrent")
        ri = self.c_guest.post(f"/api/rooms/{rid}/torrent/inspect/", {"file": up_inspect}, format="multipart")
        self.assertEqual(ri.status_code, 200, ri.data)
        self.assertEqual(ri.data["files"][0]["name"], "cinema.mp4")

        # Гость (suggest) -> awaiting_approval
        up_sub = SimpleUploadedFile("cinema.torrent", raw, content_type="application/x-bittorrent")
        rs = self.c_guest.post(f"/api/rooms/{rid}/torrent/", {"file": up_sub}, format="multipart")
        self.assertEqual(rs.status_code, 201, rs.data)
        self.assertTrue(rs.data["awaiting_approval"])
        jid = rs.data["job_id"]
        self.assertEqual(RoomTorrentJob.objects.get(id=jid).status, "awaiting_approval")

        # Владелец одобряет -> queued на win-node
        ra = self.c_owner.post(f"/api/rooms/{rid}/torrent/{jid}/", {"action": "approve", "play_now": True}, format="json")
        self.assertEqual(ra.status_code, 200, ra.data)
        j = RoomTorrentJob.objects.get(id=jid)
        self.assertEqual(j.status, "queued")
        self.assertEqual(j.assigned_node, "win-node")
        self.assertTrue(j.play_now)

        # Отмена очищает torrent_b64
        rc = self.c_guest.delete(f"/api/rooms/{rid}/torrent/{jid}/")
        self.assertEqual(rc.status_code, 200)
        j.refresh_from_db()
        self.assertEqual(j.status, "cancelled")
        self.assertEqual(j.torrent_b64, "")


class RoomsStage3Tests(TestCase):
    """Этап 3: субтитры из раздач, SSRF-проверка URL, автопереход и порядок очереди, мониторинг нод."""

    def setUp(self):
        self.owner = make_user("s3_owner")
        self.c_owner = client_for(self.owner)

    def test_srt_to_vtt_and_subtitle_picker(self):
        from .torrents import pick_matching_subtitle, srt_to_vtt

        vtt = srt_to_vtt("1\r\n00:00:01,500 --> 00:00:03,250\r\nПривет, мир!\r\n".encode("utf-8"))
        txt = vtt.decode("utf-8")
        self.assertTrue(txt.startswith("WEBVTT\n\n"))
        self.assertIn("00:00:01.500 --> 00:00:03.250", txt)
        self.assertIn("Привет, мир!", txt)

        video = {"index": 0, "path": "Film/movie.mkv", "name": "movie.mkv", "ext": ".mkv", "size": 500 * 1024 * 1024}
        files = [
            video,
            {"index": 1, "path": "Other/other.srt", "name": "other.srt", "ext": ".srt", "size": 20000},
            {"index": 2, "path": "Film/movie.en.srt", "name": "movie.en.srt", "ext": ".srt", "size": 25000},
            {"index": 3, "path": "Film/movie.ru.srt", "name": "movie.ru.srt", "ext": ".srt", "size": 26000},
        ]
        chosen_sub = pick_matching_subtitle(files, video)
        self.assertIsNotNone(chosen_sub)
        self.assertEqual(chosen_sub["index"], 3)

    def test_validate_video_url_ssrf_protection(self):
        import socket
        from unittest.mock import patch
        from .torrents import TorrentValidationError, validate_video_url

        for bad in ("file:///etc/passwd", "http://127.0.0.1/v.mp4", "http://10.10.0.1/x.mp4", "http://169.254.169.254/latest", "http://localhost:8000/a.mp4"):
            with self.assertRaises(TorrentValidationError):
                validate_video_url(bad)

        fake_pub = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]
        with patch("socket.getaddrinfo", return_value=fake_pub):
            self.assertEqual(validate_video_url("https://example.com/watch?v=123"), "https://example.com/watch?v=123")

        fake_priv = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.168.1.5", 80))]
        with patch("socket.getaddrinfo", return_value=fake_priv):
            with self.assertRaises(TorrentValidationError):
                validate_video_url("https://rebind.example.com/v.mp4")

    def test_video_queue_next_ended_reorder_and_subtitles(self):
        from .models import Room, RoomVideoItem

        r = self.c_owner.post("/api/rooms/", {"name": "Series", "mode": "video"}, format="json")
        self.assertEqual(r.status_code, 201)
        rid = r.data["room"]["id"]
        room = Room.objects.get(id=rid)

        v1 = RoomVideoItem.objects.create(room=room, url="/media/rooms_videos/ep1.mp4", subtitle_url="/media/rooms_videos/ep1.vtt", title="Ep 1", position=1)
        v2 = RoomVideoItem.objects.create(room=room, url="/media/rooms_videos/ep2.mp4", subtitle_url="/media/rooms_videos/ep2.vtt", title="Ep 2", position=2)

        rp1 = self.c_owner.post(f"/api/rooms/{rid}/control/", {"action": "video_play_item", "item_id": str(v1.id)}, format="json")
        self.assertEqual(rp1.status_code, 200)
        self.assertEqual(rp1.data["video"]["subtitle_url"], "/media/rooms_videos/ep1.vtt")

        rend = self.c_owner.post(f"/api/rooms/{rid}/control/", {"action": "video_ended"}, format="json")
        self.assertEqual(rend.status_code, 200)
        self.assertEqual(rend.data["video"]["url"], "/media/rooms_videos/ep2.mp4")
        self.assertEqual(rend.data["video"]["subtitle_url"], "/media/rooms_videos/ep2.vtt")
        self.assertTrue(rend.data["video"]["playing"])

        # Конец последнего видео ставит паузу
        rend2 = self.c_owner.post(f"/api/rooms/{rid}/control/", {"action": "video_ended"}, format="json")
        self.assertEqual(rend2.status_code, 200)
        self.assertFalse(rend2.data["video"]["playing"])

        # Смена порядка очереди [v2, v1] -> video_next от v2 перейдёт к v1
        rre = self.c_owner.post(f"/api/rooms/{rid}/control/", {"action": "video_reorder", "ids": [str(v2.id), str(v1.id)]}, format="json")
        self.assertEqual(rre.status_code, 200)
        self.assertEqual([x["id"] for x in rre.data["video_queue"]], [str(v2.id), str(v1.id)])
        rnxt = self.c_owner.post(f"/api/rooms/{rid}/control/", {"action": "video_next"}, format="json")
        self.assertEqual(rnxt.data["video"]["url"], "/media/rooms_videos/ep1.mp4")

    def test_url_job_routing_and_storage_metrics(self):
        import socket
        from unittest.mock import patch
        from .metrics import storage_nodes_summary
        from .models import RoomTorrentJob, StorageNode

        StorageNode.objects.create(
            node_id="win-yt", platform="windows",
            free_bytes=66 * 1024**3, total_bytes=90 * 1024**3,
            has_libtorrent=True, has_ytdlp=True, has_s3=True, active_jobs=0,
        )
        r = self.c_owner.post("/api/rooms/", {"name": "YouTubeRoom", "mode": "video"}, format="json")
        rid = r.data["room"]["id"]

        fake_pub = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("142.250.74.78", 443))]
        with patch("socket.getaddrinfo", return_value=fake_pub):
            rs = self.c_owner.post(f"/api/rooms/{rid}/torrent/", {"source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "play_now": True}, format="json")
        self.assertEqual(rs.status_code, 201, rs.data)
        job = RoomTorrentJob.objects.get(id=rs.data["job_id"])
        self.assertEqual(job.source_kind, "url")
        self.assertEqual(job.assigned_node, "win-yt")

        summary = storage_nodes_summary()
        self.assertEqual(len(summary["nodes"]), 1)
        self.assertTrue(summary["nodes"][0]["has_ytdlp"])
        self.assertEqual(summary["recent_jobs"][0]["source_kind"], "url")




