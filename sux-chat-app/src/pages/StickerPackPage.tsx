import { t, tn } from "@/lib/i18n";
import { writeClipboard } from "@/lib/clipboard";
import { confirmDialog } from "@/lib/confirm";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Sticker as StickerIcon, Share2, Check, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import ScreenHeader from "@/components/ScreenHeader";
import { api, mediaUrl, type StickerPackInfo } from "@/api/client";
import { stickerPackLink } from "@/lib/share";
import AdultLock, { AdultBadge } from "@/components/AdultLock";
import StickerView from "@/components/chat/StickerView";
import CustomEmoji from "@/components/chat/CustomEmoji";
import { cn } from "@/lib/utils";
import { readCache } from "@/lib/session-cache";
import {
  cachePackFromServer,
  removeDeletedPackFromOfflineCache,
  savePackForCurrentUser,
  unsavePackForCurrentUser,
} from "@/lib/offlinePacks";
import { invalidateCustomEmojiIndex, invalidateStickerIndex } from "@/lib/stickerIndex";

/**
 * Стикерпак по ссылке /stp/<id> — как /sp/<id> для звуков. Сетка стикеров
 * для просмотра и кнопка «Добавить»: после неё пак появляется в панели
 * стикеров. До этого экрана пак можно было получить только по id через
 * «share_code», а маршрута в приложении не было — ссылка из студии вела в 404.
 */
const StickerPackPage = () => {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [pack, setPack] = useState<StickerPackInfo | null | undefined>(undefined);
  const emojiPack = pack?.kind === "emoji";
  const [stickers, setStickers] = useState<{ id: string; file_url: string; emoji?: string | null; repaint?: boolean }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.getStickerPack(id),
      api.getStickers(id).catch(() => []),
    ]).then(([p, l]) => {
      if (!alive) return;
      setPack(p);
      setStickers(l || []);
      void cachePackFromServer(p, l || []);
    }).catch(() => {
      if (alive) setPack(null);
    });
    return () => { alive = false; };
  }, [id]);

  const act = async () => {
    if (!pack || busy) return;
    setBusy(true);
    try {
      if (pack.is_saved) {
        await unsavePackForCurrentUser(pack.id);
        toast.success(t("Пак убран"));
      } else {
        await savePackForCurrentUser(pack.id, { kind: pack.kind === "emoji" ? "emoji" : "sticker", name: pack.name });
        toast.success(pack.kind === "emoji" ? t("Набор добавлен — он появится в панели эмодзи") : t("Пак добавлен — он появится в панели стикеров"));
      }
      setPack({ ...pack, is_saved: !pack.is_saved });
      // Подсказки своих эмодзи и стикеров по макросу — с новым набором.
      invalidateCustomEmojiIndex(); invalidateStickerIndex();
    } catch (e: any) {
      toast.error(e?.message || t("Не получилось"));
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    try { await writeClipboard(stickerPackLink(id)); toast.success(t("Ссылка скопирована")); }
    catch { toast.error(t("Не удалось скопировать")); }
  };

  const mine = !!pack && !!pack.author && pack.author.id === readCache<{ id?: string }>("user")?.id;

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader
        title={pack?.kind === "emoji" ? t("Набор эмодзи") : t("Стикерпак")}
        onBack={() => (window.history.length > 1 ? navigate(-1) : navigate("/chat", { replace: true }))}
        right={
          <button type="button" onClick={share} className="w-10 h-10 flex items-center justify-center text-subtle active:opacity-60" aria-label={t("Поделиться")}>
            <Share2 className="w-5 h-5" />
          </button>
        }
      />
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {pack === undefined ? (
          <p className="py-10 text-center text-small text-subtle">{t("Загрузка…")}</p>
        ) : pack === null ? (
          <p className="py-10 text-center text-small text-subtle">{t("Пак не найден или приватный")}</p>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <span className="w-16 h-16 rounded-lg bg-surface-3 flex items-center justify-center shrink-0 overflow-hidden">
                {stickers[0]
                  // Обложка — первым стикером любого формата (.tgs картинкой не показать).
                  ? emojiPack
                    ? <CustomEmoji url={stickers[0].file_url} alt="" repaint={stickers[0].repaint} className="inline-block w-12 h-12 object-contain" />
                    : <StickerView url={mediaUrl(stickers[0].file_url)} alt="" className="w-12 h-12 object-contain" />
                  : <StickerIcon className="w-7 h-7 text-primary" />}
              </span>
              <div className="min-w-0">
                <p className="text-[22px] leading-tight font-semibold truncate">{pack.name}{pack.is_adult && <AdultBadge />}</p>
                <p className="mt-1 text-small text-subtle truncate">
                  {pack.author?.username ? t("Автор: {name}", { name: pack.author.username }) : t("Без автора")} · {(pack.kind === "emoji" ? tn(pack.stickers_count, "{n} эмодзи", "{n} эмодзи", "{n} эмодзи") : tn(pack.stickers_count, "{n} стикер", "{n} стикера", "{n} стикеров"))}
                </p>
              </div>
            </div>

            {pack.adult_locked && <AdultLock />}

            {!mine && !pack.adult_locked && (
              <button
                type="button"
                onClick={act}
                disabled={busy}
                className={`w-full h-11 rounded-md font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50 ${pack.is_saved ? "bg-surface-4 text-foreground" : "bg-primary text-primary-foreground"}`}
              >
                {pack.is_saved ? <><Trash2 className="w-4 h-4" /> {t("Убрать из моих")}</> : <><Plus className="w-4 h-4" /> {t("Добавить себе")}</>}
              </button>
            )}
            {mine && (
              <div className="space-y-2">
                <p className="px-1 text-small text-subtle flex items-center gap-1.5"><Check className="w-4 h-4 text-primary" /> {t("Это твой пак — он уже у тебя")}</p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (!(await confirmDialog(t("Удалить набор «{name}» у всех, кто его сохранил? Это необратимо.", { name: pack.name })))) return;
                    setBusy(true);
                    try {
                      await api.deleteStickerPack(pack.id);
                      await removeDeletedPackFromOfflineCache(pack.id);
                      toast.success(t("Набор удалён"));
                      navigate("/profile/stickerpacks", { replace: true });
                    }
                    catch (e: any) { toast.error(e?.message || t("Не получилось")); }
                    finally { setBusy(false); }
                  }}
                  className="w-full h-11 rounded-md bg-surface-4 text-destructive font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" /> {t("Удалить набор")}
                </button>
              </div>
            )}

            {!pack.adult_locked && <div className={cn("ui-card rounded-lg bg-surface-2 border border-border p-3 grid gap-2", emojiPack ? "grid-cols-6 sm:grid-cols-8" : "grid-cols-4")}>
              {stickers.map((s) => (
                <div key={s.id} className={cn("aspect-square rounded-md flex items-center justify-center overflow-hidden", emojiPack ? "p-1" : "bg-surface-3")}>
                  {/* Через StickerView, а не <img>: анимированные стикеры Telegram
                      (.tgs — Lottie) картинкой не показываются вовсе. Эмодзи — с
                      перекраской одноцветных значков в цвет текста. */}
                  {emojiPack
                    ? <CustomEmoji url={s.file_url} alt={s.emoji || ""} repaint={s.repaint} className="inline-block w-full h-full object-contain" />
                    : <StickerView url={mediaUrl(s.file_url)} alt={s.emoji || ""} className="w-full h-full object-contain" />}
                </div>
              ))}
              {stickers.length === 0 && <p className={cn("py-6 text-center text-small text-subtle", emojiPack ? "col-span-6 sm:col-span-8" : "col-span-4")}>{emojiPack ? t("Эмодзи ещё грузятся") : t("Стикеры ещё грузятся")}</p>}
            </div>}
          </>
        )}
      </div>
    </div>
  );
};

export default StickerPackPage;
