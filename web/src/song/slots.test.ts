import test from 'node:test';
import assert from 'node:assert/strict';
import { applySource, cascadeIDs, cleanLink, hitIDs, localSuggestions, linkSlot, linkedBy, pickedSuggestions, slotsOf, sourceLabel, suggestionsOf, dismissKey } from './slots.ts';
import { parseSong } from './parse.ts';

const video = 'https://www.youtube.com/watch?v=a234567890b';
const track = 'https://open.spotify.com/track/1a2b3c4d5e6f7g8h9i0jkl';
const deezer = 'https://www.deezer.com/track/3135556';
const mbid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const cover = 'https://coverartarchive.org/release/12345678-1234-1234-1234-123456789012/front';
const song = (head: string) => 'Title: Grijze middag\nArtist: Juni\n' + head + '\n[Couplet]\nG   D\nOp de dijk\n';
const state = (body: string, s = suggestionsOf([])) => Object.fromEntries(slotsOf(parseSong(body), s).map(v => [v.id, v.state]));

test('links are sorted into their service slot', () => {
  assert.equal(linkSlot(video + ' · live'), 'youtube');
  assert.equal(linkSlot('https://music.youtube.com/watch?v=a234567890b'), 'youtube');
  assert.equal(linkSlot(track), 'spotify');
  assert.equal(linkSlot('https://open.spotify.com/album/1a2b3c4d5e6f7g8h9i0jkl'), '');
  assert.equal(linkSlot(deezer), 'deezer');
  assert.equal(linkSlot('https://example.com/x'), '');
});

test('slot states: linked from the text, suggested from an id lookup, else empty', () => {
  const body = song('Link: ' + video + '\nLink: ' + track + ' · studio\nISRC: NLA1X2600001');
  assert.deepEqual(state(body), { youtube: 'linked', spotify: 'linked', deezer: 'empty', musicbrainz: 'empty', cover: 'empty', chords: 'empty' });
  const found = suggestionsOf([
    { source: 'Deezer', title: 'Grijze middag', artist: 'Juni', deezer: 3135556, isrc: 'NLA1X2600001', via: 'spotify', match: 'zeker' },
    { source: 'MusicBrainz', title: 'Grijze middag', artist: 'Juni', mbid, isrc: 'NLA1X2600001', cover, via: 'isrc', match: 'waarschijnlijk' },
    { source: 'YouTube', title: 'Grijze middag', artist: 'Juni', youtube: 'https://www.youtube.com/watch?v=zzzzzzzzzzz', via: 'musicbrainz', match: 'zeker' },
  ], [{ id: 'c1', source: 'Chordonomicon', artist: 'Juni', title: 'Grijze middag', chords: ['G', 'D'], license: 'CC BY-NC 4.0' }]);
  const slots = slotsOf(parseSong(body), found);
  const by = Object.fromEntries(slots.map(v => [v.id, v]));
  assert.equal(by.deezer.state, 'suggested');
  assert.equal(by.deezer.suggestion!.value, deezer);
  assert.equal(by.deezer.suggestion!.match, 'zeker');
  assert.equal(by.musicbrainz.suggestion!.match, 'waarschijnlijk');
  assert.equal(by.musicbrainz.isrc, 'NLA1X2600001');
  assert.equal(by.cover.suggestion!.value, cover);
  assert.equal(by.chords.suggestion!.chart!.id, 'c1');
  // A linked slot never shows a suggestion, even a different video.
  assert.equal(by.youtube.state, 'linked');
  assert.equal(by.youtube.suggestion, undefined);
  assert.deepEqual(by.spotify.links, [track]);
  // Niet deze: a dismissed suggestion falls back to empty.
  const dismissed = new Set([dismissKey(by.deezer.suggestion!)]);
  assert.equal(slotsOf(parseSong(body), found, dismissed).find(v => v.id === 'deezer')!.state, 'empty');
});

test('a picked recording suggests its own ids as zeker', () => {
  const s = pickedSuggestions({ source: 'MusicBrainz', title: 'x', artist: 'y', mbid, isrc: 'nla1x2600001', spotify: track, cover });
  assert.deepEqual(s.map(x => [x.slot, x.match]), [['musicbrainz', 'zeker'], ['spotify', 'zeker'], ['cover', 'zeker']]);
  assert.equal(s[0].isrc, 'NLA1X2600001');
  assert.deepEqual(pickedSuggestions({ source: 'LRCLIB', title: 'x', artist: 'y' }), []);
});

test('cascade ids: only ids, none for Bronnen: geen, the recording for a missing cover', () => {
  assert.equal(cascadeIDs(parseSong(song(''))), null);
  assert.equal(cascadeIDs(parseSong(song('Bronnen: geen\nLink: ' + track))), null);
  assert.deepEqual(cascadeIDs(parseSong(song('Link: ' + track))), { spotify: '1a2b3c4d5e6f7g8h9i0jkl' });
  assert.deepEqual(cascadeIDs(parseSong(song('MusicBrainz: ' + mbid + '\nISRC: NLA1X2600001'))), { mbid });
  assert.deepEqual(cascadeIDs(parseSong(song('MusicBrainz: ' + mbid + '\nISRC: NLA1X2600001\nCover: ' + cover))), { isrc: 'NLA1X2600001', mbid });
});

test('linking changes only source lines; a replaced link keeps its place', () => {
  const body = song('Link: ' + video + ' · live\nLink: ' + track);
  const sheet = (b: string) => JSON.stringify(parseSong(b).sections);
  const added = applySource(body, { slot: 'deezer', url: deezer + '?utm=x' });
  assert.equal(added, body.replace(track, track + '\nLink: ' + deezer));
  assert.equal(sheet(added), sheet(body));
  // Same link twice: no change.
  assert.equal(applySource(added, { slot: 'deezer', url: 'https://www.deezer.com/nl/track/3135556' }), added);
  // Wrong service for the slot: no change.
  assert.equal(applySource(body, { slot: 'spotify', url: video }), body);
  const other = 'https://www.youtube.com/watch?v=zzzzzzzzzzz';
  const replaced = applySource(body, { slot: 'youtube', url: other, replace: video });
  assert.equal(parseSong(replaced).meta.link, other + '\n' + track);
  assert.equal(applySource(body, { slot: 'youtube', remove: video }), song('Link: ' + track));
  // MusicBrainz and ISRC, then the cover: after the links.
  const mb = applySource(applySource(body, { slot: 'musicbrainz', mbid, isrc: 'NL-A1X-26-00001' }), { slot: 'cover', url: cover });
  assert.equal(mb, song('Link: ' + video + ' · live\nLink: ' + track + '\nMusicBrainz: ' + mbid + '\nISRC: NLA1X2600001\nCover: ' + cover));
  assert.equal(applySource(mb, { slot: 'musicbrainz', remove: true }), song('Link: ' + video + ' · live\nLink: ' + track + '\nCover: ' + cover));
  // Bronnen: geen, and undo.
  const none = applySource(body, { slot: 'none', on: true });
  assert.equal(parseSong(none).meta.sources, 'geen');
  assert.equal(applySource(none, { slot: 'none', on: false }), body);
});

test('the first source line goes at the end of the metadata, before the sections', () => {
  const body = 'Title: Grijze middag\nKey: G\n\n[Couplet]\nG\n';
  assert.equal(applySource(body, { slot: 'spotify', url: track }), 'Title: Grijze middag\nKey: G\nLink: ' + track + '\n\n[Couplet]\nG\n');
});

test('a catalogue chart adds its credit and a separate Schema section once', () => {
  const body = song('');
  const chart = 'Chord source: Chordonomicon · c1 · CC BY-NC 4.0\n[Schema]\nG  D\n';
  const out = applySource(body, { slot: 'chords', chart });
  const parsed = parseSong(out);
  assert.equal(parsed.meta['chord source'], 'Chordonomicon · c1 · CC BY-NC 4.0');
  assert.deepEqual(parsed.sections.map(s => s.name), ['Couplet', 'Schema']);
  assert.equal(applySource(out, { slot: 'chords', chart }), out);
});

test('revision labels name the slots and how; who linked comes from the newest label', () => {
  assert.equal(sourceLabel(['deezer', 'musicbrainz'], 'gekoppeld', 'spotify'), 'Bronnen: Deezer, MusicBrainz gekoppeld · via Spotify-link');
  assert.equal(sourceLabel(['youtube'], 'ontkoppeld'), 'Bronnen: YouTube ontkoppeld');
  const revs = [
    { author: 'Bas', created_at: 3, label: 'Bronnen: YouTube ontkoppeld' },
    { author: 'Anna', created_at: 2, label: 'Bronnen: Deezer, MusicBrainz gekoppeld · via Spotify-link' },
    { author: 'Anna', created_at: 1, label: 'Bronnen: YouTube gekoppeld · handmatig' },
  ];
  assert.deepEqual(linkedBy(revs, 'deezer'), { author: 'Anna', at: 2, how: 'via Spotify-link' });
  assert.equal(linkedBy(revs, 'youtube'), null);
  assert.equal(linkedBy(revs, 'spotify'), null);
});

test('a picked recording is looked up by its ids only', () => {
  assert.deepEqual(hitIDs({ source: 'MusicBrainz', title: 'x', artist: 'y', mbid, isrc: 'NLA1X2600001', spotify: track }), { mbid, spotify: '1a2b3c4d5e6f7g8h9i0jkl' });
  assert.deepEqual(hitIDs({ source: 'Deezer', title: 'x', artist: 'y', isrc: 'NLA1X2600001', deezer: 3135556 }), { isrc: 'NLA1X2600001', deezer: 3135556 });
  assert.equal(hitIDs({ source: 'LRCLIB', title: 'x', artist: 'y' }), null);
});

test('a pasted link is stored without tracking; YouTube Music stays YouTube Music', () => {
  assert.equal(cleanLink('https://music.youtube.com/watch?v=a234567890b&si=x'), 'https://music.youtube.com/watch?v=a234567890b');
  assert.equal(cleanLink('https://youtu.be/a234567890b?si=x'), video);
  const body = song('Link: https://music.youtube.com/watch?v=a234567890b');
  assert.equal(applySource(body, { slot: 'youtube', url: video }), body);
});

test('opening asks only the own index: id matches on the Spotify track, never titles', () => {
  const id = '1a2b3c4d5e6f7g8h9i0jkl';
  const recs = [
    { source: 'Lokale catalogus', title: 'Grijze middag', artist: 'Juni', spotify: 'https://open.spotify.com/track/zzzzzzzzzzzzzzzzzzzzzz', mbid: 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee' },
    { source: 'Lokale catalogus', title: 'Grijze middag', artist: 'Juni', spotify: track, mbid, isrc: 'NLA1X2600001', youtube: video },
  ];
  const charts = [{ id: 'c1', source: 'Chordonomicon', artist: 'Juni', title: 'Grijze middag', spotify: track, chords: ['G'], license: 'CC BY-NC 4.0' },
    { id: 'c2', source: 'ChoCo', artist: 'Juni', title: 'Grijze middag', chords: ['G'], license: 'CC BY 4.0' }];
  const s = localSuggestions(recs, charts, id);
  assert.deepEqual(s.map(x => [x.slot, x.value, x.match]), [['musicbrainz', mbid, 'zeker'], ['youtube', video, 'zeker'], ['chords', 'c1', 'zeker']]);
  assert.equal(s[0].isrc, 'NLA1X2600001');
  assert.deepEqual(localSuggestions(recs, charts, ''), []);
});
