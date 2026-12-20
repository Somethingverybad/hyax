import { vibePremium } from "@/lib/vibeState";
import VibeRank from "@/components/VibeRank";
import { useEffect, useState } from "react";
import { Sparkles, Check, ChevronRight, ShieldCheck, Crown } from "lucide-react";
import VibeAdjustSheet from "@/components/VibeAdjustSheet";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "@/api/client";
import { useVibeLevels, vibeState } from "@/lib/vibeLevels";
import { t } from "@/lib/i18n";

export type VibeUniqueStyle = "gold" | "prism" | "mint" | "ember";

export function normUniqueStyle(raw?: string | null): VibeUniqueStyle {
  return raw === "prism" || raw === "mint" || raw === "ember" ? raw : "gold";
}

/** Стилизованный бейдж уникального титула вайбометра (например, «Первенец»). */
export function VibeUniquePill({ title, style, compact }: { title: string; style?: string | null; compact?: boolean }) {
  const s = normUniqueStyle(style);
  return (
    <span className={`vibe-unique-badge vibe-unique-${s} rounded-full font-semibold inline-flex items-center gap-1 tracking-wide shrink-0 ${compact ? "px-2 h-5 text-[11px]" : "px-2.5 h-6 text-caption"}`}>
      <Crown className={compact ? "w-2.5 h-2.5 shrink-0" : "w-3 h-3 shrink-0"} />
      <span>{t(title)}</span>
    </span>
  );
}

/** Шкала и цвет — по уровням, которые настраивает админ (lib/vibeLevels.ts).
 *  Счётчик без предела. При уникальном стиле (uniqueStyle) — фирменный градиент. */
export function VibeBar({ vibe, uniqueStyle, premium }: { premium?: boolean; vibe: number | null; uniqueStyle?: string | null }) {
  const cfg = useVibeLevels();
  const st = vibeState(vibe ?? 0, cfg, premium);
  if (uniqueStyle) {
    const s = normUniqueStyle(uniqueStyle);
    return (
      <div className="mt-3 h-2 rounded-full bg-surface-2 overflow-hidden" aria-hidden>
        <div className={`h-full rounded-full transition-[width] duration-500 vibe-unique-bar vibe-unique-${s}`}
          style={{ width: vibe === null ? "0%" : "100%" }} />
      </div>
    );
  }
  const color = st.level?.color;
  return (
    <div className="mt-3 h-2 rounded-full bg-surface-2" aria-hidden>
      <div className={`h-full rounded-full transition-[width] duration-500 ${color ? "" : "bg-primary"} ${st.glow ? "vibe-glow-bar" : ""}`}
        style={{ width: `${vibe === null ? 0 : Math.max(4, st.fill * 100)}%`, ...(color ? { background: color, ["--vibe-c" as string]: color } : {}) }} />
    </div>
  );
}

/**
 * Вайбометр в профиле. Чужой — можно один раз «поднять вайб» (+1).
 * Свой — только смотреть. Баллы ещё и за голоса в «Долгом ящике» (+5),
 * лайки своих идей (+10) и плейлистов (+5, chat/playlist_stats.py).
 * Сервер: chat/ideabox.py (VibeView).
 */
export default function Vibometer({ profileId, username, own, initial, profilePremium }: { profileId: string; profilePremium?: boolean; username?: string; own?: boolean; initial?: number | null }) {
  const [vibe, setVibe] = useState<number | null>(initial ?? null);
  const [meterPremium, setMeterPremium] = useState<boolean>();
  const premium = vibePremium(profilePremium, meterPremium, username);
  const [voted, setVoted] = useState(false);
  const [canVote, setCanVote] = useState(false);
  const [vibeTitle, setVibeTitle] = useState("");
  const [vibeBadgeStyle, setVibeBadgeStyle] = useState("");
  // Админ: начислить или снять баллы с причиной (VibeAdjustSheet).
  const [canAdjust, setCanAdjust] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Анонимно: человеку придёт «Кто-то поднял ваш вайб» без имени.
  const [anon, setAnon] = useState(false);
  useEffect(() => {
    let off = false;
    api.getVibe(profileId).then((s) => {
      if (!off) {
        setMeterPremium(s.is_premium);
        setVibe(s.vibe); setVoted(s.voted); setCanVote(s.can_vote); setCanAdjust(!!s.can_adjust);
        setVibeTitle(s.vibe_title || ""); setVibeBadgeStyle(s.vibe_badge_style || "");
      }
    }).catch(() => {});
    return () => { off = true; };
  }, [profileId]);
  const raise = async () => {
    if (busy || !canVote) return;
    setBusy(true);
    setVibe((v) => (v ?? 0) + 1);
    setCanVote(false);
    try {
      const s = await api.raiseVibe(profileId, anon);
      setVibe(s.vibe); setVoted(true);
    } catch (e: any) {
      if (e?.state) { setVibe(e.state.vibe); setVoted(e.state.voted); setCanVote(e.state.can_vote); }
      else { setVibe((v) => (v ?? 1) - 1); setCanVote(true); }
      toast.error(e?.message || t("Не получилось"));
    } finally { setBusy(false); }
  };
  const navigate = useNavigate();
  const v = vibe ?? 0;
  const st = vibeState(v, useVibeLevels(), premium);
  const hasUnique = !!vibeTitle;
  const uniqueStyle = hasUnique ? normUniqueStyle(vibeBadgeStyle) : null;
  return (
    <div className="rounded-lg bg-surface-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="w-4 h-4 text-primary shrink-0" />
        <span className="text-h2 flex-1">{t("Вайбометр")}</span>
        {hasUnique ? (
          <VibeUniquePill title={vibeTitle} style={uniqueStyle} />
        ) : st.level?.emblem ? (
          <VibeRank level={st.level} />
        ) : st.level && (
          <span className="px-2 h-6 rounded-full text-caption font-semibold flex items-center"
            style={{ color: st.level.color, background: `color-mix(in srgb, ${st.level.color} 16%, transparent)` }}>
            {t(st.level.name)}
          </span>
        )}
        <span className={`text-[22px] leading-none font-semibold tabular-nums ${uniqueStyle ? `vibe-unique-num vibe-unique-${uniqueStyle}` : ""}`}
          style={!uniqueStyle && st.level ? { color: st.level.color } : undefined}>{vibe === null ? "…" : v}</span>
      </div>
      <VibeBar vibe={vibe} premium={premium} uniqueStyle={uniqueStyle} />
      {own ? (
        <button type="button" onClick={() => navigate("/profile/vibe")}
          className="mt-3 w-full h-10 rounded-md bg-surface-2 text-small text-foreground flex items-center justify-center gap-1 active:opacity-80">
          {t("Кто поднимал вайб и за что")}<ChevronRight className="w-4 h-4 text-subtle" />
        </button>
      ) : voted ? (
        <p className="mt-3 h-10 rounded-md bg-surface-2 text-small text-subtle flex items-center justify-center gap-2">
          <Check className="w-4 h-4" />{t("Вы подняли вайб")}
        </p>
      ) : canVote ? (
        <>
          <button type="button" onClick={raise} disabled={busy}
            className="mt-3 w-full h-10 rounded-md bg-primary text-primary-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-60">
            <Sparkles className="w-4 h-4" />{t("Поднять вайб +1")}
          </button>
          <label className="mt-2 flex items-center gap-2 text-caption text-subtle">
            <input type="checkbox" className="w-4 h-4 accent-primary" checked={anon} onChange={(e) => setAnon(e.target.checked)} />
            {t("Анонимно — без моего имени в уведомлении")}
          </label>
        </>
      ) : null}
      {canAdjust && !own && (
        <button type="button" onClick={() => setAdjustOpen(true)}
          className="mt-2 w-full h-10 rounded-md bg-surface-2 text-small text-foreground flex items-center justify-center gap-2 active:opacity-80">
          <ShieldCheck className="w-4 h-4 text-primary" />{t("Начислить или снять вайб")}
        </button>
      )}
      {adjustOpen && (
        <VibeAdjustSheet profileId={profileId} username={username || ""} onClose={() => setAdjustOpen(false)} onDone={(v) => setVibe(v)} />
      )}
    </div>
  );
}
