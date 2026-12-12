'use client';

import { useState, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft, Plus, Search, ChevronRight, Folder, FolderPlus, Check, X, Pencil, Pin, Link2, Users,
  MoreHorizontal, Trash2,
} from 'lucide-react';
import { db, newSyncId, deleteFolderKeepNotes } from '@/lib/db';
import { withDb } from '@/lib/dbHealth';
import { askConfirm } from '@/lib/confirm';
import { confirmAndDeleteNote } from '@/lib/noteDelete';
import type { Folder as FolderType, Note } from '@/lib/db';
import { useT, translate } from '@/lib/i18n';
import { getAppLang } from '@/lib/appLang';
import { joinShare, parseShareInput } from '@/lib/noteShare';
import { useCharacterSkin, AmbientOverlay } from './CharacterSkinContext';

type SortKey = 'updated' | 'created' | 'title';
const SORT_KEY = 'lily_memo_list_sort';

function loadSort(): SortKey {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return v === 'created' || v === 'title' ? v : 'updated';
  } catch { return 'updated'; }
}

/** First words of the body, as plain text, for the list row. */
function preview(html: string): string {
  return (html || '')
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<div[^>]*data-type="(?:mermaid|chart|geometry|handwriting)"[^>]*>[\s\S]*?<\/div>/gi, ' ')
    .replace(/<\/(p|li|h[1-6]|div|tr)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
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

interface MemoTreeScreenProps {
  onSelectNote: (id: number) => void;
  onGoBack: () => void;
  onOpenSearch: () => void;
}

export default function MemoTreeScreen({ onSelectNote, onGoBack, onOpenSearch }: MemoTreeScreenProps) {
  const t = useT();
  const { homeBackgroundSrc } = useCharacterSkin();
  const [expandedFolders, setExpandedFolders] = useState<Record<number, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [sort, setSort] = useState<SortKey>(loadSort);

  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [joinText, setJoinText] = useState('');
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);
  const openShared = async () => {
    const id = parseShareInput(joinText);
    if (!id) { setJoinError(t('共有リンクの形が正しくありません。')); return; }
    setJoining(true);
    try {
      const noteId = await joinShare(id);
      setShowJoin(false);
      setJoinText('');
      onSelectNote(noteId);
    } catch {
      setJoinError(t('共有されたメモが見つかりませんでした。リンクが間違っているか、共有の期限が切れています。'));
    } finally {
      setJoining(false);
    }
  };
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);

  const folders = useLiveQuery<FolderType[]>(() => db.folders.filter(f => !f.deletedAt).toArray()) ?? [];
  const rawNotes = useLiveQuery<Note[]>(() => {
    const base = db.notes.filter(n => !n.deletedAt);
    if (!searchQuery) return base.toArray();
    const q = searchQuery.toLowerCase();
    return base.filter(n => n.title.toLowerCase().includes(q) || (n.content ?? '').toLowerCase().includes(q)).toArray();
  }, [searchQuery]);
  const notes = useMemo(() => sortNotes(rawNotes ?? [], sort), [rawNotes, sort]);

  const changeSort = (k: SortKey) => {
    setSort(k);
    try { localStorage.setItem(SORT_KEY, k); } catch { /* ignore */ }
  };

  const togglePin = useCallback(async (n: Note) => {
    if (n.id == null) return;
    // updatedAt moves so the pin syncs (sync is last-write-wins per note).
    await db.notes.update(n.id, { pinned: !n.pinned, updatedAt: Date.now() });
  }, []);

  // The row's … menu is drawn in a portal on <body> at the button's position.
  // Inside the list it sat under the full-screen close layer for memos in a
  // folder (the folder card's backdrop-filter makes its own stacking layer),
  // so tapping 削除 only closed the menu.
  const [rowMenu, setRowMenu] = useState<{ id: number; up: boolean; right: number; y: number } | null>(null);
  // Deletes right away; the toast at the bottom offers 元に戻す (lib/noteDelete.ts).
  const deleteNote = async (n: Note) => {
    if (n.id == null) return;
    await confirmAndDeleteNote(n.id, n.title);
  };

  const renderRow = (n: Note, inFolder?: boolean) => {
    const pv = preview(n.content);
    const open = rowMenu?.id === n.id;
    return (
      <div key={`${inFolder ? 'f' : n.pinned ? 'p' : 'l'}${n.id}`} className={`mt-row${inFolder ? ' in-folder' : ''}${open ? ' menu-open' : ''}`}>
        <button className="mt-row-main" onClick={() => onSelectNote(n.id!)}>
          <span className="mt-row-top">
            {n.pinned && <span className="mt-pinmark" aria-label={t('ピン留め')}><Pin size={11} fill="currentColor" /></span>}
            <span className="mt-note-title">{n.title || t('無題のメモ')}</span>
            {n.shareId && <span className="mt-shared" title={t('共有中')} aria-label={t('共有中')}><Users size={12} /></span>}
            <span className="mt-date">{shortDate(sort === 'created' ? n.createdAt : n.updatedAt)}</span>
          </span>
          {n.type === 'handwriting'
            ? <span className="mt-preview">{t('手書きメモ')}</span>
            : pv && <span className="mt-preview">{pv}</span>}
        </button>
        <button
          className={`mt-more${open ? ' on' : ''}`}
          onClick={e => {
            if (open) { setRowMenu(null); return; }
            const r = e.currentTarget.getBoundingClientRect();
            const up = r.bottom > window.innerHeight - 160;
            setRowMenu({ id: n.id!, up, right: Math.max(8, window.innerWidth - r.right + 4), y: up ? window.innerHeight - r.top - 6 : r.bottom - 6 });
          }}
          aria-label={t('その他の操作')}
          aria-expanded={open}
        >
          <MoreHorizontal size={18} />
        </button>
        {open && typeof document !== 'undefined' && createPortal(
          <>
            <div className="mt-menu-backdrop" onClick={() => setRowMenu(null)} />
            <div
              className="mt-menu"
              role="menu"
              style={rowMenu!.up ? { right: rowMenu!.right, bottom: rowMenu!.y } : { right: rowMenu!.right, top: rowMenu!.y }}
            >
              <button className="mt-mi" onClick={() => { setRowMenu(null); void togglePin(n); }}>
                <Pin size={16} />{n.pinned ? t('ピン留めを外す') : t('ピン留め')}
              </button>
              <button className="mt-mi danger" onClick={() => { setRowMenu(null); void deleteNote(n); }}>
                <Trash2 size={16} />{t('削除')}
              </button>
            </div>
          </>,
          document.body,
        )}
      </div>
    );
  };

  const createNote = useCallback(async (folderId?: number) => {
    const t = Date.now();
    const id = await db.notes.add({
      syncId: newSyncId(), title: translate('無題のメモ'), content: '',
      folderId, type: 'text', createdAt: t, updatedAt: t,
    });
    onSelectNote(id as number);
  }, [onSelectNote]);

  const createFolder = useCallback(async () => {
    const name = newFolderName.trim();
    if (!name) return;
    const t = Date.now();
    await db.folders.add({ syncId: newSyncId(), name, createdAt: t, updatedAt: t });
    setNewFolderName('');
    setShowNewFolder(false);
  }, [newFolderName]);

  const toggleFolder = (id: number) =>
    setExpandedFolders(p => ({ ...p, [id]: !p[id] }));

  const startRenameFolder = (id: number, current: string) => {
    setRenamingFolder(id);
    setRenameValue(current);
  };

  const commitRenameFolder = useCallback(async () => {
    if (renamingFolder == null) return;
    const name = renameValue.trim();
    if (name) await db.folders.update(renamingFolder, { name, updatedAt: Date.now() });
    setRenamingFolder(null);
    setRenameValue('');
  }, [renamingFolder, renameValue]);

  // The memos inside stay (moved to フォルダなし); delete them one by one if needed.
  const deleteFolder = async (f: FolderType) => {
    if (f.id == null) return;
    const count = notes.filter(n => n.folderId === f.id).length;
    const msg = count > 0
      ? t('フォルダ「{name}」を削除しますか？中のメモ{n}件は「フォルダなし」に移ります。', { name: f.name, n: count })
      : t('フォルダ「{name}」を削除しますか？', { name: f.name });
    if (!(await askConfirm(msg, t('削除'), true))) return;
    await withDb(() => deleteFolderKeepNotes(f.id!));
  };

  const openNewFolder = () => {
    setShowNewFolder(true);
    setTimeout(() => nameInputRef.current?.focus(), 50);
  };

  const cancelNewFolder = () => {
    setShowNewFolder(false);
    setNewFolderName('');
  };

  // A memo whose folder was deleted (e.g. on another device) still shows here.
  const folderIds = new Set(folders.map(f => f.id));
  const looseNotes = searchQuery
    ? notes
    : notes.filter(n => (!n.folderId || !folderIds.has(n.folderId)) && !n.pinned);

  return (
    <div
      className={`mt-root${homeBackgroundSrc ? ' has-skin-bg' : ''}`}
      style={homeBackgroundSrc
        ? { backgroundImage: `url(${homeBackgroundSrc})`, backgroundSize: 'cover', backgroundPosition: 'center', position: 'relative' }
        : undefined}
    >
      <AmbientOverlay />
      {/* Header */}
      <div className="mt-header">
        <button className="mt-back" onClick={onGoBack}>
          <ArrowLeft size={18} />
        </button>
        {showSearch ? (
          <input
            className="mt-search-input"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={t('メモを検索...')}
            autoFocus
            onBlur={() => { if (!searchQuery) setShowSearch(false); }}
          />
        ) : (
          <span className="mt-title">{t('メモ')}</span>
        )}
        <div className="mt-actions">
          <button className="mt-icon-btn" onClick={() => { setShowSearch(v => !v); if (showSearch) setSearchQuery(''); }}>
            <Search size={18} />
          </button>
          <button className="mt-icon-btn" onClick={() => { setShowJoin(v => !v); setJoinError(''); }} title={t('共有されたメモを開く')} aria-label={t('共有されたメモを開く')}>
            <Link2 size={18} />
          </button>
          <button className="mt-icon-btn" onClick={openNewFolder} title={t('フォルダを追加')}>
            <FolderPlus size={18} />
          </button>
          <button className="mt-icon-btn mt-add-btn" onClick={() => void createNote()}>
            <Plus size={18} />
          </button>
        </div>
      </div>

      {/* New folder form */}
      {showNewFolder && (
        <div className="mt-new-folder-form">
          <input
            ref={nameInputRef}
            className="mt-new-folder-input"
            value={newFolderName}
            onChange={e => setNewFolderName(e.target.value)}
            placeholder={t('フォルダ名...')}
            onKeyDown={e => { if (e.key === 'Enter') void createFolder(); if (e.key === 'Escape') cancelNewFolder(); }}
          />
          <button className="mt-confirm-btn" onClick={() => void createFolder()} disabled={!newFolderName.trim()}>
            <Check size={16} />
          </button>
          <button className="mt-cancel-btn" onClick={cancelNewFolder}>
            <X size={16} />
          </button>
        </div>
      )}

      {/* Open a memo someone shared (paste the link) */}
      {showJoin && (
        <div className="mt-new-folder-form mt-join">
          <input
            className="mt-new-folder-input"
            value={joinText}
            onChange={e => { setJoinText(e.target.value); setJoinError(''); }}
            placeholder={t('共有リンクを貼り付け')}
            autoFocus
            onKeyDown={e => { if (e.key === 'Enter') void openShared(); if (e.key === 'Escape') setShowJoin(false); }}
          />
          <button className="mt-confirm-btn" onClick={() => void openShared()} disabled={!joinText.trim() || joining} aria-label={t('開く')}>
            <Check size={16} />
          </button>
          <button className="mt-cancel-btn" onClick={() => setShowJoin(false)} aria-label={t('キャンセル')}>
            <X size={16} />
          </button>
          {joinError && <p className="mt-join-err">{joinError}</p>}
        </div>
      )}

      {/* Sort */}
      <div className="mt-sortbar" role="group" aria-label={t('並び順')}>
        {([['updated', t('更新順')], ['created', t('作成順')], ['title', t('名前順')]] as [SortKey, string][]).map(([k, label]) => (
          <button key={k} className={`mt-sort${sort === k ? ' on' : ''}`} aria-pressed={sort === k} onClick={() => changeSort(k)}>{label}</button>
        ))}
      </div>

      {/* Tree */}
      <div className="mt-scroll">
        {!searchQuery && notes.some(n => n.pinned) && (
          <>
            <span className="mt-section-label"><Pin size={11} /> {t('ピン留め')}</span>
            {notes.filter(n => n.pinned).map(n => renderRow(n))}
          </>
        )}
        {!searchQuery && folders.map((f) => {
          const folderNotes = notes.filter(n => n.folderId === f.id && !n.pinned);
          const expanded = !!expandedFolders[f.id!];
          return (
            <div key={f.id} className="mt-folder-card">
              {renamingFolder === f.id ? (
                <div className="mt-folder-row mt-folder-rename">
                  <Folder size={16} color="#ffb6c1" />
                  <input
                    className="mt-rename-input"
                    value={renameValue}
                    autoFocus
                    onChange={e => setRenameValue(e.target.value)}
                    onBlur={() => void commitRenameFolder()}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.preventDefault(); void commitRenameFolder(); }
                      if (e.key === 'Escape') { setRenamingFolder(null); setRenameValue(''); }
                    }}
                  />
                  <button className="mt-rename-ok" onMouseDown={e => e.preventDefault()} onClick={() => void commitRenameFolder()} title={t('保存')}>
                    <Check size={16} />
                  </button>
                </div>
              ) : (
                <button className="mt-folder-row" onClick={() => toggleFolder(f.id!)}>
                  <ChevronRight size={15} color="#c7b8be" className={`mt-chev ${expanded ? 'open' : ''}`} />
                  <Folder size={16} color="#ffb6c1" />
                  <span className="mt-fname">{f.name}</span>
                  <button
                    className="mt-frename-btn"
                    onClick={e => { e.stopPropagation(); startRenameFolder(f.id!, f.name); }}
                    title={t('名前を変更')}
                  >
                    <Pencil size={14} color="#c7b8be" />
                  </button>
                  <button
                    className="mt-frename-btn"
                    onClick={e => { e.stopPropagation(); void deleteFolder(f); }}
                    title={t('フォルダを削除')}
                    aria-label={t('フォルダを削除')}
                  >
                    <Trash2 size={14} color="#c7b8be" />
                  </button>
                  <span className="mt-fcount">{folderNotes.length}</span>
                </button>
              )}
              {expanded && (
                <div className="mt-folder-notes">
                  {folderNotes.map(n => renderRow(n, true))}
                  <button className="mt-note-row mt-add-note" onClick={() => void createNote(f.id)}>
                    <Plus size={14} color="#ff8da1" />
                    <span>{t('メモを追加')}</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {looseNotes.length > 0 && !searchQuery && (
          <span className="mt-section-label">{t('フォルダなし')}</span>
        )}
        {looseNotes.map(n => renderRow(n))}

        {searchQuery && notes.length === 0 && (
          <div className="mt-empty">{t('「{q}」は見つかりません', { q: searchQuery })}</div>
        )}
        {!searchQuery && folders.length === 0 && looseNotes.length === 0 && (
          <div className="mt-empty">
            <p>{t('メモはまだありません')}</p>
            <button className="mt-create-first" onClick={() => void createNote()}>
              <Plus size={16} /> {t('最初のメモを作る')}
            </button>
          </div>
        )}
      </div>

      <style jsx>{`
        .mt-root {
          flex: 1; display: flex; flex-direction: column;
          background: linear-gradient(180deg, #fff6f8 0%, #fdeef4 60%, #eef4fd 100%);
          overflow: hidden;
        }
        .mt-header {
          display: flex; align-items: center; gap: 8px;
          padding: 12px 16px;
          background: rgba(255,253,246,.72);
          backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
          flex-shrink: 0;
        }
        /* shared back-button look (same on every screen) */
        .mt-back { width: 38px; height: 38px; border-radius: 12px; flex-shrink: 0; padding: 0; border: 1px solid var(--border); background: var(--accent); color: var(--foreground); display: flex; align-items: center; justify-content: center; cursor: pointer; }
        .mt-title {
          font-family: 'Outfit', sans-serif; font-size: 20px; font-weight: 800;
          background: linear-gradient(120deg, #ff8da1, #93c5fd);
          -webkit-background-clip: text; background-clip: text; color: transparent;
          flex: 1;
        }
        .mt-search-input {
          flex: 1; background: rgba(255,240,245,.9); border: 1.5px solid #ffe0e8;
          border-radius: 20px; padding: 7px 14px; font-size: .88rem;
          color: #4a4045; outline: none; font-family: inherit;
        }
        .mt-search-input:focus { border-color: #ff8da1; }
        .mt-actions { display: flex; gap: 5px; flex-shrink: 0; }
        .mt-icon-btn {
          width: 34px; height: 34px; border-radius: 50%;
          border: 1px solid #ffe0e8; background: rgba(255,255,255,.8);
          display: flex; align-items: center; justify-content: center;
          cursor: pointer; color: #c7b8be;
        }
        .mt-add-btn { color: #ff8da1; border-color: #ffb6c1; background: rgba(255,240,245,.9); }

        .mt-new-folder-form {
          display: flex; align-items: center; gap: 8px;
          padding: 10px 14px;
          background: rgba(255,255,255,.9);
          border-bottom: 1px solid #ffe6ec;
          flex-shrink: 0;
        }
        .mt-new-folder-input {
          flex: 1; background: rgba(255,240,245,.9); border: 1.5px solid #ffe0e8;
          border-radius: 20px; padding: 8px 14px; font-size: .9rem;
          color: #4a4045; outline: none; font-family: inherit;
        }
        .mt-new-folder-input:focus { border-color: #ff8da1; }
        .mt-join { flex-wrap: wrap; }
        .mt-join-err { flex-basis: 100%; margin: 4px 2px 0; font-size: .76rem; color: #e53e3e; }
        .mt-confirm-btn {
          width: 34px; height: 34px; border-radius: 50%; border: none;
          background: linear-gradient(135deg, #ffb6c1, #ff8da1); color: #fff;
          display: flex; align-items: center; justify-content: center;
          cursor: pointer; flex-shrink: 0;
        }
        .mt-confirm-btn:disabled { opacity: .4; cursor: default; }
        .mt-cancel-btn {
          width: 34px; height: 34px; border-radius: 50%;
          border: 1px solid #ffe0e8; background: rgba(255,255,255,.8); color: #c7b8be;
          display: flex; align-items: center; justify-content: center;
          cursor: pointer; flex-shrink: 0;
        }

        .mt-scroll {
          flex: 1; overflow-y: auto; padding: 12px 14px;
          display: flex; flex-direction: column; gap: 10px;
          -webkit-overflow-scrolling: touch;
        }
        .mt-folder-card {
          background: rgba(255,253,246,.86);
          backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
          border-radius: 15px; box-shadow: 0 3px 14px rgba(30,35,25,.1);
          overflow: hidden;
          /* .mt-scroll is a column flex container, so without this a card
             with many notes (its content taller than the scroll viewport)
             gets flex-shrunk to fit instead of the list scrolling — the
             overflow:hidden above then silently clips the bottom rows
             (including "メモを追加") instead of them ever appearing. */
          flex-shrink: 0;
        }
        .mt-folder-row {
          display: flex; align-items: center; gap: 8px;
          width: 100%; padding: 12px 14px;
          background: none; border: none; cursor: pointer;
          text-align: left;
        }
        .mt-folder-row:active { background: rgba(255,182,193,.14); }
        .mt-chev { transition: transform .15s; flex-shrink: 0; }
        .mt-chev.open { transform: rotate(90deg); }
        .mt-fname {
          flex: 1; font-size: .9rem; font-weight: 700; color: #2c2620;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .mt-fcount {
          font-size: .72rem; font-weight: 700; color: #a08a72;
          background: #f1ece1; padding: 2px 8px; border-radius: 99px;
        }
        .mt-frename-btn {
          display: flex; align-items: center; justify-content: center;
          background: none; border: none; cursor: pointer;
          padding: 4px; border-radius: 6px; flex-shrink: 0;
        }
        .mt-frename-btn:active { background: rgba(255,182,193,.2); }
        .mt-folder-rename {
          gap: 8px; padding: 8px 14px;
        }
        .mt-rename-input {
          flex: 1; min-width: 0; font-size: .9rem; font-weight: 700;
          font-family: inherit; color: #2c2620;
          background: #fff; border: 1.5px solid #ff8da1; border-radius: 8px;
          padding: 6px 10px; outline: none;
        }
        .mt-rename-ok {
          display: flex; align-items: center; justify-content: center;
          background: #ff8da1; color: #fff; border: none; cursor: pointer;
          width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
        }
        .mt-folder-notes {
          padding: 0 14px 10px 40px;
          display: flex; flex-direction: column; gap: 2px;
        }
        .mt-note-row {
          display: flex; align-items: center; gap: 8px;
          width: 100%; padding: 7px 0;
          background: none; border: none; cursor: pointer;
          text-align: left; font-family: inherit;
        }
        .mt-note-title {
          font-size: .85rem; color: #52483f;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;
        }
        .mt-add-note span { color: #ff8da1; font-size: .82rem; font-weight: 600; }
        .mt-section-label {
          display: inline-flex !important; align-items: center; gap: 4px;
          font-size: .68rem; font-weight: 700; color: #fff;
          letter-spacing: .08em; text-transform: uppercase;
          background: rgba(30,30,25,.32);
          backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
          display: inline-block; padding: 5px 11px; border-radius: 999px;
          align-self: flex-start; margin-top: 2px;
          flex-shrink: 0;
        }
        .mt-sortbar {
          display: flex; gap: 6px; padding: 8px 14px 0; flex-shrink: 0;
        }
        .mt-sort {
          height: 30px; padding: 0 12px; border-radius: 999px;
          border: 1px solid #ffe0e8; background: rgba(255,255,255,.75);
          color: #8a7d80; font-size: .76rem; font-weight: 700; font-family: inherit;
        }
        .mt-sort.on { background: #ff8da1; border-color: #ff8da1; color: #fff; }
        .mt-loose-row {
          display: flex; align-items: center; gap: 10px;
          width: 100%; padding: 10px 13px;
          background: rgba(255,253,246,.86);
          backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
          border: none; cursor: pointer;
          border-radius: 13px; text-align: left; font-family: inherit;
          box-shadow: 0 2px 10px rgba(30,35,25,.08);
          flex-shrink: 0;
        }
        .mt-loose-row:active { background: rgba(255,253,246,.7); }
        .mt-empty {
          display: flex; flex-direction: column; align-items: center; gap: 14px;
          padding: 40px 0; color: #c7b8be; font-size: .88rem; text-align: center;
        }
        .mt-create-first {
          display: flex; align-items: center; gap: 6px;
          background: linear-gradient(135deg, #ffb6c1, #ff8da1);
          color: #fff; border: none; border-radius: 20px;
          padding: 10px 20px; font-size: .88rem; font-weight: 700;
          cursor: pointer; font-family: inherit;
        }
      `}</style>
      {/* rows are built by renderRow(), outside styled-jsx's scoping */}
      <style jsx global>{`
        .mt-row {
          display: flex; align-items: stretch;
          background: rgba(255,253,246,.9);
          backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
          border-radius: 13px;
          box-shadow: 0 2px 10px rgba(30,35,25,.08);
          flex-shrink: 0;
        }
        .mt-row.in-folder {
          background: transparent; backdrop-filter: none; -webkit-backdrop-filter: none;
          box-shadow: none; border-radius: 0;
          border-top: 1px solid rgba(0,0,0,.05);
        }
        .mt-row-main {
          flex: 1; min-width: 0;
          display: flex; flex-direction: column; gap: 3px;
          padding: 11px 4px 11px 14px;
          background: none; border: none; border-radius: 13px;
          text-align: left; font-family: inherit; cursor: pointer;
        }
        .mt-row.in-folder .mt-row-main { padding-left: 0; }
        .mt-row-main:active { background: rgba(255,182,193,.12); }
        .mt-row-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
        .mt-row .mt-note-title { font-size: .9rem; font-weight: 700; color: #3d3438; }
        .mt-shared { flex-shrink: 0; display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 6px; background: color-mix(in srgb, #ff8da1 16%, transparent); color: #ff8da1; }
        .mt-date { flex-shrink: 0; font-size: .72rem; color: #9a8d90; font-variant-numeric: tabular-nums; }
        .mt-preview {
          font-size: .78rem; color: #8a7d80; line-height: 1.45;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .mt-row { position: relative; }
        .mt-row.menu-open { z-index: 30; }
        .mt-pinmark { flex-shrink: 0; align-self: center; display: inline-grid; color: #ff8da1; }
        .mt-more {
          width: 44px; flex-shrink: 0;
          display: grid; place-items: center;
          background: none; border: none; border-radius: 13px;
          color: #9a8d90; cursor: pointer;
        }
        .mt-more.on, .mt-more:active { background: rgba(255,182,193,.14); }
        .mt-menu-backdrop { position: fixed; inset: 0; z-index: 2400; }
        .mt-menu {
          position: fixed; z-index: 2401;
          min-width: 180px; padding: 6px; border-radius: 14px;
          background: var(--background, #fffdf6); border: 1px solid var(--border, rgba(0,0,0,.08));
          box-shadow: 0 8px 28px rgba(0,0,0,.14);
        }
        .mt-mi {
          width: 100%; display: flex; align-items: center; gap: 10px;
          height: 42px; padding: 0 10px; border: none; background: none; border-radius: 9px;
          color: var(--foreground, #3d3438); font: inherit; font-size: .88rem; text-align: left; cursor: pointer;
        }
        .mt-mi:active { background: rgba(255,182,193,.14); }
        .mt-mi.danger { color: #e53e3e; }
      `}</style>
    </div>
  );
}
