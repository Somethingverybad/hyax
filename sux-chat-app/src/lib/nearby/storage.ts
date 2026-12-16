import type { NearbyMessage } from './types';

const MESSAGES_KEY = 'wyx_nearby_messages_v1';
const NICKNAME_KEY = 'wyx_nearby_nickname_v1';
const MAX_STORED_MESSAGES = 500;

const DB_NAME = 'wyx_nearby_files';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';

let dbPromise: Promise<IDBDatabase> | null = null;

function openBlobDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
  return dbPromise;
}

export async function saveNearbyBlob(key: string, blob: Blob): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
    });
  } catch {
    // Ignore storage quota/availability issues
  }
}

export async function loadNearbyBlob(key: string): Promise<Blob | null> {
  try {
    const db = await openBlobDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as Blob | undefined) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function clearNearbyBlobs(): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export function loadNearbyMessages(): NearbyMessage[] {
  try {
    const raw = localStorage.getItem(MESSAGES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveNearbyMessages(messages: NearbyMessage[]): void {
  try {
    const trimmed = messages.slice(-MAX_STORED_MESSAGES).map((m) => {
      const stripMedia =
        typeof m.mediaData === 'string' &&
        (m.mediaData.length > 65536 || m.mediaData.startsWith('blob:'));
      if (!stripMedia) return m;
      const { mediaData: _dropped, ...rest } = m;
      return rest;
    });
    localStorage.setItem(MESSAGES_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota errors in offline storage
  }
}

export function clearNearbyMessages(chatId?: string): NearbyMessage[] {
  if (!chatId) {
    localStorage.removeItem(MESSAGES_KEY);
    void clearNearbyBlobs();
    return [];
  }
  const filtered = loadNearbyMessages().filter((m) => m.chatId !== chatId);
  saveNearbyMessages(filtered);
  return filtered;
}

export function loadGuestNickname(): string {
  try {
    return localStorage.getItem(NICKNAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveGuestNickname(name: string): void {
  try {
    localStorage.setItem(NICKNAME_KEY, name);
  } catch {
    // Ignore
  }
}
