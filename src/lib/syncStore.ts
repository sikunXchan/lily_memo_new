// Server-only helpers for what the sync API routes keep in Upstash Redis.
//
// Upstash bills (and caps) bandwidth by the bytes moved between the API routes
// and Redis. Sync snapshots are mostly JSON text — notes, chats, study logs —
// which gzips to a fraction of its size, so values are stored gzip-compressed
// and base64-encoded behind a short prefix. Values written before this change
// (plain JSON, which the Upstash client may already have parsed into an
// object) are still read transparently, so no migration is needed.

import { gzipSync, gunzipSync } from 'node:zlib';
import { Redis } from '@upstash/redis';

const PREFIX = 'gz1:';

/** Serialize a value (or an already-serialized JSON string) for storage. */
export function packForStore(value: unknown): string {
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  return PREFIX + gzipSync(Buffer.from(json, 'utf8'), { level: 6 }).toString('base64');
}

/** Turn whatever Redis returned back into a JSON string (null if missing/corrupt). */
export function unpackJsonFromStore(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === 'string') {
    if (!raw.startsWith(PREFIX)) return raw; // legacy plain JSON string
    try {
      return gunzipSync(Buffer.from(raw.slice(PREFIX.length), 'base64')).toString('utf8');
    } catch {
      return null;
    }
  }
  // Legacy value the Upstash client auto-deserialized into an object.
  try { return JSON.stringify(raw); } catch { return null; }
}

/** Parsed value from storage, or null. */
export function unpackFromStore<T>(raw: unknown): T | null {
  const json = unpackJsonFromStore(raw);
  if (json == null) return null;
  try { return JSON.parse(json) as T; } catch { return null; }
}

/**
 * Upstash の接続先の候補。Vercel の Storage から繋いだ DB（KV_REST_API_*。接続時に
 * 接頭辞を変えると KV_URL_KV_REST_API_* などになる）を先に、手で入れた
 * UPSTASH_REDIS_REST_* を最後に。値の前後の空白・改行は落とす（ダッシュボードに
 * 貼ったときの改行で URL が無効になり、同期が全部止まったことがある）。
 */
export function redisCandidates(): { url: string; token: string; source: string }[] {
  const e = process.env;
  const names = [
    'KV_REST_API_URL',
    ...Object.keys(e).filter(k => /_REST_API_URL$/.test(k) && k !== 'KV_REST_API_URL').sort(),
    'UPSTASH_REDIS_REST_URL',
  ];
  const out: { url: string; token: string; source: string }[] = [];
  for (const urlKey of names) {
    const url = (e[urlKey] ?? '').trim();
    const token = (e[urlKey.replace(/_URL$/, '_TOKEN')] ?? '').trim();
    if (url && token && !out.some(c => c.url === url)) out.push({ url, token, source: urlKey });
  }
  return out;
}

/** Can this store take a write right now? null = yes, otherwise why not. */
export async function probeStore(c: { url: string; token: string }): Promise<string | null> {
  try {
    const r = new Redis({ url: c.url, token: c.token, enableAutoPipelining: false });
    await r.set('lily:probe', String(Date.now()), { ex: 600 });
    return null;
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300);
  }
}

// The store the API routes use: the first candidate that accepts a write. A
// store that hit its plan limit ("This database has reached current … plan
// limits") rejects every write, so sync and sharing silently stopped; with a
// second store connected the routes now move to it. Re-checked every 10 min.
let chosen: { redis: Redis; source: string; at: number } | null = null;
const RECHECK_MS = 10 * 60_000;

export async function getRedis(): Promise<Redis> {
  if (chosen && Date.now() - chosen.at < RECHECK_MS) return chosen.redis;
  const cands = redisCandidates();
  let pick = cands[0];
  for (const c of cands) {
    if ((await probeStore(c)) === null) { pick = c; break; }
  }
  const redis = new Redis({ url: pick?.url ?? '', token: pick?.token ?? '', enableAutoPipelining: false });
  chosen = { redis, source: pick?.source ?? 'none', at: Date.now() };
  return redis;
}
