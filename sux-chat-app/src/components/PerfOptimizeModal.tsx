import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { Gauge, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import {
  getEffectivePerfTier,
  getPerfProbe,
  isPerfPromptPending,
  markPerfPromptDone,
  PERF_MODAL_EVENT,
  setPerfEffect,
  setPerfMode,
  usePerfEffects,
  type PerfEffects,
  type PerfTier,
} from "@/lib/perf";

type ModalView = "summary" | "manual";

const EFFECT_ITEMS: { key: keyof PerfEffects; label: string; hint: string }[] = [
  { key: "blur", label: "Размытие стекла", hint: "Полупрозрачные панели и блюр фона" },
  { key: "motion", label: "Анимации и переходы", hint: "Переходы экранов, эффекты сообщений и действий" },
  { key: "aura", label: "Анимация аур", hint: "Движение огня и свечения вокруг аватаров" },
  { key: "backgrounds", label: "Живые обои и фоны чатов", hint: "Анимация обоев, параллакс и видео-фоны в списке" },
  { key: "pets", label: "Анимация питомцев", hint: "Плавные движения питомцев в чате" },
  { key: "videoAvatars", label: "Видео-аватары", hint: "Автовоспроизведение анимированных аватаров" },
];

const TIER_PRESET_BUTTONS: { tier: PerfTier; label: string }[] = [
  { tier: "low", label: "Лёгкий" },
  { tier: "medium", label: "Средний" },
  { tier: "high", label: "Полный" },
];

function isPublicScreen(pathname: string): boolean {
  return pathname.startsWith("/auth") || pathname.startsWith("/onboarding");
}

function hasSession(): boolean {
  try {
    return !!localStorage.getItem("access_token");
  } catch {
    return false;
  }
}

export default function PerfOptimizeModal() {
  const { pathname } = useLocation();
  const effects = usePerfEffects();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ModalView>("summary");

  useEffect(() => {
    const onModal = (e: Event) => {
      const nextView = (e as CustomEvent<{ view?: ModalView }>).detail?.view ?? "manual";
      if (nextView === "summary" && (!hasSession() || isPublicScreen(pathname))) return;
      setView(nextView);
      setOpen(true);
    };
    window.addEventListener(PERF_MODAL_EVENT, onModal);
    return () => window.removeEventListener(PERF_MODAL_EVENT, onModal);
  }, [pathname]);

  useEffect(() => {
    if (isPerfPromptPending() && hasSession() && !isPublicScreen(pathname)) {
      setView("summary");
      setOpen(true);
    }
  }, [pathname]);

  if (!open) return null;

  const tier = getEffectivePerfTier();
  const probe = getPerfProbe();
  const tierLabel = tier === "low" ? t("Лёгкий режим") : tier === "medium" ? t("Сбалансированный режим") : t("Полный режим");
  const disabledItems = EFFECT_ITEMS.filter((item) => !effects[item.key]);

  const acceptAndClose = () => {
    markPerfPromptDone();
    setOpen(false);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[88] bg-black/60 flex flex-col justify-end md:items-center md:justify-center"
      onClick={acceptAndClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Оптимизация под устройство")}
        className="bg-card border-t-2 md:border-2 border-border md:rounded-lg w-full md:w-[440px] max-h-[88vh] overflow-y-auto p-5 pad-safe-bottom space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {view === "summary" ? (
          <>
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                <Gauge className="w-5 h-5" />
              </span>
              <div className="min-w-0 flex-1">
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-primary/15 text-primary mb-1.5">
                  {tierLabel}
                </span>
                <p className="text-body font-semibold leading-snug">
                  {t("Приложение оптимизировано под ваше устройство")}
                </p>
                <p className="text-small text-subtle mt-1">
                  {t("WYX проверил производительность устройства и отключил тяжёлые эффекты, чтобы интерфейс работал плавно и меньше расходовал батарею.")}
                </p>
              </div>
              <button
                type="button"
                onClick={acceptAndClose}
                className="p-1 -mr-1 -mt-1 text-subtle"
                aria-label={t("Закрыть")}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {disabledItems.length > 0 && (
              <div className="rounded-lg bg-surface-2/80 border border-border px-3.5 py-2.5 space-y-2">
                <p className="text-[12px] font-medium text-subtle">
                  {t("Отключено для плавности:")}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {disabledItems.map((item) => (
                    <span
                      key={item.key}
                      className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-3 text-[12px] text-foreground"
                    >
                      {t(item.label)}
                    </span>
                  ))}
                </div>
                {probe?.reasons?.length ? (
                  <p className="text-[11px] text-subtle">
                    {probe.reasons.slice(0, 3).join(" · ")}
                  </p>
                ) : null}
              </div>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1 h-11 font-medium"
                onClick={() => setView("manual")}
              >
                {t("Настроить вручную")}
              </Button>
              <Button
                type="button"
                className="flex-1 h-11 font-medium"
                onClick={acceptAndClose}
              >
                {t("Принять")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-5 h-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-body font-semibold leading-snug">{t("Настройка эффектов")}</p>
                <p className="text-small text-subtle mt-1">
                  {t("Изменения применяются сразу. Вернуться сюда можно в Профиль → Внешний вид.")}
                </p>
              </div>
              <button
                type="button"
                onClick={acceptAndClose}
                className="p-1 -mr-1 -mt-1 text-subtle"
                aria-label={t("Закрыть")}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-surface-2 border border-border">
              {TIER_PRESET_BUTTONS.map((btn) => {
                const active = tier === btn.tier;
                return (
                  <button
                    key={btn.tier}
                    type="button"
                    onClick={() => setPerfMode(btn.tier)}
                    className={`h-8 rounded-md text-small font-medium transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-subtle hover:text-foreground"
                    }`}
                  >
                    {t(btn.label)}
                  </button>
                );
              })}
            </div>

            <div className="divide-y divide-border rounded-lg border border-border bg-surface-2/50">
              {EFFECT_ITEMS.map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-small font-medium text-foreground">{t(item.label)}</p>
                    <p className="text-[12px] text-subtle leading-snug">{t(item.hint)}</p>
                  </div>
                  <input
                    type="checkbox"
                    className="w-5 h-5 accent-primary shrink-0"
                    checked={effects[item.key]}
                    onChange={(e) => setPerfEffect(item.key, e.target.checked)}
                  />
                </label>
              ))}
            </div>

            <Button type="button" className="w-full h-11 font-medium" onClick={acceptAndClose}>
              {t("Готово")}
            </Button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
