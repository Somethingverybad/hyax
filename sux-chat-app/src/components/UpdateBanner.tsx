import { useEffect, useState } from "react";
import { X, Download, RefreshCw } from "lucide-react";
import { checkForUpdate, startUpdate, describeUpdateError, type UpdateInfo } from "@/lib/updateCheck";
import {
  applyDesktopUpdate,
  dismissUpdateVersion,
  downloadDesktopUpdate,
  ensureDesktopUpdateChecked,
  getDismissedUpdateVersion,
  hasDesktopUpdater,
  useDesktopUpdaterState,
  useDismissedUpdateVersion,
} from "@/lib/desktopUpdater";
import { toast } from "sonner";
import { t } from "@/lib/i18n";

/**
 * Плашка «доступна новая версия».
 *
 * Десктоп обновляется сам: electron-updater скачивает новую версию в фоне и
 * ставит её при перезапуске — переустанавливать ничего не нужно. Если
 * автообновление недоступно (старая ad-hoc-сборка на mac, ошибка фида) —
 * запасной путь: скачать установщик и открыть его. Телефон/веб — ведём на
 * страницу загрузок. Закрыть можно, и для этой версии плашка больше не покажется.
 */
const UpdateBanner = ({ rounded }: { rounded?: boolean } = {}) => {
  // rounded — карточкой внутри списка чатов, а не полосой во всю ширину окна.
  const shell = rounded
    ? "shrink-0 bg-primary text-primary-foreground px-3 py-2 flex items-center gap-2 rounded-lg"
    : "shrink-0 bg-primary text-primary-foreground px-3 py-2 flex items-center gap-2";
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const upd = useDesktopUpdaterState();
  const dismissedVersion = useDismissedUpdateVersion();
  const [busy, setBusy] = useState(false);

  // Запасной путь через манифест version.json (телефон, веб, десктоп без апдейтера).
  const checkManifest = () => {
    checkForUpdate().then((u) => {
      if (!u) return;
      if (getDismissedUpdateVersion() === u.version) return;
      setInfo(u);
    });
  };

  useEffect(() => {
    if (!hasDesktopUpdater()) {
      checkManifest();
      return;
    }
    void ensureDesktopUpdateChecked().then((r) => {
      // dev-сборка, ошибка фида или релиз только по номеру билда без подъёма semver — проверяем version.json.
      if (!r?.ok || !r.version) checkManifest();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (upd?.state === "error" || upd?.state === "none") {
      checkManifest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upd?.state]);

  // ---- Автообновление (десктоп) ----
  const showDesktopBanner = upd
    && upd.state !== "none"
    && upd.state !== "error"
    && (upd.state !== "available" || dismissedVersion !== upd.version);

  if (showDesktopBanner) {
    const version = "version" in upd ? upd.version : "";
    const close = () => { if (version) dismissUpdateVersion(version); };
    const act = async () => {
      if (upd.state === "available") {
        setBusy(true);
        const r = await downloadDesktopUpdate();
        setBusy(false);
        if (!r?.ok) toast.error(t("Не удалось скачать обновление"));
      } else if (upd.state === "downloaded") {
        applyDesktopUpdate();
      }
    };
    return (
      <div className={shell}>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold truncate">
            {upd.state === "downloaded" ? t("Обновление готово") : t("Вжух — и новая версия, закачаешься")}
          </div>
          <div className="text-xs opacity-80 truncate">
            {upd.state === "downloading"
              ? t("Качаю… {percent}%", { percent: upd.percent })
              : upd.state === "downloaded"
              ? t("Версия {version} установится при перезапуске", { version: upd.version })
              : `${t("Версия {version}", { version: upd.version })}${"notes" in upd && upd.notes ? ` — ${upd.notes}` : ""}`}
          </div>
        </div>
        {upd.state !== "downloading" && (
          <button
            type="button"
            onClick={act}
            disabled={busy}
            className="shrink-0 flex items-center gap-1 bg-primary-foreground text-primary text-sm font-semibold px-3 py-1.5 rounded-full disabled:opacity-60"
          >
            {upd.state === "downloaded" ? <RefreshCw className="w-4 h-4" /> : <Download className="w-4 h-4" />}
            {upd.state === "downloaded" ? t("Перезапустить") : busy ? t("Качаю…") : t("Обновить")}
          </button>
        )}
        {upd.state !== "downloading" && (
          <button type="button" onClick={close} className="shrink-0 p-1.5" aria-label={t("Закрыть")}>
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  }

  // ---- Запасной путь: манифест version.json ----
  if (!info) return null;

  const close = () => { dismissUpdateVersion(info.version); setInfo(null); };

  const update = async () => {
    setBusy(true);
    try {
      const r = await startUpdate(info);
      if (r.result === "installer") toast.success(t("Установщик запущен — следуй подсказкам"));
      else if (r.result === "restart") toast.success(t("Обновление установлено — перезапускаюсь"));
      else if (r.result === "cancelled") toast(t("Установка отменена"));
      else if (r.result === "error") toast.error(describeUpdateError(r), { duration: 12000 });
    } finally {
      setBusy(false);
    }
  };

  const canAct = info.desktop ? !!info.fileUrl : true;

  return (
    <div className={shell}>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold truncate">{t("Вжух — и новая версия, закачаешься")}</div>
        <div className="text-xs opacity-80 truncate">
          {t("Версия {version}", { version: info.version })}{info.notes ? ` — ${info.notes}` : ""}
        </div>
      </div>
      {canAct && (
        <button
          type="button"
          onClick={update}
          disabled={busy}
          className="shrink-0 flex items-center gap-1 bg-primary-foreground text-primary text-sm font-semibold px-3 py-1.5 rounded-full disabled:opacity-60"
        >
          <Download className="w-4 h-4" />
          {info.desktop ? (busy ? t("Качаю…") : t("Обновить")) : t("Скачать")}
        </button>
      )}
      <button type="button" onClick={close} className="shrink-0 p-1.5" aria-label={t("Закрыть")}>
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};

export default UpdateBanner;
