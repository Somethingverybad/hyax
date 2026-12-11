import { useEffect, useState } from "react";
import { onUserMessage } from "@/lib/userSocket";
import PremiumGiftOverlay from "./PremiumGiftOverlay";

export default function PremiumGiftHost() {
  const [gift, setGift] = useState<{ fromUsername: string; period: string } | null>(null);

  useEffect(() => {
    const show = (from?: unknown, period?: unknown) => {
      setGift({
        fromUsername: String(from || "WYX"),
        period: String(period || "1 месяц"),
      });
    };
    const offWs = onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as Record<string, unknown> | undefined;
      if (!payload || payload.type !== "premium_gift") return;
      show(payload.from_username, payload.period);
    });
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ from_username?: string; period?: string }>).detail;
      show(detail?.from_username, detail?.period);
    };
    window.addEventListener("hyax:premium-gift", onCustom);
    return () => {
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
