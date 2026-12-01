import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { getSetting } from "@/lib/settings";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import spiritFrames from "@/assets/aura/spirit-flame.json";
import spiritSheetUrl from "@/assets/aura/spirit-flame.png";

/**
 * Аура — свечение вокруг аватара, пока человек в сети (как статусы ICQ).
 * Заменяет зелёную точку «в сети»: нет свечения — человек не в сети.
 *
 * Цвет и значение задаёт сам человек (Профиль → Аура). Без своей ауры
 * светится цветом по умолчанию и без подписи. Значение видно при наведении
 * на аватар (десктоп) и в карточке профиля (телефон — по тапу на аватар).
 *
 * Пламя — чистый CSS (index.css, .aura-*): слои крутятся и «дышат» через
 * transform/opacity, размытие считается один раз — списки с десятками
 * аватаров не тормозят. При «уменьшить движение» в системе пламя стоит.
 */
export const DEFAULT_AURA = "#35d07f";
export type AuraStyle = "classic" | "pixel" | "pixel_spark";

let spiritImage: Promise<HTMLImageElement> | null = null;
function getSpiritImage() {
  if (!spiritImage) {
    spiritImage = new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = spiritSheetUrl;
    });
  }
  return spiritImage;
}

function hueOf(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return 180;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!d) return 180;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function PixelFire({ color, size, still }: { color: string; size: number; still: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let cancelled = false;
    let visible = true;
    let raf = 0;
    let lastFrame = -1;
    const observer = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    }) : null;
    observer?.observe(canvas);
    const draw = (image: HTMLImageElement, frameIndex: number) => {
      const frame = spiritFrames.frames[frameIndex].frame;
      const s = size;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      // Один широкий язык пламени. У исходного спрайта яркая часть очень
      // узкая: берём центральные 44 px и растягиваем вокруг круглого аватара.
      ctx.drawImage(image, frame.x + 18, frame.y, 44, frame.h,
        .2 * s, -.4 * s, 2.6 * s, 2.3 * s);
      // Убираем видимую вертикальную границу кропа, сохраняя весь яркий край.
      ctx.globalCompositeOperation = "destination-in";
      const fade = ctx.createLinearGradient(0, 0, canvas.width, 0);
      fade.addColorStop(0, "transparent");
      fade.addColorStop(.15, "black");
      fade.addColorStop(.85, "black");
      fade.addColorStop(1, "transparent");
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
    };
    void getSpiritImage().then((image) => {
      if (cancelled) return;
      const animate = !still && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const tick = (now: number) => {
        if (cancelled) return;
        const frame = animate ? Math.floor(now / 33.333) % spiritFrames.frames.length : 0;
        if (visible && frame !== lastFrame) { draw(image, frame); lastFrame = frame; }
        if (animate) raf = requestAnimationFrame(tick);
      };
      tick(performance.now());
    }).catch(() => { /* без атласа аватар остаётся видимым */ });
    return () => { cancelled = true; cancelAnimationFrame(raf); observer?.disconnect(); };
  }, [size, still]);
  const hue = hueOf(color);
  return (
    <canvas ref={canvasRef} className="aura-pixel-fire" width={Math.round(size * 3)} height={Math.round(size * 2)}
      style={{ filter: `hue-rotate(${hue - 180}deg)` }} aria-hidden />
  );
}

const DOOM_GRID = 32;
const DOOM_HEAT = 36;

function firePalette(hex: string) {
  const rgb = /^#[0-9a-f]{6}$/i.test(hex)
    ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) : [53, 208, 127];
  return Array.from({ length: DOOM_HEAT + 1 }, (_, heat) => {
    if (heat < 3) return "transparent";
    const t = heat / DOOM_HEAT;
    const base = t < .45 ? rgb.map((v) => v * (t / .45))
      : rgb.map((v) => v + (255 - v) * Math.pow((t - .45) / .55, 1.5));
    return `rgba(${base.map(Math.round).join(",")},${Math.min(1, (t - .05) * 2.2)})`;
  });
}

function DoomFire({ color, size, still }: { color: string; size: number; still: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const palette = firePalette(color);
    let heat = new Uint8Array(DOOM_GRID * DOOM_GRID);
    let raf = 0;
    let visible = true;
    let last = 0;
    const observer = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    }) : null;
    observer?.observe(canvas);
    const step = () => {
      const next = new Uint8Array(heat.length);
      for (let x = 0; x < DOOM_GRID; x++) {
        const edge = Math.abs((x + .5) / DOOM_GRID - .5) * 2;
        next[(DOOM_GRID - 1) * DOOM_GRID + x] = edge > .94 ? 0 : Math.round(DOOM_HEAT * (1 - edge * edge * .38));
      }
      for (let y = DOOM_GRID - 2; y >= 0; y--) {
        for (let x = 0; x < DOOM_GRID; x++) {
          const edge = Math.abs((x + .5) / DOOM_GRID - .5) * 2;
          const below = Math.max(
            heat[(y + 1) * DOOM_GRID + x],
            heat[(y + 1) * DOOM_GRID + Math.max(0, x - 1)] - 2,
            heat[(y + 1) * DOOM_GRID + Math.min(DOOM_GRID - 1, x + 1)] - 2,
          );
          const decay = Math.floor(Math.random() * (2.1 + edge * 2.4)) + (y < 6 ? 2 : 0);
          next[y * DOOM_GRID + x] = Math.max(0, below - decay);
        }
      }
      heat = next;
    };
    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const cellX = canvas.width / DOOM_GRID;
      const cellY = canvas.height / DOOM_GRID;
      for (let y = 0; y < DOOM_GRID; y++) {
        for (let x = 0; x < DOOM_GRID; x++) {
          const value = heat[y * DOOM_GRID + x];
          if (value < 3) continue;
          ctx.fillStyle = palette[value];
          ctx.fillRect(Math.floor(x * cellX), Math.floor(y * cellY), Math.ceil(cellX + .5), Math.ceil(cellY + .5));
        }
      }
    };
    // Сразу показываем сформировавшееся пламя, не ждём роста снизу.
    for (let i = 0; i < DOOM_GRID; i++) step();
    render();
    const animate = !still && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate) {
      const tick = (now: number) => {
        if (now - last >= 62.5) {
          if (visible) { step(); render(); }
          last = now;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
    return () => { cancelAnimationFrame(raf); observer?.disconnect(); };
  }, [color, size, still]);
  return <canvas ref={canvasRef} className="aura-doom-fire" width={Math.round(size * 1.3)} height={Math.round(size * 1.45)} aria-hidden />;
}

export const AURA_SWATCHES = [
  "#ff6a00", "#ff2d2d", "#ff3fa4", "#b44dff", "#5b6cff", "#1fb6ff",
  "#00e0c6", "#35d07f", "#b8f000", "#ffd400", "#ffffff", "#ffb37a",
];

export interface AuraOwner {
  aura_color?: string | null;
  aura_text?: string | null;
  aura_style?: AuraStyle | null;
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
  const auraStyle = owner?.aura_style === "pixel" || owner?.aura_style === "pixel_spark" ? owner.aura_style : "classic";
  const style = {
    "--aura": color,
    // Маленьким аватарам — меньше размытия: иначе языки сливаются в ровный ореол.
    "--aura-blur": `${Math.max(1, Math.round(size * (size < 60 ? 0.03 : 0.045) * 10) / 10)}px`,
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
    <span className={`aura-wrap ${auraStyle !== "classic" ? "aura-wrap--pixel " : ""}${staticAura ? "aura-static " : ""}${className}`} style={style}>
      {active && (
        auraStyle === "classic" ? (
          <span className="aura-flame" aria-hidden>
            <span className="aura-tongues" />
            <span className="aura-tongues aura-tongues-2" />
            <span className="aura-rise" />
            <span className="aura-core" />
          </span>
        ) : auraStyle === "pixel" ? (
          <PixelFire color={color} size={size} still={staticAura} />
        ) : (
          <DoomFire color={color} size={size} still={staticAura} />
        )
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
