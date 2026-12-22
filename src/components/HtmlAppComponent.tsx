'use client';

import { NodeViewWrapper, useEditorState, type ReactNodeViewProps } from '@tiptap/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, GripVertical, RotateCw, Trash2 } from 'lucide-react';
import { APP_SANDBOX, APP_TEMPLATES, buildAppDoc, currentThemeCss } from '@/lib/htmlApp';
import { MAX_APP_STORE, cleanAppStore, mergeAppStores, type AppStore } from '@/lib/htmlAppState';
import { useT } from '@/lib/i18n';

const MAX_HEIGHT = 6000;

// Set while a block is starting up and cleared once its page reports it is
// alive. Still set on the next open = the page froze the app (an endless loop),
// so it is not started again by itself — otherwise the memo could never be
// opened to fix the code.
const startingKey = (appId: string) => `lily_htmlapp_starting:${appId}`;
const setStarting = (appId: string, on: boolean) => {
  try {
    if (on) localStorage.setItem(startingKey(appId), '1');
    else localStorage.removeItem(startingKey(appId));
  } catch { /* localStorage unavailable */ }
};
const frozeLastTime = (appId: string) => {
  try { return localStorage.getItem(startingKey(appId)) === '1'; } catch { return false; }
};

interface FrameProps {
  appId: string;
  code: string;
  store: AppStore;
  /** Returns an error message, or '' when saved. */
  onSave: (entries: AppStore) => string;
}

/** The running page. Remounted (by key) to restart it. */
function AppFrame({ appId, code, store, onSave }: FrameProps) {
  const t = useT();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [allowed, setAllowed] = useState(() => !frozeLastTime(appId));
  const [height, setHeight] = useState(120);
  const [error, setError] = useState('');
  // Built once: later changes to the data are sent as messages, not by reloading.
  const [doc] = useState(() => buildAppDoc(code, store, currentThemeCss()));
  const storeRef = useRef(store);
  const saveRef = useRef(onSave);
  useEffect(() => { saveRef.current = onSave; });

  const sendStore = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage({ lilyApp: 'store', store: storeRef.current }, '*');
  }, []);

  // The data changed (another device, or our own save coming back — ignored there).
  useEffect(() => {
    storeRef.current = store;
    sendStore();
  }, [store, sendStore]);

  useEffect(() => {
    if (!allowed) return;
    const done = () => setStarting(appId, false);
    const onMessage = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const d = e.data as { lilyApp?: string; key?: unknown; entry?: unknown; height?: unknown; message?: unknown } | null;
      switch (d?.lilyApp) {
        case 'hello':
          setError('');
          sendStore(); // the frame reloads with its first data when the block is moved
          break;
        case 'alive':
          done();
          break;
        case 'height':
          if (Number.isFinite(d.height)) setHeight(Math.min(MAX_HEIGHT, Math.max(40, Number(d.height))));
          break;
        case 'error':
          setError(String(d.message).slice(0, 300));
          break;
        case 'save': {
          if (typeof d.key !== 'string') return;
          const problem = saveRef.current(cleanAppStore({ [d.key]: d.entry }));
          if (problem) setError(problem);
          break;
        }
      }
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('pagehide', done);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', done);
      done();
    };
  }, [allowed, appId, sendStore, t]);

  if (!allowed) {
    return (
      <div className="html-app-note">
        <p>{t('前回このHTMLを開いたときに止まったため、実行していません。')}</p>
        <button onClick={() => { setStarting(appId, false); setAllowed(true); }}>{t('実行する')}</button>
      </div>
    );
  }
  return (
    <>
      <iframe
        ref={el => {
          // Before srcdoc starts running, not after.
          if (el && !frameRef.current) setStarting(appId, true);
          frameRef.current = el;
        }}
        className="html-app-frame"
        title={t('HTMLブロック')}
        sandbox={APP_SANDBOX}
        referrerPolicy="no-referrer"
        srcDoc={doc}
        style={{ height }}
      />
      {error && <div className="html-app-error">{t('エラー')}: {error}</div>}
    </>
  );
}

export default function HtmlAppComponent({ node, editor, getPos, updateAttributes, deleteNode }: ReactNodeViewProps) {
  const t = useT();
  const appId = (node.attrs.appId as string) || '';
  const code = (node.attrs.code as string) || '';
  const noteStore = node.attrs.store as AppStore;
  // Everything seen saved so far. Undoing an edit of the code also brings back
  // the block's data from before that edit; the records made since must stay.
  const [known, setKnown] = useState({ appId, store: noteStore });
  const store = known.appId === appId ? mergeAppStores(known.store, noteStore) : noteStore;
  if (known.appId !== appId || known.store !== store) setKnown({ appId, store });
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [run, setRun] = useState(0);
  const editable = useEditorState({ editor, selector: ({ editor: e }) => e.isEditable });

  // The editor saves 0.8s after a change, and a tick must not be lost if the
  // memo is left before that — so save at once. A page that saves constantly
  // (a timer) runs out of tokens and falls back to the normal delay.
  const tokens = useRef({ n: 10, at: 0 });
  const saveStore = (entries: AppStore): string => {
    const pos = getPos();
    const cur = editor.isDestroyed || pos === undefined ? null : editor.state.doc.nodeAt(pos);
    if (pos === undefined || cur?.type.name !== 'htmlApp' || cur.attrs.appId !== appId) return t('記録を保存できませんでした');
    const merged = mergeAppStores(cur.attrs.store as AppStore, entries);
    if (merged === cur.attrs.store) return '';
    if (JSON.stringify(merged).length > MAX_APP_STORE) return t('保存できるデータの上限を超えました');
    // Not an edit of the memo's text: "undo" must not untick a box.
    editor.view.dispatch(editor.state.tr
      .setNodeMarkup(pos, undefined, { ...cur.attrs, store: merged })
      .setMeta('addToHistory', false));
    const tk = tokens.current, now = Date.now();
    tk.n = Math.min(10, tk.n + (now - tk.at) / 2000);
    tk.at = now;
    if (tk.n >= 1) {
      tk.n -= 1;
      window.dispatchEvent(new Event('html-app-saved'));
    }
    return '';
  };
  const saveStoreRef = useRef(saveStore);
  useEffect(() => { saveStoreRef.current = saveStore; });
  useEffect(() => {
    if (mergeAppStores(noteStore, store) !== noteStore) saveStoreRef.current(store);
  }, [noteStore, store]);

  const moveBlock = (dir: -1 | 1) => {
    const pos = getPos();
    if (pos === undefined) return;
    const { doc, tr } = editor.state;
    const cur = doc.nodeAt(pos);
    const $pos = doc.resolve(pos);
    const other = $pos.parent.maybeChild($pos.index() + dir);
    if (!cur || !other) return;
    tr.delete(pos, pos + cur.nodeSize).insert(dir < 0 ? pos - other.nodeSize : pos + other.nodeSize, cur);
    editor.view.dispatch(tr);
  };

  const saveDraft = () => {
    if (draft === null) return;
    updateAttributes({ code: draft });
    setDraft(null);
  };

  const editing = editable && draft !== null;
  return (
    <NodeViewWrapper className="html-app">
      {editable && (
        <div className="html-app-bar" contentEditable={false}>
          <span className="html-app-drag" draggable data-drag-handle title={t('ドラッグして移動')}><GripVertical size={16} /></span>
          <span className="html-app-label">HTML</span>
          {editing ? (
            <>
              <button onClick={() => setDraft(null)}>{t('キャンセル')}</button>
              <button className="main" onClick={saveDraft}>{t('保存')}</button>
            </>
          ) : confirmDelete ? (
            <>
              <button onClick={() => setConfirmDelete(false)}>{t('キャンセル')}</button>
              <button className="danger" onClick={() => deleteNode()}>{t('削除する')}</button>
            </>
          ) : (
            <>
              <button onClick={() => setDraft(code)}>{t('コードを編集')}</button>
              <button className="icon" onClick={() => setRun(n => n + 1)} title={t('再読み込み')} aria-label={t('再読み込み')}><RotateCw size={16} /></button>
              <button className="icon" onClick={() => moveBlock(-1)} title={t('上へ移動')} aria-label={t('上へ移動')}><ChevronUp size={16} /></button>
              <button className="icon" onClick={() => moveBlock(1)} title={t('下へ移動')} aria-label={t('下へ移動')}><ChevronDown size={16} /></button>
              <button className="icon" onClick={() => setConfirmDelete(true)} title={t('削除')} aria-label={t('削除')}><Trash2 size={16} /></button>
            </>
          )}
        </div>
      )}
      <div contentEditable={false}>
        {editing ? (
          <>
            <textarea
              className="html-app-code"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => e.stopPropagation()}
              placeholder={'<h3>HTML</h3>\n<style> … </style>\n<script> … </script>'}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
            <p className="html-app-help">
              {t('入力欄に data-save="名前" を付けると、入力やチェックがメモに保存されます（data-daily も付けると毎日リセット）。JSからは lily.get(名前) / lily.set(名前, 値) か localStorage が使えます。')}
            </p>
          </>
        ) : code.trim() ? (
          <AppFrame key={`${appId}:${run}:${code}`} appId={appId} code={code} store={store} onSave={saveStore} />
        ) : editable ? (
          <div className="html-app-note">
            <p>{t('ひな形を選ぶか、「コードを編集」で自分のHTMLを書いてください。')}</p>
            {APP_TEMPLATES.map(tpl => (
              <button key={tpl.label} onClick={() => updateAttributes({ code: tpl.code })}>{t(tpl.label)}</button>
            ))}
          </div>
        ) : (
          <div className="html-app-note"><p>{t('まだ何も書かれていません')}</p></div>
        )}
      </div>

      <style jsx global>{`
        .html-app { margin: 1rem 0; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; background: var(--background); }
        .html-app-bar { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-bottom: 1px solid var(--border); background: var(--accent); }
        .html-app-drag { display: inline-flex; cursor: grab; opacity: 0.4; }
        .html-app-label { margin-right: auto; font-size: 0.75rem; opacity: 0.7; }
        .html-app-bar button, .html-app-note button {
          display: inline-flex; align-items: center; justify-content: center; min-height: 32px; padding: 0 10px;
          border: 1px solid var(--border); border-radius: 6px; background: var(--background); color: var(--foreground);
          font-size: 0.8rem; white-space: nowrap; cursor: pointer;
        }
        .html-app-bar button.icon { width: 32px; padding: 0; }
        .html-app-bar button.main { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground, #fff); }
        .html-app-bar button.danger { color: #c62828; }
        .html-app-frame { display: block; width: 100%; border: 0; }
        .html-app-code {
          display: block; width: 100%; height: 50vh; min-height: 220px; padding: 12px; border: 0; outline: none; resize: vertical;
          background: var(--background); color: var(--foreground); font-family: ui-monospace, Consolas, monospace;
          font-size: 16px; line-height: 1.5; white-space: pre; overflow: auto;
        }
        .html-app-help, .html-app-note p { margin: 0; font-size: 0.8rem; line-height: 1.6; opacity: 0.75; }
        .html-app-help { padding: 8px 12px; border-top: 1px solid var(--border); }
        .html-app-note { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px; }
        .html-app-note p { width: 100%; }
        .html-app-error { padding: 8px 12px; border-top: 1px solid var(--border); color: #c62828; font-size: 0.8rem; overflow-wrap: anywhere; }
      `}</style>
    </NodeViewWrapper>
  );
}
