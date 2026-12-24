import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { edits, sceneSound, searchActions } from "../../src/lib/actionScenes.ts";

const list = [
  { slug: "wave", name: "Помахать", verb: "машет", emoji: "👋" },
  { slug: "wink", name: "Подмигнуть", verb: "подмигнул", emoji: "😉" },
  { slug: "edit-cinema", name: "Показать кино", verb: "показал", emoji: "🎬", name_ko: "영화" },
  { slug: "mog", name: "Победить", verb: "победил", emoji: "🗿" },
  { slug: "edit-unknown", name: "Показать", verb: "показал", emoji: "❓" },
];
const results = query => searchActions(list, query).map(a => a.slug);
test("mixed action search preserves order within each category", () => {
  assert.deepEqual(results(" ПО "), ["wave", "edit-cinema", "wink", "mog"]);
  assert.deepEqual(results(" "), ["wave", "wink"]);
  assert.deepEqual(results("❓"), []);
});
test("scene alias, localized label, emoji and verb", () => {
  for (const q of ["CINEMA", "영화", "🎬️", "показал"]) assert.deepEqual(results(q), ["edit-cinema"]);
  assert.deepEqual(results("машет"), ["wave"]);
  assert.deepEqual(results("MOG"), ["mog"]);
});
test("all scene sound paths exist in the app", () => {
  for (const scene of ["mog", ...Object.keys(edits)]) {
    assert.ok(existsSync(new URL("../../public" + sceneSound(scene), import.meta.url)));
  }
});
