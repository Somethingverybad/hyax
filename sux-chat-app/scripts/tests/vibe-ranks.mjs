import assert from "node:assert/strict";
import { monitoredVibe, vibePremium, vibeState } from "../../src/lib/vibeState.ts";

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

// 1526: opening the meter must not downgrade a Premium profile after GET /vibe.
for (const meter of [undefined, false, true]) {
  assert.equal(vibeState(11101, cfg, vibePremium(true, meter)).level.name, "Vibe Beast");
  assert.equal(vibeState(11101, cfg, vibePremium(false, meter)).level, diamond);
}
assert.equal(vibePremium(undefined, true), true);
assert.equal(vibePremium(undefined, false), false);
assert.equal(vibePremium(undefined, undefined), false);

// A reused username does not carry the former owner's grant.
const row = { username: "other", role: "admin", vibe: 11101, is_premium: false };
assert.equal(monitoredVibe(row, cfg).level, diamond);
assert.equal(monitoredVibe({ ...row, is_premium: true }, cfg).level.name, "Vibe Beast");
assert.equal(monitoredVibe({ ...row, is_premium: true, vibe: 599 }, cfg).level, diamond);
assert.equal(monitoredVibe({ ...row, is_premium: undefined, role: "premium" }, cfg).level.name, "Vibe Beast");
assert.equal(monitoredVibe({ ...row, is_premium: undefined, username: "knopech" }, cfg).level, diamond);
assert.equal(monitoredVibe({ ...row, is_premium: true, username: "knopech" }, cfg).level.name, "Vibe Beast");
assert.equal(monitoredVibe({ ...row, role: "premium", username: "knopech" }, cfg).level, diamond);
