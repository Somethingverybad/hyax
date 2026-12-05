import type { StoryMotionPart } from "@/api/client";
import { STICKER_FPS, type StoryStickerMedia } from "./storyStickerMedia";
import { drawStroke, type Pt, type Stroke } from "@/components/PhotoEditor";

export const WIDTH = 720;
export const HEIGHT = 1280;

export type OverlayContent =
  | { kind: "text"; text: string; color: string; size: number }
  | { kind: "sticker"; media: StoryStickerMedia; width: number; height: number };
export type Overlay = Pt & { id: number; scale: number; angle: number } & OverlayContent;
export type Layer = { kind: "stroke"; stroke: Stroke } | Overlay;
type TouchPair = { center: Pt; distance: number; angle: number };

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function touchPair(points: Iterable<Pt>): TouchPair {
  const [first, second] = Array.from(points);
  if (!second) return { center: first, distance: 0, angle: 0 };
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(second.x - first.x, second.y - first.y),
    angle: Math.atan2(second.y - first.y, second.x - first.x),
  };
}

export function transformOverlay(overlay: Overlay, from: TouchPair, to: TouchPair): Overlay {
  const pinch = from.distance > 0;
  const scale = pinch ? clamp(overlay.scale * to.distance / from.distance, 0.25, 5) : overlay.scale;
  const rotation = pinch ? to.angle - from.angle : 0;
  const offsetX = (overlay.x - from.center.x) * scale / overlay.scale;
  const offsetY = (overlay.y - from.center.y) * scale / overlay.scale;
  return {
    ...overlay,
    scale,
    angle: overlay.angle + rotation,
    x: clamp(to.center.x + offsetX * Math.cos(rotation) - offsetY * Math.sin(rotation), 0, WIDTH),
    y: clamp(to.center.y + offsetX * Math.sin(rotation) + offsetY * Math.cos(rotation), 0, HEIGHT),
  };
}

function font(size: number) {
  return `700 ${size}px system-ui, sans-serif`;
}

function sizeOf(ctx: CanvasRenderingContext2D, overlay: Overlay) {
  if (overlay.kind === "sticker") return { width: overlay.width, height: overlay.height };
  ctx.font = font(overlay.size);
  return { width: Math.min(WIDTH - 52, ctx.measureText(overlay.text).width), height: overlay.size };
}

export function hitOverlay(ctx: CanvasRenderingContext2D, overlay: Overlay, point: Pt, minSize: number) {
  const { width, height } = sizeOf(ctx, overlay);
  const dx = point.x - overlay.x;
  const dy = point.y - overlay.y;
  const cos = Math.cos(overlay.angle);
  const sin = Math.sin(overlay.angle);
  return Math.abs(dx * cos + dy * sin) <= Math.max(minSize, width * overlay.scale + 20) / 2
    && Math.abs(dy * cos - dx * sin) <= Math.max(minSize, height * overlay.scale + 20) / 2;
}

export function paintLayers(
  canvas: HTMLCanvasElement,
  layers: Layer[],
  active?: Overlay,
  stroke?: Stroke,
  selected?: number,
  seconds = 0,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  for (const layer of layers) {
    if (layer.kind === "stroke") {
      drawStroke(ctx, layer.stroke);
      continue;
    }
    const item = active?.id === layer.id ? active : layer;
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(item.angle);
    ctx.scale(item.scale, item.scale);
    if (item.kind === "text") {
      ctx.font = font(item.size);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,0.8)";
      ctx.shadowBlur = 9;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, 0, 0, WIDTH - 52);
    } else {
      const { image, width, height, frames, columns } = item.media;
      const index = Math.floor(Math.max(0, seconds) * STICKER_FPS) % frames;
      ctx.drawImage(image, (index % columns) * width, Math.floor(index / columns) * height,
        width, height, -item.width / 2, -item.height / 2, item.width, item.height);
    }
    ctx.restore();
  }
  if (stroke) drawStroke(ctx, stroke);
  const selection = active ?? layers.find((layer): layer is Overlay => layer.kind !== "stroke" && layer.id === selected);
  if (!selection) return;
  const { width, height } = sizeOf(ctx, selection);
  const w = width * selection.scale + 22;
  const h = height * selection.scale + 22;
  ctx.save();
  ctx.translate(selection.x, selection.y);
  ctx.rotate(selection.angle);
  ctx.beginPath();
  ctx.rect(-w / 2, -h / 2, w, h);
  ctx.lineJoin = "round";
  ctx.lineWidth = 6;
  ctx.strokeStyle = "rgba(0,0,0,0.5)";
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.stroke();
  ctx.restore();
}


export function isAnimatedLayer(layer: Layer): layer is Overlay & { kind: "sticker" } {
  return layer.kind === "sticker" && layer.media.frames > 1;
}

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Missing story layer")), "image/png");
  });
}

export async function exportStoryLayers(layers: Layer[]) {
  if (!layers.length) return {};
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  if (!layers.some(isAnimatedLayer)) {
    paintLayers(canvas, layers);
    return { overlay: await png(canvas) };
  }

  const motion: StoryMotionPart[] = [];
  const staticLayers: Layer[] = [];
  const atlases = new Map<HTMLCanvasElement, Blob>();
  const flush = async () => {
    if (!staticLayers.length) return;
    paintLayers(canvas, staticLayers);
    motion.push({ png: await png(canvas) });
    staticLayers.length = 0;
  };
  for (const layer of layers) {
    if (!isAnimatedLayer(layer)) {
      staticLayers.push(layer);
      continue;
    }
    await flush();
    const { media, width, height, x, y, angle, scale } = layer;
    let blob = atlases.get(media.image);
    if (!blob) {
      blob = await png(media.image);
      atlases.set(media.image, blob);
    }
    motion.push({
      png: blob,
      animation: { tileWidth: media.width, tileHeight: media.height, frames: media.frames, columns: media.columns,
        width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)),
        x: Math.round(x), y: Math.round(y), angle: angle % (2 * Math.PI) },
    });
  }
  await flush();
  return { motion };
}
