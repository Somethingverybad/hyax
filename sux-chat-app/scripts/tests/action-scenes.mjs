import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { edits, sceneFor } from "../../src/lib/actionScenes.ts";
import { actionTemplate, sceneCaption } from "../../src/lib/actionText.ts";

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

for (const slug of ["mog", ...Object.keys(edits).map(key => "edit-" + key)]) {
  for (const lang of ["ru", "en", "ko"]) {
    const variants = new Set();
    for (let i = 0; i < 10; i++) {
      const key = "message-" + i;
      const caption = sceneCaption({ slug }, lang, "alice", "bob", key);
      assert.equal(caption.match(/@alice/g)?.length, 1);
      assert.equal(caption.match(/@bob/g)?.length, 1);
      for (const view of ["self", "you", "third"]) {
        const tpl = actionTemplate({ slug }, lang, view, key);
        assert.equal(tpl.replace("{who}", "alice").replace("{whom}", "bob"), caption);
      }
      variants.add(caption);
    }
    assert.equal(variants.size, slug === "edit-mewing" ? 5 : 3);
  }
}
const wink = {slug: "wink", verb: "подмигивает"};
assert.equal(actionTemplate(wink, "ru", "self", "123"), actionTemplate(wink, "ru", "self"));
