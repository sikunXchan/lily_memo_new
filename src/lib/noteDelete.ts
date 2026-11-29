// メモの削除（確認ダイアログを出さず、すぐ消して「元に戻す」を出す）。
//
// 以前は window.confirm() で確認していたが、ホーム画面に追加したアプリなど
// 環境によってはダイアログが出ずに false が返り、削除できないことがあった。
// 削除はすぐ行い、画面下のトースト（UndoToast）で数秒だけ取り消せるようにする。

import { softDeleteNote, restoreNote } from './db';

export const NOTE_DELETED_EVENT = 'lily-note-deleted';
export interface NoteDeletedDetail { id: number; title: string }

export async function deleteNoteWithUndo(id: number, title: string): Promise<void> {
  await softDeleteNote(id);
  window.dispatchEvent(new CustomEvent<NoteDeletedDetail>(NOTE_DELETED_EVENT, { detail: { id, title } }));
}

export { restoreNote };
