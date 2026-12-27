import { t as tr, getLang } from "@/lib/i18n";
import { confirmDialog } from "@/lib/confirm";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ThumbsUp, ThumbsDown, Check, Undo2, Trash2, Sparkles, Send, Flag, Play, Pause, Mic, Video } from "lucide-react";
import { isCurrent, playQueue, usePlayer, fmtTime } from "@/lib/player";
import { toast } from "sonner";
import { BestiaryGallery, BestiaryPicker } from "@/components/BestiaryMedia";
import ScreenHeader from "@/components/ScreenHeader";
import { api, type IdeaItem } from "@/api/client";
import { cn } from "@/lib/utils";
import { useSections, setSection } from "@/lib/sections";

/**
 * Профиль → Долгий ящик. Идеи всех людей (без имён авторов): топ, «Бездна» —
 * все от новых к старым, реализованные и свои. Голос за чужую идею — один,
 * +5 к вайбометру; лайк приносит автору +10. Админ отмечает «Реализовано»
 * и убирает мусор. Сервер — chat/ideabox.py. Чат с ботом «Долгий ящик» — для
 * старых версий приложения. Галочка «Показывать в списке чатов» — та же
 * настройка, что «Внешний вид» → «Разделы» (lib/sections, ideabox_enabled).
 */
type Tab = "top" | "new" | "done" | "mine";
// Подписи — русские ключи словаря, переводятся при показе (tr() здесь,
// при импорте модуля, застыл бы на языке первого запуска).
const TABS: { id: Tab; label: string }[] = [
  { id: "top", label: "Топ" },
  { id: "new", label: "Бездна" },
  { id: "done", label: "Реализовано" },
  { id: "mine", label: "Мои" },
];
const EMPTY: Record<Tab, string> = {
  top: "Открытых идей пока нет — предложите первую.",
  new: "В бездне пусто.",
  done: "Пока ничего не реализовано.",
  mine: "Вы ещё не предлагали идей.",
};
const PAGE = 20;
const dateFmt = (s: string) => new Date(s).toLocaleDateString(getLang(), { day: "numeric", month: "short" });

/** Голосовая идея: кнопка «играть» через общий плеер (lib/player) и длительность. */
function VoiceIdea({ idea }: { idea: IdeaItem }) {
  const s = usePlayer();
  const current = isCurrent(idea.id);
  const playing = current && s.playing;
  const video = !!idea.voice!.video;
  const play = () => void playQueue([{ id: idea.id, raw: idea.voice!.url, title: tr(video ? "Видео-идея" : "Голосовая идея"), source: "message", kind: "voice" }], 0);
  return (
    <div className="mb-1.5 flex items-center gap-2">
      <button type="button" onClick={play} aria-label={playing ? tr("Пауза") : tr("Играть")}
        className="w-9 h-9 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center active:opacity-90">
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>
      <span className="text-caption text-subtle tabular-nums flex items-center gap-1">
        {video ? <Video className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}{current && s.duration ? `${fmtTime(s.time)} / ${fmtTime(s.duration)}` : fmtTime(idea.voice!.duration)}
      </span>
    </div>
  );
}

export default function ProfileIdeas({ bestiary = false }: { bestiary?: boolean }) {
  const [files, setFiles] = useState<File[]>([]);
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.id === params.get("tab")) ? params.get("tab") : "top") as Tab;
  const [items, setItems] = useState<IdeaItem[] | null>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [count, setCount] = useState(0);
  const [admin, setAdmin] = useState(false);
  const [vibe, setVibe] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const sections = useSections();
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (t: Tab, p: number) => {
    const req = ++reqRef.current;
    setLoading(true);
    try {
      const d = await api.getIdeas(t, p, PAGE, bestiary);
      if (req !== reqRef.current) return;
      setItems((prev) => (p === 1 || !prev ? d.items : [...prev, ...d.items.filter((i) => !prev.some((x) => x.id === i.id))]));
      setPage(d.page); setPages(d.pages); setCount(d.count); setAdmin(d.is_admin); setVibe(d.my_vibe);
    } catch {
      if (req === reqRef.current) toast.error(tr("Не удалось загрузить идеи"));
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, [bestiary]);
  useEffect(() => { setItems(null); void load(tab, 1); }, [tab, load]);
  // Голосовая идея ещё расшифровывается — через несколько секунд перечитаем первую страницу.
  const pending = !!items?.some((i) => i.voice && !i.text && i.transcript === "pending");
  useEffect(() => {
    if (!pending) return;
    const t = window.setTimeout(() => void load(tab, 1), 6000);
    return () => window.clearTimeout(t);
  }, [pending, items, tab, load]);

  const patch = (idea: IdeaItem) => setItems((prev) => prev && prev.map((i) => (i.id === idea.id ? idea : i)));

  const vote = async (idea: IdeaItem, value: 1 | -1) => {
    if (busyId || idea.mine || idea.my_vote) return;
    setBusyId(idea.id);
    patch({ ...idea, my_vote: value, likes: idea.likes + (value > 0 ? 1 : 0), dislikes: idea.dislikes + (value < 0 ? 1 : 0) });
    try {
      const r = await api.ideaAction(idea.id, "vote", value);
      if (r.idea) patch(r.idea);
      if (typeof r.my_vibe === "number") setVibe(r.my_vibe);
      toast.success(tr("+5 к вайбометру"));
    } catch (e: any) {
      patch(idea);
      toast.error(e?.message || tr("Не получилось"));
    } finally { setBusyId(null); }
  };

  const adminAct = async (idea: IdeaItem, act: "done" | "hide") => {
    if (busyId) return;
    setBusyId(idea.id);
    try {
      const r = await api.ideaAction(idea.id, act);
      if (act === "hide" || (tab === "top" && r.idea?.status === "done") || (tab === "done" && r.idea?.status !== "done")) {
        setItems((prev) => prev && prev.filter((i) => i.id !== idea.id));
        setCount((c) => Math.max(0, c - 1));
      } else if (r.idea) patch(r.idea);
      toast.success(act === "hide" ? tr("Идея убрана") : r.idea?.status === "done" ? tr("Отмечено: реализовано") : tr("Отметка снята"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    } finally { setBusyId(null); }
  };

  const report = async (idea: IdeaItem) => {
    if (busyId) return;
    if (!(await confirmDialog(tr("Пожаловаться на эту идею? Её проверит модератор."), { ok: tr("Пожаловаться") }))) return;
    setBusyId(idea.id);
    try { await api.ideaAction(idea.id, "report"); toast.success(tr("Жалоба отправлена — спасибо")); }
    catch (e: any) { toast.error(e?.message || tr("Не получилось")); }
    finally { setBusyId(null); }
  };

  const submit = async () => {
    const text = draft.trim();
    if (sending || text.length < 3) return;
    setSending(true);
    try {
      if (bestiary) await api.createPetIdea(text, files);
      else await api.createIdea(text);
      setFiles([]);
      setDraft("");
      toast.success(bestiary ? tr("Предложение опубликовано в Бестиарии") : tr("Идея в ящике — спасибо!"));
      if (tab === "new" || tab === "mine") void load(tab, 1);
      else setParams({ tab: "mine" }, { replace: true });
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось отправить"));
    } finally { setSending(false); }
  };

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader
        title={bestiary ? tr("Бестиарий") : tr("Долгий ящик")}
        right={vibe !== null ? (
          <span className="shrink-0 min-w-10 h-10 px-1 inline-flex items-center justify-end gap-1 text-small text-subtle tabular-nums" title={tr("Ваш вайбометр")}>
            <Sparkles className="w-4 h-4 text-primary" />{vibe}
          </span>
        ) : undefined}
      />
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-xl mx-auto px-4 py-4 space-y-3">
          <section className="ui-card rounded-lg bg-surface-2 border border-border p-4">
            <textarea
              disabled={sending}
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 4000))}
              rows={3}
              placeholder={bestiary ? tr("Как выглядит питомец? Опишите характер и повадки") : tr("Что добавить, что поменять, что бесит?")}
              className="w-full resize-none bg-background border border-border rounded-md px-3 py-2.5 text-body focus:outline-none focus:border-amber placeholder:text-muted-foreground"
            />
            {bestiary && <BestiaryPicker files={files} onChange={setFiles} busy={sending} />}
            <p className="mt-2 text-caption text-subtle leading-snug">
              {bestiary ? tr("Описание, фото и видео увидят все. Ваше имя видно только администраторам и поддержке WYX. За голос вы получите +5 вайба, за каждый лайк вашей идеи — +10.") : tr("Идею увидят все — без вашего имени. Голос за чужую идею: +5 к вайбометру, лайк вашей: +10 вам.")}
            </p>
            <div className="mt-2 flex justify-end">
              <button type="button" onClick={submit} disabled={sending || draft.trim().length < 3}
                className="shrink-0 h-10 px-4 rounded-md bg-primary text-primary-foreground text-small font-medium flex items-center gap-2 active:opacity-90 disabled:opacity-50">
                <Send className="w-4 h-4" />{sending ? tr("Отправляю…") : tr("Предложить")}
              </button>
            </div>
          </section>

          {!bestiary && <label className="ui-card rounded-lg bg-surface-2 border border-border px-4 py-3 flex items-center gap-3 cursor-pointer">
            <span className="flex-1 min-w-0">
              <span className="block text-body">{tr("Показывать в списке чатов")}</span>
              <span className="block text-caption text-subtle leading-snug">{tr("Строка «Долгий ящик» над чатами")}</span>
            </span>
            <input type="checkbox" className="w-5 h-5 accent-primary shrink-0"
              checked={sections.ideabox}
              onChange={async (e) => { if (!(await setSection("ideabox", e.target.checked))) toast.error(tr("Не удалось сохранить")); }} />
          </label>}

          <div className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
                  onClick={() => setParams({ tab: t.id }, { replace: true })}
                  className={cn("shrink-0 h-9 px-3 rounded-full text-small font-medium border",
                    tab === t.id ? "bg-primary text-primary-foreground border-primary" : "border-border text-foreground active:bg-surface-3")}>
                  {tr(t.label)}
                </button>
              ))}
          </div>

          {items === null ? (
            <p className="py-10 text-center text-small text-subtle">{tr("Загружаю…")}</p>
          ) : items.length === 0 ? (
            <p className="py-10 text-center text-small text-subtle">{tr(EMPTY[tab])}</p>
          ) : (
            <ul className="space-y-2">
              {items.map((idea, i) => (
                <li key={idea.id} className="ui-card rounded-lg bg-surface-2 border border-border p-3.5">
                  <div className="flex items-start gap-3">
                    {tab === "top" && <span className="shrink-0 w-6 text-h2 text-subtle tabular-nums">{i + 1}</span>}
                    <div className="min-w-0 flex-1">
                      {!!idea.pet_media?.length && <BestiaryGallery items={idea.pet_media} />}
                      {idea.voice && <VoiceIdea idea={idea} />}
                      {idea.text ? (
                        <p className="text-body whitespace-pre-wrap break-words">{idea.text}</p>
                      ) : idea.voice ? (
                        <p className="text-small text-subtle italic">
                          {idea.transcript === "pending" ? tr(idea.voice.video ? "Расшифровываю видео…" : "Расшифровываю голосовое…")
                            : idea.transcript === "error" ? tr("Не удалось расшифровать голосовое")
                            : tr("В голосовом не разобрать слов")}
                        </p>
                      ) : null}
                      <p className="mt-1.5 text-caption text-subtle flex flex-wrap gap-x-2">
                        <span>{dateFmt(idea.created_at)}</span>
                        {idea.status === "done" && <span className="text-online">✓ {tr("реализовано")}{idea.done_at ? ` ${dateFmt(idea.done_at)}` : ""}</span>}
                        {idea.mine && <span>{tr("ваша идея")}</span>}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <VoteBtn up count={idea.likes} chosen={idea.my_vote > 0} disabled={idea.mine || !!idea.my_vote || busyId === idea.id} onClick={() => vote(idea, 1)} />
                    <VoteBtn count={idea.dislikes} chosen={idea.my_vote < 0} disabled={idea.mine || !!idea.my_vote || busyId === idea.id} onClick={() => vote(idea, -1)} />
                    {!idea.mine && !admin && (
                      <button type="button" onClick={() => report(idea)} disabled={busyId === idea.id} aria-label={tr("Пожаловаться")}
                        className="ml-auto h-9 w-9 rounded-md text-subtle flex items-center justify-center active:bg-surface-3 disabled:opacity-50">
                        <Flag className="w-4 h-4" />
                      </button>
                    )}
                    {admin && (
                      <span className="ml-auto flex gap-2">
                        <button type="button" onClick={() => adminAct(idea, "done")} disabled={busyId === idea.id}
                          className="h-9 px-3 rounded-md bg-surface-4 text-small font-medium flex items-center gap-1.5 active:opacity-80 disabled:opacity-50">
                          {idea.status === "done" ? <><Undo2 className="w-4 h-4" />{tr("Снять")}</> : <><Check className="w-4 h-4" />{tr("Реализовано")}</>}
                        </button>
                        <button type="button" onClick={() => adminAct(idea, "hide")} disabled={busyId === idea.id} aria-label={tr("Убрать идею")}
                          className="h-9 w-9 rounded-md bg-surface-4 text-destructive flex items-center justify-center active:opacity-80 disabled:opacity-50">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {items && page < pages && (
            <button type="button" onClick={() => load(tab, page + 1)} disabled={loading}
              className="w-full h-11 rounded-md border border-border text-small font-medium active:bg-surface-3 disabled:opacity-50">
              {loading ? tr("Загружаю…") : tr("Показать ещё ({n})", { n: count - items.length })}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function VoteBtn({ up, count, chosen, disabled, onClick }: { up?: boolean; count: number; chosen: boolean; disabled: boolean; onClick: () => void }) {
  const Icon = up ? ThumbsUp : ThumbsDown;
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={chosen} aria-label={up ? tr("Нравится") : tr("Не нравится")}
      className={cn("h-9 px-3 rounded-md border text-small font-medium tabular-nums flex items-center gap-1.5 active:opacity-80",
        chosen ? "bg-primary text-primary-foreground border-primary" : "border-border text-foreground",
        disabled && !chosen && "opacity-60")}>
      <Icon className="w-4 h-4" />{count}
    </button>
  );
}
