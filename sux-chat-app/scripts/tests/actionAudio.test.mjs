import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

function audioHarness() {
  const trace = [];
  const settings = { sfx_actions: true, sfx_send: false };
  class AudioContext {
    state = "interrupted";
    async resume() { trace.push("resume"); this.state = "running"; }
    async decodeAudioData() { return {}; }
    createGain() { return { gain: {}, connect() {} }; }
    createBufferSource() {
      return { connect(gain) { return gain; }, start() { trace.push("start"); }, stop() { this.onended(); } };
    }
  }
  const env = {
    document: { hidden: false }, navigator: {},
    window: { AudioContext, clearTimeout() {}, setTimeout() {} },
    getSetting: key => settings[key],
    fetch: async () => {
      trace.push("fetch");
      if (trace.filter(t => t === "fetch").length === 1) throw Error("offline");
      return { arrayBuffer: async () => ({}) };
    },
  };
  const source = readFileSync(new URL("../../src/lib/sfx.ts", import.meta.url), "utf8");
  vm.runInNewContext(stripTypeScriptTypes(source).replace(/^import .*$/gm, "").replace(/^export /gm, ""), env);
  return { env, settings, trace };
}

test("action sound resumes in gesture, retries failed load and ignores disabled send ding", async () => {
  const { env, trace } = audioHarness();
  const url = "/sounds/mog-808.mp3";
  env.prepareActionSound(url);
  assert.deepEqual(trace, ["resume", "fetch"]);
  await new Promise(resolve => setImmediate(resolve));
  await env.playSfx("/sounds/send.mp3");
  const stop = await env.playSfx(url);
  stop();
  assert.deepEqual(trace, ["resume", "fetch", "fetch", "start"]);
});

test("disabled action sound and hidden page do not start an audio session", () => {
  const { env, settings, trace } = audioHarness();
  settings.sfx_actions = false;
  env.prepareActionSound("/sounds/mog-808.mp3");
  settings.sfx_actions = true;
  env.document.hidden = true;
  env.prepareActionSound("/sounds/mog-808.mp3");
  assert.deepEqual(trace, []);
});
