const { contextBridge, ipcRenderer, webUtils } = require('electron');

const windowGlass = (() => {
  const arg = process.argv.find((a) => a.startsWith('--wyx-glass='));
  const val = arg ? arg.slice('--wyx-glass='.length) : '';
  return val === 'native' || val === 'css' ? val : 'none';
})();

ipcRenderer.on('wyx-window-hidden', (_event, hidden) => {
  document.documentElement?.toggleAttribute('data-wyx-hidden', !!hidden);
});

contextBridge.exposeInMainWorld('electronAPI', {
  minimizeWindow: () => ipcRenderer.send('minimize-window'),
  platform: process.platform,
  windowGlass,
  // Свои уведомления (Windows/Linux): окно-тост от main; клик → open-chat.
  notify: (payload) => ipcRenderer.invoke('notify', payload),
  onOpenChat: (cb) => { const h = (_e, chatId) => cb(chatId); ipcRenderer.on('open-chat', h); return () => ipcRenderer.removeListener('open-chat', h); },
  closeWindow: () => ipcRenderer.send('close-window'),
  saveFile: (fileUrl, fileName) => ipcRenderer.invoke('save-file', fileUrl, fileName),
  // Обновление изнутри: качаем установщик и запускаем его.
  installUpdate: (url, fileName) => ipcRenderer.invoke('install-update', url, fileName),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  // Обновление внутри приложения (electron-updater): проверить, скачать,
  // перезапуститься с установкой; onUpdate — подписка на состояние.
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  downloadUpdate: () => ipcRenderer.invoke('update-download'),
  applyUpdate: () => ipcRenderer.send('update-apply'),
  onUpdate: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('update-state', handler);
    return () => ipcRenderer.removeListener('update-state', handler);
  },
  appVersion: () => ipcRenderer.invoke('app-version'),
  // Обновление веб-части по воздуху (electron/ota.cjs): «жив» и сведения.
  otaReady: () => ipcRenderer.send('ota-ready'),
  otaInfo: () => ipcRenderer.invoke('ota-info'),
  otaCheck: () => ipcRenderer.invoke('ota-check'),
  otaSetTestChannel: (enabled) => ipcRenderer.invoke('ota-test-channel', enabled),
  // Применить скачанный бандл сейчас (перезагрузка окна, без перезапуска).
  otaApply: () => ipcRenderer.invoke('ota-apply'),
  otaRollback: () => ipcRenderer.invoke('ota-rollback'),
  // Аварийный отчёт из меню оболочки (electron/report.cjs): журнал оболочки и
  // ошибки страницы, перезагрузить главное окно, отметка «отправлен».
  reportInfo: () => ipcRenderer.invoke('report-info'),
  reportReloadMain: () => ipcRenderer.send('report-reload-main'),
  reportSent: (id) => ipcRenderer.send('report-sent', id),
  // Как установлено на Linux: appimage | deb | other; иначе native.
  installKind: () => ipcRenderer.invoke('install-kind'),
  // Язык интерфейса (ru | en | ko) — для трея, меню и диалогов main-процесса.
  setLang: (l) => ipcRenderer.send('set-lang', l),
  // Мини-плеер поверх окон, меню Dock и кнопки превью на панели задач
  // (electron/playerWidget.cjs): состояние плеера туда, команды обратно.
  playerState: (s) => ipcRenderer.send('player-state', s),
  onPlayerCmd: (cb) => { const h = (_e, c) => cb(c); ipcRenderer.on('player-cmd', h); return () => ipcRenderer.removeListener('player-cmd', h); },
  setPlayerWidget: (on) => ipcRenderer.send('player-widget', !!on),
  playerWidgetEnabled: () => ipcRenderer.invoke('player-widget-enabled'),
  // Выносная панель навигации справа от окна (electron/dockWidget.cjs).
  dockState: process.platform === 'darwin' ? undefined : (s) => ipcRenderer.send('dock-state', s),
  onDockCmd: (cb) => { const h = (_e, cmd) => cb(cmd); ipcRenderer.on('dock-cmd', h); return () => ipcRenderer.removeListener('dock-cmd', h); },
  onDockAttached: (cb) => { const h = (_e, on) => cb(!!on); ipcRenderer.on('dock-attached', h); return () => ipcRenderer.removeListener('dock-attached', h); },
  // ⌘/Ctrl+Shift+Y или пункт трея — перевести текст из буфера обмена.
  onTranslateClipboard: (cb) => { const h = (_e, text) => cb(text); ipcRenderer.on('translate-clipboard', h); return () => ipcRenderer.removeListener('translate-clipboard', h); },
  // Демонстрация экрана в звонке: список экранов и окон для выбора
  // (ScreenPicker), выбор обратно (null — отмена), разрешение macOS.
  onScreenPick: (cb) => { const h = (_e, list, opts) => cb(list, opts || {}); ipcRenderer.on('screen-pick', h); return () => ipcRenderer.removeListener('screen-pick', h); },
  pickScreen: (id, withAudio) => ipcRenderer.send('screen-picked', id || null, !!withAudio),
  // Демонстрация со звуком компьютера (setDisplayMediaRequestHandler, loopback) — с 1.1.41.
  screenAudio: true,
  screenAccess: () => ipcRenderer.invoke('screen-access'),
  openScreenSettings: () => ipcRenderer.send('open-screen-settings'),
  setAppIcon: (iconId) => ipcRenderer.send('set-app-icon', iconId),
  nearby: {
    startDiscovery: (opts) => ipcRenderer.invoke('nearby-start', opts),
    stopDiscovery: () => ipcRenderer.invoke('nearby-stop'),
    sendPacket: (packet, targetPeerId) => ipcRenderer.invoke('nearby-send', packet, targetPeerId),
    pickFile: (opts) => ipcRenderer.invoke('nearby-pick-file', opts),
    sendFile: (opts) => ipcRenderer.invoke('nearby-send-file', opts),
    cancelTransfer: (transferId) => ipcRenderer.invoke('nearby-cancel-transfer', transferId),
    openFile: (localPath) => ipcRenderer.invoke('nearby-open-file', localPath),
    revealFile: (localPath) => ipcRenderer.invoke('nearby-reveal-file', localPath),
    saveFileAs: (localPath, fileName) => ipcRenderer.invoke('nearby-save-file-as', localPath, fileName),
    getFilePath: (file) => { try { return webUtils?.getPathForFile ? webUtils.getPathForFile(file) : (file?.path || ''); } catch { return ''; } },
    onPeer: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('nearby-peer', h); return () => ipcRenderer.removeListener('nearby-peer', h); },
    onPacket: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('nearby-packet', h); return () => ipcRenderer.removeListener('nearby-packet', h); },
    onFileIncoming: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('nearby-file-incoming', h); return () => ipcRenderer.removeListener('nearby-file-incoming', h); },
    onFileProgress: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('nearby-file-progress', h); return () => ipcRenderer.removeListener('nearby-file-progress', h); },
    onFileComplete: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('nearby-file-complete', h); return () => ipcRenderer.removeListener('nearby-file-complete', h); },
    onFileReceived: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('nearby-file-received', h); return () => ipcRenderer.removeListener('nearby-file-received', h); },
    onFileError: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('nearby-file-error', h); return () => ipcRenderer.removeListener('nearby-file-error', h); },
  },
});

// On macOS the React rail is part of the same surface as the conversation.
// Only observe layout changes. Moving the native window needs no JS work.
if (process.platform === 'darwin' && process.isMainFrame) {
  window.addEventListener('DOMContentLoaded', () => {
    const root = document.documentElement;
    const bar = document.createElement('div');
    bar.id = 'wyx-mac-title';
    bar.textContent = 'WYX Мессенджер';
    document.body.prepend(bar);
    let rail = undefined, rect, outside = false;
    function passThrough(value) {
      if (outside === value) return;
      outside = value;
      ipcRenderer.send('mac-rail-outside', value);
    }
    function layout() {
      const w = innerWidth, h = innerHeight;
      rect = rail?.getBoundingClientRect();
      passThrough(false);
      if (!rect?.width || !rect.height || rect.left < w - 64 || rect.height >= h) {
        rect = null;
        root.style.removeProperty('clip-path');
        ipcRenderer.send('mac-rail-shape', 1, 0, 1);
        return;
      }
      const x = Math.round(rect.left), t = Math.round(rect.top), b = Math.round(rect.bottom);
      ipcRenderer.send('mac-rail-shape', x / w, t / h, b / h);
      // One outline clips backgrounds, dialogs and the title bar consistently.
      const path = 'M12 0 H'+(x-12)+' Q'+x+' 0 '+x+' 12 V'+t+
        ' H'+(w-14)+' q14 0 14 14 V'+(b-14)+' q0 14 -14 14 H'+x+
        ' V'+(h-12)+' q0 12 -12 12 H12 Q0 '+h+' 0 '+(h-12)+' V12 Q0 0 12 0 Z';
      root.style.setProperty('clip-path', 'path("'+path+'")', 'important');
    }
    const size = new ResizeObserver(layout);
    function sync() {
      if (rail?.isConnected) return;
      const next = document.querySelector('.wyx-desktop-dock');
      if (rail === next) return;
      size.disconnect();
      rail = next;
      if (rail) size.observe(rail);
      layout();
    }
    new MutationObserver(sync).observe(document.getElementById('root') || document.body, { childList: true, subtree: true });
    sync();
    window.addEventListener('resize', layout);
    window.addEventListener('mousemove', e => {
      passThrough(!!rect && !e.buttons && e.clientX >= rect.left && (e.clientY < rect.top || e.clientY >= rect.bottom));
    }, true);
    window.addEventListener('pagehide', () => passThrough(false));
    window.addEventListener('blur', () => passThrough(false));
    window.addEventListener('focus', () => passThrough(false));
  }, { once: true });
}
