// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// WCAG contrast of the colour tokens in app.css, so a restyle cannot quietly make text unreadable: 4.5:1 for text,
// 3:1 for strokes and graphics.

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');

function tokens(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1]!, m[2]!]),
  );
}

const light = tokens(css.slice(0, css.indexOf('@media (prefers-color-scheme: dark)')));
const dark = { ...light, ...tokens(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'))) };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe.each([
  ['light', light],
  ['dark', dark],
])('colour tokens (%s)', (_name, t) => {
  const pair = (fg: string, bg: string) => contrast(t[fg]!, t[bg]!);

  it('text is readable on the page and on cards', () => {
    for (const fg of ['text', 'muted', 'accent-text']) {
      expect(pair(fg, 'bg'), `${fg} on bg`).toBeGreaterThanOrEqual(4.5);
      expect(pair(fg, 'surface'), `${fg} on surface`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('text on a filled accent or danger button is readable', () => {
    expect(pair('on-accent', 'accent-text'), 'on-accent on accent-text').toBeGreaterThanOrEqual(4.5);
    expect(pair('on-danger', 'danger'), 'on-danger on danger').toBeGreaterThanOrEqual(4.5);
  });

  it('strokes and marks can be seen against the page and cards', () => {
    expect(pair('faint', 'bg')).toBeGreaterThanOrEqual(3);
    expect(pair('faint', 'surface')).toBeGreaterThanOrEqual(3);
    expect(pair('on-accent', 'accent'), 'a check mark on the accent circle').toBeGreaterThanOrEqual(3);
  });
});
