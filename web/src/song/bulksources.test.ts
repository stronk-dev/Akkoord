import test from 'node:test';
import assert from 'node:assert/strict';
import { BULK_SERVICES, bulkEdit, changesOf, estimate, lookUp, openSlots, pacer, skipOf, titleSuggestion, withoutSources, RETRY_MS, type Answer } from './bulksources.ts';
import { parseSong } from './parse.ts';

const track = 'https://open.spotify.com/track/1a2b3c4d5e6f7g8h9i0jkl';
const deezer = 'https://www.deezer.com/track/3135556';
const video = 'https://www.youtube.com/watch?v=a234567890b';
const mbid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const isrc = 'NLA1X2600001';
const body = (head: string, title = 'Grijze middag', artist = 'Juni') =>
  `Title: ${title}\n${artist ? 'Artist: ' + artist + '\n' : ''}${head}\n[Couplet]\nG   D\nOp de dijk\n`;
const song = (head: string, title?: string, artist?: string) => parseSong(body(head, title, artist));
const ok = (results: object[], warnings?: string[]): Answer => ({ ok: true, status: 200, results: results as Answer['results'], warnings });

test('which songs a run looks up, and why it skips the others', () => {
  assert.equal(skipOf(song('Bronnen: geen'), BULK_SERVICES), 'geen');
  assert.equal(skipOf(song('Link: ' + track + '\nLink: ' + deezer + '\nMusicBrainz: ' + mbid), BULK_SERVICES), 'compleet');
  assert.equal(skipOf(song('Link: ' + track), BULK_SERVICES), '');
  assert.deepEqual(openSlots(song('Link: ' + track), BULK_SERVICES), ['musicbrainz', 'deezer']);
  // YouTube alone does not count as complete: it is never searched in bulk.
  assert.deepEqual(openSlots(song('Link: ' + video), ['deezer']), ['deezer']);
});

test('Zonder bronnen: no service linked and lookups allowed', () => {
  assert.equal(withoutSources(song('')), true);
  assert.equal(withoutSources(song('Cover: https://coverartarchive.org/release/12345678-1234-1234-1234-123456789012/front')), true);
  assert.equal(withoutSources(song('Link: ' + video)), false);
  assert.equal(withoutSources(song('MusicBrainz: ' + mbid)), false);
  assert.equal(withoutSources(song('Bronnen: geen')), false);
});

test('a title search offers only an exact artist and title match, as waarschijnlijk', () => {
  const s = song('');
  const rows = [
    { source: 'Deezer', title: 'Grijze middag (live)', artist: 'Juni', deezer: 1 },
    { source: 'Deezer', title: 'Grijze Middag', artist: 'JUNI', deezer: 3135556, isrc },
  ];
  const got = titleSuggestion('deezer', rows, s)!;
  assert.equal(got.value, deezer);
  assert.equal(got.match, 'waarschijnlijk');
  assert.equal(got.via, 'zoeken');
  assert.equal(titleSuggestion('deezer', rows.slice(0, 1), s), null);
  // The same ISRC as the song already has: an id chain, zeker.
  assert.equal(titleSuggestion('deezer', rows, s, isrc)!.match, 'zeker');
  // No artist: a title alone is too weak.
  assert.equal(titleSuggestion('deezer', rows, song('', 'Grijze middag', '')), null);
});

test('a run asks the song\'s ids first, then searches only what is still missing', async () => {
  const calls: object[] = [];
  const ask = async (service: string, q: object) => {
    calls.push({ service, ...q });
    if (service === 'ids') return ok([
      { source: 'Deezer', title: 'Grijze middag', artist: 'Juni', deezer: 3135556, isrc, via: 'spotify', match: 'zeker' },
      { source: 'YouTube', title: 'Grijze middag', artist: 'Juni', youtube: video, via: 'musicbrainz', match: 'zeker' },
    ]);
    return ok([{ source: 'MusicBrainz', title: 'Grijze middag', artist: 'Juni', mbid, isrc }]);
  };
  const f = await lookUp(song('Link: ' + track), BULK_SERVICES, ask);
  assert.deepEqual(calls.map(c => (c as { service: string }).service), ['ids', 'musicbrainz']);
  assert.deepEqual(calls[0], { service: 'ids', ids: { spotify: '1a2b3c4d5e6f7g8h9i0jkl' } });
  assert.deepEqual(f.suggestions.map(s => [s.slot, s.match]), [['deezer', 'zeker'], ['musicbrainz', 'zeker']]);
  // No YouTube in bulk, even when an id lookup knows one.
  assert.ok(!f.suggestions.some(s => s.slot === 'youtube'));
});

test('a song without ids gets title searches only; no artist means no search', async () => {
  const calls: string[] = [];
  const ask = async (service: string, q: { title?: string }) => { calls.push(service + ':' + (q.title || '')); return ok([]) };
  await lookUp(song(''), ['musicbrainz', 'deezer'], ask);
  assert.deepEqual(calls, ['musicbrainz:Grijze middag', 'deezer:Grijze middag']);
  calls.length = 0;
  await lookUp(song('', 'Grijze middag', ''), ['musicbrainz'], ask);
  assert.deepEqual(calls, []);
});

test('a stop ends the run before the next request', async () => {
  let n = 0;
  const f = await lookUp(song(''), BULK_SERVICES, async () => (++n > 1 ? null : ok([])));
  assert.equal(f.stopped, true);
  assert.deepEqual(f.searched, ['musicbrainz']);
});

test('pacing: one service waits its gap, a 429 waits and tries again, a stop asks nothing', async () => {
  let t = 0;
  const slept: number[] = [];
  const answers = [ok([]), { ok: false, status: 429, results: [] }, ok([]), ok([])];
  let stop = false;
  const sent: number[] = [];
  const ask = pacer(async () => { sent.push(t); return answers.shift()! }, { now: () => t, sleep: async ms => { slept.push(ms); t += ms }, stopped: () => stop });
  await ask('musicbrainz', {});
  await ask('ids', {}); // shares MusicBrainz's clock
  assert.deepEqual(slept, [1100, RETRY_MS]);
  assert.deepEqual(sent, [0, 1100, 1100 + RETRY_MS]);
  await ask('deezer', {});
  assert.equal(sent.length, 4);
  stop = true;
  assert.equal(await ask('spotify', {}), null);
  assert.equal(sent.length, 4);
});

test('one text change per song: links after the source lines, the ISRC once, a label', () => {
  const b = body('Link: ' + track);
  const s = parseSong(b);
  const taken = [
    { slot: 'deezer' as const, value: deezer, isrc, match: 'zeker' as const, via: 'spotify' },
    { slot: 'musicbrainz' as const, value: mbid, isrc, match: 'zeker' as const, via: 'spotify' },
  ];
  assert.equal(changesOf(taken, s).length, 2);
  const e = bulkEdit(b, s, taken)!;
  assert.equal(e.body, b.replace('Link: ' + track + '\n', `Link: ${track}\nLink: ${deezer}\nMusicBrainz: ${mbid}\nISRC: ${isrc}\n`));
  assert.equal(e.label, 'Bronnen: Deezer, MusicBrainz gekoppeld · via Spotify-link');
  // A track's ISRC comes along when no MusicBrainz is taken.
  assert.ok(bulkEdit(b, s, taken.slice(0, 1))!.body.includes('ISRC: ' + isrc));
  // Already there: nothing to save.
  assert.equal(bulkEdit(e.body, parseSong(e.body), taken), null);
  // Mixed ways: no "via" in the label.
  assert.equal(bulkEdit(b, s, [taken[0], { ...taken[1], via: 'zoeken' }])!.label, 'Bronnen: Deezer, MusicBrainz gekoppeld');
});

test('estimate counts requests of the songs a run looks up', () => {
  assert.equal(estimate([song('Bronnen: geen'), song('')], BULK_SERVICES), 4);
  assert.equal(estimate([song('Link: ' + track)], BULK_SERVICES), 4);
});

test('a song\'s sources are written in column order, whatever order they were found in', () => {
  const b = body('');
  const e = bulkEdit(b, parseSong(b), [
    { slot: 'musicbrainz', value: mbid, isrc, match: 'waarschijnlijk', via: 'zoeken' },
    { slot: 'deezer', value: deezer, isrc, match: 'waarschijnlijk', via: 'zoeken' },
  ])!;
  assert.ok(e.body.includes(`Artist: Juni\nLink: ${deezer}\nMusicBrainz: ${mbid}\nISRC: ${isrc}\n\n[Couplet]`), e.body);
  assert.equal(e.label, 'Bronnen: Deezer, MusicBrainz gekoppeld · via zoeken');
});
