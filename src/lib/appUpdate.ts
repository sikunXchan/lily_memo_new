// 古いビルドのまま動き続けるのを防ぐ。
//
// ホーム画面に追加したアプリ（とくに iPhone）は、閉じずに戻ると前に読み込んだ
// ビルドのまま動き続ける。この間にデプロイがあると、まだ読んでいない画面の
// コード（チャンク）はサーバーにもう無く、ボタンを押しても何も起きなくなる
// （メモ・設定・AI・ToDo… どの画面も別チャンク）。そこで:
//   - アプリに戻ったとき・しばらくおきに /api/version を見て、ビルドが変わって
//     いたら読み込み直す（入力中は待つ）。
//   - チャンクの読み込みに失敗したら、その場で1回だけ読み込み直す。

const MINE = process.env.LILY_BUILD_ID ?? '';
const CHECK_EVERY_MS = 10 * 60_000;
const RELOAD_GUARD_KEY = 'lily-update-reload'; // { at, reason } of the last automatic reload

let started = false;
let pending = ''; // reason of a reload that is waiting for a safe moment

function recentlyReloaded(reason: string): boolean {
  try {
    const last = JSON.parse(sessionStorage.getItem(RELOAD_GUARD_KEY) || 'null') as { at: number; reason: string } | null;
    // The same reason within a minute: the reload didn't fix it — don't loop.
    return !!last && last.reason === reason && Date.now() - last.at < 60_000;
  } catch { return false; }
}

function isTyping(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

function reload(reason: string) {
  if (recentlyReloaded(reason)) return;
  try { sessionStorage.setItem(RELOAD_GUARD_KEY, JSON.stringify({ at: Date.now(), reason })); } catch { /* ignore */ }
  window.location.reload();
}

/** Reload now if nothing is being typed; otherwise when the app is next hidden→shown. */
function reloadWhenSafe(reason: string) {
  pending = reason;
  if (document.visibilityState !== 'visible' || isTyping()) return;
  // Give a just-typed memo's debounced save time to land first.
  setTimeout(() => { if (!isTyping()) reload(reason); }, 1200);
}

async function check() {
  if (!MINE || document.visibilityState !== 'visible') return;
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return;
    const { id } = await res.json() as { id?: string };
    if (id && id !== MINE) reloadWhenSafe(`build:${id}`);
  } catch { /* offline */ }
}

const CHUNK_ERROR = /ChunkLoadError|Loading (CSS )?chunk [\w-]+ failed|dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;

function onError(message: string) {
  if (CHUNK_ERROR.test(message)) reloadWhenSafe('chunk');
}

export function initAppUpdate() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('error', e => onError(`${e.error?.name ?? ''} ${e.message ?? ''}`));
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason as { name?: string; message?: string } | string | undefined;
    onError(typeof r === 'string' ? r : `${r?.name ?? ''} ${r?.message ?? ''}`);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (pending) reloadWhenSafe(pending);
    else setTimeout(() => void check(), 1500);
  });
  setInterval(() => void check(), CHECK_EVERY_MS);
  setTimeout(() => void check(), 3000);
}
