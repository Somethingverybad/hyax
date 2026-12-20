"""Расшифровка голосовых — faster-whisper на CPU.

Где распознаём:
  WHISPER_URL — свой распознаватель (bots/whisper-server), адреса через запятую,
                по порядку: сервис whisper рядом с API (одна копия модели на все
                воркеры) и запасной в Нидерландах (там процессор без AVX-512 VNNI —
                в 3–5 раз медленнее, поэтому только запасной). Ключ —
                WHISPER_TOKEN, сертификат для https — WHISPER_CA (свой,
                самоподписанный, как у ретранслятора перевода).
  никто не ответил — локально, в процессе API.

Локальная модель (~0,7 ГБ в памяти) живёт не больше чем в ОДНОМ процессе на
контейнер: воркеров gunicorn несколько, и раньше каждый при первом голосовом
грузил свою копию — три копии съедали 2 ГБ, и ядро убивало воркеры (09.11).
Право держать модель — блокировка файла (flock): кто взял, тот и держит до
конца жизни процесса; остальные локально не распознают (статус error, можно
попросить ещё раз). Процесс умер — блокировка снята, модель может взять другой.

Веса скачиваются один раз в /app/whisper-models (bind-mount ./backend, так что
переживают пересборку образа). Расшифровки в процессе идут по одной — семафор,
чтобы ядра не задушить остальной API. Результат пишется в Message и через
updated_at доезжает до клиентов обычным /messages/sync/.

Модель: WHISPER_MODEL в env (по умолчанию small — ~470 МБ, 5–8 с на минуту
речи на этом сервере; medium заметно точнее, но в 3–4 раза медленнее).
"""
from .bgthread import spawn
import logging
import os
import threading

logger = logging.getLogger(__name__)

_model = None
_model_lock = threading.Lock()
_run_lock = threading.Semaphore(1)

MODEL_NAME = os.getenv("WHISPER_MODEL", "small")
#: Голосовые длиннее минуты не расшифровываем: модель одна на сервер и работает
#: по очереди — 15-минутное заняло бы её на минуты и задержало расшифровку у всех.
TRANSCRIBE_MAX_SECONDS = 60
TOO_LONG_ERROR = "Сообщение слишком длинное для расшифровки"


def media_of(msg):
    """Что расшифровывать: голосовое или видео-сообщение («треугольник» — whisper
    берёт звуковую дорожку из mp4 сам). (ссылка, длительность)."""
    if msg.voice_url:
        return msg.voice_url, msg.voice_duration or 0
    if msg.video_url:
        return msg.video_url, msg.video_duration or 0
    return None, 0


def too_long(msg) -> bool:
    return media_of(msg)[1] > TRANSCRIBE_MAX_SECONDS
MODEL_DIR = os.getenv("WHISPER_MODEL_DIR", "/app/whisper-models")


class LocalBusy(RuntimeError):
    """Локальную модель уже держит другой процесс этого контейнера."""


_owner_fd = None


def _claim_local() -> bool:
    """Стать единственным процессом с локальной моделью (flock до конца жизни)."""
    global _owner_fd
    if _owner_fd is not None:
        return True
    import fcntl
    fd = os.open(os.getenv("WHISPER_LOCK", "/tmp/hyax-whisper-local.lock"), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        os.close(fd)
        return False
    _owner_fd = fd
    return True


def get_model():
    global _model
    if _model is None:
        with _model_lock:
            if _model is None:
                if not _claim_local():
                    raise LocalBusy("локальная модель уже в другом процессе")
                from faster_whisper import WhisperModel
                logger.warning("whisper: загружаю модель %s", MODEL_NAME)
                _model = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8",
                                      cpu_threads=max(1, (os.cpu_count() or 2) - 1),
                                      download_root=MODEL_DIR)
    return _model


def _audio_source(voice_url: str):
    """Локальный путь к файлу или подписанная ссылка для s3://."""
    from django.conf import settings
    if voice_url.startswith("s3://"):
        from .s3 import presigned_get
        return presigned_get(voice_url[len("s3://"):], expires=600)
    rel = voice_url.split("?")[0]
    if rel.startswith(settings.MEDIA_URL):
        rel = rel[len(settings.MEDIA_URL):]
    return os.path.join(settings.MEDIA_ROOT, rel.lstrip("/"))


def remote_on() -> bool:
    return bool(os.environ.get("WHISPER_URL"))


def _whisper_urls():
    return [u.strip() for u in os.environ.get("WHISPER_URL", "").split(",") if u.strip()]


def remote_transcribe(*, url=None, data=None, suffix=".ogg", lang="", beam=2, vad=True, wait=120, timeout=150):
    """Распознать своим сервисом (bots/whisper-server): адреса WHISPER_URL по
    порядку, не ответил или занят — следующий. Ссылку на хранилище сервис
    качает сам; локальный файл уходит телом запроса. Ответ —
    {text, language, duration, segments: [{no_speech_prob}]}."""
    import httpx
    from .translate import _ssl_for
    params = {"beam": beam, "vad": int(bool(vad)), "wait": wait, "suffix": suffix}
    if lang:
        params["lang"] = lang
    headers = {"Authorization": f"Bearer {os.environ.get('WHISPER_TOKEN', '')}"}
    verify = _ssl_for(os.environ.get("WHISPER_CA") or "")
    last = None
    for base in _whisper_urls():
        try:
            with httpx.Client(timeout=timeout, verify=verify) as c:
                if url:
                    r = c.post(base, params=params, json={"url": url}, headers=headers)
                else:
                    r = c.post(base, params=params, content=data,
                               headers={**headers, "Content-Type": "application/octet-stream"})
            r.raise_for_status()
            return r.json()
        except Exception as e:
            last = e
            logger.warning("whisper: %s не ответил (%s)", base.split("/")[2], type(e).__name__)
    raise last or RuntimeError("WHISPER_URL пуст")


def _local_transcribe(src: str, suffix: str):
    """(текст, язык, длительность) — моделью в этом процессе."""
    tmp_path = None
    try:
        if src.startswith("http"):
            import requests, tempfile
            data = requests.get(src, timeout=60).content
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                tmp.write(data)
                tmp_path = src = tmp.name
        segments, info = get_model().transcribe(src, beam_size=2, vad_filter=True,
                                                condition_on_previous_text=False)
        text = " ".join(s.text.strip() for s in segments).strip()
        return text, getattr(info, "language", "") or "", getattr(info, "duration", 0) or 0
    finally:
        if tmp_path:  # раньше скачанные голосовые копились во /tmp контейнера
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def _openrouter_on() -> bool:
    if os.environ.get("TRANSCRIBE_PROVIDER", "").strip().lower() == "local":
        return False
    from .translate import _openrouter_on as _or_on
    return _or_on()


_OPENROUTER_STT_MODELS = ("mistralai/voxtral-small-24b-2507", "google/gemini-2.5-flash")
_VOICE_STT_SYSTEM = (
    'You transcribe a voice or video message. Reply with JSON only: '
    '{"lang": "<ISO 639-1 code>", "text": "<exact words spoken>"}. '
    'Do not translate, answer, summarize, or comment. Keep punctuation natural. '
    'If there is no clear speech (noise, silence, music), reply {"lang": "", "text": ""}.'
)


def _extract_mp3(src: str) -> bytes:
    """Вырезать/пережать звук в лёгкий моно MP3 (16 кГц, 32 кбит/с) для OpenRouter."""
    import subprocess
    p = subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-i", src,
         "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", "-f", "mp3", "pipe:1"],
        capture_output=True, timeout=45,
    )
    if p.returncode != 0 or not p.stdout:
        raise RuntimeError(f"ffmpeg failed ({p.returncode}): {p.stderr.decode('utf-8', 'ignore')[:160]}")
    return p.stdout


def record_stt_usage(provider: str, duration_s: float = 0.0, cost_usd: float = 0.0):
    """Учёт запросов и стоимости расшифровки по дням в Redis (для Админ → Мониторинг)."""
    try:
        from datetime import date
        from django.core.cache import cache
        day = date.today().isoformat()
        key = f"stt:day:{day}"
        cur = cache.get(key) or {"requests": 0, "openrouter": 0, "seconds": 0.0, "cost_usd": 0.0}
        cur["requests"] = int(cur.get("requests") or 0) + 1
        if provider == "openrouter":
            cur["openrouter"] = int(cur.get("openrouter") or 0) + 1
        cur["seconds"] = float(cur.get("seconds") or 0.0) + max(0.0, float(duration_s or 0.0))
        cur["cost_usd"] = float(cur.get("cost_usd") or 0.0) + max(0.0, float(cost_usd or 0.0))
        cache.set(key, cur, 45 * 86400)
    except Exception:
        pass


def _has_speech(audio: bytes) -> bool:
    """Silero VAD до отправки модели. Не грузит веса Whisper."""
    from io import BytesIO
    from faster_whisper.audio import decode_audio
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    samples = decode_audio(BytesIO(audio), sampling_rate=16000)
    # Короткие всплески шума в длинной записи не считаем речью.
    options = VadOptions(min_speech_duration_ms=160, min_silence_duration_ms=180,
                         speech_pad_ms=0)
    return bool(get_speech_timestamps(samples, options))


def _openrouter_transcribe(src: str, duration: float = 0):
    """Распознавание речи через OpenRouter (Voxtral → Gemini 2.5 Flash)."""
    import base64
    import json
    import re
    import httpx
    from . import translate as T

    audio = _extract_mp3(src)
    if not _has_speech(audio):
        return "", "", duration
    models = [
        m.strip()
        for m in (
            os.environ.get("TRANSCRIBE_OPENROUTER_MODEL")
            or os.environ.get("LIVE_STT_OPENROUTER_MODEL")
            or ",".join(_OPENROUTER_STT_MODELS)
        ).split(",")
        if m.strip()
    ]
    base = (os.environ.get("OPENROUTER_BASE_URL") or "https://openrouter.ai/api/v1").rstrip("/")
    headers = {"HTTP-Referer": "https://wyx.su", "X-Title": "WYX"}
    if T._openrouter_key():
        headers["Authorization"] = f"Bearer {T._openrouter_key()}"
    if os.environ.get("OPENROUTER_RELAY_TOKEN"):
        headers["X-Relay-Token"] = os.environ["OPENROUTER_RELAY_TOKEN"]
    content = [{"type": "input_audio", "input_audio": {"data": base64.b64encode(audio).decode(), "format": "mp3"}}]
    last = None
    for model in models:
        try:
            r = httpx.post(
                f"{base}/chat/completions", headers=headers, timeout=45,
                verify=T._ssl_for(os.environ.get("OPENROUTER_RELAY_CA") or ""),
                json={
                    "model": model, "temperature": 0, "max_tokens": 1500,
                    "messages": [{"role": "system", "content": _VOICE_STT_SYSTEM}, {"role": "user", "content": content}],
                },
            )
            r.raise_for_status()
            body = r.json()
            out = (body["choices"][0]["message"]["content"] or "").strip()
            usage = body.get("usage") or {}
            cost = float(usage.get("cost") or 0.0)
            if cost <= 0 and duration > 0:
                # Если провайдер не вернул usage.cost — оценка ~$0.0015/мин.
                cost = (float(duration) / 60.0) * 0.0015
            record_stt_usage("openrouter", duration, cost)
        except Exception as e:
            last = e
            logger.warning("whisper/openrouter: %s не ответил (%s), пробую следующую", model, type(e).__name__)
            continue
        m = re.search(r"\{.*\}", out, re.S)
        try:
            obj = json.loads(m.group(0)) if m else None
        except ValueError:
            obj = None
        # Отказ или реплика ассистента вне формата не являются расшифровкой.
        if not isinstance(obj, dict) or not isinstance(obj.get("text"), str) or not isinstance(obj.get("lang"), str):
            last = ValueError("Invalid transcription response")
            continue
        return obj["text"].strip(), obj["lang"].strip().lower()[:2], duration
    raise last or RuntimeError("openrouter stt: нет моделей")


def transcribe_message(message_id: str):
    from .models import Message
    msg = Message.objects.filter(id=message_id).first()
    url, dur_hint = media_of(msg) if msg else (None, 0)
    if not msg or not url or too_long(msg):
        return
    suffix = os.path.splitext(url.split("?")[0])[1] or ".ogg"
    try:
        src = _audio_source(url)
        res, where = None, "openrouter"
        if _openrouter_on():
            try:
                res = _openrouter_transcribe(src, duration=dur_hint)
            except Exception as e:
                logger.warning("whisper: OpenRouter не ответил (%s: %s) — пробую резерв",
                               type(e).__name__, str(e)[:120])
        if res is None and remote_on():
            where = "сервис"
            try:
                if src.startswith("http"):
                    body = remote_transcribe(url=src, suffix=suffix)
                else:
                    with open(src, "rb") as f:
                        body = remote_transcribe(data=f.read(), suffix=suffix)
                res = ((body.get("text") or "").strip(), body.get("language") or "", body.get("duration") or dur_hint)
            except Exception as e:
                logger.warning("whisper: удалённый распознаватель не ответил (%s: %s) — пробую локально",
                               type(e).__name__, str(e)[:120])
        if res is None:
            where = "в процессе API"
            with _run_lock:
                res = _local_transcribe(src, suffix)
        text, lang, duration = res
        if where != "openrouter":
            record_stt_usage("local", duration or dur_hint, 0.0)
        msg.voice_transcript = text or "(тишина)"
        msg.transcript_status = "done"
        msg.transcript_lang = lang[:8]
        logger.info("whisper: %s — %s, %.0f с аудио (%s)", message_id, lang, duration, where)
    except LocalBusy:
        logger.warning("whisper: %s — удалённый недоступен, а локальная модель в другом процессе", message_id)
        msg.transcript_status = "error"
    except Exception:
        logger.exception("whisper: расшифровка не удалась (%s)", message_id)
        msg.transcript_status = "error"
    msg.save(update_fields=["voice_transcript", "transcript_status", "transcript_lang", "updated_at"])
    # Голосовая идея в «Долгом ящике»: текст — в список идей (chat/ideabox.py).
    try:
        from .ideabox import idea_transcribed
        idea_transcribed(msg)
    except Exception:
        logger.exception("ideabox: расшифровка %s не легла в идею", message_id)
    # Автоперевод расшифровки — уже вне блокировки whisper (сеть, не CPU).
    if msg.transcript_status == "done":
        from .translate import translate_transcript
        translate_transcript(msg.id)


def transcribe_async(message_id: str):
    spawn(transcribe_message, str(message_id))
