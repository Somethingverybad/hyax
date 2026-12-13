import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Loader2, X } from "lucide-react";
import { api, type PremiumAccount, type PremiumPlan, type PremiumPlans } from "@/api/client";
import { useSwipeBack } from "@/hooks/use-swipe-back";
import { readCache } from "@/lib/session-cache";
import { getLang } from "@/lib/i18n";
import { openExternal } from "@/lib/linkify";
import "./ProfilePremium.css";

const ORDER_KEY = "wyx-premium-pending-order";
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const periodName = (months: number) => months === 12 ? "1 год" : `${months} ${months === 1 ? "месяц" : months < 5 ? "месяца" : "месяцев"}`;

export default function ProfilePremium() {
  const navigate = useNavigate();
  const goBack = useCallback(() => navigate(-1), [navigate]);
  useSwipeBack(goBack);
  const [searchParams] = useSearchParams();
  const toUser = searchParams.get("to") || "";
  const cached = readCache<{ username?: string; email?: string }>("user");
  const [plans, setPlans] = useState<PremiumPlans | null>(null);
  const [selected, setSelected] = useState("MONTHLY");
  const [currency, setCurrency] = useState(() => (getLang() === "ru" ? "RUB" : "USD"));
  const [username, setUsername] = useState(toUser || cached?.username || "");
  useEffect(() => {
    if (toUser) setUsername(toUser);
  }, [toUser]);
  const [email, setEmail] = useState(cached?.email || "");
  const [account, setAccount] = useState<PremiumAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [orderId, setOrderId] = useState(() => sessionStorage.getItem(ORDER_KEY) || "");
  const [paid, setPaid] = useState(false);

  useEffect(() => {
    api.getPremiumPlans().then(setPlans).catch((e) => setError(e.message || "Не удалось загрузить тарифы"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const name = username.trim();
    setAccount(null);
    if (name.length < 2) return;
    let live = true;
    const timer = window.setTimeout(() => {
      api.lookupPremiumAccount(name).then((value) => { if (live) setAccount(value); }).catch(() => { if (live) setAccount(null); });
    }, 450);
    return () => { live = false; window.clearTimeout(timer); };
  }, [username]);

  const checkOrder = async (id = orderId) => {
    if (!id || checking) return;
    setChecking(true);
    try {
      const order = await api.getPremiumOrder(id);
      if (order.status === "paid") {
        setPaid(true);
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
      const verified = account?.username.toLowerCase() === name.toLowerCase() ? account : await api.lookupPremiumAccount(name);
      setAccount(verified);
      const result = await api.createPremiumCheckout({ username: verified.username, email: email.trim(), periodicity: selected, currency, lang: getLang() });
      const url = new URL(result.payment_url);
      if (url.protocol !== "https:") throw new Error("Платёжный сервис вернул неверную ссылку");
      sessionStorage.setItem(ORDER_KEY, result.order_id);
      setOrderId(result.order_id);
      openExternal(url.href);
    } catch (e: any) { setError(e?.message || "Не удалось перейти к оплате"); }
    finally { setBusy(false); }
  };

  return <main className="premium-page">
    <div className="premium-topbar">
      <button type="button" onClick={() => navigate(-1)} aria-label="Назад"><ArrowLeft size={21} /></button>
      <span>WYX Premium</span>
      <button type="button" onClick={() => navigate("/profile")} aria-label="Закрыть"><X size={21} /></button>
    </div>
    <section className="premium-panel">
      <div className="premium-ripples" aria-hidden="true" />
      <div className="premium-content">
        {paid ? <div className="premium-success"><div className="premium-success-icon"><Check size={36} /></div><h1>Premium активирован</h1><p>Подписка доступна аккаунту, указанному при оплате.</p><button type="button" onClick={() => navigate("/profile")}>В профиль <ArrowRight size={19} /></button></div> : <>
          <header className="premium-heading"><div><span className="premium-eyebrow">WYX PREMIUM</span><h1>Подписка Premium</h1><p>Выберите период и аккаунт для активации</p></div><div className="premium-currency" aria-label="Валюта оплаты">{(plans?.currencies || ["RUB", "USD", "EUR"]).map((item) => <button key={item} type="button" aria-pressed={currency === item} onClick={() => setCurrency(item)}>{item === "RUB" ? "₽" : item === "USD" ? "$" : "€"} <span>{item}</span></button>)}</div></header>
          <div className="premium-label">Выберите период</div>
          {loading ? <div className="premium-loading"><Loader2 className="animate-spin" /> Загружаем тарифы…</div> : <div className="premium-plans">{plans?.plans.map((plan: PremiumPlan) => <button key={plan.periodicity} type="button" className="premium-plan" aria-pressed={selected === plan.periodicity} onClick={() => setSelected(plan.periodicity)}><span className="premium-plan-months">{periodName(plan.months)}{plan.periodicity === "ONE_TIME" ? " · разово" : ""}</span>{plan.badge && <span className="premium-badge">{plan.badge}{plan.months === 12 ? " · выгодно" : ""}</span>}<strong>{plan.rub} ₽</strong><small>{plan.periodicity === "ONE_TIME" ? "Один платёж" : `${Math.round(plan.rub / plan.months)} ₽ в месяц`}</small></button>)}</div>}
          {currency !== "RUB" && <p className="premium-note">Цены указаны в рублях. Итоговую сумму в {currency} покажет платёжный сервис.</p>}
          <label className="premium-field"><span>Ваш ник или логин в WYX</span><input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Например, knopech" /><small>{account ? <>Аккаунт найден: <b>{account.username}</b>{account.is_premium ? " · Premium продлится после оплаты" : ""}</> : "Подписка активируется именно на этот аккаунт после оплаты"}</small></label>
          <label className="premium-field"><span>Email для чека{selected === "ONE_TIME" ? "" : " и управления подпиской"}</span><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /><small>{selected === "ONE_TIME" ? "На эту почту lava.top пришлёт чек. За 3 дня до окончания срока WYX_premium напомнит о продлении." : "На эту почту lava.top пришлёт чек и ссылку для отмены автопродления."}</small></label>
          {error && <p className="premium-error" role="alert">{error}</p>}
          {orderId && <div className="premium-pending"><span>Счёт открыт в платёжном сервисе. После оплаты проверьте статус.</span><button type="button" disabled={checking} onClick={() => void checkOrder()}>{checking ? "Проверяем…" : "Проверить оплату"}</button></div>}
          <button type="button" className="premium-cta" disabled={busy || !plans?.enabled} onClick={() => void checkout()}>{busy ? <Loader2 className="animate-spin" size={21} /> : "Перейти к оплате"}</button>
          {!loading && !plans?.enabled && <p className="premium-error">Оплата временно недоступна</p>}
          <p className="premium-legal">Оплата обрабатывается через защищённый шлюз lava.top. Нажимая кнопку, вы соглашаетесь с <a href="/terms">правилами сервиса</a> и <a href="/privacy">политикой конфиденциальности</a>.</p>
        </>}
      </div>
    </section>
  </main>;
}
