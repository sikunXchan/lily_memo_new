'use client';

// メモを消した直後に画面下に出す「削除しました ／ 元に戻す」（lib/noteDelete.ts）。

import { useEffect, useRef, useState } from 'react';
import { NOTE_DELETED_EVENT, NOTE_DELETE_FAILED_EVENT, restoreNote, type NoteDeletedDetail, type NoteDeleteFailedDetail } from '@/lib/noteDelete';
import { useT } from '@/lib/i18n';

const SHOW_MS = 6000;

export default function UndoToast() {
  const t = useT();
  const [item, setItem] = useState<NoteDeletedDetail | null>(null);
  const [failed, setFailed] = useState<NoteDeleteFailedDetail | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onDeleted = (e: Event) => {
      const d = (e as CustomEvent<NoteDeletedDetail>).detail;
      setFailed(null);
      setItem(d);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setItem(null), SHOW_MS);
    };
    const onFailed = (e: Event) => {
      setItem(null);
      setFailed((e as CustomEvent<NoteDeleteFailedDetail>).detail);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setFailed(null), SHOW_MS * 2);
    };
    window.addEventListener(NOTE_DELETED_EVENT, onDeleted);
    window.addEventListener(NOTE_DELETE_FAILED_EVENT, onFailed);
    return () => {
      window.removeEventListener(NOTE_DELETED_EVENT, onDeleted);
      window.removeEventListener(NOTE_DELETE_FAILED_EVENT, onFailed);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!item && !failed) return null;
  return (
    <div className="undo-toast" role="status">
      {failed ? (
        <span className="undo-toast-text undo-toast-err">
          {t('削除できませんでした')}<small>{failed.reason}</small>
        </span>
      ) : item && (<>
      <span className="undo-toast-text">{t('「{title}」を削除しました', { title: item.title || t('無題のメモ') })}</span>
      <button
        className="undo-toast-btn"
        onClick={() => {
          const id = item!.id;
          setItem(null);
          void restoreNote(id);
        }}
      >
        {t('元に戻す')}
      </button>
      </>)}
      <style jsx>{`
        .undo-toast {
          position: fixed;
          left: 50%;
          bottom: calc(20px + env(safe-area-inset-bottom));
          transform: translateX(-50%);
          z-index: 5000;
          width: max-content;
          max-width: calc(100vw - 32px);
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 10px 10px 10px 16px;
          border-radius: 14px;
          background: var(--foreground);
          color: var(--background);
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
          font-size: 0.86rem;
        }
        .undo-toast-text {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .undo-toast-err { white-space: normal; display: flex; flex-direction: column; gap: 2px; padding-right: 6px; }
        .undo-toast-err small { opacity: 0.7; font-size: 0.72rem; word-break: break-all; }
        .undo-toast-btn {
          flex-shrink: 0;
          height: 34px;
          padding: 0 12px;
          border: none;
          border-radius: 10px;
          background: transparent;
          color: var(--primary);
          font: inherit;
          font-weight: 800;
          cursor: pointer;
        }
        .undo-toast-btn:active { background: rgba(255, 255, 255, 0.12); }
      `}</style>
    </div>
  );
}
