import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Globe, ImagePlus, Link2, Lock, Shield, Trash2, Unlock, UserCheck, UserPlus, Users, X } from "lucide-react";
import { api, mediaUrl, type RoomGuestPolicy, type RoomRole, type RoomState, type RoomVisibility } from "@/api/client";
import Identicon from "@/components/Identicon";
import { confirmDialog } from "@/lib/confirm";
import { useCachedImage } from "@/lib/imageCache";
import { t as tr } from "@/lib/i18n";
import { useKeyboardHeight } from "@/lib/useKeyboardHeight";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  state: RoomState;
  onClose: () => void;
  onUpdated: (next: RoomState) => void;
  onDeleted: () => void;
}

const RoomSettingsModal = ({ open, state, onClose, onUpdated, onDeleted }: Props) => {
  const rm = state.room;
  const kb = useKeyboardHeight();
  const [name, setName] = useState(rm.name);
  const [visibility, setVisibility] = useState<RoomVisibility>(rm.visibility);
  const [guestPolicy, setGuestPolicy] = useState<RoomGuestPolicy>(rm.guest_policy || "suggest");
  const [newPassword, setNewPassword] = useState("");
  const [roleUsername, setRoleUsername] = useState("");
  const [roleValue, setRoleValue] = useState<"moderator" | "dj">("moderator");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverSrc = useCachedImage(rm.cover_url ? mediaUrl(rm.cover_url) : null);

  useEffect(() => {
    if (!open) return;
    setName(rm.name);
    setVisibility(rm.visibility);
    setGuestPolicy(rm.guest_policy || "suggest");
    setNewPassword("");
    setRoleUsername("");
  }, [open, rm.id]);

  if (!open) return null;

  const saveBasics = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error(tr("Введите название комнаты"));
      return;
    }
    setBusy(true);
    try {
      const body: { name?: string; visibility?: RoomVisibility; guest_policy?: RoomGuestPolicy; password?: string } = {
        name: trimmed,
        visibility,
        guest_policy: guestPolicy,
      };
      if (newPassword.trim()) body.password = newPassword.trim();
      const next = await api.updateRoom(rm.id, body);
      onUpdated(next);
      toast.success(tr("Настройки сохранены"));
      onClose();
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось сохранить"));
    } finally {
      setBusy(false);
    }
  };

  const clearPassword = async () => {
    setBusy(true);
    try {
      const next = await api.updateRoom(rm.id, { password: "" });
      onUpdated(next);
      setNewPassword("");
      toast.success(tr("Пароль снят"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    } finally {
      setBusy(false);
    }
  };

  const uploadCover = async (file: File) => {
    setBusy(true);
    try {
      const next = await api.uploadRoomCover(rm.id, file);
      onUpdated(next);
      toast.success(tr("Обложка обновлена"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось загрузить обложку"));
    } finally {
      setBusy(false);
    }
  };

  const removeCover = async () => {
    setBusy(true);
    try {
      const next = await api.deleteRoomCover(rm.id);
      onUpdated(next);
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось убрать обложку"));
    } finally {
      setBusy(false);
    }
  };

  const unban = async (uid: string) => {
    setBusy(true);
    try {
      const next = await api.unbanRoomUser(rm.id, uid);
      onUpdated(next);
      toast.success(tr("Пользователь разблокирован"));
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    } finally {
      setBusy(false);
    }
  };

  const removeRoom = async () => {
    if (
      !(await confirmDialog(
        tr("Удалить комнату «{name}»? Все участники будут отключены.", { name: rm.name }),
        { ok: tr("Удалить") },
      ))
    ) {
      return;
    }
    setBusy(true);
    try {
      await api.deleteRoom(rm.id);
      toast.success(tr("Комната удалена"));
      onDeleted();
    } catch (e: any) {
      toast.error(e?.message || tr("Не удалось удалить комнату"));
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
          "ui-card relative w-full sm:max-w-md bg-surface-2 border border-border p-4 space-y-3.5 overflow-y-auto",
          kb > 0 ? "rounded-[18px] pb-4" : "rounded-t-[18px] sm:rounded-[18px] pb-[calc(var(--sab)+20px)] sm:pb-4 max-h-[88vh]",
        )}
        style={kb > 0 ? { maxHeight: `calc(100dvh - ${kb}px - 20px)` } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-h2">{tr("Настройки комнаты")}</h2>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center text-subtle hover:text-foreground">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="w-16 h-16 rounded-xl bg-surface-4 border border-border flex items-center justify-center overflow-hidden text-subtle hover:text-foreground"
            >
              {coverSrc ? <img src={coverSrc} alt="" className="w-full h-full object-cover" /> : <ImagePlus className="w-6 h-6" />}
            </button>
            {rm.cover_url && (
              <button
                type="button"
                onClick={() => void removeCover()}
                className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-surface-2 border border-border flex items-center justify-center text-destructive"
                aria-label={tr("Убрать обложку")}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadCover(f);
            }}
          />
          <div className="flex-1 min-w-0">
            <label className="block text-caption text-subtle mb-1">{tr("Название")}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              className="w-full h-10 px-3 rounded-md bg-surface-4 outline-none text-body"
            />
          </div>
        </div>

        <div>
          <p className="text-caption text-subtle mb-1.5">{tr("Видимость")}</p>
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

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-caption text-subtle flex items-center gap-1">
              <Lock className="w-3.5 h-3.5" />
              {rm.has_password ? tr("Сменить пароль (вход с паролем вкл.)") : tr("Установить пароль")}
            </label>
            {rm.has_password && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void clearPassword()}
                className="text-caption text-destructive flex items-center gap-1"
              >
                <Unlock className="w-3 h-3" /> {tr("Убрать")}
              </button>
            )}
          </div>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={rm.has_password ? tr("Новый пароль (сбросит старый доступ)") : tr("Введите пароль")}
            className="w-full h-10 px-3 rounded-md bg-surface-4 outline-none text-body"
          />
        </div>

        {rm.can_manage_roles && (
          <div className="space-y-2 p-2.5 rounded-lg bg-surface-3/60 border border-border">
            <p className="text-caption text-subtle flex items-center gap-1">
              <Shield className="w-3.5 h-3.5" /> {tr("Роли участников")}
            </p>
            <div className="flex gap-1.5">
              <input
                value={roleUsername}
                onChange={(e) => setRoleUsername(e.target.value)}
                placeholder="@username"
                className="flex-1 h-9 px-2.5 rounded-md bg-surface-4 outline-none text-small min-w-0"
              />
              <select
                value={roleValue}
                onChange={(e) => setRoleValue(e.target.value as "moderator" | "dj")}
                className="h-9 px-2 rounded-md bg-surface-4 outline-none text-caption"
              >
                <option value="moderator">{tr("Модератор")}</option>
                <option value="dj">DJ</option>
              </select>
              <button
                type="button"
                disabled={busy || !roleUsername.trim()}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const next = await api.setRoomMemberRole(rm.id, { username: roleUsername.trim(), role: roleValue });
                    onUpdated(next);
                    setRoleUsername("");
                    toast.success(tr("Роль назначена"));
                  } catch (e: any) {
                    toast.error(e?.message || tr("Не удалось назначить роль"));
                  } finally {
                    setBusy(false);
                  }
                }}
                className="h-9 px-2.5 rounded-md bg-primary text-primary-foreground text-caption font-medium disabled:opacity-50 flex items-center gap-1 shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" /> {tr("Добавить")}
              </button>
            </div>
            {(state.members || []).length > 0 && (
              <div className="rounded-md bg-surface-2 border border-border divide-y divide-border">
                {(state.members || []).map((m) => (
                  <div key={m.id} className="px-2.5 py-1.5 flex items-center gap-2">
                    <Identicon id={m.id} avatarUrl={m.avatar_url} className="w-6 h-6 rounded-full shrink-0" />
                    <span className="flex-1 text-small truncate">@{m.username}</span>
                    <select
                      value={m.role}
                      disabled={busy}
                      onChange={async (e) => {
                        const role = e.target.value as RoomRole;
                        setBusy(true);
                        try {
                          const next = await api.setRoomMemberRole(rm.id, { user_id: m.id, role });
                          onUpdated(next);
                        } catch (err: any) {
                          toast.error(err?.message || tr("Ошибка"));
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="h-7 px-1.5 rounded bg-surface-4 text-caption outline-none"
                    >
                      <option value="moderator">{tr("Модератор")}</option>
                      <option value="dj">DJ</option>
                      <option value="listener">{tr("Снять роль")}</option>
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {state.bans.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-caption text-subtle">{tr("Заблокированные участники")}</p>
            <div className="rounded-lg bg-surface-3/60 border border-border divide-y divide-border">
              {state.bans.map((b) => (
                <div key={b.id} className="px-2.5 py-2 flex items-center gap-2">
                  <Identicon id={b.id} avatarUrl={b.avatar_url} className="w-7 h-7 rounded-full shrink-0" />
                  <span className="flex-1 text-small truncate">{b.username}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void unban(b.id)}
                    className="px-2 h-7 rounded bg-surface-4 text-caption text-primary flex items-center gap-1"
                  >
                    <UserCheck className="w-3.5 h-3.5" /> {tr("Разбанить")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pt-1 flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void removeRoom()}
            className="h-11 px-3 rounded-md bg-destructive/15 text-destructive text-small font-medium flex items-center gap-1.5"
          >
            <Trash2 className="w-4 h-4" /> {tr("Удалить")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void saveBasics()}
            className="flex-1 h-11 rounded-md bg-primary text-primary-foreground text-small font-semibold disabled:opacity-50"
          >
            {busy ? tr("Сохраняем…") : tr("Сохранить")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default RoomSettingsModal;
