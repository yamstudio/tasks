import type { Move } from '../data/rank';
import type { MenuItem } from './OverflowMenu.svelte';

const CHOICES: { move: Move; label: string }[] = [
  { move: 'top', label: 'To the top' },
  { move: 'up', label: 'Up one' },
  { move: 'down', label: 'Down one' },
  { move: 'bottom', label: 'To the bottom' },
];

/** A "Reorder" submenu with only the directions that do something, or nothing at all when the item cannot move. */
export function moveMenu(can: (move: Move) => boolean, onmove: (move: Move) => void): MenuItem[] {
  const children = CHOICES.filter((c) => can(c.move)).map((c) => ({
    label: c.label,
    onselect: () => onmove(c.move),
  }));
  return children.length === 0 ? [] : [{ label: 'Reorder', children }];
}
