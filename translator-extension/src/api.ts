/**
 * API WYX из фонового скрипта: вход аккаунтом WYX (устройство «WYX
 * Переводчик» видно в Конфиденциальность → Устройства, оттуда же его можно
 * выключить), обновление токена и живой перевод (backend chat/live.py).
 * Как и приложение, ходим через CDN, а при сетевой ошибке — напрямую.
 */
import type { PhraseResult, TextResult } from "./shared";

declare const process: { env: { WYX_API?: string } };
// WYX_API=http://localhost:8000 npm run build — свой сервер для разработки.
const ORIGINS = process.env.WYX_API ? [process.env.WYX_API] : ["https://cdn.huyax.e-tree.su", "https://huyax.e-tree.su"];
const VERSION = chrome.runtime.getManifest().version;

interface Auth {
  access: string;
  refresh: string;
  username: string;
}

export class ApiError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

async function getAuth(): Promise<Auth | null> {
  const { auth } = await chrome.storage.local.get("auth");
  return (auth as Auth | undefined) ?? null;
}

async function deviceId(): Promise<string> {
  const { deviceId: id } = await chrome.storage.local.get("deviceId");
  if (id) return id as string;
  const fresh = crypto.randomUUID();
  await chrome.storage.local.set({ deviceId: fresh });
  return fresh;
}

async function request(path: string, init: RequestInit): Promise<Response> {
  let last: unknown;
  for (const origin of ORIGINS) {
    try {
      return await fetch(`${origin}/api${path}`, init);
    } catch (e) {
      last = e; // CDN недоступен — пробуем напрямую
    }
  }
  throw new ApiError(last instanceof Error ? `Нет связи с WYX: ${last.message}` : "Нет связи с WYX");
}

async function body(res: Response): Promise<Record<string, unknown>> {
  return res.json().catch(() => ({}));
}

export async function login(username: string, password: string): Promise<string> {
  const res = await request("/token/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username, password,
      device_id: await deviceId(), device_name: "WYX Переводчик (браузер)", platform: "extension", app_version: VERSION,
    }),
  });
  const data = await body(res);
  if (!res.ok || typeof data.access !== "string") {
    throw new ApiError(res.status === 401 ? "Неверное имя или пароль" : `Не удалось войти (${res.status})`, res.status);
  }
  const name = username.trim().replace(/^@/, "");
  await chrome.storage.local.set({ auth: { access: data.access, refresh: data.refresh, username: name } });
  return name;
}

export async function logout() {
  await chrome.storage.local.remove("auth");
}

export async function currentUser(): Promise<string | null> {
  return (await getAuth())?.username ?? null;
}

async function refreshed(auth: Auth): Promise<Auth | null> {
  const res = await request("/token/refresh/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh: auth.refresh }),
  });
  const data = await body(res);
  if (!res.ok || typeof data.access !== "string") {
    await logout(); // сеанс завершён (например, с другого устройства)
    return null;
  }
  const next = { ...auth, access: data.access, refresh: typeof data.refresh === "string" ? data.refresh : auth.refresh };
  await chrome.storage.local.set({ auth: next });
  return next;
}

/** Запрос с токеном; устаревший access обновляем один раз. */
async function authed(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  let auth = await getAuth();
  if (!auth) throw new ApiError("Войдите в WYX: значок расширения → «Войти»", 401);
  const go = (a: Auth) => request(path, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${a.access}` } });
  let res = await go(auth);
  if (res.status === 401) {
    auth = await refreshed(auth);
    if (!auth) throw new ApiError("Вход в WYX закончился — войдите снова", 401);
    res = await go(auth);
  }
  const data = await body(res);
  if (!res.ok) throw new ApiError(typeof data.error === "string" ? data.error : `Ошибка сервера (${res.status})`, res.status);
  return data;
}

export async function speech(wav: Blob, to: string, lang?: string): Promise<PhraseResult> {
  const fd = new FormData();
  fd.append("audio", wav, "speech.wav");
  fd.append("to", to);
  if (lang) fd.append("lang", lang);
  return (await authed("/live/speech/", { method: "POST", body: fd })) as unknown as PhraseResult;
}

export async function text(data: { text: string; to?: string; other?: string; from?: string }): Promise<TextResult> {
  return (await authed("/live/text/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })) as unknown as TextResult;
}
