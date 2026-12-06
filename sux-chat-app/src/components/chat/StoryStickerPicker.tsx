import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { api, type StickerPackInfo } from "@/api/client";
import { t } from "@/lib/i18n";
import StickerView from "./StickerView";
import { loadStorySticker, type StoryStickerMedia } from "./storyStickerMedia";

type Sticker = { id: string; file_url: string; emoji?: string };

export default function StoryStickerPicker({ onAdd }: { onAdd: (image: StoryStickerMedia) => void }) {
  const [packs, setPacks] = useState<StickerPackInfo[]>([]);
  const [pack, setPack] = useState("");
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const lifecycle = useRef(0);

  useEffect(() => {
    const version = ++lifecycle.current;
    void api.getMyStickerPacks().then((items: { pack: StickerPackInfo }[]) => {
      if (lifecycle.current === version) setPacks(items.map(({ pack }) => pack).filter((pack) => pack.kind !== "emoji"));
    }).catch(() => {
      if (lifecycle.current === version) setError(t("Не удалось загрузить наборы стикеров"));
    });
    return () => { lifecycle.current++; };
  }, [retry]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setStickers([]);
    const request = pack ? api.getStickers(pack) : api.getRecentStickers();
    void request.then((items: Sticker[]) => {
      if (alive) setStickers(items);
    }).catch(() => {
      if (alive) setError(t("Не удалось загрузить стикеры"));
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, [pack, retry]);

  // Недавних нет — сразу открываем первый набор, а не пустой экран.
  const autoPack = useRef(false);
  useEffect(() => {
    if (autoPack.current || pack || loading || stickers.length || error || !packs.length) return;
    autoPack.current = true;
    setPack(packs[0].id);
  }, [pack, loading, stickers.length, error, packs]);

  const pick = async (sticker: Sticker) => {
    const version = lifecycle.current;
    setPending(sticker.id);
    setError("");
    try {
      const image = await loadStorySticker(sticker.file_url);
      if (version === lifecycle.current) onAdd(image);
    } catch {
      if (version === lifecycle.current) setError(t("Не удалось добавить стикер"));
    } finally {
      if (version === lifecycle.current) setPending(undefined);
    }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-3 [scrollbar-width:none]">
      {[{ id: "", name: t("Недавние") }, ...packs].map(({ id, name }) =>
        <button key={id} type="button" disabled={!!pending} aria-pressed={pack === id}
          onClick={() => { setPack(id); setError(""); }}
          className="min-h-9 shrink-0 rounded-full bg-white/[0.06] px-4 text-[13px] font-semibold text-white/70 aria-pressed:bg-white/20 aria-pressed:text-white">
          {name}
        </button>)}
    </div>
    <div className="h-[min(40dvh,340px)] overflow-y-auto overscroll-contain px-3">
      {loading && <Loader2 className="mx-auto mt-8 animate-spin text-white/60" size={22} aria-label={t("Загрузка…")} />}
      {!loading && !stickers.length && !error && <div className="grid justify-items-center gap-2 px-6 pt-8 text-center">
        <span className="text-4xl" aria-hidden>🫥</span>
        <p className="text-sm text-white/70">{packs.length ? t("Здесь пока нет стикеров") : t("Наборов стикеров пока нет — загляните во вкладку «Эмодзи»")}</p>
      </div>}
      <div className="grid grid-cols-4 gap-2">
        {stickers.map((sticker, index) => <button key={sticker.id} type="button" disabled={!!pending}
          aria-label={sticker.emoji || `${t("Стикер")} ${index + 1}`}
          onClick={() => void pick(sticker)} className="grid aspect-square min-h-11 place-items-center rounded-2xl p-2 transition active:scale-95 active:bg-white/10">
          {pending === sticker.id ? <Loader2 className="animate-spin" size={22} /> :
            <StickerView url={sticker.file_url} className="size-full object-contain" />}
        </button>)}
      </div>
    </div>
    {error && <div className="flex items-center justify-between gap-2 px-4 pt-2 text-sm">
      <p role="alert" className="text-red-300">{error}</p>
      <button type="button" disabled={!!pending} className="min-h-11 shrink-0 rounded-full bg-white/10 px-4 font-semibold"
        onClick={() => { setError(""); setRetry((value) => value + 1); }}>{t("Повторить")}</button>
    </div>}
  </div>;
}
