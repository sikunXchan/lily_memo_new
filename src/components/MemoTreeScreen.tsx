'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, ChevronRight, FileText, Folder, FolderOpen, FolderPlus, Link2, MoreHorizontal, Pencil, PenLine, Pin, Plus, Search, Trash2, Users, X } from 'lucide-react';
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
import { unfold } from './memo/unfold';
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

const TINTS = ['#e8718a', '#3f8fdc', '#2fa566', '#d99a14', '#9166dd', '#e0803a'];

// 開いているフォルダは端末に覚えておき、メモから戻っても閉じないようにする
const OPEN_KEY = 'lily_memo_open_folders';
const PINNED = 0; // 「ピン留め」の枝。フォルダの id は 1 から始まるので重ならない
let lastTop = 0;

function loadOpen(): Set<number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null');
    if (Array.isArray(v)) return new Set(v.filter((x): x is number => typeof x === 'number'));
  } catch { /* ignore */ }
  return new Set([PINNED]);
}

type Target = { note: Note } | { folder: FolderType };
type Form = { kind: 'folder' } | { kind: 'join' } | { kind: 'rename'; folder: FolderType };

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

  const [opened, setOpened] = useState(loadOpen);
  const [query, setQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [sort, setSort] = useState<SortKey>(loadSort);
  const [form, setForm] = useState<Form | null>(null);
  const [draft, setDraft] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<{ on: Target; up: boolean; right: number; y: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const foldersLive = useLiveQuery<FolderType[]>(() => db.folders.filter(f => !f.deletedAt).toArray());
  const notesLive = useLiveQuery<Note[]>(() => db.notes.filter(n => !n.deletedAt).toArray());
  const folders = useMemo(() => foldersLive ?? [], [foldersLive]);
  const notes = useMemo(() => sortNotes(notesLive ?? [], sort), [notesLive, sort]);
  const pinned = notes.filter(n => n.pinned);
  // A memo whose folder was deleted (e.g. on another device) still shows at the root.
  const folderIds = new Set(folders.map(f => f.id));
  const loose = notes.filter(n => !n.folderId || !folderIds.has(n.folderId));

  const q = query.trim().toLowerCase();
  const found = q ? notes.filter(n => n.title.toLowerCase().includes(q) || (n.content ?? '').toLowerCase().includes(q)) : [];

  const ready = notesLive !== undefined && foldersLive !== undefined;
  useEffect(() => { if (ready && scrollRef.current) scrollRef.current.scrollTop = lastTop; }, [ready]);

  const setFolderOpen = (id: number, open: boolean) => setOpened(prev => {
    const next = new Set(prev);
    if (open) next.add(id); else next.delete(id);
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...next])); } catch { /* ignore */ }
    return next;
  });
  const changeSort = (k: SortKey) => {
    setSort(k);
    try { localStorage.setItem(SORT_KEY, k); } catch { /* ignore */ }
  };
  const openForm = (f: Form) => {
    setForm(cur => (cur?.kind === f.kind && f.kind !== 'rename' ? null : f));
    setFormError(''); setDraft(f.kind === 'rename' ? f.folder.name : '');
  };

  const open = (id: number, el: HTMLElement) => {
    lastTop = scrollRef.current?.scrollTop ?? 0;
    unfold(el, () => onSelectNote(id));
  };

  const createNote = async (el: HTMLElement, folderId?: number) => {
    const at = Date.now();
    const id = await withDb(() => db.notes.add({
      syncId: newSyncId(), title: translate('無題のメモ'), content: '',
      folderId, type: 'text', createdAt: at, updatedAt: at,
    }));
    if (folderId != null) setFolderOpen(folderId, true);
    open(id as number, el);
  };

  const submit = async () => {
    const v = draft.trim();
    if (!v || busy || !form) return;
    const at = Date.now();
    if (form.kind === 'folder') {
      const id = await withDb(() => db.folders.add({ syncId: newSyncId(), name: v, createdAt: at, updatedAt: at }));
      setFolderOpen(id as number, true);
      setForm(null);
    } else if (form.kind === 'rename') {
      await withDb(() => db.folders.update(form.folder.id!, { name: v, updatedAt: at }));
      setForm(null);
    } else {
      const id = parseShareInput(v);
      if (!id) { setFormError(t('共有リンクの形が正しくありません。')); return; }
      setBusy(true);
      try { onSelectNote(await joinShare(id)); }
      catch { setFormError(t('共有されたメモが見つかりませんでした。リンクが間違っているか、共有の期限が切れています。')); }
      finally { setBusy(false); }
    }
  };

  // The memos inside stay (moved to no folder); delete them one by one if needed.
  const deleteFolder = async (f: FolderType) => {
    const count = notes.filter(n => n.folderId === f.id).length;
    const msg = count > 0
      ? t('フォルダ「{name}」を削除しますか？中のメモ{n}件は「フォルダなし」に移ります。', { name: f.name, n: count })
      : t('フォルダ「{name}」を削除しますか？', { name: f.name });
    if (!(await askConfirm(msg, t('削除'), true))) return;
    await withDb(() => deleteFolderKeepNotes(f.id!));
  };

  const togglePin = async (n: Note) => {
    // updatedAt moves so the pin syncs (sync is last-write-wins per note).
    await withDb(() => db.notes.update(n.id!, { pinned: !n.pinned, updatedAt: Date.now() }));
  };

  const openMenu = (on: Target, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const up = r.bottom > window.innerHeight - 170;
    setMenu({ on, up, right: Math.max(8, window.innerWidth - r.right), y: up ? window.innerHeight - r.top : r.bottom });
  };
  const pick = (run: () => void) => { setMenu(null); run(); };

  const file = (n: Note, where?: string) => {
    const Icon = n.type === 'handwriting' ? PenLine : FileText;
    return (
      <li key={n.id} className={s.row} data-note={n.id}>
        <button className={s.main} onClick={e => open(n.id!, e.currentTarget.parentElement!)}>
          <Icon size={18} className={s.fileIcon} aria-label={n.type === 'handwriting' ? t('手書きメモ') : undefined} />
          <span className={s.label}>{n.title || t('無題のメモ')}{where && <small>{where}</small>}</span>
          {n.pinned && <Pin size={13} fill="currentColor" className={s.pinned} aria-label={t('ピン留め')} />}
          {n.shareId && <Users size={14} aria-label={t('共有中')} />}
          <time>{shortDate(sort === 'created' ? n.createdAt : n.updatedAt)}</time>
        </button>
        <button className={s.more} onClick={e => openMenu({ note: n }, e.currentTarget)} aria-label={t('その他の操作')}><MoreHorizontal size={18} /></button>
      </li>
    );
  };

  const branch = (id: number, name: string, tint: string, list: Note[], f?: FolderType) => {
    const on = opened.has(id);
    const Icon = !f ? Pin : on ? FolderOpen : Folder;
    return (
      <li key={`d${id}`} style={{ '--tint': tint } as React.CSSProperties}>
        <div className={`${s.row} ${s.dir}`}>
          <button className={s.main} aria-expanded={on} onClick={() => setFolderOpen(id, !on)}>
            <ChevronRight size={18} className={`${s.chev} ${on ? s.down : ''}`} aria-hidden="true" />
            <Icon key={String(on)} size={20} className={s.dirIcon} aria-hidden="true" />
            <span className={s.label}>{name}</span>
            <span className={s.count}>{list.length}</span>
          </button>
          {f && <button className={s.more} onClick={e => openMenu({ folder: f }, e.currentTarget)} aria-label={t('その他の操作')}><MoreHorizontal size={18} /></button>}
        </div>
        <div className={`${s.fold} ${on ? s.unfolded : ''}`} inert={!on}>
          <ul>
            {list.map(n => file(n))}
            {f && (
              <li className={s.row}>
                <button className={`${s.main} ${s.add}`} onClick={e => void createNote(e.currentTarget, id)}><Plus size={18} />{t('メモを追加')}</button>
              </li>
            )}
          </ul>
        </div>
      </li>
    );
  };

  const folderName = (n: Note) => folders.find(f => f.id === n.folderId)?.name;
  const empty = ready && notes.length === 0 && folders.length === 0;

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
          : <h1>{t('メモ')}</h1>}
        <button className={s.round} onClick={() => { setShowSearch(v => !v); setQuery(''); }} aria-label={showSearch ? t('検索を閉じる') : t('検索')}>
          {showSearch ? <X size={20} /> : <Search size={20} />}
        </button>
        {!showSearch && (
          <>
            <button className={s.round} onClick={() => openForm({ kind: 'join' })} aria-label={t('共有されたメモを開く')}><Link2 size={20} /></button>
            <button className={s.round} onClick={() => openForm({ kind: 'folder' })} aria-label={t('フォルダを追加')}><FolderPlus size={20} /></button>
          </>
        )}
        <button className={`${s.round} ${s.new}`} onClick={e => void createNote(e.currentTarget)} aria-label={t('メモを追加')}><Plus size={24} /></button>
      </header>

      {form && (
        <form className={s.form} onSubmit={e => { e.preventDefault(); void submit(); }}>
          <input value={draft} autoFocus onChange={e => { setDraft(e.target.value); setFormError(''); }}
            onKeyDown={e => { if (e.key === 'Escape') setForm(null); }}
            placeholder={form.kind === 'join' ? t('共有リンクを貼り付け') : t('フォルダ名...')} />
          <button type="submit" disabled={!draft.trim() || busy}>{form.kind === 'folder' ? t('追加') : form.kind === 'rename' ? t('保存') : t('開く')}</button>
          <button type="button" className={s.plain} onClick={() => setForm(null)}>{t('キャンセル')}</button>
          {formError && <p role="alert">{formError}</p>}
        </form>
      )}

      <div className={s.sort} role="group" aria-label={t('並び順')}>
        {([['updated', t('更新順')], ['created', t('作成順')], ['title', t('名前順')]] as [SortKey, string][]).map(([k, label]) => (
          <button key={k} aria-pressed={sort === k} onClick={() => changeSort(k)}>{label}</button>
        ))}
      </div>

      <div className={s.scroll} ref={scrollRef}>
        {q ? (
          found.length > 0
            ? <ul className={s.tree}>{found.map(n => file(n, folderName(n)))}</ul>
            : <div className={s.empty}>{t('「{q}」は見つかりません', { q: query })}</div>
        ) : empty ? (
          <div className={s.empty}>
            <p>{t('メモはまだありません')}</p>
            <button onClick={e => void createNote(e.currentTarget)}><Plus size={20} />{t('最初のメモを作る')}</button>
          </div>
        ) : ready && (
          <ul className={s.tree}>
            {pinned.length > 0 && branch(PINNED, t('ピン留め'), '#d93a50', pinned)}
            {folders.map((f, i) => branch(f.id!, f.name, f.color || TINTS[i % TINTS.length], notes.filter(n => n.folderId === f.id), f))}
            {loose.map(n => file(n))}
          </ul>
        )}
      </div>

      {menu && createPortal(
        <>
          <div className={s.backdrop} onClick={() => setMenu(null)} />
          <div className={s.menu} role="menu" style={{ right: menu.right, ...(menu.up ? { bottom: menu.y } : { top: menu.y }) }}>
            {'note' in menu.on ? ((n: Note) => (
              <>
                <button role="menuitem" onClick={() => pick(() => void togglePin(n))}><Pin size={18} />{n.pinned ? t('ピン留めを外す') : t('ピン留め')}</button>
                <button role="menuitem" className={s.danger} onClick={() => pick(() => void confirmAndDeleteNote(n.id!, n.title))}><Trash2 size={18} />{t('削除')}</button>
              </>
            ))(menu.on.note) : ((f: FolderType) => (
              <>
                <button role="menuitem" onClick={() => pick(() => openForm({ kind: 'rename', folder: f }))}><Pencil size={18} />{t('名前を変更')}</button>
                <button role="menuitem" className={s.danger} onClick={() => pick(() => void deleteFolder(f))}><Trash2 size={18} />{t('フォルダを削除')}</button>
              </>
            ))(menu.on.folder)}
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}
