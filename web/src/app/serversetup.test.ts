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
const item = (j: {items: {label: string}[]}, label: string) => j.items.find(i => i.label.includes(label)) as any;

test('a fresh server: keyless sources make song lookup Aan; extras are listed with what they add', () => {
  const j = byId(fresh());
  assert.deepEqual(Object.keys(j), ['liedjes', 'akkoorden', 'meldingen', 'email', 'video', 'opnames', 'publiek', 'partijen']);
  assert.equal(j.liedjes.state, 'aan');
  assert.ok(item(j.liedjes, 'Deezer').on);
  for (const x of ['Spotify', 'YouTube', 'MusicBrainz-index']) {
    assert.ok(item(j.liedjes, x).optional && !item(j.liedjes, x).on, x);
    assert.match(item(j.liedjes, x).note, /^Extra: /, x);
  }
  assert.match(item(j.liedjes, 'YouTube').note, /Geplakte YouTube-links werken zonder sleutel/);
  // The next step is the first extra that can be taken.
  assert.equal(j.liedjes.action.label, 'Spotify-sleutels invullen');
  assert.match(j.liedjes.action.to, /focus=admSpotifyKeys/);
  assert.equal(j.akkoorden.state, 'aan');
  assert.match(item(j.akkoorden, 'ChoCo').note, /vraagt 2,1 GB vrij · 40 GB vrij · past/);
  assert.equal(j.akkoorden.action.label, 'Download voorstellen');
  assert.match(j.akkoorden.action.to, /focus=admIndex/);
  assert.equal(j.meldingen.state, 'aan');
  assert.equal(j.opnames.state, 'deels');
  assert.equal(j.opnames.action.label, 'Back-up instellen');
  assert.equal(j.publiek.state, 'uit');
  assert.equal(j.publiek.action.label, 'Contact invullen');
  assert.equal(j.partijen.state, 'uit');
  assert.equal(j.partijen.items[0].need, 'machine');
  assert.match(j.partijen.action.to, /tab=machines&focus=admMachSummary/);
  for (const x of Object.values(j)) assert.match(x.action.to, /^\/beheer\?tab=\w+&focus=adm/);
});

test('the Spotify note suggests this server\'s callback as redirect URI', () => {
  const f = fresh();
  assert.match(item(byId(f).liedjes, 'Spotify').note, /developer\.spotify\.com.*Web API.*het adres van deze server\/api\/oauth\/spotify\/callback in .*Premium.*Spotify koppelen per lid aanzet.*User Management/);
  f.origin = 'https://akkoord.example';
  const note = item(byId(f).liedjes, 'Spotify').note;
  assert.match(note, /redirect-URI https:\/\/akkoord\.example\/api\/oauth\/spotify\/callback in/);
  assert.doesNotMatch(note, /127\.0\.0\.1/);
});

test('extras never make a card Deels; required items do', () => {
  const f = fresh();
  f.push = false; f.agenda = false;
  f.about = {operator_name: 'Beheer', operator_contact: 'via de band'};
  const j = byId(f);
  assert.equal(j.meldingen.state, 'aan');
  assert.equal(j.meldingen.action.label, 'Web Push aanzetten');
  assert.equal(j.publiek.state, 'aan');
  f.lookup!.deezer = false;
  const k = byId(f);
  assert.equal(k.liedjes.state, 'deels');
  assert.equal(k.liedjes.action.label, 'Deezer aanzetten');
});

test('a dataset that does not fit opens the disk status and says what to free', () => {
  const f = fresh();
  f.catalogue!.free = 1*GB;
  const j = byId(f);
  const choco = item(j.akkoorden, 'ChoCo');
  assert.match(choco.note, /1 GB vrij · maak nog 1,1 GB vrij/);
  assert.equal(choco.action, 'Schijfruimte bekijken');
  assert.match(j.akkoorden.action.to, /focus=admHealth/);
  assert.notEqual(j.akkoorden.action.label, 'Download voorstellen');
  f.catalogue!.free = undefined;
  assert.match(item(byId(f).akkoorden, 'ChoCo').note, /vrije ruimte onbekend/);
});

test('enabled datasets, a storage machine and a stale processing machine are reported honestly', () => {
  const f = fresh();
  f.catalogue!.config.chordonomicon = true;
  f.catalogue!.config.choco = true;
  f.catalogue!.datasets[2].rows = 10;
  f.storage!.worker = {healthy: false, revoked: false, machine: 'm_fixture', name: 'zolder'};
  f.parts = {available: true, online: true};
  f.health!.stems_worker = {stale: true};
  const j = byId(f);
  assert.ok(item(j.akkoorden, 'ChoCo').on);
  assert.match(item(j.akkoorden, 'Chordonomicon').note, /wacht op de eerste download/);
  assert.equal(item(j.opnames, 'Opslagmachine').on, false);
  assert.match(item(j.opnames, 'Opslagmachine').to, /tab=machines&focus=admMachSummary/);
  assert.equal(j.partijen.state, 'uit');
  assert.match(item(j.opnames, 'Opslagmachine').note!, /zolder: niet bereikbaar/);
  assert.match(j.partijen.items[0].note!, /Contact verlopen/);
});

test('missing status is unknown rather than a guess', () => {
  const f = fresh();
  delete f.lookup; delete f.catalogue; delete f.health;
  const j = byId(f);
  assert.equal(j.liedjes.state, 'onbekend');
  assert.equal(j.akkoorden.state, 'onbekend');
  assert.equal(j.opnames.state, 'onbekend');
});

test('datasets follow where the catalogue lives', () => {
  const f = fresh();
  f.catalogue!.config.choco = true;
  f.catalogue!.location = {where: 'worker', worker: {free: 100*GB, datasets: [{id: 'choco', rows: 1200, running: false}]}};
  const choco = item(byId(f).akkoorden, 'Akkoorden uit ChoCo');
  assert.equal(choco.on, true);
  assert.match(choco.note!, /op de opslagmachine/);
  assert.match(item(byId(f).liedjes, 'Lokale MusicBrainz-index').note!, /vrij · op de opslagmachine · past/);
  f.catalogue!.location = {where: 'off'};
  const off = item(byId(f).akkoorden, 'Akkoorden uit ChoCo');
  assert.equal(off.on, false);
  assert.equal(off.action, 'Plek kiezen');
  assert.match(off.to, /tab=machines&focus=admCatWhere/);
});

test('Beheer speaks of machines, never of workers', async () => {
  const {readFileSync} = await import('node:fs');
  for (const name of ['beheer', 'adminworkers', 'admindashboard', 'serversetup', 'catalogueadmin', 'stemload', 'partpolicy']) {
    const src = readFileSync(new URL(`./${name}.ts`, import.meta.url), 'utf8');
    // Only Dutch strings count: identifiers such as stems_worker stay.
    assert.doesNotMatch(src, /werker/i, name);
  }
});

test('a running, a failed and a blocked dataset say where they are and what to do', () => {
  const f = fresh();
  f.catalogue!.config.musicbrainz = true;
  f.catalogue!.config.chordonomicon = true;
  f.catalogue!.config.choco = true;
  const T = 1_800_000_000;
  f.catalogue!.datasets[0] = {...f.catalogue!.datasets[0], running: true,
    progress: {phase: 'import', step: 4, steps: 7, done: 38, total: 100, started: T, phase_started: T, moved: T}};
  f.catalogue!.datasets[1] = {...f.catalogue!.datasets[1], error: 'Deze server kan huggingface.co niet bereiken (uitgaand verkeer geblokkeerd?).', cause: 'blocked'};
  f.catalogue!.datasets[2] = {...f.catalogue!.datasets[2], error: 'Download beschadigd (controlesom klopt niet). De volgende poging begint opnieuw.', cause: 'checksum'};
  const j = byId(f);
  assert.match(item(j.liedjes, 'MusicBrainz-index').note, /Aangezet · importeren \(stap 4 van 7\) · 38 %/);
  const blocked = item(j.akkoorden, 'Chordonomicon');
  assert.match(blocked.note, /nog niet gelukt: Deze server kan huggingface\.co niet bereiken/);
  assert.equal(blocked.action, 'Verbinding testen');
  assert.match(blocked.to, /tab=overzicht&focus=admNetCheck/);
  assert.equal(item(j.akkoorden, 'ChoCo').action, 'Catalogus bekijken');
  // An installed index that is being refreshed stays on and says so.
  f.catalogue!.datasets[0].rows = 5;
  assert.match(item(byId(f).liedjes, 'MusicBrainz-index').note, /5 items · wordt bijgewerkt: importeren/);
});

test('after a connection test, unreachable hosts in use mark their journey', () => {
  const f = fresh();
  f.catalogue!.config.choco = true;
  f.net = [
    {host: 'musicbrainz.org', group: 'lookup', use: 'always', cause: 'ok', text: 'Bereikbaar.'},
    {host: 'api.deezer.com', group: 'lookup', use: 'deezer', cause: 'blocked', text: 'Deze server kan api.deezer.com niet bereiken (uitgaand verkeer geblokkeerd?).'},
    {host: 'api.spotify.com', group: 'lookup', use: 'spotify', cause: 'dns', text: 'Kan api.spotify.com niet vinden (DNS).'}, // no Spotify keys: not in use
    {host: 'zenodo.org', group: 'catalogue', use: 'choco', cause: 'tls', text: 'Beveiligde verbinding met zenodo.org mislukt.'},
    {host: 'huggingface.co', group: 'catalogue', use: 'chordonomicon', cause: 'blocked', text: 'x'}, // Chordonomicon is off
    {host: 'push.example', group: 'push', use: 'push', cause: 'ok', text: 'Bereikbaar.'},
  ];
  const j = byId(f);
  const songs = item(j.liedjes, 'Verbinding');
  assert.equal(songs.on, false);
  assert.match(songs.note, /^Deze server kan api\.deezer\.com niet bereiken \(uitgaand verkeer geblokkeerd\?\)\.$/);
  assert.equal(j.liedjes.state, 'deels');
  assert.equal(j.liedjes.action.label, 'Verbinding testen');
  assert.match(item(j.akkoorden, 'Verbinding').note, /zenodo\.org/);
  assert.doesNotMatch(item(j.akkoorden, 'Verbinding').note, /huggingface/);
  assert.equal(item(j.meldingen, 'Verbinding'), undefined);
  // A catalogue on the worker does not depend on this server's reach.
  f.catalogue!.location = {where: 'worker', worker: {free: 100*GB, datasets: []}};
  assert.equal(item(byId(f).akkoorden, 'Verbinding'), undefined);
});

test('e-mail: uit without a mail server, deels until a test mail arrives, aan after; the uses are extras', () => {
  const mail = (m: Partial<NonNullable<SetupFacts['mail']>>) => byId({...fresh(), mail: {configured: false, on: true, test_ok: false, env: false, notices: false, digest: false, recovery: false, ...m}}).email;
  let j = mail({});
  assert.equal(j.state, 'uit');
  assert.equal(j.action.label, 'E-mail instellen');
  assert.match(j.action.to, /tab=inrichten&focus=admMailBox/);
  j = mail({configured: true});
  assert.equal(j.state, 'deels');
  assert.equal(j.action.label, 'Testmail sturen');
  j = mail({configured: true, test_ok: true});
  assert.equal(j.state, 'aan');
  assert.ok(item(j, 'Herstellen').optional && !item(j, 'Herstellen').on);
  assert.equal(j.action.label, 'Meldingen aanzetten');
  j = mail({configured: true, test_ok: true, on: false});
  assert.equal(j.state, 'deels');
  assert.equal(j.action.label, 'E-mail aanzetten');
  assert.equal(byId(fresh()).email.state, 'onbekend');
});

test('FrameWorks is optional and its admin journey requires verification and a healthy connection', () => {
  const view=(ready:boolean,verified:boolean,failures=0)=>byId({...fresh(),frameworks:{ready,verified,failures,connected:true}}).video;
  assert.equal(view(false,false).state,'uit');
  assert.match(view(false,false).items[0].note!,/nog niet geverifieerd/);
  assert.match(view(false,true,3).items[0].note!,/verstoord/);
  assert.equal(view(true,true).state,'aan');
  assert.match(view(true,true).action.to,/focus=admFWBox/);
});

test('setup actions, disk limits and the Spotify callback follow the chosen language', async () => {
  const { readFileSync } = await import('node:fs');
  const { useLanguage } = await import('./i18n.ts');
  const facts = fresh();
  facts.origin = 'https://akkoord.example/';
  facts.catalogue!.free = 2.9 * GB;
  try {
    for (const language of ['en', 'de', 'fr'] as const) {
      const dict = JSON.parse(readFileSync(new URL(`../../i18n/${language}.json`, import.meta.url), 'utf8'));
      useLanguage(language, dict);
      const admin = byId(facts);
      assert.equal(admin.liedjes.action.label, dict['journeyAdmin.spotify']);
      assert.equal(admin.akkoorden.action.label, dict['journeyAdmin.download']);
      const help = item(admin.liedjes, 'Spotify').note;
      assert.ok(help.includes('https://akkoord.example/api/oauth/spotify/callback'));
      assert.ok(help.includes('Client ID') && help.includes('Client Secret'));
      const space = item(admin.liedjes, dict['uiBeheer.lokaleMusicBrainzIndex']).note;
      assert.ok(space?.includes(language === 'en' ? '2.9 GB' : '2,9 GB'));
      assert.doesNotMatch(help + space, /Maak een app|vraagt | vrij|maak nog/);
    }
  } finally { useLanguage('nl', null) }
});
