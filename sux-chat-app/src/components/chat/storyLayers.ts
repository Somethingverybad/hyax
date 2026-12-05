import { drawStroke, type Pt, type Stroke } from "@/components/PhotoEditor";

export const WIDTH = 720;
export const HEIGHT = 1280;

export type OverlayContent =
  | { kind: "text"; text: string; color: string; size: number }
  | { kind: "sticker"; image: HTMLCanvasElement; width: number; height: number };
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
      ctx.drawImage(item.image, -item.width / 2, -item.height / 2, item.width, item.height);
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
