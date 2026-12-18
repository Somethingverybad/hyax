import { useEffect, useRef, useState, type CSSProperties, type TouchEvent as ReactTouchEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { X, Gift } from "lucide-react";
import { toast } from "sonner";
import { api, type AppIconGift, type AuraGift, type CollectibleCardInfo, type PetGift } from "@/api/client";
import {
  addOwnedAppIcon,
  canDeviceSwitchAlternateIcons,
  findAppIconDef,
  isAppIconSupportedOnDevice,
  rememberOwnedAppIcons,
  setAppIcon,
} from "@/lib/appIcon";
import { Aura, AURA_STYLE_NAMES } from "./Aura";
import Identicon from "./Identicon";
import { readCache, writeCache } from "@/lib/session-cache";
import { canSeePurchases } from "@/lib/device";
import { getLang, t } from "@/lib/i18n";
import { loadPack, rememberMyPet, storePetOf, useMyPet, type PetPack } from "@/lib/pets";
import { onUserMessage } from "@/lib/userSocket";
import CollectibleCard from "./CollectibleCard";
import PetSprite from "./pets/PetSprite";
import GiftFireworks from "./GiftFireworks";
import { activateCardMotion } from "@/lib/cardMotion";
import "./CollectibleGiftHost.css";

const seenId = (card: CollectibleCardInfo) => card.reveal_revision ? `${card.id}:${card.reveal_revision}` : card.id;
const isAccGift = (species: string) => species.startsWith("acc:");
const SANTA_HAT_SPECIES = new Set(["bunny", "cat", "dog", "frog", "kitty", "misa", "popoi", "rabbit", "snowman", "tree", "bloodsucker", "strawberry"]);

/** Подарок в очереди: коллекционная карточка, лимитированный питомец (chat/pet_editions.py),
 *  аура (chat/aura_gifts.py) или иконка приложения (chat/icon_gifts.py). */
type Present =
  | { kind: "card"; card: CollectibleCardInfo }
  | { kind: "pet"; gift: PetGift }
  | { kind: "aura"; gift: AuraGift }
  | { kind: "icon"; gift: AppIconGift };
type Me = { id: string; avatar_url?: string | null; aura_color?: string | null };

/** Новые подарки показываем по одному. Карточку — один раз для аккаунта на этом
 *  устройстве (localStorage); питомца — пока сервер не отметит подарок принятым. */
export default function CollectibleGiftHost() {
  const location = useLocation();
  const navigate = useNavigate();
  const inFlight = useRef(false);
  const [ownerId, setOwnerId] = useState("");
  const [me, setMe] = useState<Me | null>(null);
  const [queue, setQueue] = useState<Present[]>([]);
  const hasQueueRef = useRef(false);
  hasQueueRef.current = queue.length > 0;
  const [packs, setPacks] = useState<Record<string, PetPack>>({});
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<null | "apply" | "keep">(null);
  const busyRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const myPet = useMyPet(ownerId || null);
  const present = queue[0];

  const lastCheckAtRef = useRef(0);

  useEffect(() => {
    if (location.pathname === "/auth" || !localStorage.getItem("access_token")) return;
    let active = true;
    const checkGifts = (force = false) => {
      if (!active || inFlight.current || hasQueueRef.current) return;
      if (location.pathname === "/auth" || !localStorage.getItem("access_token")) return;
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < 20_000) return;
      lastCheckAtRef.current = now;
      inFlight.current = true;
      canDeviceSwitchAlternateIcons().catch(() => false).then((capable) =>
        Promise.all([
          api.getProfile(),
          api.listCollectibles(),
          api.listPetGifts().catch(() => ({ gifts: [] as PetGift[] })),
          api.listAuraGifts().catch(() => [] as AuraGift[]),
          api.listIconGifts({ capable }).catch(() => ({ gifts: [] as AppIconGift[] })),
        ]),
      ).then(async ([profile, cards, pets, auras, icons]) => {
        rememberOwnedAppIcons(icons.gifts.map((g) => g.icon_id));
        if (!active || hasQueueRef.current) return;
        const key = `hyax:collectibles:seen:${profile.id}`;
        let seen: string[] = [];
        try { seen = JSON.parse(localStorage.getItem(key) || "[]"); } catch { /* пустой список */ }
        setOwnerId(profile.id);
        setMe(profile as unknown as Me);
        const newPets = pets.gifts.filter((g) => !g.seen);
        for (const g of newPets) {
          if (!isAccGift(g.species)) loadPack(g.species).then((p) => setPacks((m) => ({ ...m, [g.species]: p }))).catch(() => {});
        }
        const unseenIcons = icons.gifts.filter((g) => !g.seen).reverse();
        const readyIcons: AppIconGift[] = [];
        for (const g of unseenIcons) {
          if (await isAppIconSupportedOnDevice(g.icon_id)) readyIcons.push(g);
        }
        if (!active || hasQueueRef.current) return;
        const nextQueue: Present[] = [
          ...newPets.map((gift): Present => ({ kind: "pet", gift })),
          ...readyIcons.map((gift): Present => ({ kind: "icon", gift })),
          // Старые сверху: неон раньше пламени, как выданы.
          ...auras.filter((g) => !g.seen).reverse().map((gift): Present => ({ kind: "aura", gift })),
          ...cards.filter((item) => !item.seen && !seen.includes(seenId(item))).reverse().map((card): Present => ({ kind: "card", card })),
        ];
        if (nextQueue.length > 0) setQueue(nextQueue);
      }).catch(() => {}).finally(() => { inFlight.current = false; });
    };

    checkGifts(false);
    const onFocus = () => checkGifts(false);
    const onVisibility = () => { if (!document.hidden) checkGifts(true); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    const interval = window.setInterval(() => { if (!document.hidden) checkGifts(true); }, 45_000);
    return () => {
      active = false;
      inFlight.current = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(interval);
    };
  }, [location.pathname]);

  useEffect(() => {
    const preview = (event: Event) => {
      const selected = (event as CustomEvent<CollectibleCardInfo>).detail;
      if (selected?.id) setQueue([{ kind: "card", card: selected }]);
    };
    window.addEventListener("hyax:collectible-gift-preview", preview);
    return () => window.removeEventListener("hyax:collectible-gift-preview", preview);
  }, []);

  // Мгновенный показ подаренного предмета по WebSocket (без ожидания 45с опроса).
  useEffect(() => {
    return onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as {
        type?: string;
        gift?: PetGift | AppIconGift | AuraGift;
        card?: CollectibleCardInfo;
      } | undefined;
      if (payload?.type === "pet_gift" && payload.gift?.id) {
        const g = payload.gift as PetGift;
        if (!isAccGift(g.species)) loadPack(g.species).then((p) => setPacks((m) => ({ ...m, [g.species]: p }))).catch(() => {});
        setQueue((prev) => (prev.some((x) => x.kind === "pet" && x.gift.id === g.id) ? prev : [{ kind: "pet", gift: g }, ...prev]));
        return;
      }
      if (payload?.type === "aura_gift" && payload.gift?.id) {
        const g = payload.gift as AuraGift;
        setQueue((prev) => (prev.some((x) => x.kind === "aura" && x.gift.id === g.id) ? prev : [{ kind: "aura", gift: g }, ...prev]));
        return;
      }
      if (payload?.type === "card_gift" && payload.card?.id) {
        const c = payload.card;
        setQueue((prev) => (prev.some((x) => x.kind === "card" && x.card.id === c.id) ? prev : [{ kind: "card", card: c }, ...prev]));
        return;
      }
      if (payload?.type === "icon_gift" && payload.gift?.id) {
        const g = payload.gift as AppIconGift;
        addOwnedAppIcon(g.icon_id);
        void isAppIconSupportedOnDevice(g.icon_id).then((ok) => {
          if (!ok) return;
          setQueue((prev) => (prev.some((x) => x.kind === "icon" && x.gift.id === g.id) ? prev : [{ kind: "icon", gift: g }, ...prev]));
        });
      }
    });
  }, []);

  const rememberCardSeenLocal = (card: CollectibleCardInfo) => {
    if (!ownerId) return;
    const key = `hyax:collectibles:seen:${ownerId}`;
    try {
      const seen = JSON.parse(localStorage.getItem(key) || "[]") as string[];
      localStorage.setItem(key, JSON.stringify([...new Set([...seen, seenId(card)])].slice(-500)));
    } catch { /* Показ подарка не должен зависеть от хранилища */ }
  };

  const dismissCard = async (card: CollectibleCardInfo, openCollection = false) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await api.markCollectibleSeen(card.id);
      rememberCardSeenLocal(card);
    } catch {
      rememberCardSeenLocal(card);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    setQueue((items) => items.slice(1));
    if (openCollection && queue.length <= 1) navigate("/profile/cards");
  };

  /** Принять сразу всю очередь подарков одним нажатием (если накопилось несколько). */
  const dismissAll = async () => {
    if (busyRef.current || queue.length === 0) return;
    busyRef.current = true;
    setBusy(true);
    const snapshot = [...queue];
    try {
      await Promise.allSettled(
        snapshot.map((item) => {
          if (item.kind === "card") {
            rememberCardSeenLocal(item.card);
            return api.markCollectibleSeen(item.card.id);
          }
          if (item.kind === "pet") return api.acceptPetGift(item.gift.id, false);
          if (item.kind === "icon") {
            addOwnedAppIcon(item.gift.icon_id);
            return api.acceptIconGift(item.gift.id, false);
          }
          return api.acceptAuraGift(item.gift.id, false);
        }),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    setQueue([]);
  };

  /** Питомец: «Принять и выбрать» делает его текущим питомцем, «Оставить в коллекции» и крестик — только принимают подарок. */
  const dismissPet = async (gift: PetGift, apply: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setBusyAction(apply ? "apply" : "keep");
    try {
      const pet = await api.acceptPetGift(gift.id, apply);
      if (apply && pet) { rememberMyPet(pet); if (ownerId) storePetOf(ownerId, pet, true); }
    } catch { /* сеть: покажем снова при следующем входе */ } finally {
      busyRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
    setQueue((items) => items.slice(1));
  };

  /** Аура: «Надеть» — сразу на аватар, крестик — только отмечает подарок (надеть можно в «Профиль → Аура»). */
  const dismissAura = async (gift: AuraGift, apply: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const style = await api.acceptAuraGift(gift.id, apply);
      if (apply) writeCache("user", { ...(readCache<object>("user") || {}), aura_style: style });
    } catch { /* сеть: покажем снова при следующем входе */ } finally {
      busyRef.current = false;
      setBusy(false);
    }
    setQueue((items) => items.slice(1));
  };

  /** Иконка приложения: «Установить иконку» применяет иконку на этом устройстве, «Оставить текущую» — сохраняет в коллекцию. */
  const dismissIcon = async (gift: AppIconGift, apply: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setBusyAction(apply ? "apply" : "keep");
    addOwnedAppIcon(gift.icon_id);
    try {
      await api.acceptIconGift(gift.id, apply);
      if (apply) {
        const res = await setAppIcon(gift.icon_id);
        if (res.needsNativeUpdate) {
          toast.info(t("Иконка сохранена — переключить её можно после обновления приложения"));
        } else if (res.ok) {
          toast.success(t("Иконка изменена"));
        } else if (res.error) {
          toast.error(res.error);
        }
      }
    } catch { /* сеть: покажем снова при следующем входе */ } finally {
      busyRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
    setQueue((items) => items.slice(1));
  };

  const tapProps = (fn: () => void) => ({
    onTouchStart: (e: ReactTouchEvent<HTMLButtonElement>) => {
      const touch = e.changedTouches[0];
      touchStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
    },
    onTouchEnd: (e: ReactTouchEvent<HTMLButtonElement>) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const touch = e.changedTouches[0];
      if (!start || !touch) return;
      if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) < 18) {
        e.preventDefault();
        if (!busyRef.current) fn();
      }
    },
    onClick: fn,
  });

  if (!present) return null;
  const lang = getLang();
  const isAccessory = present.kind === "pet" && isAccGift(present.gift.species);
  const accId = isAccessory ? present.gift.species.slice(4) : "";
  const previewSpecies = isAccessory
    ? (myPet?.species && (accId !== "santa_hat" || SANTA_HAT_SPECIES.has(myPet.species)) ? myPet.species : "cat")
    : (present.kind === "pet" ? present.gift.species : "");
  const pack = present.kind === "pet" && !isAccessory ? packs[present.gift.species] : undefined;
  const petName = isAccessory
    ? (accId === "santa_hat" ? t("Новогодняя шапка") : accId)
    : (pack ? pack.name[lang] || pack.name.ru : "");
  const iconDef = present.kind === "icon" ? findAppIconDef(present.gift.icon_id) : undefined;
  const close = () => (present.kind === "card" ? void dismissCard(present.card)
    : present.kind === "pet" ? void dismissPet(present.gift, false)
    : present.kind === "icon" ? void dismissIcon(present.gift, false)
    : void dismissAura(present.gift, false));
  const label = present.kind === "card"
    ? t("Новая карточка в подарок")
    : present.kind === "pet"
      ? (isAccessory ? (accId === "santa_hat" ? t("Новогодняя шапка в подарок") : t("Новое украшение в подарок")) : t("Новый питомец в подарок"))
      : present.kind === "icon"
        ? t("Новая иконка в подарок")
        : t("Новая аура в подарок");

  return <div className="cc-gift-backdrop" role="dialog" aria-modal="true"
    aria-label={label}>
    {/* Салют с виброоткликом — заново на каждый подарок в очереди. */}
    <GiftFireworks runKey={present.kind === "card" ? `c:${present.card.id}` : `${present.kind[0]}:${present.gift.id}`} />
    <div className="cc-gift-panel">
      <button type="button" className="cc-gift-close" aria-label={t("Закрыть")} disabled={busy} {...tapProps(close)}><X size={20} /></button>
      <div className="cc-gift-fx" aria-hidden="true">
        <div className="cc-gift-rays" />
        {Array.from({ length: 10 }, (_, i) => <i key={i} className="cc-gift-spark" style={{ "--i": i, "--x": `${(i * 79) % 80 + 10}%`, "--y": `${(i * 43) % 62 + 22}%` } as CSSProperties} />)}
      </div>
      <div className="cc-gift-kicker"><Gift size={16} /> WYX</div>
      {present.kind === "card" ? <>
        <h2>{t("Новая карточка в подарок")}</h2>
        <p>{t("Тебе выдали коллекционную карточку")}</p>
        <div className="cc-gift-reveal"><CollectibleCard card={present.card} /></div>
        <div className="cc-gift-actions">
          <button type="button" className="cc-gift-action" disabled={busy} {...tapProps(() => { void activateCardMotion().finally(() => void dismissCard(present.card, true)); })}>{busy ? `${t("Принять подарок")}…` : t("Принять подарок")}</button>
          {queue.length > 1 && (
            <button type="button" className="cc-gift-action cc-gift-action--secondary" disabled={busy} {...tapProps(() => void dismissAll())}>
              {t("Принять все ({n})", { n: queue.length })}
            </button>
          )}
        </div>
      </> : present.kind === "icon" ? <>
        <h2>{t("Новая иконка в подарок")}</h2>
        <p>
          {present.gift.source === "premium" && canSeePurchases()
            ? t("Иконка для WYX Premium — остаётся навсегда")
            : t("Тебе подарили иконку приложения — она остаётся навсегда")}
        </p>
        <div className="cc-gift-reveal cc-gift-pet">
          <div className="cc-gift-pet-stage flex items-center justify-center">
            <img
              src={iconDef?.preview || `/app-icons/${present.gift.icon_id}.png`}
              alt={t(iconDef?.label || present.gift.title)}
              className="w-24 h-24 rounded-[22%] object-cover shadow-[0_14px_34px_rgba(0,0,0,0.45)] border border-white/15"
            />
          </div>
          <div className="cc-gift-pet-name">{t(iconDef?.label || present.gift.title)}</div>
          {present.gift.edition_size > 0 && (
            <div className="cc-gift-pet-serial">{t("№{n} из {total}", { n: present.gift.serial, total: present.gift.edition_size })}</div>
          )}
          {present.gift.note && <div className="cc-gift-pet-note">{present.gift.note}</div>}
        </div>
        <div className="cc-gift-actions">
          <button type="button" className="cc-gift-action" disabled={busy} {...tapProps(() => void dismissIcon(present.gift, true))}>
            {busy && busyAction === "apply" ? `${t("Установить иконку")}…` : t("Установить иконку")}
          </button>
          <button type="button" className="cc-gift-action cc-gift-action--secondary" disabled={busy} {...tapProps(() => void dismissIcon(present.gift, false))}>
            {busy && busyAction === "keep" ? `${t("Оставить текущую")}…` : t("Оставить текущую")}
          </button>
          {queue.length > 1 && (
            <button type="button" className="cc-gift-action cc-gift-action--secondary" disabled={busy} {...tapProps(() => void dismissAll())}>
              {t("Принять все ({n})", { n: queue.length })}
            </button>
          )}
        </div>
      </> : present.kind === "aura" ? <>
        <h2>{t("Новая аура в подарок")}</h2>
        <p>{present.gift.source === "premium" && canSeePurchases() ? t("Аура для WYX Premium — остаётся навсегда") : t("Тебе подарили ауру — она остаётся навсегда")}</p>
        <div className="cc-gift-reveal cc-gift-pet">
          <div className="cc-gift-aura-stage">
            <Aura active owner={{ aura_color: me?.aura_color, aura_style: present.gift.style }} size={104}>
              <Identicon id={me?.id || ownerId || "?"} avatarUrl={me?.avatar_url} className="w-[104px] h-[104px] rounded-full" />
            </Aura>
          </div>
          <div className="cc-gift-pet-name">{t(AURA_STYLE_NAMES[present.gift.style])}</div>
          {present.gift.note && <div className="cc-gift-pet-note">{present.gift.note}</div>}
        </div>
        <div className="cc-gift-actions">
          <button type="button" className="cc-gift-action" disabled={busy} {...tapProps(() => void dismissAura(present.gift, true))}>{busy ? `${t("Надеть ауру")}…` : t("Надеть ауру")}</button>
          {queue.length > 1 && (
            <button type="button" className="cc-gift-action cc-gift-action--secondary" disabled={busy} {...tapProps(() => void dismissAll())}>
              {t("Принять все ({n})", { n: queue.length })}
            </button>
          )}
        </div>
      </> : isAccessory ? <>
        <h2>{accId === "santa_hat" ? t("Новогодняя шапка в подарок") : t("Новое украшение в подарок")}</h2>
        <p>{t("Украшение для твоего питомца — остаётся навсегда")}</p>
        <div className="cc-gift-reveal cc-gift-pet">
          <div className="cc-gift-pet-stage">
            <PetSprite
              species={previewSpecies}
              pose="purr"
              coat={previewSpecies === myPet?.species ? myPet?.color : undefined}
              sex={previewSpecies === myPet?.species ? myPet?.sex : "f"}
              acc={[accId]}
              scale={0.9}
            />
          </div>
          <div className="cc-gift-pet-name">{petName}</div>
          {present.gift.note && <div className="cc-gift-pet-note">{present.gift.note}</div>}
        </div>
        <div className="cc-gift-actions">
          {myPet && (accId !== "santa_hat" || SANTA_HAT_SPECIES.has(myPet.species)) ? (
            <button type="button" className="cc-gift-action" disabled={busy} {...tapProps(() => void dismissPet(present.gift, true))}>
              {busy && busyAction === "apply" ? `${t("Надеть на питомца")}…` : t("Надеть на питомца")}
            </button>
          ) : null}
          <button type="button" className={myPet && (accId !== "santa_hat" || SANTA_HAT_SPECIES.has(myPet.species)) ? "cc-gift-action cc-gift-action--secondary" : "cc-gift-action"} disabled={busy} {...tapProps(() => void dismissPet(present.gift, false))}>
            {busy && busyAction === "keep" ? `${t("Оставить в гардеробе")}…` : t("Оставить в гардеробе")}
          </button>
          {queue.length > 1 && (
            <button type="button" className="cc-gift-action cc-gift-action--secondary" disabled={busy} {...tapProps(() => void dismissAll())}>
              {t("Принять все ({n})", { n: queue.length })}
            </button>
          )}
        </div>
      </> : <>
        <h2>{t("Новый питомец в подарок")}</h2>
        <p>{present.gift.source === "premium" && canSeePurchases() ? t("Лимитированный питомец для WYX Premium") : t("Тебе подарили лимитированного питомца")}</p>
        <div className="cc-gift-reveal cc-gift-pet">
          <div className="cc-gift-pet-stage"><PetSprite species={present.gift.species} pose="purr" sex="f" scale={0.9} /></div>
          <div className="cc-gift-pet-name">{petName}</div>
          {present.gift.edition_size > 0 && (
            <div className="cc-gift-pet-serial">{t("№{n} из {total}", { n: present.gift.serial, total: present.gift.edition_size })}</div>
          )}
          {present.gift.note && <div className="cc-gift-pet-note">{present.gift.note}</div>}
        </div>
        <div className="cc-gift-actions">
          <button type="button" className="cc-gift-action" disabled={busy} {...tapProps(() => void dismissPet(present.gift, true))}>{busy && busyAction === "apply" ? `${t("Принять и выбрать")}…` : t("Принять и выбрать")}</button>
          <button type="button" className="cc-gift-action cc-gift-action--secondary" disabled={busy} {...tapProps(() => void dismissPet(present.gift, false))}>{busy && busyAction === "keep" ? `${t("Оставить в коллекции")}…` : t("Оставить в коллекции")}</button>
          {queue.length > 1 && (
            <button type="button" className="cc-gift-action cc-gift-action--secondary" disabled={busy} {...tapProps(() => void dismissAll())}>
              {t("Принять все ({n})", { n: queue.length })}
            </button>
          )}
        </div>
      </>}
    </div>
  </div>;
}
