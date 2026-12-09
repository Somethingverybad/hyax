import { Check } from "lucide-react";
import { getLang, t } from "@/lib/i18n";
import { coatSwatch, customPrimarySlot, parseCustomCoat, type PetPack } from "@/lib/pets";
import { cn } from "@/lib/utils";

/** Кружки окрасов пака + ручной выбор цвета тела и глаз (`c:RRGGBB:RRGGBB`). */
export default function CoatSwatches({ pack, value, onPick }: { pack: PetPack; value: string; onPick: (id: string) => void }) {
  const lang = getLang();
  const pal = pack.palette || {};
  const primarySlot = customPrimarySlot(pal);
  const canCustom = Boolean(primarySlot && pal.eye);
  const custom = parseCustomCoat(value);
  const presetColors = (!custom && value ? pack.coats?.[value]?.colors : undefined) || {};
  const bodyHex = custom?.body || (primarySlot ? presetColors[primarySlot] || pal[primarySlot] : undefined) || "#FFFFFF";
  const eyeHex = custom?.eye || presetColors.eye || pal.eye || "#1E2434";
  const bodyLabel = primarySlot === "hoodie" || primarySlot === "scarf" ? t("Одежда") : t("Тело");

  const pickCustom = (nextBody: string, nextEye: string) => {
    onPick(`c:${nextBody.replace("#", "").toUpperCase()}:${nextEye.replace("#", "").toUpperCase()}`);
  };

  return (
    <div className="space-y-2.5">
      <div className="grid gap-2 justify-items-center" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(40px, 1fr))" }}>
        {Object.entries(pack.coats || {}).map(([id, coat]) => {
          const sw = coatSwatch(pack, id);
          const on = !custom && value === id;
          const label = coat.name[lang] || coat.name.ru || id;
          return (
            <button key={id} type="button" onClick={() => onPick(id)} aria-label={label} title={label} aria-pressed={on}
              className={cn("w-9 h-9 rounded-full grid place-items-center transition-transform active:scale-95", on && "ring-2 ring-foreground/80 ring-offset-2 ring-offset-background")}
              style={{ background: sw.fur, boxShadow: "inset 0 0 0 1.5px rgba(0,0,0,.18)" }}>
              {on
                ? <span className="w-5 h-5 rounded-full bg-black/45 grid place-items-center"><Check className="w-3.5 h-3.5 text-white" strokeWidth={3} /></span>
                : <span className="w-3 h-3 rounded-full" style={{ background: sw.tip }} />}
            </button>
          );
        })}
      </div>
      {canCustom && (
        <div className="flex items-center gap-3 pt-1 text-xs text-subtle">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="color"
              value={bodyHex.length === 7 ? bodyHex : "#FFFFFF"}
              onChange={(e) => pickCustom(e.target.value, eyeHex)}
              aria-label={bodyLabel}
              className="w-6 h-6 rounded-full border border-foreground/20 bg-transparent p-0 cursor-pointer"
            />
            <span>{bodyLabel}</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="color"
              value={eyeHex.length === 7 ? eyeHex : "#1E2434"}
              onChange={(e) => pickCustom(bodyHex, e.target.value)}
              aria-label={t("Глаза")}
              className="w-6 h-6 rounded-full border border-foreground/20 bg-transparent p-0 cursor-pointer"
            />
            <span>{t("Глаза")}</span>
          </label>
        </div>
      )}
    </div>
  );
}
