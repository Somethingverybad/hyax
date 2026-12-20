"""Export a single VK pack grid copied from Elements, never the surrounding page."""
import argparse
import json
import re
import struct
import time
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import build_opener, Request

from stickers import LIMIT, NoRedirect, fetch_animation, to_tgs

MAX_STICKERS = 250
ID = r"[1-9][0-9]{0,11}"
TILE = re.compile(rf"sticker-(animated-)?({ID})")
IMAGE = re.compile(rf"https://vk[.](?:ru|com)/sticker/1-({ID})-[0-9]+b?(?:[?][^#]*)?")


class Grid(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tiles = {}
        self.images = {}

    def handle_starttag(self, tag, attrs):
        if tag in ("html", "body"):
            raise ValueError("Скопируйте только сетку одного набора, без страницы")
        attrs = dict(attrs)
        tile = TILE.fullmatch(attrs.get("data-testid") or "")
        if tile:
            self.tiles[tile[2]] = bool(tile[1]) or self.tiles.get(tile[2], False)
        if tag == "img":
            image = IMAGE.fullmatch(attrs.get("src") or "")
            if image:
                self.images[image[1]] = False


def parse_grid(html):
    parser = Grid()
    parser.feed(html)
    parser.close()
    # Do not mistake the thumbnail of an animated sticker for a static sticker.
    if parser.tiles and parser.images.keys() - parser.tiles.keys():
        raise ValueError("Часть картинок без ID плитки. Проверьте границы сетки")
    items = parser.tiles or parser.images
    if not 1 <= len(items) <= MAX_STICKERS:
        raise ValueError("Ожидалась сетка из 1–250 стикеров")
    return items


def fetch_png(sticker_id, outline=True):
    if not re.fullmatch(ID, str(sticker_id)):
        raise ValueError("Неверный ID стикера")
    url = f"https://vk.ru/sticker/1-{sticker_id}-512{'b' if outline else ''}"
    with build_opener(NoRedirect).open(Request(url, headers={"Accept": "image/png"}), timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != "image/png":
            raise ValueError("Нет PNG")
        data = response.read(LIMIT + 1)
    if (len(data) > LIMIT or not data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + struct.pack(">II", 512, 512))
            or not data.endswith(b"\x00\x00\x00\x00IEND\xaeB\x60\x82")):
        raise ValueError("Ожидался PNG 512×512")
    return data


def export_pack(items, output, outline=True):
    manifest = []
    total = 0
    with output.open("xb") as dest:
        try:
            with zipfile.ZipFile(dest, "w") as archive:
                for index, (sid, animated) in enumerate(items.items(), 1):
                    if index > 1:
                        time.sleep(0.35)
                    file = f"{index:03d}-{sid}.{'tgs' if animated else 'png'}"
                    data = to_tgs(fetch_animation(sid)) if animated else fetch_png(sid, outline)
                    total += len(data)
                    if total > 64 * 1024 * 1024:
                        raise ValueError("Слишком большой набор")
                    archive.writestr(file, data)
                    manifest.append({"id": sid, "file": file})
                archive.writestr("stickers.json", json.dumps(manifest, indent=2))
        except BaseException:
            output.unlink(missing_ok=True)
            raise


def main():
    parser = argparse.ArgumentParser(description="Собрать локальный ZIP из сетки стикеров ВК")
    parser.add_argument("grid", type=Path, help="Файл с outerHTML одной сетки")
    parser.add_argument("--output", type=Path, help="Без этого параметра выполняется только проверка списка")
    parser.add_argument("--no-outline", action="store_true", help="Для PNG брать вариант 512 вместо 512b")
    args = parser.parse_args()
    try:
        if args.grid.stat().st_size > 8 * 1024 * 1024:
            raise ValueError("Слишком большой HTML")
        items = parse_grid(args.grid.read_text(encoding="utf-8"))
        print(f"Уникальных стикеров в разметке: {len(items)}, помечено анимированными: {sum(items.values())}")
        if args.output:
            export_pack(items, args.output, not args.no_outline)
            print("Сохранено:", args.output)
    except FileExistsError:
        parser.error("Файл уже существует")
    except (ValueError, OSError, EOFError) as exc:
        parser.error(str(exc) if type(exc) is ValueError else "Проверьте файл и доступность стикеров")


if __name__ == "__main__":
    main()
