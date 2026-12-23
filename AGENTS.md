<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# データ保存について

メモ・フォルダ・学習記録などは、基本的にブラウザのローカル IndexedDB（Dexie、DB名 `LilyDatabase`、`src/lib/db.ts`）に保存される。サーバー側の恒久ストレージは持たない。

端末間で内容を移す方法は2つ:
- **手動バックアップ**: 設定画面の「バックアップをダウンロード」で JSON を書き出し、もう一方の端末で「復元ファイルをアップロード」して取り込む。
- **ライブ同期**: コードを使った端末間同期（`src/lib/liveSync.ts`、`/api/sync/live`・`/api/sync/[code]`）。中継はするがサーバーにデータを溜め込むクラウド保存ではない。受信側のデータは送信側で上書きされる。

これとは別に、**メモ単位の共有**（他人と1つのメモを一緒に編集する）がある — `src/lib/noteShare.ts`・`/api/share`。共有したメモには推測できない `shareId` が付き、その1件だけがサーバー（Upstash。接続先は `syncStore.ts` の `redisConfig()` — `syncStore.ts` の `getRedis()` — 繋がっている候補（`KV_REST_API_*`、接頭辞違いの `*_REST_API_*`、`UPSTASH_REDIS_REST_*` の順）のうち書き込める最初の DB を使う。プラン上限に達した DB は飛ばす。状態は `/api/health` で確認できる。`lily:share:<id>:data` / `:ts` / `:m`）に置かれる。**最後の更新から90日で消える**。リンク `/?share=<id>` を知っている人は誰でも読み書きできる。競合は updatedAt の新しい方が勝ち、Q&A の ✓ は問題ごとにマージ（`qaSync`）。確認は共有中のメモの `:ts` だけを MGET し、変わったものだけ本体を読む。push はまず小さい `:m`（updatedAt・ダイジェスト）だけを読み、同じなら何もせず、新しい版で Q&A が無ければ本体を読まずに書く。`shareId` はメモの項目なのでライブ同期で自分の他の端末にも伝わる（共有をやめると `''` にして伝える）。

IndexedDB のテーブルを新しく足したら、同期とバックアップに載せる場所が複数ある（例: ToDo のグループ `todoGroups`）: `liveSync.ts` の `LiveSnapshot`・`buildSnapshot`・`mergeSnapshot`・`installWriteHooks` の一覧・変更監視の `liveQuery`、サーバー側 `syncMerge.ts` の `mergeSnapshots` と `TABLE_KEYS`（レコードの識別キー。無いテーブルは配列ごと1つの値として扱われ、差分にならない）、`backup.ts` の `buildSyncJson` / `restoreSyncFromJson`。項目を「空にする」変更は `undefined` ではなく `''` で書く（ライブ同期は届いた項目だけを上書きするので、消えた項目は相手に伝わらない）。**送受信は差分**（Vercel の Fast Origin Transfer 無料枠 10GB を、編集のたびの全量送受信で超えてサイトが止まったため）: 送る側は書き込みフック（`installWriteHooks`）が変わった行を `lily_livesync_dirty` に記録し、push はその行だけを送る（全量は24時間に1回と、そのキーで初めての push のみ）。受け取って書いた行は送り返さない（`_remoteTx`）。**Upstash 側もレコード単位**（`src/lib/liveStore.ts`。以前は全データを1つの値に入れ、push のたびに丸ごと読み書きしていたので、Upstash の帯域上限にすぐ届いていた）: `lily:live:<key>:h`（ハッシュ。1レコード＝1フィールド、gzip）、`:v`（各レコードのダイジェストと `#ts`＝最後の変更時刻）、`:z`（ソート済み集合。各レコードの最終変更時刻 `_st`）。push はまずダイジェストだけを比べ、違うレコードだけを読んでマージし、変わったものだけ書く。端末ごとに違う `id` / `folderId` / `parentId` / `categoryId` は比較から外す。GET は `:z` から `since` より後のフィールドを引いてその分だけ読む。旧形式（`:data` / `:ts`）のキーは最初に使われたときに変換される。なので**変更が書き込みフックを通らない書き方（Dexie を通さない書き込み）をすると同期されない**。削除済みメモ（tombstone）は本文なしで送る（`buildSnapshot`）— 画像の多いメモを消すとスナップショットが上限を超え、削除そのものが送られなくなっていたため。受け取った側は自分の本文を残す。

IndexedDB ではなく localStorage に居るものは、この2経路に自動では乗らない。乗せたいものは明示的にスナップショットへ畳み込む必要がある。今そうしているのは2つ:
- **プラン・当日のトークン消費** — `src/lib/points.ts` の `getPlanSyncState()` / `applyPlanSyncState()`。
- **ユーザーの名前・所持スキン・装備スキン** — `src/lib/profileSync.ts` の `getProfileSyncState()` / `applyProfileSyncState()`。所持スキンは**必ず和集合**（ガチャの当たりを同期で失わせない）、名前と装備スキンは打刻（`lily_user_name_at` / `lily-character-skin-at`）の新しいほうが勝つ。書き換え側は `lily-username-changed` / `lily-skins-changed` を投げるだけにして、`profileSync` がそれを拾う — 直接 import し合うと循環参照になる。

# このリポジトリで作業するエージェントへ

Lily Memo は、メモ・AIアシスタント「Lily」・学習記録・演習/授業・PDFビューアを1つにまとめた学習アプリ（PWA、日本語がソース言語）。以下は実際のコードで確認済みの要点。

## 開発・検証

- **dev サーバーは必ず `npx next dev --webpack`**。`next dev` だけだと Turbopack になり、このプロジェクトの webpack 設定と競合して警告が出る（`package.json` の `build` も `next build --webpack`）。
- 変更の検証は tsc(`npx tsc --noEmit`) → lint(`npm run lint`) → build(`npm run build`) の順。lint はリポジトリ全体で既存の警告が多数あるので、**自分の変更で新規のエラー/警告が増えていないか**を見る。
- **古いビルドの自動更新** — `src/lib/appUpdate.ts`。画面ごとのコードは `next/dynamic` の別チャンクなので、ホーム画面のアプリを開いたままデプロイをまたぐと、未読込のチャンクがサーバーに無くボタンが無反応になる。ビルドID（`next.config.ts` の `LILY_BUILD_ID`、Vercel ではコミットSHA）を `/api/version` と比べ、アプリに戻ったとき/チャンク読み込み失敗時に読み込み直す（入力中は待つ・同じ理由での連続リロードはしない）。
- **IndexedDB の接続切れ** — `src/lib/dbHealth.ts`。iPhone のホーム画面アプリは裏から戻ると IndexedDB の接続が切れていることがあり（WebKit の不具合、onclose も来ない）、以後の読み書きが全部失敗してボタンが無反応に見える。大事な書き込みは `withDb()` で包む（接続切れなら開き直して1回やり直す）。アプリに戻ったときにも確認して開き直す。
- UI 機能は実ブラウザで動作確認する。Playwright の Chromium は `/opt/pw-browsers/chromium` にプリインストール済み（`playwright-core` を作業用ディレクトリに入れて `chromium.launch({ executablePath, args:['--no-sandbox'] })`）。初回起動のスプラッシュは `sessionStorage['lily-splash-shown']='1'` で、ようこそモーダルは `button.am-close` で閉じる。モバイル幅(≤1024)はバブルホーム、デスクトップ幅は HomeHero にルーティングされる。

## AI（Lily）のプロンプト構成 — `src/lib/gemini.ts`

- 基本のシステムプロンプトは `LILY_CHAT_SYSTEM_PROMPT`。**常時送る内容は最小限**にし、そのターンで必要な能力の詳細ルールだけを動的に足す「プロンプトアドオン」方式を採る。
- `classifyPromptAddons(userMessage, apiKey)` が軽量モデルで1回だけ分類し、`ADDON_MENU` から該当キー（各図解タイプ＋ `memo_edit`）を選ぶ。`buildPromptAddons(keys)` が対応する `ADDON_DETAIL` だけを末尾に連結する。新しい能力を足す時はこの仕組みに載せ、基本プロンプトを膨らませない。
- 図解は「内容のかたち→最適な種類」で選ばせる（何でもフローチャートにしない）。

## メモのリッチ表現 — `src/lib/markdownToTiptap.ts`

Lily がメモに書ける Markdown を TipTap 用 HTML に変換する。数式($…$/$$…$$)、文字色 `{red:…}`、マーカー `==…==` / `=={green}…==`、図の埋め込み `~~~mermaid` / `~~~chart` / `~~~geometry`（メモブロックの ``` と衝突するのでチルダフェンス）に対応。色は `src/lib/memoColors.ts` の共有パレットを使い、エディタのツールバー（NoteEditor のバブルメニュー/色シート）と完全に一致させる。

表のセルは Excel のような式（`=SUM(B2:B4)`、`=B2*C2` など。列 A,B,C…／行は見出し行が 1）を書ける。計算は `src/lib/sheetFormula.ts`（純関数）、表示は `src/lib/tableFormula.ts` の Decoration で、**保存される HTML は式のまま**（カーソルが無いセルだけ結果を見せる）。書式バーの表の段から 計算（合計・平均…）と 昇順/降順 の並べ替えを使う。行・列の追加/削除は `changeTableStructure()` を通すこと（Excel と同じく式の参照をずらし、合計行のすぐ上に足した行は範囲に含める）。表は NodeView `src/lib/tableView.ts`（`ZoomableTableView`）で `.tableWrapper` の中に描かれ、横スクロールと二本指ピンチでの表だけの拡大縮小ができる。枠と倍率は画面上だけのもので、保存される HTML には入らない。

### HTML ブロック — `src/lib/htmlApp.ts` / `src/components/HtmlAppComponent.tsx`

挿入シートの「HTML」、または Lily が書く `~~~htmlapp` フェンスで、メモの中で HTML/CSS/JS を動かせる（薬の記録など）。メモは共有・同期されるのでコードは他人が書いたものかもしれない。**iframe の `sandbox` に `allow-same-origin` を足さないこと**（アプリの IndexedDB や API キーに触れるようになる）。中のページは保存領域を持たないので、`lily.get/set`・差し替えた `localStorage`・`data-save` 属性の値を postMessage で受け取り、ブロックの `data-app-store`（`{キー: [値, 保存時刻]}`）としてメモの HTML に保存する。同期で2つの版が出会ったときはキーごとに新しい方を取る（`src/lib/htmlAppState.ts`、`overlayQaChecks()` と `noteMerge.ts` から呼ばれる）。ブロックは `data-app-id` で対応づけ、貼り付けたコピーには新しい ID を振る。記録の保存は「元に戻す」の履歴に入れない。

## 学習レベルの段位 — `src/lib/level.ts`

レベルは累計学習時間だけで決まる（`0.03 × (level-1)²` 時間）。トロフィーの段位は
23段で、`LEVEL_TIERS`（minLevel の降順）に段位名 `group` と序数 `rank`（Ⅰ〜Ⅳ）を
持たせ、表示は `tierName(tier, t)` で「ゴールド Ⅱ」のように組み立てる。`group` は
そのまま i18n のキー。演出は **累計300時間＝プラチナ Ⅰ（Tier 9）から** 付き、
段ごとのパラメータは `LEVEL_FX`（金属光沢の色・強さ、オーラ、回転リング、粒の数、
3D傾き）。描画は `src/components/LevelIcon.tsx` — 光沢はトロフィー PNG 自体を CSS
マスクに使い、シルエットの中だけをハイライトの帯が走る。アイコンの元画像は
`public/level_icon/` にあり、`python3 scripts/slice_level_icons.py` で
`public/level/tierN.png` に切り出す（`SHEETS` の並び＝tier の並び）。

### レベルアップ演出・学習画面のステージ — `src/components/level/`

- `materials.ts` が段位グループごとの材質（カードの縁・背景・箔、飛び散るかけらの形と色）を持つ。見た目を変えるときはまずここ。
- `LevelUpOverlay.tsx`: 普段のレベルアップはカードが飛んでくる短い演出、段位が変わったときだけ `charge → burst → card`。`view` は図鑑（`CardAlbum.tsx`）から見返す用。
- `StudyStage.tsx`: 学習タブの主役（トロフィー＋次のレベルまでの輪＋タイマー）。光は `stageFx.ts` の canvas 1枚で、長時間開く画面なので 30fps に抑え、画面外では止める。

## ホーム（モバイル） — `src/components/home/`

泡の動きは `useBubblePhysics.ts`（React を再描画せず transform だけ書く）、空の色と太陽・月は `sky.ts`（時刻と月から決まる純関数）、写真のひもは `PhotoLine.tsx`。

## プラン・利用制限 — `src/lib/points.ts`

日次のトークン予算（`PLAN_DAILY_TOKENS`）と、回数制のチケット（`PLAN_*_TICKETS`：thinking/ultra/stable/exercise/lesson/search）で制御。`developer` プランは実質無制限。UI表示は `isTicketUnlimited()` で「無制限」に切り替える。

## UI 文言の国際化 — `src/lib/i18n.ts`

日本語がキー、英語が値。新しい表示文字列は日本語のまま書き、英語訳を `EN` に追加する。キー重複は不可。
