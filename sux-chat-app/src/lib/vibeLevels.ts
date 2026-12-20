import { useEffect, useState } from "react";
import { api, type VibeLevelsConfig } from "@/api/client";

/**
 * Уровни вайбометра (настраивает админ): с порога шкала и число красятся в
 * цвет уровня. Шкала показывает путь до следующего уровня; на последнем —
 * bar_length баллов от его порога, потом полная.
 */
const CACHE = "hyax.vibe-levels";
const readCfg = (): VibeLevelsConfig | null => { try { const v = localStorage.getItem(CACHE); return v ? JSON.parse(v) : null; } catch { return null; } };
const writeCfg = (c: VibeLevelsConfig) => { try { localStorage.setItem(CACHE, JSON.stringify(c)); } catch { /* недоступно */ } };
const FALLBACK: VibeLevelsConfig = { bar_length: 10, levels: [] };
let inflight: Promise<VibeLevelsConfig> | null = null;

export function loadVibeLevels(force = false): Promise<VibeLevelsConfig> {
  if (!inflight || force) {
    inflight = api.getVibeLevels()
      .then((c) => { writeCfg(c); return c; })
      .catch(() => readCfg() || FALLBACK);
  }
  return inflight;
}

export function useVibeLevels(): VibeLevelsConfig {
  const [cfg, setCfg] = useState<VibeLevelsConfig>(() => readCfg() || FALLBACK);
  useEffect(() => { let off = false; void loadVibeLevels().then((c) => { if (!off) setCfg(c); }); return () => { off = true; }; }, []);
  return cfg;
}

export { vibeState, NEGATIVE_VIBE_COLOR } from "./vibeState";
