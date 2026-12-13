import { useSyncExternalStore } from "react";
import { api, getFreshAccessToken, type RoomMessageInfo, type RoomState, WS_URLS } from "@/api/client";
import { t as tr } from "@/lib/i18n";
import { applog } from "@/lib/applog";
import { WebSocketService } from "@/services/websocket";
import { createSubtitleBlobUrl } from "@/lib/subtitles";
import {
  currentTrack,
  livePause,
  livePlay,
  liveSeek,
  playerState,
  playLive,
  setLiveHooks,
  stop as stopPlayer,
  type Track,
} from "@/lib/player";

/**
 * Синхронизация комнаты («Музыка» / «Видео») через WebSocket (/ws/room/<id>/)
 * + резервный heartbeat раз в 15 с и min-RTT калибровка часов.
 *
 * Локальный видеофайл и субтитры хранятся в этом же модуле (через ObjectURL),
 * чтобы при уходе с экрана комнаты видео продолжало синхронно играть в
 * плавающем PiP-окошке (RoomVideoPiP) до явного «Выйти из комнаты».
 */

export interface RoomReactionItem {
  id: string;
  emoji: string;
  sender: { id: string; username: string };
  created_at: number;
}

export interface LocalVideoInfo {
  url: string;
  file: File;
  name: string;
  size: number;
  duration: number;
  mismatch: boolean;
}

export interface LocalSubtitleInfo {
  url: string;
  name: string;
}

export interface RoomSyncStore {
  roomId: string | null;
  viewOpenRoomId: string | null;
  data: RoomState | null;
  joining: boolean;
  banned: boolean;
  error: string | null;
  videoFile: LocalVideoInfo | null;
  subtitle: LocalSubtitleInfo | null;
  videoVolume: number;
  videoMuted: boolean;
  reactions: RoomReactionItem[];
  kickedBanner: { banned: boolean } | null;
}

const VIDEO_VOL_KEY = "hyax:roomVideoVolume";
const VIDEO_MUTE_KEY = "hyax:roomVideoMuted";

const readVideoVol = () => {
  try {
    const raw = localStorage.getItem(VIDEO_VOL_KEY);
    if (raw === null) return 1;
    const v = Number(raw);
    return isFinite(v) && v >= 0 && v <= 1 ? v : 1;
  } catch {
    return 1;
  }
};

const readVideoMuted = () => {
  try {
    return localStorage.getItem(VIDEO_MUTE_KEY) === "1";
  } catch {
    return false;
  }
};

let state: RoomSyncStore = {
  roomId: null,
  viewOpenRoomId: null,
  data: null,
  joining: false,
  banned: false,
  error: null,
  videoFile: null,
  subtitle: null,
  videoVolume: readVideoVol(),
  videoMuted: readVideoMuted(),
  reactions: [],
  kickedBanner: null,
};

export function setRoomViewOpen(id: string | null) {
  if (state.viewOpenRoomId === id) return;
  state = { ...state, viewOpenRoomId: id };
  emit();
}

const subs = new Set<() => void>();
const emit = () => subs.forEach((fn) => fn());

export function useRoomSync(): RoomSyncStore {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => state,
  );
}

export function getRoomSync(): RoomSyncStore {
  return state;
}

// ---- Часы сервера (min-RTT) ----
let samples: { offset: number; rtt: number }[] = [];
let offsetMs = 0;

function recordClock(serverNow: number, t0: number, t1: number) {
  const rtt = Math.max(0, t1 - t0);
  const offset = serverNow - (t0 + rtt / 2);
  samples.push({ offset, rtt });
  if (samples.length > 8) samples.shift();
  const best = samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
  offsetMs = best.offset;
}

export const serverNow = () => Date.now() + offsetMs;

// ---- Сокет и таймеры ----
let ws: WebSocketService | null = null;
let heartbeatTimer: number | null = null;
let pingTimer: number | null = null;
let musicTrackEndTimer: number | null = null;
let pendingPingSentAt: number | null = null;

const HEARTBEAT_MS = 15000;
const PING_MS = 12000;
const MUSIC_DRIFT_SEC = 1.8;

const clearTimers = () => {
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (pingTimer !== null) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (musicTrackEndTimer !== null) {
    clearTimeout(musicTrackEndTimer);
    musicTrackEndTimer = null;
  }
};

const closeSocket = () => {
  if (ws) {
    ws.disconnect();
    ws = null;
  }
};

const clearLocalMedia = () => {
  if (state.videoFile?.url) {
    try { URL.revokeObjectURL(state.videoFile.url); } catch { /* ignore */ }
  }
  if (state.subtitle?.url) {
    try { URL.revokeObjectURL(state.subtitle.url); } catch { /* ignore */ }
  }
};

function computeVideoMismatch(file: { name: string; size: number }, data: RoomState | null): boolean {
  const v = data?.video;
  if (!v || !v.name) return false;
  if (v.size > 0 && file.size > 0 && Math.abs(v.size - file.size) > 0) return true;
  if (v.name && file.name && v.name !== file.name && v.size === 0) return true;
  return false;
}

function asPlayerTrack(t: NonNullable<RoomState["music"]>["now"] extends infer N ? N extends { track: infer T } ? T : never : never): Track {
  return {
    id: t.id,
    raw: t.file_url,
    title: t.title,
    artist: t.artist || undefined,
    source: t.file_url.startsWith("s3://") ? "track" : undefined,
    duration: t.duration || undefined,
  };
}

function scheduleNextMusicAdvance(d: RoomState) {
  if (musicTrackEndTimer !== null) {
    clearTimeout(musicTrackEndTimer);
    musicTrackEndTimer = null;
  }
  if (d.room.mode !== "music" || d.room.paused || !d.music?.now?.track?.duration) return;
  const remainingMs = d.music.now.started_at + d.music.now.track.duration * 1000 - serverNow();
  musicTrackEndTimer = window.setTimeout(() => {
    if (state.roomId === d.room.id) void refreshRoom();
  }, Math.max(400, remainingMs + 250));
}

function bindLiveHooks() {
  setLiveHooks({
    ended: () => {
      if (state.roomId) void refreshRoom();
    },
    resumed: () => {
      if (state.roomId) void refreshRoom();
    },
    left: () => {
      if (state.roomId && state.data?.room.mode === "music") {
        leaveRoom(false);
      }
    },
  });
}

function applyMusicState(d: RoomState) {
  bindLiveHooks();
  const curPlayer = playerState();
  if (d.room.mode !== "music" || !d.music?.now) {
    if (curPlayer.live?.stationId === d.room.id) {
      stopPlayer();
    }
    return;
  }
  const nowItem = d.music.now;
  const paused = d.room.paused || d.music.paused;
  const expectedAt = () =>
    paused && nowItem.position !== undefined
      ? nowItem.position
      : Math.max(0, (serverNow() - nowItem.started_at) / 1000);
  const live = { stationId: d.room.id, name: d.room.name };
  const playing = currentTrack();

  if (!curPlayer.live || curPlayer.live.stationId !== d.room.id || playing?.id !== nowItem.track.id) {
    applog.info(`roomSync: play music room=${d.room.id} track=${nowItem.track.title}`);
    void playLive(asPlayerTrack(nowItem.track), expectedAt, live).then(() => {
      if (state.roomId === d.room.id && (state.data?.room.paused || state.data?.music?.paused)) {
        livePause();
      }
    });
  } else {
    const need = expectedAt();
    if (Math.abs(curPlayer.time - need) > MUSIC_DRIFT_SEC) {
      liveSeek(need);
    }
    if (paused) {
      if (curPlayer.playing) livePause();
    } else if (!curPlayer.liveMuted && !curPlayer.playing) {
      void livePlay();
    }
  }
  scheduleNextMusicAdvance(d);
}

function applyState(d: RoomState, partial = false) {
  if (state.roomId && d.room.id !== state.roomId && d.room.legacy_station_id !== state.roomId) return;
  const merged: RoomState = partial && state.data
    ? {
        ...state.data,
        ...d,
        messages: d.messages ?? state.data.messages,
        bans: d.bans ?? state.data.bans,
      }
    : d;

  const nextVideoFile = state.videoFile
    ? { ...state.videoFile, mismatch: computeVideoMismatch(state.videoFile, merged) }
    : null;

  state = {
    ...state,
    roomId: merged.room.id,
    data: merged,
    joining: false,
    banned: false,
    error: null,
    videoFile: nextVideoFile,
  };
  emit();

  if (merged.room.unlocked) {
    applyMusicState(merged);
  }
}

function connectSocket(canonicalRoomId: string) {
  closeSocket();
  clearTimers();
  ws = new WebSocketService(WS_URLS.map((u) => `${u}/room/${canonicalRoomId}/`), {
    maxReconnectAttempts: Infinity,
    onOpen: () => {
      pendingPingSentAt = Date.now();
      ws?.send({ type: "room.ping", client_ts: pendingPingSentAt });
    },
    onMessage: (msg: any) => {
      const kind = msg?.type;
      if (kind === "room.pong" && typeof msg.server_now === "number") {
        const t1 = Date.now();
        const t0 = typeof msg.client_ts === "number" ? msg.client_ts : (pendingPingSentAt ?? t1);
        recordClock(msg.server_now, t0, t1);
        pendingPingSentAt = null;
        return;
      }
      if (kind === "room.state" && msg?.room) {
        if (typeof msg.server_now === "number") {
          const nowMs = Date.now();
          recordClock(msg.server_now, nowMs - 40, nowMs);
        }
        applyState(msg as RoomState, true);
        return;
      }
      if (kind === "room.chat" && msg?.message && state.data) {
        const m = msg.message as RoomMessageInfo;
        const exists = state.data.messages.some((x) => x.id === m.id);
        if (!exists) {
          const nextMsgs = [...state.data.messages, m].slice(-100);
          state = { ...state, data: { ...state.data, messages: nextMsgs } };
          emit();
        }
        return;
      }
      if (kind === "room.reaction" && msg?.emoji) {
        const item: RoomReactionItem = {
          id: String(msg.id || `${Date.now()}-${Math.random()}`),
          emoji: String(msg.emoji),
          sender: msg.sender || { id: "", username: "" },
          created_at: Number(msg.created_at || Date.now()),
        };
        state = { ...state, reactions: [...state.reactions.slice(-18), item] };
        emit();
        window.setTimeout(() => {
          state = { ...state, reactions: state.reactions.filter((r) => r.id !== item.id) };
          emit();
        }, 3200);
        return;
      }
      if (kind === "room.relock") {
        closeSocket();
        clearTimers();
        void refreshRoom();
        return;
      }
      if (kind === "room.kicked") {
        const banned = !!msg?.banned;
        leaveRoom(true);
        state = {
          ...state,
          banned,
          error: banned ? tr("Вы заблокированы в этой комнате") : tr("Вас удалили из комнаты"),
          kickedBanner: { banned },
        };
        emit();
        return;
      }
      if (kind === "room.closed") {
        leaveRoom(true);
        state = { ...state, error: tr("Комната закрыта владельцем") };
        emit();
      }
    },
  });
  void ws.connect(getFreshAccessToken);

  pingTimer = window.setInterval(() => {
    if (ws?.isConnected()) {
      pendingPingSentAt = Date.now();
      ws.send({ type: "room.ping", client_ts: pendingPingSentAt });
    }
  }, PING_MS);

  heartbeatTimer = window.setInterval(() => {
    if (!state.roomId || !state.data?.room.unlocked) return;
    void sendHeartbeat();
  }, HEARTBEAT_MS);
}

async function sendHeartbeat() {
  const id = state.roomId;
  if (!id) return;
  const vf = state.videoFile;
  try {
    const t0 = Date.now();
    const d = await api.heartbeatRoomParticipant(id, {
      video_ready: !!vf,
      video_file_name: vf?.name || "",
      video_file_size: vf?.size || 0,
    });
    recordClock(d.server_now, t0, Date.now());
    if (state.roomId === id || state.roomId === d.room.id) {
      applyState(d);
    }
  } catch (e: any) {
    if (e?.gone || e?.banned) {
      leaveRoom(true);
      state = {
        ...state,
        banned: !!e?.banned,
        error: e?.banned ? tr("Вы заблокированы в этой комнате") : tr("Комната не найдена"),
      };
      emit();
    }
  }
}

export async function refreshRoom(): Promise<RoomState | null> {
  const id = state.roomId;
  if (!id) return null;
  try {
    const t0 = Date.now();
    const d = await api.getRoom(id);
    recordClock(d.server_now, t0, Date.now());
    applyState(d);
    return d;
  } catch (e: any) {
    if (e?.banned) {
      leaveRoom(true);
      state = { ...state, banned: true, error: tr("Вы заблокированы в этой комнате") };
      emit();
    } else if (e?.status === 404) {
      leaveRoom(true);
      state = { ...state, error: tr("Комната не найдена") };
      emit();
    }
    return null;
  }
}

export async function joinRoom(id: string, initial?: RoomState): Promise<void> {
  if (state.roomId === id && state.data) {
    void refreshRoom();
    return;
  }
  if (state.roomId && state.roomId !== id) {
    leaveRoom(true);
  }
  samples = [];
  offsetMs = 0;
  state = {
    ...state,
    roomId: id,
    data: initial || null,
    joining: true,
    banned: false,
    error: null,
    kickedBanner: null,
  };
  emit();

  try {
    const t0 = Date.now();
    const d = initial || (await api.getRoom(id));
    recordClock(d.server_now, t0, Date.now());
    if (state.roomId !== id && state.roomId !== d.room.id) return;
    applyState(d);
    if (d.room.unlocked) {
      await sendHeartbeat();
      connectSocket(d.room.id);
    }
  } catch (e: any) {
    state = {
      ...state,
      joining: false,
      banned: !!e?.banned,
      error: e?.message || tr("Не удалось открыть комнату"),
    };
    emit();
  }
}

export async function unlockActiveRoom(password: string): Promise<void> {
  const id = state.roomId;
  if (!id) return;
  const t0 = Date.now();
  const d = await api.unlockRoom(id, password);
  recordClock(d.server_now, t0, Date.now());
  applyState(d);
  await sendHeartbeat();
  connectSocket(d.room.id);
}

export function leaveRoom(stopLiveMusic = true) {
  const id = state.roomId;
  clearTimers();
  closeSocket();
  clearLocalMedia();
  if (stopLiveMusic && id && playerState().live?.stationId === id) {
    stopPlayer();
  }
  state = {
    ...state,
    roomId: null,
    data: null,
    joining: false,
    banned: false,
    error: null,
    videoFile: null,
    subtitle: null,
    reactions: [],
  };
  emit();
  if (id) {
    void api.leaveRoomParticipant(id);
  }
}

export async function selectLocalVideoFile(file: File): Promise<LocalVideoInfo> {
  if (state.videoFile?.url) {
    try { URL.revokeObjectURL(state.videoFile.url); } catch { /* ignore */ }
  }
  const url = URL.createObjectURL(file);
  const duration = await new Promise<number>((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    const done = (d: number) => {
      v.removeAttribute("src");
      resolve(isFinite(d) && d > 0 ? Math.round(d * 100) / 100 : 0);
    };
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(0);
    v.src = url;
  });

  const info: LocalVideoInfo = {
    url,
    file,
    name: file.name,
    size: file.size,
    duration,
    mismatch: computeVideoMismatch({ name: file.name, size: file.size }, state.data),
  };
  state = { ...state, videoFile: info };
  emit();

  const room = state.data?.room;
  if (room?.can_control && room.mode === "video" && (!state.data?.video?.name || !state.data?.video?.playing)) {
    const d = await api.controlRoom(room.id, "video_set", {
      name: file.name,
      size: file.size,
      duration,
    });
    applyState({ ...d, room: { ...d.room } });
  }
  await sendHeartbeat();
  return info;
}

export async function selectLocalSubtitleFile(file: File): Promise<LocalSubtitleInfo> {
  if (state.subtitle?.url) {
    try { URL.revokeObjectURL(state.subtitle.url); } catch { /* ignore */ }
  }
  const url = await createSubtitleBlobUrl(file);
  const info = { url, name: file.name };
  state = { ...state, subtitle: info };
  emit();
  return info;
}

export function clearLocalSubtitle() {
  if (state.subtitle?.url) {
    try { URL.revokeObjectURL(state.subtitle.url); } catch { /* ignore */ }
  }
  state = { ...state, subtitle: null };
  emit();
}

export function setVideoVolume(v: number) {
  const clamped = Math.max(0, Math.min(1, v));
  state = { ...state, videoVolume: clamped, videoMuted: clamped === 0 ? true : state.videoMuted };
  try {
    localStorage.setItem(VIDEO_VOL_KEY, String(clamped));
    if (clamped === 0) localStorage.setItem(VIDEO_MUTE_KEY, "1");
  } catch { /* ignore */ }
  emit();
}

export function setVideoMuted(muted: boolean) {
  state = { ...state, videoMuted: muted };
  try {
    localStorage.setItem(VIDEO_MUTE_KEY, muted ? "1" : "0");
  } catch { /* ignore */ }
  emit();
}

export function getExpectedVideoPosition(): number {
  const v = state.data?.video;
  if (!v) return 0;
  if (!v.playing) return Math.max(0, v.position);
  const elapsed = Math.max(0, (serverNow() - v.updated_at) / 1000);
  const pos = v.position + elapsed;
  return v.duration > 0 ? Math.min(pos, v.duration) : pos;
}

export function applyStateFromControl(d: RoomState) {
  recordClock(d.server_now, Date.now() - 30, Date.now());
  applyState(d);
}
