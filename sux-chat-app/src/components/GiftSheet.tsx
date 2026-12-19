import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Check, ChevronRight, Crown, Gift, Loader2, Shield, Sparkles, X } from "lucide-react";
import {
  api,
  mediaUrl,
  type AppIconEditionInfo,
  type AuraCatalogItem,
  type CollectibleSeriesInfo,
  type PetEditionInfo,
} from "@/api/client";
import { Aura, AURA_STYLE_NAMES } from "@/components/Aura";
import Identicon from "@/components/Identicon";
import PetSprite from "@/components/pets/PetSprite";
import PzdCoin from "@/components/PzdCoin";
import { findAppIconDef } from "@/lib/appIcon";
import { canSeePurchases } from "@/lib/device";
import { getLang, t } from "@/lib/i18n";
import { loadPack, type PetPack } from "@/lib/pets";
import { readCache, writeCache } from "@/lib/session-cache";

interface GiftSheetProps {
  peer: { id: string; username: string; avatar_url?: string | null; aura_color?: string | null };
  chatId?: string | null;
  onClose: () => void;
}

type SelectedGift =
  | { kind: "pet"; item: PetEditionInfo }
  | { kind: "acc"; item: PetEditionInfo }
  | { kind: "aura"; item: AuraCatalogItem }
  | { kind: "icon"; item: AppIconEditionInfo }
  | { kind: "card"; item: CollectibleSeriesInfo };

type GiftTab = "all" | "pets" | "hats" | "auras" | "icons" | "cards";

const ACC_LABELS: Record<string, string> = {
  santa_hat: "Новогодняя шапка",
  bow_head: "Бантик",
  flower: "Цветок",
  crown: "Корона",
  hat: "Шляпа",
  headband: "Повязка",
  top_hat: "Цилиндр",
  star: "Звезда",
  cap: "Кепка",
  headphones: "Наушники",
  bandana: "Бандана",
};

const RARITY_LABELS: Record<CollectibleSeriesInfo["rarity"], string> = {
  common: "Обычная",
  rare: "Редкая",
  epic: "Эпическая",
  legendary: "Легендарная",
};

/**
 * Единое окно «Подарки» для собеседника:
 * для всех — WYX Premium, питомцы и иконки за PZD;
 * для администратора — выдача любых предметов (питомцы, шапки/украшения, ауры, иконки и коллекционные карточки).
 */
export default function GiftSheet({ peer, chatId, onClose }: GiftSheetProps) {
  const navigate = useNavigate();
  const lang = getLang();
  const cached = readCache<{ pzd_balance?: number; role?: string }>("user");
  const [balance, setBalance] = useState<number>(cached?.pzd_balance ?? 0);
  const [isAdmin, setIsAdmin] = useState<boolean>(cached?.role === "admin");
  const [editions, setEditions] = useState<PetEditionInfo[]>([]);
  const [accEditions, setAccEditions] = useState<PetEditionInfo[]>([]);
  const [auraCatalog, setAuraCatalog] = useState<AuraCatalogItem[]>([]);
  const [iconEditions, setIconEditions] = useState<AppIconEditionInfo[]>([]);
  const [cardSeries, setCardSeries] = useState<CollectibleSeriesInfo[]>([]);
  const [packs, setPacks] = useState<Record<string, PetPack>>({});
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<GiftTab>("all");
  const [selected, setSelected] = useState<SelectedGift | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const allowed = canSeePurchases() || isAdmin;

  useEffect(() => {
    if (!allowed) { setLoading(false); return; }
    let alive = true;
    const initialAdmin = cached?.role === "admin";
    Promise.all([
      api.listPetGifts(peer.id).catch(() => ({ gifts: [], editions: [] as PetEditionInfo[], is_admin: false })),
      api.listIconGifts({ targetId: peer.id }).catch(() => ({ gifts: [], editions: [] as AppIconEditionInfo[], is_admin: false })),
      api.listAuraGiftCatalog(peer.id).catch(() => ({ gifts: [], catalog: [] as AuraCatalogItem[], is_admin: false })),
      api.getPzdWallet().catch(() => null),
      initialAdmin ? api.listCollectibleSeries(peer.id).catch(() => [] as CollectibleSeriesInfo[]) : Promise.resolve(null),
    ]).then(async ([petsRes, iconsRes, aurasRes, wallet, seriesInitial]) => {
      if (!alive) return;
      const admin = Boolean(petsRes.is_admin || iconsRes.is_admin || aurasRes.is_admin || initialAdmin);
      setIsAdmin(admin);

      const allPetEditions = petsRes.editions || [];
      const pets = allPetEditions.filter((e) => !e.species.startsWith("acc:") && (admin || (e.price_pzd || 0) > 0));
      const accs = allPetEditions.filter((e) => e.species.startsWith("acc:") && (admin || (e.price_pzd || 0) > 0));
      setEditions(pets);
      setAccEditions(accs);

      const packSpecies = new Set(pets.map((e) => e.species));
      if (accs.length > 0) packSpecies.add("cat");
      for (const sp of packSpecies) {
        loadPack(sp).then((p) => { if (alive) setPacks((m) => ({ ...m, [sp]: p })); }).catch(() => {});
      }

      const icons = (iconsRes.editions || []).filter((e) => admin || (e.price_pzd || 0) > 0);
      setIconEditions(icons);

      if (admin) {
        setAuraCatalog(aurasRes.catalog || []);
        const cards = seriesInitial ?? (await api.listCollectibleSeries(peer.id).catch(() => [] as CollectibleSeriesInfo[]));
        if (alive) setCardSeries(cards);
      } else {
        setAuraCatalog([]);
        setCardSeries([]);
      }

      if (wallet) {
        setBalance(wallet.balance);
        const cur = readCache<Record<string, unknown>>("user");
        if (cur) writeCache("user", { ...cur, pzd_balance: wallet.balance, vibe: wallet.vibe });
      }
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [peer.id]);

  const petTitle = (species: string) => {
    const p = packs[species];
    return p?.name?.[lang] || p?.name?.ru || species;
  };

  const accTitle = (species: string) => {
    const accId = species.startsWith("acc:") ? species.slice(4) : species;
    const catAcc = packs.cat?.accessories?.[accId];
    if (catAcc?.name) {
      return catAcc.name[lang] || catAcc.name.ru || t(ACC_LABELS[accId] || accId);
    }
    return t(ACC_LABELS[accId] || accId);
  };

  const auraTitle = (item: AuraCatalogItem) => t(AURA_STYLE_NAMES[item.style] || item.title || item.style);

  const iconTitle = (ed: AppIconEditionInfo) => {
    const def = findAppIconDef(ed.icon_id);
    return t(def?.label || ed.title || ed.icon_id);
  };

  const selectedPrice = !selected || isAdmin
    ? 0
    : (selected.kind === "pet" || selected.kind === "acc" || selected.kind === "icon")
      ? (selected.item.price_pzd || 0)
      : 0;

  const selectedTitle = !selected
    ? ""
    : selected.kind === "pet"
      ? petTitle(selected.item.species)
      : selected.kind === "acc"
        ? accTitle(selected.item.species)
        : selected.kind === "aura"
          ? auraTitle(selected.item)
          : selected.kind === "icon"
            ? iconTitle(selected.item)
            : selected.item.title;

  const sendSelectedGift = async () => {
    if (!selected || sending) return;
    if (!isAdmin && balance < selectedPrice) {
      onClose();
      navigate("/profile/pzd");
      return;
    }
    setSending(true);
    try {
      const cleanNote = note.trim() || undefined;
      if (selected.kind === "pet" || selected.kind === "acc") {
        const res = await api.buyPetEdition({
          species: selected.item.species,
          target_id: peer.id,
          chat_id: chatId || undefined,
          note: cleanNote,
          admin_grant: isAdmin || undefined,
        });
        setBalance(res.balance);
        const cur = readCache<Record<string, unknown>>("user");
        if (cur) writeCache("user", { ...cur, pzd_balance: res.balance });
        if (selected.kind === "acc") {
          toast.success(t("Украшение «{name}» отправлено @{user}", {
            name: accTitle(selected.item.species),
            user: peer.username,
          }));
        } else if (selected.item.edition_size > 0) {
          toast.success(t("Подарок «{name}» №{n} отправлен @{user}", {
            name: petTitle(selected.item.species),
            n: res.gift.serial,
            user: peer.username,
          }));
        } else {
          toast.success(t("Питомец «{name}» отправлен @{user}", {
            name: petTitle(selected.item.species),
            user: peer.username,
          }));
        }
      } else if (selected.kind === "aura") {
        await api.grantAuraGift({
          profile_id: peer.id,
          style: selected.item.style,
          note: cleanNote,
          chat_id: chatId || undefined,
          from_gift_sheet: true,
        });
        toast.success(t("Аура «{name}» отправлена @{user}", {
          name: auraTitle(selected.item),
          user: peer.username,
        }));
      } else if (selected.kind === "icon") {
        const res = await api.sendIconGift({
          icon_id: selected.item.icon_id,
          target_id: peer.id,
          chat_id: chatId || undefined,
          note: cleanNote,
          admin_grant: isAdmin || undefined,
        });
        setBalance(res.balance);
        const cur = readCache<Record<string, unknown>>("user");
        if (cur) writeCache("user", { ...cur, pzd_balance: res.balance });
        toast.success(t("Иконка «{name}» отправлена @{user}", {
          name: iconTitle(selected.item),
          user: peer.username,
        }));
      } else if (selected.kind === "card") {
        const card = await api.issueCollectibleCard(selected.item.id, {
          profile_id: peer.id,
          username: peer.username,
          note: cleanNote,
          chat_id: chatId || undefined,
          from_gift_sheet: true,
        });
        toast.success(
          selected.item.edition_size > 0
            ? t("Карточка «{name}» №{n} отправлена @{user}", {
                name: selected.item.title,
                n: card.serial,
                user: peer.username,
              })
            : t("Карточка «{name}» отправлена @{user}", {
                name: selected.item.title,
                user: peer.username,
              }),
        );
      }
      onClose();
    } catch (e: any) {
      if (e?.code === "insufficient_pzd") {
        toast.error(e.message || t("Недостаточно PZD"));
        onClose();
        navigate("/profile/pzd");
      } else {
        toast.error(e?.message || t("Не удалось отправить подарок"));
      }
    } finally {
      setSending(false);
    }
  };

  if (!allowed) return null;

  const tabs: { id: GiftTab; label: string; count?: number }[] = [
    { id: "all", label: t("Все") },
    { id: "pets", label: t("Питомцы"), count: editions.length },
    ...(accEditions.length > 0 ? [{ id: "hats" as GiftTab, label: t("Шапки"), count: accEditions.length }] : []),
    ...(auraCatalog.length > 0 ? [{ id: "auras" as GiftTab, label: t("Ауры"), count: auraCatalog.length }] : []),
    ...(iconEditions.length > 0 ? [{ id: "icons" as GiftTab, label: t("Иконки"), count: iconEditions.length }] : []),
    ...(cardSeries.length > 0 ? [{ id: "cards" as GiftTab, label: t("Карточки"), count: cardSeries.length }] : []),
  ];

  const renderRightBadge = (owned: boolean | undefined, pricePzd?: number) => {
    if (owned) {
      return (
        <span className="px-2 py-1 rounded-full bg-surface-3 text-caption font-medium text-subtle inline-flex items-center gap-1 shrink-0">
          <Check className="w-3.5 h-3.5" />
        </span>
      );
    }
    if (isAdmin) {
      return (
        <span className="px-2.5 h-8 rounded-full bg-primary/15 text-primary text-caption font-bold inline-flex items-center gap-1 shrink-0">
          <Shield className="w-3.5 h-3.5" />
          {t("Админ")}
        </span>
      );
    }
    return (
      <span className="px-2.5 h-8 rounded-full bg-amber-500/15 text-amber-400 text-small font-bold tabular-nums inline-flex items-center gap-1 shrink-0">
        <PzdCoin size={14} />
        {pricePzd || 0}
      </span>
    );
  };

  const showPets = tab === "all" || tab === "pets";
  const showHats = (tab === "all" || tab === "hats") && accEditions.length > 0;
  const showAuras = (tab === "all" || tab === "auras") && auraCatalog.length > 0;
  const showIcons = (tab === "all" || tab === "icons") && iconEditions.length > 0;
  const showCards = (tab === "all" || tab === "cards") && cardSeries.length > 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm rounded-t-[24px] sm:rounded-[24px] bg-surface-4 p-4 pb-[calc(var(--sab,0px)+16px)] sm:pb-4 space-y-3 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Шапка */}
        <div className="flex items-center gap-2">
          {selected && (
            <button
              type="button"
              onClick={() => { setSelected(null); setNote(""); }}
              className="w-8 h-8 rounded-full bg-surface-2 grid place-items-center text-foreground shrink-0"
              aria-label={t("Назад")}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <span className="text-h2 flex-1 truncate">
            {selected
              ? t("Подарить @{name}", { name: peer.username })
              : t("Подарки для @{name}", { name: peer.username })}
          </span>
          <button
            type="button"
            onClick={() => { onClose(); navigate("/profile/pzd"); }}
            className="h-7 px-2.5 rounded-full bg-amber-500/15 text-amber-400 text-caption font-bold tabular-nums inline-flex items-center gap-1 shrink-0 active:opacity-80"
            title={t("Кошелёк PZD")}
          >
            <PzdCoin size={14} />
            {balance}
          </button>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full grid place-items-center text-subtle shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        {selected ? (
          /* Подтверждение выбранного подарка */
          <div className="space-y-3">
            <div className="rounded-2xl bg-surface-2 p-4 flex flex-col items-center text-center relative overflow-hidden">
              <span aria-hidden className="absolute inset-x-0 top-0 h-2/3 bg-[radial-gradient(circle_at_50%_55%,hsl(var(--primary)/0.18),transparent_70%)] pointer-events-none" />
              <div className="relative h-[138px] flex items-center justify-center">
                {selected.kind === "pet" ? (
                  <PetSprite species={selected.item.species} pose="purr" scale={0.56} />
                ) : selected.kind === "acc" ? (
                  <PetSprite species="cat" pose="purr" sex="f" acc={[selected.item.species.slice(4)]} scale={0.56} />
                ) : selected.kind === "aura" ? (
                  <Aura active owner={{ aura_color: peer.aura_color, aura_style: selected.item.style }} size={86}>
                    <Identicon id={peer.id} avatarUrl={peer.avatar_url} className="w-[86px] h-[86px] rounded-full" />
                  </Aura>
                ) : selected.kind === "icon" ? (
                  <img
                    src={findAppIconDef(selected.item.icon_id)?.preview || `/app-icons/${selected.item.icon_id}.png`}
                    alt={selectedTitle}
                    className="w-24 h-24 rounded-[22%] object-cover shadow-xl border border-white/10"
                  />
                ) : (
                  <img
                    src={mediaUrl(selected.item.artwork_url)}
                    alt={selectedTitle}
                    className="h-[124px] w-[88px] rounded-xl object-cover shadow-xl border border-white/15"
                  />
                )}
              </div>
              <p className="relative text-h2 font-semibold">{selectedTitle}</p>
              <p className="relative text-caption text-subtle mt-0.5">
                {(selected.kind === "pet" || selected.kind === "acc" || selected.kind === "icon") && selected.item.edition_size > 0
                  ? t("Лимитка · осталось {n} из {total}", {
                      n: Math.max(0, selected.item.edition_size - selected.item.issued),
                      total: selected.item.edition_size,
                    })
                  : selected.kind === "card" && selected.item.edition_size > 0
                    ? t("Карточка · осталось {n} из {total}", {
                        n: Math.max(0, selected.item.edition_size - selected.item.issued_count),
                        total: selected.item.edition_size,
                      })
                    : selected.kind === "acc"
                      ? t("Украшение для питомца · остаётся навсегда")
                      : selected.kind === "aura"
                        ? t("Подарочная аура · остаётся навсегда")
                        : selected.kind === "icon"
                          ? t("Иконка приложения · остаётся навсегда")
                          : selected.kind === "card"
                            ? t("Коллекционная карточка · остаётся навсегда")
                            : t("Подарочный питомец · остаётся навсегда")}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-caption text-subtle">{t("Поздравление (необязательно)")}</label>
              <input
                type="text"
                maxLength={140}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  selected.kind === "pet"
                    ? t("Например: йоу, держи кореша!")
                    : t("Например: с наступающим!")
                }
                className="w-full h-11 px-3.5 rounded-xl bg-surface-2 text-body text-foreground placeholder:text-subtle outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>

            <div className="rounded-xl bg-surface-2 px-3.5 py-2.5 flex items-center justify-between text-small">
              <span className="text-subtle">{t("Стоимость")}</span>
              {isAdmin ? (
                <span className="font-bold text-primary inline-flex items-center gap-1.5">
                  <Shield className="w-4 h-4" />
                  {t("Бесплатно (админ)")}
                </span>
              ) : (
                <span className="font-bold text-amber-400 tabular-nums inline-flex items-center gap-1.5">
                  <PzdCoin size={16} />
                  {selectedPrice} PZD
                </span>
              )}
            </div>

            {!isAdmin && balance < selectedPrice ? (
              <div className="space-y-2">
                <p className="text-caption text-center text-amber-400">
                  {t("Не хватает ещё {n} PZD — пополните кошелёк или накопите вайбом", {
                    n: selectedPrice - balance,
                  })}
                </p>
                <button
                  type="button"
                  onClick={() => { onClose(); navigate("/profile/pzd"); }}
                  className="w-full h-12 rounded-xl bg-amber-400 text-[#231a08] font-semibold flex items-center justify-center gap-2 active:opacity-90"
                >
                  <PzdCoin size={18} />
                  {t("Пополнить PZD")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendSelectedGift()}
                className="w-full h-12 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-60 active:opacity-90"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Gift className="w-4 h-4" />}
                {sending
                  ? t("Отправляем…")
                  : isAdmin
                    ? t("Подарить бесплатно")
                    : t("Подарить за {n} PZD", { n: selectedPrice })}
              </button>
            )}
          </div>
        ) : (
          /* Список всех категорий подарков */
          <div className="space-y-3">
            {!loading && tabs.length > 2 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1">
                {tabs.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`h-7 px-3 rounded-full text-caption font-semibold shrink-0 transition-colors inline-flex items-center gap-1 ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-surface-2 text-subtle hover:text-foreground"
                      }`}
                    >
                      <span>{item.label}</span>
                      {typeof item.count === "number" && (
                        <span className={`text-[10px] tabular-nums ${active ? "opacity-85" : "opacity-60"}`}>
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {tab === "all" && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate(`/profile/premium?to=${encodeURIComponent(peer.username)}`);
                }}
                className="w-full rounded-xl bg-surface-2 p-3.5 flex items-center gap-3 text-left active:scale-[0.99] transition-transform"
              >
                <span className="w-10 h-10 rounded-full bg-amber-500/15 text-amber-400 grid place-items-center shrink-0">
                  <Crown className="w-5 h-5" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-body font-semibold">WYX Premium</span>
                  <span className="block text-caption text-subtle">{t("Подарить подписку на 1, 3, 6 или 12 месяцев")}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-subtle shrink-0" />
              </button>
            )}

            {loading ? (
              <div className="rounded-xl bg-surface-2 p-6 flex items-center justify-center text-subtle">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
            ) : (
              <>
                {/* 1. Питомцы */}
                {showPets && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-caption font-semibold uppercase tracking-wide text-subtle">
                        {isAdmin ? t("Питомцы (админ)") : t("Питомцы за PZD")}
                      </span>
                    </div>
                    {editions.length === 0 ? (
                      <div className="rounded-xl bg-surface-2 p-4 text-center text-caption text-subtle">
                        {t("Пока нет доступных питомцев для подарка")}
                      </div>
                    ) : (
                      editions.map((ed) => {
                        const soldOut = ed.edition_size > 0 && ed.issued >= ed.edition_size;
                        const disabled = Boolean(ed.target_owned || soldOut);
                        const left = ed.edition_size > 0 ? Math.max(0, ed.edition_size - ed.issued) : null;
                        return (
                          <button
                            key={ed.species}
                            type="button"
                            disabled={disabled}
                            onClick={() => setSelected({ kind: "pet", item: ed })}
                            className="w-full rounded-xl bg-surface-2 p-3 flex items-center gap-3 text-left active:scale-[0.99] transition-transform disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            <div className="w-14 h-14 rounded-xl bg-surface-3/70 flex items-center justify-center shrink-0 overflow-hidden">
                              <PetSprite species={ed.species} pose="sit" scale={0.28} paused />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-body font-semibold truncate">{petTitle(ed.species)}</span>
                                {ed.edition_size > 0 ? (
                                  <span className="px-1.5 h-4 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[9px] font-bold leading-4 shrink-0">
                                    {t("Лимитка")}
                                  </span>
                                ) : (ed.price_pzd || 0) > 0 ? (
                                  <span className="px-1.5 h-4 rounded-full bg-amber-500/20 text-amber-800 dark:bg-amber-400/20 dark:text-amber-300 text-[9px] font-bold leading-4 shrink-0">
                                    {t("Особый")}
                                  </span>
                                ) : (
                                  <span className="px-1.5 h-4 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[9px] font-bold leading-4 shrink-0">
                                    {t("Событие")}
                                  </span>
                                )}
                              </div>
                              <span className="block text-caption text-subtle mt-0.5">
                                {ed.target_owned
                                  ? t("У @{name} уже есть", { name: peer.username })
                                  : soldOut
                                    ? t("Тираж закончился")
                                    : left !== null
                                      ? t("Осталось {n} из {total}", { n: left, total: ed.edition_size })
                                      : (ed.price_pzd || 0) > 0
                                        ? t("Без лимита тиража")
                                        : t("Подарочный питомец")}
                              </span>
                            </div>
                            {renderRightBadge(ed.target_owned, ed.price_pzd)}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {/* 2. Шапки и украшения */}
                {showHats && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-caption font-semibold uppercase tracking-wide text-subtle">
                        {isAdmin ? t("Шапки и украшения (админ)") : t("Шапки и украшения")}
                      </span>
                    </div>
                    {accEditions.map((ed) => {
                      const accId = ed.species.slice(4);
                      const soldOut = ed.edition_size > 0 && ed.issued >= ed.edition_size;
                      const disabled = Boolean(ed.target_owned || soldOut);
                      const left = ed.edition_size > 0 ? Math.max(0, ed.edition_size - ed.issued) : null;
                      return (
                        <button
                          key={ed.species}
                          type="button"
                          disabled={disabled}
                          onClick={() => setSelected({ kind: "acc", item: ed })}
                          className="w-full rounded-xl bg-surface-2 p-3 flex items-center gap-3 text-left active:scale-[0.99] transition-transform disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <div className="w-14 h-14 rounded-xl bg-surface-3/70 flex items-center justify-center shrink-0 overflow-hidden">
                            <PetSprite species="cat" pose="sit" sex="f" acc={[accId]} scale={0.28} paused />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-body font-semibold truncate">{accTitle(ed.species)}</span>
                              <span className="px-1.5 h-4 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[9px] font-bold leading-4 shrink-0">
                                {t("Гардероб")}
                              </span>
                            </div>
                            <span className="block text-caption text-subtle mt-0.5">
                              {ed.target_owned
                                ? t("У @{name} уже есть", { name: peer.username })
                                : soldOut
                                  ? t("Тираж закончился")
                                  : left !== null
                                    ? t("Осталось {n} из {total}", { n: left, total: ed.edition_size })
                                    : t("Украшение для питомца")}
                            </span>
                          </div>
                          {renderRightBadge(ed.target_owned, ed.price_pzd)}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 3. Ауры */}
                {showAuras && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-caption font-semibold uppercase tracking-wide text-subtle">
                        {t("Ауры (админ)")}
                      </span>
                    </div>
                    {auraCatalog.map((item) => {
                      const disabled = Boolean(item.target_owned);
                      return (
                        <button
                          key={item.style}
                          type="button"
                          disabled={disabled}
                          onClick={() => setSelected({ kind: "aura", item })}
                          className="w-full rounded-xl bg-surface-2 p-3 flex items-center gap-3 text-left active:scale-[0.99] transition-transform disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <div className="w-14 h-14 rounded-xl bg-surface-3/70 flex items-center justify-center shrink-0">
                            <Aura active owner={{ aura_color: peer.aura_color, aura_style: item.style }} size={38}>
                              <Identicon id={peer.id} avatarUrl={peer.avatar_url} className="w-[38px] h-[38px] rounded-full" />
                            </Aura>
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-body font-semibold truncate">{auraTitle(item)}</span>
                              <span className="px-1.5 h-4 rounded-full bg-purple-500/18 text-purple-800 dark:text-purple-300 text-[9px] font-bold leading-4 shrink-0 inline-flex items-center gap-0.5">
                                <Sparkles className="w-2.5 h-2.5" />
                                {t("Аура")}
                              </span>
                            </div>
                            <span className="block text-caption text-subtle mt-0.5">
                              {item.target_owned
                                ? t("У @{name} уже есть", { name: peer.username })
                                : item.auto === "premium"
                                  ? t("Стиль WYX Premium · навсегда")
                                  : t("Праздничная аура · навсегда")}
                            </span>
                          </div>
                          {renderRightBadge(item.target_owned)}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 4. Иконки приложения */}
                {showIcons && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-caption font-semibold uppercase tracking-wide text-subtle">
                        {isAdmin ? t("Иконки приложения (админ)") : t("Иконки приложения")}
                      </span>
                    </div>
                    {iconEditions.map((ed) => {
                      const def = findAppIconDef(ed.icon_id);
                      const soldOut = ed.edition_size > 0 && ed.issued >= ed.edition_size;
                      const disabled = Boolean(ed.target_owned || soldOut);
                      const left = ed.edition_size > 0 ? Math.max(0, ed.edition_size - ed.issued) : null;
                      return (
                        <button
                          key={ed.icon_id}
                          type="button"
                          disabled={disabled}
                          onClick={() => setSelected({ kind: "icon", item: ed })}
                          className="w-full rounded-xl bg-surface-2 p-3 flex items-center gap-3 text-left active:scale-[0.99] transition-transform disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <img
                            src={def?.preview || `/app-icons/${ed.icon_id}.png`}
                            alt={iconTitle(ed)}
                            className="w-13 h-13 rounded-[22%] object-cover bg-surface-3 border border-border shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-body font-semibold truncate">{iconTitle(ed)}</span>
                              {ed.edition_size > 0 && (
                                <span className="px-1.5 h-4 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[9px] font-bold leading-4 shrink-0">
                                  {t("Лимитка")}
                                </span>
                              )}
                            </div>
                            <span className="block text-caption text-subtle mt-0.5">
                              {ed.target_owned
                                ? t("У @{name} уже есть", { name: peer.username })
                                : soldOut
                                  ? t("Тираж закончился")
                                  : left !== null
                                    ? t("Осталось {n} из {total}", { n: left, total: ed.edition_size })
                                    : t("Подарочная иконка WYX")}
                            </span>
                          </div>
                          {renderRightBadge(ed.target_owned, ed.price_pzd)}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 5. Коллекционные карточки */}
                {showCards && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-caption font-semibold uppercase tracking-wide text-subtle">
                        {t("Коллекционные карточки (админ)")}
                      </span>
                    </div>
                    {cardSeries.map((s) => {
                      const soldOut = s.edition_size > 0 && s.issued_count >= s.edition_size;
                      const expired = Boolean(s.issue_until && new Date(s.issue_until).getTime() < Date.now());
                      const disabled = Boolean(s.target_owned || soldOut || expired);
                      const left = s.edition_size > 0 ? Math.max(0, s.edition_size - s.issued_count) : null;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => setSelected({ kind: "card", item: s })}
                          className="w-full rounded-xl bg-surface-2 p-3 flex items-center gap-3 text-left active:scale-[0.99] transition-transform disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <div className="w-11 h-15 rounded-lg bg-surface-3 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                            {s.artwork_url ? (
                              <img src={mediaUrl(s.artwork_url)} alt={s.title} className="w-full h-full object-cover" />
                            ) : (
                              <Gift className="w-4 h-4 text-subtle" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-body font-semibold truncate">{s.title}</span>
                              <span
                                className="px-1.5 h-4 rounded-full text-[9px] font-bold leading-4 shrink-0"
                                style={{
                                  background: `${s.accent || "#a78bfa"}26`,
                                  color: s.accent || "#c4b5fd",
                                }}
                              >
                                {t(RARITY_LABELS[s.rarity] || s.rarity)}
                              </span>
                            </div>
                            <span className="block text-caption text-subtle mt-0.5">
                              {s.target_owned
                                ? t("У @{name} уже есть", { name: peer.username })
                                : soldOut
                                  ? t("Тираж закончился")
                                  : expired
                                    ? t("Выпуск завершён")
                                    : left !== null
                                      ? t("Осталось {n} из {total}", { n: left, total: s.edition_size })
                                      : t("Выдано: {n}", { n: s.issued_count })}
                            </span>
                          </div>
                          {renderRightBadge(s.target_owned)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
