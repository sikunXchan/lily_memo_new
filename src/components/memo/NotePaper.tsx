'use client';

import { memo } from 'react';
import { ChartPie, CircleHelp, Code2, ListChecks, MoreHorizontal, Play, Sigma, Table2, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Note } from '@/lib/db';
import { useT } from '@/lib/i18n';
import type { Holds } from './noteDigest';
import { digestOf } from './noteDigest';
import s from './memo.module.css';

const HOLDS: Record<Holds, { icon: LucideIcon; label: string }> = {
  diagram: { icon: ChartPie, label: '図' },
  quiz: { icon: CircleHelp, label: '問題' },
  table: { icon: Table2, label: '表' },
  math: { icon: Sigma, label: '数式' },
  code: { icon: Code2, label: 'コード' },
  todo: { icon: ListChecks, label: 'チェック' },
  app: { icon: Play, label: 'HTML' },
};

interface Props {
  note: Note;
  date: string;
  folder?: { name: string; color: string };
  menuOpen: boolean;
  onOpen: (el: HTMLElement) => void;
  onMenu: (button: HTMLElement) => void;
}

/** 一覧に並ぶメモ1枚。フォルダの色のテープで留め、ピン留めは画びょうにする。 */
function NotePaper({ note, date, folder, menuOpen, onOpen, onMenu }: Props) {
  const t = useT();
  const d = digestOf(note);
  return (
    <article data-note={note.id} className={s.paper} style={folder && ({ '--tape': folder.color } as React.CSSProperties)}>
      {note.pinned ? (
        <svg className={s.pin} viewBox="0 0 24 32" role="img" aria-label={t('ピン留め')}>
          <path d="M11 18h2l-1 13Z" fill="#8b93a1" /><circle cx="12" cy="10" r="9" fill="#e5344c" /><circle cx="9" cy="7" r="2.8" fill="#ffb3bd" />
        </svg>
      ) : folder && <span className={s.tape} />}
      <button className={s.open} onClick={e => onOpen(e.currentTarget.parentElement!)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {d.image && <img className={s.photo} src={d.image} alt="" loading="lazy" decoding="async" draggable={false} />}
        {d.ink && (
          <svg className={s.ink} viewBox={d.ink.viewBox} preserveAspectRatio="xMidYMin slice" aria-hidden="true">
            {d.ink.paths.map((p, i) => <path key={i} d={p.d} stroke={p.color} strokeWidth={Math.max(4, p.width * 1.6)} />)}
          </svg>
        )}
        <strong className={s.name}>{note.title || t('無題のメモ')}</strong>
        {d.text && <span className={s.text}>{d.text}</span>}
        {d.holds.length > 0 && (
          <span className={s.holds}>
            {d.holds.slice(0, 3).map(h => { const { icon: Icon, label } = HOLDS[h]; return <span key={h}><Icon size={13} aria-hidden="true" />{t(label)}</span>; })}
          </span>
        )}
      </button>
      <footer className={s.foot}>
        <span>{date}</span>
        {folder && <span className={s.inFolder}>{folder.name}</span>}
        {note.shareId && <Users size={14} aria-label={t('共有中')} />}
        <button className={s.more} onClick={e => onMenu(e.currentTarget)} aria-label={t('その他の操作')} aria-expanded={menuOpen}><MoreHorizontal size={18} /></button>
      </footer>
    </article>
  );
}

export default memo(NotePaper, (a, b) =>
  a.note.id === b.note.id && a.note.updatedAt === b.note.updatedAt && a.note.pinned === b.note.pinned && a.note.shareId === b.note.shareId
  && a.date === b.date && a.menuOpen === b.menuOpen && a.folder?.name === b.folder?.name && a.folder?.color === b.folder?.color);
