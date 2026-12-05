import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Crop, Eye, Loader2, Pause, Pencil, Play, Scissors, Smile, Sticker, Type, Undo2, Users, X, type LucideIcon } from "lucide-react";
import type { StoryChannel, StoryEdits } from "@/api/client";
import { COLORS, type Pt, type Stroke } from "@/components/PhotoEditor";
import { t } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import StoryAudience from "./StoryAudience";
import StoryStickerPicker from "./StoryStickerPicker";
import { HEIGHT, WIDTH, clamp, exportStoryLayers, hitOverlay, isAnimatedLayer, paintLayers, touchPair, transformOverlay, type Layer, type Overlay, type OverlayContent } from "./storyLayers";
import { MAX_ANIMATED_STICKERS, PHOTO_MOTION_SECONDS, STICKER_FPS, type StoryStickerMedia } from "./storyStickerMedia";

type Tool = "text" | "draw" | "emoji" | "sticker" | "frame" | "trim";
type OverlayGesture = {
  points: Map<number, Pt>;
  current: Overlay;
  changed: boolean;
};
type Composition = { layers: Layer[]; undo: Layer[][] };
const UNDO_LIMIT = 24;

const MAX_VIDEO_SECONDS = 120;
const EMOJI = ["❤️", "🔥", "✨", "😍", "😂", "😎", "👀", "🎉", "🐈", "🌈", "👍", "💜"];
const BUTTON = "flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/[0.08] px-3 text-white transition-colors active:bg-white/20 aria-pressed:bg-white/20 focus-visible:outline focus-visible:outline-white disabled:opacity-40";
const videoTime = (seconds: number) => {
  const time = Math.floor(seconds);
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
};

export default function StoryEditor({ file, channels, onClose, onPublish, busy, progress, error }: {
  file: File;
  channels: StoryChannel[];
  onClose: () => void;
  onPublish: (edits?: StoryEdits) => void;
  busy: boolean;
  progress: number | null;
  error: string | null;
}) {
  const [url, setUrl] = useState("");
  const [tool, setTool] = useState<Tool>();
  const [preview, setPreview] = useState(false);
  const [frame, setFrame] = useState<"fit" | "cover">("fit");
  const [color, setColor] = useState(COLORS[0]);
  const [text, setText] = useState("");
  const [{ layers, undo }, setComposition] = useState<Composition>({ layers: [], undo: [] });
  const [selection, setSelection] = useState<number>();
  const [activeOverlay, setActiveOverlay] = useState<Overlay>();
  const [stroke, setStroke] = useState<Stroke>();
  const [ready, setReady] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [playing, setPlaying] = useState(false);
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
  const [captionOpen, setCaptionOpen] = useState(false);
  const [hours, setHours] = useState<6 | 12 | 24 | 48>(24);
  const [audience, setAudience] = useState<string[] | null>(null);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [channelId, setChannelId] = useState<string | null>(null);

  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const drawing = useRef<{ pointer: number; stroke: Stroke }>();
  const gesture = useRef<OverlayGesture>();
  const nextOverlay = useRef(0);
  const isVideo = /\.(?:mp4|mov)$/i.test(file.name);
  const trim = isVideo && duration > 0 && (start > 0 || end < duration);
  // Plain uploads keep their original dimensions. Edited stories use the same
  // portrait frame in the preview and in the rendered media.
  const styled = layers.length > 0 || frame === "cover";
  const locked = busy || preparing;
  const animated = layers.some(isAnimatedLayer);
  const photoTime = useRef(0);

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

  useLayoutEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const currentTime = () => isVideo && preview ? Math.max(0, (video.current?.currentTime ?? start) - start) : photoTime.current;
    const selected = preview ? undefined : selection;
    paintLayers(target, layers, activeOverlay, stroke, selected, currentTime());
    if (!animated || locked || stroke || activeOverlay || (isVideo && preview && !playing)) return;
    let raf: number;
    let lastFrame = -1;
    let lastTick = performance.now();
    function animate(now: number) {
      if (!(isVideo && preview)) {
        photoTime.current += (now - lastTick) / 1000;
        if (preview) photoTime.current %= PHOTO_MOTION_SECONDS;
      }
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
  }, [layers, activeOverlay, stroke, selection, preview, animated, isVideo, playing, locked, start, position]);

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

  const point = (event: PointerEvent<HTMLCanvasElement>, box = event.currentTarget.getBoundingClientRect()): Pt => ({
    x: (event.clientX - box.left) / box.width * WIDTH,
    y: (event.clientY - box.top) / box.height * HEIGHT,
  });

  const pointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (locked || preview || event.button !== 0 || drawing.current) return;
    const target = event.currentTarget;
    const box = target.getBoundingClientRect();
    const origin = point(event, box);
    const current = gesture.current;
    if (current) {
      if (event.pointerType !== "touch" || current.points.size >= 2) return;
      current.points.set(event.pointerId, origin);
    } else if (tool === "draw") {
      const next = { color, width: 9, erase: false, points: [origin] };
      drawing.current = { pointer: event.pointerId, stroke: next };
      setStroke(next);
    } else {
      const ctx = target.getContext("2d");
      const item = ctx && [...layers].reverse().find((layer): layer is Overlay =>
        layer.kind !== "stroke" && hitOverlay(ctx, layer, origin, 44 * WIDTH / box.width));
      setSelection(item ? item.id : undefined);
      if (!item) return;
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
      current.points.set(event.pointerId, point(event));
      const after = touchPair(current.points.values());
      current.current = transformOverlay(current.current, before, after);
      current.changed = true;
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

  const play = (sound: boolean, from?: number) => {
    const player = video.current;
    if (!player) return;
    player.muted = !sound;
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
    play(preview, outsideClip ? start : undefined);
  };

  const openPreview = () => {
    if (tool === "text" && text.trim()) addLabel(text, 58);
    setTool(undefined);
    photoTime.current = 0;
    setPreview(true);
    if (isVideo && duration && !mediaError) play(true, start);
  };

  const closePreview = () => {
    video.current?.pause();
    setCaptionOpen(false);
    setPreview(false);
  };

  const onMediaError = (reason: string) => {
    setReady(false);
    setMediaError(true);
    applog.warn(`story editor media failed type=${file.type || "unknown"} reason=${reason}`);
  };

  const publish = async () => {
    if (locked) return;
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
      });
    } catch {
      setExportError(true);
    } finally {
      setPreparing(false);
    }
  };

  const tools: { id: Tool; title: string; label?: string; Icon: LucideIcon }[] = [
    { id: "text", title: "Текст", Icon: Type },
    { id: "draw", title: "Рисовать", label: "Кисть", Icon: Pencil },
    { id: "emoji", title: "Эмодзи", Icon: Smile },
    { id: "sticker", title: "Стикеры", Icon: Sticker },
    { id: "frame", title: "Кадр", Icon: Crop },
  ];
  if (isVideo && duration >= 0.5) tools.push({ id: "trim", title: "Обрезать видео", label: "Обрезка", Icon: Scissors });

  const palette = (
    <div className="mx-auto grid max-w-sm grid-cols-8 px-2">
      {COLORS.map((swatch, index) => <button type="button" key={swatch} aria-label={`${t("Цвет")} ${index + 1}`} aria-pressed={swatch === color}
        className="grid h-11 min-w-0 place-items-center rounded-full" onPointerDown={(event) => event.preventDefault()} onClick={() => setColor(swatch)}>
        <span className={`h-6 w-6 rounded-full border border-white/30 ${swatch === color ? "ring-2 ring-white ring-offset-2 ring-offset-black" : ""}`}
          style={{ background: swatch }} />
      </button>)}
    </div>
  );

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t(preview ? "Предпросмотр истории" : "Редактор историй")}
      className="fixed inset-x-0 top-[var(--vv-top,0px)] z-[240] flex flex-col overflow-hidden bg-[#141416] text-white"
      style={{ height: `min(var(--app-height, 100dvh), calc(100dvh - ${nativeKeyboard}px))` }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || locked) return;
        if (captionOpen) setCaptionOpen(false);
        else if (audienceOpen) setAudienceOpen(false);
        else if (preview) closePreview();
        else if (tool) setTool(undefined);
        else if (selection !== undefined) setSelection(undefined);
        else onClose();
      }}>
      <div className="mx-auto flex w-full max-w-lg shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-[max(8px,var(--sat))]">
        <button type="button" className={BUTTON} disabled={locked} aria-label={t(preview ? "Вернуться к редактированию" : "Закрыть")}
          onClick={preview ? closePreview : onClose}>
          {preview ? <ArrowLeft size={20} /> : <X size={20} />}
        </button>
        <span className="text-[15px] font-semibold">{t(preview ? "Предпросмотр" : "Новая история")}</span>
        {preview ? <div className="w-11" /> : <button type="button" className={BUTTON} disabled={!undo.length || locked || !!activeOverlay || !!stroke}
          aria-label={t("Отменить последнее изменение")} onClick={undoEdit}>
          <Undo2 size={20} />
        </button>}
      </div>

      <div className="relative grid min-h-0 flex-1 place-items-center overflow-hidden bg-[#080809] [container-type:size]">
        <div className="relative aspect-[9/16] w-[min(100cqw,56.25cqh)] overflow-hidden bg-black">
          {url && (isVideo
            ? <video ref={video} src={url} playsInline muted={!preview} autoPlay preload="auto"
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
                  if (end > 0 && player.currentTime >= end && !player.paused) player.pause();
                }}
                onError={(event) => onMediaError(`video ${event.currentTarget.error?.code ?? "unknown"}`)} />
            : <img src={url} alt="" draggable={false}
                className={`absolute inset-0 h-full w-full ${frame === "cover" ? "object-cover" : "object-contain"}`}
                onLoad={() => setReady(true)} onError={() => onMediaError("image decode")} />)}
          <canvas ref={canvas} width={WIDTH} height={HEIGHT} aria-hidden="true"
            className={`absolute inset-0 h-full w-full touch-none ${!layers.length && tool !== "draw" ? "invisible" : ""} ${preview || !ready ? "pointer-events-none" : ""}`}
            onContextMenu={(event) => event.preventDefault()}
            onPointerDown={pointerDown} onPointerMove={pointerMove}
            onPointerUp={finishPointer} onPointerCancel={finishPointer} onLostPointerCapture={finishPointer} />
          {preview && caption.trim() && <p aria-label={t("Подпись к истории")}
            className="absolute inset-x-0 bottom-0 max-h-[40%] overflow-y-auto whitespace-pre-wrap break-words bg-black/75 px-4 py-3 text-sm">
            {caption}
          </p>}
          {!ready && !mediaError && <div role="status" aria-label={t("Загрузка медиа…")}
            className="pointer-events-none absolute inset-0 grid place-items-center text-white/60">
            <Loader2 className="animate-spin" />
          </div>}
          {mediaError && <p className="absolute inset-x-4 top-1/2 -translate-y-1/2 text-center text-sm text-white/80">
            {t("Устройство не может показать этот файл. Можно опубликовать оригинал.")}
          </p>}
        </div>
      </div>

      {isVideo && ready && end > start && tool !== "trim" && <div
        className="mx-auto flex w-full max-w-md shrink-0 items-center gap-3 px-4 text-xs tabular-nums text-white/65">
        <span aria-hidden>{videoTime(clamp(position - start, 0, end - start))}</span>
        <input type="range" aria-label={t("Позиция видео")} min={start} max={end} step="any"
          value={clamp(position, start, end)} disabled={locked}
          className="h-8 min-w-0 flex-1 accent-white"
          onChange={(event) => {
            video.current?.pause();
            seek(Number(event.target.value));
          }} />
        <span aria-hidden>{videoTime(end - start)}</span>
      </div>}

      {!preview && tool && <div className="shrink-0 border-b border-white/10 pb-2 pt-2">
        {tool === "text" && <>
          <form className="mx-auto flex max-w-md gap-2 px-4" onSubmit={(event) => { event.preventDefault(); addLabel(text, 58); }}>
            <input autoFocus aria-label={t("Текст истории")} value={text} onChange={(event) => setText(event.target.value)} maxLength={90}
              className="min-w-0 flex-1 rounded-xl bg-white/10 px-3 text-base outline-white" placeholder={t("Текст истории")} enterKeyHint="done" />
            <button type="submit" className={BUTTON} aria-label={t("Добавить текст")} disabled={!text.trim()}><Check size={20} /></button>
          </form>
          {palette}
        </>}
        {tool === "draw" && palette}
        {tool === "emoji" && <div className="mx-auto grid max-w-sm grid-cols-6 px-3 pt-2">
          {EMOJI.map((emoji) => <button key={emoji} type="button" className="min-h-11 rounded-lg text-2xl hover:bg-white/10" onClick={() => addLabel(emoji, 112)}>{emoji}</button>)}
        </div>}
        {tool === "sticker" && <StoryStickerPicker onAdd={addSticker} />}
        {tool === "frame" && <div className="flex justify-center gap-2 px-3 pt-2">
          <button type="button" className={BUTTON} aria-pressed={frame === "fit"} onClick={() => setFrame("fit")}>{t("Вписать")}</button>
          <button type="button" className={BUTTON} aria-pressed={frame === "cover"} onClick={() => setFrame("cover")}>{t("Заполнить")}</button>
        </div>}
        {tool === "trim" && <div className="mx-auto grid max-w-md gap-1 px-4 pt-2 text-xs">
          <label className="flex items-center gap-3">
            <span className="min-w-20">{t("Начало")} {start.toFixed(1)} {t("с")}</span>
            <input className="w-full accent-white" type="range" min={Math.max(0, end - MAX_VIDEO_SECONDS)} max={Math.max(0, end - 0.5)} step={0.1}
              value={start} onChange={(event) => { const time = Number(event.target.value); setStart(time); seek(time); }} />
          </label>
          <label className="flex items-center gap-3">
            <span className="min-w-20">{t("Конец")} {end.toFixed(1)} {t("с")}</span>
            <input className="w-full accent-white" type="range" min={Math.min(start + 0.5, duration)} max={duration} step="any"
              value={end} onChange={(event) => {
                const time = Math.round(Number(event.target.value) * 10) / 10;
                const nextEnd = clamp(time, Math.min(start + 0.5, duration), duration);
                setEnd(nextEnd);
                setStart(Math.max(start, nextEnd - MAX_VIDEO_SECONDS));
                seek(nextEnd);
              }} />
          </label>
        </div>}
      </div>}

      {preview && captionOpen && <form className="mx-auto flex w-full max-w-md shrink-0 items-end gap-2 px-4 pt-3"
        onSubmit={(event) => { event.preventDefault(); setCaptionOpen(false); }}>
        <textarea autoFocus value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2048}
          rows={2} className="min-w-0 flex-1 resize-none rounded-xl bg-white/10 p-3 text-base"
          placeholder={t("Добавить подпись…")} aria-label={t("Подпись")} />
        <button type="submit" className={BUTTON} aria-label={t("Готово")}><Check size={20} /></button>
      </form>}

      <div className="flex shrink-0 flex-col gap-3 px-4 pt-3 pb-[max(10px,var(--kb-sab,var(--sab)))]">
        {!preview && <div className="mx-auto flex w-full max-w-md gap-1">
          {tools.map(({ id, title, label, Icon }) => <button key={id} type="button" aria-label={t(title)} title={t(title)}
            aria-pressed={tool === id} disabled={!ready || locked || !!activeOverlay || !!stroke}
            className="flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-0.5 text-[11px] font-medium text-white/75 transition-colors active:bg-white/10 aria-pressed:bg-white/10 aria-pressed:text-white disabled:opacity-40"
            onClick={() => {
              video.current?.pause();
              setSelection(undefined);
              setStickerLimit(false);
              setTool((current) => current === id ? undefined : id);
            }}>
            <Icon size={19} aria-hidden />
            <span className="max-w-full truncate">{t(label ?? title)}</span>
          </button>)}
        </div>}
        {stickerLimit && tool === "sticker" && <p role="status" className="text-center text-sm text-white/75">{t("До {count} анимированных стикеров на историю", { count: MAX_ANIMATED_STICKERS })}</p>}
        {busy && <progress className="mx-auto h-1 w-full max-w-md accent-white"
          aria-label={t(progress === 100 ? "Обработка истории" : "Загрузка истории")}
          value={progress === null || progress === 100 ? undefined : progress} max={100} />}
        {playbackError && !mediaError && <p role="status" className="text-center text-sm text-white/75">
          {t("Не удалось воспроизвести видео. Нажмите «Воспроизвести» ещё раз.")}
        </p>}
        {(error || exportError) && <p role="alert" className="text-center text-sm text-red-300">
          {error || t("Не удалось сохранить оформление истории. Попробуйте ещё раз.")}
        </p>}
        {preview && <div className="mx-auto grid w-full max-w-md gap-2">
          {channels.length > 0 && <label className="flex min-h-11 items-center gap-3 rounded-full bg-white/10 px-4 text-sm">
            <span className="shrink-0 text-white/70">{t("Опубликовать от имени")}</span>
            <select aria-label={t("Опубликовать от имени")} value={channelId ?? ""} disabled={locked}
              className="min-w-0 flex-1 bg-transparent text-right text-white outline-none"
              onChange={(event) => { setChannelId(event.target.value || null); setAudience(null); }}>
              <option value="" className="bg-[#111]">{t("Мой профиль")}</option>
              {channels.map((channel) => <option key={channel.id} value={channel.id} className="bg-[#111]">{channel.name}</option>)}
            </select>
          </label>}
          <div className="flex gap-2">
            <button type="button" disabled={locked} className={BUTTON}
              aria-label={t("Подпись")} onClick={() => { video.current?.pause(); setCaptionOpen(true); }}><Type size={17} /></button>
            <button type="button" disabled={locked || !!channelId} className={`${BUTTON} !min-w-0 flex-1 gap-2 text-sm`} onClick={() => {
              video.current?.pause();
              setAudienceOpen(true);
            }}><Users size={17} className="shrink-0" /><span className="truncate">{channelId === "c6e7f716-fbf6-425e-89b9-7630f1b6c540" ? t("Все пользователи") : channelId ? t("Подписчики канала") : t(audience ? "Выбранные собеседники" : "Все собеседники")}</span></button>
            <select aria-label={t("Срок истории")} value={hours} disabled={locked} className="min-h-11 rounded-full bg-white/10 px-3 text-sm"
              onChange={(event) => setHours(Number(event.target.value) as typeof hours)}>
              {([6, 12, 24, 48] as const).map((value) => <option key={value} value={value} className="bg-[#111]">{value} {t("ч")}</option>)}
            </select>
          </div>
        </div>}
        <div className="mx-auto flex w-full max-w-md items-center gap-2">
          {isVideo && duration > 0 && !mediaError && <button type="button" className={BUTTON} disabled={locked}
            aria-label={t(playing ? "Пауза" : "Воспроизвести фрагмент")} onClick={togglePlayback}>
            {playing ? <Pause size={20} /> : <Play size={20} />}
          </button>}
          <button type="button" disabled={locked || !!activeOverlay || !!stroke || (!ready && !mediaError)}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-black transition-colors hover:bg-white/85 disabled:opacity-50"
            onClick={preview ? () => void publish() : openPreview}>
            {locked ? <Loader2 className="animate-spin" size={18} /> : preview ? <Check size={18} /> : <Eye size={18} />}
            {busy ? (progress === 100 ? t("Обработка истории…") : progress === null ? t("Загрузка истории…") : `${t("Загрузка истории")} ${progress}%`)
              : t(preview ? "Опубликовать историю" : "Предпросмотр")}
          </button>
        </div>
      </div>
      {audienceOpen && <StoryAudience audience={audience} onClose={() => setAudienceOpen(false)}
        onSave={(selected) => { setAudience(selected); setAudienceOpen(false); }} />}
    </div>, document.body,
  );
}
