import { describe, expect, it } from 'vitest';

import { ACTION_WIDTH, settlesOpen, swipeKind, swipeOffset } from './rowSwipe';

describe('swipeKind', () => {
  it('waits for a few pixels, then takes a leftward movement and leaves scrolling and rightward ones alone', () => {
    expect(swipeKind(-3, 2, false)).toBe('undecided');
    expect(swipeKind(-20, 5, false)).toBe('swipe');
    expect(swipeKind(-5, 20, false)).toBe('other');
    expect(swipeKind(20, 0, false)).toBe('other'); // the edge swipe that opens the drawer
    expect(swipeKind(20, 0, true)).toBe('swipe'); // closing an open row
  });
});

describe('swipeOffset and settlesOpen', () => {
  it('stays between closed and fully open, and opens past half way', () => {
    expect(swipeOffset(false, -30)).toBe(-30);
    expect(swipeOffset(false, -500)).toBe(-ACTION_WIDTH);
    expect(swipeOffset(false, 40)).toBe(0);
    expect(swipeOffset(true, 40)).toBe(40 - ACTION_WIDTH);
    expect(settlesOpen(-ACTION_WIDTH / 2 - 1)).toBe(true);
    expect(settlesOpen(-ACTION_WIDTH / 2 + 1)).toBe(false);
  });
});
