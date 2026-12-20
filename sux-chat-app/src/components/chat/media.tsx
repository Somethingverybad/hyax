import { focusCamera, framePoint } from "@/lib/cameraFocus";
import type { RecordZoom } from "@/lib/recordZoom";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LoadingSkeleton } from "@/components/LoadingSkeleton";
import { createPortal } from "react-dom";
import { Paperclip, Download, ListPlus, Play, Pause, RotateCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMediaUrl, useResilientImageUrl } from "@/hooks/use-media-url";
import { useNearView } from "@/hooks/use-near-view";
import { markMediaSeen, mediaSeen } from "@/lib/mediaSeen";
import { saveFileToDevice } from "@/lib/saveFile";
import VideoJsPlayer from "@/components/VideoJsPlayer";
import { currentTrack, fmtTime, usePlayer } from "@/lib/player";
import { fmtNoteTime, inlineNote, noteCurrentTime, openNoteBig, seekNote, startNote, toggleNote, useNoteHost, useVideoNoteSlice } from "@/lib/videoNote";
import { useCachedVideoNote } from "@/lib/videoNoteCache";
import { t as tr } from "@/lib/i18n";
import { videoNoteShape, type VideoNoteShape } from "@/lib/videoNoteShape";

/**
 * Медиа сообщений, общие для переписки (ChatWindow) и ленты канала
 * (ChannelView): картинка, видеофайл, файл строкой, видео-«треугольник» и
 * живое превью с камеры. Вынесены из ChatWindow, когда в каналы добавили
 * вложения — чтобы пост и сообщение выглядели одинаково.
 */

/** Является ли вложение картинкой — по расширению имени или ссылки. */
export const isImageFile = (fileName: string | null | undefined, fileUrl: string | null | undefined): boolean => {
  if (!fileName && !fileUrl) return false;
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp'];
  const checkString = fileName || fileUrl || '';
  return imageExtensions.some(ext => checkString.toLowerCase().endsWith(ext));
};

export const isVideoFile = (fileName: string | null | undefined, fileUrl: string | null | undefined): boolean => {
  const s = (fileName || fileUrl || '').toLowerCase();
  return ['.mp4', '.mov', '.m4v', '.webm'].some(ext => s.endsWith(ext));
};

/** Музыка/аудио как вложение — играет в пузыре, а не качается. */
export const isAudioFile = (fileName: string | null | undefined, fileUrl: string | null | undefined): boolean => {
  const s = (fileName || fileUrl || '').toLowerCase().split('?')[0];
  return ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.weba'].some(ext => s.endsWith(ext));
};

/** Аудиофайл в переписке и в ленте канала: играет в общем плеере с очередью
 *  (см. @/lib/player) — музыка не обрывается при переходе в другой чат.
 *  Строка показывает название, прогресс и состояние; скачать можно кнопкой
 *  справа. Файл, отправленный как «Файл» (download_only), тоже сюда — для
 *  музыки скачивание вместо воспроизведения сбивало с толку. */
export const MessageAudioFile = ({ raw, name, isOwn, onSave, onPlay, onAdd }: {
  raw: string; name: string | null; isOwn: boolean;
  onSave: (url: string, name: string) => void;
  /** Запустить очередь этого чата с этого трека; без обработчика — просто строка. */
  onPlay?: () => void;
  /** Этот трек — в плейлист (PlaylistPicker); без обработчика кнопки нет. */
  onAdd?: () => void;
}) => {
  const [nearRef, near] = useNearView();
  const src = useMediaUrl(near ? raw : null);
  const s = usePlayer();
  const cur = currentTrack();
  const mine = !!cur && cur.raw === raw;
  const title = (name || tr("Аудио")).replace(/\.[^.]+$/, "");
  const frac = mine && s.duration ? Math.min(1, s.time / s.duration) : 0;

  // Длинное название прокручиваем, а не растягиваем пузырь: с названиями вроде
  // «Faint (Official Music Video) [4K UPGRADE]» карточка вылезала за край
  // экрана. Сдвиг считаем по факту — CSS не знает, поместился ли текст.
  const titleRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const extra = el.scrollWidth - el.clientWidth;
    setShift(extra > 4 ? extra : 0);
  }, [title]);

  return (
    <div ref={nearRef} className={cn(
      // Потолок ширины обязателен: обрезка текста сама по себе не мешает
      // карточке растянуться под всё название.
      // Цвет карточки — от цвета текста пузыря (.att-card), а не из темы.
      "att-card flex items-center gap-2.5 p-2 rounded-lg border min-w-[14rem] max-w-[min(72vw,22rem)]",
    )}>
      <button type="button" onClick={() => onPlay?.()} disabled={!onPlay} className="w-9 h-9 shrink-0 rounded-md flex items-center justify-center bg-black/20 disabled:opacity-50" aria-label={mine && s.playing ? tr("Пауза") : tr("Играть")}>
        {mine && s.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </button>
      <div className="flex-1 min-w-0">
        <div className="text-sm overflow-hidden whitespace-nowrap">
          <span
            ref={titleRef}
            className={cn("inline-block max-w-full align-bottom truncate", shift > 0 && mine && "audio-title-run")}
            style={shift > 0 && mine ? ({ "--shift": `-${shift}px` } as React.CSSProperties) : undefined}
            title={title}
          >
            {title}
          </span>
        </div>
        <div className="mt-1 h-1.5 rounded-full bg-black/20 overflow-hidden">
          <div className="h-full rounded-full bg-current opacity-80" style={{ width: `${frac * 100}%` }} />
        </div>
        <div className="mt-0.5 text-[11px] opacity-85 tabular-nums">
          {mine ? `${fmtTime(s.time)}${s.duration ? ` / ${fmtTime(s.duration)}` : ""}` : tr("Нажми, чтобы слушать")}
        </div>
      </div>
      {onAdd && (
        <button
          type="button"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAdd(); }}
          className="p-1 rounded hover:bg-background/50 transition-colors shrink-0"
          title={tr("В плейлист")}
          aria-label={tr("В плейлист")}
        >
          <ListPlus className="w-4 h-4" />
        </button>
      )}
      <button
        type="button"
        onClick={(e) => { e.preventDefault(); if (src) onSave(src, name || "audio"); }}
        className="p-1 rounded hover:bg-background/50 transition-colors shrink-0"
        title={tr("Сохранить файл")}
      >
        <Download className="w-4 h-4" />
      </button>
    </div>
  );
};

/** Под несколькими треками сообщения или поста: все разом в плейлист
 *  (в шторке отмечены все — лишние можно снять). */
export const AudioAddAll = ({ count, onClick }: { count: number; onClick: () => void }) => (
  <button
    type="button"
    onClick={(e) => { e.preventDefault(); e.stopPropagation(); onClick(); }}
    className="flex items-center gap-1.5 px-1 py-0.5 text-small font-medium opacity-85 hover:opacity-100"
  >
    <ListPlus className="w-4 h-4" /> {tr("Все в плейлист · {n}", { n: count })}
  </button>
);

/** Вписывает натуральный размер в бокс превью (240×192), не увеличивая. */
export const previewSize = (dims: { w: number; h: number }, maxW = 240, maxH = 192) => {
  const scale = Math.min(maxW / dims.w, maxH / dims.h, 1);
  return { width: Math.round(dims.w * scale), height: Math.round(dims.h * scale) };
};

/** Одиночное фото или видео в пузыре — на всю его ширину: подпись, ответ или
 *  пересылка бывают шире картинки, и рядом с ней оставалось пустое место.
 *  Не уже превью (на узком экране — не шире 62vw), высота — по пропорциям,
 *  но не выше 420px (дальше кадр обрезается по краям, без пустых полос). */
const fillBox = (dims: { w: number; h: number } | null | undefined, maxW: number, maxH: number, fallback: { width: number; height: number }): React.CSSProperties => {
  if (!dims) return fallback;
  const p = previewSize(dims, maxW, maxH);
  return { width: "100%", minWidth: `min(${p.width}px, 62vw)`, aspectRatio: `${dims.w} / ${dims.h}`, maxHeight: 420 };
};

/** Размеры медиа с сервера (ffprobe при загрузке) → {w,h} или null. */
export const dimsOf = (w?: number | null, h?: number | null) => (w && h ? { w, h } : null);

/** Заглушка на время загрузки медиа: место уже зарезервировано по размерам,
 *  а внутри — скелетон «Мяты» (палочки «X» играют в пинг-понг). */
/** Микропревью из сообщения (24 px, data-URI): размытое и чуть увеличенное,
 *  чтобы края размытия не просвечивали. Decoding sync — рисуется в том же кадре. */
export const Micro = ({ src }: { src: string }) => (
  <img src={src} alt="" aria-hidden decoding="sync" draggable={false}
    className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
    style={{ filter: "blur(10px)", transform: "scale(1.12)" }} />
);

export const MediaSkeleton = ({ className }: { className?: string }) => (
  <LoadingSkeleton className={cn("block w-full h-full", className)} />
);

/** Треугольная маска — форма наших видео-сообщений вместо круглых «кружков». */
export const TRIANGLE = "polygon(50% 0%, 100% 100%, 0% 100%)";

/** Треугольник со скруглёнными углами (clip-path: path в пикселях — у
 *  видео-сообщений размер постоянный). d — насколько срезан каждый угол;
 *  flip — вершиной вниз. Команды пути одинаковые в обе стороны, поэтому
 *  переворот анимируется переходом clip-path. */
export function triClip(w: number, h: number, flip = false, d = Math.min(w, h) * 0.09) {
  const T = [w / 2, flip ? h : 0], R = [w, flip ? 0 : h], L = [0, flip ? 0 : h];
  const along = (a: number[], b: number[]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    return [a[0] + (dx * d) / len, a[1] + (dy * d) / len];
  };
  const f = (p: number[]) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  return `path('M ${f(along(T, R))} L ${f(along(R, T))} Q ${f(R)} ${f(along(R, L))} L ${f(along(L, R))} Q ${f(L)} ${f(along(L, T))} L ${f(along(T, L))} Q ${f(T)} ${f(along(T, R))} Z')`;
}

/** Та же фигура маской (SVG data-URL): Android WebView на части прошивок
 *  (Samsung One UI) кладёт <video> в отдельный слой композитора и clip-path
 *  обёртки для него игнорирует — кромка режется треугольником, а само видео
 *  остаётся чёрным квадратом. Маска идёт другим путём композитора и слой
 *  видео режет; вместе с clip-path вреда нет. */
export function triMask(w: number, h: number, flip = false) {
  const d = triClip(w, h, flip).replace(/^path\('/, "").replace(/'\)$/, "");
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'><path d='${d}' fill='black'/></svg>`)}")`;
}

/** Скруглённый параллелограмм той же квадратной видео-заметки. */
export function parallelogramClip(w: number, h: number, d = Math.min(w, h) * 0.07, mirror = false) {
  const points = mirror
    ? [[w * 0.74, 0], [0, 0], [w * 0.26, h], [w, h]]
    : [[w * 0.26, 0], [w, 0], [w * 0.74, h], [0, h]];
  const toward = (a: number[], b: number[]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    return [a[0] + dx * d / len, a[1] + dy * d / len];
  };
  const f = (p: number[]) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  return `path('M ${f(toward(points[0], points[1]))} ` + points.map((p, i) =>
    `L ${f(toward(points[(i + 1) % 4], p))} Q ${f(points[(i + 1) % 4])} ${f(toward(points[(i + 1) % 4], points[(i + 2) % 4]))}`
  ).join(" ") + " Z')";
}

export const noteClip = (w: number, h: number, shape: VideoNoteShape, mirror = false) =>
  shape === "parallelogram" ? parallelogramClip(w, h, Math.min(w, h) * 0.07, mirror) : triClip(w, h, shape === "down");

export const VideoNoteShapeIcon = ({ shape, size = 20 }: { shape: VideoNoteShape; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
    {shape === "parallelogram"
      ? <path d="M7 4h14l-4 16H3L7 4Z" />
      : shape === "down" ? <path d="M2.5 5h19L12 21 2.5 5Z" /> : <path d="M12 3 21.5 19h-19L12 3Z" />}
  </svg>
);

const noteMask = (w: number, h: number, shape: VideoNoteShape) => {
  const d = noteClip(w, h, shape).replace(/^path\('/, "").replace(/'\)$/, "");
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'><path d='${d}' fill='black'/></svg>`)}")`;
};

/** Стеклянно-мятная рамка видео-сообщения: кромка — градиент как у палочек
 *  «X», мягкая тень, блик стекла поверх видео. Внутренний треугольник
 *  отступает от кромки на rim по нормали к каждой стороне (вершина у
 *  треугольника острая, поэтому сверху отступ больше — иначе боковая кромка
 *  выходила вдвое тоньше нижней). */
export const GlassTriangle = ({ size, rim = 3, flip = false, shape, className, innerClassName, onClick, children }: {
  size: number; rim?: number; flip?: boolean; shape?: VideoNoteShape; className?: string; innerClassName?: string; onClick?: () => void; children?: React.ReactNode;
}) => {
  const apex = rim * Math.sqrt(5);             // rim / sin(угла при вершине / 2), tg = 1/2
  const h = size - rim - apex;
  // Переворот — как карточка вокруг горизонтальной оси: форма меняется в
  // середине, когда треугольник стоит ребром и подмены не видно.
  const chosen = shape ?? videoNoteShape(flip);
  const [shown, setShown] = useState<VideoNoteShape>(chosen);
  const [turning, setTurning] = useState(false);
  useEffect(() => {
    if (chosen === shown) { setTurning(false); return; }
    setTurning(true);
    const half = window.setTimeout(() => setShown(chosen), 180);
    const end = window.setTimeout(() => setTurning(false), 380);
    return () => { window.clearTimeout(half); window.clearTimeout(end); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen]);
  return (
    <div className={cn("relative shrink-0", turning && "tri-turn", className)} data-flip={shown === "down" ? "1" : undefined} data-shape={shown}
      style={{ width: size, height: size, transition: "width .3s cubic-bezier(.2,.8,.2,1), height .3s cubic-bezier(.2,.8,.2,1)" }} onClick={onClick}>
      {/* Тень — отдельный размытый треугольник позади, а не filter: drop-shadow
          на всей рамке: тот перерисовывался с каждым кадром видео и скелетона,
          и в WebKit лента при прокрутке дёргалась. */}
      <div className="absolute inset-0 tri-shadow-layer" aria-hidden>
        <div className="absolute inset-0 bg-black/25" style={{ clipPath: noteClip(size, size, shown) }} />
      </div>
      <div className="absolute inset-0 tri-rim" style={{ clipPath: noteClip(size, size, shown) }} />
      <div className={cn("absolute overflow-hidden", innerClassName ?? "bg-black")}
        style={{
          top: shown === "parallelogram" ? rim : shown === "down" ? rim : apex,
          left: shown === "parallelogram" ? rim : (size - h) / 2,
          width: shown === "parallelogram" ? size - 2 * rim : h,
          height: shown === "parallelogram" ? size - 2 * rim : h,
          clipPath: noteClip(shown === "parallelogram" ? size - 2 * rim : h, shown === "parallelogram" ? size - 2 * rim : h, shown),
          WebkitMaskImage: noteMask(shown === "parallelogram" ? size - 2 * rim : h, shown === "parallelogram" ? size - 2 * rim : h, shown),
          maskImage: noteMask(shown === "parallelogram" ? size - 2 * rim : h, shown === "parallelogram" ? size - 2 * rim : h, shown),
          WebkitMaskSize: "100% 100%", maskSize: "100% 100%", WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat",
          isolation: "isolate", willChange: "transform",
          // Увеличение треугольника на месте (VideoNote big): геометрия едет плавно.
          transition: "top .3s cubic-bezier(.2,.8,.2,1), left .3s cubic-bezier(.2,.8,.2,1), width .3s cubic-bezier(.2,.8,.2,1), height .3s cubic-bezier(.2,.8,.2,1)",
        }}>
        {children}
        <div className="tri-sheen absolute inset-0 pointer-events-none" />
      </div>
    </div>
  );
};

const initialScale = () => 1;
const noSubscription = () => () => {};
const distance = (points: React.TouchList) =>
  Math.hypot(points[0].clientX - points[1].clientX, points[0].clientY - points[1].clientY);

export function ZoomControl({ zoom }: { zoom: RecordZoom }) {
  const scale = useSyncExternalStore(zoom.subscribe, zoom.get);
  return (
    <div className="tri-glass flex items-center rounded-full h-11 pr-4" onPointerDown={e => e.stopPropagation()}>
      <button type="button" className="w-12 h-11 text-sm font-semibold tabular-nums text-primary"
        aria-label={tr("Сбросить масштаб")} onClick={() => zoom.set(1)}>{scale}×</button>
      <input type="range" min={1} max={3} step={0.1} value={scale} aria-label={tr("Масштаб камеры")}
        aria-valuetext={scale + "×"} onChange={e => zoom.set(e.target.valueAsNumber)}
        className="w-[min(28vw,112px)] h-11 touch-none accent-primary" />
    </div>
  );
}

/** Живое изображение с камеры во время записи. */
export const LivePreview = ({ zoom, stream, dimmed, facing, flip, shape, size = 160 }: { zoom: RecordZoom | null; stream: MediaStream | null; dimmed: boolean; facing: "user" | "environment"; flip?: boolean; shape?: VideoNoteShape; size?: number }) => {
  const scale = useSyncExternalStore(zoom?.subscribe ?? noSubscription, zoom?.get ?? initialScale);
  const pinch = useRef<{ distance: number; scale: number } | null>(null);
  const suppressTap = useRef(false);
  const [target, setTarget] = useState<{ x: number; y: number } | null>(null);
  const request = useRef(0);
  useEffect(() => {
    setTarget(null);
    return () => { request.current++; };
  }, [stream]);
  useEffect(() => {
    if (!target) return;
    const timeout = window.setTimeout(() => setTarget(null), 850);
    return () => window.clearTimeout(timeout);
  }, [target]);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream;
      ref.current.play().catch(() => {});
    }
  }, [stream]);
  return (
    <div className="touch-none shrink-0"
      onTouchStart={e => {
        const touches = e.touches;
        if (touches.length === 1) suppressTap.current = false;
        if (!zoom || touches.length !== 2) return;
        suppressTap.current = true;
        pinch.current = { distance: distance(touches), scale: zoom.get() };
      }}
      onTouchMove={e => {
        if (!pinch.current?.distance || e.touches.length !== 2) return;
        zoom?.set(pinch.current.scale * distance(e.touches) / pinch.current.distance);
      }}
      onTouchEnd={() => { pinch.current = null; }}
      onTouchCancel={() => { pinch.current = null; }}>
      <GlassTriangle size={size} flip={flip} shape={shape}>
        <video
          onClick={async e => {
            e.stopPropagation();
            if (suppressTap.current) { suppressTap.current = false; return; }
            const track = stream?.getVideoTracks()[0];
            const video = e.currentTarget;
            if (!track || dimmed || !video.videoWidth || !video.videoHeight) return;
            const frame = video.parentElement!.getBoundingClientRect();
            const x = e.clientX, y = e.clientY;
            const front = facing === "user";
            const point = framePoint(video.getBoundingClientRect(), video.videoWidth, video.videoHeight, front, x, y);
            const id = ++request.current;
            const applied = await focusCamera(track, point, front).catch(() => false);
            if (request.current === id && applied) setTarget({ x: x - frame.left, y: y - frame.top });
          }}
          ref={ref}
          muted
          playsInline
          className={cn("absolute inset-0 w-full h-full object-cover transition-opacity", dimmed && "opacity-40")}
          style={{ transform: `scale(${facing === "user" ? -scale : scale}, ${scale})` }}
        />
        {target && <span aria-hidden className="pointer-events-none absolute h-11 w-11 rounded-lg border-2 border-primary shadow-md"
          style={{ left: target.x - 22, top: target.y - 22 }} />}
      </GlassTriangle>
    </div>
  );
};

/** Видео-сообщение в переписке: тап — воспроизведение со звуком. */
// Картинка сообщения: своя показывается из локального blob мгновенно, чужая —
// по временной подписанной ссылке (S3) или локально (/media).
export const MessageImage = ({ raw, thumb, name, dims, preview, localMap, onOpen, onError }: {
  /** Микропревью (data-URI) — размытое под картинкой вместо скелетона. */
  preview?: string | null;
  /** WebP-миниатюра для быстрого показа в пузыре; при клике открывается оригинал raw. */
  thumb?: string | null;
  raw: string; name: string | null; dims?: { w: number; h: number } | null;
  localMap: Map<string, string>; onOpen: (url: string, name: string) => void; onError: () => void;
}) => {
  const localBlob = raw.startsWith("blob:") ? raw : localMap.get(raw);
  // Подпись и загрузка — строго когда картинка рядом с видимой частью ленты (use-near-view).
  const [nearRef, near] = useNearView();
  const seen = mediaSeen(raw);
  const { src: remoteSrc, retryKey, retrying, failed, handleError: handleRemoteError, retryNow } = useResilientImageUrl(
    raw,
    thumb,
    !localBlob && near,
  );
  const src = localBlob || remoteSrc;
  const [loaded, setLoaded] = useState(!!localBlob);

  useEffect(() => {
    setLoaded(!!localBlob);
  }, [raw, localBlob]);

  return (
    <div ref={nearRef} className="msg-media relative rounded-lg overflow-hidden max-w-full bg-black/15" style={fillBox(dims, 240, 192, { width: 160, height: 112 })}>
      {!loaded && !failed && (preview ? <Micro src={preview} /> : !seen ? <MediaSkeleton className="absolute inset-0" /> : null)}
      {(localBlob || near) && src && (localBlob || (!retrying && !failed)) && (
        <img
          key={localBlob ? "local" : retryKey}
          src={src}
          alt={name || tr("Изображение")}
          loading="lazy"
          decoding="async"
          // absolute: натуральный размер картинки не должен раздувать пузырь (ширина — от бокса).
          className={cn("absolute inset-0 w-full h-full object-cover cursor-pointer block", seen ? "" : "transition-opacity duration-200", loaded ? "opacity-100" : "opacity-0")}
          onLoad={() => { setLoaded(true); markMediaSeen(raw); }}
          onClick={() => onOpen(src, name || "image")}
          onError={localBlob ? onError : () => { setLoaded(false); handleRemoteError(); }}
        />
      )}
      {!localBlob && failed && (
        <button
          type="button"
          onClick={retryNow}
          className="absolute inset-0 flex items-center justify-center bg-surface-2/80 text-subtle active:opacity-80"
          aria-label={tr("Повторить загрузку")}
        >
          <RotateCw className="w-5 h-5" />
        </button>
      )}
    </div>
  );
};

/** Плеер на весь экран — как в Telegram: тап по превью, а не встроенный
 *  плеер в пузыре. Порталом на body: пузырь может быть внутри transform. */
const VideoViewer = ({ src, poster, fileName, onClose }: { src: string; poster?: string | null; fileName?: string; onClose: () => void }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Свайп вниз закрывает, как у картинок (ImageViewer): видео едет за пальцем,
  // фон светлеет; не дотянули — возвращается. Нижняя полоса — системные
  // кнопки плеера (перемотка, звук), там жест не начинаем.
  const [drag, setDrag] = useState(0);
  const pan = useRef<{ id: number; y: number; at: number; on: boolean } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientY > r.bottom - 72) return;
    pan.current = { id: e.pointerId, y: e.clientY, at: performance.now(), on: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const p = pan.current;
    if (!p || p.id !== e.pointerId) return;
    const dy = e.clientY - p.y;
    if (!p.on && dy > 12) p.on = true;
    if (p.on) setDrag(Math.max(0, dy));
  };
  const onUp = (e: React.PointerEvent) => {
    const p = pan.current;
    if (!p || p.id !== e.pointerId) return;
    pan.current = null;
    const dy = e.clientY - p.y;
    const speed = dy / Math.max(1, performance.now() - p.at);
    if (p.on && (dy > 110 || (dy > 40 && speed > 0.6))) { onClose(); return; }
    setDrag(0);
  };
  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center"
      style={{ backgroundColor: `rgba(0,0,0,${1 - Math.min(drag / 450, 0.7)})`, transition: pan.current?.on ? "none" : "background-color 180ms ease-out" }}
      onClick={onClose}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
    >
      <div
        className="w-full h-full flex items-center justify-center"
        style={{ transform: `translateY(${drag}px) scale(${1 - Math.min(drag / 1600, 0.15)})`, transition: pan.current?.on ? "none" : "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <VideoJsPlayer src={src} poster={poster || undefined} autoPlay className="w-full h-full" />
      </div>
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); onClose(); }}
        className="absolute left-3 z-20 w-10 h-10 rounded-full bg-black/55 text-white flex items-center justify-center active:opacity-70"
        style={{ top: "calc(var(--sat) + 0.5rem)", opacity: drag ? Math.max(0, 1 - drag / 120) : 1 }}
        aria-label={tr("Закрыть")}
      >
        <X className="w-6 h-6" />
      </button>
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); void saveFileToDevice(src, fileName || "video.mp4"); }}
        className="absolute right-3 z-20 w-10 h-10 rounded-full bg-black/55 text-white flex items-center justify-center active:opacity-70"
        style={{ top: "calc(var(--sat) + 0.5rem)", opacity: drag ? Math.max(0, 1 - drag / 120) : 1 }}
        aria-label={tr("Скачать")}
      >
        <Download className="w-5 h-5" />
      </button>
    </div>,
    document.body,
  );
};

/** Превью выбранного видео в панели ввода (до отправки): Android WebView не
 *  декодирует кадр, пока видео не запустят, — без подталкивания перемоткой
 *  оставалась пустая серая коробка (баг-репорт 1abb3da6). Тот же приём, что у
 *  VideoThumb в ленте, плюс значок «play». */
export const AttachVideoPreview = ({ src }: { src: string }) => {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <>
      <video
        ref={ref}
        src={src}
        muted
        playsInline
        preload="metadata"
        onLoadedMetadata={() => { const el = ref.current; if (el && el.currentTime === 0) { try { el.currentTime = 0.05; } catch { /* кадр покажется при просмотре */ } } }}
        className="w-full h-full object-cover bg-black"
      />
      <span className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden>
        <span className="w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center"><Play className="w-3.5 h-3.5 ml-0.5" fill="currentColor" /></span>
      </span>
    </>
  );
};

/** Превью видео в ленте: постер с сервера, а без него (старые видео) — первый
 *  кадр, к которому WebKit нужно подтолкнуть перемоткой: сам он до тапа ничего
 *  не декодирует, и раньше здесь до тапа висела заглушка. Тап — VideoViewer. */
const VideoThumb = ({ src, poster, cover, seenKey }: { src: string | null; poster?: string | null; cover?: boolean; seenKey?: string | null }) => {
  const seen = !!poster && mediaSeen(seenKey);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const fit = cover ? "object-cover" : "object-contain";
  return (
    <>
      {!ready && !seen && <MediaSkeleton className="absolute inset-0" />}
      {poster ? (
        <img src={poster} alt="" loading="lazy" decoding="async" onLoad={() => { setReady(true); markMediaSeen(seenKey); }}
          className={cn("absolute inset-0 w-full h-full block", seen ? "" : "transition-opacity duration-200", fit, ready ? "opacity-100" : "opacity-0")} />
      ) : src && (
        <video
          ref={ref}
          src={src}
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={() => { const el = ref.current; if (el && el.currentTime === 0) { try { el.currentTime = 0.05; } catch { /* покажем при просмотре */ } } }}
          onLoadedData={() => setReady(true)}
          onSeeked={() => setReady(true)}
          className={cn("absolute inset-0 w-full h-full block bg-black transition-opacity duration-200", fit, ready ? "opacity-100" : "opacity-0")}
        />
      )}
      <button
        type="button"
        aria-label={tr("Смотреть")}
        disabled={!src}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className="absolute inset-0 flex items-center justify-center"
      >
        <span className="w-12 h-12 rounded-full bg-black/55 text-white flex items-center justify-center">
          <Play className="w-6 h-6 ml-0.5" fill="currentColor" />
        </span>
      </button>
      {open && src && <VideoViewer src={src} poster={poster} onClose={() => setOpen(false)} />}
    </>
  );
};

/** Предел высоты фото и видео в посте (Стена, каналы): портрет 3:4 ещё целиком
 *  во всю ширину карточки на телефоне (≈ ширина экрана без полей), выше —
 *  по центру; на компьютере — не выше трёх четвертей окна. */
export const POST_MEDIA_MAX_H = "min(calc((100vw - 32px) * 4 / 3), 75vh)";

/** Бокс медиа в посте: во всю ширину, по пропорциям; не выше предела и не
 *  выше самого файла — слишком высокое и маленькое встаёт по центру. */
export const postMediaBox = (dims: { w: number; h: number } | null | undefined, fallbackH: number): React.CSSProperties =>
  dims ? { width: "100%", aspectRatio: `${dims.w} / ${dims.h}`, maxHeight: `min(${dims.h}px, ${POST_MEDIA_MAX_H})` } : { width: "100%", height: fallbackH };

/** post — видео в посте: во всю ширину карточки (postMediaBox), кадр целиком
 *  (по центру с полями), а не обрезан под бокс сообщения. */
export const MessageVideoFile = ({ raw, dims, poster, post }: { raw: string; dims?: { w: number; h: number } | null; poster?: string | null; post?: boolean }) => {
  const [nearRef, near] = useNearView();
  const src = useMediaUrl(near ? raw : null);
  const posterSrc = useMediaUrl(near ? poster || null : null);
  // Бокс под видео по размерам с сервера, чтобы лента не прыгала, когда плеер
  // узнает размер кадра; по ширине — весь пузырь. Без размеров — как раньше.
  return (
    <div ref={nearRef} className={cn("msg-media relative overflow-hidden bg-black max-w-full", post ? "rounded-md" : "rounded-lg")}
      style={post ? postMediaBox(dims, 200) : fillBox(dims, 280, 256, { width: 176, height: 112 })}>
      <VideoThumb src={src} poster={posterSrc} cover={!post && !!dims} seenKey={poster} />
    </div>
  );
};

/** Файл в переписке: вся карточка — «сохранить на устройство» (lib/saveFile).
 *  Раньше название было ссылкой на хранилище — тап открывал файл в браузере. */
export const MessageFile = ({ raw, name, onSave }: {
  raw: string; name: string | null; isOwn?: boolean; onSave: (url: string, name: string) => void;
}) => {
  const [nearRef, near] = useNearView<HTMLButtonElement>();
  const src = useMediaUrl(near ? raw : null);
  return (
    <button
      ref={nearRef}
      type="button"
      onClick={() => { if (src) onSave(src, name || "file"); }}
      title={tr("Сохранить файл")}
      className="att-card flex items-center gap-2 p-2 rounded-lg border transition-opacity active:opacity-70 max-w-full min-w-0 text-left"
    >
      <Paperclip className="w-4 h-4 flex-shrink-0" />
      <span className="flex-1 min-w-0 text-sm break-all line-clamp-2">{name || tr("Файл")}</span>
      <Download className="w-4 h-4 shrink-0" />
    </button>
  );
};

const NOTE_SIZE = 176;

/** Размер увеличенного треугольника: по ширине колонки сообщения (не экрана —
 *  иначе он вылезал за край ленты, и iOS рисовала обрезанный слой видео с маской
 *  фиолетовой полосой у края, баг-репорты 21426e73 и 0593a8f4), не больше 420. */
const bigSize = (box: HTMLElement | null) => {
  let avail = typeof window !== "undefined" ? window.innerWidth - 32 : 420;
  if (box) {
    // Треугольник стоит у внутреннего края своей колонки (слева у входящих,
    // справа у своих); места — до противоположного края ленты минус отступ.
    const sc = (box.closest(".overflow-y-auto") as HTMLElement | null) || document.documentElement;
    const r = box.getBoundingClientRect(), c = sc.getBoundingClientRect();
    avail = Math.min(c.width - 24, Math.max(r.right - c.left, c.right - r.left) - 16);
  }
  return Math.round(Math.max(NOTE_SIZE, Math.min(avail, 420)));
};

export const VideoNote = ({ id, url, seconds, mirror, flip, parallelogram, poster, chatId, sender, at, chatActive = true }: {
  id?: string; url: string; seconds: number; own?: boolean; mirror?: boolean; flip?: boolean; parallelogram?: boolean; poster?: string | null;
  chatId?: string; sender?: { id: string; username: string; avatar_url?: string | null } | null; at?: string;
  /** Виден ли сейчас сам экран чата (на десктопе фоновые чаты пула и вкладок скрыты через visibility:hidden, который IntersectionObserver не замечает). */
  chatActive?: boolean;
}) => {
  const noteId = id || url;
  const shape = videoNoteShape(flip, parallelogram);
  const [nearRef, near] = useNearView<HTMLVideoElement>();
  const signedSrc = useMediaUrl(near ? url : null);
  const signedPoster = useMediaUrl(near ? poster || null : null);
  const src = useCachedVideoNote(near ? url : null, signedSrc);
  const ref = useRef<HTMLVideoElement | null>(null);
  const setVideo = useCallback((el: HTMLVideoElement | null) => { ref.current = el; nearRef(el); }, [nearRef]);
  // С постером кадр есть сразу — скелетон не нужен.
  const [ready, setReady] = useState(!!signedPoster);
  useEffect(() => {
    if (signedPoster) setReady(true);
  }, [signedPoster]);
  // Играет ли это сообщение в общем проигрывателе (lib/videoNote) и где оно
  // сейчас: здесь (обычное или увеличенное на месте) или виджетом.
  const mode = useVideoNoteSlice((st) => (st.note?.id === noteId ? st.mode : null));
  const active = mode !== null;
  const big = mode === "big";
  const playing = useVideoNoteSlice((st) => st.note?.id === noteId && st.playing);
  const time = useVideoNoteSlice((st) => (st.note?.id === noteId ? st.time : -1));
  const duration = useVideoNoteSlice((st) => (st.note?.id === noteId ? st.duration : 0)) || seconds || 0;
  // Размер: увеличенный — как в Telegram, почти во всю ширину; внутренний
  // треугольник — как в GlassTriangle(rim=3).
  const [wide, setWide] = useState(() => bigSize(null));
  useEffect(() => {
    if (!big) return;
    const on = () => setWide(bigSize(boxRef.current));
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [big]);
  const size = big ? wide : NOTE_SIZE;
  // Увеличились — просим ленту показать треугольник целиком (ChatWindow ведёт
  // его в центр, следя за ростом; иначе вершина пряталась под шапкой и плашкой).
  useEffect(() => {
    if (!big || !boxRef.current) return;
    window.dispatchEvent(new CustomEvent("hyax:reveal", { detail: boxRef.current }));
  }, [big]);
  const innerH = shape === "parallelogram" ? size - 6 : size - 3 - 3 * Math.sqrt(5);
  const videoClip = noteClip(innerH, innerH, shape, !!mirror);
  const hostRef = useNoteHost(mode === "inline" || mode === "big", { fit: "cover", clip: videoClip });
  // Треугольник на экране? Уехал за край ленты — ролик продолжает виджетом,
  // вернулся — снова здесь. Следим только пока играет это сообщение.
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!active) return;
    if (!chatActive) {
      inlineNote(noteId, false);
      return;
    }
    const el = boxRef.current;
    if (!el || typeof IntersectionObserver === "undefined") { inlineNote(noteId, true); return () => inlineNote(noteId, false); }
    const io = new IntersectionObserver((list) => {
      const last = list[list.length - 1];
      if (last) inlineNote(noteId, last.isIntersecting);
    }, { threshold: 0.05 });
    io.observe(el);
    return () => { io.disconnect(); inlineNote(noteId, false); };
  }, [active, noteId, chatActive]);
  useEffect(() => {
    if (ready) return;
    const t = window.setTimeout(() => setReady(true), 2500);
    return () => window.clearTimeout(t);
  }, [ready]);

  // Первый кадр вместо чёрного треугольника: WebKit рисует видео только
  // после перемотки, поэтому подталкиваем его на первый же кадр.
  const showFirstFrame = () => {
    const el = ref.current;
    if (!el || el.currentTime > 0) return;
    try { el.currentTime = 0.05; } catch { /* браузер ещё не готов */ }
  };

  // Кольцо прогресса по контуру треугольника (как кольцо у кружка в Telegram):
  // дорожка, пройденная часть и ручка. За ручку (или по контуру) можно тянуть —
  // перемотка; тап по середине — пауза/играть.
  const ringRef = useRef<SVGPathElement | null>(null);
  const handleRef = useRef<SVGCircleElement | null>(null);
  const samplesRef = useRef<{ x: number; y: number }[]>([]);
  const [drag, setDrag] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  const outline = noteClip(size, size, shape).replace(/^path\('/, "").replace(/'\)$/, "");
  useEffect(() => {
    const path = ringRef.current;
    if (!path || !big) { samplesRef.current = []; return; }
    const total = path.getTotalLength();
    const n = 240;
    samplesRef.current = Array.from({ length: n }, (_, i) => { const q = path.getPointAtLength((i / n) * total); return { x: q.x, y: q.y }; });
  }, [big, size, shape]);
  // Кольцо и ручка рисуются каждый кадр прямо из <video> (requestAnimationFrame),
  // а не по timeupdate четыре раза в секунду — иначе ручка шла скачками.
  useEffect(() => {
    if (!big) return;
    let raf = 0;
    const paint = () => {
      const path = ringRef.current, dot = handleRef.current;
      if (path && dot) {
        const d = duration > 0 ? duration : seconds || 1;
        const f = dragRef.current ?? Math.min(1, Math.max(0, noteCurrentTime() / d));
        path.setAttribute("stroke-dasharray", `${Math.max(0.001, f)} 1`);
        const q = path.getPointAtLength(f * path.getTotalLength());
        dot.setAttribute("cx", String(q.x));
        dot.setAttribute("cy", String(q.y));
      }
      raf = requestAnimationFrame(paint);
    };
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [big, size, duration, seconds]);
  const fracAt = (clientX: number, clientY: number) => {
    const r = boxRef.current?.getBoundingClientRect();
    const pts = samplesRef.current;
    if (!r || !pts.length) return null;
    const x = clientX - r.left, y = clientY - r.top;
    let best = -1, bd = Infinity;
    pts.forEach((q, i) => { const d = (q.x - x) ** 2 + (q.y - y) ** 2; if (d < bd) { bd = d; best = i; } });
    return Math.sqrt(bd) <= 36 ? { f: best / pts.length } : null;
  };
  const setDragBoth = (v: number | null) => { dragRef.current = v; setDrag(v); };
  const onDown = (e: React.PointerEvent) => {
    if (!big) return;
    const hit = fracAt(e.clientX, e.clientY);
    if (!hit) return;
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* не везде */ }
    setDragBoth(hit.f);
  };
  const onMove = (e: React.PointerEvent) => {
    if (dragRef.current === null) return;
    e.stopPropagation();
    const hit = fracAt(e.clientX, e.clientY);
    if (hit) setDragBoth(hit.f);
  };
  const onUp = (e: React.PointerEvent) => {
    if (dragRef.current === null) return;
    e.stopPropagation();
    const f = dragRef.current;
    setDragBoth(null);
    seekNote(f * duration);
    // Клик, идущий хвостом за ведением (мышь), не считаем тапом; у касания клика
    // не бывает — снимаем флаг по таймеру, иначе он глотал следующий тап.
    suppressTap.current = true;
    window.setTimeout(() => { suppressTap.current = false; }, 400);
  };
  const suppressTap = useRef(false);

  // Тап: не играет — запустить (сразу увеличенным); играет маленьким — увеличить;
  // увеличенный — пауза/играть (крестик в плашке сверху — остановить).
  const tap = () => {
    if (suppressTap.current) return;
    if (!active) {
      if (src) {
        startNote({
          id: noteId,
          src,
          cacheKey: url,
          remoteSrc: signedSrc || undefined,
          poster: signedPoster || poster,
          mirror,
          flip,
          parallelogram,
          seconds,
          chatId,
          sender,
          at,
        });
      }
      return;
    }
    if (mode === "inline") { openNoteBig(); return; }
    toggleNote();
  };

  const label = active && time >= 0
    ? fmtNoteTime(time)
    : `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  // Стабилизируем URL фонового <video>-превью: если первый кадр уже отрисован по signedSrc,
  // не меняем src неактивного превью на пришедший позже blob:, чтобы браузер не сбрасывал кадр в чёрный.
  const stablePreviewRef = useRef<string | undefined>(undefined);
  if (!stablePreviewRef.current && (signedSrc || src)) {
    stablePreviewRef.current = signedSrc || src || undefined;
  }
  useEffect(() => {
    stablePreviewRef.current = signedSrc || src || undefined;
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  const basePreviewSrc = stablePreviewRef.current || signedSrc || src || undefined;
  const previewVideoSrc = active && basePreviewSrc && !basePreviewSrc.startsWith("blob:") ? undefined : basePreviewSrc;

  return (
    <div ref={boxRef} className="relative shrink-0" style={{ width: size, height: size, transition: "width .3s cubic-bezier(.2,.8,.2,1), height .3s cubic-bezier(.2,.8,.2,1)", touchAction: big ? "none" : undefined }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDragBoth(null)}>
    <GlassTriangle size={size} shape={shape} onClick={tap} innerClassName={ready ? "bg-black" : "bg-transparent"}>
      {!ready && <LoadingSkeleton className="absolute inset-0" />}
      {/* Превью (первый кадр, без звука); пока играет — его место занимает общий <video>. */}
      <video
        ref={setVideo}
        src={previewVideoSrc}
        poster={signedPoster || undefined}
        playsInline
        muted
        preload="metadata"
        onLoadedMetadata={() => { showFirstFrame(); setReady(true); }}
        onLoadedData={() => { showFirstFrame(); setReady(true); }}
        onSeeked={() => setReady(true)}
        onError={() => setReady(true)}
        className={cn("absolute inset-0 w-full h-full object-cover transition-opacity duration-300", ready && !active ? "opacity-100" : "opacity-0")}
        style={{ transform: mirror ? "scaleX(-1)" : undefined, clipPath: videoClip }}
      />
      <div ref={hostRef} className={cn("absolute inset-0", mode === "float" && "hidden")} />
      {mode === "float" && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white/90 text-[11px] font-medium">
          {tr("Играет в виджете")}
        </span>
      )}
      {!playing && ready && mode !== "float" && (
        <span className="tri-play-pos">
          <span className="tri-glass w-11 h-11 rounded-full flex items-center justify-center">
            <Play className="w-5 h-5 ml-0.5" fill="currentColor" />
          </span>
        </span>
      )}
      <span className="tri-pill tri-pill-pos absolute left-1/2 -translate-x-1/2 rounded-full px-2 text-[11px] leading-[16px] tabular-nums pointer-events-none">
        {label}
      </span>
    </GlassTriangle>
    {/* Кольцо прогресса по контуру — только у увеличенного. */}
    {big && (
      <svg className="absolute inset-0 pointer-events-none overflow-visible" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <path d={outline} fill="none" stroke="rgba(255,255,255,.35)" strokeWidth={3} />
        <path ref={ringRef} d={outline} fill="none" stroke="#fff" strokeWidth={3} strokeLinecap="round" pathLength={1} strokeDasharray="0.001 1" />
        <circle ref={handleRef} r={drag !== null ? 9 : 7} fill="#fff" style={{ filter: "drop-shadow(0 1px 3px rgba(0,0,0,.4))", transition: "r .15s" }} />
      </svg>
    )}
    </div>
  );
};



/** Элемент альбома — фото или видео из сообщения с общим album_id. */
export interface AlbumItem {
  id: string;
  raw: string;
  name: string | null;
  dims?: { w: number; h: number } | null;
  /** Кадр-превью видео с сервера. */
  poster?: string | null;
  /** Микропревью (data-URI) — размытое, пока грузится картинка. */
  preview?: string | null;
  pending?: boolean;
  progress?: number | null;
  failed?: boolean;
}

/** fill — ячейка занимает отведённое место (мозаика Стены), иначе квадрат. */
const AlbumCell = ({ item, localMap, onOpen, fill }: { item: AlbumItem; localMap?: Map<string, string>; onOpen: (url: string, name: string, id: string) => void; fill?: boolean }) => {
  const localBlob = item.raw.startsWith("blob:") ? item.raw : localMap?.get(item.raw);
  const [nearRef, near] = useNearView();
  const video = isVideoFile(item.name, item.raw);
  const seen = mediaSeen(video ? item.poster : item.raw);
  const signedVideo = useMediaUrl(video && !localBlob && near ? item.raw : null);
  const { src: imgSrc, retryKey, retrying, failed, handleError, retryNow } = useResilientImageUrl(
    item.raw,
    video ? null : item.poster,
    !video && !localBlob && near,
  );
  const src = localBlob || (video ? signedVideo : imgSrc);
  const posterSrc = useMediaUrl(near ? item.poster || null : null);
  const [loaded, setLoaded] = useState(!!localBlob);

  useEffect(() => {
    setLoaded(!!localBlob);
  }, [item.raw, item.poster, video, localBlob]);

  return (
    <div ref={nearRef} className={cn("relative overflow-hidden bg-black/20", fill ? "w-full h-full" : "aspect-square")}>
      {!loaded && !video && !failed && (item.preview ? <Micro src={item.preview} /> : !seen ? <MediaSkeleton className="absolute inset-0" /> : null)}
      {(localBlob || near) && src && (video ? (
        <VideoThumb src={src} poster={posterSrc} cover seenKey={item.poster} />
      ) : (localBlob || (!retrying && !failed)) && (
        <img
          key={localBlob ? "local" : retryKey}
          src={src}
          alt={item.name || ""}
          loading="lazy"
          decoding="async"
          onLoad={() => { setLoaded(true); markMediaSeen(item.raw); }}
          onClick={() => onOpen(src, item.name || "image", item.id)}
          onError={localBlob ? undefined : () => { setLoaded(false); handleError(); }}
          className={cn("w-full h-full object-cover cursor-pointer", seen ? "" : "transition-opacity duration-200", loaded ? "opacity-100" : "opacity-0")}
        />
      ))}
      {!video && !localBlob && failed && (
        <button
          type="button"
          onClick={retryNow}
          className="absolute inset-0 flex items-center justify-center bg-surface-2/80 text-subtle active:opacity-80"
          aria-label={tr("Повторить загрузку")}
        >
          <RotateCw className="w-5 h-5" />
        </button>
      )}
      {item.pending && item.progress != null && (
        <div className="absolute inset-0 bg-black/45 flex items-center justify-center text-white text-sm font-semibold tabular-nums">
          {item.failed ? "✕" : item.progress === -1 ? tr("ждёт") : item.progress === -2 ? tr("сжатие") : item.progress < 100 ? `${item.progress}%` : "…"}
        </div>
      )}
    </div>
  );
};

/** Альбом: несколько фото/видео одной отправки — сетка 2 колонки (3 от пяти
 *  штук), как в Telegram. Ячейки квадратные, чтобы лента не прыгала. */
export const AlbumGrid = ({ items, localMap, onOpen, className }: {
  items: AlbumItem[]; localMap?: Map<string, string>; onOpen: (url: string, name: string, id: string) => void; className?: string;
}) => (
  // Ширина — своя, не процент от пузыря: пузырь подстраивается под
  // содержимое, и пока фото не загружены, сетка схлопывалась в ноль — а
  // нулевую ячейку useNearView считает невидимой и не грузит (замкнутый
  // круг: после возврата в чат альбом оставался пустым, баг-репорт 567b8940).
  // Но не шире внутренности пузыря: тот занимает 72% ленты минус свои отступы
  // (≈72vw − 42px), иначе сетка торчала из пузыря ступенькой (баг-репорт 7b7111f4).
  <div className={cn("msg-media grid gap-0.5 rounded-lg overflow-hidden w-[min(320px,calc(72vw-42px))] max-w-full", items.length >= 5 ? "grid-cols-3" : "grid-cols-2", className)}>
    {items.map((it) => <AlbumCell key={it.id} item={it} localMap={localMap} onOpen={onOpen} />)}
  </div>
);

/** Ряды мозаики по 2 и 3 ячейки: 5 → 2+3, 6 → 3+3, 7 → 2+2+3, 8 → 2+3+3. */
const mosaicRows = (n: number): number[] => {
  if (n <= 3) return [n];
  if (n === 4) return [2, 2];
  const rows: number[] = [];
  let left = n;
  if (n % 3 === 1) { rows.push(2, 2); left -= 4; } else if (n % 3 === 2) { rows.push(2); left -= 2; }
  while (left > 0) { rows.push(3); left -= 3; }
  return rows;
};

/** Альбом в посте (Стена, каналы): мозаика во всю ширину карточки — в
 *  сообщениях у альбома своя ширина (AlbumGrid), а в посте рядом с узкой
 *  сеткой оставалось пустое место. Два — рядом (портретные — 4:5), три —
 *  большое слева и два справа, четыре — 2×2, дальше ряды по 2 и 3. */
export const AlbumMosaic = ({ items, onOpen, className }: {
  items: AlbumItem[]; onOpen: (url: string, name: string, id: string) => void; className?: string;
}) => {
  const cell = (it: AlbumItem) => <AlbumCell key={it.id} item={it} onOpen={onOpen} fill />;
  if (items.length === 3) {
    return (
      <div className={cn("msg-media grid grid-cols-[2fr_1fr] grid-rows-2 gap-0.5 rounded-md overflow-hidden w-full aspect-[3/2]", className)}>
        <div className="row-span-2 min-h-0">{cell(items[0])}</div>
        <div className="min-h-0">{cell(items[1])}</div>
        <div className="min-h-0">{cell(items[2])}</div>
      </div>
    );
  }
  let at = 0;
  return (
    <div className={cn("msg-media flex flex-col gap-0.5 rounded-md overflow-hidden w-full", className)}>
      {mosaicRows(items.length).map((k, r) => {
        const row = items.slice(at, at += k);
        const portrait = k === 2 && row.every((it) => it.dims && it.dims.h > it.dims.w);
        return (
          <div key={r} className={cn("grid gap-0.5", k === 1 ? "grid-cols-1" : k === 2 ? "grid-cols-2" : "grid-cols-3")}>
            {row.map((it) => <div key={it.id} className={k === 1 ? "aspect-[4/3]" : portrait ? "aspect-[4/5]" : "aspect-square"}>{cell(it)}</div>)}
          </div>
        );
      })}
    </div>
  );
};
