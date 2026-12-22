'use client';

import { createPortal } from 'react-dom';
import { useEditor, useEditorState, EditorContent, ReactNodeViewRenderer } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import type { ChainedCommands } from '@tiptap/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { liveQuery } from 'dexie';
import { mergeBlocks, type JsonNode } from '@/lib/noteMerge';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { ResizableImageExtension, MarkdownTextStyle, MarkdownHighlight } from '@/lib/extensions';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Color } from '@tiptap/extension-color';
import { common, createLowlight } from 'lowlight';
import { useEffect, useState, useRef, useCallback, Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';
import { db, type Note, type HandwritingDoc, parseHandwriting, serializeHandwriting, EMPTY_HANDWRITING } from '@/lib/db';
import { newAppId } from '@/lib/htmlAppState';
import { confirmAndDeleteNote } from '@/lib/noteDelete';
import {
  ArrowLeft, Trash2,
  BarChart3, Binary,
  GitBranch, X, Pencil, FolderInput, Check,
  Undo, Redo, Image as ImageIcon, Loader2, BookOpen, Compass,
  Search, ChevronUp, ChevronDown, SquareCheck, Plus, Table2,
  Baseline, Highlighter, AppWindow, HelpCircle, Heading, List, ListOrdered, IndentDecrease, IndentIncrease, Network, Users,
  Bold, Italic, Underline as UnderlineIcon, Strikethrough,
  ArrowRightToLine, BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart,
  Sigma, ArrowUpNarrowWide, ArrowDownWideNarrow, MoreHorizontal,
} from 'lucide-react';
import CodeBlockComponent from './CodeBlockComponent';
import HandwritingCanvas from './HandwritingCanvas';
import IllustInsertSheet from './IllustInsertSheet';
import ShareNoteSheet from './ShareNoteSheet';

import { MermaidExtension, ChartExtension, QAExtension, GeometryExtension, IllustExtension, HtmlAppExtension, HandwritingExtension, MathInlineExtension, MathBlockExtension } from '@/lib/extensions';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableCell } from '@tiptap/extension-table-cell';
import { InMemoSearchExtension, searchPluginKey } from '@/lib/inMemoSearch';
import { ZoomableTableView } from '@/lib/tableView';
import { TableFormulaExtension, cellRefAt, canSortTable, insertTableFormula, sortTableByColumn, changeTableStructure, type SheetFn } from '@/lib/tableFormula';
import { TEXT_COLORS, HIGHLIGHT_COLORS } from '@/lib/memoColors';
import { NoteLinkExtension } from '@/lib/noteLinkExtension';
import { noteHtmlToText } from '@/lib/noteText';
import { NOTE_HTML_EVENT, QA_CHECK_EVENT, QA_APPEND_EVENT, type NoteHtmlDetail, type QaCheckDetail, type QaAppendDetail } from '@/lib/noteQuiz';
import { getEffectiveApiKey } from '@/lib/appLang';
import { useT, translate } from '@/lib/i18n';

const lowlight = createLowlight(common);

class EditorErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Editor render error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '24px', color: '#ef4444', fontSize: '0.9rem' }}>
          {translate('このメモの表示中にエラーが発生しました。')}
          <button
            style={{ marginLeft: '12px', textDecoration: 'underline', background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}
            onClick={() => this.setState({ hasError: false })}
          >
            {translate('再試行')}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const CustomTaskItem = TaskItem.extend({
  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }) => {
      const listItem = document.createElement('li');
      const checkboxWrapper = document.createElement('label');
      const checkboxStyler = document.createElement('span');
      const checkbox = document.createElement('input');
      const content = document.createElement('div');

      checkboxWrapper.appendChild(checkbox);
      checkboxWrapper.appendChild(checkboxStyler);
      listItem.appendChild(checkboxWrapper);
      listItem.appendChild(content);

      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        listItem.setAttribute(key, value as string);
      });

      checkbox.type = 'checkbox';
      checkbox.checked = node.attrs.checked;

      checkbox.addEventListener('change', () => {
        if (typeof getPos === 'function') {
          const pos = getPos();
          if (typeof pos === 'number') {
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {
              checked: checkbox.checked,
            }));
          }
        }
      });

      return {
        dom: listItem,
        contentDOM: content,
        update: updatedNode => {
          if (updatedNode.type !== this.type) return false;
          checkbox.checked = updatedNode.attrs.checked;
          return true;
        },
      };
    };
  },
});

interface NoteEditorProps {
  noteId: number;
  onClose?: () => void;
  onSelectNote?: (id: number) => void;
  // When true, render constrained to the parent (no position:fixed
  // on container/header). Used by the sketch tab's split panel so the
  // editor doesn't escape its pane.
  embedded?: boolean;
}

export default function NoteEditor({ noteId, onClose, onSelectNote, embedded = false }: NoteEditorProps) {
  const t = useT();
  const [note, setNote] = useState<Note | null>(null);
  const [hwDoc, setHwDoc] = useState<HandwritingDoc>(EMPTY_HANDWRITING);
  const [isEditMode, setIsEditMode] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [isMobileView, setIsMobileView] = useState(false);
  const [isTitleFocused, setIsTitleFocused] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [moreMenuTop, setMoreMenuTop] = useState(64);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCurrentIndex, setSearchCurrentIndex] = useState(-1);
  const [searchMatchCount, setSearchMatchCount] = useState(0);
  const [showInsertMenu, setShowInsertMenu] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showCalcMenu, setShowCalcMenu] = useState(false);
  const [showMdHelp, setShowMdHelp] = useState(false);
  const [showIllustSheet, setShowIllustSheet] = useState(false);
  const [showShare, setShowShare] = useState(false);
  // The selection at the moment the color sheet opens. Opening the sheet
  // moves DOM focus to a toolbar button outside the editor, and by the time
  // a swatch is tapped, ProseMirror's selection has been observed to drift
  // back to a stale collapsed position (a focus/selectionchange race with
  // the portal-rendered sheet) — so each swatch explicitly restores this
  // saved range before applying its color instead of trusting whatever
  // editor.state.selection happens to be at click time.
  const colorSelectionRef = useRef<{ from: number; to: number } | null>(null);
const searchInputRef = useRef<HTMLInputElement>(null);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // true で初期化: エディタ作成直後の onUpdate による空コンテンツ保存を防ぐ
  const isLoadingContentRef = useRef(true);
  const noteIdRef = useRef(noteId);
  noteIdRef.current = noteId;
  // 本文の同期まわり。syncedContentRef は「DB にあるとこの端末が知っている本文」
  // （読み込み・保存のたびに更新）で、他の端末の編集が届いたときの 3-way マージの
  // 基準になる。absorbRemoteRef はそのマージ処理（下の useEffect で設定）。
  const syncedContentRef = useRef('');
  const absorbRemoteRef = useRef<(theirs: string) => void>(() => {});
  const titleFocusedRef = useRef(false);
  // 本文を保存する。DB の本文が、この端末が最後に知っている本文から変わっていたら
  // （= 他の端末の編集が届いた直後）上書きせず、マージ処理に回す。
  const persistContent = async (id: number, content: string) => {
    let theirs: string | null = null;
    await db.transaction('rw', db.notes, async () => {
      const cur = await db.notes.get(id);
      if (cur && cur.type !== 'handwriting' && cur.content !== syncedContentRef.current && cur.content !== content) {
        theirs = cur.content;
        return;
      }
      syncedContentRef.current = content;
      await db.notes.update(id, { content, updatedAt: Date.now() });
    });
    if (theirs !== null && noteIdRef.current === id) absorbRemoteRef.current(theirs);
  };
  const headerRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrollerInnerRef = useRef<HTMLDivElement>(null);

  // フォルダ一覧（移動機能用）
  const folders = useLiveQuery(() => db.folders.toArray());
  // 全メモ一覧（リンク挿入用）
  const allNotes = useLiveQuery(() =>
    db.notes.filter(n => !n.deletedAt && n.id !== noteId).toArray()
  , [noteId]);

  const editor = useEditor({
    extensions: [
      // link:false — the explicit Link extension below stays the only one;
      // StarterKit v3 started bundling its own copy, which logged a
      // "Duplicate extension names found: ['link']" warning on every mount.
      StarterKit.configure({ codeBlock: false, link: false }),
      CodeBlockLowlight.configure({ lowlight }).extend({
        addAttributes() {
          return {
            ...this.parent?.(),
            theme: {
              default: 'dark',
              parseHTML: (element: HTMLElement) => element.getAttribute('data-theme') || 'dark',
              renderHTML: (attributes: Record<string, string>) => ({
                'data-theme': attributes.theme || 'dark',
              }),
            },
          };
        },
        addNodeView() {
          return ReactNodeViewRenderer(CodeBlockComponent);
        },
      }),
      MermaidExtension,
      ChartExtension,
      QAExtension,
      GeometryExtension,
      IllustExtension,
      HtmlAppExtension,
      HandwritingExtension,
      MathInlineExtension,
      MathBlockExtension,
      // 表は横スクロールする枠の中に出し、ピンチで表だけを拡大縮小する（lib/tableView.ts）
      Table.extend({
        addNodeView() {
          return ({ node }) => new ZoomableTableView(node, this.options.cellMinWidth);
        },
      }).configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      TableFormulaExtension,
      TaskList,
      CustomTaskItem.configure({ nested: true }),
      ResizableImageExtension,
      Link,
      MarkdownTextStyle,
      Color,
      MarkdownHighlight,
      Placeholder.configure({ placeholder: t('アイデアを書き留めましょう...') }),
      InMemoSearchExtension,
      NoteLinkExtension,
    ],
    content: '',
    immediatelyRender: false,
    editorProps: {
      // Give ProseMirror's native scroll-into-view a little breathing room so
      // the caret doesn't hug the exact edge (which read as jitter on mobile).
      scrollMargin: 24,
      scrollThreshold: 24,
    },
    onUpdate: ({ editor }) => {
      if (noteIdRef.current && !isLoadingContentRef.current) {
        const currentNoteId = noteIdRef.current;
        const content = editor.getHTML();
        setIsSaving(true);
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = setTimeout(async () => {
          saveTimeoutRef.current = null;
          try {
            await persistContent(currentNoteId, content);
          } finally {
            setIsSaving(false);
          }
        }, 800);
      }
    },
  });

  // What the toolbars show (active marks, "in a table", undo availability).
  // TipTap v3 doesn't re-render this component on every transaction, so reading
  // editor.isActive() in render alone left the table buttons showing after the
  // caret had left the table (and missing after it entered one).
  const ui = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return null;
      const item = e.isActive('taskItem') ? 'taskItem' : 'listItem';
      return {
        inTable: e.isActive('table'),
        cellRef: cellRefAt(e.state)?.ref ?? '',
        canSort: canSortTable(e.state),
        h2: e.isActive('heading', { level: 2 }),
        bold: e.isActive('bold'),
        bullet: e.isActive('bulletList'),
        ordered: e.isActive('orderedList'),
        task: e.isActive('taskList'),
        listItem: item as 'taskItem' | 'listItem',
        canLift: e.can().liftListItem(item),
        canSink: e.can().sinkListItem(item),
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
      };
    },
  });

  useEffect(() => {
    setIsMobileView(window.innerWidth <= 768);
  }, []);


  // QAチェックボックス切替時に即時保存（debounceを待たずに保存）
  useEffect(() => {
    const handler = () => {
      if (!editor || !noteIdRef.current) return;
      const noteId = noteIdRef.current;
      setTimeout(() => {
        if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
        void persistContent(noteId, editor.getHTML());
      }, 0);
    };
    // HTML ブロックの記録（HtmlAppComponent）。操作していなくても飛んでくるので、
    // 別のメモを読み込んでいる最中に前のメモの本文を保存しないようにする。
    const onAppSaved = () => {
      const id = noteIdRef.current;
      if (!editor || !id || isLoadingContentRef.current) return;
      if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
      void persistContent(id, editor.getHTML()).finally(() => setIsSaving(false));
    };
    window.addEventListener('qa-checkbox-toggled', handler);
    window.addEventListener('html-app-saved', onAppSaved);
    return () => {
      window.removeEventListener('qa-checkbox-toggled', handler);
      window.removeEventListener('html-app-saved', onAppSaved);
    };
  }, [editor]);

  // sikun の「問題」モードとの橋渡し。開いているメモはエディタが内容を持って
  // いるので、読み取り・チェック・問題の追加はここで直接エディタに反映する
  // （DBだけ書き換えると次の自動保存で上書きされてしまう）。
  useEffect(() => {
    if (!editor) return;
    const isMine = (id: number) =>
      noteIdRef.current === id && !isLoadingContentRef.current && !editor.isDestroyed;
    const saveNow = () => {
      const id = noteIdRef.current;
      if (!id) return;
      if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
      setIsSaving(true);
      void persistContent(id, editor.getHTML()).finally(() => setIsSaving(false));
    };
    const qaNodes = () => {
      const found: { pos: number; node: import('@tiptap/pm/model').Node }[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'qa') { found.push({ pos, node }); return false; }
        return true;
      });
      return found;
    };
    const onHtml = (e: Event) => {
      const d = (e as CustomEvent<NoteHtmlDetail>).detail;
      if (isMine(d.noteId)) d.html = editor.getHTML();
    };
    const onCheck = (e: Event) => {
      const d = (e as CustomEvent<QaCheckDetail>).detail;
      if (!isMine(d.noteId)) return;
      const target = qaNodes()[d.block];
      const pairs = target && Array.isArray(target.node.attrs.pairs) ? target.node.attrs.pairs as { q: string; checked?: boolean }[] : null;
      if (!target || !pairs || pairs[d.index]?.q !== d.q) { d.handled = false; return; }
      const next = pairs.map((p, i) => (i === d.index ? { ...p, checked: d.checked, checkedAt: Date.now() } : p));
      editor.view.dispatch(editor.state.tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, pairs: next }));
      saveNow();
      d.handled = true;
    };
    const onAppend = (e: Event) => {
      const d = (e as CustomEvent<QaAppendDetail>).detail;
      if (!isMine(d.noteId)) return;
      const block = qaNodes().length;
      const node = editor.schema.nodes.qa.create({ kind: 'qa', pairs: [d.pair] });
      editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, node));
      saveNow();
      d.handled = true;
      d.block = block;
      d.index = 0;
    };
    window.addEventListener(NOTE_HTML_EVENT, onHtml);
    window.addEventListener(QA_CHECK_EVENT, onCheck);
    window.addEventListener(QA_APPEND_EVENT, onAppend);
    return () => {
      window.removeEventListener(NOTE_HTML_EVENT, onHtml);
      window.removeEventListener(QA_CHECK_EVENT, onCheck);
      window.removeEventListener(QA_APPEND_EVENT, onAppend);
    };
  }, [editor]);

  // 他の端末の編集を、開いているエディタに取り込む。
  // エディタは開いた時点の本文を持ち続けるので、以前は他の端末で書いた本文や ✓ が
  // 見えず、次の保存で古い本文のまま上書きしていた。DB の本文が変わったら
  // 「最後に同期した本文 / 画面の本文 / 届いた本文」で 3-way マージする
  // （lib/noteMerge.ts）。この端末で何も書いていなければ届いた本文がそのまま入り、
  // 入力中でも別のブロックの変更は両方残る。カーソル位置は保つ。
  useEffect(() => {
    if (!editor) return;
    const toBlocks = (html: string): JsonNode[] => {
      const dom = new window.DOMParser().parseFromString(html || '', 'text/html');
      return (PMDOMParser.fromSchema(editor.schema).parse(dom.body).toJSON().content ?? []) as JsonNode[];
    };
    // Mid-IME (Japanese input): replacing the document now would throw away the
    // text still being composed, so hold the update until composition ends.
    let heldTheirs: string | null = null;
    const onCompositionEnd = () => {
      if (heldTheirs === null) return;
      window.setTimeout(() => {
        const h = heldTheirs;
        heldTheirs = null;
        if (h !== null) absorb(h);
      }, 60);
    };
    const absorb = (theirsHtml: string) => {
      const id = noteIdRef.current;
      if (!id || editor.isDestroyed || isLoadingContentRef.current) return;
      if (theirsHtml === syncedContentRef.current) return;     // our own save / nothing new
      if (editor.view.composing) { heldTheirs = theirsHtml; return; }
      const mineHtml = editor.getHTML();
      if (theirsHtml === mineHtml) { syncedContentRef.current = theirsHtml; return; }

      let merged: JsonNode[];
      let mineIndex: number[];
      const mineBlocks = (editor.getJSON().content ?? []) as JsonNode[];
      let theirsBlocks: JsonNode[];
      try {
        theirsBlocks = toBlocks(theirsHtml);
        ({ blocks: merged, mineIndex } = mergeBlocks(
          toBlocks(syncedContentRef.current),
          mineBlocks,
          theirsBlocks,
        ));
      } catch (e) {
        console.error('note merge failed', e);
        return;
      }
      const mergedKey = JSON.stringify(merged);
      // Same document, only written differently (another device / app version
      // serialises HTML a little differently): adopt it as the synced body and
      // do NOT save it back. Re-saving gave it a newer timestamp, and that copy
      // then came back and overwrote what was typed here in the meantime.
      if (mergedKey === JSON.stringify(theirsBlocks) && mergedKey === JSON.stringify(mineBlocks)) {
        syncedContentRef.current = theirsHtml;
        return;
      }

      // The pending debounced save holds pre-merge text — the merged body
      // (which includes it) is saved below instead.
      if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
      // Only touch the editor when the merge actually changed what is on screen
      // (leaves the caret and any in-progress typing alone otherwise).
      if (mergedKey !== JSON.stringify(mineBlocks)) {
        // Where the caret is: top-level block + offset inside it.
        const hadFocus = editor.isFocused;
        const { from } = editor.state.selection;
        let caretBlock = -1, caretInner = 0;
        editor.state.doc.forEach((node, offset, index) => {
          if (caretBlock < 0 && from >= offset && from <= offset + node.nodeSize) { caretBlock = index; caretInner = from - offset; }
        });

        editor.chain()
          .command(({ tr }) => { tr.setMeta('addToHistory', false); return true; })
          .setContent({ type: 'doc', content: merged }, { emitUpdate: false })
          .run();

        if (hadFocus && caretBlock >= 0 && mineIndex[caretBlock] >= 0) {
          let pos = -1;
          editor.state.doc.forEach((node, offset, index) => {
            if (index === mineIndex[caretBlock]) pos = offset + Math.min(caretInner, node.nodeSize - 1);
          });
          if (pos >= 0) { try { editor.commands.setTextSelection(pos); } catch { /* keep default */ } }
        }
      }

      syncedContentRef.current = theirsHtml;
      const mergedHtml = editor.getHTML();
      if (mergedKey !== JSON.stringify(theirsBlocks)) {
        // Local edits were kept on top of theirs → save the combined body.
        setIsSaving(true);
        void persistContent(id, mergedHtml).finally(() => setIsSaving(false));
      } else {
        setIsSaving(false);
      }
    };
    absorbRemoteRef.current = absorb;
    const editorDom = editor.view.dom;
    editorDom.addEventListener('compositionend', onCompositionEnd);

    const sub = liveQuery(() => db.notes.get(noteId)).subscribe(rec => {
      if (!rec || noteIdRef.current !== noteId || isLoadingContentRef.current) return;
      // Title / folder changed on another device (don't fight the title field while typing).
      setNote(prev => {
        if (!prev || prev.id !== rec.id) return prev;
        const title = titleFocusedRef.current ? prev.title : rec.title;
        if (title === prev.title && rec.folderId === prev.folderId && rec.shareId === prev.shareId) return prev;
        return { ...prev, title, folderId: rec.folderId, shareId: rec.shareId };
      });
      if (rec.type === 'handwriting') {
        if (!saveTimeoutRef.current && rec.content !== syncedContentRef.current) {
          syncedContentRef.current = rec.content;
          setHwDoc(parseHandwriting(rec.content));
        }
        return;
      }
      // Deleted (here or on another device): a tombstone carries no body, so
      // don't pull its empty content into the open editor.
      if (rec.deletedAt) return;
      absorb(rec.content || '');
    });
    return () => {
      sub.unsubscribe();
      absorbRemoteRef.current = () => {};
      editorDom.removeEventListener('compositionend', onCompositionEnd);
    };
  }, [editor, noteId]);

  // 編集モード↔閲覧モード切替でエディタのeditableを制御
  // setEditable(true)するとTipTapがcontenteditable要素にフォーカスしてiOSキーボードが出るため
  // requestAnimationFrameでblurして自動表示を防ぐ
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(isEditMode);
    if (isEditMode) {
      requestAnimationFrame(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      });
    }
  }, [editor, isEditMode]);

  // [[note]] リンクのクリックでメモを開く
  useEffect(() => {
    if (!editor || !onSelectNote) return;
    const dom = editor.view.dom;
    const handleClick = async (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest('[data-note-link]') as HTMLElement | null;
      if (!target) return;
      e.preventDefault();
      const title = target.getAttribute('data-note-title') || '';
      const rawId = target.getAttribute('data-note-id');
      if (rawId) {
        const id = parseInt(rawId);
        if (!isNaN(id)) { onSelectNote(id); return; }
      }
      if (title) {
        const { db } = await import('@/lib/db');
        const note = await db.notes
          .filter(n => !n.deletedAt && (n.title || '').toLowerCase() === title.toLowerCase())
          .first();
        if (note?.id) onSelectNote(note.id);
      }
    };
    dom.addEventListener('click', handleClick);
    return () => dom.removeEventListener('click', handleClick);
  }, [editor, onSelectNote]);

  // チェックボックスタップ時のキーボード抑制（iOS対応）
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    let pendingCheckbox = false;

    const onTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' && target.getAttribute('type') === 'checkbox') {
        e.preventDefault();
        pendingCheckbox = true;
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!pendingCheckbox) return;
      pendingCheckbox = false;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' && target.getAttribute('type') === 'checkbox') {
        e.preventDefault();
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      }
    };

    dom.addEventListener('touchstart', onTouchStart, { passive: false });
    dom.addEventListener('touchend', onTouchEnd, { passive: false });

    return () => {
      dom.removeEventListener('touchstart', onTouchStart);
      dom.removeEventListener('touchend', onTouchEnd);
    };
  }, [editor]);

  // Keep the format bar right above the on-screen keyboard: fixed elements sit
  // on the layout viewport, so lift the bar by however much of it the
  // keyboard (visual viewport) covers.
  const [keyboardInset, setKeyboardInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!isEditMode || !vv) { setKeyboardInset(0); return; }
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const covered = window.innerHeight - (vv.height + vv.offsetTop);
        setKeyboardInset(covered > 60 ? Math.round(covered) : 0);
      });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      cancelAnimationFrame(raf);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isEditMode]);

  // --- Mobile caret-into-view (minimal) ---
  // Previous impl re-wrote a `transform: translateY(visualViewport.offsetTop)`
  // on the fixed header on every `visualViewport` scroll event (iOS fires those
  // rapidly → the header visibly shook) AND smooth-scrolled the caret on every
  // selectionchange, fighting ProseMirror's own scroll-into-view (→ the caret
  // appeared to lag / mismatch). We now do the minimum: nudge the caret above
  // the keyboard with an INSTANT scroll, only when it's actually hidden, and
  // only on selection changes / keyboard open. No header transform.
  useEffect(() => {
    if (!isMobileView || !editor) return;
    let rafId = 0;

    const bringCaretIntoView = () => {
      if (!isEditMode) return;
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect.height === 0 && rect.top === 0) return; // caret not measurable yet

      const header = headerRef.current;
      const vv = window.visualViewport;
      const safeTop = (header ? header.getBoundingClientRect().bottom : 60) + 8;
      // leave room for the format bar sitting on top of the keyboard (it is
      // taller while the table row is showing, so measure it)
      const bar = document.querySelector('.format-bar');
      const safeBottom = bar
        ? bar.getBoundingClientRect().top - 12
        : (vv ? vv.height : window.innerHeight) - 12 - 56;

      // Instant (not smooth) — smooth animations stack across keystrokes and
      // are the main source of the "jitter".
      if (rect.bottom > safeBottom) {
        scroller.scrollBy({ top: rect.bottom - safeBottom + 24 });
      } else if (rect.top < safeTop) {
        scroller.scrollBy({ top: rect.top - safeTop - 24 });
      }
    };

    const onSelectionChange = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(bringCaretIntoView);
    };
    // On keyboard open/close the layout settles ~after the resize; wait a beat.
    const onVVResize = () => { window.setTimeout(bringCaretIntoView, 120); };

    const vv = window.visualViewport;
    document.addEventListener('selectionchange', onSelectionChange);
    vv?.addEventListener('resize', onVVResize);

    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      vv?.removeEventListener('resize', onVVResize);
      if (rafId) cancelAnimationFrame(rafId);
      // Clear any stale transform a previous build may have left on the header.
      if (headerRef.current) headerRef.current.style.transform = '';
    };
  }, [isMobileView, isEditMode, editor]);

  // ヘッダー高さに合わせて本文コンテナの padding-top を動的に設定（常に固定値を保つ）
  useEffect(() => {
    const header = headerRef.current;
    const inner = scrollerInnerRef.current;
    if (!header || !inner) return;

    const applyPadding = () => {
      const h = header.getBoundingClientRect().height;
      inner.style.paddingTop = `${h + 12}px`;
    };

    applyPadding();
    const observer = new ResizeObserver(applyPadding);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);


  useEffect(() => {
    // ノート切替直後のセーブをブロック（非同期ロード完了まで）
    isLoadingContentRef.current = true;
    let cancelled = false;

    async function loadNote() {
      try {
        const data = await db.notes.get(noteId);
        if (cancelled) return;
        if (data && editor) {
          setNote(data);
          syncedContentRef.current = data.content || '';
          if (data.type === 'handwriting') {
            setHwDoc(parseHandwriting(data.content));
            editor.commands.setContent('');
          } else {
            setHwDoc(EMPTY_HANDWRITING);
            editor.commands.setContent(data.content || '');
          }
          // Prevent iOS keyboard from auto-showing after note load
          requestAnimationFrame(() => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
          });
        }
      } catch (e) {
        console.error('Failed to load note:', e);
      } finally {
        if (!cancelled) {
          isLoadingContentRef.current = false;
        }
      }
    }

    if (editor) {
      loadNote();
    }

    return () => { cancelled = true; };
  }, [noteId, editor]);

  const saveNote = (content: string) => {
    setIsSaving(true);
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(async () => {
      try {
        await db.notes.update(noteId, { content, updatedAt: Date.now() });
      } finally {
        setIsSaving(false);
      }
    }, 800);
  };

  const handleHandwritingChange = (next: HandwritingDoc) => {
    setHwDoc(next);
    setIsSaving(true);
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(async () => {
      try {
        const content = serializeHandwriting(next);
        syncedContentRef.current = content;
        await db.notes.update(noteId, { content, updatedAt: Date.now() });
      } finally {
        setIsSaving(false);
      }
    }, 500);
  };

  const updateTitle = async (title: string) => {
    setNote(prev => prev ? { ...prev, title } : null);
    await db.notes.update(noteId, { title, updatedAt: Date.now() });
  };

  // No confirm(): in some installed-app setups the browser dialog never showed
  // and returned false, so nothing was deleted. Delete now; the toast offers 元に戻す.
  const deleteNote = async () => {
    // Close only when it really was deleted (a failure is shown in the toast).
    if (await confirmAndDeleteNote(noteId, note?.title ?? '')) onClose?.();
  };

  const dispatchSearch = useCallback((query: string, index: number) => {
    if (!editor) return;
    editor.view.dispatch(
      editor.state.tr.setMeta(searchPluginKey, { query, currentIndex: index })
    );
    const state = searchPluginKey.getState(editor.state);
    const count = state?.matches.length ?? 0;
    setSearchMatchCount(count);
    setSearchCurrentIndex(index);
    if (state && state.matches[index]) {
      const { from, to } = state.matches[index];
      editor.commands.setTextSelection({ from, to });
      editor.commands.scrollIntoView();
    }
  }, [editor]);

  const openSearch = () => {
    setShowSearch(true);
    setTimeout(() => searchInputRef.current?.focus(), 50);
  };

  const closeSearch = useCallback(() => {
    setShowSearch(false);
    setSearchQuery('');
    setSearchCurrentIndex(-1);
    setSearchMatchCount(0);
    if (editor) {
      editor.view.dispatch(
        editor.state.tr.setMeta(searchPluginKey, { query: '', currentIndex: -1 })
      );
    }
  }, [editor]);

  const handleSearchChange = (q: string) => {
    setSearchQuery(q);
    dispatchSearch(q, 0);
  };

  const prevMatch = () => {
    const next = searchCurrentIndex <= 0 ? searchMatchCount - 1 : searchCurrentIndex - 1;
    dispatchSearch(searchQuery, next);
  };

  const nextMatch = () => {
    const next = searchCurrentIndex >= searchMatchCount - 1 ? 0 : searchCurrentIndex + 1;
    dispatchSearch(searchQuery, next);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showSearch) closeSearch();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [showSearch, closeSearch]);

  // フォルダ移動
  const moveToFolder = async (folderId: number | undefined) => {
    await db.notes.update(noteId, { folderId, updatedAt: Date.now() });
    setNote(prev => prev ? { ...prev, folderId } : null);
    setShowFolderPicker(false);
  };

  // 図/グラフ挿入: 選択範囲を消さずにキャレットの最後に挿入する
  const insertWithoutFocus = (content: object) => {
    if (!editor) return;
    const wasEditable = editor.isEditable;
    if (!wasEditable) editor.setEditable(true);
    const { to } = editor.state.selection;
    editor.chain().insertContentAt(to, content).run();
    if (!wasEditable) editor.setEditable(false);
  };

  const addNoteAsset = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file || !editor) return;
      const { to } = editor.state.selection;
      const reader = new FileReader();
      reader.onload = async () => {
        const url = reader.result as string;
        editor.chain().insertContentAt(to, { type: 'image', attrs: { src: url, width: '100%' } }).run();
        // 画像挿入後は即座に保存（デバウンスをバイパス）
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
        const content = editor.getHTML();
        try {
          await persistContent(noteId, content);
        } catch (e) {
          console.error('Failed to save image:', e);
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const insertMermaid = () => {
    insertWithoutFocus({
      type: 'mermaid',
      attrs: { content: 'graph TD\n  A[開始] --> B[処理]\n  B --> C[終了]' },
    });
  };

  const insertChart = () => {
    insertWithoutFocus({
      type: 'chart',
      attrs: {
        type: 'bar',
        data: {
          labels: ['項目A', '項目B', '項目C'],
          datasets: [{
            label: 'データ',
            data: [10, 20, 15],
            backgroundColor: ['rgba(255,99,132,0.75)','rgba(54,162,235,0.75)','rgba(255,206,86,0.75)'],
          }],
        },
      },
    });
  };

  const insertQA = () => {
    insertWithoutFocus({
      type: 'qa',
      attrs: { pairs: [] },
    });
  };


  const insertHtmlApp = () => {
    insertWithoutFocus({ type: 'htmlApp', attrs: { appId: newAppId(), code: '', store: {} } });
  };

  const insertGeometry = () => {
    insertWithoutFocus({
      type: 'geometry',
      attrs: {
        code: JSON.stringify({
          title: '幾何の図',
          xRange: [-4, 4],
          yRange: [-3, 3],
          elements: [
            { type: 'vector', from: [0, 0], to: [3, 1], label: 'a', color: '#e84393' },
            { type: 'vector', from: [0, 0], to: [1, 2], label: 'b', color: '#2196f3' },
            { type: 'segment', from: [3, 1], to: [4, 3], color: '#2196f3', dashed: true },
            { type: 'segment', from: [1, 2], to: [4, 3], color: '#e84393', dashed: true },
            { type: 'vector', from: [0, 0], to: [4, 3], label: 'a+b', color: '#4caf50' },
            { type: 'point', x: 0, y: 0, label: 'O', color: '#333' },
          ],
        }, null, 2),
        width: '100%',
      },
    });
  };

  // 表で「次のセルへ」（スマホには Tab が無い）。最後のセルなら行を足して進む。
  const nextCell = () => {
    if (!editor) return;
    if (!editor.chain().focus().goToNextCell().run() && changeTableStructure(editor, 'addRowAfter')) editor.chain().focus().goToNextCell().run();
  };

  const insertTable = () => {
    if (!editor) return;
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  };

  const insertHandwriting = () => {
    insertWithoutFocus({
      type: 'handwriting',
      attrs: { data: JSON.stringify({ strokes: [], width: 1280, height: 900 }) },
    });
  };

  const insertMath = () => {
    // Insert an empty display formula and open it for editing immediately.
    insertWithoutFocus({ type: 'mathBlock', attrs: { latex: 'x^2 + y^2 = r^2' } });
  };

  // Runs a text-color/highlight command against the selection saved when the
  // color sheet opened (see colorSelectionRef), instead of the editor's
  // current selection — see the comment on colorSelectionRef for why.
  const applyColorCommand = (fn: (chain: ChainedCommands) => ChainedCommands) => {
    if (!editor) return;
    const sel = colorSelectionRef.current;
    const base = editor.chain().focus();
    fn(sel ? base.setTextSelection(sel) : base).run();
    setShowColorMenu(false);
  };

  // Snapshot the selection, then open the color sheet. Shared by the toolbar
  // button and the selection bubble menu.
  const openColorSheet = () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    colorSelectionRef.current = { from, to };
    setShowColorMenu(true);
  };






  if (!editor) return null;
  const isHandwriting = note?.type === 'handwriting';

  return (
    <div
      className={`editor-container${embedded ? ' embedded' : ''}`}
      data-edit-mode={isEditMode}
      data-in-table={!!ui?.inTable}
      data-handwriting={isHandwriting}
      style={{ '--kb-inset': `${keyboardInset}px` } as CSSProperties}
    >
      <header className="editor-header" ref={headerRef}>
        <div className="header-bar">
          {/* 左固定: 戻る + 保存状態 */}
          <div className="header-left">
            <button className="btn-tool btn-back" onClick={onClose} title={t('戻る')}>
              <ArrowLeft size={20} />
            </button>
            <div className="status-badge">
              {isSaving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
              <span>{isSaving ? 'Saving' : 'Saved'}</span>
            </div>
          </div>

          {/* 中央〜右: 全てのツールを一つの横スクロールエリアに統合 */}
          <div className="header-main-scroll main-toolbar">
            {isEditMode && !isHandwriting && (
              <>
                <button className="btn-tool" onClick={() => editor.chain().focus().undo().run()} disabled={!ui?.canUndo} title={t('元に戻す')}><Undo size={18} /></button>
                <button className="btn-tool" onClick={() => editor.chain().focus().redo().run()} disabled={!ui?.canRedo} title={t('やり直す')}><Redo size={18} /></button>
              </>
            )}

            {/* 常時表示アクション */}

            <button className="btn-tool" onClick={openSearch} title={t('メモ内検索')}><Search size={18} /></button>
            {/* 共有・フォルダ移動・削除は「…」にまとめ、閲覧中も編集中も使えるようにする
                （以前は閲覧モードだけで、編集中は共有も削除もできなかった） */}
            <button
              className={`btn-tool btn-more${note?.shareId ? ' shared' : ''}${showMoreMenu ? ' open' : ''}`}
              onClick={() => {
                const r = headerRef.current?.getBoundingClientRect();
                setMoreMenuTop(Math.round((r?.bottom ?? 60) + 4));
                setShowMoreMenu(v => !v);
              }}
              title={t('その他の操作')}
              aria-label={t('その他の操作')}
              aria-expanded={showMoreMenu}
            >
              <MoreHorizontal size={20} />
            </button>

            <div className="header-divider" />

            <button
              className={`btn-tool btn-tool-mode ${isEditMode ? 'active' : ''}`}
              onClick={() => setIsEditMode(!isEditMode)}
              title={isEditMode ? t('閲覧モードへ') : t('編集モードへ')}
            >
              {isEditMode ? (
                <div className="mode-active-indicator">
                  <Check size={20} strokeWidth={3} />
                </div>
              ) : (
                <Pencil size={18} />
              )}
            </button>
          </div>
        </div>

        {showSearch && (
          <div className="in-memo-searchbar">
            <Search size={16} className="search-bar-icon" />
            <input
              ref={searchInputRef}
              type="text"
              className="search-bar-input"
              value={searchQuery}
              onChange={e => handleSearchChange(e.target.value)}
              placeholder={t('メモ内を検索...')}
            />
            <span className="search-bar-count">
              {searchMatchCount > 0 ? `${searchCurrentIndex + 1} / ${searchMatchCount}` : t('0件')}
            </span>
            <button className="btn-tool" onClick={prevMatch} disabled={searchMatchCount === 0} title={t('前へ')}>
              <ChevronUp size={16} />
            </button>
            <button className="btn-tool" onClick={nextMatch} disabled={searchMatchCount === 0} title={t('次へ')}>
              <ChevronDown size={16} />
            </button>
            <button className="btn-tool" onClick={closeSearch} title={t('閉じる')}>
              <X size={16} />
            </button>
          </div>
        )}
      </header>

      {/* 書式バー: 編集中は画面下（スマホではキーボードのすぐ上）に固定。
          よく使う書式を1タップで押せるようにする。 */}
      {isEditMode && !isHandwriting && typeof document !== 'undefined' && createPortal(
        <div className="format-bar" style={{ bottom: keyboardInset }} role="toolbar" aria-label={t('書式')}>
          {/* 表の中にカーソルがある間だけ、キーボードのすぐ上に表の操作を出す。
              onMouseDown の preventDefault でエディタのフォーカス（＝キーボード）を保つ。 */}
          {ui?.inTable && showCalcMenu && (
            <div className="tb-calc" role="menu" aria-label={t('計算')}>
              <div className="tb-calc-row">
                {([['SUM', '合計'], ['AVERAGE', '平均'], ['MAX', '最大'], ['MIN', '最小'], ['COUNT', '個数']] as [SheetFn, string][]).map(([fn, label]) => (
                  <button key={fn} className="tb-calc-btn" onMouseDown={e => e.preventDefault()} onClick={() => { insertTableFormula(editor, fn); setShowCalcMenu(false); }}>
                    <span>{t(label)}</span><small>{fn}</small>
                  </button>
                ))}
              </div>
              <p className="tb-calc-hint">{t('上（なければ左）に並んだ数を計算します。セルに =B2*C2 や =SUM(B2:B5) と書いても計算できます。列は A, B, C…、行は上から 1, 2, 3…')}</p>
            </div>
          )}
          {ui?.inTable && (
            <div className="format-bar-table" role="group" aria-label={t('表')}>
              {ui.cellRef && <span className="tb-ref" aria-label={t('今のセル')}>{ui.cellRef}</span>}
              <button className="tb-btn tb-main" onMouseDown={e => e.preventDefault()} onClick={nextCell}><ArrowRightToLine size={17} /><span>{t('次のセル')}</span></button>
              <button className={`tb-btn${showCalcMenu ? ' on' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => setShowCalcMenu(v => !v)} aria-expanded={showCalcMenu}><Sigma size={17} /><span>{t('計算')}</span></button>
              <button className="tb-btn" disabled={!ui.canSort} onMouseDown={e => e.preventDefault()} onClick={() => sortTableByColumn(editor, 'asc')}><ArrowUpNarrowWide size={17} /><span>{t('昇順')}</span></button>
              <button className="tb-btn" disabled={!ui.canSort} onMouseDown={e => e.preventDefault()} onClick={() => sortTableByColumn(editor, 'desc')}><ArrowDownWideNarrow size={17} /><span>{t('降順')}</span></button>
              <span className="tb-sep" aria-hidden />
              <button className="tb-btn" onMouseDown={e => e.preventDefault()} onClick={() => changeTableStructure(editor, 'addRowAfter')}><BetweenHorizontalEnd size={17} /><span>{t('行を下に追加')}</span></button>
              <button className="tb-btn" onMouseDown={e => e.preventDefault()} onClick={() => changeTableStructure(editor, 'addColumnAfter')}><BetweenVerticalEnd size={17} /><span>{t('列を右に追加')}</span></button>
              <button className="tb-btn" onMouseDown={e => e.preventDefault()} onClick={() => changeTableStructure(editor, 'addRowBefore')}><BetweenHorizontalStart size={17} /><span>{t('行を上に追加')}</span></button>
              <button className="tb-btn" onMouseDown={e => e.preventDefault()} onClick={() => changeTableStructure(editor, 'addColumnBefore')}><BetweenVerticalStart size={17} /><span>{t('列を左に追加')}</span></button>
              <span className="tb-sep" aria-hidden />
              <button className="tb-btn tb-danger" onMouseDown={e => e.preventDefault()} onClick={() => changeTableStructure(editor, 'deleteRow')}><span>{t('行を削除')}</span></button>
              <button className="tb-btn tb-danger" onMouseDown={e => e.preventDefault()} onClick={() => changeTableStructure(editor, 'deleteColumn')}><span>{t('列を削除')}</span></button>
              <button className="tb-btn tb-danger" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().deleteTable().run()}><Trash2 size={16} /><span>{t('表を削除')}</span></button>
            </div>
          )}
          <div className="format-bar-scroll">
            <button className={`fb-btn${ui?.h2 ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} title={t('見出し')} aria-label={t('見出し')}><Heading size={20} /></button>
            <button className={`fb-btn${ui?.bold ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().toggleBold().run()} title={t('太字')} aria-label={t('太字')}><Bold size={20} /></button>
            <button className={`fb-btn${ui?.bullet ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().toggleBulletList().run()} title={t('箇条書き')} aria-label={t('箇条書き')}><List size={20} /></button>
            <button className={`fb-btn${ui?.ordered ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().toggleOrderedList().run()} title={t('番号付きリスト')} aria-label={t('番号付きリスト')}><ListOrdered size={20} /></button>
            <button className={`fb-btn${ui?.task ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().toggleTaskList().run()} title={t('チェックリスト')} aria-label={t('チェックリスト')}><SquareCheck size={20} /></button>
            <button className="fb-btn" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().liftListItem(ui?.listItem ?? 'listItem').run()} disabled={!ui?.canLift} title={t('インデントを戻す')} aria-label={t('インデントを戻す')}><IndentDecrease size={20} /></button>
            <button className="fb-btn" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().sinkListItem(ui?.listItem ?? 'listItem').run()} disabled={!ui?.canSink} title={t('インデント')} aria-label={t('インデント')}><IndentIncrease size={20} /></button>
            <button className={`fb-btn${showColorMenu ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => (showColorMenu ? setShowColorMenu(false) : openColorSheet())} title={t('文字色・マーカー')} aria-label={t('文字色・マーカー')}><Baseline size={20} /></button>
            <button className={`fb-btn${showInsertMenu ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => setShowInsertMenu(p => !p)} title={t('挿入')} aria-label={t('挿入')}><Plus size={20} /></button>
          </div>
        </div>,
        document.body
      )}
                {showColorMenu && typeof document !== 'undefined' && createPortal(
                  <div className="insert-sheet-backdrop" onClick={() => setShowColorMenu(false)}>
                    <div className="insert-sheet" onClick={e => e.stopPropagation()}>
                      <div className="insert-sheet-handle" />
                      <div className="insert-sheet-title">{t('色を選ぶ')}</div>
                      <div className="color-sheet-section">
                        <div className="color-sheet-label"><Baseline size={14} />{t('文字の色')}</div>
                        <div className="color-sheet-row">
                          <button
                            className="color-swatch color-swatch-reset"
                            onMouseDown={e => e.preventDefault()}
                            onClick={() => applyColorCommand(chain => chain.unsetColor())}
                            title={t('リセット')}
                          >
                            <X size={16} />
                          </button>
                          {TEXT_COLORS.map(c => (
                            <button
                              key={c.name}
                              className={`color-swatch ${editor.isActive('textStyle', { color: c.value }) ? 'active' : ''}`}
                              style={{ color: c.value }}
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => applyColorCommand(chain => chain.setColor(c.value))}
                              title={t(c.name)}
                            >
                              A
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="color-sheet-section">
                        <div className="color-sheet-label"><Highlighter size={14} />{t('マーカー')}</div>
                        <div className="color-sheet-row">
                          <button
                            className="color-swatch color-swatch-reset"
                            onMouseDown={e => e.preventDefault()}
                            onClick={() => applyColorCommand(chain => chain.unsetHighlight())}
                            title={t('リセット')}
                          >
                            <X size={16} />
                          </button>
                          {HIGHLIGHT_COLORS.map(c => (
                            <button
                              key={c.name}
                              className={`color-swatch ${editor.isActive('highlight', { color: c.value }) ? 'active' : ''}`}
                              style={{ background: c.value }}
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => applyColorCommand(chain => chain.setHighlight({ color: c.value }))}
                              title={t(c.name)}
                            >
                              A
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>,
                  document.body
                )}
                {showInsertMenu && typeof document !== 'undefined' && createPortal(
                  <div className="insert-sheet-backdrop" onClick={() => setShowInsertMenu(false)}>
                    <div className="insert-sheet" onClick={e => e.stopPropagation()}>
                      <div className="insert-sheet-handle" />
                      <div className="insert-sheet-title">{t('挿入')}</div>
                      <div className="insert-sheet-grid">
                        <button className="insert-sheet-item" onClick={() => { addNoteAsset(); setShowInsertMenu(false); }}><ImageIcon size={22} /><span>{t('画像')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertMermaid(); setShowInsertMenu(false); }}><GitBranch size={22} /><span>{t('図解')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertChart(); setShowInsertMenu(false); }}><BarChart3 size={22} /><span>{t('グラフ')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertQA(); setShowInsertMenu(false); }}><BookOpen size={22} /><span>Q&A</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertGeometry(); setShowInsertMenu(false); }}><Compass size={22} /><span>{t('幾何')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { setShowInsertMenu(false); setShowIllustSheet(true); }}><Network size={22} /><span>{t('イラスト図解')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertTable(); setShowInsertMenu(false); }}><Table2 size={22} /><span>{t('表')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertMath(); setShowInsertMenu(false); }}><span className="insert-math-glyph" aria-hidden>√x</span><span>{t('数式')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertHandwriting(); setShowInsertMenu(false); }}><Pencil size={22} /><span>{t('手書き')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { editor.chain().focus().toggleCodeBlock().run(); setShowInsertMenu(false); }}><Binary size={22} /><span>{t('コード')}</span></button>
                        <button className="insert-sheet-item" onClick={() => { insertHtmlApp(); setShowInsertMenu(false); }}><AppWindow size={22} /><span>HTML</span></button>
                        <button className="insert-sheet-item" onClick={() => { setShowInsertMenu(false); setShowMdHelp(true); }}><HelpCircle size={22} /><span>{t('記法ヘルプ')}</span></button>
                      </div>
                    </div>
                  </div>,
                  document.body
                )}
                {showMoreMenu && typeof document !== 'undefined' && createPortal(
                  <>
                    <div className="note-more-backdrop" onClick={() => setShowMoreMenu(false)} />
                    <div className="note-more-menu" style={{ top: moreMenuTop }} role="menu">
                      {!isHandwriting && (
                        <button className="note-more-item" onClick={() => { setShowMoreMenu(false); setShowShare(true); }}>
                          <Users size={17} />{note?.shareId ? t('共有中（リンクを表示）') : t('共有')}
                        </button>
                      )}
                      <button className="note-more-item" onClick={() => { setShowMoreMenu(false); setShowFolderPicker(true); }}>
                        <FolderInput size={17} />{t('フォルダ移動')}
                      </button>
                      <button className="note-more-item danger" onClick={() => { setShowMoreMenu(false); void deleteNote(); }}>
                        <Trash2 size={17} />{t('削除')}
                      </button>
                    </div>
                  </>,
                  document.body
                )}
                {showShare && note?.id != null && typeof document !== 'undefined' && createPortal(
                  <ShareNoteSheet noteId={note.id} shareId={note.shareId || undefined} title={note.title} onClose={() => setShowShare(false)} />,
                  document.body
                )}
                {showIllustSheet && typeof document !== 'undefined' && createPortal(
                  <IllustInsertSheet
                    onClose={() => setShowIllustSheet(false)}
                    onInsert={(code) => { insertWithoutFocus({ type: 'illust', attrs: { code } }); setShowIllustSheet(false); }}
                  />,
                  document.body
                )}
                {showMdHelp && typeof document !== 'undefined' && createPortal(
                  <div className="insert-sheet-backdrop" onClick={() => setShowMdHelp(false)}>
                    <div className="insert-sheet md-help-sheet" onClick={e => e.stopPropagation()}>
                      <div className="insert-sheet-handle" />
                      <div className="insert-sheet-title">{t('Markdown記法ヘルプ')}</div>
                      <p className="md-help-intro">{t('入力するとその場で自動的に書式に変わります')}</p>
                      <div className="md-help-list">
                        <div className="md-help-row"><code>#</code><span>{t('見出し（#の数で大きさが変わる）')}</span></div>
                        <div className="md-help-row"><code>**{t('太字')}**</code><span>{t('太字')}</span></div>
                        <div className="md-help-row"><code>*{t('斜体')}*</code><span>{t('斜体')}</span></div>
                        <div className="md-help-row"><code>~~{t('取り消し線')}~~</code><span>{t('取り消し線')}</span></div>
                        <div className="md-help-row"><code>{'- '}</code><span>{t('箇条書き')}</span></div>
                        <div className="md-help-row"><code>{'1. '}</code><span>{t('番号付きリスト')}</span></div>
                        <div className="md-help-row"><code>{'[] '}</code><span>{t('チェックリスト')}</span></div>
                        <div className="md-help-row"><code>{'> '}</code><span>{t('引用')}</span></div>
                        <div className="md-help-row"><code>---</code><span>{t('区切り線')}</span></div>
                        <div className="md-help-row"><code>`code`</code><span>{t('インラインコード')}</span></div>
                        <div className="md-help-row"><code>```</code><span>{t('コードブロック')}</span></div>
                        <div className="md-help-row"><code>$x$</code><span>{t('数式（インライン）')}</span></div>
                        <div className="md-help-row"><code>$$x$$</code><span>{t('数式（ブロック表示）')}</span></div>
                        <div className="md-help-row"><code>=={t('文字')}==</code><span>{t('マーカー')}（{t('黄')}）</span></div>
                        <div className="md-help-row"><code>=={'{'}green{'}'}{t('文字')}==</code><span>{t('マーカー（色指定: green/blue/pink/purple）')}</span></div>
                        <div className="md-help-row"><code>{'{'}red:{t('文字')}{'}'}</code><span>{t('文字色（red/orange/green/blue/purple）')}</span></div>
                      </div>
                    </div>
                  </div>,
                  document.body
                )}

      <div className="editor-content-wrapper" ref={scrollerRef}>
        <div className="editor-scroller" ref={scrollerInnerRef}>
            <input
              type="text"
              className="content-title-input"
              value={note?.title || ''}
              onChange={(e) => updateTitle(e.target.value)}
              onFocus={() => { titleFocusedRef.current = true; }}
              onBlur={() => { titleFocusedRef.current = false; }}
              placeholder={t('タイトル...')}
              readOnly={!isEditMode}
              tabIndex={isEditMode ? 0 : -1}
            />
            {isHandwriting ? (
              <div className="handwriting-host">
                <HandwritingCanvas
                  value={hwDoc}
                  onChange={handleHandwritingChange}
                  readOnly={!isEditMode}
                />
              </div>
            ) : (
              <EditorErrorBoundary>
                {editor && (
                  <BubbleMenu
                    editor={editor}
                    pluginKey="formatBubble"
                    options={{ placement: 'top', offset: 10 }}
                    shouldShow={({ editor: ed, state }) =>
                      ed.isEditable && !state.selection.empty && !('node' in state.selection)
                    }
                  >
                    <div className="fmt-bubble">
                      <button
                        className={`fmt-btn${editor.isActive('bold') ? ' active' : ''}`}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => editor.chain().focus().toggleBold().run()}
                        title={t('太字')}
                      ><Bold size={16} /></button>
                      <button
                        className={`fmt-btn${editor.isActive('italic') ? ' active' : ''}`}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => editor.chain().focus().toggleItalic().run()}
                        title={t('斜体')}
                      ><Italic size={16} /></button>
                      <button
                        className={`fmt-btn${editor.isActive('underline') ? ' active' : ''}`}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => editor.chain().focus().toggleUnderline().run()}
                        title={t('下線')}
                      ><UnderlineIcon size={16} /></button>
                      <button
                        className={`fmt-btn${editor.isActive('strike') ? ' active' : ''}`}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => editor.chain().focus().toggleStrike().run()}
                        title={t('取り消し線')}
                      ><Strikethrough size={16} /></button>
                      <span className="fmt-sep" />
                      <button
                        className={`fmt-btn${editor.isActive('highlight') ? ' active' : ''}`}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => editor.chain().focus().toggleHighlight({ color: HIGHLIGHT_COLORS[0].value }).run()}
                        title={t('マーカー')}
                      ><Highlighter size={16} /></button>
                      <button
                        className="fmt-btn"
                        onMouseDown={e => e.preventDefault()}
                        onClick={openColorSheet}
                        title={t('文字色・マーカー')}
                      ><Baseline size={16} /></button>
                    </div>
                  </BubbleMenu>
                )}
                <EditorContent editor={editor} />
              </EditorErrorBoundary>
            )}
        </div>
      </div>


      {/* フォルダ移動ピッカー */}
      {showFolderPicker && (
        <div className="folder-picker-overlay" onClick={() => setShowFolderPicker(false)}>
          <div className="folder-picker-sheet" onClick={e => e.stopPropagation()}>
            <div className="folder-picker-header">
              <span>{t('フォルダに移動')}</span>
              <button onClick={() => setShowFolderPicker(false)}><X size={18} /></button>
            </div>
            <div className="folder-picker-list">
              <button
                className={`folder-picker-item ${!note?.folderId ? 'fp-selected' : ''}`}
                onClick={() => moveToFolder(undefined)}
              >
                <div className="fp-dot" style={{ background: '#ccc' }} />
                <span>{t('フォルダなし')}</span>
                {!note?.folderId && <Check size={15} className="fp-check" />}
              </button>
              {folders?.map(folder => (
                <button
                  key={folder.id}
                  className={`folder-picker-item ${note?.folderId === folder.id ? 'fp-selected' : ''}`}
                  onClick={() => moveToFolder(folder.id!)}
                >
                  <div className="fp-dot" style={{ background: `var(${folder.color || '--folder-pink'})` }} />
                  <span>{folder.name}</span>
                  {note?.folderId === folder.id && <Check size={15} className="fp-check" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <style jsx global>{`
        /* ===== Selection format bubble ===== */
        .fmt-bubble {
          display: flex;
          align-items: center;
          gap: 2px;
          padding: 4px;
          background: color-mix(in srgb, var(--background) 88%, transparent);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          border: 1px solid var(--border);
          border-radius: 12px;
          box-shadow: 0 6px 24px rgba(0,0,0,0.14);
          animation: fmtBubblePop 0.16s cubic-bezier(0.2, 1.4, 0.4, 1);
        }
        @keyframes fmtBubblePop {
          from { opacity: 0; transform: translateY(4px) scale(0.92); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .fmt-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          border: none;
          border-radius: 8px;
          background: transparent;
          color: var(--foreground);
          cursor: pointer;
          transition: background 0.12s, color 0.12s;
        }
        .fmt-btn:hover { background: color-mix(in srgb, var(--primary) 10%, transparent); }
        .fmt-btn.active { background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--primary); }
        .fmt-sep { width: 1px; height: 18px; background: var(--border); margin: 0 3px; }

        /* ===== Search Highlight Decorations ===== */
        .search-highlight {
          background: rgba(255, 193, 7, 0.35);
          border-radius: 2px;
        }
        .search-highlight.current {
          background: rgba(255, 140, 0, 0.65);
          border-radius: 2px;
        }
        /* ===== Handwriting host ===== */
        .handwriting-host {
          padding: 8px 0 24px;
        }
        /* ===== Editor Container ===== */
        .editor-container {
          flex: 1;
          display: flex;
          flex-direction: column;
          height: 100vh;
          height: 100dvh;
          background: var(--background);
          border-radius: var(--radius) 0 0 var(--radius);
          box-shadow: -4px 0 20px rgba(0,0,0,0.05);
          overflow: hidden; /* 子要素でスクロールさせるため */
          transition: background 0.3s;
          position: relative;
        }

        @media (max-width: 768px) {
          .editor-container {
            border-radius: 0;
            position: fixed;
            top: 0; left: 0;
            width: 100%;
            height: 100vh;
            height: 100dvh;
            z-index: 1001;
          }
        }

        /* 横画面: サイドバーと並べて表示するため fixed を解除 */
        .landscape-mode .editor-container {
          border-radius: 0;
          position: relative;
          width: auto;
          z-index: auto;
        }

        /* モバイル横画面でメモを開いた時: サイドバーを非表示にして全画面表示 */
        .mobile-landscape-note .editor-container {
          border-radius: 0;
          position: fixed;
          top: 0; left: 0;
          width: 100%;
          height: 100vh;
          height: 100dvh;
          z-index: 1001;
        }

        /* 埋め込みモード（落書きタブの分割パネル等）。
           viewport を覆う position:fixed / 100dvh をすべて打ち消し
           親要素にぴったり収める。後置されているので cascade で勝つ。*/
        .editor-container.embedded {
          position: absolute;
          inset: 0;
          top: 0; left: 0;
          width: 100%;
          height: 100%;
          z-index: auto;
          border-radius: 0;
          box-shadow: none;
        }
        .editor-container.embedded .editor-header {
          position: absolute;
          top: 0; left: 0; right: 0;
          z-index: 1;
        }

        .desktop-sidebar .editor-header {
          left: 280px;
        }

        /* ===== Header System ===== */
        .editor-header {
          position: fixed;
          top: 0; left: 0; right: 0;
          min-height: 60px;
          background: var(--background);
          border-bottom: 1px solid var(--border);
          z-index: 2000;
          display: flex;
          flex-direction: column;
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
        }

        [data-theme='dark'] .editor-header {
          background: rgba(26, 26, 26, 0.9);
        }

        .in-memo-searchbar {
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 6px 12px;
          background: var(--accent);
          border-top: 1px solid var(--border);
          flex-shrink: 0;
        }
        .search-bar-icon {
          color: #999;
          flex-shrink: 0;
        }
        .search-bar-input {
          flex: 1;
          border: none;
          background: transparent;
          font-size: 0.9rem;
          color: var(--foreground);
          outline: none;
          padding: 2px 6px;
          min-width: 0;
        }
        .search-bar-count {
          font-size: 0.75rem;
          color: #888;
          white-space: nowrap;
          min-width: 52px;
          text-align: center;
        }
        .header-bar {
          display: flex;
          align-items: center;
          width: 100%;
          gap: 4px;
          height: 60px;
          padding: 0 8px;
          flex-shrink: 0;
        }

        .header-left {
          display: flex;
          align-items: center;
          flex-shrink: 0;
          gap: 4px;
        }

        .main-toolbar {
          padding-right: 12px;
        }

        .header-main-scroll {
          flex: 1;
          display: flex;
          align-items: center;
          gap: 4px;
          overflow-x: auto;
          scrollbar-width: none;
          -webkit-overflow-scrolling: touch;
        }
        .header-main-scroll::-webkit-scrollbar { display: none; }

        .header-divider {
          width: 1px;
          height: 20px;
          background: var(--border);
          margin: 0 4px;
          flex-shrink: 0;
        }

        .tool-group {
          display: flex;
          align-items: center;
          gap: 2px;
        }

        .mode-active-indicator {
          width: 36px;
          height: 36px;
          background: #ffc107;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          color: white;
          box-shadow: 0 0 10px rgba(255, 193, 7, 0.4);
          animation: pulse 2s infinite;
        }

        @keyframes pulse {
          0% { transform: scale(1); }
          50% { transform: scale(1.05); }
          100% { transform: scale(1); }
        }

        .btn-tool {
          width: 44px;
          height: 44px;
          border-radius: 10px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: transparent;
          color: var(--foreground);
          transition: background 0.15s, color 0.15s;
          flex-shrink: 0;
        }

        .btn-tool:hover {
          background: var(--accent);
        }

        .btn-tool.active {
          background: var(--primary);
          color: white;
        }

        .btn-tool:disabled {
          opacity: 0.3;
          cursor: default;
        }

        .btn-tool.btn-back {
          color: var(--primary);
        }

        .btn-tool.btn-tool-delete {
          color: #ef4444;
        }

        .btn-tool.btn-tool-mode.active {
          background: none;
          padding: 0;
        }

        .status-badge {
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 4px 8px;
          font-size: 0.65rem;
          font-weight: 700;
          color: #888;
          text-transform: uppercase;
          flex-shrink: 0;
        }
        /* 幅の狭いスマホでも右端の編集ボタンまで収める */
        @media (max-width: 400px) {
          .status-badge { padding: 4px; }
          .status-badge span { display: none; }
          .btn-tool { width: 40px; }
          .header-main-scroll { gap: 2px; }
        }

        /* ===== Content Layout Fix ===== */
        .editor-content-wrapper {
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow-y: auto;
          overflow-x: hidden;
          -webkit-overflow-scrolling: touch;
          height: 100%;
          position: relative;
        }

        .editor-scroller {
          min-height: 100%;
          /* 縦並び flex の子なので、既定の flex-shrink:1 だと画面の高さまで縮み、本文が
             はみ出して下の padding が本文の後ろに来なくなる（＝最後の行が画面の一番下に貼りつく） */
          flex-shrink: 0;
          padding: 80px 40px 120px; 
          display: flex;
          flex-direction: column;
        }

        .content-title-input {
          font-size: 1.8rem;
          font-weight: 800;
          border: none;
          background: transparent;
          color: var(--foreground);
          width: 100%;
          margin: 40px auto 20px;
          max-width: 860px;
          padding: 0;
          outline: none;
        }

        .bg-ruled .content-title-input {
            border-bottom: 2px solid var(--primary);
            padding-bottom: 8px;
            margin-top: 56px; 
        }

        @media (max-width: 768px) {
          .editor-scroller { padding: 70px 12px 40px; }
          .content-title-input { font-size: 1.3rem; margin-top: 8px; }
          .editor-content-wrapper { padding: 0; }
        }

        /* ===== 挿入ボトムシート ===== */
        .insert-sheet-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0,0,0,0.4);
          z-index: 9000;
          display: flex;
          align-items: flex-end;
        }
        .insert-sheet {
          width: 100%;
          background: var(--background);
          border-radius: 20px 20px 0 0;
          padding: 12px 20px calc(24px + env(safe-area-inset-bottom));
          animation: sheetSlideUp 0.22s ease;
        }
        @keyframes sheetSlideUp {
          from { transform: translateY(100%); }
          to { transform: translateY(0); }
        }
        .insert-sheet-handle {
          width: 36px; height: 4px;
          background: var(--border);
          border-radius: 2px;
          margin: 0 auto 14px;
        }
        .insert-sheet-title {
          font-size: 0.78rem;
          font-weight: 800;
          letter-spacing: 0.5px;
          text-transform: uppercase;
          color: var(--primary);
          margin-bottom: 16px;
        }
        .insert-sheet-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 10px;
        }
        .insert-sheet-item {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          padding: 14px 8px;
          background: var(--accent);
          border: 1.5px solid var(--border);
          border-radius: 14px;
          cursor: pointer;
          color: var(--foreground);
          font-size: 0.78rem;
          font-weight: 600;
          transition: background 0.14s;
        }
        .insert-sheet-item:hover, .insert-sheet-item:active { background: color-mix(in srgb, var(--primary) 12%, transparent); border-color: var(--primary); color: var(--primary); }
        .insert-math-glyph { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; font-size: 17px; font-weight: 800; font-style: italic; font-family: var(--font-latin, serif); line-height: 1; }

        /* ===== Markdown記法ヘルプシート ===== */
        .md-help-sheet { max-height: 78vh; overflow-y: auto; }
        .md-help-intro { font-size: 0.78rem; color: var(--fg-muted, #888); margin: -8px 0 14px; }
        .md-help-list { display: flex; flex-direction: column; gap: 2px; }
        .md-help-row {
          display: flex; align-items: center; gap: 12px;
          padding: 9px 4px; border-bottom: 1px solid var(--border);
        }
        .md-help-row:last-child { border-bottom: none; }
        .md-help-row code {
          flex: 0 0 auto; min-width: 92px;
          background: var(--accent); border: 1px solid var(--border);
          border-radius: 6px; padding: 3px 8px;
          font-size: 0.78rem; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          color: var(--primary); white-space: pre;
        }
        .md-help-row span { font-size: 0.82rem; color: var(--foreground); }

        /* ===== 文字色・マーカー選択シート ===== */
        .color-sheet-section { margin-bottom: 18px; }
        .color-sheet-section:last-child { margin-bottom: 0; }
        .color-sheet-label { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; font-weight: 700; color: var(--fg-muted); margin-bottom: 10px; }
        .color-sheet-row { display: flex; flex-wrap: wrap; gap: 10px; }
        .color-swatch {
          width: 40px; height: 40px;
          border-radius: 50%;
          border: 1.5px solid var(--border);
          background: var(--accent);
          display: flex; align-items: center; justify-content: center;
          font-size: 1.05rem; font-weight: 800;
          cursor: pointer;
          transition: transform 0.12s, border-color 0.12s;
        }
        .color-swatch:active { transform: scale(0.92); }
        .color-swatch.active { border-color: var(--primary); border-width: 2px; }
        .color-swatch-reset { color: var(--fg-muted); }

        /* ===== AI クイック操作メニュー ===== */
        .ai-menu-wrap { position: relative; }
        .ai-menu-dropdown {
          position: absolute;
          top: calc(100% + 4px);
          right: 0;
          z-index: 200;
          background: var(--background);
          border: 1.5px solid var(--border);
          border-radius: 12px;
          box-shadow: 0 10px 32px rgba(0,0,0,0.18);
          min-width: 260px;
          overflow: hidden;
        }
        .ai-menu-header {
          padding: 8px 14px;
          font-size: 0.72rem;
          font-weight: 800;
          letter-spacing: 0.5px;
          text-transform: uppercase;
          color: var(--primary);
          background: color-mix(in srgb, var(--primary) 8%, transparent);
          border-bottom: 1px solid var(--border);
        }
        .ai-menu-item {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          width: 100%;
          padding: 10px 14px;
          background: none;
          border: none;
          text-align: left;
          cursor: pointer;
          border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
          transition: background 0.14s;
        }
        .ai-menu-item:last-child { border-bottom: none; }
        .ai-menu-item:hover:not(:disabled) { background: var(--accent); }
        .ai-menu-item:disabled { opacity: 0.5; cursor: default; }
        .ai-menu-emoji { font-size: 1.15rem; line-height: 1.4; }
        .ai-menu-text { display: flex; flex-direction: column; gap: 2px; flex: 1; }
        .ai-menu-label { font-size: 0.88rem; font-weight: 700; color: var(--foreground); }
        .ai-menu-desc { font-size: 0.74rem; color: var(--fg-muted); line-height: 1.4; }
        .ai-error-toast {
          position: fixed;
          bottom: 24px;
          left: 50%;
          transform: translateX(-50%);
          background: #e0584f;
          color: #fff;
          padding: 10px 18px;
          border-radius: 999px;
          font-size: 0.85rem;
          font-weight: 600;
          box-shadow: 0 6px 22px rgba(0,0,0,0.22);
          z-index: 9999;
          max-width: 90vw;
        }
        .ai-error-toast button {
          background: transparent;
          border: none;
          color: #fff;
          margin-left: 12px;
          font-weight: 800;
          cursor: pointer;
        }

        /* ===== メモ間リンク ===== */
        .note-link {
          display: inline-flex;
          align-items: center;
          background: color-mix(in srgb, var(--primary) 12%, transparent);
          color: var(--primary);
          border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent);
          border-radius: 4px;
          padding: 1px 6px;
          font-size: 0.88em;
          cursor: pointer;
          user-select: none;
          transition: background 0.15s;
        }
        .note-link:hover { background: color-mix(in srgb, var(--primary) 22%, transparent); }

        /* ===== ProseMirror ===== */
        .ProseMirror {
          min-height: 200px;
          outline: none;
          font-size: 0.95rem;
          line-height: 1.6;
          max-width: 860px;
          width: 100%;
          margin: 0 auto;
          color: var(--foreground);
        }

        /* ===== 「…」メニュー（共有・フォルダ移動・削除） ===== */
        .btn-tool.btn-more.shared { color: var(--primary); }
        .btn-tool.btn-more.open { background: var(--accent); }
        .note-more-backdrop { position: fixed; inset: 0; z-index: 2400; }
        .note-more-menu {
          position: fixed; right: 10px; z-index: 2401;
          min-width: 220px; padding: 6px; border-radius: 14px;
          background: var(--background); border: 1px solid var(--border);
          box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
        }
        .note-more-item {
          width: 100%; display: flex; align-items: center; gap: 10px;
          height: 44px; padding: 0 12px; border: none; background: none; border-radius: 10px;
          color: var(--foreground); font: inherit; font-size: 0.9rem; text-align: left; cursor: pointer;
        }
        .note-more-item:active { background: var(--accent); }
        .note-more-item.danger { color: #e53e3e; }

        /* ===== Format bar (edit mode) ===== */
        .format-bar {
          position: fixed;
          left: 50%;
          transform: translateX(-50%);
          margin-bottom: 14px;
          z-index: 2500;
          max-width: calc(100vw - 24px);
          background: var(--background);
          border: 1px solid var(--border);
          border-radius: 16px;
          box-shadow: 0 6px 24px rgba(0, 0, 0, 0.12);
          padding: 4px;
        }
        .format-bar-scroll {
          display: flex;
          gap: 2px;
          overflow-x: auto;
          scrollbar-width: none;
        }
        .format-bar-scroll::-webkit-scrollbar { display: none; }
        .fb-btn {
          flex: none;
          width: 44px;
          height: 44px;
          border-radius: 12px;
          border: none;
          background: transparent;
          color: var(--foreground);
          display: grid;
          place-items: center;
          padding: 0;
        }
        .fb-btn:active { transform: scale(0.92); }
        .fb-btn.active { background: color-mix(in srgb, var(--primary) 18%, transparent); color: var(--primary); }
        .fb-btn:disabled { opacity: 0.3; }
        .format-bar-table {
          display: flex;
          align-items: center;
          gap: 6px;
          overflow-x: auto;
          scrollbar-width: none;
          padding: 4px 4px 6px;
          margin-bottom: 2px;
          border-bottom: 1px solid var(--border);
        }
        .format-bar-table::-webkit-scrollbar { display: none; }
        .tb-btn {
          flex: none;
          height: 36px;
          padding: 0 12px;
          border-radius: 10px;
          border: 1px solid var(--border);
          background: var(--background);
          color: var(--foreground);
          font: inherit;
          font-size: 0.8rem;
          font-weight: 600;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          white-space: nowrap;
          user-select: none;
          -webkit-user-select: none;
          -webkit-tap-highlight-color: transparent;
        }
        .tb-btn:active { transform: scale(0.95); }
        .tb-main {
          background: color-mix(in srgb, var(--primary) 14%, var(--background));
          border-color: color-mix(in srgb, var(--primary) 35%, transparent);
          color: var(--primary);
        }
        .tb-danger { color: #e53e3e; }
        .tb-btn.on { border-color: var(--primary); color: var(--primary); }
        .tb-btn:disabled { opacity: .35; }
        .tb-ref {
          flex: none; min-width: 42px; height: 36px; padding: 0 8px; border-radius: 10px;
          display: grid; place-items: center; font-size: .8rem; font-weight: 800;
          font-variant-numeric: tabular-nums; color: var(--fg-muted);
          background: var(--accent); border: 1px solid var(--border);
        }
        .tb-calc {
          padding: 8px 6px 6px; margin-bottom: 4px; border-bottom: 1px solid var(--border);
        }
        .tb-calc-row { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
        .tb-calc-row::-webkit-scrollbar { display: none; }
        .tb-calc-btn {
          flex: 1 0 auto; min-width: 58px; height: 46px; padding: 0 10px; border-radius: 10px;
          border: 1px solid var(--border); background: var(--background); color: var(--foreground);
          font: inherit; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
          -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none;
        }
        .tb-calc-btn span { font-size: .84rem; font-weight: 700; }
        .tb-calc-btn small { font-size: .62rem; color: var(--fg-muted); letter-spacing: .02em; }
        .tb-calc-btn:active { transform: scale(.95); }
        .tb-calc-hint { margin: 8px 4px 2px; font-size: .72rem; line-height: 1.5; color: var(--fg-muted); }
        .tb-sep { flex: none; width: 1px; height: 22px; background: var(--border); }
        @media (max-width: 768px) {
          .format-bar {
            left: 0;
            right: 0;
            transform: none;
            margin: 0;
            max-width: none;
            border-radius: 0;
            border-width: 1px 0 0;
            box-shadow: none;
            padding: 2px 4px calc(2px + env(safe-area-inset-bottom));
          }
          .format-bar-scroll { justify-content: space-between; }
          .fb-btn { width: 40px; }
        }
        @media (max-width: 380px) {
          .fb-btn { width: 37px; }
        }
        /* 本文の下に余白を取り、最後の行も画面の中ほどまでスクロールで持ち上げられるようにする。
           編集中はキーボード（--kb-inset）と書式バーに隠れる分も足す — iOS ではキーボードが
           出てもスクロール領域は縮まないので、足さないと最後の数行がキーボードの裏に残る。 */
        .editor-container:not([data-handwriting="true"]) .editor-scroller { padding-bottom: 40vh; }
        .editor-container[data-edit-mode="true"]:not([data-handwriting="true"]) .editor-scroller { padding-bottom: calc(var(--kb-inset, 0px) + 96px + 30vh); }
        .editor-container[data-edit-mode="true"][data-in-table="true"]:not([data-handwriting="true"]) .editor-scroller { padding-bottom: calc(var(--kb-inset, 0px) + 150px + 30vh); }

        /* ===== Bullet / numbered lists =====
           globals.css zeroes padding on *, which pushed the markers off the
           left edge — give lists their indent and markers back. */
        .ProseMirror ul:not([data-type="taskList"]),
        .ProseMirror ol {
          padding-left: 1.4em;
          margin: 0.3em 0;
        }
        .ProseMirror ul:not([data-type="taskList"]) { list-style: disc; }
        .ProseMirror ul:not([data-type="taskList"]) ul:not([data-type="taskList"]) { list-style: circle; }
        .ProseMirror ul:not([data-type="taskList"]) ul:not([data-type="taskList"]) ul:not([data-type="taskList"]) { list-style: square; }
        .ProseMirror ol { list-style: decimal; }
        .ProseMirror ol ol { list-style: lower-alpha; }
        .ProseMirror li { margin: 0.15em 0; }
        .ProseMirror li::marker { color: var(--primary); font-weight: 700; }
        .ProseMirror li > p { margin: 0; }

        /* ===== Task List ===== */
        ul[data-type="taskList"] { list-style: none; padding: 0; }
        ul[data-type="taskList"] li {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          margin-bottom: 6px;
        }
        ul[data-type="taskList"] input[type="checkbox"] {
          width: 20px;
          height: 20px;
          accent-color: var(--primary);
        }
        ul[data-type="taskList"] li[data-checked="true"] > div {
          text-decoration: line-through;
          color: #999;
        }

        /* ===== Syntax Highlighting ===== */
        .hljs-comment { color: #8e908c; font-style: italic; }
        .hljs-keyword { color: #d73a49; font-weight: bold; }
        .hljs-string { color: #22863a; }



        /* ===== Folder Picker ===== */
        .folder-picker-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0,0,0,0.4);
          z-index: 2000;
          display: flex;
          align-items: flex-end;
        }

        .folder-picker-sheet {
          width: 100%;
          max-width: 480px;
          margin: 0 auto;
          background: var(--background);
          border-radius: 20px 20px 0 0;
          padding: 8px 0 calc(16px + env(safe-area-inset-bottom));
          animation: slideUp 0.22s ease-out;
        }

        .folder-picker-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 12px 20px 12px;
          border-bottom: 1px solid var(--border);
          font-weight: 700;
          color: var(--foreground);
        }

        .folder-picker-header button {
          background: transparent;
          color: var(--foreground);
          opacity: 0.6;
          padding: 4px;
        }

        .folder-picker-list {
          display: flex;
          flex-direction: column;
          padding: 8px 0;
        }

        .folder-picker-item {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 14px 20px;
          background: transparent;
          color: var(--foreground);
          text-align: left;
          font-size: 1rem;
          width: 100%;
          transition: background 0.15s;
        }

        .folder-picker-item:hover,
        .folder-picker-item:active {
          background: var(--accent);
        }

        .folder-picker-item.fp-selected {
          color: var(--primary);
          font-weight: 600;
        }

        .fp-dot {
          width: 12px;
          height: 12px;
          border-radius: 50%;
          flex-shrink: 0;
        }

        .folder-picker-item span {
          flex: 1;
        }

        .fp-check {
          color: var(--primary);
          flex-shrink: 0;
        }

        @keyframes slideUp {
          from { transform: translateY(100%); }
          to { transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}
