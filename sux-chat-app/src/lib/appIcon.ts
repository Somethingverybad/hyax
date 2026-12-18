import { useSyncExternalStore } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { applog } from "@/lib/applog";

export interface AppIconDef {
  id: string;
  label: string;
  preview: string;
  /** Имя набора в Assets.xcassets (iOS CFBundleAlternateIcons); null — стандартная AppIcon. */
  iosName: string | null;
  /** Имя activity-alias в AndroidManifest.xml (без точки); "" — стандартная MainActivity. */
  androidAlias: string;
  /** Доступна всем по умолчанию без подарка. */
  baseFree?: boolean;
}

/** Каталог иконок приложения. Чтобы добавить новую, достаточно вписать запись
 *  сюда, положить PNG в public/app-icons/ и добавить набор в iOS/Android сборку. */
export const APP_ICONS: AppIconDef[] = [
  { id: "default", label: "Классическая", preview: "/app-icons/default.png", iosName: null, androidAlias: "", baseFree: true },
  { id: "dark-glass", label: "Тёмное стекло", preview: "/app-icons/dark-glass.png", iosName: "DarkGlass", androidAlias: "MainActivityDarkGlass" },
  { id: "new-year", label: "Новогодняя", preview: "/app-icons/new-year.png", iosName: "NewYear", androidAlias: "MainActivityNewYear" },
];

export const findAppIconDef = (id: string): AppIconDef | undefined => APP_ICONS.find((x) => x.id === id);

const STORAGE_KEY = "wyx_app_icon";
const OWNED_STORAGE_KEY = "wyx_owned_app_icons";
const subs = new Set<() => void>();
const ownedSubs = new Set<() => void>();

let ownedIds: string[] = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem(OWNED_STORAGE_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
})();

export const getOwnedAppIcons = (): string[] => ownedIds;

export function rememberOwnedAppIcons(ids: string[]): void {
  const next = Array.from(new Set(ids.filter((x) => typeof x === "string" && x.length > 0))).sort();
  if (next.length === ownedIds.length && next.every((v, i) => v === ownedIds[i])) return;
  ownedIds = next;
  try { localStorage.setItem(OWNED_STORAGE_KEY, JSON.stringify(next)); } catch { /* недоступно */ }
  ownedSubs.forEach((cb) => cb());
}

export function addOwnedAppIcon(id: string): void {
  if (!id || ownedIds.includes(id)) return;
  rememberOwnedAppIcons([...ownedIds, id]);
}

export function useOwnedAppIcons(): string[] {
  return useSyncExternalStore(
    (cb) => { ownedSubs.add(cb); return () => { ownedSubs.delete(cb); }; },
    () => ownedIds,
    () => [],
  );
}
let currentId: string = (() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return APP_ICONS.some((x) => x.id === raw) ? (raw as string) : "default";
  } catch {
    return "default";
  }
})();

interface AndroidAppIconPlugin {
  isSupported(): Promise<{ value: boolean; safe?: boolean; declared?: string[]; current?: string | null }>;
  setIcon(opts: { alias: string }): Promise<{ current?: string | null } | void>;
}
const AndroidAppIcon = registerPlugin<AndroidAppIconPlugin>("AndroidAppIcon");

interface NativeAppIconPlugin {
  isSupported(): Promise<{ value: boolean; declared?: string[]; current?: string | null }>;
  getName(): Promise<{ value?: string | null }>;
  setIcon(opts: { name: string | null }): Promise<{ value?: string | null }>;
}
const NativeAppIcon = registerPlugin<NativeAppIconPlugin>("NativeAppIcon");

export const getAppIconId = () => currentId;

export function useAppIcon(): string {
  return useSyncExternalStore(
    (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    () => currentId,
    () => "default",
  );
}

function applyWebFavicon(preview: string) {
  if (typeof document === "undefined") return;
  document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((el) => {
    el.setAttribute("href", preview);
  });
}

function saveId(id: string) {
  currentId = id;
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* недоступно */ }
  subs.forEach((cb) => cb());
}

/** Применяет сохранённую иконку при запуске (веб-фавикон и Electron Dock/окно);
 *  на iOS и Android тихо синхронизирует текущую системную иконку без всплывающего окна. */
export function initAppIcon(): void {
  const platform = Capacitor.getPlatform();
  if (platform === "ios") {
    void (async () => {
      try {
        let name: string | null | undefined;
        if (Capacitor.isPluginAvailable("NativeAppIcon")) {
          const r = await NativeAppIcon.getName();
          name = r?.value ?? null;
        } else if (Capacitor.isPluginAvailable("AppIcon")) {
          const { AppIcon } = await import("@capacitor-community/app-icon");
          const r = await AppIcon.getName();
          name = r?.value ?? null;
        } else {
          return;
        }
        const matched = APP_ICONS.find((x) => (x.iosName ?? null) === (name || null));
        if (matched && matched.id !== currentId) saveId(matched.id);
      } catch {
        /* игнорируем при старте */
      }
    })();
    return;
  }
  if (platform === "android") {
    void (async () => {
      if (!Capacitor.isPluginAvailable("AndroidAppIcon")) return;
      try {
        const info = await AndroidAppIcon.isSupported();
        if (info?.value && info?.safe) {
          const curAlias = info.current || "";
          const matched = APP_ICONS.find((x) => x.androidAlias === curAlias);
          if (matched && matched.id !== currentId) saveId(matched.id);
        }
      } catch {
        // На сборках <= 1477 нет AndroidAppIcon.isSupported, а смена иконки отключала .MainActivity.
        // Если кто-то успел переключить иконку на такой сборке — возвращаем .MainActivity в ENABLED.
        if (currentId !== "default") {
          try {
            await AndroidAppIcon.setIcon({ alias: "" });
            saveId("default");
          } catch {
            /* игнорируем */
          }
        }
      }
    })();
    return;
  }
  const icon = APP_ICONS.find((x) => x.id === currentId);
  if (!icon || icon.id === "default") return;
  applyWebFavicon(icon.preview);
  window.electronAPI?.setAppIcon?.(icon.id);
}

let iosSwitchInFlight = false;
let lastIosSwitchAt = 0;

/** Проверяет, поддерживает ли текущая нативная сборка конкретную иконку (чтобы не показывать
 *  модалку подарка раньше, чем пользователь обновил само приложение из App Store / Google Play / APK). */
export async function isAppIconSupportedOnDevice(id: string): Promise<boolean> {
  const icon = findAppIconDef(id);
  if (!icon) return false;
  const platform = Capacitor.getPlatform();
  if (platform === "ios") {
    if (!Capacitor.isPluginAvailable("NativeAppIcon")) return false;
    try {
      const info = await NativeAppIcon.isSupported();
      if (!info?.value) return false;
      if (icon.iosName === null) return true;
      return !Array.isArray(info.declared) || info.declared.length === 0 || info.declared.includes(icon.iosName);
    } catch {
      return false;
    }
  }
  if (platform === "android") {
    if (!Capacitor.isPluginAvailable("AndroidAppIcon")) return false;
    try {
      const info = await AndroidAppIcon.isSupported();
      if (!info?.value || !info?.safe) return false;
      if (!icon.androidAlias) return true;
      return Array.isArray(info.declared) && info.declared.includes(icon.androidAlias);
    } catch {
      // В нативных APK <= 1477 метода isSupported ещё нет, а AppIconPlugin отключал .MainActivity
      // вместо MainActivityDefault (ломая пуши, входящие звонки и ссылки wyx.su).
      return false;
    }
  }
  return true;
}

export async function canDeviceSwitchAlternateIcons(): Promise<boolean> {
  return isAppIconSupportedOnDevice("dark-glass");
}

export async function setAppIcon(id: string): Promise<{ ok: boolean; needsNativeUpdate?: boolean; error?: string }> {
  const icon = APP_ICONS.find((x) => x.id === id);
  if (!icon) return { ok: false };

  const platform = Capacitor.getPlatform();
  if (platform === "ios") {
    const nativeAvail = Capacitor.isPluginAvailable("NativeAppIcon");
    const pluginAvail = Capacitor.isPluginAvailable("AppIcon");
    // На старых нативных сборках (< 209), где нет NativeAppIcon с проверкой CFBundleAlternateIcons,
    // нельзя вызывать setAlternateIconName для новых иконок из OTA: на iOS 26 вызов с отсутствующей
    // в бинарнике иконкой оставляет залипший токен в системном LSIconAlertManager до перезагрузки iPhone.
    if (!nativeAvail) {
      return { ok: false, needsNativeUpdate: true };
    }
    if (iosSwitchInFlight) {
      return { ok: false, error: "Подождите закрытия системного окна смены иконки" };
    }
    iosSwitchInFlight = true;
    try {
      const sinceLast = Date.now() - lastIosSwitchAt;
      if (sinceLast < 1300) {
        await new Promise((r) => setTimeout(r, 1300 - sinceLast));
      }
      const info = await NativeAppIcon.isSupported();
      if (!info?.value) {
        return { ok: false, needsNativeUpdate: true };
      }
      if (icon.iosName !== null && Array.isArray(info.declared) && info.declared.length > 0 && !info.declared.includes(icon.iosName)) {
        return { ok: false, needsNativeUpdate: true };
      }
      if ((info.current ?? null) === (icon.iosName ?? null)) {
        saveId(icon.id);
        return { ok: true };
      }
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        await new Promise((r) => setTimeout(r, 350));
      }
      await NativeAppIcon.setIcon({ name: icon.iosName });
      lastIosSwitchAt = Date.now();
      saveId(icon.id);
      return { ok: true };
    } catch (err) {
      let sup = "?";
      let declared: string[] | undefined;
      let cur = "?";
      if (nativeAvail) {
        try {
          const r = await NativeAppIcon.isSupported();
          sup = String(r?.value);
          if (Array.isArray(r?.declared)) declared = r.declared;
          if (r?.current !== undefined) cur = String(r.current ?? "null");
        } catch (e: any) {
          sup = `err:${e?.message || e}`;
        }
      } else if (pluginAvail) {
        const { AppIcon } = await import("@capacitor-community/app-icon");
        try {
          const r = await AppIcon.isSupported();
          sup = String(r?.value);
        } catch (e: any) {
          sup = `err:${e?.message || e}`;
        }
        try {
          const r = await AppIcon.getName();
          cur = String(r?.value ?? "null");
        } catch (e: any) {
          cur = `err:${e?.message || e}`;
        }
      }
      const msg = err instanceof Error ? err.message : String(err || "unknown");
      const declaredStr = declared ? declared.join(",") : "?";
      applog.warn(
        `appIcon ios fail: target=${icon.iosName ?? "default"} native=${nativeAvail} plugin=${pluginAvail} sup=${sup} declared=[${declaredStr}] cur=${cur} err=${msg}`,
      );
      const missingInBundle =
        (!nativeAvail && !pluginAvail) ||
        sup === "false" ||
        (!!declared && icon.iosName !== null && !declared.includes(icon.iosName)) ||
        /not implemented|doesn't exist|no such|file not found/i.test(msg);
      const isIosIconDaemonBusy = /NSPOSIXErrorDomain:35|LSIconAlertManager|temporarily unavailable|временно недоступен/i.test(msg);
      return {
        ok: false,
        needsNativeUpdate: missingInBundle,
        error: isIosIconDaemonBusy
          ? "Системный сервис иконок iOS временно занят — откройте WYX с рабочего стола (не из TestFlight) или перезагрузите iPhone"
          : `${msg} (native=${nativeAvail}, plugin=${pluginAvail}, sup=${sup}, decl=${declaredStr})`,
      };
    } finally {
      iosSwitchInFlight = false;
    }
  }

  if (platform === "android") {
    if (!Capacitor.isPluginAvailable("AndroidAppIcon")) {
      return { ok: false, needsNativeUpdate: true };
    }
    try {
      const info = await AndroidAppIcon.isSupported();
      if (!info?.value || !info?.safe) {
        return { ok: false, needsNativeUpdate: true };
      }
      if (icon.androidAlias && (!Array.isArray(info.declared) || !info.declared.includes(icon.androidAlias))) {
        return { ok: false, needsNativeUpdate: true };
      }
      if ((info.current || "") === icon.androidAlias) {
        saveId(icon.id);
        return { ok: true };
      }
      await AndroidAppIcon.setIcon({ alias: icon.androidAlias });
      saveId(icon.id);
      return { ok: true };
    } catch {
      return { ok: false, needsNativeUpdate: true };
    }
  }

  applyWebFavicon(icon.preview);
  window.electronAPI?.setAppIcon?.(icon.id);
  saveId(icon.id);
  return { ok: true };
}
