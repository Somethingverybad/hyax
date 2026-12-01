/** Разрешение iOS запрашивает только во время жеста пользователя. */
import { applog } from "@/lib/applog";

export const CARD_MOTION_READY = "hyax:card-motion-ready";
let granted = false;
let pending: Promise<boolean> | null = null;

type PermissionOrientation = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

export function cardMotionAvailable(): boolean {
  return typeof window !== "undefined" && "DeviceOrientationEvent" in window;
}

export function cardMotionReady(): boolean {
  if (!cardMotionAvailable()) return false;
  const Orientation = window.DeviceOrientationEvent as PermissionOrientation;
  return granted || typeof Orientation.requestPermission !== "function";
}

export function activateCardMotion(): Promise<boolean> {
  if (!cardMotionAvailable()) return Promise.resolve(false);
  if (granted) return Promise.resolve(true);
  if (pending) return pending;
  const Orientation = window.DeviceOrientationEvent as PermissionOrientation;
  // В WKWebView вызов requestPermission должен случиться синхронно внутри тапа.
  pending = (Orientation.requestPermission ? Orientation.requestPermission() : Promise.resolve("granted"))
    .then((result) => {
      granted = result === "granted";
      applog.info(`cards motion: разрешение ${result}`);
      if (granted) window.dispatchEvent(new Event(CARD_MOTION_READY));
      return granted;
    })
    .catch((e) => { applog.warn(`cards motion: разрешение не получено: ${(e as Error)?.message || e}`); return false; })
    .finally(() => { pending = null; });
  return pending;
}
