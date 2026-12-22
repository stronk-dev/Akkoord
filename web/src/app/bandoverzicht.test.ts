import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readyDay, readyLink, readyTile, lineupWords, yearTile, overviewTiles, releasesTile, ledenSum, potSum, podiumSum, gearSum, paginaSum, instSum, type Readiness } from './bandoverzicht.ts';
import { readFileSync } from 'node:fs';
import { useLanguage } from './i18n.ts';
import { shortWhen, STATE_LABEL } from './threads.ts';
import { tile } from './tiles.ts';

const now = new Date('2026-12-16T10:00:00'); // a Wednesday
const gig: Readiness = {
  event: { id: 7, day: '2026-12-18', part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:30', place: 'Café De Ruif', setlist: 3, setlist_name: 'Winter' },
  songs: { total: 14, klaar: 12, oefenen: 2, uitzoeken: 0, open: [{ id: 1, title: 'Avondrood', status: 'oefenen' }, { id: 2, title: 'Zwerver', status: 'oefenen' }] },
  avail: { kan: 4, misschien: 0, niet: 0, open: 1 },
  crew_open: ['sound'],
};

test('the day in the question: vandaag, morgen, else the short date', () => {
  assert.equal(readyDay('2026-12-16', now), 'vandaag');
  assert.equal(readyDay('2026-12-17', now), 'morgen');
  assert.equal(readyDay('2026-12-18', now), 'vr 18 dec');
});

test('Straks points to the tile: the day and the songs on Klaar, only for a gig with a set', () => {
  assert.equal(readyLink(gig, now), 'Klaar voor vrijdag? 12 van 14');
  assert.equal(readyLink({ ...gig, songs: undefined }, now), '');
  assert.equal(readyLink({ ...gig, event: { ...gig.event, kind: 'repetitie' } }, now), '');
  assert.equal(readyLink(undefined, now), '');
});

test('Klaar voor: the set as a bar with counts in words, the open titles, answers and crew', () => {
  const html = tile(readyTile(gig, now));
  assert.match(html, /Klaar voor vr 18 dec\?/);
  assert.match(html, /12 van 14 klaar/);
  assert.match(html, /Optreden · 21:30 · Café De Ruif · “Winter”/);
  assert.match(html, /12 klaar.*2 oefenen.*0 uitzoeken/s);
  assert.match(html, /Avondrood.*Zwerver/s);
  assert.match(html, /4 kunnen · 1 open/);
  assert.match(html, /Taken open:<\/b> geluid/);
  assert.match(html, /href="\/planner\/2026-12\?event=7"/);
  // Nothing planned: one plain line to the Planner, never an empty tile.
  assert.match(tile(readyTile(undefined, now)), /Nog niets gepland/);
});

test('Dit jaar: band totals, the most played only when played more than once', () => {
  assert.deepEqual(yearTile({ year: 2026, gigs: 23, sessions: 40, songs: 61, top: 'Hotel Zuid', top_n: 9 }).lines, ['40 repetities · 61 liedjes gespeeld', 'meest: Hotel Zuid']);
  assert.equal(yearTile({ year: 2026, gigs: 0, sessions: 0, songs: 0 }).value, 'Nog niets gespeeld');
});

test('the order, and the lid-only tiles only with their figures', () => {
  const leden = { gallery: '<li class="mcard">A</li>', lid: 4, invaller: 1, aanhang: 0, online: 2 };
  const ov = { ready: gig, year: { year: 2026, gigs: 1, sessions: 2, songs: 3 }, waiting: 2, releases: { live: 3, public: 1 }, plan: { label: 'Basis', storage: 3.2e9, storage_max: 20e9, members: 5, max_members: 8 } };
  assert.deepEqual(overviewTiles(ov, leden).map(t => t.id), ['bLedenTile', 'bYear', 'bRelTile', 'bPlanTile']);
  const inv = overviewTiles({ ready: gig, year: ov.year }, leden);
  assert.deepEqual(inv.map(t => t.id), ['bLedenTile', 'bYear']);
  assert.deepEqual(overviewTiles(null, leden).map(t => t.id), ['bLedenTile']);
  assert.deepEqual(overviewTiles(ov, leden)[0].lines, ['2 online', '2 wachten op jullie']);
});

test('Releases: weekly activity is marked without showing a count', () => {
  assert.deepEqual(releasesTile({ live: 3, public: 1 }).lines, ['1 openbaar']);
  assert.deepEqual(releasesTile({ live: 3, public: 1, week_plays: 12 }).lines, ['1 openbaar', 'nieuw']);
});

test('Klaar voor: the line-up in words', () => {
  assert.equal(lineupWords({ ...gig, lineup: { complete: false, parts: 4, missing: ['bas'] } }), 'mist bas');
  assert.match(readyTile({ ...gig, lineup: { complete: true, parts: 4, missing: [] } }).extra ?? '', /Bezetting:<\/b> compleet/);
});

test('the phone section list: one line per Band tab, band totals only (U92)', () => {
  assert.equal(ledenSum({ lid: 5, invaller: 2, aanhang: 0, waiting: 1 }), '5 leden · 2 invallers · 1 wacht');
  assert.equal(ledenSum({ lid: 1, invaller: 0, aanhang: 3 }), '1 lid · 3 aanhang');
  assert.equal(potSum({ kas: 4500, balances: [{ member: 2, balance: 1200 }] }, 2), 'In kas € 45,00');
  // An invaller's Pot shows only their own balance, and so does the line; never someone else's.
  assert.equal(potSum({ kas: 0, limited: true, balances: [{ member: 2, balance: 1200 }, { member: 3, balance: -500 }] }, 2), 'Jij krijgt nog € 12,00');
  assert.equal(potSum({ kas: 0, limited: true, balances: [] }, 2), 'Jij staat quitte');
  assert.equal(podiumSum(null), 'Nog leeg: zet de opstelling klaar');
  assert.equal(podiumSum({ items: [1, 2, 3], inputs: [1] }), '3 dingen op het podium · 1 input');
  assert.equal(gearSum([{ retired: false, loans: [{ state: 'out' }] }, { retired: false, loans: null }, { retired: true, loans: null }]), '2 dingen · 1 uitgeleend');
  assert.equal(gearSum([]), 'Nog niets: zet gear in de lijst');
  assert.equal(paginaSum(undefined), 'Wat anderen van de band zien');
  assert.equal(paginaSum({ live: 2, public: 1 }), '2 releases · 1 openbaar');
  assert.equal(paginaSum({ live: 2, public: 1, week_plays: 3 }), '2 releases · 1 openbaar · nieuw');
  assert.equal(instSum(undefined), 'Naam, toegang en je gegevens');
  assert.match(instSum({ label: 'Basis', storage: 3.2e9, storage_max: 20e9, members: 5, max_members: 8 }), /^Basis · .+ van .+$/);
});

test('phone summaries and voting update when a member switches language', () => {
  const cases = [
    ['en','4 members · 1 stand-in','Vote'],
    ['de','4 Mitglieder · 1 Aushilfe','Abstimmen'],
    ['fr','4 membres · 1 remplaçant','Voter'],
  ] as const;
  try {
    for (const [lang, members, vote] of cases) {
      const c = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
      useLanguage(lang, c);
      assert.equal(ledenSum({lid:4, invaller:1, aanhang:0}), members);
      assert.equal(STATE_LABEL.open, vote);
      assert.equal(shortWhen(+now, +now), c['firstday.nowTime']);
      assert.equal(shortWhen(+now-86400000, +now), c['uiReview.yesterday']);
    }
  } finally { useLanguage('nl', null) }
});
