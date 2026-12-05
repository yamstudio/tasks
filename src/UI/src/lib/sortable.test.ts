import { describe, expect, it } from 'vitest';

import { dropIndex, scrollSpeed, shiftFor } from './sortable';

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
