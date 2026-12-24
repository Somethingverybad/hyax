import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { edits, sceneFor } from "../../src/lib/actionScenes.ts";
import { sceneCaption } from "../../src/lib/actionText.ts";

for (const key of Object.keys(edits)) {
  assert.equal(sceneFor("edit-" + key), key);
  assert.ok(existsSync(new URL("../../public/sounds/actions/" + key + ".mp3", import.meta.url)));
}
assert.equal(sceneFor("mog"), "mog");
for (const slug of [undefined, "wink", "edit-unknown", "edit-__proto__", "edit-../mog"]) {
  assert.equal(sceneFor(slug), undefined);
}
for (const lang of ["ru", "en", "ko"]) {
  const a = {slug: "edit-check", ["phrase_" + lang + "_self"]: "@{who} → @{whom}"};
  assert.equal(sceneCaption(a, lang, "alice", "bob"), "@alice → @bob");
}
