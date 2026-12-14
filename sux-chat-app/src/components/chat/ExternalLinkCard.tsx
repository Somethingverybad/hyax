import { useEffect, useState } from "react";
import { ExternalLink, Globe, ShoppingBag } from "lucide-react";
import type { LinkPreview } from "@/api/client";
import { openExternal } from "@/lib/linkify";
import { fetchLinkPreview, peekLinkPreview } from "@/lib/linkPreviewCache";
import { extractProductArticle, matchStore } from "@/lib/storeMeta";
import { t as tr } from "@/lib/i18n";

interface Props {
  url: string;
  captionTitle?: string | null;
  own?: boolean;
  hasAttachedImage?: boolean;
  offlineOnly?: boolean;
}

/**
 * Карточка внешней ссылки / товара магазина в сообщении или посте канала.
 * - Для известных магазинов (Ozon, WB, Снежная Королева, Яндекс Маркет и др.)
 *   рендерится сразу с фирменным бейджем и кнопкой «Открыть в магазине», даже
 *   если сайт магазина закрыт антиботом от серверного предпросмотра.
 * - Для остальных сайтов показывается только при наличии OpenGraph/метаданных.
 */
const ExternalLinkCard = ({ url, captionTitle, own, hasAttachedImage, offlineOnly }: Props) => {
  const store = matchStore(url);
  const [preview, setPreview] = useState<LinkPreview | null>(() => peekLinkPreview(url));
  const [imgErr, setImgErr] = useState(false);

  useEffect(() => {
    setImgErr(false);
    const cached = peekLinkPreview(url);
    setPreview(cached);
    if (offlineOnly || cached) return;
    let alive = true;
    fetchLinkPreview(url).then((res) => {
      if (alive && res) setPreview(res);
    });
    return () => { alive = false; };
  }, [url, offlineOnly]);

  const isShop = !!(store?.isShop || preview?.is_shop);
  if (!isShop && !preview?.has_preview) return null;

  const domain = preview?.domain || store?.domain || (() => {
    try {
      const h = new URL(url).hostname.toLowerCase();
      return h.startsWith("www.") ? h.slice(4) : h;
    } catch {
      return url;
    }
  })();
  const siteName = store?.name || preview?.site_name || domain;
  const accent = store?.accent || preview?.accent || "hsl(var(--primary))";
  const price = preview?.price || "";
  const title = preview?.title || captionTitle || (isShop ? tr("Товар в магазине") : domain);
  const description = preview?.description && preview.description !== title ? preview.description : "";
  const article = isShop && !description && !price ? extractProductArticle(url) : null;
  const showHero = !hasAttachedImage && !!preview?.image && !imgErr;

  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); openExternal(url); }}
      style={{ borderLeftColor: accent, borderLeftWidth: "3px" }}
      className={`ui-card mt-1.5 w-full max-w-[290px] rounded-xl overflow-hidden text-left border border-white/10 transition active:scale-[0.99] ${own ? "bg-black/20" : "bg-surface-2"}`}
    >
      {showHero && (
        <span className="block w-full max-h-[170px] aspect-[16/10] bg-black/15 relative overflow-hidden">
          <img
            src={preview!.image!}
            alt=""
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgErr(true)}
            className="w-full h-full object-cover block"
          />
          {price && (
            <span className="absolute bottom-2 left-2 px-2.5 py-0.5 rounded-full bg-black/75 backdrop-blur-md text-white text-xs font-semibold tabular-nums shadow">
              {price}
            </span>
          )}
        </span>
      )}

      <span className="block px-3 py-2.5">
        <span className="flex items-center justify-between gap-2 min-w-0">
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-4 h-4 rounded-md flex items-center justify-center shrink-0"
              style={{ backgroundColor: store || preview?.accent ? `${accent}26` : "hsl(var(--primary) / 0.15)", color: accent }}
            >
              {isShop ? <ShoppingBag className="w-2.5 h-2.5" /> : <Globe className="w-2.5 h-2.5" />}
            </span>
            <span
              className="text-[11px] font-semibold uppercase tracking-wide truncate"
              style={{ color: accent }}
            >
              {siteName}
            </span>
          </span>
          {siteName.toLowerCase() !== domain.toLowerCase() && (
            <span className="text-[10px] opacity-50 truncate shrink-0">{domain}</span>
          )}
        </span>

        <span className="block text-small font-semibold leading-snug line-clamp-2 mt-1">
          {title}
        </span>

        {!showHero && price && (
          <span className="mt-1 inline-flex items-center px-2 py-0.5 rounded-md bg-white/10 text-xs font-semibold tabular-nums">
            {price}
          </span>
        )}

        {description && (
          <span className="block text-caption opacity-75 line-clamp-2 mt-1">
            {description}
          </span>
        )}

        {article && (
          <span className="block text-[11px] opacity-60 mt-1 tabular-nums">
            {article}
          </span>
        )}

        {isShop ? (
          <span
            className="mt-2 h-8 w-full rounded-lg text-caption font-semibold flex items-center justify-center gap-1.5"
            style={{
              backgroundColor: store || preview?.accent ? `${accent}22` : "hsl(var(--primary) / 0.16)",
              color: store || preview?.accent ? accent : "hsl(var(--primary))",
            }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {tr("Открыть в магазине")}
          </span>
        ) : (
          <span className="mt-1.5 flex items-center gap-1 text-[11px] opacity-60">
            <ExternalLink className="w-3 h-3 shrink-0" />
            <span className="truncate">{domain}</span>
          </span>
        )}
      </span>
    </button>
  );
};

export default ExternalLinkCard;
