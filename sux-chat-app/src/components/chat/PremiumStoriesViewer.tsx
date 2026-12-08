import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, Sparkles, X } from "lucide-react";

type PremiumStoriesViewerProps = {
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
  onOpenPremium: () => void;
};

type Slide = {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  bg: string;
  glow: string;
  pills: string[];
  art: () => ReactNode;
};

const SLIDE_MS = 6000;

function HeroArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-44 w-56 drop-shadow-[0_14px_32px_rgba(199,249,100,0.28)]" aria-hidden>
      <defs>
        <linearGradient id="wp-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#c7f964" />
          <stop offset="55%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id="wp-gem" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ecfccb" />
          <stop offset="50%" stopColor="#c7f964" />
          <stop offset="100%" stopColor="#10b981" />
        </linearGradient>
      </defs>
      <circle cx="120" cy="95" r="76" fill="none" stroke="url(#wp-ring)" strokeWidth="2.5" strokeDasharray="8 6" opacity="0.55" />
      <circle cx="120" cy="95" r="58" fill="rgba(199,249,100,0.08)" stroke="url(#wp-ring)" strokeWidth="2" />
      <polygon points="120,42 162,78 146,136 94,136 78,78" fill="url(#wp-gem)" opacity="0.95" />
      <polygon points="120,42 162,78 120,96 78,78" fill="#ffffff" opacity="0.32" />
      <polygon points="120,96 162,78 146,136 120,136" fill="#064e3b" opacity="0.18" />
      <path d="M52 52 L56 62 L66 66 L56 70 L52 80 L48 70 L38 66 L48 62 Z" fill="#c7f964" />
      <path d="M188 112 L191 120 L199 123 L191 126 L188 134 L185 126 L177 123 L185 120 Z" fill="#38bdf8" />
      <circle cx="186" cy="54" r="4" fill="#c7f964" opacity="0.85" />
      <circle cx="56" cy="136" r="3.5" fill="#34d399" opacity="0.8" />
    </svg>
  );
}

function StoriesArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-44 w-56 drop-shadow-[0_14px_28px_rgba(56,189,248,0.28)]" aria-hidden>
      <defs>
        <linearGradient id="st-card" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
        <linearGradient id="st-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#c7f964" />
        </linearGradient>
      </defs>
      <rect x="64" y="16" width="112" height="158" rx="22" fill="url(#st-card)" stroke="url(#st-ring)" strokeWidth="2.5" />
      <rect x="76" y="26" width="26" height="3" rx="1.5" fill="#c7f964" />
      <rect x="106" y="26" width="26" height="3" rx="1.5" fill="#ffffff" opacity="0.45" />
      <rect x="136" y="26" width="26" height="3" rx="1.5" fill="#ffffff" opacity="0.25" />
      <circle cx="120" cy="84" r="28" fill="#38bdf8" opacity="0.22" />
      <polygon points="113,72 135,84 113,96" fill="#c7f964" />
      <rect x="78" y="122" width="84" height="22" rx="11" fill="#c7f964" opacity="0.16" stroke="#c7f964" strokeWidth="1.2" />
      <text x="120" y="137" textAnchor="middle" fill="#ecfccb" fontSize="10" fontWeight="700">@wyx · стикеры</text>
      <circle cx="46" cy="70" r="14" fill="#c7f964" opacity="0.18" stroke="#c7f964" strokeWidth="1.5" />
      <path d="M40 70 L52 70 M46 64 L46 76" stroke="#c7f964" strokeWidth="2" strokeLinecap="round" />
      <circle cx="195" cy="116" r="13" fill="#38bdf8" opacity="0.2" stroke="#38bdf8" strokeWidth="1.5" />
      <path d="M190 116 L194 120 L201 112" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AurasArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-44 w-56 drop-shadow-[0_14px_28px_rgba(0,224,198,0.28)]" aria-hidden>
      <defs>
        <linearGradient id="au-neon" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#00f5d4" />
          <stop offset="50%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#a855f7" />
        </linearGradient>
      </defs>
      {/* Левый аватар: Неон */}
      <circle cx="70" cy="84" r="38" fill="none" stroke="url(#au-neon)" strokeWidth="5" opacity="0.4" />
      <circle cx="70" cy="84" r="34" fill="none" stroke="url(#au-neon)" strokeWidth="2.5" />
      <circle cx="70" cy="84" r="24" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
      <circle cx="70" cy="78" r="7" fill="#a5f3fc" />
      <path d="M56 98 Q70 88 84 98" fill="none" stroke="#a5f3fc" strokeWidth="3.5" strokeLinecap="round" />
      <text x="70" y="142" textAnchor="middle" fill="#a5f3fc" fontSize="11" fontWeight="700">Неон</text>

      {/* Правый аватар: Пиксельное пламя */}
      <rect x="132" y="42" width="12" height="12" rx="2" fill="#ff2d2d" opacity="0.7" />
      <rect x="150" y="34" width="12" height="12" rx="2" fill="#ff6a00" opacity="0.85" />
      <rect x="168" y="30" width="12" height="12" rx="2" fill="#ffd400" opacity="0.9" />
      <rect x="186" y="40" width="12" height="12" rx="2" fill="#ff6a00" opacity="0.8" />
      <rect x="196" y="56" width="12" height="12" rx="2" fill="#ff2d2d" opacity="0.75" />
      <rect x="128" y="60" width="12" height="12" rx="2" fill="#ff6a00" opacity="0.85" />
      <rect x="130" y="96" width="10" height="10" rx="2" fill="#ff6a00" opacity="0.7" />
      <rect x="194" y="96" width="10" height="10" rx="2" fill="#ffd400" opacity="0.75" />
      <circle cx="168" cy="84" r="30" fill="#ff6a00" opacity="0.22" />
      <circle cx="168" cy="84" r="24" fill="#1c1917" stroke="#fb923c" strokeWidth="1.8" />
      <circle cx="168" cy="78" r="7" fill="#fed7aa" />
      <path d="M154 98 Q168 88 182 98" fill="none" stroke="#fed7aa" strokeWidth="3.5" strokeLinecap="round" />
      <text x="168" y="142" textAnchor="middle" fill="#fdba74" fontSize="11" fontWeight="700">Пиксельное пламя</text>
    </svg>
  );
}

function VpnArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-44 w-56 drop-shadow-[0_14px_28px_rgba(52,211,153,0.28)]" aria-hidden>
      <defs>
        <linearGradient id="vpn-shield" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="55%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#0ea5e9" />
        </linearGradient>
      </defs>
      <circle cx="120" cy="84" r="58" fill="rgba(52,211,153,0.09)" stroke="#34d399" strokeWidth="1.5" strokeDasharray="5 5" />
      <path d="M120 26 L168 46 V86 C168 118 147 142 120 152 C93 142 72 118 72 86 V46 Z" fill="url(#vpn-shield)" opacity="0.92" />
      <path d="M120 34 L160 51 V86 C160 112 143 133 120 142 Z" fill="#ffffff" opacity="0.16" />
      <circle cx="120" cy="86" r="18" fill="none" stroke="#06281e" strokeWidth="2.5" />
      <ellipse cx="120" cy="86" rx="8" ry="18" fill="none" stroke="#06281e" strokeWidth="2" />
      <line x1="102" y1="86" x2="138" y2="86" stroke="#06281e" strokeWidth="2" />
      <rect x="52" y="156" width="136" height="22" rx="11" fill="#0f172a" opacity="0.9" stroke="#34d399" strokeWidth="1.2" />
      <text x="120" y="170" textAnchor="middle" fill="#a7f3d0" fontSize="10" fontWeight="700">nemilf.hyax.ru/bypen</text>
    </svg>
  );
}

function StyleArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-44 w-56 drop-shadow-[0_14px_28px_rgba(167,139,250,0.3)]" aria-hidden>
      <defs>
        <linearGradient id="sty-bg1" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
        <linearGradient id="sty-bg2" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#0ea5e9" />
          <stop offset="100%" stopColor="#10b981" />
        </linearGradient>
      </defs>
      <rect x="34" y="28" width="172" height="44" rx="14" fill="url(#sty-bg1)" opacity="0.92" />
      <circle cx="58" cy="50" r="13" fill="#ffffff" opacity="0.28" />
      <rect x="78" y="42" width="74" height="7" rx="3.5" fill="#ffffff" opacity="0.9" />
      <rect x="78" y="54" width="48" height="5" rx="2.5" fill="#ffffff" opacity="0.55" />

      <rect x="34" y="82" width="172" height="44" rx="14" fill="url(#sty-bg2)" opacity="0.92" />
      <circle cx="58" cy="104" r="13" fill="#ffffff" opacity="0.28" />
      <rect x="78" y="96" width="82" height="7" rx="3.5" fill="#ffffff" opacity="0.9" />
      <rect x="78" y="108" width="56" height="5" rx="2.5" fill="#ffffff" opacity="0.55" />

      <rect x="52" y="138" width="136" height="32" rx="16" fill="#0f172a" opacity="0.88" stroke="#c7f964" strokeWidth="1.5" />
      <circle cx="76" cy="154" r="7" fill="#c7f964" />
      <circle cx="96" cy="154" r="7" fill="#f472b6" />
      <circle cx="116" cy="154" r="7" fill="#38bdf8" />
      <text x="152" y="158" textAnchor="middle" fill="#e2e8f0" fontSize="10" fontWeight="700">кроп + GIF</text>
    </svg>
  );
}

function KoshkozhenaAccountsArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-44 w-56 drop-shadow-[0_14px_28px_rgba(251,191,36,0.25)]" aria-hidden>
      {/* Кошкожена с мятными волосами и кошачьими ушками */}
      <circle cx="84" cy="96" r="46" fill="#6ee7b7" opacity="0.14" stroke="#6ee7b7" strokeWidth="1.8" />
      {/* Ушки */}
      <polygon points="56,74 64,44 79,64" fill="#6ee7b7" />
      <polygon points="61,70 66,52 74,64" fill="#fbcfe8" />
      <polygon points="112,74 104,44 89,64" fill="#6ee7b7" />
      <polygon points="107,70 102,52 94,64" fill="#fbcfe8" />
      {/* Волосы и лицо */}
      <circle cx="84" cy="88" r="25" fill="#6ee7b7" />
      <circle cx="84" cy="92" r="20" fill="#fef3c7" />
      <path d="M64 84 Q84 72 104 84" fill="#6ee7b7" />
      <circle cx="76" cy="92" r="3" fill="#1e293b" />
      <circle cx="92" cy="92" r="3" fill="#1e293b" />
      <circle cx="70" cy="98" r="3" fill="#fda4af" opacity="0.65" />
      <circle cx="98" cy="98" r="3" fill="#fda4af" opacity="0.65" />
      <path d="M80 100 Q84 104 88 100" fill="none" stroke="#1e293b" strokeWidth="1.8" strokeLinecap="round" />
      {/* Кремовое худи */}
      <path d="M64 114 Q84 106 104 114 L108 134 H60 Z" fill="#fef9c3" />

      {/* Переключатель аккаунтов */}
      <rect x="136" y="48" width="76" height="94" rx="18" fill="#0f172a" opacity="0.88" stroke="#c7f964" strokeWidth="1.8" />
      <circle cx="156" cy="74" r="9" fill="#c7f964" />
      <rect x="171" y="70" width="30" height="6" rx="3" fill="#ffffff" opacity="0.88" />
      <circle cx="156" cy="100" r="9" fill="#38bdf8" />
      <rect x="171" y="96" width="26" height="6" rx="3" fill="#ffffff" opacity="0.7" />
      <circle cx="156" cy="126" r="9" fill="#f472b6" />
      <rect x="171" y="122" width="22" height="6" rx="3" fill="#ffffff" opacity="0.55" />
    </svg>
  );
}

function FinalCtaArt() {
  return (
    <svg viewBox="0 0 240 150" className="h-32 w-52 drop-shadow-[0_12px_28px_rgba(199,249,100,0.3)]" aria-hidden>
      <defs>
        <linearGradient id="cta-crown" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ecfccb" />
          <stop offset="50%" stopColor="#c7f964" />
          <stop offset="100%" stopColor="#10b981" />
        </linearGradient>
      </defs>
      <circle cx="120" cy="75" r="58" fill="rgba(199,249,100,0.12)" stroke="#c7f964" strokeWidth="1.8" strokeDasharray="6 5" />
      <path d="M76 96 L84 52 L106 72 L120 42 L134 72 L156 52 L164 96 Z" fill="url(#cta-crown)" />
      <rect x="76" y="102" width="88" height="10" rx="5" fill="#c7f964" />
    </svg>
  );
}

const SLIDES: Slide[] = [
  {
    id: "intro",
    badge: "WYX PREMIUM",
    title: "Больше свободы в WYX",
    subtitle: "Сторис, новые ауры, доступ к VPN Бупень, кошкожена и мультиаккаунт в одной подписке.",
    bg: "radial-gradient(circle at 22% 18%, rgba(199,249,100,0.28), transparent 52%), radial-gradient(circle at 84% 78%, rgba(16,185,129,0.28), transparent 55%), linear-gradient(160deg, #0b1610 0%, #091318 55%, #07090f 100%)",
    glow: "rgba(199,249,100,0.22)",
    pills: ["Истории", "Новые ауры", "VPN Бупень", "Кошкожена"],
    art: HeroArt,
  },
  {
    id: "stories",
    badge: "ИСТОРИИ И СТИКЕРЫ",
    title: "Публикуй сторис",
    subtitle: "Делись фото и видео, добавляй анимированные стикеры, упоминания друзей и настраивай видимость.",
    bg: "radial-gradient(circle at 75% 20%, rgba(56,189,248,0.3), transparent 55%), radial-gradient(circle at 20% 80%, rgba(199,249,100,0.2), transparent 52%), linear-gradient(160deg, #091522 0%, #0b1e28 55%, #070b12 100%)",
    glow: "rgba(56,189,248,0.22)",
    pills: ["Фото и видео", "Стикеры в кадрах", "Упоминания @"],
    art: StoriesArt,
  },
  {
    id: "auras",
    badge: "НОВЫЕ АУРЫ",
    title: "Эксклюзивные ауры",
    subtitle: "Кроме обычного пламени открываются подарочные стили свечения: «Неон» и «Пиксельное пламя».",
    bg: "radial-gradient(circle at 24% 24%, rgba(56,189,248,0.26), transparent 52%), radial-gradient(circle at 80% 76%, rgba(255,106,0,0.26), transparent 55%), linear-gradient(160deg, #091722 0%, #1a110b 55%, #07090f 100%)",
    glow: "rgba(0,224,198,0.22)",
    pills: ["Неон", "Пиксельное пламя", "Любой цвет"],
    art: AurasArt,
  },
  {
    id: "vpn",
    badge: "VPN ДОСТУП",
    title: "Доступ к VPN — Бупень",
    subtitle: "После покупки премиум-бот сразу пришлёт ссылку на Бупень (nemilf.hyax.ru/bypen) — быстрый доступ без лишних настроек.",
    bg: "radial-gradient(circle at 50% 20%, rgba(52,211,153,0.28), transparent 55%), radial-gradient(circle at 80% 80%, rgba(14,165,233,0.24), transparent 55%), linear-gradient(160deg, #071b16 0%, #091724 55%, #06090e 100%)",
    glow: "rgba(52,211,153,0.24)",
    pills: ["Бупень VPN", "Ссылка от бота", "nemilf.hyax.ru/bypen"],
    art: VpnArt,
  },
  {
    id: "style",
    badge: "ВИЗУАЛЬНЫЙ СТИЛЬ",
    title: "Фоны в списке чатов",
    subtitle: "Ставь свои картинки с кропом или готовые фоны для строк списка чатов, анимированные обои и кастомные темы.",
    bg: "radial-gradient(circle at 25% 22%, rgba(236,72,153,0.26), transparent 52%), radial-gradient(circle at 80% 75%, rgba(99,102,241,0.3), transparent 55%), linear-gradient(160deg, #160d24 0%, #101126 55%, #080910 100%)",
    glow: "rgba(167,139,250,0.24)",
    pills: ["Фоны строк + кроп", "Видео-обои", "Свои темы"],
    art: StyleArt,
  },
  {
    id: "pets",
    badge: "КОШКОЖЕНА И АККАУНТЫ",
    title: "Кошкожена и мультиаккаунт",
    subtitle: "Даём эксклюзивную кошкожену, а в дальнейшем появятся и другие редкие питомцы — плюс быстрое переключение между аккаунтами.",
    bg: "radial-gradient(circle at 78% 22%, rgba(110,231,183,0.26), transparent 52%), radial-gradient(circle at 20% 80%, rgba(251,191,36,0.22), transparent 55%), linear-gradient(160deg, #0b1b15 0%, #19150b 58%, #070a0c 100%)",
    glow: "rgba(110,231,183,0.22)",
    pills: ["Эксклюзив кошкожена", "Будут новые питомцы", "Несколько аккаунтов"],
    art: KoshkozhenaAccountsArt,
  },
  {
    id: "cta",
    badge: "ПОДКЛЮЧИТЬ",
    title: "Готов перейти на Premium?",
    subtitle: "Поддержка проекта, ранний доступ к новым фичам и все возможности WYX без ограничений.",
    bg: "radial-gradient(circle at 50% 18%, rgba(199,249,100,0.34), transparent 54%), radial-gradient(circle at 80% 84%, rgba(16,185,129,0.26), transparent 55%), linear-gradient(160deg, #101b0b 0%, #0a1714 55%, #07090d 100%)",
    glow: "rgba(199,249,100,0.28)",
    pills: [
      "Сторис с фото, видео и стикерами",
      "Ауры «Неон» и «Пиксельное пламя»",
      "VPN Бупень (nemilf.hyax.ru/bypen)",
      "Кошкожена, фоны чатов и мультиаккаунт",
    ],
    art: FinalCtaArt,
  },
];

export default function PremiumStoriesViewer({ open, onClose, onComplete, onOpenPremium }: PremiumStoriesViewerProps) {
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const dragY = useRef<number | null>(null);
  const [dragOffset, setDragOffset] = useState(0);

  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setElapsed(0);
    setPaused(false);
    setDragOffset(0);
  }, [open]);

  const goTo = useCallback((nextIdx: number) => {
    if (nextIdx < 0) {
      setElapsed(0);
      return;
    }
    if (nextIdx >= SLIDES.length) {
      onComplete();
      onClose();
      return;
    }
    setIndex(nextIdx);
    setElapsed(0);
  }, [onClose, onComplete]);

  useEffect(() => {
    if (open && index === SLIDES.length - 1) onComplete();
  }, [open, index, onComplete]);

  useEffect(() => {
    if (!open || paused) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      setElapsed((prev) => {
        const next = prev + dt;
        if (next >= SLIDE_MS) {
          if (index >= SLIDES.length - 1) return SLIDE_MS;
          setIndex((i) => Math.min(SLIDES.length - 1, i + 1));
          return 0;
        }
        return next;
      });
    }, 50);
    return () => window.clearInterval(id);
  }, [open, paused, index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") goTo(index - 1);
      else if (e.key === "ArrowRight") goTo(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, index, goTo, onClose]);

  if (!open) return null;

  const slide = SLIDES[index];
  const isLast = index === SLIDES.length - 1;
  const Art = slide.art;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/95 select-none"
      role="dialog"
      aria-modal="true"
      aria-label="WYX Premium"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="relative flex h-full w-full flex-col overflow-hidden sm:h-[min(86vh,760px)] sm:w-[min(92vw,420px)] sm:rounded-[28px] sm:border sm:border-white/10 sm:shadow-2xl"
        style={{
          background: slide.bg,
          transform: dragOffset > 0 ? `translateY(${dragOffset}px)` : undefined,
          transition: dragOffset > 0 ? "none" : "transform 200ms ease",
        }}
        onPointerDown={(e) => {
          dragY.current = e.clientY;
          setPaused(true);
        }}
        onPointerMove={(e) => {
          if (dragY.current === null) return;
          const dy = Math.max(0, e.clientY - dragY.current);
          setDragOffset(dy);
        }}
        onPointerUp={(e) => {
          setPaused(false);
          const dy = dragY.current !== null ? e.clientY - dragY.current : 0;
          dragY.current = null;
          setDragOffset(0);
          if (dy > 90) {
            onClose();
            return;
          }
          if (Math.abs(dy) > 12) return;
          const target = e.target as HTMLElement;
          if (target.closest("button")) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = e.clientX - rect.left;
          if (relX < rect.width * 0.35) goTo(index - 1);
          else if (!isLast) goTo(index + 1);
        }}
        onPointerCancel={() => {
          dragY.current = null;
          setDragOffset(0);
          setPaused(false);
        }}
      >
        {/* Полоски прогресса */}
        <div className="relative z-10 flex gap-1.5 px-3.5 pt-[max(14px,env(safe-area-inset-top))]">
          {SLIDES.map((s, i) => {
            const pct = i < index ? 100 : i > index ? 0 : Math.min(100, (elapsed / SLIDE_MS) * 100);
            return (
              <div key={s.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/25">
                <div className="h-full rounded-full bg-white transition-[width] duration-75 ease-linear" style={{ width: `${pct}%` }} />
              </div>
            );
          })}
        </div>

        {/* Шапка */}
        <div className="relative z-10 flex items-center justify-between px-4 pt-3 pb-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-lime-300 via-emerald-400 to-cyan-400 text-zinc-950 shadow-md">
              <Sparkles size={18} strokeWidth={2.3} />
            </span>
            <div>
              <div className="text-[14px] font-bold leading-tight text-white">WYX Premium</div>
              <div className="text-[11px] font-medium text-white/65">{index + 1} / {SLIDES.length}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            aria-label="Закрыть"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-md transition hover:bg-white/20"
          >
            <X size={18} />
          </button>
        </div>

        {/* Контент слайда */}
        <div className="relative z-10 flex flex-1 flex-col items-center justify-between px-6 pt-3 pb-[max(26px,env(safe-area-inset-bottom))] text-center">
          <div className="flex flex-1 flex-col items-center justify-center gap-4">
            <div
              className="flex items-center justify-center rounded-3xl p-3"
              style={{ boxShadow: `0 0 60px ${slide.glow}` }}
            >
              <Art />
            </div>

            <span className="rounded-full border border-lime-300/35 bg-lime-300/15 px-3 py-1 text-[11px] font-bold tracking-wider text-lime-200">
              {slide.badge}
            </span>

            <h2 className="text-[24px] font-extrabold leading-tight text-white">{slide.title}</h2>
            <p className="max-w-[320px] text-[14.5px] leading-relaxed text-white/80">{slide.subtitle}</p>

            {isLast ? (
              <ul className="mt-1 flex w-full max-w-[320px] flex-col gap-2 text-left">
                {slide.pills.map((item) => (
                  <li key={item} className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-[13.5px] font-medium text-white/90">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lime-300/20 text-lime-300">
                      <Check size={13} strokeWidth={2.6} />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-1 flex flex-wrap justify-center gap-2">
                {slide.pills.map((pill) => (
                  <span key={pill} className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[12px] font-semibold text-white/90 backdrop-blur-sm">
                    {pill}
                  </span>
                ))}
              </div>
            )}
          </div>

          {isLast ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onComplete();
                onOpenPremium();
              }}
              className="mt-4 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-lime-300 via-emerald-300 to-teal-300 px-5 py-3.5 text-[15px] font-bold text-zinc-950 shadow-[0_10px_28px_rgba(199,249,100,0.35)] transition active:scale-[0.98]"
            >
              <span>Оформить WYX Premium</span>
              <ArrowRight size={18} strokeWidth={2.4} />
            </button>
          ) : (
            <div className="mt-2 text-[11.5px] text-white/45">
              Нажмите справа, чтобы продолжить
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
