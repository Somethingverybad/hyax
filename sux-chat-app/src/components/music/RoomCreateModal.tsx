import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, Film, Globe, ImagePlus, Images, Link2, Lock, Music2, Sparkles, Users, X } from "lucide-react";
import { api, type Playlist, type RoomGuestPolicy, type RoomMode, type RoomState, type RoomVisibility } from "@/api/client";
import Identicon from "@/components/Identicon";
import { t as tr } from "@/lib/i18n";
import { useKeyboardHeight } from "@/lib/useKeyboardHeight";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  playlists: Playlist[];
  channels: { id: string; name: string; avatar_url?: string | null }[];
  defaultPlaylistId?: string | null;
  defaultMode?: RoomMode;
  onClose: () => void;
  onCreated: (room: RoomState) => void;
}

const RoomCreateModal = ({
  open,
  playlists,
  channels,
  defaultPlaylistId,
  defaultMode,
  onClose,
  onCreated,
}: Props) => {
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<RoomVisibility>("contacts");
  const [guestPolicy, setGuestPolicy] = useState<RoomGuestPolicy>("suggest");
  const [password, setPassword] = useState("");
  const [channelId, setChannelId] = useState<string>("");
  const [mode, setMode] = useState<RoomMode>(defaultMode || (defaultPlaylistId ? "music" : "idle"));
  const [playlistId, setPlaylistId] = useState<string>(defaultPlaylistId || playlists[0]?.id || "");
  const [shuffle, setShuffle] = useState(false);
  const kb = useKeyboardHeight();
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const defPl = playlists.find((p) => p.id === defaultPlaylistId) || playlists[0];
    setName(defPl && defaultMode === "music" ? (defPl.is_default ? tr(defPl.name) : defPl.name) : "");
    setVisibility("contacts");
    setGuestPolicy("suggest");
    setPassword("");
    setChannelId("");
    setMode(defaultMode || (defaultPlaylistId ? "music" : "idle"));
    setPlaylistId(defaultPlaylistId || playlists[0]?.id || "");
    setShuffle(false);
    setCoverFile(null);
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    setCoverPreview(null);
  }, [open, defaultPlaylistId, defaultMode]);

  useEffect(() => {
    return () => {
      if (coverPreview) URL.revokeObjectURL(coverPreview);
    };
  }, [coverPreview]);

  if (!open) return null;

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error(tr("Введите название комнаты"));
      return;
    }
    if (mode === "music" && !playlistId) {
      toast.error(tr("Выберите плейлист для режима музыки"));
      return;
    }
    setBusy(true);
    try {
      let created = await api.createRoom({
        name: trimmed,
        visibility,
        guest_policy: guestPolicy,
        password: password || undefined,
        channel_id: channelId || undefined,
        mode,
        playlist_id: mode === "music" ? playlistId : undefined,
        shuffle: mode === "music" ? shuffle : false,
      });
      if (coverFile) {
        try {
          created = await api.uploadRoomCover(created.room.id, coverFile);
        } catch (e: any) {
          toast.error(e?.message || tr("Комната создана, но обложка не загрузилась"));
        }
      }
      toast.success(tr("Комната создана"));
      onCreated(created);
      onClose();
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось создать комнату"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cn(
        "fixed inset-0 z-[80] flex justify-center p-0 sm:p-4",
        kb > 0 ? "items-start pt-[max(12px,var(--sat,0px))] px-2" : "items-end sm:items-center",
      )}
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/55 backdrop-blur-xs" />
      <div
        className={cn(
          "ui-card relative w-full sm:max-w-md bg-surface-2 border border-border p-4 space-y-3 overflow-y-auto",
          kb > 0 ? "rounded-[18px] pb-4" : "rounded-t-[18px] sm:rounded-[18px] pb-[calc(var(--sab)+20px)] sm:pb-4 max-h-[88vh]",
        )}
        style={kb > 0 ? { maxHeight: `calc(100dvh - ${kb}px - 20px)` } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-h2">{tr("Новая комната")}</h2>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-subtle hover:text-foreground">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-16 h-16 rounded-xl bg-surface-4 border border-border flex flex-col items-center justify-center overflow-hidden shrink-0 text-subtle hover:text-foreground"
            aria-label={tr("Обложка комнаты")}
          >
            {coverPreview ? (
              <img src={coverPreview} alt="" className="w-full h-full object-cover" />
            ) : (
              <ImagePlus className="w-6 h-6" />
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (coverPreview) URL.revokeObjectURL(coverPreview);
              setCoverFile(f);
              setCoverPreview(URL.createObjectURL(f));
            }}
          />
          <div className="flex-1 min-w-0">
            <label className="block text-caption text-subtle mb-1">{tr("Название")}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr("Например: Вечернее кино")}
              maxLength={120}
              autoFocus
              className="w-full h-10 px-3 rounded-md bg-surface-4 outline-none text-body"
            />
          </div>
        </div>

        <div>
          <p className="text-caption text-subtle mb-1.5">{tr("Кто видит комнату")}</p>
          <div className="grid grid-cols-3 gap-1.5">
            {([
              ["public", tr("Для всех"), Globe],
              ["contacts", tr("Контактам"), Users],
              ["link", tr("По ссылке"), Link2],
            ] as const).map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                onClick={() => setVisibility(v)}
                className={cn(
                  "h-10 px-2 rounded-md border text-caption font-medium flex items-center justify-center gap-1.5",
                  visibility === v
                    ? "bg-primary/15 border-primary text-primary"
                    : "bg-surface-4 border-transparent text-foreground/80",
                )}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="text-caption text-subtle mb-1.5">{tr("Права участников")}</p>
          <div className="grid grid-cols-3 gap-1.5">
            {([
              ["listen", tr("Только смотреть")],
              ["suggest", tr("Предлагать")],
              ["add", tr("Добавлять сразу")],
            ] as const).map(([gp, label]) => (
              <button
                key={gp}
                type="button"
                onClick={() => setGuestPolicy(gp)}
                className={cn(
                  "h-9 px-2 rounded-md border text-[12px] font-medium truncate",
                  guestPolicy === gp
                    ? "bg-primary/15 border-primary text-primary"
                    : "bg-surface-4 border-transparent text-foreground/80",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-caption text-subtle mb-1 flex items-center gap-1">
            <Lock className="w-3.5 h-3.5" /> {tr("Пароль (необязательно)")}
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={tr("Оставьте пустым для открытого входа")}
            className="w-full h-10 px-3 rounded-md bg-surface-4 outline-none text-body"
          />
        </div>

        {channels.length > 0 && (
          <div>
            <p className="text-caption text-subtle mb-1.5">{tr("От чьего имени")}</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setChannelId("")}
                className={cn(
                  "px-3 h-9 rounded-full border text-small shrink-0",
                  channelId === "" ? "bg-primary text-primary-foreground border-primary" : "bg-surface-4 border-transparent",
                )}
              >
                {tr("От себя")}
              </button>
              {channels.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setChannelId(c.id)}
                  className={cn(
                    "pl-1.5 pr-3 h-9 rounded-full border text-small flex items-center gap-1.5 shrink-0 max-w-[180px]",
                    channelId === c.id ? "bg-primary text-primary-foreground border-primary" : "bg-surface-4 border-transparent",
                  )}
                >
                  <Identicon id={c.id} avatarUrl={c.avatar_url} className="w-6 h-6 rounded-full shrink-0" />
                  <span className="truncate">{c.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <p className="text-caption text-subtle mb-1.5">{tr("Стартовый режим")}</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {([
              ["idle", tr("Ожидание"), Sparkles],
              ["music", tr("Музыка"), Music2],
              ["video", tr("Видео"), Film],
              ["memes", tr("Мемы"), Images],
            ] as const).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "h-10 px-2 rounded-md border text-caption font-medium flex items-center justify-center gap-1.5",
                  mode === m
                    ? "bg-primary/15 border-primary text-primary"
                    : "bg-surface-4 border-transparent text-foreground/80",
                )}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {mode === "music" && (
          <div className="space-y-2 p-2.5 rounded-lg bg-surface-3/60 border border-border">
            <label className="block text-caption text-subtle">{tr("Плейлист")}</label>
            {playlists.length === 0 ? (
              <p className="text-caption text-subtle">{tr("Сначала добавьте хотя бы один плейлист с треками")}</p>
            ) : (
              <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                {playlists.map((p) => {
                  const selected = playlistId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPlaylistId(p.id)}
                      className={cn(
                        "w-full h-9 px-2.5 rounded-md flex items-center justify-between gap-2 text-left text-small border",
                        selected
                          ? "bg-primary/15 border-primary text-primary font-medium"
                          : "bg-surface-4 border-transparent text-foreground/90 hover:bg-surface-4/80",
                      )}
                    >
                      <span className="truncate">{p.is_default ? tr(p.name) : p.name}</span>
                      <span className="inline-flex items-center gap-1.5 text-caption opacity-80 shrink-0">
                        <span>{p.tracks_count}</span>
                        {selected && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <label className="flex items-center gap-2 text-small cursor-pointer select-none">
              <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} className="rounded" />
              <span>{tr("Перемешать треки")}</span>
            </label>
          </div>
        )}

        <div className="pt-1 flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 h-11 rounded-md bg-surface-4 text-small font-medium">
            {tr("Отмена")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="flex-1 h-11 rounded-md bg-primary text-primary-foreground text-small font-semibold disabled:opacity-50"
          >
            {busy ? tr("Создаём…") : tr("Создать")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default RoomCreateModal;
