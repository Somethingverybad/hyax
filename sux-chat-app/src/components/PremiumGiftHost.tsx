import { useEffect, useState } from "react";
import { api } from "@/api/client";
import { onUserMessage } from "@/lib/userSocket";
import PremiumGiftOverlay from "./PremiumGiftOverlay";

const SEEN_KEY = "wyx_seen_premium_gift_ids";

function readSeenIds(): string[] {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch {
    return [];
  }
}

function markSeen(id?: string | null): boolean {
  if (!id) return true;
  const list = readSeenIds();
  if (list.includes(id)) return false;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...list, id].slice(-20)));
  } catch { /* ignore */ }
  return true;
}

export default function PremiumGiftHost() {
  const [gift, setGift] = useState<{ fromUsername: string; period: string } | null>(null);

  useEffect(() => {
    const show = (from?: unknown, period?: unknown, id?: string | null) => {
      if (id && !markSeen(id)) return;
      setGift({
        fromUsername: String(from || "WYX"),
        period: String(period || "1 месяц"),
      });
    };

    const checkPending = () => {
      api.getCurrentUser().then((p) => {
        const pending = (p as { pending_premium_gift?: { id?: string; from_username?: string; period?: string } } | null)?.pending_premium_gift;
        if (pending?.id) show(pending.from_username, pending.period, pending.id);
      }).catch(() => {});
    };

    checkPending();

    const onVis = () => {
      if (document.visibilityState === "visible") checkPending();
    };
    document.addEventListener("visibilitychange", onVis);

    const offWs = onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as Record<string, unknown> | undefined;
      if (!payload || payload.type !== "premium_gift") return;
      show(payload.from_username, payload.period, payload.id ? String(payload.id) : null);
    });

    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ id?: string; from_username?: string; period?: string }>).detail;
      show(detail?.from_username, detail?.period, detail?.id || null);
    };
    window.addEventListener("hyax:premium-gift", onCustom);

    return () => {
      document.removeEventListener("visibilitychange", onVis);
      offWs();
      window.removeEventListener("hyax:premium-gift", onCustom);
    };
  }, []);

  if (!gift) return null;
  return (
    <PremiumGiftOverlay
      fromUsername={gift.fromUsername}
      period={gift.period}
      onClose={() => setGift(null)}
    />
  );
}
