'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { db } from '@/lib/db';
import type { AlbumPhoto } from '@/lib/db';
import { useT } from '@/lib/i18n';
import s from './home.module.css';

const SPLASH_IMAGES = Array.from({ length: 9 }, (_, i) => `/splash-0${i + 1}.png`);
const TILT = [-3, 2, -1.5, 3.5, -2.5];

/** ホーム下の写真。ひもに洗濯ばさみで吊るし、横に流すと勢いで揺れる。 */
export default function PhotoLine() {
  const t = useT();
  const photos = useLiveQuery<AlbumPhoto[]>(() => db.albumPhotos.orderBy('createdAt').toArray());
  const [items, setItems] = useState<{ id: number; src: string }[]>([]);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const next = (photos ?? []).map(p => ({ id: p.id!, src: URL.createObjectURL(p.blob) }));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems(next);
    return () => next.forEach(p => URL.revokeObjectURL(p.src));
  }, [photos]);

  // 流した速さを角度のばねに渡す。止まったらループも止める。
  useEffect(() => {
    const el = lineRef.current;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let left = el.scrollLeft, ang = 0, vel = 0, last = 0, raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const moved = el.scrollLeft - left;
      left = el.scrollLeft;
      vel += (moved * 9 - ang * 70 - vel * 3.2) * dt;
      ang = Math.max(-22, Math.min(22, ang + vel * dt * 6));
      el.style.setProperty('--swing', `${ang.toFixed(2)}deg`);
      raf = Math.abs(ang) + Math.abs(vel) > 0.05 || moved ? requestAnimationFrame(tick) : 0;
    };
    const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
    el.addEventListener('scroll', kick, { passive: true });
    return () => { el.removeEventListener('scroll', kick); cancelAnimationFrame(raf); };
  }, []);

  const addPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    for (const file of Array.from(e.target.files ?? [])) {
      const buf = await file.arrayBuffer();
      await db.albumPhotos.add({ blob: new Blob([buf], { type: file.type }), mimeType: file.type, createdAt: Date.now() });
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const endPress = () => { if (pressTimer.current) clearTimeout(pressTimer.current); pressTimer.current = null; };
  const startPress = (id: number) => { endPress(); pressTimer.current = setTimeout(() => setDeleteId(id), 600); };

  const own = items.length > 0;
  const shown = own ? items : SPLASH_IMAGES.map((src, i) => ({ id: -1 - i, src }));

  return (
    <div className={s.photos}>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={addPhotos} />
      <div className={s.line} ref={lineRef}>
        <button className={`${s.peg} ${s.add}`} onClick={() => fileRef.current?.click()} aria-label={t('写真を追加')}>
          <svg className={s.rope} viewBox="0 0 92 16" preserveAspectRatio="none" aria-hidden="true"><path d="M0 3Q46 13 92 3" /></svg>
          <span className={s.print}><Camera size={22} /></span>
        </button>
        {shown.map((p, i) => (
          <div key={p.id} className={s.peg}>
            <svg className={s.rope} viewBox="0 0 92 16" preserveAspectRatio="none" aria-hidden="true"><path d="M0 3Q46 13 92 3" /></svg>
            <span className={s.print} style={{ '--tilt': `${TILT[i % TILT.length]}deg`, animationDelay: `${-i * 0.8}s` } as React.CSSProperties}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={p.src} alt={own ? t('写真') : ''} draggable={false}
                onPointerDown={own ? () => startPress(p.id) : undefined}
                onPointerUp={endPress} onPointerCancel={endPress} onPointerLeave={endPress}
                onContextMenu={e => e.preventDefault()}
                onClick={() => setDeleteId(d => (d === p.id ? d : null))}
              />
              {deleteId === p.id && (
                <button className={s.del} aria-label={t('削除')}
                  onClick={() => { void db.albumPhotos.delete(p.id); setDeleteId(null); }}>
                  <X size={14} strokeWidth={3} />
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
