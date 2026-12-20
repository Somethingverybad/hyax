import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const code = ts.transpileModule(readFileSync(new URL("../../src/lib/recordZoom.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function setup(cropRecording, joinCamera) {
  const exports = {};
  let time = 100;
  vm.runInNewContext(code, {
    exports, performance: { now: () => time },
    require(name) {
      if (name === "./joinCamera" && joinCamera) return { joinCamera };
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

test("Camera cuts retain zoom, reset relative timestamps and mirror only the front camera", async () => {
  const { create, advance } = setup(null, parts => Array.from(parts, p => [
    p.file, p.mirror, Array.from(p.steps, s => [s.time, s.value]),
  ]));
  const zoom = create();
  assert.equal(await zoom.join("front", true), null);
  advance(500);
  zoom.set(2);
  advance(1400);
  zoom.cut("front", true);
  advance(350);
  zoom.set(1.5);
  zoom.cut("rear", false);
  advance(800);
  zoom.set(1);
  assert.deepEqual(await zoom.join("front2", true), [
    ["front", true, [[0.5, 2]]],
    ["rear", false, [[0, 2], [0.35, 1.5]]],
    ["front2", true, [[0, 1.5], [0.8, 1]]],
  ]);
});

test("An empty middle or final camera segment keeps earlier video and the next zoom timeline", async () => {
  const { create, advance } = setup(null, parts => Array.from(parts, part => [
    part.file, Array.from(part.steps, s => [s.time, s.value]),
  ]));
  const zoom = create();
  zoom.cut(null, false);
  assert.equal(zoom.hasParts(), false);
  zoom.cut("front", true);
  advance(600);
  zoom.set(2);
  zoom.cut(null, false);
  assert.equal(zoom.hasParts(), true);
  assert.deepEqual(await zoom.join(null, false), [["front", [[0, 1]]]]);
  advance(400);
  zoom.set(1);
  assert.deepEqual(await zoom.join("rear", false), [
    ["front", [[0, 1]]], ["rear", [[0, 2], [0.4, 1]]],
  ]);
});
