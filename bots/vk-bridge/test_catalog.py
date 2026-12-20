import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from catalog import export_pack, fetch_png, parse_grid


class CatalogTests(unittest.TestCase):
    def test_grid_order_dedup_and_preview(self):
        items = parse_grid('''<div data-testid="sticker-765030"><img src="https://vk.ru/sticker/1-765030-256b"></div>
            <div data-testid="sticker-animated-108762"><img src="https://vk.ru/sticker/1-108762-128"></div>
            <div data-testid="sticker-765030"></div>''')
        self.assertEqual(list(items.items()), [("765030", False), ("108762", True)])

    def test_images_only(self):
        self.assertEqual(parse_grid('<img src="https://vk.ru/sticker/1-765030-256b">'), {"765030": False})

    def test_reject_ambiguous_grid(self):
        for fragment in ('<html><div data-testid="sticker-1">', '<img src="https://example.org/sticker/1-1-512">',
                         '<div data-testid="sticker-1"><img src="https://vk.ru/sticker/1-2-256b">'):
            with self.assertRaises(ValueError):
                parse_grid(fragment)

    def test_invalid_id(self):
        with patch("chat.vk_assets.build_opener") as build:
            with self.assertRaises(ValueError):
                fetch_png("1?url=2")
            build.assert_not_called()

    def test_archive_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as d, patch("catalog.fetch_png", return_value=b"png"):
            out = Path(d) / "pack.zip"
            export_pack({"765030": False}, out)
            with self.assertRaises(FileExistsError):
                export_pack({"765030": False}, out)
            with zipfile.ZipFile(out) as z:
                self.assertEqual(json.loads(z.read("stickers.json")), [{"id": "765030", "file": "001-765030.png"}])

    def test_partial_download_not_published(self):
        with tempfile.TemporaryDirectory() as d, patch("catalog.fetch_png", side_effect=[b"png", OSError()]), patch("catalog.time.sleep"):
            out = Path(d) / "pack.zip"
            with self.assertRaises(OSError):
                export_pack({"1": False, "3": False}, out)
            self.assertFalse(out.exists())
