import { useSyncExternalStore } from "react";
import { api, getFreshAccessToken, isUploadCancelled, mediaUrl, type RoomMessageInfo, type RoomState, WS_URLS } from "@/api/client";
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
 * Серверное видео (S3 /media) и субтитры хранятся в этом же модуле,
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
  videoUploadProgress: number | null;
  videoUploadError: string | null;
  resolvedVideoUrl: string | null;
  resolvedVideoMarker: string | null;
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
  videoUploadProgress: null,
  videoUploadError: null,
  resolvedVideoUrl: null,
  resolvedVideoMarker: null,
  reactions: [],
  kickedBanner: null,
};

let videoUploadAbort: AbortController | null = null;
let signingMarker: string | null = null;

export function getActiveVideoSrc(s: RoomSyncStore = state): string | null {
  const v = s.data?.video;
  if (s.videoFile && (!v?.url || (!s.videoFile.mismatch && v?.name === s.videoFile.name))) {
    return s.videoFile.url;
  }
  if (v?.signed_url) return v.signed_url;
  if (v?.url) {
    if (v.url.startsWith("s3://")) {
      return s.resolvedVideoMarker === v.url ? s.resolvedVideoUrl : null;
    }
    return mediaUrl(v.url);
  }
  return null;
}

export async function refreshRoomVideoUrl(): Promise<string | null> {
  const marker = state.data?.video?.url;
  if (!marker || !marker.startsWith("s3://")) return null;
  if (signingMarker === marker) return state.resolvedVideoUrl;
  signingMarker = marker;
  try {
    const signed = await api.signMedia(marker);
    if (state.data?.video?.url === marker) {
      state = { ...state, resolvedVideoUrl: signed, resolvedVideoMarker: marker };
      emit();
    }
    return signed;
  } catch {
    return null;
  } finally {
    if (signingMarker === marker) signingMarker = null;
  }
}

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
      if (state.roomId && state.data?.room.mode === "music" && state.viewOpenRoomId !== state.roomId) {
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
    void playLive(asPlayerTrack(nowItem.track), expectedAt, live, { paused });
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
        video_queue: d.video_queue ?? state.data.video_queue,
        torrent_jobs: d.torrent_jobs ?? state.data.torrent_jobs,
        memes: d.memes !== undefined ? d.memes : state.data.memes,
        suggestions: d.suggestions ?? state.data.suggestions,
        members: d.members ?? state.data.members,
      }
    : d;

  const prevActiveSrc = getActiveVideoSrc(state);
  const prevUrl = state.data?.video?.url || "";
  const nextUrl = merged.video?.url || "";
  let nextVideoFile = state.videoFile;
  if (nextVideoFile) {
    const mismatch = computeVideoMismatch(nextVideoFile, merged);
    if (nextUrl && prevUrl !== nextUrl && mismatch) {
      try { URL.revokeObjectURL(nextVideoFile.url); } catch { /* ignore */ }
      nextVideoFile = null;
    } else {
      nextVideoFile = { ...nextVideoFile, mismatch };
    }
  }

  const nextResolvedUrl = nextUrl && prevUrl === nextUrl ? state.resolvedVideoUrl : null;
  const nextResolvedMarker = nextUrl && prevUrl === nextUrl ? state.resolvedVideoMarker : null;

  state = {
    ...state,
    roomId: merged.room.id,
    data: merged,
    joining: false,
    banned: false,
    error: null,
    videoFile: nextVideoFile,
    resolvedVideoUrl: nextResolvedUrl,
    resolvedVideoMarker: nextResolvedMarker,
  };
  emit();

  if (nextUrl && nextUrl.startsWith("s3://") && !merged.video?.signed_url && state.resolvedVideoMarker !== nextUrl) {
    void refreshRoomVideoUrl();
  }

  const nextActiveSrc = getActiveVideoSrc(state);
  if (merged.room.mode === "video" && !prevActiveSrc && nextActiveSrc && merged.room.unlocked) {
    void sendHeartbeat();
  }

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
        state = { ...state, error: msg.session ? tr("Сеанс завершён") : tr("Комната закрыта владельцем") };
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
  const activeSrc = getActiveVideoSrc(state);
  const v = state.data?.video;
  try {
    const t0 = Date.now();
    const d = await api.heartbeatRoomParticipant(id, {
      video_ready: !!activeSrc,
      video_file_name: state.videoFile?.name || v?.name || "",
      video_file_size: state.videoFile?.size || v?.size || 0,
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
  videoUploadAbort?.abort();
  videoUploadAbort = null;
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
    videoUploadProgress: null,
    videoUploadError: null,
    resolvedVideoUrl: null,
    resolvedVideoMarker: null,
    reactions: [],
  };
  emit();
  if (id) {
    void api.leaveRoomParticipant(id);
  }
}

function probeLocalVideo(file: File): Promise<{ url: string; duration: number }> {
  const url = URL.createObjectURL(file);
  return new Promise<{ url: string; duration: number }>((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    const done = (d: number) => {
      v.removeAttribute("src");
      resolve({ url, duration: isFinite(d) && d > 0 ? Math.round(d * 100) / 100 : 0 });
    };
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(0);
    v.src = url;
  });
}

export function cancelRoomVideoUpload() {
  videoUploadAbort?.abort();
  videoUploadAbort = null;
  state = { ...state, videoUploadProgress: null, videoUploadError: null };
  emit();
}

export async function uploadRoomVideo(file: File): Promise<void> {
  const room = state.data?.room;
  if (!room?.id || !room.can_control) return;
  const targetRoomId = room.id;

  videoUploadAbort?.abort();
  const ac = new AbortController();
  videoUploadAbort = ac;

  state = { ...state, videoUploadProgress: 0, videoUploadError: null };
  emit();

  const { url: localUrl, duration } = await probeLocalVideo(file);
  const compress = /\.(mov|mkv|avi)$/i.test(file.name) ? "video" : undefined;

  try {
    const up = await api.uploadFile(
      file,
      compress,
      (pct) => {
        if (videoUploadAbort === ac) {
          state = { ...state, videoUploadProgress: pct };
          emit();
        }
      },
      false,
      ac.signal,
    );

    if (ac.signal.aborted || state.roomId !== targetRoomId) {
      try { URL.revokeObjectURL(localUrl); } catch { /* ignore */ }
      return;
    }

    const outName = up.file_name || file.name;
    const outSize = up.file_size || file.size;
    const d = await api.controlRoom(targetRoomId, "video_set", {
      url: up.file_url,
      name: outName,
      size: outSize,
      duration,
    });

    const keepLocal = !compress && outSize === file.size;
    if (state.videoFile?.url) {
      try { URL.revokeObjectURL(state.videoFile.url); } catch { /* ignore */ }
    }
    let nextVideoFile: LocalVideoInfo | null = null;
    if (keepLocal) {
      nextVideoFile = {
        url: localUrl,
        file,
        name: outName,
        size: outSize,
        duration,
        mismatch: false,
      };
    } else {
      try { URL.revokeObjectURL(localUrl); } catch { /* ignore */ }
    }

    state = { ...state, videoFile: nextVideoFile, videoUploadProgress: null, videoUploadError: null };
    if (videoUploadAbort === ac) videoUploadAbort = null;
    applyState(d);
    await sendHeartbeat();
  } catch (e: any) {
    try { URL.revokeObjectURL(localUrl); } catch { /* ignore */ }
    if (videoUploadAbort === ac) videoUploadAbort = null;
    if (isUploadCancelled(e)) {
      state = { ...state, videoUploadProgress: null, videoUploadError: null };
      emit();
      return;
    }
    const msg = e?.message || tr("Не удалось загрузить видео");
    state = { ...state, videoUploadProgress: null, videoUploadError: msg };
    emit();
    throw e;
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

export function computeCurrentMemeIndex(memes: RoomState["memes"]): number {
  if (!memes || !memes.items.length) return 0;
  const count = memes.items.length;
  const base = ((memes.index % count) + count) % count;
  if (!memes.playing || !memes.updated_at) return base;
  const iv = Math.max(2, memes.interval || 8);
  const elapsedSec = Math.max(0, (serverNow() - memes.updated_at) / 1000);
  const steps = Math.floor(elapsedSec / iv);
  return (base + steps) % count;
}
