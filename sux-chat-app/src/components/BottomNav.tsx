import { t } from "@/lib/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { MessageSquare, Bookmark, Music2, Settings, Newspaper, Plus, Mail } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMint, MintIcon, type MintIconName } from "@/themes/mint";
import { readCache } from "@/lib/session-cache";
import type { WallState } from "@/api/client";
import { useSections } from "@/lib/sections";
import { useNavTabs, type NavTab } from "@/lib/navTabs";
import { useMailPrefs } from "@/lib/wyxMail";
import { useIsMobile } from "@/hooks/use-mobile";
import RailPlayer from "@/components/RailPlayer";
import { useRailPos } from "@/lib/railPos";
import { setRailCallSlot } from "@/lib/railSlot";
import { openAccountSwitcher, useAccounts } from "@/lib/accounts";
import Identicon from "@/components/Identicon";
import { DesktopQuickChats } from "@/components/chat/QuickChatRail";
import { useDesktopGlassTransparency } from "@/lib/desktopGlass";

/** Новые посты на Стене — бейдж на вкладке. Состояние кладёт Chat.tsx в кеш
 *  сессии и сообщает событием hyax:wall; при открытии Стены счётчик обнуляется. */
const useWallNew = () => {
  const [n, setN] = useState(() => readCache<WallState>("wall")?.new_count || 0);
  useEffect(() => {
    const on = (e: Event) => setN(((e as CustomEvent).detail as WallState | undefined)?.new_count || 0);
    window.addEventListener("hyax:wall", on);
    return () => window.removeEventListener("hyax:wall", on);
  }, []);
  return n;
};
const WallBadge = ({ n }: { n: number }) => n > 0 ? (
  <span className="absolute top-1.5 right-[calc(50%-18px)] min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold leading-4 text-center" aria-label={t("Новых постов: {n}", { n })}>{n > 99 ? "99+" : n}</span>
) : null;

/**
 * Навигация по экранам. На телефоне — нижняя панель: иконки без подписей,
 * активная — красная: так на референсах, и так экономнее по высоте.
 * Подкладывается под home-индикатор (pad-safe-bottom), чтобы фон доходил
 * до края экрана. На широком окне — вертикальная панель у левого края
 * (NavRail); экраны с ней отступают слева на её ширину (класс nav-rail-pad).
 */
/** Вкладки — одна запись на каждую: путь, подпись, иконка обычной темы и
 *  «Мяты». Порядок и набор — lib/navTabs (настраивается в «Внешнем виде»). */
export const TAB_DEFS: Record<NavTab, { to: string; label: string; icon: typeof MessageSquare; mint: MintIconName; size: [number, number] }> = {
  chat: { to: "/chat", label: "Чаты", icon: MessageSquare, mint: "navChat", size: [28, 20] },
  wall: { to: "/wall", label: "Стена", icon: Newspaper, mint: "navWall", size: [21, 21] },
  saved: { to: "/saved", label: "Избранное", icon: Bookmark, mint: "navSaved", size: [16, 21] },
  mail: { to: "/mail", label: "Почта", icon: Mail, mint: "navMail", size: [23, 18] },
  music: { to: "/music", label: "Музыка", icon: Music2, mint: "navMusic", size: [17, 21] },
  profile: { to: "/profile", label: "Настройки", icon: Settings, mint: "navSettings", size: [23, 23] },
};

/** На телефоне в «Мяте» последняя вкладка — «Профиль» с человечком, как в
 *  мобильном макете; на широком окне (NavRail) — «Настройки» с шестерёнкой:
 *  там экран открывается колонкой настроек. */
export const MINT_PROFILE = { label: "Профиль", mint: "navProfile" as MintIconName, size: [21, 22] as [number, number] };

/** Вкладки меню по порядку; Стену можно выключить целиком (lib/sections), а Почта в доке — по режиму wyx_mail_mode. */
const useTabs = (mint: boolean) => {
  const { tabs } = useNavTabs(mint);
  const sections = useSections();
  const mail = useMailPrefs();
  const list = [...tabs];
  if (mail.inDock && !list.includes("mail")) {
    const profIdx = list.indexOf("profile");
    list.splice(profIdx >= 0 ? profIdx : list.length, 0, "mail");
  }
  return list
    .filter((id) => (id !== "wall" || sections.wall) && (id !== "mail" || mail.inDock))
    .map((id) => ({ id, ...TAB_DEFS[id] }));
};

/** Вкладки — ссылки, и долгое нажатие на телефоне начинало их «перетаскивать»
 *  с подсказкой https://localhost/chat (баг-репорт): ни тянуть, ни меню ссылки. */
const NO_DRAG = { draggable: false, onContextMenu: (e: React.MouseEvent) => e.preventDefault(), onDragStart: (e: React.DragEvent) => e.preventDefault() };

/** Лёгкий отклик при переключении вкладок (на телефоне). */
const tap = () => {
  if (Capacitor.isNativePlatform()) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
};

/** Долгое нажатие (или правый клик на десктопе) на вкладке Профиля/Настроек
 *  открывает быстрый переключатель аккаунтов — как в Telegram. */
function useProfileSwitcherProps() {
  const holdRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({ timer: null, fired: false });
  const clear = () => {
    if (holdRef.current.timer) { clearTimeout(holdRef.current.timer); holdRef.current.timer = null; }
  };
  useEffect(() => clear, []);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button === 2) return;
      clear();
      holdRef.current.fired = false;
      holdRef.current.timer = setTimeout(() => {
        holdRef.current.fired = true;
        if (Capacitor.isNativePlatform()) Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
        openAccountSwitcher();
      }, 450);
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      clear();
      openAccountSwitcher();
    },
    onClick: (e: React.MouseEvent) => {
      if (holdRef.current.fired) {
        holdRef.current.fired = false;
        e.preventDefault();
        return;
      }
      tap();
    },
  };
}

/** Панель живёт внутри каждого экрана и при переключении создаётся заново —
 *  помним, где стояла подсветка, чтобы она переплыла оттуда на новую вкладку. */
let lastMintIndex = -1;
let lastMintNavSpace = "";
let clearMintNavRaf = 0;

const MintIsland = () => {
  const { pathname } = useLocation();
  const wallNew = useWallNew();
  const mailPrefs = useMailPrefs();
  const profileHold = useProfileSwitcherProps();
  const items = useTabs(true).map((d) => d.id === "profile"
    ? { to: d.to, label: MINT_PROFILE.label, icon: MINT_PROFILE.mint, size: MINT_PROFILE.size }
    : { to: d.to, label: d.label, icon: d.mint, size: d.size });
  const idx = items.findIndex((i) => pathname === i.to || pathname.startsWith(i.to + "/"));
  const [pos, setPos] = useState(lastMintIndex >= 0 ? lastMintIndex : idx);
  // Остров висит поверх контента: экраны отступают снизу на его высоту
  // (--mint-nav-space), чтобы последняя строка не пряталась под ним.
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrapRef.current, root = document.documentElement;
    if (!el) return;
    if (clearMintNavRaf) { cancelAnimationFrame(clearMintNavRaf); clearMintNavRaf = 0; }
    // Отступ меняется уже после отрисовки (эффект и его уборка) — сообщаем
    // о нём событием: панели ввода чатов перемеряют своё место по нему
    // (ChatWindow, «Мята»), иначе в открытом чате оставался отступ острова.
    const changed = () => window.dispatchEvent(new Event("hyax:nav-space"));
    const set = () => {
      const next = `${Math.ceil(el.getBoundingClientRect().height)}px`;
      if (next === lastMintNavSpace) return;
      lastMintNavSpace = next;
      root.style.setProperty("--mint-nav-space", next);
      changed();
    };
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      // При переключении между вкладками (Профиль → Чаты/Стена) новый MintIsland
      // монтируется сразу же: не сбрасываем --mint-nav-space, пока не убедимся,
      // что острова действительно нет на экране (иначе лишний перерасчёт всего DOM).
      clearMintNavRaf = requestAnimationFrame(() => {
        clearMintNavRaf = 0;
        if (document.querySelector(".mint-nav-wrap")) return;
        if (!lastMintNavSpace) return;
        lastMintNavSpace = "";
        root.style.removeProperty("--mint-nav-space");
        changed();
      });
    };
  }, []);
  useLayoutEffect(() => {
    if (idx < 0) return;
    const raf = requestAnimationFrame(() => setPos(idx));
    lastMintIndex = idx;
    return () => cancelAnimationFrame(raf);
  }, [idx]);
  return (
    <div ref={wrapRef} className="mint-nav-wrap flex justify-center pt-2 pad-safe-bottom">
      <nav className="mint-nav" style={{ ["--n" as string]: items.length }}>
        {pos >= 0 && pos < items.length && <span className="mint-nav-pill" style={{ ["--i" as string]: pos }} aria-hidden />}
        {items.map(({ to, label, icon, size }) => (
          <NavLink key={to} to={to} aria-label={t(label)} title={t(label)} {...NO_DRAG}
            {...(to === "/profile" ? profileHold : { onClick: tap })}
            className={({ isActive }) => cn("mint-nav-item", isActive && "mint-nav-on")}>
            <MintIcon name={icon} size={size} />
            {to === "/wall" && <WallBadge n={wallNew} />}
            {to === "/mail" && <WallBadge n={mailPrefs.unread} />}
          </NavLink>
        ))}
      </nav>
    </div>
  );
};

/** Предзагрузка чанка вкладки при наведении/нажатии на десктопе — к отпусканию
 *  кнопки мыши экран уже в памяти и открывается без паузы. */
const prefetchedTabs = new Set<string>();
const prefetchTab = (to: string) => {
  if (prefetchedTabs.has(to)) return;
  prefetchedTabs.add(to);
  if (to === "/music") void import("@/pages/Music");
  else if (to === "/profile") void import("@/pages/Profile");
};

const RAIL_ROUTES = new Set(["/chat", "/saved", "/wall", "/mail", "/music", "/profile"]);
let lastEarAttached = false;
let cachedElectronBuiltinBuild: number | null = null;

const NavRail = ({ mint }: { mint: boolean }) => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const railPos = useRailPos();
  const wallNew = useWallNew();
  const mailPrefs = useMailPrefs();
  const profileHold = useProfileSwitcherProps();
  const { accounts, active } = useAccounts();
  const glassTransparency = useDesktopGlassTransparency();
  const items = useTabs(mint);
  const idx = items.findIndex((i) => pathname === i.to || pathname.startsWith(i.to + "/"));
  const [pos, setPos] = useState(lastMintIndex >= 0 ? lastMintIndex : idx);
  const [earAttached, setEarAttached] = useState(() => lastEarAttached);
  const [electronBuiltinBuild, setElectronBuiltinBuild] = useState<number | null>(() => cachedElectronBuiltinBuild);
  const [wallpaper, setWallpaper] = useState<string | null>(
    () => (window as unknown as { __hyaxActiveWallpaper?: string | null }).__hyaxActiveWallpaper ?? null,
  );
  const pathnameRef = useRef(pathname);
  const navigateRef = useRef(navigate);
  const railRef = useRef<HTMLDivElement>(null);
  pathnameRef.current = pathname;
  navigateRef.current = navigate;
  // В нативных сборках Electron < 1480 выносное «ухо» (electron/dockWidget.cjs) ещё не знало
  // иконку «Почта» и рисовало второй пузырь чатов вместо конверта. На таких оболочках, если
  // Почта включена в доке, скрываем старое внешнее «ухо» и рисуем правый док внутри окна.
  const hasMailItem = items.some((it) => it.id === "mail");
  const earLacksMailIcon = mint && hasMailItem && electronBuiltinBuild !== null && electronBuiltinBuild > 0 && electronBuiltinBuild < 1480;
  const effectiveEarAttached = earAttached && !earLacksMailIcon;

  useEffect(() => {
    const otaInfo = window.electronAPI?.otaInfo;
    if (cachedElectronBuiltinBuild !== null || typeof otaInfo !== "function") return;
    let alive = true;
    otaInfo()
      .then((info) => {
        const b = Number(info?.builtinBuild) || 0;
        cachedElectronBuiltinBuild = b;
        if (alive) setElectronBuiltinBuild(b);
      })
      .catch(() => {
        cachedElectronBuiltinBuild = 0;
      });
    return () => {
      alive = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (idx < 0) return;
    const raf = requestAnimationFrame(() => setPos(idx));
    lastMintIndex = idx;
    return () => cancelAnimationFrame(raf);
  }, [idx]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!mint || !api?.dockState || !api.onDockCmd || !api.onDockAttached) {
      lastEarAttached = false;
      setEarAttached(false);
      api?.dockState?.({ visible: false });
      return;
    }
    const offAttached = api.onDockAttached((on) => {
      lastEarAttached = on;
      setEarAttached(on);
    });
    const offCmd = api.onDockCmd((cmd) => {
      if (cmd.type === "nav") navigateRef.current(cmd.to);
      else if (cmd.type === "player") navigateRef.current("/music");
      else if (cmd.type === "new") {
        if (pathnameRef.current === "/wall") window.dispatchEvent(new Event("hyax:desktop-new-post"));
        else if (pathnameRef.current === "/mail") window.dispatchEvent(new Event("hyax:desktop-new-mail"));
        else navigateRef.current("/chat", { state: { composeChat: true } });
      }
    });
    return () => {
      offAttached();
      offCmd();
      api.dockState?.({ visible: false });
    };
  }, [mint]);

  useEffect(() => {
    const root = document.documentElement;
    if (mint && effectiveEarAttached) {
      root.dataset.earAttached = "1";
    } else {
      delete root.dataset.earAttached;
    }
    return () => {
      delete root.dataset.earAttached;
    };
  }, [mint, effectiveEarAttached]);

  useEffect(() => {
    const onWp = (e: Event) => setWallpaper((e as CustomEvent<{ url?: string | null }>).detail?.url ?? null);
    window.addEventListener("hyax:active-wallpaper", onWp);
    return () => window.removeEventListener("hyax:active-wallpaper", onWp);
  }, []);

  useEffect(() => {
    const api = window.electronAPI;
    if (!mint || !api?.dockState) return;
    if (earLacksMailIcon) {
      api.dockState({ visible: false });
      return;
    }
    const activeTo = items[idx]?.to || pathname;
    const chatWallpaper = (pathname === "/chat" || pathname === "/saved" || pathname === "/wall" || pathname === "/mail") ? wallpaper : null;
    const send = () => {
      const readBg = (el: HTMLElement | null) => {
        if (!el) return "";
        const c = getComputedStyle(el).backgroundColor;
        if (!c || c === "transparent") return "";
        const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (m && m[4] !== undefined && Number(m[4]) === 0) return "";
        return c;
      };
      const fallbackDark = document.documentElement.dataset.base !== "light";
      const bg = readBg(document.body) || readBg(document.documentElement) || (fallbackDark ? "#0a0a0a" : "#f4f4f6");
      const fg = getComputedStyle(document.body).color || (fallbackDark ? "#ffffff" : "#141418");
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      const light = m ? (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) > 140 : !fallbackDark;
      const sampleItem = railRef.current?.querySelector<HTMLElement>(".mint-rail-item");
      const accent = (sampleItem && getComputedStyle(sampleItem).color)
        || getComputedStyle(document.documentElement).getPropertyValue("--mint-ink").trim()
        || fg;
      api.dockState?.({
        visible: true,
        activePath: activeTo,
        items: items.map((it) => ({
          id: it.id,
          to: it.to,
          label: t(it.id === "profile" ? "Профиль" : it.label),
          badge: it.to === "/wall" ? wallNew : it.to === "/mail" ? mailPrefs.unread : 0,
        })),
        bg,
        fg,
        accent,
        light,
        wallpaper: chatWallpaper,
        glassTransparency,
        newLabel: t(pathname === "/wall" ? "Новый пост" : pathname === "/mail" ? "Новое письмо" : "Новый чат"),
        playerLabel: t("Музыка"),
      });
    };
    send();
    let focusTimer: number | null = null;
    const onFocusLike = () => {
      if (document.visibilityState === "hidden") return;
      send();
      if (focusTimer !== null) clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        focusTimer = null;
        send();
      }, 140);
    };
    window.addEventListener("focus", onFocusLike);
    document.addEventListener("visibilitychange", onFocusLike);
    const mo = new MutationObserver(send);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-base", "data-theme", "class", "style"] });
    mo.observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });
    return () => {
      if (focusTimer !== null) clearTimeout(focusTimer);
      window.removeEventListener("focus", onFocusLike);
      document.removeEventListener("visibilitychange", onFocusLike);
      mo.disconnect();
    };
  }, [mint, earLacksMailIcon, pathname, idx, items, wallNew, mailPrefs.unread, wallpaper, glassTransparency]);

  return (
    <div
      ref={railRef}
      className={cn("nav-rail-wrap", mint ? "mint-rail-wrap wyx-desktop-dock" : "ui-nav-rail border-r border-border bg-background")}
      style={mint && effectiveEarAttached ? { display: "none" } : undefined}
      data-pos={mint ? "middle" : railPos}
    >
      {accounts.length > 1 && active && (
        <button
          type="button"
          onClick={openAccountSwitcher}
          title={t("Сменить аккаунт")}
          aria-label={t("Сменить аккаунт")}
          // Кольцо повторяет форму аватарки: с картинкой она скруглённый квадрат по теме.
          className={cn(mint ? "mb-2" : "mt-3 mb-1", active.avatar_url ? "avatar-ring" : "rounded-full", "p-0.5 ring-2 ring-primary/40 hover:ring-primary transition-all active:scale-95 shrink-0")}
        >
          <Identicon id={active.id} avatarUrl={active.avatar_url} className="w-8 h-8" />
        </button>
      )}
      <nav className={cn("nav-rail-tabs", mint ? "mint-rail" : "flex flex-col gap-1")} aria-label={t("Разделы")}>
        {mint && pos >= 0 && pos < items.length && <span className="mint-rail-pill" style={{ ["--i" as string]: pos }} aria-hidden />}
        {items.map(({ id, to, label, icon: Icon }) => (
          <NavLink key={to} to={to} aria-label={t(mint && id === "profile" ? "Профиль" : label)} title={t(mint && id === "profile" ? "Профиль" : label)} {...NO_DRAG}
            onMouseEnter={() => prefetchTab(to)}
            {...(to === "/profile"
              ? { ...profileHold, onPointerDown: (e: React.PointerEvent) => { prefetchTab(to); profileHold.onPointerDown(e); } }
              : { onPointerDown: () => prefetchTab(to) })}
            className={({ isActive }) => mint
              ? cn("mint-rail-item", isActive && "mint-nav-on")
              : cn("ui-nav-item relative flex items-center justify-center w-12 h-12 rounded-md transition-colors hover:bg-surface-2",
                isActive ? "ui-nav-on text-primary" : "text-subtle")}>
            {mint ? <MintIcon name={id === "profile" ? MINT_PROFILE.mint : TAB_DEFS[id].mint} size={id === "profile" ? MINT_PROFILE.size : TAB_DEFS[id].size} /> : <Icon className="w-6 h-6" />}
            {to === "/wall" && <WallBadge n={wallNew} />}
            {to === "/mail" && <WallBadge n={mailPrefs.unread} />}
          </NavLink>
        ))}
      </nav>
      {/* Низ колонки: плеер, а во время свёрнутого звонка — он (lib/railSlot).
          В настройках плеера нет — там он мешает («бейдж музыки можно убирать,
          когда переходим в настройки»); на чатах, Стене и в Избранном — есть.
          Место свёрнутого звонка остаётся везде. */}
      <div className="nav-rail-extra">
        <div ref={setRailCallSlot} className={cn(mint && "mint-rail rail-player", "empty:hidden")} />
        {(mint || !/^\/profile(\/|$)/.test(pathname)) && <RailPlayer mint={mint} />}
        {mint && <button type="button" className="mint-lime wyx-desktop-new"
          aria-label={t(pathname === "/wall" ? "Новый пост" : pathname === "/mail" ? "Новое письмо" : "Новый чат")}
          onClick={() => {
            if (pathname === "/wall") window.dispatchEvent(new Event("hyax:desktop-new-post"));
            else if (pathname === "/mail") window.dispatchEvent(new Event("hyax:desktop-new-mail"));
            else navigate("/chat", { state: { composeChat: true } });
          }}><Plus size={24} /></button>}
      </div>
    </div>
  );
};

/** Единая боковая панель для широкого окна — живёт в App.tsx выше AnimatedRoutes,
 *  чтобы не пересоздавать навигацию и мини-плеер при каждом переходе между вкладками. */
export const DesktopNavRail = () => {
  const isMobile = useIsMobile();
  const { pathname } = useLocation();
  const mint = useMint();
  if (isMobile !== false || !RAIL_ROUTES.has(pathname)) return null;
  return <>
    {mint && (pathname === "/wall" || pathname === "/profile") && <DesktopQuickChats />}
    <NavRail mint={mint} />
  </>;
};

const BottomNav = () => {
  const mint = useMint();
  const wallNew = useWallNew();
  const mailPrefs = useMailPrefs();
  const profileHold = useProfileSwitcherProps();
  const items = useTabs(false);
  const isMobile = useIsMobile();
  // На широком окне панель рендерится один раз на уровне App (DesktopNavRail).
  if (isMobile === false) return null;
  if (mint) return <MintIsland />;
  return (
    <nav className="ui-bottom-nav shrink-0 flex border-t border-border bg-background pad-safe-bottom">
      {items.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          {...NO_DRAG}
          aria-label={t(label)}
          title={t(label)}
          {...(to === "/profile" ? profileHold : { onClick: tap })}
          className={({ isActive }) =>
            cn(
              "ui-nav-item relative flex-1 flex flex-col items-center justify-center gap-0.5 h-14 transition-colors active:bg-surface-2",
              isActive ? "ui-nav-on text-primary" : "text-subtle",
            )
          }
        >
          {/* Без подписей, как на референсе: активная вкладка — красная иконка. */}
          <Icon className="w-6 h-6" />
          {to === "/wall" && <WallBadge n={wallNew} />}
          {to === "/mail" && <WallBadge n={mailPrefs.unread} />}
          {/* Подпись видна только в темах, где она предусмотрена (см. index.css). */}
          <span className="ui-nav-label hidden text-[11px] font-semibold leading-none">{t(label)}</span>
        </NavLink>
      ))}
    </nav>
  );
};

export default BottomNav;
