import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Search, Smile, Sticker as StickerIcon, X } from 'lucide-react';
import CustomEmoji from '@/components/chat/CustomEmoji';
import { emojiFromCode } from '@/components/chat/EmojiPanel';
import StickerView from '@/components/chat/StickerView';
import { getLang, t } from '@/lib/i18n';
import {
  OFFLINE_PACK_PROGRESS_EVENT,
  PACKS_UPDATED_EVENT,
  getSavedOfflinePacks,
  peekSavedOfflinePacks,
  type OfflinePackItem,
  type OfflinePackRecord,
} from '@/lib/offlinePacks';
import { cn } from '@/lib/utils';
import { useMint } from '@/themes/mint';

type EmojiGroup = { group: string; items: [string, string, string, string][] };

export interface PickedCustomEmojiInfo {
  id: string;
  url: string;
  packId: string;
  packName: string;
  packCount: number;
  repaint?: boolean;
}

const SKIN_TONE_RE = /_1f3f[b-f]/;

const GROUP_ICON: Record<string, string> = {
  'smileys-emotion': '😀',
  'people-body': '👋',
  'animals-nature': '🐻',
  'food-drink': '🍔',
  'travel-places': '🚗',
  activities: '⚽',
  objects: '💡',
  symbols: '❤️',
  flags: '🏁',
};

const GROUP_NAME: Record<string, string> = {
  'smileys-emotion': 'Смайлики',
  'people-body': 'Люди',
  'animals-nature': 'Животные и природа',
  'food-drink': 'Еда и напитки',
  'travel-places': 'Путешествия',
  activities: 'Занятия',
  objects: 'Предметы',
  symbols: 'Символы',
  flags: 'Флаги',
};

const RECENT_KEY = 'hyax:emoji-recent';
const TAB_KEY = 'hyax:nearby-picker-tab';
const STICKER_PACK_KEY = 'hyax:nearby-picker-pack';

function readRecentCodes(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 32) : [];
  } catch {
    return [];
  }
}

function pushRecentCode(code: string): string[] {
  const next = [code, ...readRecentCodes().filter((c) => c !== code)].slice(0, 32);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

let cachedGroups: EmojiGroup[] | null = null;

/**
 * Офлайн-панель эмодзи, кастомных эмодзи и стикеров для «Чатов рядом»:
 * - Вкладка «Эмодзи»: сохранённые наборы кастомных эмодзи из IndexedDB + полный каталог ~1800+ Unicode эмодзи с поиском.
 * - Вкладка «Стикеры»: все сохранённые стикерпаки из IndexedDB (включая добавленные офлайн по P2P).
 */
export default function OfflineEmojiPicker({
  onPick,
  onSelectSticker,
  className,
}: {
  onPick: (emoji: string, custom?: PickedCustomEmojiInfo) => void;
  onSelectSticker?: (sticker: OfflinePackItem, pack: OfflinePackRecord) => void;
  className?: string;
}) {
  const mint = useMint();
  const [tab, setTabState] = useState<'emoji' | 'stickers'>(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY);
      if (saved === 'stickers' && onSelectSticker) return 'stickers';
    } catch {}
    return 'emoji';
  });
  const setTab = (next: 'emoji' | 'stickers') => {
    setTabState(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {}
  };

  const [groups, setGroups] = useState<EmojiGroup[] | null>(cachedGroups);
  const [emojiPacks, setEmojiPacks] = useState<OfflinePackRecord[]>(
    () => peekSavedOfflinePacks('emoji') || [],
  );
  const [stickerPacks, setStickerPacks] = useState<OfflinePackRecord[]>(
    () => peekSavedOfflinePacks('sticker') || [],
  );
  const [activeStickerPackId, setActiveStickerPackId] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem(STICKER_PACK_KEY);
      const peeked = peekSavedOfflinePacks('sticker');
      if (saved && peeked?.some((p) => p.id === saved)) return saved;
      return peeked?.[0]?.id || saved || null;
    } catch {
      return null;
    }
  });

  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>(readRecentCodes);
  const [activeGroup, setActiveGroup] = useState<string>(() =>
    readRecentCodes().length > 0 ? 'recent' : 'smileys-emotion',
  );
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sectionsRef = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (cachedGroups) return;
    let alive = true;
    import('@/lib/notoPickerData')
      .then((m) => {
        cachedGroups = m.NOTO_PICKER.map((g) => ({
          ...g,
          items: g.items.filter((it) => !SKIN_TONE_RE.test(it[0])),
        }));
        if (alive) setGroups(cachedGroups);
      })
      .catch(() => {
        if (alive) setGroups([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadSaved = async () => {
      const [ep, sp] = await Promise.all([
        getSavedOfflinePacks('emoji'),
        getSavedOfflinePacks('sticker'),
      ]);
      if (!alive) return;
      setEmojiPacks(ep);
      setStickerPacks(sp);
      setActiveStickerPackId((prev) =>
        prev && sp.some((p) => p.id === prev) ? prev : sp[0]?.id ?? null,
      );
    };
    void loadSaved();
    const onSync = () => {
      void loadSaved();
    };
    window.addEventListener(PACKS_UPDATED_EVENT, onSync);
    window.addEventListener(OFFLINE_PACK_PROGRESS_EVENT, onSync);
    return () => {
      alive = false;
      window.removeEventListener(PACKS_UPDATED_EVENT, onSync);
      window.removeEventListener(OFFLINE_PACK_PROGRESS_EVENT, onSync);
    };
  }, []);

  const chooseStickerPack = (id: string) => {
    setActiveStickerPackId(id);
    try {
      localStorage.setItem(STICKER_PACK_KEY, id);
    } catch {}
  };

  const lang = getLang();
  const kwIx = lang === 'en' ? 2 : lang === 'ko' ? 3 : 1;

  const found = useMemo(() => {
    const s = query.trim().toLowerCase();
    if (!s || !groups) return null;
    const out: string[] = [];
    for (const g of groups) {
      for (const it of g.items) {
        if (it[kwIx].includes(s) || it[2].includes(s) || it[1].includes(s)) {
          out.push(it[0]);
          if (out.length >= 160) return out;
        }
      }
    }
    return out;
  }, [query, groups, kwIx]);

  const foundCustomEmojis = useMemo(() => {
    const s = query.trim().toLowerCase();
    if (!s) return [];
    const out: Array<{ pack: OfflinePackRecord; item: OfflinePackItem }> = [];
    for (const p of emojiPacks) {
      const packMatches = p.name.toLowerCase().includes(s);
      for (const it of p.items || []) {
        if (
          packMatches ||
          (it.emoji && it.emoji.toLowerCase().includes(s)) ||
          (it.keyword && it.keyword.toLowerCase().includes(s))
        ) {
          out.push({ pack: p, item: it });
          if (out.length >= 48) return out;
        }
      }
    }
    return out;
  }, [query, emojiPacks]);

  const handleSelectUnicode = (code: string) => {
    const ch = emojiFromCode(code);
    onPick(ch);
    setRecent(pushRecentCode(code));
  };

  const handleSelectCustomEmoji = (pack: OfflinePackRecord, item: OfflinePackItem) => {
    onPick(item.emoji || '🙂', {
      id: item.id,
      url: item.file_url,
      packId: pack.id,
      packName: pack.name,
      packCount: pack.stickers_count || pack.items.length,
      repaint: item.repaint,
    });
  };

  const jumpTo = (id: string) => {
    setActiveGroup(id);
    const el = sectionsRef.current[id];
    const scroller = scrollerRef.current;
    if (el && scroller) {
      scroller.scrollTo({ top: Math.max(0, el.offsetTop - 6), behavior: 'smooth' });
    }
  };

  const renderEmojiBtn = (code: string) => {
    const ch = emojiFromCode(code);
    return (
      <button
        key={code}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => handleSelectUnicode(code)}
        title={ch}
        className="w-9 h-9 rounded-lg text-[22px] leading-none flex items-center justify-center hover:bg-surface-3 active:scale-90 transition-transform select-none"
      >
        {ch}
      </button>
    );
  };

  const activeStickerPack =
    stickerPacks.find((p) => p.id === activeStickerPackId) || stickerPacks[0] || null;

  return (
    <div className={cn('flex flex-col h-[324px] min-h-0 relative', className)}>
      {/* Верхний переключатель вкладок «Эмодзи / Стикеры» (если передан onSelectSticker) */}
      {onSelectSticker && (
        <div className="px-2.5 pt-2 shrink-0 flex items-center gap-1.5">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setTab('emoji')}
            className={cn(
              'flex-1 h-7 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors',
              tab === 'emoji'
                ? mint
                  ? 'mint-lime'
                  : 'bg-primary text-primary-foreground'
                : 'bg-surface-2 text-subtle hover:text-foreground',
            )}
          >
            <Smile className="w-3.5 h-3.5" />
            <span>{t('Эмодзи')}</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setTab('stickers')}
            className={cn(
              'flex-1 h-7 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors',
              tab === 'stickers'
                ? mint
                  ? 'mint-lime'
                  : 'bg-primary text-primary-foreground'
                : 'bg-surface-2 text-subtle hover:text-foreground',
            )}
          >
            <StickerIcon className="w-3.5 h-3.5" />
            <span>{t('Стикеры')}</span>
          </button>
        </div>
      )}

      {tab === 'emoji' ? (
        <>
          {/* Поиск эмодзи */}
          <div className="px-2.5 pt-2 shrink-0">
            <label className="flex items-center gap-2 h-8 px-2.5 rounded-xl bg-surface-2 border border-border/60">
              <Search className="w-3.5 h-3.5 text-subtle shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('Найти эмодзи')}
                className="flex-1 min-w-0 bg-transparent outline-none text-small text-foreground placeholder:text-subtle"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t('Очистить')}
                  className="text-subtle hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </label>
          </div>

          {/* Полоса категорий + свои наборы эмодзи */}
          {!found && (
            <div className="flex items-center gap-0.5 px-2 pt-1.5 pb-1 shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-b border-border/50">
              {emojiPacks.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => jumpTo(`pack:${p.id}`)}
                  title={p.name}
                  className={cn(
                    'w-8 h-7 shrink-0 rounded-lg flex items-center justify-center transition-colors',
                    activeGroup === `pack:${p.id}`
                      ? 'bg-surface-3 text-foreground'
                      : 'hover:bg-surface-2',
                  )}
                >
                  {p.items[0] ? (
                    <CustomEmoji
                      url={p.items[0].file_url}
                      alt=""
                      repaint={p.items[0].repaint}
                      loop={false}
                      className="inline-block w-5 h-5 object-contain pointer-events-none"
                    />
                  ) : (
                    <Smile className="w-4 h-4 text-subtle" />
                  )}
                </button>
              ))}
              {recent.length > 0 && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => jumpTo('recent')}
                  title={t('Недавние')}
                  className={cn(
                    'w-8 h-7 shrink-0 rounded-lg flex items-center justify-center transition-colors',
                    activeGroup === 'recent' ? 'bg-surface-3 text-foreground' : 'text-subtle hover:bg-surface-2',
                  )}
                >
                  <Clock className="w-4 h-4" />
                </button>
              )}
              {(groups || []).map((g) => (
                <button
                  key={g.group}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => jumpTo(g.group)}
                  title={t(GROUP_NAME[g.group] || g.group)}
                  className={cn(
                    'w-8 h-7 shrink-0 rounded-lg text-[16px] leading-none flex items-center justify-center transition-colors',
                    activeGroup === g.group ? 'bg-surface-3' : 'opacity-75 hover:opacity-100 hover:bg-surface-2',
                  )}
                >
                  {GROUP_ICON[g.group] || '😀'}
                </button>
              ))}
            </div>
          )}

          {/* Сетка своих и стандартных эмодзи */}
          <div ref={scrollerRef} className="relative flex-1 min-h-0 overflow-y-auto px-2 py-1.5 overscroll-contain">
            {found ? (
              found.length > 0 || foundCustomEmojis.length > 0 ? (
                <div className="space-y-2">
                  {foundCustomEmojis.length > 0 && (
                    <div className="grid grid-cols-8 sm:grid-cols-9 gap-0.5">
                      {foundCustomEmojis.map(({ pack, item }) => (
                        <button
                          key={item.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleSelectCustomEmoji(pack, item)}
                          title={pack.name}
                          className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-surface-3 active:scale-90 transition-transform select-none"
                        >
                          <CustomEmoji
                            url={item.file_url}
                            alt={item.emoji || ''}
                            repaint={item.repaint}
                            loop={false}
                            className="inline-block w-6 h-6 object-contain pointer-events-none"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                  {found.length > 0 && (
                    <div className="grid grid-cols-8 sm:grid-cols-9 gap-0.5">{found.map(renderEmojiBtn)}</div>
                  )}
                </div>
              ) : (
                <p className="text-small text-subtle text-center py-8">{t('Ничего не найдено')}</p>
              )
            ) : !groups ? (
              <p className="text-small text-subtle text-center py-8">{t('Загрузка…')}</p>
            ) : (
              <div className="space-y-2">
                {emojiPacks.map((p) => (
                  <div key={p.id} ref={(el) => { sectionsRef.current[`pack:${p.id}`] = el; }}>
                    <p className="px-1 pb-1 text-[11px] font-medium text-subtle truncate">{p.name}</p>
                    <div className="grid grid-cols-8 sm:grid-cols-9 gap-0.5">
                      {(p.items || []).map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleSelectCustomEmoji(p, it)}
                          title={it.emoji || p.name}
                          className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-surface-3 active:scale-90 transition-transform select-none"
                        >
                          <CustomEmoji
                            url={it.file_url}
                            alt={it.emoji || ''}
                            repaint={it.repaint}
                            loop={false}
                            className="inline-block w-6 h-6 object-contain pointer-events-none"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                {recent.length > 0 && (
                  <div ref={(el) => { sectionsRef.current.recent = el; }}>
                    <p className="px-1 pb-1 text-[11px] font-medium text-subtle">{t('Недавние')}</p>
                    <div className="grid grid-cols-8 sm:grid-cols-9 gap-0.5">{recent.map(renderEmojiBtn)}</div>
                  </div>
                )}

                {groups.map((g) => (
                  <div key={g.group} ref={(el) => { sectionsRef.current[g.group] = el; }}>
                    <p className="px-1 pt-1 pb-1 text-[11px] font-medium text-subtle">
                      {t(GROUP_NAME[g.group] || g.group)}
                    </p>
                    <div className="grid grid-cols-8 sm:grid-cols-9 gap-0.5">
                      {g.items.map((it) => renderEmojiBtn(it[0]))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        /* Вкладка «Стикеры» (из локального IndexedDB-кэша) */
        <>
          {stickerPacks.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-1.5">
              <StickerIcon className="w-7 h-7 text-subtle opacity-70" />
              <p className="text-small font-medium text-foreground">{t('Нет сохранённых стикерпаков')}</p>
              <p className="text-xs text-subtle">
                {t('Добавленные наборы стикеров кэшируются автоматически. Также можно нажать на любой присланный стикер в чате и добавить весь набор.')}
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1 px-2 pt-2 pb-1.5 shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-b border-border/50">
                {stickerPacks.map((p) => {
                  const active = activeStickerPack?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => chooseStickerPack(p.id)}
                      title={p.name}
                      className={cn(
                        'w-9 h-9 shrink-0 rounded-xl p-1 flex items-center justify-center transition-colors',
                        active ? 'bg-surface-3 ring-1 ring-primary/50' : 'hover:bg-surface-2 opacity-80 hover:opacity-100',
                      )}
                    >
                      {p.items[0] ? (
                        <StickerView
                          url={p.items[0].file_url}
                          alt={p.name}
                          loop={false}
                          className="w-full h-full object-contain pointer-events-none"
                        />
                      ) : (
                        <StickerIcon className="w-4 h-4 text-subtle" />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 overscroll-contain">
                {activeStickerPack && (
                  <>
                    <p className="px-0.5 pb-1.5 text-xs font-medium text-subtle truncate">
                      {activeStickerPack.name}
                    </p>
                    <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                      {(activeStickerPack.items || []).map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onSelectSticker?.(st, activeStickerPack)}
                          title={st.emoji || activeStickerPack.name}
                          className="aspect-square rounded-xl p-1.5 hover:bg-surface-2 active:scale-95 transition-transform flex items-center justify-center overflow-hidden"
                        >
                          <StickerView
                            url={st.file_url}
                            alt={st.emoji || ''}
                            className="w-full h-full object-contain pointer-events-none"
                          />
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
