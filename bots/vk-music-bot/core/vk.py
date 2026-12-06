"""VK Audio client and downloader for the standalone Hyax bot service."""
from __future__ import annotations

import re
import subprocess
import uuid
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

import aiohttp

API = "https://api.vk.com/method"
MAX_AUDIO_BYTES = 80 * 1024 * 1024
ALLOWED_AUDIO_HOST_SUFFIXES = (
    ".vkuseraudio.net",
    ".userapi.com",
    ".vk-cdn.net",
    ".vk.com",
)


class VkAudioError(RuntimeError):
    def __init__(self, message: str, *, code: int | None = None):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Track:
    owner_id: int
    id: int
    artist: str
    title: str
    duration: int = 0
    url: str = ""
    access_key: str = ""

    @classmethod
    def from_vk(cls, row: dict) -> "Track":
        return cls(
            owner_id=int(row.get("owner_id") or 0),
            id=int(row.get("id") or 0),
            artist=str(row.get("artist") or "Неизвестный исполнитель")[:200],
            title=str(row.get("title") or "Без названия")[:200],
            duration=int(row.get("duration") or 0),
            url=str(row.get("url") or ""),
            access_key=str(row.get("access_key") or ""),
        )

    @property
    def raw_id(self) -> str:
        value = f"{self.owner_id}_{self.id}"
        return f"{value}_{self.access_key}" if self.access_key else value


class VkAudioClient:
    def __init__(self, session: aiohttp.ClientSession, token: str, version: str = "5.131"):
        self.session = session
        self.token = token.strip()
        self.version = version.strip()

    async def _call(self, method: str, **params):
        if not self.token:
            raise VkAudioError("Не задан VK_AUDIO_TOKEN")
        body = {"access_token": self.token, "v": self.version, **params}
        try:
            async with self.session.post(
                f"{API}/{method}",
                data=body,
                timeout=aiohttp.ClientTimeout(total=20),
            ) as response:
                response.raise_for_status()
                payload = await response.json(content_type=None)
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            raise VkAudioError(f"VK не ответил корректно: {exc}") from exc

        error = payload.get("error") if isinstance(payload, dict) else None
        if error:
            code = int(error.get("error_code") or 0)
            message = str(error.get("error_msg") or "Неизвестная ошибка VK")
            raise VkAudioError(message, code=code)
        if not isinstance(payload, dict) or "response" not in payload:
            raise VkAudioError("VK вернул ответ без поля response")
        return payload["response"]

    async def search(self, query: str, count: int = 8) -> list[Track]:
        response = await self._call(
            "audio.search",
            q=query,
            count=max(1, min(count, 8)),
            auto_complete=1,
            sort=2,
        )
        rows = response.get("items", []) if isinstance(response, dict) else []
        return [Track.from_vk(row) for row in rows if row.get("owner_id") and row.get("id")]

    async def resolve(self, track: Track) -> Track:
        response = await self._call("audio.getById", audios=track.raw_id)
        if not isinstance(response, list) or not response:
            raise VkAudioError("VK не вернул выбранную аудиозапись")
        resolved = Track.from_vk(response[0])
        if not resolved.url:
            raise VkAudioError("VK не выдал ссылку на аудиозапись")
        return resolved


def is_vk_audio_url(value: str) -> bool:
    parsed = urlparse(value)
    host = (parsed.hostname or "").lower()
    return parsed.scheme == "https" and any(
        host == suffix[1:] or host.endswith(suffix)
        for suffix in ALLOWED_AUDIO_HOST_SUFFIXES
    )


def safe_file_part(value: str) -> str:
    value = re.sub(r"[\\/:*?\"<>|\x00-\x1f]+", " ", value)
    value = re.sub(r"\s+", " ", value).strip(" .")
    return (value or "track")[:100]


def friendly_error(exc: VkAudioError) -> str:
    if exc.code == 28:
        return (
            "VK отклонил токен приложения (ошибка 28). Обычный service token "
            "не даёт доступа к закрытым методам audio.*."
        )
    if exc.code in (5, 27):
        return "VK отклонил авторизацию. Проверьте VK_AUDIO_TOKEN."
    if exc.code in (3, 15, 20, 23):
        return "VK не разрешил этому приложению доступ к Audio API."
    return f"Ошибка VK{f' {exc.code}' if exc.code else ''}: {exc}"


def download(track: Track, out_dir: str) -> tuple[str, str, int]:
    """Download either a direct/HLS VK URL and always produce a real MP3."""
    if not is_vk_audio_url(track.url):
        raise VkAudioError("VK вернул ссылку на неподдерживаемом домене")
    target = Path(out_dir) / f"{track.owner_id}_{track.id}_{uuid.uuid4().hex[:8]}.mp3"
    try:
        subprocess.run(
            [
                "ffmpeg", "-nostdin", "-y", "-loglevel", "error",
                "-protocol_whitelist", "http,https,tcp,tls,crypto",
                "-headers", "Referer: https://vk.com/\r\nUser-Agent: Mozilla/5.0\r\n",
                "-i", track.url,
                "-vn", "-c:a", "libmp3lame", "-b:a", "192k", str(target),
            ],
            check=True,
            timeout=180,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
    except FileNotFoundError as exc:
        raise VkAudioError("В контейнере не установлен ffmpeg") from exc
    except subprocess.TimeoutExpired as exc:
        raise VkAudioError("VK слишком долго отдавал аудиопоток") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or b"").decode("utf-8", "ignore")[-300:]
        raise VkAudioError(f"ffmpeg не смог получить поток VK: {detail or 'неизвестная ошибка'}") from exc

    size = target.stat().st_size if target.exists() else 0
    if not size:
        raise VkAudioError("После обработки получился пустой аудиофайл")
    if size > MAX_AUDIO_BYTES:
        target.unlink(missing_ok=True)
        raise VkAudioError("Аудиофайл больше тестового лимита 80 МБ")
    name = f"{safe_file_part(track.artist)} — {safe_file_part(track.title)}.mp3"
    return str(target), name, size
