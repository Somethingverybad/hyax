import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api, mediaUrl, type StoryInfo } from "@/api/client";
import Identicon from "@/components/Identicon";
import { t } from "@/lib/i18n";
import { applog } from "@/lib/applog";

/** Истории видны над чатами. Несколько публикаций одного автора листаются подряд. */
export default function StoriesBar({ userId, premium }: { userId: string; premium: boolean }) {
  const [stories, setStories] = useState<StoryInfo[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [position, setPosition] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const refresh = () => { void api.getStories().then((items) => {
    setStories(items);
    applog.info(`stories loaded count=${items.length}`);
  }).catch((error) => applog.warn(`stories load failed: ${(error as Error).message}`)); };
  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [userId]);
  const authors = useMemo(() => [...new Map(stories.map((s) => [s.author_id, s])).values()], [stories]);
  const sequence = stories.filter((s) => s.author_id === active);
  const story = sequence[position];
  const next = () => {
    if (position + 1 < sequence.length) setPosition(position + 1);
    else { setActive(null); setPosition(0); }
  };
  useEffect(() => {
    if (!story || story.kind !== "image") return;
    const timer = window.setTimeout(next, 5000);
    return () => window.clearTimeout(timer);
  }, [story?.id]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActive(null);
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") setPosition((p) => Math.max(0, p - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, position, sequence.length]);
  const publish = async (file?: File) => {
    if (!file) return;
    setProgress(0);
    setBusy(true);
    try { await api.publishStory(file, setProgress); refresh(); toast.success(t("История опубликована")); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); setProgress(0); if (input.current) input.current.value = ""; }
  };
  const remove = async () => {
    if (!story) return;
    try { await api.deleteStory(story.id); setStories((all) => all.filter((s) => s.id !== story.id)); setActive(null); }
    catch (e) { toast.error((e as Error).message); }
  };
  if (!premium && !authors.length) return null;
  return <>
    <div className="flex gap-3 overflow-x-auto px-4 py-3 border-b border-border shrink-0" aria-label={t("Истории")}>
      {premium && <button type="button" disabled={busy} onClick={() => input.current?.click()} className="w-[62px] shrink-0 flex flex-col items-center gap-1 text-xs text-foreground">
        <span className="w-14 h-14 rounded-full border border-dashed border-primary flex items-center justify-center text-primary">{busy ? <Loader2 className="animate-spin" /> : <Plus />}</span>
        <span>{busy ? progress >= 100 ? t("Обработка…") : `${progress}%` : t("Моя история")}</span>
      </button>}
      {authors.map((author) => <button key={author.author_id} type="button" onClick={() => { setPosition(0); setActive(author.author_id); }}
        className="w-[62px] shrink-0 flex flex-col items-center gap-1 text-xs text-foreground">
        <span className="w-14 h-14 rounded-full p-[3px] ring-2 ring-primary flex items-center justify-center">
          <Identicon id={author.author_id} avatarUrl={author.avatar_url || undefined} className="w-full h-full rounded-full object-cover" />
        </span>
        <span className="w-full truncate text-center">{author.author_id === userId ? t("Вы") : author.username}</span>
      </button>)}
    </div>
    {busy && <div className="px-4 pb-2" role="status" aria-label={t("Загрузка истории")}>
      <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden"><div className="h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} /></div>
      <span className="text-xs text-subtle">{progress >= 100 ? t("Обработка видео…") : `${t("Загрузка истории")}: ${progress}%`}</span>
    </div>}
    <input ref={input} type="file" accept="image/*,video/mp4,video/quicktime" className="hidden" onChange={(e) => void publish(e.target.files?.[0])} />
    {story && createPortal(<div className="fixed inset-0 z-[200] bg-black flex items-center justify-center" role="dialog" aria-label={t("История")}>
      {story.kind === "image" ? <img key={story.id} src={mediaUrl(story.media_url)} alt="" className="max-w-full max-h-full object-contain" />
        : <video key={story.id} src={mediaUrl(story.media_url)} autoPlay playsInline controls onEnded={next} className="max-w-full max-h-full object-contain" />}
      <div className="absolute top-0 inset-x-0 p-4 pt-[max(16px,env(safe-area-inset-top))] text-white bg-gradient-to-b from-black/70 to-transparent">
        <div className="flex gap-1 mb-3">{sequence.map((s, i) => <span key={s.id} className={`h-1 flex-1 rounded-full ${i <= position ? "bg-white" : "bg-white/40"}`} />)}</div>
        <div className="flex items-center gap-2"><span className="font-medium flex-1">{story.username}</span>
          {story.author_id === userId && <button type="button" onClick={() => void remove()} aria-label={t("Удалить историю")}><Trash2 size={20} /></button>}
          <button type="button" onClick={() => setActive(null)} aria-label={t("Закрыть")}><X size={24} /></button>
        </div>
      </div>
      <button type="button" className="absolute left-0 top-24 bottom-0 w-1/3" aria-label={t("Предыдущая история")} onClick={() => setPosition((p) => Math.max(0, p - 1))} />
      <button type="button" className="absolute right-0 top-24 bottom-0 w-1/3" aria-label={t("Следующая история")} onClick={next} />
    </div>, document.body)}
  </>;
}
