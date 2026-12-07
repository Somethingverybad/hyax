import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { useParams } from "react-router-dom";
import ScreenHeader from "@/components/ScreenHeader";
import CollectibleCard, { cardSerialLabel } from "@/components/CollectibleCard";
import { api, mediaUrl, type CollectibleCardInfo } from "@/api/client";
import { t } from "@/lib/i18n";
import { readCache } from "@/lib/session-cache";

function tickHaptic() {
  try {
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/haptics").then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light })).catch(() => {});
    } else if ("vibrate" in navigator) {
      navigator.vibrate(10);
    }
  } catch { /* не поддерживается */ }
}

/** Колесо: карточки стоят по ободу, ось далеко под экраном. Шаг — угол между
 *  соседями; ORIGIN — где ось, в высотах карточки от её верха. */
const STEP = 18;
const ORIGIN = "50% 230%";
const SPIN_MS = 440;
/** Сколько пикселей свайпа — один шаг колеса. */
const SWIPE_PX = 260;

export default function ProfileCollectibles() {
  const [cards, setCards] = useState<CollectibleCardInfo[] | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  // Поворот колеса сверх текущей карточки (градусы): тянет палец или докручивает анимация.
  const [turn, setTurn] = useState(0);
  const [spinning, setSpinning] = useState(false);
  // Сколько соседей рисовать с каждой стороны: 1 — 3 карточки в DOM без лагов при свайпе.
  const [reach, setReach] = useState(1);
  const drag = useRef<{ x: number; y: number; moved: boolean; horizontal: boolean | null; detented: boolean } | null>(null);
  const moveRaf = useRef(0);
  const nextTurn = useRef(0);
  const swallowClick = useRef(false);
  const timer = useRef(0);

  // /profile/cards/<id> — чужая коллекция из профиля: только смотреть.
  const { profileId } = useParams<{ profileId?: string }>();
  const meId = readCache<{ id?: string }>("user")?.id;
  const foreign = !!profileId && profileId !== meId;
  const [ownerName, setOwnerName] = useState("");

  useEffect(() => {
    (foreign ? api.listCollectiblesOf(profileId!).then((r) => { setOwnerName(r.owner?.username || ""); return r.cards; }) : api.listCollectibles())
      .then((items) => setCards(items))
      .catch((reason) => setError((reason as Error).message || t("Не удалось загрузить карточки")));
    return () => { window.clearTimeout(timer.current); cancelAnimationFrame(moveRaf.current); };
  }, []);

  const n = cards?.length ?? 0;
  const at = (i: number) => (cards && n ? cards[((i % n) + n) % n] : undefined);
  const active = at(index);

  /** Докрутить на dir шагов (по кругу) и встать на новую карточку. */
  const spin = (dir: number) => {
    if (!n || spinning) return;
    if (n < 2 || dir === 0) { settle(); return; }
    tickHaptic();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setIndex((i) => i + dir); setTurn(0); return; }
    setReach(Math.max(1, Math.min(2, Math.abs(dir))));
    setSpinning(true);
    setTurn(-dir * STEP);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      // Без анимации: колесо возвращается в ноль, а в центр встаёт та же карточка —
      // вид каждой карточки зависит только от её угла (look), поэтому шва не видно.
      setSpinning(false);
      setIndex((i) => i + dir);
      setTurn(0);
      setReach(1);
    }, SPIN_MS);
  };
  /** Не дотянули — колесо возвращается на место. */
  const settle = () => {
    setSpinning(true);
    setTurn(0);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSpinning(false), SPIN_MS);
  };

  const onDown = (e: ReactPointerEvent) => {
    if (n < 2 || spinning) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false, horizontal: null, detented: false };
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    // Сначала понять направление: вертикальный жест — прокрутка страницы, колесо не трогаем.
    if (d.horizontal === null && Math.abs(dx) + Math.abs(dy) > 8) d.horizontal = Math.abs(dx) > Math.abs(dy);
    if (!d.horizontal) return;
    d.moved = true;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (!d.detented && Math.abs(dx) > 56) {
      d.detented = true;
      tickHaptic();
    }
    nextTurn.current = Math.max(-STEP * 1.2, Math.min(STEP * 1.2, (dx / SWIPE_PX) * STEP));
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
    if (moveRaf.current) { cancelAnimationFrame(moveRaf.current); moveRaf.current = 0; }
    if (!d?.moved) return;
    swallowClick.current = true; // это был свайп, а не тап — карточку не переворачиваем
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 56) spin(dx < 0 ? 1 : -1); else settle();
  };

  // В покое у родителей карточки никаких трансформаций: iOS Safari при них
  // «сплющивал» 3D-наклон от гироскопа и не перерисовывал голографию.
  const still = turn === 0 && !spinning;
  const wheel: CSSProperties = {
    transform: still ? undefined : `rotate(${turn}deg)`, transformOrigin: ORIGIN,
    transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(.3,.7,.25,1)` : "none",
    willChange: still ? undefined : "transform",
  };
  const ease = `${SPIN_MS}ms cubic-bezier(.3,.7,.25,1)`;
  /** Вид карточки — только от её угла до центра (e, градусы с учётом поворота
   *  колеса): у центра выбранная крупная и яркая «выплывает» вперёд, уходя от
   *  центра — уменьшается, тускнеет, уходит назад и чуть разъезжается в сторону.
   *  Раньше соседка доезжала до центра тусклой и уменьшенной и в конце рывком
   *  становилась обычной. */
  const look = (k: number) => {
    const e = k * STEP + turn;
    const d = Math.min(2, Math.abs(e) / STEP);
    const near = Math.min(1, d);
    const spread = Math.sign(e) * near * 7; // соседи расходятся от выбранной
    if (k === 0 && still) return { slot: { position: "relative", zIndex: 10 } as CSSProperties, face: {} as CSSProperties };
    return {
      slot: { transform: `rotate(${k * STEP + spread}deg)`, transformOrigin: ORIGIN, zIndex: 10 - Math.round(d * 3),
              transition: spinning ? `transform ${ease}` : "none" } as CSSProperties,
      face: { transform: `scale(${1 - 0.12 * near - 0.04 * Math.max(0, d - 1)})`, opacity: d <= 1 ? 1 - 0.5 * d : Math.max(0.15, 0.5 - 0.35 * (d - 1)),
              transition: spinning ? `transform ${ease}, opacity ${ease}` : "none", transformOrigin: "50% 60%" } as CSSProperties,
    };
  };

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader title={foreign && ownerName ? t("Коллекция @{name}", { name: ownerName }) : t("Коллекция")} />
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-6">
        {error && <p className="text-small text-destructive">{error}</p>}
        {cards === null && !error && <p className="text-small text-subtle">{t("Загрузка…")}</p>}
        {cards?.length === 0 && <div className="py-16 text-center text-subtle">
          <p className="text-lg font-semibold text-foreground">{t("Коллекция пока пуста")}</p>
          {!foreign && <p className="mt-2 text-small">{t("Полученные от авторов карточки появятся здесь.")}</p>}
        </div>}
        {active && <section className="space-y-4 overflow-x-clip">
          <div className="relative mx-auto w-full max-w-[290px] touch-pan-y select-none"
            onDragStart={(e) => e.preventDefault()} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; settle(); }}
            onClickCapture={(e) => { if (swallowClick.current) { swallowClick.current = false; e.stopPropagation(); e.preventDefault(); } }}>
            <div style={wheel}>
              {/* Соседи по ободу: видны по краям, приглушены, не нажимаются. */}
              {n > 1 && Array.from({ length: reach * 2 }, (_, i) => (i < reach ? i - reach : i - reach + 1)).map((k) => {
                const card = at(index + k);
                const v = look(k);
                return card && <div key={`n${k}`} aria-hidden className="absolute inset-x-0 top-0 pointer-events-none" style={v.slot}>
                  <div style={v.face}><CollectibleCard card={card} passive /></div>
                </div>;
              })}
              <div className="relative cc-wheel-pop" style={look(0).slot}><div style={look(0).face}><CollectibleCard card={active} /></div></div>
            </div>
          </div>
          {/* Высота блока не зависит от карточки: название в одну строку, описание —
              ровно две строки места. Иначе сетка миниатюр ниже прыгала при листании. */}
          <div className="max-w-[360px] mx-auto text-center">
            <h2 className="text-lg font-semibold truncate">{active.series.title}</h2>
            <p className="text-small text-subtle truncate">{active.series.creator ? `${t("Автор")}: @${active.series.creator}` : "WYX"} · {cardSerialLabel(active)}</p>
            <p className="mt-3 text-small leading-5 h-10 line-clamp-2">{active.series.description || "\u00a0"}</p>
            <p className="mt-2 text-caption text-subtle h-4">{n > 1 ? `${t("Листайте влево и вправо")} · ${((index % n) + n) % n + 1} / ${n}` : "\u00a0"}</p>
            {/* Чужая коллекция — только смотреть: окна получения нет. Место держим, чтобы сетка не прыгала. */}
            {foreign ? <div className="mt-4 h-5" /> : <button type="button" className="mt-4 text-small text-primary font-medium"
              onClick={() => window.dispatchEvent(new CustomEvent("hyax:collectible-gift-preview", { detail: active }))}>
              {t("Посмотреть получение")}
            </button>}
          </div>
        </section>}
        {!!cards?.length && <section className="max-w-[520px] mx-auto">
          <h3 className="mb-3 text-small font-semibold">{foreign ? t("Карточки") : t("Моя коллекция")} · {cards.length}</h3>
          <div className="grid grid-cols-3 gap-3">
            {cards.map((card, i) => {
              const cur = ((index % n) + n) % n;
              return <button key={card.id} type="button"
                onClick={() => {
                  // Колесо крутится в ближнюю сторону: на сколько карточек — столько и шагов.
                  let dir = i - cur;
                  if (Math.abs(dir) > n / 2) dir -= Math.sign(dir) * n;
                  spin(dir);
                }} aria-label={`${card.series.title}, №${card.serial}`}
                className={`overflow-hidden rounded-lg border text-left ${cur === i ? "border-primary" : "border-border"}`}>
                <img src={mediaUrl(card.series.artwork_url)} alt="" className="w-full aspect-[5/7] object-cover" />
                <span className="block truncate px-2 py-1.5 text-caption font-medium">{card.series.title}</span>
              </button>;
            })}
          </div>
        </section>}
      </div>
    </div>
  );
}
