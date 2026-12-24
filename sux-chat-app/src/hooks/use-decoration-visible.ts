import { useDesktopMotionPaused } from "@/lib/desktopMotion";
import { useEffect, useState, type RefObject } from "react";

// IntersectionObserver sees through visibility:hidden on cached chat layers.
// Watch only the layer classes, never mutations inside the message feed.
export function useDecorationVisible(ref: RefObject<HTMLElement | null>, enabled = true) {
  const visible = useDecorationInView(ref, enabled);
  const idle = useDesktopMotionPaused();
  return visible && !idle;
}

export function useDecorationInView(ref: RefObject<HTMLElement | null>, enabled = true) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const root = document.documentElement;
    const layers: HTMLElement[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.hasAttribute("data-chat-layer")) layers.push(p);
    }
    let inView = typeof IntersectionObserver === "undefined";
    const update = () => setVisible(inView && !document.hidden &&
      !root.hasAttribute("data-wyx-hidden") && !layers.some(p => p.classList.contains("invisible")));
    const io = inView ? null : new IntersectionObserver(entries => {
      const e = entries[entries.length - 1];
      inView = e.isIntersecting && e.intersectionRect.width > 0 && e.intersectionRect.height > 0;
      update();
    }, { threshold: [0, 0.000001, 1] });
    io?.observe(el);
    const observer = new MutationObserver(update);
    for (const p of layers) observer.observe(p, { attributeFilter: ["class"] });
    observer.observe(root, { attributeFilter: ["data-wyx-hidden"] });
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      io?.disconnect();
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [ref, enabled]);
  return enabled && visible;
}
