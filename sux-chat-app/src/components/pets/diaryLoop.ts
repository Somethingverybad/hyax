import type { AnimationItem } from "lottie-web";

// Only for the small, repeating diary portrait. Copy already rendered frames
// into one bounded sheet. No extra Lottie renders or global cache of outfits.
export function diaryLoop(item: AnimationItem, host: HTMLElement) {
  let sheet: HTMLCanvasElement | undefined;
  let motion: Animation | undefined;
  let context: CanvasRenderingContext2D | null = null;
  let fastFrames = 0;
  let count = 0, cols = 0, rows = 0, loops = 0, last = -1;
  const filled = new Set<number>();
  const duration = item.getDuration(false) * 1000;
  const source = host.querySelector("canvas");
  const stop = () => {
    item.removeEventListener("drawnFrame", capture);
    if (!sheet) return;
    motion?.cancel();
    sheet.remove();
    sheet.width = sheet.height = 0;
    if (source) source.style.visibility = "";
  };
  function capture() {
    if (!source || !item.isLoaded || item.isPaused) return;
    try {
      const progress = item.currentFrame / item.totalFrames;
      if (progress < last) loops++;
      const delta = progress - last;
      last = progress;
      if (loops > 6) return stop();
      const w = source.width, h = source.height;
      if (!sheet) {
        if (!w || !h || !duration || duration > 3000) return stop();
        count = Math.round(duration * 0.06);
        cols = Math.ceil(Math.sqrt(count));
        rows = Math.ceil(count / cols);
        // At most 4 MiB RGBA per portrait, including gutters.
        if (count < 2 || (w + 2) * (h + 2) * rows * cols > 1048576) return stop();
        sheet = document.createElement("canvas");
        sheet.width = cols * (w + 2);
        sheet.height = rows * (h + 2);
        context = sheet.getContext("2d");
      }
      // Keep live interpolation on high-refresh screens and after resizes.
      if (!context || (delta > 0 && delta * duration < 12 && ++fastFrames >= 8) ||
          sheet.width !== cols * (w + 2) || sheet.height !== rows * (h + 2)) return stop();
      const i = Math.round(progress * count) % count;
      if (filled.has(i)) return;
      context.drawImage(source, (i % cols) * (w + 2) + 1, Math.floor(i / cols) * (h + 2) + 1);
      filled.add(i);
      if (filled.size !== count) return;
      const frames = Array.from({ length: count + 1 }, (_, n) => {
        const k = n % count;
        const x = ((k % cols) * (w + 2) + 1) / sheet!.width;
        const y = (Math.floor(k / cols) * (h + 2) + 1) / sheet!.height;
        return { transform: `translate(${-100 * x}%, ${-100 * y}%)`, easing: "steps(1, end)" };
      });
      Object.assign(sheet.style, { position: "absolute", top: "0", left: "0", maxWidth: "none",
        width: sheet.width / w * 100 + "%", height: sheet.height / h * 100 + "%", pointerEvents: "none" });
      host.appendChild(sheet);
      motion = sheet.animate(frames, { duration, iterations: Infinity });
      motion.currentTime = progress * duration;
      source.style.visibility = "hidden";
      item.removeEventListener("drawnFrame", capture);
      item.pause();
    } catch { stop(); }
  }
  item.addEventListener("drawnFrame", capture);
  return {
    pause: () => motion ? motion.pause() : item.pause(),
    play: () => motion ? motion.play() : item.play(),
    destroy: stop,
  };
}
