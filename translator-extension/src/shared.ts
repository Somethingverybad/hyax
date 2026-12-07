/**
 * Общее для частей расширения: настройки, сообщения фоновому скрипту и
 * передача звука фразы. Сообщения расширения — только JSON, поэтому WAV
 * едет строкой base64 (фраза до 12 с — около 0,5 МБ).
 */
import type { CaptionLine, PhraseResult } from "../../sux-chat-app/src/lib/live/captions";

export type { CaptionLine, PhraseResult };

export interface Settings {
  /** Мой язык: на него переводим речь и чужой текст. */
  myLang: string;
  /** Закреплённый язык собеседника; пусто — определять автоматически. */
  peerLang: string;
  /** Субтитры на страницах Google Meet и Zoom. */
  captions: boolean;
}

export interface TextResult {
  text: string;
  from: string;
  to: string;
  translation: string;
}

export interface State {
  username: string | null;
  /** Вкладка, звук которой сейчас переводится (захват вкладки). */
  captureTab: number | null;
}

/** Фоновому скрипту (background.ts). */
export type ToBackground =
  | { type: "login"; username: string; password: string }
  | { type: "logout" }
  | { type: "state" }
  | { type: "phrase"; audio: string; to: string; lang?: string }
  | { type: "text"; text: string; to?: string; other?: string; from?: string }
  | { type: "tab-start"; tabId: number }
  | { type: "tab-stop" }
  | { type: "tab-lines"; lines: CaptionLine[]; error: string | null };

/** Документу захвата вкладки (offscreen.ts): только с target. */
export type ToOffscreen =
  | { target: "offscreen"; type: "capture"; streamId: string; to: string; lang?: string }
  | { target: "offscreen"; type: "capture-stop" };

/** Странице (tab-overlay.ts). */
export type ToTab =
  | { type: "lines"; lines: CaptionLine[]; error: string | null }
  | { type: "tab-stopped" };

const browserLang = () => {
  const l = (navigator.language || "ru").slice(0, 2).toLowerCase();
  return l || "ru";
};

export const DEFAULTS: Settings = { myLang: browserLang(), peerLang: "", captions: true };

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULTS, ...(settings as Partial<Settings> | undefined) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export function onSettings(cb: (s: Settings) => void) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) cb({ ...DEFAULTS, ...(changes.settings.newValue as Partial<Settings>) });
  });
}

/** Спросить фоновый скрипт; ответ с error — исключение с текстом для человека. */
export async function ask<T>(msg: ToBackground): Promise<T> {
  const r = await chrome.runtime.sendMessage(msg);
  if (r && typeof r === "object" && "error" in r && r.error) throw new Error(String(r.error));
  return r as T;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ToBlob(data: string, type: string): Blob {
  const s = atob(data);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Отправить фразу на распознавание и перевод — через фоновый скрипт. */
export const sendPhrase = async (wav: Blob, opts: { to: string; lang?: string }): Promise<PhraseResult> =>
  ask<PhraseResult>({ type: "phrase", audio: await blobToBase64(wav), to: opts.to, lang: opts.lang });
