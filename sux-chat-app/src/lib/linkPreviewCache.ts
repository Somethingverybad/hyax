import { api, type LinkPreview } from "@/api/client";

const STORAGE_KEY = "wyx_link_preview_v1";
const MAX_ENTRIES = 250;
const TTL_HIT_MS = 24 * 60 * 60 * 1000;
const TTL_MISS_MS = 15 * 60 * 1000;

interface CacheEntry {
  data: LinkPreview;
  expiresAt: number;
}

const mem = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<LinkPreview | null>>();
let hydrated = false;

function hydrate() {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw) as Record<string, CacheEntry>;
    const now = Date.now();
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v.expiresAt === "number" && v.expiresAt > now && v.data) {
        mem.set(k, v);
      }
    }
  } catch {
    /* ignore broken storage */
  }
}

function persist() {
  try {
    const entries = Array.from(mem.entries()).slice(-MAX_ENTRIES);
    const out: Record<string, CacheEntry> = {};
    for (const [k, v] of entries) out[k] = v;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    /* ignore quota errors */
  }
}

export function peekLinkPreview(url: string): LinkPreview | null {
  hydrate();
  const hit = mem.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    mem.delete(url);
    return null;
  }
  return hit.data;
}

export function fetchLinkPreview(url: string): Promise<LinkPreview | null> {
  const existing = peekLinkPreview(url);
  if (existing) return Promise.resolve(existing);
  const active = inflight.get(url);
  if (active) return active;

  const p = api
    .getLinkPreview(url)
    .then((data) => {
      hydrate();
      mem.set(url, {
        data,
        expiresAt: Date.now() + (data.has_preview ? TTL_HIT_MS : TTL_MISS_MS),
      });
      if (mem.size > MAX_ENTRIES) {
        const firstKey = mem.keys().next().value;
        if (firstKey) mem.delete(firstKey);
      }
      persist();
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(url);
    });
  inflight.set(url, p);
  return p;
}
