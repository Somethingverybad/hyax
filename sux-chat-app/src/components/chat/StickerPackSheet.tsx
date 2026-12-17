import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Plus, Share2, Sticker as StickerIcon, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api, mediaUrl } from "@/api/client";
import AdultLock, { AdultBadge } from "@/components/AdultLock";
import CustomEmoji from "@/components/chat/CustomEmoji";
import StickerView from "@/components/chat/StickerView";
import { writeClipboard } from "@/lib/clipboard";
import { t, tn } from "@/lib/i18n";
import {
  OFFLINE_PACK_PROGRESS_EVENT,
  OPEN_PACK_EVENT,
  PACKS_UPDATED_EVENT,
  REQUEST_NEARBY_PACK_EVENT,
  cachePackFromServer,
  checkOfflinePackCompleteness,
  getOfflinePack,
  isPackSavedForCurrentUser,
  savePackForCurrentUser,
  unsavePackForCurrentUser,
  type OfflinePackRecord,
  type OpenPackPreviewDetail,
} from "@/lib/offlinePacks";
import { readCache } from "@/lib/session-cache";
import { stickerPackLink } from "@/lib/share";
import { cn } from "@/lib/utils";
import { useMint } from "@/themes/mint";

/**
 * Единая шторка предпросмотра набора стикеров или кастомных эмодзи поверх любого чата
 * (как обычного, так и офлайн «Чатов рядом»). Открывается по тапу на стикер или свой эмодзи
 * без ухода из открытой переписки и позволяет сразу добавить набор себе.
 */
export default function StickerPackSheet() {
  const mint = useMint();
  const [openReq, setOpenReq] = useState<OpenPackPreviewDetail | null>(null);
  const [pack, setPack] = useState<OfflinePackRecord | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [p2pProgress, setP2pProgress] = useState<{ loaded: number; total: number } | null>(null);

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenPackPreviewDetail>).detail;
      if (!detail?.packId) return;
      setP2pProgress(null);
      setPack(undefined);
      setOpenReq(detail);
    };
    window.addEventListener(OPEN_PACK_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PACK_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!openReq?.packId) return;
    const packId = openReq.packId;
    let alive = true;

    const refreshLocal = async () => {
      const cached = await getOfflinePack(packId);
      if (!alive) return cached;
      if (cached) {
        setPack(cached);
        const comp = await checkOfflinePackCompleteness(packId, cached.stickers_count);
        if (!alive) return cached;
        if (!comp.complete && cached.items.length > 0) {
          setP2pProgress({ loaded: comp.haveItemIds.length, total: cached.items.length });
        } else {
          setP2pProgress(null);
        }
      }
      return cached;
    };

    void (async () => {
      const local = await refreshLocal();
      if (!alive) return;

      const online = typeof navigator === "undefined" || navigator.onLine !== false;
      const hasToken = typeof localStorage !== "undefined" && !!localStorage.getItem("access_token");

      if (online && hasToken) {
        try {
          const [serverPack, serverItems] = await Promise.all([
            api.getStickerPack(packId),
            api.getStickers(packId).catch(() => []),
          ]);
          if (!alive) return;
          const savedRecord = await cachePackFromServer(serverPack, serverItems || []);
          if (alive) {
            setPack(savedRecord);
            setP2pProgress(null);
          }
          return;
        } catch {
          // Если сервер недоступен или пак передан по P2P офлайн — используем локальный кэш и запрашиваем P2P
        }
      }

      const comp = await checkOfflinePackCompleteness(packId);
      if (!alive) return;
      if (!comp.complete) {
        window.dispatchEvent(
          new CustomEvent(REQUEST_NEARBY_PACK_EVENT, {
            detail: { packId, kind: local?.kind || openReq.kind || "sticker" },
          }),
        );
      }
      if (!local) {
        setPack(null);
      }
    })();

    const onProgress = (ev: Event) => {
      const d = (ev as CustomEvent<{ packId: string; loaded?: number; total?: number }>).detail;
      if (d?.packId !== packId) return;
      void refreshLocal();
    };
    const onPacksUpdated = () => {
      void refreshLocal();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpenReq(null);
    };

    window.addEventListener(OFFLINE_PACK_PROGRESS_EVENT, onProgress);
    window.addEventListener(PACKS_UPDATED_EVENT, onPacksUpdated);
    window.addEventListener("keydown", onKey);
    return () => {
      alive = false;
      window.removeEventListener(OFFLINE_PACK_PROGRESS_EVENT, onProgress);
      window.removeEventListener(PACKS_UPDATED_EVENT, onPacksUpdated);
      window.removeEventListener("keydown", onKey);
    };
  }, [openReq]);

  if (!openReq) return null;

  const close = () => setOpenReq(null);
  const emojiPack = (pack?.kind || openReq.kind) === "emoji";
  const meId = readCache<{ id?: string }>("user")?.id;
  const mine = !!pack?.authorId && !!meId && pack.authorId === meId;
  const isSaved = isPackSavedForCurrentUser(pack);
  const items = pack?.items || [];
  const count = pack?.stickers_count || items.length;

  const handleToggleSave = async () => {
    if (!openReq.packId || busy) return;
    setBusy(true);
    try {
      if (isSaved) {
        await unsavePackForCurrentUser(openReq.packId);
        const refreshed = await getOfflinePack(openReq.packId);
        if (refreshed) setPack(refreshed);
        toast.success(t("Убрано из моих"));
      } else {
        const saved = await savePackForCurrentUser(openReq.packId, {
          kind: emojiPack ? "emoji" : "sticker",
          name: pack?.name || openReq.fallbackName || t("Набор"),
          items: pack?.items,
        });
        if (saved) setPack(saved);
        toast.success(
          emojiPack
            ? t("Набор добавлен — он появился в панели эмодзи")
            : t("Набор добавлен — он появился в панели стикеров"),
        );
      }
    } catch (err: any) {
      toast.error(err?.message || t("Не получилось"));
    } finally {
      setBusy(false);
    }
  };

  const handleShare = async () => {
    if (!openReq.packId) return;
    try {
      await writeClipboard(stickerPackLink(openReq.packId));
      toast.success(t("Ссылка скопирована"));
    } catch {
      toast.error(t("Не удалось скопировать"));
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={close}
    >
      <div
        className={cn(
          "w-full sm:max-w-lg max-h-[82vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card text-foreground shadow-2xl overflow-hidden pad-safe-bottom",
          mint && "mint-sheet",
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Шапка набора */}
        <div className="px-4 pt-4 pb-3 border-b border-border/60 flex items-center gap-3.5 shrink-0">
          <div className="w-14 h-14 rounded-xl bg-surface-3 flex items-center justify-center shrink-0 overflow-hidden">
            {items[0] ? (
              emojiPack ? (
                <CustomEmoji
                  url={items[0].file_url}
                  alt=""
                  repaint={items[0].repaint}
                  className="inline-block w-10 h-10 object-contain"
                />
              ) : (
                <StickerView
                  url={mediaUrl(items[0].file_url)}
                  alt=""
                  className="w-11 h-11 object-contain"
                />
              )
            ) : (
              <StickerIcon className="w-6 h-6 text-primary" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <p className="text-[17px] font-semibold leading-snug truncate">
              {pack?.name || openReq.fallbackName || (emojiPack ? t("Набор эмодзи") : t("Стикерпак"))}
              {pack?.is_adult && <AdultBadge />}
            </p>
            <p className="text-xs text-subtle truncate mt-0.5">
              {pack?.authorName ? `${t("Автор: {name}", { name: pack.authorName })} · ` : ""}
              {count > 0
                ? emojiPack
                  ? tn(count, "{n} эмодзи", "{n} эмодзи", "{n} эмодзи")
                  : tn(count, "{n} стикер", "{n} стикера", "{n} стикеров")
                : pack === undefined
                  ? t("Загрузка…")
                  : t("Набор загружается…")}
              {p2pProgress && p2pProgress.loaded < p2pProgress.total
                ? ` · ${p2pProgress.loaded}/${p2pProgress.total}`
                : ""}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleShare()}
            className="w-9 h-9 rounded-full hover:bg-surface-3 flex items-center justify-center text-subtle hover:text-foreground shrink-0"
            aria-label={t("Поделиться")}
            title={t("Поделиться")}
          >
            <Share2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={close}
            className="w-9 h-9 rounded-full hover:bg-surface-3 flex items-center justify-center text-subtle hover:text-foreground shrink-0"
            aria-label={t("Закрыть")}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Сетка элементов набора */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 overscroll-contain">
          {pack === undefined ? (
            <p className="py-12 text-center text-small text-subtle">{t("Загрузка…")}</p>
          ) : pack?.adult_locked ? (
            <AdultLock />
          ) : items.length === 0 ? (
            <p className="py-12 text-center text-small text-subtle">
              {typeof navigator !== "undefined" && navigator.onLine === false
                ? t("Ожидаем передачу набора от собеседника поблизости…")
                : t("Пак не найден или приватный")}
            </p>
          ) : (
            <div
              className={cn(
                "grid gap-2",
                emojiPack ? "grid-cols-6 sm:grid-cols-8" : "grid-cols-4 sm:grid-cols-5",
              )}
            >
              {items.map((s) => (
                <div
                  key={s.id}
                  className={cn(
                    "aspect-square rounded-xl flex items-center justify-center overflow-hidden",
                    emojiPack ? "p-1.5 bg-surface-2/60" : "p-1.5 bg-surface-2",
                  )}
                >
                  {emojiPack ? (
                    <CustomEmoji
                      url={s.file_url}
                      alt={s.emoji || ""}
                      repaint={s.repaint}
                      className="inline-block w-full h-full object-contain"
                    />
                  ) : (
                    <StickerView
                      url={mediaUrl(s.file_url)}
                      alt={s.emoji || ""}
                      className="w-full h-full object-contain"
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Нижняя панель с кнопкой «Добавить набор» */}
        {!pack?.adult_locked && (pack !== null || !!openReq.fallbackName) && (
          <div className="px-4 pt-2.5 pb-3 border-t border-border/60 shrink-0">
            {mine ? (
              <div className="h-10 rounded-xl bg-surface-2 flex items-center justify-center gap-1.5 text-small text-subtle">
                <Check className="w-4 h-4 text-primary" />
                <span>{t("Это твой пак — он уже у тебя")}</span>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy || (pack === null && items.length === 0)}
                onClick={() => void handleToggleSave()}
                className={cn(
                  "w-full h-11 rounded-xl font-semibold text-small flex items-center justify-center gap-2 transition-opacity active:opacity-90 disabled:opacity-50",
                  isSaved
                    ? "bg-surface-3 text-foreground hover:bg-surface-4"
                    : "bg-primary text-primary-foreground",
                )}
              >
                {isSaved ? (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>{t("Убрать из моих")}</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>{t("Добавить набор")}</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
