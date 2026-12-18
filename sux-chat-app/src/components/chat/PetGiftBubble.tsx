import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Gift, Layers, Sparkles, Volume2 } from "lucide-react";
import { Aura, type AuraStyle } from "@/components/Aura";
import PetSprite from "@/components/pets/PetSprite";
import { APP_ICONS, type AppIconDef } from "@/lib/appIcon";
import { getLang, t } from "@/lib/i18n";
import { tapSound, type PetPack } from "@/lib/pets";
import { cn } from "@/lib/utils";
import "./PetGiftBubble.css";

export interface ParsedIconGift {
  kind: "icon" | "aura" | "card";
  sender: string;
  title: string;
  iconId?: string;
  preview?: string;
  auraStyle?: AuraStyle;
  serial: number | null;
  note: string;
}

const ICON_GIFT_RE = /^🎁\s+@(.+?)\s+подарил(?:\(а\)|а)?\s+иконку\s+«([^»]+)»(?:\s+№(\d+))?(?:\n«([\s\S]+?)»)?\s*$/;
const AURA_GIFT_RE = /^🎁\s+@(.+?)\s+подарил(?:\(а\)|а)?\s+ауру\s+«([^»]+)»(?:\n«([\s\S]+?)»)?\s*$/;
const CARD_GIFT_RE = /^🎁\s+@(.+?)\s+подарил(?:\(а\)|а)?\s+карточку\s+«([^»]+)»(?:\s+№(\d+))?(?:\n«([\s\S]+?)»)?\s*$/;

const NAME_TO_AURA: Record<string, AuraStyle> = {
  "гирлянда": "garland",
  "garland": "garland",
  "неон": "neon",
  "neon": "neon",
  "пиксельное пламя": "pixel_fire",
  "pixel fire": "pixel_fire",
  "pixel_fire": "pixel_fire",
};

function matchIconByTitle(rawTitle: string): AppIconDef | undefined {
  const norm = rawTitle.trim().toLowerCase();
  return APP_ICONS.find((x) => x.label.toLowerCase() === norm || x.id.toLowerCase() === norm);
}

/** Разбирает системное сообщение о подаренной иконке, ауре или коллекционной карточке. */
export function parseIconGiftMessage(content: string | null | undefined): ParsedIconGift | null {
  if (!content || !content.startsWith("🎁")) return null;
  const trimmed = content.trim();

  const mIcon = trimmed.match(ICON_GIFT_RE);
  if (mIcon) {
    const [, sender, iconTitle, serialRaw, note] = mIcon;
    const def = matchIconByTitle(iconTitle);
    if (!def) return null;
    return {
      kind: "icon",
      sender,
      title: iconTitle.trim(),
      iconId: def.id,
      preview: def.preview,
      serial: serialRaw ? Number(serialRaw) : null,
      note: (note || "").trim(),
    };
  }

  const mAura = trimmed.match(AURA_GIFT_RE);
  if (mAura) {
    const [, sender, auraTitle, note] = mAura;
    const auraStyle = NAME_TO_AURA[auraTitle.trim().toLowerCase()];
    if (!auraStyle) return null;
    return {
      kind: "aura",
      sender,
      title: auraTitle.trim(),
      auraStyle,
      serial: null,
      note: (note || "").trim(),
    };
  }

  const mCard = trimmed.match(CARD_GIFT_RE);
  if (mCard) {
    const [, sender, cardTitle, serialRaw, note] = mCard;
    return {
      kind: "card",
      sender,
      title: cardTitle.trim(),
      serial: serialRaw ? Number(serialRaw) : null,
      note: (note || "").trim(),
    };
  }

  return null;
}

export function IconGiftBubble({ gift, own }: { gift: ParsedIconGift; own: boolean }) {
  const navigate = useNavigate();
  const [popping, setPopping] = useState(false);

  const handleTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    setPopping(false);
    requestAnimationFrame(() => setPopping(true));
    window.setTimeout(() => setPopping(false), 900);
  };

  const badgeLabel = gift.kind === "aura" ? t("Аура") : gift.kind === "card" ? t("Карточка") : t("Иконка");
  const actionPath = gift.kind === "aura" ? "/profile/aura" : gift.kind === "card" ? "/profile/cards" : "/profile/appearance";
  const actionLabel = gift.kind === "aura" ? t("Открыть ауру") : gift.kind === "card" ? t("Коллекция") : t("Внешний вид");

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleTap}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") handleTap(e as unknown as React.MouseEvent); }}
      className={cn("pet-gift-card cursor-pointer text-center", popping && "pet-gift-card--pop")}
    >
      <span aria-hidden className="pet-gift-card__sheen" />
      <span aria-hidden className="pet-gift-card__glow" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--1" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--2" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--3" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--4" />

      <div className="relative flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 px-2 h-5 rounded-full bg-amber-400/18 text-amber-300 text-[10px] font-semibold tracking-wide uppercase">
          <Gift className="w-3 h-3" />
          {badgeLabel}
        </span>
        {gift.serial != null && (
          <span className="px-2 h-5 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[10px] font-bold leading-5 tabular-nums shadow-xs">
            №{gift.serial}
          </span>
        )}
      </div>

      <div className="relative mt-2 mb-1 h-[112px] flex items-center justify-center">
        {gift.kind === "icon" && gift.preview ? (
          <img
            src={gift.preview}
            alt={t(gift.title)}
            className="w-22 h-22 rounded-[22%] object-cover shadow-[0_12px_28px_rgba(0,0,0,0.45)] border border-white/15"
          />
        ) : gift.kind === "aura" && gift.auraStyle ? (
          <Aura active owner={{ aura_style: gift.auraStyle }} size={74}>
            <div className="w-[74px] h-[74px] rounded-full bg-[radial-gradient(circle_at_35%_30%,rgba(255,255,255,0.25),rgba(18,24,20,0.9))] border border-white/15 grid place-items-center shadow-lg">
              <Sparkles className="w-7 h-7 text-amber-300" />
            </div>
          </Aura>
        ) : (
          <div className="w-[72px] h-[98px] rounded-xl bg-[linear-gradient(145deg,rgba(245,200,66,0.28),rgba(168,85,247,0.32),rgba(15,23,42,0.9))] border border-amber-300/35 shadow-[0_12px_28px_rgba(0,0,0,0.45)] flex flex-col items-center justify-center gap-1.5 px-2">
            <Layers className="w-7 h-7 text-amber-300" />
            <span className="text-[9px] font-bold uppercase tracking-wider text-amber-100/90">WYX CARD</span>
          </div>
        )}
      </div>

      <div className="relative space-y-0.5">
        <p className="text-[16px] font-bold leading-tight text-white drop-shadow-xs">
          {gift.kind === "card" ? gift.title : t(gift.title)}
        </p>
        <p className="text-[12px] text-amber-200/80 truncate">
          {t("от @{name}", { name: gift.sender })}
        </p>
      </div>

      {gift.note && (
        <div className="relative mt-2.5 rounded-xl bg-white/10 border border-white/12 px-2.5 py-1.5 text-[12px] leading-snug text-white/95 italic break-words">
          «{gift.note}»
        </div>
      )}

      {!own && (
        <div className="relative mt-3">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              navigate(actionPath);
            }}
            className="w-full h-8 rounded-xl bg-[linear-gradient(90deg,#f5c842,#f59e0b)] text-[#231a08] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 shadow-sm active:opacity-90"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export interface ParsedPetGift {
  sender: string;
  petName: string;
  species: string;
  accessory?: string;
  serial: number | null;
  note: string;
}

const NAME_TO_SPECIES: Record<string, string> = {
  "клубничная фея": "strawberry",
  "strawberry fairy": "strawberry",
  "strawberry": "strawberry",
  "딸기 요정": "strawberry",
  "кровосос": "bloodsucker",
  "bloodsucker": "bloodsucker",
  "червяк": "worm",
  "worm": "worm",
  "миса-миса": "misa",
  "misa-misa": "misa",
  "misa": "misa",
  "попой": "popoi",
  "popoi": "popoi",
  "снеговик": "snowman",
  "snowman": "snowman",
  "ёлка": "tree",
  "елка": "tree",
  "tree": "tree",
};

const NAME_TO_ACCESSORY: Record<string, string> = {
  "новогодняя шапка": "santa_hat",
  "santa hat": "santa_hat",
  "santa_hat": "santa_hat",
  "бантик": "bow_head",
  "цветок": "flower",
  "корона": "crown",
  "шляпа": "hat",
  "повязка": "headband",
  "цилиндр": "top_hat",
  "звезда": "star",
  "кепка": "cap",
  "наушники": "headphones",
  "бандана": "bandana",
};

const GIFT_RE = /^🎁\s+@(.+?)\s+подарил(?:\(а\)|а)?\s+питомца\s+«([^»]+)»(?:\s+№(\d+))?(?:\n«([\s\S]+?)»)?\s*$/;
const ACC_GIFT_RE = /^🎁\s+@(.+?)\s+подарил(?:\(а\)|а)?\s+украшение\s+«([^»]+)»(?:\s+№(\d+))?(?:\n«([\s\S]+?)»)?\s*$/;

/** Разбирает системное сообщение о подарке питомца или украшения в структурированную карточку. */
export function parsePetGiftMessage(content: string | null | undefined): ParsedPetGift | null {
  if (!content || !content.startsWith("🎁")) return null;
  const trimmed = content.trim();
  const m = trimmed.match(GIFT_RE);
  if (m) {
    const [, sender, petName, serialRaw, note] = m;
    const species = NAME_TO_SPECIES[petName.trim().toLowerCase()];
    if (!species) return null;
    return {
      sender,
      petName: petName.trim(),
      species,
      serial: serialRaw ? Number(serialRaw) : null,
      note: (note || "").trim(),
    };
  }

  const mAcc = trimmed.match(ACC_GIFT_RE);
  if (mAcc) {
    const [, sender, accName, serialRaw, note] = mAcc;
    const accId = NAME_TO_ACCESSORY[accName.trim().toLowerCase()];
    if (!accId) return null;
    return {
      sender,
      petName: accName.trim(),
      species: "cat",
      accessory: accId,
      serial: serialRaw ? Number(serialRaw) : null,
      note: (note || "").trim(),
    };
  }

  return null;
}

interface PetGiftBubbleProps {
  gift: ParsedPetGift;
  own: boolean;
}

/** Праздничная анимированная карточка подарка питомца или шапки в ленте чата. */
export default function PetGiftBubble({ gift, own }: PetGiftBubbleProps) {
  const navigate = useNavigate();
  const lang = getLang();
  const [pack, setPack] = useState<PetPack | null>(null);
  const [excited, setExcited] = useState(false);
  const [popping, setPopping] = useState(false);
  const timerRef = useRef(0);

  const title = gift.accessory
    ? t(gift.petName)
    : (pack?.name?.[lang] || pack?.name?.ru || gift.petName);

  const handleCardTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    tapSound(pack);
    setExcited(true);
    setPopping(false);
    requestAnimationFrame(() => setPopping(true));
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setExcited(false);
      setPopping(false);
    }, 2400);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleCardTap}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") handleCardTap(e as unknown as React.MouseEvent); }}
      className={cn("pet-gift-card cursor-pointer text-center", popping && "pet-gift-card--pop")}
    >
      <span aria-hidden className="pet-gift-card__sheen" />
      <span aria-hidden className="pet-gift-card__glow" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--1" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--2" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--3" />
      <span aria-hidden className="pet-gift-card__spark pet-gift-card__spark--4" />

      {/* Шапка: бейдж «Подарок» / «Украшение» + номер тиража */}
      <div className="relative flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 px-2 h-5 rounded-full bg-amber-400/18 text-amber-300 text-[10px] font-semibold tracking-wide uppercase">
          <Gift className="w-3 h-3" />
          {gift.accessory ? t("Украшение") : t("Подарок")}
        </span>
        {gift.serial != null && (
          <span className="px-2 h-5 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[10px] font-bold leading-5 tabular-nums shadow-xs">
            №{gift.serial}
          </span>
        )}
      </div>

      {/* Живой питомец на подиуме */}
      <div className="relative mt-1 h-[126px] flex items-center justify-center">
        <PetSprite
          species={gift.species}
          pose={excited ? "purr" : "sit"}
          sex="f"
          acc={gift.accessory ? [gift.accessory] : undefined}
          scale={0.56}
          onPack={setPack}
        />
      </div>

      {/* Название и даритель */}
      <div className="relative space-y-0.5">
        <p className="text-[16px] font-bold leading-tight text-white drop-shadow-xs">
          {title}
        </p>
        <p className="text-[12px] text-amber-200/80 truncate">
          {t("от @{name}", { name: gift.sender })}
        </p>
      </div>

      {/* Подпись-поздравление */}
      {gift.note && (
        <div className="relative mt-2.5 rounded-xl bg-white/10 border border-white/12 px-2.5 py-1.5 text-[12px] leading-snug text-white/95 italic break-words">
          «{gift.note}»
        </div>
      )}

      {/* Кнопка действия */}
      <div className="relative mt-3">
        {!own ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              navigate("/profile/pets");
            }}
            className="w-full h-8 rounded-xl bg-[linear-gradient(90deg,#f5c842,#f59e0b)] text-[#231a08] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 shadow-sm active:opacity-90"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {t("Открыть питомцев")}
          </button>
        ) : (
          <div className="w-full h-7 rounded-xl bg-white/10 text-amber-100/85 text-[11px] font-medium inline-flex items-center justify-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5 text-amber-300" />
            {excited ? t("Кайфует!") : t("Нажми на питомца")}
          </div>
        )}
      </div>
    </div>
  );
}
