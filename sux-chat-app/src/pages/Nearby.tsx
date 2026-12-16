import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Bluetooth,
  Wifi,
  Radio,
  Sparkles,
  Send,
  Image as ImageIcon,
  Paperclip,
  Download,
  FileText,
  Film,
  Trash2,
  Plug,
  Users,
  Smartphone,
  Laptop,
  HelpCircle,
  X,
  UploadCloud,
} from 'lucide-react';
import Identicon from '@/components/Identicon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { appOnScreen } from '@/lib/onScreen';
import { ensureNotifyPermission, showDesktopNotification } from '@/lib/desktopNotify';
import { playSfx } from '@/lib/sfx';
import { readCache } from '@/lib/session-cache';
import { NearbyTransportManager } from '@/lib/nearby/transport';
import {
  clearNearbyMessages,
  loadNearbyBlob,
  loadNearbyMessages,
  saveNearbyMessages,
} from '@/lib/nearby/storage';
import type {
  NearbyMessage,
  NearbyPeer,
  NearbyTransportKind,
} from '@/lib/nearby/types';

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
      'Откройте этот экран на обоих телефонах в режиме «Авто» или «P2P».',
      'Разрешите доступ к локальной сети при первом запросе iOS.',
      'Собеседник появится в списке сверху — можно слать текст, фото, видео и файлы любого размера (потоковая передача как в AirDrop).',
    ],
  },
  {
    id: 'mac',
    label: 'Mac ↔ iPhone',
    steps: [
      'Подключите Mac и iPhone к одной Wi-Fi сети (интернет не обязателен) или включите Bluetooth/Wi-Fi для P2P.',
      'Откройте «Настройки → Чат рядом» на Mac и на iPhone в режиме «Авто».',
      'Устройства найдут друг друга автоматически и выберут быстрый канал (Wi-Fi или P2P).',
      'Можно обмениваться сообщениями, фотографиями, видео и файлами любого размера напрямую с диска без ограничений по памяти.',
    ],
  },
  {
    id: 'hotspot',
    label: 'Точка доступа',
    steps: [
      'Если нет Wi-Fi роутера: включите «Режим модема» (точку доступа) на одном устройстве.',
      'Подключите второе устройство к этой Wi-Fi сети.',
      'В режиме «Авто» или «Wi-Fi» устройства найдут друг друга сами.',
      'Для подключения к локальному ретранслятору (или ESP32) нажмите иконку штекера в шапке и введите адрес ws://…',
    ],
  },
  {
    id: 'ble',
    label: 'Bluetooth',
    steps: [
      'Резервный канал, когда нельзя использовать Wi-Fi или P2P.',
      'Включите Bluetooth и выберите режим «BLE» на обоих устройствах.',
      'По Bluetooth передаются только текстовые сообщения (для фото и файлов переключитесь на «Авто», «P2P» или «Wi-Fi»).',
    ],
  },
];

const GROUP_GAP_MS = 3 * 60 * 1000;

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function resolveAccountName(): string {
  const user = readCache<any>('user');
  return (
    user?.display_name ||
    user?.first_name ||
    user?.username ||
    'Пользователь'
  );
}

function messagePreview(m: NearbyMessage): string {
  if (m.kind === 'text') return m.text || 'Сообщение';
  if (m.kind === 'image') return `🖼 ${m.fileName || 'Фото'}`;
  if (m.kind === 'video') return `🎬 ${m.fileName || 'Видео'}`;
  return `📎 ${m.fileName || 'Файл'}`;
}

export default function Nearby() {
  const navigate = useNavigate();
  const accountName = useMemo(() => resolveAccountName(), []);
  const [mode, setMode] = useState<NearbyTransportKind>('auto');
  const [peers, setPeers] = useState<NearbyPeer[]>([]);
  const [messages, setMessages] = useState<NearbyMessage[]>(() => loadNearbyMessages());
  const [activeChatId, setActiveChatId] = useState<string>('room');
  const [unreadByChat, setUnreadByChat] = useState<Record<string, number>>({});
  const [text, setText] = useState('');
  const [showRelayBar, setShowRelayBar] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>(() =>
    Capacitor.getPlatform() === 'ios' ? 'iphone' : 'mac',
  );
  const [relayUrl, setRelayUrl] = useState('ws://192.168.4.1:8765');
  const [relayConnected, setRelayConnected] = useState(false);
  const [statusError, setStatusError] = useState<string | undefined>();
  const [resolvedBlobUrls, setResolvedBlobUrls] = useState<Record<string, string>>({});
  const [dragOver, setDragOver] = useState(false);

  const managerRef = useRef<NearbyTransportManager | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const modeInitializedRef = useRef(false);
  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const blobUrlsRef = useRef<Record<string, string>>({});
  const dragDepthRef = useRef(0);

  useEffect(() => {
    void ensureNotifyPermission();
  }, []);

  // Load persisted IndexedDB blobs for offline media cards
  useEffect(() => {
    let alive = true;
    const missingKeys = messages
      .map((m) => m.blobKey)
      .filter((k): k is string => !!k && !blobUrlsRef.current[k]);
    if (missingKeys.length === 0) return;

    for (const key of missingKeys) {
      void loadNearbyBlob(key).then((blob) => {
        if (!alive || !blob || blobUrlsRef.current[key]) return;
        const url = URL.createObjectURL(blob);
        blobUrlsRef.current[key] = url;
        setResolvedBlobUrls((prev) => ({ ...prev, [key]: url }));
      });
    }
    return () => {
      alive = false;
    };
  }, [messages]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(blobUrlsRef.current)) {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }
      blobUrlsRef.current = {};
    };
  }, []);

  // Clear unread badge when switching chats
  useEffect(() => {
    setUnreadByChat((prev) => {
      if (!prev[activeChatId]) return prev;
      const next = { ...prev };
      delete next[activeChatId];
      return next;
    });
  }, [activeChatId]);

  const notifyForIncoming = (msg: NearbyMessage) => {
    if (msg.isMine) return;
    const dedupeKey = msg.transferId || msg.id;
    if (notifiedIdsRef.current.has(dedupeKey)) return;
    notifiedIdsRef.current.add(dedupeKey);
    if (notifiedIdsRef.current.size > 500) {
      const oldest = notifiedIdsRef.current.values().next().value;
      if (oldest) notifiedIdsRef.current.delete(oldest);
    }

    void playSfx('/sounds/receive.mp3', { volume: 0.6 });
    const preview = messagePreview(msg);
    const sameOpenChat = msg.chatId === activeChatIdRef.current;

    if (!sameOpenChat) {
      setUnreadByChat((prev) => ({
        ...prev,
        [msg.chatId]: (prev[msg.chatId] || 0) + 1,
      }));
    }

    if (!appOnScreen()) {
      showDesktopNotification({
        title: msg.senderName,
        body: preview,
        tag: `nearby:${msg.chatId}`,
        silent: true,
        onClick: () => setActiveChatId(msg.chatId),
      });
    } else if (!sameOpenChat) {
      toast(msg.senderName, {
        description: preview,
        action: {
          label: 'Открыть',
          onClick: () => setActiveChatId(msg.chatId),
        },
      });
    }
  };

  useEffect(() => {
    const mgr = new NearbyTransportManager();
    mgr.setLocalName(accountName);
    mgr.setListeners({
      onPeersChange: (nextPeers) => setPeers(nextPeers),
      onMessage: (msg) => {
        setMessages((prev) => {
          const existsIdx = msg.transferId
            ? prev.findIndex((x) => x.transferId === msg.transferId)
            : prev.findIndex((x) => x.id === msg.id);
          const next =
            existsIdx >= 0
              ? prev.map((x, idx) => (idx === existsIdx ? { ...x, ...msg } : x))
              : [...prev, msg];
          saveNearbyMessages(next);
          return next;
        });
        if (!msg.isMine && (!msg.transferStatus || msg.transferStatus === 'done')) {
          notifyForIncoming(msg);
        }
      },
      onMessageUpdate: (transferId, patch) => {
        let completedIncoming: NearbyMessage | null = null;
        setMessages((prev) => {
          let found = false;
          const next = prev.map((m) => {
            if (m.transferId !== transferId) return m;
            found = true;
            const merged = { ...m, ...patch };
            if (!merged.isMine && m.transferStatus !== 'done' && merged.transferStatus === 'done') {
              completedIncoming = merged;
            }
            return merged;
          });
          if (!found && patch.id) {
            const full = patch as NearbyMessage;
            next.push(full);
            if (!full.isMine && full.transferStatus === 'done') {
              completedIncoming = full;
            }
          }
          saveNearbyMessages(next);
          return next;
        });
        if (completedIncoming) {
          notifyForIncoming(completedIncoming);
        }
      },
      onStatusChange: (st) => {
        setRelayConnected(st.relayConnected);
        setStatusError(st.error);
      },
    });
    managerRef.current = mgr;
    void mgr.start(mode);

    return () => {
      void mgr.stop();
      managerRef.current = null;
    };
  }, [accountName]);

  useEffect(() => {
    if (!modeInitializedRef.current) {
      modeInitializedRef.current = true;
      return;
    }
    if (!managerRef.current) return;
    setStatusError(undefined);
    void managerRef.current.stop().then(() => managerRef.current?.start(mode));
  }, [mode]);

  const chatMessages = useMemo(
    () => messages.filter((m) => m.chatId === activeChatId),
    [messages, activeChatId],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length, activeChatId]);

  const activePeer = peers.find((p) => p.id === activeChatId);
  const activeGuide = GUIDE_TABS.find((g) => g.id === guideTab) || GUIDE_TABS[0];

  const handleSendText = async () => {
    const trimmed = text.trim();
    if (!trimmed || !managerRef.current) return;
    setStatusError(undefined);
    try {
      const sent = await managerRef.current.sendMessage(activeChatId, {
        kind: 'text',
        text: trimmed,
      });
      void playSfx('/sounds/send.mp3', { volume: 0.3 });
      setMessages((prev) => {
        const next = [...prev, sent];
        saveNearbyMessages(next);
        return next;
      });
      setText('');
    } catch (err: any) {
      setStatusError(err?.message || 'Ошибка отправки');
    }
  };

  const handleStreamFile = async (input: {
    file?: File;
    nativeFile?: Awaited<ReturnType<NearbyTransportManager['pickNativeFile']>>;
  }) => {
    if (!managerRef.current) return;
    setStatusError(undefined);
    try {
      const sent = await managerRef.current.sendFileStream(activeChatId, {
        file: input.file,
        nativeFile: input.nativeFile || undefined,
      });
      void playSfx('/sounds/send.mp3', { volume: 0.3 });
      setMessages((prev) => {
        const next = [...prev, sent];
        saveNearbyMessages(next);
        return next;
      });
    } catch (err: any) {
      setStatusError(err?.message || 'Не удалось отправить файл');
    }
  };

  const triggerPick = async (kind: 'media' | 'file') => {
    const mgr = managerRef.current;
    if (mgr?.supportsNativeMediaPicker()) {
      try {
        const picked = await mgr.pickNativeFile(kind);
        if (picked) await handleStreamFile({ nativeFile: picked });
      } catch (err: any) {
        setStatusError(err?.message || 'Не удалось выбрать файл');
      }
      return;
    }
    if (kind === 'media') imageInputRef.current?.click();
    else fileInputRef.current?.click();
  };

  const handleSaveOrOpen = async (m: NearbyMessage, src?: string) => {
    const mgr = managerRef.current;
    if (m.localPath && mgr) {
      try {
        const ok = await mgr.shareNativeFile(m.localPath, m.fileName);
        if (ok) return;
      } catch {}
    }
    if (!src) return;
    const href = m.httpUrl ? `${m.httpUrl}${m.httpUrl.includes('?') ? '&' : '?'}download=1` : src;
    const a = document.createElement('a');
    a.href = href;
    a.download = m.fileName || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current++;
    setDragOver(true);
  };
  const onDragLeave = (e: DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files || []);
    for (const file of files) {
      void handleStreamFile({ file });
    }
  };

  const renderMessageContent = (m: NearbyMessage, src?: string) => {
    const inFlight = m.transferStatus === 'sending' || m.transferStatus === 'receiving';
    if (inFlight && m.kind !== 'text') {
      const pct = Math.round((m.progress || 0) * 100);
      const total = m.fileSize || 0;
      const loaded = total > 0 ? Math.round(total * (m.progress || 0)) : 0;
      return (
        <div className="min-w-[210px] max-w-[260px] space-y-1.5 py-0.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-background/20 flex items-center justify-center shrink-0">
              {m.kind === 'video' ? (
                <Film className="w-4 h-4" />
              ) : m.kind === 'image' ? (
                <ImageIcon className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium truncate">{m.fileName || 'Файл'}</div>
              <div className="text-[11px] opacity-80">
                {total > 0 ? `${formatBytes(loaded)} / ${formatBytes(total)}` : `${pct}%`}
                {m.speedBps && m.speedBps > 1024 ? ` · ${formatBytes(m.speedBps)}/с` : ''}
              </div>
            </div>
            {m.transferId && (
              <button
                type="button"
                onClick={() => managerRef.current?.cancelTransfer(m.transferId!)}
                className="p-1 rounded-full hover:bg-background/20 transition shrink-0"
                title="Отменить передачу"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="h-1.5 w-full rounded-full bg-background/25 overflow-hidden">
            <div
              className="h-full rounded-full bg-current transition-all duration-150"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>
        </div>
      );
    }

    if (m.transferStatus === 'cancelled') {
      return (
        <div className="flex items-center gap-2 text-xs opacity-75 py-0.5">
          <X className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{m.fileName ? `${m.fileName} — отменено` : 'Передача отменена'}</span>
        </div>
      );
    }

    if (m.transferStatus === 'error') {
      return (
        <div className="text-xs text-destructive py-0.5">
          {m.fileName ? `${m.fileName}: ` : ''}
          {m.errorText || 'Ошибка передачи'}
        </div>
      );
    }

    if (m.kind === 'image' && src) {
      return (
        <div className="space-y-1">
          <img
            src={src}
            alt={m.fileName || 'фото'}
            className="max-w-[260px] max-h-[300px] rounded-xl object-cover cursor-pointer"
            onClick={() => void handleSaveOrOpen(m, src)}
          />
          {m.fileName && (
            <div className="flex items-center justify-between gap-2 text-[11px] opacity-80">
              <span className="truncate max-w-[170px]">{m.fileName}</span>
              <button
                type="button"
                onClick={() => void handleSaveOrOpen(m, src)}
                className="underline underline-offset-2 shrink-0"
              >
                Сохранить
              </button>
            </div>
          )}
        </div>
      );
    }

    if (m.kind === 'video' && src) {
      return (
        <div className="space-y-1.5">
          <video
            src={src}
            controls
            playsInline
            preload="metadata"
            className="max-w-[260px] max-h-[300px] rounded-xl bg-black"
          />
          <div className="flex items-center justify-between gap-2 text-[11px] opacity-80">
            <span className="truncate max-w-[165px]">
              {m.fileName || 'Видео'} {m.fileSize ? `· ${formatBytes(m.fileSize)}` : ''}
            </span>
            <button
              type="button"
              onClick={() => void handleSaveOrOpen(m, src)}
              className="inline-flex items-center gap-1 underline underline-offset-2 shrink-0"
            >
              <Download className="w-3 h-3" />
              Сохранить
            </button>
          </div>
        </div>
      );
    }

    if (m.kind === 'file') {
      return (
        <button
          type="button"
          onClick={() => void handleSaveOrOpen(m, src)}
          className="flex items-center gap-2.5 py-0.5 text-left hover:opacity-85 transition w-full max-w-[260px]"
        >
          <div className="w-9 h-9 rounded-xl bg-background/20 flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium truncate">{m.fileName || 'Файл'}</div>
            <div className="text-[11px] opacity-75">{formatBytes(m.fileSize)}</div>
          </div>
          <Download className="w-4 h-4 shrink-0 opacity-80" />
        </button>
      );
    }

    return <p className="whitespace-pre-wrap break-words leading-snug">{m.text}</p>;
  };

  return (
    <div
      className="h-screen flex flex-col bg-background text-foreground nav-rail-pad relative overflow-hidden"
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {dragOver && (
        <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-md flex items-center justify-center p-6 pointer-events-none">
          <div className="border-2 border-dashed border-primary rounded-2xl bg-surface-1 px-8 py-10 text-center space-y-2 shadow-xl">
            <UploadCloud className="w-10 h-10 text-primary mx-auto" />
            <p className="text-body font-semibold">Отпустите файл, чтобы отправить без интернета</p>
            <p className="text-small text-subtle">Фото, видео или файл любого размера уйдёт потоком по P2P / Wi-Fi</p>
          </div>
        </div>
      )}

      {/* Top Header (WYX style) */}
      <header className="px-3 pad-safe-top pb-2.5 border-b border-border bg-surface-1 shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2 pt-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="w-9 h-9 -ml-1 rounded-full flex items-center justify-center hover:bg-surface-2 active:opacity-60 shrink-0"
              aria-label="Назад в настройки"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <h1 className="text-sm font-semibold truncate">Чат рядом</h1>
                <span className="text-[11px] text-subtle font-normal truncate hidden sm:inline">
                  · без интернета
                </span>
              </div>
              <p className="text-[11px] text-subtle truncate">
                {peers.length > 0
                  ? `${peers.length} рядом · поток как в AirDrop`
                  : 'Поиск устройств поблизости…'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Button
              type="button"
              size="icon"
              variant={showGuide ? 'secondary' : 'ghost'}
              className="h-8 w-8 rounded-full"
              onClick={() => setShowGuide((v) => !v)}
              title="Инструкция по подключению"
            >
              <HelpCircle className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant={relayConnected || showRelayBar ? 'secondary' : 'ghost'}
              className="h-8 w-8 rounded-full"
              onClick={() => setShowRelayBar((v) => !v)}
              title="Wi-Fi ретранслятор"
            >
              <Plug className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 rounded-full text-subtle hover:text-destructive"
              onClick={() => setMessages(clearNearbyMessages(activeChatId))}
              title="Очистить этот чат"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Transport Selector Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {TRANSPORT_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium shrink-0 transition ${
                  active
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-surface-2 text-subtle hover:text-foreground'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Optional Local Wi-Fi Relay Bar */}
        {showRelayBar && (
          <div className="flex items-center gap-2 pt-1">
            <Input
              value={relayUrl}
              onChange={(e) => setRelayUrl(e.target.value)}
              placeholder="ws://192.168.4.1:8765"
              className="h-8 text-xs font-mono bg-surface-2"
            />
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs shrink-0"
              onClick={() =>
                relayConnected
                  ? managerRef.current?.disconnectRelay()
                  : managerRef.current?.connectRelay(relayUrl)
              }
            >
              {relayConnected ? 'Откл.' : 'Подкл.'}
            </Button>
          </div>
        )}
      </header>

      {/* Instruction Drawer */}
      {showGuide && (
        <section className="px-3 py-2.5 border-b border-border bg-surface-2/70 shrink-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {GUIDE_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setGuideTab(t.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 transition ${
                    guideTab === t.id
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-surface-3 text-subtle hover:text-foreground'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="p-1 text-subtle hover:text-foreground shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <ol className="text-xs text-subtle space-y-1 list-decimal list-inside pl-0.5">
            {activeGuide.steps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ol>
        </section>
      )}

      {statusError && (
        <div className="px-4 py-2 bg-destructive/15 text-destructive text-xs border-b border-destructive/20 shrink-0 flex items-center justify-between gap-2">
          <span className="truncate">{statusError}</span>
          <button type="button" onClick={() => setStatusError(undefined)} className="shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Split: Peers Sidebar + Chat Window */}
      <div className="flex flex-1 min-h-0 flex-col md:flex-row">
        <aside className="md:w-64 border-b md:border-b-0 md:border-r border-border p-2 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto shrink-0 bg-surface-1/60">
          <button
            type="button"
            onClick={() => setActiveChatId('room')}
            className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-left text-xs shrink-0 transition ${
              activeChatId === 'room'
                ? 'bg-primary/15 text-foreground ring-1 ring-primary/35'
                : 'hover:bg-surface-2 text-foreground'
            }`}
          >
            <div className="w-8 h-8 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold truncate">Общая комната</div>
              <div className="text-[11px] text-subtle">Все рядом</div>
            </div>
            {(unreadByChat.room || 0) > 0 && (
              <span className="bg-primary text-primary-foreground rounded-full text-[10px] font-semibold px-1.5 min-w-[18px] h-[18px] inline-flex items-center justify-center shrink-0">
                {unreadByChat.room}
              </span>
            )}
          </button>

          {peers.map((peer) => {
            const DeviceIcon = peer.platform === 'macos' ? Laptop : Smartphone;
            const active = activeChatId === peer.id;
            const unread = unreadByChat[peer.id] || 0;
            return (
              <button
                key={peer.id}
                type="button"
                onClick={() => setActiveChatId(peer.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-left text-xs shrink-0 transition ${
                  active
                    ? 'bg-primary/15 text-foreground ring-1 ring-primary/35'
                    : 'hover:bg-surface-2 text-foreground'
                }`}
              >
                <Identicon id={peer.id} className="w-8 h-8 rounded-full shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate max-w-[130px]">{peer.name}</div>
                  <div className="text-[11px] text-subtle flex items-center gap-1 uppercase">
                    <DeviceIcon className="w-3 h-3 shrink-0" />
                    <span>{peer.activeTransport}</span>
                  </div>
                </div>
                {unread > 0 && (
                  <span className="bg-primary text-primary-foreground rounded-full text-[10px] font-semibold px-1.5 min-w-[18px] h-[18px] inline-flex items-center justify-center shrink-0">
                    {unread}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        {/* Chat Messages + WYX Composer */}
        <main className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-3 md:px-5 py-3 space-y-1.5">
            {chatMessages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 gap-2.5 text-subtle">
                <Radio className="w-8 h-8 opacity-30" />
                <p className="text-xs max-w-[280px]">
                  {activeChatId === 'room'
                    ? 'Общая комната для всех устройств поблизости. Отправьте сообщение, фото, видео или любой файл потоком.'
                    : `Личный чат с ${activePeer?.name || 'собеседником'}.`}
                </p>
                {!showGuide && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 text-xs rounded-full gap-1.5"
                    onClick={() => setShowGuide(true)}
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    Как подключиться
                  </Button>
                )}
              </div>
            ) : (
              chatMessages.map((m, idx) => {
                const prev = idx > 0 ? chatMessages[idx - 1] : null;
                const next = idx + 1 < chatMessages.length ? chatMessages[idx + 1] : null;
                const firstInGroup =
                  !prev || prev.senderId !== m.senderId || m.timestamp - prev.timestamp > GROUP_GAP_MS;
                const lastInGroup =
                  !next || next.senderId !== m.senderId || next.timestamp - m.timestamp > GROUP_GAP_MS;
                const src = (m.blobKey && resolvedBlobUrls[m.blobKey]) || m.mediaData || m.httpUrl;

                return (
                  <div
                    key={m.id}
                    className={`flex items-end gap-2 max-w-[84%] md:max-w-[72%] ${
                      m.isMine ? 'ml-auto justify-end' : 'mr-auto justify-start'
                    } ${firstInGroup ? 'mt-2' : ''}`}
                  >
                    {!m.isMine && (
                      <div className="w-7 shrink-0">
                        {lastInGroup && <Identicon id={m.senderId || m.senderName} className="w-7 h-7 rounded-full" />}
                      </div>
                    )}
                    <div
                      className={`px-3 pt-1.5 pb-[5px] text-sm shadow-sm ${
                        m.isMine
                          ? `msg-bubble msg-own ${lastInGroup ? 'bubble-own' : ''}`
                          : `msg-bubble msg-peer ${lastInGroup ? 'bubble-in' : ''}`
                      }`}
                    >
                      {!m.isMine && firstInGroup && (
                        <div className="text-[11px] font-medium opacity-75 mb-0.5">{m.senderName}</div>
                      )}
                      {renderMessageContent(m, src)}
                      <div className="flex items-center justify-end gap-1 mt-1 text-[10px] opacity-65 select-none">
                        <span>{m.transport.toUpperCase()}</span>
                        <span>·</span>
                        <span>{formatTime(m.timestamp)}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* WYX Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendText();
            }}
            className="chat-compose px-3 py-2 pad-safe-bottom bg-surface-2 md:bg-transparent border-t border-border md:border-t-0 shrink-0"
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*,video/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleStreamFile({ file });
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleStreamFile({ file });
              }}
            />
            <div className="flex items-center gap-1.5 bg-surface-1 border border-border rounded-full px-1.5 py-1 shadow-sm">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 rounded-full shrink-0 text-subtle hover:text-foreground"
                onClick={() => void triggerPick('file')}
                title="Отправить файл потоком (Wi-Fi / P2P)"
              >
                <Paperclip className="w-4 h-4" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 rounded-full shrink-0 text-subtle hover:text-foreground"
                onClick={() => void triggerPick('media')}
                title="Отправить фото или видео потоком (Wi-Fi / P2P)"
              >
                <ImageIcon className="w-4 h-4" />
              </Button>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Сообщение…"
                className="flex-1 min-w-0 bg-transparent px-2 py-1 text-sm text-foreground placeholder:text-subtle focus:outline-none"
              />
              <Button
                type="submit"
                size="icon"
                className="h-8 w-8 rounded-full shrink-0"
                disabled={!text.trim()}
              >
                <Send className="w-4 h-4" />
              </Button>
            </div>
          </form>
        </main>
      </div>
    </div>
  );
}
