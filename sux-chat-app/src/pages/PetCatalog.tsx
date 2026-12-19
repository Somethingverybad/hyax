import { useCallback, useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Check, ChevronLeft, ChevronRight, Compass, Crown, Hand, Pencil, PawPrint, Upload, Utensils, Volume2, X } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import Identicon from "@/components/Identicon";
import SoundPicker from "@/components/SoundPicker";
import PetSprite from "@/components/pets/PetSprite";
import CoatSwatches from "@/components/pets/CoatSwatches";
import PetRpgTab from "@/components/pets/PetRpgTab";
import PzdCoin from "@/components/PzdCoin";
import { api, type NotificationSoundInfo, type Pet, type PetAction, type PetEditionInfo } from "@/api/client";
import { hasPremiumProfile } from "@/lib/accounts";
import { canSeePurchases } from "@/lib/device";
import { confirmDialog } from "@/lib/confirm";
import { getLang, t } from "@/lib/i18n";
import { bySex, cachedPetOf, forgetPet, getLastActiveChatId, LIMITED_ACCESSORIES, LIMITED_KINDS, loadPack, moodInfo, packText, peekPack, PET_KINDS, petDisplayName, petRpgStatusLine, rememberMyPet, rememberPet, savePetFollow, storePetOf, tapSound, usePetFollow, wornAccessories, type PetPack, type PetSex, type PoseName } from "@/lib/pets";
import { readCache, writeCache } from "@/lib/session-cache";
import { useKeyboardHeight } from "@/lib/useKeyboardHeight";
import { cn } from "@/lib/utils";

function tickHaptic() {
  try {
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/haptics").then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light })).catch(() => {});
    } else if ("vibrate" in navigator) {
      navigator.vibrate(10);
    }
  } catch { /* не поддерживается */ }
}

function untilText(iso: string | null): string {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "";
  const h = Math.floor(ms / 3_600_000);
  return h >= 1 ? t("через {n} ч", { n: h }) : t("через {n} мин", { n: Math.max(1, Math.round(ms / 60_000)) });
}

const STEP = 18;
const ORIGIN = "50% 230%";
const SPIN_MS = 320;
const SWIPE_PX = 220;
const OFFSETS = [-2, -1, 0, 1, 2] as const;

function pickRandomPose(pack: PetPack, current?: PoseName): PoseName {
  const keys = Object.keys(pack.poses || {}) as PoseName[];
  const pool = keys.length > 1 ? keys.filter((k) => k !== "sick") : keys;
  const candidates = pool.length > 1 && current ? pool.filter((k) => k !== current) : pool;
  if (!candidates.length) return "sit";
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/**
 * «Питомцы» — колесо выбора вида (плавный свайп на телефоне и десктопе)
 * + все настройки, уход, звук, следование и удаление питомца.
 */
const PetCatalog = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState<"wardrobe" | "rpg">(() => (searchParams.get("tab") === "rpg" ? "rpg" : "wardrobe"));
  const setTab = useCallback((next: "wardrobe" | "rpg") => {
    setTabState(next);
    setSearchParams(next === "rpg" ? { tab: "rpg" } : {}, { replace: true });
  }, [setSearchParams]);
  const lang = getLang();
  const me = readCache<{ id?: string; is_premium?: boolean; allow_adult?: boolean; username?: string; pzd_balance?: number }>("user");
  const isPremium = hasPremiumProfile(me);
  const showPurchases = canSeePurchases(me);
  const petFollow = usePetFollow();
  const [followBusy, setFollowBusy] = useState(false);

  const [packs, setPacks] = useState<Record<string, PetPack>>(() => {
    const init: Record<string, PetPack> = {};
    for (const sp of PET_KINDS) {
      const p = peekPack(sp);
      if (p) init[sp] = p;
    }
    return init;
  });
  const [pet, setPet] = useState<Pet | null>(() => (me?.id ? cachedPetOf(me.id, true) ?? null : null));
  const [editions, setEditions] = useState<Record<string, PetEditionInfo>>({});
  const [ownedGifts, setOwnedGifts] = useState<Set<string>>(() => new Set());
  const [pzdBalance, setPzdBalance] = useState<number>(me?.pzd_balance ?? 0);
  const [buying, setBuying] = useState(false);

  const [index, setIndex] = useState(() => {
    const cur = me?.id ? cachedPetOf(me.id, true)?.species : undefined;
    const i = cur ? (PET_KINDS as readonly string[]).indexOf(cur) : 0;
    return i >= 0 ? i : 0;
  });
  const [turn, setTurn] = useState(0);
  const [spinning, setSpinning] = useState(false);

  const wheelRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const drag = useRef<{
    x: number;
    y: number;
    lastX: number;
    lastT: number;
    vx: number;
    moved: boolean;
    horizontal: boolean | null;
    detented: boolean;
  } | null>(null);
  const pendingIndex = useRef<number | null>(null);
  const swallowClick = useRef(false);
  const timer = useRef(0);

  const [sex, setSex] = useState<PetSex>("m");
  const [coat, setCoat] = useState<string>("");
  const [acc, setAcc] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [careBusy, setCareBusy] = useState(false);
  const [activePose, setActivePose] = useState<PoseName>("purr");

  const [naming, setNaming] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [soundOpen, setSoundOpen] = useState(false);
  const [soundUploading, setSoundUploading] = useState(false);
  const soundInputRef = useRef<HTMLInputElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const kb = useKeyboardHeight();

  const scrollFocusedAboveKeyboard = useCallback((smooth = true) => {
    if (kb <= 0) return;
    const sc = bodyScrollRef.current;
    const active = document.activeElement as HTMLElement | null;
    if (!sc || !active || !sc.contains(active)) return;
    const rect = active.getBoundingClientRect();
    const visibleBottom = window.innerHeight - kb - 24;
    if (rect.bottom > visibleBottom) {
      sc.scrollTo({
        top: sc.scrollTop + (rect.bottom - visibleBottom),
        behavior: smooth ? "smooth" : "auto",
      });
    }
  }, [kb]);

  useEffect(() => {
    if (kb <= 0) return;
    const r1 = requestAnimationFrame(() => scrollFocusedAboveKeyboard(true));
    const t2 = window.setTimeout(() => scrollFocusedAboveKeyboard(true), 140);
    return () => {
      cancelAnimationFrame(r1);
      window.clearTimeout(t2);
    };
  }, [kb, scrollFocusedAboveKeyboard]);

  useEffect(() => {
    let alive = true;
    void Promise.allSettled(PET_KINDS.map((sp) => loadPack(sp).then((p) => [sp, p] as const))).then((results) => {
      if (!alive) return;
      const loaded: Record<string, PetPack> = {};
      for (const r of results) {
        if (r.status === "fulfilled") loaded[r.value[0]] = r.value[1];
      }
      if (Object.keys(loaded).length) setPacks((m) => ({ ...m, ...loaded }));
    });
    api.listPetGifts().then(({ editions: list }) => {
      if (!alive) return;
      setEditions(Object.fromEntries(list.map((e) => [e.species, e])));
      setOwnedGifts(new Set(list.filter((e) => e.owned).map((e) => e.species)));
    }).catch(() => {});
    if (showPurchases) {
      api.getPzdWallet().then((w) => {
        if (!alive) return;
        setPzdBalance(w.balance);
        const cur = readCache<Record<string, unknown>>("user");
        if (cur) writeCache("user", { ...cur, pzd_balance: w.balance, vibe: w.vibe });
      }).catch(() => {});
    }
    if (me?.id) {
      api.getPetOf(me.id).then((p) => {
        if (!alive) return;
        setPet(p);
        storePetOf(me.id!, p, true);
        if (p?.species) {
          const i = (PET_KINDS as readonly string[]).indexOf(p.species);
          if (i >= 0) setIndex(i);
        }
      }).catch(() => {});
    }
    return () => { alive = false; window.clearTimeout(timer.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const n = PET_KINDS.length;
  const at = (i: number) => PET_KINDS[((i % n) + n) % n];
  const species = at(index);
  const pack = packs[species];
  const edition = editions[species];
  const sexes: PetSex[] = pack?.sexes?.length ? pack.sexes : ["m"];

  useEffect(() => {
    if (!pack) return;
    const isMine = pet?.species === species;
    const nextSex = isMine && pet.sex && sexes.includes(pet.sex as PetSex) ? (pet.sex as PetSex) : sexes[0];
    const nextCoat = isMine && pet.color ? pet.color : pack.defaultCoat || Object.keys(pack.coats || {})[0] || "";
    const nextAcc = isMine ? (pet.accessories ?? null) : null;
    setSex(nextSex);
    setCoat(nextCoat);
    setAcc(nextAcc);
  }, [species, pack]); // eslint-disable-line react-hooks/exhaustive-deps

  // Меняем позу только у активной центральной карточки (а не у всех 13 видов разом).
  useEffect(() => {
    if (tab !== "wardrobe" || !pack) return;
    setActivePose(pickRandomPose(pack));
    const id = window.setInterval(() => {
      setActivePose((prev) => pickRandomPose(pack, prev));
    }, 4000);
    return () => window.clearInterval(id);
  }, [species, pack, tab]);

  const applyAngleToDom = useCallback((angleOffset: number) => {
    OFFSETS.forEach((offset, idx) => {
      const el = cardRefs.current[idx];
      if (!el) return;
      const angle = offset * STEP + angleOffset;
      const abs = Math.abs(angle);
      const scale = Math.max(0.76, 1 - abs * 0.008);
      const opacity = Math.max(0, 1 - abs / (STEP * 2));
      el.style.willChange = "transform, opacity";
      el.style.transition = "none";
      el.style.transform = `translate3d(0,0,0) rotate(${angle}deg) scale(${scale})`;
      el.style.opacity = String(opacity);
      el.style.zIndex = String(Math.round(50 - abs));
    });
  }, []);

  const commitPendingSpin = useCallback(() => {
    if (pendingIndex.current !== null) {
      window.clearTimeout(timer.current);
      const target = pendingIndex.current;
      pendingIndex.current = null;
      setSpinning(false);
      setTurn(0);
      setIndex(target);
    }
  }, []);

  const settle = useCallback(() => {
    setSpinning(true);
    setTurn(0);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSpinning(false), SPIN_MS);
  }, []);

  const spin = useCallback((dir: number) => {
    if (!n || dir === 0) { settle(); return; }
    commitPendingSpin();
    tickHaptic();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setIndex((i) => i + dir); setTurn(0); return; }
    pendingIndex.current = index + dir;
    setSpinning(true);
    setTurn(-dir * STEP);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      pendingIndex.current = null;
      setSpinning(false);
      setIndex((i) => i + dir);
      setTurn(0);
    }, SPIN_MS);
  }, [n, index, settle, commitPendingSpin]);

  const jumpTo = (targetIdx: number) => {
    window.clearTimeout(timer.current);
    pendingIndex.current = null;
    setSpinning(false);
    setTurn(0);
    setIndex(targetIdx);
    tickHaptic();
  };

  // Нативные non-passive touch-события: вертикальный скролл не перехватывает горизонтальный свайп на iOS/Android.
  useEffect(() => {
    const el = wheelRef.current;
    if (!el || n < 2) return;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      commitPendingSpin();
      const touch = e.touches[0];
      const now = performance.now();
      drag.current = {
        x: touch.clientX,
        y: touch.clientY,
        lastX: touch.clientX,
        lastT: now,
        vx: 0,
        moved: false,
        horizontal: null,
        detented: false,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const d = drag.current;
      if (!d || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - d.x;
      const dy = touch.clientY - d.y;
      if (d.horizontal === null && Math.abs(dx) + Math.abs(dy) > 6) {
        d.horizontal = Math.abs(dx) >= Math.abs(dy);
      }
      if (!d.horizontal) return;
      e.preventDefault();
      d.moved = true;
      const now = performance.now();
      const dt = Math.max(1, now - d.lastT);
      d.vx = (touch.clientX - d.lastX) / dt;
      d.lastX = touch.clientX;
      d.lastT = now;
      const angle = Math.max(-STEP * 1.15, Math.min(STEP * 1.15, (dx / SWIPE_PX) * STEP));
      if (!d.detented && Math.abs(angle) >= STEP * 0.25) {
        d.detented = true;
        tickHaptic();
      }
      applyAngleToDom(angle);
    };

    const onTouchEnd = (e: TouchEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d || !d.moved) return;
      swallowClick.current = true;
      window.setTimeout(() => { swallowClick.current = false; }, 0);
      const touch = e.changedTouches[0];
      const dx = (touch ? touch.clientX : d.lastX) - d.x;
      if (Math.abs(dx) > 36 || Math.abs(d.vx) > 0.35) {
        const dir = (Math.abs(d.vx) > 0.35 ? d.vx : dx) < 0 ? 1 : -1;
        spin(dir);
      } else {
        settle();
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [n, tab, applyAngleToDom, commitPendingSpin, settle, spin]);

  // Мышь на десктопе
  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.pointerType === "touch" || n < 2) return;
    commitPendingSpin();
    const now = performance.now();
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastT: now,
      vx: 0,
      moved: false,
      horizontal: null,
      detented: false,
    };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (e.pointerType === "touch") return;
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (d.horizontal === null && Math.abs(dx) + Math.abs(dy) > 6) d.horizontal = Math.abs(dx) >= Math.abs(dy);
    if (!d.horizontal) return;
    d.moved = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.vx = (e.clientX - d.lastX) / dt;
    d.lastX = e.clientX;
    d.lastT = now;
    const angle = Math.max(-STEP * 1.15, Math.min(STEP * 1.15, (dx / SWIPE_PX) * STEP));
    if (!d.detented && Math.abs(angle) >= STEP * 0.25) {
      d.detented = true;
      tickHaptic();
    }
    applyAngleToDom(angle);
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    if (e.pointerType === "touch") return;
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved) return;
    swallowClick.current = true;
    window.setTimeout(() => { swallowClick.current = false; }, 0);
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 36 || Math.abs(d.vx) > 0.35) {
      const dir = (Math.abs(d.vx) > 0.35 ? d.vx : dx) < 0 ? 1 : -1;
      spin(dir);
    } else {
      settle();
    }
  };

  useEffect(() => {
    if (tab !== "wardrobe") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") spin(-1);
      if (e.key === "ArrowRight") spin(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [spin, tab]);

  const look = (offset: number): CSSProperties => {
    const angle = offset * STEP + turn;
    const abs = Math.abs(angle);
    return {
      transformOrigin: ORIGIN,
      transform: `rotate(${angle}deg) scale(${Math.max(0.76, 1 - abs * 0.008)})`,
      opacity: Math.max(0, 1 - abs / (STEP * 2)),
      zIndex: Math.round(50 - abs),
      willChange: spinning ? "transform, opacity" : undefined,
      transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(.22,1,.36,1), opacity ${SPIN_MS}ms ease` : "none",
      pointerEvents: spinning ? "none" : undefined,
    };
  };

  const name = (p?: PetPack) => (p ? p.name[lang] || p.name.ru : "");
  const title = name(pack) || "…";
  const defaultName = (sex === "f" ? pack?.defaultNameBySex?.f : undefined) || pack?.defaultName;
  const mine = pet?.species === species;
  const lockedLimited = LIMITED_KINDS.includes(species) && !edition?.owned;

  const toggleAcc = (id: string) => {
    if (!pack?.accessories) return;
    const worn = wornAccessories(pack, { sex, acc });
    const slot = pack.accessories[id]?.slot;
    const next = worn.includes(id)
      ? worn.filter((x) => x !== id)
      : [...worn.filter((x) => pack.accessories![x]?.slot !== slot), id];
    setAcc(next);
  };

  const choose = async () => {
    setBusy(true);
    try {
      if (!pet) {
        if (!me?.id) throw new Error(t("Не получилось"));
        await api.grantPet(me.id, species);
      }
      const next = await api.updateMyPet({
        species,
        sex,
        color: coat,
        accessories: acc,
        active_chat_id: getLastActiveChatId(),
      });
      setPet(next);
      rememberMyPet(next);
      if (me?.id) storePetOf(me.id, next, true);
      toast.success(mine ? t("Настройки сохранены") : t("Теперь у вас {name}", { name: title }));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не удалось сохранить"));
    } finally {
      setBusy(false);
    }
  };

  const myTitle = pet ? petDisplayName(pet, packs[pet.species] ?? null, lang) : "";
  const mi = pet ? moodInfo(pet.mood, pet.sex) : null;
  const later = pet ? untilText(pet.next_care_at) : "";

  const doCare = async (action: PetAction) => {
    if (!pet || careBusy || !pet.can_care) return;
    setCareBusy(true);
    try {
      const r = await api.carePet(pet.id, action);
      setPet(r.pet);
      rememberPet(r.pet);
      if (me?.id) storePetOf(me.id, r.pet, true);
      toast.success(action === "feed"
        ? t(bySex(pet.sex, "{name} накормлен — +{n} к вайбу", "{name} накормлена — +{n} к вайбу"), { name: myTitle, n: r.vibe_gain })
        : t(bySex(pet.sex, "{name} доволен — +{n} к вайбу", "{name} довольна — +{n} к вайбу"), { name: myTitle, n: r.vibe_gain }));
    } catch (e) {
      toast.error((e as Error).message || t("Не получилось"));
    } finally {
      setCareBusy(false);
    }
  };

  const saveName = async () => {
    const v = nameInput.trim();
    if (!v || !pet) return;
    if (v === pet.name) { setNaming(false); return; }
    try {
      const p = await api.updateMyPet({ name: v });
      setPet(p);
      rememberMyPet(p);
      if (me?.id) storePetOf(me.id, p, true);
      setNaming(false);
    } catch (e) {
      toast.error((e as Error).message || t("Не получилось"));
    }
  };

  const pickSound = async (s: NotificationSoundInfo | null) => {
    setSoundOpen(false);
    try {
      const p = await api.updateMyPet({ tap_sound_id: s ? s.id : null });
      setPet(p);
      rememberMyPet(p);
      if (me?.id) storePetOf(me.id, p, true);
      tapSound(packs[p.species] ?? null, p.tap_sound_url);
    } catch (e) {
      toast.error((e as Error).message || t("Не получилось"));
    }
  };

  const uploadSound = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setSoundUploading(true);
    try {
      const p = await api.uploadMyPetSound(file);
      setPet(p);
      rememberMyPet(p);
      if (me?.id) storePetOf(me.id, p, true);
      tapSound(packs[p.species] ?? null, p.tap_sound_url);
    } catch (err) {
      toast.error((err as Error).message || t("Не получилось загрузить звук"));
    } finally {
      setSoundUploading(false);
    }
  };

  const toggleFollow = async (checked: boolean) => {
    if (!pet || followBusy) return;
    const wasInNormalTrip = pet.rpg?.active_expedition?.kind === "normal";
    setFollowBusy(true);
    try {
      const updated = await savePetFollow(checked);
      if (updated) {
        setPet(updated);
        if (me?.id) storePetOf(me.id, updated, true);
      }
      if (checked && wasInNormalTrip) {
        toast.success(t("Питомец свернул лагерь, сохранил все находки и бежит к вам!"));
      } else if (checked) {
        toast.success(t("Теперь питомец ходит за вами по чатам"));
      } else {
        toast.success(t("Включён самовыгул — питомец может гулять и уходить в походы"));
      }
    } catch (e) {
      toast.error((e as Error)?.message || t("Не получилось"));
    } finally {
      setFollowBusy(false);
    }
  };

  const release = async () => {
    if (!pet) return;
    const msg = t("{name} будет скучать по вам. Удалить питомца насовсем?", { name: myTitle });
    if (!(await confirmDialog(msg, { ok: t("Удалить"), danger: true }))) return;
    try {
      await api.deleteMyPet();
      forgetPet(pet.id);
      setPet(null);
      if (me?.id) storePetOf(me.id, null, true);
      toast.success(t(bySex(pet.sex, "{name} ушёл. Мы тоже будем скучать", "{name} ушла. Мы тоже будем скучать"), { name: myTitle }));
    } catch (e) {
      toast.error((e as Error).message || t("Не получилось"));
    }
  };

  const activeExpedition = !!pet?.rpg?.active_expedition;

  return (
    <div className="h-screen flex flex-col bg-background nav-rail-pad select-none">
      <div className="shrink-0 relative z-20">
        <ScreenHeader title={t("Питомцы")} />
        <div className="px-4 pb-2.5 pt-1 bg-background">
          <div className="mx-auto w-full max-w-[420px] grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "wardrobe"}
              onClick={() => setTab("wardrobe")}
              className={cn(
                "h-9 px-2 rounded-lg text-[12.5px] sm:text-small font-semibold inline-flex items-center justify-center gap-1 transition-colors",
                tab === "wardrobe" ? "bg-primary text-primary-foreground shadow-xs" : "text-subtle",
              )}
            >
              <PawPrint className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">{t("Питомец и гардероб")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rpg"}
              onClick={() => setTab("rpg")}
              className={cn(
                "relative h-9 px-2 rounded-lg text-[12.5px] sm:text-small font-semibold inline-flex items-center justify-center gap-1 transition-colors",
                tab === "rpg" ? "bg-primary text-primary-foreground shadow-xs" : "text-subtle",
              )}
            >
              <Compass className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">{t("Походы и дневник")}</span>
              {activeExpedition && (
                <span
                  aria-hidden
                  className={cn(
                    "w-2 h-2 rounded-full shrink-0",
                    pet?.rpg?.active_expedition?.kind === "hunger" ? "bg-orange-400" : "bg-emerald-400",
                  )}
                />
              )}
            </button>
          </div>
        </div>
      </div>
      <div
        ref={bodyScrollRef}
        onFocusCapture={() => {
          if (kb > 0) requestAnimationFrame(() => scrollFocusedAboveKeyboard(true));
        }}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pt-2"
        style={{
          paddingBottom: kb > 0 ? `calc(${kb}px + 36px)` : "calc(var(--sab, 0px) + 32px)",
        }}
      >
        <div className="mx-auto w-full max-w-[420px] flex flex-col items-center">
        {tab === "rpg" ? (
          <PetRpgTab
            pet={pet}
            onPetUpdated={setPet}
            onOpenWardrobe={() => setTab("wardrobe")}
          />
        ) : (
        <>
        <div
          ref={wheelRef}
          className="relative shrink-0 isolate w-full max-w-[340px] h-[252px] flex items-center justify-center touch-pan-y overflow-visible"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {OFFSETS.map((offset, idx) => {
            const sp = at(index + offset);
            const p = packs[sp];
            const isCenter = offset === 0;
            const isMine = pet?.species === sp;
            const isLimited = LIMITED_KINDS.includes(sp);
            return (
              <div
                key={sp}
                ref={(el) => { cardRefs.current[idx] = el; }}
                style={look(offset)}
                onClick={() => {
                  if (swallowClick.current) return;
                  if (offset !== 0) spin(offset);
                }}
                className={cn(
                  "absolute w-[186px] h-[220px] rounded-[24px] bg-surface-2 border border-border flex flex-col items-center justify-between p-3 shadow-lg",
                  isCenter && isMine && "ring-2 ring-primary",
                  offset !== 0 && "cursor-pointer",
                )}
              >
                <span aria-hidden className="absolute inset-x-0 top-0 h-2/3 rounded-t-[24px] bg-[radial-gradient(circle_at_50%_60%,hsl(var(--primary)/0.16),transparent_70%)] pointer-events-none" />
                <div className="relative w-full flex items-center justify-between min-h-5">
                  {isLimited ? (
                    editions[sp] && editions[sp].edition_size === 0 && (editions[sp].price_pzd || 0) > 0 ? (
                      <span className="px-2 h-5 rounded-full bg-amber-500/20 text-amber-800 dark:bg-amber-400/20 dark:text-amber-300 text-[10px] font-bold leading-5 inline-flex items-center gap-1">
                        <PzdCoin size={11} />
                        {editions[sp].owned ? t("Особый") : `${editions[sp].price_pzd} PZD`}
                      </span>
                    ) : (
                      <span className="px-2 h-5 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[10px] font-bold leading-5">{t("Лимитка")}</span>
                    )
                  ) : <span />}
                  {isMine && (
                    <span className="px-2 h-5 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold leading-5">{t("Сейчас")}</span>
                  )}
                </div>
                <div className="relative flex-1 flex items-center justify-center">
                  <PetSprite
                    species={sp}
                    pose={isCenter ? activePose : "sit"}
                    sex={isCenter ? sex : undefined}
                    coat={isCenter ? coat : undefined}
                    acc={isCenter ? acc : undefined}
                    scale={0.58}
                    paused={!isCenter}
                  />
                </div>
                <span className="relative text-body font-semibold truncate max-w-full">{name(p) || "…"}</span>
              </div>
            );
          })}
        </div>

        <div className="mt-2 shrink-0 flex items-center gap-3">
          <button type="button" onClick={() => spin(-1)} aria-label={t("Назад")} className="w-9 h-9 rounded-full bg-surface-2 grid place-items-center active:scale-95">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="text-caption text-subtle tabular-nums">{((index % n) + n) % n + 1} / {n}</span>
          <button type="button" onClick={() => spin(1)} aria-label={t("Вперёд")} className="w-9 h-9 rounded-full bg-surface-2 grid place-items-center active:scale-95">
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 shrink-0 w-full max-w-[380px] space-y-3">
          <div className="text-center">
            <p className="text-h2 font-semibold">{title}</p>
            {defaultName && (
              <p className="text-small text-subtle">{t("Зовут по умолчанию: {name}", { name: defaultName?.[lang] || defaultName?.ru || title })}</p>
            )}
          </div>

          {sexes.length > 1 && (
            <div className="flex rounded-md bg-surface-2 p-0.5">
              {sexes.map((s) => (
                <button key={s} type="button" onClick={() => { setSex(s); setAcc(null); }} aria-pressed={sex === s}
                  className={cn("flex-1 h-9 rounded text-small font-medium", sex === s ? "bg-primary text-primary-foreground" : "text-subtle")}>
                  {s === "f" ? t("Девочка") : t("Мальчик")}
                </button>
              ))}
            </div>
          )}

          {pack?.accessories && (() => {
            const list = Object.entries(pack.accessories).filter(([id, a]) => (!a.sex || a.sex.includes(sex)) && (!LIMITED_ACCESSORIES.includes(id) || ownedGifts.has(`acc:${id}`)));
            if (!list.length) return null;
            const worn = wornAccessories(pack, { sex, acc });
            return (
              <div>
                <span className="block text-small mb-2">{t("Украшения")}</span>
                <div className="flex flex-wrap gap-2">
                  {list.map(([id, a]) => {
                    const on = worn.includes(id);
                    return (
                      <button key={id} type="button" onClick={() => toggleAcc(id)} aria-pressed={on}
                        className={`h-8 px-3 rounded-full text-small font-medium ${on ? "bg-primary text-primary-foreground" : "bg-surface-2 text-foreground"}`}>
                        {a.name[lang] || a.name.ru || id}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {pack?.coats && Object.keys(pack.coats).length > 1 && (
            <CoatSwatches pack={pack} value={coat} onPick={setCoat} />
          )}

          {lockedLimited ? (
            showPurchases && (edition?.price_pzd || 0) > 0 && !(edition && edition.edition_size > 0 && edition.issued >= edition.edition_size) ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={buying}
                  onClick={async () => {
                    const price = edition?.price_pzd || 0;
                    if (pzdBalance < price) {
                      toast(t("Не хватает ещё {n} PZD — пополните кошелёк или накопите вайбом", { n: price - pzdBalance }));
                      navigate("/profile/pzd");
                      return;
                    }
                    if (!(await confirmDialog(t("Купить питомца «{name}» за {n} PZD?", { name: title, n: price }), { ok: t("Купить") }))) return;
                    setBuying(true);
                    try {
                      const res = await api.buyPetEdition({ species, apply: true });
                      setPzdBalance(res.balance);
                      const cur = readCache<Record<string, unknown>>("user");
                      if (cur) writeCache("user", { ...cur, pzd_balance: res.balance });
                      setEditions((prev) => ({
                        ...prev,
                        [species]: { ...prev[species], owned: true, issued: (prev[species]?.issued || 0) + 1 },
                      }));
                      setOwnedGifts((prev) => new Set([...prev, species]));
                      if (res.pet) {
                        setPet(res.pet);
                        rememberMyPet(res.pet);
                        if (me?.id) storePetOf(me.id, res.pet, true);
                      }
                      toast.success(
                        (edition?.edition_size || 0) > 0
                          ? t("{name} №{n} теперь ваш!", { name: title, n: res.gift.serial })
                          : t("{name} теперь ваш!", { name: title }),
                      );
                    } catch (e: any) {
                      if (e?.code === "insufficient_pzd") {
                        toast.error(e.message || t("Недостаточно PZD"));
                        navigate("/profile/pzd");
                      } else {
                        toast.error(e?.message || t("Не получилось купить"));
                      }
                    } finally {
                      setBuying(false);
                    }
                  }}
                  className="w-full h-12 rounded-md bg-amber-400 text-[#231a08] font-semibold flex items-center justify-center gap-2 disabled:opacity-60 active:opacity-90"
                >
                  <PzdCoin size={18} />
                  {buying ? t("Покупаем…") : t("Купить за {n} PZD", { n: edition?.price_pzd || 0 })}
                </button>
                <div className="flex items-center justify-between text-caption text-subtle px-1">
                  <span>
                    {edition && edition.edition_size > 0
                      ? t("Осталось {n} из {total}", { n: edition.edition_size - edition.issued, total: edition.edition_size })
                      : t("Без лимита тиража")}
                  </span>
                  <button type="button" onClick={() => navigate("/profile/pzd")} className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                    {t("Баланс: {n} PZD", { n: pzdBalance })}
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-md bg-surface-2 px-4 py-3 text-center space-y-1">
                <p className="text-small font-semibold">{showPurchases && edition?.auto === "premium" ? t("Только для WYX Premium — приходит в подарок с подпиской") : t("Выдаётся в подарок")}</p>
                {edition && edition.edition_size > 0 && (
                  <p className="text-small text-subtle">{edition.issued >= edition.edition_size ? t("Тираж закончился")
                    : t("Осталось {n} из {total}", { n: edition.edition_size - edition.issued, total: edition.edition_size })}</p>
                )}
              </div>
            )
          ) : (
            <button type="button" disabled={busy || !pack} onClick={() => void choose()}
              className="w-full h-12 rounded-md bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-60 active:opacity-90">
              <Check className="w-5 h-5" />{!pet ? t("Завести") : mine ? t("Сохранить") : t("Выбрать")}
            </button>
          )}
        </div>

        {pet && mi && (
          <div className="mt-5 shrink-0 w-full max-w-[380px] rounded-2xl bg-surface-4 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-body font-semibold flex-1 truncate">{myTitle}</span>
              {!naming && (
                <button type="button" onClick={() => { setNameInput(pet.name); setNaming(true); }} className="p-1 text-subtle" aria-label={t("Изменить")} title={t("Изменить")}>
                  <Pencil className="w-4 h-4" />
                </button>
              )}
              <span className="px-2 h-6 rounded-full text-caption font-semibold flex items-center"
                style={{ color: mi.color, background: `color-mix(in srgb, ${mi.color} 16%, transparent)` }}>{mi.label}</span>
            </div>

            {naming && (
              <div className="flex gap-2">
                <input autoFocus value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={40}
                  onKeyDown={(e) => { if (e.key === "Enter") void saveName(); if (e.key === "Escape" && pet.name) setNaming(false); }}
                  placeholder={t("Как назовёте?")} className="flex-1 min-w-0 h-10 px-3 rounded-md bg-surface-2 outline-none text-[16px] sm:text-body text-foreground caret-primary" />
                <button type="button" onClick={() => void saveName()} disabled={!nameInput.trim()}
                  className="h-10 px-3 rounded-md bg-primary text-primary-foreground text-small font-medium disabled:opacity-50">{t("Готово")}</button>
              </div>
            )}

            <div className="h-2 rounded-full bg-surface-2" aria-label={t("Состояние: {n}%", { n: pet.level })}>
              <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(3, pet.level)}%`, background: mi.color }} />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void doCare("feed")} disabled={careBusy || !pet.can_care}
                className="h-10 rounded-md bg-primary text-primary-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50">
                <Utensils className="w-4 h-4" />{t("Покормить")}
              </button>
              <button type="button" onClick={() => void doCare("pet")} disabled={careBusy || !pet.can_care}
                className="h-10 rounded-md bg-surface-2 text-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-80 disabled:opacity-50">
                <Hand className="w-4 h-4" />{t("Погладить")}
              </button>
            </div>
            <p className="text-caption text-subtle">
              {pet.can_care ? t("Одно действие в сутки — и +1 к вайбу") : later ? t("Сегодня вы уже ухаживали — снова {when}", { when: later }) : t("Сегодня вы уже ухаживали")}
            </p>

            {pet.today.length > 0 && (
              <div className="flex items-center gap-2">
                <div className="flex -space-x-2">
                  {pet.today.slice(0, 6).map((c) => (
                    <div key={c.who.id + c.at} className="w-7 h-7 rounded-full ring-2 ring-surface-4 overflow-hidden" title={c.who.username}>
                      <Identicon id={c.who.id} avatarUrl={c.who.avatar_url} className="w-full h-full" />
                    </div>
                  ))}
                </div>
                <span className="text-caption text-subtle truncate">{t("Сегодня ухаживали: {n}", { n: pet.today.length })}</span>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <Volume2 className="w-4 h-4 text-subtle shrink-0" />
              <div className="flex-1 min-w-0">
                <span className="block text-small">{t("Звук при нажатии")}</span>
                <span className="block text-caption text-subtle truncate">{pet.tap_sound_name || t("По умолчанию")}</span>
              </div>
              <button type="button" onClick={() => setSoundOpen(true)} className="h-8 px-2.5 rounded-md bg-surface-2 text-caption font-medium shrink-0 active:opacity-80">
                {t("Из паков")}
              </button>
              {(isPremium || showPurchases) && (
                <button
                  type="button"
                  disabled={soundUploading}
                  onClick={() => {
                    if (!isPremium) {
                      toast(t("Свой звук питомца доступен только с WYX Premium"));
                      navigate("/profile/premium");
                      return;
                    }
                    soundInputRef.current?.click();
                  }}
                  className="h-8 px-2.5 rounded-md bg-surface-2 text-caption font-medium shrink-0 inline-flex items-center gap-1 active:opacity-80 disabled:opacity-50"
                >
                  {isPremium ? <Upload className="w-3.5 h-3.5" /> : <Crown className="w-3.5 h-3.5 text-amber-400" />}
                  {soundUploading ? "…" : t("Загрузить")}
                </button>
              )}
              {pet.tap_sound_url && (
                <button type="button" onClick={() => void pickSound(null)} aria-label={t("Сбросить звук")} className="w-8 h-8 rounded-md bg-surface-2 grid place-items-center text-subtle shrink-0 active:opacity-80">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <input ref={soundInputRef} type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm,.flac" onChange={(e) => void uploadSound(e)} className="hidden" />
            </div>

            {soundOpen && (
              <SoundPicker
                title={t("Звук при нажатии")}
                current={pet.tap_sound_id || null}
                noneLabel={t("По умолчанию")}
                onPick={(s) => void pickSound(s)}
                onClose={() => setSoundOpen(false)}
              />
            )}

            <label className="flex items-center gap-3 cursor-pointer">
              <span className="flex-1 min-w-0">
                <span className="block text-small">{t("Ходит со мной")}</span>
                <span className="block text-caption text-subtle">
                  {petFollow
                    ? t("Всегда ходит за вами по чатам и сам в обычные походы не уходит")
                    : t("Самовыгул: гуляет сам, заглядывает в чат и ходит в экспедиции")}
                </span>
              </span>
              <input
                type="checkbox"
                disabled={followBusy}
                className="w-5 h-5 accent-primary shrink-0"
                checked={petFollow}
                onChange={(e) => void toggleFollow(e.target.checked)}
              />
            </label>

            <div className="flex items-center gap-3 pt-0.5">
              <span className="flex-1 min-w-0">
                <span className="block text-small font-medium truncate">
                  {petRpgStatusLine(pet, lang)}
                </span>
                <span className="block text-caption text-subtle">
                  {pet.rpg
                    ? t("Ур. {n} · слотов: {used}/{total}", { n: pet.rpg.rpg_level, used: pet.rpg.slots_used, total: pet.rpg.slots_total })
                    : t("Откройте дневник, чтобы следить за вылазками")}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setTab("rpg")}
                className="h-9 px-3 rounded-md bg-surface-2 text-small font-medium shrink-0 active:opacity-80"
              >
                {t("Дневник")}
              </button>
            </div>

            <button type="button" onClick={() => void release()} className="w-full h-10 rounded-md text-small font-medium text-destructive active:bg-destructive/10">
              {t("Удалить питомца")}
            </button>
          </div>
        )}

        <div className="mt-6 shrink-0 w-full max-w-[420px] grid grid-cols-4 sm:grid-cols-5 gap-2">
          {PET_KINDS.map((sp, i) => {
            const p = packs[sp];
            const selected = sp === species;
            const isMine = pet?.species === sp;
            return (
              <button
                key={sp}
                type="button"
                onClick={() => jumpTo(i)}
                className={cn(
                  "relative rounded-xl bg-surface-2 border border-border p-1.5 flex flex-col items-center gap-1 transition-transform active:scale-95",
                  selected && "ring-2 ring-primary bg-surface-3",
                )}
              >
                {isMine && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-primary" aria-hidden />}
                <div className="h-12 flex items-center justify-center">
                  <PetSprite species={sp} pose="sit" scale={0.26} paused />
                </div>
                <span className="text-[11px] font-medium truncate w-full text-center">{name(p) || "…"}</span>
              </button>
            );
          })}
        </div>
        </>
        )}
        </div>
      </div>
    </div>
  );
};

export default PetCatalog;