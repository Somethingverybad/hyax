// Share geometry and layer observers across all visible decorations. Never
// subscribe to subtree mutations (Lottie updates its SVG on every frame).
type Listener = () => void;
type Layer = { observer: MutationObserver; listeners: Set<Listener>; detach?: Listener };
const layers = new Map<Element, Layer>();
const pools = new Map<number, {
  io: IntersectionObserver;
  targets: Map<Element, (entry: IntersectionObserverEntry) => void>;
}>();

function watchLayer(el: Element, notify: Listener) {
  let layer = layers.get(el);
  if (!layer) {
    const listeners = new Set<Listener>();
    const update = () => listeners.forEach(fn => fn());
    const observer = new MutationObserver(update);
    const root = el === document.documentElement;
    observer.observe(el, { attributeFilter: [root ? "data-wyx-hidden" : "class"] });
    if (root) document.addEventListener("visibilitychange", update);
    layer = { observer, listeners };
    layers.set(el, layer);
    // Remove the shared document listener with the last subscriber.
    if (root) layer.detach = () => document.removeEventListener("visibilitychange", update);
  }
  layer.listeners.add(notify);
  return () => {
    layer.listeners.delete(notify);
    if (layer.listeners.size) return;
    layer.observer.disconnect();
    layer.detach?.();
    layers.delete(el);
  };
}

export function observeDecoration(el: Element, set: (visible: boolean) => void, margin = 0) {
  const parents: Element[] = [];
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.hasAttribute("data-chat-layer")) parents.push(p);
  }
  const root = document.documentElement;
  let inView = typeof IntersectionObserver === "undefined";
  let last: boolean | undefined;
  const update = () => {
    const next = inView && !document.hidden && !root.hasAttribute("data-wyx-hidden")
      && !parents.some(p => p.classList.contains("invisible"));
    if (last !== next) { last = next; set(next); }
  };
  const cleanups = [root, ...parents].map(p => watchLayer(p, update));
  if (!inView) {
    let pool = pools.get(margin);
    if (!pool) {
      const targets = new Map<Element, (entry: IntersectionObserverEntry) => void>();
      const io = new IntersectionObserver(entries => {
        for (const e of entries) targets.get(e.target)?.(e);
      }, { rootMargin: margin + "px", threshold: margin ? 0 : [0, 0.000001, 1] });
      pool = { io, targets };
      pools.set(margin, pool);
    }
    pool.targets.set(el, e => {
      inView = e.isIntersecting && (margin > 0 || (e.intersectionRect.width > 0 && e.intersectionRect.height > 0));
      update();
    });
    pool.io.observe(el);
    cleanups.push(() => {
      pool.io.unobserve(el);
      pool.targets.delete(el);
      if (!pool.targets.size) { pool.io.disconnect(); pools.delete(margin); }
    });
  }
  update();
  return () => cleanups.forEach(fn => fn());
}
