import { useId, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { cn } from "@/lib/utils";
import "./PzdCoin.css";

function CoinFaceSvg({
  size,
  label,
  uid,
  glow = false,
  fullBleed = false,
  className,
}: {
  size: number;
  label: string;
  uid: string;
  glow?: boolean;
  fullBleed?: boolean;
  className?: string;
}) {
  const outerR = fullBleed ? 32 : 30;
  const bevelR = fullBleed ? 27.2 : 25.5;
  const dashR = fullBleed ? 23.8 : 22.5;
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
        <linearGradient id={`pzd-rim-${uid}`} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="28%" stopColor="#fbbf24" />
          <stop offset="68%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#78350f" />
        </linearGradient>
        <linearGradient id={`pzd-dish-${uid}`} x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#92400e" stopOpacity="0.65" />
          <stop offset="45%" stopColor="#d97706" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#fef9c3" stopOpacity="0.7" />
        </linearGradient>
        <radialGradient id={`pzd-face-${uid}`} cx="0.34" cy="0.28" r="0.76">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="36%" stopColor="#fbbf24" />
          <stop offset="82%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#92400e" />
        </radialGradient>
        <linearGradient id={`pzd-sheen-${uid}`} x1="10" y1="8" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.68" />
          <stop offset="42%" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`pzd-text-${uid}`} x1="32" y1="22" x2="32" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor="#fef3c7" />
          <stop offset="100%" stopColor="#fde047" />
        </linearGradient>
      </defs>
      {/* Внешний фасковый бортик монеты */}
      <circle cx="32" cy="32" r={outerR} fill={`url(#pzd-rim-${uid})`} />
      {/* Углублённое чеканное поле */}
      <circle cx="32" cy="32" r={bevelR} fill={`url(#pzd-face-${uid})`} stroke={`url(#pzd-dish-${uid})`} strokeWidth="1.8" />
      <circle cx="32" cy="32" r={dashR} stroke="#92400e" strokeOpacity="0.34" strokeWidth="1.1" strokeDasharray="2.8 2.4" />
      {/* Световое пятно */}
      <circle cx="32" cy="32" r={bevelR - 0.8} fill={`url(#pzd-sheen-${uid})`} />
      {/* Звёздочка-блик сверху справа */}
      <path d="M46.5 14.5l1.3 3.2 3.2 1.3-3.2 1.3-1.3 3.2-1.3-3.2-3.2-1.3 3.2-1.3z" fill="#fffbeb" fillOpacity="0.95" />
      {/* Тиснёная монограмма: нижняя тень + верхний блик + тело */}
      <text
        x="32"
        y="37.8"
        textAnchor="middle"
        fill="#78350f"
        fillOpacity="0.52"
        fontSize={label.length > 3 ? "14" : "16.5"}
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.7"
        transform="translate(0.5, 1.5)"
      >
        {label}
      </text>
      <text
        x="32"
        y="37.8"
        textAnchor="middle"
        fill="#ffffff"
        fillOpacity="0.55"
        fontSize={label.length > 3 ? "14" : "16.5"}
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.7"
        transform="translate(-0.4, -0.6)"
      >
        {label}
      </text>
      <text
        x="32"
        y="37.8"
        textAnchor="middle"
        fill={`url(#pzd-text-${uid})`}
        fontSize={label.length > 3 ? "14" : "16.5"}
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.7"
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

const RIM_SEGMENTS = 48;

function lerpHex(a: [number, number, number], b: [number, number, number], t: number): string {
  const c = Math.max(0, Math.min(1, t));
  const r = Math.round(a[0] + (b[0] - a[0]) * c);
  const g = Math.round(a[1] + (b[1] - a[1]) * c);
  const bl = Math.round(a[2] + (b[2] - a[2]) * c);
  return `rgb(${r},${g},${bl})`;
}

function rimFacetGradient(deg: number, idx: number): string {
  const rad = (deg * Math.PI) / 180;
  // Плавное верхнее освещение гурта: deg=270 — верх (1), deg=90 — низ (0)
  const light = (-Math.sin(rad) + 1) * 0.5;
  // Насечка рифлёного гурта (чередование светлой грани и тёмной канавки)
  const k = Math.max(0, Math.min(1, light * 0.88 + (idx % 2 === 0 ? 0.14 : -0.1)));
  const edge = lerpHex([92, 42, 10], [217, 134, 18], k);
  const mid = lerpHex([168, 86, 12], [253, 212, 72], k);
  const hi = lerpHex([217, 119, 6], [255, 251, 232], Math.min(1, k * 1.08));
  return `linear-gradient(90deg, ${edge} 0%, ${mid} 28%, ${hi} 50%, ${mid} 74%, ${edge} 100%)`;
}

/** Объёмная 3D-монетка PZD с настоящим рифлёным золотым гуртом, реверсом WYX и ускорением по тапу. */
export function PzdCoin3D({
  size = 92,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [boostKey, setBoostKey] = useState(0);
  const [boosting, setBoosting] = useState(false);
  const timerRef = useRef(0);

  const geometry = useMemo(() => {
    const radius = size / 2;
    const thickness = Math.max(12, Math.round(size * 0.165));
    const halfT = thickness / 2;
    const segH = Math.ceil((2 * radius * Math.sin(Math.PI / RIM_SEGMENTS) + 0.9) * 10) / 10;
    const wallR = +(radius - 0.65).toFixed(2);
    const facets = Array.from({ length: RIM_SEGMENTS }, (_, i) => {
      const deg = (i * 360) / RIM_SEGMENTS;
      return {
        i,
        transform: `rotateZ(${deg}deg) translateX(${wallR}px) rotateY(90deg)`,
        background: rimFacetGradient(deg, i),
      };
    });
    return { thickness, halfT, segH, facets };
  }, [size]);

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
      {/* Свечение позади (вне preserve-3d, чтобы браузер не сплющивал 3D) */}
      <span
        aria-hidden
        className="pzd-coin-3d-aura"
        style={{ width: Math.round(size * 1.35), height: Math.round(size * 1.35) }}
      />

      <div className="pzd-coin-3d-float" style={{ width: size, height: size }}>
        <div
          key={boosting ? `boost-${boostKey}` : "idle"}
          className={cn("pzd-coin-3d-rotor", boosting && "pzd-coin-3d-rotor--boost")}
        >
          {/* Настоящий цилиндрический рифлёный гурт (40 граней по окружности) */}
          {geometry.facets.map((f) => (
            <span
              key={f.i}
              aria-hidden
              className="pzd-coin-3d-facet"
              style={{
                width: geometry.thickness,
                height: geometry.segH,
                marginLeft: -geometry.halfT,
                marginTop: -(geometry.segH / 2),
                transform: f.transform,
                background: f.background,
              }}
            />
          ))}

          {/* Заглушки под аверсом и реверсом, чтобы не было субпиксельных щелей на стыке с гуртом */}
          <span
            aria-hidden
            className="pzd-coin-3d-cap"
            style={{ transform: `translateZ(${(geometry.halfT - 0.7).toFixed(2)}px)` }}
          />
          <span
            aria-hidden
            className="pzd-coin-3d-cap"
            style={{ transform: `rotateY(180deg) translateZ(${(geometry.halfT - 0.7).toFixed(2)}px)` }}
          />

          {/* Аверс: PZD */}
          <div className="pzd-coin-3d-face" style={{ transform: `translateZ(${geometry.halfT}px)` }}>
            <CoinFaceSvg size={size} label="PZD" uid={`${uid}-f`} fullBleed />
            <span aria-hidden className="pzd-coin-3d-glint" />
          </div>

          {/* Реверс: WYX */}
          <div className="pzd-coin-3d-face" style={{ transform: `rotateY(180deg) translateZ(${geometry.halfT}px)` }}>
            <CoinFaceSvg size={size} label="WYX" uid={`${uid}-b`} fullBleed />
            <span aria-hidden className="pzd-coin-3d-glint" />
          </div>
        </div>
      </div>

      <span aria-hidden className="pzd-coin-3d-shadow" style={{ width: Math.round(size * 0.74) }} />
    </div>
  );
}
