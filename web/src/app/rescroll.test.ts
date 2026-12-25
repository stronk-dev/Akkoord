import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nudge, PANES } from './rescroll.ts';

function pane(overflowY: string, top: number) {
  const seen: string[] = [];
  const el = {
    style: { overflowY },
    scrollTop: top,
    get offsetHeight() { seen.push(el.style.overflowY); return 500 },
  };
  return { el, seen };
}

test('a nudge lays the pane out once without overflow, then gives back its own inline style', () => {
  const { el, seen } = pane('', 120);
  nudge(el);
  assert.deepEqual(seen, ['hidden']);
  assert.equal(el.style.overflowY, '');
});

test('a pane with an inline overflow keeps it, and its scroll position stays', () => {
  const { el } = pane('auto', 340);
  nudge(el);
  assert.equal(el.style.overflowY, 'auto');
  assert.equal(el.scrollTop, 340);
});

test('a scroll position lost on the way is put back', () => {
  const el = { style: { overflowY: '' }, _top: 200, get scrollTop() { return this._top }, set scrollTop(v: number) { this._top = v }, get offsetHeight() { this._top = 0; return 1 } };
  nudge(el);
  assert.equal(el.scrollTop, 200);
});

test('the watched panes are the list panes of the app shell', () => {
  for (const p of ['.tkmain', '.tkside', '.rl-body', '.slist', '.setl', '.recm']) assert.ok(PANES.split(',').includes(p), p);
});
