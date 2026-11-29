// メモの削除（確認ダイアログを出さず、すぐ消して「元に戻す」を出す）。
//
// 以前は window.confirm() で確認していたが、ホーム画面に追加したアプリなど
// 環境によってはダイアログが出ずに false が返り、削除できないことがあった。
// 削除はすぐ行い、画面下のトースト（UndoToast）で数秒だけ取り消せるようにする。
// 失敗したときも黙らず、トーストに理由を出す（以前は何も起きないように見えた）。

import { softDeleteNote, restoreNote as restoreNoteRaw } from './db';
import { withDb } from './dbHealth';
import { askConfirm } from './confirm';
import { translate } from './i18n';

export const NOTE_DELETED_EVENT = 'lily-note-deleted';
export const NOTE_DELETE_FAILED_EVENT = 'lily-note-delete-failed';
export interface NoteDeletedDetail { id: number; title: string }
export interface NoteDeleteFailedDetail { title: string; reason: string }

/** Resolves true when the memo was deleted; on failure the toast says why. */
export async function deleteNoteWithUndo(id: number, title: string): Promise<boolean> {
  try {
    await withDb(() => softDeleteNote(id));
  } catch (e) {
    console.error('note delete failed', e);
    const err = e as { name?: string; message?: string };
    const reason = `${err?.name ?? ''} ${err?.message ?? String(e)}`.trim().slice(0, 160);
    window.dispatchEvent(new CustomEvent<NoteDeleteFailedDetail>(NOTE_DELETE_FAILED_EVENT, { detail: { title, reason } }));
    return false;
  }
  window.dispatchEvent(new CustomEvent<NoteDeletedDetail>(NOTE_DELETED_EVENT, { detail: { id, title } }));
  return true;
}

export function restoreNote(id: number): Promise<void> {
  return withDb(() => restoreNoteRaw(id));
}

/** Ask first (in-app dialog), then delete. Resolves true only when deleted. */
export async function confirmAndDeleteNote(id: number, title: string): Promise<boolean> {
  const name = title || translate('無題のメモ');
  const ok = await askConfirm(translate('「{title}」を削除しますか？', { title: name }), translate('削除'), true);
  return ok ? deleteNoteWithUndo(id, title) : false;
}
