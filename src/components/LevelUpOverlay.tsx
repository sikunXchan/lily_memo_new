'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LevelTier } from '@/lib/level';
import { LEVEL_TIERS_ASC, fxSpecFor, tierForLevel, tierName, tierNumber } from '@/lib/level';
import { useT } from '@/lib/i18n';
import LevelIcon from './LevelIcon';
import LevelCard from './level/LevelCard';
import { FxEngine } from './level/fxEngine';
import { materialFor } from './level/materials';
import s from './level/level.module.css';

// レベルが上がるたびに出す全画面演出。
//
//   普段のレベルアップ … カードが下から回りながら飛んできて着地し、数字が回る。
//     何度も見るものなので 1.5 秒ほどで終わる。
//   段位が変わったとき … charge（光を溜めながら古いトロフィーが白い影になり、
//     新しい姿と入れ替わる）→ 一瞬の暗転 → burst（弾けて新しいトロフィーが現れ、
//     段位名が落ちてくる）→ card。段が高いほど溜めが長く、弾け方も激しい。
//
// 途中でタップするとカードまで飛ばせる。view は図鑑から見返すとき用。

type Phase = 'charge' | 'burst' | 'card';
const CENTER = 0.42; // 演出の中心の高さ（画面に対する割合）。CSS の .stage と揃える

interface Props {
  tier: LevelTier;
  level: number;
  fromLevel: number;
  tierChanged: boolean;
  view?: boolean;
  onClose: () => void;
}

export default function LevelUpOverlay({ tier, level, fromLevel, tierChanged, view = false, onClose }: Props) {
  const t = useT();
  const [still] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const evolve = tierChanged && !view && !still;
  const [phase, setPhase] = useState<Phase>(evolve ? 'charge' : 'card');
  const [landed, setLanded] = useState(view || still);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engine = useRef<FxEngine | null>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  const oldRef = useRef<HTMLSpanElement>(null);
  const newRef = useRef<HTMLSpanElement>(null);
  const shownAt = useRef(0);

  const oldTier = tierForLevel(fromLevel);
  const m = materialFor(tier);
  const power = tierNumber(tier) / LEVEL_TIERS_ASC.length; // 0.04 … 1
  const next = LEVEL_TIERS_ASC[tierNumber(tier)];
  const isMax = !!fxSpecFor(tier)?.rainbow;

  useEffect(() => {
    if (still || !canvasRef.current) return;
    const fx = new FxEngine(canvasRef.current, m.shape, m.colors, CENTER);
    engine.current = fx;
    return () => { fx.destroy(); engine.current = null; };
  }, [still, m]);

  // charge: 影の入れ替わりがだんだん速くなり、最後に一点へ縮む
  useEffect(() => {
    if (phase !== 'charge') return;
    const total = 2100 + power * 1500, implode = 170, hush = 190;
    engine.current?.gather(total / 1000 - 0.35);
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / total);
      const core = coreRef.current, a = oldRef.current, b = newRef.current;
      if (core && a && b) {
        const white = Math.max(0, Math.min(1, (k - 0.2) / 0.3));
        const swap = k > 0.42 && Math.floor(((k - 0.42) / 0.58) ** 2 * 11) % 2 === 1;
        a.style.opacity = swap ? '0' : String(white);
        b.style.opacity = swap ? '1' : '0';
        (core.firstElementChild as HTMLElement).style.opacity = white >= 1 ? '0' : '1';
        const shake = k * k * 5;
        core.style.transform = `translate(${Math.sin(now / 17) * shake}px, ${Math.cos(now / 13) * shake}px) scale(${1 + k * 0.12})`;
        core.style.filter = `drop-shadow(0 0 ${6 + k * 34}px ${tier.color})`;
      }
      if (k < 1) { raf = requestAnimationFrame(step); return; }
      core?.animate([{ transform: 'scale(1.12)' }, { transform: 'scale(0)' }], { duration: implode, easing: 'cubic-bezier(.7,0,1,.6)', fill: 'forwards' });
      engine.current?.hush();
    };
    raf = requestAnimationFrame(step);
    const id = setTimeout(() => setPhase('burst'), total + implode + hush);
    return () => { cancelAnimationFrame(raf); clearTimeout(id); };
  }, [phase, power, tier.color]);

  useEffect(() => {
    if (phase !== 'burst') return;
    engine.current?.burst(0.35 + power * 0.65);
    engine.current?.drift(10 + power * 30);
    navigator.vibrate?.([30, 40, 90]);
    const again = power > 0.5 ? setTimeout(() => engine.current?.burst(power * 0.45), 620) : undefined;
    const id = setTimeout(() => setPhase('card'), 1900 + power * 900);
    return () => { clearTimeout(id); clearTimeout(again); };
  }, [phase, power]);

  useEffect(() => {
    if (phase !== 'card') return;
    shownAt.current = performance.now();
    engine.current?.hush();
    engine.current?.drift(view ? 6 : 6 + power * 24);
    if (view || still) return;
    const id = setTimeout(() => {
      setLanded(true);
      engine.current?.burst(evolve ? 0.2 + power * 0.25 : 0.08 + power * 0.2);
      navigator.vibrate?.(25);
    }, 780);
    return () => clearTimeout(id);
  }, [phase, power, view, still, evolve]);

  // 入場中の連打で、見る前に閉じてしまわないようにする
  const advance = useCallback(() => {
    if (phase !== 'card') setPhase('card');
    else if (performance.now() - shownAt.current > 900) onClose();
  }, [phase, onClose]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const span = next ? next.minLevel - tier.minLevel : 1;
  const at = (lv: number) => `${Math.max(0, Math.min(1, (lv - tier.minLevel) / span)) * 100}%`;
  const mask = (x: LevelTier) => ({ '--icon': `url("${x.icon}")` } as React.CSSProperties);

  return createPortal(
    <div
      className={`${s.overlay} ${phase === 'charge' ? s.dark : ''}`}
      role="dialog" aria-modal="true" aria-label={view ? tierName(tier, t) : `${t('レベルアップ！')} Lv ${level}`}
      style={{ '--tier': tier.color } as React.CSSProperties}
      onClick={advance}
    >
      <canvas ref={canvasRef} className={s.canvas} aria-hidden="true" />

      {phase === 'charge' && (
        <div className={s.stage}>
          <div className={s.core} ref={coreRef}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={oldTier.icon} alt="" draggable={false} />
            <span className={s.shadow} ref={oldRef} style={mask(oldTier)} />
            <span className={s.shadow} ref={newRef} style={mask(tier)} />
          </div>
        </div>
      )}

      {phase === 'burst' && (
        <>
          <div className={s.flash} />
          <div className={s.stage}>
            <div className={s.reveal}>
              <LevelIcon tier={tier} size={270} />
              <span className={`${s.shadow} ${s.cool}`} style={mask(tier)} />
            </div>
          </div>
          <div className={s.stamp}>
            <p>{t('トロフィー進化！')}</p>
            <h2>{tierName(tier, t)}</h2>
          </div>
        </>
      )}

      {phase === 'card' && (
        <div className={s.final}>
          {!view && <p className={s.kicker}>{tierChanged ? t('トロフィー進化！') : t('レベルアップ！')}</p>}
          <LevelCard tier={tier} level={level} fromLevel={fromLevel} run={landed} entry={view || still ? 'none' : evolve ? 'evolve' : 'rise'} />
          <div className={`${s.foot} ${landed ? s.on : ''}`} onClick={e => e.stopPropagation()}>
            {!view && (next ? (
              <div className={s.road}>
                <span>{t('{name} まで あと {n} レベル', { name: tierName(next, t), n: next.minLevel - level })}</span>
                <div><i style={{ width: landed ? at(level) : at(fromLevel) }} /></div>
              </div>
            ) : isMax && <p className={s.max}>{t('ついに最高段。ここまで積み上げたのは本当にすごい！')}</p>)}
            <button onClick={onClose}>{view ? t('閉じる') : t('やったー！')}</button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
