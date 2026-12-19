import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { APP_BUILD, APP_VERSION } from "@/lib/appVersion";
import { applog } from "@/lib/applog";
import { isBusy } from "@/lib/busy";
import { playerState } from "@/lib/player";

/**
 * Обновление веб-части по воздуху (iPhone и Android).
 *
 * В сборку зашит веб-бандл (dist); новый бандл — тот же dist архивом в бакете
 * (scripts/ota-publish.py). Приложение тихо проверяет манифест, качает архив
 * плагином @capgo/capacitor-updater (он проверяет sha256 и хранит бандлы), а
 * применяет его само — в самом начале следующего холодного запуска, до
 * отрисовки (otaBoot). Не при уходе в фон, как предлагает плагин: перезагрузка
 * страницы в фоне оборвала бы звонок, музыку и загрузку файла.
 *
 * Безопасность:
 * - бандл, которому нужна более новая нативная часть, не ставим (min_native
 *   в манифесте, по платформам — номера сборок у них разные);
 * - «жив» (notifyAppReady) бандл говорит после первой отрисовки React
 *   (событие hyax:ready из App): не дошёл до неё за 20 с — упал при загрузке
 *   или при отрисовке, — плагин возвращает прежний, а мы запоминаем версию
 *   как сломанную и больше её не ставим;
 * - новая сборка из магазина сама возвращает встроенный бандл
 *   (resetWhenUpdate), а старее встроенного бандл не ставим.
 *
 * Кроме запуска, скачанный бандл применяется на лету — тогда, когда это
 * никому не мешает (startOtaAutoApply): приложение ушло в фон или к
 * компьютеру давно не прикасались, и нет звонка, записи, загрузки, не играет
 * музыка или эфир (lib/busy, плеер). И по кнопке «Обновить сейчас» в профиле.
 *
 * Нативный код (плагины, расширение пушей, службы Android, capacitor.config)
 * так не обновляется — только новой сборкой.
 */

const BASE = "https://storage.yandexcloud.net/hyax-public/ota/";
/** Канал, зашитый в сборку: отладочные (VITE_OTA_CHANNEL=test) читают свой манифест. */
const BUILT_CHANNEL = (import.meta.env.VITE_OTA_CHANNEL as string | undefined) || "";
/** Тестовый канал на телефоне выбирается в профиле. */
const TEST_CHANNEL_KEY = "hyax:ota-test-channel";
let mobileChannelRevision = 0;
const manifestUrl = (channel: string) => `${BASE}${channel ? `manifest-${channel}` : "manifest"}.json`;

/** Версия этого бандла — так он зовётся у плагина и в манифесте. */
export const BUNDLE_VERSION = `${APP_VERSION}-${APP_BUILD}`;

const PENDING_KEY = "hyax:ota-pending";
const FAILED_KEY = "hyax:ota-failed";
const BUILTIN_KEY = "hyax:ota-builtin";
const CHECKED_KEY = "hyax:ota-checked";
/** Проверять не чаще раза в 20 минут (запуск, возврат в приложение). */
const CHECK_EVERY = 20 * 60 * 1000;

interface Manifest {
  /** Версия бандла: «1.1.34-735» (APP_VERSION-APP_BUILD). */
  version: string;
  /** Номер сборки бандла (число коммитов). */
  build: number;
  url: string;
  sha256: string;
  /** Нижняя нативная сборка по платформам: CFBundleVersion / versionCode;
   *  desktop — встроенная сборка установщика (смотрит electron/ota.cjs). */
  min_native?: { ios?: number; android?: number; desktop?: number };
}

/** Скачан и ждёт запуска: build — по нему узнаём, что переключились (у
 *  встроенного бандла id «builtin»), tried — уже пробовали переключиться. */
interface Pending { id: string; version: string; build: number; sha256?: string; channel?: string; tried?: boolean }

/** Читает ли устройство тестовый канал. Решает флажок, если его трогали:
 *  бандлы тестового канала собраны с зашитым «test», и без этого телефон,
 *  раз взявший такой бандл, уже не вернулся бы в общий канал. Не трогали —
 *  как зашито в сборку (отладочные — тестовый). */
export const otaTestChannel = () => {
  const flag = read<boolean>(TEST_CHANNEL_KEY);
  return typeof flag === "boolean" ? flag : BUILT_CHANNEL === "test";
};

/** Сборка с зашитым тестовым каналом (VITE_OTA_CHANNEL=test): для фич только в тестовой OTA. */
export const isTestOtaBundle = () => BUILT_CHANNEL === "test";

/** Аварийный откат OTA на предыдущий/встроенный бандл при падении экрана. */
export async function rollbackOtaOnCrash(): Promise<boolean> {
  const desktop = (window as { electronAPI?: { otaRollback?: () => Promise<boolean> } }).electronAPI;
  if (desktop?.otaRollback) {
    // Старые оболочки Electron делают win.reload() текущего URL: возвращаем путь в корень,
    // чтобы старый бандл с относительным base './' не словил белый экран на вложенном маршруте.
    try { if (location.pathname !== "/") history.replaceState(null, "", "/"); } catch { /* ignore */ }
    try { return await desktop.otaRollback(); } catch { return false; }
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const cur = await CapacitorUpdater.current();
      if (cur?.bundle?.id && cur.bundle.id !== "builtin") {
        const prev = read<string[]>(FAILED_KEY) || [];
        if (!prev.includes(BUNDLE_VERSION)) {
          try { localStorage.setItem(FAILED_KEY, JSON.stringify([...prev, BUNDLE_VERSION].slice(-10))); } catch {}
        }
        await CapacitorUpdater.reset();
        return true;
      }
    } catch { /* ignore */ }
  }
  return false;
}
/** Флажок «Тестовый канал обновлений»: сразу проверить. Выключили — при
 *  проверке вернётся общий бандл, даже если он старее тестового. */
export async function setOtaTestChannel(on: boolean): Promise<OtaCheckResult> {
  const desktop = desktopOta();
  if (desktop?.otaSetTestChannel) {
    const result = await desktop.otaSetTestChannel(on).catch(() => null);
    return result || { ok: false, pending: await otaPending(), test: await otaReadTestChannel() };
  }
  if (otaTestChannel() !== on) {
    mobileChannelRevision++;
    write(PENDING_KEY, null);
  }
  write(TEST_CHANNEL_KEY, on);
  applog.info(`ota: тестовый канал ${on ? "включён" : "выключен"}`);
  return otaCheckNow();
}

const read = <T,>(key: string): T | null => {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : null; } catch { return null; }
};
const write = (key: string, value: unknown) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* приватный режим — переживём */ }
};

/** Только приложение на телефоне с плагином; десктоп — своим установщиком.
 *  Сборке из Google Play веб по воздуху тоже можно: правила Play запрещают
 *  догружать исполняемый код (dex, so), а для JavaScript в WebView делают
 *  исключение. Нельзя там другое — предлагать APK в обход магазина
 *  (lib/updateCheck, PLAY_BUILD). */
export const otaEnabled = () =>
  Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("CapacitorUpdater");

/**
 * Начало запуска: подтвердить плагину, что бандл жив, и, если скачан новый,
 * переключиться на него. true — сейчас будет перезагрузка, рисовать не нужно.
 */
export async function otaBoot(): Promise<boolean> {
  // Компьютер: бандл выбирает main-процесс (electron/ota.cjs) — ему только
  // сказать «жив», когда интерфейс отрисовался.
  const desktop = (window as { electronAPI?: { otaReady?: () => void } }).electronAPI;
  if (desktop?.otaReady) window.addEventListener("hyax:ready", () => desktop.otaReady!(), { once: true });
  if (!otaEnabled()) return false;
  // Бандл жив — когда интерфейс отрисовался; без этого плагин откатит его.
  window.addEventListener("hyax:ready", () => { void CapacitorUpdater.notifyAppReady().catch(() => {}); }, { once: true });
  const pending = read<Pending>(PENDING_KEY);
  if (!pending) return false;
  if (pending.build === (parseInt(APP_BUILD, 10) || 0) && (pending.channel === undefined || pending.channel === BUILT_CHANNEL)) {
    write(PENDING_KEY, null);
    applog.info(`ota: работает ${BUNDLE_VERSION}`);
    return false;
  }
  if (pending.tried) {
    // Переключались, а запустился снова прежний — плагин откатил бандл.
    const failed = read<string[]>(FAILED_KEY) || [];
    write(FAILED_KEY, [...failed.filter((v) => v !== pending.version), pending.version].slice(-10));
    write(PENDING_KEY, null);
    applog.warn(`ota: ${pending.version} не запустился, остаёмся на ${BUNDLE_VERSION}`);
    return false;
  }
  return switchTo(pending);
}

/** Переключиться на скачанный бандл: страница перезагрузится в нём. */
async function switchTo(pending: Pending): Promise<boolean> {
  write(PENDING_KEY, { ...pending, tried: true });
  try {
    // После set/reset страница перезагружается и промис не вернётся; если за
    // 5 с перезагрузки не было — остаёмся на этом бандле, а не на белом экране.
    const switching = pending.id === "builtin" ? CapacitorUpdater.reset() : CapacitorUpdater.set({ id: pending.id });
    await Promise.race([switching, new Promise((_, fail) => window.setTimeout(() => fail(new Error("нет перезагрузки за 5 с")), 5000))]);
    return true;
  } catch (e) {
    write(PENDING_KEY, null);
    applog.warn(`ota: не переключился на ${pending.version}: ${(e as Error)?.message || e}`);
    return false;
  }
}

let nativeBuildCache: Promise<number> | null = null;
function nativeBuild(): Promise<number> {
  if (!nativeBuildCache) {
    nativeBuildCache = App.getInfo().then((i) => parseInt(i.build, 10) || 0).catch(() => 0);
  }
  return nativeBuildCache;
}

/** Номер сборки встроенного бандла этой нативной сборки: запоминаем, пока
 *  работаем на нём, — чтобы не поставить бандл старее того, что внутри. */
async function builtinBuild(native: number): Promise<number> {
  const cur = await CapacitorUpdater.current().catch(() => null);
  const saved = read<{ native: number; build: number }>(BUILTIN_KEY);
  if (cur?.bundle?.id === "builtin") {
    const build = parseInt(APP_BUILD, 10) || 0;
    if (saved?.native !== native || saved?.build !== build) write(BUILTIN_KEY, { native, build });
    return build;
  }
  return saved?.native === native ? saved.build : 0;
}

/** Манифест канала устройства. Тестовый канал берёт более новый из тестового
 *  и общего: в тестовом мог остаться старый бандл, а общий уже ушёл дальше. */
async function fetchManifest(): Promise<{ manifest: Manifest; channel: "" | "test" } | null> {
  if (!otaTestChannel()) {
    const main = await fetchManifestAt(manifestUrl(""));
    return main ? { manifest: main, channel: "" } : null;
  }
  const [test, main] = await Promise.all([fetchManifestAt(manifestUrl("test")), fetchManifestAt(manifestUrl(""))]);
  if (test && main) return test.build >= main.build ? { manifest: test, channel: "test" } : { manifest: main, channel: "" };
  if (test) return { manifest: test, channel: "test" };
  return main ? { manifest: main, channel: "" } : null;
}

async function fetchManifestAt(url: string): Promise<Manifest | null> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store", signal: ctl.signal });
    if (!res.ok) return null;
    const m = (await res.json()) as Manifest;
    const ok = m && typeof m.version === "string" && typeof m.build === "number"
      && typeof m.url === "string" && m.url.startsWith(BASE) && /^[0-9a-f]{64}$/.test(m.sha256 || "");
    return ok ? m : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

let checking: { revision: number; result: Promise<boolean> } | undefined;

/** Есть ли новый бандл — скачать; применится при следующем запуске. */
export function otaCheck(force = false): Promise<boolean> {
  if (!otaEnabled()) return Promise.resolve(false);
  const revision = mobileChannelRevision;
  if (checking?.revision === revision) return checking.result;
  const last = read<number>(CHECKED_KEY) || 0;
  if (!force && Date.now() - last < CHECK_EVERY) return Promise.resolve(true);

  const result = (async () => {
    try {
      write(CHECKED_KEY, Date.now());
      const picked = await fetchManifest();
      if (!picked || revision !== mobileChannelRevision) return false;
      const { manifest: m, channel: targetChannel } = picked;
      const channelMismatch = targetChannel !== BUILT_CHANNEL;
      if ((!channelMismatch && m.version === BUNDLE_VERSION) || (read<string[]>(FAILED_KEY) || []).includes(m.version)) return true;
      const platform = Capacitor.getPlatform() as "ios" | "android";
      const native = await nativeBuild();
      const need = m.min_native?.[platform] || 0;
      if (!native || native < need) {
        applog.info(`ota: ${m.version} ждёт сборку ${need}, у нас ${native}`);
        return true;
      }
      const builtin = await builtinBuild(native);
      if (revision !== mobileChannelRevision) return false;
      if (m.build < builtin || (m.build === builtin && !channelMismatch)) {
        const running = parseInt(APP_BUILD, 10) || 0;
        if (running > builtin && running > m.build && read<Pending>(PENDING_KEY)?.id !== "builtin") {
          write(PENDING_KEY, { id: "builtin", version: m.version, build: builtin });
          window.dispatchEvent(new Event("hyax:ota-pending"));
          applog.info(`ota: манифест откатили — при следующем запуске встроенный бандл ${builtin}`);
        }
        return true;
      }
      const prevPending = read<Pending>(PENDING_KEY);
      if (prevPending?.version === m.version && (!prevPending.sha256 || prevPending.sha256 === m.sha256)) return true;
      const have = (await CapacitorUpdater.list().catch(() => ({ bundles: [] }))).bundles
        .find((b) => b.version === m.version && b.checksum === m.sha256 && b.status !== "error" && b.status !== "deleted");
      if (revision !== mobileChannelRevision) return false;
      const bundle = have || await CapacitorUpdater.download({ url: m.url, version: m.version, checksum: m.sha256 });
      if (revision !== mobileChannelRevision) return false;
      write(PENDING_KEY, { id: bundle.id, version: m.version, build: m.build, sha256: m.sha256, channel: targetChannel });
      applog.info(`ota: скачан ${m.version}`);
      window.dispatchEvent(new Event("hyax:ota-pending"));
      return true;
    } catch (error) {
      applog.warn(`ota: проверка не удалась: ${(error as Error)?.message || error}`);
      return false;
    } finally {
      if (checking?.revision === revision) checking = undefined;
    }
  })();
  checking = { revision, result };
  return result;
}

/** Проверять после каждого запуска и при возврате в приложение (не чаще
 *  раза в 20 минут). */
export function startOtaChecks() {
  if (!otaEnabled()) return;
  window.setTimeout(() => void otaCheck(true), 8000);
  void App.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) return;
    // В @capgo/capacitor-updater 7.x на iOS возврат из фона запускает
    // sendReadyToJs() с 20-секундным семафором — подтверждаем готовность сразу.
    if (Capacitor.getPlatform() === "ios") {
      void CapacitorUpdater.notifyAppReady().catch(() => {});
    }
    void otaCheck();
  });
}

let otaInfoCache: Promise<{ ota: boolean; native: string } | null> | null = null;

/** Для строки версии в профиле: работаем ли на бандле, пришедшем по воздуху. */
export function otaInfo(): Promise<{ ota: boolean; native: string } | null> {
  const desktop = (window as { electronAPI?: { otaInfo?: () => Promise<{ ota: boolean; builtinBuild: number } | null> } }).electronAPI;
  if (desktop?.otaInfo) {
    return desktop.otaInfo().then((i) => (i ? { ota: i.ota, native: String(i.builtinBuild) } : null)).catch(() => null);
  }
  if (!otaEnabled()) return Promise.resolve(null);
  if (!otaInfoCache) {
    otaInfoCache = Promise.all([CapacitorUpdater.current(), App.getInfo()])
      .then(([cur, info]) => ({ ota: cur.bundle.id !== "builtin", native: info.build }))
      .catch(() => {
        otaInfoCache = null;
        return null;
      });
  }
  return otaInfoCache;
}

// ---- Применить на лету ----

type OtaCheckResult = { ok: boolean; pending: boolean; test: boolean; needsDesktopUpdate?: boolean };
type DesktopOta = {
  otaInfo?: () => Promise<{ ota: boolean; pending?: boolean; builtinBuild: number; test?: boolean } | null>;
  otaApply?: () => Promise<boolean>;
  otaCheck?: () => Promise<OtaCheckResult | null>;
  otaSetTestChannel?: (on: boolean) => Promise<OtaCheckResult | null>;
};
const desktopOta = () => (window as { electronAPI?: DesktopOta }).electronAPI;

export const canChooseOtaChannel = () => otaEnabled() || !!desktopOta()?.otaSetTestChannel;

export async function otaReadTestChannel() {
  const desktop = desktopOta();
  return desktop?.otaSetTestChannel ? !!(await desktop.otaInfo?.().catch(() => null))?.test : otaTestChannel();
}

export async function otaCheckNow(): Promise<OtaCheckResult> {
  const desktop = desktopOta();
  if (desktop?.otaCheck) {
    const result = await desktop.otaCheck().catch(() => null);
    return result || { ok: false, pending: await otaPending(), test: await otaReadTestChannel() };
  }
  if (desktop?.otaInfo) {
    const pending = await otaPending();
    if (pending) return { ok: true, pending, test: false };
    // В установщиках до 1.1.44 нет IPC для принудительной проверки OTA.
    // app:// не может читать S3-манифест через fetch из-за CORS, поэтому
    // используем уже встроенную в оболочку проверку установщика.
    const legacy = desktop as DesktopOta & {
      checkUpdate?: () => Promise<{ ok: boolean; version?: string | null }>;
      appVersion?: () => Promise<string>;
    };
    if (!legacy.checkUpdate) return { ok: false, pending: false, test: false };
    const result = await legacy.checkUpdate().catch(() => null);
    const installed = await legacy.appVersion?.().catch(() => APP_VERSION) || APP_VERSION;
    const latest = result?.version || installed;
    const versionParts = (version: string) => version.split(".").map((part) => Number(part) || 0);
    const currentParts = versionParts(installed);
    const latestParts = versionParts(latest);
    const needsDesktopUpdate = latestParts.some((part, index) => part > (currentParts[index] || 0)
      && latestParts.slice(0, index).every((previous, i) => previous === (currentParts[i] || 0)));
    return {
      ok: !!result?.ok, pending: false, test: false, needsDesktopUpdate,
    };
  }
  const ok = await otaCheck(true);
  return { ok, pending: await otaPending(), test: otaTestChannel() };
}

/** Скачан ли новый бандл, который ещё не применён. */
export async function otaPending(): Promise<boolean> {
  const d = desktopOta();
  if (d?.otaApply && d.otaInfo) return !!(await d.otaInfo().catch(() => null))?.pending;
  if (!otaEnabled()) return false;
  const p = read<Pending>(PENDING_KEY);
  return !!p && !p.tried && p.build !== (parseInt(APP_BUILD, 10) || 0);
}

/** Сейчас перезагрузка интерфейса никому не помешает. */
export function otaSafeNow(): boolean {
  if (isBusy()) return false;
  const p = playerState();
  return !p.playing && !p.live;
}

/** Применить скачанный бандл сейчас (кнопка в профиле или безопасный момент). */
export async function otaApplyNow(why: string): Promise<boolean> {
  if (!(await otaPending())) return false;
  applog.info(`ota: применяю на лету (${why})`);
  rememberRoute();
  const d = desktopOta();
  if (d?.otaApply) {
    // Уже установленные оболочки Electron вызывают win.reload() текущего URL: сбрасываем
    // путь на '/', а после перезагрузки otaRestoreRoute() вернёт сохранённый экран.
    try { if (location.pathname !== "/") history.replaceState(null, "", "/"); } catch { /* ignore */ }
    return d.otaApply().catch(() => false);
  }
  const p = read<Pending>(PENDING_KEY);
  return p ? switchTo(p) : false;
}

/**
 * Перезагрузка «на лету» возвращает на тот же экран. Без этого приложение
 * после обновления в фоне открывалось списком чатов, и в день с несколькими
 * сборками подряд это выглядело как «постоянно выкидывает в список из любого
 * меню» (баг-репорт a561358d). Путь — в localStorage перед переключением,
 * при старте (main.tsx, до монтирования роутера) — history.replaceState на
 * него; открытый чат экран чатов кладёт в состояние маршрута сам
 * (setOtaRestoreState → location.state.chatId, как при переходе по ссылке).
 */
const RESTORE_KEY = "hyax:ota-restore";
type Restore = { path: string; state: unknown; at: number };
let restoreProvider: (() => unknown) | null = null;
export const setOtaRestoreState = (fn: (() => unknown) | null) => { restoreProvider = fn; };
function rememberRoute() {
  try {
    const state = restoreProvider?.() ?? null;
    write(RESTORE_KEY, { path: location.pathname + location.search, state, at: Date.now() } satisfies Restore);
  } catch { /* не страшно — откроется список */ }
}
export function otaRestoreRoute() {
  const r = read<Restore>(RESTORE_KEY);
  if (!r) return;
  write(RESTORE_KEY, null);
  // Старая запись (перезагрузка не состоялась) или уже открыта глубокая ссылка — не трогаем.
  if (Date.now() - r.at > 2 * 60 * 1000) return;
  if (location.pathname !== "/" && location.pathname !== "/chat") return;
  if (!r.path || r.path === "/" || r.path.startsWith("/auth")) return;
  try {
    // react-router держит состояние маршрута в history.state.usr.
    history.replaceState({ usr: r.state ?? null, key: "ota-restore", idx: 0 }, "", r.path);
    applog.info(`ota: вернулись на ${r.path}`);
  } catch { /* останемся на списке */ }
}

/** Через сколько в фоне применять при возвращении (если в фоне не успели). */
const AWAY_MS = 3 * 60 * 1000;
/** Компьютер: сколько окно должно простоять без касаний. */
const IDLE_MS = 10 * 60 * 1000;
/** Сколько быть в фоне, прежде чем применять там. */
const HIDDEN_APPLY_MS = 20 * 1000;
/** Минимальный промежуток между применениями «на лету». */
const APPLY_GAP_MS = 12 * 60 * 60 * 1000;
const LAST_APPLY_KEY = "hyax:ota-last-apply";

/**
 * Применять на лету в безопасный момент: приложение ушло в фон (через пару
 * секунд, пока страница ещё жива) или вернулось после долгого фона — тогда
 * перезагрузка выглядит как обычный запуск; на компьютере — окно 10 минут
 * без касаний. Всегда — только если ничего не идёт (otaSafeNow).
 */
export function startOtaAutoApply() {
  const d = desktopOta();
  if (!otaEnabled() && !d?.otaApply) return;
  let lastTouch = Date.now();
  let hiddenAt = 0;
  const touch = () => { lastTouch = Date.now(); };
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, touch, { passive: true, capture: true });
  // «На лету» — не чаще раза в 12 часов: несколько сборок за день применяются
  // не каждая по очереди, а последняя (каждая — полный бандл), остальное
  // дождётся холодного старта. Иначе экран перезагружался при каждом
  // переключении приложений (баг-репорт a561358d).
  const tryApply = async (why: string) => {
    if (!otaSafeNow() || !(await otaPending())) return;
    const last = read<number>(LAST_APPLY_KEY) || 0;
    if (Date.now() - last < APPLY_GAP_MS) { applog.info(`ota: есть обновление, но на лету применяли недавно — дождётся запуска (${why})`); return; }
    if (await otaApplyNow(why)) write(LAST_APPLY_KEY, Date.now());
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      // 20 с, а не полторы: быстрое переключение между приложениями не повод перезагружаться.
      window.setTimeout(() => { if (document.visibilityState === "hidden") void tryApply("в фоне"); }, HIDDEN_APPLY_MS);
    } else {
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      if (away >= AWAY_MS) void tryApply("после фона");
    }
  });
  if (d?.otaApply) {
    window.setInterval(() => {
      if (Date.now() - lastTouch >= IDLE_MS) void tryApply("простой");
    }, 60 * 1000);
  }
}
