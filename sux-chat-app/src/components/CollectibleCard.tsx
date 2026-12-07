import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { mediaUrl, type CollectibleCardInfo, type CollectibleSeriesInfo } from "@/api/client";
import { CARD_MOTION_READY, activateCardMotion, cardMotionReady } from "@/lib/cardMotion";
import { t } from "@/lib/i18n";
import CardBackText from "./CardBackText";
import { applog } from "@/lib/applog";
import "./CollectibleCard.css";

const RARITY: Record<CollectibleSeriesInfo["rarity"], string> = {
  common: "Обычная", rare: "Редкая", epic: "Эпическая", legendary: "Легендарная",
};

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

export default function CollectibleCard({ card }: { card: CollectibleCardInfo }) {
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
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    target.current = { x: clamp(x), y: clamp(y) };
    if (!frame.current) frame.current = requestAnimationFrame(animate);
  };

  useEffect(() => {
    const onReady = () => setMotion(true);
    window.addEventListener(CARD_MOTION_READY, onReady);
    if (cardMotionReady()) setMotion(true);
    return () => { window.removeEventListener(CARD_MOTION_READY, onReady); cancelAnimationFrame(frame.current); };
  }, []);

  useEffect(() => {
    if (!motion) return;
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
  }, [motion]);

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
  const serialFront = cardSerialLabel(card, true);
  const serialBack = cardSerialLabel(card, false);
  return (
    <div className="flex flex-col items-center">
      <div className="w-full max-w-[290px]" style={{ perspective: 900 }}>
        <div ref={ref} className={`cc-card cc-card--${series.effect}${flipped ? " is-flipped" : ""}${instant ? " cc-card--instant" : ""}`}
          style={{ "--accent": series.accent } as CSSProperties}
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
            <div className="cc-card__foil" />{series.holo_watermark && <div className="cc-card__holo-wyx" />}<div className="cc-card__shade" /><div className="cc-card__glint" />
            <div className="cc-card__content">
              <div className="cc-card__top"><span>WYX · {t(RARITY[series.rarity])}</span><span>{serialFront}</span></div>
              <div className="cc-card__title">{series.title}</div>
              <div className="cc-card__subtitle">{series.subtitle || "WYX Collectibles"}</div>
            </div>
          </div>
          <div className="cc-card__face cc-card__face--back">
            <div className="cc-card__back-top"><b>WYX</b><span>{serialBack}</span></div>
            <div className="cc-card__back-body">
              <h2>{series.title}</h2>
              <CardBackText text={series.back_content || series.description || t("Коллекционная карточка WYX")} />
              {card.note && <div className="cc-card__note"><span>{t("За что выдано")}</span><p>{card.note}</p></div>}
            </div>
            <div className="cc-card__back-bottom">{series.creator ? `@${series.creator}` : "WYX"} · {t(RARITY[series.rarity])}</div>
          </div></div>
        </div>
      </div>
    </div>
  );
}
