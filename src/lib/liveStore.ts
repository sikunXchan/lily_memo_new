// Server-only: how /api/sync/live keeps a sync key's data in Upstash Redis.
//
// It used to be ONE value per key — the whole snapshot, images and all. Every
// push (every few seconds while typing) read that value and wrote it back, and
// every poll after a change read it again, so a few MB of notes turned into GBs
// of Upstash bandwidth a day and the database hit its plan limit. Now each
// record is its own field in a hash, and only the records a push actually
// changes are read and written:
//
//   lily:live:<key>:h    hash   field → record (gzip, lib/syncStore.ts)
//   lily:live:<key>:v    hash   field → short digest of the record,
//                               and `#ts` → server time of the last change
//   lily:live:<key>:z    zset   field → server time it last changed (`_st`)
//
// A field is `t:<table>:<record key>` for table records (keys from TABLE_KEYS
// in syncMerge.ts) and `f:<name>` for the small non-table values (planState,
// profile…). A push first compares digests (a few bytes per record), then reads
// and merges only the records whose digest differs. A poll asks the zset which
// fields changed after `since` and reads only those.
//
// Keys still in the old one-value layout (`:data` / `:ts`) are converted the
// first time they are used.

import { createHash } from 'node:crypto';
import type { Redis } from '@upstash/redis';
import {
  TABLE_KEYS, isRecArray, mergeSnapshots, stableStringify, stripStamps, type SyncSnapshot,
} from './syncMerge';
import { packForStore, unpackFromStore } from './syncStore';

type Rec = Record<string, unknown>;

export const LIVE_TTL_S = 30 * 24 * 3600; // 30 days after the last change

// Upstash refuses requests over ~1 MB, so writes go out in pipelines under this.
const MAX_BATCH_BYTES = 800 * 1024;
// A single record bigger than this can't be stored at all (huge image memo).
const MAX_RECORD_BYTES = 950 * 1024;
// A push that finishes after a later one can leave records stamped just before
// the `since` a device already holds. Polls re-send this window to catch them.
// Pushes come at most every few seconds per device, so this rarely re-sends
// anything.
const POLL_OVERLAP_MS = 3_000;
// Records read per request (image memos can be large).
const READ_BATCH = 20;

const keys = (k: string) => ({
  h: `lily:live:${k}:h`,
  v: `lily:live:${k}:v`,
  z: `lily:live:${k}:z`,
  legacyData: `lily:live:${k}:data`,
  legacyTs: `lily:live:${k}:ts`,
});

// The key's ts (server time of the last change) lives in the digest hash, so a
// push reads it with the digests in one request. Record fields start with t:/f:.
const TS_FIELD = '#ts';

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Each device's auto-increment ids (and the references made of them) differ for
// the same record; devices resolve references by syncId instead. Comparing with
// them in, every daily full push from the other device looked like a change to
// every record, and the whole data set was rewritten and re-downloaded.
const LOCAL_IDS = new Set(['id', 'folderId', 'parentId', 'categoryId', '_st']);
function canon(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return stableStringify(value);
  const o = value as Rec;
  const kept: Rec = {};
  for (const key of Object.keys(o)) if (!LOCAL_IDS.has(key)) kept[key] = o[key];
  return stableStringify(kept);
}

// "d" prefix: the Upstash client JSON-parses what it reads, and an all-digit
// hex string would come back as a number.
const digestOf = (value: unknown) =>
  'd' + createHash('sha1').update(canon(value)).digest('base64url').slice(0, 16);

function withoutSt(r: Rec): Rec {
  if (!('_st' in r)) return r;
  const { _st: _drop, ...rest } = r; // eslint-disable-line @typescript-eslint/no-unused-vars
  return rest;
}

interface Entry { field: string; table: string | null; name: string; value: unknown }

/** Split a snapshot into one entry per record / non-table value. */
function entriesOf(snap: SyncSnapshot): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const [name, v] of Object.entries(snap)) {
    if (name === 'ts' || v === undefined) continue;
    const keyOf = TABLE_KEYS[name];
    if (keyOf && isRecArray(v)) {
      for (const r of v) {
        const rk = keyOf(r);
        if (rk == null) continue;
        const field = `t:${name}:${rk}`;
        out.set(field, { field, table: name, name, value: r });
      }
    } else {
      const field = `f:${name}`;
      out.set(field, { field, table: null, name, value: v });
    }
  }
  return out;
}

/** Put entries back together as a snapshot. */
function snapshotOf(entries: Iterable<Entry>): SyncSnapshot {
  const out: SyncSnapshot = {};
  for (const e of entries) {
    if (!e.table) { out[e.name] = e.value; continue; }
    const list = (out[e.table] as Rec[] | undefined) ?? [];
    list.push(e.value as Rec);
    out[e.table] = list;
  }
  return out;
}

function parseField(field: string): { table: string | null; name: string } {
  if (field.startsWith('f:')) return { table: null, name: field.slice(2) };
  const rest = field.slice(2);
  const i = rest.indexOf(':');
  return { table: rest.slice(0, i), name: rest.slice(0, i) };
}

interface Write { field: string; packed: string; digest: string; st: number }

/**
 * Write records (+ digests + stamps) in pipelines small enough for Upstash, and
 * the key's new ts with the last of them: after its records, so a poll that
 * sees the ts finds them there. Returns the fields too large to store.
 */
async function writeRecords(redis: Redis, k: string, writes: Write[], ts: number, refreshTtl: boolean): Promise<string[]> {
  const K = keys(k);
  const skipped: string[] = [];
  const batches: Write[][] = [];
  let batch: Write[] = [];
  let bytes = 0;
  for (const w of writes) {
    const size = w.packed.length + w.field.length * 3 + 64;
    if (size > MAX_RECORD_BYTES) { skipped.push(w.field); continue; }
    if (batch.length && bytes + size > MAX_BATCH_BYTES) { batches.push(batch); batch = []; bytes = 0; }
    batch.push(w);
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i];
    const last = i === batches.length - 1;
    const p = redis.pipeline();
    p.hset(K.h, Object.fromEntries(b.map(w => [w.field, w.packed])));
    const [first, ...more] = b.map(w => ({ score: w.st, member: w.field }));
    p.zadd(K.z, first, ...more);
    const digests: Record<string, string | number> = Object.fromEntries(b.map(w => [w.field, w.digest]));
    if (last) digests[TS_FIELD] = ts;
    p.hset(K.v, digests);
    if (last && refreshTtl) for (const key of [K.h, K.v, K.z]) p.expire(key, LIVE_TTL_S);
    await p.exec();
  }
  return skipped;
}

// The TTL is pushed back with the first write of each day — not on every push,
// since every command counts against the Upstash plan.
const DAY_MS = 24 * 3600_000;
const newDay = (ts: number, baseTs: number) => Math.floor(ts / DAY_MS) !== Math.floor(baseTs / DAY_MS);

/**
 * Convert a key still in the old one-value layout. Returns its ts, or 0 if
 * there is nothing to convert.
 */
async function migrateLegacy(redis: Redis, k: string): Promise<number> {
  const K = keys(k);
  const legacy = unpackFromStore<SyncSnapshot & { ts?: number }>(await redis.get(K.legacyData));
  if (!legacy) return 0;
  const baseTs = num(legacy.ts) || Date.now();
  const writes: Write[] = [];
  for (const e of entriesOf(legacy).values()) {
    const value = e.table ? withoutSt(e.value as Rec) : e.value;
    const st = e.table ? (num((e.value as Rec)._st) || baseTs) : baseTs;
    writes.push({ field: e.field, packed: packForStore(value), digest: digestOf(value), st });
  }
  if (!writes.length) return 0;
  await writeRecords(redis, k, writes, baseTs, true);
  await redis.del(K.legacyData, K.legacyTs);
  return baseTs;
}

/**
 * Merge a pushed (usually partial) snapshot into the stored records.
 * `since` is the stored ts the device had already pulled (-1 if unknown).
 * `upToDate` = the device needn't pull: it held everything stored before this
 * push, and the merge produced nothing it lacks.
 */
export async function pushLive(redis: Redis, k: string, snapshot: SyncSnapshot, since: number):
  Promise<{ ts: number; upToDate: boolean; skipped: string[] }> {
  const K = keys(k);
  const incoming = entriesOf(stripStamps(snapshot));
  const fields = [...incoming.keys()];

  // 1. Which records differ from what is stored? (digests only — a few bytes
  //    each; the key's ts comes back in the same request)
  const readDigests = async () => {
    const digests: Record<string, unknown> = {};
    for (let i = 0; i === 0 || i < fields.length; i += 500) {
      const part = fields.slice(i, i + 500);
      const got = i === 0
        ? await redis.hmget<Record<string, unknown>>(K.v, TS_FIELD, ...part)
        : await redis.hmget<Record<string, unknown>>(K.v, ...part);
      Object.assign(digests, got ?? {});
    }
    return digests;
  };
  let digests = await readDigests();
  let baseTs = num(digests[TS_FIELD]);
  if (!baseTs && (await migrateLegacy(redis, k))) {
    digests = await readDigests();
    baseTs = num(digests[TS_FIELD]);
  }
  const heldAll = baseTs > 0 && baseTs <= since;
  const changed = fields.filter(f => digests[f] !== digestOf(incoming.get(f)!.value));
  if (!changed.length) return { ts: baseTs, upToDate: heldAll, skipped: [] };

  // 2. Read just those records and merge them with the same rules as before.
  const base = new Map<string, Entry>();
  for (let i = 0; i < changed.length; i += READ_BATCH) {
    const part = changed.slice(i, i + READ_BATCH);
    const stored = (await redis.hmget<Record<string, unknown>>(K.h, ...part)) ?? {};
    for (const f of part) {
      const value = unpackFromStore<unknown>(stored[f]);
      if (value == null) continue;
      const { table, name } = parseField(f);
      base.set(f, { field: f, table, name, value });
    }
  }
  const incomingPart = snapshotOf(changed.map(f => incoming.get(f)!));
  const merged = entriesOf(mergeSnapshots(snapshotOf(base.values()), incomingPart));

  // 3. Write the records the merge changed.
  const ts = Math.max(Date.now(), baseTs + 1);
  const writes: Write[] = [];
  let foreign = false;
  for (const e of merged.values()) {
    const s = canon(e.value);
    const old = base.get(e.field);
    if (old && canon(old.value) === s) continue;
    const sent = incoming.get(e.field);
    if (!sent || canon(sent.value) !== s) foreign = true;
    writes.push({ field: e.field, packed: packForStore(e.value), digest: digestOf(e.value), st: ts });
  }
  if (!writes.length) return { ts: baseTs, upToDate: heldAll, skipped: [] };
  const skipped = await writeRecords(redis, k, writes, ts, !baseTs || newDay(ts, baseTs));
  if (skipped.length) console.warn('live sync: records too large to store:', skipped.join(', '));
  if (skipped.length === writes.length) return { ts: baseTs, upToDate: heldAll, skipped };
  return { ts, upToDate: heldAll && !foreign, skipped };
}

/** The records that changed after `since`, or null if nothing did. */
export async function pullLive(redis: Redis, k: string, since: number):
  Promise<{ ts: number; snapshot: SyncSnapshot } | null> {
  const K = keys(k);
  const ts = num(await redis.hget(K.v, TS_FIELD)) || (await migrateLegacy(redis, k));
  if (!ts || ts <= since) return null;

  const from = since > 0 ? Math.max(0, since - POLL_OVERLAP_MS) : 0;
  // [member, score, member, score, …]. Records stamped exactly `since` were
  // complete when the device read that ts (it is set after its records), so
  // only other pushes inside the overlap window are sent again.
  const flat = await redis.zrange<unknown[]>(K.z, `(${from}`, ts, { byScore: true, withScores: true });
  const fields: string[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const score = num(flat[i + 1]);
    if (since > 0 && score === since) continue;
    fields.push(String(flat[i]));
  }
  const entries: Entry[] = [];
  for (let i = 0; i < fields.length; i += READ_BATCH) {
    const part = fields.slice(i, i + READ_BATCH);
    const stored = (await redis.hmget<Record<string, unknown>>(K.h, ...part)) ?? {};
    for (const f of part) {
      const value = unpackFromStore<unknown>(stored[f]);
      if (value == null) continue;
      const { table, name } = parseField(f);
      entries.push({ field: f, table, name, value });
    }
  }
  return { ts, snapshot: snapshotOf(entries) };
}
