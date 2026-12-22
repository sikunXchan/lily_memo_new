// メモ単位の共有（リンクを知っている人どうしで1つのメモを一緒に編集する）。
//
// 自分の全データを端末間で揃える /api/sync/live とは別物で、ここに置くのは
// 共有されたメモ1つだけ。キーは推測できない共有ID（lib/noteShare.ts が作る）。
//   lily:share:<id>:data  … メモ本体（gzip, lib/syncStore.ts）
//   lily:share:<id>:ts    … 最後に変わった時刻（変更確認はこれだけを MGET で読む）
//   lily:share:<id>:m     … { u: updatedAt, d: 本体のダイジェスト, ts }。push はまずこれだけを
//                           読み、同じ内容なら何もしない・新しい版で Q&A が無ければ本体を
//                           読まずに書く（編集中は数秒ごとに push が来るので、毎回本体を
//                           読み書きすると Upstash の帯域上限にすぐ届く）
// 最後の更新から TTL_S たつと消える。

import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { packForStore, unpackFromStore, getRedis } from '@/lib/syncStore';
import { overlayQaChecks } from '@/lib/qaSync';


const TTL_S = 90 * 24 * 3600;          // 90 days after the last change
const MAX_CONTENT = 3 * 1024 * 1024;  // 3 MB of note HTML
const MAX_IDS = 50;
const MAX_PACKED = 950 * 1024;         // stay under Upstash's 1 MB request limit

export interface SharedNote {
  title: string;
  content: string;
  updatedAt: number;
  type?: string;
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{16,48}$/.test(id);
const dataKey = (id: string) => `lily:share:${id}:data`;
const tsKey = (id: string) => `lily:share:${id}:ts`;
const metaKey = (id: string) => `lily:share:${id}:m`;

interface ShareMeta { u: number; d: string; ts: number }

function digestNote(n: SharedNote): string {
  return 'd' + createHash('sha1')
    .update(JSON.stringify([n.title, n.content, n.updatedAt, n.type ?? 'text']))
    .digest('base64url').slice(0, 16);
}

function sameNote(a: SharedNote, b: SharedNote): boolean {
  return a.title === b.title && a.content === b.content && a.updatedAt === b.updatedAt && (a.type ?? 'text') === (b.type ?? 'text');
}

// POST { id, note } — push this device's copy. Newest updatedAt wins; Q&A ✓
// are merged per question either way (lib/qaSync.ts).
export async function POST(req: NextRequest) {
  let body: { id?: unknown; note?: Partial<SharedNote> };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const id = body.id;
  if (!validId(id)) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  const n = body.note ?? {};
  if (typeof n.content !== 'string' || typeof n.title !== 'string' || typeof n.updatedAt !== 'number') {
    return NextResponse.json({ error: 'invalid note' }, { status: 400 });
  }
  if (n.content.length > MAX_CONTENT) return NextResponse.json({ error: 'note too large' }, { status: 413 });
  const incoming: SharedNote = { title: n.title.slice(0, 500), content: n.content, updatedAt: n.updatedAt, type: typeof n.type === 'string' ? n.type : 'text' };

  try {
    const redis = await getRedis();
    const digest = digestNote(incoming);
    const meta = await redis.get<ShareMeta>(metaKey(id));
    if (meta && meta.d === digest) {
      // Same as stored — nothing to read or write.
      return NextResponse.json({ ok: true, ts: meta.ts ?? 0, upToDate: true });
    }

    let merged: SharedNote = incoming;
    // The stored body is only needed when it may win, or when this version has
    // Q&A ✓ / HTML-block data to merge per item. Otherwise the newer version is written as is.
    const needBody = !meta || incoming.updatedAt < meta.u || incoming.content.includes('data-pairs') || incoming.content.includes('data-app-store');
    if (needBody) {
      const stored = unpackFromStore<SharedNote & { ts?: number }>(await redis.get(dataKey(id)));
      if (stored) {
        const [win, lose] = incoming.updatedAt >= stored.updatedAt ? [incoming, stored] : [stored, incoming];
        merged = { ...win, content: overlayQaChecks(win.content, lose.content) };
        if (sameNote(merged, stored)) {
          const ts = stored.ts ?? meta?.ts ?? 0;
          // Nothing new. Remember its digest so the next push skips the read
          // (same TTL as the body, so the digest never outlives it).
          const p = redis.pipeline();
          p.expire(dataKey(id), TTL_S);
          p.expire(tsKey(id), TTL_S);
          p.set(metaKey(id), { u: stored.updatedAt, d: digestNote(stored), ts }, { ex: TTL_S });
          await p.exec();
          return NextResponse.json({ ok: true, ts, upToDate: sameNote(merged, incoming) });
        }
      }
    }
    const ts = Date.now();
    const packed = packForStore({ ...merged, ts });
    // Upstash refuses requests over ~1 MB (image-heavy memos).
    if (packed.length > MAX_PACKED) return NextResponse.json({ error: 'note too large' }, { status: 413 });
    // The ts last: a reader that sees it finds the body already there.
    const p = redis.pipeline();
    p.set(dataKey(id), packed, { ex: TTL_S });
    p.set(metaKey(id), { u: merged.updatedAt, d: digestNote(merged), ts }, { ex: TTL_S });
    p.set(tsKey(id), ts, { ex: TTL_S });
    await p.exec();
    return NextResponse.json({ ok: true, ts, upToDate: sameNote(merged, incoming) });
  } catch (e) {
    return storageError(e);
  }
}

// The store said no (plan limits, missing configuration, network…): say why,
// so the app can show it instead of a generic failure.
function storageError(e: unknown) {
  const detail = e instanceof Error ? e.message : String(e);
  console.error('share storage error:', detail);
  return NextResponse.json({ error: 'storage', detail: detail.slice(0, 300) }, { status: 503 });
}

// GET ?ids=a,b&since=t1,t2 — one MGET of the small ts keys; only notes that
// changed since the caller's ts are read and returned.
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const ids = (sp.get('ids') ?? '').split(',').filter(validId).slice(0, MAX_IDS);
  const since = (sp.get('since') ?? '').split(',').map(Number);
  if (ids.length === 0) return NextResponse.json({ items: [], missing: [] });

  const redis = await getRedis();
  let tss: (number | null)[];
  try { tss = await redis.mget<(number | null)[]>(...ids.map(tsKey)); } catch (e) { return storageError(e); }
  const items: { id: string; ts: number; note: SharedNote }[] = [];
  const missing: string[] = [];
  await Promise.all(ids.map(async (id, i) => {
    const ts = Number(tss[i]);
    if (!ts) { missing.push(id); return; }
    if (ts <= (since[i] || 0)) return;
    const note = unpackFromStore<SharedNote>(await redis.get(dataKey(id)).catch(() => null));
    if (note) items.push({ id, ts, note: { title: note.title, content: note.content, updatedAt: note.updatedAt, type: note.type } });
    else missing.push(id);
  }));
  return NextResponse.json({ items, missing });
}
