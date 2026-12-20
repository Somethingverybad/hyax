import { useDecorationVisible } from "@/hooks/use-decoration-visible";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { getSetting } from "@/lib/settings";
import { getPerfEffects, PERF_EVENT } from "@/lib/perf";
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

/** Форма аватара для аур-подарков. Аватарки с картинкой скруглены по теме
 *  (плоская — 10 px, стекло — 18 px, «мягкие» — 32 %), без картинки — круг.
 *  Наборы кадров пиксельного пламени: круг, 32 % и 18 % (design/auras). */
type AvatarShape = "round" | "soft" | "sq";
const shapeOf = (ratio: number): AvatarShape => ratio >= 0.42 ? "round" : ratio >= 0.25 ? "soft" : "sq";

/** Лампочки по периметру скруглённого квадрата: половина стороны h, угол c
 *  (в долях аватара). Равные шаги по длине, от середины верха по часовой.
 *  Возвращает смещение от центра и угол «наружу» (0 — вверх). */
function roundedRectPoints(n: number, h: number, c: number) {
  const straight = 2 * (h - c);
  const arc = Math.PI * c / 2;
  const side = straight + arc;
  return Array.from({ length: n }, (_, i) => {
    let d = (i / n) * 4 * side + straight / 2; // от левого края верхней стороны
    let quarter = 0;
    while (d >= side) { d -= side; quarter++; }
    let x: number, y: number, a: number;
    if (d < straight) { x = -h + c + d; y = -h; a = 0; }
    else {
      a = (d - straight) / c;
      x = h - c + Math.sin(a) * c; y = -h + c - Math.cos(a) * c;
    }
    // поворот на четверть оборота для каждой следующей стороны
    for (let q = 0; q < quarter; q++) [x, y] = [-y, x];
    return { x, y, a: a + quarter * Math.PI / 2 };
  });
}

/** Слои рисунка. Разметка и CSS — index.css (.aura-*, .n-*, .pf-*, .g-*),
 *  превью и генератор кадров пиксельного пламени — design/auras/. */
function AuraLayers({ style, size, ratio }: { style: AuraStyle; size: number; ratio: number }) {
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
      {ratio >= 0.42
        ? Array.from({ length: n }, (_, i) => <span key={i} className="g-bulb" style={{ "--i": i } as CSSProperties} />)
        // скруглённый квадрат: провод на 0.06 аватара снаружи, лампочки — по нему
        : roundedRectPoints(n, 0.56, ratio + 0.06).map(({ x, y, a }, i) => <span key={i} className="g-bulb g-bulb-path"
            style={{ "--x": `${(x * size).toFixed(1)}px`, "--y": `${(y * size).toFixed(1)}px`, "--a": `${a.toFixed(3)}rad` } as CSSProperties} />)}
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
    const onPerf = () => bump((x) => x + 1);
    window.addEventListener("hyax:setting", h);
    window.addEventListener(PERF_EVENT, onPerf);
    return () => {
      window.removeEventListener("hyax:setting", h);
      window.removeEventListener(PERF_EVENT, onPerf);
    };
  }, []);
  const flame = useRef<HTMLSpanElement>(null);
  const visible = useDecorationVisible(flame, active);
  const staticAura = !getSetting("aura_anim") || !getPerfEffects().aura;

  // Ауры-подарки повторяют форму и размер аватара: замеряем скругление и
  // ширину. Размер из пропса бывает примерным (в свёрнутом списке кнопка
  // тянется clamp(40px, 5vw, 52px)) — тогда огонь съезжал влево.
  const wrap = useRef<HTMLSpanElement>(null);
  const [ratio, setRatio] = useState(0.5);
  const [measured, setMeasured] = useState<number>();
  const gift = active && kind !== "classic";
  const findAvatar = () => wrap.current?.querySelector<HTMLElement>(":scope > :not(.aura-flame) .ui-avatar, :scope > .ui-avatar, :scope > :not(.aura-flame)");
  const measure = (avatar: HTMLElement) => {
    const width = avatar.offsetWidth;
    if (!width) return;
    const radius = getComputedStyle(avatar).borderTopLeftRadius;
    const px = radius.endsWith("%") ? parseFloat(radius) / 100 * width : parseFloat(radius);
    const next = Number.isFinite(px) ? Math.min(0.5, px / width) : 0.5;
    setRatio((prev) => Math.abs(prev - next) < 0.01 ? prev : next);
    setMeasured((prev) => prev !== undefined && Math.abs(prev - width) < 0.5 ? prev : width);
  };
  useLayoutEffect(() => {
    if (!gift) return;
    const avatar = findAvatar();
    if (avatar) measure(avatar);
  }, [gift, size]);
  useEffect(() => {
    const avatar = gift ? findAvatar() : undefined;
    if (!avatar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure(avatar));
    observer.observe(avatar);
    return () => observer.disconnect();
  }, [gift, children]);
  const shape = shapeOf(ratio);
  const giftSize = gift && measured ? measured : size;
  if (gift) Object.assign(style, { "--r": ratio.toFixed(3), "--s": `${giftSize}px` });

  const body = (
    <span ref={wrap} className={`aura-wrap aura-${kind} ${kind === "pixel_fire" && giftSize < 45 ? "pf-sm " : ""}${gift && shape !== "round" ? `av-${shape} ` : ""}${staticAura ? "aura-static " : ""}${className}`} style={style}>
      {active && (
        <span ref={flame} className="aura-flame" data-paused={!visible || undefined} aria-hidden>
          <AuraLayers style={kind} size={giftSize} ratio={ratio} />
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
