import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const src = readFileSync(new URL("../../src/api/client.ts", import.meta.url), "utf8");
const start = src.indexOf("async function uploadWithProgress(");
const fn = stripTypeScriptTypes(src.slice(start, src.indexOf("\n}", start) + 2));

function simulate(status, web = true) {
  const calls = [];
  const data = new FormData();
  data.append("file", new Blob([new Uint8Array(207 * 1024)]), "photo.jpg");
  class Xhr {
    upload = {};
    open() {}
    setRequestHeader() {}
    send(body) {
      calls.push(["bridge", body === data]);
      this.status = 200;
      this.responseText = '{"file_url":"saved"}';
      this.onload();
    }
  }
  const browser = {
    open() {}, setRequestHeader() {},
    send(body) {
      calls.push(["web", body === data]);
      this.status = status;
      if (!status) this.onerror();
      else this.onload();
    },
  };
  const upload = vm.runInNewContext(fn + "\nuploadWithProgress", {
    XMLHttpRequest: Xhr, window: { CapacitorWebXMLHttpRequest: browser },
    Blob, performance, getFreshAccessToken: async () => "test",
    keepScreenAwake() {}, safePath: () => "/upload/", applog: {info(){}, warn(){}, error(){}},
    LError: Error, tr: s => s, originOf: () => null, isUploadCancelled: () => false,
  });
  return { calls, result: upload("/upload/", data, () => {}, undefined, undefined, web) };
}

test("Android wall retries a WebView network failure once through the chat bridge", async () => {
  const { calls, result } = simulate(0);
  assert.equal((await result).file_url, "saved");
  assert.deepEqual(calls, [["web", true], ["bridge", true]]);
});
test("no bridge retry after HTTP refusal or success", async () => {
  for (const status of [403, 201]) {
    const { calls, result } = simulate(status);
    if (status === 403) await assert.rejects(result, {status});
    else await result;
    assert.deepEqual(calls, [["web", true]]);
  }
});
test("chat still uploads through the bridge directly", async () => {
  const { calls, result } = simulate(0, false);
  await result;
  assert.deepEqual(calls, [["bridge", true]]);
});
