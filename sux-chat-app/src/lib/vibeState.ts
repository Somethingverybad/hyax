import { hasPremiumProfile } from "./accounts.ts";
import type { VibeLevel, VibeLevelsConfig } from "@/api/client";

// Only the client extends the ladder. Never persist these ranks in the shared admin config.
const ranks = [
  [150, "Здоровяк", "#e79536", "weight"],
  [350, "Скала", "#789bbf", "rock"],
  [600, "Тестостерон", "#ff5149", "bolt"],
  [1000, "Берсерк", "#df52a2", "axes"],
  [1500, "Титан", "#9666ff", "shield"],
  [2500, "Колосс", "#dba32a", "crown"],
] as const;

export type DisplayLevel = VibeLevel & { emblem?: typeof ranks[number][3] };

/** Вайб ниже нуля (жалобы, выключенный звук входящих): шкала целиком красная. */
export const NEGATIVE_VIBE_COLOR = "#ef4444";

// В своём профиле шкала должна совпадать с карточкой подписки.
// Старые ответы /vibe могут вообще не содержать is_premium.
export function vibePremium(profilePremium?: boolean, meterPremium?: boolean, username?: string): boolean {
  // Только данные владельца карточки. Подписка смотрящего здесь не участвует.
  return hasPremiumProfile({ is_premium: profilePremium ?? meterPremium, username });
}

// В Мониторинге статус относится к строке участника, независимо от прав администратора.
export function monitoredVibe(user: { username: string; role: string; is_premium?: boolean; vibe: number }, cfg: VibeLevelsConfig) {
  const premium = vibePremium(user.is_premium, user.role === "premium" ? true : undefined, user.username);
  return { premium, ...vibeState(user.vibe, cfg, premium) };
}

export function vibeState(v: number, cfg: VibeLevelsConfig, premium = false): { level: DisplayLevel | null; next: DisplayLevel | null; fill: number; glow: boolean } {
  const levels: DisplayLevel[] = [...cfg.levels].sort((a, b) => a.min_vibe - b.min_vibe);
  if (premium === true && levels.length) {
    const base = Math.max(500, levels[levels.length - 1].min_vibe);
    for (const [offset, name, color, emblem] of ranks) {
      levels.push({ min_vibe: base + offset, name, color, emblem, glow: true });
    }
  }
  if (v < 0) {
    return { level: { min_vibe: v, name: "В минусе", color: NEGATIVE_VIBE_COLOR, glow: false } as VibeLevel, next: levels[0] || null, fill: 1, glow: false };
  }
  let level: DisplayLevel | null = null;
  for (const l of levels) if (l.min_vibe <= v) level = l;
  const next = levels.find((l) => l.min_vibe > v) || null;
  const start = level ? level.min_vibe : 0;
  const span = next ? next.min_vibe - start : Math.max(1, cfg.bar_length);
  const fill = Math.max(0, Math.min(1, (v - start) / span));
  const glow = level ? level.glow : v >= cfg.bar_length;
  return { level, next, fill, glow };
}
