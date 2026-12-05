import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

const GESTURE_SLOP = 6;
const COMMIT_DISTANCE = 24;
const WHEEL_GAP = 180;

type SavedScroll = { current: number; storiesCollapsed: boolean };
type Gesture = {
  x: number;
  y: number;
  startHeight: number;
  opening: boolean;
  dragging: boolean;
  distance: number;
  scrolledChats: boolean;
};

/** Свайп сначала сворачивает истории, затем тем же движением прокручивает чаты. */
export function useChatListScroll(
  containerRef: RefObject<HTMLElement>,
  trayRef: RefObject<HTMLElement>,
  contentRef: RefObject<HTMLElement>,
  saved: SavedScroll,
  userId: string,
) {
  const pullAllowed = useRef(true);
  const canPullToRefresh = useCallback(() => pullAllowed.current, []);

  useLayoutEffect(() => {
    const viewport = containerRef.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]");
    const tray = trayRef.current;
    const content = contentRef.current;
    if (!viewport || !tray || !content) return;

    let height = content.offsetHeight;
    let touch: Gesture | null = null;
    let wheel = { last: -Infinity, opening: false, claimed: false, committed: false, distance: 0 };

    const paint = (value: number, animate: boolean) => {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      tray.style.transition = animate && !reduceMotion ? "height 200ms cubic-bezier(0.2, 0.7, 0.2, 1)" : "none";
      tray.style.height = `${Math.max(0, Math.min(height, value))}px`;
    };

    const rest = (animate: boolean) => {
      pullAllowed.current = !height || !saved.storiesCollapsed;
      tray.toggleAttribute("inert", saved.storiesCollapsed && height > 0);
      paint(saved.storiesCollapsed ? 0 : height, animate);
    };

    const commit = (opening: boolean) => {
      saved.storiesCollapsed = !opening;
      rest(true);
      if (Capacitor.isNativePlatform()) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    };

    const onScroll = () => { saved.current = Math.max(0, viewport.scrollTop); };
    const atTop = () => viewport.scrollTop <= 1;

    const onTouchStart = (event: TouchEvent) => {
      if (touch?.dragging) rest(true);
      touch = null;
      if (!height || !atTop() || event.touches.length !== 1) return;
      const point = event.touches[0];
      touch = {
        x: point.clientX, y: point.clientY, startHeight: tray.getBoundingClientRect().height,
        opening: saved.storiesCollapsed, dragging: false, distance: 0, scrolledChats: false,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!touch || event.touches.length !== 1) return;
      const point = event.touches[0];
      const dx = point.clientX - touch.x;
      const dy = point.clientY - touch.y;
      if (!touch.dragging) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < GESTURE_SLOP) return;
        if (Math.abs(dx) >= Math.abs(dy) || (touch.opening ? dy < 0 : dy > 0) || !event.cancelable) {
          touch = null;
          return;
        }
        touch.dragging = true;
      }
      if (event.cancelable) event.preventDefault();
      touch.distance = touch.opening ? dy : -dy;
      const remainingHeight = touch.startHeight + dy;
      paint(remainingHeight, false);
      if (!touch.opening && (remainingHeight <= 0 || touch.scrolledChats)) {
        // Из движения пальца вычитаем высоту полоски. Чаты продолжают
        // двигаться с той же скоростью, когда полоска полностью свернулась.
        viewport.scrollTop = Math.max(0, -remainingHeight);
        touch.scrolledChats = true;
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      const finished = touch;
      touch = null;
      if (!finished?.dragging) return;
      if (event.type === "touchend" && finished.distance >= Math.min(COMMIT_DISTANCE, height)) {
        commit(finished.opening);
      } else if (finished.scrolledChats && viewport.scrollTop > 0) {
        saved.storiesCollapsed = true;
        rest(false);
      } else {
        rest(true);
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const now = performance.now();
      if (now - wheel.last > WHEEL_GAP) {
        const opening = saved.storiesCollapsed;
        wheel = { last: now, opening, claimed: !!height && atTop() && (opening ? event.deltaY < 0 : event.deltaY > 0), committed: false, distance: 0 };
      }
      wheel.last = now;
      if (!wheel.claimed || !event.cancelable) return;
      if (wheel.committed && !wheel.opening) return;
      event.preventDefault();
      if (wheel.committed) return;
      wheel.distance += (wheel.opening ? -event.deltaY : event.deltaY) * (event.deltaMode ? 16 : 1);
      if (wheel.distance < COMMIT_DISTANCE) return;
      wheel.committed = true;
      if (!wheel.opening && wheel.distance > height) {
        paint(0, false);
        viewport.scrollTop = wheel.distance - height;
      }
      commit(wheel.opening);
    };

    rest(false);
    viewport.scrollTop = saved.current;
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight;
      if (next === height) return;
      height = next;
      if (!touch?.dragging) rest(false);
    });
    observer.observe(content);
    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("touchstart", onTouchStart, { passive: true });
    viewport.addEventListener("touchmove", onTouchMove, { passive: false });
    viewport.addEventListener("touchend", onTouchEnd, { passive: true });
    viewport.addEventListener("touchcancel", onTouchEnd, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      viewport.removeEventListener("touchend", onTouchEnd);
      viewport.removeEventListener("touchcancel", onTouchEnd);
      viewport.removeEventListener("wheel", onWheel);
    };
  }, [containerRef, trayRef, contentRef, saved, userId]);

  return canPullToRefresh;
}
