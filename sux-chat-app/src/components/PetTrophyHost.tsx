import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Share2, Sparkles, Trophy, X } from "lucide-react";
import { toast } from "sonner";
import { api, type PetTrophyEventPayload, type PetTrophyItem } from "@/api/client";
import CollectibleCard from "./CollectibleCard";
import GiftFireworks from "./GiftFireworks";
import { PzdCoin3D } from "./PzdCoin";
import ShareToChat from "./ShareToChat";
import PetSprite from "./pets/PetSprite";
import { activateCardMotion } from "@/lib/cardMotion";
import { sendToTargets } from "@/lib/forward";
import { getLang, t } from "@/lib/i18n";
import { formatPetTrophyShareText, rememberMyPet, storePetOf } from "@/lib/pets";
import { readCache, writeCache } from "@/lib/session-cache";
import { onUserMessage } from "@/lib/userSocket";
import "./CollectibleGiftHost.css";

const LOCAL_ACK_KEY = "hyax:pet-trophy:acked";

function readAcked(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_ACK_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch {
    return new Set();
  }
}

function rememberAcked(id: string) {
  if (!id) return;
  try {
    localStorage.setItem(LOCAL_ACK_KEY, JSON.stringify([...readAcked(), id].slice(-200)));
  } catch { /* ignore */ }
}

function parseTrophyEvent(id: string | undefined, raw: Record<string, unknown> | undefined): PetTrophyEventPayload | null {
  if (!raw || !Array.isArray(raw.trophies) || raw.trophies.length === 0) return null;
  return {
    id,
    expedition_id: raw.expedition_id ? String(raw.expedition_id) : undefined,
    pet_id: raw.pet_id ? String(raw.pet_id) : undefined,
    pet_name: String(raw.pet_name || t("Питомец")),
    species: String(raw.species || "cat"),
    color: typeof raw.color === "string" ? raw.color : undefined,
    sex: raw.sex === "f" ? "f" : "m",
    accessories: Array.isArray(raw.accessories) ? raw.accessories.map(String) : null,
    rpg_level: Number(raw.rpg_level) || 1,
    location_id: typeof raw.location_id === "string" ? raw.location_id : undefined,
    location_name: raw.location_name && typeof raw.location_name === "object"
      ? (raw.location_name as Record<string, string>)
      : undefined,
    location_emoji: typeof raw.location_emoji === "string" ? raw.location_emoji : "🎒",
    xp_earned: Number(raw.xp_earned) || 0,
    recalled: Boolean(raw.recalled),
    trophies: raw.trophies as PetTrophyItem[],
  };
}

/**
 * Праздничный анимированный экран трофея «Питомец кое-что приволок!».
 * Слушает UserEvent(kind="pet_trophy") по WebSocket и /api/events/pending/.
 */
export default function PetTrophyHost() {
  const location = useLocation();
  const navigate = useNavigate();
  const [queue, setQueue] = useState<PetTrophyEventPayload[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [wearing, setWearing] = useState(false);
  const lastCheckAtRef = useRef(0);

  useEffect(() => {
    if (location.pathname === "/auth" || !localStorage.getItem("access_token")) return;

    const enqueue = (item: PetTrophyEventPayload) => {
      if (item.id && readAcked().has(item.id)) return;
      setQueue((prev) => (item.id && prev.some((x) => x.id === item.id) ? prev : [...prev, item]));
    };

    const checkPending = (force = false) => {
      if (!localStorage.getItem("access_token")) return;
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < 20_000) return;
      lastCheckAtRef.current = now;
      api.getPendingEvents().then(({ events }) => {
        const acked = readAcked();
        for (const ev of events || []) {
          if (ev.kind !== "pet_trophy") continue;
          if (ev.id && acked.has(ev.id)) continue;
          const parsed = parseTrophyEvent(ev.id, ev.payload);
          if (parsed) enqueue(parsed);
        }
      }).catch(() => {});
    };

    checkPending(false);
    const onVis = () => { if (document.visibilityState === "visible") checkPending(true); };
    document.addEventListener("visibilitychange", onVis);

    const offWs = onUserMessage((msg) => {
      const payload = (msg?.data && typeof msg.data === "object" ? msg.data : msg) as Record<string, unknown> | undefined;
      if (!payload) return;
      if (payload.type === "user_event") {
        const ev = payload.event as { id?: string; kind?: string; payload?: Record<string, unknown> } | undefined;
        if (ev?.kind === "pet_trophy") {
          const parsed = parseTrophyEvent(ev.id, ev.payload);
          if (parsed) enqueue(parsed);
        }
      } else if (payload.type === "user_event_ack") {
        const ackId = payload.event_id ? String(payload.event_id) : "";
        if (ackId) rememberAcked(ackId);
        setQueue((prev) => (ackId ? prev.filter((x) => x.id !== ackId) : prev));
      }
    });

    return () => {
      document.removeEventListener("visibilitychange", onVis);
      offWs();
    };
  }, [location.pathname]);

  const current = queue[0];
  if (!current) return null;

  const lang = getLang();
  const locName = current.location_name?.[lang] || current.location_name?.ru || "";
  const petFriend = current.trophies.find((tr) => tr.kind === "pet" && tr.species);
  const firstCard = current.trophies.find((tr) => tr.kind === "card" && tr.card)?.card;
  const firstAcc = current.trophies.find((tr) => tr.kind === "acc" && tr.acc_id);
  const pzdTrophy = current.trophies.find((tr) => tr.kind === "pzd");
  const bagTrophy = current.trophies.find((tr) => tr.kind === "bag_upgrade");
  const shareText = formatPetTrophyShareText(current, lang);

  const dismiss = (openTarget?: string) => {
    setShareOpen(false);
    setQueue((prev) => prev.slice(1));
    if (pzdTrophy?.balance !== undefined) {
      const cur = readCache<Record<string, unknown>>("user");
      if (cur) writeCache("user", { ...cur, pzd_balance: pzdTrophy.balance });
    }
    if (current.id) {
      rememberAcked(current.id);
      void api.ackEvent(current.id);
    }
    if (openTarget) navigate(openTarget);
  };

  const wearAccessory = async () => {
    if (!firstAcc?.acc_id || wearing) return;
    setWearing(true);
    try {
      const curAcc = Array.isArray(current.accessories) ? current.accessories : [];
      const next = curAcc.includes(firstAcc.acc_id) ? curAcc : [...curAcc, firstAcc.acc_id];
      const updated = await api.updateMyPet({ accessories: next });
      rememberMyPet(updated);
      const me = readCache<{ id?: string }>("user");
      if (me?.id) storePetOf(me.id, updated, true);
      toast.success(t("Украшение надето на питомца!"));
      dismiss();
    } catch (e) {
      toast.error((e as Error)?.message || t("Не получилось"));
    } finally {
      setWearing(false);
    }
  };

  return (
    <>
      <div className="cc-gift-backdrop" role="dialog" aria-modal="true" aria-label={t("Питомец кое-что приволок!")}>
        <GiftFireworks runKey={`pt:${current.id || current.expedition_id || "0"}`} />
        <div className="cc-gift-panel">
          <button type="button" className="cc-gift-close" aria-label={t("Закрыть")} onClick={() => dismiss()}>
            <X size={20} />
          </button>
          <div className="cc-gift-fx" aria-hidden="true">
            <div className="cc-gift-rays" />
            {Array.from({ length: 10 }, (_, i) => (
              <i
                key={i}
                className="cc-gift-spark"
                style={{ "--i": i, "--x": `${(i * 79) % 80 + 10}%`, "--y": `${(i * 43) % 62 + 22}%` } as CSSProperties}
              />
            ))}
          </div>

          <div className="cc-gift-kicker">
            <Trophy size={15} /> {current.pet_name} · {t("Ур. {n}", { n: current.rpg_level })}
          </div>
          <h2>{petFriend ? t("Питомец привёл нового друга!") : t("Питомец кое-что приволок!")}</h2>
          <p>
            {petFriend
              ? (locName
                ? t("Подружился в «{loc}» — новый питомец уже в вашей коллекции", { loc: locName })
                : t("Новый питомец уже в вашей коллекции"))
              : (locName
                ? t("Вернулся из «{loc}» с добычей", { loc: locName })
                : t("Добыча из похода уже в вашем профиле"))}
          </p>

          <div className="cc-gift-reveal cc-gift-pet">
            {petFriend?.species ? (
              <div className="cc-gift-pet-stage flex items-center justify-center gap-2">
                <PetSprite species={current.species} pose="purr" coat={current.color} sex={current.sex} acc={current.accessories} scale={0.62} />
                <span className="text-2xl leading-none">❤️</span>
                <PetSprite species={petFriend.species} pose="purr" scale={0.78} />
              </div>
            ) : firstCard ? (
              <div className="mb-2">
                <CollectibleCard card={firstCard} />
              </div>
            ) : firstAcc?.acc_id ? (
              <div className="cc-gift-pet-stage">
                <PetSprite
                  species={current.species}
                  pose="purr"
                  coat={current.color}
                  sex={current.sex}
                  acc={[firstAcc.acc_id]}
                  scale={0.86}
                />
              </div>
            ) : pzdTrophy ? (
              <div className="cc-gift-pet-stage flex items-center justify-center gap-4">
                <PetSprite species={current.species} pose="purr" coat={current.color} sex={current.sex} acc={current.accessories} scale={0.62} />
                <PzdCoin3D size={68} />
              </div>
            ) : (
              <div className="cc-gift-pet-stage flex items-center justify-center gap-3">
                <PetSprite species={current.species} pose="purr" coat={current.color} sex={current.sex} acc={current.accessories} scale={0.72} />
                {bagTrophy && <span className="text-5xl">{bagTrophy.emoji || "🎒"}</span>}
              </div>
            )}

            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
              {current.trophies.map((tr, i) => {
                const label =
                  tr.kind === "pet"
                    ? `${tr.name?.[lang] || tr.name?.ru || tr.title || tr.species}${tr.serial && tr.edition_size ? ` №${tr.serial}` : ""}`
                    : tr.kind === "pzd"
                      ? `+${tr.amount || 1} PZD`
                      : tr.kind === "card"
                        ? `${tr.title || t("Карточка")}${tr.serial ? ` №${tr.serial}` : ""}`
                        : tr.kind === "acc"
                          ? tr.title || tr.acc_id || t("Украшение")
                          : tr.name?.[lang] || tr.name?.ru || t("Новый рюкзак");
                return (
                  <span
                    key={`${tr.kind}-${i}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/12 border border-white/15 text-xs font-semibold text-white"
                  >
                    <span>{tr.emoji || "🎁"}</span>
                    <span>{label}</span>
                  </span>
                );
              })}
              {current.xp_earned ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-400/18 border border-emerald-300/30 text-xs font-semibold text-emerald-200">
                  <Sparkles className="w-3 h-3" />+{current.xp_earned} XP
                </span>
              ) : null}
            </div>
          </div>

          <div className="cc-gift-actions">
            {petFriend?.species ? (
              <button type="button" className="cc-gift-action" onClick={() => dismiss("/profile/pets")}>
                {t("Открыть в питомцах")}
              </button>
            ) : firstAcc?.acc_id ? (
              <button type="button" className="cc-gift-action" disabled={wearing} onClick={() => void wearAccessory()}>
                {wearing ? `${t("Надеть на питомца")}…` : t("Надеть на питомца")}
              </button>
            ) : firstCard ? (
              <button
                type="button"
                className="cc-gift-action"
                onClick={() => { void activateCardMotion().finally(() => dismiss("/profile/cards")); }}
              >
                {t("Забрать и открыть коллекцию")}
              </button>
            ) : (
              <button type="button" className="cc-gift-action" onClick={() => dismiss()}>
                {t("Забрать улов")}
              </button>
            )}
            <button
              type="button"
              className="cc-gift-action cc-gift-action--secondary inline-flex items-center justify-center gap-1.5"
              onClick={() => setShareOpen(true)}
            >
              <Share2 className="w-4 h-4" />
              {t("Поделиться в чат")}
            </button>
          </div>
        </div>
      </div>

      <ShareToChat
        open={shareOpen}
        text={shareText}
        includeChannels
        title={t("Поделиться уловом")}
        zIndex={1500}
        onClose={() => setShareOpen(false)}
        onSend={(targets, comment) =>
          sendToTargets(
            targets,
            comment,
            (chatId) => api.sendMessage(chatId, shareText),
            (tg) => (tg.kind === "saved" ? t("Добавлено в избранное") : t("Отправлено: {title}", { title: tg.title })),
          )
        }
      />
    </>
  );
}
