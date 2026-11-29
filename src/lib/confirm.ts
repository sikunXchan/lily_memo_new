// アプリ内の確認ダイアログ（ConfirmHost が表示する）。
// window.confirm() はホーム画面に追加したアプリで出ずに false を返すことがあるので使わない。

export const CONFIRM_EVENT = 'lily-confirm';
export interface ConfirmRequest {
  message: string;
  okLabel: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

export function askConfirm(message: string, okLabel: string, danger = false): Promise<boolean> {
  return new Promise(resolve => {
    window.dispatchEvent(new CustomEvent<ConfirmRequest>(CONFIRM_EVENT, { detail: { message, okLabel, danger, resolve } }));
  });
}
