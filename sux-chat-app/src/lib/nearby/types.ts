export type NearbyPlatform = 'ios' | 'android' | 'macos' | 'web' | 'esp32';

export type NearbyTransportKind = 'auto' | 'p2p' | 'wifi' | 'ble';

export type ActiveTransport = 'p2p' | 'wifi' | 'ble';

export interface NearbyCapabilities {
  wifi: boolean;
  ble: boolean;
  p2p: boolean;
}

export interface NearbyPeer {
  id: string;
  name: string;
  platform: NearbyPlatform;
  capabilities: NearbyCapabilities;
  /** Best common transport negotiated with this peer */
  activeTransport: ActiveTransport;
  rssi?: number;
  lastSeen: number;
  connected: boolean;
}

export type NearbyMessageKind = 'text' | 'image' | 'voice' | 'file';

export interface NearbyMessage {
  id: string;
  /** 'room' for broadcast room, or peer.id for 1-on-1 */
  chatId: string;
  senderId: string;
  senderName: string;
  kind: NearbyMessageKind;
  text?: string;
  /** Base64 or object URL for local media / files */
  mediaData?: string;
  mimeType?: string;
  fileName?: string;
  fileSize?: number;
  durationSec?: number;
  timestamp: number;
  transport: ActiveTransport;
  isMine: boolean;
}

export type NearbyPacket =
  | {
      type: 'hello';
      peerId: string;
      name: string;
      platform: NearbyPlatform;
      capabilities: NearbyCapabilities;
    }
  | {
      type: 'message';
      message: Omit<NearbyMessage, 'isMine' | 'transport'>;
    }
  | {
      type: 'ack';
      messageId: string;
    };

export interface NearbyTransportState {
  scanning: boolean;
  mode: NearbyTransportKind;
  peers: NearbyPeer[];
  error?: string;
}

/**
 * Negotiate the best common transport between local device and a remote peer.
 * Priority: Platform P2P (same OS) > Wi-Fi LAN/Hotspot > BLE.
 */
export function negotiateBestTransport(
  localPlatform: NearbyPlatform,
  localCaps: NearbyCapabilities,
  remote: Pick<NearbyPeer, 'platform' | 'capabilities'>,
): ActiveTransport {
  const sameNativeP2P =
    localCaps.p2p &&
    remote.capabilities.p2p &&
    ((localPlatform === 'ios' && remote.platform === 'ios') ||
      (localPlatform === 'macos' && remote.platform === 'ios') ||
      (localPlatform === 'ios' && remote.platform === 'macos') ||
      (localPlatform === 'android' && remote.platform === 'android'));

  if (sameNativeP2P) return 'p2p';
  if (localCaps.wifi && remote.capabilities.wifi) return 'wifi';
  return 'ble';
}
