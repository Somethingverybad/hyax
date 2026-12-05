import { lazy, Suspense, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, EyeOff, Loader2, Lock, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { api, type StoryEdits, type StoryInfo } from "@/api/client";
import Identicon from "@/components/Identicon";
import { t, tn } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import { accountKey } from "@/lib/accounts";
import StoryViewer from "./StoryViewer";

const StoryEditor = lazy(() => import("./StoryEditor"));
const MINUTE = 60_000;
const DEFAULT_LIFETIME = 24 * 60 * MINUTE;
type HiddenAuthor = { id: string; username: string };

function readHidden(key: string): HiddenAuthor[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter((item) => typeof item?.id === "string" && typeof item?.username === "string") : [];
  } catch {
    return [];
  }
}

/** Истории видны над чатами. Несколько публикаций одного автора листаются подряд. */
export default function StoriesBar({ userId, premium, chatListRef }: {
  userId: string; premium: boolean; chatListRef?: RefObject<HTMLElement>;
}) {
  const [stories, setStories] = useState<StoryInfo[]>([]);
  const [now, setNow] = useState(Date.now);
  const [activeStory, setActiveStory] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const hiddenKey = accountKey("hidden-story-authors", userId);
  const [hidden, setHidden] = useState(() => readHidden(hiddenKey));
  const [menu, setMenu] = useState<{ kind: "hide"; author: HiddenAuthor } | { kind: "hidden" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [draft, setDraft] = useState<File | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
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
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [userId]);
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
  useEffect(() => {
    const viewport = chatListRef?.current?.querySelector("[data-radix-scroll-area-viewport]");
    if (!viewport) return;
    let touch: { x: number; y: number } | null = null;
    let wheelDelta = 0;
    let lastWheel = 0;
    const onTouchStart = (event: TouchEvent) => {
      touch = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!touch || event.touches.length !== 1) return;
      const { clientX: x, clientY: y } = event.touches[0];
      const dy = y - touch.y;
      if (Math.abs(x - touch.x) > 24 && Math.abs(x - touch.x) > Math.abs(dy)) { touch = null; return; }
      if (Math.abs(dy) < 24) return;
      setCollapsed(dy < 0);
      touch = { x, y };
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const now = performance.now();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
      if (now - lastWheel > 150 || Math.sign(wheelDelta) !== Math.sign(delta)) wheelDelta = 0;
      lastWheel = now;
      wheelDelta += delta;
      if (Math.abs(wheelDelta) < 24) return;
      setCollapsed(wheelDelta > 0);
      wheelDelta = 0;
    };
    viewport.addEventListener("touchstart", onTouchStart, { passive: true });
    viewport.addEventListener("touchmove", onTouchMove, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      viewport.removeEventListener("wheel", onWheel);
    };
  }, [chatListRef]);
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
      setDraft(null);
      refresh();
      toast.success(t("История опубликована"));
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
  return <>
    <section aria-label={t("Истории")} className="mt-2 border-b border-border">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <button type="button" aria-expanded={!collapsed} aria-controls="story-tray"
          className="flex min-h-8 items-center gap-1.5 text-xs font-medium text-foreground"
          onClick={() => setCollapsed((previous) => !previous)}>
          {t("Истории")}
          {collapsed && unread.size > 0 && <span className="rounded-full bg-primary/15 px-1.5 text-primary">{unread.size}</span>}
          <ChevronDown size={15} className={`transition-transform motion-reduce:transition-none ${collapsed ? "" : "rotate-180"}`} aria-hidden />
        </button>
        {hidden.length > 0 && <button type="button" className="flex min-h-8 items-center gap-1.5 text-xs text-subtle" onClick={() => setMenu({ kind: "hidden" })}>
          <EyeOff size={14} aria-hidden />{t("Скрытые")}
        </button>}
      </div>
      <div id="story-tray" aria-hidden={collapsed}
        className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${collapsed ? "grid-rows-[0fr] pointer-events-none" : "grid-rows-[1fr]"}`}>
        <div className="min-h-0 overflow-hidden">
          <div className="flex gap-3 overflow-x-auto px-1 py-2.5">
            <button type="button" disabled={busy} tabIndex={collapsed ? -1 : undefined} onClick={() => {
              if (premium) input.current?.click();
              else toast.info(t("Доступно для премиум"));
            }} className="min-w-[62px] shrink-0 flex flex-col items-center gap-1 text-xs text-foreground">
              <span className="w-14 h-14 rounded-full border border-dashed border-primary flex items-center justify-center text-primary">
                {!premium ? <Lock size={18} /> : busy ? <Loader2 className="animate-spin" /> : <Plus />}
              </span>
              <span>{busy ? progress === 100 ? t("Обработка…") : progress === null ? t("Загрузка…") : `${progress}%` : t("Моя история")}</span>
              {!premium && <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] text-subtle">{t("Доступно для премиум")}</span>}
            </button>
            {authors.map((author) => {
              const owner = author.author_id === userId;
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
              return <button key={author.author_id} type="button" tabIndex={collapsed ? -1 : undefined}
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
                className="w-[62px] shrink-0 flex flex-col items-center gap-1 text-xs text-foreground [-webkit-touch-callout:none]">
                  <span className="relative w-14 h-14 rounded-full overflow-hidden p-[3px] flex items-center justify-center">
                    <span aria-hidden className="absolute inset-0 pointer-events-none" style={{
                      backgroundImage: `conic-gradient(${color} 0deg ${angle}deg, transparent ${angle}deg 360deg)`,
                      maskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
                      WebkitMaskImage: "radial-gradient(circle closest-side, transparent calc(100% - 2px), black calc(100% - 1.5px))",
                    }} />
                    <Identicon id={author.author_id} avatarUrl={author.avatar_url || undefined} className="w-full h-full !rounded-full object-cover" />
                  </span>
                  <span className="w-full truncate text-center">{owner ? t("Вы") : author.username}</span>
              </button>;
            })}
          </div>
        </div>
      </div>
    </section>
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
    {premium && <input ref={input} type="file" accept="image/*,video/mp4,video/quicktime" className="hidden" onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) { setPublishError(null); setDraft(file); }
    }} />}
    {draft && <Suspense fallback={<div className="fixed inset-0 z-[240] grid place-items-center bg-black text-white"><Loader2 className="animate-spin" /></div>}>
      <StoryEditor file={draft} busy={busy} progress={progress} error={publishError} onClose={() => setDraft(null)}
        onPublish={(edits) => void publish(draft, edits)} />
    </Suspense>}
    {activeIndex >= 0 && <StoryViewer stories={visible} index={activeIndex} userId={userId}
      onIndex={(index) => setActiveStory(visible[index]?.id ?? null)} onClose={() => setActiveStory(null)} onDelete={remove}
      onStoryChange={(id, patch) => setStories((all) => all.map((item) => item.id === id ? { ...item, ...patch } : item))} />}
  </>;
}
