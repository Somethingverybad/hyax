/** Онбординг показывается один раз при регистрации аккаунта (хранится на сервере
 *  в Profile.onboarding_done и зеркалится в localStorage). При обычном входе на
 *  новом устройстве онбординг повторно не показывается. */
import { readCache, writeCache } from "./session-cache";

const DONE = "hyax:onboarded";
const AURA = "hyax:pending-aura";
const PENDING_REF = "hyax:pending-ref";

export function onboardingDone(): boolean {
  try {
    return localStorage.getItem(DONE) === "1";
  } catch {
    return true;
  }
}

export function markOnboarded() {
  try {
    localStorage.setItem(DONE, "1");
  } catch { /* ок */ }
}

/** Отметить онбординг пройденным локально и на сервере, чтобы больше никогда не всплывал. */
export async function markOnboardedOnServer(profileId?: string | null): Promise<void> {
  markOnboarded();
  const cached = readCache<{ id?: string; onboarding_done?: boolean }>("user");
  const id = profileId || cached?.id;
  if (cached) writeCache("user", { ...cached, onboarding_done: true });
  if (!id) return;
  try {
    const { api } = await import("@/api/client");
    await api.updateProfile(id, { onboarding_done: true });
  } catch { /* синхронизируется позже, локальный флаг уже стоит */ }
}

export function setPendingAura(color: string) {
  try {
    localStorage.setItem(AURA, color);
  } catch { /* ок */ }
}

export function getPendingReferral(): string {
  try {
    return (localStorage.getItem(PENDING_REF) || "").trim();
  } catch {
    return "";
  }
}

export function setPendingReferral(ref: string) {
  const clean = (ref || "").trim();
  try {
    if (clean) localStorage.setItem(PENDING_REF, clean);
    else localStorage.removeItem(PENDING_REF);
  } catch { /* ок */ }
}

export function clearPendingReferral() {
  try {
    localStorage.removeItem(PENDING_REF);
  } catch { /* ок */ }
}

/** После регистрации: аура из онбординга — в профиль, один раз. */
export async function applyPendingAura(): Promise<void> {
  let color = "";
  try { color = localStorage.getItem(AURA) || ""; } catch { return; }
  if (!color) return;
  try {
    const { api } = await import("@/api/client");
    const me = await api.getProfile();
    if (me?.id && !(me as { aura_color?: string }).aura_color) {
      await api.updateProfile(me.id, { aura_color: color, onboarding_done: true });
    }
  } catch { /* не вышло — оставим на следующий раз */ return; }
  try { localStorage.removeItem(AURA); } catch { /* ок */ }
}
