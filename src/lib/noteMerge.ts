// Three-way merge of a memo's body, used when an edit from another device
// lands while the memo is open in this device's editor.
//
//   base   = the body this editor last loaded/saved (what the DB had)
//   mine   = the editor's current body (may hold unsaved local typing)
//   theirs = the body that just arrived in the DB from sync
//
// Works on the document's top-level blocks (paragraphs, headings, lists,
// Q&A blocks…), diff3-style: blocks only one side changed take that side's
// version, so typing here never wipes what was written on the other device and
// vice versa. When both sides changed the same stretch of blocks differently,
// both versions are kept (mine first) — nothing is silently dropped.
//
// Q&A blocks compare without their ✓ state, and the ✓ of every question is
// then taken from whichever side toggled it last (see lib/qaSync.ts), so ticks
// made on two devices combine instead of conflicting.
//
// Pure (no DOM / editor imports) so it can be unit-tested.

import { mergeAppStores, type AppStore } from './htmlAppState';

export interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  [k: string]: unknown;
}

type Pair = { q?: unknown; checked?: unknown; checkedAt?: unknown; [k: string]: unknown };

function stripChecks(node: JsonNode): JsonNode {
  // HTML blocks: what their page saved is merged per key below, like the ✓.
  if (node.type === 'htmlApp') return { ...node, attrs: { ...node.attrs, store: null } };
  if (node.type !== 'qa' || !Array.isArray(node.attrs?.pairs)) return node;
  const pairs = (node.attrs!.pairs as Pair[]).map(p => {
    if (!p || typeof p !== 'object') return p;
    const { checked: _c, checkedAt: _t, ...rest } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
    return rest;
  });
  return { ...node, attrs: { ...node.attrs, pairs } };
}

const keyOf = (n: JsonNode) => JSON.stringify(stripChecks(n));

/** Longest common subsequence as index pairs [ai, bi], ascending. */
function lcs(a: string[], b: string[]): Array<[number, number]> | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const n = endA - start, m = endB - start;
  if (n * m > 4_000_000) return null; // huge rewrite — caller falls back
  const out: Array<[number, number]> = [];
  for (let i = 0; i < start; i++) out.push([i, i]);
  if (n > 0 && m > 0) {
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = a[start + i] === b[start + j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) { out.push([start + i, start + j]); i++; j++; }
      else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
      else j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) out.push([endA + k, endB + k]);
  return out;
}

const sameKeys = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);

export interface MergeResult {
  blocks: JsonNode[];
  /** for each block of `mine`, its index in `blocks` (-1 if it was replaced) */
  mineIndex: number[];
  /** true when both sides changed the same blocks (both versions were kept) */
  conflicted: boolean;
}

export function mergeBlocks(base: JsonNode[], mine: JsonNode[], theirs: JsonNode[]): MergeResult {
  const kb = base.map(keyOf), km = mine.map(keyOf), kt = theirs.map(keyOf);
  const mineIndex = new Array<number>(mine.length).fill(-1);

  const bm = lcs(kb, km), bt = lcs(kb, kt);
  if (!bm || !bt) {
    // Too big to diff: if this device changed nothing take theirs, else keep mine.
    if (sameKeys(kb, km)) return { blocks: withMergedChecks(theirs, mine, theirs), mineIndex, conflicted: false };
    mine.forEach((_, i) => { mineIndex[i] = i; });
    return { blocks: withMergedChecks(mine, mine, theirs), mineIndex, conflicted: !sameKeys(kb, kt) };
  }
  const mOf = new Array<number>(kb.length).fill(-1);
  const tOf = new Array<number>(kb.length).fill(-1);
  for (const [b, m] of bm) mOf[b] = m;
  for (const [b, t] of bt) tOf[b] = t;

  const out: JsonNode[] = [];
  let conflicted = false;
  const pushMine = (from: number, to: number) => {
    for (let x = from; x < to; x++) { mineIndex[x] = out.length; out.push(mine[x]); }
  };
  const pushTheirs = (from: number, to: number) => {
    for (let x = from; x < to; x++) out.push(theirs[x]);
  };

  let i = 0, j = 0, k = 0;
  while (true) {
    let s = i;
    while (s < kb.length && (mOf[s] < j || tOf[s] < k)) s++;
    const ms = s < kb.length ? mOf[s] : km.length;
    const ts = s < kb.length ? tOf[s] : kt.length;

    const cb = kb.slice(i, s), cm = km.slice(j, ms), ct = kt.slice(k, ts);
    if (cb.length || cm.length || ct.length) {
      if (sameKeys(cm, cb)) pushTheirs(k, ts);           // only theirs changed
      else if (sameKeys(ct, cb)) pushMine(j, ms);         // only mine changed
      else if (sameKeys(cm, ct)) pushMine(j, ms);         // both made the same change
      else if (cb.length === cm.length && cb.length === ct.length) {
        // Same number of blocks on all sides = edits in place (e.g. typing in
        // a table here while the paragraph next to it was edited there). Merge
        // block by block so neighbouring edits don't turn into a duplicate.
        for (let x = 0; x < cb.length; x++) {
          const b = cb[x], m = cm[x], tk = ct[x];
          if (m === b) out.push(theirs[k + x]);
          else if (tk === b || m === tk) { mineIndex[j + x] = out.length; out.push(mine[j + x]); }
          else { conflicted = true; mineIndex[j + x] = out.length; out.push(mine[j + x]); out.push(theirs[k + x]); }
        }
      }
      else {                                              // both changed: keep both
        conflicted = true;
        pushMine(j, ms);
        const mineSet = new Set(cm);
        for (let x = k; x < ts; x++) if (!mineSet.has(kt[x])) out.push(theirs[x]);
      }
    }
    if (s >= kb.length) break;
    mineIndex[ms] = out.length;
    out.push(mine[ms]); // unchanged on both sides (✓ merged below)
    i = s + 1; j = ms + 1; k = ts + 1;
  }
  return { blocks: withMergedChecks(out, mine, theirs), mineIndex, conflicted };
}

// ── Q&A ✓: newest toggle per question wins, across both sides ──────────────

function questionKeyer() {
  const seen = new Map<string, number>();
  return (q: unknown) => {
    const t = typeof q === 'string' ? q.trim() : '';
    const n = seen.get(t) ?? 0;
    seen.set(t, n + 1);
    return `${t}\u0000${n}`;
  };
}

function collectChecks(blocks: JsonNode[], into: Map<string, { checked: boolean; checkedAt: number }>) {
  const key = questionKeyer();
  for (const b of blocks) {
    if (b.type !== 'qa' || !Array.isArray(b.attrs?.pairs)) continue;
    for (const p of b.attrs!.pairs as Pair[]) {
      if (!p || typeof p !== 'object') continue;
      const k = key(p.q);
      const at = Number(p.checkedAt) || 0;
      const cur = into.get(k);
      if (!cur || at > cur.checkedAt) into.set(k, { checked: !!p.checked, checkedAt: at });
    }
  }
}

function withMergedChecks(blocks: JsonNode[], mine: JsonNode[], theirs: JsonNode[]): JsonNode[] {
  return withMergedStores(withMergedPairs(blocks, mine, theirs), [...mine, ...theirs]);
}

function withMergedStores(blocks: JsonNode[], sources: JsonNode[]): JsonNode[] {
  return blocks.map(b => {
    if (b.type !== 'htmlApp' || !b.attrs?.appId) return b;
    const store = sources
      .filter(s => s.type === 'htmlApp' && s.attrs?.appId === b.attrs!.appId)
      .reduce((acc, s) => mergeAppStores(acc, s.attrs!.store as AppStore), b.attrs.store as AppStore);
    return store === b.attrs.store ? b : { ...b, attrs: { ...b.attrs, store } };
  });
}

function withMergedPairs(blocks: JsonNode[], mine: JsonNode[], theirs: JsonNode[]): JsonNode[] {
  if (!blocks.some(b => b.type === 'qa')) return blocks;
  const newest = new Map<string, { checked: boolean; checkedAt: number }>();
  collectChecks(mine, newest);
  collectChecks(theirs, newest);
  const key = questionKeyer();
  return blocks.map(b => {
    if (b.type !== 'qa' || !Array.isArray(b.attrs?.pairs)) return b;
    let changed = false;
    const pairs = (b.attrs!.pairs as Pair[]).map(p => {
      if (!p || typeof p !== 'object') return p;
      const n = newest.get(key(p.q));
      if (!n || n.checkedAt <= (Number(p.checkedAt) || 0)) return p;
      changed = true;
      return { ...p, checked: n.checked, checkedAt: n.checkedAt };
    });
    return changed ? { ...b, attrs: { ...b.attrs, pairs } } : b;
  });
}
