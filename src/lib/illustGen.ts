// イラスト図解（素材アイコン＋矢印で仕組みを1枚にする図）の生成まわり。
//
// 以前は「演習」タブの中の「図解」モード専用だったが、演習タブの廃止に合わせて
// メモの図（mermaid / chart / geometry と同じ並び）として使えるようにした:
//   - メモの「＋ 挿入」→「イラスト図解」で概念から生成して差し込む
//   - Lily のチャットでも ```illust フェンスで描ける（illustPrompt.ts → gemini.ts）
//   - メモ本文の中では ~~~illust（markdownToTiptap.ts）
// 描画は lib/illustDiagram.ts、メモのブロックは components/IllustComponent.tsx。

import { callGeminiChat, type ChatTurn } from './gemini';
import { getEffectiveApiKey } from './appLang';
import { consumeTicket, getTicketsLeft } from './points';
import { buildIllustSystemPrompt } from './illustPrompt';
import { parseIllustDiagram, renderIllustDiagramSvg, type IllustDiagramSpec } from './illustDiagram';
import { db } from './db';

export const ILLUST_SUGGESTIONS_JA = ['クロスサイトリクエストフォージェリ', 'SQLインジェクション', '公開鍵暗号', 'TCP 3ウェイハンドシェイク', 'DNSの名前解決', 'ゼロトラスト'];
export const ILLUST_SUGGESTIONS_EN = ['Cross-Site Request Forgery', 'SQL injection', 'Public-key cryptography', 'TCP 3-way handshake', 'DNS resolution', 'Zero Trust'];

/** Spec → SVG, or '' if it can't be rendered. */
export function illustSvg(code: string): string {
  if (!code || !code.trim()) return '';
  try { return renderIllustDiagramSvg(parseIllustDiagram(code)); } catch { return ''; }
}

export function illustTitle(code: string): string {
  try { return parseIllustDiagram(code).title?.trim() || ''; } catch { return ''; }
}

/**
 * Generate a diagram for `topic` (uses one 'diagram' ticket). The result is also
 * kept in the diagram history (db.diagramSets). Returns the spec as JSON text.
 * Throws an Error whose message is ready to show to the user.
 */
export async function generateIllust(topic: string, en: boolean): Promise<{ code: string; title: string }> {
  const t = topic.trim();
  if (!t) throw new Error(en ? 'Type a concept first.' : '図解にしたい概念を入力してね。');
  const apiKey = getEffectiveApiKey();
  if (!apiKey) throw new Error(en ? 'Set your API key in Settings.' : '設定で API キーを登録してね。');
  if (getTicketsLeft('diagram') <= 0) {
    throw new Error(en ? "Today's diagram limit has been reached. Try again tomorrow." : '本日の図解の作成回数の上限に達したよ。明日また試してね。');
  }
  consumeTicket('diagram');
  let spec: IllustDiagramSpec;
  try {
    const turn: ChatTurn = { role: 'user', text: en ? `Concept to illustrate: ${t}` : `図解にする概念: ${t}` };
    const reply = await callGeminiChat([turn], buildIllustSystemPrompt(en), apiKey, {
      temperature: 0.5,
      maxOutputTokens: 4096,
      models: ['gemini-3.5-flash', 'gemini-3.1-flash-lite'],
    });
    spec = parseIllustDiagram(reply);
    renderIllustDiagramSvg(spec); // fail before saving if it can't be drawn
  } catch {
    throw new Error(en ? 'Could not build the diagram. Try rephrasing the concept.' : 'うまく図解できなかった…言い方を変えてもう一度試してね。');
  }
  const now = Date.now();
  const title = (spec.title && spec.title.trim()) || t;
  await db.diagramSets.add({ topic: t, title, spec, createdAt: now, updatedAt: now });
  return { code: JSON.stringify(spec), title };
}

/**
 * The icons are drawn from sprite sheets referenced by URL; inline them as data
 * URIs so an exported PNG/SVG is self-contained.
 */
export async function inlineIllustSheets(svg: string): Promise<string> {
  const urls = Array.from(new Set(svg.match(/\/zukai\/s\d+\.webp/g) ?? []));
  let out = svg;
  for (const url of urls) {
    try {
      const blob = await (await fetch(url)).blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = reject;
        r.readAsDataURL(blob);
      });
      out = out.split(url).join(dataUrl);
    } catch { /* leave the URL as-is if it can't be fetched */ }
  }
  return out;
}
