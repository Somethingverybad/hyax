/**
 * Google Meet и Zoom в браузере: голоса собеседников приходят скрытыми
 * <audio data-wyx-lt> (hook.ts), каждый режем на фразы и показываем
 * субтитры с переводом (общий код приложения — sux-chat-app/src/lib/live).
 * Кнопка «WYX» появляется, когда пошёл звонок, и включает субтитры.
 */
import { LiveCaptions } from "../../sux-chat-app/src/lib/live/captions";
import { createOverlay, type Overlay } from "./overlay";
import { getSettings, onSettings, saveSettings, sendPhrase, type Settings } from "./shared";

let settings: Settings | null = null;
let captions: LiveCaptions | null = null;
let overlay: Overlay | null = null;
const streams = new Map<string, MediaStream>();

function scan() {
  const found = new Set<string>();
  for (const el of document.querySelectorAll<HTMLAudioElement>("audio[data-wyx-lt]")) {
    const stream = el.srcObject;
    const key = el.dataset.wyxLt!;
    if (!(stream instanceof MediaStream) || !stream.getAudioTracks().some((t) => t.readyState === "live")) continue;
    found.add(key);
    streams.set(key, stream);
  }
  for (const key of [...streams.keys()]) if (!found.has(key)) streams.delete(key);
  update();
}

function update() {
  if (!settings) return;
  const inCall = streams.size > 0;
  if (inCall && !overlay) {
    overlay = createOverlay(() => {
      // Клик — жест пользователя: тут же будим звук, иначе Chrome его не пустит.
      void captions?.resume();
      void saveSettings({ captions: !settings!.captions });
    });
  }
  overlay?.setPill(inCall ? (settings.captions ? "WYX · субтитры" : "WYX · субтитры выкл.") : null, settings.captions);

  const want = inCall && settings.captions;
  if (!want) {
    captions?.close();
    captions = null;
    overlay?.setLines([]);
    overlay?.setStatus(null);
    return;
  }
  if (!captions) {
    captions = new LiveCaptions({
      send: sendPhrase,
      to: settings.myLang,
      lang: settings.peerLang || undefined,
      onLines: (lines) => overlay?.setLines(lines),
      onError: (err) => overlay?.setStatus(err),
    });
  }
  captions.setTarget(settings.myLang);
  captions.setLang(settings.peerLang || undefined);
  for (const [key, stream] of streams) captions.attach(key, stream);
  captions.keepOnly([...streams.keys()]);
}

void getSettings().then((s) => {
  settings = s;
  scan();
});
onSettings((s) => {
  settings = s;
  update();
});
// hook.ts кладёт элементы прямо в <html> — следим только за его детьми.
new MutationObserver(scan).observe(document.documentElement, { childList: true });
// Дорожка может закончиться без удаления элемента — сверяемся и по таймеру.
window.setInterval(scan, 3000);
