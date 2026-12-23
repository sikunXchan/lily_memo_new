// 学習タブのステージに重ねる光。トロフィーの前に置いた canvas 1枚に描く。
//   いつも … 段位の形のかけらがゆっくり舞い、今日の星がトロフィーを周回する
//   計測中 … 光が渦を巻いてトロフィーへ流れ込む
// 何時間も開いたままになる画面なので 30fps に抑え、画面外では止める。
import type { ShardShape } from './materials';
import { SHARD_PATHS } from './fxEngine';

export interface StageState {
  running: boolean;
  ready: boolean;   // 止めればレベルが上がる
  stars: number;    // 今日の星（5分で1つ）
  power: number;    // 段位の強さ 0..1
}

interface Bit { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; rot: number; spin: number; flip: number; color: string; burst: boolean }
interface Flow { a: number; r: number; turn: number; life: number; max: number; size: number; color: string }

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const TROPHY = 84; // トロフィーの半径の目安。裏を通る星を隠すのに使う

export class StageFx {
  private g: CanvasRenderingContext2D;
  private raf = 0;
  private last = 0;
  private w = 1;
  private h = 1;
  private bits: Bit[] = [];
  private flows: Flow[] = [];
  private ring = 0;
  private born: number[] = []; // 星ごとの出現時刻
  private path: Path2D;
  private star = new Path2D(SHARD_PATHS.spark);
  private glows = new Map<string, HTMLCanvasElement>();
  private ro: ResizeObserver;
  private io: IntersectionObserver;

  constructor(private canvas: HTMLCanvasElement, shape: ShardShape, private colors: string[], private cy: number, public state: StageState) {
    this.g = canvas.getContext('2d')!;
    this.path = new Path2D(SHARD_PATHS[shape]);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    for (let i = 0; i < 10 + state.power * 16; i++) this.addBit(true);
    this.io = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(this.raf);
      if (e.isIntersecting) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); }
    });
    this.io.observe(canvas);
  }

  destroy() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.io.disconnect(); }

  /** トロフィーをつついたとき・1分たったときの小さな弾け */
  pop(n: number) {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), v = rnd(70, 260);
      this.bits.push({
        x: this.w / 2, y: this.cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0, max: rnd(0.8, 1.7), size: rnd(4, 9),
        rot: rnd(0, 6), spin: rnd(-5, 5), flip: rnd(0, 6), color: this.pick(), burst: true,
      });
    }
    this.ring = 1;
  }

  private pick() { return this.colors[Math.floor(Math.random() * this.colors.length)]; }

  private addBit(anywhere = false) {
    this.bits.push({
      x: rnd(0, this.w), y: anywhere ? rnd(0, this.h) : -12, vx: rnd(-8, 8), vy: rnd(12, 30), life: anywhere ? rnd(0, 6) : 0, max: rnd(14, 22),
      size: rnd(3, 5 + this.state.power * 4), rot: rnd(0, 6), spin: rnd(-1, 1), flip: rnd(0, 6), color: this.pick(), burst: false,
    });
  }

  private resize() {
    const d = Math.min(2, window.devicePixelRatio || 1);
    this.w = this.canvas.clientWidth || 1; this.h = this.canvas.clientHeight || 1;
    this.canvas.width = this.w * d; this.canvas.height = this.h * d;
    this.g.setTransform(d, 0, 0, d, 0, 0);
  }

  private glow(color: string) {
    let c = this.glows.get(color);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = 48;
      const g = c.getContext('2d')!;
      const r = g.createRadialGradient(24, 24, 0, 24, 24, 24);
      r.addColorStop(0, '#fff'); r.addColorStop(0.2, color); r.addColorStop(1, `${color}00`);
      g.fillStyle = r; g.fillRect(0, 0, 48, 48);
      this.glows.set(color, c);
    }
    return c;
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    if (now - this.last < 30) return;
    const dt = Math.min(0.06, (now - this.last) / 1000);
    this.last = now;
    const { g, w, h, cy, state } = this, cx = w / 2, t = now / 1000;
    g.clearRect(0, 0, w, h);

    if (this.bits.filter(b => !b.burst).length < 10 + state.power * 16 && Math.random() < dt * 2) this.addBit();
    this.bits = this.bits.filter(b => {
      b.life += dt;
      if (b.life > b.max || b.y > h + 14) return false;
      if (b.burst) { const k = Math.exp(-2.2 * dt); b.vx *= k; b.vy = b.vy * k + 130 * dt; }
      b.x += (b.vx + (b.burst ? 0 : Math.sin(t * 0.7 + b.rot) * 9)) * dt; b.y += b.vy * dt;
      b.rot += b.spin * dt; b.flip += dt * (b.burst ? 7 : 1.6);
      const turn = Math.cos(b.flip);
      g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.scale(b.size * (Math.abs(turn) * 0.85 + 0.15), b.size);
      g.globalAlpha = b.burst ? Math.min(1, (b.max - b.life) * 2) : Math.min(1, b.life, (b.max - b.life)) * 0.62;
      g.fillStyle = turn > 0.88 ? '#fff' : b.color; g.fill(this.path);
      g.restore();
      return true;
    });

    g.globalCompositeOperation = 'lighter';
    if (state.running) {
      const n = (26 + state.power * 40) * (state.ready ? 1.8 : 1) * dt;
      for (let i = 0; i < Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); i++) {
        this.flows.push({ a: rnd(0, Math.PI * 2), r: rnd(0.75, 1.15) * Math.max(w * 0.62, 200), turn: rnd(0.8, 1.9), life: 0, max: rnd(1.6, 2.8), size: rnd(5, 13), color: this.pick() });
      }
    }
    this.flows = this.flows.filter(f => {
      f.life += dt;
      const k = f.life / f.max;
      if (k >= 1) return false;
      const r = f.r * (1 - k ** 1.7), a = f.a + k * f.turn;
      const s = f.size * (1 - k * 0.5);
      g.globalAlpha = Math.min(1, k * 5) * Math.min(1, (1 - k) * 6) * 0.95;
      g.drawImage(this.glow(f.color), cx + Math.cos(a) * r - s, cy + Math.sin(a) * r * 0.86 - s, s * 2, s * 2);
      return true;
    });

    if (this.ring > 0) {
      this.ring -= dt * 1.5;
      const e = 1 - Math.max(0, this.ring) ** 2;
      g.globalAlpha = Math.max(0, this.ring); g.strokeStyle = this.colors[0]; g.lineWidth = 7 * Math.max(0.05, this.ring);
      g.beginPath(); g.arc(cx, cy, 60 + e * 150, 0, Math.PI * 2); g.stroke();
    }

    // 今日の星。傾いた3本の軌道に分けて回し、裏側ではトロフィーに隠れる
    while (this.born.length < state.stars) this.born.push(now + this.born.length * 45);
    this.born.length = Math.min(this.born.length, state.stars);
    g.globalCompositeOperation = 'source-over';
    this.born.forEach((at, i) => {
      const age = (now - at) / 600;
      if (age < 0) return;
      const lane = i % 3, inLane = Math.ceil((state.stars - lane) / 3), slot = Math.floor(i / 3);
      const a = (slot / Math.max(1, inLane)) * Math.PI * 2 + t * (0.42 - lane * 0.08) * (lane === 1 ? -1 : 1) * (state.running ? 1.7 : 1);
      const rx = Math.min(w * 0.45, 136 + lane * 13), ry = 30 + lane * 13, tilt = (lane - 1) * 0.3;
      const ox = Math.cos(a) * rx, oy = Math.sin(a) * ry;
      const x = cx + ox * Math.cos(tilt) - oy * Math.sin(tilt), y = cy + 14 + ox * Math.sin(tilt) + oy * Math.cos(tilt);
      const front = Math.sin(a); // 1 = 手前, -1 = 奥
      if (front < 0 && Math.abs(x - cx) < TROPHY) return;
      const born = Math.min(1, age), size = (6 + front * 1.8) * (born < 1 ? 1 + Math.sin(born * Math.PI) * 1.6 : 1);
      g.globalAlpha = (0.72 + front * 0.28) * born;
      g.drawImage(this.glow('#ffe27a'), x - size * 2, y - size * 2, size * 4, size * 4);
      g.save(); g.translate(x, y); g.scale(size, size); g.fillStyle = '#fff8d6'; g.fill(this.star); g.restore();
    });
    g.globalAlpha = 1;
  };
}
