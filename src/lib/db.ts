import Dexie, { type Table } from 'dexie';
import type { IllustDiagramSpec } from './illustDiagram';

export interface Folder {
  id?: number;
  syncId: string;
  name: string;
  parentId?: number;
  color?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export type NoteType = 'text' | 'handwriting';

export interface Note {
  id?: number;
  syncId: string;
  title: string;
  content: string;
  folderId?: number;
  color?: string;
  createdAt: number;
  updatedAt: number;
  type?: NoteType;
  deletedAt?: number;
  /** shown at the top of the memo list (syncs like any other field) */
  pinned?: boolean;
  /** set while this note is shared with other people (lib/noteShare.ts) */
  shareId?: string;
}

export function newSyncId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback (very unlikely on modern browsers)
  return 'sid-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export interface HandwritingStroke {
  points: { x: number; y: number }[];
  color: string;
  width: number;
}

export interface HandwritingDoc {
  strokes: HandwritingStroke[];
  width: number;
  height: number;
}

export const EMPTY_HANDWRITING: HandwritingDoc = { strokes: [], width: 1280, height: 1800 };

export function parseHandwriting(content: string): HandwritingDoc {
  if (!content) return { ...EMPTY_HANDWRITING };
  try {
    const data = JSON.parse(content) as Partial<HandwritingDoc>;
    return {
      strokes: Array.isArray(data.strokes) ? data.strokes : [],
      width: typeof data.width === 'number' ? data.width : EMPTY_HANDWRITING.width,
      height: typeof data.height === 'number' ? data.height : EMPTY_HANDWRITING.height,
    };
  } catch {
    return { ...EMPTY_HANDWRITING };
  }
}

export function serializeHandwriting(doc: HandwritingDoc): string {
  return JSON.stringify(doc);
}

export interface ImageAsset {
  id?: number;
  noteId: number;
  blob: Blob;
  type: string;
}

// A saved lily / sikunlily conversation. `messages` is a JSON-serialized
// ChatMessage[] (heavy attachment data stripped before saving).
export interface SavedChat {
  id?: number;
  title: string;
  model: 'lily' | 'sikunlily';
  messages: string;
  count: number;
  createdAt: number;
  updatedAt?: number;  // version clock — bumped on mutation incl. soft-delete
  deletedAt?: number;  // tombstone for sync; UI filters these out
}

export interface Exam {
  id?: number;
  name: string;
  examDate: string;  // YYYY-MM-DD
  createdAt: number;
}

export interface ScheduleDay {
  id?: number;
  date: string;        // YYYY-MM-DD
  tasks: string;       // JSON: string[]
  completed: boolean;
  skipped: boolean;
  createdAt: number;
}

export interface StudyCategory {
  id?: number;
  name: string;
  color: string;
  createdAt: number;
  syncId?: string;     // stable cross-device id for sync
  updatedAt?: number;  // version clock — bumped on every mutation incl. delete
  deletedAt?: number;  // tombstone for sync; UI filters these out
}

export interface StudySession {
  id?: number;
  date: string;
  startTime: number;
  endTime: number;
  duration: number;      // seconds
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: string | null;
  source: 'stopwatch' | 'pomodoro';
  syncId?: string;     // stable cross-device id for sync
  updatedAt?: number;  // version clock — bumped on every mutation incl. delete
  deletedAt?: number;  // tombstone for sync; UI filters these out
}

// A badge the user has unlocked. badgeId matches a BadgeDef.id in lib/badges.ts.
export interface EarnedBadge {
  badgeId: string;
  earnedAt: number;
}

export interface Todo {
  id?: number;
  text: string;
  done: boolean;
  pinned: boolean;
  createdAt: number;
  updatedAt?: number;  // bumped on every mutation — drives last-write-wins sync
  deletedAt?: number;  // tombstone for sync — UI filters these out
  dueDate?: string;    // 'YYYY-MM-DD' — optional scheduled date (予定表 calendar)
  startTime?: string;  // optional 'HH:MM' time-of-day for the scheduled date
  // TodoGroup.syncId this task belongs to. '' (not undefined) = no group, so
  // moving a task out of a group also reaches other devices via sync.
  groupId?: string;
}

// ToDo のグループ（「学校」「買い物」など）。syncId で端末間を突き合わせ、
// updatedAt が版クロック（削除も deletedAt + updatedAt の打刻で伝える）。
export interface TodoGroup {
  id?: number;
  syncId: string;
  name: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

// One diary entry per calendar day. `date` ('YYYY-MM-DD') is the natural key
// used both as the merge key for sync and to look up "today's" entry.
export interface Diary {
  id?: number;
  syncId: string;
  date: string;        // 'YYYY-MM-DD' — one entry per day
  content: string;
  mood?: string;       // optional mood emoji shown on the calendar
  // Lily's SNS-style comment on the entry (a friend leaving a comment). These
  // are non-indexed fields, so no schema-version bump is needed; they ride
  // along on sync/backup automatically since those copy the whole record.
  aiComment?: string;  // Lily's warm, encouraging message
  aiAt?: number;       // when Lily commented
  createdAt: number;
  updatedAt: number;   // version clock — bumped on every mutation incl. soft-delete
  deletedAt?: number;  // tombstone for sync — UI filters these out
}

export interface AlbumPhoto {
  id?: number;
  blob: Blob;
  mimeType: string;
  createdAt: number;
}

// A reference document attached to a skill: extracted plain text from a PDF,
// a fetched URL, or pasted text. We store the extracted text (not the binary)
// so it can be injected straight into the system prompt.
export interface SkillReference {
  type: 'pdf' | 'url' | 'text';
  name: string;   // file name, URL, or a short label
  content: string; // extracted plain text
}

// A user-authored (or sample) "skill" — like a Claude skill: a system-prompt
// instruction plus optional reference materials that change how Lily behaves
// for the whole conversation while the skill is active.
export interface Skill {
  id?: number;
  emoji: string;
  name: string;
  instructions: string;
  references: SkillReference[];
  builtinKey?: string; // set for seeded samples so we don't re-seed them
  createdAt: number;
  updatedAt: number;
}

// ── Practice / 演習 ────────────────────────────────────────────────────────────
// A self-contained problem set generated by Lily and solved in a dedicated
// full-screen view (NOT embedded in a memo). Unlike the in-memo QA block, these
// support long reading passages, charts, multiple-choice, written and
// true/false questions — the full range of real exam questions.
export type PracticeQType = 'mcq' | 'written' | 'fill' | 'tf';

export interface PracticeQuestion {
  id: string;
  type: PracticeQType;
  passage?: string;      // shared long-form reading/context (markdown + latex)
  prompt: string;        // the question itself (markdown + latex)
  chart?: string;        // optional Chart.js config as JSON (graph questions)
  choices?: string[];    // mcq: the options
  correct?: number;      // mcq: index of correct option / tf: 0=○(true) 1=×(false)
  answer?: string;       // written / fill: the model answer
  explanation?: string;  // shown after answering
  points?: number;       // exam mode: marks allocated to this question
}

export interface ProblemSet {
  id?: number;
  title: string;
  subject?: string;
  questions: PracticeQuestion[];
  count: number;
  examMode?: boolean;    // a timed, points-based mock exam (vs casual practice)
  timeLimitSec?: number; // exam mode: countdown length in seconds
  createdAt: number;
  bestScore?: number;    // best correct-count across attempts
  attempts?: number;     // how many times solved
  updatedAt?: number;    // version clock — bumped on mutation incl. soft-delete
  deletedAt?: number;    // tombstone for sync; UI filters these out
}

// A saved 1-on-1 lesson session with Lily.
// Attachment blobs are stripped before saving (images/PDFs can be MBs);
// only the text of each turn is persisted so the conversation can resume.
export interface LessonSession {
  id?: number;
  topic: string;
  style: 'overview' | 'standard' | 'detailed';
  sysPrompt: string;
  turns: { role: 'user' | 'model'; text: string }[];
  cardCount: number;  // number of model turns = number of slide cards
  createdAt: number;
  updatedAt: number;
  deletedAt?: number; // soft-delete tombstone so deletions propagate via sync
}

// 図解（イラスト図解）: 演習タブの「図解」で、概念（例:「クロスサイトリクエスト
// フォージェリ」）を入力すると Lily が素材アイコンを選んで組み立てた1枚の図。
// 描画済み SVG ではなく仕様（spec）を保存し、表示時に renderIllustDiagramSvg で
// 描き直す（軽量・テーマ非依存・再編集可能）。
export interface DiagramSet {
  id?: number;
  topic: string;             // 入力された概念テキスト
  title?: string;            // 図のタイトル（一覧表示用）
  spec: IllustDiagramSpec;   // 図解の仕様
  createdAt: number;
  updatedAt: number;         // version clock — bumped on mutation incl. soft-delete
  deletedAt?: number;        // tombstone for sync; UI filters these out
}

// ニュースタブの単語帳。記事の単語を長押し/タップして辞書を引いた際に保存する。
// IndexedDB に置くことで手動バックアップとライブ同期に自動で乗る（メモ・学習
// 記録と同じ仕組み）。
export interface NewsWord {
  id?: number;
  syncId: string;
  word: string;
  phonetic?: string;
  partOfSpeech?: string;
  meaning: string;
  techContext?: string;
  example?: string;
  mastered: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

// ニュースタブの「あとで読む」。記事はRSSの再取得のたびに入れ替わるため、
// 記事本文のスナップショットをそのまま保存する（articleId は記事リンクの
// 決定的なハッシュ — 同じ記事を複数端末で保存しても同じ id になる）。
export interface NewsSavedArticle {
  id?: number;
  syncId: string;
  articleId: string;
  title: string;
  link: string;
  source: string;
  category: string;
  imageUrl?: string;
  snippet: string;
  pubDate?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export class LilyDatabase extends Dexie {
  folders!: Table<Folder>;
  notes!: Table<Note>;
  images!: Table<ImageAsset>;
  savedChats!: Table<SavedChat>;
  exams!: Table<Exam>;
  scheduleDays!: Table<ScheduleDay>;
  studyCategories!: Table<StudyCategory>;
  studySessions!: Table<StudySession>;
  todos!: Table<Todo>;
  todoGroups!: Table<TodoGroup>;
  albumPhotos!: Table<AlbumPhoto>;
  earnedBadges!: Table<EarnedBadge, string>;
  skills!: Table<Skill>;
  problemSets!: Table<ProblemSet>;
  diaries!: Table<Diary>;
  lessonSessions!: Table<LessonSession>;
  diagramSets!: Table<DiagramSet>;
  newsWordbook!: Table<NewsWord>;
  newsSaved!: Table<NewsSavedArticle>;

  constructor() {
    super('LilyDatabase');
    this.version(1).stores({
      folders: '++id, name, parentId, color, createdAt',
      notes: '++id, title, folderId, color, createdAt, updatedAt',
      images: '++id, noteId, type'
    });
    this.version(2).stores({
      notes: '++id, title, folderId, color, createdAt, updatedAt, syncCode'
    });
    this.version(3).stores({
      notes: '++id, title, folderId, color, createdAt, updatedAt, syncCode, serverId',
      folders: '++id, name, parentId, color, createdAt, serverId',
    });
    this.version(4).stores({
      notes: '++id, syncId, title, folderId, color, createdAt, updatedAt, syncCode, serverId',
    });
    this.version(5).stores({
      notes: '++id, title, folderId, color, createdAt, updatedAt',
      folders: '++id, name, parentId, color, createdAt',
    });
    this.version(6).stores({
      notes: '++id, title, folderId, color, createdAt, updatedAt, type',
      folders: '++id, name, parentId, color, createdAt',
    });
    this.version(7).stores({
      notes: '++id, syncId, title, folderId, color, createdAt, updatedAt, type, deletedAt',
      folders: '++id, syncId, name, parentId, color, createdAt, updatedAt, deletedAt',
    }).upgrade(async tx => {
      const now = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('folders').toCollection().modify((f: any) => {
        if (!f.syncId) f.syncId = newSyncId();
        if (!f.updatedAt) f.updatedAt = f.createdAt ?? now;
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('notes').toCollection().modify((n: any) => {
        if (!n.syncId) n.syncId = newSyncId();
      });
    });
    this.version(8).stores({
      savedChats: '++id, model, createdAt',
    });
    this.version(9).stores({
      exams: '++id, name, examDate, createdAt',
      scheduleDays: '++id, date, completed, skipped, createdAt',
    });
    this.version(10).stores({
      studyCategories: '++id, name, color, createdAt',
      studySessions: '++id, date, startTime, categoryId',
    });
    this.version(11).stores({
      todos: '++id, done, pinned, createdAt',
    });
    this.version(12).stores({
      albumPhotos: '++id, createdAt',
    });
    this.version(13).stores({
      todos: '++id, done, pinned, createdAt, deletedAt',
    });
    this.version(14).stores({
      todos: '++id, done, pinned, createdAt, updatedAt, deletedAt',
    }).upgrade(async tx => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('todos').toCollection().modify((t: any) => {
        if (!t.updatedAt) t.updatedAt = t.deletedAt ?? t.createdAt ?? Date.now();
      });
    });
    this.version(15).stores({
      earnedBadges: '&badgeId, earnedAt',
    });
    this.version(16).stores({
      studyCategories: '++id, syncId, name, color, createdAt, updatedAt, deletedAt',
      studySessions: '++id, syncId, date, startTime, categoryId, updatedAt, deletedAt',
    }).upgrade(async tx => {
      // Derive syncId deterministically from stable content so the SAME row on
      // two devices gets the SAME id (a random id per device would make every
      // existing session/category look unique and never reconcile/delete).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('studyCategories').toCollection().modify((c: any) => {
        if (!c.syncId) c.syncId = `c_${c.name}`;
        if (!c.updatedAt) c.updatedAt = c.createdAt ?? Date.now();
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('studySessions').toCollection().modify((s: any) => {
        if (!s.syncId) s.syncId = `s_${s.date}_${s.startTime}`;
        if (!s.updatedAt) s.updatedAt = s.startTime ?? Date.now();
      });
    });
    this.version(17).stores({
      skills: '++id, name, builtinKey, createdAt',
    });
    this.version(18).stores({
      problemSets: '++id, title, subject, createdAt',
    });
    // v19: give savedChats & problemSets a version clock + tombstone so their
    // deletions sync (previously add-only union). Todos gain a dueDate index so
    // the 予定表 (calendar) view can query by scheduled day.
    this.version(19).stores({
      todos: '++id, done, pinned, createdAt, updatedAt, deletedAt, dueDate',
      savedChats: '++id, model, createdAt, updatedAt, deletedAt',
      problemSets: '++id, title, subject, createdAt, updatedAt, deletedAt',
    }).upgrade(async tx => {
      const now = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('savedChats').toCollection().modify((c: any) => {
        if (!c.updatedAt) c.updatedAt = c.createdAt ?? now;
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('problemSets').toCollection().modify((p: any) => {
        if (!p.updatedAt) p.updatedAt = p.createdAt ?? now;
      });
    });
    // v20: diary entries (one per day), with sync clock + tombstone.
    this.version(20).stores({
      diaries: '++id, syncId, date, createdAt, updatedAt, deletedAt',
    });
    // v21: lesson sessions for review / resume.
    this.version(21).stores({
      lessonSessions: '++id, topic, createdAt, updatedAt',
    });
    // v22: lesson sessions gain a tombstone so deletions sync (live-sync was
    // add-only before, which resurrected deleted lessons from other devices).
    this.version(22).stores({
      lessonSessions: '++id, topic, createdAt, updatedAt, deletedAt',
    });
    // v23: illustrated diagrams (図解) generated in the 演習 tab.
    this.version(23).stores({
      diagramSets: '++id, topic, createdAt, updatedAt, deletedAt',
    });
    // v24: diary AI friends (personas) + SNS-style chat messages.
    this.version(24).stores({
      aiFriends: '++id, name, builtin, createdAt, updatedAt, deletedAt',
      diaryChats: '++id, thread, createdAt, deletedAt',
    });
    // v25: DM機能（AIフレンド）を廃止し、日記はカレンダー表示に一本化。
    this.version(25).stores({
      aiFriends: null,
      diaryChats: null,
    });
    // v26: 学習記録の syncId/updatedAt 取りこぼしを修復する。集中モード
    // (FocusMode) が保存していたセッションには syncId が付いておらず、
    // liveSync も /api/sync も「syncId の無いレコードは無視」なので、その分だけ
    // 合計学習時間が端末ごとにズレていた。v16 と同じ決定的な id を振り直す
    // （同じ記録なら端末が違っても同じ id になり、二重登録されない）。
    this.version(26).stores({
      studyCategories: '++id, syncId, name, color, createdAt, updatedAt, deletedAt',
      studySessions: '++id, syncId, date, startTime, categoryId, updatedAt, deletedAt',
    }).upgrade(async tx => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('studySessions').toCollection().modify((s: any) => {
        if (!s.syncId) s.syncId = `s_${s.date}_${s.startTime}`;
        if (!s.updatedAt) s.updatedAt = s.startTime ?? Date.now();
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.table('studyCategories').toCollection().modify((c: any) => {
        if (!c.syncId) c.syncId = `c_${c.name}`;
        if (!c.updatedAt) c.updatedAt = c.createdAt ?? Date.now();
      });
    });
    // v27: ニュースタブ（単語帳・あとで読む）。日記/落書きタブの廃止に伴う
    // 4.0の目玉として、newsアプリから移植したTech英語学習機能を追加。
    this.version(27).stores({
      newsWordbook: '++id, syncId, word, mastered, createdAt, updatedAt, deletedAt',
      newsSaved: '++id, syncId, articleId, category, createdAt, updatedAt, deletedAt',
    });
    // v28: ToDo のグループ。
    this.version(28).stores({
      todoGroups: '++id, syncId, order, createdAt, updatedAt, deletedAt',
    });
  }
}

export const db = new LilyDatabase();

/**
 * 学習記録の sync 用フィールド（syncId / updatedAt）を埋め直す自己修復。
 *
 * syncId が無いセッションは liveSync / サーバー側マージの両方でスキップされる
 * ため、その記録は永久に他端末へ渡らず「合計学習時間が端末によって違う」状態に
 * なる。v26 のマイグレーションで既存データは直るが、古いビルドが後から書いた
 * 行や、syncId 無しのバックアップを取り込んだ場合にも備えて、同期の開始時に
 * 1度だけ走らせる。id は v16 / backup.ts と同じ決定的な形なので、同じ記録が
 * 複数端末にあっても同じ id になり二重登録されない。
 *
 * 返り値は修復した件数（0 なら書き込みは発生しない）。
 */
export async function ensureStudySyncIds(): Promise<number> {
  let fixed = 0;
  const sessions = await db.studySessions.filter(s => !s.syncId || !s.updatedAt).toArray();
  for (const s of sessions) {
    if (s.id == null) continue;
    await db.studySessions.update(s.id, {
      syncId: s.syncId ?? `s_${s.date}_${s.startTime}`,
      updatedAt: s.updatedAt ?? s.startTime ?? Date.now(),
    });
    fixed++;
  }
  const cats = await db.studyCategories.filter(c => !c.syncId || !c.updatedAt).toArray();
  for (const c of cats) {
    if (c.id == null) continue;
    await db.studyCategories.update(c.id, {
      syncId: c.syncId ?? `c_${c.name}`,
      updatedAt: c.updatedAt ?? c.createdAt ?? Date.now(),
    });
    fixed++;
  }
  return fixed;
}

// Soft-delete helpers. We set a `deletedAt` tombstone (and bump `updatedAt`)
// instead of removing the row, so the deletion propagates through liveSync /
// backup — a hard delete just makes the row vanish locally and the other
// device, which only ever adds/updates from the remote snapshot, would keep it.
// The tombstone's clock must beat every copy of the note that sync has seen:
// a note last saved on a device whose clock runs ahead carries a "future"
// updatedAt, and a deletion stamped with plain Date.now() then lost the
// last-write-wins merge — the note stayed alive on the other devices.
async function stampNoteDeleted(id: number, deleted: boolean): Promise<void> {
  await db.transaction('rw', db.notes, async () => {
    const cur = await db.notes.get(id);
    if (!cur) return;
    const t = Math.max(Date.now(), (cur.updatedAt ?? 0) + 1);
    // 0 (not undefined) when restoring, so the undelete also syncs.
    await db.notes.update(id, { deletedAt: deleted ? t : 0, updatedAt: t });
  });
}

export async function softDeleteNote(id: number): Promise<void> {
  await stampNoteDeleted(id, true);
}

export async function softDeleteNotes(ids: number[]): Promise<void> {
  await Promise.all(ids.map(id => stampNoteDeleted(id, true)));
}

/** Undo a soft delete (the 元に戻す button after deleting a memo). */
export async function restoreNote(id: number): Promise<void> {
  await stampNoteDeleted(id, false);
}

export async function softDeleteFolder(id: number): Promise<void> {
  const t = Date.now();
  await db.folders.update(id, { deletedAt: t, updatedAt: t });
}

/** Delete a folder; the memos in it stay, moved to フォルダなし. */
export async function deleteFolderKeepNotes(id: number): Promise<void> {
  await db.transaction('rw', db.folders, db.notes, async () => {
    const t = Date.now();
    const inside = await db.notes.filter(n => n.folderId === id).toArray();
    for (const n of inside) {
      await db.notes.update(n.id!, { folderId: undefined, updatedAt: Math.max(t, (n.updatedAt ?? 0) + 1) });
    }
    await db.folders.update(id, { deletedAt: t, updatedAt: t });
  });
}

export async function softDeleteSession(id: number): Promise<void> {
  const t = Date.now();
  await db.studySessions.update(id, { deletedAt: t, updatedAt: t });
}

export async function softDeleteCategory(id: number): Promise<void> {
  const t = Date.now();
  await db.studyCategories.update(id, { deletedAt: t, updatedAt: t });
}

export async function softDeleteSavedChat(id: number): Promise<void> {
  const t = Date.now();
  await db.savedChats.update(id, { deletedAt: t, updatedAt: t });
}

export async function softDeleteProblemSet(id: number): Promise<void> {
  const t = Date.now();
  await db.problemSets.update(id, { deletedAt: t, updatedAt: t });
}

export async function softDeleteDiagramSet(id: number): Promise<void> {
  const t = Date.now();
  await db.diagramSets.update(id, { deletedAt: t, updatedAt: t });
}

export async function softDeleteNewsWord(id: number): Promise<void> {
  const t = Date.now();
  await db.newsWordbook.update(id, { deletedAt: t, updatedAt: t });
}

export async function softDeleteNewsSaved(id: number): Promise<void> {
  const t = Date.now();
  await db.newsSaved.update(id, { deletedAt: t, updatedAt: t });
}

