/**
 * Внешнее «ухо» навигации (прилипшая панель справа от основного окна Electron).
 *
 * Когда главное окно не развёрнуто и справа на экране хватает места —
 * показывается как продолжение правой кромки окна. Иначе прячется, и
 * рендерер возвращает стандартную панель внутрь окна.
 */
const { BrowserWindow, ipcMain, screen, powerMonitor } = require('electron');
const os = require('os');

const W = 62;
const IS_MAC = process.platform === 'darwin';
const DARWIN_MAJOR = IS_MAC ? (parseInt(os.release().split('.')[0], 10) || 0) : 0;
const IS_NATIVE_MAC_GLASS = IS_MAC && DARWIN_MAJOR >= 18;
const IS_WIN11_GLASS = process.platform === 'win32' && (parseInt(os.release().split('.')[2], 10) || 0) >= 22621;
const HAS_NATIVE_GLASS = IS_NATIVE_MAC_GLASS || IS_WIN11_GLASS;
const IS_GLASS = IS_MAC || process.platform === 'win32' || process.platform === 'linux';

const ICONS = {
  chat: {
    vb: '0 0 84.5678 60.7775',
    w: 24,
    h: 18,
    paths: '<path d="M35.1865 43.5625H43.5625C56.8625 43.5625 63.5125 36.9125 63.5125 23.6125V21.95C63.5125 16.2202 62.2783 11.7246 59.8098 8.4633C56.5485 4.15444 51.1327 2 43.5625 2H24.0281C9.34271 2 2 8.65 2 21.95C2 30.5396 6.71042 36.774 16.1312 40.6531V56.0693L28.6 43.5625H35.1865ZM59.8098 8.4633C73.1098 8.4633 82.5678 14.7023 82.5678 28.0023V29.6648C82.5678 42.9648 75.9178 49.6148 62.6178 49.6148H47.6553L35.1865 58.7775V43.5625" stroke="currentColor" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  wall: {
    vb: '0 0 62 62',
    w: 18,
    h: 18,
    paths: '<path d="M12 2H50C56.4 2 60 5.6 60 12V50C60 56.4 56.4 60 50 60H12C5.6 60 2 56.4 2 50V12C2 5.6 5.6 2 12 2Z" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 21H60M2 41H60M31 21V41M16.5 2V21M45.5 41V60" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  saved: {
    vb: '0 0 50.0387 64.9339',
    w: 15,
    h: 19,
    paths: '<path d="M11.6263 2H38.4125C44.83 2 48.0387 4.604 48.0387 9.812V58.0426C48.0387 63.4771 45.5275 64.3828 40.5051 60.7598L30.0418 53.2875C26.6935 51.0232 23.3452 51.0232 19.997 53.2875L9.53361 60.7598C4.5112 64.3828 2 63.4771 2 58.0426V9.812C2 4.604 5.20876 2 11.6263 2Z" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  mail: {
    vb: '0 0 68 52',
    w: 20,
    h: 16,
    paths: '<path d="M12 2H56C62.2 2 66 5.8 66 12V40C66 46.2 62.2 50 56 50H12C5.8 50 2 46.2 2 40V12C2 5.8 5.8 2 12 2Z" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 10L30.2 27.6C32.48 29.18 35.52 29.18 37.8 27.6L63 10" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  music: {
    vb: '0 0 53.875 65.7607',
    w: 16,
    h: 19,
    paths: '<path d="M31.0937 45.0576C27.3531 41.317 22.3656 38.8232 16.5469 38.8232C8.51284 38.8232 2 44.4051 2 51.292C2 58.1789 8.51284 63.7607 16.5469 63.7607C24.5809 63.7607 31.0937 57.2479 31.0937 49.2139V2.00001C45.6406 4.07814 51.875 10.3125 51.875 20.7031" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  profile: {
    vb: '0 0 66.344 70.5001',
    w: 18,
    h: 19,
    paths: '<path d="M33.1718 35.25C42.3535 35.25 49.7968 27.8067 49.7968 18.625C49.7968 9.44327 42.3535 2 33.1718 2C23.99 2 16.5468 9.44327 16.5468 18.625C16.5468 27.8067 23.99 35.25 33.1718 35.25Z" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.00013 68.5C3.38554 53.2604 13.7762 45.6406 33.172 45.6406C52.5678 45.6406 62.9585 53.2604 64.3439 68.5" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  settings: {
    vb: '0 0 24 24',
    w: 19,
    h: 19,
    paths: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.75"/>',
  },
};

let deps = { getMainWindow: () => null };
let win = null;
let lastBounds = null;
let dragging = false;
let settleTimer = null;
let blurTimer = null;
let focusTimer = null;
let verifyTimer = null;
let postVerifyTimer = null;
let positioning = false;
// Ограниченная серия попыток после перестановки окон Stage Manager.
// Обычные обновления меню и счётчиков не должны запускать её заново.
const RETRY_MS = [320, 1100, 2800];
let retryTimer = null;
let retryIndex = 0;
let lastFailureAt = 0;
let blockedKey = null;
let lastSentState = null;

function resetRecovery() {
  clearTimeout(retryTimer);
  retryTimer = null;
  retryIndex = 0;
  blockedKey = null;
}
let lastMainBoundsKey = null;
let earClickUntil = 0;
const DRAG_SETTLE_MS = 280;

function boundsKeyOf(b) {
  return `${b.x}:${b.y}:${b.width}:${b.height}`;
}

function clearTimers() {
  resetRecovery();
  if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  if (blurTimer) { clearTimeout(blurTimer); blurTimer = null; }
  if (focusTimer) { clearTimeout(focusTimer); focusTimer = null; }
  if (verifyTimer) { clearTimeout(verifyTimer); verifyTimer = null; }
  if (postVerifyTimer) { clearTimeout(postVerifyTimer); postVerifyTimer = null; }
}
let state = {
  visible: false,
  activePath: '/chat',
  items: [],
  bg: '#0a0a0a',
  fg: '#ffffff',
  accent: '#c7f964',
  light: false,
  wallpaper: null,
  glassTransparency: 82,
  newLabel: 'Новый чат',
  playerLabel: 'Музыка',
};
let attached = false;

function calcHeight(itemsCount) {
  const n = Math.max(1, itemsCount || 5);
  return Math.max(290, Math.min(470, n * 50 + 115));
}

function sendAttached(next, force = false) {
  if (!force && attached === next) return;
  attached = next;
  const main = deps.getMainWindow();
  if (main && !main.isDestroyed() && !main.webContents.isDestroyed()) {
    main.webContents.send('dock-attached', next);
  }
}

function html() {
  const earBgCss = HAS_NATIVE_GLASS
    ? `background:rgba(18,18,22,.36);backdrop-filter:blur(18px) saturate(150%);-webkit-backdrop-filter:blur(18px) saturate(150%);color:rgba(255,255,255,.78);border:1px solid rgba(255,255,255,.16);border-left:none;`
    : IS_GLASS
      ? `background:rgba(18,18,22,.52);backdrop-filter:blur(18px) saturate(150%);-webkit-backdrop-filter:blur(18px) saturate(150%);color:rgba(255,255,255,.78);border:1px solid rgba(255,255,255,.16);border-left:none;`
      : `background:#0a0a0a;color:rgba(255,255,255,.78);border:1px solid rgba(255,255,255,.12);border-left:none;`;
  const earLightCss = HAS_NATIVE_GLASS
    ? `background:rgba(244,244,248,.42);color:rgba(20,20,24,.78);border-color:rgba(0,0,0,.12);box-shadow:4px 0 14px rgba(0,0,0,.12);`
    : IS_GLASS
      ? `background:rgba(244,244,248,.58);color:rgba(20,20,24,.78);border-color:rgba(0,0,0,.12);box-shadow:4px 0 14px rgba(0,0,0,.12);`
      : `background:#f4f4f6;color:rgba(20,20,24,.78);border-color:rgba(0,0,0,.1);box-shadow:4px 0 14px rgba(0,0,0,.12);`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0;user-select:none}
    html,body{width:100%;height:100%;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}
    .ear{
      position:relative;overflow:hidden;
      ${IS_NATIVE_MAC_GLASS ? 'width:100%;' : 'width:calc(100% - 2px);'}height:100%;
      ${earBgCss}
      ${IS_NATIVE_MAC_GLASS ? 'border-radius:10px;border:1px solid rgba(255,255,255,.16);' : 'border-radius:0 24px 24px 0;'}
      display:flex;flex-direction:column;align-items:center;
      padding:10px 0;gap:2px;
      box-shadow:6px 0 18px rgba(0,0,0,.35);
      transition:transform 200ms cubic-bezier(.22,1,.36,1),opacity 180ms ease-out;
    }
    .ear.reveal-prep{opacity:0;transform:translateX(-16px);transition:none}
    body.light .ear{
      ${earLightCss}
    }
    .tabs{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;gap:2px;width:44px}
    .pill{
      position:absolute;top:0;left:0;width:44px;height:48px;border-radius:16px;
      background:rgba(255,255,255,.16);
      pointer-events:none;z-index:0;opacity:0;
      transition:transform 320ms cubic-bezier(.32,.72,0,1),opacity 150ms ease;
    }
    body.light .pill{background:rgba(0,0,0,.1)}
    button{
      position:relative;z-index:1;border:none;background:transparent;color:inherit;
      cursor:pointer;display:grid;place-items:center;outline:none;
      opacity:.86;transition:opacity 120ms ease;
    }
    button:hover{opacity:1}
    button:active{opacity:.65}
    .tab{width:44px;height:48px;border-radius:16px}
    .tab.on{opacity:1}
    .badge{
      position:absolute;top:7px;right:5px;min-width:15px;height:15px;padding:0 3px;
      border-radius:999px;background:#ef4444;color:#fff;
      font-size:9px;font-weight:700;line-height:15px;text-align:center;
    }
    .sep{position:relative;z-index:1;width:24px;height:1px;background:rgba(255,255,255,.1);margin:4px 0}
    body.light .sep{background:rgba(0,0,0,.1)}
    .act{
      width:38px;height:38px;border-radius:999px;
      border:1px solid rgba(255,255,255,.14);
      background:rgba(255,255,255,.04);color:inherit;
    }
    .act:hover{background:rgba(255,255,255,.11)}
    body.light .act{
      border-color:rgba(0,0,0,.12);
      background:rgba(0,0,0,.04);
    }
    body.light .act:hover{background:rgba(0,0,0,.09)}
    .extra{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;gap:6px}
  </style></head><body>
    <div class="ear" id="ear">
      <div class="tabs" id="tabs"><div class="pill" id="pill"></div></div>
      <div class="sep"></div>
      <div class="extra">
        <button type="button" class="act" id="player"></button>
        <button type="button" class="act" id="plus">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
      </div>
    </div>
    <script>
      const { ipcRenderer } = require('electron');
      const ICONS = ${JSON.stringify(ICONS)};
      const IS_GLASS = ${JSON.stringify(IS_GLASS)};
      const HAS_NATIVE_GLASS = ${JSON.stringify(HAS_NATIVE_GLASS)};
      const earEl = document.getElementById('ear');
      const tabsEl = document.getElementById('tabs');
      const pillEl = document.getElementById('pill');
      const playerEl = document.getElementById('player');
      const plusEl = document.getElementById('plus');
      let layoutKey = '';
      const btnMap = new Map();

      function svgOf(itOrId) {
        const custom = itOrId && typeof itOrId === 'object' ? itOrId.svg : null;
        const ic = itOrId && typeof itOrId === 'object' ? itOrId.id : itOrId;
        const d = (custom && custom.vb && custom.paths ? custom : null) || ICONS[ic] || ICONS.chat;
        return '<svg width="' + d.w + '" height="' + d.h + '" viewBox="' + d.vb + '" fill="none">' + d.paths + '</svg>';
      }
      playerEl.innerHTML = svgOf('music');
      playerEl.onclick = () => ipcRenderer.send('dock-widget-cmd', { type: 'player' });
      plusEl.onclick = () => ipcRenderer.send('dock-widget-cmd', { type: 'new' });

      ipcRenderer.on('state', (_e, s) => {
        document.body.classList.toggle('light', !!s.light);
        const pct = Math.max(0, Math.min(100, Number.isFinite(s.glassTransparency) ? s.glassTransparency : 82));
        const a = (100 - pct) / 100;
        if (HAS_NATIVE_GLASS) {
          earEl.style.background = s.light
            ? 'rgba(244,244,248,' + (a * 0.90).toFixed(3) + ')'
            : 'rgba(18,18,22,' + (a * 0.90).toFixed(3) + ')';
        } else if (IS_GLASS) {
          earEl.style.background = s.light
            ? 'rgba(244,244,248,' + (0.48 + a * 0.52).toFixed(3) + ')'
            : 'rgba(18,18,22,' + (0.42 + a * 0.58).toFixed(3) + ')';
        } else {
          earEl.style.background = s.bg || (s.light ? '#f4f4f6' : '#0a0a0a');
        }
        earEl.style.color = s.accent || s.fg || (s.light ? 'rgba(20,20,24,.78)' : '#c7f964');
        playerEl.title = s.playerLabel || 'Музыка';
        plusEl.title = s.newLabel || 'Новый чат';

        const list = Array.isArray(s.items) ? s.items : [];
        const key = list.map((it) => it.id + ':' + it.to).join('|');
        if (key !== layoutKey) {
          layoutKey = key;
          for (const b of btnMap.values()) b.remove();
          btnMap.clear();
          for (const it of list) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'tab';
            b.innerHTML = svgOf(it) + '<span class="badge" style="display:none"></span>';
            b.onclick = () => ipcRenderer.send('dock-widget-cmd', { type: 'nav', to: it.to });
            tabsEl.appendChild(b);
            btnMap.set(it.to, b);
          }
        }

        let activeIdx = -1;
        list.forEach((it, i) => {
          const b = btnMap.get(it.to);
          if (!b) return;
          const on = s.activePath === it.to;
          if (on) activeIdx = i;
          b.classList.toggle('on', on);
          b.title = it.label || '';
          const badge = b.querySelector('.badge');
          if (badge) {
            if (it.badge > 0) {
              badge.textContent = it.badge > 99 ? '99+' : String(it.badge);
              badge.style.display = 'block';
            } else {
              badge.style.display = 'none';
            }
          }
        });

        if (activeIdx >= 0) {
          pillEl.style.opacity = '1';
          pillEl.style.transform = 'translateY(' + (activeIdx * 50) + 'px)';
        } else {
          pillEl.style.opacity = '0';
        }
      });
      ipcRenderer.on('reveal', () => {
        earEl.classList.add('reveal-prep');
        void earEl.offsetWidth;
        requestAnimationFrame(() => earEl.classList.remove('reveal-prep'));
      });
    </script>
  </body></html>`;
}

function ensureWindow(main) {
  if (win && !win.isDestroyed()) return win;
  const h = calcHeight(state.items.length);
  const b = main.getBounds();
  lastBounds = null;
  win = new BrowserWindow({
    x: b.x + b.width,
    y: Math.round(b.y + (b.height - h) / 2),
    width: W,
    height: h,
    parent: main,
    frame: false,
    transparent: !IS_NATIVE_MAC_GLASS,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    ...(IS_NATIVE_MAC_GLASS ? { vibrancy: 'hud', visualEffectState: 'active', roundedCorners: true } : {}),
    ...(IS_WIN11_GLASS ? { backgroundMaterial: 'acrylic' } : {}),
    webPreferences: { nodeIntegration: true, contextIsolation: false, webSecurity: false, backgroundThrottling: false },
  });
  const created = win;
  lastSentState = null;
  win.on('closed', () => {
    if (win !== created) return;
    clearTimers();
    dragging = false;
    win = null;
    lastBounds = null;
    sendAttached(false, true);
  });
  if (IS_MAC) {
    win.on('blur', onMainBlur);
    win.on('move', () => {
      if (positioning || dragging || !win || win.isDestroyed() || !win.isVisible()) return;
      const curMain = deps.getMainWindow();
      if (isEarClamped(curMain, created)) checkAfterMove(created);
    });
  }
  win.webContents.once('did-finish-load', () => {
    if (win !== created || created.isDestroyed()) return;
    lastSentState = null;
    reposition(true);
  });
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html()));
  return win;
}

function isMainOrEarFocused(main) {
  if (!main || main.isDestroyed()) return false;
  if (main.isFocused()) return true;
  return !!(win && !win.isDestroyed() && win.isFocused());
}

function isEarClamped(main, w) {
  if (!main || main.isDestroyed() || !w || w.isDestroyed()) return false;
  const mb = main.getBounds();
  const wb = w.getBounds();
  return Math.abs(wb.x - (mb.x + mb.width)) > 4 ||
    (lastBounds && Math.abs(wb.y - lastBounds.y) > 4);
}

function hideEarSilently() {
  if (verifyTimer) { clearTimeout(verifyTimer); verifyTimer = null; }
  if (postVerifyTimer) { clearTimeout(postVerifyTimer); postVerifyTimer = null; }
  if (win && !win.isDestroyed()) {
    if (IS_MAC) {
      try { win.setParentWindow(null); } catch {}
    }
    if (win.isVisible()) win.hide();
  }
}

function hideEar() {
  hideEarSilently();
  lastBounds = null;
  sendAttached(false);
}

function checkAfterMove(w) {
  // Событие дочернего окна может прийти раньше move основного.
  if (verifyTimer || postVerifyTimer) return;
  postVerifyTimer = setTimeout(() => {
    postVerifyTimer = null;
    const main = deps.getMainWindow();
    if (w !== win || w.isDestroyed() || dragging || !w.isVisible()) return;
    if (isEarClamped(main, w)) recoverPosition(main);
  }, 150);
}

function recoverPosition(main) {
  if (!main || main.isDestroyed() || dragging || retryTimer) return;
  const key = boundsKeyOf(main.getBounds());
  if (key !== lastMainBoundsKey) {
    onMainDragOrResize();
    return;
  }
  // Даже поздние смещения после показа входят в ту же серию.
  const now = Date.now();
  if (now - lastFailureAt > 8000) retryIndex = 0;
  lastFailureAt = now;
  blockedKey = key;
  hideEarSilently();
  lastBounds = null;
  if (retryIndex >= RETRY_MS.length) {
    sendAttached(false);
    return;
  }
  // Первая поправка проходит без скачка вёрстки. Если macOS упорно
  // сдвигает панель, оставляем рабочую навигацию внутри окна.
  if (retryIndex > 0) sendAttached(false);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    blockedKey = null;
    if (!dragging && deps.getMainWindow() === main) reposition(false, false, true);
  }, RETRY_MS[retryIndex++]);
}

function refreshPlacement() {
  resetRecovery();
  lastBounds = null;
  reposition();
}

function reposition(forceNotify = false, isMoveEvent = false, animate = false) {
  if (IS_MAC && dragging) return;
  const main = deps.getMainWindow();
  if (IS_MAC && !isMainOrEarFocused(main)) {
    hideEarSilently();
    return;
  }
  if (
    !main || main.isDestroyed() ||
    !state.visible || !state.items.length ||
    !main.isVisible() || main.isMinimized() || main.isMaximized() || main.isFullScreen()
  ) {
    hideEar();
    return;
  }

  const b = main.getBounds();
  const curKey = boundsKeyOf(b);
  lastMainBoundsKey = curKey;
  if (IS_MAC && blockedKey === curKey) return;
  if (blockedKey) resetRecovery();

  const wa = screen.getDisplayMatching(b).workArea;
  const h = calcHeight(state.items.length);
  if (b.x + b.width + W > wa.x + wa.width || b.height < h + 20) {
    hideEar();
    return;
  }

  const x = b.x + b.width;
  const y = Math.max(wa.y, Math.min(wa.y + wa.height - h, Math.round(b.y + (b.height - h) / 2)));

  if (!IS_MAC && isMoveEvent && win && !win.isDestroyed() && win.isVisible() && lastBounds && lastBounds.x === x && lastBounds.y === y && lastBounds.height === h) {
    return;
  }

  const w = ensureWindow(main);
  const wasHidden = !w.isVisible();

  positioning = true;
  try {
    if (!lastBounds || lastBounds.width !== W || lastBounds.height !== h) {
      lastBounds = { x, y, width: W, height: h };
      try {
        w.setResizable(true);
        w.setBounds(lastBounds, false);
        w.setResizable(false);
      } catch { /* На части WM при сворачивании setBounds бросает ошибку */ }
    } else if (lastBounds.x !== x || lastBounds.y !== y || wasHidden) {
      lastBounds = { x, y, width: W, height: h };
      try {
        w.setPosition(x, y, false);
      } catch { /* На части WM при сворачивании setPosition бросает ошибку */ }
    }
  } finally {
    positioning = false;
  }

  if (!w.webContents.isLoading()) {
    if (lastSentState !== state) {
      w.webContents.send('state', state);
      lastSentState = state;
    }
    if (IS_MAC) {
      if (wasHidden) {
        if (verifyTimer) { clearTimeout(verifyTimer); verifyTimer = null; }
        if (postVerifyTimer) { clearTimeout(postVerifyTimer); postVerifyTimer = null; }
        try { w.setOpacity(0.01); } catch {}
        w.showInactive();
        positioning = true;
        try {
          w.setParentWindow(null);
          w.setPosition(x, y, false);
          w.setParentWindow(main);
        } catch {} finally {
          positioning = false;
        }
        verifyTimer = setTimeout(() => {
          verifyTimer = null;
          const curMain = deps.getMainWindow();
          if (!curMain || curMain.isDestroyed() || !win || win.isDestroyed() || dragging || !isMainOrEarFocused(curMain) || !win.isVisible()) {
            if (win && !win.isDestroyed() && win.isVisible()) hideEarSilently();
            return;
          }
          if (isEarClamped(curMain, win)) {
            recoverPosition(curMain);
            return;
          }
          try { win.setOpacity(1); } catch {}
          if (animate) win.webContents.send('reveal');
          sendAttached(true, forceNotify);
          postVerifyTimer = setTimeout(() => {
            postVerifyTimer = null;
            const m2 = deps.getMainWindow();
            if (!dragging && m2 && !m2.isDestroyed() && win && !win.isDestroyed() && win.isVisible() && isEarClamped(m2, win)) {
              recoverPosition(m2);
            }
          }, 550);
        }, 75);
      } else {
        if (verifyTimer) return;
        if (isEarClamped(main, w)) {
          checkAfterMove(w);
          return;
        }
        try { w.setOpacity(1); } catch {}
        sendAttached(true, forceNotify);
      }
    } else {
      if (wasHidden) {
        if (animate) w.webContents.send('reveal');
        w.showInactive();
      }
      sendAttached(true, forceNotify);
    }
  }
}

function onMainDragOrResize() {
  const main = deps.getMainWindow();
  if (!isMainOrEarFocused(main)) {
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
    dragging = false;
    hideEarSilently();
    return;
  }
  const curKey = boundsKeyOf(main.getBounds());
  if (curKey === lastMainBoundsKey && !dragging) {
    return;
  }
  if (focusTimer) { clearTimeout(focusTimer); focusTimer = null; }
  lastMainBoundsKey = curKey;
  resetRecovery();
  if (!dragging) {
    dragging = true;
    hideEarSilently();
  }
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    dragging = false;
    const cur = deps.getMainWindow();
    if (isMainOrEarFocused(cur)) reposition(false, false, true);
    else hideEarSilently();
  }, DRAG_SETTLE_MS);
}

function onMainBlur() {
  if (Date.now() < earClickUntil) return;
  if (focusTimer) { clearTimeout(focusTimer); focusTimer = null; }
  if (blurTimer) clearTimeout(blurTimer);
  blurTimer = setTimeout(() => {
    blurTimer = null;
    if (Date.now() < earClickUntil) return;
    const main = deps.getMainWindow();
    if (!isMainOrEarFocused(main)) {
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
      dragging = false;
      resetRecovery();
      hideEarSilently();
    }
  }, 60);
}

function onMainFocus() {
  if (blurTimer) { clearTimeout(blurTimer); blurTimer = null; }
  if (dragging) return;
  if (win && !win.isDestroyed() && win.isVisible() && win.getOpacity() >= 0.99) {
    if (isEarClamped(deps.getMainWindow(), win)) checkAfterMove(win);
    return;
  }
  if (focusTimer) clearTimeout(focusTimer);
  focusTimer = setTimeout(() => {
    focusTimer = null;
    const main = deps.getMainWindow();
    if (!dragging && isMainOrEarFocused(main)) {
      reposition(false, false, true);
    }
  }, 80);
}

function attach(main) {
  if (!main || main.isDestroyed()) return;
  if (IS_MAC) {
    for (const ev of ['will-move', 'move', 'will-resize', 'resize']) {
      main.on(ev, onMainDragOrResize);
    }
    main.on('blur', onMainBlur);
    main.on('focus', onMainFocus);
    screen.on('display-metrics-changed', refreshPlacement);
    powerMonitor.on('resume', refreshPlacement);
    main.once('closed', () => {
      screen.removeListener('display-metrics-changed', refreshPlacement);
      powerMonitor.removeListener('resume', refreshPlacement);
    });
    for (const ev of ['maximize', 'unmaximize', 'minimize', 'restore', 'show', 'hide', 'enter-full-screen', 'leave-full-screen']) {
      main.on(ev, refreshPlacement);
    }
  } else {
    main.on('move', () => reposition(false, true));
    for (const ev of ['moved', 'resize', 'resized', 'maximize', 'unmaximize', 'minimize', 'restore', 'show', 'hide', 'enter-full-screen', 'leave-full-screen']) {
      main.on(ev, () => reposition(false, false));
    }
  }
  main.on('closed', () => {
    clearTimers();
    dragging = false;
    lastMainBoundsKey = null;
    earClickUntil = 0;
    if (win && !win.isDestroyed()) win.close();
    win = null;
    lastBounds = null;
    attached = false;
  });
}

function init(d) {
  deps = d;
  ipcMain.on('dock-state', (_e, next) => {
    const wasVisible = state.visible;
    state = {
      visible: !!(next && next.visible),
      activePath: (next && next.activePath) || '/chat',
      items: Array.isArray(next && next.items) ? next.items : [],
      bg: (next && next.bg) || '#0a0a0a',
      fg: (next && next.fg) || '#ffffff',
      accent: (next && next.accent) || (next && next.fg) || '#c7f964',
      light: !!(next && next.light),
      wallpaper: (next && next.wallpaper) || null,
      glassTransparency: typeof (next && next.glassTransparency) === 'number' ? next.glassTransparency : 82,
      newLabel: (next && next.newLabel) || 'Новый чат',
      playerLabel: (next && next.playerLabel) || 'Музыка',
    };
    if (!state.visible || !wasVisible) resetRecovery();
    reposition(!wasVisible && state.visible);
  });
  ipcMain.on('dock-widget-cmd', (_e, cmd) => {
    const main = deps.getMainWindow();
    if (!main || main.isDestroyed()) return;
    earClickUntil = Date.now() + 400;
    main.webContents.send('dock-cmd', cmd);
    if (!main.isFocused()) main.focus();
  });
}

module.exports = { init, attach, reposition };
