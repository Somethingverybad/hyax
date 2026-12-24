import { useDesktopMotionPaused } from "@/lib/desktopMotion";
import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import type { ChatWallpaper } from "@/api/client";
import { useMediaUrl } from "@/hooks/use-media-url";
import { getSetting } from "@/lib/settings";

/** Действующие обои: личные перекрывают общие; "none" — скрыты у меня. */
export function effectiveWallpaper(info?: { wallpaper?: ChatWallpaper | null; my_wallpaper?: ChatWallpaper | null } | null): ChatWallpaper | null {
  const my = info?.my_wallpaper, shared = info?.wallpaper;
  if (my?.kind === "none") return null;
  const w = my?.url ? my : shared;
  return w?.url ? w : null;
}

/** Слой обоев под лентой на весь экран (переписка, канал): видео крутится,
 *  если анимация не выключена в настройках, иначе — его постер. */
export function WallpaperLayer({ info, active = true }: { info?: { wallpaper?: ChatWallpaper | null; my_wallpaper?: ChatWallpaper | null } | null; active?: boolean }) {
  const wallpaper = effectiveWallpaper(info);
  const src = useMediaUrl(wallpaper?.url || null);
  const poster = useMediaUrl(wallpaper?.poster || null);
  // На iOS <video> без жеста может не стартовать — там крутится WebP того же ролика.
  const animSrc = useMediaUrl(Capacitor.getPlatform() === "ios" ? wallpaper?.anim || null : null);
  const [anim, setAnim] = useState(() => getSetting("wallpaper_anim"));
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail?.key === "wallpaper_anim") setAnim((e as CustomEvent).detail.value); };
    window.addEventListener("hyax:setting", on);
    return () => window.removeEventListener("hyax:setting", on);
  }, []);
  const imgSrc = wallpaper && (src || poster)
    ? ((wallpaper.kind === "video" ? poster : src) || src || undefined)
    : undefined;
  useEffect(() => {
    if (!active) return;
    const w = window as unknown as { __hyaxActiveWallpaper?: string | null };
    const next = imgSrc ?? null;
    w.__hyaxActiveWallpaper = next;
    window.dispatchEvent(new CustomEvent("hyax:active-wallpaper", { detail: { url: next } }));
    return () => {
      if (w.__hyaxActiveWallpaper === next) {
        w.__hyaxActiveWallpaper = null;
        window.dispatchEvent(new CustomEvent("hyax:active-wallpaper", { detail: { url: null } }));
      }
    };
  }, [active, imgSrc]);
  if (!wallpaper || !imgSrc) return null;
  return (
    // Свой слой композиции: кадры видео-обоев (на iOS — анимированный WebP во
    // весь экран) перерисовывают только его, а не всю переписку — и в переходе
    // между экранами тоже (баг-репорт 2dd6c250: тормоза на чатах с обоями).
    <div className="absolute inset-0 -z-10 overflow-hidden pointer-events-none" style={{ willChange: "transform" }} aria-hidden>
      {wallpaper.kind === "video" && anim && src ? (
        <WallpaperVideo key={src} src={src} poster={poster} anim={animSrc || null} active={active} />
      ) : (
        <img key={imgSrc} src={imgSrc} alt="" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
      )}
      <div className="absolute inset-0 bg-black/20" />
    </div>
  );
}

/** Видео-обои. Основной путь — <video>: аппаратно, плавно. Пока оно реально
 *  не играет, его не видно (opacity 0 прячет и системную кнопку «play»), снизу
 *  лежит постер. Если iOS отказала в автозапуске (энергосбережение), вместо
 *  видео крутится анимированный WebP того же ролика, а по первому касанию
 *  экрана пробуем снова запустить видео — и возвращаемся к нему. */
export const WallpaperVideo = ({ src, poster, anim, active = true }: { src: string; poster?: string | null; anim?: string | null; active?: boolean }) => {
  const idle = useDesktopMotionPaused();
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [denied, setDenied] = useState(false);
  const [broken, setBroken] = useState(false);
  const isIos = Capacitor.getPlatform() === "ios" || (typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent));
  const [pageHidden, setPageHidden] = useState(() => typeof document !== "undefined" && document.visibilityState === "hidden");
  useEffect(() => {
    if (!isIos || typeof document === "undefined") return;
    const onVis = () => setPageHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [isIos]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setBroken(false); setPlaying(false); setDenied(false);
    el.muted = true;
    el.defaultMuted = true;
    el.setAttribute("muted", "");
    el.setAttribute("playsinline", "");
    if (idle || !active || (isIos && pageHidden)) { el.pause(); return; }
    let gestureBound = false, cancelled = false;
    const unbind = () => { window.removeEventListener("touchend", onGesture); window.removeEventListener("pointerdown", onGesture); gestureBound = false; };
    const onGesture = () => { unbind(); el.play().catch(() => {}); };
    const tryPlay = () => {
      el.play().catch(() => {
        if (cancelled) return;
        setDenied(true);
        if (gestureBound) return;
        gestureBound = true;
        window.addEventListener("touchend", onGesture, { passive: true });
        window.addEventListener("pointerdown", onGesture, { passive: true });
      });
    };
    // После preload="none" WebKit может не прислать loadeddata до вызова play().
    tryPlay();
    return () => { cancelled = true; unbind(); };
  }, [idle, src, active, isIos, pageHidden]);
  const showAnim = denied && !playing && !!anim;
  return (
    <>
      {poster && <img src={poster} alt="" className="absolute inset-0 w-full h-full object-cover" />}
      {showAnim && <img src={anim!} alt="" className="absolute inset-0 w-full h-full object-cover" />}
      {!broken && !(isIos && pageHidden) && (
        <video
          ref={ref}
          src={src}
          loop
          muted
          playsInline
          preload={active ? "auto" : "none"}
          disablePictureInPicture
          onPlaying={() => { setPlaying(true); setDenied(false); }}
          onPause={() => setPlaying(false)}
          onError={() => setBroken(true)}
          className="absolute inset-0 w-full h-full object-cover transition-opacity duration-500"
          style={{ opacity: playing || (idle && !poster) ? 1 : 0 }}
        />
      )}
    </>
  );
};
