import assert from "node:assert/strict";
import { vibeState } from "../../src/lib/vibeState.ts";

const diamond = { name: "Бриллиантовый", min_vibe: 500, glow: true, color: "#94a3b8" };
const cfg = { levels: Object.freeze([diamond]), bar_length: 500 };
const ranks = [
  [600, "Viber"],
  [900, "Здоровяк"],
  [1100, "Скала"],
  [1300, "Тестостерон"],
  [1450, "Vibe Hunter"],
  [2000, "Берсерк"],
  [2200, "Титан"],
  [5000, "Vibe Train"],
  [9000, "Колосс"],
  [11000, "Vibe Beast"],
  [13500, "Аурафармер"],
  [17500, "Mega Viber"],
  [20000, "Vibe Copter"],
  [25000, "Giga Viber"],
  [40000, "Tera Viber"],
];
let previous = diamond;
for (const [score, name] of ranks) {
  const before = vibeState(score - 1, cfg, true);
  assert.equal(before.level.name, previous.name);
  assert.equal(before.next.name, name);
  assert.equal(vibeState((previous.min_vibe + score) / 2, cfg, true).fill, 0.5);
  const state = vibeState(score, cfg, true);
  assert.equal(state.level.name, name);
  assert.ok(state.level.emblem);
  assert.equal(state.fill, 0);
  assert.equal(vibeState(score, cfg).level, diamond);
  assert.equal(vibeState(score, cfg, false).next, null);
  previous = state.level;
}
assert.equal(vibeState(-1, cfg, true).level.name, "В минусе");
assert.equal(vibeState(9046, cfg, true).level.name, "Колосс");
assert.equal(vibeState(11117, cfg, true).level.name, "Vibe Beast");
assert.equal(vibeState(13752, cfg, true).level.name, "Аурафармер");
assert.equal(vibeState(40000, cfg, true).next, null);
assert.equal(vibeState(40500, cfg, true).fill, 1);
assert.equal(vibeState(14000, { ...cfg, levels: [] }, true).level, null);
assert.equal(vibeState(900, { ...cfg, levels: [{ ...diamond, min_vibe: 900 }] }, true).next.min_vibe, 1000);
