import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Plus, X } from "lucide-react";
import { toast } from "sonner";
import ScreenHeader from "@/components/ScreenHeader";
import Identicon from "@/components/Identicon";
import { Aura, AURA_SWATCHES, DEFAULT_AURA, type AuraStyle } from "@/components/Aura";
import { api } from "@/api/client";
import { readCache, writeCache } from "@/lib/session-cache";
import { getSetting, setSetting } from "@/lib/settings";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { t as tr } from "@/lib/i18n";

/**
 * Профиль → Аура. Свечение вокруг аватара, пока человек в сети, и его
 * значение — как статусы в ICQ. Сохранённые ауры («Мои ауры») выбираются в
 * одно касание; новая попадает в список при сохранении.
 */
type Preset = { color: string; text: string };
type Me = {
  id: string; username: string; avatar_url?: string | null; hide_online?: boolean;
  aura_color?: string | null; aura_text?: string | null; aura_presets?: Preset[];
  aura_style?: AuraStyle; is_premium?: boolean;
};

const MAX_TEXT = 60;
const MAX_PRESETS = 12;
const norm = (c: string) => c.trim().toLowerCase();

export default function ProfileAura() {
  const navigate = useNavigate();
  const [me, setMe] = useState<Me | null>(() => readCache<Me>("user"));
  const [color, setColor] = useState(() => me?.aura_color || "");
  const [text, setText] = useState(() => me?.aura_text || "");
  const [auraStyle, setAuraStyle] = useState<AuraStyle>(() => me?.aura_style || "classic");
  const [styleSupported, setStyleSupported] = useState(() => !!me && "aura_style" in me);
  const [presets, setPresets] = useState<Preset[]>(() => me?.aura_presets || []);
  const [busy, setBusy] = useState(false);
  // Анимация ауры — настройка аккаунта: сохраняем на сервере, локально — зеркало.
  const [anim, setAnim] = useState(() => getSetting("aura_anim"));
  const toggleAnim = async (on: boolean) => {
    setAnim(on); setSetting("aura_anim", on);
    if (!me) return;
    try {
      const upd = await api.updateProfile(me.id, { aura_anim: on });
      writeCache("user", { ...(readCache<object>("user") || {}), ...upd });
    } catch { toast.error(tr("Не удалось сохранить настройку")); }
  };

  // Свежий профиль: в кеше могло не быть сохранённых аур.
  useEffect(() => {
    api.getProfile().then((p) => {
      const m = p as unknown as Me;
      setMe(m);
      setColor((c) => c || m.aura_color || "");
      setText((t) => t || m.aura_text || "");
      setAuraStyle(m.aura_style || "classic");
      setStyleSupported("aura_style" in m);
      setPresets(m.aura_presets || []);
      if (typeof (m as { aura_anim?: boolean }).aura_anim === "boolean") {
        const v = (m as { aura_anim?: boolean }).aura_anim!;
        setAnim(v); if (v !== getSetting("aura_anim")) setSetting("aura_anim", v);
      }
    }).catch(() => { /* остаёмся на кеше */ });
  }, []);

  const shown = color || DEFAULT_AURA;
  const custom = color && !AURA_SWATCHES.includes(norm(color));

  const save = async (next?: { color: string; text: string }) => {
    if (!me || busy) return;
    const c = norm(next ? next.color : color);
    const t = (next ? next.text : text).trim();
    // Своя аура (цвет или текст) попадает в «Мои ауры» первой, без повторов.
    let list = presets;
    if (c || t) {
      const item = { color: c || DEFAULT_AURA, text: t };
      list = [item, ...presets.filter((p) => !(norm(p.color) === item.color && p.text === item.text))].slice(0, MAX_PRESETS);
    }
    setBusy(true);
    try {
      const upd = await api.updateProfile(me.id, { aura_color: c, aura_text: t, ...(styleSupported ? { aura_style: auraStyle } : {}), aura_presets: list });
      writeCache("user", { ...(readCache<object>("user") || {}), ...upd });
      setPresets(list);
      toast.success(c || t ? tr("Аура сохранена") : tr("Аура по умолчанию"));
      navigate(-1);
    } catch (e) {
      toast.error((e as Error).message || tr("Не удалось сохранить"));
    } finally {
      setBusy(false);
    }
  };

  const removePreset = async (i: number) => {
    if (!me) return;
    const list = presets.filter((_, k) => k !== i);
    setPresets(list);
    try { await api.updateProfile(me.id, { aura_presets: list }); } catch { /* вернётся при следующем сохранении */ }
  };

  return (
    <div className="h-screen flex flex-col bg-background">
      <ScreenHeader
        title={tr("Аура")}
        right={
          <button type="button" onClick={() => save()} disabled={busy || !me || (auraStyle !== "classic" && (!me.is_premium || !styleSupported))}
            className="px-2 h-10 text-body font-medium text-primary active:opacity-60 disabled:opacity-40">
            {busy ? tr("Сохраняю…") : tr("Готово")}
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-xl mx-auto px-4 py-4 space-y-3">
          {/* Предпросмотр: так аватар выглядит у собеседников, пока вы в сети. */}
          <section className="ui-card rounded-lg bg-surface-2 border border-border p-6 flex flex-col items-center gap-4">
            <div className="pt-12 pb-4">
              <Aura active owner={{ aura_color: shown, aura_text: text, aura_style: auraStyle }} size={104}>
                <Identicon id={me?.id || "?"} avatarUrl={me?.avatar_url} className="w-[104px] h-[104px] rounded-full" />
              </Aura>
            </div>
            <div className="text-center min-w-0 max-w-full">
              <p className="text-h2 text-foreground truncate">{me?.username || "…"}</p>
              <p className="mt-1 text-small text-subtle truncate">{text.trim() || tr("без подписи")}</p>
            </div>
            {me?.hide_online && (
              <p className="text-caption text-subtle text-center">
                {tr("Включён статус «Скрыт» — собеседники не видят, что вы в сети, и ауру тоже.")}
              </p>
            )}
          </section>

          <section className="ui-card rounded-lg bg-surface-2 border border-border p-4">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h2 className="text-small text-subtle">{tr("Стиль ауры")}</h2>
              <span className="text-caption text-subtle">{tr("Пиксельные стили — Premium")}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["classic", "pixel", "pixel_spark"] as const).map((option) => {
                const locked = option !== "classic" && !me?.is_premium;
                const label = option === "classic" ? tr("Пламя") : option === "pixel" ? tr("Пиксельный огонь") : tr("Огонь снизу");
                return (
                  <button key={option} type="button" aria-label={label} aria-pressed={auraStyle === option}
                    onClick={() => setAuraStyle(option)}
                    className={`min-h-28 rounded-md border flex flex-col items-center justify-center gap-3 transition-colors ${auraStyle === option ? "border-primary bg-primary/10" : "border-border hover:bg-surface-3"}`}>
                    <Aura active owner={{ aura_color: shown, aura_style: option }} size={42}>
                      <Identicon id={me?.id || "?"} avatarUrl={me?.avatar_url} className="w-[42px] h-[42px] rounded-full" />
                    </Aura>
                    <span className="text-small text-foreground">{label}{locked ? " · Premium" : ""}</span>
                  </button>
                );
              })}
            </div>
            {auraStyle !== "classic" && !me?.is_premium && (
              <p className="text-caption text-subtle mt-3">{tr("Можно примерить. Для сохранения нужен Premium.")}</p>
            )}
            {auraStyle !== "classic" && me?.is_premium && !styleSupported && (
              <p className="text-caption text-subtle mt-3">{tr("Пока доступен предпросмотр. Сохранение появится после обновления сервера.")}</p>
            )}
          </section>

          <SettingsCard>
            {/* Пламя или статичный ореол того же цвета — на всех ваших устройствах. */}
            <SettingsRow
              label={tr("Анимация ауры")}
              hint={anim ? tr("Пламя вокруг аватаров тех, кто в сети") : tr("Статичный ореол цвета ауры")}
              trailing={
                <input type="checkbox" className="w-5 h-5 accent-primary shrink-0" aria-label={tr("Анимация ауры")} checked={anim}
                  onChange={(e) => void toggleAnim(e.target.checked)} />
              }
            />
          </SettingsCard>

          <section className="ui-card rounded-lg bg-surface-2 border border-border p-4">
            <h2 className="text-small text-subtle mb-3">{tr("Цвет")}</h2>
            <div className="grid grid-cols-7 gap-2.5">
              {AURA_SWATCHES.map((c) => {
                const on = norm(shown) === c;
                return (
                  <button key={c} type="button" onClick={() => setColor(c)} aria-label={tr("Цвет {color}", { color: c })} aria-pressed={on}
                    className="aspect-square rounded-full border border-border flex items-center justify-center active:scale-95 transition-transform"
                    style={{ background: c, boxShadow: on ? `0 0 0 2px hsl(var(--surface-2)), 0 0 0 4px ${c}` : undefined }}>
                    {on && <Check className="w-4 h-4" style={{ color: c === "#ffffff" ? "#000" : "#fff" }} />}
                  </button>
                );
              })}
              {/* Свой цвет — системная палитра. */}
              <label className="aspect-square rounded-full border border-dashed border-border flex items-center justify-center cursor-pointer relative overflow-hidden active:scale-95 transition-transform"
                style={custom ? { background: color, boxShadow: `0 0 0 2px hsl(var(--surface-2)), 0 0 0 4px ${color}` } : undefined}
                aria-label={tr("Свой цвет")}>
                {custom ? <Check className="w-4 h-4 text-white" /> : <Plus className="w-4 h-4 text-subtle" />}
                <input type="color" value={custom ? color : "#ff6a00"} onChange={(e) => setColor(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer" />
              </label>
            </div>
          </section>

          <section className="ui-card rounded-lg bg-surface-2 border border-border p-4">
            <label htmlFor="aura-text" className="text-small text-subtle">{tr("Значение")}</label>
            <input id="aura-text" value={text} maxLength={MAX_TEXT} onChange={(e) => setText(e.target.value)}
              placeholder={tr("Например: работаю, не беспокоить")}
              className="mt-2 w-full h-11 px-3 rounded-md bg-background border border-border text-body text-foreground placeholder:text-subtle outline-none focus:border-primary" />
            <div className="mt-1.5 flex justify-between text-caption text-subtle">
              <span>{tr("Видно при наведении на аватар и в карточке профиля")}</span>
              <span className="tabular-nums">{text.length}/{MAX_TEXT}</span>
            </div>
          </section>

          {presets.length > 0 && (
            <section className="ui-card rounded-lg bg-surface-2 border border-border p-4">
              <h2 className="text-small text-subtle mb-2">{tr("Мои ауры")}</h2>
              <ul className="space-y-1">
                {presets.map((p, i) => (
                  <li key={`${p.color}-${p.text}-${i}`} className="flex items-center gap-2">
                    <button type="button" onClick={() => { setColor(p.color); setText(p.text); }}
                      className="flex-1 min-w-0 flex items-center gap-3 py-2 px-2 -mx-2 rounded-md text-left active:bg-surface-3 hover:bg-surface-3/60">
                      <span className="w-3.5 h-3.5 rounded-full shrink-0" style={{ background: p.color, boxShadow: `0 0 8px ${p.color}` }} />
                      <span className="flex-1 min-w-0 truncate text-body text-foreground">{p.text || tr("без подписи")}</span>
                    </button>
                    <button type="button" onClick={() => removePreset(i)} aria-label={tr("Удалить ауру")}
                      className="p-2 -mr-2 text-subtle active:text-foreground">
                      <X className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <button type="button" onClick={() => { setColor(""); setText(""); void save({ color: "", text: "" }); }}
            disabled={busy || (!me?.aura_color && !me?.aura_text)}
            className="w-full h-11 rounded-md border border-border text-body text-foreground active:bg-surface-3 disabled:opacity-40">
            {tr("Без своей ауры — свечение по умолчанию")}
          </button>
          <p className="text-caption text-subtle pb-4">
            {tr("Аура светится вокруг аватара, только пока вы в сети. Не в сети — свечения нет.")}
          </p>
        </div>
      </div>
    </div>
  );
}
