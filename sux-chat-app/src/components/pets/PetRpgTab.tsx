import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Backpack,
  Clock,
  Compass,
  Flame,
  Heart,
  Mail,
  Package,
  Radio,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import { api, type Pet, type PetDiaryEntryInfo, type PetRpgState } from "@/api/client";
import ShareToChat from "@/components/ShareToChat";
import PetSprite from "@/components/pets/PetSprite";
import { sendToTargets } from "@/lib/forward";
import { getLang, t } from "@/lib/i18n";
import {
  formatPetDiaryShareText,
  markPetDiaryRead,
  PET_DIARY_CHAT_ID,
  PET_RPG_EVENT,
  petDiaryKindBadge,
  pushPetDiaryState,
  rememberMyPet,
  savePetFollow,
  storePetOf,
} from "@/lib/pets";
import { readCache } from "@/lib/session-cache";
import { cn } from "@/lib/utils";

const RARITY_STYLE: Record<string, string> = {
  common: "border-border bg-surface-2 text-foreground",
  uncommon: "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/35 dark:text-emerald-200",
  rare: "border-sky-500/40 bg-sky-500/12 text-sky-800 dark:border-sky-400/40 dark:text-sky-200",
  epic: "border-purple-500/45 bg-purple-500/15 text-purple-800 dark:border-purple-400/45 dark:text-purple-200",
  legendary: "border-amber-500/55 bg-amber-500/18 text-amber-900 dark:border-amber-400/55 dark:text-amber-200",
};

function formatCountdown(endsIso: string): string {
  const sec = Math.max(0, Math.floor((new Date(endsIso).getTime() - Date.now()) / 1000));
  if (sec <= 0) return t("вот-вот вернётся");
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}ч ${String(m).padStart(2, "0")}м`;
  if (m > 0) return `${m}м ${String(s).padStart(2, "0")}с`;
  return `${s}с`;
}

function formatEntryTime(iso: string, lang: string): string {
  try {
    const d = new Date(iso);
    const sameDay = new Date().toDateString() === d.toDateString();
    const loc = lang === "ko" ? "ko-KR" : lang === "en" ? "en-US" : "ru-RU";
    return sameDay
      ? d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleString(loc, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

interface PetRpgTabProps {
  pet: Pet | null;
  onPetUpdated: (pet: Pet) => void;
  onOpenWardrobe: () => void;
}

export default function PetRpgTab({ pet, onPetUpdated, onOpenWardrobe }: PetRpgTabProps) {
  const navigate = useNavigate();
  const lang = getLang();
  const me = readCache<{ id?: string }>("user");

  const [state, setState] = useState<PetRpgState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<null | "start" | "parcel" | "letter" | "follow" | "more">(null);
  const [letterOpen, setLetterOpen] = useState(false);
  const [letterText, setLetterText] = useState("");
  const letterInputRef = useRef<HTMLTextAreaElement>(null);
  const [shareText, setShareText] = useState("");

  useEffect(() => {
    const el = letterInputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(88, Math.max(24, el.scrollHeight))}px`;
  }, [letterText, letterOpen]);
  const [hasMoreDiary, setHasMoreDiary] = useState(false);
  const [, setTick] = useState(0);
  const onPetUpdatedRef = useRef(onPetUpdated);
  onPetUpdatedRef.current = onPetUpdated;
  const endReloadAtRef = useRef(0);

  const applyState = useCallback((next: PetRpgState) => {
    setState(next);
    setHasMoreDiary(next.diary.length >= 40);
    pushPetDiaryState(next);
    if (next.diary[0]?.created_at) markPetDiaryRead(next.diary[0].created_at);
    if (next.pet) {
      onPetUpdatedRef.current(next.pet);
      rememberMyPet(next.pet);
      if (me?.id) storePetOf(me.id, next.pet, true);
    }
  }, [me?.id]);

  const reload = useCallback(async (quiet = false) => {
    if (!pet) { setLoading(false); return; }
    if (!quiet) setLoading(true);
    try {
      const data = await api.getPetRpg(40);
      applyState(data);
    } catch (e) {
      if (!quiet) toast.error((e as Error)?.message || t("Не удалось загрузить дневник"));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [pet?.id, applyState]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void reload(false); }, [reload]);

  useEffect(() => {
    const onWs = () => { void reload(true); };
    window.addEventListener(PET_RPG_EVENT, onWs);
    return () => window.removeEventListener(PET_RPG_EVENT, onWs);
  }, [reload]);

  // Живой таймер обратного отсчёта во время активной вылазки
  const activeExp = state?.summary.active_expedition ?? null;
  useEffect(() => {
    if (!activeExp) return;
    const id = window.setInterval(() => {
      setTick((n) => n + 1);
      const now = Date.now();
      if (new Date(activeExp.ends_at).getTime() <= now && now - endReloadAtRef.current >= 5000) {
        endReloadAtRef.current = now;
        void reload(true);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeExp?.id, activeExp?.ends_at, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // Обновление раз в 2 минуты для спокойных мыслей питомца в дневнике
  useEffect(() => {
    if (!pet) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void reload(true);
      }
    }, 122_000);
    return () => window.clearInterval(id);
  }, [pet?.id, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!pet) {
    return (
      <div className="mt-6 w-full max-w-[380px] rounded-2xl bg-surface-4 p-6 text-center space-y-3">
        <Compass className="w-10 h-10 mx-auto text-primary" />
        <p className="text-body font-semibold">{t("Сначала заведите питомца")}</p>
        <p className="text-small text-subtle">{t("Он сам начнёт ходить в экспедиции, вести дневник и приносить трофеи")}</p>
        <button
          type="button"
          onClick={onOpenWardrobe}
          className="w-full h-11 rounded-md bg-primary text-primary-foreground text-small font-semibold active:opacity-90"
        >
          {t("Выбрать питомца")}
        </button>
      </div>
    );
  }

  if (loading && !state) {
    return (
      <div className="mt-4 w-full max-w-[380px] space-y-3">
        <div className="h-28 rounded-2xl bg-surface-4 animate-pulse" />
        <div className="h-36 rounded-2xl bg-surface-4 animate-pulse" />
        <div className="h-48 rounded-2xl bg-surface-4 animate-pulse" />
      </div>
    );
  }

  if (!state) return null;

  const { summary, pockets, bag_tiers, diary } = state;
  const xpPct = Math.min(100, Math.round((summary.xp / Math.max(1, summary.xp_next)) * 100));
  const bondPct = Math.min(100, Math.round((summary.bond / Math.max(1, summary.bond_max)) * 100));
  const nextBag = bag_tiers.find((b) => b.tier === summary.bag_tier + 1);
  const bagName = summary.bag_name?.[lang] || summary.bag_name?.ru || t("Карманы");
  const isHunger = activeExp?.kind === "hunger";

  const startNow = async () => {
    if (busy) return;
    setBusy("start");
    try {
      const next = await api.startPetExpedition();
      applyState(next);
      toast.success(t("Питомец отправился в поход!"));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не получилось отправить"));
    } finally {
      setBusy(null);
    }
  };

  const switchToRoam = async () => {
    if (busy) return;
    setBusy("follow");
    try {
      await savePetFollow(false);
      await reload(true);
      toast.success(t("Включён самовыгул — теперь питомец может ходить в походы"));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не получилось"));
    } finally {
      setBusy(null);
    }
  };

  const doParcel = async () => {
    if (busy) return;
    setBusy("parcel");
    try {
      const next = await api.sendPetParcel();
      applyState(next);
      toast.success(t("📦 Посылка доставлена питомцу!"));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не получилось отправить посылку"));
    } finally {
      setBusy(null);
    }
  };

  const doLetter = async () => {
    const txt = letterText.trim();
    if (busy || !txt) return;
    setBusy("letter");
    try {
      const next = await api.sendPetLetter(txt);
      applyState(next);
      setLetterText("");
      setLetterOpen(false);
      toast.success(next.reply ? `🐾 ${next.reply}` : t("📩 Весточка дошла до питомца!"));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не получилось отправить весточку"));
    } finally {
      setBusy(null);
    }
  };

  const loadMoreDiary = async () => {
    if (busy || !diary.length) return;
    setBusy("more");
    try {
      const last = diary[diary.length - 1];
      const res = await api.getPetDiary({ before: last.created_at, limit: 30 });
      setState((cur) => (cur ? { ...cur, diary: [...cur.diary, ...res.entries] } : cur));
      setHasMoreDiary(res.has_more);
    } catch {
      toast.error(t("Не удалось загрузить ещё записи"));
    } finally {
      setBusy(null);
    }
  };

  const openShare = (entry: PetDiaryEntryInfo) => {
    setShareText(formatPetDiaryShareText(state.pet, entry, lang));
  };

  return (
    <div className="mt-3 w-full max-w-[380px] space-y-3">
      {/* 1. Уровень, опыт и связь */}
      <div className="rounded-2xl bg-surface-4 p-4 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-14 h-14 rounded-xl bg-surface-2 shrink-0 flex items-center justify-center overflow-hidden">
            <PetSprite
              species={state.pet.species}
              pose={activeExp ? (isHunger ? "sad" : "walk") : "purr"}
              coat={state.pet.color}
              sex={state.pet.sex}
              acc={state.pet.accessories}
              scale={0.32}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="px-2 h-5 rounded-full bg-primary/20 text-primary text-[11px] font-bold inline-flex items-center">
                {t("Ур. {n}", { n: summary.rpg_level })}
              </span>
              <span className="text-caption text-subtle tabular-nums">
                {t("Походов: {n}", { n: summary.expeditions_completed })}
              </span>
              <button
                type="button"
                onClick={() => void reload(false)}
                className="ml-auto w-7 h-7 rounded-full bg-surface-2 grid place-items-center text-subtle active:scale-95"
                aria-label={t("Обновить")}
              >
                <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-subtle">
              <span>{t("Опыт")}</span>
              <span className="tabular-nums font-medium">{summary.xp} / {summary.xp_next} XP</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-surface-2 overflow-hidden">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-500"
                style={{ width: `${Math.max(4, xpPct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Бесплатная шкала Внимание / Связь */}
        <div className="pt-1 border-t border-border/60">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 font-medium text-foreground">
              <Heart className="w-3.5 h-3.5 text-pink-400" />
              {t("Внимание и связь")}
            </span>
            <span className="tabular-nums font-semibold text-pink-600 dark:text-pink-300">{summary.bond} / {summary.bond_max}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-surface-2 overflow-hidden">
            <div
              className="h-full rounded-full bg-[linear-gradient(90deg,#f472b6,#fb7185)] transition-[width] duration-500"
              style={{ width: `${Math.max(2, bondPct)}%` }}
            />
          </div>
          <p className="mt-1 text-[11px] text-subtle">
            {t("Копится бесплатно от ухода за питомцем и общения в чатах")}
          </p>
        </div>
      </div>

      {/* 2. Текущий статус и вылазка */}
      <div className={cn(
        "rounded-2xl p-4 space-y-3 border",
        isHunger
          ? "bg-orange-500/10 border-orange-400/35"
          : activeExp
            ? "bg-surface-4 border-primary/30"
            : "bg-surface-4 border-transparent",
      )}>
        {activeExp ? (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-lg leading-none">{activeExp.location_emoji}</span>
                  <span className="text-body font-semibold truncate">
                    {activeExp.location_name?.[lang] || activeExp.location_name?.ru}
                  </span>
                </div>
                <p className={cn("mt-0.5 text-caption", isHunger ? "text-orange-700 dark:text-orange-300 font-medium" : "text-subtle")}>
                  {isHunger
                    ? t("Голодный промысел — ворчит и ищет перекус (без редких трофеев)")
                    : t("Автономная вылазка · +{n} XP", { n: activeExp.xp_earned })}
                </p>
              </div>
              <span className="px-2.5 h-6 rounded-full bg-surface-2 text-caption font-semibold inline-flex items-center gap-1 shrink-0 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-primary" />
                {formatCountdown(activeExp.ends_at)}
              </span>
            </div>

            <div className="h-2 rounded-full bg-surface-2 overflow-hidden">
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-500",
                  isHunger ? "bg-orange-400" : "bg-primary",
                )}
                style={{ width: `${Math.max(5, Math.round(activeExp.progress * 100))}%` }}
              />
            </div>

            {/* Косвенные действия: Посылка и Весточка */}
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                disabled={busy !== null || !state.can_parcel}
                onClick={() => void doParcel()}
                className="h-10 px-2.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-small font-medium flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-45"
              >
                <Package className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="truncate">{busy === "parcel" ? "…" : t("Посылка")}</span>
                <span className="text-[10px] text-subtle tabular-nums">({state.parcel_cost})</span>
              </button>
              <button
                type="button"
                disabled={busy !== null || !state.can_letter}
                onClick={() => setLetterOpen((v) => !v)}
                className="h-10 px-2.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-small font-medium flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-45"
              >
                <Mail className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="truncate">{t("Весточка")}</span>
                <span className="text-[10px] text-subtle tabular-nums">({state.letter_cost})</span>
              </button>
            </div>

            {letterOpen && (
              <div className="space-y-2 pt-1">
                <div className="flex items-end gap-2">
                  <div className="flex-1 min-w-0 flex items-center min-h-10 py-1.5 px-3 rounded-xl bg-surface-2 border border-border/70 focus-within:border-primary/60">
                    <textarea
                      ref={letterInputRef}
                      rows={1}
                      autoFocus
                      enterKeyHint="send"
                      value={letterText}
                      onChange={(e) => setLetterText(e.target.value.slice(0, 160))}
                      maxLength={160}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void doLetter();
                        }
                      }}
                      placeholder={t("Напишите фразу питомцу в дорогу…")}
                      className="w-full max-h-[88px] resize-none bg-transparent outline-none py-0.5 text-[16px] sm:text-small leading-snug text-foreground caret-primary placeholder:text-subtle"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy === "letter" || !letterText.trim()}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void doLetter()}
                    className="h-10 px-3.5 rounded-xl bg-primary text-primary-foreground text-small font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-50 active:opacity-90"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-[11px] text-subtle">
                  {t("Дойдёт через случайность (бутылка, сорока, вещий сон) — питомец ответит в своём стиле!")}
                </p>
              </div>
            )}
          </>
        ) : summary.follow_owner ? (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary shrink-0" />
              <span className="text-body font-semibold">{t("Сейчас ходит за вами")}</span>
            </div>
            <p className="text-caption text-subtle">
              {t("При включённом «Ходит со мной» питомец не уходит в обычные походы. Переключитесь на самовыгул, чтобы отпустить его за трофеями.")}
            </p>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void switchToRoam()}
              className="w-full h-10 rounded-xl bg-surface-2 text-small font-semibold active:opacity-80 disabled:opacity-50"
            >
              {busy === "follow" ? "…" : t("Включить самовыгул")}
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Compass className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="text-body font-semibold truncate">{t("Гуляет сам по себе")}</span>
              </div>
              <span className="text-caption text-subtle">{t("Готов к вылазке")}</span>
            </div>
            <p className="text-caption text-subtle">
              {state.pet.level < 30
                ? t("Питомец голоден! Покормите его, иначе он сбежит на голодный промысел без редкого лута.")
                : t("Сам уходит в походы на 1,5–3 часа, но можно отправить прямо сейчас.")}
            </p>
            <button
              type="button"
              disabled={busy !== null || !state.can_send_now}
              onClick={() => void startNow()}
              className="w-full h-11 rounded-xl bg-primary text-primary-foreground text-small font-semibold flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50"
            >
              <Flame className="w-4 h-4" />
              {busy === "start" ? t("Собираем карманы…") : t("Отправить сейчас")}
            </button>
          </div>
        )}
      </div>

      {/* 3. Рюкзак и слоты карманов */}
      <div className="rounded-2xl bg-surface-4 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-lg leading-none">{summary.bag_emoji}</span>
            <div className="min-w-0">
              <span className="block text-small font-semibold truncate">{bagName}</span>
              {nextBag ? (
                <span className="block text-[11px] text-subtle truncate">
                  {t("Дальше: {name} ({slots} сл.)", {
                    name: nextBag.name?.[lang] || nextBag.name?.ru,
                    slots: nextBag.slots,
                  })}
                </span>
              ) : (
                <span className="block text-[11px] text-amber-700 dark:text-amber-300/90">{t("Максимальная вместимость!")}</span>
              )}
            </div>
          </div>
          <span className="px-2 h-6 rounded-full bg-surface-2 text-caption font-semibold inline-flex items-center gap-1 tabular-nums shrink-0">
            <Backpack className="w-3.5 h-3.5 text-primary" />
            {summary.slots_used} / {summary.slots_total}
          </span>
        </div>

        <div className="flex flex-col gap-2">
          {Array.from({ length: summary.slots_total }, (_, idx) => {
            const item = pockets[idx];
            if (!item) {
              return (
                <div
                  key={`empty-${idx}`}
                  className="h-11 rounded-xl border border-dashed border-border/80 bg-surface-2/40 flex items-center justify-center text-[11px] text-subtle/70"
                >
                  {t("Пустой слот")}
                </div>
              );
            }
            const isTrophy = item.kind.startsWith("trophy_");
            const itemName = item.name?.[lang] || item.name?.ru || item.code;
            return (
              <div
                key={item.id || idx}
                className={cn(
                  "min-h-13 rounded-xl border px-3 py-2 flex items-center gap-2.5",
                  isTrophy
                    ? "border-amber-500/55 dark:border-amber-400/55 bg-[linear-gradient(135deg,rgba(245,200,66,0.16),rgba(168,85,247,0.14))] text-foreground"
                    : (RARITY_STYLE[item.rarity] || RARITY_STYLE.common),
                )}
              >
                <span className="text-xl leading-none shrink-0">{item.emoji || "🎒"}</span>
                <div className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold leading-snug break-words">{itemName}</span>
                  <span className={cn("block text-[11px] leading-snug mt-0.5", isTrophy ? "text-amber-700 dark:text-amber-300 font-medium" : "text-subtle")}>
                    {item.kind === "trophy_pet"
                      ? t("Новый друг — приведёт домой")
                      : isTrophy
                      ? t("Трофей — отдаст дома")
                      : item.category === "snack"
                        ? t("Заначка еды")
                        : item.category === "talisman"
                          ? t("Талисман удачи")
                          : item.category === "artifact"
                            ? t("Странный артефакт")
                            : t("Вещь питомца")}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[11px] text-subtle pt-0.5">
          <span>{t("Свои вещи питомец сам ест, меняет и продаёт")}</span>
          {state.pzd_eligible && (
            <span className="tabular-nums shrink-0 ml-2">
              <Trophy className="w-3 h-3 inline mr-0.5 text-amber-400" />
              {state.pzd_weekly_earned}/{state.pzd_weekly_cap} PZD
            </span>
          )}
        </div>
      </div>

      {/* 4. Лента дневника */}
      <div className="rounded-2xl bg-surface-4 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-body font-semibold">{t("Дневник похода")}</span>
          <button
            type="button"
            onClick={() => navigate("/chat", { state: { chatId: PET_DIARY_CHAT_ID, kind: "pet_diary" } })}
            className="inline-flex items-center gap-1 text-caption text-primary hover:underline active:opacity-75"
          >
            <Radio className="w-3.5 h-3.5" />
            <span>{t("Открыть как канал")}</span>
          </button>
        </div>

        {diary.length === 0 ? (
          <p className="text-small text-subtle py-4 text-center">
            {t("В дневнике пока тихо — отправьте питомца в поход или подождите самовыгула.")}
          </p>
        ) : (
          <div className="space-y-2.5">
            {diary.map((entry) => {
              const badge = petDiaryKindBadge(entry.kind);
              const entryText = entry.texts?.[lang] || entry.texts?.ru || entry.text;
              const loc = entry.location_name?.[lang] || entry.location_name?.ru;
              return (
                <div key={entry.id} className="rounded-xl bg-surface-2/85 border border-border/60 p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className={cn("px-2 h-5 rounded-full text-[10px] font-semibold inline-flex items-center", badge.tone)}>
                      {badge.label}
                    </span>
                    {loc && (
                      <span className="text-[11px] text-subtle truncate">
                        {entry.location_emoji} {loc}
                      </span>
                    )}
                    <span className="ml-auto text-[10px] text-subtle tabular-nums shrink-0">
                      {formatEntryTime(entry.created_at, lang)}
                    </span>
                    <button
                      type="button"
                      onClick={() => openShare(entry)}
                      aria-label={t("Переслать в чат")}
                      title={t("Переслать в чат")}
                      className="w-6 h-6 rounded-full hover:bg-surface-3 grid place-items-center text-subtle active:scale-90 shrink-0"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-small leading-snug text-foreground break-words whitespace-pre-wrap">
                    {entryText}
                  </p>
                </div>
              );
            })}
            {hasMoreDiary && (
              <button
                type="button"
                disabled={busy === "more"}
                onClick={() => void loadMoreDiary()}
                className="w-full h-9 rounded-xl bg-surface-2 text-caption font-semibold text-subtle active:opacity-80 disabled:opacity-50"
              >
                {busy === "more" ? t("Загрузка…") : t("Показать более ранние записи")}
              </button>
            )}
          </div>
        )}
      </div>

      <ShareToChat
        open={!!shareText}
        text={shareText}
        includeChannels
        title={t("Поделиться записью дневника")}
        onClose={() => setShareText("")}
        onSend={(targets, comment) =>
          sendToTargets(
            targets,
            comment,
            (chatId) => api.sendMessage(chatId, shareText),
            (tg) => (tg.kind === "saved" ? t("Добавлено в избранное") : t("Отправлено: {title}", { title: tg.title })),
          )
        }
      />
    </div>
  );
}
