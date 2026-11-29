'use client';

// askConfirm()（lib/confirm.ts）の確認ダイアログ。見た目はアプリの色だけで素朴に。

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CONFIRM_EVENT, type ConfirmRequest } from '@/lib/confirm';
import { useT } from '@/lib/i18n';

export default function ConfirmHost() {
  const t = useT();
  const [req, setReq] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      const next = (e as CustomEvent<ConfirmRequest>).detail;
      setReq(prev => { prev?.resolve(false); return next; });
    };
    window.addEventListener(CONFIRM_EVENT, on);
    return () => window.removeEventListener(CONFIRM_EVENT, on);
  }, []);

  if (!req || typeof document === 'undefined') return null;
  const done = (ok: boolean) => { req.resolve(ok); setReq(null); };

  return createPortal(
    <div className="cf-backdrop" onClick={() => done(false)}>
      <div className="cf-box" role="alertdialog" aria-modal="true" onClick={e => e.stopPropagation()}>
        <p className="cf-msg">{req.message}</p>
        <div className="cf-row">
          <button className="cf-cancel" onClick={() => done(false)}>{t('キャンセル')}</button>
          <button className={`cf-ok${req.danger ? ' danger' : ''}`} onClick={() => done(true)}>{req.okLabel}</button>
        </div>
      </div>
      <style jsx>{`
        .cf-backdrop {
          position: fixed; inset: 0; z-index: 6000;
          background: rgba(0, 0, 0, 0.32);
          display: flex; align-items: center; justify-content: center; padding: 24px;
        }
        .cf-box {
          width: 100%; max-width: 320px; padding: 18px 16px 14px;
          border-radius: 14px; background: var(--background); border: 1px solid var(--border);
        }
        .cf-msg { margin: 0 0 16px; font-size: 0.92rem; line-height: 1.6; color: var(--foreground); word-break: break-word; }
        .cf-row { display: flex; gap: 8px; }
        .cf-row button { flex: 1; height: 42px; border-radius: 10px; font: inherit; font-size: 0.9rem; font-weight: 700; cursor: pointer; }
        .cf-cancel { border: 1px solid var(--border); background: var(--background); color: var(--foreground); }
        .cf-ok { border: none; background: var(--primary); color: #fff; }
        .cf-ok.danger { background: #e53e3e; }
      `}</style>
    </div>,
    document.body,
  );
}
