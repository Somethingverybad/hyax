import { useSyncExternalStore } from "react";
import { APP_VERSION } from "./appVersion";

export type DesktopUpdaterState =
  | { state: "available"; version: string; notes?: string }
  | { state: "downloading"; percent: number }
  | { state: "downloaded"; version: string }
  | { state: "error"; message: string }
  | { state: "none" };

export const DISMISS_KEY = "update_dismissed_version";

let state: DesktopUpdaterState | null = null;
let dismissedVersion: string = (() => {
  try { return localStorage.getItem(DISMISS_KEY) || ""; } catch { return ""; }
})();
let subscribed = false;
let initialCheckPromise: Promise<{ ok: boolean; version?: string | null; reason?: string; error?: string }> | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

export function getDismissedUpdateVersion(): string {
  return dismissedVersion;
}

export function dismissUpdateVersion(v: string): void {
  dismissedVersion = v;
  try { localStorage.setItem(DISMISS_KEY, v); } catch { /* ignore */ }
  notify();
}

export function clearDismissedUpdateVersion(): void {
  if (!dismissedVersion) return;
  dismissedVersion = "";
  try { localStorage.removeItem(DISMISS_KEY); } catch { /* ignore */ }
  notify();
}

export function hasDesktopUpdater(): boolean {
  return Boolean(window.electronAPI?.checkUpdate && window.electronAPI?.onUpdate);
}

function cmpVer(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function normalizePayload(raw: Record<string, unknown> | null | undefined): DesktopUpdaterState | null {
  if (!raw || typeof raw !== "object") return null;
  const st = raw.state;
  if (st === "available" && typeof raw.version === "string") {
    return {
      state: "available",
      version: raw.version,
      notes: typeof raw.notes === "string" ? raw.notes : undefined,
    };
  }
  if (st === "downloading") {
    return {
      state: "downloading",
      percent: typeof raw.percent === "number" ? raw.percent : 0,
    };
  }
  if (st === "downloaded" && typeof raw.version === "string") {
    return {
      state: "downloaded",
      version: raw.version,
    };
  }
  if (st === "error") {
    return {
      state: "error",
      message: typeof raw.message === "string" ? raw.message : "Update error",
    };
  }
  if (st === "none") {
    return { state: "none" };
  }
  return null;
}

function ensureSubscribed(): void {
  if (subscribed || typeof window === "undefined") return;
  const onUpdate = window.electronAPI?.onUpdate;
  if (!onUpdate) return;
  subscribed = true;
  onUpdate((raw) => {
    const next = normalizePayload(raw);
    if (!next) return;
    // Не затираем скачанное или качающееся обновление случайным "none".
    if (next.state === "none" && (state?.state === "downloading" || state?.state === "downloaded")) {
      return;
    }
    state = next;
    notify();
  });
}

ensureSubscribed();

async function getInstalledVersion(): Promise<string> {
  try {
    const v = await window.electronAPI?.appVersion?.();
    if (v) return v;
  } catch { /* fallback to APP_VERSION */ }
  return APP_VERSION;
}

export function useDesktopUpdaterState(): DesktopUpdaterState | null {
  ensureSubscribed();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => null,
  );
}

export function useDismissedUpdateVersion(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => dismissedVersion,
    () => "",
  );
}

export async function ensureDesktopUpdateChecked(): Promise<{
  ok: boolean;
  version?: string | null;
  reason?: string;
  error?: string;
}> {
  ensureSubscribed();
  const checkUpdate = window.electronAPI?.checkUpdate;
  if (!checkUpdate) return { ok: false, reason: "unsupported" };
  if (!initialCheckPromise) {
    initialCheckPromise = (async () => {
      const r = await checkUpdate().catch((e: unknown) => ({
        ok: false,
        version: null as string | null,
        reason: undefined as string | undefined,
        error: e instanceof Error ? e.message : String(e),
      }));
      if (r.ok && r.version) {
        const installed = await getInstalledVersion();
        if (cmpVer(r.version, installed) > 0 && (!state || state.state === "none" || state.state === "error")) {
          state = { state: "available", version: r.version };
          notify();
        }
      }
      return r;
    })();
  }
  return initialCheckPromise;
}

export async function triggerDesktopUpdateCheck(): Promise<{
  supported: boolean;
  ok: boolean;
  hasUpdate: boolean;
  version: string | null;
  state: DesktopUpdaterState["state"] | null;
  error?: string;
}> {
  ensureSubscribed();
  const checkUpdate = window.electronAPI?.checkUpdate;
  if (!checkUpdate) {
    return { supported: false, ok: false, hasUpdate: false, version: null, state: null };
  }
  if (state?.state === "downloaded") {
    return {
      supported: true,
      ok: true,
      hasUpdate: true,
      version: state.version,
      state: "downloaded",
    };
  }
  if (state?.state === "downloading") {
    return {
      supported: true,
      ok: true,
      hasUpdate: true,
      version: null,
      state: "downloading",
    };
  }
  const r = await checkUpdate().catch((e: unknown) => ({
    ok: false,
    version: null as string | null,
    reason: undefined as string | undefined,
    error: e instanceof Error ? e.message : String(e),
  }));
  if (!r.ok) {
    const supported = r.reason !== "dev" && r.reason !== "other";
    return {
      supported,
      ok: false,
      hasUpdate: false,
      version: null,
      state: state?.state ?? null,
      error: r.error,
    };
  }
  const installed = await getInstalledVersion();
  const foundVer = r.version || null;
  const hasUpdate = Boolean(foundVer && cmpVer(foundVer, installed) > 0);
  if (hasUpdate && foundVer) {
    clearDismissedUpdateVersion();
    if (!state || state.state === "none" || state.state === "error") {
      state = { state: "available", version: foundVer };
      notify();
    }
  }
  return {
    supported: true,
    ok: true,
    hasUpdate,
    version: foundVer,
    state: state?.state ?? null,
  };
}

export async function downloadDesktopUpdate(): Promise<{ ok: boolean; error?: string }> {
  const fn = window.electronAPI?.downloadUpdate;
  if (!fn) return { ok: false, error: "unsupported" };
  return fn().catch((e: unknown) => ({
    ok: false,
    error: e instanceof Error ? e.message : String(e),
  }));
}

export function applyDesktopUpdate(): void {
  window.electronAPI?.applyUpdate?.();
}
