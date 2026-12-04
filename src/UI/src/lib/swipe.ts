/**
 * Recognizes a swipe to the right that starts at the left edge of the screen, the gesture that opens a drawer menu on
 * iOS. Plain functions with no DOM in them, so the rules are unit-tested; `App.svelte` feeds it touch coordinates.
 *
 * It fires once per touch, when the finger has moved far enough to the right and the movement is mostly horizontal. A
 * touch that turns out to be a vertical scroll is dropped, so scrolling a list near the left edge never opens the menu.
 */
export interface EdgeSwipeOptions {
  /** How close to the left edge (px) a touch must start. The system's own back gesture takes the first ~20px. */
  edge?: number;
  /** How far right (px) the finger must travel. */
  distance?: number;
  /** The most vertical travel allowed, as a share of the horizontal travel (0.6 is about 31 degrees). */
  slope?: number;
}

export interface EdgeSwipe {
  start(x: number, y: number): void;
  /** Returns true exactly once, on the move that completes the gesture. */
  move(x: number, y: number): boolean;
  end(): void;
}

export function createEdgeSwipe(options: EdgeSwipeOptions = {}): EdgeSwipe {
  const { edge = 56, distance = 56, slope = 0.6 } = options;
  let origin: { x: number; y: number } | null = null;

  return {
    start(x, y) {
      origin = x <= edge ? { x, y } : null;
    },
    move(x, y) {
      if (origin === null) return false;
      const dx = x - origin.x;
      const dy = Math.abs(y - origin.y);
      if (dx < 0 || (dy > distance / 2 && dy > dx * slope)) {
        origin = null; // going left, or a vertical scroll: not this gesture
        return false;
      }
      if (dx >= distance && dy <= dx * slope) {
        origin = null; // fire once
        return true;
      }
      return false;
    },
    end() {
      origin = null;
    },
  };
}
