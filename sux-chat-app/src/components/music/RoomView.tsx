import { confirmDialog } from "@/lib/confirm";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Captions,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock,
  Download,
  Film,
  FolderOpen,
  Heart,
  Images,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Maximize2,
  MessageSquare,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Send,
  Settings,
  Share2,
  Shield,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  UserX,
  Users,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api, mediaUrl, type Playlist, type RoomInfo, type RoomMode, type RoomRole, type RoomState, type RoomTorrentInspectResult } from "@/api/client";
import Identicon from "@/components/Identicon";
import ShareToChat from "@/components/ShareToChat";
import RoomSettingsModal from "@/components/music/RoomSettingsModal";
import { useCachedImage } from "@/lib/imageCache";
import { t as tr, tn } from "@/lib/i18n";
import { fmtTime, setVolume, toggle as toggleAudioPlayer, usePlayer } from "@/lib/player";
import {
  applyStateFromControl,
  cancelRoomVideoUpload,
  clearLocalSubtitle,
  computeCurrentMemeIndex,
  getActiveVideoSrc,
  getExpectedVideoPosition,
  joinRoom,
  leaveRoom,
  refreshRoomVideoUrl,
  selectLocalSubtitleFile,
  selectLocalVideoFile,
  setRoomViewOpen,
  setVideoMuted,
  setVideoVolume,
  unlockActiveRoom,
  uploadRoomVideo,
  useRoomSync,
} from "@/lib/roomSync";
import { readCache } from "@/lib/session-cache";
import { roomLink, shareRoomLink } from "@/lib/share";
import { useKeyboardHeight } from "@/lib/useKeyboardHeight";
import { cn } from "@/lib/utils";

const QUICK_REACTIONS = ["🔥", "😂", "❤️", "👏", "😮", "🎵"];

const fmtSize = (bytes: number) => {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} МБ`;
};

interface Props {
  roomId: string;
  initialRoom?: RoomInfo;
  playlists: Playlist[];
  onBack: () => void;
  onListChanged: () => void;
}

const RoomView = ({ roomId, initialRoom, playlists, onBack, onListChanged }: Props) => {
  const roomSync = useRoomSync();
  const player = usePlayer();
  const [passwordInput, setPasswordInput] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [playlistPickOpen, setPlaylistPickOpen] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [chatText, setChatText] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [taken, setTaken] = useState<Set<string>>(new Set());
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDurationLocal, setVideoDurationLocal] = useState(0);
  const [subVisible, setSubVisible] = useState(true);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [videoRetried, setVideoRetried] = useState(false);
  const [contentBusy, setContentBusy] = useState(false);
  const [torrentOpen, setTorrentOpen] = useState(false);
  const [torrentFile, setTorrentFile] = useState<File | null>(null);
  const [torrentInspect, setTorrentInspect] = useState<RoomTorrentInspectResult | null>(null);
  const [torrentFileIndex, setTorrentFileIndex] = useState<number | null>(null);
  const [torrentMagnet, setTorrentMagnet] = useState("");
  const [torrentUrl, setTorrentUrl] = useState("");
  const [torrentModeTab, setTorrentModeTab] = useState<"torrent" | "url">("torrent");
  const [torrentTitle, setTorrentTitle] = useState("");
  const [torrentPlayNow, setTorrentPlayNow] = useState(false);
  const [torrentBusy, setTorrentBusy] = useState(false);
  const [, setMemeTick] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoContainerRef = useRef<HTMLDivElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const subInputRef = useRef<HTMLInputElement | null>(null);
  const memeInputRef = useRef<HTMLInputElement | null>(null);
  const trackAddInputRef = useRef<HTMLInputElement | null>(null);
  const videoQueueInputRef = useRef<HTMLInputElement | null>(null);
  const torrentInputRef = useRef<HTMLInputElement | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const roomChatCardRef = useRef<HTMLDivElement | null>(null);
  const kb = useKeyboardHeight();

  const meId = readCache<{ id?: string }>("user")?.id;
  const activeState = roomSync.data && (roomSync.data.room.id === roomId || roomSync.data.room.legacy_station_id === roomId)
    ? roomSync.data
    : null;
  const rm = activeState?.room || initialRoom;
  const canonicalId = rm?.id || roomId;
  const activeVideoSrc = getActiveVideoSrc(roomSync);
  const vStateSub = activeState?.video;
  const activeSubUrl =
    roomSync.subtitle?.url ||
    vStateSub?.signed_subtitle_url ||
    (vStateSub?.subtitle_url && !vStateSub.subtitle_url.startsWith("s3://") ? mediaUrl(vStateSub.subtitle_url) : null);
  const activeSubLabel = roomSync.subtitle?.name || tr("Субтитры");

  useEffect(() => {
    setAutoplayBlocked(false);
    setVideoRetried(false);
  }, [activeVideoSrc]);

  useEffect(() => {
    void joinRoom(roomId);
  }, [roomId]);

  useEffect(() => {
    setRoomViewOpen(canonicalId);
    return () => setRoomViewOpen(null);
  }, [canonicalId]);

  // Синхронизация элемента <video> с сервером и локальными настройками звука/субтитров
  useEffect(() => {
    const el = videoRef.current;
    const v = activeState?.video;
    if (!el || !v || !activeVideoSrc || rm?.mode !== "video") return;

    el.volume = roomSync.videoVolume;
    el.muted = roomSync.videoMuted;

    const tracks = el.textTracks;
    if (tracks && tracks.length > 0) {
      tracks[0].mode = subVisible && activeSubUrl ? "showing" : "hidden";
    }

    const sync = () => {
      if (!el.duration && el.readyState < 1) return;
      const target = getExpectedVideoPosition();
      const diff = Math.abs(el.currentTime - target);
      if (diff > (v.playing ? 0.45 : 0.25)) {
        try {
          el.currentTime = target;
        } catch {
          /* ignore */
        }
      }
      if (v.playing && el.paused) {
        void el.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
      } else if (!v.playing && !el.paused) {
        el.pause();
        setAutoplayBlocked(false);
      }
      setVideoTime(seekPreview ?? el.currentTime ?? target);
      if (el.duration && isFinite(el.duration)) setVideoDurationLocal(el.duration);
    };

    sync();
    const timer = window.setInterval(sync, 500);
    return () => clearInterval(timer);
  }, [
    activeVideoSrc,
    activeState?.video?.playing,
    activeState?.video?.position,
    activeState?.video?.updated_at,
    rm?.mode,
    roomSync.videoVolume,
    roomSync.videoMuted,
    activeSubUrl,
    subVisible,
  ]);

  const scrollFocusedAboveKeyboard = (smooth = true) => {
    if (kb <= 0) return;
    const sc = bodyScrollRef.current;
    const active = document.activeElement as HTMLElement | null;
    if (!sc || !active || !sc.contains(active)) return;
    const anchor =
      roomChatCardRef.current && roomChatCardRef.current.contains(active)
        ? roomChatCardRef.current
        : active;
    const rect = anchor.getBoundingClientRect();
    const visibleBottom = window.innerHeight - kb - 14;
    if (rect.bottom > visibleBottom) {
      sc.scrollTo({
        top: sc.scrollTop + (rect.bottom - visibleBottom),
        behavior: smooth ? "smooth" : "auto",
      });
    }
  };

  useEffect(() => {
    if (chatListRef.current) {
      chatListRef.current.scrollTop = chatListRef.current.scrollHeight;
    }
    if (kb > 0) {
      requestAnimationFrame(() => scrollFocusedAboveKeyboard(false));
    }
  }, [activeState?.messages?.length, kb]);

  useEffect(() => {
    if (kb <= 0) return;
    const r1 = requestAnimationFrame(() => scrollFocusedAboveKeyboard(true));
    const t2 = window.setTimeout(() => scrollFocusedAboveKeyboard(true), 150);
    return () => {
      cancelAnimationFrame(r1);
      window.clearTimeout(t2);
    };
  }, [kb]);

  useEffect(() => {
    if (rm?.mode !== "memes" || !activeState?.memes?.playing) return;
    const t = window.setInterval(() => setMemeTick((n) => (n + 1) % 10000), 500);
    return () => clearInterval(t);
  }, [rm?.mode, activeState?.memes?.playing]);

  const coverUrl = rm?.cover_url ? mediaUrl(rm.cover_url) : null;
  const coverImg = useCachedImage(coverUrl);

  const handleUnlock = async () => {
    if (!passwordInput.trim() || unlockBusy) return;
    setUnlockBusy(true);
    try {
      await unlockActiveRoom(passwordInput);
      setPasswordInput("");
      onListChanged();
    } catch (e: any) {
      toast.error(e?.message || tr("Неверный пароль"));
    } finally {
      setUnlockBusy(false);
    }
  };

  const switchMode = async (mode: RoomMode, playlistId?: string) => {
    const ending = mode === "idle" && !!rm?.group_chat_id;
    if (ending && !await confirmDialog(tr("Завершить сеанс для всех? Комната и ведущие сохранятся."), { ok: tr("Завершить") })) return;
    if (mode === "music" && !playlistId && !rm?.playlist_id) {
      setPlaylistPickOpen(true);
      return;
    }
    setBusy(true);
    try {
      const next = await api.setRoomMode(canonicalId, {
        mode,
        playlist_id: playlistId,
      });
      if (ending) {
        leaveRoom();
        onListChanged();
        onBack();
        return;
      }
      applyStateFromControl(next);
      setPlaylistPickOpen(false);
      onListChanged();
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось сменить режим"));
    } finally {
      setBusy(false);
    }
  };

  const runControl = async (
    action: "skip" | "prev" | "play" | "pause" | "resume" | "seek" | "shuffle" | "playlist" | "video_set" | "video_clear" | "video_play" | "video_pause" | "video_seek" | "video_play_item" | "video_next" | "video_prev" | "video_ended" | "video_reorder" | "meme_play" | "meme_pause" | "meme_next" | "meme_prev" | "meme_goto" | "meme_interval",
    extra?: Record<string, unknown>,
  ) => {
    setBusy(true);
    try {
      const next = await api.controlRoom(canonicalId, action, extra);
      applyStateFromControl(next);
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    } finally {
      setBusy(false);
    }
  };

  const uploadRoomContentFile = async (kind: "track" | "video" | "meme", file: File) => {
    setContentBusy(true);
    try {
      const r = await api.addRoomContent(canonicalId, { kind, file });
      applyStateFromControl(r);
      toast.success(r.suggested ? tr("Отправлено в предложку") : tr("Добавлено в комнату"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось добавить файл"));
    } finally {
      setContentBusy(false);
    }
  };

  const removeRoomItem = async (kind: "track" | "video" | "meme", itemId: string) => {
    setBusy(true);
    try {
      const next = await api.removeRoomContent(canonicalId, kind, itemId);
      applyStateFromControl(next);
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось удалить"));
    } finally {
      setBusy(false);
    }
  };

  const handleReviewSuggestion = async (sid: string, action: "approve" | "reject", mode?: "next" | "playlist" | "now" | "queue") => {
    setBusy(true);
    try {
      const next = await api.reviewRoomSuggestion(canonicalId, sid, action, mode);
      applyStateFromControl(next);
    } catch (e: any) {
      toast.error(e?.message || tr("Ошибка"));
    } finally {
      setBusy(false);
    }
  };

  const takeTrack = async (trackId: string) => {
    if (taken.has(trackId)) return;
    try {
      const r = await api.addTrackFromPublic(trackId);
      setTaken((s) => new Set(s).add(trackId));
      toast.success(r.already ? tr("Уже есть в «Моей музыке»") : tr("Добавлено в «Мою музыку»"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    }
  };

  const sendChat = async () => {
    const t = chatText.trim();
    if (!t || chatBusy) return;
    setChatBusy(true);
    try {
      await api.sendRoomChat(canonicalId, t);
      setChatText("");
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось отправить"));
    } finally {
      setChatBusy(false);
    }
  };

  const toggleFullscreen = async () => {
    const container = videoContainerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    const videoEl = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (container?.requestFullscreen) {
        await container.requestFullscreen();
      } else if (container?.webkitRequestFullscreen) {
        await container.webkitRequestFullscreen();
      } else if (videoEl?.webkitEnterFullscreen) {
        videoEl.webkitEnterFullscreen();
      }
    } catch {
      /* ignore */
    }
  };

  const handleVideoPick = async (file: File) => {
    try {
      if (rm?.can_control) {
        await uploadRoomVideo(file);
        toast.success(tr("Видео загружено для всей комнаты"));
      } else {
        const info = await selectLocalVideoFile(file);
        if (info.mismatch) {
          toast.warning(tr("Файл отличается от файла ведущего — проверьте, что выбрали то же видео"));
        } else {
          toast.success(tr("Видео готово к синхронному просмотру"));
        }
      }
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось загрузить видео"));
    }
  };

  const handleSubPick = async (file: File) => {
    try {
      const s = await selectLocalSubtitleFile(file);
      setSubVisible(true);
      toast.success(tr("Субтитры подключены: {name}", { name: s.name }));
    } catch {
      toast.error(tr("Не удалось прочитать файл субтитров"));
    }
  };

  const kickUser = async (uid: string, username: string, ban: boolean) => {
    try {
      const next = await api.kickRoomUser(canonicalId, uid, ban);
      applyStateFromControl(next);
      toast.success(ban ? tr("{name} заблокирован в комнате", { name: username }) : tr("{name} удалён из комнаты", { name: username }));
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    }
  };

  const host = rm ? (rm.channel ? rm.channel.name : rm.owner.username) : "";
  const hostAvatar = rm ? (rm.channel ? rm.channel.avatar_url : rm.owner.avatar_url) : null;
  const hostId = rm ? (rm.channel ? rm.channel.id : rm.owner.id) : "";

  const vState = activeState?.video;
  const vDur = videoDurationLocal || vState?.duration || roomSync.videoFile?.duration || 0;
  const effectiveVideoPos = seekPreview ?? (vState ? videoTime || getExpectedVideoPosition() : 0);

  const mState = activeState?.music;
  const curTrack = mState?.now?.track || null;
  const liveMusic = player.live?.stationId === canonicalId;
  const musicDuration = curTrack?.duration || player.duration || 0;
  const musicTime = liveMusic ? player.time : (mState?.now?.position ?? 0);

  return (
    <>
      {/* Шапка */}
      <div className="shrink-0 min-h-14 px-2 py-2.5 pad-safe-top bg-background border-b border-border flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center active:bg-surface-4"
          aria-label={tr("Назад")}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        {coverImg ? (
          <img src={coverImg} alt="" className="w-9 h-9 rounded-lg object-cover shrink-0 bg-surface-4" />
        ) : hostId ? (
          <Identicon id={hostId} avatarUrl={hostAvatar} className="w-9 h-9 rounded-lg shrink-0" />
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-body font-semibold truncate">{rm?.name || tr("Комната")}</p>
            {rm?.my_role && rm.my_role !== "listener" && (
              <span className="px-1.5 py-0.5 rounded bg-primary/15 text-primary text-[10px] font-semibold shrink-0">
                {rm.my_role === "owner" ? tr("Ведущий") : rm.my_role === "moderator" ? tr("Модер") : "DJ"}
              </span>
            )}
            {rm?.has_password && <Lock className="w-3.5 h-3.5 text-subtle shrink-0" />}
          </div>
          {rm && (
            <p className="text-caption text-subtle truncate">
              {host} · {tn(rm.participants_count, "{n} участник", "{n} участника", "{n} участников")}
            </p>
          )}
        </div>

        {!rm?.group_chat_id && <>
        <button
          type="button"
          onClick={() => setShareOpen(true)}
          className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-subtle hover:text-foreground"
          aria-label={tr("Поделиться комнатой")}
        >
          <Share2 className="w-4 h-4" />
        </button>

        {rm?.can_control && activeState && (
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-subtle hover:text-foreground"
            aria-label={tr("Настройки комнаты")}
          >
            <Settings className="w-4 h-4" />
          </button>
        )}

        </>}
        <button
          type="button"
          onClick={() => {
            leaveRoom();
            onListChanged();
            onBack();
          }}
          className="px-2.5 h-8 shrink-0 rounded-full bg-surface-4 text-caption font-medium text-subtle hover:text-destructive flex items-center gap-1"
          title={tr("Выйти из комнаты")}
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{tr("Выйти")}</span>
        </button>
      </div>

      {/* Тело */}
      <div
        ref={bodyScrollRef}
        onFocusCapture={() => {
          if (kb > 0) requestAnimationFrame(() => scrollFocusedAboveKeyboard(true));
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4 space-y-4"
        style={{
          paddingBottom:
            kb > 0
              ? `calc(${kb}px + 24px)`
              : "calc(28px + var(--mint-nav-space, 0px) + var(--kb-sab, var(--sab, 0px)))",
        }}
      >
        {roomSync.error && !activeState ? (
          <div className="ui-card rounded-xl bg-surface-2 border border-border p-6 text-center space-y-3">
            <p className="text-body font-medium text-destructive">{roomSync.error}</p>
            <button type="button" onClick={onBack} className="h-10 px-4 rounded-md bg-primary text-primary-foreground text-small font-medium">
              {tr("К списку комнат")}
            </button>
          </div>
        ) : !activeState ? (
          <div className="ui-card rounded-xl bg-surface-2 border border-border p-6 text-center text-small text-subtle">
            {tr("Подключение к комнате…")}
          </div>
        ) : !activeState.room.unlocked ? (
          /* Экран ввода пароля */
          <div className="ui-card max-w-sm mx-auto rounded-xl bg-surface-2 border border-border p-5 space-y-3 text-center">
            <div className="w-12 h-12 rounded-full bg-primary/15 text-primary mx-auto flex items-center justify-center">
              <Lock className="w-6 h-6" />
            </div>
            <h3 className="text-h2">{tr("Комната защищена паролем")}</h3>
            <p className="text-small text-subtle">{tr("Введите пароль, чтобы войти в «{name}»", { name: activeState.room.name })}</p>
            <input
              type="password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleUnlock(); }}
              placeholder={tr("Пароль")}
              autoFocus
              className="w-full h-11 px-3 rounded-md bg-surface-4 outline-none text-[16px] sm:text-body text-center"
            />
            <button
              type="button"
              disabled={unlockBusy || !passwordInput.trim()}
              onClick={() => void handleUnlock()}
              className="w-full h-11 rounded-md bg-primary text-primary-foreground text-small font-semibold disabled:opacity-50"
            >
              {unlockBusy ? tr("Проверяем…") : tr("Войти")}
            </button>
          </div>
        ) : (
          <>
            {/* Переключатель режима (только владелец/модератор) */}
            {activeState.room.can_control && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap rounded-lg bg-surface-3 p-1 border border-border">
                  {([
                    ["music", tr("Музыка"), Music2],
                    ["video", tr("Видео"), Film],
                    ["memes", tr("Мемы"), Images],
                    ["idle", activeState.room.group_chat_id ? tr("Завершить для всех") : tr("Ожидание"), Sparkles],
                  ] as const).map(([m, label, Icon]) => (
                    <button
                      key={m}
                      type="button"
                      disabled={busy}
                      onClick={() => void switchMode(m)}
                      className={cn(
                        "h-8 px-3 rounded-md text-caption font-medium flex items-center gap-1.5 transition",
                        activeState.room.mode === m ? "bg-primary text-primary-foreground" : "text-subtle hover:text-foreground",
                      )}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
                {activeState.room.mode === "music" && (
                  <button
                    type="button"
                    onClick={() => setPlaylistPickOpen(true)}
                    className="h-9 px-3 rounded-lg bg-surface-4 text-caption font-medium hover:text-foreground"
                  >
                    {tr("Сменить плейлист")}
                  </button>
                )}
              </div>
            )}

            {/* Режим Ожидание */}
            {activeState.room.mode === "idle" && (
              <div className="ui-card rounded-xl bg-surface-2 border border-border p-6 text-center space-y-2">
                <Sparkles className="w-8 h-8 text-primary mx-auto opacity-80" />
                <p className="text-body font-medium">{tr("Комната ждёт запуска")}</p>
                <p className="text-small text-subtle">
                  {activeState.room.can_control
                    ? tr("Выберите сверху «Музыка» или «Видео», чтобы начать совместный эфир.")
                    : tr("Ведущий скоро запустит музыку или фильм.")}
                </p>
              </div>
            )}

            {/* Режим Музыка */}
            {activeState.room.mode === "music" && (
              <div className="space-y-3">
                <div className="ui-card rounded-xl bg-surface-2 border border-border p-4 space-y-3 relative overflow-hidden">
                  {/* Плавающие реакции */}
                  <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
                    {roomSync.reactions.map((r, i) => (
                      <span
                        key={r.id}
                        className="absolute bottom-3 text-2xl animate-bounce"
                        style={{ left: `${15 + ((i * 19) % 70)}%` }}
                      >
                        {r.emoji}
                      </span>
                    ))}
                  </div>

                  {curTrack ? (
                    <>
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-lg bg-primary/15 text-primary flex items-center justify-center shrink-0">
                          <Music2 className="w-6 h-6" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-h2 truncate">{curTrack.title}</p>
                          <p className="text-small text-subtle truncate">
                            {curTrack.artist || mState?.playlist_name}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void takeTrack(curTrack.id)}
                          className={cn(
                            "h-9 px-3 rounded-full border border-border flex items-center gap-1.5 text-caption font-medium",
                            taken.has(curTrack.id) ? "text-primary" : "text-foreground",
                          )}
                        >
                          {taken.has(curTrack.id) ? <Check className="w-3.5 h-3.5" /> : <Heart className="w-3.5 h-3.5" />}
                          {taken.has(curTrack.id) ? tr("У вас") : tr("Себе")}
                        </button>
                      </div>

                      {/* Прогресс + перемотка владельцем */}
                      {activeState.room.can_control && musicDuration > 0 ? (
                        <input
                          type="range"
                          min={0}
                          max={Math.max(1, Math.floor(musicDuration))}
                          value={Math.floor(seekPreview ?? musicTime)}
                          onChange={(e) => setSeekPreview(Number(e.target.value))}
                          onMouseUp={(e) => {
                            const val = Number((e.target as HTMLInputElement).value);
                            setSeekPreview(null);
                            void runControl("seek", { position: val });
                          }}
                          onTouchEnd={(e) => {
                            const val = Number((e.target as HTMLInputElement).value);
                            setSeekPreview(null);
                            void runControl("seek", { position: val });
                          }}
                          className="w-full accent-primary cursor-pointer"
                        />
                      ) : (
                        <div className="h-1.5 rounded-full bg-black/20 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-primary transition-[width] duration-300"
                            style={{ width: `${musicDuration ? Math.min(100, (musicTime / musicDuration) * 100) : 0}%` }}
                          />
                        </div>
                      )}

                      <div className="flex items-center justify-between text-caption text-subtle tabular-nums">
                        <span>{fmtTime(seekPreview ?? musicTime)}</span>
                        <span>
                          {activeState.room.paused
                            ? tr("На паузе")
                            : player.liveMuted
                            ? tr("Без звука у вас")
                            : fmtTime(musicDuration)}
                        </span>
                      </div>

                      {/* Кнопки управления */}
                      <div className="flex flex-wrap items-center justify-center sm:justify-between gap-2 pt-1">
                        {activeState.room.can_control ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void runControl("prev")}
                              className="w-10 h-10 rounded-full bg-surface-4 flex items-center justify-center"
                              aria-label={tr("Предыдущий")}
                            >
                              <SkipBack className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void runControl(activeState.room.paused ? "resume" : "pause")}
                              className="w-12 h-12 rounded-full bg-primary text-primary-foreground flex items-center justify-center"
                              aria-label={activeState.room.paused ? tr("Играть") : tr("Пауза")}
                            >
                              {activeState.room.paused ? <Play className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void runControl("skip")}
                              className="w-10 h-10 rounded-full bg-surface-4 flex items-center justify-center"
                              aria-label={tr("Следующий")}
                            >
                              <SkipForward className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void runControl("shuffle", { on: !activeState.room.shuffle })}
                              className={cn(
                                "w-10 h-10 rounded-full flex items-center justify-center",
                                activeState.room.shuffle ? "bg-primary/20 text-primary" : "bg-surface-4 text-subtle",
                              )}
                              aria-label={tr("Вперемешку")}
                            >
                              <Shuffle className="w-4 h-4" />
                            </button>
                            {!activeState.room.paused && !mState?.paused && liveMusic && !player.playing && (
                              <button
                                type="button"
                                onClick={() => void toggleAudioPlayer()}
                                className="h-10 px-3.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1.5 text-caption font-semibold"
                              >
                                <Volume2 className="w-4 h-4" />
                                {tr("Включить звук")}
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void toggleAudioPlayer()}
                            className="h-10 px-4 rounded-full bg-primary text-primary-foreground flex items-center gap-2 text-small font-medium"
                          >
                            {player.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                            {player.playing ? tr("Без звука") : tr("Слушать")}
                          </button>
                        )}

                        {/* Индивидуальная громкость */}
                        <div className="hidden sm:flex items-center gap-1.5 min-w-[120px]">
                          <Volume1 className="w-4 h-4 text-subtle shrink-0" />
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.02}
                            value={player.volume}
                            onChange={(e) => setVolume(Number(e.target.value))}
                            className="w-24 accent-primary cursor-pointer"
                            aria-label={tr("Громкость")}
                          />
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="text-small text-subtle text-center py-4">{tr("В выбранном плейлисте пока нет треков с длительностью")}</p>
                  )}
                </div>

                {/* Очередь треков плейлиста */}
                <div className="ui-card rounded-xl bg-surface-2 border border-border p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <p className="text-caption font-semibold text-subtle">
                      {tr("Треки плейлиста")} ({mState?.tracks_count || 0})
                    </p>
                    {(activeState.room.can_direct_add || activeState.room.can_suggest) && (
                      <>
                        <button
                          type="button"
                          disabled={contentBusy}
                          onClick={() => trackAddInputRef.current?.click()}
                          className="h-7 px-2.5 rounded-md bg-primary/15 text-primary text-caption font-medium flex items-center gap-1 disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {activeState.room.can_direct_add ? tr("Добавить трек") : tr("Предложить трек")}
                        </button>
                        <input
                          ref={trackAddInputRef}
                          type="file"
                          accept="audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg,.opus"
                          hidden
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void uploadRoomContentFile("track", f);
                          }}
                        />
                      </>
                    )}
                  </div>
                  {!!mState?.tracks?.length && (
                    <div className="max-h-56 overflow-y-auto divide-y divide-border/60">
                      {mState.tracks.map((t) => {
                        const isCur = curTrack?.id === t.id;
                        const canDelTrack = activeState.room.can_control || (!!meId && t.added_by?.id === meId);
                        return (
                          <div
                            key={t.id}
                            onClick={() => activeState.room.can_control && void runControl("play", { track_id: t.id })}
                            className={cn(
                              "px-2 py-2 flex items-center gap-2.5 text-left rounded-md",
                              activeState.room.can_control && "cursor-pointer hover:bg-surface-4/60",
                              isCur && "bg-primary/10 text-primary",
                            )}
                          >
                            <span className="w-5 text-caption text-subtle text-center shrink-0">
                              {isCur ? "▶" : ""}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-small font-medium truncate">{t.title}</p>
                              {(t.artist || t.added_by) && (
                                <p className="text-caption text-subtle truncate">
                                  {[t.artist, t.added_by ? `@${t.added_by.username}` : ""].filter(Boolean).join(" · ")}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); void takeTrack(t.id); }}
                              className="p-1.5 text-subtle hover:text-primary"
                              aria-label={tr("В «Мою музыку»")}
                            >
                              {taken.has(t.id) ? <Check className="w-4 h-4 text-primary" /> : <Plus className="w-4 h-4" />}
                            </button>
                            {canDelTrack && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); void removeRoomItem("track", t.id); }}
                                className="p-1.5 text-subtle hover:text-destructive"
                                aria-label={tr("Убрать трек")}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Режим Видео */}
            {activeState.room.mode === "video" && (
              <div className="space-y-3">
                {/* Панель текущего видео и управления загрузкой */}
                <div className="ui-card rounded-xl bg-surface-2 border border-border px-3.5 py-2.5 flex flex-col gap-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0 w-full sm:flex-1">
                      <p className="text-caption text-subtle">{tr("Видео комнаты")}</p>
                      <p className="text-small font-medium truncate">
                        {vState?.name
                          ? `${vState.name}${vState.size ? ` · ${fmtSize(vState.size)}` : ""}${vState.duration ? ` · ${fmtTime(vState.duration)}` : ""}`
                          : tr("Ведущий ещё не загрузил видео")}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeState.room.can_control && (
                        <>
                          <button
                            type="button"
                            disabled={roomSync.videoUploadProgress !== null}
                            onClick={() => videoInputRef.current?.click()}
                            className="h-9 px-3 rounded-md bg-primary text-primary-foreground text-caption font-semibold flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            {vState?.url ? tr("Заменить видео") : tr("Загрузить видео")}
                          </button>
                          {vState?.url && roomSync.videoUploadProgress === null && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void runControl("video_clear")}
                              className="h-9 px-2.5 rounded-md bg-surface-4 text-caption text-subtle hover:text-destructive"
                              title={tr("Убрать видео")}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => subInputRef.current?.click()}
                        className="h-9 px-2.5 rounded-md bg-surface-4 text-caption font-medium flex items-center gap-1"
                        title={tr("Загрузить субтитры .srt / .vtt")}
                      >
                        <Captions className="w-3.5 h-3.5" />
                        <span>{roomSync.subtitle ? tr("Субт. ✓") : tr("Субтитры")}</span>
                      </button>
                      {roomSync.subtitle && (
                        <button
                          type="button"
                          onClick={() => clearLocalSubtitle()}
                          className="h-9 px-2 rounded-md bg-surface-4 text-caption text-subtle hover:text-destructive"
                          title={tr("Убрать субтитры")}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                  {roomSync.videoUploadProgress !== null && (
                    <div className="flex items-center gap-2 pt-1">
                      <div className="flex-1 h-1.5 rounded-full bg-black/30 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-[width] duration-200"
                          style={{ width: `${Math.min(100, Math.max(0, roomSync.videoUploadProgress))}%` }}
                        />
                      </div>
                      <span className="text-caption text-subtle tabular-nums shrink-0">
                        {tr("Загрузка… {pct}%", { pct: Math.round(roomSync.videoUploadProgress) })}
                      </span>
                      <button
                        type="button"
                        onClick={() => cancelRoomVideoUpload()}
                        className="px-2 h-6 rounded bg-surface-4 text-caption text-subtle hover:text-destructive shrink-0"
                      >
                        {tr("Отмена")}
                      </button>
                    </div>
                  )}
                  <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/*,.mkv,.avi,.mov,.mp4,.webm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void handleVideoPick(f);
                    }}
                  />
                  <input
                    ref={subInputRef}
                    type="file"
                    accept=".vtt,.srt,text/vtt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void handleSubPick(f);
                    }}
                  />
                </div>

                {roomSync.videoFile?.mismatch && !vState?.url && (
                  <div className="rounded-lg bg-amber-500/15 border border-amber-500/40 px-3 py-2 flex items-center gap-2 text-caption text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                    <span>
                      {tr("Выбранный файл ({mine}) отличается по размеру/имени от файла ведущего ({host}). Тайминг может не совпадать.", {
                        mine: roomSync.videoFile.name,
                        host: vState?.name || "",
                      })}
                    </span>
                  </div>
                )}

                {/* Видеоплеер */}
                <div
                  ref={videoContainerRef}
                  className="ui-card relative w-full rounded-xl overflow-hidden bg-black border border-border aspect-video max-h-[50vh] flex flex-col justify-center"
                >
                  {activeVideoSrc ? (
                    <>
                      <video
                        ref={videoRef}
                        src={activeVideoSrc}
                        crossOrigin={activeSubUrl?.startsWith("http") ? "anonymous" : undefined}
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain bg-black"
                        onLoadedMetadata={(e) => {
                          const el = e.currentTarget;
                          if (el.duration && isFinite(el.duration)) setVideoDurationLocal(el.duration);
                          const target = getExpectedVideoPosition();
                          if (target > 0) {
                            try { el.currentTime = target; } catch { /* ignore */ }
                          }
                        }}
                        onEnded={() => {
                          if (activeState.room.can_control && (activeState.video_queue || []).length > 0) {
                            void runControl("video_ended");
                          }
                        }}
                        onError={() => {
                          if (!videoRetried && vState?.url?.startsWith("s3://")) {
                            setVideoRetried(true);
                            void refreshRoomVideoUrl();
                          }
                        }}
                        onClick={() => {
                          if (activeState.room.can_control) {
                            void runControl(vState?.playing ? "video_pause" : "video_play", {
                              position: videoRef.current?.currentTime ?? effectiveVideoPos,
                            });
                          }
                        }}
                      >
                        {activeSubUrl && (
                          <track
                            kind="subtitles"
                            src={activeSubUrl}
                            srcLang="ru"
                            label={activeSubLabel}
                            default
                          />
                        )}
                      </video>
                      {autoplayBlocked && vState?.playing && (
                        <button
                          type="button"
                          onClick={() => {
                            const el = videoRef.current;
                            if (!el) return;
                            try { el.currentTime = getExpectedVideoPosition(); } catch { /* ignore */ }
                            void el.play().then(() => setAutoplayBlocked(false)).catch(() => undefined);
                          }}
                          className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-xs"
                        >
                          <span className="px-4 h-11 rounded-full bg-primary text-primary-foreground text-small font-semibold flex items-center gap-2 shadow-lg">
                            <Play className="w-4 h-4" />
                            {tr("Нажмите, чтобы смотреть со звуком")}
                          </span>
                        </button>
                      )}
                    </>
                  ) : (
                    <div className="p-6 text-center space-y-3 max-w-md mx-auto">
                      <Film className="w-10 h-10 text-subtle mx-auto" />
                      {roomSync.videoUploadProgress !== null ? (
                        <p className="text-small text-white/85">
                          {tr("Загружаем видео на сервер… {pct}%", { pct: Math.round(roomSync.videoUploadProgress) })}
                        </p>
                      ) : activeState.room.can_control ? (
                        <>
                          <p className="text-small text-white/85">
                            {tr("Загрузите видеофайл — его увидят все участники комнаты с синхронным временем и паузой.")}
                          </p>
                          <button
                            type="button"
                            onClick={() => videoInputRef.current?.click()}
                            className="h-10 px-4 rounded-md bg-primary text-primary-foreground text-small font-semibold inline-flex items-center gap-2"
                          >
                            <Upload className="w-4 h-4" />
                            {tr("Загрузить видео")}
                          </button>
                        </>
                      ) : vState?.name && !vState?.url ? (
                        <>
                          <p className="text-small text-white/85">
                            {tr("Ведущий открыл файл «{name}». В этом режиме каждый выбирает этот же файл у себя на устройстве — комната синхронизирует время и паузу.", {
                              name: vState.name,
                            })}
                          </p>
                          <button
                            type="button"
                            onClick={() => videoInputRef.current?.click()}
                            className="h-10 px-4 rounded-md bg-primary text-primary-foreground text-small font-semibold"
                          >
                            {tr("Выбрать видео с устройства")}
                          </button>
                        </>
                      ) : (
                        <p className="text-small text-white/85">
                          {tr("Ведущий ещё не загрузил видео — как только он выберет файл, просмотр начнётся здесь автоматически.")}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Плавающие реакции поверх видео */}
                  <div className="pointer-events-none absolute inset-0 overflow-hidden">
                    {roomSync.reactions.map((r, i) => (
                      <span
                        key={r.id}
                        className="absolute bottom-14 text-3xl animate-bounce drop-shadow"
                        style={{ left: `${10 + ((i * 17) % 80)}%` }}
                      >
                        {r.emoji}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Панель управления видео */}
                <div className="ui-card rounded-xl bg-surface-2 border border-border p-3 space-y-2.5">
                  {activeState.room.can_control ? (
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, Math.floor(vDur || 100))}
                      value={Math.floor(effectiveVideoPos)}
                      onChange={(e) => setSeekPreview(Number(e.target.value))}
                      onMouseUp={(e) => {
                        const val = Number((e.target as HTMLInputElement).value);
                        setSeekPreview(null);
                        void runControl("video_seek", { position: val });
                      }}
                      onTouchEnd={(e) => {
                        const val = Number((e.target as HTMLInputElement).value);
                        setSeekPreview(null);
                        void runControl("video_seek", { position: val });
                      }}
                      className="w-full accent-primary cursor-pointer"
                    />
                  ) : (
                    <div className="h-1.5 rounded-full bg-black/25 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-300"
                        style={{ width: `${vDur ? Math.min(100, (effectiveVideoPos / vDur) * 100) : 0}%` }}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {activeState.room.can_control ? (
                        <>
                          {(activeState.video_queue || []).length > 1 && (
                            <button
                              type="button"
                              onClick={() => void runControl("video_prev")}
                              className="h-9 px-2 rounded-md bg-surface-4 text-caption flex items-center"
                              title={tr("Предыдущее видео")}
                              aria-label={tr("Предыдущее видео")}
                            >
                              <SkipBack className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void runControl("video_seek", { position: Math.max(0, effectiveVideoPos - 10) })}
                            className="h-9 px-2.5 rounded-md bg-surface-4 text-caption flex items-center gap-1"
                            title="-10s"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> 10
                          </button>
                          <button
                            type="button"
                            onClick={() => void runControl(vState?.playing ? "video_pause" : "video_play")}
                            className="h-9 px-4 rounded-md bg-primary text-primary-foreground text-small font-semibold flex items-center gap-1.5"
                          >
                            {vState?.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                            {vState?.playing ? tr("Пауза") : tr("Играть")}
                          </button>
                          <button
                            type="button"
                            onClick={() => void runControl("video_seek", { position: effectiveVideoPos + 10 })}
                            className="h-9 px-2.5 rounded-md bg-surface-4 text-caption flex items-center gap-1"
                            title="+10s"
                          >
                            10 <RotateCw className="w-3.5 h-3.5" />
                          </button>
                          {(activeState.video_queue || []).length > 1 && (
                            <button
                              type="button"
                              onClick={() => void runControl("video_next")}
                              className="h-9 px-2 rounded-md bg-surface-4 text-caption flex items-center"
                              title={tr("Следующее видео")}
                              aria-label={tr("Следующее видео")}
                            >
                              <SkipForward className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="text-caption text-subtle">
                          {vState?.playing ? tr("Воспроизведение") : tr("Пауза у ведущего")}
                        </span>
                      )}
                      <span className="text-caption text-subtle tabular-nums ml-1">
                        {fmtTime(effectiveVideoPos)}{vDur ? ` / ${fmtTime(vDur)}` : ""}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setVideoMuted(!roomSync.videoMuted)}
                        className="p-1.5 rounded bg-surface-4 text-subtle hover:text-foreground"
                        aria-label={tr("Звук")}
                      >
                        {roomSync.videoMuted || roomSync.videoVolume === 0 ? (
                          <VolumeX className="w-4 h-4" />
                        ) : roomSync.videoVolume < 0.5 ? (
                          <Volume1 className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={roomSync.videoMuted ? 0 : roomSync.videoVolume}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (val > 0 && roomSync.videoMuted) setVideoMuted(false);
                          setVideoVolume(val);
                        }}
                        className="hidden sm:block w-20 accent-primary cursor-pointer"
                      />
                      {activeSubUrl && (
                        <button
                          type="button"
                          onClick={() => setSubVisible((s) => !s)}
                          className={cn("p-1.5 rounded", subVisible ? "bg-primary/20 text-primary" : "bg-surface-4 text-subtle")}
                          title={tr("Вкл/выкл субтитры")}
                        >
                          <Captions className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        className="p-1.5 rounded bg-surface-4 text-subtle hover:text-foreground"
                        aria-label={tr("Во весь экран")}
                      >
                        <Maximize2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Очередь видео */}
                {((activeState.video_queue || []).length > 0 || activeState.room.can_direct_add || activeState.room.can_suggest) && (
                  <div className="ui-card rounded-xl bg-surface-2 border border-border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <p className="text-caption font-semibold text-subtle">
                        {tr("Очередь видео")} ({(activeState.video_queue || []).length})
                      </p>
                      {(activeState.room.can_direct_add || activeState.room.can_suggest) && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setTorrentOpen((v) => !v)}
                            className={cn(
                              "h-7 px-2.5 rounded-md text-caption font-medium flex items-center gap-1",
                              torrentOpen ? "bg-primary text-primary-foreground" : "bg-surface-4 text-foreground/85 hover:text-foreground",
                            )}
                          >
                            <Download className="w-3.5 h-3.5" />
                            {tr("Торрент / Ссылка")}
                          </button>
                          <button
                            type="button"
                            disabled={contentBusy}
                            onClick={() => videoQueueInputRef.current?.click()}
                            className="h-7 px-2.5 rounded-md bg-primary/15 text-primary text-caption font-medium flex items-center gap-1 disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            {activeState.room.can_direct_add ? tr("Добавить в очередь") : tr("Предложить видео")}
                          </button>
                          <input
                            ref={videoQueueInputRef}
                            type="file"
                            accept="video/*,.mp4,.webm,.mov,.mkv,.m4v"
                            hidden
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = "";
                              if (f) void uploadRoomContentFile("video", f);
                            }}
                          />
                        </div>
                      )}
                    </div>

                    {torrentOpen && (activeState.room.can_direct_add || activeState.room.can_suggest) && (
                      <div className="p-2.5 rounded-lg bg-surface-3/60 border border-border space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1 rounded-md bg-surface-4 p-0.5">
                            <button
                              type="button"
                              onClick={() => setTorrentModeTab("torrent")}
                              className={cn(
                                "h-7 px-2.5 rounded text-caption font-medium transition-colors",
                                torrentModeTab === "torrent" ? "bg-surface-2 text-foreground shadow-xs" : "text-subtle hover:text-foreground",
                              )}
                            >
                              {tr("Торрент / Magnet")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setTorrentModeTab("url")}
                              className={cn(
                                "h-7 px-2.5 rounded text-caption font-medium transition-colors",
                                torrentModeTab === "url" ? "bg-surface-2 text-foreground shadow-xs" : "text-subtle hover:text-foreground",
                              )}
                            >
                              {tr("Ссылка на видео")}
                            </button>
                          </div>
                          <button type="button" onClick={() => setTorrentOpen(false)} className="text-subtle hover:text-foreground">
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        {torrentModeTab === "torrent" ? (
                          <>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={torrentBusy}
                                onClick={() => torrentInputRef.current?.click()}
                                className="h-9 px-3 rounded-md bg-surface-4 text-caption font-medium flex items-center gap-1.5"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                {torrentFile ? torrentFile.name : tr("Выбрать .torrent файл")}
                              </button>
                              {torrentFile && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTorrentFile(null);
                                    setTorrentInspect(null);
                                    setTorrentFileIndex(null);
                                  }}
                                  className="h-9 px-2.5 rounded-md bg-surface-4 text-caption text-subtle hover:text-destructive"
                                >
                                  {tr("Сбросить")}
                                </button>
                              )}
                              <input
                                ref={torrentInputRef}
                                type="file"
                                accept=".torrent,application/x-bittorrent"
                                hidden
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = "";
                                  if (!f) return;
                                  setTorrentBusy(true);
                                  setTorrentFile(f);
                                  setTorrentInspect(null);
                                  try {
                                    const info = await api.inspectRoomTorrent(canonicalId, f);
                                    setTorrentInspect(info);
                                    setTorrentFileIndex(info.default_index);
                                    if (!torrentTitle.trim()) setTorrentTitle(info.name || "");
                                    setTorrentMagnet("");
                                  } catch (err: any) {
                                    setTorrentFile(null);
                                    toast.error(err?.message || tr("Торрент отклонён проверкой"));
                                  } finally {
                                    setTorrentBusy(false);
                                  }
                                }}
                              />
                            </div>

                            {torrentInspect && (
                              <div className="space-y-1 max-h-36 overflow-y-auto p-2 rounded-md bg-surface-2 border border-border">
                                {torrentInspect.files.map((tf) => (
                                  <label
                                    key={tf.index}
                                    className={cn(
                                      "flex items-center gap-2 text-caption py-1 px-1.5 rounded cursor-pointer",
                                      tf.too_large && "opacity-50 cursor-not-allowed",
                                      torrentFileIndex === tf.index && "bg-primary/10 text-primary",
                                    )}
                                  >
                                    <input
                                      type="radio"
                                      name="torrent-file"
                                      disabled={tf.too_large}
                                      checked={torrentFileIndex === tf.index}
                                      onChange={() => setTorrentFileIndex(tf.index)}
                                      className="accent-primary"
                                    />
                                    <span className="flex-1 truncate">{tf.path || tf.name}</span>
                                    <span className="shrink-0 text-subtle">{fmtSize(tf.size)}{tf.too_large ? " >5ГБ" : ""}</span>
                                  </label>
                                ))}
                              </div>
                            )}

                            {!torrentFile && (
                              <div className="flex items-center gap-1.5">
                                <Link2 className="w-4 h-4 text-subtle shrink-0" />
                                <input
                                  value={torrentMagnet}
                                  onChange={(e) => setTorrentMagnet(e.target.value)}
                                  placeholder="magnet:?xt=urn:btih:..."
                                  className="flex-1 h-9 px-2.5 rounded-md bg-surface-4 outline-none text-small min-w-0"
                                />
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              <Link2 className="w-4 h-4 text-subtle shrink-0" />
                              <input
                                value={torrentUrl}
                                onChange={(e) => setTorrentUrl(e.target.value)}
                                placeholder="https://youtube.com/watch?v=... / vk / twitch / .mp4"
                                className="flex-1 h-9 px-2.5 rounded-md bg-surface-4 outline-none text-small min-w-0"
                              />
                            </div>
                            <p className="text-[11px] text-subtle">
                              {tr("Скачивание видео (до 5 ГБ) и автоматических субтитров, если они есть.")}
                            </p>
                          </div>
                        )}

                        <input
                          value={torrentTitle}
                          onChange={(e) => setTorrentTitle(e.target.value)}
                          placeholder={tr("Название в очереди (необязательно)")}
                          maxLength={240}
                          className="w-full h-9 px-2.5 rounded-md bg-surface-4 outline-none text-small"
                        />

                        {activeState.room.can_control && (
                          <label className="flex items-center gap-2 text-caption cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={torrentPlayNow}
                              onChange={(e) => setTorrentPlayNow(e.target.checked)}
                              className="accent-primary"
                            />
                            <span>{tr("Включить сразу после загрузки")}</span>
                          </label>
                        )}

                        <button
                          type="button"
                          disabled={
                            torrentBusy ||
                            (torrentModeTab === "torrent" ? (!torrentFile && !torrentMagnet.trim()) : !torrentUrl.trim())
                          }
                          onClick={async () => {
                            setTorrentBusy(true);
                            try {
                              const payload = torrentModeTab === "url"
                                ? {
                                    source_url: torrentUrl.trim(),
                                    title: torrentTitle.trim() || undefined,
                                    play_now: torrentPlayNow,
                                  }
                                : {
                                    file: torrentFile || undefined,
                                    magnet_uri: torrentFile ? undefined : torrentMagnet.trim(),
                                    file_index: torrentFileIndex,
                                    title: torrentTitle.trim() || undefined,
                                    play_now: torrentPlayNow,
                                  };
                              const r = await api.submitRoomTorrent(canonicalId, payload);
                              applyStateFromControl(r);
                              setTorrentOpen(false);
                              setTorrentFile(null);
                              setTorrentInspect(null);
                              setTorrentFileIndex(null);
                              setTorrentMagnet("");
                              setTorrentUrl("");
                              setTorrentTitle("");
                              toast.success(r.awaiting_approval ? tr("Отправлено на одобрение") : tr("Загрузка поставлена в очередь"));
                            } catch (err: any) {
                              toast.error(err?.message || tr("Не удалось поставить загрузку"));
                            } finally {
                              setTorrentBusy(false);
                            }
                          }}
                          className="w-full h-9 rounded-md bg-primary text-primary-foreground text-caption font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {torrentBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          {activeState.room.can_direct_add ? tr("Скачать в комнату") : tr("Предложить загрузку")}
                        </button>
                      </div>
                    )}

                    {(activeState.torrent_jobs || []).length > 0 && (
                      <div className="space-y-1.5">
                        {(activeState.torrent_jobs || []).map((tj) => {
                          const terminal = tj.status === "ready" || tj.status === "failed" || tj.status === "cancelled";
                          const canCancel = !terminal && (activeState.room.can_control || tj.submitted_by.id === meId);
                          const statusLabel =
                            tj.status === "awaiting_approval" ? tr("Ожидает одобрения")
                            : tj.status === "queued" ? `${tr("В очереди")}${tj.assigned_node ? ` (${tj.assigned_node})` : ""}`
                            : tj.status === "fetching_meta" ? tr("Поиск пиров ({n})…", { n: tj.peers })
                            : tj.status === "downloading" ? `${tr("Скачивание")} ${tj.progress.toFixed(1)}% · ${(tj.download_rate / 1048576).toFixed(1)} МБ/с · ${tr("пиры")}: ${tj.peers}`
                            : tj.status === "verifying" ? tr("Проверка видеоконтейнера…")
                            : tj.status === "uploading" ? `${tr("Сохранение в хранилище")} ${tj.progress.toFixed(0)}%…`
                            : tj.status === "ready" ? tr("Готово — добавлено в очередь")
                            : tj.status === "cancelled" ? tr("Отменено")
                            : (tj.error || tr("Ошибка загрузки"));
                          return (
                            <div key={tj.id} className="p-2 rounded-lg bg-surface-3/50 border border-border space-y-1">
                              <div className="flex items-center gap-2">
                                {!terminal && tj.status !== "awaiting_approval" ? (
                                  <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
                                ) : (
                                  <Download className={cn("w-4 h-4 shrink-0", tj.status === "ready" ? "text-emerald-400" : tj.status === "failed" ? "text-destructive" : "text-primary")} />
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="text-small font-medium truncate">{tj.title}</p>
                                  <p className={cn("text-caption truncate", tj.status === "failed" ? "text-destructive" : "text-subtle")}>
                                    @{tj.submitted_by.username} · {statusLabel}
                                  </p>
                                </div>
                                {tj.status === "awaiting_approval" && activeState.room.can_control && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => void api.actionRoomTorrent(canonicalId, tj.id, "approve", true).then(applyStateFromControl).catch((e) => toast.error(e?.message || tr("Ошибка")))}
                                      className="h-7 px-2 rounded bg-primary text-primary-foreground text-[11px] font-medium"
                                    >
                                      {tr("Одобрить")}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void api.actionRoomTorrent(canonicalId, tj.id, "reject").then(applyStateFromControl).catch((e) => toast.error(e?.message || tr("Ошибка")))}
                                      className="h-7 px-2 rounded bg-destructive/15 text-destructive text-[11px]"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                                {canCancel && tj.status !== "awaiting_approval" && (
                                  <button
                                    type="button"
                                    onClick={() => void api.cancelRoomTorrent(canonicalId, tj.id).then(applyStateFromControl).catch((e) => toast.error(e?.message || tr("Ошибка")))}
                                    className="p-1 text-subtle hover:text-destructive shrink-0"
                                    aria-label={tr("Отменить загрузку")}
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                              {(tj.status === "downloading" || tj.status === "uploading") && (
                                <div className="h-1.5 rounded-full bg-surface-4 overflow-hidden">
                                  <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${Math.min(100, tj.progress)}%` }} />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {(activeState.video_queue || []).length > 0 && (
                      <div className="space-y-1 max-h-44 overflow-y-auto">
                        {(activeState.video_queue || []).map((vq, idx) => {
                          const queueLen = (activeState.video_queue || []).length;
                          const isPlayingItem = vState?.url === vq.url;
                          const canDelVid = activeState.room.can_control || (!!meId && vq.added_by?.id === meId);
                          return (
                            <div
                              key={vq.id}
                              onClick={() => activeState.room.can_control && void runControl("video_play_item", { item_id: vq.id })}
                              className={cn(
                                "px-2.5 py-2 rounded-md flex items-center gap-2",
                                activeState.room.can_control && "cursor-pointer hover:bg-surface-4/60",
                                isPlayingItem ? "bg-primary/10 text-primary" : "bg-surface-3/40",
                              )}
                            >
                              <Film className="w-4 h-4 shrink-0 text-primary" />
                              <div className="min-w-0 flex-1">
                                <p className="text-small font-medium truncate">
                                  {vq.title}
                                  {(vq.subtitle_url || vq.signed_subtitle_url) && (
                                    <span className="ml-1.5 inline-block text-[10px] px-1 py-px rounded bg-surface-4 text-subtle align-middle">CC</span>
                                  )}
                                </p>
                                {vq.added_by && <p className="text-caption text-subtle truncate">@{vq.added_by.username}</p>}
                              </div>
                              {activeState.room.can_control && queueLen > 1 && (
                                <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    disabled={idx === 0 || busy}
                                    onClick={() => void runControl("video_reorder", { item_id: vq.id, direction: "up" })}
                                    className="p-1 text-subtle hover:text-foreground disabled:opacity-30"
                                    aria-label={tr("Выше")}
                                  >
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === queueLen - 1 || busy}
                                    onClick={() => void runControl("video_reorder", { item_id: vq.id, direction: "down" })}
                                    className="p-1 text-subtle hover:text-foreground disabled:opacity-30"
                                    aria-label={tr("Ниже")}
                                  >
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                              {canDelVid && (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); void removeRoomItem("video", vq.id); }}
                                  className="p-1.5 text-subtle hover:text-destructive"
                                  aria-label={tr("Убрать видео")}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Режим Мемы (слайдшоу картинок) */}
            {activeState.room.mode === "memes" && (() => {
              const memes = activeState.memes;
              const items = memes?.items || [];
              const idx = memes ? computeCurrentMemeIndex(memes) : 0;
              const curMeme = items[idx] || null;
              const curSrc = curMeme ? (curMeme.signed_url || mediaUrl(curMeme.url)) : "";
              return (
                <div className="space-y-3">
                  <div className="relative rounded-xl overflow-hidden bg-black/85 border border-border min-h-[260px] max-h-[58vh] flex items-center justify-center">
                    {curMeme ? (
                      <>
                        <img
                          key={curMeme.id}
                          src={curSrc}
                          alt={curMeme.caption || "meme"}
                          className="max-h-[55vh] w-full object-contain select-none"
                        />
                        <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-end justify-between gap-2 text-white">
                          <div className="min-w-0">
                            {curMeme.caption && <p className="text-small font-medium">{curMeme.caption}</p>}
                            {curMeme.added_by && <p className="text-caption text-white/75">@{curMeme.added_by.username}</p>}
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-black/50 text-caption tabular-nums shrink-0">
                            {idx + 1} / {items.length}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="p-6 text-center space-y-2 text-white/80">
                        <Images className="w-8 h-8 mx-auto opacity-75" />
                        <p className="text-small">
                          {activeState.room.can_direct_add || activeState.room.can_suggest
                            ? tr("Пока нет картинок — загрузите первый мем или отправьте фото из чата!")
                            : tr("Ведущий скоро добавит мемы для просмотра.")}
                        </p>
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-0 overflow-hidden">
                      {roomSync.reactions.map((r, i) => (
                        <span
                          key={r.id}
                          className="absolute bottom-14 text-3xl animate-bounce drop-shadow"
                          style={{ left: `${10 + ((i * 17) % 80)}%` }}
                        >
                          {r.emoji}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Управление мемами + загрузка */}
                  <div className="ui-card rounded-xl bg-surface-2 border border-border p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {activeState.room.can_control ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!items.length}
                            onClick={() => void runControl("meme_prev")}
                            className="h-9 px-2.5 rounded-md bg-surface-4 disabled:opacity-40"
                            aria-label={tr("Предыдущий")}
                          >
                            <SkipBack className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={!items.length}
                            onClick={() => void runControl(memes?.playing ? "meme_pause" : "meme_play")}
                            className="h-9 px-3.5 rounded-md bg-primary text-primary-foreground text-small font-semibold flex items-center gap-1.5 disabled:opacity-40"
                          >
                            {memes?.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                            {memes?.playing ? tr("Пауза") : tr("Автолистание")}
                          </button>
                          <button
                            type="button"
                            disabled={!items.length}
                            onClick={() => void runControl("meme_next")}
                            className="h-9 px-2.5 rounded-md bg-surface-4 disabled:opacity-40"
                            aria-label={tr("Следующий")}
                          >
                            <SkipForward className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-caption text-subtle flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          {memes?.playing ? tr("Автолистание каждые {n} с", { n: memes.interval }) : tr("Пауза")}
                        </span>
                      )}

                      {(activeState.room.can_direct_add || activeState.room.can_suggest) && (
                        <>
                          <button
                            type="button"
                            disabled={contentBusy}
                            onClick={() => memeInputRef.current?.click()}
                            className="h-9 px-3 rounded-md bg-primary/15 text-primary text-caption font-medium flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            {activeState.room.can_direct_add ? tr("Добавить мем") : tr("Предложить мем")}
                          </button>
                          <input
                            ref={memeInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            hidden
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = "";
                              if (f) void uploadRoomContentFile("meme", f);
                            }}
                          />
                        </>
                      )}
                    </div>

                    {activeState.room.can_control && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-caption text-subtle mr-1">{tr("Интервал:")}</span>
                        {[3, 5, 8, 15, 30].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => void runControl("meme_interval", { interval: sec })}
                            className={cn(
                              "h-7 px-2.5 rounded-full text-caption font-medium",
                              memes?.interval === sec ? "bg-primary text-primary-foreground" : "bg-surface-4 text-subtle hover:text-foreground",
                            )}
                          >
                            {sec}с
                          </button>
                        ))}
                      </div>
                    )}

                    {items.length > 0 && (
                      <div className="flex gap-2 overflow-x-auto pt-1 pb-0.5">
                        {items.map((m, k) => {
                          const canDelMeme = activeState.room.can_control || (!!meId && m.added_by?.id === meId);
                          return (
                            <div
                              key={m.id}
                              onClick={() => activeState.room.can_control && void runControl("meme_goto", { item_id: m.id })}
                              className={cn(
                                "relative w-16 h-16 rounded-lg overflow-hidden shrink-0 border-2 bg-surface-4",
                                k === idx ? "border-primary" : "border-transparent",
                                activeState.room.can_control && "cursor-pointer",
                              )}
                            >
                              <img src={m.signed_url || mediaUrl(m.url)} alt="" className="w-full h-full object-cover" />
                              {canDelMeme && (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); void removeRoomItem("meme", m.id); }}
                                  className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-destructive"
                                  aria-label={tr("Удалить мем")}
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Быстрые реакции */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void api.sendRoomReaction(canonicalId, emoji)}
                  className="h-9 px-2.5 sm:px-3 shrink-0 rounded-full bg-surface-2 border border-border text-base hover:bg-surface-4 active:scale-95 transition"
                >
                  {emoji}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setParticipantsOpen((o) => !o)}
                className="ml-auto h-9 px-3 rounded-full bg-surface-2 border border-border text-caption font-medium flex items-center gap-1.5 shrink-0"
              >
                <Users className="w-3.5 h-3.5 text-primary" />
                {activeState.participants.length}
              </button>
            </div>

            {/* Предложка */}
            {(activeState.suggestions || []).length > 0 && (
              <div className="ui-card rounded-xl bg-surface-2 border border-border p-3 space-y-2">
                <p className="text-caption font-semibold text-subtle">
                  {tr("Предложка")} ({(activeState.suggestions || []).filter((s) => s.status === "pending").length})
                </p>
                <div className="space-y-1.5 max-h-52 overflow-y-auto">
                  {(activeState.suggestions || []).map((s) => (
                    <div key={s.id} className="p-2 rounded-lg bg-surface-3/50 border border-border flex items-center gap-2">
                      <div className="w-9 h-9 rounded-md bg-surface-4 overflow-hidden flex items-center justify-center shrink-0">
                        {s.kind === "meme" ? (
                          <img src={s.signed_url || mediaUrl(s.url)} alt="" className="w-full h-full object-cover" />
                        ) : s.kind === "video" ? (
                          <Film className="w-4 h-4 text-primary" />
                        ) : (
                          <Music2 className="w-4 h-4 text-primary" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-small font-medium truncate">
                          {s.title || s.caption || (s.kind === "meme" ? tr("Мем") : s.kind === "video" ? tr("Видео") : tr("Трек"))}
                        </p>
                        <p className="text-caption text-subtle truncate">
                          @{s.submitted_by.username} · {s.status === "pending" ? tr("на рассмотрении") : s.status === "approved" ? tr("принято") : tr("отклонено")}
                        </p>
                      </div>
                      {activeState.room.can_control && s.status === "pending" ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewSuggestion(s.id, "approve", s.kind === "track" ? "next" : "now")}
                            className="h-7 px-2 rounded bg-primary text-primary-foreground text-[11px] font-medium"
                          >
                            {s.kind === "track" ? tr("След.") : tr("Сейчас")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewSuggestion(s.id, "approve", s.kind === "track" ? "playlist" : "queue")}
                            className="h-7 px-2 rounded bg-surface-4 text-[11px] font-medium"
                          >
                            {tr("В очередь")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewSuggestion(s.id, "reject")}
                            className="h-7 px-2 rounded bg-destructive/15 text-destructive text-[11px]"
                            aria-label={tr("Отклонить")}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : s.status === "pending" && s.submitted_by.id === meId ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void api.deleteRoomSuggestion(canonicalId, s.id).then(applyStateFromControl).catch(() => {})}
                          className="h-7 px-2 rounded bg-surface-4 text-caption text-subtle hover:text-destructive shrink-0"
                        >
                          {tr("Отозвать")}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Участники онлайн (и готовность видео + роли/кик/бан для владельца) */}
            {(participantsOpen || activeState.room.mode === "video") && (
              <div className="ui-card rounded-xl bg-surface-2 border border-border p-3 space-y-2">
                <p className="text-caption font-semibold text-subtle">
                  {tr("Участники в комнате")} ({activeState.participants.length})
                </p>
                {activeState.participants.length === 0 ? (
                  <p className="text-caption text-subtle">{tr("Пока никого нет")}</p>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {activeState.participants.map((p) => (
                      <div key={p.id} className="flex items-center gap-2 py-1">
                        <Identicon id={p.id} avatarUrl={p.avatar_url} className="w-7 h-7 rounded-full shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-small font-medium truncate flex items-center gap-1">
                            <span className="truncate">{p.username}</span>
                            {p.is_owner ? (
                              <span className="text-caption text-primary">· {tr("ведущий")}</span>
                            ) : p.role === "moderator" ? (
                              <span className="px-1.5 py-0.2 rounded bg-primary/15 text-primary text-[10px] font-medium flex items-center gap-0.5 shrink-0">
                                <Shield className="w-2.5 h-2.5" /> {tr("Модер")}
                              </span>
                            ) : p.role === "dj" ? (
                              <span className="px-1.5 py-0.2 rounded bg-surface-4 text-subtle text-[10px] font-medium shrink-0">
                                DJ
                              </span>
                            ) : null}
                          </p>
                          {activeState.room.mode === "video" && (
                            <p className={cn("text-caption truncate", p.video_ready ? "text-emerald-400" : "text-amber-400")}>
                              {vState?.url
                                ? (p.video_ready ? tr("Смотрит") : tr("Подключается…"))
                                : (p.video_ready
                                  ? (p.video_file_name ? tr("Готов ({name})", { name: p.video_file_name }) : tr("Файл готов"))
                                  : tr("Выбирает видео"))}
                            </p>
                          )}
                        </div>
                        {!activeState.room.group_chat_id && activeState.room.can_manage_roles && !p.is_owner && p.id !== meId && (
                          <select
                            value={p.role || "listener"}
                            disabled={busy}
                            onChange={async (e) => {
                              const role = e.target.value as RoomRole;
                              setBusy(true);
                              try {
                                const next = await api.setRoomMemberRole(canonicalId, { user_id: p.id, role });
                                applyStateFromControl(next);
                              } catch (err: any) {
                                toast.error(err?.message || tr("Не удалось сменить роль"));
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="h-7 px-1.5 rounded bg-surface-4 text-caption outline-none"
                          >
                            <option value="listener">{tr("Гость")}</option>
                            <option value="dj">DJ</option>
                            <option value="moderator">{tr("Модератор")}</option>
                          </select>
                        )}
                        {!activeState.room.group_chat_id && activeState.room.can_control && !p.is_owner && p.id !== meId && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void kickUser(p.id, p.username, false)}
                              className="px-2 h-7 rounded bg-surface-4 text-caption text-subtle hover:text-foreground"
                            >
                              {tr("Выгнать")}
                            </button>
                            <button
                              type="button"
                              onClick={() => void kickUser(p.id, p.username, true)}
                              className="px-2 h-7 rounded bg-destructive/15 text-caption text-destructive flex items-center gap-1"
                            >
                              <UserX className="w-3 h-3" /> {tr("Бан")}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Эфемерный мини-чат комнаты */}
            <div ref={roomChatCardRef} className="ui-card rounded-xl bg-surface-2 border border-border p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-caption font-semibold text-subtle">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>{tr("Чат комнаты")}</span>
              </div>
              <div ref={chatListRef} className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                {activeState.messages.length === 0 ? (
                  <p className="text-caption text-subtle py-2">{tr("Сообщений пока нет — напишите что-нибудь")}</p>
                ) : (
                  activeState.messages.map((m) => (
                    <div key={m.id} className="flex items-start gap-2 text-small">
                      <Identicon id={m.sender.id} avatarUrl={m.sender.avatar_url} className="w-6 h-6 rounded-full shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-primary mr-1.5">{m.sender.username}</span>
                        <span className="break-words">{m.text}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void sendChat(); }}
                  placeholder={tr("Сообщение в комнату…")}
                  maxLength={500}
                  className="flex-1 h-10 px-3 rounded-md bg-surface-4 outline-none text-[16px] sm:text-small min-w-0"
                />
                <button
                  type="button"
                  disabled={chatBusy || !chatText.trim()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void sendChat()}
                  className="w-10 h-10 rounded-md bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-50"
                  aria-label={tr("Отправить")}
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Выбор плейлиста для режима музыки */}
      {playlistPickOpen && activeState && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setPlaylistPickOpen(false)}>
          <div className="absolute inset-0 bg-black/50" />
          <div
            className="ui-card relative w-full sm:max-w-md rounded-t-[16px] sm:rounded-[16px] bg-surface-2 p-4 pb-[calc(var(--sab)+20px)] space-y-2 max-h-[70vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-h2">{tr("Выберите плейлист")}</p>
            {playlists.length === 0 ? (
              <p className="text-small text-subtle">{tr("У вас нет плейлистов")}</p>
            ) : (
              playlists.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void switchMode("music", p.id)}
                  className="w-full min-h-12 px-3 rounded-md bg-surface-4 flex items-center justify-between text-left"
                >
                  <span className="text-body font-medium truncate">{p.is_default ? tr(p.name) : p.name}</span>
                  <span className="text-caption text-subtle">{p.tracks_count}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* Настройки комнаты */}
      {settingsOpen && activeState && (
        <RoomSettingsModal
          open={settingsOpen}
          state={activeState}
          onClose={() => setSettingsOpen(false)}
          onUpdated={(next) => {
            applyStateFromControl(next);
            onListChanged();
          }}
          onDeleted={() => {
            setSettingsOpen(false);
            leaveRoom();
            onListChanged();
            onBack();
          }}
        />
      )}

      {/* Поделиться комнатой */}
      {shareOpen && rm && (
        <ShareToChat
          open
          title={tr("Поделиться комнатой")}
          onClose={() => setShareOpen(false)}
          text={`${tr("Комната «{name}»", { name: rm.name })} ${roomLink(rm.id)}`}
          onShareOutside={() => {
            setShareOpen(false);
            void shareRoomLink(rm.name, rm.id).then((r) => {
              if (r === "copied") toast.success(tr("Ссылка скопирована"));
            });
          }}
        />
      )}
    </>
  );
};

function vfUrl(u?: string) {
  return u || "";
}

export default RoomView;
