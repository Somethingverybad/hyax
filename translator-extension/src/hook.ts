/**
 * Скрипт в мире страницы (Google Meet, Zoom в браузере), до её собственных
 * скриптов: оборачиваем RTCPeerConnection и каждую входящую дорожку звука —
 * это голоса собеседников — кладём в скрытый <audio data-wyx-lt>.
 *
 * Зачем элемент: объекты страницы не передать в изолированный мир
 * расширения (page.ts), а DOM у миров общий — page.ts берёт поток из
 * srcObject. Элемент без звука; заодно он обходит особенность Chrome, где
 * удалённая дорожка WebRTC без медиаэлемента отдаёт в Web Audio тишину.
 */
type PC = typeof RTCPeerConnection & { __wyxHooked?: boolean };

(() => {
  const Native = window.RTCPeerConnection as PC | undefined;
  if (!Native || Native.__wyxHooked) return;
  let seq = 0;
  const seen = new WeakSet<MediaStreamTrack>();

  const expose = (track: MediaStreamTrack) => {
    if (track.kind !== "audio" || seen.has(track)) return;
    seen.add(track);
    const el = document.createElement("audio");
    el.dataset.wyxLt = String(++seq);
    el.muted = true;
    el.autoplay = true;
    el.style.display = "none";
    el.srcObject = new MediaStream([track]);
    document.documentElement.appendChild(el);
    void el.play().catch(() => {});
    track.addEventListener("ended", () => el.remove());
  };

  class Hooked extends Native {
    constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
      super(...args);
      this.addEventListener("track", (e) => expose((e as RTCTrackEvent).track));
    }
  }
  (Hooked as PC).__wyxHooked = true;
  Object.defineProperty(window, "RTCPeerConnection", { value: Hooked, writable: true, configurable: true });
  if ("webkitRTCPeerConnection" in window) {
    Object.defineProperty(window, "webkitRTCPeerConnection", { value: Hooked, writable: true, configurable: true });
  }
})();
