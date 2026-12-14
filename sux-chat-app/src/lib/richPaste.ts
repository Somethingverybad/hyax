/**
 * Извлекает URL при вставке rich-ссылки (из Safari, браузеров, приложений магазинов):
 * iOS и macOS часто кладут в `text/plain` только заголовок страницы («Шуба из
 * искусственного меха»), а саму ссылку прячут в `text/uri-list` или `text/html` (<a href>).
 * Обычный <textarea> берёт только `text/plain` и теряет URL.
 */

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function extractRichLinkText(cd: Pick<DataTransfer, "getData"> | null | undefined): string | null {
  if (!cd) return null;
  let plain = "";
  try {
    plain = cd.getData("text/plain") || "";
  } catch {
    plain = "";
  }
  if (/https?:\/\/\S+/i.test(plain)) return null;

  let foundUrl = "";
  try {
    const uriList = cd.getData("text/uri-list") || "";
    for (const rawLine of uriList.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      if (/^https?:\/\/[^\s<>'"]+$/i.test(line)) {
        foundUrl = line;
        break;
      }
    }
  } catch {
    /* ignore */
  }

  if (!foundUrl) {
    try {
      const html = cd.getData("text/html") || "";
      if (html) {
        const anchors = Array.from(
          html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi),
        );
        const urls = new Set<string>();
        const anchorTexts: string[] = [];
        for (const m of anchors) {
          const rawHref = decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? "").trim());
          if (/^https?:\/\/[^\s<>'"]+$/i.test(rawHref)) {
            urls.add(rawHref);
            anchorTexts.push(stripTags(m[4] || ""));
          }
        }
        if (urls.size === 1) {
          const plainNorm = plain.replace(/\s+/g, " ").trim();
          const htmlNorm = stripTags(html);
          if (!plainNorm || htmlNorm === plainNorm || anchorTexts.includes(plainNorm)) {
            foundUrl = Array.from(urls)[0];
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (!foundUrl) return null;
  const trimmed = plain.trim();
  return trimmed && trimmed !== foundUrl ? `${trimmed}\n${foundUrl}` : foundUrl;
}
