import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Film, Images, Loader2, Music2, Sparkles, Users, X } from "lucide-react";
import { api, type RoomInfo } from "@/api/client";
import Identicon from "@/components/Identicon";
import PlaylistCover from "@/components/music/PlaylistCover";
import { t as tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  messageId: string;
  kind: "video" | "meme" | "track";
  previewLabel?: string;
  onClose: () => void;
}

const SendToRoomModal = ({ open, messageId, kind, previewLabel, onClose }: Props) => {
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  const [playNow, setPlayNow] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPlayNow(false);
    setBusyId(null);
    setRooms(null);
    api.listRooms()
      .then((d) => setRooms(d.rooms))
      .catch(() => setRooms([]));
  }, [open, messageId]);

  if (!open) return null;

  const eligible = (rooms || []).filter((r) => r.unlocked && (r.can_direct_add || r.can_suggest));

  const submit = async (rm: RoomInfo) => {
    if (busyId) return;
    setBusyId(rm.id);
    try {
      const r = await api.addRoomContent(rm.id, {
        kind,
        message_id: messageId,
        play_now: rm.can_control ? playNow : false,
      });
      toast.success(r.suggested ? tr("Отправлено в предложку «{name}»", { name: rm.name }) : tr("Добавлено в «{name}»", { name: rm.name }));
      onClose();
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось отправить в комнату"));
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/55 backdrop-blur-xs" />
      <div
        className="ui-card relative w-full sm:max-w-md rounded-t-[18px] sm:rounded-[18px] bg-surface-2 border border-border p-4 pb-[calc(var(--sab)+20px)] sm:pb-4 space-y-3 max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-h2">{tr("В комнату")}</h2>
            {previewLabel && <p className="text-caption text-subtle truncate">{previewLabel}</p>}
          </div>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-subtle hover:text-foreground shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {eligible.some((r) => r.can_control) && (
          <label className="flex items-center gap-2 text-small cursor-pointer select-none px-1 shrink-0">
            <input
              type="checkbox"
              checked={playNow}
              onChange={(e) => setPlayNow(e.target.checked)}
              className="accent-primary"
            />
            <span>{tr("Включить / показать сразу (для своих комнат)")}</span>
          </label>
        )}

        <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
          {rooms === null ? (
            <p className="text-small text-subtle py-4 text-center">{tr("Загрузка комнат…")}</p>
          ) : eligible.length === 0 ? (
            <p className="text-small text-subtle py-4 text-center">
              {tr("Нет доступных комнат для добавления или предложения.")}
            </p>
          ) : (
            eligible.map((rm) => {
              const Icon = rm.mode === "video" ? Film : rm.mode === "memes" ? Images : rm.mode === "music" ? Music2 : Sparkles;
              const isBusy = busyId === rm.id;
              return (
                <button
                  key={rm.id}
                  type="button"
                  disabled={!!busyId}
                  onClick={() => void submit(rm)}
                  className={cn(
                    "w-full p-2.5 rounded-xl bg-surface-3/60 hover:bg-surface-4 border border-border flex items-center gap-3 text-left transition disabled:opacity-60",
                  )}
                >
                  {rm.cover_url ? (
                    <PlaylistCover url={rm.cover_url} className="w-10 h-10 rounded-lg shrink-0" />
                  ) : (
                    <Identicon id={rm.id} avatarUrl={rm.channel?.avatar_url || rm.owner.avatar_url} className="w-10 h-10 rounded-lg shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-body font-medium truncate">{rm.name}</p>
                    <p className="text-caption text-subtle flex items-center gap-1.5">
                      <Icon className="w-3 h-3" />
                      <span>{rm.can_direct_add ? tr("Добавить напрямую") : tr("В предложку")}</span>
                      <span>·</span>
                      <Users className="w-3 h-3" />
                      <span>{rm.participants_count}</span>
                    </p>
                  </div>
                  {isBusy && <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export default SendToRoomModal;
