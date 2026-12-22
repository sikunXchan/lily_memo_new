// Converts a note's stored HTML into readable plain text for the AI.
// Unlike a naive tag-strip, this also surfaces the *content* of the
// special atom blocks (Mermaid / Chart / Q&A) which live in element
// attributes — so Lily can actually read diagrams, graphs and quizzes
// that already exist inside a memo.

import { parseAppCode, parseAppStore } from './htmlAppState';

function fallbackStrip(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// excludeChecked: drop Q&A pairs and task items the user has already ticked
// (used by sikun's quiz so it only asks about what is still unlearned).
// withAppCode: include the source of HTML blocks (for Lily, who can rewrite them);
// otherwise only their visible text and saved records are given.
export function noteHtmlToText(html: string, excludeChecked = false, withAppCode = false): string {
  if (!html) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return fallbackStrip(html);
  }

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return fallbackStrip(html);
  }

  if (excludeChecked) {
    doc.querySelectorAll('li[data-type="taskItem"][data-checked="true"]').forEach(el => el.remove());
  }

  doc.querySelectorAll('div[data-type="mermaid"]').forEach(el => {
    const code = el.getAttribute('content') || '';
    el.replaceWith(doc.createTextNode(`\n[Mermaid図]\n${code}\n`));
  });

  doc.querySelectorAll('div[data-type="chart"]').forEach(el => {
    const code = el.getAttribute('code') || '';
    const type = el.getAttribute('type') || 'グラフ';
    el.replaceWith(doc.createTextNode(`\n[グラフ (${type})]\n${code}\n`));
  });

  doc.querySelectorAll('div[data-type="geometry"]').forEach(el => {
    const code = el.getAttribute('data-code') || '';
    el.replaceWith(doc.createTextNode(`\n[幾何の図 (JSON)]\n${code}\n`));
  });

  // イラスト図解: AI には JSON 丸ごとより「何が何にどうつながるか」の方が読みやすい
  doc.querySelectorAll('div[data-type="illust"]').forEach(el => {
    let text = '';
    try {
      const spec = JSON.parse(el.getAttribute('data-code') || '{}') as {
        title?: string;
        nodes?: { id?: string; label?: string; sublabel?: string }[];
        edges?: { from?: string; to?: string; label?: string }[];
      };
      const name = new Map((spec.nodes ?? []).map(n => [n.id, n.label || n.id || '']));
      const nodes = (spec.nodes ?? []).map(n => `${n.label ?? ''}${n.sublabel ? `（${n.sublabel}）` : ''}`).join('、');
      const edges = (spec.edges ?? []).map(e => `${name.get(e.from) ?? e.from} → ${name.get(e.to) ?? e.to}${e.label ? `：${e.label}` : ''}`).join('\n');
      text = `${spec.title ?? ''}\n登場するもの: ${nodes}\n${edges}`;
    } catch { /* unreadable spec */ }
    el.replaceWith(doc.createTextNode(`\n[イラスト図解]\n${text}\n`));
  });

  doc.querySelectorAll('div[data-type="html-app"]').forEach(el => {
    const code = parseAppCode(el.getAttribute('data-app-code'));
    const records = Object.entries(parseAppStore(el.getAttribute('data-app-store')))
      .filter(([, [v]]) => v !== null)
      .map(([k, [v]]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join('\n');
    let shown: string;
    if (withAppCode) {
      shown = `~~~htmlapp id=${el.getAttribute('data-app-id') || ''}\n${code}\n~~~`;
    } else {
      const page = new DOMParser().parseFromString(code, 'text/html');
      page.querySelectorAll('script, style').forEach(s => s.remove());
      shown = (page.body.textContent || '').trim();
    }
    el.replaceWith(doc.createTextNode(`\n[HTMLブロック]\n${shown}\n${records ? `[保存された記録]\n${records}\n` : ''}`));
  });

  doc.querySelectorAll('div[data-type="qa"]').forEach(el => {
    let pairs: { q: string; a: string; checked?: boolean }[] = [];
    try {
      pairs = JSON.parse(el.getAttribute('data-pairs') || '[]');
    } catch {
      pairs = [];
    }
    if (!Array.isArray(pairs)) pairs = [];
    if (excludeChecked) pairs = pairs.filter(p => p && !p.checked);
    if (pairs.length === 0) { el.remove(); return; }
    const txt = pairs
      .map((p, i) => `Q${i + 1}: ${p.q} [${p.checked ? '✓ 済' : '未'}]\nA${i + 1}: ${p.a}`)
      .join('\n');
    el.replaceWith(doc.createTextNode(`\n[Q&A 問題集]\n${txt}\n`));
  });

  const text = doc.body.textContent || '';
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
