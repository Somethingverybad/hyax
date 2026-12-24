import { observeDecoration } from "@/lib/decorationVisibility";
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
    return observeDecoration(el, setVisible);
  }, [ref, enabled]);
  return enabled && visible;
}
