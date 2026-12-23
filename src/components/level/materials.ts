import type { LevelTier } from '@/lib/level';

export type ShardShape = 'spark' | 'crystal' | 'leaf' | 'feather' | 'flame' | 'star';
export type Foil = 'brushed' | 'sunburst' | 'facet' | 'cosmos' | 'rainbow';

/** 段位グループごとのカードの材質と、演出で飛び散るものの形・色。 */
export interface Material {
  frame: string;   // 縁の金属
  panel: string;   // 絵の背景
  plate: string;   // 名札の地
  ink: string;     // 名札の文字
  foil: Foil;
  shape: ShardShape;
  colors: string[];
}

const metal = (a: string, b: string, c: string) =>
  `linear-gradient(135deg, ${b}, ${a} 18%, ${b} 34%, ${c} 50%, ${a} 66%, ${b} 82%, ${c})`;

const MATERIALS: Record<string, Material> = {
  'ブロンズ': {
    frame: metal('#f0b586', '#b86f3c', '#7a3f1d'), panel: 'radial-gradient(circle at 50% 42%, #f7d9b8, #c98452 58%, #7d4524)',
    plate: 'linear-gradient(#8a4e2a, #5e3117)', ink: '#ffe9d3', foil: 'brushed', shape: 'spark', colors: ['#ffcf9e', '#e08a4c', '#fff1e0'],
  },
  'シルバー': {
    frame: metal('#ffffff', '#b9c1cc', '#7b8594'), panel: 'radial-gradient(circle at 50% 42%, #ffffff, #b9c4d3 58%, #6d7a8d)',
    plate: 'linear-gradient(#6f7c8f, #485264)', ink: '#ffffff', foil: 'brushed', shape: 'spark', colors: ['#ffffff', '#c6d2e2', '#8fa3bd'],
  },
  'ゴールド': {
    frame: metal('#fff3b0', '#e8b021', '#a06a06'), panel: 'radial-gradient(circle at 50% 42%, #fff6c9, #f2bf3a 56%, #a8690a)',
    plate: 'linear-gradient(#9a5f08, #6b3d03)', ink: '#fff3c4', foil: 'sunburst', shape: 'spark', colors: ['#fff2a8', '#ffc933', '#ffffff'],
  },
  'プラチナ': {
    frame: metal('#ffffff', '#a9dcf5', '#4f9fca'), panel: 'radial-gradient(circle at 50% 42%, #f2fbff, #8fd0f0 56%, #2d6f9c)',
    plate: 'linear-gradient(#2f7fae, #1b5379)', ink: '#eefaff', foil: 'facet', shape: 'crystal', colors: ['#ffffff', '#a6e3ff', '#58bdf0'],
  },
  'エメラルド': {
    frame: metal('#f4e6a8', '#c9a94a', '#7b611c'), panel: 'radial-gradient(circle at 50% 42%, #dcffe9, #37b57d 54%, #07543a)',
    plate: 'linear-gradient(#0d6b4a, #043d2a)', ink: '#e4fff0', foil: 'facet', shape: 'leaf', colors: ['#8dffc4', '#22c17c', '#f7e8a0'],
  },
  'ダイヤモンド': {
    frame: metal('#ffffff', '#ccd6ff', '#7f8fe0'), panel: 'radial-gradient(circle at 50% 42%, #c9d3ff, #7384e6 50%, #2b3489)',
    plate: 'linear-gradient(#5a67c8, #353f92)', ink: '#ffffff', foil: 'facet', shape: 'crystal', colors: ['#ffffff', '#c5cfff', '#ffd9f4'],
  },
  'エリート': {
    frame: metal('#dcecff', '#4d86f0', '#1c3a9a'), panel: 'radial-gradient(circle at 50% 42%, #cfe2ff, #3a63d8 52%, #101d63)',
    plate: 'linear-gradient(#2342b0, #101f66)', ink: '#e4eeff', foil: 'facet', shape: 'crystal', colors: ['#d4e6ff', '#5b93ff', '#8f7bff'],
  },
  'エース': {
    frame: metal('#e8e6f5', '#4a4860', '#0d0c14'), panel: 'radial-gradient(circle at 50% 42%, #c9c2ea, #5a5180 50%, #12101d)',
    plate: 'linear-gradient(#2a2738, #0d0c14)', ink: '#ece8ff', foil: 'brushed', shape: 'feather', colors: ['#2c2840', '#9d8ae0', '#f1eeff'],
  },
  'チャンピオン': {
    frame: metal('#ffd9c9', '#e33b52', '#6d0b24'), panel: 'radial-gradient(circle at 50% 42%, #ffd8cf, #d8304d 52%, #4a0719)',
    plate: 'linear-gradient(#97152f, #4d0617)', ink: '#ffe9e4', foil: 'sunburst', shape: 'flame', colors: ['#ffe28a', '#ff6a3d', '#ff2f5e'],
  },
  'キング': {
    frame: 'linear-gradient(135deg, #ffb3c7, #ffe49a 18%, #c0ffd0 34%, #ffffff 48%, #a9dcff 62%, #d9b8ff 80%, #ffb3e6)',
    panel: 'radial-gradient(circle at 50% 42%, #ffffff, #ffe9b8 34%, #f3b6ea 60%, #7f7ff0)',
    plate: 'linear-gradient(#7a4fd0, #45268f)', ink: '#fff6d8', foil: 'rainbow', shape: 'star',
    colors: ['#ff7a9c', '#ffd24d', '#7dffa8', '#6fc8ff', '#c58bff', '#ffffff'],
  },
};

const COSMIC: Material = {
  frame: metal('#f0dcff', '#8a5cf0', '#2a1260'), panel: 'radial-gradient(circle at 50% 42%, #e6d3ff, #7440dd 50%, #150838)',
  plate: 'linear-gradient(#4c22a8, #210c58)', ink: '#f4eaff', foil: 'cosmos', shape: 'star', colors: ['#ffffff', '#c39bff', '#6f7dff', '#ff9bea'],
};

export function materialFor(tier: LevelTier): Material {
  // チャンピオンは Ⅲ から紅蓮ではなく宇宙色になる（トロフィーの絵に合わせる）
  if (tier.group === 'チャンピオン' && tier.rank >= 3) return COSMIC;
  return MATERIALS[tier.group] ?? MATERIALS['ブロンズ'];
}
