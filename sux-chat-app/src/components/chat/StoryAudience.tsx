import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, Loader2, Search, Users } from "lucide-react";
import { api, type StoryContact } from "@/api/client";
import Identicon from "@/components/Identicon";
import { t } from "@/lib/i18n";

/** Выбор собеседников, которые увидят историю. Тёмная шторка поверх редактора. */
export default function StoryAudience({ audience, onClose, onSave, withAll = true }: {
  audience: string[] | null;
  onClose: () => void;
  onSave: (selected: string[] | null) => void;
  /** Переключатель «Все собеседники / Выбранные» (в редакторе он в настройках). */
  withAll?: boolean;
}) {
  const [all, setAll] = useState(withAll && audience === null);
  const [selected, setSelected] = useState(audience ?? []);
  const [contacts, setContacts] = useState<StoryContact[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let attached = true;
    setFailed(false);
    void api.getStoryContacts().then((items) => {
      if (!attached) return;
      setContacts(items);
      const eligible = new Set(items.map((item) => item.id));
      setSelected((current) => current.filter((id) => eligible.has(id)));
    }).catch(() => { if (attached) setFailed(true); });
    return () => { attached = false; };
  }, [retry]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? contacts?.filter((contact) => contact.username.toLowerCase().includes(needle)) : contacts;
  }, [contacts, query]);

  return <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/50" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label={t("Кто увидит историю")}
      className={`story-sheet flex ${all || contacts?.length === 0 ? "" : "h-[min(78%,640px)]"} w-full max-w-md flex-col rounded-t-[28px] bg-[#1c1c1f] pb-[max(12px,var(--kb-sab,var(--sab)))] text-white shadow-[0_-8px_32px_rgba(0,0,0,0.45)]`}
      onClick={(event) => event.stopPropagation()}>
      <div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />
      <header className="flex shrink-0 items-center gap-1 px-2 py-1">
        <button type="button" className="grid size-11 place-items-center rounded-full text-white/80 active:bg-white/10" aria-label={t("Назад")} onClick={onClose}><ChevronLeft size={24} /></button>
        <h2 className="flex-1 text-base font-semibold">{t("Кто увидит историю")}</h2>
        {!all && !!selected.length && <span className="pr-4 text-sm tabular-nums text-white/60">{selected.length}</span>}
      </header>
      {withAll && <div className="mx-4 mb-3 flex shrink-0 rounded-full bg-white/10 p-1">
        {([{ value: true, label: "Все собеседники" }, { value: false, label: "Выбранные" }] as const).map(({ value, label }) =>
          <button type="button" key={label} aria-pressed={all === value} onClick={() => setAll(value)}
            className="min-h-9 flex-1 rounded-full text-sm font-semibold text-white/70 aria-pressed:bg-white aria-pressed:text-black">{t(label)}</button>)}
      </div>}
      {all && <p className="px-6 pb-4 text-sm text-white/60">{t("Историю увидят люди с подтверждённым возрастом 18+, с которыми у вас есть личная переписка.")}</p>}
      {!all && contacts && contacts.length > 6 && <label className="mx-4 mb-2 flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-white/10 px-4 text-white/60">
        <Search size={18} aria-hidden />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Поиск")} aria-label={t("Поиск")}
          className="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/45" />
      </label>}
      <div className={`min-h-0 flex-1 overflow-y-auto px-2 ${all ? "hidden" : ""} ${contacts?.length === 0 ? "pb-6" : ""}`}>
        {failed ? <div className="grid justify-items-center gap-3 px-6 py-8 text-center">
            <p className="text-sm text-white/70">{t("Не удалось загрузить собеседников")}</p>
            <button type="button" className="min-h-11 rounded-full bg-white/10 px-5 text-sm font-semibold" onClick={() => setRetry((value) => value + 1)}>{t("Повторить")}</button>
          </div>
          : !contacts ? <Loader2 className="mx-auto my-8 animate-spin text-white/60" aria-label={t("Загрузка…")} />
          : contacts.length === 0 ? <div className="grid justify-items-center gap-3 px-6 py-8 text-center">
            <span className="grid size-14 place-items-center rounded-full bg-white/10 text-white/70"><Users size={26} /></span>
            <p className="text-sm text-white/70">{t("Пока нет собеседников с подтверждённым возрастом 18+")}</p>
            <p className="text-xs text-white/50">{t("Историю можно показать тем, с кем у вас есть личная переписка")}</p>
          </div>
          : shown?.length === 0 ? <p className="px-4 py-8 text-center text-sm text-white/60">{t("Никого не нашли")}</p>
          : shown?.map((contact) => {
            const checked = selected.includes(contact.id);
            return <button key={contact.id} type="button" aria-pressed={checked}
              className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 text-left active:bg-white/[0.06]"
              onClick={() => setSelected((items) => checked ? items.filter((id) => id !== contact.id) : [...items, contact.id])}>
              <Identicon id={contact.id} avatarUrl={contact.avatar_url} className="size-10" />
              <span className="min-w-0 flex-1 truncate text-[15px]">{contact.username}</span>
              <span className={`grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors ${checked ? "border-white bg-white text-black" : "border-white/40"}`}>
                {checked && <Check size={14} strokeWidth={3} />}
              </span>
            </button>;
          })}
      </div>
      {(all || !!contacts?.length) && <div className="shrink-0 px-4 pt-3">
        <button type="button" className="min-h-12 w-full rounded-full bg-white text-sm font-semibold text-black transition active:scale-[0.98] disabled:opacity-40"
          disabled={!all && !selected.length} onClick={() => onSave(all ? null : selected)}>
          {all || selected.length ? t("Готово") : t("Отметьте хотя бы одного")}
        </button>
      </div>}
    </section>
  </div>;
}
