import { Atom, AudioLines, ChevronsUp, Crosshair, Crown, Dumbbell, Mountain, Orbit, PawPrint, Shield, Sparkles, Swords, TrainFront, Zap } from "lucide-react";
import type { DisplayLevel } from "@/lib/vibeState";
import { t } from "@/lib/i18n";
import "./VibeRank.css";

const icons = {
  wave: AudioLines, weight: Dumbbell, rock: Mountain, bolt: Zap, hunter: Crosshair,
  axes: Swords, shield: Shield, train: TrainFront, crown: Crown, beast: PawPrint, aura: Sparkles,
  mega: ChevronsUp, giga: Orbit, tera: Atom,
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
