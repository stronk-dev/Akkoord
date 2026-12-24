import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_FILTER, cleanFilter, filterActive, filterCount, fadeWhy, whySaid, partState, facesOf, bestCan, listOf, fadedHead, filterRoles, type PlanFilter } from './plannerpure.ts';
import type { Answer, Part } from './quorum.ts';

// The fictional band of the G24 mock: Jules plays drums too, Noor and Bram both sing.
const M = [
  { id: 1, roles: ['zang', 'toetsen'] }, { id: 2, roles: ['bas', 'zang'] }, { id: 3, roles: ['gitaar', 'drums'] },
  { id: 4, roles: ['drums'] }, { id: 5, roles: ['trombone', 'gitaar'] }];
const A: Record<string, Answer> = {
  '1 2027-01-09 avond': 'kan', '2 2027-01-09 avond': 'kan', '3 2027-01-09 avond': 'kan', '4 2027-01-09 avond': 'kan',
  '1 2027-01-12 avond': 'kan', '4 2027-01-12 avond': 'kan', '3 2027-01-12 avond': 'misschien',
  '1 2027-01-16 avond': 'kan', '2 2027-01-16 avond': 'kan', '3 2027-01-16 avond': 'kan', '4 2027-01-16 avond': 'niet',
  '1 2027-01-13 avond': 'niet',
};
const answerOf = (m: number, d: string, p: Part) => A[`${m} ${d} ${p}`];
const F: PlanFilter = { min: 3, roles: ['drums', 'bas'], parts: ['avond'] };

test('no filter by default: nothing is active and nothing fades', () => {
  assert.equal(filterActive(NO_FILTER), false);
  assert.equal(filterCount(NO_FILTER), 0);
  assert.equal(fadeWhy(NO_FILTER, M, answerOf, '2027-01-13', 'avond'), null);
  assert.equal(fadeWhy(NO_FILTER, M, answerOf, '2027-01-14', 'middag'), null);
});

test('the filter counts each criterion once', () => {
  assert.equal(filterActive(F), true);
  assert.equal(filterCount(F), 3);
  assert.equal(filterCount({ ...NO_FILTER, min: 2 }), 1);
  assert.equal(filterCount({ ...NO_FILTER, parts: ['middag'] }), 1);
});

test('a part fails the filter with its reason: day part, too few, a role not covered', () => {
  assert.deepEqual(fadeWhy(F, M, answerOf, '2027-01-09', 'middag'), { kind: 'part' });
  assert.deepEqual(fadeWhy(F, M, answerOf, '2027-01-12', 'avond'), { kind: 'min', can: 2, min: 3 });
  // Three can, but nobody who plays bas.
  assert.deepEqual(fadeWhy({ ...F, min: 0 }, M, answerOf, '2027-01-12', 'avond'), { kind: 'roles', missing: ['bas'], niet: [], players: 1 });
  assert.equal(fadeWhy(F, M, answerOf, '2027-01-09', 'avond'), null);
});

test('overlap counts: Finn\'s kan niet does not fade the date when Jules, who drums too, can', () => {
  assert.equal(fadeWhy(F, M, answerOf, '2027-01-16', 'avond'), null);
});

test('a stale kan counts as misschien (the caller passes the effective answer); misschien and silence never count', () => {
  const stale = (m: number, d: string, p: Part) => m === 4 && d === '2027-01-12' ? 'misschien' as Answer : answerOf(m, d, p);
  assert.deepEqual(fadeWhy({ ...NO_FILTER, min: 1, roles: ['drums'] }, M, stale, '2027-01-12', 'avond'), { kind: 'roles', missing: ['drums'], niet: [], players: 2 });
  assert.deepEqual(fadeWhy({ ...NO_FILTER, min: 1 }, M, answerOf, '2027-01-20', 'avond'), { kind: 'min', can: 0, min: 1 });
});

test('the reason in words: short for a desk cell, the sentence for the list and the tooltip (S61)', () => {
  const name = (id: number) => ['', 'Noor', 'Bram', 'Jules', 'Finn', 'Sam'][id];
  const and = (xs: string[]) => xs.join(' en ');
  const said = (w: Parameters<typeof whySaid>[0]) => whySaid(w, name, and);
  assert.deepEqual(said({ kind: 'part' }), { short: ['plf.whyPart'], full: ['plf.whyPartFull'] });
  assert.deepEqual(said({ kind: 'min', can: 2, min: 3 }), { short: ['plf.whyMin', { can: 2, min: 3 }], full: ['plf.whyMinFull', { can: 2, min: 3 }] });
  // Bram alone plays bas and cannot: the cell names him.
  const bram = fadeWhy({ ...NO_FILTER, roles: ['bas'] }, M, (m, d, p) => m === 2 ? 'niet' : answerOf(m, d, p), '2027-01-12', 'avond')!;
  assert.deepEqual(bram, { kind: 'roles', missing: ['bas'], niet: [2], players: 1 });
  assert.deepEqual(said(bram), { short: ['plf.whyOneNo', { name: 'Bram' }], full: ['plf.whyRolesNo1', { roles: 'bas', names: 'Bram' }] });
  // Two drummers, both cannot: the role, and both names in the sentence.
  const both = said({ kind: 'roles', missing: ['drums'], niet: [3, 4], players: 2 });
  assert.deepEqual(both, { short: ['plf.whyRoles', { roles: 'drums' }], full: ['plf.whyRolesNoN', { roles: 'drums', names: 'Jules en Finn' }] });
  // One of two drummers cannot, the other has not answered: the role, never one name.
  assert.deepEqual(said({ kind: 'roles', missing: ['drums'], niet: [4], players: 2 }).short, ['plf.whyRoles', { roles: 'drums' }]);
  // Nobody who plays it answered.
  assert.deepEqual(said({ kind: 'roles', missing: ['bas'], niet: [], players: 1 }).full, ['plf.whyRolesFull', { roles: 'bas' }]);
});

test('the state of a day part: past first, then an appointment, then the filter, then answers', () => {
  const base = { day: '2027-01-12', today: '2027-01-07', event: false, why: null, answered: true };
  assert.equal(partState({ ...base, day: '2027-01-06' }), 'past');
  assert.equal(partState({ ...base, event: true, why: { kind: 'part' } }), 'event');
  assert.equal(partState({ ...base, why: { kind: 'min', can: 1, min: 3 } }), 'fade');
  assert.equal(partState(base), 'answered');
  assert.equal(partState({ ...base, answered: false }), 'none');
  // Today is not past.
  assert.equal(partState({ ...base, day: '2027-01-07' }), 'answered');
});

test('faces in a fixed order: kan, misschien, kan niet, nog niet, the band\'s order inside each', () => {
  const f = facesOf(M, id => answerOf(id, '2027-01-12', 'avond'));
  assert.deepEqual(f.map(x => `${x.member.id}:${x.answer}`), ['1:kan', '4:kan', '3:misschien', '2:geen', '5:geen']);
  const g = facesOf(M, id => answerOf(id, '2027-01-16', 'avond'));
  assert.deepEqual(g.map(x => x.answer), ['kan', 'kan', 'kan', 'niet', 'geen']);
});

test('the phone count under a day is the most who can on a part that passes', () => {
  assert.equal(bestCan([{ can: 2, passes: true }, { can: 4, passes: false }]), 2);
  assert.equal(bestCan([{ can: 0, passes: true }, { can: 0, passes: true }]), 0);
  assert.equal(bestCan([{ can: 3, passes: true }, { can: 5, passes: true }]), 5);
});

test('the list: appointments on top, answered parts that pass, then the two folds', () => {
  const parts = [
    { day: '2027-01-07', part: 'avond' as Part, state: 'answered' as const },
    { day: '2027-01-14', part: 'avond' as Part, state: 'event' as const },
    { day: '2027-01-08', part: 'middag' as Part, state: 'none' as const },
    { day: '2027-01-09', part: 'avond' as Part, state: 'fade' as const },
    { day: '2027-01-06', part: 'avond' as Part, state: 'past' as const },
  ];
  const l = listOf(parts);
  assert.deepEqual(l.events.map(x => x.day), ['2027-01-14']);
  assert.deepEqual(l.rows.map(x => x.day), ['2027-01-07']);
  assert.deepEqual(l.none.map(x => x.day), ['2027-01-08']);
  assert.deepEqual(l.faded.map(x => x.day), ['2027-01-09']);
});

test('the role chips come from the members\' current roles; a stored role nobody plays is dropped', () => {
  assert.deepEqual(filterRoles(M), ['bas', 'drums', 'gitaar', 'toetsen', 'trombone', 'zang']);
  assert.deepEqual(filterRoles([{ id: 1, roles: ['Zang'] }, { id: 2, roles: ['zang '] }]), ['Zang']);
  const f = cleanFilter({ min: 9, roles: ['drums', 'harp', 'DRUMS'], parts: ['avond', 'ochtend'] }, filterRoles(M), M.length);
  assert.deepEqual(f, { min: 5, roles: ['drums'], parts: ['avond'] });
  assert.deepEqual(cleanFilter(undefined, [], 4), NO_FILTER);
  assert.deepEqual(cleanFilter({ min: -2, roles: 'x', parts: [] }, [], 4), NO_FILTER);
});

test('the fold\'s head counts what the fold lists: a part off by name, then the dates with a reason of their own', () => {
  const off = { kind: 'part' } as const, min = { kind: 'min', can: 1, min: 3 } as const;
  const faded = [
    ...Array.from({ length: 31 }, () => ({ part: 'middag' as Part, why: off })),
    ...Array.from({ length: 29 }, () => ({ part: 'avond' as Part, why: min })),
  ];
  assert.deepEqual(fadedHead(faded), { off: ['middag'], n: 29, part: 'avond' });
  assert.deepEqual(fadedHead(faded.slice(0, 31)), { off: ['middag'], n: 0, part: null });
  assert.deepEqual(fadedHead([{ part: 'middag', why: min }, { part: 'avond', why: min }]), { off: [], n: 2, part: null });
  assert.deepEqual(fadedHead([]), { off: [], n: 0, part: null });
});

// S96 B5 (leader 23 Dec, Q2: availability per dagdeel): one answer covers every live afspraak of its dagdeel.
test('one answer covers two dates: Geldt voor beide, or alle n, naming each by kind and time; never for one', async () => {
  const { coveredBy, coversSaid } = await import('./plannerpure.ts');
  const reh = { id: 1, kind: 'repetitie', start: '19:00', state: 'bevestigd' };
  const tryout = { id: 2, kind: 'optreden', start: '21:30', state: 'voorstel' };
  const late = { id: 3, kind: 'optreden', start: '23:00', state: 'optie' };
  const off = { id: 4, kind: 'repetitie', start: '20:00', state: 'geschrapt' };
  const name = (e: { kind: string; start?: string }) => [e.kind, e.start].filter(Boolean).join(' ');
  assert.deepEqual(coveredBy([reh]), [], 'one date: nothing to say');
  assert.deepEqual(coveredBy([reh, off]), [], 'a cancelled date is not covered');
  assert.deepEqual(coveredBy([tryout, reh]).map(e => e.id), [1, 2], 'in clock order');
  assert.equal(coversSaid([reh], name), null);
  assert.deepEqual(coversSaid([tryout, off, reh], name), ['firstday.coversBoth', { list: 'repetitie 19:00 · optreden 21:30' }]);
  assert.deepEqual(coversSaid([late, reh, tryout], name), ['firstday.coversAll', { n: 3, list: 'repetitie 19:00 · optreden 21:30 · optreden 23:00' }]);
  // Without a start the dagdeel's own time orders it (no time sorts by the given order, stably).
  assert.deepEqual(coveredBy([{ id: 5, kind: 'repetitie', state: 'bevestigd' }, { id: 6, kind: 'optreden', state: 'bevestigd' }]).map(e => e.id), [5, 6]);
});
