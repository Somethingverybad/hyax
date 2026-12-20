import { BlobSource, BufferTarget, Conversion, Input, MP4, Mp4OutputFormat, Output } from "mediabunny";

// WebKit пишет напрямую с камеры. Применяем зум локально уже после остановки,
// чтобы не зависеть от canvas.captureStream при захвате и не отправлять исходник.
export async function cropRecording(file: File, steps: readonly { time: number; value: number }[]) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  try {
    if (!await input.getPrimaryAudioTrack() || !await input.getPrimaryVideoTrack()) throw new Error("Missing camera track");
    const output = new Output({ target: new BufferTarget(), format: new Mp4OutputFormat() });
    const canvas = document.createElement("canvas");
    const size = 360;
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Missing zoom canvas");
    let index = 0, zoom = 1;
    let first: number | undefined;
    const conversion = await Conversion.init({
      input, output,
      video: {
        codec: "avc", bitrate: 700000, forceTranscode: true, allowRotationMetadata: false,
        processedWidth: size, processedHeight: size,
        process(sample) {
          first ??= sample.timestamp;
          const time = sample.timestamp - first;
          while (index < steps.length && steps[index].time <= time) zoom = steps[index++].value;
          const w = sample.displayWidth, h = sample.displayHeight;
          // WebKit может игнорировать исходный прямоугольник при drawImage(VideoFrame).
          // Рисуем весь кадр с масштабом, края отсекает сам холст.
          const k = size * zoom / Math.min(w, h);
          ctx.setTransform(k, 0, 0, k, (size - w * k) / 2, (size - h * k) / 2);
          sample.draw(ctx, 0, 0, w, h);
          ctx.resetTransform();
          return canvas;
        },
      },
    });
    if (!conversion.isValid || conversion.discardedTracks.length) throw new Error("Unsupported camera tracks");
    await conversion.execute();
    if (first === undefined || !output.target.buffer?.byteLength) throw new Error("Empty zoom video");
    return new File([output.target.buffer], "video.mp4", { type: "video/mp4" });
  } finally {
    input.dispose();
  }
}
