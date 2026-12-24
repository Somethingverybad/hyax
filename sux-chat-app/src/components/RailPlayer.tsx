import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Pause, Play, SkipBack, SkipForward, Volume2, VolumeX, X, Music2, Plus, Download, PictureInPicture2 } from "lucide-react";
import { t as tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { api } from "@/api/client";
import { resolveMediaUrl } from "@/hooks/use-media-url";
import { saveFileToDevice } from "@/lib/saveFile";
import ShareTrackButton from "@/components/music/ShareTrackButton";
import { hasPlayerWidget } from "@/lib/desktopPlayer";
import { useRailCallActive } from "@/lib/railSlot";
import { currentTrack, fmtTime, next, prev, setVolume, stop, toggle, usePlayer, type Track } from "@/lib/player";

/** На десктопе громкость трека и эфира регулируется прямо в панели разделов. */
/** «Добавить себе» — в «Мою музыку»: из сообщения или поста — по id сообщения,
 *  чужой трек (плейлист, эфир, ссылка) — по id трека. */
const addToMine = async (tk: Track) => {
  const r = tk.source === "message" ? await api.addTrackFromMessage(tk.id) : await api.addTrackFromPublic(tk.id, tk.token);
  return r.already;
};
const RailPlayer = ({ mint }: { mint: boolean }) => {
  const s = usePlayer();
  const tk = currentTrack();
  const navigate = useNavigate();
  const box = mint ? "mint-rail rail-player" : "rail-player flex flex-col items-center gap-1 py-2 border-t border-border w-full";
  const btn = "w-[46px] h-[30px] shrink-0 flex items-center justify-center rounded-[14px] transition-opacity active:opacity-60 disabled:opacity-40";
  const [adding, setAdding] = useState(false);
  const beforeMute = useRef(1);
  // Свёрнутый звонок занял это место (lib/railSlot) — плеером управляют в «Музыке».
  const callHere = useRailCallActive();

  if (callHere) return null;
  if (!tk) {
    return (
      <button type="button" onClick={() => navigate("/music")} className={cn(box, "text-subtle")} title={tr("Открыть «Музыку»")}>
        <span className={btn}><Music2 className="w-5 h-5" /></span>
        <span className="rail-player-title rail-vertical text-caption">{tr("Ничего не воспроизводится")}</span>
      </button>
    );
  }

  const percent = Math.round(s.volume * 100);
  const canAdd = tk.kind !== "voice" && (tk.source === "message" || tk.source === "track");
  const add = async () => {
    setAdding(true);
    try { toast.success((await addToMine(tk)) ? tr("Уже в «Моей музыке»") : tr("Добавлено в «Мою музыку»")); }
    catch (e) { toast.error((e as Error)?.message || tr("Не удалось добавить")); }
    finally { setAdding(false); }
  };
  const download = async () => {
    try {
      const url = await resolveMediaUrl(tk.raw);
      const ext = (tk.raw.split("?")[0].match(/\.[a-z0-9]{2,5}$/i) || [".mp3"])[0];
      await saveFileToDevice(url, `${tk.artist ? `${tk.artist} — ` : ""}${tk.title}${ext}`.replace(/[/\\:*?"<>|]+/g, "_"));
    } catch { toast.error(tr("Не удалось скачать файл")); }
  };
  return (
    <div className={box} aria-label={tr("Плеер")}>
      {!s.live && (
        <button type="button" onClick={() => void prev()} className={btn} aria-label={tr("Предыдущий")} title={tr("Предыдущий")}>
          <SkipBack className="w-4 h-4" />
        </button>
      )}
      <button type="button" onClick={() => void toggle()} className={cn(btn, "bg-primary text-primary-foreground h-9")} aria-label={s.playing ? tr("Пауза") : tr("Играть")}>
        {s.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </button>
      {!s.live && (
        <button type="button" onClick={() => void next()} className={btn} aria-label={tr("Следующий")} title={tr("Следующий")}>
          <SkipForward className="w-4 h-4" />
        </button>
      )}
      <input type="range" min={0} max={100} value={percent}
        aria-label={tr("Громкость музыки")} aria-orientation="vertical" aria-valuetext={percent + "%"}
        title={tr("Громкость музыки") + " · " + percent + "%"}
        className="my-1 w-7 h-14 shrink-0 accent-primary cursor-pointer touch-none"
        style={{ writingMode: "vertical-lr", direction: "rtl" }}
        onChange={e => setVolume(e.currentTarget.valueAsNumber / 100)} />
      <span className="text-[10px] text-subtle tabular-nums" title={fmtTime(s.time)}>{percent}%</span>
      <span className="rail-player-title rail-vertical text-caption" title={tk.title}>
        {s.live ? `📻 ${tk.title}` : tk.title}
      </span>
      {canAdd && (
        <button type="button" onClick={() => void add()} disabled={adding} className={cn(btn, "text-subtle")}
          aria-label={tr("Добавить себе")} title={tr("Добавить себе")}>
          <Plus className="w-4 h-4" />
        </button>
      )}
      {!s.live && (
        <button type="button" onClick={() => void download()} className={cn(btn, "text-subtle")} aria-label={tr("Скачать")} title={tr("Скачать")}>
          <Download className="w-4 h-4" />
        </button>
      )}
      <button type="button" onClick={() => {
        if (s.volume > 0) beforeMute.current = s.volume;
        setVolume(s.volume > 0 ? 0 : beforeMute.current);
      }} className={cn(btn, "text-subtle")}
        aria-label={s.volume > 0 ? tr("Выключить звук") : tr("Включить звук")} title={s.volume > 0 ? tr("Выключить звук") : tr("Включить звук")}>
        {s.volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
      </button>
      <ShareTrackButton track={tk} className={btn} />
      {hasPlayerWidget && <WidgetToggle className={btn} />}
      <button type="button" onClick={stop} className={cn(btn, "text-subtle")} aria-label={tr("Закрыть плеер")} title={tr("Закрыть плеер")}>
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};

/** Мини-плеер поверх окон (electron/playerWidget.cjs): включить или выключить.
 *  Галочка та же, что в меню трея, — сверяемся с ней, когда окно в фокусе. */
const WidgetToggle = ({ className }: { className: string }) => {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => { void window.electronAPI?.playerWidgetEnabled?.().then((v) => setOn(!!v)).catch(() => {}); };
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);
  const label = on ? tr("Закрыть мини-плеер") : tr("Мини-плеер поверх окон");
  return (
    <button type="button" onClick={() => { window.electronAPI?.setPlayerWidget?.(!on); setOn(!on); }}
      className={cn(className, on ? "text-primary" : "text-subtle")} aria-label={label} aria-pressed={on} title={label}>
      <PictureInPicture2 className="w-4 h-4" />
    </button>
  );
};

export default RailPlayer;
