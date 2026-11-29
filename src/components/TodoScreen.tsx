'use client';

// ToDo タブ。
//   - グループ（「学校」「買い物」など）でタスクを分ける。上のチップで1つのグループ
//     だけを表示でき、「すべて」ではグループごとに見出し付きで並ぶ（折りたたみ可）。
//   - タスクの文字はタップでその場で書き換え。「…」から ピン留め / 日付 /
//     グループの移動 / 削除。
//   - 完了したタスクは消さずに下の「完了」へ。
// グループは db.todoGroups（syncId で同期）、タスクは todo.groupId でそれを指す。

import { useState, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft, Plus, Pin, Check, Trash2, CalendarDays, List as ListIcon,
  ChevronLeft, ChevronRight, ChevronDown, MoreHorizontal, FolderInput,
  Pencil, ArrowUp, ArrowDown, X,
} from 'lucide-react';
import { db, newSyncId } from '@/lib/db';
import type { Todo, TodoGroup } from '@/lib/db';
import { useT } from '@/lib/i18n';
import { getAppLang } from '@/lib/appLang';
import { AmbientOverlay, useCharacterSkin } from './CharacterSkinContext';

const ALL = '__all__';
const COLLAPSE_KEY = 'lily_todo_collapsed';
const FILTER_KEY = 'lily_todo_filter';

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function weekdayLabels(): string[] {
  return getAppLang() === 'en' ? WEEKDAYS_EN : WEEKDAYS_JA;
}
function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}
function fmtDayLabel(iso: string): string {
  const d = parseIso(iso);
  return `${d.getMonth() + 1}/${d.getDate()} (${weekdayLabels()[d.getDay()]})`;
}
function fmtMonthTitle(d: Date): string {
  return getAppLang() === 'en'
    ? `${MONTHS_EN[d.getMonth()]} ${d.getFullYear()}`
    : `${d.getFullYear()}年 ${d.getMonth() + 1}月`;
}
function startOfWeek(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - x.getDay());
  return x;
}
function addDaysIso(iso: string, n: number): string {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}

function loadCollapsed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch { return []; }
}
function loadFilter(): string {
  try { return localStorage.getItem(FILTER_KEY) || ALL; } catch { return ALL; }
}
function saveLocal(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

// pending: pinned first, then newest first
const byPending = (a: Todo, b: Todo) =>
  a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.createdAt - a.createdAt;

// ── writes (module level: every change stamps updatedAt for sync) ──
async function softDeleteTodos(ids: number[]) {
  const now = Date.now();
  await Promise.all(ids.map(id => db.todos.update(id, { deletedAt: now, updatedAt: now })));
}
async function addTodo(text: string, groupId: string, dueDate?: string) {
  const v = text.trim();
  if (!v) return;
  const now = Date.now();
  await db.todos.add({ text: v, done: false, pinned: false, createdAt: now, updatedAt: now, groupId, ...(dueDate ? { dueDate } : {}) });
}
function patchTodo(td: Todo, changes: Partial<Todo>) {
  return db.todos.update(td.id!, { ...changes, updatedAt: Date.now() });
}
async function addTodoGroup(name: string, order: number): Promise<string> {
  const now = Date.now();
  const syncId = newSyncId();
  await db.todoGroups.add({ syncId, name, order, createdAt: now, updatedAt: now });
  return syncId;
}
function renameTodoGroup(g: TodoGroup, name: string) {
  return db.todoGroups.update(g.id!, { name, updatedAt: Date.now() });
}
/** Swap group `i` with its neighbour `i + dir`, re-numbering all orders 1..n. */
async function moveTodoGroup(groups: TodoGroup[], i: number, dir: -1 | 1) {
  if (!groups[i + dir]) return;
  const now = Date.now();
  const next = groups.map((x, k) => ({ x, order: k + 1 }));
  next[i].order = i + dir + 1;
  next[i + dir].order = i + 1;
  await db.transaction('rw', db.todoGroups, async () => {
    for (const { x, order } of next) if (x.order !== order) await db.todoGroups.update(x.id!, { order, updatedAt: now });
  });
}
/** Delete a group; its tasks move to グループなし ('' so it syncs). */
async function removeTodoGroup(g: TodoGroup) {
  const now = Date.now();
  await db.transaction('rw', db.todoGroups, db.todos, async () => {
    await db.todoGroups.update(g.id!, { deletedAt: now, updatedAt: now });
    const inside = await db.todos.filter(x => x.groupId === g.syncId).toArray();
    for (const x of inside) await db.todos.update(x.id!, { groupId: '', updatedAt: now });
  });
}

type MenuInit =
  | { kind: 'todo'; id: number; mode: 'main' | 'move' }
  | { kind: 'group'; id: string };
type Menu = MenuInit & { up: boolean };

interface TodoScreenProps {
  onGoBack: () => void;
}

export default function TodoScreen({ onGoBack }: TodoScreenProps) {
  const t = useT();
  const { homeBackgroundSrc } = useCharacterSkin();

  const todos = useLiveQuery<Todo[]>(() => db.todos.filter(x => !x.deletedAt).toArray()) ?? [];
  const groups = useLiveQuery<TodoGroup[]>(() =>
    db.todoGroups.filter(g => !g.deletedAt).toArray()
      .then(gs => gs.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)),
  ) ?? [];

  const [view, setView] = useState<'list' | 'calendar'>('list');
  const [filter, setFilterState] = useState<string>(loadFilter);
  const [collapsed, setCollapsed] = useState<string[]>(loadCollapsed);
  const [newText, setNewText] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [menu, setMenu] = useState<Menu | null>(null);
  const [groupDraft, setGroupDraft] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [addIn, setAddIn] = useState<string | null>(null);
  const [addInText, setAddInText] = useState('');
  const [showDone, setShowDone] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const groupIds = new Set(groups.map(g => g.syncId));
  const groupOf = (td: Todo) => (td.groupId && groupIds.has(td.groupId) ? td.groupId : '');
  const groupName = (id: string) => groups.find(g => g.syncId === id)?.name ?? '';
  // A remembered filter whose group was deleted (here or on another device) falls back to すべて.
  const active = filter !== ALL && groupIds.has(filter) ? filter : ALL;
  const setFilter = (f: string) => { setFilterState(f); saveLocal(FILTER_KEY, f); setMenu(null); };

  const todayIso = isoOf(new Date());
  const pendingIn = (gid: string) => todos.filter(x => !x.done && groupOf(x) === gid).sort(byPending);
  const totalPending = todos.filter(x => !x.done).length;
  const doneList = todos
    .filter(x => x.done && (active === ALL || groupOf(x) === active))
    .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));

  const addTask = addTodo;
  const patch = patchTodo;
  const toggleDone = (td: Todo) => patchTodo(td, { done: !td.done });

  const submitNew = async () => {
    await addTask(newText, active === ALL ? '' : active);
    setNewText('');
  };
  const submitAddIn = async () => {
    if (addIn === null) return;
    await addTask(addInText, addIn);
    setAddInText('');
  };

  const startEdit = (td: Todo) => { setMenu(null); setEditingId(td.id!); setEditText(td.text); };
  const commitEdit = async (td: Todo) => {
    const v = editText.trim();
    setEditingId(null);
    if (v && v !== td.text) await patch(td, { text: v });
  };

  const createGroup = async () => {
    const name = (groupDraft ?? '').trim();
    setGroupDraft(null);
    if (!name) return;
    const order = groups.reduce((m, g) => Math.max(m, g.order), 0) + 1;
    setFilter(await addTodoGroup(name, order));
  };
  const commitRename = async (g: TodoGroup) => {
    const name = renameText.trim();
    setRenaming(null);
    if (name && name !== g.name) await renameTodoGroup(g, name);
  };
  const moveGroup = async (g: TodoGroup, dir: -1 | 1) => {
    // Re-numbers every group so equal orders (e.g. from two devices) can't get stuck.
    await moveTodoGroup(groups, groups.findIndex(x => x.syncId === g.syncId), dir);
    setMenu(null);
  };
  const deleteGroup = async (g: TodoGroup) => {
    setMenu(null);
    if (!confirm(t('グループ「{name}」を削除しますか？中のタスクは「グループなし」に移ります。', { name: g.name }))) return;
    await removeTodoGroup(g);
  };
  const toggleCollapse = (gid: string) => {
    setCollapsed(prev => {
      const next = prev.includes(gid) ? prev.filter(x => x !== gid) : [...prev, gid];
      saveLocal(COLLAPSE_KEY, JSON.stringify(next));
      return next;
    });
  };
  // Open a "…" menu; open it upwards when the button sits low on the screen.
  const openMenu = (e: React.MouseEvent, m: MenuInit) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const up = r.bottom > window.innerHeight - 280;
    setMenu({ ...m, up });
  };

  // ── calendar (予定表) — week view ──
  const [selDay, setSelDay] = useState<string>(todayIso);
  const [weekStart, setWeekStart] = useState<string>(() => isoOf(startOfWeek(new Date())));
  const [calText, setCalText] = useState('');
  const weekTouchX = useRef(0);
  const prevWeek = () => setWeekStart(w => addDaysIso(w, -7));
  const nextWeek = () => setWeekStart(w => addDaysIso(w, 7));
  const goThisWeek = () => { setWeekStart(isoOf(startOfWeek(new Date()))); setSelDay(todayIso); };
  const dueByDay = new Map<string, Todo[]>();
  for (const td of todos) {
    if (!td.dueDate) continue;
    const arr = dueByDay.get(td.dueDate) ?? [];
    arr.push(td);
    dueByDay.set(td.dueDate, arr);
  }
  const selDayTodos = (dueByDay.get(selDay) ?? []).slice().sort((a, b) => (a.done === b.done ? byPending(a, b) : a.done ? 1 : -1));
  const weekDays: string[] = [];
  for (let i = 0; i < 7; i++) weekDays.push(addDaysIso(weekStart, i));
  const weekMid = parseIso(addDaysIso(weekStart, 3));

  const dueText = (iso: string) => {
    if (iso === todayIso) return t('今日');
    if (iso === addDaysIso(todayIso, 1)) return t('明日');
    const d = parseIso(iso);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };

  // Sections of the list view, as plain data (mapped inline below).
  const sections: { gid: string; group: TodoGroup | null; items: Todo[] }[] = active === ALL
    ? [
        { gid: '', group: null, items: pendingIn('') },
        ...groups.map(g => ({ gid: g.syncId, group: g, items: pendingIn(g.syncId) })),
      ]
    : [{ gid: active, group: null, items: pendingIn(active) }];
  const listEmpty = sections.every(s => s.items.length === 0) && (active !== ALL || groups.length === 0);

  // One task row (used by the list sections and the 完了 list).
  const rows = (items: Todo[], showGroup: boolean, showDate = true) => items.map(todo => {
    const m = menu?.kind === 'todo' && menu.id === todo.id ? menu : null;
    const overdue = !!todo.dueDate && !todo.done && todo.dueDate < todayIso;
    const gname = showGroup ? groupName(groupOf(todo)) : '';
    return (
      <div key={todo.id} className={`tdo-row${todo.done ? ' done' : ''}${m ? ' menu-open' : ''}`}>
        <button
          className={`tdo-check${todo.done ? ' on' : ''}`}
          onClick={() => void toggleDone(todo)}
          aria-label={t(todo.done ? '未完了に戻す' : '完了にする')}
        >
          {todo.done && <Check size={13} strokeWidth={3.2} />}
        </button>
        {editingId === todo.id ? (
          <input
            className="tdo-edit"
            autoFocus
            value={editText}
            onChange={e => setEditText(e.target.value)}
            onBlur={() => void commitEdit(todo)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
              if (e.key === 'Escape') setEditingId(null);
            }}
            aria-label={t('タスクを編集')}
          />
        ) : (
          <button className="tdo-body" onClick={() => startEdit(todo)}>
            <span className="tdo-text">{todo.text}</span>
            {((showDate && todo.dueDate) || gname || todo.pinned) && (
              <span className="tdo-meta">
                {todo.pinned && <span className="tdo-tag pin"><Pin size={10} fill="currentColor" />{t('ピン留め')}</span>}
                {showDate && todo.dueDate && (
                  <span className={`tdo-tag${overdue ? ' late' : ''}`}>
                    <CalendarDays size={10} />{dueText(todo.dueDate)}{todo.startTime ? ` ${todo.startTime}` : ''}
                  </span>
                )}
                {gname && <span className="tdo-tag">{gname}</span>}
              </span>
            )}
          </button>
        )}
        <button
          className="tdo-more"
          onClick={e => (m ? setMenu(null) : openMenu(e, { kind: 'todo', id: todo.id!, mode: 'main' }))}
          aria-label={t('その他の操作')}
          aria-expanded={!!m}
        >
          <MoreHorizontal size={18} />
        </button>
        {m && (
          <div className={`tdo-menu${m.up ? ' up' : ''}`} role="menu">
            {m.mode === 'main' ? (
              <>
                <button className="tdo-mi" onClick={() => { void patch(todo, { pinned: !todo.pinned }); setMenu(null); }}>
                  <Pin size={16} />{todo.pinned ? t('ピンを外す') : t('ピン留め')}
                </button>
                <label className="tdo-mi tdo-mi-date">
                  <CalendarDays size={16} />
                  <span>{t('日付')}</span>
                  <input
                    type="date"
                    value={todo.dueDate ?? ''}
                    onChange={e => { void patch(todo, { dueDate: e.target.value }); }}
                  />
                </label>
                {todo.dueDate && (
                  <button className="tdo-mi" onClick={() => { void patch(todo, { dueDate: '' }); setMenu(null); }}>
                    <X size={16} />{t('日付を外す')}
                  </button>
                )}
                <button className="tdo-mi" onClick={() => setMenu({ ...m, mode: 'move' })}>
                  <FolderInput size={16} />{t('グループを移動')}
                </button>
                <button className="tdo-mi danger" onClick={() => { void softDeleteTodos([todo.id!]); setMenu(null); }}>
                  <Trash2 size={16} />{t('削除')}
                </button>
              </>
            ) : (
              <>
                <button className="tdo-mi muted" onClick={() => setMenu({ ...m, mode: 'main' })}>
                  <ChevronLeft size={16} />{t('戻る')}
                </button>
                {[{ syncId: '', name: t('グループなし') }, ...groups].map(g => (
                  <button
                    key={g.syncId || 'none'}
                    className={`tdo-mi${groupOf(todo) === g.syncId ? ' cur' : ''}`}
                    onClick={() => { void patch(todo, { groupId: g.syncId }); setMenu(null); }}
                  >
                    <span className="tdo-mi-check">{groupOf(todo) === g.syncId && <Check size={15} />}</span>{g.name}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    );
  });

  return (
    <div
      className={`tdo-root${homeBackgroundSrc ? ' has-skin-bg' : ''}`}
      style={homeBackgroundSrc
        ? { backgroundImage: `url(${homeBackgroundSrc})`, backgroundSize: 'cover', backgroundPosition: 'center' }
        : undefined}
    >
      <AmbientOverlay />

      {/* Header */}
      <div className="tdo-header">
        <button className="tdo-back" onClick={onGoBack} aria-label={t('戻る')}>
          <ArrowLeft size={17} strokeWidth={2.5} />
        </button>
        <span className="tdo-title">{t('タスク')}</span>
        <div className="tdo-viewtabs" role="tablist">
          <button role="tab" aria-selected={view === 'list'} className={`tdo-vtab${view === 'list' ? ' on' : ''}`} onClick={() => setView('list')} aria-label={t('リスト')}>
            <ListIcon size={16} strokeWidth={2.3} />
          </button>
          <button role="tab" aria-selected={view === 'calendar'} className={`tdo-vtab${view === 'calendar' ? ' on' : ''}`} onClick={() => setView('calendar')} aria-label={t('カレンダー')}>
            <CalendarDays size={16} strokeWidth={2.3} />
          </button>
        </div>
      </div>

      {view === 'list' && (
        <>
          {/* Groups */}
          <div className="tdo-chips" role="tablist" aria-label={t('グループ')}>
            <button className={`tdo-chip${active === ALL ? ' on' : ''}`} onClick={() => setFilter(ALL)}>
              {t('すべて')}<span className="tdo-chip-n">{totalPending}</span>
            </button>
            {groups.map(g => (
              <button key={g.syncId} className={`tdo-chip${active === g.syncId ? ' on' : ''}`} onClick={() => setFilter(g.syncId)}>
                {g.name}<span className="tdo-chip-n">{pendingIn(g.syncId).length}</span>
              </button>
            ))}
            {groupDraft !== null ? (
              <input
                className="tdo-chip-input"
                autoFocus
                value={groupDraft}
                placeholder={t('グループ名')}
                onChange={e => setGroupDraft(e.target.value)}
                onBlur={() => void createGroup()}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
                  if (e.key === 'Escape') setGroupDraft(null);
                }}
              />
            ) : (
              <button className="tdo-chip add" onClick={() => setGroupDraft('')}>
                <Plus size={14} strokeWidth={2.6} />{t('グループ')}
              </button>
            )}
          </div>

          {/* Add */}
          <div className="tdo-add">
            <input
              ref={inputRef}
              className="tdo-input"
              placeholder={active === ALL ? t('新しいタスクを追加...') : t('「{name}」に追加...', { name: groupName(active) })}
              value={newText}
              onChange={e => setNewText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submitNew(); }}
            />
            <button className="tdo-add-btn" onClick={() => void submitNew()} disabled={!newText.trim()} aria-label={t('追加')}>
              <Plus size={20} strokeWidth={2.6} />
            </button>
          </div>

          <div className="tdo-scroll">
            {listEmpty && (
              <div className="tdo-empty">
                <p className="tdo-empty-title">
                  {active !== ALL
                    ? t('このグループにはまだタスクがありません')
                    : doneList.length > 0 ? t('ぜんぶ終わりました') : t('タスクはまだありません')}
                </p>
                <p className="tdo-empty-sub">{t('上の入力欄から追加できます')}</p>
              </div>
            )}

            {sections.map(sec => {
              const g = sec.group;
              const isCollapsed = !!g && collapsed.includes(sec.gid);
              const gm = g && menu?.kind === 'group' && menu.id === g.syncId ? menu : null;
              if (!g && sec.items.length === 0) return null;
              return (
                <section key={sec.gid || 'none'} className="tdo-section">
                  {g && (
                    <div className={`tdo-ghead${gm ? ' menu-open' : ''}`}>
                      {renaming === g.syncId ? (
                        <input
                          className="tdo-edit tdo-gname-edit"
                          autoFocus
                          value={renameText}
                          onChange={e => setRenameText(e.target.value)}
                          onBlur={() => void commitRename(g)}
                          onKeyDown={e => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
                            if (e.key === 'Escape') setRenaming(null);
                          }}
                          aria-label={t('名前を変更')}
                        />
                      ) : (
                        <button className="tdo-gtoggle" onClick={() => toggleCollapse(g.syncId)} aria-expanded={!isCollapsed}>
                          <ChevronDown size={16} className={`tdo-chev${isCollapsed ? ' shut' : ''}`} />
                          <span className="tdo-gname">{g.name}</span>
                          <span className="tdo-gcount">{sec.items.length}</span>
                        </button>
                      )}
                      <button
                        className="tdo-more"
                        onClick={e => (gm ? setMenu(null) : openMenu(e, { kind: 'group', id: g.syncId }))}
                        aria-label={t('グループの操作')}
                        aria-expanded={!!gm}
                      >
                        <MoreHorizontal size={18} />
                      </button>
                      {gm && (
                        <div className={`tdo-menu${gm.up ? ' up' : ''}`} role="menu">
                          <button className="tdo-mi" onClick={() => { setMenu(null); setRenaming(g.syncId); setRenameText(g.name); }}>
                            <Pencil size={16} />{t('名前を変更')}
                          </button>
                          <button className="tdo-mi" onClick={() => setFilter(g.syncId)}>
                            <ListIcon size={16} />{t('このグループだけ表示')}
                          </button>
                          <button className="tdo-mi" disabled={groups[0]?.syncId === g.syncId} onClick={() => void moveGroup(g, -1)}>
                            <ArrowUp size={16} />{t('上へ移動')}
                          </button>
                          <button className="tdo-mi" disabled={groups[groups.length - 1]?.syncId === g.syncId} onClick={() => void moveGroup(g, 1)}>
                            <ArrowDown size={16} />{t('下へ移動')}
                          </button>
                          <button className="tdo-mi danger" onClick={() => void deleteGroup(g)}>
                            <Trash2 size={16} />{t('グループを削除')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {!isCollapsed && (
                    <div className="tdo-list">
                      {rows(sec.items, false)}
                      {g && (addIn === g.syncId ? (
                        <div className="tdo-row tdo-addin">
                          <span className="tdo-check ghost" />
                          <input
                            className="tdo-edit"
                            autoFocus
                            value={addInText}
                            placeholder={t('タスクを追加')}
                            onChange={e => setAddInText(e.target.value)}
                            onBlur={() => { if (!addInText.trim()) setAddIn(null); else void submitAddIn(); }}
                            onKeyDown={e => {
                              if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submitAddIn();
                              if (e.key === 'Escape') { setAddIn(null); setAddInText(''); }
                            }}
                          />
                        </div>
                      ) : (
                        <button className="tdo-addin-btn" onClick={() => { setAddIn(g.syncId); setAddInText(''); }}>
                          <Plus size={15} strokeWidth={2.4} />{t('タスクを追加')}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}

            {doneList.length > 0 && (
              <section className="tdo-section tdo-done">
                <div className="tdo-done-head">
                  <button className="tdo-gtoggle" onClick={() => setShowDone(v => !v)} aria-expanded={showDone}>
                    <ChevronDown size={16} className={`tdo-chev${showDone ? '' : ' shut'}`} />
                    <span className="tdo-gname">{t('完了')}</span>
                    <span className="tdo-gcount">{doneList.length}</span>
                  </button>
                  {showDone && (
                    <button className="tdo-clear" onClick={() => void softDeleteTodos(doneList.map(x => x.id!))}>
                      {t('完了したタスクを削除')}
                    </button>
                  )}
                </div>
                {showDone && <div className="tdo-list">{rows(doneList, active === ALL)}</div>}
              </section>
            )}
          </div>
        </>
      )}

      {/* ── Calendar (予定表) — week view ── */}
      {view === 'calendar' && (
        <div className="tdo-cal-scroll">
          <div className="tdo-cal-head">
            <button className="tdo-cal-nav" onClick={prevWeek} aria-label={t('前の週')}><ChevronLeft size={18} /></button>
            <button className="tdo-cal-title" onClick={goThisWeek}>{fmtMonthTitle(weekMid)}</button>
            <button className="tdo-cal-nav" onClick={nextWeek} aria-label={t('次の週')}><ChevronRight size={18} /></button>
          </div>
          <div
            className="tdo-week"
            onTouchStart={e => { weekTouchX.current = e.touches[0].clientX; }}
            onTouchEnd={e => {
              const dx = weekTouchX.current - e.changedTouches[0].clientX;
              if (dx > 45) nextWeek();
              else if (dx < -45) prevWeek();
            }}
          >
            {weekDays.map(iso => {
              const d = parseIso(iso);
              const list = dueByDay.get(iso);
              const undone = list ? list.filter(x => !x.done).length : 0;
              return (
                <button
                  key={iso}
                  className={`tdo-wday${iso === selDay ? ' sel' : ''}${iso === todayIso ? ' today' : ''}`}
                  onClick={() => setSelDay(iso)}
                >
                  <span className={`tdo-wday-wd${d.getDay() === 0 ? ' sun' : ''}${d.getDay() === 6 ? ' sat' : ''}`}>
                    {weekdayLabels()[d.getDay()]}
                  </span>
                  <span className="tdo-wday-num">{d.getDate()}</span>
                  {list?.length
                    ? <span className={`tdo-wday-dot${undone === 0 ? ' alldone' : ''}`}>{undone > 0 ? undone : '✓'}</span>
                    : <span className="tdo-wday-dot ph" />}
                </button>
              );
            })}
          </div>

          <div className="tdo-cal-day">
            <div className="tdo-cal-day-label">{fmtDayLabel(selDay)}{selDay === todayIso ? ` ・${t('今日')}` : ''}</div>
            <div className="tdo-add tdo-add-cal">
              <input
                className="tdo-input"
                placeholder={t('この日の予定を追加...')}
                value={calText}
                onChange={e => setCalText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) { void addTask(calText, '', selDay); setCalText(''); }
                }}
              />
              <button
                className="tdo-add-btn"
                onClick={() => { void addTask(calText, '', selDay); setCalText(''); }}
                disabled={!calText.trim()}
                aria-label={t('追加')}
              >
                <Plus size={20} strokeWidth={2.6} />
              </button>
            </div>
            {selDayTodos.length === 0
              ? <p className="tdo-cal-empty">{t('この日の予定はまだないよ')}</p>
              : <div className="tdo-list">{rows(selDayTodos, true, false)}</div>}
          </div>
        </div>
      )}

      {menu && <div className="tdo-menu-backdrop" onClick={() => setMenu(null)} />}

      <style jsx global>{`
        .tdo-root {
          flex: 1; display: flex; flex-direction: column; min-height: 0;
          background: var(--background); overflow: hidden; position: relative;
          /* content column: full width on phones, centred 760px on wide screens */
          --tdo-gutter: max(14px, calc((100% - 760px) / 2));
        }

        /* ── Header ── */
        .tdo-header {
          display: flex; align-items: center; gap: 10px;
          padding: 12px var(--tdo-gutter) 10px; flex-shrink: 0;
        }
        .tdo-back { width: 38px; height: 38px; border-radius: 12px; flex-shrink: 0; padding: 0; border: 1px solid var(--border); background: var(--accent); color: var(--foreground); display: flex; align-items: center; justify-content: center; cursor: pointer; }
        .tdo-back:active { opacity: .55; }
        .tdo-title { flex: 1; min-width: 0; font-size: 1.15rem; font-weight: 800; color: var(--foreground); }
        .tdo-viewtabs { display: flex; padding: 3px; gap: 2px; border-radius: 12px; background: var(--accent); border: 1px solid var(--border); }
        .tdo-vtab {
          width: 36px; height: 30px; border-radius: 9px; border: none; background: transparent;
          color: var(--fg-muted); display: grid; place-items: center; cursor: pointer; padding: 0;
        }
        .tdo-vtab.on { background: var(--background); color: var(--primary); box-shadow: 0 1px 3px rgba(0,0,0,.08); }

        /* ── Group chips ── */
        .tdo-chips {
          display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none;
          padding: 0 var(--tdo-gutter) 10px; flex-shrink: 0;
        }
        .tdo-chips::-webkit-scrollbar { display: none; }
        .tdo-chip {
          flex: none; display: inline-flex; align-items: center; gap: 6px;
          height: 34px; padding: 0 13px; border-radius: 99px;
          border: 1px solid var(--border); background: var(--background);
          color: var(--foreground); font: inherit; font-size: .84rem; font-weight: 600;
          cursor: pointer; white-space: nowrap;
        }
        .tdo-chip.on { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground, #fff); }
        .tdo-chip-n { font-size: .72rem; font-weight: 700; opacity: .7; }
        .tdo-chip.add { color: var(--fg-muted); border-style: dashed; gap: 4px; }
        .tdo-chip-input {
          flex: none; width: 140px; height: 34px; padding: 0 13px; border-radius: 99px;
          border: 1.5px solid var(--primary); background: var(--background); color: var(--foreground);
          font: inherit; font-size: .84rem; outline: none;
        }

        /* ── Add row ── */
        .tdo-add { display: flex; align-items: center; gap: 8px; padding: 0 var(--tdo-gutter) 12px; flex-shrink: 0; }
        .tdo-input {
          flex: 1; min-width: 0; height: 46px; padding: 0 14px;
          border: 1.5px solid var(--border); border-radius: 14px;
          background: var(--background); color: var(--foreground);
          font: inherit; font-size: .92rem; outline: none;
        }
        .tdo-input::placeholder { color: var(--fg-faint, var(--fg-muted)); }
        .tdo-input:focus { border-color: var(--primary); }
        .tdo-add-btn {
          width: 46px; height: 46px; border-radius: 14px; border: none; flex-shrink: 0;
          background: var(--primary); color: var(--primary-foreground, #fff);
          display: grid; place-items: center; cursor: pointer; padding: 0;
        }
        .tdo-add-btn:disabled { opacity: .3; cursor: default; }

        /* ── List ── */
        .tdo-scroll { flex: 1; overflow-y: auto; padding: 0 var(--tdo-gutter) 110px; -webkit-overflow-scrolling: touch; }
        .tdo-section { margin-bottom: 14px; }
        .tdo-list {
          border: 1px solid var(--border); border-radius: 14px; background: var(--background);
        }
        .tdo-list:empty { display: none; }
        .tdo-row {
          position: relative; display: flex; align-items: flex-start; gap: 10px;
          padding: 10px 6px 10px 12px; min-height: 50px;
        }
        .tdo-row + .tdo-row, .tdo-row + .tdo-addin-btn { border-top: 1px solid var(--border); }
        .tdo-row.menu-open { z-index: 30; }
        .tdo-check {
          width: 24px; height: 24px; margin-top: 3px; border-radius: 50%; flex-shrink: 0;
          border: 2px solid color-mix(in srgb, var(--fg-muted) 55%, transparent); background: transparent;
          display: grid; place-items: center; cursor: pointer; padding: 0; color: var(--primary-foreground, #fff);
        }
        .tdo-check.on { background: var(--primary); border-color: var(--primary); }
        .tdo-check.ghost { border-style: dashed; cursor: default; }
        .tdo-body {
          flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px;
          border: none; background: none; padding: 4px 0; text-align: left; cursor: text;
          font: inherit; color: var(--foreground);
        }
        .tdo-text { font-size: .94rem; line-height: 1.4; word-break: break-word; white-space: pre-wrap; }
        .tdo-row.done .tdo-text { text-decoration: line-through; color: var(--fg-muted); }
        .tdo-meta { display: flex; flex-wrap: wrap; gap: 6px; }
        .tdo-tag {
          display: inline-flex; align-items: center; gap: 3px;
          font-size: .7rem; font-weight: 600; color: var(--fg-muted);
        }
        .tdo-tag.late { color: #e53e3e; }
        .tdo-tag.pin { color: var(--primary); }
        .tdo-edit {
          flex: 1; min-width: 0; height: 34px; padding: 0 10px; margin: 0;
          border: 1.5px solid var(--primary); border-radius: 10px;
          background: var(--background); color: var(--foreground);
          font: inherit; font-size: .94rem; outline: none;
        }
        .tdo-more {
          width: 36px; height: 36px; flex-shrink: 0; border: none; background: none; border-radius: 10px;
          color: var(--fg-muted); display: grid; place-items: center; cursor: pointer; padding: 0;
        }
        .tdo-more:active, .tdo-more[aria-expanded="true"] { background: var(--accent); }
        .tdo-addin-btn {
          width: 100%; display: flex; align-items: center; gap: 8px;
          padding: 12px 14px; border: none; background: none; border-radius: 0 0 14px 14px;
          color: var(--fg-muted); font: inherit; font-size: .86rem; cursor: pointer; text-align: left;
        }
        .tdo-list > .tdo-addin-btn:only-child { border-radius: 14px; }
        .tdo-addin { align-items: center; }
        .tdo-addin .tdo-check { margin-top: 0; }

        /* ── Group header ── */
        .tdo-ghead { position: relative; display: flex; align-items: center; gap: 4px; padding: 2px 0 6px; }
        .tdo-ghead.menu-open { z-index: 30; }
        .tdo-gtoggle {
          flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px;
          border: none; background: none; padding: 6px 2px; cursor: pointer;
          font: inherit; color: var(--foreground); text-align: left;
        }
        .tdo-chev { flex-shrink: 0; color: var(--fg-muted); transition: transform .15s; }
        .tdo-chev.shut { transform: rotate(-90deg); }
        .tdo-gname { font-size: .92rem; font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .tdo-gcount { font-size: .76rem; font-weight: 700; color: var(--fg-muted); }
        .tdo-gname-edit { height: 36px; }

        /* ── Done ── */
        .tdo-done-head { display: flex; align-items: center; gap: 8px; padding: 2px 0 6px; }
        .tdo-clear { border: none; background: none; padding: 6px 4px; font: inherit; font-size: .78rem; font-weight: 700; color: #e53e3e; cursor: pointer; }

        /* ── Menu ── */
        .tdo-menu-backdrop { position: fixed; inset: 0; z-index: 20; }
        .tdo-menu {
          position: absolute; right: 4px; top: calc(100% - 4px); z-index: 31;
          min-width: 200px; max-width: calc(100vw - 40px); max-height: 60vh; overflow-y: auto;
          padding: 6px; border-radius: 14px;
          background: var(--background); border: 1px solid var(--border);
          box-shadow: 0 8px 28px rgba(0,0,0,.14);
        }
        .tdo-menu.up { top: auto; bottom: calc(100% - 4px); }
        .tdo-mi {
          width: 100%; display: flex; align-items: center; gap: 10px;
          height: 42px; padding: 0 10px; border: none; background: none; border-radius: 9px;
          color: var(--foreground); font: inherit; font-size: .88rem; text-align: left; cursor: pointer;
        }
        .tdo-mi:active { background: var(--accent); }
        .tdo-mi:disabled { opacity: .35; cursor: default; }
        .tdo-mi.danger { color: #e53e3e; }
        .tdo-mi.muted { color: var(--fg-muted); }
        .tdo-mi.cur { font-weight: 700; color: var(--primary); }
        .tdo-mi-check { width: 16px; display: grid; place-items: center; flex-shrink: 0; }
        .tdo-mi-date span { flex: 1; }
        .tdo-mi-date input {
          border: 1px solid var(--border); border-radius: 8px; padding: 4px 6px;
          background: var(--background); color: var(--foreground); font: inherit; font-size: .82rem;
        }

        /* ── Empty ── */
        .tdo-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 48px 0 24px; text-align: center; }
        .tdo-empty-title { margin: 0; font-size: .92rem; font-weight: 700; color: var(--foreground); }
        .tdo-empty-sub { margin: 0; font-size: .76rem; color: var(--fg-muted); }

        /* ── Calendar (予定表) ── */
        .tdo-cal-scroll { flex: 1; overflow-y: auto; padding: 0 var(--tdo-gutter) 110px; -webkit-overflow-scrolling: touch; }
        .tdo-cal-head { display: flex; align-items: center; justify-content: space-between; padding: 2px 0 12px; }
        .tdo-cal-title {
          font-size: 1rem; font-weight: 800; color: var(--foreground);
          background: none; border: none; cursor: pointer; font-family: inherit; padding: 4px 10px; border-radius: 9px;
        }
        .tdo-cal-nav {
          width: 34px; height: 34px; border-radius: 10px; border: 1px solid var(--border); background: var(--accent);
          display: grid; place-items: center; cursor: pointer; color: var(--foreground); padding: 0;
        }
        .tdo-week { display: grid; grid-template-columns: repeat(7, 1fr); gap: 5px; touch-action: pan-y; }
        .tdo-wday {
          display: flex; flex-direction: column; align-items: center; gap: 3px;
          padding: 8px 0 7px; border-radius: 12px; cursor: pointer; font-family: inherit;
          border: 1.5px solid transparent; background: var(--accent);
        }
        .tdo-wday.today .tdo-wday-num { color: var(--primary); }
        .tdo-wday.sel { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 12%, transparent); }
        .tdo-wday-wd { font-size: .6rem; font-weight: 700; color: var(--fg-muted); }
        .tdo-wday-wd.sun { color: #e53e3e; }
        .tdo-wday-wd.sat { color: #3b82f6; }
        .tdo-wday-num { font-size: 1rem; font-weight: 800; color: var(--foreground); line-height: 1; }
        .tdo-wday-dot {
          min-width: 16px; height: 16px; border-radius: 99px; padding: 0 4px;
          background: var(--primary); color: var(--primary-foreground, #fff);
          font-size: .6rem; font-weight: 800; display: grid; place-items: center;
        }
        .tdo-wday-dot.alldone { background: var(--fg-muted); }
        .tdo-wday-dot.ph { background: transparent; }
        .tdo-cal-day { margin-top: 18px; }
        .tdo-cal-day-label { font-size: .82rem; font-weight: 800; color: var(--foreground); padding: 0 2px 8px; }
        .tdo-add-cal { padding: 0 0 12px; }
        .tdo-cal-empty { text-align: center; font-size: .78rem; color: var(--fg-muted); padding: 14px 0; margin: 0; }

        /* スキン背景が敷かれているとき: 文字の下を不透明にして読みやすく */
        .tdo-root.has-skin-bg .tdo-ghead,
        .tdo-root.has-skin-bg .tdo-done-head,
        .tdo-root.has-skin-bg .tdo-empty,
        .tdo-root.has-skin-bg .tdo-cal-day-label {
          background: color-mix(in srgb, var(--background) 90%, transparent); border-radius: 10px; padding-left: 8px;
        }
      `}</style>
    </div>
  );
}
