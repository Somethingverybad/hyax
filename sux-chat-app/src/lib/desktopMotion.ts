import { useSyncExternalStore } from "react";

// Electron keeps background timers alive for notifications. Only suspend
// decorative playback here, never the media player or call streams.
const listeners = new Set<() => void>();
let paused = false;
export const desktopMotionPaused = () => paused;
export function subscribeDesktopMotion(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const useDesktopMotionPaused = () => useSyncExternalStore(subscribeDesktopMotion, desktopMotionPaused, () => false);

if (typeof window !== "undefined" && window.electronAPI) {
  const root = document.documentElement;
  let timer = 0;
  const set = (value: boolean) => {
    if (paused === value) return;
    paused = value;
    root.toggleAttribute("data-motion-idle", paused);
    listeners.forEach(fn => fn());
  };
  const sync = () => {
    window.clearTimeout(timer);
    if (document.hidden || root.hasAttribute("data-wyx-hidden")) set(true);
    else if (document.hasFocus()) set(false);
    else if (!paused) {
      // Ignore brief focus changes from menus and window controls.
      timer = window.setTimeout(() => { if (!document.hasFocus()) set(true); }, 750);
    }
  };
  window.addEventListener("blur", sync);
  window.addEventListener("focus", sync);
  document.addEventListener("visibilitychange", sync);
  new MutationObserver(sync).observe(root, { attributeFilter: ["data-wyx-hidden"] });
  sync();
}
