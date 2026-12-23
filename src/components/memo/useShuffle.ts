// 並べ替え・フォルダの切り替えで、残った紙を元の場所から新しい場所へ滑らせる。
import { useLayoutEffect, useRef } from 'react';

export function useShuffle(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  const spots = useRef(new Map<string, { x: number; y: number }>());

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const first = spots.current.size === 0;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const base = root.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();
    root.querySelectorAll<HTMLElement>('[data-note]').forEach(el => {
      const q = el.getBoundingClientRect();
      const at = { x: q.left - base.left, y: q.top - base.top };
      next.set(el.dataset.note!, at);
      if (first || still || q.top > innerHeight + 200) return;
      const was = spots.current.get(el.dataset.note!);
      if (!was) el.animate([{ opacity: 0, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
      else if (Math.abs(was.x - at.x) + Math.abs(was.y - at.y) > 2) {
        el.animate([{ transform: `translate(${was.x - at.x}px,${was.y - at.y}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1)' });
      }
    });
    spots.current = next;
  }, [key]);

  return ref;
}
