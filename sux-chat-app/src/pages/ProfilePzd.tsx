import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Check, Loader2, MessageSquare, Sparkles, X } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import PzdCoin, { PzdCoin3D } from "@/components/PzdCoin";
import { api, type PaymentMethodId, type PaymentMethodOption, type PzdPack } from "@/api/client";
import { onUserMessage } from "@/lib/userSocket";
import { getLang, t } from "@/lib/i18n";
import { openExternal } from "@/lib/linkify";
import { useSwipeBack } from "@/hooks/use-swipe-back";
import { readCache, writeCache } from "@/lib/session-cache";
import { cn } from "@/lib/utils";

type Tx = { id: string; amount: number; kind: string; meta: Record<string, unknown>; created_at: string };

const ORDER_KEY = "wyx-pzd-pending-order";
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const PET_LABELS: Record<string, string> = {
  strawberry: "Клубничная фея",
  bloodsucker: "Кровосос",
  worm: "Червяк",
  misa: "Миса-Миса",
  popoi: "Попой",
  snowman: "Снеговик",
  tree: "Ёлка",
};

function txLabel(tx: Tx): string {
  const sp = String(tx.meta?.species || "");
  const petName = PET_LABELS[sp] || sp;
  const toUser = String(tx.meta?.to_username || "");
  switch (tx.kind) {
    case "vibe_milestone": return t("Награда за вайб");
    case "vibe_convert": return t("Обмен вайба");
    case "lava_topup":
    case "yookassa_topup": return t("Пополнение PZD");
    case "lava_refund":
    case "yookassa_refund": return t("Возврат пополнения PZD");
    case "pet_buy": return petName ? t("Покупка питомца «{name}»", { name: petName }) : t("Покупка питомца");
    case "pet_gift": return toUser
      ? t("Подарок «{name}» для @{user}", { name: petName || t("питомец"), user: toUser })
      : t("Подарок питомца");
    case "pet_expedition": return t("Находка питомца в походе");
    default: return tx.kind;
  }
}

export default function ProfilePzd() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const goBack = useCallback(() => navigate(-1), [navigate]);
  useSwipeBack(goBack);

  const cached = readCache<{ pzd_balance?: number; vibe?: number; email?: string }>("user");
  const [balance, setBalance] = useState(cached?.pzd_balance ?? 0);
  const [vibe, setVibe] = useState(cached?.vibe ?? 0);
  const [rate, setRate] = useState(100);
  const [claimed, setClaimed] = useState<number | null>(null);
  const [nextIn, setNextIn] = useState<number | null>(null);
  const [txs, setTxs] = useState<Tx[]>([]);

  const appLang = getLang();
  const isRu = appLang === "ru";
  const [packs, setPacks] = useState<PzdPack[]>([]);
  const [currencies, setCurrencies] = useState<string[]>(() => (isRu ? ["RUB", "USD", "EUR"] : ["USD", "EUR"]));
  const [currency, setCurrency] = useState<string>(() => (isRu ? "RUB" : "USD"));
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>(() => (isRu ? "sbp" : "lava"));
  const [anyEnabled, setAnyEnabled] = useState(false);
  const [msgStep, setMsgStep] = useState<number | null>(null);
  const [msgDailyCap, setMsgDailyCap] = useState<number>(10);
  const [buyOpen, setBuyOpen] = useState(false);
  const [selectedPack, setSelectedPack] = useState<string>("pzd_10");
  const [email, setEmail] = useState(cached?.email || "");
  const [buying, setBuying] = useState(false);
  const urlOrderId = searchParams.get("order_id") || "";
  const [orderId, setOrderId] = useState(() => urlOrderId || sessionStorage.getItem(ORDER_KEY) || "");
  const [checking, setChecking] = useState(false);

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
    api.getPzdPacks(appLang).then((d) => {
      setPacks(d.packs || []);
      if (d.currencies?.length) {
        setCurrencies(d.currencies);
        setCurrency((cur) => (d.currencies!.includes(cur) ? cur : d.currencies![0]));
      }
      if (d.payment_methods?.length) setPaymentMethods(d.payment_methods);
      if (d.default_method) setPaymentMethod(d.default_method);
      setAnyEnabled(Boolean(d.any_enabled));
      if (typeof d.msg_vibe_step === "number") setMsgStep(d.msg_vibe_step);
      if (typeof d.msg_vibe_daily_cap === "number") setMsgDailyCap(d.msg_vibe_daily_cap);
      const firstEnabled = (d.packs || []).find((p) => p.enabled);
      if (firstEnabled) setSelectedPack((cur) => ((d.packs || []).some((p) => p.id === cur && p.enabled) ? cur : firstEnabled.id));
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

  const checkOrder = useCallback(async (id = orderId) => {
    if (!id || checking) return;
    setChecking(true);
    try {
      const o = await api.getPzdOrder(id);
      if (o.status === "paid") {
        setOrderId("");
        sessionStorage.removeItem(ORDER_KEY);
        setBalance(o.balance);
        setBuyOpen(false);
        toast.success(t("Зачислено +{n} PZD!", { n: o.pzd_amount }));
        load();
      } else if (o.status === "failed" || o.status === "cancelled") {
        setOrderId("");
        sessionStorage.removeItem(ORDER_KEY);
        toast.error(t("Оплата не завершена"));
      }
    } catch { /* повторим позже */ }
    finally { setChecking(false); }
  }, [orderId, checking, load]);

  useEffect(() => {
    if (!orderId) return;
    const onReturn = () => { if (!document.hidden) void checkOrder(orderId); };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    void checkOrder(orderId);
    const poll = window.setInterval(onReturn, 5000);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      window.clearInterval(poll);
    };
  }, [orderId, checkOrder]);

  const activePack = packs.find((p) => p.id === selectedPack) || packs[0] || null;
  const availableMethods: PaymentMethodOption[] = (paymentMethods.length
    ? paymentMethods
    : [{
        id: "lava",
        provider: "lava",
        label: isRu ? "Зарубежные карты и PayPal (Lava)" : appLang === "ko" ? "해외 카드 및 PayPal" : "Foreign cards & PayPal",
        sub: "Visa · Mastercard · PayPal",
        currencies: isRu ? ["RUB", "USD", "EUR"] : ["USD", "EUR"],
        enabled: anyEnabled,
      }] satisfies PaymentMethodOption[]
  ).filter((m) => m.enabled && m.currencies.includes(currency) && (isRu || m.provider === "lava"));

  useEffect(() => {
    if (!availableMethods.length) return;
    if (!availableMethods.some((m) => m.id === paymentMethod)) {
      setPaymentMethod(availableMethods[0].id);
    }
  }, [availableMethods, paymentMethod]);

  const formatPrice = (p: PzdPack) => {
    if (currency === "USD" && typeof p.usd === "number") return `$${p.usd.toFixed(2)}`;
    if (currency === "EUR" && typeof p.eur === "number") return `€${p.eur.toFixed(2)}`;
    return `${p.rub} ₽`;
  };

  const checkout = async () => {
    if (!activePack || !activePack.enabled || buying) return;
    if (!emailPattern.test(email.trim())) {
      toast.error(t("Введите корректный email для чека"));
      return;
    }
    setBuying(true);
    try {
      const res = await api.createPzdCheckout({
        pack_id: activePack.id,
        email: email.trim(),
        currency,
        lang: getLang() === "ru" ? "RU" : "EN",
        payment_method: paymentMethod,
      });
      const url = new URL(res.payment_url);
      if (url.protocol !== "https:") throw new Error("Неверная ссылка оплаты");
      sessionStorage.setItem(ORDER_KEY, res.order_id);
      setOrderId(res.order_id);
      openExternal(url.href);
    } catch (e: any) {
      toast.error(e?.message || t("Не удалось открыть оплату"));
    } finally {
      setBuying(false);
    }
  };

  const progress = nextIn !== null ? Math.min(100, Math.max(0, Math.round(((rate - nextIn) / rate) * 100))) : (vibe % rate);
  const remaining = nextIn !== null ? nextIn : (rate - (vibe % rate));

  return (
    <div className="h-screen flex flex-col bg-background nav-rail-pad select-none">
      <ScreenHeader title="PZD" />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-10">
        <div className="mx-auto max-w-md space-y-4">
          {/* Баланс + кнопка «Купить PZD» */}
          <div className="rounded-2xl bg-surface-4 p-5 flex flex-col items-center text-center relative overflow-hidden">
            <div className="absolute -top-10 w-44 h-44 rounded-full bg-amber-400/15 blur-3xl pointer-events-none" />
            <PzdCoin3D size={92} />
            <p className="mt-2 text-3xl font-bold tabular-nums">{balance} PZD</p>
            <p className="mt-1 text-small text-subtle">{t("Внутренняя валюта WYX для питомцев, подарков и бонусов")}</p>
            <button
              type="button"
              onClick={() => setBuyOpen(true)}
              className="mt-4 w-full h-11 rounded-xl bg-amber-400 text-[#231a08] text-body font-semibold inline-flex items-center justify-center gap-2 active:opacity-90"
            >
              <PzdCoin size={18} />
              {t("Купить PZD")}
            </button>
            {orderId && (
              <button
                type="button"
                disabled={checking}
                onClick={() => void checkOrder(orderId)}
                className="mt-2 w-full h-9 rounded-lg bg-surface-2 text-caption text-subtle font-medium inline-flex items-center justify-center gap-1.5"
              >
                {checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                {t("Проверить статус оплаты")}
              </button>
            )}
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
                  className="h-full rounded-full bg-amber-400 transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-caption text-subtle tabular-nums">
                <span>{t("До +1 PZD: ещё {n} вайба", { n: remaining })}</span>
                {claimed !== null && <span>{t("Получено: {n} PZD", { n: claimed })}</span>}
              </div>
            </div>

            {msgStep !== null && (
              <div className="rounded-xl bg-surface-2 px-3.5 py-2.5 flex items-start gap-2.5 text-caption text-subtle">
                <MessageSquare className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  {t("Общение в чатах: сейчас +1 вайб за каждые {step} сообщений (до +{cap} вайба в день).", {
                    step: msgStep,
                    cap: msgDailyCap,
                  })}
                </span>
              </div>
            )}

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
                      <p className="font-medium truncate">{txLabel(tx)}</p>
                      <p className="text-caption text-subtle">
                        {new Date(tx.created_at).toLocaleString()}
                      </p>
                    </div>
                    <span className={cn("font-semibold tabular-nums shrink-0", tx.amount > 0 ? "text-amber-700 dark:text-amber-400" : "text-subtle")}>
                      {tx.amount > 0 ? `+${tx.amount}` : tx.amount} PZD
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Портал выбора пакета PZD */}
      {buyOpen && createPortal(
        <div
          className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setBuyOpen(false)}
        >
          <div
            className="w-full sm:max-w-sm rounded-t-[24px] sm:rounded-[24px] bg-surface-4 p-4 pb-[calc(var(--sab,0px)+16px)] sm:pb-4 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-h2">{t("Купить PZD")}</span>
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg bg-surface-2 p-0.5">
                  {currencies.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCurrency(c)}
                      className={cn(
                        "h-6 px-2 rounded-md text-[11px] font-semibold transition-colors",
                        currency === c ? "bg-amber-400 text-[#231a08]" : "text-subtle",
                      )}
                    >
                      {c === "RUB" ? "₽" : c === "USD" ? "$" : "€"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setBuyOpen(false)}
                  className="w-8 h-8 rounded-full grid place-items-center text-subtle"
                  aria-label={t("Закрыть")}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {packs.length === 0 ? (
              <div className="rounded-xl bg-surface-2 p-6 flex items-center justify-center text-subtle">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {packs.map((p) => {
                    const chosen = p.id === activePack?.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPack(p.id)}
                        className={cn(
                          "relative rounded-xl bg-surface-2 p-3 text-left transition-all border",
                          chosen ? "border-amber-400 ring-1 ring-amber-400/50 bg-surface-3/60" : "border-transparent",
                          !p.enabled && "opacity-65",
                        )}
                      >
                        {p.badge && (
                          <span className="absolute top-2 right-2 px-1.5 h-4 rounded-full bg-amber-500/20 text-amber-800 dark:bg-amber-400/20 dark:text-amber-400 text-[10px] font-bold leading-4">
                            {p.badge}
                          </span>
                        )}
                        <div className="flex items-center gap-1.5">
                          <PzdCoin size={18} />
                          <span className="text-body font-bold tabular-nums">{p.pzd} PZD</span>
                        </div>
                        <p className="mt-1 text-small font-semibold text-subtle tabular-nums">
                          {p.enabled ? formatPrice(p) : t("{price} · скоро", { price: formatPrice(p) })}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {anyEnabled && activePack?.enabled ? (
                  <div className="space-y-2.5 pt-0.5">
                    {availableMethods.length > 0 && (
                      <div className="space-y-1.5">
                        <span className="block text-caption text-subtle font-medium px-0.5">{t("Способ оплаты")}</span>
                        <div className={cn("grid gap-1.5", availableMethods.length === 1 ? "grid-cols-1" : availableMethods.length === 2 ? "grid-cols-2" : "grid-cols-3")}>
                          {availableMethods.map((m) => {
                            const active = paymentMethod === m.id;
                            const shortLabel = m.id === "sbp"
                              ? "СБП"
                              : m.id === "tpay"
                                ? "T-Pay"
                                : isRu
                                  ? "Карты / PayPal"
                                  : m.label;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => setPaymentMethod(m.id)}
                                className={cn(
                                  "h-10 px-2.5 rounded-xl text-small font-semibold border transition-all flex flex-col items-center justify-center leading-tight",
                                  active
                                    ? "border-amber-500 bg-amber-500/15 text-amber-800 dark:border-amber-400 dark:bg-amber-400/15 dark:text-amber-300"
                                    : "border-transparent bg-surface-2 text-subtle hover:text-foreground",
                                )}
                              >
                                <span className="truncate max-w-full">{shortLabel}</span>
                                <span className="text-[10px] opacity-75 font-normal">{m.provider === "yookassa" ? "ЮKassa" : isRu ? "Lava · резерв" : "Visa · Mastercard · PayPal"}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t("Email для чека")}
                      className="w-full h-11 px-3.5 rounded-xl bg-surface-2 text-body text-foreground placeholder:text-subtle outline-none focus:ring-2 focus:ring-amber-400/50"
                    />
                    <button
                      type="button"
                      disabled={buying || !availableMethods.length}
                      onClick={() => void checkout()}
                      className="w-full h-12 rounded-xl bg-amber-400 text-[#231a08] font-semibold flex items-center justify-center gap-2 disabled:opacity-60 active:opacity-90"
                    >
                      {buying ? <Loader2 className="w-4 h-4 animate-spin" /> : <PzdCoin size={18} />}
                      {buying
                        ? t("Переходим к оплате…")
                        : paymentMethod === "sbp"
                          ? t("СБП · {n} PZD за {price}", { n: activePack.pzd, price: formatPrice(activePack) })
                          : paymentMethod === "tpay"
                            ? t("T-Pay · {n} PZD за {price}", { n: activePack.pzd, price: formatPrice(activePack) })
                            : t("Купить {n} PZD за {price}", { n: activePack.pzd, price: formatPrice(activePack) })}
                    </button>
                    {orderId && (
                      <button
                        type="button"
                        disabled={checking}
                        onClick={() => void checkOrder(orderId)}
                        className="w-full h-9 rounded-lg bg-surface-2 text-caption text-subtle font-medium inline-flex items-center justify-center gap-1.5"
                      >
                        {checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        {t("Проверить статус оплаты")}
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="w-full h-11 rounded-xl bg-surface-2 text-subtle text-small font-medium opacity-75 cursor-not-allowed"
                  >
                    {t("Оплата картой — скоро")}
                  </button>
                )}
              </>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
