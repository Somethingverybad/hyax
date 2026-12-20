from unittest import TestCase, mock

from . import transcribe


@mock.patch("chat.translate._openrouter_key", return_value="")
@mock.patch("chat.transcribe.record_stt_usage")
@mock.patch("chat.transcribe._extract_mp3", return_value=b"audio")
@mock.patch("chat.transcribe._has_speech")
@mock.patch("httpx.post")
class SpeechGateTests(TestCase):
    def test_silence_skips_provider(self, post, speech, *_):
        speech.return_value = False
        self.assertEqual(transcribe._openrouter_transcribe("video.mp4", 18), ("", "", 18))
        post.assert_not_called()

    def test_fallback_does_not_save_chat_reply(self, post, speech, *_):
        def response(text):
            return {"choices": [{"message": {"content": text}}]}
        speech.return_value = True
        post.return_value.json.side_effect = [
            response("I'm sorry, I can't help with that."),
            response('{"lang":"en","text":"Hello, how are you today?"}'),
        ]
        with mock.patch.dict("os.environ", TRANSCRIBE_OPENROUTER_MODEL="a,b"):
            result = transcribe._openrouter_transcribe("voice.m4a", 3)
        self.assertEqual(result, ("Hello, how are you today?", "en", 3))
        self.assertEqual(post.call_count, 2)

    def test_invalid_json_shape_is_not_silence(self, post, speech, *_):
        speech.return_value = True
        post.return_value.json.return_value = {"choices": [{"message": {"content": '{"text":42}'}}]}
        with self.assertRaises(ValueError):
            transcribe._openrouter_transcribe("voice.m4a", 3)
