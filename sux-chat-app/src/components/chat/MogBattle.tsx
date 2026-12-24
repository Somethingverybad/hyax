import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import Identicon from "@/components/Identicon";
import { api } from "@/api/client";
import { useVibeLevels, vibeState } from "@/lib/vibeLevels";
import { readCache } from "@/lib/session-cache";
import { isAudioCaptureActive, playSfx } from "@/lib/sfx";
import { getSetting } from "@/lib/settings";
import "./MogBattle.css";

import { type Scene } from "@/lib/actionScenes";
import PremiumEdit from "./PremiumEdit";

type Fighter = { id: string; avatar_url?: string | null; vibe?: number };
export type Battle = { scene: Scene; sender: Fighter; target: Fighter; outgoing?: boolean };

export default function MogBattle({ battle, phrase }: { battle: Battle; phrase: ReactNode }) {
  const { sender, target, scene } = battle;
  const [score, setScore] = useState(sender.vibe);
  const level = vibeState(score ?? 0, useVibeLevels(), true).level;
  useEffect(() => {
    let done = false;
    let stop: (() => void) | undefined;
    if (scene === "mog" && sender.vibe == null) {
      void api.getVibe(sender.id).then(s => { if (!done) setScore(s.vibe); }).catch(() => {});
    }
    const user = readCache<{notify_silent?: boolean}>("user");
    const audible = (battle.outgoing ? getSetting("sfx_send") : !user?.notify_silent);
    if (!document.hidden && audible && !isAudioCaptureActive()) {
      void playSfx(scene === "mog" ? "/sounds/mog-808.mp3" : `/sounds/actions/${scene}.mp3`, { volume: 0.62 }).then(end => {
        if (done) end(); else stop = end;
      }).catch(() => {});
    }
    return () => { done = true; stop?.(); };
  }, [scene, sender.id, sender.vibe, battle.outgoing]);

  if (scene !== "mog") return <PremiumEdit scene={scene} battle={battle} phrase={phrase} />;

  return (
    <div className="mog-scene" aria-hidden style={{ "--aura": level?.color || "#aa74ff" } as CSSProperties}>
      <div className="mog-arena">
        <div className="mog-wave" />
        {[target, sender].map((person, i) => (
          <div key={i} className={i ? "mog-face mog-attacker" : "mog-face mog-rival"}>
            <Identicon id={person.id} avatarUrl={person.avatar_url} className="w-full h-full rounded-full" />
          </div>
        ))}
        <svg className="mog-bolt" viewBox="0 0 400 400" fill="none" stroke="white" strokeWidth="2">
          <path d="M235 6 180 138 208 122 193 200 219 180 160 331 183 258 147 280 191 189 169 199 199 107Z" fill="white"/>
          <path d="M180 138 150 124 145 91 103 52M184 218 228 251 234 242 297 323M211 187 261 165 267 142 338 99"/>
        </svg>
        {Array.from({ length: 24 }, (_, i) => (
          <i key={i} style={{ transform: `rotate(${i * 15}deg)`, "--travel": `${28 + (i * 17) % 31}vmin` } as CSSProperties} />
        ))}
        <div className="mog-title">MOGGED</div>
        <div className="mog-caption">{phrase}</div>
      </div>
    </div>
  );
}
