import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const code = ts.transpileModule(readFileSync(new URL("../../src/lib/recordZoom.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function setup(cropRecording) {
  const exports = {};
  let time = 100;
  vm.runInNewContext(code, {
    exports, performance: { now: () => time },
    require(name) {
      assert.equal(name, "./cropRecording");
      assert.ok(cropRecording, "unexpected video conversion");
      return { cropRecording };
    },
  });
  return { create: exports.createRecordZoom, advance: ms => { time += ms; } };
}

test("Live zoom clamps and resets without transcoding", async () => {
  const { create } = setup();
  const changes = [];
  const zoom = create(value => changes.push(value));
  let renders = 0;
  const off = zoom.subscribe(() => renders++);
  for (const x of [0, NaN, 2.14, 2.12, 4]) zoom.set(x);
  off();
  zoom.set(1);
  assert.equal(renders, 2);
  assert.deepEqual(changes, [2.1, 3, 1]);
  const file = {};
  assert.equal(await zoom.finish(file), file);
  assert.equal(create().get(), 1);
});

test("Direct recording keeps the original only when untouched and retains a return to 1x", async () => {
  const file = {};
  assert.equal(await setup().create().finish(file), file);
  const { create, advance } = setup((input, steps) => {
    assert.equal(input, file);
    return Array.from(steps, s => [s.time, s.value]);
  });
  const zoom = create();
  advance(500);
  zoom.set(2);
  advance(1250);
  zoom.set(1);
  assert.deepEqual(await zoom.finish(file), [[0.5, 2], [1.75, 1]]);
});
