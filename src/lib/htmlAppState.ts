// The saved data of the HTML blocks inside memos (lib/htmlApp.ts).
//
// Each block keeps what its page saved in its own `data-app-store` attribute:
// { key: [value, savedAt] }. A removed key stays as [null, savedAt] so the
// removal reaches other devices too. Because notes sync as whole records, two
// versions of a note are merged per key — the newer `savedAt` wins — so ticking
// 朝 on the phone and 昼 on the PC keeps both (same idea as the Q&A ✓ in
// lib/qaSync.ts, which calls overlayHtmlAppStores).
//
// Pure string/JSON code (no DOM), so it runs in the API routes too.

export type AppStore = Record<string, [value: unknown, savedAt: number]>;

/** Largest store one block may keep. Notes sync whole, so this must stay small. */
export const MAX_APP_STORE = 300_000;

export function decodeAttr(s: string): string {
  return s
    .replace(/&quot;/g, '"').replace(/&#34;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0')
    .replace(/&amp;/g, '&');
}

export function encodeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** JSON without a literal < > &, so regex tag strippers over note HTML never trip on it. */
export function safeJson(v: unknown): string {
  return JSON.stringify(v)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u00a0/g, '\\u00a0').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function parseAppCode(attr: string | null | undefined): string {
  if (!attr) return '';
  try {
    const v = JSON.parse(attr);
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}

/** Accepts anything (the page inside the block can send whatever it likes). */
export function cleanAppStore(v: unknown): AppStore {
  const entries: [string, [unknown, number]][] = [];
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, e] of Object.entries(v)) {
      if (Array.isArray(e) && e.length === 2 && Number.isFinite(e[1])) entries.push([k, [e[0] ?? null, e[1]]]);
    }
  }
  return Object.fromEntries(entries);
}

export function parseAppStore(attr: string | null | undefined): AppStore {
  if (!attr) return {};
  try {
    return cleanAppStore(JSON.parse(attr));
  } catch {
    return {};
  }
}

/** `mine` with every key that `other` saved later. Returns `mine` itself when nothing changes. */
export function mergeAppStores(mine: AppStore, other: AppStore): AppStore {
  const newer = Object.entries(other).filter(([k, e]) => !Object.hasOwn(mine, k) || e[1] > mine[k][1]);
  return newer.length ? Object.fromEntries([...Object.entries(mine), ...newer]) : mine;
}

export function newAppId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function htmlAppDiv(code: string, appId = newAppId()): string {
  return `<div data-type="html-app" data-app-id="${encodeAttr(appId)}" data-app-code="${encodeAttr(safeJson(code))}" data-app-store="{}"></div>`;
}

const TAG_RE = /<div(?:\s+[\w-]+="[^"]*")*\s*>/g;
const attrOf = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decodeAttr(m[1]) : '';
};
const isApp = (tag: string) => tag.includes('data-type="html-app"');

function collect(html: string): Map<string, AppStore> {
  const out = new Map<string, AppStore>();
  for (const [tag] of html.matchAll(TAG_RE)) {
    if (!isApp(tag)) continue;
    const id = attrOf(tag, 'data-app-id');
    if (id) out.set(id, mergeAppStores(out.get(id) ?? {}, parseAppStore(attrOf(tag, 'data-app-store'))));
  }
  return out;
}

/** `winnerHtml` with anything its HTML blocks saved more recently in `otherHtml`. */
export function overlayHtmlAppStores(winnerHtml: string, otherHtml: string | undefined | null): string {
  if (!winnerHtml?.includes('data-app-store') || !otherHtml?.includes('data-app-store')) return winnerHtml;
  const other = collect(otherHtml);
  if (other.size === 0) return winnerHtml;
  return winnerHtml.replace(TAG_RE, tag => {
    if (!isApp(tag)) return tag;
    const theirs = other.get(attrOf(tag, 'data-app-id'));
    if (!theirs) return tag;
    const mine = parseAppStore(attrOf(tag, 'data-app-store'));
    const merged = mergeAppStores(mine, theirs);
    if (merged === mine) return tag;
    return tag.replace(/(\sdata-app-store=")[^"]*"/, (_m, head: string) => `${head}${encodeAttr(safeJson(merged))}"`);
  });
}

/**
 * For when Lily rewrites a memo: keep the records of the blocks it already had.
 * Blocks are matched by id; if the id got lost but there is exactly one block
 * on each side, they are taken to be the same one.
 */
export function carryHtmlAppStores(newHtml: string, oldHtml: string | undefined | null): string {
  if (!oldHtml?.includes('data-app-store') || !newHtml.includes('data-app-store')) return newHtml;
  const oldIds = [...collect(oldHtml).keys()];
  const newIds = [...collect(newHtml).keys()];
  const html = oldIds.length === 1 && newIds.length === 1 && oldIds[0] !== newIds[0]
    ? newHtml.replace(`data-app-id="${encodeAttr(newIds[0])}"`, () => `data-app-id="${encodeAttr(oldIds[0])}"`)
    : newHtml;
  return overlayHtmlAppStores(html, oldHtml);
}
