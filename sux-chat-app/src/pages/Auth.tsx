import { t } from "@/lib/i18n";
import { useState, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Gift, User as UserIcon, X } from "lucide-react";
import logo from "@/assets/logo.png";
import { api, type ReferralInviterBrief } from "@/api/client";
import Identicon from "@/components/Identicon";
import { LegalView, type LegalKind } from "./Legal";
import AuthQuote from "@/components/AuthQuote";
import SuprematistBackdrop from "@/components/SuprematistBackdrop";
import ForgotPassword from "@/components/ForgotPassword";
import {
  applyPendingAura,
  clearPendingReferral,
  getPendingReferral,
  markOnboarded,
  setPendingReferral,
} from "@/lib/onboarding";
import { resetEmailPromptForLogin } from "@/lib/emailPrompt";
import { activateSignedInAccount, activeAccountId, canAddAccount, listAccounts } from "@/lib/accounts";

const Auth = () => {
  const [params] = useSearchParams();
  const urlRef = (params.get("ref") || "").trim();
  const urlRegister = params.get("mode") === "register" || Boolean(urlRef);

  const [isLogin, setIsLogin] = useState(!urlRegister);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [legal, setLegal] = useState<LegalKind | null>(null);
  const [forgot, setForgot] = useState(false);
  const [step, setStep] = useState<0 | 1>(0);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  // Реферальное приглашение (прямая ссылка, серверный Deferred Deep Link или ручной ввод @ника).
  const [detectedInviter, setDetectedInviter] = useState<ReferralInviterBrief | null>(null);
  const [manualRefOpen, setManualRefOpen] = useState(false);
  const [manualRef, setManualRef] = useState("");
  const [clearedAutoRef, setClearedAutoRef] = useState(false);

  useEffect(() => {
    if (urlRef) setPendingReferral(urlRef);
  }, [urlRef]);

  useEffect(() => {
    if (isLogin) return;
    let alive = true;
    const hint = urlRef || getPendingReferral();
    api.detectReferral(hint || undefined).then((res) => {
      if (!alive) return;
      if (res.inviter && !clearedAutoRef) {
        setDetectedInviter(res.inviter);
      } else if (hint && !manualRef) {
        setManualRef(hint);
        setManualRefOpen(true);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [isLogin, urlRef, clearedAutoRef]);

  const goToPassword = () => {
    if (!username.trim()) {
      toast.error(t("Введите логин"));
      return;
    }
    setStep(1);
    setTimeout(() => passwordRef.current?.focus(), 260);
  };

  const goBack = () => {
    setStep(0);
    setTimeout(() => usernameRef.current?.focus(), 260);
  };
  const navigate = useNavigate();

  const isAddMode = params.get("add") === "1" && listAccounts().length > 0 && canAddAccount();
  const [checking, setChecking] = useState(!isAddMode && !!localStorage.getItem("access_token"));
  const nextRaw = params.get("next") || "";
  const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/chat";

  useEffect(() => {
    if (!checking) return;
    const checkAuth = async () => {
      try {
        const profile = await api.getProfile();
        if (profile?.id) {
          markOnboarded();
          navigate(next, { replace: true });
          return;
        }
      } catch {
        localStorage.removeItem("access_token");
        localStorage.removeItem("refresh_token");
      }
      setChecking(false);
    };
    checkAuth();
  }, [checking, navigate, next]);

  if (checking) {
    return <div className="min-h-screen bg-background" />;
  }

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const name = username.trim();
      let tokens: { access: string; refresh: string };
      let invitedBy: string | null = null;
      if (isLogin) {
        tokens = await api.loginRaw(name, password);
      } else {
        let refArg: string | undefined;
        if (manualRef.trim()) {
          refArg = manualRef.trim();
        } else if (detectedInviter?.username) {
          refArg = detectedInviter.username;
        } else if (clearedAutoRef) {
          refArg = "";
        } else {
          const pending = urlRef || getPendingReferral();
          refArg = pending || undefined;
        }
        const reg = await api.register(name, password, agreed, refArg);
        const failed = (reg as { error?: string }).error;
        if (failed) throw new Error(failed);
        invitedBy = reg.invited_by || null;
        clearPendingReferral();
        tokens = await api.loginRaw(name, password);
      }

      const prevActive = activeAccountId();
      let profile: any = null;
      try {
        profile = await api.getCurrentUserWithToken(tokens.access);
      } catch {
        if (!isAddMode) {
          localStorage.setItem("access_token", tokens.access);
          localStorage.setItem("refresh_token", tokens.refresh);
        } else {
          throw new Error(t("Не удалось загрузить профиль аккаунта"));
        }
      }

      if (profile?.id) {
        const { alreadyExisted } = await activateSignedInAccount(profile, tokens);
        if (isAddMode) {
          if (isLogin) markOnboarded();
          toast.success(
            alreadyExisted
              ? t("Переключено на {name}", { name: profile.username })
              : t("Аккаунт {name} добавлен", { name: profile.username }),
          );
          resetEmailPromptForLogin();
          if (prevActive === profile.id) {
            navigate(isLogin ? "/chat" : `/onboarding?next=${encodeURIComponent("/chat")}${invitedBy ? `&invited_by=${encodeURIComponent(invitedBy)}` : ""}`, { replace: true });
          }
          return;
        }
      }

      toast.success(t("Ого! Заработало"));
      await applyPendingAura();
      resetEmailPromptForLogin();

      // Онбординг показывается ТОЛЬКО один раз сразу после регистрации нового аккаунта.
      // При обычном входе существующего пользователя никогда повторно его не показываем.
      if (isLogin) {
        markOnboarded();
        navigate(next, { replace: true });
      } else {
        const q = new URLSearchParams({ next });
        if (invitedBy) q.set("invited_by", invitedBy);
        navigate(`/onboarding?${q.toString()}`, { replace: true });
      }
    } catch (error: any) {
      let text = error?.message || t("Произошла ошибка");
      try {
        const body = JSON.parse(error?.fullResponse || "{}");
        text = body.detail || body.error || Object.values(body)?.[0] || text;
      } catch {
        // тело не JSON — оставляем исходное сообщение
      }
      toast.error(t(String(text)));
    } finally {
      setLoading(false);
    }
  };

  const referralControls = !isLogin && (
    <div className="pt-0.5">
      {detectedInviter && !manualRefOpen ? (
        <div className="rounded-lg bg-primary/10 border border-primary/25 px-3 py-2 flex items-center gap-2.5 text-small">
          <Identicon id={detectedInviter.id} avatarUrl={detectedInviter.avatar_url} className="w-6 h-6 rounded-full shrink-0" />
          <span className="flex-1 min-w-0 truncate text-foreground">
            {t("Тебя пригласил")} <strong className="text-primary">@{detectedInviter.username}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              setDetectedInviter(null);
              setClearedAutoRef(true);
              clearPendingReferral();
            }}
            className="p-1 text-subtle hover:text-foreground shrink-0"
            aria-label={t("Убрать приглашение")}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : manualRefOpen ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="ref-input" className="text-caption text-subtle">
              {t("Кто пригласил (@ник или код, необязательно)")}
            </Label>
            <button
              type="button"
              onClick={() => { setManualRef(""); setManualRefOpen(false); }}
              className="text-caption text-subtle hover:text-foreground"
            >
              {t("Скрыть")}
            </button>
          </div>
          <Input
            id="ref-input"
            type="text"
            placeholder="@username"
            value={manualRef}
            onChange={(e) => setManualRef(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-10 bg-surface-1 rounded-md text-small placeholder:text-subtle"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setManualRefOpen(true)}
          className="inline-flex items-center gap-1.5 text-caption text-subtle hover:text-primary transition-colors"
        >
          <Gift className="w-3.5 h-3.5 text-primary" />
          <span>{t("Пригласил друг? Указать @ник")}</span>
        </button>
      )}
    </div>
  );

  return (
    <div
      className="min-h-screen overflow-y-auto flex items-start justify-center bg-background px-4 py-3"
      style={{ paddingTop: "calc(var(--sat) + 2vh)" }}
    >
      <Card className="auth-card relative w-full max-w-md p-5 md:p-7 overflow-hidden rounded-[18px]">
        <SuprematistBackdrop />
        <div className="relative flex items-start justify-between">
          {isAddMode ? (
            <button
              type="button"
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/chat", { replace: true }))}
              className="inline-flex items-center gap-1.5 text-small font-medium text-subtle hover:text-foreground active:opacity-60 py-1 pr-2"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t("Отмена")}</span>
            </button>
          ) : <span />}
          <div className="text-right text-[11px] leading-[1.45] font-semibold tracking-[0.12em] text-foreground/80">
            {t("ЛЮДИ.")}<br />{t("СООБЩЕНИЯ.")}<br />{t("БЛИЖЕ.")}
            <span className="mt-1.5 ml-auto block w-10 h-[2px] bg-foreground/70" />
          </div>
        </div>

        <div className="relative flex flex-col items-center mb-4 md:mb-6 -mt-6">
          <img
            src={logo}
            alt="WYX"
            className="w-20 h-20 md:w-24 md:h-24 mb-3 rounded-[14px] select-none pointer-events-none"
            draggable={false}
          />

          <div className="text-center mb-2 md:mb-3">
            <h1 className="text-[34px] md:text-[38px] font-extrabold text-foreground leading-none tracking-tight">WYX</h1>
            <p className="text-caption text-subtle mt-1.5 tracking-[0.22em] uppercase">{t("народный мессенджер")}</p>
            <span className="mt-2.5 mx-auto block w-9 h-[3px] rounded-full bg-foreground/80" />
          </div>

          {isAddMode ? (
            <p className="text-subtle text-center mt-1.5 mb-2 text-small">
              {isLogin ? t("Добавить ещё один аккаунт на это устройство") : t("Создать дополнительный аккаунт")}
            </p>
          ) : isLogin ? (
            <AuthQuote className="text-subtle mt-1.5 mb-2 text-small" />
          ) : (
            <p className="text-subtle text-center mt-1.5 mb-2 text-small">{t("ВЫ КТО ТАКИЕ? Я ВАС ЗВАЛ! ЗАХОДИТЕ!")}</p>
          )}
        </div>

        <form onSubmit={handleAuth} className="relative">
          <div className="overflow-hidden">
            <div
              className="flex transition-transform duration-300 ease-out"
              style={{ transform: `translateX(-${step * 100}%)` }}
            >
              {/* Шаг 1: логин */}
              <div className="w-full shrink-0 space-y-4 px-0.5">
                <div className="space-y-2">
                  <Label htmlFor="username" className="text-small font-normal text-subtle">
                    {isLogin ? t("Логин") : t("Имя пользователя")}
                  </Label>
                  <div className="relative">
                    <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-subtle pointer-events-none" />
                    <Input
                      id="username"
                      ref={usernameRef}
                      type="text"
                      placeholder="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      tabIndex={step === 0 ? 0 : -1}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          goToPassword();
                        }
                      }}
                      className="h-13 pl-10 pr-10 bg-surface-1 rounded-md text-body placeholder:text-subtle focus:border-amber focus-visible:ring-0 transition-colors"
                    />
                    {username && (
                      <button
                        type="button"
                        onClick={() => { setUsername(""); usernameRef.current?.focus(); }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-subtle active:opacity-60"
                        aria-label={t("Очистить")}
                        tabIndex={-1}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {referralControls}
                <Button
                  type="button"
                  onClick={goToPassword}
                  disabled={!username.trim()}
                  className="ui-btn w-full h-13 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 font-bold text-body tracking-[0.18em] uppercase disabled:opacity-40 flex items-center justify-between px-5"
                >
                  <span>{t("Далее")}</span>
                  <ArrowRight className="w-5 h-5" />
                </Button>
              </div>

              {/* Шаг 2: пароль */}
              <div className="w-full shrink-0 space-y-4 px-0.5">
                <button
                  type="button"
                  onClick={goBack}
                  className="flex items-center gap-1.5 text-sm text-muted-foreground"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span className="font-medium text-foreground">{username || "…"}</span>
                </button>
                <div className="space-y-2">
                  <Label htmlFor="password" className="text-small font-normal text-subtle">{t("Пароль")}</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      ref={passwordRef}
                      type={showPassword ? "text" : "password"}
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={isLogin ? "current-password" : "new-password"}
                      tabIndex={step === 1 ? 0 : -1}
                      className="h-12 pr-11 bg-surface-2 border-transparent rounded-md text-body placeholder:text-subtle focus:border-amber focus-visible:ring-0 transition-colors"
                    />
                    <button type="button" onClick={() => setShowPassword((v) => !v)} tabIndex={step === 1 ? 0 : -1}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-subtle active:text-foreground"
                      aria-label={showPassword ? t("Скрыть пароль") : t("Показать пароль")}>
                      {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                    </button>
                  </div>
                </div>
                {referralControls}
                {!isLogin && (
                  <label className="flex items-start gap-2.5 text-small text-subtle">
                    <input
                      type="checkbox"
                      className="mt-0.5 w-5 h-5 accent-primary shrink-0"
                      checked={agreed}
                      onChange={(e) => setAgreed(e.target.checked)}
                      tabIndex={step === 1 ? 0 : -1}
                    />
                    <span>
                      {t("Мне есть 17 лет, я принимаю")}{" "}
                      <a href="/terms" onClick={(e) => { e.preventDefault(); setLegal("terms"); }} className="text-primary underline">{t("правила")}</a>
                      {" "}{t("и")}{" "}
                      <a href="/privacy" onClick={(e) => { e.preventDefault(); setLegal("privacy"); }} className="text-primary underline">{t("политику конфиденциальности")}</a>.
                      {" "}{t("Нулевая терпимость к недопустимому контенту и оскорблениям: на сообщение или человека можно пожаловаться и заблокировать его, нарушителей удаляем в течение суток.")}
                    </span>
                  </label>
                )}
                <Button
                  type="submit"
                  className="w-full h-12 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-body disabled:opacity-40"
                  disabled={loading || !password || (!isLogin && !agreed)}
                >
                  {loading ? (
                    <div className="flex items-center gap-2">
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />{t("Загрузка...")}</div>
                  ) : isLogin ? (
                    t("Войти в WYX")
                  ) : (
                    t("Создать аккаунт")
                  )}
                </Button>
              </div>
            </div>
          </div>
        </form>

        <div className="relative mt-6 flex items-center justify-center gap-3">
          <span className="h-[2px] w-10 bg-foreground/70 shrink-0" />
          <button
            type="button"
            onClick={() => { setIsLogin(!isLogin); setStep(0); setPassword(""); }}
            className="text-body text-subtle"
          >
            {isLogin ? t("Нет аккаунта? ") : t("Уже есть аккаунт? ")}
            <span className="text-primary font-semibold underline underline-offset-4">{isLogin ? t("Зарегистрируйтесь") : t("Войдите")}</span>
          </button>
        </div>
        {isLogin && (
          <div className="mt-3 text-center">
            <button type="button" onClick={() => setForgot(true)} className="text-small text-subtle underline underline-offset-4">{t("Забыли пароль?")}</button>
          </div>
        )}
      </Card>
      {forgot && (
        <ForgotPassword
          initialLogin={username}
          onClose={() => setForgot(false)}
          onDone={(l) => { setForgot(false); setIsLogin(true); setUsername(l); setPassword(""); setStep(1); }}
        />
      )}
      {legal && (
        <div className="fixed inset-0 z-50 bg-background" role="dialog" aria-modal="true">
          <LegalView kind={legal} onClose={() => setLegal(null)} />
        </div>
      )}
    </div>
  );
};

export default Auth;
