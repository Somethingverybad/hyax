"""One-off VK community check. No outgoing messages, media downloads or disk state."""
from stickers import NoRedirect, animation_links

import argparse
from dataclasses import dataclass, field
import getpass
import json
import os
import re
import sys
import time
from urllib.parse import parse_qsl, urlencode, urlsplit
from urllib.request import build_opener, Request


LISTEN_MINUTES = 10


class ProbeError(Exception):
    pass


def read_json(request):
    with build_opener(NoRedirect).open(request, timeout=30) as response:
        return json.load(response)


def vk_api(method, token, **params):
    data = urlencode(dict(params, access_token=token, v="5.199"))
    reply = read_json(Request("https://api.vk.com/method/" + method, data=data.encode("ascii")))
    if "error" in reply:
        code = reply["error"].get("error_code")
        raise ProbeError(f"Ошибка API ВК {code if type(code) is int else '?'}")
    return reply["response"]


def connect(group_id, token):
    config = vk_api("groups.getLongPollServer", token, group_id=group_id)
    url = urlsplit(config["server"])
    host = url.hostname or ""
    if (url.scheme != "https" or url.username or url.password or url.port not in (443, None)
            or not host.endswith((".vk.com", ".vk.ru", ".vk.net"))):
        raise ProbeError("Неизвестный адрес Long Poll. Проверка остановлена.")
    return config


# Only classify links. Never follow a redirect or print the private share code.
URL = re.compile(r"(?<![\w./@:-])(?:https?://)?(?:(?:www|m)\.)?"
                 r"(?:vk\.(?:com|ru|music|cc)|music\.vk\.(?:com|ru))/[^\s<>\"]+", re.I)
PLAYLIST = re.compile(r"/(?:music/playlist/|audio_playlist|playlist/)"
                      r"(-?[0-9]{1,19})_([0-9]{1,19})(?:_([a-zA-Z0-9_-]{1,256}))?/?", re.I)


@dataclass(frozen=True)
class PlaylistRef:
    owner_id: int
    playlist_id: int
    access_key: str = field(default="", repr=False, compare=False)


def parse_playlist(value):
    if not isinstance(value, str) or not URL.fullmatch(value):
        return None
    url = urlsplit(value if re.match(r"https?://", value, re.I) else "https://" + value)
    if url.hostname.endswith("vk.cc"):
        return None
    match = PLAYLIST.fullmatch(url.path)
    path = url.path.rstrip("/")
    if not match and (path in ("/music", "/audio", "") or re.fullmatch(r"/audios-?[0-9]+", path)):
        for key, target in parse_qsl(url.query):
            if key == "z" or (key == "act" and path == "/audio" and target.startswith("audio_playlist")):
                match = PLAYLIST.fullmatch("/" + target.lstrip("/").split("?", 1)[0])
                if match:
                    break
    if match:
        return PlaylistRef(int(match[1]), int(match[2]), match[3] or "")
    return None


def link_label(value):
    if not isinstance(value, str) or not URL.fullmatch(value):
        return "Ссылка"
    if parse_playlist(value):
        return "Ссылка на плейлист"
    if re.match(r"(?:https?://)?(?:(?:www|m)\.)?vk\.cc/", value, re.I):
        return "Короткая ссылка ВК, назначение неизвестно"
    return "Ссылка ВК, формат не распознан"


def describe(event, group_id):
    """Report only structure. Never expose peer IDs, URLs, tokens, text or file names."""
    if event.get("type") != "message_new" or event.get("group_id") != group_id:
        return []
    obj = event.get("object") or {}
    msg = obj.get("message", obj)
    sender = msg.get("from_id")
    if not isinstance(sender, int) or sender <= 0 or msg.get("peer_id") != sender or msg.get("out"):
        return []
    result = []
    for match in URL.finditer(msg.get("text") or ""):
        result.append(link_label(match[0].rstrip(".,!)]>")))
    for item in msg.get("attachments") or []:
        kind = item.get("type")
        body = item.get(kind) or {}
        if not isinstance(body, dict):
            body = {}
        if kind == "sticker":
            fields = [k for k in ("sticker_id", "product_id", "images", "images_with_background",
                                  "animation_url", "animations") if body.get(k)]
            result.append("Стикер, поля: " + (", ".join(fields) or "нет"))
            links = animation_links(body)
            if links:
                result.append("Ссылки на анимацию: " + ", ".join(links))
            result.append("Есть ID набора" if body.get("product_id") else "Нет ID набора")
        elif kind in ("audio_playlist", "playlist"):
            tracks = body.get("audios") or body.get("tracks")
            result.append("Плейлист, треков во вложении: " +
                          (str(len(tracks)) if isinstance(tracks, list) else "список не передан"))
        elif kind == "link":
            label = link_label(body.get("url"))
            if label not in result:
                result.append(label)
        elif kind == "audio":
            result.append("Аудиозапись")
        else:
            result.append("Другое вложение")
    return result or ["Личное сообщение без распознанных вложений"]


def diagnose(group_id, token, peer):
    def flag(value):
        if value in (True, 1, "1"):
            return "включено"
        if value in (False, 0, "0"):
            return "выключено"
        return "нет данных"

    try:
        settings = vk_api("groups.getLongPollSettings", token, group_id=group_id)
        events = settings.get("events") or {}
        print("Long Poll —", flag(settings.get("is_enabled")),
              "· message_new —", flag(events.get("message_new")), flush=True)
    except (ProbeError, OSError, ValueError, KeyError, AttributeError) as exc:
        print("Настройки недоступны.", exc if isinstance(exc, ProbeError) else "", flush=True)
    try:
        history = vk_api("messages.getHistory", token, group_id=group_id, peer_id=peer, count=10)
        items = history["items"]
        incoming = 0
        for msg in items:
            if msg.get("from_id") != peer or msg.get("out"):
                continue
            incoming += 1
            event = {"type": "message_new", "group_id": group_id, "object": {"message": msg}}
            info = describe(event, group_id)
            print("История ·", " · ".join(info) if info else "фильтр пропустил сообщение")
        print(f"В тестовом диалоге проверено {len(items)}, входящих {incoming}.", flush=True)
    except (ProbeError, OSError, ValueError, KeyError, AttributeError) as exc:
        print("История недоступна.", exc if isinstance(exc, ProbeError) else "", flush=True)


def listen(group_id, token):
    config = connect(group_id, token)
    print(f"Long Poll подключён. В течение {LISTEN_MINUTES} минут отправьте сообществу ссылку на плейлист и стикер.", flush=True)
    started = time.monotonic()
    deadline = started + LISTEN_MINUTES * 60
    count = reconnects = received = incoming = 0
    next_report = started + 20
    while time.monotonic() < deadline:
        query = urlencode({"act": "a_check", "key": config["key"], "ts": config["ts"],
                           "wait": min(20, max(1, int(deadline - time.monotonic())))})
        reply = read_json(Request(config["server"] + "?" + query))
        if reply.get("failed") in (2, 3) and reconnects < 2:
            config = connect(group_id, token)
            reconnects += 1
            continue
        if reply.get("failed") not in (None, 1):
            raise ProbeError("Long Poll вернул ошибку. Проверьте настройки сообщества.")
        config["ts"] = reply["ts"]
        for event in reply.get("updates", []):
            received += 1
            if event.get("type") == "message_new" and event.get("group_id") == group_id:
                incoming += 1
            details = describe(event, group_id)
            if details:
                count += 1
                print(" · ".join(details), flush=True)
        now = time.monotonic()
        if now >= next_report:
            print(f"ВК отвечает. Всего событий {received}, входящих message_new {incoming}, "
                  f"личных принято {count}. Осталось {max(0, int(deadline - now))} с.", flush=True)
            next_report = now + 20
    if count:
        print("Проверка закончена. Получено сообщений:", count)
    elif incoming:
        raise ProbeError("Входящие события есть, но фильтр личных сообщений их пропустил.")
    else:
        raise ProbeError("Личных сообщений не получено. Проверьте событие «Входящее сообщение».")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--group", type=int)
    parser.add_argument("--check-peer", type=int, help="Проверить настройки и последние 10 сообщений тестового диалога")
    args = parser.parse_args()
    if args.check_peer is not None and not 0 < args.check_peer < 2000000000:
        parser.error("Нужен ID личного профиля")
    group_id = args.group or int(os.getenv("VK_GROUP_ID") or input("Числовой ID сообщества ВК: "))
    if group_id <= 0:
        raise ProbeError("Нужен положительный ID сообщества без префикса club.")
    print(f"Проверка сообщества https://vk.ru/club{group_id}")
    token = os.getenv("VK_COMMUNITY_TOKEN", "").strip()
    if not token:
        if not sys.stdin.isatty():
            raise ProbeError("Для скрытого ввода ключа нужен терминал.")
        token = getpass.getpass("Ключ сообщества ВК (ввод скрыт): ").strip()
    if not token:
        raise ProbeError("Ключ не введён.")
    if args.check_peer:
        diagnose(group_id, token, args.check_peer)
    listen(group_id, token)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Проверка остановлена.")
    except ProbeError as exc:
        sys.exit(str(exc))
    except Exception:
        # Network exceptions can contain the long-poll session key.
        sys.exit("Проверка не удалась. Проверьте ID и подключение к ВК.")
