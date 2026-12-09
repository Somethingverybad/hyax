import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import PetSprite from "@/components/pets/PetSprite";
import CoatSwatches from "@/components/pets/CoatSwatches";
import { api, type Pet, type PetEditionInfo } from "@/api/client";
import { getLang, t } from "@/lib/i18n";
import { cachedPetOf, LIMITED_KINDS, loadPack, PET_KINDS, rememberMyPet, storePetOf, type PetPack, type PetSex, type PoseName } from "@/lib/pets";
import { readCache } from "@/lib/session-cache";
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

const STEP = 18;
const ORIGIN = "50% 230%";
const SPIN_MS = 440;
const SWIPE_PX = 260;
const OFFSETS = [-2, -1, 0, 1, 2] as const;

function pickRandomPose(pack: PetPack, current?: PoseName): PoseName {
  const keys = Object.keys(pack.poses || {}) as PoseName[];
  const pool = keys.length > 1 ? keys.filter((k) => k !== "sick") : keys;
  const candidates = pool.length > 1 && current ? pool.filter((k) => k !== current) : pool;
  if (!candidates.length) return "sit";
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/**
 * «Питомцы» — колесо выбора вида (как в коллекции карточек):
 * свайп / стрелки крутят колесо, ниже — пол, окрас и кнопка выбора.
 */
const PetCatalog = () => {
  const navigate = useNavigate();
  const lang = getLang();
  const me = readCache<{ id?: string }>("user");
  const [packs, setPacks] = useState<Record<string, PetPack>>({});
  const [pet, setPet] = useState<Pet | null>(() => (me?.id ? cachedPetOf(me.id, true) ?? null : null));
  const [editions, setEditions] = useState<Record<string, PetEditionInfo>>({});

  const [index, setIndex] = useState(() => {
    const cur = me?.id ? cachedPetOf(me.id, true)?.species : undefined;
    const i = cur ? PET_KINDS.indexOf(cur) : 0;
    return i >= 0 ? i : 0;
  });
  const [turn, setTurn] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const drag = useRef<{ x: number; y: number; moved: boolean; horizontal: boolean | null; detented: boolean } | null>(null);
  const moveRaf = useRef(0);
  const nextTurn = useRef(0);
  const swallowClick = useRef(false);
  const timer = useRef(0);

  const [sex, setSex] = useState<PetSex>("m");
  const [coat, setCoat] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [posesBySpecies, setPosesBySpecies] = useState<Record<string, PoseName>>({});

  useEffect(() => {
    for (const sp of PET_KINDS) loadPack(sp).then((p) => setPacks((m) => ({ ...m, [sp]: p }))).catch(() => {});
    api.listPetGifts().then(({ editions: list }) => setEditions(Object.fromEntries(list.map((e) => [e.species, e])))).catch(() => {});
    if (me?.id) {
      api.getPetOf(me.id).then((p) => {
        setPet(p);
        storePetOf(me.id!, p, true);
        if (p?.species) {
          const i = PET_KINDS.indexOf(p.species);
          if (i >= 0) setIndex(i);
        }
      }).catch(() => {});
    }
    return () => { window.clearTimeout(timer.current); cancelAnimationFrame(moveRaf.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const n = PET_KINDS.length;
  const at = (i: number) => PET_KINDS[((i % n) + n) % n];
  const species = at(index);
  const pack = packs[species];
  const edition = editions[species];
  const sexes: PetSex[] = pack?.sexes?.length ? pack.sexes : ["m"];

  useEffect(() => {
    if (!pack) return;
    const nextSex = pet?.species === species && pet.sex && sexes.includes(pet.sex as PetSex) ? (pet.sex as PetSex) : sexes[0];
    const nextCoat = pet?.species === species && pet.color ? pet.color : pack.defaultCoat || Object.keys(pack.coats || {})[0] || "";
    setSex(nextSex);
    setCoat(nextCoat);
  }, [species, pack]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const entries = Object.entries(packs);
    if (!entries.length) return;
    setPosesBySpecies((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [sp, p] of entries) {
        if (!next[sp]) {
          next[sp] = pickRandomPose(p);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    const id = window.setInterval(() => {
      setPosesBySpecies((prev) => {
        const next: Record<string, PoseName> = { ...prev };
        for (const [sp, p] of entries) next[sp] = pickRandomPose(p, prev[sp]);
        return next;
      });
    }, 3800);
    return () => window.clearInterval(id);
  }, [packs]);

  const name = (p?: PetPack) => (p ? p.name[lang] || p.name.ru : "");

  const jumpTo = (targetIdx: number) => {
    window.clearTimeout(timer.current);
    setSpinning(false);
    setTurn(0);
    setIndex(targetIdx);
    tickHaptic();
  };

  const settle = () => {
    setSpinning(true);
    setTurn(0);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSpinning(false), SPIN_MS);
  };

  const spin = (dir: number) => {
    if (!n || spinning) return;
    if (n < 2 || dir === 0) { settle(); return; }
    tickHaptic();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setIndex((i) => i + dir); setTurn(0); return; }
    setSpinning(true);
    setTurn(-dir * STEP);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setSpinning(false);
      setIndex((i) => i + dir);
      setTurn(0);
    }, SPIN_MS);
  };

  const onDown = (e: ReactPointerEvent) => {
    if (n < 2 || spinning) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false, horizontal: null, detented: false };
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (d.horizontal === null && Math.abs(dx) + Math.abs(dy) > 8) d.horizontal = Math.abs(dx) > Math.abs(dy);
    if (!d.horizontal) return;
    d.moved = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const angle = Math.max(-STEP * 1.15, Math.min(STEP * 1.15, (dx / SWIPE_PX) * STEP));
    if (!d.detented && Math.abs(angle) >= STEP * 0.25) {
      d.detented = true;
      tickHaptic();
    }
    nextTurn.current = angle;
    if (!moveRaf.current) {
      moveRaf.current = requestAnimationFrame(() => {
        moveRaf.current = 0;
        setTurn(nextTurn.current);
      });
    }
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved) return;
    swallowClick.current = true;
    window.setTimeout(() => { swallowClick.current = false; }, 0);
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 48) spin(dx < 0 ? 1 : -1);
    else settle();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") spin(-1);
      if (e.key === "ArrowRight") spin(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const look = (offset: number): CSSProperties => {
    const angle = offset * STEP + turn;
    const abs = Math.abs(angle);
    return {
      transformOrigin: ORIGIN,
      transform: `rotate(${angle}deg) scale(${Math.max(0.76, 1 - abs * 0.008)})`,
      opacity: Math.max(0, 1 - abs / (STEP * 2)),
      filter: abs > 1 ? `brightness(${Math.max(0.7, 1 - abs * 0.014)})` : undefined,
      zIndex: Math.round(50 - abs),
      transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(.22,1,.36,1), opacity ${SPIN_MS}ms ease, filter ${SPIN_MS}ms ease` : "none",
      pointerEvents: spinning ? "none" : undefined,
    };
  };

  const title = name(pack) || "…";
  const defaultName = (sex === "f" ? pack?.defaultNameBySex?.f : undefined) || pack?.defaultName;
  const mine = pet?.species === species;
  const lockedLimited = LIMITED_KINDS.includes(species) && !edition?.owned;

  const choose = async () => {
    setBusy(true);
    try {
      if (!pet) {
        if (!me?.id) throw new Error(t("Не получилось"));
        await api.grantPet(me.id, species);
      }
      const next = await api.updateMyPet({ species, sex, color: coat, accessories: null });
      setPet(next);
      rememberMyPet(next);
      if (me?.id) storePetOf(me.id, next, true);
      toast.success(t("Теперь у вас {name}", { name: title }));
      navigate(-1);
    } catch (e) {
      toast.error((e as Error)?.message || t("Не удалось сохранить"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-screen flex flex-col bg-background nav-rail-pad select-none">
      <ScreenHeader title={t("Питомцы")} />
      <div className="flex-1 overflow-y-auto px-4 pt-3 pb-8 flex flex-col items-center">
        <div
          className="relative w-full max-w-[340px] h-[250px] flex items-center justify-center touch-pan-y overflow-visible"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {OFFSETS.map((offset) => {
            const sp = at(index + offset);
            const p = packs[sp];
            const isCenter = offset === 0;
            const isMine = pet?.species === sp;
            const isLimited = LIMITED_KINDS.includes(sp);
            return (
              <div
                key={sp}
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
                    <span className="px-2 h-5 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[10px] font-bold leading-5">{t("Лимитка")}</span>
                  ) : <span />}
                  {isMine && (
                    <span className="px-2 h-5 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold leading-5">{t("Сейчас")}</span>
                  )}
                </div>
                <div className="relative flex-1 flex items-center justify-center">
                  <PetSprite
                    species={sp}
                    pose={posesBySpecies[sp] || (isCenter ? "purr" : "sit")}
                    sex={isCenter ? sex : undefined}
                    coat={isCenter ? coat : undefined}
                    scale={0.58}
                  />
                </div>
                <span className="relative text-body font-semibold truncate max-w-full">{name(p) || "…"}</span>
              </div>
            );
          })}
        </div>

        <div className="mt-1 flex items-center gap-3">
          <button type="button" onClick={() => spin(-1)} aria-label={t("Назад")} className="w-9 h-9 rounded-full bg-surface-2 grid place-items-center active:scale-95">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="text-caption text-subtle tabular-nums">{((index % n) + n) % n + 1} / {n}</span>
          <button type="button" onClick={() => spin(1)} aria-label={t("Вперёд")} className="w-9 h-9 rounded-full bg-surface-2 grid place-items-center active:scale-95">
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 w-full max-w-[360px] space-y-3">
          <div className="text-center">
            <p className="text-h2 font-semibold">{title}</p>
            {defaultName && (
              <p className="text-small text-subtle">{t("Зовут по умолчанию: {name}", { name: defaultName?.[lang] || defaultName?.ru || title })}</p>
            )}
          </div>

          {sexes.length > 1 && (
            <div className="flex rounded-md bg-surface-2 p-0.5">
              {sexes.map((s) => (
                <button key={s} type="button" onClick={() => setSex(s)} aria-pressed={sex === s}
                  className={cn("flex-1 h-9 rounded text-small font-medium", sex === s ? "bg-primary text-primary-foreground" : "text-subtle")}>
                  {s === "f" ? t("Девочка") : t("Мальчик")}
                </button>
              ))}
            </div>
          )}

          {pack?.coats && Object.keys(pack.coats).length > 1 && (
            <CoatSwatches pack={pack} value={coat} onPick={setCoat} />
          )}

          {lockedLimited ? (
            <div className="rounded-md bg-surface-2 px-4 py-3 text-center space-y-1">
              <p className="text-small font-semibold">{edition?.auto === "premium" ? t("Только для WYX Premium — приходит в подарок с подпиской") : t("Выдаётся в подарок")}</p>
              {edition && edition.edition_size > 0 && (
                <p className="text-small text-subtle">{edition.issued >= edition.edition_size ? t("Тираж закончился")
                  : t("Осталось {n} из {total}", { n: edition.edition_size - edition.issued, total: edition.edition_size })}</p>
              )}
            </div>
          ) : (
            <button type="button" disabled={busy || !pack} onClick={() => void choose()}
              className="w-full h-12 rounded-md bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-60 active:opacity-90">
              <Check className="w-5 h-5" />{!pet ? t("Завести") : mine ? t("Сохранить пол и окрас") : t("Выбрать")}
            </button>
          )}
        </div>

        <div className="mt-6 w-full max-w-[420px] grid grid-cols-4 sm:grid-cols-5 gap-2">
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
                  <PetSprite species={sp} pose="sit" scale={0.26} />
                </div>
                <span className="text-[11px] font-medium truncate w-full text-center">{name(p) || "…"}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default PetCatalog;
