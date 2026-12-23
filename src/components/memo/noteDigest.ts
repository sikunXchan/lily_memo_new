// メモ一覧の紙に見せる中身（冒頭の文・最初の画像・入っているもの）を取り出す。
// 本文は画像込みで数MBになることがあるので、版（updatedAt）ごとに1回だけ計算する。
import type { Note } from '@/lib/db';
import { parseHandwriting } from '@/lib/db';

export type Holds = 'diagram' | 'quiz' | 'table' | 'math' | 'code' | 'todo' | 'app';

export interface Digest {
  text: string;
  image?: string;
  holds: Holds[];
  ink?: { viewBox: string; paths: { d: string; color: string; width: number }[] };
}

const MARKS: [Holds, RegExp][] = [
  ['diagram', /data-type="(?:mermaid|chart|geometry|illust)/],
  ['quiz', /data-type="qa/],
  ['table', /<table/],
  ['math', /data-type="math-/],
  ['code', /<pre/],
  ['todo', /data-type="task/],
  ['app', /data-type="html-app/],
];

const cache = new Map<number, { at: number; d: Digest }>();

function inkOf(content: string): Digest['ink'] {
  const doc = parseHandwriting(content);
  if (!doc.strokes.length) return undefined;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  // 小さく見せるだけなので、画数と点を間引く
  const paths = doc.strokes.slice(0, 160).filter(st => st.points.length > 0).map(st => {
    const step = Math.max(1, Math.ceil(st.points.length / 24));
    const pts = st.points.filter((_, i) => i % step === 0 || i === st.points.length - 1);
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { d: 'M' + pts.map(p => `${Math.round(p.x)} ${Math.round(p.y)}`).join('L'), color: st.color, width: st.width };
  });
  if (!paths.length) return undefined;
  const w = Math.max(200, x1 - x0), h = Math.min(Math.max(120, y1 - y0), w * 1.1);
  return { viewBox: `${x0 - 20} ${y0 - 20} ${w + 40} ${h + 40}`, paths };
}

function plain(html: string): string {
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<div[^>]*data-type="(?:mermaid|chart|geometry|illust|handwriting|html-app)[^>]*>[\s\S]*?<\/div>/gi, ' ')
    .replace(/<\/(p|li|h[1-6]|div|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
    .slice(0, 160);
}

export function digestOf(n: Note): Digest {
  const hit = n.id != null ? cache.get(n.id) : undefined;
  if (hit?.at === n.updatedAt) return hit.d;
  const html = n.content || '';
  let d: Digest;
  if (n.type === 'handwriting') d = { text: '', holds: [], ink: inkOf(html) };
  else {
    const src = /<img[^>]*\ssrc="([^"]+)"/.exec(html)?.[1].replace(/&amp;/g, '&');
    d = { text: plain(html), image: src, holds: MARKS.filter(([, re]) => re.test(html)).map(([k]) => k) };
  }
  if (n.id != null) cache.set(n.id, { at: n.updatedAt, d });
  return d;
}

/** 2列に振り分けるための、おおよその高さ */
export function weightOf(n: Note): number {
  const d = digestOf(n);
  const lines = Math.min(5, d.text.split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 12)), 0));
  return 62 + (n.title.length > 10 ? 20 : 0) + (d.image || d.ink ? 98 : 0) + (d.text ? lines * 19 : 0) + (d.holds.length ? 26 : 0);
}
