// メモの表で使える、Excel のような計算式（lib/tableFormula.ts が表示に使う）。
//
//   =SUM(B2:B4)  =AVERAGE(B2:B9)  =B2*C2  =(B2+B3)/2  =ROUND(B5/3, 1)
//
// 列は A, B, C…、行は表のいちばん上（見出し行）を 1 として数える。
// 全角で打っても動くように NFKC で正規化する（＝ＳＵＭ（Ｂ２：Ｂ４）も可）。
// "500円" "1,200" "¥980" "15%" のような書き方も数として読む。
// 式として読めない「=」始まりの文字（例: "=重要="）はただの文字として扱う。
//
// Pure (no DOM / editor imports) so it can be unit-tested.

export type CellResult = { value: number; display: string; error?: undefined } | { value?: undefined; display: string; error: string };

/** Functions the formula language knows (anything else → #NAME?). */
export const SHEET_FUNCS = ['SUM', 'AVERAGE', 'AVG', 'MIN', 'MAX', 'COUNT', 'ROUND', 'ABS'] as const;

/** 0 → A, 25 → Z, 26 → AA */
export function colName(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
function colIndex(name: string): number {
  let n = 0;
  for (const ch of name) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function normalizeFormulaText(text: string): string {
  return text.normalize('NFKC').trim();
}
export function isFormula(text: string): boolean {
  return normalizeFormulaText(text).startsWith('=');
}

/** "1,200" / "¥980" / "500円" / "15%" / "-3.5" → number; anything else → null. */
export function parseNumber(text: string): number | null {
  let s = text.normalize('NFKC').trim();
  if (!s) return null;
  s = s.replace(/(\d),(?=\d{3}(\D|$))/g, '$1');
  const m = s.match(/^([¥$€£])?\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(%|[^\d\s.,+\-*/=()]{1,4})?$/i);
  if (!m) return null;
  const v = Number(m[2]);
  if (!Number.isFinite(v)) return null;
  return m[3] === '%' ? v / 100 : v;
}

export function formatNumber(v: number): string {
  const clean = Number(v.toPrecision(12)); // 0.1 + 0.2 → 0.3
  return clean.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

// ── tokenizer / parser ──
type Tok =
  | { t: 'num'; v: number }
  | { t: 'ref'; r: number; c: number }
  | { t: 'fn'; name: string }
  | { t: 'op'; v: string };

class Syntax extends Error {}
class FErr extends Error { constructor(public code: string) { super(code); } }

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    const num = src.slice(i).match(/^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?%?/i);
    if (num) {
      const raw = num[0];
      const v = Number(raw.replace('%', ''));
      out.push({ t: 'num', v: raw.endsWith('%') ? v / 100 : v });
      i += raw.length;
      continue;
    }
    const word = src.slice(i).match(/^\$?([A-Za-z]{1,3})\$?(\d{1,5})(?![A-Za-z0-9(])|^([A-Za-z][A-Za-z0-9.]*)(?=\s*\()/);
    if (word) {
      if (word[1]) out.push({ t: 'ref', c: colIndex(word[1].toUpperCase()), r: Number(word[2]) - 1 });
      else out.push({ t: 'fn', name: word[3].toUpperCase() });
      i += word[0].length;
      continue;
    }
    if ('+-*/^(),:;'.includes(ch)) { out.push({ t: 'op', v: ch === ';' ? ',' : ch }); i++; continue; }
    throw new Syntax(ch);
  }
  return out;
}

type Arg = number | number[] | null; // null = empty cell
interface Ctx { get(r: number, c: number): Arg | 'text' }

function parse(tokens: Tok[], ctx: Ctx): number {
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (v: string) => { const k = tokens[p]; return !!k && k.t === 'op' && k.v === v; };
  const expectOp = (v: string) => { if (!isOp(v)) throw new Syntax(v); p++; };

  const toNum = (a: Arg | 'text'): number => {
    if (a === 'text') throw new FErr('#VALUE!');
    if (a === null) return 0;
    if (Array.isArray(a)) throw new FErr('#VALUE!');
    return a;
  };

  // A cell or a range (only inside a function call).
  const refOrRange = (allowRange: boolean): Arg | 'text' => {
    const a = tokens[p++] as Extract<Tok, { t: 'ref' }>;
    if (isOp(':')) {
      if (!allowRange) throw new Syntax(':');
      p++;
      const b = tokens[p++];
      if (!b || b.t !== 'ref') throw new Syntax(':');
      const vals: number[] = [];
      for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) {
        for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) {
          const v = ctx.get(r, c);
          if (typeof v === 'number') vals.push(v); // text / empty are skipped, like Excel
        }
      }
      return vals;
    }
    return ctx.get(a.r, a.c);
  };

  const call = (name: string): number => {
    expectOp('(');
    const nums: number[] = [];
    let count = 0;
    const args: number[] = [];
    if (!isOp(')')) {
      for (;;) {
        const k = peek();
        if (k && k.t === 'ref') {
          const save = p;
          const v = refOrRange(true);
          if (Array.isArray(v) && (isOp(',') || isOp(')'))) { nums.push(...v); count += v.length; args.push(NaN); }
          else if (!Array.isArray(v) && (isOp(',') || isOp(')'))) {
            if (typeof v === 'number') { nums.push(v); count++; args.push(v); }
            else args.push(v === null ? 0 : NaN);
          } else { p = save; const v2 = expr(); nums.push(v2); count++; args.push(v2); }
        } else {
          const v = expr();
          nums.push(v); count++; args.push(v);
        }
        if (isOp(',')) { p++; continue; }
        break;
      }
    }
    expectOp(')');
    switch (name) {
      case 'SUM': return nums.reduce((s, v) => s + v, 0);
      case 'AVERAGE': case 'AVG':
        if (nums.length === 0) throw new FErr('#DIV/0!');
        return nums.reduce((s, v) => s + v, 0) / nums.length;
      case 'MIN': return nums.length ? Math.min(...nums) : 0;
      case 'MAX': return nums.length ? Math.max(...nums) : 0;
      case 'COUNT': return count;
      case 'ROUND': {
        const x = args[0], d = args.length > 1 ? args[1] : 0;
        if (!Number.isFinite(x) || !Number.isFinite(d)) throw new FErr('#VALUE!');
        const f = Math.pow(10, Math.trunc(d));
        return Math.round(x * f) / f;
      }
      case 'ABS': {
        if (!Number.isFinite(args[0])) throw new FErr('#VALUE!');
        return Math.abs(args[0]);
      }
      default: throw new FErr('#NAME?');
    }
  };

  const primary = (): number => {
    const k = peek();
    if (!k) throw new Syntax('end');
    if (k.t === 'num') { p++; return k.v; }
    if (k.t === 'ref') return toNum(refOrRange(false));
    if (k.t === 'fn') { p++; return call(k.name); } // unknown names → #NAME? after the args parse
    if (isOp('(')) { p++; const v = expr(); expectOp(')'); return v; }
    throw new Syntax('primary');
  };
  const unary = (): number => {
    if (isOp('-')) { p++; return -unary(); }
    if (isOp('+')) { p++; return unary(); }
    return primary();
  };
  const power = (): number => {
    let v = unary();
    while (isOp('^')) { p++; v = Math.pow(v, unary()); }
    return v;
  };
  const term = (): number => {
    let v = power();
    for (;;) {
      if (isOp('*')) { p++; v *= power(); }
      else if (isOp('/')) {
        p++;
        const d = power();
        if (d === 0) throw new FErr('#DIV/0!');
        v /= d;
      } else return v;
    }
  };
  const expr = (): number => {
    let v = term();
    for (;;) {
      if (isOp('+')) { p++; v += term(); }
      else if (isOp('-')) { p++; v -= term(); }
      else return v;
    }
  };

  const v = expr();
  if (p !== tokens.length) throw new Syntax('trailing');
  if (!Number.isFinite(v)) throw new FErr('#NUM!');
  return v;
}

/** Rows (0-based) a formula refers to; null when the text isn't a formula. */
export function formulaRows(text: string): number[] | null {
  const norm = normalizeFormulaText(text);
  if (!norm.startsWith('=')) return null;
  try {
    return tokenize(norm.slice(1)).flatMap(k => (k.t === 'ref' ? [k.r] : []));
  } catch {
    return null;
  }
}

// A cell reference that isn't part of a longer word (no lookbehind: older iOS Safari lacks it).
const REF_RE = /(^|[^A-Za-z0-9$])(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?![A-Za-z0-9(])/g;

/**
 * Move a formula's relative row references by `delta` rows, as Excel does when
 * a row with a formula is moved (B2*C2 → B4*C4). $-fixed rows ($B$2) stay.
 */
export function shiftFormulaRows(text: string, delta: number): string {
  const norm = normalizeFormulaText(text);
  if (!norm.startsWith('=') || delta === 0) return text;
  return norm.replace(REF_RE, (m, pre: string, d1: string, col: string, d2: string, row: string) =>
    d2 ? m : `${pre}${d1}${col}${d2}${Math.max(1, Number(row) + delta)}`);
}

// A reference or range (A1, $B$2, A1:C3) that isn't part of a longer word.
const REF_OR_RANGE_RE = /(^|[^A-Za-z0-9$])(\$?[A-Za-z]{1,3}\$?\d{1,5})(?::(\$?[A-Za-z]{1,3}\$?\d{1,5}))?(?![A-Za-z0-9(])/g;
const ONE_REF_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})$/;

/**
 * Rewrite a formula after a row/column was inserted (delta +1) or deleted
 * (delta -1) at 0-based index `at`, the way Excel does: references after it
 * move, ranges that span it grow/shrink. `selfIdx` is the formula cell's own
 * index on that axis after the change — a row inserted right under a range
 * and above the formula (a new item above the 合計 row) joins the range.
 */
export function adjustFormulaRefs(text: string, axis: 'row' | 'col', at: number, delta: 1 | -1, selfIdx: number): string {
  const norm = normalizeFormulaText(text);
  if (!norm.startsWith('=')) return text;
  const parse1 = (ref: string) => {
    const m = ref.match(ONE_REF_RE)!;
    return { d1: m[1], col: colIndex(m[2].toUpperCase()), d2: m[3], row: Number(m[4]) - 1 };
  };
  const show = (r: { d1: string; col: number; d2: string; row: number }) => `${r.d1}${colName(r.col)}${r.d2}${r.row + 1}`;
  const get = (r: { col: number; row: number }) => (axis === 'row' ? r.row : r.col);
  const set = (r: { col: number; row: number }, v: number) => { if (axis === 'row') r.row = Math.max(0, v); else r.col = Math.max(0, v); };
  const moveOne = (i: number) => (delta > 0 ? (i >= at ? i + 1 : i) : (i > at ? i - 1 : i));

  const out = norm.replace(REF_OR_RANGE_RE, (_m, pre: string, a: string, b?: string) => {
    const ra = parse1(a);
    if (!b) { set(ra, moveOne(get(ra))); return pre + show(ra); }
    const rb = parse1(b);
    let s = Math.min(get(ra), get(rb)), e = Math.max(get(ra), get(rb));
    if (delta > 0) {
      const grow = e === at - 1 && selfIdx > at; // new row/col just below the range, above this formula
      s = s >= at ? s + 1 : s;
      e = e >= at || grow ? e + 1 : e;
    } else {
      s = s > at ? s - 1 : s;
      e = e >= at ? e - 1 : e;
      if (e < s) e = s;
    }
    const first = get(ra) <= get(rb) ? ra : rb, last = first === ra ? rb : ra;
    set(first, s); set(last, e);
    return `${pre}${show(ra)}:${show(rb)}`;
  });
  return out;
}

/**
 * Evaluate every formula cell of a table given as rows of cell texts.
 * Returns results keyed "row,col" for the cells that are formulas (cells
 * whose text only looks like one — "=重要=" — are left out and stay text).
 */
export function evaluateSheet(grid: string[][]): Map<string, CellResult> {
  const out = new Map<string, CellResult>();
  const parsed = new Map<string, Tok[]>();
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const text = normalizeFormulaText(grid[r][c] ?? '');
      if (!text.startsWith('=')) continue;
      // Only cells whose text really is a formula count; "=重要=" stays text.
      // The grammar is probed with every cell reading as 0.
      try {
        const toks = tokenize(text.slice(1));
        try { parse(toks, { get: () => 0 }); } catch (e) { if (e instanceof Syntax) continue; }
        parsed.set(`${r},${c}`, toks);
      } catch { /* not a formula */ }
    }
  }

  const memo = new Map<string, number | FErr>();
  const visiting = new Set<string>();

  const valueAt = (r: number, c: number): Arg | 'text' => {
    if (r < 0 || c < 0 || r >= grid.length || c >= (grid[r]?.length ?? 0)) throw new FErr('#REF!');
    const key = `${r},${c}`;
    if (parsed.has(key)) {
      const v = evalCell(key);
      if (v instanceof FErr) throw v;
      return v;
    }
    const text = grid[r][c] ?? '';
    if (!text.trim()) return null;
    const n = parseNumber(text);
    return n === null ? 'text' : n;
  };

  const evalCell = (key: string): number | FErr => {
    const done = memo.get(key);
    if (done !== undefined) return done;
    if (visiting.has(key)) return new FErr('#CIRC!');
    visiting.add(key);
    let res: number | FErr;
    try {
      res = parse(parsed.get(key)!, { get: valueAt });
    } catch (e) {
      res = e instanceof FErr ? e : new FErr('#ERROR!');
    }
    visiting.delete(key);
    memo.set(key, res);
    return res;
  };

  for (const key of parsed.keys()) {
    const v = evalCell(key);
    out.set(key, v instanceof FErr ? { display: v.code, error: v.code } : { value: v, display: formatNumber(v) });
  }
  return out;
}
