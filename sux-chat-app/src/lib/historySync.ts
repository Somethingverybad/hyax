import { api } from "@/api/client";
import { applog } from "@/lib/applog";
import { MAX_HISTORY_MESSAGES, mergeHistory, readHistory } from "@/lib/messageCache";

const activeChats = new Set<string>();
const MAX_PAGES_PER_RUN = Math.ceil(MAX_HISTORY_MESSAGES / 200);

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

const waitVisible = (isCancelled: () => boolean, maxMs = 30_000) =>
  new Promise<boolean>((resolve) => {
    if (isCancelled()) { resolve(false); return; }
    if (typeof document === "undefined" || !document.hidden) { resolve(true); return; }
    let timer = 0;
    const finish = (ok: boolean) => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
      resolve(ok && !isCancelled());
    };
    const onVis = () => {
      if (!document.hidden) finish(true);
    };
    timer = window.setTimeout(() => finish(false), maxMs);
    document.addEventListener("visibilitychange", onVis);
  });

/**
 * Постепенно докачивает в фоне историю чата (только JSON/метаданные, без скачивания
 * медиафайлов) в IndexedDB store `history`. Возвращает функцию отмены.
 */
export function startHistorySync(
  chatId: string,
  opts?: { initialMessages?: any[]; syncedAt?: string; hasMore?: boolean },
): () => void {
  if (!chatId || opts?.initialMessages?.some((m) => m?.cipher)) return () => {};
  let cancelled = false;
  const isCancelled = () => cancelled;

  void (async () => {
    if (opts?.initialMessages?.length) {
      await mergeHistory(chatId, opts.initialMessages, {
        syncedAt: opts.syncedAt,
        hasMore: opts.hasMore,
      });
    }
    if (cancelled || activeChats.has(chatId)) return;
    activeChats.add(chatId);
    try {
      // Не мешаем первому открытию чата и подгрузке видимых превью.
      await sleep(2500);
      let loadedTotal = 0;
      for (let page = 0; page < MAX_PAGES_PER_RUN; page++) {
        if (cancelled) break;
        if (typeof document !== "undefined" && document.hidden) {
          const ok = await waitVisible(isCancelled);
          if (!ok) break;
        }
        const cur = await readHistory(chatId);
        if (cancelled || (cur?.complete && cur?.completeVerified)) break;
        if (cur && cur.messages.length >= MAX_HISTORY_MESSAGES) break;
        const before = cur?.oldestAt;
        if (!before) break;

        const r = await api.syncMessages(chatId, { before, limit: 200 });
        if (cancelled) break;
        loadedTotal += r.messages.length;
        const done = !r.messages.length || !r.has_more;
        await mergeHistory(chatId, r.messages, { complete: done });
        if (done) {
          if (loadedTotal > 0) applog.info(`history cache complete (${loadedTotal} synced)`);
          break;
        }
        await sleep(600);
      }
    } catch {
      /* фоновая докачка — без шума и тостов при сетевых сбоях */
    } finally {
      activeChats.delete(chatId);
    }
  })();

  return () => { cancelled = true; };
}
