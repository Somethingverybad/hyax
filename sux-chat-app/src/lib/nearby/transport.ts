import { Capacitor, registerPlugin } from '@capacitor/core';
import { applog } from '@/lib/applog';
import type { TextEntity } from '@/lib/format';
import {
  checkOfflinePackCompleteness,
  emitOfflinePackProgress,
  getOfflineMediaBlob,
  getOfflinePack,
  putOfflineMediaBytes,
  upsertOfflinePackFromP2P,
  type OfflinePackItem,
} from '@/lib/offlinePacks';
import { loadNearbyContacts, saveNearbyBlob, upsertNearbyContact } from './storage';
import {
  ActiveTransport,
  NearbyCapabilities,
  NearbyContact,
  NearbyInlineAsset,
  NearbyMessage,
  NearbyMessageKind,
  NearbyPacket,
  NearbyPackRef,
  NearbyPeer,
  NearbyPlatform,
  NearbyTransportKind,
  negotiateBestTransport,
} from './types';

export interface NativePickedFile {
  localPath: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  kind: NearbyMessageKind;
}

export interface NearbyNativePlugin {
  startDiscovery(options: {
    peerId: string;
    name: string;
    mode: NearbyTransportKind;
  }): Promise<void>;
  stopDiscovery(): Promise<void>;
  sendPacket(options: {
    targetPeerId: string; // 'room' or specific peerId
    packet: string;
  }): Promise<{ transport: ActiveTransport }>;
  pickFile(options: {
    kind: 'media' | 'file';
  }): Promise<(NativePickedFile & { cancelled?: boolean }) | { cancelled: true }>;
  sendFile(options: {
    localPath: string;
    targetPeerId: string;
    transferId: string;
    chatId: string;
    senderId: string;
    senderName: string;
    kind: NearbyMessageKind;
    fileName: string;
    mimeType: string;
    fileSize: number;
  }): Promise<{ transport: string; sentPeers: number }>;
  cancelTransfer(options: { transferId: string }): Promise<void>;
  shareFile(options: { localPath: string; fileName?: string }): Promise<void>;
  notifyLocal(options: { title: string; body: string; chatId: string; force?: boolean }): Promise<void>;
  addListener(
    eventName:
      | 'peerFound'
      | 'peerLost'
      | 'packetReceived'
      | 'fileIncoming'
      | 'fileProgress'
      | 'fileComplete'
      | 'fileReceived'
      | 'fileError'
      | 'error',
    listenerFunc: (data: any) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const NativeNearby = registerPlugin<NearbyNativePlugin>('NearbyTransport');

export type NearbyEventListener = {
  onPeersChange?: (peers: NearbyPeer[]) => void;
  onContactsChange?: (contacts: Record<string, NearbyContact>) => void;
  onMessage?: (msg: NearbyMessage) => void;
  onMessageUpdate?: (transferId: string, patch: Partial<NearbyMessage>) => void;
  onTyping?: (info: { peerId: string; name: string; chatId: string; active: boolean }) => void;
  onStatusChange?: (status: { scanning: boolean; relayConnected: boolean; error?: string }) => void;
};

const CHUNK_BYTES = 192 * 1024; // 192 KB chunk fallback for Web/WS
const PACK_ITEM_CHUNK_BYTES = 140 * 1024; // 140 KB chunks for background P2P pack sync
const INLINE_ASSET_MAX_BYTES = 150 * 1024; // Instant inline delivery for stickers & custom emojis

function guessAssetMime(fileUrl: string): string {
  const lower = fileUrl.toLowerCase();
  if (lower.endsWith('.tgs')) return 'application/gzip';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

function kindFromMime(mimeType: string, fileName = ''): NearbyMessageKind {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (/\.(jpg|jpeg|png|gif|webp|heic)$/i.test(fileName)) return 'image';
  if (/\.(mp4|mov|webm|mkv|m4v)$/i.test(fileName)) return 'video';
  return 'file';
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Apple MCPeerID(displayName:) падает с Objective-C исключением, если UTF-8 длина
 * строки "\(name)|\(peerId)" превышает 63 байта (или пуста).
 * Обрезаем имя по байтам UTF-8 для нативного discovery, сохраняя полное имя в JSON-пакетах.
 */
function safeDiscoveryName(rawName: string, peerId: string): string {
  const cleaned = (rawName || 'WYX').replace(/\|/g, '·').trim() || 'WYX';
  const enc = new TextEncoder();
  const peerBytes = enc.encode(peerId).length;
  const maxNameBytes = Math.max(8, 56 - 1 - peerBytes);
  if (enc.encode(cleaned).length <= maxNameBytes) return cleaned;
  let out = '';
  let used = 0;
  for (const ch of cleaned) {
    const b = enc.encode(ch).length;
    if (used + b > maxNameBytes) break;
    out += ch;
    used += b;
  }
  return out.trim() || 'WYX';
}

function isHttpsWebOrigin(): boolean {
  return typeof window !== 'undefined' && window.location?.protocol === 'https:';
}

function canOpenUrlFromOrigin(url?: string | null): boolean {
  if (!url) return false;
  if (!isHttpsWebOrigin()) return true;
  // Из https:// WebView (например, iOS Capacitor https://localhost) браузер блокирует
  // незашифрованные ws:// и http:// на внешние LAN-адреса как Mixed Content.
  if (url.startsWith('wss://') || url.startsWith('https://')) return true;
  try {
    const u = new URL(url);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function detectLocalPlatform(): NearbyPlatform {
  const capPlatform = Capacitor.getPlatform();
  if (capPlatform === 'ios') return 'ios';
  if (capPlatform === 'android') return 'android';
  if (typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent)) {
    return 'macos';
  }
  return 'web';
}

export function getLocalCapabilities(platform: NearbyPlatform): NearbyCapabilities {
  if (platform === 'ios' || platform === 'android') {
    return { wifi: true, ble: true, p2p: true };
  }
  if (platform === 'macos') {
    return { wifi: true, ble: false, p2p: true };
  }
  return { wifi: true, ble: false, p2p: false };
}

type ActiveTransfer = {
  cancel: () => void;
  startedAt: number;
  lastBytes: number;
  lastAt: number;
  speedBps: number;
};

type IncomingChunkState = {
  meta: {
    transferId: string;
    chatId: string;
    senderId: string;
    senderName: string;
    kind: NearbyMessageKind;
    fileName: string;
    mimeType: string;
    fileSize: number;
    transport: ActiveTransport;
  };
  total: number;
  receivedCount: number;
  receivedBytes: number;
  parts: (Uint8Array | undefined)[];
  startedAt: number;
};

export class NearbyTransportManager {
  readonly peerId: string;
  readonly platform: NearbyPlatform;
  readonly capabilities: NearbyCapabilities;

  private peers = new Map<string, NearbyPeer>();
  private seenMessageIds = new Set<string>();
  private seenTransferIds = new Set<string>();
  private ws: WebSocket | null = null;
  private httpRelayBase: string | null = null;
  private bc: BroadcastChannel | null = null;
  private scanning = false;
  private mode: NearbyTransportKind = 'auto';
  private localName = 'Гость';
  private localAvatar?: string;
  private profileSentTo = new Set<string>();
  private listeners: NearbyEventListener = {};
  private nativeCleanups: Array<() => void> = [];
  private activeTransfers = new Map<string, ActiveTransfer>();
  private incomingChunks = new Map<string, IncomingChunkState>();
  private requestedPacksAt = new Map<string, number>();
  private activePackStreams = new Set<string>();
  private incomingPackItems = new Map<
    string,
    { total: number; count: number; parts: (Uint8Array | undefined)[] }
  >();
  private lifecycleChain: Promise<void> = Promise.resolve();

  constructor(peerId?: string) {
    this.peerId = peerId || `d_${Math.random().toString(36).replace(/[^a-z0-9]/g, '').padEnd(8, '0').slice(0, 8)}`;
    this.platform = detectLocalPlatform();
    this.capabilities = getLocalCapabilities(this.platform);
  }

  setListeners(listeners: NearbyEventListener): void {
    this.listeners = listeners;
  }

  setLocalName(name: string): void {
    const next = name.trim() || 'Гость';
    const changed = next !== this.localName;
    this.localName = next;
    if (changed && this.scanning) {
      this.profileSentTo.clear();
      void this.broadcastProfile('room');
    }
  }

  setLocalAvatar(avatar?: string): void {
    const next = avatar && avatar.length <= 24000 ? avatar : undefined;
    const changed = next !== this.localAvatar;
    this.localAvatar = next;
    if (changed && this.scanning) {
      this.profileSentTo.clear();
      void this.broadcastProfile('room');
    }
  }

  async broadcastProfile(targetPeerId = 'room'): Promise<void> {
    if (!this.localName && !this.localAvatar) return;
    await this.dispatchPacket(
      {
        type: 'profile',
        peerId: this.peerId,
        name: this.localName,
        avatar: this.localAvatar,
      },
      targetPeerId,
    );
  }

  sendTyping(chatId: string, active: boolean): void {
    if (!this.scanning) return;
    void this.dispatchPacket(
      {
        type: 'typing',
        peerId: this.peerId,
        name: this.localName,
        chatId,
        active,
      },
      chatId,
    );
  }

  getPeers(): NearbyPeer[] {
    return Array.from(this.peers.values());
  }

  getElectronNearby() {
    return (window as any).electronAPI?.nearby;
  }

  supportsNativeMediaPicker(): boolean {
    return Capacitor.getPlatform() === 'ios' || !!this.getElectronNearby()?.pickFile;
  }

  async pickNativeFile(kind: 'media' | 'file'): Promise<NativePickedFile | null> {
    if (Capacitor.getPlatform() === 'ios') {
      const res = await NativeNearby.pickFile({ kind });
      if (!res || 'cancelled' in res && res.cancelled) return null;
      const picked = res as NativePickedFile;
      if (!picked.localPath) return null;
      return {
        localPath: picked.localPath,
        fileName: picked.fileName || 'file',
        fileSize: Number(picked.fileSize) || 0,
        mimeType: picked.mimeType || 'application/octet-stream',
        kind: picked.kind || kindFromMime(picked.mimeType || '', picked.fileName || ''),
      };
    }
    const electronNearby = this.getElectronNearby();
    if (electronNearby?.pickFile) {
      const picked = await electronNearby.pickFile({ kind });
      if (!picked?.path) return null;
      return {
        localPath: picked.path,
        fileName: picked.name || 'file',
        fileSize: Number(picked.size) || 0,
        mimeType: picked.mimeType || 'application/octet-stream',
        kind: picked.kind || kindFromMime(picked.mimeType || '', picked.name || ''),
      };
    }
    return null;
  }

  async shareNativeFile(localPath: string, fileName?: string): Promise<boolean> {
    if (Capacitor.getPlatform() === 'ios') {
      await NativeNearby.shareFile({ localPath, fileName });
      return true;
    }
    const electronNearby = this.getElectronNearby();
    if (electronNearby?.saveFileAs) {
      const res = await electronNearby.saveFileAs(localPath, fileName);
      return !!res?.ok;
    }
    return false;
  }

  notifyIncomingMessage(msg: NearbyMessage): void {
    if (Capacitor.getPlatform() !== 'ios' || typeof document === 'undefined' || !document.hidden) return;
    const body =
      msg.kind === 'text'
        ? msg.text || 'Сообщение'
        : msg.kind === 'sticker'
          ? `${msg.stickerMeta?.emoji || '🎭'} Стикер`
          : msg.kind === 'image'
            ? `🖼 ${msg.fileName || 'Фото'}`
            : msg.kind === 'video'
              ? `🎬 ${msg.fileName || 'Видео'}`
              : msg.kind === 'voice'
                ? '🎤 Голосовое сообщение'
                : `📎 ${msg.fileName || 'Файл'}`;
    void NativeNearby.notifyLocal({
      title: msg.senderName,
      body,
      chatId: msg.chatId,
    }).catch(() => {});
  }

  async start(mode: NearbyTransportKind = 'auto'): Promise<void> {
    const run = async () => {
      if (this.scanning) {
        await this.stopInternal();
      }
      await this.startInternal(mode);
    };
    this.lifecycleChain = this.lifecycleChain.then(run, run);
    return this.lifecycleChain;
  }

  private async startInternal(mode: NearbyTransportKind): Promise<void> {
    this.mode = mode;
    this.scanning = true;
    for (const cleanup of this.nativeCleanups) cleanup();
    this.nativeCleanups = [];
    this.emitStatus();

    const discoveryName = safeDiscoveryName(this.localName, this.peerId);
    applog.info(`nearby start peer=${this.peerId} platform=${this.platform} mode=${mode}`);

    // 1. Same-device BroadcastChannel
    if (typeof BroadcastChannel !== 'undefined' && !this.bc) {
      this.bc = new BroadcastChannel('wyx_nearby_v1');
      this.bc.onmessage = (ev) => {
        if (ev.data) this.handleIncomingPacket(ev.data as NearbyPacket, 'wifi');
      };
      this.bc.postMessage(this.buildHelloPacket());
    }

    // 2. Native Capacitor plugin (iOS / Android)
    if (Capacitor.isNativePlatform()) {
      try {
        await this.attachNativeListeners();
        await NativeNearby.startDiscovery({
          peerId: this.peerId,
          name: discoveryName,
          mode,
        });
      } catch (err: any) {
        applog.warn(`nearby native start failed: ${err?.message || err}`);
        this.emitStatus(err?.message || 'Нативный плагин NearbyTransport ещё не подключён');
      }
    }

    // 3. Electron (Mac) Wi-Fi/UDP + MPC bridge
    const electronNearby = this.getElectronNearby();
    if (electronNearby?.startDiscovery) {
      try {
        this.attachElectronListeners(electronNearby);
        await electronNearby.startDiscovery({
          peerId: this.peerId,
          name: discoveryName,
          mode,
        });
      } catch (err: any) {
        applog.warn(`nearby electron start failed: ${err?.message || err}`);
        this.emitStatus(err?.message);
      }
    }
  }

  async stop(): Promise<void> {
    const run = async () => {
      await this.stopInternal();
    };
    this.lifecycleChain = this.lifecycleChain.then(run, run);
    return this.lifecycleChain;
  }

  private async stopInternal(): Promise<void> {
    this.scanning = false;
    for (const [id, tr] of this.activeTransfers) {
      tr.cancel();
      this.activeTransfers.delete(id);
    }
    this.incomingChunks.clear();
    this.incomingPackItems.clear();
    this.activePackStreams.clear();
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    this.disconnectRelay();
    for (const cleanup of this.nativeCleanups) cleanup();
    this.nativeCleanups = [];

    if (Capacitor.isNativePlatform()) {
      try {
        await NativeNearby.stopDiscovery();
      } catch {
        // Ignore if native plugin not installed yet
      }
    }
    const electronNearby = this.getElectronNearby();
    if (electronNearby?.stopDiscovery) {
      try {
        await electronNearby.stopDiscovery();
      } catch {
        // Ignore
      }
    }
    this.emitStatus();
  }

  connectRelay(url: string): void {
    this.disconnectRelay();
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      try {
        const u = new URL(url);
        u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
        u.pathname = '';
        u.search = '';
        this.httpRelayBase = u.toString().replace(/\/$/, '');
      } catch {
        this.httpRelayBase = null;
      }
      ws.onopen = () => {
        ws.send(JSON.stringify(this.buildHelloPacket()));
        this.emitStatus();
      };
      ws.onmessage = (ev) => {
        try {
          const packet = JSON.parse(String(ev.data)) as NearbyPacket;
          this.handleIncomingPacket(packet, 'wifi');
        } catch {
          // Ignore malformed packet
        }
      };
      ws.onerror = () => {
        this.emitStatus(`Не удалось подключиться к ${url}`);
      };
      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.emitStatus();
        }
      };
    } catch (err: any) {
      this.emitStatus(err?.message || 'Ошибка WebSocket');
    }
  }

  disconnectRelay(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
      this.emitStatus();
    }
    this.httpRelayBase = null;
  }

  private resolveTransport(chatId: string): ActiveTransport {
    const targetPeer = chatId !== 'room' ? this.peers.get(chatId) : undefined;
    const hasElectronWifi = !!this.getElectronNearby()?.sendPacket;
    return this.mode !== 'auto'
      ? this.mode
      : targetPeer
        ? targetPeer.activeTransport
        : this.ws?.readyState === WebSocket.OPEN || hasElectronWifi
          ? 'wifi'
          : 'ble';
  }

  private async dispatchPacket(packet: NearbyPacket, targetPeerId = 'room'): Promise<void> {
    const serialized = JSON.stringify(packet);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(serialized);
    }
    const electronNearby = this.getElectronNearby();
    if (electronNearby?.sendPacket) {
      try {
        await electronNearby.sendPacket(serialized, targetPeerId);
      } catch {}
    }
    if (this.bc) {
      this.bc.postMessage(packet);
    }
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeNearby.sendPacket({ targetPeerId, packet: serialized });
      } catch {
        // Fallback already sent via WS/BC if available
      }
    }
  }

  async sendMessage(
    chatId: string,
    payload: Pick<
      NearbyMessage,
      | 'kind'
      | 'text'
      | 'entities'
      | 'stickerMeta'
      | 'packRefs'
      | 'inlineAssets'
      | 'mediaData'
      | 'mimeType'
      | 'fileName'
      | 'fileSize'
      | 'durationSec'
    >,
  ): Promise<NearbyMessage> {
    const transport = this.resolveTransport(chatId);

    if (transport === 'ble' && payload.kind !== 'text') {
      throw new Error(
        'По Bluetooth (BLE) поддерживаются только текстовые сообщения. Для стикеров, фото и файлов переключитесь на Wi-Fi или P2P.',
      );
    }

    const msgCore: Omit<NearbyMessage, 'isMine' | 'transport'> = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      chatId,
      senderId: this.peerId,
      senderName: this.localName,
      timestamp: Date.now(),
      ...payload,
    };

    const packet: NearbyPacket = { type: 'message', message: msgCore };
    await this.dispatchPacket(packet, chatId);

    const { inlineAssets: _wireOnly, ...storedCore } = msgCore;
    return { ...storedCore, transport, isMine: true };
  }

  /** Отправка стикера с мгновенной доставкой самого файла и метаданных набора для фоновой P2P-докачки. */
  async sendStickerMessage(
    chatId: string,
    sticker: OfflinePackItem,
    pack: { id: string; name: string; stickers_count?: number },
  ): Promise<NearbyMessage> {
    const transport = this.resolveTransport(chatId);
    if (transport === 'ble') {
      throw new Error(
        'По Bluetooth (BLE) поддерживаются только текстовые сообщения. Для стикеров переключитесь на Wi-Fi или P2P.',
      );
    }

    const blob = await getOfflineMediaBlob(sticker.file_url);
    let inlineAssets: NearbyInlineAsset[] | undefined;
    let streamAfter = false;

    if (blob && blob.size > 0) {
      if (blob.size <= INLINE_ASSET_MAX_BYTES) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        inlineAssets = [
          {
            fileUrl: sticker.file_url,
            mimeType: blob.type || guessAssetMime(sticker.file_url),
            dataB64: uint8ToBase64(bytes),
          },
        ];
      } else {
        streamAfter = true;
      }
    }

    const sent = await this.sendMessage(chatId, {
      kind: 'sticker',
      stickerMeta: {
        id: sticker.id,
        packId: pack.id,
        packName: pack.name,
        packCount: pack.stickers_count,
        fileUrl: sticker.file_url,
        fileName: sticker.file_name,
        emoji: sticker.emoji || undefined,
      },
      packRefs: [
        {
          packId: pack.id,
          packKind: 'sticker',
          packName: pack.name,
          packCount: pack.stickers_count,
        },
      ],
      inlineAssets,
    });

    if (streamAfter && blob) {
      void this.streamPackItemBlob(chatId, pack.id, sticker.id, sticker.file_url, blob, 0, 1);
    }

    return sent;
  }

  /** Отправка текста (включая кастомные эмодзи с мгновенной встройкой картинок/анимаций). */
  async sendTextWithCustomEmojis(
    chatId: string,
    text: string,
    entities?: TextEntity[],
    packRefs?: NearbyPackRef[],
  ): Promise<NearbyMessage> {
    const transport = this.resolveTransport(chatId);
    const customEntities = (entities || []).filter((e) => e.type === 'custom_emoji' && e.url);

    let inlineAssets: NearbyInlineAsset[] | undefined;
    const deferredBlobs: Array<{ packId: string; itemId: string; fileUrl: string; blob: Blob }> = [];

    if (customEntities.length > 0 && transport !== 'ble') {
      const seenUrls = new Set<string>();
      const assets: NearbyInlineAsset[] = [];
      let budgetUsed = 0;

      for (const ent of customEntities) {
        const fileUrl = ent.url!;
        if (seenUrls.has(fileUrl)) continue;
        seenUrls.add(fileUrl);
        const blob = await getOfflineMediaBlob(fileUrl);
        if (!blob || !blob.size) continue;
        if (blob.size <= INLINE_ASSET_MAX_BYTES && budgetUsed + blob.size <= 180 * 1024) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          assets.push({
            fileUrl,
            mimeType: blob.type || guessAssetMime(fileUrl),
            dataB64: uint8ToBase64(bytes),
          });
          budgetUsed += blob.size;
        } else {
          deferredBlobs.push({
            packId: ent.pack || 'emoji',
            itemId: ent.emoji_id || fileUrl,
            fileUrl,
            blob,
          });
        }
      }
      if (assets.length > 0) inlineAssets = assets;
    }

    const sent = await this.sendMessage(chatId, {
      kind: 'text',
      text,
      entities: entities?.length ? entities : undefined,
      packRefs: packRefs?.length ? packRefs : undefined,
      inlineAssets,
    });

    for (const [idx, d] of deferredBlobs.entries()) {
      void this.streamPackItemBlob(chatId, d.packId, d.itemId, d.fileUrl, d.blob, idx, deferredBlobs.length);
    }

    return sent;
  }

  /** Запросить набор у пиров поблизости, если его ещё нет в локальном IndexedDB-кэше. */
  async requestPackFromPeers(
    packId: string,
    packKind: 'sticker' | 'emoji',
    targetPeerId = 'room',
    expectedCount?: number,
  ): Promise<void> {
    if (!packId || !this.scanning) return;
    if (this.resolveTransport(targetPeerId) === 'ble') return;

    const lastReq = this.requestedPacksAt.get(packId) || 0;
    if (Date.now() - lastReq < 20_000) return;

    const { complete, haveItemIds } = await checkOfflinePackCompleteness(packId, expectedCount);
    if (complete) return;

    this.requestedPacksAt.set(packId, Date.now());
    await this.dispatchPacket(
      {
        type: 'pack-req',
        requesterId: this.peerId,
        packId,
        packKind,
        haveItemIds: haveItemIds.length ? haveItemIds : undefined,
      },
      targetPeerId,
    );
  }

  private async streamPackItemBlob(
    targetPeerId: string,
    packId: string,
    itemId: string,
    fileUrl: string,
    blob: Blob,
    itemIndex: number,
    itemTotal: number,
  ): Promise<void> {
    const mimeType = blob.type || guessAssetMime(fileUrl);
    const chunkTotal = Math.max(1, Math.ceil(blob.size / PACK_ITEM_CHUNK_BYTES));
    for (let chunkIndex = 0; chunkIndex < chunkTotal; chunkIndex++) {
      if (!this.scanning) return;
      const slice = blob.slice(
        chunkIndex * PACK_ITEM_CHUNK_BYTES,
        (chunkIndex + 1) * PACK_ITEM_CHUNK_BYTES,
      );
      const bytes = new Uint8Array(await slice.arrayBuffer());
      await this.dispatchPacket(
        {
          type: 'pack-item',
          packId,
          itemId,
          fileUrl,
          mimeType,
          chunkIndex,
          chunkTotal,
          dataB64: uint8ToBase64(bytes),
          itemIndex,
          itemTotal,
        },
        targetPeerId,
      );
    }
  }

  private async handlePackReq(packet: Extract<NearbyPacket, { type: 'pack-req' }>): Promise<void> {
    if (!this.scanning || packet.requesterId === this.peerId) return;
    const targetPeer = this.peers.get(packet.requesterId);
    if (targetPeer && targetPeer.activeTransport === 'ble') return;

    const streamKey = `${packet.requesterId}:${packet.packId}`;
    if (this.activePackStreams.has(streamKey)) return;

    const pack = await getOfflinePack(packet.packId);
    if (!pack || !pack.items.length) return;

    this.activePackStreams.add(streamKey);
    try {
      await this.dispatchPacket(
        {
          type: 'pack-meta',
          packId: pack.id,
          packKind: pack.kind,
          name: pack.name,
          authorName: pack.authorName || undefined,
          items: pack.items,
        },
        packet.requesterId,
      );

      const haveSet = new Set<string>(packet.haveItemIds || []);
      const missing = pack.items.filter((it) => !haveSet.has(it.id));
      for (let i = 0; i < missing.length; i++) {
        if (!this.scanning) break;
        const it = missing[i];
        const blob = await getOfflineMediaBlob(it.file_url);
        if (!blob || !blob.size) continue;
        await this.streamPackItemBlob(
          packet.requesterId,
          pack.id,
          it.id,
          it.file_url,
          blob,
          i,
          missing.length,
        );
        // Короткая пауза, чтобы фоновая передача набора не задерживала живые сообщения чата
        await new Promise((r) => setTimeout(r, 8));
      }
    } catch (err: any) {
      applog.warn(`nearby pack stream failed: ${err?.message || err}`);
    } finally {
      this.activePackStreams.delete(streamKey);
    }
  }

  async sendFileStream(
    chatId: string,
    input: { file?: File; nativeFile?: NativePickedFile; kind?: NearbyMessageKind; durationSec?: number },
  ): Promise<NearbyMessage> {
    const transport = this.resolveTransport(chatId);
    if (transport === 'ble') {
      throw new Error(
        'По Bluetooth (BLE) поддерживаются только текстовые сообщения. Для фото и файлов переключитесь на Wi-Fi или P2P.',
      );
    }

    const transferId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const msgId = `msg_${transferId}`;
    const electronNearby = this.getElectronNearby();

    const file = input.file;
    let nativeFile = input.nativeFile;

    // On Electron, resolve real OS disk path from dropped/selected File via webUtils
    if (!nativeFile && file && electronNearby?.getFilePath) {
      const resolvedPath = electronNearby.getFilePath(file);
      if (resolvedPath) {
        const mime = file.type || 'application/octet-stream';
        nativeFile = {
          localPath: resolvedPath,
          fileName: file.name,
          fileSize: file.size,
          mimeType: mime,
          kind: input.kind || kindFromMime(mime, file.name),
        };
      }
    }

    const fileName = nativeFile?.fileName || file?.name || 'file';
    const mimeType = nativeFile?.mimeType || file?.type || 'application/octet-stream';
    const fileSize = nativeFile?.fileSize ?? file?.size ?? 0;
    const kind = input.kind || nativeFile?.kind || kindFromMime(mimeType, fileName);

    const blobKey = file ? `blob_${transferId}` : undefined;
    let previewUrl: string | undefined;
    if (file) {
      void saveNearbyBlob(blobKey!, file);
      previewUrl = URL.createObjectURL(file);
    } else if (nativeFile?.localPath && Capacitor.getPlatform() === 'ios') {
      previewUrl = Capacitor.convertFileSrc(nativeFile.localPath);
    }

    const initialMsg: NearbyMessage = {
      id: msgId,
      chatId,
      senderId: this.peerId,
      senderName: this.localName,
      senderAvatar: this.localAvatar,
      kind,
      fileName,
      mimeType,
      fileSize,
      durationSec: input.durationSec,
      mediaData: previewUrl,
      localPath: nativeFile?.localPath,
      blobKey,
      transferId,
      transferStatus: 'sending',
      progress: 0,
      timestamp: Date.now(),
      transport,
      isMine: true,
    };

    const targetPeer = chatId !== 'room' ? this.peers.get(chatId) : undefined;
    const rawHttpBase = this.httpRelayBase || targetPeer?.httpBase || null;
    const peerHttpBase = canOpenUrlFromOrigin(rawHttpBase) ? rawHttpBase : null;

    // Priority 1: Electron native disk stream (HTTP Range server + macOS Multipeer sendResource)
    if (nativeFile?.localPath && electronNearby?.sendFile) {
      const tracker = this.createTracker(transferId, () => {
        void electronNearby.cancelTransfer?.(transferId);
      });
      this.activeTransfers.set(transferId, tracker);

      const res = await electronNearby.sendFile({
        filePath: nativeFile.localPath,
        targetPeerId: chatId,
        transferId,
        chatId,
        senderId: this.peerId,
        senderName: this.localName,
        kind,
        fileName,
        mimeType,
        fileSize,
      });

      if (res?.ok) {
        const msg: NearbyMessage = {
          ...initialMsg,
          httpUrl: res.httpUrl,
          mediaData: initialMsg.mediaData || res.httpUrl,
          fileSize: res.fileSize || fileSize,
          // If no MPC peers connected, LAN peers pull directly over HTTP stream -> already ready
          transferStatus: res.hasP2P && this.hasP2PTargets(chatId) ? 'sending' : 'done',
          progress: res.hasP2P && this.hasP2PTargets(chatId) ? 0.05 : 1,
        };
        if (msg.transferStatus === 'done') this.activeTransfers.delete(transferId);
        return msg;
      }
    }

    // Priority 2: iOS native disk stream (MCSession.sendResource)
    if (Capacitor.getPlatform() === 'ios' && nativeFile?.localPath && this.mode !== 'wifi') {
      const tracker = this.createTracker(transferId, () => {
        void NativeNearby.cancelTransfer({ transferId });
      });
      this.activeTransfers.set(transferId, tracker);

      try {
        const res = await NativeNearby.sendFile({
          localPath: nativeFile.localPath,
          targetPeerId: chatId,
          transferId,
          chatId,
          senderId: this.peerId,
          senderName: this.localName,
          kind,
          fileName,
          mimeType,
          fileSize,
        });
        if (res?.sentPeers > 0) {
          return initialMsg;
        }
      } catch {
        // Fall through to Wi-Fi PUT / chunks if P2P failed
      }
      this.activeTransfers.delete(transferId);
    }

    // Obtain a Blob/File if we picked via iOS PHPicker/UIDocumentPicker and need Wi-Fi fallback
    let uploadBlob: Blob | undefined = file;
    if (!uploadBlob && nativeFile?.localPath && Capacitor.getPlatform() === 'ios') {
      try {
        const resp = await fetch(Capacitor.convertFileSrc(nativeFile.localPath));
        if (resp.ok) {
          uploadBlob = await resp.blob();
        }
      } catch {
        // Ignore
      }
    }

    if (!uploadBlob) {
      throw new Error('Не найден connected P2P-собеседник и локальный файл для передачи');
    }

    // Priority 3: Wi-Fi HTTP PUT streaming to Mac relay (zero base64 / zero RAM overhead)
    if (peerHttpBase) {
      this.startHttpPutTransfer(transferId, peerHttpBase, chatId, kind, fileName, mimeType, uploadBlob, initialMsg);
      return { ...initialMsg, transport: 'wifi' };
    }

    // Priority 4: Universal 192 KB chunked streaming over active WS / P2P packet / BC
    this.startChunkedTransfer(transferId, chatId, kind, fileName, mimeType, uploadBlob);
    return initialMsg;
  }

  private hasP2PTargets(chatId: string): boolean {
    if (chatId !== 'room') {
      const p = this.peers.get(chatId);
      return !!(p && p.activeTransport === 'p2p');
    }
    for (const p of this.peers.values()) {
      if (p.capabilities.p2p && (p.platform === 'ios' || p.platform === 'macos')) return true;
    }
    return false;
  }

  private createTracker(transferId: string, cancelFn: () => void): ActiveTransfer {
    const now = performance.now();
    return {
      cancel: cancelFn,
      startedAt: now,
      lastBytes: 0,
      lastAt: now,
      speedBps: 0,
    };
  }

  private updateTransferSpeed(transferId: string, completedBytes: number): number {
    const tr = this.activeTransfers.get(transferId);
    if (!tr) return 0;
    const now = performance.now();
    const dt = (now - tr.lastAt) / 1000;
    if (dt >= 0.25) {
      const db = Math.max(0, completedBytes - tr.lastBytes);
      tr.speedBps = dt > 0 ? db / dt : tr.speedBps;
      tr.lastBytes = completedBytes;
      tr.lastAt = now;
    } else if (tr.speedBps === 0 && now > tr.startedAt) {
      tr.speedBps = completedBytes / ((now - tr.startedAt) / 1000);
    }
    return tr.speedBps;
  }

  private startHttpPutTransfer(
    transferId: string,
    httpBase: string,
    chatId: string,
    kind: NearbyMessageKind,
    fileName: string,
    mimeType: string,
    blob: Blob,
    initialMsg: NearbyMessage,
  ): void {
    const xhr = new XMLHttpRequest();
    let cancelled = false;
    const tracker = this.createTracker(transferId, () => {
      cancelled = true;
      xhr.abort();
    });
    this.activeTransfers.set(transferId, tracker);

    xhr.open('PUT', `${httpBase}/nearby-file/${encodeURIComponent(transferId)}`, true);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(fileName));
    xhr.setRequestHeader('X-Chat-Id', encodeURIComponent(chatId));
    xhr.setRequestHeader('X-Sender-Id', encodeURIComponent(this.peerId));
    xhr.setRequestHeader('X-Sender-Name', encodeURIComponent(this.localName));
    xhr.setRequestHeader('X-Kind', encodeURIComponent(kind));
    xhr.setRequestHeader('X-Mime-Type', encodeURIComponent(mimeType));

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable || cancelled) return;
      const progress = ev.total > 0 ? Math.min(1, ev.loaded / ev.total) : 0;
      const speedBps = this.updateTransferSpeed(transferId, ev.loaded);
      this.listeners.onMessageUpdate?.(transferId, { progress, speedBps, transferStatus: 'sending' });
    };

    xhr.onload = () => {
      this.activeTransfers.delete(transferId);
      if (cancelled) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        let httpUrl: string | undefined;
        try {
          const body = JSON.parse(xhr.responseText);
          httpUrl = body.httpUrl;
        } catch {}
        this.listeners.onMessageUpdate?.(transferId, {
          transferStatus: 'done',
          progress: 1,
          speedBps: undefined,
          httpUrl: httpUrl || initialMsg.httpUrl,
        });
      } else {
        this.listeners.onMessageUpdate?.(transferId, {
          transferStatus: 'error',
          errorText: `HTTP ${xhr.status}`,
        });
      }
    };

    xhr.onerror = () => {
      this.activeTransfers.delete(transferId);
      if (!cancelled) {
        this.listeners.onMessageUpdate?.(transferId, {
          transferStatus: 'error',
          errorText: 'Ошибка передачи по Wi-Fi',
        });
      }
    };

    xhr.send(blob);
  }

  private startChunkedTransfer(
    transferId: string,
    chatId: string,
    kind: NearbyMessageKind,
    fileName: string,
    mimeType: string,
    blob: Blob,
  ): void {
    let cancelled = false;
    const tracker = this.createTracker(transferId, () => {
      cancelled = true;
    });
    this.activeTransfers.set(transferId, tracker);

    void (async () => {
      try {
        const total = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
        await this.dispatchPacket(
          {
            type: 'file-offer',
            transferId,
            chatId,
            senderId: this.peerId,
            senderName: this.localName,
            kind,
            fileName,
            mimeType,
            fileSize: blob.size,
            timestamp: Date.now(),
          },
          chatId,
        );

        let sentBytes = 0;
        for (let index = 0; index < total; index++) {
          if (cancelled) {
            await this.dispatchPacket({ type: 'file-cancel', transferId }, chatId);
            return;
          }
          const slice = blob.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
          const buf = new Uint8Array(await slice.arrayBuffer());
          const data = uint8ToBase64(buf);
          await this.dispatchPacket({ type: 'file-chunk', transferId, index, total, data }, chatId);
          sentBytes += buf.length;
          const progress = Math.min(1, (index + 1) / total);
          const speedBps = this.updateTransferSpeed(transferId, sentBytes);
          this.listeners.onMessageUpdate?.(transferId, {
            progress,
            speedBps,
            transferStatus: index + 1 >= total ? 'done' : 'sending',
          });
          if (index % 4 === 3) {
            await new Promise((r) => setTimeout(r, 4));
          }
        }
        this.activeTransfers.delete(transferId);
        this.listeners.onMessageUpdate?.(transferId, {
          transferStatus: 'done',
          progress: 1,
          speedBps: undefined,
        });
      } catch (err: any) {
        this.activeTransfers.delete(transferId);
        if (!cancelled) {
          this.listeners.onMessageUpdate?.(transferId, {
            transferStatus: 'error',
            errorText: err?.message || 'Ошибка передачи файла',
          });
        }
      }
    })();
  }

  cancelTransfer(transferId: string): void {
    const tr = this.activeTransfers.get(transferId);
    if (tr) {
      tr.cancel();
      this.activeTransfers.delete(transferId);
    }
    this.incomingChunks.delete(transferId);
    if (Capacitor.getPlatform() === 'ios') {
      void NativeNearby.cancelTransfer({ transferId }).catch(() => {});
    }
    void this.getElectronNearby()?.cancelTransfer?.(transferId);
    void this.dispatchPacket({ type: 'file-cancel', transferId });
    this.listeners.onMessageUpdate?.(transferId, {
      transferStatus: 'cancelled',
      speedBps: undefined,
    });
  }

  private buildHelloPacket(): NearbyPacket {
    return {
      type: 'hello',
      peerId: this.peerId,
      name: this.localName,
      avatar: this.localAvatar,
      platform: this.platform,
      capabilities: this.capabilities,
    };
  }

  private handleIncomingPacket(packet: NearbyPacket, via: ActiveTransport): void {
    if (packet.type === 'hello') {
      if (packet.peerId === this.peerId) return;
      const wsCandidate = (packet as any).wsUrl as string | undefined;
      if (packet.httpBase && canOpenUrlFromOrigin(packet.httpBase) && !this.httpRelayBase) {
        this.httpRelayBase = packet.httpBase;
      }
      const prev = this.peers.get(packet.peerId);
      const applePair =
        (this.platform === 'ios' || this.platform === 'macos') &&
        (packet.platform === 'ios' || packet.platform === 'macos');
      const mergedCaps: NearbyCapabilities = {
        wifi: Boolean(prev?.capabilities.wifi || packet.capabilities?.wifi),
        ble: Boolean(prev?.capabilities.ble || packet.capabilities?.ble),
        p2p: Boolean(prev?.capabilities.p2p || packet.capabilities?.p2p || applePair),
      };
      const activeTransport =
        this.mode !== 'auto'
          ? this.mode
          : negotiateBestTransport(this.platform, this.capabilities, {
              platform: packet.platform,
              capabilities: mergedCaps,
            });
      const savedAvatar = packet.avatar || prev?.avatar || loadNearbyContacts()[packet.peerId]?.avatar;
      const isNew = !prev;
      const peer: NearbyPeer = {
        id: packet.peerId,
        name: packet.name || prev?.name || 'Собеседник',
        avatar: savedAvatar,
        platform: packet.platform,
        capabilities: mergedCaps,
        activeTransport,
        wsUrl: wsCandidate || prev?.wsUrl,
        httpBase: packet.httpBase || prev?.httpBase,
        lastSeen: Date.now(),
        connected: true,
      };
      this.peers.set(peer.id, peer);
      if (isNew) {
        applog.info(`nearby peer hello id=${peer.id} platform=${peer.platform} transport=${activeTransport}`);
      }
      const contacts = upsertNearbyContact({
        id: peer.id,
        name: peer.name,
        avatar: savedAvatar,
        platform: peer.platform,
        lastTransport: activeTransport,
        lastSeen: peer.lastSeen,
      });
      this.listeners.onContactsChange?.(contacts);
      this.listeners.onPeersChange?.(this.getPeers());
      if (wsCandidate && canOpenUrlFromOrigin(wsCandidate) && activeTransport === 'wifi' && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
        this.connectRelay(wsCandidate);
      }
      if (!this.profileSentTo.has(peer.id)) {
        this.profileSentTo.add(peer.id);
        void this.broadcastProfile(peer.id);
      }
      return;
    }

    if (packet.type === 'profile') {
      if (packet.peerId === this.peerId) return;
      const prev = this.peers.get(packet.peerId);
      if (prev) {
        const updatedPeer: NearbyPeer = {
          ...prev,
          name: packet.name || prev.name,
          avatar: packet.avatar || prev.avatar,
          lastSeen: Date.now(),
        };
        this.peers.set(packet.peerId, updatedPeer);
        this.listeners.onPeersChange?.(this.getPeers());
      }
      const contacts = upsertNearbyContact({
        id: packet.peerId,
        name: packet.name,
        avatar: packet.avatar,
        lastTransport: via,
        lastSeen: Date.now(),
      });
      this.listeners.onContactsChange?.(contacts);
      return;
    }

    if (packet.type === 'typing') {
      if (packet.peerId === this.peerId) return;
      const normalizedChatId = packet.chatId === 'room' ? 'room' : packet.peerId;
      this.listeners.onTyping?.({
        peerId: packet.peerId,
        name: packet.name,
        chatId: normalizedChatId,
        active: packet.active,
      });
      return;
    }

    if (packet.type === 'message') {
      if (packet.message.senderId === this.peerId) return;
      if (this.seenMessageIds.has(packet.message.id)) return;
      this.seenMessageIds.add(packet.message.id);
      if (this.seenMessageIds.size > 1000) {
        const first = this.seenMessageIds.values().next().value;
        if (first) this.seenMessageIds.delete(first);
      }

      const { inlineAssets, ...cleanMessage } = packet.message;
      const normalizedChatId =
        cleanMessage.chatId === 'room' ? 'room' : cleanMessage.senderId;
      const incoming: NearbyMessage = {
        ...cleanMessage,
        chatId: normalizedChatId,
        transport: via,
        isMine: false,
      };

      const ingestAndSyncPacks = async () => {
        if (inlineAssets?.length) {
          await Promise.all(
            inlineAssets.map((a) =>
              putOfflineMediaBytes(a.fileUrl, a.mimeType, base64ToUint8(a.dataB64)),
            ),
          );
        }
        const refs: NearbyPackRef[] = [...(incoming.packRefs || [])];
        if (
          incoming.stickerMeta?.packId &&
          !refs.some((r) => r.packId === incoming.stickerMeta!.packId)
        ) {
          refs.push({
            packId: incoming.stickerMeta.packId,
            packKind: 'sticker',
            packName: incoming.stickerMeta.packName || 'Стикеры',
            packCount: incoming.stickerMeta.packCount,
          });
        }
        for (const ref of refs) {
          if (via !== 'ble') {
            await this.requestPackFromPeers(
              ref.packId,
              ref.packKind,
              incoming.senderId,
              ref.packCount,
            );
          }
        }
      };
      void ingestAndSyncPacks();

      this.notifyIncomingMessage(incoming);
      this.listeners.onMessage?.(incoming);
      return;
    }

    if (packet.type === 'file-offer') {
      if (packet.senderId === this.peerId) return;
      if (this.seenTransferIds.has(packet.transferId)) {
        if (packet.httpUrl) {
          this.listeners.onMessageUpdate?.(packet.transferId, { httpUrl: packet.httpUrl });
        }
        return;
      }
      this.seenTransferIds.add(packet.transferId);
      const normalizedChatId = packet.chatId === 'room' ? 'room' : packet.senderId;

      if (packet.httpUrl) {
        const readyMsg: NearbyMessage = {
          id: `msg_${packet.transferId}`,
          transferId: packet.transferId,
          chatId: normalizedChatId,
          senderId: packet.senderId,
          senderName: packet.senderName,
          kind: packet.kind,
          fileName: packet.fileName,
          mimeType: packet.mimeType,
          fileSize: packet.fileSize,
          httpUrl: packet.httpUrl,
          mediaData: packet.httpUrl,
          transferStatus: 'done',
          progress: 1,
          timestamp: packet.timestamp || Date.now(),
          transport: via,
          isMine: false,
        };
        this.notifyIncomingMessage(readyMsg);
        this.listeners.onMessage?.(readyMsg);
        return;
      }

      // Chunked stream incoming
      this.incomingChunks.set(packet.transferId, {
        meta: {
          transferId: packet.transferId,
          chatId: normalizedChatId,
          senderId: packet.senderId,
          senderName: packet.senderName,
          kind: packet.kind,
          fileName: packet.fileName,
          mimeType: packet.mimeType,
          fileSize: packet.fileSize,
          transport: via,
        },
        total: 0,
        receivedCount: 0,
        receivedBytes: 0,
        parts: [],
        startedAt: performance.now(),
      });

      this.listeners.onMessage?.({
        id: `msg_${packet.transferId}`,
        transferId: packet.transferId,
        chatId: normalizedChatId,
        senderId: packet.senderId,
        senderName: packet.senderName,
        kind: packet.kind,
        fileName: packet.fileName,
        mimeType: packet.mimeType,
        fileSize: packet.fileSize,
        transferStatus: 'receiving',
        progress: 0,
        timestamp: packet.timestamp || Date.now(),
        transport: via,
        isMine: false,
      });
      return;
    }

    if (packet.type === 'file-chunk') {
      const state = this.incomingChunks.get(packet.transferId);
      if (!state) return;
      state.total = packet.total;
      if (!state.parts[packet.index]) {
        const bytes = base64ToUint8(packet.data);
        state.parts[packet.index] = bytes;
        state.receivedCount++;
        state.receivedBytes += bytes.length;
      }
      const progress = state.total > 0 ? Math.min(1, state.receivedCount / state.total) : 0;
      const elapsed = Math.max(0.1, (performance.now() - state.startedAt) / 1000);
      const speedBps = state.receivedBytes / elapsed;

      if (state.total > 0 && state.receivedCount >= state.total) {
        const assembled = state.parts.filter((x): x is Uint8Array => !!x);
        const blob = new Blob(assembled as unknown as BlobPart[], {
          type: state.meta.mimeType || 'application/octet-stream',
        });
        const blobKey = `blob_${packet.transferId}`;
        void saveNearbyBlob(blobKey, blob);
        const mediaData = URL.createObjectURL(blob);
        this.incomingChunks.delete(packet.transferId);

        const completedMsg: NearbyMessage = {
          id: `msg_${packet.transferId}`,
          transferId: packet.transferId,
          chatId: state.meta.chatId,
          senderId: state.meta.senderId,
          senderName: state.meta.senderName,
          kind: state.meta.kind,
          fileName: state.meta.fileName,
          mimeType: state.meta.mimeType,
          fileSize: blob.size || state.meta.fileSize,
          blobKey,
          mediaData,
          transferStatus: 'done',
          progress: 1,
          speedBps: undefined,
          timestamp: Date.now(),
          transport: state.meta.transport,
          isMine: false,
        };
        this.notifyIncomingMessage(completedMsg);
        this.listeners.onMessageUpdate?.(packet.transferId, completedMsg);
      } else {
        this.listeners.onMessageUpdate?.(packet.transferId, {
          progress,
          speedBps,
          transferStatus: 'receiving',
        });
      }
      return;
    }

    if (packet.type === 'file-cancel') {
      this.incomingChunks.delete(packet.transferId);
      this.listeners.onMessageUpdate?.(packet.transferId, {
        transferStatus: 'cancelled',
        speedBps: undefined,
      });
      return;
    }

    if (packet.type === 'pack-req') {
      void this.handlePackReq(packet);
      return;
    }

    if (packet.type === 'pack-meta') {
      void upsertOfflinePackFromP2P({
        packId: packet.packId,
        packKind: packet.packKind,
        name: packet.name,
        authorName: packet.authorName,
        items: packet.items,
      });
      return;
    }

    if (packet.type === 'pack-item') {
      const key = `${packet.packId}:${packet.itemId}`;
      let entry = this.incomingPackItems.get(key);
      if (!entry || entry.total !== packet.chunkTotal) {
        entry = { total: packet.chunkTotal, count: 0, parts: [] };
        this.incomingPackItems.set(key, entry);
      }
      if (!entry.parts[packet.chunkIndex]) {
        entry.parts[packet.chunkIndex] = base64ToUint8(packet.dataB64);
        entry.count++;
      }
      if (entry.count >= entry.total) {
        this.incomingPackItems.delete(key);
        let assembled: Uint8Array;
        if (entry.total === 1 && entry.parts[0]) {
          assembled = entry.parts[0];
        } else {
          const totalLen = entry.parts.reduce((acc, p) => acc + (p ? p.byteLength : 0), 0);
          assembled = new Uint8Array(totalLen);
          let offset = 0;
          for (const p of entry.parts) {
            if (!p) continue;
            assembled.set(p, offset);
            offset += p.byteLength;
          }
        }
        void putOfflineMediaBytes(packet.fileUrl, packet.mimeType, assembled).then(() => {
          emitOfflinePackProgress({
            packId: packet.packId,
            loaded: packet.itemIndex + 1,
            total: packet.itemTotal,
          });
          if (packet.itemIndex + 1 >= packet.itemTotal) {
            this.requestedPacksAt.delete(packet.packId);
          }
        });
      }
    }
  }

  private handleNativeFileIncoming(d: any): void {
    const transferId = String(d?.transferId || '');
    if (!transferId) return;
    if (this.seenTransferIds.has(transferId)) return;
    this.seenTransferIds.add(transferId);

    const chatId = d.chatId === 'room' ? 'room' : String(d.senderId || d.chatId || 'room');
    const mimeType = String(d.mimeType || 'application/octet-stream');
    const fileName = String(d.fileName || 'file');
    const kind = (d.kind as NearbyMessageKind) || kindFromMime(mimeType, fileName);

    this.activeTransfers.set(
      transferId,
      this.createTracker(transferId, () => {}),
    );

    this.listeners.onMessage?.({
      id: `msg_${transferId}`,
      transferId,
      chatId,
      senderId: String(d.senderId || ''),
      senderName: String(d.senderName || 'Собеседник'),
      kind,
      fileName,
      mimeType,
      fileSize: Number(d.fileSize) || 0,
      transferStatus: 'receiving',
      progress: 0,
      timestamp: Date.now(),
      transport: (d.transport as ActiveTransport) || 'p2p',
      isMine: false,
    });
  }

  private handleNativeFileProgress(d: any): void {
    const transferId = String(d?.transferId || '');
    if (!transferId) return;
    const completedBytes = Number(d.completedBytes) || 0;
    const speedBps = this.updateTransferSpeed(transferId, completedBytes);
    this.listeners.onMessageUpdate?.(transferId, {
      progress: Math.min(1, Math.max(0, Number(d.progress) || 0)),
      speedBps,
      transferStatus: d.direction === 'receiving' ? 'receiving' : 'sending',
    });
  }

  private handleNativeFileComplete(d: any): void {
    const transferId = String(d?.transferId || '');
    if (!transferId) return;
    this.activeTransfers.delete(transferId);
    this.listeners.onMessageUpdate?.(transferId, {
      transferStatus: 'done',
      progress: 1,
      speedBps: undefined,
    });
  }

  private handleNativeFileReceived(d: any): void {
    const transferId = String(d?.transferId || '');
    if (!transferId) return;
    this.activeTransfers.delete(transferId);

    const chatId = d.chatId === 'room' ? 'room' : String(d.senderId || d.chatId || 'room');
    const mimeType = String(d.mimeType || 'application/octet-stream');
    const fileName = String(d.fileName || 'file');
    const kind = (d.kind as NearbyMessageKind) || kindFromMime(mimeType, fileName);
    const localPath = d.localPath ? String(d.localPath) : undefined;
    const mediaSrc =
      d.httpUrl
        ? String(d.httpUrl)
        : localPath && Capacitor.getPlatform() === 'ios'
          ? Capacitor.convertFileSrc(localPath)
          : undefined;

    const alreadySeen = this.seenTransferIds.has(transferId);
    this.seenTransferIds.add(transferId);

    const patch: NearbyMessage = {
      id: `msg_${transferId}`,
      transferId,
      chatId,
      senderId: String(d.senderId || ''),
      senderName: String(d.senderName || 'Собеседник'),
      kind,
      fileName,
      mimeType,
      fileSize: Number(d.fileSize) || 0,
      localPath,
      httpUrl: d.httpUrl ? String(d.httpUrl) : undefined,
      mediaData: mediaSrc,
      transferStatus: 'done',
      progress: 1,
      speedBps: undefined,
      timestamp: Date.now(),
      transport: (d.transport as ActiveTransport) || 'p2p',
      isMine: false,
    };

    if (alreadySeen) {
      this.listeners.onMessageUpdate?.(transferId, patch);
    } else {
      this.listeners.onMessage?.(patch);
    }
    this.notifyIncomingMessage(patch);
  }

  private handleNativeFileError(d: any): void {
    const transferId = String(d?.transferId || '');
    if (!transferId) return;
    this.activeTransfers.delete(transferId);
    this.listeners.onMessageUpdate?.(transferId, {
      transferStatus: 'error',
      speedBps: undefined,
      errorText: String(d.error || 'Ошибка передачи'),
    });
  }

  private attachElectronListeners(electronNearby: any): void {
    if (electronNearby.onPeer) {
      const off = electronNearby.onPeer((data: any) => {
        if (data) this.handleIncomingPacket(data as NearbyPacket, 'wifi');
      });
      if (typeof off === 'function') this.nativeCleanups.push(off);
    }
    if (electronNearby.onPacket) {
      const off = electronNearby.onPacket(({ packet, transport }: any) => {
        try {
          this.handleIncomingPacket(JSON.parse(packet), transport || 'wifi');
        } catch {}
      });
      if (typeof off === 'function') this.nativeCleanups.push(off);
    }
    if (electronNearby.onFileIncoming) {
      const off = electronNearby.onFileIncoming((d: any) => this.handleNativeFileIncoming(d));
      if (typeof off === 'function') this.nativeCleanups.push(off);
    }
    if (electronNearby.onFileProgress) {
      const off = electronNearby.onFileProgress((d: any) => this.handleNativeFileProgress(d));
      if (typeof off === 'function') this.nativeCleanups.push(off);
    }
    if (electronNearby.onFileComplete) {
      const off = electronNearby.onFileComplete((d: any) => this.handleNativeFileComplete(d));
      if (typeof off === 'function') this.nativeCleanups.push(off);
    }
    if (electronNearby.onFileReceived) {
      const off = electronNearby.onFileReceived((d: any) => this.handleNativeFileReceived(d));
      if (typeof off === 'function') this.nativeCleanups.push(off);
    }
    if (electronNearby.onFileError) {
      const off = electronNearby.onFileError((d: any) => this.handleNativeFileError(d));
      if (typeof off === 'function') this.nativeCleanups.push(off);
    }
  }

  private async attachNativeListeners(): Promise<void> {
    const h1 = await NativeNearby.addListener('peerFound', (peer: NearbyPeer & { wsUrl?: string; httpBase?: string }) => {
      if (!peer?.id || peer.id === this.peerId) return;
      const prev = this.peers.get(peer.id);
      const isNew = !prev;
      const applePair =
        (this.platform === 'ios' || this.platform === 'macos') &&
        (peer.platform === 'ios' || peer.platform === 'macos');
      const mergedCaps: NearbyCapabilities = {
        wifi: Boolean(prev?.capabilities.wifi || peer.capabilities?.wifi),
        ble: Boolean(prev?.capabilities.ble || peer.capabilities?.ble),
        p2p: Boolean(prev?.capabilities.p2p || peer.capabilities?.p2p || (peer.activeTransport === 'p2p') || applePair),
      };
      const negotiatedTransport: ActiveTransport =
        this.mode !== 'auto'
          ? this.mode
          : prev?.activeTransport === 'p2p' || peer.activeTransport === 'p2p'
            ? 'p2p'
            : negotiateBestTransport(this.platform, this.capabilities, {
                platform: peer.platform,
                capabilities: mergedCaps,
              });
      const connected = Boolean(
        peer.connected ||
        (prev?.connected && prev.activeTransport === 'p2p') ||
        peer.activeTransport === 'wifi',
      );
      const savedAvatar = peer.avatar || prev?.avatar || loadNearbyContacts()[peer.id]?.avatar;
      const enriched: NearbyPeer = {
        ...prev,
        ...peer,
        name: peer.name || prev?.name || 'Устройство',
        avatar: savedAvatar,
        capabilities: mergedCaps,
        activeTransport: negotiatedTransport,
        connected,
        wsUrl: peer.wsUrl || prev?.wsUrl,
        httpBase: peer.httpBase || prev?.httpBase,
        lastSeen: Date.now(),
      };
      this.peers.set(peer.id, enriched);
      if (isNew) {
        applog.info(`nearby native peerFound id=${peer.id} platform=${peer.platform} transport=${negotiatedTransport}`);
      }
      const contacts = upsertNearbyContact({
        id: peer.id,
        name: enriched.name,
        avatar: savedAvatar,
        platform: enriched.platform,
        lastTransport: enriched.activeTransport,
        lastSeen: enriched.lastSeen,
      });
      this.listeners.onContactsChange?.(contacts);
      this.listeners.onPeersChange?.(this.getPeers());
      if (enriched.httpBase && canOpenUrlFromOrigin(enriched.httpBase) && !this.httpRelayBase) {
        this.httpRelayBase = enriched.httpBase;
      }
      if (
        enriched.wsUrl &&
        canOpenUrlFromOrigin(enriched.wsUrl) &&
        negotiatedTransport === 'wifi' &&
        (!this.ws || this.ws.readyState !== WebSocket.OPEN)
      ) {
        this.connectRelay(enriched.wsUrl);
      }
      if (!this.profileSentTo.has(peer.id) && (Boolean(peer.connected) || this.ws?.readyState === WebSocket.OPEN)) {
        this.profileSentTo.add(peer.id);
        setTimeout(() => {
          void this.broadcastProfile(peer.id);
        }, 220);
      }
    });
    const h2 = await NativeNearby.addListener('peerLost', ({ peerId }: { peerId: string }) => {
      this.profileSentTo.delete(peerId);
      this.peers.delete(peerId);
      this.listeners.onPeersChange?.(this.getPeers());
    });
    const h3 = await NativeNearby.addListener(
      'packetReceived',
      ({ packet, transport }: { packet: string; transport: ActiveTransport }) => {
        try {
          this.handleIncomingPacket(JSON.parse(packet), transport);
        } catch {
          // Ignore malformed packet
        }
      },
    );
    const h4 = await NativeNearby.addListener('fileIncoming', (d: any) => this.handleNativeFileIncoming(d));
    const h5 = await NativeNearby.addListener('fileProgress', (d: any) => this.handleNativeFileProgress(d));
    const h6 = await NativeNearby.addListener('fileComplete', (d: any) => this.handleNativeFileComplete(d));
    const h7 = await NativeNearby.addListener('fileReceived', (d: any) => this.handleNativeFileReceived(d));
    const h8 = await NativeNearby.addListener('fileError', (d: any) => this.handleNativeFileError(d));

    this.nativeCleanups.push(
      () => void h1.remove(),
      () => void h2.remove(),
      () => void h3.remove(),
      () => void h4.remove(),
      () => void h5.remove(),
      () => void h6.remove(),
      () => void h7.remove(),
      () => void h8.remove(),
    );
  }

  private emitStatus(error?: string): void {
    this.listeners.onStatusChange?.({
      scanning: this.scanning,
      relayConnected: this.ws?.readyState === WebSocket.OPEN,
      error,
    });
  }
}
