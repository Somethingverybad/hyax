import { t as tr } from "@/lib/i18n";
import { writeClipboard } from "@/lib/clipboard";
import { confirmDialog } from "@/lib/confirm";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Bookmark, Check, Crown, ImagePlus, Link2, MessageSquare, MoreHorizontal, Music2, Newspaper, Pencil, Plus, RotateCcw, Trash2, User } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import { SettingsCard, SettingsRow, SettingsTitle } from "@/components/settings";
import { getSetting, setSetting } from "@/lib/settings";
import { api, type AppIconEditionInfo, type Profile as ApiProfile, type WyxMailMode } from "@/api/client";
import { setMailMode, useMailPrefs, WYX_MAIL_MODE_LABELS } from "@/lib/wyxMail";
import { hasPremiumProfile } from "@/lib/accounts";
import { canSeePurchases } from "@/lib/device";
import { readCache, writeCache } from "@/lib/session-cache";
import { Aura } from "@/components/Aura";
import Identicon from "@/components/Identicon";
import ChatRowBg, { CHAT_ROW_PRESETS } from "@/components/chat/ChatRowBg";
import { BUILTIN_THEMES, setInstalledThemes, setTheme, useInstalledThemes, useTheme, setThemeSync, useThemeSync } from "@/lib/theme";
import { hasBootAnim, isBootAnimOn, setBootAnimOn } from "@/lib/bootAnim";
import { normalizeTheme } from "@/themes/engine";
import { themeLink } from "@/lib/share";
import type { ThemeDef } from "@/themes/types";
import { useSections, setSection, type SectionKey } from "@/lib/sections";
import { DELETE_VARIANT_LABELS, getDeleteAnimChoice, setDeleteAnimChoice, type DeleteVariant } from "@/lib/deleteAnim";
import { RAIL_POS, RAIL_POS_LABELS, setRailPos, useRailPos, type RailPos } from "@/lib/railPos";
import { useIsMobile } from "@/hooks/use-mobile";
import { DEFAULT_DESKTOP_GLASS, setDesktopGlassTransparency, useDesktopGlassTransparency } from "@/lib/desktopGlass";
import { animationsOn, getNavAnimChoice, navAnimTrialVisible, reducedMotion, setAnimationsOn, setNavAnim, NAV_ANIMS, NAV_ANIM_LABELS, NAV_TRIAL, type NavAnim } from "@/lib/navAnim";
import { getEffectivePerfTier, getPerfMode, getPerfProbe, openPerfModal, PERF_EVENT, runPerfProbe, setPerfEffect, setPerfMode, usePerfEffects, type PerfMode } from "@/lib/perf";
import DockEditor from "@/components/DockEditor";
import ImageCropper from "@/components/ImageCropper";
import { APP_ICONS, canDeviceSwitchAlternateIcons, rememberOwnedAppIcons, setAppIcon, useAppIcon, useOwnedAppIcons } from "@/lib/appIcon";

/** Образец темы: фон, полоса шапки, акцент и обводка — цветами самой темы. */
export const Swatch = ({ theme }: { theme: ThemeDef }) => {
  const c = theme.colors, outlined = theme.shape.style === "outlined", glass = theme.shape.style === "glass";
  return (
    <span
      className="w-12 h-9 shrink-0 rounded-md overflow-hidden flex flex-col"
      style={{ backgroundColor: c.background, border: `${outlined ? 2 : 1}px solid ${outlined ? c.ink : c.border}`, boxShadow: outlined && theme.shape.shadowOffset ? `2px 2px 0 0 ${c.ink}` : undefined }}
      aria-hidden
    >
      {/* У стекла образец показывает полупрозрачную полосу поверх свечения. */}
      <span
        className="h-3 w-full"
        style={{
          backgroundColor: glass ? `${c.surface1}99` : c.surface1,
          borderBottom: `1px solid ${outlined ? c.ink : c.border}`,
          backgroundImage: glass ? `radial-gradient(60% 120% at 20% 0%, ${c.primary}55, transparent 70%)` : undefined,
        }}
      />
      <span className="flex-1 flex items-center gap-1 px-1">
        <span className="h-1.5 w-5 rounded-full" style={{ backgroundColor: c.primary, outline: outlined ? `1px solid ${c.ink}` : undefined }} />
        <span className="h-1.5 w-2 rounded-full" style={{ backgroundColor: c.bubbleIn, outline: outlined ? `1px solid ${c.ink}` : undefined }} />
      </span>
    </span>
  );
};

const Row = ({ theme, active, onPick, menu }: { theme: ThemeDef; active: boolean; onPick: () => void; menu?: React.ReactNode }) => (
  <div className="flex items-center">
    <button
      type="button"
      onClick={onPick}
      className="flex-1 min-w-0 min-h-16 px-4 py-2.5 flex items-center gap-3 text-left active:bg-surface-3"
      aria-pressed={active}
    >
      <Swatch theme={theme} />
      <span className="min-w-0 flex-1">
        <span className="block text-body truncate">{theme.builtin ? tr(theme.name) : theme.name}</span>
        <span className="block text-caption text-subtle line-clamp-2">
          {theme.builtin
            ? (theme.shape.style === "outlined"
                ? tr("Обводки тушью, жёсткие тени")
                : theme.shape.style === "glass"
                  ? tr("Полупрозрачные поверхности, размытие и свечение")
                  : theme.shape.style === "soft"
                    ? (theme.base === "dark" ? tr("Мягкие карточки, таблетки, тёмно-зелёный") : tr("Мягкие карточки, таблетки, зелёный с салатовым"))
                  : theme.base === "light" ? tr("Белые карточки, тёмный текст") : tr("Почти чёрный фон"))
            : `${theme.mine ? tr("Моя тема") : theme.author ? tr("Автор: {name}", { name: theme.author }) : tr("Без автора")}${theme.installs ? ` · ${tr("установок: {n}", { n: theme.installs })}` : ""}`}
        </span>
      </span>
      {active && <Check className="w-5 h-5 text-primary shrink-0" />}
    </button>
    {menu}
  </div>
);

/**
 * Внешний вид: встроенные темы, мои и установленные, создание своей.
 * Выбор уходит в профиль на сервере и переезжает между устройствами; копия
 * лежит на устройстве (см. lib/theme).
 */
const ProfileAppearance = () => {
  const navigate = useNavigate();
  const current = useTheme();
  const installed = useInstalledThemes();
  const [menuFor, setMenuFor] = useState<string | null>(null);

  useEffect(() => {
    api.listThemes().then((list) => setInstalledThemes(list.map((t) => normalizeTheme(t)))).catch(() => {});
  }, []);

  const share = async (t: ThemeDef) => {
    try { await writeClipboard(themeLink(t.id)); toast.success(tr("Ссылка скопирована")); }
    catch { toast.error(tr("Не удалось скопировать")); }
    setMenuFor(null);
  };
  const remove = async (t: ThemeDef) => {
    setMenuFor(null);
    try {
      if (t.mine) { if (!(await confirmDialog(tr("Удалить тему «{name}»? Она пропадёт и у тех, кто её установил.", { name: t.name })))) return; await api.deleteTheme(t.id); }
      else await api.uninstallTheme(t.id);
      const rest = installed.filter((x) => x.id !== t.id);
      setInstalledThemes(rest);
      if (current.id === t.id) setTheme(BUILTIN_THEMES[1]);
      toast.success(t.mine ? tr("Тема удалена") : tr("Тема убрана"));
    } catch (e: any) { toast.error(e?.message || tr("Не получилось")); }
  };

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader title={tr("Внешний вид")} />

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        <SettingsTitle>{tr("Встроенные")}</SettingsTitle>
        <SettingsCard>
          {BUILTIN_THEMES.map((t) => <Row key={t.id} theme={t} active={current.id === t.id} onPick={() => setTheme(t)} />)}
        </SettingsCard>

        <SettingsTitle>{tr("Мои и установленные")}</SettingsTitle>
        <SettingsCard>
          {installed.length === 0 && (
            <div className="px-4 py-4 text-small text-subtle">{tr("Пока пусто. Создайте свою тему или установите чужую по ссылке /t/…")}</div>
          )}
          {installed.map((t) => (
            <div key={t.id} className="relative">
              <Row
                theme={t}
                active={current.id === t.id}
                onPick={() => setTheme(t)}
                menu={
                  <button type="button" onClick={() => setMenuFor(menuFor === t.id ? null : t.id)} className="w-11 h-16 flex items-center justify-center text-subtle active:opacity-60" aria-label={tr("Действия")}>
                    <MoreHorizontal className="w-5 h-5" />
                  </button>
                }
              />
              {menuFor === t.id && (
                <div className="px-4 pb-3 flex flex-wrap gap-2">
                  {t.mine && (
                    <button type="button" onClick={() => navigate(`/profile/themes/${t.id}`)} className="h-9 px-3 rounded-md bg-surface-4 text-small font-medium inline-flex items-center gap-1.5"><Pencil className="w-4 h-4" /> {tr("Изменить")}</button>
                  )}
                  <button type="button" onClick={() => share(t)} className="h-9 px-3 rounded-md bg-surface-4 text-small font-medium inline-flex items-center gap-1.5"><Link2 className="w-4 h-4" />{tr("Поделиться")}</button>
                  <button type="button" onClick={() => remove(t)} className="h-9 px-3 rounded-md bg-surface-4 text-small font-medium text-destructive inline-flex items-center gap-1.5"><Trash2 className="w-4 h-4" /> {t.mine ? tr("Удалить") : tr("Убрать")}</button>
                </div>
              )}
            </div>
          ))}
        </SettingsCard>

        <button
          type="button"
          onClick={() => navigate("/profile/themes/new")}
          className="w-full h-11 rounded-md bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 active:opacity-90"
        >
          <Plus className="w-5 h-5" /> {tr("Создать тему")}
        </button>

        <p className="px-1 text-caption text-subtle">
          {tr("Выбор запоминается в профиле и применяется на всех ваших устройствах. Своей темой можно поделиться ссылкой.")}
        </p>

        <ThemeSyncCard />
        <AppIconCard />
        <ChatRowBgCard />
        <DockEditor />
        <SectionsCard />
        <RailPosCard />
        <DeleteAnimCard />
      </div>
    </div>
  );
};

/** Настройки этого устройства, не аккаунта: одна тема на всех устройствах или
 *  своя здесь (lib/theme), заставка при запуске (lib/bootAnim — только в приложениях). */
const ThemeSyncCard = () => {
  const on = useThemeSync();
  const [boot, setBoot] = useState(isBootAnimOn);
  const perfEffects = usePerfEffects();
  const [perfMode, setPerfModeState] = useState<PerfMode>(getPerfMode);
  const [perfTesting, setPerfTesting] = useState(false);
  const [motion, setMotion] = useState(animationsOn);
  const isMobile = useIsMobile();
  const [nav, setNav] = useState(getNavAnimChoice);
  useEffect(() => {
    const sync = () => {
      setPerfModeState(getPerfMode());
      setMotion(animationsOn());
    };
    window.addEventListener(PERF_EVENT, sync);
    return () => window.removeEventListener(PERF_EVENT, sync);
  }, []);
  const probe = getPerfProbe();
  const effTier = getEffectivePerfTier();
  const tierText = effTier === "low" ? tr("Лёгкий") : effTier === "medium" ? tr("Средний") : tr("Полный");
  // Пробные — админу; выбранный раньше вариант остаётся в списке.
  const navOptions = NAV_ANIMS.filter((k) => !NAV_TRIAL.has(k) || navAnimTrialVisible() || k === nav);
  const retestPerf = async () => {
    if (perfTesting) return;
    setPerfTesting(true);
    try {
      const res = await runPerfProbe({ force: true, apply: true });
      setPerfModeState(getPerfMode());
      setMotion(animationsOn());
      if (res?.tier === "high") toast.success(tr("Устройство тянет все эффекты"));
      else if (!res) toast.info(tr("Не удалось выполнить проверку"));
    } finally {
      setPerfTesting(false);
    }
  };
  return (
    <>
      <SettingsTitle>{tr("На этом устройстве")}</SettingsTitle>
      <SettingsCard>
        <SettingsRow
          label={tr("Одна тема на всех устройствах")}
          hint={on ? tr("Сменили тему здесь — сменится и на остальных") : tr("Выключено: у этого устройства своя тема, смены на других его не трогают")}
          trailing={
            <input type="checkbox" className="w-5 h-5 accent-primary shrink-0" aria-label={tr("Одна тема на всех устройствах")}
              checked={on} onChange={(e) => setThemeSync(e.target.checked)} />
          }
        />
        <SettingsRow
          label={tr("Производительность")}
          hint={probe
            ? `${tr("Определено")}: ${tierText}${probe.memoryGb ? ` · RAM ${probe.memoryGb} ГБ` : ""}`
            : tr("Подбор эффектов под мощность устройства")}
          trailing={
            <select
              value={perfMode}
              onChange={(e) => {
                const v = e.target.value as PerfMode;
                if (v === "custom") openPerfModal("manual");
                else setPerfMode(v);
                setPerfModeState(getPerfMode());
                setMotion(animationsOn());
              }}
              aria-label={tr("Производительность")}
              className="h-9 max-w-[52%] rounded-md border border-border bg-surface-3 px-2 text-small text-foreground"
            >
              <option value="auto">{tr("Авто")}</option>
              <option value="high">{tr("Полный")}</option>
              <option value="medium">{tr("Средний")}</option>
              <option value="low">{tr("Лёгкий")}</option>
              {perfMode === "custom" && <option value="custom">{tr("Вручную")}</option>}
            </select>
          }
        />
        <SettingsRow
          label={tr("Настроить эффекты")}
          hint={perfEffects.blur && perfEffects.motion ? tr("Все визуальные эффекты включены") : tr("Часть тяжёлых эффектов отключена")}
          onClick={() => openPerfModal("manual")}
        />
        <SettingsRow
          label={tr("Проверить устройство")}
          value={perfTesting ? tr("Проверяю…") : probe ? `${probe.score}/100` : undefined}
          hint={tr("Повторный тест железа и плавности кадров")}
          onClick={() => { void retestPerf(); }}
        />
        {/* Всё движение разом: эффекты сообщений и действий, переходы,
            удаление, заставка (lib/navAnim animationsOn). */}
        <SettingsRow
          label={tr("Анимации и эффекты")}
          hint={reducedMotion() ? tr("В системе включено «Уменьшить движение» — без анимаций")
            : motion ? tr("Эффекты сообщений и действий, переходы между экранами, удаление")
            : tr("Выключено: всё появляется сразу, без движения и эффектов")}
          trailing={
            <input type="checkbox" className="w-5 h-5 accent-primary shrink-0" aria-label={tr("Анимации и эффекты")}
              checked={motion} onChange={(e) => { setPerfEffect("motion", e.target.checked); setMotion(e.target.checked); }} />
          }
        />
        {motion && hasBootAnim() && (
          <SettingsRow
            label={tr("Анимация при запуске")}
            hint={tr("Логотип при открытии приложения")}
            trailing={
              <input type="checkbox" className="w-5 h-5 accent-primary shrink-0" aria-label={tr("Анимация при запуске")}
                checked={boot} onChange={(e) => { setBootAnimOn(e.target.checked); setBoot(e.target.checked); }} />
            }
          />
        )}
        {motion && isMobile && (
          <SettingsRow
            label={tr("Переходы между экранами")}
            hint={reducedMotion() ? tr("В системе включено «Уменьшить движение» — переходы без анимации")
              : nav === "slide" ? tr("Назад — свайпом от левого края")
              : tr("На слабом телефоне — «Без анимации»: экраны меняются сразу")}
            trailing={
              <select
                value={nav}
                onChange={(e) => { const v = e.target.value as NavAnim; setNavAnim(v); setNav(v); }}
                aria-label={tr("Переходы между экранами")}
                className="h-9 max-w-[52%] rounded-md border border-border bg-surface-3 px-2 text-small text-foreground"
              >
                {navOptions.map((k) => (
                  <option key={k} value={k}>{tr(NAV_ANIM_LABELS[k])}{NAV_TRIAL.has(k) ? ` · ${tr("проба")}` : ""}</option>
                ))}
              </select>
            }
          />
        )}
      </SettingsCard>
    </>
  );
};

/** Сменная иконка приложения: базовая «Классическая» доступна всем, остальные — подарочные / Premium. */
const AppIconCard = () => {
  const navigate = useNavigate();
  const activeId = useAppIcon();
  const owned = useOwnedAppIcons();
  const [editions, setEditions] = useState<AppIconEditionInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const showPurchases = canSeePurchases();

  useEffect(() => {
    let alive = true;
    canDeviceSwitchAlternateIcons()
      .catch(() => false)
      .then((capable) => api.listIconGifts({ capable }))
      .then((res) => {
        if (!alive) return;
        rememberOwnedAppIcons(res.gifts.map((g) => g.icon_id));
        setEditions(res.editions || []);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const editionMap = new Map(editions.map((e) => [e.icon_id, e]));
  const visibleIcons = APP_ICONS.filter((icon) => {
    if (icon.baseFree || owned.includes(icon.id) || icon.id === activeId) return true;
    const ed = editionMap.get(icon.id);
    if (ed?.auto === "premium" && showPurchases) return true;
    return false;
  });

  if (visibleIcons.length <= 1 && activeId === "default") return null;

  const pick = async (id: string, lockedPremium: boolean) => {
    if (busy) return;
    if (lockedPremium) {
      navigate("/profile/premium");
      return;
    }
    if (id === activeId) return;
    setBusy(true);
    try {
      const res = await setAppIcon(id);
      if (res.needsNativeUpdate) {
        toast.info(res.error ? `${tr("Новая иконка заработает после обновления приложения")} (${res.error})` : tr("Новая иконка заработает после обновления приложения"));
      } else if (res.ok) toast.success(tr("Иконка изменена"));
      else toast.error(res.error || tr("Не удалось сменить иконку"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SettingsTitle>{tr("Иконка приложения")}</SettingsTitle>
      <SettingsCard>
        <div className="px-4 py-3.5 grid grid-cols-4 sm:grid-cols-5 gap-3">
          {visibleIcons.map((icon) => {
            const active = icon.id === activeId;
            const unlocked = Boolean(icon.baseFree || owned.includes(icon.id) || active);
            const ed = editionMap.get(icon.id);
            const lockedPremium = !unlocked && ed?.auto === "premium" && showPurchases;
            return (
              <button
                key={icon.id}
                type="button"
                disabled={busy}
                onClick={() => void pick(icon.id, lockedPremium)}
                aria-pressed={active}
                className="flex flex-col items-center gap-1.5 text-center group active:scale-95 transition-transform disabled:opacity-60"
              >
                <span className="relative block">
                  <img
                    src={icon.preview}
                    alt={tr(icon.label)}
                    className={`w-14 h-14 rounded-[22%] object-cover bg-surface-2 border border-border transition-shadow ${
                      active ? "ring-2 ring-primary ring-offset-2 ring-offset-surface-1" : lockedPremium ? "opacity-75" : "group-hover:brightness-110"
                    }`}
                  />
                  {active ? (
                    <span className="absolute -right-1 -bottom-1 w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow">
                      <Check className="w-3 h-3" strokeWidth={2.5} />
                    </span>
                  ) : lockedPremium ? (
                    <span className="absolute -right-1 -bottom-1 w-5 h-5 rounded-full bg-amber-500 text-[#231a08] flex items-center justify-center shadow" title="WYX Premium">
                      <Crown className="w-3 h-3" strokeWidth={2.5} />
                    </span>
                  ) : null}
                </span>
                <span className={`text-caption leading-tight line-clamp-2 ${active ? "text-primary font-medium" : "text-subtle"}`}>
                  {tr(icon.label)}
                </span>
              </button>
            );
          })}
        </div>
      </SettingsCard>
    </>
  );
};

/** Разделы: Стену, «Долгий ящик» и режим показа Почты @wyx.su можно настроить здесь. */
const SectionsCard = () => {
  const navigate = useNavigate();
  const sections = useSections();
  const mailPrefs = useMailPrefs();
  const toggle = async (kind: SectionKey, on: boolean) => {
    if (!(await setSection(kind, on))) toast.error(tr("Не удалось сохранить"));
  };
  const changeMailMode = async (next: WyxMailMode) => {
    if (!(await setMailMode(next))) toast.error(tr("Не удалось сохранить"));
  };
  const row = (kind: SectionKey, label: string, hint: string) => (
    <SettingsRow
      label={tr(label)}
      hint={tr(hint)}
      trailing={
        <input type="checkbox" className="w-5 h-5 accent-primary shrink-0" aria-label={tr(label)}
          checked={sections[kind]} onChange={(e) => void toggle(kind, e.target.checked)} />
      }
    />
  );
  return (
    <>
      <SettingsTitle>{tr("Разделы")}</SettingsTitle>
      <SettingsCard>
        {row("wall", "Стена", "Общая лента: вкладка внизу и строка в списке чатов")}
        {row("ideabox", "Долгий ящик", "Идеи и предложения разработчику — строка в списке чатов")}
        {mailPrefs.hasMail ? (
          <SettingsRow
            label={tr("Почта @wyx.su")}
            hint={mailPrefs.address || tr("Где показывать быстрый доступ к почте")}
            trailing={
              <select
                value={mailPrefs.mode}
                onChange={(e) => void changeMailMode(e.target.value as WyxMailMode)}
                aria-label={tr("Почта @wyx.su")}
                className="h-9 max-w-[56%] rounded-md border border-border bg-surface-3 px-2 text-small text-foreground"
              >
                {(["settings", "dock", "chats", "both"] as WyxMailMode[]).map((m) => (
                  <option key={m} value={m}>{tr(WYX_MAIL_MODE_LABELS[m])}</option>
                ))}
              </select>
            }
          />
        ) : mailPrefs.eligible ? (
          <SettingsRow
            label={tr("Почта @wyx.su")}
            hint={tr("Создайте ящик, чтобы добавить почту в док или сверху чатов")}
            value={tr("Подключить")}
            onClick={() => navigate("/mail")}
          />
        ) : null}
      </SettingsCard>
    </>
  );
};

/** Широкое окно: прозрачность правого меню с живым предпросмотром и положение
 *  меню (lib/desktopGlass, lib/railPos). На телефоне не показывается. */
const RailPosCard = () => {
  const isMobile = useIsMobile();
  const pos = useRailPos();
  const glassTransparency = useDesktopGlassTransparency();
  if (isMobile) return null;
  const alpha = (100 - glassTransparency) / 100;
  const blurPx = glassTransparency >= 98 ? 0 : Math.round(8 + (1 - alpha) * 10);
  const borderAlpha = Number((0.08 + alpha * 0.2).toFixed(2));
  const railStyle = {
    backgroundColor: `hsl(var(--surface-1) / ${alpha.toFixed(3)})`,
    border: `1px solid hsl(var(--foreground) / ${borderAlpha})`,
    backdropFilter: `blur(${blurPx}px) saturate(155%)`,
    WebkitBackdropFilter: `blur(${blurPx}px) saturate(155%)`,
  };
  return (
    <>
      <SettingsTitle>{tr("Компьютер")}</SettingsTitle>
      <SettingsCard>
        <div className="px-4 py-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-body font-medium text-foreground">{tr("Прозрачность правого меню")}</div>
              <div className="text-caption text-subtle">{tr("Правое меню и поле ввода в чатах с обоями")}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {glassTransparency !== DEFAULT_DESKTOP_GLASS && (
                <button
                  type="button"
                  onClick={() => setDesktopGlassTransparency(DEFAULT_DESKTOP_GLASS)}
                  className="text-caption text-primary hover:underline"
                >
                  {tr("Сбросить")}
                </button>
              )}
              <output className="text-small font-medium tabular-nums text-subtle w-10 text-right">{glassTransparency}%</output>
            </div>
          </div>

          <div
            className="h-[188px] rounded-xl overflow-hidden relative border border-border select-none"
            style={{
              backgroundImage:
                "radial-gradient(80% 70% at 78% 24%, rgba(154, 188, 152, 0.55), transparent 65%), radial-gradient(70% 80% at 24% 82%, rgba(74, 114, 92, 0.58), transparent 70%), linear-gradient(155deg, #27342c 0%, #3d4e43 44%, #1d2621 100%)",
            }}
            aria-hidden
          >
            <svg className="absolute inset-0 w-full h-full opacity-55" viewBox="0 0 360 188" preserveAspectRatio="xMidYMid slice">
              <path d="M0 188 L0 128 L34 96 L58 124 L94 74 L128 118 L172 60 L214 114 L258 68 L298 112 L336 78 L360 104 L360 188 Z" fill="rgba(16, 24, 19, 0.55)" />
              <path d="M0 188 L0 150 L48 122 L88 152 L142 108 L188 148 L244 96 L292 142 L344 102 L360 120 L360 188 Z" fill="rgba(10, 15, 12, 0.72)" />
            </svg>

            <div className="absolute inset-y-0 left-3 right-14 flex flex-col justify-center gap-2 pointer-events-none">
              <div className="self-start max-w-[78%] rounded-2xl rounded-bl-sm px-3 py-1.5 bg-black/35 text-white/90 text-[12px] backdrop-blur-sm border border-white/10">
                {tr("Обои теперь видны под меню")}
              </div>
              <div className="self-end max-w-[72%] rounded-2xl rounded-br-sm px-3 py-1.5 bg-white/15 text-white/95 text-[12px] backdrop-blur-sm border border-white/15">
                {glassTransparency}%
              </div>
            </div>

            <div className="absolute right-3 top-1/2 -translate-y-1/2 flex flex-col items-center gap-1.5">
              <div
                className="w-9 py-1.5 rounded-[18px] flex flex-col items-center gap-1 shadow-lg transition-[background-color,border-color,backdrop-filter] duration-150"
                style={railStyle}
              >
                <span className="w-7 h-6 flex items-center justify-center text-foreground/75"><Music2 className="w-3.5 h-3.5" /></span>
                <span className="w-7 h-6 flex items-center justify-center text-foreground/75"><Bookmark className="w-3.5 h-3.5" /></span>
                <span className="w-7 h-6 rounded-xl bg-foreground/15 flex items-center justify-center text-foreground"><MessageSquare className="w-3.5 h-3.5" /></span>
                <span className="w-7 h-6 flex items-center justify-center text-foreground/75"><Newspaper className="w-3.5 h-3.5" /></span>
                <span className="w-7 h-6 flex items-center justify-center text-foreground/75"><User className="w-3.5 h-3.5" /></span>
              </div>
              <div
                className="w-9 h-6 rounded-full flex items-center justify-center shadow-md text-foreground/80 transition-[background-color,border-color,backdrop-filter] duration-150"
                style={railStyle}
              >
                <Music2 className="w-3.5 h-3.5" />
              </div>
              <div
                className="w-9 h-5 rounded-full text-foreground/85 flex items-center justify-center shadow transition-[background-color,border-color,backdrop-filter] duration-150"
                style={railStyle}
              >
                <Plus className="w-3.5 h-3.5" />
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={glassTransparency}
              onChange={(e) => setDesktopGlassTransparency(Number(e.target.value))}
              aria-label={tr("Прозрачность правого меню")}
              className="w-full accent-primary cursor-pointer"
            />
            <div className="flex items-center justify-between text-caption text-subtle">
              <span>{tr("Плотное")} (0%)</span>
              <span>{tr("Прозрачное")} (100%)</span>
            </div>
          </div>
        </div>
        <SettingsRow
          label={tr("Положение меню")}
          hint={tr("Панель разделов у левого края: сверху, по центру или снизу")}
          trailing={
            <select
              value={pos}
              onChange={(e) => setRailPos(e.target.value as RailPos)}
              aria-label={tr("Положение меню")}
              className="h-9 max-w-[52%] rounded-md border border-border bg-surface-3 px-2 text-small text-foreground"
            >
              {RAIL_POS.map((k) => <option key={k} value={k}>{tr(RAIL_POS_LABELS[k])}</option>)}
            </select>
          }
        />
      </SettingsCard>
    </>
  );
};

/** Временно: закрепить одну анимацию удаления, чтобы посмотреть каждую.
 *  Хранится только на этом устройстве (lib/deleteAnim). */
const DeleteAnimCard = () => {
  const [v, setV] = useState(getDeleteAnimChoice);
  const pick = (next: DeleteVariant | "random") => { setDeleteAnimChoice(next); setV(next); };
  return (
    <>
      <SettingsTitle>{tr("Анимация удаления")}</SettingsTitle>
      <SettingsCard>
        <SettingsRow
          label={tr("Вариант")}
          hint={tr("Временная настройка: чтобы посмотреть каждую анимацию по очереди")}
          trailing={
            <select
              value={v}
              onChange={(e) => pick(e.target.value as DeleteVariant | "random")}
              aria-label={tr("Анимация удаления")}
              className="h-9 max-w-[52%] rounded-md border border-border bg-surface-3 px-2 text-small text-foreground"
            >
              <option value="random">{tr("Случайно")}</option>
              {(Object.keys(DELETE_VARIANT_LABELS) as DeleteVariant[]).map((k) => (
                <option key={k} value={k}>{tr(DELETE_VARIANT_LABELS[k])}</option>
              ))}
            </select>
          }
        />
      </SettingsCard>
    </>
  );
};

/** Тестовый выбор фона строки диалога в списке чатов (WYX Premium). */
const ChatRowBgCard = () => {
  const navigate = useNavigate();
  const cached = readCache<ApiProfile & { is_premium?: boolean }>("user");
  const [me, setMe] = useState(cached);
  const [bg, setBg] = useState(cached?.chat_row_bg || "");
  const [busy, setBusy] = useState(false);
  const [croppingFile, setCroppingFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isPremium = hasPremiumProfile(me);
  const showPurchases = canSeePurchases(me);

  useEffect(() => {
    let off = false;
    api.getCurrentUser().then((p) => {
      if (off) return;
      setMe(p);
      setBg(p.chat_row_bg || "");
      writeCache("user", p);
    }).catch(() => {});
    return () => { off = true; };
  }, []);

  const syncSaved = (next: string) => {
    setBg(next);
    const cur = readCache<ApiProfile>("user");
    if (cur) writeCache("user", { ...cur, chat_row_bg: next });
  };

  const requirePremium = () => {
    if (isPremium) return true;
    toast(tr("Фон в списке чатов доступен только с WYX Premium"));
    navigate("/profile/premium");
    return false;
  };

  const pickPreset = async (id: string) => {
    if (busy || !requirePremium()) return;
    setBusy(true);
    try {
      const r = await api.setChatRowBgPreset(id);
      syncSaved(r.chat_row_bg || "");
    } catch (e) {
      toast.error((e as Error).message || tr("Не удалось сохранить фон"));
    } finally {
      setBusy(false);
    }
  };

  const uploadFile = async (file: File) => {
    if (busy || !requirePremium()) return;
    setBusy(true);
    try {
      const r = await api.uploadChatRowBg(file);
      syncSaved(r.chat_row_bg || "");
      toast.success(tr("Фон обновлён"));
    } catch (err) {
      toast.error((err as Error).message || tr("Не удалось загрузить фон"));
    } finally {
      setBusy(false);
    }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy || !requirePremium()) return;
    if (file.type.startsWith("video/") || file.type === "image/gif" || /\.(mp4|webm|gif)$/i.test(file.name)) {
      void uploadFile(file);
      return;
    }
    setCroppingFile(file);
  };

  const resetBg = async () => {
    if (busy || !bg) return;
    setBusy(true);
    try {
      await api.deleteChatRowBg();
      syncSaved("");
    } catch (e) {
      toast.error((e as Error).message || tr("Не удалось сбросить фон"));
    } finally {
      setBusy(false);
    }
  };

  if (!showPurchases) return null;

  return (
    <>
      <SettingsTitle>
        <span className="inline-flex items-center gap-1.5">
          {tr("Фон в списке чатов")}
          {!isPremium && <Crown className="w-3.5 h-3.5 text-amber-400" />}
        </span>
      </SettingsTitle>
      <SettingsCard>
        <div className="px-4 py-3.5 space-y-3">
          <div className="relative overflow-hidden rounded-xl border border-border bg-surface-2 px-3 py-2.5 flex items-center gap-3">
            {bg && <ChatRowBg value={bg} roundedClass="rounded-xl" />}
            <Aura active={Boolean(me?.aura_color)} owner={me} size={40} className="relative z-10 shrink-0">
              <Identicon id={me?.id || "preview"} avatarUrl={me?.avatar_url} className="w-10 h-10" />
            </Aura>
            <div className="relative z-10 min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground truncate">{me?.username || "WYX"}</span>
                <span className="text-caption text-subtle shrink-0">17:24</span>
              </div>
              <p className="text-small text-subtle truncate">{tr("Так вас видят другие в списке чатов")}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {CHAT_ROW_PRESETS.map((p) => {
              const active = bg === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void pickPreset(p.id)}
                  className={`relative h-12 rounded-lg overflow-hidden border text-left px-2.5 flex items-end pb-1.5 transition active:scale-[0.98] disabled:opacity-50 ${
                    active ? "border-primary ring-2 ring-primary/40" : "border-border"
                  }`}
                >
                  <ChatRowBg value={p.id} roundedClass="rounded-lg" />
                  <span className="relative z-10 text-caption font-medium text-foreground truncate">{tr(p.label)}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => { if (requirePremium()) fileRef.current?.click(); }}
              className="flex-1 h-10 rounded-lg border border-border bg-surface-2 px-3 text-small font-medium flex items-center justify-center gap-2 active:bg-surface-3 disabled:opacity-50"
            >
              {isPremium ? <ImagePlus className="w-4 h-4" /> : <Crown className="w-4 h-4 text-amber-400" />}
              {tr("Картинка или видео")}
            </button>
            {bg && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void resetBg()}
                className="h-10 rounded-lg border border-border bg-surface-2 px-3 text-small text-subtle flex items-center gap-1.5 active:bg-surface-3 disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {tr("Сбросить")}
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm" onChange={onFile} className="hidden" />
          </div>
          {croppingFile && (
            <ImageCropper
              file={croppingFile}
              aspect={4.8}
              outWidth={960}
              onCancel={() => setCroppingFile(null)}
              onDone={(cropped) => { setCroppingFile(null); void uploadFile(cropped); }}
            />
          )}
          <p className="text-caption text-subtle">
            {tr("Тестовая функция для WYX Premium: выбранная обложка видна собеседникам под вашим именем в общем списке чатов.")}
          </p>
        </div>
      </SettingsCard>
    </>
  );
};

export default ProfileAppearance;
