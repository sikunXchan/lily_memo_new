'use client';

import { useEffect, useRef } from 'react';
import { Palette, Play, Square, Zap } from 'lucide-react';
import { fmtHoursShort, getLevelInfo, tierName, tierNumber, LEVEL_TIERS } from '@/lib/level';
import { useT } from '@/lib/i18n';
import LevelIcon from '../LevelIcon';
import { materialFor } from './materials';
import { StageFx } from './stageFx';
import s from './stage.module.css';

const R = 116, LEN = 2 * Math.PI * R;
const STAR_SEC = 300, MAX_STARS = 48;

interface Props {
  totalSec: number;   // 保存済みの累計
  todaySec: number;   // 保存済みの今日
  elapsed: number;
  running: boolean;
  mode: 'stopwatch' | 'pomodoro';
  clock: string;
  accent: string;     // テーマで選んだ色
  tierColors: boolean; // テーマが「段位カラー」か
  category?: { name: string; color: string };
  onToggle: () => void;
  onPomodoro: () => void;
  onOpenTotal: () => void;
  onOpenTheme: () => void;
}

/** 学習タブの主役。トロフィー・次のレベルまでの輪・タイマーを1つの舞台にまとめる。 */
export default function StudyStage(p: Props) {
  const t = useT();
  const { running } = p;
  const saved = getLevelInfo(p.totalSec);
  const live = getLevelInfo(p.totalSec + (running ? p.elapsed : 0));
  const ready = live.level > saved.level; // 止めた瞬間にレベルアップの演出が出る
  const m = materialFor(saved.tier);
  const power = tierNumber(saved.tier) / LEVEL_TIERS.length;
  const pct = ready ? 100 : live.pct;
  const stars = Math.min(MAX_STARS, Math.floor((p.todaySec + (running ? p.elapsed : 0)) / STAR_SEC));

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trophyRef = useRef<HTMLButtonElement>(null);
  const fx = useRef<StageFx | null>(null);
  const colors = p.tierColors ? m.colors : [p.accent, '#ffffff', p.accent];
  const colorKey = colors.join();

  useEffect(() => {
    if (!canvasRef.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const e = new StageFx(canvasRef.current, m.shape, colorKey.split(','), 162, { running: false, ready: false, stars: 0, power });
    fx.current = e;
    return () => { e.destroy(); fx.current = null; };
  }, [m.shape, colorKey, power]);

  useEffect(() => {
    if (fx.current) fx.current.state = { running, ready, stars, power };
  }, [running, ready, stars, power, colorKey, m.shape]);

  // 1分ごとに小さく弾けて、積み上がっていることを知らせる
  const minute = running ? Math.floor(p.elapsed / 60) : 0;
  const lastMinute = useRef(minute);
  useEffect(() => {
    if (minute > lastMinute.current && minute - lastMinute.current < 3) fx.current?.pop(10);
    lastMinute.current = minute;
  }, [minute]);

  const poke = () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    fx.current?.pop(Math.round(14 + power * 26));
    navigator.vibrate?.(12);
    trophyRef.current?.animate([
      { transform: 'none' },
      { transform: 'scale(1.1, .86)', offset: 0.14 },
      { transform: 'translateY(-34px) scale(.95, 1.07) rotateY(180deg)', offset: 0.45 },
      { transform: 'scale(1.08, .9) rotateY(360deg)', offset: 0.78 },
      { transform: 'rotateY(360deg)' },
    ], { duration: 820, easing: 'ease-in-out' });
  };

  const left = live.remainingHours * 3600;
  const nextLabel = running && left < 3600
    ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`
    : fmtHoursShort(live.remainingHours);

  return (
    <section
      className={`${s.stage} ${running ? s.running : ''} ${ready ? s.ready : ''}`}
      style={{ '--c': p.accent, '--frame': m.frame, '--icon': `url("${saved.tier.icon}")` } as React.CSSProperties}
    >
      <div className={s.set}>
        <span className={`${s.beam} ${s.beamL}`} /><span className={`${s.beam} ${s.beamR}`} /><span className={s.halo} />

        <header className={s.top}>
          <button className={s.level} onClick={p.onOpenTotal}>
            <strong><small>Lv</small>{saved.level}</strong>
            <span>{tierName(saved.tier, t)}</span>
          </button>
          <button className={s.theme} onClick={p.onOpenTheme} aria-label={t('テーマ')}><Palette size={20} /></button>
        </header>

        <svg className={s.ring} viewBox="0 0 260 260" aria-hidden="true">
          <circle cx="130" cy="130" r={R} />
          <circle className={s.fill} cx="130" cy="130" r={R} strokeDasharray={LEN} strokeDashoffset={LEN * (1 - pct / 100)} />
          <g className={s.tip} style={{ transform: `rotate(${pct * 3.6}deg)` }}><circle cx="130" cy={130 - R} r="7" /></g>
        </svg>

        <button className={s.trophy} ref={trophyRef} onClick={poke} aria-label={t('トロフィーをつつく')}>
          <LevelIcon tier={saved.tier} size={176} />
          <span className={s.gleam} />
        </button>
        <span className={s.floor} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={s.mirror} src={saved.tier.icon} alt="" draggable={false} />
        <canvas ref={canvasRef} className={s.canvas} aria-hidden="true" />

        <div className={s.console}>
          <p className={s.next}>
            {ready ? <b>{t('レベルアップ確定！ 止めて受け取ろう')}</b> : <>{t('次のレベルまで')} <b>{nextLabel}</b></>}
          </p>
          {p.mode === 'stopwatch' || running ? (
            <>
              <div className={`${s.clock} ${p.clock.length > 5 ? s.long : ''}`}>{p.clock}</div>
              <button className={`${s.go} ${running ? s.stop : ''}`} onClick={p.onToggle}>
                {running ? <><Square size={17} fill="currentColor" />{t('停止して保存')}</> : <><Play size={18} fill="currentColor" />{t('スタート')}</>}
              </button>
            </>
          ) : (
            <>
              <div className={s.clock}>25:00</div>
              <button className={s.go} onClick={p.onPomodoro}><Zap size={18} fill="currentColor" />{t('ポモドーロを開始')}</button>
            </>
          )}
          <p className={s.meta}>
            {p.category && <span><i style={{ background: p.category.color }} />{p.category.name}</span>}
            <span>{t('今日の星 {n}（5分で1つ）', { n: stars })}</span>
          </p>
        </div>
      </div>
    </section>
  );
}
