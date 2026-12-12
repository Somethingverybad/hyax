import { useEffect, useRef, useState } from "react";
import { api, mediaUrl } from "@/api/client";

/**
 * Разрешение ссылки на медиа. Локальные пути (/media/...) и абсолютные URL
 * отдаём как есть; приватные вложения в S3 (маркер s3://key) меняем на
 * временную подписанную ссылку, которую выдаёт сервер после проверки прав.
 * Подписанные ссылки кэшируем по маркеру (живут ~час).
 */
const cache = new Map<string, { url: string; exp: number }>();
const inflight = new Map<string, Promise<string>>();

// Подписи, пришедшие вместе с сообщениями (поле signed, chat/s3.py: срок сутки,
// одна и та же ссылка весь день). Кладём в тот же кэш — картинка берётся сразу,
// без запроса подписи; кэш переживает перезапуск (localStorage), и при
// следующем старте тот же адрес попадает в HTTP-кэш WebView (PERF_PLAN.md, п. 5).
const SEEDED_TTL = 20 * 60 * 60 * 1000;
const STORE_KEY = "hyax:signed";
let storeTimer = 0;
try {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw) { const now = Date.now(); for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, { url: string; exp: number }>)) if (v && v.exp > now) cache.set(k, v); }
} catch { /* приватный режим */ }
function persist() {
  window.clearTimeout(storeTimer);
  storeTimer = window.setTimeout(() => {
    try {
      const now = Date.now();
      const rows = [...cache.entries()].filter(([, v]) => v.exp > now).slice(-600);
      localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(rows)));
    } catch { /* ок */ }
  }, 1500);
}
export function primeSigned(map?: Record<string, string> | null) {
  if (!map) return;
  const exp = Date.now() + SEEDED_TTL;
  let changed = false;
  for (const [raw, url] of Object.entries(map)) {
    if (!raw.startsWith("s3://") || !url) continue;
    const cur = cache.get(raw);
    if (cur && cur.url === url) continue;
    cache.set(raw, { url, exp }); changed = true;
  }
  if (changed) persist();
}

/** Готовая ссылка без запроса к серверу или "" (подпись S3 ещё не получена).
 *  Просмотр картинок берёт ту же ссылку, что и пузырь сообщения: картинка с
 *  тем же адресом уже в памяти страницы и показывается сразу, без сети. */
export function cachedMediaUrl(fileUrl?: string | null): string {
  if (!fileUrl) return "";
  if (!fileUrl.startsWith("s3://")) return mediaUrl(fileUrl);
  const c = cache.get(fileUrl);
  return c && c.exp > Date.now() ? c.url : "";
}

/** Найти исходный s3://-маркер по подписанной ссылке (чтобы переподписать перед скачиванием). */
export function markerForSignedUrl(url: string): string | null {
  if (url.startsWith("s3://")) return url;
  for (const [k, v] of cache.entries()) {
    if (v.url === url) return k;
  }
  return null;
}

/** Ссылка для показа: из кэша или подписью — одной на маркер, даже если
 *  просят сразу пузырь и просмотр. */
export function resolveMediaUrl(fileUrl: string): Promise<string> {
  const hit = cachedMediaUrl(fileUrl);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(fileUrl);
  if (!p) {
    p = api.signMedia(fileUrl)
      .then((u) => { cache.set(fileUrl, { url: u, exp: Date.now() + 50 * 60 * 1000 }); return u; })
      .finally(() => { inflight.delete(fileUrl); });
    inflight.set(fileUrl, p);
  }
  return p;
}

/** Сбросить кэшированную подпись (если она протухла) и получить свежую. */
export function refreshMediaUrl(fileUrl: string): Promise<string> {
  if (!fileUrl.startsWith("s3://")) return Promise.resolve(mediaUrl(fileUrl));
  cache.delete(fileUrl);
  persist();
  let p = inflight.get(fileUrl);
  if (!p) {
    p = api.signMedia(fileUrl)
      .then((u) => { cache.set(fileUrl, { url: u, exp: Date.now() + 50 * 60 * 1000 }); persist(); return u; })
      .finally(() => { inflight.delete(fileUrl); });
    inflight.set(fileUrl, p);
  }
  return p;
}

/** Разрешить миниатюру (если есть) или оригинал с авто-переподписью и ретраем при сбое. */
export function useResilientImageUrl(
  raw: string,
  thumb?: string | null,
  active = true,
  onFail?: () => void,
) {
  const [useOrig, setUseOrig] = useState(!thumb);
  const target = !useOrig && thumb ? thumb : raw;
  const resolved = useMediaUrl(active ? target : null);
  const [override, setOverride] = useState<{ key: string; url: string } | null>(null);
  const retryRef = useRef(0);
  const timerRef = useRef(0);

  useEffect(() => {
    retryRef.current = 0;
    setUseOrig(!thumb);
    setOverride(null);
    return () => window.clearTimeout(timerRef.current);
  }, [raw, thumb]);

  const handleError = () => {
    const attempt = retryRef.current++;
    if (attempt >= 2) {
      if (!useOrig && thumb) {
        retryRef.current = 0;
        setUseOrig(true);
        return;
      }
      onFail?.();
      return;
    }
    const curTarget = target;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void refreshMediaUrl(curTarget)
        .then((u) => {
          const sep = u.includes("?") ? "&" : "?";
          setOverride({ key: curTarget, url: curTarget.startsWith("s3://") ? u : `${u}${sep}r=${attempt + 1}` });
        })
        .catch(() => {
          if (!useOrig && thumb) setUseOrig(true);
          else onFail?.();
        });
    }, attempt === 0 ? 0 : 800);
  };

  return {
    src: override?.key === target ? override.url : resolved,
    handleError,
  };
}

export function useMediaUrl(fileUrl?: string | null): string {
  const hit = cachedMediaUrl(fileUrl);
  const [resolved, setResolved] = useState<{ raw: string | null | undefined; url: string }>(() => ({ raw: fileUrl, url: hit }));

  useEffect(() => {
    if (!fileUrl) return;
    const c = cachedMediaUrl(fileUrl);
    if (c) {
      setResolved((prev) => (prev.raw === fileUrl && prev.url === c ? prev : { raw: fileUrl, url: c }));
      return;
    }
    let alive = true;
    resolveMediaUrl(fileUrl).then((u) => { if (alive) setResolved({ raw: fileUrl, url: u }); }).catch(() => {});
    return () => { alive = false; };
  }, [fileUrl]);

  if (!fileUrl) return "";
  if (hit) return hit;
  return resolved.raw === fileUrl ? resolved.url : "";
}

/** То же, что useMediaUrl, плюс признак отказа: сервер не подписал ссылку
 *  (вложение удалено, доступа нет) — показывать «грузится» дальше незачем. */
export function useMediaUrlState(fileUrl?: string | null): { url: string; failed: boolean } {
  const hit = cachedMediaUrl(fileUrl);
  const [st, setSt] = useState<{ raw: string | null | undefined; url: string; failed: boolean }>(() => ({ raw: fileUrl, url: hit, failed: false }));

  useEffect(() => {
    if (!fileUrl) return;
    const c = cachedMediaUrl(fileUrl);
    if (c) {
      setSt((prev) => (prev.raw === fileUrl && prev.url === c && !prev.failed ? prev : { raw: fileUrl, url: c, failed: false }));
      return;
    }
    let alive = true;
    resolveMediaUrl(fileUrl)
      .then((u) => { if (alive) setSt({ raw: fileUrl, url: u, failed: false }); })
      .catch(() => { if (alive) setSt({ raw: fileUrl, url: "", failed: true }); });
    return () => { alive = false; };
  }, [fileUrl]);

  if (!fileUrl) return { url: "", failed: false };
  if (hit) return { url: hit, failed: false };
  return st.raw === fileUrl ? { url: st.url, failed: st.failed } : { url: "", failed: false };
}
