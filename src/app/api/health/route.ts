// GET /api/health — 同期・共有のサーバー側の状態を確かめる（値は出さない）。
//   build   … 動いているビルド（lib/appUpdate.ts と同じ ID）
//   source  … どの環境変数で Upstash に繋いでいるか
//   envNames… それらしい環境変数の「名前」だけ（接続先の取り違えを見つけるため）
//   write / read … 実際に1つ書いて読めたか（失敗ならその理由）
import { Redis } from '@upstash/redis';
import { NextResponse } from 'next/server';
import { redisConfig } from '@/lib/syncStore';

export async function GET() {
  const e = process.env;
  const envNames = Object.keys(e).filter(k => /KV|UPSTASH|REDIS|STORAGE/i.test(k)).sort();
  const { url, token, source } = redisConfig();
  const out: Record<string, unknown> = { build: e.LILY_BUILD_ID ?? '', source, envNames };
  if (!url || !token) {
    out.write = 'skipped: no URL/token';
  } else {
    try {
      const redis = new Redis({ url, token, enableAutoPipelining: false });
      const v = String(Date.now());
      await redis.set('lily:health', v, { ex: 600 });
      const got = await redis.get('lily:health');
      out.write = 'ok';
      out.read = String(got) === v ? 'ok' : `mismatch (${String(got).slice(0, 40)})`;
    } catch (err) {
      out.write = `error: ${(err instanceof Error ? err.message : String(err)).slice(0, 300)}`;
    }
  }
  return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
}
