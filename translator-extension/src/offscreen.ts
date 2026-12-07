/**
 * Скрытый документ расширения для захвата звука вкладки: сервис-воркеру
 * getUserMedia недоступен. Захваченная вкладка замолкает — её звук здесь же
 * возвращаем в колонки. Фразы — через фоновый скрипт (из этого документа
 * доступен только chrome.runtime), строки субтитров — туда же, а он — во вкладку.
 */
import { LiveCaptions } from "../../sux-chat-app/src/lib/live/captions";
import { sendPhrase, type CaptionLine, type ToBackground, type ToOffscreen } from "./shared";

let stream: MediaStream | null = null;
let playback: AudioContext | null = null;
let captions: LiveCaptions | null = null;
let lines: CaptionLine[] = [];
let error: string | null = null;

const post = () => void chrome.runtime.sendMessage({ type: "tab-lines", lines, error } satisfies ToBackground);

function stop() {
  captions?.close();
  captions = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  void playback?.close();
  playback = null;
  lines = [];
  error = null;
}

async function start(streamId: string, to: string, lang?: string) {
  stop();
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } } as unknown as MediaTrackConstraints,
    video: false,
  });
  playback = new AudioContext();
  playback.createMediaStreamSource(stream).connect(playback.destination);
  captions = new LiveCaptions({
    send: sendPhrase,
    to,
    lang,
    onLines: (next) => { lines = next; post(); },
    onError: (err) => { error = err; post(); },
  });
  captions.attach("tab", stream);
}

chrome.runtime.onMessage.addListener((msg: ToOffscreen, _sender, reply) => {
  if (msg?.target !== "offscreen") return;
  if (msg.type === "capture") {
    start(msg.streamId, msg.to, msg.lang).then(
      () => reply({ ok: true }),
      (e) => reply({ error: e instanceof Error ? e.message : String(e) }),
    );
    return true;
  }
  if (msg.type === "capture-stop") {
    stop();
    reply({ ok: true });
  }
});
