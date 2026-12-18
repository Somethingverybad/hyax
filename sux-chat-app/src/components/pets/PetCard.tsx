import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Hand, Utensils, PawPrint, ChevronRight, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, type Pet, type PetAction } from "@/api/client";
import { getLang, t } from "@/lib/i18n";
import { bySex, cachedPetOf, moodInfo, peekPack, storePetOf, packText, petDisplayName, petRpgStatusLine, profilePose, rememberPet, tapSound, useMyPet, usePetsAvailable, warmPurr, type PetPack, type PoseName } from "@/lib/pets";
import Identicon from "@/components/Identicon";
import PetSprite from "./PetSprite";

const DOUBLE_TAP = 320;

function untilText(iso: string | null): string {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "";
  const h = Math.floor(ms / 3_600_000);
  return h >= 1 ? t("через {n} ч", { n: h }) : t("через {n} мин", { n: Math.max(1, Math.round(ms / 60_000)) });
}

/**
 * Компактная карточка питомца в профиле.
 * Свой питомец открывает `/profile/pets`; чужой открывает модалку ухода.
 */
export default function PetCard({ profileId, own, onVibe }: { profileId: string; own?: boolean; onVibe?: (vibe: number) => void }) {
  const [pet, setPetState] = useState<Pet | null | undefined>(() => cachedPetOf(profileId, own));
  const setPet = (p: Pet | null) => { setPetState(p); storePetOf(profileId, p, own); };
  const [pack, setPack] = useState<PetPack | null>(() => peekPack(cachedPetOf(profileId, own)?.species));
  const [busy, setBusy] = useState(false);
  const [react, setReact] = useState<PoseName | null>(null);
  const [, tick] = useState(0);
  const tapAt = useRef(0);
  const tapTimer = useRef<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const available = usePetsAvailable();
  const navigate = useNavigate();

  useEffect(() => {
    if (!available) return;
    let off = false;
    api.getPetOf(profileId).then((p) => { if (!off) setPet(p); }).catch(() => { if (!off) setPet(null); });
    return () => { off = true; };
  }, [profileId, available]);

  const liveMyPet = useMyPet(own ? profileId : null);
  useEffect(() => {
    if (!own || !liveMyPet) return;
    setPetState((cur) => {
      if (!cur && !("cares_total" in liveMyPet)) return cur;
      const merged = ("cares_total" in liveMyPet ? liveMyPet : { ...cur, ...liveMyPet }) as Pet;
      if (
        cur &&
        cur.id === merged.id &&
        cur.species === merged.species &&
        cur.color === merged.color &&
        cur.sex === merged.sex &&
        cur.name === merged.name &&
        cur.chat_id === merged.chat_id &&
        cur.follow_owner === merged.follow_owner &&
        cur.rpg?.rpg_level === merged.rpg?.rpg_level &&
        cur.rpg?.status === merged.rpg?.status &&
        cur.rpg?.active_expedition?.id === merged.rpg?.active_expedition?.id &&
        (cur.accessories?.join(",") ?? "") === (merged.accessories?.join(",") ?? "")
      ) {
        return cur;
      }
      storePetOf(profileId, merged, true);
      return merged;
    });
  }, [own, profileId, liveMyPet]);

  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(id); }, []);
  useEffect(() => { if (pet) warmPurr(); }, [pet]);

  if (pet === null && own && available) {
    return (
      <div className="rounded-lg bg-surface-4 p-4 flex flex-col items-center text-center gap-1.5">
        <span className="w-12 h-12 rounded-full bg-surface-2 grid place-items-center mb-1"><PawPrint className="w-6 h-6 text-primary" /></span>
        <span className="text-body font-medium">{t("Питомца пока нет")}</span>
        <span className="text-caption text-subtle">{t("Выберите, кто будет жить с вами в чатах")}</span>
        <button type="button" onClick={() => navigate("/profile/pets")} className="mt-2 w-full h-11 rounded-md bg-primary text-primary-foreground text-small font-semibold active:opacity-90">
          {t("Добавить питомца")}
        </button>
      </div>
    );
  }
  if (!pet || !available) return null;

  const lang = getLang();
  const title = petDisplayName(pet, pack, lang);
  const mi = moodInfo(pet.mood, pet.sex);
  const pose: PoseName = react ?? profilePose(pet.mood);

  const doCare = async (action: PetAction, quiet = false) => {
    if (busy || !pet.can_care) return false;
    setBusy(true);
    try {
      const r = await api.carePet(pet.id, action);
      setPet(r.pet);
      rememberPet(r.pet);
      onVibe?.(r.vibe);
      if (!quiet) toast.success(action === "feed"
        ? t(bySex(pet.sex, "{name} накормлен — +{n} к вайбу", "{name} накормлена — +{n} к вайбу"), { name: title, n: r.vibe_gain })
        : t(bySex(pet.sex, "{name} доволен — +{n} к вайбу", "{name} довольна — +{n} к вайбу"), { name: title, n: r.vibe_gain }));
      return true;
    } catch (e) {
      const err = e as Error & { pet?: Pet };
      if (err.pet) setPet(err.pet);
      if (!quiet) toast.error(err.message || t("Не получилось"));
      return false;
    } finally { setBusy(false); }
  };

  const showReaction = (p: PoseName, ms: number) => {
    setReact(p);
    window.setTimeout(() => setReact((cur) => (cur === p ? null : cur)), ms);
  };

  const tapPet = (e: MouseEvent) => {
    const now = e.timeStamp || performance.now();
    if (now - tapAt.current < DOUBLE_TAP) {
      tapAt.current = 0;
      if (tapTimer.current) { window.clearTimeout(tapTimer.current); tapTimer.current = null; }
      showReaction("eat", 3000);
      if (pet.can_care) void doCare("feed");
      return;
    }
    tapAt.current = now;
    tapSound(pack, pet.tap_sound_url);
    showReaction("purr", 2600);
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null;
      if (pet.can_care) void doCare("pet", true).then((ok) => { if (ok) toast.success(t(packText(pack, "tap", lang, pet.sex, "{name} мурчит — +1 к вайбу"), { name: title })); });
    }, DOUBLE_TAP);
  };

  const feed = async () => { if (await doCare("feed")) showReaction("eat", 3000); };
  const pat = async () => { tapSound(pack, pet.tap_sound_url); if (await doCare("pet")) showReaction("purr", 2600); };
  const later = untilText(pet.next_care_at);

  return (
    <>
      <button
        type="button"
        onClick={() => (own ? navigate("/profile/pets") : setModalOpen(true))}
        className="w-full rounded-xl bg-surface-4 px-3.5 py-2.5 flex items-center gap-3 text-left active:scale-[0.99] transition-transform"
      >
        <div className="w-14 h-14 rounded-lg bg-surface-2 shrink-0 flex items-center justify-center overflow-hidden">
          <PetSprite species={pet.species} pose={pose} coat={pet.color} sex={pet.sex} acc={pet.accessories} scale={0.32} onPack={setPack} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-body font-semibold truncate">{title}</span>
            {(pet.rpg?.rpg_level ?? pet.rpg_level) != null && (
              <span className="px-1.5 h-5 rounded-full bg-primary/18 text-primary text-[10px] font-bold flex items-center shrink-0 tabular-nums">
                {t("Ур. {n}", { n: pet.rpg?.rpg_level ?? pet.rpg_level ?? 1 })}
              </span>
            )}
            <span
              className="px-2 h-5 rounded-full text-[11px] font-semibold flex items-center shrink-0"
              style={{ color: mi.color, background: `color-mix(in srgb, ${mi.color} 16%, transparent)` }}
            >
              {mi.label}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 rounded-full bg-surface-2 overflow-hidden" aria-label={t("Состояние: {n}%", { n: pet.level })}>
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(3, pet.level)}%`, background: mi.color }} />
          </div>
          <p className="mt-1 text-caption text-subtle truncate">
            {own
              ? petRpgStatusLine(pet, lang)
              : (pet.rpg?.active_expedition
                  ? petRpgStatusLine(pet, lang)
                  : (pet.today.length > 0 ? t("Сегодня ухаживали: {n}", { n: pet.today.length }) : t("Нажмите, чтобы погладить или покормить")))}
          </p>
        </div>
        <ChevronRight className="w-5 h-5 text-subtle shrink-0" />
      </button>

      {!own && modalOpen && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md max-h-[88dvh] overflow-y-auto rounded-t-[24px] sm:rounded-[24px] bg-surface-4 p-4 pb-[calc(var(--sab,0px)+16px)] sm:pb-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 w-10 h-1 rounded-full bg-foreground/20 sm:hidden" aria-hidden />
            <div className="flex items-center gap-2">
              <PawPrint className="w-4 h-4 text-primary shrink-0" />
              <span className="text-h2 flex-1 truncate">{title}</span>
              <span className="px-2 h-6 rounded-full text-caption font-semibold flex items-center"
                style={{ color: mi.color, background: `color-mix(in srgb, ${mi.color} 16%, transparent)` }}>{mi.label}</span>
              <button type="button" onClick={() => setModalOpen(false)} className="w-8 h-8 rounded-full grid place-items-center text-subtle active:bg-surface-2" aria-label={t("Закрыть")}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <button type="button" onClick={tapPet} style={{ touchAction: "manipulation" }} className="mt-2 mx-auto block select-none active:scale-[0.98] transition-transform"
              aria-label={t("Погладить {name}", { name: title })}>
              <PetSprite species={pet.species} pose={pose} coat={pet.color} sex={pet.sex} acc={pet.accessories} scale={0.62} onPack={setPack} />
            </button>

            <div className="h-2 rounded-full bg-surface-2" aria-label={t("Состояние: {n}%", { n: pet.level })}>
              <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(3, pet.level)}%`, background: mi.color }} />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void feed()} disabled={busy || !pet.can_care}
                className="h-10 rounded-md bg-primary text-primary-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50">
                <Utensils className="w-4 h-4" />{t("Покормить")}
              </button>
              <button type="button" onClick={() => void pat()} disabled={busy || !pet.can_care}
                className="h-10 rounded-md bg-surface-2 text-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-80 disabled:opacity-50">
                <Hand className="w-4 h-4" />{t("Погладить")}
              </button>
            </div>
            <p className="mt-2 text-caption text-subtle">
              {pet.can_care ? t("Одно действие в сутки — и +1 к вайбу") : later ? t("Сегодня вы уже ухаживали — снова {when}", { when: later }) : t("Сегодня вы уже ухаживали")}
            </p>

            {pet.today.length > 0 && (
              <div className="mt-3 flex items-center gap-2">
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
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}