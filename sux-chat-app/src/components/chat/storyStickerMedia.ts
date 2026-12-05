import { mediaUrl } from "@/api/client";
import { animVideo } from "@/lib/animMedia";
import { loadLottie, loadTgs } from "@/lib/tgsPlayer";

export const STICKER_FPS = 15;
export const PHOTO_MOTION_SECONDS = 5;
export const MAX_ANIMATED_STICKERS = 6;
const TILE = 256;
const COLUMNS = 8;
const FRAME_LIMIT = 5 * STICKER_FPS;

export type StoryStickerMedia = {
  image: HTMLCanvasElement;
  width: number;
  height: number;
  frames: number;
  columns: number;
};

function canvas(width: number, height: number) {
  const node = document.createElement("canvas");
  node.width = width;
  node.height = height;
  const ctx = node.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  return { node, ctx };
}

function atlas(width: number, height: number, frames: number) {
  if (!(width > 0 && height > 0)) throw new Error("Invalid sticker size");
  const scale = Math.min(1, (frames > 1 ? TILE : 640) / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const columns = Math.min(frames, COLUMNS);
  const { node, ctx } = canvas(w * columns, h * Math.ceil(frames / columns));
  return {
    media: { image: node, width: w, height: h, frames, columns },
    write: (source: CanvasImageSource, index: number) => {
      ctx.drawImage(source, (index % columns) * w, Math.floor(index / columns) * h, w, h);
    },
  };
}

const frameCount = (seconds: number) => Math.max(1, Math.min(FRAME_LIMIT, Math.ceil(seconds * STICKER_FPS)));

function imageFrom(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode sticker image"));
    image.src = url;
  });
}

function fromImage(image: HTMLImageElement) {
  const sheet = atlas(image.naturalWidth, image.naturalHeight, 1);
  sheet.write(image, 0);
  // Detect a protected asset here, before it can taint the story canvas.
  sheet.media.image.getContext("2d").getImageData(0, 0, 1, 1);
  return sheet.media;
}

function videoEvent(video: HTMLVideoElement, name: "loadeddata" | "seeked", action: () => void) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => finish(false), 8000);
    const onReady = () => finish(true);
    const onError = () => finish(false);
    function finish(ok: boolean) {
      window.clearTimeout(timer);
      video.removeEventListener(name, onReady);
      video.removeEventListener("error", onError);
      if (ok) resolve();
      else reject(new Error("Could not decode sticker video"));
    }
    video.addEventListener(name, onReady);
    video.addEventListener("error", onError);
    action();
  });
}

async function fromVideo(src: string) {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.playsInline = true;
  video.muted = true;
  video.preload = "auto";
  try {
    await videoEvent(video, "loadeddata", () => { video.src = src; });
    if (!Number.isFinite(video.duration)) throw new Error("Invalid sticker duration");
    const frames = frameCount(video.duration);
    const sheet = atlas(video.videoWidth, video.videoHeight, frames);
    for (let i = 0; i < frames; i++) {
      if (i) await videoEvent(video, "seeked", () => { video.currentTime = i / STICKER_FPS; });
      sheet.write(video, i);
    }
    sheet.media.image.getContext("2d").getImageData(0, 0, 1, 1);
    return sheet.media;
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

async function fromTgs(src: string) {
  const [lottie, data] = await Promise.all([loadLottie(), loadTgs(src)]);
  const container = document.createElement("div");
  container.style.cssText = `position:fixed;left:-10000px;top:0;width:${TILE}px;height:${TILE}px`;
  document.body.appendChild(container);
  const animation = lottie.loadAnimation<"canvas">({
    container, renderer: "canvas", loop: false, autoplay: false, animationData: data,
    rendererSettings: { dpr: 1, preserveAspectRatio: "xMidYMid meet" },
  });
  try {
    if (!animation.isLoaded) await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("Sticker animation timed out")), 4000);
      animation.addEventListener("DOMLoaded", () => { window.clearTimeout(timer); resolve(); });
      animation.addEventListener("data_failed", () => { window.clearTimeout(timer); reject(new Error("Invalid sticker animation")); });
    });
    const node = container.querySelector("canvas");
    if (!node) throw new Error("Missing sticker canvas");
    const frames = frameCount(animation.getDuration(false));
    const sheet = atlas(node.width, node.height, frames);
    for (let i = 0; i < frames; i++) {
      animation.goToAndStop(i * 1000 / STICKER_FPS, false);
      sheet.write(node, i);
    }
    return sheet.media;
  } finally {
    animation.destroy();
    container.remove();
  }
}

type WebpFrame = { x: number; y: number; w: number; h: number; ms: number; flags: number; offset: number; end: number };

function webpFrameBlob(data: Uint8Array, frame: WebpFrame) {
  const payload = data.subarray(frame.offset, frame.end);
  const header = new Uint8Array(30);
  header.set(new TextEncoder().encode("RIFF"), 0);
  header.set(new TextEncoder().encode("WEBPVP8X"), 8);
  const view = new DataView(header.buffer);
  view.setUint32(4, header.length - 8 + payload.length, true);
  view.setUint32(16, 10, true);
  // An extended header is needed when the frame has a separate ALPH chunk.
  const losslessAlpha = payload[0] === 86 && payload[1] === 80 && payload[2] === 56
    && payload[3] === 76 && (payload[12] & 0x10);
  if ((payload[0] === 65 && payload[1] === 76) || losslessAlpha) header[20] = 0x10;
  view.setUint16(24, frame.w - 1, true);
  view.setUint16(27, frame.h - 1, true);
  return new Blob([header, payload], { type: "image/webp" });
}

async function fromWebp(src: string, buffer: ArrayBuffer) {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const u24 = (i: number) => data[i] | (data[i + 1] << 8) | (data[i + 2] << 16);
  let width = 0;
  let height = 0;
  let total = 0;
  const parts: WebpFrame[] = [];
  for (let i = 12; i + 8 <= data.length && total < 5000;) {
    const kind = String.fromCharCode(...data.subarray(i, i + 4));
    const length = view.getUint32(i + 4, true);
    const body = i + 8;
    const end = body + length;
    if (end > data.length) throw new Error("Invalid WebP sticker");
    if (kind === "VP8X" && length >= 10) {
      width = u24(body + 4) + 1;
      height = u24(body + 7) + 1;
    } else if (kind === "ANMF" && length > 16) {
      const ms = Math.max(20, u24(body + 12));
      parts.push({ x: u24(body) * 2, y: u24(body + 3) * 2, w: u24(body + 6) + 1, h: u24(body + 9) + 1,
        ms, flags: data[body + 15], offset: body + 16, end });
      total += ms;
    }
    i = end + (length % 2);
  }
  if (parts.length < 2) return fromImage(await imageFrom(src));
  if (!width || !height || width * height > 4_194_304) throw new Error("Invalid WebP size");
  const work = canvas(width, height);
  const frames = frameCount(total / 1000);
  const sheet = atlas(width, height, frames);
  let tick = 0;
  let until = 0;
  for (const part of parts) {
    if (tick >= frames) break;
    if (part.x + part.w > width || part.y + part.h > height) throw new Error("Invalid WebP frame");
    const objectUrl = URL.createObjectURL(webpFrameBlob(data, part));
    try {
      const image = await imageFrom(objectUrl);
      if (part.flags & 2) work.ctx.clearRect(part.x, part.y, part.w, part.h);
      work.ctx.drawImage(image, part.x, part.y);
      until += part.ms;
      while (tick < frames && tick * 1000 / STICKER_FPS < until) sheet.write(work.node, tick++);
      if (part.flags & 1) work.ctx.clearRect(part.x, part.y, part.w, part.h);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }
  return sheet.media;
}

async function fromGif(src: string, buffer: ArrayBuffer) {
  const { parseGIF, decompressFrame } = await import("gifuct-js");
  const gif = parseGIF(buffer);
  const { width, height } = gif.lsd;
  const parts = gif.frames.filter((item) => "image" in item);
  if (parts.length < 2) return fromImage(await imageFrom(src));
  if (!width || !height || width * height > 4_194_304) throw new Error("Invalid GIF size");
  const delay = (part: typeof parts[number]) => (part.gce?.delay || 10) * 10;
  const frames = frameCount(parts.reduce((sum, part) => sum + delay(part), 0) / 1000);
  const work = canvas(width, height);
  const patch = canvas(width, height);
  const sheet = atlas(width, height, frames);
  let tick = 0;
  let until = 0;
  for (const part of parts) {
    if (tick >= frames) break;
    const dims = part.image.descriptor;
    if (dims.left + dims.width > width || dims.top + dims.height > height) throw new Error("Invalid GIF frame");
    const frame = decompressFrame(part, gif.gct, true);
    const { left, top, width: w, height: h } = frame.dims;
    const previous = frame.disposalType === 3 ? work.ctx.getImageData(left, top, w, h) : null;
    patch.ctx.clearRect(0, 0, w, h);
    patch.ctx.putImageData(new ImageData(new Uint8ClampedArray(frame.patch), w, h), 0, 0);
    work.ctx.drawImage(patch.node, 0, 0, w, h, left, top, w, h);
    until += delay(part);
    while (tick < frames && tick * 1000 / STICKER_FPS < until) sheet.write(work.node, tick++);
    if (frame.disposalType === 2) work.ctx.clearRect(left, top, w, h);
    if (previous) work.ctx.putImageData(previous, left, top);
  }
  return sheet.media;
}

export async function loadStorySticker(url: string): Promise<StoryStickerMedia> {
  const src = mediaUrl(url);
  if (/\.tgs(?:[?#]|$)/i.test(src)) return fromTgs(src);
  const video = animVideo(src) || (/\.(?:mp4|webm)(?:[?#]|$)/i.test(src) ? src : null);
  if (video) return fromVideo(video);
  if (/\.(?:gif|webp)(?:[?#]|$)/i.test(src)) {
    const response = await fetch(src);
    if (!response.ok) throw new Error("Could not load sticker");
    const bytes = await response.arrayBuffer();
    return /\.gif(?:[?#]|$)/i.test(src) ? fromGif(src, bytes) : fromWebp(src, bytes);
  }
  return fromImage(await imageFrom(src));
}
