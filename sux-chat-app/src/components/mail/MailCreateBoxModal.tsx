import { useEffect, useState } from "react";
import { Check, Loader2, MailPlus } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type WyxMailMailboxInfo } from "@/api/client";
import { t } from "@/lib/i18n";
import { toast } from "sonner";

interface MailCreateBoxModalProps {
  open: boolean;
  defaultDisplayName?: string;
  onClose: () => void;
  onCreated: (mailbox: WyxMailMailboxInfo) => void;
}

export default function MailCreateBoxModal({
  open,
  defaultDisplayName = "",
  onClose,
  onCreated,
}: MailCreateBoxModalProps) {
  const [localPart, setLocalPart] = useState("");
  const [displayName, setDisplayName] = useState(defaultDisplayName);
  const [makeDefault, setMakeDefault] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<{
    available: boolean;
    address: string;
    reason: string;
    alreadyYours?: boolean;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLocalPart("");
    setDisplayName(defaultDisplayName);
    setMakeDefault(false);
    setCheckResult(null);
  }, [open, defaultDisplayName]);

  useEffect(() => {
    if (!open) return;
    const clean = localPart.trim().toLowerCase().replace(/@wyx\.su$/i, "");
    if (!clean) {
      setCheckResult(null);
      return;
    }
    if (clean.length < 2) {
      setCheckResult({
        available: false,
        address: `${clean}@wyx.su`,
        reason: t("Минимум 2 символа"),
      });
      return;
    }
    let cancelled = false;
    setChecking(true);
    const timer = window.setTimeout(() => {
      api
        .checkMailAddress(clean)
        .then((res) => {
          if (cancelled) return;
          if (res.already_yours) {
            setCheckResult({
              available: false,
              address: res.address || `${clean}@wyx.su`,
              reason: t("Этот ящик уже закреплён за вами"),
              alreadyYours: true,
            });
          } else {
            setCheckResult({
              available: res.available,
              address: res.address || `${clean}@wyx.su`,
              reason: res.reason || "",
            });
          }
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
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, localPart]);

  const handleCreate = async () => {
    const clean = localPart.trim().toLowerCase().replace(/@wyx\.su$/i, "");
    if (!clean || clean.length < 2) {
      toast.error(t("Введите имя почтового ящика"));
      return;
    }
    if (checkResult && !checkResult.available) {
      toast.error(checkResult.reason || t("Адрес недоступен"));
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.mailAction({
        action: "create_mailbox",
        local_part: clean,
        display_name: displayName.trim(),
        make_default: makeDefault,
      });
      if (res.mailbox) {
        toast.success(t("Ящик {addr} добавлен", { addr: res.mailbox.address }));
        onCreated(res.mailbox);
        onClose();
      }
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось создать ящик"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose(); }}>
      <DialogContent className="bg-card border-border max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-primary/15 text-primary inline-flex items-center justify-center shrink-0">
              <MailPlus className="w-4 h-4" />
            </span>
            {t("Новый почтовый ящик @wyx.su")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          <div className="space-y-1.5">
            <label className="text-small font-medium text-foreground block">{t("Адрес ящика")}</label>
            <div className="flex items-center rounded-lg border border-border bg-surface-2 px-3 h-10 focus-within:border-primary">
              <input
                value={localPart}
                onChange={(e) => setLocalPart(e.target.value.toLowerCase().replace(/[^a-z0-9._+-]/g, ""))}
                placeholder="support, ceo, press…"
                autoFocus
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className="flex-1 min-w-0 bg-transparent outline-none text-body text-foreground placeholder:text-subtle"
              />
              <span className="text-small text-subtle font-medium shrink-0 select-none">@wyx.su</span>
            </div>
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
          </div>

          <div className="space-y-1.5">
            <label className="text-small font-medium text-foreground block">
              {t("Имя отправителя для этого ящика")}
            </label>
            <Input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="WYX Official / EvilTree"
              maxLength={80}
              className="bg-surface-2 border-border"
            />
          </div>

          <label className="flex items-center gap-2.5 text-small text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={makeDefault}
              onChange={(e) => setMakeDefault(e.target.checked)}
              className="w-4 h-4 accent-primary rounded"
            />
            <span>{t("Сделать основным адресом по умолчанию")}</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
              {t("Отмена")}
            </Button>
            <Button
              type="button"
              onClick={() => void handleCreate()}
              disabled={submitting || checking || !localPart.trim() || (!!checkResult && !checkResult.available)}
              className="bg-primary text-primary-foreground hover:brightness-110 gap-1.5"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <MailPlus className="w-4 h-4" />}
              {t("Создать ящик")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
