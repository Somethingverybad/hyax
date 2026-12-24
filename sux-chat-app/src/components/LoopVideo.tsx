import { useDesktopMotionPaused } from "@/lib/desktopMotion";
import { registerAvatar } from "@/lib/avatarStream";
import { useDecorationInView } from "@/hooks/use-decoration-visible";
import { useEffect, useRef, useState } from "react";
import { applog } from "@/lib/applog";
import { directMediaUrl } from "@/api/client";
import { cachedImage, preloadImage, useCachedImage } from "@/lib/imageCache";
import { usePlayerSlice } from "@/lib/player";
import { usePerfEffects } from "@/lib/perf";

const IS_IOS = typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);

/** Анимированный WebP рядом с видео: «….mp4» → «….mp4.webp» (chat/views.py: anim_webp). */
const webpOf = (src: string) => src.replace(/\.mp4(\?.*)?$/i, ".mp4.webp$1");
const preferredWebp = (src: string) => {
  const webp = webpOf(src);
  // Запрос картинки через CDN может висеть без onError, оставляя один кадр.
  // Для компактной панели берём рабочий прямой адрес сразу.
  return directMediaUrl(webp) ?? webp;
};

// Отказ в автозапуске пишем в журнал один раз: по нему в баг-репорте видно,
// что видео у человека не запускаются (энергосбережение), а не сломаны.
let deniedLogged = false;
// Единые часы по src, чтобы все копии одного анимированного аватара/стикера
// (список чатов, шапка, сообщения, профиль) играли синхронно.
const syncEpoch = new Map<string, number>();

/**
 * Короткое зацикленное видео без звука — анимированный аватар или стикер.
 * Играет, только пока на экране: в сетке стикеров и в списке чатов их
 * десятки, а одновременно проигрываемых видео у телефона немного (Android
 * WebView упирается в число декодеров). Вне экрана и до загрузки — кадр.
 *
 * Как у видео-обоев (WallpaperVideo): пока видео реально не играет, его не
 * видно — прозрачность прячет и системную кнопку «play», которую iOS рисует
 * поверх видео на паузе; снизу лежит кадр. Если iOS не дала запустить видео
 * (энергосбережение), вместо него крутится анимированный WebP того же ролика:
 * картинки система анимирует всегда.
 *
 * Запускать видео по касанию экрана нельзя: так первое касание поля ввода
 * уходило на видео, и печатать получалось только со второго.
 */
const LoopVideo = ({ src, poster, className, alt, loop = true, preferWebp = false, avatar = false }: { avatar?: boolean; src: string; poster?: string; className?: string; alt?: string; loop?: boolean; preferWebp?: boolean }) => {
  const box = useRef<HTMLSpanElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const visible = useDecorationInView(box);
  const idle = useDesktopMotionPaused();
  const [playing, setPlaying] = useState(false);
  const [denied, setDenied] = useState(false);
  const [noWebp, setNoWebp] = useState(false);
  const [webpSrc, setWebpSrc] = useState(() => preferWebp ? preferredWebp(src) : webpOf(src));
  const musicPlaying = usePlayerSlice((s) => s.playing);
  useEffect(() => { setDenied(false); setNoWebp(false); setWebpSrc(preferWebp ? preferredWebp(src) : webpOf(src)); }, [src, preferWebp]);
  const { videoAvatars } = usePerfEffects();
  const freezePoster = !videoAvatars && !!poster;
  const hasWebpVariant = /\.mp4(\?.*)?$/i.test(src);
  const showWebp = hasWebpVariant && !freezePoster && (preferWebp || denied) && !noWebp;
  const blockHiddenOrAudioVideo = !videoAvatars || (IS_IOS && preferWebp && noWebp && musicPlaying);
  useEffect(() => {
    const v = video.current;
    if (idle || !visible || !v || showWebp || blockHiddenOrAudioVideo) {
      if (v) { try { v.pause(); } catch { /* ignore */ } }
      setPlaying(false);
      return;
    }
    // iOS запускает автовоспроизведение только у беззвучного видео — и
    // проверяет атрибуты, а React ставит лишь свойства.
    v.muted = true;
    v.defaultMuted = true;
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    let alive = true;
    const tryPlay = () => {
      // На iOS принудительный seek в свежесмонтированном <video> может
      // подвесить аппаратный декодер при массовом открытии списка.
      if (!IS_IOS && loop && v.duration > 0 && Number.isFinite(v.duration)) {
        let startedAt = syncEpoch.get(src);
        const now = performance.now();
        if (startedAt === undefined) { startedAt = now; syncEpoch.set(src, now); }
        const target = ((now - startedAt) / 1000) % v.duration;
        if (Math.abs(v.currentTime - target) > 0.12) {
          try { v.currentTime = target; } catch { /* ещё не готов к seek */ }
        }
      }
      v.play().catch((e: DOMException) => {
        // AbortError — видео сняли с экрана раньше, чем оно запустилось: это не отказ.
        if (!alive || e?.name === "AbortError") return;
        if (!deniedLogged) { deniedLogged = true; applog.warn(`loop video: автозапуск запрещён (${e?.name || "?"}) — анимация картинкой`); }
        setDenied(true);
      });
    };
    // Clearing srcObject loads the original file again. Restore its shared clock.
    const onLoaded = () => { if (!v.srcObject) tryPlay(); };
    if (v.readyState >= 2) tryPlay();
    if (avatar && window.electronAPI?.platform === "darwin") v.addEventListener("loadeddata", onLoaded);
    else if (v.readyState < 2) v.addEventListener("loadeddata", onLoaded, { once: true });
    return () => {
      alive = false;
      v.removeEventListener("loadeddata", onLoaded);
      try { v.pause(); } catch { /* ignore */ }
    };
  }, [idle, visible, src, showWebp, blockHiddenOrAudioVideo, loop, avatar]);
  // Постер и WebP кэшируются в IndexedDB (hyax-img). Для <video> на iOS
  // принципиально НЕ используем blob:-URL: в iOS 18 WKWebView несколько
  // одновременных <video src="blob:..."> вызывают зависание WebKit.GPU.
  const cachedPoster = useCachedImage(poster || null);
  const posterUrl = cachedPoster || poster;
  const cachedWebp = useCachedImage(showWebp && visible ? webpSrc : null);
  const netVideoUrl = preferWebp ? directMediaUrl(src) ?? src : src;
  const [videoSrc, setVideoSrc] = useState(() => (IS_IOS ? netVideoUrl : cachedImage(netVideoUrl) || netVideoUrl));
  useEffect(() => {
    if (IS_IOS) {
      setVideoSrc(netVideoUrl);
      return;
    }
    const hit = cachedImage(netVideoUrl);
    if (hit) {
      setVideoSrc(hit);
    } else {
      setVideoSrc(netVideoUrl);
      if (visible) preloadImage(netVideoUrl);
    }
  }, [netVideoUrl, visible]);
  const shouldRenderVideo = visible && !denied && !freezePoster && (!blockHiddenOrAudioVideo || !poster) && (!showWebp);
  useEffect(() => {
    if (idle || !avatar || !loop || !shouldRenderVideo || !video.current) return;
    if (window.electronAPI?.platform !== "darwin") return;
    return registerAvatar(video.current);
  }, [idle, avatar, loop, shouldRenderVideo, videoSrc]);
  // Освобождаем аппаратный видеодекодер сразу при размонтировании или уходе с экрана.
  useEffect(() => {
    const v = video.current;
    if (!shouldRenderVideo || !v) return;
    return () => {
      try {
        v.pause();
        v.removeAttribute("src");
        v.load();
      } catch { /* ignore */ }
    };
  }, [shouldRenderVideo]);
  return (
    <span ref={box} className={className} style={{ display: "inline-block", overflow: "hidden", position: "relative" }} aria-label={alt}>
      {posterUrl && <img src={posterUrl} alt="" decoding="async" draggable={false} className="absolute inset-0 w-full h-full object-cover" style={{ objectFit: "inherit" }} />}
      {/* В компактном списке и на iOS сначала используем анимированный WebP, затем видео. */}
      {showWebp && visible && (!idle || !posterUrl) && (
        <img src={cachedWebp || webpSrc} alt="" decoding="async" draggable={false} onError={() => {
          const alternate = directMediaUrl(webpSrc);
          if (alternate && alternate !== webpSrc) setWebpSrc(alternate);
          else { setNoWebp(true); applog.warn(`loop webp: не загрузился ${webpSrc.split("/")[2] || "?"}`); }
        }}
          className="absolute inset-0 w-full h-full object-cover" style={{ objectFit: "inherit", willChange: window.electronAPI && !idle ? "transform" : undefined }} />
      )}
      {shouldRenderVideo && (
        <video
          ref={video}
          src={videoSrc}
          poster={posterUrl}
          autoPlay={videoAvatars && !idle}
          loop={loop}
          muted
          playsInline
          preload={IS_IOS ? "metadata" : "auto"}
          disablePictureInPicture
          onPlaying={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          className="loop-video absolute inset-0 w-full h-full"
          style={{ objectFit: "inherit", opacity: playing || !poster ? 1 : 0 }}
        />
      )}
    </span>
  );
};

export default LoopVideo;
