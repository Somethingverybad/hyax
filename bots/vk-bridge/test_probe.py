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
        with patch.object(probe.time, "monotonic", side_effect=[0, 599, 599, 600, 600]), \
             patch.object(probe, "read_json", side_effect=[server, {
                 "ts": "2", "updates": [event(text="private https://vk.com/audio_playlist1_3")]}]) as api, \
             redirect_stdout(stream):
            probe.listen(244394835, "secret")
        self.assertEqual(api.call_count, 2)
        self.assertIn("wait=1", api.call_args.args[0].full_url)
        self.assertIn("10 минут", stream.getvalue())
        self.assertIn("Ссылка на плейлист", stream.getvalue())
        self.assertNotRegex(stream.getvalue(), "private|secret")

    def test_poll_status(self):
        for updates, expected in [([], "0, входящих message_new 0"),
                                  ([event(peer_id=999, text="hidden")], "1, входящих message_new 1")]:
            stream = io.StringIO()
            server = {"server": "https://lp.vk.com/check", "key": "secret", "ts": "1"}
            with patch.object(probe.time, "monotonic", side_effect=[0, 1, 2, 22, 600]), \
                 patch.object(probe, "connect", return_value=server), \
                 patch.object(probe, "read_json", return_value={"ts": "2", "updates": updates}), \
                 redirect_stdout(stream), self.assertRaises(probe.ProbeError):
                probe.listen(244394835, "secret")
            self.assertIn(expected, stream.getvalue())
            self.assertNotRegex(stream.getvalue(), "hidden|secret|999")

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

    def test_plain_text_animation_requires_valid_lottie(self):
        import gzip
        import stickers
        with patch.object(stickers, "build_opener") as build:
            response = build.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.headers.get_content_type.return_value = "text/plain"
            response.read.return_value = gzip.compress(
                b'{"w":512,"h":512,"fr":60,"ip":0,"op":180,"layers":[{"ty":4}]}')
            self.assertTrue(stickers.to_tgs(stickers.fetch_animation(114185)))
            response.read.return_value = b"unavailable"
            with self.assertRaises(ValueError):
                stickers.to_tgs(stickers.fetch_animation(114185))
            response.headers.get_content_type.return_value = "text/html"
            with self.assertRaises(ValueError):
                stickers.fetch_animation(114185)

    def test_literal_path_link(self):
        import gzip
        import json
        from stickers import to_tgs

        def layer(name, ks):
            shape = {"ty": "sh", "nm": "P", "ks": ks}
            return {"nm": name, "st": 28, "shapes": [{"ty": "gr", "nm": "G", "it": [shape]}]}

        link = "var $bm_rt;\n$bm_rt = thisComp.layer('L').content('G').content('P').path;"
        path = {"a": 1, "k": [{"t": 28}]}
        layers = [layer("L", path), layer("B", {"a": 0, "k": {}, "x": link})]
        doc = {"w": 512, "h": 512, "fr": 30, "ip": 0, "op": 60,
               "layers": [{"ty": 0}], "assets": [{"layers": layers}]}
        result = json.loads(gzip.decompress(to_tgs(json.dumps(doc).encode())))
        self.assertEqual(result["assets"][0]["layers"][1], layer("B", path))
        layers[0]["st"] = 0
        with self.assertRaises(ValueError):
            to_tgs(json.dumps(doc).encode())
        layers[0]["st"] = 28
        layers[1] = layer("B", {"x": link + "extra()"})
        with self.assertRaises(ValueError):
            to_tgs(json.dumps(doc).encode())

    def test_diagnose(self):
        import probe
        stream = io.StringIO()
        settings = {"is_enabled": True, "events": {"message_new": 0}}
        history = {"items": [{"from_id": 123, "peer_id": 123, "text": "hidden"},
                             {"from_id": 124, "peer_id": 124, "text": "other"}]}
        with patch.object(probe, "vk_api", side_effect=[settings, history]) as api, redirect_stdout(stream):
            probe.diagnose(244394835, "secret", 123)
        api.assert_called_with("messages.getHistory", "secret", group_id=244394835, peer_id=123, count=10)
        self.assertIn("message_new — выключено", stream.getvalue())
        self.assertIn("входящих 1", stream.getvalue())
        self.assertNotRegex(stream.getvalue(), "hidden|other|secret|123")

    def test_diagnose_without_settings_permission(self):
        stream = io.StringIO()
        with patch.object(probe, "vk_api", side_effect=[probe.ProbeError("Ошибка API ВК 15"), {"items": []}]), \
             redirect_stdout(stream):
            probe.diagnose(244394835, "secret", 123)
        self.assertIn("Настройки недоступны", stream.getvalue())
        self.assertIn("проверено 0", stream.getvalue())

    def test_share_formats(self):
        for url in ("https://vk.ru/music?z=audio_playlist-1_42_secret%3Fref%3Dabc",
                    "https://music.vk.com/playlist/1_42", "m.vk.com/audio_playlist1_42",
                    "https://vk.com/music/playlist/-1_42_secret?ref=test"):
            with self.subTest(url=url):
                msg = event(text="Послушай " + url, attachments=[{"type": "link", "link": {"url": url}}])
                self.assertEqual(probe.describe(msg, 244394835), ["Ссылка на плейлист"])
        self.assertIn("Короткая", probe.link_label("https://vk.cc/secret"))
        for url in ("https://fakevk.com/audio_playlist1_42", "https://vk.com.evil/audio_playlist1_42",
                    "https://vk.ru/away.php?url=https://vk.com/audio_playlist1_42"):
            self.assertNotIn("Ссылка на плейлист", probe.describe(event(text=url), 244394835))

    def test_mobile_playlist_redirect(self):
        direct = probe.parse_playlist("https://vk.ru/music/playlist/123_456_private")
        mobile = "https://m.vk.ru/audio?act=audio_playlist123_456"
        self.assertEqual(direct, probe.PlaylistRef(123, 456))
        self.assertEqual(direct.access_key, "private")
        self.assertNotIn("private", repr(direct))
        self.assertEqual(direct, probe.parse_playlist(mobile))
        self.assertEqual(probe.parse_playlist(mobile).access_key, "")
        msg = event(attachments=[{"type": "link", "link": {"url": mobile}}])
        self.assertEqual(probe.describe(msg, 244394835), ["Ссылка на плейлист"])
        for bad in ("https://vk.cc/music/playlist/123_456", "https://vk.ru/away?act=audio_playlist123_456",
                    "https://m.vk.ru/audio?act=audio_playlist123", "https://m.vk.ru/audio?act=audio_playlist1_2/evil"):
            self.assertIsNone(probe.parse_playlist(bad))
