import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import ScreenHeader from "@/components/ScreenHeader";
import CollectibleCard from "@/components/CollectibleCard";
import { api, mediaUrl, type CollectibleCardInfo } from "@/api/client";
import { t } from "@/lib/i18n";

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
  const drag = useRef<{ x: number; y: number; moved: boolean; horizontal: boolean | null } | null>(null);
  const swallowClick = useRef(false);
  const timer = useRef(0);

  useEffect(() => {
    api.listCollectibles().then((items) => setCards(items))
      .catch((reason) => setError((reason as Error).message || t("Не удалось загрузить карточки")));
    return () => window.clearTimeout(timer.current);
  }, []);

  const n = cards?.length ?? 0;
  const at = (i: number) => (cards && n ? cards[((i % n) + n) % n] : undefined);
  const active = at(index);

  /** Докрутить на dir шагов (по кругу) и встать на новую карточку. */
  const spin = (dir: number) => {
    if (!n || spinning) return;
    if (n < 2 || dir === 0) { settle(); return; }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setIndex((i) => i + dir); setTurn(0); return; }
    setSpinning(true);
    setTurn(-dir * STEP);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      // Без анимации: колесо возвращается в ноль, а в центр встаёт та же карточка.
      setSpinning(false);
      setIndex((i) => i + dir);
      setTurn(0);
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
    drag.current = { x: e.clientX, y: e.clientY, moved: false, horizontal: null };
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
    setTurn(Math.max(-STEP * 1.2, Math.min(STEP * 1.2, (dx / SWIPE_PX) * STEP)));
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    swallowClick.current = true; // это был свайп, а не тап — карточку не переворачиваем
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 56) spin(dx < 0 ? 1 : -1); else settle();
  };

  const wheel: CSSProperties = {
    transform: `rotate(${turn}deg)`, transformOrigin: ORIGIN,
    transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(.3,.7,.25,1)` : "none",
  };
  const slot = (k: number): CSSProperties => ({ transform: `rotate(${k * STEP}deg)`, transformOrigin: ORIGIN });

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader title={t("Коллекция")} />
      <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 space-y-6">
        {error && <p className="text-small text-destructive">{error}</p>}
        {cards === null && !error && <p className="text-small text-subtle">{t("Загрузка…")}</p>}
        {cards?.length === 0 && <div className="py-16 text-center text-subtle">
          <p className="text-lg font-semibold text-foreground">{t("Коллекция пока пуста")}</p>
          <p className="mt-2 text-small">{t("Полученные от авторов карточки появятся здесь.")}</p>
        </div>}
        {active && <section className="space-y-4">
          <div className="relative mx-auto w-full max-w-[290px] touch-pan-y select-none"
            onDragStart={(e) => e.preventDefault()} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; settle(); }}
            onClickCapture={(e) => { if (swallowClick.current) { swallowClick.current = false; e.stopPropagation(); e.preventDefault(); } }}>
            <div style={wheel}>
              {/* Соседи по ободу: видны по краям, приглушены, не нажимаются. */}
              {n > 1 && [-2, -1, 1, 2].map((k) => {
                const card = at(index + k);
                return card && <div key={`n${k}`} aria-hidden className="absolute inset-x-0 top-0 pointer-events-none" style={slot(k)}>
                  <div style={{ opacity: Math.abs(k) === 1 ? 0.5 : 0.25, transform: "scale(.92)" }}><CollectibleCard card={card} /></div>
                </div>;
              })}
              <div className="relative" style={slot(0)}><CollectibleCard card={active} /></div>
            </div>
          </div>
          <div className="max-w-[360px] mx-auto text-center">
            <h2 className="text-lg font-semibold">{active.series.title}</h2>
            <p className="text-small text-subtle">{t("Автор")}: @{active.series.creator || "—"} · №{active.serial}/{active.series.edition_size}</p>
            {active.series.description && <p className="mt-3 text-small whitespace-pre-wrap">{active.series.description}</p>}
            {n > 1 && <p className="mt-2 text-caption text-subtle">{t("Листайте влево и вправо")} · {((index % n) + n) % n + 1} / {n}</p>}
            <button type="button" className="mt-4 text-small text-primary font-medium"
              onClick={() => window.dispatchEvent(new CustomEvent("hyax:collectible-gift-preview", { detail: active }))}>
              {t("Посмотреть получение")}
            </button>
          </div>
        </section>}
        {!!cards?.length && <section className="max-w-[520px] mx-auto">
          <h3 className="mb-3 text-small font-semibold">{t("Моя коллекция")} · {cards.length}</h3>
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
