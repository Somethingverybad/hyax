import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { getSetting } from "@/lib/settings";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * Аура — свечение вокруг аватара, пока человек в сети (как статусы ICQ).
 * Заменяет зелёную точку «в сети»: нет свечения — человек не в сети.
 *
 * Цвет и значение задаёт сам человек (Профиль → Аура). Без своей ауры
 * светится цветом по умолчанию и без подписи. Значение видно при наведении
 * на аватар (десктоп) и в карточке профиля (телефон — по тапу на аватар).
 *
 * Рисунок — обычное пламя или аура-подарок (AuraStyle). Всё на CSS
 * (index.css): слои крутятся и «дышат» через
 * transform/opacity, размытие считается один раз — списки с десятками
 * аватаров не тормозят. При «уменьшить движение» в системе пламя стоит.
 */
export const DEFAULT_AURA = "#35d07f";

export const AURA_SWATCHES = [
  "#ff6a00", "#ff2d2d", "#ff3fa4", "#b44dff", "#5b6cff", "#1fb6ff",
  "#00e0c6", "#35d07f", "#b8f000", "#ffd400", "#ffffff", "#ffb37a",
];

/** Рисунок ауры: обычное пламя у всех, остальные — ауры-подарки (сервер:
 *  chat/aura_gifts.py; неон и пиксельное пламя — премиуму, гирлянда — под Новый год). */
export type AuraStyle = "classic" | "neon" | "pixel_fire" | "garland";
export const GIFT_AURA_STYLES: AuraStyle[] = ["neon", "pixel_fire", "garland"];
export const AURA_STYLE_NAMES: Record<AuraStyle, string> = {
  classic: "Пламя", neon: "Неон", pixel_fire: "Пиксельное пламя", garland: "Гирлянда",
};
const asStyle = (s?: string | null): AuraStyle =>
  s === "neon" || s === "pixel_fire" || s === "garland" ? s : "classic";

export interface AuraOwner {
  aura_color?: string | null;
  aura_text?: string | null;
  /** Старые экспериментальные стили (pixel, pixel_spark) рисуем обычным пламенем. */
  aura_style?: string | null;
}

/** Слои рисунка. Разметка и CSS — index.css (.aura-*, .n-*, .pf-*, .g-*),
 *  превью и генератор кадров пиксельного пламени — design/auras/. */
function AuraLayers({ style, size }: { style: AuraStyle; size: number }) {
  if (style === "neon") return <span className="n-tube" />;
  if (style === "pixel_fire") return <>
    <span className="pf-glow" />
    <span className="pf pf-outer" />
    <span className="pf pf-mid" />
    <span className="pf pf-core" />
  </>;
  if (style === "garland") {
    // Лампочек меньше на маленьких аватарах — иначе сливаются в шум.
    const n = size < 45 ? 8 : size < 70 ? 10 : 12;
    return <>
      <span className="g-ring" />
      {Array.from({ length: n }, (_, i) => <span key={i} className="g-bulb" style={{ "--i": i } as CSSProperties} />)}
    </>;
  }
  return <>
    <span className="aura-tongues" />
    <span className="aura-tongues aura-tongues-2" />
    <span className="aura-rise" />
    <span className="aura-core" />
  </>;
}

const isTouch = () =>
  typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches;

export function Aura({
  active,
  owner,
  size = 46,
  children,
  className = "",
}: {
  /** Показывать ли свечение — обычно «в сети». */
  active: boolean;
  owner?: AuraOwner | null;
  /** Примерный размер аватара в px — от него зависит размытие и размах пламени. */
  size?: number;
  children: ReactNode;
  className?: string;
}) {
  const color = (owner?.aura_color || "").trim() || DEFAULT_AURA;
  const text = (owner?.aura_text || "").trim();
  const kind = asStyle(owner?.aura_style);
  const n = size < 45 ? 8 : size < 70 ? 10 : 12;
  // Свой сдвиг анимации: неон моргает и огонь горит у всех вразнобой.
  const [delay] = useState(() => `${-(Math.random() * 7).toFixed(2)}s`);
  const style = {
    "--aura": color,
    // Маленьким аватарам — меньше размытия: иначе языки сливаются в ровный ореол.
    "--aura-blur": `${Math.max(1, Math.round(size * (size < 60 ? 0.03 : 0.045) * 10) / 10)}px`,
    "--s": `${size}px`, "--n": n, "--d": delay,
  } as CSSProperties;

  // Анимация ауры выключена в настройках — статичный ореол цвета ауры.
  // Настройка приходит и с сервера (другое устройство) — перерисовываемся по событию.
  const [, bump] = useState(0);
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent).detail?.key === "aura_anim") bump((x) => x + 1); };
    window.addEventListener("hyax:setting", h);
    return () => window.removeEventListener("hyax:setting", h);
  }, []);
  const staticAura = !getSetting("aura_anim");
  const body = (
    <span className={`aura-wrap aura-${kind} ${kind === "pixel_fire" && size < 45 ? "pf-sm " : ""}${staticAura ? "aura-static " : ""}${className}`} style={style}>
      {active && (
        <span className="aura-flame" aria-hidden>
          <AuraLayers style={kind} size={size} />
        </span>
      )}
      {children}
    </span>
  );

  // Значение ауры — подсказкой при наведении. На тач-экранах наведения нет:
  // там значение показывает карточка профиля.
  if (!active || !text || isTouch()) return body;
  return (
    <Tooltip delayDuration={250}>
      <TooltipTrigger asChild>{body}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-[240px]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
          {text}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
