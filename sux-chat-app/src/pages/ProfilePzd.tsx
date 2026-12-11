import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Sparkles } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import PzdCoin from "@/components/PzdCoin";
import { api } from "@/api/client";
import { onUserMessage } from "@/lib/userSocket";
import { t } from "@/lib/i18n";
import { useSwipeBack } from "@/hooks/use-swipe-back";
import { readCache, writeCache } from "@/lib/session-cache";

type Tx = { id: string; amount: number; kind: string; meta: Record<string, unknown>; created_at: string };

export default function ProfilePzd() {
  const navigate = useNavigate();
  const goBack = useCallback(() => navigate(-1), [navigate]);
  useSwipeBack(goBack);

  const cached = readCache<{ pzd_balance?: number; vibe?: number }>("user");
  const [balance, setBalance] = useState(cached?.pzd_balance ?? 0);
  const [vibe, setVibe] = useState(cached?.vibe ?? 0);
  const [rate, setRate] = useState(100);
  const [claimed, setClaimed] = useState<number | null>(null);
  const [nextIn, setNextIn] = useState<number | null>(null);
  const [txs, setTxs] = useState<Tx[]>([]);

  const load = useCallback(() => {
    api.getPzdWallet().then((w) => {
      setBalance(w.balance);
      setVibe(w.vibe);
      setRate(w.rate || 100);
      setClaimed(typeof w.claimed === "number" ? w.claimed : Math.floor(w.vibe / (w.rate || 100)));
      setNextIn(typeof w.next_in === "number" ? w.next_in : Math.max(0, (w.rate || 100) - (w.vibe % (w.rate || 100))));
      setTxs(w.transactions || []);
      const cur = readCache<Record<string, unknown>>("user");
      if (cur) writeCache("user", { ...cur, pzd_balance: w.balance, vibe: w.vibe });
    }).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    return onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as Record<string, unknown> | undefined;
      if (!payload) return;
      if (payload.type === "vibe") {
        if (typeof payload.vibe === "number") setVibe(payload.vibe);
        if (typeof payload.pzd_balance === "number") setBalance(payload.pzd_balance);
      } else if (payload.type === "pzd_updated") {
        if (typeof payload.balance === "number") setBalance(payload.balance);
        if (typeof payload.vibe === "number") setVibe(payload.vibe);
        load();
      }
    });
  }, [load]);

  const progress = nextIn !== null ? Math.min(100, Math.max(0, Math.round(((rate - nextIn) / rate) * 100))) : (vibe % rate);
  const remaining = nextIn !== null ? nextIn : (rate - (vibe % rate));

  return (
    <div className="h-screen flex flex-col bg-background nav-rail-pad select-none">
      <ScreenHeader title="PZD" />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-10">
        <div className="mx-auto max-w-md space-y-4">
          {/* Баланс */}
          <div className="rounded-2xl bg-surface-4 p-5 flex flex-col items-center text-center relative overflow-hidden">
            <div className="absolute -top-10 w-44 h-44 rounded-full bg-amber-400/15 blur-3xl pointer-events-none" />
            <PzdCoin size={76} glow />
            <p className="mt-3 text-3xl font-bold tabular-nums">{balance} PZD</p>
            <p className="mt-1 text-small text-subtle">{t("Внутренняя валюта WYX для подарков и бонусов")}</p>
            <button
              type="button"
              disabled
              className="mt-4 w-full h-11 rounded-xl bg-surface-2 text-subtle text-small font-medium opacity-70 cursor-not-allowed"
            >
              {t("Покупка PZD — скоро")}
            </button>
          </div>

          {/* Награда за вайб */}
          <div className="rounded-2xl bg-surface-4 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-body font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                {t("Награда за вайб")}
              </span>
              <span className="text-caption text-subtle tabular-nums">+1 PZD / {rate} {t("вайба")}</span>
            </div>

            <div className="rounded-xl bg-surface-2 px-3.5 py-2.5 flex items-center justify-between text-small">
              <span className="text-subtle">{t("Ваш вайб")}</span>
              <span className="font-semibold tabular-nums">{vibe}</span>
            </div>

            <div className="space-y-1.5">
              <div className="h-2 rounded-full bg-surface-2 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-400 to-amber-500 transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-caption text-subtle tabular-nums">
                <span>{t("До +1 PZD: ещё {n} вайба", { n: remaining })}</span>
                {claimed !== null && <span>{t("Получено: {n} PZD", { n: claimed })}</span>}
              </div>
            </div>

            <p className="text-caption text-subtle">
              {t("Монеты начисляются автоматически за каждые 100 вайба, сам вайб не уменьшается.")}
            </p>
          </div>

          {/* История операций */}
          {txs.length > 0 && (
            <div className="rounded-2xl bg-surface-4 p-4 space-y-2.5">
              <span className="block text-body font-semibold">{t("История операций")}</span>
              <div className="divide-y divide-border/50">
                {txs.map((tx) => (
                  <div key={tx.id} className="py-2 flex items-center justify-between gap-2 text-small">
                    <div className="min-w-0">
                      <p className="font-medium truncate">
                        {tx.kind === "vibe_milestone"
                          ? t("Награда за вайб")
                          : tx.kind === "vibe_convert"
                            ? t("Обмен вайба")
                            : tx.kind}
                      </p>
                      <p className="text-caption text-subtle">
                        {new Date(tx.created_at).toLocaleString()}
                      </p>
                    </div>
                    <span className="font-semibold tabular-nums text-amber-400 shrink-0">
                      {tx.amount > 0 ? `+${tx.amount}` : tx.amount} PZD
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
