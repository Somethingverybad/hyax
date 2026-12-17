import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Search, X } from 'lucide-react';
import { emojiFromCode } from '@/components/chat/EmojiPanel';
import { getLang, t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type EmojiGroup = { group: string; items: [string, string, string, string][] };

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
 * Полный каталог всех эмодзи Unicode (~1800+) с категориями, недавними и поиском (ru/en/ko),
 * работающий на 100% офлайн без единого сетевого запроса (системные глифы эмодзи).
 */
export default function OfflineEmojiPicker({
  onPick,
  className,
}: {
  onPick: (emoji: string) => void;
  className?: string;
}) {
  const [groups, setGroups] = useState<EmojiGroup[] | null>(cachedGroups);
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

  const handleSelect = (code: string) => {
    const ch = emojiFromCode(code);
    onPick(ch);
    setRecent(pushRecentCode(code));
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
        onClick={() => handleSelect(code)}
        title={ch}
        className="w-9 h-9 rounded-lg text-[22px] leading-none flex items-center justify-center hover:bg-surface-3 active:scale-90 transition-transform select-none"
      >
        {ch}
      </button>
    );
  };

  return (
    <div className={cn('flex flex-col h-[296px] min-h-0', className)}>
      {/* Поиск эмодзи */}
      <div className="px-2.5 pt-2.5 shrink-0">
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

      {/* Полоса категорий */}
      {!found && (
        <div className="flex items-center gap-0.5 px-2 pt-1.5 pb-1 shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-b border-border/50">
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

      {/* Сетка эмодзи */}
      <div ref={scrollerRef} className="relative flex-1 min-h-0 overflow-y-auto px-2 py-1.5 overscroll-contain">
        {found ? (
          found.length > 0 ? (
            <div className="grid grid-cols-8 sm:grid-cols-9 gap-0.5">{found.map(renderEmojiBtn)}</div>
          ) : (
            <p className="text-small text-subtle text-center py-8">{t('Ничего не найдено')}</p>
          )
        ) : !groups ? (
          <p className="text-small text-subtle text-center py-8">{t('Загрузка…')}</p>
        ) : (
          <div className="space-y-2">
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
    </div>
  );
}
