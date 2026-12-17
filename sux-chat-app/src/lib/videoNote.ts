import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { directMediaUrl } from "@/api/client";
import { applog } from "@/lib/applog";
import {
  getCachedVideoNoteSync,
  noteCacheKey,
  pinVideoNoteUrl,
  warmVideoNote,
} from "@/lib/videoNoteCache";

/**
 * Видео-сообщение («треугольник» / «параллелограмм»), которое сейчас играет:
 * одно на всё приложение, как плеер музыки (lib/player). Один-единственный
 * <video> живёт вне React и переезжает между тремя местами: фигура в ленте
 * (inline), увеличенная на месте (big) и плавающий виджет (float) — когда
 * сообщение уехало за край ленты или из чата вышли.
 */
export interface NoteInfo {
  /** id сообщения или поста. */
  id: string;
  /** Чат, где лежит сообщение: плашка управления (VideoNoteBar) показывается в нём. */
  chatId?: string;
  sender?: { id: string; username: string; avatar_url?: string | null } | null;
  /** Когда отправлено — подпись в плашке. */
  at?: string;
  /** Готовая ссылка для воспроизведения (предпочтительно локальный blob: из кэша). */
  src: string;
  /** Стабильный ключ сообщения (s3://... или /media/...), чтобы подтянуть полный Blob из кэша. */
  cacheKey?: string;
  /** Исходная сетевая подписанная ссылка (на случай докачки или переподключения). */
  remoteSrc?: string;
  poster?: string | null;
  /** Съёмка фронтальной камерой — отражаем, как в ленте. */
  mirror?: boolean;
  /** Треугольник вершиной вниз. */
  flip?: boolean;
  /** Premium: параллелограмм вместо любого из треугольников. */
  parallelogram?: boolean;
  seconds: number;
}

export type NoteMode = "inline" | "big" | "float";

interface State {
  note: NoteInfo | null;
  mode: NoteMode;
  playing: boolean;
  time: number;
  duration: number;
  /** Скорость 0.5…2, общая для всех видео-сообщений. */
  rate: number;
}

let state: State = { note: null, mode: "inline", playing: false, time: 0, duration: 0, rate: 1 };
let video: HTMLVideoElement | null = null;
let parking: HTMLDivElement | null = null;
let inlineAvailable = false;
let wantPlaying = false;
let playSession = 0;
let watchdogTimer = 0;

const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  emit();
};

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const useVideoNote = () => useSyncExternalStore(subscribe, () => state, () => state);
export const useVideoNoteSlice = <T extends string | number | boolean | null>(pick: (s: State) => T) =>
  useSyncExternalStore(subscribe, () => pick(state), () => pick(state));
export const videoNoteState = () => state;

const ensureParking = () => {
  if (parking) return parking;
  parking = document.createElement("div");
  parking.setAttribute("aria-hidden", "true");
  parking.style.cssText =
    "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.001;overflow:hidden;pointer-events:none;";
  document.body.appendChild(parking);
  return parking;
};

/**
 * Горячая подмена источника <video> с сохранением текущей секунды и скорости.
 * Используется, когда посреди потокового S3-воспроизведения соединение зависло
 * или фоном докачался полный локальный Blob.
 */
function hotSwapVideoSource(nextSrc: string, reason: string) {
  const v = video;
  if (!v || !state.note || !nextSrc) return;
  const prevSrc = v.currentSrc || v.src || "";
  if (prevSrc === nextSrc) return;

  const at = Math.max(0, v.currentTime || state.time || 0);
  const rate = state.rate || 1;
  const session = playSession;
  applog.warn(`note: переключение источника (${reason}) на ${at.toFixed(2)} с`);

  pinVideoNoteUrl(prevSrc, false);
  pinVideoNoteUrl(nextSrc, true);
  set({ note: { ...state.note, src: nextSrc } });

  v.src = nextSrc;
  v.defaultPlaybackRate = rate;
  v.playbackRate = rate;
  const resume = () => {
    if (playSession !== session) return;
    try {
      if (at > 0.05 && (!Number.isFinite(v.duration) || at < v.duration - 0.15)) {
        v.currentTime = at;
      }
    } catch {
      /* */
    }
    v.playbackRate = state.rate || 1;
    if (wantPlaying) void v.play().catch(() => {});
  };
  v.addEventListener("loadedmetadata", resume, { once: true });
  v.load();
}

const STUCK_MS = 2300;
const MAX_RELOAD_RETRIES = 2;

const diag = (() => {
  let startedAt = 0;
  let waitAt = 0;
  let waits = 0;
  let waited = 0;
  let first = true;
  let switchedDirect = false;
  let reloadRetries = 0;
  let timer = 0;
  let src = "";

  const host = (u: string) => {
    try {
      return new URL(u).host;
    } catch {
      return u.slice(0, 20);
    }
  };

  const recoverFromStall = () => {
    const v = video;
    const note = state.note;
    if (!v || !note || !wantPlaying || v.ended) return;
    const cur = v.currentSrc || v.src || src;
    if (cur.startsWith("blob:")) {
      // Локальный Blob не зависит от сети — просто подталкиваем декодер, если WebKit замер.
      if (v.paused) void v.play().catch(() => {});
      return;
    }

    // 1. Если полный файл уже успел докачаться в кэш — мгновенно переходим на локальный blob:!
    const cachedBlob = getCachedVideoNoteSync(note.cacheKey || note.remoteSrc || cur);
    if (cachedBlob && cachedBlob !== cur) {
      waitAt = 0;
      hotSwapVideoSource(cachedBlob, "полный кэш готов");
      return;
    }

    // 2. Если шли через CDN — пробуем сервер напрямую.
    const direct = !switchedDirect ? directMediaUrl(cur) : null;
    if (direct && direct !== cur) {
      switchedDirect = true;
      waitAt = 0;
      hotSwapVideoSource(direct, `обход CDN ${host(cur)}`);
      return;
    }

    // 3. Для S3 (storage.yandexcloud.net) или прямого сервера: переоткрываем Range-соединение с той же секунды.
    if (reloadRetries < MAX_RELOAD_RETRIES) {
      reloadRetries += 1;
      const at = Math.max(0, v.currentTime || state.time || 0);
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : note.seconds || 0;
      // Если зависли в самом хвосте (например, видеодорожка чуть короче аудиодорожки или последние 0.35 с) — завершаем чисто.
      if (dur > 0 && at >= dur - 0.35) {
        applog.info(`note: завис у самого конца (${at.toFixed(2)}/${dur.toFixed(2)} с) — завершаем`);
        diag.end("доиграл");
        stopNote();
        return;
      }
      const session = playSession;
      applog.warn(
        `note: завис поток ${host(cur)} на ${at.toFixed(1)} с — переподключение #${reloadRetries}`,
      );
      waitAt = performance.now();
      const base = note.remoteSrc || cur;
      v.src = base;
      const resume = () => {
        if (playSession !== session) return;
        try {
          if (at > 0.05) v.currentTime = at;
        } catch {
          /* */
        }
        v.playbackRate = state.rate || 1;
        if (wantPlaying) void v.play().catch(() => {});
      };
      v.addEventListener("loadedmetadata", resume, { once: true });
      v.load();
    }
  };

  return {
    start(url: string) {
      startedAt = performance.now();
      waitAt = 0;
      waits = 0;
      waited = 0;
      first = true;
      switchedDirect = false;
      reloadRetries = 0;
      src = url;
      window.clearTimeout(timer);
      applog.info(`note: старт, ${url.startsWith("blob:") ? "локальный кэш (blob)" : host(url)}`);
    },
    isWaiting() {
      return waitAt > 0;
    },
    wait() {
      if (!startedAt || waitAt) return;
      waitAt = performance.now();
      waits++;
      window.clearTimeout(timer);
      timer = window.setTimeout(recoverFromStall, STUCK_MS);
    },
    recoverNow() {
      recoverFromStall();
    },
    play() {
      window.clearTimeout(timer);
      const now = performance.now();
      if (waitAt) {
        waited += now - waitAt;
        waitAt = 0;
      }
      if (first && startedAt) {
        first = false;
        applog.info(`note: пошёл через ${Math.round(now - startedAt)} мс`);
      }
    },
    note(what: string) {
      if (startedAt) applog.info(`note: ${what} на ${video?.currentTime.toFixed(1) ?? "?"} с`);
    },
    end(why: string) {
      window.clearTimeout(timer);
      if (!startedAt) return;
      if (waits || why !== "доиграл") {
        applog.info(
          `note: ${why}; ждал данных ${waits} раз, всего ${Math.round(waited)} мс${
            switchedDirect ? ", переходил на сервер напрямую" : ""
          }${reloadRetries ? `, переподключений: ${reloadRetries}` : ""}`,
        );
      }
      waitAt = 0;
      startedAt = 0;
    },
  };
})();

function stopWatchdog() {
  if (watchdogTimer) {
    window.clearInterval(watchdogTimer);
    watchdogTimer = 0;
  }
}

/**
 * Сторож прогресса: на iOS WebKit при подвисании S3 Range-потока или при
 * несовпадении длины видео- и аудиодорожки событие `waiting` иногда НЕ приходит,
 * а `currentTime` просто перестаёт расти при `wantPlaying === true`.
 */
function startWatchdog(session: number) {
  stopWatchdog();
  let lastMediaTime = -1;
  let lastAdvanceAt = performance.now();

  watchdogTimer = window.setInterval(() => {
    if (playSession !== session || !wantPlaying || !state.note || !video) {
      stopWatchdog();
      return;
    }
    if (document.visibilityState !== "visible") {
      lastAdvanceAt = performance.now();
      return;
    }
    const v = video;
    if (v.ended) return;

    const cur = v.currentTime || 0;
    if (Math.abs(cur - lastMediaTime) > 0.02) {
      lastMediaTime = cur;
      lastAdvanceAt = performance.now();
      return;
    }

    // Если WebKit самопроизвольно поставил элемент на паузу при переезде DOM — будим.
    if (v.paused && wantPlaying) {
      void v.play().catch(() => {});
    }

    const frozenMs = performance.now() - lastAdvanceAt;
    if (frozenMs >= STUCK_MS) {
      lastAdvanceAt = performance.now();
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : state.note.seconds || 0;
      if (dur > 0 && cur >= dur - 0.3) {
        diag.end("доиграл");
        stopNote();
        return;
      }
      diag.recoverNow();
    }
  }, 350);
}

const ensureVideo = () => {
  if (video) return video;
  const v = document.createElement("video");
  v.playsInline = true;
  v.setAttribute("playsinline", "");
  v.setAttribute("webkit-playsinline", "");
  v.preload = "auto";
  v.className = "absolute inset-0 w-full h-full";
  v.ontimeupdate = () => set({ time: v.currentTime });
  v.onloadedmetadata = () =>
    set({
      duration:
        Number.isFinite(v.duration) && v.duration > 0 ? v.duration : state.note?.seconds || 0,
    });
  v.ondurationchange = () => {
    if (Number.isFinite(v.duration) && v.duration > 0) set({ duration: v.duration });
  };
  v.onplay = () => set({ playing: true });
  v.onpause = () => {
    // Если пользователь НЕ ставил на паузу, а WebKit приостановил <video> при
    // переключении inline <-> float, возвращаем воспроизведение в следующем микротаске.
    if (wantPlaying && state.note && !v.ended && document.visibilityState === "visible") {
      const s = playSession;
      queueMicrotask(() => {
        if (playSession === s && wantPlaying && video && video.paused && !video.ended) {
          void video.play().catch(() => set({ playing: false }));
        }
      });
      return;
    }
    set({ playing: false });
  };
  v.onended = () => {
    diag.end("доиграл");
    stopNote();
  };
  v.onerror = () => {
    const note = state.note;
    const cur = v.currentSrc || v.src || "";
    const cached = note ? getCachedVideoNoteSync(note.cacheKey || note.remoteSrc || cur) : null;
    if (cached && cached !== cur && wantPlaying) {
      hotSwapVideoSource(cached, `восстановление после ошибки ${v.error?.code ?? "?"}`);
      return;
    }
    diag.end(`ошибка ${v.error?.code ?? "?"} ${v.error?.message || ""}`.trim());
    stopNote();
  };
  v.onwaiting = () => diag.wait();
  v.onstalled = () => {
    diag.note("stalled");
    diag.wait();
  };
  v.onplaying = () => diag.play();
  ensureParking().appendChild(v);
  video = v;
  return v;
};

export interface HostStyle {
  fit: "cover" | "contain";
  clip?: string;
}

export function applyNoteStyle(style: HostStyle) {
  const v = ensureVideo();
  v.style.objectFit = style.fit;
  v.style.clipPath = style.clip || "";
  v.style.transform = state.note?.mirror ? "scaleX(-1)" : "";
}

/** Переставить видео в коробку host и одеть под неё. */
export function placeNote(host: HTMLElement, style: HostStyle) {
  const v = ensureVideo();
  if (v.parentElement !== host) host.appendChild(v);
  applyNoteStyle(style);
  if (wantPlaying && v.paused && state.note) void v.play().catch(() => {});
}

/** Коробка потеряла видео (уходит из DOM) — в парковку, пока не заберут. */
export function parkNote(host: HTMLElement) {
  if (video && video.parentElement === host) ensureParking().appendChild(video);
}

/** Тап по видео-сообщению в ленте: играть с начала, со звуком, сразу увеличенным. */
export function startNote(info: NoteInfo) {
  const v = ensureVideo();
  const session = ++playSession;
  wantPlaying = true;
  inlineAvailable = true;

  // Если ролик уже есть в кэше Blob — берём локальный blob:-URL сразу!
  const key = noteCacheKey(info.cacheKey || info.remoteSrc || info.src);
  const cachedBlob = getCachedVideoNoteSync(key || info.src);
  const initialSrc = cachedBlob || info.src;
  const remoteSrc = info.remoteSrc || (!info.src.startsWith("blob:") ? info.src : undefined);

  pinVideoNoteUrl(state.note?.src, false);
  pinVideoNoteUrl(initialSrc, true);

  const nextInfo: NoteInfo = {
    ...info,
    src: initialSrc,
    cacheKey: key || info.cacheKey,
    remoteSrc,
  };

  set({ note: nextInfo, mode: "big", playing: false, time: 0, duration: info.seconds });
  if (v.src !== initialSrc) v.src = initialSrc;
  diag.start(initialSrc);
  if (info.poster) v.poster = info.poster;
  else v.removeAttribute("poster");
  v.muted = false;
  v.defaultPlaybackRate = state.rate;
  v.playbackRate = state.rate;
  try {
    v.currentTime = 0;
  } catch {
    /* ещё не открыт */
  }
  void v.play().catch(() => {});
  startWatchdog(session);

  // Если стартовали по сети — параллельно докачиваем полный файл в кэш.
  // Если поток в этот момент подвиснет — сразу переключимся на локальный Blob!
  if (!initialSrc.startsWith("blob:") && remoteSrc) {
    void warmVideoNote(key || remoteSrc, remoteSrc).then((blobUrl) => {
      if (!blobUrl || playSession !== session || !wantPlaying || !video) return;
      if (diag.isWaiting() || video.readyState < 3) {
        hotSwapVideoSource(blobUrl, "подхват скачанного кэша");
      }
    });
  }
}

export function setNoteRate(rate: number) {
  set({ rate });
  if (video) {
    video.defaultPlaybackRate = rate;
    video.playbackRate = rate;
  }
}

export function stopNote() {
  playSession += 1;
  stopWatchdog();
  diag.end("остановлен");
  wantPlaying = false;
  pinVideoNoteUrl(state.note?.src, false);
  if (video) {
    video.pause();
    video.removeAttribute("src");
    try {
      video.load();
    } catch {
      /* не страшно */
    }
    ensureParking().appendChild(video);
  }
  set({ note: null, mode: "inline", playing: false, time: 0, duration: 0 });
}

export function toggleNote() {
  const v = video;
  if (!v || !state.note) return;
  if (v.paused) {
    wantPlaying = true;
    void v.play().catch(() => {});
    startWatchdog(playSession);
  } else {
    wantPlaying = false;
    stopWatchdog();
    v.pause();
    set({ playing: false });
  }
}

export function seekNote(sec: number) {
  const v = video;
  if (!v || !state.note) return;
  const d = state.duration || v.duration || 0;
  const t = Math.max(0, Math.min(sec, d > 0 ? d - 0.05 : sec));
  try {
    v.currentTime = t;
  } catch {
    /* нет метаданных */
  }
  set({ time: t });
}

export const nudgeNote = (delta: number) => seekNote((video?.currentTime || 0) + delta);

export function inlineNote(id: string, visible: boolean) {
  if (state.note?.id !== id) return;
  inlineAvailable = visible;
  if (visible && state.mode === "float") set({ mode: "inline" });
  else if (!visible && state.mode !== "float") set({ mode: "float" });
}

export function openNoteBig() {
  if (state.note && inlineAvailable) set({ mode: "big" });
}
export function closeNoteBig() {
  if (state.note && state.mode === "big") set({ mode: "inline" });
}

export const noteCurrentTime = () => video?.currentTime ?? 0;

export const fmtNoteTime = (sec: number) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Коробка для видео: переносим <video> между DOM-узлами ТОЛЬКО при смене `hold`,
 * а смену `clip-path` и `object-fit` (при анимации увеличения / ресайзе) применяем
 * на месте без парковки элемента — иначе iOS WebKit иногда ставил декодер на паузу.
 */
export function useNoteHost(hold: boolean, style: HostStyle) {
  const ref = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef(style);
  styleRef.current = style;

  useLayoutEffect(() => {
    const host = ref.current;
    if (!hold || !host) return;
    placeNote(host, styleRef.current);
    return () => parkNote(host);
  }, [hold]);

  useLayoutEffect(() => {
    if (!hold || !ref.current) return;
    if (video && video.parentElement === ref.current) {
      applyNoteStyle(style);
    }
  }, [hold, style.fit, style.clip]);

  return ref;
}
