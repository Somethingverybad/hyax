import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Check, ChevronRight, Crown, Gift, Loader2, Shield, X } from "lucide-react";
import { api, type AppIconEditionInfo, type PetEditionInfo } from "@/api/client";
import PetSprite from "@/components/pets/PetSprite";
import PzdCoin from "@/components/PzdCoin";
import { findAppIconDef } from "@/lib/appIcon";
import { getLang, t } from "@/lib/i18n";
import { loadPack, type PetPack } from "@/lib/pets";
import { readCache, writeCache } from "@/lib/session-cache";
import { canSeePurchases } from "@/lib/device";

interface GiftSheetProps {
  peer: { id: string; username: string };
  chatId?: string | null;
  onClose: () => void;
}

type SelectedGift =
  | { kind: "pet"; item: PetEditionInfo }
  | { kind: "icon"; item: AppIconEditionInfo };

/**
 * Единое окно «Подарки» для собеседника: WYX Premium, лимитированные питомцы и иконки приложения.
 * Используется из меню чата (ChatWindow) и карточки профиля (UserProfileModal).
 */
export default function GiftSheet({ peer, chatId, onClose }: GiftSheetProps) {
  const navigate = useNavigate();
  const lang = getLang();
  const cached = readCache<{ pzd_balance?: number; role?: string }>("user");
  const [balance, setBalance] = useState<number>(cached?.pzd_balance ?? 0);
  const [isAdmin, setIsAdmin] = useState<boolean>(cached?.role === "admin");
  const [editions, setEditions] = useState<PetEditionInfo[]>([]);
  const [iconEditions, setIconEditions] = useState<AppIconEditionInfo[]>([]);
  const [packs, setPacks] = useState<Record<string, PetPack>>({});
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<SelectedGift | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const allowed = canSeePurchases() || isAdmin;

  useEffect(() => {
    if (!allowed) { setLoading(false); return; }
    let alive = true;
    Promise.all([
      api.listPetGifts(peer.id).catch(() => ({ gifts: [], editions: [] as PetEditionInfo[], is_admin: false })),
      api.listIconGifts({ targetId: peer.id }).catch(() => ({ gifts: [], editions: [] as AppIconEditionInfo[], is_admin: false })),
      api.getPzdWallet().catch(() => null),
    ]).then(([petsRes, iconsRes, wallet]) => {
      if (!alive) return;
      const admin = Boolean(petsRes.is_admin || iconsRes.is_admin || cached?.role === "admin");
      setIsAdmin(admin);
      const list = (petsRes.editions || []).filter((e) => !e.species.startsWith("acc:") && (admin || (e.price_pzd || 0) > 0));
      setEditions(list);
      for (const e of list) {
        loadPack(e.species).then((p) => { if (alive) setPacks((m) => ({ ...m, [e.species]: p })); }).catch(() => {});
      }
      const icons = (iconsRes.editions || []).filter((e) => admin || (e.price_pzd || 0) > 0);
      setIconEditions(icons);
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

  const iconTitle = (ed: AppIconEditionInfo) => {
    const def = findAppIconDef(ed.icon_id);
    return t(def?.label || ed.title || ed.icon_id);
  };

  const selectedPrice = !selected || isAdmin ? 0 : (selected.item.price_pzd || 0);

  const sendSelectedGift = async () => {
    if (!selected || sending) return;
    if (!isAdmin && balance < selectedPrice) {
      onClose();
      navigate("/profile/pzd");
      return;
    }
    setSending(true);
    try {
      if (selected.kind === "pet") {
        const res = await api.buyPetEdition({
          species: selected.item.species,
          target_id: peer.id,
          chat_id: chatId || undefined,
          note: note.trim() || undefined,
          admin_grant: isAdmin || undefined,
        });
        setBalance(res.balance);
        const cur = readCache<Record<string, unknown>>("user");
        if (cur) writeCache("user", { ...cur, pzd_balance: res.balance });
        const title = petTitle(selected.item.species);
        toast.success(t("Подарок «{name}» №{n} отправлен @{user}", {
          name: title,
          n: res.gift.serial,
          user: peer.username,
        }));
      } else {
        const res = await api.sendIconGift({
          icon_id: selected.item.icon_id,
          target_id: peer.id,
          chat_id: chatId || undefined,
          note: note.trim() || undefined,
          admin_grant: isAdmin || undefined,
        });
        setBalance(res.balance);
        const cur = readCache<Record<string, unknown>>("user");
        if (cur) writeCache("user", { ...cur, pzd_balance: res.balance });
        const title = iconTitle(selected.item);
        toast.success(t("Иконка «{name}» отправлена @{user}", {
          name: title,
          user: peer.username,
        }));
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
          /* Подтверждение подарка питомца или иконки */
          <div className="space-y-3">
            <div className="rounded-2xl bg-surface-2 p-4 flex flex-col items-center text-center relative overflow-hidden">
              <span aria-hidden className="absolute inset-x-0 top-0 h-2/3 bg-[radial-gradient(circle_at_50%_55%,hsl(var(--primary)/0.18),transparent_70%)] pointer-events-none" />
              <div className="relative h-[132px] flex items-center justify-center">
                {selected.kind === "pet" ? (
                  <PetSprite species={selected.item.species} pose="purr" scale={0.56} />
                ) : (
                  <img
                    src={findAppIconDef(selected.item.icon_id)?.preview || `/app-icons/${selected.item.icon_id}.png`}
                    alt={iconTitle(selected.item)}
                    className="w-24 h-24 rounded-[22%] object-cover shadow-xl border border-white/10"
                  />
                )}
              </div>
              <p className="relative text-h2 font-semibold">
                {selected.kind === "pet" ? petTitle(selected.item.species) : iconTitle(selected.item)}
              </p>
              {selected.item.edition_size > 0 ? (
                <p className="relative text-caption text-subtle mt-0.5">
                  {t("Лимитка · осталось {n} из {total}", {
                    n: Math.max(0, selected.item.edition_size - selected.item.issued),
                    total: selected.item.edition_size,
                  })}
                </p>
              ) : selected.kind === "icon" ? (
                <p className="relative text-caption text-subtle mt-0.5">
                  {t("Иконка приложения · остаётся навсегда")}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label className="block text-caption text-subtle">{t("Поздравление (необязательно)")}</label>
              <input
                type="text"
                maxLength={140}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={selected.kind === "icon" ? t("Например: с наступающим!") : t("Например: йоу, держи кореша!")}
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
                  {selected.item.price_pzd} PZD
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
          /* Список подарков: WYX Premium + Питомцы + Иконки приложения */
          <div className="space-y-3">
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

            <div className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-caption font-semibold uppercase tracking-wide text-subtle">
                  {isAdmin ? t("Питомцы (админ)") : t("Питомцы за PZD")}
                </span>
              </div>
              {loading ? (
                <div className="rounded-xl bg-surface-2 p-5 flex items-center justify-center text-subtle">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : editions.length === 0 ? (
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
                        <PetSprite species={ed.species} pose="sit" scale={0.28} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-body font-semibold truncate">{petTitle(ed.species)}</span>
                          <span className="px-1.5 h-4 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[9px] font-bold leading-4 shrink-0">
                            {t("Лимитка")}
                          </span>
                        </div>
                        <span className="block text-caption text-subtle mt-0.5">
                          {ed.target_owned
                            ? t("У @{name} уже есть", { name: peer.username })
                            : soldOut
                              ? t("Тираж закончился")
                              : left !== null
                                ? t("Осталось {n} из {total}", { n: left, total: ed.edition_size })
                                : t("Лимитированный питомец")}
                        </span>
                      </div>
                      {ed.target_owned ? (
                        <span className="px-2 py-1 rounded-full bg-surface-3 text-caption font-medium text-subtle inline-flex items-center gap-1 shrink-0">
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      ) : isAdmin ? (
                        <span className="px-2.5 h-8 rounded-full bg-primary/15 text-primary text-caption font-bold inline-flex items-center gap-1 shrink-0">
                          <Shield className="w-3.5 h-3.5" />
                          {t("Админ")}
                        </span>
                      ) : (
                        <span className="px-2.5 h-8 rounded-full bg-amber-500/15 text-amber-400 text-small font-bold tabular-nums inline-flex items-center gap-1 shrink-0">
                          <PzdCoin size={14} />
                          {ed.price_pzd}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {!loading && iconEditions.length > 0 && (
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
                      {ed.target_owned ? (
                        <span className="px-2 py-1 rounded-full bg-surface-3 text-caption font-medium text-subtle inline-flex items-center gap-1 shrink-0">
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      ) : isAdmin ? (
                        <span className="px-2.5 h-8 rounded-full bg-primary/15 text-primary text-caption font-bold inline-flex items-center gap-1 shrink-0">
                          <Shield className="w-3.5 h-3.5" />
                          {t("Админ")}
                        </span>
                      ) : (
                        <span className="px-2.5 h-8 rounded-full bg-amber-500/15 text-amber-400 text-small font-bold tabular-nums inline-flex items-center gap-1 shrink-0">
                          <PzdCoin size={14} />
                          {ed.price_pzd}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
