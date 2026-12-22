import { Node, mergeAttributes, nodeInputRule, markInputRule, markPasteRule } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import dynamic from 'next/dynamic';
import { TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import { Plugin } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { newAppId, parseAppCode, parseAppStore, safeJson } from './htmlAppState';
import { TEXT_COLOR_BY_KEY, HIGHLIGHT_COLOR_BY_KEY } from './memoColors';

const MermaidComponent = dynamic(() => import('@/components/MermaidComponent'), { ssr: false });
const ChartComponent = dynamic(() => import('@/components/ChartComponent'), { ssr: false });
const QAComponent = dynamic(() => import('@/components/QAComponent'), { ssr: false });
const ResizableImageComponent = dynamic(() => import('@/components/ResizableImageComponent'), { ssr: false });
const GeometryComponent = dynamic(() => import('@/components/GeometryComponent'), { ssr: false });
const IllustComponent = dynamic(() => import('@/components/IllustComponent'), { ssr: false });
const HandwritingBlockComponent = dynamic(() => import('@/components/HandwritingBlock'), { ssr: false });
const HtmlAppComponent = dynamic(() => import('@/components/HtmlAppComponent'), { ssr: false });
const MathComponent = dynamic(() => import('@/components/MathComponent'), { ssr: false });

export const MermaidExtension = Node.create({
  name: 'mermaid',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      content: { default: '' },
      width: { default: '100%' },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="mermaid"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'mermaid' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(MermaidComponent);
  },
});

export const ChartExtension = Node.create({
  name: 'chart',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      data: { default: null },
      type: { default: 'bar' },
      code: { default: null },
      fileData: { default: null },
      fileName: { default: null },
      width: { default: '100%' },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="chart"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'chart' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ChartComponent);
  },
});

export const ResizableImageExtension = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute('data-src') || element.getAttribute('src'),
      },
      alt: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute('data-alt') || element.getAttribute('alt'),
      },
      title: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute('data-title') || element.getAttribute('title'),
      },
      width: {
        default: '100%',
        parseHTML: (element) =>
          element.getAttribute('data-width') || '100%',
      },
    };
  },
  parseHTML() {
    return [
      { tag: 'div[data-type="resizable-image"]' },
      { tag: 'img[src]' }, // 旧フォーマットとの後方互換
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const { src, alt, title, width } = HTMLAttributes;
    const divAttrs: Record<string, string> = {
      'data-type': 'resizable-image',
      'data-src': src ?? '',
      'data-width': width ?? '100%',
    };
    if (alt) divAttrs['data-alt'] = alt;
    if (title) divAttrs['data-title'] = title;
    const imgAttrs: Record<string, string> = { src: src ?? '' };
    if (alt) imgAttrs.alt = alt;
    if (title) imgAttrs.title = title;
    return ['div', divAttrs, ['img', imgAttrs]];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageComponent);
  },
});

export const QAExtension = Node.create({
  name: 'qa',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      pairs: {
        default: [],
        parseHTML: (element) => {
          try {
            return JSON.parse(element.getAttribute('data-pairs') || '[]');
          } catch {
            return [];
          }
        },
        renderHTML: (attributes) => ({
          'data-pairs': JSON.stringify(attributes.pairs || []),
        }),
      },
      kind: {
        default: 'qa',
        parseHTML: (element) => element.getAttribute('data-kind') || 'qa',
        renderHTML: (attributes) => ({
          'data-kind': attributes.kind || 'qa',
        }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="qa"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'qa' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(QAComponent);
  },
});

export const GeometryExtension = Node.create({
  name: 'geometry',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      code: { default: '' },
      width: { default: '100%' },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="geometry"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'geometry' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(GeometryComponent);
  },
});

// イラスト図解（素材アイコン＋矢印の仕組み図）。code は図解の JSON 仕様。
export const IllustExtension = Node.create({
  name: 'illust',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      code: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-code') || '',
        renderHTML: (attributes) => ({ 'data-code': attributes.code || '' }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="illust"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'illust' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(IllustComponent);
  },
});

// ユーザーや Lily が書いた HTML/CSS/JS を動かすブロック（lib/htmlApp.ts）。
// store はそのページが保存したデータ（薬のチェックなど）で、メモと一緒に同期される。
export const HtmlAppExtension = Node.create({
  name: 'htmlApp',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      appId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-app-id') || '',
        renderHTML: (attributes) => ({ 'data-app-id': attributes.appId || '' }),
      },
      code: {
        default: '',
        parseHTML: (element) => parseAppCode(element.getAttribute('data-app-code')),
        renderHTML: (attributes) => ({ 'data-app-code': safeJson(attributes.code || '') }),
      },
      store: {
        default: {},
        parseHTML: (element) => parseAppStore(element.getAttribute('data-app-store')),
        renderHTML: (attributes) => ({ 'data-app-store': safeJson(attributes.store || {}) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="html-app"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'html-app' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(HtmlAppComponent);
  },
  // A pasted copy is a block of its own: with the same id, the records of the
  // two would be merged into each other on sync.
  addProseMirrorPlugins() {
    const { type } = this;
    const renew = (fragment: Fragment): Fragment => {
      const out: PMNode[] = [];
      fragment.forEach(n => out.push(
        n.type === type ? type.create({ ...n.attrs, appId: newAppId() }, null, n.marks) : n.copy(renew(n.content)),
      ));
      return Fragment.from(out);
    };
    const has = (slice: Slice) => {
      let found = false;
      slice.content.descendants(n => { found ||= n.type === type; return !found; });
      return found;
    };
    return [new Plugin({
      props: {
        transformPasted: slice => (has(slice) ? new Slice(renew(slice.content), slice.openStart, slice.openEnd) : slice),
      },
    })];
  },
});

export const HandwritingExtension = Node.create({
  name: 'handwriting',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      data: {
        default: JSON.stringify({ strokes: [], width: 1280, height: 900 }),
        parseHTML: el => el.getAttribute('data-hw') || '{}',
        renderHTML: attrs => ({ 'data-hw': attrs.data }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="handwriting"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'handwriting' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(HandwritingBlockComponent);
  },
});

// ── Math (KaTeX) ─────────────────────────────────────────────────────────────
// Two atom nodes: `mathInline` ($…$) lives inside a paragraph; `mathBlock`
// ($$…$$) is its own block. Both store raw LaTeX in the `latex` attribute
// (serialized as data-latex) and render via KaTeX in MathComponent. Input rules
// let the user type `$x^2$` / `$$…$$` and have it convert on the closing `$`.

const latexAttr = {
  latex: {
    default: '',
    parseHTML: (el: HTMLElement) => el.getAttribute('data-latex') || '',
    renderHTML: (attrs: Record<string, unknown>) => ({ 'data-latex': (attrs.latex as string) || '' }),
  },
};

export const MathInlineExtension = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return latexAttr;
  },
  parseHTML() {
    return [{ tag: 'span[data-type="math-inline"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'math-inline' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(MathComponent);
  },
  addInputRules() {
    return [
      nodeInputRule({
        // `$…$` — no whitespace right inside the delimiters, no nested `$`.
        // Lookbehind (not a capture) so the char before `$` is not consumed,
        // and so a preceding `$` (i.e. `$$`) never triggers inline math.
        find: /(?<![\\$])\$([^$\n]+?)\$$/,
        type: this.type,
        getAttributes: match => ({ latex: (match[1] || '').trim() }),
      }),
    ];
  },
});

export const MathBlockExtension = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return latexAttr;
  },
  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'math-block' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(MathComponent);
  },
  addInputRules() {
    return [
      nodeInputRule({
        // `$$…$$` typed on a line converts to a display-math block.
        find: /^\$\$([^$\n]+?)\$\$$/,
        type: this.type,
        getAttributes: match => ({ latex: (match[1] || '').trim() }),
      }),
    ];
  },
});

// Live typing versions of the memo's color syntax ({red:…} for text color,
// ==…== / =={green}…== for the marker) — the same syntax markdownToTiptap.ts
// converts in bulk when Lily writes a memo, so a word colored while typing
// looks identical to one Lily colored. Both extend the mark tiptap already
// registers under that name (rather than adding a second competing
// extension) so `editor.isActive('highlight'/'textStyle', …)` and the
// toolbar's own setColor/setHighlight calls keep working unchanged.
const textColorInputRegex = /\{([a-z]+):([^{}\n]+)\}$/;
export const MarkdownTextStyle = TextStyle.extend({
  addInputRules() {
    return [
      markInputRule({
        find: textColorInputRegex,
        type: this.type,
        getAttributes: match => {
          const color = TEXT_COLOR_BY_KEY[match[1]];
          return color ? { color } : false;
        },
      }),
    ];
  },
});

// `==text==` (no prefix) defaults to yellow — the same default the toolbar's
// marker button applies — instead of tiptap's stock rule, which leaves the
// mark's `color` attribute unset and so renders with no visible background.
const highlightInputRegex = /(?:^|\s)==(?:\{([a-z]+)\})?([^=\n]+)==$/;
const highlightPasteRegex = /(?:^|\s)==(?:\{([a-z]+)\})?([^=\n]+)==/g;
const highlightAttrsFromMatch = (match: RegExpMatchArray) => {
  const color = HIGHLIGHT_COLOR_BY_KEY[match[1] || 'yellow'];
  return color ? { color } : false;
};
export const MarkdownHighlight = Highlight.extend({
  addInputRules() {
    return [
      markInputRule({ find: highlightInputRegex, type: this.type, getAttributes: highlightAttrsFromMatch }),
    ];
  },
  addPasteRules() {
    return [
      markPasteRule({ find: highlightPasteRegex, type: this.type, getAttributes: highlightAttrsFromMatch }),
    ];
  },
}).configure({ multicolor: true });
