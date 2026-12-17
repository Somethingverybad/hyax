import type { ActiveTransport, NearbyContact, NearbyMessage, NearbyPlatform } from './types';

const MESSAGES_KEY = 'wyx_nearby_messages_v1';
const NICKNAME_KEY = 'wyx_nearby_nickname_v1';
const CONTACTS_KEY = 'wyx_nearby_contacts_v1';
const MY_AVATAR_KEY = 'wyx_nearby_my_avatar_v1';
const READ_MAP_KEY = 'wyx_nearby_read_v1';
const HIDDEN_PEERS_KEY = 'wyx_nearby_hidden_peers_v1';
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

export async function deleteNearbyBlobs(keys: string[]): Promise<void> {
  if (!keys.length) return;
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const k of keys) {
        if (k) store.delete(k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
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
      if (!stripMedia && !m.inlineAssets) return m;
      const { mediaData, inlineAssets: _droppedAssets, ...rest } = m;
      return stripMedia ? rest : { ...rest, mediaData };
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
  const all = loadNearbyMessages();
  const removedBlobs = all
    .filter((m) => m.chatId === chatId && m.blobKey)
    .map((m) => m.blobKey!);
  if (removedBlobs.length) void deleteNearbyBlobs(removedBlobs);
  const filtered = all.filter((m) => m.chatId !== chatId);
  saveNearbyMessages(filtered);
  return filtered;
}

export function deleteNearbyContact(peerId: string): Record<string, NearbyContact> {
  const all = loadNearbyContacts();
  if (!peerId || !(peerId in all)) return all;
  const next = { ...all };
  delete next[peerId];
  saveNearbyContacts(next);
  return next;
}

export function loadHiddenNearbyPeers(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_PEERS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveHiddenNearbyPeers(ids: string[]): void {
  try {
    localStorage.setItem(HIDDEN_PEERS_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // Ignore
  }
}

export function hideNearbyPeer(peerId: string): string[] {
  if (!peerId || peerId === 'room') return loadHiddenNearbyPeers();
  const next = Array.from(new Set([...loadHiddenNearbyPeers(), peerId]));
  saveHiddenNearbyPeers(next);
  return next;
}

export function unhideNearbyPeer(peerId: string): string[] {
  const next = loadHiddenNearbyPeers().filter((id) => id !== peerId);
  saveHiddenNearbyPeers(next);
  return next;
}

export function deleteNearbyChatData(chatId: string): {
  messages: NearbyMessage[];
  contacts: Record<string, NearbyContact>;
  readMap: Record<string, number>;
  hiddenPeers: string[];
} {
  const messages = clearNearbyMessages(chatId);
  const contacts = chatId !== 'room' ? deleteNearbyContact(chatId) : loadNearbyContacts();
  const readMap = loadNearbyReadMap();
  if (chatId in readMap) {
    delete readMap[chatId];
    saveNearbyReadMap(readMap);
  }
  const hiddenPeers = chatId !== 'room' ? hideNearbyPeer(chatId) : loadHiddenNearbyPeers();
  return { messages, contacts, readMap, hiddenPeers };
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

export function loadNearbyContacts(): Record<string, NearbyContact> {
  try {
    const raw = localStorage.getItem(CONTACTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, NearbyContact>) : {};
  } catch {
    return {};
  }
}

export function saveNearbyContacts(contacts: Record<string, NearbyContact>): void {
  try {
    localStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts));
  } catch {
    // Ignore
  }
}

export function upsertNearbyContact(input: {
  id: string;
  name?: string;
  avatar?: string;
  platform?: NearbyPlatform;
  lastTransport?: ActiveTransport;
  lastSeen?: number;
}): Record<string, NearbyContact> {
  const all = loadNearbyContacts();
  if (!input.id || input.id === 'room') return all;
  const prev = all[input.id];
  const next: NearbyContact = {
    id: input.id,
    name: (input.name && input.name.trim()) || prev?.name || 'Собеседник',
    avatar: input.avatar || prev?.avatar,
    platform: input.platform || prev?.platform,
    lastTransport: input.lastTransport || prev?.lastTransport,
    lastSeen: input.lastSeen ?? prev?.lastSeen ?? Date.now(),
  };
  const updated = { ...all, [input.id]: next };
  saveNearbyContacts(updated);
  return updated;
}

export function loadNearbyReadMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(READ_MAP_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveNearbyReadMap(map: Record<string, number>): void {
  try {
    localStorage.setItem(READ_MAP_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function loadLocalAvatarDataUrl(userKey?: string): string | undefined {
  try {
    const raw = localStorage.getItem(MY_AVATAR_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { key?: string; dataUrl?: string };
    if (userKey && parsed.key && parsed.key !== userKey) return undefined;
    return typeof parsed.dataUrl === 'string' && parsed.dataUrl.startsWith('data:image/')
      ? parsed.dataUrl
      : undefined;
  } catch {
    return undefined;
  }
}

export function saveLocalAvatarDataUrl(dataUrl: string, userKey?: string): void {
  try {
    localStorage.setItem(MY_AVATAR_KEY, JSON.stringify({ key: userKey || '', dataUrl }));
  } catch {
    // Ignore
  }
}

/**
 * Сжимает аватар пользователя в компактный JPEG dataURL (88×88, ~2.5–5 КБ),
 * чтобы он мгновенно передавался по локальной сети/P2P/BLE и хранился офлайн.
 */
export async function captureAvatarToDataUrl(srcUrl: string): Promise<string | undefined> {
  if (!srcUrl || typeof document === 'undefined') return undefined;
  if (srcUrl.startsWith('data:image/') && srcUrl.length <= 12000) return srcUrl;
  try {
    let objectUrl: string | null = null;
    let loadSrc = srcUrl;
    try {
      const resp = await fetch(srcUrl, { mode: 'cors', credentials: 'omit', cache: 'force-cache' });
      if (resp.ok) {
        const blob = await resp.blob();
        objectUrl = URL.createObjectURL(blob);
        loadSrc = objectUrl;
      }
    } catch {
      // Fallback to direct Image loading
    }
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('avatar load failed'));
      el.src = loadSrc;
    });
    const size = 88;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (!ctx) return undefined;
    const minSide = Math.min(img.naturalWidth || size, img.naturalHeight || size);
    const sx = ((img.naturalWidth || size) - minSide) / 2;
    const sy = ((img.naturalHeight || size) - minSide) / 2;
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.76);
    return dataUrl.startsWith('data:image/') ? dataUrl : undefined;
  } catch {
    return undefined;
  }
}
