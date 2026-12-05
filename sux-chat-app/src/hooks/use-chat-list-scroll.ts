import { useLayoutEffect, type RefObject } from "react";

const SETTLE_MS = 140;
const SNAP_DISTANCE = 18;

/**
 * У списка две верхние позиции: 0 раскрывает истории, высота полоски
 * показывает первый чат. Полоска всё время остаётся в потоке списка.
 */
export function useChatListScroll(
  containerRef: RefObject<HTMLElement>,
  trayRef: RefObject<HTMLElement>,
  savedScroll: { current: number },
) {
  useLayoutEffect(() => {
    const viewport = containerRef.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]");
    const tray = trayRef.current;
    if (!viewport || !tray) return;

    let height = 0;
    let expanded = false;
    let touching = false;
    let timer = 0;
    let snapTarget: number | null = null;

    const reserveTravel = () => {
      viewport.style.setProperty("--story-scroll-travel", height ? `${viewport.clientHeight + height}px` : "0px");
      if (height) viewport.style.setProperty("overflow-anchor", "none");
      else viewport.style.removeProperty("overflow-anchor");
    };
    const paint = (top: number) => {
      // Под прозрачной шапкой «Мяты» уже свёрнутые кружки не просвечивают.
      const opacity = height ? Math.max(0, Math.min(1, (height - top) / Math.min(height, 36))) : 1;
      tray.style.opacity = String(opacity);
    };
    const stopTimer = () => window.clearTimeout(timer);
    const settle = () => {
      const top = Math.max(0, viewport.scrollTop);
      if (!height || touching || snapTarget !== null || top === 0 || top >= height) return;
      const threshold = Math.min(SNAP_DISTANCE, height / 2);
      const target = expanded
        ? (top >= threshold ? height : 0)
        : (top <= height - threshold ? 0 : height);
      snapTarget = target;
      viewport.scrollTo({ top: target, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    };
    const schedule = () => {
      stopTimer();
      if (!touching) timer = window.setTimeout(settle, SETTLE_MS);
    };
    const onScroll = () => {
      const top = Math.max(0, viewport.scrollTop);
      if (top <= 1) expanded = true;
      else if (top >= height - 1) expanded = false;
      if (snapTarget !== null && Math.abs(top - snapTarget) <= 1) snapTarget = null;
      savedScroll.current = Math.max(0, top - height);
      paint(top);
      schedule();
    };
    const onTouchStart = () => {
      touching = true;
      snapTarget = null;
      stopTimer();
    };
    const onTouchEnd = () => {
      touching = false;
      schedule();
    };
    const onWheel = () => { snapTarget = null; };
    const onResize = () => {
      const next = tray.offsetHeight;
      if (next === height) {
        reserveTravel();
        return;
      }
      const top = Math.max(0, viewport.scrollTop);
      const offset = Math.max(0, top - height);
      const fraction = height ? Math.min(1, top / height) : 1;
      height = next;
      snapTarget = null;
      reserveTravel();
      viewport.scrollTop = offset + Math.round(fraction * height);
      paint(viewport.scrollTop);
    };

    height = tray.offsetHeight;
    reserveTravel();
    viewport.scrollTop = savedScroll.current + height;
    paint(viewport.scrollTop);
    const observer = new ResizeObserver(onResize);
    observer.observe(tray);
    observer.observe(viewport);
    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("touchstart", onTouchStart, { passive: true });
    viewport.addEventListener("touchend", onTouchEnd, { passive: true });
    viewport.addEventListener("touchcancel", onTouchEnd, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: true });

    return () => {
      stopTimer();
      observer.disconnect();
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchend", onTouchEnd);
      viewport.removeEventListener("touchcancel", onTouchEnd);
      viewport.removeEventListener("wheel", onWheel);
      viewport.style.removeProperty("--story-scroll-travel");
      viewport.style.removeProperty("overflow-anchor");
    };
  }, [containerRef, trayRef, savedScroll]);
}
