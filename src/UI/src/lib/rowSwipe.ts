import type { Attachment } from 'svelte/attachments';

// Swipe a row left to uncover its action (delete), as on iOS. Touch and pen only. The row's content slides aside; the
// button behind it is the caller's, rendered while `onreveal` says so. One row is open at a time, and a press anywhere
// else closes it. The row needs `touch-action: pan-y`, so that the browser keeps vertical scrolling to itself.

/** How far an open row is slid, which is the width of the button behind it. */
export const ACTION_WIDTH = 72;

/** How far a finger travels before the gesture counts as sideways or not. */
const SLOP = 8;

/** Whether the movement so far is this gesture (leftwards, or any sideways movement of an open row) or something else. */
export function swipeKind(dx: number, dy: number, open: boolean): 'undecided' | 'swipe' | 'other' {
  if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return 'undecided';
  return Math.abs(dx) > Math.abs(dy) && (dx < 0 || open) ? 'swipe' : 'other';
}

/** Where the content is (0: closed, negative: slid left) after moving `dx` from a closed or open start. */
export function swipeOffset(open: boolean, dx: number, width = ACTION_WIDTH): number {
  return Math.min(0, Math.max(-width, (open ? -width : 0) + dx));
}

/** Whether a row let go at `offset` stays open. */
export const settlesOpen = (offset: number, width = ACTION_WIDTH) => offset < -width / 2;

export interface RowSwipeOptions {
  /** The child that slides. */
  content: string;
  /**
   * Whether the button must be there. Must update the DOM before returning (`flushSync`): a drag to reorder that
   * starts with the same press watches for rows changing under it.
   */
  onreveal: (revealed: boolean) => void;
}

/** Closes whichever row is open, so that there is only ever one. */
let closeOpenRow: (() => void) | null = null;

export function rowSwipe(options: RowSwipeOptions): Attachment<HTMLElement> {
  return (row) => {
    const content = row.querySelector<HTMLElement>(options.content)!;
    let open = false;
    let swiped = false;
    let gesture: { id: number; x: number; y: number; swiping: boolean; offset: number } | null = null;

    const slide = (offset: number) => {
      content.style.transform = offset === 0 ? '' : `translateX(${offset}px)`;
    };

    const onOutside = (e: PointerEvent) => {
      if (!row.contains(e.target as Node)) close();
    };

    function close() {
      if (closeOpenRow === close) closeOpenRow = null;
      removeEventListener('pointerdown', onOutside, true);
      open = false;
      content.style.transition = '';
      slide(0);
      options.onreveal(false);
    }

    function stayOpen() {
      open = true;
      slide(-ACTION_WIDTH);
      closeOpenRow = close;
      addEventListener('pointerdown', onOutside, true);
    }

    const onDown = (e: PointerEvent) => {
      swiped = false;
      gesture = null;
      const target = e.target as Element;
      if (target.closest('[data-swipe-action]')) return;
      if (target.closest('.grip')) {
        if (open) close();
        return;
      }
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      gesture = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        swiping: false,
        offset: open ? -ACTION_WIDTH : 0,
      };
    };

    const onMove = (e: PointerEvent) => {
      if (!gesture || e.pointerId !== gesture.id) return;
      const dx = e.clientX - gesture.x;
      if (!gesture.swiping) {
        const kind = swipeKind(dx, e.clientY - gesture.y, open);
        if (kind === 'undecided') return;
        if (kind === 'other') {
          gesture = null;
          return;
        }
        gesture.swiping = true;
        swiped = true;
        if (closeOpenRow !== close) closeOpenRow?.();
        options.onreveal(true);
        content.style.transition = 'none';
        row.setPointerCapture(e.pointerId);
      }
      gesture.offset = swipeOffset(open, dx);
      slide(gesture.offset);
    };

    const finish = (e: PointerEvent, commit: boolean) => {
      if (!gesture || e.pointerId !== gesture.id) return;
      const { swiping, offset } = gesture;
      gesture = null;
      if (!swiping) return;
      content.style.transition = '';
      if (commit ? settlesOpen(offset) : open) stayOpen();
      else close();
    };
    const onUp = (e: PointerEvent) => finish(e, true);
    const onCancel = (e: PointerEvent) => finish(e, false);

    // The click that ends a swipe must not open or tick the task, and a tap on an open row only closes it. A click
    // from the keyboard (`detail` 0) is neither.
    const onClick = (e: MouseEvent) => {
      if (e.detail === 0 || (e.target as Element).closest('[data-swipe-action]')) return;
      if (!swiped && !open) return;
      e.preventDefault();
      e.stopPropagation();
      if (!swiped) close();
    };

    row.addEventListener('pointerdown', onDown);
    row.addEventListener('pointermove', onMove);
    row.addEventListener('pointerup', onUp);
    row.addEventListener('pointercancel', onCancel);
    row.addEventListener('click', onClick, true);
    return () => {
      if (closeOpenRow === close) closeOpenRow = null;
      removeEventListener('pointerdown', onOutside, true);
      row.removeEventListener('pointerdown', onDown);
      row.removeEventListener('pointermove', onMove);
      row.removeEventListener('pointerup', onUp);
      row.removeEventListener('pointercancel', onCancel);
      row.removeEventListener('click', onClick, true);
    };
  };
}
