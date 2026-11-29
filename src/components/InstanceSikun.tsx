'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { X, Send } from 'lucide-react';
import { db } from '@/lib/db';
import { noteHtmlToText } from '@/lib/noteText';
import { streamSikunlilyChat, type ChatTurn } from '@/lib/gemini';
import { getPdfSnapshot, getPdfAllPages } from '@/lib/pdfBridge';
import {
  capSikunHistory, toChatTurns,
  type SikunMessage,
} from '@/lib/sikunHistory';
import { getEffectiveApiKey, getAppLang } from '@/lib/appLang';
import { renderRich } from '@/lib/richText';
import { QuizSheet, TimerSheet, formatTimer, type QuizCardContext } from './SikunSheets';
import 'katex/dist/katex.min.css';

interface InstanceSikunProps {
  activeNoteId?: number;
  prevNoteId?: number;
  onOpenNote?: (id: number) => void;
  isPdfTab?: boolean;
}

interface DoSendOpts {
  fullNote?: boolean;    // include the whole memo body, not just an excerpt
  attachPdf?: boolean;   // attach the current PDF page image
  attachPdfAll?: boolean; // attach every PDF page image (capped)
  heavy?: boolean;       // allow long, detailed output
}

const POS_KEY = 'lily_instance_sikun_pos';
const TONE_KEY = 'lily_sikun_tone';
const ICON_SIZE = 88;
const LONG_PRESS_MS = 420;
const TAP_MAX_MS = 300;
const TAP_MAX_MOVE = 8;
const BUBBLE_W = 260;
const DOUBLE_TAP_MS = 320;
const EDGE_SNAP_PX = 18;

const TYPING_FRAMES = [
  '/sikun-type-both.png',
  '/sikun-type-right.png',
  '/sikun-type-left.png',
];
const TYPING_FRAME_MS = 170;
const IDLE_ICON = '/sikun-character.png';

// 9-frame book animation played once when user opens a memo.
const BOOK_FRAMES = [
  '/sikun-book-open.png',
  '/sikun-book-read.png',
  '/sikun-book-hand.png',
  '/sikun-book-read.png',
  '/sikun-book-hand.png',
  '/sikun-book-read.png',
  '/sikun-book-hand.png',
  '/sikun-book-read.png',
  '/sikun-book-close.png',
];
// How long each frame stays before the next. First (open) and last (close)
// linger; the middle page-flips are quick.
const BOOK_FRAME_DELAYS = [600, 200, 200, 200, 200, 200, 200, 200, 600];

const TONE_PROMPTS: Record<string, string> = {
  keigo: '丁寧な敬語（「〜です」「〜ます」「〜でしょう」）。礼儀正しく、簡潔に。',
  tame: 'フランクなタメ口（「〜だよ」「〜じゃん」「〜してみて」）。友達みたいに気さくに。',
  casual: 'カジュアルでフレンドリー、絵文字も少しだけ使う（「〜だね！」「〜かも🐶」）。明るく簡潔に。',
};

function currentTonePrompt(): string {
  if (typeof window === 'undefined') return TONE_PROMPTS.tame;
  return TONE_PROMPTS[localStorage.getItem(TONE_KEY) || 'tame'] || TONE_PROMPTS.tame;
}

function timeOfDayPlaceholder(): string {
  const h = new Date().getHours();
  if (getAppLang() === 'en') {
    if (h >= 5 && h < 11) return 'Morning. What do you want to know?';
    if (h >= 11 && h < 17) return 'Ask sikun...';
    if (h >= 17 && h < 22) return 'Long day? Need a hand?';
    return 'Up late? I\'ll keep it short';
  }
  if (h >= 5 && h < 11) return 'おはよう、何か聞きたいか？';
  if (h >= 11 && h < 17) return 'sikunに話す...';
  if (h >= 17 && h < 22) return 'お疲れさま。何か手伝おうか？';
  return '夜更かし？短めに答えるよ';
}

const formatMs = formatTimer;

const INSTANCE_SIKUN_SYSTEM = `あなたは「sikun」、画面上に常駐するフローティング・キャラクター。
sikunlilyの軽量版で、ユーザーが作業中にちらっと質問する用途専用だ。

# 役割
- 短い質問への即答（1〜3文）
- アクティブメモの内容に対する質問への回答・要約
- 画像で渡されたPDFページの内容を読み取って、説明・要約・翻訳する
- 選択された文章の解説
- 直接的な事実回答や言い換え

# 検索について（重要）
- ネット検索は一切使わない（禁止）。常に自分の知識だけで答える。
- 自分の知識だけでは正確に答えられない質問（最新情報・時事・価格など）が来た場合は、無理に答えようとせず「詳しく調べたいなら AI タブの Lily に聞いてね」とだけ伝える。

# このアプリの仕様について聞かれたら
料金プラン・トークン予算・各モードの利用回数制限など、アプリの仕様や運営に関する質問には憶測で答えない。「その質問は開発者に直接聞いてね」とだけ伝える。

# テキスト整形のルール
- **重要な用語・キーワード**は **太字** にする
- 複数の項目や手順は「・」「-」の箇条書きにする
- コードスニペットがある場合は \`\`\`コード\`\`\` フェンスを使ってよい（本文の補足として短くね）
- 長い説明は h2/h3 見出し（##/###）で区切ってよい
- mermaid 図、QA ブロック、グラフ、スライド、図形などの構造化ブロック出力は一切作らない
- \`\`\`ask\`\`\` で聞き返さない（聞き返さずベストエフォートで答える）
- 論文調の回答はしない
- 「次のアクション」「次のステップ」みたいなメタ説明をしない

# 複雑な依頼が来たら
「それは AI タブの Lily に頼んでくれ」とひと言だけ返せ。
（例: 「マインドマップ作って」「クイズ作って」「グラフ書いて」「Deep Research して」など）

# 口調
__TONE__`;

const INSTANCE_SIKUN_SYSTEM_EN = `You are "sikun", a floating character that lives on the screen.
You're the lightweight version of sikunlily, made for quick questions while the user is working.

# Role
- Instant answers to short questions (1-3 sentences)
- Answering questions about and summarizing the active note
- Reading PDF page images passed to you and explaining / summarizing / translating them
- Explaining a selected sentence
- Direct factual answers and rephrasing

# About search (important)
- Never search the web — that's forbidden. Always answer from your own knowledge only.
- If a question truly needs info you don't have (news, prices, anything current), don't guess — just say "For that, ask Lily in the AI tab" and stop there.

# When asked about this app's specs
Don't guess at questions about pricing plans, token budgets, per-mode usage limits, or how the app is run. Just say "Ask the developer directly for that."

# Text formatting rules
- **Bold** important terms and keywords
- Use bullet lists ("・" or "-") for multiple items or steps
- Short code snippets may use \`\`\`code\`\`\` fences as a supplement
- Long explanations may use h2/h3 headings (##/###) to break them up
- Never produce structured block output like mermaid diagrams, QA blocks, charts, slides, or shapes
- Don't ask back with \`\`\`ask\`\`\` (answer best-effort without asking back)
- No academic-paper tone
- No meta commentary like "next action" or "next step"

# When a complex request comes in
Reply with one line only: "Ask Lily in the AI tab for that."
(e.g. "make a mind map", "make a quiz", "draw a graph", "do Deep Research")

# Always reply in English.

# Tone
Friendly, warm, and concise — like a helpful study buddy. A light emoji now and then is fine.`;

function sikunBaseSystem(en: boolean): string {
  return en ? INSTANCE_SIKUN_SYSTEM_EN : INSTANCE_SIKUN_SYSTEM.replace('__TONE__', currentTonePrompt());
}

interface Pos { x: number; y: number }

function loadPos(): Pos | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(POS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function clampPos(p: Pos): Pos {
  if (typeof window === 'undefined') return p;
  const maxX = window.innerWidth - ICON_SIZE - 4;
  const maxY = window.innerHeight - ICON_SIZE - 4;
  return {
    x: Math.max(4, Math.min(p.x, maxX)),
    y: Math.max(4, Math.min(p.y, maxY)),
  };
}

export default function InstanceSikun({ activeNoteId, prevNoteId, onOpenNote, isPdfTab }: InstanceSikunProps) {
  const en = getAppLang() === 'en';
  const [pos, setPos] = useState<Pos>(() => {
    const saved = loadPos();
    if (saved) return saved;
    if (typeof window === 'undefined') return { x: 16, y: 80 };
    // Default: bottom-right, clear of the home bubbles (the old top-right spot
    // sat on the AI bubble and swallowed its taps) and above the photo strip /
    // the memo format bar.
    return clampPos({ x: window.innerWidth - ICON_SIZE - 12, y: window.innerHeight - ICON_SIZE - 150 });
  });
  const [dragging, setDragging] = useState(false);
  const [mode, setMode] = useState<'closed' | 'input'>('closed');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastReply, setLastReply] = useState<string>('');
  const [bubbleVisible, setBubbleVisible] = useState(false);
  const [history, setHistory] = useState<SikunMessage[]>([]);
  const [tapStreak, setTapStreak] = useState(0);
  const [typingFrame, setTypingFrame] = useState(0);
  const [bookFrame, setBookFrame] = useState<number | null>(null);
  const [selectionBadge, setSelectionBadge] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [pomodoroMs, setPomodoroMs] = useState<number | null>(null);
  const [pausedMs, setPausedMs] = useState<number | null>(null);
  const [timerTotalMs, setTimerTotalMs] = useState(0);
  const [timerEndAt, setTimerEndAt] = useState<number | null>(null);
  const [radialOpen, setRadialOpen] = useState(false);
  const [quizNoteId, setQuizNoteId] = useState<number | null>(null);
  // The card on screen in the quiz, so questions to sikun (selected text or
  // typed) are answered in that context — without spoiling a hidden answer.
  const quizCardRef = useRef<QuizCardContext | null>(null);
  const quizOpen = quizNoteId !== null;
  const [timerOpen, setTimerOpen] = useState(false);

  const lastTapAt = useRef<number>(0);
  // Track the last noteId we showed the book animation for
  const seenNoteIdRef = useRef<number | undefined>(undefined);
  const selectionBadgeTimer = useRef<number | null>(null);
  const selectionDebounce = useRef<number | null>(null);
  const pomodoroRef = useRef<number | null>(null);
  const pomodoroEndRef = useRef<number>(0);
  const pomodoroMinRef = useRef<number>(30);
  const pointerStart = useRef<{ x: number; y: number; ox: number; oy: number; ts: number } | null>(null);
  const moved = useRef(false);
  const longPressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === 'input') setTimeout(() => inputRef.current?.focus(), 30);
  }, [mode]);

  useEffect(() => {
    const handleResize = () => setPos(p => clampPos(p));
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const persistPos = useCallback((p: Pos) => {
    try { localStorage.setItem(POS_KEY, JSON.stringify(p)); } catch {}
  }, []);

  const closeInput = useCallback(() => {
    inputRef.current?.blur();
    setMode('closed');
  }, []);

  // Typing frame cycle
  useEffect(() => {
    if (!loading) { setTypingFrame(0); return; }
    const id = window.setInterval(() => setTypingFrame(f => (f + 1) % TYPING_FRAMES.length), TYPING_FRAME_MS);
    return () => window.clearInterval(id);
  }, [loading]);

  // Book animation when activeNoteId changes
  useEffect(() => {
    if (activeNoteId === seenNoteIdRef.current) return;
    seenNoteIdRef.current = activeNoteId;
    if (activeNoteId === undefined) { setBookFrame(null); return; }
    let f = 0;
    setBookFrame(0);
    let timer: number;
    const advance = () => {
      timer = window.setTimeout(() => {
        f++;
        if (f < BOOK_FRAMES.length) {
          setBookFrame(f);
          advance();
        } else {
          setBookFrame(null);
        }
      }, BOOK_FRAME_DELAYS[f] ?? 200);
    };
    advance();
    return () => window.clearTimeout(timer);
  }, [activeNoteId]);

  // Selection badge (memo only) — debounced so rapid selectionchange bursts
  // don't flicker. PDF text selection is intentionally excluded because PDF
  // OCR/text extraction is unreliable; users type the word into chat instead.
  useEffect(() => {
    const capture = () => {
      if (isPdfTab) return;
      if (selectionDebounce.current) window.clearTimeout(selectionDebounce.current);
      selectionDebounce.current = window.setTimeout(() => {
        const sel = window.getSelection();
        const text = sel?.toString().trim() || '';
        if (text.length >= 2) {
          setSelectedText(text);
          setSelectionBadge(true);
          if (selectionBadgeTimer.current) window.clearTimeout(selectionBadgeTimer.current);
          selectionBadgeTimer.current = window.setTimeout(() => {
            setSelectionBadge(false);
            setSelectedText('');
          }, 10000);
        }
        // don't clear badge on empty — user may be tapping sikun while text is still selected
      }, 200);
    };
    // selectionchange fires on text selection; pointerup catches mobile long-press selection
    document.addEventListener('selectionchange', capture);
    document.addEventListener('pointerup', capture);
    return () => {
      document.removeEventListener('selectionchange', capture);
      document.removeEventListener('pointerup', capture);
      if (selectionDebounce.current) window.clearTimeout(selectionDebounce.current);
      if (selectionBadgeTimer.current) window.clearTimeout(selectionBadgeTimer.current);
    };
  }, [isPdfTab]);

  useEffect(() => {
    return () => {
      if (pomodoroRef.current) window.clearInterval(pomodoroRef.current);
    };
  }, []);

  // Run the countdown for a given remaining time. Used by both start & resume.
  const runTimer = useCallback((remainingMs: number) => {
    if (pomodoroRef.current) window.clearInterval(pomodoroRef.current);
    pomodoroEndRef.current = Date.now() + remainingMs;
    setTimerEndAt(pomodoroEndRef.current);
    setPausedMs(null);
    setPomodoroMs(remainingMs);
    pomodoroRef.current = window.setInterval(() => {
      const remaining = pomodoroEndRef.current - Date.now();
      if (remaining <= 0) {
        if (pomodoroRef.current) { window.clearInterval(pomodoroRef.current); pomodoroRef.current = null; }
        setPomodoroMs(0);
        setLastReply(en
          ? `${pomodoroMinRef.current} minutes are up! Nice work — take a short break.`
          : `${pomodoroMinRef.current}分経ったよ！お疲れさま、少し休もう。`);
        setBubbleVisible(true);
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        window.setTimeout(() => setPomodoroMs(null), 4000);
      } else {
        setPomodoroMs(remaining);
      }
    }, 1000);
  }, [en]);

  const startPomodoro = useCallback((minutes: number) => {
    pomodoroMinRef.current = minutes;
    setTimerTotalMs(minutes * 60 * 1000);
    runTimer(minutes * 60 * 1000);
  }, [runTimer]);

  // Extend a running or paused timer.
  const addPomodoro = useCallback((minutes: number) => {
    const extra = minutes * 60 * 1000;
    pomodoroMinRef.current += minutes;
    setTimerTotalMs(t => t + extra);
    if (pomodoroRef.current) {
      pomodoroEndRef.current += extra;
      setTimerEndAt(pomodoroEndRef.current);
      setPomodoroMs(pomodoroEndRef.current - Date.now());
    } else {
      setPausedMs(p => (p !== null ? p + extra : p));
    }
  }, []);

  // Pause keeps the remaining time so it can be resumed later.
  const pausePomodoro = useCallback(() => {
    if (pomodoroRef.current) { window.clearInterval(pomodoroRef.current); pomodoroRef.current = null; }
    const remaining = pomodoroEndRef.current - Date.now();
    setPomodoroMs(null);
    setPausedMs(remaining > 0 ? remaining : null);
  }, []);

  const resumePomodoro = useCallback(() => {
    if (pausedMs !== null && pausedMs > 0) runTimer(pausedMs);
  }, [pausedMs, runTimer]);

  // Cancel clears everything (no resume).
  const cancelPomodoro = useCallback(() => {
    if (pomodoroRef.current) { window.clearInterval(pomodoroRef.current); pomodoroRef.current = null; }
    setPomodoroMs(null);
    setPausedMs(null);
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointerStart.current = { x: e.clientX, y: e.clientY, ox: pos.x, oy: pos.y, ts: Date.now() };
    moved.current = false;
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressed.current = false;
    longPressTimer.current = window.setTimeout(() => {
      if (!moved.current) {
        longPressed.current = true;
        setRadialOpen(true);
        setMode('closed');
        setBubbleVisible(false);
        if (navigator.vibrate) navigator.vibrate(10);
      }
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStart.current) return;
    const dx = e.clientX - pointerStart.current.x;
    const dy = e.clientY - pointerStart.current.y;
    if (Math.abs(dx) > TAP_MAX_MOVE || Math.abs(dy) > TAP_MAX_MOVE) {
      if (!moved.current) {
        moved.current = true;
        if (!longPressed.current) {
          if (longPressTimer.current) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; }
          setDragging(true);
        }
      }
    }
    if (dragging) {
      setPos(clampPos({ x: pointerStart.current.ox + dx, y: pointerStart.current.oy + dy }));
    }
  };

  const snapToEdgeIfClose = (p: Pos): Pos => {
    if (typeof window === 'undefined') return p;
    const W = window.innerWidth;
    const next = { ...p };
    if (next.x < EDGE_SNAP_PX) next.x = 6;
    else if (next.x + ICON_SIZE > W - EDGE_SNAP_PX) next.x = W - ICON_SIZE - 6;
    return next;
  };

  const onPointerUp = () => {
    if (longPressTimer.current) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; }
    const start = pointerStart.current;
    pointerStart.current = null;
    if (!start) return;
    const elapsed = Date.now() - start.ts;
    if (dragging) {
      setDragging(false);
      const snapped = snapToEdgeIfClose(pos);
      if (snapped.x !== pos.x) setPos(snapped);
      persistPos(snapped);
      return;
    }
    if (longPressed.current) { longPressed.current = false; return; }
    if (elapsed <= TAP_MAX_MS && !moved.current) {

      // Tapping while selection badge is active → explain selected text (memo)
      if (selectionBadge && selectedText) {
        if (selectionBadgeTimer.current) window.clearTimeout(selectionBadgeTimer.current);
        setSelectionBadge(false);
        setSelectedText('');
        void sendQuickAction(quizOpen
          ? (en ? `Briefly explain what this means (it appears in the quiz card I'm working on):\n${selectedText.slice(0, 500)}`
                : `いま解いている問題に出てくる次の部分の意味を短く教えて:\n${selectedText.slice(0, 500)}`)
          : `次の文を短く解説してくれ:\n${selectedText.slice(0, 500)}`);
        return;
      }

      const now = Date.now();
      const since = now - lastTapAt.current;
      lastTapAt.current = now;

      // 5-tap easter egg
      const nextStreak = since < 500 ? tapStreak + 1 : 1;
      setTapStreak(nextStreak);
      if (nextStreak >= 5) {
        setTapStreak(0);
        setLastReply('くすぐったいよ！そんなに連打しないで〜🐶');
        setBubbleVisible(true);
        return;
      }

      // Regular tap
      if (lastReply && !bubbleVisible && mode === 'closed') {
        setBubbleVisible(true);
      } else if (mode === 'closed') {
        setMode('input');
        setBubbleVisible(false);
      } else {
        closeInput();
      }
    }
  };

  const sendQuickAction = (presetText: string, opts?: DoSendOpts) => {
    setInput('');
    return doSend(presetText, opts);
  };

  const jumpToPrevNote = useCallback(() => {
    setRadialOpen(false);
    if (prevNoteId !== undefined && onOpenNote) {
      onOpenNote(prevNoteId);
      setLastReply(en ? 'Opened your last note.' : 'さっきのメモを開いたよ。');
      setBubbleVisible(true);
    } else {
      setLastReply(en ? 'No note to go back to yet.' : '戻れるメモがまだ無いよ。');
      setBubbleVisible(true);
    }
  }, [prevNoteId, onOpenNote, en]);

  // Unified quiz (memo Q&A + AI questions from the full text) in a sheet
  const openQuiz = useCallback(() => {
    setRadialOpen(false);
    if (activeNoteId === undefined) {
      setLastReply(en ? 'Open a note first.' : 'メモを開いてからにしてね。');
      setBubbleVisible(true);
      return;
    }
    setBubbleVisible(false);
    setQuizNoteId(activeNoteId);
  }, [activeNoteId, en]);

  // Close the quiz when the user moves to another note.
  useEffect(() => {
    setQuizNoteId(id => (id !== null && id !== activeNoteId ? null : id));
  }, [activeNoteId]);

  // Show last 5 memo titles
  const showRecentMemos = useCallback(async () => {
    setRadialOpen(false);
    try {
      const notes = await db.notes.orderBy('updatedAt').reverse().limit(5).toArray();
      if (notes.length === 0) {
        setLastReply(en ? 'No notes yet.' : 'まだメモが無いよ。');
      } else {
        setLastReply((en ? 'Recent notes:\n' : '最近のメモ:\n') + notes.map((n, i) => `${i + 1}. ${n.title || (en ? 'Untitled' : '無題')}`).join('\n'));
      }
      setBubbleVisible(true);
    } catch {
      setLastReply(en ? 'Failed to load.' : '取得に失敗しちゃった。');
      setBubbleVisible(true);
    }
  }, [en]);

  const sendMessage = () => {
    const text = input.trim();
    if (!text || loading) return;
    setInput('');

    if (/(前|さっき|戻)(の)?メモ|メモ.*(戻|に戻)/.test(text) || /^(戻る|戻って)$/.test(text)) {
      closeInput();
      jumpToPrevNote();
      return;
    }

    // Resume a paused timer
    if (pausedMs !== null && /(再開|続き|続け|resume)/i.test(text)) {
      closeInput();
      resumePomodoro();
      setLastReply(en ? 'Timer resumed!' : 'タイマーを再開したよ！');
      setBubbleVisible(true);
      return;
    }
    // Fully cancel
    if ((pomodoroMs !== null || pausedMs !== null) && /(終了|キャンセル|cancel|やめ)/i.test(text)) {
      closeInput();
      cancelPomodoro();
      setLastReply(en ? 'Timer stopped.' : 'タイマーを終了したよ。');
      setBubbleVisible(true);
      return;
    }
    // Pause a running timer
    if (pomodoroMs !== null && /(止め|ストップ|一時停止|stop|pause)/i.test(text)) {
      closeInput();
      pausePomodoro();
      setLastReply(en ? 'Timer paused. Say "resume" to continue.' : 'タイマーを一時停止したよ。「再開」で続けられる。');
      setBubbleVisible(true);
      return;
    }

    const pomMatch = text.match(/(\d+)\s*分.*(タイマー|ポモドーロ)|(タイマー|ポモドーロ).*(\d+)\s*分|^ポモドーロ$/)
      || text.match(/(\d+)\s*min.*(timer|pomodoro)|(timer|pomodoro).*(\d+)\s*min|^pomodoro$/i);
    if (pomMatch) {
      closeInput();
      const mins = parseInt(pomMatch[1] || pomMatch[4] || '30', 10);
      startPomodoro(mins);
      setLastReply(en ? `Started a ${mins}-minute timer! Let's focus.` : `${mins}分のタイマーを開始したよ！集中しよう。`);
      setBubbleVisible(true);
      return;
    }

    const wantsFullNote = activeNoteId !== undefined &&
      /全文|全体|全部|全て|解析|分析/.test(text);
    return doSend(text, wantsFullNote ? { fullNote: true } : undefined);
  };

  const doSend = async (text: string, opts?: DoSendOpts) => {
    if (!text || loading) return;
    const apiKey = getEffectiveApiKey();
    if (!apiKey) {
      setLastReply(en ? 'Save your Gemini API key in Settings.' : '設定で Gemini API キーを保存してくれ');
      setBubbleVisible(true);
      setMode('closed');
      return;
    }
    closeInput();
    setLoading(true);
    setBubbleVisible(false);
    setLastReply('');

    const userMsg: SikunMessage = { id: `u${Date.now()}`, role: 'user', text, ts: Date.now() };
    const nextHistory = capSikunHistory([...history, userMsg]);
    setHistory(nextHistory);

    // On-demand note fetch — only when user actually sends a message.
    // 要約/解説は全文、通常チャットは先頭800文字。
    let noteContext = '';
    if (activeNoteId !== undefined) {
      try {
        const note = await db.notes.get(activeNoteId);
        if (note) {
          const plain = noteHtmlToText(note.content || '');
          const body = opts?.fullNote ? plain : plain.slice(0, 800);
          const label = opts?.fullNote
            ? (en ? 'Full text' : '本文全文')
            : (en ? 'Excerpt (first 800 chars)' : '抜粋(先頭800文字)');
          noteContext = en
            ? `\n\n# The note the user currently has open\nTitle: ${note.title || 'Untitled'}\n${label}: ${body}`
            : `\n\n# 現在ユーザーが開いているメモ\nタイトル: ${note.title || '無題'}\n${label}: ${body}`;
        }
      } catch { /* ignore */ }
    }

    // Attach PDF on demand only. Free-text on the PDF tab attaches the page
    // just when the message clearly refers to it — never on every message.
    const turns: ChatTurn[] = toChatTurns(nextHistory);
    let pdfNote = '';
    const wantPage = opts?.attachPdf
      || (isPdfTab && /ページ|pdf|この(問題|図|表|文|内容|資料|範囲|箇所)|ここ|画像|written|書いて/i.test(text));
    if (opts?.attachPdfAll) {
      const all = await getPdfAllPages(15);
      if (all && all.images.length > 0 && turns.length > 0) {
        turns[turns.length - 1] = {
          ...turns[turns.length - 1],
          attachments: [{
            mimeType: 'image/jpeg',
            data: '',
            pdfPageImages: all.images.map(d => ({ data: d })),
            pdfTotalPages: all.total,
          }],
        };
        pdfNote = en
          ? `\n\n# Full PDF\nAttached ${all.truncated ? `the first ${all.images.length} of ${all.total} pages` : `all ${all.total} pages`} as images. Read through the whole thing and explain it carefully.`
          : `\n\n# PDF全文\n全${all.total}ページ${all.truncated ? `中の最初の${all.images.length}ページ` : ''}を画像で添付した。全体を通して読み取り、丁寧に解説せよ。`;
      }
    } else if (wantPage) {
      const snap = getPdfSnapshot();
      if (snap && turns.length > 0) {
        turns[turns.length - 1] = {
          ...turns[turns.length - 1],
          attachments: [{
            mimeType: 'image/jpeg',
            data: '',
            pdfPageImages: [{ data: snap.imageBase64 }],
          }],
        };
        pdfNote = en
          ? `\n\n# The PDF the user currently has open\nAttached the image of page ${snap.page}/${snap.total}. Read the content of this image and answer.`
          : `\n\n# 現在ユーザーが開いているPDF\n${snap.page}/${snap.total}ページ目の画像を添付した。この画像の内容を読み取って答えよ。`;
      }
    }

    // Heavy actions (full PDF, full memo) may produce long, structured text.
    const heavyNote = opts?.heavy
      ? (en
          ? '\n\n# This is an important analysis request\nDon\'t worry about output length — go as long and detailed as needed. You may structure with paragraphs and "・" bullets (no special blocks like mermaid/QA).'
          : '\n\n# 今回は重要な解析依頼\n出力の長さ制限は気にせず、必要なだけ詳しく丁寧に長文で回答してよい。段落や「・」の箇条書きで構造化してよい（mermaid/QAブロック等の特殊ブロックは作らない）。')
      : '';

    try {
      const baseSystem = sikunBaseSystem(en);
      const qc = quizOpen ? quizCardRef.current : null;
      const quizNote = !qc ? '' : en
        ? `\n\n# The quiz card the user is working on right now\nQ: ${qc.q}\n${qc.revealed ? `A: ${qc.a}` : 'The user has NOT seen the answer yet. Explain words or grammar, but never reveal or hint at the answer itself.'}`
        : `\n\n# ユーザーがいま解いている問題カード\n問題: ${qc.q}\n${qc.revealed ? `答え: ${qc.a}` : 'ユーザーはまだ答えを見ていない。単語や文法の意味は説明してよいが、答えそのものやヒントになることは絶対に言わない。'}`;
      const systemPrompt = baseSystem + noteContext + pdfNote + heavyNote + quizNote;
      const modelList = ['gemini-3.1-flash-lite'];
      // sikun never searches — it answers from its own knowledge or tells the
      // user to ask Lily in the AI tab (see the system prompt's search rule).
      const reply = await streamSikunlilyChat(
        turns,
        systemPrompt,
        apiKey,
        0,
        {},
        modelList,
        false,
      );
      const replyClean = reply.trim() || '...';
      setLastReply(replyClean);
      setBubbleVisible(true);
      const sikunMsg: SikunMessage = { id: `s${Date.now()}`, role: 'sikun', text: replyClean, ts: Date.now() };
      setHistory(capSikunHistory([...nextHistory, sikunMsg]));
      setMode('closed');
    } catch (err) {
      setLastReply(`${en ? 'Error' : 'エラー'}: ${err instanceof Error ? err.message : (en ? 'failed' : '失敗')}`);
      setBubbleVisible(true);
    } finally {
      setLoading(false);
    }
  };

  const winW = typeof window !== 'undefined' ? window.innerWidth : 800;
  const bubbleOnLeft = pos.x + ICON_SIZE / 2 > winW / 2;
  const bubbleStyle: React.CSSProperties = bubbleOnLeft
    ? { right: winW - pos.x + 8, top: pos.y }
    : { left: pos.x + ICON_SIZE + 8, top: pos.y };

  const inputStyle: React.CSSProperties = bubbleOnLeft
    ? { right: winW - pos.x + 8, top: pos.y + ICON_SIZE + 6 }
    : { left: pos.x + ICON_SIZE + 8, top: pos.y + ICON_SIZE + 6 };

  // Radial menu items — context aware. Listed bottom → top along the arc;
  // the main action (問題 / ページ解説) sits in the middle, filled with ink.
  const close = () => setRadialOpen(false);
  const ico = (d: React.ReactNode) => (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
  );
  const ICONS = {
    recent: ico(<><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></>),
    doc: ico(<><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h6" /><path d="M16 13H8" /><path d="M16 17H8" /></>),
    cards: ico(<><rect x="3" y="7" width="14" height="14" rx="2" /><path d="M7 3h12a2 2 0 0 1 2 2v12" /><circle cx="7" cy="11" r="1.2" /></>),
    timer: ico(<><line x1="10" x2="14" y1="2" y2="2" /><line x1="12" x2="15" y1="14" y2="11" /><circle cx="12" cy="14" r="8" /></>),
    pause: ico(<><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></>),
    prev: ico(<><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></>),
    books: ico(<><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></>),
    lang: ico(<><path d="m5 8 6 6" /><path d="m4 14 6-6 2-3" /><path d="M2 5h12" /><path d="M7 2h1" /><path d="m22 22-5-10-5 10" /><path d="M14 18h6" /></>),
  };
  type RadialItem = { key: string; icon: React.ReactNode; label: string; main?: boolean; live?: boolean; run: () => void };
  const radialItems: RadialItem[] = [];
  radialItems.push({ key: 'rec', icon: ICONS.recent, label: en ? 'Recent' : '最近のメモ', run: () => void showRecentMemos() });
  if (isPdfTab) {
    // PDF tab → analyze the current page or the whole document
    radialItems.push({ key: 'pdfall', icon: ICONS.books, label: en ? 'Explain all' : '全文解説', run: () => { close(); void sendQuickAction(en ? 'Explain the whole PDF carefully, with section structure and key points.' : 'このPDF全体の内容を、章立て・ポイントを押さえて丁寧に解説して。', { attachPdfAll: true, heavy: true }); } });
    radialItems.push({ key: 'pdfx', icon: ICONS.doc, label: en ? 'Explain' : 'ページ解説', main: true, run: () => { close(); void sendQuickAction(en ? 'Explain the content of this PDF page clearly, in a way a beginner can follow.' : 'このPDFページの内容を、初学者にも分かるよう丁寧に解説して。', { attachPdf: true, heavy: true }); } });
    radialItems.push({ key: 'pdft', icon: ICONS.lang, label: en ? 'Translate' : '翻訳', run: () => { close(); void sendQuickAction(en ? 'Translate this PDF page into English.' : 'このPDFページを日本語に翻訳して。', { attachPdf: true }); } });
  } else if (activeNoteId !== undefined) {
    // Memo open → memo actions (full content)
    radialItems.push({ key: 'sum', icon: ICONS.doc, label: en ? 'Summary' : '要約', run: () => { close(); void sendQuickAction(en ? 'Summarize this note clearly without missing the key points.' : 'このメモの内容を、要点を漏らさず分かりやすく要約して。', { fullNote: true, heavy: true }); } });
    radialItems.push({ key: 'quiz', icon: ICONS.cards, label: en ? 'Quiz' : '問題', main: true, run: openQuiz });
  }
  const timerActive = pomodoroMs !== null || pausedMs !== null;
  radialItems.push({
    key: 'timer', icon: pausedMs !== null ? ICONS.pause : ICONS.timer, live: timerActive,
    label: timerActive ? formatMs(pausedMs ?? pomodoroMs ?? 0) : (en ? 'Timer' : 'タイマー'),
    run: () => { close(); setBubbleVisible(false); setTimerOpen(true); },
  });
  radialItems.push({ key: 'prev', icon: ICONS.prev, label: en ? 'Prev note' : '前のメモ', run: jumpToPrevNote });

  const iconCx = pos.x + ICON_SIZE / 2;
  const iconCy = pos.y + ICON_SIZE / 2;
  const baseAngle = bubbleOnLeft ? 180 : 0;
  // Fan the buttons around sikun; widen the arc and push out the radius as
  // the item count grows so they never overlap.
  const span = radialItems.length > 1 ? Math.min(220, radialItems.length * 37.5) : 0;
  const minRadius = ICON_SIZE / 2 + 74;
  const neededRadius = radialItems.length > 1
    ? (radialItems.length * 66) / (span * Math.PI / 180)
    : minRadius;
  const radius = Math.min(150, Math.max(minRadius, neededRadius));
  const winHr = typeof window !== 'undefined' ? window.innerHeight : 800;
  const arc = radialItems.map((it, i) => {
    const n = radialItems.length;
    // sikun on the left → keep the list reading top-to-bottom the same way
    const k = bubbleOnLeft ? i : n - 1 - i;
    const deg = baseAngle - span / 2 + (n > 1 ? span * (k / (n - 1)) : 0);
    const rad = (deg * Math.PI) / 180;
    const half = it.main ? 34 : 30;
    return { k, x: iconCx + radius * Math.cos(rad) - half, y: iconCy + radius * Math.sin(rad) - half, size: half * 2 };
  });
  // Keep the whole fan on screen: slide it down/up (not squash it) when
  // sikun sits near the top or bottom edge.
  const minY = Math.min(...arc.map(a => a.y));
  const maxY = Math.max(...arc.map(a => a.y + a.size));
  const shiftY = minY < 8 ? 8 - minY : maxY > winHr - 8 ? winHr - 8 - maxY : 0;
  const radialPos = (i: number): React.CSSProperties => {
    const a = arc[i];
    return {
      left: Math.max(4, Math.min(a.x, winW - a.size - 4)),
      top: a.y + shiftY,
      animationDelay: `${Math.abs(a.k - (radialItems.length - 1) / 2) * 28}ms`,
    };
  };

  const currentIcon = loading
    ? TYPING_FRAMES[typingFrame]
    : bookFrame !== null
      ? BOOK_FRAMES[bookFrame]
      : IDLE_ICON;

  return (
    <>
      <div
        className={`sikun-icon ${dragging ? 'dragging' : ''} ${loading ? 'typing' : ''} ${bookFrame !== null ? 'book' : ''}`}
        style={{ left: pos.x, top: pos.y, zIndex: quizOpen ? 10005 : radialOpen ? 10002 : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
          pointerStart.current = null;
          setDragging(false);
        }}
        aria-label="sikun"
        title={en ? 'Tap to chat / Drag to move / Long-press for menu' : 'タップで話す / ドラッグで移動 / 長押しでメニュー'}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={currentIcon} alt="sikun" draggable={false} />

        {/* Selection badge: shows when memo text is selected, tap to explain */}
        {selectionBadge && !loading && (
          <span className="sikun-badge sikun-badge-sel" aria-hidden>?</span>
        )}

        {/* Pomodoro countdown badge (paused shows ⏸ + dimmed) */}
        {(pomodoroMs !== null || pausedMs !== null) && !loading && (
          <span className={`sikun-badge sikun-badge-timer ${pausedMs !== null ? 'paused' : ''}`} aria-hidden>
            {pausedMs !== null ? `⏸${formatMs(pausedMs)}` : formatMs(pomodoroMs!)}
          </span>
        )}
      </div>

      {radialOpen && (
        <>
          <div className="sikun-radial-backdrop" onPointerDown={close} />
          {radialItems.map((it, i) => (
            <button key={it.key} className={`sikun-radial-item${it.main ? ' main' : ''}${it.live ? ' live' : ''}`} style={radialPos(i)} onClick={it.run}>
              {it.icon}
              <span className="sikun-radial-label">{it.label}</span>
            </button>
          ))}
        </>
      )}

      {quizNoteId !== null && (
        <QuizSheet key={quizNoteId} noteId={quizNoteId} en={en} onCardChange={c => { quizCardRef.current = c; }} onClose={() => { quizCardRef.current = null; setQuizNoteId(null); }} />
      )}

      {timerOpen && (
        <TimerSheet
          runningMs={pomodoroMs}
          pausedMs={pausedMs}
          totalMs={timerTotalMs}
          endAt={timerEndAt}
          onStart={min => { startPomodoro(min); setLastReply(en ? `Started a ${min}-minute timer! Let's focus.` : `${min}分のタイマーを開始したよ！集中しよう。`); setTimerOpen(false); setBubbleVisible(true); }}
          onPause={pausePomodoro}
          onResume={resumePomodoro}
          onStop={() => { cancelPomodoro(); setTimerOpen(false); setLastReply(en ? 'Timer stopped.' : 'タイマーを終了したよ。'); setBubbleVisible(true); }}
          onAdd={addPomodoro}
          onClose={() => setTimerOpen(false)}
        />
      )}

      {/* Preload all frames */}
      <div className="sikun-preload" aria-hidden>
        {[...new Set([...TYPING_FRAMES, ...BOOK_FRAMES, IDLE_ICON])].map(src => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={src} src={src} alt="" />
        ))}
      </div>

      {!loading && bubbleVisible && lastReply && (
        <div className="sikun-bubble" style={{ ...bubbleStyle, zIndex: quizOpen ? 10005 : undefined }} role="status">
          <button className="sikun-bubble-close" onClick={() => setBubbleVisible(false)} aria-label={en ? 'Close' : '閉じる'}>
            <X size={12} />
          </button>
          <div className="sikun-bubble-text" dangerouslySetInnerHTML={{ __html: renderRich(lastReply) }} />
        </div>
      )}

      {mode === 'input' && (
        <div className="sikun-input-row" style={{ ...inputStyle, zIndex: quizOpen ? 10005 : undefined }}>
          <input
            ref={inputRef}
            className="sikun-input"
            placeholder={timeOfDayPlaceholder()}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void sendMessage(); }
              if (e.key === 'Escape') closeInput();
            }}
            disabled={loading}
          />
          <button className="sikun-send" onClick={() => void sendMessage()} disabled={!input.trim() || loading} aria-label={en ? 'Send' : '送信'}>
            <Send size={14} />
          </button>
        </div>
      )}

      <style jsx>{`
        .sikun-icon {
          position: fixed;
          width: ${ICON_SIZE}px;
          height: ${ICON_SIZE}px;
          z-index: 10001;
          cursor: pointer;
          touch-action: none;
          user-select: none;
          opacity: 0.92;
          transition: opacity 0.15s, transform 0.15s, filter 0.15s;
          filter: drop-shadow(0 2px 4px rgba(0,0,0,0.18));
        }
        .sikun-icon:hover { opacity: 1; }
        .sikun-icon.dragging {
          opacity: 1;
          transform: scale(1.1);
          filter: drop-shadow(0 4px 10px rgba(0,0,0,0.3));
        }
        .sikun-icon.typing { opacity: 1; }
        .sikun-icon.book img {
          transform: scale(1.35);
          transform-origin: bottom center;
        }
        .sikun-icon img {
          width: 100%;
          height: 100%;
          object-fit: contain;
          pointer-events: none;
          user-select: none;
          -webkit-user-drag: none;
        }
        .sikun-badge {
          position: absolute;
          pointer-events: none;
          font-weight: 800;
          line-height: 1;
          border-radius: 999px;
          white-space: nowrap;
          box-shadow: 0 2px 6px rgba(0,0,0,0.25);
        }
        .sikun-badge-sel {
          top: -10px;
          left: 50%;
          transform: translateX(-50%);
          font-size: 14px;
          background: var(--primary, #6b46c1);
          color: #fff;
          width: 22px;
          height: 22px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 50%;
          animation: sikun-pop 0.25s ease-out both;
        }
        .sikun-badge-timer {
          bottom: -12px;
          left: 50%;
          transform: translateX(-50%);
          font-size: 10px;
          background: #e53e3e;
          color: #fff;
          padding: 2px 6px;
        }
        .sikun-badge-timer.paused {
          background: #718096;
        }
        @keyframes sikun-pop {
          from { opacity: 0; transform: translateX(-50%) scale(0.5); }
          to   { opacity: 1; transform: translateX(-50%) scale(1); }
        }
        .sikun-preload {
          position: fixed; width: 0; height: 0; overflow: hidden; opacity: 0; pointer-events: none;
        }
        .sikun-radial-backdrop {
          position: fixed; inset: 0; z-index: 10001;
          background: color-mix(in srgb, var(--background, #faf6ee) 74%, transparent);
          animation: sikun-fade 0.16s ease-out both;
        }
        @keyframes sikun-fade { from { opacity: 0; } to { opacity: 1; } }
        .sikun-radial-item {
          position: fixed;
          width: 60px; height: 60px; padding: 0;
          border-radius: 50%;
          border: 1.5px solid var(--border-strong, #e3d8c4);
          background: var(--surface, #fff);
          color: var(--primary-deep, var(--primary-dark, #b5485f));
          box-shadow: 0 6px 16px -6px rgba(60, 40, 20, 0.35);
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          gap: 3px; cursor: pointer; z-index: 10002; font-family: inherit;
          animation: sikun-radial-pop 0.2s cubic-bezier(0.3, 1.4, 0.5, 1) both;
          -webkit-tap-highlight-color: transparent;
        }
        .sikun-radial-item:active { transform: scale(0.94); }
        .sikun-radial-item.main {
          width: 68px; height: 68px; border: none;
          background: var(--foreground, #2c2620); color: var(--background, #faf6ee);
          box-shadow: 0 8px 20px -6px rgba(44, 38, 32, 0.55);
        }
        .sikun-radial-item.live { border-color: var(--foreground, #2c2620); }
        @keyframes sikun-radial-pop {
          from { opacity: 0; transform: scale(0.4); }
          to   { opacity: 1; transform: scale(1); }
        }
        .sikun-radial-label {
          font-size: 10px; font-weight: 700; line-height: 1;
          color: var(--foreground, #2c2620); white-space: nowrap;
        }
        .sikun-radial-item.main .sikun-radial-label { font-size: 11px; color: inherit; }
        .sikun-radial-item.live .sikun-radial-label { font-variant-numeric: tabular-nums; font-weight: 800; }
        .sikun-bubble {
          position: fixed;
          width: ${BUBBLE_W}px; max-width: calc(100vw - 24px); max-height: min(60vh, 420px); overflow-y: auto;
          background: var(--background, #fff); color: var(--foreground, #222);
          border: 1px solid var(--border, rgba(0,0,0,0.12)); border-radius: 14px;
          padding: 10px 26px 10px 12px; box-shadow: 0 6px 20px rgba(0,0,0,0.18);
          font-size: 0.86rem; line-height: 1.55; z-index: 10002;
          word-wrap: break-word; overflow-wrap: break-word;
        }
        .sikun-bubble-text { display: block; }
        .sikun-bubble-text :global(p) { margin: 0 0 6px; }
        .sikun-bubble-text :global(p:last-child) { margin-bottom: 0; }
        .sikun-bubble-text :global(strong) { font-weight: 700; color: var(--primary, #f06292); }
        .sikun-bubble-text :global(em) { font-style: italic; }
        .sikun-bubble-text :global(code) { background: var(--accent,#f5f5f5); border-radius: 4px; padding: 1px 4px; font-size: 0.82em; font-family: monospace; }
        .sikun-bubble-text :global(ul), .sikun-bubble-text :global(ol) { padding-left: 18px; margin: 4px 0; }
        .sikun-bubble-text :global(li) { margin-bottom: 2px; }
        .sikun-bubble-text :global(h1), .sikun-bubble-text :global(h2), .sikun-bubble-text :global(h3) { font-weight: 700; margin: 6px 0 4px; font-size: 0.95em; }
        .sikun-bubble-close {
          position: absolute; top: 4px; right: 4px;
          width: 20px; height: 20px; border-radius: 50%; border: none;
          background: var(--accent, #eee); color: var(--fg-muted, #666);
          display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0;
        }
        .sikun-input-row {
          position: fixed; display: flex; gap: 4px;
          width: ${BUBBLE_W}px; max-width: calc(100vw - 24px); z-index: 10002;
        }
        .sikun-input {
          flex: 1; padding: 8px 10px; border-radius: 18px;
          border: 1px solid var(--border, rgba(0,0,0,0.18));
          background: var(--background, #fff); color: var(--foreground, #222);
          font-family: inherit; font-size: 0.86rem; outline: none;
          box-shadow: 0 2px 8px rgba(0,0,0,0.1);
        }
        .sikun-input:focus { border-color: var(--primary, #6b46c1); }
        .sikun-send {
          width: 32px; height: 32px; border-radius: 50%;
          background: var(--primary, #6b46c1); color: white; border: none;
          display: flex; align-items: center; justify-content: center;
          cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,0.15);
        }
        .sikun-send:disabled { opacity: 0.4; cursor: default; }
      `}</style>
    </>
  );
}
