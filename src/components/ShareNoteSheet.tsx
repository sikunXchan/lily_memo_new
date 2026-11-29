'use client';

// メモの「共有」シート（lib/noteShare.ts）。リンクを作って渡すと、相手のメモ一覧に
// このメモが追加され、どちらが書き換えても反映される。見た目はエディタの
// 挿入シート（NoteEditor の .insert-sheet）に合わせている。

import { useEffect, useState } from 'react';
import { Copy, Check, Share2, Users, Loader2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { shareUrl, startSharing, stopSharing, ShareError } from '@/lib/noteShare';

export default function ShareNoteSheet({ noteId, shareId, title, onClose }: {
  noteId: number;
  shareId?: string;
  title: string;
  onClose: () => void;
}) {
  const t = useT();
  const [link, setLink] = useState(shareId ? shareUrl(shareId) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  useEffect(() => { setLink(shareId ? shareUrl(shareId) : ''); }, [shareId]);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      setLink(await startSharing(noteId));
    } catch (e) {
      if (e instanceof ShareError) {
        const d = e.detail.toLowerCase();
        if (e.status === 413) setError(t('このメモは大きすぎて共有できません（画像が多いメモなど）。'));
        else if (/limit|quota|exceed|max/.test(d)) setError(t('共有に使うサーバーの利用上限に達しています。しばらくしてから試してね。'));
        else setError(`${t('共有リンクを作れませんでした。')}（${e.status}${e.detail ? ` ${e.detail}` : ''}）`);
      } else {
        setError(t('共有リンクを作れませんでした。通信を確認してもう一度試してね。'));
      }
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked — the field is selectable */ }
  };

  const nativeShare = async () => {
    try { await navigator.share({ title: title || t('共有メモ'), url: link }); } catch { /* cancelled */ }
  };

  const stop = async () => {
    await stopSharing(noteId);
    setLink('');
    setConfirmStop(false);
  };

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div className="insert-sheet-backdrop" onClick={onClose}>
      <div className="insert-sheet shs" onClick={e => e.stopPropagation()}>
        <div className="insert-sheet-handle" />
        <div className="insert-sheet-title">{t('このメモを共有')}</div>

        {!link ? (
          <>
            <p className="shs-desc">{t('リンクを渡した人のメモ一覧にこのメモが追加されます。どちらが書き換えても、数秒でもう一方に反映されます。ほかのメモは共有されません。')}</p>
            <button className="shs-primary" onClick={() => void create()} disabled={busy}>
              {busy ? <Loader2 size={18} className="shs-spin" /> : <Users size={18} />}{t('共有リンクを作る')}
            </button>
          </>
        ) : (
          <>
            <p className="shs-desc">{t('このリンクを開いた人は、このメモを見て編集できます。')}</p>
            <div className="shs-link">
              <input readOnly value={link} onFocus={e => e.currentTarget.select()} aria-label={t('共有リンク')} />
              <button className="shs-copy" onClick={() => void copy()}>
                {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? t('コピーしました') : t('コピー')}
              </button>
            </div>
            {canNativeShare && (
              <button className="shs-primary" onClick={() => void nativeShare()}>
                <Share2 size={18} />{t('リンクを送る')}
              </button>
            )}
            {confirmStop ? (
              <div className="shs-stop-confirm">
                <p>{t('この端末では共有をやめます。相手のメモはそのまま残りますが、今後の変更はお互いに届かなくなります。')}</p>
                <div className="shs-row">
                  <button className="shs-cancel" onClick={() => setConfirmStop(false)}>{t('キャンセル')}</button>
                  <button className="shs-danger" onClick={() => void stop()}>{t('共有をやめる')}</button>
                </div>
              </div>
            ) : (
              <button className="shs-stop" onClick={() => setConfirmStop(true)}>{t('共有をやめる')}</button>
            )}
          </>
        )}
        {error && <p className="shs-err" role="alert">{error}</p>}
      </div>
      <style jsx global>{`
        .shs-desc { margin: 0 0 14px; font-size: 0.84rem; line-height: 1.65; color: var(--fg-muted); }
        .shs-primary {
          width: 100%; height: 50px; border: none; border-radius: 12px;
          background: var(--primary); color: var(--primary-foreground, #fff);
          font: inherit; font-size: 0.95rem; font-weight: 700;
          display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer;
        }
        .shs-primary:disabled { opacity: 0.6; }
        .shs-spin { animation: shs-rot 0.9s linear infinite; }
        @keyframes shs-rot { to { transform: rotate(360deg); } }
        .shs-link { display: flex; gap: 8px; margin-bottom: 10px; }
        .shs-link input {
          flex: 1; min-width: 0; height: 44px; padding: 0 12px;
          border: 1.5px solid var(--border); border-radius: 12px;
          background: var(--background); color: var(--foreground); font: inherit; font-size: 0.82rem;
        }
        .shs-copy {
          flex: none; height: 44px; padding: 0 14px; border-radius: 12px;
          border: 1.5px solid color-mix(in srgb, var(--primary) 40%, transparent);
          background: var(--background); color: var(--primary);
          font: inherit; font-size: 0.85rem; font-weight: 700;
          display: flex; align-items: center; gap: 6px; cursor: pointer;
        }
        .shs-stop { display: block; margin: 14px auto 0; border: none; background: none; color: #e53e3e; font: inherit; font-size: 0.84rem; font-weight: 700; padding: 8px; cursor: pointer; }
        .shs-stop-confirm { margin-top: 14px; padding: 12px; border-radius: 12px; background: color-mix(in srgb, #e53e3e 8%, transparent); }
        .shs-stop-confirm p { margin: 0 0 10px; font-size: 0.8rem; line-height: 1.6; color: var(--foreground); }
        .shs-row { display: flex; gap: 8px; }
        .shs-row > button { flex: 1; height: 42px; border-radius: 10px; font: inherit; font-weight: 700; cursor: pointer; }
        .shs-cancel { border: 1px solid var(--border); background: var(--background); color: var(--foreground); }
        .shs-danger { border: none; background: #e53e3e; color: #fff; }
        .shs-err { margin: 10px 0 0; font-size: 0.82rem; color: #e53e3e; }
      `}</style>
    </div>
  );
}
