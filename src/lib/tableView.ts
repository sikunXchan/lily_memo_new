// 表の表示（ProseMirror の NodeView）。保存される HTML は変えない — getHTML() は
// Table の renderHTML を使うので、ここで足す枠は画面の上だけのもの。
//
//   - 枠（.tableWrapper）が横スクロールする: 列が多い表は画面の右で切れて、
//     はみ出した列を見る方法がなかった。
//   - 二本指のピンチで表だけを縮小/拡大する。以前はピンチがページ全体の拡大
//     縮小になり、固定配置のエディタ画面ごと動いて表が見えなくなった（iOS は
//     maximum-scale=1 を無視してページを拡大縮小する）。倍率はその表示の間だけ
//     のもので、保存はしない。

import { TableView } from '@tiptap/extension-table';
import type { Node as PMNode } from '@tiptap/pm/model';

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2;

type TouchPair = { dist: number; zoom: number };
const touchDist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

export class ZoomableTableView extends TableView {
  private zoom = 1;
  private pinch: TouchPair | null = null;
  private readonly cleanup: () => void;

  constructor(node: PMNode, cellMinWidth: number) {
    super(node, cellMinWidth);
    const wrap = this.dom;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      this.pinch = { dist: touchDist(e.touches) || 1, zoom: this.zoom };
    };
    const onMove = (e: TouchEvent) => {
      if (!this.pinch || e.touches.length !== 2) return;
      e.preventDefault(); // the page itself must not zoom
      const z = this.pinch.zoom * (touchDist(e.touches) / this.pinch.dist);
      this.setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)));
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) this.pinch = null;
    };
    // Safari's own pinch gesture (gesturestart/change) — cancel it over the table.
    const onGesture = (e: Event) => e.preventDefault();

    wrap.addEventListener('touchstart', onStart, { passive: true });
    wrap.addEventListener('touchmove', onMove, { passive: false });
    wrap.addEventListener('touchend', onEnd);
    wrap.addEventListener('touchcancel', onEnd);
    wrap.addEventListener('gesturestart', onGesture);
    wrap.addEventListener('gesturechange', onGesture);
    this.cleanup = () => {
      wrap.removeEventListener('touchstart', onStart);
      wrap.removeEventListener('touchmove', onMove);
      wrap.removeEventListener('touchend', onEnd);
      wrap.removeEventListener('touchcancel', onEnd);
      wrap.removeEventListener('gesturestart', onGesture);
      wrap.removeEventListener('gesturechange', onGesture);
    };
  }

  private setZoom(z: number) {
    this.zoom = z;
    // CSS zoom (not transform) so the table's layout size shrinks too and the
    // wrapper's scroll width follows. Attribute changes on the wrapper/table
    // are ignored by TableView.ignoreMutation, so ProseMirror doesn't re-read them.
    this.table.style.setProperty('zoom', Math.abs(z - 1) < 0.02 ? '' : String(Math.round(z * 100) / 100));
  }

  update(node: PMNode): boolean {
    const ok = super.update(node);
    // updateColumns() rewrites the table's width styles, not zoom — keep it.
    if (ok && this.zoom !== 1) this.setZoom(this.zoom);
    return ok;
  }

  destroy() {
    this.cleanup();
  }
}
