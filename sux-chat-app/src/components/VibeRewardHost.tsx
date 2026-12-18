import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "@/api/client";
import { readCache, writeCache } from "@/lib/session-cache";
import { onUserMessage } from "@/lib/userSocket";
import VibeRewardOverlay, {
  type VibeRewardFriend,
  type VibeRewardPayload,
} from "./VibeRewardOverlay";

const LOCAL_ACK_KEY = "hyax:vibe-reward:acked";

function readLocalAcked(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_ACK_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch {
    return new Set();
  }
}

function rememberLocalAcked(id: string) {
  if (!id) return;
  try {
    const next = [...readLocalAcked(), id].slice(-200);
    localStorage.setItem(LOCAL_ACK_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function parseVibeRewardEvent(
  id: string | undefined,
  raw: Record<string, unknown> | undefined,
): VibeRewardPayload | null {
  if (!raw) return null;
  const points = Number(raw.points) || 0;
  if (points <= 0) return null;
  const cachedVibe = Number(readCache<{ vibe?: number }>("user")?.vibe) || 0;
  const vibeAfter =
    typeof raw.vibe_after === "number" ? raw.vibe_after : Math.max(points, cachedVibe);
  const vibeBefore =
    typeof raw.vibe_before === "number"
      ? raw.vibe_before
      : Math.max(0, vibeAfter - points);
  const pzdDelta =
    typeof raw.pzd_delta === "number" ? raw.pzd_delta : Math.floor(points / 100);
  const rawFriends = Array.isArray(raw.friends) ? raw.friends : [];
  const friends: VibeRewardFriend[] = rawFriends
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object" && !!f.username)
    .map((f) => ({
      id: f.id ? String(f.id) : undefined,
      username: String(f.username),
      avatar_url: typeof f.avatar_url === "string" ? f.avatar_url : null,
    }));

  return {
    id,
    points,
    pzdDelta,
    vibeBefore,
    vibeAfter,
    subtitle: typeof raw.subtitle === "string" ? raw.subtitle : undefined,
    reason: typeof raw.reason === "string" ? raw.reason : undefined,
    friends,
  };
}

/**
 * Хост праздничной модалки начисления вайба (UserEvent kind="vibe_reward").
 * Работает как в реальном времени по WebSocket, так и отложенно после OTA-обновления бандла
 * через GET /api/events/pending/ (старые бандлы не вызывают ackEvent на неизвестный kind).
 */
export default function VibeRewardHost() {
  const location = useLocation();
  const [queue, setQueue] = useState<Array<{ item: VibeRewardPayload; preview?: boolean }>>([]);

  const lastCheckAtRef = useRef(0);

  useEffect(() => {
    if (location.pathname === "/auth" || !localStorage.getItem("access_token")) return;

    const enqueue = (item: VibeRewardPayload, preview = false) => {
      if (item.id && !preview && readLocalAcked().has(item.id)) return;
      setQueue((prev) => {
        if (item.id && prev.some((x) => x.item.id === item.id)) return prev;
        return [...prev, { item, preview }];
      });
    };

    const checkPending = (force = false) => {
      if (!localStorage.getItem("access_token")) return;
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < 20_000) return;
      lastCheckAtRef.current = now;
      api
        .getPendingEvents()
        .then(({ events }) => {
          const acked = readLocalAcked();
          for (const ev of events || []) {
            if (ev.kind !== "vibe_reward") continue;
            if (ev.id && acked.has(ev.id)) continue;
            const parsed = parseVibeRewardEvent(ev.id, ev.payload);
            if (parsed) enqueue(parsed, false);
          }
        })
        .catch(() => {});
    };

    checkPending(false);

    const onVis = () => {
      if (document.visibilityState === "visible") checkPending(true);
    };
    document.addEventListener("visibilitychange", onVis);

    const offWs = onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as
        | Record<string, unknown>
        | undefined;
      if (!payload) return;
      if (payload.type === "user_event") {
        const ev = payload.event as
          | { id?: string; kind?: string; payload?: Record<string, unknown> }
          | undefined;
        if (ev?.kind === "vibe_reward") {
          const parsed = parseVibeRewardEvent(ev.id, ev.payload);
          if (parsed) enqueue(parsed, false);
        }
      } else if (payload.type === "user_event_ack") {
        const ackId = payload.event_id ? String(payload.event_id) : "";
        if (ackId) rememberLocalAcked(ackId);
        setQueue((prev) => (ackId ? prev.filter((x) => x.item.id !== ackId) : prev));
      }
    });

    const onPreview = (e: Event) => {
      const detail = (e as CustomEvent<Record<string, unknown>>).detail;
      const parsed = parseVibeRewardEvent(
        detail?.id ? String(detail.id) : undefined,
        detail,
      );
      if (parsed) enqueue(parsed, Boolean(detail?.preview));
    };
    window.addEventListener("hyax:vibe-reward", onPreview);

    return () => {
      document.removeEventListener("visibilitychange", onVis);
      offWs();
      window.removeEventListener("hyax:vibe-reward", onPreview);
    };
  }, [location.pathname]);

  const current = queue[0];
  if (!current) return null;

  const handleClose = () => {
    const { item, preview } = current;
    setQueue((prev) => prev.slice(1));
    const cached = readCache<Record<string, unknown>>("user");
    if (cached && typeof cached.vibe === "number" && item.vibeAfter > cached.vibe) {
      writeCache("user", { ...cached, vibe: item.vibeAfter });
    }
    if (item.id && !preview) {
      rememberLocalAcked(item.id);
      void api.ackEvent(item.id);
    }
  };

  return (
    <VibeRewardOverlay
      reward={current.item}
      preview={current.preview}
      onClose={handleClose}
    />
  );
}
