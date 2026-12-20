import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Loader2, Sparkles, X } from "lucide-react";
import { api, type PaymentMethodId, type PaymentMethodOption, type PremiumAccount, type PremiumPlan, type PremiumPlans } from "@/api/client";
import { useSwipeBack } from "@/hooks/use-swipe-back";
import { hasPremiumProfile } from "@/lib/accounts";
import { readCache, writeCache } from "@/lib/session-cache";
import { getLang, t, tn } from "@/lib/i18n";
import { openExternal } from "@/lib/linkify";
import { canSeePurchases } from "@/lib/device";
import "./ProfilePremium.css";

const ORDER_KEY = "wyx-premium-pending-order";
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const periodName = (months: number) => months === 12 ? "1 год" : `${months} ${months === 1 ? "месяц" : months < 5 ? "месяца" : "месяцев"}`;

type CachedUser = {
  username?: string;
  email?: string;
  is_premium?: boolean;
  premium_until?: string | null;
  premium_lifetime?: boolean;
  allow_adult?: boolean;
};

function parseFutureDate(iso?: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) return null;
  return d;
}

function formatPremiumDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(getLang(), { day: "numeric", month: "long", year: "numeric" });
}

function remainingDaysLabel(d: Date): string {
  const days = Math.max(1, Math.ceil((d.getTime() - Date.now()) / 86400000));
  return tn(days, "Остался {n} день", "Осталось {n} дня", "Осталось {n} дней");
}

export default function ProfilePremium() {
  const navigate = useNavigate();
  const goBack = useCallback(() => navigate(-1), [navigate]);
  useSwipeBack(goBack);
  const [searchParams] = useSearchParams();
  const toUser = searchParams.get("to") || "";
  const initialUser = readCache<CachedUser>("user");
  const [me, setMe] = useState<CachedUser | null>(initialUser);
  const [plans, setPlans] = useState<PremiumPlans | null>(null);
  const appLang = getLang();
  const isRu = appLang === "ru";
  const [selected, setSelected] = useState("MONTHLY");
  const [currency, setCurrency] = useState(() => (isRu ? "RUB" : "USD"));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>(() => (isRu ? "sbp" : "lava"));
  const [username, setUsername] = useState(toUser || initialUser?.username || "");
  useEffect(() => {
    if (toUser) setUsername(toUser);
  }, [toUser]);
  const [email, setEmail] = useState(initialUser?.email || "");
  const [account, setAccount] = useState<PremiumAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const urlOrderId = searchParams.get("order_id") || "";
  const [orderId, setOrderId] = useState(() => urlOrderId || sessionStorage.getItem(ORDER_KEY) || "");
  const [paid, setPaid] = useState(false);
  const [paidUntil, setPaidUntil] = useState<string | null>(null);
  const hasToken = !!localStorage.getItem("access_token");
  const blocked4Plus = hasToken && !canSeePurchases(me);

  useEffect(() => {
    if (blocked4Plus) {
      navigate("/profile", { replace: true });
      return;
    }
    api.getPremiumPlans(appLang)
      .then((res) => {
        setPlans(res);
        if (res.default_method) setPaymentMethod(res.default_method);
        if (res.currencies?.length && !res.currencies.includes(currency)) {
          setCurrency(res.currencies[0]);
        }
      })
      .catch((e) => setError(e.message || t("Не удалось загрузить тарифы")))
      .finally(() => setLoading(false));
  }, [blocked4Plus, navigate, appLang, currency]);

  const availableMethods: PaymentMethodOption[] = (plans?.payment_methods || [
    {
      id: "lava",
      provider: "lava",
      label: isRu ? "Зарубежные карты и PayPal (Lava)" : appLang === "ko" ? "해외 카드 및 PayPal (Lava)" : "Foreign cards & PayPal (Lava)",
      sub: isRu ? "Резервный способ · карты и PayPal" : "Visa · Mastercard · PayPal",
      currencies: isRu ? ["RUB", "USD", "EUR"] : ["USD", "EUR"],
      enabled: Boolean(plans?.enabled),
    },
  ]).filter((m) => m.enabled && m.currencies.includes(currency) && (isRu || m.provider === "lava"));

  useEffect(() => {
    if (!availableMethods.length) return;
    if (!availableMethods.some((m) => m.id === paymentMethod)) {
      setPaymentMethod(availableMethods[0].id);
    }
  }, [availableMethods, paymentMethod]);

  useEffect(() => {
    if (!hasToken) return;
    let live = true;
    api.getCurrentUser()
      .then((p) => {
        if (!live) return;
        setMe(p);
        const cur = readCache<Record<string, unknown>>("user") || {};
        writeCache("user", { ...cur, ...p });
        if (!p.allow_adult) navigate("/profile", { replace: true });
      })
      .catch(() => { /* используем кэш, если сети нет */ });
    return () => { live = false; };
  }, [hasToken, navigate]);

  useEffect(() => {
    const name = username.trim();
    setAccount(null);
    if (blocked4Plus || name.length < 2) return;
    let live = true;
    const timer = window.setTimeout(() => {
      api.lookupPremiumAccount(name).then((value) => { if (live) setAccount(value); }).catch(() => { if (live) setAccount(null); });
    }, 450);
    return () => { live = false; window.clearTimeout(timer); };
  }, [username, blocked4Plus]);

  const checkOrder = async (id = orderId) => {
    if (!id || checking) return;
    setChecking(true);
    try {
      const order = await api.getPremiumOrder(id);
      if (order.status === "paid") {
        setPaid(true);
        setPaidUntil(order.premium_until || null);
        if (me?.username && order.username.toLowerCase() === me.username.toLowerCase()) {
          const next = { ...me, is_premium: order.is_premium, premium_lifetime: order.premium_lifetime, premium_until: order.premium_until };
          setMe(next);
          writeCache("user", { ...(readCache<Record<string, unknown>>("user") || {}), ...next });
        }
        setOrderId("");
        sessionStorage.removeItem(ORDER_KEY);
        setError("");
      } else if (order.status === "failed" || order.status === "cancelled") {
        setError("Оплата не завершена. Вы можете попробовать ещё раз.");
        setOrderId("");
        sessionStorage.removeItem(ORDER_KEY);
      }
    } catch (e: any) { setError(e?.message || "Не удалось проверить оплату"); }
    finally { setChecking(false); }
  };

  useEffect(() => {
    if (!orderId) return;
    const onReturn = () => { if (!document.hidden) void checkOrder(orderId); };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    void checkOrder(orderId);
    const poll = window.setInterval(onReturn, 5000);
    return () => { window.removeEventListener("focus", onReturn); document.removeEventListener("visibilitychange", onReturn); window.clearInterval(poll); };
    // checkOrder reads the latest order id on each event; re-subscribe only when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  const checkout = async () => {
    if (busy) return;
    const name = username.trim();
    if (!name) { setError("Укажите ник или логин WYX"); return; }
    if (!emailPattern.test(email.trim())) { setError("Введите корректный email для чека"); return; }
    setBusy(true);
    setError("");
    try {
      let verified = account?.username.toLowerCase() === name.toLowerCase() ? account : null;
      if (!verified) {
        try {
          verified = await api.lookupPremiumAccount(name);
        } catch (lookupErr) {
          if (me?.username && me.username.toLowerCase() === name.toLowerCase()) {
            verified = {
              id: "",
              username: me.username,
              avatar_url: null,
              is_premium: hasPremiumProfile(me),
              premium_lifetime: me.premium_lifetime,
              premium_until: me.premium_until ?? null,
            };
          } else {
            throw lookupErr;
          }
        }
      }
      setAccount(verified);
      if (verified.premium_lifetime) { setError(t("Бессрочный Premium")); return; }
      const result = await api.createPremiumCheckout({ username: verified.username, email: email.trim(), periodicity: selected, currency, lang: getLang(), payment_method: paymentMethod });
      const url = new URL(result.payment_url);
      if (url.protocol !== "https:") throw new Error("Платёжный сервис вернул неверную ссылку");
      sessionStorage.setItem(ORDER_KEY, result.order_id);
      setOrderId(result.order_id);
      openExternal(url.href);
    } catch (e: any) { setError(e?.message || "Не удалось перейти к оплате"); }
    finally { setBusy(false); }
  };

  const meUntilDate = parseFutureDate(me?.premium_until);
  const accountUntilDate = parseFutureDate(account?.premium_until);
  const paidUntilDate = parseFutureDate(paidUntil);

  if (blocked4Plus) return null;

  return <main className="premium-page">
    <div className="premium-topbar">
      <button type="button" onClick={() => navigate(-1)} aria-label="Назад"><ArrowLeft size={21} /></button>
      <span>WYX Premium</span>
      <button type="button" onClick={() => navigate("/profile")} aria-label="Закрыть"><X size={21} /></button>
    </div>
    <section className="premium-panel">
      <div className="premium-ripples" aria-hidden="true" />
      <div className="premium-content">
        {paid ? <div className="premium-success"><div className="premium-success-icon"><Check size={36} /></div><h1>Premium активирован</h1><p>{paidUntilDate ? `Подписка активна до ${formatPremiumDate(paidUntil)}` : "Подписка доступна аккаунту, указанному при оплате."}</p><button type="button" onClick={() => navigate("/profile")}>В профиль <ArrowRight size={19} /></button></div> : <>
          <header className="premium-heading"><div><span className="premium-eyebrow">WYX PREMIUM</span><h1>{isRu ? "Подписка Premium" : appLang === "ko" ? "Premium 구독" : "WYX Premium"}</h1><p>{isRu ? "Выберите период и аккаунт для активации" : appLang === "ko" ? "구독 기간과 활성화할 계정을 선택하세요" : "Choose a plan and account to activate"}</p></div><div className="premium-currency" aria-label="Currency">{(plans?.currencies || (isRu ? ["RUB", "USD", "EUR"] : ["USD", "EUR"])).map((item) => <button key={item} type="button" aria-pressed={currency === item} onClick={() => setCurrency(item)}>{item === "RUB" ? "₽" : item === "USD" ? "$" : "€"} <span>{item}</span></button>)}</div></header>
          {hasPremiumProfile(me) && (
            <div className="premium-status">
              <span className="premium-status-icon" aria-hidden="true"><Sparkles size={18} /></span>
              <div className="premium-status-copy">
                <strong>{meUntilDate ? `Premium активен до ${formatPremiumDate(me?.premium_until)}` : "Premium активен"}</strong>
                <small>{meUntilDate ? `${remainingDaysLabel(meUntilDate)} · при оплате срок продлится` : "Бессрочный доступ"}</small>
              </div>
            </div>
          )}
          <div className="premium-label">Выберите период</div>
          {loading ? <div className="premium-loading"><Loader2 className="animate-spin" /> Загружаем тарифы…</div> : <div className="premium-plans">{plans?.plans.map((plan: PremiumPlan) => <button key={plan.periodicity} type="button" className="premium-plan" aria-pressed={selected === plan.periodicity} onClick={() => setSelected(plan.periodicity)}><span className="premium-plan-months">{periodName(plan.months)}{plan.periodicity === "ONE_TIME" ? " · разово" : ""}</span>{plan.badge && <span className="premium-badge">{plan.badge}{plan.months === 12 ? " · выгодно" : ""}</span>}<strong>{plan.rub} ₽</strong><small>{plan.periodicity === "ONE_TIME" ? "Один платёж" : `${Math.round(plan.rub / plan.months)} ₽ в месяц`}</small></button>)}</div>}
          {currency !== "RUB" && <p className="premium-note">Цены указаны в рублях. Итоговую сумму в {currency} покажет платёжный сервис.</p>}
          <label className="premium-field"><span>Ваш ник или логин в WYX</span><input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Ник или логин" /><small>{account ? <>Аккаунт найден: <b>{account.username}</b>{account.premium_lifetime ? " · " + t("Бессрочный Premium") : account.is_premium ? (accountUntilDate ? ` · Premium до ${formatPremiumDate(account.premium_until)}, продлится после оплаты` : " · Premium продлится после оплаты") : ""}</> : "Подписка активируется именно на этот аккаунт после оплаты"}</small></label>
          <label className="premium-field"><span>Email для чека{paymentMethod === "lava" && selected !== "ONE_TIME" ? " и управления подпиской" : ""}</span><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /><small>{paymentMethod !== "lava" || selected === "ONE_TIME" ? "На эту почту придёт чек об оплате. За 3 дня до окончания срока WYX_premium напомнит о продлении." : "На эту почту lava.top пришлёт чек и ссылку для отмены автопродления."}</small></label>
          {availableMethods.length > 0 && (
            <div className="premium-field">
              <span>{isRu ? "Способ оплаты" : appLang === "ko" ? "결제 수단" : "Payment method"}</span>
              <div className="premium-methods" role="radiogroup" aria-label="Payment method">
                {availableMethods.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="premium-method"
                    aria-pressed={paymentMethod === m.id}
                    onClick={() => setPaymentMethod(m.id)}
                  >
                    <span className="premium-method-top">
                      <span>{m.label}</span>
                      <span className="premium-method-tag">{m.provider === "yookassa" ? "ЮKassa" : isRu ? "Карты / PayPal" : "Cards / PayPal"}</span>
                    </span>
                    <small>{m.sub}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
          {error && <p className="premium-error" role="alert">{error}</p>}
          {orderId && <div className="premium-pending"><span>{isRu ? "Счёт открыт в платёжном сервисе. После оплаты проверьте статус." : appLang === "ko" ? "결제 창이 열렸습니다. 결제 후 상태를 확인하세요." : "Checkout opened. Check payment status once completed."}</span><button type="button" disabled={checking} onClick={() => void checkOrder()}>{checking ? (isRu ? "Проверяем…" : "…") : (isRu ? "Проверить оплату" : appLang === "ko" ? "결제 확인" : "Check payment")}</button></div>}
          <button type="button" className="premium-cta" disabled={busy || account?.premium_lifetime || !plans?.enabled || !availableMethods.length} onClick={() => void checkout()}>{busy ? <Loader2 className="animate-spin" size={21} /> : paymentMethod === "sbp" ? "Оплатить через СБП" : paymentMethod === "tpay" ? "Оплатить через T-Pay" : isRu ? "Оплатить картой / PayPal" : appLang === "ko" ? "카드 / PayPal로 결제" : "Pay with Card / PayPal"}</button>
          {!loading && !plans?.enabled && <p className="premium-error">{isRu ? "Оплата временно недоступна" : appLang === "ko" ? "결제를 일시적으로 사용할 수 없습니다" : "Payments are temporarily unavailable"}</p>}
          <p className="premium-legal">{isRu ? <>Оплата обрабатывается через защищённый шлюз {paymentMethod === "lava" ? "lava.top (зарубежные карты и PayPal)" : "ЮKassa (СБП / T-Pay)"}. Нажимая кнопку, вы соглашаетесь с <a href="/terms">правилами сервиса</a> и <a href="/privacy">политикой конфиденциальности</a>.</> : appLang === "ko" ? <>결제는 보안 게이트웨이 lava.top(해외 카드 및 PayPal)을 통해 처리됩니다. 계속하면 <a href="/terms?lang=ko">이용약관</a> 및 <a href="/privacy?lang=ko">개인정보 처리방침</a>에 동의하게 됩니다.</> : <>Payments are processed securely via lava.top (international cards &amp; PayPal). By continuing, you agree to the <a href="/terms?lang=en">Terms of Service</a> and <a href="/privacy?lang=en">Privacy Policy</a>.</>}</p>
        </>}
      </div>
    </section>
  </main>;
}
