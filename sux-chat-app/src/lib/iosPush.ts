import { FirebaseMessaging } from "@capacitor-firebase/messaging";
import { api } from "@/api/client";
import { applog } from "@/lib/applog";
import { getPushSecret } from "@/lib/pushSecret";
import { recoverPush } from "./deliveryRecovery";

type State = "granted" | "denied" | "prompt" | "failed";
let pending: { session: string; result: Promise<State> } | undefined;
let registeredAt = 0;
let registeredSession = "";

export async function refreshIosPush(force = false): Promise<State> {
  const session = localStorage.getItem("access_token");
  if (!session) return "failed";
  if (pending?.session === session) return pending.result;
  const current = () => localStorage.getItem("access_token") === session;
  const result = (async (): Promise<State> => {
    const { receive } = await FirebaseMessaging.checkPermissions();
    if (receive !== "granted") {
      registeredAt = 0;
      applog.warn("push ios permission " + receive);
      return receive === "denied" ? "denied" : "prompt";
    }
    if (!force && registeredSession === session && Date.now() - registeredAt < 300000) return "granted";
    const ok = await recoverPush(async () => {
      let stage = "token";
      try {
        const { token } = await FirebaseMessaging.getToken();
        if (!token) throw new Error();
        stage = "register";
        const secret = await getPushSecret();
        if (current()) await api.registerPushToken(token, "ios", secret || undefined);
      } catch {
        applog.warn("push ios " + stage + " failed");
        throw new Error();
      }
    }, current, ms => new Promise(resolve => setTimeout(resolve, ms)));
    if (!ok) return "failed";
    registeredAt = Date.now();
    registeredSession = session;
    applog.info("push ios registered");
    return "granted";
  })().catch((): State => {
    applog.warn("push ios permission check failed");
    return "failed";
  });
  pending = { session, result };
  try { return await result; }
  finally { if (pending?.result === result) pending = undefined; }
}
