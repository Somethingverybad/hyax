import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";

/**
 * Салют в окне подарка: несколько взрывов над подарком, на каждый — виброотклик
 * (на телефоне — Haptics: крупный взрыв сильнее, мелкий мягче; в браузере на
 * Android — короткий толчок). «Уменьшить движение» — без салюта, один лёгкий толчок.
 * Холст поверх затемнения, под панелью подарка; нажатия проходят насквозь.
 */
const COLORS = ["#ffd54a", "#f472b6", "#7dd3fc", "#86efac", "#c4b5fd", "#fb923c", "#ffffff"];
const BURSTS = [ // когда (мс от открытия), где (доли экрана), размер
  { at: 250, x: 0.5, y: 0.22, big: true },
  { at: 700, x: 0.22, y: 0.3, big: false },
  { at: 1050, x: 0.78, y: 0.27, big: false },
  { at: 1550, x: 0.35, y: 0.16, big: true },
  { at: 1950, x: 0.68, y: 0.14, big: false },
  { at: 2500, x: 0.5, y: 0.3, big: true },
];

function buzz(big: boolean) {
  if (Capacitor.isNativePlatform()) {
    void import("@capacitor/haptics")
      .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: big ? ImpactStyle.Heavy : ImpactStyle.Medium }))
      .catch(() => {});
    return;
  }
  try { navigator.vibrate?.(big ? [40, 30, 20] : 25); } catch { /* нет вибрации */ }
}

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }

export default function GiftFireworks({ runKey }: { runKey: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { buzz(false); return; }
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
    };
    resize();
    window.addEventListener("resize", resize);
    let sparks: Spark[] = [];
    const timers: number[] = [];
    const boom = (b: (typeof BURSTS)[number]) => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const n = b.big ? 90 : 55, speed = b.big ? 5.2 : 3.8;
      const base = COLORS[Math.floor(Math.random() * COLORS.length)];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
        const v = speed * (0.55 + Math.random() * 0.45);
        sparks.push({ x: b.x * w, y: b.y * h, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0,
          max: 55 + Math.random() * 30, color: Math.random() < 0.7 ? base : COLORS[Math.floor(Math.random() * COLORS.length)],
          size: b.big ? 2.4 : 1.9 });
      }
      buzz(b.big);
    };
    for (const b of BURSTS) timers.push(window.setTimeout(() => boom(b), b.at));
    let raf = 0;
    const frame = () => {
      const w = canvas.width, h = canvas.height;
      // Шлейф: прошлый кадр гаснет, а не стирается сразу.
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      sparks = sparks.filter((s) => s.life < s.max);
      for (const s of sparks) {
        s.life++;
        s.vx *= 0.975; s.vy = s.vy * 0.975 + 0.06; // сопротивление и тяжесть
        s.x += s.vx; s.y += s.vy;
        const k = 1 - s.life / s.max;
        ctx.globalAlpha = Math.max(0, k);
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x * dpr, s.y * dpr, s.size * dpr * (0.6 + k * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    // Салют кончился — холст больше не крутим.
    const end = window.setTimeout(() => cancelAnimationFrame(raf), BURSTS[BURSTS.length - 1].at + 2200);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(end);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [runKey]);

  return <canvas ref={ref} aria-hidden className="cc-gift-fireworks" />;
}
