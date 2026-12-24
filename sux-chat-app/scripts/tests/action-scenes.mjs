import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { sceneJoke, withSceneJoke } from "../../src/lib/sceneJokes.ts";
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
    const count = slug === "edit-mewing" ? 15 : 13;
    for (let i = 0; i < count; i++) {
      const key = "message.j" + i;
      const caption = sceneCaption({ slug }, lang, "alice", "bob", key);
      assert.equal(caption.match(/@alice/g)?.length, 1);
      assert.equal(caption.match(/@bob/g)?.length, 1);
      for (const view of ["self", "you", "third"]) {
        const tpl = actionTemplate({ slug }, lang, view, key);
        assert.equal(tpl.replace("{who}", "alice").replace("{whom}", "bob"), caption);
      }
      variants.add(caption);
    }
    assert.equal(variants.size, count);
    const scene = sceneFor(slug);
    let previous = "legacy-id";
    for (let i = 0; i < 1000; i++) {
      const next = withSceneJoke(scene, crypto.randomUUID(), [previous, "pending.j2"]);
      assert.match(next, /^[A-Za-z0-9_.:-]{1,64}$/);
      assert.notEqual(sceneJoke(scene, lang, previous), sceneJoke(scene, lang, next));
      assert.notEqual(sceneJoke(scene, lang, "pending.j2"), sceneJoke(scene, lang, next));
      previous = next;
    }
  }
}
const wink = {slug: "wink", verb: "подмигивает"};
assert.equal(actionTemplate(wink, "ru", "self", "123"), actionTemplate(wink, "ru", "self"));
