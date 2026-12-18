import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mail, Plus } from "lucide-react";
import { api, type WyxMailFilter, type WyxMailOverview } from "@/api/client";
import { ESC_BACK } from "@/lib/escape";
import { t } from "@/lib/i18n";
import { patchCachedMailState, setMailUnreadCount, useMailPrefs } from "@/lib/wyxMail";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import MailComposeModal from "./MailComposeModal";
import MailCreateBoxModal from "./MailCreateBoxModal";
import MailOnboardingModal from "./MailOnboardingModal";
import MailSidebar from "./MailSidebar";
import MailThreadView from "./MailThreadView";

export interface UseMailControllerOptions {
  active: boolean;
  username?: string;
  initialPeer?: string | null;
  onUnauthorized?: () => void;
}

export function useMailController({
  active,
  username,
  initialPeer,
  onUnauthorized,
}: UseMailControllerOptions) {
  const mailPrefs = useMailPrefs();
  const [overview, setOverview] = useState<WyxMailOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<WyxMailFilter>("all");
  const [aliasFilter, setAliasFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedPeer, setSelectedPeer] = useState<string | null>(initialPeer || null);

  const [modalMode, setModalMode] = useState<"onboarding" | "settings" | null>(null);
  const [createBoxOpen, setCreateBoxOpen] = useState(false);
  const [composeState, setComposeState] = useState<{ open: boolean; to: string }>({
    open: false,
    to: "",
  });
  const promptedOnboardingRef = useRef(false);

  useEffect(() => {
    if (initialPeer) setSelectedPeer(initialPeer);
  }, [initialPeer]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 240);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!active) return;
      if (!silent) setLoading(true);
      try {
        const res = await api.getMailOverview({
          filter,
          alias: aliasFilter || undefined,
          q: debouncedQuery || undefined,
        });
        setOverview(res);
        setMailUnreadCount(res.unread_count);
        patchCachedMailState({
          wyx_mail_eligible: res.eligible,
          has_wyx_mail: res.has_mailbox,
          wyx_mail_address: res.default_from || "",
          wyx_mail_onboarded: res.onboarded,
          wyx_mail_mode: res.mode,
          wyx_mail_unread: res.unread_count,
        });
        if (!res.eligible) {
          onUnauthorized?.();
          return;
        }
        if ((!res.has_mailbox || !res.onboarded) && !promptedOnboardingRef.current) {
          promptedOnboardingRef.current = true;
          setModalMode("onboarding");
        }
      } catch (err) {
        if (!silent) {
          toast.error((err as Error).message || t("Не удалось загрузить почту"));
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [active, filter, aliasFilter, debouncedQuery, onUnauthorized],
  );

  useEffect(() => {
    if (!active) return;
    void loadOverview(Boolean(overview));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, filter, aliasFilter, debouncedQuery]);

  useEffect(() => {
    if (!active) return;
    const onMailEvent = () => {
      void loadOverview(true);
    };
    const onDesktopNew = () => {
      if (overview?.has_mailbox) setComposeState({ open: true, to: "" });
      else setModalMode("onboarding");
    };
    window.addEventListener("hyax:mail-event", onMailEvent);
    window.addEventListener("hyax:desktop-new-mail", onDesktopNew);
    return () => {
      window.removeEventListener("hyax:mail-event", onMailEvent);
      window.removeEventListener("hyax:desktop-new-mail", onDesktopNew);
    };
  }, [active, loadOverview, overview?.has_mailbox]);

  useEffect(() => {
    if (!active) return;
    const onEsc = (e: Event) => {
      if (!selectedPeer) return;
      e.preventDefault();
      setSelectedPeer(null);
    };
    window.addEventListener(ESC_BACK, onEsc);
    return () => window.removeEventListener(ESC_BACK, onEsc);
  }, [active, selectedPeer]);

  const handleSync = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await api.mailAction({ action: "sync" });
      await loadOverview(true);
      if (res.added && res.added > 0) {
        toast.success(t("Получено новых писем: {n}", { n: res.added }));
      } else {
        toast.success(t("Почта обновлена"));
      }
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось синхронизировать письма"));
    } finally {
      setSyncing(false);
    }
  }, [loadOverview]);

  const handleMarkAllRead = useCallback(async () => {
    try {
      await api.mailAction({ action: "mark_all_read" });
      setMailUnreadCount(0);
      await loadOverview(true);
    } catch (err) {
      toast.error((err as Error).message || t("Не удалось отметить прочитанными"));
    }
  }, [loadOverview]);

  const handleToggleArchivePeer = useCallback(
    async (peer: string, currentlyArchived: boolean) => {
      try {
        await api.mailAction({
          action: currentlyArchived ? "unarchive" : "archive",
          peer,
        });
        toast.success(currentlyArchived ? t("Возвращено из архива") : t("В архиве"));
        await loadOverview(true);
      } catch (err) {
        toast.error((err as Error).message || t("Не удалось изменить архив"));
      }
    },
    [loadOverview],
  );

  const handleDeletePeer = useCallback(
    async (peer: string) => {
      try {
        await api.mailAction({ action: "delete", peer });
        if (selectedPeer === peer) setSelectedPeer(null);
        toast.success(t("Переписка удалена"));
        await loadOverview(true);
      } catch (err) {
        toast.error((err as Error).message || t("Не удалось удалить переписку"));
      }
    },
    [loadOverview, selectedPeer],
  );

  const fromOptions = useMemo(() => {
    const set = new Set<string>();
    if (overview?.default_from) set.add(overview.default_from);
    for (const mb of overview?.mailboxes || []) {
      if (!mb.is_catch_all && mb.address) set.add(mb.address);
    }
    for (const al of overview?.aliases || []) {
      if (al.address) set.add(al.address);
    }
    return Array.from(set);
  }, [overview]);

  return {
    mailPrefs,
    overview,
    loading,
    syncing,
    filter,
    setFilter,
    aliasFilter,
    setAliasFilter,
    searchQuery,
    setSearchQuery,
    selectedPeer,
    setSelectedPeer,
    modalMode,
    setModalMode,
    createBoxOpen,
    setCreateBoxOpen,
    composeState,
    setComposeState,
    fromOptions,
    loadOverview,
    handleSync,
    handleMarkAllRead,
    handleToggleArchivePeer,
    handleDeletePeer,
  };
}

export type MailController = ReturnType<typeof useMailController>;

export function MailModals({
  ctrl,
  username,
}: {
  ctrl: MailController;
  username?: string;
}) {
  return (
    <>
      <MailOnboardingModal
        open={ctrl.modalMode !== null}
        variant={ctrl.modalMode || "onboarding"}
        overview={ctrl.overview}
        username={username}
        activeAlias={ctrl.aliasFilter}
        onSelectAlias={(al) => ctrl.setAliasFilter(al)}
        onOpenCreateBox={ctrl.overview?.can_create_mailbox ? () => ctrl.setCreateBoxOpen(true) : undefined}
        onMailboxesChanged={() => void ctrl.loadOverview(true)}
        onClose={() => ctrl.setModalMode(null)}
        onCompleted={() => {
          ctrl.setModalMode(null);
          void ctrl.loadOverview(false);
        }}
        onSyncRequested={ctrl.handleSync}
      />

      <MailCreateBoxModal
        open={ctrl.createBoxOpen}
        defaultDisplayName={username || ctrl.overview?.display_name || ""}
        onClose={() => ctrl.setCreateBoxOpen(false)}
        onCreated={(mb) => {
          ctrl.setAliasFilter(mb.address.toLowerCase());
          ctrl.setSelectedPeer(null);
          void ctrl.loadOverview(false);
        }}
      />

      <MailComposeModal
        open={ctrl.composeState.open}
        fromOptions={ctrl.fromOptions}
        defaultFrom={ctrl.aliasFilter || ctrl.overview?.default_from || ctrl.mailPrefs.address}
        initialTo={ctrl.composeState.to}
        onClose={() => ctrl.setComposeState({ open: false, to: "" })}
        onSent={(msg) => {
          if (msg.correspondent) ctrl.setSelectedPeer(msg.correspondent);
          void ctrl.loadOverview(true);
        }}
      />
    </>
  );
}

export function MailDesktopEmpty({
  hasMailbox,
  address,
  onCompose,
  onSetup,
}: {
  hasMailbox: boolean;
  address?: string;
  onCompose: () => void;
  onSetup: () => void;
}) {
  return (
    <div className="wyx-desktop-empty absolute inset-0 z-10 flex items-center justify-center bg-gradient-to-br from-background to-primary/5">
      <div className="text-center p-8 max-w-md space-y-4">
        <span className="w-16 h-16 rounded-2xl bg-primary/15 text-primary mx-auto flex items-center justify-center">
          <Mail className="w-8 h-8" />
        </span>
        <div className="space-y-1.5">
          <h2 className="text-xl font-bold text-foreground">
            {hasMailbox ? t("Почта @wyx.su") : t("Создайте личный ящик @wyx.su")}
          </h2>
          <p className="text-small text-muted-foreground">
            {hasMailbox
              ? address
                ? t("Ваш адрес {addr}. Выберите отправителя слева или напишите новое письмо.", { addr: address })
                : t("Выберите отправителя слева или напишите новое письмо.")
              : t("Принимайте письма и коды подтверждения и отвечайте прямо из WYX.")}
          </p>
        </div>
        {hasMailbox ? (
          <Button
            type="button"
            onClick={onCompose}
            className="bg-primary text-primary-foreground hover:brightness-110 gap-2"
          >
            <Plus className="w-4 h-4" />
            {t("Написать письмо")}
          </Button>
        ) : (
          <Button
            type="button"
            onClick={onSetup}
            className="bg-primary text-primary-foreground hover:brightness-110 gap-2"
          >
            <Mail className="w-4 h-4" />
            {t("Подключить ящик")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function MailSidebarPane({
  ctrl,
  showChatsSwitch,
  onSwitchToChats,
  onBack,
}: {
  ctrl: MailController;
  showChatsSwitch?: boolean;
  onSwitchToChats?: () => void;
  onBack?: () => void;
}) {
  return (
    <MailSidebar
      overview={ctrl.overview}
      loading={ctrl.loading}
      syncing={ctrl.syncing}
      selectedPeer={ctrl.selectedPeer}
      filter={ctrl.filter}
      aliasFilter={ctrl.aliasFilter}
      searchQuery={ctrl.searchQuery}
      showChatsSwitch={showChatsSwitch}
      onSwitchToChats={onSwitchToChats}
      onBack={onBack}
      onSelectPeer={(peer) => ctrl.setSelectedPeer(peer)}
      onFilterChange={ctrl.setFilter}
      onAliasChange={ctrl.setAliasFilter}
      onSearchChange={ctrl.setSearchQuery}
      onCompose={() => ctrl.setComposeState({ open: true, to: "" })}
      onOpenSettings={() => ctrl.setModalMode(ctrl.overview?.has_mailbox ? "settings" : "onboarding")}
      onOpenSetup={() => ctrl.setModalMode("onboarding")}
      onOpenCreateBox={ctrl.overview?.can_create_mailbox ? () => ctrl.setCreateBoxOpen(true) : undefined}
      onSync={() => void ctrl.handleSync()}
      onMarkAllRead={() => void ctrl.handleMarkAllRead()}
      onToggleArchivePeer={(peer, arch) => void ctrl.handleToggleArchivePeer(peer, arch)}
      onDeletePeer={(peer) => void ctrl.handleDeletePeer(peer)}
    />
  );
}

export function MailThreadPane({
  ctrl,
  mobile,
}: {
  ctrl: MailController;
  mobile?: boolean;
}) {
  if (!ctrl.selectedPeer) return null;
  return (
    <MailThreadView
      peer={ctrl.selectedPeer}
      activeAlias={ctrl.aliasFilter || undefined}
      fromOptions={ctrl.fromOptions}
      defaultFrom={ctrl.aliasFilter || ctrl.overview?.default_from || ctrl.mailPrefs.address}
      onBack={mobile ? () => ctrl.setSelectedPeer(null) : undefined}
      onComposeNewTopic={(peer) => ctrl.setComposeState({ open: true, to: peer })}
      onThreadChanged={() => void ctrl.loadOverview(true)}
      onThreadDeleted={(peer) => {
        if (ctrl.selectedPeer === peer) ctrl.setSelectedPeer(null);
        void ctrl.loadOverview(true);
      }}
    />
  );
}
