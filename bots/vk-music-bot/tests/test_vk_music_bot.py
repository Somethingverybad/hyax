import unittest

from core.vk import (
    Track,
    VkAudioClient,
    VkAudioError,
    friendly_error,
    is_vk_audio_url,
    safe_file_part,
)
from service import TRACKS, duration, result_buttons


class VkCoreTests(unittest.TestCase):
    def setUp(self):
        TRACKS.clear()

    def test_track_normalization_and_raw_id(self):
        track = Track.from_vk({
            "owner_id": 7,
            "id": 9,
            "artist": "Artist",
            "title": "Track",
            "duration": 123,
            "access_key": "key",
        })
        self.assertEqual(track.raw_id, "7_9_key")
        self.assertEqual(duration(track.duration), "2:03")

    def test_audio_host_allowlist(self):
        self.assertTrue(is_vk_audio_url("https://psv4.vkuseraudio.net/a.m3u8"))
        self.assertTrue(is_vk_audio_url("https://cs1.userapi.com/a.mp3"))
        self.assertFalse(is_vk_audio_url("http://psv4.vkuseraudio.net/a.mp3"))
        self.assertFalse(is_vk_audio_url("https://vkuseraudio.net.evil.test/a.mp3"))

    def test_result_buttons_fit_hyax_limit(self):
        tracks = [Track(7, i, "Artist", f"Track {i}", 60 + i) for i in range(12)]
        rows = result_buttons("chat", tracks)
        self.assertEqual(len(rows), 8)
        self.assertTrue(rows[0][0]["data"].startswith("vk|"))
        self.assertLessEqual(len(rows[0][0]["text"]), 64)
        self.assertEqual(len(TRACKS), 8)

    def test_safe_filename(self):
        self.assertEqual(safe_file_part('A/B: "track"'), "A B track")

    def test_permission_error_is_clear(self):
        text = friendly_error(VkAudioError("failed", code=28))
        self.assertIn("ошибка 28", text)
        self.assertIn("service token", text)


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    def raise_for_status(self):
        return None

    async def json(self, **_kwargs):
        return self.payload


class FakeSession:
    def __init__(self, payload):
        self.payload = payload
        self.calls = []

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return FakeResponse(self.payload)


class VkClientTests(unittest.IsolatedAsyncioTestCase):
    async def test_search_uses_post_body_and_normalizes_result(self):
        session = FakeSession({"response": {"items": [{
            "owner_id": 7, "id": 9, "artist": "Artist", "title": "Track",
        }]}})
        tracks = await VkAudioClient(session, "secret").search("query")
        self.assertEqual(tracks, [Track(7, 9, "Artist", "Track")])
        self.assertEqual(session.calls[0][1]["data"]["access_token"], "secret")
        self.assertEqual(session.calls[0][1]["data"]["q"], "query")

    async def test_vk_error_code_is_preserved(self):
        session = FakeSession({"error": {"error_code": 28, "error_msg": "denied"}})
        with self.assertRaises(VkAudioError) as caught:
            await VkAudioClient(session, "secret").search("query")
        self.assertEqual(caught.exception.code, 28)


if __name__ == "__main__":
    unittest.main()
