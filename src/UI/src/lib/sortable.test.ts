import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dropIndex, scrollSpeed, shiftFor, sortable } from './sortable';

// Three rows of height 40 at tops 0, 40, 80: centres 20, 60, 100.
const mids = [20, 60, 100];

describe('dropIndex', () => {
  it('is the number of other rows above the dragged row centre', () => {
    expect(dropIndex(mids, 0, 20)).toBe(0); // not moved
    expect(dropIndex(mids, 0, 61)).toBe(1);
    expect(dropIndex(mids, 0, 400)).toBe(2);
    expect(dropIndex(mids, 2, -300)).toBe(0);
    expect(dropIndex(mids, 2, 59)).toBe(1);
    expect(dropIndex(mids, 1, 60)).toBe(1);
  });

  it('works for one row and for rows of different heights', () => {
    expect(dropIndex([10], 0, 500)).toBe(0);
    expect(dropIndex([10, 90, 250], 0, 200)).toBe(1); // a tall row 2: its centre is still below 200
  });
});

describe('shiftFor', () => {
  it('slides the rows between the old and new place by the dragged size, the right way', () => {
    // Dragging row 0 down to place 2: rows 1 and 2 move up.
    expect([0, 1, 2, 3].map((j) => shiftFor(j, 0, 2, 40))).toEqual([0, -40, -40, 0]);
    // Dragging row 3 up to place 1: rows 1 and 2 move down.
    expect([0, 1, 2, 3].map((j) => shiftFor(j, 3, 1, 40))).toEqual([0, 40, 40, 0]);
  });

  it('moves nothing when the row has not changed place', () => {
    expect([0, 1, 2].map((j) => shiftFor(j, 1, 1, 40))).toEqual([0, 0, 0]);
  });
});

describe('scrollSpeed', () => {
  it('is zero away from the edges and grows towards them', () => {
    expect(scrollSpeed(300, 0, 600)).toBe(0);
    expect(scrollSpeed(30, 0, 600)).toBeLessThan(0);
    expect(scrollSpeed(10, 0, 600)).toBeLessThan(scrollSpeed(30, 0, 600));
    expect(scrollSpeed(580, 0, 600)).toBeGreaterThan(0);
    expect(scrollSpeed(-50, 0, 600)).toBe(-16); // past the edge: full speed, no faster
    expect(scrollSpeed(900, 0, 600)).toBe(16);
  });
});

// The drag handler itself, in jsdom: there is no layout, so each row's box is faked (rows of height 40 at tops 0, 40,
// 80, ...) and the pointer events are plain events carrying the fields the handler reads.
describe('sortable (the drag handler)', () => {
  let container: HTMLElement;
  let placed: [string, number][];
  let cleanup: (() => void) | void;

  const row = (i: number) => container.children[i] as HTMLElement;
  const pointer = (type: string, target: EventTarget, y: number, extra: Record<string, unknown> = {}) => {
    const { button = 0, ...fields } = extra;
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientY: y,
      button: button as number,
    });
    Object.assign(event, { pointerId: 1, isPrimary: true, pointerType: 'mouse', ...fields });
    target.dispatchEvent(event);
  };
  const grip = (i: number) => row(i).querySelector('.grip')!;
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0)); // MutationObserver callbacks run as microtasks

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    container = document.createElement('ul');
    container.innerHTML = [0, 1, 2, 3]
      .map((i) => `<li data-sort-id="r${i}"><span class="grip"></span></li>`)
      .join('');
    document.body.append(container);
    [...container.children].forEach((li, i) => {
      li.getBoundingClientRect = () => new DOMRect(0, i * 40, 200, 40);
    });
    placed = [];
    cleanup = sortable({ item: '[data-sort-id]', handle: '.grip', onplace: (id, i) => placed.push([id, i]) })(
      container,
    );
  });
  afterEach(() => {
    cleanup?.();
    container.remove();
    vi.unstubAllGlobals();
  });

  it('reports where the dragged row was let go, and puts the rows back', () => {
    pointer('pointerdown', grip(0), 20);
    expect(row(0).dataset.dragging).toBe('');
    pointer('pointermove', window, 20 + 85); // centre 105: below rows 1 and 2, above row 3
    expect(row(1).style.transform).toBe('translateY(-40px)');
    pointer('pointerup', window, 105);
    expect(placed).toEqual([['r0', 2]]);
    expect(container.querySelectorAll('[data-dragging],[data-shifting],[style*=transform]')).toHaveLength(0);
  });

  it('reports nothing when the row ends where it began', () => {
    pointer('pointerdown', grip(1), 60);
    pointer('pointermove', window, 70);
    pointer('pointerup', window, 70);
    expect(placed).toEqual([]);
  });

  it.each([
    ['Escape', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    ['a cancelled pointer', () => pointer('pointercancel', window, 0)],
    ['the window losing focus', () => window.dispatchEvent(new Event('blur'))],
    ['the window changing size', () => window.dispatchEvent(new Event('resize'))],
    ['the app being hidden', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('drops nothing and leaves no trace after %s', (_name, interrupt) => {
    pointer('pointerdown', grip(0), 20);
    pointer('pointermove', window, 150);
    interrupt();
    pointer('pointerup', window, 150);
    expect(placed).toEqual([]);
    expect(container.querySelectorAll('[data-dragging],[data-shifting],[style*=transform]')).toHaveLength(0);
    expect(document.body.style.userSelect).toBe('');
  });

  it('cancels when rows change under the finger, so a stale position is never applied', async () => {
    pointer('pointerdown', grip(0), 20);
    pointer('pointermove', window, 150);
    container.insertBefore(document.createElement('li'), row(1)); // a sync adds a row
    await flush();
    pointer('pointerup', window, 150);
    expect(placed).toEqual([]);
    expect(container.querySelectorAll('[data-dragging],[data-shifting]')).toHaveLength(0);
  });

  it('only starts from the grip, only for the primary pointer and the main mouse button', () => {
    pointer('pointerdown', row(0), 20); // not the grip
    pointer('pointerdown', grip(0), 20, { button: 2 });
    pointer('pointerdown', grip(0), 20, { isPrimary: false, pointerType: 'touch' });
    expect(container.querySelector('[data-dragging]')).toBeNull();
  });

  it('ignores the move and release of another pointer', () => {
    pointer('pointerdown', grip(0), 20);
    pointer('pointermove', window, 150, { pointerId: 2 });
    pointer('pointerup', window, 150, { pointerId: 2 });
    expect(placed).toEqual([]);
    expect(row(0).dataset.dragging).toBe(''); // still being dragged
  });

  it('is cancelled when the container goes away', () => {
    pointer('pointerdown', grip(0), 20);
    cleanup?.();
    cleanup = undefined;
    expect(container.querySelector('[data-dragging]')).toBeNull();
  });
});
