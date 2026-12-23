// ホームの空。時刻（日の出・日の入りは月ごとに動く）から、空の3色・太陽と月の
// 位置・文字色を決める純関数だけを置く。

type RGB = [number, number, number];
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export interface SkyState {
  colors: [string, string, string]; // top, middle, horizon
  ink: string;                      // 空の上に直接置く文字の色
  night: number;                    // 0 = 昼, 1 = 夜（星と山の暗さ）
  orb: { kind: 'sun' | 'moon'; x: number; y: number }; // %
}

const hex = (h: string): RGB => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as RGB;

// 時刻は「日の出 = 6時・日の入り = 18時」にならした太陽時。
const KEYS: { at: number; c: RGB[]; night: number }[] = ([
  [0,    '#0a1030', '#1b2656', '#3c4a80', 1],
  [4.5,  '#121a44', '#39407a', '#8a6f9e', 0.9],
  [6,    '#4a62a8', '#d995a6', '#ffd2a1', 0.35],
  [7.5,  '#5fb0ea', '#a8d9f5', '#fdeed2', 0],
  [12,   '#3d9fe8', '#83c9f6', '#dcf3fc', 0],
  [16,   '#4fa3e2', '#a4d3ee', '#fde9c2', 0],
  [18,   '#41468f', '#cb7199', '#ffb67d', 0.35],
  [19.5, '#161c4a', '#3f3a78', '#8b628f', 0.9],
  [24,   '#0a1030', '#1b2656', '#3c4a80', 1],
] as [number, string, string, string, number][])
  .map(([at, a, b, c, night]) => ({ at, c: [hex(a), hex(b), hex(c)], night }));

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** 東京あたりの日の出・日の入り（時）。冬至 6.8 / 16.5、夏至 4.4 / 19.0。 */
function solarHour(d: Date): number {
  const k = Math.cos(((d.getMonth() + d.getDate() / 30 - 11.7) / 12) * Math.PI * 2);
  const rise = 5.6 + 1.2 * k;
  const set = 17.75 - 1.25 * k;
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < rise) return (h / rise) * 6;
  if (h < set) return 6 + ((h - rise) / (set - rise)) * 12;
  return 18 + ((h - set) / (24 - set)) * 6;
}

export function getSky(d: Date): SkyState {
  const h = solarHour(d);
  const i = Math.max(1, KEYS.findIndex(k => k.at >= h));
  const a = KEYS[i - 1];
  const b = KEYS[i];
  const t = (h - a.at) / (b.at - a.at);
  const colors = a.c.map((c, n) =>
    `rgb(${c.map((v, j) => Math.round(mix(v, b.c[n][j], t))).join(',')})`) as SkyState['colors'];
  const isSun = h >= 6 && h < 18;
  const p = isSun ? (h - 6) / 12 : h >= 18 ? (h - 18) / 12 : (h + 6) / 12;
  return {
    colors,
    ink: h >= 7 && h < 16.8 ? '#17324f' : '#ffffff',
    night: mix(a.night, b.night, t),
    orb: { kind: isSun ? 'sun' : 'moon', x: 10 + p * 80, y: 66 - Math.sin(p * Math.PI) * 52 },
  };
}

export function getSeason(d: Date): Season {
  const m = d.getMonth();
  return m === 11 || m < 2 ? 'winter' : m < 5 ? 'spring' : m < 8 ? 'summer' : 'autumn';
}
