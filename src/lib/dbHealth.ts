// IndexedDB の接続切れからの復帰。
//
// iPhone のホーム画面アプリは、しばらく裏に回したあと戻ると IndexedDB との接続が
// 切れていることがある（WebKit の不具合: "Connection to Indexed Database server
// lost. Refresh the page to try again"）。切れても onclose は来ないので Dexie は
// 気づかず、以後の読み書きがすべて失敗する — 削除も保存も何も起きず、ボタンが
// 効かないように見える。そこで:
//   - 書き込みを withDb() で包み、接続切れなら開き直して1回だけやり直す
//   - アプリに戻ったときに軽く読んでみて、だめなら開き直す（それでもだめなら再読込）
//   - 拾われなかった接続切れのエラーでも開き直す

import { db } from './db';

const LOST = /Connection to Indexed Database server lost|database connection is closing|UnknownError|InvalidStateError|DatabaseClosed|The database connection is closing|Attempt to get a record from database without an in-progress transaction/i;

export function isDbConnectionError(e: unknown): boolean {
  if (!e) return false;
  const err = e as { name?: string; message?: string; inner?: { name?: string; message?: string } };
  const text = `${err.name ?? ''} ${err.message ?? ''} ${err.inner?.name ?? ''} ${err.inner?.message ?? ''}`;
  return LOST.test(text);
}

let reopening: Promise<boolean> | null = null;

/** Close and reopen the connection. Resolves false if it still doesn't work. */
export function reopenDb(): Promise<boolean> {
  if (!reopening) {
    reopening = (async () => {
      try {
        db.close({ disableAutoOpen: false });
        await db.open();
        await db.notes.limit(1).count();
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => { reopening = null; }, 0);
      }
    })();
  }
  return reopening;
}

const RELOAD_KEY = 'lily-db-reload-at';
function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return; // just did — don't loop
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { /* ignore */ }
  window.location.reload();
}

/** Run a DB operation; on a lost connection reopen and try once more. */
export async function withDb<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!isDbConnectionError(e)) throw e;
    if (!(await reopenDb())) { reloadOnce(); throw e; }
    return await fn();
  }
}

const timeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('UnknownError: IndexedDB timed out')), ms))]);

async function probe() {
  try {
    await timeout(db.notes.limit(1).count(), 3000);
  } catch (e) {
    if (!isDbConnectionError(e)) return;
    if (!(await reopenDb())) reloadOnce();
  }
}

let started = false;
export function initDbHealth() {
  if (started || typeof window === 'undefined') return;
  started = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void probe();
  });
  window.addEventListener('pageshow', () => void probe());
  window.addEventListener('unhandledrejection', e => {
    if (isDbConnectionError(e.reason)) void reopenDb().then(ok => { if (!ok) reloadOnce(); });
  });
}
