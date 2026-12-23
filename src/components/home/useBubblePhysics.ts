// ホームの泡の動き。ゆるいばねで定位置へ戻りながら漂い、ぶつかると押し合い、
// 指でつかんで投げられる。React の再描画を通さず transform だけを書き換える。
import { useEffect, useRef } from 'react';

export interface BubbleSpec { key: string; ax: number; ay: number; size: number }

interface Body {
  x: number; y: number; vx: number; vy: number; r: number;
  sq: number; sv: number; ang: number; // squash amount, its velocity, its axis
  el: HTMLElement; skin: HTMLElement; spec: BubbleSpec; wake: number;
}

const DRAG_SLOP = 8;

export function useBubblePhysics(specs: BubbleSpec[], onTap: (key: string, el: HTMLElement) => void) {
  const areaRef = useRef<HTMLDivElement>(null);
  const specsRef = useRef(specs);
  const tapRef = useRef(onTap);
  useEffect(() => { specsRef.current = specs; tapRef.current = onTap; });

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W = area.clientWidth, H = area.clientHeight;
    const fit = () => Math.min(1.25, Math.max(0.62, Math.min(W / 390, H / 500)));
    let k = fit();
    const t0 = performance.now();

    const bodies: Body[] = [...area.querySelectorAll<HTMLElement>('[data-bubble]')].map((el, i) => {
      const spec = specsRef.current.find(b => b.key === el.dataset.bubble)!;
      return {
        spec, el, skin: el.firstElementChild as HTMLElement, r: (spec.size * k) / 2,
        x: spec.ax * W, y: still ? spec.ay * H : H + 90 + i * 20, vx: 0, vy: 0,
        sq: 0, sv: 0, ang: 0, wake: t0 + i * 70,
      };
    });

    let held: { b: Body; id: number; dx: number; dy: number; sx: number; sy: number; px: number; py: number; t: number; moved: boolean } | null = null;
    let swallowClick = false;

    const draw = (b: Body) => {
      const size = b.spec.size * k;
      b.el.style.width = b.el.style.height = `${size}px`;
      b.el.style.transform = `translate3d(${(b.x - size / 2).toFixed(2)}px,${(b.y - size / 2).toFixed(2)}px,0)`;
      b.skin.style.transform = `rotate(${b.ang}rad) scale(${1 + b.sq},${1 - b.sq}) rotate(${-b.ang}rad)`;
    };

    const poke = (b: Body, amount: number, ang: number) => { b.ang = ang; b.sv += amount; };

    let last = t0, raf = 0;
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      bodies.forEach((b, i) => {
        // ToDo は残り件数でふくらむ — 大きさの変化もなめらかに追う
        b.spec = specsRef.current.find(q => q.key === b.spec.key) ?? b.spec;
        b.r += ((b.spec.size * k) / 2 - b.r) * Math.min(1, dt * 6);
        if (now < b.wake) return;
        if (held?.b !== b) {
          const tx = b.spec.ax * W + Math.sin(t * 0.52 + i * 2.1) * 9;
          const ty = b.spec.ay * H + Math.sin(t * 0.71 + i * 1.3) * 11;
          b.vx += (tx - b.x) * 9 * dt;
          b.vy += (ty - b.y) * 9 * dt;
          const drag = Math.exp(-2.6 * dt);
          b.vx *= drag; b.vy *= drag;
          b.x += b.vx * dt; b.y += b.vy * dt;
          if (b.x < b.r) { b.x = b.r; if (b.vx < -60) poke(b, 1.4, Math.PI / 2); b.vx = Math.abs(b.vx) * 0.6; }
          if (b.x > W - b.r) { b.x = W - b.r; if (b.vx > 60) poke(b, 1.4, Math.PI / 2); b.vx = -Math.abs(b.vx) * 0.6; }
          if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.6; }
        }
        b.sv += (-b.sq * 190 - b.sv * 7) * dt;
        b.sq = Math.max(-0.22, Math.min(0.22, b.sq + b.sv * dt));
      });
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i], b = bodies[j];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, gap = a.r + b.r + 4 - d;
        if (gap <= 0) continue;
        const nx = dx / d, ny = dy / d;
        const push = gap * 34 * dt;
        const hit = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (held?.b !== a) { a.vx -= nx * push * 9; a.vy -= ny * push * 9; }
        if (held?.b !== b) { b.vx += nx * push * 9; b.vy += ny * push * 9; }
        if (hit > 70) {
          const amt = Math.min(1.8, hit / 160), ang = Math.atan2(ny, nx) + Math.PI / 2;
          poke(a, amt, ang); poke(b, amt, ang);
        }
      }
      bodies.forEach(draw);
      raf = requestAnimationFrame(step);
    };

    const bodyOf = (e: Event) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-bubble]');
      return el ? bodies.find(b => b.el === el) : undefined;
    };
    const local = (e: PointerEvent) => {
      const q = area.getBoundingClientRect();
      return { x: e.clientX - q.left, y: e.clientY - q.top };
    };
    const down = (e: PointerEvent) => {
      const b = bodyOf(e);
      swallowClick = false;
      if (!b || held || still) return;
      const p = local(e);
      held = { b, id: e.pointerId, dx: b.x - p.x, dy: b.y - p.y, sx: p.x, sy: p.y, px: p.x, py: p.y, t: e.timeStamp, moved: false };
      poke(b, 1.6, 0);
    };
    const move = (e: PointerEvent) => {
      if (!held || e.pointerId !== held.id) return;
      const p = local(e), h = held, b = h.b;
      if (!h.moved && Math.hypot(p.x - h.sx, p.y - h.sy) < DRAG_SLOP) return;
      if (!h.moved) { h.moved = true; b.el.setPointerCapture(e.pointerId); }
      const dt = Math.max(0.008, (e.timeStamp - h.t) / 1000);
      b.vx = b.vx * 0.4 + ((p.x - h.px) / dt) * 0.6;
      b.vy = b.vy * 0.4 + ((p.y - h.py) / dt) * 0.6;
      b.x = p.x + h.dx; b.y = p.y + h.dy;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 80) { b.ang = Math.atan2(b.vy, b.vx); b.sq += (Math.min(0.16, sp / 7000) - b.sq) * 0.3; }
      h.px = p.x; h.py = p.y; h.t = e.timeStamp;
    };
    const up = (e: PointerEvent) => {
      if (!held || e.pointerId !== held.id) return;
      if (held.moved) {
        swallowClick = true;
        const b = held.b, sp = Math.hypot(b.vx, b.vy), cap = 1400;
        if (sp > cap) { b.vx *= cap / sp; b.vy *= cap / sp; }
        if (e.timeStamp - held.t > 90) { b.vx = 0; b.vy = 0; }
      }
      held = null;
    };
    const click = (e: MouseEvent) => {
      const b = bodyOf(e);
      if (!b) return;
      if (swallowClick) { swallowClick = false; return; }
      tapRef.current(b.spec.key, b.el);
    };

    const ro = new ResizeObserver(() => {
      W = area.clientWidth; H = area.clientHeight; k = fit();
      if (still) bodies.forEach(b => { b.x = b.spec.ax * W; b.y = b.spec.ay * H; draw(b); });
    });
    ro.observe(area);
    area.addEventListener('pointerdown', down);
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerup', up);
    area.addEventListener('pointercancel', up);
    area.addEventListener('click', click);
    bodies.forEach(draw);
    if (!still) raf = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      area.removeEventListener('pointerdown', down);
      area.removeEventListener('pointermove', move);
      area.removeEventListener('pointerup', up);
      area.removeEventListener('pointercancel', up);
      area.removeEventListener('click', click);
    };
  }, []);

  return areaRef;
}
