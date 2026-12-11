import { useId } from "react";
import { cn } from "@/lib/utils";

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
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={cn("shrink-0 select-none", glow && "drop-shadow-[0_0_16px_rgba(251,191,36,0.55)]", className)}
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
      {/* Монограмма PZD */}
      <text
        x="32"
        y="37.5"
        textAnchor="middle"
        fill="#78350f"
        fillOpacity="0.35"
        fontSize="16"
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.6"
        transform="translate(0, 1.2)"
      >
        PZD
      </text>
      <text
        x="32"
        y="37.5"
        textAnchor="middle"
        fill="#fffbeb"
        fontSize="16"
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.6"
      >
        PZD
      </text>
    </svg>
  );
}
