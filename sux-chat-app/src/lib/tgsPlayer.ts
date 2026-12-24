import { desktopMotionPaused, subscribeDesktopMotion } from "./desktopMotion";
import type { AnimationItem } from "lottie-web";
import type { DotLottie } from "@lottiefiles/dotlottie-web";
import { cachedImage, putCachedImageBlob } from "@/lib/imageCache";

/**
 * Анимированные стикеры и эмодзи .tgs (Lottie в gzip) — не больше, чем
 * выдержит память.
 *
 * Движок — ThorVG (@lottiefiles/dotlottie-web, WebAssembly), как rlottie у
 * Telegram. lottie-web строит из JSON дерево объектов в куче JS — ~70 байт
 * на байт JSON: стикер пака «Kolobki» (~3000 фигур) стоил 35–100 МБ, весь
 * пак из 50 разом — 2,6 ГБ кучи и 4 кадра в секунду. Открыл пак — окно
 * компьютера падало (баг-репорт b3103cc9), WebView iPhone убивала система
 * (59841892). ThorVG на тех же 50 — ~11 МБ на стикер и 44 кадра в секунду.
 * lottie-web остался для перекрашиваемых эмодзи (им нужен svg: цвет текста
 * задаёт CSS) и про запас — если WebAssembly не завёлся.
 *
 * Память WebAssembly назад системе не отдаётся, поэтому и с ThorVG:
 *  • анимация живёт, только пока стикер на экране (общий IntersectionObserver);
 *    ушёл с экрана — уничтожается, остаётся застывший кадр;
 *  • живые вместе весят не больше бюджета (длина JSON; на телефоне меньше);
 *    не влезли — ждут в очереди с застывшим кадром, а играющие уступают место
 *    после каждого круга — анимируются все, по очереди;
 *  • застывший кадр ждущим рисуется заранее, по одному за раз, и кэшируется;
 *    тексты .tgs — тоже, но не больше TGS_CACHE_MAX.
 */
export const loadLottie = () => import("lottie-web").then((m) => m.default);

let thorPromise: Promise<typeof DotLottie> | null = null;
/** ThorVG и его wasm — со своего сайта, а не с CDN пакета (jsdelivr из России
 *  открывается не всегда). Грузится при первом .tgs. */
const loadThor = () => (thorPromise = thorPromise || Promise.all([
  import("@lottiefiles/dotlottie-web"),
  import("@lottiefiles/dotlottie-web/dotlottie-player.wasm?url"),
]).then(([m, wasm]) => {
  m.DotLottie.setWasmUrl(wasm.default);
  return m.DotLottie;
}));
/** null — ещё не пробовали; false — WebAssembly не завёлся, рисуем lottie-web. */
let thorOk: boolean | null = typeof WebAssembly === "object" ? null : false;

const PHONE = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const TGS_CACHE_MAX = PHONE ? 600 : 1600;
const tgsCache = new Map<string, Promise<string>>();
const tgsRawMem = new Map<string, ArrayBuffer>();
const tgsSubs = new Map<string, Set<() => void>>();
const TGS_DB = "hyax-tgs";
const TGS_STORE = "tgs";

export const tgsKeyOf = (url?: string | null): string | null => {
  if (!url) return null;
  try {
    const u = new URL(url, location.href);
    return u.search ? null : u.pathname;
  } catch {
    return url.startsWith("/") && !url.includes("?") ? url : null;
  }
};

export const tgsPosterKeyOf = (url?: string | null): string | null => {
  const k = tgsKeyOf(url);
  return k ? `/__tgs_poster__${k}` : null;
};

let tgsDbp: Promise<IDBDatabase | null> | null = null;
function tgsDb(): Promise<IDBDatabase | null> {
  if (tgsDbp) return tgsDbp;
  tgsDbp = new Promise((res) => {
    try {
      const r = indexedDB.open(TGS_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(TGS_STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch {
      res(null);
    }
  });
  return tgsDbp;
}

const extractBuf = (v: unknown): ArrayBuffer | null => {
  if (v instanceof ArrayBuffer && v.byteLength > 0) return v;
  if (v && typeof v === "object" && (v as { buf?: unknown }).buf instanceof ArrayBuffer) {
    const b = (v as { buf: ArrayBuffer }).buf;
    return b.byteLength > 0 ? b : null;
  }
  return null;
};

/** Поднять все сохранённые .tgs из IndexedDB в память одним чтением при старте. */
export async function warmTgs(): Promise<number> {
  const d = await tgsDb();
  if (!d) return 0;
  return new Promise((res) => {
    try {
      const st = d.transaction(TGS_STORE).objectStore(TGS_STORE);
      const keys = st.getAllKeys();
      const vals = st.getAll();
      vals.onsuccess = () => {
        let n = 0;
        (keys.result || []).forEach((k, i) => {
          if (typeof k !== "string" || tgsRawMem.has(k)) return;
          const buf = extractBuf(vals.result[i]);
          if (buf) {
            tgsRawMem.set(k, buf);
            n++;
          }
        });
        res(n);
      };
      vals.onerror = () => res(0);
    } catch {
      res(0);
    }
  });
}

async function tgsIdbHas(k: string): Promise<boolean> {
  if (tgsRawMem.has(k)) return true;
  const d = await tgsDb();
  if (!d) return false;
  return new Promise((res) => {
    try {
      const q = d.transaction(TGS_STORE).objectStore(TGS_STORE).count(k);
      q.onsuccess = () => res((q.result || 0) > 0);
      q.onerror = () => res(false);
    } catch {
      res(false);
    }
  });
}

async function tgsIdbGet(k: string): Promise<ArrayBuffer | null> {
  const memHit = tgsRawMem.get(k);
  if (memHit && memHit.byteLength > 0) return memHit;
  const d = await tgsDb();
  if (!d) return null;
  return new Promise((res) => {
    try {
      const q = d.transaction(TGS_STORE).objectStore(TGS_STORE).get(k);
      q.onsuccess = () => {
        const buf = extractBuf(q.result);
        if (buf) tgsRawMem.set(k, buf);
        res(buf);
      };
      q.onerror = () => res(null);
    } catch {
      res(null);
    }
  });
}

async function tgsIdbPut(k: string, buf: ArrayBuffer): Promise<void> {
  if (!buf.byteLength) return;
  tgsRawMem.set(k, buf);
  const d = await tgsDb();
  if (!d) return;
  return new Promise((res) => {
    try {
      const tx = d.transaction(TGS_STORE, "readwrite");
      tx.objectStore(TGS_STORE).put({ buf }, k);
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    } catch {
      res();
    }
  });
}

export function subscribeTgsReady(url: string, fn: () => void): () => void {
  const k = tgsKeyOf(url) || url;
  let set = tgsSubs.get(k);
  if (!set) {
    set = new Set();
    tgsSubs.set(k, set);
  }
  set.add(fn);
  return () => {
    const cur = tgsSubs.get(k);
    if (!cur) return;
    cur.delete(fn);
    if (!cur.size) tgsSubs.delete(k);
  };
}

export async function hasCachedTgs(url?: string | null): Promise<boolean> {
  const k = tgsKeyOf(url);
  if (!k) return false;
  if (tgsCache.has(k)) return true;
  return tgsIdbHas(k);
}

export async function getCachedTgsBlob(url: string, resolvedFetchUrl?: string): Promise<Blob | null> {
  const k = tgsKeyOf(url);
  if (!k) return null;
  const hit = await tgsIdbGet(k);
  if (hit && hit.byteLength > 0) {
    return new Blob([hit], { type: "application/gzip" });
  }
  const target = resolvedFetchUrl || url;
  try {
    const r = await fetch(target, { mode: "cors", credentials: "omit" });
    if (!r.ok) return null;
    const buf = await r.arrayBuffer();
    if (!buf.byteLength) return null;
    await tgsIdbPut(k, buf);
    return new Blob([buf], { type: "application/gzip" });
  } catch {
    return null;
  }
}

export async function putCachedTgsBytes(url: string, bytes: ArrayBuffer | Uint8Array): Promise<void> {
  const k = tgsKeyOf(url);
  if (!k) return;
  const buf =
    bytes instanceof Uint8Array
      ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      : bytes;
  if (!buf.byteLength) return;
  await tgsIdbPut(k, buf);
  const set = tgsSubs.get(k);
  if (set) {
    for (const fn of set) fn();
  }
}

/** Текст JSON анимации (gzip распакован) с постоянным кэшем в IndexedDB. */
const loadTgsText = (url: string) => {
  const cacheKey = tgsKeyOf(url) || url;
  let p = tgsCache.get(cacheKey);
  if (p) {
    // Свежий — в конец: выбрасываем самые давние.
    tgsCache.delete(cacheKey);
    tgsCache.set(cacheKey, p);
    return p;
  }
  p = (async () => {
    const idbKey = tgsKeyOf(url);
    let buf = idbKey ? await tgsIdbGet(idbKey) : null;
    let fromNetwork = false;
    if (!buf || !buf.byteLength) {
      const r = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      buf = await r.arrayBuffer();
      fromNetwork = true;
    }
    const { inflate } = await import("pako");
    const text = new TextDecoder().decode(inflate(new Uint8Array(buf)));
    if (fromNetwork && idbKey && buf.byteLength > 0) {
      void tgsIdbPut(idbKey, buf);
    }
    return text;
  })();
  p.catch(() => tgsCache.delete(cacheKey));
  tgsCache.set(cacheKey, p);
  while (tgsCache.size > TGS_CACHE_MAX) tgsCache.delete(tgsCache.keys().next().value as string);
  return p;
};
/** Разобранная анимация — для lottie-web. */
export const loadTgs = (url: string): Promise<object> => loadTgsText(url).then((t) => JSON.parse(t));

/** Сумма длин JSON живых анимаций (~15 байт памяти ThorVG на байт): ~150 МБ на
 *  телефоне, ~300 МБ на компьютере. Обычный стикер Telegram — 100–300 КБ JSON. */
const LIVE_BUDGET = PHONE ? 10_000_000 : 20_000_000;
const LIVE_MAX = PHONE ? 16 : 40;
/** lottie-web на тот же JSON тратит памяти впятеро больше. */
const LOTTIE_WEIGHT = 5;
/** Плотнее 2× стикер не рисуем: на экране 3× разницы не видно, а кадр вдвое дороже. */
const dpr = () => Math.min(2, window.devicePixelRatio || 1);

type Poster = { url: string; w: number };
const POSTER_MAX = PHONE ? 600 : 2000;
const posters = new Map<string, Poster>();
const posterMapKey = (src: string) => tgsKeyOf(src) || src;
const posterFor = (src: string, w: number): Poster | null => {
  const k = posterMapKey(src);
  const p = posters.get(k);
  if (p && p.w >= w * 0.75) return p;
  const pk = tgsPosterKeyOf(src);
  const persisted = pk ? cachedImage(pk) : null;
  if (persisted) return { url: persisted, w: Math.max(w, 128) };
  return null;
};
const anyPosterUrl = (src: string): string | null => {
  const p = posters.get(posterMapKey(src));
  if (p) return p.url;
  const pk = tgsPosterKeyOf(src);
  return pk ? cachedImage(pk) : null;
};
const keepPoster = (src: string, p: Poster) => {
  const k = posterMapKey(src);
  const old = posters.get(k);
  if (old && old.w > p.w) return;
  posters.delete(k);
  posters.set(k, p);
  while (posters.size > POSTER_MAX) posters.delete(posters.keys().next().value as string);
};

function persistCanvasPoster(src: string, c: HTMLCanvasElement) {
  if (!c || !c.width) return;
  const k = posterMapKey(src);
  const pk = tgsPosterKeyOf(src);
  const existing = posters.get(k);
  const alreadyPersisted = pk ? !!cachedImage(pk) : false;
  if (existing && existing.w >= c.width * 0.85 && alreadyPersisted) return;
  const w = c.width;
  try {
    c.toBlob((blob) => {
      if (!blob || !blob.size) return;
      if (pk) {
        void putCachedImageBlob(pk, blob).then((blobUrl) => {
          if (blobUrl) keepPoster(src, { url: blobUrl, w });
        });
      } else {
        keepPoster(src, { url: URL.createObjectURL(blob), w });
      }
    }, "image/png");
  } catch {
    /* холст недоступен */
  }
}

const inflightPosters = new Map<string, Promise<string | null>>();
function renderOffscreenPoster(src: string, text: string, minCssPx: number): Promise<string | null> {
  const k = posterMapKey(src);
  const running = inflightPosters.get(k);
  if (running) return running;
  const size = Math.max(minCssPx, 96);
  const job = (async (): Promise<string | null> => {
    const box = document.createElement("div");
    box.style.cssText = `position:fixed;left:-10000px;top:0;width:${size}px;height:${size}px;pointer-events:none`;
    document.body.appendChild(box);
    let canvas: HTMLCanvasElement | null = null;
    let cleanup: (() => void) | null = null;
    try {
      let rendered = false;
      if (thorOk !== false) {
        try {
          const DL = await loadThor();
          const c = canvasIn(box);
          canvas = c;
          const a = new DL(thorConfig(c, text, false, false));
          cleanup = () => { a.destroy(); };
          rendered = await new Promise<boolean>((done) => {
            let over = false;
            const finish = (ok: boolean) => { if (!over) { over = true; done(ok); } };
            a.addEventListener("load", () => a.setFrame(0));
            a.addEventListener("render", () => finish(true));
            a.addEventListener("loadError", () => finish(false));
            setTimeout(() => finish(false), 2500);
          });
          if (rendered) thorOk = true;
          else { a.destroy(); c.remove(); canvas = null; cleanup = null; if (thorOk === null) thorOk = false; }
        } catch {
          if (thorOk === null) thorOk = false;
        }
      }
      if (!rendered) {
        const lottie = await loadLottie();
        const a = lottie.loadAnimation({ container: box, renderer: "canvas", loop: false, autoplay: false, animationData: JSON.parse(text) });
        cleanup = () => { a.destroy(); };
        if (a.isLoaded) {
          a.goToAndStop(0, true);
          canvas = box.querySelector("canvas");
        }
      }
      if (!canvas || !canvas.width) return null;
      const w = canvas.width;
      const blob = await new Promise<Blob | null>((r) => canvas!.toBlob(r, "image/png"));
      if (!blob || !blob.size) return null;
      const pk = tgsPosterKeyOf(src);
      const url = pk ? (await putCachedImageBlob(pk, blob)) || URL.createObjectURL(blob) : URL.createObjectURL(blob);
      keepPoster(src, { url, w });
      return url;
    } catch {
      return null;
    } finally {
      const canvases = Array.from(box.querySelectorAll("canvas"));
      try { cleanup?.(); } catch { /* ignore */ }
      for (const c of canvases) { c.width = 0; c.height = 0; }
      box.remove();
    }
  })();
  inflightPosters.set(k, job);
  void job.finally(() => inflightPosters.delete(k));
  return job;
}

const live = new Set<Player>();
let liveWeight = 0;
const queue: Player[] = [];
const staticPosterQueue: Player[] = [];
/** Поставленные на паузу pauseTgs(true) — их и снимет pauseTgs(false). */
const held = new Set<Player>();

subscribeDesktopMotion(() => {
  const idle = desktopMotionPaused();
  for (const p of live) if (!held.has(p)) p.hold(idle);
  if (!idle) pump();
});

/**
 * Пауза всех живых анимаций на экране — пока открыто меню эффектов стикера:
 * под размытием они только грузили бы телефон, и меню выезжало рывками (баг-
 * репорт e09e591f). Анимации, запущенные после, не трогаем.
 */
export function pauseTgs(on: boolean) {
  if (on) {
    for (const p of live) if (p.hold(true)) held.add(p);
  } else {
    if (!desktopMotionPaused()) for (const p of held) p.hold(false);
    held.clear();
    schedulePosters();
  }
}

/** Выдать места ждущим (строго по очереди), остальным — застывший кадр. */
function pump() {
  if (desktopMotionPaused()) return;
  while (queue.length) {
    const p = queue[0];
    const fits = live.size === 0 || (live.size < LIVE_MAX && liveWeight + p.weight <= LIVE_BUDGET);
    if (!fits) break;
    queue.shift();
    p.start();
  }
  schedulePosters();
}

let posterActive = 0;
const POSTER_CONCURRENCY = PHONE ? 2 : 4;
/** Застывший кадр статичным иконкам (loop=false) и ждущим в очереди — с постоянным кэшем в IndexedDB. */
function schedulePosters() {
  if (held.size || desktopMotionPaused()) return;
  while (posterActive < POSTER_CONCURRENCY) {
    const nextStatic = staticPosterQueue.shift();
    const next = nextStatic || queue.find((p) => p.needsPoster());
    if (!next) break;
    next.markPosterStarted();
    posterActive++;
    setTimeout(() => {
      void next.drawPoster().finally(() => {
        posterActive--;
        schedulePosters();
      });
    }, 4);
  }
}

let io: IntersectionObserver | null = null;
const byEl = new Map<Element, Player>();
const observe = (el: Element, p: Player) => {
  io = io || new IntersectionObserver((entries) => {
    for (const e of entries) byEl.get(e.target)?.setVisible(e.isIntersecting);
  }, { rootMargin: "80px" });
  byEl.set(el, p);
  io.observe(el);
};
const unobserve = (el: Element) => { byEl.delete(el); io?.unobserve(el); };

/** Холст для ThorVG — во всю площадь стикера, как у lottie-web. */
const canvasIn = (el: HTMLElement) => {
  const c = document.createElement("canvas");
  c.style.cssText = "width:100%;height:100%;display:block";
  el.appendChild(c);
  return c;
};

const thorConfig = (canvas: HTMLCanvasElement, data: string, loop: boolean, autoplay: boolean) => ({
  canvas, data, loop, autoplay,
  // Видимость ведём сами (общий наблюдатель выше), свой ему не нужен.
  renderConfig: { freezeOnOffscreen: false, autoResize: false, devicePixelRatio: dpr() },
});

type Renderer = "canvas" | "svg";

class Player {
  state: "idle" | "waiting" | "live" | "done" = "idle";
  weight = 0;
  /** Снять живую анимацию (любым движком). */
  private kill: (() => void) | null = null;
  private text: string | null = null;
  private visible = false;
  private disposed = false;
  private loading = false;
  // Застывший кадр пробовали рисовать — второй раз не пытаемся.
  private posterTried = false;
  private posterJob: Promise<void> | null = null;
  /** Пауза и продолжение живой анимации (любым движком). */
  private pauser: ((on: boolean) => void) | null = null;

  constructor(private el: HTMLElement, private src: string, private loop: boolean, private renderer: Renderer, private onError: () => void) {
    // Синхронный показ сохранённого постера в 0 мс до первого кадра и без мигания пустотой.
    const sharp = posterFor(src, this.width());
    const fallbackUrl = sharp?.url || anyPosterUrl(src);
    if (fallbackUrl) {
      this.showPoster(fallbackUrl);
      if (!loop && sharp) {
        this.state = "done";
        return;
      }
    }
    observe(el, this);
  }

  private thor() { return this.renderer === "canvas" && thorOk !== false; }
  private cssWidth() { return Math.round(this.el.clientWidth || 64); }
  private width() { return Math.round(this.cssWidth() * dpr()); }

  setVisible(v: boolean) {
    if (this.disposed || this.visible === v) return;
    this.visible = v;
    if (v) this.want();
    else this.unwant();
  }

  private want() {
    if (this.state !== "idle" || this.loading) return;
    const sharp = posterFor(this.src, this.width());
    const fallbackUrl = sharp?.url || anyPosterUrl(this.src);
    if (fallbackUrl) {
      this.showPoster(fallbackUrl);
      if (!this.loop && sharp) {
        this.state = "done";
        unobserve(this.el);
        return;
      }
    }
    this.loading = true;
    // Не загрузился сам ThorVG — дальше всё через lottie-web.
    const engine = this.thor()
      ? loadThor().then(() => {}, () => { thorOk = false; return loadLottie().then(() => {}); })
      : loadLottie().then(() => {});
    Promise.all([engine, loadTgsText(this.src)]).then(([, text]) => {
      this.loading = false;
      if (this.disposed || !this.visible || this.state !== "idle") return;
      this.text = text;
      if (!this.loop) {
        // Иконки в панели эмодзи, полосе наборов, поле ввода и сайдбаре (loop=false):
        // рисуем и сохраняем чёткий кадр в IndexedDB без запуска живого цикла.
        this.state = "waiting";
        staticPosterQueue.push(this);
        schedulePosters();
        return;
      }
      this.weight = text.length * (this.thor() ? 1 : LOTTIE_WEIGHT);
      this.enqueue();
    }).catch(() => {
      this.loading = false;
      if (!this.disposed) this.onError();
    });
  }

  private enqueue() {
    this.state = "waiting";
    queue.push(this);
    pump();
  }

  private unwant() {
    if (this.state === "waiting") {
      const i = queue.indexOf(this);
      if (i >= 0) queue.splice(i, 1);
      const si = staticPosterQueue.indexOf(this);
      if (si >= 0) staticPosterQueue.splice(si, 1);
      this.state = "idle";
    } else if (this.state === "live") {
      this.stopLive(true);
      this.state = "idle";
      pump();
    }
    // Текст держит кэш (если ещё не вытеснен) — не держим сами.
    if (this.state === "idle") this.text = null;
  }

  /** Пауза (pauseTgs); true — было что ставить на паузу. */
  hold(on: boolean): boolean {
    if (!this.pauser) return false;
    try { this.pauser(on); } catch { /* уже уничтожена */ }
    return true;
  }

  markPosterStarted() {
    this.posterTried = true;
  }

  needsPoster() {
    return !this.posterTried && this.text != null && !posterFor(this.src, this.width());
  }

  /** Первый кадр — во внеэкранном холсте с сохранением PNG в постоянный IndexedDB-кэш. */
  drawPoster(): Promise<void> {
    this.posterTried = true;
    if (this.disposed || (this.state !== "waiting" && this.loop) || this.text == null) return Promise.resolve();
    const text = this.text;
    const job = renderOffscreenPoster(this.src, text, this.cssWidth()).then((url) => {
      if (this.disposed || !url) return;
      if (this.state !== "live") {
        this.showPoster(url);
      }
      if (!this.loop) {
        this.state = "done";
        this.text = null;
        unobserve(this.el);
      }
    });
    this.posterJob = job.catch(() => {}).finally(() => { this.posterJob = null; });
    return this.posterJob;
  }

  start() {
    this.state = "live";
    live.add(this);
    liveWeight += this.weight;
    const go = () => {
      if (this.state !== "live" || this.text == null) return;
      if (this.thor()) this.startThor(this.text); else this.startLottie(this.text);
    };
    if (this.posterJob) void this.posterJob.then(go); else go();
  }

  private startThor(text: string) {
    void loadThor().then((DL) => {
      if (this.state !== "live" || this.kill) return;
      const c = canvasIn(this.el);
      const a = new DL(thorConfig(c, text, this.loop, !desktopMotionPaused()));
      this.kill = () => { a.destroy(); c.width = 0; c.height = 0; c.remove(); };
      this.pauser = (on) => (on ? a.pause() : a.play());
      // Первый кадр нарисован — сохраняем постер в постоянный кэш и убираем подложку.
      const first = () => {
        a.removeEventListener("render", first);
        thorOk = true;
        persistCanvasPoster(this.src, c);
        this.hidePoster();
      };
      a.addEventListener("render", first);
      a.addEventListener(this.loop ? "loop" : "complete", () => setTimeout(() => this.cycled(), 0));
      a.addEventListener("loadError", () => setTimeout(() => this.thorFailed(), 0));
    });
  }

  /** ThorVG не справился: ни разу не работал — значит, движок (дальше
   *  lottie-web), иначе — сам файл. */
  private thorFailed() {
    if (this.state !== "live") return;
    this.kill?.();
    this.kill = null;
    if (thorOk === null) {
      thorOk = false;
      if (this.text != null) this.startLottie(this.text);
    } else {
      this.stopLive(false);
      this.state = "done";
      this.onError();
      pump();
    }
  }

  private startLottie(text: string) {
    void loadLottie().then((lottie) => {
      if (this.state !== "live" || this.kill) return;
      const a: AnimationItem = lottie.loadAnimation({ container: this.el, renderer: this.renderer, loop: this.loop, autoplay: !desktopMotionPaused(), animationData: JSON.parse(text) });
      this.kill = () => {
        const canvases = Array.from(this.el.querySelectorAll("canvas"));
        a.destroy();
        for (const c of canvases) { c.width = 0; c.height = 0; }
      };
      this.pauser = (on) => (on ? a.pause() : a.play());
      const onReady = () => {
        if (this.renderer === "canvas") {
          const c = this.el.querySelector("canvas");
          if (c) persistCanvasPoster(this.src, c);
        }
        this.hidePoster();
      };
      if (a.isLoaded) onReady(); else a.addEventListener("DOMLoaded", onReady);
      a.addEventListener(this.loop ? "loopComplete" : "complete", () => setTimeout(() => this.cycled(), 0));
    }).catch(() => { if (this.state === "live") { this.stopLive(false); this.state = "done"; this.onError(); pump(); } });
  }

  /** Проиграл круг: другие ждут — уступить место и встать в конец очереди. */
  private cycled() {
    if (this.state !== "live" || this.disposed) return;
    if (!this.loop) {
      this.stopLive(true);
      this.state = "done";
      pump();
      return;
    }
    if (!queue.length) return;
    this.stopLive(true);
    this.state = "idle";
    if (this.visible) this.enqueue(); else pump();
  }

  private stopLive(keepFrame: boolean) {
    if (keepFrame) this.snapshot();
    this.kill?.();
    this.kill = null;
    this.pauser = null;
    held.delete(this);
    if (live.delete(this)) liveWeight -= this.weight;
  }

  private snapshot() {
    if (this.renderer !== "canvas") return;
    const c = this.el.querySelector("canvas");
    if (!c || !c.width) return;
    persistCanvasPoster(this.src, c);
    const existing = anyPosterUrl(this.src);
    if (existing) {
      this.showPoster(existing);
      return;
    }
    try {
      const p = { url: c.toDataURL("image/png"), w: c.width };
      keepPoster(this.src, p);
      this.showPoster(p.url);
    } catch { /* холст недоступен — без кадра */ }
  }

  private showPoster(url: string) {
    const s = this.el.style;
    if (this.renderer === "svg") {
      const mask = `url("${url}") center / contain no-repeat`;
      s.backgroundColor = "currentColor";
      s.webkitMask = mask;
      s.mask = mask;
      return;
    }
    s.backgroundImage = `url("${url}")`;
    s.backgroundSize = "contain";
    s.backgroundPosition = "center";
    s.backgroundRepeat = "no-repeat";
  }

  private hidePoster() {
    const s = this.el.style;
    if (this.renderer === "svg") {
      s.backgroundColor = "";
      s.webkitMask = "";
      s.mask = "";
      return;
    }
    s.backgroundImage = "";
  }

  dispose() {
    this.disposed = true;
    unobserve(this.el);
    const i = queue.indexOf(this);
    if (i >= 0) queue.splice(i, 1);
    const si = staticPosterQueue.indexOf(this);
    if (si >= 0) staticPosterQueue.splice(si, 1);
    const wasLive = this.state === "live";
    this.stopLive(wasLive && !anyPosterUrl(this.src));
    this.state = "idle";
    this.text = null;
    if (wasLive || i >= 0) pump();
  }
}

/** Своя анимация .tgs вне бюджета (один крупный стикер): элемент size×size с
 *  холстом. Крупный стикер в меню эффектов и источник для копий в эффекте
 *  (MessageEffect рисует её кадр в каждую копию — одна анимация на все). */
export type TgsSource = { el: HTMLElement; canvas: HTMLCanvasElement; destroy: () => void };
export async function tgsSource(src: string, size: number): Promise<TgsSource> {
  const text = await loadTgsText(src);
  const box = document.createElement("div");
  // Пока не поставили на место — вне экрана, но с размером: по нему движок
  // выставляет холст.
  box.style.cssText = `position:fixed;left:-10000px;top:0;width:${size}px;height:${size}px;pointer-events:none`;
  document.body.appendChild(box);
  if (thorOk !== false) {
    try {
      const DL = await loadThor();
      const c = canvasIn(box);
      const a = new DL(thorConfig(c, text, true, true));
      const ok = await new Promise<boolean>((res) => {
        const first = () => { a.removeEventListener("render", first); res(true); };
        a.addEventListener("render", first);
        a.addEventListener("loadError", () => res(false));
        setTimeout(() => res(false), 4000);
      });
      if (ok) { thorOk = true; return { el: box, canvas: c, destroy: () => { a.destroy(); box.remove(); } }; }
      a.destroy();
      c.remove();
      if (thorOk === null) thorOk = false;
    } catch { if (thorOk === null) thorOk = false; }
  }
  const lottie = await loadLottie();
  const a = lottie.loadAnimation({ container: box, renderer: "canvas", loop: true, autoplay: true, animationData: JSON.parse(text) });
  return { el: box, canvas: box.querySelector("canvas") as HTMLCanvasElement, destroy: () => { a.destroy(); box.remove(); } };
}

/** Проигрывать .tgs в элементе под присмотром бюджета; вернуть — снять. */
export function mountTgs(el: HTMLElement, src: string, opts: { loop?: boolean; renderer?: Renderer; onError: () => void }): () => void {
  const p = new Player(el, src, opts.loop ?? true, opts.renderer || "canvas", opts.onError);
  return () => p.dispose();
}

/** Для проверок: сколько живых и сколько ждут, каким движком. */
export const tgsStats = () => ({ live: live.size, weight: liveWeight, waiting: queue.length, cached: tgsCache.size, posters: posters.size, engine: thorOk === false ? "lottie-web" : thorOk ? "thorvg" : "?" });
