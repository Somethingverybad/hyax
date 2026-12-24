import test from "node:test";
import assert from "node:assert/strict";
import { canRetryMessage, recoverPush } from "../../src/lib/deliveryRecovery.ts";

const url = "https://hyax.ru/api/messages/";
const post = { method: "POST", body: JSON.stringify({ chat: "abc", client_id: "m-1.2:3" }) };

test("only a deduplicated message can retry", () => {
  assert.ok(canRetryMessage(url, post));
  assert.ok(!canRetryMessage(url + "edit/", post));
  assert.ok(!canRetryMessage(url, { ...post, signal: AbortSignal.abort() }));
  for (const client_id of ["", null, undefined, "bad id", "a".repeat(65)]) {
    assert.ok(!canRetryMessage(url, { ...post, body: JSON.stringify({chat: "abc", client_id}) }));
  }
  assert.ok(!canRetryMessage(url, { ...post, body: "not JSON" }));
});

test("temporary iOS failure recovers on second attempt", async () => {
  let calls = 0;
  const delays = [];
  assert.equal(await recoverPush(async () => { if (++calls === 1) throw Error(); },
    () => true, async ms => delays.push(ms)), true);
  assert.deepEqual(delays, [2000]);
  assert.equal(calls, 2);
});

test("stop on account change and cap retries for persistent outages", async () => {
  for (const change of [true, false]) {
    let current = true, calls = 0;
    assert.equal(await recoverPush(async () => { calls++; throw Error(); },
      () => current, async () => { current = !change; }), false);
    assert.equal(calls, change ? 1 : 3);
  }
});
