import { canCropRecording, createRecordZoom, type RecordZoom } from "@/lib/recordZoom";
import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { toast } from "sonner";
import { t as tr } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import { setBusy } from "@/lib/busy";
import { keepScreenAwake } from "@/lib/screenAwake";
import { micConstraints } from "@/lib/micSettings";
import { releaseAudioSessionForCapture } from "@/lib/sfx";

/**
 * Запись сообщения удержанием кнопки: голос или короткое видео с фронтальной
 * камеры («треугольник» — наш ответ кружкам).
 *
 * Формат выбирается по возможностям движка: WebKit умеет mp4, Chromium —
 * webm. Сервер принимает оба, поэтому подстраиваемся, а не навязываем один.
 */
export type RecordKind = "audio" | "video";

export interface VoiceRecording {
  file: File;
  seconds: number;
  kind: RecordKind;
  /** Видео: отзеркалить при показе (video_mirror). Запись через холст уже
   *  отзеркалена по кускам — false; камера напрямую — фронтальная. */
  mirror?: boolean;
}

type Facing = "user" | "environment";

const mobileCamera = () => Capacitor.getPlatform() === "ios" ||
  /iPhone|iPad|Android/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const camera = (facing: Facing, deviceId?: string, exact = false): MediaTrackConstraints => ({
  ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: exact ? { exact: facing } : facing }),
  width: { ideal: 360 },
  height: { ideal: 360 },
  frameRate: { ideal: 24 },
});

/** getUserMedia с одной повторной попыткой: NotReadableError/AbortError/InvalidStateError —
 *  устройство ещё занято освобождением предыдущей записи или переключением аудиосессии iOS.
 *  NotAllowedError — настоящий отказ. */
async function getMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
  if (constraints.audio) releaseAudioSessionForCapture(false);
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    const transient = name === "NotReadableError" || name === "AbortError" || name === "InvalidStateError";
    if (!transient) throw err;
    if (constraints.audio) releaseAudioSessionForCapture(name === "InvalidStateError");
    await new Promise((r) => setTimeout(r, 250));
    return await navigator.mediaDevices.getUserMedia(constraints);
  }
}

/**
 * Микрофон начинает отдавать звук не сразу после getUserMedia: на Mac — сотни
 * миллисекунд, с Bluetooth-гарнитурой (AirPods переключаются в режим
 * гарнитуры) — две-три секунды; всё это время в потоке цифровая тишина.
 * Запись и индикатор стартовали сразу — и начало голосового пропадало
 * (баг-репорт afbe1e20, компьютер на Mac). Ждём первого ненулевого отсчёта (не
 * дольше maxMs; пока ждём — «Включаю микрофон… держите кнопку»), и только
 * потом пишем и показываем «идёт запись». Сначала ждали 1,5 с — AirPods не
 * успевали, и секунда тишины оставалась (e4bf89d4: «звук через 1511 мс»).
 * Возвращает, сколько ждали; -1 — проверить нечем (запись идёт как раньше).
 */
const MIC_WAIT_MS = 4000;
async function waitMicLive(stream: MediaStream, maxMs = MIC_WAIT_MS): Promise<number> {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx || !stream.getAudioTracks().length) return -1;
  const t0 = performance.now();
  let ctx: AudioContext | null = null;
  try {
    ctx = new Ctx();
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    if (ctx.state !== "running") return -1;
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    while (performance.now() - t0 < maxMs) {
      an.getFloatTimeDomainData(buf);
      if (buf.some((v) => v !== 0)) return Math.round(performance.now() - t0);
      await new Promise((r) => setTimeout(r, 20));
    }
    return Math.round(performance.now() - t0);
  } catch {
    return -1;
  } finally {
    void ctx?.close().catch(() => {});
  }
}

const MIN_RECORDING_BYTES = 1200;
function warnSkippedPart() {
  toast.warning(tr("Камера не записала часть видео. Этот фрагмент пропущен."), { id: "camera-skipped" });
}

async function finishZoom(recording: VoiceRecording | null, zoom: RecordZoom | null) {
  if (!recording || !zoom) return recording;
  try {
    const last = recording.file.size >= MIN_RECORDING_BYTES ? recording.file : null;
    if (!last && zoom.hasParts()) warnSkippedPart();
    const joined = await zoom.join(last, !!recording.mirror);
    if (joined) return { ...recording, ...joined, mirror: false };
    return { ...recording, file: await zoom.finish(recording.file) };
  } catch (err) {
    applog.warn("rec zoom failed: " + String(err));
    toast.error(tr("Не удалось сохранить запись — попробуйте ещё раз"));
    return null;
  }
}

/**
 * Видео треугольника пишется не с камеры напрямую, а с холста, на который
 * рисуется кадр текущей камеры: так камеру можно сменить посреди записи —
 * меняется только источник холста, а MediaRecorder и звук идут дальше
 * (подмена дорожки в записываемом потоке обрывает запись).
 */
interface CameraMix {
  setZoom: (value: number) => void;
  stream: MediaStream;
  setSource: (cam: MediaStream, mirror: boolean) => void;
  stop: () => void;
}

/** mirror — фронтальная камера: её кадры зеркалим прямо на холсте, как в
 *  превью. Флаг зеркала у сообщения один на весь ролик, и при смене камеры
 *  посреди записи один из кусков выходил отзеркаленным неправильно: начали на
 *  фронталку и сменили на заднюю — фронтальный кусок «как с камеры», и наоборот. */
async function mixCamera(cam: MediaStream, mirrorFirst: boolean): Promise<CameraMix | null> {
  const canvas = document.createElement("canvas");
  if (typeof canvas.captureStream !== "function") return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  // Кадры видео без DOM или под перекрытым слоем (z-index:-1, 2x2, opacity:0.01)
  // iOS WebKit замораживает ровно через 10.0 с (троттлинг невидимого видео).
  // Держим элемент на верхнем слое с размером >=48px и прозрачностью >0.05,
  // срезая видимую область clip-path до микроточки в углу.
  const video = document.createElement("video");
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  video.style.cssText =
    "position:fixed;left:0;top:0;width:32px;height:32px;opacity:0.02;pointer-events:none;z-index:-1";
  canvas.style.cssText =
    "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;z-index:-1";
  document.body.appendChild(video);
  document.body.appendChild(canvas);
  const show = async (s: MediaStream) => {
    video.srcObject = new MediaStream(s.getVideoTracks());
    await video.play().catch(() => {});
  };
  await show(cam);
  // Размер записи — как у первой камеры; другая вписывается в него с обрезкой.
  const st = cam.getVideoTracks()[0]?.getSettings?.() || {};
  canvas.width = (st.width || video.videoWidth || 360) & ~1;
  canvas.height = (st.height || video.videoHeight || 360) & ~1;
  const out = canvas.captureStream(24);
  let alive = true;
  let timer = 0;
  let tick = 0;
  let zoom = 1;
  let mirror = mirrorFirst;
  const draw = () => {
    if (!alive) return;
    const tFrame = performance.now();
    if (video.paused && video.srcObject) {
      void video.play().catch(() => {});
    }
    const vw = video.videoWidth, vh = video.videoHeight;
    if (vw && vh && video.readyState >= 2) {
      const k = zoom * Math.max(canvas.width / vw, canvas.height / vh);
      const sw = canvas.width / k, sh = canvas.height / k;
      ctx.save();
      if (mirror) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
      ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    tick = (tick + 1) & 1;
    ctx.fillStyle = tick ? "rgba(0,0,0,0.004)" : "rgba(1,1,1,0.004)";
    ctx.fillRect(0, 0, 1, 1);
    const spent = performance.now() - tFrame;
    timer = window.setTimeout(draw, Math.max(8, Math.round(1000 / 24 - spent)));
  };
  draw();
  return {
    setZoom: value => { zoom = value; },
    stream: new MediaStream([...out.getVideoTracks(), ...cam.getAudioTracks()]),
    // Зеркало меняем, когда новая камера уже показывает кадры: до этого холст
    // держит последний кадр прежней — и он не должен перевернуться.
    setSource: (s, m) => { void show(s).then(() => { mirror = m; }); },
    stop: () => {
      alive = false;
      window.clearTimeout(timer);
      out.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      video.remove();
      canvas.remove();
    },
  };
}

/** Пределы записи. Треугольник (видео) — минута: он тяжёлый (~5 МБ).
 *  Голосовое — полторы минуты; дошли до предела — запись уходит сама. */
export const MAX_VIDEO_SECONDS = 60;
export const MAX_VOICE_SECONDS = 90;

export function useMediaRecorder() {
  const [recording, setRecording] = useState(false);
  // Пока пишем — «занято»: обновление по воздуху не перезагрузит интерфейс
  // посреди записи (lib/busy, lib/ota). И экран не гаснет: с блокировкой
  // телефон отбирает микрофон, и запись обрывается (lib/screenAwake).
  useEffect(() => {
    if (!recording) return;
    setBusy("record", true);
    keepScreenAwake("record", true);
    return () => { setBusy("record", false); keepScreenAwake("record", false); };
  }, [recording]);
  const [seconds, setSeconds] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  // Камера, что снимает сейчас (могли сменить посреди записи), и можно ли менять.
  const [facing, setFacing] = useState<Facing>("user");
  const [canSwitch, setCanSwitch] = useState(false);
  const facingRef = useRef<Facing>("user");
  const [zoom, setZoom] = useState<RecordZoom | null>(null);
  const zoomRef = useRef<RecordZoom | null>(null);
  const mixRef = useRef<CameraMix | null>(null);
  const camRef = useRef<MediaStream | null>(null);
  const cameraIds = useRef<Partial<Record<Facing, string>>>({});
  const [switching, setSwitching] = useState(false);
  const switchingRef = useRef(false);
  const cutRef = useRef<(() => Promise<Facing | null>) | null>(null);
  const endCutRef = useRef<(() => void) | null>(null);
  const kindRef = useRef<RecordKind>("audio");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);
  const resolveRef = useRef<((r: VoiceRecording | null) => void) | null>(null);
  const cancelledRef = useRef(false);
  const startGenRef = useRef(0);
  const lastErrorNameRef = useRef<string | null>(null);
  const getLastErrorName = useCallback(() => lastErrorNameRef.current, []);
  // Запись дошла до лимита и остановилась сама: отдаём результат сюда — иначе
  // при закреплённой записи (палец уже отпущен) файл было некому забрать.
  const autoStopRef = useRef<((r: VoiceRecording | null) => void) | null>(null);

  const finalizeChunks = useCallback((recorder: MediaRecorder, mix: CameraMix | null) => {
    const kindNow = kindRef.current;
    const type = recorder.mimeType || (kindNow === "video" ? "video/webm" : "audio/webm");
    const ext = type.includes("mp4")
      ? kindNow === "video"
        ? "mp4"
        : "m4a"
      : type.includes("ogg")
        ? "ogg"
        : "webm";
    const blob = new Blob(chunksRef.current, { type });
    const elapsed = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
    let recording: VoiceRecording | null = null;
    // Слишком короткое нажатие — это промах по кнопке, а не сообщение.
    const hasParts = kindNow === "video" && zoomRef.current?.hasParts();
    if (!cancelledRef.current && (blob.size >= MIN_RECORDING_BYTES || hasParts) && elapsed >= 1) {
      const name = kindNow === "video" ? `video.${ext}` : `voice.${ext}`;
      recording = {
        file: new File([blob], name, { type }),
        seconds: elapsed,
        kind: kindNow,
        // Через холст кадры уже отзеркалены по кускам; напрямую — как раньше, по камере.
        mirror: kindNow === "video" ? (mix ? false : facingRef.current === "user") : undefined,
      };
    }
    return { kindNow, blob, elapsed, type, recording };
  }, []);

  const cleanup = useCallback(() => {
    startGenRef.current += 1;
    cutRef.current = null;
    endCutRef.current?.();
    endCutRef.current = null;
    switchingRef.current = false;
    setSwitching(false);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    camRef.current?.getTracks().forEach((t) => t.stop());
    camRef.current = null;
    mixRef.current?.stop();
    mixRef.current = null;
    zoomRef.current = null;
    setZoom(null);
    recorderRef.current = null;
    setStream(null);
    setCanSwitch(false);
    setRecording(false);
    setSeconds(0);
  }, []);

  // Микрофон — выбранный в настройках (как у звонков, lib/micSettings): с фоллбеком
  // на базовые ограничения, чтобы застрявший deviceId или профиль камеры не
  // оставлял пользователя с «Нет доступа» до перезапуска.
  const acquire = async (kind: RecordKind, facing: Facing): Promise<MediaStream> => {
    if (kind === "video" && !mobileCamera()) {
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const cams = devices.filter(d => d.kind === "videoinput");
      cameraIds.current = { user: cams[0]?.deviceId, environment: cams[1]?.deviceId };
    }
    try {
      return await getMedia(kind === "video" ? { audio: micConstraints(), video: camera(facing, cameraIds.current[facing]) } : { audio: micConstraints() });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === "NotAllowedError" || name === "SecurityError") throw err;
      if (kind === "video") {
        try {
          return await getMedia({ audio: true, video: { facingMode: facing } });
        } catch {
          return await getMedia({ audio: true, video: true });
        }
      }
      return await getMedia({ audio: true });
    }
  };

  const start = useCallback(async (
    kind: RecordKind = "audio",
    facing: Facing = "user",
    onAutoStop?: (r: VoiceRecording | null) => void,
    onAutoFinishing?: () => void,
  ): Promise<boolean> => {
    if (recorderRef.current) {
      if (recorderRef.current.state === "inactive") cleanup();
      else return false;
    }
    const gen = ++startGenRef.current;
    kindRef.current = kind;
    autoStopRef.current = onAutoStop ?? null;
    lastErrorNameRef.current = null;
    try {
      const media = await acquire(kind, facing);
      if (startGenRef.current !== gen) {
        media.getTracks().forEach((t) => t.stop());
        return false;
      }
      const actual = media.getVideoTracks()[0]?.getSettings?.().facingMode;
      if (actual === "user" || actual === "environment") facing = actual;
      // Держим поток в ref сразу: любое прерывание на waitMicLive/mixCamera освободит треки.
      streamRef.current = media;
      // Ждём, пока микрофон реально зазвучит (waitMicLive). Не на iPhone:
      // там звук приложения ведёт аудиосессия, лишний AudioContext в неё не тащим.
      if (Capacitor.getPlatform() !== "ios") {
        const waited = await waitMicLive(media);
        if (startGenRef.current !== gen) {
          cleanup();
          return false;
        }
        const label = media.getAudioTracks()[0]?.label || "?";
        applog.info(`rec mic «${label.slice(0, 40)}» ${waited < 0 ? "без проверки" : waited >= MIC_WAIT_MS ? `звука нет и через ${waited} мс — пишем как есть` : `звук через ${waited} мс`}`);
      }
      const candidates =
        kind === "video"
          ? ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"]
          // WebKit (iPhone, Safari) пишет WebM/Opus, но из памяти (blob:) его
          // не играет и волну по нему не строит — секретные голосовые были
          // немыми. MP4/AAC он играет откуда угодно, остальные — тоже.
          : /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Electron/.test(navigator.userAgent)
            ? ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"]
            : ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"];
      const mime = candidates.find((c) => MediaRecorder.isTypeSupported(c)) || "";
      // Битрейт пониже: минутный треугольник ~5 МБ вместо 15, голос — ~0.4 МБ.
      const options: MediaRecorderOptions = kind === "video"
        ? { videoBitsPerSecond: 700_000, audioBitsPerSecond: 64_000 }
        : { audioBitsPerSecond: 48_000 };
      if (mime) options.mimeType = mime;
      // На iOS WebKit (Safari / WKWebView) запись через промежуточный canvas.captureStream
      // периодически обрывает видеопоток AVAssetWriter на 10–22-й секунде при продолжающемся
      // звуке (баг-репорт 89ea9911: видео 11.4 с при звуке 28.9 с). Пишем аппаратный поток
      // камеры напрямую в MediaRecorder — кадры идут внутри GPUProcess без потерь, а зеркало
      // фронталки передаётся флагом video_mirror.
      const isPureWebKit =
        Capacitor.getPlatform() === "ios" ||
        (/AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Electron|OPR/.test(navigator.userAgent));
      let mix: CameraMix | null = null;
      if (kind === "video" && !isPureWebKit) {
        try { mix = await mixCamera(media, facing === "user"); } catch { mix = null; }
        if (startGenRef.current !== gen) {
          mix?.stop();
          cleanup();
          return false;
        }
      }
      const make = (src: MediaStream) => {
        try { return new MediaRecorder(src, options); }
        catch { return mime ? new MediaRecorder(src, { mimeType: mime }) : new MediaRecorder(src); }
      };
      let recorder: MediaRecorder;
      if (mix) {
        // Движок не пишет поток с холста — пишем камеру напрямую.
        try { recorder = make(mix.stream); }
        catch { mix.stop(); mix = null; recorder = make(media); }
      } else {
        recorder = make(media);
      }
      const stream = media;

      chunksRef.current = [];
      cancelledRef.current = false;
      recorder.onerror = (ev) => {
        if (recorderRef.current !== recorder) return;
        const ename = (ev as { error?: { name?: string } })?.error?.name || "?";
        applog.warn(`rec recorder error (${kind}): ${ename}`);
        const cancelled = cancelledRef.current;
        const done = resolveRef.current ?? autoStopRef.current;
        resolveRef.current = null;
        autoStopRef.current = null;
        cleanup();
        if (!cancelled) toast.error(tr("Не удалось сохранить запись — попробуйте ещё раз"));
        done?.(null);
      };
      recorder.ondataavailable = (e) => {
        if (recorderRef.current === recorder && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        if (recorderRef.current !== recorder) return;
        const activeZoom = zoomRef.current;
        const cancelled = cancelledRef.current;
        const { kindNow, blob, elapsed, type, recording } = finalizeChunks(recorder, mix);
        const done = resolveRef.current ?? autoStopRef.current;
        if (!resolveRef.current && recording && activeZoom) onAutoFinishing?.();
        resolveRef.current = null;
        autoStopRef.current = null;
        cleanup();
        if (recording) {
          applog.info(`rec stop ok (${kindNow}, ${elapsed}s, ${Math.round(blob.size / 1024)}KB, ${type})`);
        } else if (!cancelled && elapsed >= 2 && blob.size < MIN_RECORDING_BYTES) {
          applog.warn(`rec stop empty (${kindNow}, ${elapsed}s, ${blob.size}B, ${type})`);
          toast.error(tr("Не удалось сохранить запись — попробуйте ещё раз"));
        }
        done?.(await finishZoom(recording, activeZoom));
      };

      streamRef.current = stream;
      mixRef.current = mix;
      facingRef.current = facing;
      setFacing(facing);
      const detectCameras = async () => {
        const mobile = mobileCamera();
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (startGenRef.current !== gen) return;
        const cams = devices.filter(d => d.kind === "videoinput");
        // У внешних веб-камер обычно нет facingMode. Номера соответствуют
        // порядку устройств, который возвращает браузер после разрешения.
        if (!mobile) {
          const id = media.getVideoTracks()[0]?.getSettings().deviceId;
          const other = cams.find(d => d.deviceId !== id);
          const side = id && id === cams[1]?.deviceId ? "environment" : "user";
          cameraIds.current = { [side]: id, [side === "user" ? "environment" : "user"]: other?.deviceId };
          facingRef.current = side;
          setFacing(side);
        }
        setCanSwitch(mobile || cams.length > 1);
      };
      if (mix) void detectCameras();
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      try {
        recorder.start(1000);
      } catch {
        recorder.start();
      }
      // На WebKit смена трека прерывает MediaRecorder. Закрываем
      // один MP4, сохраняем микрофон и начинаем следующий.
      let segmentStart = performance.now();
      const cut = async (controller: RecordZoom) => {
        if (performance.now() - segmentStart < 350) return null;
        const old = recorder;
        const before = facingRef.current;
        const next = before === "user" ? "environment" : "user";
        const finish = old.onstop!;
        let ended = false;
        let release!: () => void;
        const interrupted = new Promise<null>(resolve => {
          release = () => { ended = true; resolve(null); };
        });
        endCutRef.current = release;
        let timeout = 0;
        const expired = new Promise<null>(resolve => {
          timeout = window.setTimeout(() => { release(); resolve(null); }, 5000);
        });
        const live = () => startGenRef.current === gen && recorderRef.current === old;
        try {
          const closed = new Promise<boolean>(resolve => {
            old.onstop = () => resolve(true);
            old.stop();
          });
          // Если пользователь отпустил кнопку во время stop(), ждём последний
          // dataavailable. При открытии новой камеры прерываем ожидание сразу.
          const complete = await Promise.race([closed, expired]);
          if (!live()) return null;
          if (!complete) throw new Error("Camera did not stop");
          if (ended) {
            if (!resolveRef.current) throw new Error("Camera switch timeout");
            finish.call(old, new Event("stop"));
            return null;
          }
          const file = new File(chunksRef.current, "video.mp4", { type: "video/mp4" });
          const usable = file.size >= MIN_RECORDING_BYTES;
          if (!usable) {
            warnSkippedPart();
            applog.warn(`rec skip short segment (${file.size}B, ${Math.round(performance.now() - segmentStart)}ms)`);
          }
          const previous = streamRef.current!;
          previous.getVideoTracks().forEach(t => t.stop());
          const open = async (mode: Facing) => {
            const cam = await getMedia({ video: camera(mode, cameraIds.current[mode], true) });
            if (!live() || ended) {
              cam.getTracks().forEach(t => t.stop());
              return null;
            }
            return { cam, mode };
          };
          const replacement = await Promise.race([interrupted, open(next).catch(() => {
            if (!live() || ended) return null;
            toast.error(tr("Не удалось переключить камеру"));
            return open(before);
          })]);
          if (!live()) return null;
          if (!replacement) {
            if (!resolveRef.current) throw new Error("Camera switch timeout");
            finish.call(old, new Event("stop"));
            return null;
          }
          const { cam, mode } = replacement;
          const source = new MediaStream([...cam.getVideoTracks(), ...previous.getAudioTracks()]);
          streamRef.current = source;
          const fresh = make(source);
          fresh.onstop = finish;
          fresh.ondataavailable = old.ondataavailable;
          fresh.onerror = old.onerror;
          try { fresh.start(1000); } catch { fresh.start(); }
          segmentStart = performance.now();
          controller.cut(usable ? file : null, before === "user");
          chunksRef.current = [];
          recorderRef.current = recorder = fresh;
          facingRef.current = mode;
          setFacing(mode);
          setStream(source);
          return mode;
        } catch (err) {
          applog.warn("rec switch failed: " + String(err));
          if (live()) old.onerror?.(new ErrorEvent("error"));
          return null;
        } finally {
          window.clearTimeout(timeout);
          if (endCutRef.current === release) endCutRef.current = null;
        }
      };

      if (kind === "video") {
        const controller = createRecordZoom(mix?.setZoom);
        if (mix) {
          zoomRef.current = controller;
          setZoom(controller);
        } else if ((recorder.mimeType || mime)?.includes("mp4")) {
          void canCropRecording().then(ok => {
            if (ok && recorderRef.current === recorder && recorder.state === "recording") {
              zoomRef.current = controller;
              setZoom(controller);
              void detectCameras();
              cutRef.current = () => cut(controller);
            }
          });
        }
      }
      setStream(kind === "video" ? stream : null);
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => {
        const elapsed = Math.round((Date.now() - startedAtRef.current) / 1000);
        setSeconds(elapsed);
        if (elapsed >= (kind === "video" ? MAX_VIDEO_SECONDS : MAX_VOICE_SECONDS)) {
          try {
            if (endCutRef.current) return;
            recorder.stop();
          } catch {
            /* уже остановлен */
          }
        }
      }, 250);
      return true;
    } catch (err) {
      const e = err as { name?: string; message?: string } | null;
      lastErrorNameRef.current = e?.name || "Error";
      applog.warn(`rec start failed (${kind}): ${e?.name || "?"} ${e?.message || ""}`.trim());
      cleanup();
      return false;
    }
  }, [cleanup, finalizeChunks]);

  /** Останавливает запись. cancel — выбросить, иначе вернуть файл. */
  const stop = useCallback((cancel = false): Promise<VoiceRecording | null> => {
    const recorder = recorderRef.current;
    if (!recorder || (recorder.state === "inactive" && !endCutRef.current)) {
      cleanup();
      return Promise.resolve(null);
    }
    const mix = mixRef.current;
    const activeZoom = zoomRef.current;
    cancelledRef.current = cancel;
    return new Promise((resolve) => {
      let nudgeTimer = 0;
      const clearTimers = () => {
        window.clearTimeout(timer);
        if (nudgeTimer) window.clearTimeout(nudgeTimer);
      };
      const wrapped = (r: VoiceRecording | null) => {
        clearTimers();
        resolve(r);
      };
      if (!cancel) {
        // На iOS WebKit MediaRecorder.stop() иногда ждёт EOF от треков; остановка
        // треков захвата без сброса буфера помогает дописать audio/mp4.
        nudgeTimer = window.setTimeout(() => {
          if (resolveRef.current !== wrapped) return;
          applog.info(`rec stop nudge (${kindRef.current}, state=${recorder.state}, chunks=${chunksRef.current.length})`);
          streamRef.current?.getTracks().forEach((t) => t.stop());
          camRef.current?.getTracks().forEach((t) => t.stop());
          mixRef.current?.stop();
        }, 2500);
      }
      const timer = window.setTimeout(() => {
        if (resolveRef.current !== wrapped) return;
        const { kindNow, blob, elapsed, recording } = finalizeChunks(recorder, mix);
        applog.warn(`rec stop timeout (${kindNow}, state=${recorder.state}, chunks=${chunksRef.current.length}, bytes=${blob.size}, elapsed=${elapsed}s) — forced cleanup`);
        resolveRef.current = null;
        autoStopRef.current = null;
        cleanup();
        if (!cancel && recording) {
          resolve(finishZoom(recording, activeZoom));
          return;
        }
        if (!cancel) toast.error(tr("Не удалось сохранить запись — попробуйте ещё раз"));
        resolve(null);
      }, cancel ? 1500 : 6000);
      resolveRef.current = wrapped;
      try {
        if (endCutRef.current) endCutRef.current();
        else recorder.stop();
      } catch {
        clearTimers();
        resolveRef.current = null;
        cleanup();
        if (!cancel) toast.error(tr("Не удалось сохранить запись — попробуйте ещё раз"));
        resolve(null);
      }
    });
  }, [cleanup, finalizeChunks]);

  /** Сменить камеру посреди записи треугольника (фронтальная ↔ задняя).
   *  Вернёт камеру, что снимает теперь, или null — не вышло. */
  const switchCamera = useCallback(async (): Promise<Facing | null> => {
    const mix = mixRef.current;
    const cut = cutRef.current;
    if ((!mix && !cut) || switchingRef.current || recorderRef.current?.state !== "recording") return null;
    const gen = startGenRef.current;
    switchingRef.current = true;
    setSwitching(true);
    const reset = () => {
      if (gen !== startGenRef.current) return;
      switchingRef.current = false;
      setSwitching(false);
    };
    if (!mix) return cut!().finally(reset);
    const prev = facingRef.current;
    const next: Facing = prev === "user" ? "environment" : "user";
    // Некоторые устройства держат одну камеру. Отпускаем её перед сменой. На это
    // время холст держит последний кадр, запись и звук идут дальше.
    const stopVideo = () => {
      streamRef.current?.getVideoTracks().forEach((t) => t.stop());
      camRef.current?.getTracks().forEach((t) => t.stop());
      camRef.current = null;
    };
    const take = async (f: Facing) => {
      const cam = await getMedia({ video: camera(f, cameraIds.current[f], f !== prev) });
      // Запись успела закончиться, пока камера просыпалась, — она не нужна.
      if (mixRef.current !== mix) { cam.getTracks().forEach((t) => t.stop()); return false; }
      camRef.current = cam;
      mix.setSource(cam, f === "user");
      facingRef.current = f;
      setFacing(f);
      setStream(cam);
      return true;
    };
    try {
      stopVideo();
      return (await take(next)) ? next : null;
    } catch {
      if (gen !== startGenRef.current) return null;
      toast.error(tr("Не удалось переключить камеру"));
      // Новая не открылась — возвращаем прежнюю.
      try { await take(prev); } catch {
        if (mixRef.current === mix) recorderRef.current?.onerror?.(new ErrorEvent("error"));
      }
      return null;
    } finally {
      reset();
    }
  }, []);

  useEffect(() => cleanup, [cleanup]);

  return { recording, seconds, stream, zoom, start, stop, numberedCameras: !mobileCamera(), facing, canSwitch, switching, switchCamera, getLastErrorName };
}
