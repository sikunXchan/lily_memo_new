'use client';

import { useState } from 'react';
import type { LevelTier } from '@/lib/level';
import { LEVEL_TIERS_ASC, hoursForTier, tierName, tierNumber } from '@/lib/level';
import { useT } from '@/lib/i18n';
import LevelUpOverlay from '../LevelUpOverlay';
import { materialFor } from './materials';
import s from './level.module.css';

/** これまでに届いた段位カードの図鑑。まだのものは影だけ見せる。 */
export default function CardAlbum({ level }: { level: number }) {
  const t = useT();
  const [open, setOpen] = useState<LevelTier | null>(null);
  const got = LEVEL_TIERS_ASC.filter(x => level >= x.minLevel).length;
  const current = LEVEL_TIERS_ASC[got - 1];
  const icon = (x: LevelTier) => ({ '--icon': `url("${x.icon}")` } as React.CSSProperties);

  return (
    <section className={s.album}>
      <h3>{t('カード図鑑')} <span>{got}/{LEVEL_TIERS_ASC.length}</span></h3>
      <div className={s.grid}>
        {LEVEL_TIERS_ASC.map(x => {
          const m = materialFor(x);
          return tierNumber(x) <= got ? (
            <button key={x.minLevel} className={s.mini} style={{ background: m.frame }} onClick={() => setOpen(x)} aria-label={tierName(x, t)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <span className={s.miniArt} style={{ background: m.panel }}><img src={x.icon} alt="" loading="lazy" draggable={false} /></span>
              <span className={s.miniName} style={{ background: m.plate, color: m.ink }}>{tierName(x, t)}</span>
            </button>
          ) : (
            <div key={x.minLevel} className={`${s.mini} ${s.locked}`}>
              <span className={s.miniArt}><i style={icon(x)} /></span>
              <span className={s.miniName}>{t('{h}時間', { h: Math.round(hoursForTier(x)) })}</span>
            </div>
          );
        })}
      </div>
      {open && (
        <LevelUpOverlay
          view tier={open} tierChanged={false} onClose={() => setOpen(null)}
          level={open === current ? level : open.minLevel} fromLevel={open === current ? level : open.minLevel}
        />
      )}
    </section>
  );
}
