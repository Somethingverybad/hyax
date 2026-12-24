import { useDecorationVisible } from "@/hooks/use-decoration-visible";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { mediaUrl } from "@/api/client";
import LoopVideo from "@/components/LoopVideo";
import { usePerfEffects } from "@/lib/perf";

const IS_IOS = typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);

export type ChatRowPresetId = "sky" | "sky_parallax" | "gloss" | "holo" | "retrowave" | "aurora" | "sakura" | "cyber";

export const CHAT_ROW_PRESETS: { id: ChatRowPresetId; label: string }[] = [
  { id: "sky", label: "Облачка и небо" },
  { id: "sky_parallax", label: "Облака (параллакс)" },
  { id: "gloss", label: "Глянец" },
  { id: "holo", label: "Голограмма" },
  { id: "retrowave", label: "Ретровейв" },
  { id: "aurora", label: "Северное сияние" },
  { id: "sakura", label: "Сакура" },
  { id: "cyber", label: "Неоновый город" },
];

export const isChatRowPreset = (v?: string | null): v is ChatRowPresetId =>
  v === "sky" || v === "sky_parallax" || v === "gloss" || v === "holo" || v === "retrowave" || v === "aurora" || v === "sakura" || v === "cyber";

const isTiltPreset = (v: ChatRowPresetId): boolean => v === "sky_parallax" || v === "gloss" || v === "holo";
const isVideoBg = (v: string): boolean => /\.(mp4|webm)(\?|$)/i.test(v);

type Tilt = { x: number; y: number };
let tiltState: Tilt = { x: 0, y: 0 };
let pendingTilt: Tilt = { x: 0, y: 0 };
let tiltRaf = 0;
const tiltListeners = new Set<() => void>();
let tiltListening = false;
let tiltPaused = false;
let tiltVisHooked = false;
let lastOrientationAt = 0;

const clampTilt = (v: number) => Math.max(-1, Math.min(1, v));

const scheduleTilt = (x: number, y: number) => {
  pendingTilt = { x: clampTilt(x), y: clampTilt(y) };
  if (tiltRaf) return;
  tiltRaf = requestAnimationFrame(() => {
    tiltRaf = 0;
    if (Math.abs(pendingTilt.x - tiltState.x) < 0.02 && Math.abs(pendingTilt.y - tiltState.y) < 0.02) return;
    tiltState = pendingTilt;
    tiltListeners.forEach((cb) => cb());
  });
};

const onDeviceOrientation = (e: DeviceOrientationEvent) => {
  const now = performance.now();
  if (now - lastOrientationAt < 50) return;
  lastOrientationAt = now;
  const gx = (e.gamma ?? 0) / 30;
  const by = ((e.beta ?? 35) - 35) / 30;
  scheduleTilt(gx, by);
};

const onPointerMove = (e: PointerEvent) => {
  if (e.pointerType === "touch") return;
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  scheduleTilt((e.clientX / w - 0.5) * 2, (e.clientY / h - 0.5) * 2);
};

const syncTiltListeners = () => {
  if (typeof window === "undefined") return;
  const hidden = typeof document !== "undefined" && document.hidden;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const want = tiltListeners.size > 0 && !tiltPaused && !hidden && !reduce;
  if (want && !tiltListening) {
    tiltListening = true;
    window.addEventListener("deviceorientation", onDeviceOrientation, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
  } else if (!want && tiltListening) {
    tiltListening = false;
    window.removeEventListener("deviceorientation", onDeviceOrientation);
    window.removeEventListener("pointermove", onPointerMove);
    if (tiltRaf) {
      cancelAnimationFrame(tiltRaf);
      tiltRaf = 0;
    }
  }
};

export const setChatRowTiltPaused = (paused: boolean) => {
  if (tiltPaused === paused) return;
  tiltPaused = paused;
  syncTiltListeners();
};

const subscribeTilt = (cb: () => void) => {
  tiltListeners.add(cb);
  if (!tiltVisHooked && typeof document !== "undefined") {
    tiltVisHooked = true;
    document.addEventListener("visibilitychange", syncTiltListeners);
  }
  syncTiltListeners();
  return () => {
    tiltListeners.delete(cb);
    syncTiltListeners();
  };
};

const getTiltSnapshot = () => tiltState;

function useSharedTilt(active: boolean): Tilt {
  return useSyncExternalStore(
    active ? subscribeTilt : () => () => {},
    getTiltSnapshot,
    getTiltSnapshot,
  );
}

function PresetArtwork({ preset, tilt }: { preset: ChatRowPresetId; tilt: Tilt }) {
  const uid = useId().replace(/:/g, "");
  if (preset === "sky_parallax") {
    const px = (d: number) => `translate3d(${(tilt.x * d).toFixed(2)}px, ${(tilt.y * d * 0.45).toFixed(2)}px, 0)`;
    return (
      <div className="absolute inset-0 overflow-hidden" aria-hidden>
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(135deg, #125699 0%, #38bdf8 55%, #bae6fd 100%)" }}
        />
        <svg
          className="absolute -inset-x-4 -inset-y-2 w-[calc(100%+32px)] h-[calc(100%+16px)] transition-transform duration-150 ease-out will-change-transform"
          style={{ transform: px(5) }}
          viewBox="0 0 400 96"
          preserveAspectRatio="xMidYMid slice"
        >
          <radialGradient id={`sp-sun-${uid}`} cx="0.86" cy="0.22" r="0.34">
            <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" />
            <stop offset="60%" stopColor="#fde047" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#fde047" stopOpacity="0" />
          </radialGradient>
          <rect width="400" height="96" fill={`url(#sp-sun-${uid})`} />
          <g fill="#ffffff" fillOpacity="0.45">
            <ellipse cx="185" cy="74" rx="38" ry="12" />
            <circle cx="176" cy="66" r="14" />
            <ellipse cx="352" cy="40" rx="34" ry="11" />
            <circle cx="342" cy="33" r="12" />
          </g>
        </svg>
        <svg
          className="absolute -inset-x-6 -inset-y-3 w-[calc(100%+48px)] h-[calc(100%+24px)] transition-transform duration-150 ease-out will-change-transform"
          style={{ transform: px(12) }}
          viewBox="0 0 400 96"
          preserveAspectRatio="xMidYMid slice"
        >
          <g fill="#ffffff" fillOpacity="0.86">
            <ellipse cx="268" cy="64" rx="46" ry="16" />
            <circle cx="246" cy="54" r="17" />
            <circle cx="272" cy="48" r="21" />
            <circle cx="296" cy="56" r="15" />
          </g>
        </svg>
        <svg
          className="absolute -inset-x-8 -inset-y-4 w-[calc(100%+64px)] h-[calc(100%+32px)] transition-transform duration-150 ease-out will-change-transform"
          style={{ transform: px(19) }}
          viewBox="0 0 400 96"
          preserveAspectRatio="xMidYMid slice"
        >
          <path d="M214 26q5-5 10 0q5-5 10 0M298 18q4-4 8 0q4-4 8 0" fill="none" stroke="#1e3a8a" strokeOpacity="0.38" strokeWidth="1.5" strokeLinecap="round" />
          <g fill="#ffffff" fillOpacity="0.94">
            <ellipse cx="364" cy="76" rx="32" ry="11" />
            <circle cx="352" cy="69" r="12" />
            <circle cx="372" cy="67" r="13" />
          </g>
        </svg>
      </div>
    );
  }
  if (preset === "gloss") {
    const gx = 50 + tilt.x * 38;
    const gy = 50 + tilt.y * 32;
    return (
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(circle at ${gx.toFixed(1)}% ${gy.toFixed(1)}%, rgba(255,255,255,0.42) 0%, rgba(255,255,255,0.12) 26%, transparent 56%), linear-gradient(125deg, #0f172a 0%, #1e293b 48%, #334155 100%)`,
        }}
        aria-hidden
      />
    );
  }
  if (preset === "holo") {
    const gx = 50 + tilt.x * 42;
    const gy = 50 + tilt.y * 35;
    const angle = 115 + tilt.x * 28;
    return (
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(circle at ${gx.toFixed(1)}% ${gy.toFixed(1)}%, rgba(255,255,255,0.5) 0%, rgba(255,255,255,0.14) 24%, transparent 52%), linear-gradient(${angle.toFixed(1)}deg, #0ea5e9 0%, #a855f7 32%, #ec4899 64%, #f59e0b 100%)`,
        }}
        aria-hidden
      />
    );
  }
  if (preset === "sky") {
    return (
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 96" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <defs>
          <linearGradient id={`sky-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1b6cb8" />
            <stop offset="55%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#bae6fd" />
          </linearGradient>
          <radialGradient id={`sun-${uid}`} cx="0.86" cy="0.22" r="0.35">
            <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" />
            <stop offset="60%" stopColor="#fde047" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#fde047" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="400" height="96" fill={`url(#sky-${uid})`} />
        <rect width="400" height="96" fill={`url(#sun-${uid})`} />
        <g fill="#ffffff" fillOpacity="0.85">
          <ellipse cx="268" cy="64" rx="44" ry="15" />
          <circle cx="248" cy="54" r="16" />
          <circle cx="272" cy="48" r="20" />
          <circle cx="294" cy="56" r="14" />
          <ellipse cx="352" cy="42" rx="34" ry="12" fillOpacity="0.78" />
          <circle cx="338" cy="34" r="13" fillOpacity="0.78" />
          <circle cx="358" cy="31" r="15" fillOpacity="0.78" />
          <ellipse cx="182" cy="76" rx="36" ry="11" fillOpacity="0.55" />
          <circle cx="176" cy="68" r="13" fillOpacity="0.55" />
        </g>
        <path d="M214 26q5-5 10 0q5-5 10 0M298 18q4-4 8 0q4-4 8 0" fill="none" stroke="#1e3a8a" strokeOpacity="0.35" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (preset === "retrowave") {
    return (
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 96" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <defs>
          <linearGradient id={`rw-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#14072b" />
            <stop offset="55%" stopColor="#4c1d95" />
            <stop offset="100%" stopColor="#be185d" />
          </linearGradient>
          <linearGradient id={`rwsun-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fde047" />
            <stop offset="55%" stopColor="#fb7185" />
            <stop offset="100%" stopColor="#db2777" />
          </linearGradient>
          <clipPath id={`rwclip-${uid}`}>
            <circle cx="322" cy="44" r="28" />
          </clipPath>
        </defs>
        <rect width="400" height="96" fill={`url(#rw-${uid})`} />
        <g clipPath={`url(#rwclip-${uid})`}>
          <rect x="290" y="12" width="64" height="64" fill={`url(#rwsun-${uid})`} />
          <rect x="290" y="42" width="64" height="2.5" fill="#2e1065" />
          <rect x="290" y="48" width="64" height="3" fill="#2e1065" />
          <rect x="290" y="55" width="64" height="4" fill="#2e1065" />
          <rect x="290" y="63" width="64" height="5" fill="#2e1065" />
        </g>
        <path d="M150 64 L210 38 L255 64 L295 44 L340 64 L375 46 L400 64 L400 96 L150 96 Z" fill="#170626" opacity="0.9" />
        <g stroke="#f472b6" strokeOpacity="0.45" strokeWidth="1">
          <line x1="0" y1="64" x2="400" y2="64" />
          <line x1="0" y1="74" x2="400" y2="74" />
          <line x1="0" y1="86" x2="400" y2="86" />
          <line x1="322" y1="64" x2="210" y2="96" />
          <line x1="322" y1="64" x2="280" y2="96" />
          <line x1="322" y1="64" x2="340" y2="96" />
          <line x1="322" y1="64" x2="400" y2="92" />
        </g>
      </svg>
    );
  }
  if (preset === "aurora") {
    return (
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 96" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <defs>
          <linearGradient id={`au-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#04131c" />
            <stop offset="60%" stopColor="#0a2a38" />
            <stop offset="100%" stopColor="#131936" />
          </linearGradient>
          <linearGradient id={`aurib-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0.1" />
            <stop offset="45%" stopColor="#2dd4bf" stopOpacity="0.72" />
            <stop offset="75%" stopColor="#818cf8" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#c084fc" stopOpacity="0.3" />
          </linearGradient>
        </defs>
        <rect width="400" height="96" fill={`url(#au-${uid})`} />
        <path d="M120 72 Q200 10 280 48 T400 18 L400 66 Q310 88 220 56 T120 84 Z" fill={`url(#aurib-${uid})`} />
        <path d="M160 40 Q245 4 315 34 T400 8 L400 38 Q325 56 245 30 T160 54 Z" fill="#5eead4" fillOpacity="0.28" />
        <g fill="#ffffff" fillOpacity="0.75">
          <circle cx="245" cy="18" r="1.1" />
          <circle cx="290" cy="14" r="1.4" />
          <circle cx="332" cy="26" r="1" />
          <circle cx="368" cy="16" r="1.5" />
          <circle cx="384" cy="40" r="1" />
          <circle cx="215" cy="28" r="1" />
        </g>
        <path d="M190 96 L248 64 L292 84 L344 58 L400 82 L400 96 Z" fill="#030b12" fillOpacity="0.85" />
      </svg>
    );
  }
  if (preset === "sakura") {
    return (
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 96" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <defs>
          <linearGradient id={`sk-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#2b1228" />
            <stop offset="55%" stopColor="#6d2849" />
            <stop offset="100%" stopColor="#d9778b" />
          </linearGradient>
        </defs>
        <rect width="400" height="96" fill={`url(#sk-${uid})`} />
        <circle cx="348" cy="30" r="18" fill="#fde68a" fillOpacity="0.88" />
        <path d="M400 12 Q335 28 270 16 M355 21 Q332 42 302 48" stroke="#240b18" strokeWidth="3.5" strokeLinecap="round" fill="none" />
        <g fill="#fbcfe8">
          <circle cx="272" cy="17" r="6" fillOpacity="0.92" />
          <circle cx="298" cy="21" r="7" fillOpacity="0.88" />
          <circle cx="322" cy="15" r="5.5" fillOpacity="0.9" />
          <circle cx="305" cy="46" r="6.5" fillOpacity="0.85" />
          <circle cx="334" cy="38" r="5" fillOpacity="0.88" />
          <ellipse cx="236" cy="44" rx="4" ry="2.2" transform="rotate(-24 236 44)" fillOpacity="0.82" />
          <ellipse cx="262" cy="68" rx="3.5" ry="2" transform="rotate(18 262 68)" fillOpacity="0.75" />
          <ellipse cx="358" cy="64" rx="4.2" ry="2.2" transform="rotate(-35 358 64)" fillOpacity="0.8" />
          <ellipse cx="384" cy="52" rx="3.5" ry="1.8" transform="rotate(28 384 52)" fillOpacity="0.7" />
        </g>
      </svg>
    );
  }
  return (
    <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 96" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id={`cy-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#090d1a" />
          <stop offset="60%" stopColor="#111936" />
          <stop offset="100%" stopColor="#1e1b4b" />
        </linearGradient>
      </defs>
      <rect width="400" height="96" fill={`url(#cy-${uid})`} />
      <circle cx="332" cy="24" r="22" fill="#22d3ee" fillOpacity="0.16" />
      <circle cx="264" cy="40" r="18" fill="#f43f5e" fillOpacity="0.14" />
      <g fill="#0b1124">
        <rect x="220" y="38" width="26" height="58" rx="1.5" />
        <rect x="252" y="24" width="32" height="72" rx="1.5" />
        <rect x="290" y="32" width="24" height="64" rx="1.5" />
        <rect x="320" y="14" width="36" height="82" rx="1.5" />
        <rect x="362" y="28" width="34" height="68" rx="1.5" />
      </g>
      <g fill="#22d3ee" fillOpacity="0.8">
        <rect x="258" y="32" width="6" height="2" />
        <rect x="268" y="32" width="6" height="2" />
        <rect x="258" y="42" width="6" height="2" />
        <rect x="328" y="24" width="8" height="2.5" />
        <rect x="340" y="24" width="8" height="2.5" />
        <rect x="328" y="34" width="8" height="2.5" />
        <rect x="368" y="38" width="10" height="2" />
      </g>
      <g fill="#f43f5e" fillOpacity="0.85">
        <rect x="226" y="48" width="14" height="2" />
        <rect x="295" y="40" width="12" height="2" />
        <rect x="328" y="46" width="20" height="2" />
        <rect x="368" y="52" width="14" height="2" />
      </g>
    </svg>
  );
}

const TRANSPARENT_POSTER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const VIDEO_CACHE_NAME = "hyax-chat-row-bg-v1";
const videoBlobCache = new Map<string, string>();
const videoInFlight = new Map<string, Promise<string>>();

async function loadCachedVideoUrl(url: string): Promise<string> {
  const hit = videoBlobCache.get(url);
  if (hit) return hit;
  const inflight = videoInFlight.get(url);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const cache = typeof caches !== "undefined" ? await caches.open(VIDEO_CACHE_NAME).catch(() => null) : null;
      if (cache) {
        const cachedRes = await cache.match(url);
        if (cachedRes) {
          const blob = await cachedRes.blob();
          const blobUrl = URL.createObjectURL(blob);
          videoBlobCache.set(url, blobUrl);
          return blobUrl;
        }
      }
      const res = await fetch(url);
      if (!res.ok) return url;
      if (cache) {
        await cache.put(url, res.clone()).catch(() => {});
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      videoBlobCache.set(url, blobUrl);
      return blobUrl;
    } catch {
      return url;
    } finally {
      videoInFlight.delete(url);
    }
  })();

  videoInFlight.set(url, task);
  return task;
}

function ChatRowVideo({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(() => videoBlobCache.get(url) ?? null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const cached = videoBlobCache.get(url);
    if (cached) {
      setSrc(cached);
      return;
    }
    let alive = true;
    setSrc(null);
    setReady(false);
    void loadCachedVideoUrl(url).then((resolved) => {
      if (alive) setSrc(resolved);
    });
    return () => { alive = false; };
  }, [url]);

  const video = useRef<HTMLVideoElement>(null);
  const visible = useDecorationVisible(video, !!src);
  useEffect(() => {
    const el = video.current;
    if (!el || !visible) return;
    el.defaultMuted = el.muted = true;
    void el.play().catch(() => {});
    return () => el.pause();
  }, [src, visible]);

  if (!src) return null;
  return (
    <video
      ref={video}
      src={src}
      poster={TRANSPARENT_POSTER}
      loop
      muted
      playsInline
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
      onLoadedData={() => setReady(true)}
      onPlaying={() => setReady(true)}
      className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${ready ? "opacity-100" : "opacity-0"}`}
    />
  );
}

/** Фон карточки диалога в списке чатов (пресет, картинка или видео) с мягкой подложкой под текст. */
export default function ChatRowBg({ value, roundedClass = "md:rounded-r-lg" }: { value?: string | null; roundedClass?: string }) {
  const { backgrounds: bgAnim } = usePerfEffects();
  const preset = isChatRowPreset(value) ? value : null;
  const artwork = useRef<HTMLDivElement>(null);
  const canTilt = Boolean(bgAnim && preset && isTiltPreset(preset));
  const inView = useDecorationVisible(artwork, canTilt && !!window.electronAPI);
  const tilt = useSharedTilt(canTilt && (!window.electronAPI || inView));
  if (!value) return null;
  return (
    <div ref={artwork} className={`pointer-events-none absolute inset-0 overflow-hidden ${roundedClass}`} aria-hidden>
      {preset ? (
        <PresetArtwork preset={preset} tilt={tilt} />
      ) : isVideoBg(value) ? (
        !bgAnim ? null : IS_IOS ? (
          <LoopVideo src={mediaUrl(value)} preferWebp className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <ChatRowVideo url={mediaUrl(value)} />
        )
      ) : (
        <img src={mediaUrl(value)} alt="" className="absolute inset-0 w-full h-full object-cover" decoding="async" />
      )}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(90deg, hsl(var(--background) / 0.86) 0%, hsl(var(--background) / 0.68) 48%, hsl(var(--background) / 0.28) 100%)",
        }}
      />
    </div>
  );
}
