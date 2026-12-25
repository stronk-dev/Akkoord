import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basis, journeys, publicLine, MANUAL, PROXY_TEST, type Basics, type SetupFacts } from './serversetup.ts';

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
  // One box with machines and video in use, so every journey is listed.
  advanced: {machines: true, video: true},
});
const byId = (f: SetupFacts) => Object.fromEntries(journeys(f).map(j => [j.id, j]));
const item = (j: {items: {label: string}[]}, label: string) => j.items.find(i => i.label.includes(label)) as any;

test('a fresh server: keyless sources make song lookup Aan; extras are listed with what they add', () => {
  const j = byId(fresh());
  assert.deepEqual(Object.keys(j), ['liedjes', 'akkoorden', 'meldingen', 'email', 'video', 'opnames', 'publiek', 'partijen']);
  // Contact and backup moved into Basis; Uitbreidingen no longer list them.
  assert.equal(item(j.opnames, 'Back-up'), undefined);
  assert.equal(item(j.publiek, 'Naam en contact'), undefined);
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
  assert.equal(j.opnames.state, 'aan');
  assert.equal(j.publiek.state, 'aan');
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
  assert.match(item(byId(f).akkoorden, 'ChoCo').note, /vrije opslag onbekend/);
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
  assert.equal(off.action, 'Kiezen waar hij draait');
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

// Basis: what every server needs. Address, HTTPS and the proxy come from this
// very request; the proxy test keeps its date; contact and backup as before.
const origin = 'https://akkoord.example';
const behind = (b: Partial<Basics> = {}): Basics => ({public_url: origin, host: 'akkoord.example', secure: true, proto: 'https', forwarded: true,
  real_ip: true, peer: '172.30.80.2', trusted_proxy: '172.30.80.2', trusted: true, chunk: 16 << 20,
  last: {at: 1_800_000_000, upload: true, stream: true}, ...b});
const green = (): SetupFacts => ({...fresh(), origin, basics: behind(), about: {operator_name: 'Noor', operator_contact: 'via de band'},
  health: {ffmpeg: true, backup: {configured: true, recovery: true}}});
const basisItem = (f: SetupFacts, label: string) => basis(f).items.find(i => i.label === label)!;

test('Basis: a single box behind Caddy with a contact and a backup is done', () => {
  const b = basis(green());
  assert.equal(b.id, 'basis');
  assert.deepEqual(b.items.map(i => i.label), ['Adres', 'HTTPS', 'Proxy', 'Naam en contact', 'Back-up']);
  assert.equal(b.state, 'aan');
  assert.ok(b.items.every(i => i.on && !i.optional));
  assert.match(basisItem(green(), 'Proxy').note!, /in orde\. Getest op /);
  assert.equal(basisItem(green(), 'Proxy').to, PROXY_TEST);
  // Uitbreidingen never decide Basis: mail, Frameworks and Partijen off.
  const f = green();
  f.mail = {configured: false, on: true, test_ok: false, env: false, notices: false, digest: false, recovery: false};
  assert.equal(basis(f).state, 'aan');
});

test('Basis: the fresh server says what is missing and where to set it', () => {
  const f: SetupFacts = {...fresh(), origin: 'http://localhost:8080', basics: behind({public_url: '', secure: false, proto: '', forwarded: false, real_ip: false, peer: '127.0.0.1', trusted_proxy: '', trusted: false, last: undefined})};
  const b = basis(f);
  assert.equal(b.state, 'uit');
  assert.match(basisItem(f, 'Adres').note!, /AKKOORD_PUBLIC_URL/);
  assert.ok(basisItem(f, 'Adres').to.startsWith(MANUAL + '#the-public-address'));
  assert.match(basisItem(f, 'HTTPS').note!, /Alleen op deze computer/);
  assert.match(basisItem(f, 'Proxy').note!, /Geen proxy gezien/);
  assert.equal(basisItem(f, 'Naam en contact').on, false);
  assert.equal(basisItem(f, 'Back-up').on, false);
  // The first missing item is the card's one action.
  assert.equal(b.action.label, 'Zo richt je het in');
  // Without the server's answer, Basis is unknown, never green.
  assert.equal(basis({...fresh(), origin}).state, 'onbekend');
});

test('Basis: each proxy fault names its own fix', () => {
  const at = (b: Partial<Basics>, here = origin) => basisItem({...green(), origin: here, basics: behind(b)}, 'Proxy');
  assert.match(at({real_ip: false}).note!, /X-Real-IP/);
  assert.match(at({trusted_proxy: '', trusted: false}).note!, /AKKOORD_TRUSTED_PROXY op 172\.30\.80\.2/);
  assert.match(at({trusted_proxy: '10.0.0.1', trusted: false}).note!, /staat op 10\.0\.0\.1, maar je proxy komt binnen vanaf 172\.30\.80\.2/);
  const untested = at({last: undefined});
  assert.equal(untested.on, false);
  assert.equal(untested.to, PROXY_TEST);
  assert.equal(untested.action, 'Proxy testen');
  const refused = at({last: {at: 1_800_000_000, upload: false, stream: false, status: 413}});
  assert.equal(refused.on, false);
  assert.match(refused.note!, /16 MB werd geweigerd \(fout 413\).*client_max_body_size.*proxy_buffering off.*Getest op/);
  assert.equal(refused.action, 'Opnieuw testen');
  // HTTPS: the browser on HTTPS but no X-Forwarded-Proto reaching Akkoord.
  assert.match(basisItem({...green(), basics: behind({secure: false, proto: ''})}, 'HTTPS').note!, /X-Forwarded-Proto/);
  // Another address than the configured one: open Beheer there.
  const other = basisItem({...green(), origin: 'http://192.168.1.20:8080'}, 'Adres');
  assert.equal(other.on, false);
  assert.equal(other.to, origin + '/beheer');
  assert.match(other.note!, /via http:\/\/192\.168\.1\.20:8080/);
  // A proxy on this computer (a local test of the proxy): HTTPS counts.
  assert.equal(basisItem({...green(), origin: 'http://127.0.0.1:18100', basics: behind({public_url: 'http://127.0.0.1:18100'})}, 'HTTPS').on, true);
});

test('machines and video stay out of sight until set up', () => {
  const f = {...fresh(), advanced: {machines: false, video: false}};
  assert.deepEqual(journeys(f).map(j => j.id), ['liedjes', 'akkoorden', 'meldingen', 'email', 'opnames', 'publiek']);
  assert.deepEqual(journeys({...f, advanced: {machines: false, video: true}}).map(j => j.id).includes('video'), true);
  assert.deepEqual(journeys({...f, advanced: {machines: true, video: false}}).map(j => j.id).includes('partijen'), true);
  // Every Uitbreiding item is optional or decides only its own card.
  for (const j of journeys(f)) for (const i of j.items) assert.notEqual(i.label, 'Back-up');
});

test('the manual anchors exist in SELFHOST', async () => {
  const {readFileSync} = await import('node:fs');
  const src = readFileSync(new URL('../../../SELFHOST.md', import.meta.url), 'utf8');
  const anchors = new Set([...src.matchAll(/^#+ (.+)$/gm)].map(m => m[1].trim().toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-')));
  const used = [...readFileSync(new URL('./serversetup.ts', import.meta.url), 'utf8').matchAll(/'#([a-z0-9-]+)'/g)].map(m => m[1]).filter(a => a !== 'proxytest');
  assert.ok(used.length >= 4, String(used));
  for (const a of used) assert.ok(anchors.has(a), a);
});

// E19: a backup to a folder on this server counts as the Basis backup; the
// item leads to the Back-up card's folder form, and an unmounted disk turns it
// red at once.
test('Basis: the backup item leads to the folder and counts it', () => {
  const none = {...green(), health: {ffmpeg: true, backup: {configured: false}}};
  const off = basisItem(none, 'Back-up');
  assert.equal(off.on, false);
  assert.match(off.note!, /map op een tweede schijf, USB-schijf of NAS/);
  assert.equal(off.to, '/beheer?tab=bewaken&focus=admBackup');
  assert.equal(off.action, 'Back-up instellen');
  assert.equal(basis(none).action.to, off.to, 'the one missing item is the card action');
  const on = basisItem({...green(), health: {ffmpeg: true, backup: {configured: true, folder: '/mnt/usb', recovery: true}}}, 'Back-up');
  assert.equal(on.on, true);
  assert.match(on.note!, /\/mnt\/usb/);
  const away = basisItem({...green(), health: {ffmpeg: true, backup: {configured: true, folder: '/mnt/usb', stale: true, error: 'not_mounted'}}}, 'Back-up');
  assert.equal(away.on, false);
  assert.match(away.note!, /niet bereikbaar/);
});

// E20: a running backup counts only once the recovery sheet is kept; until
// then the item leads straight to the sheet on the Back-up card.
test('Basis: the backup waits for the recovery sheet', () => {
  const open = basisItem({...green(), health: {ffmpeg: true, backup: {configured: true, folder: '/mnt/usb'}}}, 'Back-up');
  assert.equal(open.on, false);
  assert.match(open.note!, /herstelblad is nog niet bewaard/);
  assert.equal(open.action, 'Herstelblad bewaren');
  assert.equal(open.to, '/beheer?tab=bewaken&focus=admBackup&row=recovery');
  // Stale wins: first get the backup running again.
  const stale = basisItem({...green(), health: {ffmpeg: true, backup: {configured: true, folder: '/mnt/usb', stale: true}}}, 'Back-up');
  assert.equal(stale.to, '/beheer?tab=bewaken&focus=admBackup');
  assert.doesNotMatch(stale.note!, /herstelblad/);
});

// OPR-2: a backup that failed its Hersteltest, was never tested after a
// week, or misses originals kept elsewhere is never "in orde" in Basis.
test('Basis: a failed or never-run Hersteltest and missing originals keep the backup open', () => {
  const kept = {configured: true, folder: '/mnt/usb', recovery: true};
  const failed = basisItem({...green(), health: {ffmpeg: true, backup: {...kept, check: 'failed'}}}, 'Back-up');
  assert.equal(failed.on, false);
  assert.match(failed.note!, /hersteltest is mislukt/);
  assert.equal(failed.to, '/beheer?tab=bewaken&focus=admBackup');
  const never = basisItem({...green(), health: {ffmpeg: true, backup: {...kept, check: 'never'}}}, 'Back-up');
  assert.equal(never.on, false);
  assert.match(never.note!, /nog nooit getest/);
  const away = basisItem({...green(), health: {ffmpeg: true, backup: {...kept, originals_away: true}}}, 'Back-up');
  assert.equal(away.on, false);
  assert.match(away.note!, /originelen van elders/);
  assert.equal(basis({...green(), health: {ffmpeg: true, backup: {...kept, check: 'failed'}}}).state === 'aan', false);
});

// R2-6 (band leader, 25 Dec 2026, "Telt als 'Deels'"): the only backup on
// the database's own disk counts for half: the item says Deels, leads to
// the Back-up card for a second disk, and Basis is Deels, not Aan.
test('Basis: a backup on the database disk is Deels and asks for a second disk', () => {
  const kept = {configured: true, folder: '/srv/backup', recovery: true};
  const one = basisItem({...green(), health: {ffmpeg: true, backup: {...kept, one_disk: true}}}, 'Back-up');
  assert.equal(one.on, false);
  assert.equal(one.partial, true);
  assert.match(one.note!, /dezelfde schijf als de database/);
  assert.equal(one.action, 'Tweede schijf kiezen');
  assert.equal(one.to, '/beheer?tab=bewaken&focus=admBackup');
  assert.equal(basis({...green(), health: {ffmpeg: true, backup: {...kept, one_disk: true}}}).state, 'deels');
  // A failed Hersteltest still says that first.
  const failed = basisItem({...green(), health: {ffmpeg: true, backup: {...kept, one_disk: true, check: 'failed'}}}, 'Back-up');
  assert.equal(failed.partial, undefined);
  assert.match(failed.note!, /hersteltest is mislukt/);
  const two = basisItem({...green(), health: {ffmpeg: true, backup: {...kept}}}, 'Back-up');
  assert.equal(two.on, true);
});

// One line under Basis: what is public on this server and who moderates it,
// derived from the switches the server serves now (E63).
test('the Basis line names what is public and who moderates, from the switches', () => {
  const on = publicLine({pages: true, agenda: true, discover: false, musician: true, cafe: []});
  assert.match(on, /bandpagina's met hun releases/);
  assert.match(on, /muzikantpagina's/);
  assert.match(on, /de uitagenda/);
  assert.doesNotMatch(on, /Luisteren/);
  assert.match(on, /Het Café modereert beheer\./);
  assert.match(on, /over een plein ook bij zijn moderatoren/);
  const named = publicLine({pages: true, agenda: false, discover: true, musician: false, cafe: ['Ivo', 'Noor']});
  assert.match(named, /Het Café modereert beheer en Ivo en Noor\./);
  assert.doesNotMatch(named, /uitagenda/);
  const off = publicLine({pages: false, agenda: false, discover: false, musician: false, cafe: []});
  assert.match(off, /Openbaar op deze server: niets: openbare pagina's staan uit\./);
});
