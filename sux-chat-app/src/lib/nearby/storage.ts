import type { NearbyMessage } from './types';

const MESSAGES_KEY = 'wyx_nearby_messages_v1';
const NICKNAME_KEY = 'wyx_nearby_nickname_v1';
const MAX_STORED_MESSAGES = 500;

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
    const trimmed = messages.slice(-MAX_STORED_MESSAGES);
    localStorage.setItem(MESSAGES_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota errors in offline storage
  }
}

export function clearNearbyMessages(chatId?: string): NearbyMessage[] {
  if (!chatId) {
    localStorage.removeItem(MESSAGES_KEY);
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
