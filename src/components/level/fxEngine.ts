// レベルアップ演出の粒子。DOM を増やさず canvas 1枚に描く。
//   gather() 光が渦を巻いて中心へ吸い込まれる（溜め）
//   burst()  段位ごとの形のかけらが弾け、衝撃波が広がる
//   drift()  余韻の光がゆっくり昇る
import type { ShardShape } from './materials';

interface P {
  kind: 'in' | 'shard' | 'streak' | 'mote';
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string;
  rot: number; spin: number; flip: number; flipV: number;
}

export const SHARD_PATHS: Record<ShardShape, string> = {
  spark:   'M0-1L.22-.22 1 0 .22.22 0 1-.22.22-1 0-.22-.22Z',
  crystal: 'M0-1.3L.42-.2 0 1.3-.42-.2Z',
  leaf:    'M0-1.2C.8-.6.8.5 0 1.2-.8.5-.8-.6 0-1.2Z',
  feather: 'M0-1.7C.55-1 .5.5.08 1.2L.05 1.8H-.05L-.08 1.2C-.5.5-.55-1 0-1.7Z',
  flame:   'M0-1.4C.2-.7.9-.3.7.5.5 1.2-.5 1.2-.7.5-.8 0-.3-.1-.3-.6-.1-.8 0-1.1 0-1.4Z',
  star:    'M0-1.2L.28-.38 1.14-.37.45.15.7 1 0 .47-.7 1-.45.15-1.14-.37-.28-.38Z',
};

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class FxEngine {
  private g: CanvasRenderingContext2D;
  private ps: P[] = [];
  private rings: { t: number; color: string; width: number }[] = [];
  private raf = 0;
  private last = 0;
  private w = 0;
  private h = 0;
  private gatherLeft = 0;
  private gatherTotal = 1;
  private drifting = 0;
  private rays = 0;
  private spin = 0;
  private path: Path2D;
  private glows = new Map<string, HTMLCanvasElement>();

  constructor(private canvas: HTMLCanvasElement, shape: ShardShape, private colors: string[], private cy: number) {
    this.g = canvas.getContext('2d')!;
    this.path = new Path2D(SHARD_PATHS[shape]);
    this.resize();
    window.addEventListener('resize', this.resize);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
  }

  private resize = () => {
    const d = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = this.w * d; this.canvas.height = this.h * d;
    this.g.setTransform(d, 0, 0, d, 0, 0);
  };

  private pick() { return this.colors[Math.floor(Math.random() * this.colors.length)]; }

  /** 光の玉。毎回 gradient を作ると重いので色ごとに1枚だけ描いて使い回す。 */
  private glow(color: string) {
    let c = this.glows.get(color);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      r.addColorStop(0, '#fff'); r.addColorStop(0.18, color); r.addColorStop(1, `${color}00`);
      g.fillStyle = r; g.globalAlpha = 0.9; g.fillRect(0, 0, 64, 64);
      this.glows.set(color, c);
    }
    return c;
  }

  gather(sec: number) { this.gatherLeft = this.gatherTotal = sec; }
  hush() { this.gatherLeft = 0; this.ps = []; }
  drift(rate: number) { this.drifting = rate; }

  burst(power: number) {
    const cx = this.w / 2, cy = this.h * this.cy;
    const n = Math.round(26 + power * 130);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), v = rnd(130, 420 + power * 620);
      this.ps.push({
        kind: 'shard', x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90, life: 0, max: rnd(1.2, 2.4 + power),
        size: rnd(4, 8 + power * 8), color: this.pick(), rot: rnd(0, 6), spin: rnd(-5, 5), flip: rnd(0, 6), flipV: rnd(3, 10),
      });
    }
    for (let i = 0; i < n * 0.45; i++) {
      const a = rnd(0, Math.PI * 2), v = rnd(500, 900 + power * 900);
      this.ps.push({
        kind: 'streak', x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: rnd(0.3, 0.65),
        size: rnd(1.5, 3.5), color: this.pick(), rot: 0, spin: 0, flip: 0, flipV: 0,
      });
    }
    const rings = 1 + Math.round(power * 2);
    for (let i = 0; i < rings; i++) this.rings.push({ t: -i * 0.13, color: i % 2 ? '#fff' : this.colors[1], width: 10 + power * 16 });
    this.rays = Math.max(this.rays, 0.25 + power * 0.75);
  }

  private frame = (now: number) => {
    const dt = Math.min(0.033, (now - this.last) / 1000);
    this.last = now;
    const { g, w, h } = this, cx = w / 2, cy = h * this.cy, reach = Math.hypot(w, h) / 2;
    g.clearRect(0, 0, w, h);

    if (this.gatherLeft > 0) {
      this.gatherLeft -= dt;
      const k = 1 - this.gatherLeft / this.gatherTotal; // 終わりに近いほど濃く速く
      const n = Math.random() < (20 + k * 190) * dt % 1 ? 1 : 0;
      for (let i = 0; i < Math.floor((20 + k * 190) * dt) + n; i++) {
        const a = rnd(0, Math.PI * 2), r = rnd(0.5, 1) * reach;
        this.ps.push({
          kind: 'in', x: a, y: r, vx: rnd(0.6, 1.5), vy: r, life: 0, max: rnd(0.7, 1.15) * (1.25 - k * 0.55),
          size: rnd(6, 18), color: this.pick(), rot: 0, spin: 0, flip: 0, flipV: 0,
        });
      }
    }
    if (this.drifting && Math.random() < this.drifting * dt) {
      this.ps.push({
        kind: 'mote', x: rnd(0, w), y: h + 10, vx: rnd(-14, 14), vy: -rnd(40, 110), life: 0, max: rnd(4, 8),
        size: rnd(6, 16), color: this.pick(), rot: rnd(0, 6), spin: 0, flip: 0, flipV: 0,
      });
    }

    g.globalCompositeOperation = 'lighter';
    if (this.rays > 0.01) {
      this.spin += dt * 0.22;
      const floor = this.drifting ? 0.16 : 0;
      this.rays += (floor - this.rays) * dt * 1.1;
      g.save(); g.translate(cx, cy); g.rotate(this.spin);
      for (let i = 0; i < 14; i++) {
        const len = reach * (i % 2 ? 1.1 : 0.75), half = i % 3 ? 0.05 : 0.09;
        const grad = g.createLinearGradient(0, 0, len, 0);
        grad.addColorStop(0, this.colors[i % this.colors.length]); grad.addColorStop(1, 'transparent');
        g.globalAlpha = this.rays * 0.42; g.fillStyle = grad;
        g.beginPath(); g.moveTo(0, 0); g.lineTo(len, -len * half); g.lineTo(len, len * half); g.fill();
        g.rotate((Math.PI * 2) / 14);
      }
      g.restore();
    }

    this.rings = this.rings.filter(r => {
      r.t += dt / 0.85;
      if (r.t < 0) return true;
      const e = 1 - (1 - r.t) ** 3;
      g.globalAlpha = Math.max(0, 1 - r.t); g.strokeStyle = r.color; g.lineWidth = Math.max(0.5, r.width * (1 - r.t));
      g.beginPath(); g.arc(cx, cy, 40 + e * reach * 0.95, 0, Math.PI * 2); g.stroke();
      return r.t < 1;
    });

    this.ps = this.ps.filter(p => {
      p.life += dt;
      const k = p.life / p.max;
      if (k >= 1) return false;
      if (p.kind === 'in') {
        // x = 角度, vy = 出発半径。らせんを描いて加速しながら吸い込まれる
        const r = p.vy * (1 - k ** 2.4), a = p.x + k * k * p.vx * 2.4;
        const s = p.size * (1 - k * 0.55);
        g.globalAlpha = Math.min(1, k * 4);
        g.drawImage(this.glow(p.color), cx + Math.cos(a) * r - s, cy + Math.sin(a) * r - s, s * 2, s * 2);
      } else if (p.kind === 'mote') {
        p.x += (p.vx + Math.sin(p.life * 1.6 + p.rot) * 16) * dt; p.y += p.vy * dt;
        g.globalAlpha = Math.sin(k * Math.PI) * 0.8;
        g.drawImage(this.glow(p.color), p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      } else if (p.kind === 'streak') {
        p.x += p.vx * dt; p.y += p.vy * dt;
        g.globalAlpha = 1 - k; g.strokeStyle = p.color; g.lineWidth = p.size * (1 - k); g.lineCap = 'round';
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.06, p.y - p.vy * 0.06); g.stroke();
      } else {
        const drag = Math.exp(-1.7 * dt);
        p.vx *= drag; p.vy = p.vy * drag + 210 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.spin * dt; p.flip += p.flipV * dt;
        const turn = Math.cos(p.flip);
        g.globalCompositeOperation = 'source-over';
        g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(p.size * (Math.abs(turn) * 0.85 + 0.15), p.size);
        g.globalAlpha = Math.min(1, (1 - k) * 2.2); g.fillStyle = p.color; g.fill(this.path);
        // 面が正面を向いた一瞬だけ光る
        if (turn > 0.8) { g.globalAlpha *= (turn - 0.8) * 4; g.fillStyle = '#fff'; g.fill(this.path); }
        g.restore();
        g.globalCompositeOperation = 'lighter';
      }
      return true;
    });
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    this.raf = requestAnimationFrame(this.frame);
  };
}
