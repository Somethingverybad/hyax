import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { api, mediaUrl, type StickerPackInfo } from "@/api/client";
import { t } from "@/lib/i18n";
import { tgsSource } from "@/lib/tgsPlayer";
import StickerView, { isMp4, isTgs, isWebm } from "./StickerView";

type Sticker = { id: string; file_url: string; emoji?: string };

function snapshot(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height) throw new Error("Missing sticker frame");
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 640 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Missing canvas");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  ctx.getImageData(0, 0, 1, 1); // Reject a protected source before it enters the editable composition.
  return canvas;
}

async function loadStickerFrame(url: string) {
  const src = mediaUrl(url);
  if (isTgs(src)) {
    const source = await tgsSource(src, 512);
    try {
      return snapshot(source.canvas, source.canvas.width, source.canvas.height);
    } finally {
      source.destroy();
    }
  }
  if (isWebm(src) || isMp4(src)) {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.playsInline = true;
    video.muted = true;
    video.preload = "auto";
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("Sticker frame timed out")), 8000);
        video.onloadeddata = () => { window.clearTimeout(timer); resolve(); };
        video.onerror = () => { window.clearTimeout(timer); reject(new Error("Could not decode sticker video")); };
        video.src = src;
      });
      return snapshot(video, video.videoWidth, video.videoHeight);
    } finally {
      video.onloadeddata = video.onerror = null;
      video.removeAttribute("src");
      video.load();
    }
  }
  // Animated .mp4.jpg stickers already have a server-generated poster.
  const image = new Image();
  image.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not decode sticker image"));
    image.src = src;
  });
  return snapshot(image, image.naturalWidth, image.naturalHeight);
}

export default function StoryStickerPicker({ onAdd }: { onAdd: (image: HTMLCanvasElement) => void }) {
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

  const pick = async (sticker: Sticker) => {
    const version = lifecycle.current;
    setPending(sticker.id);
    setError("");
    try {
      const image = await loadStickerFrame(sticker.file_url);
      if (version === lifecycle.current) onAdd(image);
    } catch {
      if (version === lifecycle.current) setError(t("Не удалось добавить стикер"));
    } finally {
      if (version === lifecycle.current) setPending(undefined);
    }
  };

  return <div className="mx-auto max-w-md px-3">
    <div className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
      {[{ id: "", name: t("Недавние") }, ...packs].map(({ id, name }) =>
        <button key={id} type="button" disabled={!!pending} aria-pressed={pack === id}
          onClick={() => { setPack(id); setError(""); }}
          className="min-h-11 shrink-0 rounded-full px-3 text-sm text-white/75 aria-pressed:bg-white/15 aria-pressed:text-white">
          {name}
        </button>)}
    </div>
    <div className="max-h-[min(22dvh,180px)] min-h-12 overflow-y-auto overscroll-contain">
      {loading && <Loader2 className="mx-auto mt-3 animate-spin text-white/60" size={20} aria-label={t("Загрузка…")} />}
      {!loading && !stickers.length && !error && <p className="py-3 text-center text-sm text-white/65">{t("Здесь пока нет стикеров")}</p>}
      <div className="grid grid-cols-5 gap-1">
        {stickers.map((sticker, index) => <button key={sticker.id} type="button" disabled={!!pending}
          aria-label={sticker.emoji || `${t("Стикер")} ${index + 1}`}
          onClick={() => void pick(sticker)} className="grid aspect-square min-h-11 place-items-center rounded-lg p-1 active:bg-white/10">
          {pending === sticker.id ? <Loader2 className="animate-spin" size={20} /> :
            <StickerView url={sticker.file_url} className="size-full object-contain" />}
        </button>)}
      </div>
    </div>
    {error && <div className="flex items-center justify-between gap-2 px-1 text-sm">
      <p role="alert" className="text-red-300">{error}</p>
      <button type="button" disabled={!!pending} className="min-h-11 shrink-0 px-2 underline"
        onClick={() => { setError(""); setRetry((value) => value + 1); }}>{t("Повторить")}</button>
    </div>}
  </div>;
}
