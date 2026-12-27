import { signedIn } from "@/lib/signedIn";
import { Capacitor } from "@capacitor/core";
import { writeClipboard } from "@/lib/clipboard";
import { App } from "@capacitor/app";
import { APP_VERSION, APP_BUILD } from "@/lib/appVersion";
import { canChooseOtaChannel, otaApplyNow, otaCheck, otaCheckNow, otaEnabled, otaInfo, otaPending, otaReadTestChannel, otaTestChannel, setOtaTestChannel } from "@/lib/ota";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, mediaUrl, type NotificationSoundInfo } from "@/api/client";
import { onUserMessage } from "@/lib/userSocket";
import { animVideo, isAnimatedFile } from "@/lib/animMedia";
import LoopVideo from "@/components/LoopVideo";
import { readCache, writeCache } from "@/lib/session-cache";
import { hasPremiumProfile, logoutAccount, openAccountSwitcher, switchAccount, useAccounts } from "@/lib/accounts";
import Identicon from "@/components/Identicon";
import { applyServerSettings } from "@/lib/settings";
import { getLang, setLang, applyProfileLang, LANGS, LANG_NAMES, useT } from "@/lib/i18n";
import { Globe, Wand2, LayoutGrid, Cloud, CloudDownload, Radio } from "lucide-react";
import { MINI_APPS_ON } from "@/lib/miniapp";
import { ReactionGlyph, useQuickReaction } from "@/components/chat/Reactions";
import BottomNav from "@/components/BottomNav";
import { toast } from "sonner";
import { shareProfile, profileLink } from "@/lib/share";
import ShareToChat from "@/components/ShareToChat";
import { useTheme } from "@/lib/theme";
import { checkForUpdate, startUpdate, describeUpdateError, updatesViaPlay, PLAY_URL } from "@/lib/updateCheck";
import UpdateBanner from "@/components/UpdateBanner";
import {
  applyDesktopUpdate,
  clearDismissedUpdateVersion,
  downloadDesktopUpdate,
  hasDesktopUpdater,
  triggerDesktopUpdateCheck,
  useDesktopUpdaterState,
} from "@/lib/desktopUpdater";
import { clearAppCache } from "@/lib/cacheReset";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { getMicSettings } from "@/lib/micSettings";
import { Aura, DEFAULT_AURA } from "@/components/Aura";
import { FadeImg } from "@/components/LoadingSkeleton";
import ImageCropper from "@/components/ImageCropper";

// Русские подписи — ключи словаря; переводятся в месте показа.
const SAVED_ACCESS: Record<string, string> = { all: "все", selected: "избранные", none: "только вы" };
import {
  Camera, LogOut, Share2, Copy, Pencil, Images, Bell, Lock, Palette, AtSign, Tag, AlignLeft, Trash2,
  RefreshCw, Bug, CircleHelp, PawPrint, Eraser, Check, UserPlus,
  Sticker, Activity, Flame, Lightbulb, Sparkles, Mic, Heart, Mail,
} from "lucide-react";
import { useMailPrefs } from "@/lib/wyxMail";
import Vibometer from "@/components/Vibometer";
import PetCard from "@/components/pets/PetCard";
import { useMint, MintIcon } from "@/themes/mint";
import { useIsMobile } from "@/hooks/use-mobile";
import { useGlassHeight } from "@/themes/mint/glass";
import SavedGallery, { pluralPhotos } from "@/components/SavedGallery";
import "./ProfilePremiumTeaser.css";
import PzdCoin from "@/components/PzdCoin";
import { canSeePurchases } from "@/lib/device";

export interface Profile {
  id: string;
  username: string;
  avatar_url?: string | null;
  cover_url?: string | null;
  bio?: string | null;
  status?: string;
  push_preview?: boolean;
  notify_silent?: boolean;
  /** Пуш, когда собеседник написал на Стене (chat/wall_notify.py). */
  notify_wall?: boolean;
  notify_pet?: boolean;
  rov_enabled?: boolean;
  notify_sound?: NotificationSoundInfo | null;
  /** Звук входящего звонка: "" — стандартный, "classic", "sound:<id>" (lib/ringtone.ts). */
  ringtone?: string;
  /** Статус «Скрыт» (Конфиденциальность). */
  hide_online?: boolean;
  /** Кто видит сохранёнки: all | selected | none. */
  saved_visibility?: "all" | "selected" | "none";
  /** Видит админские разделы (мониторинг) — приходит только в своём профиле. */
  is_admin?: boolean;
  is_premium?: boolean;
  premium_until?: string | null;
  premium_lifetime?: boolean;
  allow_adult?: boolean;
  aura_color?: string | null;
  aura_text?: string | null;
}

/**
 * Профиль: обложка с аватаром, карточка имени и списки настроек.
 *
 * Разложено по макету редизайна: сам экран только показывает, а правки текста
 * уехали на «Редактировать» (/profile/edit), тумблеры — в «Уведомления».
 * Картинки (аватар и обложка) меняются прямо здесь, как на макете.
 *
 * Никнейм — это Profile.username, отображаемое имя в чатах. Логин при этом
 * не меняется: он живёт отдельно и используется только для входа.
 */
const OTA_TEST_ALLOWLIST = new Set(["eviltree", "knopech", "cerffy831"]);
const IS_IOS = typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
const PROFILE_OTA_GAP = 2 * 60 * 1000;
let lastProfileOtaCheck = 0;

const ProfilePage = () => {
  const t = useT();
  const navigate = useNavigate();
  const quick = useQuickReaction();
  const theme = useTheme();
  const { accounts, activeId, hasPremium, canAdd } = useAccounts();
  // Стартуем из кеша сессии — экран рисуется сразу, сеть обновит фоном.
  const cached = readCache<Profile>("user");
  const [profile, setProfile] = useState<Profile | null>(cached);
  const [uploading, setUploading] = useState<"avatar" | "cover" | null>(null);
  const avatarRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  // Выбранная, но ещё не кадрированная картинка: пока она здесь, открыт кадратор.
  // kind решает форму рамки и куда уйдёт результат.
  const [cropping, setCropping] = useState<{ file: File; kind: "avatar" | "cover" } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const p = await api.getCurrentUser();
        setProfile(p);
        writeCache("user", p);
        applyServerSettings(p);
        applyProfileLang(p);
      } catch {
        // Сеть подвела — остаёмся с кэшем; на вход только без токена (lib/signedIn).
        if (!signedIn()) navigate("/auth", { replace: true });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickImage = (kind: "avatar" | "cover", file: File | null) => {
    const input = kind === "avatar" ? avatarRef.current : coverRef.current;
    if (input) input.value = "";
    if (!file) return;
    // GIF и видео обрезать картинкой нельзя — сервер сам сделает квадрат и mp4 до 5 с.
    if (kind === "avatar" && isAnimatedFile(file)) { void changeAvatar(file); return; }
    setCropping({ file, kind });
  };

  const changeAvatar = async (file: File | null) => {
    if (!file) return;
    setCropping(null);
    setUploading("avatar");
    try {
      const res = await api.uploadAvatar(file);
      setProfile((p) => {
        if (!p) return p;
        const next = { ...p, avatar_url: res.avatar_url };
        writeCache("user", next);
        return next;
      });
      toast.success(t("Аватар обновлён"));
    } catch (e: any) {
      toast.error(e?.message || t("Не удалось загрузить аватар"));
    } finally {
      setUploading(null);
    }
  };

  const changeCover = async (file: File | null) => {
    if (!file) return;
    setCropping(null);
    setUploading("cover");
    try {
      const res = await api.uploadCover(file);
      setProfile((p) => {
        if (!p) return p;
        const next = { ...p, cover_url: res.cover_url };
        writeCache("user", next);
        return next;
      });
      toast.success(t("Обложка обновлена"));
    } catch (e: any) {
      toast.error(e?.message || t("Не удалось загрузить обложку"));
    } finally {
      setUploading(null);
    }
  };

  const removeCover = async () => {
    try {
      await api.removeCover();
      setProfile((p) => {
        if (!p) return p;
        const next = { ...p, cover_url: null };
        writeCache("user", next);
        return next;
      });
    } catch (e: any) {
      toast.error(e?.message || t("Не удалось убрать обложку"));
    }
  };

  const logout = async () => {
    const res = await logoutAccount();
    if (res.switchedTo) {
      toast(t("Переключено на {name}", { name: res.switchedTo.username }));
    } else {
      navigate("/auth", { replace: true });
    }
  };

  const copy = async (value: string, failMsg: string) => {
    try {
      await writeClipboard(value);
      toast.success(t("Скопировано"));
    } catch {
      toast.error(failMsg);
    }
  };

  // Нативный номер сборки (versionCode / CFBundleVersion): на Android совпадает
  // с APP_BUILD, на iOS — свой счётчик TestFlight.
  const [nativeBuild, setNativeBuild] = useState<string | null>(null);
  // Веб-часть пришла по воздуху (lib/ota.ts) — новее той, что в сборке.
  const [viaOta, setViaOta] = useState(false);
  // Скачан новый интерфейс, ещё не применён — «Обновить сейчас».
  const [otaReady, setOtaReady] = useState(false);
  const [otaApplying, setOtaApplying] = useState(false);
  const [otaTest, setOtaTest] = useState(otaTestChannel);
  const [otaChecking, setOtaChecking] = useState(false);
  const otaCheckingRef = useRef(false);
  const chooseOtaChannel = canChooseOtaChannel() && (
    Boolean(profile?.is_admin) || OTA_TEST_ALLOWLIST.has((profile?.username || "").toLowerCase())
  );
  const checkBuild = async (nextChannel?: boolean) => {
    if (otaCheckingRef.current || checking) return;
    if (!otaEnabled() && !window.electronAPI) {
      await checkUpdates();
      return;
    }
    otaCheckingRef.current = true;
    setOtaChecking(true);
    try {
      const result = typeof nextChannel === "boolean" ? await setOtaTestChannel(nextChannel) : await otaCheckNow();
      setOtaTest(result.test);
      setOtaReady(result.pending);
      if (!result.ok) toast.error(t("Не удалось проверить обновления"));
      else if (result.pending) toast.success(t("Обновление скачано. Можно установить сейчас"));
      else if (result.needsDesktopUpdate) toast(t("Доступно обновление. Перезапустите приложение, чтобы начать загрузку"));
      else toast.success(t("Установлена последняя версия"));
    } catch {
      toast.error(t("Не удалось проверить обновления"));
    } finally {
      otaCheckingRef.current = false;
      setOtaChecking(false);
    }
  };
  useEffect(() => {
    const check = () => void otaPending().then(setOtaReady);
    check();
    // Зашли в настройки — проверяем обновление, но не чаще раза в 2 минуты,
    // чтобы частые возвраты из «Питомцев» и подэкранов не дёргали нативный мост.
    const now = Date.now();
    if (now - lastProfileOtaCheck >= PROFILE_OTA_GAP) {
      lastProfileOtaCheck = now;
      void otaCheck(true).then(check).catch(() => {});
    }
    window.addEventListener("hyax:ota-pending", check);
    // Компьютер скачивает в main-процессе — спрашиваем время от времени.
    const t = window.setInterval(check, 60 * 1000);
    return () => { window.removeEventListener("hyax:ota-pending", check); window.clearInterval(t); };
  }, []);
  useEffect(() => {
    // «По воздуху» — и на компьютере (electron/ota.cjs), не только на телефоне.
    void otaInfo().then((i) => {
      setViaOta(!!i?.ota);
      if (i?.native && Capacitor.isNativePlatform()) setNativeBuild(i.native);
    });
    void otaReadTestChannel().then(setOtaTest);
    if (!Capacitor.isNativePlatform() || otaEnabled()) return;
    App.getInfo().then((i) => setNativeBuild(i.build)).catch(() => {});
  }, []);
  const platformLabel = Capacitor.getPlatform() === "ios" ? "iOS" : "Android";

  // Сохранёнки: на экране только счётчик, сама сетка — в галерее.
  const [saved, setSaved] = useState<{ count: number } | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  // «Поделиться профилем»: сперва предлагаем отправить внутри хуякса, а уже
  // потом системное окно — раньше был только выход наружу.
  const [shareOpen, setShareOpen] = useState(false);
  const loadSaved = () =>
    api.listSavedImages(undefined, 1).then((r) => setSaved({ count: r.count })).catch(() => setSaved({ count: 0 }));
  useEffect(() => { void loadSaved(); }, []);

  // Проверка обновлений вручную. Плашка на экране чатов показывается сама,
  // но она одноразовая (закрыл — до следующей версии не вернётся), а спросить
  // «а есть ли новая» человек хочет тогда, когда сам решил.
  const [checking, setChecking] = useState(false);
  const desktopUpd = useDesktopUpdaterState();
  const [installedAppVer, setInstalledAppVer] = useState<string | null>(null);
  useEffect(() => {
    window.electronAPI?.appVersion?.().then((v) => { if (v) setInstalledAppVer(v); }).catch(() => {});
  }, []);

  const checkUpdates = async () => {
    if (checking) return;
    if (updatesViaPlay()) {
      window.open(PLAY_URL, "_blank");
      return;
    }
    if (hasDesktopUpdater()) {
      if (desktopUpd?.state === "downloaded") {
        toast.success(t("Перезапускаюсь для установки обновления"));
        applyDesktopUpdate();
        return;
      }
      if (desktopUpd?.state === "downloading") {
        toast(t("Качаю… {percent}%", { percent: desktopUpd.percent }));
        return;
      }
      setChecking(true);
      try {
        const res = await triggerDesktopUpdateCheck();
        if (res.supported) {
          if (res.state === "downloaded") {
            toast.success(t("Перезапускаюсь для установки обновления"));
            applyDesktopUpdate();
            return;
          }
          if (res.hasUpdate && res.version) {
            clearDismissedUpdateVersion();
            toast.success(t("Доступна версия {version} — начинаю загрузку", { version: res.version }));
            const dl = await downloadDesktopUpdate();
            if (!dl.ok) toast.error(t("Не удалось скачать обновление"));
            return;
          }
          // Если semver не менялся (например, 1.1.55), но вышел новый нативный билд
          // в version.json или свежий OTA-бандл — проверяем их ниже.
        }
      } finally {
        setChecking(false);
      }
    }
    setChecking(true);
    try {
      const found = await checkForUpdate();
      if (!found) {
        if (otaEnabled() || window.electronAPI) {
          const otaRes = await otaCheckNow().catch(() => null);
          if (otaRes) {
            setOtaTest(otaRes.test);
            setOtaReady(otaRes.pending);
            if (otaRes.pending) {
              toast.success(t("Обновление скачано. Можно установить сейчас"));
              return;
            }
          }
        }
        toast.success(
          Capacitor.getPlatform() === "ios"
            ? t("Установлена последняя версия. Обновления для iOS приходят через TestFlight")
            : t("Установлена последняя версия"),
        );
        return;
      }
      const r = await startUpdate(found);
      if (r.result === "installer") toast.success(t("Версия {version}: установщик запущен", { version: found.version }));
      else if (r.result === "restart") toast.success(t("Версия {version} установлена — перезапускаюсь", { version: found.version }));
      else if (r.result === "cancelled") toast(t("Установка отменена"));
      else if (r.result === "error") toast.error(describeUpdateError(r), { duration: 12000 });
      else toast.success(t("Доступна версия {version} — открываю загрузку", { version: found.version }));
    } catch {
      toast.error(t("Не удалось проверить обновления"));
    } finally {
      setChecking(false);
    }
  };

  // Сброс кеша — в два тапа: первый переводит строку в режим подтверждения,
  // второй чистит. Без модалки: она тут тяжелее самого действия, а случайный
  // тап всего лишь заставит перекачать ленты.
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);
  const clearCache = async () => {
    if (clearing) return;
    if (!confirmClear) { setConfirmClear(true); return; }
    setClearing(true);
    await clearAppCache(); // сам перезагрузит приложение
  };

  // «В сети» видно другим (не выбран статус «Скрыт») — аура аватара.
  const online = !profile?.hide_online;
  const mint = useMint();
  const mailPrefs = useMailPrefs();
  // На телефоне экран — «Профиль» (вкладка с человечком, мобильный макет),
  // на широком окне — колонка «Настройки» (вкладка с шестерёнкой).
  const mobile = useIsMobile();
  const mintDesktop = mint && mobile === false;
  const screenTitle = mobile || mintDesktop ? t("Профиль") : t("Настройки");
  const glassRef = useRef<HTMLDivElement>(null);
  useGlassHeight(glassRef, mint);
  const bio = profile?.bio ? profile.bio.split("\n")[0] : "";

  const vibeCard = profile?.id && <Vibometer key={profile.id} profileId={profile.id} own username={profile.username} profilePremium={profile.is_premium} initial={(profile as { vibe?: number }).vibe} />;

  useEffect(() => {
    return onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as Record<string, unknown> | undefined;
      if (!payload) return;
      if (payload.type === "premium_updated" && typeof payload.is_premium === "boolean") {
        const premium = payload.is_premium;
        const until = typeof payload.premium_until === "string" ? payload.premium_until : null;
        setProfile((cur) => cur && { ...cur, is_premium: premium, premium_lifetime: payload.premium_lifetime === true, premium_until: until });
      }
      if (payload.type === "vibe" || payload.type === "pzd_updated") {
        setProfile((cur) => {
          if (!cur) return cur;
          const next = {
            ...cur,
            ...(typeof payload.vibe === "number" ? { vibe: payload.vibe } : {}),
            ...(typeof payload.pzd_balance === "number" ? { pzd_balance: payload.pzd_balance } : {}),
            ...(typeof payload.balance === "number" ? { pzd_balance: payload.balance } : {}),
          };
          writeCache("user", next);
          return next;
        });
      }
    });
  }, []);
  const petCard = profile?.id && <PetCard profileId={profile.id} own />;
  const profileExtras = (
    <>
      <SettingsRow
        icon={Flame}
        label={t("Аура")}
        value={profile?.aura_text || (profile?.aura_color ? t("без подписи") : t("по умолчанию"))}
        trailing={<span className="w-3 h-3 rounded-full shrink-0" style={{ background: profile?.aura_color || DEFAULT_AURA }} aria-hidden />}
        onClick={() => navigate("/profile/aura")}
      />
      <SettingsRow
        icon={LayoutGrid}
        label={t("Коллекция")}
        onClick={() => navigate("/profile/cards")}
      />
    </>
  );

  return (
    <div className={`h-screen flex flex-col bg-background nav-rail-pad ${mintDesktop ? "wyx-desktop wyx-desktop-profile" : ""}`}>
      {mint ? (
        <div ref={glassRef} className="mint-glass shrink-0 pad-safe-top">
          <div className="mint-head !pt-[19px] !pb-[12px]">
            <span />
            <span className="mint-title">{screenTitle}</span>
            <button type="button" onClick={() => navigate("/profile/edit")} aria-label={t("Редактировать профиль")}
              className="mint-lime w-[56px] h-[33px] inline-flex items-center justify-center">
              <MintIcon name="pencil" size={[17, 18]} />
            </button>
          </div>
        </div>
      ) : (
      <div className="shrink-0 px-4 py-3 pad-safe-top bg-background min-h-14 flex items-center gap-2">
        <span className="text-h1 flex-1">{screenTitle}</span>
        <button
          type="button"
          onClick={() => navigate("/profile/edit")}
          className="w-10 h-10 -mr-2 flex items-center justify-center text-primary active:opacity-60"
          aria-label={t("Редактировать профиль")}
        >
          <Pencil className="w-5 h-5" />
        </button>
      </div>
      )}

      {/* Прокрутка и раскладка разведены намеренно. Когда overflow-y-auto и
          flex-col висели на одном блоке, его высота была ограничена экраном:
          карточки не выходили за край, а ужимались (flex-shrink по умолчанию)
          и обрезались собственным overflow-hidden — пропадали целые строки.
          Теперь скроллит внешний блок, а внутренний свободно растёт вниз. */}
      <div className="flex-1 overflow-y-auto">
        <div data-profile-content className={mint ? "min-h-full px-[17px] pb-4 space-y-[11px] flex flex-col" : "min-h-full px-4 pb-4 space-y-3 flex flex-col"}
          style={{ paddingBottom: "calc(16px + var(--mint-nav-space, 0px))" }}>
          <input ref={avatarRef} type="file" accept="image/*,video/*" className="hidden"
                 onChange={(e) => pickImage("avatar", e.target.files?.[0] || null)} />
          <input ref={coverRef} type="file" accept="image/*" className="hidden"
                 onChange={(e) => pickImage("cover", e.target.files?.[0] || null)} />

          {/* Обложка во всю ширину, аватар свешивается с её нижнего края —
              поэтому блок выходит за горизонтальные отступы прокрутки. */}
          <div className={mint ? `shrink-0 -mx-[17px] relative ${mintDesktop ? "pb-[42px]" : "pb-[47px]"}` : "shrink-0 -mx-4 relative"}>
            <div className={mint ? "h-[139px] w-full bg-surface-3 overflow-hidden" : "h-36 w-full bg-surface-3 overflow-hidden"} style={mint ? { boxShadow: "0 4.3px 13.3px rgb(0 0 0 / 0.25)" } : undefined}>
              {profile?.cover_url && <FadeImg src={mediaUrl(profile.cover_url)} className="w-full h-full" />}
            </div>

            <div className="absolute top-2 right-2 flex gap-2">
              {profile?.cover_url && (
                <button
                  type="button"
                  onClick={removeCover}
                  className="w-9 h-9 rounded-full bg-black/45 text-white flex items-center justify-center active:opacity-70"
                  aria-label={t("Убрать обложку")}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => coverRef.current?.click()}
                disabled={uploading !== null}
                className="w-9 h-9 rounded-full bg-black/45 text-white flex items-center justify-center active:opacity-70 disabled:opacity-40"
                aria-label={profile?.cover_url ? t("Сменить обложку") : t("Поставить обложку")}
              >
                <Camera className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => avatarRef.current?.click()}
              disabled={uploading !== null}
              className={mint
                ? "absolute bottom-0 left-1/2 -translate-x-1/2 w-[93px] h-[93px] rounded-[17px] bg-surface-3 border-2 border-white disabled:opacity-60"
                : "absolute -bottom-8 left-4 w-[88px] h-[88px] rounded-lg bg-surface-3 border-4 border-background disabled:opacity-60"}
              style={mint ? { boxShadow: "0 4.3px 13.3px rgb(0 0 0 / 0.25)" } : undefined}
              aria-label={t("Сменить аватар")}
            >
              <Aura active={online} owner={profile} size={mint ? 93 : 88} className="w-full h-full">
                {profile?.avatar_url ? (
                  // Размер явный: обёртка ауры высотой по содержимому, а у FadeImg
                  // содержимое абсолютное — с h-full аватар схлопывался в ноль.
                  animVideo(profile.avatar_url)
                    ? <LoopVideo src={mediaUrl(animVideo(profile.avatar_url)!)} poster={mediaUrl(profile.avatar_url)} preferWebp={IS_IOS} className={`${mint ? "w-[89px] h-[89px] rounded-[15px]" : "w-20 h-20 rounded-[6px]"} object-cover`} />
                    : <FadeImg src={mediaUrl(profile.avatar_url)} className={mint ? "w-[89px] h-[89px] rounded-[15px]" : "w-20 h-20 rounded-[6px]"} />
                ) : (
                  <span className="w-full h-full flex items-center justify-center text-4xl font-bold text-primary">
                    {(profile?.username || "?")[0]?.toUpperCase()}
                  </span>
                )}
              </Aura>
              <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-primary text-primary-foreground border-2 border-background flex items-center justify-center">
                <Camera className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>

          {/* Отступ сверху — под свешивающийся аватар. */}
          <div className={mint ? "shrink-0 pt-[12px] text-center" : "shrink-0 pt-10"}>
            <div className={mint ? "flex items-center justify-center gap-2" : "flex items-center gap-2"}>
              <p className={mint ? "text-[21.3px] leading-tight font-semibold truncate" : "text-[24px] leading-tight font-semibold truncate"} style={mint ? { color: "var(--mint-title)" } : undefined}>{profile?.username || "…"}</p>
              {mintDesktop && online && <span className="size-3 shrink-0 rounded-full bg-online" aria-label={t("В сети")} />}
            </div>
            {(!mint || bio) && <p className={mint ? "mt-1 text-[12.7px] mint-muted truncate" : "mt-1 text-body text-subtle truncate"}>{bio || t("Статус не указан")}</p>}
            {uploading && (
              <p className="mt-1 text-caption text-subtle">
                {uploading === "cover" ? t("Загружаем обложку…") : t("Загружаем аватар…")}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => { if (profile?.username) setShareOpen(true); }}
            className={mint
              ? "mint-dark-pill shrink-0 h-[42px] text-[12.7px] flex items-center justify-center gap-[11px]"
              : "shrink-0 h-10 rounded-md bg-surface-4 text-foreground text-small font-medium flex items-center justify-center gap-2 active:opacity-90"}
          >
            {mint ? <MintIcon name="share" size={15} /> : <Share2 className="w-4 h-4" />}
            {t("Поделиться профилем")}
          </button>

          {canSeePurchases(profile) && (
            <>
              <button type="button" className="premium-teaser shrink-0" onClick={() => navigate("/profile/premium")}
                aria-label={t("WYX Premium — тарифы и оформление подписки")}>
                <span className="premium-teaser-icon"><Sparkles size={21} strokeWidth={1.8} /></span>
                <span className="premium-teaser-copy"><strong>WYX Premium</strong><small>{(() => {
                  if (!hasPremiumProfile(profile)) return t("Откройте больше возможностей");
                  if (profile?.premium_lifetime) return t("Бессрочный Premium");
                  const until = profile?.premium_until ? new Date(profile.premium_until) : null;
                  if (until && !Number.isNaN(until.getTime()) && until.getTime() > Date.now()) {
                    return t("Активна до {date}", { date: until.toLocaleDateString(getLang(), { day: "numeric", month: "long", year: "numeric" }) });
                  }
                  return t("Подписка активна — можно продлить");
                })()}</small></span>
                <span className="premium-teaser-arrow" aria-hidden="true">›</span>
              </button>

              <button
                type="button"
                onClick={() => navigate("/profile/pzd")}
                className="shrink-0 w-full rounded-xl bg-surface-4 px-3.5 py-2.5 flex items-center gap-3 text-left active:scale-[0.99] transition-transform"
              >
                <PzdCoin size={32} />
                <span className="flex-1 min-w-0">
                  <span className="block text-body font-semibold">{t("Кошелёк PZD")}</span>
                  <span className="block text-caption text-subtle">{t("1 PZD за каждые 100 вайба")}</span>
                </span>
                <span className="text-body font-bold text-amber-400 tabular-nums shrink-0">{(profile as { pzd_balance?: number } | null)?.pzd_balance ?? 0} PZD</span>
              </button>
            </>
          )}

          {!mintDesktop && vibeCard}
          {!mintDesktop && petCard}

          <SettingsCard>
            <SettingsRow
              icon={Tag}
              label={t("Никнейм")}
              value={profile?.username || "…"}
              trailing={
                <button
                  type="button"
                  onClick={() => copy(profile?.username || "", t("Не удалось скопировать никнейм"))}
                  className="p-1.5 -mr-1.5 text-subtle active:text-foreground"
                  aria-label={t("Скопировать никнейм")}
                >
                  {mint ? <MintIcon name="rowCopy" size={14} /> : <Copy className="w-4 h-4" />}
                </button>
              }
            />
            <SettingsRow
              icon={AlignLeft}
              label={t("О себе")}
              value={bio || t("Не указано")}
              onClick={() => navigate("/profile/edit")}
            />
            {!mintDesktop && profileExtras}
            <SettingsRow
              icon={AtSign}
              label={t("Имя пользователя")}
              value={profile?.username ? "@" + profile.username : "…"}
              trailing={
                <button
                  type="button"
                  onClick={() => copy(profile?.username ? "@" + profile.username : "", t("Не удалось скопировать имя"))}
                  className="p-1.5 -mr-1.5 text-subtle active:text-foreground"
                  aria-label={t("Скопировать имя пользователя")}
                >
                  {mint ? <MintIcon name="rowCopy" size={14} /> : <Copy className="w-4 h-4" />}
                </button>
              }
            />
          </SettingsCard>

          {mintDesktop && vibeCard}
          {mintDesktop && petCard}
          {mintDesktop && <SettingsCard>{profileExtras}</SettingsCard>}

          {(accounts.length > 1 || canAdd || (canSeePurchases(profile) && !hasPremium)) && (
            <SettingsCard>
              {accounts.length > 1 && accounts.map((acc) => {
                const isCurrent = acc.id === activeId;
                return (
                  <SettingsRow
                    key={acc.id}
                    leading={<Identicon id={acc.id} avatarUrl={acc.avatar_url} className="w-7 h-7 shrink-0" />}
                    label={acc.username || "…"}
                    hint={isCurrent ? t("Активный аккаунт") : `@${acc.username}`}
                    trailing={isCurrent ? <Check className="w-4 h-4 text-primary shrink-0" /> : undefined}
                    onClick={() => {
                      if (isCurrent) {
                        openAccountSwitcher();
                      } else {
                        void switchAccount(acc.id).then((switched) => {
                          if (switched) toast.success(t("Переключено на {name}", { name: switched.username }));
                        });
                      }
                    }}
                  />
                );
              })}
              {canAdd ? (
                <SettingsRow
                  icon={UserPlus}
                  label={t("Добавить аккаунт")}
                  hint={accounts.length <= 1 ? t("Переключение между несколькими аккаунтами") : undefined}
                  onClick={() => navigate("/auth?add=1")}
                />
              ) : !hasPremium && canSeePurchases(profile) ? (
                <SettingsRow
                  icon={UserPlus}
                  label={t("Добавить аккаунт")}
                  hint={t("Больше одного аккаунта доступно с Premium")}
                  trailing={
                    <span className="px-2 h-5 rounded-full bg-primary/15 text-[11px] font-semibold text-primary inline-flex items-center gap-1 shrink-0">
                      <Sparkles className="w-3 h-3" />
                      {t("Премиум")}
                    </span>
                  }
                  onClick={() => navigate("/profile/premium")}
                />
              ) : null}
            </SettingsCard>
          )}

          <SettingsCard>
            {mailPrefs.eligible && (
              <SettingsRow
                icon={Mail}
                label={t("Почта @wyx.su")}
                hint={mailPrefs.hasMail ? mailPrefs.address : t("Личный почтовый ящик @wyx.su")}
                trailing={
                  mailPrefs.hasMail ? (
                    mailPrefs.unread > 0 ? (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                        {mailPrefs.unread > 99 ? "99+" : mailPrefs.unread}
                      </span>
                    ) : undefined
                  ) : (
                    <span className="px-2 h-5 rounded-full bg-primary/15 text-[11px] font-semibold text-primary inline-flex items-center shrink-0">
                      {t("Подключить")}
                    </span>
                  )
                }
                onClick={() => navigate("/mail")}
              />
            )}
            <SettingsRow
              icon={UserPlus}
              label={t("Пригласить друзей")}
              hint={t("+500 вайба за каждого друга")}
              onClick={() => navigate("/profile/referrals")}
            />
            <SettingsRow
              icon={Images}
              label={t("Сохранёнки")}
              hint={t("Видят: {who}", { who: t(SAVED_ACCESS[profile?.saved_visibility || "all"]) })}
              value={saved ? pluralPhotos(saved.count) : "…"}
              onClick={() => setGalleryOpen(true)}
            />
            <SettingsRow
              icon={Bell}
              label={t("Уведомления")}
              value={profile?.notify_sound ? profile.notify_sound.name : t("Обычный звук")}
              onClick={() => navigate("/profile/notifications")}
            />
            <SettingsRow
              icon={Heart}
              label={t("Быстрая реакция")}
              hint={t("Ставится двойным тапом по сообщению")}
              value={<ReactionGlyph pick={quick} size={22} />}
              onClick={() => navigate("/profile/reactions")}
            />
            <SettingsRow
              icon={Mic}
              label={t("Микрофон")}
              hint={getMicSettings().noiseSuppression ? t("Шумоподавление включено") : t("Шумоподавление выключено")}
              onClick={() => navigate("/profile/microphone")}
            />
            <SettingsRow
              icon={Sticker}
              label={t("Стикерпаки")}
              hint={t("Свои наборы и добавление по ссылке")}
              onClick={() => navigate("/profile/stickerpacks")}
            />
            {MINI_APPS_ON && (
              <SettingsRow
                icon={LayoutGrid}
                label={t("Мини-приложения")}
                hint={t("Приложения ботов внутри WYX")}
                onClick={() => navigate("/profile/apps")}
              />
            )}
            <SettingsRow
              icon={Lock}
              label={t("Конфиденциальность")}
              onClick={() => navigate("/profile/privacy")}
            />
            <SettingsRow
              icon={Palette}
              label={t("Внешний вид")}
              value={theme.builtin ? t(theme.name) : theme.name}
              onClick={() => navigate("/profile/appearance")}
            />
            <SettingsRow
              icon={Globe}
              label={t("Язык")}
              value={LANG_NAMES[getLang()]}
              onClick={() => navigate("/profile/language")}
            />
            <SettingsRow
              icon={Radio}
              label={t("Чат рядом (без интернета)")}
              hint={t("Wi-Fi, Bluetooth и P2P · iPhone и Mac")}
              onClick={() => navigate("/nearby")}
            />
          </SettingsCard>

          {desktopUpd && desktopUpd.state !== "none" && desktopUpd.state !== "error" && (
            <div className="mb-3">
              <UpdateBanner rounded />
            </div>
          )}

          <SettingsCard>
            <SettingsRow
              icon={RefreshCw}
              label={t("Проверить обновления")}
              value={
                checking
                  ? t("Проверяю…")
                  : desktopUpd?.state === "downloading"
                  ? t("Качаю… {percent}%", { percent: desktopUpd.percent })
                  : desktopUpd?.state === "downloaded"
                  ? t("Перезапустить")
                  : desktopUpd?.state === "available"
                  ? desktopUpd.version
                  : (installedAppVer || APP_VERSION)
              }
              onClick={checkUpdates}
            />
            {chooseOtaChannel && (
              <SettingsRow
                icon={CloudDownload}
                label={t("Тестовый канал обновлений")}
                hint={otaTest ? t("Новый интерфейс приходит сюда раньше, чем остальным") : t("Обновления — вместе со всеми")}
                trailing={<input type="checkbox" className="w-5 h-5 accent-primary shrink-0"
                  aria-label={t("Тестовый канал обновлений")} checked={otaTest} disabled={otaChecking}
                  onChange={(event) => void checkBuild(event.target.checked)} />}
              />
            )}
            <SettingsRow
              icon={CircleHelp}
              label={t("ЧаВо?")}
              hint={t("Вайб, питомцы и походы")}
              onClick={() => navigate("/profile/faq")}
            />
            <SettingsRow
              icon={Bug}
              label={t("Сообщить о проблеме")}
              hint={t("Скриншот и лог уйдут разработчикам")}
              onClick={() => navigate("/profile/bugreport")}
            />
            <SettingsRow
              icon={Eraser}
              label={clearing ? t("Очищаю…") : confirmClear ? t("Нажми ещё раз — точно очистить") : t("Очистить кэш")}
              hint={confirmClear ? t("Ленты и медиа перекачаются, вход и тема останутся") : t("Если что-то отображается неправильно")}
              onClick={clearCache}
              danger={confirmClear}
              trailing={<span />}
            />
          </SettingsCard>

          <SettingsCard>
            <SettingsRow
              icon={PawPrint}
              label={t("Бестиарий")}
              hint={t("Предлагайте питомцев и голосуйте за любимых")}
              onClick={() => navigate("/profile/bestiary")}
            />
            <SettingsRow
              icon={Lightbulb}
              label={t("Долгий ящик")}
              hint={t("Идеи для WYX: предложить, голосовать, что уже сделано")}
              onClick={() => navigate("/profile/ideas")}
            />
          </SettingsCard>

          {profile?.is_admin && (
            <SettingsCard>
              <SettingsRow
                icon={Activity}
                label={t("Мониторинг")}
                hint={t("Онлайн, пользователи, нагрузка сервера")}
                onClick={() => navigate("/monitoring")}
              />
              <SettingsRow
                icon={Sparkles}
                label={t("Уровни вайбометра")}
                hint={t("Пороги, цвета, свечение, длина шкалы")}
                onClick={() => navigate("/profile/vibe-levels")}
              />
              <SettingsRow
                icon={Wand2}
                label={t("Действия")}
                hint={t("«Подмигнуть», «обнять»… — добавить, поправить, 18+")}
                onClick={() => navigate("/profile/actions")}
              />
            </SettingsCard>
          )}

          <SettingsCard>
            {/* «Мята»: «Выйти» — обычная зелёная строка, как в макете; в остальных темах — красная. */}
            <SettingsRow icon={LogOut} label={t("Выйти")} danger={!mint} onClick={logout} trailing={<span />} />
            {/* Удаление аккаунта — на виду, а не только в «Конфиденциальности» (App Store 5.1.1(v)). */}
            <SettingsRow icon={Trash2} label={t("Удалить аккаунт")} danger onClick={() => navigate("/profile/delete")} />
          </SettingsCard>

          {/* Версия — чтобы сверить с huyax.e-tree.su/apk. Номер сборки один на
              всех платформах (число коммитов); у iOS свой счётчик в TestFlight,
              его показываем рядом, если он отличается. */}
          <div className="shrink-0 mt-auto pt-4 text-center text-caption text-subtle select-text">
            <button type="button" onClick={() => void checkBuild()} disabled={otaChecking || checking}
              aria-label={t("Проверить обновления")} title={t("Проверить обновления")}
              className="min-h-8 rounded-md px-2 underline decoration-dotted underline-offset-4 active:text-primary disabled:opacity-60">
              {otaChecking ? t("Проверяю…") : t("WYX {version} · сборка {build}", { version: APP_VERSION, build: APP_BUILD })}
              {!otaChecking && nativeBuild && nativeBuild !== APP_BUILD ? ` · ${platformLabel} ${nativeBuild}` : ""}
            </button>
            {/* Интерфейс пришёл по воздуху (OTA) — облачко, подпись — при наведении. */}
            {viaOta && !otaReady && (
              <span className="inline-flex align-[-2px] ml-1.5" title={t("Обновлено по воздуху (OTA)")} aria-label={t("Обновлено по воздуху (OTA)")} role="img">
                <Cloud className="w-3.5 h-3.5" />
              </span>
            )}
            {/* Новый интерфейс скачан — применить сразу, без перезапуска. */}
            {otaReady && (
              <button type="button" disabled={otaApplying}
                onClick={() => { setOtaApplying(true); void otaApplyNow("кнопка").then((ok) => { if (!ok) setOtaApplying(false); }); }}
                className="ml-2 inline-flex items-center gap-1 align-[-3px] text-primary font-medium disabled:opacity-60">
                <CloudDownload className="w-3.5 h-3.5" /> {otaApplying ? t("Обновляю…") : t("Обновить сейчас")}
              </button>
            )}
            {/* Лицензия анимированных эмодзи (CC BY 4.0) требует указать авторов. */}
            <div className="mt-1 opacity-80">{t("Анимированные эмодзи: Noto Emoji, Google, CC BY 4.0")}</div>
          </div>
        </div>
      </div>

      <ShareToChat
        open={shareOpen}
        title={t("Отправить профиль")}
        text={profile?.username ? profileLink(profile.username) : ""}
        onClose={() => setShareOpen(false)}
        onShareOutside={async () => {
          if (!profile?.username) return;
          const r = await shareProfile(profile.username);
          if (r === "copied") toast.success(t("Ссылка скопирована"));
          else if (r === "error") toast.error(t("Не удалось поделиться"));
        }}
      />

      {cropping && (
        <ImageCropper
          file={cropping.file}
          aspect={cropping.kind === "cover" ? 3 : 1}
          outWidth={cropping.kind === "cover" ? 1200 : 640}
          onCancel={() => setCropping(null)}
          onDone={(cropped) => void (cropping.kind === "cover" ? changeCover(cropped) : changeAvatar(cropped))}
        />
      )}

      {galleryOpen && (
        <SavedGallery own onClose={() => { setGalleryOpen(false); void loadSaved(); }} />
      )}

      <BottomNav />
    </div>
  );
};

export default ProfilePage;
