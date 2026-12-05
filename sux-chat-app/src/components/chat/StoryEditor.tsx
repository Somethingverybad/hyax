import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Crop, Eye, Loader2, Pause, Pencil, Play, Scissors, Smile, Type, Undo2, Users, X, type LucideIcon } from "lucide-react";
import type { StoryEdits } from "@/api/client";
import { COLORS, drawStroke, type Pt, type Stroke } from "@/components/PhotoEditor";
import { t } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import StoryAudience from "./StoryAudience";

type Tool = "text" | "draw" | "sticker" | "frame" | "trim";
type Label = Pt & { id: number; text: string; color: string; size: number };
type Layer = { kind: "stroke"; stroke: Stroke } | { kind: "label"; label: Label };

const WIDTH = 720;
const HEIGHT = 1280;
const MAX_VIDEO_SECONDS = 120;
const STICKERS = ["❤️", "🔥", "✨", "😍", "😂", "😎", "👀", "🎉", "🐈", "🌈", "👍", "💜"];
const BUTTON = "flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/[0.08] px-3 text-white transition-colors active:bg-white/20 aria-pressed:bg-white/20 focus-visible:outline focus-visible:outline-white disabled:opacity-40";
const videoTime = (seconds: number) => {
  const time = Math.floor(seconds);
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
};
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export default function StoryEditor({ file, onClose, onPublish, busy, progress, error }: {
  file: File;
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
  const [layers, setLayers] = useState<Layer[]>([]);
  const [stroke, setStroke] = useState<Stroke>();
  const [ready, setReady] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [playing, setPlaying] = useState(false);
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

  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const activeStroke = useRef<Stroke>();
  const drag = useRef<{ pointer: number; label?: number; offset?: Pt }>();
  const nextLabel = useRef(0);
  const isVideo = /\.(?:mp4|mov)$/i.test(file.name);
  const trim = isVideo && duration > 0 && (start > 0 || end < duration);
  // Plain uploads keep their original dimensions. Edited stories use the same
  // portrait frame in the preview and in the rendered media.
  const styled = layers.length > 0 || frame === "cover";
  const locked = busy || preparing;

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

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    for (const layer of layers) {
      if (layer.kind === "stroke") {
        drawStroke(ctx, layer.stroke);
        continue;
      }
      const { x, y, text: label, size, color: fill } = layer.label;
      ctx.save();
      ctx.font = `700 ${size}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,0.8)";
      ctx.shadowBlur = 9;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = fill;
      ctx.fillText(label, x, y, WIDTH - 52);
      ctx.restore();
    }
    if (stroke) drawStroke(ctx, stroke);
  }, [layers, stroke]);

  const point = (event: PointerEvent<HTMLCanvasElement>): Pt => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp((event.clientX - box.left) / box.width * WIDTH, 0, WIDTH),
      y: clamp((event.clientY - box.top) / box.height * HEIGHT, 0, HEIGHT),
    };
  };

  const pointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (locked || preview || drag.current || event.button !== 0) return;
    const origin = point(event);
    if (tool === "draw") {
      drag.current = { pointer: event.pointerId };
      activeStroke.current = { color, width: 9, erase: false, points: [origin] };
      setStroke(activeStroke.current);
    } else {
      const ctx = event.currentTarget.getContext("2d");
      const label = [...layers].reverse().find((layer) => {
        if (layer.kind !== "label" || !ctx) return false;
        const { x, y, size, text: value } = layer.label;
        ctx.font = `700 ${size}px system-ui, sans-serif`;
        const width = Math.min(WIDTH - 52, ctx.measureText(value).width);
        return Math.abs(origin.x - x) < width / 2 + 18 && Math.abs(origin.y - y) < size / 2 + 18;
      });
      if (label?.kind !== "label") return;
      drag.current = {
        pointer: event.pointerId, label: label.label.id,
        offset: { x: label.label.x - origin.x, y: label.label.y - origin.y },
      };
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const pointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    if (current?.pointer !== event.pointerId) return;
    const origin = point(event);
    if (current.label !== undefined && current.offset) {
      const offset = current.offset;
      setLayers((previous) => previous.map((layer) =>
        layer.kind === "label" && layer.label.id === current.label
          ? { kind: "label", label: { ...layer.label,
            x: clamp(origin.x + offset.x, 30, WIDTH - 30), y: clamp(origin.y + offset.y, 50, HEIGHT - 50) } }
          : layer));
    } else if (activeStroke.current) {
      activeStroke.current = { ...activeStroke.current, points: [...activeStroke.current.points, origin] };
      setStroke(activeStroke.current);
    }
  };

  const finishPointer = (event: PointerEvent<HTMLCanvasElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    const completed = activeStroke.current;
    activeStroke.current = undefined;
    drag.current = undefined;
    setStroke(undefined);
    if (completed) setLayers((previous) => [...previous, { kind: "stroke", stroke: completed }]);
  };

  const addLabel = (value: string, size: number) => {
    const normalized = value.trim();
    if (!normalized) return;
    const labelCount = layers.filter((layer) => layer.kind === "label").length;
    const label = { id: nextLabel.current++, text: normalized, x: WIDTH / 2, y: HEIGHT / 2 + (labelCount % 5) * 100, color, size };
    setLayers((previous) => [...previous, { kind: "label", label }]);
    setText("");
    setTool(undefined);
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
      const overlayCanvas = canvas.current;
      const overlay = layers.length && overlayCanvas
        ? await new Promise<Blob | null>((resolve) => overlayCanvas.toBlob(resolve, "image/png"))
        : undefined;
      if (layers.length && !overlay) throw new Error("empty overlay");
      onPublish({
        frame: styled ? frame : undefined,
        overlay: overlay ?? undefined,
        trim: trim ? { start, end } : undefined,
        caption,
        hours,
        audience,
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
    { id: "sticker", title: "Стикеры", label: "Эмодзи", Icon: Smile },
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
        else onClose();
      }}>
      <div className="mx-auto flex w-full max-w-lg shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-[max(8px,var(--sat))]">
        <button type="button" className={BUTTON} disabled={locked} aria-label={t(preview ? "Вернуться к редактированию" : "Закрыть")}
          onClick={preview ? closePreview : onClose}>
          {preview ? <ArrowLeft size={20} /> : <X size={20} />}
        </button>
        <span className="text-[15px] font-semibold">{t(preview ? "Предпросмотр" : "Новая история")}</span>
        {preview ? <div className="w-11" /> : <button type="button" className={BUTTON} disabled={!layers.length || locked}
          aria-label={t("Отменить последнее изменение")} onClick={() => setLayers((previous) => previous.slice(0, -1))}>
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
        {tool === "sticker" && <div className="mx-auto grid max-w-sm grid-cols-6 px-3 pt-2">
          {STICKERS.map((sticker) => <button key={sticker} type="button" className="min-h-11 rounded-lg text-2xl hover:bg-white/10" onClick={() => addLabel(sticker, 112)}>{sticker}</button>)}
        </div>}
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
            aria-pressed={tool === id} disabled={!ready || locked}
            className="flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-0.5 text-[11px] font-medium text-white/75 transition-colors active:bg-white/10 aria-pressed:bg-white/10 aria-pressed:text-white disabled:opacity-40"
            onClick={() => {
              video.current?.pause();
              setTool((current) => current === id ? undefined : id);
            }}>
            <Icon size={19} aria-hidden />
            <span className="max-w-full truncate">{t(label ?? title)}</span>
          </button>)}
        </div>}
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
          <div className="flex gap-2">
            <button type="button" disabled={locked} className={BUTTON}
              aria-label={t("Подпись")} onClick={() => { video.current?.pause(); setCaptionOpen(true); }}><Type size={17} /></button>
            <button type="button" disabled={locked} className={`${BUTTON} !min-w-0 flex-1 gap-2 text-sm`} onClick={() => {
              video.current?.pause();
              setAudienceOpen(true);
            }}><Users size={17} className="shrink-0" /><span className="truncate">{t(audience ? "Выбранные собеседники" : "Все собеседники")}</span></button>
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
          <button type="button" disabled={locked || (!ready && !mediaError)}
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
