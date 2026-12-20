"""One-off VK community check. No outgoing messages, media downloads or disk state."""
from stickers import NoRedirect, animation_links

import argparse
import getpass
import json
import os
import re
import sys
import time
from urllib.parse import urlencode, urlsplit
from urllib.request import build_opener, Request


LISTEN_MINUTES = 10


class ProbeError(Exception):
    pass


def read_json(request):
    with build_opener(NoRedirect).open(request, timeout=30) as response:
        return json.load(response)


def connect(group_id, token):
    data = urlencode({"group_id": group_id, "access_token": token, "v": "5.199"})
    reply = read_json(Request("https://api.vk.com/method/groups.getLongPollServer",
                              data=data.encode("ascii")))
    if "error" in reply:
        code = reply["error"].get("error_code")
        raise ProbeError(f"Ошибка API ВК {code}. Проверьте ID, ключ и настройки Long Poll.")
    config = reply["response"]
    url = urlsplit(config["server"])
    host = url.hostname or ""
    if (url.scheme != "https" or url.username or url.password or url.port not in (443, None)
            or not host.endswith((".vk.com", ".vk.ru", ".vk.net"))):
        raise ProbeError("Неизвестный адрес Long Poll. Проверка остановлена.")
    return config


PLAYLIST = re.compile(r"(?:https?://)?(?:m\.)?(?:vk\.(?:com|ru)|vk\.music)/"
                      r"(?:music/playlist/|audio_playlist|playlist/)-?\d+_\d+", re.I)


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
    if PLAYLIST.search(msg.get("text") or ""):
        result.append("Ссылка на плейлист")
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
            result.append("Ссылка на плейлист" if PLAYLIST.search(body.get("url") or "") else "Ссылка")
        elif kind == "audio":
            result.append("Аудиозапись")
        else:
            result.append("Другое вложение")
    return result or ["Личное сообщение без распознанных вложений"]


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
    args = parser.parse_args()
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
