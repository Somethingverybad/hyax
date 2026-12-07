import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AtSign, Check, ChevronDown, ChevronRight, Loader2, Maximize, Minimize, Pause, Pencil, Play, Scissors, Sticker, Trash2, Type, Undo2, Volume2, VolumeX, X, type LucideIcon } from "lucide-react";
import { api, type StoryChannel, type StoryEdits, type StoryMention } from "@/api/client";
import Identicon from "@/components/Identicon";
import { COLORS, type Pt, type Stroke } from "@/components/PhotoEditor";
import { t } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import { readCache } from "@/lib/session-cache";
import StoryAudience from "./StoryAudience";
import StoryStickerPicker from "./StoryStickerPicker";
import { HEIGHT, WIDTH, clamp, exportStoryLayers, hitOverlay, isAnimatedLayer, paintLayers, touchPair, transformOverlay, type Layer, type Overlay, type OverlayContent } from "./storyLayers";
import { MAX_ANIMATED_STICKERS, PHOTO_MOTION_SECONDS, STICKER_FPS, type StoryStickerMedia } from "./storyStickerMedia";

/**
 * Редактор истории в духе современных сторис: медиа на весь экран и не
 * меняет размер, инструменты — столбиком справа поверх кадра, текст
 * набирается прямо поверх затемнённого кадра, слой удаляется перетаскиванием
 * в корзину. Отдельного предпросмотра нет: что видно — то и публикуется.
 * Внизу, под большим пальцем, — кто увидит и срок (шторка настроек) и
 * кнопка «Опубликовать».
 */
type Tool = "text" | "draw" | "sticker" | "trim" | "caption" | "mentions" | "settings";
type OverlayGesture = {
  points: Map<number, Pt>;
  current: Overlay;
  changed: boolean;
};
type Composition = { layers: Layer[]; undo: Layer[][] };
const UNDO_LIMIT = 24;

const MAX_VIDEO_SECONDS = 120;
const OFFICIAL_CHANNEL = "c6e7f716-fbf6-425e-89b9-7630f1b6c540";
const EMOJI = ["❤️", "🔥", "✨", "😍", "😂", "🥹", "😎", "🤩", "👀", "🎉", "🥳", "💯", "🐈", "🐾", "🌈", "☀️",
  "🌙", "⭐", "🌸", "🍕", "☕", "🎶", "📍", "🎁", "👍", "🙏", "💪", "🤝", "💜", "💙", "💚", "🖤"];
const TEXT_SIZES = [{ size: 44, label: "S" }, { size: 58, label: "M" }, { size: 84, label: "L" }] as const;
const BRUSHES = [6, 12, 24] as const;
const HOURS = [6, 12, 24, 48] as const;
// Корзина в координатах холста: слой, отпущенный рядом, удаляется.
const TRASH = { x: WIDTH / 2, y: HEIGHT - 190, radius: 120 };
const GLASS = "grid size-11 shrink-0 place-items-center rounded-full border border-white/15 bg-black/40 text-white shadow-[0_2px_12px_rgba(0,0,0,0.25)] backdrop-blur-md transition active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40";
const PILL = "flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40";
const SHADOW = { filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.55))" };
const videoTime = (seconds: number) => {
  const time = Math.floor(seconds);
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
};

/** Шторка снизу поверх редактора: тёмная, со скруглением и «ручкой». */
function Sheet({ title, onClose, children, label, closeButton = true }: { title?: string; label: string; onClose: () => void; children: ReactNode; closeButton?: boolean }) {
  return <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/50" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label={label}
      className="story-sheet flex max-h-[min(78%,640px)] w-full max-w-md flex-col rounded-t-[28px] bg-[#1c1c1f] pb-[max(12px,var(--kb-sab,var(--sab)))] text-white shadow-[0_-8px_32px_rgba(0,0,0,0.45)]"
      onClick={(event) => event.stopPropagation()}>
      <div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />
      {title && <header className="flex min-h-12 shrink-0 items-center justify-between gap-2 py-1 pl-6 pr-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {closeButton && <button type="button" className="grid size-11 place-items-center rounded-full text-white/70 active:bg-white/10" aria-label={t("Закрыть")} onClick={onClose}><X size={22} /></button>}
      </header>}
      {children}
    </section>
  </div>;
}

export default function StoryEditor({ file, channels, onClose, onPublish, busy, progress, error, published = false }: {
  file: File;
  channels: StoryChannel[];
  onClose: () => void;
  onPublish: (edits?: StoryEdits) => void;
  busy: boolean;
  progress: number | null;
  error: string | null;
  published?: boolean;
}) {
  const [url, setUrl] = useState("");
  const [tool, setTool] = useState<Tool>();
  const [frame, setFrame] = useState<"fit" | "cover">("fit");
  const [color, setColor] = useState(COLORS[0]);
  const [text, setText] = useState("");
  const [textSize, setTextSize] = useState<number>(TEXT_SIZES[1].size);
  const [textScale, setTextScale] = useState(0.5);
  const [brush, setBrush] = useState<number>(BRUSHES[1]);
  const [stickerTab, setStickerTab] = useState<"sticker" | "emoji">("sticker");
  const [{ layers, undo }, setComposition] = useState<Composition>({ layers: [], undo: [] });
  const [selection, setSelection] = useState<number>();
  const [activeOverlay, setActiveOverlay] = useState<Overlay>();
  const [overTrash, setOverTrash] = useState(false);
  const [stroke, setStroke] = useState<Stroke>();
  const [ready, setReady] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [stickerLimit, setStickerLimit] = useState(false);
  const [position, setPosition] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const [nativeKeyboard, setNativeKeyboard] = useState(0);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [caption, setCaption] = useState("");
  const [mentions, setMentions] = useState<StoryMention[]>([]);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionPool, setMentionPool] = useState<{ id: string; username: string; avatar_url: string | null }[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [hours, setHours] = useState<typeof HOURS[number]>(24);
  const [audience, setAudience] = useState<string[] | null>(null);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [labels, setLabels] = useState(true);
  const [hint, setHint] = useState("");
  const [stageWidth, setStageWidth] = useState<number>();

  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const drawing = useRef<{ pointer: number; stroke: Stroke }>(undefined);
  const gesture = useRef<OverlayGesture>(undefined);
  const trashHit = useRef(false);
  const hintTimer = useRef<number>(undefined);
  const nextOverlay = useRef(0);
  const isVideo = /\.(?:mp4|mov)$/i.test(file.name);
  const trim = isVideo && duration > 0 && (start > 0 || end < duration);
  // Plain uploads keep their original dimensions. Edited stories use the same
  // portrait frame in the preview and in the rendered media.
  const styled = layers.length > 0 || frame === "cover";
  const locked = busy || preparing || published;
  const animated = layers.some(isAnimatedLayer);
  const photoTime = useRef(0);
  const me = readCache<{ id?: string; avatar_url?: string | null }>("user");
  const channel = channels.find((item) => item.id === channelId);
  const audienceLabel = channelId === OFFICIAL_CHANNEL ? t("Все пользователи")
    : channelId ? t("Подписчики канала") : t(audience ? "Выбранные собеседники" : "Все собеседники");
  // Во время набора текста, рисования и обрезки столбик инструментов прячется.
  const focused = tool === "text" || tool === "draw" || tool === "trim" || tool === "caption";

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  useEffect(() => {
    const onKeyboard = (event: Event) => {
      const { height, translate } = (event as CustomEvent<{ height: number; translate?: boolean }>).detail;
      setNativeKeyboard(translate ? height : 0);
    };
    window.addEventListener("hyax:keyboard", onKeyboard);
    return () => window.removeEventListener("hyax:keyboard", onKeyboard);
  }, []);

  // Подписи у значков видны первые секунды — дальше остаются одни значки.
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => setLabels(false), 3200);
    return () => window.clearTimeout(timer);
  }, [ready]);

  useEffect(() => () => window.clearTimeout(hintTimer.current), []);

  // Нижняя панель — ровно по ширине кадра (на компьютере кадр уже экрана).
  useEffect(() => {
    if (tool !== "mentions") return;
    let off = false;
    const q = mentionQuery.trim();
    const timer = window.setTimeout(async () => {
      setMentionLoading(true);
      try {
        if (q) {
          const found = await api.searchUsers(q);
          if (!off) setMentionPool(found.map((u) => ({ id: u.id, username: u.username, avatar_url: u.avatar_url ?? null })));
        } else {
          const contacts = await api.getStoryContacts();
          if (!off) setMentionPool(contacts);
        }
      } catch {
        if (!off) setMentionPool([]);
      } finally {
        if (!off) setMentionLoading(false);
      }
    }, q ? 220 : 0);
    return () => { off = true; window.clearTimeout(timer); };
  }, [tool, mentionQuery]);

  useLayoutEffect(() => {
    const target = stage.current;
    if (!target || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setStageWidth(target.clientWidth));
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const currentTime = () => isVideo ? Math.max(0, (video.current?.currentTime ?? start) - start) : photoTime.current;
    const selected = locked ? undefined : selection;
    // Над корзиной слой съёживается — видно, что он сейчас удалится.
    const dragged = activeOverlay && overTrash ? { ...activeOverlay, scale: activeOverlay.scale * 0.5 } : activeOverlay;
    paintLayers(target, layers, dragged, stroke, selected, currentTime());
    if (!animated || locked || stroke || activeOverlay || (isVideo && !playing)) return;
    let raf: number;
    let lastFrame = -1;
    let lastTick = performance.now();
    function animate(now: number) {
      if (!isVideo) photoTime.current = (photoTime.current + (now - lastTick) / 1000) % PHOTO_MOTION_SECONDS;
      lastTick = now;
      const time = currentTime();
      const frame = Math.floor(time * STICKER_FPS);
      if (frame !== lastFrame) {
        paintLayers(target, layers, undefined, undefined, selected, time);
        lastFrame = frame;
      }
      raf = requestAnimationFrame(animate);
    }
    raf = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(raf);
  }, [layers, activeOverlay, overTrash, stroke, selection, animated, isVideo, playing, locked, start, position]);

  const commit = (update: (previous: Layer[]) => Layer[]) => {
    setComposition((previous) => ({
      layers: update(previous.layers),
      undo: [...previous.undo.slice(1 - UNDO_LIMIT), previous.layers],
    }));
  };

  const undoEdit = () => {
    setSelection(undefined);
    setComposition((previous) => {
      const last = previous.undo[previous.undo.length - 1];
      return last ? { layers: last, undo: previous.undo.slice(0, -1) } : previous;
    });
  };

  const removeOverlay = (id: number) => {
    commit((previous) => previous.filter((layer) => layer.kind === "stroke" || layer.id !== id));
    setSelection(undefined);
  };

  const flash = (message: string) => {
    window.clearTimeout(hintTimer.current);
    setHint(message);
    hintTimer.current = window.setTimeout(() => setHint(""), 1400);
  };

  const openTool = (next: Tool) => {
    video.current?.pause();
    setSelection(undefined);
    setStickerLimit(false);
    if (next === "text") setTextScale((stage.current?.clientWidth ?? WIDTH / 2) / WIDTH);
    setTool(next);
  };

  const point = (event: PointerEvent<HTMLCanvasElement>, box = event.currentTarget.getBoundingClientRect()): Pt => ({
    x: (event.clientX - box.left) / box.width * WIDTH,
    y: (event.clientY - box.top) / box.height * HEIGHT,
  });

  const pointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (locked || event.button !== 0 || drawing.current) return;
    const target = event.currentTarget;
    const box = target.getBoundingClientRect();
    const origin = point(event, box);
    const current = gesture.current;
    if (current) {
      if (event.pointerType !== "touch" || current.points.size >= 2) return;
      current.points.set(event.pointerId, origin);
    } else if (tool === "draw") {
      const next = { color, width: brush, erase: false, points: [origin] };
      drawing.current = { pointer: event.pointerId, stroke: next };
      setStroke(next);
    } else {
      const ctx = target.getContext("2d");
      const item = ctx && [...layers].reverse().find((layer): layer is Overlay =>
        layer.kind !== "stroke" && hitOverlay(ctx, layer, origin, 44 * WIDTH / box.width));
      if (!item) {
        // Касание пустого места: первое снимает выделение, следующее — начинает текст.
        if (selection !== undefined) setSelection(undefined);
        else if (!tool) openTool("text");
        return;
      }
      setSelection(item.id);
      trashHit.current = false;
      gesture.current = {
        points: new Map([[event.pointerId, origin]]),
        current: item,
        changed: false,
      };
    }
    video.current?.pause();
    target.setPointerCapture(event.pointerId);
  };

  const pointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = gesture.current;
    if (current?.points.has(event.pointerId)) {
      const before = touchPair(current.points.values());
      const at = point(event);
      current.points.set(event.pointerId, at);
      const after = touchPair(current.points.values());
      current.current = transformOverlay(current.current, before, after);
      current.changed = true;
      const near = current.points.size === 1 && Math.hypot(at.x - TRASH.x, at.y - TRASH.y) < TRASH.radius;
      if (near !== trashHit.current) {
        trashHit.current = near;
        setOverTrash(near);
        if (near) navigator.vibrate?.(10);
      }
      setActiveOverlay(current.current);
    } else if (drawing.current?.pointer === event.pointerId) {
      const previous = drawing.current.stroke;
      const next = { ...previous, points: [...previous.points, point(event)] };
      drawing.current.stroke = next;
      setStroke(next);
    }
  };

  const finishPointer = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = gesture.current;
    if (current?.points.delete(event.pointerId)) {
      if (current.points.size) return;
      gesture.current = undefined;
      setActiveOverlay(undefined);
      setOverTrash(false);
      if (trashHit.current && event.type !== "pointercancel") {
        trashHit.current = false;
        removeOverlay(current.current.id);
        return;
      }
      trashHit.current = false;
      if (current.changed) {
        const transformed = current.current;
        commit((previous) => previous.map((layer) =>
          layer.kind !== "stroke" && layer.id === transformed.id ? transformed : layer));
      }
    } else if (drawing.current?.pointer === event.pointerId) {
      const completed = drawing.current.stroke;
      drawing.current = undefined;
      setStroke(undefined);
      if (event.type !== "pointercancel") commit((previous) => [...previous, { kind: "stroke", stroke: completed }]);
    }
  };

  const addOverlay = (content: OverlayContent) => {
    const id = nextOverlay.current++;
    const count = layers.filter((layer) => layer.kind !== "stroke").length;
    const overlay = { ...content, id, x: WIDTH / 2, y: HEIGHT / 2 + (count % 4) * 100, scale: 1, angle: 0 };
    commit((previous) => [...previous, overlay]);
    setSelection(id);
    setTool(undefined);
  };

  const addLabel = (value: string, size: number) => {
    const normalized = value.trim();
    if (!normalized) return;
    addOverlay({ kind: "text", text: normalized, color, size });
    setText("");
  };

  const finishText = () => {
    if (text.trim()) addLabel(text, textSize);
    else setTool(undefined);
  };

  const addSticker = (media: StoryStickerMedia) => {
    if (media.frames > 1 && layers.filter(isAnimatedLayer).length >= MAX_ANIMATED_STICKERS) {
      setStickerLimit(true);
      return;
    }
    setStickerLimit(false);
    const scale = 236 / Math.max(media.width, media.height);
    addOverlay({ kind: "sticker", media, width: media.width * scale, height: media.height * scale });
  };

  const seek = (time: number) => {
    const player = video.current;
    if (!player || player.readyState === 0) return;
    player.currentTime = time;
    setPosition(time);
  };

  const play = (from?: number) => {
    const player = video.current;
    if (!player) return;
    if (from !== undefined) seek(from);
    setPlaybackError(false);
    void player.play().catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setPlaybackError(true);
      applog.warn(`story editor playback failed: ${reason instanceof Error ? reason.name : "unknown"}`);
    });
  };

  const togglePlayback = () => {
    const player = video.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    const outsideClip = player.currentTime < start || player.currentTime >= end - 0.05;
    play(outsideClip ? start : undefined);
  };

  const toggleSound = () => {
    const player = video.current;
    if (!player) return;
    const next = !muted;
    player.muted = next;
    setMuted(next);
    if (!next && player.paused) play();
  };

  const toggleFrame = () => {
    const next = frame === "fit" ? "cover" : "fit";
    setFrame(next);
    flash(t(next === "cover" ? "Заполнить кадр" : "Вписать целиком"));
  };

  const onMediaError = (reason: string) => {
    setReady(false);
    setMediaError(true);
    applog.warn(`story editor media failed type=${file.type || "unknown"} reason=${reason}`);
  };

  const publish = async () => {
    if (locked) return;
    if (tool === "text" && text.trim()) addLabel(text, textSize);
    setTool(undefined);
    setSelection(undefined);
    setExportError(false);
    setPreparing(true);
    try {
      const exported = await exportStoryLayers(layers);
      onPublish({
        frame: styled ? frame : undefined,
        ...exported,
        trim: trim ? { start, end } : undefined,
        caption,
        hours,
        audience: channelId ? null : audience,
        channel_id: channelId,
        mentions: mentions.length ? mentions : undefined,
      });
    } catch {
      setExportError(true);
    } finally {
      setPreparing(false);
    }
  };

  const tools: { id: string; title: string; label?: string; Icon: LucideIcon; pressed?: boolean; onClick: () => void }[] = [
    { id: "text", title: "Текст", Icon: Type, onClick: () => openTool("text") },
    { id: "sticker", title: "Стикеры", Icon: Sticker, onClick: () => openTool("sticker") },
    { id: "draw", title: "Кисть", Icon: Pencil, onClick: () => openTool("draw") },
    { id: "mentions", title: "Отметить", Icon: AtSign, pressed: tool === "mentions" || mentions.length > 0, onClick: () => openTool("mentions") },
    { id: "frame", title: frame === "fit" ? "Заполнить кадр" : "Вписать целиком", label: "Кадр", Icon: frame === "fit" ? Maximize : Minimize, onClick: toggleFrame },
  ];
  if (isVideo && duration >= 0.5) tools.push({ id: "trim", title: "Обрезать видео", label: "Обрезка", Icon: Scissors, onClick: () => openTool("trim") });
  if (isVideo && duration > 0 && !mediaError) tools.push({ id: "sound", title: muted ? "Включить звук" : "Выключить звук", label: "Звук", Icon: muted ? VolumeX : Volume2, pressed: !muted, onClick: toggleSound });

  const palette = (
    <div className="flex justify-center gap-1 px-2" role="group" aria-label={t("Цвет")}>
      {COLORS.map((swatch, index) => <button type="button" key={swatch} aria-label={`${t("Цвет")} ${index + 1}`} aria-pressed={swatch === color}
        className="grid size-11 shrink-0 place-items-center rounded-full" onPointerDown={(event) => event.preventDefault()} onClick={() => setColor(swatch)}>
        <span className={`size-7 rounded-full border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,0.4)] transition-transform ${swatch === color ? "scale-125" : ""}`}
          style={{ background: swatch }} />
      </button>)}
    </div>
  );

  const doneButton = (onClick: () => void) => <button type="button" className={`${PILL} bg-white text-black`} onClick={onClick}>{t("Готово")}</button>;
  const busyLabel = progress === 100 ? t("Обработка…") : progress === null ? t("Загрузка…") : `${progress}%`;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t("Редактор историй")}
      className="fixed inset-x-0 top-[var(--vv-top,0px)] z-[240] flex flex-col overflow-hidden bg-black text-white"
      style={{ height: `min(var(--app-height, 100dvh), calc(100dvh - ${nativeKeyboard}px))` }}
      onKeyDown={(event) => {
        const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
        if ((event.key === "Delete" || event.key === "Backspace") && !typing && !tool && selection !== undefined && !locked) {
          event.preventDefault();
          removeOverlay(selection);
          return;
        }
        if (event.key !== "Escape" || locked) return;
        if (audienceOpen) setAudienceOpen(false);
        else if (tool === "text") finishText();
        else if (tool) setTool(undefined);
        else if (selection !== undefined) setSelection(undefined);
        else onClose();
      }}>
      <div className="relative grid min-h-0 flex-1 place-items-center overflow-hidden pt-[var(--sat)] [container-type:size] sm:p-4">
        <div ref={stage} className="relative aspect-[9/16] w-[min(100cqw,56.25cqh)] overflow-hidden rounded-[20px] bg-[#111]">
          {url && (isVideo
            ? <video ref={video} src={url} playsInline muted autoPlay preload="auto"
                className={`absolute inset-0 h-full w-full ${frame === "cover" ? "object-cover" : "object-contain"}`}
                onLoadedMetadata={(event) => {
                  const value = event.currentTarget.duration;
                  if (!Number.isFinite(value) || value <= 0) { onMediaError("invalid duration"); return; }
                  setDuration(value);
                  setEnd(Math.min(value, MAX_VIDEO_SECONDS));
                }}
                onLoadedData={() => setReady(true)}
                onPlaying={() => { setReady(true); setPlaying(true); setPlaybackError(false); }}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onTimeUpdate={(event) => {
                  const player = event.currentTarget;
                  setPosition(player.currentTime);
                  // Фрагмент крутится по кругу, как будет в истории.
                  if (end > 0 && player.currentTime >= end && !player.paused) {
                    if (tool === "trim") player.pause();
                    else player.currentTime = start;
                  }
                }}
                onError={(event) => onMediaError(`video ${event.currentTarget.error?.code ?? "unknown"}`)} />
            : <img src={url} alt="" draggable={false}
                className={`absolute inset-0 h-full w-full ${frame === "cover" ? "object-cover" : "object-contain"}`}
                onLoad={() => setReady(true)} onError={() => onMediaError("image decode")} />)}
          <canvas ref={canvas} width={WIDTH} height={HEIGHT} aria-hidden="true"
            className={`absolute inset-0 h-full w-full touch-none ${!ready && !mediaError ? "pointer-events-none" : ""}`}
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={pointerDown} onPointerMove={pointerMove}
            onPointerUp={finishPointer} onPointerCancel={finishPointer} onLostPointerCapture={finishPointer} />

          {/* Затемнение сверху и снизу — чтобы кнопки читались на светлом кадре. */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/45 to-transparent" />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-black/50 to-transparent" />

          {!ready && !mediaError && <div role="status" aria-label={t("Загрузка медиа…")}
            className="pointer-events-none absolute inset-0 grid place-items-center text-white/60">
            <Loader2 className="animate-spin" />
          </div>}
          {mediaError && <p className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-sm text-white/80">
            {t("Устройство не может показать этот файл. Можно опубликовать оригинал.")}
          </p>}

          {/* Верх: закрыть / отменить, справа — столбик инструментов. */}
          {!published && <div className="absolute left-3 top-3 flex gap-2">
            {tool !== "draw" && !focused && <button type="button" className={GLASS} disabled={locked} aria-label={t("Закрыть")} onClick={onClose}><X size={22} /></button>}
            {!!undo.length && (tool === "draw" || !focused) && <button type="button" className={GLASS} disabled={locked || !!activeOverlay || !!stroke}
              aria-label={t("Отменить последнее изменение")} onClick={undoEdit}><Undo2 size={20} /></button>}
          </div>}

          {!focused && !published && <div className="absolute right-3 top-3 flex flex-col items-end gap-2">
            {tools.map(({ id, title, label, Icon, pressed, onClick }) => <button key={id} type="button" aria-label={t(title)} title={t(title)}
              aria-pressed={pressed ?? tool === id} disabled={!ready && !mediaError || locked || !!activeOverlay || !!stroke}
              className="group flex items-center gap-2 disabled:opacity-40" onClick={onClick}>
              <span className={`rounded-full bg-black/30 px-2 py-0.5 text-[13px] font-semibold transition-opacity duration-500 ${labels ? "opacity-100" : "pointer-events-none opacity-0"}`} style={SHADOW}>{t(label ?? title)}</span>
              <span className={`${GLASS} group-aria-pressed:bg-white group-aria-pressed:text-black`}><Icon size={21} strokeWidth={2.2} aria-hidden /></span>
            </button>)}
          </div>}

          {tool === "draw" && <>
            <div className="absolute inset-x-0 top-3 flex justify-center gap-1" role="group" aria-label={t("Толщина кисти")}>
              {BRUSHES.map((width, index) => <button key={width} type="button" aria-pressed={brush === width} aria-label={`${t("Толщина кисти")} ${index + 1}`}
                className="grid size-11 place-items-center rounded-full aria-pressed:bg-white/20" onClick={() => setBrush(width)}>
                <span className="rounded-full shadow-[0_1px_4px_rgba(0,0,0,0.5)]" style={{ background: color, width: 6 + index * 6, height: 6 + index * 6 }} />
              </button>)}
            </div>
            <div className="absolute right-3 top-3">{doneButton(() => setTool(undefined))}</div>
            <div className="absolute inset-x-0 bottom-3">{palette}</div>
          </>}

          {tool === "trim" && <div className="absolute inset-x-3 bottom-3 grid gap-2 rounded-3xl bg-black/55 p-4 text-[13px] backdrop-blur-md">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{t("Обрезка")} · {videoTime(end - start)}</span>
              {doneButton(() => { setTool(undefined); play(start); })}
            </div>
            <label className="flex items-center gap-3">
              <span className="w-24 shrink-0 whitespace-nowrap tabular-nums text-white/70">{t("Начало")} {start.toFixed(1)} {t("с")}</span>
              <input className="h-8 w-full accent-white" type="range" min={Math.max(0, end - MAX_VIDEO_SECONDS)} max={Math.max(0, end - 0.5)} step={0.1}
                value={start} onChange={(event) => { const time = Number(event.target.value); setStart(time); seek(time); }} />
            </label>
            <label className="flex items-center gap-3">
              <span className="w-24 shrink-0 whitespace-nowrap tabular-nums text-white/70">{t("Конец")} {end.toFixed(1)} {t("с")}</span>
              <input className="h-8 w-full accent-white" type="range" min={Math.min(start + 0.5, duration)} max={duration} step="any"
                value={end} onChange={(event) => {
                  const time = Math.round(Number(event.target.value) * 10) / 10;
                  const nextEnd = clamp(time, Math.min(start + 0.5, duration), duration);
                  setEnd(nextEnd);
                  setStart(Math.max(start, nextEnd - MAX_VIDEO_SECONDS));
                  seek(nextEnd);
                }} />
            </label>
          </div>}

          {/* Низ кадра: видео и подпись. */}
          {!tool && !activeOverlay && !published && <div className="absolute inset-x-3 bottom-3 grid gap-2">
            {isVideo && ready && end > start && <div className="flex items-center gap-2 text-xs tabular-nums">
              <button type="button" className={GLASS} disabled={locked} aria-label={t(playing ? "Пауза" : "Воспроизвести фрагмент")} onClick={togglePlayback}>
                {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>
              <input type="range" aria-label={t("Позиция видео")} min={start} max={end} step="any"
                value={clamp(position, start, end)} disabled={locked}
                className="h-8 min-w-0 flex-1 accent-white"
                onChange={(event) => {
                  video.current?.pause();
                  seek(Number(event.target.value));
                }} />
              <span className="pr-1" style={SHADOW}>{videoTime(clamp(position - start, 0, end - start))} / {videoTime(end - start)}</span>
            </div>}
            {playbackError && !mediaError && <p role="status" className="rounded-2xl bg-black/55 px-3 py-2 text-center text-[13px] backdrop-blur-md">
              {t("Не удалось воспроизвести видео. Нажмите «Воспроизвести» ещё раз.")}
            </p>}
            {mentions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {mentions.map((m) => (
                  <button
                    key={m.user_id}
                    type="button"
                    disabled={locked}
                    onClick={() => setMentions((prev) => prev.filter((x) => x.user_id !== m.user_id))}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/50 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md"
                  >
                    @{m.username}
                    <X size={12} />
                  </button>
                ))}
              </div>
            )}
            {caption.trim()
              ? <button type="button" disabled={locked} aria-label={t("Изменить подпись")} onClick={() => openTool("caption")}
                  className="max-h-28 overflow-hidden whitespace-pre-wrap break-words rounded-2xl bg-black/60 px-4 py-3 text-left text-sm backdrop-blur-md">
                  {caption}
                </button>
              : <button type="button" disabled={locked} onClick={() => openTool("caption")}
                  className="mx-auto min-h-11 rounded-full border border-white/15 bg-black/45 px-5 text-sm font-medium text-white backdrop-blur-md active:scale-[0.97]">
                  {t("Добавить подпись…")}
                </button>}
          </div>}

          {/* Корзина: появляется, пока слой тащат; отпустить над ней — удалить. */}
          {activeOverlay && <div aria-hidden className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: `${TRASH.y / HEIGHT * 100}%` }}>
            <span className={`grid place-items-center rounded-full border-2 transition-all duration-150 ${overTrash ? "size-16 border-transparent bg-red-500 text-white" : "size-14 border-white bg-black/50 text-white backdrop-blur-md"}`}>
              <Trash2 size={overTrash ? 28 : 22} />
            </span>
          </div>}

          {hint && <p role="status" className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/60 px-4 py-2 text-sm font-semibold backdrop-blur-md">{hint}</p>}

          {published && <div role="status" className="absolute inset-0 grid place-items-center bg-black/45 backdrop-blur-sm">
            <div className="story-done flex flex-col items-center gap-4">
              <span className="story-done-badge grid size-20 place-items-center rounded-full bg-white text-black shadow-[0_0_48px_rgba(255,255,255,0.35)]"><Check size={40} strokeWidth={3} /></span>
              <span className="text-base font-semibold" style={SHADOW}>{t("История опубликована")}</span>
            </div>
          </div>}
        </div>
      </div>

      {/* Низ экрана, под большим пальцем: кто увидит и срок, кнопка публикации. */}
      <div className={`mx-auto grid w-full shrink-0 gap-2 px-3 pb-[max(12px,var(--kb-sab,var(--sab)))] pt-3 sm:px-0 ${tool === "text" || tool === "caption" || published ? "invisible" : ""}`}
        style={{ maxWidth: stageWidth ? Math.max(stageWidth, 320) : 448 }}>
        {(error || exportError) && <p role="alert" className="text-center text-[13px] text-red-300">
          {error || t("Не удалось сохранить оформление истории. Попробуйте ещё раз.")}
        </p>}
        <div className="flex items-center gap-2">
          <button type="button" disabled={locked} onClick={() => openTool("settings")} aria-label={t("Настройки истории")}
            className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-full bg-white/10 py-1.5 pl-1.5 pr-3 text-left transition active:scale-[0.98] disabled:opacity-50">
            <Identicon id={channel?.id ?? me?.id ?? "me"} avatarUrl={channel ? channel.avatar_url : me?.avatar_url ?? null} className="size-8 shrink-0" />
            <span className="grid min-w-0 flex-1 leading-tight">
              <span className="flex min-w-0 gap-1 text-sm font-semibold"><span className="truncate">{channel?.name ?? t("Моя история")}</span><span className="shrink-0 text-white/60">· {hours} {t("ч")}</span></span>
              <span className="flex min-w-0 items-center gap-0.5 text-xs text-white/60"><span className="truncate">{audienceLabel}</span><ChevronDown size={14} className="shrink-0" aria-hidden /></span>
            </span>
          </button>
          <button type="button" disabled={locked || !!activeOverlay || !!stroke || (!ready && !mediaError)} onClick={() => void publish()}
            className={`${PILL} relative min-h-12 shrink-0 overflow-hidden bg-white px-4 text-black min-[380px]:px-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_4px_16px_rgba(255,255,255,0.12)] disabled:opacity-60`}>
            {busy && progress !== null && progress < 100 && <span aria-hidden className="absolute inset-y-0 left-0 bg-black/10 transition-[width]" style={{ width: `${progress}%` }} />}
            <span className="relative flex items-center gap-1.5">
              {locked && !published ? <><Loader2 className="animate-spin" size={18} />{busy ? busyLabel : t("Готовим…")}</>
                : t("Опубликовать")}
            </span>
          </button>
        </div>
        {busy && <progress className="sr-only" aria-label={t(progress === 100 ? "Обработка истории" : "Загрузка истории")}
          value={progress === null || progress === 100 ? undefined : progress} max={100} />}
      </div>

      {/* Текст: набирается прямо поверх затемнённого кадра, в выбранном цвете и размере. */}
      {tool === "text" && <form className="absolute inset-0 z-20 flex flex-col bg-black/65 pt-[var(--sat)] backdrop-blur-[2px]"
        onSubmit={(event) => { event.preventDefault(); finishText(); }}
        onClick={(event) => { if (event.target === event.currentTarget) finishText(); }}>
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2 px-3 py-3">
          <div className="flex rounded-full bg-white/15 p-1" role="group" aria-label={t("Размер текста")}>
            {TEXT_SIZES.map(({ size, label }) => <button key={size} type="button" aria-pressed={textSize === size} aria-label={`${t("Размер текста")} ${label}`}
              className="grid h-9 min-w-11 place-items-center rounded-full font-bold aria-pressed:bg-white aria-pressed:text-black"
              style={{ fontSize: 11 + TEXT_SIZES.findIndex((item) => item.size === size) * 4 }}
              onPointerDown={(event) => event.preventDefault()} onClick={() => setTextSize(size)}>Aa</button>)}
          </div>
          <button type="submit" className={`${PILL} bg-white text-black`}>{t("Готово")}</button>
        </div>
        <div className="grid min-h-0 flex-1 place-items-center px-6" onClick={(event) => { if (event.target === event.currentTarget) finishText(); }}>
          <input autoFocus aria-label={t("Текст истории")} value={text} onChange={(event) => setText(event.target.value)} maxLength={90}
            className="w-full bg-transparent text-center font-bold caret-white outline-none placeholder:text-white/45"
            // Пока пусто — подсказка мельче, иначе на крупном размере не влезает в ширину.
            style={{ color, fontSize: text ? Math.max(18, textSize * textScale) : Math.min(22, Math.max(18, textSize * textScale)), textShadow: "0 2px 9px rgba(0,0,0,0.8)" }}
            placeholder={t("Напишите что-нибудь")} enterKeyHint="done" />
        </div>
        <div className="pb-[max(12px,var(--kb-sab,var(--sab)))] pt-2">{palette}</div>
      </form>}

      {tool === "caption" && <form className="absolute inset-0 z-20 flex flex-col justify-end bg-black/70 backdrop-blur-sm"
        onSubmit={(event) => { event.preventDefault(); setTool(undefined); }}
        onClick={(event) => { if (event.target === event.currentTarget) setTool(undefined); }}>
        <div className="story-sheet mx-auto grid w-full max-w-md gap-3 rounded-t-[28px] bg-[#1c1c1f] px-4 pb-[max(12px,var(--kb-sab,var(--sab)))] pt-3 shadow-[0_-8px_32px_rgba(0,0,0,0.45)]">
          <div className="flex items-center justify-between pl-2">
            <span className="text-base font-semibold">{t("Подпись")}</span>
            <button type="submit" className={`${PILL} bg-white text-black`}>{t("Готово")}</button>
          </div>
          <textarea autoFocus value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2048}
            rows={3} className="min-w-0 resize-none rounded-2xl bg-white/10 p-4 text-base outline-none placeholder:text-white/45 focus:bg-white/[0.14]"
            placeholder={t("Добавить подпись…")} aria-label={t("Подпись")} />
          {caption.length > 1800 && <span className="text-right text-xs tabular-nums text-white/50">{caption.length} / 2048</span>}
        </div>
      </form>}

      {tool === "mentions" && <Sheet title={t("Отметить людей")} label={t("Отметить людей")} onClose={() => setTool(undefined)}>
        <div className="px-4 pb-2">
          <input
            value={mentionQuery}
            onChange={(e) => setMentionQuery(e.target.value)}
            placeholder={t("Поиск по нику…")}
            className="w-full rounded-xl bg-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-white/45 outline-none focus:bg-white/[0.14]"
          />
          {mentions.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {mentions.map((m) => (
                <button
                  key={m.user_id}
                  type="button"
                  onClick={() => setMentions((prev) => prev.filter((x) => x.user_id !== m.user_id))}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-black"
                >
                  @{m.username}
                  <X size={12} />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
          {mentionLoading ? (
            <Loader2 className="mx-auto my-4 animate-spin text-white/60" />
          ) : mentionPool.length === 0 ? (
            <p className="py-4 text-center text-sm text-white/60">{t("Никого не найдено")}</p>
          ) : (
            mentionPool.map((u) => {
              const selected = mentions.some((m) => m.user_id === u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    setMentions((prev) =>
                      prev.some((m) => m.user_id === u.id)
                        ? prev.filter((m) => m.user_id !== u.id)
                        : prev.length >= 20
                          ? prev
                          : [...prev, { user_id: u.id, username: u.username }],
                    );
                  }}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left active:bg-white/10"
                >
                  <Identicon id={u.id} avatarUrl={u.avatar_url} className="size-8 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">@{u.username}</span>
                  <span className={`grid size-5 shrink-0 place-items-center rounded-full border ${selected ? "border-white bg-white text-black" : "border-white/35"}`}>
                    {selected && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </Sheet>}

      {tool === "sticker" && <Sheet label={t("Стикеры")} onClose={() => setTool(undefined)}>
        <div className="mx-4 mb-3 mt-2 flex shrink-0 rounded-full bg-white/10 p-1" role="tablist">
          {([["sticker", "Стикеры"], ["emoji", "Эмодзи"]] as const).map(([id, label]) => <button key={id} type="button" role="tab"
            aria-selected={stickerTab === id} onClick={() => setStickerTab(id)}
            className="min-h-9 flex-1 rounded-full text-sm font-semibold text-white/70 aria-selected:bg-white aria-selected:text-black">{t(label)}</button>)}
        </div>
        {stickerTab === "sticker" ? <StoryStickerPicker onAdd={addSticker} />
          : <div className="grid min-h-0 grid-cols-8 gap-1 overflow-y-auto px-3 pb-2">
            {EMOJI.map((emoji) => <button key={emoji} type="button" className="grid aspect-square min-h-11 place-items-center rounded-xl text-[28px] active:bg-white/10" onClick={() => addLabel(emoji, 112)}>{emoji}</button>)}
          </div>}
        {stickerLimit && <p role="status" className="px-4 pt-2 text-center text-[13px] text-white/70">{t("До {count} анимированных стикеров на историю", { count: MAX_ANIMATED_STICKERS })}</p>}
      </Sheet>}

      {tool === "settings" && <Sheet title={t("Настройки истории")} label={t("Настройки истории")} closeButton={false} onClose={() => setTool(undefined)}>
        <div className="grid min-h-0 gap-6 overflow-y-auto px-6 pb-4 pt-2">
          {channels.length > 0 && <section className="grid gap-3">
            <h3 className="text-[13px] font-semibold text-white/60">{t("Опубликовать от имени")}</h3>
            <div className="-mx-6 flex gap-2 overflow-x-auto px-6 [scrollbar-width:none]">
              {[null, ...channels].map((item) => {
                const selected = (item?.id ?? null) === channelId;
                return <button key={item?.id ?? "me"} type="button" aria-pressed={selected}
                  className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-white/10 py-1.5 pl-1.5 pr-4 text-sm font-semibold aria-pressed:bg-white aria-pressed:text-black"
                  onClick={() => { setChannelId(item?.id ?? null); setAudience(null); }}>
                  <Identicon id={item?.id ?? me?.id ?? "me"} avatarUrl={item ? item.avatar_url : me?.avatar_url ?? null} className="size-8" />
                  <span className="max-w-40 truncate">{item?.name ?? t("Мой профиль")}</span>
                </button>;
              })}
            </div>
          </section>}
          <section className="grid gap-3">
            <h3 className="text-[13px] font-semibold text-white/60">{t("Кто увидит")}</h3>
            {channelId ? <p className="rounded-2xl bg-white/[0.06] px-4 py-3 text-sm">{audienceLabel}</p>
              : <div className="grid gap-2">
                {([
                  { all: true, title: "Все собеседники", note: t("Люди с подтверждённым возрастом 18+, с которыми есть личная переписка") },
                  { all: false, title: "Выбранные", note: audience?.length ? `${t("Выбрано")}: ${audience.length}` : t("Только те, кого отметите") },
                ] as const).map(({ all, title, note }) => {
                  const selected = all ? audience === null : audience !== null;
                  return <button key={title} type="button" aria-pressed={selected}
                    className="flex min-h-14 items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 text-left aria-pressed:bg-white/[0.12]"
                    onClick={() => all ? setAudience(null) : setAudienceOpen(true)}>
                    <span className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${selected ? "border-white bg-white text-black" : "border-white/40"}`}>
                      {selected && <Check size={14} strokeWidth={3} />}
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-sm font-semibold">{t(title)}</span>
                      <span className="text-xs text-white/60">{note}</span>
                    </span>
                    {!all && <ChevronRight size={18} className="shrink-0 text-white/50" />}
                  </button>;
                })}
              </div>}
          </section>
          <section className="grid gap-3">
            <h3 className="text-[13px] font-semibold text-white/60">{t("Сколько живёт история")}</h3>
            <div className="flex rounded-full bg-white/10 p-1" role="group" aria-label={t("Срок истории")}>
              {HOURS.map((value) => <button key={value} type="button" aria-pressed={hours === value} onClick={() => setHours(value)}
                className="min-h-10 flex-1 rounded-full text-sm font-semibold text-white/70 aria-pressed:bg-white aria-pressed:text-black">{value} {t("ч")}</button>)}
            </div>
          </section>
        </div>
        <div className="shrink-0 px-6 pt-2">
          <button type="button" className={`${PILL} min-h-12 w-full bg-white text-black`} onClick={() => setTool(undefined)}>{t("Готово")}</button>
        </div>
      </Sheet>}

      {audienceOpen && <StoryAudience audience={audience ?? []} withAll={false} onClose={() => setAudienceOpen(false)}
        onSave={(selected) => { setAudience(selected?.length ? selected : null); setAudienceOpen(false); }} />}
    </div>, document.body,
  );
}
