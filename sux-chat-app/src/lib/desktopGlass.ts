import { useSyncExternalStore } from "react";

/** Transparency of desktop chat controls over a wallpaper, stored per device. */
const KEY = "hyax:setting:desktop_glass_transparency";
const DEFAULT = 82;
const listeners = new Set<() => void>();
let cached: number | undefined;

const normalize = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(95, Math.round(value))) : DEFAULT;

export function getDesktopGlassTransparency(): number {
  if (cached === undefined) {
    try {
      const raw = localStorage.getItem(KEY);
      cached = raw === null ? DEFAULT : normalize(Number(raw));
    } catch { cached = DEFAULT; }
  }
  return cached;
}

export function setDesktopGlassTransparency(value: number): void {
  const next = normalize(value);
  if (next === getDesktopGlassTransparency()) return;
  cached = next;
  try { localStorage.setItem(KEY, String(next)); } catch { /* storage unavailable */ }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    cached = event.newValue === null ? DEFAULT : normalize(Number(event.newValue));
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

export const useDesktopGlassTransparency = () => useSyncExternalStore(subscribe, getDesktopGlassTransparency, () => DEFAULT);
