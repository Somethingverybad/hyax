import { useEffect, useState } from "react";

/**
 * Кэш картинок и видеостикеров (аватары, обложки групп, стикеры, свои эмодзи),
 * потому что HTTP-кэш нам не помощник: CDN отдаёт медиа с `cache-control: max-age=0`,
 * и WebView/Electron на каждом показе заново спрашивал сервер — картинка пропадала.
 *
 * Память — мгновенно при повторном показе; IndexedDB — между запусками и в офлайне.
 * Ключ — путь без домена: CDN, прямой адрес и офлайн P2P — один и тот же файл.
 * Подписанные ссылки (s3, с подписью в query) не кэшируем — у них свой срок.
 */
const mem = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();
const subs = new Map<string, Set<(src: string) => void>>();
const MAX_BYTES = 5 * 1024 * 1024;
const DB = "hyax-img", STORE = "img";

export const canonicalMediaKey = (url?: string | null): string | null => {
  if (!url) return null;
  try {
    const u = new URL(url, location.href);
    return u.search ? null : u.pathname;
  } catch {
    return url.startsWith("/") && !url.includes("?") ? url : null;
  }
};

const keyOf = (url: string) => canonicalMediaKey(url);

const isCacheableBlob = (b: Blob, k: string): boolean => {
  if (!b.size || b.size > MAX_BYTES) return false;
  if (b.type.startsWith("image/") || b.type === "video/webm" || b.type === "video/mp4") return true;
  return /\.(png|webp|gif|jpe?g|svg|webm|mp4)$/i.test(k);
};

const guessMimeFromKey = (k: string): string => {
  const lower = k.toLowerCase();
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.startsWith("/__tgs_poster__/")) return "image/png";
  return "application/octet-stream";
};

function notifySubscribers(k: string, objectUrl: string) {
  const set = subs.get(k);
  if (!set) return;
  for (const fn of set) fn(objectUrl);
}

function subscribeKey(k: string, fn: (src: string) => void): () => void {
  let set = subs.get(k);
  if (!set) {
    set = new Set();
    subs.set(k, set);
  }
  set.add(fn);
  return () => {
    const cur = subs.get(k);
    if (!cur) return;
    cur.delete(fn);
    if (!cur.size) subs.delete(k);
  };
}

let dbp: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
  return dbp;
}

/** Запись — байты и тип, а не Blob: Blob в IndexedDB WebKit хранит не везде
 *  (в эфемерной сессии не сохраняет, в WKWebView бывает нечитаем после
 *  перезапуска процесса), и картинки после запуска снова шли в сеть.
 *  Старые записи-Blob читаются как раньше. */
type Rec = Blob | { type: string; buf: ArrayBuffer };
const toBlob = (v: unknown, fallbackType = ""): Blob | null =>
  v instanceof Blob ? v
  : v && typeof v === "object" && (v as { buf?: unknown }).buf instanceof ArrayBuffer
    ? new Blob([(v as { buf: ArrayBuffer }).buf], { type: (v as { type?: string }).type || fallbackType })
    : null;

async function idbHas(k: string): Promise<boolean> {
  const d = await db(); if (!d) return false;
  return new Promise((res) => {
    try {
      const q = d.transaction(STORE).objectStore(STORE).count(k);
      q.onsuccess = () => res((q.result || 0) > 0);
      q.onerror = () => res(false);
    } catch { res(false); }
  });
}

async function idbGet(k: string): Promise<Blob | null> {
  const d = await db(); if (!d) return null;
  return new Promise((res) => {
    try {
      const q = d.transaction(STORE).objectStore(STORE).get(k);
      q.onsuccess = () => res(toBlob(q.result, guessMimeFromKey(k)));
      q.onerror = () => res(null);
    } catch { res(null); }
  });
}

async function idbPut(k: string, b: Blob) {
  const d = await db(); if (!d) return;
  try {
    const rec: Rec = { type: b.type || guessMimeFromKey(k), buf: await b.arrayBuffer() };
    d.transaction(STORE, "readwrite").objectStore(STORE).put(rec, k);
  } catch { /* место кончилось — не страшно */ }
}

function setMemBlob(k: string, b: Blob): string {
  const existing = mem.get(k);
  if (existing) return existing;
  const normalized = b.type ? b : new Blob([b], { type: guessMimeFromKey(k) });
  const o = URL.createObjectURL(normalized);
  mem.set(k, o);
  notifySubscribers(k, o);
  return o;
}

function load(url: string, k: string): Promise<string | null> {
  const m = mem.get(k);
  if (m) return Promise.resolve(m);
  const p = inflight.get(k);
  if (p) return p;
  const job = (async () => {
    const hit = await idbGet(k);
    if (hit) return setMemBlob(k, hit);
    try {
      const r = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!r.ok) return null;
      const b = await r.blob();
      if (!isCacheableBlob(b, k)) return null;
      const typed = b.type ? b : new Blob([b], { type: guessMimeFromKey(k) });
      void idbPut(k, typed);
      return setMemBlob(k, typed);
    } catch { return null; }
  })();
  inflight.set(k, job);
  void job.finally(() => inflight.delete(k));
  return job;
}

/** Проверить наличие файла в памяти или IndexedDB без скачивания из сети. */
export async function hasCachedImage(url?: string | null): Promise<boolean> {
  const k = canonicalMediaKey(url);
  if (!k) return false;
  if (mem.has(k)) return true;
  return idbHas(k);
}

/** Получить сырой Blob из IndexedDB (или скачать и закэшировать, если онлайн) — для P2P-передачи наборов. */
export async function getCachedImageBlob(url: string, resolvedFetchUrl?: string): Promise<Blob | null> {
  const k = canonicalMediaKey(url);
  if (!k) return null;
  const hit = await idbGet(k);
  if (hit) {
    setMemBlob(k, hit);
    return hit;
  }
  const target = resolvedFetchUrl || url;
  try {
    const r = await fetch(target, { mode: "cors", credentials: "omit" });
    if (!r.ok) return null;
    const b = await r.blob();
    if (!isCacheableBlob(b, k)) return null;
    const typed = b.type ? b : new Blob([b], { type: guessMimeFromKey(k) });
    await idbPut(k, typed);
    setMemBlob(k, typed);
    return typed;
  } catch {
    return null;
  }
}

/** Записать полученный по P2P (или фоном) файл в IndexedDB + память и разбудить ждущие компоненты. */
export async function putCachedImageBlob(url: string, blob: Blob): Promise<string | null> {
  const k = canonicalMediaKey(url);
  if (!k || !blob.size || blob.size > MAX_BYTES) return null;
  const typed = blob.type ? blob : new Blob([blob], { type: guessMimeFromKey(k) });
  await idbPut(k, typed);
  const existing = mem.get(k);
  if (existing) {
    notifySubscribers(k, existing);
    return existing;
  }
  const o = URL.createObjectURL(typed);
  mem.set(k, o);
  notifySubscribers(k, o);
  return o;
}

/** Достать картинку в память заранее (свой аватар и обложка — при старте),
 *  чтобы экран, где она нужна, показал её сразу, без скелетона. */
export function preloadImage(url?: string | null) {
  const k = url ? keyOf(url) : null;
  if (url && k && !mem.has(k)) void load(url, k);
}

/** Уже в памяти — адрес из кэша, иначе null (без загрузки). */
export function cachedImage(url?: string | null): string | null {
  const k = url ? keyOf(url) : null;
  return k ? mem.get(k) ?? null : null;
}

/** Запомнить картинку, которую только что показали по сетевому адресу
 *  (панель эмодзи грузит их лениво, по прокрутке): следующий показ — из кэша. */
export function rememberImage(url?: string | null) {
  const k = url ? keyOf(url) : null;
  if (url && k && !mem.has(k)) void load(url, k);
}

/** Подписка на появление картинки в памяти (после фоновой загрузки или warmImages). */
export function subscribeCachedImage(url: string, fn: (src: string) => void): () => void {
  const k = keyOf(url);
  if (!k) return () => {};
  const existing = mem.get(k);
  if (existing) {
    fn(existing);
    return () => {};
  }
  return subscribeKey(k, fn);
}

/** Поднять из IndexedDB в память всё под префиксом пути одним запросом.
 *  Поштучно (useCachedImage) каждая картинка после запуска приходит своим
 *  чтением, и эмодзи в ленте и панели на миг показывались подложкой —
 *  «каждый раз заново прогружаются». */
export async function warmImages(prefix: string): Promise<number> {
  const d = await db(); if (!d) return 0;
  return new Promise((res) => {
    try {
      const st = d.transaction(STORE).objectStore(STORE);
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const keys = st.getAllKeys(range), vals = st.getAll(range);
      vals.onsuccess = () => {
        let n = 0;
        (keys.result || []).forEach((k, i) => {
          if (typeof k !== "string" || mem.has(k)) return;
          const b = toBlob(vals.result[i], guessMimeFromKey(k));
          if (b) {
            const o = URL.createObjectURL(b);
            mem.set(k, o);
            notifySubscribers(k, o);
            n++;
          }
        });
        res(n);
      };
      vals.onerror = () => res(0);
    } catch { res(0); }
  });
}

/** Адрес картинки/видеостикера из кэша: из памяти — сразу, иначе — после загрузки.
 *  Пока грузится, отдаёт пустую строку (рисуем подложку), не получилось —
 *  исходный адрес (и подписывается на случай прихода файла по P2P). */
export function useCachedImage(url?: string | null): string {
  const k = url ? keyOf(url) : null;
  const [src, setSrc] = useState(() => (!url ? "" : !k ? url : mem.get(k) || ""));
  useEffect(() => {
    if (!url) { setSrc(""); return; }
    if (!k) { setSrc(url); return; }
    const m = mem.get(k);
    if (m) { setSrc(m); return; }
    let alive = true;
    setSrc("");
    const unsub = subscribeKey(k, (nextUrl) => {
      if (alive) setSrc(nextUrl);
    });
    void load(url, k).then((o) => {
      if (!alive) return;
      if (o) setSrc(o);
      else if (typeof navigator === "undefined" || navigator.onLine !== false) setSrc(url);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [url, k]);
  return src;
}
