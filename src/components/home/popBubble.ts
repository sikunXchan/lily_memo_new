// 泡を割って次の画面へ。しずくが飛び散り、泡の色が広がって画面を覆い、その下で
// 画面を切り替えてから晴れる。ホームは途中で消えるので、要素は body に直接置く。
export function popBubble(el: HTMLElement, tint: string, go: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { go(); return; }
  const q = el.getBoundingClientRect();
  const cx = q.left + q.width / 2, cy = q.top + q.height / 2, r = q.width / 2;
  const layer = document.createElement('div');
  layer.style.cssText = 'position:fixed;inset:0;z-index:9000;overflow:hidden';
  layer.setAttribute('aria-hidden', 'true');

  const wash = document.createElement('div');
  wash.style.cssText = `position:absolute;inset:0;background:color-mix(in srgb, ${tint} 45%, var(--background))`;
  layer.append(wash);
  document.body.append(layer);
  el.style.visibility = 'hidden';

  const far = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy));
  wash.animate(
    [{ clipPath: `circle(${r * 0.7}px at ${cx}px ${cy}px)`, opacity: 0.5 },
     { clipPath: `circle(${far}px at ${cx}px ${cy}px)`, opacity: 1 }],
    { duration: 340, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' },
  );

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + (i % 3) * 0.12, size = 5 + (i * 7) % 9, reach = 34 + (i * 13) % 46;
    const d = document.createElement('i');
    d.style.cssText = `position:absolute;left:${cx - size / 2}px;top:${cy - size / 2}px;width:${size}px;height:${size}px;border-radius:50%;background:#fff;box-shadow:inset 0 0 0 1.5px ${tint}`;
    layer.append(d);
    const at = (m: number, fall: number, s: number) =>
      `translate(${Math.cos(a) * m}px,${Math.sin(a) * m + fall}px) scale(${s})`;
    d.animate([{ transform: at(r, 0, 1) }, { transform: at(r + reach, 26, 0) }],
      { duration: 460, easing: 'cubic-bezier(.1,.7,.4,1)', fill: 'forwards' });
  }

  setTimeout(() => {
    go();
    layer.style.pointerEvents = 'none';
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 280, delay: 60, easing: 'ease-out', fill: 'forwards' });
    setTimeout(() => layer.remove(), 380);
  }, 330);
}
