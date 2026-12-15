// Кэш ленты сообщений по чатам (IndexedDB): открытый чат рисуется сразу из
// кэша, а сеть докачивает только то, что изменилось после последней
// синхронизации (GET /messages/sync/?since=…) — новые, отредактированные и
// удалённые. Хранится хвост ленты (последние KEEP сообщений) — старое
// подгружается страницами при прокрутке вверх.
//
// localStorage для этого не годится: 5 МБ на всё приложение, а лента одного
// чата с вложениями легко весит сотни килобайт. Без IndexedDB (старый WebView,
// приватный режим) работаем как раньше — просто без кэша.

import { activeAccountId } from "@/lib/accounts";

const DB_PREFIX = "hyax-cache";
const STORE = "messages";
const POSTS_STORE = "posts";   // ленты каналов — тот же приём, отдельное хранилище
const HISTORY_STORE = "history"; // расширенная текстовая/метаданная история для мгновенного поиска и прыжков
// Сколько держим локально. Больше хвост — реже приходится ходить в сеть за
// старым: переход к закреплённому сообщению, прокрутка вверх и открытие чата
// без сети обходятся кэшем. Считаем по количеству, а не по возрасту: в
// мессенджере ценна именно последняя переписка, сколько бы ей ни было дней.
// Сообщение в кэше без вложений весит около 300 байт, 600 × 40 чатов ≈ 7 МБ —
// IndexedDB это держит спокойно.
const KEEP = 600;       // сообщений в быстром стартовом кэше
const MAX_CHATS = 40;   // чатов в быстром кэше на аккаунт; старые по времени записи вытесняются
export const MAX_HISTORY_MESSAGES = 12000;
const MAX_HISTORY_CHATS = 15;

export interface CachedChat {
  chatId: string;
  messages: any[];
  /** Серверное время последней синхронизации — следующий since. */
  syncedAt: string;
  /** Есть ли на сервере сообщения старее первого в кэше. */
  hasMore: boolean;
  savedAt: number;
}

export interface CachedHistory {
  chatId: string;
  messages: any[];
  oldestAt: string | null;
  complete: boolean;
  completeVerified?: boolean;
  syncedAt: string;
  savedAt: number;
}

const isHistoryComplete = (h: CachedHistory) => Boolean(h.complete && h.completeVerified);

const dbPromises = new Map<string, Promise<IDBDatabase | null>>();

function dbNameFor(accountId?: string | null): string {
  const uid = accountId === undefined ? activeAccountId() : accountId;
  return uid ? `${DB_PREFIX}-${uid}` : DB_PREFIX;
}

function open(accountId?: string | null): Promise<IDBDatabase | null> {
  const name = dbNameFor(accountId);
  const existing = dbPromises.get(name);
  if (existing) return existing;
  const p = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === "undefined") { resolve(null); return; }
      const req = indexedDB.open(name, 3);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "chatId" }).createIndex("savedAt", "savedAt");
        }
        // Версия 2: лента каналов. Ключ тот же — id чата-канала.
        if (!db.objectStoreNames.contains(POSTS_STORE)) {
          db.createObjectStore(POSTS_STORE, { keyPath: "chatId" }).createIndex("savedAt", "savedAt");
        }
        // Версия 3: полная локальная история чата (текст + метаданные для поиска и скролла).
        if (!db.objectStoreNames.contains(HISTORY_STORE)) {
          db.createObjectStore(HISTORY_STORE, { keyPath: "chatId" }).createIndex("savedAt", "savedAt");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  dbPromises.set(name, p);
  return p;
}

const tx = (db: IDBDatabase, mode: IDBTransactionMode, store: string = STORE) => db.transaction(store, mode).objectStore(store);
const done = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function readMessages(chatId: string): Promise<CachedChat | null> {
  const db = await open();
  if (!db) return null;
  try { return ((await done(tx(db, "readonly").get(chatId))) as CachedChat) || null; } catch { return null; }
}

/** Клиентские поля (pending, ключ рендера, размеры) в кэш не пишем. */
const strip = (m: any) => {
  const { pending, _key, _dims, ...rest } = m;
  return rest;
};

export async function writeMessages(chatId: string, messages: any[], syncedAt: string, hasMore: boolean): Promise<void> {
  // Секретный чат на диск не пишем: в ленте лежит расшифрованный текст, а
  // кеш читается без ключа. Такая переписка всегда приходит с сервера и
  // расшифровывается заново (lib/secret.ts).
  if (messages.some((m) => m?.cipher)) return;
  const db = await open();
  if (!db) return;
  try {
    const confirmed = messages.filter((m) => !m.pending);
    const tail = confirmed.slice(-KEEP).map(strip);
    const rec: CachedChat = {
      chatId, messages: tail, syncedAt,
      // Обрезали хвост — значит, старое есть, даже если сервер сказал «всё».
      hasMore: hasMore || confirmed.length >= KEEP,
      savedAt: Date.now(),
    };
    await done(tx(db, "readwrite").put(rec));
    // Вытесняем самые давние чаты, чтобы кэш не рос бесконечно.
    const store = tx(db, "readonly");
    const count = await done(store.count());
    if (count > MAX_CHATS) {
      const keys = (await done(store.index("savedAt").getAllKeys())) as IDBValidKey[];
      const rw = tx(db, "readwrite");
      keys.slice(0, count - MAX_CHATS).forEach((k) => rw.delete(k));
    }
  } catch {
    /* кэш — не источник истины, ошибки не критичны */
  }
}

export async function clearMessageCache(accountId?: string | null): Promise<void> {
  const name = dbNameFor(accountId);
  const db = await open(accountId);
  if (db) {
    for (const s of [STORE, POSTS_STORE, HISTORY_STORE]) {
      try { await done(tx(db, "readwrite", s).clear()); } catch { /* ignore */ }
    }
    if (accountId) {
      try { db.close(); } catch { /* ignore */ }
      dbPromises.delete(name);
      try { indexedDB.deleteDatabase(name); } catch { /* ignore */ }
    }
  }
}

// ── Полная история чата (текст + метаданные) ─────────────────────────────────

export function mergeHistoryMessages(existing: any[], incoming: any[], maxMessages = MAX_HISTORY_MESSAGES): { messages: any[]; trimmed: boolean } {
  const byId = new Map<string, any>();
  for (const m of existing) {
    if (m && m.id && !m.pending && !m.cipher) byId.set(m.id, m);
  }
  for (const m of incoming) {
    if (!m || !m.id || m.pending || m.cipher) continue;
    const prev = byId.get(m.id);
    byId.set(m.id, prev ? strip({ ...prev, ...m }) : strip(m));
  }
  const sorted = Array.from(byId.values()).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const trimmed = sorted.length > maxMessages;
  return {
    messages: trimmed ? sorted.slice(-maxMessages) : sorted,
    trimmed,
  };
}

export function sliceHistoryWindow(history: CachedHistory, targetId: string, radius = 35): { messages: any[]; hasMore: boolean; hasNewer: boolean; syncedAt: string } | null {
  const list = history.messages || [];
  const idx = list.findIndex((m) => m?.id === targetId);
  if (idx < 0) return null;
  const start = Math.max(0, idx - radius);
  const end = Math.min(list.length, idx + radius + 1);
  return {
    messages: list.slice(start, end),
    hasMore: start > 0 || !isHistoryComplete(history),
    hasNewer: end < list.length,
    syncedAt: history.syncedAt || "",
  };
}

export function sliceHistoryOlder(history: CachedHistory, beforeIso: string, limit = 50): { messages: any[]; hasMore: boolean } | null {
  const beforeTs = Date.parse(beforeIso);
  if (!Number.isFinite(beforeTs)) return null;
  const list = history.messages || [];
  const older = list.filter((m) => Date.parse(m?.created_at || "") < beforeTs);
  const done = isHistoryComplete(history);
  if (!older.length && !done) return null;
  const slice = older.slice(-limit);
  return {
    messages: slice,
    hasMore: older.length > slice.length || !done,
  };
}

export function sliceHistoryNewer(history: CachedHistory, afterIso: string, limit = 50): { messages: any[]; hasNewer: boolean } | null {
  const afterTs = Date.parse(afterIso);
  if (!Number.isFinite(afterTs)) return null;
  const list = history.messages || [];
  const newer = list.filter((m) => Date.parse(m?.created_at || "") > afterTs);
  if (!newer.length) return null;
  const slice = newer.slice(0, limit);
  return {
    messages: slice,
    hasNewer: newer.length > slice.length,
  };
}

export function searchMessagesLocal(messages: any[], query: string, limit = 40): any[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2 || !messages?.length) return [];
  const out: any[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.cipher) continue;
    const c = typeof m.content === "string" ? m.content : "";
    const tr = typeof m.voice_transcript === "string" ? m.voice_transcript : "";
    if (c.toLowerCase().includes(needle) || tr.toLowerCase().includes(needle)) {
      out.push(m);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export async function readHistory(chatId: string): Promise<CachedHistory | null> {
  if (!chatId) return null;
  const db = await open();
  if (!db) return null;
  try { return ((await done(tx(db, "readonly", HISTORY_STORE).get(chatId))) as CachedHistory) || null; } catch { return null; }
}

export async function mergeHistory(
  chatId: string,
  incoming: any[],
  opts?: { complete?: boolean; syncedAt?: string; hasMore?: boolean },
): Promise<CachedHistory | null> {
  if (!chatId || incoming.some((m) => m?.cipher)) return null;
  const db = await open();
  if (!db) return null;
  try {
    const prev = ((await done(tx(db, "readonly", HISTORY_STORE).get(chatId))) as CachedHistory) || null;
    const { messages, trimmed } = mergeHistoryMessages(prev?.messages || [], incoming);
    const oldestAt = messages[0]?.created_at ?? prev?.oldestAt ?? null;
    const prevVerified = Boolean(prev?.complete && prev?.completeVerified);
    const complete = trimmed
      ? false
      : opts?.complete !== undefined
        ? opts.complete
        : prevVerified;
    const completeVerified = trimmed
      ? false
      : opts?.complete !== undefined
        ? opts.complete
        : prevVerified;
    const rec: CachedHistory = {
      chatId,
      messages,
      oldestAt,
      complete,
      completeVerified,
      syncedAt: opts?.syncedAt || prev?.syncedAt || "",
      savedAt: Date.now(),
    };
    await done(tx(db, "readwrite", HISTORY_STORE).put(rec));
    const store = tx(db, "readonly", HISTORY_STORE);
    const count = await done(store.count());
    if (count > MAX_HISTORY_CHATS) {
      const keys = (await done(store.index("savedAt").getAllKeys())) as IDBValidKey[];
      const rw = tx(db, "readwrite", HISTORY_STORE);
      keys.slice(0, count - MAX_HISTORY_CHATS).forEach((k) => rw.delete(k));
    }
    return rec;
  } catch {
    return null;
  }
}

export async function deleteFromHistory(chatId: string, goneIds: Set<string>): Promise<void> {
  if (!chatId || !goneIds.size) return;
  const db = await open();
  if (!db) return;
  try {
    const prev = ((await done(tx(db, "readonly", HISTORY_STORE).get(chatId))) as CachedHistory) || null;
    if (!prev) return;
    const filtered = prev.messages.filter((m) => m && !goneIds.has(m.id));
    if (filtered.length === prev.messages.length) return;
    const rec: CachedHistory = {
      ...prev,
      messages: filtered,
      oldestAt: filtered[0]?.created_at ?? null,
      savedAt: Date.now(),
    };
    await done(tx(db, "readwrite", HISTORY_STORE).put(rec));
  } catch {
    /* ignore */
  }
}

export async function getHistoryWindow(chatId: string, targetId: string, radius = 35) {
  const h = await readHistory(chatId);
  return h ? sliceHistoryWindow(h, targetId, radius) : null;
}

export async function getHistoryOlder(chatId: string, beforeIso: string, limit = 50) {
  const h = await readHistory(chatId);
  return h ? sliceHistoryOlder(h, beforeIso, limit) : null;
}

export async function getHistoryNewer(chatId: string, afterIso: string, limit = 50) {
  const h = await readHistory(chatId);
  return h ? sliceHistoryNewer(h, afterIso, limit) : null;
}

export async function searchHistoryLocal(chatId: string, query: string, limit = 40): Promise<any[]> {
  const h = await readHistory(chatId);
  return h ? searchMessagesLocal(h.messages, query, limit) : [];
}

// ── Лента канала ─────────────────────────────────────────────────────────────
// Один в один с чатами: при входе рисуем из кэша, сеть догоняет приращением
// (GET /channels/<id>/posts/?since=…). Клиентские поля постов (_pending и
// прогресс публикации) в кэш не попадают.

export async function readPosts(channelId: string): Promise<CachedChat | null> {
  const db = await open();
  if (!db) return null;
  try { return ((await done(tx(db, "readonly", POSTS_STORE).get(channelId))) as CachedChat) || null; } catch { return null; }
}

const stripPost = (p: any) => {
  const { _pending, _progress, _failed, _retry, _key, ...rest } = p;
  return rest;
};

export async function writePosts(channelId: string, posts: any[], syncedAt: string, hasMore: boolean): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    const confirmed = posts.filter((p) => !p._pending);
    const tail = confirmed.slice(-KEEP).map(stripPost);
    const rec: CachedChat = {
      chatId: channelId, messages: tail, syncedAt,
      hasMore: hasMore || confirmed.length > KEEP,
      savedAt: Date.now(),
    };
    await done(tx(db, "readwrite", POSTS_STORE).put(rec));
    const store = tx(db, "readonly", POSTS_STORE);
    const count = await done(store.count());
    if (count > MAX_CHATS) {
      const keys = (await done(store.index("savedAt").getAllKeys())) as IDBValidKey[];
      const rw = tx(db, "readwrite", POSTS_STORE);
      keys.slice(0, count - MAX_CHATS).forEach((k) => rw.delete(k));
    }
  } catch {
    /* кэш — не источник истины */
  }
}
