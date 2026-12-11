import { useEffect, useRef, useState } from "react";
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
      navigator.vibrate(style === "heavy" ? [20, 35, 30] : 15);
    }
  } catch { /* ignore */ }
}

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
  const hostRef = useRef<HTMLDivElement>(null);
  const [runKey, setRunKey] = useState(0);

  useEffect(() => {
    impact("medium");
    const hTimer = window.setTimeout(() => impact("heavy"), 320);
    let alive = true;
    let anim: { destroy: () => void } | null = null;

    void Promise.all([
      import("lottie-web"),
      fetch("/lottie/premium-gift.json").then((r) => r.json()),
    ]).then(([lottieMod, animationData]) => {
      if (!alive || !hostRef.current) return;
      const lottie = lottieMod.default ?? lottieMod;
      anim = lottie.loadAnimation({
        container: hostRef.current,
        renderer: "svg",
        loop: true,
        autoplay: true,
        animationData,
      });
    }).catch(() => {});

    return () => {
      alive = false;
      window.clearTimeout(hTimer);
      anim?.destroy();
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
      <div
        className="relative flex flex-col items-center text-center max-w-sm w-full"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative w-64 h-64 flex items-center justify-center">
          <div className="absolute inset-6 rounded-full bg-amber-400/20 blur-3xl pointer-events-none" />
          <div ref={hostRef} className="w-64 h-64" />
        </div>

        <div className="mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-caption font-semibold">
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
