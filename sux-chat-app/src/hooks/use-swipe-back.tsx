import { useEffect, useRef } from "react";

// Жест засчитывается только от самого края экрана — иначе срабатывал бы на
// любом горизонтальном движении и мешал прокрутке лент и каруселям.
export const EDGE_PX = 28;
// Сколько нужно протащить, чтобы это считалось намерением, а не дрожанием.
const MIN_DISTANCE = 70;
// Горизонталь должна заметно преобладать над вертикалью, иначе это скролл.
const HORIZONTAL_RATIO = 1.8;

// Стек активных обработчиков (LIFO): если поверх чата открыта модалка
// профиля, свайп от левого края закрывает только верхний экран.
type SwipeEntry = { callback: { current: () => void }; scope?: React.RefObject<HTMLElement | null> };
const stack: SwipeEntry[] = [];
let startX = 0;
let startY = 0;
let tracking: SwipeEntry | undefined;

const onStart = (e: TouchEvent) => {
  const t = e.touches[0];
  if (!t || t.clientX > EDGE_PX) {
    tracking = undefined;
    return;
  }
  startX = t.clientX;
  startY = t.clientY;
  // Жест в портале над чатом не должен уводить саму переписку.
  const top = stack[stack.length - 1];
  tracking = top?.scope && !top.scope.current?.contains(e.target as Node) ? undefined : top;
};

const onEnd = (e: TouchEvent) => {
  const entry = tracking;
  tracking = undefined;
  if (!entry || entry !== stack[stack.length - 1]) return;
  const t = e.changedTouches[0];
  if (!t) return;
  const dx = t.clientX - startX;
  const dy = Math.abs(t.clientY - startY);
  if (dx > MIN_DISTANCE && dx > dy * HORIZONTAL_RATIO) {
    entry.callback.current();
  }
};

/**
 * Свайп от левого края — «назад», как в нативных приложениях iOS.
 *
 * Здесь возврат не по истории браузера: список чатов и переписка живут на
 * одном роуте и переключаются состоянием, поэтому жест вызывает переданный
 * колбэк, а не navigate(-1).
 *
 * Слушатели пассивные — прокрутку не тормозим, жест только распознаём.
 */
export function useSwipeBack(onBack?: () => void, enabled = true, scope?: React.RefObject<HTMLElement | null>) {
  const cbRef = useRef<() => void>(() => {});
  cbRef.current = onBack ?? (() => {});

  useEffect(() => {
    if (!enabled || !onBack) return undefined;

    const entry = { callback: cbRef, scope };
    stack.push(entry);
    if (stack.length === 1) {
      document.addEventListener("touchstart", onStart, { passive: true });
      document.addEventListener("touchend", onEnd, { passive: true });
    }
    return () => {
      const idx = stack.lastIndexOf(entry);
      if (idx >= 0) stack.splice(idx, 1);
      if (stack.length === 0) {
        tracking = undefined;
        document.removeEventListener("touchstart", onStart);
        document.removeEventListener("touchend", onEnd);
      }
    };
  }, [Boolean(onBack), enabled, scope]);
}
