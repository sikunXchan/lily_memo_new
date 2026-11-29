'use client';

// メモの中の「イラスト図解」ブロック（lib/illustGen.ts / lib/illustDiagram.ts）。
// 中身は図解の JSON 仕様（code 属性）。閲覧中は図だけ、編集中は移動・保存・削除を出す。

import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { useMemo, useState } from 'react';
import { Trash2, GripVertical, Download } from 'lucide-react';
import { illustSvg, illustTitle, inlineIllustSheets } from '@/lib/illustGen';
import { downloadSvg, downloadSvgAsPng } from '@/lib/fileGen';
import { useT } from '@/lib/i18n';

export default function IllustComponent({ node: { attrs }, deleteNode, editor }: ReactNodeViewProps) {
  const t = useT();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const code = (attrs.code as string) || '';
  const svg = useMemo(() => illustSvg(code), [code]);
  const title = useMemo(() => illustTitle(code), [code]);
  const editable = editor?.isEditable ?? false;

  const save = async (kind: 'png' | 'svg') => {
    if (!svg) return;
    const base = `lily-diagram-${(title || 'figure').replace(/[^\w぀-ヿ一-鿿]+/g, '_').slice(0, 40) || 'figure'}`;
    const full = await inlineIllustSheets(svg);
    if (kind === 'png') downloadSvgAsPng(full, `${base}.png`);
    else downloadSvg(full, `${base}.svg`);
  };

  return (
    <NodeViewWrapper className="ill-wrap" data-drag-handle>
      <div className="ill-head" contentEditable={false}>
        {editable && (
          <span className="ill-drag" draggable data-drag-handle title={t('ドラッグして移動')}><GripVertical size={14} /></span>
        )}
        <span className="ill-title">{title || t('イラスト図解')}</span>
        <div className="ill-actions">
          {svg && (
            <button className="ill-btn" onClick={() => void save('png')} title={t('PNG保存')}>
              <Download size={13} />PNG
            </button>
          )}
          {editable && (confirmDelete ? (
            <>
              <button className="ill-del-ok" onClick={() => deleteNode()}>{t('削除する')}</button>
              <button className="ill-btn" onClick={() => setConfirmDelete(false)}>{t('キャンセル')}</button>
            </>
          ) : (
            <button className="ill-del" onClick={() => setConfirmDelete(true)} title={t('削除')} aria-label={t('削除')}>
              <Trash2 size={14} />
            </button>
          ))}
        </div>
      </div>
      <div className="ill-body" contentEditable={false}>
        {svg
          ? <div className="ill-svg" dangerouslySetInnerHTML={{ __html: svg }} />
          : <p className="ill-err">{t('この図解は表示できませんでした。')}</p>}
      </div>
      <style jsx>{`
        :global(.ill-wrap) {
          margin: 1.25rem 0;
          border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
          border-radius: 14px;
          overflow: hidden;
          background: var(--background);
        }
        .ill-head {
          display: flex; align-items: center; gap: 8px;
          padding: 8px 10px 8px 12px;
          border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
          background: color-mix(in srgb, var(--accent) 45%, var(--background));
        }
        .ill-drag { display: inline-flex; color: var(--fg-muted); cursor: grab; }
        .ill-title { flex: 1; min-width: 0; font-size: 0.82rem; font-weight: 700; color: var(--foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ill-actions { display: flex; align-items: center; gap: 4px; }
        .ill-btn {
          display: inline-flex; align-items: center; gap: 4px;
          height: 28px; padding: 0 10px; border-radius: 8px;
          border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent);
          background: var(--background); color: var(--primary);
          font-size: 0.74rem; font-weight: 700; font-family: inherit; cursor: pointer;
        }
        .ill-del { display: inline-grid; place-items: center; width: 30px; height: 28px; border: none; border-radius: 8px; background: transparent; color: #e53e3e; cursor: pointer; }
        .ill-del-ok { height: 28px; padding: 0 10px; border: none; border-radius: 8px; background: #e53e3e; color: #fff; font-size: 0.74rem; font-weight: 700; font-family: inherit; cursor: pointer; }
        .ill-body { padding: 10px; background: #fff; }
        .ill-svg { overflow-x: auto; text-align: center; }
        .ill-svg :global(svg) { max-width: 100%; height: auto; }
        .ill-err { margin: 0; padding: 16px; text-align: center; color: var(--fg-muted); font-size: 0.85rem; }
      `}</style>
    </NodeViewWrapper>
  );
}
