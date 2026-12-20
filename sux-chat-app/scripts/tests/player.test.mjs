import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../../src/lib/player.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function setup(signMedia = async (s) => s) {
  let audio;
  const pending = [];
  class Audio {
    paused = true;
    listeners = new Map();
    loads = 0;
    constructor() { audio = this; }
    pause() { this.paused = true; this.onpause?.(); }
    load() { this.loads++; }
    removeAttribute() { this.src = ''; }
    addEventListener(name, fn) { this.listeners.set(name, fn); }
    removeEventListener(name, fn) { if (this.listeners.get(name) === fn) this.listeners.delete(name); }
    play() {
      return new Promise((resolve, reject) => pending.push({
        resolve: () => { this.paused = false; this.onplay?.(); resolve(); }, reject,
      }));
    }
  }
  const exports = {};
  const actions = new Map();
  const mediaSession = {
    setActionHandler(action, handler) { actions.set(action, handler); },
    setPositionState() { this.positionCleared = true; },
  };
  vm.runInNewContext(code, {
    exports, Audio, navigator: {mediaSession}, window: {MediaMetadata: class { constructor(data) { Object.assign(this, data); } }}, localStorage: { getItem: () => null },
    require: (name) => name === 'react' ? {} : name.includes('applog')
      ? { applog: { info() {}, warn() {} } } : { api: { signMedia }, mediaUrl: (s) => s },
  });
  return { p: exports, mediaSession, actions, pending, audio: () => audio };
}
const voice = (id) => ({ id, raw: `/${id}.m4a`, title: id, kind: 'voice' });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('two consecutive voices reload the same audio element', async () => {
  const h = setup();
  const first = h.p.playQueue([voice('one'), voice('two')], 0);
  await tick(); h.pending[0].resolve(); await first;
  const el = h.audio();
  el.onended(); await tick();
  assert.equal(h.audio(), el);
  assert.equal(el.src, '/two.m4a');
  assert.equal(el.loads, 2);
  h.pending[1].resolve(); await tick();
  assert.equal(h.p.currentTrack().id, 'two');
  assert.equal(h.p.playerState().playing, true);
});

test('an aborted old play cannot stop the next voice', async () => {
  const h = setup();
  const first = h.p.playQueue([voice('one')], 0, { at: 5 });
  await tick();
  const second = h.p.playQueue([voice('two')], 0);
  await tick();
  assert.equal(h.audio().listeners.has('loadedmetadata'), false);
  h.pending[1].resolve(); await second;
  h.pending[0].reject(new Error('AbortError')); await first;
  assert.equal(h.p.currentTrack().id, 'two');
  assert.equal(h.p.playerState().playing, true);
});

test('stop invalidates a pending signed URL', async () => {
  let finish;
  const h = setup(() => new Promise((resolve) => { finish = resolve; }));
  const start = h.p.playQueue([{ ...voice('one'), raw: 's3://one' }], 0);
  h.p.stop(); finish('/signed.m4a'); await start;
  assert.equal(h.audio(), undefined);
  assert.equal(h.p.currentTrack(), null);
});

test('failed play clears selection so tapping the voice retries loading', async () => {
  const h = setup();
  const first = h.p.playQueue([voice('one')], 0);
  await tick(); h.pending[0].reject(new Error('NotSupportedError')); await first;
  assert.equal(h.p.currentTrack(), null);
  const retry = h.p.playQueue([voice('one')], 0);
  await tick(); h.pending[1].resolve(); await retry;
  assert.equal(h.p.playerState().playing, true);
});

test('pause retains Now Playing, closing clears metadata and remote controls', async () => {
  const h = setup();
  const start = h.p.playQueue([voice('voice')], 0);
  await tick(); h.pending[0].resolve(); await start;
  h.actions.get('pause')();
  assert.equal(h.mediaSession.metadata.title, 'voice');
  assert.equal(h.mediaSession.playbackState, 'paused');
  h.actions.get('pause')();
  assert.equal(h.pending.length, 1);
  h.p.stop();
  h.audio().onpause();
  assert.equal(h.mediaSession.metadata, null);
  assert.equal(h.mediaSession.playbackState, 'none');
  assert.equal(h.mediaSession.positionCleared, true);
  for (const key of ['play','pause','nexttrack','previoustrack']) assert.equal(h.actions.get(key), null);
  const replay = h.p.playQueue([voice('new')], 0);
  await tick(); h.pending[1].resolve(); await replay;
  assert.equal(h.mediaSession.metadata.title, 'new');
  h.audio().onended(); await tick();
  assert.equal(h.mediaSession.metadata, null);
});
