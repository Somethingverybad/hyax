/**
 * Субтитры на любой вкладке, звук которой переводится целиком (захват
 * вкладки — offscreen.ts). Фоновый скрипт вставляет этот скрипт по кнопке в
 * окне расширения и шлёт сюда готовые строки.
 */
import { createOverlay } from "./overlay";
import type { ToTab } from "./shared";

declare global {
  interface Window { __wyxTabOverlay?: boolean }
}

if (!window.__wyxTabOverlay) {
  window.__wyxTabOverlay = true;
  const overlay = createOverlay(() => void chrome.runtime.sendMessage({ type: "tab-stop" }));
  overlay.setPill("WYX · остановить субтитры", true);
  overlay.setStatus("Слушаю вкладку…");
  const listener = (msg: ToTab) => {
    if (msg.type === "lines") {
      overlay.setLines(msg.lines);
      overlay.setStatus(msg.error);
    } else if (msg.type === "tab-stopped") {
      overlay.destroy();
      chrome.runtime.onMessage.removeListener(listener);
      window.__wyxTabOverlay = false;
    }
  };
  chrome.runtime.onMessage.addListener(listener);
}
