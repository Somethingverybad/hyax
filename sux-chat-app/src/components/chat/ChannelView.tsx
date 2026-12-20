import { Capacitor } from "@capacitor/core";
import { useIsMobile } from "@/hooks/use-mobile";
import { createPortal } from "react-dom";
import PlaylistPicker, { fileTitle, type PickTrack } from "@/components/chat/PlaylistPicker";
import { t as tr, tn, getLang } from "@/lib/i18n";
import { useNavigate } from "react-router-dom";
import { setSection } from "@/lib/sections";
import { confirmDialog } from "@/lib/confirm";
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type RefObject, type ReactElement, lazy, Suspense } from "react";
import { api, mediaUrl, type Chat, type ChatActionInfo, type NotificationSoundInfo, type PollInfo, type WallState } from "@/api/client";
import { actionTemplate, type ActionView } from "@/lib/actionText";
import type { MessageEffect as MessageEffectKind } from "@/lib/effects";
import { useBlocked } from "@/lib/blocks";
import ReportSheet from "@/components/ReportSheet";
import PollCard from "@/components/chat/PollCard";
import AnchoredMenu from "@/components/AnchoredMenu";
import StickerView from "@/components/chat/StickerView";
import type { GraffitiSticker } from "@/components/chat/Graffiti";
const GraffitiSheet = lazy(() => import("@/components/chat/Graffiti").then((m) => ({ default: m.GraffitiSheet })));
import UserProfileModal from "@/components/UserProfileModal";
import Identicon from "@/components/Identicon";
import { primeSigned, resolveMediaUrl, useMediaUrl, useResilientImageUrl } from "@/hooks/use-media-url";
import { useNearView } from "@/hooks/use-near-view";
import { markMediaSeen, mediaSeen } from "@/lib/mediaSeen";
import { timeOf } from "@/lib/timeFormat";
import { POST_ITEMS, captureFeedPos, lastVisibleId, readFeedPos, restoreFeedPos, saveFeedPos } from "@/lib/feedPosition";
import { cn } from "@/lib/utils";
import { quickReaction, reactionKey, type ReactionPick, type ReactionSummary } from "@/lib/reactions";
import WallClips, { type ClipItem, type ClipMedia, type ClipPost } from "./WallClips";
import { ReactionBar, ReactionPicker, applyReaction, sendReaction } from "@/components/chat/Reactions";
import type { ViewerItem } from "@/components/ImageViewer";
const ImageViewer = lazy(() => import("@/components/ImageViewer"));
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/LoadingSkeleton";
import { Flag, X, Send, Radio, Users, Eye, MessageCircle, Music2, Check, Settings, Trash2, ChevronLeft, UserPlus, Paperclip, Image as ImageIcon, Video, FileText, SwitchCamera, Lock, LockOpen, ChevronUp, Bookmark, Download, Share2, ChevronRight, Bell, BellOff, Pencil, Newspaper, MoreHorizontal, EyeOff, Ban, ShieldCheck, Plus, SlidersHorizontal, Languages, ArrowDown, ListChecks, Brush, Play, Pause, Loader2, Copy, Smile, Clapperboard, LayoutList, Mic, RotateCw } from "lucide-react";
import { writeClipboard } from "@/lib/clipboard";
import { extractRichLinkText } from "@/lib/richPaste";
import { playSfx } from "@/lib/sfx";
import { shareChannel, sharePost, channelLink } from "@/lib/share";
import ShareToChat from "@/components/ShareToChat";
import { sendToTargets, type ShareTarget } from "@/lib/forward";
import { Linkify, extractExternalUrl, packLinkKind, profileLinkName, channelLinkRef, playlistLinkToken, stationLinkId, roomLinkId } from "@/lib/linkify";
import { matchStore, splitShopCaption } from "@/lib/storeMeta";
import ExternalLinkCard from "./ExternalLinkCard";
import { FormattedText, carryCustomEmoji, type CustomEmojiRange, type Mention, type TextEntity } from "@/lib/format";
import ComposeMirror from "./ComposeMirror";
import PackLinkCard from "./PackLinkCard";
import PlaylistLinkCard from "./PlaylistLinkCard";
import StationLinkCard from "./StationLinkCard";
import RoomLinkCard from "./RoomLinkCard";
import ChannelLinkCard from "./ChannelLinkCard";
const PhotoEditor = lazy(() => import("@/components/PhotoEditor"));
const EmojiPanel = lazy(() => import("@/components/chat/EmojiPanel"));
const StickerPicker = lazy(() => import("@/components/chat/StickerPicker"));
import { saveFileToDevice } from "@/lib/saveFile";
import ProfileLinkCard from "./ProfileLinkCard";
import { currentTrack, playerState, playQueue, toggle as togglePlay, usePlayer, type Track } from "@/lib/player";
import SoundPickerSheet from "@/components/SoundPicker";
import { compressImage } from "@/lib/compressImage";
import { readPosts, writePosts } from "@/lib/messageCache";
import { FEED_READY_EVENT } from "@/lib/navAnim";
import { SHARE_PENDING_EVENT, takePendingShare, type SharedPayload } from "@/lib/shareInbox";
import { readCache, writeCache } from "@/lib/session-cache";
import { scriptLang } from "@/lib/textLang";
import { MAX_VOICE_SECONDS, useMediaRecorder, type RecordKind, type VoiceRecording } from "@/hooks/use-media-recorder";
import { ZoomControl, LivePreview, GlassTriangle, VideoNoteShapeIcon, MessageFile, MessageAudioFile, AudioAddAll, MessageVideoFile, VideoNote, MediaSkeleton, AlbumMosaic, postMediaBox, AttachVideoPreview, isImageFile, isAudioFile, isVideoFile, dimsOf, Micro } from "@/components/chat/media";
import { nextVideoNoteShape, type VideoNoteShape } from "@/lib/videoNoteShape";
import CachedImg from "@/components/CachedImg";
import { isAnimatedFile } from "@/lib/animMedia";
import WallpaperSheet from "./WallpaperSheet";
import { effectiveWallpaper, WallpaperLayer } from "./ChatWallpaper";
import { canEnableAdult } from "@/lib/device";
import { useMint, MintIcon } from "@/themes/mint";
import { useGlassHeight } from "@/themes/mint/glass";

interface Channel {
  id: string; name: string; username?: string | null; description?: string;
  avatar_url?: string | null; subscribers_count?: number; sign_posts?: boolean;
  /** Комментарии к постам (у Стены всегда включены). */
  comments_enabled?: boolean;
  my_role?: "owner" | "admin" | "subscriber" | null; creator?: string | null;
  /** Зеркало Telegram-канала: @канал там и состояние подключения. */
  tg_username?: string | null; tg_state?: "" | "pending" | "active" | "error";
  /** Звук уведомлений канала: с ним подписчики слышат новые посты. */
  notify_sound?: NotificationSoundInfo | null;
  /** Я выключил уведомления этого канала. */
  muted?: boolean;
  admins?: { id: string; username: string; role: string; is_bot?: boolean }[];
}

interface Post {
  id: string; content?: string; created_at: string; file_url?: string; file_name?: string | null; poster_url?: string | null; file_preview?: string | null;
  file_width?: number | null; file_height?: number | null; album_id?: string | null;
  video_url?: string; video_duration?: number | null; video_mirror?: boolean; video_flip?: boolean; video_parallelogram?: boolean;
  download_only?: boolean; sender?: { id: string; username: string; avatar_url?: string | null };
  /** Репост из канала (Стена): по тапу на отправителя открывается канал. */
  forwarded_chat?: { id: string; name: string; username?: string | null; avatar_url?: string | null } | null;
  forwarded_title?: string;
  /** Стена: отметка «Контент 4+» и «скрыт админом». */
  wall_safe?: boolean; wall_hidden?: boolean;
  /** Переводы текста по языкам (chat/translate.py): {"en": "...", "ko": "..."}. */
  translations?: Record<string, string> | null;
  reactions?: ReactionSummary[]; reactions_total?: number;
  comments_count?: number; views_count?: number;
  /** Опрос (Стена): вопрос — content. */
  poll?: PollInfo | null;
  action?: ChatActionInfo | null;
  action_target?: { id: string; username: string } | null;
  sticker?: { id: string; file_url: string; emoji?: string } | null;
  effect?: string | null;
  is_edited?: boolean;
  sound?: { name: string } | null;
  /** Клиентские поля: пост показан до ответа сервера, _progress — загрузка вложения (100 — ждём сервер).
   *  _failed + _retry — не ушло: пост остаётся с «Повторить»/«Удалить», снятое не теряется. */
  _pending?: boolean; _progress?: number | null; _failed?: boolean; _retry?: () => void;
  /** Ключ рендера временной карточки: переживает замену на настоящий пост,
   *  чтобы React не пересоздавал карточку (см. addPending.confirm). */
  _key?: string;
}


/** Поле ввода растёт под текст (до max px) и сжимается обратно после
 *  отправки; лента, прижатая к низу, остаётся прижатой. */
function useAutoGrow(ref: RefObject<HTMLTextAreaElement>, value: string, max: number, feed?: RefObject<HTMLElement>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const f = feed?.current;
    const atBottom = !!f && f.scrollHeight - f.scrollTop - f.clientHeight < 24;
    if (!value) {
      el.style.height = "";
    } else {
      el.style.height = "auto";
      // border-box: к высоте содержимого добавляем рамку, иначе появится прокрутка.
      el.style.height = `${Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, max)}px`;
    }
    if (atBottom && f) f.scrollTop = f.scrollHeight;
  }, [ref, value, max, feed]);
}

const fmtTime = (iso: string) => timeOf(iso, getLang());

/** Медиа поста — теми же компонентами, что и в переписке: video_url — это
 *  видео-«треугольник», file_url — картинка, видеофайл или файл строкой
 *  (download_only — всегда строкой, даже если это картинка). */
const PostImage = ({ raw, thumb, dims, preview, onOpen }: { raw: string; thumb?: string | null; dims?: { w: number; h: number } | null; preview?: string | null; onOpen?: (url: string) => void }) => {
  // Подпись и загрузка — строго когда пост рядом с видимой частью ленты (use-near-view):
  // обход near через seen монтировал и синхронно декодировал (decoding="sync") сразу 50+
  // полноразмерных 12-МП фото при возврате на Стену из Профиля, намертво вешая WebKit на 10+ с (баг 7f54836c).
  const [nearRef, near] = useNearView();
  const seen = mediaSeen(raw);
  const { src: url, retryKey, retrying, failed, handleError, retryNow } = useResilientImageUrl(raw, thumb, near);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setLoaded(false);
  }, [raw]);
  const style = postMediaBox(dims, 160);
  return (
    <div ref={nearRef} className="mt-2 relative w-full rounded-md overflow-hidden bg-black/20" style={style}>
      {/* Для уже виденных в этой сессии фото не мигаем пульсирующим скелетоном, пока WebKit за пару мс декодирует из кэша. */}
      {!loaded && !failed && (preview ? <Micro src={preview} /> : !seen ? <MediaSkeleton className="absolute inset-0" /> : null)}
      {near && url && !retrying && !failed && (
        <img key={retryKey} src={url} alt="" loading="lazy" decoding="async"
          onLoad={() => { setLoaded(true); markMediaSeen(raw); }} onClick={() => onOpen?.(url)}
          onError={() => { setLoaded(false); handleError(); }}
          style={dims ? { width: dims.w, height: dims.h } : undefined}
          className={cn("absolute inset-0 m-auto max-w-full max-h-full object-contain cursor-zoom-in", !dims && "w-full h-full", seen ? "" : "transition-opacity duration-200", loaded ? "opacity-100" : "opacity-0")} />
      )}
      {failed && (
        <button type="button" onClick={retryNow} className="absolute inset-0 flex items-center justify-center bg-surface-2/80 text-subtle active:opacity-80" aria-label={tr("Повторить загрузку")}>
          <RotateCw className="w-5 h-5" />
        </button>
      )}
    </div>
  );
};

const PostMedia = ({ post, album, onOpenImage, onPlayAudio, onAddAudio }: {
  post: Post; album?: Post[]; onOpenImage?: (url: string, post: Post) => void; onPlayAudio?: (p: Post) => void;
  /** Треки поста — в плейлист (у каждого «+», у нескольких — ещё «все»). */
  onAddAudio?: (list: Post[]) => void;
}) => {
  const add = (list: Post[]) => (onAddAudio && !list.some((p) => p._pending) ? () => onAddAudio(list) : undefined);
  // Альбом одной публикации: картинки и видео — сеткой, музыка и файлы —
  // строками под ней, всё в одном посте.
  if (album && album.length > 1) {
    const media = album.filter((p) => !p.download_only && (isImageFile(p.file_name, p.file_url) || isVideoFile(p.file_name, p.file_url)) && !isAudioFile(p.file_name, p.file_url));
    const audio = album.filter((p) => isAudioFile(p.file_name, p.file_url));
    const rest = album.filter((p) => !media.includes(p) && !audio.includes(p));
    return (
      <div className="mt-2 space-y-1.5">
        {media.length > 0 && (
        <AlbumMosaic
          items={media.map((p) => ({
            id: p.id,
            raw: p.file_url || "",
            name: p.file_name ?? null,
            dims: dimsOf(p.file_width, p.file_height),
            poster: p.poster_url ?? null,
            preview: p.file_preview ?? null,
            pending: p._pending,
            progress: p._progress ?? null,
            failed: p._failed,
          }))}
          onOpen={(url, name, id) => {
            const target = album.find((p) => p.id === id) || post;
            onOpenImage?.(url, target);
          }}
        />
        )}
        {audio.map((p) => (
          <MessageAudioFile key={p.id} raw={p.file_url as string} name={p.file_name || null}
            isOwn={false} onSave={(url, name) => void saveFileToDevice(url, name)} onPlay={() => onPlayAudio?.(p)} onAdd={add([p])} />
        ))}
        {audio.length > 1 && add(audio) && <AudioAddAll count={audio.length} onClick={add(audio)!} />}
        {rest.map((p) => (
          <MessageFile key={p.id} raw={p.file_url as string} name={p.file_name || null}
            isOwn={false} onSave={(url, name) => void saveFileToDevice(url, name)} />
        ))}
      </div>
    );
  }
  if (post.video_url) {
    return (
      <div className="mt-2">
        <VideoNote id={post.id} url={post.video_url} seconds={post.video_duration || 0} own={false} mirror={post.video_mirror} flip={post.video_flip} parallelogram={post.video_parallelogram} poster={post.poster_url} />
      </div>
    );
  }
  const vurl = (post as unknown as { voice_url?: string | null }).voice_url;
  if (vurl) {
    return (
      <div className="mt-2">
        <MessageAudioFile raw={vurl} name={tr("Голосовое сообщение")} isOwn={false} onSave={(url, name) => void saveFileToDevice(url, name)} onPlay={() => onPlayAudio?.(post)} onAdd={add([post])} />
      </div>
    );
  }
  if (post.sticker?.file_url) {
    return (
      <div className="mt-2">
        <StickerView url={post.sticker.file_url} alt={post.sticker.emoji || tr("Стикер")} className="w-40 h-40 object-contain" />
      </div>
    );
  }
  if (!post.file_url) return null;
  // Граффити (components/chat/Graffiti) — как стикер: без подложки и не во всю
  // ширину, иначе под прозрачным фоном видна серая заглушка картинки.
  if (post.file_url.includes("/stickers/graffiti/")) {
    return (
      <button type="button" onClick={() => onOpenImage?.(mediaUrl(post.file_url!), post)} className="mt-2 block" aria-label={tr("Граффити")}>
        <StickerView url={post.file_url} alt={tr("Граффити")} className="w-44 h-44 object-contain" />
      </button>
    );
  }
  if (!post.download_only && isImageFile(post.file_name, post.file_url)) return <PostImage raw={post.file_url} thumb={post.poster_url} dims={dimsOf(post.file_width, post.file_height)} preview={post.file_preview} onOpen={(url) => onOpenImage?.(url, post)} />;
  if (isAudioFile(post.file_name, post.file_url)) {
    return <div className="mt-2"><MessageAudioFile raw={post.file_url} name={post.file_name || null} isOwn={false} onSave={(url, name) => void saveFileToDevice(url, name)} onPlay={() => onPlayAudio?.(post)} onAdd={add([post])} /></div>;
  }
  if (!post.download_only && isVideoFile(post.file_name, post.file_url)) {
    return <div className="mt-2"><MessageVideoFile raw={post.file_url} dims={dimsOf(post.file_width, post.file_height)} poster={post.poster_url} post /></div>;
  }
  return (
    <div className="mt-2">
      <MessageFile raw={post.file_url} name={post.file_name || null} isOwn={false} onSave={(url, name) => void saveFileToDevice(url, name)} />
    </div>
  );
};

interface ChannelViewProps {
  channelId: string;
  userId: string;
  premium: boolean;
  onBack?: () => void;
  onDeleted?: () => void;
  /** Стена (chat/wall.py): общая лента, пишут все, свои правила видимости. */
  wall?: boolean;
  /** Открыть канал-источник репоста со Стены. */
  onOpenChannel?: (id: string, title?: string) => void;
  /** Состояние Стены изменилось (скрыли из списка) — родитель перечитает. */
  onWallChanged?: () => void;
  /** Экран сейчас на виду (вкладка Стены на телефоне живёт в слое и не размонтируется). */
  active?: boolean;
}

/** Низ экрана на вкладке Стены: под плавающим островом «Мяты» (см. .wall-tab-bottom). */
const fmtUntil = (iso: string | null) => iso ? new Date(iso).toLocaleString(getLang(), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : tr("навсегда");

/** Последняя лента каждого канала и Стены в памяти приложения: при возврате
 *  на вкладку рисуется сразу, сеть потом досинхронизирует (см. эффект загрузки). */
const postsMemo = new Map<string, { posts: Post[]; syncedAt: string | null; hasMore: boolean }>();

const ChannelView = ({ channelId, userId, premium, onBack, onDeleted, wall = false, onOpenChannel, onWallChanged, active = true }: ChannelViewProps) => {
  // «Мята»: стеклянная шапка с островком по центру (макет «Стена»), лента уходит под неё.
  const mint = useMint();
  const headRef = useRef<HTMLDivElement>(null);
  useGlassHeight(headRef, mint);
  // Где кончается шапка: под ней встаёт мини-плеер (--player-top, см. MiniPlayer).
  // Пишет только экран на виду и только на телефоне: иначе переменную держит
  // скрытый список чатов со своей высокой шапкой (поиск, фильтры), и на Стене
  // плеер висел посреди ленты, в 100 px под шапкой (баг-репорт 0866c100).
  const mobileLayout = useIsMobile();
  const mobile = mobileLayout === true;
  const mintM = mint && mobile;
  const mintDesktop = mint && !wall && mobileLayout === false;
  const desktopWall = mint && wall && mobileLayout === false && !onBack;
  const activeRef = useRef(active);
  activeRef.current = active;
  const rootRef = useRef<HTMLDivElement>(null);
  const composeRef = useRef<HTMLDivElement | null>(null);
  const [composeEl, setComposeEl] = useState<HTMLDivElement | null>(null);
  const setComposeNode = useCallback((el: HTMLDivElement | null) => { composeRef.current = el; setComposeEl(el); }, []);
  useEffect(() => {
    if (!active || !mobile) return;
    const set = () => {
      const b = headRef.current?.getBoundingClientRect().bottom;
      if (!b) return;
      const v = `${Math.round(b)}px`;
      if (document.documentElement.style.getPropertyValue("--player-top") !== v) document.documentElement.style.setProperty("--player-top", v);
    };
    set();
    const ro = typeof ResizeObserver !== "undefined" && headRef.current ? new ResizeObserver(set) : null;
    if (ro && headRef.current) ro.observe(headRef.current);
    window.addEventListener("resize", set);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", set);
      document.documentElement.style.removeProperty("--player-top");
      // Список чатов мерит свою шапку заново.
      window.dispatchEvent(new CustomEvent("hyax:player-top"));
    };
  }, [active, mobile, mint, channelId]);
  // Стена: бан, админ ли я, скрытые авторы — приходит с GET /wall/.
  // Состояние Стены — сразу из кэша сессии, сервер потом уточнит.
  const [wallState, setWallState] = useState<WallState | null>(() => (wall ? readCache<WallState>("wall") : null));
  const markWallSeenNow = useCallback(() => {
    void api.markWallSeen();
    const cached = readCache<WallState>("wall");
    if (cached && cached.new_count) {
      const next = { ...cached, new_count: 0 };
      writeCache("wall", next);
      window.dispatchEvent(new CustomEvent("hyax:wall", { detail: next }));
    }
    setWallState((prev) => (prev && prev.new_count ? { ...prev, new_count: 0 } : prev));
  }, []);
  useEffect(() => {
    if (wall && active) markWallSeenNow();
  }, [wall, active, markWallSeenNow]);
  useEffect(() => {
    if (!wall) return;
    const on = (e: Event) => setWallState((w) => (w ? { ...w, ban: (e as CustomEvent).detail || null } : w));
    window.addEventListener("hyax:wall-ban", on);
    return () => window.removeEventListener("hyax:wall-ban", on);
  }, [wall]);
  // «Контент 4+»: без отметки пост на Стене считается 18+.
  const [safe, setSafeState] = useState(() => { try { return localStorage.getItem("hyax:wall-safe") === "1"; } catch { return false; } });
  const setSafe = (v: boolean) => { setSafeState(v); try { localStorage.setItem("hyax:wall-safe", v ? "1" : "0"); } catch { /* приватный режим */ } };
  // Стена: новый пост пишется в шторке по «+», а не в строке снизу, как в канале.
  const [composeOpen, setComposeOpen] = useState(false);
  useEffect(() => {
    if (!desktopWall || !active) return;
    const open = () => { setComposeOpts(false); setComposeOpen(true); };
    window.addEventListener("hyax:desktop-new-post", open);
    return () => window.removeEventListener("hyax:desktop-new-post", open);
  }, [desktopWall, active]);
  const [composeOpts, setComposeOpts] = useState(false);
  const [profileFor, setProfileFor] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<Post | null>(null);
  // Стена: «Лента» (как было) или «Клипы» — посты с фото и видео во весь экран
  // (components/chat/WallClips). Выбор запоминается на устройстве.
  const [wallView, setWallView] = useState<"feed" | "clips">(() => {
    try { return localStorage.getItem("hyax:wall-view") === "clips" ? "clips" : "feed"; } catch { return "feed"; }
  });
  const clipsOn = !!wall && wallView === "clips";
  const [clipStart, setClipStart] = useState<string | null>(null);
  const clipAtRef = useRef<string | null>(null);
  const feedTopRef = useRef(0);
  // Музыка поста, для которой выбирают плейлист.
  const [playlistFor, setPlaylistFor] = useState<PickTrack[] | null>(null);
  const [repostFor, setRepostFor] = useState<Post | null>(null);
  const fetchPosts = useCallback((opts: { limit?: number; before?: string; since?: string }) =>
    wall ? api.getWallPosts(opts) : api.getChannelPosts(channelId, opts), [wall, channelId]);
  // Стена без «Показывать 18+»: посты без отметки «4+» (кроме своих) не
  // показываем и из кэша — сервер их уже не отдаёт, но в кэше они могли
  // остаться с тех пор, когда настройка была включена, а since-синхронизация
  // чужие «исчезновения» не приносит.
  const wallVisible = useCallback((p: Post) => {
    if (!wall) return true;
    const me = readCache<{ id?: string; allow_adult?: boolean }>("user");
    if (me?.allow_adult) return true;
    return !!p.wall_safe || p.sender?.id === userId;
  }, [wall, userId]);
  /** 403 с wall_ban: показываем плашку вместо композера. */
  const catchBan = (e: any) => {
    const ban = e?.body?.wall_ban;
    if (ban) { setWallState((w) => (w ? { ...w, ban } : w)); toast.error(tr("Вам запретили писать на Стену")); return true; }
    return false;
  };
  // Просмотр картинок канала: список всех картинок ленты и позиция в нём.
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; index: number } | null>(null);
  const openViewer = (postId: string) => {
    const items: ViewerItem[] = posts
      .filter((p) => p.file_url && !p.download_only && isImageFile(p.file_name, p.file_url))
      .map((p) => ({ raw: p.file_url as string, name: p.file_name || "image", messageId: p.id }));
    const index = Math.max(0, items.findIndex((x) => x.messageId === postId));
    if (items.length) setViewer({ items, index });
  };
  const [channel, setChannel] = useState<Channel | null>(null);
  const [posts, setPosts] = useState<Post[]>(() => postsMemo.get(channelId)?.posts ?? []);
  const blockedIds = useBlocked();
  const [reportPost, setReportPost] = useState<Post | null>(null);
  const postsRef = useRef<Post[]>(posts);
  postsRef.current = posts;
  // Обои канала: полные данные чата (общие и мои), перечитываем по событию
  // hyax:wallpaper — сокет шлёт его, когда обои сменили.
  const [wpInfo, setWpInfo] = useState<Chat | null>(null);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const loadWallpaper = useCallback(() => {
    if (wall || !channelId) return;
    api.getChat(channelId).then((c) => { if (c?.id) setWpInfo(c); }).catch(() => {});
  }, [wall, channelId]);
  useEffect(() => {
    loadWallpaper();
    const on = (e: Event) => { if ((e as CustomEvent).detail?.chat_id === channelId) loadWallpaper(); };
    window.addEventListener("hyax:wallpaper", on);
    return () => window.removeEventListener("hyax:wallpaper", on);
  }, [loadWallpaper, channelId]);
  // Перевод постов Стены на мой язык: сам (галка в шторке «Стена») или по
  // пункту меню. Перевод хранится в посте на сервере — следующим читателям
  // того же языка он ничего не стоит.
  const myLang = getLang();
  const [forcedTr, setForcedTr] = useState<Set<string>>(() => new Set());
  const [origShown, setOrigShown] = useState<Set<string>>(() => new Set());
  const autoTr = wall && !!wallState?.translate && wallState?.translate_available !== false;
  const trAsked = useRef(new Set<string>());
  const translatePost = useCallback(async (p: Post, manual: boolean) => {
    trAsked.current.add(p.id);
    try {
      const upd = await api.translateMessage(p.id, myLang);
      setPosts((prev) => prev.map((x) => (x.id === p.id ? { ...x, translations: upd.translations } : x)));
      if (manual) {
        setForcedTr((s) => new Set(s).add(p.id));
        setOrigShown((s) => { const n = new Set(s); n.delete(p.id); return n; });
      }
    } catch (e) {
      if (manual) toast.error((e as Error)?.message || tr("Не удалось перевести"));
    }
  }, [myLang]);
  const toggleOrig = (id: string) => setOrigShown((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  /** Что показывать: перевод есть и включён (авто или вручную) и не просили оригинал. */
  const trState = (p: Post) => {
    const text = p.translations?.[myLang];
    const has = !!text && text !== p.content;
    const on = has && (autoTr || forcedTr.has(p.id));
    return { text, has, on, shown: on && !origShown.has(p.id) };
  };
  // Удаление поста — как сообщений в чате: пост сразу исчезает, пять секунд
  // висит «Отменить», и только потом уходит запрос. Пока висит — пост лишь
  // спрятан (hiddenIds), чтобы отмена вернула его на место без перезагрузки.
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [undoBar, setUndoBar] = useState<Post | null>(null);
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitDelete = (id: string) => {
    api.removeMessage(id, "all").catch(() => toast.error(tr("Не удалось удалить пост")));
    setPosts((prev) => prev.filter((p) => p.id !== id));
    setHiddenIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
  };
  const startDelete = (post: Post) => {
    if (deleteTimerRef.current) { clearTimeout(deleteTimerRef.current); deleteTimerRef.current = null; }
    if (undoBar) commitDelete(undoBar.id);
    setHiddenIds((prev) => new Set(prev).add(post.id));
    setUndoBar(post);
    deleteTimerRef.current = setTimeout(() => {
      commitDelete(post.id);
      setUndoBar(null);
      deleteTimerRef.current = null;
    }, 5000);
  };
  // Правка поста: на Стене — своего в первые сутки (WALL_EDIT_MS, как на сервере),
  // в канале — владелец и админы, без срока.
  const [editPost, setEditPost] = useState<Post | null>(null);
  const [editText, setEditText] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const saveEdit = async () => {
    const p = editPost;
    const body = editText.trim();
    if (!p || !body || editSaving) return;
    if (body === (p.content || "").trim()) { setEditPost(null); return; }
    setEditSaving(true);
    try {
      const r = await api.editMessage(p.id, body);
      setPosts((prev) => prev.map((x) => (x.id === p.id
        ? { ...x, content: r.content, is_edited: true, translations: r.translations, ...({ entities: r.entities } as object) }
        : x)));
      setEditPost(null);
    } catch (e) {
      toast.error((e as Error)?.message || tr("Не удалось изменить"));
    } finally {
      setEditSaving(false);
    }
  };
  const undoDelete = () => {
    if (deleteTimerRef.current) { clearTimeout(deleteTimerRef.current); deleteTimerRef.current = null; }
    if (undoBar) setHiddenIds((prev) => { const n = new Set(prev); n.delete(undoBar.id); return n; });
    setUndoBar(null);
  };
  // Ушли из канала с висящей «Отменить» — удаление отменяем, пост остаётся.
  // Раньше доводили до конца: человек задевал корзину на своём свежем посте,
  // плашку не замечал, уходил в чат — и пост пропадал молча (баг-репорт 0a8efbc7).
  useEffect(() => () => {
    if (deleteTimerRef.current) { clearTimeout(deleteTimerRef.current); deleteTimerRef.current = null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);
  const [loading, setLoading] = useState(!postsMemo.has(channelId));
  // Для какого канала сейчас posts: при смене канала этот эффект идёт раньше
  // эффекта загрузки и без проверки запомнил бы чужие посты под новым id.
  const postsForRef = useRef<string | null>(channelId);
  useEffect(() => {
    // Без черновиков отправки: их подтверждает только этот экземпляр экрана.
    // Ушли из канала посреди загрузки (или экран упал) — новый экземпляр взял
    // бы из памяти «отправляется 0%» навсегда, а настоящий альбом с сервера
    // прятался за ним как хвост («а в посте одно фото», баг-репорт 2a50a6c9).
    // Сервер пришлёт готовый пост сам при первой же сверке.
    const settled = posts.some((p) => p._pending || p._failed) ? posts.filter((p) => !p._pending && !p._failed) : posts;
    if (!loading && postsForRef.current === channelId) postsMemo.set(channelId, { posts: settled, syncedAt: syncedAtRef.current, hasMore: hasMoreRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts, loading, channelId]);
  const [text, setText] = useState("");
  const postTaRef = useRef<HTMLTextAreaElement>(null);
  const [channelSubs, setChannelSubs] = useState<{ id: string; username: string; avatar_url?: string | null; role: string }[]>([]);
  const [mentionHints, setMentionHints] = useState<{ id: string; username: string; avatar_url?: string | null }[]>([]);
  const mentionAtRef = useRef<{ start: number; end: number } | null>(null);

  const updatePostMentions = (val: string, caret: number | null) => {
    const close = () => { mentionAtRef.current = null; setMentionHints((prev) => (prev.length ? [] : prev)); };
    if (wall || !channelSubs.length || caret === null) return close();
    const m = /(^|\s)@([^\s@]{0,32})$/.exec(val.slice(0, caret));
    if (!m) return close();
    const q = m[2].toLowerCase();
    const people = channelSubs.filter((p) => p.id !== userId && p.username);
    const starts = people.filter((p) => p.username.toLowerCase().startsWith(q));
    const has = q ? people.filter((p) => !p.username.toLowerCase().startsWith(q) && p.username.toLowerCase().includes(q)) : [];
    const found = [...starts, ...has].slice(0, 8);
    if (!found.length) return close();
    mentionAtRef.current = { start: caret - m[2].length - 1, end: caret };
    setMentionHints(found);
  };

  const pickPostMention = (p: { username: string }) => {
    const at = mentionAtRef.current;
    if (!at) return;
    const insert = `@${p.username} `;
    const next = text.slice(0, at.start) + insert + text.slice(at.end);
    setText(next);
    mentionAtRef.current = null;
    setMentionHints([]);
    const pos = at.start + insert.length;
    requestAnimationFrame(() => {
      postTaRef.current?.focus();
      postTaRef.current?.setSelectionRange(pos, pos);
    });
  };
  const [sending, setSending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sounds, setSounds] = useState<NotificationSoundInfo[]>([]);
  const pickerRef = useRef<HTMLDivElement>(null);
  const [sound, setSound] = useState<NotificationSoundInfo | null>(null);
  const [playingSoundId, setPlayingSoundId] = useState<string | null>(null);
  const soundStopRef = useRef<(() => void) | null>(null);
  const stopSticker = () => {
    soundStopRef.current?.();
    soundStopRef.current = null;
    setPlayingSoundId(null);
  };
  const toggleSticker = async (msgId: string, url: string) => {
    if (playingSoundId === msgId) { stopSticker(); return; }
    stopSticker();
    setPlayingSoundId(msgId);
    const stop = await playSfx(mediaUrl(url), {
      volume: 0.9,
      tap: true,
      onEnded: () => { soundStopRef.current = null; setPlayingSoundId(null); },
    });
    soundStopRef.current = stop;
    setTimeout(() => {
      const handler = () => {
        stopSticker();
        document.removeEventListener("pointerdown", handler, true);
      };
      document.addEventListener("pointerdown", handler, true);
    }, 0);
  };
  useEffect(() => () => { soundStopRef.current?.(); }, []);
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.("[data-sticker-portal], [data-keep-panel]")) return;
      if (composeRef.current && !composeRef.current.contains(e.target as Node)) setPickerOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [pickerOpen]);
  const [infoOpen, setInfoOpen] = useState(false);
  const navigate = useNavigate();
  const [commentsFor, setCommentsFor] = useState<Post | null>(null);
  const [reactPickFor, setReactPickFor] = useState<string | null>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  // Поле поста в канале растёт под текст — до ~6 строк, дальше прокрутка.
  const composerRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(composerRef, text, 104, feedRef);
  // «Поделиться постом»: шторка с чатами (пересылка — весь альбом одним
  // пузырём, как в переписке) и большая кнопка наружу — ссылкой на пост.
  const [shareFor, setShareFor] = useState<Post | null>(null);

  /** Скопировать текст поста (меню «⋯» и долгое нажатие). */
  const copyPostText = async (post: Post) => {
    const text = (post.content || "").trim();
    if (!text) return;
    try { await writeClipboard(text); toast.success(tr("Скопировано")); }
    catch { toast.error(tr("Не удалось скопировать")); }
  };
  // Долгое нажатие пальцем по посту: на Стене — меню поста (там «Копировать
  // текст» и остальное), в канале — сразу копируем. Мышью — как и раньше,
  // выделение текста; движение пальца (прокрутка) отменяет.
  const pressRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const menuOpenedAtRef = useRef(0);
  const cancelPress = () => { if (pressRef.current) { window.clearTimeout(pressRef.current.timer); pressRef.current = null; } };
  const postPressDown = (e: React.PointerEvent, post: Post) => {
    if (e.pointerType === "mouse" || post._pending) return;
    cancelPress();
    const timer = window.setTimeout(() => {
      pressRef.current = null;
      if (Capacitor.isNativePlatform()) void import("@capacitor/haptics").then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light })).catch(() => {});
      // Палец ещё на экране: отпускание даст click по подложке меню и сразу
      // закроет его — первые полсекунды подложка такие клики пропускает.
      menuOpenedAtRef.current = Date.now();
      if (wall && post.sender) setMenuFor(post);
      else void copyPostText(post);
    }, 450);
    pressRef.current = { timer, x: e.clientX, y: e.clientY };
  };
  const postPressMove = (e: React.PointerEvent) => {
    const p = pressRef.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) cancelPress();
  };
  /** Пост (с альбомом целиком) — в отмеченные чаты, с комментарием перед ним. */
  const forwardPost = (post: Post, targets: ShareTarget[], comment: string) => {
    const list = post.album_id ? posts.filter((p) => p.album_id === post.album_id) : [post];
    const ids = list.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).map((p) => p.id);
    return sendToTargets(targets, comment,
      (chatId) => (ids.length === 1 ? api.forwardMessage(ids[0], chatId) : api.forwardMany(ids, chatId)),
      (tg) => (tg.kind === "saved" ? tr("Добавлено в избранное") : tr("Отправлено: {title}", { title: tg.title })));
  };
  const sharePostOutside = async (post: Post) => {
    if (!channel) return;
    const r = await sharePost(channel, post.id, post.content);
    if (r === "copied") toast.success(tr("Ссылка скопирована"));
    else if (r === "error") toast.error(tr("Не удалось поделиться"));
  };
  // Пришли по ссылке на пост (PublicChannel положил id в sessionStorage):
  // после загрузки ленты прокручиваем к нему и подсвечиваем.
  const openPostRef = useRef<string | null>(null);
  useEffect(() => {
    try {
      const id = sessionStorage.getItem("hyax:openPost");
      if (id) { openPostRef.current = id; sessionStorage.removeItem("hyax:openPost"); }
    } catch { /* приватный режим */ }
  }, [channelId]);
  useEffect(() => {
    const id = openPostRef.current;
    if (!id || !posts.some((p) => p.id === id)) return;
    openPostRef.current = null;
    setTimeout(() => {
      const el = feedRef.current?.querySelector<HTMLElement>(`[data-post-id="${id}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.classList.add("msg-flash");
      setTimeout(() => el.classList.remove("msg-flash"), 1200);
    }, 120);
  }, [posts]);

  // Вложение к посту: фото (сжимаем на месте), видео (пережмёт сервер) или
  // файл (как есть, строкой со скачиванием).
  const [attachOpen, setAttachOpen] = useState(false);
  // Обёртка кнопки-скрепки и её меню: тапы внутри неё меню не закрывают.
  const attachRef = useRef<HTMLDivElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  // Вложения поста: несколько фото/видео уходят альбомом, музыка играет
  // плеером, лишнее убирается крестиком до публикации.
  type AttachMode = "photo" | "video" | "audio" | "file";
  /** remote — файл уже на сервере (граффити из «Моих граффити»): не грузим заново. */
  interface Attach { id: string; file: File; mode: AttachMode; url: string; remote?: { file_url: string; width?: number; height?: number } }
  const [attachments, setAttachments] = useState<Attach[]>([]);
  // Опрос в посте Стены: null — обычный пост, иначе — варианты ответа
  // (вопрос — текст поста). Анонимность запоминается, как «4+».
  const [pollOpts, setPollOpts] = useState<string[] | null>(null);
  const [pollAnon, setPollAnonState] = useState(() => { try { return localStorage.getItem("hyax:poll-anon") !== "0"; } catch { return true; } });
  const setPollAnon = (v: boolean) => { setPollAnonState(v); try { localStorage.setItem("hyax:poll-anon", v ? "1" : "0"); } catch { /* приватный режим */ } };
  // Редактор фото (рисовалка, кадр, поворот) для вложения поста.
  const [editFor, setEditFor] = useState<Attach | null>(null);
  const applyEdit = (target: Attach, edited: File) => {
    const url = URL.createObjectURL(edited);
    setAttachments((prev) => prev.map((x) => x.id === target.id ? { ...x, file: edited, url } : x));
    URL.revokeObjectURL(target.url);
    setEditFor(null);
  };
  const dropAttachment = (id: string) => setAttachments((prev) => {
    const gone = prev.find((a) => a.id === id);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    return prev.filter((a) => a.id !== id);
  });
  // Пост с вложением встаёт в ленту сразу, из локального blob, с прогрессом
  // загрузки внутри — раньше до ответа сервера ничего не появлялось.
  const addPending = (post: Omit<Post, "id" | "created_at">) => {
    const id = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPosts((prev) => [...prev, { ...post, id, created_at: new Date().toISOString(), _pending: true }]);
    setTimeout(() => feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" }), 60);
    return {
      id,
      progress: (p: number | null) => setPosts((prev) => prev.map((x) => (x.id === id ? { ...x, _progress: p } : x))),
      drop: () => setPosts((prev) => prev.filter((x) => x.id !== id)),
      /** Сервер принял пост: временная карточка превращается в настоящий пост
       *  на том же месте. Раньше её никто не убирал — после перехода ленты на
       *  приращения (sync по since) она оставалась висеть с «публикация…»
       *  рядом с пришедшим постом, пока не перезайдёшь в канал. Если sync или
       *  сокет успели принести пост раньше — просто убираем карточку. */
      confirm: (real?: Post | null) => setPosts((prev) => {
        if (!real?.id || prev.some((x) => x.id === real.id)) return prev.filter((x) => x.id !== id);
        return prev.map((x) => (x.id === id ? { ...real, _key: id } : x));
      }),
      fail: (retry: () => void) => setPosts((prev) => prev.map((x) => (x.id === id ? { ...x, _failed: true, _progress: null, _retry: retry } : x))),
      restart: () => setPosts((prev) => prev.map((x) => (x.id === id ? { ...x, _failed: false, _progress: 0 } : x))),
    };
  };

  /** Загрузка + публикация видео-«треугольника»; при ошибке пост остаётся с повтором. */
  const publishNote = async (temp: ReturnType<typeof addPending>, file: File, seconds: number, mirror: boolean, shape: VideoNoteShape) => {
    try {
      temp.restart();
      const uploaded = await api.uploadFile(file, "note", (p) => temp.progress(p));
      temp.progress(100);
      const noteExtra = {
        ...(uploaded.poster_url ? { poster_url: uploaded.poster_url } : {}),
        ...(wall ? { wall_safe: safe } : {}),
      };
      temp.confirm(await api.sendMessageWithVideo(channelId, uploaded.file_url, seconds, mirror, undefined, shape, Object.keys(noteExtra).length ? noteExtra : undefined));
      await sync();
      setTimeout(() => feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" }), 60);
    } catch (e) {
      if (catchBan(e)) { temp.drop(); return; }
      toast.error(tr("Не удалось опубликовать видео — нажми «Повторить»"));
      temp.fail(() => void publishNote(temp, file, seconds, mirror, shape));
    }
  };
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  // Голосовые и видео-сообщения (как в ChatWindow, без Р.Ё.В.).
  const {
    recording,
    seconds: recSeconds,
    stream: recStream,
    zoom: recZoom,
    facing: recFacing,
    canSwitch: canSwitchCam,
    switchCamera,
    start: startRec,
    stop: stopRec,
  } = useMediaRecorder();
  const [recordKind, setRecordKind] = useState<RecordKind>("audio");
  const [recExpanded, setRecExpandedState] = useState(false);
  const recExpandedRef = useRef(false);
  const fieldAnimRef = useRef(false);
  const setRecExpanded = (v: boolean) => { recExpandedRef.current = v; if (v) fieldAnimRef.current = true; setRecExpandedState(v); };
  const [recClosing, setRecClosing] = useState(false);
  const recCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeKindRef = useRef<RecordKind>("audio");
  const pressFromPanelRef = useRef(false);
  const collapseRec = () => {
    setRecordKind("audio"); activeKindRef.current = "audio";
    if (!recExpandedRef.current || recCloseTimerRef.current) return;
    setRecClosing(true);
    recCloseTimerRef.current = setTimeout(() => {
      recCloseTimerRef.current = null;
      setRecClosing(false);
      setRecExpanded(false);
    }, 250);
  };
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [noteShape, setNoteShape] = useState<VideoNoteShape>(() => premium ? "parallelogram" : "up");
  const noteShapeRef = useRef<VideoNoteShape>(noteShape);
  const shapeTouched = useRef(false);
  useEffect(() => {
    if (!shapeTouched.current) { const next = premium ? "parallelogram" : "up"; noteShapeRef.current = next; setNoteShape(next); }
  }, [premium]);
  const toggleNoteFlip = () => {
    const next = nextVideoNoteShape(noteShapeRef.current, premium);
    shapeTouched.current = true;
    noteShapeRef.current = next;
    setNoteShape(next);
    recHaptic(false);
  };
  const holdStartRef = useRef<{ x: number; y: number } | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedRef = useRef(false);
  const startingRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const [cancelArmed, setCancelArmed] = useState(false);
  const cancelArmedRef = useRef(false);
  const [recPhase, setRecPhase] = useState<"idle" | "starting" | "finishing">("idle");
  const videoRecShown = !wall && recordKind === "video" && (recording || recPhase === "starting");
  const recStageRef = useRef<HTMLDivElement>(null);
  const [recSize, setRecSize] = useState(240);
  useLayoutEffect(() => {
    const el = recStageRef.current;
    if (!videoRecShown || !el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const h = el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
      const w = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      setRecSize(Math.round(Math.max(140, Math.min(320, w * 0.78, h - 64))));
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [videoRecShown]);
  const [recPressed, setRecPressed] = useState(false);
  const [recLocked, setRecLocked] = useState(false);
  const [lockProgress, setLockProgress] = useState(0);
  const recLockedRef = useRef(false);
  const lockGestureRef = useRef(false);
  useEffect(() => () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    if (recCloseTimerRef.current) clearTimeout(recCloseTimerRef.current);
  }, []);

  const hideKeyboard = () => { (document.activeElement as HTMLElement | null)?.blur?.(); };
  const pauseVoicePlayback = () => {
    const t = currentTrack();
    if (t?.kind === "voice" && playerState().playing) void togglePlay();
  };
  const HOLD_MS = 220;
  const recHaptic = (heavy: boolean) => {
    if (!Capacitor.isNativePlatform()) return;
    import("@capacitor/haptics")
      .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: heavy ? ImpactStyle.Medium : ImpactStyle.Light }))
      .catch(() => {});
  };
  const processRecording = async (result: VoiceRecording | null) => {
    if (!result) return;
    if (result.kind === "audio") {
      setSending(true);
      try {
        const uploaded = await api.uploadVoice(result.file);
        await api.sendMessageWithVoice(channelId, uploaded.file_url, result.seconds);
        await sync();
        setTimeout(() => feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" }), 60);
      } catch (e) {
        if (!catchBan(e)) toast.error(tr("Не удалось отправить голосовое"));
      } finally {
        setSending(false);
      }
      return;
    }
    const mirror = result.mirror ?? facing === "user";
    const shape = noteShapeRef.current;
    const temp = addPending({
      video_url: URL.createObjectURL(result.file),
      video_duration: result.seconds,
      video_mirror: mirror,
      video_flip: shape === "down",
      video_parallelogram: shape === "parallelogram",
      _progress: 0,
    });
    setSending(true);
    try {
      await publishNote(temp, result.file, result.seconds, mirror, shape);
    } finally {
      setSending(false);
    }
  };
  const startNow = async (kind: RecordKind) => {
    startingRef.current = true;
    setRecPhase("starting");
    recHaptic(false);
    const ok = await startRec(kind, facing, (auto) => {
      startedRef.current = false;
      recLockedRef.current = false; setRecLocked(false); lockGestureRef.current = false;
      cancelArmedRef.current = false; setCancelArmed(false);
      setRecPhase("idle");
      if (auto) recHaptic(false);
      void processRecording(auto).then(collapseRec);
    }, () => {
      startedRef.current = false;
      recLockedRef.current = false;
      setRecLocked(false);
      setRecPhase("finishing");
    });
    startingRef.current = false;
    if (!ok) {
      recLockedRef.current = false; setRecLocked(false); lockGestureRef.current = false; setLockProgress(0);
      setRecPhase("idle");
      toast.error(kind === "video" ? tr("Нет доступа к камере") : tr("Нет доступа к микрофону"));
      return;
    }
    startedRef.current = true;
    pauseVoicePlayback();
    if (stopRequestedRef.current) {
      startedRef.current = false;
      const cancel = cancelArmedRef.current;
      const result = await stopRec(cancel);
      setRecPhase("idle");
      if (!result && !cancel) toast(tr("Удерживайте кнопку, пока идёт запись"));
      await processRecording(result);
      collapseRec();
      return;
    }
    setRecPhase("idle");
    recHaptic(true);
  };
  const startHandsFree = async () => {
    if (sending || recLockedRef.current || startingRef.current || startedRef.current) return;
    activeKindRef.current = "audio"; pressFromPanelRef.current = true; setRecordKind("audio");
    stopRequestedRef.current = false;
    cancelArmedRef.current = false; setCancelArmed(false);
    recLockedRef.current = true; setRecLocked(true); lockGestureRef.current = false; setLockProgress(1);
    await startNow("audio");
    if (!startedRef.current) { recLockedRef.current = false; setRecLocked(false); setLockProgress(0); }
  };
  const beginRecording = (e: React.PointerEvent, kind: RecordKind = "audio", fromPanel = false) => {
    if (sending) return;
    if (recLockedRef.current) { setRecPressed(true); return; }
    activeKindRef.current = kind;
    pressFromPanelRef.current = fromPanel;
    if (kind !== recordKind) setRecordKind(kind);
    setRecPressed(true);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    holdStartRef.current = { x: e.clientX, y: e.clientY };
    cancelArmedRef.current = false;
    setCancelArmed(false);
    startedRef.current = false;
    stopRequestedRef.current = false;
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(() => { void startNow(kind); }, HOLD_MS);
  };
  const moveRecording = (e: React.PointerEvent) => {
    const from = holdStartRef.current;
    if (!from || recLockedRef.current) return;
    const up = from.y - e.clientY;
    const live = startedRef.current || startingRef.current;
    if (live) setLockProgress(Math.max(0, Math.min(1, up / 70)));
    if (up > 70 && live) {
      recLockedRef.current = true; setRecLocked(true); lockGestureRef.current = true;
      setLockProgress(1);
      cancelArmedRef.current = false; setCancelArmed(false);
      recHaptic(true);
      return;
    }
    const armed = from.x - e.clientX > 70;
    cancelArmedRef.current = armed;
    setCancelArmed(armed);
  };
  const finishLocked = async (cancel: boolean) => {
    if (!recLockedRef.current) return;
    recLockedRef.current = false; setRecLocked(false); lockGestureRef.current = false;
    setLockProgress(0);
    if (startingRef.current && !startedRef.current) {
      stopRequestedRef.current = true;
      cancelArmedRef.current = cancel; setCancelArmed(false);
      setRecPhase("finishing");
      return;
    }
    startedRef.current = false;
    cancelArmedRef.current = false; setCancelArmed(false);
    if (!cancel) setRecPhase("finishing");
    const result = await stopRec(cancel);
    setRecPhase("idle");
    if (!cancel) recHaptic(false);
    await processRecording(result);
    collapseRec();
  };
  const finishRecording = async (forceCancel = false) => {
    setRecPressed(false);
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (recLockedRef.current) {
      holdStartRef.current = null;
      if (lockGestureRef.current) { lockGestureRef.current = false; return; }
      if (!forceCancel) await finishLocked(false);
      return;
    }
    setLockProgress(0);
    const cancel = forceCancel || cancelArmedRef.current;
    holdStartRef.current = null;
    if (startingRef.current && !startedRef.current) {
      stopRequestedRef.current = true;
      if (forceCancel) cancelArmedRef.current = true;
      setRecPhase("finishing");
      return;
    }
    if (!startedRef.current) {
      cancelArmedRef.current = false;
      setCancelArmed(false);
      if (!forceCancel) {
        if (pressFromPanelRef.current) toast(tr("Удерживайте кнопку"));
        else { hideKeyboard(); setRecExpanded(true); recHaptic(false); }
      }
      return;
    }
    startedRef.current = false;
    cancelArmedRef.current = false;
    setCancelArmed(false);
    if (!cancel) setRecPhase("finishing");
    const result = await stopRec(cancel);
    setRecPhase("idle");
    if (!cancel) recHaptic(false);
    await processRecording(result);
    collapseRec();
  };
  const lockIndicator = (recLocked || (recording && recPhase === "idle")) ? (
    <span
      className="pointer-events-none absolute left-1/2 bottom-full flex flex-col items-center gap-1"
      style={{
        transform: `translate(-50%, ${-(14 + (recLocked ? 1 : lockProgress) * 28)}px)`,
        transition: lockProgress === 0 || recLocked ? "transform 180ms ease-out" : "none",
      }}
      aria-hidden
    >
      {!recLocked && <ChevronUp className="w-4 h-4 text-muted-foreground" style={{ opacity: 1 - lockProgress }} />}
      <span className={cn(
        "w-9 h-9 rounded-full flex items-center justify-center shadow-md border",
        recLocked ? "bg-primary text-primary-foreground border-primary lock-pop" : "bg-surface-2 text-foreground border-border",
      )}>
        {recLocked ? <Lock className="w-4 h-4" /> : <LockOpen className="w-4 h-4" style={{ transform: `rotate(${-lockProgress * 12}deg)` }} />}
      </span>
    </span>
  ) : null;
  const recN = 3;
  const recItemStyle = (r: number) => ({
    "--rec-dx": `${r * 64}px`,
    "--rec-delay": `${r * 35}ms`,
    "--rec-delay-out": `${(recN - 1 - r) * 20}ms`,
  } as React.CSSProperties);
  const recButton = (kind: RecordKind, main = false) => {
    const mine = recordKind === kind;
    const busy = mine && (recording || recPhase !== "idle");
    return (
      <button
        type="button"
        onPointerDown={(e) => beginRecording(e, kind, !main)}
        onPointerMove={moveRecording}
        onPointerUp={() => finishRecording()}
        onPointerCancel={() => finishRecording(true)}
        disabled={sending || (recLocked && !mine)}
        style={{ touchAction: "none" }}
        className={cn(
          "ui-compose-btn h-11 w-11 shrink-0 rounded-md flex items-center justify-center transition-[color,background-color,transform] duration-150 disabled:opacity-50",
          recPressed && mine && "scale-90",
          busy ? "bg-foreground text-background" : "bg-primary md:bg-primary-deep text-primary-foreground"
        )}
        aria-label={kind === "video" ? (noteShape === "parallelogram" ? tr("Записать параллелограмм") : tr("Записать треугольник")) : tr("Записать голосовое")}
        title={main ? tr("Голосовое: держите — запись, тап — видео")
          : kind === "video" ? (noteShape === "parallelogram" ? tr("Параллелограмм: держите — запись") : tr("Треугольник: держите — запись"))
          : tr("Голосовое: держите — запись")}
      >
        {sending && main ? <Loader2 className="w-5 h-5 animate-spin" />
          : recLocked && mine ? (mintM ? <MintIcon name="send" size={[10, 18]} className="ml-[2px]" /> : <Send className="w-5 h-5" />)
          : kind === "video" ? (mintM ? <MintIcon name="camera" size={[22, 17]} /> : <Video className="w-5 h-5" />)
          : mintM ? <MintIcon name="mic" size={[16, 23]} /> : <Mic className="w-5 h-5" />}
      </button>
    );
  };

  // Граффити в пост — картинкой: PNG как есть, без сжатия в JPEG (иначе
  // прозрачный фон станет чёрным). Сам рисунок уже лежит в «Моих граффити».
  const [graffitiOpen, setGraffitiOpen] = useState(false);
  const attachGraffiti = async (g: GraffitiSticker) => {
    setGraffitiOpen(false);
    const url = mediaUrl(g.file_url);
    // Размеры — для раскладки поста; картинку не скачиваем (файл уже на сервере).
    const size = await new Promise<{ width?: number; height?: number }>((done) => {
      const img = new Image();
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => done({});
      img.src = url;
    });
    const file = new File([], "graffiti.png", { type: "image/png" });
    setAttachments((prev) => [...prev, { id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, file, mode: "photo", url, remote: { file_url: g.file_url, ...size } }]);
  };
  const pick = async (e: React.ChangeEvent<HTMLInputElement>, mode: AttachMode) => {
    const list = Array.from(e.target.files || []);
    e.target.value = "";
    await acceptFiles(list, mode);
  };
  const acceptFiles = async (list: File[], mode?: AttachMode) => {
    for (const f of list) await acceptFile(f, mode);
  };
  /** Файл из меню, перетаскивания или буфера; режим — из MIME, если не задан. Лимита нет. */
  const acceptFile = async (file: File, mode?: AttachMode) => {
    mode = mode ?? (file.type.startsWith("image/") ? "photo"
      : file.type.startsWith("video/") ? "video"
      : file.type.startsWith("audio/") ? "audio" : "file");
    const prepared = mode === "photo" ? await compressImage(file) : file;
    setAttachments((prev) => [...prev, { id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, file: prepared, mode, url: URL.createObjectURL(prepared) }]);
  };
  // Десктоп: перетащить файл в окно канала или вставить из буфера — только админу.
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes("Files");
  const onDragEnter = (e: React.DragEvent) => { if (!canPost || !hasFiles(e)) return; e.preventDefault(); dragDepthRef.current++; setDragOver(true); };
  const onDragOver = (e: React.DragEvent) => { if (!canPost || !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; };
  const onDragLeave = (e: React.DragEvent) => { if (!hasFiles(e)) return; dragDepthRef.current = Math.max(0, dragDepthRef.current - 1); if (!dragDepthRef.current) setDragOver(false); };
  const onDrop = (e: React.DragEvent) => {
    if (!canPost || !hasFiles(e)) return;
    e.preventDefault(); dragDepthRef.current = 0; setDragOver(false);
    void acceptFiles(Array.from(e.dataTransfer.files || []));
  };
  const onPasteFile = (e: React.ClipboardEvent) => {
    const list = Array.from(e.clipboardData?.files || []);
    if (list.length) {
      e.preventDefault();
      void acceptFiles(list);
      return;
    }
    const rich = extractRichLinkText(e.clipboardData);
    if (!rich) return;
    e.preventDefault();
    const el = e.target instanceof HTMLTextAreaElement ? e.target : composerRef.current;
    if (el) {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      setText(el.value.slice(0, start) + rich + el.value.slice(end));
      const caret = start + rich.length;
      requestAnimationFrame(() => {
        try { el.setSelectionRange(caret, caret); } catch { /* ignore */ }
      });
    } else {
      setText((cur) => (cur ? `${cur}\n${rich}` : rich));
    }
  };

  const isAdmin = channel?.my_role === "owner" || channel?.my_role === "admin";
  const wallAdmin = wall && !!wallState?.is_admin;
  const banned = wall && !!wallState?.ban;
  // Кто может писать: в канал — админы, на Стену — все, кроме забаненных.
  const canPost = wall ? !!wallState && !banned : isAdmin;

  const composeMeasureRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const cs = composeEl, host = rootRef.current;
    if (wall || !canPost || !(mintM || mintDesktop) || !cs || !host || typeof ResizeObserver === "undefined") {
      host?.style.removeProperty("--compose-h");
      return;
    }
    let last = -1;
    const set = () => {
      if (!activeRef.current) return;
      const nav = parseFloat(getComputedStyle(cs).marginBottom) || 0;
      const h = Math.round(cs.offsetHeight + nav) + (mintM ? 20 : 12);
      if (h === last) return;
      last = h;
      host.style.setProperty("--compose-h", `${h}px`);
    };
    set();
    composeMeasureRef.current = () => { last = -1; set(); };
    const ro = new ResizeObserver(set);
    ro.observe(cs, { box: "border-box" });
    const onKb = () => { setTimeout(set, 50); setTimeout(set, 400); };
    window.addEventListener("hyax:keyboard", onKb);
    window.addEventListener("hyax:nav-space", set);
    window.visualViewport?.addEventListener("resize", onKb);
    return () => {
      composeMeasureRef.current = null;
      ro.disconnect();
      host.style.removeProperty("--compose-h");
      window.removeEventListener("hyax:keyboard", onKb);
      window.removeEventListener("hyax:nav-space", set);
      window.visualViewport?.removeEventListener("resize", onKb);
    };
  }, [wall, canPost, mintM, mintDesktop, channelId, composeEl]);
  useLayoutEffect(() => {
    if (!active) return;
    if (!mintDesktop) composeMeasureRef.current?.();
    let raf2 = 0;
    const raf = requestAnimationFrame(() => { composeMeasureRef.current?.(); raf2 = requestAnimationFrame(() => composeMeasureRef.current?.()); });
    const t = setTimeout(() => composeMeasureRef.current?.(), 300);
    return () => { cancelAnimationFrame(raf); cancelAnimationFrame(raf2); clearTimeout(t); };
  }, [active, mintDesktop]);

  useEffect(() => {
    if (!canPost || wall || !channelId) { setChannelSubs([]); return; }
    api.getChannelSubscribers(channelId).then((r) => setChannelSubs(r.subscribers || [])).catch(() => {});
  }, [canPost, wall, channelId]);

  useEffect(() => {
    if (!canPost || wall) return;
    api.getNotificationSounds().then(setSounds).catch(() => {});
  }, [canPost, wall]);
  const subscribed = wall ? true : !!channel?.my_role;
  // Чужой канал: поля ввода нет — лента до низа экрана под подложкой
  // .channel-veil, как под стеклом шапки (раньше обрывалась резкой границей
  // над полосой под home-индикатор). С кнопкой «Подписаться» — над ней.
  const reader = !wall && !canPost;
  const readerBar = reader && !!channel && !subscribed;

  // Лента канала живёт по тем же правилам, что и переписка (см. messageCache):
  // при входе рисуем из IndexedDB, сеть догоняет приращением по since, старые
  // страницы подтягиваются при прокрутке вверх. Раньше каждый вход (и каждый
  // тик поллинга) тянул последние 50 постов целиком.
  const syncedAtRef = useRef<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const hasMoreRef = useRef(false);
  hasMoreRef.current = hasMore;
  const loadingOlderRef = useRef(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const scrollAdjustRef = useRef<{ height: number; top: number } | null>(null);
  const viewedRef = useRef<Set<string>>(new Set());

  /** Просмотр отмечаем один раз на пост за сессию (дедуп есть и на сервере). */
  const markViews = (list: Post[]) => {
    list.forEach((p) => {
      if (p._pending || viewedRef.current.has(p.id)) return;
      viewedRef.current.add(p.id);
      api.markPostView(p.id);
    });
  };

  /** Слияние с тем, что уже на экране: правки применяем, удалённые убираем,
   *  неподтверждённые (публикующиеся) посты не трогаем.
   *
   *  page — это страница ленты (не since-приращение): она истина для своего
   *  отрезка времени. Пост из кэша в этом отрезке, которого на странице нет,
   *  удалили или скрыли, пока приложение не смотрело: since-синхронизация о нём
   *  уже не скажет — она начинается после открытия (баг «удалённый пост всё
   *  равно виден»). */
  const applyPosts = (incoming: Post[], deleted: string[] = [], mode: "merge" | "prepend" = "merge",
                      page?: { hasMore: boolean; before?: string }) => {
    setPosts((prev) => {
      const gone = new Set(deleted);
      if (page) {
        const ids = new Set(incoming.map((p) => p.id));
        // Страница по возрастанию: первый — самый старый в ней; дальше старых нет — с начала ленты.
        const from = page.hasMore && incoming.length ? Date.parse(incoming[0].created_at) : -Infinity;
        const to = page.before ? Date.parse(page.before) : Infinity;
        for (const p of prev) {
          const t = Date.parse(p.created_at);
          if (!p._pending && !ids.has(p.id) && t >= from && t < to) gone.add(p.id);
        }
      }
      const byId = new Map(prev.filter((p) => !gone.has(p.id)).map((p) => [p.id, p]));
      for (const d of incoming) {
        const local = byId.get(d.id);
        byId.set(d.id, local ? { ...local, ...d, _pending: false } : d);
      }
      const merged = [...byId.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      if (mode === "merge" && JSON.stringify(merged) === JSON.stringify(prev)) return prev;
      return merged;
    });
    markViews(incoming);
  };

  /** Приращение с сервера; initial — первая страница, когда кэша нет. */
  const sync = useCallback(async (initial = false) => {
    try {
      const since = syncedAtRef.current;
      const r = await fetchPosts(since && !initial ? { since } : { limit: 50 });
      syncedAtRef.current = r.now;
      if (!since || initial) { setHasMore(r.has_more); hasMoreRef.current = r.has_more; }
      const isPage = !since || initial;
      if (r.posts.length || r.deleted.length || isPage) applyPosts(r.posts, r.deleted, "merge", isPage ? { hasMore: r.has_more } : undefined);
      // Первая страница покрывает только свежее, а since-синхронизация — лишь
      // то, что менялось после прошлой сверки: пост, удалённый давно и лежащий
      // в кэше ниже страницы, иначе живёт вечно, а его картинка без конца
      // «грузится» (баг-репорт c35445dd). Остальное из кэша сверяем отдельно.
      if (isPage) {
        const got = new Set(r.posts.map((p) => p.id));
        const stale = postsRef.current.filter((p) => !p._pending && !got.has(p.id)).map((p) => p.id);
        if (stale.length) {
          api.checkPosts(stale, wall ? null : channelId).then((gone) => { if (gone.length) applyPosts([], gone); }).catch(() => {});
        }
      }
      // У кого-то сменились ник или аватар — подписи у старых постов тоже.
      if (r.authors?.length) {
        const by = new Map(r.authors.map((a) => [a.id, a]));
        setPosts((prev) => prev.map((p) => (p.sender && by.has(p.sender.id) ? { ...p, sender: { ...p.sender, ...by.get(p.sender.id)! } } : p)));
      }
      setPosts((prev) => { void writePosts(channelId, prev, r.now, hasMoreRef.current); return prev; });
    } catch {
      /* сеть подождёт: на экране то, что уже есть */
    }
  }, [channelId, fetchPosts]);

  /** Страница старее первого загруженного — при прокрутке к верху ленты. */
  const loadOlder = async () => {
    if (loadingOlderRef.current || !hasMoreRef.current) return;
    const first = posts.find((p) => !p._pending);
    if (!first) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const r = await fetchPosts({ before: first.created_at, limit: 50 });
      const el = feedRef.current;
      if (el) scrollAdjustRef.current = { height: el.scrollHeight, top: el.scrollTop };
      setHasMore(r.has_more);
      hasMoreRef.current = r.has_more;
      applyPosts(r.posts, [], "prepend", { hasMore: r.has_more, before: first.created_at });
    } catch {
      /* ignore */
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  /** Очередь плеера — аудио-посты канала по порядку. */
  const playAudioFrom = (p: Post) => {
    const audios = posts.filter((x) => x.file_url && isAudioFile(x.file_name, x.file_url));
    const queue: Track[] = audios.map((x) => ({
      id: x.id,
      raw: x.file_url as string,
      title: (x.file_name || tr("Аудио")).replace(/\.[^.]+$/, ""),
      artist: x.sender?.username,
      source: "message" as const,
    }));
    void playQueue(queue, Math.max(0, audios.findIndex((x) => x.id === p.id)));
  };

  const onFeedScroll = () => {
    const el = feedRef.current;
    trackFeed();
    if (el && el.scrollTop < 160 && hasMoreRef.current && !loadingOlderRef.current) void loadOlder();
  };

  // Подгрузили страницу сверху — удерживаем на месте то, что было на экране.
  useLayoutEffect(() => {
    const a = scrollAdjustRef.current;
    const el = feedRef.current;
    if (!a || !el) return;
    scrollAdjustRef.current = null;
    el.scrollTop = a.top + (el.scrollHeight - a.height);
  }, [posts]);

  // Место в ленте (lib/feedPosition): вернулись — там же, где были; ниже
  // досмотренного — счётчик пропущенных на кнопке «вниз». На Стене эта
  // кнопка стоит вместо «+», пока лента не внизу.
  const posKey = wall ? "wall" : `channel:${channelId}`;
  const [atBottom, setAtBottom] = useState(true);
  const atBottomRef = useRef(true);
  const [missed, setMissed] = useState(0);
  const seenRef = useRef<string | null>(null);
  const saveTimer = useRef(0);
  const countMissed = (list: Post[], seenId: string | null) => {
    const i = seenId ? list.findIndex((p) => p.id === seenId) : -1;
    if (i < 0) return 0;
    return list.slice(i + 1).filter((p) => !p._pending && p.sender?.id !== userId).length;
  };
  const savePos = () => { const el = feedRef.current; if (el && postsRef.current.length) saveFeedPos(posKey, captureFeedPos(el, POST_ITEMS)); };
  /** После прокрутки: внизу ли, до какого поста досмотрено, сколько пропущено. */
  const trackFeed = () => {
    const el = feedRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (bottom !== atBottomRef.current) { atBottomRef.current = bottom; setAtBottom(bottom); }
    const list = postsRef.current;
    const last = bottom ? list[list.length - 1]?.id ?? null : lastVisibleId(el, POST_ITEMS);
    if (last && list.findIndex((p) => p.id === last) > list.findIndex((p) => p.id === seenRef.current)) seenRef.current = last;
    setMissed(bottom ? 0 : countMissed(list, seenRef.current));
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(savePos, 250);
  };
  const jumpDown = () => {
    const el = feedRef.current;
    if (!el) return;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > el.clientHeight * 3;
    el.scrollTo({ top: el.scrollHeight, behavior: far ? "auto" : "smooth" });
  };
  /** Вход в ленту: на запомненное место, если ушли не снизу, иначе — вниз. */
  // Лента встала — переход на телефоне может ехать (lib/navAnim, Chat.tsx).
  const feedReady = () => requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(FEED_READY_EVENT, { detail: { chatId: channelId } })));
  const openFeed = () => {
    window.setTimeout(feedReady, 70);
    const pos = readFeedPos(posKey);
    if (!pos || pos.bottom) { scrollFeedOnOpen(); return; }
    setTimeout(() => {
      const el = feedRef.current;
      if (!el) return;
      if (!restoreFeedPos(el, POST_ITEMS, pos)) { scrollFeedOnOpen(); return; }
      seenRef.current = pos.seen || pos.id || null;
      atBottomRef.current = false;
      setAtBottom(false);
      setMissed(countMissed(postsRef.current, seenRef.current));
    }, 60);
  };
  // Новые посты: внизу — остаёмся внизу (новое видно сразу), выше — растёт счётчик.
  useLayoutEffect(() => {
    const el = feedRef.current;
    if (!el || scrollAdjustRef.current) return;
    if (atBottomRef.current) {
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 2) el.scrollTop = el.scrollHeight;
      seenRef.current = posts[posts.length - 1]?.id ?? seenRef.current;
    } else {
      setMissed(countMissed(posts, seenRef.current));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts]);
  // Ушли из ленты (другая вкладка, другой канал) — место запоминаем. Layout-
  // эффект: его уборка идёт, пока лента ещё в документе (у обычного ref уже пуст).
  useLayoutEffect(() => () => { window.clearTimeout(saveTimer.current); savePos(); }, [posKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Лента из памяти (вернулись на вкладку) встаёт на место до первого кадра:
  // через таймер она на миг рисовалась с другой прокруткой — «верх Стены,
  // потом низ, потом нужное место» (баг-репорт 08f7f108). Высоты карточек
  // известны и без картинок (бокс по соотношению сторон), поэтому ждать нечего.
  const restoredSyncRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = feedRef.current;
    // Только когда в DOM уже эта лента (первый рендер взял её из памяти); при
    // смене канала без перемонтирования посты подставит эффект ниже.
    const memo = postsMemo.get(channelId);
    if (!el || !memo || memo.posts !== postsRef.current || !memo.posts.length) return;
    const pos = readFeedPos(posKey);
    if (pos && !pos.bottom && restoreFeedPos(el, POST_ITEMS, pos)) {
      seenRef.current = pos.seen || pos.id || null;
      atBottomRef.current = false;
      setAtBottom(false);
      setMissed(countMissed(postsRef.current, seenRef.current));
    } else {
      el.scrollTop = el.scrollHeight;
    }
    restoredSyncRef.current = channelId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);

  /** Вход в канал: встаём чуть выше низа и плавно доезжаем — как в чате. */
  const scrollFeedOnOpen = () => {
    setTimeout(() => {
      const el = feedRef.current;
      if (!el) return;
      const start = el.scrollHeight - el.clientHeight * 2.2;
      if (start < 240) { el.scrollTo({ top: el.scrollHeight }); return; }
      el.scrollTop = start;
      requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }));
    }, 60);
  };

  // Меню вложений закрывается тапом вне него. Тап по самому пункту меню
  // игнорируем: на телефоне pointerdown приходит раньше click, и если закрыть
  // меню уже на pointerdown, React уберёт кнопку до click — выбор файла так и
  // не откроется (ровно так и было на iOS).
  useEffect(() => {
    if (!attachOpen) return;
    const onDown = (e: PointerEvent) => {
      if (attachRef.current && attachRef.current.contains(e.target as Node)) return;
      // Меню вынесено в body (AnchoredMenu) — касание по нему тоже «внутри».
      if (attachMenuRef.current && attachMenuRef.current.contains(e.target as Node)) return;
      setAttachOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [attachOpen]);

  // «Поделиться → WYX» в уже открытый канал или Стену — по событию
  // (lib/shareInbox): эффект открытия ленты не повторится.
  const applySharedRef = useRef<(s: SharedPayload) => void>(() => {});
  applySharedRef.current = (s) => {
    if (s.text) setText(s.text);
    if (s.files.length) void acceptFiles(s.files);
    if (wall) { setComposeOpen(true); setComposeOpts(false); }
  };
  useEffect(() => {
    const on = () => { const s = takePendingShare(wall ? "wall" : channelId); if (s) applySharedRef.current(s); };
    window.addEventListener(SHARE_PENDING_EVENT, on);
    return () => window.removeEventListener(SHARE_PENDING_EVENT, on);
  }, [wall, channelId]);

  useEffect(() => {
    let alive = true;
    // Лента из памяти приложения — в первом же кадре (без паузы на IndexedDB и
    // «Загрузка…» при каждом переходе на вкладку, баг-репорт a95e3fb5).
    const memo = postsMemo.get(channelId);
    postsForRef.current = channelId;
    setLoading(!memo);
    setPosts(memo?.posts ?? []);
    setHasMore(memo?.hasMore ?? false);
    hasMoreRef.current = memo?.hasMore ?? false;
    syncedAtRef.current = memo?.syncedAt ?? null;
    viewedRef.current = new Set();
    // «Поделиться → WYX»: в канал — в строку композера, на Стену — в шторку поста.
    const shared = takePendingShare(wall ? "wall" : channelId);
    if (shared) setTimeout(() => applySharedRef.current(shared), 0);
    (async () => {
      const cached = memo ? null : await readPosts(channelId);
      if (!alive) return;
      // Запись в кэше есть — рисуем сразу, даже пустую ленту: иначе при каждом
      // переходе на вкладку мелькала «Загрузка…», пока сервер не ответит.
      const fromCache = !!memo || !!cached;
      if (memo) { if (restoredSyncRef.current !== channelId) openFeed(); else feedReady(); }
      else if (cached) {
        syncedAtRef.current = cached!.syncedAt;
        setHasMore(cached!.hasMore);
        hasMoreRef.current = cached!.hasMore;
        setPosts((cached!.messages as Post[]).filter(wallVisible));
        setLoading(false);
        openFeed();
      }
      try {
        if (wall) {
          const cachedWall = readCache<WallState>("wall");
          if (cachedWall && alive) setChannel({ id: cachedWall.id, name: cachedWall.name || "Стена", sign_posts: true, my_role: "subscriber" });
          const w = await api.getWall();
          if (alive) {
            const nextW = active ? { ...w, new_count: 0 } : w;
            setWallState(nextW);
            writeCache("wall", nextW);
            window.dispatchEvent(new CustomEvent("hyax:wall", { detail: nextW }));
            setChannel({ id: w.id, name: w.name || "Стена", sign_posts: true, my_role: "subscriber" });
            if (active) void api.markWallSeen();
          }
        } else {
          const ch = await api.getChannel(channelId);
          if (alive) setChannel(ch);
        }
      } catch {
        /* канал мог быть удалён */
      }
      // Первая страница целиком, даже когда кэш есть: since-синхронизация
      // приносит только посты с новым updated_at, а счётчики, посчитанные до
      // того, как реакции и комментарии стали двигать updated_at, иначе
      // оставались бы нулями навсегда (баг «0 комментариев, внутри один»).
      await sync(true);
      if (!alive) return;
      setLoading(false);
      if (!fromCache) openFeed();
    })();
    // Лёгкий поллинг: с since он почти ничего не стоит.
    // Опрос чаще: сервер двигает updated_at поста при реакции и комментарии,
    // так счётчики у всех обновляются «вживую» без сокета.
    const t = setInterval(() => { void sync(); }, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [channelId, sync, wall]);

  const insertComposerEmoji = (emoji: string) => {
    const ta = composerRef.current;
    const s0 = ta?.selectionStart ?? text.length;
    const e0 = ta?.selectionEnd ?? text.length;
    setText((prev) => prev.slice(0, s0) + emoji + prev.slice(e0));
    if (!isTouchDevice()) {
      const pos = s0 + emoji.length;
      requestAnimationFrame(() => { ta?.focus(); ta?.setSelectionRange(pos, pos); });
    }
  };

  const sendStickerPost = async (sticker: { id: string; file_url: string; emoji?: string }, effect?: MessageEffectKind) => {
    if (!channelId || sending) return;
    setSending(true);
    try {
      await api.sendMessageWithSticker(channelId, sticker.id, sound?.id, undefined, effect);
      setSound(null);
      await sync();
      setTimeout(() => feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" }), 60);
    } catch (e: any) {
      if (!catchBan(e)) toast.error(e?.message || tr("Не удалось отправить стикер"));
    } finally {
      setSending(false);
    }
  };

  const sendActionPost = async (action: ChatActionInfo) => {
    if (!channelId || sending) return;
    setSending(true);
    try {
      await api.sendAction(channelId, action.id);
      await sync();
      setTimeout(() => feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" }), 60);
    } catch (e: any) {
      if (!catchBan(e)) toast.error(e?.message || tr("Не удалось отправить действие"));
    } finally {
      setSending(false);
    }
  };

  // Редактор вариантов опроса — общий для шторки Стены и нижней панели канала.
  const pollEditor = pollOpts && (
<div className="rounded-lg bg-surface-2 border border-border p-3 space-y-2">
                        <div className="flex items-center gap-2">
                          <ListChecks className="w-4 h-4 text-primary" />
                          <span className="flex-1 text-small font-semibold">{tr("Варианты ответа")}</span>
                          <button type="button" onClick={() => setPollOpts(null)} disabled={sending} className="text-caption text-subtle underline underline-offset-2">{tr("Убрать опрос")}</button>
                        </div>
                        {pollOpts.map((v, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <input
                              value={v}
                              maxLength={100}
                              disabled={sending}
                              onChange={(e) => setPollOpts((prev) => prev && prev.map((x, j) => (j === i ? e.target.value : x)))}
                              placeholder={tr("Вариант {n}", { n: i + 1 })}
                              className="flex-1 min-w-0 h-10 bg-surface-1 border border-border rounded-md px-3 text-body outline-none focus:border-amber"
                            />
                            {pollOpts.length > 2 && (
                              <button type="button" onClick={() => setPollOpts((prev) => prev && prev.filter((_, j) => j !== i))} disabled={sending}
                                className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-subtle" aria-label={tr("Убрать вариант")}>
                                <X className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        ))}
                        {pollOpts.length < 10 && (
                          <button type="button" onClick={() => setPollOpts((prev) => prev && [...prev, ""])} disabled={sending}
                            className="flex items-center gap-1.5 text-small text-primary font-medium">
                            <Plus className="w-4 h-4" /> {tr("Добавить вариант")}
                          </button>
                        )}
                        <label className="flex items-start gap-2 text-caption text-subtle pt-1">
                          <input type="checkbox" className="w-4 h-4 mt-0.5 accent-primary" checked={pollAnon} onChange={(e) => setPollAnon(e.target.checked)} />
                          <span><b className="text-foreground">{tr("Анонимный опрос")}</b> — {pollAnon ? tr("никто не узнает, кто как проголосовал.") : tr("выключено: проголосовавшие и автор увидят, кто что выбрал.")}</span>
                        </label>
                      </div>
  );
  const publish = async () => {
    const body = text.trim();
    // Пост может быть и одним звуком — без текста и вложений.
    if ((!body && !attachments.length && !sound) || sending) return;
    // Опрос: вопрос — текст поста, вариантов — хотя бы два разных.
    const opts = pollOpts;
    const poll = opts ? { options: opts.map((o) => o.trim()).filter(Boolean), anonymous: pollAnon } : null;
    if (poll) {
      if (!body) { toast.error(tr("Напишите вопрос")); return; }
      if (new Set(poll.options.map((o) => o.toLowerCase())).size < 2) { toast.error(tr("Нужно хотя бы два разных варианта ответа")); return; }
    }
    setSending(true);
    const list = poll ? [] : attachments;
    setAttachments([]);
    setText("");
    setPollOpts(null);
    const snd = sound;
    setSound(null);
    try {
      if (!list.length) {
        try {
          const extra = { ...(wall ? { wall_safe: safe } : {}), ...(poll ? { poll } : {}) };
          await api.sendMessage(channelId, body, snd?.id, undefined, undefined, Object.keys(extra).length ? extra : undefined);
        } catch (e) {
          // Опрос не ушёл — вернуть набранное, чтобы не собирать заново.
          if (poll) { setText(body); setPollOpts(opts); }
          throw e;
        }
      } else {
        // Выбранное разом — один пост с общим album_id (фото, видео и музыка
        // вместе); больше ALBUM_MAX за раз не кладём, остальное уходит
        // следующим постом.
        const ALBUM_MAX = 10;
        const chunks: Attach[][] = [];
        for (let i = 0; i < list.length; i += ALBUM_MAX) chunks.push(list.slice(i, i + ALBUM_MAX));
        for (let ci = 0; ci < chunks.length; ci++) {
        const chunk = chunks[ci];
        const album = chunk.length > 1 ? (crypto.randomUUID?.() || `alb-${Date.now()}-${ci}`) : null;
        for (let k = 0; k < chunk.length; k++) {
          const att = chunk[k];
          const i = ci * ALBUM_MAX + k;
          const temp = addPending({
            content: i === 0 ? body || undefined : undefined,
            file_url: att.url,
            file_name: att.file.name,
            download_only: att.mode === "file",
            album_id: album,
            sound: i === 0 && snd ? { name: snd.name } : null,
            _progress: 0,
          });
          try {
            const uploaded = att.remote
              ? { file_url: att.remote.file_url, file_name: att.file.name, file_size: 0, width: att.remote.width, height: att.remote.height, poster_url: null }
              : await api.uploadFile(att.file, att.mode === "video" ? "video" : undefined, (p) => temp.progress(p));
            temp.progress(100);
            temp.confirm(await api.sendMessageWithFile(
              channelId,
              { file_url: uploaded.file_url, file_name: uploaded.file_name, file_size: uploaded.file_size, width: uploaded.width, height: uploaded.height, poster_url: uploaded.poster_url ?? null, file_preview: (uploaded as { preview?: string | null }).preview ?? null, album_id: album },
              i === 0 ? body || undefined : undefined,
              i === 0 ? snd?.id : undefined,
              undefined,
              att.mode === "file",
              wall ? { wall_safe: safe } : undefined,
            ));
          } catch (e) {
            if (!catchBan(e)) toast.error(tr("Не удалось опубликовать «{name}»", { name: att.file.name }));
            temp.drop();
          }
        }
        }
      }
      await sync();
      setComposeOpen(false);
      setTimeout(() => feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" }), 60);
    } catch (e) {
      if (!catchBan(e)) toast.error((e as any)?.message || tr("Не удалось опубликовать"));
    } finally {
      setSending(false);
    }
  };

  // ---- Стена: действия над постом и авторами ----
  const openAuthor = (post: Post) => {
    if (post.forwarded_chat) { onOpenChannel?.(post.forwarded_chat.id, post.forwarded_chat.name); return; }
    if (post.sender?.id) setProfileFor(post.sender.id);
  };
  const hideAuthor = async (post: Post) => {
    setMenuFor(null);
    const a = post.sender;
    if (!a) return;
    try {
      setWallState(await api.muteWallAuthor(a.id, true));
      setPosts((prev) => prev.filter((p) => p.sender?.id !== a.id));
      toast.success(tr("{name} больше не показывается", { name: a.username }), { description: tr("Вернуть можно в сведениях о Стене") });
    } catch (e: any) { toast.error(e?.message || tr("Не получилось")); }
  };
  // Пуши о постах этого автора (chat/wall_notify.py): посты видны, уведомлений нет.
  const toggleNotifyAuthor = async (post: Post) => {
    setMenuFor(null);
    const a = post.sender;
    if (!a) return;
    const muted = !!wallState?.notify_muted?.includes(a.id);
    try {
      setWallState(await api.muteWallNotify(a.id, !muted));
      toast.success(muted ? tr("Снова уведомляем о постах {name}", { name: a.username }) : tr("О постах {name} больше не уведомляем", { name: a.username }));
    } catch (e: any) { toast.error(e?.message || tr("Не получилось")); }
  };
  const adminPost = async (post: Post, data: { hidden?: boolean; wall_safe?: boolean }) => {
    setMenuFor(null);
    try {
      const fresh = await api.wallAdminPost(post.id, data);
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, ...fresh } : p)));
    } catch (e: any) { toast.error(e?.message || tr("Не получилось")); }
  };
  const banAuthor = async (post: Post) => {
    setMenuFor(null);
    const a = post.sender;
    if (!a) return;
    const raw = prompt(tr("Запретить {name} писать на Стену. На сколько часов? Пусто — навсегда.", { name: a.username }), "24");
    if (raw === null) return;
    const hours = raw.trim() ? Number(raw) : null;
    if (hours !== null && !(hours > 0)) { toast.error(tr("Число часов")); return; }
    const reason = prompt(tr("Причина (увидит пользователь)"), "Нарушение правил") ?? "";
    try {
      await api.banWallUser(a.id, hours, reason);
      toast.success(hours ? tr("{name}: запрет на {hours} ч", { name: a.username, hours }) : tr("{name}: запрет навсегда", { name: a.username }));
    } catch (e: any) { toast.error(e?.message || tr("Не получилось")); }
  };
  const doRepost = async (post: Post, wallSafe: boolean) => {
    setRepostFor(null);
    try {
      await api.repostToWall(post.id, wallSafe);
      toast.success(tr("Опубликовано на Стене"));
    } catch (e: any) { if (!catchBan(e)) toast.error(e?.message || tr("Не получилось")); }
  };

  /** Реакция на пост — тем же модулем и тем же запросом, что в переписке:
   *  пост канала это тоже сообщение (см. components/chat/Reactions.tsx). */
  const react = (post: Post, key: string, pick?: ReactionPick) => {
    setReactPickFor(null);
    const before = posts.find((p) => p.id === post.id)?.reactions;
    const set = (rows: ReactionSummary[] | undefined) =>
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, reactions: rows } : p)));
    set(applyReaction(before, key, pick));
    void sendReaction(post.id, key, set, () => set(before));
  };

  const subscribe = async () => {
    try {
      const ch = await api.subscribeChannel(channelId);
      setChannel((c) => (c ? { ...c, ...ch } : ch));
    } catch {
      toast.error(tr("Не удалось подписаться"));
    }
  };

  const leave = async () => {
    try {
      await api.leaveChannel(channelId);
      setChannel((c) => (c ? { ...c, my_role: null, subscribers_count: Math.max(0, (c.subscribers_count || 1) - 1) } : c));
      setInfoOpen(false);
    } catch {
      toast.error(tr("Ошибка"));
    }
  };

  const removeChannel = async () => {
    if (!(await confirmDialog(tr("Удалить канал «{name}»? Это необратимо.", { name: channel?.name ?? "" })))) return;
    try {
      await api.deleteChannel(channelId);
      onDeleted?.();
      onBack?.();
    } catch {
      toast.error(tr("Не удалось удалить"));
    }
  };

  const avatarUrl = channel?.avatar_url ? mediaUrl(channel.avatar_url) : null;

  // Соседние посты одного альбома рисуем одной сеткой на первом из них.
  // Только посты с файлами: текст, голосовое, стикер и видео-«треугольник» из
  // пакета пересылки — отдельными постами, иначе тексты пакета пропадали, а
  // голосовое рисовало альбом у себя ещё раз (баг-репорт 9af03165).
  const albumsById = new Map<string, Post[]>();
  for (const p of posts) {
    const extra = p as { voice_url?: string | null; sticker?: { file_url?: string | null } | null };
    if (!p.album_id || !p.file_url || extra.voice_url || p.video_url || extra.sticker?.file_url) continue;
    const list = albumsById.get(p.album_id) || [];
    list.push(p);
    albumsById.set(p.album_id, list);
  }
  const albumTail = new Set<string>();
  albumsById.forEach((list) => list.slice(1).forEach((p) => albumTail.add(p.id)));
  // Заблокированные авторы — сразу из ленты (lib/blocks.ts), не дожидаясь сверки со Стеной.
  const feedPosts = posts.filter((p) => !albumTail.has(p.id) && !hiddenIds.has(p.id) && wallVisible(p) && !(p.sender?.id && blockedIds.has(p.sender.id)));

  // ---- «Клипы» (Стена) ----
  /** Фото и видео поста для клипа: альбом — каруселью, файлы и музыка — мимо. */
  const clipMediaOf = (post: Post): ClipMedia[] => {
    const list = post.album_id && albumsById.get(post.album_id)?.[0]?.id === post.id ? albumsById.get(post.album_id)! : [post];
    const out: ClipMedia[] = [];
    for (const p of list) {
      if (p.video_url) { out.push({ id: p.id, kind: "video", raw: p.video_url, mirror: p.video_mirror }); continue; }
      if (!p.file_url || p.download_only || p.file_url.includes("/stickers/graffiti/") || isAudioFile(p.file_name, p.file_url)) continue;
      if (isImageFile(p.file_name, p.file_url)) out.push({ id: p.id, kind: "image", raw: p.file_url, preview: p.file_preview, w: p.file_width, h: p.file_height });
      else if (isVideoFile(p.file_name, p.file_url)) out.push({ id: p.id, kind: "video", raw: p.file_url, poster: p.poster_url, w: p.file_width, h: p.file_height });
    }
    return out;
  };
  // Новые сверху, как в лентах коротких видео; публикующиеся — когда дойдут.
  const clipItems: ClipItem[] = clipsOn
    ? feedPosts.filter((p) => !p._pending && !p.poll).map((p) => ({ post: p as ClipPost, media: clipMediaOf(p) })).filter((x) => x.media.length > 0).reverse()
    : [];

  const switchWallView = (next: "feed" | "clips") => {
    if (next === wallView) return;
    try { localStorage.setItem("hyax:wall-view", next); } catch { /* приватный режим */ }
    if (next === "clips") {
      // Клипы — с того поста с фото или видео, что был посреди ленты.
      const box = feedRef.current;
      feedTopRef.current = box?.scrollTop ?? 0;
      let start: string | null = null;
      if (box) {
        const r = box.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        let best = Infinity;
        box.querySelectorAll<HTMLElement>("[data-post-id]").forEach((el) => {
          const id = el.dataset.postId!;
          const post = feedPosts.find((x) => x.id === id);
          if (!post || !clipMediaOf(post).length) return;
          const er = el.getBoundingClientRect();
          const d = Math.abs(er.top + er.height / 2 - mid);
          if (d < best) { best = d; start = id; }
        });
      }
      setClipStart(start);
    }
    setWallView(next);
  };
  // Обратно в ленту — к посту, который смотрели в клипах (или туда, где были).
  useLayoutEffect(() => {
    if (!wall || wallView !== "feed") return;
    const box = feedRef.current;
    const at = clipAtRef.current;
    if (!box) return;
    const el = at ? box.querySelector<HTMLElement>(`[data-post-id="${CSS.escape(at)}"]`) : null;
    if (el) box.scrollTop = Math.max(0, el.offsetTop - (box.clientHeight - el.offsetHeight) / 2);
    else if (feedTopRef.current) box.scrollTop = feedTopRef.current;
    clipAtRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallView]);

  /** «Лайк» клипа: нет моей реакции — ставим быструю, есть — снимаем все мои
   *  (двойной тап только ставит). Число лайков — все реакции поста. */
  const likeClip = (p: ClipPost, onlyAdd?: true) => {
    const post = posts.find((x) => x.id === p.id);
    if (!post) return;
    const mine = (post.reactions || []).filter((r) => r.mine).map(reactionKey);
    if (!mine.length) { const q = quickReaction(); react(post, q.key, q); return; }
    if (onlyAdd) return;
    const before = post.reactions;
    const set = (rows: ReactionSummary[] | undefined) =>
      setPosts((prev) => prev.map((x) => (x.id === post.id ? { ...x, reactions: rows } : x)));
    set(mine.reduce<ReactionSummary[] | undefined>((rows, k) => applyReaction(rows, k), before));
    void (async () => {
      let last: ReactionSummary[] | undefined;
      let failed = false;
      for (const k of mine) await sendReaction(post.id, k, (rows) => { last = rows; }, () => { failed = true; });
      if (last) set(last); else if (failed) set(before);
    })();
  };
  /** Подпись клипа — текст поста; перевод, если он включён, как в ленте. */
  const clipCaption = (p: ClipPost) => {
    const post = p as Post;
    const ts = trState(post);
    if (!ts.shown) return <FormattedText text={post.content || ""} entities={(post as { entities?: TextEntity[] }).entities} seed={String(post.id)} />;
    const carried = carryCustomEmoji(post.content || "", (post as { entities?: TextEntity[] }).entities, ts.text!);
    return carried.length ? <FormattedText text={ts.text!} entities={carried} seed={String(post.id)} /> : <Linkify text={ts.text!} />;
  };
  const wallViewButton = wall ? (
    <button type="button" onClick={() => switchWallView(clipsOn ? "feed" : "clips")}
      aria-label={clipsOn ? tr("Лента") : tr("Клипы")} title={clipsOn ? tr("Лента") : tr("Клипы")}
      className={mint ? "mint-pill w-[43px] h-[43px] inline-flex items-center justify-center mint-ink" : "p-1"}>
      {clipsOn ? <LayoutList className={mint ? "w-[18px] h-[18px]" : "w-5 h-5 text-muted-foreground"} /> : <Clapperboard className={mint ? "w-[18px] h-[18px]" : "w-5 h-5 text-muted-foreground"} />}
    </button>
  ) : null;
  // Автоперевод: чужие посты на другом языке (по письменности), по одному,
  // новые первыми. Уже спрошенные в этом сеансе не повторяем.
  useEffect(() => {
    if (!autoTr) return;
    const todo = feedPosts.filter((p) => !p._pending && !p._failed && (p.content || "").trim() && p.sender?.id !== userId
      && !p.translations?.[myLang] && !trAsked.current.has(p.id)
      && (() => { const l = scriptLang(p.content || ""); return !!l && l !== myLang; })());
    if (!todo.length) return;
    let alive = true;
    void (async () => {
      for (const p of todo.reverse()) {
        if (!alive) break;
        await translatePost(p, false);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTr, posts, myLang, userId, translatePost]);

  return (
    <div ref={rootRef} className={cn("flex-1 flex flex-col h-full bg-background min-w-0 relative isolate", desktopWall && "wyx-wall-panel", mintDesktop && "wyx-desktop-chat", !wall && effectiveWallpaper(wpInfo) && "chat-has-wallpaper")} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {/* Обои канала — слоем под лентой, как в переписке. */}
      {!wall && <WallpaperLayer info={wpInfo} />}
      {dragOver && (
        <div className="absolute inset-2 z-40 rounded-xl border-2 border-dashed border-primary bg-background/80 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <Paperclip className="w-8 h-8 mx-auto text-primary" />
            <p className="mt-2 text-body font-semibold">{tr("Отпусти — прикреплю к посту")}</p>
          </div>
        </div>
      )}
      {/* Шапка */}
      {mint ? (
        <div ref={headRef} className="mint-glass shrink-0 pad-safe-top">
          <div className="mint-head mint-head-between !pt-[19px] !pb-[11px]">
            {onBack ? (
              <button type="button" onClick={onBack} aria-label={tr("Назад")} className="mint-pill w-[43px] h-[43px] inline-flex items-center justify-center mint-muted">
                <MintIcon name="back" size={[7, 13]} />
              </button>
            ) : <span className="w-[43px]" />}
            {/* Островок макета: 235×43, слева квадратик со значком 49×35, справа название и подпись. */}
            <button type="button" onClick={() => setInfoOpen(true)} className="mint-pill h-[43px] min-w-0 max-w-[calc(100vw-140px)] pl-[4px] pr-[18px] inline-flex items-center gap-[12px] text-left">
              <span className="mint-pill w-[49px] h-[35px] shrink-0 inline-flex items-center justify-center overflow-hidden mint-ink">
                {wall ? <MintIcon name="wallHead" size={[19, 20]} />
                  : avatarUrl ? <CachedImg src={avatarUrl} alt="" className="w-full h-full object-cover" />
                  : <Radio className="w-[18px] h-[18px]" />}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[16.3px] font-semibold leading-[18px]" style={{ color: "var(--mint-title)" }}>{wall ? tr("Стена") : channel?.name || tr("Канал")}</span>
                <span className="block truncate text-[11.7px] leading-[15px] mint-muted">
                  {wall ? (wallAdmin ? tr("Общая лента · вы админ") : tr("Общая лента — пишут все"))
                    : `${tn(channel?.subscribers_count ?? 0, "{n} подписчик", "{n} подписчика", "{n} подписчиков")}${channel?.username ? ` · @${channel.username}` : ""}`}
                </span>
              </span>
            </button>
            {wallViewButton ?? (channel?.my_role === "owner" ? (
              <button type="button" onClick={() => setInfoOpen(true)} aria-label={tr("Настройки")} className="mint-pill w-[43px] h-[43px] inline-flex items-center justify-center mint-ink">
                <Settings className="w-[18px] h-[18px]" />
              </button>
            ) : <span className="w-[43px]" />)}
          </div>
        </div>
      ) : (
      <div ref={headRef} className="flex items-center gap-3 px-3 pad-safe-top py-2 border-b border-border shrink-0">
        {onBack && (
          <button type="button" onClick={onBack} className="p-2 -ml-2" aria-label={tr("Назад")}>
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
        <button type="button" onClick={() => setInfoOpen(true)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
          {wall ? (
            <span className="w-10 h-10 shrink-0 rounded-full bg-surface-3 flex items-center justify-center">
              <Newspaper className="w-5 h-5 text-primary" />
            </span>
          ) : avatarUrl ? (
            <CachedImg src={avatarUrl} alt="" className="w-10 h-10 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="w-10 h-10 shrink-0 rounded-full bg-surface-3 flex items-center justify-center">
              <Radio className="w-5 h-5 text-primary" />
            </span>
          )}
          <span className="min-w-0">
            <span className="block text-h1 truncate">{wall ? tr("Стена") : channel?.name || tr("Канал")}</span>
            <span className="block text-small text-muted-foreground truncate">
              {wall ? (wallAdmin ? tr("Общая лента · вы админ") : tr("Общая лента — пишут все"))
                : `${tn(channel?.subscribers_count ?? 0, "{n} подписчик", "{n} подписчика", "{n} подписчиков")}${channel?.username ? ` · @${channel.username}` : ""}`}
            </span>
          </span>
        </button>
        {wallViewButton}
        {channel?.my_role === "owner" && (
          <button type="button" onClick={() => setInfoOpen(true)} className="p-1" aria-label={tr("Настройки")}>
            <Settings className="w-5 h-5 text-muted-foreground" />
          </button>
        )}
      </div>
      )}

      {/* Лента */}
      <div className="chat-feed-layer relative flex-1 min-h-0 flex flex-col isolate">
        {videoRecShown && (
          <div ref={recStageRef}
            className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-5 px-4 pt-[calc(var(--glass-h,0px)+12px)] pb-[calc(var(--compose-h,0px)+12px)] bg-background/70 backdrop-blur-md animate-in fade-in duration-200">
            {recording ? (
              <LivePreview zoom={recZoom} size={recSize} stream={recStream} dimmed={cancelArmed || recPhase === "finishing"} facing={recFacing} shape={noteShape} onToggleFlip={toggleNoteFlip} />
            ) : (
              <GlassTriangle size={recSize} shape={noteShape} onClick={toggleNoteFlip} innerClassName="bg-transparent">
                <LoadingSkeleton className="absolute inset-0" />
              </GlassTriangle>
            )}
            <div className="flex items-center gap-2">
              {recording && canSwitchCam && (
                <button type="button" onClick={() => void switchCamera().then((f) => { if (f) setFacing(f); })} onPointerDown={(e) => e.stopPropagation()}
                  className="tri-glass w-11 h-11 shrink-0 rounded-full flex items-center justify-center"
                  aria-label={tr("Переключить камеру")} title={recFacing === "user" ? tr("Камера: фронтальная (нажми — задняя)") : tr("Камера: задняя (нажми — фронтальная)")}>
                  <SwitchCamera className="w-5 h-5" />
                </button>
              )}
              {recording && recZoom && <ZoomControl zoom={recZoom} />}
              <button type="button" onClick={toggleNoteFlip} onPointerDown={(e) => e.stopPropagation()}
                className="tri-glass w-11 h-11 shrink-0 rounded-full flex items-center justify-center"
                aria-label={noteShape === "parallelogram" ? tr("Параллелограмм") : noteShape === "down" ? tr("Треугольник вершиной вниз") : tr("Треугольник вершиной вверх")}>
                <VideoNoteShapeIcon shape={noteShape} />
              </button>
            </div>
          </div>
        )}
      {clipsOn && (loading && !clipItems.length ? (
        <div className="flex-1 grid place-items-center" role="status" aria-label={tr("Загрузка…")}>
          <LoadingSkeleton className="w-36 h-36 rounded-3xl" />
        </div>
      ) : (
        <WallClips items={clipItems} startId={clipStart} hasMore={hasMore} loadingOlder={loadingOlder} onLoadOlder={() => void loadOlder()}
          onActive={(id) => { clipAtRef.current = id; const p = posts.find((x) => x.id === id); if (p) markViews([p]); }}
          onLike={likeClip} onPickReaction={(p) => setReactPickFor(p.id)}
          onComments={(p) => { const post = posts.find((x) => x.id === p.id); if (post) setCommentsFor(post); }}
          onShare={(p) => { const post = posts.find((x) => x.id === p.id); if (post) setShareFor(post); }}
          onAuthor={(p) => { const post = posts.find((x) => x.id === p.id); if (post) openAuthor(post); }}
          onMenu={(p) => { const post = posts.find((x) => x.id === p.id); if (post) setMenuFor(post); }}
          renderCaption={clipCaption}
          bottomInset={!onBack ? "calc(var(--mint-nav-space, 0px) + env(safe-area-inset-bottom, 0px))" : "env(safe-area-inset-bottom, 0px)"} />
      ))}
      {/* В клипах лента остаётся смонтированной (скрыта): обратно — на то же место. */}
      <div ref={feedRef} onScroll={onFeedScroll} className={cn("flex-1 overflow-y-auto px-3 pt-3 pb-8 space-y-3 md:px-6 [&>*]:md:max-w-[720px]", desktopWall && "wyx-wall-feed", clipsOn && "hidden")}
        // Стена-вкладка: лента до низа экрана, под остров навигации (как в чате под
        // поле ввода), — отступ, чтобы последний пост можно было докрутить из-под
        // острова и кнопки «+»; низ прикрывает вуаль .wall-veil.
        style={wall && !onBack && !desktopWall ? { paddingBottom: "calc(var(--mint-nav-space, 0px) + 88px)" }
          : !wall && canPost && (mintM || mintDesktop) ? { paddingBottom: "var(--compose-h, 88px)" }
          : reader ? { paddingBottom: `calc(var(--sab, 0px) + ${readerBar ? 96 : 32}px)` } : undefined}>
        {hasMore && (
          <div className="flex justify-center">
            <button type="button" onClick={() => void loadOlder()} disabled={loadingOlder}
              className="text-xs text-muted-foreground px-3 py-1 bg-surface-2 rounded-full disabled:opacity-60">
              {loadingOlder ? tr("Загружаю…") : tr("Показать старые посты")}
            </button>
          </div>
        )}
        {loading ? (
          <p className="text-center text-sm text-muted-foreground py-10">{tr("Загрузка…")}</p>
        ) : posts.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-10">
            {channel?.tg_state === "pending" ? tr("Подключаем канал по ссылке — посты появятся в течение минуты")
              : channel?.tg_state === "error" ? tr("Не удалось подключить канал по ссылке")
              : wall ? tr("На Стене пока пусто. Напишите первым.") : isAdmin ? tr("Постов пока нет. Опубликуйте первый.") : tr("В канале пока пусто")}
          </p>
        ) : (
          feedPosts.map((post) => (
            primeSigned((post as { signed?: Record<string, string> | null }).signed),
            <div key={post._key ?? post.id} data-post-id={post.id} className="bg-surface-2 rounded-lg overflow-hidden post-card"
              onPointerDown={(e) => postPressDown(e, post)} onPointerMove={postPressMove} onPointerUp={cancelPress} onPointerCancel={cancelPress} onPointerLeave={cancelPress}>
              <div className="px-4 py-3">
                {wall && post.sender ? (
                  <div className="post-author flex items-center gap-2 mb-2">
                    <button type="button" onClick={() => openAuthor(post)} className="flex items-center gap-2 min-w-0 text-left active:opacity-70">
                      {post.forwarded_chat ? (
                        post.forwarded_chat.avatar_url ? <img src={mediaUrl(post.forwarded_chat.avatar_url)} alt="" className="w-8 h-8 rounded-md object-cover shrink-0" />
                          : <span className="w-8 h-8 rounded-md bg-surface-3 flex items-center justify-center shrink-0"><Radio className="w-4 h-4 text-primary" /></span>
                      ) : (
                        <Identicon id={post.sender.id} avatarUrl={post.sender.avatar_url || undefined} className="w-8 h-8 shrink-0" />
                      )}
                      <span className="min-w-0">
                        <span className="block text-body font-semibold truncate">{post.forwarded_chat ? post.forwarded_chat.name : post.sender.username}</span>
                        {post.forwarded_chat && <span className="block text-caption text-subtle truncate">{tr("канал")}</span>}
                      </span>
                    </button>
                    <span className="ml-auto flex items-center gap-1 shrink-0">
                      {post.wall_safe && <span className="px-1.5 h-5 rounded-full bg-primary/15 text-[11px] font-semibold text-primary flex items-center" title={tr("Контент 4+")}>4+</span>}
                      {post.wall_hidden && <span className="px-1.5 h-5 rounded-full bg-destructive/15 text-[11px] font-semibold text-destructive flex items-center">{tr("скрыт")}</span>}
                      {!post._pending && (
                        <button type="button" onClick={() => setMenuFor(post)} className="w-8 h-8 -mr-2 rounded-full flex items-center justify-center text-muted-foreground" aria-label={tr("Действия")}>
                          <MoreHorizontal className="w-5 h-5" />
                        </button>
                      )}
                    </span>
                  </div>
                ) : channel?.sign_posts && post.sender && (
                  <p className="text-body font-semibold mb-1">{post.sender.username}</p>
                )}
                {post.action && (() => {
                  const view: ActionView = post.action.solo ? "third" : "you";
                  const who = channel?.name || post.sender?.username || tr("Канал");
                  const tpl = actionTemplate(post.action, myLang, view);
                  const phraseNodes = tpl.split(/(\{who\}|\{whom\})/).filter(Boolean).map((part, i) =>
                    part === "{who}" ? <b key={i}>{who}</b> : part === "{whom}" ? <b key={i}></b> : <span key={i}>{part}</span>);
                  return (
                    <div className="flex justify-center my-1">
                      <span className="inline-flex items-center px-3.5 py-1.5 rounded-full bg-surface-3 text-small text-foreground/90 text-center">
                        <span className="mr-1.5">{post.action.emoji}</span>
                        {phraseNodes}
                      </span>
                    </div>
                  );
                })()}
                {post.content && !post.action && (() => {
                  // Перевод — вместо оригинала, без оформления (диапазоны
                  // относятся к исходному тексту); пометка «перевод» — оригинал.
                  const ts = trState(post);
                  const text = (
                    <p className="text-body whitespace-pre-wrap break-words">
                      {ts.shown
                        ? (() => {
                            // Свои эмодзи — и в переводе (по обычным двойникам, lib/format).
                            const carried = carryCustomEmoji(post.content || "", (post as { entities?: TextEntity[] }).entities, ts.text!);
                            return carried.length ? <FormattedText text={ts.text!} entities={carried} seed={String(post.id)} /> : <Linkify text={ts.text!} />;
                          })()
                        : <FormattedText text={post.content} entities={(post as { entities?: TextEntity[] }).entities} seed={String(post.id)} mentions={(post as { mentions?: Mention[] }).mentions} myId={userId} onMention={(uid) => navigate(`/user/${uid}`)} />}
                      {ts.on && (
                        <button type="button" onClick={() => toggleOrig(post.id)} className="ml-1.5 align-baseline text-[11px] opacity-60 underline underline-offset-2">
                          {ts.shown ? tr("перевод") : tr("Показать перевод")}
                        </button>
                      )}
                    </p>
                  );
                  // Опрос: текст поста — его вопрос.
                  if (post.poll && !post._pending) {
                    return <PollCard postId={post.id} question={text} poll={post.poll}
                      onChange={(poll) => setPosts((prev) => prev.map((x) => (x.id === post.id ? { ...x, poll } : x)))}
                      onOpenProfile={(id) => setProfileFor(id)} />;
                  }
                  return text;
                })()}
                {(() => {
                  // Пак или тема по ссылке в посте — плиткой с «Добавить себе»,
                  // профиль — карточкой с «Написать». Текст поста не трогаем.
                  const link = (post.content || "").match(/https?:\/\/\S+/g)?.find((u) => packLinkKind(u) || profileLinkName(u) || channelLinkRef(u) || playlistLinkToken(u) || stationLinkId(u) || roomLinkId(u));
                  if (!link) return null;
                  return profileLinkName(link) ? <ProfileLinkCard url={link} /> : channelLinkRef(link) ? <ChannelLinkCard url={link} />
                    : roomLinkId(link) ? <RoomLinkCard url={link} text={post.content} />
                    : stationLinkId(link) ? <StationLinkCard url={link} text={post.content} />
                    : playlistLinkToken(link) ? <PlaylistLinkCard url={link} /> : <PackLinkCard url={link} />;
                })()}
                <PostMedia post={post} album={post.album_id && albumsById.get(post.album_id)?.[0]?.id === post.id ? albumsById.get(post.album_id) : undefined}
                  onOpenImage={(_url, p) => openViewer(p.id)}
                  onPlayAudio={playAudioFrom}
                  onAddAudio={(list) => setPlaylistFor(list.map((p) => ({ key: p.id, message: p.id, title: fileTitle(p.file_name) })))} />
                {(() => {
                  const internal = (post.content || "").match(/https?:\/\/\S+/g)?.some((u) => packLinkKind(u) || profileLinkName(u) || channelLinkRef(u) || playlistLinkToken(u) || stationLinkId(u) || roomLinkId(u));
                  if (internal || post.action || post.poll) return null;
                  const extUrl = extractExternalUrl(post.content || "");
                  if (!extUrl) return null;
                  const store = matchStore(extUrl);
                  const cap = store?.isShop ? splitShopCaption(post.content || "", extUrl).cardTitle : null;
                  return (
                    <ExternalLinkCard
                      url={extUrl}
                      captionTitle={cap}
                      hasAttachedImage={!!post.file_url && isImageFile(post.file_name, post.file_url)}
                    />
                  );
                })()}
                {post._pending && post._failed && (
                  <div className="mt-2 flex items-center gap-3 text-caption">
                    <span className="text-destructive font-medium">{tr("Не опубликовано")}</span>
                    {post._retry && <button type="button" onClick={post._retry} className="underline text-foreground">{tr("Повторить")}</button>}
                    <button type="button" onClick={() => setPosts((prev) => prev.filter((x) => x.id !== post.id))} className="underline text-subtle">{tr("Удалить")}</button>
                  </div>
                )}
                {post._pending && !post._failed && post._progress != null && (
                  <div className="mt-2 flex items-center gap-2 text-caption text-subtle">
                    <div className="flex-1 h-1 rounded-full bg-black/20 overflow-hidden">
                      <div className="h-full bg-primary transition-[width] duration-150" style={{ width: `${Math.max(3, post._progress)}%` }} />
                    </div>
                    <span className="tabular-nums shrink-0">{post._progress < 100 ? `${post._progress}%` : tr("публикация…")}</span>
                  </div>
                )}
                <div className="flex items-center gap-4 mt-2 text-caption text-subtle">
                  <span>{post._pending ? tr("отправка") : fmtTime(post.created_at)}{post.is_edited && !post._pending ? ` · ${tr("изменено")}` : ""}</span>
                  <span className="flex items-center gap-1"><Eye className="w-3.5 h-3.5" />{post.views_count ?? 0}</span>
                  {post.sound && <span className="flex items-center gap-1"><Music2 className="w-3.5 h-3.5" />{post.sound.name}</span>}
                </div>
              </div>
              {/* Реакции + комментарии */}
              <div className="post-actions flex items-center gap-2 px-3 py-2 border-t border-border flex-wrap">
                <ReactionBar
                  reactions={post.reactions}
                  onToggle={(emoji) => subscribed ? react(post, emoji) : toast.error(tr("Подпишитесь, чтобы реагировать"))}
                />
                <button
                  type="button"
                  onClick={() => subscribed ? setReactPickFor(post.id) : toast.error(tr("Подпишитесь, чтобы реагировать"))}
                  aria-label={tr("Добавить реакцию")}
                  className="h-8 px-2.5 text-small rounded-full bg-surface-4 text-muted-foreground inline-flex items-center"
                >
                  ＋
                </button>
                {(wall || channel?.comments_enabled !== false) && (
                <button
                  type="button"
                  onClick={() => setCommentsFor(post)}
                  aria-label={tr("Комментарии")}
                  className="ml-auto h-8 rounded-full bg-surface-4 inline-flex items-center gap-1 px-2.5 text-small text-muted-foreground"
                >
                  <MessageCircle className="w-4 h-4" />
                  {post.comments_count ?? 0}
                </button>
                )}
                {!post._pending && (
                  <button
                    type="button"
                    onClick={() => setShareFor(post)}
                    aria-label={tr("Поделиться постом")}
                    className="h-8 w-8 rounded-full bg-surface-4 inline-flex items-center justify-center text-muted-foreground"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                )}
                {/* Канал: владелец и админы правят любой пост (сервер проверяет
                    роль); на Стене правка — в меню «⋯» поста. */}
                {!wall && isAdmin && !post._pending && !post.poll && !!post.content?.trim() && (
                  <button
                    type="button"
                    onClick={() => { setEditPost(post); setEditText(post.content || ""); }}
                    aria-label={tr("Изменить пост")}
                    className="h-8 w-8 rounded-full bg-surface-4 inline-flex items-center justify-center text-muted-foreground"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
                {(wall ? (wallAdmin || post.sender?.id === userId) : isAdmin) && !post._pending && (
                  <button
                    type="button"
                    onClick={() => startDelete(post)}
                    aria-label={tr("Удалить пост")}
                    className="h-8 w-8 rounded-full bg-surface-4 inline-flex items-center justify-center text-muted-foreground active:text-destructive"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
      </div>

      {/* Низ ленты растворяется в фоне, как над полем ввода в чате (.mint-compose-island),
          а не обрывается резкой границей над композером канала и островом Стены. */}
      {!(wall && !onBack) && !reader && !(canPost && (mintM || mintDesktop)) && <div aria-hidden className="feed-fade relative h-0 z-10 pointer-events-none" />}

      {/* Канал: кнопка «вниз» со счётчиком пропущенных, пока лента не внизу. */}
      {!wall && !atBottom && !videoRecShown && (
        <div className="relative h-0 z-20">
          <button type="button" onClick={jumpDown} aria-label={missed > 0 ? tr("Пропущено постов: {n}. Вниз", { n: missed }) : tr("Вниз")}
            style={reader ? { bottom: `calc(var(--sab, 0px) + ${readerBar ? 84 : 16}px)` } : canPost && (mintM || mintDesktop) ? { bottom: "calc(var(--compose-h, 88px) + 12px)" } : undefined}
            className="ui-btn absolute right-3 md:right-6 bottom-3 w-11 h-11 rounded-full bg-surface-1 border border-border text-foreground shadow-card flex items-center justify-center active:opacity-80">
            <ArrowDown className="w-5 h-5" />
            {missed > 0 && (
              <span className="absolute -top-2 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-primary text-primary-foreground text-[11px] font-semibold flex items-center justify-center">{missed > 99 ? "99+" : missed}</span>
            )}
          </button>
        </div>
      )}

      {/* Стена: кнопка «+» над лентой, пост пишется в шторке. Канал: строка композера админа или подписка. */}
      {wall && (
        <>
          {undoBar && (
            <div className="px-3 pb-2 shrink-0">
              <div className="flex items-center justify-between gap-2 rounded-lg bg-foreground text-background px-3 py-2">
                <span className="text-sm">{undoBar.comments_count ? tr("Пост удалён вместе с комментариями") : tr("Пост удалён")}</span>
                <button type="button" onClick={undoDelete} className="text-sm font-semibold underline">{tr("Отменить")}</button>
              </div>
            </div>
          )}
          {/* Вкладка: вуаль над островом навигации — лента под ним растворяется, а не
              обрывается над пустой полосой (баг-репорт 0b0b94d0). Внутри чата — отступ снизу. */}
          {clipsOn || desktopWall ? null : !onBack ? <div aria-hidden className="wall-veil" /> : <div className="pad-safe-bottom shrink-0" />}
          {/* Не внизу — сначала «вниз» со счётчиком пропущенных; досмотрели — «+». */}
          {desktopWall && wallState && !clipsOn && !banned && (
            <div className="wyx-wall-entry">
              <button type="button" className="mint-pill size-10 mint-ink" aria-label={tr("Новый пост")}
                onClick={() => { setComposeOpen(true); setComposeOpts(false); }}><MintIcon name="sticker" size={22} /></button>
              <button type="button" className="mint-pill wyx-wall-field" onClick={() => setComposeOpen(true)}>
                <span>{tr("Новый пост")}</span><MintIcon name="attach" size={25} className="mint-ink" />
              </button>
            </div>
          )}
          {wallState && !composeOpen && !clipsOn && (!desktopWall || !atBottom) && (
            <button type="button"
              onClick={atBottom ? () => { setComposeOpen(true); setComposeOpts(false); } : jumpDown}
              aria-label={atBottom ? tr("Новый пост") : missed > 0 ? tr("Пропущено постов: {n}. Вниз", { n: missed }) : tr("Вниз")}
              className={cn("absolute right-4 z-20 w-14 h-14 rounded-full bg-primary text-primary-foreground shadow-lg flex items-center justify-center active:scale-95 transition-transform",
                !onBack ? "bottom-[calc(16px+var(--mint-nav-space,0px)+env(safe-area-inset-bottom,0px))]" : "bottom-[calc(16px+env(safe-area-inset-bottom,0px))]")}>
              {atBottom ? <Plus className="w-7 h-7" /> : <ArrowDown className="w-7 h-7" />}
              {!atBottom && missed > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[22px] h-[22px] px-1 rounded-full bg-foreground text-background text-[11px] font-semibold flex items-center justify-center">{missed > 99 ? "99+" : missed}</span>
              )}
            </button>
          )}
          {composeOpen && (
            <SheetPortal>
            <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end" onClick={() => !sending && setComposeOpen(false)}
              onKeyDown={(event) => {
                if (!desktopWall || event.key !== "Escape" || sending || event.defaultPrevented) return;
                event.preventDefault();
                if (attachOpen) setAttachOpen(false);
                else setComposeOpen(false);
              }}>
              <div className="bg-card border-t-2 border-border rounded-t-2xl pad-safe-bottom px-4 pt-3 pb-3 space-y-3 max-h-[88%] overflow-y-auto" onClick={(e) => e.stopPropagation()} onPaste={onPasteFile}>
                <div className="flex items-center gap-2">
                  <Newspaper className="w-5 h-5 text-primary" />
                  <span className="font-semibold flex-1">{tr("Новый пост")}</span>
                  <button type="button" onClick={() => setComposeOpen(false)} disabled={sending} aria-label={tr("Закрыть")}><X className="w-5 h-5" /></button>
                </div>
                {banned && wallState?.ban ? (
                  <div className="rounded-lg bg-surface-2 border border-border px-4 py-3 flex gap-3">
                    <Ban className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
                    <div className="text-small">
                      <p className="font-semibold">{wallState.ban.until ? tr("Вам запретили писать на Стену до {date}", { date: fmtUntil(wallState.ban.until) }) : tr("Вам запретили писать на Стену навсегда")}</p>
                      {wallState.ban.reason && <p className="text-subtle mt-0.5">{tr("Причина: {reason}", { reason: wallState.ban.reason })}</p>}
                      <p className="text-subtle mt-0.5">{tr("Покайтесь во грехе и возвращайтесь — читать и реагировать можно.")}</p>
                    </div>
                  </div>
                ) : (
                  <>
                    {mentionHints.length > 0 && (
                      <div className="rounded-lg border border-border bg-surface-2 overflow-hidden max-h-44 overflow-y-auto">
                        {mentionHints.map((p, i) => (
                          <button
                            key={p.id}
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); pickPostMention(p); }}
                            className={cn("w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-surface-3", i > 0 && "border-t border-border/60")}
                          >
                            <span className="truncate font-medium">@{p.username}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <textarea
                      ref={postTaRef}
                      value={text}
                      onChange={(e) => { setText(e.target.value); updatePostMentions(e.target.value, e.target.selectionStart); }}
                      onClick={(e) => updatePostMentions(e.currentTarget.value, e.currentTarget.selectionStart)}
                      placeholder={pollOpts ? tr("Вопрос") : tr("Что нового?")}
                      rows={4}
                      autoFocus
                      disabled={sending}
                      className="w-full resize-none bg-surface-2 border border-border rounded-md px-3.5 py-3 text-body outline-none focus:border-amber max-h-56"
                    />
                    {attachments.length > 0 && (
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {attachments.map((a) => (
                          <div key={a.id} className="relative shrink-0 w-20 h-20 rounded-lg overflow-hidden bg-surface-2 border border-border">
                            {a.mode === "photo" ? (
                              <button type="button" onClick={() => !a.remote && setEditFor(a)} disabled={sending} className="w-full h-full" aria-label={tr("Редактировать фото")}>
                                <img src={a.url} alt="" className="w-full h-full object-cover" />
                                {!a.remote && <span className="absolute bottom-0.5 left-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center"><Pencil className="w-3 h-3" /></span>}
                              </button>
                            ) : a.mode === "video" ? (
                              <AttachVideoPreview src={a.url} />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center gap-1 px-1 text-center">
                                {a.mode === "audio" ? <Music2 className="w-5 h-5 text-primary" /> : <FileText className="w-5 h-5 text-primary" />}
                                <span className="text-[10px] leading-tight text-muted-foreground line-clamp-2 break-all">{a.file.name}</span>
                              </div>
                            )}
                            <button type="button" onClick={() => dropAttachment(a.id)} disabled={sending}
                              className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center" aria-label={tr("Убрать {name}", { name: a.file.name })}>
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {attachments.length > 10 && <p className="text-caption text-subtle">{tr("Выбрано {n} — уйдут по 10 в посте", { n: attachments.length })}</p>}
                    {pollEditor}
                    <input ref={photoInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => pick(e, "photo")} />
                    <input ref={videoInputRef} type="file" accept="video/*" multiple className="hidden" onChange={(e) => pick(e, "video")} />
                    <input ref={audioInputRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac" multiple className="hidden" onChange={(e) => pick(e, "audio")} />
                    <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => pick(e, "file")} />
                    <div className="flex items-center gap-2">
                      <div ref={attachRef} className="relative">
                        <button type="button" onClick={() => setAttachOpen((v) => !v)} disabled={sending || !!pollOpts} className={cn("h-10 px-3 rounded-full bg-surface-2 border border-border flex items-center gap-2 text-small font-medium disabled:opacity-40", attachments.length > 0 && "text-primary border-primary")} aria-label={tr("Прикрепить")}>
                          <Paperclip className="w-4 h-4" /> {tr("Медиа")}{attachments.length ? ` · ${attachments.length}` : ""}
                        </button>
                        {attachOpen && (
                          <AnchoredMenu ref={attachMenuRef} anchor={attachRef} className="w-44">
                            <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary" onClick={() => { setAttachOpen(false); photoInputRef.current?.click(); }}><ImageIcon className="w-4 h-4 text-primary" /> {tr("Фото")}</button>
                            <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary" onClick={() => { setAttachOpen(false); videoInputRef.current?.click(); }}><Video className="w-4 h-4 text-primary" /> {tr("Видео")}</button>
                            <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary" onClick={() => { setAttachOpen(false); audioInputRef.current?.click(); }}><Music2 className="w-4 h-4 text-primary" /> {tr("Музыка")}</button>
                            <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary" onClick={() => { setAttachOpen(false); fileInputRef.current?.click(); }}><FileText className="w-4 h-4 text-primary" /> {tr("Файл")}</button>
                            <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary" onClick={() => { setAttachOpen(false); setGraffitiOpen(true); }}><Brush className="w-4 h-4 text-primary" /> {tr("Граффити")}</button>
                            {/* Опрос — без вложений, как в постах с вопросом. */}
                            <button type="button" disabled={attachments.length > 0} className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary disabled:opacity-40" onClick={() => { setAttachOpen(false); setPollOpts(["", ""]); }}><ListChecks className="w-4 h-4 text-primary" /> {tr("Опрос")}</button>
                          </AnchoredMenu>
                        )}
                      </div>
                      <button type="button" onClick={() => setComposeOpts((v) => !v)} aria-label={tr("Настройки поста")} aria-expanded={composeOpts}
                        className={cn("h-10 w-10 rounded-full bg-surface-2 border border-border flex items-center justify-center", composeOpts && "text-primary border-primary")}>
                        <SlidersHorizontal className="w-4 h-4" />
                      </button>
                      {!composeOpts && safe && <span className="text-caption text-subtle">4+</span>}
                      <button type="button" onClick={publish} disabled={sending || (!text.trim() && !attachments.length)}
                        className="ml-auto h-10 px-5 rounded-full bg-primary text-primary-foreground font-semibold text-small disabled:opacity-40">
                        {sending ? tr("Публикую…") : tr("Опубликовать")}
                      </button>
                    </div>
                    {composeOpts && (
                      <label className="flex items-start gap-2 text-caption text-subtle rounded-lg bg-surface-2 px-3 py-2.5">
                        <input type="checkbox" className="w-4 h-4 mt-0.5 accent-primary" checked={safe} onChange={(e) => setSafe(e.target.checked)} />
                        <span><b className="text-foreground">{tr("Контент 4+")}</b> {canEnableAdult() ? tr("— без мата и материалов для взрослых. Без отметки пост увидят только те, кто включил «18+». Выбор запоминается.") : tr("— без мата и материалов для взрослых. Без отметки пост видят не все. Выбор запоминается.")}</span>
                      </label>
                    )}
                  </>
                )}
              </div>
            </div>
            </SheetPortal>
          )}
        </>
      )}
      {wall ? null : canPost ? (() => {
        const hasDraft = !!text.trim();
        const pickerNode = (
          <Suspense fallback={null}>
            <StickerPicker
              onSelect={(sticker, effect) => { setPickerOpen(false); void sendStickerPost(sticker, effect); }}
              sounds={sounds}
              selectedSoundId={sound?.id ?? null}
              onSelectSound={(s) => { setSound(s); if (s) setPickerOpen(false); }}
              onSelectAction={(a) => { setPickerOpen(false); void sendActionPost(a); }}
              onInsertEmoji={(emoji) => insertComposerEmoji(emoji)}
              standardEmoji={!mobile}
              onDraw={() => { setPickerOpen(false); setGraffitiOpen(true); }}
            />
          </Suspense>
        );
        return (
        <div ref={setComposeNode} className={cn("chat-compose px-4 py-2 md:px-4 md:pt-2 md:pb-0 pad-safe-bottom bg-surface-2 md:bg-transparent border-t border-border md:border-t-0", mintM && "mint-compose-island")}>
          <div className="max-w-4xl mx-auto md:border md:border-border md:rounded-lg md:p-3 md:mb-2">
          {undoBar && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-foreground text-background px-3 py-2">
              <span className="text-sm">{undoBar.comments_count ? tr("Пост удалён вместе с комментариями") : tr("Пост удалён")}</span>
              <button type="button" onClick={undoDelete} className="text-sm font-semibold underline">{tr("Отменить")}</button>
            </div>
          )}
          {sound && (
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-secondary/50 border-l-2 border-primary pl-3 pr-1 py-2">
              <button
                type="button"
                onClick={() => void toggleSticker("compose-sound", sound.url)}
                className="flex-1 min-w-0 flex items-center gap-2 text-left"
                aria-label={playingSoundId === "compose-sound" ? tr("Остановить") : tr("Послушать")}
              >
                <span className="w-7 h-7 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                  {playingSoundId === "compose-sound" ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-primary">{tr("Со звуком")}</span>
                  <span className="block text-sm text-muted-foreground truncate">{sound.name}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => { if (playingSoundId === "compose-sound") stopSticker(); setSound(null); }}
                className="px-2 text-muted-foreground hover:text-foreground"
                aria-label={tr("Убрать звук")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {pollOpts && <div className="mb-2 max-h-[45vh] overflow-y-auto">{pollEditor}</div>}
          {attachments.length > 10 && (
            <p className="mb-1 text-caption text-subtle">{tr("Выбрано {n} — уйдут по 10 в посте", { n: attachments.length })}</p>
          )}
          {attachments.length > 0 && (
            <div className="flex gap-2 mb-2 overflow-x-auto pb-1">
              {attachments.map((a) => (
                <div key={a.id} className="relative shrink-0 w-20 h-20 rounded-lg overflow-hidden bg-surface-2 border border-border">
                  {a.mode === "photo" ? (
                    <button type="button" onClick={() => !a.remote && setEditFor(a)} disabled={sending} className="w-full h-full" aria-label={tr("Редактировать фото")}>
                      <img src={a.url} alt="" className="w-full h-full object-cover" />
                      {!a.remote && <span className="absolute bottom-0.5 left-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center"><Pencil className="w-3 h-3" /></span>}
                    </button>
                  ) : a.mode === "video" ? (
                    <AttachVideoPreview src={a.url} />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-1 px-1 text-center">
                      {a.mode === "audio" ? <Music2 className="w-5 h-5 text-primary" /> : <FileText className="w-5 h-5 text-primary" />}
                      <span className="text-[10px] leading-tight text-muted-foreground line-clamp-2 break-all">{a.file.name}</span>
                    </div>
                  )}
                  <button type="button" onClick={() => dropAttachment(a.id)} disabled={sending}
                    className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center" aria-label={tr("Убрать {name}", { name: a.file.name })}>
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {(recording || recPhase !== "idle") && (
            <div className={cn(
              "mb-2 flex items-center gap-3 px-3 py-2 border-2",
              cancelArmed ? "border-primary bg-primary/10" : "border-border bg-secondary/40"
            )}>
              {recPhase !== "idle" ? (
                <Loader2 className="w-4 h-4 text-primary animate-spin shrink-0" />
              ) : recLocked ? (
                <Lock className="w-4 h-4 text-primary shrink-0" />
              ) : (
                <span className="w-2.5 h-2.5 bg-primary animate-pulse shrink-0" />
              )}
              {recording && (
                <span className={cn("font-mono text-sm", recordKind === "audio" && recSeconds >= MAX_VOICE_SECONDS - 10 && "text-primary font-semibold")}>
                  {String(Math.floor(recSeconds / 60)).padStart(2, "0")}:
                  {String(recSeconds % 60).padStart(2, "0")}
                </span>
              )}
              <span className="text-xs text-muted-foreground flex-1 truncate">
                {recPhase === "starting"
                  ? (recordKind === "video" ? tr("Включаю камеру… держите кнопку") : tr("Включаю микрофон… держите кнопку"))
                  : recPhase === "finishing"
                    ? (cancelArmed ? tr("Отменяю…") : tr("Готовлю к отправке…"))
                    : recLocked
                      ? (recordKind === "video" ? tr("Запись закреплена · до минуты · кнопка — отправить") : tr("Запись закреплена · до 1,5 минуты · кнопка — отправить"))
                      : cancelArmed
                        ? tr("Отпустите — запись отменится")
                        : recordKind === "video"
                          ? (noteShape === "parallelogram" ? tr("Параллелограмм · влево — отмена, вверх — закрепить") : tr("Треугольник · влево — отмена, вверх — закрепить"))
                          : tr("Влево — отмена, вверх — закрепить")}
              </span>
              {cancelArmed && <Trash2 className="w-4 h-4 text-primary shrink-0" />}
              {recording && recPhase === "idle" && (
                <button type="button" onClick={() => void finishLocked(true)} className="w-8 h-8 shrink-0 rounded-md bg-surface-3 text-primary flex items-center justify-center active:opacity-70" aria-label={tr("Отменить запись")}>
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
          {pickerOpen && !mintM && (
            <div ref={pickerRef} className="mb-2 rounded-xl border border-border bg-card overflow-hidden">
              {pickerNode}
            </div>
          )}
          <div className={cn("flex gap-2 items-end", (mintM || mintDesktop) && "mint-compose")}>
            <input ref={photoInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => pick(e, "photo")} />
            <input ref={videoInputRef} type="file" accept="video/*" multiple className="hidden" onChange={(e) => pick(e, "video")} />
            <input ref={audioInputRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac" multiple className="hidden" onChange={(e) => pick(e, "audio")} />
            <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => pick(e, "file")} />

            <div ref={attachRef} className={cn("mint-attach-wrap relative shrink-0", recExpanded && !hasDraft && (mintM || mintDesktop) && "hidden")}>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setAttachOpen((v) => !v)}
                disabled={sending || recording || !!pollOpts}
                className={cn("ui-compose-btn h-11 w-11 rounded-md bg-surface-2 md:bg-transparent border border-border text-foreground hover:bg-surface-3", attachments.length > 0 && "text-primary")}
                aria-label={tr("Прикрепить")}
              >
                {(mintM || mintDesktop) ? <MintIcon name="attach" size={[19, 18]} /> : <Paperclip className="w-5 h-5" />}
              </Button>
              {attachOpen && (
                <AnchoredMenu ref={attachMenuRef} anchor={attachRef} align={(mintM || mintDesktop) ? "right" : "left"} className="w-56">
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachOpen(false); photoInputRef.current?.click(); }}>
                    <ImageIcon className="w-4 h-4 text-primary" /> {tr("Фото")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachOpen(false); videoInputRef.current?.click(); }}>
                    <Video className="w-4 h-4 text-primary" /> {tr("Видео")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachOpen(false); audioInputRef.current?.click(); }}>
                    <Music2 className="w-4 h-4 text-primary" /> {tr("Музыка")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachOpen(false); fileInputRef.current?.click(); }}>
                    <FileText className="w-4 h-4 text-primary" /> {tr("Файл")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachOpen(false); setGraffitiOpen(true); }}>
                    <Brush className="w-4 h-4 text-primary" /> {tr("Граффити")}
                  </button>
                  <button type="button" disabled={attachments.length > 0}
                    className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary disabled:opacity-40"
                    onClick={() => { setAttachOpen(false); setPollOpts(["", ""]); composerRef.current?.focus(); }}>
                    <ListChecks className="w-4 h-4 text-primary" /> {tr("Опрос")}
                  </button>
                </AnchoredMenu>
              )}
            </div>

            <Button
              variant="outline"
              size="icon"
              onClick={() => { if (!pickerOpen && isTouchDevice()) hideKeyboard(); setPickerOpen((v) => !v); }}
              disabled={recording}
              className={cn("mint-stk ui-compose-btn h-11 w-11 shrink-0 rounded-md bg-surface-2 md:bg-transparent border border-border text-foreground hover:bg-surface-3", (pickerOpen || sound) && "text-primary")}
              aria-label={tr("Стикеры, эмодзи, звуки и действия")}
            >
              {(mintM || mintDesktop) ? <MintIcon name="sticker" size={[18, 20]} className="mint-ink" /> : <Smile className="w-5 h-5" />}
            </Button>

            <div className={cn("mint-field-wrap flex-1 relative", recExpanded && !hasDraft && "hidden", fieldAnimRef.current && !recExpanded && "rec-field-in")}>
              <textarea
                ref={composerRef}
                value={text}
                onPaste={onPasteFile}
                onFocus={() => { if (pickerOpen && isTouchDevice()) setPickerOpen(false); }}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Enter" && !e.shiftKey && !isTouchDevice()) {
                    e.preventDefault();
                    void publish();
                  }
                }}
                placeholder={pollOpts ? tr("Вопрос") : attachments.length ? tr("Подпись…") : tr("Написать в канал…")}
                rows={1}
                autoCorrect="on"
                autoCapitalize="sentences"
                spellCheck={!/Android/i.test(navigator.userAgent)}
                enterKeyHint={isTouchDevice() ? "enter" : "send"}
                disabled={sending || recording}
                className="ui-compose-field w-full resize-none overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden bg-surface-2 md:bg-background border border-border rounded-md px-3.5 py-[11px] text-body focus:outline-none focus:border-amber placeholder:text-muted-foreground"
                style={{ maxHeight: "6.5rem" }}
              />
            </div>

            {hasDraft || attachments.length || sound ? (
              <Button
                onClick={() => void publish()}
                onMouseDown={(e) => e.preventDefault()}
                disabled={sending}
                aria-label={tr("Опубликовать")}
                className="ui-compose-send h-11 w-11 p-0 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
                size="icon"
              >
                {sending ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : mintM ? <MintIcon name="send" size={[10, 18]} className="ml-[2px]" /> : (
                  <Send className="w-4 h-4" />
                )}
              </Button>
            ) : (
              <>
                {recExpanded ? (
                  <div className={cn("flex-1 flex items-end justify-around gap-2 min-w-0", recClosing && "rec-panel-out")}>
                    <span className="rec-item relative shrink-0" style={recItemStyle(2)}>
                      {!recording && recPhase === "idle" && !recLocked && (
                        <button type="button" onClick={() => void startHandsFree()} disabled={sending}
                          className="rec-above absolute left-1/2 bottom-full mb-2 -translate-x-1/2 w-9 h-9 rounded-full border bg-surface-2 text-foreground border-border shadow-md flex items-center justify-center active:opacity-80 disabled:opacity-50"
                          aria-label={tr("Записать без рук")} title={tr("Записать без рук")}>
                          <Lock className="w-4 h-4" />
                        </button>
                      )}
                      {recordKind === "audio" && lockIndicator}
                      {recButton("audio")}
                    </span>
                    <span className="rec-item relative shrink-0" style={recItemStyle(1)}>
                      {!recording && recPhase === "idle" && !recLocked && (
                        <span className="rec-above absolute left-1/2 bottom-full mb-2 -translate-x-1/2 flex flex-col items-center gap-2">
                          <button type="button" onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))} disabled={sending}
                            className={cn("w-9 h-9 rounded-full border shadow-md flex items-center justify-center transition-colors",
                              facing === "user" ? "bg-foreground text-background border-foreground" : "bg-surface-2 text-foreground border-border")}
                            title={facing === "user" ? tr("Камера: фронтальная (нажми — задняя)") : tr("Камера: задняя (нажми — фронтальная)")}
                            aria-label={tr("Переключить камеру")} aria-pressed={facing === "user"}>
                            <SwitchCamera className="w-4 h-4" />
                          </button>
                          <button type="button" onClick={toggleNoteFlip} disabled={sending}
                            className="w-9 h-9 rounded-full border bg-surface-2 text-foreground border-border shadow-md flex items-center justify-center"
                            title={tr("Сменить форму видео")}
                            aria-label={noteShape === "parallelogram" ? tr("Параллелограмм") : noteShape === "down" ? tr("Треугольник вершиной вниз") : tr("Треугольник вершиной вверх")}>
                            <VideoNoteShapeIcon shape={noteShape} size={16} />
                          </button>
                        </span>
                      )}
                      {recordKind === "video" && lockIndicator}
                      {recButton("video")}
                    </span>
                    <span className="rec-item relative shrink-0" style={recItemStyle(0)}>
                      <button type="button" onClick={collapseRec} disabled={recording || recLocked || recPhase !== "idle"}
                        className="ui-compose-btn h-11 w-11 shrink-0 rounded-md border bg-surface-2 text-foreground border-border flex items-center justify-center disabled:opacity-40"
                        aria-label={tr("Свернуть")} title={tr("Свернуть")}>
                        <X className="w-5 h-5" />
                      </button>
                    </span>
                  </div>
                ) : (
                  <span className="relative shrink-0 md:ml-3">
                    {lockIndicator}
                    {recButton("audio", true)}
                  </span>
                )}
              </>
            )}
          </div>
          {pickerOpen && mintM && (
            <div ref={pickerRef} className="mint-sticker-sheet">
              {pickerNode}
            </div>
          )}
          </div>
        </div>
        );
      })() : channel && !subscribed ? (
        // Только когда канал уже загружен: пока роль неизвестна, «не подписан»
        // ещё не факт — кнопка мелькала на мгновение у подписчиков и админов.
        // Подписчику кнопка не нужна — она стояла и после подписки, потому что
        // ветка была просто «не админ». Отписка — в инфо-модалке канала.
        <>
          <div aria-hidden className="channel-veil channel-veil-bar" />
          <div className="absolute left-0 right-0 bottom-0 z-20 pad-safe-bottom px-3 pt-3">
            <button type="button" onClick={subscribe} className="w-full h-11 rounded-md bg-primary text-primary-foreground font-semibold">
              {tr("Подписаться")}
            </button>
          </div>
        </>
      ) : (
        <div aria-hidden className="channel-veil" />
      )}

      {infoOpen && wall && wallState && (
        <WallInfo
          state={wallState}
          onClose={() => setInfoOpen(false)}
          onChanged={setWallState}
          onOpenProfile={(id) => { setInfoOpen(false); setProfileFor(id); }}
          onHide={async () => {
            setInfoOpen(false);
            if (await setSection("wall", false)) { toast(tr("Скрыто. Вернуть можно в «Профиль» → «Внешний вид» → «Разделы»")); navigate("/chat"); }
            else toast.error(tr("Не получилось"));
          }}
        />
      )}
      {infoOpen && channel && !wall && (
        <ChannelInfo
          channel={channel}
          userId={userId}
          onClose={() => setInfoOpen(false)}
          onLeave={leave}
          onDelete={removeChannel}
          onChanged={(c) => setChannel(c)}
          onWallpaper={() => { setInfoOpen(false); setWallpaperOpen(true); }}
        />
      )}
      {wallpaperOpen && wpInfo && !wall && (
        <WallpaperSheet chat={wpInfo} canShared={channel?.my_role === "owner" || channel?.my_role === "admin"}
          onClose={() => setWallpaperOpen(false)} onChanged={loadWallpaper} />
      )}
      {editFor && (
        <Suspense fallback={null}><PhotoEditor file={editFor.file} onCancel={() => setEditFor(null)} onDone={(f) => applyEdit(editFor, f)} /></Suspense>
      )}
      {shareFor && (
        <ShareToChat
          open
          text=""
          title={tr("Поделиться постом")}
          onClose={() => setShareFor(null)}
          onSend={(targets, comment) => forwardPost(shareFor, targets, comment)}
          onShareOutside={() => void sharePostOutside(shareFor)}
          onShareToWall={!wall && isAdmin ? () => setRepostFor(shareFor) : undefined}
        />
      )}

      {viewer && (
        <Suspense fallback={null}><ImageViewer
          items={viewer.items}
          index={viewer.index}
          onIndex={(i) => setViewer((v) => (v ? { ...v, index: i } : v))}
          onClose={() => setViewer(null)}
          actions={[
            { label: tr("Добавить в сохранёнки"), icon: <Bookmark className="w-5 h-5 text-primary" />, onClick: async () => {
              const cur = viewer.items[viewer.index];
              if (!cur) return;
              try { const r = await api.addSavedImage(cur.messageId); toast.success(r.already ? tr("Уже в сохранёнках") : tr("Добавлено в сохранёнки"), { description: tr("Сохранёнки лежат в профиле — кому они видны, настраивается в разделе «Конфиденциальность»") }); }
              catch (e: any) { toast.error(e?.message || tr("Не удалось сохранить")); }
            } },
            { label: tr("Скачать"), icon: <Download className="w-5 h-5 text-subtle" />, onClick: async () => {
              const cur = viewer.items[viewer.index];
              if (!cur) return;
              const url = cur.raw.startsWith("s3://") ? await api.signMedia(cur.raw) : mediaUrl(cur.raw);
              window.open(url, "_blank");
            } },
          ]}
        /></Suspense>
      )}
      <ReactionPicker
        open={!!reactPickFor}
        onClose={() => setReactPickFor(null)}
        onPick={(key, pick) => { const post = posts.find((p) => p.id === reactPickFor); if (post) react(post, key, pick); }}
        returnTo={wall ? { path: "/wall" } : { path: "/chat", state: { chatId: channelId, kind: "channel", title: channel?.name } }}
      />

      <PlaylistPicker tracks={playlistFor} onClose={() => setPlaylistFor(null)} />
      {menuFor && (
        <SheetPortal>
        <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end" onClick={() => { if (Date.now() - menuOpenedAtRef.current > 500) setMenuFor(null); }}>
          <div className="bg-card border-t-2 border-border pad-safe-bottom py-1" onClick={(e) => e.stopPropagation()}>
            {!!menuFor.content?.trim() && (
              <button type="button" onClick={() => { const p = menuFor; setMenuFor(null); void copyPostText(p); }} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                <Copy className="w-5 h-5 text-muted-foreground" /> {tr("Копировать текст")}
              </button>
            )}
            {(menuFor.video_url || (menuFor.file_url && isVideoFile(menuFor.file_name, menuFor.file_url))) && (
              <button type="button" onClick={() => {
                const p = menuFor;
                setMenuFor(null);
                const file = p.file_url && isVideoFile(p.file_name, p.file_url);
                resolveMediaUrl((file ? p.file_url : p.video_url) as string)
                  .then((u) => saveFileToDevice(u, file && p.file_name ? p.file_name : `video-${p.id.slice(0, 8)}.mp4`))
                  .catch(() => toast.error(tr("Не удалось скачать файл")));
              }} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                <Download className="w-5 h-5 text-muted-foreground" /> {tr("Скачать видео")}
              </button>
            )}
            {wall && (menuFor.content || "").trim() && (() => {
              const p = menuFor;
              const ts = trState(p);
              return (
                <button type="button" onClick={() => {
                  setMenuFor(null);
                  if (!ts.has) void translatePost(p, true);
                  else if (!ts.on) { setForcedTr((s) => new Set(s).add(p.id)); setOrigShown((s) => { const n = new Set(s); n.delete(p.id); return n; }); }
                  else toggleOrig(p.id);
                }} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                  <Languages className="w-5 h-5 text-muted-foreground" /> {ts.shown ? tr("Показать оригинал") : ts.has ? tr("Показать перевод") : tr("Перевести")}
                </button>
              );
            })()}
            {/* Жалоба на сам пост — модераторам (App Store 1.2), не только на автора. */}
            {menuFor.sender?.id !== userId && (
              <button type="button" onClick={() => { setReportPost(menuFor); setMenuFor(null); }} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                <Flag className="w-5 h-5 text-muted-foreground" /> {tr("Пожаловаться на пост")}
              </button>
            )}
            {menuFor.sender?.id !== userId && (
              <button type="button" onClick={() => void hideAuthor(menuFor)} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                <EyeOff className="w-5 h-5 text-muted-foreground" /> {tr("Скрыть автора {name}", { name: menuFor.sender?.username ?? "" })}
              </button>
            )}
            {/* Уведомления о его постах — если они вообще включены (настройки → уведомления). */}
            {wall && menuFor.sender?.id && menuFor.sender.id !== userId && wallState?.notify !== false && (
              <button type="button" onClick={() => void toggleNotifyAuthor(menuFor)} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                {wallState?.notify_muted?.includes(menuFor.sender.id)
                  ? <><Bell className="w-5 h-5 text-muted-foreground" /> {tr("Уведомлять о постах {name}", { name: menuFor.sender.username ?? "" })}</>
                  : <><BellOff className="w-5 h-5 text-muted-foreground" /> {tr("Не уведомлять о постах {name}", { name: menuFor.sender.username ?? "" })}</>}
              </button>
            )}
            {wallAdmin && (
              <>
                <button type="button" onClick={() => void adminPost(menuFor, { hidden: !menuFor.wall_hidden })} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                  {menuFor.wall_hidden ? <Eye className="w-5 h-5 text-muted-foreground" /> : <EyeOff className="w-5 h-5 text-muted-foreground" />}
                  {menuFor.wall_hidden ? tr("Показать пост всем") : tr("Скрыть пост (админ)")}
                </button>
                <button type="button" onClick={() => void adminPost(menuFor, { wall_safe: !menuFor.wall_safe })} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                  <ShieldCheck className="w-5 h-5 text-muted-foreground" /> {menuFor.wall_safe ? tr("Снять отметку «4+»") : tr("Отметить как «4+»")}
                </button>
                {menuFor.sender?.id !== userId && (
                  <button type="button" onClick={() => void banAuthor(menuFor)} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary text-destructive">
                    <Ban className="w-5 h-5" /> {tr("Запретить {name} писать…", { name: menuFor.sender?.username ?? "" })}
                  </button>
                )}
              </>
            )}
            {/* Свой пост — править в первые сутки (сервер проверит сам), опрос — нет. */}
            {wall && menuFor.sender?.id === userId && !menuFor.poll && Date.now() - new Date(menuFor.created_at).getTime() < WALL_EDIT_MS && (
              <button type="button" onClick={() => { const p = menuFor; setMenuFor(null); setEditPost(p); setEditText(p.content || ""); }} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary">
                <Pencil className="w-5 h-5 text-muted-foreground" /> {tr("Изменить")}
              </button>
            )}
            {(wallAdmin || menuFor.sender?.id === userId) && (
              <button type="button" onClick={() => { const p = menuFor; setMenuFor(null); startDelete(p); }} className="w-full px-4 py-3 text-left text-body flex items-center gap-3 active:bg-secondary text-destructive">
                <Trash2 className="w-5 h-5" /> {tr("Удалить пост")}
              </button>
            )}
            <button type="button" onClick={() => setMenuFor(null)} className="w-full px-4 py-3 text-left text-body text-muted-foreground">{tr("Отмена")}</button>
          </div>
        </div>
        </SheetPortal>
      )}
      {graffitiOpen && <Suspense fallback={null}><GraffitiSheet onClose={() => setGraffitiOpen(false)} onPick={(g) => void attachGraffiti(g)} /></Suspense>}
      {editPost && (
        <SheetPortal>
        <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end" onClick={() => !editSaving && setEditPost(null)}>
          <div className="bg-card border-t-2 border-border pad-safe-bottom px-4 py-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <p className="font-semibold flex items-center gap-2"><Pencil className="w-5 h-5 text-primary" /> {tr("Изменить пост")}</p>
            <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={5} autoFocus disabled={editSaving}
              className="w-full resize-none bg-surface-2 border border-border rounded-md px-3.5 py-3 text-body outline-none focus:border-amber max-h-64" />
            {wall && <p className="text-caption text-subtle">{tr("Пост можно изменить в течение суток после публикации.")}</p>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setEditPost(null)} disabled={editSaving} className="h-10 px-4 rounded-full text-small text-muted-foreground">{tr("Отмена")}</button>
              <button type="button" onClick={() => void saveEdit()} disabled={editSaving || !editText.trim()}
                className="h-10 px-5 rounded-full bg-primary text-primary-foreground font-semibold text-small disabled:opacity-40">
                {editSaving ? tr("Сохраняю…") : tr("Сохранить")}
              </button>
            </div>
          </div>
        </div>
        </SheetPortal>
      )}
      {repostFor && (
        <RepostSheet post={repostFor} onClose={() => setRepostFor(null)} onConfirm={(safeFlag) => void doRepost(repostFor, safeFlag)} />
      )}
      {profileFor && <UserProfileModal userId={profileFor} onClose={() => setProfileFor(null)} />}
      {/* В body: внутри ленты слой ниже нижнего меню, и оно закрывало «Отправить жалобу». */}
      {reportPost && <SheetPortal><ReportSheet target={{ type: "message", id: reportPost.id }} title={tr("Жалоба на пост")} onClose={() => setReportPost(null)} /></SheetPortal>}

      {commentsFor && (
        <CommentsSheet
          post={commentsFor}
          canComment={wall ? !banned : subscribed}
          bannedText={wall ? tr("Вам запретили писать на Стену") : undefined}
          onAuthor={wall ? (id) => setProfileFor(id) : undefined}
          onClose={() => setCommentsFor(null)}
          onCountChange={(n) => setPosts((prev) => prev.map((p) => (p.id === commentsFor.id ? { ...p, comments_count: n } : p)))}
          userId={userId}
          canModerate={wall ? wallAdmin : isAdmin}
        />
      )}
    </div>
  );
};

/** Звук в списке выбора — с проигрыванием. */
/** Шторка поверх экрана — порталом на body: экран с анимацией перехода
 *  (transform) запирал её в своём слое, и плавающая панель вкладок «Мяты»
 *  ложилась поверх низа шторки (поле ввода, кнопки). */
const SheetPortal = ({ children }: { children: React.ReactNode }) => createPortal(children, document.body);

/** Сколько автор может править пост на Стене (сервер: WALL_EDIT_WINDOW). */
const WALL_EDIT_MS = 24 * 60 * 60 * 1000;

/** Комментарий к посту; parent — на какой отвечает (ветки). Удалённый
 *  приходит заглушкой, только если на него есть ответы. */
interface PostCommentRow {
  id: string;
  parent: string | null;
  author: { id: string; username: string; avatar_url?: string | null } | null;
  content: string;
  created_at: string;
  deleted?: boolean;
  /** Вложение: фото или музыка (один файл). */
  file_url?: string; file_name?: string; file_kind?: "image" | "audio" | ""; file_width?: number | null; file_height?: number | null;
  /** Свои эмодзи из наборов в тексте (custom_emoji). */
  entities?: TextEntity[];
}

const isTouchDevice = () =>
  Capacitor.isNativePlatform() || (typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);

/** Кнопка у поля ввода, тап по которой не снимает с поля фокус — клавиатура
 *  не прячется (на скрепке «сворачивается клавиатура»). Как у «Отправить» в
 *  чате: на iOS фокус держит только отменённый touchend, а он гасит и click,
 *  поэтому на касании действие — из touchend, click остаётся мыши. */
const keepFocusTap = (fn: () => void) => {
  let touchAt = 0;
  return {
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onTouchEnd: (e: React.TouchEvent) => { e.preventDefault(); touchAt = Date.now(); fn(); },
    onClick: () => { if (Date.now() - touchAt > 500) fn(); },
  };
};

/** Фото в комментарии: небольшое превью по пропорциям, тап — на весь экран. */
const CommentImage = ({ raw, w, h, onOpen }: { raw: string; w?: number | null; h?: number | null; onOpen: (url: string) => void }) => {
  const url = useMediaUrl(raw);
  const ratio = w && h ? w / h : 1;
  const box = ratio >= 1 ? { width: 220, height: Math.round(220 / ratio) } : { width: Math.round(220 * ratio), height: 220 };
  return (
    <button type="button" onClick={() => url && onOpen(url)} className="mt-1 block rounded-lg overflow-hidden bg-black/10" style={box} aria-label={tr("Открыть фото")}>
      {url && <img src={url} alt="" loading="lazy" className="w-full h-full object-cover" />}
    </button>
  );
};

/** Музыка в комментарии — играет общим плеером. */
const CommentAudio = ({ id, raw, name }: { id: string; raw: string; name: string }) => {
  const s = usePlayer();
  const mine = currentTrack()?.id === id;
  const title = name.replace(/\.[a-z0-9]{2,5}$/i, "") || tr("Трек");
  return (
    <button type="button" onClick={() => (mine ? void togglePlay() : void playQueue([{ id, raw, title }], 0))}
      className="mt-1 flex items-center gap-2 max-w-full rounded-lg bg-surface-4 pl-1.5 pr-3 py-1.5 text-left active:opacity-80">
      <span className="w-8 h-8 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
        {mine && s.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </span>
      <span className="min-w-0 text-sm truncate">{title}</span>
    </button>
  );
};

/** Глубже — без отступа: на узком экране ветка иначе уезжает в столбик. */
const COMMENT_MAX_DEPTH = 3;
/** Ветка с бо́льшим числом ответов сначала свёрнута. */
const COMMENT_FOLD_FROM = 3;

/**
 * Комментарии к посту — ветками: ответ стоит под тем, на что отвечает, со
 * сдвигом и линией слева; длинные ветки свёрнуты («Показать ответы»). Глубже
 * трёх уровней сдвиг не растёт, а у ответа пишется, кому он. Удалённый
 * комментарий с ответами остаётся заглушкой — ответы не теряют, к чему они.
 */
const CommentsSheet = ({ post, canComment, bannedText, onAuthor, onClose, onCountChange, userId, canModerate }: {
  post: Post; canComment: boolean; bannedText?: string; onAuthor?: (id: string) => void; onClose: () => void; onCountChange: (n: number) => void;
  userId: string; canModerate: boolean;
}) => {
  const [comments, setComments] = useState<PostCommentRow[]>([]);
  const [text, setText] = useState("");
  // Свои эмодзи в поле: где стоят; правка текста сдвигает их, задетые — забываются.
  const [custom, setCustom] = useState<CustomEmojiRange[]>([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const downOnBackdrop = useRef(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<PostCommentRow | null>(null);
  // Вложение: фото или музыка (один файл), загрузка — при отправке.
  const [attach, setAttach] = useState<{ file: File; kind: "image" | "audio"; preview?: string } | null>(null);
  const [attachMenu, setAttachMenu] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
  const pickAttach = (e: React.ChangeEvent<HTMLInputElement>, kind: "image" | "audio") => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setAttach((prev) => { if (prev?.preview) URL.revokeObjectURL(prev.preview); return { file: f, kind, preview: kind === "image" ? URL.createObjectURL(f) : undefined }; });
  };
  const dropAttach = () => setAttach((prev) => { if (prev?.preview) URL.revokeObjectURL(prev.preview); return null; });
  // Ветки, которые человек развернул или свернул сам (иначе — по длине).
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(inputRef, text, 112);
  const onType = (next: string, caret: number | null) => {
    if (custom.length && next !== text) {
      const max = Math.min(text.length, next.length);
      let pre = 0;
      while (pre < max && text.charCodeAt(pre) === next.charCodeAt(pre)) pre++;
      let suf = 0;
      while (suf < max - pre && text.charCodeAt(text.length - 1 - suf) === next.charCodeAt(next.length - 1 - suf)) suf++;
      if (caret != null) { suf = Math.min(suf, Math.max(0, next.length - caret)); pre = Math.min(pre, text.length - suf, next.length - suf); }
      const oldEnd = text.length - suf, delta = next.length - text.length;
      setCustom(custom.filter((r) => r.offset + r.length <= pre || r.offset >= oldEnd)
        .map((r) => (r.offset >= oldEnd ? { ...r, offset: r.offset + delta } : r)));
    }
    setText(next);
  };
  /** Эмодзи из панели — в место курсора. На телефоне клавиатуру не зовём:
   *  панель остаётся, можно выбрать несколько подряд (как в чате). */
  const insertEmoji = (emoji: string, ce?: { id: string; url?: string }) => {
    const ta = inputRef.current;
    const s0 = ta?.selectionStart ?? text.length, e0 = ta?.selectionEnd ?? text.length;
    const delta = emoji.length - (e0 - s0);
    const next = custom.filter((r) => r.offset + r.length <= s0 || r.offset >= e0)
      .map((r) => (r.offset >= e0 ? { ...r, offset: r.offset + delta } : r));
    if (ce) next.push({ offset: s0, length: emoji.length, emoji_id: ce.id, url: ce.url });
    setCustom(next);
    setText(text.slice(0, s0) + emoji + text.slice(e0));
    const pos = s0 + emoji.length;
    if (!ta || isTouchDevice()) return;
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(pos, pos); });
  };
  const toggleEmoji = () => {
    if (emojiOpen) { setEmojiOpen(false); if (isTouchDevice()) inputRef.current?.focus(); return; }
    setAttachMenu(false);
    // Панель вместо клавиатуры: на телефоне клавиатуру убираем.
    if (isTouchDevice()) inputRef.current?.blur();
    setEmojiOpen(true);
  };
  const apply = useCallback((list: PostCommentRow[]) => {
    setComments(list);
    onCountChange(list.filter((c) => !c.deleted).length); // счётчик под постом — сразу по факту
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const load = useCallback(async () => {
    try { apply(await api.getPostComments(post.id)); } finally { setLoading(false); }
  }, [post.id, apply]);
  useEffect(() => { load(); }, [load]);
  // Открытые комментарии подтягиваем, пока шторка видна: чужие появляются сами.
  useEffect(() => {
    const t = setInterval(() => { api.getPostComments(post.id).then(apply).catch(() => {}); }, 5000);
    return () => clearInterval(t);
  }, [post.id, apply]);

  const byId = useMemo(() => new Map(comments.map((c) => [c.id, c])), [comments]);
  const kids = useMemo(() => {
    const m = new Map<string, PostCommentRow[]>();
    for (const c of comments) if (c.parent && byId.has(c.parent)) m.set(c.parent, [...(m.get(c.parent) || []), c]);
    return m;
  }, [comments, byId]);
  const roots = useMemo(() => comments.filter((c) => !c.parent || !byId.has(c.parent)), [comments, byId]);
  const countDown = (id: string): number => (kids.get(id) || []).reduce((n, k) => n + (k.deleted ? 0 : 1) + countDown(k.id), 0);
  const rootOf = (c: PostCommentRow): string => { let x = c; while (x.parent && byId.has(x.parent)) x = byId.get(x.parent)!; return x.id; };

  const add = async () => {
    const body = text.trim();
    if ((!body && !attach) || sending) return;
    const lead = text.length - text.trimStart().length;
    const entities = custom.map((r) => ({ type: "custom_emoji" as const, offset: r.offset - lead, length: r.length, emoji_id: r.emoji_id }))
      .filter((r) => r.offset >= 0 && r.offset + r.length <= body.length);
    setSending(true);
    try {
      let file: Parameters<typeof api.addPostComment>[3];
      if (attach) {
        setProgress(0);
        const src = attach.kind === "image" ? await compressImage(attach.file) : attach.file;
        const up = await api.uploadFile(src, undefined, (p) => setProgress(p));
        file = { file_url: up.file_url, file_name: up.file_name || attach.file.name, file_kind: attach.kind, file_size: up.file_size, file_width: up.width ?? null, file_height: up.height ?? null };
      }
      await api.addPostComment(post.id, body, replyTo?.id, file, entities);
      dropAttach();
      // Ответили в свёрнутую ветку — разворачиваем, чтобы ответ было видно.
      if (replyTo) setFolds((f) => ({ ...f, [rootOf(replyTo)]: true }));
      setText("");
      setCustom([]);
      setReplyTo(null);
      apply(await api.getPostComments(post.id, true));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось"));
    } finally {
      setSending(false);
      setProgress(null);
    }
  };
  const del = async (id: string) => {
    try {
      await api.deletePostComment(id);
      if (replyTo?.id === id) setReplyTo(null);
      apply(await api.getPostComments(post.id, true));
    } catch (e: any) { toast.error(e?.message || tr("Ошибка")); }
  };
  const reply = (c: PostCommentRow) => {
    setReplyTo(c);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  };

  const node = (c: PostCommentRow, depth: number): ReactElement => {
    const children = kids.get(c.id) || [];
    const parent = c.parent ? byId.get(c.parent) : undefined;
    const mine = !!c.author && c.author.id === userId;
    // Свёрнуто: ветка длинная и человек её не разворачивал (только у корней).
    const total = depth === 0 ? countDown(c.id) : 0;
    const folded = depth === 0 && children.length > 0 && !(folds[c.id] ?? total < COMMENT_FOLD_FROM);
    return (
      <div key={c.id}>
        <div className="flex gap-2">
          {c.deleted || !c.author
            ? <span className="w-7 h-7 shrink-0 rounded-full bg-surface-4" aria-hidden />
            : <Identicon id={c.author.id} avatarUrl={c.author.avatar_url} className="w-7 h-7 shrink-0" />}
          <div className="flex-1 min-w-0">
            {c.deleted ? (
              <p className="text-sm italic text-muted-foreground py-1">{tr("Комментарий удалён")}</p>
            ) : (
              <>
                <p className="text-sm">
                  {onAuthor && c.author?.id ? <button type="button" className="font-bold active:opacity-70" onClick={() => onAuthor(c.author!.id)}>{c.author.username}</button> : <b>{c.author?.username}</b>}
                  {/* Глубже предела отступ не растёт — пишем, кому ответ. */}
                  {depth > COMMENT_MAX_DEPTH && parent?.author && <span className="text-xs text-muted-foreground"> → {parent.author.username}</span>}
                  {" "}<span className="text-xs text-muted-foreground">{fmtTime(c.created_at)}</span>
                </p>
                {c.content && <p className="text-sm break-words whitespace-pre-wrap">{c.entities?.length
                  ? <FormattedText text={c.content} entities={c.entities} seed={c.id} /> : <Linkify text={c.content} />}</p>}
                {c.file_url && c.file_kind === "image" && <CommentImage raw={c.file_url} w={c.file_width} h={c.file_height} onOpen={setViewer} />}
                {c.file_url && c.file_kind === "audio" && <CommentAudio id={`comment-${c.id}`} raw={c.file_url} name={c.file_name || ""} />}
                <div className="flex items-center gap-4 mt-0.5 text-xs text-muted-foreground">
                  {canComment && <button type="button" onClick={() => reply(c)} className="font-medium active:opacity-70">{tr("Ответить")}</button>}
                  {(mine || canModerate) && (
                    <button type="button" onClick={() => void del(c.id)} className="active:opacity-70 flex items-center gap-1" aria-label={tr("Удалить")}>
                      <Trash2 className="w-3.5 h-3.5" /> {tr("Удалить")}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        {children.length > 0 && (
          folded ? (
            <button type="button" onClick={() => setFolds((f) => ({ ...f, [c.id]: true }))}
              className="ml-9 mt-1.5 text-xs font-semibold text-primary active:opacity-70">
              {tr("Показать ответы: {n}", { n: total })}
            </button>
          ) : (
            <div className={cn("mt-2 space-y-3", depth < COMMENT_MAX_DEPTH && "ml-3.5 pl-3 border-l-2 border-border")}>
              {children.map((k) => node(k, depth + 1))}
              {depth === 0 && total >= COMMENT_FOLD_FROM && (
                <button type="button" onClick={() => setFolds((f) => ({ ...f, [c.id]: false }))}
                  className="text-xs font-semibold text-muted-foreground active:opacity-70">
                  {tr("Скрыть ответы")}
                </button>
              )}
            </div>
          )
        )}
      </div>
    );
  };

  // Порталом на body: экран с анимацией перехода (transform) запирал шторку в
  // своём слое, и плавающая панель вкладок «Мяты» ложилась поверх поля ввода
  // комментария (баг-репорт 11cfe970).
  return createPortal(
    // Закрывает только касание, начатое на фоне: клик, «съехавший» на фон
    // после перестройки шторки, — нет.
    <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end"
      onPointerDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnBackdrop.current) onClose(); }}>
      <div className="bg-card border-t border-border rounded-t-[28px] max-h-[75%] flex flex-col pad-safe-bottom shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-muted-foreground/35" aria-hidden="true" />
        <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0">
          <MessageCircle className="w-5 h-5 text-primary" />
          <span className="font-semibold flex-1">{tr("Комментарии")}</span>
          <button type="button" onClick={onClose}><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {loading ? (
            <p className="text-sm text-muted-foreground text-center py-6">{tr("Загрузка…")}</p>
          ) : roots.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">{tr("Пока нет комментариев")}</p>
          ) : (
            roots.map((c) => node(c, 0))
          )}
        </div>
        {canComment ? (
          <div className="border-t border-border shrink-0">
            {replyTo && (
              <div className="flex items-center gap-2 px-3 pt-2 text-xs">
                <span className="w-0.5 self-stretch rounded-full bg-primary" aria-hidden />
                <span className="flex-1 min-w-0 truncate text-muted-foreground">
                  {tr("Ответ {name}", { name: replyTo.author?.username || "" })}: <span className="text-foreground">{replyTo.content}</span>
                </span>
                <button type="button" onClick={() => setReplyTo(null)} className="p-1 text-muted-foreground" aria-label={tr("Не отвечать")}><X className="w-4 h-4" /></button>
              </div>
            )}
            {attach && (
              <div className="flex items-center gap-2 px-3 pt-2">
                {attach.kind === "image" && attach.preview
                  ? <img src={attach.preview} alt="" className="w-12 h-12 rounded-md object-cover shrink-0" />
                  : <span className="w-12 h-12 rounded-md bg-surface-4 flex items-center justify-center shrink-0"><Music2 className="w-5 h-5 text-primary" /></span>}
                <span className="flex-1 min-w-0 text-xs text-muted-foreground truncate">
                  {progress !== null ? tr("Загружаю… {n}%", { n: progress }) : attach.file.name}
                </span>
                <button type="button" onClick={dropAttach} disabled={sending} className="p-1 text-muted-foreground" aria-label={tr("Убрать вложение")}><X className="w-4 h-4" /></button>
              </div>
            )}
            <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickAttach(e, "image")} />
            <input ref={audioRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac" className="hidden" onChange={(e) => pickAttach(e, "audio")} />
            <div className="flex items-end gap-2.5 px-3 py-3">
              <button type="button" {...keepFocusTap(toggleEmoji)} disabled={sending} aria-label={tr("Эмодзи")} aria-pressed={emojiOpen}
                className={cn("w-11 h-11 rounded-full shrink-0 flex items-center justify-center bg-secondary text-muted-foreground shadow-sm disabled:opacity-40", emojiOpen && "text-primary")}>
                <Smile className="w-5 h-5" />
              </button>
              <div className="relative flex-1 min-w-0 flex items-end rounded-full bg-secondary shadow-sm focus-within:ring-1 focus-within:ring-primary/50">
                <div className="relative flex-1 min-w-0 flex">
                  <textarea ref={inputRef} value={text} onChange={(e) => onType(e.target.value, e.target.selectionStart)} rows={1}
                    onFocus={() => { if (emojiOpen && isTouchDevice()) window.setTimeout(() => setEmojiOpen(false), 150); }}
                    placeholder={replyTo ? tr("Ответ…") : attach ? tr("Подпись…") : tr("Сообщение")}
                    className={cn("flex-1 min-w-0 resize-none bg-transparent pl-4 pr-1 py-2.5 outline-none max-h-28", custom.length > 0 && "compose-has-custom")} />
                  {custom.length > 0 && <ComposeMirror text={text} ranges={custom} target={inputRef} />}
                </div>
                <div className="relative shrink-0">
                <button type="button" {...keepFocusTap(() => { setEmojiOpen(false); setAttachMenu((v) => !v); })} disabled={sending} aria-label={tr("Прикрепить")}
                  className={cn("w-10 h-10 mr-0.5 mb-0.5 rounded-full flex items-center justify-center bg-card text-muted-foreground disabled:opacity-40", attach && "text-primary")}>
                  <Paperclip className="w-5 h-5" />
                </button>
                {attachMenu && (
                  <div className="absolute bottom-full right-0 mb-2 w-40 bg-surface-1 border border-border rounded-lg overflow-hidden z-10">
                    <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary" onClick={() => { setAttachMenu(false); photoRef.current?.click(); }}><ImageIcon className="w-4 h-4 text-primary" /> {tr("Фото")}</button>
                    <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary" onClick={() => { setAttachMenu(false); audioRef.current?.click(); }}><Music2 className="w-4 h-4 text-primary" /> {tr("Музыка")}</button>
                  </div>
                )}
                </div>
              </div>
              <button type="button" onClick={() => void add()} disabled={(!text.trim() && !attach) || sending} aria-label={tr("Отправить")} className="w-11 h-11 rounded-full shrink-0 flex items-center justify-center bg-primary text-primary-foreground shadow-sm disabled:opacity-40">
                {sending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
              </button>
            </div>
            {emojiOpen && (
              <div className="h-[280px] max-h-[40vh] border-t border-border flex flex-col">
                <Suspense fallback={null}>
                  <EmojiPanel onPick={insertEmoji} standard={!isTouchDevice()} className="flex-1" />
                </Suspense>
              </div>
            )}
          </div>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground border-t border-border">{bannedText || tr("Подпишитесь, чтобы комментировать")}</p>
        )}
      </div>
      {viewer && (
        <div className="fixed inset-0 z-[90] bg-black/90 flex items-center justify-center p-4" onClick={(e) => { e.stopPropagation(); setViewer(null); }}>
          <img src={viewer} alt="" className="max-w-full max-h-full object-contain" />
          <button type="button" onClick={() => setViewer(null)} className="absolute top-[calc(var(--sat,0px)+12px)] right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center" aria-label={tr("Закрыть")}><X className="w-5 h-5" /></button>
        </div>
      )}
    </div>,
    document.body,
  );
};

/** Сведения о Стене: скрытые авторы (вернуть), у админа — баны (снять), выключить Стену. */
const WallInfo = ({ state, onClose, onChanged, onOpenProfile, onHide }: {
  state: WallState; onClose: () => void; onChanged: (s: WallState) => void; onOpenProfile: (id: string) => void; onHide: () => void;
}) => {
  const [bans, setBans] = useState<Awaited<ReturnType<typeof api.getWallBans>> | null>(null);
  useEffect(() => {
    if (state.is_admin) api.getWallBans().then(setBans).catch(() => setBans([]));
  }, [state.is_admin]);
  const unmute = async (id: string) => {
    try { onChanged(await api.muteWallAuthor(id, false)); } catch { toast.error(tr("Не получилось")); }
  };
  const setTranslate = async (on: boolean) => {
    onChanged({ ...state, translate: on });
    try { onChanged(await api.setWallTranslate(on)); } catch { onChanged({ ...state, translate: !on }); toast.error(tr("Не получилось")); }
  };
  const unban = async (id: string) => {
    try { await api.unbanWallUser(id); setBans((b) => (b || []).filter((x) => x.profile.id !== id)); } catch { toast.error(tr("Не получилось")); }
  };
  return (
    <SheetPortal>
    <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end" onClick={onClose}>
      <div className="bg-card border-t-2 border-border max-h-[80%] flex flex-col pad-safe-bottom" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0">
          <Newspaper className="w-5 h-5 text-primary" />
          <span className="font-semibold flex-1">{tr("Стена")}</span>
          <button type="button" onClick={onClose}><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 text-sm">
          <p className="text-muted-foreground">{canEnableAdult() ? tr("Общая лента: пишут все, читают все. Посты без отметки «Контент 4+» видят только те, кто включил «Показывать 18+».") : tr("Общая лента: пишут все, читают все. Посты без отметки «Контент 4+» видят не все.")}</p>
          <label className={cn("flex items-start gap-3", state.translate_available === false ? "opacity-60" : "cursor-pointer")}>
            <input type="checkbox" className="w-4 h-4 mt-0.5 accent-primary shrink-0" checked={!!state.translate} disabled={state.translate_available === false}
              onChange={(e) => void setTranslate(e.target.checked)} />
            <span>
              <b className="font-semibold">{tr("Переводить посты на мой язык")}</b>
              <span className="block text-muted-foreground">{state.translate_available === false
                ? tr("Перевод пока не настроен")
                : tr("Посты на другом языке показываются в переводе. Нажмите «перевод» под постом, чтобы увидеть оригинал. Любой пост можно перевести и через меню «⋯».")}</span>
            </span>
          </label>
          <div>
            <p className="font-semibold mb-1">{tr("Скрытые авторы")}</p>
            {state.muted_authors.length === 0 ? <p className="text-muted-foreground">{tr("Никого — всё видно")}</p> : state.muted_authors.map((a) => (
              <div key={a.id} className="flex items-center gap-2 py-1.5">
                <button type="button" onClick={() => onOpenProfile(a.id)} className="flex-1 text-left truncate">{a.username}</button>
                <button type="button" onClick={() => void unmute(a.id)} className="text-primary font-medium">{tr("Вернуть")}</button>
              </div>
            ))}
          </div>
          {state.is_admin && (
            <div>
              <p className="font-semibold mb-1">{tr("Запреты (админ)")}</p>
              {bans === null ? <p className="text-muted-foreground">{tr("Загрузка…")}</p> : bans.length === 0 ? <p className="text-muted-foreground">{tr("Никому не запрещено")}</p> : bans.map((b) => (
                <div key={b.profile.id} className="flex items-center gap-2 py-1.5">
                  <button type="button" onClick={() => onOpenProfile(b.profile.id)} className="flex-1 min-w-0 text-left">
                    <span className="block truncate">{b.profile.username}</span>
                    <span className="block text-xs text-muted-foreground truncate">{b.until ? tr("до {date}", { date: fmtUntil(b.until) }) : tr("навсегда")}{b.reason ? ` · ${b.reason}` : ""}</span>
                  </button>
                  <button type="button" onClick={() => void unban(b.profile.id)} className="text-primary font-medium">{tr("Снять")}</button>
                </div>
              ))}
            </div>
          )}
          <button type="button" onClick={onHide}
            className="w-full h-11 rounded-md border border-border text-sm font-medium flex items-center justify-center gap-2 active:bg-surface-2">
            {tr("Скрыть Стену")}
          </button>
          <p className="text-xs text-muted-foreground -mt-2">{tr("Вкладка и строка Стены пропадут. Вернуть можно в «Профиль» → «Внешний вид» → «Разделы».")}</p>
        </div>
      </div>
    </div>
    </SheetPortal>
  );
};

/** Репост поста канала на Стену: подтверждение с отметкой «Контент 4+». */
const RepostSheet = ({ post, onClose, onConfirm }: { post: Post; onClose: () => void; onConfirm: (safe: boolean) => void }) => {
  const [safe, setSafe] = useState(false);
  return (
    <SheetPortal>
    <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end" onClick={onClose}>
      <div className="bg-card border-t-2 border-border pad-safe-bottom px-4 py-4 space-y-3" onClick={(e) => e.stopPropagation()}>
        <p className="font-semibold flex items-center gap-2"><Newspaper className="w-5 h-5 text-primary" /> {tr("Опубликовать на Стене")}</p>
        {post.content && <p className="text-sm text-muted-foreground line-clamp-3">{post.content}</p>}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="w-4 h-4 accent-primary" checked={safe} onChange={(e) => setSafe(e.target.checked)} />
          <span><b>{tr("Контент 4+")}</b> {tr("— без мата и материалов для взрослых")}</span>
        </label>
        <p className="text-xs text-muted-foreground">{tr("Читатели по тапу на отправителя попадут в ваш канал и смогут подписаться.")}</p>
        <button type="button" onClick={() => onConfirm(safe)} className="w-full h-11 rounded-md bg-primary text-primary-foreground font-semibold">{tr("На Стену")}</button>
      </div>
    </div>
    </SheetPortal>
  );
};

/** Инфо/управление каналом. */
const ChannelInfo = ({ channel, userId, onClose, onLeave, onDelete, onChanged, onWallpaper }: {
  channel: Channel; userId: string; onClose: () => void; onLeave: () => void; onDelete: () => void; onChanged: (c: Channel) => void;
  /** Обои канала: общие ставит админ, личные — любой подписчик. */
  onWallpaper?: () => void;
}) => {
  // «Поделиться каналом» — шторка с чатами (ссылка уходит сообщением и
  // разворачивается карточкой канала) и кнопка наружу.
  const [shareOpen, setShareOpen] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  const toggleMute = async () => {
    const next = !channel.muted;
    setMuteBusy(true);
    onChanged({ ...channel, muted: next });
    try {
      await api.muteChannel(channel.id, next);
      toast.success(next ? tr("Уведомления выключены") : tr("Уведомления включены"));
    } catch {
      toast.error(tr("Не удалось сохранить"));
      onChanged({ ...channel, muted: !next });
    } finally { setMuteBusy(false); }
  };
  const isOwner = channel.my_role === "owner";
  const isAdmin = isOwner || channel.my_role === "admin";
  const [name, setName] = useState(channel.name);
  const [description, setDescription] = useState(channel.description || "");
  const [signPosts, setSignPosts] = useState(!!channel.sign_posts);
  const [commentsOn, setCommentsOn] = useState(channel.comments_enabled !== false);
  const [adminQuery, setAdminQuery] = useState("");
  const [adminResults, setAdminResults] = useState<any[]>([]);
  const [admins, setAdmins] = useState(channel.admins || []);
  const [subs, setSubs] = useState<{ id: string; username: string; avatar_url?: string | null; role: string; is_bot?: boolean }[]>([]);
  const [subQuery, setSubQuery] = useState("");
  const [subsLoading, setSubsLoading] = useState(false);

  const loadSubs = (q?: string) => {
    if (channel.my_role !== "owner" && channel.my_role !== "admin") return;
    setSubsLoading(true);
    api.getChannelSubscribers(channel.id, q)
      .then((r) => setSubs(r.subscribers || []))
      .catch(() => {})
      .finally(() => setSubsLoading(false));
  };

  useEffect(() => { loadSubs(); }, [channel.id]);

  const kickSub = async (uid: string) => {
    try {
      const r = await api.kickChannelSubscriber(channel.id, uid);
      setSubs((prev) => prev.filter((s) => s.id !== uid));
      onChanged({ ...channel, subscribers_count: r.subscribers_count });
      toast.success(tr("Подписчик удалён"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось удалить подписчика"));
    }
  };
  const [soundOpen, setSoundOpen] = useState(false);
  // Аватар канала: картинку кладём обычной загрузкой, ссылку — в канал.
  const avatarInput = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const pickAvatar = async (file?: File | null) => {
    if (!file || avatarBusy) return;
    setAvatarBusy(true);
    try {
      // local=true — аватар должен лежать открыто, как у групп: вложения
      // сообщений уходят в закрытое хранилище (ссылка s3://…), и в списке
      // чатов такой аватар не открывался — вместо картинки была пустая рамка.
      // GIF и видео — видео-аватар: сервер сделает квадрат и mp4 до 5 секунд.
      const up = isAnimatedFile(file) ? await api.uploadAnimatedAvatar(file) : await api.uploadFile(file, undefined, undefined, true);
      const updated = await api.updateChannel(channel.id, { avatar_url: up.file_url });
      onChanged({ ...channel, ...updated });
      toast.success(tr("Аватар обновлён"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось загрузить аватар"));
    } finally {
      setAvatarBusy(false);
    }
  };

  const dropAvatar = async () => {
    setAvatarBusy(true);
    try {
      const updated = await api.updateChannel(channel.id, { avatar_url: null });
      onChanged({ ...channel, ...updated, avatar_url: null });
      toast.success(tr("Аватар убран"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    } finally {
      setAvatarBusy(false);
    }
  };

  useEffect(() => {
    if (isOwner) api.getChannelAdmins(channel.id).then(setAdmins).catch(() => {});
  }, [channel.id, isOwner]);

  const save = async () => {
    try {
      const updated = await api.updateChannel(channel.id, { name: name.trim(), description, sign_posts: signPosts, comments_enabled: commentsOn });
      onChanged({ ...channel, ...updated });
      toast.success(tr("Сохранено"));
    } catch (e: any) {
      toast.error(e?.message || tr("Ошибка"));
    }
  };

  const searchAdmin = async (q: string) => {
    setAdminQuery(q);
    if (!q.trim()) { setAdminResults([]); return; }
    try { setAdminResults(await api.searchUsers(q)); } catch { setAdminResults([]); }
  };
  const addAdmin = async (u: any) => {
    try {
      await api.setChannelAdmin(channel.id, u.id, "add");
      setAdmins(await api.getChannelAdmins(channel.id));
      setAdminQuery(""); setAdminResults([]);
      toast.success(tr("{name} — админ", { name: u.username }));
    } catch { toast.error(tr("Не удалось")); }
  };
  const removeAdmin = async (id: string) => {
    try {
      await api.setChannelAdmin(channel.id, id, "remove");
      setAdmins(await api.getChannelAdmins(channel.id));
    } catch { toast.error(tr("Ошибка")); }
  };

  return (
    <SheetPortal>
    <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end" onClick={onClose}>
      <div className="bg-card border-t-2 border-border max-h-[85%] overflow-y-auto pad-safe-bottom" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
          <Radio className="w-5 h-5 text-primary" />
          <span className="font-semibold flex-1 truncate">{channel.name}</span>
          <button type="button" onClick={onClose}><X className="w-5 h-5" /></button>
        </div>
        <div className="px-4 py-4 space-y-4">
          {/* Аватар канала: админ меняет по тапу, остальные просто видят. */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => isAdmin && avatarInput.current?.click()}
              disabled={!isAdmin || avatarBusy}
              className="ui-card w-16 h-16 rounded-lg overflow-hidden shrink-0 bg-surface-3 flex items-center justify-center disabled:opacity-100"
              aria-label={isAdmin ? tr("Сменить аватар канала") : undefined}
            >
              {channel.avatar_url
                ? <CachedImg src={mediaUrl(channel.avatar_url)} alt="" className="w-full h-full object-cover" />
                : <Radio className="w-7 h-7 text-primary" />}
            </button>
            {isAdmin && (
              <div className="min-w-0 flex-1 space-y-1.5">
                <button type="button" onClick={() => avatarInput.current?.click()} disabled={avatarBusy}
                  className="h-9 px-3 rounded-md bg-surface-4 text-small font-medium inline-flex items-center gap-1.5 disabled:opacity-50">
                  <ImageIcon className="w-4 h-4" /> {avatarBusy ? tr("Загружаю…") : channel.avatar_url ? tr("Сменить аватар") : tr("Поставить аватар")}
                </button>
                {channel.avatar_url && (
                  <button type="button" onClick={dropAvatar} disabled={avatarBusy}
                    className="ml-2 h-9 px-3 rounded-md bg-surface-4 text-small font-medium text-destructive disabled:opacity-50">
                    {tr("Убрать")}
                  </button>
                )}
              </div>
            )}
          </div>
          <input ref={avatarInput} type="file" accept="image/*,video/*" hidden onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = ""; }} />

          {!isOwner && channel.description && (
            <p className="text-sm text-muted-foreground whitespace-pre-wrap">{channel.description}</p>
          )}
          <p className="text-sm text-muted-foreground">
            {tn(channel.subscribers_count ?? 0, "{n} подписчик", "{n} подписчика", "{n} подписчиков")}{channel.username ? ` · @${channel.username}` : ""}
          </p>
          {/* Ссылка на канал — как «Поделиться профилем»: открывается в приложении. */}
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="w-full py-2.5 border border-border font-semibold flex items-center justify-center gap-2"
          >
            <Share2 className="w-4 h-4" /> {tr("Поделиться каналом")}
          </button>
          {shareOpen && (
            <ShareToChat
              open
              text={channelLink(channel)}
              title={tr("Поделиться каналом")}
              onClose={() => setShareOpen(false)}
              onShareOutside={async () => {
                const r = await shareChannel(channel);
                if (r === "copied") toast.success(tr("Ссылка скопирована"));
                else if (r === "error") toast.error(tr("Не удалось поделиться"));
              }}
            />
          )}

          {/* Уведомления — своё у каждого подписчика: посты приходят, пуша и
              звука нет. Владелец их тоже может выключить (боты, зеркала). */}
          {channel.my_role && (
            <button type="button" onClick={toggleMute} disabled={muteBusy}
              className="w-full flex items-center gap-3 py-2.5 text-left disabled:opacity-50">
              {channel.muted ? <BellOff className="w-5 h-5 text-subtle shrink-0" /> : <Bell className="w-5 h-5 text-primary shrink-0" />}
              <span className="min-w-0 flex-1">
                <span className="block text-body">{tr("Уведомления")}</span>
                <span className="block text-caption text-subtle truncate">
                  {channel.muted ? tr("Выключены — посты приходят без звука и пуша") : tr("Включены")}
                </span>
              </span>
              <span className={cn("relative w-11 h-6 rounded-full shrink-0 transition-colors", channel.muted ? "bg-surface-4" : "bg-primary")}>
                <span className={cn("absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-[left]", channel.muted ? "left-0.5" : "left-[22px]")} />
              </span>
            </button>
          )}

          {onWallpaper && channel.my_role && (
            <button type="button" onClick={onWallpaper} className="w-full flex items-center gap-3 py-2.5 text-left">
              <ImageIcon className="w-5 h-5 text-primary shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-body">{tr("Обои")}</span>
                <span className="block text-caption text-subtle truncate">
                  {isAdmin ? tr("Фото, gif или видео — для всех подписчиков или только у вас") : tr("Фото, gif или видео — только у вас")}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-subtle shrink-0" />
            </button>
          )}

          {/* Звук уведомлений канала — как «мой звук» в профиле, только его
              слышат подписчики при новом посте. Менять может админ. */}
          {isAdmin && (
            <button type="button" onClick={() => setSoundOpen(true)}
              className="w-full flex items-center gap-3 py-2.5 text-left">
              <Music2 className="w-5 h-5 text-primary shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-body">{tr("Звук уведомлений канала")}</span>
                <span className="block text-caption text-subtle truncate">
                  {channel.notify_sound ? channel.notify_sound.name : tr("Обычный — выбери свой, его услышат подписчики")}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-subtle shrink-0" />
            </button>
          )}

          {isOwner ? (
            <>
              <div>
                <label className="text-xs text-muted-foreground">{tr("Название")}</label>
                <input value={name} onChange={(e) => setName(e.target.value)} className="w-full bg-secondary px-3 py-2 mt-1 outline-none" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">{tr("Описание")}</label>
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="w-full bg-secondary px-3 py-2 mt-1 outline-none resize-none" />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={signPosts} onChange={(e) => setSignPosts(e.target.checked)} />
                {tr("Показывать автора постов")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={commentsOn} onChange={(e) => setCommentsOn(e.target.checked)} />
                {tr("Комментарии к постам")}
              </label>
              <button type="button" onClick={save} className="w-full py-2.5 bg-primary text-primary-foreground font-semibold">{tr("Сохранить")}</button>

              <div className="pt-2 border-t border-border">
                <p className="text-sm font-semibold mb-2 flex items-center gap-2"><UserPlus className="w-4 h-4" />{tr("Админы")}</p>
                {admins.map((a: any) => (
                  <div key={a.id} className="flex items-center gap-2 py-1.5 text-sm">
                    <span className="flex-1 truncate">{a.is_bot ? "🤖 " : ""}{a.username}</span>
                    <span className="text-xs text-muted-foreground">{a.role}</span>
                    {a.role !== "owner" && (
                      <button type="button" onClick={() => removeAdmin(a.id)} className="text-muted-foreground"><X className="w-4 h-4" /></button>
                    )}
                  </div>
                ))}
                <input value={adminQuery} onChange={(e) => searchAdmin(e.target.value)} placeholder={tr("Добавить админа (или бота) по имени…")} className="w-full bg-secondary px-3 py-2 mt-2 outline-none text-sm" />
                {adminResults.map((u) => (
                  <button key={u.id} type="button" onClick={() => addAdmin(u)} className="w-full text-left px-3 py-2 text-sm hover:bg-secondary border-b border-border/60">
                    {u.is_bot ? "🤖 " : ""}{u.username}
                  </button>
                ))}
              </div>

              <div className="pt-2 border-t border-border">
                <p className="text-sm font-semibold mb-2 flex items-center gap-2">
                  <Users className="w-4 h-4" />{tr("Подписчики")} ({channel.subscribers_count ?? subs.length})
                </p>
                <input
                  value={subQuery}
                  onChange={(e) => { setSubQuery(e.target.value); loadSubs(e.target.value); }}
                  placeholder={tr("Поиск подписчика…")}
                  className="w-full bg-secondary px-3 py-2 mb-2 outline-none text-sm"
                />
                <div className="max-h-48 overflow-y-auto divide-y divide-border/50">
                  {subsLoading && subs.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2">{tr("Загрузка…")}</p>
                  ) : subs.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2">{tr("Никого не найдено")}</p>
                  ) : subs.map((s) => {
                    const canKick = s.role !== "owner" && (channel.my_role === "owner" || s.role === "subscriber");
                    return (
                      <div key={s.id} className="flex items-center gap-2 py-1.5 text-sm">
                        <span className="flex-1 truncate">{s.is_bot ? "🤖 " : ""}{s.username}</span>
                        <span className="text-xs text-muted-foreground">{s.role}</span>
                        {canKick && (
                          <button type="button" onClick={() => kickSub(s.id)} className="text-destructive/80 hover:text-destructive p-1" aria-label={tr("Кикнуть")}>
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <button type="button" onClick={onDelete} className="w-full py-2.5 border border-destructive text-destructive font-semibold flex items-center justify-center gap-2">
                <Trash2 className="w-4 h-4" /> {tr("Удалить канал")}
              </button>
            </>
          ) : (
            <button type="button" onClick={onLeave} className="w-full py-2.5 border border-border font-semibold">
              {tr("Отписаться")}
            </button>
          )}
        </div>
      </div>
      {soundOpen && (
        <SoundPickerSheet
          title={tr("Звук уведомлений канала")}
          current={channel.notify_sound?.id || null}
          onClose={() => setSoundOpen(false)}
          onPick={async (s) => {
            setSoundOpen(false);
            const prev = channel.notify_sound || null;
            onChanged({ ...channel, notify_sound: s });
            try {
              await api.updateChannel(channel.id, { notify_sound_id: s ? s.id : null });
              toast.success(s ? tr("Подписчики услышат «{name}»", { name: s.name }) : tr("Обычный звук"));
            } catch {
              toast.error(tr("Не удалось сохранить"));
              onChanged({ ...channel, notify_sound: prev });
            }
          }}
        />
      )}
    </div>
    </SheetPortal>
  );
};

export default ChannelView;
