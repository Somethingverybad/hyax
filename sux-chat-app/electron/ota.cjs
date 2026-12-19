// Обновление веб-части по воздуху для компьютера — то же, что на телефонах
// (src/lib/ota.ts), но в main-процессе: схема app:// отдаёт файлы не из
// встроенного dist/, а из скачанного бандла.
//
// Манифест и архив — те же, что для телефонов (scripts/ota-publish.py):
// hyax-public/ota/manifest.json → zip с dist. Скачали и сверили sha256 —
// распаковываем в <userData>/ota/<сборка>-<sha8>/ и ставим «ждёт запуска».
// Применяем при следующем запуске — или на лету (applyNow), когда интерфейс
// решит, что момент безопасный (окно свёрнуто или давно без касаний, нет
// звонка, записи, музыки — src/lib/ota.ts), или по кнопке «Обновить сейчас».
//
// Откат: новый бандл должен сказать «жив» (ota-ready — после первой отрисовки
// интерфейса) за 20 с; не сказал или программа упала до этого — при следующем
// запуске (или сразу, по таймеру) возвращаемся к прежнему, а версию запоминаем
// как сломанную. Новый установщик (другая встроенная сборка) сбрасывает всё
// на встроенный бандл.
const { app, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');

const BASE = 'https://storage.yandexcloud.net/hyax-public/ota/';
const CHECK_FIRST_MS = 15 * 1000;
const CHECK_EVERY_MS = 30 * 60 * 1000;
// Минута, а не 20 с: окно в фоне и занятый компьютер грузятся медленнее, а
// ложный откат хуже — он перезагружает окно ещё раз (и оставлял чёрное).
const READY_TIMEOUT_MS = 60 * 1000;

let DIST = '';
let ROOT = '';
let RELOAD_URL = 'app://hyax/';
let log = () => {};
let builtin = { version: '', build: 0 };
let state = null;
let readyTimer = null;

/** Перезагрузка окна с корня: вложенные SPA-маршруты (/profile/pets) не должны
 *  ломать загрузку бандла при откате/обновлении; otaRestoreRoute() вернёт экран. */
function loadAppRoot(win) {
  if (win && !win.isDestroyed()) win.loadURL(RELOAD_URL);
}

const stateFile = () => path.join(ROOT, 'state.json');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const save = () => { try { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(state, null, 1)); } catch (e) { log('ota: не сохранил состояние', e); } };
const okDir = (b) => !!(b && b.dir && fs.existsSync(path.join(b.dir, 'index.html')));

/** Каталог, из которого app:// отдаёт файлы сейчас. */
function root() {
  return okDir(state && state.current) ? state.current.dir : DIST;
}

/** Встроенная версия и сборка — из dist/build.json (пишет vite, см. vite.config.ts). */
function builtinInfo() {
  const b = readJson(path.join(DIST, 'build.json')) || {};
  return { version: String(b.version || app.getVersion()), build: Number(b.build) || 0 };
}

/** Убрать распакованные бандлы, которые уже не нужны. */
function prune() {
  const keep = new Set([state.current, state.previous, state.pending].filter(Boolean).map((b) => b.dir));
  try {
    for (const name of fs.readdirSync(ROOT)) {
      const full = path.join(ROOT, name);
      if (name !== 'state.json' && !keep.has(full)) fs.rmSync(full, { recursive: true, force: true });
    }
  } catch {}
}

/** При старте: новый установщик — сброс; прошлый запуск не подтвердил бандл —
 *  откат; скачан новый — переключиться на него. */
function init(opts) {
  DIST = opts.dist;
  log = opts.log || log;
  if (opts.url) RELOAD_URL = opts.url;
  ROOT = path.join(app.getPath('userData'), 'ota');
  builtin = builtinInfo();
  state = readJson(stateFile()) || {};
  if (state.builtin !== builtin.build) {
    if (state.current) log('ota: новый установщик — встроенный бандл', builtin);
    state = { builtin: builtin.build, current: null, previous: null, pending: null, trial: false, failed: [], test: state.test === true };
  }
  state.failed = Array.isArray(state.failed) ? state.failed : [];
  if (state.trial && state.current) {
    log('ota: бандл не подтвердил запуск — откат', state.current.version);
    fail();
  } else if (state.pending && okDir(state.pending)) {
    state.previous = state.current;
    state.current = state.pending.builtin ? null : state.pending;
    state.pending = null;
    state.trial = !!state.current;
    log('ota: переключился на', state.current ? state.current.version : 'встроенный');
  } else {
    state.pending = null;
  }
  save();
  prune();
}

/** Текущий бандл сломан: вернуться к прежнему и больше его не ставить. */
function fail() {
  if (state.current) {
    const key = bundleKey(state.current);
    state.failed = [...state.failed.filter((value) => value !== key), key].slice(-10);
  }
  state.current = okDir(state.previous) ? state.previous : null;
  state.previous = null;
  state.trial = false;
  save();
}

/** Окно загрузило интерфейс — ждём «жив»; не дождались — откат и перезагрузка. */
function watch(win) {
  if (!state.trial) return;
  clearTimeout(readyTimer);
  readyTimer = setTimeout(async () => {
    if (!state.trial) return;
    // Сигнала «жив» нет — но, может, интерфейс отрисовался, а сигнал потерялся:
    // спросить само окно. 07.11 сборка 1093 откатилась «на лету» и оставила
    // чёрное окно, хотя в проверках та же сборка стартовала за доли секунды.
    const wc = win && !win.isDestroyed() ? win.webContents : null;
    let drawn = -1;
    if (wc && !wc.isCrashed()) {
      drawn = await Promise.race([
        wc.executeJavaScript('(document.getElementById("root") || { children: [] }).children.length', true).catch(() => -2),
        new Promise((r) => setTimeout(() => r(-3), 3000)),
      ]);
    }
    if (!state.trial) return;
    if (drawn > 0) { log('ota: сигнала не было, но интерфейс отрисован — оставляем', state.current && state.current.version); ready(); return; }
    log('ota: нет подтверждения за ' + Math.round(READY_TIMEOUT_MS / 1000) + ' с — откат', state.current && state.current.version,
      { drawn, url: wc ? wc.getURL() : null, loading: wc ? wc.isLoading() : null, crashed: wc ? wc.isCrashed() : null, visible: win && !win.isDestroyed() ? win.isVisible() : null });
    fail();
    loadAppRoot(win);
  }, READY_TIMEOUT_MS);
}

/** Интерфейс отрисовался (renderer, событие hyax:ready). */
function ready() {
  if (!state.trial) return;
  state.trial = false;
  state.previous = null;
  clearTimeout(readyTimer);
  save();
  prune();
  log('ota: работает', state.current && state.current.version);
}

/** Распаковка zip из нашего же скрипта (stored/deflate, без zip64). */
function unzip(buf, dir) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('не zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('битый каталог zip');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;
    const target = path.resolve(dir, name);
    if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error('путь вне каталога: ' + name);
    if (name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.slice(start, start + csize);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, method === 8 ? zlib.inflateRawSync(raw) : method === 0 ? raw : (() => { throw new Error('сжатие ' + method); })());
  }
}

const bundleKey = (bundle) => bundle.sha256 ? `${bundle.version}:${bundle.sha256}` : bundle.version;
const sameBundle = (stored, manifest) =>
  !!stored && stored.version === manifest.version && (!stored.sha256 || stored.sha256 === manifest.sha256);

let channelRevision = 0;
let checking;

async function manifestAt(test) {
  try {
    const name = test ? "manifest-test.json" : "manifest.json";
    const res = await net.fetch(`${BASE}${name}?t=${Date.now()}`, {
      cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const m = await res.json();
    if (!m || typeof m.version !== "string" || !Number.isSafeInteger(m.build) || typeof m.url !== "string"
        || !m.url.startsWith(BASE) || !/^[0-9a-f]{64}$/.test(m.sha256 || "")) return null;
    return m;
  } catch {
    return null;
  }
}

/** Получить манифест выбранного канала и подготовить обновление. */
function check() {
  if (!state) return Promise.resolve({ ok: false, test: false, pending: false });
  const revision = channelRevision;
  if (checking?.revision === revision) return checking.promise;
  const done = (ok) => ({ ok, test: state.test === true, pending: okDir(state.pending) });
  const promise = (async () => {
    try {
      const [main, test] = await Promise.all([manifestAt(false), state.test === true ? manifestAt(true) : null]);
      const pickedTest = !!(test && (!main || test.build >= main.build));
      const m = pickedTest ? test : main;
      if (!m || revision !== channelRevision) return done(false);
      const cur = state.current;
      if (sameBundle(cur, m) || (!cur && !pickedTest && `${builtin.version}-${builtin.build}` === m.version)) return done(true);
      if (state.failed.includes(bundleKey(m)) || state.failed.includes(m.version)) return done(true);
      if ((m.min_native && m.min_native.desktop || 0) > builtin.build) {
        log("ota: бандлу нужна сборка", m.min_native.desktop);
        return done(true);
      }
      if (m.build < builtin.build || (m.build === builtin.build && !pickedTest)) {
        if (cur && cur.build >= m.build && !state.pending?.builtin) {
          state.pending = { builtin: true, version: `${builtin.version}-${builtin.build}`, build: builtin.build, dir: DIST };
          save();
          log("ota: при следующем запуске — встроенный бандл");
        }
        return done(true);
      }
      if (sameBundle(state.pending, m)) return done(true);
      const zipRes = await net.fetch(m.url, { signal: AbortSignal.timeout(120000) });
      if (!zipRes.ok) return done(false);
      const buf = Buffer.from(await zipRes.arrayBuffer());
      if (revision !== channelRevision) return done(false);
      if (crypto.createHash("sha256").update(buf).digest("hex") !== m.sha256) {
        log("ota: не сошлась sha256", m.version);
        return done(false);
      }
      const dir = path.join(ROOT, `${m.build}-${m.sha256.slice(0, 8)}`);
      if (!okDir({ dir })) {
        fs.rmSync(dir, { recursive: true, force: true });
        try {
          unzip(buf, dir);
          if (!okDir({ dir })) throw new Error("нет index.html");
        } catch (error) {
          fs.rmSync(dir, { recursive: true, force: true });
          throw error;
        }
      }
      state.pending = { version: m.version, build: m.build, sha256: m.sha256, dir };
      save();
      prune();
      log("ota: скачан", m.version, "— применится при следующем запуске");
      return done(true);
    } catch (error) {
      log("ota: проверка не удалась", error);
      return done(false);
    } finally {
      if (checking?.revision === revision) checking = undefined;
    }
  })();
  checking = { revision, promise };
  return promise;
}

function setTestChannel(enabled) {
  if (!state || typeof enabled !== "boolean") return Promise.resolve({ ok: false, test: state?.test === true, pending: okDir(state?.pending) });
  if ((state.test === true) !== enabled) {
    state.test = enabled;
    state.pending = null;
    channelRevision++;
    save();
  }
  return check();
}

function startChecks() {
  setTimeout(() => void check(), CHECK_FIRST_MS);
  setInterval(() => void check(), CHECK_EVERY_MS);
}

/** Применить скачанный бандл сейчас, без перезапуска программы: окно
 *  перезагружается и app:// отдаёт уже его; «жив» — как при запуске. Когда
 *  это безопасно (нет звонка, записи, музыки), решает интерфейс (src/lib/ota.ts). */
function applyNow(win) {
  if (!state || !state.pending || !okDir(state.pending)) return false;
  state.previous = state.current;
  state.current = state.pending.builtin ? null : state.pending;
  state.pending = null;
  state.trial = !!state.current;
  save();
  log('ota: применён на лету', state.current ? state.current.version : 'встроенный');
  if (win && !win.isDestroyed()) { loadAppRoot(win); watch(win); }
  return true;
}

/** Аварийный откат из рендерера при падении интерфейса (RootBoundary). */
function rollbackNow(win) {
  if (!state || !state.current) return false;
  log('ota: аварийный откат после падения экрана', state.current.version);
  fail();
  prune();
  loadAppRoot(win);
  return true;
}

/** Для профиля и плашки обновления: работает ли бандл по воздуху, ждёт ли
 *  новый и какой встроенный. */
function info() {
  return { ota: !!(state && okDir(state.current)), version: state && state.current ? state.current.version : null,
           pending: !!(state && state.pending && okDir(state.pending)), test: state?.test === true,
           builtinVersion: app.getVersion(), builtinBuild: builtin.build };
}

module.exports = { init, root, watch, ready, startChecks, info, check, setTestChannel, applyNow, rollbackNow };
