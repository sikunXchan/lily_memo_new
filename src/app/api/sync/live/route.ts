import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { mergeSnapshots, snapshotsEqual, stampSnapshot, snapshotSince, stripStamps, type SyncSnapshot } from '@/lib/syncMerge';
import { packForStore, unpackFromStore, getRedis } from '@/lib/syncStore';

const TTL_S    = 30 * 24 * 3600; // 30 days
const MAX_SIZE = 8 * 1024 * 1024; // 8 MB

function sanitizeKey(k: string): string {
  return (k ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32).toLowerCase();
}

// POST /api/sync/live — push snapshot from a device.
// The incoming snapshot is MERGED into the stored one (per-record
// last-write-wins) rather than overwriting it, so concurrent creations and
// deletions from another device are never lost.
//
// Note: we use a simple read-merge-write instead of a Lua CAS script because
// Upstash restricts EVAL on many plans. Data safety comes from the per-record
// LWW merge (largest updatedAt wins), not from atomic CAS. In the rare case
// of a true concurrent push the next poll/push cycle reconciles any gap.
export async function POST(req: NextRequest) {
  const body = await req.text();
  if (body.length > MAX_SIZE) {
    return NextResponse.json({ error: 'payload too large' }, { status: 413 });
  }

  let parsed: { key: string; snapshot: unknown; since?: unknown };
  try { parsed = JSON.parse(body); } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 });
  }

  const key = sanitizeKey(parsed.key ?? '');
  if (!key) return NextResponse.json({ error: 'invalid key' }, { status: 400 });

  // Newer clients push only the records that changed (lib/liveSync.ts) — the
  // merge treats a missing record as "no news", never as a deletion.
  const incoming = stripStamps((parsed.snapshot ?? {}) as SyncSnapshot);
  // The stored ts the device had already pulled (its `since`), if it says.
  const since = typeof parsed.since === 'number' ? parsed.since : -1;
  const dataKey = `lily:live:${key}:data`;
  const tsKey   = `lily:live:${key}:ts`;

  // Read stored snapshot and merge.
  let base: SyncSnapshot = {};
  let baseTs = 0;
  try {
    const stored = unpackFromStore<SyncSnapshot & { ts?: number }>(await (await getRedis()).get(dataKey));
    if (stored) {
      baseTs = Number(stored.ts) || 0;
      const { ts: _drop, ...rest } = stored; // eslint-disable-line @typescript-eslint/no-unused-vars
      base = rest as SyncSnapshot;
    }
  } catch { /* corrupt or missing — start from incoming only */ }

  const merged = mergeSnapshots(base, incoming);

  // Nothing new for the server → skip the (full-size) write entirely.
  if (baseTs && snapshotsEqual(merged, mergeSnapshots({}, base))) {
    // Refresh the TTL only (no data transfer) so an active key never expires.
    await Promise.all([(await getRedis()).expire(dataKey, TTL_S), (await getRedis()).expire(tsKey, TTL_S)]);
    // Already pulled everything stored → nothing to download.
    const upToDate = baseTs <= since || snapshotsEqual(merged, mergeSnapshots({}, incoming));
    return NextResponse.json({ ok: true, ts: baseTs, upToDate });
  }

  const ts = Math.max(Date.now(), baseTs + 1);
  const { snapshot: stamped, foreign } = stampSnapshot(merged, base, incoming, baseTs, ts);
  // Did the stored copy hold anything this device doesn't have? If not, the
  // device needn't download the snapshot it just pushed. A device that had
  // pulled up to baseTs holds everything that was stored, so only records the
  // merge itself produced (`foreign`) would be news to it.
  const upToDate = (baseTs <= since && !foreign) || snapshotsEqual(merged, mergeSnapshots({}, incoming));
  // Stored gzip-compressed (see syncStore.ts) to cut Upstash bandwidth.
  await Promise.all([
    (await getRedis()).set(dataKey, packForStore({ ...stamped, ts }), { ex: TTL_S }),
    (await getRedis()).set(tsKey, ts,      { ex: TTL_S }),
  ]);

  return NextResponse.json({ ok: true, ts, upToDate });
}

// GET /api/sync/live?key=...&since=... — poll for newer snapshot
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const key   = sanitizeKey(searchParams.get('key') ?? '');
  const since = Number(searchParams.get('since') ?? 0);

  if (!key) return NextResponse.json({ error: 'invalid key' }, { status: 400 });

  const ts = await (await getRedis()).get<number>(`lily:live:${key}:ts`);
  if (!ts || ts <= since) return NextResponse.json({ changed: false });

  const stored = unpackFromStore<SyncSnapshot>(await (await getRedis()).get(`lily:live:${key}:data`));
  if (!stored) return NextResponse.json({ changed: false });
  // Report the ts written WITH this data, not the separate ts key: the two are
  // set in parallel, and a newer ts paired with older data would make the
  // device skip records it never received.
  const dataTs = typeof stored.ts === 'number' ? stored.ts : ts;

  // Only the records stamped after `since` — not the whole snapshot.
  return NextResponse.json({ changed: true, ts: dataTs, snapshot: { ...snapshotSince(stored, since), ts: dataTs } });
}
