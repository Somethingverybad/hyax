import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Lock, Plus } from "lucide-react";
import { toast } from "sonner";
import { api, type StoryInfo } from "@/api/client";
import Identicon from "@/components/Identicon";
import { t } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import StoryViewer from "./StoryViewer";

/** Истории видны над чатами. Несколько публикаций одного автора листаются подряд. */
export default function StoriesBar({ userId, premium }: { userId: string; premium: boolean }) {
  const [stories, setStories] = useState<StoryInfo[]>([]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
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
  const publish = async (file?: File) => {
    if (!file) return;
    setProgress(0);
    setBusy(true);
    try { await api.publishStory(file, setProgress); refresh(); toast.success(t("История опубликована")); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); setProgress(0); if (input.current) input.current.value = ""; }
  };
  const remove = async (id: string) => {
    try { await api.deleteStory(id); setStories((all) => all.filter((s) => s.id !== id)); setActiveIndex(null); }
    catch (e) { toast.error((e as Error).message); }
  };
  return <>
    <div className="flex gap-3 overflow-x-auto px-4 py-3 border-b border-border shrink-0" aria-label={t("Истории")}>
      <button type="button" disabled={busy} onClick={() => {
        if (premium) input.current?.click();
        else toast.info(t("Доступно для премиум"));
      }} className="min-w-[62px] shrink-0 flex flex-col items-center gap-1 text-xs text-foreground">
        <span className="w-14 h-14 rounded-full border border-dashed border-primary flex items-center justify-center text-primary">
          {!premium ? <Lock size={18} /> : busy ? <Loader2 className="animate-spin" /> : <Plus />}
        </span>
        <span>{busy ? progress >= 100 ? t("Обработка…") : `${progress}%` : t("Моя история")}</span>
        {!premium && <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] text-subtle">{t("Доступно для премиум")}</span>}
      </button>
      {authors.map((author) => <button key={author.author_id} type="button" onClick={() => setActiveIndex(stories.findIndex((item) => item.author_id === author.author_id))}
        className="w-[62px] shrink-0 flex flex-col items-center gap-1 text-xs text-foreground">
        <span className="w-14 h-14 rounded-full overflow-hidden p-[3px] ring-2 ring-primary flex items-center justify-center">
          <Identicon id={author.author_id} avatarUrl={author.avatar_url || undefined} className="w-full h-full !rounded-full object-cover" />
        </span>
        <span className="w-full truncate text-center">{author.author_id === userId ? t("Вы") : author.username}</span>
      </button>)}
    </div>
    {busy && <div className="px-4 pb-2" role="status" aria-label={t("Загрузка истории")}>
      <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden"><div className="h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} /></div>
      <span className="text-xs text-subtle">{progress >= 100 ? t("Обработка видео…") : `${t("Загрузка истории")}: ${progress}%`}</span>
    </div>}
    {premium && <input ref={input} type="file" accept="image/*,video/mp4,video/quicktime" className="hidden" onChange={(e) => void publish(e.target.files?.[0])} />}
    {activeIndex !== null && stories[activeIndex] && <StoryViewer stories={stories} index={activeIndex} userId={userId}
      onIndex={setActiveIndex} onClose={() => setActiveIndex(null)} onDelete={remove}
      onStoryChange={(id, patch) => setStories((all) => all.map((item) => item.id === id ? { ...item, ...patch } : item))} />}
  </>;
}
