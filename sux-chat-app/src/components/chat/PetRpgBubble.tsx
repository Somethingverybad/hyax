import { useEffect, useRef, useState } from "react";
import { BookOpen, MapPin, Sparkles, Trophy } from "lucide-react";
import { api, type Pet } from "@/api/client";
import PetSprite from "@/components/pets/PetSprite";
import { t } from "@/lib/i18n";
import { cachedPetOf, storePetOf, tapSound, type PetPack } from "@/lib/pets";
import { cn } from "@/lib/utils";

const inflightPetOf = new Map<string, Promise<Pet | null>>();

function fetchPetLook(ownerId: string, persist: boolean): Promise<Pet | null> {
  const existing = inflightPetOf.get(ownerId);
  if (existing) return existing;
  const p = api.getPetOf(ownerId)
    .then((pet) => {
      storePetOf(ownerId, pet, persist);
      return pet;
    })
    .catch(() => null)
    .finally(() => {
      inflightPetOf.delete(ownerId);
    });
  inflightPetOf.set(ownerId, p);
  return p;
}

export interface ParsedPetRpgCard {
  kind: "diary" | "trophy";
  petName: string;
  species: string;
  level: number;
  location: string;
  body: string;
  lootLine?: string;
}

const SPECIES_BY_NAME: Record<string, string> = {
  "клубничная фея": "strawberry", "strawberry fairy": "strawberry", "strawberry": "strawberry", "딸기 요정": "strawberry",
  "кровосос": "bloodsucker", "bloodsucker": "bloodsucker", "블러드서커": "bloodsucker",
  "червяк": "worm", "worm": "worm", "지렁이": "worm",
  "кот": "cat", "cat": "cat", "고양이": "cat",
  "котик": "kitty", "kitty": "kitty", "아기 고양이": "kitty",
  "пёс": "dog", "пес": "dog", "собака": "dog", "dog": "dog", "강아지": "dog",
  "жаба": "frog", "frog": "frog", "개구리": "frog",
  "кролик": "rabbit", "rabbit": "rabbit", "토끼": "rabbit",
  "зайчик": "bunny", "bunny": "bunny", "아기 토끼": "bunny",
  "миса-миса": "misa", "misa-misa": "misa", "misa": "misa", "미사미사": "misa",
  "попои": "popoi", "попой": "popoi", "popoi": "popoi", "포포이": "popoi",
  "снеговик": "snowman", "snowman": "snowman", "눈사람": "snowman",
  "ёлка": "tree", "елка": "tree", "christmas tree": "tree", "tree": "tree", "크리스마스 트리": "tree",
};

const DIARY_HEADER_RE = /^📓\s+(?:Дневник питомца|Pet Diary|펫 일기)\s*·\s*(.+?)\s*\(([^,()]+),\s*(?:Ур\.|Lv\.)\s*(\d+)\)\s*$/;
const TROPHY_HEADER_RE = /^🏆\s+(?:Улов питомца|Pet Haul|펫 전리품)\s*·\s*(.+?)\s*\(([^,()]+),\s*(?:Ур\.|Lv\.)\s*(\d+)\)\s*$/;

/** Разбирает пересланную запись дневника или карточку улова питомца (RU / EN / KO). */
export function parsePetRpgMessage(content: string | null | undefined): ParsedPetRpgCard | null {
  if (!content) return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith("📓") && !trimmed.startsWith("🏆")) return null;
  const lines = trimmed.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;

  const dm = lines[0].match(DIARY_HEADER_RE);
  const tm = !dm ? lines[0].match(TROPHY_HEADER_RE) : null;
  const m = dm || tm;
  if (!m) return null;

  const [, petName, rawSpecies, rawLevel] = m;
  const species = SPECIES_BY_NAME[rawSpecies.trim().toLowerCase()] || "cat";
  const level = Math.max(1, Number(rawLevel) || 1);

  let location = "";
  let lootLine = "";
  const bodyParts: string[] = [];

  for (const line of lines.slice(1)) {
    if (line.startsWith("📍")) {
      location = line.replace(/^📍\s*/, "").trim();
    } else if (line.startsWith("🎁")) {
      lootLine = line.replace(/^🎁\s*(?:Приволок:|Loot:|획득:)?\s*/i, "").trim();
    } else {
      bodyParts.push(line.replace(/^«|»$/g, ""));
    }
  }

  return {
    kind: dm ? "diary" : "trophy",
    petName: petName.trim(),
    species,
    level,
    location,
    body: bodyParts.join("\n").trim(),
    lootLine,
  };
}

/** Стилизованная интерактивная карточка записи дневника или улова питомца в чате. */
export default function PetRpgBubble({
  card,
  own,
  ownerId,
}: {
  card: ParsedPetRpgCard;
  own: boolean;
  ownerId?: string | null;
}) {
  const [pack, setPack] = useState<PetPack | null>(null);
  const [excited, setExcited] = useState(false);
  const [ownerPet, setOwnerPet] = useState<Pet | null>(() => (ownerId ? (cachedPetOf(ownerId, own) ?? null) : null));
  const timerRef = useRef(0);

  useEffect(() => {
    if (!ownerId) {
      setOwnerPet(null);
      return;
    }
    const cached = cachedPetOf(ownerId, own);
    if (cached !== undefined) {
      setOwnerPet(cached);
      return;
    }
    let alive = true;
    void fetchPetLook(ownerId, own).then((pet) => {
      if (alive) setOwnerPet(pet);
    });
    return () => { alive = false; };
  }, [ownerId, own]);

  const look = ownerPet && ownerPet.species === card.species ? ownerPet : null;
  const isTrophy = card.kind === "trophy";

  const onTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    tapSound(pack, look?.tap_sound_url);
    setExcited(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setExcited(false), 2200);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onTap}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onTap(e as unknown as React.MouseEvent); }}
      className={cn(
        "relative w-[min(286px,78vw)] rounded-2xl overflow-hidden p-3.5 text-left select-none cursor-pointer border shadow-md transition-transform active:scale-[0.98]",
        isTrophy
          ? "bg-[linear-gradient(155deg,#2a1e0e,#1b1428_55%,#141624)] border-amber-400/35 text-white"
          : "bg-[linear-gradient(155deg,#18232c,#171a26_60%,#13151f)] border-emerald-400/25 text-white",
      )}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span
          className={cn(
            "inline-flex items-center gap-1 px-2 h-5 rounded-full text-[10px] font-bold uppercase tracking-wide",
            isTrophy ? "bg-amber-400/20 text-amber-300" : "bg-emerald-400/18 text-emerald-300",
          )}
        >
          {isTrophy ? <Trophy className="w-3 h-3" /> : <BookOpen className="w-3 h-3" />}
          {isTrophy ? t("Улов питомца") : t("Дневник питомца")}
        </span>
        <span className="px-2 h-5 rounded-full bg-white/10 text-white/90 text-[10px] font-bold leading-5 tabular-nums">
          {t("Ур. {n}", { n: card.level })}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <div className="w-16 h-16 rounded-xl bg-white/8 border border-white/10 shrink-0 flex items-center justify-center overflow-hidden">
          <PetSprite
            species={card.species}
            pose={excited ? "purr" : "sit"}
            coat={look?.color}
            sex={look?.sex}
            acc={look?.accessories}
            scale={0.34}
            onPack={setPack}
          />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold leading-tight truncate text-white">{card.petName}</p>
          {card.location && (
            <p className="mt-1 text-[11px] text-white/65 flex items-center gap-1 truncate">
              <MapPin className="w-3 h-3 shrink-0 opacity-75" />
              <span className="truncate">{card.location}</span>
            </p>
          )}
        </div>
      </div>

      {card.lootLine && (
        <div className="mt-2.5 rounded-xl bg-amber-400/15 border border-amber-300/30 px-2.5 py-1.5 text-[12px] font-semibold text-amber-200 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          <span className="break-words">{card.lootLine}</span>
        </div>
      )}

      {card.body && (
        <div className="mt-2.5 rounded-xl bg-white/8 border border-white/10 px-2.5 py-2 text-[12.5px] leading-snug text-white/92 break-words">
          «{card.body}»
        </div>
      )}
    </div>
  );
}
