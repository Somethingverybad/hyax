"""Standalone VK music bot for Hyax: WebSocket in, REST/file upload out."""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import logging
import mimetypes
import os
import shutil
import tempfile
from collections import OrderedDict

import aiohttp

from core.vk import Track, VkAudioClient, VkAudioError, download, friendly_error

log = logging.getLogger("vk-music-bot")

HYAX_API = os.getenv("HYAX_API", "http://api:8000/api").rstrip("/")
HYAX_WS = os.getenv("HYAX_WS", "ws://api:8000/ws").rstrip("/")
HYAX_TOKEN = os.getenv("HYAX_BOT_TOKEN", "").strip()
VK_TOKEN = os.getenv("VK_AUDIO_TOKEN", "").strip()
VK_VERSION = os.getenv("VK_AUDIO_API_VERSION", "5.131").strip()
PARALLEL = max(1, int(os.getenv("VK_MUSIC_PARALLEL", "2")))
LIMIT = asyncio.Semaphore(PARALLEL)
MAX_TRACKS = 500
TRACKS: "OrderedDict[tuple[str, str], Track]" = OrderedDict()
BUSY: set[tuple[str, str]] = set()

HELP = (
    "Напишите исполнителя и название — я поищу запись в VK.\n"
    "Выберите найденный трек кнопкой, и он появится в чате как MP3.\n\n"
    "Импортируйте только собственные записи или материалы, на которые у вас есть разрешение."
)


def headers() -> dict[str, str]:
    return {"Authorization": f"Bot {HYAX_TOKEN}"}


def duration(seconds: int) -> str:
    minutes, rest = divmod(int(seconds or 0), 60)
    return f"{minutes}:{rest:02d}" if seconds else ""


def remember(chat_id: str, track: Track) -> str:
    source = f"{chat_id}|{track.raw_id}|{len(TRACKS)}"
    key = hashlib.sha1(source.encode()).hexdigest()[:12]
    TRACKS[(chat_id, key)] = track
    TRACKS.move_to_end((chat_id, key))
    while len(TRACKS) > MAX_TRACKS:
        TRACKS.popitem(last=False)
    return key


def result_buttons(chat_id: str, tracks: list[Track]) -> list[list[dict]]:
    rows = []
    for index, track in enumerate(tracks[:8], 1):
        suffix = f" · {duration(track.duration)}" if track.duration else ""
        label = f"{index}. {track.artist} — {track.title}{suffix}"
        rows.append([{"text": label[:64], "data": f"vk|{remember(chat_id, track)}"}])
    return rows


class Hyax:
    def __init__(self, session: aiohttp.ClientSession):
        self.session = session
        self.me: dict = {}

    async def whoami(self) -> dict:
        async with self.session.get(f"{HYAX_API}/profiles/current/", headers=headers()) as response:
            response.raise_for_status()
            self.me = await response.json()
            return self.me

    async def send_text(self, chat_id: str, text: str, buttons: list | None = None) -> None:
        payload = {"chat": chat_id, "content": text}
        if buttons:
            payload["buttons"] = buttons
        async with self.session.post(
            f"{HYAX_API}/messages/", headers=headers(), json=payload
        ) as response:
            response.raise_for_status()
            await response.read()

    async def upload(self, path: str, name: str) -> dict:
        data = aiohttp.FormData()
        content_type = mimetypes.guess_type(name)[0] or "audio/mpeg"
        with open(path, "rb") as file:
            data.add_field("file", file, filename=name, content_type=content_type)
            async with self.session.post(
                f"{HYAX_API}/upload/", headers=headers(), data=data
            ) as response:
                response.raise_for_status()
                return await response.json()

    async def send_audio(self, chat_id: str, path: str, name: str, size: int) -> None:
        uploaded = await self.upload(path, name)
        payload = {
            "chat": chat_id,
            "content": "",
            "file_url": uploaded.get("file_url"),
            "file_name": name,
            "file_size": size,
        }
        async with self.session.post(
            f"{HYAX_API}/messages/", headers=headers(), json=payload
        ) as response:
            response.raise_for_status()
            await response.read()


async def search_and_show(hyax: Hyax, vk: VkAudioClient, chat_id: str, query: str) -> None:
    await hyax.send_text(chat_id, f"Ищу в VK: «{query}»…")
    tracks = await vk.search(query, count=8)
    if not tracks:
        await hyax.send_text(chat_id, "Ничего не найдено. Попробуйте другой запрос.")
        return
    await hyax.send_text(
        chat_id,
        f"Нашёл по запросу «{query}». Выберите трек:",
        buttons=result_buttons(chat_id, tracks),
    )


async def select_and_send(hyax: Hyax, vk: VkAudioClient, chat_id: str, key: str) -> None:
    state_key = (chat_id, key)
    track = TRACKS.get(state_key)
    if not track:
        await hyax.send_text(chat_id, "Этот результат устарел — выполните поиск ещё раз.")
        return
    if state_key in BUSY:
        return
    BUSY.add(state_key)
    await hyax.send_text(chat_id, f"Получаю: {track.artist} — {track.title}…")
    out_dir = tempfile.mkdtemp(prefix="vk-music-bot-")
    try:
        async with LIMIT:
            resolved = await vk.resolve(track)
            path, name, size = await asyncio.to_thread(download, resolved, out_dir)
            await hyax.send_audio(chat_id, path, name, size)
        TRACKS.pop(state_key, None)
    finally:
        BUSY.discard(state_key)
        shutil.rmtree(out_dir, ignore_errors=True)


async def handle_text(hyax: Hyax, vk: VkAudioClient, chat_id: str, text: str) -> None:
    body = (text or "").strip()
    if body.lower() in ("/start", "/help", "help", "помощь"):
        await hyax.send_text(chat_id, HELP)
        return
    query = body.lstrip("/").strip()
    if len(query) < 2:
        await hyax.send_text(chat_id, "Напишите исполнителя и название трека.")
        return
    try:
        await search_and_show(hyax, vk, chat_id, query[:200])
    except VkAudioError as exc:
        log.warning("VK search failed: %s (code=%s)", exc, exc.code)
        await hyax.send_text(chat_id, friendly_error(exc))
    except Exception as exc:
        log.exception("search failed")
        await hyax.send_text(chat_id, f"Поиск не удался: {str(exc)[:160]}")


async def handle_button(hyax: Hyax, vk: VkAudioClient, chat_id: str, data: str) -> None:
    parts = data.split("|")
    if len(parts) != 2 or parts[0] != "vk":
        return
    try:
        await select_and_send(hyax, vk, chat_id, parts[1])
    except VkAudioError as exc:
        log.warning("VK download failed: %s (code=%s)", exc, exc.code)
        await hyax.send_text(chat_id, friendly_error(exc))
    except Exception as exc:
        log.exception("download failed")
        await hyax.send_text(chat_id, f"Не получилось загрузить трек: {str(exc)[:160]}")


async def listen(hyax: Hyax, vk: VkAudioClient) -> None:
    me_id = hyax.me["id"]
    url = f"{HYAX_WS}/user/{me_id}/?token={HYAX_TOKEN}"
    async with hyax.session.ws_connect(url, heartbeat=30) as websocket:
        log.info("на связи как %s", hyax.me.get("username"))
        async for message in websocket:
            if message.type is not aiohttp.WSMsgType.TEXT:
                continue
            try:
                event = json.loads(message.data).get("data") or {}
            except (ValueError, AttributeError):
                continue
            chat_id = event.get("chat_id")
            if event.get("type") == "button" and chat_id:
                asyncio.create_task(handle_button(hyax, vk, str(chat_id), event.get("data") or ""))
                continue
            if event.get("type") != "new_message":
                continue
            incoming = event.get("message") or {}
            sender_id = (incoming.get("sender") or {}).get("id")
            chat_id = chat_id or incoming.get("chat")
            if sender_id and sender_id != me_id and chat_id:
                asyncio.create_task(
                    handle_text(hyax, vk, str(chat_id), incoming.get("content") or "")
                )


async def probe(query: str) -> None:
    if not VK_TOKEN:
        raise SystemExit("Нет VK_AUDIO_TOKEN")
    async with aiohttp.ClientSession() as session:
        try:
            tracks = await VkAudioClient(session, VK_TOKEN, VK_VERSION).search(query, count=3)
        except VkAudioError as exc:
            raise SystemExit(friendly_error(exc)) from exc
        print(f"audio.search доступен; найдено: {len(tracks)}")
        for index, track in enumerate(tracks, 1):
            print(f"{index}. {track.artist} — {track.title} [{track.raw_id}]")


async def run() -> None:
    if not HYAX_TOKEN:
        raise SystemExit("Нет HYAX_BOT_TOKEN — создайте бота в Hyax и задайте токен")
    if not VK_TOKEN:
        raise SystemExit("Нет VK_AUDIO_TOKEN")
    async with aiohttp.ClientSession() as session:
        hyax = Hyax(session)
        vk = VkAudioClient(session, VK_TOKEN, VK_VERSION)
        while True:
            try:
                await hyax.whoami()
                await listen(hyax, vk)
                log.warning("WebSocket закрыт, переподключаюсь")
            except Exception:
                log.exception("сбой связи, повтор через 5 секунд")
            await asyncio.sleep(5)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(description="VK music bot for Hyax")
    parser.add_argument("--probe", metavar="QUERY", help="проверить VK audio.search и выйти")
    args = parser.parse_args()
    asyncio.run(probe(args.probe) if args.probe else run())


if __name__ == "__main__":
    main()
