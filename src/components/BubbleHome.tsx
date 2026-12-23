'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Book, FileText, Sparkles, GraduationCap, Settings, ListTodo } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { db } from '@/lib/db';
import { useCharacterSkin, AmbientOverlay } from './CharacterSkinContext';
import { useT } from '@/lib/i18n';
import { getAppLang } from '@/lib/appLang';
import HomeSky from './home/HomeSky';
import PhotoLine from './home/PhotoLine';
import { getSeason, getSky } from './home/sky';
import { popBubble } from './home/popBubble';
import { useBubblePhysics } from './home/useBubblePhysics';
import s from './home/home.module.css';

interface BubbleDef { key: string; label: string; icon: LucideIcon; tint: string; size: number; ax: number; ay: number }

// ax / ay は泡の置き場に対する中心の割合。大きさは幅 390px のときの px。
const BUBBLES: BubbleDef[] = [
  { key: 'memos',    label: 'メモ', icon: Book,          tint: '#ff9db0', size: 142, ax: 0.27, ay: 0.20 },
  { key: 'ai',       label: 'AI',   icon: Sparkles,      tint: '#a9b8ff', size: 118, ax: 0.75, ay: 0.17 },
  { key: 'study',    label: '学習', icon: GraduationCap, tint: '#7fdca0', size: 122, ax: 0.60, ay: 0.49 },
  { key: 'todo',     label: 'ToDo', icon: ListTodo,      tint: '#ffd36e', size: 98,  ax: 0.20, ay: 0.58 },
  { key: 'pdf',      label: 'PDF',  icon: FileText,      tint: '#c9a4ff', size: 92,  ax: 0.44, ay: 0.82 },
  { key: 'settings', label: '設定', icon: Settings,      tint: '#b9cbe0', size: 76,  ax: 0.13, ay: 0.87 },
];

const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

interface BubbleHomeProps {
  onSelectNote: (id: number) => void;
  onNavigate: (tab: string) => void;
}

export default function BubbleHome({ onNavigate }: BubbleHomeProps) {
  const { homeBackgroundSrc } = useCharacterSkin();
  const t = useT();

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  const sky = useMemo(() => getSky(now), [now]);
  const season = getSeason(now);
  const today = localDate(now);

  const noteCount = useLiveQuery(() => db.notes.filter(n => !n.deletedAt).count()) ?? 0;
  const todos = useLiveQuery(() => db.todos.filter(d => !d.done && !d.deletedAt).toArray()) ?? [];
  const studySec = useLiveQuery(
    () => db.studySessions.filter(x => !x.deletedAt && x.date === today).toArray()
      .then(list => list.reduce((sum, x) => sum + x.duration, 0)),
    [today],
  ) ?? 0;
  const pinned = todos.filter(d => d.pinned);

  const [hideAlbum, setHideAlbum] = useState(() => localStorage.getItem('lily_hide_home_album') === '1');
  useEffect(() => {
    const read = () => setHideAlbum(localStorage.getItem('lily_hide_home_album') === '1');
    window.addEventListener('lily-settings-changed', read);
    return () => window.removeEventListener('lily-settings-changed', read);
  }, []);

  const [flight, setFlight] = useState(0);

  const info: Record<string, string> = {
    memos: noteCount ? t('{n}件', { n: noteCount }) : '',
    todo: todos.length ? t('残り{n}', { n: todos.length }) : '',
    study: studySec >= 60 ? t('今日{n}分', { n: Math.floor(studySec / 60) }) : '',
  };
  // ToDo が溜まるほど泡がふくらむ（10件で頭打ち）
  const bubbles = BUBBLES.map(b => b.key === 'todo' ? { ...b, size: b.size + Math.min(10, todos.length) * 3 } : b);

  const areaRef = useBubblePhysics(bubbles, (key, el) =>
    popBubble(el, BUBBLES.find(b => b.key === key)!.tint, () => onNavigate(key)));

  const dateLabel = now.toLocaleDateString(getAppLang() === 'en' ? 'en-US' : 'ja-JP', { month: 'long', day: 'numeric', weekday: 'long' });

  return (
    <div
      className={s.root}
      style={{
        '--ink': homeBackgroundSrc ? '#17324f' : sky.ink,
        // 暗い空では膜の中が濁って見えるので、中心を白くして文字を読みやすくする
        ...((homeBackgroundSrc || sky.night > 0.3) && { '--milk': 0.93 }),
        ...(homeBackgroundSrc && { backgroundImage: `url(${homeBackgroundSrc})` }),
      } as React.CSSProperties}
    >
      {!homeBackgroundSrc && <HomeSky sky={sky} season={season} />}
      <AmbientOverlay />

      <header className={`${s.header} ${homeBackgroundSrc ? s.chip : ''}`}>
        <h1 className={s.title}>Lily Memo 4.0</h1>
        <p className={s.date}>{dateLabel}</p>
      </header>

      {pinned.length > 0 && (
        <button className={s.flight} onClick={() => onNavigate('todo')} aria-label={pinned.map(p => p.text).join('、')}>
          <span className={s.tow} onAnimationIteration={() => setFlight(f => f + 1)}>
            <span className={s.banner}>{pinned[flight % pinned.length].text}</span>
            <span className={s.string} />
            <svg className={s.plane} viewBox="0 0 42 32" aria-hidden="true">
              <path d="M0 6 42 14 12 20Z" fill="#fff" />
              <path d="M12 20 42 14 16 30Z" fill="#c5d8ea" />
              <path d="M12 20 42 14 9 17Z" fill="#9db8d2" />
            </svg>
          </span>
        </button>
      )}

      <nav className={s.area} ref={areaRef}>
        {bubbles.map(({ key, label, icon: Icon, tint, size }) => (
          <button key={key} data-bubble={key} className={`${s.bubble} ${size < 90 ? s.small : ''}`}>
            <span className={s.film} style={{ '--tint': tint } as React.CSSProperties}>
              <Icon size={Math.round(size * 0.24)} strokeWidth={2.2} aria-hidden="true" />
              <span className={s.name}>{t(label)}</span>
              {info[key] && <span className={s.info}>{info[key]}</span>}
            </span>
          </button>
        ))}
      </nav>

      {!hideAlbum && <PhotoLine />}
    </div>
  );
}
