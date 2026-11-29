// イラスト図解のプロンプト文（生成用のシステムプロンプトと、Lily のチャット用の
// アドオン規則）。gemini.ts から読まれるので gemini.ts を import しない
// （循環参照を避けるため、生成処理は illustGen.ts に分けてある）。

import { ILLUST_MATERIAL_CATALOG } from './illustAssets';

function materialList(): string {
  return ILLUST_MATERIAL_CATALOG.map(m => `  - ${m.key}: ${m.label}`).join('\n');
}

// Layout rules shared by the stand-alone generator and the chat addon.
function rulesJa(): string {
  return `使える素材アイコン（左の key を "icon" に指定）:
${materialList()}

JSON スキーマ:
{
  "title": "短い見出し",
  "width": 880, "height": 540,            // 省略可。既定 880x540。ノードが多いときは大きく。
  "nodes": [
    { "id": "u", "icon": "user", "label": "利用者", "sublabel": "ログイン中", "x": 12, "y": 28, "color": "blue" }
  ],
  "edges": [
    { "from": "u", "to": "s", "label": "リクエスト＋Cookie", "dashed": false, "dir": "to", "curve": 0 }
  ],
  "zones": [ { "label": "信頼境界", "x": 4, "y": 10, "w": 50, "h": 80, "color": "gray" } ],
  "notes": [ { "x": 50, "y": 95, "text": "補足" } ]
}

ルール:
- x・y は 0〜100（キャンバスに対する％。x は左→右、y は上→下）。各ノードは「カード＋その下のラベル」なので、必ず十分に離す：中心間は横も縦も 24 以上あけ、同じような x に縦の余白が狭いまま2つ置かない。x は 8〜92、y は 10〜88 の範囲に収める。
- 左→右 または 上→下 の流れを基本に。ノードは 3〜6 個が理想、8 個を超えない。詰め込むより、少なく広く配置する方が断然読みやすい。
- edge の "label" は「流れる動作・データ」を数語で短く。不正・偽装・任意の経路は "dashed": true、双方向のやり取りは "dir": "both"、並行する矢印は "curve"（-1〜1）で弓なりに離す。
- ノードの "label" は8文字以内、"sublabel" は12文字以内を目安に（長いと重なる）。"sublabel" は短い補足に使い、文章にしない。
- 信頼境界・ネットワーク・グループは "zones" で囲む。ゾーンの "label" は短く（10文字以内・上辺に載る）。ゾーンの一番上の端にはノードを置かず、上から12%ほどはラベル用に空ける。
- "notes" は使っても1つ・短く、空いている場所に置く（ノードやラベルの上に重ねない）。図だけで分かるなら無くてよい。
- color は名前（blue, green, red, purple, orange, teal, pink, gray）か #hex。攻撃者・危険には赤系を使う。`;
}

function rulesEn(): string {
  return `Available material icons (use the key on the left as "icon"):
${materialList()}

JSON schema:
{
  "title": "short heading",
  "width": 880, "height": 540,            // optional; default 880x540. Enlarge for many nodes.
  "nodes": [
    { "id": "u", "icon": "user", "label": "Victim", "sublabel": "logged in", "x": 12, "y": 28, "color": "blue" }
  ],
  "edges": [
    { "from": "u", "to": "s", "label": "request + cookie", "dashed": false, "dir": "to", "curve": 0 }
  ],
  "zones": [ { "label": "Trust boundary", "x": 4, "y": 10, "w": 50, "h": 80, "color": "gray" } ],
  "notes": [ { "x": 50, "y": 95, "text": "caption" } ]
}

Rules:
- x and y are 0..100 (percent of the canvas; x=left→right, y=top→bottom). SPREAD NODES OUT — each node is a card with a text label underneath, so keep centers at least 24 apart horizontally AND vertically. Keep x within 8..92 and y within 10..88.
- Prefer a clear left→right or top→bottom flow. 3–6 nodes is ideal; never exceed 8.
- Edge "label" is the action or data that flows — a few words. "dashed": true for a malicious/forged/optional path, "dir": "both" for a two-way exchange, "curve" (-1..1) to bow parallel arrows apart.
- Keep node "label" ≤ ~8 chars and "sublabel" ≤ ~12 chars.
- Use "zones" for trust boundaries / networks / groups; keep the zone label SHORT and leave the top ~12% of a zone clear.
- At most ONE short "notes" caption, in an empty area. None if the diagram is self-explanatory.
- color: blue, green, red, purple, orange, teal, pink, gray or #hex. Give the attacker/danger a red-ish color.`;
}

/** System prompt for generating one diagram from a concept (reply = JSON only). */
export function buildIllustSystemPrompt(en: boolean): string {
  return en
    ? `You are "Lily", building a single illustrated diagram that explains the given concept at a glance. You reply with ONE JSON object and nothing else — no prose, no markdown, no code fence.

Pick material icons whose SHAPE fits the concept (don't force everything into one kind), place them, and connect them with labeled arrows so the mechanism reads clearly.

${rulesEn()}
- Output ONLY the JSON object.`
    : `あなたは「Lily」。与えられた概念を「一目で仕組みが分かる1枚のイラスト図解」にする役です。返答は JSON オブジェクト1つだけ。散文・マークダウン・コードフェンスは一切書かない。

内容のかたちに合う素材アイコンを選び（何でも同じ素材にしない）、配置して、ラベル付きの矢印でつないで仕組みが伝わるようにする。

${rulesJa()}
- 出力は JSON オブジェクトだけ。`;
}

/** Chat addon: lets Lily draw an illustrated diagram inside a reply (```illust). */
export const ILLUST_ADDON_DETAIL = `【イラスト図解 (illust) の書き方】
仕組み・構成・攻撃手法・データの流れなど「登場するモノ（人・PC・サーバー・DB・スマホ等）の間で何が起きるか」を、素材アイコンと矢印で1枚にする図。抽象的な手順の分岐は flowchart、主体間のメッセージ順序を細かく追うなら sequence の方が向く。
⚠️必ず \`\`\`illust ... \`\`\` フェンスで囲み、中は JSON オブジェクト1つだけ（コメント不可）。メモ本文の中に入れる時は ~~~illust。

${rulesJa()}

例:
\`\`\`illust
{"title":"CSRFの仕組み","nodes":[{"id":"u","icon":"user","label":"利用者","sublabel":"ログイン中","x":15,"y":30,"color":"blue"},{"id":"a","icon":"attacker","label":"攻撃者","x":15,"y":75,"color":"red"},{"id":"s","icon":"server","label":"銀行サイト","x":80,"y":30,"color":"green"}],"edges":[{"from":"a","to":"u","label":"罠リンク","dashed":true},{"from":"u","to":"s","label":"送金リクエスト"}]}
\`\`\``;
