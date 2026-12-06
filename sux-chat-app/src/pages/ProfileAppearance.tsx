import { t as tr } from "@/lib/i18n";
import { writeClipboard } from "@/lib/clipboard";
import { confirmDialog } from "@/lib/confirm";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Check, Link2, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import ScreenHeader from "@/components/ScreenHeader";
import { SettingsCard, SettingsRow, SettingsTitle } from "@/components/settings";
import { getSetting, setSetting } from "@/lib/settings";
import { api } from "@/api/client";
import { BUILTIN_THEMES, setInstalledThemes, setTheme, useInstalledThemes, useTheme, setThemeSync, useThemeSync } from "@/lib/theme";
import { hasBootAnim, isBootAnimOn, setBootAnimOn } from "@/lib/bootAnim";
import { normalizeTheme } from "@/themes/engine";
import { themeLink } from "@/lib/share";
import type { ThemeDef } from "@/themes/types";
import { useSections, setSection, type SectionKey } from "@/lib/sections";
import { DELETE_VARIANT_LABELS, getDeleteAnimChoice, setDeleteAnimChoice, type DeleteVariant } from "@/lib/deleteAnim";
import { RAIL_POS, RAIL_POS_LABELS, setRailPos, useRailPos, type RailPos } from "@/lib/railPos";
import { useIsMobile } from "@/hooks/use-mobile";
import { setDesktopGlassTransparency, useDesktopGlassTransparency } from "@/lib/desktopGlass";
import { animationsOn, getNavAnimChoice, navAnimTrialVisible, reducedMotion, setAnimationsOn, setNavAnim, NAV_ANIMS, NAV_ANIM_LABELS, NAV_TRIAL, type NavAnim } from "@/lib/navAnim";
import DockEditor from "@/components/DockEditor";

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
  const [motion, setMotion] = useState(animationsOn);
  const isMobile = useIsMobile();
  const [nav, setNav] = useState(getNavAnimChoice);
  // Пробные — админу; выбранный раньше вариант остаётся в списке.
  const navOptions = NAV_ANIMS.filter((k) => !NAV_TRIAL.has(k) || navAnimTrialVisible() || k === nav);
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
        {/* Всё движение разом: эффекты сообщений и действий, переходы,
            удаление, заставка (lib/navAnim animationsOn). */}
        <SettingsRow
          label={tr("Анимации и эффекты")}
          hint={reducedMotion() ? tr("В системе включено «Уменьшить движение» — без анимаций")
            : motion ? tr("Эффекты сообщений и действий, переходы между экранами, удаление")
            : tr("Выключено: всё появляется сразу, без движения и эффектов")}
          trailing={
            <input type="checkbox" className="w-5 h-5 accent-primary shrink-0" aria-label={tr("Анимации и эффекты")}
              checked={motion} onChange={(e) => { setAnimationsOn(e.target.checked); setMotion(e.target.checked); }} />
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

/** Разделы: Стену и «Долгий ящик» можно скрыть и вернуть (lib/sections). */
const SectionsCard = () => {
  const sections = useSections();
  const toggle = async (kind: SectionKey, on: boolean) => {
    if (!(await setSection(kind, on))) toast.error(tr("Не удалось сохранить"));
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
      </SettingsCard>
    </>
  );
};

/** Широкое окно: где стоит панель разделов — сверху, по центру или снизу
 *  (lib/railPos). На телефоне панель внизу, и строка не показывается. */
const RailPosCard = () => {
  const isMobile = useIsMobile();
  const pos = useRailPos();
  const glassTransparency = useDesktopGlassTransparency();
  if (isMobile) return null;
  return (
    <>
      <SettingsTitle>{tr("Компьютер")}</SettingsTitle>
      <SettingsCard>
        <SettingsRow
          label={tr("Прозрачность стекла")}
          hint={tr("Правое меню и поле ввода в чатах с обоями")}
          trailing={
            <div className="flex items-center gap-2 shrink-0">
              <input type="range" min={0} max={95} step={1} value={glassTransparency}
                onChange={(e) => setDesktopGlassTransparency(Number(e.target.value))}
                aria-label={tr("Прозрачность стекла")}
                className="w-24 accent-primary" />
              <output className="w-9 text-right text-small tabular-nums text-subtle">{glassTransparency}%</output>
            </div>
          }
        />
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

export default ProfileAppearance;
