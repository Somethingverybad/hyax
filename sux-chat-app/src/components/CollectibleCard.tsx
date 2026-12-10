import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { mediaUrl, type CollectibleCardInfo, type CollectibleLayerPos, type CollectibleSeriesInfo } from "@/api/client";
import { CARD_MOTION_READY, activateCardMotion, cardMotionReady } from "@/lib/cardMotion";
import { t } from "@/lib/i18n";
import CardBackText from "./CardBackText";
import { applog } from "@/lib/applog";
import "./CollectibleCard.css";

const RARITY: Record<CollectibleSeriesInfo["rarity"], string> = {
  common: "Обычная", rare: "Редкая", epic: "Эпическая", legendary: "Легендарная",
};

function holoMask(pattern: string, text: string): { url: string; tile: string } | null {
  if (pattern === "wyx" || pattern === "text") {
    const label = (pattern === "wyx" ? "WYX" : (text || "WYX")).slice(0, 16)
      .replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c] || c));
    const w = Math.max(92, label.length * 16 + 44);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='58' viewBox='0 0 ${w} 58'><g fill='white' font-family='system-ui,-apple-system,sans-serif' font-weight='900' font-size='11' letter-spacing='2'><text x='8' y='22' transform='rotate(-24 22 18)'>${label}</text><text x='${Math.round(w * 0.5)}' y='48' transform='rotate(-24 ${Math.round(w * 0.5 + 14)} 44)'>${label}</text></g></svg>`;
    return { url: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, tile: `${w}px 58px` };
  }
  if (pattern === "stars") {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='72' height='72' viewBox='0 0 72 72'><path fill='white' d='M20 8 L22 16 L30 18 L22 20 L20 28 L18 20 L10 18 L18 16 Z'/><path fill='white' opacity='0.7' d='M54 38 L55.5 44 L61 45.5 L55.5 47 L54 53 L52.5 47 L47 45.5 L52.5 44 Z'/><circle cx='14' cy='56' r='1.6' fill='white'/><circle cx='58' cy='14' r='1.4' fill='white'/></svg>`;
    return { url: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, tile: "72px 72px" };
  }
  if (pattern === "grid") {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'><path stroke='white' stroke-width='1' fill='none' opacity='0.75' d='M0 16 H32 M16 0 V32 M0 0 L32 32 M32 0 L0 32'/></svg>`;
    return { url: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, tile: "32px 32px" };
  }
  return null;
}

function layerCss(pos: CollectibleLayerPos): CSSProperties {
  const tx = pos.align === "center" ? "-50%" : pos.align === "right" ? "-100%" : "0";
  return {
    left: `${pos.x}%`,
    top: `${pos.y}%`,
    fontSize: `${pos.size}px`,
    color: pos.color,
    textAlign: pos.align,
    transform: `translateX(${tx})`,
  };
}

export function cardSerialLabel(card: CollectibleCardInfo, compact = false): string {
  const { series } = card;
  if (series.edition_size > 0) {
    return compact ? `#${card.serial} / ${series.edition_size}` : `№${card.serial}/${series.edition_size}`;
  }
  if (series.issue_until) {
    const dt = new Date(series.issue_until);
    return compact
      ? `#${card.serial} · до ${dt.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit" })}`
      : `№${card.serial} · до ${dt.toLocaleDateString("ru-RU")}`;
  }
  return compact ? `#${card.serial}` : `№${card.serial}`;
}

const clamp = (n: number) => Math.max(-1, Math.min(1, n));
/** Раз за запуск — в журнал, что гироскоп реально присылает наклоны. */
let loggedMotion = false;

const loadedCardFonts = new Map<string, Promise<string | null>>();

function useCustomCardFont(seriesId: string, fontUrl?: string | null): string | null {
  const [family, setFamily] = useState<string | null>(null);
  useEffect(() => {
    if (!fontUrl || typeof FontFace === "undefined") { setFamily(null); return; }
    const resolved = mediaUrl(fontUrl);
    if (!resolved) { setFamily(null); return; }
    let alive = true;
    const key = `${seriesId}:${resolved}`;
    let pending = loadedCardFonts.get(key);
    if (!pending) {
      const name = `WyxCardFont_${seriesId.replace(/[^a-zA-Z0-9]/g, "")}`;
      pending = new FontFace(name, `url("${resolved}")`, { weight: "100 900" })
        .load()
        .then((face) => { document.fonts.add(face); return name; })
        .catch(() => null);
      loadedCardFonts.set(key, pending);
    }
    void pending.then((name) => { if (alive) setFamily(name); });
    return () => { alive = false; };
  }, [seriesId, fontUrl]);
  return family;
}

export default function CollectibleCard({ card, passive = false }: { card: CollectibleCardInfo; passive?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [motion, setMotion] = useState(cardMotionReady);
  const [flipped, setFlipped] = useState(false);
  const [instant, setInstant] = useState(false);
  const origin = useRef<{ beta: number; gamma: number } | null>(null);
  const target = useRef({ x: 0, y: 0 });
  const smooth = useRef({ x: 0, y: 0 });
  const frame = useRef(0);

  const paint = (x: number, y: number) => {
    const node = ref.current;
    if (!node) return;
    // Перспектива — внутри transform карточки (CSS): iOS терял перспективу
    // родителя за плоскими слоями, и наклон от гироскопа не был виден.
    node.style.setProperty("--rx", `${(-y * 8).toFixed(2)}deg`);
    node.style.setProperty("--ry", `${(x * 8).toFixed(2)}deg`);
    node.style.setProperty("--mx", `${(50 + x * 32).toFixed(1)}%`);
    node.style.setProperty("--my", `${(50 + y * 32).toFixed(1)}%`);
    node.style.setProperty("--shine", `${(.44 + (Math.abs(x) + Math.abs(y)) * .09).toFixed(2)}`);
  };

  const animate = () => {
    const nextX = smooth.current.x + (target.current.x - smooth.current.x) * .16;
    const nextY = smooth.current.y + (target.current.y - smooth.current.y) * .16;
    smooth.current = { x: nextX, y: nextY };
    paint(nextX, nextY);
    if (Math.abs(target.current.x - nextX) + Math.abs(target.current.y - nextY) > .003) {
      frame.current = requestAnimationFrame(animate);
    } else frame.current = 0;
  };

  const tilt = (x: number, y: number) => {
    if (passive || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    target.current = { x: clamp(x), y: clamp(y) };
    if (!frame.current) frame.current = requestAnimationFrame(animate);
  };

  useEffect(() => {
    if (passive) return;
    const onReady = () => setMotion(true);
    window.addEventListener(CARD_MOTION_READY, onReady);
    if (cardMotionReady()) setMotion(true);
    return () => { window.removeEventListener(CARD_MOTION_READY, onReady); cancelAnimationFrame(frame.current); };
  }, [passive]);

  useEffect(() => {
    if (!motion || passive) return;
    const onOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta == null || event.gamma == null) return;
      if (!origin.current) {
        origin.current = { beta: event.beta, gamma: event.gamma };
        if (!loggedMotion) { loggedMotion = true; applog.info(`cards motion: наклон пришёл (beta ${Math.round(event.beta)}, gamma ${Math.round(event.gamma)})`); }
      }
      tilt((event.gamma - origin.current.gamma) / 45, (event.beta - origin.current.beta) / 45);
    };
    const reset = () => { origin.current = null; tilt(0, 0); };
    window.addEventListener("deviceorientation", onOrientation);
    window.addEventListener("orientationchange", reset);
    return () => {
      window.removeEventListener("deviceorientation", onOrientation);
      window.removeEventListener("orientationchange", reset);
    };
  }, [motion, passive]);

  // Другая карточка (колесо в коллекции) — лицом сразу, без обратного переворота:
  // иначе только что вставшая в центр карточка крутилась ребром.
  // Класс — через состояние и до отрисовки кадра: React перезаписывает className,
  // и добавленный напрямую в DOM класс пропадал раньше, чем срабатывал.
  useLayoutEffect(() => {
    origin.current = null;
    setInstant(true);
    setFlipped(false);
    tilt(0, 0);
    const f = requestAnimationFrame(() => requestAnimationFrame(() => setInstant(false)));
    return () => cancelAnimationFrame(f);
  }, [card.id]);

  const series = card.series;
  const design = series.design || null;
  const customFont = useCustomCardFont(series.id, series.font_url);
  const fontCls = customFont ? "" : (design?.font ? `cc-font--${design.font}` : "cc-font--system");
  const holo = design?.holo;
  const customHolo = holo && holo.pattern && holo.pattern !== "none" ? holoMask(holo.pattern, holo.text) : null;
  const layers = design?.layers && Object.keys(design.layers).length > 0 ? design.layers : null;
  const frontTexts = (design?.texts || []).filter((item) => item.side !== "back" && item.text);
  const backTexts = (design?.texts || []).filter((item) => item.side === "back" && item.text);
  const serialFront = cardSerialLabel(card, true);
  const serialBack = cardSerialLabel(card, false);
  const cardStyle = {
    "--accent": series.accent,
    ...(customFont ? { fontFamily: `${customFont}, sans-serif` } : {}),
  } as CSSProperties;
  return (
    <div className="flex flex-col items-center">
      <div className="w-full max-w-[290px]" style={{ perspective: 900 }}>
        <div ref={ref} className={`cc-card cc-card--${series.effect} ${fontCls}${design?.hide_shade ? " cc-card--noshade" : ""}${design?.no_text_shadow ? " cc-card--noshadow" : ""}${design?.full_bleed ? " cc-card--fullbleed" : ""}${design?.fit_contain ? " cc-card--contain" : ""}${flipped ? " is-flipped" : ""}${instant ? " cc-card--instant" : ""}`}
          style={cardStyle}
          role="button" tabIndex={0} aria-pressed={flipped}
          aria-label={`${series.title}, ${t(RARITY[series.rarity])}, ${serialBack}. ${t("Нажмите, чтобы перевернуть")}`}
          onClick={() => { if (!motion) void activateCardMotion(); setFlipped((value) => !value); }}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (!motion) void activateCardMotion(); setFlipped((value) => !value); } }}
          onPointerMove={(event) => {
            if (motion || (event.pointerType !== "mouse" && event.pointerType !== "pen")) return;
            const rect = event.currentTarget.getBoundingClientRect();
            tilt(((event.clientX - rect.left) / rect.width - .5) * 2,
              ((event.clientY - rect.top) / rect.height - .5) * 2);
          }}
          onPointerLeave={() => { if (!motion) tilt(0, 0); }}>
          <div className="cc-card__rotor"><div className="cc-card__face cc-card__face--front">
            <div className="cc-card__base" />
            <img className="cc-card__art" src={mediaUrl(series.artwork_url)} alt="" draggable={false} />
            <div className="cc-card__foil" />
            {customHolo ? (
              <div className="cc-card__holo-custom" style={{
                "--holo-mask": customHolo.url,
                "--holo-tile": customHolo.tile,
                "--holo-color": holo?.color || "#facc15",
                "--holo-opacity": String(holo?.intensity ?? 0.7),
              } as CSSProperties} />
            ) : (series.holo_watermark && <div className="cc-card__holo-wyx" />)}
            <div className="cc-card__shade" /><div className="cc-card__glint" />
            {layers ? (
              <>
                {!layers.badge?.hidden && (
                  <div className="cc-layer cc-layer--badge"
                    style={layers.badge ? layerCss(layers.badge) : { left: "6%", top: "5%", fontSize: 10 }}>
                    WYX · {t(RARITY[series.rarity])}
                  </div>
                )}
                {layers.serial && !layers.serial.hidden && <div className="cc-layer cc-layer--serial" style={{ ...layerCss(layers.serial), textTransform: "uppercase" }}>{serialFront}</div>}
                {layers.title && !layers.title.hidden && <div className="cc-layer cc-layer--title" style={layerCss(layers.title)}>{series.title}</div>}
                {layers.subtitle && !layers.subtitle.hidden && <div className="cc-layer cc-layer--subtitle" style={layerCss(layers.subtitle)}>{series.subtitle || "WYX Collectibles"}</div>}
                {design?.show_recipient && card.owner_username && layers.recipient && !layers.recipient.hidden && (
                  <div className="cc-layer cc-layer--recipient" style={layerCss(layers.recipient)}>@{card.owner_username}</div>
                )}
              </>
            ) : (
              <div className="cc-card__content">
                <div className="cc-card__top"><span>WYX · {t(RARITY[series.rarity])}</span><span>{serialFront}</span></div>
                <div className="cc-card__title">{series.title}</div>
                <div className="cc-card__subtitle">{series.subtitle || "WYX Collectibles"}</div>
              </div>
            )}
            {frontTexts.map((txt) => (
              <div key={txt.id} className="cc-layer" style={{ left: `${txt.x}%`, top: `${txt.y}%`, fontSize: txt.size, color: txt.color, fontWeight: txt.weight }}>
                {txt.text}
              </div>
            ))}
          </div>
          <div className="cc-card__face cc-card__face--back">
            {series.back_artwork_url && <><img className="cc-card__back-art" src={mediaUrl(series.back_artwork_url)} alt="" draggable={false} /><div className="cc-card__back-scrim" /></>}
            <div className="cc-card__back-top"><b>WYX</b><span>{serialBack}</span></div>
            <div className="cc-card__back-body">
              <h2>{series.title}</h2>
              <CardBackText text={series.back_content || series.description || t("Коллекционная карточка WYX")} />
              {card.note && <div className="cc-card__note"><span>{t("За что выдано")}</span><p>{card.note}</p></div>}
            </div>
            <div className="cc-card__back-bottom">{series.creator ? `@${series.creator}` : "WYX"} · {t(RARITY[series.rarity])}</div>
            {backTexts.map((txt) => (
              <div key={txt.id} className="cc-layer" style={{ left: `${txt.x}%`, top: `${txt.y}%`, fontSize: txt.size, color: txt.color, fontWeight: txt.weight }}>
                {txt.text}
              </div>
            ))}
          </div></div>
        </div>
      </div>
    </div>
  );
}
