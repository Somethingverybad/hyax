import { useEffect, useRef, useState } from "react";
import { mediaUrl } from "@/api/client";
import { mountTgs, subscribeTgsReady } from "@/lib/tgsPlayer";
import { useCachedImage } from "@/lib/imageCache";
import { animVideo } from "@/lib/animMedia";
import { useDecorationVisible } from "@/hooks/use-decoration-visible";
import LoopVideo from "@/components/LoopVideo";

/**
 * Стикер любого формата: .webp/.png/.gif — картинка; .webm — видео
 * (телеграмовские видеостикеры); .tgs — анимация Lottie в gzip (телеграмовские
 * анимированные), распаковываем pako и крутим ThorVG/lottie-web на canvas — под
 * присмотром lib/tgsPlayer: живая анимация только на экране и в пределах
 * бюджета памяти, остальные — застывшим кадром.
 */
export { loadLottie, loadTgs } from "@/lib/tgsPlayer";

export const isTgs = (u?: string | null) => !!u && /\.tgs(\?|$)/i.test(u);
export const isWebm = (u?: string | null) => !!u && /\.webm(\?|$)/i.test(u);
export const isMp4 = (u?: string | null) => !!u && /\.mp4(\?|$)/i.test(u);

const StickerView = ({ url, alt, className, loop = true }: { url: string; alt?: string; className?: string; loop?: boolean }) => {
  const src = mediaUrl(url);
  const tgs = isTgs(src);
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    setError(false);
  }, [src]);

  useEffect(() => {
    if (!tgs || !box.current) return;
    return mountTgs(box.current, src, { loop, onError: () => setError(true) });
  }, [src, tgs, loop, retryTick]);

  useEffect(() => {
    if (!tgs || !error) return;
    return subscribeTgsReady(src, () => {
      setError(false);
      setRetryTick((x) => x + 1);
    });
  }, [tgs, error, src]);

  if (tgs) {
    return error
      ? <div className={className} title={alt}>🎞</div>
      : <div ref={box} className={className} aria-label={alt} />;
  }
  if (isWebm(src)) {
    return <CachedWebm src={src} alt={alt} className={className} loop={loop} />;
  }
  // GIF или видео, переведённые сервером в mp4: в адресе кадр, видео рядом.
  const vid = animVideo(src) || (isMp4(src) ? src : null);
  if (vid) return <LoopVideo src={vid} poster={vid === src ? undefined : src} className={className} alt={alt} loop={loop} />;
  return <CachedImg src={src} alt={alt || ""} className={className} />;
};

/** Видеостикер .webm — тоже через IndexedDB-кэш, чтобы не перезагружался и работал офлайн. */
const CachedWebm = ({ src, alt, className, loop }: { src: string; alt?: string; className?: string; loop: boolean }) => {
  const s = useCachedImage(src);
  const ref = useRef<HTMLVideoElement>(null);
  const managed = !!window.electronAPI && !!s;
  const visible = useDecorationVisible(ref, managed);
  useEffect(() => {
    const video = ref.current;
    if (!managed || !video || !visible || (!loop && video.ended)) return;
    void video.play().catch(() => {});
    return () => video.pause();
  }, [managed, visible, s, loop]);
  return s ? <video ref={ref} src={s} className={className} autoPlay={!managed} preload={managed ? "metadata" : "auto"} loop={loop} muted playsInline aria-label={alt} /> : <span className={className} aria-hidden />;
};

/** Статичный стикер — через кэш картинок (иначе при каждом открытии окна
 *  стикеров они на миг пропадали: CDN не даёт браузеру их кэшировать). */
const CachedImg = ({ src, alt, className }: { src: string; alt: string; className?: string }) => {
  const s = useCachedImage(src);
  return s ? <img src={s} alt={alt} decoding="sync" className={className} draggable={false} /> : <span className={className} aria-hidden />;
};

export default StickerView;
