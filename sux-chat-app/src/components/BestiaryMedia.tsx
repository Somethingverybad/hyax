import { useEffect, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { toast } from "sonner";
import { mediaUrl, type IdeaItem } from "@/api/client";
import { t } from "@/lib/i18n";

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  if (!url) return null;
  return file.type.startsWith("video/")
    ? <video className="h-full w-full object-cover" src={url} playsInline muted preload="metadata" />
    : <img className="h-full w-full object-cover" src={url} alt="" />;
}

export function BestiaryPicker({ files, onChange, busy }: {
  files: File[]; onChange: (files: File[]) => void; busy: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const formats = ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"];
  return (
    <div className="mt-2 space-y-2">
      {files.length > 0 && <div className="grid grid-cols-3 gap-2">
        {files.map((file, i) => (
          <div key={i} className="relative aspect-square overflow-hidden rounded-md bg-surface-4">
            <Preview file={file} />
            {file.type.startsWith("video/") && <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-xs text-white">{t("Видео")}</span>}
            <button type="button" className="absolute right-0 top-0 grid h-10 w-10 place-items-center rounded-bl-xl bg-black/70 text-white"
              aria-label={t("Убрать вложение {n}", { n: i + 1 })} disabled={busy} onClick={() => onChange(files.filter((_, j) => i !== j))}>
              <X size={18} />
            </button>
          </div>
        ))}
      </div>}
      <input ref={input} hidden type="file" multiple accept={formats.join(",")} onChange={e => {
        const next = [...files, ...Array.from(e.target.files || [])];
        e.target.value = "";
        if (next.length > 6 || next.reduce((sum, f) => sum + f.size, 0) > 30 * 1024 * 1024)
          return toast.error(t("До 6 файлов, всего до 30 МБ"));
        if (next.some(f => !formats.includes(f.type))) return toast.error(t("Выберите JPG, PNG, WebP, MP4, MOV или WebM"));
        onChange(next);
      }} />
      <button type="button" disabled={busy || files.length >= 6} onClick={() => input.current?.click()}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-surface-4 px-2 text-small font-semibold disabled:opacity-50">
        <ImagePlus size={19} />{t("Фото и видео")} · {files.length}/6
      </button>
      <p className="text-caption text-subtle">{t("До 6 файлов, всего до 30 МБ")}</p>
    </div>
  );
}

export function BestiaryGallery({ items }: { items: NonNullable<IdeaItem["pet_media"]> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState("");
  return (
    <div className="mt-3 space-y-2">
      {items.map((item, i) => item.kind === "video" ? (
        <video key={i} className="w-full max-h-80 rounded-md bg-black" src={mediaUrl(item.url)}
          poster={item.poster ? mediaUrl(item.poster) : undefined} controls playsInline preload="none" />
      ) : (
        <button type="button" key={i} className="block w-full rounded-md bg-surface-4" onClick={() => {
          setPhoto(mediaUrl(item.url)); dialog.current?.showModal();
        }}>
          <img className="max-h-64 w-full rounded-md object-contain" loading="lazy" src={mediaUrl(item.url)} alt={t("Фото питомца {n}", { n: i + 1 })} />
        </button>
      ))}
      <dialog className="m-auto max-h-[94dvh] max-w-[96vw] rounded-lg bg-black p-0 backdrop:bg-black/80" ref={dialog}
        onClick={() => dialog.current?.close()} onClose={() => setPhoto("")}>
        {photo && <img src={photo} alt={t("Фото питомца")} className="max-h-[92dvh] max-w-full object-contain" />}
        <button type="button" aria-label={t("Закрыть")} className="absolute right-0 top-0 grid h-11 w-11 place-items-center rounded-full bg-black/70 text-white"><X /></button>
      </dialog>
    </div>
  );
}
