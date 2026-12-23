'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, FolderPlus, Link2, Pencil, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { db, newSyncId, deleteFolderKeepNotes } from '@/lib/db';
import { withDb } from '@/lib/dbHealth';
import { askConfirm } from '@/lib/confirm';
import { confirmAndDeleteNote } from '@/lib/noteDelete';
import type { Folder as FolderType, Note } from '@/lib/db';
import { useT, translate } from '@/lib/i18n';
import { getAppLang } from '@/lib/appLang';
import { joinShare, parseShareInput } from '@/lib/noteShare';
import { useCharacterSkin, AmbientOverlay } from './CharacterSkinContext';
import HomeSky from './home/HomeSky';
import { getSeason, getSky } from './home/sky';
import NotePaper from './memo/NotePaper';
import { weightOf } from './memo/noteDigest';
import { unfold } from './memo/unfold';
import { useShuffle } from './memo/useShuffle';
import s from './memo/memo.module.css';

type SortKey = 'updated' | 'created' | 'title';
const SORT_KEY = 'lily_memo_list_sort';

function loadSort(): SortKey {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return v === 'created' || v === 'title' ? v : 'updated';
  } catch { return 'updated'; }
}

function shortDate(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const en = getAppLang() === 'en';
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(en ? 'en-US' : 'ja-JP', { hour: '2-digit', minute: '2-digit' });
  }
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return en ? 'Yesterday' : '昨日';
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function sortNotes(list: Note[], key: SortKey): Note[] {
  const out = [...list];
  if (key === 'title') out.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'ja'));
  else if (key === 'created') out.sort((a, b) => b.createdAt - a.createdAt);
  else out.sort((a, b) => b.updatedAt - a.updatedAt);
  // pinned first, keeping the chosen order inside each group
  return [...out.filter(n => n.pinned), ...out.filter(n => !n.pinned)];
}

const TINTS = ['#ff9db0', '#8fc7ff', '#7fdca0', '#ffd36e', '#c9a4ff', '#ffb07c'];

// メモを開いて戻ってきたとき、同じフォルダの同じ場所から続けられるように覚えておく
const last: { folder: number | null; top: number } = { folder: null, top: 0 };

interface MemoTreeScreenProps {
  onSelectNote: (id: number) => void;
  onGoBack: () => void;
  onOpenSearch: () => void;
}

export default function MemoTreeScreen({ onSelectNote, onGoBack }: MemoTreeScreenProps) {
  const t = useT();
  const { homeBackgroundSrc } = useCharacterSkin();
  const [now] = useState(() => new Date());
  const sky = useMemo(() => getSky(now), [now]);

  const [folderId, setFolderIdState] = useState<number | null>(last.folder); // null = すべて
  const [query, setQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [sort, setSort] = useState<SortKey>(loadSort);
  const [form, setForm] = useState<'folder' | 'rename' | 'join' | null>(null);
  const [draft, setDraft] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<{ note: Note; el: HTMLElement; up: boolean; right: number; y: number } | null>(null);
  const [wide, setWide] = useState(() => window.innerWidth >= 700);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fit = () => setWide(window.innerWidth >= 700);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const foldersLive = useLiveQuery<FolderType[]>(() => db.folders.filter(f => !f.deletedAt).toArray());
  const notesLive = useLiveQuery<Note[]>(() => db.notes.filter(n => !n.deletedAt).toArray());
  const folders = useMemo(() => (foldersLive ?? []).map((f, i) => ({ ...f, tint: f.color || TINTS[i % TINTS.length] })), [foldersLive]);
  const folderOf = useMemo(() => new Map(folders.map(f => [f.id, { name: f.name, color: f.tint }])), [folders]);
  const folder = folders.find(f => f.id === folderId);

  // 開いていたフォルダが他の端末で消えたら「すべて」に戻る
  const shownFolder = foldersLive && folderId != null && !folder ? null : folderId;

  const notes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (notesLive ?? []).filter(n => q
      ? n.title.toLowerCase().includes(q) || (n.content ?? '').toLowerCase().includes(q)
      : shownFolder == null || n.folderId === shownFolder);
    return sortNotes(list, sort);
  }, [notesLive, query, shownFolder, sort]);

  const columns = useMemo(() => {
    const cols = Array.from({ length: wide ? 3 : 2 }, () => ({ h: 0, list: [] as Note[] }));
    for (const n of notes) {
      const c = cols.reduce((a, b) => (b.h < a.h - 24 ? b : a));
      c.list.push(n); c.h += weightOf(n) + 14;
    }
    return cols.map(c => c.list);
  }, [notes, wide]);
  const gridRef = useShuffle(notes.map(n => `${n.id}:${n.updatedAt}`).join() + wide);

  const ready = notesLive !== undefined;
  useEffect(() => { if (ready && scrollRef.current) scrollRef.current.scrollTop = last.top; }, [ready]);

  const setFolderId = (id: number | null) => {
    setFolderIdState(id); last.folder = id; last.top = 0;
    scrollRef.current?.scrollTo({ top: 0 });
    setForm(null);
  };
  const changeSort = (k: SortKey) => {
    setSort(k);
    try { localStorage.setItem(SORT_KEY, k); } catch { /* ignore */ }
  };
  const openForm = (kind: 'folder' | 'rename' | 'join') => {
    setForm(f => (f === kind ? null : kind)); setFormError(''); setDraft(kind === 'rename' ? folder?.name ?? '' : '');
  };

  const open = useCallback((id: number, el: HTMLElement) => {
    last.top = scrollRef.current?.scrollTop ?? 0;
    unfold(el, () => onSelectNote(id));
  }, [onSelectNote]);

  const createNote = async (el: HTMLElement) => {
    const at = Date.now();
    const id = await withDb(() => db.notes.add({
      syncId: newSyncId(), title: translate('無題のメモ'), content: '',
      folderId: shownFolder ?? undefined, type: 'text', createdAt: at, updatedAt: at,
    }));
    open(id as number, el);
  };

  const submit = async () => {
    const v = draft.trim();
    if (!v || busy) return;
    const at = Date.now();
    if (form === 'folder') {
      const id = await withDb(() => db.folders.add({ syncId: newSyncId(), name: v, createdAt: at, updatedAt: at }));
      setFolderId(id as number);
    } else if (form === 'rename' && folder?.id != null) {
      await withDb(() => db.folders.update(folder.id!, { name: v, updatedAt: at }));
      setForm(null);
    } else if (form === 'join') {
      const id = parseShareInput(v);
      if (!id) { setFormError(t('共有リンクの形が正しくありません。')); return; }
      setBusy(true);
      try { onSelectNote(await joinShare(id)); }
      catch { setFormError(t('共有されたメモが見つかりませんでした。リンクが間違っているか、共有の期限が切れています。')); }
      finally { setBusy(false); }
    }
  };

  // The memos inside stay (moved to no folder); delete them one by one if needed.
  const deleteFolder = async () => {
    if (folder?.id == null) return;
    const count = notes.length;
    const msg = count > 0
      ? t('フォルダ「{name}」を削除しますか？中のメモ{n}件は「フォルダなし」に移ります。', { name: folder.name, n: count })
      : t('フォルダ「{name}」を削除しますか？', { name: folder.name });
    if (!(await askConfirm(msg, t('削除'), true))) return;
    await withDb(() => deleteFolderKeepNotes(folder.id!));
    setFolderId(null);
  };

  const togglePin = async (n: Note) => {
    // updatedAt moves so the pin syncs (sync is last-write-wins per note).
    await withDb(() => db.notes.update(n.id!, { pinned: !n.pinned, updatedAt: Date.now() }));
  };

  const openMenu = useCallback((note: Note, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const up = r.bottom > window.innerHeight - 160;
    setMenu({ note, el, up, right: Math.max(8, window.innerWidth - r.right), y: up ? window.innerHeight - r.top : r.bottom });
  }, []);

  const count = (id: number) => (notesLive ?? []).filter(n => n.folderId === id).length;

  return (
    <div
      className={s.root}
      style={{ '--ink': homeBackgroundSrc ? '#ffffff' : sky.ink, ...(homeBackgroundSrc && { backgroundImage: `url(${homeBackgroundSrc})` }) } as React.CSSProperties}
    >
      {!homeBackgroundSrc && <HomeSky sky={sky} season={getSeason(now)} />}
      <AmbientOverlay />

      <header className={s.bar}>
        <button className={s.round} onClick={onGoBack} aria-label={t('戻る')}><ArrowLeft size={20} /></button>
        {showSearch
          ? <input className={s.search} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('メモを検索...')} autoFocus />
          : <h1>{folder && shownFolder != null ? folder.name : t('メモ')}</h1>}
        <button className={s.round} onClick={() => { setShowSearch(v => !v); setQuery(''); }} aria-label={showSearch ? t('検索を閉じる') : t('検索')}>
          {showSearch ? <X size={20} /> : <Search size={20} />}
        </button>
        <button className={s.round} onClick={() => openForm('join')} aria-label={t('共有されたメモを開く')}><Link2 size={20} /></button>
        <button className={`${s.round} ${s.new}`} onClick={e => void createNote(e.currentTarget)} aria-label={t('メモを追加')}><Plus size={24} /></button>
      </header>

      {!query && (
        <nav className={s.folders} aria-label={t('フォルダ')}>
          <button className={`${s.bubble} ${shownFolder == null ? s.on : ''}`} aria-pressed={shownFolder == null}
            style={{ '--tint': '#b9d3ee', '--d': '0s' } as React.CSSProperties} onClick={() => setFolderId(null)}>
            <b>{t('すべて')}</b><small>{notesLive?.length ?? ''}</small>
          </button>
          {folders.map((f, i) => (
            <button key={f.id} className={`${s.bubble} ${shownFolder === f.id ? s.on : ''}`} aria-pressed={shownFolder === f.id}
              style={{ '--tint': f.tint, '--d': `${-(i + 1) * 1.3}s` } as React.CSSProperties} onClick={() => setFolderId(f.id!)}>
              <b>{f.name}</b><small>{count(f.id!)}</small>
            </button>
          ))}
          <button className={s.bubble} style={{ '--tint': '#dfe8f2', '--d': '-2s' } as React.CSSProperties} onClick={() => openForm('folder')} aria-label={t('フォルダを追加')}>
            <FolderPlus size={24} />
          </button>
        </nav>
      )}

      {form && (
        <form className={s.form} onSubmit={e => { e.preventDefault(); void submit(); }}>
          <input value={draft} autoFocus onChange={e => { setDraft(e.target.value); setFormError(''); }}
            onKeyDown={e => { if (e.key === 'Escape') setForm(null); }}
            placeholder={form === 'join' ? t('共有リンクを貼り付け') : t('フォルダ名...')} />
          <button type="submit" disabled={!draft.trim() || busy}>{form === 'folder' ? t('追加') : form === 'rename' ? t('保存') : t('開く')}</button>
          <button type="button" className={s.plain} onClick={() => setForm(null)}>{t('キャンセル')}</button>
          {formError && <p role="alert">{formError}</p>}
        </form>
      )}

      <div className={s.tools}>
        <div className={s.sort} role="group" aria-label={t('並び順')}>
          {([['updated', t('更新順')], ['created', t('作成順')], ['title', t('名前順')]] as [SortKey, string][]).map(([k, label]) => (
            <button key={k} aria-pressed={sort === k} onClick={() => changeSort(k)}>{label}</button>
          ))}
        </div>
        {folder && !query && (
          <div className={s.edit}>
            <button onClick={() => openForm('rename')} aria-label={t('名前を変更')}><Pencil size={17} /></button>
            <button onClick={() => void deleteFolder()} aria-label={t('フォルダを削除')}><Trash2 size={17} /></button>
          </div>
        )}
      </div>

      <div className={s.scroll} ref={scrollRef}>
        <div className={s.cols} ref={gridRef}>
          {columns.map((list, i) => (
            <div key={i} className={s.col}>
              {list.map(n => (
                <NotePaper key={n.id} note={n} date={shortDate(sort === 'created' ? n.createdAt : n.updatedAt)}
                  folder={shownFolder == null || query ? folderOf.get(n.folderId) : undefined}
                  menuOpen={menu?.note.id === n.id} onOpen={el => open(n.id!, el)} onMenu={el => openMenu(n, el)} />
              ))}
            </div>
          ))}
        </div>
        {ready && notes.length === 0 && (
          <div className={s.empty}>
            {query ? t('「{q}」は見つかりません', { q: query }) : (
              <>
                <p>{folder ? t('このフォルダにはまだメモがありません') : t('メモはまだありません')}</p>
                <button onClick={e => void createNote(e.currentTarget)}><Plus size={20} />{folder ? t('メモを追加') : t('最初のメモを作る')}</button>
              </>
            )}
          </div>
        )}
      </div>

      {menu && createPortal(
        <>
          <div className={s.backdrop} onClick={() => setMenu(null)} />
          <div className={s.menu} role="menu" style={{ right: menu.right, ...(menu.up ? { bottom: menu.y } : { top: menu.y }) }}>
            <button role="menuitem" onClick={() => { setMenu(null); void togglePin(menu.note); }}>
              <Pin size={18} />{menu.note.pinned ? t('ピン留めを外す') : t('ピン留め')}
            </button>
            <button role="menuitem" className={s.danger} onClick={() => { setMenu(null); void confirmAndDeleteNote(menu.note.id!, menu.note.title); }}>
              <Trash2 size={18} />{t('削除')}
            </button>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}
