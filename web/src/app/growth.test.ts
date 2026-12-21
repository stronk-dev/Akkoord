import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from './i18n.ts';
import { ORIGIN_NL, layout, shapeOf, ratingLevel, parseQuery, inMonth, growthSvg, legendSvg, legendOf, songInk, type GTake } from './growth.ts';

const takes: GTake[] = [
  { key: 'a', day: '2026-07-12', origin: 'idee', rating: 0 },
  { key: 'b', day: '2026-09-04', origin: 'repetitie', rating: 1 },
  { key: 'c', day: '2026-10-16', origin: 'repetitie', rating: 3, ref: true },
  { key: 'd', day: '2026-11-08', origin: 'optreden', rating: 2 },
  { key: 'e', day: '2026-11-22', origin: 'studio', rating: 3, master: true },
  { key: 'f', day: '2026-12-17', origin: 'repetitie', rating: 2, fresh: true },
];

test('each origin has its shape: a night a dot, a gig a square, the studio a diamond, an idea a ring, a lesson a tick', () => {
  assert.equal(shapeOf('repetitie'), 'dot');
  assert.equal(shapeOf('jam'), 'dot');
  assert.equal(shapeOf('soundcheck'), 'dot');
  assert.equal(shapeOf('optreden'), 'square');
  assert.equal(shapeOf('studio'), 'diamond');
  assert.equal(shapeOf('idee'), 'ring');
  assert.equal(shapeOf('thuis'), 'ring');
  assert.equal(shapeOf('les'), 'tick');
  assert.equal(shapeOf('referentie'), 'star');
  assert.equal(shapeOf(''), 'dot');
  assert.equal(shapeOf(undefined), 'dot');
});

test('takes run left to right by day, from the first take to the last', () => {
  const l = layout(takes, { width: 300, height: 26 });
  assert.deepEqual(l.dots.map(d => d.key), ['a', 'b', 'c', 'd', 'e', 'f']);
  for (let i = 1; i < l.dots.length; i++) assert.ok(l.dots[i].x > l.dots[i - 1].x);
  assert.equal(l.dots[0].x, l.x0);
  assert.equal(l.dots[5].x, l.x1);
  assert.ok(l.dots.every(d => d.x >= 0 && d.x <= 300));
});

test('a better rated take is a bigger mark', () => {
  const l = layout(takes, { width: 300, height: 26 });
  const r = Object.fromEntries(l.dots.map(d => [d.key, d.r]));
  assert.ok(r.c > r.d && r.d > r.b && r.b > r.a);
});

test('markers: reference, master and new travel with their take', () => {
  const l = layout(takes, { width: 300, height: 26 });
  const by = Object.fromEntries(l.dots.map(d => [d.key, d]));
  assert.ok(by.c.ref && !by.c.master);
  assert.ok(by.e.master && !by.e.ref);
  assert.ok(by.f.fresh);
  assert.ok(!by.a.ref && !by.a.master && !by.a.fresh);
});

test('takes of the same evening step into lanes instead of covering each other', () => {
  const same: GTake[] = [
    { key: 'x1', day: '2026-12-17', rating: 2 }, { key: 'x2', day: '2026-12-17', rating: 2 }, { key: 'x3', day: '2026-12-17', rating: 2 },
    { key: 'y', day: '2026-06-01', rating: 1 },
  ];
  const l = layout(same, { width: 320, height: 60 });
  const xs = l.dots.filter(d => d.key.startsWith('x'));
  assert.equal(new Set(xs.map(d => d.y)).size, 3, 'three takes, three heights');
  assert.ok(xs.every(d => d.y > 0 && d.y < 60));
  assert.equal(l.dots.find(d => d.key === 'y')!.y, 30, 'a lone take sits on the line');
});

test('a thin line keeps overlapping marks on the line rather than outside it', () => {
  const l = layout([{ key: 'p', day: '2026-12-17' }, { key: 'q', day: '2026-12-17' }], { width: 200, height: 14 });
  assert.ok(l.dots.every(d => d.y === 7));
});

test('one take or one day still gets a month of room, centred', () => {
  const l = layout([{ key: 'z', day: '2026-10-16' }], { width: 200, height: 26 });
  assert.equal(l.dots.length, 1);
  assert.ok(Math.abs(l.dots[0].x - 100) < 1);
});

test('today stretches the line, so a song not played for months shows the gap', () => {
  const a = layout(takes, { width: 300, height: 26 });
  const b = layout(takes, { width: 300, height: 26, today: '2027-06-01' });
  assert.ok(b.dots[5].x < a.dots[5].x);
});

test('month labels in Dutch, a year label in January, and never more than fit', () => {
  const l = layout(takes, { width: 484, height: 120 });
  assert.deepEqual(l.months.map(m => m.label), ['aug', 'sep', 'okt', 'nov', 'dec']);
  const long = layout([{ key: 'a', day: '2024-01-15' }, { key: 'b', day: '2026-12-01' }], { width: 300, height: 120 });
  assert.ok(long.months.length <= Math.floor(280 / 34));
  assert.ok(long.months.some(m => /^20\d\d$/.test(m.label)));
});

test('rating level from the band tallies: no votes is neutral, a majority against is smallest', () => {
  assert.equal(ratingLevel(undefined), 1);
  assert.equal(ratingLevel({ good: 0, ok: 0, bad: 0 }), 1);
  assert.equal(ratingLevel({ good: 3, ok: 0, bad: 0 }), 3);
  assert.equal(ratingLevel({ good: 0, ok: 2, bad: 0 }), 2);
  assert.equal(ratingLevel({ good: 0, ok: 0, bad: 2 }), 0);
  assert.equal(ratingLevel({ good: 3, ok: 0, bad: 1 }), 2);
});

test('a search names a month: "zoutwater okt" finds the song and points at October', () => {
  assert.deepEqual(parseQuery('zoutwater okt'), { text: 'zoutwater', month: 10 });
  assert.deepEqual(parseQuery('Oktober 2026'), { text: '', month: 10, year: 2026 });
  assert.deepEqual(parseQuery('maart'), { text: '', month: 3 });
  assert.deepEqual(parseQuery('mrt'), { text: '', month: 3 });
  assert.deepEqual(parseQuery('mei'), { text: '', month: 5 });
  assert.deepEqual(parseQuery('jules'), { text: 'jules' }, 'a name that starts like a month is no month');
  assert.deepEqual(parseQuery('decembernacht'), { text: 'decembernacht' });
  assert.ok(inMonth('2026-10-16', { month: 10 }));
  assert.ok(!inMonth('2026-11-16', { month: 10 }));
  assert.ok(inMonth('2026-10-16', { month: 10, year: 2026 }) && !inMonth('2025-10-16', { month: 10, year: 2026 }));
  assert.ok(!inMonth('2026-10-16', {}));
});

test('the SVG has one tappable group per take, with a hit area a finger finds', () => {
  const l = layout(takes, { width: 300, height: 26 });
  const svg = growthSvg(l, '#c2410c', { sel: 'c', hi: new Set(['b']) });
  assert.equal((svg.match(/data-dot="/g) ?? []).length, 6);
  for (const m of svg.matchAll(/fill="transparent"/g)) assert.ok(m);
  const hits = [...svg.matchAll(/r="([\d.]+)" fill="transparent"/g)].map(m => +m[1]);
  assert.ok(hits.every(r => r >= 11));
  assert.ok(svg.includes('stroke-dasharray="3 2"'), 'a search hit is ringed');
});

test('J69: a row line keeps room for its month axis and draws the labels without hovering', () => {
  const l = layout(takes, { width: 300, height: 44, axis: 13 });
  assert.ok(l.dots.every(d => d.y + d.r <= 44 - 13 + 1), 'marks stay above the axis');
  const svg = growthSvg(l, songInk(1));
  assert.ok((svg.match(/class="gl-ax"/g) ?? []).length >= 3, 'month labels under the line');
  assert.ok(svg.includes('class="gl-tick"'));
  assert.ok(svg.includes('light-dark('), 'the song colour follows the theme');
  assert.ok(!/ fill="var\(/.test(svg) && !/ stroke="var\(/.test(svg), 'theme colours sit in style, where light-dark() and var() resolve');
});

test('J69: a line within one month still says when', () => {
  const l = layout([{ key: 'a', day: '2026-10-12' }, { key: 'b', day: '2026-10-14' }], { width: 200, height: 44, axis: 13 });
  assert.ok(l.months.length >= 1, 'at least one month label');
  assert.ok(l.months.some(m => /^(sep|okt)( 2026)?$/.test(m.label)), JSON.stringify(l.months));
});

test('J69: the legend names only the shapes on screen, and always the size rule', () => {
  const l = layout([{ key: 'a', day: '2026-10-12', origin: 'optreden' }, { key: 'b', day: '2026-11-14', origin: 'repetitie', fresh: true }], { width: 200, height: 44 });
  const leg = legendSvg(legendOf(l.dots));
  assert.match(leg, /optreden/); assert.match(leg, /repetitie of jam/); assert.match(leg, /nieuw/); assert.match(leg, /groter = beter beoordeeld/);
  assert.doesNotMatch(leg, /studio|master|referentie/);
});


test('recording origins, the growth legend and month search follow the same language', () => {
  try {
    for (const [lang, month, gig, idea] of [
      ['en', 'October', 'gig', 'Idea'], ['de', 'Oktober', 'Auftritt', 'Idee'], ['fr', 'octobre', 'concert', 'Idée'],
    ] as const) {
      const dict = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
      useLanguage(lang, dict);
      const legend = legendSvg();
      assert.ok(legend.includes(gig) && legend.includes(dict['copy.ratingSize']));
      assert.match(legend, /jam/i);
      assert.equal(ORIGIN_NL.idee, idea);
      assert.equal(parseQuery(month).month, 10);
      assert.equal(parseQuery('Marching').month, undefined);
      assert.deepEqual(parseQuery('Echo ' + month + ' 2026'), {text: 'echo', month: 10, year: 2026});
      for (const key of ['uiOpnames.naarDeJam', 'uiBand.repetitieOfJam', 'uiScene.jeVolgtDezeVasteAvond',
        'uiOverleg.jamVan', 'uiBand.eenKostenpostBijEenAvond']) assert.match(dict[key], /jam/i, lang + ' ' + key);
    }
  } finally { useLanguage('nl', null) }
});
