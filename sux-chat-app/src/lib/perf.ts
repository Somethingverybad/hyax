import { useEffect, useState } from "react";
import { applog } from "@/lib/applog";
import { animationsOn, applyNavAnimAttr, MOTION_EVENT, reducedMotion, setAnimationsOn } from "@/lib/navAnim";
import { getSetting, setSetting } from "@/lib/settings";

export type PerfTier = "high" | "medium" | "low";
export type PerfMode = "auto" | PerfTier | "custom";

export interface PerfEffects {
  blur: boolean;
  motion: boolean;
  aura: boolean;
  backgrounds: boolean;
  pets: boolean;
  videoAvatars: boolean;
}

export interface PerfProbeResult {
  version: number;
  tier: PerfTier;
  score: number;
  memoryGb: number | null;
  cores: number | null;
  gpu: string;
  cpuMs: number;
  frameMs: number;
  reasons: string[];
  ts: number;
}

export const PERF_PRESETS: Record<PerfTier, PerfEffects> = {
  high: { blur: true, motion: true, aura: true, backgrounds: true, pets: true, videoAvatars: true },
  medium: { blur: false, motion: true, aura: false, backgrounds: false, pets: true, videoAvatars: true },
  low: { blur: false, motion: false, aura: false, backgrounds: false, pets: false, videoAvatars: false },
};

export const PERF_EVENT = "hyax:perf";
export const PERF_MODAL_EVENT = "hyax:perf-modal";

const MODE_KEY = "hyax:perf:mode";
const PROBE_KEY = "hyax:perf:probe";
const EFFECTS_KEY = "hyax:perf:effects";
const PROMPTED_KEY = "hyax:perf:prompted";
const MOTION_KEY = "hyax:motion";
const PROBE_VERSION = 2;

const WEAK_GPU_RE =
  /PowerVR\s*(GE8|Rogue|SGX)|Mali-(400|450|T\d+|G31|G51|G52|G57\s*MC1)|Adreno\s*\(TM\)\s*(3\d\d|4\d\d|50\d|51\d|530|610|612)|SwiftShader|llvmpipe|Software/i;
const MID_GPU_RE = /Mali-(G57|G68|G72|G76)|Adreno\s*\(TM\)\s*(61[689]|620|630|640|642|650)/i;

let promptPending = false;
let probeInFlight: Promise<PerfProbeResult | null> | null = null;
let probeScheduled = false;

const isAndroid = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
const isIOS = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
const isMobileUa = () => isAndroid() || isIOS();

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* приватный режим */
  }
}

export function getPerfMode(): PerfMode {
  try {
    const raw = localStorage.getItem(MODE_KEY) as PerfMode | null;
    if (raw === "auto" || raw === "high" || raw === "medium" || raw === "low" || raw === "custom") return raw;
  } catch {
    /* приватный режим */
  }
  return "auto";
}

export function getPerfProbe(): PerfProbeResult | null {
  const probe = readJson<PerfProbeResult>(PROBE_KEY);
  return probe && typeof probe.tier === "string" ? probe : null;
}

export function getEffectivePerfTier(): PerfTier {
  const mode = getPerfMode();
  if (mode === "high" || mode === "medium" || mode === "low") return mode;
  const probe = getPerfProbe();
  if (!probe || probe.version !== PROBE_VERSION) return "high";
  return probe.tier;
}

export function getPerfEffects(): PerfEffects {
  const mode = getPerfMode();
  const base = { ...PERF_PRESETS[getEffectivePerfTier()] };
  const saved = mode === "custom" ? readJson<Partial<PerfEffects>>(EFFECTS_KEY) : null;
  const merged: PerfEffects = saved ? { ...base, ...saved } : base;
  return {
    ...merged,
    motion: animationsOn() && !reducedMotion(),
    backgrounds: merged.backgrounds && getSetting("wallpaper_anim"),
  };
}

export function usePerfEffects(): PerfEffects {
  const [effects, setEffects] = useState<PerfEffects>(() => getPerfEffects());
  useEffect(() => {
    const sync = () => setEffects(getPerfEffects());
    const onSetting = (e: Event) => {
      if ((e as CustomEvent<{ key?: string }>).detail?.key === "wallpaper_anim") sync();
    };
    window.addEventListener(PERF_EVENT, sync);
    window.addEventListener(MOTION_EVENT, sync);
    window.addEventListener("hyax:setting", onSetting);
    return () => {
      window.removeEventListener(PERF_EVENT, sync);
      window.removeEventListener(MOTION_EVENT, sync);
      window.removeEventListener("hyax:setting", onSetting);
    };
  }, []);
  return effects;
}

export function applyPerfAttrs() {
  if (typeof document === "undefined") return;
  const effects = getPerfEffects();
  const tier = getEffectivePerfTier();
  document.documentElement.dataset.perfBlur = effects.blur ? "on" : "off";
  document.documentElement.dataset.perfTier = tier;
  applyNavAnimAttr();
}

function emitPerfChanged() {
  try {
    window.dispatchEvent(new Event(PERF_EVENT));
  } catch {
    /* нет DOM */
  }
}

export function setPerfMode(mode: PerfMode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* приватный режим */
  }
  if (mode === "custom") {
    applyPerfAttrs();
    emitPerfChanged();
    return;
  }
  const tier: PerfTier = mode === "auto" ? (getPerfProbe()?.tier ?? "high") : mode;
  const preset = PERF_PRESETS[tier];
  writeJson(EFFECTS_KEY, preset);
  setAnimationsOn(preset.motion);
  setSetting("wallpaper_anim", preset.backgrounds);
  applyPerfAttrs();
  emitPerfChanged();
}

export function setPerfEffect<K extends keyof PerfEffects>(key: K, value: boolean) {
  const current = getPerfEffects();
  const next: PerfEffects = { ...current, [key]: value };
  try {
    localStorage.setItem(MODE_KEY, "custom");
  } catch {
    /* приватный режим */
  }
  writeJson(EFFECTS_KEY, next);
  if (key === "motion") setAnimationsOn(value);
  if (key === "backgrounds") setSetting("wallpaper_anim", value);
  applyPerfAttrs();
  emitPerfChanged();
}

export function isPerfPromptPending(): boolean {
  return promptPending;
}

export function markPerfPromptDone() {
  promptPending = false;
  try {
    localStorage.setItem(PROMPTED_KEY, "1");
  } catch {
    /* приватный режим */
  }
}

export function openPerfModal(view: "summary" | "manual" = "manual") {
  try {
    window.dispatchEvent(new CustomEvent(PERF_MODAL_EVENT, { detail: { view } }));
  } catch {
    /* нет DOM */
  }
}

function detectGpuRenderer(): string {
  if (typeof document === "undefined") return "";
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const gl =
      (canvas.getContext("webgl") as WebGLRenderingContext | null) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
    if (!gl) return "";
    try {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      if (ext) {
        const unmasked = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        if (typeof unmasked === "string" && unmasked.trim()) return unmasked.trim();
      }
      const renderer = gl.getParameter(gl.RENDERER);
      return typeof renderer === "string" ? renderer.trim() : "";
    } finally {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    return "";
  }
}

function deviceMemoryGb(): number | null {
  try {
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    return typeof mem === "number" && Number.isFinite(mem) ? mem : null;
  } catch {
    return null;
  }
}

function cpuCores(): number | null {
  try {
    const cores = navigator.hardwareConcurrency;
    return typeof cores === "number" && Number.isFinite(cores) ? cores : null;
  } catch {
    return null;
  }
}

export function initPerf() {
  const existing = getPerfProbe();
  if (getPerfMode() === "auto" && existing && existing.version !== PROBE_VERSION) {
    // Сбрасываем ошибочное авто-понижение старой версии пробы (например, iOS в энергосбережении 30fps).
    writeJson(EFFECTS_KEY, PERF_PRESETS.high);
    if (!reducedMotion()) setAnimationsOn(true);
    setSetting("wallpaper_anim", true);
    try {
      localStorage.removeItem(PROBE_KEY);
      localStorage.removeItem(PROMPTED_KEY);
    } catch {
      /* приватный режим */
    }
  }
  applyPerfAttrs();
  if (typeof document === "undefined") return;
  if (getPerfMode() !== "auto" || getPerfProbe()) return;
  const mem = deviceMemoryGb();
  const gpu = detectGpuRenderer();
  if ((mem !== null && mem <= 2) || (isAndroid() && WEAK_GPU_RE.test(gpu))) {
    document.documentElement.dataset.perfBlur = "off";
    document.documentElement.dataset.perfTier = "low";
  }
}

function runCpuMicroBench(): number {
  const start = performance.now();
  const items: { k: number; s: string }[] = new Array(3500);
  let acc = 0;
  for (let i = 0; i < items.length; i++) {
    acc += Math.sin(i * 0.13) * Math.cos(i * 0.07);
    items[i] = { k: Math.round((acc + i * 1.7) * 1000) % 9973, s: `m-${i & 63}-${Math.round(acc)}` };
  }
  items.sort((a, b) => a.k - b.k);
  return Math.round((performance.now() - start) * 10) / 10;
}

function runFrameMicroBench(): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || !document.body || document.hidden) {
      resolve(null);
      return;
    }
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText =
      "position:fixed;left:0;top:0;width:64px;height:64px;opacity:0.01;pointer-events:none;z-index:-1;background:linear-gradient(135deg,#22c55e,#3b82f6);overflow:hidden;";
    const child = document.createElement("div");
    child.style.cssText =
      "position:absolute;inset:4px;background:rgba(255,255,255,0.2);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);will-change:transform;";
    host.appendChild(child);
    document.body.appendChild(host);

    const times: number[] = [];
    let rafId = 0;
    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      host.remove();
    };
    const tick = (now: number) => {
      if (document.hidden) {
        cleanup();
        resolve(null);
        return;
      }
      times.push(now);
      const step = times.length;
      if (step <= 10) {
        child.style.transform = `translate3d(${step * 2}px, ${step}px, 0)`;
        rafId = requestAnimationFrame(tick);
        return;
      }
      cleanup();
      const deltas: number[] = [];
      for (let i = 2; i < times.length; i++) {
        deltas.push(times[i] - times[i - 1]);
      }
      deltas.sort((a, b) => a - b);
      const median = deltas.length ? deltas[Math.floor(deltas.length / 2)] : 16.7;
      resolve(Math.round(median * 10) / 10);
    };
    rafId = requestAnimationFrame(tick);
  });
}

function computeTier(
  score: number,
  mobile: boolean,
  ios: boolean,
  android: boolean,
): PerfTier {
  if (!mobile) return score < 35 ? "low" : "high";
  if (ios) return score < 40 ? "low" : score < 55 ? "medium" : "high";
  if (android || mobile) return score < 50 ? "low" : score < 75 ? "medium" : "high";
  return "high";
}

export async function runPerfProbe(options?: { force?: boolean; apply?: boolean }): Promise<PerfProbeResult | null> {
  if (typeof window === "undefined" || typeof document === "undefined" || document.hidden) return null;
  if (!options?.force) {
    const cached = getPerfProbe();
    if (cached && cached.version === PROBE_VERSION) return cached;
  }
  if (probeInFlight) return probeInFlight;

  probeInFlight = (async () => {
    const memoryGb = deviceMemoryGb();
    const cores = cpuCores();
    const gpu = detectGpuRenderer();
    const cpuMs = runCpuMicroBench();
    const frameMs = await runFrameMicroBench();
    if (frameMs === null) return null;

    const android = isAndroid();
    const ios = isIOS();
    const mobile = isMobileUa();

    let score = 100;
    const reasons: string[] = [];

    if (ios) {
      // На iOS WebKit всегда маскирует hardwareConcurrency под 4 ядра, а режим
      // энергосбережения ограничивает requestAnimationFrame до 30 fps (~33.3 мс)
      // даже на iPhone 16. Поэтому на iPhone понижаем графику только на реально
      // старом/перегруженном CPU или при системном «Уменьшении движения».
      if (cpuMs > 110) {
        score -= 65;
        reasons.push(`CPU ${Math.round(cpuMs)} мс`);
      } else if (cpuMs > 80 && frameMs > 45) {
        score -= 50;
        reasons.push(`CPU ${Math.round(cpuMs)} мс`);
      }
      if (reducedMotion()) {
        score -= 50;
        reasons.push("Уменьшение движения");
      }
    } else {
      if (memoryGb !== null && memoryGb <= 2) {
        score -= 60;
        reasons.push(`RAM ${memoryGb} ГБ`);
      } else if (memoryGb !== null && memoryGb <= 3) {
        score -= 40;
        reasons.push(`RAM ${memoryGb} ГБ`);
      } else if (memoryGb !== null && memoryGb <= 4 && android) {
        score -= 10;
      }

      if (android && cores !== null && cores <= 4) {
        score -= 15;
        reasons.push(`${cores} ядер CPU`);
      }

      if (WEAK_GPU_RE.test(gpu)) {
        score -= 45;
        reasons.push(`GPU ${gpu}`);
      } else if (MID_GPU_RE.test(gpu) && android) {
        score -= 10;
      }

      if (cpuMs > 65) {
        score -= 30;
        reasons.push(`CPU ${Math.round(cpuMs)} мс`);
      } else if (cpuMs > 40) {
        score -= 15;
      }

      // 33.3 мс — потолок 30 fps в режиме энергосбережения; без медленного CPU
      // сам по себе он не означает слабое железо.
      if (frameMs > 38) {
        score -= 30;
        reasons.push(`кадр ${Math.round(frameMs)} мс`);
      } else if (frameMs > 26 && cpuMs > 35) {
        score -= 15;
      }

      if (reducedMotion()) {
        score -= 40;
      }
    }

    score = Math.max(0, Math.min(100, score));
    const tier = computeTier(score, mobile, ios, android);
    const result: PerfProbeResult = {
      version: PROBE_VERSION,
      tier,
      score,
      memoryGb,
      cores,
      gpu,
      cpuMs,
      frameMs,
      reasons,
      ts: Date.now(),
    };
    writeJson(PROBE_KEY, result);
    applog.info(
      `perf probe: tier=${tier} score=${score} ram=${memoryGb ?? "?"} cores=${cores ?? "?"} cpu=${cpuMs}ms frame=${frameMs}ms gpu=${gpu || "?"}`,
    );

    if (options?.apply !== false) {
      if (options?.force) {
        try {
          localStorage.setItem(MODE_KEY, "auto");
        } catch {
          /* приватный режим */
        }
      }
      if (getPerfMode() === "auto") {
        const preset = PERF_PRESETS[tier];
        let hadMotionPref = false;
        let alreadyPrompted = false;
        try {
          hadMotionPref = localStorage.getItem(MOTION_KEY) !== null;
          alreadyPrompted = localStorage.getItem(PROMPTED_KEY) === "1";
        } catch {
          /* приватный режим */
        }

        if (tier !== "high") {
          writeJson(EFFECTS_KEY, preset);
          if (options?.force || !hadMotionPref) setAnimationsOn(preset.motion);
          setSetting("wallpaper_anim", preset.backgrounds);
          applyPerfAttrs();
          emitPerfChanged();
          if (options?.force || !alreadyPrompted) {
            promptPending = true;
            openPerfModal("summary");
          }
        } else {
          if (options?.force) {
            writeJson(EFFECTS_KEY, preset);
            setAnimationsOn(true);
            setSetting("wallpaper_anim", true);
          }
          markPerfPromptDone();
          applyPerfAttrs();
          emitPerfChanged();
        }
      }
    }

    return result;
  })().finally(() => {
    probeInFlight = null;
  });

  return probeInFlight;
}

export function schedulePerfProbe() {
  if (typeof window === "undefined" || probeScheduled) return;
  if (getPerfMode() === "auto") {
    const cached = getPerfProbe();
    if (cached && cached.version === PROBE_VERSION) return;
  }
  probeScheduled = true;

  const trigger = () => {
    if (document.hidden) {
      const onVis = () => {
        if (!document.hidden) {
          document.removeEventListener("visibilitychange", onVis);
          void runPerfProbe();
        }
      };
      document.addEventListener("visibilitychange", onVis);
      return;
    }
    void runPerfProbe();
  };

  window.setTimeout(() => {
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(trigger, { timeout: 2000 });
    else trigger();
  }, 2800);
}
