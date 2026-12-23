import assert from "node:assert/strict";
import { vibeState } from "../../src/lib/vibeState.ts";

const diamond = { name: "Бриллиантовый", min_vibe: 500, glow: true, color: "#94a3b8" };
const cfg = { levels: Object.freeze([diamond]), bar_length: 500 };
for (const [score, name] of [[575,"Viber"], [650,"Здоровяк"], [850,"Скала"], [1100,"Тестостерон"],
  [1300,"Vibe Hunter"], [1500,"Берсерк"], [2000,"Титан"], [2500,"Vibe Train"],
  [3000,"Колосс"], [4000,"Vibe Beast"], [5000,"Аурафармер"]]) {
  assert.equal(vibeState(score - 1, cfg, true).next.name, name);
  const state = vibeState(score, cfg, true);
  assert.equal(state.level.name, name);
  assert.ok(state.level.emblem);
  assert.equal(state.fill, 0);
  assert.equal(vibeState(score, cfg).level, diamond);
  assert.equal(vibeState(score, cfg, false).next, null);
}
assert.equal(vibeState(574, cfg, true).level, diamond);
assert.equal(vibeState(-1, cfg, true).level.name, "В минусе");
assert.equal(vibeState(2499, cfg, true).level.name, "Титан");
assert.equal(vibeState(2750, cfg, true).fill, 0.5);
assert.equal(vibeState(3500, cfg, true).fill, 0.5);
assert.equal(vibeState(4999, cfg, true).level.name, "Vibe Beast");
assert.equal(vibeState(5000, cfg, true).next, null);
assert.equal(vibeState(5500, cfg, true).fill, 1);
assert.equal(vibeState(4000, { ...cfg, levels: [] }, true).level, null);
assert.equal(vibeState(900, { ...cfg, levels: [{ ...diamond, min_vibe: 900 }] }, true).next.min_vibe, 975);
