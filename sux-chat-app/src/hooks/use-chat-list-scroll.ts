import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

const GESTURE_SLOP = 6;
const COMMIT_DISTANCE = 24;
const SCROLL_IDLE = 160;
const WHEEL_GAP = 180;
const STORY_SETTLE_MS = 200;
const STORY_EASING = "cubic-bezier(0.2, 0.7, 0.2, 1)";

type SavedScroll = { current: number; storiesCollapsed: boolean };
type Pull = { x: number; y: number; startHeight: number; dragging: boolean; distance: number };

/** Сворачивание идёт нативной прокруткой, включая инерцию после свайпа. */
export function useChatListScroll(
  containerRef: RefObject<HTMLElement>,
  trayRef: RefObject<HTMLElement>,
  contentRef: RefObject<HTMLElement>,
  saved: SavedScroll,
  userId: string,
) {
  const pullAllowed = useRef(true);
  const canPullToRefresh = useCallback(() => pullAllowed.current, []);
  const [storiesCompact, setStoriesCompact] = useState(false);
  const expandFromHeader = useRef<(() => void) | null>(null);
  const expandStories = useCallback(() => expandFromHeader.current?.(), []);

  useLayoutEffect(() => {
    const viewport = containerRef.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]");
    const tray = trayRef.current;
    const content = contentRef.current;
    if (!viewport || !tray || !content) return;

    let height = content.offsetHeight;
    let pull: Pull | null = null;
    let touching = false;
    let scrollTimer = 0;
    let snapTarget: number | null = null;
    let headerReveal = false;
    let compact: boolean | null = null;
    let wheel = { last: -Infinity, claimed: false, committed: false, distance: 0 };
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const showCompact = (next: boolean) => {
      if (compact === next) return;
      compact = next;
      setStoriesCompact(next);
    };
    const setHeight = (value: number, animate: boolean) => {
      tray.style.transition = animate && !reducedMotion.matches ? `height ${STORY_SETTLE_MS}ms ${STORY_EASING}` : "none";
      tray.style.height = `${Math.max(0, Math.min(height, value))}px`;
    };
    const reserveScroll = () => {
      if (height && !saved.storiesCollapsed) {
        // Даже у короткого списка должен быть ход на высоту полоски.
        viewport.style.setProperty("--story-scroll-travel", `${viewport.clientHeight + height}px`);
        viewport.style.overflowAnchor = "none";
      } else {
        viewport.style.removeProperty("--story-scroll-travel");
        viewport.style.removeProperty("overflow-anchor");
      }
    };
    const paintReveal = (progress: number, offset: number, animate: boolean) => {
      const visible = Math.max(0, Math.min(1, progress));
      tray.style.setProperty("--story-gesture-duration", animate && !reducedMotion.matches ? `${STORY_SETTLE_MS}ms` : "0ms");
      tray.style.setProperty("--story-gesture-easing", STORY_EASING);
      tray.style.setProperty("--story-circle-scale", String(reducedMotion.matches ? 1 : 0.28 + visible * 0.72));
      tray.style.setProperty("--story-circle-offset", reducedMotion.matches ? "0px" : `${offset}px`);
      tray.style.setProperty("--story-label-opacity", String(Math.max(0, (visible - 0.35) / 0.65)));
    };
    const paintScroll = (top: number) => {
      if (!height || saved.storiesCollapsed) return;
      const occupied = Math.min(top, height);
      paintReveal(1 - occupied / height, occupied * 0.78, false);
      showCompact(occupied >= height * (compact ? 0.7 : 0.84));
      // При уходе под стеклянную шапку край плавно исчезает.
      tray.style.opacity = String(Math.min(1, (height - occupied) / Math.min(height, 32)));
    };
    const rest = (animate: boolean) => {
      pullAllowed.current = !height || !saved.storiesCollapsed;
      tray.toggleAttribute("inert", saved.storiesCollapsed && height > 0);
      setHeight(saved.storiesCollapsed ? 0 : height, animate);
      reserveScroll();
      showCompact(height > 0 && saved.storiesCollapsed);
      tray.style.opacity = "1";
      if (!saved.storiesCollapsed && height && !animate) {
        paintScroll(Math.max(0, viewport.scrollTop));
      } else {
        paintReveal(saved.storiesCollapsed ? 0 : 1, 0, animate);
      }
    };
    const haptic = () => {
      if (Capacitor.isNativePlatform()) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    };
    const collapse = (top: number) => {
      const remaining = Math.max(0, top - height);
      saved.storiesCollapsed = true;
      snapTarget = null;
      // Полоска уже за краем списка. Убираем её высоту и вычитаем ровно
      // столько же из scrollTop за один кадр, не сдвигая строки чатов.
      rest(false);
      viewport.scrollTop = remaining;
      saved.current = viewport.scrollTop;
      haptic();
    };
    const reveal = () => {
      saved.storiesCollapsed = false;
      rest(true);
      haptic();
    };

    const settle = () => {
      window.clearTimeout(scrollTimer);
      if (touching || !height) return;
      const top = Math.max(0, viewport.scrollTop);
      if (headerReveal) {
        if (top > 1) return;
        headerReveal = false;
        if (saved.storiesCollapsed) reveal();
        else haptic();
        return;
      }
      if (saved.storiesCollapsed) return;
      if (top >= height - 1) {
        collapse(top);
      } else if (top > 0 && snapTarget === null) {
        snapTarget = top >= Math.min(COMMIT_DISTANCE, height / 2) ? height : 0;
        viewport.scrollTo({ top: snapTarget, behavior: reducedMotion.matches ? "instant" : "smooth" });
      }
    };
    const scheduleSettle = () => {
      window.clearTimeout(scrollTimer);
      if (!touching && (!saved.storiesCollapsed || headerReveal)) scrollTimer = window.setTimeout(settle, SCROLL_IDLE);
    };
    const onScroll = () => {
      const top = Math.max(0, viewport.scrollTop);
      saved.current = saved.storiesCollapsed ? top : Math.max(0, top - height);
      if (snapTarget !== null && Math.abs(top - snapTarget) < 1) snapTarget = null;
      paintScroll(top);
      scheduleSettle();
    };
    const atTop = () => viewport.scrollTop <= 1;
    expandFromHeader.current = () => {
      if (!height || headerReveal || !compact) return;
      window.clearTimeout(scrollTimer);
      snapTarget = null;
      if (atTop() && saved.storiesCollapsed) { reveal(); return; }
      headerReveal = true;
      viewport.scrollTo({ top: 0, behavior: reducedMotion.matches ? "instant" : "smooth" });
      scheduleSettle();
    };
    const cancelHeaderReveal = () => {
      if (!headerReveal) return;
      headerReveal = false;
      viewport.scrollTo({ top: viewport.scrollTop, behavior: "instant" });
    };

    const onTouchStart = (event: TouchEvent) => {
      touching = true;
      window.clearTimeout(scrollTimer);
      cancelHeaderReveal();
      if (snapTarget !== null) viewport.scrollTo({ top: viewport.scrollTop, behavior: "instant" });
      snapTarget = null;
      if (pull?.dragging) rest(true);
      pull = null;
      if (!saved.storiesCollapsed && height && viewport.scrollTop >= height) collapse(viewport.scrollTop);
      if (!height || !saved.storiesCollapsed || !atTop() || event.touches.length !== 1) return;
      const { clientX: x, clientY: y } = event.touches[0];
      pull = { x, y, startHeight: tray.getBoundingClientRect().height, dragging: false, distance: 0 };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pull || event.touches.length !== 1) return;
      const point = event.touches[0];
      const dx = point.clientX - pull.x;
      const dy = point.clientY - pull.y;
      if (!pull.dragging) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < GESTURE_SLOP) return;
        if (Math.abs(dx) >= Math.abs(dy) || dy < 0 || !event.cancelable) { pull = null; return; }
        pull.dragging = true;
      }
      if (event.cancelable) event.preventDefault();
      pull.distance = dy;
      const visibleHeight = pull.startHeight + dy;
      setHeight(visibleHeight, false);
      paintReveal(visibleHeight / height, 0, false);
    };
    const onTouchEnd = (event: TouchEvent) => {
      touching = event.touches.length > 0;
      const finished = pull;
      pull = null;
      if (finished?.dragging) {
        if (event.type === "touchend" && finished.distance >= Math.min(COMMIT_DISTANCE, height)) reveal();
        else rest(true);
      }
      scheduleSettle();
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      cancelHeaderReveal();
      const now = performance.now();
      if (now - wheel.last > WHEEL_GAP) {
        wheel = { last: now, claimed: !!height && saved.storiesCollapsed && atTop() && event.deltaY < 0, committed: false, distance: 0 };
      }
      wheel.last = now;
      if (!wheel.claimed || !event.cancelable) return;
      event.preventDefault();
      if (wheel.committed) return;
      wheel.distance += -event.deltaY * (event.deltaMode ? 16 : 1);
      if (wheel.distance < COMMIT_DISTANCE) return;
      wheel.committed = true;
      reveal();
    };

    rest(false);
    viewport.scrollTop = saved.current + (!saved.storiesCollapsed && saved.current > 0 ? height : 0);
    paintScroll(viewport.scrollTop);
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight;
      if (next === height) { reserveScroll(); return; }
      height = next;
      if (!pull?.dragging) rest(false);
    });
    observer.observe(content);
    observer.observe(viewport);
    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("scrollend", settle);
    viewport.addEventListener("touchstart", onTouchStart, { passive: true });
    viewport.addEventListener("touchmove", onTouchMove, { passive: false });
    viewport.addEventListener("touchend", onTouchEnd, { passive: true });
    viewport.addEventListener("touchcancel", onTouchEnd, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      expandFromHeader.current = null;
      window.clearTimeout(scrollTimer);
      observer.disconnect();
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("scrollend", settle);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      viewport.removeEventListener("touchend", onTouchEnd);
      viewport.removeEventListener("touchcancel", onTouchEnd);
      viewport.removeEventListener("wheel", onWheel);
      viewport.style.removeProperty("--story-scroll-travel");
      viewport.style.removeProperty("overflow-anchor");
    };
  }, [containerRef, trayRef, contentRef, saved, userId]);

  return { canPullToRefresh, storiesCompact, expandStories };
}
