import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronLeft,
  ChevronDown,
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
html{margin:0;padding:0}body{margin:0;padding:10px;background:#ffffff;color:#16181d;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;word-break:break-word;overflow-wrap:anywhere;}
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
    <div className="rounded-xl overflow-hidden border border-border bg-white">
      <iframe
        title="HTML Email"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        className={cn("w-full border-0 block motion-safe:transition-[height] duration-200", expanded ? "h-[78vh]" : "h-[clamp(220px,40vh,400px)]")}
      />
      <div className="bg-surface-2 border-t border-border px-3 flex items-center justify-center">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="min-h-11 text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5"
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
      <div className="min-w-0 max-w-full rounded-lg bg-surface-3 border border-border px-3 py-2 text-caption text-subtle inline-flex items-center gap-2">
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
      className="rounded-xl bg-surface-3 hover:bg-surface-4 border border-border px-3 py-2 flex items-center gap-2.5 max-w-full transition-colors"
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

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const latestRef = useRef<HTMLElement>(null);
  const requestId = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadThread = async (silent = false) => {
    const request = ++requestId.current;
    if (!silent) setLoading(true);
    try {
      const data = await api.getMailThread(peer, true, activeAlias || undefined);
      if (request !== requestId.current) return;
      setThread(data);
      onThreadChanged();
      if (silent && textareaRef.current?.value) return;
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
    } catch (err) {
      if (!silent && request === requestId.current) toast.error((err as Error).message || t("Не удалось открыть переписку"));
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  };

  useEffect(() => {
    setThread(null);
    setExpanded({});
    setHtmlOverrides({});
    setEditingSubject(false);
    setReplyToMsg(null);
    setReplySubject("");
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

  const newestId = thread?.messages[thread.messages.length - 1]?.id;
  useEffect(() => {
    const el = scrollRef.current;
    const latest = latestRef.current;
    if (!el || !latest) return;
    const frame = requestAnimationFrame(() => {
      // Keep the beginning of a long letter in view.
      el.scrollTop = Math.max(0, latest.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 12);
    });
    return () => cancelAnimationFrame(frame);
  }, [newestId]);

  const copyValue = async (val: string, msg: string) => {
    if (!val) return;
    try {
      await writeClipboard(val);
      toast.success(msg);
    } catch { toast.error(t("Не удалось скопировать")); }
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
    const ok = await confirmDialog(t("Удалить все письма с этим адресом?") + "\n" + peer, { ok: t("Удалить"), danger: true });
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
    const ok = await confirmDialog(t("Удалить это письмо?"), { ok: t("Удалить"), danger: true });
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
        <div className="flex items-center gap-1.5 md:gap-2.5 min-w-0 flex-1">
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
              "hidden md:flex w-9 h-9 rounded-full border items-center justify-center font-semibold text-xs shrink-0",
              mailAvatarColor(peer),
            )}
          >
            {mailInitials(thread?.name || "", peer)}
          </div>
          <div className="min-w-0 flex-1">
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
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-2.5 md:px-6 py-3 space-y-1 min-h-0">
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
          thread.messages.map((msg, index) => {
            const isOut = msg.direction === "out";
            const isLast = index === thread.messages.length - 1;
            const open = expanded[msg.id] ?? isLast;
            const sender = isOut ? t("Вы") : msg.correspondent_name || titleName;
            const address = msg.from_email || msg.from_address || (isOut ? defaultFrom : peer);
            const recipient = isOut ? msg.to_addresses.join(", ") : msg.delivered_to || msg.to_addresses.join(", ");
            const hasHtml = msg.has_html && !!msg.html_body;
            const html = hasHtml && htmlOverrides[msg.id] !== "text";
            const subject = msg.subject || t("(без темы)");
            return (
              <article key={msg.id} ref={isLast ? latestRef : undefined}
                className={cn("mx-auto w-full max-w-[760px] rounded-2xl border overflow-hidden",
                  open ? "bg-surface-1 border-border shadow-sm" : "border-transparent hover:bg-surface-2")}>
                <button type="button" aria-expanded={open}
                  onClick={() => setExpanded(prev => ({ ...prev, [msg.id]: !open }))}
                  className="flex items-center w-full gap-3 px-3.5 py-3 md:px-5 md:py-4 text-left active:bg-surface-2">
                  <span className={cn("grid place-items-center rounded-full w-10 h-10 shrink-0 border text-sm font-semibold",
                    isOut ? "bg-primary/10 text-primary border-primary/20" : mailAvatarColor(peer))}>
                    {isOut ? <Send className="w-[17px] h-[17px]" /> : mailInitials(sender, peer)}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2">
                      <b className="truncate text-[15px] leading-5 font-semibold">{sender}</b>
                      <time dateTime={msg.created_at} className="ml-auto shrink-0 tabular-nums text-xs text-muted-foreground">{formatFullDate(msg.created_at)}</time>
                    </span>
                    <span className="flex items-center gap-1.5 mt-0.5 text-[13px] leading-5 text-muted-foreground">
                      {!open && !!msg.attachments?.length && <Paperclip className="w-3.5 h-3.5 shrink-0" />}
                      <span className="truncate">{open && address !== sender ? address : !open ? subject : recipient}</span>
                    </span>
                  </span>
                  <ChevronDown className={cn("w-4 h-4 shrink-0 text-muted-foreground motion-safe:transition-transform", open && "rotate-180")} />
                </button>
                {open && (
                  <>
                    <div className="px-3.5 md:px-5 pb-4 md:pb-5 space-y-3">
                      <details className="text-xs text-muted-foreground border-t border-border">
                        <summary className="cursor-pointer py-2 truncate hover:text-foreground">
                          {t("Кому")} · {recipient}
                        </summary>
                        <div className="pb-2 space-y-1 [overflow-wrap:anywhere] select-text">
                          <p>{t("От")} · {address}</p>
                          <p>{t("Кому")} · {recipient}</p>
                          {!!msg.cc_addresses?.length && <p>{t("Копия")} · {msg.cc_addresses.join(", ")}</p>}
                          {msg.reply_to_address && msg.reply_to_address !== address && <p>Reply-To · {msg.reply_to_address}</p>}
                        </div>
                      </details>
                      <h3 className="text-[19px] md:text-[22px] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] select-text">{subject}</h3>
                      {msg.otp_code && (
                        <button type="button" onClick={() => void copyValue(msg.otp_code, t("Код скопирован"))}
                          className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 bg-primary/10 hover:bg-primary/15 active:scale-[0.99] max-w-full"
                          aria-label={t("Скопировать код")}>
                          <KeyRound className="w-4 h-4 shrink-0 text-primary" />
                          <span className="font-mono text-lg font-semibold tracking-widest truncate">{msg.otp_code}</span>
                          <Copy className="w-4 h-4 shrink-0 text-muted-foreground" />
                        </button>
                      )}
                      {html ? <HtmlEmailFrame html={msg.html_body} /> : (
                        <div dir="auto" className="text-[16px] leading-[1.6] text-foreground whitespace-pre-wrap [overflow-wrap:anywhere] select-text">
                          {msg.text_body || (!msg.attachments?.length && t("(пустое письмо)"))}
                        </div>
                      )}
                      {!!msg.attachments?.length && (
                        <div className="flex flex-wrap gap-2">
                          {msg.attachments.map((att, idx) => <AttachmentCard key={idx} att={att} />)}
                        </div>
                      )}
                    </div>
                    <div className="mx-3.5 md:mx-5 border-t border-border flex items-center gap-2 py-1">
                      <button type="button" onClick={() => {
                        setReplyToMsg(msg);
                        const s = msg.subject || "";
                        setReplySubject(s ? (/^re:/i.test(s) ? s : `Re: ${s}`) : "");
                        if (!isOut && msg.delivered_to) setReplyFrom(msg.delivered_to);
                        textareaRef.current?.focus();
                      }} title={t("Ответить на это письмо")}
                        className="inline-flex items-center gap-2 min-h-11 text-sm font-semibold text-primary active:opacity-70">
                        <Reply className="w-[18px] h-[18px]" />{t("Ответить")}
                      </button>
                      <div className="flex-1" />
                      {hasHtml && (
                        <button type="button" title={html ? t("Показать только текст") : t("Показать HTML-версию")}
                          onClick={() => setHtmlOverrides(prev => ({ ...prev, [msg.id]: html ? "text" : "html" }))}
                          className="inline-flex items-center gap-1.5 min-h-11 text-sm text-muted-foreground hover:text-foreground">
                          <Code2 className="w-4 h-4" />{html ? t("Текст") : "HTML"}
                        </button>
                      )}
                      <button type="button" onClick={() => void deleteSingleMessage(msg.id)}
                        className="w-11 h-11 -mr-2 rounded-full grid place-items-center text-muted-foreground hover:text-destructive hover:bg-surface-3"
                        aria-label={t("Удалить письмо")} title={t("Удалить письмо")}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </>
                )}
              </article>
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
                className="h-7 max-w-[46vw] rounded border border-border bg-surface-2 px-1.5 text-[11.5px] text-foreground"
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
            placeholder={t("Написать ответ…")}
            rows={1}
            className="min-w-0 flex-1 min-h-[40px] max-h-36 rounded-2xl border border-border bg-surface-2 px-3.5 py-2.5 text-body text-foreground placeholder:text-subtle outline-none focus:border-primary resize-y"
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
