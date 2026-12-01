import { useEffect, useRef, useState, type CSSProperties } from "react";
import { mediaUrl, type CollectibleCardInfo, type CollectibleSeriesInfo } from "@/api/client";
import { t } from "@/lib/i18n";
import "./CollectibleCard.css";

const RARITY: Record<CollectibleSeriesInfo["rarity"], string> = {
  common: "Обычная", rare: "Редкая", epic: "Эпическая", legendary: "Легендарная",
};
const clamp = (n: number) => Math.max(-1, Math.min(1, n));

export default function CollectibleCard({ card }: { card: CollectibleCardInfo }) {
  const ref = useRef<HTMLDivElement>(null);
  const [motion, setMotion] = useState(false);
  const [motionError, setMotionError] = useState("");
  const origin = useRef<{ beta: number; gamma: number } | null>(null);

  const tilt = (x: number, y: number) => {
    const node = ref.current;
    if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    node.style.setProperty("--rx", `${(-y * 14).toFixed(2)}deg`);
    node.style.setProperty("--ry", `${(x * 14).toFixed(2)}deg`);
    node.style.setProperty("--mx", `${((x + 1) * 50).toFixed(1)}%`);
    node.style.setProperty("--my", `${((y + 1) * 50).toFixed(1)}%`);
    node.style.setProperty("--shine", `${(.48 + (Math.abs(x) + Math.abs(y)) * .16).toFixed(2)}`);
  };

  useEffect(() => {
    if (!motion) return;
    const onOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta == null || event.gamma == null) return;
      if (!origin.current) origin.current = { beta: event.beta, gamma: event.gamma };
      tilt(clamp((event.gamma - origin.current.gamma) / 25), clamp((event.beta - origin.current.beta) / 25));
    };
    const reset = () => { origin.current = null; };
    window.addEventListener("deviceorientation", onOrientation);
    window.addEventListener("orientationchange", reset);
    return () => {
      window.removeEventListener("deviceorientation", onOrientation);
      window.removeEventListener("orientationchange", reset);
    };
  }, [motion]);

  useEffect(() => { origin.current = null; tilt(0, 0); }, [card.id]);

  const enableMotion = async () => {
    type PermissionOrientation = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> };
    const Orientation = window.DeviceOrientationEvent as PermissionOrientation | undefined;
    try {
      const state = Orientation?.requestPermission ? await Orientation.requestPermission() : "granted";
      if (state !== "granted") throw new Error(t("Доступ к гироскопу не разрешён"));
      origin.current = null;
      setMotion(true);
      setMotionError("");
    } catch (error) {
      setMotionError((error as Error).message || t("Гироскоп недоступен"));
    }
  };

  const series = card.series;
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="w-full max-w-[290px]" style={{ perspective: 900 }}>
        <div ref={ref} className={`cc-card cc-card--${series.effect}`}
          style={{ "--accent": series.accent } as CSSProperties}
          role="img" aria-label={`${series.title}, ${t(RARITY[series.rarity])}, №${card.serial} / ${series.edition_size}`}
          onPointerMove={(event) => {
            if (motion) return;
            const rect = event.currentTarget.getBoundingClientRect();
            tilt(clamp(((event.clientX - rect.left) / rect.width - .5) * 2),
              clamp(((event.clientY - rect.top) / rect.height - .5) * 2));
          }}
          onPointerLeave={() => { if (!motion) tilt(0, 0); }}>
          <div className="cc-card__base" />
          <img className="cc-card__art" src={mediaUrl(series.artwork_url)} alt="" />
          <div className="cc-card__foil" /><div className="cc-card__shade" /><div className="cc-card__glint" />
          <div className="cc-card__content">
            <div className="cc-card__top"><span>WYX · {t(RARITY[series.rarity])}</span><span>#{card.serial} / {series.edition_size}</span></div>
            <div className="cc-card__title">{series.title}</div>
            <div className="cc-card__subtitle">{series.subtitle || "WYX Collectibles"}</div>
          </div>
        </div>
      </div>
      {typeof window !== "undefined" && "DeviceOrientationEvent" in window && !motion && (
        <button type="button" className="text-small text-primary" onClick={enableMotion}>{t("Включить наклон телефона")}</button>
      )}
      {motionError && <p className="text-caption text-subtle">{motionError}</p>}
    </div>
  );
}
