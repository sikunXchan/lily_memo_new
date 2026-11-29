'use client';

// メモの「＋ 挿入」→「イラスト図解」。概念を入れると Lily が図解を作ってメモに
// 差し込む。前に作った図解（旧「演習」タブの図解を含む）もここから選んで入れられる。
// 見た目はエディタの挿入シート（NoteEditor の .insert-sheet）に合わせている。

import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Loader2, Network } from 'lucide-react';
import { db, type DiagramSet } from '@/lib/db';
import { useT } from '@/lib/i18n';
import { getAppLang } from '@/lib/appLang';
import { getTicketsLeft, isTicketUnlimited } from '@/lib/points';
import { generateIllust, ILLUST_SUGGESTIONS_EN, ILLUST_SUGGESTIONS_JA } from '@/lib/illustGen';

export default function IllustInsertSheet({ onInsert, onClose }: {
  onInsert: (code: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const en = getAppLang() === 'en';
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const past = useLiveQuery<DiagramSet[]>(
    () => db.diagramSets.orderBy('updatedAt').reverse().filter(d => !d.deletedAt).limit(30).toArray(), [],
  ) ?? [];
  const left = getTicketsLeft('diagram');

  const run = async (arg?: string) => {
    const q = (arg ?? topic).trim();
    if (!q || busy) return;
    setBusy(true);
    setError('');
    try {
      const { code } = await generateIllust(q, en);
      onInsert(code);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('うまく図解できなかった…言い方を変えてもう一度試してね。'));
      setBusy(false);
    }
  };

  return (
    <div className="insert-sheet-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <div className="insert-sheet ils" onClick={e => e.stopPropagation()}>
        <div className="insert-sheet-handle" />
        <div className="insert-sheet-title">{t('イラスト図解')}</div>
        <p className="ils-desc">{t('仕組みを知りたい言葉を入れると、Lily が人・PC・サーバーなどの絵と矢印で1枚の図にしてメモに入れます。')}</p>
        <form className="ils-row" onSubmit={e => { e.preventDefault(); void run(); }}>
          <input
            className="ils-input"
            value={topic}
            onChange={e => setTopic(e.target.value)}
            placeholder={t('例：公開鍵暗号')}
            disabled={busy}
            autoFocus
          />
          <button className="ils-go" type="submit" disabled={busy || !topic.trim() || left <= 0}>
            {busy ? <Loader2 size={16} className="ils-spin" /> : t('作る')}
          </button>
        </form>
        <div className="ils-chips">
          {(en ? ILLUST_SUGGESTIONS_EN : ILLUST_SUGGESTIONS_JA).map(s => (
            <button key={s} className="ils-chip" disabled={busy || left <= 0} onClick={() => { setTopic(s); void run(s); }}>{s}</button>
          ))}
        </div>
        <p className="ils-note">
          {isTicketUnlimited('diagram') ? t('今日の残り: 無制限') : t('今日の残り: {n}回', { n: left })}
        </p>
        {error && <p className="ils-err" role="alert">{error}</p>}

        {past.length > 0 && (
          <>
            <div className="ils-sub">{t('前に作った図解')}</div>
            <div className="ils-list">
              {past.map(d => (
                <button key={d.id} className="ils-item" disabled={busy} onClick={() => onInsert(JSON.stringify(d.spec))}>
                  <Network size={16} />
                  <span className="ils-item-title">{d.title || d.topic}</span>
                  <span className="ils-item-date">{new Date(d.updatedAt).toLocaleDateString(en ? undefined : 'ja-JP')}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <style jsx global>{`
        .ils { max-height: 80vh; overflow-y: auto; }
        .ils-desc { margin: 0 0 12px; font-size: 0.82rem; line-height: 1.6; color: var(--fg-muted); }
        .ils-row { display: flex; gap: 8px; }
        .ils-input {
          flex: 1; min-width: 0; height: 44px; padding: 0 14px;
          border-radius: 12px; border: 1.5px solid var(--border);
          background: var(--background); color: var(--foreground); font: inherit; font-size: 0.92rem;
        }
        .ils-input:focus { border-color: var(--primary); }
        .ils-go {
          height: 44px; min-width: 72px; padding: 0 16px; border-radius: 12px; border: none;
          background: var(--primary); color: var(--primary-foreground, #fff);
          font: inherit; font-weight: 700; display: grid; place-items: center;
        }
        .ils-go:disabled { opacity: 0.45; }
        .ils-spin { animation: ils-rot 0.9s linear infinite; }
        @keyframes ils-rot { to { transform: rotate(360deg); } }
        .ils-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
        .ils-chip {
          height: 30px; padding: 0 12px; border-radius: 999px;
          border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent);
          background: var(--background); color: var(--primary);
          font: inherit; font-size: 0.76rem; font-weight: 700;
        }
        .ils-chip:disabled { opacity: 0.45; }
        .ils-note { margin: 8px 0 0; font-size: 0.74rem; color: var(--fg-muted); }
        .ils-err { margin: 8px 0 0; font-size: 0.82rem; color: #e53e3e; }
        .ils-sub { margin: 18px 0 6px; font-size: 0.74rem; font-weight: 700; color: var(--fg-muted); }
        .ils-list { display: flex; flex-direction: column; }
        .ils-item {
          display: flex; align-items: center; gap: 10px; min-height: 46px; padding: 0 4px;
          border: none; border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
          background: transparent; color: var(--foreground); font: inherit; text-align: left;
        }
        .ils-item svg { color: var(--primary); flex: none; }
        .ils-item-title { flex: 1; min-width: 0; font-size: 0.88rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ils-item-date { flex: none; font-size: 0.72rem; color: var(--fg-muted); }
      `}</style>
    </div>
  );
}
