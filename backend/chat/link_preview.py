"""Предпросмотр внешних ссылок и товаров из магазинов (OpenGraph + JSON-LD).

Эндпоинт ``GET /api/link-preview/?url=https://...`` загружает публичную
страницу, достаёт ``og:*`` / ``twitter:*`` / ``schema.org/Product`` (название,
описание, картинку, цену и название магазина) и кэширует результат в Django cache.

Осторожность:
- Никаких обходов антибота или капч: если магазин закрылся JS-челленджем или
  вернул страницу проверки (Ozon, Wildberries, SnowQueen с серверного IP),
  возвращаем аккуратные метаданные распознанного магазина (``site_name``,
  ``accent``, ``is_shop=True``, ``blocked=True``), не показывая пользователю
  мусорный заголовок вроде «Antibot Captcha».
- Защита от SSRF: проверяем ``_public_host`` перед стартовым запросом и перед
  каждым редиректом (``allow_redirects=False``), ограничиваем объём ответа.
"""
from __future__ import annotations

import hashlib
import html
import json
import logging
import re
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

import requests
from django.core.cache import cache
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .linkimage import _proxies, _public_host

logger = logging.getLogger(__name__)

MAX_URL_LEN = 2048
MAX_HTML_BYTES = 384 * 1024
MAX_REDIRECTS = 5
FETCH_TIMEOUT = (4, 6)
CACHE_TTL_HIT = 86400
CACHE_TTL_MISS = 900
RATE_LIMIT_PER_MIN = 60

# Известные магазины (is_shop=True) и крупные площадки (is_shop=False).
# Должен быть синхронизирован с sux-chat-app/src/lib/storeMeta.ts.
STORES: tuple[tuple[str, str, str, bool], ...] = (
    # Маркетплейсы и магазины
    ("ozon.ru", "Ozon", "#005BFF", True),
    ("ozon.by", "Ozon", "#005BFF", True),
    ("ozon.kz", "Ozon", "#005BFF", True),
    ("wildberries.ru", "Wildberries", "#CB11AB", True),
    ("wildberries.by", "Wildberries", "#CB11AB", True),
    ("wildberries.kz", "Wildberries", "#CB11AB", True),
    ("wb.ru", "Wildberries", "#CB11AB", True),
    ("snowqueen.ru", "Снежная Королева", "#38BDF8", True),
    ("market.yandex.ru", "Яндекс Маркет", "#FFCC00", True),
    ("lamoda.ru", "Lamoda", "#94A3B8", True),
    ("lamoda.by", "Lamoda", "#94A3B8", True),
    ("lamoda.kz", "Lamoda", "#94A3B8", True),
    ("avito.ru", "Авито", "#00AAFF", True),
    ("megamarket.ru", "Мегамаркет", "#8B5CF6", True),
    ("sbermegamarket.ru", "Мегамаркет", "#8B5CF6", True),
    ("goldapple.ru", "Золотое Яблоко", "#84CC16", True),
    ("letu.ru", "Лэтуаль", "#3B82F6", True),
    ("dns-shop.ru", "DNS", "#F97316", True),
    ("mvideo.ru", "М.Видео", "#E11D48", True),
    ("eldorado.ru", "Эльдорадо", "#16A34A", True),
    ("citilink.ru", "Ситилинк", "#F59E0B", True),
    ("detmir.ru", "Детский мир", "#0EA5E9", True),
    ("sportmaster.ru", "Спортмастер", "#2563EB", True),
    ("aliexpress.ru", "AliExpress", "#FF4747", True),
    ("aliexpress.com", "AliExpress", "#FF4747", True),
    ("magnitmarket.ru", "Магнит Маркет", "#E60023", True),
    ("kazanexpress.ru", "Магнит Маркет", "#E60023", True),
    ("vkusvill.ru", "ВкусВилл", "#10B981", True),
    ("befree.ru", "Befree", "#EC4899", True),
    ("zarina.ru", "Zarina", "#D946EF", True),
    ("lime-shop.com", "LIMÉ", "#A3A3A3", True),
    ("12storeez.com", "12 STOREEZ", "#C4B5A5", True),
    ("rendez-vous.ru", "Rendez-Vous", "#E11D48", True),
    ("ekonika.ru", "Ekonika", "#D4AF37", True),
    ("gloria-jeans.ru", "Gloria Jeans", "#3B82F6", True),
    ("ostin.com", "O'STIN", "#2563EB", True),
    ("sela.ru", "SELA", "#22C55E", True),
    ("love-republic.ru", "Love Republic", "#F43F5E", True),
    ("tsum.ru", "ЦУМ", "#E5E5E5", True),
    ("stockmann.ru", "Стокманн", "#64748B", True),
    ("rivegauche.ru", "Рив Гош", "#EC4899", True),
    ("chitai-gorod.ru", "Читай-город", "#0EA5E9", True),
    ("labirint.ru", "Лабиринт", "#F97316", True),
    ("litres.ru", "Литрес", "#FF6B00", True),
    ("hoff.ru", "Hoff", "#E11D48", True),
    ("lemanapro.ru", "Лемана ПРО", "#FACC15", True),
    ("leroymerlin.ru", "Лемана ПРО", "#FACC15", True),
    ("vseinstrumenti.ru", "ВсеИнструменты", "#EF4444", True),
    ("petrovich.ru", "Петрович", "#F59E0B", True),
    ("re-store.ru", "restore:", "#EC4899", True),
    ("restore.ru", "restore:", "#EC4899", True),
    ("biggeek.ru", "Big Geek", "#84CC16", True),
    ("cdek.shopping", "CDEK.Shopping", "#22C55E", True),
    ("amazon.com", "Amazon", "#FF9900", True),
    ("ebay.com", "eBay", "#3B82F6", True),
    ("store.steampowered.com", "Steam", "#38BDF8", True),
    # Площадки и сервисы
    ("youtube.com", "YouTube", "#FF0000", False),
    ("youtu.be", "YouTube", "#FF0000", False),
    ("kinopoisk.ru", "Кинопоиск", "#FF5500", False),
    ("github.com", "GitHub", "#94A3B8", False),
    ("habr.com", "Хабр", "#60A5FA", False),
    ("t.me", "Telegram", "#2AABEE", False),
    ("vk.com", "ВКонтакте", "#0077FF", False),
    ("music.yandex.ru", "Яндекс Музыка", "#FFCC00", False),
    ("open.spotify.com", "Spotify", "#1DB954", False),
    ("2gis.ru", "2ГИС", "#22C55E", False),
    ("maps.yandex.ru", "Яндекс Карты", "#EF4444", False),
)

_BLOCK_TITLE_MARKERS = (
    "antibot",
    "just a moment",
    "attention required",
    "доступ ограничен",
    "запрос отклон",
    "на маркете проблемы",
    "похоже, нет соединения",
    "проверка браузера",
    "ddos-guard",
    "qrator",
    "smartcaptcha",
    "access denied",
    "robot check",
    "verify you are human",
    "pardon our interruption",
)

_BLOCK_HTML_MARKERS = (
    "captcha-wrapper",
    "antibot captcha",
    "ddos-guard",
    "qrator",
    "cf-browser-verification",
    "без javascript не поедет",
    "smartcaptcha",
    "g-recaptcha",
    "hcaptcha",
    "доступ ограничен: проблема с ip",
)

_CURRENCY_SYMBOLS = {
    "RUB": "₽",
    "RUR": "₽",
    "USD": "$",
    "EUR": "€",
    "GBP": "£",
    "KZT": "₸",
    "BYN": "BYN",
    "CNY": "¥",
}


def _clean_host(host: str) -> str:
    h = (host or "").lower().strip(".")
    if h.startswith("www."):
        h = h[4:]
    return h


def _match_store(url: str) -> tuple[str, str, str, bool]:
    """Вернуть (domain, site_name, accent, is_shop) для URL."""
    raw_host = (urlparse(url).hostname or "").lower().strip(".")
    clean = _clean_host(raw_host)
    for dom, name, accent, is_shop in STORES:
        if clean == dom or raw_host == dom or raw_host.endswith("." + dom):
            return clean or dom, name, accent, is_shop
    return clean, "", "", False


class _MetaParser(HTMLParser):
    """Аккуратно собирает <meta>, <title> и JSON-LD из HTML без внешних зависимостей."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title_parts: list[str] = []
        self.json_lds: list[str] = []
        self._in_title = False
        self._in_jsonld = False
        self._jsonld_buf: list[str] = []

    def handle_starttag(self, tag: str, attrs):
        t = tag.lower()
        attr_map = {k.lower(): (v or "").strip() for k, v in attrs if k}
        if t == "meta":
            key = (attr_map.get("property") or attr_map.get("name") or "").lower()
            val = attr_map.get("content") or ""
            if key and val and key not in self.meta:
                self.meta[key] = val
        elif t == "title":
            self._in_title = True
        elif t == "script":
            stype = (attr_map.get("type") or "").lower()
            if "ld+json" in stype:
                self._in_jsonld = True
                self._jsonld_buf = []

    def handle_endtag(self, tag: str):
        t = tag.lower()
        if t == "title":
            self._in_title = False
        elif t == "script" and self._in_jsonld:
            self._in_jsonld = False
            raw = "".join(self._jsonld_buf).strip()
            if raw:
                self.json_lds.append(raw)
            self._jsonld_buf = []

    def handle_data(self, data: str):
        if self._in_title:
            self.title_parts.append(data)
        elif self._in_jsonld:
            self._jsonld_buf.append(data)


def _find_product_jsonld(node) -> dict | None:
    if isinstance(node, list):
        for item in node:
            found = _find_product_jsonld(item)
            if found:
                return found
        return None
    if not isinstance(node, dict):
        return None
    t = node.get("@type")
    types = t if isinstance(t, list) else [t]
    if any(isinstance(x, str) and "product" in x.lower() for x in types):
        return node
    graph = node.get("@graph")
    if graph:
        return _find_product_jsonld(graph)
    return None


def _extract_image_from_jsonld(val) -> str:
    if isinstance(val, str):
        return val.strip()
    if isinstance(val, list):
        for x in val:
            res = _extract_image_from_jsonld(x)
            if res:
                return res
    if isinstance(val, dict):
        for k in ("url", "contentUrl"):
            v = val.get(k)
            if isinstance(v, str) and v.strip():
                return v.strip()
    return ""


def _format_price(amount_raw: str | int | float | None, currency_raw: str | None) -> str:
    if amount_raw is None:
        return ""
    s = str(amount_raw).strip().replace("\xa0", " ").replace(" ", "")
    s = s.replace(",", ".")
    if not s:
        return ""
    try:
        num = float(s)
    except ValueError:
        return ""
    if num <= 0:
        return ""
    if abs(num - round(num)) < 0.005:
        formatted = f"{int(round(num)):,}".replace(",", " ")
    else:
        formatted = f"{num:,.2f}".replace(",", " ").rstrip("0").rstrip(".")
    cur = (currency_raw or "RUB").strip().upper()
    sym = _CURRENCY_SYMBOLS.get(cur, cur)
    if sym == "$":
        return f"${formatted}"
    return f"{formatted} {sym}" if sym else formatted


def _clean_text(val: str, max_len: int) -> str:
    if not val:
        return ""
    txt = html.unescape(val)
    txt = re.sub(r"\s+", " ", txt).strip()
    if len(txt) > max_len:
        txt = txt[: max_len - 1].rstrip() + "…"
    return txt


def _is_blocked_page(status_code: int, html_head: str, title: str) -> bool:
    if status_code >= 400:
        return True
    tl = (title or "").lower()
    if tl in ("...", "403", "404", "429") or any(m in tl for m in _BLOCK_TITLE_MARKERS):
        return True
    hl = (html_head or "")[:16000].lower()
    if any(m in hl for m in _BLOCK_HTML_MARKERS):
        return True
    return False


def _decode_html(raw: bytes, content_type: str) -> str:
    charset = ""
    m = re.search(r"charset=([^\s;\"']+)", content_type or "", re.I)
    if m:
        charset = m.group(1).strip()
    if not charset:
        hm = re.search(rb"<meta[^>]+charset=[\"']?([a-zA-Z0-9_-]+)", raw[:4096], re.I)
        if hm:
            charset = hm.group(1).decode("ascii", errors="ignore")
    for enc in ([charset] if charset else []) + ["utf-8", "cp1251"]:
        try:
            return raw.decode(enc)
        except (LookupError, UnicodeDecodeError):
            continue
    return raw.decode("utf-8", errors="replace")


def parse_html_metadata(raw_html: str, final_url: str, status_code: int = 200) -> dict:
    """Разобрать HTML и вернуть нормализованные поля карточки (удобно и для тестов)."""
    domain, matched_name, accent, is_shop = _match_store(final_url)
    parser = _MetaParser()
    try:
        parser.feed(raw_html)
        parser.close()
    except Exception:
        pass

    meta = parser.meta
    html_title = _clean_text("".join(parser.title_parts), 200)
    raw_og_title = _clean_text(
        meta.get("og:title") or meta.get("twitter:title") or html_title, 200
    )

    if _is_blocked_page(status_code, raw_html, raw_og_title or html_title):
        return {
            "final_url": final_url,
            "domain": domain,
            "site_name": matched_name or domain,
            "accent": accent,
            "is_shop": is_shop,
            "title": "",
            "description": "",
            "image": None,
            "price": "",
            "blocked": True,
            "has_preview": False,
        }

    product: dict | None = None
    for raw_ld in parser.json_lds:
        try:
            data = json.loads(raw_ld)
            product = _find_product_jsonld(data)
            if product:
                break
        except Exception:
            continue

    prod_name = _clean_text(str(product.get("name") or ""), 200) if product else ""
    prod_desc = _clean_text(str(product.get("description") or ""), 280) if product else ""
    prod_img = _extract_image_from_jsonld(product.get("image")) if product else ""
    prod_price = ""
    if product:
        offers = product.get("offers")
        if isinstance(offers, list) and offers:
            offers = offers[0]
        if isinstance(offers, dict):
            prod_price = _format_price(
                offers.get("price") or offers.get("lowPrice"),
                offers.get("priceCurrency"),
            )

    if not prod_price:
        prod_price = _format_price(
            meta.get("product:price:amount") or meta.get("og:price:amount"),
            meta.get("product:price:currency") or meta.get("og:price:currency"),
        )

    title = _clean_text(
        meta.get("og:title") or prod_name or meta.get("twitter:title") or html_title,
        180,
    )
    description = _clean_text(
        meta.get("og:description")
        or meta.get("twitter:description")
        or prod_desc
        or meta.get("description")
        or "",
        260,
    )
    if description and title and description == title:
        description = ""

    raw_img = (
        meta.get("og:image:secure_url")
        or meta.get("og:image")
        or meta.get("twitter:image")
        or meta.get("twitter:image:src")
        or prod_img
        or ""
    ).strip()
    image: str | None = None
    if raw_img:
        resolved = urljoin(final_url, html.unescape(raw_img))
        parsed_img = urlparse(resolved)
        if parsed_img.scheme in ("http", "https") and _public_host(resolved):
            image = resolved

    site_name = matched_name or _clean_text(meta.get("og:site_name") or "", 60) or domain
    has_preview = bool(title or image or prod_price)

    return {
        "final_url": final_url,
        "domain": domain,
        "site_name": site_name,
        "accent": accent,
        "is_shop": is_shop,
        "title": title,
        "description": description,
        "image": image,
        "price": prod_price,
        "blocked": False,
        "has_preview": has_preview,
    }


def _cache_key(url: str) -> str:
    digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:32]
    return f"link_preview:v1:{digest}"


def _valid_public_http_url(raw_url: str) -> bool:
    if not raw_url or len(raw_url) > MAX_URL_LEN:
        return False
    p = urlparse(raw_url)
    if p.scheme not in ("http", "https") or not p.netloc:
        return False
    return _public_host(raw_url)


def fetch_link_preview(raw_url: str) -> dict:
    """Получить метаданные ссылки (сначала кэш, затем SSRF-безопасный запрос)."""
    url = (raw_url or "").strip()
    key = _cache_key(url)
    cached = cache.get(key)
    if isinstance(cached, dict):
        return cached

    domain, matched_name, accent, is_shop = _match_store(url)
    fallback = {
        "url": url,
        "final_url": url,
        "domain": domain,
        "site_name": matched_name or domain,
        "accent": accent,
        "is_shop": is_shop,
        "title": "",
        "description": "",
        "image": None,
        "price": "",
        "blocked": False,
        "has_preview": False,
    }

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
    }

    cur_url = url
    resp = None
    try:
        for _ in range(MAX_REDIRECTS + 1):
            if not _valid_public_http_url(cur_url):
                cache.set(key, fallback, CACHE_TTL_MISS)
                return fallback
            resp = requests.get(
                cur_url,
                headers=headers,
                timeout=FETCH_TIMEOUT,
                stream=True,
                allow_redirects=False,
                proxies=_proxies(cur_url),
            )
            if resp.is_redirect or resp.is_permanent_redirect or (
                300 <= resp.status_code < 400 and resp.headers.get("Location")
            ):
                loc = (resp.headers.get("Location") or "").strip()
                resp.close()
                resp = None
                if not loc:
                    break
                cur_url = urljoin(cur_url, loc)
                continue
            break

        if resp is None:
            cache.set(key, fallback, CACHE_TTL_MISS)
            return fallback

        ctype = (resp.headers.get("Content-Type") or "").lower()
        status_code = resp.status_code
        if status_code >= 400:
            resp.close()
            out = {**fallback, "final_url": cur_url, "blocked": True}
            cache.set(key, out, CACHE_TTL_MISS)
            return out

        if ctype and "html" not in ctype and "xml" not in ctype:
            resp.close()
            out = {**fallback, "final_url": cur_url}
            cache.set(key, out, CACHE_TTL_MISS)
            return out

        chunks = []
        total = 0
        for chunk in resp.iter_content(chunk_size=16384):
            if not chunk:
                continue
            need = MAX_HTML_BYTES - total
            if len(chunk) > need:
                chunks.append(chunk[:need])
                break
            chunks.append(chunk)
            total += len(chunk)
        resp.close()

        raw_html = _decode_html(b"".join(chunks), ctype)
        parsed = parse_html_metadata(raw_html, cur_url, status_code=status_code)
        out = {"url": url, **parsed}
        ttl = CACHE_TTL_HIT if out["has_preview"] else CACHE_TTL_MISS
        cache.set(key, out, ttl)
        return out
    except Exception as exc:
        if resp is not None:
            try:
                resp.close()
            except Exception:
                pass
        logger.info("link-preview failed for %s: %s", url[:80], exc)
        cache.set(key, fallback, CACHE_TTL_MISS)
        return fallback


class LinkPreviewView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        url = (request.query_params.get("url") or "").strip()
        if not url or len(url) > MAX_URL_LEN:
            return Response({"detail": "invalid url"}, status=status.HTTP_400_BAD_REQUEST)
        p = urlparse(url)
        if p.scheme not in ("http", "https") or not p.netloc:
            return Response({"detail": "invalid url"}, status=status.HTTP_400_BAD_REQUEST)

        # Проверяем кэш до ограничения частоты, чтобы повторный рендер не упирался в лимит.
        cached = cache.get(_cache_key(url))
        if isinstance(cached, dict):
            return Response(cached)

        if not _public_host(url):
            return Response({"detail": "non-public host"}, status=status.HTTP_400_BAD_REQUEST)

        rl_key = f"lp_rl:{request.user.id}"
        hits = cache.get(rl_key, 0)
        if hits >= RATE_LIMIT_PER_MIN:
            return Response({"detail": "rate limit exceeded"}, status=status.HTTP_429_TOO_MANY_REQUESTS)
        if hits == 0:
            cache.set(rl_key, 1, 60)
        else:
            try:
                cache.incr(rl_key)
            except Exception:
                cache.set(rl_key, hits + 1, 60)

        data = fetch_link_preview(url)
        return Response(data)
