// 紙が広がってメモの画面になる。一覧は途中で消えるので、紙の写しを body に置く。
export function unfold(from: HTMLElement, go: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { go(); return; }
  const q = from.getBoundingClientRect();
  const sheet = document.createElement('div');
  sheet.setAttribute('aria-hidden', 'true');
  sheet.style.cssText = `position:fixed;inset:0;z-index:9000;background:var(--background);clip-path:inset(${q.top}px ${innerWidth - q.right}px ${innerHeight - q.bottom}px ${q.left}px round 14px)`;
  const copy = from.cloneNode(true) as HTMLElement;
  copy.style.cssText = `position:absolute;left:${q.left}px;top:${q.top}px;width:${q.width}px;height:${q.height}px;margin:0;box-shadow:none`;
  sheet.append(copy);
  document.body.append(sheet);
  copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, fill: 'forwards' });
  sheet.animate([{ clipPath: sheet.style.clipPath }, { clipPath: 'inset(0px 0px 0px 0px round 0px)' }], { duration: 320, easing: 'cubic-bezier(.3,.9,.25,1)', fill: 'forwards' });
  setTimeout(() => {
    go();
    sheet.style.pointerEvents = 'none';
    sheet.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, delay: 60, fill: 'forwards' });
    setTimeout(() => sheet.remove(), 300);
  }, 300);
}
