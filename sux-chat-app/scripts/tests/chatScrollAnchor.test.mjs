import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const source = readFileSync(new URL("../../src/lib/chatScrollAnchor.ts", import.meta.url), "utf8");
const api = {};
vm.runInNewContext(stripTypeScriptTypes(source).replace(/^export /gm, ""), api);

function history() {
  const scroller = { scrollTop: 5000, clientHeight: 732, getBoundingClientRect: () => ({ top: 28 }) };
  const feed = {
    getBoundingClientRect: () => ({ top: 28 - scroller.scrollTop }),
    querySelectorAll: () => rows,
  };
  const rows = Array.from({length: 120}, (_, i) => ({
    parentElement: feed, offsetTop: i * 100, offsetHeight: 92,
  }));
  const anchor = api.captureChatAnchor(scroller, feed);
  assert.equal(anchor.row, rows[50]);
  return { scroller, anchor, adjust: () => api.compensateChatAnchor(scroller, feed, anchor) };
}

test("history insertion and late media preserve the intervening wheel delta exactly once", () => {
  const { scroller, anchor, adjust } = history();
  scroller.scrollTop -= 714;
  anchor.row.offsetTop += 4400;
  assert.equal(adjust(), 4400);
  assert.equal(adjust(), 0);
  scroller.scrollTop -= 350;
  anchor.row.offsetTop += 267;
  adjust();
  assert.equal(scroller.scrollTop, 5000 - 714 + 4400 - 350 + 267);
});

test("scroll alone, hidden chats and removed rows do not rewind the reader", () => {
  const { scroller, anchor, adjust } = history();
  scroller.scrollTop -= 500;
  assert.equal(adjust(), 0);
  scroller.clientHeight = 0;
  anchor.row.offsetTop = 0;
  assert.equal(adjust(), 0);
  scroller.clientHeight = 732;
  anchor.row.parentElement = null;
  assert.equal(adjust(), 0);
  assert.equal(scroller.scrollTop, 4500);
});
