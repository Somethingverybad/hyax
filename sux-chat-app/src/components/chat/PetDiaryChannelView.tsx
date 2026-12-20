import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  Backpack,
  ChevronLeft,
  Clock,
  Compass,
  Flame,
  Heart,
  Package,
  Radio,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { api, type PetDiaryEntryInfo, type PetRpgState } from "@/api/client";
import ShareToChat from "@/components/ShareToChat";
import PetSprite from "@/components/pets/PetSprite";
import { useIsMobile } from "@/hooks/use-mobile";
import { sendToTargets } from "@/lib/forward";
import { getLang, t } from "@/lib/i18n";
import { FEED_READY_EVENT } from "@/lib/navAnim";
import {
  formatPetDiaryShareText,
  markPetDiaryRead,
  PET_DIARY_CHAT_ID,
  PET_RPG_EVENT,
  petDiaryKindBadge,
  petRpgStatusLine,
  pushPetDiaryState,
  speciesTitle,
  usePetDiaryChannel,
} from "@/lib/pets";
import { cn } from "@/lib/utils";
import { useKeyboardHeight } from "@/lib/useKeyboardHeight";
import { useMint } from "@/themes/mint";

interface PetDiaryChannelViewProps {
  userId: string;
  active?: boolean;
  onBack?: () => void;
  onOpenPet: () => void;
}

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

function dayDividerLabel(iso: string, lang: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (target.getTime() === today.getTime()) return t("Сегодня");
  if (target.getTime() === yesterday.getTime()) return t("Вчера");
  const loc = lang === "ko" ? "ko-KR" : lang === "en" ? "en-US" : "ru-RU";
  return d.toLocaleDateString(loc, { day: "numeric", month: "long" });
}

function entryClock(iso: string, lang: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const loc = lang === "ko" ? "ko-KR" : lang === "en" ? "en-US" : "ru-RU";
  return d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
}

export default function PetDiaryChannelView({ userId, active = true, onBack, onOpenPet }: PetDiaryChannelViewProps) {
  const lang = getLang();
  const isMobile = useIsMobile();
  const mint = useMint() && isMobile;
  const cached = usePetDiaryChannel(userId);

  const [state, setState] = useState<PetRpgState | null>(() => cached.state);
  const [archive, setArchive] = useState<PetDiaryEntryInfo[] | null>(null);
  const archiveRequest = useRef(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(!cached.state);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [busy, setBusy] = useState<null | "start" | "parcel" | "letter">(null);
  const [letterText, setLetterText] = useState("");
  const [shareText, setShareText] = useState("");
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [, setTick] = useState(0);

  // The chat list remains mounted during navigation and can still measure
  // its own search/filters. Give the active diary its own higher-priority inset.
  const heading = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = heading.current;
    if (!active || !isMobile || !el) return;
    const root = document.documentElement.style;
    const measure = () => {
      // Layer transforms during a swipe must not affect the final position.
      const height = el.offsetHeight;
      if (height && root.getPropertyValue("--diary-player-top") !== height + "px") {
        root.setProperty("--diary-player-top", height + "px");
      }
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      root.removeProperty("--diary-player-top");
      window.dispatchEvent(new CustomEvent("hyax:player-top"));
    };
  }, [active, isMobile]);

  const feedRef = useRef<HTMLDivElement>(null);
  const letterInputRef = useRef<HTMLTextAreaElement>(null);
  const kbSwipeRef = useRef<{ y: number; done: boolean } | null>(null);
  const initialScrolledRef = useRef(false);
  const nearBottomRef = useRef(true);
  const kb = useKeyboardHeight();

  // Автоподгонка высоты поля весточки (1..3 строки), чтобы весь текст письма был виден целиком.
  useEffect(() => {
    const el = letterInputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(88, Math.max(24, el.scrollHeight))}px`;
  }, [letterText]);

  const applyState = useCallback((next: PetRpgState, scrollIfBottom = false) => {
    setState(next);
    pushPetDiaryState(next);
    if (active) {
      markPetDiaryRead(next.diary[0]?.created_at);
    }
    if (scrollIfBottom && nearBottomRef.current) {
      requestAnimationFrame(() => {
        const el = feedRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
  }, [active]);

  const reload = useCallback(async (quiet = false, scrollIfBottom = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await api.getPetRpg(20);
      applyState(data, scrollIfBottom);
    } catch (e) {
      if (!quiet) toast.error((e as Error)?.message || t("Не удалось загрузить дневник"));
    } finally {
      setLoading(false);
    }
  }, [applyState]);

  useEffect(() => {
    archiveRequest.current++;
    setArchive(null);
    setLoadingOlder(false);
    void reload(!!cached.state, true);
    // Сообщаем анимации перехода чатов, что экран готов.
    requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent(FEED_READY_EVENT, { detail: { chatId: PET_DIARY_CHAT_ID } }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    if (active && state) {
      markPetDiaryRead(state.diary[0]?.created_at);
    }
  }, [active, state?.diary?.[0]?.created_at]);

  useEffect(() => {
    const onRpg = () => {
      void reload(true, true);
    };
    window.addEventListener(PET_RPG_EVENT, onRpg);
    return () => window.removeEventListener(PET_RPG_EVENT, onRpg);
  }, [reload]);

  // Резервный тик раз в 2 минуты (на случай обрыва WS), чтобы размышления питомца всегда приходили вовремя.
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void reload(true, true);
      }
    }, 122_000);
    return () => window.clearInterval(id);
  }, [active, reload]);

  const activeExp = state?.summary.active_expedition || null;
  useEffect(() => {
    if (!activeExp) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 15_000);
    return () => window.clearInterval(id);
  }, [activeExp?.id]);

  const entries = useMemo(
    () => (archive ?? state?.diary ?? []).slice(0, 20).reverse(),
    [state?.diary, archive],
  );

  // Первый рендер с записями — сразу прокручиваем вниз к свежей записи.
  useEffect(() => {
    if (initialScrolledRef.current || entries.length === 0) return;
    initialScrolledRef.current = true;
    requestAnimationFrame(() => {
      const el = feedRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [entries.length]);

  const scrollToBottom = () => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const onFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = dist < 120;
    setShowScrollDown(dist > 220);
  };

  const loadArchive = async (before?: PetDiaryEntryInfo) => {
    const request = ++archiveRequest.current;
    setLoadingOlder(true);
    try {
      const res = await api.getPetDiary({
        history: true, before: before?.created_at, beforeId: before?.id, limit: 20,
      });
      if (request !== archiveRequest.current) return;
      setArchive(res.entries);
      setHasMore(res.has_more);
      requestAnimationFrame(scrollToBottom);
    } catch {
      toast.error(t("Не удалось загрузить ранние записи"));
    } finally {
      if (request === archiveRequest.current) setLoadingOlder(false);
    }
  };

  const handleStart = async () => {
    setBusy("start");
    try {
      const next = await api.startPetExpedition();
      applyState(next, true);
      toast.success(t("Питомец отправился в поход!"));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не получилось отправить в поход"));
    } finally {
      setBusy(null);
    }
  };

  const handleParcel = async () => {
    setBusy("parcel");
    try {
      const next = await api.sendPetParcel();
      applyState(next, true);
      toast.success(t("Посылка с гостинцем доставлена в поход!"));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не удалось отправить посылку"));
    } finally {
      setBusy(null);
    }
  };

  const handleLetter = async () => {
    const msg = letterText.trim();
    if (!msg || busy) return;
    setBusy("letter");
    try {
      const next = await api.sendPetLetter(msg);
      setLetterText("");
      applyState(next, true);
      toast.success(t("Весточка дошла до питомца!"));
    } catch (e) {
      toast.error((e as Error)?.message || t("Не удалось отправить весточку"));
    } finally {
      setBusy(null);
    }
  };

  const pet = state?.pet ?? cached.pet;
  const petName = pet ? (pet.name || speciesTitle(pet.species, lang)) : t("Дневник питомца");
  const summary = state?.summary ?? pet?.rpg ?? null;
  const level = summary?.rpg_level ?? pet?.rpg_level ?? 1;
  const bond = summary?.bond ?? 0;
  const pocketsUsed = summary?.slots_used ?? 0;
  const pocketsCap = summary?.slots_total ?? 3;
  const isHunger = activeExp?.kind === "hunger";
  const expLoc = activeExp ? (activeExp.location_name?.[lang] || activeExp.location_name?.ru || activeExp.location_id) : "";

  const progressPct = (() => {
    if (!activeExp) return 0;
    const s = new Date(activeExp.started_at).getTime();
    const e = new Date(activeExp.ends_at).getTime();
    if (e <= s) return 100;
    return Math.max(4, Math.min(100, Math.round(((Date.now() - s) / (e - s)) * 100)));
  })();

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-background relative">
      <div ref={heading} className="shrink-0">
      {/* Шапка канала */}
      <div
        className={cn(
          "shrink-0 flex items-center gap-2.5 px-3 py-2.5 pad-safe-top relative z-20",
          mint ? "mint-glass mint-glass-flat border-b border-border/40" : "bg-surface-1 border-b border-border",
        )}
      >
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label={t("Назад")}
            className="w-9 h-9 -ml-1 rounded-full grid place-items-center text-foreground hover:bg-surface-2 active:scale-95 shrink-0"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenPet}
          className="flex items-center gap-2.5 flex-1 min-w-0 text-left active:opacity-80"
        >
          <div
            className={cn(
              "w-10 h-10 shrink-0 rounded-full bg-surface-3 flex items-center justify-center overflow-hidden relative",
              activeExp && (isHunger ? "ring-2 ring-orange-400/75" : "ring-2 ring-primary/70"),
            )}
          >
            {pet ? (
              <PetSprite
                species={pet.species}
                pose="sit"
                coat={pet.color}
                sex={pet.sex}
                acc={pet.accessories}
                scale={0.17}
                cacheLoop
              />
            ) : (
              <Radio className="w-5 h-5 text-primary" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <Radio className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="text-h2 md:text-[16px] font-semibold truncate">
                {archive !== null ? t("История находок") : t("Дневник · {name}", { name: petName })}
              </span>
              <span className="shrink-0 inline-flex items-center px-1.5 h-4.5 rounded-full bg-primary/15 text-primary text-[10px] font-bold tabular-nums">
                {t("Ур. {n}", { n: level })}
              </span>
            </div>
            <p className="text-caption text-subtle truncate">
              {pet ? petRpgStatusLine(pet, lang) : t("Походы и дневник")}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (archive === null) void loadArchive();
            else {
              setArchive(null);
              requestAnimationFrame(scrollToBottom);
            }
          }}
          aria-label={archive === null ? t("История находок") : t("В дневник")}
          title={archive === null ? t("История находок") : t("В дневник")}
          aria-pressed={archive !== null}
          disabled={loadingOlder}
          className="w-9 h-9 rounded-full grid place-items-center text-subtle hover:bg-surface-2 aria-pressed:bg-primary/15 aria-pressed:text-primary shrink-0"
        >
          <Archive className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => archive === null ? void reload(false, false) : void loadArchive()}
          disabled={loading}
          aria-label={t("Обновить")}
          title={t("Обновить")}
          className="w-9 h-9 rounded-full grid place-items-center text-subtle hover:bg-surface-2 hover:text-foreground active:scale-95 shrink-0"
        >
          <RefreshCw className={cn("w-4 h-4", loading && "animate-spin")} />
        </button>
        <button
          type="button"
          onClick={onOpenPet}
          aria-label={t("Питомец и гардероб")}
          title={t("Питомец и рюкзак")}
          className="h-9 px-2.5 rounded-full bg-surface-2 hover:bg-surface-3 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 active:scale-95"
        >
          <Backpack className="w-4 h-4 text-primary" />
          <span className="hidden sm:inline">{t("Рюкзак")}</span>
        </button>
      </div>

      {/* Компактная полоска статуса похода / сумки / связи */}
      {pet && state && (
        <div
          className={cn(
            "shrink-0 relative z-20 px-3.5 py-2 border-b border-border/70 flex flex-col gap-1.5",
            activeExp
              ? isHunger
                ? "bg-orange-500/10"
                : "bg-primary/5"
              : "bg-surface-2/60",
          )}
        >
          <div className="flex items-center justify-between gap-2 text-caption">
            {activeExp ? (
              <div className="flex items-center gap-1.5 min-w-0 font-medium">
                {isHunger ? (
                  <Flame className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                ) : (
                  <Compass className="w-3.5 h-3.5 text-primary shrink-0" />
                )}
                <span className="truncate">
                  {activeExp.location_emoji} {expLoc}
                </span>
                <span className="text-subtle tabular-nums shrink-0 inline-flex items-center gap-0.5">
                  <Clock className="w-3 h-3" />
                  {formatCountdown(activeExp.ends_at)}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0 text-subtle">
                <span className="truncate">
                  {pet.follow_owner ? t("Ходит за вами") : t("Самовыгул")}
                </span>
              </div>
            )}

            <div className="flex items-center gap-2.5 shrink-0 text-[11px] text-subtle tabular-nums">
              <button type="button" onClick={onOpenPet} className="inline-flex items-center gap-1 hover:text-foreground">
                <Backpack className="w-3.5 h-3.5 text-primary" />
                <span>{pocketsUsed}/{pocketsCap}</span>
              </button>
              <span className="inline-flex items-center gap-1" title={t("Внимание и связь")}>
                <Heart className="w-3.5 h-3.5 text-pink-400" />
                <span>{bond}/100</span>
              </span>
            </div>
          </div>

          {activeExp && (
            <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-500",
                  isHunger ? "bg-gradient-to-r from-orange-500 to-rose-500" : "bg-primary",
                )}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      </div>
      {active && isMobile && (
        <div aria-hidden className="shrink-0" style={{height: "calc(var(--player-h, 0px) + var(--call-h, 0px))"}} />
      )}

      {/* Лента записей канала (от старых к новым, свежие внизу). Обёртка с overflow-hidden
          обрезает ленту под шапкой, когда KeyboardSync поднимает .chat-scroll и .pad-safe-bottom. */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div
        ref={feedRef}
        onScroll={onFeedScroll}
        onTouchStart={(e) => {
          kbSwipeRef.current = { y: e.touches[0].clientY, done: false };
        }}
        onTouchMove={(e) => {
          const s = kbSwipeRef.current;
          if (!s || s.done || kb <= 0) return;
          if (e.touches[0].clientY - s.y > 50) {
            s.done = true;
            letterInputRef.current?.blur();
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain chat-scroll px-3 md:px-6"
      >
        <div className="md:max-w-[720px] mx-auto py-3 space-y-2.5">
          {archive !== null && (
            <div className="flex justify-center gap-4 text-xs text-primary mb-3">
              <button type="button" disabled={loadingOlder} onClick={() => { setArchive(null); requestAnimationFrame(scrollToBottom); }}>{t("В дневник")}</button>
              <button type="button" disabled={loadingOlder} onClick={() => void loadArchive()}>{t("Последние находки")}</button>
            </div>
          )}
          {archive !== null && hasMore && entries.length > 0 && (
            <div className="flex justify-center pb-1">
              <button
                type="button"
                onClick={() => void loadArchive(entries[0])}
                disabled={loadingOlder}
                className="text-xs text-muted-foreground px-3.5 py-1.5 bg-surface-2 hover:bg-surface-3 rounded-full disabled:opacity-60"
              >
                {loadingOlder ? t("Загружаю…") : t("Показать старые записи")}
              </button>
            </div>
          )}

          {archive !== null && !entries.length ? (
            <p className="py-12 text-center text-small text-subtle">{t("Находок пока нет")}</p>
          ) : loading && entries.length === 0 ? (
            <div className="py-12 text-center text-small text-subtle">
              {t("Загрузка…")}
            </div>
          ) : entries.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-full bg-surface-2 flex items-center justify-center">
                <Sparkles className="w-6 h-6 text-primary" />
              </div>
              <p className="text-body font-medium">{t("Дневник пока пуст")}</p>
              <p className="text-small text-subtle max-w-xs mx-auto">
                {t("В дневнике пока тихо — отправьте питомца в поход или подождите самовыгула.")}
              </p>
              {state?.can_send_now && (
                <button
                  type="button"
                  disabled={busy === "start"}
                  onClick={() => void handleStart()}
                  className="h-10 px-4 rounded-xl bg-primary text-primary-foreground text-small font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] disabled:opacity-50"
                >
                  <Compass className="w-4 h-4" />
                  {t("Отправить сейчас")}
                </button>
              )}
            </div>
          ) : (
            entries.map((entry, idx) => {
              const prevDay = idx > 0 ? dayDividerLabel(entries[idx - 1].created_at, lang) : "";
              const curDay = dayDividerLabel(entry.created_at, lang);
              const showDay = curDay && curDay !== prevDay;
              const badge = petDiaryKindBadge(entry.kind);
              const entryText = entry.texts?.[lang] || entry.texts?.ru || entry.text;
              const loc = entry.location_name?.[lang] || entry.location_name?.ru;
              const isHighlight = entry.kind === "bag_upgrade" || entry.kind === "level_up" || entry.kind === "encounter" || entry.kind === "reincarnation";
              const isHungerEntry = entry.kind === "hunger_depart" || entry.kind === "hunger_event" || entry.kind === "hunger_return";

              return (
                <div key={entry.id} className="space-y-2.5">
                  {showDay && (
                    <div className="flex justify-center py-1">
                      <span className="px-3 py-0.5 rounded-full bg-surface-2/90 text-[11px] font-medium text-subtle">
                        {curDay}
                      </span>
                    </div>
                  )}
                  <article
                    className={cn(
                      "rounded-2xl bg-surface-2/95 border p-3.5 space-y-2 shadow-xs",
                      isHungerEntry
                        ? "border-orange-500/35"
                        : isHighlight
                          ? "border-primary/35"
                          : "border-border/60",
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={cn("px-2 h-5 rounded-full text-[10px] font-semibold inline-flex items-center shrink-0", badge.tone)}>
                        {badge.label}
                      </span>
                      {loc && (
                        <span className="text-[11px] text-subtle truncate">
                          {entry.location_emoji} {loc}
                        </span>
                      )}
                      <span className="ml-auto text-[11px] text-subtle tabular-nums shrink-0">
                        {entryClock(entry.created_at, lang)}
                      </span>
                    </div>

                    <p className="text-body leading-relaxed text-foreground break-words whitespace-pre-wrap">
                      {entryText}
                    </p>

                    <div className="flex items-center justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (!pet) return;
                          setShareText(formatPetDiaryShareText(pet, entry, lang));
                        }}
                        className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full bg-surface-3/70 hover:bg-surface-3 text-[11px] font-medium text-subtle hover:text-foreground active:scale-95 transition-colors"
                      >
                        <Share2 className="w-3 h-3" />
                        <span>{t("Переслать в чат")}</span>
                      </button>
                    </div>
                  </article>
                </div>
              );
            })
          )}
        </div>
      </div>
      </div>

      {/* Кнопка прокрутки вниз — всегда в DOM, чтобы KeyboardSync синхронно двигал .kb-lift */}
      <div className={cn("relative h-0 z-20 kb-lift transition-opacity", !showScrollDown && "opacity-0 pointer-events-none")}>
        <button
          type="button"
          onClick={scrollToBottom}
          tabIndex={showScrollDown ? 0 : -1}
          aria-label={t("Вниз")}
          className="absolute right-4 bottom-3 w-10 h-10 rounded-full bg-surface-4 border border-border shadow-md grid place-items-center text-foreground active:scale-95"
        >
          <ArrowDown className="w-5 h-5" />
        </button>
      </div>

      {/* Нижняя панель канала: весточка, посылка или отправка в поход (.pad-safe-bottom поднимает панель над клавиатурой iOS/Android) */}
      {pet && state && (
        <div className="shrink-0 relative z-20 px-3 pt-2 pad-safe-bottom border-t border-border bg-surface-1">
          <div className="md:max-w-[720px] mx-auto">
            {activeExp ? (
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  disabled={!state.can_parcel || busy !== null}
                  onClick={() => void handleParcel()}
                  title={t("Посылка с гостинцем (−{n} связи)", { n: state.parcel_cost })}
                  className="h-10 px-3 rounded-xl bg-surface-2 hover:bg-surface-3 border border-border/70 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45 active:scale-95"
                >
                  <Package className="w-4 h-4 text-pink-400" />
                  <span className="hidden sm:inline">{t("Посылка")}</span>
                  <span className="text-[10px] text-subtle tabular-nums">−{state.parcel_cost}</span>
                </button>
                <div className="flex-1 min-w-0 flex items-end gap-1.5 min-h-10 py-1.5 pl-3 pr-1.5 rounded-xl bg-surface-2 border border-border/70 focus-within:border-primary/60">
                  <textarea
                    ref={letterInputRef}
                    rows={1}
                    enterKeyHint="send"
                    value={letterText}
                    onChange={(e) => setLetterText(e.target.value.slice(0, 140))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleLetter();
                      }
                    }}
                    disabled={!state.can_letter || busy !== null}
                    placeholder={
                      state.can_letter
                        ? t("Весточка из дома (−{n} связи)…", { n: state.letter_cost })
                        : t("Не хватает связи ({cur}/{need})", { cur: bond, need: state.letter_cost })
                    }
                    className="flex-1 min-w-0 max-h-[88px] resize-none bg-transparent outline-none py-0.5 text-[16px] sm:text-small leading-snug text-foreground caret-primary placeholder:text-subtle disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={!state.can_letter || !letterText.trim() || busy !== null}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleLetter()}
                    aria-label={t("Отправить весточку")}
                    className="w-7 h-7 rounded-lg bg-primary text-primary-foreground grid place-items-center shrink-0 disabled:opacity-40 active:scale-95"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : state.can_send_now ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleStart()}
                  className="flex-1 h-10 rounded-xl bg-primary text-primary-foreground text-small font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50"
                >
                  <Compass className="w-4 h-4" />
                  <span>{busy === "start" ? t("Собираем рюкзак…") : t("Отправить в поход сейчас")}</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenPet}
                  className="h-10 px-3.5 rounded-xl bg-surface-2 hover:bg-surface-3 border border-border/70 text-small font-medium inline-flex items-center gap-1.5 shrink-0 active:scale-95"
                >
                  <Backpack className="w-4 h-4 text-primary" />
                  <span>{t("Рюкзак")}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenPet}
                className="w-full h-10 rounded-xl bg-surface-2 hover:bg-surface-3 border border-border/70 text-small font-medium text-foreground inline-flex items-center justify-center gap-2 active:scale-[0.98]"
              >
                <Backpack className="w-4 h-4 text-primary" />
                <span>
                  {pet.follow_owner
                    ? t("Питомец ходит с вами · открыть профиль питомца")
                    : t("Открыть профиль и рюкзак питомца")}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Шеринг записи дневника в чат */}
      <ShareToChat
        open={!!shareText}
        text={shareText}
        includeChannels
        onClose={() => setShareText("")}
        title={t("Переслать запись дневника")}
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
