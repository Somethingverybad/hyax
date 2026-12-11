import { useEffect, useState } from "react";
import { onUserMessage } from "@/lib/userSocket";
import PremiumGiftOverlay from "./PremiumGiftOverlay";

export default function PremiumGiftHost() {
  const [gift, setGift] = useState<{ fromUsername: string; period: string } | null>(null);

  useEffect(() => {
    return onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as Record<string, unknown> | undefined;
      if (!payload || payload.type !== "premium_gift") return;
      setGift({
        fromUsername: String(payload.from_username || "WYX"),
        period: String(payload.period || "1 месяц"),
      });
    });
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
