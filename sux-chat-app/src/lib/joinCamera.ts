import { BlobSource, BufferTarget, CanvasSource, EncodedAudioPacketSource, EncodedPacketSink,
  Input, MP4, Mp4OutputFormat, Output, VideoSampleSink } from "mediabunny";

export interface CameraPart {
  file: File;
  mirror: boolean;
  steps: { time: number; value: number }[];
}

// WebKit closes a MediaRecorder when its video track is replaced. Join complete
// MP4s locally, leaving out the time spent opening the next camera.
export async function joinCamera(parts: CameraPart[]) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 360;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Camera canvas unavailable");
  const output = new Output({ target: new BufferTarget(), format: new Mp4OutputFormat() });
  const video = new CanvasSource(canvas, { codec: "avc", bitrate: 700000 });
  const audio = new EncodedAudioPacketSource("aac");
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  await output.start();
  let offset = 0;
  try {
    for (const { file, mirror, steps } of parts) {
      const input = new Input({ source: new BlobSource(file), formats: [MP4] });
      try {
        const v = await input.getPrimaryVideoTrack();
        const a = await input.getPrimaryAudioTrack();
        if (!v || !a || await a.getCodec() !== "aac") throw new Error("Missing MP4 camera tracks");
        const decoderConfig = await a.getDecoderConfig();
        if (!decoderConfig) throw new Error("Missing AAC config");
        let end = 0, first: number | undefined, zoom = 1, i = 0;
        for await (const frame of new VideoSampleSink(v).samples()) {
          try {
            first ??= frame.timestamp;
            const t = frame.timestamp - first;
            while (i < steps.length && steps[i].time <= t) zoom = steps[i++].value;
            const w = frame.displayWidth, h = frame.displayHeight;
            const k = 360 * zoom / Math.min(w, h);
            const x = mirror ? -k : k;
            ctx.setTransform(x, 0, 0, k, (360 - w * x) / 2, (360 - h * k) / 2);
            frame.draw(ctx, 0, 0, w, h);
            ctx.resetTransform();
            const duration = frame.duration || 1 / 24;
            await video.add(offset + t, duration);
            end = t + duration;
          } finally { frame.close(); }
        }
        if (!end) throw new Error("Empty camera segment");
        let audioStart: number | undefined;
        for await (const packet of new EncodedPacketSink(a).packets()) {
          audioStart ??= packet.timestamp;
          const t = packet.timestamp - audioStart;
          if (t >= end) break;
          await audio.add(packet.clone({ timestamp: offset + t }), t === 0 ? { decoderConfig } : undefined);
        }
        if (audioStart === undefined) throw new Error("Empty microphone segment");
        offset += end;
      } finally { input.dispose(); }
    }
    await output.finalize();
    if (!output.target.buffer?.byteLength) throw new Error("Empty video");
    return { file: new File([output.target.buffer], "video.mp4", { type: "video/mp4" }), seconds: Math.max(1, Math.round(offset)) };
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
}
