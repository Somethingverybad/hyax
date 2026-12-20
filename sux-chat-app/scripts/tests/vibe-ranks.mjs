import assert from "node:assert/strict";
import { monitoredVibe, vibePremium, vibeState } from "../../src/lib/vibeState.ts";

const diamond = { name: "Бриллиантовый", min_vibe: 500, glow: true, color: "#94a3b8" };
const cfg = { levels: Object.freeze([diamond]), bar_length: 500 };
for (const [score, name] of [[650,"Здоровяк"], [850,"Скала"], [1100,"Тестостерон"],
  [1500,"Берсерк"], [2000,"Титан"], [3000,"Колосс"]]) {
  assert.equal(vibeState(score - 1, cfg, true).next.name, name);
  const state = vibeState(score, cfg, true);
  assert.equal(state.level.name, name);
  assert.ok(state.level.emblem);
  assert.equal(state.fill, 0);
  assert.equal(vibeState(score, cfg).level, diamond);
  assert.equal(vibeState(score, cfg, false).next, null);
}
assert.equal(vibeState(575, cfg, true).fill, 0.5);
assert.equal(vibeState(-1, cfg, true).level.name, "В минусе");
assert.equal(vibeState(4000, cfg, true).fill, 1);
assert.equal(vibeState(4000, { ...cfg, levels: [] }, true).level, null);
assert.equal(vibeState(900, { ...cfg, levels: [{ ...diamond, min_vibe: 900 }] }, true).next.min_vibe, 1050);

// 1526: opening the meter must not downgrade a Premium profile after GET /vibe.
for (const meter of [undefined, false, true]) {
  assert.equal(vibeState(11101, cfg, vibePremium(true, meter)).level.name, "Колосс");
  assert.equal(vibeState(11101, cfg, vibePremium(false, meter)).level, diamond);
}
assert.equal(vibePremium(undefined, true), true);
assert.equal(vibePremium(undefined, false), false);
assert.equal(vibePremium(undefined, undefined), false);

// The public profile and older meter responses can both omit is_premium.
const peerRank = (username, meter, profile) =>
  vibeState(3000, cfg, vibePremium(profile, meter, username)).level.name;
assert.equal(peerRank("knopech"), "Колосс");
assert.equal(peerRank(" KnOpEcH "), "Колосс");
assert.equal(peerRank("knopech", false), diamond.name);
assert.equal(peerRank("knopech", undefined, false), diamond.name);
assert.equal(peerRank("other"), diamond.name);
assert.equal(peerRank("other", true), "Колосс");
assert.equal(peerRank("other", undefined, true), "Колосс");

const row = { username: "other", role: "admin", vibe: 11101, is_premium: false };
assert.equal(monitoredVibe(row, cfg).level, diamond);
assert.equal(monitoredVibe({ ...row, is_premium: true }, cfg).level.name, "Колосс");
assert.equal(monitoredVibe({ ...row, is_premium: true, vibe: 649 }, cfg).level, diamond);
assert.equal(monitoredVibe({ ...row, is_premium: undefined, role: "premium" }, cfg).level.name, "Колосс");
assert.equal(monitoredVibe({ ...row, is_premium: undefined, username: "knopech" }, cfg).level.name, "Колосс");
assert.equal(monitoredVibe({ ...row, role: "premium", username: "knopech" }, cfg).level, diamond);
