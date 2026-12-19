import { useEffect, useRef, useState } from "react";
import type { AnimationItem } from "lottie-web";
import { loadLottie } from "@/components/chat/StickerView";
import { loadPose, type PetPack, type PetSex, type PoseName, peekPack } from "@/lib/pets";
import { usePerfEffects } from "@/lib/perf";

const PET_DPR = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;

/** Lottie мутирует переданный animationData на месте — клонируем, чтобы не портить кэш поз. */
function cloneAnimData(data: unknown): unknown {
  if (typeof structuredClone === "function") {
    try { return structuredClone(data); } catch { /* fallback ниже */ }
  }
  return JSON.parse(JSON.stringify(data));
}

/**
 * На iOS WebKit отвязанный <canvas> держит GPU IOSurface до сборки мусора,
 * а lottie-web в destroy() не обнуляет width/height. Принудительно сбрасываем
 * буфер каждого холста, чтобы сразу вернуть видеопамять WebKit.GPU.
 */
function destroyLottie(anim: AnimationItem | null, container: HTMLElement | null) {
  const canvases = container ? Array.from(container.querySelectorAll("canvas")) : [];
  try { anim?.destroy(); } catch { /* ignore */ }
  for (const c of canvases) {
    c.width = 0;
    c.height = 0;
  }
  if (container) container.innerHTML = "";
}

/**
 * Кэш статичных PNG-превью для paused-спрайтов (сетка 13 питомцев, боковые
 * карточки карусели, аватар дневника, список подарков). Вместо 18 живых
 * 60fps-холстов рендерим первый кадр один раз в очереди по одному, обнуляем
 * временный canvas и дальше показываем обычный <img>.
 */
const POSTER_CACHE_LIMIT = 96;
const posterCache = new Map<string, string>();
const posterInFlight = new Map<string, Promise<string | null>>();
let posterQueue: Promise<void> = Promise.resolve();

function rememberPoster(key: string, url: string) {
  posterCache.delete(key);
  posterCache.set(key, url);
  if (posterCache.size > POSTER_CACHE_LIMIT) {
    const oldest = posterCache.keys().next().value;
    if (oldest !== undefined) posterCache.delete(oldest);
  }
}

function renderPosterKey(species: string, pose: PoseName, coat?: string | null, sex?: PetSex | null, accKey = "-") {
  return `${species}|${pose}|${coat || ""}|${sex || ""}|${accKey}`;
}

function renderStaticPoster(
  key: string,
  species: string,
  pose: PoseName,
  look: { coat?: string | null; sex?: PetSex | null; acc?: string[] | null },
  onPack?: (pack: PetPack) => void,
): Promise<string | null> {
  const cached = posterCache.get(key);
  if (cached) {
    const p = peekPack(species);
    if (p) onPack?.(p);
    return Promise.resolve(cached);
  }
  const existing = posterInFlight.get(key);
  if (existing) return existing;

  const task = new Promise<string | null>((resolve) => {
    posterQueue = posterQueue.then(async () => {
      const hit = posterCache.get(key);
      if (hit) {
        resolve(hit);
        return;
      }
      let host: HTMLDivElement | null = null;
      let anim: AnimationItem | null = null;
      try {
        const [{ data, pack }, lottie] = await Promise.all([loadPose(species, pose, look), loadLottie()]);
        onPack?.(pack);
        if (typeof document === "undefined") {
          resolve(null);
          return;
        }
        const [w, h] = pack.canvas ?? [200, 240];
        host = document.createElement("div");
        host.style.cssText = `position:fixed;left:-9999px;top:-9999px;width:${w}px;height:${h}px;pointer-events:none;opacity:0;contain:strict;`;
        document.body.appendChild(host);
        anim = lottie.loadAnimation({
          container: host,
          renderer: "canvas",
          loop: false,
          autoplay: false,
          animationData: cloneAnimData(data),
          rendererSettings: { clearCanvas: true, preserveAspectRatio: "xMidYMid meet", dpr: 1 },
        });
        if (!anim.isLoaded) {
          await new Promise<void>((done) => {
            let settled = false;
            const fin = () => { if (!settled) { settled = true; done(); } };
            anim?.addEventListener("DOMLoaded", fin);
            window.setTimeout(fin, 250);
          });
        }
        anim.goToAndStop(0, true);
        const canvas = host.querySelector("canvas");
        const url = canvas && canvas.width > 0 && canvas.height > 0 ? canvas.toDataURL("image/png") : null;
        if (url) rememberPoster(key, url);
        resolve(url);
      } catch {
        resolve(null);
      } finally {
        destroyLottie(anim, host);
        host?.remove();
        posterInFlight.delete(key);
        // Отдаём кадр браузеру между превью, чтобы прокрутка и переходы не запинались.
        await new Promise<void>((r) => { window.setTimeout(r, 0); });
      }
    });
  });

  posterInFlight.set(key, task);
  return task;
}

/**
 * Поза питомца: Lottie из пака вида (lib/pets). Размер — холст пака × scale;
 * flip — отражение (идёт влево). Когда спрайт на паузе (сетка, боковые
 * карточки, иконки списков) — показываем кэшированный PNG-кадр без GPU-холста.
 */
export default function PetSprite({ species, pose, coat, sex, acc, scale, flip, paused, className, onPack }: {
  species: string;
  pose: PoseName;
  /** Окрас из пака (Pet.color); пусто — как нарисован. */
  coat?: string | null;
  /** Пол и надетые украшения (null — по умолчанию для пола). */
  sex?: PetSex | null;
  acc?: string[] | null;
  /** Пикселей на единицу холста; по умолчанию — из пака (как в чате). */
  scale?: number;
  flip?: boolean;
  paused?: boolean;
  className?: string;
  onPack?: (pack: PetPack) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const anim = useRef<AnimationItem | null>(null);
  const [pack, setPack] = useState<PetPack | null>(() => peekPack(species));
  const [inView, setInView] = useState(true);
  const [docHidden, setDocHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  const { pets: petsAnim } = usePerfEffects();
  const useStatic = Boolean(paused || !petsAnim);
  const effectivePaused = useStatic || !inView || docHidden;
  const pausedRef = useRef(effectivePaused);
  pausedRef.current = effectivePaused;

  const accKey = acc?.join(",") ?? "-";
  const pKey = renderPosterKey(species, pose, coat, sex, accKey);
  const [posterUrl, setPosterUrl] = useState<string | null>(() => posterCache.get(pKey) ?? null);
  const [liveReady, setLiveReady] = useState(false);

  useEffect(() => {
    setPosterUrl(posterCache.get(pKey) ?? null);
  }, [pKey]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const el = box.current;
    if (useStatic || !el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, [useStatic]);

  useEffect(() => {
    let off = false;
    const container = box.current;

    if (useStatic) {
      setLiveReady(false);
      if (anim.current) {
        destroyLottie(anim.current, container);
        anim.current = null;
      }
      void renderStaticPoster(pKey, species, pose, { coat, sex, acc }, (p) => {
        if (off) return;
        setPack(p);
        onPack?.(p);
      }).then((url) => {
        if (off) return;
        const p = peekPack(species);
        if (p) { setPack(p); onPack?.(p); }
        if (url) setPosterUrl(url);
      });
      return () => { off = true; };
    }

    setLiveReady(false);
    void Promise.all([loadPose(species, pose, { coat, sex, acc }), loadLottie()]).then(([{ data, pack: p }, lottie]) => {
      if (off || !box.current) return;
      setPack(p);
      onPack?.(p);
      destroyLottie(anim.current, box.current);
      anim.current = lottie.loadAnimation({
        container: box.current,
        renderer: "canvas",
        loop: true,
        autoplay: !pausedRef.current,
        animationData: cloneAnimData(data),
        rendererSettings: { clearCanvas: true, preserveAspectRatio: "xMidYMid meet", dpr: PET_DPR },
      });
      setLiveReady(true);
    }).catch(() => {});

    return () => {
      off = true;
      destroyLottie(anim.current, container);
      anim.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [species, pose, coat, sex, accKey, useStatic]);

  useEffect(() => {
    if (!anim.current || useStatic) return;
    if (effectivePaused) anim.current.pause(); else anim.current.play();
  }, [effectivePaused, useStatic]);

  const k = scale ?? pack?.scale ?? 0.3;
  const [w, h] = pack?.canvas ?? [200, 240];
  const showPoster = Boolean(posterUrl && (useStatic || !liveReady));
  return (
    <div
      className={className}
      aria-hidden
      style={{
        position: "relative",
        width: w * k,
        height: h * k,
        transform: flip ? "scaleX(-1)" : undefined,
      }}
    >
      {showPoster && (
        <img
          src={posterUrl!}
          alt=""
          draggable={false}
          decoding="async"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "contain",
            pointerEvents: "none",
          }}
        />
      )}
      <div ref={box} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}
