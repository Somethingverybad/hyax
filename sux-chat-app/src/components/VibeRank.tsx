import { Atom, AudioLines, ChevronsUp, Crosshair, Crown, Dumbbell, Mountain, Orbit, PawPrint, Shield, Sparkles, Swords, TrainFront, Zap } from "lucide-react";
import type { DisplayLevel } from "@/lib/vibeState";
import { t } from "@/lib/i18n";
import "./VibeRank.css";

function Copter({ size, strokeWidth }: { size: number; strokeWidth: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <path className="vibe-rotor" d="M5 3h17" />
      <path d="M13.5 3v5M2 8l2 5h4M8 13l2-5h5c4 0 7 4 7 7q0 2-3 2h-7zM13 17v4m5-4v4M9 21h12" />
    </svg>
  );
}

const icons = {
  wave: AudioLines, weight: Dumbbell, rock: Mountain, bolt: Zap, hunter: Crosshair,
  axes: Swords, shield: Shield, train: TrainFront, crown: Crown, beast: PawPrint, aura: Sparkles,
  mega: ChevronsUp, copter: Copter, giga: Orbit, tera: Atom,
};

export default function VibeRank({ level }: { level: DisplayLevel }) {
  const Icon = level.emblem && icons[level.emblem];
  if (!Icon) return <>{t(level.name)}</>;
  return (
    <span className="vibe-rank" data-emblem={level.emblem} style={{ ["--metal" as string]: level.color }}>
      <Icon aria-hidden size={15} strokeWidth={2.6} />
      {t(level.name)}
    </span>
  );
}
