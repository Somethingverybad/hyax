import { t, getLang } from "@/lib/i18n";
import { writeClipboard } from "@/lib/clipboard";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { MessageSquare, Share2, ArrowLeft, Copy, ChevronRight, LayoutGrid } from "lucide-react";
import { useSwipeBack } from "@/hooks/use-swipe-back";
import { openMiniApp } from "@/lib/miniapp";
import { toast } from "sonner";
import Identicon from "@/components/Identicon";
import AvatarZoom from "@/components/AvatarZoom";
import SavedGallery, { SavedTile, pluralPhotos } from "@/components/SavedGallery";
import { api, mediaUrl, type SavedImage } from "@/api/client";
import { shareProfile, LINK_ORIGIN } from "@/lib/share";

/**
 * Карточка по ссылке «Поделиться профилем» — https://huyax.e-tree.su/u/<ник>.
 * Это единственный способ найти человека: поиска по людям в приложении нет.
 * Показывает то же, что UserProfileModal из чата: аватар, ник, статус (первая
 * строка bio), «О себе», сохранёнки и информацию. В установленном
 * приложении ссылка открывается здесь же (universal link), в браузере — та
 * же страница плюс ссылка на установку. Без сессии уводим на вход и
 * возвращаемся сюда через ?next=.
 */
const LOCALE = { ru: "ru-RU", en: "en-US", ko: "ko-KR" } as const;

type Card = { id: string; username: string; avatar_url?: string | null; cover_url?: string | null; bio?: string | null; is_bot?: boolean; created_at?: string | null; webapp_url?: string; webapp_title?: string };

const PublicProfile = () => {
  const { username = "" } = useParams();
  const navigate = useNavigate();
  const goBack = useCallback(() => navigate(-1), [navigate]);
  useSwipeBack(goBack);
  // ?app — ссылка на мини-приложение (https://wyx.su/u/<бот>?app): открыть его сразу.
  const { search } = useLocation();
  const wantApp = new URLSearchParams(search).has("app");
  const [card, setCard] = useState<Card | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ count: number; items: SavedImage[] } | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);

  useEffect(() => {
    if (!localStorage.getItem("access_token")) {
      navigate(`/auth?next=${encodeURIComponent(`/u/${username}${search}`)}`, { replace: true });
      return;
    }
    let alive = true;
    (async () => {
      try {
        const [p, my] = await Promise.all([api.getProfileByUsername(username), api.getProfile().catch(() => null)]);
        if (!alive) return;
        setCard(p as Card);
        setMe(my?.id || null);
        setState("ok");
        const c = p as Card;
        if (wantApp && c.is_bot && c.webapp_url) void openMiniApp({ botId: c.id, botName: c.username });
        api.listSavedImages(p.id, 5).then((d) => alive && setSaved(d)).catch(() => alive && setSaved({ count: 0, items: [] }));
      } catch (e: any) {
        if (!alive) return;
        setState(e?.message === "not_found" ? "missing" : "error");
      }
    })();
    return () => { alive = false; };
  }, [username, navigate]);

  const write = async () => {
    if (!card || busy) return;
    setBusy(true);
    try {
      let chatId: string;
      if (card.is_bot) {
        // Бот: «Начать» — личка и команда /start; без этого бот писать не может.
        chatId = (await api.startBot(card.id)).chat_id;
      } else {
        try {
          chatId = (await api.createDirectChat(card.id)).id;
        } catch (e: any) {
          if (e?.message === "exists" && e.chatId) chatId = e.chatId;
          else throw e;
        }
      }
      navigate("/chat", { replace: true, state: { chatId } });
    } catch (e: any) {
      toast.error(e?.message || t("Не удалось открыть чат"));
      setBusy(false);
    }
  };

  const share = async () => {
    if (!card) return;
    const r = await shareProfile(card.username);
    if (r === "copied") toast.success(t("Ссылка скопирована"));
    else if (r === "error") toast.error(t("Не удалось поделиться"));
  };

  const copy = async (value: string) => {
    try { await writeClipboard(value); toast.success(t("Скопировано")); }
    catch { toast.error(t("Не удалось скопировать")); }
  };

  const isMe = !!card && !!me && card.id === me;

  return (
    <div className="h-full bg-background text-foreground flex flex-col">
      <div className="sticky top-0 z-30 bg-background/95 backdrop-blur-sm pad-safe-top px-3 py-2 flex items-center gap-2 shrink-0">
        <button type="button" onClick={() => navigate("/chat", { replace: true })} className="w-10 h-10 rounded-md flex items-center justify-center bg-surface-2" aria-label={t("К чатам")}>
          <ArrowLeft className="w-5 h-5" />
        </button>
        <span className="text-body font-semibold">{t("Профиль")}</span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-[calc(var(--sab)+32px)]">
        {state === "loading" && <div className="mt-16 text-center text-subtle text-small">{t("Загрузка…")}</div>}
        {state === "missing" && (
          <div className="mt-16 text-center space-y-2">
            <p className="text-body font-semibold">{t("Такого пользователя нет")}</p>
            <p className="text-small text-subtle">{t("Ссылка устарела или ник изменился.")}</p>
          </div>
        )}
        {state === "error" && <div className="mt-16 text-center text-small text-subtle">{t("Не удалось загрузить профиль.")}</div>}

        {state === "ok" && card && (
          <div className="mt-4 space-y-5 max-w-md mx-auto">
            {/* Обложка — как в самом профиле; без неё карточка начинается с аватара. */}
            {card.cover_url && (
              <div className="-mx-4 h-32 bg-surface-3 overflow-hidden">
                <img src={mediaUrl(card.cover_url)} alt="" className="w-full h-full object-cover" />
              </div>
            )}
            <div className="flex items-center gap-5">
              <AvatarZoom url={card.avatar_url} name={card.username}>
                <Identicon id={card.id} avatarUrl={card.avatar_url || null} className="w-[104px] h-[104px] rounded-lg shrink-0" />
              </AvatarZoom>
              <div className="min-w-0">
                <h2 className="text-[24px] leading-tight font-semibold truncate">{card.username}</h2>
                <p className="mt-2 text-body text-subtle truncate">{card.bio ? card.bio.split("\n")[0] : t("Статус не указан")}</p>
                {card.is_bot && <span className="mt-1 inline-block text-caption text-subtle uppercase tracking-wide">{t("бот")}</span>}
              </div>
            </div>

            <div className="flex gap-3">
              {!isMe && (
                <button type="button" onClick={write} disabled={busy} className="flex-1 h-10 rounded-md bg-primary text-primary-foreground font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50">
                  <MessageSquare className="w-4 h-4" /> {busy ? t("Открываю…") : card.is_bot ? t("Начать") : t("Написать")}
                </button>
              )}
              {/* Мини-приложение бота — прямо со страницы бота. */}
              {card.is_bot && (card as { webapp_url?: string }).webapp_url && (
                <button type="button" onClick={() => void openMiniApp({ botId: card.id, botName: card.username })}
                  className="flex-1 h-10 rounded-md bg-surface-4 text-foreground font-medium flex items-center justify-center gap-2 active:opacity-90">
                  <LayoutGrid className="w-4 h-4" />{(card as { webapp_title?: string }).webapp_title || t("Приложение")}</button>
              )}
              <button type="button" onClick={share} className="flex-1 h-10 rounded-md bg-surface-4 text-foreground font-medium flex items-center justify-center gap-2 active:opacity-90">
                <Share2 className="w-4 h-4" />{t("Поделиться")}</button>
            </div>
            {isMe && <p className="text-caption text-subtle -mt-2">{t("Это ваш профиль — так его увидят те, кому вы отправите ссылку.")}</p>}

            <div className="border-t border-border" />

            {card.bio && (
              <div className="rounded-lg bg-surface-4 p-4">
                <p className="text-h2 mb-2">{t("О себе")}</p>
                <p className="text-body text-muted-foreground whitespace-pre-wrap break-words">{card.bio}</p>
              </div>
            )}

            {saved && saved.count > 0 && (
              <div className="rounded-lg bg-surface-4 p-4">
                <div className="flex items-center gap-2">
                  <span className="text-h2 flex-1">{t("Сохранёнки")}</span>
                  <span className="text-small text-subtle">{pluralPhotos(saved.count)}</span>
                </div>
                <div className="mt-3 grid grid-cols-5 gap-1.5">
                  {saved.items.map((it) => <SavedTile key={it.id} item={it} className="aspect-square w-full rounded-[8px] ring-1 ring-border" onClick={() => setGalleryOpen(true)} />)}
                </div>
                <button type="button" onClick={() => setGalleryOpen(true)} className="mt-3 -mb-4 -mx-4 px-4 h-11 w-[calc(100%+32px)] border-t border-border flex items-center text-body active:bg-surface-3">
                  <span className="flex-1 text-left">{t("Все сохранёнки")}</span>
                  <ChevronRight className="w-4 h-4 text-subtle" />
                </button>
              </div>
            )}

            <div className="rounded-lg bg-surface-4 p-4">
              <p className="text-h2 mb-2">{t("Информация")}</p>
              {[
                [t("Имя пользователя"), "@" + card.username],
                [t("ID пользователя"), card.id],
                ...(card.created_at ? [[t("Дата регистрации"), new Date(card.created_at).toLocaleDateString(LOCALE[getLang()] || "ru-RU")]] : []),
              ].map(([label, value]) => (
                <div key={label} className="flex items-center gap-3 h-9">
                  <span className="text-small text-subtle w-32 shrink-0">{label}</span>
                  <span className="text-small text-muted-foreground flex-1 min-w-0 truncate">{value}</span>
                  <button type="button" onClick={() => copy(value)} className="p-1.5 text-subtle active:text-foreground" aria-label={t("Скопировать: {label}", { label })}>
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Подсказка про приложение — только в браузере: в Electron это и есть
                приложение, а ссылка на сайт уводила окно на wyx.su без возврата
                (баг-репорт 85dfb855). */}
            {!Capacitor.isNativePlatform() && !(window as unknown as { electronAPI?: unknown }).electronAPI && (
              <p className="text-caption text-subtle text-center">
                {t("Удобнее в приложении —")}{" "}
                <a href={`${LINK_ORIGIN}/#download`} className="underline text-foreground">{t("скачать WYX")}</a>
              </p>
            )}
          </div>
        )}
      </div>

      {galleryOpen && card && (
        <SavedGallery profileId={card.id} own={isMe} title={isMe ? t("Мои сохранёнки") : t("Сохранёнки {name}", { name: card.username })} onClose={() => setGalleryOpen(false)} />
      )}
    </div>
  );
};

export default PublicProfile;
