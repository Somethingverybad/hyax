import { useId, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { cn } from "@/lib/utils";
import "./PzdCoin.css";

function CoinFaceSvg({
  size,
  label,
  uid,
  glow = false,
  className,
}: {
  size: number;
  label: string;
  uid: string;
  glow?: boolean;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={cn("shrink-0 select-none block", glow && "drop-shadow-[0_0_16px_rgba(251,191,36,0.55)]", className)}
      aria-hidden
    >
      <defs>
        <linearGradient id={`pzd-rim-${uid}`} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="35%" stopColor="#f59e0b" />
          <stop offset="75%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#92400e" />
        </linearGradient>
        <radialGradient id={`pzd-face-${uid}`} cx="0.35" cy="0.3" r="0.75">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="40%" stopColor="#fbbf24" />
          <stop offset="85%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#b45309" />
        </radialGradient>
        <linearGradient id={`pzd-sheen-${uid}`} x1="12" y1="10" x2="48" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.65" />
          <stop offset="45%" stopColor="#ffffff" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Внешний гурт монеты */}
      <circle cx="32" cy="32" r="30" fill={`url(#pzd-rim-${uid})`} />
      {/* Внутренний бортик */}
      <circle cx="32" cy="32" r="25.5" fill={`url(#pzd-face-${uid})`} stroke="#fef08a" strokeOpacity="0.55" strokeWidth="1.2" />
      <circle cx="32" cy="32" r="22.5" stroke="#92400e" strokeOpacity="0.32" strokeWidth="1" strokeDasharray="3 2.5" />
      {/* Блик */}
      <circle cx="32" cy="32" r="25" fill={`url(#pzd-sheen-${uid})`} />
      {/* Звёздочка-блик сверху справа */}
      <path d="M46 15l1.3 3.2L50.5 19.5l-3.2 1.3L46 24l-1.3-3.2-3.2-1.3 3.2-1.3z" fill="#fffbeb" fillOpacity="0.92" />
      {/* Монограмма */}
      <text
        x="32"
        y="37.5"
        textAnchor="middle"
        fill="#78350f"
        fillOpacity="0.35"
        fontSize={label.length > 3 ? "14" : "16"}
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.6"
        transform="translate(0, 1.2)"
      >
        {label}
      </text>
      <text
        x="32"
        y="37.5"
        textAnchor="middle"
        fill="#fffbeb"
        fontSize={label.length > 3 ? "14" : "16"}
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.6"
      >
        {label}
      </text>
    </svg>
  );
}

/** Золотая монетка PZD — внутриприложенческая валюта WYX. */
export default function PzdCoin({
  size = 24,
  glow = false,
  className,
}: {
  size?: number;
  glow?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  return <CoinFaceSvg size={size} label="PZD" uid={uid} glow={glow} className={className} />;
}

const RIM_SLICES = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5];

/** Объёмная 3D-монетка PZD с золотым гуртом, реверсом WYX и ускорением по тапу. */
export function PzdCoin3D({
  size = 88,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [boostKey, setBoostKey] = useState(0);
  const [boosting, setBoosting] = useState(false);
  const timerRef = useRef(0);

  const spinBoost = () => {
    try {
      if (Capacitor.isNativePlatform()) {
        void import("@capacitor/haptics").then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light })).catch(() => {});
      } else if ("vibrate" in navigator) {
        navigator.vibrate(12);
      }
    } catch { /* ignore */ }
    setBoosting(true);
    setBoostKey((k) => k + 1);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setBoosting(false), 1180);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={spinBoost}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") spinBoost(); }}
      className={cn("pzd-coin-3d-wrap", className)}
      aria-label="PZD"
    >
      <div className="pzd-coin-3d-float" style={{ width: size, height: size }}>
        <div
          key={boosting ? `boost-${boostKey}` : "idle"}
          className={cn("pzd-coin-3d-rotor", boosting && "pzd-coin-3d-rotor--boost")}
        >
          {/* Слои объёмного золотого гурта */}
          {RIM_SLICES.map((z, idx) => (
            <span
              key={z}
              aria-hidden
              className="pzd-coin-3d-slice"
              style={{
                transform: `translateZ(${z}px)`,
                background: idx % 2 === 0
                  ? "linear-gradient(180deg, #fde047 0%, #d97706 50%, #92400e 100%)"
                  : "linear-gradient(180deg, #f59e0b 0%, #b45309 50%, #78350f 100%)",
              }}
            />
          ))}
          {/* Аверс: PZD */}
          <div className="pzd-coin-3d-face" style={{ transform: "translateZ(5.6px)" }}>
            <CoinFaceSvg size={size} label="PZD" uid={`${uid}-f`} />
          </div>
          {/* Реверс: WYX */}
          <div className="pzd-coin-3d-face" style={{ transform: "rotateY(180deg) translateZ(5.6px)" }}>
            <CoinFaceSvg size={size} label="WYX" uid={`${uid}-b`} />
          </div>
        </div>
      </div>
      <span aria-hidden className="pzd-coin-3d-shadow" style={{ width: Math.round(size * 0.72) }} />
    </div>
  );
}
