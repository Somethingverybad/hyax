import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Film, Lock, Music2, Radio, Sparkles } from "lucide-react";
import { api, type RoomState } from "@/api/client";
import { roomLinkId } from "@/lib/linkify";
import { t as tr, tn } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Карточка комнаты по ссылке /room/<id> в сообщении или посте канала.
 */
const RoomLinkCard = ({ url, text, own }: { url: string; text?: string | null; own?: boolean }) => {
  const navigate = useNavigate();
  const id = roomLinkId(url);
  const [data, setData] = useState<RoomState | null | undefined>(undefined);
  const [banned, setBanned] = useState(false);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    api
      .getRoom(id)
      .then((d) => alive && setData(d))
      .catch((e: any) => {
        if (!alive) return;
        setBanned(!!e?.banned);
        setData(null);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (!id) return null;
  const box = cn(
    "ui-card mt-1.5 w-full min-w-[248px] max-w-[290px] rounded-lg overflow-hidden text-left",
    own ? "bg-black/15" : "bg-surface-2",
  );
  const fromText = /«([^»]+)»/.exec(text || "")?.[1];

  if (data === null) {
    return (
      <div className={cn(box, "opacity-70")} aria-disabled>
        <div className="px-2.5 py-2 flex items-center gap-2.5">
          <span className="w-10 h-10 shrink-0 rounded-md bg-surface-3 flex items-center justify-center">
            <Radio className="w-5 h-5 opacity-60" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-small font-medium truncate">
              {fromText ? tr("Комната «{name}»", { name: fromText }) : tr("Комната")}
            </span>
            <span className="block text-caption opacity-70">
              {banned ? tr("Доступ ограничен") : tr("Комната удалена")}
            </span>
          </span>
        </div>
      </div>
    );
  }

  const rm = data?.room;
  const host = rm ? (rm.channel ? rm.channel.name : rm.owner.username) : "";
  const ModeIcon = rm?.mode === "video" ? Film : rm?.mode === "music" ? Music2 : Sparkles;
  const subtitle = rm
    ? !rm.unlocked
      ? `${host} · ${tr("По паролю")}`
      : rm.mode === "video"
      ? `${host} · ${rm.video_playing ? tr("Смотрят видео") : tr("Видео")} · ${tn(rm.participants_count, "{n} участник", "{n} участника", "{n} участников")}`
      : rm.mode === "music"
      ? `${host} · ${rm.paused ? tr("Пауза") : tr("Музыка")} · ${tn(rm.participants_count, "{n} участник", "{n} участника", "{n} участников")}`
      : `${host} · ${tn(rm.participants_count, "{n} участник", "{n} участника", "{n} участников")}`
    : "";

  const nowDetail = rm?.unlocked
    ? rm.mode === "video"
      ? rm.video_name || tr("Видео ещё не выбрано")
      : rm.now_title
      ? (rm.now_artist ? `${rm.now_artist} — ${rm.now_title}` : rm.now_title)
      : ""
    : "";

  return (
    <button
      type="button"
      className={cn(box, "block active:opacity-90")}
      onClick={(e) => {
        e.stopPropagation();
        navigate("/music", { state: { roomId: id } });
      }}
    >
      <div className="px-2.5 py-2 flex items-center gap-2.5">
        <span
          className={cn(
            "w-10 h-10 shrink-0 rounded-md flex items-center justify-center relative",
            rm && (rm.mode === "music" ? !rm.paused : rm.video_playing)
              ? "bg-primary/15 text-primary"
              : "bg-surface-3",
          )}
        >
          <ModeIcon className="w-5 h-5" />
          {rm?.has_password && (
            <Lock className="w-3 h-3 absolute -bottom-0.5 -right-0.5 text-subtle" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-small font-medium truncate">
            {rm ? rm.name : fromText || tr("Загрузка…")}
          </span>
          <span className="block text-caption opacity-70 truncate min-h-[16px]">{subtitle || " "}</span>
          {(nowDetail || data === undefined) && (
            <span className="block text-caption opacity-70 truncate min-h-[16px]">{nowDetail || " "}</span>
          )}
        </span>
        <span className="shrink-0 px-2.5 h-6 rounded-full text-caption font-semibold flex items-center bg-primary text-primary-foreground">
          {tr("Войти")}
        </span>
      </div>
    </button>
  );
};

export default RoomLinkCard;
