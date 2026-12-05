import { useEffect, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { api, type StoryContact } from "@/api/client";
import Identicon from "@/components/Identicon";
import { t } from "@/lib/i18n";

export default function StoryAudience({ audience, onClose, onSave }: {
  audience: string[] | null;
  onClose: () => void;
  onSave: (selected: string[] | null) => void;
}) {
  const [all, setAll] = useState(audience === null);
  const [selected, setSelected] = useState(audience ?? []);
  const [contacts, setContacts] = useState<StoryContact[]>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let attached = true;
    void api.getStoryContacts().then((items) => {
      if (!attached) return;
      setContacts(items);
      const eligible = new Set(items.map((item) => item.id));
      setSelected((current) => current.filter((id) => eligible.has(id)));
    }).catch(() => { if (attached) setFailed(true); });
    return () => { attached = false; };
  }, []);

  return <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/65" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label={t("Кто увидит историю")}
      className="flex max-h-[80dvh] w-full max-w-md flex-col rounded-t-3xl bg-surface-2 text-foreground pb-[max(8px,var(--sab))]"
      onClick={(event) => event.stopPropagation()}>
      <header className="flex shrink-0 items-center justify-between px-4 py-3">
        <h2 className="font-semibold">{t("Кто увидит историю")}</h2>
        <button type="button" className="grid h-11 w-11 place-items-center" aria-label={t("Закрыть")} onClick={onClose}><X size={22} /></button>
      </header>
      <div className="flex shrink-0 gap-2 px-4 pb-3">
        {([{ value: true, label: "Все собеседники" }, { value: false, label: "Выбранные" }] as const).map(({ value, label }) =>
          <button type="button" key={label} aria-pressed={all === value}
            className={`flex-1 rounded-full px-3 py-2 text-sm ${all === value ? "bg-primary text-primary-foreground" : "bg-surface-3"}`}
            onClick={() => setAll(value)}>{t(label)}</button>)}
      </div>
      {all ? <p className="px-4 pb-4 text-sm text-subtle">{t("Историю увидят люди с подтверждённым возрастом 18+, с которыми у вас есть личная переписка.")}</p>
        : <div className="min-h-0 overflow-y-auto px-4 pb-3">
          {failed ? <p className="py-3 text-sm text-subtle">{t("Не удалось загрузить собеседников")}</p>
            : !contacts ? <Loader2 className="mx-auto my-3 animate-spin" />
            : contacts.length === 0 ? <p className="py-3 text-sm text-subtle">{t("Пока нет собеседников с подтверждённым возрастом 18+")}</p>
            : contacts.map((contact) => {
              const checked = selected.includes(contact.id);
              return <button key={contact.id} type="button" aria-pressed={checked}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-surface-3"
                onClick={() => setSelected((items) => checked ? items.filter((id) => id !== contact.id) : [...items, contact.id])}>
                <Identicon id={contact.id} avatarUrl={contact.avatar_url} className="h-8 w-8" />
                <span className="min-w-0 flex-1 truncate">{contact.username}</span>{checked && <Check size={18} />}
              </button>;
            })}
        </div>}
      <button type="button" className="mx-4 mb-2 min-h-11 shrink-0 rounded-full bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50"
        disabled={!all && (!contacts || !selected.length)} onClick={() => onSave(all ? null : selected)}>{t("Готово")}</button>
    </section>
  </div>;
}
