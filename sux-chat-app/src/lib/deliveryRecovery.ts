// Only JSON message creation has the server's (chat, sender, client_id) constraint.
export function canRetryMessage(url: string, init?: RequestInit): boolean {
  if (init?.method !== "POST" || init.signal?.aborted || typeof init.body !== "string") return false;
  try {
    if (new URL(url).pathname !== "/api/messages/") return false;
    const data = JSON.parse(init.body);
    return !!data.chat && typeof data.client_id === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(data.client_id);
  } catch { return false; }
}

// APNs may still be registering on cold start. Retry getting the FCM token
// and saving it, never the system permission prompt.
export async function recoverPush(
  register: () => Promise<void>,
  current: () => boolean,
  pause: (ms: number) => Promise<void>,
): Promise<boolean> {
  for (const delay of [0, 2000, 10000]) {
    if (delay) await pause(delay);
    if (!current()) return false;
    try {
      await register();
      return current();
    } catch {
      if (!current()) return false;
    }
  }
  return false;
}
