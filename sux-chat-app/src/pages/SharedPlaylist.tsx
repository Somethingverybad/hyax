import { t as tr, tn } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Download, Loader2, Music2, Pause, Play, Upload } from "lucide-react";
import { useSwipeBack } from "@/hooks/use-swipe-back";
import PlaylistCover from "@/components/music/PlaylistCover";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { api, type Playlist, type PlaylistTrack } from "@/api/client";
import { playQueue, usePlayer, currentTrack, fmtTime, type Track } from "@/lib/player";
import { cn } from "@/lib/utils";
import { readCache } from "@/lib/session-cache";
import { PlaylistStatsBar, reportPlaylistPlay } from "@/components/music/PlaylistStats";
import ResumeButton from "@/components/music/ResumeButton";
import { playPlaylist, resumeTrack } from "@/lib/playlistResume";

/**
 * Плейлист по ссылке: послушать и забрать себе.
 *
 * Открывает любой, у кого есть ссылка — плейлист становится общим только
 * после того, как владелец сам нажал «Поделиться», и ссылку можно отозвать.
 * «Сохранить себе» делает свою копию: чужой плейлист от этого не меняется.
 */
const toQueue = (t: PlaylistTrack): Track => ({
  id: t.id, raw: t.file_url, title: t.title, artist: t.artist || undefined,
});

const SharedPlaylist = () => {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const goBack = useCallback(() => navigate(-1), [navigate]);
  useSwipeBack(goBack);
  const [data, setData] = useState<{ playlist: Playlist; owner: string; tracks: PlaylistTrack[] } | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const player = usePlayer();
  const playing = currentTrack();
  // Свой плейлист по своей же ссылке: лайкнуть нельзя, прослушивание не в счёт.
  const own = !!data && data.owner.toLowerCase() === (readCache<{ username?: string }>("user")?.username || "").toLowerCase();

  useEffect(() => {
    api.getSharedPlaylist(token)
      .then((r) => { setData(r); setState("ok"); })
      .catch(() => setState("missing"));
  }, [token]);

  const save = async () => {
    if (!data || saving) return;
    setSaving(true);
    try {
      const copy = await api.savePlaylistCopy(token);
      toast.success(tr("Плейлист «{name}» у вас", { name: copy.is_default ? tr(copy.name) : copy.name }));
      navigate("/music");
    } catch (e: any) {
      toast.error(e?.message || tr("Не получилось"));
    } finally { setSaving(false); }
  };

  return (
    <div className="h-screen flex flex-col bg-background">
      <div className="sticky top-0 z-30 shrink-0 px-2 py-3 pad-safe-top bg-background/95 backdrop-blur-sm border-b border-border min-h-14 flex items-center gap-2">
        <button type="button" onClick={() => navigate("/music")} className="ui-icon-btn p-2" aria-label={tr("К музыке")}>
          <ArrowLeft className="w-5 h-5" />
        </button>
        <span className="text-h2 flex-1 truncate">{(data?.playlist.is_default ? tr(data.playlist.name) : data?.playlist.name) || tr("Плейлист")}</span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {state === "loading" && <p className="text-small text-subtle">{tr("Загрузка…")}</p>}
        {state === "missing" && (
          <div className="ui-card rounded-lg bg-surface-2 border border-border p-4 space-y-1">
            <p className="text-body font-semibold">{tr("Плейлиста нет")}</p>
            <p className="text-small text-subtle">{tr("Ссылка отозвана или неверна.")}</p>
          </div>
        )}
        {state === "ok" && data && (
          <>
            {data.playlist.cover_url && (
              <div className="flex justify-center pb-1">
                <PlaylistCover url={data.playlist.cover_url} isDefault={data.playlist.is_default} className="w-40 h-40 rounded-xl shadow-md" iconClass="w-12 h-12" />
              </div>
            )}
            <p className="px-1 text-small text-subtle">
              {/* Имя владельца — жирным: шаблон делим по {owner}, порядок слов задаёт перевод. */}
              {(() => { const [before, after = ""] = tr("Плейлист {owner}").split("{owner}"); return <>{before}<b>{data.owner}</b>{after}</>; })()}
              {" · "}{tn(data.tracks.length, "{n} трек", "{n} трека", "{n} треков")}
            </p>
            <PlaylistStatsBar id={data.playlist.id} token={token} own={own} plays={data.playlist.plays} likes={data.playlist.likes} liked={data.playlist.liked} className="px-1" />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving}
                className="flex-1 h-11 rounded-md bg-primary text-primary-foreground font-medium flex items-center justify-center gap-2 active:opacity-90 disabled:opacity-50"
              >
                <Download className="w-4 h-4" /> {saving ? tr("Сохраняю…") : tr("Сохранить себе")}
              </button>
              {data.playlist.can_contribute && (
                <>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="h-11 px-3 rounded-md bg-surface-3 border border-border font-medium text-small flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    {tr("Добавить трек")}
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg,.opus"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      setUploading(true);
                      try {
                        const r = await api.uploadTrack(f, data.playlist.id, { token });
                        if (!r.repeat) setData((prev) => (prev ? { ...prev, tracks: [...prev.tracks, r.track] } : prev));
                        toast.success(r.repeat ? tr("Трек уже в плейлисте") : tr("Трек добавлен"));
                      } catch (err: any) {
                        toast.error(err?.message || tr("Не удалось добавить трек"));
                      } finally {
                        setUploading(false);
                      }
                    }}
                  />
                </>
              )}
            </div>

            {(() => {
              const at = resumeTrack(data.tracks, data.playlist.id, data.playlist.resume);
              return at && data.playlist.resume ? (
                <ResumeButton track={at} position={data.playlist.resume.position}
                  onClick={() => { void playPlaylist(data.tracks, (x) => ({ ...toQueue(x), source: "track", token }), { playlistId: data.playlist.id, token }, data.playlist.resume); if (!own) reportPlaylistPlay(data.playlist.id, token); }} />
              ) : null;
            })()}
            {data.tracks.length === 0 ? (
              <p className="px-1 text-small text-subtle">{tr("Плейлист пуст.")}</p>
            ) : (
              <SettingsCard>
                {data.tracks.map((t, i) => {
                  const isNow = playing?.id === t.id;
                  return (
                    <SettingsRow
                      key={t.id}
                      leading={
                        <span className={cn("w-9 h-9 rounded-md flex items-center justify-center shrink-0",
                          isNow ? "bg-primary text-primary-foreground" : "bg-surface-4 text-muted-foreground")}>
                          {isNow && player.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                        </span>
                      }
                      icon={undefined}
                      label={t.title}
                      hint={[t.artist, t.added_by ? `@${t.added_by.username}` : ""].filter(Boolean).join(" · ") || undefined}
                      value={isNow && player.duration ? fmtTime(player.time) : undefined}
                      onClick={() => { void playQueue(data.tracks.map((x) => ({ ...toQueue(x), source: "track", token })), i, { source: { playlistId: data.playlist.id, token } }); if (!own) reportPlaylistPlay(data.playlist.id, token); }}
                    />
                  );
                })}
              </SettingsCard>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default SharedPlaylist;
