import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Eye, X } from "lucide-react";
import { api, type StoryViews } from "@/api/client";
import Identicon from "@/components/Identicon";
import PzdCoin from "@/components/PzdCoin";
import { t } from "@/lib/i18n";
import { usePerfEffects } from "@/lib/perf";
import { readCache } from "@/lib/session-cache";

type NewFeaturesStoriesViewerProps = {
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
  onNavigate: (path: string) => void;
};

type Slide = {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  bg: string;
  glow: string;
  pills: string[];
  ctaLabel: string;
  ctaPath: string;
  ctaGrad: string;
  art: (motion: boolean) => ReactNode;
};

const SLIDE_MS = 6000;
export const NEW_FEATURES_STORY_SLUG = "wyx-features-dec2026";
const WYX_CHANNEL_ID = "c6e7f716-fbf6-425e-89b9-7630f1b6c540";
const WYX_CHANNEL_AVATAR = "/media/messages/e6f9bb1c-fc76-42ed-93de-3aab68b97dc0.png";

function RoomsCinemaArt(motion: boolean) {
  return (
    <div
      className="relative flex h-44 w-64 items-center justify-center"
      style={motion ? { animation: "wyx-nf-float 5s ease-in-out infinite" } : undefined}
      aria-hidden
    >
      <div className="w-56 rounded-2xl border border-sky-300/35 bg-slate-950/85 p-3 text-left shadow-2xl">
        <div className="relative flex h-24 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-gradient-to-br from-sky-500/30 via-emerald-500/20 to-lime-400/25">
          <div className="absolute top-2 left-2 flex items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[10px] font-bold text-lime-300">
            <span className={`h-1.5 w-1.5 rounded-full bg-lime-400 ${motion ? "animate-pulse" : ""}`} />
            <span>{t("В ЭФИРЕ")} · 6</span>
          </div>
          <div className="absolute top-2 right-2 rounded border border-sky-300/35 bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
            .torrent 5 ГБ
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-lime-300/60 bg-lime-300/20">
            <svg viewBox="0 0 24 24" className="h-5 w-5 translate-x-0.5 text-lime-300" fill="currentColor">
              <polygon points="6,4 20,12 6,20" />
            </svg>
          </div>
          <div className="absolute right-2.5 bottom-2 flex h-6 items-end gap-0.5">
            <span
              className="w-1 rounded-full bg-lime-300"
              style={motion ? { animation: "wyx-nf-eq1 0.9s ease-in-out infinite" } : { height: 14 }}
            />
            <span
              className="w-1 rounded-full bg-sky-300"
              style={motion ? { animation: "wyx-nf-eq2 0.75s ease-in-out infinite" } : { height: 20 }}
            />
            <span
              className="w-1 rounded-full bg-emerald-300"
              style={motion ? { animation: "wyx-nf-eq3 1.05s ease-in-out infinite" } : { height: 11 }}
            />
          </div>
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex -space-x-1.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-slate-950 bg-sky-500/80 text-[10px] font-bold text-white">
              S
            </span>
            <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-slate-950 bg-emerald-500/80 text-[10px] font-bold text-white">
              K
            </span>
            <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-slate-950 bg-amber-500/80 text-[10px] font-bold text-white">
              V
            </span>
          </div>
          <span className="rounded-full border border-lime-300/35 bg-lime-300/15 px-2 py-0.5 text-[10px] font-bold text-lime-200">
            + {t("В очередь")} (4)
          </span>
        </div>
      </div>
    </div>
  );
}

function MemeModeArt(motion: boolean) {
  return (
    <div className="relative flex h-44 w-64 items-center justify-center" aria-hidden>
      <div className="absolute h-32 w-36 translate-x-6 translate-y-1 rotate-6 rounded-2xl border border-pink-300/30 bg-slate-900/90 p-2.5 opacity-75">
        <div className="h-20 rounded-xl bg-gradient-to-br from-pink-500/30 to-purple-500/30" />
        <div className="mt-2 h-2 w-16 rounded-full bg-white/30" />
      </div>
      <div
        className="relative w-40 -translate-x-3 rounded-2xl border-2 border-purple-300/60 bg-slate-950 p-2.5 shadow-2xl"
        style={motion ? { animation: "wyx-nf-meme 4.2s ease-in-out infinite" } : undefined}
      >
        <div className="flex h-20 flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-gradient-to-br from-violet-500/35 via-fuchsia-500/25 to-amber-300/25">
          <span className="text-2xl">😹</span>
          <span className="text-[10px] font-extrabold tracking-wide text-fuchsia-200">
            {t("АВТО · 5 СЕК")}
          </span>
        </div>
        <div className="mt-2 flex items-center justify-between">
          <span className="rounded-full bg-purple-400/20 px-2 py-0.5 text-[10px] font-bold text-purple-200">
            {t("Мем")} 3 / 12
          </span>
          <span className="text-xs text-pink-300">↻</span>
        </div>
      </div>
      <div className="absolute right-3 -bottom-1 flex items-center gap-1.5 rounded-xl border border-lime-300/45 bg-zinc-950/95 px-2.5 py-1 shadow-lg">
        <span className="h-2 w-2 rounded-full bg-lime-300" />
        <span className="text-[10px] font-bold text-lime-200">{t("Предложка")}: +2</span>
      </div>
    </div>
  );
}

function ReferralsArt(motion: boolean) {
  return (
    <div className="relative flex h-44 w-64 flex-col items-center justify-center gap-2.5" aria-hidden>
      <div
        className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-[24px] border-2 border-lime-300/90"
        style={{
          background: "linear-gradient(145deg, #224030 0%, #12241b 55%, #2b4c1b 100%)",
          boxShadow: "0 5px 0 #183622, 0 0 32px rgba(182,243,107,0.45)",
          animation: motion ? "wyx-nf-orb 4.8s ease-in-out infinite" : undefined,
        }}
      >
        <svg viewBox="0 0 64 64" className="h-11 w-11">
          <path d="M16 16 L48 48 M48 16 L16 48" stroke="#c7f964" strokeWidth="9.5" strokeLinecap="round" />
          <circle cx="50" cy="14" r="3.2" fill="#fef08a" />
        </svg>
        {motion && (
          <div
            className="pointer-events-none absolute -inset-y-6 w-10 bg-gradient-to-r from-transparent via-white/35 to-transparent"
            style={{ animation: "wyx-nf-sheen 2.4s ease-in-out infinite" }}
          />
        )}
      </div>
      <div className="flex items-center gap-2 rounded-full border border-lime-300/40 bg-slate-950/90 px-3 py-1.5 shadow-lg">
        <span className="font-mono text-xs font-semibold text-white/85">wyx.su/r/you</span>
        <span className="rounded-full bg-lime-300 px-2 py-0.5 text-[11px] font-extrabold text-zinc-950">
          +500
        </span>
      </div>
    </div>
  );
}

function VibometerLevelsArt() {
  return (
    <div className="relative flex h-44 w-64 flex-col items-center justify-center gap-2.5" aria-hidden>
      <div className="flex max-w-[244px] flex-wrap items-center justify-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-slate-950/80 px-2.5 py-1 text-[11px] font-bold text-[#cd7f32]">
          <span className="h-2 w-2 rounded-full bg-[#cd7f32]" />
          {t("Бронза")}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-slate-950/80 px-2.5 py-1 text-[11px] font-bold text-[#f2c14e]">
          <span className="h-2 w-2 rounded-full bg-[#f2c14e]" />
          {t("Золото")}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-slate-950/80 px-2.5 py-1 text-[11px] font-bold text-[#34d399]">
          <span className="h-2 w-2 rounded-full bg-[#10b981] shadow-[0_0_6px_#10b981]" />
          {t("Изумрудный")}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/40 bg-slate-950/90 px-2.5 py-1 text-[11px] font-bold text-fuchsia-200 shadow-[0_0_14px_rgba(217,70,239,0.25)]">
          <span className="h-2 w-2 rounded-full bg-[#e879f9] shadow-[0_0_8px_#e879f9]" />
          {t("Бриллиантовый")}
        </span>
      </div>
      <div className="w-56 rounded-xl border border-white/15 bg-slate-950/90 px-3 py-2.5 text-left shadow-xl">
        <div className="flex items-center justify-between text-xs font-bold">
          <span className="text-lime-300">✦ {t("Новый уровень")}</span>
          <span className="font-mono text-white/90">120 → 620</span>
        </div>
        <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
          <div className="h-full w-[92%] rounded-full bg-gradient-to-r from-[#cd7f32] via-[#f2c14e] via-[#10b981] to-[#e879f9] shadow-[0_0_12px_#e879f9]" />
        </div>
      </div>
    </div>
  );
}

function PzdArt(motion: boolean) {
  return (
    <div className="relative flex h-44 w-64 flex-col items-center justify-center gap-3" aria-hidden>
      <div
        className="relative flex items-center justify-center"
        style={motion ? { animation: "wyx-nf-orb 4.6s ease-in-out infinite" } : undefined}
      >
        <PzdCoin size={88} glow />
      </div>
      <div className="flex items-center gap-2 rounded-full border border-amber-400/40 bg-zinc-950/90 px-3.5 py-1.5 shadow-lg">
        <span className="text-xs font-semibold text-amber-100">100 {t("вайба")}</span>
        <span className="text-amber-300/60">=</span>
        <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold text-zinc-950">
          1 PZD
        </span>
      </div>
    </div>
  );
}

const SLIDES: Slide[] = [
  {
    id: "rooms-cinema",
    badge: "ОБНОВЛЁННЫЕ КОМНАТЫ",
    title: "Кинозал и эфиры для друзей",
    subtitle:
      "Собирайте общую очередь музыки и видео, кидайте ролики прямо из чата или через .torrent до 5 ГБ — синхронно для всех в комнате.",
    bg: "radial-gradient(circle at 20% 18%, rgba(56,189,248,0.30), transparent 52%), radial-gradient(circle at 82% 78%, rgba(199,249,100,0.24), transparent 55%), linear-gradient(160deg, #091622 0%, #0b1b18 55%, #06090e 100%)",
    glow: "rgba(56,189,248,0.25)",
    pills: ["Общая очередь", "Видео из чата", "Торренты до 5 ГБ"],
    ctaLabel: "Открыть Комнаты",
    ctaPath: "/music",
    ctaGrad: "linear-gradient(90deg, #7dd3fc 0%, #6ee7b7 52%, #c7f964 100%)",
    art: RoomsCinemaArt,
  },
  {
    id: "rooms-memes-roles",
    badge: "РЕЖИМ МЕМОВ И РОЛИ",
    title: "Автопоказ мемов и предложка",
    subtitle:
      "В «Режиме мемов» картинки из очереди сами листаются по кругу для всей компании. А права в комнате гибко делят ведущих и предложку.",
    bg: "radial-gradient(circle at 78% 20%, rgba(244,114,182,0.26), transparent 52%), radial-gradient(circle at 22% 80%, rgba(167,139,250,0.28), transparent 55%), linear-gradient(160deg, #170e24 0%, #101628 55%, #07080f 100%)",
    glow: "rgba(192,132,252,0.26)",
    pills: ["Режим просмотра мемов", "Предложка треков", "Права в группе"],
    ctaLabel: "Попробовать в Комнатах",
    ctaPath: "/music",
    ctaGrad: "linear-gradient(90deg, #f9a8d4 0%, #c4b5fd 50%, #93c5fd 100%)",
    art: MemeModeArt,
  },
  {
    id: "referrals-500",
    badge: "РЕФЕРАЛЬНАЯ ПРОГРАММА",
    title: "+500 вайба за каждого друга",
    subtitle:
      "Отправь другу свою ссылку или код приглашения. Когда он зарегистрируется и начнёт общаться в 3 чатах — тебе начислится +500 вайба!",
    bg: "radial-gradient(circle at 24% 20%, rgba(199,249,100,0.32), transparent 52%), radial-gradient(circle at 80% 78%, rgba(16,185,129,0.28), transparent 55%), linear-gradient(160deg, #0d1c12 0%, #091714 55%, #060a08 100%)",
    glow: "rgba(182,243,107,0.28)",
    pills: ["Личная ссылка wyx.su/r/…", "+500 вайба за друга", "Умная привязка"],
    ctaLabel: "Пригласить друзей",
    ctaPath: "/profile/referrals",
    ctaGrad: "linear-gradient(90deg, #a3e635 0%, #c7f964 50%, #4ade80 100%)",
    art: ReferralsArt,
  },
  {
    id: "vibometer-levels",
    badge: "ВАЙБ И УРОВНИ ПРОФИЛЯ",
    title: "Прокачай уровни Вайбометра",
    subtitle:
      "Зови друзей в WYX, копи вайб и открывай новые уровни профиля — от Бронзы и Золота до Александритового и Бриллиантового.",
    bg: "radial-gradient(circle at 50% 18%, rgba(16,185,129,0.32), transparent 54%), radial-gradient(circle at 82% 82%, rgba(217,70,239,0.24), transparent 55%), linear-gradient(160deg, #0b1b17 0%, #141022 55%, #07090d 100%)",
    glow: "rgba(52,211,153,0.26)",
    pills: ["9 уровней вайба", "Свечение в профиле", "Награда с анимацией"],
    ctaLabel: "Забрать свою ссылку",
    ctaPath: "/profile/referrals",
    ctaGrad: "linear-gradient(90deg, #34d399 0%, #a3e635 52%, #e879f9 100%)",
    art: () => VibometerLevelsArt(),
  },
  {
    id: "pzd-currency",
    badge: "ВАЛЮТА WYX · PZD",
    title: "Копи и дари с PZD",
    subtitle:
      "Внутренняя валюта WYX для питомцев, подарков друзьям и бонусов. Капает сама за активность (100 вайба = 1 PZD) или пополняется напрямую.",
    bg: "radial-gradient(circle at 28% 18%, rgba(251,191,36,0.34), transparent 52%), radial-gradient(circle at 80% 80%, rgba(217,119,6,0.26), transparent 55%), linear-gradient(160deg, #1b1407 0%, #14120b 55%, #08080a 100%)",
    glow: "rgba(251,191,36,0.30)",
    pills: ["100 вайба = 1 PZD", "Питомцы и подарки", "Прямое пополнение"],
    ctaLabel: "Открыть кошелёк PZD",
    ctaPath: "/profile/pzd",
    ctaGrad: "linear-gradient(90deg, #fde047 0%, #fbbf24 52%, #f59e0b 100%)",
    art: PzdArt,
  },
];

export default function NewFeaturesStoriesViewer({
  open,
  onClose,
  onComplete,
  onNavigate,
}: NewFeaturesStoriesViewerProps) {
  const perf = usePerfEffects();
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
    api.markPromoStoryViewed(NEW_FEATURES_STORY_SLUG).catch(() => {});
    if (isAdmin) {
      setViewsLoading(true);
      api
        .getPromoStoryViews(NEW_FEATURES_STORY_SLUG)
        .then(setViews)
        .catch(() => {})
        .finally(() => setViewsLoading(false));
    }
  }, [open, isAdmin]);

  const goTo = useCallback(
    (nextIdx: number) => {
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
    },
    [onClose, onComplete],
  );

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
      } else if (viewsOpen) return;
      else if (e.key === "ArrowLeft") goTo(index - 1);
      else if (e.key === "ArrowRight") goTo(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, viewsOpen, index, goTo, onClose]);

  if (!open) return null;

  const slide = SLIDES[index];

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/95 select-none"
      role="dialog"
      aria-modal="true"
      aria-label="WYX"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <style>{`
        @keyframes wyx-nf-float {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-6px); }
        }
        @keyframes wyx-nf-eq1 { 0%, 100% { height: 8px; } 50% { height: 22px; } }
        @keyframes wyx-nf-eq2 { 0%, 100% { height: 20px; } 50% { height: 7px; } }
        @keyframes wyx-nf-eq3 { 0%, 100% { height: 12px; } 50% { height: 26px; } }
        @keyframes wyx-nf-meme {
          0%, 42% { transform: translateX(-12px) rotate(-2deg) scale(1); opacity: 1; }
          50% { transform: translateX(24px) rotate(6deg) scale(0.92); opacity: 0.45; }
          92%, 100% { transform: translateX(-12px) rotate(-2deg) scale(1); opacity: 1; }
        }
        @keyframes wyx-nf-orb {
          0%, 100% { transform: perspective(700px) rotateX(8deg) rotateY(-14deg); }
          50% { transform: perspective(700px) rotateX(-6deg) rotateY(14deg); }
        }
        @keyframes wyx-nf-sheen {
          0% { transform: translateX(-160%) rotate(24deg); }
          100% { transform: translateX(240%) rotate(24deg); }
        }
      `}</style>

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
          else goTo(index + 1);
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
                <div
                  className="h-full rounded-full bg-white transition-[width] duration-75 ease-linear"
                  style={{ width: `${pct}%` }}
                />
              </div>
            );
          })}
        </div>

        {/* Шапка */}
        <div className="relative z-10 flex items-center justify-between px-4 pt-3 pb-2">
          <div className="flex items-center gap-2.5">
            <Identicon
              id={WYX_CHANNEL_ID}
              avatarUrl={WYX_CHANNEL_AVATAR}
              className="h-9 w-9 shrink-0 !rounded-full object-cover shadow-md"
            />
            <div>
              <div className="flex items-center gap-1.5 text-[14px] font-bold leading-tight text-white">
                <span>WYX</span>
                <span className="rounded-full border border-lime-300/30 bg-lime-300/20 px-1.5 py-0.5 text-[10px] font-bold text-lime-200">
                  NEW
                </span>
              </div>
              <div className="text-[11px] font-medium text-white/65">
                {t("Что нового")} · {index + 1} / {SLIDES.length}
              </div>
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
                    api
                      .getPromoStoryViews(NEW_FEATURES_STORY_SLUG)
                      .then(setViews)
                      .catch(() => {})
                      .finally(() => setViewsLoading(false));
                  }
                }}
                aria-label={t("Просмотры")}
                className="flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[12px] font-semibold text-white backdrop-blur-md transition hover:bg-white/20"
              >
                <Eye size={15} />
                <span>{views?.count ?? "…"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label={t("Закрыть")}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-md transition hover:bg-white/20"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Контент слайда */}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-between px-5 pt-2 pb-[max(20px,env(safe-area-inset-bottom))] text-center">
          <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-3.5 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div
              className="flex shrink-0 items-center justify-center rounded-3xl p-2"
              style={{ boxShadow: `0 0 60px ${slide.glow}` }}
            >
              {slide.art(perf.motion)}
            </div>

            <span className="shrink-0 rounded-full border border-lime-300/35 bg-lime-300/15 px-3 py-1 text-[11px] font-bold tracking-wider text-lime-200">
              {t(slide.badge)}
            </span>

            <h2 className="shrink-0 text-[23px] font-extrabold leading-tight text-white">
              {t(slide.title)}
            </h2>
            <p className="max-w-[325px] shrink-0 text-[14px] leading-relaxed text-white/80">
              {t(slide.subtitle)}
            </p>

            <div className="mt-0.5 flex flex-wrap justify-center gap-1.5">
              {slide.pills.map((pill) => (
                <span
                  key={pill}
                  className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[12px] font-semibold text-white/90 backdrop-blur-sm"
                >
                  {t(pill)}
                </span>
              ))}
            </div>
          </div>

          <div className="flex w-full max-w-[325px] shrink-0 flex-col items-center gap-1.5 pt-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onComplete();
                onNavigate(slide.ctaPath);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-[15px] font-bold text-zinc-950 shadow-lg transition active:scale-[0.98]"
              style={{ background: slide.ctaGrad }}
            >
              <span>{t(slide.ctaLabel)}</span>
              <ArrowRight size={18} strokeWidth={2.4} />
            </button>
          </div>
        </div>

        {isAdmin && viewsOpen && (
          <div
            className="absolute inset-0 z-30 flex flex-col justify-end bg-black/60 backdrop-blur-sm"
            onClick={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) setViewsOpen(false);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            <div className="flex max-h-[70%] flex-col rounded-t-3xl border-t border-white/15 bg-zinc-950/95 px-4 pt-4 pb-[max(20px,env(safe-area-inset-bottom))] text-white shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[15px] font-bold">
                  <Eye size={17} className="text-lime-300" />
                  <span>
                    {t("Просмотры")} · {views?.count ?? 0}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setViewsOpen(false)}
                  aria-label={t("Закрыть")}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/20"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
                {viewsLoading && !views ? (
                  <p className="py-6 text-center text-[13px] text-white/60">{t("Загрузка…")}</p>
                ) : !views || views.viewers.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-white/60">
                    {t("Пока никто не посмотрел")}
                  </p>
                ) : (
                  views.viewers.map((viewer) => (
                    <div
                      key={viewer.id}
                      className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5"
                    >
                      <Identicon
                        id={viewer.id}
                        avatarUrl={viewer.avatar_url || undefined}
                        className="h-9 w-9 shrink-0 !rounded-full object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-semibold text-white">
                          {viewer.username}
                        </div>
                      </div>
                      <time
                        className="shrink-0 text-[11.5px] text-white/55"
                        dateTime={viewer.viewed_at}
                      >
                        {new Date(viewer.viewed_at).toLocaleString(undefined, {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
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
    document.body,
  );
}
