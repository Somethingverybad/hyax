import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { X, Gift } from "lucide-react";
import { api, type CollectibleCardInfo } from "@/api/client";
import { t } from "@/lib/i18n";
import CollectibleCard from "./CollectibleCard";
import { activateCardMotion } from "@/lib/cardMotion";
import "./CollectibleGiftHost.css";

const seenId = (card: CollectibleCardInfo) => card.reveal_revision ? `${card.id}:${card.reveal_revision}` : card.id;

/** Показываем новый экземпляр один раз для каждого аккаунта на этом устройстве. */
export default function CollectibleGiftHost() {
  const location = useLocation();
  const navigate = useNavigate();
  const checked = useRef(false);
  const [ownerId, setOwnerId] = useState("");
  const [queue, setQueue] = useState<CollectibleCardInfo[]>([]);
  const card = queue[0];

  useEffect(() => {
    if (location.pathname === "/auth" || !localStorage.getItem("access_token") || checked.current) return;
    checked.current = true;
    let active = true;
    Promise.all([api.getProfile(), api.listCollectibles()]).then(([profile, cards]) => {
      if (!active) return;
      const key = `hyax:collectibles:seen:${profile.id}`;
      let seen: string[] = [];
      try { seen = JSON.parse(localStorage.getItem(key) || "[]"); } catch { /* пустой список */ }
      setOwnerId(profile.id);
      setQueue(cards.filter((item) => !seen.includes(seenId(item))).reverse());
    }).catch(() => { checked.current = false; });
    return () => { active = false; checked.current = false; };
  }, [location.pathname]);

  useEffect(() => {
    const preview = (event: Event) => {
      const selected = (event as CustomEvent<CollectibleCardInfo>).detail;
      if (selected?.id) setQueue([selected]);
    };
    window.addEventListener("hyax:collectible-gift-preview", preview);
    return () => window.removeEventListener("hyax:collectible-gift-preview", preview);
  }, []);

  const dismiss = (openCollection = false) => {
    if (!card) return;
    if (ownerId) {
      const key = `hyax:collectibles:seen:${ownerId}`;
      try {
        const seen = JSON.parse(localStorage.getItem(key) || "[]") as string[];
        localStorage.setItem(key, JSON.stringify([...new Set([...seen, seenId(card)])].slice(-500)));
      } catch { /* Показ подарка не должен зависеть от хранилища */ }
    }
    setQueue((items) => openCollection ? [] : items.slice(1));
    if (openCollection) navigate("/profile/cards");
  };

  if (!card) return null;
  return <div className="cc-gift-backdrop" role="dialog" aria-modal="true" aria-label={t("Новая карточка в подарок")}>
    <div className="cc-gift-panel">
      <button type="button" className="cc-gift-close" aria-label={t("Закрыть")} onClick={() => dismiss()}><X size={20} /></button>
      <div className="cc-gift-rays" aria-hidden="true" />
      {Array.from({ length: 10 }, (_, i) => <i key={i} className="cc-gift-spark" style={{ "--i": i, "--x": `${(i * 79) % 80 + 10}%`, "--y": `${(i * 43) % 62 + 22}%` } as CSSProperties} aria-hidden="true" />)}
      <div className="cc-gift-kicker"><Gift size={16} /> WYX</div>
      <h2>{t("Новая карточка в подарок")}</h2>
      <p>{t("Тебе выдали коллекционную карточку")}</p>
      <div className="cc-gift-reveal"><CollectibleCard card={card} /></div>
      <button type="button" className="cc-gift-action" onClick={() => { void activateCardMotion().finally(() => dismiss(true)); }}>{t("Принять подарок")}</button>
    </div>
  </div>;
}
