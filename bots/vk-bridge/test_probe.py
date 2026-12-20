import io
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

import probe


def event(**kw):
    return {"type": "message_new", "group_id": 244394835,
            "object": {"message": {"from_id": 123, "peer_id": 123, **kw}}}


class ProbeTest(unittest.TestCase):
    def test_only_direct(self):
        for item in (event(peer_id=2000000033), event(out=1), event(from_id=-1), {**event(), "group_id": 1}):
            self.assertEqual(probe.describe(item, 244394835), [])

    def test_fields_not_values(self):
        msg = event(text="private https://vk.ru/music/playlist/-1_55_secret",
                    attachments=[{"type": "sticker", "sticker": {
                        "product_id": 123456, "images": [{"url": "private"}]}}])
        result = probe.describe(msg, 244394835)
        self.assertIn("Ссылка на плейлист", result)
        self.assertIn("Есть ID набора", result)
        self.assertNotRegex(str(result), "private|123456|secret")

    def test_missing_pack(self):
        msg = event(attachments=[{"type": "sticker", "sticker": {"sticker_id": 12}}])
        self.assertIn("Нет ID набора", probe.describe(msg, 244394835))

    def test_reject_foreign_poll_host(self):
        with patch.object(probe, "read_json", return_value={"response": {"server": "https://vk.com.invalid"}}):
            with self.assertRaises(probe.ProbeError):
                probe.connect(244394835, "secret")

    def test_poll(self):
        stream = io.StringIO()
        server = {"response": {"server": "https://lp.vk.com/check", "key": "secret", "ts": "1"}}
        with patch.object(probe.time, "monotonic", side_effect=[0, 1, 2, 121]), \
             patch.object(probe, "read_json", side_effect=[server, {
                 "ts": "2", "updates": [event(text="private https://vk.com/audio_playlist1_3")]}]) as api, \
             redirect_stdout(stream):
            probe.listen(244394835, "secret")
        self.assertEqual(api.call_count, 2)
        self.assertIn("Ссылка на плейлист", stream.getvalue())
        self.assertNotRegex(stream.getvalue(), "private|secret")

    def test_animation_variants_do_not_leak_links(self):
        sticker = {"animations": [{"type": "dark", "url": "https://example.org/private"},
                                  {"type": "light", "url": "https://example.org/private2"}],
                   "animation_url": "https://example.org/private3"}
        result = probe.describe(event(attachments=[{"type": "sticker", "sticker": sticker}]), 244394835)
        self.assertIn("Ссылки на анимацию: dark, light, default", result)
        self.assertNotIn("private", str(result))
        self.assertFalse(probe.animation_links(dict(sticker, is_allowed=False)))

    def test_lottie_roundtrip(self):
        import gzip
        import json
        from stickers import to_tgs
        doc = {"w":512,"h":512,"fr":30,"ip":0,"op":60,"layers":[{"ty":4,"shapes":[]}]}
        result = to_tgs(json.dumps(doc).encode())
        self.assertEqual(json.loads(gzip.decompress(to_tgs(result))), doc)
        for bad in ({"layers":[]},{"op":0},{"assets":[{"p":"img.png"}]}, {"layers":[{"x":"script"}]}):
            with self.assertRaises(ValueError):
                to_tgs(json.dumps(dict(doc, **bad)).encode())

    def test_fixed_vk_origin(self):
        import stickers
        with patch.object(stickers, "build_opener") as build:
            for bad in ("1?key=2", "https://example.org", "0", "1/../admin", "-2"):
                with self.assertRaises(ValueError):
                    stickers.fetch_animation(bad)
            build.assert_not_called()
            response = build.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.headers.get_content_type.return_value = "application/json"
            response.read.return_value = b"{}"
            self.assertEqual(stickers.fetch_animation(108762), b"{}")
            req = build.return_value.open.call_args[0][0]
            self.assertEqual(req.full_url, "https://vk.ru/sticker/3-108762.json")
            self.assertNotIn("Authorization", req.headers)
