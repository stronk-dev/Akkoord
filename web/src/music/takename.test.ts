import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takeName, subtitleOf, takeLine } from './takename.ts';

const songs: Record<number, string> = { 1: 'Mr Magic', 2: 'Havenlicht' };
const of = (id: number) => songs[id];

test('mapped with a subtitle: the song is the title, the own title the subtitle', () => {
  assert.deepEqual(takeName({ song: 1, title: 'warmup' }, of), { title: 'Mr Magic', subtitle: 'warmup' });
  assert.deepEqual(takeName({ song: 1, title: '  eerste poging ' }, of), { title: 'Mr Magic', subtitle: 'eerste poging' });
  assert.equal(takeLine(takeName({ song: 1, title: 'warmup' }, of)), 'Mr Magic · warmup');
});

test('mapped without a subtitle', () => {
  assert.deepEqual(takeName({ song: 1, title: '' }, of), { title: 'Mr Magic', subtitle: '' });
  assert.deepEqual(takeName({ song: 1 }, of), { title: 'Mr Magic', subtitle: '' });
  assert.equal(takeLine(takeName({ song: 1 }, of)), 'Mr Magic');
});

test('a title equal to the song is no subtitle (never "Mr Magic: Mr Magic")', () => {
  assert.deepEqual(takeName({ song: 1, title: 'Mr Magic' }, of), { title: 'Mr Magic', subtitle: '' });
  assert.deepEqual(takeName({ song: 1, title: 'mr magic ' }, of), { title: 'Mr Magic', subtitle: '' });
});

test('a title prefixed by the song gives what follows', () => {
  assert.equal(subtitleOf('Mr Magic: warmup', 'Mr Magic'), 'warmup');
  assert.equal(subtitleOf('Mr Magic (na de pauze)', 'Mr Magic'), 'na de pauze');
  assert.equal(subtitleOf('Mr Magic - take 2', 'Mr Magic'), 'take 2');
  assert.equal(subtitleOf('Mr Magic · 2', 'Mr Magic'), '2');
  assert.equal(subtitleOf('Mr Magician', 'Mr Magic'), 'Mr Magician', 'a longer word is not a prefix');
  assert.equal(subtitleOf('Mr Magic:', 'Mr Magic'), '');
});

test('unmapped: the own title is the name, else a fallback', () => {
  assert.deepEqual(takeName({ title: 'Superstition' }, of), { title: 'Superstition', subtitle: '' });
  assert.deepEqual(takeName({ title: '' }, of), { title: 'Zonder titel', subtitle: '' });
  assert.deepEqual(takeName({ title: ' ' }, of, 'Zonder titel · 12:34'), { title: 'Zonder titel · 12:34', subtitle: '' });
  assert.deepEqual(takeName({ song: 99, title: 'Jam' }, of), { title: 'Jam', subtitle: '' }, 'an unknown song counts as not linked');
});

test('a renamed song follows; the old name becomes no subtitle only when it was the same', () => {
  const renamed = (id: number) => ({ 1: 'Mister Magic' } as Record<number, string>)[id];
  assert.deepEqual(takeName({ song: 1, title: '' }, renamed), { title: 'Mister Magic', subtitle: '' });
  assert.deepEqual(takeName({ song: 1, title: 'warmup' }, renamed), { title: 'Mister Magic', subtitle: 'warmup' });
});
