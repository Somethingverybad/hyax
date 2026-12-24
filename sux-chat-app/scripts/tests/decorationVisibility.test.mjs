import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

test("share viewport checks, pause cached chat stickers and dispose the last listener", () => {
  const ios = [], mutations = new Map(), document = Object.assign(new EventTarget(), { documentElement: {hasAttribute: () => false} });
  const env = {
    document,
    IntersectionObserver: class {
      constructor(run, options) { ios.push({run, options}); }
      observe() {} unobserve() {} disconnect() {}
    },
    MutationObserver: class {
      constructor(run) { this.run = run; }
      observe(el) { mutations.set(this.el = el, this.run); }
      disconnect() { mutations.delete(this.el); }
    },
  };
  const code = readFileSync(new URL("../../src/lib/decorationVisibility.ts", import.meta.url), "utf8");
  vm.runInNewContext(stripTypeScriptTypes(code).replace(/^export /gm, ""), env);
  let hidden = false;
  const layer = { hasAttribute: () => true, classList: { contains: () => hidden } };
  const events = [[], [], []];
  const elements = events.map(() => ({ parentElement: layer }));
  const stop = elements.map((el,i) => env.observeDecoration(el, v => events[i].push(v), i === 2 ? 80 : 0));
  assert.equal(ios.length, 2);
  assert.equal(mutations.size, 2);
  const entry = target => ({target, isIntersecting:true, intersectionRect:{width:10,height:10}});
  ios[0].run(elements.slice(0,2).map(entry));
  ios[1].run([entry(elements[2])]);
  stop[0]();
  hidden = true; mutations.get(layer)();
  hidden = false; mutations.get(layer)();
  document.hidden = true; document.dispatchEvent(new Event("visibilitychange"));
  document.hidden = false; document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(events[0], [false,true]);
  for (const calls of events.slice(1)) assert.deepEqual(calls, [false,true,false,true,false,true]);
  stop[1](); stop[2]();
  assert.equal(mutations.size, 0);
});
