import { describe, expect, it } from 'vitest';

import { createEdgeSwipe } from './swipe';

/** Plays a touch: a start, some moves, and whether any of the moves completed the gesture. */
function play(
  swipe: ReturnType<typeof createEdgeSwipe>,
  start: [number, number],
  ...moves: [number, number][]
) {
  swipe.start(...start);
  const fired = moves.map((m) => swipe.move(...m));
  swipe.end();
  return fired.filter(Boolean).length;
}

describe('edge swipe', () => {
  it('fires once when a touch from the left edge travels far enough to the right', () => {
    expect(play(createEdgeSwipe(), [10, 300], [40, 304], [80, 306], [140, 310])).toBe(1);
  });

  it('does not fire for a touch that starts away from the edge', () => {
    expect(play(createEdgeSwipe(), [200, 300], [260, 300], [340, 300])).toBe(0);
  });

  it('does not fire when the finger has not travelled far enough', () => {
    expect(play(createEdgeSwipe(), [10, 300], [30, 300], [50, 300])).toBe(0);
  });

  it('does not fire for a vertical scroll that starts at the edge', () => {
    expect(play(createEdgeSwipe(), [10, 300], [14, 360], [20, 440], [90, 520])).toBe(0);
  });

  it('does not fire for a mostly diagonal drag', () => {
    expect(play(createEdgeSwipe(), [10, 300], [70, 420])).toBe(0);
  });

  it('does not fire for a swipe to the left', () => {
    expect(play(createEdgeSwipe(), [10, 300], [-30, 300], [90, 300])).toBe(0);
  });

  it('forgets a dropped touch, and recognizes the next one', () => {
    const swipe = createEdgeSwipe();
    expect(play(swipe, [10, 300], [14, 500])).toBe(0);
    expect(play(swipe, [12, 300], [100, 300])).toBe(1);
  });

  it('fires only once per touch, however long the finger keeps moving', () => {
    expect(play(createEdgeSwipe(), [10, 300], [80, 300], [150, 300], [220, 300])).toBe(1);
  });

  it('can be tuned', () => {
    const swipe = createEdgeSwipe({ edge: 100, distance: 30 });

    expect(play(swipe, [90, 300], [130, 300])).toBe(1);
  });
});
