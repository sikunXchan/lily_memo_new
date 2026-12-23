'use client';

import { useEffect, useRef } from 'react';
import type { LevelTier } from '@/lib/level';
import { LEVEL_TIERS, hoursForTier, tierName, tierNumber } from '@/lib/level';
import { useT } from '@/lib/i18n';
import LevelIcon from '../LevelIcon';
import { materialFor } from './materials';
import s from './level.module.css';

/** 数字がスロットのように回って止まる。1の位だけ余分に1周する。 */
function Reel({ from, to, run }: { from: number; to: number; run: boolean }) {
  const target = String(to).split('');
  const start = String(from).padStart(target.length, ' ').split('');
  return (
    <span className={s.reel} aria-label={String(to)}>
      {target.map((d, i) => {
        const b = +d, a = start[i] === ' ' ? null : +start[i];
        const steps = from === to ? 0 : ((b - (a ?? 0) + 10) % 10) + (i === target.length - 1 ? 10 : 0);
        const strip = [a, ...Array.from({ length: steps }, (_, n) => ((a ?? 0) + n + 1) % 10)];
        return (
          <span key={`${target.length}-${i}`} className={s.digit} aria-hidden="true">
            <span className={s.strip} style={{ transform: `translateY(${run ? -(strip.length - 1) : 0}em)`, transitionDelay: `${i * 90}ms` }}>
              {strip.map((n, k) => <i key={k}>{n}</i>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}

interface Props {
  tier: LevelTier;
  level: number;
  fromLevel?: number;
  /** false の間は数字を回さず fromLevel のまま待つ */
  run?: boolean;
  /** 入場の回転。段位が変わったときは大きく回る */
  entry?: 'rise' | 'evolve' | 'none';
  /** ページの中に置くとき。縦スクロールは止めない */
  inline?: boolean;
}

/** 段位カード。指やマウスで傾けると、箔の光る場所が動く。 */
export default function LevelCard({ tier, level, fromLevel = level, run = true, entry = 'none', inline = false }: Props) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const m = materialFor(tier);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let tx = 0, ty = 0, x = 0, y = 0, vx = 0, vy = 0, held = false, raf = 0, last = performance.now();
    const paint = () => {
      el.style.setProperty('--ry', `${(x * 24).toFixed(2)}deg`);
      el.style.setProperty('--rx', `${(-y * 20).toFixed(2)}deg`);
      el.style.setProperty('--px', `${(50 + x * 50).toFixed(1)}%`);
      el.style.setProperty('--py', `${(50 + y * 50).toFixed(1)}%`);
      el.style.setProperty('--sx', x.toFixed(3));
      el.style.setProperty('--sy', y.toFixed(3));
    };
    const frame = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      // 触っていない間も、ゆっくり傾いて箔を見せる
      const gx = held ? tx : Math.sin(now / 1700) * 0.42, gy = held ? ty : Math.cos(now / 2300) * 0.26;
      const k = held ? 170 : 40, c = held ? 18 : 7;
      vx += ((gx - x) * k - vx * c) * dt; vy += ((gy - y) * k - vy * c) * dt;
      x += vx * dt; y += vy * dt;
      paint();
      raf = requestAnimationFrame(frame);
    };
    const aim = (e: PointerEvent) => {
      const q = el.getBoundingClientRect();
      tx = Math.max(-1, Math.min(1, ((e.clientX - q.left) / q.width) * 2 - 1));
      ty = Math.max(-1, Math.min(1, ((e.clientY - q.top) / q.height) * 2 - 1));
    };
    const down = (e: PointerEvent) => { held = true; aim(e); el.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => { if (e.pointerType === 'mouse') held = true; if (held) aim(e); };
    const up = () => { held = false; };
    paint();
    if (still) return;
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('pointerleave', up);
    };
  }, []);

  const name = tierName(tier, t);
  return (
    <div className={s.cardWrap} style={inline ? { touchAction: 'pan-y' } : undefined} ref={ref} onClick={e => e.stopPropagation()}>
      <div className={s.tilt}>
        <div className={`${s.spin} ${entry === 'none' ? '' : s[entry]}`}>
          <div className={s.back} style={{ background: m.frame }}>
            <div className={s.backInner} style={{ background: m.plate }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="" draggable={false} />
            </div>
          </div>
          <div className={s.front} style={{ background: m.frame }}>
            <div className={s.panel} style={{ background: m.panel }}>
              <div className={`${s.foil} ${s[m.foil]}`} />
              <div className={s.trophy}><LevelIcon tier={tier} size={230} /></div>
              <div className={s.lv}>
                <small>Lv</small>
                <Reel from={fromLevel} to={level} run={run} />
              </div>
              <span className={s.no}>{tierNumber(tier)}/{LEVEL_TIERS.length}</span>
            </div>
            <div className={s.plate} style={{ background: m.plate, color: m.ink }}>
              <strong style={name.length > 9 ? { fontSize: 20 } : undefined}>{name}</strong>
              <span>{tier.minLevel > 1 ? t('累計 {h} 時間 到達', { h: Math.round(hoursForTier(tier)) }) : t('はじめの一歩')}</span>
            </div>
            <div className={s.glare} />
          </div>
        </div>
      </div>
    </div>
  );
}
