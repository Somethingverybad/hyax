import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../../src/lib/avatarStream.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function setup() {
  const timers = new Map();
  let id = 0;
  const window = {
    setTimeout(fn) { timers.set(++id, fn); return id; },
    clearTimeout(key) { timers.delete(key); },
  };
  function tick() {
    for (const [key, fn] of [...timers]) if (timers.delete(key)) fn();
  }
  const exports = {};
  vm.runInNewContext(code, { window, exports });
  function add(src = 'blob:one') {
    const track = Object.assign(new EventTarget(), {
      readyState: 'live', stop() { this.readyState = 'ended'; },
    });
    const stream = { getTracks: () => [track], getAudioTracks: () => [], getVideoTracks: () => [track] };
    const video = Object.assign(new EventTarget(), {
      src, paused: false, readyState: 4, srcObject: null, captureStream: () => stream,
      play: async () => { video.paused = false; },
    });
    return { video, track, stream, remove: exports.registerAvatar(video) };
  }
  return { add, tick, timers };
}

test('share only four identical visible cached sources and unwind on scroll', () => {
  const { add, tick, timers } = setup();
  const group = [add(), add(), add()];
  const other = add('blob:two');
  assert.equal(add('https://example.org/test.mp4').remove, undefined);
  tick();
  assert.ok(group.every(x => !x.video.srcObject));
  const extra = add();
  extra.remove();
  tick();
  assert.ok(group.every(x => !x.video.srcObject));
  const fourth = add();
  tick();
  assert.equal(group[1].video.srcObject, group[0].stream);
  assert.equal(other.video.srcObject, null);
  fourth.remove();
  assert.equal(group[0].track.readyState, 'ended');
  assert.ok(group.every(x => !x.video.srcObject));
  assert.equal(timers.size, 0);
});

test('replace source after unmount, restore native playback if track ends', () => {
  const { add, tick } = setup();
  const [a,b,c,d,e] = Array.from({length:5}, () => add());
  tick();
  a.remove();
  tick();
  assert.equal(c.video.srcObject, b.stream);
  b.track.dispatchEvent(new Event('ended'));
  assert.ok([b,c,d,e].every(x => !x.video.srcObject));
});

test('capture denied or stalled leaves ordinary videos', () => {
  for (const denied of [true,false]) {
    const { add, tick } = setup();
    const group = [add(), add(), add(), add()];
    if (denied) group[0].video.captureStream = () => { throw Error('denied'); };
    tick();
    if (!denied) group[1].video.readyState = 0;
    tick();
    assert.ok(group.every(x => !x.video.srcObject));
  }
});
