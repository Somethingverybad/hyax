"""Read VK attachment metadata and package local, standalone Lottie files for WYX."""
import argparse
import re
import sys
import zlib
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from chat.vk_assets import LIMIT, NoRedirect, fetch_animation, fetch_png, to_tgs
sys.path.pop(0)


def animation_links(sticker):
    """Return candidate links only. Callers must not log or blindly fetch URLs."""
    if sticker.get("is_allowed") is False:
        return {}
    result = {}
    variants = sticker.get("animations")
    for item in variants if isinstance(variants, list) else []:
        if isinstance(item, dict) and item.get("type") in ("light", "dark"):
            result[item["type"]] = item.get("url")
    result["default"] = sticker.get("animation_url")
    links = {}
    for kind, url in result.items():
        if isinstance(url, str) and url.startswith("https://"):
            try:
                parsed = urlsplit(url)
                if parsed.hostname and not parsed.username and not parsed.password:
                    links[kind] = url
            except ValueError:
                continue
    return links


def main():
    parser = argparse.ArgumentParser(description="Сохранить Lottie-анимацию как стикер WYX")
    parser.add_argument("source", help="Файл JSON/TGS или ссылка https://vk.ru/sticker/3-ID.json")
    parser.add_argument("--vk", action="store_true", help="Вместо пути передан числовой ID стикера ВК")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.suffix.lower() != ".tgs":
        parser.error("Нужен выходной файл .tgs")
    try:
        match = re.fullmatch(r"https://vk[.]ru/sticker/3-([0-9]+)[.]json", args.source)
        if args.vk or match:
            data = fetch_animation(match[1] if match else args.source)
        else:
            with Path(args.source).open("rb") as src:
                data = src.read(LIMIT + 1)
        if len(data) > LIMIT:
            raise ValueError("Слишком большой файл")
        result = to_tgs(data)
        with args.output.open("xb") as out:
            out.write(result)
    except FileExistsError:
        parser.error("Выходной файл уже существует")
    except (OSError, EOFError, ValueError, RecursionError, OverflowError, zlib.error):
        parser.error("Не удалось прочитать автономную векторную анимацию JSON/TGS")
    print("Сохранено:", args.output)


if __name__ == "__main__":
    main()
