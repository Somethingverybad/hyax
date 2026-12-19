import { useEffect, useState } from "react";
import { Check, Copy, Loader2, Mail, MailPlus, RefreshCw, Sparkles, Star, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type WyxMailMode, type WyxMailOverview } from "@/api/client";
import { writeClipboard } from "@/lib/clipboard";
import { confirmDialog } from "@/lib/confirm";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { patchCachedMailState, setMailMode, WYX_MAIL_MODE_LABELS } from "@/lib/wyxMail";
import { toast } from "sonner";

interface MailOnboardingModalProps {
  open: boolean;
  /** "onboarding" — приветственная модалка при первом входе; "settings" — настройки почты по шестерёнке. */
  variant: "onboarding" | "settings";
  overview: WyxMailOverview | null;
  username?: string;
  activeAlias?: string;
  onSelectAlias?: (alias: string) => void;
  onOpenCreateBox?: () => void;
  onMailboxesChanged?: () => void;
  onClose: () => void;
  onCompleted: (nextMode?: WyxMailMode) => void;
  onSyncRequested?: () => Promise<void> | void;
}

const MODE_DESCRIPTIONS: Record<WyxMailMode, string> = {
  settings: "Почта открывается только из Профиля → Почта @wyx.su",
  dock: "Отдельная вкладка с конвертом в нижнем или боковом меню",
  chats: "Переключатель «Чаты / Почта» прямо над списком чатов",
  both: "И вкладка в доке, и переключатель сверху списка чатов",
};

export default function MailOnboardingModal({
  open,
  variant,
  overview,
  username,
  activeAlias,
  onSelectAlias,
  onOpenCreateBox,
  onMailboxesChanged,
  onClose,
  onCompleted,
  onSyncRequested,
}: MailOnboardingModalProps) {
  const hasMailbox = !!overview?.has_mailbox;
  const exactBoxes = (overview?.mailboxes || []).filter((b) => !b.is_catch_all);
  const editingBox =
    exactBoxes.find((b) => activeAlias && b.address.toLowerCase() === activeAlias.toLowerCase()) ||
    exactBoxes.find((b) => b.is_default_from) ||
    exactBoxes[0] ||
    null;
  const suggestedLocal = overview?.suggested_local || (username || "").toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const suggestedAvailable = overview?.suggested_available ?? Boolean(suggestedLocal.length >= 2);

  const [nameChoice, setNameChoice] = useState<"nick" | "custom">(
    suggestedAvailable ? "nick" : "custom",
  );
  const [customLocal, setCustomLocal] = useState("");
  const [displayName, setDisplayName] = useState(editingBox?.display_name || overview?.display_name || username || "");
  const [mode, setMode] = useState<WyxMailMode>(overview?.mode || "settings");
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<{
    available: boolean;
    address: string;
    reason: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [boxBusyId, setBoxBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDisplayName(editingBox?.display_name || overview?.display_name || username || "");
    setMode(overview?.mode || "settings");
    if (!overview?.has_mailbox) {
      setNameChoice(overview?.suggested_available !== false && suggestedLocal.length >= 2 ? "nick" : "custom");
    }
  }, [open, editingBox?.id, editingBox?.display_name, overview?.has_mailbox, overview?.display_name, overview?.mode, overview?.suggested_available, suggestedLocal, username]);

  const effectiveLocal =
    nameChoice === "nick"
      ? suggestedLocal
      : customLocal.trim().toLowerCase().replace(/@wyx\.su$/i, "");

  useEffect(() => {
    if (!open || hasMailbox) return;
    if (nameChoice === "nick") {
      if (!suggestedLocal || suggestedLocal.length < 2) {
        setCheckResult({ available: false, address: "", reason: t("Никнейм слишком короткий для адреса") });
        return;
      }
      setCheckResult({
        available: suggestedAvailable,
        address: `${suggestedLocal}@wyx.su`,
        reason: suggestedAvailable ? "" : t("Этот адрес уже занят — выберите другое имя"),
      });
      return;
    }
    const clean = effectiveLocal;
    if (!clean) {
      setCheckResult(null);
      return;
    }
    if (clean.length < 2) {
      setCheckResult({ available: false, address: `${clean}@wyx.su`, reason: t("Минимум 2 символа") });
      return;
    }
    let cancelled = false;
    setChecking(true);
    const timer = window.setTimeout(() => {
      api
        .checkMailAddress(clean)
        .then((res) => {
          if (cancelled) return;
          setCheckResult({
            available: res.available,
            address: res.address || `${clean}@wyx.su`,
            reason: res.reason || "",
          });
        })
        .catch((err: Error) => {
          if (cancelled) return;
          setCheckResult({
            available: false,
            address: `${clean}@wyx.su`,
            reason: err.message || t("Не удалось проверить адрес"),
          });
        })
        .finally(() => {
          if (!cancelled) setChecking(false);
        });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, hasMailbox, nameChoice, effectiveLocal, suggestedLocal, suggestedAvailable]);

  const copyAddress = async (addr: string) => {
    if (!addr) return;
    const ok = await writeClipboard(addr);
    if (ok) toast.success(t("Адрес скопирован"));
    else toast.error(t("Не удалось скопировать адрес"));
  };

  const handleSave = async () => {
    if (submitting) return;
    if (!hasMailbox) {
      if (!effectiveLocal || effectiveLocal.length < 2) {
        toast.error(t("Введите имя почтового ящика"));
        return;
      }
      if (checkResult && !checkResult.available) {
        toast.error(checkResult.reason || t("Этот адрес недоступен"));
        return;
      }
    }

    setSubmitting(true);
    try {
      if (variant === "onboarding" || !hasMailbox) {
        const res = await api.setupMail({
          local_part: hasMailbox ? undefined : effectiveLocal,
          display_name: displayName.trim(),
          mode,
        });
        patchCachedMailState({
          has_wyx_mail: true,
          wyx_mail_address: res.address,
          wyx_mail_onboarded: true,
          wyx_mail_mode: res.mode,
        });
        await setMailMode(res.mode);
        toast.success(
          res.created
            ? t("Почтовый ящик {addr} создан", { addr: res.address })
            : t("Почта @wyx.su готова к работе"),
        );
        onCompleted(res.mode);
      } else {
        await api.mailAction({
          action: "set_name",
          display_name: displayName.trim(),
          mailbox_id: editingBox?.id,
        });
        await setMailMode(mode);
        toast.success(t("Настройки почты сохранены"));
        onCompleted(mode);
      }
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось сохранить настройки почты"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSync = async () => {
    if (syncing || !onSyncRequested) return;
    setSyncing(true);
    try {
      await onSyncRequested();
    } finally {
      setSyncing(false);
    }
  };

  const currentAddress = overview?.default_from || "";

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="bg-card border-border max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <span className="w-8 h-8 rounded-xl bg-primary/15 text-primary inline-flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </span>
            {variant === "onboarding" ? t("Личная почта @wyx.su") : t("Настройки почты @wyx.su")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          {variant === "onboarding" && (
            <div className="rounded-xl bg-surface-2 border border-border p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-small font-semibold text-foreground">
                <Sparkles className="w-4 h-4 text-primary shrink-0" />
                {t("Полноценная почта прямо внутри WYX")}
              </div>
              <p className="text-caption text-subtle leading-relaxed">
                {t("Принимайте письма и коды подтверждения с любых сервисов, отправляйте ответы и файлы и группируйте переписку по почтовым адресам.")}
              </p>
            </div>
          )}

          {hasMailbox ? (
            exactBoxes.length > 1 || overview?.can_multi_mailbox ? (
              <div className="rounded-xl bg-surface-2 border border-border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-small font-semibold text-foreground">
                    {t("Мои ящики @wyx.su")} ({exactBoxes.length})
                  </span>
                  {overview?.can_create_mailbox && onOpenCreateBox && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        onClose();
                        onOpenCreateBox();
                      }}
                      className="h-7 px-2.5 text-caption gap-1"
                    >
                      <MailPlus className="w-3.5 h-3.5" />
                      {t("Добавить")}
                    </Button>
                  )}
                </div>

                <div className="max-h-48 overflow-y-auto divide-y divide-border/60 -mx-1 px-1">
                  {exactBoxes.map((mb) => {
                    const isActive = activeAlias?.toLowerCase() === mb.address.toLowerCase();
                    return (
                      <div key={mb.id} className="py-2 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectAlias?.(mb.address.toLowerCase());
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5 text-small font-medium text-foreground truncate">
                            <span className={cn("truncate", isActive && "text-primary font-semibold")}>
                              {mb.address}
                            </span>
                            {mb.is_default_from && (
                              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                                {t("Основной")}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-subtle truncate">{mb.display_name}</div>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          {!mb.is_default_from && (
                            <button
                              type="button"
                              disabled={boxBusyId === mb.id}
                              onClick={async () => {
                                setBoxBusyId(mb.id);
                                try {
                                  const r = await api.mailAction({
                                    action: "set_default_mailbox",
                                    mailbox_id: mb.id,
                                  });
                                  if (r.default_from) {
                                    patchCachedMailState({ wyx_mail_address: r.default_from });
                                  }
                                  toast.success(t("Основной ящик: {addr}", { addr: mb.address }));
                                  onMailboxesChanged?.();
                                } catch (err) {
                                  toast.error((err as Error).message || t("Ошибка"));
                                } finally {
                                  setBoxBusyId(null);
                                }
                              }}
                              className="w-7 h-7 rounded-md flex items-center justify-center text-subtle hover:text-amber-400 hover:bg-surface-3"
                              title={t("Сделать основным")}
                            >
                              <Star className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void copyAddress(mb.address)}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-subtle hover:text-foreground hover:bg-surface-3"
                            title={t("Скопировать адрес")}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          {exactBoxes.length > 1 && (
                            <button
                              type="button"
                              disabled={boxBusyId === mb.id}
                              onClick={async () => {
                                const ok = await confirmDialog({
                                  title: t("Удалить ящик {addr}?", { addr: mb.address }),
                                  description: t("Письма этого ящика сохранятся в общей истории."),
                                  confirmText: t("Удалить"),
                                  destructive: true,
                                });
                                if (!ok) return;
                                setBoxBusyId(mb.id);
                                try {
                                  const r = await api.mailAction({
                                    action: "delete_mailbox",
                                    mailbox_id: mb.id,
                                  });
                                  if (r.default_from) {
                                    patchCachedMailState({ wyx_mail_address: r.default_from });
                                  }
                                  if (isActive) onSelectAlias?.("");
                                  toast.success(t("Ящик {addr} удалён", { addr: mb.address }));
                                  onMailboxesChanged?.();
                                } catch (err) {
                                  toast.error((err as Error).message || t("Не удалось удалить ящик"));
                                } finally {
                                  setBoxBusyId(null);
                                }
                              }}
                              className="w-7 h-7 rounded-md flex items-center justify-center text-subtle hover:text-destructive hover:bg-surface-3"
                              title={t("Удалить ящик")}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {overview?.has_catch_all && (
                  <div className="text-caption text-primary pt-1 border-t border-border/50">
                    {t("Включён приём на любые адреса *@wyx.su (catch-all)")}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-surface-2 border border-border p-3.5 space-y-2">
                <div className="text-caption text-subtle">{t("Ваш почтовый адрес")}</div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-body text-foreground truncate">{currentAddress}</div>
                    {overview?.has_catch_all && (
                      <div className="text-caption text-primary mt-0.5">
                        {t("Включён приём на любые адреса *@wyx.su")}
                      </div>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void copyAddress(currentAddress)}
                    className="shrink-0 gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {t("Копировать")}
                  </Button>
                </div>
              </div>
            )
          ) : (
            <div className="space-y-2.5">
              <div className="text-small font-medium text-foreground">{t("Выберите адрес ящика")}</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNameChoice("nick")}
                  className={cn(
                    "rounded-xl border p-2.5 text-left transition",
                    nameChoice === "nick"
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-surface-2 text-subtle hover:text-foreground",
                  )}
                >
                  <div className="text-small font-semibold">{t("С моим ником")}</div>
                  <div className="text-caption truncate opacity-85 mt-0.5">
                    {suggestedLocal ? `${suggestedLocal}@wyx.su` : "—"}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setNameChoice("custom")}
                  className={cn(
                    "rounded-xl border p-2.5 text-left transition",
                    nameChoice === "custom"
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-surface-2 text-subtle hover:text-foreground",
                  )}
                >
                  <div className="text-small font-semibold">{t("Другое имя")}</div>
                  <div className="text-caption truncate opacity-85 mt-0.5">name@wyx.su</div>
                </button>
              </div>

              {nameChoice === "custom" && (
                <div className="flex items-center rounded-lg border border-border bg-surface-2 px-3 h-10 focus-within:border-primary">
                  <input
                    value={customLocal}
                    onChange={(e) => setCustomLocal(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""))}
                    placeholder={t("имя.ящика")}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="flex-1 min-w-0 bg-transparent outline-none text-body text-foreground placeholder:text-subtle"
                  />
                  <span className="text-small text-subtle font-medium shrink-0 select-none">@wyx.su</span>
                </div>
              )}

              <div className="min-h-[20px] text-caption flex items-center gap-1.5">
                {checking ? (
                  <span className="text-subtle inline-flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {t("Проверяем доступность…")}
                  </span>
                ) : checkResult ? (
                  checkResult.available ? (
                    <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 font-medium">
                      <Check className="w-3.5 h-3.5" />
                      {t("Свободен:")} {checkResult.address}
                    </span>
                  ) : (
                    <span className="text-destructive">{checkResult.reason || t("Адрес занят")}</span>
                  )
                ) : null}
              </div>

              <p className="text-caption text-subtle leading-snug">
                {t("Можно создать один почтовый ящик. При смене никнейма в WYX адрес вашего ящика не изменится.")}
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-small font-medium text-foreground block">
              {editingBox && exactBoxes.length > 1
                ? t("Имя отправителя ({addr})", { addr: editingBox.address })
                : t("Имя отправителя")}
            </label>
            <Input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={username || "WYX"}
              maxLength={80}
              className="bg-surface-2 border-border"
            />
          </div>

          <div className="space-y-2">
            <div className="text-small font-medium text-foreground">{t("Где показывать почту")}</div>
            <div className="space-y-1.5">
              {(["settings", "dock", "chats", "both"] as WyxMailMode[]).map((m) => {
                const active = mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={cn(
                      "w-full rounded-xl border px-3 py-2.5 text-left flex items-start gap-2.5 transition",
                      active
                        ? "border-primary bg-primary/10"
                        : "border-border bg-surface-2 hover:bg-surface-3",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0",
                        active ? "border-primary bg-primary text-primary-foreground" : "border-subtle",
                      )}
                    >
                      {active && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-small font-medium text-foreground">
                        {t(WYX_MAIL_MODE_LABELS[m])}
                      </span>
                      <span className="block text-caption text-subtle leading-snug mt-0.5">
                        {t(MODE_DESCRIPTIONS[m])}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-caption text-subtle">
              {t("Изменить расположение можно в любой момент во «Внешнем виде» или в настройках почты.")}
            </p>
          </div>

          <div className="flex items-center gap-2 pt-1">
            {variant === "settings" && hasMailbox && onSyncRequested && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleSync()}
                disabled={syncing || submitting}
                className="gap-1.5"
              >
                <RefreshCw className={cn("w-4 h-4", syncing && "animate-spin")} />
                {t("Проверить письма")}
              </Button>
            )}
            <Button
              type="button"
              onClick={() => void handleSave()}
              disabled={submitting || checking || (!hasMailbox && !!checkResult && !checkResult.available)}
              className="flex-1 bg-primary text-primary-foreground hover:brightness-110"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : !hasMailbox ? (
                t("Создать ящик @wyx.su")
              ) : variant === "onboarding" ? (
                t("Открыть почту")
              ) : (
                t("Сохранить")
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
