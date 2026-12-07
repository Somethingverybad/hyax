import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Eye, Heart, Loader2, MessageCircle, Pencil, Send, Trash2, Users, Volume2, VolumeX, X } from "lucide-react";
import { toast } from "sonner";
import { api, mediaUrl, type StoryCommentInfo, type StoryInfo, type StoryViews } from "@/api/client";
import Identicon from "@/components/Identicon";
import ShareToChat from "@/components/ShareToChat";
import type { ShareTarget } from "@/lib/forward";
import { applog } from "@/lib/applog";
import { t } from "@/lib/i18n";
import StoryAudience from "./StoryAudience";

type Props = {
  stories: StoryInfo[];
  index: number;
  userId: string;
  onIndex: (index: number) => void;
  onClose: () => void;
  onDelete: (id: string) => Promise<void>;
  onStoryChange: (id: string, patch: Partial<StoryInfo>) => void;
};

/** Полноэкранный просмотр: зоны жестов находятся под всеми кнопками и шторками. */
export default function StoryViewer({ stories, index, userId, onIndex, onClose, onDelete, onStoryChange }: Props) {
  const navigate = useNavigate();
  const story = stories[index];
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressRef = useRef(0);
  const nextRef = useRef<() => void>(() => {});
  const pendingTap = useRef<{ storyId: string; at: number; x: number; y: number; timer: number } | null>(null);
  const burstTimer = useRef<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [muted, setMuted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [gestureRequired, setGestureRequired] = useState(false);
  const [heartBurst, setHeartBurst] = useState<{ x: number; y: number; key: number } | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [keyboard, setKeyboard] = useState({ height: 0, nativeLift: false });
  const [comments, setComments] = useState<StoryCommentInfo[]>([]);
  const [commentText, setCommentText] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentLoading, setCommentLoading] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const reportedViews = useRef(new Set<string>());
  const [viewsOpen, setViewsOpen] = useState(false);
  const [views, setViews] = useState<StoryViews>();
  const [viewsFailed, setViewsFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [draftCaption, setDraftCaption] = useState("");
  const [draftAudience, setDraftAudience] = useState<string[] | null>(null);
  const paused = commentsOpen || shareOpen || viewsOpen || editing || hidden;

  useEffect(() => {
    if (!commentsOpen) return;
    const viewport = window.visualViewport;
    const readViewport = () => {
      const height = viewport ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0;
      setKeyboard((current) => current.nativeLift || current.height === height ? current : { height, nativeLift: false });
    };
    const onKeyboard = (event: Event) => {
      const { height, translate } = (event as CustomEvent<{ height: number; translate?: boolean }>).detail;
      if (translate) setKeyboard({ height, nativeLift: true });
      else {
        const viewportOverlap = viewport ? Math.round(window.innerHeight - viewport.height - viewport.offsetTop) : 0;
        setKeyboard({ height: Math.max(0, height, viewportOverlap), nativeLift: false });
      }
    };
    readViewport();
    window.addEventListener("hyax:keyboard", onKeyboard);
    viewport?.addEventListener("resize", readViewport);
    viewport?.addEventListener("scroll", readViewport);
    return () => {
      window.removeEventListener("hyax:keyboard", onKeyboard);
      viewport?.removeEventListener("resize", readViewport);
      viewport?.removeEventListener("scroll", readViewport);
      setKeyboard({ height: 0, nativeLift: false });
    };
  }, [commentsOpen]);

  const next = useCallback(() => {
    if (index + 1 < stories.length) onIndex(index + 1);
    else onClose();
  }, [index, stories.length, onIndex, onClose]);
  const previous = useCallback(() => onIndex(Math.max(0, index - 1)), [index, onIndex]);
  nextRef.current = next;

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (audienceOpen) setAudienceOpen(false);
        else if (editing) setEditing(false);
        else if (viewsOpen) setViewsOpen(false);
        else if (commentsOpen) setCommentsOpen(false);
        else if (!shareOpen) onClose();
      }
      if (commentsOpen || shareOpen || editing || viewsOpen) return;
      if (event.key === "ArrowRight") next();
      if (event.key === "ArrowLeft") previous();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commentsOpen, shareOpen, editing, audienceOpen, viewsOpen, next, previous, onClose]);

  useEffect(() => {
    if (pendingTap.current) window.clearTimeout(pendingTap.current.timer);
    pendingTap.current = null;
    progressRef.current = 0;
    setProgress(0);
    setPlaybackError(false);
    setGestureRequired(false);
    setLoading(story?.kind === "video");
    setCommentsOpen(false);
    setShareOpen(false);
    setViewsOpen(false);
    setEditing(false);
    setAudienceOpen(false);
    setComments([]);
    setCommentText("");
  }, [story?.id]);
  useEffect(() => () => {
    if (pendingTap.current) window.clearTimeout(pendingTap.current.timer);
    if (burstTimer.current !== null) window.clearTimeout(burstTimer.current);
  }, []);
  useEffect(() => {
    if (!paused && !gestureRequired && !playbackError) return;
    if (pendingTap.current) window.clearTimeout(pendingTap.current.timer);
    pendingTap.current = null;
  }, [paused, gestureRequired, playbackError]);

  useEffect(() => {
    if (!story || story.kind !== "image") return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      if (!paused) {
        progressRef.current = Math.min(1, progressRef.current + (now - last) / 5000);
        setProgress(progressRef.current);
        if (progressRef.current >= 1) { nextRef.current(); return; }
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [story?.id, story?.kind, paused]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || story?.kind !== "video") return;
    if (paused) video.pause();
    else video.play().catch((error: DOMException) => {
      if (videoRef.current !== video || error.name === "AbortError") return;
      applog.warn(`story video play failed id=${story.id} reason=${String(error)}`);
      if (error.name === "NotAllowedError") setGestureRequired(true);
      else setPlaybackError(true);
      setLoading(false);
    });
  }, [story?.id, story?.kind, paused]);
  useEffect(() => {
    if (story?.kind !== "video") return;
    let frame = 0;
    const tick = () => {
      const video = videoRef.current;
      if (video && Number.isFinite(video.duration) && video.duration > 0) {
        setProgress(Math.min(1, video.currentTime / video.duration));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [story?.id, story?.kind]);

  if (!story) return null;
  const sequence = stories.filter((item) => item.author_id === story.author_id);
  const position = sequence.findIndex((item) => item.id === story.id);

  const markSeen = () => {
    if (story.can_manage || story.author_id === userId || story.seen || reportedViews.current.has(story.id)) return;
    const id = story.id;
    reportedViews.current.add(id);
    void api.markStorySeen(id).then(() => onStoryChange(id, { seen: true })).catch(() => reportedViews.current.delete(id));
  };
  const showViews = async () => {
    setViewsOpen(true);
    setViews(undefined);
    setViewsFailed(false);
    try { setViews(await api.getStoryViews(story.id)); }
    catch { setViewsFailed(true); }
  };
  const saveDetails = async () => {
    if (editBusy) return;
    setEditBusy(true);
    try {
      const patch = await api.updateStory(story.id, story.channel_id ? { caption: draftCaption } : { caption: draftCaption, audience: draftAudience });
      onStoryChange(story.id, patch);
      setEditing(false);
    } catch (error) { toast.error((error as Error).message); }
    finally { setEditBusy(false); }
  };

  const setStoryLike = async (liked: boolean) => {
    if (pendingTap.current) window.clearTimeout(pendingTap.current.timer);
    pendingTap.current = null;
    if (likeBusy) return;
    setLikeBusy(true);
    try {
      const result = await api.likeStory(story.id, liked);
      onStoryChange(story.id, result);
    } catch (error) { toast.error((error as Error).message); }
    finally { setLikeBusy(false); }
  };
  const showHeart = (x: number, y: number) => {
    setHeartBurst({ x, y, key: Date.now() });
    if (burstTimer.current !== null) window.clearTimeout(burstTimer.current);
    burstTimer.current = window.setTimeout(() => setHeartBurst(null), 650);
  };
  const handleTap = (event: React.MouseEvent<HTMLDivElement>) => {
    if (paused || playbackError || gestureRequired) return;
    const now = Date.now();
    const old = pendingTap.current;
    if (old && old.storyId === story.id && now - old.at < 320 &&
        Math.hypot(event.clientX - old.x, event.clientY - old.y) < 80) {
      window.clearTimeout(old.timer);
      pendingTap.current = null;
      showHeart(event.clientX, event.clientY);
      if (!story.liked_by_me) void setStoryLike(true);
      return;
    }
    if (old) { window.clearTimeout(old.timer); pendingTap.current = null; }
    const side = event.clientX < event.currentTarget.getBoundingClientRect().left + event.currentTarget.clientWidth / 2;
    const timer = window.setTimeout(() => {
      pendingTap.current = null;
      if (side) previous(); else nextRef.current();
    }, 320);
    pendingTap.current = { storyId: story.id, at: now, x: event.clientX, y: event.clientY, timer };
  };
  const showComments = async () => {
    setCommentsOpen(true);
    setCommentLoading(true);
    try { setComments(await api.getStoryComments(story.id)); }
    catch (error) { toast.error((error as Error).message); }
    finally { setCommentLoading(false); }
  };
  const sendComment = async () => {
    const text = commentText.trim();
    if (!text || commentBusy) return;
    setCommentBusy(true);
    try {
      const comment = await api.addStoryComment(story.id, text);
      setComments((items) => [...items, comment]);
      setCommentText("");
      onStoryChange(story.id, { comments_count: story.comments_count + 1 });
    } catch (error) { toast.error((error as Error).message); }
    finally { setCommentBusy(false); }
  };
  const removeComment = async (commentId: string) => {
    try {
      await api.deleteStoryComment(story.id, commentId);
      setComments((items) => items.filter((item) => item.id !== commentId));
      onStoryChange(story.id, { comments_count: Math.max(0, story.comments_count - 1) });
    } catch (error) { toast.error((error as Error).message); }
  };
  const forward = async (targets: ShareTarget[], comment: string) => {
    const name = story.media_url.split("/").pop()?.split("?")[0] || (story.kind === "video" ? "story.mp4" : "story.jpg");
    try {
      for (const target of targets) {
        await api.sendMessageWithFile(target.id, {
          file_url: story.media_url,
          file_name: name,
          file_size: 0,
        }, `${t("История")} @${story.username}${comment ? `\n${comment}` : ""}`);
      }
      toast.success(t("История переслана"));
      return true;
    } catch (error) {
      toast.error((error as Error).message || t("Не удалось переслать историю"));
      return false;
    }
  };

  return createPortal(<>
    <div className="fixed inset-0 z-[200] bg-black text-white overflow-hidden" role="dialog" aria-modal="true" aria-label={t("История")}
      style={{ height: "100dvh" }}>
      {story.kind === "image" ? <img key={story.id} src={mediaUrl(story.media_url)} onLoad={markSeen} alt="" className="absolute inset-0 w-full h-full object-contain" />
        : <video key={story.id} ref={videoRef} src={mediaUrl(story.media_url)} autoPlay muted={muted} playsInline preload="auto"
          onLoadedMetadata={() => setLoading(false)} onPlaying={() => { setLoading(false); setPlaybackError(false); setGestureRequired(false); markSeen(); }}
          onWaiting={() => setLoading(true)} onEnded={next}
          onError={() => { applog.warn(`story video load failed id=${story.id} url=${story.media_url}`); setLoading(false); setPlaybackError(true); }}
          className="absolute inset-0 w-full h-full object-contain" />}

      <div className="absolute inset-0 z-10 touch-manipulation" onClick={handleTap} role="group" aria-label={t("Тапните для перехода, дважды — для лайка")}>
        <button type="button" className="absolute inset-y-0 left-0 w-1/2" aria-label={t("Предыдущая история")} />
        <button type="button" className="absolute inset-y-0 right-0 w-1/2" aria-label={t("Следующая история")} />
      </div>
      {heartBurst && <Heart key={heartBurst.key} aria-hidden fill="currentColor" strokeWidth={0}
        className="absolute z-20 w-24 h-24 pointer-events-none text-white animate-ping drop-shadow-lg"
        style={{ left: heartBurst.x - 48, top: heartBurst.y - 48 }} />}

      <header className="absolute inset-x-0 top-0 z-20 px-3 pt-[max(12px,env(safe-area-inset-top))] pb-10 bg-gradient-to-b from-black/75 to-transparent pointer-events-none">
        <div className="flex gap-1 mb-3" aria-label={t("Прогресс истории")}>
          {sequence.map((item, i) => <div key={item.id} className="h-[3px] flex-1 rounded-full bg-white/35 overflow-hidden">
            <div className="h-full bg-white" style={{ width: `${i < position ? 100 : i === position ? progress * 100 : 0}%` }} />
          </div>)}
        </div>
        <div className="flex items-center gap-2 min-h-10">
          <span className="w-9 h-9 shrink-0 rounded-full overflow-hidden"><Identicon id={story.author_id} avatarUrl={story.avatar_url || undefined} className="w-full h-full !rounded-full object-cover" /></span>
          <span className="font-semibold truncate flex-1 drop-shadow-sm">{story.username}</span>
          {story.kind === "video" && <button type="button" className="pointer-events-auto p-2 rounded-full bg-black/35" aria-label={muted ? t("Включить звук") : t("Выключить звук")}
            onClick={() => { const nextMuted = !muted; if (videoRef.current) videoRef.current.muted = nextMuted; setMuted(nextMuted); }}>
            {muted ? <VolumeX size={21} /> : <Volume2 size={21} />}</button>}
          {(story.can_manage || story.author_id === userId) && <button type="button" disabled={deleting} className="pointer-events-auto p-2 rounded-full bg-black/35" aria-label={t("Удалить историю")}
            onClick={() => { setDeleting(true); void onDelete(story.id).finally(() => setDeleting(false)); }}><Trash2 size={21} /></button>}
          {(story.can_manage || story.author_id === userId) && <button type="button" className="pointer-events-auto p-2 rounded-full bg-black/35"
            aria-label={t("Изменить историю")} onClick={() => {
              setDraftCaption(story.caption ?? "");
              setDraftAudience(story.audience ?? null);
              setEditing(true);
            }}><Pencil size={19} /></button>}
          <button type="button" className="pointer-events-auto p-2 rounded-full bg-black/35" aria-label={t("Закрыть")} onClick={onClose}><X size={24} /></button>
        </div>
      </header>

      {loading && <div className="absolute z-20 inset-0 flex items-center justify-center pointer-events-none"><Loader2 className="w-8 h-8 animate-spin drop-shadow" /></div>}
      {gestureRequired && <div className="absolute z-[15] inset-0 flex items-center justify-center bg-black/45">
        <button type="button" className="px-5 py-3 rounded-full bg-white text-black font-medium" onClick={() => {
          const video = videoRef.current;
          if (!video) return;
          video.muted = false;
          setMuted(false);
          void video.play().catch(() => { setGestureRequired(false); setPlaybackError(true); });
        }}>{t("Нажмите, чтобы включить видео со звуком")}</button>
      </div>}
      {playbackError && <div className="absolute z-[15] inset-0 flex flex-col items-center justify-center gap-3 bg-black/50">
        <span>{t("Не удалось воспроизвести видео")}</span>
        <button type="button" className="px-4 py-2 rounded-full bg-white text-black" onClick={() => {
          const video = videoRef.current;
          if (!video) return;
          setPlaybackError(false); video.load();
          void video.play().catch(() => setPlaybackError(true));
        }}>{t("Повторить")}</button>
      </div>}

      <footer className="absolute inset-x-0 bottom-0 z-20 px-5 pt-12 pb-[max(18px,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/80 to-transparent">
        {!!story.mentions?.length && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {story.mentions.map((m) => (
              <button
                key={m.user_id}
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose();
                  navigate(`/u/${encodeURIComponent(m.username)}`);
                }}
                className="rounded-full border border-white/15 bg-black/45 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md transition active:scale-95 hover:bg-black/65"
              >
                @{m.username}
              </button>
            ))}
          </div>
        )}
        {story.caption && <p className="mb-3 max-h-[24dvh] overflow-y-auto whitespace-pre-wrap break-words text-sm drop-shadow-sm">{story.caption}</p>}
        <div className="flex items-center justify-end gap-4">
        {(story.can_manage || story.author_id === userId) && <button type="button" onClick={() => void showViews()} aria-label={t("Просмотры")}
          className="mr-auto flex min-h-11 items-center gap-2 text-xs"><Eye size={21} />{t("Просмотры")}</button>}
        <button type="button" disabled={likeBusy} onClick={() => void setStoryLike(!story.liked_by_me)} aria-label={story.liked_by_me ? t("Убрать лайк") : t("Нравится")}
          className="min-w-11 flex flex-col items-center gap-0.5 active:scale-95"><Heart size={27} fill={story.liked_by_me ? "currentColor" : "none"} className={story.liked_by_me ? "text-rose-500" : ""} /><span className="text-xs tabular-nums">{story.likes_count || ""}</span></button>
        <button type="button" onClick={() => void showComments()} aria-label={t("Комментарии")}
          className="min-w-11 flex flex-col items-center gap-0.5 active:scale-95"><MessageCircle size={27} /><span className="text-xs tabular-nums">{story.comments_count || ""}</span></button>
        {!story.restricted_audience && <button type="button" onClick={() => setShareOpen(true)} aria-label={t("Переслать историю")}
          className="min-w-11 flex flex-col items-center gap-0.5 active:scale-95"><Send size={27} /><span className="text-xs">{t("Переслать")}</span></button>}
        </div>
      </footer>

      {viewsOpen && <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/60" onClick={() => setViewsOpen(false)}>
        <section role="dialog" aria-label={t("Просмотры")} className="flex max-h-[70dvh] w-full max-w-md flex-col rounded-t-3xl bg-surface-2 px-4 pb-[max(12px,var(--sab))] text-foreground"
          onClick={(event) => event.stopPropagation()}>
          <header className="flex shrink-0 items-center justify-between py-3">
            <span className="font-semibold">{t("Просмотры")}{views ? ` · ${views.count}` : ""}</span>
            <button type="button" onClick={() => setViewsOpen(false)} aria-label={t("Закрыть")}><X size={22} /></button>
          </header>
          <div className="min-h-0 overflow-y-auto">
            {viewsFailed ? <p className="py-3 text-sm">{t("Не удалось загрузить просмотры")}</p>
              : !views ? <Loader2 className="mx-auto my-3 animate-spin" />
              : views.viewers.length === 0 ? <p className="py-3 text-sm">{t("Пока никто не посмотрел историю")}</p>
              : views.viewers.map((viewer) => <div key={viewer.id} className="flex min-h-12 items-center gap-3">
                <Identicon id={viewer.id} avatarUrl={viewer.avatar_url} className="h-8 w-8" />
                <span className="min-w-0 flex-1 truncate">{viewer.username}</span>
                {viewer.liked && <Heart size={16} fill="currentColor" className="shrink-0 text-rose-500" aria-label={t("Понравилось")} />}
                <time className="shrink-0 text-xs text-subtle" dateTime={viewer.viewed_at}>
                  {new Date(viewer.viewed_at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                </time>
              </div>)}
          </div>
        </section>
      </div>}
      {editing && <div className="absolute inset-0 z-30 flex items-start justify-center bg-black/60 pt-[max(12px,var(--sat))]">
        <section role="dialog" aria-label={t("Изменить историю")} className="mx-3 grid w-full max-w-md gap-3 rounded-3xl bg-surface-2 p-4 text-foreground">
          <header className="flex items-center justify-between">
            <span className="font-semibold">{t("Изменить историю")}</span>
            <button type="button" disabled={editBusy} onClick={() => setEditing(false)} aria-label={t("Закрыть")}><X size={22} /></button>
          </header>
          <textarea aria-label={t("Подпись")} maxLength={2048} rows={3} value={draftCaption}
            className="resize-none rounded-xl bg-surface-3 p-3 text-base" onChange={(event) => setDraftCaption(event.target.value)} />
          {!story.channel_id && <button type="button" className="flex min-h-11 items-center justify-center gap-2 rounded-full bg-surface-3"
            disabled={editBusy} onClick={() => setAudienceOpen(true)}><Users size={17} />{t("Кто увидит историю")}</button>}
          <button type="button" className="min-h-11 rounded-full bg-primary font-semibold text-primary-foreground" disabled={editBusy}
            onClick={() => void saveDetails()}>{t("Сохранить")}</button>
        </section>
      </div>}
      {audienceOpen && !story.channel_id && <StoryAudience audience={draftAudience} onClose={() => setAudienceOpen(false)}
        onSave={(selected) => { setDraftAudience(selected); setAudienceOpen(false); }} />}

      {commentsOpen && <div className="absolute inset-0 z-30 flex items-end bg-black/55" onClick={() => setCommentsOpen(false)}>
        <section className="kb-lift w-full flex flex-col rounded-t-3xl bg-surface-2 text-foreground shadow-xl pb-[var(--sab)]"
          style={{
            minHeight: `min(45dvh, calc(100% - ${keyboard.height}px - var(--sat)))`,
            maxHeight: `min(75dvh, calc(100% - ${keyboard.height}px - var(--sat)))`,
            ...(keyboard.nativeLift ? {} : { translate: `0 calc(-1 * max(0px, ${keyboard.height}px - var(--sab)))` }),
          }}
          onClick={(event) => event.stopPropagation()} aria-label={t("Комментарии")}>
          <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-border"><span className="font-semibold">{t("Комментарии")} · {story.comments_count}</span>
            <button type="button" onClick={() => setCommentsOpen(false)} aria-label={t("Закрыть комментарии")}><X size={22} /></button></div>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
            {commentLoading ? <Loader2 className="animate-spin mx-auto" /> : comments.length === 0 ? <p className="text-center text-subtle">{t("Пока нет комментариев")}</p> : comments.map((comment) =>
              <div key={comment.id} className="flex items-start gap-3"><span className="w-8 h-8 shrink-0 rounded-full overflow-hidden"><Identicon id={comment.author_id} avatarUrl={comment.avatar_url || undefined} className="w-full h-full !rounded-full object-cover" /></span>
                <div className="min-w-0 flex-1"><span className="text-sm font-semibold">{comment.username}</span><p className="text-sm whitespace-pre-wrap break-words">{comment.text}</p></div>
                {(comment.author_id === userId || story.can_manage || story.author_id === userId) && <button type="button" aria-label={t("Удалить комментарий")} onClick={() => void removeComment(comment.id)}><Trash2 size={17} /></button>}
              </div>)}
          </div>
          <form className="shrink-0 flex items-center gap-2 px-4 py-3 border-t border-border" onSubmit={(event) => { event.preventDefault(); void sendComment(); }}>
            <input value={commentText} onChange={(event) => setCommentText(event.target.value)} maxLength={500} enterKeyHint="send" placeholder={t("Написать комментарий…")}
              className="min-w-0 flex-1 h-11 px-4 rounded-full bg-surface-3 text-foreground outline-none" />
            <button type="submit" disabled={!commentText.trim() || commentBusy} aria-label={t("Отправить комментарий")} className="w-11 h-11 rounded-full bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-50"><Send size={19} /></button>
          </form>
        </section>
      </div>}
    </div>
    <ShareToChat open={shareOpen} text="" title={t("Переслать историю")} onClose={() => setShareOpen(false)} onSend={forward} includeChannels zIndex={220} />
  </>, document.body);
}
