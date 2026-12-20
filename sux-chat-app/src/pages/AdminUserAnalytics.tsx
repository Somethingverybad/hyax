import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Clock,
  Coins,
  ExternalLink,
  Flame,
  MessageSquare,
  Phone,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import VibeRank from "@/components/VibeRank";
import { useVibeLevels } from "@/lib/vibeLevels";
import { monitoredVibe } from "@/lib/vibeState";
import Identicon from "@/components/Identicon";
import { normUniqueStyle, VibeUniquePill } from "@/components/Vibometer";
import {
  api,
  type AdminUserMetricRow,
  type AdminPremiumSource,
  type AdminUserMetricsDetail,
} from "@/api/client";
import { getLang, t as tr } from "@/lib/i18n";

export interface MetricsPalette {
  s1: string;
  s2: string;
  good: string;
  warn: string;
  crit: string;
  grid: string;
  axis: string;
  surface: string;
}

type UserRange = "7d" | "30d" | "90d" | "all";
type SortKey = "vibe" | "pzd" | "time" | "messages" | "last_seen";

const USER_RANGES: { id: UserRange; label: string }[] = [
  { id: "7d", label: "7 дней" },
  { id: "30d", label: "30 дней" },
  { id: "90d", label: "90 дней" },
  { id: "all", label: "Всё время" },
];

const SORT_OPTIONS: { id: SortKey; label: string }[] = [
  { id: "vibe", label: "Вайб" },
  { id: "pzd", label: "PZD" },
  { id: "time", label: "Время" },
  { id: "messages", label: "Сообщ." },
  { id: "last_seen", label: "Недавно" },
];

const WEEKDAYS_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_KO = ["월", "화", "수", "목", "금", "토", "일"];

export function weekdayShort(wd: number): string {
  const l = getLang();
  const arr = l === "en" ? WEEKDAYS_EN : l === "ko" ? WEEKDAYS_KO : WEEKDAYS_RU;
  return arr[wd] ?? String(wd);
}

export function fmtMinutes(min: number | null | undefined): string {
  if (min == null) return "—";
  const m = Math.round(min);
  if (m <= 0) return tr("{m} мин", { m: 0 });
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return tr("{d} д {h} ч", { d, h: rh });
  }
  return h > 0 ? tr("{h} ч {m} мин", { h, m: rem }) : tr("{m} мин", { m: rem });
}

const VIBE_KIND_LABEL: Record<string, string> = {
  profile: "Профиль",
  saved: "Сохранёнки",
  playlist_like: "Плейлисты",
  idea_like: "Лайки идей",
  idea_vote: "Голоса идей",
  pet_care: "Питомцы",
  referral: "Рефералы",
  admin: "Админ",
  report: "Жалобы",
};

const PZD_KIND_LABEL: Record<string, string> = {
  vibe_milestone: "За вайб",
  lava_topup: "Пополнение",
  pet_buy: "Покупка питомца",
  pet_gift: "Подарок питомца",
  pet_expedition: "Поход питомца",
  admin: "Админ",
  refund: "Возврат",
};

const PLATFORM_LABELS: Record<string, string> = {
  ios: "iOS",
  android: "Android",
  desktop: "Desktop",
  web: "Web",
};

const nfByLang: Record<string, Intl.NumberFormat> = {};
const nf = () => {
  const l = getLang();
  return nfByLang[l] || (nfByLang[l] = new Intl.NumberFormat(l));
};
const fmt = (n: number | null | undefined) => (n == null ? "—" : nf().format(n));
const dayFmt = (t: number) => new Date(t).toLocaleDateString(getLang(), { day: "2-digit", month: "2-digit" });
const fullDayFmt = (t: number) =>
  new Date(t).toLocaleDateString(getLang(), { day: "numeric", month: "long", weekday: "short" });
const timeAt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(getLang(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

const PAGE_SIZE = 150;
function premiumMethod(source: AdminPremiumSource) {
  switch (source.kind) {
    case "admin": return tr("Выдано администратором");
    case "role": return tr("Роль Premium");
    case "pet": return tr("Находка питомца");
    case "pzd": return tr("Покупка за PZD");
    case "simulation": return tr("Имитация покупки");
    case "purchase":
    case "gift": {
      const methods: Record<string, string> = {
        lava: "Lava.top", yookassa: "ЮKassa", yookassa_sbp: "ЮKassa · СБП", yookassa_tpay: "ЮKassa · T-Pay",
      };
      const provider = methods[source.provider || ""];
      return [source.kind === "gift" ? tr("Подарок") : tr("Покупка"), provider].filter(Boolean).join(" · ");
    }
    default: return tr("Источник не указан");
  }
}

function accessDate(iso: string) {
  return new Date(iso).toLocaleDateString(getLang(), { day: "2-digit", month: "2-digit", year: "numeric" });
}

function premiumTerm(source: AdminPremiumSource) {
  if (source.until) return tr("до {date}", { date: accessDate(source.until) });
  return source.kind === "role" ? tr("Пока действует роль") : tr("Бессрочно");
}

function PremiumDetails({ sources }: { sources: AdminPremiumSource[] }) {
  return (
    <div className="mt-3 border-t border-border pt-2">
      <h3 className="text-small font-semibold text-foreground">WYX Premium</h3>
      {sources.map((source, index) => {
        const period = source.period === "ONE_TIME" ? tr("Разовая оплата")
          : source.period === "MONTHLY" ? tr("Месячный тариф")
          : source.period === "PERIOD_YEAR" ? tr("Годовой тариф") : null;
        return (
          <div key={index} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5 text-small">
            <div>
              <div className="font-medium">{premiumMethod(source)}</div>
              <div className="text-caption text-subtle">{[period, source.since && tr("с {date}", { date: accessDate(source.since) })].filter(Boolean).join(" · ")}</div>
            </div>
            <span className="rounded-md bg-primary/10 px-2 py-1 text-caption font-semibold tabular-nums">{premiumTerm(source)}</span>
          </div>
        );
      })}
    </div>
  );
}

function Card({ title, sub, right, children }: { title?: string; sub?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="ui-card rounded-lg bg-surface-2 border border-border p-4">
      {title && (
        <header className="mb-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-h2 text-foreground">{title}</h2>
            {sub && <p className="text-caption text-subtle mt-0.5">{sub}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

function MiniTile({ icon: Icon, label, value, sub, color }: {
  icon: typeof Users;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  color?: string;
}) {
  return (
    <div className="ui-card rounded-lg bg-surface-2 border border-border p-3 min-w-0">
      <div className="flex items-center gap-1.5 text-caption text-subtle">
        <Icon className="w-3.5 h-3.5 shrink-0" style={color ? { color } : undefined} />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 text-[24px] leading-tight font-semibold text-foreground tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-caption text-subtle leading-snug">{sub}</div>}
    </div>
  );
}

function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-caption text-subtle">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3 h-1.5 rounded-sm" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

function Tip({ active, payload, label, labelFmt, unit }: {
  active?: boolean;
  payload?: { name: string; value: number | null; color: string }[];
  label?: number;
  labelFmt: (v: number) => string;
  unit?: string;
}) {
  if (!active || !payload?.length || label == null) return null;
  return (
    <div className="rounded-md border border-border bg-background/95 px-2.5 py-1.5 shadow-lg text-caption">
      <div className="text-subtle mb-0.5">{labelFmt(label)}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-1.5 text-foreground">
          <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
          <span className="text-subtle">{p.name}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">
            {p.value == null ? "—" : `${nf().format(p.value)}${unit || ""}`}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function AdminUserAnalytics({
  pal,
  selectedUserId,
  onSelectUser,
}: {
  pal: MetricsPalette;
  selectedUserId: string | null;
  onSelectUser: (id: string) => void;
}) {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("vibe");
  const [range, setRange] = useState<UserRange>("30d");
  const [users, setUsers] = useState<AdminUserMetricRow[]>([]);
  const [totalUsers, setTotalUsers] = useState(0);
  const [premiumOnly, setPremiumOnly] = useState(false);
  const [counts, setCounts] = useState({ all: 0, premium: 0 });
  const [offset, setOffset] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [detail, setDetail] = useState<AdminUserMetricsDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showTx, setShowTx] = useState(false);

  // Загрузка списка пользователей (с коротким дебаунсом на поиск)
  useEffect(() => {
    let off = false;
    const timer = window.setTimeout(() => {
      setListLoading(true);
      api.getAdminUsersMetrics({ q: q.trim() || undefined, sort, limit: PAGE_SIZE, premium: premiumOnly, offset })
        .then((res) => {
          if (off) return;
          setCounts({ all: res.total_all ?? res.total, premium: res.premium_count ?? 0 });
          setUsers(res.users || []);
          setTotalUsers(res.total || 0);
          if (offset && offset >= res.total) setOffset(0);
        })
        .catch((e) => {
          if (!off) setErr((e as Error)?.message || tr("Не удалось загрузить"));
        })
        .finally(() => {
          if (!off) setListLoading(false);
        });
    }, q ? 220 : 0);
    return () => {
      off = true;
      window.clearTimeout(timer);
    };
  }, [q, sort, premiumOnly, offset]);

  useEffect(() => {
    if (!users.length || listLoading) return;
    if (!selectedUserId || (premiumOnly && users.every((u) => u.is_premium && u.id !== selectedUserId))) {
      onSelectUser(users[0].id);
    }
  }, [users, premiumOnly, listLoading, selectedUserId, onSelectUser]);

  // Загрузка детальных графиков выбранного пользователя
  useEffect(() => {
    if (!selectedUserId) return;
    let off = false;
    setDetailLoading(true);
    setShowTx(false);
    api.getAdminUserMetricsDetail(selectedUserId, range, -new Date().getTimezoneOffset())
      .then((res) => {
        if (!off) {
          setDetail(res);
          setErr(null);
        }
      })
      .catch((e) => {
        if (!off) setErr((e as Error)?.message || tr("Не удалось загрузить"));
      })
      .finally(() => {
        if (!off) setDetailLoading(false);
      });
    return () => { off = true; };
  }, [selectedUserId, range]);

  const axis = useMemo(() => ({ stroke: pal.axis, fontSize: 11, tickLine: false, axisLine: false } as const), [pal.axis]);
  const grid = <CartesianGrid vertical={false} stroke={pal.grid} strokeOpacity={0.6} />;
  const gold = "#eab308";
  const violet = "#8b5cf6";

  const sum = detail?.summary;
  const usr = detail?.user;
  const levels = useVibeLevels();
  const current = usr && monitoredVibe(usr, levels);
  const hasScreenTime = (sum?.active_min_period ?? 0) > 0;
  const vibeBreakdownEntries = useMemo(
    () => Object.entries(detail?.vibe_breakdown || {}).filter(([, v]) => v !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])),
    [detail?.vibe_breakdown],
  );
  const pzdBreakdownEntries = useMemo(
    () => Object.entries(detail?.pzd_breakdown || {}).sort((a, b) => (b[1].earned + b[1].spent) - (a[1].earned + a[1].spent)),
    [detail?.pzd_breakdown],
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[310px,1fr] gap-3 items-start">
      {/* Левая колонка: выбор пользователя */}
      <Card
        title={tr("Пользователи · {n}", { n: fmt(totalUsers) })}
        sub={tr("Выберите человека, чтобы открыть графики вайба, PZD и активности")}
      >
        <div className="flex gap-1 p-1 rounded-lg bg-surface-3 mb-2">
          {[false, true].map((only) => (
            <button key={String(only)} type="button" aria-pressed={only === premiumOnly}
              onClick={() => { if (only !== premiumOnly) { setUsers([]); setListLoading(true); setPremiumOnly(only); setOffset(0); } }}
              className={`flex-1 h-9 rounded-md text-small font-medium ${only === premiumOnly ? "bg-primary text-primary-foreground" : "text-subtle"}`}>
              {only ? "Premium" : tr("Все")} · {fmt(only ? counts.premium : counts.all)}
            </button>
          ))}
        </div>
        <div className="relative mb-2">
          <Search className="w-4 h-4 text-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={q}
            onChange={(e) => { setOffset(0); setQ(e.target.value); }}
            placeholder={tr("Поиск по @нику…")}
            className="w-full h-9 pl-8 pr-3 rounded-md bg-background border border-border text-small text-foreground outline-none focus:border-primary"
          />
        </div>
        <div className="flex flex-wrap gap-1 mb-2.5">
          {SORT_OPTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => { setOffset(0); setSort(s.id); }}
              className={`px-2 h-6 rounded text-[11px] font-medium border transition-colors ${
                sort === s.id
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-surface-3/60 text-subtle border-border hover:text-foreground"
              }`}
            >
              {tr(s.label)}
            </button>
          ))}
        </div>

        <div key={offset} className="max-h-[420px] lg:max-h-[720px] overflow-y-auto -mx-2 px-2 space-y-0.5">
          {listLoading && !users.length ? (
            <p className="text-small text-subtle py-4 text-center">{tr("загружаю…")}</p>
          ) : !users.length ? (
            <p className="text-small text-subtle py-4 text-center">{tr("Никого не найдено")}</p>
          ) : (
            users.map((u) => {
              const active = u.id === selectedUserId;
              const { level } = monitoredVibe(u, levels);
              const sources = u.premium_sources ?? [];
              const source = sources[0];
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => onSelectUser(u.id)}
                  className={`w-full flex items-center gap-2.5 px-2 py-2 rounded-lg text-left transition-colors ${
                    active ? "bg-primary/15 ring-1 ring-primary/50" : "hover:bg-surface-3/70"
                  }`}
                >
                  <span className="relative shrink-0">
                    <Identicon id={u.id} avatarUrl={u.avatar_url} className="w-8 h-8" />
                    {(u.online_active || u.online_connected) && (
                      <span
                        className="absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full border-2 border-[hsl(var(--surface-2))]"
                        style={{ background: u.online_active ? pal.good : pal.axis }}
                      />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="text-small font-medium text-foreground truncate">{u.username}</span>
                      {u.is_premium && <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-amber-500/15 text-amber-600 dark:text-amber-300 rounded">Premium</span>}
                    </span>
                    {source && (
                      <span className="block text-caption leading-snug text-foreground/80">
                        {premiumTerm(source)} · {premiumMethod(source)}
                        {sources.length > 1 && <span className="text-subtle"> +{sources.length - 1}</span>}
                      </span>
                    )}
                    {level && <span className="block truncate text-caption font-medium" style={{ color: level.color }}>{tr(level.name)}</span>}
                    <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-subtle tabular-nums">
                      <span>✨ {fmt(u.vibe)}</span>
                      <span>🪙 {fmt(u.pzd_balance)}</span>
                      {u.active_min_30d > 0 ? (
                        <span>⏱ {fmtMinutes(u.active_min_30d)}</span>
                      ) : u.messages_30d > 0 ? (
                        <span>💬 {fmt(u.messages_30d)}</span>
                      ) : null}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
        {totalUsers > PAGE_SIZE && (
          <div className="mt-2 flex items-center justify-between text-caption">
            <button type="button" className="h-9 disabled:opacity-40" disabled={!offset || listLoading} onClick={() => setOffset(offset - PAGE_SIZE)}>{tr("Предыдущая")}</button>
            <span>{offset + 1}–{Math.min(offset + PAGE_SIZE, totalUsers)}</span>
            <button type="button" className="h-9 disabled:opacity-40" disabled={offset + PAGE_SIZE >= totalUsers || listLoading} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr("Следующая")}</button>
          </div>
        )}
      </Card>

      {/* Правая колонка: персональный дашборд */}
      <div className="space-y-3 min-w-0">
        {err && (
          <Card>
            <p className="text-body text-foreground">{err}</p>
          </Card>
        )}

        {!detail && detailLoading && (
          <Card>
            <p className="text-small text-subtle py-12 text-center">{tr("Загружаю статистику пользователя…")}</p>
          </Card>
        )}

        {detail && usr && sum && (!premiumOnly || users.some((u) => u.id === usr.id)) && (
          <>
            {/* Шапка пользователя + выбор периода */}
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="relative shrink-0">
                    <Identicon id={usr.id} avatarUrl={usr.avatar_url} className="w-12 h-12" />
                    {(usr.online_now.active || usr.online_now.connected) && (
                      <span
                        className="absolute right-0 bottom-0 w-3.5 h-3.5 rounded-full border-2 border-[hsl(var(--surface-2))]"
                        style={{ background: usr.online_now.active ? pal.good : pal.axis }}
                      />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="text-h2 text-foreground truncate">{usr.username}</h2>
                      {current?.premium && (
                        <span className="text-[10px] uppercase font-semibold rounded px-1.5 py-0.5 bg-amber-500/20 text-amber-400">
                          Premium
                        </span>
                      )}
                      {usr.role === "admin" && (
                        <span className="text-[10px] uppercase rounded px-1.5 py-0.5 bg-surface-3 text-subtle">
                          {tr("админ")}
                        </span>
                      )}
                      {current?.level && (
                        <span className="text-caption font-medium" style={{ color: current.level.color }}>
                          <VibeRank level={current.level} />
                        </span>
                      )}
                      {usr.vibe_title && (
                        <VibeUniquePill title={usr.vibe_title} style={normUniqueStyle(usr.vibe_badge_style)} compact />
                      )}
                    </div>
                    <p className="text-caption text-subtle mt-0.5">
                      {usr.online_now.active
                        ? tr("Сейчас на экране")
                        : usr.online_now.connected
                          ? tr("Сейчас в фоне")
                          : `${tr("Был в сети")}: ${timeAt(usr.last_seen)}`}
                      {usr.created_at ? ` · ${tr("с")} ${new Date(usr.created_at).toLocaleDateString(getLang())}` : ""}
                    </p>
                    {usr.devices.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {usr.devices.slice(0, 4).map((d, i) => (
                          <span
                            key={`${d.platform}-${i}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-3 border border-border text-[11px] text-subtle"
                          >
                            <span className="text-foreground font-medium">{PLATFORM_LABELS[d.platform] || d.platform || "?"}</span>
                            {d.app_build > 0 && <span className="tabular-nums">#{d.app_build}</span>}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-md border border-border bg-surface-3 p-0.5" role="tablist">
                    {USER_RANGES.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        role="tab"
                        aria-selected={range === r.id}
                        onClick={() => setRange(r.id)}
                        className={`px-2.5 h-7 rounded text-caption font-medium transition-colors ${
                          range === r.id ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-surface-2"
                        }`}
                      >
                        {tr(r.label)}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/u/${encodeURIComponent(usr.username)}`)}
                    className="h-8 px-2.5 rounded-md border border-border bg-surface-3 text-caption font-medium text-foreground inline-flex items-center gap-1 hover:bg-surface-2"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {tr("Профиль")}
                  </button>
                </div>
              </div>
              {!!usr.premium_sources?.length && <PremiumDetails sources={usr.premium_sources} />}
            </Card>

            {/* 4 KPI-плитки */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
              <MiniTile
                icon={Sparkles}
                color={pal.s1}
                label={tr("Вайбометр")}
                value={fmt(usr.vibe)}
                sub={
                  sum.vibe_delta_period !== 0
                    ? `${sum.vibe_delta_period > 0 ? "+" : ""}${fmt(sum.vibe_delta_period)} ${tr("за период")}`
                    : tr("без изменений за период")
                }
              />
              <MiniTile
                icon={Coins}
                color={gold}
                label="PZD"
                value={fmt(usr.pzd_balance)}
                sub={`+${fmt(sum.pzd_earned_period)} / −${fmt(sum.pzd_spent_period)} ${tr("за период")}`}
              />
              <MiniTile
                icon={Clock}
                color={violet}
                label={tr("Время в приложении")}
                value={hasScreenTime ? fmtMinutes(sum.active_min_period) : fmtMinutes(sum.est_session_min_period)}
                sub={
                  hasScreenTime
                    ? `${tr("в среднем")} ${fmtMinutes(sum.avg_active_min_per_day)}/${tr("акт. день")}${sum.calls_count_period ? ` · 📞 ${sum.calls_min_period} ${tr("мин")}` : ""}`
                    : `${tr("оценка по переписке")} · ${fmt(sum.messages_period)} ${tr("сообщ.")}`
                }
              />
              <MiniTile
                icon={Flame}
                color={pal.s2}
                label={tr("Чаще всего заходит")}
                value={
                  sum.peak_hour != null
                    ? `${String(sum.peak_hour).padStart(2, "0")}:00`
                    : "—"
                }
                sub={
                  <>
                    {sum.peak_weekday != null ? `${tr("Пик")}: ${weekdayShort(sum.peak_weekday)} · ` : ""}
                    {tr("активных дней")}: {fmt(sum.active_days_period)}/{detail.days_count}
                  </>
                }
              />
            </div>

            {/* 1. График Вайбометра */}
            <Card
              title={tr("График вайбометра")}
              sub={tr("Накопительный вайб и дневной прирост за выбранный период")}
            >
              <Legend items={[{ color: pal.s1, label: tr("вайб") }, { color: pal.good, label: tr("прирост за день") }]} />
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={detail.vibe_series} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                    {grid}
                    <XAxis dataKey="t" tickFormatter={dayFmt} minTickGap={24} {...axis} />
                    <YAxis yAxisId="left" allowDecimals={false} width={44} {...axis} />
                    <YAxis yAxisId="right" orientation="right" allowDecimals={false} width={36} {...axis} />
                    <Tooltip content={<Tip labelFmt={fullDayFmt} />} cursor={{ stroke: pal.axis, strokeWidth: 1 }} />
                    <Bar yAxisId="right" name={tr("прирост за день")} dataKey="delta" fill={pal.good} fillOpacity={0.55} radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />
                    <Area yAxisId="left" name={tr("вайб")} dataKey="vibe" type="monotone" stroke={pal.s1} strokeWidth={2} fill={pal.s1} fillOpacity={0.14} dot={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              {vibeBreakdownEntries.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {vibeBreakdownEntries.map(([k, v]) => (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-surface-3 border border-border text-caption tabular-nums"
                    >
                      <span className="text-subtle">{tr(VIBE_KIND_LABEL[k] || k)}:</span>
                      <strong className={v >= 0 ? "text-emerald-400" : "text-red-400"}>
                        {v > 0 ? `+${fmt(v)}` : fmt(v)}
                      </strong>
                    </span>
                  ))}
                </div>
              )}
            </Card>

            {/* 2. График PZD */}
            <Card
              title={tr("График PZD")}
              sub={tr("Динамика баланса, начисления и траты за период")}
              right={
                detail.pzd_recent.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowTx((v) => !v)}
                    className="text-caption text-primary hover:underline shrink-0"
                  >
                    {showTx ? tr("Скрыть операции") : tr("Операции ({n})", { n: detail.pzd_recent.length })}
                  </button>
                ) : undefined
              }
            >
              <Legend
                items={[
                  { color: gold, label: tr("баланс PZD") },
                  { color: pal.good, label: tr("начислено") },
                  { color: pal.s2, label: tr("потрачено") },
                ]}
              />
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={detail.pzd_series} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                    {grid}
                    <XAxis dataKey="t" tickFormatter={dayFmt} minTickGap={24} {...axis} />
                    <YAxis yAxisId="left" allowDecimals={false} width={40} {...axis} />
                    <YAxis yAxisId="right" orientation="right" allowDecimals={false} width={32} {...axis} />
                    <Tooltip content={<Tip labelFmt={fullDayFmt} />} cursor={{ stroke: pal.axis, strokeWidth: 1 }} />
                    <Bar yAxisId="right" name={tr("начислено")} dataKey="earned" fill={pal.good} fillOpacity={0.65} radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
                    <Bar yAxisId="right" name={tr("потрачено")} dataKey="spent" fill={pal.s2} fillOpacity={0.65} radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
                    <Area yAxisId="left" name={tr("баланс PZD")} dataKey="balance" type="monotone" stroke={gold} strokeWidth={2} fill={gold} fillOpacity={0.14} dot={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              {pzdBreakdownEntries.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {pzdBreakdownEntries.map(([k, v]) => (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-surface-3 border border-border text-caption tabular-nums"
                    >
                      <span className="text-subtle">{tr(PZD_KIND_LABEL[k] || k)}:</span>
                      {v.earned > 0 && <strong className="text-emerald-400">+{fmt(v.earned)}</strong>}
                      {v.spent > 0 && <strong className="text-orange-400">−{fmt(v.spent)}</strong>}
                    </span>
                  ))}
                </div>
              )}
              {showTx && detail.pzd_recent.length > 0 && (
                <ul className="mt-3 pt-2 border-t border-border divide-y divide-border/60 max-h-56 overflow-y-auto text-caption">
                  {detail.pzd_recent.map((tx) => (
                    <li key={tx.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="text-foreground truncate">
                        {tr(PZD_KIND_LABEL[tx.kind] || tx.kind)}
                        {tx.meta?.species ? ` · ${String(tx.meta.species)}` : ""}
                        {tx.meta?.to_username ? ` → @${String(tx.meta.to_username)}` : ""}
                      </span>
                      <span className="flex items-center gap-3 shrink-0 tabular-nums">
                        <span className="text-subtle">{timeAt(tx.at)}</span>
                        <strong className={tx.amount >= 0 ? "text-emerald-400" : "text-orange-400"}>
                          {tx.amount > 0 ? `+${tx.amount}` : tx.amount} PZD
                        </strong>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {/* 3. Время в приложении по дням */}
            <Card
              title={tr("Время в приложении и сообщения по дням")}
              sub={
                detail.tracking_since
                  ? tr("Точный учёт времени на экране идёт с {time}; для прошлых дней показана оценка по сессиям переписки", {
                      time: timeAt(detail.tracking_since),
                    })
                  : tr("Точный учёт времени на экране запускается с минуты обновления; показана оценка по переписке")
              }
            >
              <Legend
                items={[
                  { color: pal.s1, label: tr("на экране (мин)") },
                  { color: violet, label: tr("оценка по чатам (мин)") },
                  { color: pal.s2, label: tr("сообщений") },
                ]}
              />
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={detail.activity_daily} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
                    {grid}
                    <XAxis dataKey="t" tickFormatter={dayFmt} minTickGap={24} {...axis} />
                    <YAxis yAxisId="left" allowDecimals={false} width={40} {...axis} />
                    <YAxis yAxisId="right" orientation="right" allowDecimals={false} width={36} {...axis} />
                    <Tooltip content={<Tip labelFmt={fullDayFmt} />} cursor={{ fill: pal.grid, fillOpacity: 0.25 }} />
                    <Bar yAxisId="left" name={tr("на экране (мин)")} dataKey="active_min" fill={pal.s1} radius={[3, 3, 0, 0]} maxBarSize={16} isAnimationActive={false} />
                    <Bar yAxisId="left" name={tr("оценка по чатам (мин)")} dataKey="est_min" fill={violet} fillOpacity={0.45} radius={[3, 3, 0, 0]} maxBarSize={16} isAnimationActive={false} />
                    <Line yAxisId="right" name={tr("сообщений")} dataKey="messages" type="monotone" stroke={pal.s2} strokeWidth={2} dot={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-3 text-caption text-subtle">
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="w-3.5 h-3.5" />
                  {tr("Всего сообщений")}: <strong className="text-foreground tabular-nums">{fmt(sum.messages_total)}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5" />
                  {tr("Звонков за период")}: <strong className="text-foreground tabular-nums">{fmt(sum.calls_count_period)}</strong>
                  {sum.calls_min_period > 0 ? ` (${fmtMinutes(sum.calls_min_period)})` : ""}
                </span>
                {sum.connected_min_period > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {tr("Вкл. фон (на связи)")}: <strong className="text-foreground tabular-nums">{fmtMinutes(sum.connected_min_period)}</strong>
                  </span>
                )}
              </div>
            </Card>

            {/* 4 & 5. Когда чаще всего заходит: по часам суток + по дням недели */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              <Card
                title={tr("Когда чаще всего заходит · по часам")}
                sub={
                  sum.peak_hour != null
                    ? tr("Пик активности в {h}:00–{h2}:00 (ваше время)", {
                        h: String(sum.peak_hour).padStart(2, "0"),
                        h2: String((sum.peak_hour + 1) % 24).padStart(2, "0"),
                      })
                    : tr("Активность по часу суток, ваше время")
                }
              >
                <Legend items={[{ color: pal.s1, label: tr("на экране (мин)") }, { color: pal.s2, label: tr("сообщений") }]} />
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={detail.activity_by_hour} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={2}>
                      {grid}
                      <XAxis dataKey="hour" tickFormatter={(h: number) => `${h}`} interval={2} {...axis} />
                      <YAxis allowDecimals={false} width={34} {...axis} />
                      <Tooltip
                        content={<Tip labelFmt={(h) => `${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00`} />}
                        cursor={{ fill: pal.grid, fillOpacity: 0.3 }}
                      />
                      <Bar name={tr("на экране (мин)")} dataKey="active_min" fill={pal.s1} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                      <Bar name={tr("сообщений")} dataKey="messages" fill={pal.s2} fillOpacity={0.75} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card
                title={tr("Когда чаще всего заходит · по дням недели")}
                sub={
                  sum.peak_weekday != null
                    ? tr("Самый активный день: {day}", { day: weekdayShort(sum.peak_weekday) })
                    : tr("Распределение активности по дням недели")
                }
              >
                <Legend items={[{ color: pal.s1, label: tr("на экране (мин)") }, { color: pal.s2, label: tr("сообщений") }]} />
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={detail.activity_by_weekday} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={6}>
                      {grid}
                      <XAxis dataKey="weekday" tickFormatter={weekdayShort} {...axis} />
                      <YAxis allowDecimals={false} width={34} {...axis} />
                      <Tooltip content={<Tip labelFmt={weekdayShort} />} cursor={{ fill: pal.grid, fillOpacity: 0.3 }} />
                      <Bar name={tr("на экране (мин)")} dataKey="active_min" fill={pal.s1} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
                      <Bar name={tr("сообщений")} dataKey="messages" fill={pal.s2} fillOpacity={0.75} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
