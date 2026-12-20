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
    def test_owner(self):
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
            vk.import_pack(owner, uuid.uuid4(), 'Test', {'10':False})
            fields = packs.objects.create.call_args.kwargs
            self.assertEqual(fields['author_id'], owner)
            self.assertFalse(fields['is_public'])
            saved.objects.create.assert_called_once_with(user_id=owner, pack=packs.objects.create.return_value)
            stickers.objects.bulk_create.assert_called_once()
