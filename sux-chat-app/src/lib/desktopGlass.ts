import { useSyncExternalStore } from "react";

/** Transparency of desktop glass controls (0 = solid, 100 = fully transparent), stored per device. */
const KEY = "hyax:setting:desktop_glass_transparency";
export const DEFAULT_DESKTOP_GLASS = 82;
const listeners = new Set<() => void>();
let cached: number | undefined;

const normalize = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : DEFAULT_DESKTOP_GLASS);

export function applyDesktopGlassTransparency(value: number = getDesktopGlassTransparency()): void {
  if (typeof document === "undefined") return;
  const pct = normalize(value);
  const alpha = (100 - pct) / 100;
  const root = document.documentElement.style;
  root.setProperty("--wyx-glass-opacity", alpha.toFixed(3));
  root.setProperty("--wyx-glass-inner-opacity", (alpha * 0.72).toFixed(3));
  root.setProperty("--wyx-glass-compose-opacity", (alpha * 0.7).toFixed(3));
  root.setProperty("--wyx-window-glass-opacity", (alpha * 0.92).toFixed(3));
  root.setProperty("--wyx-window-css-opacity", (0.15 + alpha * 0.8).toFixed(3));
  root.setProperty("--wyx-glass-blur", pct >= 98 ? "0px" : `${Math.round(8 + (1 - alpha) * 10)}px`);
  root.setProperty("--wyx-glass-border-opacity", (0.08 + alpha * 0.2).toFixed(2));
}

export function getDesktopGlassTransparency(): number {
  if (cached === undefined) {
    try {
      const raw = localStorage.getItem(KEY);
      cached = raw === null ? DEFAULT_DESKTOP_GLASS : normalize(Number(raw));
    } catch { cached = DEFAULT_DESKTOP_GLASS; }
  }
  return cached;
}

export function setDesktopGlassTransparency(value: number): void {
  const next = normalize(value);
  if (next === getDesktopGlassTransparency()) return;
  cached = next;
  try { localStorage.setItem(KEY, String(next)); } catch { /* storage unavailable */ }
  applyDesktopGlassTransparency(next);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    cached = event.newValue === null ? DEFAULT_DESKTOP_GLASS : normalize(Number(event.newValue));
    applyDesktopGlassTransparency(cached);
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

export const useDesktopGlassTransparency = () => useSyncExternalStore(subscribe, getDesktopGlassTransparency, () => DEFAULT_DESKTOP_GLASS);

applyDesktopGlassTransparency();
