import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Copy, Gift, Share2, Sparkles, UserPlus } from "lucide-react";
import { toast } from "sonner";
import ScreenHeader from "@/components/ScreenHeader";
import Identicon from "@/components/Identicon";
import { SettingsCard } from "@/components/settings";
import { api, type MyReferralsInfo } from "@/api/client";
import { writeClipboard } from "@/lib/clipboard";
import { canSeePurchases } from "@/lib/device";
import { getLang, useT } from "@/lib/i18n";
import { setPendingReferral } from "@/lib/onboarding";
import { referralLink, shareReferral } from "@/lib/share";
import { signedIn } from "@/lib/signedIn";

/** Переход по реферальной ссылке /r/:ref внутри SPA или нативного приложения. */
export const ReferralLinkRoute = () => {
  const { ref } = useParams<{ ref: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    const clean = (ref || "").trim();
    if (!clean) {
      navigate(signedIn() ? "/chat" : "/auth", { replace: true });
      return;
    }
    if (signedIn()) {
      api.detectReferral(clean).then((res) => {
        if (res.inviter?.username) {
          navigate(`/u/${encodeURIComponent(res.inviter.username)}`, { replace: true });
        } else {
          navigate("/chat", { replace: true });
        }
      }).catch(() => {
        navigate("/chat", { replace: true });
      });
      return;
    }
    setPendingReferral(clean);
    navigate(`/auth?mode=register&ref=${encodeURIComponent(clean)}`, { replace: true });
  }, [ref, navigate]);

  return <div className="min-h-screen bg-background" />;
};

/** Профиль → Пригласить друзей (+500 вайба за каждого приглашённого друга). */
const ProfileReferrals = () => {
  const t = useT();
  const navigate = useNavigate();
  const lang = getLang();
  const [data, setData] = useState<MyReferralsInfo | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.myReferrals().then(setData).catch(() => setFailed(true));
  }, []);

  const link = data?.link || (data?.username ? referralLink(data.username) : "");

  const copyLink = async () => {
    if (!link) return;
    try {
      await writeClipboard(link);
      toast.success(t("Ссылка скопирована"));
    } catch {
      toast.error(t("Не удалось скопировать"));
    }
  };

  const share = async () => {
    if (!data?.username) return;
    const res = await shareReferral(data.username);
    if (res === "copied") toast.success(t("Ссылка скопирована"));
    else if (res === "error") toast.error(t("Не удалось поделиться"));
  };

  const formatDate = (iso: string) => {
    const d = new Date(iso);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : lang === "ko" ? "ko-KR" : "en-GB", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
    }).format(d);
  };

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader title={t("Пригласить друзей")} />
      <div className="flex-1 overflow-y-auto px-4 py-4">
        <div className="max-w-xl mx-auto space-y-4">
          {/* Карточка приглашения */}
          <div className="rounded-2xl bg-surface-2 border border-border p-5 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-primary/15 text-primary flex items-center justify-center mx-auto">
              <UserPlus className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h2 className="text-h2 font-semibold">{t("+500 вайба за каждого друга")}</h2>
              <p className="text-small text-subtle">
                {canSeePurchases()
                  ? t("Отправьте другу свою ссылку: когда он зарегистрируется со своего устройства и начнёт общаться минимум в 3 чатах, вам начислится +500 вайба (+5 PZD).")
                  : t("Отправьте другу свою ссылку: когда он зарегистрируется со своего устройства и начнёт общаться минимум в 3 чатах, вам начислится +500 вайба.")}
              </p>
            </div>

            {link && (
              <div className="rounded-xl bg-background border border-border px-3.5 py-2.5 flex items-center gap-2 text-left">
                <span className="flex-1 min-w-0 truncate text-small font-medium text-foreground select-all">
                  {link}
                </span>
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="p-1.5 text-subtle hover:text-foreground active:opacity-70 shrink-0"
                  aria-label={t("Скопировать ссылку")}
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                disabled={!link}
                onClick={() => void share()}
                className="flex-1 h-11 rounded-xl bg-primary text-primary-foreground font-semibold text-body flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50"
              >
                <Share2 className="w-4 h-4" />
                {t("Поделиться ссылкой")}
              </button>
              <button
                type="button"
                disabled={!link}
                onClick={() => void copyLink()}
                className="h-11 px-4 rounded-xl bg-surface-3 text-foreground font-medium text-small flex items-center justify-center gap-1.5 active:opacity-80 disabled:opacity-50 shrink-0"
              >
                <Copy className="w-4 h-4" />
                {t("Копия")}
              </button>
            </div>
          </div>

          {/* Статистика */}
          {data && (
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-surface-2 border border-border p-3.5 text-center">
                <div className="text-[24px] font-bold tabular-nums text-foreground">{data.invited_count}</div>
                <div className="text-caption text-subtle mt-0.5">{t("Приглашено друзей")}</div>
              </div>
              <div className="rounded-xl bg-surface-2 border border-border p-3.5 text-center">
                <div className="text-[24px] font-bold tabular-nums text-primary inline-flex items-center gap-1">
                  <Sparkles className="w-4 h-4" />
                  +{data.total_vibe}
                </div>
                <div className="text-caption text-subtle mt-0.5">{t("Получено вайба")}</div>
              </div>
            </div>
          )}

          {data?.invited_by && (
            <SettingsCard>
              <div
                onClick={() => navigate(`/u/${encodeURIComponent(data.invited_by!.username)}`)}
                className="px-4 py-3 flex items-center gap-3 cursor-pointer active:bg-surface-3"
              >
                <Identicon id={data.invited_by.id} avatarUrl={data.invited_by.avatar_url} className="w-9 h-9 rounded-full shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-caption text-subtle">{t("Вас пригласил(а)")}</div>
                  <div className="text-body font-medium truncate">@{data.invited_by.username}</div>
                </div>
                <Gift className="w-4 h-4 text-primary shrink-0" />
              </div>
            </SettingsCard>
          )}

          {/* Список приглашённых друзей */}
          {!data && !failed && (
            <p className="py-8 text-center text-small text-subtle">{t("Загрузка…")}</p>
          )}
          {failed && (
            <p className="py-8 text-center text-small text-subtle">{t("Не удалось загрузить список приглашений")}</p>
          )}
          {data && data.items.length === 0 && (
            <div className="rounded-xl bg-surface-2 border border-border p-5 text-center text-small text-subtle">
              {t("Пока никто не зарегистрировался по вашей ссылке. Отправьте её друзьям!")}
            </div>
          )}
          {data && data.items.length > 0 && (
            <div className="space-y-2">
              <div className="px-1 text-caption font-semibold uppercase tracking-wide text-subtle">
                {t("Приглашённые друзья")}
              </div>
              <SettingsCard>
                <div className="divide-y divide-border">
                  {data.items.map((item) => {
                    const reqChats = item.required_chats ?? data.required_chats ?? 3;
                    const actChats = Math.min(reqChats, item.active_chats ?? 0);
                    return (
                      <div
                        key={item.id}
                        onClick={() => navigate(`/u/${encodeURIComponent(item.username)}`)}
                        className="px-4 py-3 flex items-center gap-3 cursor-pointer active:bg-surface-3"
                      >
                        <Identicon id={item.id} avatarUrl={item.avatar_url} className="w-10 h-10 rounded-full shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="text-body font-medium truncate">@{item.username}</div>
                          <div className="text-caption text-subtle truncate">
                            {formatDate(item.created_at)}
                            {item.points <= 0 && item.status === "pending" && (
                              <> · {t("Ожидает общения в 3 чатах")}</>
                            )}
                            {item.points <= 0 && item.status === "rejected" && (
                              <> · {item.reject_reason === "shared_device" ? t("Повторное устройство") : t("Без бонуса")}</>
                            )}
                          </div>
                        </div>
                        {item.points > 0 ? (
                          <span className="text-body font-semibold text-primary tabular-nums shrink-0">
                            +{item.points}
                          </span>
                        ) : item.status === "rejected" ? (
                          <span className="px-2 py-0.5 rounded-full bg-surface-3 text-caption text-subtle shrink-0">
                            —
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full bg-surface-3 text-caption font-medium text-subtle tabular-nums shrink-0">
                            {t("{n} из {total} чатов", { n: actChats, total: reqChats })}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </SettingsCard>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ProfileReferrals;
