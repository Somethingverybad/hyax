import { MAX_VIDEO_SECONDS, MAX_VOICE_SECONDS } from "@/hooks/use-media-recorder";
import { ArrowUp, Camera, Loader2, Lock, LockOpen, Mic, Send, UserRound, X } from "lucide-react";
import { t as tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Facing = "user" | "environment";

export function CameraSelector({ facing, select, busy, disabled, numbered }: {
  facing: Facing; select: (side: Facing) => void; busy?: boolean; disabled?: boolean; numbered?: boolean;
}) {
  return (
    <div role="group" aria-label={tr("Камера")} aria-busy={busy}
      className="rec-cameras flex w-fit min-w-0 rounded-full border border-border bg-surface-2 p-0.5"
      onPointerDown={e => e.stopPropagation()}>
      {(["user", "environment"] as const).map(side => {
        const current = side === facing;
        const Icon = busy && !current ? Loader2 : !numbered && side === "user" ? UserRound : Camera;
        return (
          <button type="button" key={side} aria-pressed={current} disabled={busy || disabled}
            onClick={() => { if (!current) select(side); }}
            className={cn("flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors",
              current ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
            <Icon className={cn("h-4 w-4 shrink-0", busy && !current && "animate-spin")} />
            <span className="truncate">{numbered
              ? tr("Камера {n}", { n: side === "user" ? "1" : "2" })
              : side === "user" ? tr("Фронтальная") : tr("Задняя")}</span>
          </button>
        );
      })}
    </div>
  );
}

export function RecordingBar({ locked, video, seconds, phase, cancel, progress, finish }: {
  locked: boolean; video: boolean; seconds: number; phase: "idle" | "starting" | "finishing";
  cancel: boolean; progress: number; finish: (cancel: boolean) => void;
}) {
  const limit = video ? MAX_VIDEO_SECONDS : MAX_VOICE_SECONDS;
  const time = (s: number) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  const Icon = video ? Camera : Mic;
  return (
    <div className={cn("rec-status flex min-h-12 items-center gap-2 rounded-full bg-surface-2 p-1 text-foreground",
      !locked && phase !== "finishing" && "mb-2")}>
      {locked && (
        <button type="button" onClick={() => finish(true)} aria-label={tr("Отменить запись")}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-3 active:opacity-70">
          <X size={22} />
        </button>
      )}
      {phase !== "idle" ? (
        <div role="status" className="flex flex-1 items-center justify-center gap-2 text-sm">
          <Loader2 size={16} className="animate-spin text-primary" />
          {phase === "starting" ? (video ? tr("Включаю камеру…") : tr("Включаю микрофон…"))
            : cancel ? tr("Отменяю…") : tr("Готовлю к отправке…")}
        </div>
      ) : locked ? (
        <>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-1">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Icon size={14} className="text-primary" />{video ? tr("Видео") : tr("Голосовое")}
              <Lock size={12} aria-label={tr("Запись закреплена")} />
            </div>
            <div className="text-sm font-semibold tabular-nums">
              {time(seconds)} <span className="font-normal text-muted-foreground">/ {time(limit)}</span>
            </div>
          </div>
          <button type="button" onClick={() => finish(false)} aria-label={tr("Отправить запись")}
            className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-3 text-sm font-semibold text-primary-foreground active:opacity-80">
            <span className="rec-send-label">{tr("Отправить")}</span><Send size={18} />
          </button>
        </>
      ) : (
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 text-xs">
          <span className="flex items-center gap-2 text-sm font-semibold tabular-nums">
            <span className="h-2 w-2 rounded-full bg-primary" />{time(seconds)}
          </span>
          <span className="truncate text-muted-foreground">{cancel ? tr("Отпустите для отмены") : tr("← Отмена")}</span>
          {!cancel && <span className="flex items-center gap-1 text-primary">
            <ArrowUp size={14} style={{ transform: `translateY(${-5 * progress}px)` }} />
            <LockOpen size={15} />{tr("Закрепить")}
          </span>}
        </div>
      )}
    </div>
  );
}
