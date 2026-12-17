import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { EyeOff, Layers, Loader2, Lock, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { api, type StoryChannel, type StoryEdits, type StoryInfo } from "@/api/client";
import Identicon from "@/components/Identicon";
import { t, tn } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import { accountKey } from "@/lib/accounts";
import StoryViewer from "./StoryViewer";
import PremiumStoriesViewer from "./PremiumStoriesViewer";
import NewFeaturesStoriesViewer from "./NewFeaturesStoriesViewer";

const StoryEditor = lazy(() => import("./StoryEditor"));
const MINUTE = 60_000;
const DEFAULT_LIFETIME = 24 * 60 * MINUTE;
const PREMIUM_STORY_EXPIRES_AT = Date.parse("2026-12-15T18:55:00Z");
const FEATURE_STORY_EXPIRES_AT = Date.parse("2026-12-19T17:15:00Z");
const WYX_CHANNEL_ID = "c6e7f716-fbf6-425e-89b9-7630f1b6c540";
const WYX_CHANNEL_AVATAR = "/media/messages/e6f9bb1c-fc76-42ed-93de-3aab68b97dc0.png";
const STORY_TILE = "flex min-w-[62px] shrink-0 touch-manipulation flex-col items-center gap-1.5 rounded-xl text-[11px] font-medium leading-4 text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:[--story-press-scale:0.96]";
const STORY_CIRCLE = "story-circle-motion relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full";
type HiddenAuthor = { id: string; username: string };
type StoriesBarProps = {
  userId: string;
  premium: boolean;
  allowAdult: boolean;
  previewTarget: HTMLElement | null;
  compact: boolean;
  onExpand: () => void;
};

function readHidden(key: string): HiddenAuthor[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter((item) => typeof item?.id === "string" && typeof item?.username === "string") : [];
  } catch {
    return [];
  }
}

/** Истории видны над чатами. Несколько публикаций одного автора листаются подряд. */
export default function StoriesBar({ userId, premium, allowAdult, previewTarget, compact, onExpand }: StoriesBarProps) {
  const navigate = useNavigate();
  const [stories, setStories] = useState<StoryInfo[]>([]);
  const [channels, setChannels] = useState<StoryChannel[]>([]);
  const [now, setNow] = useState(Date.now);
  const [activeStory, setActiveStory] = useState<string | null>(null);
  const [premiumStoryOpen, setPremiumStoryOpen] = useState(false);
  const [featureStoryOpen, setFeatureStoryOpen] = useState(false);
  const premiumSeenKey = accountKey("premium-story-seen", userId);
  const [premiumSeen, setPremiumSeen] = useState(() => {
    try { return localStorage.getItem(premiumSeenKey) === "1"; } catch { return false; }
  });
  const markPremiumSeen = () => {
    setPremiumSeen(true);
    try { localStorage.setItem(premiumSeenKey, "1"); } catch { /* storage unavailable */ }
  };
  const featureSeenKey = accountKey("feature-story-dec2026-seen", userId);
  const [featureSeen, setFeatureSeen] = useState(() => {
    try { return localStorage.getItem(featureSeenKey) === "1"; } catch { return false; }
  });
  const markFeatureSeen = () => {
    setFeatureSeen(true);
    try { localStorage.setItem(featureSeenKey, "1"); } catch { /* storage unavailable */ }
  };
  const hiddenKey = accountKey("hidden-story-authors", userId);
  const [hidden, setHidden] = useState(() => readHidden(hiddenKey));
  const [menu, setMenu] = useState<{ kind: "hide"; author: HiddenAuthor } | { kind: "hidden" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [draft, setDraft] = useState<File | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [published, setPublished] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const press = useRef<{ id: number; timer: number; x: number; y: number } | null>(null);
  const suppressClick = useRef<string | null>(null);
  const stopPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  const refresh = () => { void api.getStories().then((items) => {
    setNow(Date.now());
    setStories((previous) => {
      const seen = new Set(previous.filter((item) => item.seen).map((item) => item.id));
      return items.map((item) => seen.has(item.id) ? { ...item, seen: true } : item);
    });
    applog.info(`stories loaded count=${items.length}`);
  }).catch((error) => applog.warn(`stories load failed: ${(error as Error).message}`)); };
  useEffect(() => {
    if (!allowAdult) {
      setStories([]);
      setChannels([]);
      return;
    }
    refresh();
    if (premium) void api.getMyChannels().then((items: StoryChannel[]) =>
      setChannels(items.filter((item) => !item.tg_username && (item.my_role === "owner" || item.my_role === "admin"))))
      .catch(() => setChannels([]));
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [userId, premium, allowAdult]);
  useEffect(() => {
    if (!stories.length) return;
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [stories.length]);
  useEffect(() => stopPress, []);
  useEffect(() => {
    if (!menu) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(null); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu]);
  const visible = useMemo(() => {
    const hiddenIds = new Set(hidden.map((item) => item.id));
    return stories.filter((item) => !hiddenIds.has(item.author_id) && Date.parse(item.expires_at) > now);
  }, [hidden, stories, now]);
  const authors = useMemo(() => {
    // Круг показывает ближайшее истечение, если у автора несколько историй.
    const byAuthor = new Map<string, StoryInfo>();
    for (const story of visible) {
      const previous = byAuthor.get(story.author_id);
      if (!previous || Date.parse(story.expires_at) < Date.parse(previous.expires_at)) {
        byAuthor.set(story.author_id, story);
      }
    }
    return [...byAuthor.values()];
  }, [visible]);
  const unread = useMemo(() => new Set(visible.filter((s) => !s.seen && s.author_id !== userId).map((s) => s.author_id)), [visible, userId]);
  const previewAuthors = useMemo(() => [...authors]
    .sort((a, b) => Number(unread.has(b.author_id)) - Number(unread.has(a.author_id)))
    .slice(0, 3), [authors, unread]);
  const activeIndex = activeStory ? visible.findIndex((item) => item.id === activeStory) : -1;
  const updateHidden = (next: HiddenAuthor[]) => {
    setHidden(next);
    try { localStorage.setItem(hiddenKey, JSON.stringify(next)); } catch { /* storage unavailable */ }
  };
  const publish = async (file: File, edits?: StoryEdits) => {
    if (busy) return;
    setProgress(null);
    setPublishError(null);
    setBusy(true);
    try {
      await api.publishStory(file, setProgress, edits);
      refresh();
      // Короткий праздничный момент прямо в редакторе, затем он закрывается.
      setPublished(true);
      navigator.vibrate?.([12, 40, 18]);
      await new Promise((resolve) => window.setTimeout(resolve, 1100));
      setPublished(false);
      setDraft(null);
    } catch (e) {
      setPublishError((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  const remove = async (id: string) => {
    try { await api.deleteStory(id); setStories((all) => all.filter((s) => s.id !== id)); setActiveStory(null); }
    catch (e) { toast.error((e as Error).message); }
  };
  const showPremiumStory = allowAdult && now < PREMIUM_STORY_EXPIRES_AT;
  const showFeatureStory = allowAdult && now < FEATURE_STORY_EXPIRES_AT;
  if (!allowAdult) return null;
  return <>
    {/* Полоска занимает место обычной строки и скрывается за счёт прокрутки. */}
    <section aria-label={t("Истории")} className="flex items-start gap-3 overflow-x-auto px-4 pb-3 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <button type="button" disabled={busy} onClick={() => {
        if (premium) input.current?.click();
        else setPremiumStoryOpen(true);
      }} className={STORY_TILE}>
        <span className={`${STORY_CIRCLE} ${premium ? "bg-primary/10 text-primary" : "bg-surface-3 text-subtle"}`}>
          {!premium ? <Lock size={18} /> : busy ? <Loader2 size={21} className="animate-spin" /> : <Plus size={23} />}
        </span>
        <span className="story-label-motion">{busy ? progress === 100 ? t("Обработка…") : progress === null ? t("Загрузка…") : `${progress}%` : t("Моя история")}</span>
        {!premium && <span className="story-label-motion rounded-full bg-surface-3 px-2 text-[10px] text-subtle">{t("Доступно для премиум")}</span>}
      </button>
      {showFeatureStory && (
        <button
          type="button"
          onClick={() => setFeatureStoryOpen(true)}
          className={`${STORY_TILE} w-[62px]`}
          aria-label="WYX"
        >
          <span className={`${STORY_CIRCLE} p-[3px]`}>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background: featureSeen
                  ? "hsl(var(--foreground) / 0.3)"
                  : "conic-gradient(from 0deg, #c7f964, #34d399, #38bdf8, #e879f9, #c7f964)",
                maskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
                WebkitMaskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
              }}
            />
            <Identicon id={WYX_CHANNEL_ID} avatarUrl={WYX_CHANNEL_AVATAR} className="w-full h-full !rounded-full object-cover" />
          </span>
          <span className="story-label-motion w-full truncate text-center">WYX</span>
        </button>
      )}
      {showPremiumStory && (
        <button
          type="button"
          onClick={() => setPremiumStoryOpen(true)}
          className={`${STORY_TILE} w-[62px]`}
          aria-label="WYX"
        >
          <span className={`${STORY_CIRCLE} p-[3px]`}>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background: premiumSeen
                  ? "hsl(var(--foreground) / 0.3)"
                  : "conic-gradient(from 0deg, #c7f964, #34d399, #38bdf8, #c7f964)",
                maskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
                WebkitMaskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
              }}
            />
            <Identicon id={WYX_CHANNEL_ID} avatarUrl={WYX_CHANNEL_AVATAR} className="w-full h-full !rounded-full object-cover" />
          </span>
          <span className="story-label-motion w-full truncate text-center">WYX</span>
        </button>
      )}
      {authors.map((author) => {
        const owner = !!author.can_manage || author.author_id === userId;
        const expires = Date.parse(author.expires_at);
        const duration = expires - Date.parse(author.created_at);
        const remaining = expires - now;
        const angle = 360 * Math.min(1, Math.max(0, remaining / (duration > 0 ? duration : DEFAULT_LIFETIME)));
        const color = unread.has(author.author_id) ? "hsl(var(--primary))" : "hsl(var(--foreground) / 0.35)";
        const minutes = Math.ceil(remaining / MINUTE);
        const hours = Math.floor(minutes / 60);
        const description = t("История исчезнет через {time}", {
          time: hours > 0
            ? `${tn(hours, "{n} час", "{n} часа", "{n} часов")} ${minutes % 60} ${t("мин")}`
            : tn(minutes, "{n} минута", "{n} минуты", "{n} минут"),
        });
        const openMenu = () => {
          stopPress();
          suppressClick.current = author.author_id;
          setMenu({ kind: "hide", author: { id: author.author_id, username: author.username } });
        };
        return <button key={author.author_id} type="button"
          aria-haspopup={owner ? undefined : "dialog"}
          aria-description={description} title={description}
          onContextMenu={(event) => { event.preventDefault(); if (!owner) openMenu(); }}
          onPointerDown={(event) => {
            suppressClick.current = null;
            if (owner || event.pointerType === "mouse" || !event.isPrimary || event.button !== 0) return;
            stopPress();
            press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, timer: window.setTimeout(openMenu, 450) };
          }}
          onPointerMove={(event) => {
            const current = press.current;
            if (current?.id === event.pointerId && Math.hypot(event.clientX - current.x, event.clientY - current.y) > 10) stopPress();
          }}
          onPointerCancel={stopPress} onPointerUp={stopPress} onPointerLeave={stopPress}
          onClick={() => {
            if (suppressClick.current === author.author_id) { suppressClick.current = null; return; }
            const firstUnread = visible.find((item) => item.author_id === author.author_id && !item.seen);
            setActiveStory(firstUnread?.id ?? visible.find((item) => item.author_id === author.author_id)?.id ?? null);
          }}
          className={`${STORY_TILE} w-[62px] [-webkit-touch-callout:none]`}>
            <span className={`${STORY_CIRCLE} p-[3px]`}>
              <span aria-hidden className="absolute inset-0 pointer-events-none" style={{
                backgroundImage: `conic-gradient(${color} 0deg ${angle}deg, transparent ${angle}deg 360deg)`,
                maskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
                WebkitMaskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
              }} />
              <Identicon id={author.author_id} avatarUrl={author.avatar_url || undefined} className="w-full h-full !rounded-full object-cover" />
            </span>
            <span className="story-label-motion w-full truncate text-center">{owner ? t("Вы") : author.username}</span>
        </button>;
      })}
      {hidden.length > 0 && <button type="button" onClick={() => setMenu({ kind: "hidden" })}
        className={`${STORY_TILE} w-[62px]`}>
        <span className={`${STORY_CIRCLE} bg-surface-3 text-subtle`}><EyeOff size={19} aria-hidden /></span>
        <span className="story-label-motion text-subtle">{t("Скрытые")}</span>
      </button>}
    </section>
    {previewTarget && createPortal(
      <div aria-hidden={!compact}
        className={`overflow-hidden transition-[max-width,opacity,transform] duration-200 ease-out motion-reduce:transition-none ${compact ? "max-w-[64px] scale-100 opacity-100" : "pointer-events-none max-w-0 scale-75 opacity-0"}`}>
        <button type="button" aria-label={t("Развернуть истории")} tabIndex={compact ? 0 : -1} onClick={onExpand}
          className="flex h-11 min-w-11 w-max touch-manipulation items-center justify-center rounded-full px-1 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary active:opacity-70">
          {previewAuthors.length ? <span aria-hidden className="flex -space-x-1">
            {previewAuthors.map((author) => <span key={author.author_id}
              className={`relative size-[21px] overflow-hidden rounded-full border bg-surface-3 ring-1 ring-background ${unread.has(author.author_id) ? "border-primary" : "border-border"}`}>
              <Identicon id={author.author_id} avatarUrl={author.avatar_url || undefined}
                className="size-full !rounded-full object-cover" />
            </span>)}
          </span> : <Layers size={18} aria-hidden className="text-muted-foreground" />}
        </button>
      </div>, previewTarget)}
    {menu && createPortal(
      <div className="fixed inset-0 z-[195] flex items-end justify-center bg-black/50 md:items-center"
        onPointerDown={(event) => { if (event.target === event.currentTarget) setMenu(null); }}
        onContextMenu={(event) => event.preventDefault()}>
        <section role="dialog" aria-modal="true" aria-label={t(menu.kind === "hidden" ? "Скрытые истории" : "Истории")}
          className="w-full max-w-sm rounded-t-3xl bg-surface-2 p-4 pb-[max(16px,var(--sab))] text-foreground md:rounded-3xl"
          onClick={(event) => event.stopPropagation()}>
          <header className="mb-2 flex items-center justify-between gap-2">
            <span className="truncate font-semibold">{menu.kind === "hidden" ? t("Скрытые истории") : menu.author.username}</span>
            <button type="button" aria-label={t("Закрыть")} className="grid h-11 w-11 shrink-0 place-items-center" onClick={() => setMenu(null)}><X size={21} /></button>
          </header>
          {menu.kind === "hide" ? <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-xl bg-surface-3 px-3 text-left"
            onClick={() => { updateHidden([...hidden, menu.author]); setMenu(null); }}>
            <EyeOff size={20} aria-hidden />{t("Скрыть истории")}
          </button> : <div className="max-h-[55dvh] overflow-y-auto">
            {hidden.map((author) => <div key={author.id} className="flex min-h-12 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{author.username}</span>
              <button type="button" className="min-h-11 shrink-0 px-2 text-sm text-primary" aria-label={`${t("Показать истории")}: ${author.username}`}
                onClick={() => {
                  const next = hidden.filter((item) => item.id !== author.id);
                  updateHidden(next);
                  if (!next.length) setMenu(null);
                }}>{t("Показать")}</button>
            </div>)}
          </div>}
        </section>
      </div>, document.body)}
    {premium && allowAdult && <input ref={input} type="file" accept="image/*,video/mp4,video/quicktime" className="hidden" onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) { setPublishError(null); setDraft(file); }
    }} />}
    {draft && <Suspense fallback={<div className="fixed inset-0 z-[240] grid place-items-center bg-black text-white"><Loader2 className="animate-spin" /></div>}>
      <StoryEditor file={draft} channels={channels} busy={busy} progress={progress} error={publishError} published={published} onClose={() => setDraft(null)}
        onPublish={(edits) => void publish(draft, edits)} />
    </Suspense>}
    {activeIndex >= 0 && <StoryViewer stories={visible} index={activeIndex} userId={userId}
      onIndex={(index) => setActiveStory(visible[index]?.id ?? null)} onClose={() => setActiveStory(null)} onDelete={remove}
      onStoryChange={(id, patch) => setStories((all) => all.map((item) => item.id === id ? { ...item, ...patch } : item))} />}
    {allowAdult && (
      <PremiumStoriesViewer
        open={premiumStoryOpen}
        onClose={() => setPremiumStoryOpen(false)}
        onComplete={markPremiumSeen}
        onOpenPremium={() => {
          setPremiumStoryOpen(false);
          navigate("/profile/premium");
        }}
      />
    )}
    {allowAdult && (
      <NewFeaturesStoriesViewer
        open={featureStoryOpen}
        onClose={() => setFeatureStoryOpen(false)}
        onComplete={markFeatureSeen}
        onNavigate={(path) => {
          setFeatureStoryOpen(false);
          navigate(path);
        }}
      />
    )}
  </>;
}
