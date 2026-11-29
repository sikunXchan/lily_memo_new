// GET /api/health — 同期・共有のサーバー側の状態を確かめる（値は出さない）。
//   build    … 動いているビルド（lib/appUpdate.ts と同じ ID）
//   stores   … 繋がっている Upstash ごとに、書き込めるか（だめならその理由）
//   using    … 同期・共有が今使う DB（書き込める最初のもの）
//   envNames … それらしい環境変数の「名前」だけ
import { NextResponse } from 'next/server';
import { redisCandidates, probeStore } from '@/lib/syncStore';

export async function GET() {
  const e = process.env;
  const envNames = Object.keys(e).filter(k => /KV|UPSTASH|REDIS|STORAGE/i.test(k)).sort();
  const stores: { source: string; write: string }[] = [];
  for (const c of redisCandidates()) {
    const err = await probeStore(c);
    stores.push({ source: c.source, write: err === null ? 'ok' : `error: ${err}` });
  }
  const using = stores.find(s => s.write === 'ok')?.source ?? 'none (no store accepts writes)';
  return NextResponse.json(
    { build: e.LILY_BUILD_ID ?? '', using, stores, envNames },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
