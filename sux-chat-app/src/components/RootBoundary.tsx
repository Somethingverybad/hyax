import { Component, type ErrorInfo, type ReactNode } from "react";
import { applog } from "@/lib/applog";
import { sendAutoCrashReport, showBugReportDialog } from "@/lib/bugHotkey";
import { isStaleChunkError, reloadOnceForStaleChunk } from "@/lib/chunkReload";
import { rollbackOtaOnCrash } from "@/lib/ota";
import { t } from "@/lib/i18n";

/**
 * Последний рубеж: ошибка рендера где-то в дереве раньше оставляла белый экран
 * (баг-репорт b3df29d5 — хуки после раннего return в RailPlayer). Теперь —
 * экран с «Перезагрузить» и «Отправить лог», а сама ошибка уже в журнале
 * (lib/applog перехватывает uncaught).
 */
type State = { error: Error | null; rollingBack?: boolean; reloading?: boolean };

export default class RootBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, rollingBack: false, reloading: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, rollingBack: false, reloading: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isStaleChunkError(error) && reloadOnceForStaleChunk()) {
      applog.info("stale chunk reload");
      this.setState({ reloading: true });
      return;
    }
    // Цепочка компонентов — восемь ближайших, а не один: по одному «at ChannelView»
    // не понять, чей эффект зациклился (React #185, баг-репорт 2a50a6c9).
    const stack = info.componentStack?.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 8).join(" < ");
    applog.error(`render: ${error?.message || error}${stack ? ` @${stack}` : ""}`);
    const reportDone = sendAutoCrashReport(error, stack).catch(() => false);
    void Promise.race([reportDone, new Promise((r) => setTimeout(r, 2500))]).then(async () => {
      const rolled = await rollbackOtaOnCrash().catch(() => false);
      if (rolled) this.setState({ rollingBack: true });
    });
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.state.reloading) {
      return (
        <div className="fixed inset-0 flex items-center justify-center bg-background text-foreground p-6">
          <div className="max-w-sm w-full text-center">
            <p className="text-h1 mb-2">{t("Обновляем приложение…")}</p>
            <p className="text-small text-subtle">{t("Загружаем свежую версию")}</p>
          </div>
        </div>
      );
    }
    if (this.state.rollingBack) {
      return (
        <div className="fixed inset-0 flex items-center justify-center bg-background text-foreground p-6">
          <div className="max-w-sm w-full text-center">
            <p className="text-h1 mb-2">{t("Обнаружен сбой")}</p>
            <p className="text-small text-subtle">{t("Откатываем обновление…")}</p>
          </div>
        </div>
      );
    }
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background text-foreground p-6">
        <div className="max-w-sm w-full text-center">
          <p className="text-h1 mb-2">{t("Что-то сломалось")}</p>
          <p className="text-small text-subtle mb-5">{t("Ошибка уже в журнале. Перезагрузите экран, а если повторяется — отправьте лог, разберёмся.")}</p>
          <div className="flex gap-2 justify-center">
            <button type="button" onClick={() => location.reload()} className="h-10 px-4 rounded-md bg-primary text-primary-foreground font-medium">{t("Перезагрузить")}</button>
            <button type="button" onClick={() => showBugReportDialog()} className="h-10 px-4 rounded-md bg-surface-4 font-medium">{t("Отправить лог")}</button>
          </div>
        </div>
      </div>
    );
  }
}
