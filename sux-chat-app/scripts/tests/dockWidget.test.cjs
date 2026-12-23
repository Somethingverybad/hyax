const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

function setup(platform = 'darwin', release = '24.0.0') {
  let now = 0, id = 0;
  const timers = new Map();
  function schedule(fn, delay) {
    timers.set(++id, { fn, at: now + delay });
    return id;
  }
  function advance(ms) {
    const end = now + ms;
    for (let n = 0; n < 100; n++) {
      const next = [...timers].sort((a,b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) { now = end; return; }
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    assert.fail('unbounded retries');
  }
  const screen = new EventEmitter(), ipcMain = new EventEmitter(), powerMonitor = new EventEmitter();
  screen.getDisplayMatching = () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } });
  const events = [];
  const main = Object.assign(new EventEmitter(), {
    x: 100, focused: true,
    getBounds() { return { x: this.x, y: 50, width: 800, height: 700 }; },
    isFocused() { return this.focused; },
    isVisible: () => true, isDestroyed: () => false, isMinimized: () => false,
    isMaximized: () => false, isFullScreen: () => false,
    webContents: { isDestroyed: () => false, send: (_, value) => events.push(value) },
  });
  let ear;
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      ear = this;
      this.shows = 0;
      this.webContents = Object.assign(new EventEmitter(), {
        isLoading: () => this.loading, send() {},
      });
    }
    loadURL(url) {
      this.html = decodeURIComponent(url);
      this.loading = true;
      schedule(() => { this.loading = false; this.webContents.emit('did-finish-load'); }, 1);
    }
    setBounds(b) { this.setPosition(b.x, b.y); }
    setPosition(x, y) { this.bounds = { x: x + (this.offset || 0), y }; this.emit('move'); }
    getBounds() { return this.bounds; }
    setOpacity(value) { this.opacity = value; }
    getOpacity() { return this.opacity; }
    showInactive() { this.visible = true; this.shows++; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return false; }
    isFocused() { return false; }
    setParentWindow() {}
    setResizable() {}
    close() { this.emit('closed'); }
  }
  const mod = {};
  vm.runInNewContext(readFileSync(require.resolve('../../electron/dockWidget.cjs'), 'utf8'), {
    process: { platform }, module: mod, Date: { now: () => now },
    require: name => name === 'electron' ? { BrowserWindow, screen, ipcMain, powerMonitor } : name === 'os' ? { release: () => release } : require(name),
    setTimeout: schedule, clearTimeout: key => timers.delete(key),
  });
  mod.exports.init({ getMainWindow: () => main });
  mod.exports.attach(main);
  const update = () => ipcMain.emit('dock-state', {}, { visible: true, items: [{ id: 'chat' }] });
  update();
  advance(1000);
  assert.deepEqual(events, [true]);
  return { main, ear, events, advance, update, timers, screen, powerMonitor };
}

test('temporary shift recovers without toggling inline navigation', () => {
  const { ear, advance, events } = setup();
  ear.setPosition(800, 150);
  advance(1300);
  assert.equal(ear.bounds.x, 900);
  assert.equal(ear.opacity, 1);
  assert.equal(ear.visible, true);
  assert.deepEqual(events, [true]);
});

test('persistent shift stops after three retries until focus returns', () => {
  const { main, ear, advance, events, timers, update } = setup();
  ear.offset = -100;
  ear.setPosition(900, 100);
  for (let i = 0; i < 50; i++) { update(); advance(200); }
  assert.equal(ear.shows, 4);
  assert.equal(timers.size, 0);
  assert.deepEqual(events, [true, false]);
  ear.offset = 0;
  main.focused = false;
  main.emit('blur');
  advance(100);
  main.focused = true;
  main.emit('focus');
  main.emit('move');
  advance(1000);
  assert.deepEqual(events, [true, false, true]);
});

test('edge fallback, display change, resume and cleanup', () => {
  const { main, ear, advance, events, screen, powerMonitor, timers } = setup();
  ear.setPosition(1440, 150);
  main.x = 640;
  main.emit('move');
  advance(500);
  assert.equal(ear.visible, false);
  screen.getDisplayMatching = () => ({ workArea: { x: 0, y: 0, width: 1700, height: 900 } });
  screen.emit('display-metrics-changed');
  advance(900);
  assert.deepEqual(events, [true, false, true]);
  ear.hide();
  powerMonitor.emit('resume');
  advance(200);
  assert.equal(ear.visible, true);
  main.emit('closed');
  assert.equal(timers.size, 0);
  assert.equal(screen.listenerCount('display-metrics-changed'), 0);
  assert.equal(powerMonitor.listenerCount('resume'), 0);
});

test('late moves after each verification cannot cause an endless retry loop', () => {
  const { ear, advance, events, timers } = setup();
  for (let i = 0; i < 4; i++) {
    ear.setPosition(900, 10);
    advance(4000);
  }
  assert.equal(ear.shows, 4);
  assert.equal(ear.visible, false);
  assert.equal(events.at(-1), false);
  assert.equal(timers.size, 0);
});

for (const [platform, release, material] of [
  ['linux', '6.1.0', undefined],
  ['win32', '10.0.19045', undefined],
  ['win32', '10.0.22631', 'acrylic'],
]) {
  test(`${platform} ${release} uses glass rail`, () => {
    const { ear } = setup(platform, release);
    assert.equal(ear.options.backgroundMaterial, material);
    assert.match(ear.html, /const IS_GLASS = true/);
    assert.match(ear.html, /backdrop-filter:blur/);
    assert.equal(ear.visible, true);
  });
}
