import VibeRank from "@/components/VibeRank";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Aura } from "@/components/Aura";
import { useNavigate } from "react-router-dom";
import Identicon from "@/components/Identicon";
import {
  Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Activity, ArrowDownToLine, BarChart3, Clock, Coins, Cpu, Database, Gift, HardDrive, MemoryStick, MessageSquare, Phone, RefreshCw, Users, UserPlus, Radio } from "lucide-react";
import SafeBoundary from "@/components/SafeBoundary";
import ScreenHeader from "@/components/ScreenHeader";
import { api, type AdminMetrics } from "@/api/client";
import { normUniqueStyle, VibeUniquePill } from "@/components/Vibometer";
import { monitoredVibe } from "@/lib/vibeState";
import { useVibeLevels } from "@/lib/vibeLevels";
import { useSearchParams } from "react-router-dom";
import AdminGraph from "./AdminGraph";
import AdminUserAnalytics, { fmtMinutes, weekdayShort } from "./AdminUserAnalytics";
import { t as tr, tn, getLang } from "@/lib/i18n";

/**
 * Мониторинг для админов: онлайн, пользователи, сообщения, нагрузка сервера.
 * Данные — /api/admin/metrics/ (backend/chat/metrics.py). Онлайн и нагрузка
 * берутся из снимков раз в минуту, остальное считается из базы задним числом.
 *
 * Цвета рядов — эталонная палитра (синий, оранжевый), отдельные значения для
 * светлой и тёмной темы; текст и оси — токены темы приложения.
 */

type Range = "24h" | "7d" | "30d";
// Подписи — русские ключи словаря, переводятся при показе.
const RANGES: { id: Range; label: string }[] = [
  { id: "24h", label: "24 часа" },
  { id: "7d", label: "7 дней" },
  { id: "30d", label: "30 дней" },
];
const REFRESH_MS = 30_000;

/** Цвет из CSS-переменной темы: «H S% L%» оборачиваем в hsl(), остальное как есть. */
function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!v) return fallback;
  return /^[\d.]+\s+[\d.]+%\s+[\d.]+%/.test(v) ? `hsl(${v})` : v;
}

function usePalette() {
  const [dark, setDark] = useState(() => getComputedStyle(document.documentElement).colorScheme.includes("dark"));
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(getComputedStyle(document.documentElement).colorScheme.includes("dark")));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
    return () => obs.disconnect();
  }, []);
  return useMemo(() => ({
    s1: dark ? "#3987e5" : "#2a78d6",
    s2: dark ? "#d95926" : "#eb6834",
    // Статусы — фиксированные, без подстройки под тему; рядом всегда подпись.
    good: "#0ca30c",
    warn: "#fab219",
    crit: "#d03b3b",
    grid: cssVar("--border", dark ? "#333" : "#ddd"),
    axis: cssVar("--subtle-foreground", dark ? "#999" : "#666"),
    surface: cssVar("--surface-2", dark ? "#1a1a19" : "#fcfcfb"),
  }), [dark]);
}

// Формат чисел — по языку интерфейса; один объект на язык.
const nfByLang: Record<string, Intl.NumberFormat> = {};
const nf = () => { const l = getLang(); return nfByLang[l] || (nfByLang[l] = new Intl.NumberFormat(l)); };
const fmt = (n: number | null | undefined) => (n == null ? "—" : nf().format(n));

function bytes(n: number | null | undefined): string {
  if (n == null) return "—";
  const u = getLang() === "ru" ? ["Б", "КБ", "МБ", "ГБ", "ТБ"] : ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

function duration(s: number): string {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? tr("{d} д {h} ч", { d, h }) : h ? tr("{h} ч {m} мин", { h, m }) : tr("{m} мин", { m });
}

const timeFmt = (range: Range) => (t: number) => {
  const d = new Date(t);
  const hm = d.toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit" });
  return range === "24h" ? hm : `${d.toLocaleDateString(getLang(), { day: "2-digit", month: "2-digit" })} ${hm}`;
};
const dayFmt = (t: number) => new Date(t).toLocaleDateString(getLang(), { day: "2-digit", month: "2-digit" });
const timeAt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(getLang(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

// ---------- мелкие детали ----------

function Card({ title, sub, children, className = "" }: { title?: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`ui-card rounded-lg bg-surface-2 border border-border p-4 ${className}`}>
      {title && (
        <header className="mb-3">
          <h2 className="text-h2 text-foreground">{title}</h2>
          {sub && <p className="text-caption text-subtle mt-0.5">{sub}</p>}
        </header>
      )}
      {children}
    </section>
  );
}

function Tile({ icon: Icon, label, value, sub, accent }: { icon: typeof Users; label: string; value: ReactNode; sub?: ReactNode; accent?: ReactNode }) {
  return (
    <div className="ui-card rounded-lg bg-surface-2 border border-border p-3.5 min-w-0">
      <div className="flex items-center gap-1.5 text-caption text-subtle">
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">{label}</span>
        {accent}
      </div>
      <div className="mt-1.5 text-[28px] leading-none font-semibold text-foreground tabular-nums">{value}</div>
      {sub && <div className="mt-1.5 text-caption text-subtle leading-snug">{sub}</div>}
    </div>
  );
}

/** Полоса заполнения с порогами: до 70 % — обычный цвет, до 90 % — внимание, выше — критично. */
function Meter({ icon: Icon, label, pct, detail, pal }: { icon: typeof Cpu; label: string; pct: number | null; detail: string; pal: ReturnType<typeof usePalette> }) {
  const p = pct == null ? null : Math.max(0, Math.min(100, pct));
  const level = p == null ? "" : p >= 90 ? tr("критично") : p >= 70 ? tr("много") : "";
  const color = p == null ? pal.grid : p >= 90 ? pal.crit : p >= 70 ? pal.warn : pal.s1;
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-small text-foreground">
        <Icon className="w-4 h-4 text-subtle shrink-0" />
        <span className="flex-1 truncate">{label}</span>
        <span className="tabular-nums font-medium">{p == null ? "—" : `${Math.round(p)}%`}</span>
      </div>
      <div className="mt-1.5 h-2 rounded-full bg-surface-3 overflow-hidden" role="meter" aria-valuenow={p ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${p ?? 0}%`, background: color }} />
      </div>
      <div className="mt-1 text-caption text-subtle flex justify-between gap-2">
        <span className="truncate">{detail}</span>
        {level && <span style={{ color }} className="shrink-0 font-medium">{level}</span>}
      </div>
    </div>
  );
}

function Legend({ items }: { items: { color: string; label: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-caption text-subtle">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3.5 h-0.5 rounded" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

function ChartTip({ active, payload, label, labelFmt, unit }: {
  active?: boolean; payload?: { name: string; value: number | null; color: string }[]; label?: number;
  labelFmt: (t: number) => string; unit?: string;
}) {
  if (!active || !payload?.length || label == null) return null;
  return (
    <div className="rounded-md border border-border bg-background/95 px-2.5 py-1.5 shadow-lg text-caption">
      <div className="text-subtle mb-0.5">{labelFmt(label)}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-1.5 text-foreground">
          <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
          <span className="text-subtle">{p.name}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">{p.value == null ? "—" : `${nf().format(p.value)}${unit || ""}`}</span>
        </div>
      ))}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  // Отступ слева — под колонку подписей оси Y; подложка — чтобы текст не
  // сливался с сеткой и подписями, через которые проходит.
  return (
    <div className="absolute inset-y-0 left-12 right-2 flex items-center justify-center text-center pointer-events-none">
      <span className="rounded-md bg-surface-2/90 px-2.5 py-1.5 text-small text-subtle">{children}</span>
    </div>
  );
}

type OnlineUser = AdminMetrics["live"]["users_online"][number];

/** Кто сейчас на связи: сначала с приложением на экране, потом в фоне. */
function OnlineList({ users, pal, onOpenUser }: { users: OnlineUser[]; pal: ReturnType<typeof usePalette>; onOpenUser: (id: string) => void }) {
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  const LIMIT = 12;
  if (!users.length) return <p className="text-small text-subtle">{tr("Сейчас никого нет.")}</p>;
  const shown = all ? users : users.slice(0, LIMIT);
  return (
    <>
      <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4">
        {shown.map((u) => (
          <li key={u.id} className="flex items-center gap-1">
            <button type="button" onClick={() => navigate(`/u/${encodeURIComponent(u.username)}`)}
              className="flex-1 min-w-0 flex items-center gap-3 py-2 text-left rounded-md active:bg-surface-3 hover:bg-surface-3/60 -mx-1 px-1">
              <span className="relative shrink-0">
                <Aura active={u.active && !u.hidden} owner={u as never} size={36}><Identicon id={u.id} avatarUrl={u.avatar_url} className="w-9 h-9" /></Aura>
                <span className="absolute -right-0.5 -bottom-0.5 w-3 h-3 rounded-full border-2 border-[hsl(var(--surface-2))]"
                  style={{ background: u.active ? pal.good : pal.axis }} aria-hidden />
              </span>
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="text-body text-foreground truncate">{u.username}</span>
                  {u.role === "admin" && <span className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1 py-px bg-surface-3 text-subtle">{tr("админ")}</span>}
                  {u.role === "support" && <span className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1 py-px bg-surface-3 text-subtle">{tr("поддержка")}</span>}
                  {u.hidden && <span className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1 py-px bg-surface-3 text-subtle" title={tr("Прячет «в сети» от собеседников")}>{tr("скрыт")}</span>}
                </span>
                <span className="block text-caption text-subtle leading-snug">
                  {u.active ? tr("на экране") : tr("в фоне")}
                  {u.devices > 1 ? ` · ${tn(u.devices, "{n} устройство", "{n} устройства", "{n} устройств")}` : ""}
                  {u.online_s != null ? ` · ${duration(u.online_s)}` : ""}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => onOpenUser(u.id)}
              title={tr("Графики пользователя")}
              aria-label={tr("Графики пользователя")}
              className="w-8 h-8 shrink-0 rounded-md inline-flex items-center justify-center text-subtle hover:text-primary hover:bg-surface-3"
            >
              <BarChart3 className="w-4 h-4" />
            </button>
          </li>
        ))}
      </ul>
      {users.length > LIMIT && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-small text-primary active:opacity-60">
          {all ? tr("Свернуть") : tr("Показать всех ({n})", { n: users.length })}
        </button>
      )}
    </>
  );
}

/** Рейтинг вайбометра: баллы и уровень (lib/vibeLevels), тап — в графики пользователя. */
function VibeTop({ users, onOpenUser }: { users: NonNullable<AdminMetrics["vibe_top"]>; onOpenUser: (id: string) => void }) {
  const cfg = useVibeLevels();
  const [all, setAll] = useState(false);
  const LIMIT = 15;
  if (!users.length) return <p className="text-small text-subtle">{tr("Пока ни у кого нет баллов.")}</p>;
  const shown = all ? users : users.slice(0, LIMIT);
  return (
    <>
      <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4">
        {shown.map((u, i) => {
          const st = monitoredVibe(u, cfg);
          const hasUnique = !!u.vibe_title;
          const uniqueStyle = hasUnique ? normUniqueStyle(u.vibe_badge_style) : null;
          return (
            <li key={u.id}>
              <button type="button" onClick={() => onOpenUser(u.id)}
                className="w-full flex items-center gap-3 py-2 text-left rounded-md active:bg-surface-3 hover:bg-surface-3/60 -mx-1 px-1">
                <span className="w-6 shrink-0 text-small text-subtle tabular-nums text-right">{i + 1}</span>
                <Identicon id={u.id} avatarUrl={u.avatar_url} className="w-9 h-9 shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="text-body text-foreground truncate">{u.username}</span>
                    {u.role === "admin" && <span className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1 py-px bg-surface-3 text-subtle">{tr("админ")}</span>}
                  </span>
                  {hasUnique && (
                    <span className="mt-0.5 block"><VibeUniquePill title={u.vibe_title!} style={uniqueStyle} compact /></span>
                  )}
                  {st.level && (
                    <span className="block text-caption leading-snug" style={{ color: st.level.color }}><VibeRank level={st.level} /></span>
                  )}
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className={`block text-body font-semibold ${uniqueStyle ? `vibe-unique-num vibe-unique-${uniqueStyle}` : ""}`}
                    style={!uniqueStyle && st.level ? { color: st.level.color } : undefined}>{fmt(u.vibe)}</span>
                  {(u.pzd_balance ?? 0) > 0 && (
                    <span className="block text-[11px] text-amber-400">🪙 {fmt(u.pzd_balance)}</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {users.length > LIMIT && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-small text-primary active:opacity-60">
          {all ? tr("Свернуть") : tr("Показать всех ({n})", { n: users.length })}
        </button>
      )}
    </>
  );
}

/** Экономика PZD: оборот за 30 дней и рейтинг держателей (клик — графики пользователя). */
function PzdStatsCard({
  stats,
  pal,
  onOpenUser,
}: {
  stats: NonNullable<AdminMetrics["pzd_stats"]>;
  pal: ReturnType<typeof usePalette>;
  onOpenUser: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const LIMIT = 12;
  const shown = all ? stats.top : stats.top.slice(0, LIMIT);
  const axis = { stroke: pal.axis, fontSize: 11, tickLine: false, axisLine: false } as const;

  return (
    <Card
      title={tr("Экономика PZD")}
      sub={tr("Всего у пользователей: {total} PZD ({holders} чел.) · за 30 дн.: +{earned} / −{spent} PZD", {
        total: fmt(stats.total_balance),
        holders: fmt(stats.holders),
        earned: fmt(stats.earned_30d),
        spent: fmt(stats.spent_30d),
      })}
    >
      <Legend items={[{ color: pal.good, label: tr("начислено PZD") }, { color: pal.s2, label: tr("потрачено PZD") }]} />
      <div className="h-44 mb-4">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={stats.daily} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke={pal.grid} strokeOpacity={0.6} />
            <XAxis dataKey="t" tickFormatter={dayFmt} minTickGap={22} {...axis} />
            <YAxis allowDecimals={false} width={34} {...axis} />
            <Tooltip
              content={<ChartTip labelFmt={(t) => new Date(t).toLocaleDateString(getLang(), { day: "numeric", month: "long", weekday: "short" })} />}
              cursor={{ fill: pal.grid, fillOpacity: 0.3 }}
            />
            <Bar name={tr("начислено")} dataKey="earned" fill={pal.good} radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
            <Bar name={tr("потрачено")} dataKey="spent" fill={pal.s2} radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {!shown.length ? (
        <p className="text-small text-subtle">{tr("Пока ни у кого нет PZD.")}</p>
      ) : (
        <>
          <p className="text-caption text-subtle mb-1.5">{tr("Топ держателей PZD — нажмите, чтобы открыть графики пользователя")}</p>
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4">
            {shown.map((u, i) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => onOpenUser(u.id)}
                  className="w-full flex items-center gap-3 py-2 text-left rounded-md active:bg-surface-3 hover:bg-surface-3/60 -mx-1 px-1"
                >
                  <span className="w-6 shrink-0 text-small text-subtle tabular-nums text-right">{i + 1}</span>
                  <Identicon id={u.id} avatarUrl={u.avatar_url} className="w-9 h-9 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-body text-foreground truncate">{u.username}</span>
                    <span className="block text-caption text-subtle tabular-nums">✨ {fmt(u.vibe)}</span>
                  </span>
                  <span className="shrink-0 text-body font-semibold tabular-nums text-amber-400 inline-flex items-center gap-1">
                    <Coins className="w-3.5 h-3.5" />{fmt(u.pzd_balance)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {stats.top.length > LIMIT && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-small text-primary active:opacity-60">
              {all ? tr("Свернуть") : tr("Показать всех ({n})", { n: stats.top.length })}
            </button>
          )}
        </>
      )}
    </Card>
  );
}

/** Общая статистика времени в приложении, пиковых часов и дней недели. */
function ActivityOverviewCard({
  stats,
  pal,
  onOpenUser,
}: {
  stats: NonNullable<AdminMetrics["activity_overview"]>;
  pal: ReturnType<typeof usePalette>;
  onOpenUser: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const LIMIT = 12;
  const shown = all ? stats.top_users : stats.top_users.slice(0, LIMIT);
  const axis = { stroke: pal.axis, fontSize: 11, tickLine: false, axisLine: false } as const;

  return (
    <Card
      title={tr("Время в приложении и часы захода")}
      sub={
        stats.tracking_since
          ? tr("За 30 дней · учёт экранного времени идёт с {time}", { time: timeAt(stats.tracking_since) })
          : tr("За 30 дней · точный учёт экранного времени начинает копиться раз в минуту")
      }
    >
      <div className="flex flex-wrap gap-2 mb-3 text-caption">
        <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-surface-3 border border-border tabular-nums">
          <Clock className="w-3.5 h-3.5 text-primary" />
          <span className="text-subtle">{tr("Всего на экране (30д)")}:</span>
          <strong className="text-foreground">{fmtMinutes(stats.total_active_min_30d)}</strong>
        </span>
        {stats.avg_active_min_per_user_day != null && (
          <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-surface-3 border border-border tabular-nums">
            <span className="text-subtle">{tr("В среднем на активного в день")}:</span>
            <strong className="text-foreground">{fmtMinutes(stats.avg_active_min_per_user_day)}</strong>
          </span>
        )}
        {stats.peak_hour != null && (
          <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-surface-3 border border-border tabular-nums">
            <span className="text-subtle">{tr("Пиковый час")}:</span>
            <strong className="text-foreground">
              {String(stats.peak_hour).padStart(2, "0")}:00–{String((stats.peak_hour + 1) % 24).padStart(2, "0")}:00
            </strong>
          </span>
        )}
        {stats.peak_weekday != null && (
          <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-surface-3 border border-border tabular-nums">
            <span className="text-subtle">{tr("Самый активный день")}:</span>
            <strong className="text-foreground">{weekdayShort(stats.peak_weekday)}</strong>
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div>
          <p className="text-caption text-subtle mb-1.5">{tr("Когда чаще заходят · по часам суток (0–23)")}</p>
          <Legend items={[{ color: pal.s1, label: tr("на экране (мин)") }, { color: pal.s2, label: tr("сообщений") }]} />
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.by_hour} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={2}>
                <CartesianGrid vertical={false} stroke={pal.grid} strokeOpacity={0.6} />
                <XAxis dataKey="hour" tickFormatter={(h: number) => `${h}`} interval={2} {...axis} />
                <YAxis allowDecimals={false} width={36} {...axis} />
                <Tooltip
                  content={<ChartTip labelFmt={(h) => `${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00`} />}
                  cursor={{ fill: pal.grid, fillOpacity: 0.3 }}
                />
                <Bar name={tr("на экране (мин)")} dataKey="active_min" fill={pal.s1} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                <Bar name={tr("сообщений")} dataKey="messages" fill={pal.s2} fillOpacity={0.75} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div>
          <p className="text-caption text-subtle mb-1.5">{tr("Активность по дням недели")}</p>
          <Legend items={[{ color: pal.s1, label: tr("на экране (мин)") }, { color: pal.s2, label: tr("сообщений") }]} />
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.by_weekday} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={6}>
                <CartesianGrid vertical={false} stroke={pal.grid} strokeOpacity={0.6} />
                <XAxis dataKey="weekday" tickFormatter={weekdayShort} {...axis} />
                <YAxis allowDecimals={false} width={36} {...axis} />
                <Tooltip content={<ChartTip labelFmt={weekdayShort} />} cursor={{ fill: pal.grid, fillOpacity: 0.3 }} />
                <Bar name={tr("на экране (мин)")} dataKey="active_min" fill={pal.s1} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
                <Bar name={tr("сообщений")} dataKey="messages" fill={pal.s2} fillOpacity={0.75} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {shown.length > 0 && (
        <div className="pt-3 border-t border-border">
          <p className="text-caption text-subtle mb-1.5">{tr("Топ пользователей по времени в приложении (30 дней) — нажмите для детальных графиков")}</p>
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4">
            {shown.map((u, i) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => onOpenUser(u.id)}
                  className="w-full flex items-center gap-3 py-2 text-left rounded-md active:bg-surface-3 hover:bg-surface-3/60 -mx-1 px-1"
                >
                  <span className="w-6 shrink-0 text-small text-subtle tabular-nums text-right">{i + 1}</span>
                  <Identicon id={u.id} avatarUrl={u.avatar_url} className="w-9 h-9 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-body text-foreground truncate">{u.username}</span>
                    <span className="block text-caption text-subtle tabular-nums">
                      💬 {fmt(u.messages_30d)} · {tr("{n} акт. дн.", { n: u.active_days_30d })}
                    </span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="block text-small font-semibold text-foreground">
                      {u.active_min_30d > 0 ? fmtMinutes(u.active_min_30d) : `${fmt(u.messages_30d)} 💬`}
                    </span>
                    {u.avg_min_per_day != null && (
                      <span className="block text-[11px] text-subtle">~{fmtMinutes(u.avg_min_per_day)}/{tr("д")}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {stats.top_users.length > LIMIT && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-small text-primary active:opacity-60">
              {all ? tr("Свернуть") : tr("Показать всех ({n})", { n: stats.top_users.length })}
            </button>
          )}
        </div>
      )}
    </Card>
  );
}

const PLATFORM_LABELS: Record<string, string> = {
  ios: "iOS",
  android: "Android",
  desktop: "Desktop",
  web: "Web",
};

/** Статус обновлений клиентских устройств: актуальный билд, платформы, сборки и список кто ещё не обновился. */
function UpdateStatsCard({ stats, pal }: { stats: NonNullable<AdminMetrics["update_stats"]>; pal: ReturnType<typeof usePalette> }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<"outdated" | "updated">("outdated");
  const [all, setAll] = useState(false);
  const LIMIT = 15;

  const list = tab === "outdated" ? stats.outdated_list : stats.updated_list;
  const shown = all ? list : list.slice(0, LIMIT);
  const pct = stats.updated_pct ?? 0;
  const barColor = pct >= 90 ? pal.good : pct >= 50 ? pal.warn : pal.s1;
  const latestLabel = stats.latest_version || (stats.latest_build ? `#${stats.latest_build}` : "—");
  const visiblePlatforms = stats.by_platform.filter((p) => p.total > 0);

  return (
    <Card
      title={tr("Обновления клиентов")}
      sub={tr("Актуальная сборка {ver} · активные устройства за выбранный период (без учёта Бупеня)", { ver: latestLabel })}
    >
      <div className="space-y-3">
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-small mb-1.5">
            <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
              <ArrowDownToLine className="w-4 h-4 text-primary" />
              {tr("На актуальной сборке: {n} из {total} устр.", { n: fmt(stats.updated_devices), total: fmt(stats.total_devices) })}
            </span>
            <span className="tabular-nums font-semibold text-foreground">{pct.toFixed(1)}%</span>
          </div>
          <div className="h-2.5 rounded-full bg-surface-3 overflow-hidden">
            <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: barColor }} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-caption">
            <span className="inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-surface-3 border border-border tabular-nums">
              <span className="w-2 h-2 rounded-full" style={{ background: pal.good }} />
              <span className="text-subtle">{tr("Актуальная:")}</span>
              <strong className="text-foreground">{fmt(stats.updated_devices)}</strong>
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-surface-3 border border-border tabular-nums">
              <span className="w-2 h-2 rounded-full" style={{ background: pal.warn }} />
              <span className="text-subtle">{tr("Устарели:")}</span>
              <strong className="text-foreground">{fmt(stats.outdated_devices)}</strong>
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-surface-3 border border-border tabular-nums">
              <span className="w-2 h-2 rounded-full" style={{ background: pal.axis }} />
              <span className="text-subtle">{tr("До метрик:")}</span>
              <strong className="text-foreground">{fmt(stats.legacy_devices)}</strong>
            </span>
            <span className="ml-auto text-subtle tabular-nums">
              {tr("Пользователей обновлено полностью: {u} из {all}", { u: fmt(stats.users_all_updated), all: fmt(stats.total_users) })}
            </span>
          </div>
        </div>

        {visiblePlatforms.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {visiblePlatforms.map((p) => {
              const pPct = p.total ? Math.round((100 * p.updated) / p.total) : 0;
              return (
                <div key={p.platform} className="rounded-md bg-surface-3/70 border border-border px-2.5 py-2">
                  <div className="flex items-center justify-between text-caption">
                    <span className="font-medium text-foreground">{PLATFORM_LABELS[p.platform] || p.platform}</span>
                    <span className="tabular-nums text-subtle">{pPct}%</span>
                  </div>
                  <div className="mt-1 text-caption text-subtle tabular-nums">
                    {fmt(p.updated)} / {fmt(p.total)}
                    {p.outdated > 0 ? ` · ${tr("уст.")} ${p.outdated}` : ""}
                    {p.legacy > 0 ? ` · ${tr("стар.")} ${p.legacy}` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {stats.by_build.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {stats.by_build.map((b) => (
              <span
                key={b.build}
                className={`inline-flex items-center gap-1.5 px-2.5 h-6 rounded-full border text-caption tabular-nums ${
                  b.is_latest ? "border-primary/50 bg-primary/10 text-foreground" : "border-border bg-surface-3 text-subtle"
                }`}
              >
                <span className="font-medium text-foreground">
                  {b.build > 0 ? `#${b.build}${b.version ? ` · ${b.version}` : ""}` : tr("До метрик")}
                </span>
                <span>{fmt(b.count)}</span>
              </span>
            ))}
          </div>
        )}

        <div>
          <div className="inline-flex rounded-md border border-border bg-surface-3 p-0.5 mb-2">
            <button
              type="button"
              onClick={() => { setTab("outdated"); setAll(false); }}
              className={`px-3 h-7 rounded text-caption font-medium transition-colors ${tab === "outdated" ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-surface-2"}`}
            >
              {tr("Не обновились ({n})", { n: fmt(stats.outdated_devices + stats.legacy_devices) })}
            </button>
            <button
              type="button"
              onClick={() => { setTab("updated"); setAll(false); }}
              className={`px-3 h-7 rounded text-caption font-medium transition-colors ${tab === "updated" ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-surface-2"}`}
            >
              {tr("Обновились ({n})", { n: fmt(stats.updated_devices) })}
            </button>
          </div>

          {!list.length ? (
            <p className="text-small text-subtle">
              {tab === "outdated" ? tr("Все активные устройства за период обновились!") : tr("Пока никто не прислал актуальную сборку.")}
            </p>
          ) : (
            <>
              <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4">
                {shown.map((d) => (
                  <li key={`${d.profile_id}:${d.device_id}`}>
                    <button
                      type="button"
                      onClick={() => navigate(`/u/${encodeURIComponent(d.username)}`)}
                      className="w-full flex items-center gap-3 py-2 text-left rounded-md active:bg-surface-3 hover:bg-surface-3/60 -mx-1 px-1"
                    >
                      <Identicon id={d.profile_id} avatarUrl={d.avatar_url} className="w-9 h-9 shrink-0" />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="text-body text-foreground truncate">{d.username}</span>
                          <span className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1 py-px bg-surface-3 text-subtle">
                            {PLATFORM_LABELS[d.platform] || d.platform || "—"}
                          </span>
                          {d.ota_channel === "test" && (
                            <span className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1 py-px bg-primary/15 text-primary">test</span>
                          )}
                        </span>
                        <span className="block text-caption text-subtle truncate leading-snug">
                          {d.name || d.device_id.slice(0, 8)}
                          {d.last_seen ? ` · ${timeAt(d.last_seen)}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums">
                        <span
                          className="block text-small font-semibold"
                          style={{ color: d.status === "updated" ? pal.good : d.status === "outdated" ? pal.warn : pal.axis }}
                        >
                          {d.app_build > 0 ? `#${d.app_build}` : tr("старая")}
                        </span>
                        <span className="block text-[11px] text-subtle">
                          {d.app_version || "—"}
                          {d.native_build ? ` · n${d.native_build}` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {list.length > LIMIT && (
                <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-small text-primary active:opacity-60">
                  {all ? tr("Свернуть") : tr("Показать всех ({n})", { n: list.length })}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

/** Статистика подарков по типам и пользователям (Премиум, Питомцы, Ауры, Карточки). */
function GiftStatsCard({ stats }: { stats: NonNullable<AdminMetrics["gift_stats"]> }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<"sent" | "received">("sent");
  const [all, setAll] = useState(false);
  const LIMIT = 15;
  const rows = [...stats.users]
    .filter((u) => u[tab].total > 0)
    .sort((a, b) => b[tab].total - a[tab].total || a.username.localeCompare(b.username));
  const shown = all ? rows : rows.slice(0, LIMIT);
  const tot = stats.totals;

  const chips: { key: "premium" | "pet" | "aura" | "card"; icon: string; label: string; count: number }[] = [
    { key: "premium", icon: "👑", label: tr("Премиум"), count: tab === "sent" ? tot.premium_sent : tot.premium_received },
    { key: "pet", icon: "🐾", label: tr("Питомцы"), count: tab === "sent" ? tot.pet_sent : tot.pet_received },
    { key: "aura", icon: "✨", label: tr("Ауры"), count: tab === "sent" ? tot.aura_sent : tot.aura_received },
    { key: "card", icon: "🃏", label: tr("Карточки"), count: tab === "sent" ? tot.card_sent : tot.card_received },
  ];

  return (
    <Card title={tr("Подарки по типам")} sub={tr("Счётчики подаренных и полученных подарков по пользователям")}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="inline-flex rounded-md border border-border bg-surface-3 p-0.5">
          {(["sent", "received"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setTab(k)}
              className={`px-3 h-7 rounded text-caption font-medium transition-colors ${tab === k ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-surface-2"}`}>
              {k === "sent" ? tr("Подарили") : tr("Получили")}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <span key={c.key} className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full bg-surface-3 border border-border text-caption tabular-nums">
              <span>{c.icon}</span>
              <span className="text-subtle">{c.label}:</span>
              <strong className="text-foreground">{fmt(c.count)}</strong>
            </span>
          ))}
        </div>
      </div>

      {!rows.length ? (
        <p className="text-small text-subtle">{tr("Записей пока нет.")}</p>
      ) : (
        <>
          <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-4">
            {shown.map((u, i) => {
              const c = u[tab];
              return (
                <li key={u.id}>
                  <button type="button" onClick={() => navigate(`/u/${encodeURIComponent(u.username)}`)}
                    className="w-full flex items-center gap-3 py-2 text-left rounded-md active:bg-surface-3 hover:bg-surface-3/60 -mx-1 px-1">
                    <span className="w-6 shrink-0 text-small text-subtle tabular-nums text-right">{i + 1}</span>
                    <Identicon id={u.id} avatarUrl={u.avatar_url} className="w-9 h-9 shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="text-body text-foreground truncate">{u.username}</span>
                        {u.role === "admin" && <span className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1 py-px bg-surface-3 text-subtle">{tr("админ")}</span>}
                      </span>
                      <span className="flex flex-wrap items-center gap-2 text-caption text-subtle leading-snug tabular-nums">
                        {c.premium > 0 && <span>👑 {c.premium}</span>}
                        {c.pet > 0 && <span>🐾 {c.pet}</span>}
                        {c.aura > 0 && <span>✨ {c.aura}</span>}
                        {c.card > 0 && <span>🃏 {c.card}</span>}
                      </span>
                    </span>
                    <span className="shrink-0 text-body font-semibold tabular-nums text-primary inline-flex items-center gap-1">
                      <Gift className="w-3.5 h-3.5" />{c.total}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length > LIMIT && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-small text-primary active:opacity-60">
              {all ? tr("Свернуть") : tr("Показать всех ({n})", { n: rows.length })}
            </button>
          )}
        </>
      )}
    </Card>
  );
}

/** Регистрации за выбранный период: даты — в часовом поясе админа. */
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monthFmt = (t: number) => new Date(t).toLocaleDateString(getLang(), { month: "short", year: "2-digit" });
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); };
function RegistrationsCard({ pal }: { pal: ReturnType<typeof usePalette> }) {
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(daysAgo(0));
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getAdminRegistrations>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    api.getAdminRegistrations(from, to, -new Date().getTimezoneOffset())
      .then((d) => { if (!off) { setData(d); setErr(null); } })
      .catch((e) => { if (!off) setErr((e as Error).message); });
    return () => { off = true; };
  }, [from, to]);
  // Подписи — русские ключи словаря, переводятся при показе.
  const presets: [string, string, string][] = [
    ["Сегодня", daysAgo(0), daysAgo(0)], ["Вчера", daysAgo(1), daysAgo(1)],
    ["7 дней", daysAgo(6), daysAgo(0)], ["30 дней", daysAgo(29), daysAgo(0)], ["Всё время", "2025-01-01", daysAgo(0)],
  ];
  const axis = { stroke: pal.axis, fontSize: 11, tickLine: false, axisLine: false } as const;
  return (
    <Card title={tr("Регистрации за период")} sub={tr("Новые люди без ботов, ваше время")}>
      <div className="flex flex-wrap items-center gap-2">
        {presets.map(([label, f, t]) => (
          <button key={label} type="button" onClick={() => { setFrom(f); setTo(t); }}
            className={`h-8 px-3 rounded-md text-small border ${from === f && to === t ? "bg-primary text-primary-foreground border-primary" : "border-border text-foreground hover:bg-surface-3"}`}>
            {tr(label)}
          </button>
        ))}
        <span className="inline-flex items-center gap-1.5 text-small text-subtle">
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="h-8 px-2 rounded-md bg-background border border-border text-foreground" aria-label={tr("С даты")} />
          —
          <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)}
            className="h-8 px-2 rounded-md bg-background border border-border text-foreground" aria-label={tr("По")} />
        </span>
      </div>
      {err ? <p className="mt-3 text-small text-subtle">{tr("Не удалось загрузить: {err}", { err })}</p> : data && (
        <div className="mt-3 grid grid-cols-1 md:grid-cols-[auto,1fr] gap-4 items-start">
          <div>
            <div className="text-[40px] leading-none font-semibold text-foreground tabular-nums">{fmt(data.count)}</div>
            <div className="mt-1 text-caption text-subtle">{tn(data.count, "регистрация", "регистрации", "регистраций")}</div>
            {data.users.length > 0 && (
              <ul className="mt-3 max-h-40 overflow-y-auto pr-2 space-y-0.5 text-small">
                {data.users.map((u) => (
                  <li key={u.username + u.created_at} className="flex justify-between gap-3">
                    <span className="truncate text-foreground">{u.username}</span>
                    <span className="shrink-0 text-subtle tabular-nums">{new Date(u.created_at).toLocaleDateString(getLang(), { day: "2-digit", month: "2-digit" })}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {data.days.length > 1 && (
            <div className="h-40 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.days.map((d) => ({ ...d, t: new Date(d.date + "T00:00:00").getTime() }))} margin={{ top: 6, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
                  <CartesianGrid vertical={false} stroke={pal.grid} strokeOpacity={0.6} />
                  <XAxis dataKey="t" tickFormatter={data.unit === "month" ? monthFmt : dayFmt} minTickGap={22} {...axis} />
                  <YAxis allowDecimals={false} width={32} {...axis} />
                  <Tooltip content={<ChartTip labelFmt={(t) => new Date(t).toLocaleDateString(getLang(), data.unit === "month" ? { month: "long", year: "numeric" } : { day: "numeric", month: "long", weekday: "short" })} />} cursor={{ fill: pal.grid, fillOpacity: 0.35 }} />
                  <Bar name={tr("регистраций")} dataKey="count" fill={pal.s1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

type StorageStats = NonNullable<AdminMetrics["storage_stats"]>;

/** Ноды хранения, торрент/yt-dlp воркеры и последние загрузки в комнатах. */
function StorageNodesCard({ stats, pal }: { stats: StorageStats; pal: ReturnType<typeof usePalette> }) {
  const nodes = stats.nodes || [];
  const jobs = stats.recent_jobs || [];
  const onlineCount = nodes.filter((n) => n.online).length;
  const totalFree = nodes.reduce((acc, n) => acc + (n.free_bytes || 0), 0);

  return (
    <Card
      title={tr("Ноды хранения и загрузки")}
      sub={tr("Онлайн: {online} из {total} · свободно {free}", {
        online: onlineCount,
        total: nodes.length,
        free: bytes(totalFree),
      })}
    >
      {nodes.length === 0 ? (
        <p className="text-small text-subtle">{tr("Ноды ещё не отчитались.")}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {nodes.map((n) => {
            const used = n.total_bytes > 0 ? Math.max(0, n.total_bytes - n.free_bytes) : 0;
            const pct = n.total_bytes > 0 ? (100 * used) / n.total_bytes : null;
            return (
              <div key={n.node_id} className="rounded-md border border-border bg-background/40 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ background: n.online ? pal.good : pal.crit }}
                        aria-hidden
                      />
                      <span className="text-small font-medium text-foreground truncate">{n.node_id}</span>
                      <span className="text-[10px] uppercase rounded px-1 py-px bg-surface-3 text-subtle">{n.platform || "—"}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] shrink-0">
                    {n.has_libtorrent && <span className="rounded px-1.5 py-0.5 bg-surface-3 text-foreground">torrent</span>}
                    {n.has_ytdlp && <span className="rounded px-1.5 py-0.5 bg-surface-3 text-foreground">yt-dlp</span>}
                    {n.has_s3 && <span className="rounded px-1.5 py-0.5 bg-surface-3 text-foreground">s3</span>}
                  </div>
                </div>
                <Meter
                  icon={HardDrive}
                  label={tr("Свободно {free}", { free: bytes(n.free_bytes) })}
                  pct={pct}
                  pal={pal}
                  detail={tr("Занято {used} из {total} · активных: {jobs}", {
                    used: bytes(used),
                    total: bytes(n.total_bytes),
                    jobs: n.active_jobs,
                  })}
                />
                {n.updated_at && (
                  <div className="text-[11px] text-subtle">
                    {tr("Пинг")}: {timeAt(n.updated_at)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {jobs.length > 0 && (
        <div className="mt-4 pt-3 border-t border-border">
          <p className="text-caption text-subtle mb-2">{tr("Последние загрузки в комнатах")}</p>
          <ul className="divide-y divide-border text-small">
            {jobs.map((j) => (
              <li key={j.id} className="py-1.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ArrowDownToLine className="w-3.5 h-3.5 text-subtle shrink-0" />
                    <span className="truncate font-medium text-foreground">{j.title}</span>
                    <span className="text-[10px] uppercase rounded px-1 py-px bg-surface-3 text-subtle shrink-0">{j.source_kind}</span>
                  </div>
                  <div className="text-caption text-subtle truncate">
                    {j.room_name || "—"} · @{j.submitted_by || "—"}
                    {j.assigned_node ? ` · ${j.assigned_node}` : ""}
                    {j.total_bytes > 0 ? ` · ${bytes(j.total_bytes)}` : ""}
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <span className="text-caption font-medium text-foreground">{j.status}</span>
                  {(j.status === "downloading" || j.status === "uploading") && (
                    <div className="text-[11px] text-subtle">{j.progress.toFixed(1)}%</div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

// ---------- страница ----------

export default function AdminMetrics() {
  const pal = usePalette();
  // Вкладки: «Обзор», «Пользователи» (вайб/PZD/активность по каждому), «Связи».
  const [search, setSearch] = useSearchParams();
  const rawTab = search.get("tab");
  const tab = rawTab === "graph" ? "graph" : rawTab === "users" ? "users" : "overview";
  const selectedUserId = search.get("u");
  const openUserAnalytics = useCallback((id: string) => {
    setSearch({ tab: "users", u: id }, { replace: true });
  }, [setSearch]);
  const [range, setRange] = useState<Range>("24h");
  const [data, setData] = useState<AdminMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async (r: Range) => {
    setLoading(true);
    try {
      const d = await api.getAdminMetrics(r, -new Date().getTimezoneOffset());
      setData(d);
      setError(null);
      setUpdatedAt(new Date());
    } catch (e) {
      setError((e as Error).message || tr("Не удалось загрузить"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== "overview") return;
    void load(range);
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(range); }, REFRESH_MS);
    return () => clearInterval(id);
  }, [range, load, tab]);

  const tFmt = timeFmt(range);
  const live = data?.live;
  const tot = data?.totals;
  const samplePoints = data?.timeline.filter((p) => p.online_avg != null).length ?? 0;
  const hasSamples = samplePoints >= 2;
  // Пока точек мало, линия из одной-двух точек не видна — рисуем их кружками.
  const sparseDot = samplePoints < 12 ? { r: 3, strokeWidth: 0 } : false;
  const hasDailyPeaks = !!data?.daily.some((p) => p.peak_online != null);
  const sampling = live?.sampling_since ? tr("Снимки онлайна и нагрузки идут с {time}", { time: timeAt(live.sampling_since) }) : tr("Снимки онлайна и нагрузки ещё не начались");

  const axis = { stroke: pal.axis, fontSize: 11, tickLine: false, axisLine: false } as const;
  const grid = <CartesianGrid vertical={false} stroke={pal.grid} strokeDasharray="0" strokeOpacity={0.6} />;

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader
        title={tr("Мониторинг")}
        right={tab !== "overview" ? undefined :
          <button type="button" onClick={() => load(range)} disabled={loading} aria-label={tr("Обновить данные")}
            className="w-10 h-10 shrink-0 inline-flex items-center justify-center text-primary active:opacity-60 disabled:opacity-40">
            <RefreshCw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-6xl mx-auto px-4 py-4 space-y-3">
          <div className="flex border-b border-border overflow-x-auto" role="tablist" aria-label={tr("Раздел")}>
            {([["overview", "Обзор"], ["users", "Пользователи"], ["graph", "Связи"]] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id}
                onClick={() => setSearch(id === "overview" ? {} : id === "users" ? (selectedUserId ? { tab: "users", u: selectedUserId } : { tab: "users" }) : { tab: "graph" }, { replace: true })}
                className={`px-4 h-10 -mb-px border-b-2 text-small font-medium shrink-0 ${tab === id ? "border-primary text-foreground" : "border-transparent text-subtle hover:text-foreground"}`}>
                {tr(label)}
              </button>
            ))}
          </div>
          {tab === "graph" ? (
            <AdminGraph pal={pal} />
          ) : tab === "users" ? (
            <SafeBoundary name="AdminUserAnalytics">
              <AdminUserAnalytics pal={pal} selectedUserId={selectedUserId} onSelectUser={openUserAnalytics} />
            </SafeBoundary>
          ) : <>
          {/* Фильтр периода — один ряд над графиками; плитки «сейчас» от него не зависят. */}
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-border bg-surface-2 p-0.5" role="tablist" aria-label={tr("Период")}>
              {RANGES.map((r) => (
                <button key={r.id} type="button" role="tab" aria-selected={range === r.id} onClick={() => setRange(r.id)}
                  className={`px-3 h-8 rounded text-small transition-colors ${range === r.id ? "bg-primary text-primary-foreground font-medium" : "text-foreground hover:bg-surface-3"}`}>
                  {tr(r.label)}
                </button>
              ))}
            </div>
            <span className="ml-auto text-caption text-subtle tabular-nums">
              {updatedAt ? tr("обновлено {time}", { time: updatedAt.toLocaleTimeString(getLang()) }) : loading ? tr("загружаю…") : ""}
            </span>
          </div>

          {error && (
            <Card>
              <p className="text-body text-foreground">{error === "403" ? tr("Раздел только для администраторов.") : tr("Не удалось загрузить: {err}", { err: error })}</p>
            </Card>
          )}

          {data && live && tot && (
            <>
              {/* ---- сейчас ---- */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Tile icon={Activity} label={tr("В сети сейчас")} value={fmt(live.online)}
                  accent={<span className="ml-auto inline-flex items-center gap-1" style={{ color: pal.good }}><span className="w-2 h-2 rounded-full animate-pulse" style={{ background: pal.good }} />live</span>}
                  sub={tr("на связи {connected} · сокетов {sockets}", { connected: fmt(live.connected), sockets: fmt(live.sockets) })} />
                <Tile icon={Users} label={tr("Пользователей")} value={fmt(tot.users)}
                  sub={tr("+{day} за сутки · +{week} за неделю", { day: fmt(tot.users_24h), week: fmt(tot.users_7d) })} />
                <Tile icon={UserPlus} label={tr("Заходили за сутки")} value={fmt(tot.seen_24h)}
                  sub={tr("за 7 дней {week} · за 30 дней {month}", { week: fmt(tot.seen_7d), month: fmt(tot.seen_30d) })} />
                <Tile icon={MessageSquare} label={tr("Сообщений за сутки")} value={fmt(tot.messages_24h)}
                  sub={tr("всего {n}", { n: fmt(tot.messages) })} />
                <Tile icon={Activity} label={tr("Пик за сутки")} value={fmt(tot.peak_24h)}
                  sub={tot.peak_all != null ? tr("рекорд {n} · {time}", { n: fmt(tot.peak_all), time: timeAt(tot.peak_all_at) }) : tr("снимков пока нет")} />
                <Tile icon={Radio} label={tr("Чаты")} value={fmt(tot.chats_direct + tot.chats_group)}
                  sub={tr("личных {direct} · групп {groups} · каналов {channels}", { direct: fmt(tot.chats_direct), groups: fmt(tot.chats_group), channels: fmt(tot.channels) })} />
                <Tile icon={Phone} label={tr("Звонков за сутки")} value={fmt(tot.calls_24h)} sub={tr("ботов в системе {n}", { n: fmt(tot.bots) })} />
                <Tile icon={Database} label={tr("База данных")} value={bytes(live.db_size)}
                  sub={tr("процесс API {rss} · работает {uptime}", { rss: bytes(live.rss), uptime: duration(live.uptime_s) })} />
              </div>

              <RegistrationsCard pal={pal} />

              {/* ---- кто в сети ---- */}
              <Card title={tr("Сейчас в сети · {n}", { n: fmt(live.users_online?.length ?? 0) })}
                sub={tr("Зелёная точка — приложение открыто на экране, серая — свёрнуто, но соединение живо")}>
                <OnlineList users={live.users_online || []} pal={pal} onOpenUser={openUserAnalytics} />
              </Card>
              {data.activity_overview && (
                <SafeBoundary name="ActivityOverviewCard">
                  <ActivityOverviewCard stats={data.activity_overview} pal={pal} onOpenUser={openUserAnalytics} />
                </SafeBoundary>
              )}
              {data.update_stats && (
                <SafeBoundary name="UpdateStatsCard">
                  <UpdateStatsCard stats={data.update_stats} pal={pal} />
                </SafeBoundary>
              )}
              <Card title={tr("Рейтинг вайбометра")} sub={tr("У кого сколько баллов; нажмите на пользователя, чтобы открыть его графики")}>
                <VibeTop users={data.vibe_top || []} onOpenUser={openUserAnalytics} />
              </Card>
              {data.pzd_stats && (
                <SafeBoundary name="PzdStatsCard">
                  <PzdStatsCard stats={data.pzd_stats} pal={pal} onOpenUser={openUserAnalytics} />
                </SafeBoundary>
              )}
              {data.gift_stats && (
                <SafeBoundary name="GiftStatsCard">
                  <GiftStatsCard stats={data.gift_stats} />
                </SafeBoundary>
              )}

              {/* ---- сервер ---- */}
              <Card title={tr("Сервер")} sub={tr("{cores} ядер · нагрузка {load} (1 / 5 / 15 мин)", { cores: live.cores ?? "?", load: live.load ? live.load.map((x) => x.toFixed(2)).join(" / ") : "—" })}>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <Meter icon={Cpu} label={tr("Процессор")} pct={live.cpu} pal={pal}
                    detail={live.cpu == null ? tr("появится через минуту") : tr("среднее за последнюю минуту")} />
                  <Meter icon={MemoryStick} label={tr("Память")} pal={pal}
                    pct={live.mem_used != null && live.mem_total ? (100 * live.mem_used) / live.mem_total : null}
                    detail={tr("{used} из {total}", { used: bytes(live.mem_used), total: bytes(live.mem_total) })} />
                  <Meter icon={HardDrive} label={tr("Диск")} pal={pal}
                    pct={live.disk_used != null && live.disk_total ? (100 * live.disk_used) / live.disk_total : null}
                    detail={tr("{used} из {total}", { used: bytes(live.disk_used), total: bytes(live.disk_total) })} />
                </div>
              </Card>

              {data.storage_stats && (
                <SafeBoundary name="StorageNodesCard">
                  <StorageNodesCard stats={data.storage_stats} pal={pal} />
                </SafeBoundary>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* ---- онлайн ---- */}
                <Card title={tr("Онлайн")} sub={tr("Пользователей с открытым приложением, шаг {step}. {sampling}", { step: data.step_s / 60 >= 60 ? tr("{h} ч", { h: data.step_s / 3600 }) : tr("{m} мин", { m: data.step_s / 60 }), sampling })}>
                  <Legend items={[{ color: pal.s1, label: tr("в среднем") }, { color: pal.s2, label: tr("пик") }]} />
                  <div className="relative h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={data.timeline} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
                        {grid}
                        <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={tFmt} minTickGap={28} {...axis} />
                        <YAxis allowDecimals={false} width={36} {...axis} />
                        <Tooltip content={<ChartTip labelFmt={tFmt} />} cursor={{ stroke: pal.axis, strokeWidth: 1 }} />
                        <Area name={tr("в среднем")} dataKey="online_avg" type="monotone" stroke={pal.s1} strokeWidth={2} fill={pal.s1} fillOpacity={0.16} dot={sparseDot && { ...sparseDot, fill: pal.s1 }} connectNulls={false} isAnimationActive={false} />
                        <Line name={tr("пик")} dataKey="online_max" type="monotone" stroke={pal.s2} strokeWidth={2} dot={sparseDot && { ...sparseDot, fill: pal.s2 }} activeDot={{ r: 4, stroke: pal.surface, strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                    {!hasSamples && <Empty>{samplePoints ? tr("Снимки только начали копиться — линия появится со следующей точкой.") : tr("Снимков за этот период ещё нет — точки появляются раз в минуту.")}</Empty>}
                  </div>
                </Card>

                {/* ---- нагрузка ---- */}
                <Card title={tr("Нагрузка сервера")} sub={tr("Процессор и память хоста, % (среднее за шаг)")}>
                  <Legend items={[{ color: pal.s1, label: tr("процессор") }, { color: pal.s2, label: tr("память") }]} />
                  <div className="relative h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.timeline} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
                        {grid}
                        <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={tFmt} minTickGap={28} {...axis} />
                        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} width={46} tickFormatter={(v: number) => `${v}%`} {...axis} />
                        <Tooltip content={<ChartTip labelFmt={tFmt} unit="%" />} cursor={{ stroke: pal.axis, strokeWidth: 1 }} />
                        <Line name={tr("процессор")} dataKey="cpu" type="monotone" stroke={pal.s1} strokeWidth={2} dot={sparseDot && { ...sparseDot, fill: pal.s1 }} activeDot={{ r: 4, stroke: pal.surface, strokeWidth: 2 }} isAnimationActive={false} />
                        <Line name={tr("память")} dataKey="mem" type="monotone" stroke={pal.s2} strokeWidth={2} dot={sparseDot && { ...sparseDot, fill: pal.s2 }} activeDot={{ r: 4, stroke: pal.surface, strokeWidth: 2 }} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                    {!hasSamples && <Empty>{samplePoints ? tr("Нагрузка пишется вместе со снимками онлайна — линия появится со следующей точкой.") : tr("Нагрузка пишется вместе со снимками онлайна.")}</Empty>}
                  </div>
                </Card>

                {/* ---- сообщения ---- */}
                <Card title={tr("Сообщения")} sub={tr("Отправлено за шаг, без удалённых у всех")}>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.timeline} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={2}>
                        {grid}
                        <XAxis dataKey="t" tickFormatter={tFmt} minTickGap={28} {...axis} />
                        <YAxis allowDecimals={false} width={36} {...axis} />
                        <Tooltip content={<ChartTip labelFmt={tFmt} />} cursor={{ fill: pal.grid, fillOpacity: 0.35 }} />
                        <Bar name={tr("сообщений")} dataKey="messages" fill={pal.s1} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* ---- по часам суток ---- */}
                <Card title={tr("Активность по часам")} sub={tr("Сообщения за 30 дней по часу суток, ваше время")}>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.hours} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={2}>
                        {grid}
                        <XAxis dataKey="hour" tickFormatter={(h: number) => `${h}`} interval={2} {...axis} />
                        <YAxis allowDecimals={false} width={36} {...axis} />
                        <Tooltip content={<ChartTip labelFmt={(h) => `${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00`} />} cursor={{ fill: pal.grid, fillOpacity: 0.35 }} />
                        <Bar name={tr("сообщений")} dataKey="messages" fill={pal.s1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </div>

              {/* ---- по дням: разные величины — отдельные графики, без второй оси ---- */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Подписи — русские ключи словаря, переводятся при показе. */}
                {([
                  { key: "registrations", title: "Регистрации", sub: "Новых пользователей в день", empty: false },
                  { key: "writers", title: "Писали сообщения", sub: "Разных людей в день", empty: false },
                  { key: "peak_online", title: "Пик онлайна по дням", sub: "Максимум одновременно", empty: !hasDailyPeaks },
                ] as const).map((c) => (
                  <Card key={c.key} title={tr(c.title)} sub={tr("{sub}, 30 дней", { sub: tr(c.sub) })}>
                    <div className="relative h-44">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.daily} margin={{ top: 6, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
                          {grid}
                          <XAxis dataKey="t" tickFormatter={dayFmt} minTickGap={22} {...axis} />
                          <YAxis allowDecimals={false} width={32} {...axis} />
                          <Tooltip content={<ChartTip labelFmt={(t) => new Date(t).toLocaleDateString(getLang(), { day: "numeric", month: "long", weekday: "short" })} />} cursor={{ fill: pal.grid, fillOpacity: 0.35 }} />
                          <Bar name={tr(c.title).toLowerCase()} dataKey={c.key} fill={pal.s1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                        </BarChart>
                      </ResponsiveContainer>
                      {c.empty && <Empty>{tr("Появится, когда накопятся снимки за целый день.")}</Empty>}
                    </div>
                  </Card>
                ))}
              </div>

              <p className="text-caption text-subtle pb-4">
                {tr("«В сети» — приложение открыто на экране; «на связи» — сокет открыт, в том числе свёрнутым приложением. Боты не считаются.")}
              </p>
            </>
          )}
          </>}
        </div>
      </div>
    </div>
  );
}
