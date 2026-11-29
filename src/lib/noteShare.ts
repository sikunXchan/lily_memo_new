// メモ単位の共有（クライアント側）。
//
// 「自動同期」（lib/liveSync.ts）は自分の端末どうしで全データを揃えるもの。
// こちらは1つのメモだけを、リンクを渡した相手と一緒に編集するためのもの:
//   - 共有を始めると、そのメモに推測できない shareId が付き、/api/share に置かれる
//   - リンク（?share=<id>）を開いた人のメモ一覧に、同じ shareId のメモが追加される
//   - どちらかが書き換えると数秒で相手にも反映（共有中のメモだけを定期確認）
// 競合は「新しい方が勝つ」＋ Q&A の ✓ は問題ごとにマージ（qaSync）。開いている
// メモは NoteEditor の 3-way マージで画面に取り込まれる。
// shareId はメモの項目なので自動同期で自分の他の端末にも伝わり、そこでも共有が続く。

import { db, newSyncId, type Note } from './db';
import { overlayQaChecks } from './qaSync';

const PUSH_DEBOUNCE_MS = 4_000;
const POLL_MS = 20_000;
const TS_KEY = 'lily_share_ts'; // { [shareId]: last server ts seen on this device }

interface SharedNote { title: string; content: string; updatedAt: number; type?: string }

// ── per-device "last seen" timestamps ──
function loadTs(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(TS_KEY) || '{}'); } catch { return {}; }
}
function saveTs(id: string, ts: number) {
  const all = loadTs();
  if ((all[id] ?? 0) >= ts) return;
  all[id] = ts;
  try { localStorage.setItem(TS_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}

function newShareId(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function shareUrl(shareId: string): string {
  return `${window.location.origin}/?share=${encodeURIComponent(shareId)}`;
}

/** Accepts a full share link or the bare id. */
export function parseShareInput(input: string): string | null {
  const v = input.trim();
  const m = v.match(/[?&]share=([A-Za-z0-9_-]{16,48})/) ?? v.match(/^([A-Za-z0-9_-]{16,48})$/);
  return m ? m[1] : null;
}

/** A failed push, with the server's HTTP status and reason (for the share sheet). */
export class ShareError extends Error {
  constructor(public status: number, public detail: string) {
    super(`share push failed: ${status} ${detail}`);
  }
}

// ── network ──
async function pushNote(n: Note): Promise<void> {
  if (!n.shareId || n.deletedAt || n.type === 'handwriting') return;
  const res = await fetch('/api/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: n.shareId, note: { title: n.title, content: n.content, updatedAt: n.updatedAt, type: n.type ?? 'text' } }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string; detail?: string };
    throw new ShareError(res.status, body.detail || body.error || '');
  }
  const out = await res.json() as { ts?: number; upToDate?: boolean };
  if (out.upToDate && typeof out.ts === 'number') saveTs(n.shareId, out.ts);
  else void poll(); // the server holds something newer (the other person edited)
}

async function fetchShared(ids: string[], since: number[]): Promise<{ items: { id: string; ts: number; note: SharedNote }[]; missing: string[] }> {
  const q = `ids=${ids.map(encodeURIComponent).join(',')}&since=${since.join(',')}`;
  const res = await fetch(`/api/share?${q}`);
  if (!res.ok) throw new Error(`share poll failed: ${res.status}`);
  return res.json();
}

// ── apply what came from the server ──
let applyingRemote = false;

async function applyRemote(shareId: string, remote: SharedNote, ts: number) {
  applyingRemote = true;
  try {
    // One transaction: an editor save landing between the read and the write
    // must not be overwritten with the version read a moment earlier.
    await db.transaction('rw', db.notes, async () => {
      const locals = await db.notes.filter(n => n.shareId === shareId && !n.deletedAt).toArray();
      for (const local of locals) {
        if (remote.updatedAt > (local.updatedAt ?? 0)) {
          // Theirs is newer — take it, keeping any ✓ toggled here more recently.
          await db.notes.update(local.id!, {
            title: remote.title,
            content: overlayQaChecks(remote.content, local.content),
            updatedAt: remote.updatedAt,
          });
        } else {
          const content = overlayQaChecks(local.content ?? '', remote.content);
          if (content !== local.content) await db.notes.update(local.id!, { content });
        }
      }
    });
  } finally {
    applyingRemote = false;
  }
  saveTs(shareId, ts);
}

let polling = false;
async function poll() {
  if (polling || typeof document === 'undefined') return;
  polling = true;
  try {
    const shared = await db.notes.filter(n => !!n.shareId && !n.deletedAt).toArray();
    const ids = [...new Set(shared.map(n => n.shareId!))];
    if (ids.length === 0) return;
    const seen = loadTs();
    const { items } = await fetchShared(ids, ids.map(id => seen[id] ?? 0));
    for (const it of items) await applyRemote(it.id, it.note, it.ts);
  } catch { /* offline — try again next tick */ } finally {
    polling = false;
  }
}

// ── local edits → push (debounced per share) ──
const pending = new Map<string, ReturnType<typeof setTimeout>>();
function schedulePush(shareId: string) {
  const old = pending.get(shareId);
  if (old) clearTimeout(old);
  pending.set(shareId, setTimeout(() => {
    pending.delete(shareId);
    void (async () => {
      const n = await db.notes.filter(x => x.shareId === shareId && !x.deletedAt).first();
      if (n) await pushNote(n).catch(() => schedulePush(shareId));
    })();
  }, PUSH_DEBOUNCE_MS));
}
function flushPushes() {
  for (const [id, timer] of pending) { clearTimeout(timer); pending.delete(id); void db.notes.filter(x => x.shareId === id && !x.deletedAt).first().then(n => n && pushNote(n).catch(() => {})); }
}

let started = false;
/** Start background sharing (idempotent). Call once on app start. */
export function initNoteShare() {
  if (started || typeof window === 'undefined') return;
  started = true;
  const onWrite = (shareId?: string, deleted?: boolean) => {
    if (!applyingRemote && shareId && !deleted) schedulePush(shareId);
  };
  // These hooks run inside every note write: they must never throw, or the
  // write itself fails. (On iPhone the hook was once handed a non-object and
  // `'shareId' in mods` threw — deleting a memo failed with that TypeError.)
  db.notes.hook('creating', (_pk, obj) => {
    try { onWrite(obj?.shareId, !!obj?.deletedAt); } catch { /* never block the write */ }
  });
  db.notes.hook('updating', (mods, _pk, obj) => {
    try {
      const m = (mods && typeof mods === 'object' ? mods : {}) as Partial<Note>;
      const shareId = Object.prototype.hasOwnProperty.call(m, 'shareId') ? m.shareId : obj?.shareId;
      onWrite(shareId, !!(m.deletedAt ?? obj?.deletedAt));
    } catch { /* never block the write */ }
    return undefined;
  });
  setInterval(() => { if (document.visibilityState === 'visible') void poll(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void poll();
    else flushPushes();
  });
  window.addEventListener('pagehide', flushPushes);
  void poll();
}

/** Start sharing a note; returns its share link. */
export async function startSharing(noteId: number): Promise<string> {
  const n = await db.notes.get(noteId);
  if (!n) throw new Error('note not found');
  const shareId = n.shareId || newShareId();
  // Upload first: the memo is only marked as shared once the server has it
  // (a failed upload used to leave a link that led nowhere).
  await pushNote({ ...n, shareId });
  if (n.shareId !== shareId) {
    // updatedAt moves so the share id also reaches this user's other devices.
    applyingRemote = true; // already uploaded — don't schedule another push
    try { await db.notes.update(noteId, { shareId, updatedAt: Date.now() }); } finally { applyingRemote = false; }
  }
  return shareUrl(shareId);
}

/** Stop sharing on this side. The other person keeps their copy. */
export async function stopSharing(noteId: number): Promise<void> {
  // '' (not undefined) so the change also reaches this user's other devices via
  // live sync, which only overwrites fields that are present.
  await db.notes.update(noteId, { shareId: '', updatedAt: Date.now() });
}

/**
 * Open a shared note from a link/id: returns the local note id (adds the note
 * to this device's list the first time). Throws if the share no longer exists.
 */
export async function joinShare(shareId: string): Promise<number> {
  const existing = await db.notes.filter(n => n.shareId === shareId && !n.deletedAt).first();
  const { items, missing } = await fetchShared([shareId], [0]);
  const it = items[0];
  if (existing) {
    if (it) await applyRemote(shareId, it.note, it.ts);
    return existing.id!;
  }
  if (!it || missing.includes(shareId)) throw new Error('not found');
  const now = Date.now();
  applyingRemote = true;
  let id: number;
  try {
    id = await db.notes.add({
      syncId: newSyncId(),
      title: it.note.title,
      content: it.note.content,
      type: it.note.type === 'handwriting' ? 'text' : (it.note.type as Note['type']) ?? 'text',
      createdAt: now,
      updatedAt: it.note.updatedAt,
      shareId,
    }) as number;
  } finally {
    applyingRemote = false;
  }
  saveTs(shareId, it.ts);
  return id;
}
