/**
 * Короткие UI-звуки (входящее сообщение, отправка, аудио-стикеры, рингтон)
 * через Web Audio API.
 *
 * Зачем не <audio>: на iOS в WKWebView любой HTMLMediaElement регистрируется
 * в системном Now Playing — на заблокированном экране повисает медиа-виджет
 * с названием приложения и залипает там. Буфер Web Audio такого не делает,
 * поэтому короткие звуки не «захватывают» локскрин.
 */

import { getSetting } from "./settings";

// У интерфейса и питомцев свои долгоживущие контексты Web Audio.
const outputs = new Map<BaseAudioContext, GainNode>();
const volumeKey = "hyax:setting:sfx_volume";
let level = 1;
try {
  const raw = localStorage.getItem(volumeKey);
  if (raw?.trim() && Number(raw) >= 0 && Number(raw) <= 1) level = Number(raw);
} catch { /* закрытое хранилище */ }

export function getSfxVolume() { return level; }

export function setSfxVolume(value: number) {
  if (!Number.isFinite(value)) return;
  level = Math.max(0, Math.min(1, value));
  for (const output of outputs.values()) output.gain.value = level;
  try { localStorage.setItem(volumeKey, String(level)); } catch { /* до перезапуска */ }
}

export function sfxOutput(context: BaseAudioContext) {
  let output = outputs.get(context);
  if (!output) {
    output = context.createGain();
    output.gain.value = level;
    output.connect(context.destination);
    outputs.set(context, output);
  }
  return output;
}

let ctx: AudioContext | null = null;
const cache = new Map<string, Promise<AudioBuffer>>();
// Сколько звуков идёт сейчас: после последнего контекст приостанавливаем —
// работающий, пусть и тихий, контекст держит аудиосессию iOS, и музыка
// другого приложения не возвращалась после одного звука отправки.
let playingNow = 0;
let suspendTimer = 0;
// Сколько захватов микрофона активно сейчас (getUserMedia с audio): пока > 0,
// переводить navigator.audioSession в «ambient» нельзя — WebKit на iOS 17/18
// отклоняет захват микрофона с InvalidStateError (баг-репорт 10372bc1).
let captureLocks = 0;
let guardInstalled = false;
const beforeCaptureHooks = new Set<() => void>();

export function onBeforeAudioCapture(fn: () => void): () => void {
  beforeCaptureHooks.add(fn);
  return () => beforeCaptureHooks.delete(fn);
}

export function isAudioCaptureActive(): boolean {
  return captureLocks > 0;
}

function audioSession(): { type: string } | null {
  return typeof navigator !== "undefined" ? ((navigator as any).audioSession ?? null) : null;
}

function restoreAutoSession() {
  const s = audioSession();
  if (!s) return;
  try {
    if (s.type !== "auto" && s.type !== "play-and-record") {
      s.type = "auto";
    }
  } catch { /* старый WebKit */ }
}

/**
 * Подготовить аудиосессию iOS WebKit перед getUserMedia({ audio }):
 * в категории «ambient» / «playback» WebKit бросает
 * InvalidStateError: AudioSession category is not compatible with audio capture.
 */
export function releaseAudioSessionForCapture(forcePlayAndRecord = false): void {
  window.clearTimeout(suspendTimer);
  beforeCaptureHooks.forEach((fn) => {
    try { fn(); } catch { /* ignore */ }
  });
  if (ctx && ctx.state === "running") {
    void ctx.suspend().catch(() => {});
  }
  const s = audioSession();
  if (!s) return;
  try {
    const target = forcePlayAndRecord ? "play-and-record" : "auto";
    if (s.type !== target) s.type = target;
  } catch { /* старый WebKit */ }
}

function trackCapturedStream(stream: MediaStream): void {
  const audioTracks = stream.getAudioTracks().filter((t) => t.readyState !== "ended");
  if (!audioTracks.length) {
    if (captureLocks === 0) restoreAutoSession();
    return;
  }
  for (const track of audioTracks) {
    captureLocks += 1;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      captureLocks = Math.max(0, captureLocks - 1);
      if (captureLocks === 0) {
        const s = audioSession();
        if (s) {
          try { if (s.type !== "auto") s.type = "auto"; } catch { /* ignore */ }
        }
      }
    };
    track.addEventListener("ended", finish, { once: true });
    const origStop = track.stop.bind(track);
    track.stop = () => {
      try { origStop(); } finally { finish(); }
    };
  }
}

/**
 * Единая защита всех вызовов getUserMedia({ audio }) (голосовые, треугольники,
 * звонки, проверка микрофона, чаты рядом): автоматически сбрасывает «ambient»
 * перед открытием микрофона и повторяет попытку с «play-and-record» при гонке WebKit.
 */
export function installAudioSessionCaptureGuard(): void {
  if (guardInstalled || typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
  guardInstalled = true;
  const md = navigator.mediaDevices;
  const orig = md.getUserMedia.bind(md);
  md.getUserMedia = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
    const wantsAudio = Boolean(constraints && constraints.audio);
    if (!wantsAudio) {
      return orig(constraints);
    }
    captureLocks += 1;
    releaseAudioSessionForCapture(false);
    try {
      let stream: MediaStream;
      try {
        stream = await orig(constraints);
      } catch (err) {
        const e = err as { name?: string; message?: string } | null;
        const incompatible =
          e?.name === "InvalidStateError" ||
          /AudioSession|audio capture/i.test(String(e?.message || ""));
        if (!incompatible) throw err;
        releaseAudioSessionForCapture(true);
        await new Promise((r) => setTimeout(r, 60));
        stream = await orig(constraints);
      }
      trackCapturedStream(stream);
      return stream;
    } finally {
      captureLocks = Math.max(0, captureLocks - 1);
      if (captureLocks === 0) {
        const s = audioSession();
        if (s) {
          try { if (s.type !== "auto") s.type = "auto"; } catch { /* ignore */ }
        }
      }
    }
  };
}

installAudioSessionCaptureGuard();

function soundEnded() {
  playingNow = Math.max(0, playingNow - 1);
  if (playingNow) return;
  if (!isAudioCaptureActive()) restoreAutoSession();
  window.clearTimeout(suspendTimer);
  suspendTimer = window.setTimeout(() => {
    if (!playingNow) {
      if (!isAudioCaptureActive()) restoreAutoSession();
      if (ctx && ctx.state === "running") void ctx.suspend().catch(() => {});
    }
  }, 800);
}

function context(): AudioContext | null {
  try {
    if (!ctx || ctx.state === "closed") {
      const Ctor = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    return ctx;
  } catch {
    return null;
  }
}

function load(url: string, c: AudioContext): Promise<AudioBuffer> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => r.arrayBuffer())
      .then((b) => c.decodeAudioData(b));
    cache.set(url, p);
    void p.catch(() => { if (cache.get(url) === p) cache.delete(url); });
  }
  return p;
}

function ensureAmbientSession() {
  if (isAudioCaptureActive()) return;
  const s = audioSession();
  if (!s) return;
  try {
    if (s.type !== "ambient") s.type = "ambient";
  } catch { /* старый WebKit */ }
}

// Resume during the user gesture, before waiting for the send acknowledgement.
export function prepareActionSound(url: string) {
  if (level === 0 || document.hidden || !getSetting("sfx_actions") || isAudioCaptureActive()) return;
  const c = context();
  if (!c) return;
  ensureAmbientSession();
  playingNow += 1;
  void Promise.all([c.resume(), load(url, c)]).catch(() => {}).finally(soundEnded);
}

/** Проиграть звук. Возвращает функцию остановки (нужна для зацикленного рингтона). */
export async function playSfx(
  url: string,
  opts: { call?: boolean; volume?: number; loop?: boolean; onEnded?: () => void; tap?: boolean; onError?: () => void } = {}
): Promise<() => void> {
  // Звук отправки выключен в настройках — молчим (локальная настройка устройства).
  if (url.includes("/sounds/send") && !getSetting("sfx_send")) return () => {};
  if (!opts.call && level === 0) {
    opts.onEnded?.();
    return () => {};
  }
  const c = context();
  if (!c) { opts.onError?.(); return () => {}; }
  let released = false;
  const release = () => { if (released) return; released = true; soundEnded(); };
  try {
    // «ambient» смешивается с фоновой музыкой (Spotify и др.) на iOS и не ставит её на паузу.
    ensureAmbientSession();
    playingNow += 1;
    if (c.state !== "running") await c.resume();
    const buf = await load(url, c);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = !!opts.loop;
    src.onended = () => { release(); opts.onEnded?.(); };
    const gain = c.createGain();
    gain.gain.value = opts.volume ?? 1;
    src.connect(gain).connect(opts.call ? c.destination : sfxOutput(c));
    src.start();
    return () => {
      try {
        src.stop();
      } catch {
        /* уже остановлен */
      }
    };
  } catch {
    release();
    opts.onError?.();
    return () => {};
  }
}
