"""Read VK attachment metadata and package local, standalone Lottie files for WYX."""
import argparse
import gzip
import io
import json
import math
import re
import zlib
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

LIMIT = 4 * 1024 * 1024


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


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch_animation(sticker_id):
    """Fetch one public VK animation by numeric ID. Never follow user-supplied links."""
    if not re.fullmatch(r"[1-9][0-9]{0,11}", str(sticker_id)):
        raise ValueError("Неверный ID стикера")
    request = Request(f"https://vk.ru/sticker/3-{sticker_id}.json",
                      headers={"Accept": "application/json", "Accept-Encoding": "gzip"})
    with build_opener(NoRedirect).open(request, timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() not in ("application/json", "text/plain"):
            raise ValueError("Нет JSON-анимации")
        data = response.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("Слишком большой файл")
    return data


# Only literal links to a sibling's path, with identical timing. Never evaluate JS.
PATH_LINK = re.compile(
    r"var \$bm_rt;\s*\$bm_rt = thisComp\.layer\('([^']+)'\)"
    r"\.content\('([^']+)'\)\.content\('([^']+)'\)\.path;"
)


def inline_path_links(layers):
    if not isinstance(layers, list):
        return

    def unique(nodes, name):
        if not isinstance(nodes, list):
            return {}
        matches = [n for n in nodes if isinstance(n, dict) and n.get("nm") == name]
        return matches[0] if len(matches) == 1 else {}

    for layer in layers:
        if not isinstance(layer, dict):
            continue
        for group in layer.get("shapes") or []:
            if not isinstance(group, dict) or group.get("ty") != "gr":
                continue
            for shape in group.get("it") or []:
                if not isinstance(shape, dict) or shape.get("ty") != "sh":
                    continue
                dest = shape.get("ks")
                if not isinstance(dest, dict) or not isinstance(dest.get("x"), str):
                    continue
                link = PATH_LINK.fullmatch(dest["x"])
                if not link:
                    continue
                other = unique(layers, link[1])
                if any(other.get(k) != layer.get(k) for k in ("st", "sr")):
                    continue
                parent = unique(other.get("shapes") or [], link[2])
                source = unique(parent.get("it") or [], link[3])
                path = source.get("ks")
                if (parent.get("ty") == "gr" and source.get("ty") == "sh"
                        and isinstance(path, dict) and "x" not in path
                        and path.get("a") in (0, 1) and "k" in path):
                    dest.update(a=path["a"], k=path["k"])
                    del dest["x"]
                    return True


def to_tgs(data):
    if data.startswith(b"\x1f\x8b"):
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
            data = stream.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("Слишком большой файл")
    doc = json.loads(data.decode("utf-8-sig"))
    if not isinstance(doc, dict) or not isinstance(doc.get("layers"), list) or not doc["layers"]:
        raise ValueError("Нет слоёв Lottie")
    for key in ("w", "h", "ip", "op", "fr"):
        value = doc.get(key)
        if type(value) not in (int, float) or not math.isfinite(value):
            raise ValueError("Некорректное поле " + key)
    if not (0 < doc["w"] <= 4096 and 0 < doc["h"] <= 4096 and
            0 < doc["fr"] <= 120 and 0 < doc["op"] - doc["ip"] <= doc["fr"] * 30):
        raise ValueError("Необычные размеры или длительность")
    for asset in doc.get("assets") or []:
        # Bound expansion to a single copied path per document.
        if isinstance(asset, dict) and inline_path_links(asset.get("layers")):
            break
    # Only standalone vectors. Do not fetch dependent resources or run scripts.
    stack = [doc]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            if isinstance(node.get("x"), str) or isinstance(node.get("p"), str) or node.get("fPath"):
                raise ValueError("Есть скрипты или зависимые ресурсы")
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)
    return gzip.compress(json.dumps(doc, ensure_ascii=False, allow_nan=False,
                                    separators=(",", ":")).encode("utf-8"), mtime=0)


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
