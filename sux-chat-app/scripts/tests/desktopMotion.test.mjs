import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const code = stripTypeScriptTypes(readFileSync(new URL("../../src/lib/desktopMotion.ts",import.meta.url),"utf8"))
  .replace(/^import .*$/gm,"").replace(/^export /gm,"");
function setup(desktop = true) {
  let focus = true, hidden = false, timer, mutation;
  const events = {};
  const env = {
    document: {
      hasFocus: () => focus,
      documentElement: { hasAttribute: () => hidden, toggleAttribute() {} },
      addEventListener: (key, fn) => { events[key] = fn; },
    },
    window: {
      electronAPI: desktop ? {} : undefined,
      addEventListener: (key, fn) => { events[key] = fn; },
      setTimeout: fn => { timer = fn; return 1; },
      clearTimeout: () => { timer = null; },
    },
    MutationObserver: class { constructor(fn) { mutation = fn; } observe() {} },
  };
  const isPaused = vm.runInNewContext(code + "\ndesktopMotionPaused", env);
  const changes = [];
  const unsubscribe = env.subscribeDesktopMotion(() => changes.push(isPaused()));
  return {changes, unsubscribe, tick: () => timer?.(), hide(v) {hidden = v; mutation?.();},
    focus(v) {focus = v; events[v ? "focus" : "blur"]?.();}};
}

test("desktop pauses decoration on sustained blur and resumes only when visible and focused", () => {
  const app = setup();
  app.focus(false); app.focus(true); app.tick();
  assert.deepEqual(app.changes, []);
  app.focus(false); app.tick();
  app.hide(true); app.focus(true);
  assert.deepEqual(app.changes,[true]);
  app.hide(false); app.hide(true);
  assert.deepEqual(app.changes,[true,false,true]);
  app.unsubscribe(); app.hide(false);
  assert.equal(app.changes.length,3);
});
test("browser and mobile do not use Electron background policy", () => {
  const app = setup(false);
  app.focus(false); app.tick();
  assert.deepEqual(app.changes,[]);
});

test("sticker menu and desktop pause must both release before playback resumes", () => {
  let paused = false, notify;
  const env = {
    desktopMotionPaused: () => paused,
    subscribeDesktopMotion: fn => { notify = fn; },
  };
  const source = readFileSync(new URL("../../src/lib/tgsPlayer.ts", import.meta.url), "utf8");
  const live = vm.runInNewContext(stripTypeScriptTypes(source, { mode: "transform" })
    .replace(/^import .*$/gm, "").replace(/^export /gm, "") + "\nlive", env);
  const calls = [];
  live.add({hold: value => { calls.push(value); return true; }});
  env.pauseTgs(true);
  paused = true; notify();
  env.pauseTgs(false);
  assert.deepEqual(calls, [true]);
  paused = false; notify();
  assert.deepEqual(calls, [true, false]);
  env.pauseTgs(true);
  paused = true; notify();
  paused = false; notify();
  assert.equal(calls.at(-1), true);
  env.pauseTgs(false);
  assert.equal(calls.at(-1), false);
});
