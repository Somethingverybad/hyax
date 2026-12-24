import type { VibeLevel, VibeLevelsConfig } from "@/api/client";

// Only the client extends the ladder. Never persist these ranks in the shared admin config.
// Fixed scores for the production ladder (Diamond at 500). Never follow a live leaderboard.
const ranks = [
  [600, "Viber", "#45c8ff", "wave"],
  [900, "Здоровяк", "#e79536", "weight"],
  [1100, "Скала", "#789bbf", "rock"],
  [1300, "Тестостерон", "#ff5149", "bolt"],
  [1450, "Vibe Hunter", "#a3db47", "hunter"],
  [2000, "Берсерк", "#df52a2", "axes"],
  [2200, "Титан", "#9666ff", "shield"],
  [5000, "Vibe Train", "#ffb438", "train"],
  [9000, "Колосс", "#dba32a", "crown"],
  [11000, "Vibe Beast", "#ff7048", "beast"],
  [13500, "Аурафармер", "#34d5b8", "aura"],
  [17500, "Mega Viber", "#38c5ff", "mega"],
  [20000, "Vibe Copter", "#64e6b2", "copter"],
  [25000, "Giga Viber", "#e282ff", "giga"],
  [40000, "Tera Viber", "#ffc65a", "tera"],
] as const;

export type DisplayLevel = VibeLevel & { emblem?: typeof ranks[number][3] };

/** Вайб ниже нуля (жалобы, выключенный звук входящих): шкала целиком красная. */
export const NEGATIVE_VIBE_COLOR = "#ef4444";

// В своём профиле шкала должна совпадать с карточкой подписки.
// Старые ответы /vibe могут вообще не содержать is_premium.
export function vibePremium(profilePremium?: boolean, meterPremium?: boolean): boolean {
  // Только данные владельца карточки. Подписка смотрящего здесь не участвует.
  return (profilePremium ?? meterPremium) === true;
}

// В Мониторинге статус относится к строке участника, независимо от прав администратора.
export function monitoredVibe(user: { username: string; role: string; is_premium?: boolean; vibe: number }, cfg: VibeLevelsConfig) {
  const premium = vibePremium(user.is_premium, user.role === "premium" ? true : undefined);
  return { premium, ...vibeState(user.vibe, cfg, premium) };
}

export function vibeState(v: number, cfg: VibeLevelsConfig, premium = false): { level: DisplayLevel | null; next: DisplayLevel | null; fill: number; glow: boolean } {
  const levels: DisplayLevel[] = [...cfg.levels].sort((a, b) => a.min_vibe - b.min_vibe);
  if (premium === true && levels.length) {
    const shift = Math.max(0, levels[levels.length - 1].min_vibe - 500);
    for (const [score, name, color, emblem] of ranks) {
      levels.push({ min_vibe: score + shift, name, color, emblem, glow: true });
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
