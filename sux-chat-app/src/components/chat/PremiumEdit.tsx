import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import Identicon from "@/components/Identicon";
import { dropTime, edits, type Edit } from "@/lib/actionScenes";
import type { Battle } from "./MogBattle";
import bust from "@/assets/actions/bust.svg";
import { drawEdit } from "./editCanvas";
import "./PremiumEdit.css";

export default function PremiumEdit({ scene, battle, phrase }: {
  scene: Edit; battle: Battle; phrase: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [title, color] = edits[scene];
  const delay = dropTime(scene);
  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    const start = performance.now();
    let frame = 0;
    const render = (now: number) => {
      const time = (now - start) / 1000;
      ctx.clearRect(0, 0, 800, 800);
      ctx.save();
      ctx.translate(400, 320);
      drawEdit(ctx, scene, color, time, time - delay / 1000);
      ctx.restore();
      if (time < 4) frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frame);
  }, [scene, color, delay]);

  return (
    <div aria-hidden className="edit-scene" data-edit={scene}
      style={{ "--light": color, "--drop": delay + "ms", "--title-size": Math.min(17, 128 / title.length) + "cqw" } as CSSProperties}>
      <div className="edit-stage">
        {scene === "gigachad" && <img className="edit-bust" src={bust} alt="" />}
        {scene === "check" && <div className="edit-portrait edit-left">
          <Identicon id={battle.sender.id} avatarUrl={battle.sender.avatar_url} className="w-full h-full" />
        </div>}
        <div className="edit-portrait edit-main">
          <Identicon id={battle.target.id} avatarUrl={battle.target.avatar_url} className="w-full h-full" />
        </div>
        <canvas width="800" height="800" ref={canvas} />
        {scene === "check" && <div className="edit-score">99%　/　101%</div>}
        {scene === "nuke" && <div className="edit-count">{[3, 2, 1].map((n,i) =>
          <span key={n} style={{ animationDelay: i * .4 + "s" }}>{n}</span>)}</div>}
        <div className="edit-title">{title}</div>
        <div className="edit-caption">{phrase}</div>
      </div>
    </div>
  );
}
