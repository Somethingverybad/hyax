import { useEffect, useState } from "react";
import { directMediaUrl } from "@/api/client";

/**
 * Постоянный кэш видео-сообщений (треугольников и параллелограммов) в IndexedDB + памяти.
 *
 * Почему это решает зависание на середине:
 * • Среднее видео-сообщение весит 150 КБ – 2 МБ, но при потоковом воспроизведении
 *   через HTTP 206 Range с S3 (storage.yandexcloud.net) мобильная сеть или WebKit
 *   периодически подвешивает открытый Range-сокет после первых ~256–512 КБ — ролик
 *   замирает ровно на середине.
 * • Скачанный целиком и проверенный по Content-Length Blob проигрывается из локального
 *   blob:-URL без единого сетевого запроса во время воспроизведения — зависнуть на
 *   половине он физически не может, а повторно открывается мгновенно и офлайн.
 */

const DB_NAME = "hyax-vnotes";
const STORE = "blobs";
const MAX_NOTE_BYTES = 12 * 1024 * 1024; // 12 МБ — максимум на одно видео-сообщение
const MAX_DB_ENTRIES = 80;
const MAX_MEM_URLS = 32;

interface StoredNote {
  key: string;
  blob: Blob;
  size: number;
  at: number;
}

const memUrls = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();
const listeners = new Map<string, Set<(blobUrl: string) => void>>();
const pinnedUrls = new Set<string>();

/** Защищает blob:-URL, который сейчас играет в плеере, от вытеснения из памяти. */
export function pinVideoNoteUrl(url: string | null | undefined, pinned: boolean) {
  if (!url || !url.startsWith("blob:")) return;
  if (pinned) pinnedUrls.add(url);
  else pinnedUrls.delete(url);
}

/** Стабильный ключ кэша: не зависит от временной подписи X-Amz-Signature у S3. */
export function noteCacheKey(rawOrUrl: string | null | undefined): string {
  if (!rawOrUrl) return "";
  if (rawOrUrl.startsWith("blob:") || rawOrUrl.startsWith("data:")) return "";
  if (rawOrUrl.startsWith("s3://") || rawOrUrl.startsWith("/")) return rawOrUrl.split("?")[0];
  try {
    const u = new URL(rawOrUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return rawOrUrl.split("?")[0];
  }
}

/** WebKit на iOS/Safari не умеет играть WebM из blob:-URL — такие старые записи оставляем потоком. */
function isUnsupportedWebKitBlob(url: string, mime = ""): boolean {
  if (typeof navigator === "undefined") return false;
  const isPureWebKit =
    /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Electron|OPR/.test(navigator.userAgent);
  if (!isPureWebKit) return false;
  const clean = url.split("?")[0].toLowerCase();
  return mime.includes("webm") || clean.endsWith(".webm");
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(key: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => {
        const rec = req.result as StoredNote | undefined;
        resolve(rec?.blob instanceof Blob && rec.blob.size > 1024 ? rec.blob : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key: string, blob: Blob): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      store.put({ key, blob, size: blob.size, at: Date.now() } satisfies StoredNote);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  // Фоновая подрезка LRU, чтобы кэш не разрастался бесконечно.
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const allReq = store.getAll();
    allReq.onsuccess = () => {
      const items = (allReq.result as StoredNote[]) || [];
      if (items.length <= MAX_DB_ENTRIES) return;
      items.sort((a, b) => (a.at || 0) - (b.at || 0));
      const removeCount = items.length - MAX_DB_ENTRIES;
      for (let i = 0; i < removeCount; i++) {
        store.delete(items[i].key);
      }
    };
  } catch {
    /* не страшно */
  }
}

function rememberMemUrl(key: string, blob: Blob): string {
  const existing = memUrls.get(key);
  if (existing) {
    // Обновляем порядок LRU.
    memUrls.delete(key);
    memUrls.set(key, existing);
    return existing;
  }
  const objUrl = URL.createObjectURL(blob);
  memUrls.set(key, objUrl);
  if (memUrls.size > MAX_MEM_URLS) {
    for (const [oldKey, oldUrl] of memUrls.entries()) {
      if (memUrls.size <= MAX_MEM_URLS) break;
      if (pinnedUrls.has(oldUrl)) continue;
      memUrls.delete(oldKey);
      try {
        URL.revokeObjectURL(oldUrl);
      } catch {
        /* */
      }
    }
  }
  listeners.get(key)?.forEach((fn) => fn(objUrl));
  return objUrl;
}

export function getCachedVideoNoteSync(rawOrUrl: string | null | undefined): string | null {
  if (!rawOrUrl) return null;
  if (rawOrUrl.startsWith("blob:")) return rawOrUrl;
  const key = noteCacheKey(rawOrUrl);
  return key ? memUrls.get(key) || null : null;
}

async function fetchFullVideoBlob(url: string): Promise<Blob | null> {
  const candidates = [url];
  const direct = directMediaUrl(url);
  if (direct && direct !== url) candidates.push(direct);

  for (const target of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 25_000);
      try {
        const res = await fetch(target, {
          signal: ctrl.signal,
          cache: attempt === 0 ? "default" : "reload",
        });
        if (!res.ok) continue;
        const clHeader = res.headers.get("content-length");
        const expectedLen = clHeader ? parseInt(clHeader, 10) : 0;
        if (expectedLen > MAX_NOTE_BYTES) return null;
        const mime = res.headers.get("content-type") || "";
        if (isUnsupportedWebKitBlob(target, mime)) return null;
        const buf = await res.arrayBuffer();
        // Если соединение оборвалось посередине и пришёл неполный кусок — не кэшируем обрубок!
        if (buf.byteLength < 1024 || buf.byteLength > MAX_NOTE_BYTES) continue;
        if (expectedLen > 0 && buf.byteLength < expectedLen) continue;
        return new Blob([buf], { type: mime || "video/mp4" });
      } catch {
        /* следующая попытка */
      } finally {
        window.clearTimeout(timer);
      }
    }
  }
  return null;
}

/** Скачивает видео-сообщение целиком в кэш и возвращает локальный blob:-URL. */
export function warmVideoNote(
  rawKeyOrUrl: string | null | undefined,
  fetchUrl: string | null | undefined,
): Promise<string | null> {
  if (!fetchUrl) return Promise.resolve(null);
  if (fetchUrl.startsWith("blob:")) return Promise.resolve(fetchUrl);
  if (isUnsupportedWebKitBlob(fetchUrl)) return Promise.resolve(null);
  const key = noteCacheKey(rawKeyOrUrl || fetchUrl);
  if (!key) return Promise.resolve(null);

  const mem = memUrls.get(key);
  if (mem) return Promise.resolve(mem);

  const running = inflight.get(key);
  if (running) return running;

  const p = (async () => {
    try {
      const fromDb = await idbGet(key);
      if (fromDb && !isUnsupportedWebKitBlob(fetchUrl, fromDb.type)) {
        return rememberMemUrl(key, fromDb);
      }
      const downloaded = await fetchFullVideoBlob(fetchUrl);
      if (!downloaded) return null;
      void idbPut(key, downloaded);
      return rememberMemUrl(key, downloaded);
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, p);
  return p;
}

/**
 * Хук для VideoNote: сразу отдаёт blob:-URL, если ролик уже в кэше, иначе
 * отдаёт подписанный URL для мгновенного старта и фоном докачивает файл целиком в кэш.
 */
export function useCachedVideoNote(
  rawKey: string | null | undefined,
  signedUrl: string | null | undefined,
): string | null {
  const key = noteCacheKey(rawKey || signedUrl);
  const [blobUrl, setBlobUrl] = useState<string | null>(() =>
    signedUrl?.startsWith("blob:") ? signedUrl : (key ? memUrls.get(key) || null : null),
  );

  useEffect(() => {
    if (!signedUrl) {
      setBlobUrl(null);
      return;
    }
    if (signedUrl.startsWith("blob:")) {
      setBlobUrl(signedUrl);
      return;
    }
    if (!key) {
      setBlobUrl(null);
      return;
    }
    const existing = memUrls.get(key);
    if (existing) {
      setBlobUrl(existing);
      return;
    }
    setBlobUrl(null);
    let alive = true;
    const onReady = (u: string) => {
      if (alive) setBlobUrl(u);
    };
    let set = listeners.get(key);
    if (!set) {
      set = new Set();
      listeners.set(key, set);
    }
    set.add(onReady);
    void warmVideoNote(key, signedUrl).then((u) => {
      if (alive && u) setBlobUrl(u);
    });
    return () => {
      alive = false;
      listeners.get(key)?.delete(onReady);
    };
  }, [key, signedUrl]);

  return blobUrl || signedUrl || null;
}
