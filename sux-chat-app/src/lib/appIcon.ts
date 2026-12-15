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
 *  iOS не дёргаем при старте, чтобы не показывать системное окно смены иконки. */
export function initAppIcon(): void {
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
    const { AppIcon } = await import("@capacitor-community/app-icon");
    try {
      if (icon.iosName === null) {
        await AppIcon.reset({ suppressNotification: false });
      } else {
        await AppIcon.change({ name: icon.iosName, suppressNotification: false });
      }
      saveId(icon.id);
      return { ok: true };
    } catch (err) {
      const avail = Capacitor.isPluginAvailable("AppIcon");
      let sup = "?";
      try {
        const r = await AppIcon.isSupported();
        sup = String(r?.value);
      } catch (e: any) {
        sup = `err:${e?.message || e}`;
      }
      let cur = "?";
      try {
        const r = await AppIcon.getName();
        cur = String(r?.value ?? "null");
      } catch (e: any) {
        cur = `err:${e?.message || e}`;
      }
      const msg = err instanceof Error ? err.message : String(err || "unknown");
      applog.warn(`appIcon ios fail: target=${icon.iosName ?? "default"} avail=${avail} sup=${sup} cur=${cur} err=${msg}`);
      return { ok: false, needsNativeUpdate: true, error: `${msg} (avail=${avail}, sup=${sup})` };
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
