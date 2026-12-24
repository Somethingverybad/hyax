import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Film, Images, Music2, DoorClosed, DoorOpen, Settings, X } from "lucide-react";
import { toast } from "sonner";
import { api, type ChatInfo, type GroupRoom, type Playlist, type Profile, type RoomMode } from "@/api/client";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const RoomView = lazy(() => import("@/components/music/RoomView"));
const formats = [
  ["music", "Музыка", Music2], ["video", "Видео", Film], ["memes", "Мемы", Images],
] as const;

type Props = { chat: ChatInfo; userId: string; compact: boolean };

export default function GroupRoomButton({ chat, userId, compact }: Props) {
  const [room, setRoom] = useState<GroupRoom | null>(null);
  const [page, setPage] = useState<"closed" | "setup" | "lobby" | "live">("closed");
  const [hosts, setHosts] = useState<string[]>([]);
  const [members, setMembers] = useState<Profile[]>([]);
  const [lists, setLists] = useState<Playlist[]>([]);
  const [playlist, setPlaylist] = useState("");
  const [mode, setMode] = useState<RoomMode>("music");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const rev = ++revision.current;
    try {
      const value = await api.groupRoom(chat.id);
      if (rev === revision.current) setRoom(value);
    } catch {
      if (rev === revision.current) setRoom(null);
    }
  }, [chat.id]);
  useEffect(() => {
    if (page === "live" || page === "setup" || busy) return;
    const poll = () => { if (!document.hidden) void refresh(); };
    poll();
    const timer = window.setInterval(poll, 20000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      revision.current++;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh, page, busy]);

  const load = async (setup: boolean) => {
    setBusy(true);
    setFailed(false);
    revision.current++;
    setPage(setup ? "setup" : "lobby");
    try {
      const current = await api.groupRoom(chat.id);
      setRoom(current);
      setHosts(current.hosts);
      if (current.owner && (setup || !current.id)) {
        setPage("setup");
        const users = await api.getChatParticipants(chat.id);
        setMembers(users.filter(p => p.id !== userId && !p.is_bot));
      } else {
        setPage("lobby");
        if (!current.id || !current.can_start) return;
        const data = await api.listPlaylistsWithCollab().catch(() => {
          toast.error(t("Не удалось загрузить плейлисты"));
          return { playlists: [], collab: [] };
        });
        const available = [...data.playlists, ...data.collab];
        setLists(available);
        setPlaylist(available[0]?.id ?? "");
        if (!available.length) setMode("video");
      }
    } catch {
      setFailed(true);
      toast.error(t("Не удалось загрузить данные"));
    } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const current = await api.groupRoom(chat.id, { method: room?.id ? "PUT" : "POST", hosts });
      setRoom(current);
      await load(false);
    } catch { toast.error(t("Не удалось сохранить изменения")); }
    finally { setBusy(false); }
  };
  const start = async () => {
    if (!room?.id || !room.can_start) return;
    setBusy(true);
    try {
      const next = await api.setRoomMode(room.id, { mode, playlist_id: mode === "music" ? playlist : undefined });
      setRoom({ ...room, mode: next.room.mode });
      setPage("live");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Не удалось начать сеанс"));
      void refresh();
    } finally { setBusy(false); }
  };
  if (page === "live" && room?.id) {
    return createPortal(
      <div className="fixed inset-0 z-[85] flex flex-col bg-background text-foreground overflow-hidden pad-safe-bottom">
        <Suspense fallback={<div className="m-auto">{t("Загрузка…")}</div>}>
          <RoomView roomId={room.id} playlists={lists} onBack={() => setPage("closed")} onListChanged={() => {}} />
        </Suspense>
      </div>, document.body);
  }
  const canCreate = !room?.id && (room?.owner ?? chat.creator === userId);
  const live = !!room?.id && room.mode !== "idle";
  const label = canCreate ? t("Создать комнату") : live ? t("Войти в комнату") : t("Комната группы");
  return <>
    <button type="button" title={label} aria-label={label} aria-haspopup="dialog" onClick={() => void load(false)}
      className={cn("group-room-door pointer-events-auto relative shrink-0 inline-flex items-center justify-center rounded-full",
        compact ? "h-[43px] w-[43px] mint-pill" : "h-10 w-10 bg-surface-3 border border-border",
        live && "!bg-primary !text-primary-foreground")}>
      {live ? <DoorOpen size={22} aria-hidden /> : <DoorClosed className={compact ? "mint-ink" : "text-primary"} size={22} aria-hidden />}
      {live && <span className="absolute -right-1 -top-1 rounded-full bg-background text-foreground border border-border px-1 min-w-[18px] text-[10px] leading-4 font-semibold">{room.count > 99 ? "99+" : room.count}</span>}
    </button>
    <Dialog.Root open={page !== "closed"} onOpenChange={open => { if (!open && !busy) setPage("closed"); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[86] bg-black/60" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[87] w-[94vw] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-border bg-card text-foreground p-4 flex flex-col gap-4 max-h-[84dvh] shadow-xl">
          <div className="flex items-center gap-2">
            <DoorOpen className="text-primary" />
            <Dialog.Title className="font-semibold text-lg flex-1 truncate">{chat.name || t("Комната группы")}</Dialog.Title>
            {room?.owner && page === "lobby" && <button type="button" className="p-2" disabled={busy} onClick={() => void load(true)} aria-label={t("Ведущие")}><Settings size={20}/></button>}
            <Dialog.Close disabled={busy} aria-label={t("Закрыть")} className="p-2"><X size={20}/></Dialog.Close>
          </div>
          {failed ? <button type="button" onClick={() => void load(page === "setup")}>{t("Повторить")}</button>
            : busy || !room ? <p role="status">{t("Загрузка…")}</p>
            : !room.id && !room.owner ? <p className="text-sm text-subtle">{t("Создать комнату может владелец группы.")}</p>
            : page === "setup" ? <>
              <div><b>{t("Ведущие")}</b><p className="text-sm text-subtle">{t("Только вы и выбранные участники сможете начинать и завершать сеансы.")}</p></div>
              <div className="overflow-y-auto min-h-0">
                {members.map(m => <label key={m.id} className="flex items-center gap-3 py-3 border-b border-border">
                  <span className="flex-1 truncate">{m.username}</span>
                  <input type="checkbox" className="w-5 h-5 accent-primary" checked={hosts.includes(m.id)}
                    onChange={e => setHosts(e.target.checked ? [...hosts, m.id] : hosts.filter(id => id !== m.id))}/>
                </label>)}
              </div>
              <button className="bg-primary text-primary-foreground font-semibold rounded-full py-3" onClick={() => void save()}>{room.id ? t("Сохранить") : t("Создать комнату")}</button>
            </> : live ? <>
              <p>{t(formats.find(([key]) => key === room.mode)?.[1] ?? "Комната")} · {t("В комнате")} {room.count}</p>
              <button className="bg-primary text-primary-foreground font-semibold rounded-full py-3" onClick={() => setPage("live")}>{t("Войти в комнату")}</button>
            </> : room.can_start ? <>
              <p className="text-sm text-subtle">{t("Только участники этой группы")}</p>
              <div className="rounded-xl bg-surface-3 p-2 overflow-y-auto">
                {formats.map(([id, title, Icon]) => <button key={id} type="button" aria-pressed={mode === id}
                  className="flex w-full items-center gap-3 px-2 py-3" onClick={() => setMode(id)}>
                  <Icon className="text-primary" size={20}/>{t(title)}{mode === id && <Check className="ml-auto text-primary" size={20}/>}
                </button>)}
                {mode === "music" && (lists.length ?
                  <select aria-label={t("Плейлист")} className="w-full p-2 rounded-lg bg-surface-4" value={playlist} onChange={e => setPlaylist(e.target.value)}>
                    {lists.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select> : <p>{t("Нет плейлистов")}</p>)}
              </div>
              <button className="bg-primary text-primary-foreground font-semibold rounded-full py-3 disabled:opacity-50" disabled={mode === "music" && !playlist}
                onClick={() => void start()}>{t("Начать сеанс")}</button>
            </> : <p>{t("Комната ждёт запуска")}</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
