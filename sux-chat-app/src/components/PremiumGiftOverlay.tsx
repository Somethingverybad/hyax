import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { RotateCcw, Sparkles } from "lucide-react";
import { t } from "@/lib/i18n";

function impact(style: "medium" | "heavy") {
  try {
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/haptics").then(({ Haptics, ImpactStyle }) =>
        Haptics.impact({ style: style === "heavy" ? ImpactStyle.Heavy : ImpactStyle.Medium }),
      ).catch(() => {});
    } else if ("vibrate" in navigator) {
      navigator.vibrate(style === "heavy" ? [22, 35, 30] : 14);
    }
  } catch { /* ignore */ }
}

const RIM_LAYERS = [-1, -2, -3, -4, -5, -6];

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
  const [gold, setGold] = useState(false);
  const [burst, setBurst] = useState(false);
  const [runKey, setRunKey] = useState(0);

  const sparkles = useMemo(() => {
    return Array.from({ length: 28 }, (_, i) => {
      const ang = (i / 28) * Math.PI * 2 + (i % 3) * 0.11;
      const dist = 105 + ((i * 31) % 120);
      return {
        tx: Math.cos(ang) * dist,
        ty: Math.sin(ang) * dist - 10,
        size: 5 + (i % 4) * 2.5,
        delay: (i % 5) * 25,
        color: i % 3 === 0 ? "#fde047" : i % 3 === 1 ? "#fbbf24" : "#f59e0b",
      };
    });
  }, []);

  useEffect(() => {
    setGold(false);
    setBurst(false);
    impact("medium");
    const t1 = window.setTimeout(() => setGold(true), 240);
    const t2 = window.setTimeout(() => {
      setBurst(true);
      impact("heavy");
    }, 720);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [runKey]);

  return createPortal(
    <div
      key={runKey}
      className="fixed inset-0 z-[160] bg-black/80 backdrop-blur-md flex flex-col items-center justify-center p-6 select-none overflow-hidden"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="WYX Premium"
    >
      <style>{`
        @keyframes wyx-logo-intro {
          0% { transform: scale(0.35) rotateX(18deg) rotateY(0deg); opacity: 0; }
          45% { opacity: 1; }
          100% { transform: scale(1) rotateX(8deg) rotateY(720deg); opacity: 1; }
        }
        @keyframes wyx-logo-orbit {
          0% { transform: rotateX(8deg) rotateY(0deg); }
          50% { transform: rotateX(-8deg) rotateY(180deg); }
          100% { transform: rotateX(8deg) rotateY(360deg); }
        }
        @keyframes wyx-logo-sheen {
          0% { transform: translateX(-160%) rotate(22deg); }
          100% { transform: translateX(240%) rotate(22deg); }
        }
        @keyframes wyx-gold-spark {
          0% { transform: translate3d(0, 0, 0) scale(0.2); opacity: 1; }
          70% { opacity: 1; }
          100% { transform: translate3d(var(--tx), var(--ty), 0) scale(1); opacity: 0; }
        }
      `}</style>

      <div
        className="relative flex flex-col items-center text-center max-w-sm w-full"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 3D логотип WYX */}
        <div className="relative w-52 h-52 flex items-center justify-center" style={{ perspective: "900px" }}>
          <div
            className="absolute inset-4 rounded-full blur-3xl transition-all duration-700 pointer-events-none"
            style={{
              background: gold
                ? "radial-gradient(circle, rgba(251,191,36,0.55) 0%, rgba(245,158,11,0.18) 55%, transparent 75%)"
                : "radial-gradient(circle, rgba(168,85,247,0.35) 0%, transparent 70%)",
            }}
          />

          {burst && (
            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              {sparkles.map((s, idx) => (
                <span
                  key={idx}
                  className="absolute block rounded-full"
                  style={{
                    width: s.size,
                    height: s.size,
                    background: s.color,
                    boxShadow: `0 0 12px ${s.color}`,
                    ["--tx" as string]: `${s.tx}px`,
                    ["--ty" as string]: `${s.ty}px`,
                    animation: `wyx-gold-spark 1000ms cubic-bezier(0.16, 1, 0.3, 1) ${s.delay}ms forwards`,
                  }}
                />
              ))}
            </div>
          )}

          <div
            className="relative w-32 h-32"
            style={{
              transformStyle: "preserve-3d",
              animation: burst
                ? "wyx-logo-orbit 5.5s linear infinite"
                : "wyx-logo-intro 950ms cubic-bezier(0.22, 1, 0.36, 1) forwards",
            }}
          >
            {/* 3D толщина медальона */}
            {RIM_LAYERS.map((z) => (
              <div
                key={z}
                className="absolute inset-0 rounded-[30px] transition-colors duration-700"
                style={{
                  transform: `translateZ(${z}px)`,
                  background: gold
                    ? "linear-gradient(135deg, #b45309, #f59e0b, #78350f)"
                    : "linear-gradient(135deg, #27272a, #3f3f46)",
                }}
              />
            ))}

            {/* Лицевая сторона */}
            <div
              className="absolute inset-0 rounded-[30px] overflow-hidden border-2 transition-all duration-700"
              style={{
                transform: "translateZ(1px)",
                backfaceVisibility: "hidden",
                borderColor: gold ? "rgba(253, 224, 71, 0.85)" : "rgba(255, 255, 255, 0.16)",
                boxShadow: gold ? "0 0 42px rgba(251, 191, 36, 0.55)" : "0 12px 30px rgba(0, 0, 0, 0.5)",
              }}
            >
              <img
                src="/icon-512.png"
                alt="WYX"
                className="w-full h-full object-cover transition-all duration-700"
                style={{
                  filter: gold
                    ? "sepia(1) saturate(4.2) hue-rotate(6deg) brightness(1.18) contrast(1.12)"
                    : "none",
                }}
              />
              {gold && (
                <div
                  className="pointer-events-none absolute -inset-y-6 w-14 bg-gradient-to-r from-transparent via-white/45 to-transparent"
                  style={{ animation: "wyx-logo-sheen 2.4s ease-in-out infinite" }}
                />
              )}
            </div>

            {/* Обратная сторона */}
            <div
              className="absolute inset-0 rounded-[30px] overflow-hidden border-2"
              style={{
                transform: "rotateY(180deg) translateZ(7px)",
                backfaceVisibility: "hidden",
                borderColor: gold ? "rgba(253, 224, 71, 0.85)" : "rgba(255, 255, 255, 0.16)",
              }}
            >
              <img
                src="/icon-512.png"
                alt="WYX"
                className="w-full h-full object-cover"
                style={{
                  filter: gold
                    ? "sepia(1) saturate(4.2) hue-rotate(6deg) brightness(1.18) contrast(1.12)"
                    : "none",
                }}
              />
            </div>
          </div>
        </div>

        <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-caption font-semibold">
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
    </div>,
    document.body,
  );
}
