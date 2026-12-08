import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, Eye, X } from "lucide-react";
import { api, type StoryViews } from "@/api/client";
import { Aura } from "@/components/Aura";
import Identicon from "@/components/Identicon";
import PetSprite from "@/components/pets/PetSprite";
import { readCache } from "@/lib/session-cache";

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
const PROMO_STORY_SLUG = "wyx-premium-2026";
const WYX_CHANNEL_ID = "c6e7f716-fbf6-425e-89b9-7630f1b6c540";
const WYX_CHANNEL_AVATAR = "/media/messages/e6f9bb1c-fc76-42ed-93de-3aab68b97dc0.png";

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
    <div className="flex h-44 w-64 items-center justify-center gap-7" aria-hidden>
      <div className="flex flex-col items-center gap-3">
        <Aura active owner={{ aura_color: "#38bdf8", aura_style: "neon" }} size={68}>
          <span className="ui-avatar flex h-[68px] w-[68px] items-center justify-center rounded-full border border-sky-400/50 bg-slate-900 text-lg font-extrabold text-sky-200 shadow-inner">
            W
          </span>
        </Aura>
        <span className="text-[12px] font-bold text-sky-200">Неон</span>
      </div>
      <div className="flex flex-col items-center gap-3">
        <Aura active owner={{ aura_color: "#ff6a00", aura_style: "pixel_fire" }} size={68}>
          <span className="ui-avatar flex h-[68px] w-[68px] items-center justify-center rounded-full border border-orange-400/50 bg-stone-900 text-lg font-extrabold text-orange-200 shadow-inner">
            X
          </span>
        </Aura>
        <span className="text-[12px] font-bold text-orange-200">Пиксельное пламя</span>
      </div>
    </div>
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
      <rect x="64" y="156" width="112" height="22" rx="11" fill="#0f172a" opacity="0.9" stroke="#34d399" strokeWidth="1.2" />
      <text x="120" y="170" textAnchor="middle" fill="#a7f3d0" fontSize="10" fontWeight="700">Бупень VPN</text>
    </svg>
  );
}

function CardsAndStyleArt() {
  return (
    <svg viewBox="0 0 240 190" className="h-44 w-56 drop-shadow-[0_14px_28px_rgba(167,139,250,0.3)]" aria-hidden>
      <defs>
        <linearGradient id="card-holo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#c7f964" />
          <stop offset="48%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
        <linearGradient id="row-grad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      {/* Коллекционная карточка */}
      <g transform="rotate(-7 88 92)">
        <rect x="34" y="24" width="96" height="136" rx="16" fill="#0f172a" stroke="url(#card-holo)" strokeWidth="2.5" />
        <rect x="44" y="36" width="76" height="68" rx="10" fill="url(#card-holo)" opacity="0.25" />
        <polygon points="82,48 99,70 82,92 65,70" fill="url(#card-holo)" opacity="0.9" />
        <rect x="44" y="114" width="52" height="7" rx="3.5" fill="#ffffff" opacity="0.9" />
        <rect x="44" y="128" width="38" height="14" rx="7" fill="#c7f964" opacity="0.2" stroke="#c7f964" strokeWidth="1" />
        <text x="63" y="138" textAnchor="middle" fill="#ecfccb" fontSize="8.5" fontWeight="800">#001 / 100</text>
      </g>
      {/* Фон строки списка чатов */}
      <rect x="114" y="54" width="106" height="36" rx="12" fill="url(#row-grad)" opacity="0.92" />
      <circle cx="132" cy="72" r="10" fill="#ffffff" opacity="0.3" />
      <rect x="148" y="66" width="54" height="5" rx="2.5" fill="#ffffff" opacity="0.9" />
      <rect x="148" y="75" width="36" height="4" rx="2" fill="#ffffff" opacity="0.55" />

      <rect x="114" y="98" width="106" height="36" rx="12" fill="#0f172a" opacity="0.92" stroke="#38bdf8" strokeWidth="1.4" />
      <circle cx="132" cy="116" r="10" fill="#38bdf8" opacity="0.35" />
      <rect x="148" y="110" width="58" height="5" rx="2.5" fill="#e2e8f0" />
      <rect x="148" y="119" width="38" height="4" rx="2" fill="#94a3b8" />
    </svg>
  );
}

function KoshkozhenaAccountsArt() {
  return (
    <div className="flex h-44 w-64 items-center justify-center gap-4" aria-hidden>
      <div className="relative flex flex-col items-center">
        <div className="flex h-32 w-28 items-end justify-center rounded-3xl border border-emerald-300/35 bg-emerald-400/10 pb-2 shadow-inner">
          <PetSprite species="misa" pose="purr" scale={0.52} />
        </div>
        <span className="mt-1.5 text-[11px] font-bold text-emerald-200">Миса-Миса</span>
      </div>
      <div className="flex flex-col gap-2 rounded-2xl border border-lime-300/30 bg-slate-950/85 p-3">
        <div className="flex items-center gap-2">
          <span className="h-5 w-5 rounded-full bg-lime-300" />
          <span className="h-2 w-14 rounded-full bg-white/85" />
        </div>
        <div className="flex items-center gap-2">
          <span className="h-5 w-5 rounded-full bg-sky-400" />
          <span className="h-2 w-12 rounded-full bg-white/65" />
        </div>
        <div className="flex items-center gap-2">
          <span className="h-5 w-5 rounded-full bg-pink-400" />
          <span className="h-2 w-10 rounded-full bg-white/50" />
        </div>
        <span className="pt-1 text-center text-[10px] font-bold text-lime-200/80">Аккаунты</span>
      </div>
    </div>
  );
}

function FinalCtaArt() {
  return (
    <svg viewBox="0 0 240 150" className="h-20 w-36 drop-shadow-[0_12px_28px_rgba(199,249,100,0.3)]" aria-hidden>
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
    subtitle: "Сторис, новые ауры, доступ к VPN Бупень, кошкожена Миса-Миса и карточки в одной подписке.",
    bg: "radial-gradient(circle at 22% 18%, rgba(199,249,100,0.28), transparent 52%), radial-gradient(circle at 84% 78%, rgba(16,185,129,0.28), transparent 55%), linear-gradient(160deg, #0b1610 0%, #091318 55%, #07090f 100%)",
    glow: "rgba(199,249,100,0.22)",
    pills: ["Истории", "Новые ауры", "VPN Бупень", "Миса-Миса", "Карточки"],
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
    subtitle: "После покупки премиум-бот сам пришлёт ссылку на Бупень VPN — быстрый доступ без лишних настроек.",
    bg: "radial-gradient(circle at 50% 20%, rgba(52,211,153,0.28), transparent 55%), radial-gradient(circle at 80% 80%, rgba(14,165,233,0.24), transparent 55%), linear-gradient(160deg, #071b16 0%, #091724 55%, #06090e 100%)",
    glow: "rgba(52,211,153,0.24)",
    pills: ["Бупень VPN", "Ссылка от бота", "Быстрый старт"],
    art: VpnArt,
  },
  {
    id: "cards",
    badge: "КАРТОЧКИ И ОФОРМЛЕНИЕ",
    title: "Коллекционные карточки и стиль",
    subtitle: "Собирай редкие номерные карточки в профиле, ставь свои фоны строк чатов с кропом и видео-обои.",
    bg: "radial-gradient(circle at 25% 22%, rgba(236,72,153,0.26), transparent 52%), radial-gradient(circle at 80% 75%, rgba(99,102,241,0.3), transparent 55%), linear-gradient(160deg, #160d24 0%, #101126 55%, #080910 100%)",
    glow: "rgba(167,139,250,0.24)",
    pills: ["Коллекционные карточки", "Фоны строк + кроп", "Видео-обои"],
    art: CardsAndStyleArt,
  },
  {
    id: "pets",
    badge: "КОШКОЖЕНА И АККАУНТЫ",
    title: "Миса-Миса и мультиаккаунт",
    subtitle: "Даём эксклюзивную кошкожену Миса-Миса, а в дальнейшем появятся и другие редкие питомцы — плюс быстрое переключение между аккаунтами.",
    bg: "radial-gradient(circle at 78% 22%, rgba(110,231,183,0.26), transparent 52%), radial-gradient(circle at 20% 80%, rgba(251,191,36,0.22), transparent 55%), linear-gradient(160deg, #0b1b15 0%, #19150b 58%, #070a0c 100%)",
    glow: "rgba(110,231,183,0.22)",
    pills: ["Миса-Миса", "Будут новые питомцы", "Мультиаккаунт"],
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
      "Доступ к VPN Бупень (ссылку пришлёт бот)",
      "Миса-Миса, карточки, фоны и мультиаккаунт",
    ],
    art: FinalCtaArt,
  },
];

export default function PremiumStoriesViewer({ open, onClose, onComplete, onOpenPremium }: PremiumStoriesViewerProps) {
  const isAdmin = !!readCache<{ is_admin?: boolean }>("user")?.is_admin;
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [views, setViews] = useState<StoryViews | null>(null);
  const [viewsLoading, setViewsLoading] = useState(false);
  const dragY = useRef<number | null>(null);
  const [dragOffset, setDragOffset] = useState(0);

  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setElapsed(0);
    setPaused(false);
    setViewsOpen(false);
    setDragOffset(0);
    api.markPromoStoryViewed(PROMO_STORY_SLUG).catch(() => {});
    if (isAdmin) {
      setViewsLoading(true);
      api.getPromoStoryViews(PROMO_STORY_SLUG)
        .then(setViews)
        .catch(() => {})
        .finally(() => setViewsLoading(false));
    }
  }, [open, isAdmin]);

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
    if (!open || paused || viewsOpen) return;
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
  }, [open, paused, viewsOpen, index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (viewsOpen) setViewsOpen(false);
        else onClose();
      }
      else if (viewsOpen) return;
      else if (e.key === "ArrowLeft") goTo(index - 1);
      else if (e.key === "ArrowRight") goTo(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, viewsOpen, index, goTo, onClose]);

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
          if (viewsOpen) return;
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
          if (viewsOpen) return;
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
            <Identicon id={WYX_CHANNEL_ID} avatarUrl={WYX_CHANNEL_AVATAR} className="h-9 w-9 shrink-0 !rounded-full object-cover shadow-md" />
            <div>
              <div className="text-[14px] font-bold leading-tight text-white">WYX</div>
              <div className="text-[11px] font-medium text-white/65">Premium · {index + 1} / {SLIDES.length}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = !viewsOpen;
                  setViewsOpen(next);
                  if (next) {
                    setViewsLoading(true);
                    api.getPromoStoryViews(PROMO_STORY_SLUG)
                      .then(setViews)
                      .catch(() => {})
                      .finally(() => setViewsLoading(false));
                  }
                }}
                aria-label="Просмотры"
                className="flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[12px] font-semibold text-white backdrop-blur-md transition hover:bg-white/20"
              >
                <Eye size={15} />
                <span>{views?.count ?? "…"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onClose(); }}
              aria-label="Закрыть"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-md transition hover:bg-white/20"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Контент слайда */}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-between px-5 pt-2 pb-[max(20px,env(safe-area-inset-bottom))] text-center">
          <div className={`flex min-h-0 w-full flex-1 flex-col items-center justify-center overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${isLast ? "gap-2 py-1" : "gap-4"}`}>
            <div
              className={`flex shrink-0 items-center justify-center rounded-3xl ${isLast ? "p-1" : "p-3"}`}
              style={{ boxShadow: `0 0 60px ${slide.glow}` }}
            >
              <Art />
            </div>

            <span className="shrink-0 rounded-full border border-lime-300/35 bg-lime-300/15 px-3 py-1 text-[11px] font-bold tracking-wider text-lime-200">
              {slide.badge}
            </span>

            <h2 className={`shrink-0 font-extrabold leading-tight text-white ${isLast ? "text-[21px]" : "text-[24px]"}`}>{slide.title}</h2>
            <p className={`max-w-[320px] shrink-0 text-white/80 ${isLast ? "text-[13.5px] leading-snug" : "text-[14.5px] leading-relaxed"}`}>{slide.subtitle}</p>

            {isLast ? (
              <ul className="mt-0.5 flex w-full max-w-[320px] shrink-0 flex-col gap-1.5 text-left">
                {slide.pills.map((item) => (
                  <li key={item} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-[12.5px] font-medium text-white/90">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-lime-300/20 text-lime-300">
                      <Check size={11} strokeWidth={2.6} />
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

          <div className="flex w-full max-w-[320px] shrink-0 justify-center pt-3">
            {isLast ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onComplete();
                  onOpenPremium();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-lime-300 via-emerald-300 to-teal-300 px-5 py-3.5 text-[15px] font-bold text-zinc-950 shadow-[0_10px_28px_rgba(199,249,100,0.35)] transition active:scale-[0.98]"
              >
                <span>Оформить WYX Premium</span>
                <ArrowRight size={18} strokeWidth={2.4} />
              </button>
            ) : (
              <div className="text-[11.5px] text-white/45">
                Нажмите справа, чтобы продолжить
              </div>
            )}
          </div>
        </div>

        {isAdmin && viewsOpen && (
          <div
            className="absolute inset-0 z-30 flex flex-col justify-end bg-black/60 backdrop-blur-sm"
            onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) setViewsOpen(false); }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            <div className="flex max-h-[70%] flex-col rounded-t-3xl border-t border-white/15 bg-zinc-950/95 px-4 pt-4 pb-[max(20px,env(safe-area-inset-bottom))] text-white shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[15px] font-bold">
                  <Eye size={17} className="text-lime-300" />
                  <span>Просмотры · {views?.count ?? 0}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setViewsOpen(false)}
                  aria-label="Закрыть просмотры"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/20"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
                {viewsLoading && !views ? (
                  <p className="py-6 text-center text-[13px] text-white/60">Загрузка…</p>
                ) : !views || views.viewers.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-white/60">Пока никто не посмотрел</p>
                ) : (
                  views.viewers.map((viewer) => (
                    <div key={viewer.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5">
                      <Identicon id={viewer.id} avatarUrl={viewer.avatar_url || undefined} className="h-9 w-9 shrink-0 !rounded-full object-cover" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-semibold text-white">{viewer.username}</div>
                      </div>
                      <time className="shrink-0 text-[11.5px] text-white/55" dateTime={viewer.viewed_at}>
                        {new Date(viewer.viewed_at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                      </time>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
