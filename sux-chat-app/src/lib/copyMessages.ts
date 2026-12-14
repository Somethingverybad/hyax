import { isAudioFile, isImageFile, isVideoFile } from "@/components/chat/media";

export interface CopyableMessage {
  id: string;
  content?: string | null;
  file_url?: string | null;
  file_name?: string | null;
  download_only?: boolean;
  sticker?: { id: string; file_url?: string; emoji?: string } | null;
  voice_url?: string | null;
  voice_transcript?: string | null;
  transcript_status?: string;
  video_url?: string | null;
  sound?: { id: string; name?: string } | null;
  action?: { id: number; emoji?: string; verb?: string } | null;
  action_target?: { id: string; username: string } | null;
  album_id?: string | null;
  geo_lat?: number | null;
  geo_lng?: number | null;
  sender_id: string;
  sender?: { id: string; username?: string | null } | null;
  created_at: string;
  _sm?: { name?: string; mime?: string; k?: string } | null;
}

export interface FormatCopyOptions {
  myUserId?: string;
  myUsername?: string;
  peerUsername?: string;
  saved?: boolean;
  resolveActionText?: (m: CopyableMessage) => string;
}

const isGifAttachment = (fileName?: string | null, fileUrl?: string | null): boolean => {
  const cleanName = (fileName || "").toLowerCase().split("?")[0];
  const cleanUrl = (fileUrl || "").toLowerCase().split("?")[0];
  return cleanName.endsWith(".gif") || cleanUrl.endsWith(".gif");
};

function mediaParts(m: CopyableMessage, resolveActionText?: (m: CopyableMessage) => string): { tag: string | null; extraText: string; suppressContent?: boolean } {
  if (m.sticker) return { tag: "<sticker>", extraText: "" };
  if (m.video_url || m._sm?.k === "round") return { tag: "<video>", extraText: "" };
  if (m.voice_url || m._sm?.k === "voice") {
    const tr = m.transcript_status === "done" ? (m.voice_transcript || "").trim() : "";
    return { tag: "<voice>", extraText: tr };
  }
  if (m.sound) return { tag: "<sound>", extraText: "" };
  if (m.geo_lat != null && m.geo_lng != null) {
    return { tag: "<location>", extraText: "", suppressContent: true };
  }
  const hasFile = Boolean(m.file_url || m._sm);
  if (hasFile) {
    const fileName = m.file_name || m._sm?.name || "";
    const fileUrl = m.file_url || "";
    const mime = (m._sm?.mime || "").toLowerCase();
    if (isAudioFile(fileName, fileUrl) || mime.startsWith("audio/")) {
      return { tag: "<audio>", extraText: "" };
    }
    if (!m.download_only && (isImageFile(fileName, fileUrl) || mime.startsWith("image/"))) {
      const gif = isGifAttachment(fileName, fileUrl) || mime === "image/gif";
      return { tag: gif ? "<gif>" : "<photo>", extraText: "" };
    }
    if (!m.download_only && (isVideoFile(fileName, fileUrl) || mime.startsWith("video/"))) {
      return { tag: "<video>", extraText: "" };
    }
    return { tag: "<file>", extraText: "" };
  }
  if (m.action) {
    const text = resolveActionText?.(m)?.trim() || m.content?.trim() || "<action>";
    return { tag: null, extraText: text, suppressContent: true };
  }
  return { tag: null, extraText: "" };
}

function resolveSender(m: CopyableMessage, opts: FormatCopyOptions): string {
  const fromMsg = m.sender?.username?.trim();
  if (fromMsg) return fromMsg;
  if (opts.myUserId && m.sender_id === opts.myUserId) return opts.myUsername?.trim() || "";
  return opts.peerUsername?.trim() || "";
}

/** Форматирует выбранные сообщения в чистый текст: медиа → `<photo>`/`<video>`/`<sticker>` без URL. */
export function formatMessagesForCopy(messages: CopyableMessage[], opts: FormatCopyOptions = {}): string {
  if (!messages.length) return "";
  const ordered = [...messages].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

  // Схлопываем сообщения одного альбома в общий блок.
  const groups: CopyableMessage[][] = [];
  const albumMap = new Map<string, CopyableMessage[]>();
  for (const m of ordered) {
    const aid = m.album_id?.trim();
    if (aid) {
      let bucket = albumMap.get(aid);
      if (!bucket) {
        bucket = [];
        albumMap.set(aid, bucket);
        groups.push(bucket);
      }
      bucket.push(m);
    } else {
      groups.push([m]);
    }
  }

  const blocks: { sender: string; body: string }[] = [];
  for (const group of groups) {
    const tags: string[] = [];
    const texts: string[] = [];
    for (const m of group) {
      const { tag, extraText, suppressContent } = mediaParts(m, opts.resolveActionText);
      if (tag) tags.push(tag);
      if (extraText) texts.push(extraText);
      if (!suppressContent) {
        const c = m.content?.trim();
        if (c) texts.push(c);
      }
    }
    const tagsLine = tags.join(" ");
    const textPart = texts.join("\n").trim();
    let body = "";
    if (tagsLine && textPart) {
      body = textPart.includes("\n") ? `${tagsLine}\n${textPart}` : `${tagsLine} ${textPart}`;
    } else {
      body = tagsLine || textPart;
    }
    if (!body) continue;
    blocks.push({ sender: resolveSender(group[0], opts), body });
  }

  if (!blocks.length) return "";
  if (blocks.length === 1) return blocks[0].body;

  const uniqueSenders = new Set(blocks.map((b) => b.sender).filter(Boolean));
  if (uniqueSenders.size > 1 && !opts.saved) {
    return blocks
      .map((b) => {
        if (!b.sender) return b.body;
        return b.body.includes("\n") ? `${b.sender}:\n${b.body}` : `${b.sender}: ${b.body}`;
      })
      .join("\n\n");
  }

  const hasMultiline = blocks.some((b) => b.body.includes("\n"));
  return blocks.map((b) => b.body).join(hasMultiline ? "\n\n" : "\n");
}
