import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Gift, Sparkles, Volume2 } from "lucide-react";
import PetSprite from "@/components/pets/PetSprite";
import { APP_ICONS, type AppIconDef } from "@/lib/appIcon";
import { getLang, t } from "@/lib/i18n";
import { tapSound, type PetPack } from "@/lib/pets";
import { cn } from "@/lib/utils";
import "./PetGiftBubble.css";

export interface ParsedIconGift {
  sender: string;
  iconTitle: string;
  iconId: string;
  preview: string;
  serial: number | null;
  note: string;
}

const ICON_GIFT_RE = /^🎁\s+@(.+?)\s+подарил(?:\(а\)|а)?\s+иконку\s+«([^»]+)»(?:\s+№(\d+))?(?:\n«([\s\S]+?)»)?\s*$/;

function matchIconByTitle(rawTitle: string): AppIconDef | undefined {
  const norm = rawTitle.trim().toLowerCase();
  return APP_ICONS.find((x) => x.label.toLowerCase() === norm || x.id.toLowerCase() === norm);
}

/** Разбирает системное сообщение о подаренной иконке приложения в карточку. */
export function parseIconGiftMessage(content: string | null | undefined): ParsedIconGift | null {
  if (!content || !content.startsWith("🎁")) return null;
  const m = content.trim().match(ICON_GIFT_RE);
  if (!m) return null;
  const [, sender, iconTitle, serialRaw, note] = m;
  const def = matchIconByTitle(iconTitle);
  if (!def) return null;
  return {
    sender,
    iconTitle: iconTitle.trim(),
    iconId: def.id,
    preview: def.preview,
    serial: serialRaw ? Number(serialRaw) : null,
    note: (note || "").trim(),
  };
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
          {t("Иконка")}
        </span>
        {gift.serial != null && (
          <span className="px-2 h-5 rounded-full bg-[linear-gradient(90deg,#f5c842,#f07c8e)] text-[#2a2230] text-[10px] font-bold leading-5 tabular-nums shadow-xs">
            №{gift.serial}
          </span>
        )}
      </div>

      <div className="relative mt-2 mb-1 h-[112px] flex items-center justify-center">
        <img
          src={gift.preview}
          alt={t(gift.iconTitle)}
          className="w-22 h-22 rounded-[22%] object-cover shadow-[0_12px_28px_rgba(0,0,0,0.45)] border border-white/15"
        />
      </div>

      <div className="relative space-y-0.5">
        <p className="text-[16px] font-bold leading-tight text-white drop-shadow-xs">
          {t(gift.iconTitle)}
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
              navigate("/profile/appearance");
            }}
            className="w-full h-8 rounded-xl bg-[linear-gradient(90deg,#f5c842,#f59e0b)] text-[#231a08] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 shadow-sm active:opacity-90"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {t("Внешний вид")}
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
  serial: number | null;
  note: string;
}

const NAME_TO_SPECIES: Record<string, string> = {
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

const GIFT_RE = /^🎁\s+@(.+?)\s+подарил(?:\(а\)|а)?\s+питомца\s+«([^»]+)»(?:\s+№(\d+))?(?:\n«([\s\S]+?)»)?\s*$/;

/** Разбирает системное сообщение о подарке питомца в структурированную карточку. */
export function parsePetGiftMessage(content: string | null | undefined): ParsedPetGift | null {
  if (!content || !content.startsWith("🎁")) return null;
  const m = content.trim().match(GIFT_RE);
  if (!m) return null;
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

interface PetGiftBubbleProps {
  gift: ParsedPetGift;
  own: boolean;
}

/** Праздничная анимированная карточка подарка питомца в ленте чата. */
export default function PetGiftBubble({ gift, own }: PetGiftBubbleProps) {
  const navigate = useNavigate();
  const lang = getLang();
  const [pack, setPack] = useState<PetPack | null>(null);
  const [excited, setExcited] = useState(false);
  const [popping, setPopping] = useState(false);
  const timerRef = useRef(0);

  const title = pack?.name?.[lang] || pack?.name?.ru || gift.petName;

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

      {/* Шапка: бейдж «Подарок» + номер тиража */}
      <div className="relative flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 px-2 h-5 rounded-full bg-amber-400/18 text-amber-300 text-[10px] font-semibold tracking-wide uppercase">
          <Gift className="w-3 h-3" />
          {t("Подарок")}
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
