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
  avatar?: string;
  platform: NearbyPlatform;
  capabilities: NearbyCapabilities;
  /** Best common transport negotiated with this peer */
  activeTransport: ActiveTransport;
  rssi?: number;
  lastSeen: number;
  connected: boolean;
  wsUrl?: string;
  httpBase?: string;
}

export interface NearbyContact {
  id: string;
  name: string;
  avatar?: string;
  platform?: NearbyPlatform;
  lastTransport?: ActiveTransport;
  lastSeen: number;
}

export type NearbyMessageKind = 'text' | 'image' | 'video' | 'voice' | 'file';

export type NearbyTransferStatus = 'sending' | 'receiving' | 'done' | 'error' | 'cancelled';

export interface NearbyMessage {
  id: string;
  /** 'room' for broadcast room, or peer.id for 1-on-1 */
  chatId: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  kind: NearbyMessageKind;
  text?: string;
  /** Data URL or object URL for local media / files */
  mediaData?: string;
  mimeType?: string;
  fileName?: string;
  fileSize?: number;
  durationSec?: number;
  timestamp: number;
  transport: ActiveTransport;
  isMine: boolean;
  transferId?: string;
  transferStatus?: NearbyTransferStatus;
  progress?: number;
  speedBps?: number;
  localPath?: string;
  httpUrl?: string;
  blobKey?: string;
  errorText?: string;
}

export interface NearbyFileOfferPacket {
  type: 'file-offer';
  transferId: string;
  chatId: string;
  senderId: string;
  senderName: string;
  kind: NearbyMessageKind;
  fileName: string;
  mimeType: string;
  fileSize: number;
  httpUrl?: string;
  timestamp: number;
}

export interface NearbyFileChunkPacket {
  type: 'file-chunk';
  transferId: string;
  index: number;
  total: number;
  data: string;
}

export interface NearbyFileCancelPacket {
  type: 'file-cancel';
  transferId: string;
}

export type NearbyPacket =
  | {
      type: 'hello';
      peerId: string;
      name: string;
      avatar?: string;
      platform: NearbyPlatform;
      capabilities: NearbyCapabilities;
      httpBase?: string;
    }
  | {
      type: 'profile';
      peerId: string;
      name: string;
      avatar?: string;
    }
  | {
      type: 'typing';
      peerId: string;
      name: string;
      chatId: string;
      active: boolean;
    }
  | {
      type: 'message';
      message: Omit<NearbyMessage, 'isMine' | 'transport'>;
    }
  | {
      type: 'ack';
      messageId: string;
    }
  | NearbyFileOfferPacket
  | NearbyFileChunkPacket
  | NearbyFileCancelPacket;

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
