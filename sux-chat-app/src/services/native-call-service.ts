import { WebSocketService } from "@/services/websocket";
import { t } from "@/lib/i18n";
import { nativeCall, type AudioLevels, type NativeIce, type NativeSdp, type NativePeerState } from "@/lib/nativeCall";
import { sdpCanVideo, type CallMedia, type CallState, type IncomingCall } from "@/services/call-service";
import { emptyPeerMedia, type GroupCallInvite, type GroupCallState, type GroupMedia, type GroupPeerMedia } from "@/services/group-call-service";
import { myDeviceId } from "./deviceId";
import { callDiag } from "@/lib/callDiag";

/**
 * Звонки на нативном движке: сигналинг и состояние — здесь, звук — в
 * нативном плагине. Полностью повторяет поведение веб-версии сервисов,
 * поэтому собеседником может быть и телефон, и браузер.
 *
 * Зачем: в WebView разговор не уживался с CallKit (аудио-сессией не могут
 * владеть двое) и умирал при блокировке экрана. Нативный движок решает оба
 * ограничения разом.
 */

type SignalData = Record<string, any>;

/** Видео личного звонка, который стал групповым. */
export type NativeAdoptedVideo = {
  on: boolean;
  front: boolean;
  canFlip: boolean;
  remoteVideo: boolean;
  canVideo: boolean;
  known: boolean;
  /** Собеседник показывает экран. */
  remoteScreen?: boolean;
};

/** Общая часть: подписки на события плагина и отправка сигналов. */
abstract class NativeBase {
  protected ws: WebSocketService;
  protected userId: string;
  protected iceServers: RTCIceServer[];
  protected callId: string | null = null;
  protected chatId: string | null = null;
  protected peers = new Set<string>();
  /** Последнее состояние соединения с каждым (для шкалы качества связи). */
  private links = new Map<string, string>();
  protected muted = false;
  /** Соединения с видеоканалом: камера включается без пересогласования. */
  protected videoCalls = false;
  private listeners: Array<Promise<{ remove: () => Promise<void> } | undefined>> = [];

  constructor(ws: WebSocketService, userId: string, iceServers: RTCIceServer[]) {
    this.ws = ws;
    this.userId = userId;
    this.iceServers = iceServers;

    // События приходят всем сервисам сразу — берём только свои соединения.
    this.listeners.push(
      nativeCall.onSdp((d: NativeSdp) => {
        if (!this.peers.has(d.peerId)) return;
        const signalType = d.type === "offer" ? "webrtc_offer" : "webrtc_answer";
        callDiag.sig("out", signalType, this.callId);
        this.send(signalType, {
          to_user_id: d.peerId,
          [d.type]: { type: d.type, sdp: d.sdp },
        });
      }),
      nativeCall.onIce((d: NativeIce) => {
        if (!this.peers.has(d.peerId)) return;
        callDiag.local(d.peerId, d.candidate);
        this.send("webrtc_ice_candidate", {
          to_user_id: d.peerId,
          candidate: {
            candidate: d.candidate,
            sdpMid: d.sdpMid,
            sdpMLineIndex: d.sdpMLineIndex,
          },
        });
      }),
      nativeCall.onPeerState((d: NativePeerState) => {
        if (!this.peers.has(d.peerId)) return;
        callDiag.state(d.peerId, d.state);
        this.links.set(d.peerId, d.state);
        this.onPeerState(d.peerId, d.state);
      })
    );
  }

  protected abstract onPeerState(peerId: string, state: string): void;

  /** Соединение с кем-то из звонка прервалось (движок переподключается). */
  linkDown(): boolean {
    return [...this.peers].some((id) => { const st = this.links.get(id); return st === "disconnected" || st === "failed"; });
  }
  /** SDP собеседника — по нему видно, умеет ли он видео. */
  protected onRemoteSdp(_peerId: string, _sdp: string): void {}

  protected send(type: string, extra: SignalData): void {
    this.ws.send({ type, data: { chat_id: this.chatId, call_id: this.callId, ...extra } });
  }

  protected newCallId(): string {
    return typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  /** Смотреть демонстрацию экрана эта сборка умеет (см. nativeCall.features). */
  protected async canRxScreen(): Promise<boolean> {
    return !!(await nativeCall.features()).screen;
  }

  /** …и слушать звук компьютера при ней. */
  protected async canRxScreenAudio(): Promise<boolean> {
    return !!(await nativeCall.features()).screenAudio;
  }

  /** screen — сразу и канал демонстрации собеседника (только на приём),
   *  screenAudio — и канал звука его компьютера. */
  protected async addPeer(peerId: string, offer: boolean, screen = false, screenAudio = false): Promise<void> {
    if (this.peers.has(peerId)) return;
    this.links.delete(peerId);
    this.peers.add(peerId);
    await nativeCall.createPeer(peerId, this.videoCalls, screen, screen && screenAudio);
    if (offer) await nativeCall.createOffer(peerId);
  }

  protected async dropPeer(peerId: string): Promise<void> {
    if (!this.peers.delete(peerId)) return;
    await nativeCall.closePeer(peerId).catch(() => {});
  }

  protected async handleMedia(signalType: string, from: string, data: SignalData): Promise<void> {
    switch (signalType) {
      case "webrtc_offer":
        this.links.delete(from);
        this.peers.add(from);
        this.onRemoteSdp(from, data.offer?.sdp || "");
        await nativeCall.setRemote(from, "offer", data.offer?.sdp || "", this.videoCalls);
        break;
      case "webrtc_answer":
        if (this.peers.has(from)) {
          this.onRemoteSdp(from, data.answer?.sdp || "");
          await nativeCall.setRemote(from, "answer", data.answer?.sdp || "", this.videoCalls);
        }
        break;
      case "webrtc_ice_candidate":
        if (this.peers.has(from) && data.candidate) {
          callDiag.remote(from, data.candidate.candidate);
          await nativeCall.addCandidate(from, data.candidate);
        }
        break;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Громкость участника: 1 — как есть, 0 — тишина, до 2 — громче. */
  setPeerVolume(peerId: string, volume: number): void {
    if (!this.peers.has(peerId)) return;
    nativeCall.setPeerVolume(peerId, volume).catch(() => {});
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    nativeCall.setMuted(this.muted).catch(() => {});
    return this.muted;
  }

  protected async cleanupMedia(): Promise<void> {
    for (const id of [...this.peers]) await this.dropPeer(id);
    this.muted = false;
    await nativeCall.end().catch(() => {});
  }

  protected removeListeners(): void {
    this.listeners.forEach((l) => l.then((h) => h?.remove()).catch(() => {}));
    this.listeners = [];
  }
}

/** Личный звонок — поведение OneToOneCallService на нативном движке. */
export class NativeCallService extends NativeBase {
  private state: CallState = "idle";
  private targetUserId: string | null = null;
  /** Собеседник текущего звонка (входящего или исходящего). */
  getPeerId(): string | null { return this.targetUserId; }
  private isCaller = false;

  onStateChange?: (state: CallState) => void;
  onIncomingCall?: (call: IncomingCall) => void;
  onRemoteStream?: (stream: MediaStream) => void;
  onCallEnded?: (reason: string) => void;
  onError?: (message: string) => void;
  onMedia?: (media: CallMedia) => void;
  // Видео: камеру и картинку ведёт нативный плагин, здесь — флаги для экрана.
  private videoOn = false;
  private front = true;
  private canFlip = false;
  private peerCanVideo = false;
  private peerKnown = false;
  private remoteVideo = false;
  /** Собеседник транслирует звонок в OBS (со своего компьютера). */
  private peerObs = false;
  /** Собеседник показывает экран (картинка — в окне `${peerId}#screen`). */
  private remoteScreen = false;
  private peerNoMic = false;

  constructor(options: {
    wsService: WebSocketService;
    chatId: string;
    userId: string;
    iceServers: RTCIceServer[];
    onStateChange?: (state: CallState) => void;
    onIncomingCall?: (call: IncomingCall) => void;
    onRemoteStream?: (stream: MediaStream) => void;
    onCallEnded?: (reason: string) => void;
    onError?: (message: string) => void;
    onMedia?: (media: CallMedia) => void;
  }) {
    super(options.wsService, options.userId, options.iceServers);
    this.videoCalls = true;
    this.onMedia = options.onMedia;
    this.chatId = options.chatId || null;
    this.onStateChange = options.onStateChange;
    this.onIncomingCall = options.onIncomingCall;
    this.onRemoteStream = options.onRemoteStream;
    this.onCallEnded = options.onCallEnded;
    this.onError = options.onError;
  }

  updateChatId(chatId: string): void {
    this.chatId = chatId;
  }

  // ===== Видео =====

  getMedia(): CallMedia {
    return {
      localVideo: null,
      localOn: this.videoOn,
      remoteVideo: this.remoteVideo,
      peerCanVideo: this.peerCanVideo,
      peerKnown: this.peerKnown,
      canFlip: this.canFlip,
      front: this.front,
      noiseSuppression: true,
      native: true,
      canNoise: false,
      peerObs: this.peerObs,
      remoteScreenOn: this.remoteScreen,
      peerNoMic: this.peerNoMic,
    };
  }

  private emitMedia(): void {
    this.onMedia?.(this.getMedia());
  }

  protected onRemoteSdp(_peerId: string, sdp: string): void {
    this.peerCanVideo = sdpCanVideo(sdp);
    this.peerKnown = true;
    if (!this.peerCanVideo && this.videoOn) {
      // Камеру включили, пока звонил, а у собеседника версия без видео.
      this.videoOn = false;
      void nativeCall.setVideo(false).catch(() => {});
    }
    this.emitMedia();
  }

  /** Камера: ошибки — как у браузера (name NotAllowedError / NotFoundError),
   *  чтобы экран звонка показал ту же подсказку. */
  async setVideo(on: boolean): Promise<void> {
    try {
      const r = await nativeCall.setVideo(on);
      this.videoOn = r.on;
      this.front = r.front;
      this.canFlip = r.canFlip;
    } catch (e) {
      const msg = String((e as { message?: string })?.message || e);
      const err = new Error(msg);
      err.name = /denied/.test(msg) ? "NotAllowedError" : /no_camera/.test(msg) ? "NotFoundError" : "Error";
      throw err;
    }
    if (this.callId) this.send("webrtc_media", { to_user_id: this.targetUserId, video: this.videoOn });
    this.emitMedia();
  }

  async flipCamera(): Promise<void> {
    const r = await nativeCall.flipCamera();
    this.front = r.front;
    this.emitMedia();
  }

  private resetMedia(): void {
    this.videoOn = false;
    this.front = true;
    this.canFlip = false;
    this.peerCanVideo = false;
    this.peerKnown = false;
    this.remoteVideo = false;
    this.peerObs = false;
    this.remoteScreen = false;
    this.peerNoMic = false;
    this.emitMedia();
  }

  getState(): CallState {
    return this.state;
  }

  getCurrentCallId(): string | null {
    return this.callId;
  }

  notifyIncomingCall(data: {
    callId: string;
    chatId: string;
    fromUserId: string;
    fromUsername: string;
    fromUserAvatar?: string;
    callType?: "audio" | "video";
  }): void {
    this.callId = data.callId;
    this.chatId = data.chatId;
    this.targetUserId = data.fromUserId;
    this.isCaller = false;
    this.setState("incoming");
    this.onIncomingCall?.({
      callId: data.callId,
      chatId: data.chatId,
      fromUserId: data.fromUserId,
      fromUsername: data.fromUsername || t("Неизвестный"),
      fromUserAvatar: data.fromUserAvatar,
      callType: data.callType || "audio",
    });
  }

  async startOutgoingCall(targetUserId: string): Promise<void> {
    if (this.state !== "idle" || !targetUserId) return;
    try {
      await nativeCall.start(this.iceServers);
    } catch {
      this.onError?.(t("Не удалось получить доступ к микрофону"));
      return;
    }
    this.callId = this.newCallId();
    this.targetUserId = targetUserId;
    this.isCaller = true;
    this.setState("outgoing");
    this.send("call_invite", { to_user_id: targetUserId, call_type: "audio" });
  }

  async acceptIncomingCall(callId: string, fromUserId: string): Promise<void> {
    if (!callId || !fromUserId) return;
    try {
      await nativeCall.start(this.iceServers);
    } catch {
      this.onError?.(t("Не удалось получить доступ к микрофону"));
      this.finish("failed");
      return;
    }
    this.callId = callId;
    this.targetUserId = fromUserId;
    this.isCaller = false;
    this.setState("connecting");
    // Смотреть демонстрацию умеем — звонящий заведёт под неё второй видеоканал.
    const screen = await this.canRxScreen();
    const screenAudio = screen && (await this.canRxScreenAudio());
    this.send("call_accept", {
      to_user_id: fromUserId, device_id: myDeviceId(),
      ...(screen ? { screen: true } : {}), ...(screenAudio ? { screen_audio: true } : {}),
    });
  }

  rejectIncomingCall(callId: string, fromUserId: string): void {
    if (!callId || !fromUserId) return;
    this.callId = callId;
    this.send("call_reject", { to_user_id: fromUserId, device_id: myDeviceId() });
    this.finish("rejected");
  }

  endCall(status: "ended" | "missed" | "failed" = "ended", notify = true): void {
    if (notify && this.callId) {
      this.send("call_end", { to_user_id: this.targetUserId, status });
    }
    this.finish(status);
  }

  async handleSignal(signalType: string, data: SignalData): Promise<void> {
    if (!data) return;
    const from = data.from_user_id as string | undefined;
    if (!from || from === this.userId) return;

    if (signalType === "call_invite") {
      // Приглашение приходит уведомлением, здесь его не ждём.
      return;
    }
    if (!this.callId || !data.call_id || data.call_id !== this.callId) return;
    if (signalType !== "webrtc_ice_candidate" && signalType !== "webrtc_media") {
      callDiag.sig("in", signalType, data.call_id);
    }

    switch (signalType) {
      case "call_accept":
        if (this.isCaller) {
          this.setState("connecting");
          // Собеседник умеет показывать экран — канал под демонстрацию сразу.
          await this.addPeer(from, true, !!data.screen && (await this.canRxScreen()),
            !!data.screen_audio && (await this.canRxScreenAudio()));
        }
        break;
      case "call_reject":
        this.finish("rejected");
        break;
      case "call_end":
        this.finish((data.status as string) || "ended");
        break;
      case "webrtc_media":
        // Собеседник включил или выключил камеру, начал трансляцию в OBS, показывает экран.
        this.remoteVideo = !!data.video;
        this.peerObs = !!data.obs;
        this.remoteScreen = !!data.screen;
        this.peerNoMic = !!data.nomic;
        this.emitMedia();
        break;
      default:
        // Медиасигналы принимаем только когда соединение действительно активно/подключается —
        // иначе устройство в idle могло бы поднять призрачный PeerConnection.
        if (this.state !== "connecting" && this.state !== "active") return;
        await this.handleMedia(signalType, from, data);
        break;
    }
  }

  protected onPeerState(_peerId: string, state: string): void {
    if (state === "connected") {
      this.setState("active");
      // Камеру могли включить, пока звонок ещё звонил, — тот сигнал собеседник пропустил.
      if (this.videoOn) this.send("webrtc_media", { to_user_id: this.targetUserId, video: true });
    }
    if (state === "failed") this.finish("failed");
  }

  /** Отдать звонок групповому сервису (добор участников): соединение в
   *  нативном движке остаётся, здесь только забываем о нём. */
  detach(): { callId: string; chatId: string; peerId: string; video: NativeAdoptedVideo } | null {
    if (!this.callId || !this.targetUserId) return null;
    // Камера и видео собеседника переходят в групповой звонок как есть.
    const video: NativeAdoptedVideo = {
      on: this.videoOn, front: this.front, canFlip: this.canFlip,
      remoteVideo: this.remoteVideo, canVideo: this.peerCanVideo, known: this.peerKnown,
      remoteScreen: this.remoteScreen,
    };
    this.resetMedia();
    const out = { callId: this.callId, chatId: this.chatId || "", peerId: this.targetUserId, video };
    this.peers.clear();
    this.callId = null;
    this.targetUserId = null;
    this.isCaller = false;
    this.setState("idle");
    return out;
  }

  dispose(): void {
    this.endCall("ended", false);
    this.removeListeners();
  }

  private finish(reason: string): void {
    void this.cleanupMedia();
    this.resetMedia();
    this.callId = null;
    this.targetUserId = null;
    this.isCaller = false;
    this.setState("idle");
    this.onCallEnded?.(reason);
  }

  private setState(next: CallState): void {
    this.state = next;
    this.onStateChange?.(next);
  }
}

/** Групповой звонок — mesh на нативном движке. Видео — как в личном:
 *  видеоканал в каждом соединении, камера одна на всех (её ведёт плагин). */
export class NativeGroupCallService extends NativeBase {
  private state: GroupCallState = "idle";
  private cb: {
    onStateChange?: (s: GroupCallState) => void;
    onIncoming?: (invite: GroupCallInvite) => void;
    onPeers?: (ids: string[]) => void;
    onMedia?: (media: GroupMedia) => void;
    onError?: (m: string) => void;
  };
  private videoOn = false;
  private front = true;
  private canFlip = false;
  private peerMedia = new Map<string, GroupPeerMedia>();
  /** Смотреть демонстрацию (и слушать звук компьютера) умеем — участникам об этом в webrtc_media. */
  private rxScreen = false;
  private rxScreenAudio = false;

  constructor(options: {
    wsService: WebSocketService;
    userId: string;
    iceServers: RTCIceServer[];
    onStateChange?: (s: GroupCallState) => void;
    onIncoming?: (invite: GroupCallInvite) => void;
    onStreams?: (streams: { peerId: string; stream: MediaStream }[]) => void;
    onPeers?: (ids: string[]) => void;
    onMedia?: (media: GroupMedia) => void;
    onError?: (m: string) => void;
  }) {
    super(options.wsService, options.userId, options.iceServers);
    this.videoCalls = true;
    this.cb = options;
    void this.canRxScreen().then((v) => { this.rxScreen = v; });
    void this.canRxScreenAudio().then((v) => { this.rxScreenAudio = v; });
  }

  // ===== Видео =====

  getMedia(): GroupMedia {
    return {
      localVideo: null,
      localOn: this.videoOn,
      front: this.front,
      canFlip: this.canFlip,
      native: true,
      peers: Object.fromEntries(this.peerMedia),
    };
  }

  /** Камера: ошибки — как у браузера (NotAllowedError / NotFoundError). */
  async setVideo(on: boolean): Promise<void> {
    try {
      const r = await nativeCall.setVideo(on);
      this.videoOn = r.on;
      this.front = r.front;
      this.canFlip = r.canFlip;
    } catch (e) {
      const msg = String((e as { message?: string })?.message || e);
      const err = new Error(msg);
      err.name = /denied/.test(msg) ? "NotAllowedError" : /no_camera/.test(msg) ? "NotFoundError" : "Error";
      throw err;
    }
    this.broadcastMedia();
    this.emitMedia();
  }

  async flipCamera(): Promise<void> {
    const r = await nativeCall.flipCamera();
    this.front = r.front;
    this.emitMedia();
  }

  toggleMute(): boolean {
    const m = super.toggleMute();
    this.broadcastMedia();
    return m;
  }

  async getAudioLevels(): Promise<AudioLevels> {
    const lv = await nativeCall.audioLevels();
    return { peers: lv.peers || {}, local: this.muted ? 0 : lv.local || 0 };
  }

  protected onRemoteSdp(peerId: string, sdp: string): void {
    this.patchPeer(peerId, { canVideo: sdpCanVideo(sdp), known: true });
  }

  protected async dropPeer(peerId: string): Promise<void> {
    if (this.peerMedia.delete(peerId)) this.emitMedia();
    await super.dropPeer(peerId);
  }

  private sendMediaTo(peerId: string): void {
    if (!this.callId) return;
    // rx_screen + app: участник на компьютере заведёт канал демонстрации сам
    // (мы повторных предложений не шлём — встречных не будет).
    const screen = this.rxScreen ? { rx_screen: true, app: true, ...(this.rxScreenAudio ? { rx_screen_audio: true } : {}) } : {};
    this.send("webrtc_media", { to_user_id: peerId, video: this.videoOn, audio: !this.muted, ...screen });
  }

  private broadcastMedia(): void {
    for (const id of this.peers) this.sendMediaTo(id);
  }

  private patchPeer(peerId: string, patch: Partial<GroupPeerMedia>): void {
    this.peerMedia.set(peerId, { ...(this.peerMedia.get(peerId) ?? emptyPeerMedia()), ...patch });
    this.emitMedia();
  }

  private emitMedia(): void {
    this.cb.onMedia?.(this.getMedia());
  }

  getState(): GroupCallState {
    return this.state;
  }

  getCallId(): string | null {
    return this.callId;
  }

  getPeers(): string[] {
    return [...this.peers];
  }

  addParticipants(userIds: string[]): void {
    if (!this.callId || !userIds.length) return;
    this.send("call_add", { user_ids: userIds });
  }

  /** Личный звонок стал групповым: соединение и камера уже живут в
   *  нативном движке, здесь только принимаем их состояние. */
  adopt(input: { callId: string; chatId: string; peerId: string; video?: NativeAdoptedVideo }): void {
    this.callId = input.callId;
    this.chatId = input.chatId;
    this.peers.add(input.peerId);
    const v = input.video;
    if (v) {
      this.videoOn = v.on;
      this.front = v.front;
      this.canFlip = v.canFlip;
    }
    this.peerMedia.set(input.peerId, { ...emptyPeerMedia(), video: !!v?.remoteVideo, canVideo: !!v?.canVideo, known: v ? v.known : true, connected: true, screen: !!v?.remoteScreen });
    this.setState("active");
    this.cb.onPeers?.([input.peerId]);
    this.emitMedia();
  }

  async start(chatId: string): Promise<void> {
    if (this.state !== "idle") return;
    try {
      await nativeCall.start(this.iceServers);
    } catch {
      this.cb.onError?.(t("Не удалось получить доступ к микрофону"));
      return;
    }
    this.rxScreen = await this.canRxScreen();
    this.rxScreenAudio = await this.canRxScreenAudio();
    this.callId = this.newCallId();
    this.chatId = chatId;
    this.setState("outgoing");
    this.send("call_invite", { call_type: "audio" });
  }

  notifyIncoming(invite: GroupCallInvite): void {
    if (this.state !== "idle") return;
    this.callId = invite.callId;
    this.chatId = invite.chatId;
    this.setState("incoming");
    this.cb.onIncoming?.(invite);
  }

  async accept(): Promise<void> {
    if (!this.callId) return;
    try {
      await nativeCall.start(this.iceServers);
    } catch {
      this.cb.onError?.(t("Не удалось получить доступ к микрофону"));
      this.leave();
      return;
    }
    this.rxScreen = await this.canRxScreen();
    this.rxScreenAudio = await this.canRxScreenAudio();
    this.setState("active");
    this.send("call_accept", { device_id: myDeviceId() });
  }

  reject(): void {
    if (!this.callId) return;
    this.send("call_reject", { device_id: myDeviceId() });
    this.finish();
  }

  /** Приглашение приняли или отклонили на другом моём устройстве — молча
   *  перестать звонить, ничего не отправляя. */
  dismissIncoming(): void {
    if (this.state === "incoming") this.finish();
  }

  leave(): void {
    if (this.callId) this.send("call_end", {});
    this.finish();
  }

  async handleSignal(signalType: string, data: SignalData): Promise<void> {
    if (!data) return;
    if (!this.callId || !data.call_id || data.call_id !== this.callId) return;
    const from = data.from_user_id as string | undefined;
    // Медиасигналы группового звонка принимаем только пока участвуем в звонке.
    if (signalType.startsWith("webrtc_") && this.state !== "active" && this.state !== "outgoing") return;
    if (signalType !== "webrtc_ice_candidate" && signalType !== "webrtc_media") {
      callDiag.sig("in", signalType, data.call_id);
    }

    if (signalType === "call_peers") {
      const ids: string[] = (data.peers || []).filter((id: string) => id !== this.userId);
      this.cb.onPeers?.(ids);
      for (const id of [...this.peers]) {
        if (!ids.includes(id)) await this.dropPeer(id);
      }
      if (this.state === "outgoing" && ids.length) this.setState("active");
      for (const id of ids) {
        // Offer инициирует участник с меньшим идентификатором — иначе оба
        // бросятся навстречу и соединение не сойдётся.
        if (!this.peers.has(id) && this.userId < id) await this.addPeer(id, true);
      }
      return;
    }

    if (!from || from === this.userId) return;
    if (signalType === "call_end" || signalType === "call_reject") {
      await this.dropPeer(from);
      return;
    }
    if (signalType === "webrtc_media") {
      // Участник включил или выключил камеру / микрофон, показывает экран.
      const patch: Partial<GroupPeerMedia> = { video: !!data.video, screen: !!data.screen };
      if (typeof data.audio === "boolean") patch.muted = !data.audio;
      if (typeof data.obs === "boolean") patch.obs = data.obs;
      this.patchPeer(from, patch);
      return;
    }
    if (signalType === "webrtc_offer" && !this.peerMedia.has(from)) this.peerMedia.set(from, emptyPeerMedia());
    await this.handleMedia(signalType, from, data);
  }

  protected onPeerState(peerId: string, state: string): void {
    if (state === "connected") {
      if (this.state !== "active") this.setState("active");
      this.patchPeer(peerId, { connected: true });
      // Камеру и микрофон могли переключить до соединения — повторяем.
      this.sendMediaTo(peerId);
    }
    if (state === "failed" || state === "closed") void this.dropPeer(peerId);
  }

  dispose(): void {
    this.leave();
    this.removeListeners();
  }

  private finish(): void {
    void this.cleanupMedia();
    this.callId = null;
    this.chatId = null;
    this.videoOn = false;
    this.front = true;
    this.canFlip = false;
    this.peerMedia.clear();
    this.emitMedia();
    this.setState("idle");
  }

  private setState(next: GroupCallState): void {
    this.state = next;
    this.cb.onStateChange?.(next);
  }
}
