import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { api, mediaUrl, type CollectibleCardInfo } from "@/api/client";
import { t } from "@/lib/i18n";

/** Блок «Коллекция» в профиле человека: до 4 миниатюр и сколько всего; нажатие —
 *  его коллекция колесом (/profile/cards/<id>, только смотреть). Пусто — блока нет. */
export default function ProfileCollectionStrip({ profileId, onOpen }: { profileId: string; onOpen: () => void }) {
  const [cards, setCards] = useState<CollectibleCardInfo[] | null>(null);
  useEffect(() => {
    let alive = true;
    api.listCollectiblesOf(profileId).then((r) => { if (alive) setCards(r.cards); }).catch(() => { if (alive) setCards([]); });
    return () => { alive = false; };
  }, [profileId]);
  if (!cards?.length) return null;
  return (
    <article className="relative w-full rounded-lg bg-surface-4 p-3.5 text-left transition-opacity active:opacity-90 focus-within:ring-2 focus-within:ring-primary/50">
      <button
        type="button"
        onClick={onOpen}
        className="w-full flex items-center justify-between mb-2.5 text-left outline-none after:content-[''] after:absolute after:inset-0"
      >
        <span className="text-small font-semibold">{t("Коллекция")} · {cards.length}</span>
        <ChevronRight className="w-4 h-4 text-subtle" />
      </button>
      <div className="grid grid-cols-4 gap-2">
        {cards.slice(0, 4).map((c) => (
          <img key={c.id} src={mediaUrl(c.series.artwork_url)} alt={c.series.title} draggable={false}
            className="w-full aspect-[5/7] object-cover rounded-[10px] border border-white/15" />
        ))}
      </div>
    </article>
  );
}
