// J69: Opnames' Hele opnames and Jams en losse stukken (recsongs.ts), drawn as strings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wholesInOrder, wholesHtml, songsTabHtml, newestTake, type Overview, type OvWhole, type OvSong } from './recsongs.ts';

const whole = (id: number, day: string, pieces: number, edit = true): OvWhole => ({ id, night: `n${day}_avond_0`, name: `Avond ${id}`, day, by: 'Sanne', duration: 3600, pieces, edit, mine: edit, shared: false });
test('J69: whole recordings: what I still have to cut first, then the newest; three shown, the rest folded', () => {
  const ws = [whole(1, '2026-12-10', 4), whole(2, '2026-10-02', 0), whole(3, '2026-12-18', 3), whole(4, '2026-12-19', 0, false), whole(5, '2026-11-01', 2)];
  assert.deepEqual(wholesInOrder(ws).map(w => w.id), [2, 4, 3, 1, 5]);
  const ov: Overview = { songs: [], loose: [], wholes: ws, lid: true };
  const html = wholesHtml(ov, '');
  assert.equal((html.match(/data-whole=/g) ?? []).length, 5);
  assert.match(html, /Alle 5 hele opnames/);
  assert.match(html, /1 nog op te delen/, 'only what this member may cut counts as to do');
  assert.match(html, /href="\/opnames\/2\/bewerken" data-wedit="2"[^>]*>[^<]*<svg[^]*?Opdelen/);
  assert.doesNotMatch(html, /data-wedit="4"/, 'no Opdelen on someone else\'s recording');
  assert.ok(html.includes('href="/opnames/4" data-wopen="4"'));
  assert.ok(html.includes('href="/opnames/sessie/n2026-12-19_avond_0" data-session="4"'));
  const oct = wholesHtml(ov, 'okt');
  assert.deepEqual([...oct.matchAll(/data-whole="(\d+)"/g)].map(m => +m[1]), [2], 'a month in the search finds that evening');
});

test('J69: a jam without a song is a named piece, not a to-do', () => {
  const ov: Overview = { songs: [], wholes: [], lid: true, loose: [{ id: 9, name: 'Jam in E', day: '2026-10-02', by: 'Sanne', duration: 300, origin: 'repetitie', take: true, mine: true, event: 4 }] };
  const html = songsTabHtml({ ...ov, scope: 'loose' }, '', 360, true);
  assert.match(html, /Jams en losse stukken/); assert.match(html, /Ze mogen zo blijven/); assert.doesNotMatch(html, /Nog zonder liedje/);
  assert.match(html, /<a class="rs-ln" href="\/opnames\/9"[^>]*>Jam in E<\/a>/);
  assert.match(songsTabHtml(ov, 'jam', 360, true), /data-loose="9"/, 'a search finds it by its name');
});

const take = (id: number, day: string, origin = 'repetitie') => ({ id, key: `${id}:a`, chapter: 'a', day, by: 'Sanne', origin, rating: 0 });
const song = (id: number, title: string, takes: ReturnType<typeof take>[]): OvSong => ({ id, title, takes, last: takes.map(t => t.day).sort().at(-1) ?? '' });
test('S54: Per liedje shows the songs, not the whole recordings or jams; my evening still to cut stays as a to-do', () => {
  const ov: Overview = { scope: 'songs', counts: { songs: 1, whole: 2, loose: 1 }, lid: true,
    songs: [song(7, 'Zomerregen', [take(11, '2026-12-01'), take(12, '2026-12-20', 'thuis'), take(13, '2026-12-22', 'referentie')])],
    wholes: [whole(2, '2026-12-21', 0), whole(3, '2026-12-18', 3)],
    loose: [{ id: 9, name: 'Jam in E', day: '2026-10-02', by: 'Sanne', duration: 300, origin: 'repetitie', take: true, mine: true }] };
  const html = songsTabHtml(ov, '', 900, false);
  assert.deepEqual([...html.matchAll(/data-whole="(\d+)"/g)].map(m => +m[1]), [2], 'only the uncut evening of mine');
  assert.doesNotMatch(html, /data-loose=/, 'no jams under Per liedje');
  assert.match(html, /class="rs-card" role="listitem"><button type="button" class="rs-play" data-lplay="12"/, 'the card leads with the newest take (not the original)');
  assert.match(html, /aria-label="Nieuwste take van Zomerregen afspelen \([^)]+\)"/);
  assert.match(songsTabHtml(ov, 'jam', 900, false), /data-loose="9"/, 'a search still shows what else it found');
});
test('S54: the newest take is the band\'s, never the original; none, then no play button', () => {
  assert.equal(newestTake(song(1, 'A', [take(1, '2026-01-01'), take(2, '2026-02-01'), take(3, '2026-03-01', 'referentie')]))?.id, 2);
  assert.equal(newestTake(song(1, 'A', [take(3, '2026-03-01', 'referentie')])), undefined);
  const html = songsTabHtml({ scope: 'songs', lid: true, loose: [], songs: [song(1, 'Alleen origineel', [take(3, '2026-03-01', 'referentie')])] }, '', 900, false);
  assert.doesNotMatch(html, /data-lplay/); assert.match(html, /rs-noplay/);
});

// S88 (A1 proposal 1G): Verder werken and Archief come back in Opnames → Liedjes, without the session mode.
import { draftsOf, draftsHtml, archiveHtml, type OvArchived } from './recsongs.ts';
test('S88: Verder werken lists my interrupted upload and a cut not (fully) shared, nothing else', () => {
  const row = (id: number, f: Record<string, unknown>) => ({ id, name: `Opname ${id}`, day: `2026-12-${10 + id}`, state: 'draft', kind: 'session', visibility: 'private', chapters: 0, group: `n2026-12-${10 + id}_avond_0`, ...f });
  const rows = [
    row(1, { state: 'uploading', group: 'l' }), // broke off on the train
    row(2, { chapters: 3 }), // cut, nothing shared yet
    row(3, { state: 'published', chapters: 4 }), // shared, one piece still not
    row(4, { state: 'published', chapters: 2 }), // shared, one piece changed since
    row(5, { state: 'published', chapters: 2 }), // everything shared: done
    row(6, {}), // uncut: Hele opnames already says Nog op te delen
    row(7, { take: true, state: 'published', visibility: 'band', chapters: 1 }),
    row(8, { chapters: 2, archived: true }),
    row(9, { chapters: 2, sample: true }),
    row(10, { kind: 'backing', group: 'l' }), // a song track is not unfinished work
    row(11, { kind: 'home', group: 'l' }), // a home take: Per liedje and Jams list it already
  ];
  const groups: Record<string, { recordings?: { id: number; unpublished?: number; changed?: number }[] }> = {
    [rows[2].group]: { recordings: [{ id: 3, unpublished: 1 }] },
    [rows[3].group]: { recordings: [{ id: 4, changed: 1 }] },
    [rows[4].group]: { recordings: [{ id: 5 }] },
  };
  const ds = draftsOf(rows, groups);
  assert.deepEqual(ds.map(d => d.id), [4, 3, 2, 1], 'newest first');
  const html = draftsHtml(ds);
  assert.match(html, /Verder werken/); assert.match(html, /<span class="rs-n">4<\/span>/); assert.doesNotMatch(html, / open>/, 'folded unless the member opened it');
  assert.match(draftsHtml(ds, true), /id="rsDrafts" open>/);
  assert.match(html, /href="\/opnames\/1"[^>]*data-draft="1"/, 'an interrupted upload opens its upload page');
  assert.match(html, /href="\/opnames\/2\/bewerken"[^>]*data-draft="2"/, 'a cut opens the editor');
  assert.match(html, /Onderbroken/); assert.match(html, /1 stuk nog niet gedeeld/); assert.match(html, /1 gewijzigd sinds delen/); assert.match(html, /Nog niets gedeeld/);
  assert.equal(draftsHtml([]), '', 'nothing unfinished: no section at all');
  assert.doesNotMatch(draftsHtml([{ id: 1, name: '<b>x</b>', day: '2026-12-11', state: 'uploading', unpublished: 0, changed: 0 }]), /<b>x<\/b>/, 'names are escaped');
});
test('S88: Archief (n) folded at the foot, each night with who archived it and Terughalen', () => {
  const a: OvArchived[] = [{ key: 'n2026-11-12_avond_4', title: 'do 12 nov 2026 · avond · Repetitie', by: 'Sanne', at: Date.UTC(2026, 11, 1, 12), takes: 6 }];
  assert.equal(archiveHtml(0, false, null, false), '', 'an empty archive draws nothing');
  const shut = archiveHtml(3, false, null, false);
  assert.match(shut, /aria-expanded="false"[^>]*data-oarch/); assert.match(shut, /Archief/); assert.match(shut, /<span class="rs-n">3<\/span>/);
  assert.match(shut, /avonden die de band niet meer nodig heeft/); assert.doesNotMatch(shut, /data-ounarch/);
  const open = archiveHtml(1, true, a, false);
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /href="\/opnames\/sessie\/n2026-11-12_avond_4\?deel=opnames"/);
  assert.match(open, /Gearchiveerd door Sanne op 1 dec/); assert.match(open, /6 takes/);
  assert.match(open, /<button[^>]*data-ounarch="n2026-11-12_avond_4"[^>]*>[^]*Terughalen/);
  assert.match(archiveHtml(41, true, a, true), /data-oarchmore/, 'more than one page: Meer uit het archief');
  assert.match(archiveHtml(1, true, null, false), /Laden/, 'opened before the list is in');
});
