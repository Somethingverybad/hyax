import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Preferences } from "@capacitor/preferences";
import { FirebaseMessaging } from "@capacitor-firebase/messaging";
import * as Dialog from "@radix-ui/react-dialog";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { signedIn } from "@/lib/signedIn";
import { nativeCall } from "@/lib/nativeCall";
import { applog } from "@/lib/applog";
import { t } from "@/lib/i18n";
import { api } from "@/api/client";
import { refreshIosPush } from "@/lib/iosPush";
import { getPushSecret } from "@/lib/pushSecret";
import { requestMediaPermissionsOnce } from "@/lib/permissions";
import { promptForPermission, type PushMode } from "@/lib/pushPrompt";

const KEY = "wyx.push.reminder.hidden";
let asked = false;
let bound = false;
let registered = false;
let busy = false;
let showing = false;

async function saveToken(token: string) {
  if (!token || !signedIn()) return;
  try {
    await api.registerPushToken(token, Capacitor.getPlatform(), (await getPushSecret()) || undefined);
    registered = true;
  } catch {
    registered = false;
    applog.warn("push register failed");
  }
}

async function register() {
  if (!bound) {
    await FirebaseMessaging.addListener("tokenReceived", event => void saveToken(event.token));
    await FirebaseMessaging.addListener("notificationReceived", ({ notification }) => {
      const data = notification?.data as { type?: string; call_id?: string } | undefined;
      if (data?.type === "call_ended" && data.call_id) {
        window.dispatchEvent(new CustomEvent("hyax:call-ended-push", { detail: { callId: String(data.call_id) } }));
      }
    });
    bound = true;
  }
  if (Capacitor.getPlatform() === "ios") {
    registered = (await refreshIosPush(!registered)) === "granted";
  } else if (!registered) {
    await saveToken((await FirebaseMessaging.getToken()).token);
  }
}

export default function PushStartup() {
  const { pathname } = useLocation();
  const active = Capacitor.isNativePlatform() && signedIn() && pathname !== "/auth" && pathname !== "/onboarding";
  const [mode, setMode] = useState<PushMode | null>(null);

  useEffect(() => {
    if (!active) {
      registered = false;
      showing = false;
      setMode(null);
      return;
    }
    let live = true;
    async function check() {
      if (!live || busy || !signedIn()) return;
      busy = true;
      try {
        const { receive } = await FirebaseMessaging.checkPermissions();
        if (!live) return;
        if (receive === "granted") {
          showing = false;
          setMode(null);
          await register();
        } else {
          registered = false;
          applog.info("push permission " + receive);
          if (!asked) {
            const pref = await Preferences.get({ key: KEY }).catch(() => ({ value: null }));
            if (!live) return;
            const next = promptForPermission(receive, pref.value === "1" || localStorage.getItem(KEY) === "1");
            asked = true;
            if (next) { showing = true; setMode(next); return; }
          }
        }
      } catch {
        applog.warn("push startup check failed");
      } finally { busy = false; }
      if (live && !showing && !document.hidden) void requestMediaPermissionsOnce();
    }
    // Defer until the initial mount completes, including StrictMode remounts.
    const timer = setTimeout(check, 0);
    const listener = App.addListener("appStateChange", ({isActive}) => { if (isActive) void check(); });
    return () => {
      live = false;
      clearTimeout(timer);
      void listener.then(h => h.remove());
    };
  }, [active]);

  if (!mode || !active) return null;
  async function finish(choice: "later" | "never" | "enable") {
    showing = false;
    setMode(null);
    busy = true;
    try {
      if (choice === "never") {
        await Preferences.set({key: KEY, value: "1"}).catch(() => localStorage.setItem(KEY, "1"));
      } else if (choice === "enable") {
        if (mode === "settings") { await nativeCall.openSettings(); return; }
        const { receive } = await FirebaseMessaging.requestPermissions();
        applog.info("push permission " + receive);
        if (receive === "granted" && signedIn()) await register();
      }
    } catch {
      applog.warn("push permission action failed");
      toast.error(t("Не удалось подключить уведомления"));
    } finally { busy = false; }
    if (!document.hidden) void requestMediaPermissionsOnce();
  }
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) void finish("later"); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[250] bg-black/55" />
        <Dialog.Content className="fixed z-[251] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[90vw] max-w-sm max-h-[85dvh] overflow-y-auto rounded-3xl border border-border bg-card text-foreground p-5 shadow-xl">
          <Bell className="text-primary mb-3" size={28} aria-hidden />
          <Dialog.Title className="font-bold text-xl">{t("Включить уведомления?")}</Dialog.Title>
          <Dialog.Description className="mt-2 mb-5 text-sm text-muted-foreground">
            {t(mode === "settings" ? "Откройте настройки WYX и разрешите уведомления" : "Получайте уведомления о новых сообщениях, даже когда WYX закрыт.")}
          </Dialog.Description>
          <button type="button" className="w-full rounded-full bg-primary text-primary-foreground font-semibold min-h-12" onClick={() => void finish("enable")}>
            {t(mode === "settings" ? "Открыть настройки" : "Разрешить уведомления")}
          </button>
          <button type="button" className="w-full min-h-11 font-semibold mt-1" onClick={() => void finish("later")}>{t("Позже")}</button>
          <button type="button" className="w-full min-h-11 text-sm text-muted-foreground" onClick={() => void finish("never")}>{t("Больше не показывать")}</button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
