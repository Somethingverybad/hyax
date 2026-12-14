/**
 * Распознавание популярных магазинов и площадок на клиенте.
 * Должен быть синхронизирован с STORES в backend/chat/link_preview.py.
 */
export interface StoreBrand {
  domain: string;
  name: string;
  accent: string;
  isShop: boolean;
}

const STORES: readonly [string, string, string, boolean][] = [
  ["ozon.ru", "Ozon", "#005BFF", true],
  ["ozon.by", "Ozon", "#005BFF", true],
  ["ozon.kz", "Ozon", "#005BFF", true],
  ["wildberries.ru", "Wildberries", "#CB11AB", true],
  ["wildberries.by", "Wildberries", "#CB11AB", true],
  ["wildberries.kz", "Wildberries", "#CB11AB", true],
  ["wb.ru", "Wildberries", "#CB11AB", true],
  ["snowqueen.ru", "Снежная Королева", "#38BDF8", true],
  ["market.yandex.ru", "Яндекс Маркет", "#FFCC00", true],
  ["lamoda.ru", "Lamoda", "#94A3B8", true],
  ["lamoda.by", "Lamoda", "#94A3B8", true],
  ["lamoda.kz", "Lamoda", "#94A3B8", true],
  ["avito.ru", "Авито", "#00AAFF", true],
  ["megamarket.ru", "Мегамаркет", "#8B5CF6", true],
  ["sbermegamarket.ru", "Мегамаркет", "#8B5CF6", true],
  ["goldapple.ru", "Золотое Яблоко", "#84CC16", true],
  ["letu.ru", "Лэтуаль", "#3B82F6", true],
  ["dns-shop.ru", "DNS", "#F97316", true],
  ["mvideo.ru", "М.Видео", "#E11D48", true],
  ["eldorado.ru", "Эльдорадо", "#16A34A", true],
  ["citilink.ru", "Ситилинк", "#F59E0B", true],
  ["detmir.ru", "Детский мир", "#0EA5E9", true],
  ["sportmaster.ru", "Спортмастер", "#2563EB", true],
  ["aliexpress.ru", "AliExpress", "#FF4747", true],
  ["aliexpress.com", "AliExpress", "#FF4747", true],
  ["magnitmarket.ru", "Магнит Маркет", "#E60023", true],
  ["kazanexpress.ru", "Магнит Маркет", "#E60023", true],
  ["vkusvill.ru", "ВкусВилл", "#10B981", true],
  ["befree.ru", "Befree", "#EC4899", true],
  ["zarina.ru", "Zarina", "#D946EF", true],
  ["lime-shop.com", "LIMÉ", "#A3A3A3", true],
  ["12storeez.com", "12 STOREEZ", "#C4B5A5", true],
  ["rendez-vous.ru", "Rendez-Vous", "#E11D48", true],
  ["ekonika.ru", "Ekonika", "#D4AF37", true],
  ["gloria-jeans.ru", "Gloria Jeans", "#3B82F6", true],
  ["ostin.com", "O'STIN", "#2563EB", true],
  ["sela.ru", "SELA", "#22C55E", true],
  ["love-republic.ru", "Love Republic", "#F43F5E", true],
  ["tsum.ru", "ЦУМ", "#E5E5E5", true],
  ["stockmann.ru", "Стокманн", "#64748B", true],
  ["rivegauche.ru", "Рив Гош", "#EC4899", true],
  ["chitai-gorod.ru", "Читай-город", "#0EA5E9", true],
  ["labirint.ru", "Лабиринт", "#F97316", true],
  ["litres.ru", "Литрес", "#FF6B00", true],
  ["hoff.ru", "Hoff", "#E11D48", true],
  ["lemanapro.ru", "Лемана ПРО", "#FACC15", true],
  ["leroymerlin.ru", "Лемана ПРО", "#FACC15", true],
  ["vseinstrumenti.ru", "ВсеИнструменты", "#EF4444", true],
  ["petrovich.ru", "Петрович", "#F59E0B", true],
  ["re-store.ru", "restore:", "#EC4899", true],
  ["restore.ru", "restore:", "#EC4899", true],
  ["biggeek.ru", "Big Geek", "#84CC16", true],
  ["cdek.shopping", "CDEK.Shopping", "#22C55E", true],
  ["amazon.com", "Amazon", "#FF9900", true],
  ["ebay.com", "eBay", "#3B82F6", true],
  ["store.steampowered.com", "Steam", "#38BDF8", true],
  ["youtube.com", "YouTube", "#FF0000", false],
  ["youtu.be", "YouTube", "#FF0000", false],
  ["kinopoisk.ru", "Кинопоиск", "#FF5500", false],
  ["github.com", "GitHub", "#94A3B8", false],
  ["habr.com", "Хабр", "#60A5FA", false],
  ["t.me", "Telegram", "#2AABEE", false],
  ["vk.com", "ВКонтакте", "#0077FF", false],
  ["music.yandex.ru", "Яндекс Музыка", "#FFCC00", false],
  ["open.spotify.com", "Spotify", "#1DB954", false],
  ["2gis.ru", "2ГИС", "#22C55E", false],
  ["maps.yandex.ru", "Яндекс Карты", "#EF4444", false],
];

export function matchStore(rawUrl: string): StoreBrand | null {
  try {
    const rawHost = new URL(rawUrl).hostname.toLowerCase();
    const clean = rawHost.startsWith("www.") ? rawHost.slice(4) : rawHost;
    for (const [domain, name, accent, isShop] of STORES) {
      if (clean === domain || rawHost === domain || rawHost.endsWith(`.${domain}`)) {
        return { domain: clean, name, accent, isShop };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Артикул / ID товара из URL популярных маркетплейсов. */
export function extractProductArticle(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const p = u.pathname;
    const wb = /\/catalog\/(\d{5,12})/.exec(p);
    if (wb) return `Арт. ${wb[1]}`;
    const tailDigits = /[-_/](\d{6,12})\/?$/.exec(p);
    if (tailDigits) return `Арт. ${tailDigits[1]}`;
    const avito = /_(\d{7,12})$/.exec(p);
    if (avito) return `№ ${avito[1]}`;
    return null;
  } catch {
    return null;
  }
}

/**
 * Убирает URL магазина из текста сообщения. Если оставшийся текст — короткий
 * однострочный заголовок без других ссылок, переносит его внутрь карточки товара.
 */
export function splitShopCaption(text: string, url: string): { displayText: string; cardTitle: string | null } {
  const withoutProtocol = url.replace(/^https?:\/\//i, "");
  let rest = (text || "").replace(url, "").replace(withoutProtocol, "");
  rest = rest
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
  if (!rest) return { displayText: "", cardTitle: null };
  if (!rest.includes("\n") && rest.length <= 120 && !/(https?:\/\/|www\.)/i.test(rest)) {
    return { displayText: "", cardTitle: rest };
  }
  return { displayText: rest, cardTitle: null };
}
