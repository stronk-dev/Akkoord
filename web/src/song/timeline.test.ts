import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong, parseClock, fmtClock, headerName, sectionAt, lineKinds } from './parse.ts';
import { timeline, spanAt, sectionBars, stampHeader, unstampHeader, headerRows } from './timeline.ts';
import { mediaOf, youtubeEmbed } from './media.ts';

test('clock parsing and formatting', () => {
  assert.equal(parseClock('1:02'), 62);
  assert.equal(parseClock('62s'), 62);
  assert.equal(parseClock('62'), 62);
  assert.equal(parseClock('1:02.5'), 62.5);
  assert.equal(parseClock('1:02:03'), 3723);
  assert.equal(parseClock('1:75'), null);
  assert.equal(parseClock('abc'), null);
  assert.equal(fmtClock(62), '1:02');
  assert.equal(fmtClock(62.5), '1:02.5');
  assert.equal(fmtClock(5.04), '0:05');
  assert.equal(fmtClock(600), '10:00');
});

test('timed section headers', () => {
  assert.deepEqual(headerName('Chorus @1:02'), { name: 'Chorus', times: [62] });
  assert.deepEqual(headerName('Solo @62s'), { name: 'Solo', times: [62] });
  assert.deepEqual(headerName('Refrein @1:02.5 @2:30'), { name: 'Refrein', times: [62.5, 150] });
  assert.deepEqual(headerName('Mail @home'), { name: 'Mail @home', times: [] });
  assert.deepEqual(headerName('@1:00'), { name: '@1:00', times: [] });
  const src = 'Title: T\nOrder: Intro, Refrein, Refrein\n\n[Intro @0:04]\nC  G\n\n[Refrein @1:02 @2:30]\nAm F\nla la\n';
  const s = parseSong(src);
  assert.deepEqual(s.sections.map(x => [x.name, x.at, x.reps]), [['Intro', 4, undefined], ['Refrein', 62, [150]]]);
  assert.deepEqual(s.warnings, []); // Order: matches the names without times
  assert.equal(sectionAt(src, 8), 'Refrein');
  assert.equal(lineKinds(src)[6].kind, 'header');
  // untimed sections carry no extra keys (golden files stay as they are)
  assert.deepEqual(Object.keys(parseSong('[A]\nC\n').sections[0]), ['name', 'lines']);
});

test('bars per section', () => {
  const s = parseSong('[A]\nC   G   Am  F\nla la la la\nalleen tekst\n\n[B]\n> stil\n');
  assert.equal(sectionBars(s.sections[0]), 5);
  assert.equal(sectionBars(s.sections[1]), 1);
});

test('timeline: tempo estimate, no stamps', () => {
  const s = parseSong('Tempo: 120\n\n[Intro]\nC G\n\n[Couplet]\nC G Am F\nla\n');
  const tl = timeline(s, { bpm: 120, beats: 4 });
  assert.deepEqual(tl.map(x => [x.name, x.start, x.end, x.timed]), [['Intro', 0, 4, false], ['Couplet', 4, 12, false]]);
  assert.equal(spanAt(tl, 3.9), 0);
  assert.equal(spanAt(tl, 4), 1);
  assert.equal(spanAt(tl, 100), 1);
});

test('timeline: stamps win, gaps are spread by bars, repeats use their own time', () => {
  const s = parseSong('Order: Intro, Couplet, Brug, Refrein, Couplet, Refrein\nDuration: 3:00\n\n[Intro]\nC G\n\n[Couplet @0:10 @1:30]\nC G Am F\n\n[Brug]\nDm Dm Dm Dm Dm Dm\n\n[Refrein @1:00 @2:00]\nF G\n');
  const tl = timeline(s, { bpm: 60, beats: 4 });
  const r = tl.map(x => [x.name, x.occ, +x.start.toFixed(2), x.timed]);
  assert.deepEqual(r, [
    ['Intro', 0, 0, false], ['Couplet', 0, 10, true], ['Brug', 0, 30, false],
    ['Refrein', 0, 60, true], ['Couplet', 1, 90, true], ['Refrein', 1, 120, true]]);
  assert.equal(tl[5].end, 180); // Duration: ends the last section
  assert.equal(spanAt(tl, 95), 4);
});

test('timeline without tempo uses Duration:', () => {
  const s = parseSong('Duration: 0:40\n\n[A]\nC G\n\n[B]\nC G\n');
  assert.deepEqual(timeline(s).map(x => x.start), [0, 20]);
});

test('stamping header lines', () => {
  assert.equal(stampHeader('[Refrein]', 62), '[Refrein @1:02]');
  assert.equal(stampHeader('[Refrein @0:50]', 62), '[Refrein @1:02]');
  assert.equal(stampHeader('[Refrein @0:50]', 150, 1), '[Refrein @0:50 @2:30]');
  assert.equal(stampHeader('  [Solo @62s] ', 70.25), '  [Solo @1:10.3] ');
  assert.equal(stampHeader('C G', 3), 'C G');
  assert.equal(unstampHeader('[Refrein @0:50 @2:30]'), '[Refrein]');
  assert.deepEqual(headerRows('T: x\n[A]\nC\n[B @1:00]\n'), [1, 3]);
});

test('media links', () => {
  assert.deepEqual(mediaOf('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x'), { kind: 'youtube', id: 'dQw4w9WgXcQ', start: 0, url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x' });
  assert.equal((mediaOf('https://youtu.be/dQw4w9WgXcQ?t=1m5s') as any).start, 65);
  assert.equal((mediaOf('https://www.youtube.com/shorts/dQw4w9WgXcQ') as any).id, 'dQw4w9WgXcQ');
  assert.equal(mediaOf('https://www.youtube.com/watch?v=bad'), null);
  const sp = mediaOf('https://open.spotify.com/intl-nl/track/4uLU6hMCjMI75M1A2tKUQC?si=abc');
  assert.deepEqual(sp && sp.kind === 'spotify' && [sp.type, sp.id], ['track', '4uLU6hMCjMI75M1A2tKUQC']);
  assert.equal(mediaOf('https://soundcloud.com/x/y'), null);
  assert.equal(mediaOf('javascript:alert(1)'), null);
  assert.match(youtubeEmbed('dQw4w9WgXcQ', 'https://a.b'), /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?enablejsapi=1&/);
});

test('layout blocks carry the start time of each play and their source index', async () => {
  const { blocks } = await import('./layout.ts');
  const { arranged } = await import('./parse.ts');
  const s = parseSong('Order: A, B, A\n\n[A @0:05 @0:40]\nC G\n\n[B]\nF\n');
  const bs = blocks(arranged(s));
  assert.deepEqual(bs.map(b => [b.section.name, b.seq, b.at]), [['A', 0, 5], ['B', 1, undefined], ['A', 2, 40]]);
  const two = blocks(parseSong('[R @0:10]\nC\n\n[R @0:50]\nG\n').sections);
  assert.deepEqual(two.map(b => b.at), [10, 50]);
});
