import test from "node:test";
import assert from "node:assert/strict";
import { promptForPermission } from "../../src/lib/pushPrompt.ts";

test("only prompt where a system request is possible", () => {
  assert.equal(promptForPermission("prompt", false), "request");
  assert.equal(promptForPermission("prompt-with-rationale", false), "request");
  assert.equal(promptForPermission("denied", false), "settings");
  assert.equal(promptForPermission("granted", false), null);
  assert.equal(promptForPermission("unknown", false), null);
});

test("device opt-out suppresses every reminder", () => {
  for (const state of ["prompt", "prompt-with-rationale", "denied", "granted"])
    assert.equal(promptForPermission(state, true), null);
});
