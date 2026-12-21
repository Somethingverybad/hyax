import { api, mediaUrl, type StickerPackInfo } from "@/api/client";
import { isTgs } from "@/components/chat/StickerView";
import { ACCOUNT_CHANGED_EVENT } from "@/lib/accounts";
import { animVideo } from "@/lib/animMedia";
import { applog } from "@/lib/applog";
import { getCachedImageBlob, hasCachedImage, putCachedImageBlob } from "@/lib/imageCache";
import { readCache } from "@/lib/session-cache";
import { invalidateCustomEmojiIndex, invalidateStickerIndex } from "@/lib/stickerIndex";
import { getCachedTgsBlob, hasCachedTgs, putCachedTgsBytes } from "@/lib/tgsPlayer";

export interface OfflinePackItem {
  id: string;
  pack: string;
  pack_name?: string;
  file_url: string;
  file_name: string;
  emoji?: string | null;
  keyword?: string;
  repaint?: boolean;
}

export interface OfflinePackRecord {
  id: string;
  kind: "sticker" | "emoji";
  name: string;
  authorId?: string | null;
  authorName?: string | null;
  open_add?: boolean;
  is_adult?: boolean;
  adult_locked?: boolean;
  stickers_count: number;
  /** Первые стикеры набора — для миниатюр полосы наборов в панели стикеров. */
  preview?: string[];
  /** Метка updated_at набора на сервере для точечной инкрементальной синхронизации. */
  serverUpdatedAt?: string;
  items: OfflinePackItem[];
  /** Список userId (или 'guest'), у которых набор сохранён в «Моих наборах» */
  savedScopes: string[];
  /** Ожидает отправки saveStickerPack на сервер при появлении интернета */
  pendingSaveScopes?: string[];
  /** Ожидает отправки unsaveStickerPack на сервер при появлении интернета */
  pendingUnsaveScopes?: string[];
  updatedAt: number;
}

export interface OpenPackPreviewDetail {
  packId: string;
  kind?: "sticker" | "emoji";
  fallbackName?: string;
}

export const OPEN_PACK_EVENT = "hyax:open-pack";
export const PACKS_UPDATED_EVENT = "hyax:packs-updated";
export const OFFLINE_PACK_PROGRESS_EVENT = "hyax:offline-pack-progress";
export const REQUEST_NEARBY_PACK_EVENT = "hyax:request-nearby-pack";

const DB_NAME = "wyx_offline_packs_v1";
const STORE_PACKS = "packs";
const SYNC_TTL_MS = 6 * 60 * 60_000; // 6 часов: наборы меняются редко, храним постоянно в кэше
const SYNC_AT_PREFIX = "hyax:packs-sync-at:";

const memPacks = new Map<string, OfflinePackRecord>();
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
const lastSyncByScope = new Map<string, number>();
let syncInflight: Promise<OfflinePackRecord[]> | null = null;
let prefetchRunning = false;
const pendingPrefetchQueue: OfflinePackRecord[] = [];
let listenerInstalled = false;

function readLastSyncAt(scope: string): number {
  const memVal = lastSyncByScope.get(scope);
  if (memVal) return memVal;
  try {
    const raw = Number(localStorage.getItem(`${SYNC_AT_PREFIX}${scope}`) || "0");
    if (Number.isFinite(raw) && raw > 0) {
      lastSyncByScope.set(scope, raw);
      return raw;
    }
  } catch {
    /* ignore */
  }
  return 0;
}

function writeLastSyncAt(scope: string, ts: number): void {
  lastSyncByScope.set(scope, ts);
  try {
    localStorage.setItem(`${SYNC_AT_PREFIX}${scope}`, String(ts));
  } catch {
    /* ignore */
  }
}

function clearLastSyncAt(scope: string): void {
  lastSyncByScope.delete(scope);
  try {
    localStorage.removeItem(`${SYNC_AT_PREFIX}${scope}`);
  } catch {
    /* ignore */
  }
}

export function currentPackScope(): string {
  const uid = readCache<{ id?: string }>("user")?.id;
  return uid ? String(uid) : "guest";
}

export function isPackSavedForCurrentUser(pack?: OfflinePackRecord | null): boolean {
  if (!pack) return false;
  const scope = currentPackScope();
  // Авторство сохраняется и после удаления набора из клавиатуры.
  return (pack.savedScopes || []).includes(scope);
}

export function openPackPreview(detail: OpenPackPreviewDetail): void {
  if (!detail?.packId || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenPackPreviewDetail>(OPEN_PACK_EVENT, { detail }));
}

function emitPacksUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PACKS_UPDATED_EVENT));
  }
}

export function emitOfflinePackProgress(detail: { packId: string; loaded?: number; total?: number }): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_PACK_PROGRESS_EVENT, { detail }));
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PACKS)) {
          db.createObjectStore(STORE_PACKS, { keyPath: "id" });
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

async function idbReadAllPacks(): Promise<OfflinePackRecord[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE_PACKS, "readonly").objectStore(STORE_PACKS).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as OfflinePackRecord[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbWritePack(record: OfflinePackRecord): Promise<void> {
  memPacks.set(record.id, record);
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PACKS, "readwrite");
      tx.objectStore(STORE_PACKS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeletePack(packId: string): Promise<void> {
  memPacks.delete(packId);
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PACKS, "readwrite");
      tx.objectStore(STORE_PACKS).delete(packId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function ensureOfflinePacksHydrated(): Promise<void> {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    const all = await idbReadAllPacks();
    for (const p of all) {
      if (p?.id && !memPacks.has(p.id)) {
        memPacks.set(p.id, p);
      }
    }
    hydrated = true;
  })();
  return hydratePromise;
}

/** Синхронный снимок уже поднятых в память сохранённых наборов (0 мс для первого кадра пикера). */
export function peekSavedOfflinePacks(kind: "sticker" | "emoji"): OfflinePackRecord[] | null {
  if (!hydrated) return null;
  const out: OfflinePackRecord[] = [];
  for (const p of memPacks.values()) {
    if (p.kind === kind && isPackSavedForCurrentUser(p)) {
      out.push(p);
    }
  }
  return out;
}

/** Получить сохранённые наборы текущего пользователя из кэша (+ фоновая синхронизация по TTL). */
export async function getSavedOfflinePacks(
  kind: "sticker" | "emoji",
  opts?: { skipBackgroundSync?: boolean },
): Promise<OfflinePackRecord[]> {
  await ensureOfflinePacksHydrated();
  const scope = currentPackScope();
  const lastAt = readLastSyncAt(scope);
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const hasToken = typeof localStorage !== "undefined" && !!localStorage.getItem("access_token");

  const savedForUser = Array.from(memPacks.values()).filter(
    (p) => p.kind === kind && isPackSavedForCurrentUser(p),
  );
  const hasAnySavedAnyKind = Array.from(memPacks.values()).some((p) => isPackSavedForCurrentUser(p));

  if (!opts?.skipBackgroundSync && online && hasToken && (!hasAnySavedAnyKind || Date.now() - lastAt > SYNC_TTL_MS)) {
    void syncMyPacksWithServer();
  }

  return savedForUser;
}

export async function getOfflinePack(packId: string): Promise<OfflinePackRecord | null> {
  if (!packId) return null;
  await ensureOfflinePacksHydrated();
  return memPacks.get(packId) || null;
}

export async function removeDeletedPackFromOfflineCache(packId: string): Promise<void> {
  if (!packId) return;
  await ensureOfflinePacksHydrated();
  await idbDeletePack(packId);
  emitPacksUpdated();
}

export function invalidatePacksSync(): void {
  clearLastSyncAt(currentPackScope());
}

// ── Единые бинарные хелперы (картинки / .webm / .tgs) для офлайн-кэша и P2P ──

export async function hasOfflineMedia(fileUrl?: string | null): Promise<boolean> {
  if (!fileUrl) return false;
  return isTgs(fileUrl) ? hasCachedTgs(fileUrl) : hasCachedImage(fileUrl);
}

export async function getOfflineMediaBlob(fileUrl: string): Promise<Blob | null> {
  if (!fileUrl) return null;
  const fullUrl = mediaUrl(fileUrl);
  return isTgs(fileUrl) ? getCachedTgsBlob(fileUrl, fullUrl) : getCachedImageBlob(fileUrl, fullUrl);
}

export async function putOfflineMediaBytes(
  fileUrl: string,
  mimeType: string,
  bytes: Uint8Array | ArrayBuffer,
): Promise<void> {
  if (!fileUrl) return;
  if (isTgs(fileUrl)) {
    await putCachedTgsBytes(fileUrl, bytes);
    return;
  }
  const part =
    bytes instanceof Uint8Array
      ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      : bytes;
  const blob = new Blob([part], { type: mimeType || "" });
  await putCachedImageBlob(fileUrl, blob);
}

/**
 * Проверить, полностью ли набор и все его файлы уже лежат в локальном кэше.
 * Возвращает список уже имеющихся item.id, чтобы по P2P не пересылать дубликаты.
 */
export async function checkOfflinePackCompleteness(
  packId: string,
  expectedCount?: number,
): Promise<{ complete: boolean; haveItemIds: string[]; record: OfflinePackRecord | null }> {
  const record = await getOfflinePack(packId);
  if (!record || !record.items.length) {
    return { complete: false, haveItemIds: [], record };
  }
  const haveItemIds: string[] = [];
  for (const item of record.items) {
    if (await hasOfflineMedia(item.file_url)) {
      haveItemIds.push(item.id);
    }
  }
  const enoughItems = !expectedCount || record.items.length >= expectedCount;
  const complete = enoughItems && haveItemIds.length === record.items.length;
  return { complete, haveItemIds, record };
}

function normalizeItems(packId: string, packName: string, rawItems: any[]): OfflinePackItem[] {
  return (rawItems || [])
    .filter((s) => s && s.id && s.file_url)
    .map((s) => ({
      id: String(s.id),
      pack: String(s.pack || packId),
      pack_name: String(s.pack_name || packName || ""),
      file_url: String(s.file_url),
      file_name: String(s.file_name || ""),
      emoji: s.emoji ?? null,
      keyword: s.keyword ? String(s.keyword) : undefined,
      repaint: Boolean(s.repaint),
    }));
}

function buildPackPreview(items: OfflinePackItem[], explicit?: unknown, fallback?: string[]): string[] {
  if (Array.isArray(explicit) && explicit.length > 0) {
    return explicit.filter((u): u is string => typeof u === "string" && u.length > 0).slice(0, 4);
  }
  if (items.length > 0) {
    return items.slice(0, 4).map((x) => x.file_url);
  }
  return fallback?.length ? fallback.slice(0, 4) : [];
}

/** Сохранить метаданные набора, полученные с сервера (например, при открытии StickerPackSheet). */
export async function cachePackFromServer(
  packInfo: StickerPackInfo,
  rawItems: any[],
): Promise<OfflinePackRecord> {
  await ensureOfflinePacksHydrated();
  const scope = currentPackScope();
  const prev = memPacks.get(packInfo.id);
  const items = rawItems.length ? normalizeItems(packInfo.id, packInfo.name, rawItems) : prev?.items || [];
  const savedSet = new Set<string>(prev?.savedScopes || []);
  const authorId = packInfo.author?.id ? String(packInfo.author.id) : prev?.authorId ?? null;
  if (packInfo.is_saved) {
    savedSet.add(scope);
  } else if (!(prev?.pendingSaveScopes || []).includes(scope)) {
    savedSet.delete(scope);
  }

  const record: OfflinePackRecord = {
    id: packInfo.id,
    kind: packInfo.kind === "emoji" ? "emoji" : "sticker",
    name: packInfo.name || prev?.name || "Набор",
    authorId,
    authorName: packInfo.author?.username || prev?.authorName || null,
    open_add: packInfo.open_add ?? prev?.open_add,
    is_adult: packInfo.is_adult ?? prev?.is_adult,
    adult_locked: packInfo.adult_locked ?? false,
    stickers_count: packInfo.stickers_count ?? items.length,
    preview: buildPackPreview(items, (packInfo as { preview?: string[] }).preview, prev?.preview),
    serverUpdatedAt: packInfo.updated_at ? String(packInfo.updated_at) : prev?.serverUpdatedAt,
    items,
    savedScopes: Array.from(savedSet),
    pendingSaveScopes: prev?.pendingSaveScopes,
    pendingUnsaveScopes: prev?.pendingUnsaveScopes,
    updatedAt: Date.now(),
  };
  await idbWritePack(record);
  return record;
}

/** Сохранить манифест набора, полученный по P2P в «Чатах рядом» (без автодобавления в пикер до нажатия кнопки). */
export async function upsertOfflinePackFromP2P(meta: {
  packId: string;
  packKind: "sticker" | "emoji";
  name: string;
  authorName?: string;
  items: OfflinePackItem[];
}): Promise<OfflinePackRecord> {
  await ensureOfflinePacksHydrated();
  const prev = memPacks.get(meta.packId);
  const items = meta.items.length
    ? normalizeItems(meta.packId, meta.name, meta.items)
    : prev?.items || [];

  const record: OfflinePackRecord = {
    id: meta.packId,
    kind: meta.packKind,
    name: meta.name || prev?.name || "Набор",
    authorId: prev?.authorId ?? null,
    authorName: meta.authorName || prev?.authorName || null,
    open_add: prev?.open_add,
    is_adult: prev?.is_adult,
    adult_locked: false,
    stickers_count: items.length || prev?.stickers_count || 0,
    preview: buildPackPreview(items, undefined, prev?.preview),
    serverUpdatedAt: prev?.serverUpdatedAt,
    items,
    savedScopes: prev?.savedScopes || [],
    pendingSaveScopes: prev?.pendingSaveScopes,
    pendingUnsaveScopes: prev?.pendingUnsaveScopes,
    updatedAt: Date.now(),
  };
  await idbWritePack(record);
  emitOfflinePackProgress({ packId: record.id, total: record.items.length });
  return record;
}

/** Добавить набор в «Мои наборы» (работает мгновенно и онлайн, и офлайн в «Чатах рядом»). */
export async function savePackForCurrentUser(
  packId: string,
  fallback?: { kind?: "sticker" | "emoji"; name?: string; items?: OfflinePackItem[] },
): Promise<OfflinePackRecord | null> {
  if (!packId) return null;
  await ensureOfflinePacksHydrated();
  const scope = currentPackScope();
  const prev = memPacks.get(packId);
  const savedSet = new Set<string>(prev?.savedScopes || []);
  savedSet.add(scope);

  const pendingUnsave = (prev?.pendingUnsaveScopes || []).filter((s) => s !== scope);
  const pendingSave = new Set<string>(prev?.pendingSaveScopes || []);

  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const hasToken = typeof localStorage !== "undefined" && !!localStorage.getItem("access_token");

  let syncedOnServer = false;
  if (online && hasToken && scope !== "guest") {
    try {
      await api.saveStickerPack(packId);
      syncedOnServer = true;
      pendingSave.delete(scope);
    } catch {
      pendingSave.add(scope);
    }
  } else if (scope !== "guest") {
    pendingSave.add(scope);
  }

  const items = prev?.items?.length
    ? prev.items
    : fallback?.items
      ? normalizeItems(packId, fallback.name || "Набор", fallback.items)
      : [];

  const next: OfflinePackRecord = {
    id: packId,
    kind: prev?.kind || fallback?.kind || "sticker",
    name: prev?.name || fallback?.name || "Набор",
    authorId: prev?.authorId ?? null,
    authorName: prev?.authorName ?? null,
    open_add: prev?.open_add,
    is_adult: prev?.is_adult,
    adult_locked: false,
    stickers_count: items.length || prev?.stickers_count || 0,
    preview: buildPackPreview(items, undefined, prev?.preview),
    serverUpdatedAt: prev?.serverUpdatedAt,
    items,
    savedScopes: Array.from(savedSet),
    pendingSaveScopes: Array.from(pendingSave),
    pendingUnsaveScopes: pendingUnsave,
    updatedAt: Date.now(),
  };

  await idbWritePack(next);
  invalidateStickerIndex();
  invalidateCustomEmojiIndex();
  emitPacksUpdated();

  if (syncedOnServer && (!next.items.length || next.items.length < next.stickers_count)) {
    void api
      .getStickers(packId)
      .then(async (list) => {
        if (!list?.length) return;
        const cur = memPacks.get(packId);
        if (!cur) return;
        const norm = normalizeItems(packId, cur.name, list);
        const enriched: OfflinePackRecord = {
          ...cur,
          items: norm,
          preview: buildPackPreview(norm, undefined, cur.preview),
          stickers_count: list.length,
          updatedAt: Date.now(),
        };
        await idbWritePack(enriched);
        emitPacksUpdated();
        void prefetchPackListBinaries([enriched]);
      })
      .catch(() => {});
  } else if (online && next.items.length) {
    void prefetchPackListBinaries([next]);
  }

  return next;
}

/** Убрать набор из «Моих наборов» (онлайн и офлайн). */
export async function unsavePackForCurrentUser(packId: string): Promise<void> {
  if (!packId) return;
  await ensureOfflinePacksHydrated();
  const scope = currentPackScope();
  const prev = memPacks.get(packId);

  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const hasToken = typeof localStorage !== "undefined" && !!localStorage.getItem("access_token");

  let syncedOnServer = false;
  if (online && hasToken && scope !== "guest") {
    try {
      await api.unsaveStickerPack(packId);
      syncedOnServer = true;
    } catch {
      // Сохраним отложенное удаление ниже
    }
  }

  if (prev) {
    const savedScopes = (prev.savedScopes || []).filter((s) => s !== scope);
    const pendingSaveScopes = (prev.pendingSaveScopes || []).filter((s) => s !== scope);
    const pendingUnsaveSet = new Set<string>(prev.pendingUnsaveScopes || []);
    if (!syncedOnServer && scope !== "guest") pendingUnsaveSet.add(scope);
    else pendingUnsaveSet.delete(scope);

    await idbWritePack({
      ...prev,
      savedScopes,
      pendingSaveScopes,
      pendingUnsaveScopes: Array.from(pendingUnsaveSet),
      updatedAt: Date.now(),
    });
  }

  invalidateStickerIndex();
  invalidateCustomEmojiIndex();
  emitPacksUpdated();
}

function hasPendingOpsForScope(scope: string): boolean {
  if (!scope || scope === "guest") return false;
  for (const pack of memPacks.values()) {
    if ((pack.pendingSaveScopes || []).includes(scope) || (pack.pendingUnsaveScopes || []).includes(scope)) {
      return true;
    }
  }
  return false;
}

async function flushPendingServerOps(scope: string): Promise<void> {
  if (!scope || scope === "guest") return;
  for (const pack of Array.from(memPacks.values())) {
    const wantsSave = (pack.pendingSaveScopes || []).includes(scope);
    const wantsUnsave = (pack.pendingUnsaveScopes || []).includes(scope);
    if (!wantsSave && !wantsUnsave) continue;
    try {
      if (wantsSave) {
        await api.saveStickerPack(pack.id);
      } else if (wantsUnsave) {
        await api.unsaveStickerPack(pack.id);
      }
      const cur = memPacks.get(pack.id) || pack;
      await idbWritePack({
        ...cur,
        pendingSaveScopes: (cur.pendingSaveScopes || []).filter((s) => s !== scope),
        pendingUnsaveScopes: (cur.pendingUnsaveScopes || []).filter((s) => s !== scope),
      });
    } catch {
      // Набор может быть только локальным P2P или сервер временно недоступен — оставим в локальном кэше
    }
  }
}

/** Фоновая предзагрузка произвольных медиа-адресов стикеров/эмодзи (включая .mp4 у анимированных) в IndexedDB. */
export async function prefetchMediaUrls(rawUrls: string[]): Promise<void> {
  if (!rawUrls.length) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const urls: string[] = [];
  const seen = new Set<string>();
  const pushCandidate = async (u?: string | null) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    if (!(await hasOfflineMedia(u))) {
      urls.push(u);
    }
  };
  for (const u of rawUrls) {
    await pushCandidate(u);
    const mp4 = animVideo(u);
    if (mp4) {
      await pushCandidate(mp4);
    }
  }
  if (!urls.length) return;
  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) break;
      const url = urls[cursor++];
      await getOfflineMediaBlob(url);
      await new Promise((r) => setTimeout(r, 8));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** Фоновая предзагрузка файлов сохранённых наборов в IndexedDB, чтобы в офлайне и на десктопе всё было готово заранее. */
async function prefetchPackListBinaries(packs: OfflinePackRecord[]): Promise<void> {
  if (!packs.length) return;
  pendingPrefetchQueue.push(...packs);
  if (prefetchRunning) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    pendingPrefetchQueue.length = 0;
    return;
  }
  prefetchRunning = true;
  try {
    while (pendingPrefetchQueue.length > 0) {
      const batch = pendingPrefetchQueue.splice(0, pendingPrefetchQueue.length);
      const rawUrls: string[] = [];
      for (const p of batch) {
        if (p.preview?.length) rawUrls.push(...p.preview);
        for (const it of p.items) {
          if (it.file_url) rawUrls.push(it.file_url);
        }
      }
      await prefetchMediaUrls(rawUrls);
    }
  } finally {
    prefetchRunning = false;
  }
}

/**
 * Синхронизация сохранённых стикерпаков и наборов эмодзи с сервером.
 * Перекачивает элементы только новых или реально изменившихся наборов (по stickers_count / updated_at / onlyPackId).
 */
export async function syncMyPacksWithServer(opts?: {
  force?: boolean;
  onlyPackId?: string;
}): Promise<OfflinePackRecord[]> {
  await ensureOfflinePacksHydrated();
  const scope = currentPackScope();
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const hasToken = typeof localStorage !== "undefined" && !!localStorage.getItem("access_token");

  if (!online || !hasToken || scope === "guest") {
    return Array.from(memPacks.values()).filter((p) => isPackSavedForCurrentUser(p));
  }

  const lastAt = readLastSyncAt(scope);
  const hasAnySaved = Array.from(memPacks.values()).some((p) => isPackSavedForCurrentUser(p));
  if (!opts?.force && !opts?.onlyPackId && hasAnySaved && Date.now() - lastAt < SYNC_TTL_MS) {
    return Array.from(memPacks.values()).filter((p) => isPackSavedForCurrentUser(p));
  }

  if (syncInflight && !opts?.onlyPackId) return syncInflight;

  const job = (async () => {
    try {
      await flushPendingServerOps(scope);
      const rows = await api.getMyStickerPacks();
      if (!Array.isArray(rows) || rows.some(r => !(r?.pack || r)?.id)) throw new Error("Invalid pack list");
      const packMetas = rows.map((r: any) => r?.pack || r).filter((p: any) => p?.id);
      const serverIds = new Set<string>(packMetas.map((p: any) => String(p.id)));

      const updatedRecords: OfflinePackRecord[] = [];
      for (const p of packMetas) {
        const packId = String(p.id);
        const prev = memPacks.get(packId);
        const expectedCount = Number(p.stickers_count) || 0;
        const serverUpdatedAt = p.updated_at ? String(p.updated_at) : undefined;
        const serverTimestampChanged = Boolean(
          prev?.serverUpdatedAt && serverUpdatedAt && prev.serverUpdatedAt !== serverUpdatedAt,
        );
        const targetedRefresh = opts?.onlyPackId ? opts.onlyPackId === packId : false;
        const countMismatch = !prev || (p.stickers_count != null && prev.items.length !== expectedCount);

        // Запрашиваем список стикеров только для нового или реально изменившегося пака — без 15 запросов подряд!
        let items = prev?.items || [];
        if (targetedRefresh || countMismatch || serverTimestampChanged) {
          const fetched = await api.getStickers(packId).catch(() => null);
          if (Array.isArray(fetched)) {
            items = normalizeItems(packId, String(p.name || ""), fetched);
          }
        }
        const authorObj = p.author && typeof p.author === "object" ? p.author : null;
        const authorId = authorObj?.id ? String(authorObj.id) : typeof p.author === "string" ? p.author : prev?.authorId ?? null;
        const authorName = authorObj?.username ? String(authorObj.username) : prev?.authorName ?? null;
        const savedSet = new Set<string>(prev?.savedScopes || []);
        savedSet.add(scope);

        const record: OfflinePackRecord = {
          id: packId,
          kind: p.kind === "emoji" ? "emoji" : "sticker",
          name: String(p.name || prev?.name || "Набор"),
          authorId,
          authorName,
          open_add: Boolean(p.open_add),
          is_adult: Boolean(p.is_adult),
          adult_locked: Boolean(p.adult_locked),
          stickers_count: items.length || expectedCount,
          preview: buildPackPreview(items, p.preview, prev?.preview),
          serverUpdatedAt: serverUpdatedAt || prev?.serverUpdatedAt,
          items,
          savedScopes: Array.from(savedSet),
          pendingSaveScopes: prev?.pendingSaveScopes,
          pendingUnsaveScopes: prev?.pendingUnsaveScopes,
          updatedAt: Date.now(),
        };
        await idbWritePack(record);
        updatedRecords.push(record);
      }

      // Убираем отметку savedScopes у наборов, которые были удалены на другом устройстве
      // (но не трогаем наборы, добавленные офлайн с pendingSaveScopes!)
      for (const existing of Array.from(memPacks.values())) {
        if (
          existing.savedScopes.includes(scope) &&
          !serverIds.has(existing.id) &&
          !(existing.pendingSaveScopes || []).includes(scope)
        ) {
          await idbWritePack({
            ...existing,
            savedScopes: existing.savedScopes.filter((s) => s !== scope),
            updatedAt: Date.now(),
          });
        }
      }

      writeLastSyncAt(scope, Date.now());
      emitPacksUpdated();
      void prefetchPackListBinaries(updatedRecords);
    } catch {
      // При сетевой ошибке отдаём локальный IndexedDB-кэш
    } finally {
      if (syncInflight === job) syncInflight = null;
    }
    return Array.from(memPacks.values()).filter((p) => isPackSavedForCurrentUser(p));
  })();

  syncInflight = job;
  return job;
}

/** Запустить гидратацию кэша наборов и отложенную фоновую синхронизацию при старте приложения. */
export function initOfflinePacksSync(): void {
  void ensureOfflinePacksHydrated().then(() => {
    const saved = Array.from(memPacks.values()).filter((p) => isPackSavedForCurrentUser(p));
    if (saved.length > 0 && typeof window !== "undefined") {
      window.setTimeout(() => {
        void prefetchPackListBinaries(saved);
      }, 1800);
    }
  });
  if (typeof window === "undefined") return;
  if (!listenerInstalled) {
    listenerInstalled = true;
    window.addEventListener("online", () => {
      const scope = currentPackScope();
      void syncMyPacksWithServer({ force: hasPendingOpsForScope(scope) });
    });
    window.addEventListener(ACCOUNT_CHANGED_EVENT, () => {
      void syncMyPacksWithServer();
    });
  }
  window.setTimeout(() => {
    void syncMyPacksWithServer();
  }, 2400);
}
