/**
 * Субтитры поверх чужой страницы: перевод крупно, сказанное мелко под ним.
 * Всё внутри закрытого Shadow DOM — стили Meet и Zoom не ломают наши, наши —
 * их. Окошко можно перетащить мышью; кнопка-«пилюля» включает и выключает.
 */
import type { CaptionLine } from "./shared";

const TTL = 15000;

export interface Overlay {
  setLines(lines: CaptionLine[]): void;
  setStatus(text: string | null): void;
  setPill(label: string | null, on?: boolean): void;
  destroy(): void;
}

const CSS = `
  :host { all: initial; }
  .wrap { position: fixed; left: 50%; bottom: 110px; transform: translateX(-50%); z-index: 2147483647;
    width: min(760px, calc(100vw - 32px)); font: 16px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
    pointer-events: none; }
  .box { pointer-events: auto; cursor: grab; background: rgba(12, 12, 14, .78); color: #fff; border-radius: 12px;
    padding: 10px 14px; box-shadow: 0 6px 24px rgba(0,0,0,.35); backdrop-filter: blur(6px); }
  .box:active { cursor: grabbing; }
  .box[hidden] { display: none; }
  .line + .line { margin-top: 6px; }
  .line.pending { opacity: .55; }
  .who { color: rgba(255,255,255,.7); font-size: 13px; margin-right: 6px; }
  .tr { font-size: 19px; }
  .src { display: block; color: rgba(255,255,255,.62); font-size: 13px; }
  .status { color: #ffb4ab; font-size: 13px; }
  .pill { position: fixed; left: 16px; bottom: 96px; z-index: 2147483647; pointer-events: auto; border: 0;
    border-radius: 999px; padding: 8px 14px; font: 600 13px system-ui, -apple-system, sans-serif; cursor: pointer;
    background: rgba(12, 12, 14, .78); color: #fff; box-shadow: 0 4px 16px rgba(0,0,0,.3); }
  .pill.on { background: #2f6bff; }
  .pill[hidden] { display: none; }
`;

export function createOverlay(onPill?: () => void): Overlay {
  const host = document.createElement("div");
  host.setAttribute("data-wyx-overlay", "");
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>${CSS}</style><button class="pill" hidden></button><div class="wrap"><div class="box" hidden></div></div>`;
  document.documentElement.appendChild(host);
  const pill = root.querySelector<HTMLButtonElement>(".pill")!;
  const wrap = root.querySelector<HTMLDivElement>(".wrap")!;
  const box = root.querySelector<HTMLDivElement>(".box")!;
  pill.addEventListener("click", () => onPill?.());

  // Перетаскивание: сдвиг от исходного места.
  let dx = 0, dy = 0;
  box.addEventListener("pointerdown", (e) => {
    const sx = e.clientX - dx, sy = e.clientY - dy;
    box.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      dx = m.clientX - sx;
      dy = m.clientY - sy;
      wrap.style.transform = `translate(calc(-50% + ${dx}px), ${dy}px)`;
    };
    const up = () => {
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", up);
    };
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", up);
  });

  let lines: CaptionLine[] = [];
  let status: string | null = null;
  const render = () => {
    const now = Date.now();
    const shown = lines.filter((l) => l.pending || now - l.at < TTL).slice(-3);
    box.hidden = !shown.length && !status;
    box.replaceChildren(
      ...shown.map((l) => {
        const row = document.createElement("div");
        row.className = l.pending ? "line pending" : "line";
        if (l.who) {
          const who = document.createElement("span");
          who.className = "who";
          who.textContent = `${l.who}:`;
          row.append(who);
        }
        const main = document.createElement("span");
        main.className = "tr";
        main.textContent = l.pending ? "…" : l.translation || l.text;
        row.append(main);
        if (!l.pending && l.translation) {
          const src = document.createElement("span");
          src.className = "src";
          src.textContent = l.text;
          row.append(src);
        }
        return row;
      }),
      ...(status ? [Object.assign(document.createElement("div"), { className: "status", textContent: status })] : []),
    );
  };
  const timer = window.setInterval(render, 1000);

  return {
    setLines(next) { lines = next; render(); },
    setStatus(text) { status = text; render(); },
    setPill(label, on = false) {
      pill.hidden = !label;
      pill.textContent = label || "";
      pill.classList.toggle("on", on);
    },
    destroy() { window.clearInterval(timer); host.remove(); },
  };
}
