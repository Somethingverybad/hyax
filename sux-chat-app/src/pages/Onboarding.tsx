import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Check, Gift } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Aura, AURA_SWATCHES, DEFAULT_AURA } from "@/components/Aura";
import Identicon from "@/components/Identicon";
import { BUILTIN_THEMES, setTheme, useTheme } from "@/lib/theme";
import { getLang, setLang, LANGS, LANG_NAMES, useT } from "@/lib/i18n";
import { applyPendingAura, markOnboardedOnServer, setPendingAura } from "@/lib/onboarding";
import { emailPromptOff, emailPromptWanted, markEmailPromptShown } from "@/lib/emailPrompt";
import EmailBindForm from "@/components/EmailBindForm";
import { api, type Profile } from "@/api/client";
import { readCache } from "@/lib/session-cache";
import logo from "@/assets/logo.png";

/**
 * Онбординг показывается один раз сразу после регистрации нового аккаунта.
 * Флаг прохождения сохраняется на сервере (Profile.onboarding_done) и локально,
 * поэтому при последующих входах на любом устройстве онбординг больше не всплывает.
 */
const Onboarding = () => {
  const navigate = useNavigate();
  const t = useT();
  const theme = useTheme();
  const [params] = useSearchParams();
  const nextRaw = params.get("next") || "";
  const after = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/chat";
  const initialInvitedBy = (params.get("invited_by") || "").trim();

  const [step, setStep] = useState(0);
  const [aura, setAura] = useState<string>("");
  const [me, setMe] = useState<Profile | null>(() => readCache<Profile>("user"));
  const [invitedBy, setInvitedBy] = useState<string>(initialInvitedBy);
  const [refInput, setRefInput] = useState("");
  const [claimingRef, setClaimingRef] = useState(false);

  useEffect(() => {
    if (!localStorage.getItem("access_token")) { navigate("/auth", { replace: true }); return; }
    // Сразу фиксируем на сервере, что онбординг был показан этому аккаунту,
    // чтобы даже при закрытии приложения он повторно не открывался.
    void api.getProfile().then((p) => {
      setMe(p);
      void markOnboardedOnServer(p.id);
    }).catch(() => {
      void markOnboardedOnServer();
    });
    if (!initialInvitedBy) {
      api.myReferrals().then((r) => {
        if (r.invited_by?.username) setInvitedBy(r.invited_by.username);
      }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const withEmail = emailPromptWanted(me) || step === 3;
  const last = withEmail ? 3 : 2;
  useEffect(() => { if (step === 3) markEmailPromptShown(); }, [step]);

  const finish = () => {
    void markOnboardedOnServer(me?.id);
    void applyPendingAura();
    navigate(after, { replace: true });
  };
  const next = () => { if (step >= last) finish(); else setStep(step + 1); };

  const submitManualRef = async () => {
    const val = refInput.trim();
    if (!val || claimingRef) return;
    setClaimingRef(true);
    try {
      const res = await api.claimReferral(val);
      if (res.inviter?.username) {
        setInvitedBy(res.inviter.username);
        toast.success(t("Приглашение от @{name} учтено!", { name: res.inviter.username }));
      }
    } catch (e: any) {
      toast.error(e?.message || t("Не удалось привязать приглашение"));
    } finally {
      setClaimingRef(false);
    }
  };

  const titles = [t("Выберите язык"), t("Выберите тему"), t("Выберите ауру"), t("Почта для восстановления")];
  const hints = [
    t("Язык интерфейса. Поменять можно в профиле."),
    t("Как выглядит приложение. Темы можно менять и устанавливать чужие."),
    t("Цвет ауры видят собеседники, пока вы в сети."),
    t("Если забудете пароль, код для входа придёт на эту почту. Это необязательно — привязать её можно и позже: Профиль → Конфиденциальность → Почта для восстановления."),
  ];

  return (
    <div className="h-screen flex flex-col bg-background pad-safe-top">
      <div className="flex items-center justify-between px-4 pt-3">
        <div className="flex gap-1.5">{Array.from({ length: last + 1 }, (_, i) => <span key={i} className={`h-1.5 w-6 rounded-full ${i <= step ? "bg-primary" : "bg-surface-4"}`} />)}</div>
        <button type="button" onClick={next} className="text-small text-subtle px-2 py-1">{t("Пропустить")}</button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-6 max-w-md w-full mx-auto">
        {step === 0 && <img src={logo} alt="" className="w-16 h-16 mx-auto mb-4" />}
        <h1 className="text-h1 text-center">{titles[step]}</h1>
        <p className="text-small text-subtle text-center mt-2 mb-6">{hints[step]}</p>

        {step === 0 && (
          <div className="space-y-4">
            <div className="space-y-2">
              {LANGS.map((l) => (
                <button key={l} type="button" onClick={() => setLang(l)}
                  className={`w-full h-14 rounded-lg border text-body flex items-center justify-between px-4 ${getLang() === l ? "border-primary bg-primary/10" : "border-border bg-surface-2"}`}>
                  <span>{LANG_NAMES[l]}</span>{getLang() === l && <Check className="w-5 h-5 text-primary" />}
                </button>
              ))}
            </div>

            {invitedBy ? (
              <div className="rounded-lg bg-primary/10 border border-primary/25 px-3.5 py-2.5 flex items-center gap-2 text-small">
                <Gift className="w-4 h-4 text-primary shrink-0" />
                <span>
                  {t("Тебя пригласил")} <strong className="text-primary">@{invitedBy}</strong>
                </span>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-surface-2 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-caption text-subtle">
                  <Gift className="w-3.5 h-3.5 text-primary shrink-0" />
                  <span>{t("Пригласил друг? Укажите его @ник — ему начислится +500 вайба")}</span>
                </div>
                <div className="flex gap-2">
                  <Input
                    type="text"
                    placeholder="@username"
                    value={refInput}
                    onChange={(e) => setRefInput(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="h-10 bg-background text-small flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!refInput.trim() || claimingRef}
                    onClick={() => void submitManualRef()}
                    className="h-10 px-3.5 shrink-0"
                  >
                    {claimingRef ? "…" : t("Ок")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-2">
            {BUILTIN_THEMES.map((th) => (
              <button key={th.id} type="button" onClick={() => setTheme(th, false)}
                className={`w-full h-16 rounded-lg border flex items-center gap-3 px-3 ${theme.id === th.id ? "border-primary bg-primary/10" : "border-border bg-surface-2"}`}>
                <span className="w-10 h-10 rounded-md border border-border overflow-hidden grid grid-cols-2" aria-hidden>
                  <span style={{ background: th.colors.background }} /><span style={{ background: th.colors.primary }} />
                  <span style={{ background: th.colors.surface2 }} /><span style={{ background: th.colors.foreground }} />
                </span>
                <span className="text-body flex-1 text-left">{t(th.name)}</span>
                {theme.id === th.id && <Check className="w-5 h-5 text-primary" />}
              </button>
            ))}
          </div>
        )}

        {step === 3 && <EmailBindForm autoFocus onBound={finish} />}

        {step === 2 && (
          <div className="space-y-5">
            <div className="flex justify-center py-2">
              <Aura active owner={{ aura_color: aura || DEFAULT_AURA, aura_text: "" }} size={104}>
                <Identicon id="onboarding" className="w-[104px] h-[104px] rounded-lg" />
              </Aura>
            </div>
            <div className="grid grid-cols-6 gap-3 justify-items-center">
              {AURA_SWATCHES.map((c) => (
                <button key={c} type="button" aria-label={c} onClick={() => { setAura(c); setPendingAura(c); }}
                  className={`w-10 h-10 rounded-full border-2 ${aura === c ? "border-foreground scale-110" : "border-transparent"}`} style={{ background: c }} />
              ))}
            </div>
          </div>
        )}
      </div>
      {step === 3 ? (
        <div className="pad-safe-bottom relative z-10 bg-background">
          <div className="px-5 pb-4 max-w-md w-full mx-auto flex gap-2">
            <Button type="button" variant="ghost" className="flex-1 h-11 font-medium" onClick={finish}>{t("Позже")}</Button>
            <Button type="button" variant="ghost" className="flex-1 h-11 text-subtle" onClick={() => { void emailPromptOff(me); finish(); }}>{t("Больше не показывать")}</Button>
          </div>
        </div>
      ) : (
        <div className="pad-safe-bottom relative z-10 bg-background">
          <div className="px-5 pb-4 max-w-md w-full mx-auto">
            <Button type="button" className="w-full h-12" onClick={next}>{step >= last ? t("Готово") : t("Далее")}</Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Onboarding;
