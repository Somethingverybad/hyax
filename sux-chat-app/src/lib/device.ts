import { Capacitor } from "@capacitor/core";
import { APP_BUILD, APP_VERSION } from "@/lib/appVersion";
import { deviceId } from "@/lib/secret";
import { readCache } from "@/lib/session-cache";

/**
 * Паспорт этого устройства для списка «Устройства» в конфиденциальности:
 * id (тот же, что у секретных чатов), платформа, понятное имя и версия.
 * Уходит при входе вместе с логином (api.login) и попадает в токен как did.
 */
export type DevicePlatform = "ios" | "android" | "desktop" | "web";

export function devicePlatform(): DevicePlatform {
  const p = Capacitor.getPlatform();
  if (p === "ios" || p === "android") return p;
  return /Electron/i.test(navigator.userAgent) ? "desktop" : "web";
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const p = devicePlatform();
  if (p === "ios") return /iPad/.test(ua) ? "iPad" : "iPhone";
  if (p === "android") {
    const m = ua.match(/;\s*([^;)]+?)\s+Build\//) || ua.match(/Android [^;]+;\s*([^;)]+)\)/);
    return m ? `Android · ${m[1].trim()}` : "Android";
  }
  const os = /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Компьютер";
  if (p === "desktop") return `${os} · приложение`;
  const br = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "браузер";
  return `${os} · ${br}`;
}

export function deviceInfo() {
  return {
    device_id: deviceId(),
    device_name: deviceName(),
    platform: devicePlatform(),
    app_version: APP_VERSION,
    app_build: parseInt(APP_BUILD, 10) || 0,
  };
}

let lastPingKey = "";
let lastPingAt = 0;
let pingInFlight: Promise<void> | null = null;
const PING_THROTTLE_MS = 15 * 60 * 1000;

/** Сообщает бэкенду актуальную сборку, платформу и канал OTA устройства (не чаще раза в 15 минут). */
export async function reportDeviceBuild(force = false): Promise<void> {
  const token = localStorage.getItem("access_token");
  if (!token) return;
  const key = `${token.slice(-16)}:${APP_BUILD}`;
  const now = Date.now();
  if (!force && key === lastPingKey && now - lastPingAt < PING_THROTTLE_MS) return;
  if (pingInFlight) return pingInFlight;

  pingInFlight = (async () => {
    try {
      const [{ api }, { otaInfo, otaReadTestChannel }] = await Promise.all([
        import("@/api/client"),
        import("@/lib/ota"),
      ]);
      const info = deviceInfo();
      const [ota, isTest] = await Promise.all([
        otaInfo().catch(() => null),
        info.platform === "web" ? Promise.resolve(false) : otaReadTestChannel().catch(() => false),
      ]);
      const otaChannel = info.platform === "web" ? "web" : isTest ? "test" : "main";
      await api.pingDevice({
        ...info,
        native_build: ota?.native || "",
        ota_channel: otaChannel,
      });
      lastPingKey = key;
      lastPingAt = Date.now();
    } catch {
      /* тихо: отчёт версии не должен ломать интерфейс */
    } finally {
      pingInFlight = null;
    }
  })();

  return pingInFlight;
}

/**
 * Включить «Показывать 18+» можно везде, кроме приложения для iPhone: там
 * переключателя нет и по умолчанию виден только контент 4+. Включённую на
 * сайте или в десктопе настройку на iPhone можно только выключить.
 */
export const canEnableAdult = () => Capacitor.getPlatform() !== "ios";

/** Покупки, WYX Premium, PZD и платные подарки скрыты в режиме 4+ (без подтверждения 18+). */
export function canSeePurchases(user?: { allow_adult?: boolean } | null): boolean {
  if (user && typeof user.allow_adult === "boolean") return user.allow_adult;
  try {
    const cached = readCache<{ allow_adult?: boolean }>("user");
    return Boolean(cached?.allow_adult);
  } catch {
    return false;
  }
}
