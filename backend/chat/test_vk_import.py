import tempfile
import unittest
import uuid
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from django.test import override_settings
from rest_framework.exceptions import PermissionDenied, ValidationError
from . import vk_import as vk


class ImportTests(unittest.TestCase):
    @patch('chat.vk_access.tester_ids', return_value=[])
    def test_owner(self, _ids):
        owner = uuid.uuid4()
        bot = SimpleNamespace(id=vk.BRIDGE, is_bot=True, bot_private=True, bot_owner_id=owner)
        self.assertEqual(vk.owner_for(bot), owner)
        view = vk.VkStickerImport()
        bogus = SimpleNamespace(user=SimpleNamespace(profile=bot), data={'user_id': str(uuid.uuid4())})
        with self.assertRaises(PermissionDenied):
            view.post(bogus)
        bot.id = uuid.uuid4()
        with self.assertRaises(PermissionDenied):
            vk.owner_for(bot)

    def test_manifest(self):
        item = {'id': 42, 'animated': True}
        self.assertEqual(vk.validate_items({'stickers': [item], 'sticker_id': 42}), {'42': True})
        for items in ([], [item, item], [dict(item, id='https://invalid')], [dict(item, animated='no')], [dict(item, id=43)]):
            with self.assertRaises(ValidationError):
                vk.validate_items({'sticker_id': 42, 'stickers': items})

    def test_failed_download_leaves_no_files_or_pack(self):
        with tempfile.TemporaryDirectory() as tmp, override_settings(MEDIA_ROOT=tmp), \
                patch.object(vk, 'fetch_png', side_effect=[b'png', ValueError()]), \
                patch.object(vk, 'StickerPack') as packs:
            with self.assertRaises(ValueError):
                vk.import_pack(uuid.uuid4(), uuid.uuid4(), 'Test', {'1': False, '2': False})
            packs.objects.create.assert_not_called()
            self.assertFalse(list((Path(tmp) / 'stickers').iterdir()))

    def test_private_author_and_saved_pack(self):
        owner = uuid.uuid4()
        with tempfile.TemporaryDirectory() as tmp, override_settings(MEDIA_ROOT=tmp), \
                patch.object(vk, 'fetch_png', return_value=b'png'), \
                patch.object(vk.transaction, 'atomic', return_value=nullcontext()), \
                patch.object(vk, 'StickerPack') as packs, patch.object(vk,'Sticker') as stickers, \
                patch.object(vk,'UserStickerPack') as saved:
            pack = packs.objects.select_for_update.return_value.get_or_create
            pack.return_value = (packs.objects.create.return_value, True)
            pack.return_value[0].is_public = pack.return_value[0].open_add = False
            pack.return_value[0].kind = 'sticker'
            pack.return_value[0].stickers.count.return_value = 0
            pack.return_value[0].stickers.order_by.return_value.values_list.return_value.first.return_value = None
            vk.import_pack(owner, uuid.uuid4(), 'Test', {'10':False})
            fields = pack.call_args.kwargs
            self.assertEqual(fields['author_id'], owner)
            self.assertFalse(fields['defaults']['is_public'])
            saved.objects.get_or_create.assert_called_once_with(user_id=owner, pack=packs.objects.create.return_value)
            stickers.objects.bulk_create.assert_called_once()

    @patch('chat.vk_access.tester_ids', return_value=[])
    def test_existing_pack_skips_duplicates_and_appends_only_missing(self, _ids):
        owner = uuid.uuid4()
        bot = SimpleNamespace(id=vk.BRIDGE, is_bot=True, bot_private=True, bot_owner_id=owner)
        data = dict(user_id=str(owner), product_id=1646, sticker_id=77704,
                    stickers=[{'id': 77704, 'animated': True}])
        req = SimpleNamespace(user=SimpleNamespace(profile=bot), data=data)
        pid = uuid.uuid5(vk.BRIDGE, f'{owner}:1646')
        view = vk.VkStickerImport()
        with patch.object(vk, 'StickerPack') as packs, patch.object(vk, 'cache') as cache, \
                patch.object(vk.threading, 'Thread') as thread:
            pack = packs.objects.filter.return_value.first.return_value
            pack.is_public = pack.open_add = False
            pack.kind = 'sticker'
            pack.stickers.values_list.return_value = [uuid.uuid5(pid, '77704')]
            self.assertTrue(view.post(req).data['duplicate'])
            thread.assert_not_called()
            data['stickers'].append({'id': 77700, 'animated': True})
            self.assertEqual(view.post(req).status_code, 202)
            self.assertEqual(thread.call_args.kwargs['args'][3], {'77700': True})
            cache.get.return_value = 'working'
            self.assertEqual(view.get(req, pid).data['status'], 'working')
            cache.get.return_value = 'failed'
            self.assertEqual(view.get(req, pid).data['status'], 'failed')

    def test_private_bridge_acl(self):
        owner, tester = uuid.uuid4(), uuid.uuid4()
        bot = SimpleNamespace(id=vk.BRIDGE, is_bot=True, bot_private=True, bot_owner_id=owner)
        req = SimpleNamespace(user=SimpleNamespace(profile=bot))
        with patch('chat.vk_access.tester_ids', return_value=frozenset()):
            self.assertEqual(vk.VkStickerImport().get(req).data['testers'], [str(owner)])
            with self.assertRaises(PermissionDenied):
                vk.owner_for(bot, str(tester))
        with patch('chat.vk_access.tester_ids', return_value=frozenset([tester])):
            self.assertEqual(vk.owner_for(bot, str(tester)), tester)
            with self.assertRaises(PermissionDenied):
                vk.owner_for(bot, str(uuid.uuid4()))
            bot.bot_private = False
            with self.assertRaises(PermissionDenied):
                vk.owner_for(bot, str(tester))

    def test_disconnect_retries_same_file(self):
        from http.client import RemoteDisconnected
        with patch.object(vk, 'fetch_png', side_effect=[RemoteDisconnected(), b'png']) as fetch, patch.object(vk.time, 'sleep') as sleep:
            self.assertEqual(vk.download_sticker('42', False, vk.time.monotonic() + 300), b'png')
            self.assertEqual([c.args for c in fetch.call_args_list], [('42',), ('42',)])
            sleep.assert_called_once_with(1)

    def test_retry_limits(self):
        from urllib.error import HTTPError
        for error, seconds, calls in [(HTTPError('', 403, '', {}, None), 300, 1),
                                       (TimeoutError(), 10, 1), (ConnectionResetError(), 300, 4)]:
            with patch.object(vk, 'fetch_animation', side_effect=error) as fetch, patch.object(vk.time, 'sleep'):
                with self.assertRaises(type(error)):
                    vk.download_sticker('42', True, vk.time.monotonic() + seconds)
                self.assertEqual(fetch.call_count, calls)
