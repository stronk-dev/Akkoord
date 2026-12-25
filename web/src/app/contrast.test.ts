import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Non-text contrast (WCAG 1.4.11): the edge of a field and a status dot must reach 3:1
// against what surrounds them, in light and in dark (COH-11).
const shell = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
const root = /:root\{color-scheme:light dark;([^}]*)\}/.exec(shell)![1];
const token = (name: string): [string, string] => {
  const m = new RegExp(`--${name}:light-dark\\((#[0-9a-f]{6}),(#[0-9a-f]{6})\\)`).exec(root);
  assert.ok(m, '--' + name);
  return [m[1], m[2]];
};
const lum = (h: string) => {
  const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) };

test('a field\'s border reaches 3:1 on the page, a card and the desk, in both themes', () => {
  const field = token('field');
  for (const bg of ['bg', 'card', 'desk']) {
    const [l, d] = token(bg);
    assert.ok(ratio(field[0], l) >= 3, `light --field on --${bg}: ${ratio(field[0], l).toFixed(2)}`);
    assert.ok(ratio(field[1], d) >= 3, `dark --field on --${bg}: ${ratio(field[1], d).toFixed(2)}`);
  }
  assert.match(shell, /\nselect,input\{[^}]*border:1px solid var\(--field\)/);
  assert.match(shell, /\ntextarea\{[^}]*border:1px solid var\(--field\)/);
});

test('the suggestie dot reaches 3:1 on the page and a card, in both themes', () => {
  assert.match(shell, /\.st-suggestie\{background:var\(--maybe\)\}/);
  assert.match(shell, /\[data-status=suggestie\]\{--sti:var\(--maybe\)\}/);
  const maybe = token('maybe');
  for (const bg of ['bg', 'card']) {
    const [l, d] = token(bg);
    assert.ok(ratio(maybe[0], l) >= 3 && ratio(maybe[1], d) >= 3, '--maybe on --' + bg);
  }
});
