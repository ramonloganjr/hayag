import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Text and controls must meet WCAG 2.2 AA in both themes. Measured from the real stylesheet. */
const css = readFileSync('src/styles/global.css', 'utf8');
const block = (start: string) => {
  const from = css.indexOf(start);
  return Object.fromEntries([...css.slice(from, css.indexOf('}', from)).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
};
const light = block(':root {');
const themes = { light, dark: { ...light, ...block(":root[data-theme='dark'] {") } };

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe.each(Object.entries(themes))('%s theme', (_, c) => {
  it.each([
    ['ink', 'paper'],
    ['ink-2', 'paper'],
    ['ink-3', 'paper'],
    ['ink', 'wash'],
    ['ink-2', 'wash'],
    ['ink-3', 'wash'],
    ['ink', 'wash-2'],
    ['ink-2', 'wash-2'],
    ['accent', 'paper'],
    ['accent', 'wash'],
    ['accent', 'accent-wash'],
    ['on-accent', 'accent'],
    ['on-accent', 'accent-strong'],
    ['good', 'paper'],
    ['warn', 'paper'],
    ['bad', 'paper'],
    ['warn', 'warn-wash'],
    ['bad', 'bad-wash'],
    ['ink', 'mark-quote'],
  ])('%s on %s is readable', (text, surface) => {
    expect(contrast(c[text]!, c[surface]!)).toBeGreaterThanOrEqual(4.5);
  });
  it('draws control borders strongly enough to see', () => {
    expect(contrast(c['line-strong']!, c['paper']!)).toBeGreaterThanOrEqual(3);
  });
});
