/** Разрешение iOS запрашивает только во время жеста пользователя. */
import { applog } from "@/lib/applog";

export const CARD_MOTION_READY = "hyax:card-motion-ready";
/** Разрешение уже давали: в следующие запуски включаем молча от любого касания. */
const KNOWN_KEY = "hyax:card-motion-granted";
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
  // Датчик движения (встряска питомца) — тем же касанием: у iOS это одно разрешение,
  // но спрашивать надо у обоих событий.
  const Motion = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (typeof Motion?.requestPermission === "function") void Motion.requestPermission().catch(() => {});
  pending = (Orientation.requestPermission ? Orientation.requestPermission() : Promise.resolve("granted"))
    .then((result) => {
      granted = result === "granted";
      if (granted) { try { localStorage.setItem(KNOWN_KEY, "1"); } catch { /* без хранилища — спросим снова */ } }
      applog.info(`cards motion: разрешение ${result}`);
      if (granted) window.dispatchEvent(new Event(CARD_MOTION_READY));
      return granted;
    })
    .catch((e) => { applog.warn(`cards motion: разрешение не получено: ${(e as Error)?.message || e}`); return false; })
    .finally(() => { pending = null; });
  return pending;
}

/** Гироскоп без тапа по карточке. iOS разрешает запрос только в ответ на касание,
 *  но подходит любое: первый раз — касание на экране коллекции или в окне подарка
 *  (чтобы системный вопрос не всплыл посреди переписки), а если разрешение уже
 *  давали — первое касание где угодно, молча. Android и компьютер разрешения не
 *  спрашивают — там ничего не делаем. */
export function installCardMotionAutoGrant(): void {
  if (!cardMotionAvailable() || cardMotionReady()) return;
  const onTap = () => {
    if (granted || pending) { if (granted) stop(); return; }
    let known = false;
    try { known = localStorage.getItem(KNOWN_KEY) === "1"; } catch { /* нет хранилища */ }
    // Где можно спросить впервые: коллекция, окно подарка, чат с питомцем-фокусником (встряска).
    const here = location.pathname.startsWith("/profile/cards") || !!document.querySelector(".cc-gift-backdrop, [data-pet-shake]");
    if (!known && !here) return;
    void activateCardMotion().then((ok) => { if (ok) stop(); });
  };
  const stop = () => {
    document.removeEventListener("touchend", onTap, true);
    document.removeEventListener("click", onTap, true);
  };
  document.addEventListener("touchend", onTap, true);
  document.addEventListener("click", onTap, true);
}
