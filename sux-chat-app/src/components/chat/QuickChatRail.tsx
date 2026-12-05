import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { api, type Chat, type Profile } from "@/api/client";
import { Aura } from "@/components/Aura";
import Identicon from "@/components/Identicon";
import { t } from "@/lib/i18n";
import { readCache } from "@/lib/session-cache";
import { onUserMessage, startUserSocket } from "@/lib/userSocket";
import { cn } from "@/lib/utils";

type QuickChat = Pick<Chat, "id" | "kind" | "name" | "is_group" | "avatar_url"> & {
  participants?: (Pick<Profile, "id" | "username" | "avatar_url"> & {
    is_online?: boolean;
    aura_color?: string | null;
    aura_text?: string | null;
  })[];
  unread_count?: number;
  pinned_at?: string | null;
  last_message_at?: string | null;
  created_at?: string;
};
type QuickPeer = NonNullable<QuickChat["participants"]>[number];
const railScroll = new Map<string, number>();

export const updateQuickChatPresence = <T extends QuickChat>(chats: T[], id: string, online: boolean): T[] => {
  let changed = false;
  const updated = chats.map((chat) => {
    if (!chat.participants?.some((peer) => peer.id === id && peer.is_online !== online)) return chat;
    changed = true;
    return { ...chat, participants: chat.participants.map((peer) => peer.id === id ? { ...peer, is_online: online } : peer) } as T;
  });
  return changed ? updated : chats;
};

export const sortQuickChats = <T extends QuickChat>(chats: T[]): T[] => {
  const time = (value?: string | null) => value ? Date.parse(value) || 0 : 0;
  return [...chats].sort((a, b) => {
    const aPinned = time(a.pinned_at), bPinned = time(b.pinned_at);
    if (aPinned || bPinned) return bPinned - aPinned;
    return time(b.last_message_at || b.created_at) - time(a.last_message_at || a.created_at);
  });
};

/** Одна строка аватара для панели в чатах, настройках и на Стене. */
function QuickChatAvatar({ chat, peer }: { chat: QuickChat; peer?: QuickPeer }) {
  const avatar = <Identicon id={peer?.id || chat.id} avatarUrl={peer?.avatar_url || chat.avatar_url}
    preferAnimatedImage className="size-full object-cover" />;
  return peer
    ? <Aura active={!!peer.is_online} owner={peer} size={48} className="wyx-quick-aura">{avatar}</Aura>
    : avatar;
}

export function QuickChats({ chats, userId, selectedId, onSelect, onSearch, compact = false }: {
  chats: QuickChat[];
  userId?: string;
  selectedId?: string | null;
  onSelect: (id: string, title: string, kind?: string) => void;
  onSearch: () => void;
  compact?: boolean;
}) {
  const available = chats.filter((chat) => !["saved", "wall"].includes(chat.kind || ""));
  const rail = useRef<HTMLElement>(null);
  const restored = useRef<{ userId?: string; done: boolean }>({ userId, done: false });
  useLayoutEffect(() => {
    if (restored.current.userId !== userId) restored.current = { userId, done: false };
    if (!restored.current.done && available.length && rail.current) {
      rail.current.scrollTop = railScroll.get(userId ?? "") ?? 0;
      restored.current.done = true;
    }
  }, [userId, available.length]);
  return <nav ref={rail} onScroll={(event) => railScroll.set(userId ?? "", event.currentTarget.scrollTop)}
    className={cn("wyx-quick-chats", compact && "wyx-quick-chats-inline")} aria-label={t("Чаты")}>
    <button type="button" className="mint-lime wyx-quick-search" title={t("Поиск чатов")} aria-label={t("Поиск чатов")}
      onClick={onSearch}><Search size={20} /></button>
    {available.map((chat) => {
      const peer = chat.is_group || chat.kind === "channel"
        ? undefined
        : chat.participants?.find((profile) => profile.id !== userId);
      const name = chat.name || peer?.username || t("Чат");
      return <button key={chat.id} type="button" title={name} aria-label={name}
        aria-current={selectedId === chat.id ? "true" : undefined}
        onClick={() => onSelect(chat.id, name, chat.kind)}>
        <QuickChatAvatar chat={chat} peer={peer} />
        {!!chat.unread_count && chat.id !== selectedId && <span className="wyx-quick-unread"
          aria-label={t("Непрочитанные")}>{chat.unread_count > 99 ? "99+" : chat.unread_count}</span>}
      </button>;
    })}
  </nav>;
}

/** Вне вкладки чатов тот же компонент берёт последнюю копию списка из сессии. */
export function DesktopQuickChats() {
  const navigate = useNavigate();
  const me = readCache<Profile>("user")?.id;
  const [chats, setChats] = useState<QuickChat[]>(() => readCache<Chat[]>("chats") || []);

  useEffect(() => {
    let alive = true;
    let refreshTimer: number | undefined;
    if (me) startUserSocket(me);
    const fromCache = () => setChats(readCache<Chat[]>("chats") || []);
    const refresh = () => void api.getChats().then((fresh) => {
      if (!alive) return;
      setChats((old) => fresh.map((chat) => ({
        ...chat,
        unread_count: old.find((item) => item.id === chat.id)?.unread_count ?? 0,
      })));
    }).catch(() => {});
    fromCache();
    if (!readCache<Chat[]>("chats")?.length) refresh();
    const offSocket = onUserMessage((message) => {
      if (message?.data?.type === "presence") {
        const id = String(message.data.profile_id);
        const online = !!message.data.online;
        setChats((old) => updateQuickChatPresence(old, id, online));
      } else if (["new_message", "chat_request"].includes(message?.data?.type || "")) {
        window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(refresh, 200);
      }
    });
    window.addEventListener("hyax:chat-list", fromCache);
    window.addEventListener("hyax:sections", fromCache);
    return () => {
      alive = false;
      window.clearTimeout(refreshTimer);
      offSocket();
      window.removeEventListener("hyax:chat-list", fromCache);
      window.removeEventListener("hyax:sections", fromCache);
    };
  }, [me]);

  return <QuickChats chats={sortQuickChats(chats)} userId={me}
    onSearch={() => navigate("/chat", { state: { focusChatSearch: true } })}
    onSelect={(chatId, title, kind) => navigate("/chat", { state: { chatId, kind, title } })} />;
}
