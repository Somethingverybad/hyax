import type { CameraPart } from "./joinCamera";
// Один контроллер на запись. Меняются только превью и ползунок, не весь чат.
export function createRecordZoom(drawZoom?: (value: number) => void) {
  const parts: CameraPart[] = [];
  let start = performance.now();
  const steps: { time: number; value: number }[] = [];
  let value = 1;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    set(next: number) {
      const clamped = Math.max(1, Math.min(3, Math.round(next * 10) / 10));
      if (!Number.isFinite(next) || value === clamped) return;
      value = clamped;
      if (drawZoom) drawZoom(value);
      else steps.push({ time: (performance.now() - start) / 1000, value });
      listeners.forEach(fn => fn());
    },
    hasParts: () => parts.length > 0,
    cut(file: File | null, mirror: boolean) {
      // При очень быстром переключении WebKit отдаёт только заголовок.
      // Сбрасываем время зума даже у пропущенного фрагмента.
      const previous = steps.splice(0);
      if (file) parts.push({ file, mirror, steps: previous });
      start = performance.now();
      steps.push({ time: 0, value });
    },
    async join(file: File | null, mirror: boolean) {
      if (!parts.length) return null;
      const { joinCamera } = await import("./joinCamera");
      return joinCamera(file ? [...parts, { file, mirror, steps }] : parts);
    },
    async finish(file: File) {
      if (!steps.length) return file;
      const { cropRecording } = await import("./cropRecording");
      return cropRecording(file, steps);
    },
  };
}

export type RecordZoom = ReturnType<typeof createRecordZoom>;

export async function canCropRecording() {
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return false;
  try {
    const codec = "avc1.42001f";
    return (await VideoEncoder.isConfigSupported({ codec, width: 360, height: 360, bitrate: 700000, framerate: 24 })).supported
      && (await VideoDecoder.isConfigSupported({ codec })).supported;
  } catch { return false; }
}
