'use client';

import { memo } from 'react';
import type { Season, SkyState } from './sky';
import s from './home.module.css';

// Deterministic scatter (golden-angle) so re-renders never reshuffle.
const STARS = Array.from({ length: 46 }, (_, i) => ({
  x: (i * 137.508) % 100, y: (i * 89.3) % 62, r: i % 7 === 0 ? 3 : i % 3 === 0 ? 2 : 1.3, d: (i * 0.37) % 4,
}));
const FLAKES = Array.from({ length: 16 }, (_, i) => ({
  x: ((i * 0.618034) % 1) * 100, size: 5 + (i * 5) % 6, dur: 11 + (i * 3) % 9, delay: -(i * 2.7) % 20,
}));

const HILLS: Record<Season, { far: string; mid: string; near: string; tree: string }> = {
  spring: { far: '#a9d6b4', mid: '#7fc48f', near: '#5fae74', tree: '#f3a9bf' },
  summer: { far: '#8fcfae', mid: '#55b384', near: '#2f9a6b', tree: '#1f7d58' },
  autumn: { far: '#e3c48b', mid: '#d79d5c', near: '#b9783f', tree: '#c4532f' },
  winter: { far: '#cfe0ef', mid: '#e6f0f8', near: '#ffffff', tree: '#4f8579' },
};

function Tree({ x, y, k, fill, season }: { x: number; y: number; k: number; fill: string; season: Season }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${k})`}>
      <rect x="-2" y="-4" width="4" height="12" fill="#7a5a45" />
      {season === 'winter' ? (
        <>
          <path d="M0-44 14-22H8L18-4H-18L-8-22h-6Z" fill={fill} />
          <path d="M0-44 7-33q-3 4-7 1-4 4-7-1ZM-13-13q6 5 13 0 7 5 13 0l5 9H-18Z" fill="#fff" />
        </>
      ) : <path d="M0-40c12 0 19 9 17 19 6 9-2 18-17 18s-23-9-17-18c-2-10 5-19 17-19Z" fill={fill} />}
    </g>
  );
}

const CLOUD = 'M18 46C4 46 0 28 14 24 14 8 36 2 46 14 58 2 82 8 82 24c18-2 22 22 4 22Z';

function HomeSky({ sky, season }: { sky: SkyState; season: Season }) {
  const c = HILLS[season];
  return (
    <div
      className={s.sky}
      aria-hidden="true"
      style={{ background: `linear-gradient(180deg, ${sky.colors[0]}, ${sky.colors[1]} 48%, ${sky.colors[2]} 84%)` }}
    >
      {sky.night > 0.3 && (
        <div style={{ opacity: sky.night }}>
          {STARS.map((st, i) => (
            <i key={i} className={s.star}
              style={{ left: `${st.x}%`, top: `${st.y}%`, width: st.r, height: st.r, animationDelay: `-${st.d}s` }} />
          ))}
        </div>
      )}

      <div className={sky.orb.kind === 'sun' ? s.sun : s.moon} style={{ left: `${sky.orb.x}%`, top: `${sky.orb.y}%` }} />

      {[0, 1, 2].map(i => (
        <svg key={i} className={`${s.cloud} ${s[`cloud${i}`]}`} viewBox="0 0 104 48" style={{ opacity: 0.85 - sky.night * 0.65 }}>
          <path d={CLOUD} fill="#fff" />
        </svg>
      ))}

      <svg className={s.hills} viewBox="0 0 390 210" preserveAspectRatio="xMidYMax slice"
        style={{ filter: `brightness(${1 - sky.night * 0.52}) saturate(${1 - sky.night * 0.25})` }}>
        <path d="M-200 92Q-70 30 60 84T260 62 450 88 640 60V210H-200Z" fill={c.far} />
        <path d="M-200 122Q-40 150 90 112T330 116 640 100V210H-200Z" fill={c.mid} />
        <Tree x={26} y={104} k={0.8} fill={c.tree} season={season} />
        <Tree x={64} y={106} k={1.15} fill={c.tree} season={season} />
        <Tree x={262} y={106} k={0.9} fill={c.tree} season={season} />
        <path d="M-200 168Q-20 124 150 152T420 142 640 160V210H-200Z" fill={c.near} />
      </svg>

      {season !== 'summer' && FLAKES.map((f, i) => (
        <i key={i} className={`${s.flake} ${s[season]}`}
          style={{ left: `${f.x}%`, width: f.size, height: f.size, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s` }} />
      ))}
    </div>
  );
}

export default memo(HomeSky);
