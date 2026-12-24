"""Unit-тесты Zero-RPG системы питомцев «Походы и дневник» (chat/pet_rpg.py)."""
from __future__ import annotations

from datetime import datetime, timedelta
import random
from unittest import mock
from zoneinfo import ZoneInfo

from django.core.cache import cache
from django.test import TestCase, TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone

from .compat import COMPAT_MIN_BUILDS
from .models import (
    Block,
    Chat,
    ChatParticipant,
    CollectibleCard,
    CollectibleSeries,
    Friendship,
    Message,
    Pet,
    PetDiaryEntry,
    PetEdition,
    PetExpedition,
    PetUnlock,
    PzdTransaction,
    UserEvent,
)
from .pet_rpg import (
    AUTO_EXPEDITIONS_DAILY_CAP,
    HUNGER_FORAGE_LEVEL,
    PZD_WEEKLY_CAP,
    _deliver_pockets_trophies,
    _roll_trophy_for_step,
    _try_social_encounter,
    advance_pet_rpg,
    complete_expedition,
    make_pet_item,
    pocket_capacity,
    run_hourly_pet_rpg,
    start_expedition,
    step_expedition,
    try_add_to_pockets,
    weekly_pzd_earned,
)
from .pet_rpg_text import BAG_TIERS, PET_ITEMS, build_depart_text, build_reincarnation_text
from .pets import SPECIES
from .tests import client_for, make_user

MSK = ZoneInfo("Europe/Moscow")
NEW_BUILD = str(COMPAT_MIN_BUILDS["pet_rpg"])
OLD_BUILD = str(COMPAT_MIN_BUILDS["pet_rpg"] - 10)


class PetZeroRpgTests(TestCase):
    def setUp(self):
        cache.clear()
        self.owner = make_user("rpg_owner")
        # Старый аккаунт (20 дней) — проходит can_gift_with_pzd
        self.owner.created_at = timezone.now() - timedelta(days=20)
        self.owner.allow_adult = True
        self.owner.save(update_fields=["created_at", "allow_adult"])
        self.pet = Pet.objects.create(
            owner=self.owner,
            species="worm",
            name="МС Червь",
            level=85.0,
            follow_owner=False,
            bond=60,
        )

    def test_same_step_and_return_from_stale_requests_preserve_pzd(self):
        from .pet_rpg import _process_expedition

        now = timezone.now()
        exp = PetExpedition.objects.create(
            pet=self.pet, started_at=now - timedelta(hours=1),
            next_step_at=now, ends_at=now + timedelta(minutes=8),
        )
        trophy = {
            "id": "pzd2", "code": "pzd_2", "kind": "trophy_pzd",
            "emoji": "🪙", "value": 999, "meta": {"amount": 2},
            "name": {"ru": "2 PZD", "en": "2 PZD", "ko": "2 PZD"},
        }
        with mock.patch("chat.pet_rpg._roll_trophy_for_step", return_value=trophy) as roll:
            for _ in range(4):
                _process_expedition(self.pet.id, exp.id, now, random.Random(2))
            self.assertEqual(roll.call_count, 1)
        self.assertEqual(PetDiaryEntry.objects.filter(expedition=exp).filter(kind="loot").count(), 1)
        self.assertFalse(PzdTransaction.objects.filter(user=self.owner, kind="pet_expedition").exists())
        for _ in range(2):
            _process_expedition(self.pet.id, exp.id, exp.ends_at, random.Random(2))
        self.owner.refresh_from_db()
        self.assertEqual(self.owner.pzd_balance, 2)
        self.assertEqual(PetDiaryEntry.objects.filter(expedition=exp).filter(kind="return").count(), 1)
        self.assertEqual(PzdTransaction.objects.filter(user=self.owner, kind="pet_expedition").count(), 1)

    def test_failed_step_does_not_leave_phantom_loot(self):
        now = timezone.now()
        exp = PetExpedition.objects.create(
            pet=self.pet, next_step_at=now, ends_at=now + timedelta(minutes=8),
        )
        with mock.patch.object(PetExpedition, "save", side_effect=RuntimeError("failed step")):
            with self.assertRaises(RuntimeError):
                advance_pet_rpg(self.pet, now=now, rng=random.Random(2))
        self.assertFalse(PetDiaryEntry.objects.filter(expedition=exp).exists())
        exp.refresh_from_db()
        self.assertEqual(exp.steps_done, 0)

    def _client(self, profile=None, build=NEW_BUILD):
        c = client_for(profile or self.owner)
        if build:
            c.credentials(HTTP_X_APP_BUILD=str(build))
        return c

    # ── 1. Режим follow_owner, старт и досрочный отзыв ───────────────────────

    def test_follow_mode_blocks_manual_start_and_recalls_keeping_loot(self):
        c = self._client()
        # Включаем «Ходит со мной»
        r = c.patch("/api/pets/mine/", {"follow_owner": True}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data["pet"]["follow_owner"])
        self.assertEqual(r.data["pet"]["rpg"]["status"], "following")

        # В режиме follow_owner ручной старт запрещён
        r_start = c.post("/api/pets/rpg/start/", {}, format="json")
        self.assertEqual(r_start.status_code, 409)
        self.assertEqual(r_start.data["code"], "follow_mode_on")

        # Переключаем в самовыгул и запускаем поход вручную
        c.patch("/api/pets/mine/", {"follow_owner": False}, format="json")
        r_start = c.post("/api/pets/rpg/start/", {}, format="json")
        self.assertEqual(r_start.status_code, 201, r_start.data)
        exp = PetExpedition.objects.get(pet=self.pet, status=PetExpedition.STATUS_ACTIVE)
        self.assertEqual(exp.kind, PetExpedition.KIND_NORMAL)
        dur_min = (exp.ends_at - exp.started_at).total_seconds() / 60
        self.assertGreaterEqual(dur_min, 90)
        self.assertLessEqual(dur_min, 180)

        # Положим в карман и предмет питомца, и трофей PZD до отзыва
        self.pet.refresh_from_db()
        try_add_to_pockets(self.pet, make_pet_item(PET_ITEMS[0]))
        try_add_to_pockets(self.pet, {
            "id": "t1", "kind": "trophy_pzd", "code": "pzd_1",
            "category": "trophy", "rarity": "legendary", "emoji": "🪙",
            "value": 999, "name": {"ru": "1 PZD", "en": "1 PZD", "ko": "1 PZD"},
            "meta": {"amount": 1},
        })
        self.pet.save(update_fields=["pockets"])

        # Включаем follow_owner посреди обычного похода → досрочный отзыв с сохранением лута и XP!
        r_recall = c.patch("/api/pets/mine/", {"follow_owner": True}, format="json")
        self.assertEqual(r_recall.status_code, 200, r_recall.data)
        self.assertTrue(r_recall.data.get("recalled"))
        exp.refresh_from_db()
        self.assertEqual(exp.status, PetExpedition.STATUS_RECALLED)
        self.assertGreater(exp.xp_earned, 0)

        self.pet.refresh_from_db()
        self.owner.refresh_from_db()
        self.assertEqual(self.owner.pzd_balance, 1)
        # Трофей отдан (слот освобождён), свой предмет питомца остался в кармане
        self.assertEqual(len(self.pet.pockets), 1)
        self.assertEqual(self.pet.pockets[0]["kind"], "pet_item")
        self.assertTrue(UserEvent.objects.filter(user=self.owner, kind="pet_trophy").exists())
        self.assertTrue(PetDiaryEntry.objects.filter(pet=self.pet, kind="recall").exists())

    # ── 2. Голодный промысел (даже при follow_owner=True, 0% реального дропа) ─

    def test_hunger_raid_triggers_even_when_following_and_has_zero_real_drops(self):
        self.pet.follow_owner = True
        self.pet.level = 20.0
        self.pet.level_at = timezone.now()
        self.pet.save(update_fields=["follow_owner", "level", "level_at"])

        # Создадим серию карточек и украшение — в голодном рейде ничего из этого не должно падать!
        CollectibleSeries.objects.create(
            creator=self.owner, title="Редкая карта", artwork_ref="cards/x/a.webp",
            edition_size=50, auto="expedition",
        )
        PetEdition.objects.create(species="acc:expedition_cap", edition_size=10, auto="expedition", active=True)

        now = datetime(2026, 12, 18, 14, 0, tzinfo=MSK)
        advance_pet_rpg(self.pet, now=now, allow_auto_start=False, send_push=False)
        exp = PetExpedition.objects.get(pet=self.pet, status=PetExpedition.STATUS_ACTIVE)
        self.assertEqual(exp.kind, PetExpedition.KIND_HUNGER)
        dur_min = (exp.ends_at - exp.started_at).total_seconds() / 60
        self.assertGreaterEqual(dur_min, 240)
        self.assertLessEqual(dur_min, 360)

        # Проверяем 100 бросков трофеев в голодном рейде — всегда None!
        rng = random.Random(42)
        for _ in range(100):
            self.assertIsNone(_roll_trophy_for_step(self.pet, exp, now, rng))

        # Завершение голодного рейда: успех → сытость ~40
        class AlwaysLowRng(random.Random):
            def random(self):
                return 0.1  # < 0.55 → нашёл перекус
        complete_expedition(self.pet, exp, now=exp.ends_at, send_push=False, rng=AlwaysLowRng(1))
        self.pet.refresh_from_db()
        self.assertGreaterEqual(self.pet.level, HUNGER_FORAGE_LEVEL)
        self.assertEqual(CollectibleCard.objects.filter(owner=self.owner).count(), 0)
        self.assertEqual(PzdTransaction.objects.filter(user=self.owner, kind="pet_expedition").count(), 0)

    def test_hunger_raid_empty_return_stays_hungry(self):
        self.pet.level = 15.0
        self.pet.level_at = timezone.now()
        self.pet.save(update_fields=["level", "level_at"])
        exp = start_expedition(self.pet, kind=PetExpedition.KIND_HUNGER, trigger="hunger")

        class AlwaysHighRng(random.Random):
            def random(self):
                return 0.99  # >= 0.55 → вернулся пустым
        complete_expedition(self.pet, exp, now=exp.ends_at, send_push=False, rng=AlwaysHighRng(2))
        self.pet.refresh_from_db()
        exp.refresh_from_db()
        self.assertFalse(exp.hunger_found_food)
        self.assertLess(self.pet.level, 30.0)

    # ── 3. Общий прогресс при смене вида + заметка о перевоплощении ──────────

    def test_species_change_preserves_progress_and_posts_reincarnation_note(self):
        peer = make_user("rpg_peer")
        dm = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=dm, user=self.owner)
        ChatParticipant.objects.create(chat=dm, user=peer)

        self.pet.rpg_level = 5
        self.pet.xp = 77
        self.pet.bag_tier = 2
        self.pet.bond = 65
        self.pet.chat = dm
        self.pet.pockets = [make_pet_item(PET_ITEMS[0])]
        self.pet.save()

        c = self._client()
        r = c.patch("/api/pets/mine/", {"species": "cat"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.pet.refresh_from_db()
        self.assertEqual(self.pet.species, "cat")
        self.assertEqual(self.pet.rpg_level, 5)
        self.assertEqual(self.pet.xp, 77)
        self.assertEqual(self.pet.bag_tier, 2)
        self.assertEqual(self.pet.bond, 65)
        self.assertEqual(len(self.pet.pockets), 1)

        # Ироничная заметка попала и в дневник, и в активный чат хозяина
        self.assertTrue(PetDiaryEntry.objects.filter(pet=self.pet, kind="reincarnation").exists())
        msg = Message.objects.filter(chat=dm, sender=self.owner).order_by("-created_at").first()
        self.assertIsNotNone(msg)
        self.assertIn("Дневник питомца", msg.content)

    # ── 4. Слоты карманов/рюкзака и апгрейд сумок ───────────────────────────

    def test_pocket_slots_eviction_and_bag_tiers(self):
        self.assertEqual(pocket_capacity(self.pet), 3)  # Карманы = 3 слота
        cheap = {**make_pet_item(PET_ITEMS[-1]), "value": 4}
        mid = {**make_pet_item(PET_ITEMS[0]), "value": 18}
        high = {**make_pet_item(PET_ITEMS[10]), "value": 45}
        try_add_to_pockets(self.pet, cheap)
        try_add_to_pockets(self.pet, mid)
        try_add_to_pockets(self.pet, mid.copy())
        self.assertEqual(len(self.pet.pockets), 3)

        # Более ценный предмет вытесняет самый дешёвый хлам, вместимость не превышена
        added, evicted = try_add_to_pockets(self.pet, high)
        self.assertTrue(added)
        self.assertEqual(evicted["value"], 4)
        self.assertEqual(len(self.pet.pockets), 3)

        # Более дешёвый хлам не вытесняет дорогие вещи
        added2, _ = try_add_to_pockets(self.pet, cheap)
        self.assertFalse(added2)

        # Трофей вытесняет предмет питомца, но сам не вытесняется
        trophy = {
            "id": "tr1", "kind": "trophy_pzd", "code": "pzd_1",
            "category": "trophy", "rarity": "legendary", "emoji": "🪙",
            "value": 999, "name": {"ru": "1 PZD", "en": "1 PZD", "ko": "1 PZD"},
            "meta": {"amount": 1},
        }
        added3, evicted3 = try_add_to_pockets(self.pet, trophy)
        self.assertTrue(added3)
        self.assertIsNotNone(evicted3)
        self.assertEqual(len(self.pet.pockets), 3)

        # Апгрейд до максимального рюкзака → 8 слотов
        self.pet.bag_tier = len(BAG_TIERS) - 1
        self.assertEqual(pocket_capacity(self.pet), 8)

    # ── 5. Карточки auto="expedition" и украшения acc:* без дублей ───────────

    def test_expedition_collectible_card_edition_size_and_one_per_user(self):
        from .collectibles import auto_issue_cards, mint_expedition_card

        admin = make_user("card_admin", role="admin")
        series = CollectibleSeries.objects.create(
            creator=admin,
            title="Трофей Зоны",
            artwork_ref="cards/x/z.webp",
            edition_size=2,
            auto="expedition",
        )
        # Обычный auto_issue_cards НЕ должен выдавать expedition-серию!
        self.assertEqual(auto_issue_cards(self.owner), [])

        # Первый пользователь получает экземпляр №1
        c1 = mint_expedition_card(self.owner, series_id=series.id, pet_name="Сосик")
        self.assertIsNotNone(c1)
        self.assertEqual(c1.serial, 1)

        # Повторно тому же пользователю — строго None (не более 1 на руки)!
        c1_dup = mint_expedition_card(self.owner, series_id=series.id, pet_name="Сосик")
        self.assertIsNone(c1_dup)

        # Второй пользователь получает №2 — тираж исчерпан
        u2 = make_user("rpg_u2")
        c2 = mint_expedition_card(u2, series_id=series.id)
        self.assertIsNotNone(c2)
        self.assertEqual(c2.serial, 2)

        # Третий пользователь — None, тираж 2/2 закончен!
        u3 = make_user("rpg_u3")
        c3 = mint_expedition_card(u3, series_id=series.id)
        self.assertIsNone(c3)
        series.refresh_from_db()
        self.assertEqual(series.issued_count, 2)

    def test_expedition_accessory_no_duplicates(self):
        from .pet_editions import mint_expedition_accessory

        ed = PetEdition.objects.create(species="acc:stalker", edition_size=5, auto="expedition", active=True)
        u1 = mint_expedition_accessory(self.owner, species="acc:stalker", pet_name="Сосик")
        self.assertIsNotNone(u1)
        self.assertEqual(u1.serial, 1)
        # Повторная выдача — None, дублей нет
        u2 = mint_expedition_accessory(self.owner, species="acc:stalker", pet_name="Сосик")
        self.assertIsNone(u2)
        self.assertEqual(PetUnlock.objects.filter(owner=self.owner, edition=ed).count(), 1)

    # ── 6. Анти-фарм PZD: can_gift_with_pzd и недельный кап (даже после удаления питомца) ──

    def test_pzd_anti_smurf_and_weekly_cap(self):
        # Новый аккаунт (1 день, без премиума и покупок) — PZD не получает
        newbie = make_user("rpg_newbie")
        newbie_pet = Pet.objects.create(owner=newbie, level=95.0, follow_owner=False)
        exp_new = start_expedition(newbie_pet, kind=PetExpedition.KIND_NORMAL, trigger="manual")
        newbie_pet.pockets = [{
            "id": "p1", "kind": "trophy_pzd", "code": "pzd_2", "category": "trophy",
            "rarity": "legendary", "emoji": "🪙", "value": 999,
            "name": {"ru": "2 PZD", "en": "2 PZD", "ko": "2 PZD"}, "meta": {"amount": 2},
        }]
        newbie_pet.save(update_fields=["pockets"])
        delivered = _deliver_pockets_trophies(newbie_pet, exp_new, timezone.now(), random.Random(1))
        self.assertEqual(delivered, [])
        newbie.refresh_from_db()
        self.assertEqual(newbie.pzd_balance, 0)

        # Взрослый аккаунт — получает до PZD_WEEKLY_CAP (3 PZD/неделю) и не больше
        exp1 = start_expedition(self.pet, kind=PetExpedition.KIND_NORMAL, trigger="manual")
        self.pet.pockets = [
            {"id": "p1", "kind": "trophy_pzd", "code": "pzd_2", "category": "trophy", "rarity": "legendary",
             "emoji": "🪙", "value": 999, "name": {"ru": "2 PZD", "en": "2 PZD", "ko": "2 PZD"}, "meta": {"amount": 2}},
            {"id": "p2", "kind": "trophy_pzd", "code": "pzd_2", "category": "trophy", "rarity": "legendary",
             "emoji": "🪙", "value": 999, "name": {"ru": "2 PZD", "en": "2 PZD", "ko": "2 PZD"}, "meta": {"amount": 2}},
        ]
        self.pet.save(update_fields=["pockets"])
        now = timezone.now()
        delivered_ok = _deliver_pockets_trophies(self.pet, exp1, now, random.Random(1))
        self.owner.refresh_from_db()
        self.assertEqual(self.owner.pzd_balance, PZD_WEEKLY_CAP)
        self.assertEqual(sum(x["amount"] for x in delivered_ok), PZD_WEEKLY_CAP)
        self.assertEqual(weekly_pzd_earned(self.owner, self.pet, now), PZD_WEEKLY_CAP)

        # Удаление и пересоздание питомца НЕ обходит недельный кап на аккаунт!
        self.pet.delete()
        new_pet = Pet.objects.create(owner=self.owner, level=95.0, follow_owner=False)
        self.assertEqual(weekly_pzd_earned(self.owner, new_pet, now), PZD_WEEKLY_CAP)

    # ── 7. Косвенные действия: Посылка и Весточка (OpenRouter + фолбэк) ──────

    def test_parcel_and_letter_with_openrouter_and_fallback(self):
        c = self._client()
        c.post("/api/pets/rpg/start/", {}, format="json")
        self.pet.refresh_from_db()
        self.pet.level = 50.0
        self.pet.level_at = timezone.now()
        self.pet.save(update_fields=["level", "level_at"])

        # Посылка: тратит 20 связи, кормит питомца, баффает удачу
        r_parcel = c.post("/api/pets/rpg/parcel/", {}, format="json")
        self.assertEqual(r_parcel.status_code, 200, r_parcel.data)
        self.pet.refresh_from_db()
        self.assertEqual(self.pet.bond, 40)
        self.assertGreater(self.pet.level, 60.0)
        self.assertEqual(r_parcel.data["entry"]["kind"], "parcel")

        # Весточка без OpenRouter → мгновенный фолбэк на шаблон вида
        with mock.patch.dict("os.environ", {"OPEN_ROUTER_API_KEY": "", "OPENROUTER_API_KEY": "", "OPENROUTER_BASE_URL": ""}, clear=False):
            r_fb = c.post("/api/pets/rpg/letter/", {"text": "Не забудь шапку!"}, format="json")
            self.assertEqual(r_fb.status_code, 200, r_fb.data)
            self.assertFalse(r_fb.data["ai_generated"])
            self.assertTrue(r_fb.data["reply"])
            self.assertEqual(r_fb.data["entry"]["kind"], "letter")

        # Весточка с OpenRouter Haiku → возвращает остроумный ответ модели
        fake_resp = mock.Mock()
        fake_resp.raise_for_status = mock.Mock()
        fake_resp.json.return_value = {"choices": [{"message": {"content": "Йоу босс, бит качает, несу хабар домой!"}}]}
        with mock.patch.dict("os.environ", {"OPEN_ROUTER_API_KEY": "test-key"}, clear=False):
            with mock.patch("chat.pet_rpg_text.httpx.post", return_value=fake_resp) as m_post:
                r_ai = c.post("/api/pets/rpg/letter/", {"text": "Возвращайся скорее домой!"}, format="json")
                self.assertEqual(r_ai.status_code, 200, r_ai.data)
                self.assertTrue(r_ai.data["ai_generated"])
                self.assertEqual(r_ai.data["reply"], "Йоу босс, бит качает, несу хабар домой!")
                self.assertTrue(m_post.called)

    # ── 8. Социальные встречи питомцев друзей и общих чатов ──────────────────

    def test_social_encounter_trades_items_and_writes_both_diaries(self):
        friend = make_user("rpg_friend")
        Friendship.objects.create(user=self.owner, friend=friend, status="accepted")
        friend_pet = Pet.objects.create(owner=friend, species="bloodsucker", name="Сосик", level=80.0, follow_owner=False)

        item_a = make_pet_item(PET_ITEMS[0])
        item_b = make_pet_item(PET_ITEMS[10])
        self.pet.pockets = [item_a]
        friend_pet.pockets = [item_b]
        self.pet.save(update_fields=["pockets"])
        friend_pet.save(update_fields=["pockets"])

        exp_a = start_expedition(self.pet, kind=PetExpedition.KIND_NORMAL, trigger="manual")
        exp_b = start_expedition(friend_pet, kind=PetExpedition.KIND_NORMAL, trigger="manual")

        class TradeRng(random.Random):
            def random(self):
                return 0.1  # гарантируем ветку обмена (< 0.55)

        met = _try_social_encounter(self.pet, exp_a, timezone.now(), TradeRng(7))
        self.assertTrue(met)
        self.pet.save(update_fields=["pockets", "xp", "rpg_level"])
        friend_pet.refresh_from_db()

        # Предметы реально обменялись между карманами!
        self.assertEqual(self.pet.pockets[0]["code"], item_b["code"])
        self.assertEqual(friend_pet.pockets[0]["code"], item_a["code"])

        # Оба дневника получили запись с @username второго хозяина
        e_a = PetDiaryEntry.objects.filter(pet=self.pet, kind="encounter").first()
        e_b = PetDiaryEntry.objects.filter(pet=friend_pet, kind="encounter").first()
        self.assertIsNotNone(e_a)
        self.assertIsNotNone(e_b)
        self.assertIn("@rpg_friend", e_a.text)
        self.assertIn("@rpg_owner", e_b.text)

        # Заблокированные пользователи не пересекаются
        blocked_u = make_user("rpg_blocked")
        Friendship.objects.create(user=self.owner, friend=blocked_u, status="accepted")
        Block.objects.create(blocker=self.owner, blocked=blocked_u)
        blocked_pet = Pet.objects.create(owner=blocked_u, species="cat", level=80.0)
        start_expedition(blocked_pet, kind=PetExpedition.KIND_NORMAL, trigger="manual")
        self.assertFalse(_try_social_encounter(self.pet, exp_a, timezone.now(), TradeRng(8)))

    # ── 9. Ежечасный цикл, защита от ночного спама, notify_pet и compat ─────

    def test_hourly_auto_start_cap_and_quiet_hours_push(self):
        # В тихие ночные часы (02:00 МСК) пуш НЕ уходит
        night_msk = datetime(2026, 12, 18, 2, 0, tzinfo=MSK)
        with mock.patch("chat.fcm.notify_profiles") as m_push:
            class AlwaysStartRng(random.Random):
                def random(self):
                    return 0.01
            run_hourly_pet_rpg(now=night_msk, rng=AlwaysStartRng(1))
            self.assertEqual(m_push.call_count, 0)
            self.assertTrue(PetExpedition.objects.filter(pet=self.pet, status=PetExpedition.STATUS_ACTIVE).exists())

        # Завершим и проверим суточный кап авто-походов (максимум 3)
        PetExpedition.objects.filter(pet=self.pet).update(status=PetExpedition.STATUS_COMPLETED)
        day_msk = datetime(2026, 12, 18, 14, 0, tzinfo=MSK)
        self.pet.refresh_from_db()
        self.pet.auto_expeditions_day = "20261218"
        self.pet.auto_expeditions_count = AUTO_EXPEDITIONS_DAILY_CAP
        self.pet.save(update_fields=["auto_expeditions_day", "auto_expeditions_count"])

        class AlwaysStartRng(random.Random):
            def random(self):
                return 0.01
        res = run_hourly_pet_rpg(now=day_msk, rng=AlwaysStartRng(2))
        self.assertEqual(res["started_normal"], 0)

        # Днём авто-старт похода НЕ шлёт пуш: пуши уходят только за реальные трофеи (PZD / предмет / карточка / новый друг)
        self.pet.auto_expeditions_count = 0
        self.pet.rpg_push_at = None
        self.pet.save(update_fields=["auto_expeditions_count", "rpg_push_at"])
        with mock.patch("chat.fcm.notify_profiles") as m_push, mock.patch("chat.presence.is_online", return_value=False):
            run_hourly_pet_rpg(now=day_msk, rng=AlwaysStartRng(3))
            self.assertEqual(m_push.call_count, 0)

        # Завершение без трофеев (или только с апгрейдом сумки) тоже НЕ шлёт пуш
        exp = PetExpedition.objects.filter(pet=self.pet, status=PetExpedition.STATUS_ACTIVE).first()
        self.assertIsNotNone(exp)
        exp.loot_summary = [{"kind": "bag_upgrade", "tier": 1, "slots": 4, "emoji": "🪵", "name": {"ru": "Узелок"}}]
        exp.save(update_fields=["loot_summary"])
        with mock.patch("chat.fcm.notify_profiles") as m_push:
            complete_expedition(self.pet, exp, now=day_msk, send_push=True)
            self.assertEqual(m_push.call_count, 0)

        # А возвращение с PZD-трофеем днём ШЛЁТ пуш (но в ночные тихие часы — нет)
        self.pet.refresh_from_db()
        exp_pzd = start_expedition(self.pet, kind=PetExpedition.KIND_NORMAL, trigger="manual", now=day_msk)
        self.pet.pockets = [{
            "id": "tp1", "kind": "trophy_pzd", "code": "pzd_1",
            "category": "trophy", "rarity": "legendary", "emoji": "🪙",
            "value": 999, "name": {"ru": "1 PZD", "en": "1 PZD", "ko": "1 PZD"},
            "meta": {"amount": 1},
        }]
        self.pet.save(update_fields=["pockets"])
        with mock.patch("chat.fcm.notify_profiles") as m_push:
            complete_expedition(self.pet, exp_pzd, now=night_msk, send_push=True)
            self.assertEqual(m_push.call_count, 0)

        self.pet.refresh_from_db()
        exp_pzd2 = start_expedition(self.pet, kind=PetExpedition.KIND_NORMAL, trigger="manual", now=day_msk)
        self.pet.pockets = [{
            "id": "tp2", "kind": "trophy_pzd", "code": "pzd_1",
            "category": "trophy", "rarity": "legendary", "emoji": "🪙",
            "value": 999, "name": {"ru": "1 PZD", "en": "1 PZD", "ko": "1 PZD"},
            "meta": {"amount": 1},
        }]
        self.pet.save(update_fields=["pockets"])
        with mock.patch("chat.fcm.notify_profiles") as m_push:
            complete_expedition(self.pet, exp_pzd2, now=day_msk, send_push=True)
            self.assertEqual(m_push.call_count, 1)

    def test_pet_friend_trophy_unlocks_paid_or_limited_pet_with_cooldown_and_push(self):
        from .models import PetUnlock
        from .pet_editions import pick_expedition_pet_friend

        day_msk = datetime(2026, 12, 18, 14, 0, tzinfo=MSK)
        # Исключаем из выборки другие тиражи, созданные миграциями.
        PetEdition.objects.update(active=False)
        # Бесплатный безлимитный и украшение НЕ должны попадать в пул друзей
        PetEdition.objects.update_or_create(species="tree", defaults={"edition_size": 0, "price_pzd": 0, "auto": "manual", "active": True})
        PetEdition.objects.update_or_create(species="acc:santa_hat", defaults={"edition_size": 0, "price_pzd": 0, "auto": "manual", "active": True})
        # Платный безлимитный и лимитный — попадают
        PetEdition.objects.update_or_create(species="strawberry", defaults={"edition_size": 0, "price_pzd": 20, "auto": "manual", "active": True})
        PetEdition.objects.update_or_create(species="misa", defaults={"edition_size": 100, "issued_count": 5, "price_pzd": 0, "auto": "premium", "active": True})
        # Распроданный лимитный — НЕ попадает
        PetEdition.objects.update_or_create(species="popoi", defaults={"edition_size": 10, "issued_count": 10, "price_pzd": 0, "auto": "manual", "active": True})

        picked = {pick_expedition_pet_friend(self.owner, exclude_species=self.pet.species, rng=random.Random(i)).species for i in range(30)}
        self.assertTrue(picked.issubset({"strawberry", "misa"}))
        self.assertEqual(picked, {"strawberry", "misa"})

        exp = start_expedition(self.pet, kind=PetExpedition.KIND_NORMAL, trigger="manual", now=day_msk)

        class AlwaysLowRng(random.Random):
            def random(self):
                return 0.0001

        trophy = _roll_trophy_for_step(self.pet, exp, day_msk, AlwaysLowRng(7))
        self.assertIsNotNone(trophy)
        self.assertEqual(trophy["kind"], "trophy_pet")
        friend_sp = trophy["meta"]["species"]
        self.assertIn(friend_sp, ("strawberry", "misa"))

        self.pet.pockets = [trophy]
        self.pet.save(update_fields=["pockets"])
        with mock.patch("chat.fcm.notify_profiles") as m_push:
            res = complete_expedition(self.pet, exp, now=day_msk, send_push=True, rng=random.Random(1))
            self.assertEqual(m_push.call_count, 1)

        self.assertTrue(any(tr.get("kind") == "pet" and tr.get("species") == friend_sp for tr in res["trophies"]))
        unlock = PetUnlock.objects.filter(owner=self.owner, edition__species=friend_sp, source="expedition").first()
        self.assertIsNotNone(unlock)
        self.assertIsNotNone(unlock.seen_at)

        # Кулдаун 14 дней не даёт сразу выбить второго питомца-друга
        self.pet.refresh_from_db()
        exp2 = start_expedition(self.pet, kind=PetExpedition.KIND_NORMAL, trigger="manual", now=day_msk)
        trophy2 = _roll_trophy_for_step(self.pet, exp2, day_msk, AlwaysLowRng(8))
        self.assertTrue(trophy2 is None or trophy2["kind"] != "trophy_pet")

    def test_compat_hides_rpg_fields_and_trophy_events_from_old_clients(self):
        UserEvent.objects.create(user=self.owner, kind="pet_trophy", payload={"pet_name": "МС Червь", "trophies": [{"kind": "pzd", "amount": 1}]})
        PetEdition.objects.create(species="acc:expedition_hat", edition_size=10, auto="expedition", active=True)

        old_c = self._client(build=OLD_BUILD)
        new_c = self._client(build=NEW_BUILD)

        # /api/pets/of/<id>/
        r_old = old_c.get(f"/api/pets/of/{self.owner.id}/")
        self.assertNotIn("rpg", r_old.data["pet"])
        self.assertNotIn("follow_owner", r_old.data["pet"])

        r_new = new_c.get(f"/api/pets/of/{self.owner.id}/")
        self.assertIn("rpg", r_new.data["pet"])
        self.assertIn("follow_owner", r_new.data["pet"])

        # /api/events/pending/
        ev_old = old_c.get("/api/events/pending/").data["events"]
        self.assertFalse(any(e["kind"] == "pet_trophy" for e in ev_old))
        ev_new = new_c.get("/api/events/pending/").data["events"]
        self.assertTrue(any(e["kind"] == "pet_trophy" for e in ev_new))

        # /api/pets/gifts/ ремапит auto="expedition" → "manual" для старых сборок
        g_old = {e["species"]: e for e in old_c.get("/api/pets/gifts/").data["editions"]}
        self.assertEqual(g_old["acc:expedition_hat"]["auto"], "manual")
        g_new = {e["species"]: e for e in new_c.get("/api/pets/gifts/").data["editions"]}
        self.assertEqual(g_new["acc:expedition_hat"]["auto"], "expedition")

    # ── 10. Локализация всех 12 видов на RU / EN / KO ────────────────────────

    def test_all_12_species_have_ru_en_ko_voices(self):
        rng = random.Random(123)
        for sp in SPECIES:
            dep = build_depart_text(sp, "dump", hunger=False, rng=rng)
            reinc = build_reincarnation_text("cat", sp)
            for lang in ("ru", "en", "ko"):
                self.assertTrue(dep[lang].strip(), f"Empty depart text for {sp}/{lang}")
                self.assertTrue(reinc[lang].strip(), f"Empty reincarnation text for {sp}/{lang}")

    # ── 11. Студия карточек: создание/правка серии с auto="expedition" ───────

    def test_collectible_studio_supports_expedition_auto_mode(self):
        admin = make_user("studio_admin", role="admin")
        c = self._client(admin)
        with mock.patch("chat.collectibles._valid_artwork_ref", return_value=True):
            r = c.post("/api/collectibles/series/", {
                "title": "Артефакт Свалки",
                "artwork_ref": f"cards/{admin.id}/a.webp",
                "edition_size": 15,
                "auto": "expedition",
            }, format="json")
            self.assertEqual(r.status_code, 201, r.data)
            self.assertEqual(r.data["auto"], "expedition")

            sid = r.data["id"]
            r_bad = c.patch(f"/api/collectibles/series/{sid}/", {"auto": "invalid_mode"}, format="json")
            self.assertEqual(r_bad.status_code, 400)

    # ── 12. Бесплатная шкала связи от ухода и общения ────────────────────────

    def test_free_bond_grows_from_care_and_messages(self):
        from .pet_rpg import award_message_bond

        self.pet.bond = 10
        self.pet.save(update_fields=["bond"])
        c = self._client()
        r = c.post(f"/api/pets/{self.pet.id}/care/", {"action": "feed"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.pet.refresh_from_db()
        self.assertEqual(self.pet.bond, 35)

        gained = award_message_bond(self.owner)
        self.assertGreater(gained, 0)
        self.pet.refresh_from_db()
        self.assertEqual(self.pet.bond, 35 + gained)

    # ── 13. Zero-RPG самоуправление карманами, апгрейд сумки и сброс при удалении ──

    def test_autonomous_item_actions_diary_api_and_delete_resets_progress(self):
        from .pet_rpg import _try_autonomous_item_action

        exp = start_expedition(self.pet, kind=PetExpedition.KIND_NORMAL, trigger="manual")
        self.pet.refresh_from_db()
        # Положим заначку еды при умеренной сытости → питомец сам её съест!
        self.pet.level = 50.0
        self.pet.level_at = timezone.now()
        self.pet.pockets = [make_pet_item(PET_ITEMS[0])]  # snack
        self.pet.save(update_fields=["level", "level_at", "pockets"])

        class LowRng(random.Random):
            def random(self):
                return 0.1
        used = _try_autonomous_item_action(self.pet, exp, timezone.now(), LowRng(5))
        self.assertTrue(used)
        self.assertEqual(len(self.pet.pockets), 0)
        self.assertGreater(self.pet.level, 50.0)
        self.pet.save(update_fields=["level", "level_at", "pockets"])

        # API /api/pets/rpg/ и /api/pets/rpg/diary/
        c = self._client()
        r_state = c.get("/api/pets/rpg/")
        self.assertEqual(r_state.status_code, 200)
        self.assertEqual(r_state.data["summary"]["status"], "expedition")
        self.assertGreaterEqual(len(r_state.data["diary"]), 2)

        r_diary = c.get("/api/pets/rpg/diary/?limit=1")
        self.assertEqual(r_diary.status_code, 200)
        self.assertEqual(len(r_diary.data["entries"]), 1)
        self.assertTrue(r_diary.data["has_more"])

        # Удаление питомца полностью сбрасывает прогресс, экспедиции и дневник
        r_del = c.delete("/api/pets/mine/")
        self.assertEqual(r_del.status_code, 204)
        self.assertEqual(PetExpedition.objects.filter(pet_id=self.pet.id).count(), 0)
        self.assertEqual(PetDiaryEntry.objects.filter(pet_id=self.pet.id).count(), 0)

    # ── 14. Визит в активный чат на самовыгуле (POST /api/pets/rpg/visit/) ───

    def test_visit_active_chat_records_last_chat_and_roam_visit(self):
        peer = make_user("visit_peer")
        dm = Chat.objects.create(kind="direct")
        ChatParticipant.objects.create(chat=dm, user=self.owner)
        ChatParticipant.objects.create(chat=dm, user=peer)

        c = self._client()
        with mock.patch("chat.pet_rpg.random.random", return_value=0.1):
            r = c.post("/api/pets/rpg/visit/", {"chat_id": str(dm.id)}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data["visited"])
        self.pet.refresh_from_db()
        self.assertEqual(self.pet.chat_id, dm.id)
        self.assertEqual(self.pet.last_chat_id, dm.id)

    # ── 15. Спокойные мысли раз в 2 минуты (без спама, без повторов, с лимитом) ──

    def test_pet_thoughts_every_two_minutes_non_repeating_and_capped(self):
        from .pet_rpg import DIARY_WINDOW, maybe_post_pet_thought, run_pet_thoughts_tick

        t0 = timezone.now()
        rng = random.Random(7)

        # Первая мысль создаётся сразу, если дневник пустой
        e1 = maybe_post_pet_thought(self.pet, now=t0, emit_ws=False, rng=rng)
        self.assertIsNotNone(e1)
        self.assertEqual(e1.kind, "thought")
        self.assertTrue(e1.texts.get("ru") and e1.texts.get("en") and e1.texts.get("ko"))

        # Через 1 минуту новой мысли быть не должно (кулдаун 2 мин)
        self.assertIsNone(maybe_post_pet_thought(self.pet, now=t0 + timedelta(seconds=60), emit_ws=False, rng=rng))

        # Через 2 минуты появляется следующая мысль, отличная от предыдущей
        e2 = maybe_post_pet_thought(self.pet, now=t0 + timedelta(minutes=2), emit_ws=False, rng=rng)
        self.assertIsNotNone(e2)
        self.assertNotEqual(e2.text, e1.text)

        # Тик only_online=True пропускает офлайн-хозяина и постит, когда хозяин онлайн
        with mock.patch("chat.presence.is_online", return_value=False):
            posted_off = run_pet_thoughts_tick(now=t0 + timedelta(minutes=5), only_online=True, rng=rng)
        self.assertEqual(posted_off, 0)

        with mock.patch("chat.presence.is_online", return_value=True), \
             mock.patch("chat.fcm.notify_profiles") as m_push:
            posted_on = run_pet_thoughts_tick(now=t0 + timedelta(minutes=5), only_online=True, rng=rng)
        self.assertEqual(posted_on, 1)
        self.assertEqual(m_push.call_count, 0)  # мысли никогда не шлют пуш-уведомления

        # Проверка авто-обрезки старых мыслей свыше DIARY_WINDOW (учитываем и события походов)
        PetDiaryEntry.objects.create(
            pet=self.pet, kind="depart", species=self.pet.species,
            text="Пошёл в поход", texts={"ru": "Пошёл в поход", "en": "Off", "ko": "출발"},
            created_at=t0 - timedelta(days=2),
        )
        bulk = [
            PetDiaryEntry(
                pet=self.pet, kind="thought", species=self.pet.species,
                text=f"Мысль #{i}", texts={"ru": f"Мысль #{i}"},
                created_at=t0 - timedelta(minutes=300 - i),
            )
            for i in range(DIARY_WINDOW + 10)
        ]
        PetDiaryEntry.objects.bulk_create(bulk)
        maybe_post_pet_thought(self.pet, now=t0 + timedelta(minutes=10), emit_ws=False, rng=rng)
        self.assertEqual(PetDiaryEntry.objects.filter(pet=self.pet).count(), DIARY_WINDOW)
        self.assertFalse(PetDiaryEntry.objects.filter(pet=self.pet, kind="depart").exists())

    # ── 16. Склонения типов сумок и согласование рода по всем видам и полам ───

    def test_bag_forms_and_gender_consistency_across_all_species(self):
        from .pet_rpg_text import (
            BAG_TIERS,
            LETTER_DELIVERIES,
            SPECIES_VOICES,
            bag_forms,
            build_bag_upgrade_text,
            build_depart_text,
            build_encounter_text,
            build_item_found_text,
            build_item_use_text,
            build_letter_entry_texts,
            build_level_up_text,
            build_parcel_text,
            build_reincarnation_text,
            build_return_text,
            build_thought_text,
            build_trail_event_text,
            build_trophy_found_text,
            is_feminine,
        )

        # Проверяем склонения всех 6 типов сумок (без скобок «сумки (Карманы)»)
        expected_into = {
            0: "в карманы",
            1: "в узелок",
            2: "в пакет",
            3: "в барсетку",
            4: "в баул",
            5: "в рюкзак",
        }
        expected_in = {
            0: "в карманах",
            1: "в узелке",
            2: "в пакете",
            3: "в барсетке",
            4: "в бауле",
            5: "в рюкзаке",
        }
        for tier in range(len(BAG_TIERS)):
            bf = bag_forms(tier, "ru")
            self.assertEqual(bf["bag_into"], expected_into[tier])
            self.assertEqual(bf["bag_in"], expected_in[tier])

        # Ёлка и Миса-Миса всегда женского рода, остальные слушаются pet.sex
        self.assertTrue(is_feminine("tree", "m"))
        self.assertTrue(is_feminine("tree", "f"))
        self.assertTrue(is_feminine("misa", "m"))
        self.assertFalse(is_feminine("cat", "m"))
        self.assertTrue(is_feminine("cat", "f"))

        rng = random.Random(123)
        sample_item = {"name": {"ru": "Запасной носок", "en": "Spare Sock", "ko": "여분 양말"}, "emoji": "🧦"}
        sample_evict = {"ru": "Старый чек", "en": "Old Receipt", "ko": "낡은 영수증"}
        masc_leaks = ("Перебрал ", "Присел ", "Заглянул ", "Посмотрел ", "Проверил ", "Вернулся ", "Ушёл ", "Нашёл ")
        fem_leaks = ("Перебрала ", "Присела ", "Заглянула ", "Посмотрела ", "Проверила ", "Вернулась ", "Ушла ", "Нашла ")

        for sp in SPECIES_VOICES:
            for sex in ("m", "f"):
                fem = is_feminine(sp, sex)
                for tier in (0, 3, 5):
                    samples = [
                        build_depart_text(sp, "flea_market", False, rng, sex=sex, bag_tier=tier),
                        build_depart_text(sp, "flea_market", True, rng, sex=sex, bag_tier=tier),
                        build_trail_event_text(sp, "flea_market", False, False, rng, sex=sex),
                        build_trail_event_text(sp, "flea_market", True, False, rng, sex=sex),
                        build_item_found_text(sp, sample_item["name"], "🧦", None, rng, sex=sex, bag_tier=tier),
                        build_item_found_text(sp, sample_item["name"], "🧦", sample_evict, rng, sex=sex, bag_tier=tier),
                        build_trophy_found_text(sp, sample_item["name"], "🏆", rng, sex=sex),
                        build_item_use_text(sp, "eat_snack", sample_item["name"], "🍪", rng=rng, sex=sex),
                        build_bag_upgrade_text(sp, BAG_TIERS[min(5, tier + 1)], rng, sex=sex),
                        build_encounter_text(sp, "friend", "Барсик", "cat", "trade", sample_item, sample_item, rng=rng, sex=sex),
                        build_parcel_text(sp, False, rng, sex=sex),
                        build_letter_entry_texts(sp, LETTER_DELIVERIES[0], "Привет!", "", "ru", "luck", rng, sex=sex),
                        build_return_text(sp, "flea_market", recalled=False, hunger=False, hunger_found_food=False, trophies_count=0, xp_earned=20, rng=rng, sex=sex, bag_tier=tier),
                        build_reincarnation_text("cat", sp, sex=sex),
                        build_level_up_text(sp, 5, rng, sex=sex),
                    ]
                    for mode in ("follow", "roam", "expedition", "hunger"):
                        for _ in range(6):
                            samples.append(
                                build_thought_text(sp, mode=mode, location_id="flea_market", bag_tier=tier, pocket_item=sample_item, sex=sex, rng=rng)
                            )
                    for txt in samples:
                        ru = txt["ru"]
                        self.assertNotIn("{", ru, f"Unresolved placeholder in {sp}/{sex}: {ru}")
                        self.assertNotIn("}", ru, f"Unresolved placeholder in {sp}/{sex}: {ru}")
                        self.assertNotIn("|", ru, f"Unresolved gender token in {sp}/{sex}: {ru}")
                        self.assertNotIn("сумки (", ru)
                        self.assertNotIn("сумку (", ru)
                        if fem:
                            for bad in masc_leaks:
                                self.assertNotIn(bad, ru, f"Masculine verb '{bad}' leaked for feminine {sp}/{sex}: {ru}")
                        else:
                            for bad in fem_leaks:
                                self.assertNotIn(bad, ru, f"Feminine verb '{bad}' leaked for masculine {sp}/{sex}: {ru}")

    def test_studio_rpg_pool_crud_and_engine_integration(self):
        """Студия словаря Zero-RPG: права админа, CRUD по всем 5 таблицам и работа в движке."""
        from .models import PetRpgPoolEntry, Profile
        from .pet_rpg_pool import get_dynamic_items, get_dynamic_locations, get_dynamic_thoughts, invalidate_pool_cache
        from .pet_rpg_text import build_trail_event_text, location_info

        invalidate_pool_cache()
        regular = make_user("regular_studio_user")
        admin_p = make_user("admin_studio_user")
        admin_p.role = Profile.ROLE_ADMIN
        admin_p.save(update_fields=["role"])

        client = client_for(regular)
        r_denied = client.get("/api/pets/rpg/studio/pool/")
        self.assertEqual(r_denied.status_code, 403)
        r_post_denied = client.post("/api/pets/rpg/studio/pool/", {"kind": "thought", "ru": "Тестовая мысль"}, format="json")
        self.assertEqual(r_post_denied.status_code, 403)

        client = client_for(admin_p)

        # Проверка валидации кривой разметки (а) и неизвестных переменных
        r_bad = client.post("/api/pets/rpg/studio/pool/", {"kind": "thought", "ru": "Пошёл(а) гулять"}, format="json")
        self.assertEqual(r_bad.status_code, 400)
        r_bad2 = client.post("/api/pets/rpg/studio/pool/", {"kind": "thought", "ru": "Нашёл {unknown_var}"}, format="json")
        self.assertEqual(r_bad2.status_code, 400)

        # 1. Мысль (только RU — EN/KO автоподставляются, species='cat')
        r_th = client.post(
            "/api/pets/rpg/studio/pool/",
            {"kind": "thought", "species": "cat", "ru": "{Решил|Решила} проверить {bag_in}, а там пусто."},
            format="json",
        )
        self.assertEqual(r_th.status_code, 201, r_th.data)
        th_id = r_th.data["entry"]["id"]
        self.assertEqual(r_th.data["entry"]["payload"]["en"], r_th.data["entry"]["payload"]["ru"])

        # 2. Локация
        r_loc = client.post(
            "/api/pets/rpg/studio/pool/",
            {"kind": "location", "emoji": "🏰", "hunger_ok": True, "ru": "Цитадель пустых мисок"},
            format="json",
        )
        self.assertEqual(r_loc.status_code, 201, r_loc.data)
        loc_entry = r_loc.data["entry"]
        loc_code = loc_entry["payload"]["id"]
        self.assertEqual(location_info(loc_code)["name"]["ru"], "Цитадель пустых мисок")
        self.assertTrue(any(x["id"] == loc_code for x in get_dynamic_locations()))

        # 3. Монстр
        r_mon = client.post(
            "/api/pets/rpg/studio/pool/",
            {"kind": "monster", "emoji": "🦖", "tier": "rare", "ru": "Динозавр Дедлайнов"},
            format="json",
        )
        self.assertEqual(r_mon.status_code, 201, r_mon.data)

        # 4. Событие
        r_ev = client.post(
            "/api/pets/rpg/studio/pool/",
            {"kind": "event", "ru": "В «{loc}» {увидел|увидела} тень бутерброда."},
            format="json",
        )
        self.assertEqual(r_ev.status_code, 201, r_ev.data)

        # 5. Предмет
        r_it = client.post(
            "/api/pets/rpg/studio/pool/",
            {"kind": "item", "emoji": "🧀", "category": "snack", "rarity": "rare", "value": 33, "ru": "Сыр судьбы"},
            format="json",
        )
        self.assertEqual(r_it.status_code, 201, r_it.data)
        self.assertTrue(any(x["name"]["ru"] == "Сыр судьбы" and x["value"] == 33 for x in get_dynamic_items()))

        # GET возвращает записи редактора вместе с новым словарём
        r_list = client.get("/api/pets/rpg/studio/pool/")
        self.assertEqual(r_list.status_code, 200)
        self.assertEqual(sum(e["source"] == "studio" for e in r_list.data["entries"]), 5)
        self.assertFalse(r_list.data["builtins"]["location"])
        self.assertTrue(any(e["code"] == "fridge_alley" for e in r_list.data["entries"]))
        self.assertFalse(r_list.data["builtins"]["thought"])
        self.assertFalse(r_list.data["builtins"]["event"])

        # PATCH обновляет запись и сбрасывает кэш
        r_patch = client.patch(
            f"/api/pets/rpg/studio/pool/{loc_entry['id']}/",
            {"emoji": "🏯", "hunger_ok": False, "ru": "Замок полных мисок"},
            format="json",
        )
        self.assertEqual(r_patch.status_code, 200)
        self.assertEqual(r_patch.data["entry"]["payload"]["id"], loc_code)
        self.assertEqual(location_info(loc_code)["name"]["ru"], "Замок полных мисок")

        # Интеграция мыслей и событий с гендером и сумками
        sp_th, common_th = get_dynamic_thoughts("cat")
        self.assertIn(r_th.data["entry"]["payload"], sp_th)
        self.assertTrue(common_th)
        rendered_ev = build_trail_event_text(
            "tree", loc_code, False, False, random.Random(1), sex="f",
            extra_events=[r_ev.data["entry"]["payload"]],
        )
        self.assertNotIn("{", rendered_ev["ru"])
        self.assertNotIn("|", rendered_ev["ru"])

        # DELETE удаляет запись
        r_del = client.delete(f"/api/pets/rpg/studio/pool/{th_id}/")
        self.assertEqual(r_del.status_code, 200)
        self.assertFalse(PetRpgPoolEntry.objects.filter(id=th_id).exists())

    def test_expedition_guarantees_at_least_one_monster_battle(self):
        """Каждый полный поход гарантированно включает хотя бы одну стычку с монстром."""
        self.pet.follow_owner = False
        self.pet.save(update_fields=["follow_owner"])
        base_now = timezone.now()
        for seed in range(1, 6):
            rng = random.Random(seed * 17)
            t0 = base_now + timedelta(hours=seed * 5)
            self.pet.level = 90.0
            self.pet.level_at = t0
            self.pet.save(update_fields=["level", "level_at"])
            exp = start_expedition(self.pet, trigger="manual", now=t0, rng=rng)
            advance_pet_rpg(self.pet, now=exp.ends_at + timedelta(minutes=1), allow_auto_start=False, send_push=False, rng=rng)
            battles = PetDiaryEntry.objects.filter(expedition=exp, kind="battle")
            self.assertGreaterEqual(battles.count(), 1, f"Expedition seed={seed} had no battle!")
            for b in battles:
                self.assertNotIn("{", b.text)
                self.assertNotIn("|", b.text)

    def test_studio_dictionary_round_trip_and_coverage(self):
        from .models import PetRpgPoolEntry
        from .pet_rpg_pool import ENCOUNTER_VARS, _clean_payload
        from .pet_rpg_text import SPECIES_NAMES

        rows = list(PetRpgPoolEntry.objects.filter(source="seed_0198"))
        self.assertEqual({r.kind for r in rows}, dict(PetRpgPoolEntry.KINDS).keys() - {"reaction"})
        self.assertEqual({r.payload["action"] for r in rows if r.kind == "encounter"}, set(ENCOUNTER_VARS))
        self.assertEqual({r.payload["species"] for r in rows if r.kind == "thought"}, {"all", *SPECIES_NAMES})
        for entry in rows:
            with self.subTest(code=entry.code):
                payload, code, error = _clean_payload(entry.kind, entry.payload)
                self.assertIsNone(error)
                self.assertEqual(payload, entry.payload)
                self.assertEqual(code, entry.code)

    def test_edit_encounter_reloads_engine_and_validates_action(self):
        from .models import PetRpgPoolEntry, Profile
        from .pet_rpg_text import build_encounter_text

        self.owner.role = Profile.ROLE_ADMIN
        self.owner.save(update_fields=["role"])
        client = client_for(self.owner)
        url = "/api/pets/rpg/studio/pool/"
        entry = PetRpgPoolEntry.objects.filter(kind="encounter", payload__action="campfire").first()
        PetRpgPoolEntry.objects.filter(kind="encounter", payload__action="campfire").exclude(pk=entry.pk).delete()
        detail = f"{url}{entry.pk}/"

        def render():
            return build_encounter_text("cat", "peer", "Мур", "kitty", "campfire", sex="f")

        render()
        for invalid in ({"ru": "Привет {got}"}, {"ru": "Привет", "ko": "{xp}"}, {"ru": "Привет", "action": "bad"}):
            self.assertEqual(client.patch(detail, invalid, format="json").status_code, 400)
        result = client.patch(detail, {"ru": "{Увидел|Увидела} имя {pet} в чате @{owner}."}, format="json")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(render()["ru"], "Увидела имя Мур в чате @peer.")
        self.assertEqual(client.delete(detail).status_code, 200)
        self.assertEqual(render()["ru"], "Мур (@peer)")

    def test_peaceful_monsters_in_expedition(self):
        from .pet_rpg_pool import get_dynamic_entries, get_dynamic_items

        exp = start_expedition(self.pet, trigger="manual")
        monsters = get_dynamic_entries("monster")
        artifact = next(it for it in get_dynamic_items() if it["category"] == "artifact")
        junk = make_pet_item(next(it for it in get_dynamic_items() if it["category"] == "junk"))
        trophy = {"kind": "trophy_pet", "code": "friend"}
        full = [trophy, make_pet_item(artifact), make_pet_item(artifact)]
        for attitude, action, pockets, roll in [
            ("friendly", "monster_gift", [trophy], 0.1),
            ("friendly", "monster_chat", full, 0.1),
            ("neutral", "monster_chat", full, 0.1),
            ("neutral", "monster_trade", [trophy, junk], 0.1),
            ("neutral", "monster_sale", [trophy, junk], 0.9),
        ]:
            with self.subTest(attitude=attitude, action=action):
                monster = next(m for m in monsters if m["attitude"] == attitude)
                self.pet.pockets = pockets
                self.pet.bag_tier = 0
                exp.steps_done = 0
                now = timezone.now()
                exp.ends_at = now + timedelta(hours=2)
                rng = mock.Mock(wraps=random.Random(10))
                rng.random.side_effect = [0.99, 0.99, 0.01, roll]
                rng.choice.return_value = monster
                rng.choices.return_value = [artifact]
                with mock.patch("chat.pet_rpg._roll_trophy_for_step", return_value=None):
                    step_expedition(self.pet, exp, now, rng=rng)
                self.pet.refresh_from_db()
                entry = PetDiaryEntry.objects.get(expedition=exp, kind="encounter", created_at=now)
                self.assertEqual(entry.meta["action"], action)
                self.assertEqual(self.pet.pockets[0], trophy)
                self.assertIn(monster["name"]["ru"], entry.texts["ru"])
                for text in entry.texts.values():
                    self.assertNotIn("{", text)
                if action == "monster_chat":
                    self.assertEqual(self.pet.pockets, full)
                elif action == "monster_sale":
                    self.assertEqual(self.pet.pockets, [trophy])
                    self.assertGreater(entry.meta["xp"], 0)
                else:
                    self.assertEqual([it["code"] for it in self.pet.pockets], ["friend", artifact["code"]])
        self.assertFalse(PetDiaryEntry.objects.filter(expedition=exp, kind="battle").exists())

    def test_monster_catalogue_and_dialogues(self):
        from .models import PetRpgPoolEntry
        from .pet_rpg_pool import _clean_payload
        from .pet_rpg_text import build_battle_text, build_encounter_text

        monsters = PetRpgPoolEntry.objects.filter(kind="monster")
        self.assertTrue(monsters.filter(code="feral_vacuum").exists())
        for row in monsters:
            with self.subTest(monster=row.code):
                m = row.payload
                self.assertGreaterEqual(sum(d["species"] == "all" for d in m["dialogues"]), 2)
                clean, code, error = _clean_payload("monster", m, existing=row)
                self.assertIsNone(error)
                self.assertEqual(clean, m)
                self.assertEqual(code, row.code)
                if m["attitude"] != "hostile":
                    self.assertTrue(m["item_codes"])
                for d in m["dialogues"]:
                    only = dict(m, dialogues=[d])
                    sp = "cat" if d["species"] == "all" else d["species"]
                    texts = build_battle_text(sp, only, won=True, xp_gain=15, sex="f")
                    for lang, text in texts.items():
                        self.assertNotIn("{", text)
                        self.assertIn("15", text)
                        self.assertIn(m["name"][lang], text)
        vacuum = monsters.get(code="feral_vacuum").payload
        battle = build_battle_text("cat", vacuum, won=False, xp_gain=6)
        self.assertIn("шерстью", battle["ru"])
        self.assertIn("fur", battle["en"])
        hedgehog = monsters.get(payload__name__ru="Ёж-почтальон").payload
        meeting = build_encounter_text("dog", "", "", "", "monster_chat", monster=hedgehog, sex="f")
        self.assertIn("Согласилась", meeting["ru"])

    def test_monster_editor_and_item_references(self):
        from .models import PetRpgPoolEntry, Profile
        from .pet_rpg_pool import get_dynamic_entries
        from .pet_rpg_text import build_battle_text

        self.owner.role = Profile.ROLE_ADMIN
        self.owner.save(update_fields=["role"])
        client = client_for(self.owner)
        url = "/api/pets/rpg/studio/pool/"
        item = client.post(url, {"kind": "item", "ru": "Семечко кометы"}, format="json").data["entry"]
        monster = PetRpgPoolEntry.objects.get(code="evil_alarm")
        detail = f"{url}{monster.pk}/"
        get_dynamic_entries("monster")
        for invalid in ({"item_codes": ["missing"]}, {"dialogues": [{"ru": {"line": "Ой"}}]},
                        {"dialogues": [{"ru": {"line": "Эй", "reaction": "{got}"}}]}):
            self.assertEqual(client.patch(detail, invalid, format="json").status_code, 400)
        scene = {"species": "all", "ru": {"line": "На работу!", "reaction": "{Уволился|Уволилась}."}}
        updated = client.patch(detail, {"dialogues": [scene], "item_codes": [item["code"]]}, format="json")
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.data["entry"]["payload"]["name"], monster.payload["name"])
        current = next(m for m in get_dynamic_entries("monster") if m["code"] == monster.code)
        text = build_battle_text("tree", current, won=True, xp_gain=12)
        self.assertIn("Уволилась.", text["ru"])
        item_url = f"{url}{item['id']}/"
        self.assertEqual(client.delete(item_url).status_code, 409)
        cleared = client.patch(detail, {"dialogues": [], "item_codes": None}, format="json")
        self.assertNotIn("item_codes", cleared.data["entry"]["payload"])
        self.assertNotIn("dialogues", cleared.data["entry"]["payload"])
        self.assertEqual(client.delete(item_url).status_code, 200)

    def test_monster_offer_filter_respects_hunger_and_empty_selection(self):
        from .pet_rpg_pool import get_dynamic_entries

        exp = start_expedition(self.pet, trigger="manual")
        friend = next(m for m in get_dynamic_entries("monster") if m["attitude"] == "friendly")
        for codes, hunger, expected in [
            (["fridge_compass"], False, "fridge_compass"),
            (["fridge_compass", "pocket_crouton"], True, "pocket_crouton"),
            (["fridge_compass"], True, None),
            ([], False, None),
            (["deleted_item"], False, None),
        ]:
            with self.subTest(codes=codes, hunger=hunger):
                exp.kind = PetExpedition.KIND_HUNGER if hunger else PetExpedition.KIND_NORMAL
                exp.steps_done = 0
                self.pet.pockets = []
                self.pet.bag_tier = len(BAG_TIERS) - 1
                rng = mock.Mock(wraps=random.Random(14))
                rng.random.side_effect = [0.98, 0.01]
                rng.choice.return_value = dict(friend, item_codes=codes)
                with mock.patch("chat.pet_rpg._roll_trophy_for_step", return_value=None):
                    step_expedition(self.pet, exp, rng=rng)
                self.assertEqual([p["code"] for p in self.pet.pockets], [expected] if expected else [])

    def test_location_catalogue_links_and_local_events(self):
        from .models import PetRpgPoolEntry
        from .pet_rpg_pool import _clean_payload, get_dynamic_locations, location_entries
        from .pet_rpg_text import build_trail_event_text

        locations = get_dynamic_locations()
        self.assertEqual(len({p["id"] for p in locations}), len(locations))
        thematic = [p for p in locations if p.get("event_codes")]
        self.assertEqual(len(thematic), 14)
        common = {e["code"] for e in location_entries({}, "event")}
        for loc in thematic:
            with self.subTest(place=loc["name"]["ru"]):
                for kind in ("monster", "event", "item"):
                    entries = location_entries(loc, kind)
                    self.assertEqual({e["code"] for e in entries}, set(loc[kind + "_codes"]))
                self.assertEqual(len(loc["monster_codes"]), 4)
                self.assertGreaterEqual(len(loc["item_codes"]), 4)
                self.assertTrue(common.isdisjoint(loc["event_codes"]))
                if loc["hunger_ok"]:
                    self.assertTrue(location_entries(loc, "item", hunger=True))
                for hunger in ([True, False] if loc["hunger_ok"] else [False]):
                    texts = build_trail_event_text("cat", loc["id"], hunger, False, random.Random(4))
                    self.assertFalse(texts["ru"].startswith("📍"))
                    for value in texts.values():
                        self.assertNotIn("{", value)
        for row in PetRpgPoolEntry.objects.filter(source="seed_0200"):
            clean, code, error = _clean_payload(row.kind, row.payload, existing=row)
            self.assertIsNone(error)
            self.assertEqual(code, row.code)
            self.assertEqual(clean, row.payload)

    def test_location_studio_selection_and_clear(self):
        from .models import PetRpgPoolEntry, Profile
        from .pet_rpg_pool import location_entries
        from .pet_rpg_text import location_info

        self.owner.role = Profile.ROLE_ADMIN
        self.owner.save(update_fields=["role"])
        client = client_for(self.owner)
        url = "/api/pets/rpg/studio/pool/"
        loc = PetRpgPoolEntry.objects.get(code="fridge_alley")
        detail = f"{url}{loc.pk}/"
        event = PetRpgPoolEntry.objects.filter(kind="event", payload__mode="expedition").first()
        self.assertGreater(len(location_entries(location_info(loc.code), "monster")), 1)
        for bad in ({"item_codes": ["missing"]}, {"event_codes": ["evil_alarm"]}, {"monster_codes": "all"}):
            self.assertEqual(client.patch(detail, bad, format="json").status_code, 400)
        options = {"monster_codes": ["evil_alarm"], "item_codes": ["cola_cap"], "event_codes": [event.code]}
        self.assertEqual(client.patch(detail, options, format="json").status_code, 200)
        place = location_info(loc.code)
        for kind in ("monster", "event", "item"):
            self.assertEqual([r["code"] for r in location_entries(place, kind)], options[kind + "_codes"])
        self.assertEqual(location_entries(place, "item", hunger=True), [])
        self.assertEqual(client.delete(f"{url}{event.pk}/").status_code, 409)
        self.assertEqual(client.patch(detail, {"monster_codes": [], "event_codes": None}, format="json").status_code, 200)
        changed = location_info(loc.code)
        self.assertFalse(location_entries(changed, "monster"))
        self.assertGreater(len(location_entries(changed, "event")), 1)
        self.assertEqual(changed["item_codes"], ["cola_cap"])

    def test_expedition_uses_selected_location_and_can_skip_battle(self):
        from .models import PetRpgPoolEntry
        from .pet_rpg_pool import invalidate_pool_cache

        exp = start_expedition(self.pet, trigger="manual")
        loc = PetRpgPoolEntry.objects.get(code=exp.location_id)
        self.pet.bag_tier = len(BAG_TIERS) - 1
        exp.steps_done = 1
        event = PetRpgPoolEntry.objects.create(kind="event", code="ev_local_test",
                                               payload={"ru": "Здесь гуляю только я.", "location_only": True})
        for monsters, items, expected in [([], [], "event"), ([], ["cola_cap"], "loot"), (["evil_alarm"], [], "battle")]:
            loc.payload.update(monster_codes=monsters, item_codes=items, event_codes=[event.code])
            loc.save()
            invalidate_pool_cache()
            rng = mock.Mock(wraps=random.Random(4))
            rng.random.side_effect = [0.99, 0.99, 0.01, 0.99]
            now = timezone.now()
            with mock.patch("chat.pet_rpg._roll_trophy_for_step", return_value=None):
                step_expedition(self.pet, exp, now=now, rng=rng)
            entry = PetDiaryEntry.objects.get(expedition=exp, created_at=now, kind=expected)
            if expected == "event":
                self.assertEqual(entry.texts["ru"], event.payload["ru"])
            elif expected == "loot":
                self.assertEqual(entry.meta["item_code"], "cola_cap")
            else:
                self.assertIn("Будильник", entry.meta["monster"]["ru"])

    def test_reaction_precedence_validation_and_rotation(self):
        from .models import PetRpgPoolEntry, Profile
        from .pet_rpg_pool import REACTIONS, _clean_payload
        from .pet_rpg_text import action_text

        rows = PetRpgPoolEntry.objects.filter(kind="reaction")
        self.assertEqual({e.payload["action"] for e in rows}, set(REACTIONS))
        for e in rows:
            payload, code, error = _clean_payload("reaction", e.payload)
            self.assertIsNone(error)
            self.assertEqual(payload, e.payload)
            self.assertEqual(code, e.code)
        item = make_pet_item(next(x for x in PET_ITEMS if x["code"] == "cola_cap"))
        phrases = [action_text(self.pet, "find", item)["ru"] for _ in range(5)]
        self.assertEqual(len(set(phrases)), 5)
        self.assertTrue(all(item["name"]["ru"] in text for text in phrases))
        self.owner.role = Profile.ROLE_ADMIN
        self.owner.save(update_fields=["role"])
        client = client_for(self.owner)
        url = "/api/pets/rpg/studio/pool/"
        data = {"kind": "reaction", "action": "find", "item_code": "cola_cap", "ru": "Уникальная {item}"}
        self.assertEqual(client.post(url, dict(data, item_code="fake"), format="json").status_code, 400)
        self.assertEqual(client.post(url, dict(data, action="idle"), format="json").status_code, 400)
        self.assertEqual(client.post(url, data, format="json").status_code, 201)
        self.assertIn("Уникальная", action_text(self.pet, "find", item)["ru"])
        self.assertEqual(client.post(url, dict(data, species=self.pet.species, ru="Моя {item}"), format="json").status_code, 201)
        self.assertIn("Моя", action_text(self.pet, "find", item)["ru"])

    def test_existing_diaries_cleaned_per_pet(self):
        from importlib import import_module
        from django.apps import apps
        from django.db import connection

        other = Pet.objects.create(owner=make_user("other_diary"), species="cat")
        now = timezone.now()
        for pet in (self.pet, other):
            for i in range(25):
                PetDiaryEntry.objects.create(pet=pet, kind="letter", text=str(i), created_at=now - timedelta(minutes=i))
            for kind, meta in [("return", {"trophies": [{"kind": "pet"}]}), ("loot", {"item_code": "x"})]:
                PetDiaryEntry.objects.create(pet=pet, kind=kind, meta=meta, created_at=now - timedelta(days=1))
        migration = import_module("chat.migrations.0202_diary_window")
        migration.classify(apps, connection.schema_editor())
        for pet in (self.pet, other):
            entries = PetDiaryEntry.objects.filter(pet=pet)
            self.assertEqual(entries.count(), 22)
            self.assertEqual(entries.filter(in_history=True).count(), 2)
            self.assertEqual(list(entries.filter(kind="letter").values_list("text", flat=True)), list(map(str, range(20))))

    def test_diary_window_and_history_are_separate(self):
        from .pet_rpg import _add_diary, DIARY_WINDOW

        now = timezone.now()
        text = {"ru": "Запись", "en": "Entry", "ko": "기록"}
        archive = []
        for kind, meta in [
            ("loot", {"item_code": "old_ticket"}), ("loot", {"trophy_kind": "trophy_pet"}),
            ("encounter", {"action": "trade"}), ("encounter", {"action": "monster_gift", "item_code": "cola_cap"}),
            ("battle", {"won": True, "item_code": "old_ticket"}), ("bag_upgrade", {}),
        ]:
            row = _add_diary(self.pet, kind, text, meta=meta, created_at=now - timedelta(hours=1))
            archive.append(str(row.id))
        for i in range(28):
            _add_diary(self.pet, ["thought", "event", "battle", "encounter"][i % 4], text,
                       created_at=now - timedelta(seconds=28-i))
        self.assertEqual(PetDiaryEntry.objects.filter(pet=self.pet).count(), DIARY_WINDOW + len(archive))
        c = self._client()
        page = c.get("/api/pets/rpg/diary/?limit=200").data
        self.assertEqual(len(page["entries"]), DIARY_WINDOW)
        self.assertFalse(page["has_more"])
        self.assertFalse(set(archive).intersection(r["id"] for r in page["entries"]))
        self.assertEqual(len(c.get("/api/pets/rpg/?limit=200").data["diary"]), DIARY_WINDOW)
        older = c.get("/api/pets/rpg/diary/", {"before": page["entries"][-1]["created_at"]})
        self.assertEqual(older.data["entries"], [])
        history = c.get("/api/pets/rpg/diary/?history=1&limit=3").data
        last = history["entries"][-1]
        history2 = c.get("/api/pets/rpg/diary/", {"history": "1", "before": last["created_at"], "before_id": last["id"]}).data
        self.assertEqual({e["id"] for e in history["entries"] + history2["entries"]}, set(archive))

    def test_rotation_memory_is_independent_of_current_location_and_loot(self):
        from .pet_rpg_text import build_trail_event_text

        events = [{"ru": "Утро в {loc}"}, {"ru": "Ночь в {loc}"}]
        words = [build_trail_event_text("cat", loc, False, False, random.Random(1), pet_id=self.pet.id,
                                        extra_events=events)["ru"].split()[0] for loc in ["dump", "market", "pier"]]
        self.assertNotEqual(words[0], words[1])
        self.assertEqual(words[0], words[2])


@skipUnlessDBFeature("has_select_for_update")
class ConcurrentExpeditionTests(TransactionTestCase):
    def test_four_workers_process_one_step_and_one_return(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        from django.db import connections
        from .pet_rpg import _process_expedition

        now = timezone.now()
        owner = make_user("rpg_concurrent")
        owner.created_at = now - timedelta(days=20)
        owner.save(update_fields=["created_at"])
        pet = Pet.objects.create(owner=owner, level=85)
        exp = PetExpedition.objects.create(
            pet=pet, next_step_at=now, ends_at=now + timedelta(minutes=8),
        )
        barrier = Barrier(4, timeout=15)

        def run(at):
            try:
                barrier.wait()
                _process_expedition(pet.id, exp.id, at, random.Random(2))
            finally:
                connections.close_all()

        trophy = {
            "id": "pzd2", "code": "pzd_2", "kind": "trophy_pzd",
            "emoji": "🪙", "value": 999, "meta": {"amount": 2},
            "name": {"ru": "2 PZD", "en": "2 PZD", "ko": "2 PZD"},
        }
        with ThreadPoolExecutor(max_workers=4) as pool:
            with mock.patch("chat.pet_rpg._roll_trophy_for_step", return_value=trophy) as roll:
                list(pool.map(run, [now] * 4))
                self.assertEqual(roll.call_count, 1)
            list(pool.map(run, [exp.ends_at] * 4))
        owner.refresh_from_db()
        self.assertEqual(owner.pzd_balance, 2)
        for kind in ("loot", "return"):
            self.assertEqual(PetDiaryEntry.objects.filter(expedition=exp, kind=kind).count(), 1)
        self.assertEqual(PzdTransaction.objects.filter(user=owner, kind="pet_expedition").count(), 1)
