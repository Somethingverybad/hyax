import { useEffect, useState } from "react";
import { api, type Profile, type WyxMailMode } from "@/api/client";
import { ACCOUNT_CHANGED_EVENT, hasPremiumProfile } from "@/lib/accounts";
import { readCache, writeCache } from "@/lib/session-cache";

export const MAIL_STATE_EVENT = "hyax:mail-state";

export const WYX_MAIL_MODE_LABELS: Record<WyxMailMode, string> = {
  settings: "Только в настройках",
  dock: "Только в доке",
  chats: "Только сверху чатов",
  both: "В доке и сверху чатов",
};

export interface MailPrefs {
  eligible: boolean;
  hasMail: boolean;
  address: string;
  mode: WyxMailMode;
  onboarded: boolean;
  unread: number;
  inDock: boolean;
  inChatsHeader: boolean;
}

export function readMailPrefs(profile?: Partial<Profile> | null): MailPrefs {
  const u = profile ?? readCache<Partial<Profile>>("user");
  const hasMail = !!u?.has_wyx_mail;
  const eligible =
    hasMail ||
    !!u?.wyx_mail_eligible ||
    !!u?.wyx_mail_granted ||
    hasPremiumProfile(u as Profile | null | undefined) ||
    !!u?.is_admin;
  const rawMode = u?.wyx_mail_mode;
  const mode: WyxMailMode =
    rawMode === "dock" || rawMode === "chats" || rawMode === "both" || rawMode === "settings"
      ? rawMode
      : "settings";
  return {
    eligible,
    hasMail,
    address: u?.wyx_mail_address || "",
    mode,
    onboarded: !!u?.wyx_mail_onboarded,
    unread: typeof u?.wyx_mail_unread === "number" ? u.wyx_mail_unread : 0,
    inDock: hasMail && (mode === "dock" || mode === "both"),
    inChatsHeader: hasMail && (mode === "chats" || mode === "both"),
  };
}

export function useMailPrefs(): MailPrefs {
  const [prefs, setPrefs] = useState<MailPrefs>(() => readMailPrefs());
  useEffect(() => {
    const sync = () => setPrefs(readMailPrefs());
    window.addEventListener("hyax:sections", sync);
    window.addEventListener(MAIL_STATE_EVENT, sync);
    window.addEventListener(ACCOUNT_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener("hyax:sections", sync);
      window.removeEventListener(MAIL_STATE_EVENT, sync);
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, sync);
    };
  }, []);
  return prefs;
}

export function patchCachedMailState(patch: Partial<Profile>): void {
  const cur = readCache<Profile>("user");
  if (cur) {
    writeCache("user", { ...cur, ...patch });
  }
  window.dispatchEvent(new CustomEvent("hyax:profile-patch", { detail: patch }));
  window.dispatchEvent(new Event(MAIL_STATE_EVENT));
}

export function setMailUnreadCount(unread: number): void {
  const safe = Math.max(0, Math.floor(unread || 0));
  const cur = readCache<Profile>("user");
  if (cur && cur.wyx_mail_unread === safe) return;
  patchCachedMailState({ wyx_mail_unread: safe });
}

/**
 * Меняет режим отображения Почты @wyx.su и синхронизирует кастомный список
 * вкладок дока (nav_tabs), если пользователь ранее настраивал порядок дока.
 */
export async function setMailMode(nextMode: WyxMailMode, opts?: { skipNavSync?: boolean }): Promise<boolean> {
  const u = readCache<Profile>("user");
  if (!u?.id) return false;
  const prevMode: WyxMailMode = u.wyx_mail_mode || "settings";
  const prevNav = u.nav_tabs ?? null;

  let nextNav = prevNav;
  if (!opts?.skipNavSync && Array.isArray(prevNav)) {
    const wantDock = nextMode === "dock" || nextMode === "both";
    const hasTab = prevNav.includes("mail");
    if (wantDock && !hasTab) {
      const copy = [...prevNav];
      const profIdx = copy.indexOf("profile");
      copy.splice(profIdx >= 0 ? profIdx : copy.length, 0, "mail");
      nextNav = copy;
    } else if (!wantDock && hasTab) {
      nextNav = prevNav.filter((t) => t !== "mail");
    }
  }

  const patch: Partial<Profile> = { wyx_mail_mode: nextMode };
  if (nextNav !== prevNav) patch.nav_tabs = nextNav;
  patchCachedMailState(patch);

  try {
    await api.updateProfile(u.id, patch);
    return true;
  } catch {
    const rollback: Partial<Profile> = { wyx_mail_mode: prevMode };
    if (nextNav !== prevNav) rollback.nav_tabs = prevNav;
    patchCachedMailState(rollback);
    return false;
  }
}
