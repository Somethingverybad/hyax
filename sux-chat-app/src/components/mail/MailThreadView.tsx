import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronLeft,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  MailPlus,
  Maximize2,
  Minimize2,
  Paperclip,
  Reply,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api, type WyxMailAttachment, type WyxMailMessage, type WyxMailThread } from "@/api/client";
import { writeClipboard } from "@/lib/clipboard";
import { confirmDialog } from "@/lib/confirm";
import { getLang, t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { mailAvatarColor, mailInitials } from "./MailSidebar";

interface MailThreadViewProps {
  peer: string;
  activeAlias?: string;
  fromOptions: string[];
  defaultFrom: string;
  onBack?: () => void;
  onComposeNewTopic: (peer: string) => void;
  onThreadChanged: () => void;
  onThreadDeleted: (peer: string) => void;
}

function formatFullDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const locale = getLang() === "ko" ? "ko-KR" : getLang() === "en" ? "en-US" : "ru-RU";
  return d.toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(n: number): string {
  if (!n || n < 1024) return `${n || 0} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Очищает HTML письма от скриптов и инлайновых обработчиков перед показом в изолированном sandboxed iframe. */
function buildSafeSrcDoc(rawHtml: string): string {
  const cleaned = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<(object|embed|applet|base|meta\s+http-equiv)[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "about:blank#");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank" rel="noopener noreferrer"><style>
html,body{margin:0;padding:12px 14px;background:#ffffff;color:#16181d;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;word-break:break-word;overflow-wrap:anywhere;}
img{max-width:100%;height:auto;}
table{max-width:100%!important;}
a{color:#0b6bcb;}
pre,code{white-space:pre-wrap;word-break:break-word;}
</style></head><body>${cleaned}</body></html>`;
}

const HtmlEmailFrame = ({ html }: { html: string }) => {
  const [expanded, setExpanded] = useState(false);
  const srcDoc = useMemo(() => buildSafeSrcDoc(html), [html]);
  return (
    <div className="mt-2 rounded-xl overflow-hidden border border-border bg-white">
      <iframe
        title="HTML Email"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        className={cn("w-full border-0 block transition-[height] duration-200", expanded ? "h-[640px]" : "h-[320px]")}
      />
      <div className="bg-surface-2 border-t border-border px-3 py-1.5 flex items-center justify-end">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-caption text-subtle hover:text-foreground inline-flex items-center gap-1"
        >
          {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          {expanded ? t("Свернуть письмо") : t("Развернуть полностью")}
        </button>
      </div>
    </div>
  );
};

const AttachmentCard = ({ att }: { att: WyxMailAttachment }) => {
  const isImg = (att.content_type || "").toLowerCase().startsWith("image/");
  if (!att.url) {
    return (
      <div className="rounded-lg bg-surface-3 border border-border px-3 py-2 text-caption text-subtle inline-flex items-center gap-2">
        <Paperclip className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate max-w-[200px]">{att.name}</span>
        <span>({formatBytes(att.size)})</span>
      </div>
    );
  }
  if (isImg) {
    return (
      <a
        href={att.url}
        target="_blank"
        rel="noopener noreferrer"
        className="group relative block rounded-xl overflow-hidden border border-border bg-surface-3 max-w-[220px]"
      >
        <img
          src={att.url}
          alt={att.name}
          loading="lazy"
          decoding="async"
          className="max-h-44 w-auto object-cover block group-hover:brightness-105 transition"
        />
        <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/65 text-white px-1.5 py-0.5 text-[10.5px] inline-flex items-center gap-1">
          <ExternalLink className="w-2.5 h-2.5" />
          {formatBytes(att.size)}
        </span>
      </a>
    );
  }
  return (
    <a
      href={att.url}
      target="_blank"
      rel="noopener noreferrer"
      download={att.name}
      className="rounded-xl bg-surface-3 hover:bg-surface-4 border border-border px-3 py-2 flex items-center gap-2.5 max-w-xs transition-colors"
    >
      <FileText className="w-4 h-4 text-primary shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-caption font-medium text-foreground truncate">{att.name}</span>
        <span className="block text-[11px] text-subtle">{formatBytes(att.size)}</span>
      </span>
      <Download className="w-3.5 h-3.5 text-subtle shrink-0" />
    </a>
  );
};

export default function MailThreadView({
  peer,
  activeAlias,
  fromOptions,
  defaultFrom,
  onBack,
  onComposeNewTopic,
  onThreadChanged,
  onThreadDeleted,
}: MailThreadViewProps) {
  const [thread, setThread] = useState<WyxMailThread | null>(null);
  const [loading, setLoading] = useState(true);
  const [htmlOverrides, setHtmlOverrides] = useState<Record<string, "html" | "text">>({});

  const [replyFrom, setReplyFrom] = useState(defaultFrom);
  const [replySubject, setReplySubject] = useState("");
  const [editingSubject, setEditingSubject] = useState(false);
  const [replyToMsg, setReplyToMsg] = useState<WyxMailMessage | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadThread = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api.getMailThread(peer, true, activeAlias || undefined);
      setThread(data);
      setReplyFrom(activeAlias || data.reply_from || defaultFrom || fromOptions[0] || "");
      const baseSubj = data.latest_subject || "";
      setReplySubject(
        baseSubj
          ? /^re:/i.test(baseSubj)
            ? baseSubj
            : `Re: ${baseSubj}`
          : "",
      );
      const lastIn = [...(data.messages || [])].reverse().find((m) => m.direction === "in") || data.messages[data.messages.length - 1] || null;
      setReplyToMsg(lastIn);
      onThreadChanged();
    } catch (err) {
      if (!silent) toast.error((err as Error).message || t("Не удалось открыть переписку"));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    setEditingSubject(false);
    setReplyText("");
    setReplyFiles([]);
    void loadThread(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peer, activeAlias]);

  useEffect(() => {
    const onMailEv = (e: Event) => {
      const detail = (e as CustomEvent<{ peer?: string; correspondent?: string }>).detail;
      const evPeer = detail?.correspondent || detail?.peer;
      if (!evPeer || evPeer.toLowerCase() === peer.toLowerCase()) {
        void loadThread(true);
      }
    };
    window.addEventListener("hyax:mail-event", onMailEv);
    return () => window.removeEventListener("hyax:mail-event", onMailEv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peer]);

  useEffect(() => {
    if (!thread?.messages?.length) return;
    const el = scrollRef.current;
    if (el) {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
    }
  }, [thread?.messages?.length, peer]);

  const copyValue = async (val: string, msg: string) => {
    if (!val) return;
    const ok = await writeClipboard(val);
    if (ok) toast.success(msg);
    else toast.error(t("Не удалось скопировать"));
  };

  const toggleArchive = async () => {
    if (!thread) return;
    try {
      await api.mailAction({
        action: thread.is_archived ? "unarchive" : "archive",
        peer: thread.peer,
      });
      setThread((cur) => (cur ? { ...cur, is_archived: !cur.is_archived } : cur));
      toast.success(thread.is_archived ? t("Возвращено из архива") : t("Перемещено в архив"));
      onThreadChanged();
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось выполнить действие"));
    }
  };

  const deleteWholeThread = async () => {
    const ok = await confirmDialog({
      title: t("Удалить все письма с этим адресом?"),
      description: peer,
      confirmText: t("Удалить"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.mailAction({ action: "delete", peer });
      toast.success(t("Переписка удалена"));
      onThreadDeleted(peer);
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось удалить переписку"));
    }
  };

  const deleteSingleMessage = async (msgId: string) => {
    const ok = await confirmDialog({
      title: t("Удалить это письмо?"),
      confirmText: t("Удалить"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.mailAction({ action: "delete", message_id: msgId });
      setThread((cur) => {
        if (!cur) return cur;
        const left = cur.messages.filter((m) => m.id !== msgId);
        if (left.length === 0) {
          onThreadDeleted(peer);
          return null;
        }
        return { ...cur, messages: left };
      });
      onThreadChanged();
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось удалить письмо"));
    }
  };

  const handlePickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    if (!picked.length) return;
    setReplyFiles((prev) => [...prev, ...picked].slice(0, 10));
  };

  const handleSendReply = async () => {
    if (sending) return;
    if (!replyText.trim() && replyFiles.length === 0) return;
    setSending(true);
    try {
      const targetAddr = replyToMsg?.reply_to_address || peer;
      const res = await api.sendMail({
        from_address: replyFrom || defaultFrom,
        to: targetAddr,
        subject: replySubject.trim() || "(без темы)",
        text: replyText,
        reply_to_id: replyToMsg?.id,
        files: replyFiles,
      });
      setReplyText("");
      setReplyFiles([]);
      setEditingSubject(false);
      setThread((cur) =>
        cur ? { ...cur, messages: [...cur.messages, res.message] } : cur,
      );
      onThreadChanged();
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось отправить ответ"));
    } finally {
      setSending(false);
    }
  };

  const senders = Array.from(new Set([replyFrom, defaultFrom, ...fromOptions].filter(Boolean)));
  const titleName = thread?.name && thread.name.toLowerCase() !== peer ? thread.name : peer;

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-background h-full">
      {/* Верхняя панель переписки */}
      <div className="shrink-0 px-3 md:px-5 py-2.5 pad-safe-top border-b border-border bg-surface-1/85 backdrop-blur-md flex items-center justify-between gap-2 min-h-14">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="w-9 h-9 -ml-1 rounded-full flex items-center justify-center text-subtle hover:text-foreground active:bg-surface-2 shrink-0"
              aria-label={t("Назад")}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          <div
            className={cn(
              "w-9 h-9 rounded-full border flex items-center justify-center font-semibold text-xs shrink-0",
              mailAvatarColor(peer),
            )}
          >
            {mailInitials(thread?.name || "", peer)}
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-body text-foreground truncate leading-tight">
              {titleName}
            </div>
            <button
              type="button"
              onClick={() => void copyValue(peer, t("Email скопирован"))}
              className="inline-flex items-center gap-1 text-caption text-subtle hover:text-foreground max-w-full truncate"
              title={t("Скопировать email")}
            >
              <span className="truncate">{peer}</span>
              <Copy className="w-2.5 h-2.5 shrink-0 opacity-75" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onComposeNewTopic(peer)}
            className="w-9 h-9 rounded-full flex items-center justify-center text-subtle hover:text-foreground active:bg-surface-2"
            title={t("Письмо с новой темой")}
            aria-label={t("Письмо с новой темой")}
          >
            <MailPlus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void toggleArchive()}
            className="w-9 h-9 rounded-full flex items-center justify-center text-subtle hover:text-foreground active:bg-surface-2"
            title={thread?.is_archived ? t("Вернуть из архива") : t("В архив")}
            aria-label={thread?.is_archived ? t("Вернуть из архива") : t("В архив")}
          >
            {thread?.is_archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => void deleteWholeThread()}
            className="w-9 h-9 rounded-full flex items-center justify-center text-subtle hover:text-destructive active:bg-surface-2"
            title={t("Удалить переписку")}
            aria-label={t("Удалить переписку")}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Лента писем */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 md:px-6 py-4 space-y-4 min-h-0">
        {loading && !thread ? (
          <div className="py-20 flex flex-col items-center justify-center gap-2 text-subtle">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
            <span className="text-small">{t("Загрузка писем…")}</span>
          </div>
        ) : !thread || thread.messages.length === 0 ? (
          <div className="py-20 text-center text-small text-subtle">
            {t("Писем с этим адресом пока нет")}
          </div>
        ) : (
          thread.messages.map((msg) => {
            const isOut = msg.direction === "out";
            const viewMode = htmlOverrides[msg.id] || (msg.has_html && msg.html_body ? "html" : "text");
            return (
              <div
                key={msg.id}
                className={cn(
                  "rounded-2xl border p-3.5 md:p-4 space-y-2.5 max-w-3xl",
                  isOut
                    ? "ml-auto bg-primary/10 border-primary/25"
                    : "mr-auto bg-surface-2 border-border",
                )}
              >
                {/* Заголовок карточки письма */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-small font-semibold text-foreground break-words">
                      {msg.subject || t("(без темы)")}
                    </div>
                    <div className="text-[11.5px] text-subtle flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        {isOut
                          ? `${t("От")}: ${msg.from_address}`
                          : `${t("От")}: ${msg.from_email || msg.from_address}`}
                      </span>
                      <span>→</span>
                      <span>
                        {isOut
                          ? msg.to_addresses.join(", ")
                          : msg.delivered_to || msg.to_addresses.join(", ")}
                      </span>
                      {msg.cc_addresses?.length > 0 && (
                        <span>· {t("Копия")}: {msg.cc_addresses.join(", ")}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11.5px] text-subtle tabular-nums">
                      {formatFullDate(msg.created_at)}
                    </span>
                    {msg.has_html && msg.html_body && (
                      <button
                        type="button"
                        onClick={() =>
                          setHtmlOverrides((prev) => ({
                            ...prev,
                            [msg.id]: viewMode === "html" ? "text" : "html",
                          }))
                        }
                        className="w-7 h-7 rounded-md flex items-center justify-center text-subtle hover:text-foreground hover:bg-surface-3"
                        title={viewMode === "html" ? t("Показать только текст") : t("Показать HTML-версию")}
                      >
                        <Code2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setReplyToMsg(msg);
                        const s = msg.subject || "";
                        setReplySubject(s ? (/^re:/i.test(s) ? s : `Re: ${s}`) : "");
                        if (!isOut && msg.delivered_to) setReplyFrom(msg.delivered_to);
                        textareaRef.current?.focus();
                      }}
                      className="w-7 h-7 rounded-md flex items-center justify-center text-subtle hover:text-foreground hover:bg-surface-3"
                      title={t("Ответить на это письмо")}
                    >
                      <Reply className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteSingleMessage(msg.id)}
                      className="w-7 h-7 rounded-md flex items-center justify-center text-subtle hover:text-destructive hover:bg-surface-3"
                      title={t("Удалить письмо")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Быстрое копирование кода подтверждения */}
                {msg.otp_code && (
                  <button
                    type="button"
                    onClick={() => void copyValue(msg.otp_code, `${t("Код скопирован")}: ${msg.otp_code}`)}
                    className="w-full sm:w-auto rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 px-3.5 py-2 flex items-center justify-between sm:justify-start gap-3 transition active:scale-[0.99]"
                  >
                    <span className="inline-flex items-center gap-2 text-amber-800 dark:text-amber-300 text-small font-semibold">
                      <KeyRound className="w-4 h-4 shrink-0" />
                      <span>{t("Код")}:</span>
                      <span className="font-mono text-base tracking-wider">{msg.otp_code}</span>
                    </span>
                    <span className="text-caption text-amber-700 dark:text-amber-200/90 inline-flex items-center gap-1">
                      <Copy className="w-3.5 h-3.5" />
                      {t("Скопировать")}
                    </span>
                  </button>
                )}

                {/* Тело письма */}
                {viewMode === "html" && msg.has_html && msg.html_body ? (
                  <HtmlEmailFrame html={msg.html_body} />
                ) : (
                  <div className="text-body text-foreground whitespace-pre-wrap break-words leading-relaxed select-text">
                    {msg.text_body || t("(пустое письмо)")}
                  </div>
                )}

                {/* Вложения */}
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="pt-1 flex flex-wrap gap-2">
                    {msg.attachments.map((att, idx) => (
                      <AttachmentCard key={`${att.name}-${idx}`} att={att} />
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Нижняя панель быстрого ответа */}
      <div className="shrink-0 border-t border-border bg-surface-1/95 px-3 md:px-5 py-2.5 pad-safe-bottom space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-subtle">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="shrink-0">{t("Тема:")}</span>
            {editingSubject ? (
              <input
                value={replySubject}
                onChange={(e) => setReplySubject(e.target.value)}
                onBlur={() => setEditingSubject(false)}
                autoFocus
                placeholder={t("Тема ответа")}
                className="flex-1 min-w-0 bg-surface-2 border border-border rounded px-2 py-0.5 text-caption text-foreground outline-none focus:border-primary"
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditingSubject(true)}
                className="truncate text-foreground/90 hover:text-primary font-medium text-left"
                title={t("Нажмите, чтобы изменить тему")}
              >
                {replySubject || t("(без темы — нажмите, чтобы задать)")}
              </button>
            )}
          </div>

          {senders.length > 1 && (
            <div className="flex items-center gap-1 shrink-0">
              <span>{t("От:")}</span>
              <select
                value={replyFrom}
                onChange={(e) => setReplyFrom(e.target.value)}
                className="h-6 rounded border border-border bg-surface-2 px-1.5 text-[11.5px] text-foreground"
              >
                {senders.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {replyFiles.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {replyFiles.map((f, idx) => (
              <span
                key={`${f.name}-${idx}`}
                className="inline-flex items-center gap-1 rounded-lg bg-surface-3 border border-border px-2 py-0.5 text-caption text-foreground"
              >
                <Paperclip className="w-3 h-3 text-primary shrink-0" />
                <span className="truncate max-w-[150px]">{f.name}</span>
                <button
                  type="button"
                  onClick={() => setReplyFiles((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-subtle hover:text-foreground"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            onChange={handlePickFiles}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={sending}
            className="w-10 h-10 rounded-full bg-surface-2 hover:bg-surface-3 flex items-center justify-center text-subtle hover:text-foreground shrink-0"
            title={t("Прикрепить файл")}
            aria-label={t("Прикрепить файл")}
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <textarea
            ref={textareaRef}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleSendReply();
              }
            }}
            placeholder={t("Написать ответ на {peer}…", { peer })}
            rows={1}
            className="flex-1 min-h-[40px] max-h-36 rounded-2xl border border-border bg-surface-2 px-3.5 py-2.5 text-body text-foreground placeholder:text-subtle outline-none focus:border-primary resize-y"
          />

          <button
            type="button"
            onClick={() => void handleSendReply()}
            disabled={sending || (!replyText.trim() && replyFiles.length === 0)}
            className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 hover:brightness-110 active:scale-95 disabled:opacity-45 transition"
            title={t("Отправить")}
            aria-label={t("Отправить")}
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
