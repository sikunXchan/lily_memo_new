// メモの表を Excel のように使うための TipTap 拡張（計算は lib/sheetFormula.ts）。
//
//   - "=SUM(B2:B4)" のような式のセルは、カーソルがそのセルに無いときは計算結果を
//     表示する（本文には式のまま保存される）。カーソルを入れると式に戻り、右下に
//     結果のプレビューが出る。閲覧モードでは常に結果。
//   - 編集中にカーソルがある表には、上に列の記号（A, B, C…）を出す。
//   - 書式バーの「計算」「並べ替え」から使うヘルパー: cellRefAt / insertTableFormula /
//     sortTableByColumn。
//
// 表示はすべて Decoration（DOM の見た目だけ）。保存される HTML は変えない。

import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { TableMap } from '@tiptap/pm/tables';
import type { Node as PMNode } from '@tiptap/pm/model';
import { evaluateSheet, colName, parseNumber, formulaRows, shiftFormulaRows, adjustFormulaRefs, type CellResult } from './sheetFormula';

interface CellInfo { pos: number; node: PMNode; row: number; col: number; text: string }
interface TableInfo { pos: number; node: PMNode; cells: CellInfo[]; results: Map<string, CellResult> }

/** Cells of a table with their grid row/column (merged cells: top-left slot). */
function tableCells(table: PMNode, tablePos: number): { cells: CellInfo[]; grid: string[][] } {
  const map = TableMap.get(table);
  const cells: CellInfo[] = [];
  const grid: string[][] = Array.from({ length: map.height }, () => new Array<string>(map.width).fill(''));
  const seen = new Set<number>();
  for (let r = 0; r < map.height; r++) {
    for (let c = 0; c < map.width; c++) {
      const off = map.map[r * map.width + c];
      if (seen.has(off)) continue;
      seen.add(off);
      const node = table.nodeAt(off);
      if (!node) continue;
      const text = node.textContent;
      grid[r][c] = text;
      cells.push({ pos: tablePos + 1 + off, node, row: r, col: c, text });
    }
  }
  return { cells, grid };
}

function scanTables(doc: PMNode): TableInfo[] {
  const out: TableInfo[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return true;
    const { cells, grid } = tableCells(node, pos);
    const hasFormula = cells.some(c => c.text.includes('=') || c.text.includes('＝'));
    out.push({ pos, node, cells, results: hasFormula ? evaluateSheet(grid) : new Map() });
    return false;
  });
  return out;
}

const key = new PluginKey<TableInfo[]>('tableFormula');

export const TableFormulaExtension = Extension.create({
  name: 'tableFormula',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin<TableInfo[]>({
        key,
        state: {
          init: (_cfg, state) => scanTables(state.doc),
          apply: (tr, prev) => (tr.docChanged ? scanTables(tr.doc) : prev),
        },
        props: {
          decorations(state) {
            const tables = key.getState(state) ?? [];
            if (tables.length === 0) return DecorationSet.empty;
            const editable = editor.isEditable;
            const { from, to } = state.selection;
            const decos: Decoration[] = [];
            for (const tb of tables) {
              const inTable = editable && from > tb.pos && to < tb.pos + tb.node.nodeSize;
              for (const cell of tb.cells) {
                const attrs: Record<string, string> = {};
                const cls: string[] = [];
                const res = tb.results.get(`${cell.row},${cell.col}`);
                if (res) {
                  const caretHere = editable && from >= cell.pos && to <= cell.pos + cell.node.nodeSize;
                  if (caretHere) { cls.push('tf-editing'); attrs['data-tf-preview'] = `= ${res.display}`; }
                  else { cls.push('tf-show'); attrs['data-tf'] = res.display; }
                  if (res.error) cls.push('tf-err');
                }
                if (inTable && cell.row === 0) attrs['data-col'] = colName(cell.col);
                if (cls.length) attrs.class = cls.join(' ');
                if (Object.keys(attrs).length) decos.push(Decoration.node(cell.pos, cell.pos + cell.node.nodeSize, attrs));
              }
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

// ── helpers for the toolbar ──

export interface CellAt {
  ref: string;          // "B3"
  row: number;
  col: number;
  table: PMNode;
  tablePos: number;
  cellPos: number;
  cell: PMNode;
}

/** The table cell holding the caret, with its spreadsheet address. */
export function cellRefAt(state: EditorState): CellAt | null {
  const $from = state.selection.$from;
  for (let d = $from.depth; d > 2; d--) {
    const role = $from.node(d).type.spec.tableRole;
    if (role !== 'cell' && role !== 'header_cell') continue;
    const table = $from.node(d - 2);
    if (table.type.spec.tableRole !== 'table') return null;
    const tablePos = $from.before(d - 2);
    const cellPos = $from.before(d);
    const rect = TableMap.get(table).findCell(cellPos - tablePos - 1);
    return {
      ref: `${colName(rect.left)}${rect.top + 1}`,
      row: rect.top, col: rect.left,
      table, tablePos, cellPos, cell: $from.node(d),
    };
  }
  return null;
}

export type SheetFn = 'SUM' | 'AVERAGE' | 'MAX' | 'MIN' | 'COUNT';

/**
 * Like Excel's AutoSum: put =FN(range) in the current cell, where range is the
 * run of numbers directly above it (or, failing that, directly to its left).
 * With no numbers nearby the caret lands inside the empty parentheses.
 */
export function insertTableFormula(editor: Editor, fn: SheetFn): boolean {
  const at = cellRefAt(editor.state);
  if (!at) return false;
  const { grid } = tableCells(at.table, at.tablePos);
  const results = evaluateSheet(grid);
  const numeric = (r: number, c: number) => {
    const res = results.get(`${r},${c}`);
    if (res) return !res.error;
    return parseNumber(grid[r]?.[c] ?? '') !== null;
  };
  let range = '';
  let top = at.row - 1;
  while (top >= 0 && numeric(top, at.col)) top--;
  if (top < at.row - 1) {
    range = `${colName(at.col)}${top + 2}:${colName(at.col)}${at.row}`;
  } else {
    let left = at.col - 1;
    while (left >= 0 && numeric(at.row, left)) left--;
    if (left < at.col - 1) range = `${colName(left + 1)}${at.row + 1}:${colName(at.col - 1)}${at.row + 1}`;
  }
  const formula = `=${fn}(${range})`;
  const { schema } = editor.state;
  const start = at.cellPos + 1;
  const end = at.cellPos + at.cell.nodeSize - 1;
  const tr = editor.state.tr.replaceWith(start, end, schema.nodes.paragraph.create(null, schema.text(formula)));
  // caret: end of the text, or between the parentheses when there is no range
  const caret = start + 1 + formula.length - (range ? 0 : 1);
  tr.setSelection(TextSelection.create(tr.doc, caret));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

/** False when the table has merged cells (rows can't be reordered safely). */
export function canSortTable(state: EditorState): boolean {
  const at = cellRefAt(state);
  if (!at) return false;
  let merged = false;
  at.table.descendants(n => {
    if ((n.attrs.colspan ?? 1) > 1 || (n.attrs.rowspan ?? 1) > 1) merged = true;
    return !merged;
  });
  return !merged;
}

/**
 * Sort the table's rows by the caret's column, like Excel's sort:
 *   - header rows (all 見出し cells) stay on top
 *   - rows whose formulas look at OTHER rows (a 合計 row: =SUM(D2:D4)) stay put
 *   - the other rows move, and formulas that only look at their own row
 *     (=B2*C2) are rewritten for the row they land on
 * Numbers sort as numbers (formula cells by their result), before text;
 * empty cells go last in both directions.
 */
export function sortTableByColumn(editor: Editor, dir: 'asc' | 'desc'): boolean {
  const state = editor.state;
  if (!canSortTable(state)) return false;
  const at = cellRefAt(state)!;
  const { grid } = tableCells(at.table, at.tablePos);
  const results = evaluateSheet(grid);
  const rows: PMNode[] = [];
  at.table.forEach(r => rows.push(r));

  const isHeaderRow = (r: PMNode) => {
    let all = r.childCount > 0;
    r.forEach(c => { if (c.type.spec.tableRole !== 'header_cell') all = false; });
    return all;
  };
  let head = 0;
  while (head < rows.length && isHeaderRow(rows[head])) head++;
  const fixed = (i: number) => {
    let f = false;
    rows[i].forEach(c => {
      const refs = formulaRows(c.textContent);
      if (refs && refs.some(r => r !== i)) f = true;
    });
    return f;
  };

  const slots: number[] = [];
  for (let i = head; i < rows.length; i++) if (!fixed(i)) slots.push(i);
  const keyOf = (i: number): { n: number | null; s: string } => {
    const res = results.get(`${i},${at.col}`);
    if (res) return { n: res.error ? null : res.value!, s: res.display };
    const s = (grid[i]?.[at.col] ?? '').trim();
    return { n: parseNumber(s), s };
  };
  const cmp = (a: number, b: number) => {
    const ka = keyOf(a), kb = keyOf(b);
    if (!ka.s || !kb.s) return !ka.s && !kb.s ? 0 : !ka.s ? 1 : -1;
    let d: number;
    if (ka.n !== null && kb.n !== null) d = ka.n - kb.n;
    else if (ka.n !== null) d = -1;
    else if (kb.n !== null) d = 1;
    else d = ka.s.localeCompare(kb.s, 'ja');
    return dir === 'asc' ? d : -d;
  };
  const order = [...slots].sort(cmp);
  if (order.every((from, k) => from === slots[k])) return true;

  const { schema } = state;
  const moved = (from: number, to: number): PMNode => {
    if (from === to) return rows[from];
    const cells: PMNode[] = [];
    rows[from].forEach(c => {
      const text = c.textContent;
      if (formulaRows(text) === null) { cells.push(c); return; }
      cells.push(c.type.create(c.attrs, schema.nodes.paragraph.create(null, schema.text(shiftFormulaRows(text, to - from))), c.marks));
    });
    return rows[from].type.create(rows[from].attrs, cells, rows[from].marks);
  };
  const next = rows.slice();
  slots.forEach((to, k) => { next[to] = moved(order[k], to); });

  const newTable = at.table.type.create(at.table.attrs, next, at.table.marks);
  const tr = state.tr.replaceWith(at.tablePos, at.tablePos + at.table.nodeSize, newTable);
  // keep the caret in the same column, on the top row
  const map = TableMap.get(newTable);
  const cellOff = map.map[at.col] ?? map.map[0];
  try { tr.setSelection(TextSelection.near(tr.doc.resolve(at.tablePos + 1 + cellOff + 1))); } catch { /* default */ }
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

export type TableAction = 'addRowBefore' | 'addRowAfter' | 'deleteRow' | 'addColumnBefore' | 'addColumnAfter' | 'deleteColumn';

/**
 * Add/delete a row or column, then fix the table's formulas like Excel does
 * (references after it move, ranges spanning it grow/shrink, a row added
 * just above a 合計 row joins its range). Returns false if nothing happened.
 */
export function changeTableStructure(editor: Editor, action: TableAction): boolean {
  const before = cellRefAt(editor.state);
  if (!before) return false;
  const axis: 'row' | 'col' = action.includes('Row') ? 'row' : 'col';
  const idx = axis === 'row' ? before.row : before.col;
  const at = action.endsWith('After') ? idx + 1 : idx;
  const delta: 1 | -1 = action.startsWith('delete') ? -1 : 1;
  const hadFormula = (() => {
    let f = false;
    before.table.descendants(n => { if (n.isTextblock && formulaRows(n.textContent) !== null) f = true; return !f; });
    return f;
  })();

  if (!editor.chain().focus()[action]().run()) return false;
  if (!hadFormula) return true;

  const table = editor.state.doc.nodeAt(before.tablePos);
  if (!table || table.type.spec.tableRole !== 'table') return true;
  const { cells } = tableCells(table, before.tablePos);
  const { schema } = editor.state;
  const tr = editor.state.tr;
  // back to front so earlier positions stay valid
  for (const c of [...cells].reverse()) {
    if (formulaRows(c.text) === null) continue;
    const next = adjustFormulaRefs(c.text, axis, at, delta, axis === 'row' ? c.row : c.col);
    if (next === c.text) continue;
    tr.replaceWith(c.pos + 1, c.pos + c.node.nodeSize - 1, schema.nodes.paragraph.create(null, schema.text(next)));
  }
  if (tr.docChanged) editor.view.dispatch(tr);
  return true;
}
