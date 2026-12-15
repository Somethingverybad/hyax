/**
 * Обработка устаревшего lazy-чанка на открытой веб-вкладке после выкладки:
 * перезагружаем страницу один раз, чтобы подтянуть новый index.html, вместо
 * показа экрана падения. Повтор в течение 30 с подавляется на случай реального оффлайна.
 */
const STALE_CHUNK_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i;

const RELOAD_KEY = "wyx_chunk_reload_at";
const RELOAD_COOLDOWN_MS = 30_000;

export function isStaleChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return STALE_CHUNK_RE.test(msg);
}

export function reloadOnceForStaleChunk(): boolean {
  try {
    const prev = Number(sessionStorage.getItem(RELOAD_KEY) || "0");
    const now = Date.now();
    if (prev && now - prev < RELOAD_COOLDOWN_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch {
    /* приватный режим без sessionStorage */
  }
  window.location.reload();
  return true;
}
