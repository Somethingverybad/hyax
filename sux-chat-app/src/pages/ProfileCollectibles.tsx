import { useEffect, useState } from "react";
import ScreenHeader from "@/components/ScreenHeader";
import CollectibleCard from "@/components/CollectibleCard";
import { api, mediaUrl, type CollectibleCardInfo } from "@/api/client";
import { t } from "@/lib/i18n";

export default function ProfileCollectibles() {
  const [cards, setCards] = useState<CollectibleCardInfo[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.listCollectibles().then((items) => {
      setCards(items);
      setSelected((current) => current || items[0]?.id || null);
    }).catch((reason) => setError((reason as Error).message || t("Не удалось загрузить карточки")));
  }, []);

  const active = cards?.find((card) => card.id === selected);
  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader title={t("Коллекционные карточки")} />
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-6">
        {error && <p className="text-small text-destructive">{error}</p>}
        {cards === null && !error && <p className="text-small text-subtle">{t("Загрузка…")}</p>}
        {cards?.length === 0 && <div className="py-16 text-center text-subtle">
          <p className="text-lg font-semibold text-foreground">{t("Коллекция пока пуста")}</p>
          <p className="mt-2 text-small">{t("Полученные от авторов карточки появятся здесь.")}</p>
        </div>}
        {active && <section className="space-y-4">
          <CollectibleCard card={active} />
          <div className="max-w-[360px] mx-auto text-center">
            <h2 className="text-lg font-semibold">{active.series.title}</h2>
            <p className="text-small text-subtle">{t("Автор")}: @{active.series.creator || "—"} · №{active.serial}/{active.series.edition_size}</p>
            {active.series.description && <p className="mt-3 text-small whitespace-pre-wrap">{active.series.description}</p>}
            <button type="button" className="mt-4 text-small text-primary font-medium"
              onClick={() => window.dispatchEvent(new CustomEvent("hyax:collectible-gift-preview", { detail: active }))}>
              {t("Посмотреть получение")}
            </button>
          </div>
        </section>}
        {!!cards?.length && <section className="max-w-[520px] mx-auto">
          <h3 className="mb-3 text-small font-semibold">{t("Моя коллекция")} · {cards.length}</h3>
          <div className="grid grid-cols-3 gap-3">
            {cards.map((card) => <button key={card.id} type="button"
              onClick={() => setSelected(card.id)} aria-label={`${card.series.title}, №${card.serial}`}
              className={`overflow-hidden rounded-lg border text-left ${selected === card.id ? "border-primary" : "border-border"}`}>
              <img src={mediaUrl(card.series.artwork_url)} alt="" className="w-full aspect-[5/7] object-cover" />
              <span className="block truncate px-2 py-1.5 text-caption font-medium">{card.series.title}</span>
            </button>)}
          </div>
        </section>}
      </div>
    </div>
  );
}
