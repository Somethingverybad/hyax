import { useEffect, useRef, useState } from "react";
import { ChevronRight, Compass, Hand, Heart, Loader2, Shirt, Utensils } from "lucide-react";
import type { Pet, PetAction } from "@/api/client";
import { getLang, t } from "@/lib/i18n";
import { moodInfo, petDisplayName, petRpgStatusLine, profilePose, tapSound, type PetPack } from "@/lib/pets";
import Identicon from "@/components/Identicon";
import PetSprite from "./PetSprite";

// Static scenery. Only the active pet and short responses need animation.
function Clearing() {
  return (
    <svg aria-hidden viewBox="0 0 360 230" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 w-full h-full pointer-events-none">
      <defs>
        <linearGradient id="pet-sky" x2="0" y2="1">
          <stop stopColor="#193c40"/><stop offset=".72" stopColor="#86ac83"/><stop offset="1" stopColor="#b0cb86"/>
        </linearGradient>
        <radialGradient id="pet-grass" cx=".5" cy=".15" r=".65">
          <stop stopColor="#92b468"/><stop offset="1" stopColor="#315948"/>
        </radialGradient>
        <path id="pet-pine" d="M0 0L-9 27l5-2-12 24 8-3-15 24 20-3v12h6V67l20 3-15-24 8 3L4 25l5 2Z"/>
        <path id="pet-star" d="M0-5Q.7-.6 4 0 .7.6 0 5-.7.6-4 0-.7-.6 0-5"/>
        <g id="pet-bloom"><path d="M0 0v8l-4-3" stroke="#98bb74" fill="none"/><path d="M0 0C-10 0-3-7 0-1 0-9 6-6 2-1 10-3 6 4 1 1 4 8-4 6 0 0Z" fill="currentColor"/><circle r="1.5" fill="#ffc967"/></g>
      </defs>
      <path fill="url(#pet-sky)" d="M0 0H360V230H0Z"/>
      <path d="M290 24a18 18 0 1 0 19 24 19 19 0 0 1-19-24" fill="#fff5c9"/>
      <g fill="#fff8cb">{[[34,53],[83,28],[110,68],[238,41],[323,72],[258,89],[59,96]].map(([x,y],i)=><use key={x} href="#pet-star" transform={`translate(${x} ${y}) scale(${i%2?1:.6})`}/>)}</g>
      <path fill="#527e6e" d="M0 103Q52 87 135 149T360 87V230H0Z"/>
      <path fill="#416d60" d="M0 134Q58 166 211 141T360 128V230H0Z"/>
      {[[12,68,1.45],[48,96,1.05],[80,115,.78],[105,132,.52],[269,124,.65],[311,93,1.15],[346,63,1.5]].map(([x,y,k],i)=><use key={x} href="#pet-pine" fill={i%2?"#295448":"#356256"} transform={`translate(${x} ${y}) scale(${k})`}/>)}
      <path fill="#254c40" d="M0 130q22-7 33 18 20-10 36 10l225 4q9-18 28-14 12-30 38-20V230H0Z"/>
      <ellipse cx="180" cy="227" rx="235" ry="66" fill="url(#pet-grass)"/>
      <ellipse cx="180" cy="185" rx="66" ry="9" fill="#152f2c" opacity=".3"/>
      <path fill="#234b40" d="M0 179q29-2 38 25 21-9 30 7 29-5 55 19H0ZM360 180q-25 3-35 20-14-5-29 11-33-2-56 19h120Z"/>
      {[[19,202],[42,217],[67,189],[84,209],[278,195],[312,211],[330,183],[344,206]].map(([x,y],i)=><use key={x} href="#pet-bloom" x={x} y={y} color={i%3?"#fff2bb":"#ffab90"}/>)}
    </svg>
  );
}

type Props = {
  pet: Pet;
  pack?: PetPack;
  pending: PetAction | null;
  later: string;
  care: (action: PetAction) => Promise<boolean>;
  wardrobe: () => void;
  diary: () => void;
};

export default function PetHome({ pet, pack, pending, later, care, wardrobe, diary }: Props) {
  const lang = getLang();
  const name = petDisplayName(pet, pack ?? null, lang);
  const mood = moodInfo(pet.mood, pet.sex);
  const [reaction, setReaction] = useState<PetAction | null>(null);
  const timeout = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; window.clearTimeout(timeout.current); };
  }, []);
  function reactTo(action: PetAction) {
    if (!mounted.current) return;
    window.clearTimeout(timeout.current);
    setReaction(action);
    if (action === "pet") tapSound(pack, pet.tap_sound_url);
    timeout.current = window.setTimeout(() => setReaction(null), action === "feed" ? 3000 : 2600);
  }
  const pose = reaction === "feed" ? "eat" : reaction ? "purr" : profilePose(pet.mood);
  const level = Math.max(0, Math.min(100, pet.level));
  return (
    <div className="w-full space-y-4">
      <button type="button" onClick={() => reactTo("pet")} aria-label={t("Погладить {name}", { name })}
        className="relative isolate block w-full overflow-hidden rounded-[26px] bg-[#315948] min-h-[216px] aspect-[36/23]">
        <Clearing />
        <span className="absolute inset-x-0 bottom-[6%] flex justify-center motion-safe:transition-transform active:scale-95">
          <PetSprite species={pet.species} pose={pose} coat={pet.color} sex={pet.sex} acc={pet.accessories} scale={0.78} />
        </span>
        {reaction && <span className="absolute top-[14%] left-[64%] rounded-full bg-white p-2 text-rose-500 shadow-sm motion-safe:animate-in motion-safe:zoom-in">
          {reaction === "feed" ? <Utensils size={19}/> : <Heart size={19} fill="currentColor"/>}
        </span>}
      </button>
      <div className="px-1">
        <div className="flex gap-3 items-center justify-between">
          <h2 className="min-w-0 truncate text-[24px] font-semibold tracking-tight">{name}</h2>
          <span className="shrink-0 inline-flex items-center gap-1.5 text-small font-medium">
            <Heart size={16} fill={mood.color} stroke={mood.color}/>{mood.label}
          </span>
        </div>
        <div className="flex items-center gap-3 mt-1">
          <div role="meter" aria-label={t("Состояние: {n}%", { n: level })} aria-valuenow={level} aria-valuemin={0} aria-valuemax={100}
            className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full motion-safe:transition-[width] duration-500" style={{width: level+"%", background: mood.color}}/>
          </div>
          <span className="text-small font-semibold tabular-nums">{level}%</span>
        </div>
      </div>
      <div>
        <div className="grid grid-cols-2 gap-2.5">
          {(["feed", "pet"] as const).map(action => {
            const Icon = action === "feed" ? Utensils : Hand;
            return <button type="button" key={action} disabled={!!pending || !pet.can_care} aria-busy={pending === action}
              onClick={async () => { if (await care(action)) reactTo(action); }}
              className={`min-h-[52px] rounded-2xl flex items-center justify-center gap-2 text-[15px] font-semibold motion-safe:transition-transform enabled:active:scale-95 disabled:opacity-60 ${action === "feed" ? "bg-primary text-primary-foreground" : "bg-surface-2 text-foreground"}`}>
              {pending === action ? <Loader2 className="animate-spin" size={19}/> : <Icon size={19}/>}
              {action === "feed" ? t("Покормить") : t("Погладить")}
            </button>;
          })}
        </div>
        <p role="status" className="mt-2.5 text-center text-caption text-subtle">
          {pet.can_care ? t("Одно действие в сутки — и +1 к вайбу") : later ? t("Сегодня вы уже ухаживали — снова {when}", {when:later}) : t("Сегодня вы уже ухаживали")}
        </p>
      </div>
      <div className="border-t border-border divide-y divide-border">
        <button type="button" onClick={wardrobe} className="w-full flex items-center gap-3 text-left py-3.5 px-1 active:opacity-70">
          <Shirt size={21} className="shrink-0 text-subtle"/>
          <span className="font-medium flex-1">{t("Гардероб")}</span>
          <span className="text-small text-subtle truncate">{pack?.name[lang] || pack?.name.ru}</span>
          <ChevronRight size={17} className="text-subtle shrink-0"/>
        </button>
        <button type="button" onClick={diary} className="w-full flex items-center gap-3 text-left py-3.5 px-1 active:opacity-70">
          <Compass size={21} className="shrink-0 text-subtle"/>
          <span className="flex-1 min-w-0">
            <span className="block font-medium truncate">{petRpgStatusLine(pet,lang)}</span>
            <span className="block text-caption text-subtle">{pet.rpg ? t("Ур. {n} · слотов: {used}/{total}", { n: pet.rpg.rpg_level, used: pet.rpg.slots_used, total: pet.rpg.slots_total }) : t("Откройте дневник, чтобы следить за вылазками")}</span>
          </span>
          <ChevronRight size={17} className="text-subtle shrink-0"/>
        </button>
        {pet.today.length > 0 && <div className="flex items-center gap-3 py-3 px-1">
          <div className="flex -space-x-2">{pet.today.slice(0,6).map(c=><div key={c.who.id+c.at} title={c.who.username} className="w-7 h-7 overflow-hidden rounded-full ring-2 ring-background"><Identicon id={c.who.id} avatarUrl={c.who.avatar_url} className="w-full h-full"/></div>)}</div>
          <span className="text-caption text-subtle">{t("Сегодня ухаживали: {n}", { n:pet.today.length })}</span>
        </div>}
      </div>
    </div>
  );
}
