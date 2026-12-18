import { useEffect, useRef, useState } from "react";
import { Loader2, Paperclip, Send, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type WyxMailMessage } from "@/api/client";
import { t } from "@/lib/i18n";
import { toast } from "sonner";

interface MailComposeModalProps {
  open: boolean;
  fromOptions: string[];
  defaultFrom: string;
  initialTo?: string;
  initialSubject?: string;
  onClose: () => void;
  onSent: (msg: WyxMailMessage) => void;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MailComposeModal({
  open,
  fromOptions,
  defaultFrom,
  initialTo = "",
  initialSubject = "",
  onClose,
  onSent,
}: MailComposeModalProps) {
  const [fromAddr, setFromAddr] = useState(defaultFrom);
  const [toAddr, setToAddr] = useState(initialTo);
  const [ccAddr, setCcAddr] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setFromAddr(defaultFrom || fromOptions[0] || "");
    setToAddr(initialTo);
    setSubject(initialSubject);
    setCcAddr("");
    setShowCc(false);
    setBody("");
    setFiles([]);
  }, [open, defaultFrom, fromOptions, initialTo, initialSubject]);

  const onPickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    if (!picked.length) return;
    setFiles((prev) => [...prev, ...picked].slice(0, 10));
  };

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSend = async () => {
    const cleanTo = toAddr.trim();
    if (!cleanTo || !cleanTo.includes("@")) {
      toast.error(t("Укажите корректный email получателя"));
      return;
    }
    if (!body.trim() && !subject.trim() && files.length === 0) {
      toast.error(t("Введите текст письма или прикрепите файл"));
      return;
    }
    setSending(true);
    try {
      const res = await api.sendMail({
        from_address: fromAddr || defaultFrom,
        to: cleanTo,
        cc: ccAddr.trim() || undefined,
        subject: subject.trim(),
        text: body,
        files,
      });
      toast.success(t("Письмо отправлено"));
      onSent(res.message);
      onClose();
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось отправить письмо"));
    } finally {
      setSending(false);
    }
  };

  const senders = Array.from(new Set([defaultFrom, ...fromOptions].filter(Boolean)));

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !sending) onClose(); }}>
      <DialogContent className="bg-card border-border max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Новое письмо")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 pt-1">
          {senders.length > 1 ? (
            <div className="flex items-center gap-2">
              <span className="text-caption text-subtle w-14 shrink-0">{t("От:")}</span>
              <select
                value={fromAddr}
                onChange={(e) => setFromAddr(e.target.value)}
                className="flex-1 h-9 rounded-md border border-border bg-surface-2 px-2.5 text-small text-foreground"
              >
                {senders.map((addr) => (
                  <option key={addr} value={addr}>{addr}</option>
                ))}
              </select>
            </div>
          ) : defaultFrom ? (
            <div className="flex items-center gap-2 text-small">
              <span className="text-subtle w-14 shrink-0">{t("От:")}</span>
              <span className="font-medium text-foreground truncate">{defaultFrom}</span>
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <Input
              value={toAddr}
              onChange={(e) => setToAddr(e.target.value)}
              placeholder={t("Кому (name@example.com)")}
              inputMode="email"
              autoCapitalize="off"
              autoCorrect="off"
              className="bg-surface-2 border-border flex-1"
            />
            {!showCc && (
              <button
                type="button"
                onClick={() => setShowCc(true)}
                className="text-caption text-subtle hover:text-foreground px-2 py-1 shrink-0"
              >
                {t("Копия")}
              </button>
            )}
          </div>

          {showCc && (
            <Input
              value={ccAddr}
              onChange={(e) => setCcAddr(e.target.value)}
              placeholder={t("Копия (через запятую)")}
              inputMode="email"
              autoCapitalize="off"
              autoCorrect="off"
              className="bg-surface-2 border-border"
            />
          )}

          <Input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder={t("Тема письма")}
            className="bg-surface-2 border-border"
          />

          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t("Текст письма…")}
            rows={7}
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-body text-foreground placeholder:text-subtle outline-none focus:border-primary resize-y"
          />

          {files.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {files.map((f, idx) => (
                <span
                  key={`${f.name}-${idx}`}
                  className="inline-flex items-center gap-1.5 max-w-full rounded-lg bg-surface-3 border border-border px-2.5 py-1 text-caption text-foreground"
                >
                  <Paperclip className="w-3 h-3 text-primary shrink-0" />
                  <span className="truncate max-w-[180px]">{f.name}</span>
                  <span className="text-subtle shrink-0">({formatBytes(f.size)})</span>
                  <button
                    type="button"
                    onClick={() => removeFile(idx)}
                    className="text-subtle hover:text-foreground ml-0.5"
                    aria-label={t("Убрать файл")}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div>
              <input
                ref={fileRef}
                type="file"
                multiple
                onChange={onPickFiles}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileRef.current?.click()}
                disabled={sending}
                className="gap-1.5"
              >
                <Paperclip className="w-4 h-4" />
                {t("Прикрепить")}
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={onClose}
                disabled={sending}
              >
                {t("Отмена")}
              </Button>
              <Button
                type="button"
                onClick={() => void handleSend()}
                disabled={sending}
                className="gap-1.5 bg-primary text-primary-foreground hover:brightness-110"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {t("Отправить")}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
