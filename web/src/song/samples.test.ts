// The sample songs (internal/samples, "Voorbeeldliedjes"): they parse cleanly,
// every section carries the stamp samplegen.ts wrote from its backing track,
// and Meezingen gets a timed line for every sung line inside the audio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseSong, arranged } from './parse.ts';
import { lineTimeline } from './linetime.ts';
import { karaokeSearch } from './media.ts';

const DIR = new URL('../../../internal/samples/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('audio/manifest.json', DIR), 'utf8'));
const files = readdirSync(new URL('songs/', DIR)).filter(f => f.endsWith('.txt'));

test('sample songs: stamped, timed and inside their backing track', () => {
  assert.ok(files.length >= 3);
  for (const f of files) {
    const song = parseSong(readFileSync(new URL('songs/' + f, DIR), 'utf8'));
    const key = f.slice(0, -4), audio = manifest[key];
    assert.ok(song.title && song.meta.tempo && song.meta.key, f);
    assert.deepEqual(song.warnings, [], f);
    assert.ok(arranged(song).every(s => s.at !== undefined), f + ': every section stamped');
    const lines = lineTimeline(song, { bpm: +song.meta.tempo, beats: parseInt(song.meta.time, 10), cues: 'fallback' });
    assert.ok(lines.length >= 4, f);
    assert.ok(lines.every((l, i) => !i || l.start > lines[i - 1].start), f + ': lines in order');
    assert.ok(audio && audio.duration > lines.at(-1)!.end, f + ': the audio lasts past the last line');
  }
  const ses = manifest.sessie;
  assert.equal(ses.chapters.length, 2);
  assert.ok(ses.chapters.every((c: { song: string }) => files.includes(c.song + '.txt')));
});

test('Zoek karaoke op YouTube: a search URL with title, artist and "karaoke"', () => {
  assert.equal(karaokeSearch('Oh! Susanna', 'Stephen Foster (1848)'), 'https://www.youtube.com/results?search_query=Oh!+Susanna+Stephen+Foster+(1848)+karaoke');
  assert.equal(karaokeSearch('Kortjakje & co', ''), 'https://www.youtube.com/results?search_query=Kortjakje+%26+co+karaoke');
});
