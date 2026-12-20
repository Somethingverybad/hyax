import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { toast } from "sonner";
import { api, type PetAction, type PetBrief, type PetMood } from "@/api/client";
import { getLang, t } from "@/lib/i18n";
import { bySex, isNight, loadPack, packText, petDisplayName, PET_TRICK_EVENT, rememberPet, tapSound, useChatPets, usePetsAvailable, usePetsHidden, warmPurr, type PetAct, type PetPack, type PoseName } from "@/lib/pets";
import { readCache } from "@/lib/session-cache";
import PetSprite from "./PetSprite";

/**
 * Питомцы участников в переписке: гуляют по пузырям, спят на них, царапают и
 * закапывают — только анимация поверх ленты, на сами сообщения не влияет.
 *
 * Питомец в чате, куда его позвал хозяин (меню чата → «Позвать питомца»).
 * Кот живёт внутри колонки ленты (feedRef, position: relative) — едет вместе с
 * пузырями при прокрутке. Пузыри — `[id^="msg-"]` с `data-sender-id`, сам
 * пузырь — `.msg-bubble` (картинки и стикеры без пузыря не годятся).
 * Поведение — маленький автомат по настроению с сервера (chat/pets.py mood).
 */

// На экране — не больше стольких: каждый питомец — живая анимация, десяток
// повесит слабый телефон. Лимит группы (Chat.pet_limit) — по умолчанию 3.
const MAX_PETS = 4;
// Кто на каком пузыре: двое на одно сообщение не садятся.
const taken = new Map<string, string>(); // id строки сообщения → id питомца
const DOUBLE_TAP = 320; // мс между тапами — «покормить»
// left/right — где может стоять середина питомца: на ровной части верхнего края, не под соседним сообщением.
type Spot = { msgId: string; own: boolean; left: number; right: number; top: number };
type Act = PetAct;

// Что делает и где: target — на чьих сообщениях (хозяина / чужих).
const BEHAVIOUR: Record<PetMood, Act[]> = {
  happy: [
    { pose: "sleep", min: 14, max: 40, target: "owner", w: 3 }, { pose: "purr", min: 3, max: 6, target: "owner", w: 2 },
    { pose: "belly", min: 6, max: 14, target: "owner", w: 1 }, { pose: "lie", min: 8, max: 20, target: "owner", w: 2 },
    { pose: "walk", min: 2, max: 4, target: "any", w: 2 },
  ],
  content: [
    { pose: "sit", min: 4, max: 9, target: "any", w: 3 }, { pose: "lie", min: 8, max: 18, target: "owner", w: 2 },
    { pose: "walk", min: 2, max: 4, target: "any", w: 3 }, { pose: "sleep", min: 12, max: 30, target: "owner", w: 1 },
    { pose: "purr", min: 3, max: 5, target: "owner", w: 1 },
  ],
  bored: [
    { pose: "walk", min: 2, max: 5, target: "any", w: 4 }, { pose: "sit", min: 4, max: 8, target: "any", w: 2 },
    { pose: "lie", min: 6, max: 14, target: "any", w: 2 }, { pose: "scratch", min: 2, max: 4, target: "other", w: 1 },
  ],
  hungry: [
    { pose: "scratch", min: 3, max: 6, target: "other", w: 4 }, { pose: "walk", min: 2, max: 4, target: "any", w: 2 },
    { pose: "sad", min: 5, max: 9, target: "owner", w: 1 },
  ],
  lonely: [
    { pose: "bury", min: 3, max: 5, target: "other", w: 3 }, { pose: "sulk", min: 5, max: 10, target: "owner", w: 3 },
    { pose: "walk", min: 2, max: 4, target: "any", w: 1 },
  ],
  sad: [{ pose: "sad", min: 8, max: 16, target: "owner", w: 4 }, { pose: "lie", min: 8, max: 16, target: "owner", w: 2 }],
  sick: [{ pose: "sick", min: 20, max: 40, target: "owner", w: 5 }],
  overfed: [{ pose: "belly", min: 8, max: 18, target: "any", w: 5 }, { pose: "sleep", min: 14, max: 30, target: "any", w: 2 }],
};

function pick<T extends { w: number }>(list: T[]): T {
  let r = Math.random() * list.reduce((s, x) => s + x.w, 0);
  for (const x of list) { r -= x.w; if (r <= 0) return x; }
  return list[list.length - 1];
}
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Пузыри, видимые в окне ленты, на которые можно сесть. Пузыри идут почти
 * вплотную, и кот на верхнем крае заслоняет сообщение над ним — будто висит
 * между пузырями. Поэтому садимся только туда, где над пузырём свободно:
 * у входящих и исходящих это часть края, не прикрытая соседом сверху.
 * Если свободного места нет нигде — садимся как придётся.
 */
/**
 * Видимая часть ленты на экране. Шапка «Мяты» и панель ввода лежат поверх
 * ленты, и под них она отводит место отступами прокрутки (--glass-h сверху,
 * --compose-h и клавиатура снизу) — эти отступы и вычитаем.
 */
function visibleBand(scroll: HTMLElement): { top: number; bottom: number } {
  const sb = scroll.getBoundingClientRect();
  const cs = getComputedStyle(scroll);
  return { top: sb.top + (parseFloat(cs.paddingTop) || 0), bottom: sb.bottom - (parseFloat(cs.paddingBottom) || 0) };
}

function visibleSpots(feed: HTMLElement, scroll: HTMLElement, ownerId: string, catH: number, halfW: number): Spot[] {
  const fb = feed.getBoundingClientRect();
  const band = visibleBand(scroll);
  const rows = [...feed.querySelectorAll<HTMLElement>(':scope > [id^="msg-"]')];
  // Всё, что видно в ленте и что кот может заслонить: пузыри, картинки, стикеры.
  const blocks = rows.flatMap((row) => [...row.querySelectorAll<HTMLElement>(".msg-bubble, img, video, canvas")]
    .map((e) => ({ row, r: e.getBoundingClientRect() })).filter((b) => b.r.width > 0 && b.r.height > 0));
  const edge = halfW * 1.1; // лапы — на ровной части края, не на скруглении
  const body = halfW * 0.75; // ширина тела от середины
  const free: Spot[] = [], any: Spot[] = [];
  rows.forEach((row) => {
    const bubble = row.querySelector<HTMLElement>(".msg-bubble");
    if (!bubble) return;
    const r = bubble.getBoundingClientRect();
    if (r.width < 96 || r.top - catH < band.top + 4 || r.top > band.bottom - 16) return;
    const base = { msgId: row.id, own: row.dataset.senderId === ownerId, top: r.top - fb.top };
    const lo = r.left + edge, hi = r.right - edge;
    if (hi < lo) return;
    any.push({ ...base, left: lo - fb.left, right: hi - fb.left });
    // Вычесть из [lo, hi] всё, что над пузырём на высоте кота.
    let gaps: [number, number][] = [[lo, hi]];
    for (const b of blocks) {
      if (b.row === row || b.r.bottom <= r.top - catH || b.r.top >= r.top - 1) continue;
      const cutL = b.r.left - body, cutR = b.r.right + body;
      gaps = gaps.flatMap(([g0, g1]) => (cutR <= g0 || cutL >= g1 ? [[g0, g1]] : [[g0, cutL], [cutR, g1]].filter(([x0, x1]) => x1 >= x0) as [number, number][]));
    }
    const best = gaps.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0];
    if (best) free.push({ ...base, left: best[0] - fb.left, right: best[1] - fb.left });
  });
  return free.length ? free : any;
}

function PetActor({ pet, group, feedRef, scrollRef, paused }: { paused: boolean; pet: PetBrief; group: boolean; feedRef: RefObject<HTMLDivElement>; scrollRef: RefObject<HTMLDivElement> }) {
  const [pack, setPack] = useState<PetPack | null>(null);
  const [pose, setPose] = useState<PoseName>("sit");
  // dur — шаги по пузырю (x), ydur — прыжок на другой пузырь (y); за своим
  // пузырём y следует мгновенно, поэтому движения разведены по двум элементам.
  const [pos, setPos] = useState<{ x: number; y: number; flip: boolean; dur: number; ydur: number; shown: boolean }>({ x: 0, y: 0, flip: false, dur: 0, ydur: 0, shown: false });
  const spot = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const el = useRef<HTMLButtonElement>(null);
  const tapLock = useRef(0);
  const doing = useRef<PoseName>("sit");
  const lastTap = useRef(0);
  const pendingCare = useRef<number | null>(null);
  // Текущее положение — для шагов автомата (таймеры живут дольше одной отрисовки).
  const posRef = useRef(pos);
  posRef.current = pos;

  // Место принадлежит питомцу до ухода из ленты, в том числе при отмене свайпа.
  useEffect(() => () => {
    if (spot.current && taken.get(spot.current) === pet.id) taken.delete(spot.current);
    spot.current = null;
  }, [pet.id]);

  useEffect(() => { void loadPack(pet.species).then(setPack).catch(() => {}); warmPurr(); }, [pet.species]);

  useEffect(() => {
    if (!pack) return;
    let alive = true;
    const k = pack.scale;
    const catH = pack.canvas[1] * k * 0.8;
    const halfW = (pack.canvas[0] * k) / 2;
    const still = reduceMotion();

    let hopUntil = 0;
    const free = (s: Spot) => { const who = taken.get(s.msgId); return !who || who === pet.id; };
    const claim = (msgId: string | null) => {
      if (spot.current && taken.get(spot.current) === pet.id) taken.delete(spot.current);
      spot.current = msgId;
      if (msgId) taken.set(msgId, pet.id);
    };
    const place = (s: Spot, x: number, dur: number, flip: boolean, ydur = 0) => {
      claim(s.msgId);
      if (ydur) hopUntil = performance.now() + ydur * 1000 + 40;
      setPos({ x, y: s.top, flip, dur, ydur, shown: true });
    };
    const clampX = (s: Spot, x: number) => Math.min(s.right, Math.max(s.left, x));

    // Не запускаем прогулки и наблюдатели во время перехода. У уже видимого
    // питомца сохраняем позу, новому выбираем место относительно самой ленты.
    if (paused) {
      const feed = feedRef.current, scroll = scrollRef.current;
      if (feed && scroll && !posRef.current.shown) {
        const first = visibleSpots(feed, scroll, pet.owner_id, catH, halfW).find(free);
        if (first) place(first, (first.left + first.right) / 2, 0, false);
      }
      return;
    }

    const step = () => {
      if (!alive) return;
      const feed = feedRef.current, scroll = scrollRef.current;
      if (!feed || !scroll || document.hidden) { timer.current = window.setTimeout(step, 3000); return; }
      const spots = visibleSpots(feed, scroll, pet.owner_id, catH, halfW).filter(free);
      if (!spots.length) { setPos((p) => ({ ...p, shown: false })); timer.current = window.setTimeout(step, 2500); return; }
      // Общий характер + «приколы» вида из пака (кролик: бинки, столбик…); позы, которых нет в паке, — мимо.
      const acts = [...(BEHAVIOUR[pet.mood] ?? BEHAVIOUR.content), ...(pack.extras?.[pet.mood] ?? [])]
        .filter((a) => a.pose === "walk" || pack.poses[a.pose]);
      const night = isNight() && (pet.mood === "happy" || pet.mood === "content" || pet.mood === "bored");
      let act = night && Math.random() < 0.7 ? { pose: "sleep" as PoseName, min: 20, max: 50, target: "owner" as const, w: 1 } : pick(acts);
      if (still && act.pose === "walk") act = { ...act, pose: "sit" };
      // В группе питомец держится своего хозяина — сразу видно, чей он.
      const aim = group && act.target === "any" && Math.random() < 0.7 ? "owner" : act.target;
      const wanted = spots.filter((s) => aim === "any" || (aim === "owner" ? s.own : !s.own));
      const pool = wanted.length ? wanted : spots;
      const cur = spots.find((s) => s.msgId === spot.current);
      // Чаще остаёмся на том же пузыре — переходим, если там «не то» или пора прогуляться.
      const target = cur && (!wanted.length || wanted.includes(cur)) && Math.random() < 0.55 ? cur : pool[Math.floor(Math.random() * pool.length)];
      const fromX = posRef.current.shown && cur ? posRef.current.x : null;
      let x = rand(target.left, target.right);
      if (act.pose === "walk" && cur === target && fromX !== null) {
        // Прогулка по тому же пузырю — в другой конец свободного места.
        x = fromX < (target.left + target.right) / 2 ? target.right : target.left;
      }
      x = clampX(target, x);
      const speed = pack.poses.walk?.speed ?? 34;
      if (fromX === null || still) {
        place(target, x, 0, false);
        setPose(act.pose === "walk" ? "sit" : act.pose);
      } else if (cur === target) {
        const d = Math.abs(x - fromX);
        const flip = x < fromX;
        setPose(d > 6 ? "walk" : act.pose);
        place(target, x, d / speed, flip);
        // Дошёл — делает задуманное (а если это была прогулка — садится).
        if (d > 6) window.setTimeout(() => { if (alive) setPose(act.pose === "walk" ? "sit" : act.pose); }, (d / speed) * 1000);
      } else {
        // Другой пузырь — прыжок дугой: по горизонтали плавно, по вертикали — через верх.
        const flip = x < fromX;
        setPose("walk");
        place(target, x, 0.55, flip, 0.55);
        el.current?.animate([{ translate: "0 0" }, { translate: "0 -34px" }, { translate: "0 0" }], { duration: 550, easing: "ease-out" });
        window.setTimeout(() => { if (alive) setPose(act.pose === "walk" ? "sit" : act.pose); }, 560);
      }
      doing.current = act.pose === "walk" ? "sit" : act.pose;
      timer.current = window.setTimeout(step, rand(act.min, act.max) * 1000);
    };

    // Пузырь уезжает за край экрана (листают, пришли новые сообщения) — кот не
    // едет с ним под шапку или под панель ввода, а перепрыгивает на ближайшее
    // видимое сообщение: уходит вверх — на то, что ниже, вниз — на то, что выше.
    let lastHop = 0;
    const curBubble = () => {
      const feed = feedRef.current;
      return feed && spot.current ? feed.querySelector<HTMLElement>(`#${CSS.escape(spot.current)} .msg-bubble`) : null;
    };
    const hopAway = (dir: "down" | "up") => {
      const feed = feedRef.current, scroll = scrollRef.current;
      if (!feed || !scroll) return;
      const from = posRef.current;
      const spots = visibleSpots(feed, scroll, pet.owner_id, catH, halfW).filter(free)
        .filter((s) => s.msgId !== spot.current && (dir === "down" ? s.top > from.y : s.top < from.y))
        .sort((a, b) => (dir === "down" ? a.top - b.top : b.top - a.top));
      const target = spots[0];
      if (!target) { claim(null); setPos((p) => ({ ...p, shown: false })); return; }
      const x = clampX(target, from.x);
      const band = visibleBand(scroll);
      if (still || Math.abs(target.top - from.y) > (band.bottom - band.top) * 0.8) {
        // Далеко (пролистали) — не летит через весь экран: исчез и появился.
        claim(target.msgId);
        setPos((p) => ({ ...p, shown: false }));
        window.setTimeout(() => { if (alive && spot.current === target.msgId) setPos({ x, y: target.top, flip: from.flip, dur: 0, ydur: 0, shown: true }); }, 260);
        return;
      }
      setPose("walk");
      place(target, x, 0.55, x < from.x, 0.55);
      el.current?.animate([{ translate: "0 0" }, { translate: "0 -30px" }, { translate: "0 0" }], { duration: 550, easing: "ease-out" });
      window.setTimeout(() => { if (alive) setPose(doing.current); }, 560);
    };
    const checkEdges = () => {
      const scroll = scrollRef.current, row = curBubble();
      if (!alive || !scroll || !row || !posRef.current.shown || Date.now() - lastHop < 650) return;
      const band = visibleBand(scroll);
      const r = row.getBoundingClientRect();
      const dir = r.top - catH * 0.6 < band.top ? "down" : r.top > band.bottom - 10 ? "up" : null;
      if (!dir) return;
      lastHop = Date.now();
      hopAway(dir);
    };
    let raf = 0;
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; checkEdges(); }); };
    const scrollEl = scrollRef.current;
    scrollEl?.addEventListener("scroll", onScroll, { passive: true });

    // Прокрутка двигает кота вместе с лентой сама. А пузыри внутри ленты
    // сдвигает другое: отступ прижатой ленты (pt-[56px] в «Мяте» — компенсируется
    // прокруткой, и кот без этого съезжал на 56 px), догрузка картинок и
    // стикеров выше, подгрузка истории, новый пузырь. Любое изменение ленты
    // будит слежение по кадрам на 0,7 с — кот держится за свой пузырь каждый кадр.
    const syncY = () => {
      const feed = feedRef.current, row = curBubble();
      if (!feed || !spot.current || performance.now() < hopUntil) return;
      if (!row) { setPos((p) => (p.shown ? { ...p, shown: false } : p)); return; }
      const top = row.getBoundingClientRect().top - feed.getBoundingClientRect().top;
      setPos((p) => (Math.abs(p.y - top) > 0.5 || p.ydur ? { ...p, y: top, ydur: 0 } : p));
    };
    let syncRaf = 0;
    const syncOnce = () => {
      syncRaf = 0;
      if (!alive || document.hidden) return;
      syncY();
      checkEdges();
    };
    const wake = () => {
      if (!syncRaf && !document.hidden) syncRaf = requestAnimationFrame(syncOnce);
    };
    const feedEl = feedRef.current;
    const ro = feedEl && typeof ResizeObserver !== "undefined" ? new ResizeObserver(wake) : null;
    const moRows = feedEl ? new MutationObserver(wake) : null;
    const moFeed = feedEl ? new MutationObserver(wake) : null;
    if (feedEl) {
      ro?.observe(feedEl);
      moRows!.observe(feedEl, { childList: true });
      moFeed!.observe(feedEl, { attributes: true, attributeFilter: ["class", "style"] });
    }

    // Запасной ход: раз в 2,5 с сверка с пузырём и краями экрана (только пока вкладка видна).
    const follow = window.setInterval(() => { if (!document.hidden) { syncY(); checkEdges(); } }, 2500);

    timer.current = window.setTimeout(step, 600);
    return () => {
      alive = false; window.clearInterval(follow); if (timer.current) window.clearTimeout(timer.current);
      scrollEl?.removeEventListener("scroll", onScroll); if (raf) cancelAnimationFrame(raf);
      if (syncRaf) cancelAnimationFrame(syncRaf);
      ro?.disconnect(); moRows?.disconnect(); moFeed?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack, pet.mood, pet.owner_id, group, paused]);

  // Фокус (встряска телефона у хозяина, своя или из сокета у собеседника): поза из
  // пака на TRICK_MS, затем — что делал. Повтор того же фокуса за это время не перебивает.
  const trickUntil = useRef(0);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ petId: string; trick: string }>).detail;
      if (!pack || d?.petId !== pet.id || !pack.poses[d.trick] || Date.now() < trickUntil.current) return;
      trickUntil.current = Date.now() + TRICK_MS;
      setPose(d.trick as PoseName);
      window.setTimeout(() => setPose((p) => (p === d.trick ? doing.current : p)), TRICK_MS);
    };
    window.addEventListener(PET_TRICK_EVENT, on);
    return () => window.removeEventListener(PET_TRICK_EVENT, on);
  }, [pack, pet.id]);

  // Уход раз в сутки от человека (chat/pets.py); дальше — только анимация.
  const careOnce = (action: PetAction) => {
    const key = `hyax:pet-cared:${pet.id}`;
    let until = 0;
    try { until = Number(localStorage.getItem(key) || 0); } catch { /* без памяти */ }
    if (Date.now() < until || Date.now() - tapLock.current < 3000) return;
    tapLock.current = Date.now();
    const name = petDisplayName(pet, pack, getLang());
    api.carePet(pet.id, action).then((r) => {
      rememberPet(r.pet);
      try { localStorage.setItem(key, String(Date.now() + 24 * 3600_000)); } catch { /* */ }
      toast.success(action === "feed"
        ? t(bySex(pet.sex, "{name} накормлен — +{n} к вайбу", "{name} накормлена — +{n} к вайбу"), { name, n: r.vibe_gain })
        : t(packText(pack, "tap", getLang(), pet.sex, "{name} мурчит — +1 к вайбу"), { name }));
    }).catch((e: { nextCareAt?: string }) => {
      if (e?.nextCareAt) { try { localStorage.setItem(key, String(new Date(e.nextCareAt).getTime())); } catch { /* */ } }
    });
  };
  // Тап — мурчит (и «погладить»), двойной тап — ест (и «покормить»). Мурчание
  // начинается сразу, а уход «погладить» ждёт DOUBLE_TAP: вдруг это двойной.
  const tap = (e: MouseEvent) => {
    // Время самого касания, а не обработки: телефон мог задуматься между тапами.
    const now = e.timeStamp || performance.now();
    if (now - lastTap.current < DOUBLE_TAP) {
      lastTap.current = 0;
      if (pendingCare.current) { window.clearTimeout(pendingCare.current); pendingCare.current = null; }
      setPose("eat");
      window.setTimeout(() => setPose((p) => (p === "eat" ? doing.current : p)), 3200);
      careOnce("feed");
      return;
    }
    lastTap.current = now;
    tapSound(pack, pet.tap_sound_url);
    setPose("purr");
    window.setTimeout(() => setPose((p) => (p === "purr" ? doing.current : p)), 2600);
    pendingCare.current = window.setTimeout(() => { pendingCare.current = null; careOnce("pet"); }, DOUBLE_TAP);
  };

  if (!pack) return null;
  const k = pack.scale;
  const [ax, ay] = pack.anchor;
  return (
    // Снаружи — высота (за пузырём, плавно только в прыжке), внутри — шаги по пузырю.
    <div className="absolute left-0 top-0 z-[5] pointer-events-none"
      style={{ transform: `translateY(${pos.y - ay * k}px)`, transition: pos.ydur ? `transform ${pos.ydur}s ease-in-out` : undefined }}>
      <button
        ref={el}
        type="button"
        onClick={tap}
        data-spot={spot.current ?? ""}
        aria-label={t("Погладить {name}", { name: petDisplayName(pet, pack, getLang()) })}
        className="block p-0 bg-transparent border-0 outline-none select-none"
        style={{
          transform: `translateX(${pos.x - ax * k}px)`,
          transition: pos.dur ? `transform ${pos.dur}s linear, opacity .3s` : "opacity .3s",
          opacity: pos.shown ? 1 : 0,
          pointerEvents: pos.shown ? "auto" : "none",
          touchAction: "manipulation", // двойной тап — «покормить», а не увеличение страницы
        }}
      >
        <PetSprite species={pet.species} pose={pose} coat={pet.color} sex={pet.sex} acc={pet.accessories} flip={pos.flip} paused={paused || reduceMotion()} />
      </button>
    </div>
  );
}

/** Сколько играет фокус (поза «голова кругом» — 2 с цикл, показываем почти два цикла). */
const TRICK_MS = 3600;
/** Встряска: ускорение (без тяжести) выше SHAKE_G м/с² — SHAKE_HITS раз за SHAKE_WINDOW мс. */
const SHAKE_G = 14;
const SHAKE_HITS = 3;
const SHAKE_WINDOW = 900;

/** Встряхнул телефон в чате, где мой питомец умеет фокус (поза в паке), — он
 *  крутится у меня сразу и у собеседников по событию сервера (pet_trick). */
function useShakeTrick(pet: PetBrief | undefined, trick: string) {
  useEffect(() => {
    if (!pet || typeof window === "undefined" || !("DeviceMotionEvent" in window)) return;
    let hits: number[] = [];
    let last = 0;
    const on = (e: DeviceMotionEvent) => {
      const a = e.acceleration;
      const g = e.accelerationIncludingGravity;
      // Без тяжести, если есть; иначе — отклонение полного ускорения от 9.8.
      const m = a && a.x != null ? Math.hypot(a.x || 0, a.y || 0, a.z || 0)
        : g && g.x != null ? Math.abs(Math.hypot(g.x || 0, g.y || 0, g.z || 0) - 9.81) : 0;
      if (m < SHAKE_G) return;
      const now = Date.now();
      if (hits.length && now - hits[hits.length - 1] < 90) return; // один рывок — одно попадание
      hits = [...hits.filter((t) => now - t < SHAKE_WINDOW), now];
      if (hits.length < SHAKE_HITS || now - last < TRICK_MS) return;
      hits = [];
      last = now;
      window.dispatchEvent(new CustomEvent(PET_TRICK_EVENT, { detail: { petId: pet.id, trick } }));
      void api.petTrick(pet.id, trick);
    };
    const syncMotion = () => {
      window.removeEventListener("devicemotion", on);
      if (!document.hidden) window.addEventListener("devicemotion", on, { passive: true });
    };
    syncMotion();
    document.addEventListener("visibilitychange", syncMotion);
    return () => {
      document.removeEventListener("visibilitychange", syncMotion);
      window.removeEventListener("devicemotion", on);
    };
  }, [pet?.id, trick]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Мой питомец в этом чате, если его вид умеет фокус «голова кругом». */
function ShakeWatcher({ pet }: { pet: PetBrief }) {
  const [able, setAble] = useState(false);
  useEffect(() => { void loadPack(pet.species).then((p) => setAble(!!p.poses.dizzy)).catch(() => {}); }, [pet.species]);
  useShakeTrick(able ? pet : undefined, "dizzy");
  // Метка для запроса разрешения на датчики по касанию (lib/cardMotion).
  return able ? <span data-pet-shake hidden /> : null;
}

export default function ChatPets({ chatId, group = false, feedRef, scrollRef, active, paused = false }: {
  chatId: string | null | undefined;
  group?: boolean;
  feedRef: RefObject<HTMLDivElement>;
  scrollRef: RefObject<HTMLDivElement>;
  active: boolean;
  paused?: boolean;
}) {
  const hidden = usePetsHidden();
  const available = usePetsAvailable();
  const pets = useChatPets(available ? chatId : null).slice(0, MAX_PETS);
  if (hidden || !available || !active || !pets.length) return null;
  const myId = readCache<{ id?: string }>("user")?.id;
  const mine = pets.find((p) => p.owner_id === myId);
  return <>
    {pets.map((p) => <PetActor paused={paused} key={`${p.id}:${p.species}`} pet={p} group={group} feedRef={feedRef} scrollRef={scrollRef} />)}
    {mine && <ShakeWatcher pet={mine} />}
  </>;
}
