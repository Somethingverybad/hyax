import { sceneFor, edits } from "@/lib/actionScenes";
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Crown, Search, Send, X } from "lucide-react";
import { api, actionName, type ChatActionInfo } from "@/api/client";
import { getLang, t } from "@/lib/i18n";
import { readCache } from "@/lib/session-cache";
import { cn } from "@/lib/utils";
import { useKeyboardHeight } from "@/lib/useKeyboardHeight";

let cache: ChatActionInfo[] | null = null;
let cacheAdult: boolean | null = null;
/** Каталог действий — один раз за сессию (меняется только в админке). Действия
 *  18+ сервер отдаёт только с галкой «Показывать 18+» — включил или выключил её,
 *  каталог перечитываем. */
export async function loadActions(force = false): Promise<ChatActionInfo[]> {
  const adult = !!readCache<{ allow_adult?: boolean }>("user")?.allow_adult;
  if (cache && !force && cacheAdult === adult) return cache;
  cache = await api.getActions();
  cacheAdult = adult;
  return cache;
}

/** Сетка действий («подмигнуть», «обнять»…) — для панели стикеров и меню сообщения. */
export const ActionGrid = ({ onPick, compact }: { onPick: (a: ChatActionInfo) => void; compact?: boolean }) => {
  const [list, setList] = useState<ChatActionInfo[]>(cache || []);
  const [premiumOpen, setPremiumOpen] = useState(false);
  const me = readCache<{ id: string; username?: string; avatar_url?: string; is_premium?: boolean; vibe?: number }>("user");
  const [q, setQ] = useState("");
  useEffect(() => { loadActions().then(setList).catch(() => {}); }, []);
  if (!list.length) return <p className="text-sm text-muted-foreground text-center py-6">{t("Загрузка…")}</p>;
  // Поиск — по названию на языке приложения и по-русски (кнопка и глагол).
  const s = q.trim().toLowerCase();
  const matches = list.filter(a => !s || [actionName(a, getLang()), a.name, a.name_en, a.verb].some(x => x?.toLowerCase().includes(s)));
  const premium = me?.is_premium === true ? list.filter(a => sceneFor(a.slug)) : [];
  const shown = matches.filter(a => a.slug !== "mog" && !a.slug.startsWith("edit-"));
  return (
    <div>
      <div className={cn("flex items-center gap-2", compact ? "mx-2 mt-2" : "mx-4 mt-3")}>
        <label className="flex flex-1 min-w-0 items-center gap-2 h-10 px-3 rounded-md bg-surface-4">
          <Search className="w-4 h-4 text-subtle shrink-0" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Поиск действия")} enterKeyHint="search"
            className="flex-1 min-w-0 bg-transparent outline-none text-body" />
          {q && <button type="button" onClick={() => setQ("")} aria-label={t("Очистить")} className="text-subtle"><X className="w-4 h-4" /></button>}
        </label>
        {premium.length > 0 && (
          <Dialog.Root open={premiumOpen} onOpenChange={setPremiumOpen}>
            <Dialog.Trigger className="flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 bg-amber-400/15 text-foreground text-sm font-semibold active:opacity-70">
              <Crown size={16} className="text-amber-500" /> Premium
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
              <Dialog.Content aria-describedby={undefined}
                className="fixed left-1/2 top-1/2 z-[111] flex w-[94vw] max-w-xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl motion-safe:animate-in motion-safe:fade-in"
                style={{ maxHeight: "min(84dvh, calc(100dvh - 2 * max(var(--sat, 0px), var(--sab, 0px)) - 16px))" }}>
                <div className="flex items-center justify-between pl-4 pr-2 py-2">
                  <Dialog.Title className="flex items-center gap-2 font-bold"><Crown size={20} className="text-amber-500" /> Premium</Dialog.Title>
                  <Dialog.Close aria-label={t("Закрыть")} className="p-2.5 rounded-full active:bg-surface-4"><X size={20} /></Dialog.Close>
                </div>
                <div className="grid auto-rows-max grid-cols-2 min-[520px]:grid-cols-3 gap-2 overflow-y-auto overscroll-contain px-3 pb-3">
                  {premium.map(a => {
                    const scene = sceneFor(a.slug)!;
                    const color = scene === "mog" ? "#bb98ff" : edits[scene][1];
                    const label = actionName(a, getLang());
                    return (
                      <div key={a.id} className="flex flex-col rounded-xl text-white overflow-hidden"
                        style={{ background: `radial-gradient(ellipse at top left, ${color}55, transparent 80%), #14121f` }}>
                        <button type="button" className="flex flex-1 flex-col gap-2 p-3 text-left active:opacity-70 focus-visible:outline-offset-[-3px]"
                          onClick={() => {
                            setPremiumOpen(false);
                            onPick(a);
                          }}>
                          <span className="flex w-full justify-between text-3xl">{a.emoji}<Send size={16} color={color} /></span>
                          <span className="text-sm leading-tight font-bold break-words max-w-full">{label}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        )}
      </div>
      {!shown.length && <p className="text-sm text-muted-foreground text-center py-6">{t("Ничего не найдено")}</p>}
    {/* Узкий экран — одна колонка: длинные названия («Послать лучи добра»,
        «Twirl at the temple») иначе обрезались многоточием. */}
    <div className={compact ? "grid grid-cols-1 min-[480px]:grid-cols-2 sm:grid-cols-3 gap-2 p-2" : "grid grid-cols-1 min-[480px]:grid-cols-2 gap-2 px-4 py-3"}>
      {shown.map((a) => (
        <button key={a.id} type="button" onClick={() => onPick(a)}
          className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-surface-4 text-left active:opacity-70">
          <span className="text-xl leading-none shrink-0">{a.emoji}</span>
          <span className="text-sm leading-snug break-words min-w-0">{actionName(a, getLang())}</span>
        </button>
      ))}
    </div>
    </div>
  );
};

/** Шторка «Действие для <ник>» из меню сообщения. */
const ActionSheet = ({ title, onClose, onPick }: { title: string; onClose: () => void; onPick: (a: ChatActionInfo) => void }) => {
  // Высота клавиатуры — из общего события: на iPhone --kb-* на корне нет.
  const kb = useKeyboardHeight();
  return (
  <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end md:items-center md:justify-center" onClick={onClose}>
    {/* Высота — в пределах видимой части над клавиатурой (поиск её открывает). */}
    <div className="bg-card border-t-2 md:border-2 border-border md:rounded-lg w-full md:w-[420px] flex flex-col pad-safe-bottom"
      style={{ maxHeight: `min(70%, calc(100% - ${kb}px - var(--sat, 0px) - 12px))` }}
      onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0">
        <span className="font-semibold flex-1 truncate">{title}</span>
        <button type="button" onClick={onClose} aria-label={t("Закрыть")}><X className="w-5 h-5" /></button>
      </div>
      <div className="flex-1 overflow-y-auto"><ActionGrid onPick={onPick} /></div>
    </div>
  </div>
  );
};

export default ActionSheet;
