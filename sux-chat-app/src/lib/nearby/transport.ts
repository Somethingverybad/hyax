import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  ActiveTransport,
  NearbyCapabilities,
  NearbyMessage,
  NearbyPacket,
  NearbyPeer,
  NearbyPlatform,
  NearbyTransportKind,
  negotiateBestTransport,
} from './types';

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
  addListener(
    eventName: 'peerFound' | 'peerLost' | 'packetReceived' | 'error',
    listenerFunc: (data: any) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const NativeNearby = registerPlugin<NearbyNativePlugin>('NearbyTransport');

export type NearbyEventListener = {
  onPeersChange?: (peers: NearbyPeer[]) => void;
  onMessage?: (msg: NearbyMessage) => void;
  onStatusChange?: (status: { scanning: boolean; relayConnected: boolean; error?: string }) => void;
};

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

export class NearbyTransportManager {
  readonly peerId: string;
  readonly platform: NearbyPlatform;
  readonly capabilities: NearbyCapabilities;

  private peers = new Map<string, NearbyPeer>();
  private seenMessageIds = new Set<string>();
  private ws: WebSocket | null = null;
  private bc: BroadcastChannel | null = null;
  private scanning = false;
  private mode: NearbyTransportKind = 'auto';
  private localName = 'Гость';
  private listeners: NearbyEventListener = {};
  private nativeCleanups: Array<() => void> = [];

  constructor(peerId?: string) {
    this.peerId = peerId || `peer_${Math.random().toString(36).slice(2, 10)}`;
    this.platform = detectLocalPlatform();
    this.capabilities = getLocalCapabilities(this.platform);
  }

  setListeners(listeners: NearbyEventListener): void {
    this.listeners = listeners;
  }

  setLocalName(name: string): void {
    this.localName = name.trim() || 'Гость';
  }

  getPeers(): NearbyPeer[] {
    return Array.from(this.peers.values());
  }

  async start(mode: NearbyTransportKind = 'auto'): Promise<void> {
    this.mode = mode;
    this.scanning = true;
    this.emitStatus();

    // 1. Same-device BroadcastChannel (great for quick local testing)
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
          name: this.localName,
          mode,
        });
      } catch (err: any) {
        this.emitStatus(err?.message || 'Нативный плагин NearbyTransport ещё не подключён');
      }
    }

    // 3. Electron (Mac) Wi-Fi/UDP bridge if available
    const electronNearby = (window as any).electronAPI?.nearby;
    if (electronNearby?.startDiscovery) {
      try {
        if (electronNearby.onPeer) {
          const offPeer = electronNearby.onPeer((data: any) => {
            if (data) this.handleIncomingPacket(data as NearbyPacket, 'wifi');
          });
          if (typeof offPeer === 'function') this.nativeCleanups.push(offPeer);
        }
        if (electronNearby.onPacket) {
          const offPkt = electronNearby.onPacket(({ packet, transport }: any) => {
            try {
              this.handleIncomingPacket(JSON.parse(packet), transport || 'wifi');
            } catch {}
          });
          if (typeof offPkt === 'function') this.nativeCleanups.push(offPkt);
        }
        await electronNearby.startDiscovery({
          peerId: this.peerId,
          name: this.localName,
          mode,
        });
      } catch (err: any) {
        this.emitStatus(err?.message);
      }
    }
  }

  async stop(): Promise<void> {
    this.scanning = false;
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
    const electronNearby = (window as any).electronAPI?.nearby;
    if (electronNearby?.stopDiscovery) {
      try {
        await electronNearby.stopDiscovery();
      } catch {
        // Ignore
      }
    }
    this.emitStatus();
  }

  /**
   * Connect directly to a local Wi-Fi WebSocket relay (e.g. ESP32 SoftAP at ws://192.168.4.1:81
   * or another phone/Mac hotspot).
   */
  connectRelay(url: string): void {
    this.disconnectRelay();
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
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
  }

  async sendMessage(
    chatId: string,
    payload: Pick<
      NearbyMessage,
      'kind' | 'text' | 'mediaData' | 'mimeType' | 'fileName' | 'fileSize' | 'durationSec'
    >,
  ): Promise<NearbyMessage> {
    const targetPeer = chatId !== 'room' ? this.peers.get(chatId) : undefined;
    const hasElectronWifi = !!(window as any).electronAPI?.nearby?.sendPacket;
    const transport: ActiveTransport =
      this.mode !== 'auto'
        ? this.mode
        : targetPeer
          ? targetPeer.activeTransport
          : this.ws?.readyState === WebSocket.OPEN || hasElectronWifi
            ? 'wifi'
            : 'ble';

    if (transport === 'ble' && payload.kind !== 'text') {
      throw new Error('По Bluetooth (BLE) поддерживаются только текстовые сообщения. Для фото и файлов переключитесь на Wi-Fi или P2P.');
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
    const serialized = JSON.stringify(packet);

    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(serialized);
    }
    const electronNearby = (window as any).electronAPI?.nearby;
    if (electronNearby?.sendPacket) {
      try {
        await electronNearby.sendPacket(serialized);
      } catch {}
    }
    if (this.bc) {
      this.bc.postMessage(packet);
    }
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeNearby.sendPacket({ targetPeerId: chatId, packet: serialized });
      } catch {
        // Fallback already sent via WS/BC if available
      }
    }

    return { ...msgCore, transport, isMine: true };
  }

  private buildHelloPacket(): NearbyPacket {
    return {
      type: 'hello',
      peerId: this.peerId,
      name: this.localName,
      platform: this.platform,
      capabilities: this.capabilities,
    };
  }

  private handleIncomingPacket(packet: NearbyPacket, via: ActiveTransport): void {
    if (packet.type === 'hello') {
      if (packet.peerId === this.peerId) return;
      const activeTransport =
        this.mode !== 'auto'
          ? this.mode
          : negotiateBestTransport(this.platform, this.capabilities, {
              platform: packet.platform,
              capabilities: packet.capabilities,
            });
      const peer: NearbyPeer = {
        id: packet.peerId,
        name: packet.name,
        platform: packet.platform,
        capabilities: packet.capabilities,
        activeTransport,
        lastSeen: Date.now(),
        connected: true,
      };
      this.peers.set(peer.id, peer);
      this.listeners.onPeersChange?.(this.getPeers());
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
      const normalizedChatId =
        packet.message.chatId === 'room' ? 'room' : packet.message.senderId;
      this.listeners.onMessage?.({
        ...packet.message,
        chatId: normalizedChatId,
        transport: via,
        isMine: false,
      });
    }
  }

  private async attachNativeListeners(): Promise<void> {
    const h1 = await NativeNearby.addListener('peerFound', (peer: NearbyPeer & { wsUrl?: string }) => {
      this.peers.set(peer.id, peer);
      this.listeners.onPeersChange?.(this.getPeers());
      if (peer.wsUrl && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
        this.connectRelay(peer.wsUrl);
      }
    });
    const h2 = await NativeNearby.addListener('peerLost', ({ peerId }: { peerId: string }) => {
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
    this.nativeCleanups.push(
      () => void h1.remove(),
      () => void h2.remove(),
      () => void h3.remove(),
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
