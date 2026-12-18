import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journeys, type SetupFacts } from './serversetup.ts';

const GB = 1e9;
// A fresh server: Deezer on by default, no keys, no downloads, no worker.
const fresh = (): SetupFacts => ({
  lookup: {deezer: true, spotify: false, youtube: false},
  catalogue: {available: true, free: 40*GB, config: {musicbrainz: false, chordonomicon: false, choco: false},
    datasets: [{id: 'musicbrainz', download: 7*GB, need: 25*2**30, rows: 0, running: false},
      {id: 'chordonomicon', download: 264e6, need: 2*2**30, rows: 0, running: false},
      {id: 'choco', download: 467e6, need: 2*2**30, rows: 0, running: false}]},
  push: true, agenda: true,
  about: {operator_name: '', operator_contact: ''},
  health: {ffmpeg: true, backup: {configured: false}},
  storage: {default: 'local', s3: false},
  parts: {available: false, online: false},
});
const byId = (f: SetupFacts) => Object.fromEntries(journeys(f).map(j => [j.id, j]));

test('a fresh server shows every journey with what is missing and one action', () => {
  const j = byId(fresh());
  assert.deepEqual(Object.keys(j), ['liedjes', 'akkoorden', 'meldingen', 'opnames', 'publiek', 'partijen']);
  assert.equal(j.liedjes.state, 'deels');
  assert.ok(j.liedjes.items.find(i => i.label === 'Deezer')!.on);
  assert.equal(j.liedjes.action.label, 'Spotify-sleutels invullen');
  assert.match(j.liedjes.action.to, /focus=admDiscovery/);
  const yt = j.liedjes.items.find(i => i.label === 'YouTube zoeken')!;
  assert.ok(yt.optional && /Geplakte YouTube-links werken/.test(yt.note!));
  assert.equal(j.akkoorden.state, 'deels');
  const choco = j.akkoorden.items.find(i => i.label.includes('ChoCo'))!;
  assert.equal(choco.need, 'schijfruimte');
  assert.match(choco.note!, /vraagt 2,1 GB vrij · 40 GB vrij · past/);
  assert.equal(j.meldingen.state, 'aan');
  assert.equal(j.opnames.state, 'deels');
  assert.equal(j.opnames.action.label, 'Back-up instellen');
  assert.equal(j.publiek.state, 'deels');
  assert.equal(j.partijen.state, 'uit');
  assert.equal(j.partijen.items[0].need, 'werker');
  for (const x of Object.values(j)) assert.match(x.action.to, /^\/beheer\?tab=\w+&focus=adm/);
});

test('enabling an item flips only that item; one chord set is enough', () => {
  const f = fresh();
  f.lookup!.spotify = true;
  f.catalogue!.config.musicbrainz = true;
  f.catalogue!.datasets[0].rows = 1000;
  f.catalogue!.config.choco = true;
  f.catalogue!.datasets[2].rows = 10;
  const j = byId(f);
  assert.equal(j.liedjes.state, 'aan');
  assert.equal(j.liedjes.action.label, 'Zoekdiensten bekijken');
  assert.equal(j.akkoorden.state, 'aan');
});

test('an explicit Deezer opt-out, too little disk and a paused worker are reported honestly', () => {
  const f = fresh();
  f.lookup!.deezer = false;
  f.catalogue!.free = 1*GB;
  f.catalogue!.config.chordonomicon = true;
  f.push = false;
  f.parts = {available: true, online: true};
  f.health!.stems_worker = {paused: true};
  const j = byId(f);
  assert.equal(j.liedjes.action.label, 'Deezer aanzetten');
  assert.match(j.akkoorden.items.find(i => i.label.includes('ChoCo'))!.note!, /te weinig ruimte/);
  assert.match(j.akkoorden.items.find(i => i.label.includes('Chordonomicon'))!.note!, /wacht op de eerste download/);
  assert.equal(j.meldingen.state, 'deels');
  assert.equal(j.partijen.state, 'uit');
  assert.match(j.partijen.items[0].note!, /Gepauzeerd/);
  f.catalogue!.free = undefined;
  assert.match(byId(f).akkoorden.items[2].note!, /vrije ruimte onbekend/);
});

test('missing status is unknown rather than a guess', () => {
  const f = fresh();
  delete f.lookup; delete f.catalogue; delete f.health;
  const j = byId(f);
  assert.equal(j.liedjes.state, 'onbekend');
  assert.equal(j.akkoorden.state, 'onbekend');
  assert.equal(j.opnames.state, 'onbekend');
});
