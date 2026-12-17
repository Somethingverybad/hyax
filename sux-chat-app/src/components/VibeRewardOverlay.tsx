import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { RotateCcw } from "lucide-react";
import type { VibeLevelsConfig } from "@/api/client";
import Identicon from "@/components/Identicon";
import { canSeePurchases } from "@/lib/device";
import { getLang, t } from "@/lib/i18n";
import { usePerfEffects } from "@/lib/perf";
import { useVibeLevels, vibeState } from "@/lib/vibeLevels";

export interface VibeRewardFriend {
  id?: string;
  username: string;
  avatar_url?: string | null;
}

export interface VibeRewardPayload {
  id?: string;
  points: number;
  pzdDelta?: number;
  vibeBefore: number;
  vibeAfter: number;
  subtitle?: string;
  reason?: string;
  friends?: VibeRewardFriend[];
}

const DEFAULT_PROD_LEVELS: VibeLevelsConfig = {
  bar_length: 500,
  levels: [
    { min_vibe: 50, name: "Бронза", color: "#cd7f32", glow: false },
    { min_vibe: 100, name: "Серебро", color: "#c0c7cf", glow: false },
    { min_vibe: 150, name: "Золото", color: "#f2c14e", glow: false },
    { min_vibe: 175, name: "Аметистовый", color: "#8b5cf6", glow: true },
    { min_vibe: 200, name: "Рубиновый", color: "#ef4444", glow: true },
    { min_vibe: 260, name: "Сапфировый", color: "#3b82f6", glow: true },
    { min_vibe: 330, name: "Изумрудный", color: "#10b981", glow: true },
    { min_vibe: 420, name: "Александритовый", color: "#d946ef", glow: true },
    { min_vibe: 500, name: "Бриллиантовый", color: "#94a3b8", glow: true },
  ],
};

function impact(style: "medium" | "heavy") {
  try {
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/haptics")
        .then(({ Haptics, ImpactStyle }) =>
          Haptics.impact({ style: style === "heavy" ? ImpactStyle.Heavy : ImpactStyle.Medium }),
        )
        .catch(() => {});
    } else if ("vibrate" in navigator) {
      navigator.vibrate(style === "heavy" ? [22, 35, 30] : 14);
    }
  } catch {
    // Ignore haptics errors
  }
}

export default function VibeRewardOverlay({
  reward,
  preview = false,
  onClose,
}: {
  reward: VibeRewardPayload;
  preview?: boolean;
  onClose: () => void;
}) {
  const perf = usePerfEffects();
  const loadedCfg = useVibeLevels();
  const cfg = loadedCfg.levels.length > 0 ? loadedCfg : DEFAULT_PROD_LEVELS;
  const lang = getLang();
  const numLocale = lang === "ru" ? "ru-RU" : lang === "ko" ? "ko-KR" : "en-US";
  const fmt = (n: number) => Math.round(n).toLocaleString(numLocale);

  const [runKey, setRunKey] = useState(0);
  const [burst, setBurst] = useState(false);
  const [floated, setFloated] = useState(false);
  const [shownPoints, setShownPoints] = useState(perf.motion ? 0 : reward.points);
  const [shownVibe, setShownVibe] = useState(perf.motion ? reward.vibeBefore : reward.vibeAfter);
  const [leveledUp, setLeveledUp] = useState(false);
  const [levelPopKey, setLevelPopKey] = useState(0);

  const startLevelName = useMemo(() => {
    const st = vibeState(reward.vibeBefore, cfg);
    return st.level?.name || "";
  }, [reward.vibeBefore, cfg]);
  const lastLevelRef = useRef(startLevelName);

  const sparks = useMemo(() => {
    const colors = ["#b6f36b", "#fef08a", "#34d399", "#a3e635"];
    return Array.from({ length: 24 }, (_, i) => {
      const ang = (i / 24) * Math.PI * 2 + (i % 3) * 0.13;
      const dist = 62 + ((i * 29) % 76);
      return {
        tx: Math.round(Math.cos(ang) * dist),
        ty: Math.round(Math.sin(ang) * dist - 6),
        size: 4 + (i % 3) * 2,
        delay: (i % 5) * 24,
        color: colors[i % colors.length],
      };
    });
  }, []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    lastLevelRef.current = startLevelName;
    if (!perf.motion) {
      setShownPoints(reward.points);
      setShownVibe(reward.vibeAfter);
      const endSt = vibeState(reward.vibeAfter, cfg);
      setLeveledUp((endSt.level?.name || "") !== startLevelName && !!endSt.level);
      setBurst(false);
      setFloated(false);
      return;
    }

    setShownPoints(0);
    setShownVibe(reward.vibeBefore);
    setLeveledUp(false);
    setBurst(false);
    setFloated(false);
    impact("medium");

    let raf = 0;
    const tFloat = window.setTimeout(() => setFloated(true), 900);
    const tStart = window.setTimeout(() => {
      setBurst(true);
      impact("heavy");
      const dur = 1250;
      const t0 = performance.now();
      const tick = (now: number) => {
        const k = Math.min(1, (now - t0) / dur);
        const ease = 1 - Math.pow(1 - k, 3);
        const pts = Math.round(reward.points * ease);
        const vb = Math.round(reward.vibeBefore + (reward.vibeAfter - reward.vibeBefore) * ease);
        setShownPoints(pts);
        setShownVibe(vb);

        const curName = vibeState(vb, cfg).level?.name || "";
        if (curName && curName !== lastLevelRef.current) {
          lastLevelRef.current = curName;
          setLeveledUp(true);
          setLevelPopKey((x) => x + 1);
        }

        if (k < 1) {
          raf = requestAnimationFrame(tick);
        }
      };
      raf = requestAnimationFrame(tick);
    }, 340);

    return () => {
      window.clearTimeout(tFloat);
      window.clearTimeout(tStart);
      cancelAnimationFrame(raf);
    };
  }, [runKey, reward.points, reward.vibeBefore, reward.vibeAfter, perf.motion, cfg, startLevelName]);

  const curState = vibeState(shownVibe, cfg);
  const levelColor = curState.level?.color || "#b6f36b";
  const levelName = curState.level ? t(curState.level.name) : t("Без уровня");
  const barPct = Math.max(6, Math.round(curState.fill * 100));
  const showPzd = canSeePurchases() && (reward.pzdDelta ?? Math.floor(reward.points / 100)) > 0;
  const pzdAmount = reward.pzdDelta ?? Math.floor(reward.points / 100);
  const friends = reward.friends || [];

  const subtitleText = reward.subtitle
    ? t(reward.subtitle)
    : friends.length > 1
      ? t("НАГРАДА ЗА ПРИГЛАШЁННЫХ ДРУЗЕЙ")
      : t("БОНУС ЗА ДРУГА");

  const reasonText = reward.reason
    ? t(reward.reason)
    : friends.length > 1
      ? t("Приглашённые друзья активно общаются в WYX")
      : t("Друг начал активно общаться в 3 чатах WYX");

  return createPortal(
    <div
      key={runKey}
      className={`fixed inset-0 z-[162] bg-black/80 ${perf.blur ? "backdrop-blur-md" : ""} flex items-center justify-center p-4 sm:p-6 select-none overflow-hidden`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t("Бонус вайба")}
    >
      <style>{`
        @keyframes wyx-vibe-orb-intro {
          0% { transform: scale(0.28) rotateX(22deg) rotateY(-180deg); opacity: 0; }
          50% { opacity: 1; }
          100% { transform: scale(1) rotateX(10deg) rotateY(360deg); opacity: 1; }
        }
        @keyframes wyx-vibe-orb-float {
          0%, 100% { transform: translateY(0px) rotateX(10deg) rotateY(0deg); }
          50% { transform: translateY(-5px) rotateX(-8deg) rotateY(180deg); }
        }
        @keyframes wyx-vibe-sheen {
          0% { transform: translateX(-170%) rotate(24deg); }
          100% { transform: translateX(250%) rotate(24deg); }
        }
        @keyframes wyx-vibe-spark {
          0% { transform: translate3d(0, 0, 0) scale(0.25); opacity: 1; }
          72% { opacity: 1; }
          100% { transform: translate3d(var(--tx), var(--ty), 0) scale(1); opacity: 0; }
        }
        @keyframes wyx-vibe-wave {
          0% { transform: translate(-50%, -50%) scale(0.45); opacity: 0.85; }
          100% { transform: translate(-50%, -50%) scale(2.2); opacity: 0; }
        }
        @keyframes wyx-vibe-badge-pop {
          0% { transform: scale(0.72); opacity: 0.4; }
          55% { transform: scale(1.12); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
      `}</style>

      <div
        className="relative w-full max-w-md rounded-3xl overflow-hidden border border-white/12 shadow-2xl"
        style={{
          background:
            "radial-gradient(120% 95% at 50% 0%, #193126 0%, #0b1310 62%, #070c0a 100%)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {perf.blur && (
          <div
            className="pointer-events-none absolute left-1/2 top-14 -translate-x-1/2 w-64 h-44 rounded-full blur-3xl opacity-60 transition-colors duration-500"
            style={{
              background: `radial-gradient(circle, ${levelColor}66 0%, rgba(182,243,107,0.22) 55%, transparent 80%)`,
            }}
          />
        )}

        <div className="relative z-10 px-5 pt-6 pb-5 flex flex-col items-center text-center">
          {/* 3D Кристалл / Медальон Вайба */}
          <div
            className="relative w-32 h-28 flex items-center justify-center"
            style={{ perspective: "820px" }}
          >
            {perf.motion && burst && (
              <>
                <div
                  className="pointer-events-none absolute left-1/2 top-1/2 w-20 h-20 rounded-full border-2 border-[#b6f36b]/70"
                  style={{
                    animation: "wyx-vibe-wave 950ms cubic-bezier(0.16, 1, 0.3, 1) forwards",
                  }}
                />
                <div className="pointer-events-none absolute left-1/2 top-1/2">
                  {sparks.map((s, idx) => (
                    <span
                      key={idx}
                      className="absolute block rounded-full"
                      style={{
                        width: s.size,
                        height: s.size,
                        background: s.color,
                        boxShadow: `0 0 10px ${s.color}`,
                        ["--tx" as string]: `${s.tx}px`,
                        ["--ty" as string]: `${s.ty}px`,
                        animation: `wyx-vibe-spark 920ms cubic-bezier(0.16, 1, 0.3, 1) ${s.delay}ms forwards`,
                      }}
                    />
                  ))}
                </div>
              </>
            )}

            <div
              className="relative w-[86px] h-[86px]"
              style={{
                transformStyle: "preserve-3d",
                animation: !perf.motion
                  ? undefined
                  : floated
                    ? "wyx-vibe-orb-float 6s ease-in-out infinite"
                    : "wyx-vibe-orb-intro 880ms cubic-bezier(0.22, 1, 0.36, 1) forwards",
              }}
            >
              <div
                className="absolute inset-0 rounded-[26px]"
                style={{
                  transform: "translateZ(-5px)",
                  background: "linear-gradient(135deg, #365314, #10b981, #14532d)",
                }}
              />
              <div
                className="absolute inset-0 rounded-[26px]"
                style={{
                  transform: "translateZ(-2.5px)",
                  background: "linear-gradient(135deg, #4d7c0f, #84cc16, #065f46)",
                }}
              />
              <div
                className="absolute inset-0 rounded-[26px] overflow-hidden border-2 flex items-center justify-center"
                style={{
                  transform: "translateZ(1px)",
                  backfaceVisibility: "hidden",
                  borderColor: "rgba(190, 242, 100, 0.9)",
                  background:
                    "linear-gradient(145deg, #213d2e 0%, #12241b 55%, #2b4c1b 100%)",
                  boxShadow:
                    "0 0 36px rgba(182, 243, 107, 0.48), inset 0 1px 1px rgba(255, 255, 255, 0.35)",
                }}
              >
                <svg
                  viewBox="0 0 64 64"
                  className="w-12 h-12 drop-shadow-[0_2px_10px_rgba(182,243,107,0.7)]"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="wyxVibeLimeGrad" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#ecfccb" />
                      <stop offset="50%" stopColor="#b6f36b" />
                      <stop offset="100%" stopColor="#34d399" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M16 16 L48 48 M48 16 L16 48"
                    stroke="url(#wyxVibeLimeGrad)"
                    strokeWidth="9.5"
                    strokeLinecap="round"
                  />
                  <circle cx="50" cy="14" r="3.2" fill="#fef08a" />
                </svg>
                {perf.motion && (
                  <div
                    className="pointer-events-none absolute -inset-y-6 w-12 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                    style={{ animation: "wyx-vibe-sheen 2.4s ease-in-out infinite" }}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Подпись события */}
          <div
            className="mt-1 inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-semibold border"
            style={{
              background: "rgba(182, 243, 107, 0.14)",
              borderColor: "rgba(182, 243, 107, 0.34)",
              color: "#ccf88e",
            }}
          >
            <span>✦</span>
            <span>{subtitleText}</span>
          </div>

          {/* Счётчик +500 / +2 000 вайба + PZD (с соблюдением 4+) */}
          <div className="mt-2 flex flex-wrap items-baseline justify-center gap-2">
            <span
              className="text-4xl font-extrabold tracking-tight tabular-nums"
              style={{
                color: "#d9f99d",
                textShadow: "0 0 22px rgba(182, 243, 107, 0.45)",
              }}
            >
              +{fmt(shownPoints)}
            </span>
            <span className="text-xl font-bold text-white/90">{t("вайба")}</span>
            {showPzd && (
              <span
                className="ml-1 px-2 py-0.5 rounded-md text-xs font-bold tabular-nums"
                style={{
                  background: "rgba(250, 204, 21, 0.16)",
                  border: "1px solid rgba(250, 204, 21, 0.38)",
                  color: "#fde047",
                }}
              >
                +{fmt(pzdAmount)} PZD
              </span>
            )}
          </div>

          {/* Причина и чипы приглашённых друзей */}
          <p className="mt-1.5 text-small text-white/75">{reasonText}</p>

          {friends.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 max-h-24 overflow-y-auto">
              {friends.map((f) => (
                <span
                  key={f.id || f.username}
                  className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full text-xs font-medium text-white/90 border border-white/15 bg-white/[0.08]"
                >
                  <Identicon
                    id={f.id || f.username}
                    avatarUrl={f.avatar_url}
                    className="w-4 h-4 rounded-full object-cover shrink-0"
                  />
                  <span>@{f.username}</span>
                </span>
              ))}
            </div>
          )}

          {/* Живой Вайбометр с переходом уровней */}
          <div className="mt-4 w-full rounded-2xl p-3.5 border border-white/10 bg-white/[0.05] text-left">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-white/55 shrink-0">{t("Уровень")}:</span>
                <span
                  key={levelPopKey}
                  className="font-bold truncate transition-colors duration-300"
                  style={{
                    color: levelColor,
                    animation:
                      levelPopKey > 0 && perf.motion
                        ? "wyx-vibe-badge-pop 360ms cubic-bezier(0.22, 1, 0.36, 1)"
                        : undefined,
                  }}
                >
                  {levelName}
                </span>
                {leveledUp && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0"
                    style={{
                      background: "rgba(182, 243, 107, 0.2)",
                      color: "#b6f36b",
                    }}
                  >
                    {t("НОВЫЙ УРОВЕНЬ!")}
                  </span>
                )}
              </div>
              <span className="font-mono font-semibold tabular-nums text-white/90 shrink-0">
                {fmt(shownVibe)}
              </span>
            </div>

            <div className="mt-2 h-2.5 w-full rounded-full overflow-hidden bg-black/45">
              <div
                className="h-full rounded-full transition-[background-color,box-shadow] duration-300"
                style={{
                  width: `${barPct}%`,
                  background: levelColor,
                  boxShadow: curState.glow && perf.aura ? `0 0 14px ${levelColor}` : "none",
                }}
              />
            </div>

            <div className="mt-1.5 text-[11px] text-white/50 flex items-center justify-between gap-2">
              <span>
                {t("Было")}: <b className="text-white/75 tabular-nums">{fmt(reward.vibeBefore)}</b>
              </span>
              <span className="truncate">
                {curState.next
                  ? t("Следующий — «{name}» с {n}", {
                      name: t(curState.next.name),
                      n: curState.next.min_vibe,
                    })
                  : `${t("Последний уровень")} ✦`}
              </span>
            </div>
          </div>

          {/* Кнопки */}
          <div className="mt-4 w-full flex gap-2.5">
            {preview && (
              <button
                type="button"
                onClick={() => setRunKey((k) => k + 1)}
                className="h-11 px-4 rounded-xl bg-white/10 text-white text-small font-medium inline-flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
              >
                <RotateCcw className="w-4 h-4" />
                {t("Повторить")}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl font-bold text-body active:scale-[0.98] transition-transform"
              style={{
                background:
                  "linear-gradient(90deg, #a3e635 0%, #b6f36b 50%, #4ade80 100%)",
                color: "#0b1911",
                boxShadow: "0 6px 20px rgba(163, 230, 53, 0.32)",
              }}
            >
              {t("Забрать вайб!")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
