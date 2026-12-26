import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTextField, typingKey, findAgain, sameField, caretOf, redrawnBlank, type FieldKey } from './keepview.ts';

const ta = (value: string, extra: Record<string, unknown> = {}) => ({ tagName: 'TEXTAREA', type: 'textarea', value, selectionStart: 2, selectionEnd: 4, selectionDirection: 'forward', ...extra });
const input = (value: string, type = 'text') => ({ tagName: 'INPUT', type, value, selectionStart: 1, selectionEnd: 1, selectionDirection: 'none' });

test('text fields: textareas and text-like inputs, not buttons or read-only ones', () => {
  assert.equal(isTextField(ta('')), true);
  assert.equal(isTextField(input('', 'search')), true);
  assert.equal(isTextField(input('', '')), true);
  assert.equal(isTextField(input('', 'checkbox')), false);
  assert.equal(isTextField({ tagName: 'BUTTON' }), false);
  assert.equal(isTextField(ta('', { readOnly: true })), false);
  assert.equal(isTextField(null), false);
});

test('typing keys keep the live watch; Enter in a one-line field, Escape and Tab end it', () => {
  const t = ta('x'), i = input('x');
  for (const key of ['a', ' ', '@', 'Backspace', 'Delete', 'ArrowLeft', 'Shift', 'Process']) assert.equal(typingKey({ key, target: t }), true, key);
  assert.equal(typingKey({ key: 'Enter', target: t }), true, 'a new line in a textarea');
  assert.equal(typingKey({ key: 'Enter', target: t, ctrlKey: true }), false, 'Ctrl+Enter sends');
  assert.equal(typingKey({ key: 'Enter', target: i }), false, 'Enter in a one-line field may submit');
  assert.equal(typingKey({ key: 'Escape', target: t }), false);
  assert.equal(typingKey({ key: 'Tab', target: t }), false);
  assert.equal(typingKey({ key: 'a', target: { tagName: 'BUTTON' } }), false, 'not in a field');
  assert.equal(typingKey({ key: 'a', target: { tagName: 'BODY' } }), false);
});

test('the field drawn anew: same kind and the very same text', () => {
  const lost = ta('Mooi intro @Ba');
  assert.equal(sameField(lost, ta('Mooi intro @Ba')), true);
  assert.equal(sameField(lost, lost), false, 'the same element is not drawn anew');
  assert.equal(sameField(lost, ta('')), false, 'a send emptied the field: a different field');
  assert.equal(sameField(lost, ta('Andere tekst')), false, 'another song\'s text');
  assert.equal(sameField(lost, input('Mooi intro @Ba') as any), false, 'another kind of control');
  assert.equal(sameField(lost, null), false);
});

test('the caret survives leaving the page; a field without one gives none', () => {
  assert.deepEqual(caretOf(ta('abcdef')), [2, 4, 'forward']);
  assert.equal(caretOf({ ...input('3', 'number'), selectionStart: null }), null);
  const throwing = { tagName: 'INPUT', type: 'number', value: '3', get selectionStart(): number { throw new Error('no caret') }, selectionEnd: null };
  assert.equal(caretOf(throwing as any), null);
});

const root = (map: Record<string, unknown[]>) => ({
  querySelector: (s: string) => map[s]?.[0] ?? null,
  querySelectorAll: (s: string) => map[s] ?? [],
});

test('found again by selector, by shape and place, or by its text', () => {
  const a = ta('een'), b = ta('twee'), c = ta('drie');
  const bySel: FieldKey = { sel: '#cmField', scope: '', shape: 'textarea', index: 0, count: 1 };
  assert.equal(findAgain(bySel, root({ '#cmField': [a] }), 'een'), a);
  const twoSel: FieldKey = { sel: '#list textarea[name="c"]', scope: '#list', shape: 'textarea.rc', index: 1, count: 3 };
  assert.equal(findAgain(twoSel, root({ '#list textarea[name="c"]': [a, b] }), 'twee'), b, 'two match the selector: the one with the text');
  const byShape: FieldKey = { sel: null, scope: '#list', shape: 'textarea.rc', index: 1, count: 3 };
  assert.equal(findAgain(byShape, root({ '#list textarea.rc': [a, b, c] }), 'twee'), b, 'same place among as many');
  const d = ta('twee');
  assert.equal(findAgain(byShape, root({ '#list textarea.rc': [a, c, d, ta('vier')] }), 'twee'), d, 'a row more: the only one with the text');
  assert.equal(findAgain(byShape, root({ '#list textarea.rc': [ta('twee'), a, ta('twee'), c] }), 'twee'), null, 'two with the text and the count moved: none');
  assert.equal(findAgain({ sel: null, scope: '', shape: '', index: -1, count: 0 }, root({}), 'x'), null);
});

test('a field drawn again over what the person typed: only when the page drew the same starting text', () => {
  const lost = { ...ta('Kroeg'), defaultValue: '' };
  assert.equal(redrawnBlank(lost, { ...ta(''), defaultValue: '' }), true, 'drawn as first drawn, typed text gone');
  assert.equal(redrawnBlank({ ...ta(''), defaultValue: '' }, { ...ta(''), defaultValue: '' }), false, 'nothing typed: nothing to give back');
  assert.equal(redrawnBlank(lost, { ...ta('Kroegje'), defaultValue: 'Kroegje' }), false, 'the page drew another text (a bandmate saved this field)');
  assert.equal(redrawnBlank(lost, { ...ta('x'), defaultValue: '' }), false, 'the new field already holds other text');
  assert.equal(redrawnBlank(lost, { ...input(''), defaultValue: '' } as any), false, 'another kind of control');
  assert.equal(redrawnBlank(lost, lost), false);
});
