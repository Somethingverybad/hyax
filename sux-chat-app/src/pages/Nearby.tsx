import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { toast } from 'sonner';
import {
  ArrowDown,
  ArrowLeft,
  Bluetooth,
  Check,
  CheckCheck,
  Download,
  Eraser,
  Eye,
  FileText,
  Film,
  HelpCircle,
  Image as ImageIcon,
  Laptop,
  Mic,
  MoreVertical,
  Music2,
  Paperclip,
  Pause,
  Play,
  Plug,
  Radio,
  Search,
  Send,
  Smile,
  Smartphone,
  Sparkles,
  Trash2,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import AnchoredMenu from '@/components/AnchoredMenu';
import BottomNav from '@/components/BottomNav';
import ChatRowMenu from '@/components/chat/ChatRowMenu';
import ComposeMirror from '@/components/chat/ComposeMirror';
import CustomEmoji from '@/components/chat/CustomEmoji';
import OfflineEmojiPicker, { type PickedCustomEmojiInfo } from '@/components/chat/OfflineEmojiPicker';
import StickerView from '@/components/chat/StickerView';
import Identicon from '@/components/Identicon';
import { LiquidIsland, LiquidText } from '@/components/LiquidIsland';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { mediaUrl } from '@/api/client';
import { useIsMobile } from '@/hooks/use-mobile';
import { confirmDialog } from '@/lib/confirm';
import { ensureNotifyPermission, showDesktopNotification } from '@/lib/desktopNotify';
import {
  FormattedText,
  parseMarkupWithEmoji,
  type CustomEmojiRange,
  type TextEntity,
} from '@/lib/format';
import { t as tr } from '@/lib/i18n';
import {
  REQUEST_NEARBY_PACK_EVENT,
  openPackPreview,
  type OfflinePackItem,
  type OfflinePackRecord,
} from '@/lib/offlinePacks';
import {
  captureAvatarToDataUrl,
  clearNearbyMessages,
  deleteNearbyChatData,
  loadGuestNickname,
  loadHiddenNearbyPeers,
  loadLocalAvatarDataUrl,
  loadNearbyBlob,
  loadNearbyContacts,
  loadNearbyMessages,
  loadNearbyReadMap,
  saveHiddenNearbyPeers,
  saveLocalAvatarDataUrl,
  saveNearbyMessages,
  saveNearbyReadMap,
  unhideNearbyPeer,
  upsertNearbyContact,
} from '@/lib/nearby/storage';
import { NearbyTransportManager } from '@/lib/nearby/transport';
import type {
  ActiveTransport,
  NearbyContact,
  NearbyMessage,
  NearbyPackRef,
  NearbyPeer,
  NearbyTransportKind,
} from '@/lib/nearby/types';
import { appOnScreen } from '@/lib/onScreen';
import { readCache } from '@/lib/session-cache';
import { playSfx } from '@/lib/sfx';
import { cn } from '@/lib/utils';
import { MintIcon, useMint } from '@/themes/mint';
import { useGlassHeight } from '@/themes/mint/glass';

const TRANSPORT_OPTIONS: Array<{
  id: NearbyTransportKind;
  label: string;
  icon: typeof Sparkles;
}> = [
  { id: 'auto', label: 'Авто', icon: Sparkles },
  { id: 'p2p', label: 'P2P', icon: Radio },
  { id: 'wifi', label: 'Wi-Fi', icon: Wifi },
  { id: 'ble', label: 'BLE', icon: Bluetooth },
];

type GuideTab = 'iphone' | 'mac' | 'hotspot' | 'ble';

const GUIDE_TABS: Array<{ id: GuideTab; label: string; steps: string[] }> = [
  {
    id: 'iphone',
    label: 'iPhone ↔ iPhone',
    steps: [
      'Включите Wi-Fi и Bluetooth на обоих iPhone (подключаться к роутеру или интернету не нужно).',
      'Откройте «Чаты рядом» на обоих телефонах в режиме «Авто» или «P2P».',
      'Разрешите доступ к локальной сети при первом запросе iOS.',
      'Собеседник появится в списке чатов — можно слать текст, голосовые, фото, видео и файлы любого размера (потоковая передача как в AirDrop).',
    ],
  },
  {
    id: 'mac',
    label: 'Mac ↔ iPhone',
    steps: [
      'Подключите Mac и iPhone к одной Wi-Fi сети (интернет не обязателен) или включите Bluetooth и Wi-Fi для P2P.',
      'Откройте «Чаты рядом» на Mac и на iPhone в режиме «Авто».',
      'Устройства найдут друг друга автоматически и обменяются профилями и аватарками.',
      'Файлы и видео передаются напрямую с диска на диск без ограничений по размеру.',
    ],
  },
  {
    id: 'hotspot',
    label: 'Точка доступа',
    steps: [
      'Если рядом нет роутера: включите «Режим модема» на одном из устройств.',
      'Подключите остальные устройства к этой точке доступа.',
      'В режиме «Авто» или «Wi-Fi» все участники появятся в списке чатов автоматически.',
      'При необходимости можно подключить внешний ретранслятор (ws://…) через кнопку «+» в шапке.',
    ],
  },
  {
    id: 'ble',
    label: 'Bluetooth (BLE)',
    steps: [
      'Используется для коротких текстовых сообщений, когда Wi-Fi полностью выключен.',
      'Включите Bluetooth на обоих телефонах и выберите фильтр «BLE» или «Авто».',
      'Для быстрой передачи фото, голосовых и больших видео включите также Wi-Fi (интернет не нужен).',
    ],
  },
];

const SWIPE_LOCK_MS = 320;

const isTouchDevice = () =>
  typeof window !== 'undefined' &&
  ('ontouchstart' in window || navigator.maxTouchPoints > 0);

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

function formatSpeed(bps?: number): string {
  if (!bps || bps <= 0) return '';
  return `${formatBytes(bps)}/с`;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatDayLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return tr('Сегодня');
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yest.getFullYear() &&
    d.getMonth() === yest.getMonth() &&
    d.getDate() === yest.getDate()
  ) {
    return tr('Вчера');
  }
  return d.toLocaleDateString([], { day: 'numeric', month: 'long' });
}

function formatDuration(sec?: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function transportLabel(t?: ActiveTransport): string {
  if (t === 'p2p') return 'P2P';
  if (t === 'wifi') return 'Wi-Fi';
  if (t === 'ble') return 'BLE';
  return 'LAN';
}

function messagePreviewText(m?: NearbyMessage): string {
  if (!m) return tr('Нет сообщений');
  const prefix = m.isMine ? `${tr('Вы')}: ` : m.chatId === 'room' ? `${m.senderName}: ` : '';
  if (m.kind === 'sticker') return `${prefix}${m.stickerMeta?.emoji || '🎭'} ${tr('Стикер')}`;
  if (m.kind === 'image') return `${prefix}📷 ${tr('Фото')}`;
  if (m.kind === 'video') return `${prefix}🎬 ${tr('Видео')}`;
  if (m.kind === 'voice') return `${prefix}🎤 ${tr('Голосовое сообщение')}`;
  if (m.kind === 'file') {
    const isAudio = (m.mimeType || '').startsWith('audio/');
    return `${prefix}${isAudio ? '🎵' : '📎'} ${m.fileName || tr('Файл')}`;
  }
  return `${prefix}${m.text || ''}`;
}

const BIG_CUSTOM_PX = [76, 58, 46] as const;

/** Если сообщение состоит ровно из 1–3 кастомных эмодзи (без обычного текста) — рисуем их крупно без фона пузыря. */
function extractBigCustomEmojis(text?: string, entities?: TextEntity[]): TextEntity[] | null {
  if (!text || !entities?.length) return null;
  if (entities.some((e) => e.type !== 'custom_emoji')) return null;
  const sorted = [...entities]
    .filter((e) => e.type === 'custom_emoji' && e.url && e.length > 0)
    .sort((a, b) => a.offset - b.offset);
  if (sorted.length < 1 || sorted.length > 3) return null;
  let pos = 0;
  for (const e of sorted) {
    if (e.offset < pos) return null;
    if (text.slice(pos, e.offset).trim() !== '') return null;
    pos = e.offset + e.length;
  }
  if (text.slice(pos).trim() !== '') return null;
  return sorted;
}

type NearbyDraftCustomRange = CustomEmojiRange & {
  packId: string;
  packName: string;
  packCount: number;
  repaint?: boolean;
};

/** Компактный плеер голосового сообщения в пузыре (как в обычном чате). */
function VoiceBubblePlayer({ src, durationSec, isOwn }: { src?: string; durationSec?: number; isOwn: boolean }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(durationSec || 0);

  const toggle = () => {
    const el = audioRef.current;
    if (!el || !src) return;
    if (playing) {
      el.pause();
    } else {
      void el.play().catch(() => {});
    }
  };

  const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;

  return (
    <div className="flex items-center gap-2.5 min-w-[180px] max-w-[260px] py-1">
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCur(0);
          }}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDur(d);
          }}
          onTimeUpdate={(e) => setCur(e.currentTarget.currentTime)}
        />
      )}
      <button
        type="button"
        onClick={toggle}
        disabled={!src}
        className={cn(
          'w-9 h-9 rounded-full shrink-0 flex items-center justify-center transition-opacity active:opacity-80 disabled:opacity-40',
          isOwn ? 'bg-black/20 text-current' : 'bg-primary text-primary-foreground',
        )}
        aria-label={playing ? tr('Пауза') : tr('Воспроизвести')}
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>
      <div className="flex-1 min-w-0">
        <div className="h-1.5 rounded-full bg-current/20 overflow-hidden">
          <div
            className="h-full rounded-full bg-current transition-[width] duration-100"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-1 text-[11px] opacity-75 leading-none">
          {formatDuration(playing || cur > 0 ? cur : dur || durationSec)}
        </div>
      </div>
    </div>
  );
}

interface ChatRowItem {
  id: string;
  isRoom: boolean;
  title: string;
  avatar?: string;
  online: boolean;
  transport?: ActiveTransport;
  platform?: string;
  lastMsg?: NearbyMessage;
  unread: number;
  typingName?: string;
}

export default function Nearby() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const mint = useMint();
  const mintM = mint && isMobile;
  const mintDesktop = mint && !isMobile;

  const cachedMe = useMemo(() => readCache<any>('user'), []);
  // У каждого физического устройства должен быть свой уникальный peerId (даже если на Mac и iPhone
  // открыт один и тот же аккаунт WYX), иначе оба устройства отбрасывают пакеты друг друга как self-echo,
  // а длинный UUID ломает лимит 63 байта у Apple MCPeerID(displayName:).
  const myPeerId = useMemo(() => {
    const key = 'wyx_nearby_device_id';
    try {
      const saved = localStorage.getItem(key) || '';
      if (/^d_[a-z0-9]{8}$/.test(saved)) return saved;
      const rand = Math.random().toString(36).replace(/[^a-z0-9]/g, '').padEnd(8, '0').slice(0, 8);
      const next = `d_${rand}`;
      localStorage.setItem(key, next);
      return next;
    } catch {
      const rand = Math.random().toString(36).replace(/[^a-z0-9]/g, '').padEnd(8, '0').slice(0, 8);
      return `d_${rand}`;
    }
  }, []);

  const myName = useMemo(() => {
    if (cachedMe?.username) return String(cachedMe.username);
    return loadGuestNickname() || 'Гость';
  }, [cachedMe]);

  const [myAvatar, setMyAvatar] = useState<string | undefined>(() =>
    loadLocalAvatarDataUrl(String(cachedMe?.id || '')),
  );

  const managerRef = useRef<NearbyTransportManager | null>(null);
  if (!managerRef.current) {
    const m = new NearbyTransportManager(myPeerId);
    m.setLocalName(myName);
    if (myAvatar) m.setLocalAvatar(myAvatar);
    managerRef.current = m;
  }

  const [mode, setMode] = useState<NearbyTransportKind>('auto');
  const [peers, setPeers] = useState<NearbyPeer[]>([]);
  const [contacts, setContacts] = useState<Record<string, NearbyContact>>(() => loadNearbyContacts());
  const [messages, setMessages] = useState<NearbyMessage[]>(() => loadNearbyMessages());
  const [readMap, setReadMap] = useState<Record<string, number>>(() => loadNearbyReadMap());
  const [hiddenPeers, setHiddenPeers] = useState<string[]>(() => loadHiddenNearbyPeers());
  // На телефоне сначала список чатов (как в основном экране «Чаты»), на десктопе — сразу открыт чат справа.
  const [selectedChatId, setSelectedChatId] = useState<string | null>(() => (isMobile ? null : 'room'));
  const selectedChatRef = useRef<string | null>(selectedChatId);
  selectedChatRef.current = selectedChatId;

  // Контекстное меню и свайп удаления чата (как в ChatSidebar)
  const [chatMenu, setChatMenu] = useState<{
    x: number;
    y: number;
    chatId: string;
    title: string;
    isRoom: boolean;
    anchor?: HTMLElement;
  } | null>(null);
  const [swipedChatId, setSwipedChatId] = useState<string | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; id: string } | null>(null);
  const pressTimerRef = useRef<number>(0);
  const swipeLockRef = useRef<number>(0);

  const cancelRowPress = useCallback(() => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = 0;
    }
  }, []);

  const [listFilter, setListFilter] = useState('');
  const [status, setStatus] = useState<{ scanning: boolean; relayConnected: boolean; error?: string }>({
    scanning: false,
    relayConnected: false,
  });
  const [typingByChat, setTypingByChat] = useState<Record<string, { name: string; until: number }>>({});

  // Поле ввода и кастомные эмодзи (как в ChatWindow.tsx)
  const [hasDraft, setHasDraft] = useState(false);
  const draftRef = useRef('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const customRef = useRef<NearbyDraftCustomRange[]>([]);
  const [mirror, setMirror] = useState<{ text: string; ranges: CustomEmojiRange[] } | null>(null);
  const touchSentRef = useRef(0);
  const typingSentAtRef = useRef(0);

  const syncMirror = useCallback(() => {
    const ranges = customRef.current;
    setMirror((prev) =>
      ranges.length
        ? { text: draftRef.current, ranges: ranges.map((r) => ({ ...r })) }
        : prev && null,
    );
  }, []);

  const trackCustomEdit = useCallback((prev: string, next: string, caret?: number | null) => {
    const list = customRef.current;
    if (!list.length || prev === next) return;
    const max = Math.min(prev.length, next.length);
    let pre = 0;
    while (pre < max && prev.charCodeAt(pre) === next.charCodeAt(pre)) pre++;
    let suf = 0;
    while (
      suf < max - pre &&
      prev.charCodeAt(prev.length - 1 - suf) === next.charCodeAt(next.length - 1 - suf)
    ) {
      suf++;
    }
    if (caret != null) {
      suf = Math.min(suf, Math.max(0, next.length - caret));
      pre = Math.min(pre, prev.length - suf, next.length - suf);
    }
    const oldEnd = prev.length - suf;
    const delta = next.length - prev.length;
    customRef.current = list
      .filter((r) => r.offset + r.length <= pre || r.offset >= oldEnd)
      .map((r) => (r.offset >= oldEnd ? { ...r, offset: r.offset + delta } : r));
  }, []);

  // Меню скрепки, стикеров/эмодзи и шапки
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const attachWrapRef = useRef<HTMLDivElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreBtnRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const [emojisOpen, setEmojisOpen] = useState(false);
  const emojiBtnRef = useRef<HTMLButtonElement | null>(null);
  const emojiPanelRef = useRef<HTMLDivElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [awayFromBottom, setAwayFromBottom] = useState(false);

  // Модалки: ретранслятор, инструкция, просмотр фото
  const [relayModalOpen, setRelayModalOpen] = useState(false);
  const [relayInput, setRelayInput] = useState('ws://192.168.4.1:8765');
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>('iphone');
  const [zoomImage, setZoomImage] = useState<{ src: string; name?: string } | null>(null);

  // Запись голосового сообщения
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number>(0);
  const recStartedAtRef = useRef<number>(0);
  const recCancelRef = useRef(false);

  // Скрытые input'ы для вложений
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Ссылки на шапки и скролл для стеклянного размытия Mint
  const sidebarTopRef = useRef<HTMLDivElement | null>(null);
  const chatHeaderRef = useRef<HTMLDivElement | null>(null);
  const composeBarRef = useRef<HTMLDivElement | null>(null);
  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const blobUrlsRef = useRef<Map<string, string>>(new Map());
  const [composeH, setComposeH] = useState(74);

  useGlassHeight(sidebarTopRef, mint && (!isMobile || selectedChatId === null), [isMobile, selectedChatId]);
  useGlassHeight(chatHeaderRef, mintM && selectedChatId !== null, [selectedChatId]);

  // Захват и кэширование собственной аватарки в компактный dataURL для офлайн-обмена
  useEffect(() => {
    const rawUrl = cachedMe?.avatar_url ? mediaUrl(cachedMe.avatar_url) : '';
    if (!rawUrl) return;
    let alive = true;
    void captureAvatarToDataUrl(rawUrl).then((dataUrl) => {
      if (!alive || !dataUrl) return;
      saveLocalAvatarDataUrl(dataUrl, String(cachedMe?.id || ''));
      setMyAvatar(dataUrl);
      managerRef.current?.setLocalAvatar(dataUrl);
    });
    return () => {
      alive = false;
    };
  }, [cachedMe?.avatar_url, cachedMe?.id]);

  // Восстановление blob URL из IndexedDB для полученных/отправленных медиа
  useEffect(() => {
    let cancelled = false;
    const missing = messages.filter((m) => m.blobKey && !m.mediaData && !m.httpUrl);
    if (missing.length === 0) return;
    void (async () => {
      const updates = new Map<string, string>();
      for (const m of missing) {
        if (!m.blobKey) continue;
        const existing = blobUrlsRef.current.get(m.blobKey);
        if (existing) {
          updates.set(m.id, existing);
          continue;
        }
        const blob = await loadNearbyBlob(m.blobKey);
        if (blob && !cancelled) {
          const url = URL.createObjectURL(blob);
          blobUrlsRef.current.set(m.blobKey, url);
          updates.set(m.id, url);
        }
      }
      if (!cancelled && updates.size > 0) {
        setMessages((prev) =>
          prev.map((m) => (updates.has(m.id) ? { ...m, mediaData: updates.get(m.id) } : m)),
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [messages]);

  useEffect(() => {
    const map = blobUrlsRef.current;
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url);
      map.clear();
    };
  }, []);

  // Измерение высоты острова ввода на телефоне
  useEffect(() => {
    const el = composeBarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setComposeH(Math.max(64, el.offsetHeight));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedChatId, emojisOpen, recording]);

  // Закрытие выпадающих меню и панели эмодзи кликом снаружи / клавишей Escape
  useEffect(() => {
    if (!attachMenuOpen && !moreMenuOpen && !emojisOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node | null;
      if (
        attachMenuOpen &&
        t &&
        !attachWrapRef.current?.contains(t) &&
        !attachMenuRef.current?.contains(t)
      ) {
        setAttachMenuOpen(false);
      }
      if (
        moreMenuOpen &&
        t &&
        !moreBtnRef.current?.contains(t) &&
        !moreMenuRef.current?.contains(t)
      ) {
        setMoreMenuOpen(false);
      }
      if (
        emojisOpen &&
        t &&
        !emojiPanelRef.current?.contains(t) &&
        !emojiBtnRef.current?.contains(t)
      ) {
        setEmojisOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAttachMenuOpen(false);
        setMoreMenuOpen(false);
        setEmojisOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [attachMenuOpen, moreMenuOpen, emojisOpen]);

  // Очистка просроченных индикаторов «печатает…»
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingByChat((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.until > now) next[k] = v;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);

  const markChatRead = useCallback((chatId: string | null) => {
    if (!chatId) return;
    setReadMap((prev) => {
      const next = { ...prev, [chatId]: Date.now() };
      saveNearbyReadMap(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (selectedChatId) markChatRead(selectedChatId);
  }, [selectedChatId, markChatRead]);

  // Синхронизация имени и аватарки без перезапуска UDP/Multipeer/BLE-сокетов
  useEffect(() => {
    managerRef.current?.setLocalName(myName);
  }, [myName]);

  useEffect(() => {
    if (myAvatar) managerRef.current?.setLocalAvatar(myAvatar);
  }, [myAvatar]);

  // Запуск транспорта и подписка на события (перезапускается только при смене режима фильтра mode)
  useEffect(() => {
    const manager = managerRef.current!;
    manager.setLocalName(myName);
    if (myAvatar) manager.setLocalAvatar(myAvatar);
    void ensureNotifyPermission();

    manager.setListeners({
      onPeersChange: (list) => setPeers([...list]),
      onContactsChange: (nextContacts) => setContacts({ ...nextContacts }),
      onTyping: ({ chatId, name, active }) => {
        setTypingByChat((prev) => {
          const next = { ...prev };
          if (active) next[chatId] = { name, until: Date.now() + 4500 };
          else delete next[chatId];
          return next;
        });
      },
      onMessage: (msg) => {
        if (!msg.isMine && msg.senderId) {
          setHiddenPeers(unhideNearbyPeer(msg.senderId));
          const updatedContacts = upsertNearbyContact({
            id: msg.senderId,
            name: msg.senderName,
            avatar: msg.senderAvatar,
            lastTransport: msg.transport,
            lastSeen: msg.timestamp,
          });
          setContacts({ ...updatedContacts });
        }

        setTypingByChat((prev) => {
          if (!prev[msg.chatId]) return prev;
          const next = { ...prev };
          delete next[msg.chatId];
          return next;
        });

        setMessages((prev) => {
          const idx = prev.findIndex(
            (x) => x.id === msg.id || (msg.transferId && x.transferId === msg.transferId),
          );
          const next =
            idx >= 0
              ? prev.map((x, i) => (i === idx ? { ...x, ...msg } : x))
              : [...prev, msg];
          saveNearbyMessages(next);
          return next;
        });

        const activeChat = selectedChatRef.current;
        if (activeChat === msg.chatId && appOnScreen()) {
          markChatRead(msg.chatId);
        }

        if (!msg.isMine) {
          playSfx('in');
          const preview =
            msg.kind === 'text'
              ? msg.text || tr('Сообщение')
              : msg.kind === 'sticker'
                ? `${msg.stickerMeta?.emoji || '🎭'} ${tr('Стикер')}`
                : msg.kind === 'image'
                  ? `📷 ${tr('Фото')}`
                  : msg.kind === 'video'
                    ? `🎬 ${tr('Видео')}`
                    : msg.kind === 'voice'
                      ? `🎤 ${tr('Голосовое сообщение')}`
                      : `📎 ${msg.fileName || tr('Файл')}`;
          if (!appOnScreen() || activeChat !== msg.chatId) {
            showDesktopNotification({
              title: msg.chatId === 'room' ? `${msg.senderName} · ${tr('Общая комната')}` : msg.senderName,
              body: preview,
              tag: `nearby:${msg.chatId}`,
              onClick: () => setSelectedChatId(msg.chatId),
            });
          }
        }
      },
      onMessageUpdate: (transferId, patch) => {
        setMessages((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (m.transferId !== transferId && m.id !== `msg_${transferId}`) return m;
            changed = true;
            return { ...m, ...patch };
          });
          if (changed) saveNearbyMessages(next);
          return changed ? next : prev;
        });
      },
      onStatusChange: (st) => setStatus(st),
    });

    void manager.start(mode);
    const onReqPack = (ev: Event) => {
      const d = (ev as CustomEvent<{ packId?: string; kind?: 'sticker' | 'emoji' }>).detail;
      if (d?.packId) {
        void manager.requestPackFromPeers(d.packId, d.kind || 'sticker');
      }
    };
    window.addEventListener(REQUEST_NEARBY_PACK_EVENT, onReqPack);
    return () => {
      window.removeEventListener(REQUEST_NEARBY_PACK_EVENT, onReqPack);
      void manager.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, markChatRead]);

  // Автопрокрутка ленты вниз при новых сообщениях / открытии чата
  const activeMessages = useMemo(
    () => (selectedChatId ? messages.filter((m) => m.chatId === selectedChatId) : []),
    [messages, selectedChatId],
  );

  const scrollToBottom = useCallback((smooth = false) => {
    const el = feedScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  useEffect(() => {
    if (!selectedChatId) return;
    const raf = requestAnimationFrame(() => scrollToBottom(false));
    return () => cancelAnimationFrame(raf);
  }, [selectedChatId, activeMessages.length, scrollToBottom]);

  // Построение списка чатов (Общая комната + все пиры рядом + сохранённые контакты с перепиской)
  const chatRows = useMemo<ChatRowItem[]>(() => {
    const lastByChat = new Map<string, NearbyMessage>();
    const unreadByChat = new Map<string, number>();

    for (const m of messages) {
      const prev = lastByChat.get(m.chatId);
      if (!prev || m.timestamp >= prev.timestamp) {
        lastByChat.set(m.chatId, m);
      }
      if (!m.isMine) {
        const readAt = readMap[m.chatId] || 0;
        if (m.timestamp > readAt && m.chatId !== selectedChatId) {
          unreadByChat.set(m.chatId, (unreadByChat.get(m.chatId) || 0) + 1);
        }
      }
    }

    const hiddenSet = new Set(hiddenPeers);
    const peerMap = new Map<string, NearbyPeer>();
    for (const p of peers) {
      if (!hiddenSet.has(p.id)) peerMap.set(p.id, p);
    }

    const allPeerIds = new Set<string>([
      ...peerMap.keys(),
      ...Object.keys(contacts).filter((id) => !hiddenSet.has(id)),
      ...Array.from(lastByChat.keys()).filter((id) => id !== 'room' && !hiddenSet.has(id)),
    ]);
    allPeerIds.delete(myPeerId);

    const roomRow: ChatRowItem = {
      id: 'room',
      isRoom: true,
      title: tr('Общая комната'),
      online: peers.length > 0,
      lastMsg: lastByChat.get('room'),
      unread: unreadByChat.get('room') || 0,
      typingName: typingByChat['room']?.name,
    };

    const platformTag = (plat?: string) =>
      plat === 'ios'
        ? 'iPhone'
        : plat === 'macos'
          ? 'Mac'
          : plat === 'android'
            ? 'Android'
            : plat === 'web'
              ? 'Web'
              : '';

    const peerRows: ChatRowItem[] = Array.from(allPeerIds).map((id) => {
      const live = peerMap.get(id);
      const saved = contacts[id];
      const lastMsg = lastByChat.get(id);
      const platform = live?.platform || saved?.platform;
      const baseTitle = live?.name || saved?.name || lastMsg?.senderName || tr('Собеседник');
      const pTag = platformTag(platform);
      const title =
        baseTitle === myName && pTag
          ? `${baseTitle} · ${pTag}`
          : baseTitle;
      return {
        id,
        isRoom: false,
        title,
        avatar: live?.avatar || saved?.avatar || lastMsg?.senderAvatar,
        online: !!live,
        transport: live?.activeTransport || saved?.lastTransport,
        platform,
        lastMsg,
        unread: unreadByChat.get(id) || 0,
        typingName: typingByChat[id]?.name,
      };
    });

    peerRows.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      const ta = a.lastMsg?.timestamp || contacts[a.id]?.lastSeen || 0;
      const tb = b.lastMsg?.timestamp || contacts[b.id]?.lastSeen || 0;
      return tb - ta;
    });

    const q = listFilter.trim().toLowerCase();
    const combined = [roomRow, ...peerRows];
    if (!q) return combined;
    return combined.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        (r.lastMsg?.text || '').toLowerCase().includes(q) ||
        (r.lastMsg?.fileName || '').toLowerCase().includes(q),
    );
  }, [messages, peers, contacts, hiddenPeers, readMap, selectedChatId, typingByChat, listFilter, myPeerId, myName]);

  const hiddenOnlineCount = useMemo(() => {
    if (!hiddenPeers.length) return 0;
    const set = new Set(hiddenPeers);
    return peers.filter((p) => p.id !== myPeerId && set.has(p.id)).length;
  }, [peers, hiddenPeers, myPeerId]);

  const restoreHiddenPeers = useCallback(() => {
    saveHiddenNearbyPeers([]);
    setHiddenPeers([]);
  }, []);

  const handleClearChat = useCallback(async (chatId: string, title: string) => {
    setChatMenu(null);
    setMoreMenuOpen(false);
    setSwipedChatId(null);
    const ok = await confirmDialog(
      tr('Очистить переписку в «{title}»?', { title }),
      { ok: tr('Очистить') },
    );
    if (!ok) return;
    setMessages(clearNearbyMessages(chatId));
    toast.success(tr('Переписка очищена'));
  }, []);

  const handleDeleteChat = useCallback(
    async (chatId: string, title: string) => {
      setChatMenu(null);
      setMoreMenuOpen(false);
      setSwipedChatId(null);
      if (chatId === 'room') {
        await handleClearChat(chatId, title);
        return;
      }
      const ok = await confirmDialog(
        tr('Удалить чат «{title}»?', { title }),
        { ok: tr('Удалить') },
      );
      if (!ok) return;
      const res = deleteNearbyChatData(chatId);
      setMessages(res.messages);
      setContacts({ ...res.contacts });
      setReadMap({ ...res.readMap });
      setHiddenPeers([...res.hiddenPeers]);
      if (selectedChatRef.current === chatId) {
        setSelectedChatId(isMobile ? null : 'room');
      }
      toast.success(tr('Чат удален'));
    },
    [handleClearChat, isMobile],
  );

  const otherUnreadCount = useMemo(
    () =>
      chatRows
        .filter((r) => r.id !== selectedChatId)
        .reduce((acc, r) => acc + r.unread, 0),
    [chatRows, selectedChatId],
  );

  const activeRow = useMemo(
    () => chatRows.find((r) => r.id === selectedChatId) || null,
    [chatRows, selectedChatId],
  );

  const resolveSenderAvatar = useCallback(
    (msg: NearbyMessage): string | undefined => {
      if (msg.isMine) return myAvatar;
      return (
        msg.senderAvatar ||
        peers.find((p) => p.id === msg.senderId)?.avatar ||
        contacts[msg.senderId]?.avatar
      );
    },
    [myAvatar, peers, contacts],
  );

  // Автоподгонка высоты textarea до 4 строк (как в ChatWindow.tsx)
  const fitTextarea = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = '39px';
    const next = Math.min(104, Math.max(39, ta.scrollHeight));
    ta.style.height = `${next}px`;
  }, []);

  const sendTextMessage = useCallback(async () => {
    const chatId = selectedChatRef.current;
    const raw = draftRef.current;
    const trimmed = raw.trim();
    if (!chatId || !trimmed) return;

    const lead = raw.length - raw.trimStart().length;
    const shiftedCustom = customRef.current
      .map((r) => ({ ...r, offset: r.offset - lead }))
      .filter((r) => r.offset >= 0 && r.offset + r.length <= trimmed.length);

    const metaByEmojiId = new Map<string, NearbyDraftCustomRange>();
    const packRefMap = new Map<string, NearbyPackRef>();
    for (const r of shiftedCustom) {
      metaByEmojiId.set(r.emoji_id, r);
      if (r.packId && !packRefMap.has(r.packId)) {
        packRefMap.set(r.packId, {
          packId: r.packId,
          packKind: 'emoji',
          packName: r.packName || 'Эмодзи',
          packCount: r.packCount,
        });
      }
    }

    const parsed = parseMarkupWithEmoji(trimmed, shiftedCustom);
    const entities: TextEntity[] = parsed.entities.map((ent) => {
      if (ent.type === 'custom_emoji' && ent.emoji_id) {
        const meta = metaByEmojiId.get(ent.emoji_id);
        if (meta) {
          return {
            ...ent,
            pack: meta.packId,
            repaint: meta.repaint,
          };
        }
      }
      return ent;
    });

    draftRef.current = '';
    customRef.current = [];
    setMirror(null);
    if (textareaRef.current) {
      textareaRef.current.value = '';
      textareaRef.current.style.height = '39px';
    }
    setHasDraft(false);
    managerRef.current?.sendTyping(chatId, false);

    try {
      const sent = await managerRef.current!.sendTextWithCustomEmojis(
        chatId,
        parsed.text,
        entities,
        Array.from(packRefMap.values()),
      );
      const enriched: NearbyMessage = { ...sent, senderAvatar: myAvatar };
      playSfx('out');
      setMessages((prev) => {
        const next = [...prev, enriched];
        saveNearbyMessages(next);
        return next;
      });
      requestAnimationFrame(() => scrollToBottom(true));
    } catch (err: any) {
      toast.error(err?.message || tr('Не удалось отправить сообщение'));
    }
  }, [myAvatar, scrollToBottom]);

  const sendStickerInNearby = useCallback(
    async (sticker: OfflinePackItem, pack: OfflinePackRecord) => {
      const chatId = selectedChatRef.current;
      if (!chatId) return;
      setEmojisOpen(false);
      try {
        const sent = await managerRef.current!.sendStickerMessage(chatId, sticker, {
          id: pack.id,
          name: pack.name,
          stickers_count: pack.stickers_count || pack.items.length,
        });
        const enriched: NearbyMessage = { ...sent, senderAvatar: myAvatar };
        playSfx('out');
        setMessages((prev) => {
          const next = [...prev, enriched];
          saveNearbyMessages(next);
          return next;
        });
        requestAnimationFrame(() => scrollToBottom(true));
      } catch (err: any) {
        toast.error(err?.message || tr('Не удалось отправить стикер'));
      }
    },
    [myAvatar, scrollToBottom],
  );

  const streamSingleFile = useCallback(
    async (
      input: Parameters<NearbyTransportManager['sendFileStream']>[1],
      targetChatId?: string,
    ) => {
      const chatId = targetChatId || selectedChatRef.current;
      if (!chatId) return;
      try {
        const msg = await managerRef.current!.sendFileStream(chatId, input);
        playSfx('out');
        setMessages((prev) => {
          const exists = prev.some((x) => x.id === msg.id);
          const next = exists ? prev.map((x) => (x.id === msg.id ? { ...x, ...msg } : x)) : [...prev, msg];
          saveNearbyMessages(next);
          return next;
        });
        requestAnimationFrame(() => scrollToBottom(true));
      } catch (err: any) {
        toast.error(err?.message || tr('Ошибка отправки файла'));
      }
    },
    [scrollToBottom],
  );

  const handleFileInput = useCallback(
    async (e: ChangeEvent<HTMLInputElement>, forcedKind?: NearbyMessage['kind']) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      for (const file of files) {
        await streamSingleFile({ file, kind: forcedKind });
      }
    },
    [streamSingleFile],
  );

  const handlePickNativeOrInput = useCallback(
    async (kind: 'photo' | 'video' | 'audio' | 'file') => {
      setAttachMenuOpen(false);
      const manager = managerRef.current!;
      // Для больших видео и произвольных файлов на iOS/macOS используем нативный пикер с прямым путём на диске (стрим как AirDrop без лимита ОЗУ)
      if ((kind === 'file' || kind === 'video') && manager.supportsNativeMediaPicker()) {
        try {
          const picked = await manager.pickNativeFile(kind === 'video' ? 'media' : 'file');
          if (picked) {
            await streamSingleFile({ nativeFile: picked });
          }
          return;
        } catch {
          // Фолбэк на стандартный input ниже
        }
      }
      if (kind === 'photo') photoInputRef.current?.click();
      else if (kind === 'video') videoInputRef.current?.click();
      else if (kind === 'audio') audioInputRef.current?.click();
      else fileInputRef.current?.click();
    },
    [streamSingleFile],
  );

  const handlePasteFile = useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = Array.from(e.clipboardData?.files || []);
      if (files.length === 0) return;
      e.preventDefault();
      for (const file of files) {
        void streamSingleFile({ file });
      }
    },
    [streamSingleFile],
  );

  // Запись голосового сообщения
  const stopVoiceTimer = () => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = 0;
    }
  };

  const startVoiceRecording = async () => {
    if (recording || !selectedChatRef.current) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error(tr('Запись голосовых недоступна на этом устройстве'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeCandidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      recChunksRef.current = [];
      recCancelRef.current = false;
      recStartedAtRef.current = Date.now();
      setRecSec(0);
      setRecording(true);
      setEmojisOpen(false);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stopVoiceTimer();
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        if (recCancelRef.current) {
          recChunksRef.current = [];
          return;
        }
        const durationSec = Math.max(1, Math.round((Date.now() - recStartedAtRef.current) / 1000));
        const finalMime = recorder.mimeType || chosenMime || 'audio/webm';
        const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(recChunksRef.current, { type: finalMime });
        recChunksRef.current = [];
        if (blob.size < 200) return;
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: finalMime });
        void streamSingleFile({ file, kind: 'voice', durationSec });
      };

      mediaRecorderRef.current = recorder;
      recorder.start(200);
      recTimerRef.current = window.setInterval(() => {
        setRecSec(Math.floor((Date.now() - recStartedAtRef.current) / 1000));
      }, 250);
    } catch {
      toast.error(tr('Нет доступа к микрофону'));
    }
  };

  const finishVoiceRecording = (cancel = false) => {
    recCancelRef.current = cancel;
    const rec = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    stopVoiceTimer();
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      setRecording(false);
    }
  };

  const insertEmoji = (emoji: string, custom?: PickedCustomEmojiInfo) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const prev = ta.value;
    const start = ta.selectionStart ?? prev.length;
    const end = ta.selectionEnd ?? prev.length;
    const delta = emoji.length - (end - start);

    customRef.current = customRef.current
      .filter((r) => r.offset + r.length <= start || r.offset >= end)
      .map((r) => (r.offset >= end ? { ...r, offset: r.offset + delta } : r));

    if (custom) {
      customRef.current.push({
        offset: start,
        length: emoji.length,
        emoji_id: custom.id,
        url: custom.url,
        packId: custom.packId,
        packName: custom.packName,
        packCount: custom.packCount,
        repaint: custom.repaint,
      });
    }

    const next = prev.slice(0, start) + emoji + prev.slice(end);
    ta.value = next;
    draftRef.current = next;
    setHasDraft(!!next.trim());
    syncMirror();
    const caret = start + emoji.length;
    ta.setSelectionRange(caret, caret);
    fitTextarea();
    if (!isTouchDevice()) ta.focus();
  };

  const handleSaveOrShare = async (msg: NearbyMessage) => {
    if (msg.localPath) {
      const ok = await managerRef.current!.shareNativeFile(msg.localPath, msg.fileName);
      if (ok) return;
    }
    const url = msg.mediaData || msg.httpUrl;
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = msg.fileName || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!dragOver) setDragOver(true);
  };
  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragOver(false);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files || []);
    for (const file of files) {
      void streamSingleFile({ file });
    }
  };

  const activeSubtitle = useMemo(() => {
    if (!selectedChatId) return '';
    const typing = typingByChat[selectedChatId];
    if (typing) return `${typing.name} ${tr('печатает…')}`;
    if (selectedChatId === 'room') {
      return peers.length > 0
        ? `${peers.length} ${tr('рядом')} · ${mode === 'auto' ? tr('Авто') : mode.toUpperCase()}`
        : tr('поиск устройств рядом…');
    }
    if (activeRow?.online) {
      return `${tr('рядом')} · ${transportLabel(activeRow.transport)}`;
    }
    return tr('не рядом · история сохранена');
  }, [selectedChatId, typingByChat, peers.length, mode, activeRow]);

  // ── Левая колонка / мобильный экран списка чатов (1-в-1 как ChatSidebar) ──
  const renderSidebar = () => (
    <div
      className={cn(
        'flex flex-col bg-background min-h-0',
        isMobile ? 'flex-1 w-full' : 'w-[320px] shrink-0 border-r border-border wyx-desktop-sidebar',
      )}
    >
      <div
        ref={sidebarTopRef}
        className={cn(
          mint ? 'mint-glass mint-glass-over px-[17px] pt-[12px] pb-[12px]' : 'px-4 pt-3 pb-2 border-b border-border',
          'shrink-0 pad-safe-top',
        )}
      >
        {/* Верхняя строка шапки списка, как в «Чатах»: [Назад] [Чаты рядом] [+] */}
        <div className="flex items-center justify-between gap-2 min-h-[36px]">
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className={
              mint
                ? 'mint-pill mint-btn mint-ink'
                : 'h-9 px-3 rounded-full bg-surface-1 text-small font-medium inline-flex items-center gap-1.5'
            }
          >
            {mint ? <MintIcon name="back" size={[7, 13]} /> : <ArrowLeft className="w-4 h-4" />}
            <span>{tr('Назад')}</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                'w-2 h-2 rounded-full shrink-0',
                peers.length > 0
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                  : status.scanning
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-muted-foreground/50',
              )}
            />
            <span
              className="text-[18px] font-semibold truncate"
              style={mint ? { color: 'var(--mint-title)' } : undefined}
            >
              {tr('Чаты рядом')}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setRelayModalOpen(true)}
            aria-label={tr('Подключение и ретранслятор')}
            title={tr('Подключение и ретранслятор')}
            className={
              mint
                ? 'mint-lime w-[56px] h-[33px] flex items-center justify-center text-[26px] font-light leading-none pb-0.5'
                : 'w-9 h-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center'
            }
          >
            +
          </button>
        </div>

        {/* Поиск чатов, как в ChatSidebar */}
        <label
          className={
            mint
              ? 'mint-pill mt-[11px] flex items-center gap-[12px] h-[42px] px-[14px] mint-muted'
              : 'ui-search mt-2 flex items-center gap-2 h-10 px-3 rounded-md bg-surface-1 border border-border text-subtle'
          }
        >
          {mint ? <MintIcon name="search" size={[15, 16]} /> : <Search className="w-4 h-4 shrink-0" />}
          <input
            value={listFilter}
            onChange={(e) => setListFilter(e.target.value)}
            placeholder={mintDesktop ? tr('Поиск чатов') : tr('Поиск чатов, людей и сообщений')}
            className={
              mint
                ? 'flex-1 min-w-0 bg-transparent outline-none text-[14.3px] text-foreground placeholder:text-[var(--mint-muted)]'
                : 'flex-1 min-w-0 bg-transparent outline-none text-small text-foreground placeholder:text-subtle'
            }
          />
          {listFilter && (
            <button
              type="button"
              onClick={() => setListFilter('')}
              className="p-1 -mr-1 text-subtle active:text-foreground"
              aria-label={tr('Очистить')}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </label>

        {/* Полоса режимов связи — в той же карточке вкладок, что «Все / Непрочитанные / Каналы» */}
        <div
          className={
            mint
              ? 'mint-card mt-[11px] h-[47px] flex items-center gap-2 px-[10px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
              : 'mt-2.5 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pb-1'
          }
        >
          {TRANSPORT_OPTIONS.map((opt) => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                aria-pressed={active}
                className={
                  mint
                    ? `shrink-0 h-[26px] px-[13px] text-[12.7px] inline-flex items-center gap-1.5 ${
                        active ? 'mint-lime' : 'mint-pill mint-ink'
                      }`
                    : `ui-chip shrink-0 h-8 px-3 rounded-full text-small font-medium inline-flex items-center gap-1.5 ${
                        active ? 'bg-primary text-primary-foreground' : 'bg-surface-1 text-muted-foreground'
                      }`
                }
              >
                {opt.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            aria-label={tr('Как подключиться')}
            title={tr('Как подключиться')}
            className={
              mint
                ? 'shrink-0 h-[26px] px-2.5 text-[12.7px] inline-flex items-center gap-1 mint-pill mint-ink ml-auto'
                : 'ui-chip shrink-0 h-8 px-2.5 rounded-full text-small inline-flex items-center gap-1 bg-surface-1 text-muted-foreground ml-auto'
            }
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Вертикальный список чатов рядом */}
      <div
        className="flex-1 overflow-y-auto overscroll-contain pb-24 md:pb-3"
        style={mint ? { marginTop: 'calc(-1 * var(--glass-h, 0px))' } : undefined}
      >
        <div
          className={mint ? 'ui-chat-list' : undefined}
          style={mint ? { paddingTop: 'var(--glass-h, 0px)' } : undefined}
        >
          {chatRows.map((row, idx) => {
            const selected = !isMobile && selectedChatId === row.id;
            const last = row.lastMsg;
            const swiped = !row.isRoom && swipedChatId === row.id;
            return (
              <div key={row.id} className="chat-row relative overflow-hidden">
                {idx < chatRows.length - 1 && (
                  <div className="chat-row-divider absolute bottom-0 left-4 right-4 h-px bg-border pointer-events-none z-10 md:hidden" />
                )}
                {!row.isRoom && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteChat(row.id, row.title)}
                    className="absolute inset-y-0 right-0 w-20 bg-destructive text-white flex items-center justify-center md:hidden"
                    tabIndex={swiped ? 0 : -1}
                    aria-label={tr('Удалить чат')}
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>
                )}
                <div
                  role="button"
                  tabIndex={0}
                  style={{ transform: swiped ? 'translateX(-80px)' : 'translateX(0)' }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setChatMenu({
                      x: e.clientX,
                      y: e.clientY,
                      chatId: row.id,
                      title: row.title,
                      isRoom: row.isRoom,
                    });
                  }}
                  onTouchStart={(e) => {
                    const touch = e.touches[0];
                    if (!touch) return;
                    const x = touch.clientX;
                    const y = touch.clientY;
                    const rowEl = e.currentTarget as HTMLElement;
                    swipeStartRef.current = { x, y, id: row.id };
                    cancelRowPress();
                    if (e.touches.length !== 1) return;
                    pressTimerRef.current = window.setTimeout(() => {
                      pressTimerRef.current = 0;
                      swipeStartRef.current = null;
                      swipeLockRef.current = Date.now() + 800;
                      if (Capacitor.isNativePlatform()) {
                        void import('@capacitor/haptics')
                          .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light }))
                          .catch(() => {});
                      }
                      setChatMenu({
                        x,
                        y,
                        chatId: row.id,
                        title: row.title,
                        isRoom: row.isRoom,
                        anchor: rowEl,
                      });
                    }, 450);
                  }}
                  onTouchMove={(e) => {
                    const s = swipeStartRef.current;
                    const touch = e.touches[0];
                    if (
                      pressTimerRef.current &&
                      (!s || !touch || Math.abs(touch.clientX - s.x) > 10 || Math.abs(touch.clientY - s.y) > 10)
                    ) {
                      cancelRowPress();
                    }
                  }}
                  onTouchCancel={cancelRowPress}
                  onTouchEnd={(e) => {
                    cancelRowPress();
                    const s = swipeStartRef.current;
                    swipeStartRef.current = null;
                    if (!s || s.id !== row.id || row.isRoom) return;
                    const touch = e.changedTouches[0];
                    if (!touch) return;
                    const dx = touch.clientX - s.x;
                    const dy = touch.clientY - s.y;
                    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
                      swipeLockRef.current = Date.now() + SWIPE_LOCK_MS;
                    }
                    if (Math.abs(dx) > Math.abs(dy) * 1.5) {
                      if (dx < -45) setSwipedChatId(row.id);
                      else if (dx > 25) setSwipedChatId(null);
                    }
                  }}
                  onClick={() => {
                    if (Date.now() < swipeLockRef.current) return;
                    if (swipedChatId === row.id) {
                      setSwipedChatId(null);
                      swipeLockRef.current = Date.now() + SWIPE_LOCK_MS;
                      return;
                    }
                    setSwipedChatId(null);
                    setSelectedChatId(row.id);
                    markChatRead(row.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedChatId(row.id);
                      markChatRead(row.id);
                    }
                  }}
                  className={cn(
                    'chat-row-card group relative pl-3 pr-4 py-3 md:py-2.5 md:mr-1 md:rounded-r-lg flex items-center gap-3.5 md:gap-3 transition-[transform,background-color] border-l-4 select-none [-webkit-touch-callout:none] cursor-pointer',
                    selected
                      ? 'bg-surface-3 border-primary'
                      : 'bg-background border-transparent active:bg-surface-2 md:hover:bg-surface-2',
                  )}
                >
                  <div className="relative shrink-0">
                    {row.isRoom ? (
                      <div className="ui-avatar w-[46px] h-[46px] md:w-9 md:h-9 rounded-full bg-primary/15 text-primary flex items-center justify-center">
                        <Users className="w-5 h-5" />
                      </div>
                    ) : (
                      <Identicon
                        id={row.id}
                        avatarUrl={row.avatar}
                        className="ui-avatar w-[46px] h-[46px] md:w-9 md:h-9 rounded-full object-cover"
                      />
                    )}
                    {row.online && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 ring-2 ring-background" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-h2 md:text-[15px] font-semibold truncate">{row.title}</span>
                        {!row.isRoom && row.transport && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-surface-2 text-subtle">
                            {transportLabel(row.transport)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {last?.isMine && (
                          <span className="text-primary inline-flex items-center">
                            {last.transferStatus === 'sending' ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : mint ? (
                              <MintIcon name="checks" size={[14, 9]} />
                            ) : (
                              <CheckCheck className="w-3.5 h-3.5" />
                            )}
                          </span>
                        )}
                        {last && (
                          <span className="text-caption text-subtle">
                            {formatTime(last.timestamp)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p
                        className={cn(
                          'text-small truncate',
                          row.typingName ? 'text-primary font-medium' : 'text-subtle',
                        )}
                      >
                        {row.typingName
                          ? `${row.typingName} ${tr('печатает…')}`
                          : last
                            ? messagePreviewText(last)
                            : row.isRoom
                              ? peers.length > 0
                                ? `${tr('Все устройства рядом')} · ${peers.length}`
                                : tr('Общий эфир для устройств поблизости')
                              : row.online
                                ? tr('Устройство рядом — нажмите, чтобы написать')
                                : tr('Не в радиусе действия')}
                      </p>
                      {row.unread > 0 && (
                        <span className="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[11px] font-semibold inline-flex items-center justify-center">
                          {row.unread > 99 ? '99+' : row.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {hiddenOnlineCount > 0 && (
            <div className="mx-4 mt-3 flex justify-center">
              <button
                type="button"
                onClick={restoreHiddenPeers}
                className={
                  mint
                    ? 'mint-pill mint-btn mint-ink inline-flex items-center gap-1.5 text-xs'
                    : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-2 text-xs text-subtle hover:text-foreground'
                }
              >
                <Eye className="w-3.5 h-3.5" />
                <span>
                  {tr('Скрытые устройства рядом')}: {hiddenOnlineCount} · {tr('Показать')}
                </span>
              </button>
            </div>
          )}

          {peers.length === 0 && (
            <div className="mx-4 mt-4 rounded-2xl bg-surface-1/70 border border-border p-4 text-center space-y-2">
              <p className="text-small font-medium text-foreground">
                {tr('Ищем устройства с открытым WYX поблизости…')}
              </p>
              <p className="text-xs text-subtle">
                {tr('Откройте «Чаты рядом» на втором телефоне или компьютере. Интернет не требуется.')}
              </p>
              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                className={
                  mint
                    ? 'mint-pill mint-btn mint-ink mx-auto'
                    : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-2 text-xs font-medium'
                }
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>{tr('Как подключиться')}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {isMobile && <BottomNav />}
    </div>
  );

  // ── Правая колонка / полноэкранное окно переписки (1-в-1 как ChatWindow) ──
  const renderChatPane = () => {
    if (!selectedChatId) {
      return (
        <div className="flex-1 flex items-center justify-center text-subtle text-small">
          {tr('Выберите чат слева')}
        </div>
      );
    }
    const isRoom = selectedChatId === 'room';
    const chatTitle = isRoom ? tr('Общая комната') : activeRow?.title || tr('Собеседник');
    const chatAvatar = isRoom ? undefined : activeRow?.avatar;

    return (
      <div
        className={cn(
          'flex-1 flex flex-col bg-background min-w-0 min-h-0 relative',
          mintDesktop && 'wyx-desktop-chat',
        )}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {dragOver && (
          <div className="absolute inset-2 z-40 rounded-xl border-2 border-dashed border-primary bg-background/80 flex items-center justify-center pointer-events-none">
            <div className="text-center">
              <Paperclip className="w-8 h-8 mx-auto text-primary" />
              <p className="mt-2 text-body font-semibold">{tr('Отпусти — отправлю напрямую')}</p>
              <p className="text-small text-subtle">{tr('потоковая передача без ограничений по размеру')}</p>
            </div>
          </div>
        )}

        {/* Шапка диалога (Mint телефон / десктоп) */}
        {mintM ? (
          <div
            ref={chatHeaderRef}
            className="mint-glass mint-glass-over mint-glass-flat relative z-[21] shrink-0 pad-safe-top"
            style={{ marginBottom: 'calc(-1 * var(--glass-h, 0px))' }}
          >
            <div className="mint-head mint-head-between !pb-[11px] !pt-[19px]">
              <button
                type="button"
                onClick={() => setSelectedChatId(null)}
                aria-label={tr('Назад')}
                className="mint-pill h-[43px] px-[13px] inline-flex items-center gap-[8px] mint-muted"
              >
                <MintIcon name="back" size={[7, 13]} />
                {otherUnreadCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--mint-pill-dark)] text-[color:var(--mint-pill-dark-fg)] text-[10.7px] leading-[18px] text-center">
                    {otherUnreadCount > 99 ? '99+' : otherUnreadCount}
                  </span>
                )}
              </button>

              <LiquidIsland
                onClick={() => setGuideOpen(true)}
                className="mint-pill"
                minHeight={43}
                padY={4.5}
                growDown
              >
                <span
                  className="max-w-full truncate text-[16.3px] font-semibold leading-[18px] flex items-center gap-1.5"
                  style={{ color: 'var(--mint-title)' }}
                >
                  <LiquidText className="min-w-0" text={chatTitle} />
                </span>
                <span
                  className={cn(
                    'liquid-color max-w-full text-[11.7px] leading-[16px]',
                    typingByChat[selectedChatId] ? 'text-primary font-medium' : 'mint-muted',
                  )}
                >
                  <LiquidText wrap text={activeSubtitle} />
                </span>
              </LiquidIsland>

              <div ref={moreBtnRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  aria-label={tr('Меню чата')}
                  className="relative w-[43px] h-[43px] rounded-full overflow-hidden mint-pill flex items-center justify-center"
                >
                  {isRoom ? (
                    <MintIcon name="actMore" size={18} />
                  ) : (
                    <Identicon id={selectedChatId} avatarUrl={chatAvatar} className="w-[43px] h-[43px] rounded-full object-cover" />
                  )}
                </button>
                {moreMenuOpen && (
                  <AnchoredMenu ref={moreMenuRef} anchor={moreBtnRef} align="right" className="w-56">
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary hover:bg-secondary/60"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setGuideOpen(true);
                      }}
                    >
                      <HelpCircle className="w-4 h-4 text-primary" /> {tr('Как подключиться')}
                    </button>
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary hover:bg-secondary/60"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setRelayModalOpen(true);
                      }}
                    >
                      <Plug className="w-4 h-4 text-primary" /> {tr('Ретранслятор ws://…')}
                    </button>
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left text-destructive active:bg-secondary hover:bg-secondary/60"
                      onClick={() => void handleClearChat(selectedChatId, chatTitle)}
                    >
                      <Eraser className="w-4 h-4" /> {tr('Очистить переписку')}
                    </button>
                    {!isRoom && (
                      <button
                        type="button"
                        className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left text-destructive active:bg-secondary hover:bg-secondary/60"
                        onClick={() => void handleDeleteChat(selectedChatId, chatTitle)}
                      >
                        <Trash2 className="w-4 h-4" /> {tr('Удалить чат')}
                      </button>
                    )}
                  </AnchoredMenu>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="shrink-0 px-4 py-2.5 border-b border-border flex items-center justify-between gap-3 bg-background/85 backdrop-blur-md z-20 pad-safe-top">
            <div className="flex items-center gap-3 min-w-0">
              {isMobile && (
                <button
                  type="button"
                  onClick={() => setSelectedChatId(null)}
                  className="p-1.5 -ml-1.5 rounded-full hover:bg-surface-2"
                  aria-label={tr('Назад')}
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              )}
              {isRoom ? (
                <div className="w-9 h-9 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
              ) : (
                <Identicon id={selectedChatId} avatarUrl={chatAvatar} className="w-9 h-9 rounded-full shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-[15px] font-semibold truncate">{chatTitle}</p>
                <p
                  className={cn(
                    'text-xs truncate',
                    typingByChat[selectedChatId] ? 'text-primary font-medium' : 'text-subtle',
                  )}
                >
                  {activeSubtitle}
                </p>
              </div>
            </div>

            <div ref={moreBtnRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="w-9 h-9 rounded-full hover:bg-surface-2 flex items-center justify-center text-muted-foreground"
                aria-label={tr('Меню чата')}
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {moreMenuOpen && (
                <AnchoredMenu ref={moreMenuRef} anchor={moreBtnRef} align="right" className="w-56">
                  <button
                    type="button"
                    className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left hover:bg-secondary/60"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setGuideOpen(true);
                    }}
                  >
                    <HelpCircle className="w-4 h-4 text-primary" /> {tr('Как подключиться')}
                  </button>
                  <button
                    type="button"
                    className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left hover:bg-secondary/60"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setRelayModalOpen(true);
                    }}
                  >
                    <Plug className="w-4 h-4 text-primary" /> {tr('Ретранслятор ws://…')}
                  </button>
                  <button
                    type="button"
                    className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left text-destructive hover:bg-secondary/60"
                    onClick={() => void handleClearChat(selectedChatId, chatTitle)}
                  >
                    <Eraser className="w-4 h-4" /> {tr('Очистить переписку')}
                  </button>
                  {!isRoom && (
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left text-destructive hover:bg-secondary/60"
                      onClick={() => void handleDeleteChat(selectedChatId, chatTitle)}
                    >
                      <Trash2 className="w-4 h-4" /> {tr('Удалить чат')}
                    </button>
                  )}
                </AnchoredMenu>
              )}
            </div>
          </div>
        )}

        {/* Лента сообщений */}
        <div
          ref={feedScrollRef}
          onScroll={(e) => {
            const n = e.currentTarget;
            setAwayFromBottom(n.scrollHeight - n.scrollTop - n.clientHeight > 140);
          }}
          className="flex-1 overflow-y-auto overscroll-contain px-3 sm:px-4"
          style={{
            paddingTop: mintM ? 'calc(var(--glass-h, 76px) + 12px)' : '14px',
            paddingBottom: mintM ? `${composeH + 18}px` : '16px',
          }}
        >
          {activeMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10">
              <div className="w-14 h-14 rounded-full bg-surface-1 flex items-center justify-center mb-3 text-primary">
                {isRoom ? <Users className="w-6 h-6" /> : <Radio className="w-6 h-6" />}
              </div>
              <p className="text-body font-semibold">
                {isRoom ? tr('Общая комната рядом') : `${tr('Личный чат с')} ${chatTitle}`}
              </p>
              <p className="text-small text-subtle mt-1 max-w-xs">
                {tr('Сообщения, голосовые, фотографии и большие видео передаются напрямую между устройствами без интернета.')}
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {activeMessages.map((msg, i) => {
                const prev = activeMessages[i - 1];
                const next = activeMessages[i + 1];
                const prevDay = prev ? new Date(prev.timestamp).toDateString() : '';
                const curDay = new Date(msg.timestamp).toDateString();
                const showDay = curDay !== prevDay;
                const sameAuthorPrev =
                  !showDay &&
                  !!prev &&
                  prev.senderId === msg.senderId &&
                  msg.timestamp - prev.timestamp < 5 * 60_000;
                const lastInGroup =
                  !next ||
                  next.senderId !== msg.senderId ||
                  new Date(next.timestamp).toDateString() !== curDay ||
                  next.timestamp - msg.timestamp >= 5 * 60_000;
                const isOwn = msg.isMine;
                const senderAv = resolveSenderAvatar(msg);
                const mediaSrc = msg.mediaData || msg.httpUrl;
                const isStreaming =
                  msg.transferStatus === 'sending' || msg.transferStatus === 'receiving';
                const isAudioFile =
                  msg.kind === 'file' && (msg.mimeType || '').startsWith('audio/');
                const isSticker = msg.kind === 'sticker' && !!msg.stickerMeta?.fileUrl;
                const bigCustomOnly =
                  msg.kind === 'text' ? extractBigCustomEmojis(msg.text, msg.entities) : null;
                const bareBubble = isSticker || !!bigCustomOnly;

                return (
                  <div key={msg.id}>
                    {showDay && (
                      <div className="flex justify-center my-3">
                        <span className="px-3 py-0.5 rounded-full text-[11.5px] bg-surface-1/85 text-subtle">
                          {formatDayLabel(msg.timestamp)}
                        </span>
                      </div>
                    )}

                    <div className={cn('relative flex gap-2.5 items-end', isOwn && 'flex-row-reverse')}>
                      {!isOwn && (!mintM || isRoom) && (
                        <div className="w-9 shrink-0">
                          {lastInGroup && (
                            <Identicon
                              id={msg.senderId || '?'}
                              avatarUrl={senderAv}
                              className="w-9 h-9 rounded-full object-cover"
                            />
                          )}
                        </div>
                      )}

                      <div
                        className={cn(
                          'flex flex-col',
                          msg.kind === 'voice' || isAudioFile
                            ? 'max-w-[88%] sm:max-w-[68%] md:max-w-[55%]'
                            : 'max-w-[75%] sm:max-w-[65%] md:max-w-[55%]',
                          isOwn ? 'items-end' : 'items-start',
                        )}
                      >
                        {!isOwn && isRoom && !sameAuthorPrev && (
                          <span className="text-xs font-semibold text-primary mb-0.5 px-1">
                            {msg.senderName}
                          </span>
                        )}

                        <div
                          data-bubble
                          className={cn(
                            'relative break-words',
                            !bareBubble && 'px-3 pt-1.5 pb-[5px]',
                            !bareBubble &&
                              (isOwn
                                ? cn('msg-bubble msg-own', lastInGroup && 'bubble-own')
                                : cn('msg-bubble msg-peer', lastInGroup && 'bubble-in')),
                          )}
                        >
                          {/* Стикер без фона пузыря (тап открывает весь набор с кнопкой «Добавить набор») */}
                          {isSticker && msg.stickerMeta && (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openPackPreview({
                                    packId: msg.stickerMeta!.packId,
                                    kind: 'sticker',
                                    fallbackName: msg.stickerMeta!.packName || undefined,
                                  });
                                }}
                                title={msg.stickerMeta.packName || tr('Открыть стикерпак')}
                                className="block rounded-xl cursor-pointer active:scale-[0.97] transition-transform"
                              >
                                <StickerView
                                  url={msg.stickerMeta.fileUrl}
                                  alt={msg.stickerMeta.emoji || tr('Стикер')}
                                  className="w-32 h-32 object-contain"
                                />
                              </button>
                              <span className="mt-1 ml-auto w-fit px-1.5 py-0.5 rounded-full bg-black/35 text-white text-[10px] leading-none flex items-center gap-1 select-none">
                                <span>{formatTime(msg.timestamp)}</span>
                                {isOwn &&
                                  (mint ? (
                                    <MintIcon name="checks" size={[12, 8]} />
                                  ) : (
                                    <CheckCheck className="w-3 h-3" />
                                  ))}
                              </span>
                            </div>
                          )}

                          {/* 1–3 крупных кастомных эмодзи без фона пузыря */}
                          {bigCustomOnly && (
                            <div className="relative">
                              <div className="flex items-end gap-1 py-0.5">
                                {bigCustomOnly.map((ent, idx) => (
                                  <CustomEmoji
                                    key={idx}
                                    url={ent.url!}
                                    alt={msg.text?.slice(ent.offset, ent.offset + ent.length) || ''}
                                    pack={ent.pack}
                                    repaint={ent.repaint}
                                    className="inline-block object-contain"
                                    style={{
                                      width: BIG_CUSTOM_PX[bigCustomOnly.length - 1],
                                      height: BIG_CUSTOM_PX[bigCustomOnly.length - 1],
                                    }}
                                  />
                                ))}
                              </div>
                              <span className="mt-0.5 ml-auto w-fit px-1.5 py-0.5 rounded-full bg-black/35 text-white text-[10px] leading-none flex items-center gap-1 select-none">
                                <span>{formatTime(msg.timestamp)}</span>
                                {isOwn &&
                                  (mint ? (
                                    <MintIcon name="checks" size={[12, 8]} />
                                  ) : (
                                    <CheckCheck className="w-3 h-3" />
                                  ))}
                              </span>
                            </div>
                          )}

                          {/* Фото */}
                          {msg.kind === 'image' && (
                            <div className="-mx-1.5 -mt-0.5 mb-1 overflow-hidden rounded-xl">
                              {mediaSrc ? (
                                <img
                                  src={mediaSrc}
                                  alt={msg.fileName || tr('Фото')}
                                  onClick={() => setZoomImage({ src: mediaSrc, name: msg.fileName })}
                                  className="max-h-[320px] w-auto max-w-full object-cover cursor-pointer active:opacity-90"
                                />
                              ) : (
                                <div className="w-52 h-36 bg-black/15 flex items-center justify-center text-xs opacity-75">
                                  {isStreaming ? tr('Получение фото…') : msg.fileName || tr('Фото')}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Видео */}
                          {msg.kind === 'video' && (
                            <div className="-mx-1.5 -mt-0.5 mb-1 overflow-hidden rounded-xl bg-black/30">
                              {mediaSrc && (!isStreaming || msg.isMine) ? (
                                <video
                                  src={mediaSrc}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  className="max-h-[320px] max-w-full rounded-xl"
                                />
                              ) : (
                                <div className="w-56 h-36 flex flex-col items-center justify-center gap-1.5 px-3 text-center text-xs">
                                  <Film className="w-6 h-6 opacity-80" />
                                  <span className="truncate max-w-full">{msg.fileName || tr('Видео')}</span>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Голосовое сообщение */}
                          {msg.kind === 'voice' && (
                            <VoiceBubblePlayer
                              src={mediaSrc}
                              durationSec={msg.durationSec}
                              isOwn={isOwn}
                            />
                          )}

                          {/* Музыкальный файл */}
                          {isAudioFile && mediaSrc && (
                            <div className="py-1 min-w-[210px]">
                              <div className="text-xs font-medium truncate mb-1">{msg.fileName}</div>
                              <audio src={mediaSrc} controls preload="metadata" className="w-full h-8" />
                            </div>
                          )}

                          {/* Обычный файл */}
                          {msg.kind === 'file' && !isAudioFile && (
                            <div className="flex items-center gap-2.5 py-1 min-w-[190px]">
                              <div
                                className={cn(
                                  'w-10 h-10 rounded-xl shrink-0 flex items-center justify-center',
                                  isOwn ? 'bg-black/15' : 'bg-primary/15 text-primary',
                                )}
                              >
                                <FileText className="w-5 h-5" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-small font-medium truncate">{msg.fileName || tr('Файл')}</p>
                                <p className="text-[11px] opacity-75">
                                  {formatBytes(msg.fileSize)}
                                </p>
                              </div>
                              {msg.transferStatus === 'done' && (mediaSrc || msg.localPath) && (
                                <button
                                  type="button"
                                  onClick={() => void handleSaveOrShare(msg)}
                                  className="w-8 h-8 rounded-full bg-black/15 flex items-center justify-center shrink-0 active:opacity-75"
                                  aria-label={tr('Сохранить')}
                                  title={tr('Сохранить')}
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          )}

                          {/* Прогресс потоковой передачи (как в AirDrop) */}
                          {isStreaming && (
                            <div className="mt-1 mb-1 min-w-[190px] space-y-1">
                              <div className="flex items-center justify-between text-[11px] opacity-85 gap-2">
                                <span>
                                  {msg.transferStatus === 'sending' ? tr('Отправка') : tr('Приём')}{' '}
                                  {Math.round((msg.progress || 0) * 100)}%
                                  {msg.speedBps ? ` · ${formatSpeed(msg.speedBps)}` : ''}
                                </span>
                                {msg.transferId && (
                                  <button
                                    type="button"
                                    onClick={() => managerRef.current?.cancelTransfer(msg.transferId!)}
                                    className="p-0.5 rounded-full hover:bg-black/15"
                                    aria-label={tr('Отменить')}
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                              <div className="h-1.5 rounded-full bg-black/20 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-current transition-[width] duration-150"
                                  style={{ width: `${Math.max(4, Math.round((msg.progress || 0) * 100))}%` }}
                                />
                              </div>
                            </div>
                          )}

                          {msg.transferStatus === 'error' && (
                            <p className="text-[11px] text-destructive mt-0.5">
                              {msg.errorText || tr('Ошибка передачи')}
                            </p>
                          )}
                          {msg.transferStatus === 'cancelled' && (
                            <p className="text-[11px] opacity-70 mt-0.5">{tr('Передача отменена')}</p>
                          )}

                          {/* Кнопка сохранения для полученных фото/видео */}
                          {(msg.kind === 'image' || msg.kind === 'video') &&
                            msg.transferStatus === 'done' &&
                            (msg.localPath || mediaSrc) && (
                              <button
                                type="button"
                                onClick={() => void handleSaveOrShare(msg)}
                                className="mt-0.5 inline-flex items-center gap-1 text-[11.5px] opacity-80 hover:opacity-100"
                              >
                                <Download className="w-3 h-3" />
                                <span>{tr('Сохранить')}</span>
                                {msg.fileSize ? <span>({formatBytes(msg.fileSize)})</span> : null}
                              </button>
                            )}

                          {/* Текст (с поддержкой разметки и своих эмодзи) + время и галочки */}
                          {msg.text && !bigCustomOnly && (
                            <span className="whitespace-pre-wrap text-[15px] leading-[20px]">
                              <FormattedText text={msg.text} entities={msg.entities} seed={msg.id} />
                            </span>
                          )}

                          {!bareBubble && (
                            <span className="float-right ml-2 mt-1 inline-flex items-center gap-1 text-[10.5px] opacity-70 select-none leading-none">
                              <span>{formatTime(msg.timestamp)}</span>
                              {isOwn && (
                                <span className="inline-flex items-center">
                                  {isStreaming ? (
                                    <Check className="w-3 h-3" />
                                  ) : mint ? (
                                    <MintIcon name="checks" size={[13, 9]} />
                                  ) : (
                                    <CheckCheck className="w-3.5 h-3.5" />
                                  )}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Кнопка прокрутки вниз */}
        {awayFromBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            style={{ bottom: mintM ? `${composeH + 14}px` : '76px' }}
            className="absolute right-4 z-20 w-10 h-10 rounded-full mint-pill bg-surface-1 border border-border shadow-md flex items-center justify-center text-foreground active:scale-95"
            aria-label={tr('Вниз')}
          >
            <ArrowDown className="w-4 h-4" />
          </button>
        )}

        {/* Панель ввода (1-в-1 как в ChatWindow.tsx: [стикеры/эмодзи] [поле со скрепкой внутри] [микрофон / отправка]) */}
        <div
          ref={composeBarRef}
          className={cn(
            'chat-compose px-3 sm:px-4 pt-2 pad-safe-bottom pb-2.5',
            mintM ? 'mint-compose-island' : 'shrink-0 border-t border-border bg-background',
          )}
        >
          {/* Полная офлайн-панель всех эмодзи с разделами и поиском */}
          {emojisOpen && (
            <div
              ref={emojiPanelRef}
              className={cn(
                'mb-2 rounded-2xl border border-border bg-card shadow-lg overflow-hidden',
                mintM && 'mint-sheet',
              )}
            >
              <OfflineEmojiPicker
                onPick={insertEmoji}
                onSelectSticker={(sticker, pack) => void sendStickerInNearby(sticker, pack)}
              />
            </div>
          )}

          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void handleFileInput(e, 'image')}
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/*"
            multiple
            className="hidden"
            onChange={(e) => void handleFileInput(e, 'video')}
          />
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac"
            multiple
            className="hidden"
            onChange={(e) => void handleFileInput(e, 'file')}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void handleFileInput(e)}
          />

          {recording ? (
            <div className="flex items-center gap-2.5 h-[42px] px-3 rounded-full bg-surface-1 border border-border shadow-sm">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
              <span className="text-small font-medium tabular-nums">{formatDuration(recSec)}</span>
              <span className="text-xs text-subtle truncate flex-1">{tr('Запись голосового…')}</span>
              <button
                type="button"
                onClick={() => finishVoiceRecording(true)}
                className="px-2.5 py-1 rounded-full text-xs text-destructive hover:bg-destructive/10 font-medium"
              >
                {tr('Отмена')}
              </button>
              <button
                type="button"
                onClick={() => finishVoiceRecording(false)}
                aria-label={tr('Отправить голосовое')}
                className="w-9 h-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 active:scale-95"
              >
                {mint ? <MintIcon name="send" size={[10, 18]} className="ml-[2px]" /> : <Send className="w-4 h-4" />}
              </button>
            </div>
          ) : (
            <div className={cn('flex gap-2 items-end', (mintM || mintDesktop) && 'mint-compose')}>
              {/* Скрепка внутри поля справа (в Mint позиционируется через .mint-compose > .mint-attach-wrap) */}
              <div ref={attachWrapRef} className="mint-attach-wrap relative shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => setAttachMenuOpen((v) => !v)}
                  className="ui-compose-btn h-11 w-11 rounded-md bg-surface-2 md:bg-transparent border border-border text-foreground hover:bg-surface-3"
                  aria-label={tr('Прикрепить')}
                >
                  {mintM || mintDesktop ? (
                    <MintIcon name="attach" size={[19, 18]} />
                  ) : (
                    <Paperclip className="w-5 h-5" />
                  )}
                </Button>
                {attachMenuOpen && (
                  <AnchoredMenu
                    ref={attachMenuRef}
                    anchor={attachWrapRef}
                    align={mintM || mintDesktop ? 'right' : 'left'}
                    className="w-56"
                  >
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary hover:bg-secondary/60"
                      onClick={() => void handlePickNativeOrInput('photo')}
                    >
                      <ImageIcon className="w-4 h-4 text-primary" /> {tr('Фото')}
                    </button>
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary hover:bg-secondary/60"
                      onClick={() => void handlePickNativeOrInput('video')}
                    >
                      <Film className="w-4 h-4 text-primary" /> {tr('Видео')}
                    </button>
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary hover:bg-secondary/60"
                      onClick={() => void handlePickNativeOrInput('audio')}
                    >
                      <Music2 className="w-4 h-4 text-primary" /> {tr('Музыка с устройства')}
                    </button>
                    <button
                      type="button"
                      className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-left active:bg-secondary hover:bg-secondary/60"
                      onClick={() => void handlePickNativeOrInput('file')}
                    >
                      <FileText className="w-4 h-4 text-primary" /> {tr('Файл')}
                    </button>
                  </AnchoredMenu>
                )}
              </div>

              {/* Кнопка эмодзи/стикеров слева, как в ChatWindow */}
              <Button
                ref={emojiBtnRef}
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setEmojisOpen((v) => !v)}
                className="mint-stk ui-compose-btn h-11 w-11 shrink-0 rounded-md bg-surface-2 md:bg-transparent border border-border text-foreground hover:bg-surface-3"
                aria-label={tr('Эмодзи')}
              >
                {mintM || mintDesktop ? (
                  <MintIcon name="sticker" size={[18, 20]} className="mint-ink" />
                ) : (
                  <Smile className="w-5 h-5" />
                )}
              </Button>

              {/* Растущее поле сообщения (с ComposeMirror для отображения кастомных эмодзи прямо в поле) */}
              <div className="mint-field-wrap flex-1 relative min-w-0">
                {mirror && (
                  <ComposeMirror
                    text={mirror.text}
                    ranges={mirror.ranges}
                    target={textareaRef as React.RefObject<HTMLTextAreaElement>}
                  />
                )}
                <textarea
                  ref={textareaRef}
                  placeholder={tr('Сообщение')}
                  defaultValue=""
                  rows={1}
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  spellCheck={!/Android/i.test(navigator.userAgent)}
                  enterKeyHint={isTouchDevice() ? 'enter' : 'send'}
                  onPaste={handlePasteFile}
                  onFocus={() => {
                    if (isTouchDevice()) setEmojisOpen(false);
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    trackCustomEdit(draftRef.current, val, e.target.selectionEnd);
                    draftRef.current = val;
                    const nonEmpty = !!val.trim();
                    setHasDraft(nonEmpty);
                    syncMirror();
                    fitTextarea();
                    const now = Date.now();
                    if (selectedChatId && nonEmpty && now - typingSentAtRef.current > 2200) {
                      typingSentAtRef.current = now;
                      managerRef.current?.sendTyping(selectedChatId, true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter' && !e.shiftKey && !isTouchDevice()) {
                      e.preventDefault();
                      void sendTextMessage();
                    }
                  }}
                  className={cn(
                    'ui-compose-field w-full resize-none overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden bg-surface-2 md:bg-background border border-border rounded-md px-3.5 py-[11px] text-body focus:outline-none focus:border-amber placeholder:text-muted-foreground',
                    mirror && 'compose-has-custom',
                  )}
                  style={{ maxHeight: '6.5rem' }}
                />
              </div>

              {/* Правая кнопка: отправка (без потери фокуса клавиатуры на iOS) или запись голосового */}
              {hasDraft ? (
                <Button
                  type="button"
                  size="icon"
                  aria-label={tr('Отправить')}
                  onMouseDown={(e) => e.preventDefault()}
                  onTouchStart={(e) => e.preventDefault()}
                  onTouchEnd={(e) => {
                    e.preventDefault();
                    touchSentRef.current = Date.now();
                    void sendTextMessage();
                  }}
                  onClick={() => {
                    if (Date.now() - touchSentRef.current > 500) void sendTextMessage();
                  }}
                  className="ui-compose-send h-11 w-11 p-0 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
                >
                  {mintM || mintDesktop ? (
                    <MintIcon name="send" size={[10, 18]} className="ml-[2px]" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => void startVoiceRecording()}
                  aria-label={tr('Записать голосовое')}
                  title={tr('Записать голосовое')}
                  className="ui-compose-btn h-11 w-11 shrink-0 rounded-md bg-primary md:bg-primary-deep text-primary-foreground"
                >
                  {mintM || mintDesktop ? (
                    <MintIcon name="mic" size={[14, 19]} />
                  ) : (
                    <Mic className="w-5 h-5" />
                  )}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 flex bg-background text-foreground overflow-hidden">
      {isMobile ? (
        selectedChatId === null ? (
          renderSidebar()
        ) : (
          renderChatPane()
        )
      ) : (
        <>
          {renderSidebar()}
          {renderChatPane()}
        </>
      )}

      {/* Контекстное меню строки чата (долгое нажатие на телефоне или правый клик на компьютере) */}
      {chatMenu && (() => {
        if (chatMenu.anchor) {
          return (
            <ChatRowMenu
              anchor={chatMenu.anchor}
              onClose={() => setChatMenu(null)}
              onOpen={() => {
                const id = chatMenu.chatId;
                setChatMenu(null);
                setSelectedChatId(id);
                markChatRead(id);
              }}
              items={[
                {
                  label: tr('Очистить переписку'),
                  icon: <Eraser className="w-5 h-5" />,
                  danger: true,
                  onClick: () => void handleClearChat(chatMenu.chatId, chatMenu.title),
                },
                ...(!chatMenu.isRoom
                  ? [
                      {
                        label: tr('Удалить чат'),
                        icon: <Trash2 className="w-5 h-5" />,
                        danger: true,
                        onClick: () => void handleDeleteChat(chatMenu.chatId, chatMenu.title),
                      },
                    ]
                  : []),
              ]}
            />
          );
        }
        const rows = chatMenu.isRoom ? 1 : 2;
        const itemCls =
          'w-full px-3.5 py-2 text-small text-left flex items-center gap-2.5 hover:bg-surface-2 active:bg-surface-3';
        return createPortal(
          <div
            className="fixed inset-0 z-[90]"
            onClick={() => setChatMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setChatMenu(null);
            }}
          >
            <div
              className="fixed min-w-[200px] rounded-xl bg-card border border-border shadow-xl py-1"
              style={{
                left: Math.max(8, Math.min(chatMenu.x, window.innerWidth - 216)),
                top: Math.max(8, Math.min(chatMenu.y, window.innerHeight - rows * 42 - 16)),
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => void handleClearChat(chatMenu.chatId, chatMenu.title)}
                className={`${itemCls} text-destructive`}
              >
                <Eraser className="w-4 h-4" />
                {tr('Очистить переписку')}
              </button>
              {!chatMenu.isRoom && (
                <button
                  type="button"
                  onClick={() => void handleDeleteChat(chatMenu.chatId, chatMenu.title)}
                  className={`${itemCls} text-destructive`}
                >
                  <Trash2 className="w-4 h-4" />
                  {tr('Удалить чат')}
                </button>
              )}
            </div>
          </div>,
          document.body,
        );
      })()}

      {/* Полноэкранный просмотр фото */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4"
          onClick={() => setZoomImage(null)}
        >
          <button
            type="button"
            onClick={() => setZoomImage(null)}
            className="absolute top-4 right-4 pad-safe-top w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center"
            aria-label={tr('Закрыть')}
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={zoomImage.src}
            alt={zoomImage.name || ''}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] object-contain rounded-lg"
          />
        </div>
      )}

      {/* Модалка подключения к локальному ретранслятору */}
      {relayModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          onClick={() => setRelayModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-card border border-border p-5 space-y-4 pad-safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-body font-semibold">{tr('Локальный ретранслятор')}</h3>
              <button
                type="button"
                onClick={() => setRelayModalOpen(false)}
                className="p-1 text-subtle hover:text-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-small text-subtle">
              {tr('Устройства на iOS и macOS находят друг друга сами. Адрес ws:// нужен только для ручного подключения к внешнему узлу или ESP32.')}
            </p>
            <Input
              value={relayInput}
              onChange={(e) => setRelayInput(e.target.value)}
              placeholder="ws://192.168.4.1:8765"
            />
            <div className="flex gap-2">
              {status.relayConnected && (
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    managerRef.current?.disconnectRelay();
                    setRelayModalOpen(false);
                  }}
                >
                  {tr('Отключить')}
                </Button>
              )}
              <Button
                type="button"
                className="flex-1"
                onClick={() => {
                  const url = relayInput.trim();
                  if (!url) return;
                  managerRef.current?.connectRelay(url);
                  setRelayModalOpen(false);
                  toast.info(`${tr('Подключение к')} ${url}…`);
                }}
              >
                {tr('Подключить')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Инструкция «Как подключиться» */}
      {guideOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          onClick={() => setGuideOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-card border border-border p-5 space-y-4 pad-safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-primary" />
                <Laptop className="w-4 h-4 text-primary" />
                <h3 className="text-body font-semibold">{tr('Как общаться без интернета')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="p-1 text-subtle hover:text-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {GUIDE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGuideTab(tab.id)}
                  className={cn(
                    'shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors',
                    guideTab === tab.id
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface-2 text-muted-foreground',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <ol className="space-y-2.5 text-small text-foreground/90 list-decimal list-inside">
              {GUIDE_TABS.find((t) => t.id === guideTab)?.steps.map((s, idx) => (
                <li key={idx} className="leading-snug">
                  {s}
                </li>
              ))}
            </ol>

            <Button type="button" className="w-full" onClick={() => setGuideOpen(false)}>
              {tr('Понятно')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
