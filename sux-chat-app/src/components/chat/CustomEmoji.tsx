import { useEffect, useRef, useState, type CSSProperties } from "react";
import { mediaUrl } from "@/api/client";
import { isTgs, isWebm } from "@/components/chat/StickerView";
import { useCachedImage } from "@/lib/imageCache";
import { openPackPreview } from "@/lib/offlinePacks";
import { mountTgs, subscribeTgsReady } from "@/lib/tgsPlayer";
import { cn } from "@/lib/utils";

/**
 * Свой эмодзи (набор эмодзи, StickerPack kind=emoji): картинка, анимированный
 * WebP / WebM (видеоэмодзи Telegram) или .tgs — Lottie, как анимированные стикеры;
 * играет, только пока на экране. repaint — одноцветный значок Telegram
 * (needs_repainting): рисуется цветом текста — маской у картинки, заливкой у
 * Lottie. pack — по тапу открыть шторку набора прямо поверх чата (добавить себе).
 *
 * Все форматы проходят через постоянный IndexedDB-кэш (imageCache / tgsPlayer),
 * поэтому на десктопе, телефоне и в «Чатах рядом» не перезагружаются из сети.
 */
const CustomEmoji = ({ url, alt, pack, repaint, loop = true, className, style }: {
  url: string;
  alt: string;
  pack?: string | null;
  repaint?: boolean;
  loop?: boolean;
  className?: string;
  style?: CSSProperties;
}) => {
  const src = mediaUrl(url);
  const tgs = isTgs(src);
  const webm = !tgs && isWebm(src);
  const cachedSrc = useCachedImage(tgs ? null : src);
  const box = useRef<HTMLSpanElement>(null);
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    if (!tgs || !box.current) return;
    // Перекраска — через svg: заливку его путей переопределяет CSS (.cemoji-repaint).
    return mountTgs(box.current, src, { loop, renderer: repaint ? "svg" : "canvas", onError: () => setFailed(true) });
  }, [src, tgs, loop, repaint, retryTick]);

  // Если .tgs сперва не открылся в офлайне, а затем прилетел по P2P в «Чатах рядом» — оживляем сразу.
  useEffect(() => {
    if (!tgs || !failed) return;
    return subscribeTgsReady(src, () => {
      setFailed(false);
      setRetryTick((x) => x + 1);
    });
  }, [tgs, failed, src]);

  const open = pack ? (e: React.MouseEvent) => {
    e.stopPropagation();
    openPackPreview({ packId: pack, kind: "emoji" });
  } : undefined;

  const common = {
    className: cn(className, repaint && "cemoji-repaint", pack && "cursor-pointer"),
    title: alt,
    onClick: open,
    role: "img" as const,
    "aria-label": alt,
  };

  if (tgs) {
    if (failed) return <span {...common} style={style}>{alt}</span>;
    return <span ref={box} {...common} style={style} />;
  }
  if (webm) {
    if (!cachedSrc) return <span {...common} style={style} aria-hidden />;
    return (
      <video
        src={cachedSrc}
        autoPlay
        loop={loop}
        muted
        playsInline
        className={common.className}
        title={alt}
        onClick={open}
        aria-label={alt}
        style={style}
      />
    );
  }
  if (!cachedSrc) {
    return <span {...common} style={style} aria-hidden />;
  }
  if (repaint) {
    // Маска: форма значка из закэшированной картинки, цвет — текущий цвет текста.
    const mask = `url("${cachedSrc}") center / contain no-repeat`;
    return <span {...common} style={{ ...style, backgroundColor: "currentColor", WebkitMask: mask, mask }} />;
  }
  return <img src={cachedSrc} alt={alt} decoding="sync" draggable={false} {...common} style={style} />;
};

export default CustomEmoji;
