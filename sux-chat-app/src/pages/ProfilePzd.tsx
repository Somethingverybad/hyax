import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRightLeft, Sparkles } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import PzdCoin from "@/components/PzdCoin";
import { api } from "@/api/client";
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
  const [txs, setTxs] = useState<Tx[]>([]);
  const [amount, setAmount] = useState("1");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.getPzdWallet().then((w) => {
      setBalance(w.balance);
      setVibe(w.vibe);
      setRate(w.rate || 100);
      setTxs(w.transactions || []);
      const cur = readCache<Record<string, unknown>>("user");
      if (cur) writeCache("user", { ...cur, pzd_balance: w.balance, vibe: w.vibe });
    }).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  const maxConvert = Math.max(0, Math.floor(vibe / rate));
  const num = Math.max(0, Math.floor(Number(amount) || 0));

  const convert = async () => {
    if (busy || num < 1 || num > maxConvert) return;
    setBusy(true);
    try {
      const r = await api.convertVibeToPzd(num);
      setBalance(r.balance);
      setVibe(r.vibe);
      const cur = readCache<Record<string, unknown>>("user");
      if (cur) writeCache("user", { ...cur, pzd_balance: r.balance, vibe: r.vibe });
      toast.success(t("Получено {n} PZD", { n: r.converted }));
      load();
    } catch (e) {
      toast.error((e as Error).message || t("Не получилось"));
    } finally {
      setBusy(false);
    }
  };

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

          {/* Обмен вайба на PZD */}
          <div className="rounded-2xl bg-surface-4 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-body font-semibold flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-amber-400" />
                {t("Обмен вайба на PZD")}
              </span>
              <span className="text-caption text-subtle tabular-nums">{rate} {t("вайба")} = 1 PZD</span>
            </div>

            <div className="rounded-xl bg-surface-2 px-3.5 py-2.5 flex items-center justify-between text-small">
              <span className="text-subtle flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary" />
                {t("Ваш вайб")}
              </span>
              <span className="font-semibold tabular-nums">{vibe} ({t("доступно {n} PZD", { n: maxConvert })})</span>
            </div>

            <div className="flex gap-2">
              {[1, 5, 10].map((v) => (
                <button
                  key={v}
                  type="button"
                  disabled={maxConvert < v}
                  onClick={() => setAmount(String(v))}
                  className="flex-1 h-9 rounded-lg bg-surface-2 text-small font-medium disabled:opacity-40 active:scale-95 transition-transform"
                >
                  +{v}
                </button>
              ))}
              <button
                type="button"
                disabled={maxConvert < 1}
                onClick={() => setAmount(String(maxConvert))}
                className="flex-1 h-9 rounded-lg bg-surface-2 text-small font-medium disabled:opacity-40 active:scale-95 transition-transform"
              >
                {t("Макс")}
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                max={Math.max(1, maxConvert)}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-surface-2 outline-none text-body tabular-nums"
                placeholder="1"
              />
              <button
                type="button"
                disabled={busy || num < 1 || num > maxConvert}
                onClick={() => void convert()}
                className="h-11 px-4 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 text-zinc-950 font-semibold text-small disabled:opacity-45 active:scale-95 transition-transform"
              >
                {t("Обменять")} ({num * rate})
              </button>
            </div>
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
                        {tx.kind === "vibe_convert" ? t("Обмен вайба") : tx.kind}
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
