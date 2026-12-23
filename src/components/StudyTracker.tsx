'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Play, Square, Plus, Trash2, BarChart2, Timer, ArrowLeft,
  Book, FileText, Newspaper, Sparkles, Settings as SettingsIcon, GraduationCap,
  Flame, X, ChevronLeft, ChevronRight, Zap, Pencil, Check, Palette,
} from 'lucide-react';
import { db, newSyncId, softDeleteSession, softDeleteCategory } from '@/lib/db';
import type { StudyCategory, StudySession } from '@/lib/db';
import StudyGreeting from './StudyGreeting';
import TrophyRoom from './TrophyRoom';
import StudyProfileModal from './StudyProfileModal';
import StudyThemeModal from './StudyThemeModal';
import { getLevelInfo, fmtHoursShort, fxSpecFor, tierName } from '@/lib/level';
import { getStudyThemeId, resolveLook, themeById, STUDY_THEME_EVENT } from '@/lib/studyThemes';
import LevelIcon from './LevelIcon';
import CardAlbum from './level/CardAlbum';
import { badgeById, BADGES } from '@/lib/badges';
import { getFavoriteEmblems, setFavoriteEmblems, MAX_FAVORITE_EMBLEMS } from '@/lib/favoriteEmblems';
import { useT } from '@/lib/i18n';
import { getAppLang } from '@/lib/appLang';
import { AmbientOverlay, useCharacterSkin } from './CharacterSkinContext';

// ── Constants ─────────────────────────────────────────────────────────────────
const LS_KEY_START     = 'study_timer_start';
const LS_KEY_RUNNING   = 'study_timer_running';
const LS_KEY_CAT       = 'study_selected_category_id';
const LS_KEY_CAT_NAME  = 'study_cat_name';
const LS_KEY_CAT_COLOR = 'study_cat_color';

const PRESET_COLORS = [
  '#6366f1', '#10b981', '#f59e0b', '#ef4444',
  '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16',
  '#f97316', '#64748b',
];

// ── Utilities ─────────────────────────────────────────────────────────────────
function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function dateStrFor(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function fmtClock(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

function fmtDur(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (getAppLang() === 'en') {
    if (h > 0) return `${h}h${m > 0 ? ' ' + m + 'm' : ''}`;
    if (m > 0) return `${m}m`;
    return secs > 0 ? `${secs}s` : '0m';
  }
  if (h > 0) return `${h}時間${m > 0 ? m + '分' : ''}`;
  if (m > 0) return `${m}分`;
  return secs > 0 ? `${secs}秒` : '0分';
}

function fmtDateTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

function pastDays(n: number, offset: number = 0): string[] {
  const today = new Date(todayStr() + 'T00:00:00');
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (n - 1 - i) - (offset * n));
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  });
}

function shortLabel(ds: string): string {
  const d = new Date(ds + 'T00:00:00');
  return `${d.getMonth()+1}/${d.getDate()}`;
}

// ── Stats bucket helpers ───────────────────────────────────────────────────────
type BucketSeg = { name: string; color: string; secs: number };
type Bucket    = { label: string; current: boolean; segs: BucketSeg[]; total: number; start: string; end: string };

function toYMD(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function segsFrom(list: StudySession[]): BucketSeg[] {
  const map = new Map<string, BucketSeg>();
  for (const s of list) {
    const key = s.categoryName ?? 'none';
    const prev = map.get(key);
    if (prev) prev.secs += s.duration;
    else map.set(key, { name: s.categoryName ?? 'なし', color: s.categoryColor ?? '#94a3b8', secs: s.duration });
  }
  return [...map.values()].sort((a, b) => b.secs - a.secs);
}

function makeDayBuckets(sessions: StudySession[], offset: number): Bucket[] {
  const base = new Date(todayStr() + 'T00:00:00');
  const td = todayStr();
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base);
    d.setDate(d.getDate() - (6 - i) - offset * 7);
    const start = toYMD(d);
    const segs = segsFrom(sessions.filter(s => s.date === start));
    return { label: `${d.getMonth()+1}/${d.getDate()}`, current: start === td, segs, total: segs.reduce((a, s) => a + s.secs, 0), start, end: start };
  });
}

function makeWeekBuckets(sessions: StudySession[], offset: number): Bucket[] {
  const base = new Date(todayStr() + 'T00:00:00');
  const td = todayStr();
  return Array.from({ length: 4 }, (_, i) => {
    const endD = new Date(base);
    endD.setDate(endD.getDate() - (3 - i) * 7 - offset * 28);
    const startD = new Date(endD);
    startD.setDate(startD.getDate() - 6);
    const start = toYMD(startD); const end = toYMD(endD);
    const segs = segsFrom(sessions.filter(s => s.date >= start && s.date <= end));
    return { label: `${startD.getMonth()+1}/${startD.getDate()}〜`, current: td >= start && td <= end, segs, total: segs.reduce((a, s) => a + s.secs, 0), start, end };
  });
}

function makeMonthBuckets(sessions: StudySession[], offset: number): Bucket[] {
  const base = new Date(todayStr() + 'T00:00:00');
  const tdYM = `${base.getFullYear()}-${String(base.getMonth()+1).padStart(2,'0')}`;
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(base.getFullYear(), base.getMonth() - (11 - i) - offset * 12, 1);
    const y = d.getFullYear(); const m = d.getMonth() + 1;
    const start = `${y}-${String(m).padStart(2,'0')}-01`;
    const lastDay = new Date(y, m, 0).getDate();
    const end = `${y}-${String(m).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;
    const segs = segsFrom(sessions.filter(s => s.date >= start && s.date <= end));
    const bYM = `${y}-${String(m).padStart(2,'0')}`;
    const EN_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const label = getAppLang() === 'en' ? EN_MONTHS[m - 1] : `${m}月`;
    return { label, current: tdYM === bYM, segs, total: segs.reduce((a, s) => a + s.secs, 0), start, end };
  });
}

function calcStreak(dates: Set<string>): number {
  const today = new Date(todayStr() + 'T00:00:00');
  let streak = 0;
  for (let i = 0; i < 366; i++) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    const ds = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    if (dates.has(ds)) {
      streak++;
    } else if (i === 0) {
      continue;
    } else {
      break;
    }
  }
  return streak;
}

// ── Props ─────────────────────────────────────────────────────────────────────
export interface StudyTrackerProps {
  onSwitchTab?: (tab: string) => void;
  onOpenSettings: () => void;
  onOpenFocus?: () => void;
}

// Modal to pick up to MAX_FAVORITE_EMBLEMS earned badges to feature on the
// study tab. Tap to toggle; the order tapped is the display order.
function EmblemPicker({
  earned, initial, onSave, onClose,
}: {
  earned: typeof BADGES;
  initial: string[];
  onSave: (ids: string[]) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [selected, setSelected] = useState<string[]>(initial.filter(id => earned.some(b => b.id === id)));
  const toggle = (id: string) => {
    setSelected(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length >= MAX_FAVORITE_EMBLEMS) return prev; // cap reached
      return [...prev, id];
    });
  };
  return (
    <div className="emp-overlay" onClick={onClose}>
      <div className="emp-sheet" onClick={e => e.stopPropagation()}>
        <div className="emp-head">
          <span className="emp-title">{t('飾るエンブレムを選ぶ')}</span>
          <span className="emp-count">{selected.length} / {MAX_FAVORITE_EMBLEMS}</span>
          <button className="emp-close" onClick={onClose} title={t('閉じる')}><X size={18} /></button>
        </div>
        {earned.length === 0 ? (
          <p className="emp-empty">{t('まだ獲得したバッジがないよ。勉強を記録して集めよう！')}</p>
        ) : (
          <div className="emp-grid">
            {earned.map(b => {
              const on = selected.includes(b.id);
              const rank = selected.indexOf(b.id);
              return (
                <button key={b.id} className={`emp-item${on ? ' on' : ''}`} onClick={() => toggle(b.id)} title={t(b.title)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={b.image} alt={t(b.title)} className="emp-img" />
                  {on && <span className="emp-rank">{rank + 1}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div className="emp-actions">
          <button className="emp-save" onClick={() => onSave(selected)}>{t('決定')}</button>
        </div>
        <style jsx>{`
          .emp-overlay { position:fixed; inset:0; z-index:400; background:rgba(0,0,0,0.5); display:flex; align-items:flex-end; justify-content:center; }
          .emp-sheet { width:100%; max-width:520px; max-height:80vh; display:flex; flex-direction:column; background:var(--background); border-radius:20px 20px 0 0; padding:16px; animation:emp-up .22s cubic-bezier(.32,.72,0,1); }
          @keyframes emp-up { from { transform:translateY(100%); } to { transform:translateY(0); } }
          .emp-head { display:flex; align-items:center; gap:8px; margin-bottom:12px; }
          .emp-title { font-size:0.95rem; font-weight:800; color:var(--foreground); }
          .emp-count { font-size:0.78rem; font-weight:700; color:var(--primary); background:color-mix(in srgb,var(--primary) 12%,transparent); border-radius:99px; padding:2px 10px; }
          .emp-close { margin-left:auto; background:none; border:none; color:var(--fg-muted); cursor:pointer; display:flex; }
          .emp-empty { font-size:0.85rem; color:var(--fg-muted); text-align:center; padding:28px 0; }
          .emp-grid { flex:1; overflow-y:auto; display:grid; grid-template-columns:repeat(auto-fill,minmax(64px,1fr)); gap:10px; padding:2px; }
          .emp-item { position:relative; aspect-ratio:1; border-radius:12px; border:2px solid var(--border); background:transparent; cursor:pointer; padding:5px; transition:border-color .12s, transform .1s; }
          .emp-item.on { border-color:var(--primary); background:color-mix(in srgb,var(--primary) 10%,transparent); }
          .emp-item:active { transform:scale(0.94); }
          .emp-img { width:100%; height:100%; object-fit:contain; }
          .emp-rank { position:absolute; top:-6px; right:-6px; width:20px; height:20px; border-radius:50%; background:var(--primary); color:#fff; font-size:0.7rem; font-weight:800; display:flex; align-items:center; justify-content:center; }
          .emp-actions { display:flex; justify-content:flex-end; margin-top:12px; }
          .emp-save { background:var(--primary); color:#fff; border:none; border-radius:12px; padding:10px 28px; font-size:0.9rem; font-weight:700; cursor:pointer; }
        `}</style>
      </div>
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────
// エリート以降で学習タブ全体に舞わせる光の粒。Math.random は使わず、
// 黄金角で決め打ちして SSR と CSR がズレないようにする。
const AMB_MOTES = Array.from({ length: 22 }, (_, i) => ({
  left: +((i * 137.508) % 100).toFixed(2),
  size: 2 + ((i * 5) % 5),
  delay: +(((i * 17) % 40) / 2).toFixed(2),
  dur: +(9 + ((i * 13) % 11)).toFixed(2),
  drift: ((i % 5) - 2) * 26,
}));

export default function StudyTracker({ onSwitchTab, onOpenSettings, onOpenFocus }: StudyTrackerProps) {
  const t = useT();
  const { homeBackgroundSrc } = useCharacterSkin();
  const [view, setView] = useState<'timer' | 'stats' | 'total'>('timer');
  const [period, setPeriod]   = useState<'7d' | '30d' | '1y'>('7d');
  const [offset, setOffset]   = useState(0);
  const [selectedBucket, setSelectedBucket] = useState<number | null>(null);

  // Trophy room + profile modal
  const [showTrophy, setShowTrophy] = useState(false);
  const [showProfile, setShowProfile] = useState(false);

  // Favorite emblems showcase (up to 5 earned badges the user chooses to feature)
  const [showEmblemPicker, setShowEmblemPicker] = useState(false);
  // 見た目テーマ（演出の色）。段位は強さを、テーマは色を担当する。
  const [themeId, setThemeId] = useState(getStudyThemeId);
  const [showTheme, setShowTheme] = useState(false);
  const [favEmblems, setFavEmblems] = useState<string[]>([]);
  useEffect(() => {
    const refresh = () => setFavEmblems(getFavoriteEmblems());
    refresh();
    window.addEventListener('lily-favorite-emblems-changed', refresh);
    return () => window.removeEventListener('lily-favorite-emblems-changed', refresh);
  }, []);

  // Timer
  const [timerMode, setTimerMode] = useState<'stopwatch' | 'pomodoro'>('stopwatch');
  const [isRunning, setIsRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const startTsRef = useRef<number | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Category
  const [selectedCatId, setSelectedCatId] = useState<number | null>(null);
  const [showAddCat, setShowAddCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState(PRESET_COLORS[0]);
  const [editCats, setEditCats] = useState(false);

  // Recent sessions editing & swipe-to-delete
  const [editingSessionId, setEditingSessionId] = useState<number | null>(null);
  const [editingDate, setEditingDate] = useState('');
  const [editingStart, setEditingStart] = useState('');
  const [editingEnd, setEditingEnd] = useState('');
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [swipedId, setSwipedId] = useState<number | null>(null);
  const touchStartX = useRef(0);

  // DB
  const categories = useLiveQuery(() => db.studyCategories.orderBy('createdAt').filter(c => !c.deletedAt).toArray(), []) ?? [];
  const sessions = useLiveQuery(() => db.studySessions.orderBy('startTime').filter(s => !s.deletedAt).toArray(), []) ?? [];
  const earnedBadges = useLiveQuery(() => db.earnedBadges.toArray(), []) ?? [];

  // テーマは別タブ／別画面から変わることもあるので、イベントで拾い直す。
  useEffect(() => {
    const onCh = () => setThemeId(getStudyThemeId());
    window.addEventListener(STUDY_THEME_EVENT, onCh);
    return () => window.removeEventListener(STUDY_THEME_EVENT, onCh);
  }, []);

  // Restore timer + category on mount
  useEffect(() => {
    const modeStr = localStorage.getItem('study_timer_mode');
    if (modeStr === 'pomodoro') setTimerMode('pomodoro');

    const catStr = localStorage.getItem(LS_KEY_CAT);
    if (catStr !== null) setSelectedCatId(catStr === 'null' ? null : parseInt(catStr, 10) || null);

    const running = localStorage.getItem(LS_KEY_RUNNING) === 'true';
    const startStr = localStorage.getItem(LS_KEY_START);
    if (running && startStr) {
      const ts = parseInt(startStr, 10);
      startTsRef.current = ts;
      setIsRunning(true);
      setElapsed(Math.floor((Date.now() - ts) / 1000));
      intervalRef.current = setInterval(() => {
        if (startTsRef.current) setElapsed(Math.floor((Date.now() - startTsRef.current) / 1000));
      }, 1000);
    }
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // iOS background re-sync
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && startTsRef.current) {
        setElapsed(Math.floor((Date.now() - startTsRef.current) / 1000));
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const startTimer = useCallback(() => {
    const now = Date.now();
    startTsRef.current = now;
    localStorage.setItem(LS_KEY_START, String(now));
    localStorage.setItem(LS_KEY_RUNNING, 'true');
    setIsRunning(true);
    setElapsed(0);
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => {
      if (startTsRef.current) setElapsed(Math.floor((Date.now() - startTsRef.current) / 1000));
    }, 1000);
  }, []);

  const stopTimer = useCallback(async () => {
    if (!startTsRef.current) return;
    const endTime = Date.now();
    const duration = Math.floor((endTime - startTsRef.current) / 1000);
    const startTime = startTsRef.current;
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    localStorage.removeItem(LS_KEY_START);
    localStorage.removeItem(LS_KEY_RUNNING);
    startTsRef.current = null;
    setIsRunning(false);
    setElapsed(0);
    if (duration >= 10) {
      const cat = categories.find(c => c.id === selectedCatId) ?? null;
      await db.studySessions.add({
        date: dateStrFor(startTime),
        startTime,
        endTime,
        duration,
        categoryId: selectedCatId,
        categoryName: cat?.name ?? null,
        categoryColor: cat?.color ?? null,
        source: 'stopwatch',
        syncId: newSyncId(),
        updatedAt: Date.now(),
      });
    }
  }, [categories, selectedCatId]);

  const selectMode = useCallback((mode: 'stopwatch' | 'pomodoro') => {
    if (isRunning) return;
    setTimerMode(mode);
    localStorage.setItem('study_timer_mode', mode);
  }, [isRunning]);

  const selectCat = useCallback((id: number | null) => {
    if (isRunning) return;
    const cat = id !== null ? categories.find(c => c.id === id) : null;
    setSelectedCatId(id);
    localStorage.setItem(LS_KEY_CAT, id === null ? 'null' : String(id));
    localStorage.setItem(LS_KEY_CAT_NAME, cat?.name ?? '');
    localStorage.setItem(LS_KEY_CAT_COLOR, cat?.color ?? '');
  }, [isRunning, categories]);

  const addCat = useCallback(async () => {
    const name = newCatName.trim();
    if (!name) return;
    const id = await db.studyCategories.add({ name, color: newCatColor, createdAt: Date.now(), syncId: newSyncId(), updatedAt: Date.now() });
    setSelectedCatId(id as number);
    localStorage.setItem(LS_KEY_CAT, String(id));
    localStorage.setItem(LS_KEY_CAT_NAME, name);
    localStorage.setItem(LS_KEY_CAT_COLOR, newCatColor);
    setNewCatName('');
    setNewCatColor(PRESET_COLORS[Math.floor(Math.random() * PRESET_COLORS.length)]);
    setShowAddCat(false);
  }, [newCatName, newCatColor]);

  const deleteCat = useCallback(async (id: number) => {
    await softDeleteCategory(id);
    if (selectedCatId === id) selectCat(null);
  }, [selectedCatId, selectCat]);

  const startEditSession = (s: StudySession) => {
    setSwipedId(null);
    setEditingSessionId(s.id!);
    setEditingCatId(s.categoryId ?? null);
    setEditingDate(s.date);
    const toHHMM = (ts: number) => {
      const d = new Date(ts);
      return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
    };
    setEditingStart(toHHMM(s.startTime));
    setEditingEnd(toHHMM(s.endTime));
  };

  const saveEditSession = useCallback(async (id: number) => {
    const startMs = new Date(`${editingDate}T${editingStart}:00`).getTime();
    const endMs = new Date(`${editingDate}T${editingEnd}:00`).getTime();
    if (!isNaN(startMs) && !isNaN(endMs) && endMs > startMs) {
      const cat = editingCatId !== null ? categories.find(c => c.id === editingCatId) ?? null : null;
      await db.studySessions.update(id, {
        date: editingDate,
        startTime: startMs,
        endTime: endMs,
        duration: Math.round((endMs - startMs) / 1000),
        categoryId: editingCatId,
        categoryName: cat?.name ?? null,
        categoryColor: cat?.color ?? null,
        updatedAt: Date.now(),
      });
    }
    setEditingSessionId(null);
    setEditingDate('');
    setEditingStart('');
    setEditingEnd('');
    setEditingCatId(null);
  }, [editingDate, editingStart, editingEnd, editingCatId, categories]);

  const deleteSession = useCallback(async (id: number) => {
    await softDeleteSession(id);
    setSwipedId(null);
  }, []);

  // ── Stats ──────────────────────────────────────────────────────────────────
  const today = todayStr();
  const todayTotal = sessions.filter(s => s.date === today).reduce((sum, s) => sum + s.duration, 0);
  const sessionDates = new Set<string>(sessions.map(s => s.date as string));
  const streak = calcStreak(sessionDates);
  const selectedCat = categories.find(c => c.id === selectedCatId) ?? null;
  const recentSessions = [...sessions].reverse().slice(0, 10);

  const buckets =
    period === '7d'  ? makeDayBuckets(sessions, offset) :
    period === '30d' ? makeWeekBuckets(sessions, offset) :
                       makeMonthBuckets(sessions, offset);
  const maxBucket = Math.max(...buckets.map(b => b.total), 60);
  const firstDate = buckets.length > 0 ? buckets[0].start : today;
  const lastDate  = buckets.length > 0 ? buckets[buckets.length - 1].end : today;
  const periodSessions = sessions.filter(s => s.date >= firstDate && s.date <= lastDate);
  const periodTotal    = periodSessions.reduce((sum, s) => sum + s.duration, 0);
  const periodActiveDays = new Set(periodSessions.map(s => s.date)).size;
  const periodAvgPerDay  = periodActiveDays > 0 ? Math.round(periodTotal / periodActiveDays) : 0;
  const catMap = new Map<string, { name: string; color: string; secs: number }>();
  for (const s of periodSessions) {
    const key = s.categoryName ?? 'none';
    const prev = catMap.get(key);
    catMap.set(key, { name: s.categoryName ?? 'カテゴリなし', color: s.categoryColor ?? '#94a3b8', secs: (prev?.secs ?? 0) + s.duration });
  }
  const catTotals = [...catMap.values()].sort((a, b) => b.secs - a.secs);

  // ── All-time totals (合計タブ & 初期画面) ──────────────────────────────────
  const grandTotal = sessions.reduce((sum, s) => sum + s.duration, 0);
  const allCatMap = new Map<string, { name: string; color: string; secs: number }>();
  for (const s of sessions) {
    const key = s.categoryName ?? 'none';
    const prev = allCatMap.get(key);
    allCatMap.set(key, { name: s.categoryName ?? 'カテゴリなし', color: s.categoryColor ?? '#94a3b8', secs: (prev?.secs ?? 0) + s.duration });
  }
  const allCatTotals = [...allCatMap.values()].sort((a, b) => b.secs - a.secs);
  const totalDays = sessionDates.size;
  const levelInfo = getLevelInfo(grandTotal);
  // ティアのオーラ設定。段が上がるほどオーラは太く・濃く・速くなり、最高段は虹。
  // 2枚のリングを逆回転させ、内側のリングには小さな光の粒も焼き込んで、
  // カード自体が魔法陣のように渦巻いて見えるようにしている。
  const tierFx = (() => {
    const tier = levelInfo.tier;
    const spec = fxSpecFor(tier);
    if (!spec) return { on: false, rainbow: false, chip: 'plain' as const, ambient: 0, vars: undefined };
    const p = spec.power; // 0.1（プラチナ Ⅰ）〜 1.0（キング）
    // 色はテーマ、強さは段位。テーマが「段位カラー」または未解禁なら段位の色に戻る。
    const look = resolveLook(tier, themeId, { metal: spec.metal, edge: spec.metalEdge, rainbow: spec.rainbow });
    const c = look.color;
    const rainbow = look.rainbow;
    // The ring's "spin" is done by animating the conic-gradient's own start
    // angle (var(--lv-ang1)/2), NOT by rotating the pseudo-element's box —
    // this card is a wide, short pill, and rotating that whole rectangle
    // swings its corners far outside the card at non-axis angles (its
    // bounding box balloons to roughly the diagonal), smearing color across
    // unrelated cards above/below. Spinning the gradient's angle keeps the
    // ring's footprint pinned to the card at all times.
    const ring1 = rainbow
      ? 'conic-gradient(from var(--lv-ang1),#ff5e5e,#ffd24d,#5eff8b,#5ec8ff,#b15eff,#ff5ec8,#ff5e5e)'
      : `conic-gradient(from var(--lv-ang1), ${c}, ${c}00 22%, ${c} 50%, ${c}00 72%, ${c})`;
    const sparkles = ', radial-gradient(circle 3px at 15% 20%, #fff 60%, transparent 62%),'
      + ' radial-gradient(circle 2.5px at 85% 18%, #fff 60%, transparent 62%),'
      + ' radial-gradient(circle 2.5px at 12% 82%, #fff 60%, transparent 62%),'
      + ' radial-gradient(circle 3px at 88% 80%, #fff 60%, transparent 62%)';
    const ring2 = (rainbow
      ? 'conic-gradient(from var(--lv-ang2),#ff5ec8,#b15eff,#5ec8ff,#5eff8b,#ffd24d,#ff5e5e,#ff5ec8)'
      : `conic-gradient(from var(--lv-ang2), transparent, #fff, transparent 30%, ${c} 55%, transparent 80%, #fff)`) + sparkles;
    const amb = spec.ambient;
    return {
      on: true,
      rainbow,
      chip: spec.chip,
      ambient: amb,
      vars: {
        ['--tier']: c,
        ['--tier-metal']: look.metal,
        ['--tier-edge']: look.edge,
        ['--aura']: ring1,
        ['--aura2']: ring2,
        ['--aura-blur']: `${(8 + p * 13).toFixed(1)}px`,
        ['--aura-blur2']: `${(4 + p * 8).toFixed(1)}px`,
        ['--aura-opacity']: `${(0.66 + p * 0.32).toFixed(2)}`,
        ['--aura-opacity2']: `${(0.43 + p * 0.35).toFixed(2)}`,
        ['--aura-spin']: `${(4.6 - p * 2.8).toFixed(2)}s`,
        ['--aura-spin2']: `${(3.1 - p * 1.9).toFixed(2)}s`,
        ['--aura-spread']: `${(6 + p * 10).toFixed(1)}px`,
        ['--aura-spread2']: `${(2 + p * 5).toFixed(1)}px`,
        // カードを横切る金属光沢のスイープ（段が上がるほど速く・強く）
        ['--card-sheen-dur']: `${(5.4 - p * 2.2).toFixed(2)}s`,
        ['--card-sheen-op']: `${(0.3 + p * 0.42).toFixed(2)}`,
        // 段位名チップ（エメラルド以降）
        ['--chip-spin']: `${(4.4 - p * 2.2).toFixed(2)}s`,
        ['--chip-sheen']: `${(3.6 - p * 1.4).toFixed(2)}s`,
        // 学習タブ全体に広がるオーラ（エリート以降。0 のときは描画しない）
        ['--amb']: `${amb.toFixed(2)}`,
        ['--amb-spin']: `${(34 - amb * 16).toFixed(1)}s`,
        ['--amb-pulse']: `${(5.2 - amb * 2.2).toFixed(2)}s`,
      } as CSSProperties,
    };
  })();

  // 段位名の札のクラスと色。エメラルド以降は金属の縁取り＋流れる光沢
  // （fancy）、エリート以降は縁そのものが回って脈打つ（wild）。plain の段
  // だけ色を直接当てる。札の JSX 自体は使う場所に直接書く — styled-jsx は
  // return の JSX ツリー内の要素にしかスコープ用の class を付けないので、
  // 変数に切り出すとスタイルが一切当たらなくなる。
  const chipCls = `lv-tier-chip ${tierFx.chip}${tierFx.rainbow ? ' king' : ''}`;
  // 演出が付かない段（〜ゴールド）でもテーマの色は効かせたいので、tierFx 側の
  // 計算とは別にここでも解決しておく。
  const accent = resolveLook(levelInfo.tier, themeId, null).color;
  const chipStyle = tierFx.chip === 'plain'
    ? { color: accent, borderColor: accent + '66', background: accent + '1a' }
    : undefined;

  // Favorite-emblem showcase: keep the user's chosen order, but only show ones
  // that are actually earned and still valid badge ids.
  const earnedIds = new Set(earnedBadges.map(e => e.badgeId));
  const showcaseBadges = favEmblems
    .filter(id => earnedIds.has(id))
    .map(id => badgeById(id))
    .filter((b): b is NonNullable<typeof b> => !!b);
  const earnedBadgeDefs = BADGES.filter(b => earnedIds.has(b.id));

  const periodLabel = offset === 0
    ? (period === '7d' ? t('直近7日間') : period === '30d' ? t('直近4週間') : t('直近1年間'))
    : `${buckets[0]?.label ?? ''} 〜 ${buckets[buckets.length-1]?.label ?? ''}`;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div
      className={`st-container${homeBackgroundSrc ? ' has-skin-bg' : ''}${tierFx.ambient > 0 ? ' tier-amb' : ''}${tierFx.rainbow ? ' tier-king' : ''}`}
      style={{
        ...(homeBackgroundSrc
          ? { backgroundImage: `url(${homeBackgroundSrc})`, backgroundSize: 'cover', backgroundPosition: 'center' }
          : null),
        ...tierFx.vars,
      }}
    >
      {/* エリート（Tier 15）以降は、タブ全体がティア色のオーラに包まれる。
          オーロラ2枚＋回転する光条＋上下の縁光＋舞う粒。段が上がるほど濃く
          速くなり、キングは色相が巡回する。 */}
      {tierFx.ambient > 0 && (
        <div className="st-tier-fx" aria-hidden>
          <span className="stfx-aurora stfx-a1" />
          <span className="stfx-aurora stfx-a2" />
          <span className="stfx-beams" />
          <span className="stfx-edge stfx-top" />
          <span className="stfx-edge stfx-bottom" />
          <span className="stfx-sweep" />
          <span className="stfx-frame" />
          <span className="stfx-motes">
            {AMB_MOTES.slice(0, Math.round(6 + tierFx.ambient * 16)).map((m, i) => (
              <i
                key={i}
                className="stfx-mote"
                style={{
                  left: `${m.left}%`,
                  width: `${m.size}px`,
                  height: `${m.size}px`,
                  animationDelay: `${m.delay}s`,
                  animationDuration: `${m.dur}s`,
                  ['--drift' as string]: `${m.drift}px`,
                }}
              />
            ))}
          </span>
        </div>
      )}
      <AmbientOverlay />
      {/* Header */}
      <div className="st-header">
        {onSwitchTab && (
          <button className="st-back" onClick={() => onSwitchTab('memos')} title={t('メモに戻る')}>
            <ArrowLeft size={18} />
          </button>
        )}
        <span className="st-title">📚 {t('学習トラッカー')}</span>
        <div className="st-tabs">
          <button className={`st-tab ${view === 'timer' ? 'active' : ''}`} onClick={() => setView('timer')}>
            <Timer size={13} /> {t('タイマー')}
          </button>
          <button className={`st-tab ${view === 'stats' ? 'active' : ''}`} onClick={() => setView('stats')}>
            <BarChart2 size={13} /> {t('記録')}
          </button>
          <button className={`st-tab ${view === 'total' ? 'active' : ''}`} onClick={() => setView('total')}>
            <GraduationCap size={13} /> {t('合計')}
          </button>
        </div>
      </div>

      {/* ── Timer view ── */}
      {view === 'timer' && (
        <div className="st-scroll">
          {/* Greeting + progress + trophy room entrance */}
          <StudyGreeting
            onOpenTrophy={() => setShowTrophy(true)}
            onEditProfile={() => setShowProfile(true)}
          />

          {/* Prominent level banner. エフェクトが付く段(Tier 9〜)では、カード自体が
              ティア色のオーラをまとって脈打つ — 段が上がるほど強くなる。 */}
          <div className={`lv-aura-wrap${tierFx.on ? ' on' : ''}${tierFx.rainbow ? ' rainbow' : ''}`}>
            <button className={`lv-hero${tierFx.on ? ' glowing' : ''}`} onClick={() => setView('total')} style={{ borderColor: accent + '77' }}>
              <div className="lv-hero-icon" style={{ background: accent + '22', borderColor: accent + '66' }}>
                <LevelIcon tier={levelInfo.tier} size={76} />
              </div>
              <div className="lv-hero-body">
                <div className="lv-hero-top">
                  <span className="lv-hero-num" style={{ color: accent }}>Lv {levelInfo.level}</span>
                  <span className={chipCls} style={chipStyle}>{tierName(levelInfo.tier, t)}</span>
                  <span className="lv-hero-next">{t('次まで {h}', { h: fmtHoursShort(levelInfo.remainingHours) })}</span>
                </div>
                <div className="lv-hero-bar"><div className="lv-hero-fill" style={{ width: `${levelInfo.pct}%`, background: accent }} /></div>
              </div>
            </button>
          </div>

          {/* 見た目テーマの切り替え。段位は選べないが、光の色は選べる。 */}
          <button className="lv-theme-btn" onClick={() => setShowTheme(true)} style={{ borderColor: accent + '66', color: accent }}>
            <Palette size={13} />
            <span>{t('テーマ')}: {t(themeById(themeId).name)}</span>
          </button>

          {/* Favorite-emblem showcase. Nothing chosen → no decoration at all,
              just a subtle way to start (only once some badge is earned). */}
          {showcaseBadges.length > 0 ? (
            <div className="emblem-showcase">
              <div className="emblem-showcase-row">
                {showcaseBadges.map(b => (
                  <div key={b.id} className="emblem-slot" title={t(b.title)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={b.image} alt={t(b.title)} className="emblem-img" />
                  </div>
                ))}
              </div>
              <button className="emblem-edit-btn" onClick={() => setShowEmblemPicker(true)} title={t('エンブレムを選ぶ')}>
                <Pencil size={13} />
              </button>
            </div>
          ) : earnedBadgeDefs.length > 0 ? (
            <button className="emblem-add-btn" onClick={() => setShowEmblemPicker(true)}>
              ＋ {t('お気に入りエンブレムを飾る')}
            </button>
          ) : null}

          {/* Category selector */}
          <div className="cat-section">
            <div className="cat-row">
              <button
                className={`cat-chip ${selectedCatId === null ? 'selected' : ''}`}
                style={selectedCatId === null ? { borderColor: '#6366f1', background: 'rgba(99,102,241,0.12)' } : {}}
                onClick={() => selectCat(null)}
                disabled={isRunning}
              >
                <span className="cat-dot" style={{ background: '#94a3b8' }} />
                {t('なし')}
              </button>
              {categories.map(cat => (
                <div key={cat.id} className="cat-chip-wrap">
                  <button
                    className={`cat-chip ${selectedCatId === cat.id ? 'selected' : ''}`}
                    style={selectedCatId === cat.id ? { borderColor: cat.color, background: cat.color + '22' } : {}}
                    onClick={() => selectCat(cat.id!)}
                    disabled={isRunning}
                  >
                    <span className="cat-dot" style={{ background: cat.color }} />
                    {cat.name}
                  </button>
                  {editCats && (
                    <button className="cat-del-btn" onClick={() => void deleteCat(cat.id!)}>
                      <X size={10} />
                    </button>
                  )}
                </div>
              ))}
              <button className="cat-chip cat-action-chip" onClick={() => { setShowAddCat(v => !v); setEditCats(false); }} disabled={isRunning}>
                <Plus size={13} />
              </button>
              {categories.length > 0 && (
                <button className={`cat-chip cat-action-chip ${editCats ? 'editing' : ''}`} onClick={() => { setEditCats(v => !v); setShowAddCat(false); }} disabled={isRunning}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>

            {showAddCat && (
              <div className="add-cat-form">
                <input
                  className="cat-name-input"
                  value={newCatName}
                  onChange={e => setNewCatName(e.target.value)}
                  placeholder={t('教科名 (例: 数学)')}
                  maxLength={20}
                  onKeyDown={e => { if (e.key === 'Enter') void addCat(); }}
                  autoFocus
                />
                <div className="color-row">
                  {PRESET_COLORS.map(c => (
                    <button
                      key={c}
                      className={`color-swatch ${newCatColor === c ? 'selected' : ''}`}
                      style={{ background: c }}
                      onClick={() => setNewCatColor(c)}
                    />
                  ))}
                </div>
                <button className="cat-save-btn" onClick={() => void addCat()} disabled={!newCatName.trim()}>
                  {t('追加')}
                </button>
              </div>
            )}
          </div>

          {/* Stopwatch / Pomodoro mode toggle */}
          <div className="timer-mode-toggle">
            <button
              className={`tmt-btn ${timerMode === 'stopwatch' ? 'active' : ''}`}
              onClick={() => selectMode('stopwatch')}
              disabled={isRunning}
            >
              <Timer size={14} /> {t('ストップウォッチ')}
            </button>
            <button
              className={`tmt-btn ${timerMode === 'pomodoro' ? 'active' : ''}`}
              onClick={() => selectMode('pomodoro')}
              disabled={isRunning}
            >
              <Zap size={14} /> {t('ポモドーロ')}
            </button>
          </div>

          {/* Timer display */}
          {timerMode === 'stopwatch' ? (
            <div className={`timer-card ${isRunning ? 'running' : ''}`}>
              {selectedCat && (
                <div className="timer-cat-label">
                  <span className="timer-cat-dot" style={{ background: selectedCat.color }} />
                  {selectedCat.name}
                </div>
              )}
              <div className="timer-display">{fmtClock(elapsed)}</div>
              <button
                className={`timer-btn ${isRunning ? 'stop' : 'start'}`}
                onClick={isRunning ? () => void stopTimer() : startTimer}
              >
                {isRunning ? <><Square size={16} fill="currentColor" /> {t('停止して保存')}</> : <><Play size={16} fill="currentColor" /> {t('スタート')}</>}
              </button>
            </div>
          ) : (
            <div className="timer-card pomodoro-card">
              {selectedCat && (
                <div className="timer-cat-label">
                  <span className="timer-cat-dot" style={{ background: selectedCat.color }} />
                  {selectedCat.name}
                </div>
              )}
              <div className="pomo-rhythm">
                <span className="pomo-chip focus">📚 {getAppLang() === 'en' ? '25min' : '25分'}</span>
                <span className="pomo-plus">+</span>
                <span className="pomo-chip break">☕ {getAppLang() === 'en' ? '5min' : '5分'}</span>
              </div>
              <p className="pomo-desc">{t('集中と休憩をくり返して、深く集中しよう')}</p>
              <button className="timer-btn start pomo-start" onClick={() => onOpenFocus?.()}>
                <Zap size={16} fill="currentColor" /> {t('ポモドーロを開始')}
              </button>
            </div>
          )}

          {/* Today + all-time total */}
          <div className="total-row">
            <div className="today-card">
              <span className="today-label">{t('今日の学習')}</span>
              <span className="today-total">{fmtDur(todayTotal + (isRunning ? elapsed : 0))}</span>
            </div>
            <button className="today-card today-card-btn" onClick={() => setView('total')}>
              <span className="today-label">{t('合計学習時間')}</span>
              <span className="today-total">{fmtDur(grandTotal + (isRunning ? elapsed : 0))}</span>
            </button>
          </div>

          {/* Recent sessions */}
          {recentSessions.length > 0 && (
            <div className="recent-section">
              <p className="recent-title">{t('直近の記録（左スワイプで削除）')}</p>
              {recentSessions.map(s => (
                <div key={s.id} className="recent-row-wrap">
                  <div
                    className={`recent-row-inner ${swipedId === s.id ? 'swiped' : ''} ${editingSessionId === s.id ? 'editing' : ''}`}
                    onTouchStart={e => { if (editingSessionId === s.id) return; touchStartX.current = e.touches[0].clientX; }}
                    onTouchEnd={e => {
                      if (editingSessionId === s.id) return;
                      const dx = touchStartX.current - e.changedTouches[0].clientX;
                      if (dx > 50) { setSwipedId(s.id!); setEditingSessionId(null); }
                      else if (dx < -20) setSwipedId(null);
                    }}
                    onClick={() => { if (swipedId === s.id) setSwipedId(null); }}
                  >
                    <div className="recent-row-top">
                      <span className="recent-dot" style={{ background: s.categoryColor ?? '#94a3b8' }} />
                      <div className="recent-info">
                        <span className="recent-cat">{s.categoryName ?? t('なし')}</span>
                        <span className="recent-time">{fmtDateTime(s.startTime)}</span>
                      </div>
                    </div>
                    {editingSessionId === s.id ? (
                      <div className="recent-edit-area" onClick={e => e.stopPropagation()}>
                        <div className="recent-edit-row">
                          <input
                            type="date"
                            className="recent-edit-date"
                            value={editingDate}
                            max={todayStr()}
                            onChange={e => setEditingDate(e.target.value)}
                          />
                          <input
                            type="time"
                            className="recent-edit-time"
                            value={editingStart}
                            onChange={e => setEditingStart(e.target.value)}
                          />
                          <span className="recent-edit-sep">〜</span>
                          <input
                            type="time"
                            className="recent-edit-time"
                            value={editingEnd}
                            onChange={e => setEditingEnd(e.target.value)}
                          />
                          <button className="recent-confirm-btn" onClick={() => void saveEditSession(s.id!)}>
                            <Check size={12} />
                          </button>
                        </div>
                        <div className="recent-cat-edit-row">
                          <button
                            className={`rce-chip ${editingCatId === null ? 'rce-chip-active' : ''}`}
                            onClick={() => setEditingCatId(null)}
                          >{t('なし')}</button>
                          {categories.map(c => (
                            <button
                              key={c.id}
                              className={`rce-chip ${editingCatId === c.id ? 'rce-chip-active' : ''}`}
                              style={editingCatId === c.id ? { borderColor: c.color, color: c.color } : {}}
                              onClick={() => setEditingCatId(c.id!)}
                            >
                              <span className="rce-dot" style={{ background: c.color }} />
                              {c.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="recent-dur-wrap">
                        <button
                          className="recent-dur-btn"
                          onClick={e => { e.stopPropagation(); if (swipedId !== s.id) startEditSession(s); }}
                          title={t('開始・終了時刻・カテゴリを修正')}
                        >
                          {fmtDur(s.duration)}
                          <Pencil size={10} className="recent-edit-icon" />
                        </button>
                      </div>
                    )}
                  </div>
                  <button className="recent-swipe-del" onClick={() => void deleteSession(s.id!)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Stats view ── */}
      {view === 'stats' && (
        <div className="st-scroll">
          <div className="period-row">
            <button className={`period-btn ${period === '7d'  ? 'active' : ''}`} onClick={() => { setPeriod('7d');  setOffset(0); setSelectedBucket(null); }}>{t('7日間')}</button>
            <button className={`period-btn ${period === '30d' ? 'active' : ''}`} onClick={() => { setPeriod('30d'); setOffset(0); setSelectedBucket(null); }}>{t('30日間')}</button>
            <button className={`period-btn ${period === '1y'  ? 'active' : ''}`} onClick={() => { setPeriod('1y');  setOffset(0); setSelectedBucket(null); }}>{t('1年間')}</button>
            <div className="period-nav">
              <button className="period-nav-btn" onClick={() => { setOffset(o => o + 1); setSelectedBucket(null); }} title={t('前の期間')}>
                <ChevronLeft size={16} />
              </button>
              <span className="period-nav-label">{periodLabel}</span>
              <button className="period-nav-btn" onClick={() => { setOffset(o => Math.max(0, o - 1)); setSelectedBucket(null); }} disabled={offset === 0} title={t('次の期間')}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          <div className="summary-row">
            <div className="summary-card">
              <Flame size={18} style={{ color: '#f97316' }} />
              <span className="summary-val">{streak}</span>
              <span className="summary-lbl">{t('連続日数')}</span>
            </div>
            <div className="summary-card">
              <span className="summary-val">{fmtDur(periodTotal)}</span>
              <span className="summary-lbl">{t('{label}合計', { label: periodLabel })}</span>
            </div>
            {periodActiveDays > 0 && (
              <div className="summary-card">
                <span className="summary-val">{fmtDur(periodAvgPerDay)}</span>
                <span className="summary-lbl">{t('1日平均（学習日）')}</span>
              </div>
            )}
          </div>

          {sessions.length > 0 ? (
            <>
              <div className="chart-card">
                <p className="chart-title">
                  {period === '7d' ? t('日別学習時間') : period === '30d' ? t('週別学習時間') : t('月別学習時間')}
                </p>
                <div className="bar-chart">
                  {buckets.map((b, i) => (
                    <div key={i} className="bar-col" onClick={() => setSelectedBucket(selectedBucket === i ? null : i)}>
                      <div className="bar-wrap">
                        <div
                          className={`bar-stack${b.current ? ' cur' : ''}${selectedBucket === i ? ' sel' : ''}`}
                          style={{ height: `${b.total > 0 ? Math.max(Math.round((b.total / maxBucket) * 100), 4) : 0}%` }}
                        >
                          {b.segs.length > 0
                            ? b.segs.map((seg, j) => (
                                <div key={j} className="bar-seg" style={{ flex: seg.secs, background: seg.color }} />
                              ))
                            : null
                          }
                        </div>
                      </div>
                      <span className={`bar-label${selectedBucket === i ? ' sel' : ''}`}>{b.label}</span>
                    </div>
                  ))}
                </div>
                {selectedBucket !== null && (() => {
                  const b = buckets[selectedBucket];
                  return (
                    <div className="bar-detail">
                      <span className="bar-detail-label">{b.label}</span>
                      <span className="bar-detail-total">{b.total > 0 ? fmtDur(b.total) : t('記録なし')}</span>
                      {b.segs.length > 0 && (
                        <div className="bar-detail-segs">
                          {b.segs.map((seg, j) => (
                            <div key={j} className="bar-detail-seg">
                              <span className="bar-detail-dot" style={{ background: seg.color }} />
                              <span className="bar-detail-name">{t(seg.name)}</span>
                              <span className="bar-detail-time">{fmtDur(seg.secs)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {catTotals.length > 0 && (
                <div className="cat-breakdown">
                  <p className="breakdown-title">{t('カテゴリ別')}</p>
                  {catTotals.map((c, i) => (
                    <div key={i} className="breakdown-row">
                      <div className="breakdown-head">
                        <span className="breakdown-dot" style={{ background: c.color }} />
                        <span className="breakdown-name">{t(c.name)}</span>
                        <span className="breakdown-time">{fmtDur(c.secs)}</span>
                      </div>
                      <div className="breakdown-bar-bg">
                        <div
                          className="breakdown-bar-fill"
                          style={{ width: `${periodTotal > 0 ? Math.round((c.secs / periodTotal) * 100) : 0}%`, background: c.color }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="no-sessions">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/allstar.PNG" alt="" className="no-sessions-img" />
              <p>{t('まだ学習記録がないよ！')}</p>
              <p className="no-sessions-sub">{t('タイマータブで記録してみてね 📚')}</p>
            </div>
          )}
        </div>
      )}

      {/* ── Total view ── */}
      {view === 'total' && (
        <div className="st-scroll">
          {/* Level card。エフェクトが付く段(Tier 9〜)では、カードが回転する
              ティア色のオーラをまとって脈打つ。 */}
          <div className={`lv-aura-wrap${tierFx.on ? ' on' : ''}${tierFx.rainbow ? ' rainbow' : ''}`}>
            <div className={`lv-card${tierFx.on ? ' glowing' : ''}`} style={{ borderColor: accent + '77' }}>
              <div className="lv-card-icon" style={{ background: accent + '1f', borderColor: accent + '66' }}>
                <LevelIcon tier={levelInfo.tier} size={104} />
              </div>
              <div className="lv-card-body">
                <div className="lv-card-top">
                  <span className="lv-num" style={{ color: accent }}>Lv {levelInfo.level}</span>
                  <span className={chipCls} style={chipStyle}>{tierName(levelInfo.tier, t)}</span>
                </div>
                <div className="lv-bar"><div className="lv-fill" style={{ width: `${levelInfo.pct}%`, background: accent }} /></div>
                <span className="lv-next">{t('次のレベルまであと {h}', { h: fmtHoursShort(levelInfo.remainingHours) })}</span>
              </div>
            </div>
          </div>

          <button className="lv-theme-btn" onClick={() => setShowTheme(true)} style={{ borderColor: accent + '66', color: accent }}>
            <Palette size={13} />
            <span>{t('テーマ')}: {t(themeById(themeId).name)}</span>
          </button>

          <CardAlbum level={levelInfo.level} />

          <div className="grand-card">
            <span className="grand-label">{t('合計学習時間')}</span>
            <span className="grand-total">{fmtDur(grandTotal)}</span>
            <span className="grand-sub">{t('{days}日間 ・ {n}セッション', { days: totalDays, n: sessions.length })}</span>
          </div>

          {allCatTotals.length > 0 ? (
            <div className="cat-breakdown">
              <p className="breakdown-title">{t('カテゴリ別 合計')}</p>
              {allCatTotals.map((c, i) => (
                <div key={i} className="breakdown-row">
                  <div className="breakdown-head">
                    <span className="breakdown-dot" style={{ background: c.color }} />
                    <span className="breakdown-name">{t(c.name)}</span>
                    <span className="breakdown-time">{fmtDur(c.secs)}</span>
                  </div>
                  <div className="breakdown-bar-bg">
                    <div
                      className="breakdown-bar-fill"
                      style={{ width: `${grandTotal > 0 ? Math.round((c.secs / grandTotal) * 100) : 0}%`, background: c.color }}
                    />
                  </div>
                  <span className="breakdown-pct">{grandTotal > 0 ? Math.round((c.secs / grandTotal) * 100) : 0}%</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="no-sessions">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/allstar.PNG" alt="" className="no-sessions-img" />
              <p>{t('まだ学習記録がないよ！')}</p>
              <p className="no-sessions-sub">{t('タイマータブで記録してみてね 📚')}</p>
            </div>
          )}
        </div>
      )}

      {/* Bottom nav — desktop only, hidden on mobile (BackBubble handles mobile nav) */}
      {onSwitchTab && (
        <nav className="st-bottom-nav">
          <button className="snav-item" onClick={() => onSwitchTab('memos')}><Book size={22}/><span>{t('メモ')}</span></button>
          <button className="snav-item" onClick={() => onSwitchTab('news')}><Newspaper size={22}/><span>{t('ニュース')}</span></button>
          <button className="snav-item" onClick={() => onSwitchTab('pdf')}><FileText size={22}/><span>PDF</span></button>
          <button className="snav-item" onClick={() => onSwitchTab('ai')}><Sparkles size={22}/><span>AI</span></button>
          <button className="snav-item active"><GraduationCap size={22}/><span>{t('学習')}</span></button>
          {onOpenFocus && (
            <button className="snav-item snav-focus" onClick={onOpenFocus}><Zap size={22}/><span>{t('集中')}</span></button>
          )}
          <button className="snav-item" onClick={() => { onSwitchTab('settings'); onOpenSettings(); }}><SettingsIcon size={22}/><span>{t('設定')}</span></button>
        </nav>
      )}

      {showTrophy && <TrophyRoom onClose={() => setShowTrophy(false)} />}
      {showEmblemPicker && (
        <EmblemPicker
          earned={earnedBadgeDefs}
          initial={favEmblems}
          onClose={() => setShowEmblemPicker(false)}
          onSave={(ids) => { setFavoriteEmblems(ids); setShowEmblemPicker(false); }}
        />
      )}
      {showProfile && <StudyProfileModal onClose={() => setShowProfile(false)} />}
      {showTheme && <StudyThemeModal tier={levelInfo.tier} onClose={() => setShowTheme(false)} />}

      <style jsx>{`
        .st-container { display:flex; flex-direction:column; height:100%; background:var(--background); overflow:hidden; position:relative; }
        .st-header { display:flex; align-items:center; gap:8px; padding:10px 14px; border-bottom:1px solid var(--border); background:var(--glass-tint,rgba(255,255,255,0.9)); backdrop-filter:blur(20px); -webkit-backdrop-filter:blur(20px); flex-shrink:0; }
        /* shared back-button look (same on every screen) */
        .st-back { width: 38px; height: 38px; border-radius: 12px; flex-shrink: 0; padding: 0; border: 1px solid var(--border); background: var(--accent); color: var(--foreground); display: flex; align-items: center; justify-content: center; cursor: pointer; }
        .st-back:hover { opacity:.75; }
        .st-title { font-size:.9rem; font-weight:800; color:var(--foreground); flex:1; }
        .st-tabs { display:flex; gap:4px; }
        .st-tab { display:flex; align-items:center; gap:4px; background:var(--accent); border:1px solid var(--border); border-radius:16px; padding:5px 11px; font-size:.75rem; font-weight:600; color:var(--fg-muted); cursor:pointer; white-space:nowrap; transition:all .15s; }
        .st-tab.active { background:var(--primary); color:#fff; border-color:var(--primary); }

        .st-scroll { flex:1; overflow-y:auto; padding:14px; display:flex; flex-direction:column; gap:12px; }

        /* ── 学習タブ全体のティアオーラ（エリート = Tier 15 以降）─────────
           カード単位ではなく画面ごと染める演出。--amb（0.34〜1.0）が強さで、
           段が上がるほどオーロラが濃く、光条が速く、粒が増える。キングだけ
           全体の色相が巡回する。中身は .st-header / .st-scroll を z-index 1
           に上げて、この層より前に出している。 */
        .st-tier-fx { position:absolute; inset:0; z-index:0; pointer-events:none; overflow:hidden; }
        .st-container.tier-amb .st-header, .st-container.tier-amb .st-scroll { position:relative; z-index:1; }
        .stfx-aurora { position:absolute; width:150%; height:62%; border-radius:50%; filter:blur(56px); }
        .stfx-a1 {
          top:-22%; left:-28%; background:radial-gradient(circle, var(--tier), transparent 66%);
          opacity:calc(var(--amb) * 0.62); animation:stfxDrift1 calc(var(--amb-spin) * 0.55) ease-in-out infinite;
        }
        .stfx-a2 {
          bottom:-26%; right:-28%; background:radial-gradient(circle, var(--tier-edge), transparent 66%);
          opacity:calc(var(--amb) * 0.5); animation:stfxDrift2 calc(var(--amb-spin) * 0.72) ease-in-out infinite;
        }
        /* 画面ぜんぶを斜めに横切る光。トロフィーやカードの金属光沢と同じ動き
           を画面スケールでやると、タブ全体が磨かれた金属板のように見える。 */
        .stfx-sweep {
          position:absolute; inset:-10%;
          background:linear-gradient(100deg, transparent 41%, color-mix(in srgb, var(--tier) 70%, transparent) 47%,
            var(--tier-metal) 50%, color-mix(in srgb, var(--tier) 70%, transparent) 53%, transparent 59%);
          background-size:340% 100%; background-repeat:no-repeat; filter:blur(6px);
          opacity:calc(var(--amb) * 0.55);
          animation:stfxSweep calc(var(--amb-pulse) * 1.6) cubic-bezier(.45,.05,.3,1) infinite;
        }
        /* 画面の縁が段位色に光って脈打つ。これが一番「囲まれてる感」が出る。 */
        .stfx-frame {
          position:absolute; inset:0;
          box-shadow:inset 0 0 calc(18px + var(--amb) * 70px) calc(var(--amb) * -4px) var(--tier),
                     inset 0 0 calc(4px + var(--amb) * 14px) color-mix(in srgb, var(--tier-edge) 70%, transparent);
          animation:stfxFrame var(--amb-pulse) ease-in-out infinite;
        }
        /* 画面の外まで伸びる光条。回転させても正方形なのでにじみ出ない。 */
        .stfx-beams {
          position:absolute; top:50%; left:50%; width:230vmax; height:230vmax; transform:translate(-50%,-50%);
          background:conic-gradient(from 0deg,
            transparent 0deg, var(--tier) 3deg, transparent 8deg,
            transparent 44deg, var(--tier-edge) 47deg, transparent 52deg,
            transparent 88deg, var(--tier) 91deg, transparent 96deg,
            transparent 132deg, var(--tier-edge) 135deg, transparent 140deg,
            transparent 176deg, var(--tier) 179deg, transparent 184deg);
          opacity:calc(var(--amb) * 0.22); filter:blur(2px);
          animation:stfxSpin var(--amb-spin) linear infinite;
        }
        .stfx-edge {
          position:absolute; left:0; right:0; height:34%;
          opacity:calc(var(--amb) * 0.5); animation:stfxBreathe var(--amb-pulse) ease-in-out infinite;
        }
        .stfx-top    { top:0;    background:linear-gradient(to bottom, color-mix(in srgb, var(--tier) 55%, transparent), transparent); }
        .stfx-bottom { bottom:0; background:linear-gradient(to top,    color-mix(in srgb, var(--tier-edge) 55%, transparent), transparent); animation-delay:-1.4s; }
        .stfx-motes { position:absolute; inset:0; overflow:hidden; }
        .stfx-mote {
          position:absolute; bottom:-12px; border-radius:50%; opacity:0;
          background:var(--tier); box-shadow:0 0 10px var(--tier), 0 0 4px var(--tier-metal);
          animation-name:stfxRise; animation-timing-function:linear; animation-iteration-count:infinite;
        }
        /* 段位に染まるヘッダーとタブ */
        .st-container.tier-amb .st-header {
          border-bottom-color:color-mix(in srgb, var(--tier) 55%, transparent);
          box-shadow:0 6px 26px -14px var(--tier);
        }
        .st-container.tier-amb .st-title { text-shadow:0 0 calc(6px + var(--amb) * 14px) var(--tier); }
        /* 選択中のタブも段位色に。ティア色は濃いもの（エリートの藍やチャンピオン
           の紫）ばかりなので文字は白のまま、影だけ足して淡い段でも沈まないように。 */
        .st-container.tier-amb .st-tab.active {
          background:var(--tier); border-color:var(--tier); color:#fff;
          text-shadow:0 1px 3px rgba(0,0,0,.45);
          box-shadow:0 0 calc(6px + var(--amb) * 12px) -2px var(--tier);
        }
        .st-container.tier-king .st-tier-fx { animation:chipHue 7s linear infinite; }

        @keyframes stfxSpin    { to { transform:translate(-50%,-50%) rotate(360deg); } }
        @keyframes stfxDrift1  { 0%,100% { transform:translate(0,0) scale(1); } 50% { transform:translate(12%, 8%) scale(1.18); } }
        @keyframes stfxDrift2  { 0%,100% { transform:translate(0,0) scale(1.12); } 50% { transform:translate(-14%, -7%) scale(0.94); } }
        @keyframes stfxBreathe { 0%,100% { opacity:calc(var(--amb) * 0.3); } 50% { opacity:calc(var(--amb) * 0.75); } }
        @keyframes stfxSweep   { 0% { background-position:200% 0; } 55%,100% { background-position:-100% 0; } }
        @keyframes stfxFrame   { 0%,100% { opacity:0.55; } 50% { opacity:1; } }
        @keyframes stfxRise    {
          0%   { opacity:0; transform:translate(0,0) scale(0.6); }
          10%  { opacity:1; }
          100% { opacity:0; transform:translate(var(--drift), -104vh) scale(1.3); }
        }
        @media (prefers-reduced-motion: reduce) {
          .stfx-aurora, .stfx-beams, .stfx-edge, .stfx-mote, .stfx-sweep, .stfx-frame,
          .st-container.tier-king .st-tier-fx,
          .lv-tier-chip.fancy, .lv-tier-chip.wild,
          .lv-tier-chip.fancy::after, .lv-tier-chip.wild::after { animation:none !important; }
          .stfx-motes, .stfx-sweep { display:none; }
        }

        /* ── Category ── */
        .cat-section { display:flex; flex-direction:column; gap:8px; }
        .cat-row { display:flex; gap:7px; flex-wrap:wrap; align-items:center; }
        .cat-chip-wrap { position:relative; display:inline-flex; }
        .cat-chip { display:flex; align-items:center; gap:5px; padding:6px 12px; border-radius:20px; font-size:.78rem; font-weight:600; color:var(--foreground); background:var(--accent); border:1.5px solid var(--border); cursor:pointer; transition:all .15s; white-space:nowrap; }
        .cat-chip:hover:not(:disabled) { opacity:.8; }
        .cat-chip:disabled { opacity:.5; cursor:default; }
        .cat-chip.selected { font-weight:700; }
        .cat-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
        .cat-action-chip { color:var(--fg-muted); padding:6px 10px; }
        .cat-action-chip.editing { background:color-mix(in srgb,#ef4444 15%,var(--accent)); border-color:#ef4444; color:#ef4444; }
        .cat-del-btn { position:absolute; top:-5px; right:-5px; width:16px; height:16px; border-radius:50%; background:#ef4444; color:#fff; border:none; cursor:pointer; display:flex; align-items:center; justify-content:center; }

        .add-cat-form { background:var(--accent); border:1px solid var(--border); border-radius:14px; padding:12px; display:flex; flex-direction:column; gap:10px; }
        .cat-name-input { width:100%; background:var(--background); border:1px solid var(--border); border-radius:8px; padding:8px 10px; font-size:.85rem; color:var(--foreground); outline:none; font-family:inherit; }
        .cat-name-input:focus { border-color:var(--primary); }
        .color-row { display:flex; gap:7px; flex-wrap:wrap; }
        .color-swatch { width:24px; height:24px; border-radius:50%; border:2px solid transparent; cursor:pointer; transition:all .15s; }
        .color-swatch.selected { border-color:#fff; box-shadow:0 0 0 2px var(--primary); transform:scale(1.2); }
        .cat-save-btn { background:var(--primary); color:#fff; border:none; border-radius:8px; padding:8px 16px; font-size:.82rem; font-weight:700; cursor:pointer; align-self:flex-end; }
        .cat-save-btn:disabled { opacity:.4; cursor:default; }

        /* ── Timer mode toggle ── */
        .timer-mode-toggle { display:flex; gap:6px; background:var(--accent); border:1px solid var(--border); border-radius:14px; padding:4px; }
        .tmt-btn { flex:1; display:flex; align-items:center; justify-content:center; gap:6px; padding:9px 8px; border-radius:10px; border:none; background:transparent; color:var(--fg-muted); font-size:.82rem; font-weight:700; cursor:pointer; transition:all .15s; font-family:inherit; }
        .tmt-btn.active { background:var(--primary); color:#fff; box-shadow:0 2px 8px rgba(99,102,241,.25); }
        .tmt-btn:disabled { opacity:.5; cursor:default; }

        /* ── Pomodoro intro card ── */
        .pomodoro-card { background:linear-gradient(135deg,color-mix(in srgb,var(--primary) 8%,var(--accent)),var(--accent)); }
        .pomo-rhythm { display:flex; align-items:center; gap:10px; }
        .pomo-chip { font-size:1rem; font-weight:800; padding:8px 16px; border-radius:14px; }
        .pomo-chip.focus { background:color-mix(in srgb,var(--primary) 16%,transparent); color:var(--primary); }
        .pomo-chip.break { background:color-mix(in srgb,#10b981 16%,transparent); color:#059669; }
        .pomo-plus { font-size:1.1rem; font-weight:800; color:var(--fg-muted); }
        .pomo-desc { font-size:.78rem; color:var(--fg-muted); margin:0; text-align:center; }
        .pomo-start { margin-top:4px; }

        /* ── Timer ── */
        .timer-card { background:var(--accent); border:1.5px solid var(--border); border-radius:20px; padding:28px 20px; display:flex; flex-direction:column; align-items:center; gap:14px; transition:border-color .3s, background .3s; }
        .timer-card.running { border-color:var(--primary); background:color-mix(in srgb,var(--primary) 6%,var(--background)); }
        .timer-cat-label { display:flex; align-items:center; gap:6px; font-size:.78rem; font-weight:600; color:var(--fg-muted); }
        .timer-cat-dot { width:8px; height:8px; border-radius:50%; }
        .timer-display { font-size:clamp(2.8rem,10vw,4.5rem); font-weight:800; font-variant-numeric:tabular-nums; letter-spacing:.02em; color:var(--foreground); line-height:1; }
        .timer-btn { display:flex; align-items:center; gap:8px; padding:12px 32px; border-radius:50px; font-size:.95rem; font-weight:700; cursor:pointer; border:none; transition:all .15s; }
        .timer-btn.start { background:var(--primary); color:#fff; }
        .timer-btn.stop { background:#ef4444; color:#fff; }
        .timer-btn:hover { opacity:.88; transform:scale(1.02); }

        .today-card { background:color-mix(in srgb,var(--primary) 10%,transparent); border:1px solid color-mix(in srgb,var(--primary) 25%,transparent); border-radius:14px; padding:14px 18px; display:flex; align-items:center; justify-content:space-between; }
        .today-label { font-size:.8rem; font-weight:600; color:var(--fg-muted); }
        .today-total { font-size:1.6rem; font-weight:800; color:var(--primary); }
        .total-row { display:flex; gap:10px; }
        .total-row .today-card { flex:1; flex-direction:column; align-items:flex-start; gap:4px; padding:12px 14px; min-width:0; }
        .total-row .today-total { font-size:1.25rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:100%; }
        .total-row .today-label { font-size:.72rem; }
        .today-card-btn { cursor:pointer; text-align:left; font-family:inherit; transition:transform .12s, box-shadow .12s; }
        .today-card-btn:hover { transform:translateY(-2px); box-shadow:0 4px 14px rgba(99,102,241,.18); }

        /* ── Level hero (home/timer view) ── */
        /* Favorite-emblem showcase */
        .emblem-showcase { display:flex; align-items:center; gap:8px; margin-top:2px; }
        .emblem-showcase-row { flex:1; display:flex; gap:8px; flex-wrap:wrap; }
        .emblem-slot { width:46px; height:46px; border-radius:12px; background:transparent; border:1.5px solid var(--border); display:flex; align-items:center; justify-content:center; overflow:hidden; }
        .emblem-img { width:100%; height:100%; object-fit:contain; }
        .emblem-edit-btn { flex-shrink:0; width:32px; height:32px; border-radius:9px; border:1px solid var(--border); background:var(--background); color:var(--fg-muted); display:flex; align-items:center; justify-content:center; cursor:pointer; }
        .emblem-edit-btn:hover { color:var(--primary); border-color:var(--primary); }
        .emblem-add-btn { align-self:flex-start; background:none; border:1px dashed var(--border); border-radius:99px; padding:7px 14px; font-size:0.8rem; font-weight:700; color:var(--fg-muted); cursor:pointer; }
        .emblem-add-btn:hover { color:var(--primary); border-color:var(--primary); }
        .lv-hero { display:flex; align-items:center; gap:13px; width:100%; text-align:left; cursor:pointer; font-family:inherit;
          background:var(--accent); border:1.5px solid var(--border); border-radius:18px; padding:13px 15px; transition:transform .12s, box-shadow .12s; }
        .lv-hero:hover { transform:translateY(-2px); box-shadow:0 6px 18px rgba(0,0,0,.12); }
        .lv-hero-icon { width:84px; height:84px; flex-shrink:0; border-radius:16px; border:1.5px solid; display:flex; align-items:center; justify-content:center; }
        .lv-hero-body { flex:1; min-width:0; display:flex; flex-direction:column; gap:7px; }
        .lv-hero-top { display:flex; align-items:baseline; flex-wrap:wrap; gap:6px 8px; }
        .lv-hero-num { font-size:1.7rem; font-weight:900; line-height:1; white-space:nowrap; }
        .lv-hero-next { font-size:.72rem; font-weight:700; color:var(--fg-muted); white-space:nowrap; margin-left:auto; }
        /* ── 段位名の札（ブロンズ Ⅰ … キング）──────────────────────────
           Lv の隣に置き、右端の「次まで」は右寄せのまま。
           plain（〜プラチナ）: ただの色付きピル。
           fancy（エメラルド〜ダイヤモンド）: 金属の縁取り＋光沢が流れる。
           wild （エリート以降）: 縁のコンジックが回り、脈打ち、光沢が走る。
           縁の「回転」は border-box に敷いたコンジックの開始角(--chip-ang)を
           animate して作る（要素ごと rotate すると文字まで回ってしまう）。 */
        .lv-tier-chip { position:relative; z-index:3; flex:0 1 auto; min-width:0; padding:3px 9px; border-radius:99px; border:1px solid;
          font-size:.7rem; font-weight:900; letter-spacing:.03em; line-height:1.3; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }

        @property --chip-ang { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
        @keyframes chipSpin  { from { --chip-ang:0deg; } to { --chip-ang:360deg; } }
        @keyframes chipSheen { 0% { background-position:190% 0; } 60%,100% { background-position:-90% 0; } }
        @keyframes chipPulse {
          0%,100% { box-shadow:0 0 6px -3px var(--tier), 0 0 14px -10px var(--tier); }
          50%     { box-shadow:0 0 14px -1px var(--tier), 0 0 28px -6px var(--tier); }
        }
        @keyframes chipHue   { to { filter:hue-rotate(360deg); } }

        /* 共通：札の面を斜めに走る光沢 */
        .lv-tier-chip.fancy::after, .lv-tier-chip.wild::after {
          content:''; position:absolute; inset:0; pointer-events:none; border-radius:inherit;
          background:linear-gradient(100deg, transparent 40%, rgba(255,255,255,.55) 48%, #fff 50%, rgba(255,255,255,.55) 52%, transparent 60%);
          background-size:320% 100%; background-repeat:no-repeat;
          animation:chipSheen var(--chip-sheen) cubic-bezier(.45,.05,.3,1) infinite;
        }

        /* fancy — エメラルド〜ダイヤモンド */
        .lv-tier-chip.fancy {
          border:2px solid transparent; color:var(--tier); padding:4px 12px; font-size:.72rem; letter-spacing:.05em;
          background:
            linear-gradient(160deg, color-mix(in srgb, var(--tier) 26%, var(--background)), color-mix(in srgb, var(--tier) 8%, var(--background))) padding-box,
            linear-gradient(115deg, var(--tier), #fff 42%, var(--tier-edge) 68%, var(--tier)) border-box;
          text-shadow:0 0 10px color-mix(in srgb, var(--tier) 60%, transparent);
          animation:chipPulse 2.4s ease-in-out infinite;
        }
        .lv-tier-chip.fancy::after { opacity:.7; }

        /* wild — エリート以降。縁が回り、札そのものが発光する */
        .lv-tier-chip.wild {
          border:2px solid transparent; color:#fff; padding:4px 13px; font-size:.72rem; letter-spacing:.06em;
          background:
            linear-gradient(160deg, color-mix(in srgb, var(--tier) 42%, #0b0d1a), color-mix(in srgb, var(--tier) 14%, #0b0d1a)) padding-box,
            conic-gradient(from var(--chip-ang), var(--tier), #fff, var(--tier-edge), var(--tier), #fff, var(--tier)) border-box;
          text-shadow:0 0 8px var(--tier), 0 0 20px var(--tier);
          animation:chipSpin var(--chip-spin) linear infinite, chipPulse var(--chip-sheen) ease-in-out infinite;
        }
        .lv-tier-chip.wild::after { opacity:.85; mix-blend-mode:screen; }
        /* キング — 縁も光も虹 */
        .lv-tier-chip.wild.king {
          background:
            linear-gradient(160deg, rgba(18,12,32,.94), rgba(38,18,52,.94)) padding-box,
            conic-gradient(from var(--chip-ang), #ff5e5e, #ffd24d, #5eff8b, #5ec8ff, #b15eff, #ff5ec8, #ff5e5e) border-box;
          animation:chipSpin var(--chip-spin) linear infinite, chipPulse var(--chip-sheen) ease-in-out infinite, chipHue 4s linear infinite;
        }

        .lv-card-top { display:flex; align-items:baseline; flex-wrap:wrap; gap:6px 9px; }
        .lv-theme-btn { align-self:flex-start; display:flex; align-items:center; gap:6px; font-family:inherit;
          background:var(--accent); border:1.5px solid; border-radius:99px; padding:7px 14px;
          font-size:.76rem; font-weight:800; cursor:pointer; transition:transform .12s, box-shadow .12s; }
        .lv-theme-btn:hover { transform:translateY(-1px); box-shadow:0 4px 14px -6px currentColor; }
        .lv-hero-bar { height:9px; background:rgba(0,0,0,0.12); border-radius:99px; overflow:hidden; }
        .lv-hero-fill { height:100%; border-radius:99px; transition:width .6s ease; }

        /* ── ティアのオーラ（Tier 9〜）────────────────────────────────
           2枚の光の輪を逆回転させ、内側の輪には小さな光の粒も焼き込んで、
           カードごと魔法陣のように渦巻いて見えるようにする。段が上がるほど
           太く・濃く・速くなり、最高段は虹色＋色相が巡回する。
           「回転」はコンジックグラデーションの開始角度（--lv-ang1/2）を
           animate して作る — pseudo-element の箱自体を rotate() すると、
           このカードのような横長ピルの対角線ぶん回転時にバウンディング
           ボックスが大きく振れて、隣のカードまで色がにじんでしまうため。 */
        .lv-aura-wrap { position:relative; isolation:isolate; }
        .lv-aura-wrap.on::before {
          content:''; position:absolute; inset:calc(var(--aura-spread) * -1); border-radius:28px; z-index:0;
          background:var(--aura); filter:blur(var(--aura-blur));
          animation:lvAuraSpin1 var(--aura-spin) linear infinite, lvAuraPulse 2.1s ease-in-out infinite;
        }
        .lv-aura-wrap.rainbow.on::before {
          animation:lvAuraSpin1 var(--aura-spin) linear infinite, lvAuraPulse 2.1s ease-in-out infinite, lvAuraHue 3.2s linear infinite;
        }
        .lv-aura-wrap.on::after {
          content:''; position:absolute; inset:calc(var(--aura-spread2) * -1); border-radius:22px; z-index:0; pointer-events:none;
          background:var(--aura2); filter:blur(var(--aura-blur2)); mix-blend-mode:screen;
          animation:lvAuraSpin2 var(--aura-spin2) linear infinite, lvAuraPulse2 1.5s ease-in-out infinite;
        }
        .lv-aura-wrap > :global(*) { position:relative; z-index:1; }
        .lv-hero.glowing, .lv-card.glowing { animation:lvCardGlow 1.5s ease-in-out infinite; overflow:hidden; }
        /* カード面を横切る金属光沢。トロフィー本体（LevelIcon）の光沢と同じ
           発想で、カードそのものが磨かれた金属板のように光を返す。 */
        .lv-hero.glowing::after, .lv-card.glowing::after {
          content:''; position:absolute; inset:0; z-index:2; pointer-events:none; border-radius:inherit;
          background:linear-gradient(100deg, transparent 43%, var(--tier-edge) 48%, var(--tier-metal) 50%, var(--tier-edge) 52%, transparent 57%);
          background-size:420% 100%; background-repeat:no-repeat;
          opacity:var(--card-sheen-op);
          animation:lvCardSheen var(--card-sheen-dur) cubic-bezier(.45,.05,.3,1) infinite;
        }
        /* 経験値バーにも光が流れる */
        .glowing .lv-hero-fill, .glowing .lv-fill { position:relative; overflow:hidden; }
        .glowing .lv-hero-fill::after, .glowing .lv-fill::after {
          content:''; position:absolute; inset:0;
          background:linear-gradient(100deg, transparent 30%, rgba(255,255,255,.85) 50%, transparent 70%);
          background-size:220% 100%; background-repeat:no-repeat;
          animation:lvCardSheen calc(var(--card-sheen-dur) * 0.8) linear infinite;
        }
        .lv-aura-wrap.rainbow .lv-hero.glowing, .lv-aura-wrap.rainbow .lv-card.glowing {
          animation:lvCardGlow 1.5s ease-in-out infinite, lvBorderHue 3.2s linear infinite;
        }
        @property --lv-ang1 { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
        @property --lv-ang2 { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
        @keyframes lvAuraSpin1 { from { --lv-ang1:0deg; } to { --lv-ang1:360deg; } }
        @keyframes lvAuraSpin2 { from { --lv-ang2:360deg; } to { --lv-ang2:0deg; } }
        @keyframes lvAuraPulse {
          0%,100% { transform:scale(0.94); opacity:calc(var(--aura-opacity) * .55); }
          50%     { transform:scale(1.1);  opacity:var(--aura-opacity); }
        }
        @keyframes lvAuraPulse2 {
          0%,100% { transform:scale(1.08); opacity:calc(var(--aura-opacity2) * .45); }
          50%     { transform:scale(0.9);  opacity:var(--aura-opacity2); }
        }
        @keyframes lvAuraHue {
          from { filter:blur(var(--aura-blur)) hue-rotate(0deg); }
          to   { filter:blur(var(--aura-blur)) hue-rotate(360deg); }
        }
        @keyframes lvCardSheen {
          0%       { background-position:190% 0; }
          62%,100% { background-position:-90% 0; }
        }
        @keyframes lvCardGlow {
          0%,100% { box-shadow:0 0 10px -2px var(--tier), 0 0 18px -12px var(--tier), inset 0 0 18px -14px var(--tier); }
          50%     { box-shadow:0 0 24px 1px var(--tier), 0 0 36px -8px var(--tier), inset 0 0 26px -8px var(--tier); }
        }
        @keyframes lvBorderHue {
          0%   { border-color:#ff5e5e; }
          16%  { border-color:#ffd24d; }
          33%  { border-color:#5eff8b; }
          50%  { border-color:#5ec8ff; }
          66%  { border-color:#b15eff; }
          83%  { border-color:#ff5ec8; }
          100% { border-color:#ff5e5e; }
        }
        @media (prefers-reduced-motion: reduce) {
          .lv-aura-wrap.on::before, .lv-aura-wrap.on::after, .lv-hero.glowing, .lv-card.glowing,
          .lv-hero.glowing::after, .lv-card.glowing::after,
          .glowing .lv-hero-fill::after, .glowing .lv-fill::after { animation:none !important; }
          .lv-hero.glowing::after, .lv-card.glowing::after { display:none; }
        }

        /* ── Total view ── */
        .lv-card { background:var(--accent); border:1.5px solid var(--border); border-radius:18px; padding:16px 18px; display:flex; align-items:center; gap:15px; }
        .lv-card-icon { width:114px; height:114px; flex-shrink:0; border-radius:18px; border:1.5px solid; display:flex; align-items:center; justify-content:center; }
        .lv-card-body { flex:1; min-width:0; display:flex; flex-direction:column; gap:8px; }
        .lv-num { font-size:1.7rem; font-weight:900; line-height:1; white-space:nowrap; }
        .lv-bar { height:10px; background:rgba(0,0,0,0.12); border-radius:99px; overflow:hidden; }
        .lv-fill { height:100%; border-radius:99px; transition:width .6s ease; }
        .lv-next { font-size:.76rem; font-weight:700; color:var(--fg-muted); }
        .grand-card { background:linear-gradient(135deg,color-mix(in srgb,var(--primary) 18%,var(--background)),var(--background)); border:1px solid color-mix(in srgb,var(--primary) 30%,transparent); border-radius:18px; padding:22px 18px; display:flex; flex-direction:column; align-items:center; gap:6px; }
        .grand-label { font-size:.82rem; font-weight:700; color:var(--fg-muted); }
        .grand-total { font-size:2.4rem; font-weight:900; color:var(--primary); line-height:1.1; text-align:center; }
        .grand-sub { font-size:.74rem; font-weight:600; color:var(--fg-muted); }
        .breakdown-pct { font-size:.68rem; font-weight:700; color:var(--fg-muted); text-align:right; }

        /* ── Recent sessions ── */
        .recent-section { display:flex; flex-direction:column; gap:6px; }
        .recent-title { font-size:.75rem; font-weight:700; color:var(--fg-muted); margin-bottom:2px; }
        .recent-row-wrap { position:relative; border-radius:12px; overflow:hidden; }
        .recent-row-inner { display:flex; align-items:center; gap:8px; background:var(--accent); border:1px solid var(--border); border-radius:12px; padding:8px 10px; transform:translateX(0); transition:transform .22s ease; position:relative; z-index:1; user-select:none; }
        .recent-row-inner.swiped { transform:translateX(-64px); border-radius:12px 0 0 12px; }
        .recent-row-inner.editing { flex-direction:column; align-items:stretch; gap:6px; }
        .recent-row-top { display:flex; align-items:center; gap:8px; flex:1; min-width:0; }
        .recent-swipe-del { position:absolute; right:0; top:0; bottom:0; width:64px; background:#ef4444; color:#fff; border:none; cursor:pointer; display:flex; align-items:center; justify-content:center; border-radius:0 12px 12px 0; }
        .recent-swipe-del:active { background:#dc2626; }
        .recent-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
        .recent-info { flex:1; display:flex; flex-direction:column; gap:1px; min-width:0; }
        .recent-cat { font-size:.78rem; font-weight:600; color:var(--foreground); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .recent-time { font-size:.65rem; color:var(--fg-muted); }
        .recent-dur-wrap { flex-shrink:0; }
        .recent-dur-btn { display:flex; align-items:center; gap:4px; font-size:.8rem; font-weight:700; color:var(--primary); background:transparent; border:none; cursor:pointer; padding:3px 6px; border-radius:6px; }
        .recent-dur-btn:hover { background:color-mix(in srgb,var(--primary) 10%,transparent); }
        .recent-edit-icon { opacity:.5; }
        .recent-edit-area { display:flex; flex-direction:column; gap:5px; }
        .recent-edit-row { display:flex; align-items:center; gap:3px; flex-wrap:wrap; }
        .recent-edit-date { width:118px; background:var(--background); border:1.5px solid var(--primary); border-radius:6px; padding:3px 5px; font-size:.78rem; font-weight:600; color:var(--foreground); outline:none; font-family:inherit; }
        .recent-edit-time { width:76px; background:var(--background); border:1.5px solid var(--primary); border-radius:6px; padding:3px 5px; font-size:.78rem; font-weight:600; color:var(--foreground); outline:none; font-family:inherit; }
        .recent-edit-sep { font-size:.72rem; color:var(--fg-muted); font-weight:600; }
        .recent-confirm-btn { width:22px; height:22px; border-radius:6px; background:var(--primary); border:none; color:#fff; cursor:pointer; display:flex; align-items:center; justify-content:center; flex-shrink:0; }
        .recent-cat-edit-row { display:flex; gap:5px; flex-wrap:wrap; align-items:center; padding:2px 0; }
        .rce-chip { display:flex; align-items:center; gap:4px; padding:3px 9px; border-radius:99px; font-size:.7rem; font-weight:600; background:var(--background); border:1.5px solid var(--border); color:var(--fg-muted); cursor:pointer; white-space:nowrap; transition:all .12s; }
        .rce-chip.rce-chip-active { border-color:var(--primary); color:var(--primary); background:color-mix(in srgb,var(--primary) 10%,var(--background)); }
        .rce-dot { width:7px; height:7px; border-radius:50%; flex-shrink:0; }

        /* ── Stats ── */
        .period-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
        .period-btn { padding:7px 20px; border-radius:20px; font-size:.8rem; font-weight:700; cursor:pointer; background:var(--accent); border:1.5px solid var(--border); color:var(--fg-muted); transition:all .15s; }
        .period-btn.active { background:var(--primary); color:#fff; border-color:var(--primary); }
        .period-nav { display:flex; align-items:center; gap:4px; margin-left:auto; }
        .period-nav-btn { width:28px; height:28px; display:flex; align-items:center; justify-content:center; border-radius:8px; background:var(--accent); border:1px solid var(--border); color:var(--fg-muted); cursor:pointer; transition:all .15s; }
        .period-nav-btn:hover:not(:disabled) { color:var(--primary); border-color:var(--primary); }
        .period-nav-btn:disabled { opacity:.3; cursor:default; }
        .period-nav-label { font-size:.72rem; font-weight:600; color:var(--fg-muted); white-space:nowrap; padding:0 4px; min-width:80px; text-align:center; }
        .summary-row { display:flex; gap:10px; }
        .summary-card { flex:1; background:var(--accent); border:1px solid var(--border); border-radius:14px; padding:14px; display:flex; flex-direction:column; align-items:center; gap:4px; }
        .summary-val { font-size:1.5rem; font-weight:800; color:var(--foreground); }
        .summary-lbl { font-size:.68rem; font-weight:600; color:var(--fg-muted); text-align:center; }

        .chart-card { background:var(--accent); border:1px solid var(--border); border-radius:14px; padding:14px; }
        .chart-title { font-size:.75rem; font-weight:700; color:var(--fg-muted); margin-bottom:10px; }
        .bar-chart { display:flex; gap:3px; align-items:flex-end; height:130px; }
        .bar-col { flex:1; display:flex; flex-direction:column; align-items:center; gap:3px; height:100%; min-width:0; cursor:pointer; }
        .bar-wrap { flex:1; width:100%; display:flex; align-items:flex-end; }
        .bar-stack { width:100%; display:flex; flex-direction:column-reverse; border-radius:4px 4px 0 0; overflow:hidden; transition:height .4s ease; }
        .bar-stack.cur { outline:2px solid var(--primary); outline-offset:-1px; }
        .bar-stack.sel { outline:2px solid var(--primary); outline-offset:-1px; opacity:1; filter:brightness(1.15); }
        .bar-seg { width:100%; min-height:1px; }
        .bar-label { font-size:0.58rem; color:var(--fg-muted); text-align:center; white-space:nowrap; overflow:hidden; width:100%; text-overflow:ellipsis; }
        .bar-label.sel { color:var(--primary); font-weight:800; }
        .bar-detail { margin-top:12px; background:var(--background); border:1px solid var(--border); border-radius:12px; padding:11px 14px; display:flex; flex-direction:column; gap:6px; animation:fadeUp .18s ease; }
        @keyframes fadeUp { from { opacity:0; transform:translateY(4px); } to { opacity:1; transform:translateY(0); } }
        .bar-detail-label { font-size:.7rem; font-weight:700; color:var(--fg-muted); }
        .bar-detail-total { font-size:1.1rem; font-weight:800; color:var(--foreground); }
        .bar-detail-segs { display:flex; flex-direction:column; gap:4px; margin-top:2px; }
        .bar-detail-seg { display:flex; align-items:center; gap:7px; }
        .bar-detail-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
        .bar-detail-name { flex:1; font-size:.8rem; color:var(--foreground); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .bar-detail-time { font-size:.78rem; font-weight:700; color:var(--fg-muted); font-variant-numeric:tabular-nums; flex-shrink:0; }

        .cat-breakdown { background:var(--accent); border:1px solid var(--border); border-radius:14px; padding:14px; display:flex; flex-direction:column; gap:10px; }
        .breakdown-title { font-size:.75rem; font-weight:700; color:var(--fg-muted); }
        .breakdown-row { display:flex; flex-direction:column; gap:4px; }
        .breakdown-head { display:flex; align-items:center; gap:7px; }
        .breakdown-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
        .breakdown-name { flex:1; font-size:.82rem; color:var(--foreground); font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .breakdown-time { font-size:.78rem; color:var(--fg-muted); font-weight:600; font-variant-numeric:tabular-nums; flex-shrink:0; }
        .breakdown-bar-bg { height:5px; background:rgba(0,0,0,0.1); border-radius:99px; overflow:hidden; }
        .breakdown-bar-fill { height:100%; border-radius:99px; transition:width .5s ease; }

        .no-sessions { display:flex; flex-direction:column; align-items:center; gap:10px; padding:30px 0; text-align:center; color:var(--fg-muted); font-size:.88rem; }
        .no-sessions-img { width:100px; height:100px; object-fit:contain; opacity:.7; animation:float 3s ease-in-out infinite; }
        .no-sessions-sub { font-size:.78rem; }
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }

        /* ── Bottom nav — hidden everywhere (mobile uses BackBubble) ── */
        .st-bottom-nav { display:none; }

        /* スキン背景が敷かれているとき: 半透明チップを不透明にして可読性を保つ */
        .st-container.has-skin-bg .today-card {
          background: rgba(255, 252, 246, 0.92);
          border-color: rgba(0, 0, 0, 0.08);
        }
        .st-container.has-skin-bg .pomo-chip.focus,
        .st-container.has-skin-bg .pomo-chip.break {
          background: rgba(255, 252, 246, 0.85);
        }
      `}</style>
    </div>
  );
}
