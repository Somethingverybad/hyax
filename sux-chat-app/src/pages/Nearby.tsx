import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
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
  Trash2,
  Plug,
  Users,
  Smartphone,
  Laptop,
  HelpCircle,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NearbyTransportManager } from '@/lib/nearby/transport';
import {
  clearNearbyMessages,
  loadNearbyMessages,
  saveNearbyMessages,
} from '@/lib/nearby/storage';
import type {
  NearbyMessage,
  NearbyPeer,
  NearbyTransportKind,
} from '@/lib/nearby/types';
import { readCache } from '@/lib/session-cache';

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
      'Собеседник появится в списке сверху — можно слать текст, фото и файлы до 10 МБ.',
    ],
  },
  {
    id: 'mac',
    label: 'Mac ↔ iPhone',
    steps: [
      'Подключите Mac и iPhone к одной Wi-Fi сети (интернет не обязателен) или включите Bluetooth/Wi-Fi для P2P.',
      'Откройте «Настройки → Чат рядом» на Mac и на iPhone в режиме «Авто».',
      'Устройства найдут друг друга автоматически и выберут быстрый канал (Wi-Fi или P2P).',
      'Можно обмениваться сообщениями, фотографиями и файлами до 10 МБ.',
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

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

function formatBytes(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function resolveAccountName(): string {
  const user = readCache<any>('user') || readCache<any>('me');
  return (
    user?.display_name ||
    user?.first_name ||
    user?.username ||
    'Пользователь'
  );
}

export default function Nearby() {
  const navigate = useNavigate();
  const accountName = useMemo(() => resolveAccountName(), []);
  const [mode, setMode] = useState<NearbyTransportKind>('auto');
  const [peers, setPeers] = useState<NearbyPeer[]>([]);
  const [messages, setMessages] = useState<NearbyMessage[]>(() => loadNearbyMessages());
  const [activeChatId, setActiveChatId] = useState<string>('room');
  const [text, setText] = useState('');
  const [showRelayBar, setShowRelayBar] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>(() =>
    Capacitor.getPlatform() === 'ios' ? 'iphone' : 'mac',
  );
  const [relayUrl, setRelayUrl] = useState('ws://192.168.4.1:81');
  const [relayConnected, setRelayConnected] = useState(false);
  const [statusError, setStatusError] = useState<string | undefined>();
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const managerRef = useRef<NearbyTransportManager | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const modeInitializedRef = useRef(false);

  // Track iOS/mobile keyboard so input bar stays directly above keyboard
  useEffect(() => {
    let removeShow: (() => void) | undefined;
    let removeHide: (() => void) | undefined;

    if (Capacitor.isNativePlatform()) {
      void Keyboard.addListener('keyboardWillShow', (info) => {
        setKeyboardHeight(info.keyboardHeight || 0);
      }).then((h) => {
        removeShow = () => void h.remove();
      });
      void Keyboard.addListener('keyboardWillHide', () => {
        setKeyboardHeight(0);
      }).then((h) => {
        removeHide = () => void h.remove();
      });
    }

    const onViewportResize = () => {
      if (!window.visualViewport) return;
      const diff = window.innerHeight - window.visualViewport.height;
      if (diff > 100) setKeyboardHeight(diff);
      else if (!Capacitor.isNativePlatform()) setKeyboardHeight(0);
    };
    window.visualViewport?.addEventListener('resize', onViewportResize);

    return () => {
      removeShow?.();
      removeHide?.();
      window.visualViewport?.removeEventListener('resize', onViewportResize);
    };
  }, []);

  useEffect(() => {
    const mgr = new NearbyTransportManager();
    mgr.setLocalName(accountName);
    mgr.setListeners({
      onPeersChange: (nextPeers) => setPeers(nextPeers),
      onMessage: (msg) => {
        setMessages((prev) => {
          const next = [...prev, msg];
          saveNearbyMessages(next);
          return next;
        });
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
  }, [chatMessages.length, activeChatId, keyboardHeight]);

  const activePeer = peers.find((p) => p.id === activeChatId);
  const keyboardOpen = keyboardHeight > 0;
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

  const handleSendAttachment = (file: File, kind: 'image' | 'file') => {
    if (!managerRef.current) return;
    if (file.size > MAX_FILE_BYTES) {
      setStatusError('Файл слишком большой (максимум 10 МБ для локальной передачи).');
      return;
    }
    setStatusError(undefined);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const sent = await managerRef.current!.sendMessage(activeChatId, {
          kind,
          mediaData: String(reader.result),
          mimeType: file.type || 'application/octet-stream',
          fileName: file.name,
          fileSize: file.size,
        });
        setMessages((prev) => {
          const next = [...prev, sent];
          saveNearbyMessages(next);
          return next;
        });
      } catch (err: any) {
        setStatusError(err?.message || 'Не удалось отправить файл');
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div
      className="flex flex-col bg-background text-foreground"
      style={{
        height: keyboardOpen ? `calc(100dvh - ${keyboardHeight}px)` : '100dvh',
      }}
    >
      {/* Top Header */}
      <header className="px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 border-b border-border/60 bg-card/70 backdrop-blur-md space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 rounded-full shrink-0"
              onClick={() => navigate('/profile')}
              title="Назад в настройки"
            >
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <h1 className="text-sm font-semibold truncate">Чат рядом</h1>
              </div>
              <p className="text-[11px] text-muted-foreground truncate">
                {peers.length > 0
                  ? `Найдено: ${peers.length}`
                  : 'Поиск устройств рядом…'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant={showGuide ? 'secondary' : 'ghost'}
              className="h-8 w-8 rounded-full"
              onClick={() => setShowGuide((v) => !v)}
              title="Инструкция по устройствам"
            >
              <HelpCircle className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant={showRelayBar || relayConnected ? 'secondary' : 'ghost'}
              className="h-8 w-8 rounded-full"
              onClick={() => setShowRelayBar((v) => !v)}
              title="Подключиться по IP / ESP32"
            >
              <Plug className={`w-4 h-4 ${relayConnected ? 'text-emerald-400' : ''}`} />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 rounded-full text-muted-foreground hover:text-destructive"
              onClick={() => setMessages(clearNearbyMessages(activeChatId))}
              title="Очистить историю"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Transport Segmented Control */}
        <div className="grid grid-cols-4 gap-1 bg-muted/70 p-1 rounded-xl">
          {TRANSPORT_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-xs font-medium transition ${
                  active
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Optional manual Wi-Fi relay bar */}
        {showRelayBar && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <Input
              value={relayUrl}
              onChange={(e) => setRelayUrl(e.target.value)}
              className="h-8 text-xs font-mono rounded-lg"
              placeholder="ws://192.168.4.1:81"
            />
            <Button
              size="sm"
              variant={relayConnected ? 'destructive' : 'secondary'}
              className="h-8 text-xs px-3 rounded-lg shrink-0"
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

      {/* Collapsible Device Guide */}
      {showGuide && (
        <section className="px-3 py-3 border-b border-border/60 bg-card/90 backdrop-blur-md space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Как пользоваться</span>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="text-muted-foreground hover:text-foreground p-0.5"
              aria-label="Закрыть инструкцию"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {GUIDE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGuideTab(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 transition ${
                  guideTab === tab.id
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <ol className="space-y-1 text-xs text-muted-foreground list-decimal list-inside leading-relaxed">
            {activeGuide.steps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ol>
        </section>
      )}

      {statusError && (
        <div className="px-4 py-2 bg-destructive/15 text-destructive text-xs border-b border-destructive/20 shrink-0">
          {statusError}
        </div>
      )}

      {/* Main Split: Peers + Chat */}
      <div className="flex flex-1 min-h-0 flex-col md:flex-row">
        {/* Peers bar */}
        <aside className="md:w-64 border-b md:border-b-0 md:border-r border-border/60 p-2 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto shrink-0 bg-card/30">
          <button
            type="button"
            onClick={() => setActiveChatId('room')}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-left text-xs shrink-0 transition ${
              activeChatId === 'room'
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'bg-muted/50 hover:bg-muted text-foreground'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold truncate">Общая комната</div>
              <div className="text-[10px] opacity-80">Все рядом</div>
            </div>
          </button>

          {peers.map((peer) => {
            const DeviceIcon = peer.platform === 'macos' ? Laptop : Smartphone;
            const active = activeChatId === peer.id;
            return (
              <button
                key={peer.id}
                type="button"
                onClick={() => setActiveChatId(peer.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-left text-xs shrink-0 transition ${
                  active
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-muted/50 hover:bg-muted text-foreground'
                }`}
              >
                <DeviceIcon className="w-4 h-4 shrink-0 opacity-80" />
                <div className="min-w-0">
                  <div className="font-semibold truncate max-w-[140px]">{peer.name}</div>
                  <div className="text-[10px] opacity-80 uppercase">
                    {peer.activeTransport}
                  </div>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Chat Messages + Composer */}
        <main className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
            {chatMessages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6 gap-2.5 text-muted-foreground">
                <Radio className="w-8 h-8 opacity-30" />
                <p className="text-xs max-w-[260px]">
                  {activeChatId === 'room'
                    ? 'Общая комната для всех устройств поблизости. Отправьте сообщение, фото или файл.'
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
              chatMessages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col max-w-[82%] ${
                    m.isMine ? 'ml-auto items-end' : 'mr-auto items-start'
                  }`}
                >
                  {!m.isMine && (
                    <span className="text-[10px] text-muted-foreground mb-0.5 px-1.5">
                      {m.senderName}
                    </span>
                  )}
                  <div
                    className={`rounded-2xl px-3.5 py-2 text-sm shadow-sm ${
                      m.isMine
                        ? 'bg-primary text-primary-foreground rounded-br-md'
                        : 'bg-muted text-foreground rounded-bl-md'
                    }`}
                  >
                    {m.kind === 'image' && m.mediaData ? (
                      <img
                        src={m.mediaData}
                        alt={m.fileName || 'фото'}
                        className="max-w-[240px] max-h-[280px] rounded-xl object-cover"
                      />
                    ) : m.kind === 'file' && m.mediaData ? (
                      <a
                        href={m.mediaData}
                        download={m.fileName || 'file'}
                        className="flex items-center gap-2.5 py-0.5 hover:opacity-85 transition"
                      >
                        <div className="w-9 h-9 rounded-xl bg-background/20 flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium truncate max-w-[170px]">
                            {m.fileName || 'Файл'}
                          </div>
                          <div className="text-[10px] opacity-75">
                            {formatBytes(m.fileSize)}
                          </div>
                        </div>
                        <Download className="w-4 h-4 shrink-0 opacity-80" />
                      </a>
                    ) : (
                      <p className="whitespace-pre-wrap break-words leading-snug">{m.text}</p>
                    )}

                    <div className="flex items-center justify-end gap-1 mt-1 text-[10px] opacity-65">
                      <span>{m.transport.toUpperCase()}</span>
                      <span>·</span>
                      <span>{formatTime(m.timestamp)}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendText();
            }}
            className={`flex items-center gap-1.5 px-2.5 pt-2 border-t border-border/60 bg-card/80 backdrop-blur-md shrink-0 ${
              keyboardOpen ? 'pb-2' : 'pb-[max(0.5rem,env(safe-area-inset-bottom))]'
            }`}
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) handleSendAttachment(file, 'image');
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) handleSendAttachment(file, 'file');
              }}
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-9 w-9 rounded-full shrink-0"
              onClick={() => fileInputRef.current?.click()}
              title="Отправить файл (Wi-Fi / P2P)"
            >
              <Paperclip className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-9 w-9 rounded-full shrink-0"
              onClick={() => imageInputRef.current?.click()}
              title="Отправить фото (Wi-Fi / P2P)"
            >
              <ImageIcon className="w-4 h-4" />
            </Button>
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Сообщение…"
              className="flex-1 h-9 rounded-full px-3.5 text-sm"
            />
            <Button
              type="submit"
              size="icon"
              className="h-9 w-9 rounded-full shrink-0"
              disabled={!text.trim()}
            >
              <Send className="w-4 h-4" />
            </Button>
          </form>
        </main>
      </div>
    </div>
  );
}
