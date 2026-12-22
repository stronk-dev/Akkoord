import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseSong } from '../song/parse.ts';
import { statusFromText } from '../song/edit.ts';
import { buildMock, exampleDates, isExampleId, sectionsOf, EX, EX_BASE, SONGS, type SongTexts } from './tourmockdata.ts';

const root = new URL('../../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
// The same files tourmocksongs.ts puts in the bundle.
const texts: SongTexts = {
  zomerregen: read('testdata/songs/zomerregen.txt'), nachtbus: read('testdata/scat/nachtbus.txt'),
  fietsen: read('testdata/align/fietsen.txt'), lantaarn: read('testdata/align/lantaarn.txt'),
  kortjakje: read('internal/samples/songs/2-kortjakje.txt'), susanna: read('internal/samples/songs/3-oh-susanna.txt'),
};
const nl = JSON.parse(read('web/i18n/nl.json')) as Record<string, string>;
const w = (k: string) => { assert.ok(k in nl, 'missing nl key ' + k); return nl[k] };
const today = new Date(2026, 11, 22, 10); // a Tuesday
const mock = () => buildMock(texts, today, w, { id: 7, name: 'Jij' });

test('the example songs parse into the design’s six, with status, key and sections (golden)', () => {
  const m = mock();
  const got = m.docs.map(d => {
    const s = parseSong(d.body);
    return { title: s.title, artist: s.artist, key: s.meta.key, tempo: s.meta.tempo ?? '', status: statusFromText(s.meta.status), sections: s.sections.map(x => x.name), chords: s.chords, warnings: s.warnings };
  });
  const file = new URL('testdata/tour/voorbeeld.golden.json', root), out = JSON.stringify(got, null, 1) + '\n';
  if (process.env.UPDATE || !existsSync(file)) { mkdirSync(new URL('testdata/tour/', root), { recursive: true }); writeFileSync(file, out) }
  assert.equal(out, readFileSync(file, 'utf8'), 'the example songs differ from testdata/tour/voorbeeld.golden.json (UPDATE=1 to accept)');
  assert.deepEqual(got.map(g => [g.title, g.key, g.status]), [['Zomerregen', 'Am', 'klaar'], ['Kortjakje', 'C', 'klaar'], ['Oh Susanna', 'G', 'klaar'],
    ['Nachtbus', 'Em', 'oefenen'], ['Fietsen', 'Am', 'uitzoeken'], ['Lantaarn', 'G', 'suggestie']]);
  for (const g of got) assert.ok(g.sections.length >= 2 && g.chords.length >= 2, g.title + ' has a sheet');
  // Oh Susanna is written in C and shown in G: the chords moved with it.
  assert.ok(got[2].chords.includes('G') && got[2].chords.includes('D') && !got[2].chords.includes('F'), got[2].chords.join());
});

test('no test-file metadata or person name reaches an example', () => {
  const m = mock(), all = JSON.stringify(m);
  for (const leak of ['Joris', 'Merel', 'De Testband', 'example.invalid', 'ISRC', 'MusicBrainz', 'Credits', 'Notities', 'Akkoord testset'])
    assert.ok(!all.includes(leak), 'leaks ' + leak);
  assert.equal(sectionsOf('Title: x\nKey: C\n\n[A]\nC\nla\n'), '[A]\nC\nla\n');
  // People are named by their role (leader, 22 Dec); the only real name is Jij.
  assert.deepEqual(m.people.map(p => p.name), ['Zanger (voorbeeld)', 'Gitarist (voorbeeld)', 'Bassist (voorbeeld)', 'Drummer (voorbeeld)']);
  for (const x of m.messages) assert.match(x.author_name, /\(voorbeeld\)$/);
});

test('every example is marked and carries an id the server never hands out', () => {
  const m = mock();
  const objs = [...m.docs, ...m.infos, m.set, m.rehearsal, m.gig, m.session, ...m.takes, m.fanTake, ...m.messages, m.topic, m.notice, m.suggestion, ...m.entries, ...m.gear.items, ...m.work, ...m.people, m.jam, m.card];
  for (const o of objs) {
    assert.equal((o as { example?: boolean }).example, true, JSON.stringify(o).slice(0, 80));
    const vb = (o as { vb?: string }).vb;
    if (vb !== undefined) assert.match(vb, /^vb-/);
    if ('id' in o && typeof o.id === 'number') assert.ok(isExampleId(o.id), 'id ' + o.id);
  }
  assert.ok(EX_BASE > 2 ** 52 && EX.jam + 100 <= Number.MAX_SAFE_INTEGER);
  assert.ok(!isExampleId(1) && !isExampleId(123456) && isExampleId(EX.nachtbus) && isExampleId(String(EX.set)));
  // An example points only at examples: the set, the takes and the worklist name example songs.
  const songIds = new Set(m.docs.map(d => d.id));
  for (const it of m.set.items) assert.ok(songIds.has(it.song));
  for (const it of m.work) assert.ok(songIds.has(it.song));
  for (const c of m.session.chapters) assert.ok(songIds.has(c.song));
});

test('dates count from today: rehearsal next Thursday, gig a Saturday three weeks out, session last Thursday', () => {
  const d = exampleDates(today);
  assert.deepEqual(d, { rehearsal: '2026-12-24', gig: '2027-01-09', session: '2026-12-17', friday: '2026-12-25', today: '2026-12-22' });
  // On a Thursday the rehearsal is next week's, the session last week's.
  const thu = exampleDates(new Date(2026, 11, 24, 9));
  assert.equal(thu.rehearsal, '2026-12-31');
  assert.equal(thu.session, '2026-12-17');
  for (const day of [new Date(2027, 0, 1), new Date(2027, 5, 15), new Date(2027, 2, 28)]) {
    const x = exampleDates(day);
    assert.equal(new Date(x.rehearsal + 'T12:00').getDay(), 4);
    assert.equal(new Date(x.gig + 'T12:00').getDay(), 6);
    assert.ok(x.rehearsal > x.today && x.gig > x.rehearsal && x.session < x.today);
  }
});

test('the set lasts 14 minutes and the pot comes to € 243', () => {
  const m = mock();
  const secs = Object.values(m.set.timing).reduce((n, t) => { const [mm, ss] = t.duration.split(':').map(Number); return n + mm * 60 + ss }, 0);
  assert.equal(secs, 14 * 60);
  const net = m.entries.reduce((n, e) => n + (e.kind === 'inkomst' ? e.amount : -e.amount), 0);
  assert.equal(net, 24300);
  // Guitarist kan and drummer niet on the rehearsal; the drummer cannot make the gig either (9.5).
  assert.equal(m.availability.length, 3);
  assert.deepEqual(m.availability.filter(a => a.day === m.gig.day).map(a => [a.member, a.answer]), [[EX.drummer, 'niet']]);
  // Verrekenen: the guitarist pays the drummer back his € 12 of strings (10.3).
  assert.deepEqual(m.money.suggestion, [{ from: EX.guitarist, to: EX.drummer, amount: 1200 }]);
  assert.equal(m.entries.find(e => e.id === EX.gage)?.event, EX.gig);
  // The categories the server knows (internal/store/pot.go potCats), so the Pot labels them as its own.
  const cats: Record<string, string[]> = { inkomst: ['gage', 'inkomst'], kosten: ['oefenruimte', 'gear', 'studio', 'rijden', 'gedeeld', 'overig'] };
  for (const e of m.entries) assert.ok(cats[e.kind]?.includes(e.category), e.kind + ' ' + e.category);
  assert.deepEqual(SONGS.map(s => s.title), m.docs.map(d => d.title));
});

test('the band chapters’ evening: the plan, what to bring, the Draaiboek and Invaller zoeken are examples only', () => {
  const m = mock();
  assert.deepEqual(m.plan.items.map(i => i.song), [EX.nachtbus, EX.fietsen]);
  assert.equal(m.plan.event.id, EX.rehearsal);
  assert.deepEqual(m.needs.lines.map(l => [l.key, l.for[0].id]), [['basversterker', EX.bassist]]);
  assert.deepEqual({ load_in: m.gig.details.load_in, soundcheck: m.gig.details.soundcheck, set_start: m.gig.details.set_start }, { load_in: '18:30', soundcheck: '19:00', set_start: '21:00' });
  assert.equal(m.inval.can.ok, true);
  assert.deepEqual(m.inval.requests, []);
  for (const x of [m.plan, m.needs]) assert.equal((x as { example?: boolean }).example, true);
});
