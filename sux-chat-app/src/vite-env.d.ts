/// <reference types="vite/client" />

interface ElectronAPI {
  platform?: string;
  minimizeWindow: () => void;
  closeWindow: () => void;
  startDrag: () => void;
  saveFile: (fileUrl: string, fileName: string) => Promise<{ success: boolean; canceled?: boolean; path?: string; error?: string }>;
  /** Мини-плеер поверх окон (electron/playerWidget.cjs); нет в установщиках до 1.1.37. */
  playerState?: (s: Record<string, unknown>) => void;
  onPlayerCmd?: (cb: (cmd: string) => void) => () => void;
  setPlayerWidget?: (on: boolean) => void;
  playerWidgetEnabled?: () => Promise<boolean>;
  /** Выносная панель навигации справа от окна (electron/dockWidget.cjs). */
  dockState?: (s: Record<string, unknown>) => void;
  onDockCmd?: (cb: (cmd: { type: "nav"; to: string } | { type: "player" } | { type: "new" }) => void) => () => void;
  onDockAttached?: (cb: (attached: boolean) => void) => () => void;
  /** Аварийный откат OTA при падении экрана. */
  otaRollback?: () => Promise<boolean>;
  /** ⌘/Ctrl+Shift+Y — перевести буфер обмена (TranslatorHost); нет в установщиках до 1.1.38. */
  onTranslateClipboard?: (cb: (text: string) => void) => () => void;
  /** Демонстрация экрана (установщики с этой версии): источники для выбора. */
  /** opts.audio — можно показать со звуком компьютера (программа с 1.1.41). */
  onScreenPick?: (cb: (list: ScreenSource[], opts?: { audio?: boolean }) => void) => () => void;
  pickScreen?: (id: string | null, withAudio?: boolean) => void;
  /** Программа умеет показывать экран со звуком компьютера (с 1.1.41). */
  screenAudio?: boolean;
  /** macOS: granted | denied | not-determined | restricted; остальные — granted. */
  screenAccess?: () => Promise<string>;
  openScreenSettings?: () => void;
  /** Обновление внутри приложения (electron-updater). */
  checkUpdate?: () => Promise<{ ok: boolean; version?: string | null; reason?: string; error?: string }>;
  downloadUpdate?: () => Promise<{ ok: boolean; error?: string }>;
  applyUpdate?: () => void;
  onUpdate?: (cb: (payload: Record<string, unknown>) => void) => () => void;
  appVersion?: () => Promise<string>;
  /** Тип стеклянного окна Electron: native (vibrancy/acrylic), css (transparent fallback) или none. */
  windowGlass?: "native" | "css" | "none";
  /** Смена иконки окна/Dock в десктопной оболочке (electron/main.cjs). */
  setAppIcon?: (iconId: string) => void;
  /** Локальный транспорт и потоковая передача файлов (electron/nearby.cjs). */
  nearby?: Record<string, any>;
}

declare global {
  /** Экран или окно для демонстрации (electron/main.cjs → ScreenPicker). */
  interface ScreenSource {
    id: string;
    name: string;
    screen: boolean;
    thumb: string | null;
    icon: string | null;
  }
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

// Модуль, а не скрипт: иначе declare global выше молча не действует.
export {};
