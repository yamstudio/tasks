import type { Attachment } from 'svelte/attachments';

// Drag to reorder with pointer events (mouse and touch alike: iOS has no HTML drag and drop). Only a small grip starts
// a drag, so scrolling and the edge swipe that opens the drawer are untouched. The container holds the items; the
// dragged item follows the pointer, the others slide out of its way, and on release `onplace` hears where it landed.
// Where an item may be dropped is the caller's business: for now each container is one group, and a drop elsewhere is
// not offered. Dropping into another group later means more than one container listening to the same drag.

/** The position the dragged item takes: how many of the other items sit above its centre. */
export function dropIndex(mids: number[], from: number, center: number): number {
  return mids.filter((mid, i) => i !== from && mid < center).length;
}

/** How far item `j` slides while the item picked up at `from` hovers at `to`; `size` is the dragged item plus its gap. */
export function shiftFor(j: number, from: number, to: number, size: number): number {
  if (j === from) return 0;
  if (from < to && j > from && j <= to) return -size;
  if (to < from && j >= to && j < from) return size;
  return 0;
}

/** Pixels to scroll per frame when the pointer is near the top or bottom of the scrolling area (negative: up). */
export function scrollSpeed(y: number, top: number, bottom: number, zone = 56, max = 16): number {
  if (y < top + zone) return -max * Math.min(1, (top + zone - y) / zone);
  if (y > bottom - zone) return max * Math.min(1, (y - (bottom - zone)) / zone);
  return 0;
}

export interface SortableOptions {
  /** Which children of the container can be dragged; each carries `data-sort-id`. */
  item: string;
  /** The grip inside an item that starts a drag. */
  handle: string;
  /** Called on release when the item landed somewhere new: its id and its position among the items. */
  onplace: (id: string, index: number) => void;
}

function scrollParent(element: HTMLElement): HTMLElement {
  for (let p = element.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.documentElement;
}

interface Drag {
  pointerId: number;
  items: HTMLElement[];
  from: number;
  to: number;
  mids: number[];
  size: number;
  startY: number;
  startScroll: number;
  y: number;
  scroller: HTMLElement;
  frame: number;
  watcher: MutationObserver;
}

export function sortable(options: SortableOptions): Attachment<HTMLElement> {
  return (container) => {
    let drag: Drag | null = null;

    const update = () => {
      if (!drag) return;
      const d = drag;
      const dy = d.y - d.startY + (d.scroller.scrollTop - d.startScroll);
      d.items[d.from]!.style.transform = `translateY(${dy}px)`;
      d.to = dropIndex(d.mids, d.from, d.mids[d.from]! + dy);
      d.items.forEach((item, j) => {
        if (j !== d.from) item.style.transform = `translateY(${shiftFor(j, d.from, d.to, d.size)}px)`;
      });
    };

    const tick = () => {
      if (!drag) return;
      const box = drag.scroller.getBoundingClientRect();
      const speed = scrollSpeed(drag.y, Math.max(box.top, 0), Math.min(box.bottom, innerHeight));
      if (speed !== 0) {
        drag.scroller.scrollTop += speed;
        update();
      }
      drag.frame = requestAnimationFrame(tick);
    };

    const finish = (commit: boolean) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      cancelAnimationFrame(d.frame);
      d.watcher.disconnect();
      removeEventListener('blur', onAbort);
      removeEventListener('resize', onAbort);
      document.removeEventListener('visibilitychange', onAbort);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onCancel);
      removeEventListener('keydown', onKey);
      document.body.style.userSelect = '';
      for (const item of d.items) {
        item.style.transform = '';
        delete item.dataset.dragging;
        delete item.dataset.shifting;
      }
      const id = d.items[d.from]!.dataset.sortId;
      if (commit && id !== undefined && d.to !== d.from) options.onplace(id, d.to);
    };

    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.y = e.clientY;
      update();
    };
    const onUp = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.pointerId) finish(true);
    };
    const onCancel = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.pointerId) finish(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(false);
    };
    // The app went to the background, lost focus or changed size (rotation): the pointer events that would end the
    // drag may never come, and the measured positions are stale anyway. There is no Escape key on a phone.
    const onAbort = () => finish(false);

    const onDown = (e: PointerEvent) => {
      if (drag || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const grip = (e.target as Element).closest(options.handle);
      if (!grip || !container.contains(grip)) return;
      const items = [...container.children].filter((c): c is HTMLElement => c.matches(options.item));
      const from = items.findIndex((item) => item.contains(grip));
      if (from < 0 || items.length < 2) return;

      const rects = items.map((item) => item.getBoundingClientRect());
      const dragged = rects[from]!;
      const neighbour = from > 0 ? rects[from - 1]! : rects[1]!;
      const gap = from > 0 ? dragged.top - neighbour.bottom : neighbour.top - dragged.bottom;
      const scroller = scrollParent(container);
      // Rows added, removed or reordered under the finger (a sync arriving) make the measured positions, and so the
      // drop index, wrong: put everything back rather than drop in the wrong place.
      const watcher = new MutationObserver(() => finish(false));
      watcher.observe(container, { childList: true, subtree: true });
      drag = {
        pointerId: e.pointerId,
        items,
        from,
        to: from,
        mids: rects.map((r) => r.top + r.height / 2),
        size: dragged.height + Math.max(gap, 0),
        startY: e.clientY,
        startScroll: scroller.scrollTop,
        y: e.clientY,
        scroller,
        frame: 0,
        watcher,
      };
      items.forEach((item, j) => {
        if (j === from) item.dataset.dragging = '';
        else item.dataset.shifting = '';
      });
      document.body.style.userSelect = 'none';
      try {
        (grip as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // The pointer is already gone; the window listeners below end the drag.
      }
      addEventListener('pointermove', onMove);
      addEventListener('pointerup', onUp);
      addEventListener('pointercancel', onCancel);
      addEventListener('keydown', onKey);
      addEventListener('blur', onAbort);
      addEventListener('resize', onAbort);
      document.addEventListener('visibilitychange', onAbort);
      drag.frame = requestAnimationFrame(tick);
      e.preventDefault();
    };

    container.addEventListener('pointerdown', onDown);
    return () => {
      finish(false);
      container.removeEventListener('pointerdown', onDown);
    };
  };
}
