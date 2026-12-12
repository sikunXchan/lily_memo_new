import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import type { SyncSnapshot } from '@/lib/syncMerge';
import { getRedis } from '@/lib/syncStore';
import { pushLive, pullLive } from '@/lib/liveStore';

const MAX_SIZE = 8 * 1024 * 1024; // 8 MB

function sanitizeKey(k: string): string {
  return (k ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32).toLowerCase();
}

// The store said no (plan limits, missing configuration, network…): say why.
function storageError(e: unknown) {
  const detail = e instanceof Error ? e.message : String(e);
  console.error('live sync storage error:', detail);
  return NextResponse.json({ error: 'storage', detail: detail.slice(0, 300) }, { status: 503 });
}

// POST /api/sync/live — push records from a device.
// The incoming records are MERGED into the stored ones (per-record
// last-write-wins) rather than overwriting them, so concurrent creations and
// deletions from another device are never lost. Only the records that differ
// from what is stored are read from and written to Redis (lib/liveStore.ts).
//
// Note: a simple read-merge-write instead of a Lua CAS script, because Upstash
// restricts EVAL on many plans. Data safety comes from the per-record LWW merge
// (largest updatedAt wins), not from atomic CAS.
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
  const snapshot = (parsed.snapshot ?? {}) as SyncSnapshot;
  // The stored ts the device had already pulled (its `since`), if it says.
  const since = typeof parsed.since === 'number' ? parsed.since : -1;

  try {
    const { ts, upToDate } = await pushLive(await getRedis(), key, snapshot, since);
    return NextResponse.json({ ok: true, ts, upToDate });
  } catch (e) {
    return storageError(e);
  }
}

// GET /api/sync/live?key=...&since=... — the records changed after `since`.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const key   = sanitizeKey(searchParams.get('key') ?? '');
  const since = Number(searchParams.get('since') ?? 0) || 0;

  if (!key) return NextResponse.json({ error: 'invalid key' }, { status: 400 });

  try {
    const out = await pullLive(await getRedis(), key, since);
    if (!out) return NextResponse.json({ changed: false });
    return NextResponse.json({ changed: true, ts: out.ts, snapshot: { ...out.snapshot, ts: out.ts } });
  } catch (e) {
    return storageError(e);
  }
}
