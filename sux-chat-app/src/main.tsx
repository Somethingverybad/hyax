// Первым — недостающее в старых WebView (Huawei, iOS 15): см. lib/polyfills.ts.
import { getLang, loadLang } from "./lib/i18n";
import "./lib/polyfills";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import RootBoundary from "./components/RootBoundary";
import "./index.css";
import { initAccounts } from "./lib/accounts";
import { initTheme } from "./lib/theme";
import { initAppIcon } from "./lib/appIcon";
import { applyNavAnimAttr } from "./lib/navAnim";
import { applyDesktopGlassTransparency } from "./lib/desktopGlass";
import { installAppLog, applog } from "./lib/applog";
import { installBugHotkey } from "./lib/bugHotkey";
import { installCrashGuard } from "./lib/crashGuard";
import { installNativePaste } from "./lib/nativePaste";
import { warmImages } from "./lib/imageCache";
import { warmTgs } from "./lib/tgsPlayer";
import { initOfflinePacksSync } from "./lib/offlinePacks";
import { installErrorSound } from "./lib/errorSound";
import { installAudioSessionCaptureGuard } from "./lib/sfx";
import { otaBoot, otaRestoreRoute, startOtaAutoApply, startOtaChecks } from "./lib/ota";
import { initPerf, schedulePerfProbe } from "./lib/perf";
import { reloadOnceForStaleChunk } from "./lib/chunkReload";
// Мини-плеер и кнопки плеера в оболочке компьютера (electron/playerWidget.cjs).
import "./lib/desktopPlayer";
// Единый слушатель состояния автообновления десктопа (electron-updater).
import "./lib/desktopUpdater";
// Android: музыка и эфир при заблокированном экране (MediaPlaybackService.java).
import "./lib/nativeMedia";

// Лог баг-репортов — с самого старта, чтобы поймать и ошибки инициализации.
installAppLog();
// Ctrl/⌘+Shift+B на компьютере — отправить лог, даже если интерфейс сломан (lib/bugHotkey).
installBugHotkey();
// Устаревший lazy-чанк на открытой вкладке после выкладки новой версии — перезагружаемся вместо падения.
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  reloadOnceForStaleChunk();
});
// Упали целиком — при следующем запуске предложим отправить журнал того запуска (lib/crashGuard).
installCrashGuard();
// Картинки из клавиатуры Android (буфер Gboard) — во вставку поля (lib/nativePaste).
installNativePaste();
// Эмодзи Noto, свои эмодзи, стикеры и сохранённые кадры .tgs — из IndexedDB в память одним
// запросом, пока встаёт интерфейс: лента и панель покажут их сразу на первом кадре без сети.
void warmImages("/media/noto/").then((n) => { if (n) applog.info(`noto warm ${n}`); });
void warmImages("/media/emoji/").then((n) => { if (n) applog.info(`emoji warm ${n}`); });
void warmImages("/media/stickers/").then((n) => { if (n) applog.info(`stickers warm ${n}`); });
void warmImages("/__tgs_poster__/").then((n) => { if (n) applog.info(`tgs posters warm ${n}`); });
void warmTgs().then((n) => { if (n) applog.info(`tgs warm ${n}`); });
// Сообщения об ошибке — с коротким сигналом (lib/errorSound).
installErrorSound();
installAudioSessionCaptureGuard();
// Подхватываем сохранённые аккаунты и переносим старую одноаккаунтную сессию до чтения кэша.
initAccounts();
// Гидратация кэша наборов стикеров/эмодзи — после initAccounts, чтобы знать активный userId.
initOfflinePacksSync();
// Тему ставим до первой отрисовки: иначе светлая тема моргнёт тёмным кадром.
initTheme();
initAppIcon();
// «Без анимации» (lib/navAnim) — до первого кадра, чтобы не сыграл и первый переход.
applyNavAnimAttr();
initPerf();
// Прозрачность правого меню и стекла на компьютере (lib/desktopGlass).
const electronWindowGlass = window.electronAPI?.windowGlass;
if (electronWindowGlass === "native" || electronWindowGlass === "css") {
  document.documentElement.dataset.windowGlass = electronWindowGlass;
}
applyDesktopGlassTransparency();
// Android: без проверки орфографии WebView во всех полях (атрибут наследуется).
// Тап по слову, которое она подчеркнула, открывал её меню («отослать / Add to
// dictionary / Delete») отдельным окном с фокусом — и Android прятал
// клавиатуру посреди правки слова (баг-репорт dcc0a1f3). Подсказки и
// исправления на Android даёт сама клавиатура, они остаются.
if (/Android/i.test(navigator.userAgent)) document.documentElement.setAttribute("spellcheck", "false");

// Обновление по воздуху (lib/ota.ts): скачан новый бандл — переключаемся на
// него до отрисовки, тогда этот не рисуем. Переключение не случилось — рисуем;
// и если страница почему-то не перезагрузилась за 5 с — тоже.
let rendered = false;
const render = () => {
  if (rendered) return;
  rendered = true;
  otaRestoreRoute(); // перезагрузились ради обновления — на тот же экран
  createRoot(document.getElementById("root")!).render(<RootBoundary><App /></RootBoundary>);
  startOtaChecks();
  startOtaAutoApply();
  schedulePerfProbe();
};
// Словарь выбранного языка — параллельно с проверкой OTA, до первого кадра.
const langReady = loadLang(getLang()).catch(() => {});
otaBoot().then((switching) => { if (switching) window.setTimeout(render, 5000); else void langReady.then(render); }, () => void langReady.then(render));

// Высота приложения. CSS-переменную читают .h-screen/.min-h-screen (см.
// index.css). Берём её из visualViewport, а не из dvh: при открытии клавиатуры
// dvh обновляется с задержкой, и поле ввода заметно отставало от клавиатуры.
// Chromium ≥ 108 понимает interactive-widget=resizes-content (index.html): под
// клавиатуру ужимается сама раскладка (innerHeight), и визуальный viewport не
// может быть законно меньше неё. А Chrome 155 в кадре открытия клавиатуры
// отдаёт visualViewport ужатым дважды (820 → 216 при клавиатуре 302, окно при
// этом 518): раскладка на кадр схлопывалась до 216, панель ввода прыгала к
// шапке и возвращалась (баг-репорты 94e2ce74, 48cbe2cd, b14f37af). Поэтому на
// таких Chromium берём не меньше innerHeight. Старый Chromium (Huawei, 92)
// раскладку не ужимает — там по-прежнему visualViewport.
const RESIZES_CONTENT = (() => {
  const m = /Chrome\/(\d+)/.exec(navigator.userAgent);
  return !!m && parseInt(m[1], 10) >= 108;
})();

function syncAppHeight() {
  const vv = window.visualViewport;
  let visible = vv ? vv.height : window.innerHeight;
  if (RESIZES_CONTENT) visible = Math.max(visible, window.innerHeight);
  // Вырезы теперь отводят сами экраны (см. .pad-safe-* в index.css), поэтому
  // приложению достаётся вся видимая область без вычитаний.
  const h = Math.max(visible, 200);
  document.documentElement.style.setProperty("--app-height", `${Math.round(h)}px`);
}

syncAppHeight();
window.visualViewport?.addEventListener("resize", syncAppHeight);
window.visualViewport?.addEventListener("scroll", syncAppHeight);
window.addEventListener("resize", syncAppHeight);
// Поворот экрана: WKWebView шлёт resize раньше, чем обновит размеры viewport,
// и высота приложения оставалась от прежней ориентации — раскладка не
// возвращалась после поворота обратно. Перемеряем ещё несколько раз, пока
// система доводит размеры.
window.addEventListener("orientationchange", () => {
  for (const ms of [0, 120, 350, 700]) window.setTimeout(syncAppHeight, ms);
});

// При фокусе на поле браузер сам не всегда доводит его до видимой зоны —
// особенно когда высота меняется вместе с клавиатурой. Досматриваем вручную.
document.addEventListener(
  "focusin",
  (e) => {
    const el = e.target as HTMLElement;
    if (!el || !el.matches?.("input, textarea")) return;
    // В Electron нет экранной клавиатуры. Центрирование нижнего поля
    // прокручивало и внешнюю рамку под заголовок macOS.
    if (window.electronAPI) return;
    setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 250);
  },
  true,
);

// Клавиатура: двигаем интерфейс синхронно с ней. События приходят до начала
// анимации и несут её высоту и длительность, поэтому панель ввода едет вместе
// с клавиатурой, а не догоняет её рывком после ресайза WebView.
import { Keyboard, KeyboardResize } from "@capacitor/keyboard";
import { App as CapApp } from "@capacitor/app";
import { Capacitor as Cap, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { screenBelowWebView, watchSafeArea, imeOverlap, onInsetsChange, refreshSafeArea, webViewHeight } from "./lib/safeArea";

// Помечаем скрытое/фоновое состояние, чтобы CSS мог поставить анимации на паузу и не греть телефон.
let nativeInactive = false;
const syncAppHidden = () => {
  document.documentElement.classList.toggle("app-hidden", document.visibilityState === "hidden" || nativeInactive);
};
syncAppHidden();
document.addEventListener("visibilitychange", syncAppHidden);
if (Cap.isNativePlatform()) {
  void CapApp.addListener("appStateChange", ({ isActive }) => {
    nativeInactive = !isActive;
    syncAppHidden();
  }).catch(() => {});
}

watchSafeArea();

if (Cap.isNativePlatform()) {
  const root = document.documentElement;

  if (Cap.getPlatform() === "android") {
    // Плагинный KeyboardResize.Native выключен: он ужимал WebView поверх
    // системного ресайза, и получался двойной сдвиг — интерфейс улетал вверх, а
    // между панелью ввода и клавиатурой зияла пустота.
    //
    // А вот сам системный ресайз (windowSoftInputMode=adjustResize) от прошивки
    // к прошивке разный, и предсказать его нельзя. На одном телефоне окно во
    // весь экран под клавиатуру не ужимается вовсе — измеряли: клавиатура
    // открыта, а visualViewport остаётся 762px. На другом ужимается, и тогда
    // сдвигать панель ввода второй раз нельзя. Поэтому здесь ничего не
    // предполагаем: сколько поднимать, решает измеренное перекрытие (ниже).
    Keyboard.setResizeMode({ mode: KeyboardResize.None }).catch(() => {});
  }

  // Насколько поднять панель ввода над клавиатурой.
  //
  // Считаем в координатах РАСКЛАДКИ, а не экрана, и только то, что раскладка не
  // отработала сама. Ключ к универсальности: под клавиатуру страницу ужимают
  // три разные силы, и на каждом телефоне работает своя комбинация — система
  // ужимает окно, браузер ужимает visualViewport (а за ним --app-height, см.
  // syncAppHeight выше), либо не происходит ни того ни другого. Считать «на
  // сколько поднять» по высоте клавиатуры значит молча предположить, что не
  // сработала ни одна из них, — и на Xiaomi это давало двойной сдвиг: панель
  // ввода зависала на высоту клавиатуры выше неё.
  //
  // Поэтому находим верхнюю кромку клавиатуры в координатах раскладки и
  // сдвигаем ровно на то, насколько низ видимой области её перекрывает. Когда
  // страница ужалась сама — разность нулевая и двигать нечего; когда не
  // ужалась — разность равна высоте клавиатуры. Одна формула на все случаи.
  let keyboardHeight = 0;
  // Кадр клавиатуры приходит из своего плагина KeyboardSync (iOS, Android 11+)
  // — тогда штатный путь ниже только пишет лог.
  let nativeSync = false;
  let lastOffset = -1;
  let lastTrace = "";

  const keyboardOffset = () => {
    const visible = window.visualViewport?.height ?? window.innerHeight;
    // Перекрытие клавиатуры с WebView. На Android 11+ это измерение
    // (см. InsetsPlugin.java), иначе — расчёт: высота от плагина считается от
    // низа экрана, а под WebView остаётся полоса навигации.
    const measured = imeOverlap();
    const overlap = measured >= 0
      ? measured
      : Math.max(0, keyboardHeight - screenBelowWebView());
    // Кромку считаем от высоты WebView, а не от innerHeight: с
    // interactive-widget=resizes-content раскладка ужимается под клавиатуру,
    // а перекрытие измерено нативно от полной высоты WebView.
    const webH = webViewHeight();
    const keyboardTop = (webH > 0 ? webH : window.innerHeight) - overlap;
    const offset = Math.max(0, visible - keyboardTop);
    // Телеметрия для баг-репорта: по этим числам видно, какая из трёх сил
    // ужала страницу и почему панель встала туда, куда встала. vvTop —
    // панорама визуального viewport (на vivo уносила интерфейс). Пишем только
    // при изменении, чтобы не засорять лог.
    const vvTop = Math.round(window.visualViewport?.offsetTop ?? 0);
    const appH = root.style.getPropertyValue("--app-height") || "css";
    const trace = `kb vv=${Math.round(visible)} vvTop=${vvTop} inner=${window.innerHeight} webH=${webH > 0 ? Math.round(webH) : "n/a"} ime=${measured >= 0 ? Math.round(measured) : "n/a"} kbH=${Math.round(keyboardHeight)} below=${Math.round(screenBelowWebView())} app=${appH} → ${Math.round(offset)}`;
    if (trace !== lastTrace) { lastTrace = trace; applog.info(trace); }
    return offset;
  };

  // Панорама визуального viewport — компенсируем сдвигом корня (см. index.css)
  // СИНХРОННО, в обработчике события, а не через стабилизатор: это чистое
  // измерение, ждать тут нечего, а каждые 60 мс ожидания — кадры, в которых
  // Chrome уже увёз содержимое вверх, а корень ещё не сдвинут. На Redmi
  // панорама 0→173 занимала ~100 мс, и панель проваливалась на эти 173 px,
  // пока стабилизатор не догонял.
  let lastPan = -1;
  const syncPan = () => {
    const top = Math.round(window.visualViewport?.offsetTop ?? 0);
    if (top === lastPan) return;
    lastPan = top;
    root.style.setProperty("--vv-top", `${top}px`);
  };


  const applyKeyboardOffset = () => {
    const offset = Math.round(keyboardOffset());
    // Отступ под полосу навигации, пока клавиатура открыта, не нужен: полоса за
    // ней. Иначе внутри панели ввода оставалась пустая полка в её высоту.
    const keyboardUp = keyboardHeight > 0 || offset > 0 || (window.visualViewport?.height ?? window.innerHeight) < window.innerHeight - 40;
    if (nativeSync) return; // кадр клавиатуры ведёт KeyboardSync (ниже)
    root.style.setProperty("--kb-sab", keyboardUp ? "0px" : "var(--sab)");
    syncPan();
    if (offset === lastOffset) return;
    lastOffset = offset;
    // Событие — ДО изменения --kb-height: лента должна успеть замерить, где
    // она стоит сейчас, пока отступ под клавиатуру ещё прежний. Раньше замер
    // брался из последнего события прокрутки, и если с тех пор пришли новые
    // сообщения, лента прыгала на разницу (в баг-репорте — на 393 px).
    window.dispatchEvent(new CustomEvent("hyax:keyboard", { detail: { height: offset, duration: 250 } }));
    root.style.setProperty("--kb-height", `${offset}px`);
  };

  // После show/hide значения приходят вразнобой: сначала может прийти
  // перекрытие, и только потом ужаться viewport — мгновенный расчёт в этот
  // момент даёт полный сдвиг, который через кадр надо откатывать (панель
  // «отлетает» и возвращается). Поэтому не верим одиночному замеру: опрашиваем
  // каждые 60 мс и применяем значение, только когда два замера подряд совпали.
  // По истечении окна применяем последнее — на прошивках, где ничего не
  // меняется после первого кадра, это ровно тот же результат.
  // Viewport на момент keyboardWillShow: пока он не изменился, состояние
  // «клавиатура открывается» ещё не отражено в раскладке, и формула даёт
  // ложный полный сдвиг. На vivo нативное перекрытие приходит раньше, чем
  // Chrome ужимает viewport, — и панель подпрыгивала на высоту клавиатуры,
  // а через кадр опускалась. Положительный сдвиг применяем, только когда
  // viewport (высота или панорама) сдвинулся с исходного — либо когда окно
  // ожидания истекло: есть прошивки, где он не меняется вовсе.
  let vvAtShow = -1;
  let vvTopAtShow = -1;
  const viewportMoved = () => {
    const vv = Math.round(window.visualViewport?.height ?? window.innerHeight);
    const top = Math.round(window.visualViewport?.offsetTop ?? 0);
    return vvAtShow < 0 || vv !== vvAtShow || top !== vvTopAtShow;
  };
  const MAX_TICKS = 14; // 14 × 60 мс ≈ 840 мс — дольше любой анимации клавиатуры

  // iOS: вся осторожность выше там не нужна и вредна. Режим ресайза выключен,
  // viewport под клавиатуру не меняется НИКОГДА, сдвиг всегда равен высоте
  // клавиатуры из keyboardWillShow. Правило «ждём, пока viewport сдвинется»
  // (сделано под vivo) на iOS не выполнялось вовсе, и поле ввода уезжало по
  // таймауту — через ~840 мс после клавиатуры. Поэтому на iOS применяем сдвиг
  // сразу, в самом обработчике: переход 250 мс стартует вместе с системной
  // анимацией клавиатуры.
  const isIOS = Cap.getPlatform() === "ios";

  let settleTimer: ReturnType<typeof setInterval> | null = null;
  const settle = () => {
    if (settleTimer) clearInterval(settleTimer);
    let prev = -1, ticks = 0;
    settleTimer = setInterval(() => {
      // Высоту приложения перемеряем здесь же: при открытии клавиатуры Chrome
      // на миг ужимает viewport дважды (895 → 256 при клавиатуре 319: системный
      // ресайз плюс свой), syncAppHeight ловил это значение по событию resize,
      // а обратного события до 575 не приходило — экран оставался в треть
      // высоты: панель ввода под шапкой, под ней пустота до клавиатуры
      // (баг-репорты 94e2ce74 и 48cbe2cd, Android 15, Chrome 155).
      syncAppHeight();
      const cur = Math.round(keyboardOffset());
      ticks += 1;
      const timedOut = ticks >= MAX_TICKS;
      // Нулевой сдвиг безопасен всегда; ненулевой — только по подтверждённому
      // viewport или по таймауту.
      const trustworthy = isIOS || cur === 0 || viewportMoved() || timedOut;
      if (trustworthy && (cur === prev || timedOut)) {
        applyKeyboardOffset();
        clearInterval(settleTimer!); settleTimer = null;
      }
      prev = cur;
    }, 60);
  };

  window.visualViewport?.addEventListener("resize", () => { syncPan(); settle(); });
  // Панорама приходит событием scroll визуального viewport, не resize.
  window.visualViewport?.addEventListener("scroll", () => { syncPan(); settle(); });
  // Инсеты приходят из нативного плагина асинхронно — пересчитываем по ответу.
  onInsetsChange(settle);

  // ── iOS: панель ввода едет вместе с клавиатурой ─────────────────────────
  // Кривые и длительности измерены по видео симулятора (кадры клавиатуры
  // iOS 26): системная анимация — пружина, и cubic-bezier её повторяет с
  // точностью до пикселя. Штатные 250 мс и «средняя» кривая давали панель,
  // которая стартовала поздно и приезжала раньше клавиатуры.
  //
  // Опоздание моста (событие доходит до JS через 2–4 кадра после старта
  // клавиатуры) снимаем отрицательной задержкой перехода: анимация стартует
  // «с середины», там, где клавиатура уже находится.
  //
  // Нижний отступ панели под home-индикатор здесь не обнуляется, как в
  // штатном пути: это меняло раскладку в нулевом кадре, и панель дёргалась.
  // Вместо этого подъём — на высоту клавиатуры минус этот отступ (--kb-lift):
  // итог тот же, но двигается только transform.
  const IOS_OPEN = { ms: 375, ease: "cubic-bezier(0.38, 0.8, 0.125, 1)" };
  const IOS_CLOSE = { ms: 425, ease: "cubic-bezier(0.3, 1, 0.3, 1)" };
  // Шторка стикеров «Мяты» встаёт ровно на место клавиатуры (ChatWindow, событие
  // hyax:sheet): подъём один на двоих. Пока клавиатура и шторка сменяют друг
  // друга, он не меняется — поле и лента не двигаются вовсе. Раньше это были две
  // встречные анимации, и поле скакало на каждом расхождении (6d87401b).
  let iosKb = 0, iosSheet = 0;
  const iosKeyboard = (d: { height: number; ts: number }) => {
    let h = Math.max(0, Math.round(d.height));
    // Клавиатура во весь экран не бывает: так выглядела пустая рамка от iOS
    // после выбора фото (баг-репорт 6776f3ae) — считаем, что клавиатуры нет.
    if (h >= window.innerHeight - 1) { applog.warn(`kbsync bogus h=${h} inner=${window.innerHeight}`); h = 0; }
    iosKb = h;
    iosLift(d.ts);
  };
  const iosLift = (ts: number) => {
    const d = { ts };
    // Клавиатура открыта из поиска внутри шторки — шторка целиком стоит над ней.
    const inSheet = iosSheet > 0 && !!document.activeElement?.closest?.(".mint-sticker-dock");
    const h = iosKb > 0 ? iosKb + (inSheet ? iosSheet : 0) : iosSheet;
    if (h === lastOffset) {
      // Подъём прежний, но клавиатура сменилась шторкой или наоборот — слушателям.
      window.dispatchEvent(new CustomEvent("hyax:keyboard", { detail: { height: h, kb: iosKb, duration: IOS_OPEN.ms, ease: IOS_OPEN.ease, ts, translate: true } }));
      return;
    }
    const a = h > Math.max(0, lastOffset) ? IOS_OPEN : IOS_CLOSE;
    const late = Math.min(Math.max(0, Date.now() - d.ts), a.ms - 16);
    lastOffset = h;
    keyboardHeight = h;
    applog.info(`kbsync h=${h} late=${Math.round(late)}ms${iosSheet ? ` kb=${iosKb} sheet=${iosSheet}` : ""}`);
    // Стиль — прямо на панели ввода и ленте, а не переменными на :root.
    // Переменная на корне наследуется всем деревом: браузер пересчитывал
    // стили всего документа со всеми сообщениями ленты, и первый кадр после
    // события рисовался 75–170 мс — панель стояла, пока клавиатура уезжала.
    const lift = `max(0px, calc(${h}px - var(--sab)))`;
    const tr = `transform ${a.ms}ms ${a.ease} ${-Math.round(late)}ms`;
    // Лента едет за клавиатурой тем же трансформом, что и панель ввода, —
    // внутри неё ничего не меняется (translate: true для ChatWindow). Раньше
    // лента отводила место отступом и прокручивалась на высоту клавиатуры, и
    // iOS на устройстве оставлял её слой с прежним размером: после закрытия
    // сообщения висели выше на высоту клавиатуры при верной геометрии, после
    // открытия лежали ниже и прыгали на первом символе (баг-репорты 8ce658e6,
    // 85c94555, 0311d654, 3f693d29; в симуляторе не воспроизводилось). Панель
    // ввода трансформом на устройстве стояла верно всегда.
    window.dispatchEvent(new CustomEvent("hyax:keyboard", { detail: { height: h, kb: iosKb, duration: a.ms, ease: a.ease, ts: d.ts, translate: true } }));
    document.querySelectorAll<HTMLElement>(".pad-safe-bottom, .kb-lift, .chat-scroll").forEach((el) => {
      el.style.transition = tr;
      el.style.transform = h ? `translateY(calc(-1 * ${lift}))` : "translateY(0)";
    });
  };
  if (isIOS) {
    const KeyboardSync = registerPlugin<{
      addListener(e: "change", cb: (d: { height: number; duration: number; curve: number; ts: number }) => void): Promise<PluginListenerHandle>;
    }>("KeyboardSync");
    // Сами кадры приходят окном-событием прямо из evaluateJavaScript (см.
    // KeyboardSyncPlugin.swift) — так быстрее, чем через слушатель плагина.
    // Подписка на слушатель нужна лишь как проверка, что плагин в сборке есть.
    window.addEventListener("hyax:kbframe", (e) => iosKeyboard((e as CustomEvent<{ height: number; ts: number }>).detail));
    KeyboardSync.addListener("change", () => {})
      .then(() => {
        nativeSync = true; root.style.setProperty("--kb-sab", "var(--sab)");
        root.dataset.kbSheet = "1";
        window.addEventListener("hyax:sheet", (e) => {
          iosSheet = Math.max(0, Math.round((e as CustomEvent<{ height: number }>).detail?.height || 0));
          iosLift(Date.now());
        });
      })
      .catch(() => { /* старая нативная сборка без плагина — остаётся штатный путь */ });
  }

  // ── Android 11+: панель ввода едет вместе с клавиатурой, как на iPhone ──
  // Раньше WebView ужимался под клавиатуру одним шагом: Android сразу отдаёт
  // итоговую высоту, и чат прыгал вверх за кадр, пока клавиатура выезжала
  // ещё ~285 мс. Теперь кадр приходит из KeyboardSync.java событием
  // hyax:kbframe: итоговое перекрытие WebView (px устройства), длительность и
  // кривая системной анимации (17 точек её интерполятора → CSS linear()).
  // WebView клавиатуру не видит и не ужимается — поле ввода, нижние шторки и
  // ленту поднимаем transform-ом, тем же набором, что на iOS. Поле вне них
  // (формы, поиск, мини-приложения) — режим «cut»: WebView ужимает натив в
  // конце анимации, когда место под клавиатурой и разрыв не виден.
  if (Cap.getPlatform() === "android") {
    const KeyboardSync = registerPlugin<{
      enable(): Promise<void>;
      setMode(o: { cut: boolean }): Promise<void>;
    }>("KeyboardSync");
    const LIFTED = ".pad-safe-bottom, .kb-lift";
    const LIFT_TARGETS = ".pad-safe-bottom, .kb-lift, .chat-scroll";
    // Кривая системы по умолчанию — SYNC_IME_INTERPOLATOR из InsetsController.
    const ANDROID_EASE = "cubic-bezier(0.2, 0, 0, 1)";
    const linearOk = typeof CSS !== "undefined" && !!CSS.supports?.("transition-timing-function", "linear(0, 1)");
    const easeOf = (pts?: number[] | null) =>
      linearOk && Array.isArray(pts) && pts.length >= 2
        ? `linear(${pts.map((v) => Math.round(v * 10000) / 10000).join(", ")})`
        : ANDROID_EASE;
    const cssPx = (px: number) => Math.round(px / (window.devicePixelRatio || 1));
    /** Сфокусированное поле — в поднимаемой панели (поле ввода чата, нижняя шторка)? */
    const fieldLifts = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return true;
      if (el.tagName === "IFRAME") return false;
      return !!el.closest(LIFTED);
    };
    let cutSent: boolean | null = null;
    /** Режим для натива: «cut» — WebView ужимается под открытую клавиатуру. */
    const syncMode = () => {
      const cut = !fieldLifts();
      if (cut !== cutSent) { cutSent = cut; void KeyboardSync.setMode({ cut }).catch(() => {}); }
      return cut;
    };
    let kbPx = 0;
    let lastLift = -1;
    const applyLift = (h: number, ms: number, ease: string, late: number) => {
      if (h === lastLift) return;
      lastLift = h;
      lastOffset = h;
      const lift = `max(0px, calc(${h}px - var(--sab)))`;
      const tr = ms > 0 ? `transform ${ms}ms ${ease} ${-Math.round(late)}ms` : "none";
      window.dispatchEvent(new CustomEvent("hyax:keyboard", { detail: { height: h, duration: ms, ease, ts: Date.now() - late, translate: true } }));
      // Скрытые экраны (слои вкладок, пул переписок — inert) не трогаем: их
      // слои незачем создавать и перерисовывать. Сдвиг с них снимаем.
      document.querySelectorAll<HTMLElement>(LIFT_TARGETS).forEach((el) => {
        const hidden = !!el.closest("[inert]");
        el.style.transition = hidden ? "none" : tr;
        el.style.transform = h && !hidden ? `translateY(calc(-1 * ${lift}))` : "translateY(0)";
      });
    };
    // Свои слои поднимаемым панелям — заранее, при фокусе на поле: иначе в
    // первом кадре подъёма браузер создавал слой и панель вкладок на кадр
    // пропадала (запись экрана Redmi, 25.10). Только видимым и небольшим:
    // слой ленты (тысячи строк) растеризуется ~150 мс, и всё это время
    // отрисовка стоит — подъём начинался с опозданием и рывком.
    // Один раз на открытие и только при фокусе: замер размеров при кадре
    // клавиатуры заставлял браузер пересчитать раскладку посреди старта
    // анимации — первая после запуска задача шла 72 мс, подъём опаздывал.
    let primed: HTMLElement[] | null = null;
    let unprimeTimer = 0;
    const prime = (on: boolean) => {
      window.clearTimeout(unprimeTimer);
      if (on && primed) return;
      if (!on) {
        primed?.forEach((el) => { el.style.willChange = ""; });
        primed = null;
        return;
      }
      primed = [];
      // Ленту не трогаем: её большой слой задерживал старт анимации на
      // композиторе на 3–5 кадров (запись экрана Redmi, 25.10). Нулевой
      // сдвиг сразу — первый переход transform из «нет» в значение дорог.
      document.querySelectorAll<HTMLElement>(LIFTED).forEach((el) => {
        if (el.closest("[inert]") || el.getBoundingClientRect().height === 0) return;
        el.style.willChange = "transform";
        if (!el.style.transform) el.style.transform = "translateY(0)";
        primed!.push(el);
      });
    };
    const androidKeyboard = (d: { px: number; duration: number; ease?: number[] | null; offset?: number; ts: number }) => {
      kbPx = Math.max(0, Math.round(d.px || 0));
      let h = cssPx(kbPx);
      if (h >= window.innerHeight - 1) { applog.warn(`kbsync bogus h=${h} inner=${window.innerHeight}`); h = 0; }
      const cut = h > 0 && syncMode();
      const reduce = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const ms = reduce ? 0 : Math.max(0, d.duration || 0);
      // Клавиатура трогается через offset мс после отправки кадра (замер
      // натива по прошлым анимациям); доставка события уже съела часть этого.
      // Положительное — ждём, отрицательное — начинаем с середины.
      // PIPELINE — от записи стиля до кадра на экране (кадр страницы и кадр
      // композитора): без поправки поле ввода отставало на ~2 кадра.
      const PIPELINE = 32;
      const late = Math.min(Math.max(0, Date.now() - d.ts) - (d.offset || 0) + PIPELINE, Math.max(0, ms - 16));
      keyboardHeight = h;
      applog.info(`kbsync h=${h} ms=${ms} late=${Math.round(late)}ms${cut ? " cut" : ""}`);
      applyLift(cut ? 0 : h, ms, easeOf(d.ease), late);
      if (h === 0) unprimeTimer = window.setTimeout(() => prime(false), ms + 200);
    };
    window.addEventListener("hyax:kbframe", (e) => {
      if (nativeSync) androidKeyboard((e as CustomEvent<{ px: number; duration: number; ease?: number[] | null; offset?: number; ts: number }>).detail);
    });
    // Фокус перешёл между полем чата и формой при открытой клавиатуре — меняем
    // режим без анимации (клавиатура стоит на месте).
    const onFocusMove = () => window.setTimeout(() => {
      if (!nativeSync) return;
      const cut = syncMode();
      const el = document.activeElement as HTMLElement | null;
      if (!cut && el && el !== document.body) prime(true);
      if (kbPx > 0) applyLift(cut ? 0 : cssPx(kbPx), 0, ANDROID_EASE, 0);
    }, 0);
    document.addEventListener("focusin", onFocusMove, true);
    document.addEventListener("focusout", onFocusMove, true);
    KeyboardSync.enable()
      .then(() => {
        nativeSync = true;
        syncMode();
        root.style.setProperty("--kb-sab", "var(--sab)");
        root.style.setProperty("--kb-height", "0px");
        applog.info("kbsync android: on");
      })
      .catch(() => { /* Android до 11 или сборка без плагина — прежний путь */ });
  }

  Keyboard.addListener("keyboardWillShow", (info) => {
    if (nativeSync) { applog.info(`kb show h=${Math.round(info.keyboardHeight)}`); return; }
    root.style.setProperty("--kb-duration", "250ms");
    keyboardHeight = info.keyboardHeight;
    vvAtShow = Math.round(window.visualViewport?.height ?? window.innerHeight);
    vvTopAtShow = Math.round(window.visualViewport?.offsetTop ?? 0);
    applog.info(`kb show h=${Math.round(info.keyboardHeight)} vv0=${vvAtShow}`);
    // Перекрытие меряем заново: без этого на Android оно осталось бы прежним —
    // visualViewport при открытии клавиатуры срабатывает не на всех прошивках.
    refreshSafeArea();
    if (isIOS) applyKeyboardOffset();
    settle();
  });

  Keyboard.addListener("keyboardWillHide", () => {
    if (nativeSync) { applog.info("kb hide"); return; }
    root.style.setProperty("--kb-duration", "250ms");
    keyboardHeight = 0;
    vvAtShow = -1; vvTopAtShow = -1;
    applog.info("kb hide");
    refreshSafeArea();
    if (isIOS) applyKeyboardOffset();
    settle();
    window.scrollTo(0, 0);
  });
}
