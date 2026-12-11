import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { Crown, Gift, RotateCcw, Sparkles } from "lucide-react";
import { t } from "@/lib/i18n";

function impactHeavy() {
  try {
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/haptics").then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Heavy })).catch(() => {});
    } else if ("vibrate" in navigator) {
      navigator.vibrate([18, 40, 28]);
    }
  } catch { /* ignore */ }
}

const COLORS = ["#fbbf24", "#f59e0b", "#a855f7", "#ec4899", "#38bdf8", "#fde047"];

export default function PremiumGiftOverlay({
  fromUsername,
  period = "1 месяц",
  preview = false,
  onClose,
}: {
  fromUsername: string;
  period?: string;
  preview?: boolean;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<"box" | "reveal">("box");
  const [runKey, setRunKey] = useState(0);

  const particles = useMemo(() => {
    return Array.from({ length: 38 }, (_, i) => {
      const angle = (i / 38) * Math.PI * 2 + (i % 3) * 0.14;
      const dist = 110 + ((i * 37) % 150);
      const tx = Math.cos(angle) * dist;
      const ty = Math.sin(angle) * dist - 20;
      const rot = ((i * 67) % 360) - 180;
      const size = 6 + (i % 4) * 3;
      const delay = (i % 6) * 28;
      const color = COLORS[i % COLORS.length];
      const isStar = i % 3 === 0;
      return { tx, ty, rot, size, delay, color, isStar };
    });
  }, []);

  useEffect(() => {
    setPhase("box");
    const timer = window.setTimeout(() => {
      setPhase("reveal");
      impactHeavy();
    }, 750);
    return () => window.clearTimeout(timer);
  }, [runKey]);

  return createPortal(
    <div
      key={runKey}
      className="fixed inset-0 z-[160] bg-black/75 backdrop-blur-md flex flex-col items-center justify-center p-6 select-none overflow-hidden"
      onClick={phase === "reveal" ? onClose : undefined}
      role="dialog"
      aria-modal="true"
      aria-label="WYX Premium"
    >
      <style>{`
        @keyframes wyx-gift-pop {
          0% { transform: scale(0.3) translateY(30px); opacity: 0; }
          60% { transform: scale(1.1) translateY(-6px); opacity: 1; }
          100% { transform: scale(1) translateY(0); opacity: 1; }
        }
        @keyframes wyx-gift-wobble {
          0%, 100% { transform: rotate(0deg) scale(1); }
          20% { transform: rotate(-10deg) scale(1.06); }
          40% { transform: rotate(10deg) scale(1.08); }
          60% { transform: rotate(-8deg) scale(1.12); }
          80% { transform: rotate(8deg) scale(1.15); }
        }
        @keyframes wyx-gift-rays {
          from { transform: rotate(0deg) scale(1); }
          to { transform: rotate(360deg) scale(1); }
        }
        @keyframes wyx-gift-float {
          0%, 100% { transform: translateY(0px) scale(1); }
          50% { transform: translateY(-8px) scale(1.03); }
        }
        @keyframes wyx-gift-sheen {
          0% { transform: translateX(-140%) rotate(22deg); }
          100% { transform: translateX(220%) rotate(22deg); }
        }
        @keyframes wyx-gift-particle {
          0% { transform: translate3d(0, 0, 0) scale(0.2) rotate(0deg); opacity: 1; }
          65% { opacity: 1; }
          100% { transform: translate3d(var(--tx), calc(var(--ty) + 60px), 0) scale(1) rotate(var(--rot)); opacity: 0; }
        }
      `}</style>

      {phase === "box" ? (
        <div
          className="relative flex items-center justify-center"
          style={{ animation: "wyx-gift-pop 380ms cubic-bezier(0.22, 1, 0.36, 1) forwards" }}
        >
          <div className="absolute w-44 h-44 rounded-full bg-amber-400/25 blur-2xl animate-pulse" />
          <div
            className="relative w-28 h-28 rounded-[28px] bg-gradient-to-br from-amber-400 via-amber-500 to-purple-600 p-[2px] shadow-[0_0_50px_rgba(251,191,36,0.45)]"
            style={{ animation: "wyx-gift-wobble 650ms ease-in-out 120ms forwards" }}
          >
            <div className="w-full h-full rounded-[26px] bg-gradient-to-br from-zinc-900/90 to-zinc-950/95 flex items-center justify-center">
              <Gift className="w-14 h-14 text-amber-300" strokeWidth={1.75} />
            </div>
          </div>
        </div>
      ) : (
        <div
          className="relative flex flex-col items-center text-center max-w-sm w-full"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Взрыв частиц */}
          <div className="pointer-events-none absolute left-1/2 top-20 -translate-x-1/2 -translate-y-1/2">
            {particles.map((p, idx) => (
              <span
                key={idx}
                className="absolute block"
                style={{
                  width: p.size,
                  height: p.isStar ? p.size : p.size * 0.65,
                  borderRadius: p.isStar ? "9999px" : "2px",
                  background: p.color,
                  boxShadow: `0 0 10px ${p.color}`,
                  ["--tx" as string]: `${p.tx}px`,
                  ["--ty" as string]: `${p.ty}px`,
                  ["--rot" as string]: `${p.rot}deg`,
                  animation: `wyx-gift-particle 1150ms cubic-bezier(0.16, 1, 0.3, 1) ${p.delay}ms forwards`,
                }}
              />
            ))}
          </div>

          {/* Лучи и корона */}
          <div className="relative w-44 h-44 flex items-center justify-center">
            <div
              className="absolute inset-0 rounded-full opacity-55 blur-xl"
              style={{
                background: "conic-gradient(from 0deg, rgba(251,191,36,0.55), transparent 20%, rgba(168,85,247,0.45) 45%, transparent 65%, rgba(251,191,36,0.55) 85%, transparent)",
                animation: "wyx-gift-rays 9s linear infinite",
              }}
            />
            <div
              className="relative w-32 h-32 rounded-[32px] bg-gradient-to-br from-amber-300 via-amber-500 to-purple-600 p-[2.5px] shadow-[0_0_60px_rgba(251,191,36,0.5)] overflow-hidden"
              style={{ animation: "wyx-gift-float 3s ease-in-out infinite" }}
            >
              <div className="relative w-full h-full rounded-[30px] bg-gradient-to-b from-zinc-900 via-zinc-900 to-purple-950/90 flex items-center justify-center overflow-hidden">
                <div
                  className="pointer-events-none absolute inset-y-0 w-12 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                  style={{ animation: "wyx-gift-sheen 2.4s ease-in-out infinite" }}
                />
                <Crown className="w-16 h-16 text-amber-300 drop-shadow-[0_0_16px_rgba(251,191,36,0.75)]" strokeWidth={1.75} />
              </div>
            </div>
          </div>

          <div className="mt-4 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-caption font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            WYX PREMIUM
          </div>

          <h2 className="mt-3 text-2xl font-bold text-white tracking-tight">
            {t("Вам подарили WYX Premium!")}
          </h2>
          <p className="mt-1.5 text-body text-white/75">
            {t("От @{name} · {period}", { name: fromUsername, period })}
          </p>

          <div className="mt-6 w-full flex gap-2.5">
            {preview && (
              <button
                type="button"
                onClick={() => setRunKey((k) => k + 1)}
                className="h-12 px-4 rounded-xl bg-white/10 text-white font-medium inline-flex items-center justify-center gap-2 active:scale-95 transition-transform"
              >
                <RotateCcw className="w-4 h-4" />
                {t("Повторить")}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-12 rounded-xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 text-zinc-950 font-bold text-body shadow-[0_8px_24px_rgba(245,158,11,0.4)] active:scale-[0.98] transition-transform"
            >
              {t("Отлично!")}
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
