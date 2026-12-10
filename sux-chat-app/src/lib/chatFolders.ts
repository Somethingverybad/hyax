import { useSyncExternalStore } from "react";
import { ACCOUNT_CHANGED_EVENT, accountKey } from "@/lib/accounts";

export interface ChatFolder {
  id: string;
  name: string;
  chatIds: string[];
}

const subs = new Set<() => void>();
const notify = () => subs.forEach((cb) => cb());

function subscribe(cb: () => void) {
  subs.add(cb);
  const onAcct = () => cb();
  window.addEventListener(ACCOUNT_CHANGED_EVENT, onAcct);
  return () => {
    subs.delete(cb);
    window.removeEventListener(ACCOUNT_CHANGED_EVENT, onAcct);
  };
}

let archiveCacheKey = "";
let archiveCacheRaw: string | null = null;
let archiveCacheVal: Set<string> = new Set();

function readArchive(): Set<string> {
  const key = accountKey("chat_archive");
  try {
    const raw = localStorage.getItem(key);
    if (key === archiveCacheKey && raw === archiveCacheRaw) return archiveCacheVal;
    archiveCacheKey = key;
    archiveCacheRaw = raw;
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    archiveCacheVal = new Set(Array.isArray(arr) ? arr.map(String) : []);
    return archiveCacheVal;
  } catch {
    return archiveCacheVal;
  }
}

function writeArchive(next: Set<string>) {
  const key = accountKey("chat_archive");
  const raw = JSON.stringify([...next]);
  archiveCacheKey = key;
  archiveCacheRaw = raw;
  archiveCacheVal = next;
  try { localStorage.setItem(key, raw); } catch { /* ignore */ }
  notify();
}

export function useArchivedChatIds(): Set<string> {
  return useSyncExternalStore(subscribe, readArchive, () => archiveCacheVal);
}

export function toggleArchiveChat(chatId: string): boolean {
  const next = new Set(readArchive());
  const added = !next.has(chatId);
  if (added) next.add(chatId);
  else next.delete(chatId);
  writeArchive(next);
  return added;
}

let foldersCacheKey = "";
let foldersCacheRaw: string | null = null;
let foldersCacheVal: ChatFolder[] = [];

function readFolders(): ChatFolder[] {
  const key = accountKey("chat_folders");
  try {
    const raw = localStorage.getItem(key);
    if (key === foldersCacheKey && raw === foldersCacheRaw) return foldersCacheVal;
    foldersCacheKey = key;
    foldersCacheRaw = raw;
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    foldersCacheVal = Array.isArray(arr)
      ? arr.filter((f): f is ChatFolder => Boolean(f && typeof f === "object" && typeof f.id === "string" && typeof f.name === "string" && Array.isArray(f.chatIds)))
      : [];
    return foldersCacheVal;
  } catch {
    return foldersCacheVal;
  }
}

function writeFolders(next: ChatFolder[]) {
  const key = accountKey("chat_folders");
  const raw = JSON.stringify(next);
  foldersCacheKey = key;
  foldersCacheRaw = raw;
  foldersCacheVal = next;
  try { localStorage.setItem(key, raw); } catch { /* ignore */ }
  notify();
}

export function useChatFolders(): ChatFolder[] {
  return useSyncExternalStore(subscribe, readFolders, () => foldersCacheVal);
}

export function saveChatFolder(folder: ChatFolder): void {
  const list = readFolders();
  const idx = list.findIndex((f) => f.id === folder.id);
  const next = idx >= 0 ? list.map((f, i) => (i === idx ? folder : f)) : [...list, folder];
  writeFolders(next);
}

export function deleteChatFolder(id: string): void {
  writeFolders(readFolders().filter((f) => f.id !== id));
}

export function toggleChatInFolder(folderId: string, chatId: string): boolean {
  const list = readFolders();
  let added = false;
  const next = list.map((f) => {
    if (f.id !== folderId) return f;
    const has = f.chatIds.includes(chatId);
    added = !has;
    return { ...f, chatIds: has ? f.chatIds.filter((id) => id !== chatId) : [...f.chatIds, chatId] };
  });
  writeFolders(next);
  return added;
}
