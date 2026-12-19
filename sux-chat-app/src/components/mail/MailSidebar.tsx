import { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  Copy,
  Inbox,
  KeyRound,
  Loader2,
  Mail,
  MailPlus,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { type WyxMailContact, type WyxMailFilter, type WyxMailOverview } from "@/api/client";
import { writeClipboard } from "@/lib/clipboard";
import { confirmDialog } from "@/lib/confirm";
import { getLang, t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useMint, MintIcon } from "@/themes/mint";
import { useIsMobile } from "@/hooks/use-mobile";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

interface MailSidebarProps {
  overview: WyxMailOverview | null;
  loading: boolean;
  syncing: boolean;
  selectedPeer: string | null;
  filter: WyxMailFilter;
  aliasFilter: string;
  searchQuery: string;
  showChatsSwitch?: boolean;
  onSwitchToChats?: () => void;
  onBack?: () => void;
  onSelectPeer: (peer: string) => void;
  onFilterChange: (next: WyxMailFilter) => void;
  onAliasChange: (alias: string) => void;
  onSearchChange: (q: string) => void;
  onCompose: () => void;
  onOpenSettings: () => void;
  onOpenSetup: () => void;
  onOpenCreateBox?: () => void;
  onSync: () => void;
  onMarkAllRead: () => void;
  onToggleArchivePeer: (peer: string, currentlyArchived: boolean) => void;
  onDeletePeer: (peer: string) => void;
}

const AVATAR_PALETTE = [
  "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/30",
  "bg-sky-500/20 text-sky-800 dark:text-sky-300 border-sky-500/30",
  "bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/30",
  "bg-violet-500/20 text-violet-800 dark:text-violet-300 border-violet-500/30",
  "bg-rose-500/20 text-rose-800 dark:text-rose-300 border-rose-500/30",
  "bg-teal-500/20 text-teal-800 dark:text-teal-300 border-teal-500/30",
];

export function mailAvatarColor(peer: string): string {
  let h = 0;
  for (let i = 0; i < peer.length; i++) h = (h * 31 + peer.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}

export function mailInitials(name: string, peer: string): string {
  const src = (name || peer.split("@")[0] || "?").trim();
  const parts = src.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
  return src.slice(0, 2).toUpperCase() || "@";
}

function formatMailListTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const locale = getLang() === "ko" ? "ko-KR" : getLang() === "en" ? "en-US" : "ru-RU";
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}

export default function MailSidebar({
  overview,
  loading,
  syncing,
  selectedPeer,
  filter,
  aliasFilter,
  searchQuery,
  showChatsSwitch,
  onSwitchToChats,
  onBack,
  onSelectPeer,
  onFilterChange,
  onAliasChange,
  onSearchChange,
  onCompose,
  onOpenSettings,
  onOpenSetup,
  onOpenCreateBox,
  onSync,
  onMarkAllRead,
  onToggleArchivePeer,
  onDeletePeer,
}: MailSidebarProps) {
  const isMobileLayout = useIsMobile();
  const mintTheme = useMint();
  const mint = mintTheme && isMobileLayout;
  const desktopMint = mintTheme && isMobileLayout === false;

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSwitcherOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  const hasMailbox = !!overview?.has_mailbox;
  const contacts = overview?.contacts || [];
  const aliases = overview?.aliases || [];
  const exactBoxes = (overview?.mailboxes || []).filter((b) => !b.is_catch_all);
  const boxMap = new Map(exactBoxes.map((b) => [b.address.toLowerCase(), b]));
  const extraCatchAllAliases = aliases.filter((a) => !boxMap.has(a.address.toLowerCase()));
  const hasMultipleOrCanAdd =
    exactBoxes.length > 1 || aliases.length > 1 || !!overview?.can_multi_mailbox || !!overview?.can_create_mailbox;
  const activeAddrForCopy = aliasFilter || overview?.default_from || "";

  const copyText = async (val: string, label: string) => {
    if (!val) return;
    const ok = await writeClipboard(val);
    if (ok) toast.success(label);
    else toast.error(t("Не удалось скопировать"));
  };

  return (
    <div
      className={cn(
        "bg-background border-r border-border flex flex-col w-full md:w-80 lg:w-96 h-full min-h-0",
        desktopMint && "wyx-desktop-sidebar",
      )}
    >
      {/* Шапка модуля Почты */}
      <div className={mint ? "mint-glass mint-glass-over px-4 pt-2 pb-3 pad-safe-top shrink-0" : "px-4 pt-2 pb-3 pad-safe-top shrink-0"}>
        <div className={mint ? "flex items-center justify-between gap-2 min-h-[44px] pt-1" : "flex items-center justify-between gap-2 h-14 md:h-16"}>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {onBack && !showChatsSwitch && (
              <button
                type="button"
                onClick={onBack}
                className="w-9 h-9 -ml-1.5 rounded-full flex items-center justify-center text-subtle hover:text-foreground active:bg-surface-2 shrink-0"
                aria-label={t("Назад")}
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <div ref={switcherRef} className="min-w-0 relative">
              <div className={mint ? "mint-title truncate leading-tight" : "text-h2 md:text-[17px] font-semibold truncate leading-tight"}>
                {t("Почта")}
              </div>
              {hasMailbox && hasMultipleOrCanAdd ? (
                <div className="flex items-center gap-1 max-w-full">
                  <button
                    type="button"
                    onClick={() => setSwitcherOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary hover:underline max-w-full truncate"
                    title={t("Переключить почтовый ящик")}
                  >
                    <span className="truncate">
                      {aliasFilter || `${t("Все ящики")} (${exactBoxes.length || aliases.length})`}
                    </span>
                    <ChevronDown className={cn("w-3 h-3 shrink-0 transition-transform", switcherOpen && "rotate-180")} />
                  </button>
                  {activeAddrForCopy && (
                    <button
                      type="button"
                      onClick={() => void copyText(activeAddrForCopy, `${t("Адрес скопирован")}: ${activeAddrForCopy}`)}
                      className="p-0.5 text-subtle hover:text-foreground shrink-0"
                      title={t("Скопировать адрес")}
                    >
                      <Copy className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              ) : overview?.default_from ? (
                <button
                  type="button"
                  onClick={() => void copyText(overview.default_from, t("Адрес скопирован"))}
                  className="inline-flex items-center gap-1 text-[11.5px] text-subtle hover:text-foreground max-w-full truncate"
                  title={t("Скопировать адрес")}
                >
                  <span className="truncate">{overview.default_from}</span>
                  <Copy className="w-2.5 h-2.5 shrink-0 opacity-75" />
                </button>
              ) : null}

              {switcherOpen && (
                <div className="absolute left-0 top-full mt-1.5 z-50 w-72 max-h-[360px] overflow-y-auto rounded-2xl border border-border bg-card shadow-2xl p-1.5 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onAliasChange("");
                      setSwitcherOpen(false);
                    }}
                    className={cn(
                      "w-full rounded-xl px-2.5 py-2 flex items-center gap-2.5 text-left transition-colors",
                      !aliasFilter ? "bg-primary/12 text-foreground" : "hover:bg-surface-2 text-foreground",
                    )}
                  >
                    <span className="w-7 h-7 rounded-lg bg-primary/15 text-primary flex items-center justify-center shrink-0">
                      <Inbox className="w-3.5 h-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-small font-semibold truncate">{t("Все ящики")}</span>
                      <span className="block text-[11px] text-subtle truncate">
                        {t("Общая папка · {n} адр.", { n: exactBoxes.length || aliases.length })}
                      </span>
                    </span>
                    {(overview?.unread_count || 0) > 0 && (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10.5px] font-bold inline-flex items-center justify-center shrink-0">
                        {overview!.unread_count > 99 ? "99+" : overview!.unread_count}
                      </span>
                    )}
                    {!aliasFilter && <Check className="w-4 h-4 text-primary shrink-0" />}
                  </button>

                  <div className="h-px bg-border/60 my-1" />

                  {exactBoxes.map((mb) => {
                    const addr = mb.address.toLowerCase();
                    const active = aliasFilter === addr;
                    return (
                      <div
                        key={mb.id}
                        className={cn(
                          "w-full rounded-xl px-2.5 py-1.5 flex items-center gap-2 transition-colors",
                          active ? "bg-primary/12" : "hover:bg-surface-2",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onAliasChange(addr);
                            setSwitcherOpen(false);
                          }}
                          className="min-w-0 flex-1 text-left flex items-center gap-2"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1 text-small font-medium text-foreground truncate">
                              <span className="truncate">{mb.address}</span>
                              {mb.is_default_from && (
                                <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
                              )}
                            </span>
                            <span className="block text-[11px] text-subtle truncate">
                              {mb.display_name}
                            </span>
                          </span>
                          {(mb.unread_count || 0) > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10.5px] font-bold inline-flex items-center justify-center shrink-0">
                              {(mb.unread_count || 0) > 99 ? "99+" : mb.unread_count}
                            </span>
                          )}
                          {active && <Check className="w-4 h-4 text-primary shrink-0" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyText(mb.address, `${t("Адрес скопирован")}: ${mb.address}`);
                          }}
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-subtle hover:text-foreground hover:bg-surface-3 shrink-0"
                          title={t("Скопировать адрес")}
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}

                  {extraCatchAllAliases.map((al) => {
                    const active = aliasFilter === al.address;
                    return (
                      <button
                        key={al.address}
                        type="button"
                        onClick={() => {
                          onAliasChange(al.address);
                          setSwitcherOpen(false);
                        }}
                        className={cn(
                          "w-full rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition-colors",
                          active ? "bg-primary/12" : "hover:bg-surface-2",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-small font-medium text-foreground truncate">{al.address}</span>
                          <span className="block text-[10.5px] text-subtle">Catch-all *@wyx.su</span>
                        </span>
                        {al.unread_count > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10.5px] font-bold inline-flex items-center justify-center shrink-0">
                            {al.unread_count > 99 ? "99+" : al.unread_count}
                          </span>
                        )}
                        {active && <Check className="w-4 h-4 text-primary shrink-0" />}
                      </button>
                    );
                  })}

                  {overview?.can_create_mailbox && onOpenCreateBox && (
                    <>
                      <div className="h-px bg-border/60 my-1" />
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          onOpenCreateBox();
                        }}
                        className="w-full rounded-xl px-2.5 py-2 flex items-center gap-2 text-small font-semibold text-primary hover:bg-primary/10 transition-colors"
                      >
                        <MailPlus className="w-4 h-4 shrink-0" />
                        <span>{t("Добавить ящик @wyx.su")}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {hasMailbox && (overview?.unread_count || 0) > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="w-9 h-9 rounded-full flex items-center justify-center text-subtle hover:text-foreground active:bg-surface-2"
                title={t("Отметить все прочитанными")}
                aria-label={t("Отметить все прочитанными")}
              >
                <CheckCheck className="w-4 h-4" />
              </button>
            )}
            {hasMailbox && (
              <button
                type="button"
                onClick={onSync}
                disabled={syncing}
                className="w-9 h-9 rounded-full flex items-center justify-center text-subtle hover:text-foreground active:bg-surface-2 disabled:opacity-50"
                title={t("Проверить новые письма")}
                aria-label={t("Проверить новые письма")}
              >
                <RefreshCw className={cn("w-4 h-4", syncing && "animate-spin")} />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="w-9 h-9 rounded-full flex items-center justify-center text-subtle hover:text-foreground active:bg-surface-2"
              title={t("Настройки почты")}
              aria-label={t("Настройки почты")}
            >
              <Settings className="w-4 h-4" />
            </button>
            {hasMailbox && (
              mint ? (
                <button
                  type="button"
                  onClick={onCompose}
                  className="mint-lime w-[48px] h-[33px] flex items-center justify-center text-[26px] font-light leading-none pb-0.5 ml-0.5"
                  aria-label={t("Новое письмо")}
                  title={t("Новое письмо")}
                >
                  +
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCompose}
                  className="ui-plus w-10 h-10 md:w-9 md:h-9 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center active:brightness-90 hover:brightness-110 ml-0.5"
                  aria-label={t("Новое письмо")}
                  title={t("Новое письмо")}
                >
                  <Plus className="w-5 h-5" />
                </button>
              )
            )}
          </div>
        </div>

        {showChatsSwitch && onSwitchToChats && (
          <div
            className={
              mint
                ? "mt-[10px] p-1 rounded-full mint-card grid grid-cols-2 gap-1"
                : "mt-2 p-0.5 rounded-full bg-surface-2/90 border border-border grid grid-cols-2 gap-1"
            }
          >
            <button
              type="button"
              onClick={onSwitchToChats}
              className={
                mint
                  ? "h-[28px] rounded-full text-[12.7px] font-medium mint-ink inline-flex items-center justify-center active:opacity-75"
                  : "h-7 rounded-full text-small font-medium text-subtle hover:text-foreground inline-flex items-center justify-center"
              }
            >
              {t("Чаты")}
            </button>
            <button
              type="button"
              className={
                mint
                  ? "h-[28px] rounded-full text-[12.7px] font-semibold mint-lime inline-flex items-center justify-center gap-1.5"
                  : "h-7 rounded-full text-small font-semibold bg-primary text-primary-foreground inline-flex items-center justify-center gap-1.5"
              }
            >
              <span>{t("Почта")}</span>
              {(overview?.unread_count || 0) > 0 && (
                <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-black/20 text-[10.5px] font-bold inline-flex items-center justify-center">
                  {overview!.unread_count > 99 ? "99+" : overview!.unread_count}
                </span>
              )}
            </button>
          </div>
        )}

        {hasMailbox && (
          <>
            <label
              className={
                mint
                  ? "mint-pill mt-[10px] flex items-center gap-[10px] h-[40px] px-[14px] mint-muted"
                  : "ui-search mt-2 flex items-center gap-2 h-10 md:h-9 px-3 rounded-md bg-surface-1 md:bg-transparent md:border md:border-border text-subtle focus-within:ring-1 focus-within:ring-primary"
              }
            >
              {mint ? <MintIcon name="search" size={[15, 16]} /> : <Search className="w-4 h-4 shrink-0" />}
              <input
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={t("Поиск по адресу, теме или тексту")}
                className={
                  mint
                    ? "flex-1 min-w-0 bg-transparent outline-none text-[14px] text-foreground placeholder:text-[var(--mint-muted)]"
                    : "flex-1 min-w-0 bg-transparent outline-none text-small text-foreground placeholder:text-subtle"
                }
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  className="p-1 -mr-1 text-subtle hover:text-foreground"
                  aria-label={t("Очистить")}
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </label>

            {/* Фильтры */}
            <div
              className={
                mint
                  ? "mint-card mt-[10px] h-[44px] flex items-center gap-1.5 px-[10px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  : cn(
                      desktopMint && "wyx-desktop-filters",
                      "mt-2.5 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mx-4 px-4 pb-1",
                    )
              }
            >
              {(
                [
                  { id: "all" as const, label: t("Все"), count: 0 },
                  {
                    id: "unread" as const,
                    label: t("Непрочитанные"),
                    count: overview?.view_unread_count ?? overview?.unread_count ?? 0,
                  },
                  { id: "codes" as const, label: t("Коды"), count: overview?.codes_count || 0, icon: KeyRound },
                  { id: "sent" as const, label: t("Отправленные"), count: 0 },
                  { id: "archived" as const, label: t("Архив"), count: overview?.archived_count || 0 },
                ] as const
              ).map((item) => {
                const active = filter === item.id;
                const Icon = "icon" in item ? item.icon : undefined;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onFilterChange(item.id)}
                    aria-pressed={active}
                    className={
                      mint
                        ? `shrink-0 h-[26px] px-[12px] text-[12.5px] inline-flex items-center gap-1 ${active ? "mint-lime" : "mint-pill mint-ink"}`
                        : `ui-chip shrink-0 h-8 px-3 rounded-full text-small font-medium inline-flex items-center gap-1.5 transition-colors ${
                            active
                              ? "ui-chip-on bg-primary text-primary-foreground"
                              : "bg-surface-1 text-muted-foreground hover:text-foreground active:bg-surface-3"
                          }`
                    }
                  >
                    {Icon && <Icon className="w-3.5 h-3.5" />}
                    {item.label}
                    {item.count > 0 && (
                      <span
                        className={cn(
                          "min-w-[17px] h-[17px] px-1 rounded-full text-[10.5px] leading-none font-bold inline-flex items-center justify-center",
                          active ? "bg-black/20 text-current" : "bg-primary/20 text-primary",
                        )}
                      >
                        {item.count > 99 ? "99+" : item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Быстрая полоса переключения между своими ящиками @wyx.su */}
            {(aliases.length > 1 || overview?.can_create_mailbox) && (
              <div className="mt-2 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <button
                  type="button"
                  onClick={() => onAliasChange("")}
                  className={cn(
                    "shrink-0 h-6 px-2.5 rounded-full text-[11.5px] font-medium border transition-colors",
                    !aliasFilter
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-surface-2 text-subtle hover:text-foreground",
                  )}
                >
                  {t("Все ящики")}
                </button>
                {aliases.map((al) => {
                  const active = aliasFilter === al.address;
                  return (
                    <button
                      key={al.address}
                      type="button"
                      onClick={() => onAliasChange(active ? "" : al.address)}
                      className={cn(
                        "shrink-0 h-6 px-2.5 rounded-full text-[11.5px] font-medium border inline-flex items-center gap-1 transition-colors",
                        active
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-surface-2 text-subtle hover:text-foreground",
                      )}
                    >
                      <span>{al.address}</span>
                      {al.unread_count > 0 && (
                        <span className="text-[10px] font-bold opacity-90">({al.unread_count})</span>
                      )}
                    </button>
                  );
                })}
                {overview?.can_create_mailbox && onOpenCreateBox && (
                  <button
                    type="button"
                    onClick={onOpenCreateBox}
                    className="shrink-0 h-6 px-2 rounded-full text-[11.5px] font-semibold border border-dashed border-primary/50 text-primary hover:bg-primary/10 inline-flex items-center gap-1 transition-colors"
                    title={t("Добавить ящик @wyx.su")}
                  >
                    <Plus className="w-3 h-3" />
                    <span>{t("Ящик")}</span>
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Список адресов / писем */}
      <div
        className="flex-1 overflow-y-auto min-h-0"
        style={isMobileLayout ? { paddingBottom: "calc(16px + var(--mint-nav-space, 0px))" } : undefined}
      >
        {loading && !overview ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-subtle">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
            <span className="text-small">{t("Загрузка почты…")}</span>
          </div>
        ) : !hasMailbox ? (
          <div className="p-6 flex flex-col items-center text-center gap-3 my-auto">
            <span className="w-14 h-14 rounded-2xl bg-primary/15 text-primary flex items-center justify-center">
              <Sparkles className="w-7 h-7" />
            </span>
            <div className="space-y-1">
              <h3 className="text-body font-semibold text-foreground">{t("Подключите свой ящик @wyx.su")}</h3>
              <p className="text-small text-subtle max-w-xs">
                {t("Выберите адрес со своим никнеймом или любое свободное имя, чтобы принимать и отправлять письма прямо в WYX.")}
              </p>
            </div>
            <Button
              type="button"
              onClick={onOpenSetup}
              className="bg-primary text-primary-foreground hover:brightness-110 gap-2"
            >
              <Mail className="w-4 h-4" />
              {t("Создать ящик @wyx.su")}
            </Button>
          </div>
        ) : contacts.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-2">
            <Mail className="w-9 h-9 text-subtle/60 mx-auto" />
            <p className="text-body font-medium text-foreground">
              {searchQuery
                ? t("Письма не найдены")
                : filter === "unread"
                  ? t("Нет непрочитанных писем")
                  : filter === "codes"
                    ? t("Писем с кодами пока нет")
                    : filter === "archived"
                      ? t("Архив пуст")
                      : t("Ящик пока пуст")}
            </p>
            {!searchQuery && filter === "all" && overview?.default_from && (
              <p className="text-caption text-subtle max-w-xs mx-auto">
                {t("Отправьте письмо на {addr} или нажмите «+», чтобы написать первым.", {
                  addr: overview.default_from,
                })}
              </p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border/50">
            {contacts.map((c: WyxMailContact) => {
              const selected = selectedPeer === c.peer;
              const displayTitle = c.name && c.name.toLowerCase() !== c.peer ? c.name : c.peer;
              const showEmailSub = Boolean(c.name && c.name.toLowerCase() !== c.peer);
              return (
                <div
                  key={c.peer}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectPeer(c.peer)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectPeer(c.peer);
                    }
                  }}
                  className={cn(
                    "group relative px-4 py-3 flex items-start gap-3 cursor-pointer transition-colors select-none",
                    selected
                      ? "bg-primary/12"
                      : c.unread_count > 0
                        ? "bg-surface-1/60 hover:bg-surface-2/80"
                        : "hover:bg-surface-2/60 active:bg-surface-2",
                  )}
                >
                  <div
                    className={cn(
                      "w-11 h-11 rounded-full border flex items-center justify-center font-semibold text-small shrink-0 mt-0.5",
                      mailAvatarColor(c.peer),
                    )}
                  >
                    {mailInitials(c.name, c.peer)}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          "truncate text-[14.5px]",
                          c.unread_count > 0 ? "font-bold text-foreground" : "font-medium text-foreground",
                        )}
                      >
                        {displayTitle}
                      </span>
                      <span className="text-[11.5px] text-subtle shrink-0 tabular-nums">
                        {formatMailListTime(c.last_at)}
                      </span>
                    </div>

                    {(showEmailSub || (!aliasFilter && aliases.length > 1 && c.delivered_to)) && (
                      <div className="text-[11.5px] text-subtle flex items-center gap-1.5 truncate">
                        {showEmailSub && <span className="truncate">{c.peer}</span>}
                        {!aliasFilter && aliases.length > 1 && c.delivered_to && (
                          <span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.2 text-[10.5px] text-primary/90 font-medium">
                            → {c.delivered_to}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 mt-0.5">
                      {c.has_attachments && <Paperclip className="w-3 h-3 text-subtle shrink-0" />}
                      <span
                        className={cn(
                          "text-small truncate flex-1",
                          c.unread_count > 0 ? "text-foreground font-medium" : "text-subtle",
                        )}
                      >
                        {c.last_subject || t("(без темы)")}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <span className="text-caption text-subtle truncate flex-1">
                        {c.last_direction === "out" ? `${t("Вы")}: ` : ""}
                        {c.snippet || "—"}
                      </span>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {c.latest_otp && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void copyText(c.latest_otp, `${t("Код скопирован")}: ${c.latest_otp}`);
                            }}
                            className="h-5 px-2 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-[11px] font-mono font-semibold inline-flex items-center gap-1 hover:bg-amber-500/25 active:scale-95"
                            title={t("Скопировать код")}
                          >
                            <KeyRound className="w-2.5 h-2.5" />
                            {c.latest_otp}
                          </button>
                        )}

                        {c.unread_count > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[11px] font-bold inline-flex items-center justify-center">
                            {c.unread_count > 99 ? "99+" : c.unread_count}
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleArchivePeer(c.peer, c.is_archived);
                          }}
                          className="hidden md:inline-flex opacity-0 group-hover:opacity-100 w-6 h-6 rounded-md items-center justify-center text-subtle hover:text-foreground hover:bg-surface-3 transition-opacity"
                          title={c.is_archived ? t("Вернуть из архива") : t("В архив")}
                        >
                          {c.is_archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </button>

                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            const ok = await confirmDialog({
                              title: t("Удалить переписку?"),
                              description: `${displayTitle} (${c.peer})`,
                              confirmText: t("Удалить"),
                              destructive: true,
                            });
                            if (ok) onDeletePeer(c.peer);
                          }}
                          className="hidden md:inline-flex opacity-0 group-hover:opacity-100 w-6 h-6 rounded-md items-center justify-center text-subtle hover:text-destructive hover:bg-surface-3 transition-opacity"
                          title={t("Удалить")}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
