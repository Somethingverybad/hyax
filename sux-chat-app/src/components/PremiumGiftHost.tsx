import { useEffect, useState } from "react";
import { api } from "@/api/client";
import { canSeePurchases } from "@/lib/device";
import { onUserMessage } from "@/lib/userSocket";
import PremiumGiftOverlay from "./PremiumGiftOverlay";

export default function PremiumGiftHost() {
  const [gift, setGift] = useState<{ id?: string; fromUsername: string; period: string } | null>(null);

  useEffect(() => {
    const show = (from?: unknown, period?: unknown, id?: string) => {
      setGift((cur) => {
        if (cur?.id && id && cur.id === id) return cur;
        return {
          id,
          fromUsername: String(from || "WYX"),
          period: String(period || "1 месяц"),
        };
      });
    };

    const checkPending = () => {
      api.getPendingEvents().then(({ events }) => {
        const ev = (events || []).find((e) => e.kind === "premium_gift");
        if (ev) {
          show(ev.payload?.from_username, ev.payload?.period, ev.id);
        }
      }).catch(() => {});
    };

    checkPending();

    const onVis = () => {
      if (document.visibilityState === "visible") checkPending();
    };
    document.addEventListener("visibilitychange", onVis);

    const offWs = onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as Record<string, unknown> | undefined;
      if (!payload) return;
      if (payload.type === "user_event") {
        const ev = payload.event as { id?: string; kind?: string; payload?: Record<string, unknown> } | undefined;
        if (ev?.kind === "premium_gift") {
          show(ev.payload?.from_username, ev.payload?.period, ev.id);
        }
      } else if (payload.type === "user_event_ack") {
        const ackId = payload.event_id ? String(payload.event_id) : "";
        setGift((cur) => (cur && (!ackId || cur.id === ackId) ? null : cur));
      } else if (payload.type === "premium_gift") {
        show(payload.from_username, payload.period, payload.id ? String(payload.id) : undefined);
      }
    });

    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ id?: string; from_username?: string; period?: string }>).detail;
      show(detail?.from_username, detail?.period, detail?.id);
    };
    window.addEventListener("hyax:premium-gift", onCustom);

    return () => {
      document.removeEventListener("visibilitychange", onVis);
      offWs();
      window.removeEventListener("hyax:premium-gift", onCustom);
    };
  }, []);

  if (!gift || !canSeePurchases()) return null;
  return (
    <PremiumGiftOverlay
      fromUsername={gift.fromUsername}
      period={gift.period}
      onClose={() => {
        const id = gift.id;
        setGift(null);
        if (id) void api.ackEvent(id);
      }}
    />
  );
}
