import GroupRoomButton from "./GroupRoomButton";
import { CameraSelector, RecordingBar } from "./RecordingControls";
import { useEffect, useLayoutEffect, useState, useRef, useMemo, useCallback, type ReactNode, memo, lazy, Suspense } from "react";
import { writeClipboard } from "@/lib/clipboard";
import { formatMessagesForCopy } from "@/lib/copyMessages";
import { extractRichLinkText } from "@/lib/richPaste";
import { getDraftText, saveDraftText } from "@/lib/drafts";
import CachedImg from "@/components/CachedImg";
import { Capacitor } from "@capacitor/core";
import { applog } from "@/lib/applog";
import { outbox, mergePending, uploadCtl } from "@/lib/outbox";
import { useMediaRecorder, type RecordKind, type VoiceRecording } from "@/hooks/use-media-recorder"
import SelectTextSheet from "@/components/chat/SelectTextSheet"
import { activityLabel, reportActivity, useChatActivity } from "@/lib/chatActivity"
import { LiquidIsland, LiquidText } from "@/components/LiquidIsland";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getLang, t as tr, tn, LANG_NAMES, type Lang } from "@/lib/i18n";
import { actionName, actionPhrase, nextClientSendMeta } from "@/api/client";
import { withSceneJoke } from "@/lib/sceneJokes";
import { sceneFor, sceneSound } from "@/lib/actionScenes";
import { actionTemplate, sceneCaption, type ActionView } from "@/lib/actionText";
import ActionEffect, { type ActionPlay } from "@/components/chat/ActionEffect";
import type { ChatTranslate } from "@/api/client";
import { Brush, Languages, Quote, TextSelect, Send, Paperclip, X, Check, CheckCheck, Clock, Download, Image as ImageIcon, Smile, MoreVertical, Music2, Phone, Mic, Trash2, Play, Pause, Video, UserPlus, ChevronLeft, Reply, FileText, Pin, Forward, Bookmark, Radio, Users, Copy, Vibrate, ArrowDown, Loader2, Pencil, Flag, ListMusic, CheckCircle2, Bot, Eye, Lock, ChevronUp, Square, Bold, Italic, Underline, Strikethrough, Code, EyeOff, Shuffle, KeyRound, MapPin, Braces, Sparkles, Images, LayoutGrid, BellOff } from "lucide-react";
import { LocationSheet, GeoCard } from "./LocationSheet";
import type { GeoFix } from "@/lib/geo";
import ViewersSheet from "./ViewersSheet";
import MessageContextMenu from "./MessageContextMenu";
import AnchoredMenu from "@/components/AnchoredMenu";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Gift } from "lucide-react";
import GiftSheet from "@/components/GiftSheet";
import PetGiftBubble, { IconGiftBubble, parseIconGiftMessage, parsePetGiftMessage } from "@/components/chat/PetGiftBubble";
import PetRpgBubble, { parsePetRpgMessage } from "@/components/chat/PetRpgBubble";
import ReportSheet from "@/components/ReportSheet";
import { useSwipeBack, EDGE_PX as SWIPE_BACK_EDGE } from "@/hooks/use-swipe-back";
import { navAnim, FEED_READY_EVENT } from "@/lib/navAnim";
import { myGroupRights } from "@/lib/groupRights";
const StickerPicker = lazy(() => import("@/components/chat/StickerPicker"));
import { toast } from "sonner";
import { confirmDialog } from "@/lib/confirm";
import NotoEmoji from "@/components/NotoEmoji";
import { emojiOnly } from "@/lib/notoEmoji";
import { useEscape } from "@/lib/escape";
import { playDeleteAnimation, resetDeleteAnimation, DELETE_ANIM_MS } from "@/lib/deleteAnim";

import Identicon from "@/components/Identicon";
import { Aura } from "@/components/Aura";
import { useMint, MintIcon } from "@/themes/mint";
import { useGlassHeight } from "@/themes/mint/glass";
import { LoadingSkeleton, ScreenLoading } from "@/components/LoadingSkeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import { api, isUploadCancelled, mediaUrl, NotificationSoundInfo, type PinnedInfo, type ScheduledItem } from "@/api/client";
import { fmtWhen, ScheduledList, SchedulePicker } from "@/components/chat/ScheduleSheets";
import { cn } from "@/lib/utils";
import { quickReaction, reactionKey, type ReactionPick, type ReactionSummary } from "@/lib/reactions";
import { dateOf, dayKey, timeOf } from "@/lib/timeFormat";
import { userSocket } from "@/lib/userSocket";
import { lastSeenText } from "@/lib/lastSeen";
import { ReactionBar, ReactionPicker, applyReaction, sendReaction } from "@/components/chat/Reactions";
const GraffitiSheet = lazy(() => import("@/components/chat/Graffiti").then((m) => ({ default: m.GraffitiSheet })));
import PlaylistPicker, { fileTitle, type PickTrack } from "@/components/chat/PlaylistPicker";
import SendToRoomModal from "@/components/music/SendToRoomModal";
import type { Playlist } from "@/api/client";
import { playSfx, prepareActionSound } from "@/lib/sfx";
import { Linkify, extractExternalUrl, packLinkKind, profileLinkName, channelLinkRef, playlistLinkToken, stationLinkId, roomLinkId } from "@/lib/linkify";
import { matchStore, splitShopCaption } from "@/lib/storeMeta";
import ExternalLinkCard from "./ExternalLinkCard";
import { registerComposeFormatBridge } from "@/lib/composeFormatBridge";
import { FormattedText, type Mention, carryCustomEmoji, customEmojiAt, parseMarkup, parseMarkupWithEmoji, toMarkupWithEmoji, maskPreview, toggleMarker, type EntityType, type TextEntity, type CustomEmojiRange } from "@/lib/format";
import { cachedCipherFile, chatKey, decryptFile, decryptPayload, deviceId, encryptFile, encryptPayload, fingerprintEmoji, hasLocalHalf, imageThumb, newKeyPair, rememberPending, secretSupported, storeCipherFile, type SecretInfo, type SecretMedia, type SecretPayload, videoThumb } from "@/lib/secret";
import SecretChatIntro from "./SecretChatIntro";
import PackLinkCard from "./PackLinkCard";
import CustomEmoji from "./CustomEmoji";
import ComposeMirror from "./ComposeMirror";
import { readCache } from "@/lib/session-cache";
import { captureChatAnchor, compensateChatAnchor, type ChatScrollAnchor } from "@/lib/chatScrollAnchor";
import { MESSAGE_ITEMS, captureFeedPos, lastVisibleId, readFeedPos, restoreFeedPos, saveFeedPos } from "@/lib/feedPosition";
import PlaylistLinkCard from "./PlaylistLinkCard";
import StationLinkCard from "./StationLinkCard";
import RoomLinkCard from "./RoomLinkCard";
import { openMiniApp } from "@/lib/miniapp";
import ProfileLinkCard from "./ProfileLinkCard";
import ChannelLinkCard from "./ChannelLinkCard";
import ShareToChat from "@/components/ShareToChat";
import { sendToTargets, type ShareTarget } from "@/lib/forward";
const PhotoEditor = lazy(() => import("@/components/PhotoEditor"));
import TrackPicker from "./TrackPicker";
import WallpaperSheet from "./WallpaperSheet";
import ChatMediaSheet from "./ChatMediaSheet";
import ChatPets from "@/components/pets/ChatPets";
import { setBlockedLocal, useBlocked } from "@/lib/blocks";
import { rememberPet, schedulePetFollowLeave, setLastActiveChatId, setPetFollowActiveChat, useMyPet, usePetFollow, usePetsAvailable } from "@/lib/pets";
import { WallpaperVideo } from "./ChatWallpaper";
import MessageEffect from "./MessageEffect";
import EffectMenu from "./EffectMenu";
import { EFFECT_TEXT_MAX, effectOf, effectsFit, isMessageEffect, textEffect, type EffectPlay, type MessageEffect as MessageEffectKind } from "@/lib/effects";
import { getSetting } from "@/lib/settings";
import type { Chat as ChatFull } from "@/api/client";
import SoundPicker from "@/components/SoundPicker";
import type { PlaylistTrack } from "@/api/client";
import { currentTrack, isCurrent, playQueue, playerState, seek as playerSeek, setOpenChat, setRate as playerSetRate, subscribePlayer, toggle as playerToggle, usePlayerSlice, type Track } from "@/lib/player";
import { loadWaveform } from "@/lib/waveform";
import { compressImage } from "@/lib/compressImage";
import { primeSigned, useMediaUrl, resolveMediaUrl } from "@/hooks/use-media-url";
import UserProfileModal from "@/components/UserProfileModal";
import { ChatSearchPanel } from "@/components/chat/MessageHits";
import VideoNoteBar from "@/components/chat/VideoNoteBar";
import { useVideoNoteSlice } from "@/lib/videoNote";
import { takePendingJump } from "@/lib/jumpTo";
import { Search as SearchIcon } from "lucide-react";
import { saveFileToDevice } from "@/lib/saveFile";
import { SHARE_PENDING_EVENT, takePendingShare, type SharedPayload } from "@/lib/shareInbox";
import { canSeePurchases } from "@/lib/device";
import ActionSheet from "@/components/chat/ActionSheet";
import type { ChatActionInfo } from "@/api/client";
import { loadStickerIndex, matchStickers, lastToken, noteStickerUsed, loadCustomEmojiIndex, matchCustomEmoji, trailingEmoji, type IndexedSticker, type IndexedEmoji } from "@/lib/stickerIndex";
import { openPackPreview } from "@/lib/offlinePacks";
import GroupSettingsModal from "@/components/chat/GroupSettingsModal";
import type { ChatInfo } from "@/api/client";
import { ZoomControl, LivePreview, GlassTriangle, VideoNoteShapeIcon, MessageImage, MessageVideoFile, MessageAudioFile, AudioAddAll, MessageFile, VideoNote, AlbumGrid, AttachVideoPreview, isImageFile, isAudioFile, isVideoFile, previewSize, dimsOf } from "@/components/chat/media";
import { nextVideoNoteShape, type VideoNoteShape } from "@/lib/videoNoteShape";
import {
  deleteFromHistory,
  getHistoryNewer,
  getHistoryOlder,
  getHistoryWindow,
  mergeHistory,
  readMessages,
  writeMessages,
} from "@/lib/messageCache";
import { startHistorySync } from "@/lib/historySync";
import { appOnScreen, onScreenChange } from "@/lib/onScreen";
import type { ViewerItem } from "@/components/ImageViewer";
const ImageViewer = lazy(() => import("@/components/ImageViewer"));
import StickerView from "@/components/chat/StickerView";

/** Сторона крупного эмодзи-сообщения: одно — 96 px, два — 72, три — 60. */
const BIG_EMOJI_PX = [96, 72, 60];
/** Уже проигранные звуки/аудио-стикеры, чтобы не повторялись при повторном входе в чат. */
const playedSoundMsgIds = new Set<string>();

/** Телефон/планшет: экранная клавиатура, Enter вставляет перенос строки. */
const isTouchDevice = () =>
  Capacitor.isNativePlatform() || (typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);

interface Profile {
  id: string;
  username: string;
  avatar_url?: string;
}

/** Вложение композера: фото и видео уходят альбомом, музыка играет плеером,
 *  остальное — строкой со скачиванием. */
type AttachMode = "photo" | "video" | "audio" | "file";
/** Подпись стадии отправки вложения. Особые значения прогресса:
 *  -1 — ждёт своей очереди, -2 — файл залит, сервер его обрабатывает. */
export const uploadLabel = (p: number) =>
  p === -1 ? tr("в очереди") : p === -2 ? tr("обработка…") : p < 100 ? `${p}%` : tr("отправка…");
export const uploadBarWidth = (p: number) => (p === -1 ? 0 : p === -2 ? 100 : Math.max(3, p));

interface Attach {
  id: string;
  file: File;
  mode: AttachMode;
  /** blob-ссылка для превью в композере и в пузыре до подтверждения. */
  url: string;
  dims?: { w: number; h: number } | null;
}

interface Message {
  id: string;
  /** Сводка реакций: эмодзи, сколько и моя ли. */
  reactions?: ReactionSummary[];
  /** Кнопки под сообщением — их ставит бот; нажатие уходит ему. */
  /** Кнопки бота: data — событие боту, web_app — открыть мини-приложение. */
  buttons?: { text: string; data?: string; web_app?: { url: string } }[][];
  content: string | null;
  file_url: string | null;
  file_name: string | null;
  /** Приходит с бэкенда, если сообщение — стикер. */
  sticker?: { id: string | null; pack?: string | null; pack_name?: string; file_url: string; emoji?: string } | null;
  /** Сообщение-жест: «😉 Вася подмигивает Пете» (chat/ChatAction). */
  action?: { id: number; slug: string; name: string; verb: string; emoji: string; solo?: boolean; phrase_en?: string; phrase_ko?: string; fx?: string;
    phrase_ru_self?: string; phrase_ru_you?: string; phrase_en_self?: string; phrase_en_you?: string; phrase_ko_self?: string; phrase_ko_you?: string } | null;
  action_target?: { id: string; username: string } | null;
  /** Аудио-стикер: звук, который слышит получатель. */
  sound?: { id: string; slug: string; name: string; url: string } | null;
  /** Цитата: на какое сообщение это ответ (компактное превью с сервера). */
  reply_to?: { id: string; sender_username: string; preview: string; quote?: string } | null;
  /** Голосовое сообщение и его длительность в секундах. */
  voice_url?: string | null;
  voice_duration?: number | null;
  /** Расшифровка голосового (по кнопке «Аа»): текст и состояние с сервера. */
  voice_transcript?: string | null;
  /** Перевод расшифровки на язык попросившего (автоперевод в личке). */
  transcript_translations?: Record<string, string> | null;
  transcript_status?: "" | "pending" | "done" | "error";
  /** Видео-сообщение («треугольник») и его длительность. */
  video_url?: string | null;
  video_duration?: number | null;
  /** Видео-заметка снята фронталкой — воспроизводить зеркально (как в превью). */
  video_mirror?: boolean;
  video_flip?: boolean;
  video_parallelogram?: boolean;
  video_poster?: string | null; // первый кадр кружка (data: из секретного описания)
  /** Переводы текста по языкам (chat/translate.py): {"en": "...", "ko": "..."}. */
  translations?: Record<string, string> | null;
  /** Размеры картинки/видео с сервера — место под медиа резервируется заранее. */
  /** Кадр-превью видео с сервера. */
  poster_url?: string | null;
  /** Микропревью картинки (data-URI) — размытая заглушка, пока грузится. */
  file_preview?: string | null;
  file_width?: number | null;
  file_height?: number | null;
  /** Общий id фото/видео, отправленных одним альбомом. */
  album_id?: string | null;
  /** Отправлено как «Файл» — показывать строкой со скачиванием, не превью. */
  download_only?: boolean;
  sender_id: string;
  sender?: Profile;
  created_at: string;
  client_id?: string | null;
  client_sent_at?: string | null;
  /** Сообщение отредактировано. */
  is_edited?: boolean;
  /** Секретный чат: base64(iv ‖ шифротекст); content приходит пустым и
   *  заполняется на устройстве после расшифровки (lib/secret.ts). */
  cipher?: string | null;
  file_size?: number | null;
  /** Секретный чат: сообщение расшифровано и (если есть файл) он уже готов. */
  _ready?: boolean;
  /** Секретное вложение, пока качается и расшифровывается. */
  _sm?: (SecretMedia & { state: "loading" | "decrypting" | "error"; progress?: number; serverUrl?: string }) | null;
  /** Кто прочитал: вторая галочка — если здесь есть кто-то кроме автора. */
  read_by?: { id: string; username?: string; read_at: string }[];
  /** Клиентские поля оптимистичной отправки: pending — сервер ещё не
   *  подтвердил (часики), _key — стабильный ключ рендера, чтобы
   *  подмена временного сообщения настоящим не перемонтировала DOM,
   *  _dims — размеры картинки, замеренные до вставки пузыря: место
   *  резервируется сразу, и лента не дёргается при декодировании. */
  pending?: boolean;
  _key?: string;
  _dims?: { w: number; h: number } | null;
  /** Загрузка вложения в процентах, пока pending: рисуется в самом пузыре.
   *  100 — файл на сервере, ждём ответа (пережатие видео и т.п.). */
  _progress?: number | null;
  /** Отправка не удалась: пузырь остаётся с «Повторить»/«Удалить», сама
   *  запись (голос/кружок) лежит в _rec — раньше пузырь просто исчезал и
   *  снятое пропадало. */
  _failed?: boolean;
  /** Отправку отменили крестиком — «Отменено» вместо «Не отправлено». */
  _cancelled?: boolean;
  /** Отправлено «без звука»: у получателя не звенит (и приложенный звук тоже). */
  silent?: boolean;
  _rec?: VoiceRecording & { mirror: boolean; shape?: VideoNoteShape; replyToId?: string; replyQuote?: string; clientId?: string; clientSentAt?: string };
  /** Вложение, которое не доехало, — для кнопки «Повторить». */
  _att?: Attach;
  /** Ответ на выделенный кусок («Выделить текст» → «Цитировать»): цитата —
   *  только у сообщения в панели ответа, уходит вместе с ответом. */
  _quote?: string;
  /** Пересылка: от кого пришло изначально (профиль, если есть) и подпись. */
  forwarded_from?: { id: string; username: string; avatar_url?: string | null } | null;
  forwarded_title?: string;
  /** Канал-первоисточник пересланного поста — открывается по тапу на «Переслано от». */
  forwarded_chat?: { id: string; name: string; username?: string | null; avatar_url?: string | null } | null;
  /** Inline-бот, через которого отправлено («@ytbot mp3 …»). */
  via_bot?: { id: string; username: string } | null;
  /** Эффект получения: burst — стикер высыпается по экрану. */
  effect?: string;
  /** Эффект уже разыгран у меня — на любом моём устройстве (с сервера). */
  effect_seen?: boolean;
  /** Прочитано ли мной (с сервера). */
  is_read?: boolean;
  /** Оформление текста (жирный, спойлер, зальго…) — см. lib/format.tsx. */
  entities?: TextEntity[] | null;
  /** Упоминания участников группы (сервер, chat/mentions.py). */
  mentions?: Mention[] | null;
  /** Геопозиция: точка на карте (content — запасной текст со ссылкой). */
  geo_lat?: number | null;
  geo_lng?: number | null;
}

/** Чат для выбора при пересылке — минимум полей из списка чатов. */
interface ChatPick {
  id: string;
  name?: string;
  kind?: string;
  is_group?: boolean;
  avatar_url?: string | null;
  participants?: Profile[];
}

/** Габариты картинки из локального файла — читаются мгновенно, без сети. */
const imageDims = (url: string) =>
  new Promise<{ w: number; h: number } | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
  });

interface ChatWindowProps {
  chatId: string | null;
  userId: string;
  premium: boolean;
  /** Собеседник (для звонка) и запуск звонка — приходят из Chat.tsx. */
  peer?: { id: string; username: string; avatar_url?: string | null; is_online?: boolean; aura_color?: string | null; aura_text?: string | null; is_bot?: boolean; readonly_bot?: boolean; last_seen?: string | null; webapp_url?: string; webapp_title?: string } | null;
  onCall?: () => void;
  /** Метаданные группы (если это групповой чат) — для настроек и прав админа. */
  group?: ChatInfo | null;
  /** Список чатов нужно обновить после изменения группы. */
  onGroupUpdated?: () => void;
  /** На телефоне переписка занимает весь экран, и вернуться к списку можно
   *  только отсюда — на десктопе список виден всегда, поэтому кнопки нет. */
  onBack?: () => void;
  title?: string;
  /** Счётчик входящих по сокету для этого чата: растёт — перечитываем ленту
   *  сразу, не дожидаясь очередного опроса (см. эффект ниже). */
  messagePing?: number;
  /** Чей это пинг: окно другого чата по нему не синхронизируется (пул окон). */
  pingChatId?: string | null;
  /** false — окно живёт скрытым в пуле недавних переписок (pages/Chat.tsx):
   *  лента синхронизируется, но не отмечает прочитанное, не играет звуки
   *  входящих и не считается открытым чатом для плеера. */
  active?: boolean;
  transitioning?: boolean;
  /** Событие о реакциях из личного сокета (см. pages/Chat.tsx). */
  reactionEvent?: { chat_id: string; message_id: string; reactions: (ReactionSummary & { users: string[] })[]; at: number } | null;
  /** Р.Ё.В: панель сообщает «держу/отпустил», сокетом заведует страница чатов. */
  onRov?: (on: boolean) => void;
  /** «Избранное»: чат без собеседника — без звонка, профиля и добавления людей. */
  saved?: boolean;
  /** Список чатов для пересылки и id «Избранного» для пункта «В избранное». */
  chats?: ChatPick[];
  savedChatId?: string;
  /** Последнее сообщение открытой переписки — строка этого чата в списке
   *  обновляется сразу, а не через 5 с опроса /chats/ (иначе при выходе из
   *  чата список на миг показывал старое превью и бейдж). */
  onLatest?: (chatId: string, latest: LatestMessage) => void;
  /** Сколько было непрочитанных в момент открытия: лента встаёт к первому из
   *  них, а не вниз (число берём до того, как чат отметится прочитанным). */
  unreadAtOpen?: number;
}

export interface LatestMessage { id: string; text: string; sender_id: string; created_at: string; read: boolean }

/** Тот же текст превью, что строит сервер (ChatSerializer.get_last_message). */
function previewText(m: { content?: string | null; entities?: TextEntity[] | null; sticker?: unknown; video_url?: string | null; voice_url?: string | null; file_url?: string | null; geo_lat?: number | null }): string {
  if (m.geo_lat != null) return tr("📍 Геопозиция");
  const t = maskPreview(m.content || "", m.entities).trim();
  if (t) return t.slice(0, 120);
  if (m.sticker) return tr("Стикер");
  if (m.video_url) return tr("Видео-сообщение");
  if (m.voice_url) return tr("Голосовое сообщение");
  if (m.file_url) return tr("Файл");
  return tr("Сообщение");
}

/** Локаль времени и дат в ленте — по языку интерфейса. */
const LOCALE = { ru: "ru-RU", en: "en-US", ko: "ko-KR" } as const;
const dateLocale = () => LOCALE[getLang()] || "ru-RU";

/** Превью с сервера (закреп, цитата) для вложений — статичная русская строка
 *  (chat/serializers.py, message_preview); такие переводим, текст людей — нет. */
const SERVER_PREVIEWS = new Set(["Стикер", "Видео-сообщение", "Голосовое сообщение", "Файл", "Сообщение", "📍 Геопозиция", "Зашифрованное сообщение"]);
const serverPreview = (s: string | null | undefined) => (s && SERVER_PREVIEWS.has(s) ? tr(s) : s);

/** Удаление на сервере: по одному запросу на сообщение, не больше четырёх
 *  разом — пачка из режима выбора не забивает сеть. Ошибки молча, как раньше:
 *  не удалилось — сообщение вернётся со следующей синхронизацией. */
function removeMessages(ids: string[], scope: "me" | "all") {
  const queue = [...ids];
  const next = (): Promise<void> => {
    const id = queue.shift();
    return id ? api.removeMessage(id, scope).catch(() => {}).then(next) : Promise.resolve();
  };
  for (let i = 0; i < Math.min(4, queue.length); i++) void next();
}

/** Вторая галочка: сообщение прочитал кто-то кроме автора (в группе — хоть один). */
const readByOthers = (m: Message) => (m.read_by || []).some((r) => r.id !== (m.sender?.id || m.sender_id));

/** Последняя высота экранной клавиатуры — под неё подгоняется шторка стикеров «Мяты». */
const KB_HEIGHT_KEY = "hyax:kb-height";
/** Кривые клавиатуры iOS — те же, что в main.tsx (IOS_OPEN / IOS_CLOSE). */
const IOS_NATIVE = Capacitor.getPlatform() === "ios";
const IOS_KB_OPEN = "cubic-bezier(0.38, 0.8, 0.125, 1)";
const IOS_KB_CLOSE = "cubic-bezier(0.3, 1, 0.3, 1)";
let lastKbHeight: number = (() => {
  try { const v = parseInt(localStorage.getItem(KB_HEIGHT_KEY) || "", 10); return v > 120 && v < 700 ? v : 328; } catch { return 328; }
})();

// Мобильный чат двигается через transform, и fixed внутри него ограничен
// слоем чата. Не добавляем DOM-обёртку: окна используют свои z-index и порталы.
function ChatOverlays({ mobile, active, children }: { mobile: boolean; active: boolean; children: React.ReactNode }) {
  if (!mobile) return <>{children}</>;
  return active ? createPortal(children, document.body) : null;
}

const ChatWindow = ({ chatId, userId, premium, onBack, title, peer, onCall, group, onGroupUpdated, messagePing, pingChatId, active = true, transitioning = false, reactionEvent, onRov, saved, chats, savedChatId, onLatest, unreadAtOpen }: ChatWindowProps) => {
  const activeRef = useRef(active);
  activeRef.current = active;
  // Возврат к списку — жестом от левого края. Кнопку в шапке убрали:
  // на телефоне привычнее свайп, как в нативных приложениях. Только у окна
  // на экране: окна из пула недавних переписок слушали жест тоже.
  // «Сдвиг» (lib/navAnim): свайп назад ведёт Chat.tsx — за пальцем.
  const rootRef = useRef<HTMLDivElement>(null);
  useSwipeBack(onBack, active && navAnim() !== "slide", rootRef);
  const mintTheme = useMint();
  const isMobile = useIsMobile();
  // Панель стикеров: выезжает над полем ввода, как в мессенджерах.
  const [stickersOpen, setStickersOpen] = useState(false);
  const [stickersWarm, setStickersWarm] = useState(false);
  useEffect(() => {
    if (stickersOpen) setStickersWarm(true);
  }, [stickersOpen]);
  // Граффити: окно с моими рисунками (pick) или сразу холст (draw, кисть в панели стикеров).
  const [graffiti, setGraffiti] = useState<null | "pick" | "draw">(null);
  // Действие из меню сообщения — адресат автор сообщения; из панели в группе —
  // сначала выбираем, кому.
  const [actionFor, setActionFor] = useState<{ id: string; username: string } | null>(null);
  const [actionTargetPick, setActionTargetPick] = useState<ChatActionInfo | null>(null);
  // Аудио-стикеры: каталог с сервера, выбранный звук уедет с сообщением
  // и прозвучит у получателя (в пуше и в открытом приложении).
  const [sounds, setSounds] = useState<NotificationSoundInfo[]>([]);
  const [selectedSound, setSelectedSound] = useState<NotificationSoundInfo | null>(null);
  // Открытая на весь экран картинка: { url, name }.
  // Просмотр картинок: держим весь список переписки и позицию в нём, чтобы
  // листать свайпом. Картинки альбома идут подряд — они и в ленте соседи.
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; index: number } | null>(null);
  const openViewer = (messageId: string) => {
    const items: ViewerItem[] = messages
      .filter((m) => m.file_url && !m.download_only && isImageFile(m.file_name, m.file_url) && !imageLoadErrors.has(m.id))
      .map((m) => ({ raw: m.file_url as string, name: m.file_name || "image", messageId: m.id }));
    const index = Math.max(0, items.findIndex((x) => x.messageId === messageId));
    if (items.length) setViewer({ items, index });
  };
  // Проигрывание аудио-стикера по тапу; тап в любом месте прерывает.
  const [playingSoundId, setPlayingSoundId] = useState<string | null>(null);
  const soundStopRef = useRef<(() => void) | null>(null);
  // Просмотр профиля собеседника (тап по имени в шапке, только 1:1).
  const [profileOpen, setProfileOpen] = useState(false);
  // Обои: чат целиком (с wallpaper/my_wallpaper) подтягиваем отдельно и
  // перечитываем по событию от собеседника. Меню «⋮» — профиль/настройки и обои.
  // Кеш чатов между входами + начальные поля из списка чатов: обои видны сразу,
  // без пустого кадра на перечитывании и без гонки при быстром переключении чатов.
  const chatFromList = chatId ? (chats?.find((c) => c.id === chatId) as ChatFull | undefined) : undefined;
  const [chatInfo, setChatInfo] = useState<ChatFull | null>(() => (chatId && (chatInfoCache.get(chatId) || chatFromList)) || null);
  const chatInfoReqRef = useRef(0);
  const pinRequestRef = useRef(0);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  // Поиск по сообщениям этого чата (ChatSearchPanel) — из меню шапки или Ctrl/Cmd+F.
  const [searchOpen, setSearchOpen] = useState(false);
  // Увеличенный треугольник: рядом с ним кнопку «Аа» не показываем — управление в плашке.
  const bigNoteId = useVideoNoteSlice((st) => (st.mode === "big" ? st.note?.id ?? null : null));
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  // «Мой звук в этом чате» (SoundPicker): с ним собеседник слышит мои сообщения.
  const [mySoundOpen, setMySoundOpen] = useState(false);
  // Эффект сообщения (lib/effects): что сейчас сыплется по экрану — и у
  // отправителя, и у получателя (по событию из сокета, см. Chat.tsx).
  const [burst, setBurst] = useState<(EffectPlay & { key: number }) | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.chat_id !== chatId) return;
      const play = effectOf(d);
      if (!play) return;
      // Сообщение могло прийти в ленту раньше события — тогда уже сыграло.
      if (d.id && playedBursts.has(String(d.id))) return;
      setBurst({ ...play, key: Date.now() });
      if (d.id) markBurstsSeen([String(d.id)]);
    };
    window.addEventListener("hyax:burst", on);
    return () => window.removeEventListener("hyax:burst", on);
  }, [chatId]);
  const [wallpaperAnim, setWallpaperAnim] = useState(() => getSetting("wallpaper_anim"));
  const loadChatInfo = useCallback(() => {
    if (!chatId) return;
    const reqId = ++chatInfoReqRef.current;
    const targetId = chatId;
    const pinRequest = ++pinRequestRef.current;
    api.getChat(targetId).then((c) => {
      // Устаревший ответ не должен вернуть прежние обои при следующем открытии.
      if (chatInfoReqRef.current !== reqId || c?.id !== targetId) return;
      chatInfoCache.set(targetId, c);
      setChatInfo(c);
      // При открытии закреп приходит тем же запросом, что и обои.
      if (pinRequestRef.current === pinRequest) setPinned(c.pinned_message || null);
    }).catch(() => {});
  }, [chatId]);
  useEffect(() => {
    const cached = chatId ? (chatInfoCache.get(chatId) || (chats?.find((c) => c.id === chatId) as ChatFull | undefined) || null) : null;
    setChatInfo(cached);
    setPinned(null);
    loadChatInfo();
    return () => { chatInfoReqRef.current++; pinRequestRef.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadChatInfo, chatId]);
  useEffect(() => {
    const onWp = (e: Event) => { if ((e as CustomEvent).detail?.chat_id === chatId) loadChatInfo(); };
    const onSetting = (e: Event) => { if ((e as CustomEvent).detail?.key === "wallpaper_anim") setWallpaperAnim((e as CustomEvent).detail.value); };
    window.addEventListener("hyax:wallpaper", onWp);
    window.addEventListener("hyax:setting", onSetting);
    return () => { window.removeEventListener("hyax:wallpaper", onWp); window.removeEventListener("hyax:setting", onSetting); };
  }, [chatId, loadChatInfo]);

  // ---- Секретный чат (lib/secret.ts, backend/chat/secret.py) ----
  // Ключ живёт только на устройстве. Нет ключа — читать и писать нельзя:
  // вместо поля ввода плашка (принять / ждём собеседника / другое устройство).
  const isSecret = chatInfo?.kind === "secret";
  useEffect(() => {
    if (!active || !chatId || isSecret) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === "KeyF" || e.key.toLowerCase() === "f")) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, chatId, isSecret]);
  const secretInfo = (chatInfo?.secret ?? null) as SecretInfo | null;
  // Запрос на переписку (у собеседника «Подтверждать новые чаты»): пока не
  // принят, писать и звонить нельзя никому; принимает тот, кого ждёт чат.
  const reqPending = !!chatInfo?.pending_for && chatInfo?.id === chatId;
  const reqForMe = reqPending && String(chatInfo?.pending_for) === String(userId);
  const [reqBusy, setReqBusy] = useState(false);
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail?.chat_id === chatId) loadChatInfo(); };
    window.addEventListener("hyax:chatreq", on);
    return () => window.removeEventListener("hyax:chatreq", on);
  }, [chatId, loadChatInfo]);
  const answerRequest = async (accept: boolean) => {
    if (!chatId || reqBusy) return;
    if (!accept && !(await confirmDialog(tr("Отклонить запрос? Чат удалится у вас и у собеседника."), { ok: tr("Отклонить") }))) return;
    setReqBusy(true);
    try {
      if (accept) {
        const c = await api.acceptChatRequest(chatId);
        if (c?.id) { chatInfoCache.set(chatId, c); setChatInfo(c); }
      } else {
        await api.declineChatRequest(chatId);
        toast.success(tr("Запрос отклонён"));
        onBack?.();
      }
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    } finally {
      setReqBusy(false);
    }
  };
  const [skey, setSkey] = useState<{ key: CryptoKey; fp: string } | null>(null);
  const [hasHalf, setHasHalf] = useState(false);
  const [secretBusy, setSecretBusy] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [secretIntroOpen, setSecretIntroOpen] = useState(false);
  useEffect(() => {
    let off = false;
    setSkey(null);
    if (!isSecret || !chatId) return;
    chatKey(chatId, secretInfo, userId).then((k) => { if (!off) setSkey(k); }).catch(() => {});
    hasLocalHalf(chatId).then((h) => { if (!off) setHasHalf(h); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, isSecret, secretInfo?.state, secretInfo?.responder_pub, userId]);
  useEffect(() => {
    // Собеседник принял или отклонил — перечитываем чат (событие из Chat.tsx).
    const on = (e: Event) => { if ((e as CustomEvent).detail?.chat_id === chatId) loadChatInfo(); };
    window.addEventListener("hyax:secret", on);
    return () => window.removeEventListener("hyax:secret", on);
  }, [chatId, loadChatInfo]);
  const acceptSecret = async () => {
    if (!chatId || secretBusy) return;
    if (!secretSupported()) { toast.error(tr("Это устройство не поддерживает шифрование")); return; }
    setSecretBusy(true);
    try {
      const { priv, pub } = await newKeyPair();
      await rememberPending(chatId, priv, pub);
      await api.acceptSecretChat(chatId, pub, deviceId());
      setHasHalf(true);
      loadChatInfo();
    } catch (e) {
      toast.error((e as Error).message || tr("Не удалось принять"));
    } finally {
      setSecretBusy(false);
    }
  };
  const declineSecret = async () => {
    if (!chatId) return;
    await api.declineSecretChat(chatId).catch(() => {});
    loadChatInfo();
  };
  // Новый секретный чат с собеседником этого (обычного) чата.
  const createSecret = async () => {
    if (!peer || secretBusy) return;
    if (!secretSupported()) { toast.error(tr("Это устройство не поддерживает шифрование")); return; }
    setSecretBusy(true);
    try {
      const { priv, pub } = await newKeyPair();
      const chat = await api.createSecretChat(peer.id, pub, deviceId());
      await rememberPending(chat.id, priv, pub);
      setSecretIntroOpen(false);
      navigate("/chat", { state: { chatId: chat.id, kind: "secret", title: peer.username } });
    } catch (e) {
      toast.error((e as Error).message || tr("Не удалось создать"));
    } finally {
      setSecretBusy(false);
    }
  };
  // Действующие обои: личные перекрывают общие; "none" — скрыты у меня.
  // Берём данные строго для текущего chatId — без кадра чужих обоев до эффекта.
  const currentChatInfo = chatInfo && chatInfo.id === chatId ? chatInfo : (chatId ? (chatInfoCache.get(chatId) || chatFromList || null) : null);
  const wallpaper = (() => {
    const my = currentChatInfo?.my_wallpaper, shared = currentChatInfo?.wallpaper;
    if (my?.kind === "none") return null;
    const w = my?.url ? my : shared;
    return w?.url ? w : null;
  })();
  const videoWallpaper = wallpaper?.kind === "video";
  const wallpaperSrc = useMediaUrl(!videoWallpaper || wallpaperAnim ? wallpaper?.url : null);
  const wallpaperPoster = useMediaUrl(videoWallpaper ? wallpaper?.poster : null);
  const stillSrc = videoWallpaper ? wallpaperPoster : wallpaperSrc;
  const [paintedStill, setPaintedStill] = useState("");
  const stillPending = !!(videoWallpaper ? wallpaper?.poster : wallpaper?.url) && (!stillSrc || paintedStill !== stillSrc);
  // На iOS <video> без жеста не стартует (энергосбережение) — там анимацию
  // крутит WebP-картинка того же ролика: ей автозапуск не нужен.
  const wallpaperAnimSrc = useMediaUrl(active && !transitioning && wallpaperAnim && Capacitor.getPlatform() === "ios" ? wallpaper?.anim || null : null);
  const earWallpaperUrl = wallpaper && (wallpaperSrc || wallpaperPoster)
    ? ((wallpaper.kind === "video" ? wallpaperPoster : wallpaperSrc) || wallpaperSrc || null)
    : null;
  useEffect(() => {
    if (!active) return;
    const w = window as unknown as { __hyaxActiveWallpaper?: string | null };
    w.__hyaxActiveWallpaper = earWallpaperUrl;
    window.dispatchEvent(new CustomEvent("hyax:active-wallpaper", { detail: { url: earWallpaperUrl } }));
    return () => {
      if (w.__hyaxActiveWallpaper === earWallpaperUrl) {
        w.__hyaxActiveWallpaper = null;
        window.dispatchEvent(new CustomEvent("hyax:active-wallpaper", { detail: { url: null } }));
      }
    };
  }, [active, earWallpaperUrl]);
  // Профиль автора пересланного сообщения — по тапу на «Переслано от».
  const [viewProfileId, setViewProfileId] = useState<string | null>(null);
  const openMention = useCallback((id: string) => { if (id !== userId) setViewProfileId(id); }, [userId]);
  // «Просмотры и реакции» — поимённый список из меню сообщения.
  const [viewersFor, setViewersFor] = useState<string | null>(null);
  const navigate = useNavigate();
  // Пост из канала открывает канал (даже если подписан автор), остальное — профиль.
  const openForwardOrigin = (m: Message) => {
    if (m.forwarded_chat) navigate("/chat", { state: { chatId: m.forwarded_chat.id, kind: "channel", title: m.forwarded_chat.name } });
    else if (m.forwarded_from) setViewProfileId(m.forwarded_from.id);
  };
  // Реплай: на какое сообщение сейчас отвечаем (черновик над полем ввода).
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const replyToRef = useRef(replyTo);
  replyToRef.current = replyTo;
  // Редактирование своего текстового сообщения.
  const [editing, setEditing] = useState<Message | null>(null);
  // Удаление с отменой (5с): прячем локально, коммитим по таймеру.
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  // Удаление: сначала анимация на пузыре (lib/deleteAnim — съели, сломали,
  // шредер, замазали, утащил муравей, сожгли, растворили — случайно), потом
  // строка плавно схлопывается (msg-collapsing), и соседние сообщения
  // подъезжают на её место без скачка.
  const COLLAPSE_MS = 340;
  const EAT_MS = DELETE_ANIM_MS + COLLAPSE_MS;
  const [eatingIds, setEatingIds] = useState<Set<string>>(new Set());
  const [collapsingIds, setCollapsingIds] = useState<Set<string>>(new Set());
  // Удаление отменили посреди анимации — её таймеры эти id не трогают.
  const undoneRef = useRef<Set<string>>(new Set());
  const rowOf = (id: string) => document.getElementById(`msg-${id}`);
  const eatThenHide = (ids: string[]) => {
    if (!ids.length) return;
    ids.forEach((i) => undoneRef.current.delete(i));
    setEatingIds((prev) => { const n = new Set(prev); ids.forEach((i) => n.add(i)); return n; });
    requestAnimationFrame(() => ids.forEach((id) => playDeleteAnimation(rowOf(id))));
    setTimeout(() => {
      const whole: string[] = [];
      ids.forEach((id) => {
        const row = rowOf(id);
        if (!row || undoneRef.current.has(id)) return;
        // Тело сообщения — прямой потомок строки с пузырём. Перед ним в строке
        // могут стоять разделители (дата, «Непрочитанные»): тогда схлопываем
        // только тело, а разделитель остаётся на месте — после удаления он
        // встанет у следующего сообщения ровно там же.
        let body = row.querySelector<HTMLElement>("[data-bubble]");
        while (body && body.parentElement && body.parentElement !== row) body = body.parentElement;
        if (body && body.parentElement === row && body !== row.firstElementChild) {
          body.style.maxHeight = `${body.offsetHeight}px`;
          body.style.overflow = "hidden";
          body.getBoundingClientRect();
          body.style.transition = `max-height ${COLLAPSE_MS}ms cubic-bezier(.4, 0, .2, 1), opacity 200ms ease-out`;
          body.style.maxHeight = "0px";
          body.style.opacity = "0";
          return;
        }
        // Высоту фиксируем числом — из неё и схлопываем до нуля.
        row.style.maxHeight = `${row.offsetHeight}px`;
        row.getBoundingClientRect();
        whole.push(id);
      });
      if (whole.length) setCollapsingIds((prev) => { const n = new Set(prev); whole.forEach((i) => n.add(i)); return n; });
    }, DELETE_ANIM_MS);
    setTimeout(() => {
      const gone = ids.filter((i) => !undoneRef.current.has(i));
      setHiddenIds((prev) => { const n = new Set(prev); gone.forEach((i) => n.add(i)); return n; });
      setEatingIds((prev) => { const n = new Set(prev); ids.forEach((i) => n.delete(i)); return n; });
      setCollapsingIds((prev) => { const n = new Set(prev); ids.forEach((i) => n.delete(i)); return n; });
    }, EAT_MS);
  };
  // Отложенное удаление — одно сообщение из меню или пачка из режима выбора.
  const [undoBar, setUndoBar] = useState<{ ids: string[]; scope: "me" | "all" } | null>(null);
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Отложенное удаление (5 с на «Отменить»): что именно, — чтобы при уходе из
   *  чата раньше срока удалить сразу, а не потерять (баг-репорты 4c10b648, b2c04526:
   *  «не удаляется из избранного» — удалили и сразу вышли, таймер снимался). */
  const pendingDeleteRef = useRef<{ ids: string[]; scope: "me" | "all" } | null>(null);
  // Настройки группы (клик по названию группы). Заголовок держим локально,
  // чтобы переименование отражалось сразу.
  const [groupOpen, setGroupOpen] = useState(false);
  const [giftsOpen, setGiftsOpen] = useState(false);
  const showPurchases = canSeePurchases();
  const [headerTitle, setHeaderTitle] = useState(title || "");
  useEffect(() => { setHeaderTitle(title || ""); }, [title]);
  const isGroup = !!group?.is_group;
  // Мой питомец: при follow_owner=true следует за хозяином по открытым чатам;
  // при follow_owner=false (самовыгул) может сам заглянуть в активный чат.
  const petsOn = usePetsAvailable();
  const myPet = useMyPet(petsOn ? userId : null);
  const petFollow = usePetFollow();
  const followTriedRef = useRef<string | null>(null);
  const roamTriedRef = useRef<string | null>(null);
  useEffect(() => { followTriedRef.current = null; roamTriedRef.current = null; }, [chatId, petFollow]);
  useEffect(() => {
    if (!active || !chatId || !myPet) return;
    if (!reqPending && !saved) setLastActiveChatId(chatId);
    if (!petFollow) {
      // Режим самовыгула: сообщаем серверу об открытом чате — питомец может заглянуть сам.
      if (!reqPending && !saved && !(isGroup && group?.pet_limit === 0) && roamTriedRef.current !== chatId) {
        roamTriedRef.current = chatId;
        api.visitPetChat(chatId)
          .then((r) => { if (r.pet) rememberPet(r.pet); })
          .catch(() => {});
      }
      return;
    }
    if (reqPending || saved || (isGroup && group?.pet_limit === 0)) {
      if (isGroup && group?.pet_limit === 0 && followTriedRef.current !== chatId) {
        followTriedRef.current = chatId;
        toast(tr("В этом чате не нашлось места для питомца"));
      }
      if (myPet.chat_id) {
        setPetFollowActiveChat(null);
        schedulePetFollowLeave(myPet.chat_id, 0);
      }
      return;
    }
    setPetFollowActiveChat(chatId);
    const inHungerRaid = "rpg" in myPet && myPet.rpg?.status === "hunger_raid";
    if (!inHungerRaid && myPet.chat_id !== chatId && followTriedRef.current !== chatId) {
      followTriedRef.current = chatId;
      api.updateMyPet({ chat_id: chatId })
        .then((p) => { rememberPet(p); })
        .catch(() => { toast(tr("В этом чате не нашлось места для питомца")); });
    }
    return () => {
      setPetFollowActiveChat(null);
      schedulePetFollowLeave(chatId, 600);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, chatId, petFollow, myPet?.id, reqPending, saved]);
  // Мои права в группе (lib/groupRights): владелец — все, админ — выданные.
  const groupRights = isGroup ? myGroupRights(group as { creator?: string | null; my_rights?: string[] } | null, userId) : [];
  // «Печатает…», «записывает голосовое…» собеседника (lib/chatActivity): в группе — с именем.
  const activityText = activityLabel(useChatActivity(chatId), isGroup);
  // Ушли из чата — «печатает» там больше не горит.
  useEffect(() => () => reportActivity(chatId, "stop"), [chatId]);
  // Голосовые играют в общем плеере (lib/player) с первого тапа: при уходе из
  // чата ничего не переключается — полоска плеера просто становится видна.
  // Очередь — это голосовое и следующие за ним по ленте (цепочка, как в
  // мессенджерах); перешло к следующему — подкручиваем ленту к нему.
  useEffect(() => {
    if (!active) return;
    setOpenChat(chatId);
    return () => setOpenChat(null);
  }, [chatId, active]);
  useEffect(() => {
    const onCleared = (e: Event) => {
      const detail = (e as CustomEvent<{ chatId?: string }>).detail;
      if (detail?.chatId === chatId) setMessages([]);
    };
    window.addEventListener("hyax:chat-cleared", onCleared);
    return () => window.removeEventListener("hyax:chat-cleared", onCleared);
  }, [chatId]);
  useEffect(() => {
    let last = currentTrack()?.id;
    return subscribePlayer(() => {
      const t = currentTrack();
      if (t?.id === last) return;
      last = t?.id;
      if (t?.kind === "voice" && t.chatId === chatId && messagesListRef.current.some((m) => m.id === t.id)) {
        document.getElementById(`msg-${t.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    });
  }, [chatId]);
  // Голосовые: удержание кнопки пишет, отпускание отправляет, увод пальца
  // в сторону отменяет — как в мессенджерах.
  const {
    recording,
    seconds: recSeconds,
    stream: recStream,
    zoom: recZoom,
    facing: recFacing,
    canSwitch: canSwitchCam,
    switching: switchingCam,
    numberedCameras,
    switchCamera,
    start: startRec,
    stop: stopRec,
    getLastErrorName: getRecErrorName,
  } = useMediaRecorder();
  // Короткий тап по кнопке переключает голос ↔ треугольник, удержание пишет.
  // Кнопка справа от поля ввода работает в трёх режимах: голосовое → видео →
  // Р.Ё.В. Короткий тап переключает режим, удержание запускает действие.
  type ComposerMode = RecordKind | "rov";
  const [recordKind, setRecordKind] = useState<ComposerMode>("audio");
  // Пока пишем голосовое или треугольник — собеседник видит «записывает…» / «снимает…».
  useEffect(() => {
    if (!recording || !chatId || recordKind === "rov") return;
    const kind = recordKind === "video" ? "video" : "voice";
    reportActivity(chatId, kind);
    const timer = setInterval(() => reportActivity(chatId, kind), 3000);
    return () => { clearInterval(timer); reportActivity(chatId, "stop"); };
  }, [recording, recordKind, chatId]);
  // Панель записи: тап по кнопке записи раскрывает ряд кнопок на ширину строки —
  // голосовое (над ним — запись без рук), треугольник (над ним — переворот и
  // камера), Р.Ё.В. и «свернуть»; поле текста на это время прячется. Удержание
  // самой кнопки по-прежнему сразу пишет голосовое.
  const [recExpanded, setRecExpandedState] = useState(false);
  const recExpandedRef = useRef(false);
  // Поле текста после первого раскрытия проявляется плавно (анимация
  // перезапускается, когда оно выходит из display: none).
  const fieldAnimRef = useRef(false);
  const setRecExpanded = (v: boolean) => { recExpandedRef.current = v; if (v) fieldAnimRef.current = true; setRecExpandedState(v); };
  // Сворачивание с анимацией: ряд уезжает обратно к кнопке, потом снимается.
  const [recClosing, setRecClosing] = useState(false);
  const recCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeKindRef = useRef<ComposerMode>("audio");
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
  const [roving, setRoving] = useState(false);
  // Фронтальная/задняя камера для видео-сообщений (выбор до записи: удержание
  // занимает единственный палец, переключать во время съёмки нечем).
  const [facing, setFacing] = useState<"user" | "environment">("user");
  // Premium по умолчанию снимает параллелограмм. Кнопка циклически проходит
  // через два треугольника и затем параллелограмм, в том числе во время записи.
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
  const pressStartedAtRef = useRef(0);
  // Жест записи: удержание захватывает устройство, тап только переключает режим.
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedRef = useRef(false);      // запись реально идёт
  const startingRef = useRef(false);     // устройство ещё захватывается
  const stopRequestedRef = useRef(false);// палец отпустили во время захвата
  const [cancelArmed, setCancelArmed] = useState(false);
  // Отклик, пока устройство просыпается и пока запись дописывается: на iPhone
  // камера и микрофон включаются заметное время, а после отпускания iOS ещё
  // дописывает файл. Без этих фаз экран в эти секунды замирал, и казалось,
  // что приложение зависло.
  //  starting — удержание распознано, микрофон/камера включаются;
  //  finishing — палец отпущен, запись закрывается перед отправкой.
  const [recPhase, setRecPhase] = useState<"idle" | "starting" | "finishing">("idle");
  // Запись треугольника на весь экран переписки: размер — сколько влезает
  // между шапкой и панелью записи (под ним ещё ряд кнопок), до 320 px.
  const videoRecShown = recordKind === "video" && (recording || recPhase === "starting");
  const recStageRef = useRef<HTMLDivElement>(null);
  const [recSize, setRecSize] = useState(240);
  useLayoutEffect(() => {
    const el = recStageRef.current;
    if (!videoRecShown || !el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const h = el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
      const w = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      // 2 ряда управления и зазоры.
      setRecSize(Math.round(Math.max(60, Math.min(320, w * 0.78, h - 120))));
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [videoRecShown]);
  const [recPressed, setRecPressed] = useState(false);
  // Запись закреплена свайпом вверх: палец отпущен, запись идёт; тап по
  // стрелке отправляет, крестик отменяет.
  const [recLocked, setRecLocked] = useState(false);
  // Прогресс свайпа вверх для подсказки в строке записи.
  const [lockProgress, setLockProgress] = useState(0);
  const recLockedRef = useRef(false);
  const lockGestureRef = useRef(false); // палец ещё лежит после закрепления
  // Фоновая готовность текста и выбор пользователя независимы.
  const [openTranscripts, setOpenTranscripts] = useState<Set<string>>(() => new Set());
  useEffect(() => { setOpenTranscripts(new Set()); }, [chatId, userId, active]);
  const toggleTranscript = (id: string, show: boolean) => setOpenTranscripts(prev => {
    if (prev.has(id) === show) return prev;
    const next = new Set(prev);
    if (show) next.add(id);
    else next.delete(id);
    return next;
  });
  // Сообщение, для которого открыт выбор реакции, и раскрыт ли полный набор.
  const [reactFor, setReactFor] = useState<Message | null>(null);
  // Какая кнопка сейчас нажата: пока ответ не ушёл, повторное нажатие не пускаем.
  const [pressing, setPressing] = useState<string | null>(null);
  // Где кончается шапка: по этой метке под ней встаёт мини-плеер, а за ним —
  // полоса закрепления. Высота шапки разная на телефоне и на десктопе.
  const headerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Переменная общая: пишет только окно на экране. Скрытые окна пула и
    // Избранного раньше переписывали её своей шапкой, и в списке чатов полоска
    // плеера уходила под фильтры (баг-репорт c66f4428).
    if (!active) return;
    const set = () => {
      const h = headerRef.current?.offsetHeight;
      if (h) document.documentElement.style.setProperty("--player-top", `${h}px`);
    };
    set();
    window.addEventListener("resize", set);
    return () => {
      window.removeEventListener("resize", set);
      document.documentElement.style.removeProperty("--player-top");
      // Список чатов (ChatSidebar) мерит свою шапку заново.
      window.dispatchEvent(new CustomEvent("hyax:player-top"));
    };
  }, [chatId, peer?.id, active]);
  // Музыка из сообщения (или всего альбома), для которой выбирают плейлист.
  const [playlistFor, setPlaylistFor] = useState<PickTrack[] | null>(null);
  const [sendToRoomFor, setSendToRoomFor] = useState<{ id: string; kind: "video" | "meme" | "track"; label?: string } | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
  // Дублируем флаг отмены ссылкой: отпускание может прийти раньше, чем React
  // перерисует состояние, и запись ушла бы собеседнику вопреки жесту.
  const cancelArmedRef = useRef(false);
  // Долгий тап по сообщению открывает меню — так же, как в мессенджерах,
  // где системное выделение текста только мешает.
  const [menuMessage, setMenuMessage] = useState<Message | null>(null);
  // Жалоба на сообщение — шторка поверх ленты.
  const [reportFor, setReportFor] = useState<Message | null>(null);
  // Позиция меню: задана — компактное меню у курсора (десктоп, правый клик);
  // null — нижняя шторка (телефон, долгое удержание).
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = () => { setMenuMessage(null); setMenuPos(null); };
  // «Выделить текст»: окно с выделяемым текстом сообщения (SelectTextSheet).
  const [selectFor, setSelectFor] = useState<Message | null>(null);
  // Добавление людей в чат: личная переписка при этом становится группой.
  const [addOpen, setAddOpen] = useState(false);
  // Закреплённое сообщение чата (одно) — полоса под шапкой.
  const [pinned, setPinned] = useState<PinnedInfo | null>(null);
  // Сообщение, для которого открыт выбор чата пересылки.
  const [forwardFor, setForwardFor] = useState<Message[] | null>(null);
  // Режим выбора: несколько сообщений — переслать или в избранное одним
  // пакетом. null — обычный режим. Входим из меню сообщения («Выбрать»).
  const [selected, setSelected] = useState<Set<string> | null>(null);
  /** Отметка строки ленты; у альбома — всех его сообщений разом (пузырь один). */
  const toggleSelected = (ids: string[]) => setSelected((prev) => {
    const n = new Set(prev || []);
    const on = !n.has(ids[0]);
    ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
    return n;
  });
  const selectedMessages = () => (selected ? messages.filter((m) => selected.has(m.id) && !m.pending) : []);
  // Шторка «Удалить N сообщений?» из режима выбора.
  const [deleteAsk, setDeleteAsk] = useState<Message[] | null>(null);

  const loadPinned = async () => {
    if (!chatId) return;
    try {
      const req = ++pinRequestRef.current;
      const c = await api.getChat(chatId);
      if (req === pinRequestRef.current && c?.id === chatId) setPinned(c.pinned_message || null);
    } catch {
      /* закреп не критичен */
    }
  };

  const togglePin = async (m: Message, pin: boolean) => {
    closeMenu();
    try {
      const r = await api.pinMessage(m.id, pin);
      pinRequestRef.current++;
      setPinned(r.pinned_message);
      toast.success(pin ? tr("Закреплено") : tr("Откреплено"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось"));
    }
  };

  // Прокрутка к закреплённому или найденному в поиске:
  // 1) если строка уже в DOM — сразу едем к ней без пересборки ленты;
  // 2) если в памяти или в локальном кэше истории (IndexedDB) — вырезаем окно ±35
  //    сообщений вокруг цели (НЕ раздувая DOM на весь чат до 1_000_000);
  // 3) иначе запрашиваем окно на сервере.
  const jumpAnchorRef = useRef<{ el: HTMLElement; top: number; until: number } | null>(null);
  const jumpToMessage = async (id: string) => {
    jumpAnchorRef.current = null;
    let el = document.getElementById(`msg-${id}`);
    if (!el && chatId) {
      const all = messagesListRef.current;
      const localIdx = all.findIndex((m) => m.id === id);
      if (localIdx >= 0) {
        const radius = 35;
        const start = Math.max(0, localIdx - radius);
        const end = Math.min(all.length, localIdx + radius + 1);
        const slice = all.slice(start, end);
        const newerLeft = end < all.length;
        const olderLeft = start > 0 || hasMoreRef.current;
        windowedRef.current = newerLeft;
        setWindowed(newerLeft);
        setHasMore(olderLeft);
        hasMoreRef.current = olderLeft;
        setRenderLimit(Math.max(100, slice.length));
        setMessages(slice);
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(null))));
        el = document.getElementById(`msg-${id}`);
      }
    }
    if (!el && chatId && !isSecret) {
      try {
        const win = await getHistoryWindow(chatId, id, 35);
        if (chatId !== chatIdRef.current) return;
        if (win?.messages.length) {
          windowedRef.current = win.hasNewer;
          setWindowed(win.hasNewer);
          setHasMore(win.hasMore);
          hasMoreRef.current = win.hasMore;
          setRenderLimit(Math.max(100, win.messages.length));
          setMessages(win.messages.map(prefillSecret));
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(null))));
          el = document.getElementById(`msg-${id}`);
        }
      } catch {
        /* кэш недоступен — пойдём на сервер */
      }
    }
    if (!el && chatId) {
      setJumping(true);
      try {
        const r = await api.syncMessages(chatId, { around: id, limit: 60 });
        if (chatId !== chatIdRef.current) return; // чат успели переключить
        if (r.messages.length) {
          // Окно заменяет ленту целиком: между ним и концом переписки может
          // быть пропуск, и склеивать их нельзя. Вернуться к последним
          // сообщениям — кнопкой «вниз» (она перезагрузит хвост).
          windowedRef.current = !!r.has_newer;
          setWindowed(!!r.has_newer);
          setHasMore(r.has_more);
          hasMoreRef.current = r.has_more;
          setRenderLimit(Math.max(100, r.messages.length));
          setMessages(r.messages);
          if (!isSecret) void mergeHistory(chatId, r.messages);
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(null))));
          el = document.getElementById(`msg-${id}`);
        }
      } catch {
        /* не нашлось — скажем об этом ниже */
      } finally {
        setJumping(false);
      }
    }
    if (!el) { toast(tr("Сообщение не найдено — возможно, удалено")); return; }
    // К сообщению едем вручную: лента больше не считается прижатой к низу,
    // иначе наблюдатель за размером тут же вернул бы её обратно.
    pinnedRef.current = false;
    // Пока едем, обработчик прокрутки не должен решить, что лента «у низа», и
    // вернуть её обратно (так закреп на десктопе не доезжал: плавная прокрутка
    // начинается у самого низа, dist < 80 — и лента тут же прижималась снова).
    jumpingRef.current = Date.now() + 2500;
    // Даём ленте улечься (картинки, догрузка), затем плавно ведём сообщение в
    // центр, каждый кадр пересчитывая цель: scrollIntoView(smooth) бросало
    // прокрутку на полпути, когда лента сдвигалась под ним, — отсюда «странный»
    // переход по закрепу.
    await new Promise((res) => setTimeout(res, 120));
    await centerMessage(el);
    // Удерживаем найденное сообщение ровно на месте, пока вокруг догружаются медиа.
    if (el.isConnected) {
      jumpAnchorRef.current = { el, top: el.getBoundingClientRect().top, until: Date.now() + 4000 };
    }
    // Подсветка держится, пока человек сам не тронет ленту.
    highlightFound(el);
  };

  /** Плавно подвести сообщение к центру ленты (~0.5 с, ease-out), следя за
   *  его положением: цель считается заново на каждом кадре. */
  const centerMessage = (el: HTMLElement) => new Promise<void>((done) => {
    const sc = scrollRef.current;
    if (!sc) { el.scrollIntoView({ block: "center" }); done(); return; }
    const target = () => {
      const r = el.getBoundingClientRect(), c = sc.getBoundingClientRect();
      const want = sc.scrollTop + (r.top - c.top) - (c.height - r.height) / 2;
      return Math.max(0, Math.min(want, sc.scrollHeight - sc.clientHeight));
    };
    const from = sc.scrollTop;
    const far = Math.abs(target() - from);
    // Через всю ленту не летим: сначала прыжок к соседству, оттуда плавно.
    if (far > sc.clientHeight * 4) sc.scrollTop = target() + (target() > from ? -sc.clientHeight : sc.clientHeight);
    const start = performance.now(), dur = 480, begin = sc.scrollTop;
    const ease = (x: number) => 1 - Math.pow(1 - x, 3);
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      sc.scrollTop = begin + (target() - begin) * ease(k);
      if (k < 1) requestAnimationFrame(step); else { jumpingRef.current = Date.now() + 300; done(); }
    };
    requestAnimationFrame(step);
  });

  // Элемент ленты просит показать себя целиком (увеличенный треугольник,
  // chat/media.tsx): ведём в центр, как найденное, без подсветки.
  useEffect(() => {
    const on = (e: Event) => {
      const el = (e as CustomEvent<HTMLElement>).detail;
      if (!el || !scrollRef.current?.contains(el)) return;
      pinnedRef.current = false;
      jumpingRef.current = Date.now() + 1500;
      void centerMessage(el);
    };
    window.addEventListener("hyax:reveal", on);
    return () => window.removeEventListener("hyax:reveal", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Подсветить найденное и снять подсветку при первом касании ленты
   *  (прокрутка, тап, клавиши). Предыдущую подсветку убираем сразу. */
  const highlightFound = (el: HTMLElement) => {
    setFoundId(el.id.replace(/^msg-/, ""));
    const off = () => {
      setFoundId(null);
      jumpAnchorRef.current = null;
      for (const ev of ["wheel", "touchstart", "pointerdown", "keydown"] as const) window.removeEventListener(ev, off, true);
    };
    // Чуть позже: касание, которым открыли закреп/результат поиска, не в счёт.
    setTimeout(() => { for (const ev of ["wheel", "touchstart", "pointerdown", "keydown"] as const) window.addEventListener(ev, off, true); }, 400);
  };

  /** Переслать пакет в чат; порядок — по времени: отмечать могли в любом порядке. */
  const sendForward = async (list: Message[], targetId: string) => {
    const ordered = [...list].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if (ordered.length === 1) await api.forwardMessage(ordered[0].id, targetId);
    else await api.forwardMany(ordered.map((m) => m.id), targetId);
  };
  /** Пересылка из шторки: в каждый отмеченный чат; комментарий — обычным
   *  сообщением перед пересланным, как в Telegram. Не вышло никуда — шторка
   *  остаётся открытой (false), чтобы повторить. */
  const forwardToTargets = async (list: Message[], targets: ShareTarget[], comment: string): Promise<boolean> => {
    if (!list.length || !targets.length) return false;
    const n = list.length;
    return sendToTargets(targets, comment, (id) => sendForward(list, id), (tg) => tg.kind === "saved"
      ? (n > 1 ? tr("В избранное: {n}", { n }) : tr("Добавлено в избранное"))
      : (n > 1 ? tr("Переслано {n}: {label}", { n, label: tg.title }) : tr("Переслано: {label}", { label: tg.title })),
    ).then((ok) => { if (ok) setSelected(null); return ok; });
  };

  const forwardTo = async (list: Message[], targetId: string, label: string) => {
    if (!list.length) return;
    try {
      await sendForward(list, targetId);
      toast.success(label);
      setSelected(null);
      if (targetId === chatId) syncSince();
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось переслать"));
    }
  };

  const toSaved = async (list: Message[]) => {
    closeMenu();
    let id = savedChatId;
    if (!id) {
      try { id = (await api.getSavedChat()).id; } catch { toast.error(tr("Избранное недоступно")); return; }
    }
    await forwardTo(list, id, list.length > 1 ? tr("В избранное: {n}", { n: list.length }) : tr("Добавлено в избранное"));
  };
  /** Пакет из режима выбора — в избранное. */
  const selectionToSaved = async () => {
    const list = selectedMessages();
    let id = savedChatId;
    if (!id) {
      try { id = (await api.getSavedChat()).id; } catch { toast.error(tr("Избранное недоступно")); return; }
    }
    await forwardTo(list, id, list.length > 1 ? tr("В избранное: {n}", { n: list.length }) : tr("Добавлено в избранное"));
  };
  /** Скопировать текст выбранных сообщений (медиа заменяются тегами без ссылок). */
  const selectionCopy = async () => {
    const list = selectedMessages();
    if (!list.length) return;
    const myUsername = readCache<{ username?: string }>("user")?.username || "";
    const text = formatMessagesForCopy(list, {
      myUserId: userId,
      myUsername,
      peerUsername: peer?.username,
      saved,
      resolveActionText: (raw) => {
        const msg = raw as Message;
        if (!msg.action) return "";
        const view: ActionView = msg.sender?.id === userId ? "self" : msg.action_target?.id === userId ? "you" : "third";
        const who = msg.sender?.username || tr("Кто-то");
        const whom = msg.action_target?.username || "";
        const phrase = actionTemplate(msg.action, myLang, view, msg.client_id || msg.id).replace("{who}", who).replace("{whom}", whom);
        return `${msg.action.emoji ? `${msg.action.emoji} ` : ""}${phrase}`.trim();
      },
    });
    if (!text) {
      toast.error(tr("Нечего копировать"));
      return;
    }
    try {
      await writeClipboard(text);
      toast.success(list.length > 1 ? tr("Скопировано: {n}", { n: list.length }) : tr("Скопировано"));
      setSelected(null);
    } catch {
      toast.error(tr("Не удалось скопировать"));
    }
  };
  const selectionCopyRef = useRef(selectionCopy);
  selectionCopyRef.current = selectionCopy;

  /** Название чата для списка пересылки. */
  const chatLabel = (c: ChatPick) => {
    if (c.kind === "channel") return c.name || tr("Канал");
    if (c.is_group) return c.name || tr("Группа");
    const other = c.participants?.find((p) => p.id !== userId);
    return other?.username || c.name || tr("Чат");
  };
  const [addQuery, setAddQuery] = useState("");
  const [addResults, setAddResults] = useState<Profile[]>([]);
  const [adding, setAdding] = useState(false);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Двойной тап считаем сами: событие dblclick в WKWebView до нас не доходит —
  // экран уже слушает касания для свайпа и удержания.
  const lastTapRef = useRef<{ id: string; at: number; n: number } | null>(null);
  // Перевод: мой язык, кому показываем оригинал вместо перевода, шторка настроек.
  const myLang = getLang();
  const [showOrig, setShowOrig] = useState<Set<string>>(() => new Set());
  const [translateOpen, setTranslateOpen] = useState(false);
  // «Медиа и файлы»: фото, видео, музыка, голосовые и файлы переписки.
  const [mediaOpen, setMediaOpen] = useState(false);
  useEffect(() => { setMediaOpen(false); }, [chatId]);
  const [trSettings, setTrSettings] = useState<ChatTranslate | null>(null);
  const translateOne = async (m: Message) => {
    closeMenu();
    try {
      const upd = await api.translateMessage(m.id, myLang);
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, translations: upd.translations } : x)));
      setShowOrig((s) => { const n = new Set(s); n.delete(m.id); return n; });
    } catch (e: any) { toast.error(e?.message || tr("Не удалось перевести")); }
  };
  // Касание это было или мышь: на касании двойной тап считаем сами, а
  // системное событие двойного щелчка на iPhone приходит следом — без этой
  // метки реакция ставилась и тут же снималась двумя запросами подряд.
  const touchInputRef = useRef(false);
  const holdStartRef = useRef<{ x: number; y: number } | null>(null);
  const [messages, setMessages] = useState<Message[]>(() => (chatId && chatMemo.get(chatId)?.messages.filter((m) => belongsTo(m, chatId))) || []);
  const [hasMore, setHasMore] = useState(false);
  // Для какого чата сейчас состояние messages: при смене чата этот эффект
  // срабатывает раньше эффекта загрузки, и без проверки клал бы сообщения
  // старого чата под id нового (баг-репорты 790dd6da, bfc1e8db — «сообщения
  // висят между чатами»). Плюс сверка каждого сообщения с чатом.
  const messagesForRef = useRef<string | null>(chatId || null);
  useEffect(() => {
    if (!chatId || messagesForRef.current !== chatId || !messages.length || windowedRef.current) return;
    if (!messages.every((m) => belongsTo(m, chatId))) return;
    chatMemo.set(chatId, { messages, syncedAt: syncedAtRef.current, hasMore: hasMoreRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, chatId, hasMore]);
  // Открыли чат из поиска по сообщениям (ChatSidebar → lib/jumpTo): лента
  // загрузилась — подкручиваем к найденному.
  const loaded = messages.length > 0;
  useEffect(() => {
    if (!loaded) return;
    const id = takePendingJump(chatId);
    if (!id) return;
    // Чуть позже: сразу после загрузки лента ещё встаёт вниз (scrollToBottomOnOpen,
    // openPosition) и перебивала бы наш переезд.
    const t = window.setTimeout(() => { void jumpToMessage(id); }, 500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, loaded]);
  // Список чатов узнаёт о последнем сообщении отсюда же, без ожидания своего
  // опроса. Шлём только при смене (id, текст, прочитанность).
  const onLatestRef = useRef(onLatest);
  onLatestRef.current = onLatest;
  const latestKeyRef = useRef("");
  useEffect(() => {
    if (!chatId) return;
    const last = messages[messages.length - 1];
    // В первый рендер после переключения чата в ленте ещё сообщения прошлого —
    // серверные несут поле chat, по нему их и отсекаем.
    const lastChat = (last as { chat?: string } | undefined)?.chat;
    if (!last || (lastChat && String(lastChat) !== chatId)) return;
    const read = last.sender_id === userId
      ? !!(last.is_read || last.read_by?.some((r) => r.id !== userId))
      : true;
    const latest: LatestMessage = {
      id: String(last.id), text: previewText(last), sender_id: String(last.sender_id),
      created_at: last.created_at, read,
    };
    const key = `${chatId}|${latest.id}|${latest.text}|${read}`;
    if (key === latestKeyRef.current) return;
    latestKeyRef.current = key;
    onLatestRef.current?.(chatId, latest);
  }, [messages, chatId, userId]);

  // Секретный чат: расшифровываем пришедшее. Результат запоминаем по id —
  // синхронизация приносит сообщения заново (с пустым content), второй раз
  // не расшифровываем. Не вышло (чужой ключ, порча) — честная пометка.
  // Кэши уровня модуля, а не экрана: вышли из чата и вернулись — всё уже
  // готово, без повторной загрузки и расшифровки (см. secretPlain ниже).
  const plainRef = useRef(secretPlain);
  const blobRef = useRef(secretBlobs);
  const inflightRef = useRef(new Set<string>());
  /** Поля пузыря для расшифрованного файла — как у обычного сообщения того же вида. */
  const secretMediaFields = (m: SecretMedia, url: string): Partial<Message> => {
    switch (m.k) {
      case "image": return { file_url: url, file_name: m.name || "photo.jpg", file_width: m.w ?? null, file_height: m.h ?? null, download_only: false };
      case "video": return { file_url: url, file_name: /\.(mp4|mov|m4v|webm)$/i.test(m.name) ? m.name : "video.mp4", download_only: false, poster_url: m.th ? `data:image/jpeg;base64,${m.th}` : null };
      case "audio": return { file_url: url, file_name: m.name || "audio.mp3", download_only: false };
      case "voice": return { voice_url: url, voice_duration: m.dur ?? null, file_url: null };
      case "round": return { video_url: url, video_duration: m.dur ?? null, video_mirror: !!m.mi, video_flip: !!m.fl, video_parallelogram: !!m.pg, file_url: null, video_poster: m.th ? `data:image/jpeg;base64,${m.th}` : null };
      default: return { file_url: url, file_name: m.name || "file", file_size: m.size, download_only: true };
    }
  };
  const fetchSecretMedia = async (id: string, serverUrl: string, m: SecretMedia) => {
    if (inflightRef.current.has(id)) return;
    inflightRef.current.add(id);
    const setProgress = (state: "loading" | "decrypting" | "error", progress?: number) => {
      setMessages((prev) =>
        prev.map((x) =>
          x.id === id && x._sm
            ? { ...x, _sm: { ...x._sm, state, ...(progress !== undefined ? { progress } : {}) } }
            : x,
        ),
      );
    };
    setProgress("loading", 0);
    try {
      // Шифротекст с устройства, если уже качали; иначе с сервера — и в кэш.
      let data = await cachedCipherFile(serverUrl);
      if (!data) {
        const url = serverUrl.startsWith("s3://") ? await api.signMedia(serverUrl) : mediaUrl(serverUrl);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get("content-length")) || m.size || 0;
        const reader = res.body?.getReader();
        if (reader) {
          const chunks: Uint8Array[] = [];
          let loaded = 0;
          let lastTs = 0;
          let lastPct = -1;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            chunks.push(value);
            loaded += value.byteLength;
            if (total > 0) {
              const pct = Math.min(99, Math.round((loaded / total) * 100));
              const now = performance.now();
              if (pct !== lastPct && (now - lastTs >= 100 || pct - lastPct >= 2)) {
                lastTs = now;
                lastPct = pct;
                setProgress("loading", pct);
              }
            }
          }
          const buf = new Uint8Array(loaded);
          let offset = 0;
          for (const c of chunks) {
            buf.set(c, offset);
            offset += c.byteLength;
          }
          data = buf.buffer;
        } else {
          data = await res.arrayBuffer();
        }
        void storeCipherFile(serverUrl, data.slice(0));
      }
      setProgress("decrypting", 100);
      const blob = await decryptFile(data, m);
      const fields = secretMediaFields(m, URL.createObjectURL(blob));
      blobRef.current.set(id, fields);
      setMessages((prev) => prev.map((x) => (x.id === id ? { ...x, ...fields, _ready: true, _sm: null } : x)));
    } catch {
      setProgress("error");
    } finally {
      inflightRef.current.delete(id);
    }
  };
  useEffect(() => {
    if (!skey) return;
    const todo = messages.filter((m) => m.cipher && m.content == null);
    if (!todo.length) return;
    let off = false;
    (async () => {
      const out = new Map<string, SecretPayload | null>();
      for (const m of todo) {
        let rec = plainRef.current.get(m.id);
        if (!rec || rec.cipher !== m.cipher) {
          rec = { cipher: m.cipher!, p: await decryptPayload(skey.key, m.cipher!) };
          plainRef.current.set(m.id, rec);
        }
        out.set(m.id, rec.p);
      }
      if (off) return;
      const downloads: [string, string, SecretMedia][] = [];
      for (const m of todo) {
        const p = out.get(m.id);
        if (p?.m && !blobRef.current.get(m.id) && m.file_url) {
          downloads.push([m.id, m.file_url, p.m]);
        }
      }
      setMessages((prev) => prev.map((m) => {
        if (m.content != null || !out.has(m.id)) return m;
        const p = out.get(m.id);
        if (!p) return { ...m, content: tr("🔒 Сообщение не открывается на этом устройстве"), _ready: true };
        const base = { ...m, content: p.t, entities: (p.e as TextEntity[] | undefined) ?? null,
          ...(p.q && m.reply_to ? { reply_to: { ...m.reply_to, quote: p.q } } : {}) };
        if (!p.m) return { ...base, _ready: true };
        const ready = blobRef.current.get(m.id);
        if (ready) return { ...base, ...ready, _ready: true, _sm: null };
        return {
          ...base,
          _ready: false,
          _sm: { ...p.m, state: m.file_url ? ("loading" as const) : ("error" as const), progress: 0, serverUrl: m.file_url || undefined },
        };
      }));
      for (const [id, url, mm] of downloads) void fetchSecretMedia(id, url, mm);
    })();
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, skey]);
  // Пришли в чат, где лежат «глюк-стикеры» от собеседника, ещё не
  // разыгранные: играет только самый последний, остальные помечаются
  // сыгранными — чтобы при открытии не сыпалось всё накопившееся разом.
  // Что разыграно, помнит сервер (effect_seen) — для всех моих устройств и
  // после переустановки; localStorage — только чтобы не сыграть дважды, пока
  // отметка идёт до сервера.
  useEffect(() => {
    if (!chatId) return;
    const pending = messages.filter((m) =>
      effectOf(m) && m.sender?.id !== userId && !m.pending && !m.effect_seen && !playedBursts.has(m.id));
    if (!pending.length) return;
    markBurstsSeen(pending.map((m) => m.id));
    const last = pending.reduce((a, b) => ((Date.parse(a.created_at) || 0) >= (Date.parse(b.created_at) || 0) ? a : b));
    const play = effectOf(last);
    if (play) setBurst({ ...play, key: Date.now() });
  }, [messages, chatId, userId]);
  // Действия собеседников («😉 Вася подмигивает вам») — эффектом на весь
  // экран (ActionEffect). Только свежие и только последнее: пришло несколько
  // подряд — играет последнее, остальные отмечаются показанными, чтобы жестами
  // нельзя было заспамить экран; новое во время показа заменяет его.
  const [actionFx, setActionFx] = useState<(ActionPlay & { key: number }) | null>(null);
  // Пачка жестов подряд: показ — через ACTION_FX_SETTLE_MS после последнего,
  // иначе каждый успевал мелькнуть, перебивая предыдущий.
  const actionFxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (actionFxTimer.current) clearTimeout(actionFxTimer.current); }, [chatId]);
  useEffect(() => {
    if (!chatId) return;
    const now = Date.now();
    const fresh = messages.filter((m) => m.action && m.sender?.id !== userId && !m.pending && !playedActions.has(m.id)
      && now - (Date.parse(m.created_at) || 0) < ACTION_FX_FRESH_MS);
    if (!fresh.length) return;
    markActionsPlayed(fresh.map((m) => m.id));
    const last = fresh.reduce((a, b) => ((Date.parse(a.created_at) || 0) >= (Date.parse(b.created_at) || 0) ? a : b));
    const view: ActionView = last.action_target?.id === userId ? "you" : "third";
    const who = last.sender?.username || tr("Кто-то");
    const whom = last.action_target?.username || "";
    const phrase = actionTemplate(last.action!, myLang, view, last.client_id || last.id).split(/(\{who\}|\{whom\})/).filter(Boolean).map((part, i) =>
      part === "{who}" ? <b key={i}>{who}</b> : part === "{whom}" ? <b key={i}>{whom}</b> : <span key={i}>{part}</span>);
    const target = last.action_target;
    const opponent = target?.id === userId ? readCache<Profile>("user") :
      group?.participants?.find(p => p.id === target?.id);
    const scene = sceneFor(last.action?.slug);
    const battle = scene && target && last.sender?.id
      ? { scene, sender: last.sender, target: { id: target.id, avatar_url: opponent?.avatar_url } }
      : undefined;
    const play = { emoji: last.action!.emoji, phrase, fx: last.action!.fx, key: now, battle };
    if (actionFxTimer.current) clearTimeout(actionFxTimer.current);
    actionFxTimer.current = setTimeout(() => { actionFxTimer.current = null; setActionFx(play); }, ACTION_FX_SETTLE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, chatId, userId]);
  // Текст поля ввода — в ref, а не в состоянии: иначе каждая клавиша
  // перерисовывала всё окно вместе с лентой из полусотни сообщений (разбор
  // ссылок, альбомов, реакций на каждое) — на телефоне набор шёл с запинками.
  // В состоянии только «есть ли текст» — от него зависит кнопка отправки.
  const draftRef = useRef("");
  const [hasDraft, setHasDraft] = useState(false);
  // Подсказки стикеров по макросу: последнее слово в поле сверяется с
  // индексом (lib/stickerIndex), совпадения — плашкой над полем ввода.
  const [stickerHints, setStickerHints] = useState<IndexedSticker[]>([]);
  const hintTokenRef = useRef("");
  const updateStickerHints = (text: string) => {
    const tok = lastToken(text);
    // Последнее «слово» — уже свой эмодзи (из подсказки или панели): стикеры к нему не предлагаем.
    if (tok && customRef.current.some((r) => r.offset === text.length - tok.length && r.length === tok.length)) {
      hintTokenRef.current = "";
      if (stickerHints.length) setStickerHints([]);
      return;
    }
    hintTokenRef.current = tok;
    if (tok.length < 2) { if (stickerHints.length) setStickerHints([]); return; }
    void loadStickerIndex().then((idx) => {
      if (hintTokenRef.current !== tok) return; // уже набрали дальше
      const found = matchStickers(idx, tok);
      setStickerHints((prev) => (prev.length === found.length && prev.every((p, i) => p.id === found[i].id) ? prev : found));
    });
  };
  // Свои эмодзи по обычному: перед курсором обычный эмодзи, к которому в моих
  // наборах привязаны свои (lib/stickerIndex), — плашкой над полем. Тап делает
  // набранный эмодзи своим: текст не меняется (обычный эмодзи и есть замена
  // своего у старых версий и в пушах), а в поле сразу видна картинка
  // (ComposeMirror) — и подсказки к нему больше не всплывают.
  const [emojiHints, setEmojiHints] = useState<{ at: number; len: number; items: IndexedEmoji[] } | null>(null);
  const [emojiPicked, setEmojiPicked] = useState<string | null>(null);
  const emojiHintKey = useRef("");
  const updateEmojiHints = (text: string, caret?: number | null) => {
    const end = caret ?? text.length;
    const m = trailingEmoji(text.slice(0, end));
    const key = m ? `${end - m.length}:${m}` : "";
    if (key === emojiHintKey.current) return;
    emojiHintKey.current = key;
    if (!m) { setEmojiHints(null); setEmojiPicked(null); return; }
    const at = end - m.length;
    const picked = customRef.current.find((r) => r.offset === at && r.length === m.length)?.emoji_id ?? null;
    setEmojiPicked(picked);
    if (picked) { setEmojiHints(null); return; } // уже свой — подсказывать нечего
    void loadCustomEmojiIndex().then((idx) => {
      if (emojiHintKey.current !== key) return;
      const items = matchCustomEmoji(idx, m);
      setEmojiHints(items.length ? { at, len: m.length, items } : null);
    });
  };
  const pickEmojiHint = (e: IndexedEmoji) => {
    const h = emojiHints;
    if (!h) return;
    customRef.current = customRef.current.filter((r) => r.offset + r.length <= h.at || r.offset >= h.at + h.len);
    customRef.current.push({ offset: h.at, length: h.len, emoji_id: e.id, url: e.file_url });
    setEmojiPicked(e.id);
    setEmojiHints(null);
    setStickerHints([]);
    syncMirror();
  };
  // Inline-бот: «@бот запрос» в поле → через полсекунды тишины запрос боту
  // (api.inlineQuery), ответ приходит событием hyax:inline (Chat.tsx ловит его
  // в личном сокете). Выбор строки — сообщение-заглушка «через @бота», бот
  // её заполняет сам. Список — панелью над полем ввода, как подсказки стикеров.
  type InlineResult = { id: string; title: string; description?: string; thumb_url?: string };
  const [inline, setInline] = useState<{ bot: string; query: string; queryId?: string; results: InlineResult[] | null; error?: string } | null>(null);
  const inlineTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inlineWait = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inlineQidRef = useRef<string | null>(null);
  const parseInline = (text: string) => {
    const m = /^@([A-Za-z0-9_]{2,32})\s+([\s\S]{1,256})$/.exec(text);
    return m ? { bot: m[1], query: m[2].trim() } : null;
  };
  const updateInline = (text: string) => {
    let p = isSecret ? null : parseInline(text);
    // «@ник текст», где ник — участник этого чата или собеседник, — это
    // упоминание, а не запрос к боту: к серверу не ходим и «Бот не найден»
    // не показываем.
    if (p) {
      const nick = p.bot.toLowerCase();
      const known = [peer?.username, ...(group?.participants || []).map((x) => x.username)].filter(Boolean).map((u) => (u as string).toLowerCase());
      if (known.includes(nick)) p = null;
    }
    if (inlineTimer.current) { clearTimeout(inlineTimer.current); inlineTimer.current = null; }
    if (!p || !p.query) { inlineQidRef.current = null; setInline((prev) => (prev ? null : prev)); return; }
    setInline((prev) => (prev && prev.bot === p.bot && prev.query === p.query ? prev : { bot: p.bot, query: p.query, results: null }));
    inlineTimer.current = setTimeout(async () => {
      if (!chatId) return;
      try {
        const { query_id } = await api.inlineQuery(p.bot, p.query, chatId);
        inlineQidRef.current = query_id;
        setInline((prev) => (prev && prev.bot === p.bot ? { ...prev, queryId: query_id } : prev));
        if (inlineWait.current) clearTimeout(inlineWait.current);
        inlineWait.current = setTimeout(() => {
          setInline((prev) => (prev && prev.queryId === query_id && prev.results === null ? { ...prev, error: tr("@{bot} не отвечает", { bot: p.bot }) } : prev));
        }, 12000);
      } catch (e: any) {
        setInline((prev) => (prev && prev.bot === p.bot ? { ...prev, error: e?.message || tr("Бот не найден") } : prev));
      }
    }, 450);
  };
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (!d || d.query_id !== inlineQidRef.current) return;
      setInline((prev) => (prev ? { ...prev, results: d.results || [], error: undefined } : prev));
    };
    window.addEventListener("hyax:inline", on);
    return () => window.removeEventListener("hyax:inline", on);
  }, []);
  useEffect(() => { setInline(null); inlineQidRef.current = null; }, [chatId]);

  // Упоминания: «@ни» перед курсором в группе → участники, чей ник так
  // начинается (потом — содержит). Только участники этого чата. Выбор
  // подставляет «@ник » целиком: ник бывает с пробелами, руками его не добить.
  const [mentionHints, setMentionHints] = useState<Profile[]>([]);
  const [mentionIdx, setMentionIdx] = useState(0);
  const mentionAtRef = useRef<{ start: number; end: number } | null>(null);
  const updateMentions = () => {
    const ta = textareaRef.current;
    const people = (group?.participants || []).filter((p) => p.id !== userId && p.username);
    const close = () => { mentionAtRef.current = null; setMentionHints((prev) => (prev.length ? [] : prev)); };
    if (!ta || !isGroup || isSecret || !people.length || ta.selectionStart !== ta.selectionEnd) return close();
    const caret = ta.selectionStart;
    const m = /(^|\s)@([^\s@]{0,32})$/.exec(ta.value.slice(0, caret));
    if (!m) return close();
    const q = m[2].toLowerCase();
    const starts = people.filter((p) => p.username.toLowerCase().startsWith(q));
    const has = q ? people.filter((p) => !p.username.toLowerCase().startsWith(q) && p.username.toLowerCase().includes(q)) : [];
    const found = [...starts, ...has].slice(0, 8);
    if (!found.length) return close();
    mentionAtRef.current = { start: caret - m[2].length - 1, end: caret };
    setMentionIdx(0);
    setMentionHints((prev) => (prev.length === found.length && prev.every((p, i) => p.id === found[i].id) ? prev : found));
  };
  /** Эмодзи из панели — в место курсора; фокус остаётся в поле. Свой эмодзи
   *  (custom) вставляется своим «обычным» эмодзи, а где он стоит — помним
   *  (customRef): при отправке это станет картинкой (entities, custom_emoji). */
  const insertEmoji = (emoji: string, custom?: { id: string; url?: string }, opts?: { focus?: boolean }) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const v = ta.value;
    const s0 = ta.selectionStart ?? v.length;
    const e0 = ta.selectionEnd ?? v.length;
    const delta = emoji.length - (e0 - s0);
    customRef.current = customRef.current
      .filter((r) => r.offset + r.length <= s0 || r.offset >= e0)
      .map((r) => (r.offset >= e0 ? { ...r, offset: r.offset + delta } : r));
    if (custom) customRef.current.push({ offset: s0, length: emoji.length, emoji_id: custom.id, url: custom.url });
    setDraft(v.slice(0, s0) + emoji + v.slice(e0), { keepCustom: true });
    // Из панели на телефоне клавиатуру не зовём: панель остаётся (можно набрать
    // несколько эмодзи подряд), а клавиатура вместе с ней — нагромождение и
    // «прыжок» ленты (баг-репорт 0b0b94d0). Тап по полю закрывает панель и
    // открывает клавиатуру (см. onPointerDown/onFocus у textarea).
    if (opts?.focus === false) return;
    const pos = s0 + emoji.length;
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(pos, pos); });
  };

  /** Свои эмодзи для текста после trim(): сдвиг на обрезанные пробелы в начале. */
  const customForTrimmed = (): CustomEmojiRange[] => {
    const raw = draftRef.current;
    const lead = raw.length - raw.trimStart().length;
    const len = raw.trim().length;
    return customRef.current
      .map((r) => ({ ...r, offset: r.offset - lead }))
      .filter((r) => r.offset >= 0 && r.offset + r.length <= len);
  };

  const chooseMention = (p: Profile) => {
    const at = mentionAtRef.current;
    const ta = textareaRef.current;
    if (!at || !ta) return;
    const v = ta.value;
    const insert = `@${p.username} `;
    setDraft(v.slice(0, at.start) + insert + v.slice(at.end).replace(/^ /, ""));
    const pos = at.start + insert.length;
    mentionAtRef.current = null;
    setMentionHints([]);
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(pos, pos); });
  };
  useEffect(() => { mentionAtRef.current = null; setMentionHints([]); }, [chatId]);
  const chooseInline = async (r: InlineResult) => {
    const qid = inlineQidRef.current;
    if (!qid) return;
    setInline(null);
    inlineQidRef.current = null;
    setDraft("");
    try { await api.inlineChoose(qid, r.id); syncSince(); }
    catch (e: any) { toast.error(e?.message || tr("Не вышло")); }
  };
  // Вложения композера: можно выбрать несколько фото/видео разом (уйдут
  // альбомом), добавить музыку или файл, и убрать лишнее до отправки.
  const [attachments, setAttachments] = useState<Attach[]>([]);
  // Редактор фото открыт для этого вложения; результат подменяет файл и превью.
  const [editFor, setEditFor] = useState<Attach | null>(null);
  // «Музыка из плейлистов»: трек уже в хранилище — сообщение ссылается на него
  // по id, без загрузки. Уходит сразу, с текущим текстом как подписью.
  const [trackPickerOpen, setTrackPickerOpen] = useState(false);
  const sendTrack = async (t: PlaylistTrack) => {
    if (!chatId) return;
    setTrackPickerOpen(false);
    const forChat = chatId;
    const text = draftRef.current.trim();
    const reply = replyTo;
    setDraft(""); setReplyTo(null);
    const ext = (t.file_url.split("?")[0].match(/\.[a-z0-9]{2,5}$/i) || [".mp3"])[0];
    const fileName = `${t.artist ? `${t.artist} — ` : ""}${t.title}${ext}`;
    const meta = nextClientSendMeta();
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: Message = {
      id: tempId, content: text || null, file_url: t.file_url, file_name: fileName,
      sender_id: userId, sender: { id: userId } as Profile,
      created_at: meta.client_sent_at, client_id: meta.client_id, client_sent_at: meta.client_sent_at,
      reply_to: optimisticReply(reply),
      pending: true, _key: tempId,
    };
    setMessages((prev) => [...prev, optimistic]);
    setTimeout(() => scrollToBottom(true), 50);
    void playSfx("/sounds/send.mp3", { volume: 0.3 });
    try {
      await enqueueSend(forChat, async () => {
        const sent = await api.sendMessageWithFile(forChat, { file_url: t.file_url, file_name: fileName, file_size: 0, playlist_track_id: t.id }, text || undefined, undefined, reply?.id, undefined, meta);
        if (sent?.error) throw new Error(tr(String(sent.error)));
        setMessages((prev) => confirmSent(prev, tempId, sent));
      });
    } catch (e: any) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      toast.error(e?.message || tr("Не удалось отправить трек"));
    }
  };
  const applyEdit = async (target: Attach, edited: File) => {
    const url = URL.createObjectURL(edited);
    const dims = await imageDims(url);
    setAttachments((prev) => prev.map((x) => x.id === target.id ? { ...x, file: edited, url, dims } : x));
    URL.revokeObjectURL(target.url);
    setEditFor(null);
  };
  const dropAttachment = (id: string) => setAttachments((prev) => {
    const gone = prev.find((a) => a.id === id);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    return prev.filter((a) => a.id !== id);
  });
  // Десктоп: файл можно перетащить в окно чата или вставить из буфера (⌘V/Ctrl+V).
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes("Files");
  const onDragEnter = (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepthRef.current++; setDragOver(true); };
  const onDragOver = (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; };
  const onDragLeave = (e: React.DragEvent) => { if (!hasFiles(e)) return; dragDepthRef.current = Math.max(0, dragDepthRef.current - 1); if (!dragDepthRef.current) setDragOver(false); };
  const onDrop = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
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
    const el = textareaRef.current;
    if (el) {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const next = el.value.slice(0, start) + rich + el.value.slice(end);
      setDraft(next);
      const caret = start + rich.length;
      requestAnimationFrame(() => {
        try { el.setSelectionRange(caret, caret); } catch { /* ignore */ }
      });
    } else {
      const cur = draftRef.current;
      setDraft(cur ? `${cur}\n${rich}` : rich);
    }
  };
  const [uploading, setUploading] = useState(false);
  const [imageLoadErrors, setImageLoadErrors] = useState<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const composeRef = useRef<HTMLDivElement | null>(null);
  // Сам элемент панели — для наблюдателя её высоты (ниже, «Мята»): панели может
  // не быть при открытии чата (секретный чат без ключа на этом устройстве —
  // вместо неё «открыт на другом устройстве») и появиться позже.
  const [composeEl, setComposeEl] = useState<HTMLDivElement | null>(null);
  const setComposeNode = useCallback((el: HTMLDivElement | null) => { composeRef.current = el; setComposeEl(el); }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const attachWrapRef = useRef<HTMLDivElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  // Прогресс загрузки живёт в самом временном сообщении, а не отдельной
  // полоской над полем ввода: раньше пузырь для видео/файла/голосового
  // вообще не появлялся до ответа сервера, и казалось, что ничего не ушло.
  const setProgressFor = (tempId: string, p: number | null, forChat: string | null = chatId) => {
    // Прогресс пишем и в очередь: экран могли закрыть, а загрузка идёт.
    if (forChat) outbox.patch(forChat, tempId, { _progress: p });
    setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, _progress: p } : m)));
  };
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // Свои картинки показываем из локального файла: сервер их и так получил от
  // нас, скачивать обратно — лишний трафик и «пустой» пузырь на время загрузки.
  // Ключ — file_url, который сервер выдал при аплоаде.
  const localImagesRef = useRef<Map<string, string>>(new Map());
  
  // Рефы для отслеживания состояния
  const previousMessagesRef = useRef<Message[]>([]);
  // Ленивая загрузка: сервер отдаёт хвост ленты страницами (см. syncSince /
  // loadOlder), кэш IndexedDB рисует чат мгновенно. syncedAtRef — серверное
  // время последней синхронизации, следующий запрос since=… приносит только
  // новое/изменённое/удалённое.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const syncedAtRef = useRef<string | null>(null);
  const loadingOlderRef = useRef(false);
  const historyGeneration = useRef(0);
  const olderCooldownRef = useRef(0);
  // Первая синхронизация после открытия чата ещё не прошла: то, что она
  // принесёт, — не «новые входящие», а пропущенное, звучать не должно.
  const primedRef = useRef(false);
  // Сохранение позиции прокрутки при подгрузке старых сообщений сверху.
  const readingAnchor = useRef<ChatScrollAnchor | null>(null);
  const scrollAdjustRef = useRef<{ feed: HTMLElement; height: number; anchor: ChatScrollAnchor | null } | null>(null);
  // Положение ленты. «Прижата к низу» (pinned) — человек смотрит на последние
  // сообщения: новые приходят с доездом вниз, а рост содержимого (догрузилась
  // картинка, развернулась расшифровка) низ не отрывает. Отлистал вверх —
  // ленту не трогаем вообще: новые считаем в newBelow и показываем кнопку.
  const pinnedRef = useRef(true);
  // Палец сейчас на ленте; и «после жеста довести позицию» — если клавиатура
  // сменила состояние посреди касания (см. обработчик hyax:keyboard).
  const feedTouchRef = useRef(false);
  // Прокрутку затеял человек (палец, колесо, клавиши), а не перерисовка.
  // Событие scroll прилетает и когда лента просто выросла — по нему нельзя
  // судить, что человек ушёл от низа.
  const userScrollRef = useRef(0);
  const markUserScroll = () => { userScrollRef.current = Date.now(); };
  /** Телеметрия положения ленты для баг-репорта: где стоим и почему сдвинулись. */
  const logFeed = (why: string) => {
    const el = scrollRef.current;
    if (!el) return;
    applog.info(`feed ${why} top=${Math.round(el.scrollTop)} dist=${Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)} sh=${el.scrollHeight} ch=${el.clientHeight} pinned=${pinnedRef.current ? 1 : 0} msgs=${messagesRef.current}`);
  };
  const messagesRef = useRef(0);
  // Актуальный список для функций, живущих дольше одного рендера (подгрузка
  // страниц в цикле): в замыкании messages остаётся тем, каким был при
  // создании функции.
  const messagesListRef = useRef<Message[]>([]);
  const pendingKbFixRef = useRef(false);
  const settleAfterTouch = () => {
    feedTouchRef.current = false;
    if (!pendingKbFixRef.current) return;
    pendingKbFixRef.current = false;
    // Жест закончился — если лента была прижата к низу, возвращаем её к низу:
    // во время касания система могла не принять нашу позицию.
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
    });
  };
  const jumpingRef = useRef(0); // до какого момента идёт наш собственный доезд вниз
  const feedRef = useRef<HTMLDivElement>(null);
  const [newBelow, setNewBelow] = useState(0);
  // Лента показывает окно вокруг старого сообщения, а не хвост переписки:
  // кнопка «вниз» должна не прокручивать, а перезагрузить последние сообщения.
  const windowedRef = useRef(false);
  // То же для разметки: пока показано окно вокруг найденного (не хвост ленты),
  // кнопка «вниз» видна всегда — иначе, дочитав окно до низа, вернуться к
  // последним сообщениям было нечем (баг-репорт 7ebfd696).
  const [windowed, setWindowed] = useState(false);
  // Найденное (закреп, поиск): подсветка — состоянием, а не классом на DOM:
  // React при перерисовке строки (пришло новое, реакция) переписывал className
  // и класс пропадал.
  const [foundId, setFoundId] = useState<string | null>(null);
  // Окно отрисовки: из кэша приходит до 600 сообщений, и рисовать их все при
  // входе — это полсекунды на десктопе в большой группе (баг-репорт: 369
  // пузырей при каждом открытии). Рисуем хвост, остальное — порциями при
  // прокрутке вверх, с удержанием позиции (как подгрузка старых с сервера).
  const RENDER_STEP = 60;
  // Первый кадр — из минимума строк: монтирование переписки на телефоне шло
  // одной задачей 250–420 мс (PERF_PLAN.md, точка отсчёта), и половина её —
  // разметка 60 сообщений с медиа. Рисуем последние FIRST_ROWS, остальные
  // загруженные добавляем следующим кадром, когда экран уже виден. Пути с
  // запомненным местом и непрочитанными поднимают предел сами (restoreChatPos,
  // anchorUnread), прижатый низ при добавлении строк сверху держит ResizeObserver.
  const FIRST_ROWS = 24;
  const [renderLimit, setRenderLimit] = useState(FIRST_ROWS);
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setRenderLimit((l) => Math.max(l, RENDER_STEP))); });
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
  }, [chatId]);
  const hiddenRowsRef = useRef(0);
  const expandingRef = useRef(false);
  const [jumping, setJumping] = useState(false);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  // Входящие, пришедшие при открытом чате, — им анимация появления (msg-in).
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set());
  // Самое свежее сообщение на прошлом рендере — по нему ищем новые входящие
  // (длина списка больше не годится: страницы добавляются и сверху).
  const newestRef = useRef<number>(0);
  // Чат, для которого previousMessagesRef уже наполнен: нужен, чтобы отличить
  // смену чата от прихода новых сообщений.
  const soundChatRef = useRef<string | null>(null);
  const lastSendTimeRef = useRef<number>(0);
  // Момент отправки касанием — чтобы возможный click вслед за touchend не отправил второй раз.
  const touchSentRef = useRef<number>(0);
  /** Касание кнопки «Отправить»: когда началось, откуда, насколько ушёл палец;
   *  watchdog — «касание без конца» в журнал (баг-репорт e6ef3d0b: «кнопка
   *  отправить не срабатывала, пока я не переставил курсор»). */
  const sendTouchRef = useRef<{ t: number; x: number; y: number; moved: number; watchdog: ReturnType<typeof setTimeout> | null }>({ t: 0, x: 0, y: 0, moved: 0, watchdog: null });
  const sendTouchState = () => {
    const ta = textareaRef.current;
    return `focus=${document.activeElement === ta ? 1 : 0} sel=${ta ? ta.selectionEnd - ta.selectionStart : -1} len=${draftRef.current.length}`;
  };
  const sendTouchStart = (e: React.TouchEvent) => {
    const st = sendTouchRef.current, p = e.touches[0];
    st.t = Date.now(); st.x = p?.clientX ?? 0; st.y = p?.clientY ?? 0; st.moved = 0;
    if (st.watchdog) clearTimeout(st.watchdog);
    st.watchdog = setTimeout(() => { st.watchdog = null; applog.warn(`send: касание без конца (нет touchend/touchcancel) ${sendTouchState()}`); }, 2000);
  };
  const sendTouchMove = (e: React.TouchEvent) => {
    const st = sendTouchRef.current, p = e.touches[0];
    if (p) st.moved = Math.max(st.moved, Math.hypot(p.clientX - st.x, p.clientY - st.y));
  };
  const sendTouchDone = () => {
    const st = sendTouchRef.current;
    if (st.watchdog) { clearTimeout(st.watchdog); st.watchdog = null; }
    return { ms: Date.now() - st.t, moved: Math.round(st.moved) };
  };

  const shouldScrollRef = useRef<boolean>(true); // По умолчанию true для первоначальной прокрутки

  // Каталог аудио-стикеров: один запрос на окно чата, и не в залпе открытия —
  // он нужен только панели стикеров, пусть подождёт простоя.
  useEffect(() => {
    let cancelled = false;
    const load = () => { if (!cancelled) api.getNotificationSounds().then((l) => { if (!cancelled) setSounds(l); }).catch(() => {}); };
    const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(load, { timeout: 8000 }); else window.setTimeout(load, 3000);
    return () => { cancelled = true; };
  }, []);

  // Меню прикрепления закрывается тапом вне области ввода.
  useEffect(() => {
    if (!attachMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (attachMenuRef.current && attachMenuRef.current.contains(target)) return;
      if (composeRef.current && !composeRef.current.contains(target)) {
        setAttachMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [attachMenuOpen]);

  // Панель выбора ↔ клавиатура (телефон): панель сворачивается и разворачивается
  // тем же темпом и кривой, что и клавиатура (событие hyax:keyboard из main.tsx),
  // а не исчезает и появляется рывком. Иначе поле ввода падало на высоту панели,
  // пока клавиатуры ещё нет, и она толкала его обратно наверх (баг-репорт 2154d82b);
  // так сумма «панель + подъём за клавиатурой» почти не меняется.
  const panelRef = useRef<HTMLDivElement>(null);
  // «Мята» на телефоне: шторка стикеров той же высоты, что клавиатура, — поле ввода
  // при смене «клавиатура ↔ шторка» остаётся на месте (баг-репорт e4185fa8: панель
  // была на ~40 px выше клавиатуры и подпрыгивала вместе с полем).
  const [sheetKb, setSheetKb] = useState(lastKbHeight);
  const rememberKbHeight = (h: number) => {
    const v = Math.round(h);
    if (v === lastKbHeight) return;
    lastKbHeight = v;
    try { localStorage.setItem(KB_HEIGHT_KEY, String(v)); } catch { /* приватный режим */ }
    setSheetKb(v);
  };
  // iPhone + «Мята»: шторка лежит на месте клавиатуры вне раскладки, а поле и
  // ленту держит поднятыми main.tsx (событие hyax:sheet) — при смене
  // «клавиатура ↔ шторка» не двигается ничего (баг-репорт 6d87401b).
  const sheetDock = IOS_NATIVE && mintTheme && isMobile === true && document.documentElement.dataset.kbSheet === "1";
  const [dockShown, setDockShown] = useState(false);
  const dockHeldRef = useRef(false);
  const holdDock = (h: number) => {
    if (!h && !dockHeldRef.current) return;
    dockHeldRef.current = h > 0;
    window.dispatchEvent(new CustomEvent("hyax:sheet", { detail: { height: h } }));
  };
  const dockOpen = sheetDock && stickersOpen && active;
  useLayoutEffect(() => {
    holdDock(dockOpen ? sheetKb : 0);
    if (dockOpen) { setDockShown(true); return; }
    // Закрывается — уезжает вниз вместе с полем, убираем после переезда.
    const t = window.setTimeout(() => setDockShown(false), 460);
    return () => window.clearTimeout(t);
  }, [dockOpen, sheetKb]);
  useEffect(() => () => holdDock(0), []);
  const panelSwapRef = useRef<"toKeyboard" | "toPanel" | "dock" | null>(null);
  const panelSwapTimer = useRef(0);
  const kbHeightRef = useRef(0);
  const resetPanelStyle = (el: HTMLElement | null) => {
    if (!el) return;
    el.style.transition = ""; el.style.height = ""; el.style.overflow = "";
  };
  const animatePanel = (from: number, to: number, ms: number, ease: string, delay: number, done?: () => void) => {
    const el = panelRef.current;
    window.clearTimeout(panelSwapTimer.current);
    if (!el) { done?.(); return; }
    el.style.overflow = "hidden";
    el.style.transition = "none";
    el.style.height = `${from}px`;
    void el.offsetHeight; // зафиксировать начальную высоту до перехода
    el.style.transition = `height ${ms}ms ${ease} ${delay}ms`;
    el.style.height = `${to}px`;
    panelSwapTimer.current = window.setTimeout(() => {
      if (panelRef.current === el) resetPanelStyle(el);
      done?.();
    }, ms + Math.max(0, delay) + 30);
  };
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ height: number; kb?: number; duration?: number; ease?: string; ts?: number }>).detail || { height: 0 };
      const kb = Math.max(0, d.kb ?? d.height ?? 0);
      kbHeightRef.current = kb;
      if (kb > 120) rememberKbHeight(kb);
      const swap = panelSwapRef.current;
      if (!swap) return;
      if (swap === "dock") {
        // Клавиатура накрыла шторку — убираем её, когда уже не видно.
        if (kb > 0) {
          window.clearTimeout(panelSwapTimer.current);
          panelSwapTimer.current = window.setTimeout(() => { panelSwapRef.current = null; setStickersOpen(false); }, 420);
        }
        return;
      }
      const ms = d.duration || 250, ease = d.ease || "ease-out";
      // Событие доходит с опозданием на пару кадров — догоняем, как и подъём в main.tsx.
      const late = d.ts ? Math.min(Math.max(0, Date.now() - d.ts), ms - 16) : 0;
      if (swap === "toKeyboard" && d.height > 0) {
        panelSwapRef.current = null;
        animatePanel(panelRef.current?.offsetHeight || 0, 0, ms, ease, -late, () => setStickersOpen(false));
      } else if (swap === "toPanel" && !d.height) {
        panelSwapRef.current = null;
        const el = panelRef.current;
        const full = el ? el.scrollHeight : 0;
        animatePanel(0, full, ms, ease, -late);
      }
    };
    window.addEventListener("hyax:keyboard", on);
    return () => window.removeEventListener("hyax:keyboard", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Тап по полю при открытой панели: панель уходит вместе с выездом клавиатуры. */
  const panelToKeyboard = () => {
    if (!stickersOpen || !isTouchDevice() || panelSwapRef.current === "toKeyboard" || panelSwapRef.current === "dock") return;
    if (sheetDock) {
      // Клавиатура уже открыта (поиск в шторке) — шторка просто уходит под неё.
      if (kbHeightRef.current > 0) { setStickersOpen(false); return; }
      panelSwapRef.current = "dock";
      window.clearTimeout(panelSwapTimer.current);
      // Клавиатура не выехала (внешняя) — закрываем сами.
      panelSwapTimer.current = window.setTimeout(() => { panelSwapRef.current = null; setStickersOpen(false); }, 900);
      return;
    }
    // iPhone: клавиатура трогается сразу по фокусу, а событие моста опаздывало или не
    // приходило вовсе — панель висела над выехавшей клавиатурой, и поле подскакивало
    // (баг-репорт 6d87401b). Сворачиваем сразу кривой клавиатуры iOS.
    if (IOS_NATIVE) {
      panelSwapRef.current = null;
      animatePanel(panelRef.current?.offsetHeight || 0, 0, 375, IOS_KB_OPEN, 0, () => setStickersOpen(false));
      return;
    }
    panelSwapRef.current = "toKeyboard";
    window.clearTimeout(panelSwapTimer.current);
    // Клавиатура так и не выехала (внешняя, событие не пришло) — закрываем как раньше.
    panelSwapTimer.current = window.setTimeout(() => {
      if (panelSwapRef.current !== "toKeyboard") return;
      panelSwapRef.current = null;
      setStickersOpen(false);
    }, 900);
  };
  /** Кнопка панели при открытой клавиатуре: панель выезжает, пока клавиатура уезжает. */
  const keyboardToPanel = () => {
    const kbOpen = kbHeightRef.current > 0;
    hideKeyboard();
    if (!kbOpen || sheetDock) return;
    panelSwapRef.current = "toPanel";
    window.clearTimeout(panelSwapTimer.current);
    panelSwapTimer.current = window.setTimeout(() => {
      if (panelSwapRef.current !== "toPanel") return;
      panelSwapRef.current = null;
      resetPanelStyle(panelRef.current);
    }, 900);
  };
  // Панель появилась ради смены с клавиатурой — до первой отрисовки она нулевой
  // высоты, разворачивается по событию клавиатуры. Закрыли — сбрасываем всё.
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (stickersOpen && el && panelSwapRef.current === "toPanel") {
      el.style.overflow = "hidden"; el.style.height = "0px";
      if (IOS_NATIVE) {
        // iPhone: клавиатура уже уезжает — разворачиваем сразу её же кривой закрытия.
        panelSwapRef.current = null;
        animatePanel(0, el.scrollHeight, 425, IOS_KB_CLOSE, 0);
      }
    }
    if (!stickersOpen) { panelSwapRef.current = null; window.clearTimeout(panelSwapTimer.current); }
  }, [stickersOpen]);

  // Панель стикеров/аудиостикеров закрывается тапом вне области ввода — не
  // нужно отдельно жать кнопку. Кнопка-переключатель внутри composeRef, так
  // что её тап панель не закроет (сработает её собственный onClick).
  useEffect(() => {
    if (!stickersOpen) return;
    const onDown = (e: PointerEvent) => {
      // Окна панели (меню набора, макрос нового стикера, правка) и общие окна
      // поверх экрана (кадрирование, подтверждение) рисуются вне строки
      // ввода — тап по ним панель не закрывает, иначе они пропадали вместе с ней.
      if ((e.target as Element | null)?.closest?.("[data-sticker-portal], [data-keep-panel]")) return;
      if (composeRef.current && !composeRef.current.contains(e.target as Node)) {
        setStickersOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [stickersOpen]);

  // Высоту пересчитываем на каждое изменение текста: сначала сбрасываем,
  // иначе поле умеет только расти и не сжимается после отправки.
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Свои эмодзи в поле ввода: где стоят (в тексте поля). Правка текста сдвигает
  // их (trackCustomEdit), задетые правкой — забываются, остаётся обычный эмодзи.
  const customRef = useRef<CustomEmojiRange[]>([]);
  // Копия поля со своими эмодзи-картинками (ComposeMirror) — только пока они в поле есть.
  const [mirror, setMirror] = useState<{ text: string; ranges: CustomEmojiRange[] } | null>(null);
  const syncMirror = () => {
    const ranges = customRef.current;
    setMirror((prev) => (ranges.length ? { text: draftRef.current, ranges: ranges.map((r) => ({ ...r })) } : prev && null));
  };
  const trackCustomEdit = (prev: string, next: string, caret?: number | null) => {
    const list = customRef.current;
    if (!list.length || prev === next) return;
    const max = Math.min(prev.length, next.length);
    let pre = 0;
    while (pre < max && prev.charCodeAt(pre) === next.charCodeAt(pre)) pre++;
    let suf = 0;
    while (suf < max - pre && prev.charCodeAt(prev.length - 1 - suf) === next.charCodeAt(next.length - 1 - suf)) suf++;
    // Изменённый кусок кончается у курсора: так вставка того же эмодзи рядом
    // не путает, какой из одинаковых символов новый.
    if (caret != null) {
      suf = Math.min(suf, Math.max(0, next.length - caret));
      pre = Math.min(pre, prev.length - suf, next.length - suf);
    }
    const oldEnd = prev.length - suf;
    const delta = next.length - prev.length;
    customRef.current = list
      .filter((r) => r.offset + r.length <= pre || r.offset >= oldEnd)
      .map((r) => (r.offset >= oldEnd ? { ...r, offset: r.offset + delta } : r));
  };
  /** Высота панели ввода с однострочным полем — от неё считаем «лишнее». */
  const composeBaseRef = useRef(0);
  /** force — пересчитать отступы, даже если высота поля не менялась (панель
   *  выросла или ужалась сама: ответ, стикеры; окно вернулось из пула). */
  const fitTextarea = (force = false) => {
    const el = textareaRef.current;
    if (!el || !activeRef.current) return;
    if (mintDesktop && !el.value && !replyToRef.current && composeBaseRef.current > 0 && el.offsetHeight <= 44) return;
    const before = force ? -1 : el.offsetHeight;
    // Измерение через height:auto — это промежуточный лейаут, в котором
    // панель на миг ниже, а соседняя лента выше: Chrome на Android в этот
    // момент подрезал scrollTop ленты, после возврата высоты она оказывалась
    // на несколько px выше низа, и прижим возвращал её назад — на каждом
    // нажатии, кадр туда-сюда («трясётся чат», баг-репорт c6faf176).
    // Поэтому на время измерения фиксируем высоту панели: лента не меняется.
    const panel = composeRef.current;
    if (panel) panel.style.height = `${panel.offsetHeight}px`;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 104)}px`;
    if (panel) panel.style.height = "";
    if (el.offsetHeight === before) return;
    // Подросшая панель не ужимает ленту, а наезжает на неё сверху
    // (отрицательный margin), лента же отводит под неё место отступом снизу.
    // Высота прокручиваемого контейнера при этом не меняется: WebKit на iOS
    // при смене высоты overflow-контейнера откатывал scrollTop к значению на
    // момент открытия клавиатуры — без всякого нашего кода — и последнее
    // сообщение уезжало под панель при наборе длинного текста.
    const cs = composeRef.current;
    if (cs) {
      if (composeBaseRef.current === 0 || el.offsetHeight <= 44) composeBaseRef.current = cs.offsetHeight - (el.offsetHeight - Math.min(el.offsetHeight, 44));
      const extra = Math.max(0, cs.offsetHeight - composeBaseRef.current);
      cs.style.marginTop = extra ? `-${extra}px` : "";
      scrollRef.current?.style.setProperty("--compose-extra", `${extra}px`);
    }
    const sc = scrollRef.current;
    if (sc && pinnedRef.current) {
      sc.scrollTop = sc.scrollHeight;
      logFeed(`compose ${before}→${el.offsetHeight}`);
      // WebKit на iOS прокручивает overflow-контейнеры асинхронно и при
      // коммите слоёв с новой высотой возвращал своё прежнее значение —
      // лента откатывалась к позиции на момент открытия клавиатуры, и
      // последнее сообщение уезжало под панель. Повторяем прижим после
      // коммита: кадр спустя и ещё один для надёжности.
      const repin = () => { const n = scrollRef.current; if (n && pinnedRef.current) n.scrollTop = n.scrollHeight; };
      requestAnimationFrame(() => { repin(); requestAnimationFrame(repin); });
      setTimeout(repin, 120);
    }
    // В лог баг-репорта — где лента и панель после роста поля: на телефоне
    // история при наборе уезжала под панель, а в симуляторе — нет.
    if (sc) {
      const last = feedRef.current?.lastElementChild as HTMLElement | null;
      const cs = composeRef.current;
      const line = `compose ta=${before}→${el.offsetHeight} pinned=${pinnedRef.current ? 1 : 0} top=${Math.round(sc.scrollTop)} max=${Math.round(sc.scrollHeight - sc.clientHeight)} last=${last ? Math.round(last.getBoundingClientRect().bottom) : -1} panel=${cs ? Math.round(cs.getBoundingClientRect().top) : -1} vvTop=${Math.round(window.visualViewport?.offsetTop ?? 0)} vvH=${Math.round(window.visualViewport?.height ?? 0)} winY=${Math.round(window.scrollY)}`;
      applog.info(line);
    }
  };
  /** Поставить текст в поле программно: редактирование, отмена, возврат после ошибки. */
  // Панель ответа открылась или закрылась, окно вернулось из пула — отступы
  // ленты пересчитываем от панели как она есть, не дожидаясь, пока поменяется
  // высота поля: прежние значения могли остаться от другого состояния панели.
  useEffect(() => {
    const raf = requestAnimationFrame(() => fitTextarea(true));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replyTo, active]);
  // «Поделиться → WYX» в уже открытый чат: эффект открытия не повторится —
  // забираем присланное по событию (lib/shareInbox). Через ref — свежие
  // acceptFiles и setDraft, а не те, что были при подписке.
  const applySharedRef = useRef<(s: SharedPayload) => void>(() => {});
  applySharedRef.current = (s) => {
    if (s.files.length) void acceptFiles(s.files);
    if (s.text) setDraft(s.text);
  };
  useEffect(() => {
    if (!chatId) return;
    const on = () => { const s = takePendingShare(chatId); if (s) applySharedRef.current(s); };
    window.addEventListener(SHARE_PENDING_EVENT, on);
    return () => window.removeEventListener(SHARE_PENDING_EVENT, on);
  }, [chatId]);
  const setDraft = (text: string, opts?: { keepCustom?: boolean }) => {
    if (!opts?.keepCustom) trackCustomEdit(draftRef.current, text);
    draftRef.current = text;
    const el = textareaRef.current;
    if (el && el.value !== text) el.value = text;
    setHasDraft(!!text.trim());
    fitTextarea();
    updateStickerHints(text);
    updateEmojiHints(text);
    updateInline(text);
    scheduleDraftSave();
    syncMirror();
  };

  // ---- Черновики (lib/drafts) ----
  // Ушли в другой чат — текст поля сохраняется черновиком этого чата, поле
  // очищается; вернулись — черновик снова в поле. Пишем и по ходу набора,
  // чтобы черновик пережил закрытие приложения. Текст правки сообщения —
  // не черновик; в секретных чатах черновиков нет вовсе.
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const draftChatRef = useRef<string | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const noDrafts = (id: string) =>
    chatInfoCache.get(id)?.kind === "secret" || chats?.find((c) => c.id === id)?.kind === "secret";
  const savedDraft = (id: string | null | undefined) => (id && !noDrafts(id) ? getDraftText(id) : "");
  const flushDraft = () => {
    if (draftTimerRef.current) { clearTimeout(draftTimerRef.current); draftTimerRef.current = null; }
    const id = draftChatRef.current;
    if (!id || editingRef.current || noDrafts(id)) return;
    saveDraftText(id, draftRef.current);
  };
  function scheduleDraftSave() {
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(flushDraft, 400);
  }
  useLayoutEffect(() => {
    const prev = draftChatRef.current;
    if (prev === chatId) return;
    flushDraft();
    draftChatRef.current = chatId;
    // Ответ и правка относятся к сообщениям прежнего чата.
    if (editingRef.current) { editingRef.current = null; setEditing(null); }
    setReplyTo(null);
    customRef.current = [];
    setDraft(savedDraft(chatId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);
  // Окно закрыли (назад к списку) — дописанное сохраняем сразу.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => () => flushDraft(), []);
  // Поле могло появиться позже текста (загрузка, плашка секретного чата) —
  // подставляем в него текущий черновик.
  // Только в поле не в фокусе: в нём человек печатает, и запись value посреди
  // набора слога (корейский, японский, китайский — IME) рвёт композицию —
  // курсор уезжал в конец, буквы дублировались и вставлялись пробелы
  // (баг-репорт 7e8f7cb6, iPad с клавиатурой). Черновик, сменённый кодом,
  // в поле и так кладёт setDraft.
  useEffect(() => {
    const el = textareaRef.current;
    if (el && document.activeElement !== el && el.value !== draftRef.current) { el.value = draftRef.current; fitTextarea(); }
  });
  // Журнал баг-репорта: как набирался текст (без самого текста) — типы ввода
  // по счёту и были ли композиции IME; сводка — когда поле теряет фокус.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const kinds = new Map<string, number>();
    let comps = 0;
    const onInput = (e: Event) => { const k = (e as InputEvent).inputType || "?"; kinds.set(k, (kinds.get(k) || 0) + 1); };
    const onComp = () => { comps++; };
    const onBlur = () => {
      if (!kinds.size) return;
      applog.info(`compose input ${[...kinds].map(([k, n]) => `${k}×${n}`).join(" ")}${comps ? ` ime×${comps}` : ""}`);
      kinds.clear(); comps = 0;
    };
    el.addEventListener("input", onInput);
    el.addEventListener("compositionstart", onComp);
    el.addEventListener("blur", onBlur);
    return () => { onBlur(); el.removeEventListener("input", onInput); el.removeEventListener("compositionstart", onComp); el.removeEventListener("blur", onBlur); };
  }, [chatId]);

  // Панель форматирования: видна, пока в поле выделен текст. Кнопки
  // оборачивают выделение разметкой (или снимают её), выделение остаётся на
  // том же тексте — можно нажать «жирный» и «курсив» подряд.
  const [fmtOpen, setFmtOpen] = useState(false);
  // iOS-приложение показывает форматирование в системном меню выделения
  // (CallViewController.buildMenu) — веб-панель там лежала бы под этим меню.
  // Нативу сообщаем, есть ли выделение в поле, а он вызывает __hyaxFormat.
  const applyFormat = (type: EntityType) => {
    const ta = textareaRef.current;
    if (!ta || !activeRef.current) return;
    const selected = ta.selectionEnd - ta.selectionStart;
    const r = toggleMarker(ta.value, ta.selectionStart, ta.selectionEnd, type);
    applog.info(`compose format ${type} selection=${selected} changed=${r.value !== ta.value ? 1 : 0}`);
    setDraft(r.value);
    ta.focus();
    ta.setSelectionRange(r.start, r.end);
  };
  const applyFormatRef = useRef(applyFormat);
  applyFormatRef.current = applyFormat;
  useEffect(() => registerComposeFormatBridge({
    field: () => textareaRef.current,
    enabled: () => activeRef.current,
    apply: (type) => applyFormatRef.current(type),
    selection: (selected, native) => setFmtOpen(selected && !native),
  }), [chatId, active]);
  const fmtTouchRef = useRef(0);

  // Открытие чата: сначала кэш (мгновенно), потом синхронизация с сервера —
  // только то, что изменилось после последней синхронизации. Без кэша —
  // последние 50 сообщений; старое подгружается при прокрутке вверх.
  useEffect(() => {
    if (!chatId) {
      setMessages([]);
      return;
    }
    let alive = true;
    syncedAtRef.current = null;
    primedRef.current = false;
    pinnedRef.current = true;
    historyGeneration.current++;
    verifiedTopRef.current = null;
    readingAnchor.current = null;
    scrollAdjustRef.current = null;
    expandingRef.current = false;
    loadingOlderRef.current = false;
    olderCooldownRef.current = 0;
    setLoadingOlder(false);
    windowedRef.current = false;
    setWindowed(false);
    jumpAnchorRef.current = null;
    setRenderLimit(FIRST_ROWS);
    unreadOpenRef.current = unreadAtOpen || 0;
    setUnreadMarkId(null);
    setPositionedId(null);
    setLoadError(false);
    setAnchoring(unreadOpenRef.current > 0 || hasSavedPos(chatId));
    blankLoggedRef.current = null;
    setNewBelow(0);
    setAwayFromBottom(false);
    setFreshIds(new Set());
    // Лента из памяти — сразу, без пустого кадра; дальше только досинхронизация.
    // Берём только то, что точно из этого чата.
    const memoRaw = secretSession.has(chatId) ? undefined : chatMemo.get(chatId);
    const memo = memoRaw ? { ...memoRaw, messages: memoRaw.messages.filter((m) => belongsTo(m, chatId)) } : undefined;
    messagesForRef.current = chatId;
    const initHasMore = memo?.hasMore ?? false;
    setHasMore(initHasMore);
    hasMoreRef.current = initHasMore;
    setMessages(memo?.messages ?? []);
    setSelected(null);
    // «Поделиться → WYX» из другого приложения: выбранный чат открыт —
    // подставляем присланные файлы и текст в поле ввода, отправка за человеком.
    const shared = takePendingShare(chatId);
    if (shared) setTimeout(() => applySharedRef.current(shared), 0);
    let stopHist: () => void = () => {};

    // При возврате к сохранённому месту не держим готовую ленту прозрачной
    // до ответа sync. Дождёмся React commit и восстановим позицию из кэша.
    // Если нужной строки ещё нет, повторим попытку после ответа сервера.
    const syncCached = async () => {
      scrollToBottomOnOpen(true);
      const sync = syncSince(chatId);
      let restored = false;
      if (hasSavedPos(chatId)) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        if (!alive) return;
        restored = await restoreChatPos(chatId) === true;
        if (!alive) return;
        if (restored) {
          unreadOpenRef.current = 0;
          setAnchoring(false);
          feedReady(chatId);
        }
      }
      await sync;
      if (!alive) return;
      primedRef.current = true;
      if (!restored) void openPosition(chatId);
    };

    (async () => {
      if (memo && memo.messages.length) {
        syncedAtRef.current = memo.syncedAt;
        hasMoreRef.current = memo.hasMore;
        await syncCached();
        primedRef.current = true;
        if (alive) {
          if (!isSecret && !memo.messages.some((m) => m.cipher)) {
            stopHist = startHistorySync(chatId, {
              initialMessages: memo.messages,
              syncedAt: syncedAtRef.current || memo.syncedAt,
              hasMore: hasMoreRef.current,
            });
          }
        }
        return;
      }
      const sess = secretSession.get(chatId);
      const sessMsgs = sess ? sess.messages.filter((m) => belongsTo(m, chatId)) : [];
      if (sess && sessMsgs.length) {
        syncedAtRef.current = sess.syncedAt;
        setHasMore(sess.hasMore);
        hasMoreRef.current = sess.hasMore;
        setMessages(sessMsgs);
        return syncCached();
      }
      const cachedRaw = await readMessages(chatId);
      if (!alive) return;
      // Чужие сообщения в кэше чата (остатки прежних сбоев) — выбрасываем.
      const cached = cachedRaw ? { ...cachedRaw, messages: cachedRaw.messages.filter((m: Message) => belongsTo(m, chatId)) } : null;
      let histInitial: Message[] = [];
      let histHasMore = false;
      if (cached && cached.messages.length) {
        syncedAtRef.current = cached.syncedAt;
        setHasMore(cached.hasMore);
        hasMoreRef.current = cached.hasMore;
        setMessages(cached.messages);
        histInitial = cached.messages;
        histHasMore = cached.hasMore;
        await syncCached();
      } else {
        try {
          const r = await api.syncMessages(chatId, { limit: 50 });
          if (!alive) return;
          syncedAtRef.current = r.now;
          setHasMore(r.has_more);
          hasMoreRef.current = r.has_more;
          if (!r.has_more) verifiedTopRef.current = chatId;
          const pre = r.messages.map(prefillSecret);
          setMessages(pre);
          histInitial = pre;
          histHasMore = r.has_more;
          void writeMessages(chatId, r.messages, r.now, r.has_more);
          scrollToBottomOnOpen(true);
        } catch {
          if (alive) setLoadError(true);
          console.log("Не удалось загрузить сообщения");
        }
      }
      primedRef.current = true;
      if (alive) {
        if (!cached?.messages.length) void openPosition(chatId);
        if (!isSecret && histInitial.length && !histInitial.some((m) => m.cipher)) {
          stopHist = startHistorySync(chatId, {
            initialMessages: histInitial,
            syncedAt: syncedAtRef.current || undefined,
            hasMore: histHasMore,
          });
        }
      }
    })();

    // Скрытый чат получает события сокета и догоняет ленту при возврате.
    // Периодический запрос нужен только активному окну.
    // Опрос — страховка: раз в 30 с при живом сокете, раз в 3 с без него;
    // с since=… он почти ничего не стоит, но 3 с с каждого устройства — это
    // лишняя нагрузка на сервер. Сокет переподключился — догоняем сразу.
    let pollTimer = 0;
    const schedule = () => {
      window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(() => {
        if (activeRef.current) void syncSince(chatId);
        schedule();
      }, userSocket()?.isConnected() ? 30000 : 3000);
    };
    schedule();
    const openedAt = Date.now();
    const onSocketOpen = () => { if (activeRef.current && Date.now() - openedAt > 5000) syncSince(chatId); schedule(); };
    window.addEventListener("hyax:socket-open", onSocketOpen);
    return () => { alive = false; stopHist(); window.clearTimeout(pollTimer); window.removeEventListener("hyax:socket-open", onSocketOpen); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  // Пришло сообщение по сокету — забираем ленту немедленно. Опрос раз в три
  // секунды остаётся страховкой на случай оборванного сокета, но ждать его
  // не нужно: именно из-за него сообщение собеседника появлялось в открытой
  // переписке через пару секунд после отправки.
  useEffect(() => {
    if (!messagePing || (pingChatId && chatId && pingChatId !== chatId)) return;
    syncSince(chatId);
    if (activeRef.current) loadPinned();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messagePing]);
  // То же событием (pages/Chat.tsx шлёт hyax:ping с chat_id): реагирует только
  // окно этого чата, остальные смонтированные (пул, Избранное) не перерисовываются.
  useEffect(() => {
    if (!chatId) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ chat_id?: string }>).detail;
      if (d?.chat_id && d.chat_id !== chatId) return;
      syncSince(chatId);
      if (activeRef.current) loadPinned();
    };
    window.addEventListener("hyax:ping", on);
    return () => window.removeEventListener("hyax:ping", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  // Новые входящие: звук и прокрутка вниз. Сравниваем по времени самого
  // свежего сообщения на прошлом рендере, а не по длине списка — страницы
  // теперь добавляются и сверху (loadOlder), и это не «новые».
  // Layout-эффект, а не обычный: класс анимации должен встать до первой
  // отрисовки нового пузыря, иначе он на кадр мелькает уже проявленным.
  useLayoutEffect(() => {
    messagesRef.current = messages.length;
    messagesListRef.current = messages;
    const ts = (m: Message) => Date.parse(m.created_at) || 0;
    const newest = messages.length ? ts(messages[messages.length - 1]) : 0;
    if (soundChatRef.current !== chatId) {
      soundChatRef.current = chatId ?? null;
      newestRef.current = newest;
      // Первый рендер ленты нового чата — въезд уже запланирован в эффекте
      // открытия; тут только фиксируем «самое новое».
      return;
    }
    const prevNewest = newestRef.current;
    const newMessages = messages.filter(m => ts(m) > prevNewest);
    newestRef.current = Math.max(newest, prevNewest);
    if (newMessages.length === 0) return;

    // Обычное входящее в открытом чате не озвучиваем: человек и так смотрит
    // на переписку, а пуш по этому чату сервер не шлёт (см. presence.py).
    // Аудио-стикер — другое дело: он и есть сообщение, поэтому играет сам.
    // До первой синхронизации молчим: то, что пришло, пока чат был закрыт, —
    // не «прямо сейчас».
    const withSound = primedRef.current
      ? newMessages.find(
          (m) =>
            m.sender?.id !== userId &&
            m.sound?.url &&
            !m.silent &&
            !playedSoundMsgIds.has(m.id) &&
            Date.now() - ts(m) < 30_000,
        )
      : null;
    // Окно не в фокусе — звук сыграет уведомление (Chat.tsx), второй не нужен.
    if (withSound?.sound?.url && activeRef.current && appOnScreen()) {
      playedSoundMsgIds.add(withSound.id);
      void playSfx(mediaUrl(withSound.sound.url), { volume: 0.6 });
    }

    const incoming = newMessages.filter(m => m.sender?.id !== userId);
    if (primedRef.current && incoming.length) setFreshIds(new Set(incoming.map(m => m.id)));
    // Своё сообщение всегда ведёт вниз. Чужое — только если лента и так у низа;
    // отлистал вверх — остаёмся на месте и считаем пришедшее.
    if (incoming.length < newMessages.length || pinnedRef.current) goBottom(primedRef.current);
    else setNewBelow(n => n + incoming.length);
  }, [messages, userId]);

  // Пока лента прижата к низу, рост содержимого его не отрывает: картинка
  // догрузилась, появилась расшифровка голосового, пришла реакция. Без этого
  // последнее сообщение уезжало под поле ввода, а следующий доезд дёргал ленту.
  useEffect(() => {
    const feed = feedRef.current, el = scrollRef.current;
    if (!feed || !el || typeof ResizeObserver === "undefined") return;
    let lastLogged = 0;
    let lastCh = el.clientHeight;
    const ro = new ResizeObserver(() => {
      if (!pinnedRef.current || Date.now() <= jumpingRef.current) return;
      const before = el.scrollTop;
      const chChanged = el.clientHeight !== lastCh;
      const delta = lastCh - el.clientHeight;
      lastCh = el.clientHeight;
      el.scrollTop = el.scrollHeight;
      // Держим низ и когда лента подросла (догрузилась картинка, пришло
      // сообщение), и когда она стала ниже сама: над перепиской появляется
      // полоса закреплённого сообщения, и высота падала на её высоту уже
      // после доводки — последнее сообщение уезжало под поле ввода.
      if (Math.abs(el.scrollTop - before) > 2 && (chChanged || Date.now() - lastLogged > 400)) {
        lastLogged = Date.now();
        logFeed(chChanged ? `shrink ${delta > 0 ? "-" : "+"}${Math.abs(Math.round(delta))}` : `grow +${Math.round(el.scrollTop - before)}`);
      }
    });
    ro.observe(feed);
    // Сам контейнер тоже меряем: его высоту меняют полоса закрепления,
    // панель ответа и рост поля ввода — рост содержимого тут ни при чём.
    ro.observe(el);
    return () => ro.disconnect();
  }, [chatId]);

  // Отлистали вверх — то, что на экране, стоит на месте, даже если выше
  // догрузилась картинка или видео. Штатное якорение браузера у ленты выключено
  // (.chat-scroll, overflow-anchor: none — спорило с прижимом к низу), и при
  // прокрутке вверх лента «прыгала» на тысячи пикселей (баг-репорт 3a6097a1:
  // высота 656 сообщений росла с 8 до 25 тысяч по мере догрузки). Якорь — строка
  // у верхней границы ленты. Компенсируем только рост строк над ней.
  useEffect(() => {
    const el = scrollRef.current, feed = feedRef.current;
    if (!el || !feed || typeof ResizeObserver === "undefined") return;
    const pick = () => { readingAnchor.current = captureChatAnchor(el, feed); };
    const clearJumpAnchor = () => { jumpAnchorRef.current = null; };
    let raf = 0;
    // rAF может прийти раньше ResizeObserver. Сначала учитываем рост
    // строк, только затем запоминаем новое место чтения.
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        if (!pinnedRef.current && !jumpAnchorRef.current && Date.now() > jumpingRef.current) {
          compensateChatAnchor(el, feed, readingAnchor.current);
        }
        pick();
      });
    };
    let lastLogged = 0;
    const ro = new ResizeObserver(() => {
      const ja = jumpAnchorRef.current;
      if (!pinnedRef.current && ja) {
        if (Date.now() < ja.until && ja.el.isConnected) {
          if (Date.now() > jumpingRef.current) {
            const drift = ja.el.getBoundingClientRect().top - ja.top;
            if (Math.abs(drift) > 1) {
              el.scrollTop += drift;
              if (Date.now() - lastLogged > 1000) { lastLogged = Date.now(); logFeed(`jump-hold ${drift > 0 ? "+" : ""}${Math.round(drift)}`); }
            }
          }
          ja.top = ja.el.getBoundingClientRect().top;
          pick();
          return;
        }
        jumpAnchorRef.current = null;
      }
      // Прижатую к низу ленту держит соседний наблюдатель; свой доезд — не трогаем.
      if (pinnedRef.current || Date.now() <= jumpingRef.current) { pick(); return; }
      const drift = compensateChatAnchor(el, feed, readingAnchor.current);
      if (drift) {
        if (Date.now() - lastLogged > 1000) { lastLogged = Date.now(); logFeed(`hold ${drift > 0 ? "+" : ""}${Math.round(drift)}`); }
      }
      pick();
    });
    ro.observe(feed);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", clearJumpAnchor, { passive: true });
    el.addEventListener("touchstart", clearJumpAnchor, { passive: true });
    el.addEventListener("pointerdown", clearJumpAnchor, { passive: true });
    pick();
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", clearJumpAnchor);
      el.removeEventListener("touchstart", clearJumpAnchor);
      el.removeEventListener("pointerdown", clearJumpAnchor);
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  // Подгрузили строки сверху — смещаем текущую позицию на фактический сдвиг
  // старой строки. Сохранённый scrollTop здесь нельзя восстанавливать: пока
  // React рисует страницу, палец и инерция успевают прокрутить ленту дальше.
  const rememberScrollAnchor = (el: HTMLElement) => {
    const feed = feedRef.current;
    if (!feed) return;
    const anchor = captureChatAnchor(el, feed);
    readingAnchor.current = anchor;
    scrollAdjustRef.current = { feed, height: el.scrollHeight, anchor };
  };
  useLayoutEffect(() => {
    const a = scrollAdjustRef.current;
    const el = scrollRef.current;
    if (!a) return;
    scrollAdjustRef.current = null;
    if (expandingRef.current) expandingRef.current = false;
    else {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
    if (!el || a.feed !== feedRef.current || !el.clientHeight) return;
    if (a.anchor?.row.parentElement === a.feed) {
      compensateChatAnchor(el, a.feed, a.anchor);
    } else {
      el.scrollTop += el.scrollHeight - a.height;
    }
    readingAnchor.current = captureChatAnchor(el, a.feed);
    olderCooldownRef.current = Date.now() + 350;
  }, [renderLimit]);

  /** Слить ответ сервера в ленту: обновить по id, убрать удалённые,
   *  добавить новые. Локальные поля (ключ рендера, размеры, pending) не
   *  теряем; неподтверждённые пузыри и сообщения, о которых сервер в этом
   *  ответе не говорил, остаются как есть — поэтому старой гонки «опрос
   *  ушёл до отправки и стёр подтверждённое» больше нет. */
  const sortByTime = (list: Message[]) => [...list].sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));
  const confirmSent = (prev: Message[], tempId: string, sent: Message, patch?: Partial<Message>) =>
    sortByTime(
      prev.some((m) => m.id === sent.id)
        ? prev.filter((m) => m.id !== tempId)
        : prev.map((m) => (m.id === tempId ? { ...m, ...sent, ...(patch || {}), pending: false, _key: tempId } : m)),
    );
  const sendQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const enqueueSend = (forChat: string, fn: () => Promise<void>): Promise<void> => {
    const prev = sendQueueRef.current.get(forChat) ?? Promise.resolve();
    const run = prev.then(fn);
    sendQueueRef.current.set(forChat, run.catch(() => {}));
    return run;
  };

  const applyBatch = (
    incoming: Message[],
    deleted: string[],
    mode: "merge" | "prepend" = "merge",
  ) => {
    // Удалённые собеседником сообщения не выбрасываем сразу: пусть их «съедят».
    const toEat = deleted.filter((id) => !eatingIds.has(id) && !hiddenIds.has(id));
    if (toEat.length) {
      eatThenHide(toEat);
      setTimeout(() => setMessages((prev) => prev.filter((m) => !toEat.includes(m.id))), EAT_MS + 50);
    }
    const cur = chatIdRef.current || "";
    setMessages(prev => {
      const gone = new Set(deleted.filter((id) => hiddenIds.has(id)));
      const byId = new Map(prev.filter(m => !gone.has(m.id) && belongsTo(m, cur)).map(m => [m.id, m]));
      const samePending = (p: Message, d: Message) => {
        if (!p.pending || !p.id.startsWith("pending-")) return false;
        if ((p.sender?.id || p.sender_id) !== userId) return false;
        if (p.client_id && d.client_id) return p.client_id === d.client_id;
        const dt = Math.abs((Date.parse(d.created_at) || 0) - (Date.parse(p.created_at) || 0));
        if (dt > 60_000) return false;
        if (p.sticker || d.sticker) return !!p.sticker?.id && p.sticker.id === d.sticker?.id;
        if (p.action || d.action) return p.action?.id != null && p.action.id === d.action?.id;
        if (p.file_url || d.file_url) {
          return !!p.file_name && p.file_name === d.file_name && (p.content || "").trim() === (d.content || "").trim();
        }
        return (p.content || "").trim() === (d.content || "").trim() && (p.sound?.id || null) === (d.sound?.id || null);
      };
      for (const d of incoming) {
        if (!belongsTo(d, cur)) continue;
        let local = byId.get(d.id);
        if (!local && (d.sender?.id || d.sender_id) === userId && !d.pending) {
          for (const [k, p] of byId) {
            if (samePending(p, d)) {
              local = p;
              byId.delete(k);
              break;
            }
          }
        }
        byId.set(d.id, local ? { ...local, ...d, pending: false, _key: local._key || d.id } : d);
      }
      // Сравниваем как даты: сервер и клиент пишут ISO в разных форматах
      // (+00:00 против Z, микросекунды против миллисекунд), строки не годятся.
      const merged = [...byId.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      if (mode === "merge" && JSON.stringify(merged) === JSON.stringify(prev)) return prev;
      return merged;
    });
  };

  const markReadTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Клавиатура открывается — лента подъезжает вверх на её высоту с той же
  // длительностью, как в Telegram: то, на что смотрел, остаётся на виду.
  // Закрывается — возвращается обратно. Событие шлёт main.tsx из плагина
  // Keyboard до начала системной анимации.
  const kbShiftRef = useRef(0);
  const kbSwipeRef = useRef<{ y: number; done: boolean } | null>(null);
  const hideKeyboard = () => {
    textareaRef.current?.blur();
    if (Capacitor.isNativePlatform()) import("@capacitor/keyboard").then(({ Keyboard }) => Keyboard.hide()).catch(() => {});
  };
  /** После переезда ленты за клавиатурой: в лог — реальный зазор между
   *  последним сообщением и панелью ввода (по геометрии), и принудительная
   *  перерисовка ленты. Баг-репорт 8ce658e6: после закрытия клавиатуры
   *  сообщения висели выше на её высоту, хотя по логу прокрутка и отступ
   *  были верными, — похоже, WebKit не перерисовал ленту под стеклянной
   *  шапкой. Смена прозрачности на кадр заставляет слой отрисоваться заново. */
  const settleKb = (height: number) => {
    const n = scrollRef.current, f = feedRef.current, cs = composeRef.current;
    if (!n || !f) return;
    const last = f.lastElementChild as HTMLElement | null;
    const gap = last && cs ? Math.round(cs.getBoundingClientRect().top - last.getBoundingClientRect().bottom) : -1;
    const dist = Math.round(n.scrollHeight - n.scrollTop - n.clientHeight);
    applog.info(`kbcheck h=${Math.round(height)} gap=${gap} dist=${dist} pinned=${pinnedRef.current ? 1 : 0} tf=${getComputedStyle(n).transform} anims=${f.getAnimations().length}`);
    if (gap > 40) logTail("kb");
  };
  /** Баг-репорт d4e36abf: после повторного входа в чат под последним
   *  сообщением оставалась пустота ~130 px при прокрутке в самом низу. В лог —
   *  зазор до поля ввода и хвост ленты: верх+высота, прозрачность, видимость,
   *  анимации, своё ли (msg-in-own) и черновик ли (pending-) у последних строк. */
  /** Сообщения в ленте есть, а на экране ни одного пузыря (баг-репорт
   *  04761ace, компьютер: «Улетели сообщения» — пустая лента при 576
   *  сообщениях и высоте ленты 5649 px). Причину из журнала было не понять,
   *  поэтому раз на вход в чат пишем, что с лентой: прозрачность и видимость
   *  самой ленты и окна чата, сколько строк нарисовано, где первая и
   *  последняя относительно окна ленты, их прозрачность и анимации. */
  const blankLoggedRef = useRef<string | null>(null);
  const anchoringRef = useRef(false);
  const blankWheelRef = useRef(0);
  const checkBlankAfterWheel = () => {
    window.clearTimeout(blankWheelRef.current);
    blankWheelRef.current = window.setTimeout(() => { try { checkBlank("wheel"); } catch { /* только диагностика */ } }, 500);
  };
  const checkBlank = (why: string) => {
    const n = scrollRef.current, f = feedRef.current;
    if (!n || !f || !activeRef.current || !messagesRef.current || blankLoggedRef.current === chatIdRef.current) return;
    // Пока встаём к непрочитанному, лента прозрачна нарочно (не дольше 3 с).
    if (anchoringRef.current && why !== "late") return;
    const box = n.getBoundingClientRect();
    if (box.height < 40) return;
    const rows = Array.from(f.querySelectorAll<HTMLElement>(':scope > [id^="msg-"]'));
    const seen = rows.some((k) => {
      const r = k.getBoundingClientRect();
      if (r.bottom <= box.top || r.top >= box.bottom || r.height < 1) return false;
      const st = getComputedStyle(k);
      return st.visibility === "visible" && +st.opacity > 0.05;
    });
    if (seen) return;
    blankLoggedRef.current = chatIdRef.current;
    const ns = getComputedStyle(n), fs = getComputedStyle(f);
    let layer = "";
    for (let p = n.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.visibility !== "visible" || +s.opacity < 1 || s.transform !== "none" || s.display === "none") {
        layer += ` ${p.className.toString().split(" ").slice(0, 3).join(".") || p.tagName}:${s.visibility[0]}o${(+s.opacity).toFixed(2)}${s.transform !== "none" ? "t" : ""}`;
      }
    }
    const desc = (k?: HTMLElement) => {
      if (!k) return "-";
      const r = k.getBoundingClientRect(), st = getComputedStyle(k);
      return `${Math.round(r.top - box.top)}+${Math.round(r.height)} o${(+st.opacity).toFixed(2)}${st.visibility !== "visible" ? " hid" : ""}${k.getAnimations({ subtree: true }).length ? ` a${k.getAnimations({ subtree: true }).length}` : ""}`;
    };
    // Пустота ниже последнего сообщения (16.11: «смог прокрутить ниже
    // последнего, и они поднялись за экран»): откуда лишняя высота — отступ
    // ленты снизу, зазор между последней строкой и концом ленты, питомцы
    // (слой внутри ленты, двигается transform) или одна огромная строка.
    const fb = f.getBoundingClientRect();
    const lastRow = rows[rows.length - 1];
    const tailGap = lastRow ? Math.round(fb.bottom - lastRow.getBoundingClientRect().bottom) : -1;
    let petBottom = -1;
    f.querySelectorAll<HTMLElement>(":scope > .absolute *").forEach((e) => { const b = e.getBoundingClientRect().bottom - fb.top; if (b > petBottom) petBottom = Math.round(b); });
    let tall = "";
    let tallH = 0;
    for (const k of rows) { const h = k.offsetHeight; if (h > tallH) { tallH = h; tall = k.id.slice(4, 12); } }
    const extra = `pb=${ns.paddingBottom} cx=${n.style.getPropertyValue("--compose-extra") || "-"} feedH=${Math.round(fb.height)} tailGap=${tailGap} pets=${petBottom} tallest=${tall}:${tallH}`;
    applog.warn(`feed blank ${why}: ${extra} msgs=${messagesRef.current} rows=${rows.length} hiddenRows=${hiddenRowsRef.current} top=${Math.round(n.scrollTop)} sh=${n.scrollHeight} ch=${n.clientHeight}`
      + ` box=${Math.round(box.top)}+${Math.round(box.height)} o=${ns.opacity} v=${ns.visibility} feed=${Math.round(f.getBoundingClientRect().top - box.top)}+${Math.round(f.offsetHeight)} fo=${fs.opacity}`
      + ` anchoring=${anchoringRef.current ? 1 : 0} windowed=${windowedRef.current ? 1 : 0} first=[${desc(rows[0])}] last=[${desc(rows[rows.length - 1])}]${layer ? ` layers:${layer}` : ""}`);
  };
  const logTail = (why: string) => {
    try { checkBlank(why); } catch { /* только диагностика */ }
    const n = scrollRef.current, f = feedRef.current, cs = composeRef.current;
    if (!n || !f) return;
    const end = f.lastElementChild as HTMLElement | null;
    const gap = end && cs ? Math.round(cs.getBoundingClientRect().top - end.getBoundingClientRect().bottom) : -1;
    // Обычный зазор — 20 px; в лог только отклонения, чтобы не шуметь на каждом входе.
    const dist = n.scrollHeight - n.scrollTop - n.clientHeight;
    if (gap >= 0 && gap <= 40 || dist > 40) return;
    const rows = Array.from(f.querySelectorAll<HTMLElement>(':scope > [id^="msg-"]')).slice(-5);
    const tail = rows.map((k) => {
      const r = k.getBoundingClientRect();
      const st = getComputedStyle(k);
      const a = k.getAnimations({ subtree: true }).length;
      return `${Math.round(r.top)}+${Math.round(r.height)}`
        + (st.opacity !== "1" ? ` o${(+st.opacity).toFixed(2)}` : "")
        + (st.visibility !== "visible" ? " hid" : "")
        + (a ? ` a${a}` : "")
        + (k.classList.contains("msg-in-own") ? " own" : "")
        + (k.id.startsWith("msg-pending-") ? " pend" : "");
    }).join(" | ");
    const ta = textareaRef.current;
    const vars = `pb=${getComputedStyle(n).paddingBottom} h=${getComputedStyle(n).getPropertyValue("--compose-h").trim() || "-"} extra=${n.style.getPropertyValue("--compose-extra") || "-"} csH=${cs?.offsetHeight ?? -1} mt=${cs?.style.marginTop || "0"} ta=${ta?.offsetHeight ?? -1} reply=${replyToRef.current ? 1 : 0}`;
    applog.info(`feedtail ${why} gap=${gap} dist=${Math.round(n.scrollHeight - n.scrollTop - n.clientHeight)} ch=${n.clientHeight} cs=${cs ? Math.round(cs.getBoundingClientRect().top) : -1} msgs=${messagesRef.current} ${vars} [${tail}]`);
  };
  useEffect(() => {
    let cleanup: ReturnType<typeof setTimeout> | undefined;
    const onKb = (ev: Event) => {
      const el = scrollRef.current, feed = feedRef.current;
      if (!el) return;
      const { height, duration, ease, ts, translate } = (ev as CustomEvent<{ height: number; duration: number; ease?: string; ts?: number; translate?: boolean }>).detail;
      if (height === kbShiftRef.current) return;
      kbShiftRef.current = height;
      // iOS: ленту целиком двигает main.tsx трансформом — прокрутку и отступ
      // не трогаем, только проверка зазора в лог после переезда.
      if (translate) {
        clearTimeout(cleanup);
        cleanup = setTimeout(() => settleKb(height), duration + 80);
        return;
      }
      // Событие приходит до того, как поменяется отступ под клавиатуру
      // (main.tsx), поэтому расстояние до низа меряем прямо сейчас — по факту,
      // а не по последнему событию прокрутки: между ними могли прийти новые
      // сообщения, и лента прыгала на их высоту.
      const dist = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
      const prevTop = el.scrollTop;
      const touching = feedTouchRef.current;
      // Инвариант — расстояние от низа ленты до низа содержимого: то, на что
      // человек смотрел над полем ввода, остаётся над полем ввода и при
      // открытии, и при закрытии клавиатуры.
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (!node) return;
        const target = Math.max(0, node.scrollHeight - node.clientHeight - dist);
        node.scrollTop = target;
        const moved = node.scrollTop - prevTop;
        applog.info(`kbfeed h=${Math.round(height)} touch=${touching ? 1 : 0} prev=${Math.round(prevTop)} target=${Math.round(target)} got=${Math.round(node.scrollTop)} dist=${Math.round(dist)} sh=${node.scrollHeight} ch=${node.clientHeight}`);
        // Палец на ленте (клавиатуру прячут свайпом вниз): прокруткой владеет
        // система, программный scrollTop iOS применит только после жеста, а
        // трансформ — сразу, и сообщения повисали выше своего места.
        if (touching) { pendingKbFixRef.current = true; return; }
        if (!feed || !moved || !duration) return;
        // Переезд показываем трансформом с той же кривой и длительностью, что
        // у панели ввода: лента идёт вровень с клавиатурой, а scrollTop по
        // кадрам никто не пишет.
        //
        // Web Animations, а не CSS-переход через inline-стили: тот снимался
        // таймером (transition и transform обнулялись разом), и iOS оставлял
        // слой ленты в стартовом положении — после закрытия клавиатуры
        // сообщения висели выше на её высоту при верной геометрии, после
        // открытия — лежали ниже и подпрыгивали на первом же символе
        // (баг-репорты 8ce658e6, 85c94555, 0311d654). Здесь началом и концом
        // анимации владеет движок, inline-стилей нет, снимать нечего.
        clearTimeout(cleanup);
        feed.getAnimations().forEach((a) => a.cancel());
        // Та же кривая и та же поправка на опоздание, что у панели ввода
        // (main.tsx): лента и панель стоят вровень на каждом кадре.
        const late = ts ? Math.min(Math.max(0, Date.now() - ts), duration - 16) : 0;
        const anim = feed.animate(
          [{ transform: `translateY(${moved}px)` }, { transform: "translateY(0)" }],
          { duration, easing: ease || "cubic-bezier(0.17, 0.59, 0.4, 1)", fill: "none" },
        );
        anim.currentTime = late;
        anim.finished.then(() => settleKb(height)).catch(() => { /* отменена новой клавиатурой */ });
      });
    };
    window.addEventListener("hyax:keyboard", onKb);
    return () => { window.removeEventListener("hyax:keyboard", onKb); clearTimeout(cleanup); };
  }, []);

  /** Приращение с сервера: всё, что менялось после последней синхронизации. */
  // Текущий чат для проверок после await: closure-переменная chatId в
  // syncSince — это чат на момент создания функции, и сравнение с ней было
  // всегда истинным. Так ответ синхронизации одного чата вливался в ленту
  // другого (баг-репорт b9b8cf14: стикер из чата EvilTree в чате с peer).
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const syncSince = async (id: string | null = chatId) => {
    if (!id) return;
    try {
      const r = await api.syncMessages(id, syncedAtRef.current ? { since: syncedAtRef.current } : { limit: 50 });
      if (id !== chatIdRef.current) return; // чат успели переключить
      syncedAtRef.current = r.now;
      if (windowedRef.current) {
        // Показано окно вокруг найденного: новое к нему не клеим (между окном и
        // хвостом пропуск), только считаем для кнопки «вниз»; хвост перечитает backToLatest.
        const known = new Set(messagesListRef.current.map((m) => m.id));
        const fresh = r.messages.filter((m) => !known.has(m.id)).length;
        if (fresh) setNewBelow((n) => n + fresh);
        return;
      }
      if (r.messages.length || r.deleted.length) applyBatch(r.messages.map(prefillSecret), r.deleted);
      // У кого-то сменились ник или аватар — подписи у старых сообщений тоже.
      if (r.authors?.length) {
        const by = new Map(r.authors.map((a) => [a.id, a]));
        setMessages((prev) => prev.map((m: any) => (m.sender && by.has(m.sender.id) ? { ...m, sender: { ...m.sender, ...by.get(m.sender.id)! } } : m)));
      }
      // Чужие сообщения, пришедшие в открытый чат на экране, — прочитаны.
      // Иначе бейдж в списке чатов оставался, хотя человек всё видел и ответил.
      // На компьютере — только в окне с фокусом (lib/onScreen).
      if (activeRef.current && r.messages.some((m) => m.sender?.id !== userId) && appOnScreen()) {
        clearTimeout(markReadTimerRef.current);
        markReadTimerRef.current = setTimeout(() => { api.markChatAsRead(id).catch(() => {}); }, 400);
      }
      setMessages(prev => {
        const own = prev.filter((m) => belongsTo(m, id) && !m.pending);
        void writeMessages(id, own, r.now, hasMoreRef.current);
        return prev;
      });
      if (!isSecret) {
        if (r.messages.length) void mergeHistory(id, r.messages, { syncedAt: r.now });
        if (r.deleted?.length) void deleteFromHistory(id, new Set(r.deleted));
      }
    } catch {
      console.log("Не удалось синхронизировать сообщения");
    }
  };
  // Для старых вызовов после отправки медиа/стикера.
  const fetchMessages = syncSince;

  const hasMoreRef = useRef(false);
  hasMoreRef.current = hasMore;

  /** Страница старее первого загруженного — при прокрутке к верху. */
  const loadOlder = async (forceServer = false): Promise<boolean> => {
    const id = chatId;
    if (!id || expandingRef.current || loadingOlderRef.current || (!hasMoreRef.current && !forceServer)) return false;
    const first = messagesListRef.current.find(m => !m.pending);
    if (!first) return false;
    const generation = historyGeneration.current;
    const stillOpen = () => id === chatIdRef.current && generation === historyGeneration.current;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    let deferredUnlock = false;
    try {
      if (!isSecret && !forceServer) {
        const local = await getHistoryOlder(id, first.created_at, 50).catch(() => null);
        if (!stillOpen()) return false;
        if (local && (local.messages.length > 0 || !local.hasMore)) {
          const el = scrollRef.current;
          setHasMore(local.hasMore);
          hasMoreRef.current = local.hasMore;
          if (local.messages.length) {
            if (el && feedRef.current) {
              rememberScrollAnchor(el);
            }
            applyBatch(local.messages.map(prefillSecret), [], "prepend");
            setRenderLimit((l) => l + local.messages.length);
            deferredUnlock = !!scrollAdjustRef.current;
          }
          return local.messages.length > 0;
        }
      }
      const r = await api.syncMessages(id, { before: first.created_at, limit: 50 });
      if (!stillOpen()) return false;
      // В журнал: в нём запросы истории неотличимы от синхронизации
      // (адрес без параметров), а «история не подтягивается» иначе не разобрать.
      applog.info(`feed older +${r.messages.length} (было ${messagesListRef.current.length}), ещё ${r.has_more ? "есть" : "нет"}`);
      const el = scrollRef.current;
      setHasMore(r.has_more);
      hasMoreRef.current = r.has_more;
      if (!r.has_more) verifiedTopRef.current = id;
      if (r.messages.length) {
        if (el && feedRef.current) {
          rememberScrollAnchor(el);
        }
        applyBatch(r.messages, [], "prepend");
        setRenderLimit((l) => l + r.messages.length);
        deferredUnlock = !!scrollAdjustRef.current;
        void writeMessages(
          id,
          [...r.messages, ...messagesListRef.current].filter((m) => belongsTo(m, id) && !m.pending),
          syncedAtRef.current || r.now,
          r.has_more,
        );
      } else if (!r.has_more) {
        void writeMessages(
          id,
          messagesListRef.current.filter((m) => belongsTo(m, id) && !m.pending),
          syncedAtRef.current || r.now,
          false,
        );
      }
      if (!isSecret) void mergeHistory(id, r.messages, { complete: !r.has_more });
      return r.messages.length > 0;
    } catch (e) {
      applog.warn(`feed older: не загрузилось — ${(e as Error)?.message || e}`);
      return false;
    } finally {
      if (!deferredUnlock && stillOpen()) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  };

  const onFeedScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const jumping = Date.now() < jumpingRef.current;
    // Отцепляемся от низа только по прокрутке рукой. Раньше хватало любого
    // события scroll, а оно приходит и от роста ленты: пока грузились картинки,
    // лента «отцеплялась» и уезжала от последнего сообщения при каждом входе
    // в чат.
    const byUser = feedTouchRef.current || Date.now() - userScrollRef.current < 1800;
    // На iOS инерция продолжается после touchend. Пока она отдаляет ленту от
    // низа, продлеваем окно жеста: иначе очередной scroll принимался за
    // самопроизвольный сдвиг WebKit и возвращал человека вниз.
    if (byUser && dist > 12) userScrollRef.current = Date.now();
    // WebKit на iOS при наборе текста сам откатывает прокрутку ленты к
    // позиции первого нажатия всякий раз, когда меняется высота содержимого
    // (растёт поле ввода) — без единого вызова из нашего кода. Прокрутка не
    // от пальца и не наша (не доезд) при прижатой ленте — это он; возвращаем
    // низ тут же, в обработчике: событие scroll приходит до отрисовки кадра.
    if (pinnedRef.current && dist > 2 && !byUser && !jumping && !feedTouchRef.current) {
      el.scrollTop = el.scrollHeight;
      logFeed("repin-webkit");
      return;
    }
    if (dist < 12 && !jumping && !windowedRef.current) {
      if (!pinnedRef.current) logFeed("repin");
      pinnedRef.current = true;
      if (newBelow) setNewBelow(0);
    } else if (!jumping && byUser && pinnedRef.current) {
      pinnedRef.current = false;
      logFeed("unpin");
    }
    const away = dist > 400 && !jumping;
    if (away !== awayFromBottom) setAwayFromBottom(away);
    // Досмотрели часть пропущенного — на кнопке «вниз» остаётся, сколько ниже.
    if (newBelow > 0 && !pinnedRef.current) {
      const left = incomingAfter(lastVisibleId(el, MESSAGE_ITEMS));
      if (left < newBelow) setNewBelow(left);
    }
    const posId = chatIdRef.current;
    window.clearTimeout(posSaveTimer.current);
    posSaveTimer.current = window.setTimeout(() => { if (chatIdRef.current === posId) saveChatPos(posId); }, 250);
    // Окно вокруг найденного: за полтора экрана до его низа — страница новее.
    if (windowedRef.current && byUser && dist < Math.max(600, el.clientHeight * 1.5)) void loadNewer();
    // Старые страницы тянем заранее, за полтора экрана до верха: пока человек
    // долистает, они уже в ленте, и вставка не приходится на край под пальцем.
    if (!jumping && byUser && Date.now() >= olderCooldownRef.current && el.scrollTop < Math.max(600, el.clientHeight * 1.5)) {
      if (hiddenRowsRef.current > 0) {
        if (!expandingRef.current && !loadingOlderRef.current) {
          expandingRef.current = true;
          rememberScrollAnchor(el);
          setRenderLimit((l) => l + RENDER_STEP);
        }
      } else if (hasMoreRef.current && !loadingOlderRef.current) void loadOlder();
      else if (!hasMoreRef.current && verifiedTopRef.current !== chatIdRef.current && !loadingOlderRef.current && messagesListRef.current.length > 0) void loadOlder(true);
      else if (!hasMoreRef.current && el.scrollTop < 40 && topLoggedRef.current !== chatIdRef.current) {
        // Долистали до верха, а старше «нет» — раз на чат в журнал: так видно,
        // правда это начало переписки или флаг «есть ещё» потерялся.
        topLoggedRef.current = chatIdRef.current;
        applog.info(`feed top: старше нет, сообщений ${messagesListRef.current.length}`);
      }
    }
  };
  const topLoggedRef = useRef<string | null>(null);
  const verifiedTopRef = useRef<string | null>(null);

  /** Окно вокруг найденного: листаем вниз — тянем страницу новее (sync?after=),
   *  как сверху тянем старые. Дошли до хвоста — окно кончилось, лента обычная.
   *  Вставка снизу область под пальцем не двигает, поэтому без рывков. */
  const loadingNewerRef = useRef(false);
  const loadNewer = async () => {
    if (loadingNewerRef.current || !windowedRef.current || !chatId) return;
    const last = messagesListRef.current[messagesListRef.current.length - 1];
    if (!last) return;
    loadingNewerRef.current = true;
    try {
      let afterCursor = last.created_at;
      if (!isSecret) {
        const local = await getHistoryNewer(chatId, afterCursor, 50).catch(() => null);
        if (chatId !== chatIdRef.current) return;
        if (local?.messages.length) {
          const freshLocal = local.messages.map(prefillSecret);
          setMessages((prev) => {
            const ids = new Set(prev.map((m) => m.id));
            return [...prev, ...freshLocal.filter((m) => !ids.has(m.id))];
          });
          setRenderLimit((l) => l + freshLocal.length);
          afterCursor = freshLocal[freshLocal.length - 1].created_at;
          if (local.hasNewer) return;
        }
      }
      const r = await api.syncMessages(chatId, { after: afterCursor, limit: 50 });
      if (chatId !== chatIdRef.current) return;
      if (r.messages.length) {
        const fresh = r.messages.map(prefillSecret);
        setMessages((prev) => { const ids = new Set(prev.map((m) => m.id)); return [...prev, ...fresh.filter((m) => !ids.has(m.id))]; });
        setRenderLimit((l) => l + fresh.length);
        if (!isSecret) void mergeHistory(chatId, r.messages);
      }
      if (!r.has_newer) {
        windowedRef.current = false;
        setWindowed(false);
        setNewBelow(0);
        syncedAtRef.current = r.now;
      }
    } catch { /* сеть — попробуем на следующей прокрутке */ }
    finally { loadingNewerRef.current = false; }
  };

  /** Вернуться к последним сообщениям из окна вокруг старого. */
  const backToLatest = async () => {
    if (!chatId) return;
    jumpAnchorRef.current = null;
    setJumping(true);
    // Сначала хвост из кэша — он уже на устройстве, лента возвращается сразу;
    // сеть догоняет следом. Без этого возврат ждал ответа сервера.
    try {
      const cached = await readMessages(chatId);
      if (cached?.messages?.length) {
        windowedRef.current = false;
        setWindowed(false);
        setHasMore(cached.hasMore);
        hasMoreRef.current = cached.hasMore;
        setRenderLimit(FIRST_ROWS);
        setMessages(cached.messages);
        scrollToBottomOnOpen();
      }
    } catch { /* кэша нет — ждём сеть */ }
    try {
      const r = await api.syncMessages(chatId, { limit: 50 });
      if (chatId !== chatIdRef.current) return; // чат успели переключить — не подменяем ленту чужой
      windowedRef.current = false;
      setWindowed(false);
      setNewBelow(0);
      syncedAtRef.current = r.now;
      setHasMore(r.has_more);
      hasMoreRef.current = r.has_more;
      if (!r.has_more) verifiedTopRef.current = chatId;
      setRenderLimit(FIRST_ROWS);
      setMessages(r.messages);
      void writeMessages(chatId, r.messages, r.now, r.has_more);
      if (!isSecret) void mergeHistory(chatId, r.messages, { syncedAt: r.now, hasMore: r.has_more });
      scrollToBottomOnOpen();
    } catch {
      toast.error(tr("Не удалось вернуться к последним сообщениям"));
    } finally {
      setJumping(false);
    }
  };

  /** Доезд в самый низ — по новому сообщению, после отправки, по кнопке. */
  const goBottom = (smooth: boolean) => {
    if (windowedRef.current) { void backToLatest(); return; }
    pinnedRef.current = true;
    setNewBelow(0);
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (!el) return;
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      // Плавно — только на короткой дистанции: пролёт через всю ленту дольше
      // и заметнее, чем мгновенный переход.
      const animate = smooth && dist < el.clientHeight * 3;
      jumpingRef.current = animate ? Date.now() + 700 : 0;
      el.scrollTo({ top: el.scrollHeight, behavior: animate ? "smooth" : "auto" });
    });
  };

  /** Вход в чат: лента сразу стоит на последнем сообщении. */
  // Непрочитанные: при входе лента встаёт к первому из них (с плашкой над
  // ним), а не вниз. Если их больше, чем загружено, догружаем историю.
  const unreadOpenRef = useRef(0);
  const [unreadMarkId, setUnreadMarkId] = useState<string | null>(null);
  const [anchoring, setAnchoring] = useState(false);
  anchoringRef.current = anchoring;
  useEffect(() => {
    if (!anchoring) return;
    const t = setTimeout(() => setAnchoring(false), 3000); // страховка: ленту не прячем надолго
    return () => clearTimeout(t);
  }, [anchoring]);
  const anchorUnread = async (id: string) => {
    const n = unreadOpenRef.current;
    unreadOpenRef.current = 0;
    if (!n) { setAnchoring(false); return; }
    const frames = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(null))));
    // Ленту только что положили через setMessages — ждём отрисовки: до неё
    // messagesListRef и hasMoreRef ещё старые.
    await frames();
    if (id !== chatIdRef.current) return;
    const incoming = () => messagesListRef.current.filter((m) => !m.pending && (m.sender?.id ?? m.sender_id) !== userId);
    for (let i = 0; i < 10 && incoming().length < n && hasMoreRef.current; i++) {
      if (!(await loadOlder())) break;
      await frames();
    }
    if (id !== chatIdRef.current) return;
    const inc = incoming();
    // Первое непрочитанное — n-е с конца. Счётчик бывал больше ленты (сервер
    // считал удалённые у всех, скрытые и от заблокированных, а в ленте их
    // нет), и якорь уезжал на самое старое подгруженное — «чат открывается в
    // случайном месте» (баг-репорт 76b414b8). Где видна граница по отметке
    // «прочитано мной» (is_read; при открытии чат часто уже отмечен — тогда
    // её нет), якорь не дальше неё; счётчик больше ленты, а границы не видно —
    // вниз, к новым, а не на случайное старое.
    let run = inc.length;
    while (run > 0 && inc[run - 1].is_read === false) run--;
    const tailKnown = run > 0 && run < inc.length;
    const start = inc.length >= n
      ? (tailKnown ? Math.max(inc.length - n, run) : inc.length - n)
      : tailKnown ? run : -1;
    const target = start >= 0 ? inc[start] : undefined;
    const box = scrollRef.current;
    if (!target || !box) { setAnchoring(false); pinnedRef.current = true; goBottom(false); return; }
    setUnreadMarkId(target.id);
    const after = messagesListRef.current.length - messagesListRef.current.findIndex((m) => m.id === target.id);
    setRenderLimit((l) => Math.max(l, after + 20));
    await frames();
    if (id !== chatIdRef.current || box !== scrollRef.current) return;
    // Скрытые чаты в пуле тоже могут иметь метку непрочитанного.
    const mark = box.querySelector("#unread-mark") || document.getElementById(`msg-${target.id}`);
    if (mark) {
      // Верхний край видимой ленты — под шапкой и полосой закрепления: в «Мяте»
      // лента уходит под них, и метка встала бы за стекло.
      const edge = Math.max(box.getBoundingClientRect().top, ...[headerRef.current, box.parentElement?.querySelector(".pinned-bar")].map((e) => e?.getBoundingClientRect().bottom ?? 0));
      box.scrollTop += mark.getBoundingClientRect().top - edge - 8;
      const dist = box.scrollHeight - box.scrollTop - box.clientHeight;
      pinnedRef.current = dist < 40;
      setAwayFromBottom(!pinnedRef.current);
      logFeed(`unread ${n} → ${pinnedRef.current ? "bottom" : "anchor"}`);
    } else {
      pinnedRef.current = true;
      goBottom(false);
    }
    setAnchoring(false);
  };

  // Место в ленте (lib/feedPosition): ушли из чата не снизу — вернёмся туда
  // же, а на кнопке «вниз» — сколько ниже пропущено. Ушли снизу — как раньше:
  // к первому непрочитанному или вниз.
  const hasSavedPos = (id: string | null | undefined) => {
    const p = id ? readFeedPos(`chat:${id}`) : null;
    return !!p && !p.bottom && !!p.id;
  };
  const feedTopInset = () => {
    const box = scrollRef.current;
    if (!box) return 0;
    const top = box.getBoundingClientRect().top;
    // Верх видимой ленты — под шапкой и полосой закрепления (в «Мяте» лента под стеклом).
    const edge = Math.max(top, ...[headerRef.current, box.parentElement?.querySelector(".pinned-bar")].map((e) => e?.getBoundingClientRect().bottom ?? 0));
    return Math.max(0, edge - top);
  };
  const incomingAfter = (seenId: string | null | undefined) => {
    const list = messagesListRef.current;
    const i = seenId ? list.findIndex((m) => m.id === seenId) : -1;
    if (i < 0) return 0;
    return list.slice(i + 1).filter((m) => !m.pending && (m.sender?.id ?? m.sender_id) !== userId).length;
  };
  const saveChatPos = (id: string | null | undefined) => {
    const box = scrollRef.current;
    if (!id || !box || !messagesListRef.current.length) return;
    saveFeedPos(`chat:${id}`, pinnedRef.current ? { bottom: true } : captureFeedPos(box, MESSAGE_ITEMS, feedTopInset()));
  };
  /** true — встали на запомненное место; false — его нет в ленте; null — запоминать было нечего. */
  const restoreChatPos = async (id: string): Promise<boolean | null> => {
    const pos = readFeedPos(`chat:${id}`);
    if (!pos || pos.bottom || !pos.id) return null;
    const list = messagesListRef.current;
    const idx = list.findIndex((m) => m.id === pos.id);
    if (idx < 0) return false;
    setRenderLimit((l) => Math.max(l, list.length - idx + 20));
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(null))));
    if (id !== chatIdRef.current) return true;
    const box = scrollRef.current;
    if (!box || !restoreFeedPos(box, MESSAGE_ITEMS, pos, feedTopInset())) return false;
    pinnedRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    setAwayFromBottom(!pinnedRef.current);
    setNewBelow(pinnedRef.current ? 0 : incomingAfter(pos.seen || pos.id));
    logFeed(`restore ${pinnedRef.current ? "bottom" : "kept"}`);
    return true;
  };
  // Лента встала — переход на телефоне может ехать (lib/navAnim, Chat.tsx).
  const [positionedId, setPositionedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [startingBot, setStartingBot] = useState(false);
  const startRequest = useRef<{ chat: string; command: string; meta: ReturnType<typeof nextClientSendMeta> } | null>(null);
  const startBusy = useRef(false);
  const directBot = !!chatId && peer?.is_bot && !isGroup && !saved && !isSecret &&
    (!currentChatInfo?.kind || currentChatInfo.kind === "direct");
  const showBotStart = directBot && !loaded && !chatFromList?.last_message;
  const sendBotCommand = async (command: string) => {
    if (!chatId || !canCommand || startBusy.current || !activeRef.current || chatIdRef.current !== chatId) return;
    startBusy.current = true;
    setStartingBot(true);
    // В уже созданной личке /start запускает бота и после очистки истории.
    // При повторе после сетевого сбоя сервер узнает тот же client_id.
    if (startRequest.current?.chat !== chatId || startRequest.current.command !== command) {
      startRequest.current = { chat: chatId, command, meta: nextClientSendMeta() };
    }
    const { meta } = startRequest.current;
    try {
      const sent = await api.sendMessage(chatId, command, undefined, undefined, undefined, meta);
      startRequest.current = null;
      if (chatIdRef.current !== chatId) return;
      setMessages(prev => prev.some(m => m.id === sent.id) ? prev : sortByTime([...prev, sent]));
      void syncSince(chatId);
    } catch {
      if (chatIdRef.current === chatId) toast.error(tr(showBotStart ? "Не удалось начать" : "Не удалось отправить"));
    } finally {
      startBusy.current = false;
      setStartingBot(false);
    }
  };
  const feedReady = (id: string | null | undefined) => {
    if (id && chatIdRef.current === id) setPositionedId(id);
  };
  // Сообщаем после commit, когда снята прозрачность ленты. Обложку ждём
  // параллельно с лентой, общий предел ожидания задаёт Chat.startOpen.
  useLayoutEffect(() => {
    if (!chatId || positionedId !== chatId || anchoring || stillPending) return;
    window.dispatchEvent(new CustomEvent(FEED_READY_EVENT, { detail: { chatId } }));
  }, [chatId, positionedId, anchoring, stillPending]);
  const openPosition = async (id: string) => {
    const r = await restoreChatPos(id);
    setTimeout(() => logTail("position"), 1500);
    setTimeout(() => checkBlank("late"), 4000);
    if (r === true) { unreadOpenRef.current = 0; setAnchoring(false); feedReady(id); return; }
    // Запомненного места в ленте уже нет (история ушла дальше) — как раньше.
    if (r === false && unreadOpenRef.current === 0) { pinnedRef.current = true; goBottom(false); }
    void anchorUnread(id).finally(() => feedReady(id));
  };
  // Ушли из чата (другой чат, назад к списку) — место запоминаем. Layout-
  // эффект: его уборка идёт, пока лента ещё в документе.
  const posSaveTimer = useRef(0);
  useLayoutEffect(() => {
    const id = chatId;
    return () => { window.clearTimeout(posSaveTimer.current); saveChatPos(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  const scrollToBottomOnOpen = (useSaved = false) => {
    logFeed("open");
    // Есть непрочитанные или запомненное место — позицию выставит openPosition после загрузки.
    if (unreadOpenRef.current > 0 || (useSaved && hasSavedPos(chatIdRef.current))) { pinnedRef.current = false; return; }
    // Вход в чат — сразу у последнего сообщения, без «въезда»: плавный пролёт
    // на входе спорил с догрузкой истории и синхронизацией, лента дёргалась.
    // Дальше низ удерживает ResizeObserver (см. выше), пока лента прижата.
    pinnedRef.current = true;
    const snap = () => { const el = scrollRef.current; if (el && pinnedRef.current) el.scrollTop = el.scrollHeight; };
    const openingId = chatIdRef.current;
    requestAnimationFrame(() => {
      if (openingId !== chatIdRef.current) return;
      snap();
      requestAnimationFrame(() => {
        if (openingId !== chatIdRef.current) return;
        snap(); logFeed("snap"); feedReady(openingId);
      });
    });
    setTimeout(() => logTail("open"), 1500);
    setTimeout(() => checkBlank("late"), 4000);
  };

  /** После отправки (текст, медиа, стикер) — вниз, плавно. */
  const scrollToBottom = (smooth = false) => goBottom(smooth);

  const handlePick = async (
    e: React.ChangeEvent<HTMLInputElement>,
    mode: AttachMode,
  ) => {
    const list = Array.from(e.target.files || []);
    e.target.value = ""; // чтобы повторный выбор того же файла сработал
    await acceptFiles(list, mode);
  };

  const acceptFiles = async (list: File[], mode?: AttachMode) => {
    for (const f of list) await acceptFile(f, mode);
  };

  /** Принять файл из любого источника — меню скрепки, drag-n-drop, вставка из
   *  буфера. Без явного режима тип берём из MIME: картинка → фото (сжимаем
   *  здесь), видео → видео (пережмёт сервер), остальное — файл строкой. */
  const acceptFile = async (file: File, mode?: AttachMode) => {
    mode = mode ?? (file.type.startsWith("image/") ? "photo"
      : file.type.startsWith("video/") ? "video"
      : file.type.startsWith("audio/") ? "audio" : "file");
    // Лимита на размер нет — ни здесь, ни на сервере, ни в nginx (0):
    // фото и видео с телефона отправляются как есть. Фото сжимаем тут же.
    // В лог баг-репорта: что выбрали и какого размера. Без этого «видео не
    // отправляется» не отличить от «пикер ничего не вернул».
    applog.info(`attach pick ${mode} ${file.type || "?"} ${Math.round(file.size / 1024)}KB`);
    const prepared = mode === "photo" ? await compressImage(file) : file;
    const url = URL.createObjectURL(prepared);
    const dims = mode === "photo" ? await imageDims(url) : null;
    setAttachments((prev) => [...prev, { id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, file: prepared, mode, url, dims }]);
  };

  /** Очередь для плеера — все аудиофайлы этого чата по порядку; начинаем с
   *  того, по которому ткнули. Так следующий трек играет сам, как в Telegram. */
  const playAudioFrom = (m: Message) => {
    const audios = messages.filter((x) => x.file_url && isAudioFile(x.file_name, x.file_url));
    const queue: Track[] = audios.map((x) => ({
      id: x.id,
      raw: x.file_url as string,
      title: (x.file_name || tr("Аудио")).replace(/\.[^.]+$/, ""),
      artist: x.sender?.username,
      source: "message" as const,
    }));
    const idx = Math.max(0, audios.findIndex((x) => x.id === m.id));
    void playQueue(queue, idx);
  };

  const stopSticker = () => {
    soundStopRef.current?.();
    soundStopRef.current = null;
    setPlayingSoundId(null);
  };

  // Тап по сообщению со звуковым стикером — проиграть; повторный тап или тап
  // в любом месте экрана — прервать.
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
    // Разовый слушатель вешаем на следующий тик, чтобы стартовый тап его не
    // сработал; любой следующий тап по экрану обрывает звук.
    setTimeout(() => {
      const handler = () => {
        stopSticker();
        document.removeEventListener("pointerdown", handler, true);
      };
      document.addEventListener("pointerdown", handler, true);
    }, 0);
  };

  // Свайп-ответ: влево на чужих сообщениях, вправо на своих. Тянем строку
  // за пальцем, за порогом — ставим сообщение в ответ.
  const [swipe, setSwipe] = useState<{ id: string; dx: number } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; id: string } | null>(null);
  const swipeActiveRef = useRef(false);
  const justSwipedRef = useRef(false); // подавляет клик после свайпа
  const SWIPE_TRIGGER = 45;
  const SWIPE_MAX = 90;
  const swipeTimeRef = useRef(0);

  // Пока идёт горизонтальный свайп, вертикальную прокрутку у браузера
  // отбираем: иначе iOS на любой диагонали начинал прокрутку и слал
  // pointercancel. Слушатель нативный и не-passive — React свои touchmove
  // вешает passive, и preventDefault там не работает.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onMove = (e: TouchEvent) => { if (swipeActiveRef.current) e.preventDefault(); };
    el.addEventListener("touchmove", onMove, { passive: false });
    return () => el.removeEventListener("touchmove", onMove);
  }, []);

  const msgPointerDown = (e: React.PointerEvent, message: Message) => {
    if (selected) return; // режим выбора: тап ловит оверлей строки
    // Жесты — только для пальца/стилуса. Мышью меню открывает правая кнопка
    // (onContextMenu); раньше зажатая кнопка через 450 мс запускала «долгое
    // нажатие» и подменяла меню у курсора нижней шторкой во весь экран.
    if (e.pointerType === "mouse") { touchInputRef.current = false; return; }
    touchInputRef.current = true;
    // От левого края — это жест «назад», а не свайп «ответить»: раньше по
    // пузырю у края срабатывали оба — чат закрывался, а при возврате в него
    // висела панель ответа и лента стояла выше (баг-репорт d4e36abf).
    swipeStartRef.current = e.clientX <= SWIPE_BACK_EDGE + 4 ? null : { x: e.clientX, y: e.clientY, id: message.id };
    swipeActiveRef.current = false;
    swipeTimeRef.current = performance.now();
    // Второе касание того же сообщения в пределах 320 мс — двойной тап:
    // ставим сердце и удержание не запускаем.
    const prev = lastTapRef.current;
    const now = performance.now();
    if (prev && prev.id === message.id && now - prev.at < 320) {
      cancelLongPress();
      // Третий тап подряд — скопировать текст (на Android удержание не везде
      // срабатывает, а копировать хочется чаще всего). Второй — сердце.
      if (prev.n >= 2) {
        lastTapRef.current = null;
        if (message.content?.trim()) void copyMessage(message);
        return;
      }
      lastTapRef.current = { id: message.id, at: now, n: prev.n + 1 };
      if (!message.pending) { const q = quickReaction(); toggleReaction(message, q.key, q); }
      return;
    }
    lastTapRef.current = { id: message.id, at: now, n: 1 };
    startLongPress(message);
  };
  const msgPointerMove = (e: React.PointerEvent, message: Message, isOwn: boolean) => {
    const st = swipeStartRef.current;
    if (!st || st.id !== message.id) return;
    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;
    if (!swipeActiveRef.current) {
      // Палец идёт по диагонали и быстро: горизонталью считаем всё до ~50°
      // от оси, вертикалью — только явный уход вверх/вниз.
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.25) {
        swipeStartRef.current = null; cancelLongPress(); return;
      }
      if (Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy) * 0.8) {
        swipeActiveRef.current = true;
        cancelLongPress();
        // забираем указатель, чтобы получать move даже при уходе пальца в сторону
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      } else return;
    }
    // Тянуть можно в любую сторону: раньше «неправильное» направление
    // упиралось в ноль, и жест выглядел как дребезг без результата.
    void isOwn;
    const off = Math.max(-SWIPE_MAX, Math.min(dx, SWIPE_MAX));
    setSwipe({ id: message.id, dx: off });
  };
  const msgPointerUp = (e: React.PointerEvent, message: Message, isOwn: boolean) => {
    const st = swipeStartRef.current;
    cancelLongPress();
    if (swipeActiveRef.current && st) {
      const dx = e.clientX - st.x;
      void isOwn;
      // Быстрый рывок засчитываем с меньшего пути.
      const dt = Math.max(1, performance.now() - swipeTimeRef.current);
      const fast = Math.abs(dx) / dt > 0.5 && Math.abs(dx) > 28;
      const triggered = Math.abs(dx) > SWIPE_TRIGGER || fast;
      if (triggered) { setReplyTo(message); textareaRef.current?.focus(); }
      justSwipedRef.current = true;
      setTimeout(() => { justSwipedRef.current = false; }, 350);
    }
    swipeStartRef.current = null;
    swipeActiveRef.current = false;
    setSwipe(null);
  };
  const msgPointerCancel = () => {
    cancelLongPress();
    swipeStartRef.current = null;
    swipeActiveRef.current = false;
    setSwipe(null);
  };

  const commitDelete = (ids: string[], scope: "me" | "all") => {
    if (pendingDeleteRef.current?.ids === ids) pendingDeleteRef.current = null;
    removeMessages(ids, scope);
    const gone = new Set(ids);
    setMessages((prev) => prev.filter((m) => !gone.has(m.id)));
    setHiddenIds((prev) => { const n = new Set(prev); ids.forEach((i) => n.delete(i)); return n; });
  };
  /** Удалить одно сообщение (меню) или пачку (режим выбора): сразу «съедаем»
   *  из ленты, на сервер — через 5 с, пока можно нажать «Отменить». */
  const startDelete = (list: Message[], scope: "me" | "all") => {
    closeMenu();
    const ids = list.map((m) => m.id);
    if (!ids.length) return;
    // Если уже есть отложенное удаление — закоммитим его сразу.
    if (deleteTimerRef.current) { clearTimeout(deleteTimerRef.current); deleteTimerRef.current = null; }
    if (undoBar) commitDelete(undoBar.ids, undoBar.scope);
    eatThenHide(ids);
    setUndoBar({ ids, scope });
    pendingDeleteRef.current = { ids, scope };
    deleteTimerRef.current = setTimeout(() => {
      commitDelete(ids, scope);
      setUndoBar(null);
      deleteTimerRef.current = null;
    }, 5000);
  };
  const undoDelete = () => {
    if (deleteTimerRef.current) { clearTimeout(deleteTimerRef.current); deleteTimerRef.current = null; }
    pendingDeleteRef.current = null;
    if (undoBar) {
      const ids = undoBar.ids;
      setHiddenIds((prev) => { const n = new Set(prev); ids.forEach((i) => n.delete(i)); return n; });
      // Отменили, пока пузыри ещё «съедают», — вернуть их как были.
      const eating = ids.filter((i) => eatingIds.has(i));
      if (eating.length) {
        eating.forEach((i) => { undoneRef.current.add(i); resetDeleteAnimation(rowOf(i)); });
        setEatingIds((prev) => { const n = new Set(prev); eating.forEach((i) => n.delete(i)); return n; });
        setCollapsingIds((prev) => { const n = new Set(prev); eating.forEach((i) => n.delete(i)); return n; });
      }
    }
    setUndoBar(null);
  };
  const startEdit = (message: Message) => {
    closeMenu();
    setReplyTo(null);
    // Недописанный черновик сохраняем до того, как поле займёт текст правки.
    flushDraft();
    editingRef.current = message;
    setEditing(message);
    // Свои эмодзи возвращаются на свои места в разметке поля.
    const { markup, custom } = toMarkupWithEmoji(message.content || "", message.entities);
    customRef.current = [];
    setDraft(markup);
    customRef.current = custom;
    syncMirror();
  };
  // После правки в поле возвращается черновик этого чата, если он был.
  const cancelEdit = () => { editingRef.current = null; setEditing(null); customRef.current = []; setDraft(savedDraft(chatId)); };

  // Короткое превью цитаты для черновика и оптимистичного пузыря.
  const replyPreviewText = (m: Message): string => {
    if (m.geo_lat != null) return tr("📍 Геопозиция");
    const t = maskPreview(m.content || "", m.entities).trim();
    if (t) return t;
    if (m.sticker?.file_url) return tr("Стикер");
    if (m.video_url) return tr("Видео-сообщение");
    if (m.voice_url) return tr("Голосовое сообщение");
    if (m.file_url) return tr("Файл");
    return tr("Сообщение");
  };
  /** reply_to временного пузыря; с цитатой — там, где она уходит вместе с ответом. */
  const optimisticReply = (m: Message | null, withQuote = false): Message["reply_to"] =>
    m ? { id: m.id, sender_username: m.sender?.username || "", preview: replyPreviewText(m), ...(withQuote && m._quote ? { quote: m._quote } : {}) } : null;

  /** Стикер уходит так же, как текст: появляется в ленте сразу, с той же
   *  анимацией, а ответ сервера подменяет временное сообщение. Раньше он ждал
   *  ответа и перезагружал всю ленту — стикер возникал рывком и не по месту. */
  /** Геопозиция: как стикер — сразу в ленте, ответ сервера подменяет. */
  const [geoOpen, setGeoOpen] = useState(false);

  // Esc (lib/escape): сначала закрывается верхнее — карточка, шторка, меню,
  // панель стикеров или записи, режим выбора; потом отменяются правка и
  // ответ. Сам чат закрывает уже экран чатов (ESC_BACK).
  const escTarget = viewProfileId || profileOpen ? "profile" : viewersFor ? "viewers" : reactFor ? "react" : reportFor ? "report"
    : forwardFor ? "forward" : playlistFor ? "playlist" : addOpen ? "add" : geoOpen ? "geo" : groupOpen ? "group"
    : menuMessage ? "menu" : stickersOpen ? "stickers" : recExpanded ? "rec" : selected ? "select"
    : editing ? "edit" : replyTo ? "reply" : null;
  useEscape(active && !!escTarget, () => {
    switch (escTarget) {
      case "profile": setViewProfileId(null); setProfileOpen(false); break;
      case "viewers": setViewersFor(null); break;
      case "react": setReactFor(null); break;
      case "report": setReportFor(null); break;
      case "forward": setForwardFor(null); break;
      case "playlist": setPlaylistFor(null); break;
      case "add": setAddOpen(false); break;
      case "geo": setGeoOpen(false); break;
      case "group": setGroupOpen(false); break;
      case "menu": closeMenu(); break;
      case "stickers": setStickersOpen(false); break;
      case "rec": collapseRec(); break;
      case "select": setSelected(null); break;
      case "edit": cancelEdit(); break;
      case "reply": setReplyTo(null); break;
    }
  });
  useEffect(() => {
    if (!selected || !selected.size) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "c" && e.code !== "KeyC") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (window.getSelection()?.toString()) return;
      e.preventDefault();
      void selectionCopyRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected]);
  const sendLocation = async (fix: GeoFix) => {
    setGeoOpen(false);
    if (!chatId) return;
    const forChat = chatId;
    const reply = replyTo;
    setReplyTo(null);
    const meta = nextClientSendMeta();
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: Message = {
      id: tempId, content: null, file_url: null, file_name: null,
      sender_id: userId, sender: { id: userId } as Profile,
      created_at: meta.client_sent_at, client_id: meta.client_id, client_sent_at: meta.client_sent_at,
      geo_lat: fix.lat, geo_lng: fix.lng,
      pending: true, _key: tempId,
    };
    setMessages((prev) => [...prev, optimistic]);
    lastSendTimeRef.current = Date.now();
    setTimeout(() => scrollToBottom(true), 50);
    void playSfx("/sounds/send.mp3", { volume: 0.3 });
    try {
      await enqueueSend(forChat, async () => {
        const sent = await api.sendLocation(forChat, fix.lat, fix.lng, reply?.id, meta);
        setMessages((prev) => confirmSent(prev, tempId, sent));
      });
    } catch (e: any) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      toast.error(e?.message || tr("Не удалось отправить геопозицию"));
    }
  };

  const lastQueuedJoke = useRef(new Map<string, string>());
  const sendAction = async (action: ChatActionInfo, targetId?: string) => {
    if (!chatId) return;
    const forChat = chatId;
    // «Про себя» (solo) — адресата нет и в личке.
    const target = action.solo ? null : targetId ? (group?.participants || []).find((p) => p.id === targetId) || (peer && peer.id === targetId ? peer : null) : peer;
    const me = readCache<Profile>("user");
    const meta = nextClientSendMeta();
    const scene = sceneFor(action.slug);
    const historyKey = `last-joke:${userId}:${forChat}:${scene}`;
    if (scene) {
      // Also cover a double tap before the optimistic row has rendered.
      const queued = lastQueuedJoke.current.get(historyKey);
      const previous: string[] = [];
      // Include the latest visible action and the last confirmed one in case a send fails.
      const rows = messagesListRef.current;
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (row.action?.slug !== action.slug) continue;
        if (!row.pending || !previous.length) previous.push(row.client_id || row.id);
        if (!row.pending) break;
      }
      try {
        const saved = localStorage.getItem(historyKey);
        if (saved) previous.push(saved);
      } catch { /* storage unavailable */ }
      if (queued) previous.push(queued);
      meta.client_id = withSceneJoke(scene, meta.client_id, previous);
      lastQueuedJoke.current.set(historyKey, meta.client_id);
    }
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: Message = {
      id: tempId, content: `${action.emoji} ${action.verb}${target ? ` ${target.username}` : ""}`, file_url: null, file_name: null,
      sender_id: userId, sender: { id: userId, username: me?.username || "" } as Profile,
      created_at: meta.client_sent_at, client_id: meta.client_id, client_sent_at: meta.client_sent_at,
      action, action_target: target ? { id: target.id, username: target.username } : null, pending: true, _key: tempId,
    };
    setMessages((prev) => [...prev, optimistic]);
    lastSendTimeRef.current = Date.now();
    setTimeout(() => scrollToBottom(true), 50);
    if (scene) prepareActionSound(sceneSound(scene));
    else void playSfx("/sounds/send.mp3", { volume: 0.3 });
    try {
      await enqueueSend(forChat, async () => {
        const extra = scene ? { ...meta, [scene === "mog" ? "mog_test" : "edits_test"]: true } : meta;
        const sent = await api.sendAction(forChat, action.id, targetId, extra);
        if (scene && sent?.action?.slug === action.slug) {
          try { localStorage.setItem(historyKey, sent.client_id || sent.id); } catch { /* use chat history */ }
        }
        setMessages((prev) => confirmSent(prev, tempId, sent));
        if (scene && forChat === chatIdRef.current && target && sent?.action?.slug === action.slug) {
          const phrase = sceneCaption(action, myLang, sent.sender?.username || me?.username || tr("Кто-то"), sent.action_target?.username || target.username, sent.client_id || sent.id);
          setActionFx({ key: Date.now(), emoji: action.emoji, phrase,
            battle: { scene, outgoing: true, sender: me?.id === userId ? me : { id: userId }, target } });
        }
      });
    } catch (e: any) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      toast.error(e?.message || tr("Не удалось отправить"));
    }
  };
  /** Из панели стикеров: в личке — собеседнику, в группе — спросим кому. */
  const pickAction = (action: ChatActionInfo) => {
    setStickersOpen(false);
    if (isGroup && !action.solo) { setActionTargetPick(action); return; }
    void sendAction(action);
  };

  const sendSticker = async (sticker: { id: string; file_url: string; emoji?: string; pack?: string; pack_name?: string }, effect?: MessageEffectKind) => {
    noteStickerUsed(sticker.id); // частые — первыми в подсказках
    if (effect) setBurst({ kind: effect, sticker: sticker.file_url, key: Date.now() }); // отправитель видит эффект у себя тоже
    if (!chatId) return;
    const forChat = chatId;
    // Ответ стикером: панель ответа уходит вместе с ним (раньше стикер улетал
    // обычным сообщением, а панель ответа оставалась висеть).
    const reply = replyTo;
    setReplyTo(null);
    const meta = nextClientSendMeta();
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: Message = {
      id: tempId,
      content: null,
      file_url: null,
      file_name: null,
      sender_id: userId,
      sender: { id: userId } as Profile,
      created_at: meta.client_sent_at,
      client_id: meta.client_id,
      client_sent_at: meta.client_sent_at,
      sticker: { id: sticker.id, file_url: sticker.file_url, emoji: sticker.emoji, pack: sticker.pack, pack_name: sticker.pack_name },
      reply_to: optimisticReply(reply, true),
      pending: true,
      _key: tempId,
    };
    setMessages((prev) => [...prev, optimistic]);
    lastSendTimeRef.current = Date.now();
    setTimeout(() => scrollToBottom(true), 50);
    void playSfx("/sounds/send.mp3", { volume: 0.3 });
    try {
      await enqueueSend(forChat, async () => {
        const sent = await api.sendMessageWithSticker(forChat, sticker.id, undefined, reply?.id, effect, reply?._quote, meta);
        if (effect) applog.info(`sticker send effect=${effect} → сервер ${sent?.effect || "без эффекта"}`);
        setMessages((prev) => confirmSent(prev, tempId, sent));
      });
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      toast.error(tr("Не удалось отправить стикер"));
    }
  };

  useEffect(() => {
    // Только когда описание чата уже этого чата: при переключении с секретного
    // на группу есть кадр, где chatId новый, а chatInfo и лента — ещё старые,
    // и лента секретного чата сохранялась под id группы. Группа потом брала её
    // отсюда — «сообщения из другого чата» (баг-репорт a4fdd793).
    if (!isSecret || !chatId || chatInfo?.id !== chatId) return;
    const done = messages.filter((m) => !m.pending && belongsTo(m, chatId));
    if (done.length) secretSession.set(chatId, { messages: done, syncedAt: syncedAtRef.current, hasMore: hasMoreRef.current });
  }, [messages, isSecret, chatId, chatInfo?.id]);

  // ---- Секретные вложения: шифруем файл на устройстве, грузим шифротекст ----
  const SECRET_MAX = 50 * 1024 * 1024;
  const sendSecretFile = async (
    file: Blob, meta: Omit<SecretMedia, "key" | "iv" | "size">, caption: { t: string; e: TextEntity[]; q?: string } | null,
    replyId: string | undefined, onProgress: (p: number) => void, clientMeta?: { client_id: string; client_sent_at: string },
  ): Promise<Message> => {
    if (!skey || !chatId) throw new Error(tr("Нет ключа"));
    if (file.size > SECRET_MAX) throw new Error(tr("В секретный чат — файлы до 50 МБ"));
    const enc = await encryptFile(file);
    const up = await api.uploadFile(new File([enc.blob], "secret.bin", { type: "application/octet-stream" }), undefined, onProgress);
    const payload: SecretPayload = { t: caption?.t || "", e: caption?.e || [], m: { ...meta, key: enc.key, iv: enc.iv, size: file.size }, ...(caption?.q ? { q: caption.q } : {}) };
    return api.sendSecretMessage(chatId, await encryptPayload(skey.key, payload), replyId, { file_url: up.file_url, file_size: up.file_size }, clientMeta);
  };
  const secretKindOf = (att: Attach): SecretMedia["k"] =>
    att.mode === "photo" && att.file.type.startsWith("image/") ? "image"
      : att.mode === "video" || (att.mode === "photo" && att.file.type.startsWith("video/")) ? "video"
      : att.mode === "audio" ? "audio" : "file";
  const sendSecretAttachments = async (list: Attach[], text: string, entities: TextEntity[], reply: Message | null) => {
    // Каждое вложение — своё сообщение, без альбома: до расшифровки сервер не
    // знает, что внутри, и склеивать нечего.
    const jobs = list.map((att, i) => {
      const kind = secretKindOf(att);
      const meta = nextClientSendMeta();
      const tempId = `pending-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`;
      const name = att.file.name || (kind === "image" ? "photo.jpg" : kind === "video" ? "video.mp4" : "file");
      const local: Partial<Message> =
        kind === "image" ? { file_url: att.url, file_name: name, file_width: att.dims?.w ?? null, file_height: att.dims?.h ?? null, download_only: false }
        : kind === "video" || kind === "audio" ? { file_url: att.url, file_name: name, download_only: false }
        : { file_url: att.url, file_name: name, file_size: att.file.size, download_only: true };
      const first = i === 0;
      const optimistic: Message = {
        id: tempId, content: first ? (text || null) : null, entities: first ? entities : null,
        file_url: null, file_name: null, sender_id: userId, sender: { id: userId } as Profile,
        created_at: meta.client_sent_at, client_id: meta.client_id, client_sent_at: meta.client_sent_at,
        reply_to: first ? optimisticReply(reply, true) : null,
        pending: true, _key: tempId, _progress: 0, _ready: true, _dims: att.dims ?? null, ...local,
      } as Message;
      return { att, kind, tempId, local, name, first, optimistic, meta };
    });
    setMessages((prev) => [...prev, ...jobs.map((j) => j.optimistic)]);
    setTimeout(() => scrollToBottom(true), 50);
    for (const j of jobs) {
      try {
        const th = j.kind === "image" ? await imageThumb(j.att.url) : null;
        const sent = await sendSecretFile(j.att.file, {
          k: j.kind, mime: j.att.file.type || "application/octet-stream", name: j.name,
          w: th?.w ?? j.att.dims?.w ?? null, h: th?.h ?? j.att.dims?.h ?? null, th: th?.th ?? null,
        }, j.first ? { t: text, e: entities, q: reply?._quote } : null, j.first ? reply?.id : undefined,
        (p) => setMessages((prev) => prev.map((m) => (m.id === j.tempId ? { ...m, _progress: p } : m))), j.meta);
        blobRef.current.set(sent.id, j.local);
        setMessages((prev) => confirmSent(prev, j.tempId, sent, { ...j.local, _progress: null, _ready: true }));
      } catch (e) {
        toast.error((e as Error).message || tr("Не удалось отправить файл"));
        setMessages((prev) => prev.filter((m) => m.id !== j.tempId));
      }
    }
  };

  // Удержание «Отправить» — меню: «Без звука» (и со вложениями), «Отложить» и
  // эффекты — только для обычного текста (не правка, не вложения, не звук,
  // не секретный чат).
  const [sendFx, setSendFx] = useState<DOMRect | null>(null);
  const sendHoldRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({ timer: null, fired: false });
  const canSendFx = () => !!draftRef.current.trim() && !attachments.length && !editing && !isSecret && !selectedSound && !uploading;
  const canHoldSend = () => (!!draftRef.current.trim() || attachments.length > 0 || !!selectedSound) && !editing && !isSecret && !uploading;
  // Отложить — текст в личку, группу или «Избранное» (сервер: chat/scheduled.py).
  const canSchedule = () => canSendFx() && (!!saved || ["direct", "group", "saved"].includes(chatInfo?.kind || ""));
  const startSendHold = (el: HTMLElement) => {
    const h = sendHoldRef.current;
    h.fired = false;
    if (h.timer) clearTimeout(h.timer);
    if (!canHoldSend()) return;
    h.timer = setTimeout(() => {
      h.timer = null;
      h.fired = true;
      try { navigator.vibrate?.(10); } catch { /* нет вибрации */ }
      // Меню в центре экрана — клавиатуру сворачиваем; закроют тапом мимо —
      // вернём её (closeSendFx), выберут пункт — нет.
      const ta = textareaRef.current;
      sendFxRefocusRef.current = isTouchDevice() && !!ta && document.activeElement === ta;
      if (sendFxRefocusRef.current) ta?.blur();
      setSendFx(el.getBoundingClientRect());
    }, 450);
  };
  /** Меню закрыли тапом мимо: клавиатура была — возвращаем (касание — жест
   *  пользователя, iOS покажет её и на программный focus). */
  const sendFxRefocusRef = useRef(false);
  const closeSendFx = () => {
    setSendFx(null);
    if (sendFxRefocusRef.current) textareaRef.current?.focus();
    sendFxRefocusRef.current = false;
  };
  /** Выбрали пункт меню: клавиатура остаётся свёрнутой. */
  const pickSendFx = () => { setSendFx(null); sendFxRefocusRef.current = false; };
  /** Палец отпустили: true — это было удержание (меню открыто), отправлять не надо. */
  const endSendHold = () => {
    const h = sendHoldRef.current;
    if (h.timer) { clearTimeout(h.timer); h.timer = null; }
    const fired = h.fired;
    h.fired = false;
    return fired;
  };

  // Отложенные сообщения этого чата (мои): полоса над полем ввода и список.
  // Уходят сами в срок (сервер), в ленту приходят обычным путём.
  const [scheduled, setScheduled] = useState<ScheduledItem[]>([]);
  const [schedulePick, setSchedulePick] = useState<{ silent: boolean } | null>(null);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [moveFor, setMoveFor] = useState<ScheduledItem | null>(null);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const refreshScheduled = async (id: string) => {
    try {
      const list = await api.listScheduled(id);
      if (chatIdRef.current === id) setScheduled(list);
    } catch {
      applog.warn("scheduled: не удалось обновить список");
    }
  };
  useEffect(() => {
    setScheduled([]);
    if (!chatId || isSecret) return;
    let alive = true;
    void api.listScheduled(chatId).then((l) => { if (alive) setScheduled(l); })
      .catch(() => { if (alive) applog.warn("scheduled: список недоступен при открытии"); });
    return () => { alive = false; };
  }, [chatId, isSecret]);
  // Ближайшее уйдёт — перечитать список (сервер шлёт с шагом 10 с).
  useEffect(() => {
    if (!chatId) return;
    const next = scheduled.filter((x) => !x.error).map((x) => Date.parse(x.send_at)).sort((a, b) => a - b)[0];
    if (!next) return;
    const t = setTimeout(() => void refreshScheduled(chatId),
      Math.min(24 * 3600 * 1000, Math.max(3000, next - Date.now() + 12000)));
    return () => clearTimeout(t);
  }, [scheduled, chatId]);
  /** Отложить текст из поля ввода: уйдёт в when, поле очищаем как при отправке. */
  const scheduleSend = async (when: Date, silent: boolean) => {
    if (!chatId || scheduleBusy) return;
    const rawText = draftRef.current.trim();
    if (!rawText) { setSchedulePick(null); return; }
    const { text, entities } = parseMarkupWithEmoji(rawText, customForTrimmed());
    const reply = replyTo;
    setScheduleBusy(true);
    try {
      const item = await api.scheduleMessage({
        chat: chatId, send_at: when.toISOString(), content: text, entities,
        ...(reply?.id ? { reply_to_id: reply.id } : {}), ...(reply?._quote ? { reply_quote: reply._quote } : {}),
        ...(silent ? { silent: true } : {}),
      });
      setSchedulePick(null);
      setDraft("");
      setReplyTo(null);
      reportActivity(chatId, "stop");
      setScheduled((prev) => [...prev, item].sort((a, b) => Date.parse(a.send_at) - Date.parse(b.send_at)));
      toast.success(tr("Отправится {when}", { when: fmtWhen(when) }));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось отложить сообщение"));
    } finally {
      setScheduleBusy(false);
    }
  };
  const moveScheduled = async (item: ScheduledItem, when: Date) => {
    setScheduleBusy(true);
    try {
      const upd = await api.rescheduleMessage(item.id, when.toISOString());
      setScheduled((prev) => prev.map((x) => (x.id === item.id ? upd : x)).sort((a, b) => Date.parse(a.send_at) - Date.parse(b.send_at)));
      setMoveFor(null);
      toast.success(tr("Отправится {when}", { when: fmtWhen(when) }));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось перенести"));
    } finally {
      setScheduleBusy(false);
    }
  };
  const sendScheduledNow = async (item: ScheduledItem) => {
    try {
      await api.sendScheduledNow(item.id);
      setScheduled((prev) => prev.filter((x) => x.id !== item.id));
      syncSince();
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось отправить"));
      if (chatId) void refreshScheduled(chatId);
    }
  };
  const deleteScheduled = async (item: ScheduledItem) => {
    if (!(await confirmDialog(tr("Не отправлять это сообщение?"), { ok: tr("Удалить") }))) return;
    try {
      await api.deleteScheduled(item.id);
      setScheduled((prev) => prev.filter((x) => x.id !== item.id));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось удалить"));
    }
  };
  /** refocus: false — клавиатуру после отправки не возвращать (отправили из меню по удержанию). */
  const sendMessage = async (fx?: MessageEffectKind, opts: { silent?: boolean; refocus?: boolean } = {}) => {
    const effect = isMessageEffect(fx) ? fx : undefined;
    // «Без звука»: пуш у получателей без звука (Message.silent).
    const silent = !!opts.silent && !isSecret;
    // Звук — самостоятельное сообщение: пузырь с одним аудио-стикером,
    // который получатель может проиграть. Текст для этого не нужен.
    if (!chatId || (!draftRef.current.trim() && !attachments.length && !selectedSound)) return;

    // Режим редактирования: не создаём новое, а меняем текст существующего.
    if (editing) {
      const raw = draftRef.current.trim();
      const { text: newText, entities: newEntities } = parseMarkupWithEmoji(raw, customForTrimmed());
      const target = editing;
      if (!newText.trim()) { cancelEdit(); return; }
      editingRef.current = null;
      setEditing(null);
      setDraft(savedDraft(chatId));
      try {
        const upd = isSecret
          ? (skey ? await api.editSecretMessage(target.id, await encryptPayload(skey.key, { t: newText, e: newEntities })) : Promise.reject(new Error("no key")))
          : await api.editMessage(target.id, newText, newEntities);
        setMessages((prev) => prev.map((m) =>
          m.id === target.id ? { ...m, ...upd, content: newText, entities: newEntities, is_edited: true, _key: m._key, _dims: m._dims } : m));
      } catch {
        toast.error(tr("Не удалось изменить сообщение"));
        setEditing(target); setDraft(raw);
      }
      return;
    }

    // Разметка (**жирный**, ||спойлер||…) уходит отдельно от текста: сервер
    // хранит чистый текст и диапазоны оформления (lib/format.tsx).
    if (isSecret && (!skey || selectedSound)) {
      toast.error(!skey ? tr("Ключ этого секретного чата не на этом устройстве") : tr("Звуки в секретный чат не отправляются"));
      return;
    }
    const rawText = draftRef.current.trim();
    const { text, entities } = parseMarkupWithEmoji(rawText, customForTrimmed());
    const list = attachments;
    const sound = selectedSound;
    const reply = replyTo;

    setDraft("");
    reportActivity(chatId, "stop");
    setAttachments([]);
    setSelectedSound(null);
    setReplyTo(null);
    // Клавиатуру после отправки не прячем: фокус остаётся в поле.
    if (isTouchDevice() && opts.refocus !== false) requestAnimationFrame(() => textareaRef.current?.focus());
    lastSendTimeRef.current = Date.now();
    void playSfx("/sounds/send.mp3", { volume: 0.3 });

    // Без вложений — обычное текстовое сообщение (или один звук).
    if (!list.length) {
      const forChat = chatId;
      const meta = nextClientSendMeta();
      const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const optimistic: Message = {
        id: tempId,
        content: text || null,
        entities,
        file_url: null,
        file_name: null,
        sender_id: userId,
        sender: { id: userId } as Profile,
        created_at: meta.client_sent_at,
        client_id: meta.client_id,
        client_sent_at: meta.client_sent_at,
        sound,
        reply_to: optimisticReply(reply, true),
        pending: true,
        _key: tempId,
      };
      setMessages(prev => [...prev, optimistic]);
      setTimeout(() => scrollToBottom(true), 50);
      // Эффект — у отправителя сразу, у получателя — когда сообщение дойдёт.
      const play = effect ? textEffect(effect, text, entities) : null;
      if (play) setBurst({ ...play, key: Date.now() });
      try {
        await enqueueSend(forChat, async () => {
          // Секретный чат: на сервер уходит только шифротекст; у себя оставляем
          // открытый текст оптимистичного сообщения.
          const secretText: SecretPayload = { t: text, e: entities, ...(reply?._quote ? { q: reply._quote } : {}) };
          const sent = isSecret
            ? await api.sendSecretMessage(forChat, await encryptPayload(skey!.key, secretText), reply?.id, undefined, meta)
            : await api.sendMessage(forChat, text || null, sound?.id, reply?.id, entities,
                { ...meta, ...(reply?._quote ? { reply_quote: reply._quote } : {}), ...(effect ? { effect } : {}), ...(silent ? { silent: true } : {}) });
          if (isSecret) plainRef.current.set(sent.id, { cipher: sent.cipher, p: secretText });
          setMessages(prev => confirmSent(prev, tempId, sent, isSecret ? { content: text, entities, reply_to: optimistic.reply_to } : undefined));
        });
      } catch (error: any) {
        console.error("Error sending message:", error);
        toast.error(tr("Ошибка отправки: {error}", { error: error?.message || tr("Неизвестная ошибка") }));
        setMessages(prev => prev.filter(m => m.id !== tempId));
        setDraft(rawText);
        setSelectedSound(sound);
        setReplyTo(reply);
      }
      return;
    }

    if (isSecret) { await sendSecretAttachments(list, text, entities, reply); return; }

    // Вложения: каждое едет своим сообщением, но выбранные разом получают
    // общий album_id и показываются как одно — фото, видео и музыка вместе.
    // Больше ALBUM_MAX за раз не кладём: остальное уходит следующим
    // сообщением, иначе пузырь превращается в простыню.
    const ALBUM_MAX = 10;
    const chunks: Attach[][] = [];
    for (let i = 0; i < list.length; i += ALBUM_MAX) chunks.push(list.slice(i, i + ALBUM_MAX));
    const jobs = chunks.flatMap((chunk, ci) => {
      const albumId = chunk.length > 1 ? (crypto.randomUUID?.() || `alb-${Date.now()}-${ci}`) : null;
      return chunk.map((att, k) => {
      const i = ci * ALBUM_MAX + k;
      const first = i === 0;
      const meta = nextClientSendMeta();
      const tempId = `pending-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`;
      const optimistic: Message = {
        id: tempId,
        content: first ? (text || null) : null,
        entities: first ? entities : null,
        file_url: att.url,
        file_name: att.file.name,
        sender_id: userId,
        sender: { id: userId } as Profile,
        created_at: meta.client_sent_at,
        client_id: meta.client_id,
        client_sent_at: meta.client_sent_at,
        sound: first ? sound : null,
        download_only: att.mode === "file",
        album_id: albumId,
        reply_to: first ? optimisticReply(reply, true) : null,
        pending: true,
        _key: tempId,
        _dims: att.dims ?? null,
        // -1 — «в очереди»: вложения грузятся по одному, и второе видео в
        // альбоме стояло на «0%», пока грузилось первое, — выглядело зависшим.
        _progress: -1,
        _att: att,
        // Для «Повторить»: отправка без звука остаётся без звука.
        silent: silent || undefined,
      };
      return { tempId, att, optimistic, meta, content: first ? text : "", entities: first ? entities : undefined, soundId: first ? sound?.id : undefined, replyId: first ? reply?.id : undefined, replyQuote: first ? reply?._quote : undefined, albumId };
      });
    });

    for (const j of jobs) outbox.put(chatId, j.optimistic as any);
    // Очередь сама подмешивает свои пузыри в ленту (подписка ниже), поэтому
    // здесь — слияние по id, а не добавление: раньше пузырь попадал в ленту
    // дважды с одним ключом, и React его вовсе не показывал до перезахода.
    setMessages(prev => mergePending(prev, jobs.map(j => j.optimistic) as any));
    setTimeout(() => scrollToBottom(true), 50);

    for (const j of jobs) {
      await sendAttachment(j.tempId, j.att, { content: j.content, entities: j.entities, soundId: j.soundId, replyId: j.replyId, replyQuote: j.replyQuote, albumId: j.albumId, silent, clientId: j.meta.client_id, clientSentAt: j.meta.client_sent_at });
    }
  };

  /** Загрузка и отправка одного вложения; повтор после ошибки — та же функция. */
  const sendAttachment = async (
    tempId: string,
    att: Attach,
    opts: { content?: string; entities?: TextEntity[]; soundId?: string; replyId?: string; replyQuote?: string; albumId?: string | null; silent?: boolean; clientId?: string; clientSentAt?: string } = {},
  ) => {
    if (!chatId) return;
    // Чат запоминаем на старте: пока идёт загрузка, человек мог перейти в
    // другой — отправлять нужно туда, откуда выбирали файл.
    const forChat = chatId;
    // «В очереди», пока загрузка реально не началась: большие файлы ждут
    // общей очереди (api.uploadFile), и 0% в это время выглядел зависанием.
    outbox.patch(forChat, tempId, { _failed: false, _cancelled: false, _progress: -1 });
    setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, _failed: false, _cancelled: false, _progress: -1 } : m)));
    // Крестик у полоски отменяет загрузку (uploadCtl.cancel); «Повторить» с
    // тем же файлом продолжает большой файл с недошедшего куска.
    const signal = uploadCtl.start(tempId);
    try {
      const compress = att.mode === "video" ? "video" : undefined;
      applog.info(`attach upload start ${att.mode} ${Math.round(att.file.size / 1024)}KB`);
      const uploadResult = await api.uploadFile(att.file, compress, (p) => { if (!signal.aborted) setProgressFor(tempId, p, forChat); }, undefined, signal);
      // Отменили в последний миг — файл уже на сервере, но сообщение не шлём.
      if (signal.aborted) throw Object.assign(new Error("cancelled"), { cancelled: true });
      applog.info(`attach upload ok ${att.mode} → ${uploadResult.file_url ? "url" : "no url"}`);
      setProgressFor(tempId, 100, forChat);
      // Свою картинку рисуем из локального файла и после подтверждения —
      // сервер нужен только собеседнику.
      if (att.url && uploadResult.file_url) localImagesRef.current.set(uploadResult.file_url, att.url);
      const clientMeta = opts.clientId && opts.clientSentAt
        ? { client_id: opts.clientId, client_sent_at: opts.clientSentAt }
        : nextClientSendMeta();
      const sent = await api.sendMessageWithFile(forChat, {
        file_url: uploadResult.file_url,
        file_name: uploadResult.file_name,
        file_size: uploadResult.file_size,
        width: uploadResult.width ?? att.dims?.w,
        height: uploadResult.height ?? att.dims?.h,
        poster_url: uploadResult.poster_url ?? null,
        file_preview: uploadResult.preview ?? null,
        album_id: opts.albumId ?? null,
        entities: opts.entities,
      }, opts.content || undefined, opts.soundId, opts.replyId, att.mode === "file",
        { ...clientMeta, ...(opts.replyQuote ? { reply_quote: opts.replyQuote } : {}), ...(opts.silent ? { silent: true } : {}) });
      // Подменяем временное сообщение настоящим, сохранив ключ рендера и
      // размеры — DOM не перемонтируется, картинка не мигает. Если
      // синхронизация уже принесла это сообщение по сокету/опросу — просто
      // убираем временный пузырь, чтобы не было дубля.
      outbox.drop(forChat, tempId);
      setMessages(prev => confirmSent(prev, tempId, sent, { _dims: att.dims ?? null, _progress: null, _att: undefined }));
    } catch (error: any) {
      const stopped = isUploadCancelled(error);
      if (stopped) applog.info(`attach upload отменена ${att.mode}`);
      else {
        console.error("Error sending attachment:", error);
        // Пузырь остаётся с «Повторить» — выбранный файл не теряется.
        toast.error(tr("Не удалось отправить — нажми «Повторить»"));
      }
      outbox.patch(forChat, tempId, { _failed: true, _cancelled: stopped, _progress: null });
      setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, _failed: true, _cancelled: stopped, _progress: null } : m)));
    } finally {
      uploadCtl.done(tempId, signal);
    }
  };

  // Открыли чат, где что-то ещё грузится (начали и ушли) — показываем эти
  // пузыри с прогрессом и дальше следим за ними. Файлы в очереди живут, пока
  // приложение открыто.
  useEffect(() => {
    if (!chatId) return;
    const sync = () => setMessages(prev => mergePending(prev, outbox.forChat(chatId) as any));
    sync();
    return outbox.subscribe((changed) => { if (changed === chatId) sync(); });
  }, [chatId]);

  const startLongPress = (message: Message) => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    longPressRef.current = setTimeout(() => {
      // Клавиатура закрывает нижнюю половину экрана, и меню сообщения
      // («Ответить», «Редактировать», «Переслать») оказывалось за ней.
      hideKeyboard();
      recHaptic(false);
      setMenuPos(null);
      setMenuMessage(message);
    }, 450);
  };

  const cancelLongPress = () => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    longPressRef.current = null;
  };

  const searchPeople = async (query: string) => {
    setAddQuery(query);
    if (!query.trim()) {
      setAddResults([]);
      return;
    }
    try {
      const found = await api.searchUsers(query);
      setAddResults(Array.isArray(found) ? found : []);
    } catch {
      setAddResults([]);
    }
  };

  const addParticipant = async (person: Profile) => {
    if (!chatId || adding) return;
    setAdding(true);
    try {
      await api.addChatParticipants(chatId, [person.id]);
      toast.success(tr("{name} в чате", { name: person.username }));
      setAddOpen(false);
      setAddQuery("");
      setAddResults([]);
    } catch {
      toast.error(tr("Не удалось добавить"));
    } finally {
      setAdding(false);
    }
  };

  const copyText = async (raw: string | null | undefined) => {
    const text = raw?.trim();
    if (!text) return;
    try {
      await writeClipboard(text);
      toast.success(tr("Скопировано"));
    } catch {
      toast.error(tr("Не удалось скопировать"));
    }
    closeMenu();
  };
  const copyMessage = (message: Message) => copyText(message.content);
  /** Цитировать выделенный кусок: ответ на сообщение с этой цитатой. */
  const quoteFragment = (m: Message, fragment: string) => {
    setSelectFor(null);
    setReplyTo({ ...m, _quote: fragment.slice(0, 1000) });
    textareaRef.current?.focus();
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  // Отправка готовой записи (голос/видео) на сервер.
  // Расшифровка голосового: ставим pending сразу, сервер вернёт то же; текст
  // приедет через sync по updated_at (опрос раз в 3 с) — отдельно ждать не надо.
  // Длиннее минуты не расшифровываем (сервер тоже откажет): кнопка остаётся,
  // по нажатию — объяснение, почему нет.
  const transcribeTooLong = (m: Message) => (m.voice_duration || m.video_duration || 0) > VOICE_TRANSCRIBE_MAX
    && !(m.transcript_status === "done" && m.voice_transcript);
  const transcribeVoice = async (m: Message) => {
    if (transcribeTooLong(m)) { toast(tr("Сообщение слишком длинное для расшифровки")); return; }
    setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, transcript_status: "pending" } : x)));
    try {
      const upd = await api.transcribeVoice(m.id);
      setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, ...upd, _key: x._key, _dims: x._dims } : x)));
    } catch {
      setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, transcript_status: "error" } : x)));
      toast.error(tr("Не удалось расшифровать"));
    }
  };

  // Перевод голосового по запросу: расшифровка есть — переводим её сразу; нет —
  // сервер расшифрует и переведёт, текст и перевод приедут через sync.
  const translateVoice = async (m: Message) => {
    closeMenu();
    if (transcribeTooLong(m)) { toast(tr("Сообщение слишком длинное для расшифровки")); return; }
    toggleTranscript(m.id, true);
    setShowOrig((s) => { const k = `t:${m.id}`; if (!s.has(k)) return s; const n = new Set(s); n.delete(k); return n; });
    const ready = m.transcript_status === "done" && !!m.voice_transcript;
    if (!ready) setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, transcript_status: "pending" } : x)));
    try {
      const upd = await api.translateMessage(m.id, myLang);
      setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, ...upd, _key: x._key, _dims: x._dims } : x)));
      if (!ready) toast(tr("Расшифровываю и перевожу…"));
    } catch (e: any) {
      if (!ready) setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, transcript_status: m.transcript_status } : x)));
      toast.error(e?.message || tr("Не удалось перевести"));
    }
  };

  // Окно из пула снова на экране — догоняем ленту и отмечаем прочитанным то,
  // что пришло, пока оно было скрыто.
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const became = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!became || !chatId) return;
    const id = chatId;
    void syncSince(id).then(() => { if (pinnedRef.current) goBottom(false); });
    setTimeout(() => logTail("reshow"), 1500);
    setTimeout(() => checkBlank("late"), 4000);
    const t = setTimeout(() => { api.markChatAsRead(id).catch(() => {}); }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  // Вернулись в приложение (на компьютере — в окно) с открытой перепиской —
  // то, что на экране, прочитано: пока его не было, syncSince отметку не ставил.
  useEffect(() => onScreenChange(() => {
    if (!appOnScreen() || !chatId || !activeRef.current) return;
    const id = chatId;
    clearTimeout(markReadTimerRef.current);
    markReadTimerRef.current = setTimeout(() => { api.markChatAsRead(id).catch(() => {}); }, 600);
  }), [chatId]);

  // Собеседник прочитал (событие «read» из Chat.tsx): свои сообщения до
  // этого момента получают вторую галочку без перезагрузки ленты.
  useEffect(() => {
    const onRead = (e: Event) => {
      const d = (e as CustomEvent<{ chat_id: string; reader_id: string; read_at: string }>).detail;
      if (!d || d.chat_id !== chatId || d.reader_id === userId) return;
      const upTo = Date.parse(d.read_at) || Date.now();
      setMessages((prev) => prev.map((m) => (
        m.sender?.id === userId && !m.pending && !readByOthers(m) && (Date.parse(m.created_at) || 0) <= upTo
          ? { ...m, read_by: [...(m.read_by || []), { id: d.reader_id, read_at: d.read_at }] }
          : m)));
    };
    window.addEventListener("hyax:read", onRead);
    return () => window.removeEventListener("hyax:read", onRead);
  }, [chatId, userId]);

  // Реакция от собеседника: своё «mine» считаем сами — в событии приходят
  // те, кто поставил, а не персональная сводка на каждого.
  type ReactionEvt = NonNullable<ChatWindowProps["reactionEvent"]>;
  const applyReactionEvent = (ev: ReactionEvt) => {
    if (ev.chat_id !== chatId) return;
    setMessages((prev) => prev.map((m) => (m.id === ev.message_id
      ? { ...m, reactions: ev.reactions.map((r) => ({ emoji: r.emoji, key: r.key, custom: r.custom, count: r.count, mine: (r.users || []).includes(userId) })) }
      : m)));
  };
  useEffect(() => {
    if (reactionEvent) applyReactionEvent(reactionEvent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reactionEvent?.at, chatId, userId]);
  // И событием hyax:reaction из pages/Chat.tsx — только окну этого чата.
  useEffect(() => {
    const on = (e: Event) => applyReactionEvent((e as CustomEvent<ReactionEvt>).detail);
    window.addEventListener("hyax:reaction", on);
    return () => window.removeEventListener("hyax:reaction", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, userId]);

  /** Нажатие на кнопку бота: сигнал уходит ему, в историю ничего не пишем. */
  const pressButton = async (message: Message, data: string) => {
    const key = `${message.id}:${data}`;
    if (pressing) return;
    setPressing(key);
    try {
      const r = await api.pressButton(message.id, data);
      // Наши боты отвечают сразу: правка сообщения, подсказка, переход.
      if (r?.message?.id) setMessages((prev) => prev.map((m) => (m.id === r.message.id ? { ...m, ...r.message } : m)));
      if (r?.toast) (r.toast_kind === "error" ? toast.error : toast.success)(r.toast);
      if (r?.open && r.open.startsWith("/")) navigate(r.open);
    } catch (e: any) {
      toast.error(e?.message || tr("Кнопка не сработала"));
    } finally {
      setPressing(null);
    }
  };

  /** Поставить или снять реакцию. Логика общая с каналами (Reactions.tsx). */
  const toggleReaction = (message: Message, key: string, pick?: ReactionPick) => {
    setReactFor(null);
    const before = messages.find((m) => m.id === message.id)?.reactions;
    const set = (rows: ReactionSummary[] | undefined) =>
      setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, reactions: rows } : m)));
    set(applyReaction(before, key, pick));
    void sendReaction(message.id, key, set, () => set(before));
  };

  const processRecording = async (result: VoiceRecording | null) => {
    if (!result || !chatId) return;
    // Пузырь с записью появляется сразу, из локального blob, с прогрессом
    // загрузки — как у текста и файлов. Раньше до ответа сервера в ленте
    // ничего не было, и голосовое выглядело неотправленным.
    const meta = nextClientSendMeta();
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const localUrl = URL.createObjectURL(result.file);
    const mirror = result.mirror ?? facing === "user";
    const shape = noteShapeRef.current;
    // Ответ голосовым или кружком: цитата из панели ответа уходит вместе с
    // записью — раньше она просто терялась, и запись улетала обычным сообщением.
    const reply = replyTo;
    setReplyTo(null);
    const recPayload = { ...result, mirror, shape, replyToId: reply?.id, replyQuote: reply?._quote, clientId: meta.client_id, clientSentAt: meta.client_sent_at };
    const optimistic: Message = {
      id: tempId,
      content: null,
      file_url: null,
      file_name: null,
      sender_id: userId,
      sender: { id: userId } as Profile,
      created_at: meta.client_sent_at,
      client_id: meta.client_id,
      client_sent_at: meta.client_sent_at,
      ...(result.kind === "video"
        ? { video_url: localUrl, video_duration: result.seconds, video_mirror: mirror, video_flip: shape === "down", video_parallelogram: shape === "parallelogram" }
        : { voice_url: localUrl, voice_duration: result.seconds }),
      reply_to: optimisticReply(reply, true),
      pending: true,
      _key: tempId,
      _progress: 0,
      _rec: recPayload,
    };
    setMessages(prev => [...prev, optimistic]);
    lastSendTimeRef.current = Date.now();
    setTimeout(() => scrollToBottom(true), 50);
    void playSfx("/sounds/send.mp3", { volume: 0.3 });
    // Ответ — и в первую отправку (раньше только в повтор после ошибки: в ленте
    // запись была ответом, а с сервера приходила обычной).
    await sendRecording(tempId, recPayload);
  };

  /** Отправка записи из пузыря tempId; повтор после ошибки — та же функция. */
  const sendRecording = async (tempId: string, result: VoiceRecording & { mirror: boolean; shape?: VideoNoteShape; replyToId?: string; replyQuote?: string; clientId?: string; clientSentAt?: string }) => {
    if (!chatId) return;
    const forChat = chatId;
    setUploading(true);
    const isVideo = result.kind === "video";
    const mirror = result.mirror;
    const clientMeta = result.clientId && result.clientSentAt
      ? { client_id: result.clientId, client_sent_at: result.clientSentAt }
      : nextClientSendMeta();
    setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, _failed: false, _progress: 0 } : m)));
    try {
      let sent: Message;
      if (isSecret) {
        // Кружок: первый кадр в описание — постер у получателя вместо чёрного треугольника.
        const th = isVideo ? await videoThumb(result.file) : null;
        sent = await sendSecretFile(result.file, {
          k: isVideo ? "round" : "voice", mime: result.file.type || (isVideo ? "video/mp4" : "audio/webm"),
          name: isVideo ? "round.mp4" : "voice", dur: result.seconds, mi: mirror, fl: result.shape === "down", pg: result.shape === "parallelogram", th: th || undefined,
        }, result.replyQuote ? { t: "", e: [], q: result.replyQuote } : null, result.replyToId, (p) => setProgressFor(tempId, p), clientMeta);
        setMessages(prev => {
          const local = prev.find((m) => m.id === tempId);
          const keep: Partial<Message> = isVideo
            ? { video_url: local?.video_url, video_duration: local?.video_duration, video_mirror: local?.video_mirror, video_flip: local?.video_flip, video_parallelogram: local?.video_parallelogram, file_url: null }
            : { voice_url: local?.voice_url, voice_duration: local?.voice_duration, file_url: null };
          blobRef.current.set(sent.id, keep);
          return confirmSent(prev, tempId, sent, { ...keep, content: "", _progress: null, _ready: true });
        });
        return;
      }
      if (isVideo) {
        applog.info(`recording upload start video ${Math.round(result.file.size / 1024)}KB`);
        const uploaded = await api.uploadFile(result.file, "note", (p) => setProgressFor(tempId, p));
        applog.info("recording upload ok video");
        setProgressFor(tempId, 100);
        // Фронтальная камера снимается в зеркальном (селфи) виде — помечаем,
        // чтобы воспроизведение в чате отразилось так же. Сам файл не меняем.
        sent = await api.sendMessageWithVideo(forChat, uploaded.file_url, result.seconds, mirror, result.replyToId, result.shape ?? "up",
          { ...clientMeta, ...(uploaded.poster_url ? { poster_url: uploaded.poster_url } : {}), ...(result.replyToId && result.replyQuote ? { reply_quote: result.replyQuote } : {}) });
      } else {
        const uploaded = await api.uploadVoice(result.file, (p) => setProgressFor(tempId, p));
        setProgressFor(tempId, 100);
        sent = await api.sendMessageWithVoice(forChat, uploaded.file_url, result.seconds, result.replyToId, result.replyQuote, clientMeta);
      }
      setMessages(prev => confirmSent(prev, tempId, sent, { _progress: null }));
    } catch {
      // Пузырь и запись остаются — можно повторить, когда сеть вернётся.
      toast.error(tr("Не удалось отправить — нажми «Повторить»"));
      setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, _failed: true, _progress: null } : m)));
    } finally {
      setUploading(false);
    }
  };

  const discardFailed = (m: Message) => {
    if (chatId) outbox.drop(chatId, m.id);
    setMessages(prev => prev.filter(x => x.id !== m.id));
    const u = m.video_url || m.voice_url || m.file_url;
    if (u && u.startsWith("blob:")) URL.revokeObjectURL(u);
  };

  // Ключевое: устройство (микрофон/камеру) захватываем ТОЛЬКО когда кнопку
  // реально удержали дольше порога. Короткий тап переключает режим и к
  // getUserMedia вообще не обращается — раньше тап каждый раз захватывал и тут
  // же отпускал устройство, отсюда лаги и случайное «нет доступа».
  const HOLD_MS = 220;
  /** Тактильный отклик записи: лёгкий — «держу, включаю», средний — «пишу». */
  const recHaptic = (heavy: boolean) => {
    if (!Capacitor.isNativePlatform()) return;
    import("@capacitor/haptics")
      .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: heavy ? ImpactStyle.Medium : ImpactStyle.Light }))
      .catch(() => {});
  };
  /** Запустить запись нужного вида (по таймеру удержания или кнопкой «без рук»). */
  const startNow = async (kind: ComposerMode) => {
    startingRef.current = true;
    setRecPhase("starting");
    recHaptic(false);
    const ok = await startRec(kind as RecordKind, facing, (auto) => {
      // Предел вышел (голосовое — 1,5 минуты, треугольник — минута), запись
      // остановилась сама — отправляем, что есть.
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
      // Закрепили, пока включался микрофон, — снимаем закрепление.
      recLockedRef.current = false; setRecLocked(false); lockGestureRef.current = false; setLockProgress(0);
      setRecPhase("idle");
      const errName = getRecErrorName();
      const denied = errName === "NotAllowedError" || errName === "SecurityError" || errName === "PermissionDeniedError";
      toast.error(
        denied
          ? (kind === "video" ? tr("Нет доступа к камере") : tr("Нет доступа к микрофону"))
          : (kind === "video" ? tr("Не удалось включить камеру — попробуйте ещё раз") : tr("Не удалось включить микрофон — попробуйте ещё раз")),
      );
      return;
    }
    startedRef.current = true;
    // Запись пошла — чужое голосовое на паузу, иначе оно попадёт в микрофон.
    pauseVoicePlayback();
    // Палец отпустили ещё во время инициализации устройства — завершаем
    // запись сразу, как только она стартовала.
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

  /** «Без рук»: голосовое пишется сразу закреплённым, отправка — тапом по кнопке. */
  const startHandsFree = async () => {
    if (uploading || recLockedRef.current || startingRef.current || startedRef.current) return;
    activeKindRef.current = "audio"; pressFromPanelRef.current = true; setRecordKind("audio");
    stopRequestedRef.current = false;
    cancelArmedRef.current = false; setCancelArmed(false);
    recLockedRef.current = true; setRecLocked(true); lockGestureRef.current = false; setLockProgress(1);
    await startNow("audio");
    if (!startedRef.current) { recLockedRef.current = false; setRecLocked(false); setLockProgress(0); }
  };

  const beginRecording = (e: React.PointerEvent, kind: ComposerMode = "audio", fromPanel = false) => {
    if (uploading) return;
    if (recLockedRef.current) { setRecPressed(true); return; } // тап по закреплённой — отправка на pointerup
    activeKindRef.current = kind;
    pressFromPanelRef.current = fromPanel;
    if (kind !== recordKind) setRecordKind(kind);
    pressStartedAtRef.current = Date.now();
    setRecPressed(true);
    // Забираем указатель себе: иначе движение пальца уходит странице как
    // прокрутка, событие обрывается, и жест отмены не срабатывает.
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    holdStartRef.current = { x: e.clientX, y: e.clientY };
    cancelArmedRef.current = false;
    setCancelArmed(false);
    startedRef.current = false;
    stopRequestedRef.current = false;

    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    // Р.Ё.В: держим — у собеседника вибрирует. Ни микрофон, ни камера не
    // нужны, поэтому отдельная короткая ветка.
    if (kind === "rov") {
      holdTimerRef.current = setTimeout(() => {
        startedRef.current = true;
        setRoving(true);
        onRov?.(true);
      }, HOLD_MS);
      return;
    }
    holdTimerRef.current = setTimeout(() => { void startNow(kind); }, HOLD_MS);
  };

  const moveRecording = (e: React.PointerEvent) => {
    const from = holdStartRef.current;
    if (!from || recLockedRef.current) return;
    // Влево — отмена, вверх — закрепить (палец можно отпустить), как в Telegram.
    // Закрепить можно и пока микрофон включается (startingRef: с AirPods —
    // до нескольких секунд): раньше жест тогда не срабатывал, отпущенный палец
    // считался концом записи, и она сбрасывалась. Запись начнётся закреплённой.
    const up = from.y - e.clientY;
    const live = (startedRef.current || startingRef.current) && activeKindRef.current !== "rov";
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

  /** Закреплённая запись: отправить (тап по кнопке) или отменить (крестик). */
  const finishLocked = async (cancel: boolean) => {
    if (!recLockedRef.current) return;
    recLockedRef.current = false; setRecLocked(false); lockGestureRef.current = false;
    setLockProgress(0);
    // Микрофон ещё включается — завершим сразу после старта (как отпущенный палец).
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
    // Закреплено: палец после свайпа вверх отпускаем — запись продолжается;
    // следующий тап по кнопке — отправка.
    if (recLockedRef.current) {
      holdStartRef.current = null;
      if (lockGestureRef.current) { lockGestureRef.current = false; return; }
      if (!forceCancel) await finishLocked(false);
      return;
    }
    setLockProgress(0);
    const cancel = forceCancel || cancelArmedRef.current;
    holdStartRef.current = null;

    // Устройство ещё захватывается — попросим завершить сразу после старта.
    if (startingRef.current && !startedRef.current) {
      stopRequestedRef.current = true;
      if (forceCancel) cancelArmedRef.current = true;
      setRecPhase("finishing");
      return;
    }

    // Р.Ё.В: отпустили — вибрация у собеседника гаснет.
    if (activeKindRef.current === "rov") {
      cancelArmedRef.current = false;
      setCancelArmed(false);
      if (startedRef.current) {
        startedRef.current = false;
        setRoving(false);
        onRov?.(false);
      } else if (!forceCancel) {
        // Одиночный тап — один виброотклик у собеседника: «нажал и отпустил»
        // (приёмник на первый сигнал даёт тычок, lib/rov.ts). Удержание —
        // по-прежнему нарастающая вибрация.
        onRov?.(true);
        setTimeout(() => onRov?.(false), 80);
        recHaptic(false);
      }
      return;
    }

    // Запись так и не началась → это был тап: по основной кнопке — раскрыть
    // панель записи, по кнопке панели — подсказать, что её надо держать.
    if (!startedRef.current) {
      cancelArmedRef.current = false;
      setCancelArmed(false);
      if (!forceCancel) {
        if (pressFromPanelRef.current) toast(tr("Удерживайте кнопку"));
        // Раскрылась панель (голосовое, треугольник, Р.Ё.В.) — лёгкий толчок.
        else { hideKeyboard(); setRecExpanded(true); recHaptic(false); }
      }
      return;
    }

    startedRef.current = false;
    cancelArmedRef.current = false;
    setCancelArmed(false);
    // Плашка сразу говорит «готовлю», пока iOS дописывает файл: иначе после
    // отпускания секунду-другую ничего не менялось.
    if (!cancel) setRecPhase("finishing");
    const result = await stopRec(cancel);
    setRecPhase("idle");
    if (!cancel) recHaptic(false);
    await processRecording(result);
    collapseRec();
  };

  /** Порядок выезда кнопок панели: r — номер справа (0 — ближняя к кнопке
   *  записи). Выезжают по очереди справа налево, уезжают — слева направо. */
  const recN = onRov && !saved ? 4 : 3;
  const recItemStyle = (r: number) => ({
    "--rec-dx": `${r * 64}px`,
    "--rec-delay": `${r * 35}ms`,
    "--rec-delay-out": `${(recN - 1 - r) * 20}ms`,
  } as React.CSSProperties);

  /** Кнопка записи нужного вида: держать — запись (Р.Ё.В. — вибрация), у
   *  основной кнопки тап раскрывает панель. */
  const recButton = (kind: ComposerMode, main = false) => {
    const mine = recordKind === kind;
    const busy = mine && (recording || roving || recPhase !== "idle");
    return (
      <button
        type="button"
        onPointerDown={(e) => beginRecording(e, kind, !main)}
        onPointerMove={moveRecording}
        onPointerUp={() => finishRecording()}
        onPointerCancel={() => finishRecording(true)}
        disabled={uploading || ((recording || recLocked || recPhase !== "idle") && !mine)}
        style={{ touchAction: "none" }}
        className={cn(
          "ui-compose-btn h-11 w-11 shrink-0 rounded-md flex items-center justify-center transition-[color,background-color,transform] duration-150 disabled:opacity-50",
          // Вдавливается сразу на касание — до того, как проснётся микрофон.
          recPressed && mine && "scale-90",
          busy ? "bg-foreground text-background" : "bg-primary md:bg-primary-deep text-primary-foreground"
        )}
        aria-label={kind === "video" ? tr("Записать треугольник") : kind === "rov" ? tr("Держать — вибрация собеседнику") : tr("Записать голосовое")}
        title={main ? tr("Голосовое: держите — запись, тап — треугольник и Р.Ё.В.")
          : kind === "video" ? tr("Треугольник: держите — запись")
          : kind === "rov" ? tr("Р.Ё.В.: тап — один толчок, держите — вибрация нарастает")
          : tr("Голосовое: держите — запись")}
      >
        {uploading && main ? <Loader2 className="w-5 h-5 animate-spin" />
          : recLocked && mine ? (mintM ? <MintIcon name="send" size={[10, 18]} className="ml-[2px]" /> : <Send className="w-5 h-5" />)
          : kind === "video" ? (mintM ? <MintIcon name="camera" size={[22, 17]} /> : <Video className="w-5 h-5" />)
          : kind === "rov" ? (mintM ? <MintIcon name="rev" size={21} className={cn(roving && "animate-pulse")} /> : <Vibrate className={cn("w-5 h-5", roving && "animate-pulse")} />)
          : mintM ? <MintIcon name="mic" size={[16, 23]} /> : <Mic className="w-5 h-5" />}
      </button>
    );
  };

  // Объектные URL живут до конца сессии страницы — освобождаем при уходе
  // из чата, чтобы память не копилась от фотографий.
  useEffect(() => {
    const map = localImagesRef.current;
    return () => {
      map.forEach((url) => URL.revokeObjectURL(url));
      map.clear();
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      // Ушли из чата, пока шли 5 секунд на «Отменить», — удаляем сразу, иначе
      // сообщение возвращалось при следующем входе.
      if (deleteTimerRef.current) {
        clearTimeout(deleteTimerRef.current);
        deleteTimerRef.current = null;
        const pd = pendingDeleteRef.current;
        pendingDeleteRef.current = null;
        if (pd) {
          removeMessages(pd.ids, pd.scope);
          // И из кэша ленты — иначе при следующем входе они показались бы снова.
          const cid = chatIdRef.current;
          const gone = new Set(pd.ids);
          if (cid) {
            void readMessages(cid).then((c) => c && writeMessages(cid, c.messages.filter((m: { id: string }) => !gone.has(m.id)), c.syncedAt, c.hasMore));
            void deleteFromHistory(cid, gone);
          }
        }
      }
      soundStopRef.current?.();
    };
  }, []);

  // Функция для форматирования времени
  // Через кэш форматтеров (lib/timeFormat): toLocaleTimeString на каждую строку
  // был самой дорогой функцией приложения в профиле открытия чата.
  const formatTime = (dateString: string) => timeOf(dateString, dateLocale());

  // Функция для проверки, нужно ли показывать дату между сообщениями
  const shouldShowDate = (currentMsg: Message, previousMsg: Message | null) => {
    if (!previousMsg) return true;
    return dayKey(currentMsg.created_at) !== dayKey(previousMsg.created_at);
  };


  // Функция для сохранения файла локально (для Electron)
  /** Сохранить вложение: на телефоне — системное окно с «Сохранить в Файлы». */
  const handleSaveFile = (fileUrl: string, fileName: string) => saveFileToDevice(fileUrl, fileName);
  /** Запустить голосовое в общем плеере — с него и дальше по ленте (от старых
   *  к новым), с нужной секунды. Удалённые и ещё не отправленные пропускаем. */
  const playVoiceFrom = (id: string, at?: number) => {
    const list = messagesListRef.current;
    const i = list.findIndex((m) => m.id === id);
    if (i < 0) return;
    const queue: Track[] = list.slice(i)
      .filter((m) => m.voice_url && !m.pending && !(m as { deleted_for_all?: boolean }).deleted_for_all)
      .map((m) => ({
        id: m.id,
        raw: m.voice_url!,
        title: tr("Голосовое сообщение"),
        artist: m.sender?.username || undefined,
        source: "message",
        kind: "voice",
        rate: voiceRate,
        duration: m.voice_duration || undefined,
        chatId,
      }));
    if (queue.length) void playQueue(queue, 0, { at });
  };

  // Функция для форматирования даты
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === today.toDateString()) {
      return tr("Сегодня");
    } else if (date.toDateString() === yesterday.toDateString()) {
      return tr("Вчера");
    } else {
      // Год — только у прошлых лет: «2 октября», но «2 октября 2025 г.» (макет).
      return dateOf(dateString, dateLocale(), {
        day: "numeric",
        month: "long",
        ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" as const } : {}),
      });
    }
  };

  if (!chatId) {
    return (
      <div className="flex-1 flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="w-20 h-20 bg-gradient-primary rounded-3xl mx-auto mb-4 flex items-center justify-center shadow-glow">
            <Send className="w-10 h-10 text-primary-foreground" />
          </div>
          <h3 className="text-xl font-semibold mb-2">{tr("Выберите чат")}</h3>
          <p className="text-muted-foreground">
            {tr("Выберите существующий чат или создайте новый")}
          </p>
        </div>
      </div>
    );
  }

  // Музыка сообщения: у альбома — все его аудио (меню открывается на первом
  // сообщении альбома, остальные файлы — соседние сообщения с тем же album_id).
  const pickOf = (x: Message): PickTrack => ({ key: x.id, message: x.id, title: fileTitle(x.file_name) });
  const audioOf = (m: Message): PickTrack[] =>
    (m.album_id ? messages.filter((x) => x.album_id === m.album_id && !x.voice_url && !x.video_url && !x.sticker?.file_url) : [m])
      .filter((x) => !x.pending && isAudioFile(x.file_name, x.file_url))
      .map(pickOf);
  // Кнопки «в плейлист» у трека: не у шифрованных (сервер файл не прочтёт) и не у неотправленных.
  const addAudio = (list: Message[]) => {
    const ok = list.filter((x) => !x.pending);
    return isSecret || !ok.length ? undefined : () => setPlaylistFor(ok.map(pickOf));
  };
  const menuAudio = menuMessage && !isSecret ? audioOf(menuMessage) : [];

  // Пункты меню сообщения — общий список для шторки и компактного меню.
  // Порядок — как в Telegram; «Реакция» только в меню у курсора (на
  // телефоне реакции — рядом над пузырём), «Выбрать» — отделено внизу.
  const menuItems = menuMessage
    ? [
        { label: tr("Реакция"), icon: <Smile className="w-5 h-5" />, show: !menuMessage.pending && !!menuPos, onClick: () => { const m = menuMessage; closeMenu(); setReactFor(m); } },
        { label: tr("Ответить"), icon: <Reply className="w-5 h-5" />, show: true, onClick: () => {
          setReplyTo(menuMessage); closeMenu();
          // Фокус в поле ввода — сразу, в том же касании: iOS открывает
          // клавиатуру только из обработчика жеста; кадром позже — на случай,
          // если поле перерисовалось вместе с плашкой ответа.
          textareaRef.current?.focus();
          requestAnimationFrame(() => textareaRef.current?.focus());
        } },
        { label: tr("Действие…"), icon: <Sparkles className="w-5 h-5" />, show: !!menuMessage.sender?.id && menuMessage.sender.id !== userId && !saved && !isSecret && !menuMessage.pending, onClick: () => { setActionFor({ id: menuMessage.sender!.id, username: menuMessage.sender!.username || "" }); closeMenu(); } },
        { label: tr("Скопировать"), icon: <Copy className="w-5 h-5" />, show: !!menuMessage.content?.trim(), onClick: () => copyMessage(menuMessage) },
        { label: tr("Скопировать перевод"), icon: <Copy className="w-5 h-5" />,
          show: !!menuMessage.translations?.[myLang] && menuMessage.translations[myLang] !== menuMessage.content,
          onClick: () => copyText(menuMessage.translations?.[myLang]) },
        // Выделить кусок текста — скопировать или процитировать в ответе.
        { label: tr("Выделить текст"), icon: <TextSelect className="w-5 h-5" />, show: !!menuMessage.content?.trim(),
          onClick: () => { const m = menuMessage; closeMenu(); setSelectFor(m); } },
        { label: menuMessage.translations?.[myLang] ? (showOrig.has(menuMessage.id) ? tr("Показать перевод") : tr("Показать оригинал")) : tr("Перевести"), icon: <Languages className="w-5 h-5" />,
          show: !isSecret && !!menuMessage.content?.trim() && !menuMessage.pending,
          onClick: () => {
            const m = menuMessage;
            if (m.translations?.[myLang]) { closeMenu(); setShowOrig((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; }); }
            else void translateOne(m);
          } },
        // Голосовое: перевод расшифровки — на случай, если автоперевод не сработал.
        { label: menuMessage.transcript_translations?.[myLang] ? (showOrig.has(`t:${menuMessage.id}`) ? tr("Показать перевод") : tr("Показать оригинал")) : tr("Перевести"), icon: <Languages className="w-5 h-5" />,
          show: !isSecret && !!menuMessage.voice_url && !menuMessage.content?.trim() && !menuMessage.pending,
          onClick: () => {
            const m = menuMessage;
            if (m.transcript_translations?.[myLang]) { toggleTranscript(m.id, true); closeMenu(); setShowOrig((s) => { const k = `t:${m.id}`; const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; }); }
            else void translateVoice(m);
          } },
        { label: pinned?.id === menuMessage.id ? tr("Открепить") : tr("Закрепить"), icon: <Pin className="w-5 h-5" />, show: !menuMessage.pending, onClick: () => togglePin(menuMessage, pinned?.id !== menuMessage.id) },
        { label: tr("Переслать"), icon: <Forward className="w-5 h-5" />, show: !menuMessage.pending && !isSecret, onClick: () => { setForwardFor(albumOf(menuMessage).filter((x) => !x.pending)); closeMenu(); } },
        // Видео — сохранить на устройство (как файл); в секретном чате файл зашифрован — там нет.
        { label: tr("Скачать видео"), icon: <Download className="w-5 h-5" />,
          show: !menuMessage.pending && !isSecret && (!!menuMessage.video_url || (!!menuMessage.file_url && isVideoFile(menuMessage.file_name, menuMessage.file_url))),
          onClick: () => {
            const m = menuMessage;
            closeMenu();
            const raw = (m.file_url && isVideoFile(m.file_name, m.file_url) ? m.file_url : m.video_url) as string;
            const name = m.file_url && isVideoFile(m.file_name, m.file_url) && m.file_name ? m.file_name : `video-${m.id.slice(0, 8)}.mp4`;
            resolveMediaUrl(raw).then((u) => handleSaveFile(u, name)).catch(() => toast.error(tr("Не удалось скачать файл")));
          } },
        { label: tr("Редактировать"), icon: <Pencil className="w-5 h-5" />, show: menuMessage.sender?.id === userId && !!menuMessage.content?.trim(), onClick: () => startEdit(menuMessage) },
        { label: tr("В избранное"), icon: <Bookmark className="w-5 h-5" />, show: !saved && !menuMessage.pending, onClick: () => toSaved(albumOf(menuMessage).filter((x) => !x.pending)) },
        { label: tr("В плейлист"), icon: <ListMusic className="w-5 h-5" />, show: !menuMessage.pending && menuAudio.length > 0, onClick: () => { const list = menuAudio; closeMenu(); setPlaylistFor(list); } },
        {
          label: tr("В комнату"),
          icon: <Radio className="w-5 h-5" />,
          show:
            !menuMessage.pending &&
            !isSecret &&
            (!!menuMessage.video_url ||
              (!!menuMessage.file_url &&
                (isVideoFile(menuMessage.file_name, menuMessage.file_url) ||
                  isAudioFile(menuMessage.file_name, menuMessage.file_url) ||
                  (!menuMessage.download_only && isImageFile(menuMessage.file_name, menuMessage.file_url))))),
          onClick: () => {
            const m = menuMessage;
            closeMenu();
            const isVid = !!m.video_url || (!!m.file_url && isVideoFile(m.file_name, m.file_url));
            const isAud = !!m.file_url && isAudioFile(m.file_name, m.file_url);
            const kind: "video" | "track" | "meme" = isVid ? "video" : isAud ? "track" : "meme";
            setSendToRoomFor({ id: m.id, kind, label: m.file_name || m.content?.slice(0, 60) || undefined });
          },
        },
        { label: tr("Просмотры и реакции"), icon: <Eye className="w-5 h-5" />, show: !menuMessage.pending, onClick: () => { const m = menuMessage; closeMenu(); setViewersFor(m.id); } },
        { label: tr("Пожаловаться"), icon: <Flag className="w-5 h-5" />, show: menuMessage.sender?.id !== userId && !menuMessage.pending, onClick: () => { setReportFor(menuMessage); closeMenu(); } },
        { label: tr("Удалить у себя"), icon: <Trash2 className="w-5 h-5" />, show: true, onClick: () => startDelete([menuMessage], "me") },
        // Чужое у всех — владелец группы и админ с правом «Удалять чужие сообщения».
        { label: tr("Удалить у всех"), icon: <Trash2 className="w-5 h-5" />, show: menuMessage.sender?.id === userId || groupRights.includes("delete"), danger: true, onClick: () => startDelete([menuMessage], "all") },
        { label: tr("Выбрать"), icon: <CheckCircle2 className="w-5 h-5" />, show: !menuMessage.pending, onClick: () => { const m = menuMessage; closeMenu(); hideKeyboard(); setSelected(new Set(albumOf(m).map((x) => x.id))); } },
      ].filter((i) => i.show)
    : [];

  // Соседние сообщения одного альбома показываем одной сеткой: группу рисуем
  // на первом её сообщении, остальные из ленты убираем.
  const blockedIds = useBlocked();
  const canCommand = directBot && !peer.readonly_bot && !blockedIds.has(peer.id) && !reqPending && !selected;
  const [unblocking, setUnblocking] = useState(false);
  const { albumsById, feedRows } = useMemo(() => {
    // Секретный чат: пока сообщение не расшифровано, его файл — шифротекст;
    // такие поля пузырю не отдаём (иначе мелькнул бы «файл .bin»).
    const src = isSecret
      ? messages.map((m) => (m.cipher && !m._ready ? { ...m, file_url: null, voice_url: null, video_url: null, download_only: false, album_id: null } : m))
      : messages;
    // Заблокированные — сразу из ленты, вместе с уже загруженным (lib/blocks.ts).
    const visible = src.filter((m) => !hiddenIds.has(m.id) && !(m.sender?.id && blockedIds.has(m.sender.id)));
    const albumsById = new Map<string, Message[]>();
    for (const m of visible) {
      // Стикеры, голосовые и видео-кружки в общий пузырь не складываем: у них
      // своя форма, а в пакете пересылки они идут отдельными сообщениями.
      if (!m.album_id || m.sticker?.file_url || m.voice_url || m.video_url) continue;
      const list = albumsById.get(m.album_id) || [];
      list.push(m);
      albumsById.set(m.album_id, list);
    }
    const albumTail = new Set<string>();
    albumsById.forEach((list) => list.slice(1).forEach((m) => albumTail.add(m.id)));
    return { albumsById, feedRows: visible.filter((m) => !albumTail.has(m.id)) };
  }, [messages, hiddenIds, isSecret, blockedIds]);
  /** Все сообщения пузыря: у альбома (фото и видео одной отправки) их
   *  несколько, а меню открывается на первом. Пересылка, «В избранное» и
   *  выбор берут альбом целиком — раньше из двух видео пересылалось одно
   *  (баг-репорт c4fa989f). Голосовое или стикер с тем же album_id — сами по себе. */
  const albumOf = (m: Message): Message[] => {
    const list = m.album_id ? albumsById.get(m.album_id) : undefined;
    return list?.some((x) => x.id === m.id) ? list : [m];
  };
  const hiddenRows = Math.max(0, feedRows.length - renderLimit);
  hiddenRowsRef.current = hiddenRows;
  const shownRows = hiddenRows ? feedRows.slice(hiddenRows) : feedRows;

  // «Мята» на телефоне: шапка из таблеток по макету (см. themes/mint).
  const mintDesktop = mintTheme && isMobile === false;
  const mintM = mintTheme && isMobile;
  useGlassHeight(headerRef, mintM && !!(onBack || title || peer || isGroup), [chatId, peer?.id]);
  // «Мята»: панель ввода — остров поверх ленты, как шапка сверху: лента
  // тянется до низа экрана, отводит под панель место отступом (--compose-h)
  // и уходит под неё с растворением. Раньше панель стояла под лентой и
  // обрезала её ровной линией — остров был виден только при открытой
  // клавиатуре, когда панель поднята трансформом (баг-репорт d91c3437).
  // Высота панели плавает (ответ, стикеры, запись), поэтому меряем её;
  // рост поля ввода уже учтён в --compose-extra (fitTextarea) — вычитаем.
  const composeMeasureRef = useRef<(() => void) | null>(null);
  // --compose-h ставим на корень переписки: его читают и лента (отступ), и
  // кнопка «вниз» — она лежит рядом с лентой, не внутри, и с переменной на
  // ленте стояла в самом низу под панелью ввода (не видна).
  useEffect(() => {
    // Панель — та, что сейчас на экране: секретный чат открылся без ключа,
    // ключ перенесли — панель появилась, и наблюдатель должен начать мерить
    // её. Раньше он брал панель один раз при открытии чата, без неё молчал,
    // и лента не отводила места под появившуюся панель — переписка уезжала
    // под неё и за край экрана (баг-репорт c7ed0f2e).
    const cs = composeEl, sc = scrollRef.current, host = rootRef.current;
    if (!(mintM || mintDesktop) || !cs || !sc || !host || typeof ResizeObserver === "undefined") return;
    let last = -1;
    const set = () => {
      // Окно в пуле недавних переписок скрыто, и его панель стоит над нижней
      // навигацией списка (marginBottom ≈ 108 px). Закрылась клавиатура уже
      // после выхода из чата — замер отсюда оставлял ленте лишние 108 px,
      // и после возврата сообщения висели выше поля ввода (баг-репорт
      // c1b55f41). Скрытое окно не меряем; вернулось — меряем заново.
      if (!activeRef.current) return;
      const extra = parseFloat(sc.style.getPropertyValue("--compose-extra")) || 0;
      const nav = parseFloat(getComputedStyle(cs).marginBottom) || 0;
      // +20 — зона растворения над панелью (mint.css): прижатое последнее
      // сообщение стоит над ней целиком, а не тает краем.
      const h = Math.round(cs.offsetHeight + nav - extra) + (mintM ? 20 : 12);
      if (h === last) return;
      last = h;
      host.style.setProperty("--compose-h", `${h}px`);
      // Панель подросла — прижатая лента остаётся прижатой (и повтор кадром
      // позже: WebKit на iOS применяет scrollTop асинхронно).
      if (pinnedRef.current) { sc.scrollTop = sc.scrollHeight; requestAnimationFrame(() => { if (pinnedRef.current) sc.scrollTop = sc.scrollHeight; }); }
    };
    set();
    composeMeasureRef.current = () => { last = -1; set(); };
    // border-box, а не content-box по умолчанию: при открытии и закрытии
    // клавиатуры у панели меняется только padding-bottom (отступ под полосу
    // навигации, --kb-sab: 12 ↔ 60 px на Samsung с кнопками), content-box
    // при этом прежний, и наблюдатель молчал — лента оставалась с резервом
    // «под клавиатуру», последнее сообщение уходило под панель на высоту
    // полосы (баг-репорт 0913c6c8, Galaxy S24 Ultra, секретный чат).
    const ro = new ResizeObserver(set);
    ro.observe(cs, { box: "border-box" });
    // Страховка: после события клавиатуры пересчитываем ещё раз, когда
    // переходы отступов точно закончились.
    const onKb = () => { setTimeout(set, 50); setTimeout(set, 400); };
    window.addEventListener("hyax:keyboard", onKb);
    // Остров навигации появился или ушёл — у панели меняется отступ снизу
    // (--mint-nav-space), а её размер — нет, и наблюдатель молчит.
    window.addEventListener("hyax:nav-space", set);
    window.visualViewport?.addEventListener("resize", onKb);
    return () => {
      composeMeasureRef.current = null;
      ro.disconnect(); host.style.removeProperty("--compose-h");
      window.removeEventListener("hyax:keyboard", onKb);
      window.removeEventListener("hyax:nav-space", set);
      window.visualViewport?.removeEventListener("resize", onKb);
    };
  }, [mintM, mintDesktop, chatId, composeEl]);
  // Окно вернулось из пула — отступ под панель меряем до отрисовки кадра.
  // Остров навигации списка убирает свой отступ уже после этого кадра — ещё
  // раз на следующих кадрах (и по событию hyax:nav-space выше).
  useLayoutEffect(() => {
    if (!active) return;
    if (!mintDesktop) composeMeasureRef.current?.();
    let raf2 = 0;
    const raf = requestAnimationFrame(() => { composeMeasureRef.current?.(); raf2 = requestAnimationFrame(() => composeMeasureRef.current?.()); });
    const t = setTimeout(() => composeMeasureRef.current?.(), 300);
    return () => { cancelAnimationFrame(raf); cancelAnimationFrame(raf2); clearTimeout(t); };
  }, [active, mintDesktop]);
  // Переписка остаётся в пуле после ухода. Закрываем только временные окна:
  // текст, очередь вложений, ответ и положение ленты остаются в самом чате.
  useLayoutEffect(() => {
    if (active) return;
    setProfileOpen(false);
    setViewProfileId(null);
    if (!isMobile) return;
    setHeaderMenuOpen(false);
    setAttachMenuOpen(false);
    setFmtOpen(false);
    setSearchOpen(false);
    setAddOpen(false);
    setGroupOpen(false);
    setGiftsOpen(false);
    setWallpaperOpen(false);
    setMediaOpen(false);
    setMySoundOpen(false);
    setTranslateOpen(false);
    setSecretIntroOpen(false);
    setKeyOpen(false);
    setGeoOpen(false);
    setMenuMessage(null);
    setMenuPos(null);
    setViewersFor(null);
    setReactFor(null);
    setSelectFor(null);
    setReportFor(null);
    setForwardFor(null);
    setDeleteAsk(null);
    setViewer(null);
    setPlaylistFor(null);
    setSendToRoomFor(null);
    setGraffiti(null);
    setEditFor(null);
    setTrackPickerOpen(false);
    setActionFor(null);
    setActionTargetPick(null);
    setSchedulePick(null);
    setMoveFor(null);
    setScheduledOpen(false);
    setSendFx(null);
  }, [active, isMobile]);

  const otherUnread = (chats || []).reduce((n, c) => n + (c.id !== chatId ? ((c as { unread_count?: number }).unread_count || 0) : 0), 0);
  const groupRoomButton = isGroup && group && active && !peer && !saved && !reqPending
    ? <GroupRoomButton key={group.id} chat={group} userId={userId} compact={mintM} />
    : null;
  const headerMenu = (
                <>
                  <span className="fixed inset-0 z-40" onClick={() => setHeaderMenuOpen(false)} aria-hidden />
                  <span className="absolute right-0 top-full z-50 mt-1 w-56 rounded-lg bg-surface-1 border border-border shadow-xl py-1 flex flex-col">
                    <button type="button" onClick={() => { setHeaderMenuOpen(false); peer ? setProfileOpen(true) : setGroupOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                      {peer ? <Users className="w-5 h-5 text-foreground/80" /> : <Users className="w-5 h-5 text-foreground/80" />}{peer ? tr("Профиль") : tr("Настройки группы")}
                    </button>
                    {peer && !peer.is_bot && !saved && showPurchases && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setGiftsOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <Gift className="w-5 h-5 text-amber-400" />{tr("Подарки")}</button>
                    )}
                    {!isSecret && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setSearchOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <SearchIcon className="w-5 h-5 text-foreground/80" />{tr("Поиск по сообщениям")}</button>
                    )}
                    {(mintM || mintDesktop) && onCall && !saved && !reqPending && (peer || isGroup) && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); onCall(); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <Phone className="w-5 h-5 text-foreground/80" />{tr("Позвонить")}</button>
                    )}
                    {(mintM || mintDesktop) && !isGroup && !saved && !reqPending && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setAddOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <UserPlus className="w-5 h-5 text-foreground/80" />{tr("Добавить участников")}</button>
                    )}
                    {!isSecret && !reqPending && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setMediaOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <Images className="w-5 h-5 text-foreground/80" />{tr("Медиа и файлы")}</button>
                    )}
                    <button type="button" onClick={() => { setHeaderMenuOpen(false); setWallpaperOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                      <ImageIcon className="w-5 h-5 text-foreground/80" />{tr("Обои чата")}</button>
                    {/* Свой звук для этого чата: с ним собеседник слышит мои сообщения. */}
                    {!saved && !reqPending && ((peer && !peer.is_bot) || isGroup) && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setMySoundOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <Music2 className="w-5 h-5 text-foreground/80" />{tr("Мой звук в этом чате")}</button>
                    )}
                    {isSecret && skey && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setKeyOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <KeyRound className="w-5 h-5 text-foreground/80" />{tr("Ключ шифрования")}</button>
                    )}
                    {!isSecret && !saved && ((peer && !peer.is_bot) || isGroup) && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setTranslateOpen(true); api.getChatTranslate(chatId!).then(setTrSettings).catch(() => setTrSettings(null)); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <Languages className="w-5 h-5 text-foreground/80" />{tr("Перевод")}
                      </button>
                    )}
                    {isSecret && skey && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); navigate(`/profile/secret-transfer?give=1&chat=${chatId}`); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <Send className="w-5 h-5 text-foreground/80" />{tr("Перенести на другое устройство")}</button>
                    )}
                    {!isSecret && peer && !peer.is_bot && !saved && (
                      <button type="button" onClick={() => { setHeaderMenuOpen(false); setSecretIntroOpen(true); }} className="h-11 px-4 text-left text-body flex items-center gap-3 active:bg-surface-3">
                        <Lock className="w-5 h-5 text-online" />{tr("Секретный чат")}</button>
                    )}
                  </span>
                </>
  );
  const wallpaperLayer = wallpaper && (wallpaperSrc || wallpaperPoster) ? (
    <div className={cn("chat-wallpaper absolute inset-0 overflow-hidden pointer-events-none", isMobile ? "-z-10" : "z-0")} style={{ willChange: "transform" }} aria-hidden>
      {stillSrc && <img key={stillSrc} src={stillSrc} alt="" decoding="async" onLoad={() => setPaintedStill(stillSrc)} onError={() => setPaintedStill(stillSrc)} className="absolute inset-0 w-full h-full object-cover" />}
      {videoWallpaper && wallpaperAnim && wallpaperSrc && <WallpaperVideo key={wallpaperSrc} src={wallpaperSrc} anim={wallpaperAnimSrc || null} active={active && !transitioning && !anchoring} />}
      <div className="absolute inset-0 bg-black/20" />
    </div>
  ) : null;
  // На телефоне fixed внутри анимируемого слоя наследует его transform и
  // область отсечения. Карточка должна занимать весь экран даже во время въезда.
  const profileCard = !active ? null : profileOpen && peer ? (
    <UserProfileModal
      userId={peer.id}
      onClose={() => setProfileOpen(false)}
      onCall={onCall}
      chatId={isSecret ? undefined : chatId || undefined}
      onSearch={isSecret ? undefined : () => setSearchOpen(true)}
      onJump={(id) => void jumpToMessage(id)}
    />
  ) : viewProfileId ? (
    <UserProfileModal userId={viewProfileId} onClose={() => setViewProfileId(null)} />
  ) : null;
  return (
    // Без isolate: изолированный корень запирал внутри себя меню сообщения и
    // панель выбора, и в «Избранном» остров навигации ложился поверх них.
    // Обои при iOS-переходе держит слой переписки (pages/Chat.tsx, isolate).
    <div ref={rootRef} className={cn("flex-1 flex flex-col bg-background min-w-0 min-h-0 relative", mintDesktop && "wyx-desktop-chat", wallpaper && (wallpaperSrc || wallpaperPoster) && "chat-has-wallpaper")} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {!isMobile && wallpaperLayer}
      {dragOver && (
        <div className="absolute inset-2 z-40 rounded-xl border-2 border-dashed border-primary bg-background/80 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <Paperclip className="w-8 h-8 mx-auto text-primary" />
            <p className="mt-2 text-body font-semibold">{tr("Отпусти — отправлю в чат")}</p>
            <p className="text-small text-subtle">{tr("картинка уйдёт как фото, видео — как видео, остальное — файлом")}</p>
          </div>
        </div>
      )}
      {mintM && (onBack || title || peer || isGroup) && (
        <div ref={headerRef} className="mint-glass mint-glass-over mint-glass-flat relative z-[21] shrink-0 pad-safe-top" style={{ marginBottom: "calc(-1 * var(--glass-h, 0px))" }}>
          {/* mint-head-between: островок по центру промежутка между «назад» и аватаром, а не экрана — кнопка с бейджем шире аватара. */}
          <div className="mint-head mint-head-between !pb-[11px] !pt-[19px]">
            {onBack ? (
              <button type="button" onClick={onBack} aria-label={tr("Назад")} className="mint-pill h-[43px] px-[13px] inline-flex items-center gap-[8px] mint-muted">
                <MintIcon name="back" size={[7, 13]} />
                {otherUnread > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--mint-pill-dark)] text-[color:var(--mint-pill-dark-fg)] text-[10.7px] leading-[18px] text-center">{otherUnread > 99 ? "99+" : otherUnread}</span>}
              </button>
            ) : <span />}
            {/* Островок с ником и статусом перетекает, как жидкость (LiquidIsland). */}
            {/* Длинный статус растит островок вниз, поверх ленты: шапка, кнопки по бокам и лента остаются на месте. */}
            <LiquidIsland onClick={() => (peer ? setProfileOpen(true) : isGroup ? setGroupOpen(true) : undefined)} className="mint-pill" minHeight={43} padY={4.5} growDown>
              <span className="max-w-full truncate text-[16.3px] font-semibold leading-[18px] flex items-center gap-1" style={{ color: "var(--mint-title)" }}>
                {isSecret && <Lock className="w-3.5 h-3.5 shrink-0 text-online" aria-label={tr("Секретный чат")} />}
                <LiquidText className="min-w-0" text={headerTitle || peer?.username || group?.name || tr("Чат")} />
              </span>
              <span className={cn("liquid-color max-w-full text-[11.7px] leading-[16px]", activityText ? "text-primary font-medium" : "mint-muted")}>
                <LiquidText wrap text={activityText ? activityText : peer ? (peer.is_bot ? tr("бот") : peer.is_online ? tr("в сети") : lastSeenText(peer.last_seen))
                  : isGroup ? tn(group?.participants?.length || 0, "{n} участник", "{n} участника", "{n} участников")
                  : saved ? tr("Сообщения для себя") : ""} />
              </span>
            </LiquidIsland>
            {groupRoomButton}
            {/* flex, не строчный: у строчной обёртки под аватаром оставался зазор базовой линии, и аватар стоял на 3px выше кнопки «назад» и островка. */}
            <span className="relative flex">
              <Aura active={!!peer && !peer.is_bot && !!peer.is_online} owner={peer} size={43}>
              <button type="button" onClick={() => ((peer || isGroup) ? setHeaderMenuOpen((v) => !v) : undefined)} aria-label={tr("Меню чата")}
                className="block w-[43px] h-[43px] rounded-full overflow-hidden border-2 border-white" style={{ boxShadow: "var(--mint-shadow)" }}>
                {peer ? <Identicon id={peer.id} avatarUrl={peer.avatar_url} className="w-full h-full !rounded-none" />
                  : group?.avatar_url ? <CachedImg src={mediaUrl(group.avatar_url)} alt="" className="w-full h-full object-cover" />
                  : <span className="w-full h-full bg-surface-3 flex items-center justify-center">{saved ? <Bookmark className="w-5 h-5 text-amber" /> : <Users className="w-5 h-5 text-primary" />}</span>}
              </button>
              </Aura>
              {headerMenuOpen && headerMenu}
            </span>
          </div>
        </div>
      )}
      {!mintM && mintDesktop && (onBack || title || peer || isGroup) && (
        <div
          ref={headerRef}
          className="chat-header wyx-desktop-chat-head relative z-[21] shrink-0 flex items-center justify-center gap-2.5 px-7 py-2.5"
          style={{ marginBottom: "-74px" }}
        >
          <LiquidIsland
            onClick={() => (peer ? setProfileOpen(true) : isGroup ? setGroupOpen(true) : undefined)}
            className="ui-head-title wyx-desktop-island"
            minWidth={180}
            minHeight={48}
            padX={14}
            padY={4}
            growDown
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {peer ? (
                <Aura active={!peer.is_bot && !!peer.is_online} owner={peer} size={38}>
                  <Identicon id={peer.id} avatarUrl={peer.avatar_url} className="w-9 h-9" />
                </Aura>
              ) : isGroup ? (
                group?.avatar_url ? (
                  <CachedImg src={mediaUrl(group.avatar_url)} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                ) : (
                  <span className="w-9 h-9 rounded-full bg-surface-3 flex items-center justify-center shrink-0"><Users className="w-4 h-4 text-primary" /></span>
                )
              ) : saved ? (
                <span className="w-9 h-9 rounded-full bg-surface-3 flex items-center justify-center shrink-0"><Bookmark className="w-4 h-4 text-amber" /></span>
              ) : null}
              <span className="min-w-0 flex flex-col text-left">
                <span className="text-h1 truncate leading-tight flex items-center gap-1.5">
                  {isSecret && <Lock className="w-3.5 h-3.5 shrink-0 text-online" aria-label={tr("Секретный чат")} />}
                  <LiquidText className="min-w-0" text={headerTitle || peer?.username || group?.name || tr("Чат")} />
                </span>
                {(peer || isGroup || saved) && (
                  <span className={cn("liquid-color text-[11.5px] leading-[15px]", activityText ? "text-primary font-medium" : peer?.is_online && !peer.is_bot ? "text-online" : "text-muted-foreground")}>
                    <LiquidText
                      wrap
                      text={
                        activityText
                          ? activityText
                          : peer
                            ? (peer.is_bot ? tr("бот") : `${peer.is_online ? tr("в сети") : lastSeenText(peer.last_seen)} · @${peer.username}`)
                            : isGroup
                              ? tr("Группа")
                              : tr("Сообщения для себя")
                      }
                    />
                  </span>
                )}
              </span>
            </span>
          </LiquidIsland>
          {groupRoomButton}
          {(peer || isGroup) && (
            <span className="relative">
              <button
                type="button"
                onClick={() => setHeaderMenuOpen((v) => !v)}
                className="p-2 text-foreground active:text-primary"
                aria-label={tr("Меню чата")}
              >
                <MintIcon name="actMore" size={[20, 8]} />
              </button>
              {headerMenuOpen && headerMenu}
            </span>
          )}
        </div>
      )}
      {!mintM && !mintDesktop && (onBack || title || peer || isGroup) && (
        <div ref={headerRef} className="chat-header relative z-20 shrink-0 flex items-center gap-2 md:gap-3 px-3 md:px-7 py-2 pad-safe-top border-b border-border bg-background min-h-14 md:min-h-[84px]">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-2 -ml-2 text-foreground active:text-primary md:hidden"
              aria-label={tr("Назад")}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {peer ? (
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="ui-head-title flex items-center gap-3 flex-1 min-w-0 text-left"
              title={tr("Профиль собеседника")}
            >
              <Aura active={!peer.is_bot && !!peer.is_online} owner={peer} size={42}>
                <Identicon id={peer.id} avatarUrl={peer.avatar_url} className="w-10 h-10 md:w-11 md:h-11" />
              </Aura>
              <span className="min-w-0 flex flex-col">
                <span className="text-h1 truncate leading-tight flex items-center gap-1.5">
                  {isSecret && <Lock className="w-4 h-4 shrink-0 text-online" aria-label={tr("Секретный чат")} />}
                  <span className="truncate">{headerTitle || peer.username || tr("Чат")}</span>
                </span>
                <span className="text-small text-muted-foreground truncate">
                  {!peer.is_bot && (
                    <span className={activityText ? "text-primary" : peer.is_online ? "text-online" : undefined}>
                      {activityText || (peer.is_online ? tr("в сети") : lastSeenText(peer.last_seen))}
                    </span>
                  )}
                  {!peer.is_bot && " · "}@{peer.username}
                </span>
              </span>
            </button>
          ) : isGroup ? (
            <button
              type="button"
              onClick={() => setGroupOpen(true)}
              className="ui-head-title flex items-center gap-3 flex-1 min-w-0 text-left"
              title={tr("Настройки группы")}
            >
              {group?.avatar_url ? (
                <CachedImg src={mediaUrl(group.avatar_url)} alt="" className="w-10 h-10 rounded-md object-cover shrink-0" />
              ) : (
                <span className="w-10 h-10 rounded-full bg-surface-3 flex items-center justify-center shrink-0"><Users className="w-5 h-5 text-primary" /></span>
              )}
              <span className="min-w-0 flex flex-col">
                <span className="text-h1 truncate leading-tight">{headerTitle || group?.name || tr("Группа")}</span>
                <span className={cn("text-small truncate", activityText ? "text-primary" : "text-muted-foreground")}>{activityText || tr("Группа")}</span>
              </span>
            </button>
          ) : (
            <span className="ui-head-title flex items-center gap-3 flex-1 min-w-0">
              {saved && <span className="w-10 h-10 rounded-full bg-surface-3 flex items-center justify-center shrink-0"><Bookmark className="w-5 h-5 text-amber" /></span>}
              <span className="min-w-0 flex flex-col">
                <span className="text-h1 truncate leading-tight">{headerTitle || tr("Чат")}</span>
                {saved && <span className="text-small text-muted-foreground truncate">{tr("Сообщения для себя")}</span>}
              </span>
            </span>
          )}
          {!mintDesktop && !isGroup && !saved && !reqPending && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="p-2 text-foreground active:text-primary"
              aria-label={tr("Добавить участников")}
            >
              <UserPlus className="w-5 h-5" />
            </button>
          )}
          {!mintDesktop && onCall && !saved && !reqPending && (peer || isGroup) && (
            <button
              type="button"
              onClick={onCall}
              className="p-2 text-foreground active:text-primary"
              aria-label={tr("Позвонить")}
            >
              <Phone className="w-5 h-5" />
            </button>
          )}
          {groupRoomButton}
          {(peer || isGroup) && (
            <span className="relative">
              <button
                type="button"
                onClick={() => setHeaderMenuOpen((v) => !v)}
                className="p-2 -mr-2 text-foreground active:text-primary"
                aria-label={tr("Меню чата")}
              >
                {mintDesktop ? <MintIcon name="actMore" size={[20, 8]} /> : <MoreVertical className="w-5 h-5" />}
              </button>
              {headerMenuOpen && headerMenu}
            </span>
          )}
        </div>
      )}
      {/* Лента и полоса закрепления в одном слое: полоса лежит ПОВЕРХ
          переписки и не меняет её высоту — раньше её появление укорачивало
          ленту уже после доводки, и сообщения дёргались. */}
      <div className="chat-feed-layer relative flex-1 min-h-0 flex flex-col isolate">
        {/* Запись треугольника — как кружок в Telegram: крупно посередине,
            переписка за ним затемнена и размыта; под ним — смена камеры и
            переворот. Панель записи (таймер, замок, отправка) — внизу, над
            этим слоем; место под неё — отступом --compose-h, как у плашек ниже. */}
        {videoRecShown && (
          <div ref={recStageRef}
            className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 px-4 pt-[calc(var(--glass-h,0px)+12px)] pb-[calc(var(--compose-h,0px)+12px)] bg-background/70 backdrop-blur-md animate-in fade-in duration-200">
            {recording ? (
              <LivePreview zoom={recZoom} size={recSize} stream={recStream} dimmed={switchingCam || cancelArmed || recPhase === "finishing"} facing={recFacing} shape={noteShape} />
            ) : (
              // Камера ещё просыпается — рамка треугольника на месте сразу.
              <GlassTriangle size={recSize} shape={noteShape} innerClassName="bg-transparent">
                <LoadingSkeleton className="absolute inset-0" />
              </GlassTriangle>
            )}
            <CameraSelector numbered={numberedCameras} facing={recording ? recFacing : facing} busy={switchingCam}
              disabled={!recording || !canSwitchCam || recPhase !== "idle"}
              select={() => void switchCamera().then(f => { if (f) setFacing(f); })} />
            <div className="flex items-center gap-2">
              {recording && recZoom && <ZoomControl zoom={recZoom} />}
              <button type="button" onClick={toggleNoteFlip} onPointerDown={(e) => e.stopPropagation()}
                className="tri-glass w-11 h-11 shrink-0 rounded-full flex items-center justify-center"
                aria-label={noteShape === "parallelogram" ? tr("Параллелограмм") : noteShape === "down" ? tr("Треугольник вершиной вниз") : tr("Треугольник вершиной вверх")}>
                <VideoNoteShapeIcon shape={noteShape} />
              </button>
            </div>
          </div>
        )}
        {/* Приглашение в секретный чат — на всю ленту, с прокруткой: в панели
            ввода плашка уезжала за край экрана вместе с кнопками. */}
        {reqForMe && (
          <div className="absolute inset-0 z-30 overflow-y-auto overscroll-contain bg-background/85 backdrop-blur-sm px-4 pt-[calc(var(--glass-h,0px)+20px)] pb-[var(--compose-h,0px)] flex">
            <div className="m-auto w-full max-w-sm mb-4 rounded-xl bg-surface-1 border border-border p-5 text-center space-y-3">
              <UserPlus className="w-8 h-8 mx-auto text-primary" aria-hidden />
              <p className="text-h2">{tr("{name} хочет начать с вами переписку", { name: peer?.username || tr("Собеседник") })}</p>
              <p className="text-small text-subtle">{tr("Пока вы не примете запрос, писать и звонить в этом чате нельзя. Если отклонить, чат удалится у вас обоих.")}</p>
              <div className="flex gap-2 pt-1">
                <button type="button" disabled={reqBusy} onClick={() => void answerRequest(false)}
                  className="flex-1 h-11 rounded-md border border-border text-small font-medium text-destructive active:opacity-80 disabled:opacity-50">{tr("Отклонить")}</button>
                <button type="button" disabled={reqBusy} onClick={() => void answerRequest(true)}
                  className="flex-1 h-11 rounded-md bg-primary text-primary-foreground text-small font-medium active:opacity-90 disabled:opacity-50">{tr("Принять")}</button>
              </div>
            </div>
          </div>
        )}
        {isSecret && !skey && secretInfo?.state === "pending" && secretInfo.initiator_id !== userId && (
          <div className="absolute inset-0 z-30 overflow-y-auto overscroll-contain bg-background/85 backdrop-blur-sm px-4 pt-[calc(var(--glass-h,0px)+20px)] pb-[var(--compose-h,0px)] flex">
            <div className="m-auto w-full pb-4">
              <SecretChatIntro mode="accept" peerName={peer?.username || tr("собеседника")} busy={secretBusy}
                onConfirm={acceptSecret} onDecline={declineSecret} />
            </div>
          </div>
        )}
      {isMobile && wallpaperLayer}
      {active && (anchoring || (!loaded && positionedId !== chatId)) && !loadError && <ScreenLoading />}
      {active && loadError && !loaded && (
        <div role="status" className="absolute inset-0 z-10 grid place-items-center pointer-events-none">
          <span className="rounded-xl bg-background/90 px-4 py-2 text-sm">{tr("Не удалось загрузить сообщения")}</span>
        </div>
      )}
      {jumping && (
        <div className="absolute left-1/2 -translate-x-1/2 z-30 h-8 px-3 rounded-full bg-surface-1 border border-border shadow-lg flex items-center gap-2 text-small text-foreground pointer-events-none"
          style={{ top: "calc(var(--glass-h, 0px) + var(--player-h, 0px) + 8px)" }} role="status">
          <Loader2 className="w-4 h-4 animate-spin text-primary" />{tr("Ищем сообщение…")}
        </div>
      )}
      {/* Играющий треугольник: плашка управления под шапкой (ниже закрепа, если он есть). */}
      <VideoNoteBar chatId={chatId} mint={mintM} offset={pinned ? 48 : 0} />
            {/* Закреплённое: тап — к сообщению, крестик — открепить. */}
      {pinned && (
        <div
          className={mintM ? "pinned-bar mint-card absolute top-[var(--glass-h,0px)] left-[17px] right-[17px] z-20 flex items-center gap-[12px] px-4 py-[6px]" : "pinned-bar absolute top-0 left-0 right-0 z-20 flex items-center gap-3 px-4 md:px-7 py-1.5 border-b border-border bg-surface-1/95 backdrop-blur-sm"}
          style={{ transform: "translateY(calc(var(--player-h, 0px) + var(--call-h, 0px)))" }}
        >
          {mintM ? (
            <span className="flex flex-col gap-[4px] shrink-0" aria-hidden>
              <span className="w-[2px] h-[7px] rounded-[1px]" style={{ background: "var(--mint-divider)" }} />
              <span className="w-[2px] h-[7px] rounded-[1px]" style={{ background: "var(--mint-divider)" }} />
              <span className="w-[2px] h-[7px] rounded-[1px]" style={{ background: "var(--mint-ink)" }} />
            </span>
          ) : <Pin className="w-5 h-5 text-primary shrink-0" />}
          <button type="button" onClick={() => jumpToMessage(pinned.id)} disabled={jumping} className="flex-1 min-w-0 text-left disabled:opacity-60">
            {mintM ? (
              <>
                <span className="block text-[14.3px] font-medium leading-[18px] truncate" style={{ color: "var(--mint-title)" }}>{tr("Закреплённое сообщение")}</span>
                <span className="block text-[14.3px] leading-[18px] mint-muted truncate">{serverPreview(pinned.preview)}</span>
              </>
            ) : (
              <>
                <span className="block text-small text-primary leading-tight">{tr("Закреплено")} · {pinned.sender_username}</span>
                <span className="block text-body line-clamp-1 break-all">{serverPreview(pinned.preview)}</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => { const m = messages.find((x) => x.id === pinned.id); m ? togglePin(m, false) : api.pinMessage(pinned.id, false).then(() => { pinRequestRef.current++; setPinned(null); }).catch(() => toast.error(tr("Не удалось"))); }}
            className={mintM ? "p-1.5 mint-ink" : "p-1.5 text-muted-foreground"}
            aria-label={tr("Открепить")}
          >
            {mintM ? <MintIcon name="pinnedRight" size={[24, 14]} /> : <X className="w-4 h-4" />}
          </button>
        </div>
      )}
      {/* Нативный overflow-скролл вместо Radix ScrollArea: min-h-0 позволяет
          ленте ужиматься меньше содержимого (иначе большие сообщения выталкивают
          поле ввода за экран), а scrollTop работает напрямую. */}
      <div
        ref={scrollRef}
        onScroll={onFeedScroll}
        className={cn("flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden overscroll-contain chat-scroll px-3 md:px-7 py-4 md:py-6", wallpaper && "!bg-transparent")}
        onTouchStart={(e) => { feedTouchRef.current = true; markUserScroll(); kbSwipeRef.current = { y: e.touches[0].clientY, done: false }; }}
        onTouchMoveCapture={markUserScroll}
        onWheel={() => { markUserScroll(); checkBlankAfterWheel(); }}
        onKeyDown={markUserScroll}
        onTouchEnd={settleAfterTouch}
        onTouchCancel={settleAfterTouch}
        style={{ WebkitOverflowScrolling: "touch", ...(mintM ? { paddingTop: "calc(var(--glass-h, 0px) + 16px)", scrollPaddingTop: "var(--glass-h, 0px)" } : {}), ...(anchoring ? { opacity: 0 } : {}) }}
        onTouchMove={(e) => {
          // Свайп вниз по ленте при открытой клавиатуре прячет её (как в Telegram).
          const s = kbSwipeRef.current;
          if (!s || s.done || kbShiftRef.current <= 0) return;
          if (e.touches[0].clientY - s.y > 50) { s.done = true; hideKeyboard(); }
        }}

      >
        {/* mt-auto: короткая переписка (часто секретный чат) прижата к полю
            ввода, как длинная, а не висит под шапкой с пустотой снизу
            (баг-репорт 54ff0f55). */}
        <div ref={feedRef} className={cn("relative mt-auto w-full max-w-4xl mx-auto space-y-2", mintM && pinned && "pt-[56px]")}>
          {hasMore && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => void loadOlder()}
                disabled={loadingOlder}
                className="text-xs text-muted-foreground px-3 py-1 bg-muted/50 rounded-full disabled:opacity-60"
              >
                {loadingOlder ? tr("Загружаю…") : tr("Показать более ранние")}
              </button>
            </div>
          )}
          {shownRows.map((message, index) => {
            // Подписи вложений из сообщения — в кэш ссылок до рендера пузыря.
            primeSigned((message as { signed?: Record<string, string> | null }).signed);
            const isOwn = message.sender?.id === userId;
            // Служебное сообщение без отправителя («собеседник добавил устройство»)
            // — строкой по центру, как действие; раньше рисовалось пузырём от «Неизвестного».
            if (!message.sender && !message.pending && message.content && !message.file_url && !message.voice_url && !message.video_url) {
              return (
                <div key={message._key ?? message.id} id={`msg-${message.id}`} className="flex justify-center my-1.5" data-message-id={message.id}>
                  <span className="max-w-[85%] px-3.5 py-1.5 rounded-full bg-surface-3 text-small text-foreground/90 text-center">{tr(message.content)}</span>
                </div>
              );
            }
            if (message.action) {
              // Фраза — от лица читающего: мне — «Вы подмигиваете X», адресату —
              // «Вам подмигивает Y», остальным — «Y подмигивает X» (lib/actionText).
              const view: ActionView = isOwn ? "self" : message.action_target?.id === userId ? "you" : "third";
              const who = message.sender?.username || tr("Кто-то");
              const whom = message.action_target?.username || "";
              const tpl = actionTemplate(message.action, myLang, view, message.client_id || message.id);
              const phraseNodes = tpl.split(/(\{who\}|\{whom\})/).filter(Boolean).map((part, i) =>
                part === "{who}" ? <b key={i}>{who}</b> : part === "{whom}" ? <b key={i}>{whom}</b> : <span key={i}>{part}</span>);
              return (
                <div key={message._key ?? message.id} id={`msg-${message.id}`} className="flex justify-center my-1.5" data-message-id={message.id}>
                  <button type="button"
                    onClick={() => { hideKeyboard(); setMenuPos(null); setMenuMessage(message); }}
                    onContextMenu={(e) => { e.preventDefault(); hideKeyboard(); setMenuMessage(message); setMenuPos({ x: e.clientX, y: e.clientY }); }}
                    className={cn("max-w-[85%] [overflow-wrap:anywhere] px-3.5 py-1.5 rounded-full bg-surface-3 text-small text-foreground/90 text-center", message.pending && "opacity-60")}>
                    <span className="mr-1">{message.action.emoji}</span>
                    {phraseNodes}
                  </button>
                </div>
              );
            }
            // Ссылка на пак, тему или профиль разворачивается карточкой
            // (PackLinkCard / ProfileLinkCard), и в тексте её уже не показываем.
            const packLink = (message.content || "").match(/https?:\/\/\S+/g)?.find((u) => packLinkKind(u) || profileLinkName(u) || channelLinkRef(u) || playlistLinkToken(u) || stationLinkId(u) || roomLinkId(u)) || null;
            const externalLink = !packLink && message.geo_lat == null && !message.sticker?.file_url
              ? extractExternalUrl(message.content || "")
              : null;
            const externalStore = externalLink ? matchStore(externalLink) : null;
            const isShopCard = !!externalLink && !!externalStore?.isShop;
            const shopSplit = isShopCard ? splitShopCaption(message.content || "", externalLink!) : null;
            const shownText = packLink
              // Схлопываем пробелы, оставшиеся от вырезанной ссылки, но переносы строк храним.
              ? (message.content || "").replace(packLink, "").replace(/[ \t]{2,}/g, " ").trim()
              : shopSplit
              ? shopSplit.displayText
              : (message.content || "");
            // Альбом: несколько фото/видео одной отправки склеены в сетку —
            // рисуем их на первом сообщении группы, остальные пропущены выше.
            // Только у первого сообщения группы: голосовое, стикер или видео-
            // «треугольник» из того же пакета пересылки в группу не входят, но
            // album_id у них тот же — раньше они рисовали весь альбом у себя, и
            // пересланный пакет показывался дважды (баг-репорт 9af03165).
            const albumList = message.album_id ? albumsById.get(message.album_id) : undefined;
            const album = albumList && albumList[0]?.id === message.id ? albumList : undefined;
            const isAlbum = !!album && album.length > 1;
            // Временные вложения этого пузыря (у альбома — все его): идут или не ушли.
            const ownGroup = isAlbum ? album! : [message];
            const uploadingGroup = ownGroup.filter((m) => m.pending && !m._failed && m._progress != null && !!m._att);
            const failedGroup = ownGroup.filter((m) => m.pending && m._failed);
            // В альбоме может быть что угодно: картинки и видео идут сеткой,
            // музыка и файлы — строками под ней, всё в одном пузыре.
            const albumMedia = isAlbum ? album!.filter((m) => !m.download_only && (isImageFile(m.file_name, m.file_url) || isVideoFile(m.file_name, m.file_url)) && !isAudioFile(m.file_name, m.file_url)) : [];
            const albumAudio = isAlbum ? album!.filter((m) => isAudioFile(m.file_name, m.file_url)) : [];
            // Тексты группы — абзацами в одном пузыре: и текстовые сообщения
            // пересланного пакета, и подписи к картинкам (раньше подпись не
            // первой картинки терялась — в ленте оставалась одна картинка,
            // хотя в списке чатов был её текст; баг-репорт dc05d953).
            const albumText = isAlbum ? album!.filter((m) => (m.content || "").trim()) : [];
            const albumRest = isAlbum ? album!.filter((m) => !!m.file_url && !albumMedia.includes(m) && !albumAudio.includes(m)) : [];
            // Если авторы в пакете разные — подписываем каждый элемент.
            const originOf = (m: Message) => m.forwarded_from?.username || m.forwarded_title || "";
            const mixedOrigins = isAlbum && new Set(album!.map(originOf)).size > 1;
            const hasImage =
              !!message.file_url &&
              !message.download_only &&
              isImageFile(message.file_name, message.file_url) &&
              !imageLoadErrors.has(message.id);
            // Картинка без текста — сама себе пузырь: без цветной рамки-паспарту,
            // которая раздувала сообщение на пол-экрана.
            const imageOnly = (hasImage || (isAlbum && !albumAudio.length && !albumRest.length && !albumText.length)) && !message.content && !message.sticker?.file_url && !message.sound;
            // Видео-«треугольник» без текста/цитаты — тоже без прямоугольного
            // пузыря: обводку несёт сам треугольник (см. VideoNote).
            const videoOnly = !!message.video_url && !message.content && !message.sticker?.file_url && !message.sound && !message.reply_to;
            // Стикер сам себе картинка: пузырь вокруг него — лишняя рамка.
            // У аудио-стикера пузырь остаётся: там есть строка воспроизведения.
            const stickerOnly = !!message.sticker?.file_url && !message.content && !message.sound && !message.reply_to;
            // Сообщение из 1–3 эмодзи — крупно и без пузыря, как стикер:
            // анимация Noto играет, когда оно впервые на экране, и по тапу.
            const bigEmoji = message.content && !message.entities?.some((e) => e.type !== "custom_emoji") && !message.reply_to && !message.forwarded_from
              && !message.forwarded_title && !message.file_url && !message.sticker?.file_url && !message.sound && !message.video_url
              && !isAlbum && message.geo_lat == null ? emojiOnly(message.content) : null;
            // Свои эмодзи среди крупных — картинкой (адрес из entities).
            const bigCustom = bigEmoji && message.entities?.length ? customEmojiAt(message.content!, bigEmoji, message.entities) : null;
            const petGift = !message.reply_to && !message.file_url && !message.sticker?.file_url && !message.sound && !message.video_url
              && !isAlbum && message.geo_lat == null ? parsePetGiftMessage(message.content) : null;
            const iconGift = !petGift && !message.reply_to && !message.file_url && !message.sticker?.file_url && !message.sound && !message.video_url
              && !isAlbum && message.geo_lat == null ? parseIconGiftMessage(message.content) : null;
            const petRpgCard = !petGift && !iconGift && !message.reply_to && !message.file_url && !message.sticker?.file_url && !message.sound && !message.video_url
              && !isAlbum && message.geo_lat == null ? parsePetRpgMessage(message.content) : null;
            const bareBubble = imageOnly || videoOnly || stickerOnly || !!bigEmoji || !!petGift || !!iconGift || !!petRpgCard;
            const previousMessage = index > 0 ? shownRows[index - 1] : null;
            const showDate = shouldShowDate(message, previousMessage);
            const username = message.sender?.username || tr("Неизвестный");
            // Серия одного автора идёт плотно (8 px), смена автора или даты — 16 px.
            const sameAuthor = !!previousMessage && !showDate && previousMessage.sender?.id === message.sender?.id;
            // Пересланные подряд одним пакетом (тот же отправитель и источник,
            // созданы в одну пересылку) — одним блоком: подпись «Переслано от»
            // только у первого, пузыри вплотную. Сами сообщения — отдельные,
            // каждое рисуется по-своему (голосовое, звук, картинка, текст).
            const fwdKey = (m: Message | null) => (m && (m.forwarded_title || m.forwarded_from)
              ? `${m.sender?.id}|${m.forwarded_chat?.id || m.forwarded_from?.id || m.forwarded_title}` : "");
            const sameForward = sameAuthor && !!fwdKey(message) && fwdKey(previousMessage) === fwdKey(message)
              && Math.abs(Date.parse(message.created_at) - Date.parse(previousMessage!.created_at)) < 5000;
            // Хвостик — только у последнего сообщения в серии, как в Telegram.
            const nextMessage = index < messages.length - 1 ? messages[index + 1] : null;
            const lastInGroup = !nextMessage || nextMessage.sender?.id !== message.sender?.id || shouldShowDate(nextMessage, message);

            // «Аа» и расшифровка — общие для голосового и треугольника (видео
            // расшифровывает тот же whisper по звуковой дорожке).
            const showingTranscript = !isSecret && openTranscripts.has(message.id);
            const aaButton = !message.pending && !isSecret && (!showingTranscript || message.transcript_status === "error") && (
              <button type="button" onClick={e => {
                e.stopPropagation();
                if (transcribeTooLong(message)) { toast(tr("Сообщение слишком длинное для расшифровки")); return; }
                toggleTranscript(message.id, true);
                if (message.transcript_status !== "done" && message.transcript_status !== "pending") {
                  void transcribeVoice(message);
                }
              }}
                className="w-8 h-8 shrink-0 rounded-md bg-black/20 text-xs font-semibold"
                title={tr("Показать расшифровку")} aria-label={tr("Показать расшифровку")}>
                {tr("Аа")}
              </button>
            );
            const transcriptUi = showingTranscript && (
              <>
                          {message.transcript_status === "pending" && (
                            <button type="button" className="mt-1 text-xs opacity-70" onClick={e => { e.stopPropagation(); toggleTranscript(message.id, false); }}>{tr("Распознаю…")} · {tr("Свернуть")}</button>
                          )}
                          {message.transcript_status === "error" && (
                            <p className="mt-1 text-xs opacity-70">{tr("Не удалось расшифровать — попробуй ещё раз.")}</p>
                          )}
                          {message.transcript_status === "done" && message.voice_transcript && (
                            <div className="mt-1.5 border-t border-white/15 pt-1.5">
                              {(() => {
                                // Перевод расшифровки на мой язык (автоперевод), тап по пометке — оригинал.
                                const trT = message.transcript_translations?.[myLang];
                                const useTr = !!trT && trT !== message.voice_transcript && !showOrig.has(`t:${message.id}`);
                                return (
                                  <>
                                    <p className="text-body break-words whitespace-pre-wrap opacity-90">{useTr ? trT : message.voice_transcript}</p>
                                    {!!trT && trT !== message.voice_transcript && (
                                      <button type="button" onClick={(e) => { e.stopPropagation(); setShowOrig((s) => { const n = new Set(s); const k = `t:${message.id}`; if (n.has(k)) n.delete(k); else n.add(k); return n; }); }}
                                        className="text-[11px] opacity-60 underline underline-offset-2">
                                        {showOrig.has(`t:${message.id}`) ? tr("Показать перевод") : tr("перевод")}
                                      </button>
                                    )}
                                  </>
                                );
                              })()}
                              <div className="mt-1 flex items-center gap-3 text-xs opacity-75">
                                <button type="button" onClick={async (e) => { e.stopPropagation(); const trT = message.transcript_translations?.[myLang]; const txt = trT && !showOrig.has(`t:${message.id}`) ? trT : (message.voice_transcript || ""); try { await writeClipboard(txt); toast.success(tr("Текст скопирован")); } catch { toast.error(tr("Не удалось скопировать")); } }} className="inline-flex items-center gap-1 active:opacity-60">
                                  <Copy className="w-3.5 h-3.5" />{tr("Скопировать")}</button>
                                <button type="button" onClick={(e) => { e.stopPropagation(); toggleTranscript(message.id, false); }} className="inline-flex items-center gap-1 active:opacity-60">
                                  <ChevronUp className="w-3.5 h-3.5" />{tr("Свернуть")}</button>
                              </div>
                            </div>
                          )}
              </>
            );
            return (
              <div
                key={message._key ?? message.id}
                id={`msg-${message.id}`}
                data-sender-id={message.sender?.id}
                className={cn("space-y-2", !sameAuthor && index > 0 && "!mt-4", sameForward && "!mt-[3px]", message._key ? "msg-in-own" : freshIds.has(message.id) && "msg-in", foundId === message.id && "msg-found", eatingIds.has(message.id) && "msg-eaten", collapsingIds.has(message.id) && "msg-collapsing")}
              >
                {/* Разделитель с датой */}
                {showDate && (
                  <div className="flex justify-center">
                    <div className="ui-date-chip bg-surface-3 px-3.5 py-1.5 rounded-full text-small text-foreground">
                      {formatDate(message.created_at)}
                    </div>
                  </div>
                )}
                {unreadMarkId === message.id && (
                  <div id="unread-mark" className="ui-unread-mark -mx-3 md:-mx-7 py-1.5 bg-surface-3/80 text-center text-small text-subtle">
                    <span>{tr("Непрочитанные сообщения")}</span>
                  </div>
                )}

                {/* Сообщение */}
                <div
                  className={cn(
                    "relative flex gap-3 group",
                    isOwn && "flex-row-reverse",
                    selected && "rounded-lg -mx-2 px-2 py-1 transition-colors",
                    selected?.has(message.id) && "bg-primary/15"
                  )}
                  onPointerDown={(e) => msgPointerDown(e, message)}
                  onPointerMove={(e) => msgPointerMove(e, message, isOwn)}
                  onPointerUp={(e) => msgPointerUp(e, message, isOwn)}
                  data-selected={selected?.has(message.id) ? "1" : undefined}
                  onPointerCancel={msgPointerCancel}
                  // pan-y: вертикальную прокрутку оставляем браузеру, горизонтальный
                  // жест — наш. Без этого iOS на первом же миллиметре по вертикали
                  // забирал жест себе и слал pointercancel — строка дёргалась
                  // туда-сюда, а до порога ответа дело не доходило.
                  style={{
                    touchAction: "pan-y",
                    ...(swipe?.id === message.id
                      ? { transform: `translateX(${swipe.dx}px)` }
                      : { transition: "transform 150ms" }),
                  }}
                >
                  {/* Режим выбора: строку целиком накрывает кнопка — тап
                      переключает отметку, а картинки, ссылки и реакции под ней
                      не срабатывают. */}
                  {selected && (
                    <button
                      type="button"
                      aria-label={selected.has(message.id) ? tr("Снять выбор") : tr("Выбрать сообщение")}
                      onClick={() => toggleSelected(albumOf(message).map((x) => x.id))}
                      className="absolute inset-0 z-10 rounded-lg"
                    >
                      <span className={cn(
                        "absolute top-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 flex items-center justify-center",
                        isOwn ? "right-1" : "left-1",
                        selected.has(message.id) ? "bg-primary border-primary text-primary-foreground" : "border-foreground/40 bg-background/60"
                      )}>
                        {selected.has(message.id) && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  )}
                  {/* Иконка ответа при свайпе */}
                  {swipe?.id === message.id && Math.abs(swipe.dx) > 6 && (
                    <span
                      className={cn(
                        "absolute top-1/2 -translate-y-1/2 text-primary",
                        isOwn ? "left-0 -ml-7" : "right-0 -mr-7"
                      )}
                      style={{ opacity: Math.min(1, Math.abs(swipe.dx) / SWIPE_TRIGGER) }}
                    >
                      <Reply className="w-5 h-5" />
                    </span>
                  )}
                  {/* Аватар (только для чужих сообщений) */}
                  {/* Без ауры: у сообщений подряд свечения сливались в одну полосу —
                      «в сети» видно по шапке и списку чатов. */}
                  {/* «Мята»: в личке аватаров у сообщений нет — как в макете. */}
                  {!isOwn && (!mintM || isGroup) && (
                    // Аура — только у последнего в серии: подряд свечения сливались в полосу.
                    // По тапу — карточка профиля (в группе так проще понять, кто пишет).
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); if (message.sender?.id) setViewProfileId(message.sender.id); }}
                      disabled={!message.sender?.id}
                      className="shrink-0 rounded-full active:opacity-70"
                      aria-label={username ? tr("Профиль {name}", { name: username }) : tr("Профиль")}
                    >
                      <Aura active={lastInGroup && !!(message.sender as { is_online?: boolean } | undefined)?.is_online} owner={message.sender as never} size={36}>
                        <Identicon
                          id={message.sender?.id || "?"}
                          avatarUrl={message.sender?.avatar_url}
                          className="w-9 h-9"
                        />
                      </Aura>
                    </button>
                  )}

                  {/* Контент сообщения */}
                  <div className={cn(
                    // Голосовое: плеер с волной и «Аа» шире текста — на узком экране
                    // пузырю нужно больше места, иначе кнопка выезжала за край (баг-репорт da0b1f1b).
                    bigNoteId === message.id
                      ? "flex flex-col max-w-full"
                      : message.voice_url
                        ? "flex flex-col max-w-[90%] sm:max-w-[70%] md:max-w-[55%]"
                        : "flex flex-col max-w-[72%] sm:max-w-[65%] md:max-w-[55%]",
                    isOwn ? "items-end" : "items-start"
                  )}>
                    {/* Имя отправителя (только для чужих сообщений). «Мята» — как в
                        макете: в личке не пишем, в группе — над первым в серии. */}
                    {!isOwn && (!mintM || (isGroup && !sameAuthor)) && (
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-small font-semibold text-foreground cursor-pointer active:opacity-70"
                          onClick={(e) => { e.stopPropagation(); if (message.sender?.id) setViewProfileId(message.sender.id); }}>
                          {username}
                        </span>
                      </div>
                    )}

                    {/* Буббл сообщения */}
                    <div
                      data-bubble
                      onContextMenu={(e) => {
                        // На десктопе правая кнопка открывает компактное меню
                        // прямо у курсора (позиция → menuPos). На Android долгое
                        // нажатие тоже приходит сюда как contextmenu — это запасной
                        // путь, когда WebView прошивки (TECNO, баг-репорт 23f85cbe)
                        // обрывает pointer-события раньше нашего таймера: открываем
                        // нижнюю шторку, а не меню у «курсора».
                        e.preventDefault();
                        hideKeyboard();
                        cancelLongPress();
                        setMenuMessage(message);
                        setMenuPos(touchInputRef.current ? null : { x: e.clientX, y: e.clientY });
                      }}
                      onClick={() => {
                        if (justSwipedRef.current) return;
                        if (message.sound?.url) toggleSticker(message.id, message.sound.url);
                      }}
                      // Двойной тап ставит быструю реакцию (по умолчанию сердце,
                      // выбирается в настройках); остальные — в меню сообщения.
                      // Мышью двойной щелчок ловим системным событием; на
                      // касании его игнорируем — там считаем тапы сами.
                      onDoubleClick={() => {
                        if (touchInputRef.current || message.pending) return;
                        const q = quickReaction();
                        toggleReaction(message, q.key, q);
                      }}
                      className={cn(
                      "relative",
                      // Отступы по макету: 36/17 → 12 px по бокам и ~6 px сверху, время у нижнего края (5 px).
                      !bareBubble && "px-3 pt-1.5 pb-[5px]",
                      // Цвета пузырей — переменные темы (--bubble-own/-in и их
                      // -fg, см. msg-own/msg-peer в index.css): текст внутри
                      // наследуется, поэтому тема может сделать пузырь и тёмным,
                      // и светлым. Хвостик — bubble-own/bubble-in.
                      !bareBubble &&
                        (isOwn
                          ? cn("msg-bubble msg-own", lastInGroup && "bubble-own")
                          : cn("msg-bubble msg-peer", lastInGroup && "bubble-in"))
                    )}>
                      {/* Цитируемое сообщение (реплай). */}
                      {/* Пересланное: от кого пришло изначально. */}
                      {(message.forwarded_title || message.forwarded_from) && !sameForward && (
                        <div
                          role={!mixedOrigins && (message.forwarded_from || message.forwarded_chat) ? "button" : undefined}
                          onClick={(e) => { if (mixedOrigins || !(message.forwarded_from || message.forwarded_chat)) return; e.stopPropagation(); openForwardOrigin(message); }}
                          className={cn("mb-1 flex items-center gap-1 text-xs opacity-80 min-w-0", !mixedOrigins && (message.forwarded_from || message.forwarded_chat) && "cursor-pointer active:opacity-60")}
                        >
                          <Forward className="w-3 h-3 shrink-0" />
                          <span className={cn("line-clamp-1 break-all", !mixedOrigins && (message.forwarded_from || message.forwarded_chat) && "underline decoration-current/40 underline-offset-2")}>
                            {mixedOrigins ? tn(album!.length, "Переслано {n} сообщение", "Переслано {n} сообщения", "Переслано {n} сообщений")
                              // Из канала — его название; автор вторым, если канал подписывает посты.
                              : message.forwarded_chat
                              ? `${tr("Переслано из «{name}»", { name: message.forwarded_chat.name || message.forwarded_title || tr("Канал") })}${message.forwarded_from ? ` · ${message.forwarded_from.username}` : ""}`
                              : tr("Переслано от {name}", { name: message.forwarded_from?.username || message.forwarded_title || "" })}
                          </span>
                        </div>
                      )}

                      {/* Inline: отправлено человеком через бота — подпись, тап открывает бота. */}
                      {message.via_bot && (
                        <div
                          role="button"
                          onClick={(e) => { e.stopPropagation(); setViewProfileId(message.via_bot!.id); }}
                          className="mb-1 flex items-center gap-1 text-xs opacity-80 min-w-0 cursor-pointer active:opacity-60"
                        >
                          <Bot className="w-3 h-3 shrink-0" />
                          <span className="truncate underline decoration-current/40 underline-offset-2">{tr("через @{name}", { name: message.via_bot.username })}</span>
                        </div>
                      )}

                      {/* Цитата в одну строку через line-clamp, а не truncate:
                          nowrap делал минимальную ширину пузыря равной всей
                          длине цитаты, и длинный реплай уезжал за край экрана. */}
                      {message.reply_to && (
                        <div
                          role="button"
                          title={tr("К цитируемому сообщению")}
                          onClick={(e) => { e.stopPropagation(); jumpToMessage(message.reply_to!.id); }}
                          className={cn(
                            "mb-1 rounded px-2 py-1 border-l-2 text-xs min-w-0 max-w-full cursor-pointer active:bg-black/20",
                            isOwn
                              ? "border-primary-foreground/60 bg-black/10"
                              : "border-success-foreground/60 bg-black/10"
                          )}
                        >
                          <div className="font-medium line-clamp-1 break-all opacity-90">
                            {message.reply_to.sender_username}
                          </div>
                          {message.reply_to.quote ? (
                            // Ответ на выделенный кусок: он и показан (до трёх строк).
                            <div className="flex gap-1 opacity-80">
                              <Quote className="w-3 h-3 shrink-0 mt-0.5 opacity-70" />
                              <span className="line-clamp-3 break-words whitespace-pre-wrap">{message.reply_to.quote}</span>
                            </div>
                          ) : (
                            <div className="line-clamp-1 break-all opacity-75">
                              {isSecret ? (messages.find((x) => x.id === message.reply_to!.id)?.content || tr("Сообщение")) : serverPreview(message.reply_to.preview)}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Аудио-стикер: тап — проиграть, повторный/любой тап — стоп. */}
                      {message.sound && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); toggleSticker(message.id, message.sound!.url); }}
                          className={cn(
                            "flex items-center gap-1.5 text-xs mb-1 px-2 py-1 rounded-full transition-colors",
                            playingSoundId === message.id ? "bg-black/25" : "bg-black/10"
                          )}
                        >
                          {playingSoundId === message.id
                            ? <Pause className="w-3.5 h-3.5" />
                            : <Play className="w-3.5 h-3.5" />}
                          <Music2 className="w-3 h-3" />
                          {message.sound.name}
                        </button>
                      )}

                      {/* Стикер: показываем картинкой без фона пузыря — так же,
                          как это выглядит в мессенджерах. Тап — шторка набора с кнопкой «Добавить набор». */}
                      {message.sticker?.file_url && (
                        message.sticker.pack ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              if (justSwipedRef.current) return;
                              e.stopPropagation();
                              openPackPreview({
                                packId: message.sticker!.pack!,
                                kind: "sticker",
                                fallbackName: message.sticker!.pack_name || undefined,
                              });
                            }}
                            title={message.sticker.pack_name || tr("Открыть стикерпак")}
                            className="block rounded-xl cursor-pointer active:scale-[0.97] transition-transform"
                          >
                            <StickerView url={message.sticker.file_url} alt={message.sticker.emoji || tr("Стикер")} className="w-32 h-32 object-contain" />
                          </button>
                        ) : (
                          <StickerView url={message.sticker.file_url} alt={message.sticker.emoji || tr("Стикер")} className="w-32 h-32 object-contain" />
                        )
                      )}

                      {/* Показать нечего: стикер или звук удалили вместе с набором до
                          того, как сервер стал хранить файл отправленного стикера,
                          — пишем это, а не рисуем пустой пузырь. */}
                      {!message.content && !message.file_url && !message.sticker?.file_url && !message.voice_url
                        && !message.video_url && message.geo_lat == null && !message.action && !message.cipher
                        && !message.sound && !message.pending && (
                        <span className="text-sm italic opacity-70">{tr("Вложение удалено")}</span>
                      )}

                      {/* Видео-сообщение: треугольник вершиной вверх (или вниз) */}
                      {message.video_url && (
                        <div>
                          {/* Своё — треугольник к правому краю, «Аа» слева от него: пузырёк
                              расшифровки ниже тогда выровнен с ним по правой стороне. */}
                          <div className={cn("flex items-end gap-1 min-w-0", isOwn && "flex-row-reverse")}>
                            <VideoNote
                              id={message.id}
                              url={message.video_url}
                              seconds={message.video_duration || 0}
                              own={isOwn}
                              mirror={message.video_mirror}
                              flip={message.video_flip}
                              parallelogram={message.video_parallelogram}
                              poster={message.poster_url || (message as { video_poster?: string | null }).video_poster}
                              chatId={chatId}
                              chatActive={active}
                              sender={message.sender ? { id: message.sender.id, username: message.sender.username, avatar_url: message.sender.avatar_url } : null}
                              at={message.created_at}
                            />
                            {bigNoteId !== message.id && aaButton}
                          </div>
                          {/* Треугольник без пузыря — расшифровке даём свой пузырёк, иначе текст
                              лежал бы прямо на фоне чата. Край — по стороне сообщения. */}
                          {showingTranscript && (message.transcript_status === "pending" || message.transcript_status === "error"
                            || (message.transcript_status === "done" && !!message.voice_transcript)) && (
                            <div className={cn("mt-1.5 w-fit max-w-[min(300px,80vw)] px-3 pb-2 pt-0.5 msg-bubble", isOwn ? "msg-own ml-auto" : "msg-peer")}>
                              {transcriptUi}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Голосовое сообщение */}
                      {message.voice_url && (
                        <div>
                          <div className="flex items-center gap-1 min-w-0">
                            <VoiceBubble
                              id={message.id}
                              url={message.voice_url}
                              seconds={message.voice_duration || 0}
                              own={isOwn}
                              play={(at) => playVoiceFrom(message.id, at)}
                            />
                            {aaButton}
                          </div>
                          {transcriptUi}
                        </div>
                      )}

                      {/* Карточка пака или темы: ссылка из переписки
                          разворачивается в плитку с кнопкой «Добавить себе».
                          Саму ссылку из текста убираем — длинный адрес рядом с
                          карточкой только загромождал пузырь. */}
                      {packLink && (profileLinkName(packLink)
                        ? <ProfileLinkCard url={packLink} own={isOwn && !bareBubble} />
                        : channelLinkRef(packLink)
                        ? <ChannelLinkCard url={packLink} own={isOwn && !bareBubble} />
                        : roomLinkId(packLink)
                        ? <RoomLinkCard url={packLink} text={message.content} own={isOwn && !bareBubble} />
                        : stationLinkId(packLink)
                        ? <StationLinkCard url={packLink} text={message.content} own={isOwn && !bareBubble} />
                        : playlistLinkToken(packLink)
                        ? <PlaylistLinkCard url={packLink} own={isOwn && !bareBubble} />
                        : <PackLinkCard url={packLink} own={isOwn && !bareBubble} />)}

                      {/* Тексты пересланного пакета — абзацами; время у последнего. */}
                      {albumText.map((m, i) => (
                        <div key={m.id} className={cn(i > 0 && "mt-2")}>
                          {mixedOrigins && <p className="text-caption opacity-70 leading-tight">{originOf(m)}</p>}
                          <p className="text-body break-words whitespace-pre-wrap">
                            <FormattedText text={m.content || ""} entities={m.entities} seed={m.id} mentions={m.mentions} myId={userId} onMention={openMention} />
                            {i === albumText.length - 1 && !bareBubble && !albumMedia.length && !albumAudio.length && !albumRest.length && (
                              <span className="float-right ml-3 mt-[5px] inline-flex items-center gap-1 text-[10px] leading-[12px] opacity-[0.55] whitespace-nowrap">
                                {formatTime(message.created_at)}
                                {isOwn && (message.pending ? <Clock className="w-3 h-3" /> : readByOthers(message) ? <span className="msg-check2" aria-label={tr("Прочитано")} /> : <Check className="w-3 h-3" strokeWidth={1.75} aria-label={tr("Доставлено")} />)}
                              </span>
                            )}
                          </p>
                        </div>
                      ))}
                      {message._sm && !message._ready && (
                        <div className="flex items-center gap-3 min-w-[200px] py-1">
                          {message._sm.th
                            ? <img src={`data:image/jpeg;base64,${message._sm.th}`} alt="" className="w-20 h-20 rounded-md object-cover shrink-0" />
                            : <span className="w-12 h-12 rounded-md bg-black/20 flex items-center justify-center shrink-0"><Lock className="w-5 h-5" /></span>}
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2 text-small">
                              <span>
                                {message._sm.state === "error"
                                  ? tr("Не удалось открыть файл")
                                  : message._sm.state === "decrypting"
                                    ? tr("Расшифровываю…")
                                    : message._sm.progress != null
                                      ? `${tr("Загружаю…")} ${message._sm.progress}%`
                                      : tr("Загружаю…")}
                              </span>
                              {message._sm.state === "error" && message._sm.serverUrl && (
                                <button
                                  type="button"
                                  onClick={() => message._sm?.serverUrl && void fetchSecretMedia(message.id, message._sm.serverUrl, message._sm)}
                                  className="text-caption font-medium underline underline-offset-2 hover:opacity-80 shrink-0"
                                >
                                  {tr("Повторить")}
                                </button>
                              )}
                            </span>
                            <span className="block text-caption opacity-70 truncate">{message._sm.name} · {tr("{n} КБ", { n: Math.max(1, Math.round(message._sm.size / 1024)) })}</span>
                            {message._sm.state !== "error" && (
                              <span className="mt-1.5 block h-1 w-full rounded-full bg-black/25 overflow-hidden">
                                <span
                                  className="block h-full bg-primary transition-[width] duration-150"
                                  style={{ width: `${message._sm.progress ?? 0}%` }}
                                />
                              </span>
                            )}
                          </span>
                        </div>
                      )}
                      {message.cipher && message.content == null && (
                        <p className="text-body italic opacity-70">{skey ? "…" : tr("🔒 Сообщение доступно на другом устройстве")}</p>
                      )}
                      {message.geo_lat != null && message.geo_lng != null && (
                        <div>
                          <GeoCard lat={message.geo_lat} lng={message.geo_lng} />
                          {!bareBubble && (
                            <span className="float-right -mt-4 ml-3 inline-flex items-center gap-1 text-[10px] leading-[12px] opacity-[0.55] whitespace-nowrap">
                              {formatTime(message.created_at)}
                              {isOwn && (message.pending ? <Clock className="w-3 h-3" /> : readByOthers(message) ? <span className="msg-check2" aria-label={tr("Прочитано")} /> : <Check className="w-3 h-3" strokeWidth={1.75} aria-label={tr("Доставлено")} />)}
                            </span>
                          )}
                        </div>
                      )}
                      {bigEmoji && (
                        <div className="flex items-end gap-0.5 py-0.5" role="img" aria-label={message.content || ""}>
                          {bigEmoji.map((e, i) => bigCustom?.[i]
                            ? <CustomEmoji key={i} url={bigCustom[i]!.url!} alt={e} pack={bigCustom[i]!.pack} repaint={bigCustom[i]!.repaint}
                                className="inline-block object-contain" style={{ width: BIG_EMOJI_PX[bigEmoji.length - 1], height: BIG_EMOJI_PX[bigEmoji.length - 1] }} />
                            : <NotoEmoji key={i} emoji={e} size={BIG_EMOJI_PX[bigEmoji.length - 1]} autoPlay delay={i * 150} tapToPlay />)}
                        </div>
                      )}
                      {petGift && <PetGiftBubble gift={petGift} own={isOwn} />}
                      {iconGift && <IconGiftBubble gift={iconGift} own={isOwn} />}
                      {petRpgCard && (
                        <PetRpgBubble
                          card={petRpgCard}
                          own={isOwn}
                          ownerId={message.forwarded_from?.id || message.sender?.id}
                        />
                      )}
                      {/* Текст сообщения */}
                      {message.content && !bigEmoji && !petGift && !iconGift && !petRpgCard && !albumText.length && message.geo_lat == null && (!isShopCard || !!shownText) && (
                        <p className="text-body break-words whitespace-pre-wrap">
                          {/* Карточка вырезала ссылку из текста — диапазоны оформления к нему
                              уже не подходят, такой текст рисуем без них. */}
                          {(() => {
                            // Перевод на мой язык показываем вместо оригинала: оформление к нему не
                            // подходит (диапазоны — исходного текста), а свои эмодзи переносим по
                            // их обычным двойникам (carryCustomEmoji); тап по пометке — оригинал.
                            const tr = message.translations?.[myLang];
                            const useTr = !!tr && tr !== message.content && !showOrig.has(message.id);
                            if (useTr) {
                              const carried = carryCustomEmoji(message.content || "", message.entities, tr!);
                              return carried.length ? <FormattedText text={tr!} entities={carried} seed={message.id} /> : <Linkify text={tr!} />;
                            }
                            return shownText === (message.content || "")
                              ? <FormattedText text={shownText} entities={message.entities} seed={message.id} mentions={message.mentions} myId={userId} onMention={openMention} onCommand={canCommand ? sendBotCommand : undefined} />
                              : <Linkify text={shownText} />;
                          })()}
                          {!!message.translations?.[myLang] && message.translations[myLang] !== message.content && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); setShowOrig((s) => { const n = new Set(s); if (n.has(message.id)) n.delete(message.id); else n.add(message.id); return n; }); }}
                              className="ml-1.5 align-baseline text-[11px] opacity-60 underline underline-offset-2">
                              {showOrig.has(message.id) ? tr("Показать перевод") : tr("перевод")}
                            </button>
                          )}
                          {/* Время внутри пузыря, в конце текста — и у своих, и у чужих (по макету); галочки только у своих. */}
                          {!bareBubble && (
                            <span className="float-right ml-3 mt-[5px] inline-flex items-center gap-1 text-[10px] leading-[12px] opacity-[0.55] whitespace-nowrap">
                              {message.is_edited ? `${tr("изм.")} ` : ""}{formatTime(message.created_at)}
                              {isOwn && (message.pending ? <Clock className="w-3 h-3" /> : readByOthers(message) ? <span className="msg-check2" aria-label={tr("Прочитано")} /> : <Check className="w-3 h-3" strokeWidth={1.75} aria-label={tr("Доставлено")} />)}
                            </span>
                          )}
                        </p>
                      )}

                      {/* Файл */}
                      {isAlbum ? (
                        <div className={cn(!imageOnly && "mt-2", "space-y-1.5")}>
                          {albumMedia.length > 0 && (
                          <AlbumGrid
                            items={albumMedia.map((m) => ({
                              id: m.id,
                              raw: m.file_url || "",
                              name: m.file_name ?? null,
                              dims: m._dims || dimsOf(m.file_width, m.file_height),
                              poster: m.poster_url ?? null,
                              preview: m.file_preview ?? null,
                              pending: m.pending,
                              progress: m._progress ?? null,
                              failed: m._failed,
                            }))}
                            localMap={localImagesRef.current}
                            onOpen={(_url, _name, id) => openViewer(id)}
                          />
                          )}
                          {albumAudio.map((m) => (
                            <MessageAudioFile key={m.id} raw={m.file_url as string} name={m.file_name ?? null}
                              isOwn={isOwn} onSave={handleSaveFile} onPlay={() => playAudioFrom(m)} onAdd={addAudio([m])} />
                          ))}
                          {albumAudio.length > 1 && addAudio(albumAudio) && (
                            <AudioAddAll count={albumAudio.length} onClick={addAudio(albumAudio)!} />
                          )}
                          {albumRest.map((m) => (
                            <MessageFile key={m.id} raw={m.file_url as string} name={m.file_name ?? null}
                              isOwn={isOwn} onSave={handleSaveFile} />
                          ))}
                        </div>
                      ) : message.file_url && (
                        <div className={cn(!imageOnly && !(isShopCard && !shownText) && "mt-2")}>
                          {hasImage ? (
                            <MessageImage
                              raw={message.file_url}
                              thumb={message.poster_url}
                              name={message.file_name}
                              dims={message._dims || dimsOf(message.file_width, message.file_height)}
                              preview={message.file_preview}
                              localMap={localImagesRef.current}
                              onOpen={() => openViewer(message.id)}
                              onError={() => setImageLoadErrors(prev => new Set(prev).add(message.id))}
                            />
                          ) : isAudioFile(message.file_name, message.file_url) ? (
                            <MessageAudioFile raw={message.file_url} name={message.file_name} isOwn={isOwn} onSave={handleSaveFile} onPlay={() => playAudioFrom(message)} onAdd={addAudio([message])} />
                          ) : (!message.download_only && isVideoFile(message.file_name, message.file_url)) ? (
                            <MessageVideoFile raw={message.file_url} dims={dimsOf(message.file_width, message.file_height)} poster={message.poster_url} />
                          ) : (
                            <MessageFile
                              raw={message.file_url}
                              name={message.file_name}
                              isOwn={isOwn}
                              onSave={handleSaveFile}
                            />
                          )}
                        </div>
                      )}
                      {externalLink && !albumText.length && (
                        <>
                          <ExternalLinkCard
                            url={externalLink}
                            captionTitle={shopSplit?.cardTitle}
                            own={isOwn && !bareBubble}
                            hasAttachedImage={hasImage || (isAlbum && albumMedia.length > 0)}
                            offlineOnly={!!isSecret}
                          />
                          {isShopCard && !shownText && !bareBubble && !bigEmoji && (
                            <div className="mt-1 flex justify-end items-center gap-1 text-[10px] leading-[12px] opacity-[0.55] whitespace-nowrap">
                              {message.is_edited ? `${tr("изм.")} ` : ""}{formatTime(message.created_at)}
                              {isOwn && (message.pending ? <Clock className="w-3 h-3" /> : readByOthers(message) ? <span className="msg-check2" aria-label={tr("Прочитано")} /> : <Check className="w-3 h-3" strokeWidth={1.75} aria-label={tr("Доставлено")} />)}
                            </div>
                          )}
                        </>
                      )}
                      {/* Не ушло (или отменили): запись на месте, можно повторить или
                          убрать. У альбома — сразу за все его не ушедшие вложения. */}
                      {failedGroup.length > 0 && (
                        <div className={cn("mt-1.5 flex items-center gap-3 text-caption", isOwn && !bareBubble ? "opacity-80" : "text-subtle")}>
                          <span className="text-destructive font-medium">{failedGroup.every((m) => m._cancelled) ? tr("Отменено") : tr("Не отправлено")}</span>
                          {message._failed && message._rec && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); void sendRecording(message.id, message._rec!); }} className="underline">{tr("Повторить")}</button>
                          )}
                          {failedGroup.some((m) => m._att) && (
                            <button type="button" onClick={(e) => {
                              e.stopPropagation();
                              void (async () => { for (const m of failedGroup) if (m._att) await sendAttachment(m.id, m._att, { content: m.content || undefined, entities: m.entities || undefined, albumId: m.album_id, silent: !!m.silent, clientId: m.client_id || undefined, clientSentAt: m.client_sent_at || undefined }); })();
                            }} className="underline">{tr("Повторить")}</button>
                          )}
                          <button type="button" onClick={(e) => { e.stopPropagation(); failedGroup.forEach(discardFailed); }} className="underline opacity-80">{tr("Удалить")}</button>
                        </div>
                      )}
                      {/* Загрузка вложения: полоска и проценты прямо в пузыре; крестик —
                          отменить (у альбома — все его ещё не ушедшие вложения). */}
                      {(uploadingGroup.length > 0 || (message.pending && !message._failed && message._progress != null)) && (
                        <div className={cn("mt-1.5 flex items-center gap-2 text-caption min-w-[120px]", isOwn && !bareBubble ? "opacity-70" : "text-subtle")}>
                          {message.pending && !message._failed && message._progress != null ? (
                            <>
                              <div className="flex-1 h-1 rounded-full bg-black/20 overflow-hidden">
                                <div
                                  className={cn("h-full bg-current transition-[width] duration-150", message._progress === -2 && "animate-pulse")}
                                  style={{ width: `${uploadBarWidth(message._progress)}%` }}
                                />
                              </div>
                              <span className="tabular-nums shrink-0">{uploadLabel(message._progress)}</span>
                            </>
                          ) : (
                            <span className="flex-1">{tr("Загружается: {n}", { n: uploadingGroup.length })}</span>
                          )}
                          {uploadingGroup.length > 0 && (
                            <button type="button" aria-label={tr("Отменить загрузку")} title={tr("Отменить загрузку")}
                              onClick={(e) => { e.stopPropagation(); uploadingGroup.forEach((m) => uploadCtl.cancel(m.id)); }}
                              className="-my-1.5 -mr-1.5 p-1.5 shrink-0 rounded-full active:bg-black/10">
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Кнопки бота: ряд за рядом, во всю ширину пузыря. */}
                    {!!message.buttons?.length && (
                      <div className="mt-1.5 space-y-1.5">
                        {message.buttons.map((row, ri) => (
                          <div key={ri} className="flex gap-1.5">
                            {row.map((b, bi) => (
                              <button
                                key={b.data || b.web_app?.url || bi}
                                type="button"
                                disabled={!!b.data && pressing === `${message.id}:${b.data}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  // web_app — страница бота внутри WYX, боту событие не шлём.
                                  if (b.web_app?.url) {
                                    if (message.sender) void openMiniApp({ botId: message.sender.id, botName: message.sender.username, url: b.web_app.url, chatId: chatId || undefined });
                                    return;
                                  }
                                  if (b.data) void pressButton(message, b.data);
                                }}
                                className="flex-1 min-h-10 px-3 rounded-md bg-surface-4 border border-border text-small font-medium active:opacity-70 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                              >
                                {b.web_app && <LayoutGrid className="w-3.5 h-3.5 shrink-0" />}
                                {b.text}
                              </button>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Реакции — под пузырём, как в тайллисте. */}
                    <ReactionBar
                      reactions={message.reactions}
                      onToggle={(emoji) => toggleReaction(message, emoji)}
                      size="s"
                      className={cn("mt-1", isOwn && "justify-end")}
                    />

                    {/* Время и статус снаружи — только у пузырей без текста (картинка,
                        треугольник, голосовое): внутри им негде. */}
                    {(bareBubble || !message.content) && (
                      <div className={cn(
                        "flex items-center gap-1.5 mt-1",
                        isOwn ? "flex-row-reverse" : ""
                      )}>
                        <span className="text-caption text-subtle">
                          {message.is_edited ? `${tr("изм.")} · ` : ""}{formatTime(message.created_at)}
                        </span>
                        {isOwn && (
                          message.pending
                            ? <Clock className="w-3.5 h-3.5 text-subtle" />
                            : readByOthers(message)
                              ? <CheckCheck className="w-3.5 h-3.5 text-primary" />
                              : <Check className="w-3.5 h-3.5 text-subtle" />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Аватар для своих сообщений */}
                  {isOwn && <div className="w-8 h-8 flex-shrink-0" />}
                </div>
              </div>
            );
          })}
          {/* Невидимый элемент для прокрутки вниз */}
          <div ref={messagesEndRef} />
          {/* Питомцы участников — гуляют по пузырям (только анимация, components/pets). */}
          <div className="absolute inset-0 !mt-0 pointer-events-none overflow-hidden" aria-hidden={false}>
            <ChatPets chatId={chatId} group={isGroup} feedRef={feedRef} scrollRef={scrollRef} active={(active || transitioning) && !selected && !anchoring} paused={transitioning} />
          </div>
        </div>
      </div>

      </div>

      {/* Кнопка «вниз»: появляется, когда лента отлистана вверх; со счётчиком,
          если за это время пришли новые. Сама лента при этом не двигается. */}
      {(awayFromBottom || newBelow > 0 || windowed) && !videoRecShown && (
        <div className="relative h-0 z-10 kb-lift">
          <button
            type="button"
            onClick={() => goBottom(true)}
            className="ui-btn absolute right-3 md:right-6 w-11 h-11 rounded-full bg-surface-1 border border-border text-foreground shadow-card flex items-center justify-center active:opacity-80"
            // Над панелью ввода; в «Мяте» панель — остров поверх ленты, учитываем её высоту.
            style={{ top: "calc(-1 * (var(--compose-h, 0px) + 56px))" }}
            aria-label={newBelow > 0 ? tr("Новых сообщений: {n}. Вниз", { n: newBelow }) : windowed ? tr("К последним сообщениям") : tr("Вниз")}
          >
            <ArrowDown className="w-5 h-5" />
            {newBelow > 0 && (
              <span className="absolute -top-2 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-primary text-primary-foreground text-[11px] font-semibold flex items-center justify-center">
                {newBelow > 99 ? "99+" : newBelow}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Режим выбора: панель действий поверх поля ввода. Поле не размонтируем —
          в нём живёт черновик. */}
      {selected && (
        // В «Избранном» снизу остров навигации — панель над ним, как поле ввода.
        <div className="absolute bottom-0 inset-x-0 z-30 bg-surface-2 border-t border-border px-3 pt-2 pb-[calc(var(--sab)+8px)] flex items-center gap-2"
          style={{ marginBottom: "var(--mint-nav-space, 0px)" }}>
          <button type="button" onClick={() => setSelected(null)} className="p-2 -ml-2" aria-label={tr("Отменить выбор")}><X className="w-5 h-5" /></button>
          <span className="text-body font-medium flex-1 min-w-0 truncate">{selected.size ? tr("Выбрано: {n}", { n: selected.size }) : tr("Выберите сообщения")}</span>
          <button
            type="button"
            disabled={!selected.size}
            onClick={() => void selectionCopy()}
            className="h-10 w-10 shrink-0 rounded-md bg-surface-4 flex items-center justify-center disabled:opacity-40"
            aria-label={tr("Скопировать")} title={tr("Скопировать")}
          >
            <Copy className="w-5 h-5" /></button>
          <button
            type="button"
            disabled={!selected.size}
            onClick={() => { const list = selectedMessages(); if (list.length) setDeleteAsk(list); }}
            className="h-10 w-10 shrink-0 rounded-md bg-surface-4 text-destructive flex items-center justify-center disabled:opacity-40"
            aria-label={tr("Удалить")} title={tr("Удалить")}
          >
            <Trash2 className="w-5 h-5" /></button>
          {!saved && (
            // Значком, как «Удалить»: с подписями на узком экране не оставалось места для «Выбрано: N».
            <button
              type="button"
              disabled={!selected.size}
              onClick={() => void selectionToSaved()}
              className="h-10 w-10 shrink-0 rounded-md bg-surface-4 flex items-center justify-center disabled:opacity-40"
              aria-label={tr("В избранное")} title={tr("В избранное")}
            >
              <Bookmark className="w-5 h-5" /></button>
          )}
          <button
            type="button"
            disabled={!selected.size}
            onClick={() => { const list = selectedMessages(); if (list.length) { setForwardFor(list); } }}
            className="h-10 min-w-10 px-2.5 shrink-0 rounded-md bg-primary text-primary-foreground text-body font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
            aria-label={tr("Переслать")}
          >
            {/* Уже 390 px подпись не влезает рядом с «Выбрано: N» — только значок. */}
            <Forward className="w-4 h-4" /><span className="wide-only">{tr("Переслать")}</span></button>
        </div>
      )}

      {/* Поле ввода */}
      {peer && !isGroup && blockedIds.has(peer.id) ? (
        // Заблокировал собеседника — писать ему нельзя, пока не разблокирую
        // (сервер тоже не примет: you_blocked). Ему блокировка не видна.
        <div className="chat-compose px-4 py-3 pad-safe-bottom bg-surface-2 md:bg-transparent border-t border-border md:border-t-0 space-y-2">
          <p className="text-center text-small text-subtle">{tr("Вы заблокировали {name} — писать ему нельзя.", { name: peer.username })}</p>
          <button type="button" disabled={unblocking}
            onClick={async () => {
              setUnblocking(true);
              try { await api.unblockUser(peer.id); setBlockedLocal(peer.id, false); }
              catch { toast.error(tr("Не удалось разблокировать")); }
              finally { setUnblocking(false); }
            }}
            className="w-full h-11 rounded-md bg-primary text-primary-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50">
            {tr("Разблокировать")}
          </button>
        </div>
      ) : peer?.readonly_bot ? (
        <div className="chat-compose px-4 py-3 pad-safe-bottom bg-surface-2 md:bg-transparent border-t border-border md:border-t-0 text-center text-small text-subtle">{tr("Это канал обновлений — только чтение")}</div>
      ) : reqPending ? (
        <div className="chat-compose px-4 py-3 pad-safe-bottom bg-surface-2 md:bg-transparent border-t border-border md:border-t-0 text-center text-small text-subtle">
          {reqForMe
            ? tr("Примите или отклоните запрос выше.")
            : peer?.username
              ? tr("Ждём, когда {name} примет запрос на переписку.", { name: peer.username })
              : tr("Ждём, когда собеседник примет запрос на переписку.")}
        </div>
      ) : isSecret && !skey ? (
        <div className="chat-compose px-4 py-3 pad-safe-bottom bg-surface-2 md:bg-transparent border-t border-border md:border-t-0 max-h-[75vh] overflow-y-auto">
          {!secretInfo ? (
            <p className="text-center text-small text-subtle">{tr("Загружаю секретный чат…")}</p>
          ) : secretInfo.state === "declined" ? (
            <p className="text-center text-small text-subtle">{tr("Секретный чат отклонён.")}</p>
          ) : secretInfo.state === "pending" && secretInfo.initiator_id !== userId ? (
            <p className="text-center text-small text-subtle">{tr("Примите или отклоните секретный чат выше.")}</p>
          ) : secretInfo.state === "pending" ? (
            <p className="text-center text-small text-subtle">
              {hasHalf
                ? (peer?.username
                    ? tr("Ждём, когда {name} примет секретный чат на своём устройстве.", { name: peer.username })
                    : tr("Ждём, когда собеседник примет секретный чат на своём устройстве."))
                : tr("Этот секретный чат создан на другом вашем устройстве.")}
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-center text-small text-subtle">
                {hasHalf ? tr("Готовлю ключ…") : tr("Этот секретный чат открыт на другом устройстве — здесь его не прочитать и не написать.")}
              </p>
              {!hasHalf && (
                <button type="button" onClick={() => navigate("/profile/secret-transfer?receive=1")}
                  className="w-full h-11 rounded-md bg-primary text-primary-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-90">
                  <KeyRound className="w-4 h-4" /> {tr("Получить ключ с того устройства")}
                </button>
              )}
            </div>
          )}
        </div>
      ) : showBotStart ? (
        <div ref={setComposeNode} className={cn("chat-compose px-4 py-3 pad-safe-bottom", mintM && "mint-compose-island")}>
          <div className="max-w-4xl mx-auto rounded-full pointer-events-auto">
            <button type="button" onClick={() => void sendBotCommand("/start")}
              disabled={startingBot || (positionedId !== chatId && !loadError)}
              aria-busy={startingBot}
              className="w-full h-12 rounded-full bg-primary text-primary-foreground text-body font-semibold flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-60">
              {startingBot && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
              {tr("Начать")}
            </button>
          </div>
        </div>
      ) : (
      <div ref={setComposeNode} className={cn("chat-compose px-4 py-2 md:px-4 md:pt-2 md:pb-0 pad-safe-bottom bg-surface-2 md:bg-transparent border-t border-border md:border-t-0", mintM && "mint-compose-island")}>
        {/* На десктопе композер — панель с обводкой, как в референсе; отступ снизу
            даём панели (pad-safe-bottom перебивает padding контейнера). */}
        <div className="max-w-4xl mx-auto md:border md:border-border md:rounded-lg md:p-3 md:mb-2">
          {fmtOpen && (
            <div className="mb-2 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="toolbar" aria-label={tr("Форматирование")}>
              {([
                ["bold", <Bold key="b" className="w-4 h-4" />, tr("Жирный")],
                ["italic", <Italic key="i" className="w-4 h-4" />, tr("Курсив")],
                ["underline", <Underline key="u" className="w-4 h-4" />, tr("Подчёркнутый")],
                ["strike", <Strikethrough key="s" className="w-4 h-4" />, tr("Зачёркнутый")],
                ["code", <Code key="c" className="w-4 h-4" />, tr("Моноширинный")],
                ["pre", <Braces key="p" className="w-4 h-4" />, tr("Блок кода")],
                ["spoiler", <EyeOff key="sp" className="w-4 h-4" />, tr("Спойлер")],
                ["zalgo", <span key="z" className="text-sm font-semibold leading-none">Z&#x0337;&#x0354;&#x0350;</span>, tr("Зальго")],
                ["scramble", <Shuffle key="sc" className="w-4 h-4" />, tr("Перемешать буквы")],
              ] as [EntityType, ReactNode, string][]).map(([type, icon, label]) => (
                <button
                  key={type}
                  type="button"
                  aria-label={label}
                  title={label}
                  // Как у кнопки отправки: тап не должен снимать фокус и
                  // выделение с поля, иначе применять было бы нечему.
                  onMouseDown={(e) => e.preventDefault()}
                  onTouchStart={(e) => e.preventDefault()}
                  onTouchEnd={(e) => { e.preventDefault(); fmtTouchRef.current = Date.now(); applyFormat(type); }}
                  onClick={() => { if (Date.now() - fmtTouchRef.current > 500) applyFormat(type); }}
                  className="h-9 min-w-9 px-2 shrink-0 inline-flex items-center justify-center rounded-md border border-border bg-surface-2 text-foreground hover:bg-surface-3 active:bg-surface-3"
                >
                  {icon}
                </button>
              ))}
            </div>
          )}
          {/* Сообщение уйдёт со своим звуком (выбран на вкладке звуков в панели
              стикеров): показываем какой, даём послушать и убрать. Раньше выбор
              был виден только по изменившейся кнопке отправки. */}
          {selectedSound && !editing && (
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-secondary/50 border-l-2 border-primary pl-3 pr-1 py-2">
              <button
                type="button"
                onClick={() => void toggleSticker("compose-sound", selectedSound.url)}
                className="flex-1 min-w-0 flex items-center gap-2 text-left"
                aria-label={playingSoundId === "compose-sound" ? tr("Остановить") : tr("Послушать")}
              >
                <span className="w-7 h-7 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                  {playingSoundId === "compose-sound" ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-primary">{tr("Со звуком")}</span>
                  <span className="block text-sm text-muted-foreground truncate">{selectedSound.name}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => { if (playingSoundId === "compose-sound") stopSticker(); setSelectedSound(null); }}
                className="px-2 text-muted-foreground hover:text-foreground"
                aria-label={tr("Убрать звук")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {editing && (
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-secondary/50 border-l-2 border-primary px-3 py-2">
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium text-primary">{tr("Редактирование")}</div>
                <div className="text-sm text-muted-foreground truncate">{editing.content}</div>
              </div>
              <button type="button" onClick={cancelEdit} className="px-1 text-muted-foreground hover:text-foreground" aria-label={tr("Отменить")}>
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {replyTo && !editing && (
            <div className="mb-2 flex items-stretch gap-2 rounded-lg bg-secondary/50 border-l-2 border-primary overflow-hidden">
              <div className="flex-1 min-w-0 px-3 py-2">
                <div className="text-xs font-medium text-primary truncate">
                  {replyTo.sender?.username || tr("Ответ")}
                </div>
                {replyTo._quote ? (
                  <div className="text-sm text-muted-foreground flex gap-1">
                    <Quote className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span className="line-clamp-2 break-words">{replyTo._quote}</span>
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground truncate">
                    {replyPreviewText(replyTo)}
                  </div>
                )}
                {/* «Идеи»: реплай админа на идею бот отнесёт автору в его «Долгий ящик»
                    (backend/chat/ideabox.py); остальное в этом чате — внутреннее. */}
                {chatInfo?.kind === "system" && chatInfo?.name === "Идеи" && !!replyTo.forwarded_from && !!readCache<{ is_admin?: boolean }>("user")?.is_admin && (
                  <div className="text-xs text-primary mt-0.5">{tr("Ответ получит автор идеи — в своём «Долгом ящике»")}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="px-3 text-muted-foreground hover:text-foreground"
                aria-label={tr("Отменить ответ")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {mentionHints.length > 0 && !inline && (
            <div className="mb-2 rounded-lg bg-surface-2 border border-border overflow-hidden max-h-64 overflow-y-auto" role="listbox" aria-label={tr("Упомянуть участника")}>
              {mentionHints.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={i === mentionIdx}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => chooseMention(p)}
                  onMouseEnter={() => setMentionIdx(i)}
                  className={cn("w-full flex items-center gap-3 px-3 py-2 text-left active:bg-surface-3", i > 0 && "border-t border-border/60", i === mentionIdx && !isTouchDevice() && "bg-surface-3")}
                >
                  <Aura active={!!(p as { is_online?: boolean }).is_online} owner={p as never} size={32}><Identicon id={p.id} avatarUrl={p.avatar_url} className="w-8 h-8 shrink-0" /></Aura>
                  <span className="min-w-0 flex-1 text-small font-medium truncate">@{p.username}</span>
                  {(p as { is_bot?: boolean }).is_bot && <Bot className="w-3.5 h-3.5 text-subtle shrink-0" />}
                </button>
              ))}
            </div>
          )}
          {inline && (
            <div className="mb-2 rounded-lg bg-surface-2 border border-border overflow-hidden">
              <div className="px-3 py-1.5 text-caption text-subtle flex items-center gap-1.5">
                <Bot className="w-3.5 h-3.5" />@{inline.bot}{inline.results === null && !inline.error ? ` · ${tr("ищу…")}` : ""}
              </div>
              {inline.error ? (
                <p className="px-3 pb-2 text-small text-subtle">{inline.error}</p>
              ) : inline.results && inline.results.length === 0 ? (
                <p className="px-3 pb-2 text-small text-subtle">{tr("Ничего не нашлось")}</p>
              ) : inline.results && (
                <div className="max-h-64 overflow-y-auto">
                  {inline.results.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void chooseInline(r)}
                      className="w-full flex items-center gap-3 px-3 py-2 text-left active:bg-surface-3 border-t border-border/60"
                    >
                      {r.thumb_url
                        ? <img src={r.thumb_url} alt="" loading="lazy" className="w-14 h-10 rounded object-cover shrink-0 bg-surface-4" />
                        : <span className="w-14 h-10 rounded bg-surface-4 shrink-0" />}
                      <span className="min-w-0 flex-1">
                        <span className="block text-small font-medium truncate">{r.title}</span>
                        {r.description && <span className="block text-caption text-subtle truncate">{r.description}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {emojiHints && !inline && !mentionHints.length && (
            <div className="mb-2 flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label={tr("Свои эмодзи")}>
              {emojiHints.items.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => pickEmojiHint(e)}
                  aria-label={e.emoji}
                  aria-pressed={emojiPicked === e.id}
                  className={cn("shrink-0 w-11 h-11 rounded-lg bg-surface-4 p-1.5 active:scale-90 transition-transform", emojiPicked === e.id && "ring-2 ring-primary")}
                >
                  <CustomEmoji url={e.file_url} alt={e.emoji} repaint={e.repaint} loop={false} className="inline-block w-full h-full object-contain" />
                </button>
              ))}
            </div>
          )}
          {stickerHints.length > 0 && !inline && !mentionHints.length && (
            <div className="mb-2 flex gap-1.5 overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label={tr("Стикеры по макросу")}>
              {stickerHints.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    // Слово-макрос из поля убираем: оно было командой, а не текстом.
                    const t = draftRef.current; const tok = lastToken(t);
                    setDraft(tok ? t.slice(0, t.length - tok.length).replace(/\s+$/, "") : t);
                    setStickerHints([]);
                    void sendSticker({ id: s.id, file_url: s.file_url, emoji: s.emoji, pack: s.pack });
                  }}
                  className="shrink-0 snap-start w-14 h-14 rounded-lg bg-surface-4 p-1 active:scale-90 transition-transform"
                >
                  <StickerView url={s.file_url} alt={s.keyword} className="w-full h-full object-contain" />
                </button>
              ))}
            </div>
          )}
          {scheduled.length > 0 && (
            <button type="button" onClick={() => setScheduledOpen(true)}
              className="mb-2 w-full flex items-center gap-2 rounded-lg bg-surface-4 px-3 py-2 text-small text-left active:opacity-80">
              <Clock className="w-4 h-4 text-primary shrink-0" />
              <span className="flex-1 min-w-0 truncate">
                {tr("Отложенные: {n}", { n: scheduled.length })} · {fmtWhen(new Date(scheduled[0].send_at))}
              </span>
              {scheduled.some((x) => x.error) && <span className="text-caption text-destructive shrink-0">{tr("не ушло")}</span>}
            </button>
          )}
          {undoBar && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-foreground text-background px-3 py-2">
              <span className="text-sm">{undoBar.ids.length > 1 ? tr("Удалено сообщений: {n}", { n: undoBar.ids.length }) : tr("Сообщение удалено")}</span>
              <button type="button" onClick={undoDelete} className="text-sm font-semibold underline">{tr("Отменить")}</button>
            </div>
          )}
          {attachments.length > 10 && (
            <p className="mb-1 text-caption text-subtle">
              {tr("Выбрано {n} — уйдут по 10 в сообщении", { n: attachments.length })}
            </p>
          )}
          {attachments.length > 0 && (
            <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
              {attachments.map((a) => (
                <div key={a.id} className="relative shrink-0 w-20 h-20 rounded-lg overflow-hidden bg-secondary border border-border">
                  {a.mode === "photo" ? (
                    // Тап по фото — редактор: рисовалка, кадр, поворот (PhotoEditor).
                    <button type="button" onClick={() => setEditFor(a)} className="w-full h-full" aria-label={tr("Редактировать фото")}>
                      <img src={a.url} alt="" className="w-full h-full object-cover" />
                      <span className="absolute bottom-0.5 left-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center"><Pencil className="w-3 h-3" /></span>
                    </button>
                  ) : a.mode === "video" ? (
                    <AttachVideoPreview src={a.url} />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-1 px-1 text-center">
                      {a.mode === "audio" ? <Music2 className="w-5 h-5 text-primary" /> : <FileText className="w-5 h-5 text-primary" />}
                      <span className="text-[10px] leading-tight text-muted-foreground line-clamp-2 break-all">{a.file.name}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => dropAttachment(a.id)}
                    className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center"
                    aria-label={tr("Убрать {name}", { name: a.file.name })}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          

          {(recording || recPhase !== "idle") && (
            <RecordingBar locked={recLocked} video={recordKind === "video"} seconds={recSeconds}
              phase={recPhase} cancel={cancelArmed} progress={lockProgress} finish={finishLocked} />
          )}

          {/* Мини-приложение бота — кнопкой над полем ввода, как меню бота. */}
          {peer?.is_bot && peer.webapp_url && !saved && (
            <button
              type="button"
              onClick={() => void openMiniApp({ botId: peer.id, botName: peer.username, chatId: chatId || undefined })}
              className="mb-2 w-full h-10 rounded-md border border-border bg-surface-2 text-small font-medium flex items-center justify-center gap-2 active:opacity-80"
            >
              <LayoutGrid className="w-4 h-4 text-primary" /> {peer.webapp_title || tr("Открыть приложение")}
            </button>
          )}

          {/* Р.Ё.В: пока держим кнопку — видно, что идёт вибрация у собеседника. */}
          {roving && (
            <div className="mb-2 flex items-center gap-3 px-3 py-2 border-2 border-primary bg-primary/10">
              <Vibrate className="w-4 h-4 text-primary shrink-0 animate-pulse" />
              <span className="text-xs text-muted-foreground flex-1 truncate">
                {tr("Р.Ё.В — держите, у собеседника вибрирует")}
              </span>
            </div>
          )}

          {(stickersOpen || (stickersWarm && active && !isMobile)) && !mintM && (
            <div ref={panelRef} className={cn("mb-2 rounded-xl border border-border bg-card overflow-hidden", !stickersOpen && "hidden")}>
              <Suspense fallback={null}><StickerPicker
                onSelect={(sticker, effect) => { setStickersOpen(false); void sendSticker(sticker, effect); }}
                sounds={sounds}
                selectedSoundId={selectedSound?.id ?? null}
                onSelectSound={(sound) => { setSelectedSound(sound); if (sound) setStickersOpen(false); }}
                onSelectAction={!saved && !isSecret ? pickAction : undefined}
                onInsertEmoji={(emoji, custom) => insertEmoji(emoji, custom, { focus: !isTouchDevice() })}
                standardEmoji={!isMobile}
                onDraw={!isSecret ? () => { setStickersOpen(false); setGraffiti("draw"); } : undefined}
              /></Suspense>
            </div>
          )}

          {recExpanded && !hasDraft && !recording && recPhase === "idle" && !recLocked && (
            <div className="rec-options mb-2 flex items-center justify-center gap-1.5">
              <button type="button" onClick={() => void startHandsFree()} disabled={uploading}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-2 border border-border"
                aria-label={tr("Записать без рук")} title={tr("Записать без рук")}>
                <Lock className="h-4 w-4" />
              </button>
              <CameraSelector numbered={numberedCameras} facing={facing} select={setFacing} disabled={uploading} />
              <button type="button" onClick={toggleNoteFlip} disabled={uploading}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-2 border border-border"
                aria-label={tr("Сменить форму видео")} title={tr("Сменить форму видео")}>
                <VideoNoteShapeIcon shape={noteShape} size={18} />
              </button>
            </div>
          )}
          <div style={recLocked || recPhase === "finishing" ? { display: "none" } : undefined}
            className={cn("flex gap-2 items-end", (mintM || mintDesktop) && "mint-compose")}>
            <input ref={photoInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => handlePick(e, "photo")} />
            <input ref={videoInputRef} type="file" accept="video/*" multiple className="hidden" onChange={(e) => handlePick(e, "video")} />
            <input ref={audioInputRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac" multiple className="hidden" onChange={(e) => handlePick(e, "audio")} />
            <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => handlePick(e, "file")} />

            {/* В «Мяте» скрепка живёт внутри поля ввода — прячется вместе с ним. */}
            <div ref={attachWrapRef} className={cn("mint-attach-wrap relative shrink-0", recExpanded && !hasDraft && mintM && "hidden")}>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setAttachMenuOpen((v) => !v)}
                disabled={uploading}
                className="ui-compose-btn h-11 w-11 rounded-md bg-surface-2 md:bg-transparent border border-border text-foreground hover:bg-surface-3"
                aria-label={tr("Прикрепить")}
              >
                {(mintM || mintDesktop) ? <MintIcon name="attach" size={[19, 18]} /> : <Paperclip className="w-5 h-5" />}
              </Button>
              {attachMenuOpen && (
                <AnchoredMenu ref={attachMenuRef} anchor={attachWrapRef} align={(mintM || mintDesktop) ? "right" : "left"} className="w-56">
                  {peer && !peer.is_bot && !saved && showPurchases && (
                    <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                      onClick={() => { setAttachMenuOpen(false); setGiftsOpen(true); }}>
                      <Gift className="w-4 h-4 text-amber-400" /> {tr("Подарок")}
                    </button>
                  )}
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachMenuOpen(false); photoInputRef.current?.click(); }}>
                    <ImageIcon className="w-4 h-4 text-primary" /> {tr("Фото")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachMenuOpen(false); videoInputRef.current?.click(); }}>
                    <Video className="w-4 h-4 text-primary" /> {tr("Видео")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachMenuOpen(false); audioInputRef.current?.click(); }}>
                    <Music2 className="w-4 h-4 text-primary" /> {tr("Музыка с устройства")}
                  </button>
                  {!isSecret && (
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachMenuOpen(false); hideKeyboard(); setTrackPickerOpen(true); }}>
                    <ListMusic className="w-4 h-4 text-primary" /> {tr("Из моей музыки")}
                  </button>
                  )}
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachMenuOpen(false); fileInputRef.current?.click(); }}>
                    <FileText className="w-4 h-4 text-primary" />{tr("Файл")}</button>
                  {!isSecret && (
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachMenuOpen(false); hideKeyboard(); setGraffiti("pick"); }}>
                    <Brush className="w-4 h-4 text-primary" /> {tr("Граффити")}
                  </button>
                  )}
                  {!isSecret && (
                  <button type="button" className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary"
                    onClick={() => { setAttachMenuOpen(false); hideKeyboard(); setGeoOpen(true); }}>
                    <MapPin className="w-4 h-4 text-primary" /> {tr("Геопозиция")}
                  </button>
                  )}
                </AnchoredMenu>
              )}
            </div>

            {!isSecret && (
            <Button
              variant="outline"
              size="icon"
              // На телефоне — либо панель, либо клавиатура: открываем панель — прячем клавиатуру.
              onClick={() => { if (!stickersOpen && isTouchDevice()) keyboardToPanel(); setStickersOpen((v) => !v); }}
              className="mint-stk ui-compose-btn h-11 w-11 shrink-0 rounded-md bg-surface-2 md:bg-transparent border border-border text-foreground hover:bg-surface-3"
              aria-label={tr("Стикеры")}
            >
              {(mintM || mintDesktop) ? <MintIcon name="sticker" size={[18, 20]} className="mint-ink" /> : <Smile className="w-5 h-5" />}
            </Button>
            )}

            <div className={cn("mint-field-wrap flex-1 relative", recExpanded && !hasDraft && "hidden", fieldAnimRef.current && !recExpanded && "rec-field-in")}>
              {/* Поле растёт под текст до четырёх строк: раньше это был
                  однострочный input (проп multiline ничего не делал), и
                  длинное сообщение набиралось вслепую. */}
              <textarea
                ref={textareaRef}
                placeholder={tr("Сообщение")}
                defaultValue=""
                rows={1}
                // Явно: без этих атрибутов iOS не включал автоисправление и
                // подсказки в поле сообщения, хотя по умолчанию они должны быть.
                // На Android проверка орфографии WebView выключена (main.tsx):
                // её меню по тапу в слово прятало клавиатуру.
                autoCorrect="on"
                autoCapitalize="sentences"
                spellCheck={!/Android/i.test(navigator.userAgent)}
                enterKeyHint={isTouchDevice() ? "enter" : "send"}
                onPaste={onPasteFile}
                // Телефон: либо клавиатура, либо панель выбора — тап по полю (или
                // фокус из «Ответить») закрывает панель. На десктопе панель живёт
                // рядом с полем, и вставка эмодзи сама возвращает в него фокус.
                // По фокусу, а не по нажатию: убери панель на нажатии — поле съедет из-под
                // пальца, mousedown придёт в ленту и снимет фокус. Сама панель уходит
                // в такт выезду клавиатуры (panelToKeyboard). Фокус уже в поле — по клику.
                onFocus={panelToKeyboard}
                onClick={panelToKeyboard}
                onChange={(e) => {
                  // «Печатает…» у собеседников; стёр всё — перестал (lib/chatActivity).
                  reportActivity(chatId, e.target.value.trim() ? "typing" : "stop");
                  trackCustomEdit(draftRef.current, e.target.value, e.target.selectionEnd);
                  draftRef.current = e.target.value;
                  // setState с тем же значением React пропускает — перерисовка
                  // только на границе «пусто ↔ есть текст».
                  setHasDraft(!!e.target.value.trim());
                  fitTextarea();
                  updateStickerHints(e.target.value);
                  updateEmojiHints(e.target.value, e.target.selectionEnd);
                  updateInline(e.target.value);
                  updateMentions();
                  scheduleDraftSave();
                  syncMirror();
                }}
                onSelect={() => { if (mentionHints.length || mentionAtRef.current) updateMentions(); }}
                onKeyDown={(e) => {
                  // Идёт набор слога (корейский, японский, китайский — IME):
                  // клавиши его, не наши. Enter тут подтверждает слог — раньше
                  // он же отправлял сообщение, поле очищалось, и IME дописывал
                  // последний слог в пустое поле — он уходил ещё раз (баг-репорт
                  // ce7c7c23, Chrome на Mac). 229 — Safari: у подтверждающего
                  // Enter isComposing уже false.
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (mentionHints.length) {
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      const n = mentionHints.length;
                      setMentionIdx((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                      return;
                    }
                    if ((e.key === "Enter" && !e.shiftKey && !isTouchDevice()) || e.key === "Tab") {
                      e.preventDefault();
                      chooseMention(mentionHints[Math.min(mentionIdx, mentionHints.length - 1)]);
                      return;
                    }
                    if (e.key === "Escape") { e.preventDefault(); mentionAtRef.current = null; setMentionHints([]); return; }
                  }
                  // Форматирование с клавиатуры: ⌘/Ctrl+B, I, U; с Shift: X —
                  // зачёркнутый, M — моноширинный, P — спойлер.
                  if ((e.metaKey || e.ctrlKey) && !e.altKey) {
                    const k = e.key.toLowerCase();
                    const map: Record<string, EntityType> = e.shiftKey
                      ? { x: "strike", m: "code", p: "spoiler", ч: "strike", ь: "code", з: "spoiler" }
                      : { b: "bold", i: "italic", u: "underline", и: "bold", ш: "italic", г: "underline" };
                    const t = map[k];
                    const ta = textareaRef.current;
                    if (t && ta && ta.selectionStart !== ta.selectionEnd) {
                      e.preventDefault();
                      applyFormat(t);
                      return;
                    }
                  }
                  // На телефоне Enter — перенос строки (отправка кнопкой), на
                  // десктопе — отправка, Shift+Enter — перенос.
                  if (e.key === "Enter" && !e.shiftKey && !isTouchDevice()) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                disabled={uploading}
                className={cn("ui-compose-field w-full resize-none overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden bg-surface-2 md:bg-background border border-border rounded-md px-3.5 py-[11px] text-body focus:outline-none focus:border-amber placeholder:text-muted-foreground", mirror && "compose-has-custom")}
                style={{ maxHeight: "6.5rem" }}
              />
              {mirror && <ComposeMirror text={mirror.text} ranges={mirror.ranges} target={textareaRef} />}
            </div>
            
            {hasDraft || attachments.length || selectedSound ? (
              <Button
                // Тап по кнопке не должен снимать фокус с поля: иначе клавиатура
                // прячется и тут же возвращается (focus() ниже), а обработчик
                // клавиатуры дважды дёргает ленту — в баг-репорте это «клавиатура
                // моргает» и «артефакты при отправке». На iOS preventDefault на
                // pointerdown фокус не удерживает — только на touch-событиях;
                // отменённый touchstart заодно гасит синтетический click, поэтому
                // на касании отправляем из touchend, а onClick остаётся мыши.
                onClick={() => { if (Date.now() - touchSentRef.current > 500) sendMessage(); }}
                onMouseDown={(e) => e.preventDefault()}
                // Удержание — меню эффектов (lib/effects); на компьютере — правый клик.
                onTouchStart={(e) => { e.preventDefault(); sendTouchStart(e); startSendHold(e.currentTarget); }}
                onTouchMove={sendTouchMove}
                onTouchEnd={(e) => {
                  e.preventDefault(); sendTouchDone();
                  if (endSendHold()) return;
                  if (uploading) return;
                  if (!draftRef.current.trim() && !attachments.length && !selectedSound) applog.warn(`send: нажатие, но отправлять нечего ${sendTouchState()}`);
                  touchSentRef.current = Date.now(); sendMessage();
                }}
                // iOS иногда забирает касание себе (убрать подсказку или меню над
                // полем) — тогда вместо touchend приходит touchcancel, и нажатие
                // пропадало: «не срабатывала, пока не переставил курсор». Короткое
                // касание почти без движения — это нажатие: отправляем. Прокрутка
                // или смахивание, начатые на кнопке, — с движением, их не трогаем.
                onTouchCancel={() => {
                  const { ms, moved } = sendTouchDone();
                  const held = endSendHold();
                  applog.warn(`send: касание отменено системой через ${ms} мс, сдвиг ${moved}px${held ? ", было удержание" : ""} ${sendTouchState()}`);
                  if (held || uploading || ms > 300 || moved > 10) return;
                  touchSentRef.current = Date.now(); sendMessage();
                }}
                onContextMenu={(e) => { e.preventDefault(); if (canHoldSend()) setSendFx(e.currentTarget.getBoundingClientRect()); }}
                disabled={uploading}
                aria-label={tr("Отправить")}
                className="ui-compose-send h-11 w-11 p-0 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
                size="icon"
              >
                {uploading ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : mintM ? <MintIcon name="send" size={[10, 18]} className="ml-[2px]" /> : (
                  <Send className="w-4 h-4" />
                )}
              </Button>
            ) : (
              <>
                {recExpanded ? (
                  <div className={cn("flex-1 flex items-end justify-around gap-2 min-w-0", recClosing && "rec-panel-out")}>
                    {/* Голосовое. */}
                    <span className="rec-item relative shrink-0" style={recItemStyle(recN - 1)}>
                      {recButton("audio")}
                    </span>
                    {/* Видеосообщение. */}
                    <span className="rec-item relative shrink-0" style={recItemStyle(recN - 2)}>
                      {recButton("video")}
                    </span>
                    {onRov && !saved && <span className="rec-item relative shrink-0" style={recItemStyle(1)}>{recButton("rov")}</span>}
                    <span className="rec-item relative shrink-0" style={recItemStyle(0)}>
                      <button type="button" onClick={collapseRec} disabled={recording || recLocked || recPhase !== "idle" || roving}
                        className="ui-compose-btn h-11 w-11 shrink-0 rounded-md border bg-surface-2 text-foreground border-border flex items-center justify-center disabled:invisible"
                        aria-label={tr("Свернуть")} title={tr("Свернуть")}>
                        <X className="w-5 h-5" />
                      </button>
                    </span>
                  </div>
                ) : (
                  <span className="relative shrink-0 md:ml-3">
                    {recButton("audio", true)}
                  </span>
                )}
              </>
            )}
          </div>
          {/* «Мята»: панель стикеров — шторкой под полем ввода, как в макете. */}
          {(sheetDock ? stickersOpen || dockShown : stickersOpen) && mintM && (
            <div ref={panelRef} className={cn("mint-sticker-sheet", sheetDock && "mint-sticker-dock", !stickersOpen && "pointer-events-none")}>
              <div className="mint-sticker-sheet-inner" style={{ height: sheetDock ? `${sheetKb}px` : `calc(${sheetKb}px - var(--sab, 0px))` }}>
              <Suspense fallback={null}><StickerPicker
                onSelect={(sticker, effect) => { setStickersOpen(false); void sendSticker(sticker, effect); }}
                sounds={sounds}
                selectedSoundId={selectedSound?.id ?? null}
                onSelectSound={(sound) => { setSelectedSound(sound); if (sound) setStickersOpen(false); }}
                onSelectAction={!saved && !isSecret ? pickAction : undefined}
                onInsertEmoji={(emoji, custom) => insertEmoji(emoji, custom, { focus: !isTouchDevice() })}
                standardEmoji={!isMobile}
                onDraw={!isSecret ? () => { setStickersOpen(false); setGraffiti("draw"); } : undefined}
              /></Suspense>
              </div>
            </div>
          )}
        </div>
      </div>
      )}

      <ChatOverlays mobile={isMobile} active={active}>
      <PlaylistPicker
        tracks={playlistFor}
        onClose={() => setPlaylistFor(null)}
      />

      <SendToRoomModal
        open={!!sendToRoomFor}
        messageId={sendToRoomFor?.id || ""}
        kind={sendToRoomFor?.kind || "meme"}
        previewLabel={sendToRoomFor?.label}
        onClose={() => setSendToRoomFor(null)}
      />

      {graffiti && (
        <Suspense fallback={null}><GraffitiSheet draw={graffiti === "draw"} onClose={() => setGraffiti(null)}
          onPick={(sticker) => { setGraffiti(null); void sendSticker(sticker); }} /></Suspense>
      )}

      <ReactionPicker
        open={!!reactFor}
        onClose={() => setReactFor(null)}
        onPick={(key, pick) => { if (reactFor) toggleReaction(reactFor, key, pick); }}
        returnTo={saved ? { path: "/saved" } : { path: "/chat", state: { chatId, kind: chatInfo?.kind, title } }}
      />

      {addOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/60 flex items-start justify-center pt-24 px-4"
          onClick={() => setAddOpen(false)}
        >
          <div
            className="w-full max-w-md bg-card border-2 border-border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-border font-semibold">
              {tr("Добавить в чат")}
            </div>
            <input
              value={addQuery}
              onChange={(e) => searchPeople(e.target.value)}
              placeholder={tr("Имя пользователя")}
              className="w-full bg-secondary/50 px-4 py-3 outline-none"
              autoFocus
            />
            <div className="max-h-64 overflow-y-auto">
              {addResults.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => addParticipant(person)}
                  disabled={adding}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left active:bg-secondary"
                >
                  <Aura active={!!(person as { is_online?: boolean }).is_online} owner={person as never} size={36}><Identicon id={person.id} avatarUrl={person.avatar_url} className="w-9 h-9" /></Aura>
                  <span className="flex-1 truncate">{person.username}</span>
                  <UserPlus className="w-4 h-4 text-muted-foreground" />
                </button>
              ))}
              {addQuery && addResults.length === 0 && (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                  {tr("Никого не нашли")}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="w-full px-4 py-3 text-muted-foreground border-t border-border active:bg-secondary"
            >{tr("Закрыть")}</button>
          </div>
        </div>
      )}

      {/* Компактное меню у курсора (десктоп, правый клик) */}
      {menuMessage && menuPos && (
        <div
          className="fixed inset-0 z-[70]"
          onClick={closeMenu}
          onContextMenu={(e) => { e.preventDefault(); if (!touchInputRef.current) closeMenu(); }}
        >
          <div
            className="fixed min-w-[200px] bg-surface-1 border border-border rounded-lg py-1"
            style={{
              left: Math.max(8, Math.min(menuPos.x, window.innerWidth - 198)),
              top: Math.max(8, Math.min(menuPos.y, window.innerHeight - (menuItems.length * 38 + 16))),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {menuItems.map((it, idx) => (
              <button
                key={idx}
                type="button"
                onClick={it.onClick}
                className={cn(
                  "w-full px-4 py-2 text-left text-sm hover:bg-secondary flex items-center gap-3",
                  it.danger && "text-destructive",
                )}
              >
                <span className="w-4 h-4 shrink-0 flex items-center justify-center opacity-80 [&>svg]:w-4 [&>svg]:h-4">{it.icon}</span>
                {it.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Телефон, долгое удержание: размытая лента, пузырь с реакциями над
          ним и меню под ним (см. MessageContextMenu). */}
      {menuMessage && !menuPos && (() => {
        const anchor = document.querySelector<HTMLElement>(`#msg-${menuMessage.id} [data-bubble]`);
        if (!anchor) return null;
        const isOwn = menuMessage.sender?.id === userId;
        return (
          <MessageContextMenu
            anchor={anchor}
            isOwn={isOwn}
            items={menuItems}
            mine={(menuMessage.reactions || []).filter((r) => r.mine).map(reactionKey)}
            onReact={(emoji) => { const m = menuMessage; closeMenu(); if (!m.pending) toggleReaction(m, emoji); }}
            onMoreReactions={() => { const m = menuMessage; closeMenu(); setReactFor(m); }}
            onClose={closeMenu}
          />
        );
      })()}

      {showPurchases && giftsOpen && peer && (
        <GiftSheet
          peer={{ id: peer.id, username: peer.username, avatar_url: peer.avatar_url, aura_color: peer.aura_color }}
          chatId={chatId}
          onClose={() => setGiftsOpen(false)}
        />
      )}
      {mySoundOpen && chatId && (
        <SoundPicker
          title={tr("Мой звук в этом чате")}
          hint={(peer ? tr("С этим звуком {name} услышит ваши сообщения", { name: peer.username }) : tr("С этим звуком участники услышат ваши сообщения"))
            + (isGroup && chatInfo?.notify_sound ? ` ${tr("Но в группе есть общий звук от админа — он важнее.")}` : "")}
          noneLabel={tr("Как в профиле")}
          own
          current={chatInfo?.my_sound?.id || null}
          onClose={() => setMySoundOpen(false)}
          onPick={async (s) => {
            setMySoundOpen(false);
            try {
              const saved = await api.setChatMySound(chatId, s ? s.id : null);
              setChatInfo((ci) => { if (!ci) return ci; const next = { ...ci, my_sound: saved }; chatInfoCache.set(chatId, next); return next; });
              toast.success(!saved ? tr("Здесь — как в профиле") : saved.slug === "silent" ? tr("Здесь ваши сообщения придут без звука")
                : tr("Здесь ваши сообщения звучат как «{name}»", { name: saved.name }));
            } catch (e) {
              toast.error((e as Error)?.message || tr("Не удалось сохранить звук"));
            }
          }}
        />
      )}

      {groupOpen && group && (
        <GroupSettingsModal
          chatId={group.id}
          userId={userId}
          rights={groupRights}
          ownerId={group.creator ?? null}
          initialName={headerTitle || group.name || tr("Группа")}
          initialAvatar={group.avatar_url}
          initialSound={(group as { notify_sound?: NotificationSoundInfo | null }).notify_sound ?? null}
          initialPetLimit={group.pet_limit ?? 3}
          onClose={() => setGroupOpen(false)}
          onUpdated={(patch) => {
            if (patch.name !== undefined) setHeaderTitle(patch.name);
            onGroupUpdated?.();
          }}
        />
      )}

      {searchOpen && (
        <ChatSearchPanel chatId={chatId} onClose={() => setSearchOpen(false)} onPick={(id) => { setSearchOpen(false); void jumpToMessage(id); }} />
      )}
      {profileCard}
      {geoOpen && <LocationSheet onSend={(f) => void sendLocation(f)} onClose={() => setGeoOpen(false)} />}
      {viewersFor && (
        <ViewersSheet messageId={viewersFor} onClose={() => setViewersFor(null)} onOpenProfile={(id) => { if (id !== userId) setViewProfileId(id); }} />
      )}
      {wallpaperOpen && chatInfo && (
        <WallpaperSheet chat={chatInfo} onClose={() => setWallpaperOpen(false)} onChanged={loadChatInfo} />
      )}
      {mediaOpen && chatId && (
        <ChatMediaSheet chatId={chatId} title={title || peer?.username || group?.name || undefined}
          onClose={() => setMediaOpen(false)} onJump={(id) => { setMediaOpen(false); void jumpToMessage(id); }} />
      )}
      {schedulePick && (
        <SchedulePicker title={tr("Отложенная отправка")} busy={scheduleBusy}
          onClose={() => setSchedulePick(null)} onPick={(d) => void scheduleSend(d, schedulePick.silent)} />
      )}
      {moveFor && (
        <SchedulePicker title={tr("Перенести отправку")} initial={new Date(moveFor.send_at)} busy={scheduleBusy}
          onClose={() => setMoveFor(null)} onPick={(d) => void moveScheduled(moveFor, d)} />
      )}
      {scheduledOpen && (
        <ScheduledList items={scheduled} onClose={() => setScheduledOpen(false)}
          onSendNow={(x) => void sendScheduledNow(x)} onMove={(x) => setMoveFor(x)} onDelete={(x) => void deleteScheduled(x)} />
      )}
      {sendFx && (
        <EffectMenu preview={draftRef.current.trim() ? parseMarkupWithEmoji(draftRef.current, customRef.current) : null} onClose={closeSendFx} effects={canSendFx() && effectsFit(draftRef.current)}
          effectsNote={canSendFx() && !effectsFit(draftRef.current) ? tr("Эффекты — для сообщений до {n} знаков").replace("{n}", String(EFFECT_TEXT_MAX)) : undefined}
          actions={[
            { key: "silent", icon: <BellOff className="w-5 h-5" />, label: tr("Без звука"), hint: tr("Уведомление придёт без звука"),
              onPick: () => { pickSendFx(); void sendMessage(undefined, { silent: true, refocus: false }); } },
            ...(canSchedule() ? [{ key: "later", icon: <Clock className="w-5 h-5" />, label: tr("Отложить"), hint: tr("Отправится в выбранное время"),
              onPick: () => { pickSendFx(); setSchedulePick({ silent: false }); } }] : []),
          ]}
          onPick={(fx) => { pickSendFx(); void sendMessage(fx, { refocus: false }); }} />
      )}
      {translateOpen && (
        <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end md:items-center md:justify-center" onClick={() => setTranslateOpen(false)}>
          <div className="bg-card border-t-2 md:border-2 border-border md:rounded-lg w-full md:w-[420px] pad-safe-bottom p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2"><span className="font-semibold flex-1">{tr("Перевод")}</span>
              <button type="button" onClick={() => setTranslateOpen(false)} aria-label={tr("Закрыть")}><X className="w-5 h-5" /></button></div>
            {!trSettings ? <p className="text-small text-subtle">{tr("Загрузка…")}</p> : (
              <>
                {!trSettings.available && <p className="text-small text-subtle">{tr("Перевод пока не настроен")}</p>}
                {trSettings.available && !trSettings.is_group && trSettings.peer_language && trSettings.peer_language === trSettings.my_language && (
                  <p className="text-small text-subtle">{tr("У вас с собеседником один язык — переводить нечего.")}</p>
                )}
                {trSettings.available && trSettings.is_group && (trSettings.peer_languages || []).every((l) => l === trSettings.my_language) && (
                  <p className="text-small text-subtle">{tr("У всех участников ваш язык — переводить нечего.")}</p>
                )}
                {(trSettings.is_group
                  ? ([["translate_out", tr("Переводить мои сообщения на языки участников")], ["translate_in", tr("Переводить сообщения участников на мой язык")]] as const)
                  : ([["translate_out", tr("Переводить мои сообщения на язык собеседника")], ["translate_in", tr("Переводить сообщения собеседника на мой язык")]] as const)
                ).map(([k, label]) => (
                  <label key={k} className="flex items-center gap-3 py-2">
                    <input type="checkbox" className="w-5 h-5 accent-primary shrink-0" checked={!!trSettings[k]}
                      onChange={async (e) => {
                        const v = e.target.checked;
                        setTrSettings({ ...trSettings, [k]: v });
                        try { setTrSettings(await api.setChatTranslate(chatId!, { [k]: v })); } catch { toast.error(tr("Не удалось сохранить")); }
                      }} />
                    <span className="text-body">{label}</span>
                  </label>
                ))}
                <p className="text-caption text-subtle">
                  {tr("Ваш язык")}: {LANG_NAMES[(trSettings.my_language as Lang) || "ru"]} · {trSettings.is_group ? tr("в группе") : tr("у собеседника")}: {
                    (trSettings.is_group ? (trSettings.peer_languages || []) : [trSettings.peer_language || "ru"]).map((l) => LANG_NAMES[(l as Lang)] || l).join(", ")
                  }
                </p>
              </>
            )}
          </div>
        </div>
      )}
      {secretIntroOpen && peer && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4 overflow-y-auto" onClick={() => !secretBusy && setSecretIntroOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md">
            <SecretChatIntro mode="create" peerName={peer.username} busy={secretBusy}
              onConfirm={createSecret} onCancel={() => setSecretIntroOpen(false)} />
          </div>
        </div>
      )}
      {keyOpen && skey && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4" onClick={() => setKeyOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} className="ui-card rounded-lg bg-surface-2 border border-border p-5 w-full max-w-sm text-center">
            <KeyRound className="w-7 h-7 mx-auto text-online" />
            <p className="mt-2 text-h2 text-foreground">{tr("Ключ шифрования")}</p>
            <p className="mt-3 text-[28px] leading-snug tracking-wider">{fingerprintEmoji(skey.fp)}</p>
            <p className="mt-3 font-mono text-small text-foreground break-words">{skey.fp}</p>
            <p className="mt-3 text-caption text-subtle leading-relaxed">
              {tr("Если у {name} на экране то же самое — переписку никто не подменил. Сверьте голосом или при встрече.", { name: peer?.username || tr("собеседника") })}
            </p>
            <button type="button" onClick={() => setKeyOpen(false)} className="mt-4 h-10 w-full rounded-md border border-border text-body active:bg-surface-3">{tr("Закрыть")}</button>
          </div>
        </div>
      )}

      {/* Пересылка: выбрать чат. Список приходит из Chat.tsx (там он уже есть),
          «Избранное» — первой строкой. */}
      {/* «Удалить N сообщений?» из режима выбора: у себя — всегда, у всех —
          если все свои или есть право группы «Удалять чужие сообщения». */}
      {deleteAsk && (() => {
        const n = deleteAsk.length;
        const canAll = groupRights.includes("delete") || deleteAsk.every((m) => m.sender?.id === userId);
        const go = (scope: "me" | "all") => { const list = deleteAsk; setDeleteAsk(null); setSelected(null); startDelete(list, scope); };
        return (
          <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end md:items-center md:justify-center" onClick={() => setDeleteAsk(null)}>
            <div role="alertdialog" aria-modal="true"
              className="bg-card border-t-2 md:border-2 border-border md:rounded-lg w-full md:w-[380px] p-4 pad-safe-bottom space-y-2"
              onClick={(e) => e.stopPropagation()}>
              <p className="text-body font-semibold pb-1">{n > 1 ? tr("Удалить сообщения: {n}?", { n }) : tr("Удалить сообщение?")}</p>
              {canAll && (
                <button type="button" onClick={() => go("all")}
                  className="w-full h-11 rounded-md bg-destructive text-white text-small font-medium flex items-center justify-center gap-2 active:opacity-80">
                  <Trash2 className="w-4 h-4" />{tr("Удалить у всех")}</button>
              )}
              <button type="button" onClick={() => go("me")}
                className={cn("w-full h-11 rounded-md text-small font-medium flex items-center justify-center gap-2 active:opacity-80",
                  canAll ? "bg-surface-4 text-foreground" : "bg-destructive text-white")}>
                <Trash2 className="w-4 h-4" />{tr("Удалить у себя")}</button>
              <button type="button" onClick={() => setDeleteAsk(null)}
                className="w-full h-11 rounded-md bg-surface-4 text-foreground text-small font-medium active:opacity-80">{tr("Отмена")}</button>
            </div>
          </div>
        );
      })()}
      {actionFor && (
        <ActionSheet title={tr("Действие для {name}", { name: actionFor.username })} onClose={() => setActionFor(null)}
          onPick={(a) => { const t = actionFor; setActionFor(null); void sendAction(a, t.id); }} />
      )}
      {actionTargetPick && (
        <div className="fixed inset-0 z-[80] bg-black/60 flex flex-col justify-end md:items-center md:justify-center" onClick={() => setActionTargetPick(null)}>
          <div className="bg-card border-t-2 md:border-2 border-border md:rounded-lg w-full md:w-[420px] max-h-[70%] flex flex-col pad-safe-bottom" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0">
              <span className="text-xl">{actionTargetPick.emoji}</span>
              <span className="font-semibold flex-1">{tr("{name} — кому?", { name: actionName(actionTargetPick, myLang) })}</span>
              <button type="button" onClick={() => setActionTargetPick(null)} aria-label={tr("Закрыть")}><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
              {(group?.participants || []).filter((p) => p.id !== userId).map((p) => (
                <button key={p.id} type="button" onClick={() => { const a = actionTargetPick; setActionTargetPick(null); void sendAction(a, p.id); }}
                  className="w-full min-h-12 px-3 rounded-md flex items-center gap-3 text-left bg-surface-4 active:opacity-70">
                  <Identicon id={p.id} avatarUrl={p.avatar_url} className="w-8 h-8" />
                  <span className="flex-1 min-w-0 truncate text-body">{p.username}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {reportFor && (
        <ReportSheet target={{ type: "message", id: reportFor.id }} title={tr("Жалоба на сообщение")} onClose={() => setReportFor(null)} />
      )}
      {editFor && (
        <Suspense fallback={null}><PhotoEditor file={editFor.file} onCancel={() => setEditFor(null)} onDone={(f) => void applyEdit(editFor, f)} /></Suspense>
      )}
      {trackPickerOpen && <TrackPicker onPick={(t) => void sendTrack(t)} onClose={() => setTrackPickerOpen(false)} />}
      {selectFor && (
        <SelectTextSheet
          original={selectFor.content || ""}
          translation={selectFor.translations?.[myLang] && selectFor.translations[myLang] !== selectFor.content ? selectFor.translations[myLang] : null}
          showTranslation={!showOrig.has(selectFor.id)}
          canQuote={!selectFor.pending && !selectFor._failed}
          onQuote={(q) => quoteFragment(selectFor, q)}
          onCopy={(t) => { void copyText(t); setSelectFor(null); }}
          onClose={() => setSelectFor(null)}
        />
      )}
      {forwardFor && (
        <ShareToChat
          open
          text=""
          title={forwardFor.length > 1 ? tr("Переслать {n}", { n: forwardFor.length }) : tr("Переслать")}
          includeChannels
          excludeChatId={chatId}
          onClose={() => setForwardFor(null)}
          onSend={(targets, comment) => forwardToTargets(forwardFor, targets, comment)}
          // Наружу — текстом сообщений; вложения через системное «Поделиться»
          // не уходят, для них есть «Сохранить» у файла.
          onShareOutside={forwardFor.some((m) => (m.content || "").trim()) ? async () => {
            const text = forwardFor.map((m) => (m.content || "").trim()).filter(Boolean).join("\n\n");
            const nav = navigator as Navigator & { share?: (d: any) => Promise<void> };
            if (typeof nav.share === "function") {
              try { await nav.share({ text }); return; } catch (e: any) { if (e?.name === "AbortError") return; }
            }
            try { await writeClipboard(text); toast.success(tr("Текст скопирован")); } catch { toast.error(tr("Не удалось поделиться")); }
          } : undefined}
        />
      )}

      {viewer && (
        <Suspense fallback={null}><ImageViewer
          items={viewer.items}
          index={viewer.index}
          onIndex={(i) => setViewer((v) => (v ? { ...v, index: i } : v))}
          localMap={localImagesRef.current}
          onClose={() => setViewer(null)}
          actions={[
            { label: tr("Переслать"), icon: <Forward className="w-5 h-5 text-subtle" />, onClick: () => {
              const cur = viewer.items[viewer.index];
              const m = messages.find((x) => x.id === cur?.messageId);
              setViewer(null);
              if (m) { setForwardFor([m]); }
            } },
            { label: tr("Добавить в сохранёнки"), icon: <Bookmark className="w-5 h-5 text-primary" />, onClick: async () => {
              const cur = viewer.items[viewer.index];
              if (!cur) return;
              try {
                const r = await api.addSavedImage(cur.messageId);
                toast.success(r.already ? tr("Уже в сохранёнках") : tr("Добавлено в сохранёнки"), { description: tr("Сохранёнки лежат в профиле — кому они видны, настраивается в разделе «Конфиденциальность»") });
              } catch (e: any) { toast.error(e?.message || tr("Не удалось сохранить")); }
            } },
            { label: tr("Скачать"), icon: <Download className="w-5 h-5 text-subtle" />, onClick: async () => {
              const cur = viewer.items[viewer.index];
              if (!cur) return;
              const url = cur.raw.startsWith("s3://") ? await api.signMedia(cur.raw) : mediaUrl(cur.raw);
              handleSaveFile(url, cur.name);
            } },
          ].filter((a) => !isSecret || a.label === tr("Скачать"))}
        /></Suspense>
      )}
      </ChatOverlays>
      {burst && <MessageEffect key={burst.key} play={burst} onDone={() => setBurst(null)} />}
      {actionFx && <ActionEffect key={actionFx.key} play={actionFx} onDone={() => setActionFx(null)} />}
    </div>
  );
};


const WAVE_BARS = 40;
// Запасная «дорожка», пока волна грузится или если кодек не декодируется.
const FALLBACK_WAVE = Array.from({ length: WAVE_BARS }, (_, i) => 0.25 + ((i * 37) % 16) / 24);

const chatInfoCache = new Map<string, ChatFull>();
/** Секретные чаты, кэш на время работы приложения (не на диске): расшифрованное
 *  содержимое по id и готовые поля вложений с blob-ссылками, плюс последняя
 *  лента каждого чата — повторный вход открывает её сразу. */
const secretPlain = new Map<string, { cipher: string; p: SecretPayload | null }>();
const secretBlobs = new Map<string, Partial<Message>>();
const secretSession = new Map<string, { messages: Message[]; syncedAt: string | null; hasMore: boolean }>();
/** Последняя лента каждого чата в памяти приложения: при возврате в чат она
 *  рисуется в первом же кадре, без паузы на чтение кэша из IndexedDB и пустого
 *  экрана (баг-репорт a95e3fb5: «загрузка при каждом переходе»). Сеть потом
 *  только досинхронизирует. Окно вокруг найденного сюда не кладём. */
const chatMemo = new Map<string, { messages: Message[]; syncedAt: string | null; hasMore: boolean }>();
/** Сообщение из этого чата? Поле chat приходит с сервера; у временных его нет — свои. */
function belongsTo(m: Message, chatId: string): boolean {
  const c = (m as { chat?: string | null }).chat;
  return !c || String(c) === String(chatId);
}
/** Пришедшее с сервера сообщение — сразу в готовом виде, если уже расшифровано. */
function prefillSecret<T extends Message>(m: T): T {
  if (!m.cipher) return m;
  const rec = secretPlain.get(m.id);
  if (!rec || rec.cipher !== m.cipher || !rec.p) return m;
  const base = { ...m, content: rec.p.t, entities: (rec.p.e as TextEntity[] | undefined) ?? null };
  if (!rec.p.m) return { ...base, _ready: true };
  const f = secretBlobs.get(m.id);
  return f ? { ...base, ...f, _ready: true, _sm: null } : m;
}
// Действия, уже показанные эффектом (ActionEffect) на этом устройстве.
const playedActions = new Set<string>((() => { try { return JSON.parse(localStorage.getItem("hyax:actions-fx") || "[]"); } catch { return []; } })());
function markActionsPlayed(ids: string[]) {
  const fresh = ids.filter((id) => !playedActions.has(id));
  if (!fresh.length) return;
  fresh.forEach((id) => playedActions.add(id));
  try { localStorage.setItem("hyax:actions-fx", JSON.stringify([...playedActions].slice(-200))); } catch { /* приватный режим */ }
}
/** Действие эффектом — только свежее: старые при открытии чата не играем. */
const ACTION_FX_FRESH_MS = 2 * 60_000;
const ACTION_FX_SETTLE_MS = 450;
// Уже разыгранные «глюк-стикеры» на этом устройстве — до ответа сервера
// (главная память — effect_seen на сервере, см. markBurstsSeen).
const playedBursts = new Set<string>((() => { try { return JSON.parse(localStorage.getItem("hyax:bursts") || "[]"); } catch { return []; } })());
/** Глюки разыграны: запомнить здесь и на сервере — тогда они не повторятся
 *  ни на других моих устройствах, ни после переустановки. */
function markBurstsSeen(ids: string[]) {
  const fresh = ids.filter((id) => !playedBursts.has(id));
  if (!fresh.length) return;
  fresh.forEach((id) => playedBursts.add(id));
  try { localStorage.setItem("hyax:bursts", JSON.stringify([...playedBursts].slice(-200))); } catch { /* приватный режим */ }
  void api.markEffectsSeen(fresh).catch(() => {});
}


// Скорость воспроизведения голосовых — одна на все сообщения, как в Telegram:
// выбрал 1.5× — следующее голосовое тоже пойдёт на 1.5×.
const VOICE_RATES = [1, 1.5, 2, 0.5];            // короткий тап — по кругу
/** Голосовые длиннее минуты не расшифровываем (сервер: transcribe.TRANSCRIBE_MAX_SECONDS). */
const VOICE_TRANSCRIBE_MAX = 60;
const VOICE_RATES_ALL = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]; // долгое нажатие — список
let voiceRate = 1;

/** Начали записывать своё голосовое или треугольник — чужое голосовое на
 *  паузу (оно в общем плеере): место запомнится, «играть» продолжит оттуда.
 *  Музыку не трогаем. */
const pauseVoicePlayback = () => {
  const t = currentTrack();
  if (t?.kind === "voice" && playerState().playing) void playerToggle();
};

const VoiceBubble = ({ id, url, seconds, play }: { id: string; url: string; seconds: number; own: boolean; play: (at?: number) => void }) => {
  // Звук — в общем плеере (lib/player): пузырь лишь показывает его состояние и
  // управляет им, поэтому при уходе из чата ничего не переключается.
  const current = usePlayerSlice(() => isCurrent(id));
  const playing = usePlayerSlice((s) => isCurrent(id) && s.playing);
  const time = usePlayerSlice((s) => (isCurrent(id) ? s.time : 0));
  // Infinity (WebM из Chrome/Electron без длительности) — тоже «не знаем»:
  // иначе 0 × ∞ давал «NaN:NaN» (баг-репорт afbe1e20).
  const playerDur = usePlayerSlice((s) => (isCurrent(id) && Number.isFinite(s.duration) && s.duration > 0 ? s.duration : 0));
  // Длительность: из файла, а если файл её не знает (запись с MediaRecorder —
  // Infinity) — из сообщения.
  const dur = playerDur || seconds || 0;
  const [rate, setRate] = useState(voiceRate);
  const [rateMenu, setRateMenu] = useState(false);
  const rateHold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rateHeld = useRef(false);
  const applyRate = (next: number) => {
    voiceRate = next;
    setRate(next);
    playerSetRate(next);
  };
  const cycleRate = () => {
    const i = VOICE_RATES.indexOf(voiceRate);
    applyRate(VOICE_RATES[(i + 1) % VOICE_RATES.length]);
  };
  // Кнопка скорости: короткий тап — следующая по кругу, долгое нажатие — список.
  const rateDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    rateHeld.current = false;
    if (rateHold.current) clearTimeout(rateHold.current);
    rateHold.current = setTimeout(() => { rateHeld.current = true; setRateMenu(true); }, 380);
  };
  const rateUp = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (rateHold.current) { clearTimeout(rateHold.current); rateHold.current = null; }
    if (!rateHeld.current) cycleRate();
  };
  // Пока ведут пальцем по волне — показываем палец, а не плеер.
  const [drag, setDragState] = useState<number | null>(null);
  // Ref рядом с состоянием: pointerup может прийти до перерисовки после pointerdown.
  const dragRef = useRef<number | null>(null);
  const setDrag = (v: number | null) => { dragRef.current = v; setDragState(v); };
  const progress = drag ?? (current && dur > 0 ? Math.min(1, time / dur) : 0); // 0..1
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const resolvedUrl = useMediaUrl(url);

  // Настоящая форма волны из файла (с кэшем). Ошибку глушим — останется запас.
  // Длинное голосовое (больше 3 минут) не раскодируем: волна строится из всего
  // файла в памяти, а 15 минут — это ~170 МБ на одно сообщение (iPhone).
  useEffect(() => {
    if (!resolvedUrl || seconds > 180) return;
    let alive = true;
    loadWaveform(resolvedUrl, WAVE_BARS)
      .then((p) => alive && setPeaks(p))
      .catch(() => {});
    return () => { alive = false; };
  }, [resolvedUrl, seconds]);

  /** Перемотка: доля 0..1 от длины. Это голосовое в плеере — встаём на место
   *  (и играем, если стояло на паузе); нет — запускаем с этого места. */
  const seekTo = (frac: number) => {
    const f = Math.min(1, Math.max(0, frac));
    if (current) {
      playerSeek(f * dur);
      if (!playing) void playerToggle();
    } else {
      play(f * (seconds || 0));
    }
  };
  // Волна — дорожка перемотки: тап — в эту точку, можно вести пальцем.
  const waveRef = useRef<HTMLSpanElement>(null);
  const fracAt = (x: number) => {
    const r = waveRef.current?.getBoundingClientRect();
    return r && r.width ? Math.min(1, Math.max(0, (x - r.left) / r.width)) : 0;
  };
  // Касание волны голосового, которое сейчас не в плеере, — пузырю: свайп
  // «ответить» и удержание — меню (раньше волна забирала любой жест, и на
  // голосовое нельзя было ответить свайпом). Короткий тап — играть с этого
  // места. Вести пальцем по волне — когда голосовое уже в плеере; мышь — всегда.
  const passRef = useRef<{ at: number; x: number; y: number } | null>(null);
  const waveDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType !== "mouse" && !current) { passRef.current = { at: performance.now(), x: e.clientX, y: e.clientY }; return; }
    passRef.current = null;
    // Не отдаём жест пузырю: там удержание — меню сообщения, свайп — «ответить».
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* не все платформы */ }
    setDrag(fracAt(e.clientX));
  };
  const waveMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (dragRef.current === null) return;
    e.stopPropagation();
    setDrag(fracAt(e.clientX));
  };
  const waveUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (dragRef.current === null) return;
    e.stopPropagation();
    setDrag(null);
    seekTo(fracAt(e.clientX));
  };

  const toggle = () => {
    if (current) void playerToggle();
    else play();
  };

  const fmt = (t: number) => { const v = Math.max(0, Math.round(Number.isFinite(t) ? t : 0)); return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`; };
  // Играет или перемотано — текущее место, иначе — длина.
  const label = current || drag !== null ? fmt(progress * dur) : fmt(seconds);
  const wave = peaks ?? FALLBACK_WAVE;
  const playedBars = Math.round(progress * wave.length);

  return (
    <div className="flex items-center gap-2 py-1 flex-1 min-w-0">
    <button type="button" onClick={toggle} className="w-9 h-9 shrink-0 flex items-center justify-center bg-black/20" aria-label={playing ? tr("Пауза") : tr("Играть")}>
      {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
    </button>
    {/* Настоящая амплитуда: высота столбика = пик громкости интервала;
        уже проигранная часть ярче. Волна — дорожка перемотки (тап, ведение). */}
    {/* Своя ширина у волны: с кнопкой скорости остаток места сжимался до
        нуля, и столбики с зазорами исчезали совсем. */}
    <span
      ref={waveRef}
      role="slider"
      aria-label={tr("Перемотка")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onPointerDown={waveDown}
      onPointerMove={waveMove}
      onPointerUp={waveUp}
      onPointerCancel={() => setDrag(null)}
      onClick={(e) => {
        e.stopPropagation();
        const p = passRef.current;
        passRef.current = null;
        // Тап, а не удержание (меню — с 450 мс) и не свайп.
        if (p && performance.now() - p.at < 400 && Math.abs(e.clientX - p.x) < 10 && Math.abs(e.clientY - p.y) < 10) seekTo(fracAt(e.clientX));
      }}
      style={{ touchAction: "pan-y" }}
      className="flex-1 min-w-[4.5rem] flex items-center gap-px h-8 cursor-pointer select-none"
    >
      {wave.map((v, i) => (
        <span
          key={i}
          className="flex-1 bg-current rounded-full pointer-events-none"
          style={{
            height: `${Math.max(3, Math.round(v * 22))}px`,
            opacity: i < playedBars ? 0.95 : 0.45,
          }}
        />
      ))}
    </span>
    <span className="text-xs opacity-80 shrink-0 tabular-nums">{label}</span>
    {/* Скорость: тап — 1× → 1.5× → 2× → 0.5× по кругу, долгое нажатие —
        список от 0.5 до 2; выбор общий для всех голосовых. */}
    <span className="relative shrink-0">
      <button
        type="button"
        onPointerDown={rateDown}
        onPointerUp={rateUp}
        onPointerCancel={() => { if (rateHold.current) clearTimeout(rateHold.current); }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setRateMenu(true); }}
        onClick={(e) => e.stopPropagation()}
        style={{ touchAction: "none" }}
        className={cn("h-7 min-w-[2.4rem] px-1.5 rounded-md text-[11px] font-semibold tabular-nums select-none", rate === 1 ? "bg-black/15 opacity-80" : "bg-black/30")}
        aria-label={tr("Скорость {n}×", { n: rate })}
      >
        {rate}×
      </button>
      {rateMenu && (
        <>
          <span className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); setRateMenu(false); }} aria-hidden />
          <span className="absolute z-50 bottom-full right-0 mb-1 w-20 rounded-lg bg-surface-1 border border-border shadow-xl py-1 flex flex-col" onClick={(e) => e.stopPropagation()}>
            {VOICE_RATES_ALL.map((r) => (
              <button
                key={r}
                type="button"
                onClick={(e) => { e.stopPropagation(); applyRate(r); setRateMenu(false); }}
                className={cn("h-8 px-3 text-left text-small tabular-nums active:bg-surface-3", r === rate ? "text-primary font-semibold" : "text-foreground")}
              >
                {r}×
              </button>
            ))}
          </span>
        </>
      )}
    </span>
    </div>
  );
};

/** Под memo: экран чатов держит несколько окон (пул, Избранное) и
 *  перерисовывается при каждой смене выбора — без memo каждое окно отрабатывало
 *  рендер заново. Колбэки из pages/Chat.tsx стабильны (lib/useStable), пинг и
 *  реакции приходят событиями. */
export default memo(ChatWindow);
