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
}

/** Каталог иконок приложения. Чтобы добавить новую, достаточно вписать запись
 *  сюда, положить PNG в public/app-icons/ и добавить набор в iOS/Android сборку. */
export const APP_ICONS: AppIconDef[] = [
  { id: "default", label: "Классическая", preview: "/app-icons/default.png", iosName: null, androidAlias: "" },
  { id: "dark-glass", label: "Тёмное стекло", preview: "/app-icons/dark-glass.png", iosName: "DarkGlass", androidAlias: "MainActivityDarkGlass" },
  { id: "new-year", label: "Новогодняя", preview: "/app-icons/new-year.png", iosName: "NewYear", androidAlias: "MainActivityNewYear" },
];

const STORAGE_KEY = "wyx_app_icon";
const subs = new Set<() => void>();
let currentId: string = (() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return APP_ICONS.some((x) => x.id === raw) ? (raw as string) : "default";
  } catch {
    return "default";
  }
})();

interface AndroidAppIconPlugin {
  setIcon(opts: { alias: string }): Promise<void>;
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
 *  на iOS тихо синхронизирует текущую системную иконку без всплывающего окна. */
export function initAppIcon(): void {
  if (Capacitor.getPlatform() === "ios") {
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
  const icon = APP_ICONS.find((x) => x.id === currentId);
  if (!icon || icon.id === "default") return;
  applyWebFavicon(icon.preview);
  window.electronAPI?.setAppIcon?.(icon.id);
}

export async function setAppIcon(id: string): Promise<{ ok: boolean; needsNativeUpdate?: boolean; error?: string }> {
  const icon = APP_ICONS.find((x) => x.id === id);
  if (!icon) return { ok: false };

  const platform = Capacitor.getPlatform();
  if (platform === "ios") {
    const nativeAvail = Capacitor.isPluginAvailable("NativeAppIcon");
    const pluginAvail = Capacitor.isPluginAvailable("AppIcon");
    try {
      if (nativeAvail) {
        await NativeAppIcon.setIcon({ name: icon.iosName });
      } else {
        const { AppIcon } = await import("@capacitor-community/app-icon");
        const applyLegacy = () =>
          icon.iosName === null
            ? AppIcon.reset({ suppressNotification: false })
            : AppIcon.change({ name: icon.iosName, suppressNotification: false });
        try {
          await applyLegacy();
        } catch (firstErr) {
          const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr || "");
          if (!/temporarily unavailable|временно недоступен/i.test(firstMsg)) throw firstErr;
          await new Promise((r) => setTimeout(r, 450));
          await applyLegacy();
        }
      }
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
    }
  }

  if (platform === "android") {
    try {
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
