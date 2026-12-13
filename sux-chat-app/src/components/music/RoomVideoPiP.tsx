import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Film, Volume2, VolumeX, X } from "lucide-react";
import {
  getActiveVideoSrc,
  getExpectedVideoPosition,
  leaveRoom,
  setVideoMuted,
  useRoomSync,
} from "@/lib/roomSync";
import { t as tr } from "@/lib/i18n";

/**
 * Компактный плавающий мини-плеер видео (PiP) в углу экрана:
 * появляется, когда пользователь перешёл на другой экран приложения,
 * оставаясь в комнате в режиме «Видео».
 */
const RoomVideoPiP = () => {
  const navigate = useNavigate();
  const roomSync = useRoomSync();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const data = roomSync.data;
  const rm = data?.room;
  const v = data?.video;
  const activeVideoSrc = getActiveVideoSrc(roomSync);
  const show =
    !!roomSync.roomId &&
    !!rm?.unlocked &&
    rm.mode === "video" &&
    !!activeVideoSrc &&
    roomSync.viewOpenRoomId !== rm.id;

  useEffect(() => {
    const el = videoRef.current;
    if (!show || !el || !v || !activeVideoSrc) return;
    el.volume = roomSync.videoVolume;
    el.muted = roomSync.videoMuted;

    const sync = () => {
      if (!el.duration && el.readyState < 1) return;
      const target = getExpectedVideoPosition();
      const diff = Math.abs(el.currentTime - target);
      if (diff > (v.playing ? 0.55 : 0.25)) {
        try {
          el.currentTime = target;
        } catch {
          /* ignore */
        }
      }
      if (v.playing && el.paused) {
        void el.play().catch(() => undefined);
      } else if (!v.playing && !el.paused) {
        el.pause();
      }
    };

    sync();
    const id = window.setInterval(sync, 900);
    return () => clearInterval(id);
  }, [show, activeVideoSrc, v?.playing, v?.position, v?.updated_at, roomSync.videoVolume, roomSync.videoMuted]);

  if (!show || !rm || !activeVideoSrc) return null;

  return (
    <div
      className="fixed bottom-[calc(var(--mint-nav-space,76px)+12px)] right-3 z-50 w-44 sm:w-56 rounded-xl overflow-hidden bg-black/95 border border-white/15 shadow-2xl"
      role="region"
      aria-label={rm.name}
    >
      <div
        className="relative aspect-video bg-black cursor-pointer"
        onClick={() => navigate("/music", { state: { roomId: rm.id } })}
      >
        <video
          ref={videoRef}
          src={activeVideoSrc}
          playsInline
          className="w-full h-full object-contain"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 p-1.5 bg-gradient-to-b from-black/75 to-transparent flex items-center gap-1.5">
          <Film className="w-3.5 h-3.5 text-primary shrink-0" />
          <span className="text-[11px] font-medium text-white truncate flex-1">{rm.name}</span>
        </div>
      </div>
      <div className="px-2 py-1.5 flex items-center justify-between gap-2 bg-surface-2/95 border-t border-border">
        <button
          type="button"
          onClick={() => setVideoMuted(!roomSync.videoMuted)}
          className="p-1 text-subtle hover:text-foreground"
          aria-label={roomSync.videoMuted ? tr("Включить звук") : tr("Без звука")}
        >
          {roomSync.videoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={() => navigate("/music", { state: { roomId: rm.id } })}
          className="text-caption font-medium text-primary truncate"
        >
          {tr("Вернуться в комнату")}
        </button>
        <button
          type="button"
          onClick={() => leaveRoom()}
          className="p-1 text-subtle hover:text-destructive"
          aria-label={tr("Выйти из комнаты")}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default RoomVideoPiP;
