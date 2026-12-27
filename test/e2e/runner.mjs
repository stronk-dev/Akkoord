// The e2e runner: picks scripts (all, --only, or --changed BASE via map.txt),
// runs them in parallel lanes, each script against a fresh server and data
// dir of its own, never stops at the first FAIL, and ends with a summary.
// No npm dependencies. See test/e2e/README.md.
//
//   node test/e2e/runner.mjs [--changed BASE [--head REF]] [--only a,b] [--jobs N]
//                            [--rerun-failed] [--list] [--clean]
// --head REF: choose for a committed branch instead of the working tree
// (only with --list). --plain: map.txt alone, without the narrowing rules.
//
// Env: E2E_JOBS (lanes; default min(4, cpus/2); 1 = serial), PORT (server
// base, default 18100), CDP_PORT (browser base, default 19100; lane k uses
// PORT+16k and CDP_PORT+16k), E2E_TIMEOUT (seconds per script, default 600),
// E2E_ALLOW_FLAKY=1 (a script that fails and then passes alone does not fail
// the run), CHROME (browser binary, as in cdp.mjs).
import { catalogue, selection, partition, combine, changedJourneys } from './reach-plan.mjs';
import { checkLoad, clean, processes, jobProcess } from './browser-clean.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, createWriteStream, symlinkSync, unlinkSync, chmodSync } from 'node:fs';
import { tmpdir, availableParallelism } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMap, parseMap, select as pick, changedFiles, workTree, atRef, jobNames } from './select.mjs';
import * as cpuload from './cpuload.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PREFIX = 'akkoord-e2e-'; // every temp dir of a run; e2e-clean matches on it
process.chdir(ROOT);

// ---------------------------------------------------------------------------
// The scripts. Each runs alone against a fresh server, so none depends on
// another's state; setup() makes the bands and invites it needs (workspace
// ids count from 1 in a fresh database). est = seconds in a 4-lane run, used
// to start the longest first (bin/e2e/times.json, from earlier runs, wins).
// server: extra server flags; host: the host in the base URL; timeout: seconds
// for a script that needs longer than E2E_TIMEOUT.
// ---------------------------------------------------------------------------
const JOBS = {
  identity:       { est: 2, env: c => ({ SERVER_PID: String(c.serverPid) }), setup: c => [c.bin, c.db, c.addr] },
  rondleiding:    { est: 40, setup: c => [c.newBand('Oever'), c.direct(1)] },
  // The tour's examples (F11): an empty band, a second member who adds songs, the database to search.
  rondleidingvoorbeeld: { est: 45, setup: c => [c.newBand('Leegband'), c.direct(1), c.db] },
  // The tour's music chapters (F12): an empty band (examples) and a full band (real, the sample songs).
  rondleidingmuziek: { est: 300, setup: c => [c.newBand('Leegmuziek'), c.newBand('Volmuziek')] },
  rondleidingband: { est: 60, setup: c => [c.newBand('Leegband'), c.newBand('Volband')] },
  rondleidingbuiten: { est: 60, setup: c => [c.newBand('Polderband'), c.direct(1)] },
  // The tour shows only the real app (F22): an empty band walks every chapter; a band with three songs walks Samen kiezen.
  rondleidingecht: { est: 420, timeout: 1500, setup: c => [c.newBand('Leegecht'), c.newBand('Volecht')] },
  // Hoe werkt dit? in one consistent spot per place (F22): every place at 390 and 1440, light and dark.
  uitlegkijk: { est: 240, timeout: 1200, setup: c => [c.newBand('Kijkband')] },
  // The tour per role (F15): a founder and five others (stand-in, lid, aanhang, one without a band, an admin without a band).
  rondleidingrollen: { est: 90, setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.direct(1), c.direct(1), c.direct(1), c.bin, c.db] },
  // Begin hier per role (UX §4ad): Anna founds, Kees joins as lid, Ivo becomes invaller then aanhang (by sqlite3).
  // The first time per persona (F19): Noor's empty band, Anna's full band (she invites the others by personal link), the CLI for an admin.
  eerstekeer:     { est: 150, setup: c => [c.newBand('Noorband'), c.newBand('De Wolven'), c.bin, c.db] },
  // Claiming a seat of an imported band (V12): seats by sqlite3, the operator's claim-seat, a lid's link, Toch weigeren.
  plekovername:   { est: 40, setup: c => [c.newBand('Avondrood'), c.bin, c.db] },
  meenemen:       { est: 40, setup: c => [c.newBand('Avondrood'), c.bin, c.db] },
  beginhier:      { est: 25, setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.db] },
  hulp:           { est: 30, setup: c => [c.newBand('De Wolven'), c.direct(1), c.db] },
  journeys:       { est: 20, setup: c => [c.newBand('Testband'), c.bin, c.db] },
  band:           { est: 45,  setup: c => [c.newBand('Testband')] },
  songs:          { est: 76, setup: c => [c.newBand('Songband'), c.direct(1)] },
  versiering:     { est: 20, setup: c => [c.newBand('Versierband'), c.direct(1)] },
  // A short "net nog hier" grace and away limit, so the script can wait them out.
  presence:       { est: 75, server: ['-presence-grace', '8s', '-presence-away', '14s'], setup: c => [c.newBand('Hierband'), c.direct(1)] },
  editview:       { est: 30, setup: c => [c.newBand('Bekijkband'), c.direct(1)] },
  // Vera and Dirk join too and become invaller and coach (by sqlite3) for Als voorstel aan de band (S66).
  proberen:       { est: 40, setup: c => [c.newBand('Proberband'), c.direct(1), c.direct(1), c.direct(1), c.db] },
  play:           { est: 10,  setup: c => [c.newBand('Speelband')] },
  // The machine link on a loopback port; the script links a machine identity (fakemachine.mjs).
  jobs:           { est: 12, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3)], env: c => ({ SERVER_PID: String(c.serverPid) }), setup: c => [c.newBand('Testband'), c.bin, c.db, c.addr, c.newBand('Tweede band')] },
  // The app without ffmpeg; the script links a real `akkoord machine -kinds peaks,proxy,…`.
  workerjobs:     { est: 30, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3), '-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('Verwerkband'), c.direct(1), c.bin, c.db] },
  // Forces failures in the disposable database (sqlite3), as jobs does.
  procview:       { est: 30, setup: c => [c.newBand('Verwerkband'), c.direct(1), c.bin, c.db] },
  // Derived files per recording and photo, the admin's job view (sqlite3 for a waiting job).
  bestanden:      { est: 35, setup: c => [c.newBand('Bestandenband'), c.direct(1), c.bin, c.db] },
  recordings:     { est: 104, setup: c => [c.newBand('Opnameband'), c.direct(1)] },
  capture:        { est: 14, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('Testband'), c.direct(1), c.newBand('Zijband')] },
  judge:          { est: 16, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('Testband'), c.direct(1)] },
  recchanges:     { est: 10, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('Testband'), c.direct(1)] },
  recnoff:        { est: 16,  server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('Zonderband')] },
  recordingdates: { est: 16,  setup: c => [c.newBand('Opnameband')] },
  walkthrough:    { est: 21, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  practice:       { est: 31,  setup: c => [c.newBand('Oefenband'), c.direct(1)] },
  widescreen:     { est: 145, setup: c => [c.newBand('Breedband'), c.db] },
  catchup:        { est:  9,  setup: c => [c.newBand('Trio'), c.direct(1), c.db] },
  sessies:        { est:  9,  setup: c => [c.newBand('Trio'), c.direct(1), c.db] },
  sessionpage:     { est:  9,  setup: c => [c.newBand('Trio'), c.direct(1), c.db] },
  recfind:         { est: 12,  setup: c => [c.newBand('Trio'), c.direct(1), c.db] },
  // S88: Opnames → Liedjes finds archived nights (Archief, Terughalen) and unfinished drafts (Verder werken) again; two members.
  reclib:          { est: 8,   setup: c => [c.newBand('Trio'), c.direct(1), c.db] },
  // S54: Opnames' head, Per liedje's song cards, Toevoegen as an evening, the session player's ⋯.
  opnameslean:     { est: 10,  setup: c => [c.newBand('Trio'), c.db] },
  // The afspraak page (K47): two members of one band.
  afspraak:        { est: 20, setup: c => [c.newBand('Afspraakband'), c.direct(1)] },
  // S96 B5: one answer covers every date of its dagdeel (Geldt voor beide); two members of one band.
  dagdeel:         { est: 15, setup: c => [c.newBand('Dagdeelband'), c.direct(1)] },
  // The evening's kladblok (E81): two leden live, a third who becomes invaller and aanhang by sqlite3, and Anna's second band.
  kladblok:        { est: 40, setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.db, c.newBand('Koperkapel')] },
  bezetting:       { est: 25, setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.direct(1), c.direct(1), c.db] },
  invaldatum:      { est: 30, setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1)] },
  compleet:       { est: 10,  setup: c => [c.newBand('Kwartet'), c.direct(1), c.direct(1), c.direct(1), c.db] },
  // The planner's month and list (G24): the whole cell a target, faces, the filter bar kept per band, Delen from it.
  plannerfilter:  { est: 40,  setup: c => [c.newBand('Kwartet'), c.direct(1), c.direct(1), c.direct(1)] },
  wideobjects:    { est: 155, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  keyboard:       { est: 25, setup: c => [c.newBand('Toetsband'), c.direct(1), c.bin, c.db] },
  werkmoment:     { est: 25, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  objectpage:     { est: 30, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  // A medley as one slot (E88): the row toggle, print, Podium with Bladeren, the briefs signed out.
  setlists:       { est: 20, setup: c => [c.newBand('Coverband')] },
  achterdehand:   { est: 30, setup: c => [c.newBand('Coverband'), c.direct(1)] },
  // Achter de hand beyond the set panel (M44): Setlijsten, Liedjes, Vul aan, Gespeeld, a follower and a sub night on Podium.
  reserveoveral:  { est: 45, setup: c => [c.newBand('Coverband'), c.direct(1), c.direct(1)] },
  // A set's draft after the page went away mid-save (M74): Afspelen saves it first; a save that reached the band is no conflict.
  setdraft:       { est: 20, setup: c => [c.newBand('Coverband')] },
  redrawmenu:     { est: 25, setup: c => [c.newBand('Coverband'), c.direct(1)] },
  redrawkeep:     { est: 40, setup: c => [c.newBand('Coverband'), c.direct(1)] },
  // Achter de hand on paper and on the personal brief (W84).
  reserveprint:   { est: 20, setup: c => [c.newBand('Coverband')] },
  programmatelt:  { est: 30, setup: c => [c.newBand('Repetitieband')] },
  klaarna:        { est: 30, setup: c => [c.newBand('Oefenband'), c.direct(1)] },
  // Podium: a request from search (Erbij, In plaats van, also at the last song) and the reader's own Volgende line (M43).
  podiumverzoek:  { est: 35, setup: c => [c.newBand('Coverband'), c.direct(1)] },
  setphone:       { est: 25, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  rehearse:       { est:  6,  setup: c => [c.newBand('Repetitieband'), c.direct(1)] },
  gear:           { est: 12, setup: c => [c.newBand('De Maten'), c.direct(1)] },
  needs:          { est: 45, setup: c => [c.newBand('De Kade'), c.direct(1), c.direct(1), c.direct(1), c.direct(1), c.newBand('Buren'), c.bin, c.db] },
  conflict:       { est: 22, setup: c => [c.newBand('De Bogen'), c.direct(1)] },
  // ROB-0/ROB-6: loads that fail are not asked again in a loop; a song deleted while edited says so.
  fetchloop:      { est: 40, setup: c => [c.newBand('De Lussen'), c.direct(1)] },
  consent:        { est: 22, setup: c => [c.newBand('De Maten'), c.direct(1)] },
  overlay:        { est: 6,   setup: c => [c.newBand('Kwartet')] },
  songroles:      { est: 10,  setup: c => [c.newBand('Trio'), c.direct(1),c.db] },
  // J57: a bassist who sings one song, a sax player and the leader in one band.
  instruments:    { est: 25, setup: c => [c.newBand('Havenband'), c.direct(1), c.direct(1)] },
  partcues:       { est: 8, setup: c => [c.newBand('Samenzangband'), c.direct(1), c.direct(1)] },
  // M46: Fenna writes cues, Lies sings as Backing, Bram sings without a part in the song.
  cuefind:        { est: 10, setup: c => [c.newBand('Nachttreinband'), c.direct(1), c.direct(1)] },
  midi:           { est: 6, setup: c => [c.newBand('Midiband'), c.direct(1)] },
  overleg:        { est: 12,  setup: c => [c.newBand('Overlegband'), c.direct(1)] },
  // S48: Overleg at a glance (Inbox rows, one list at 1440, the composer, Waarover? once).
  overlegblik:    { est: 10,  setup: c => [c.newBand('Blikband'), c.direct(1)] },
  // Tagging someone while typing (F25): the @ picker and the in-field highlight in Overleg and a recording comment.
  noemen:         { est: 30,  setup: c => [c.newBand('Noemband'), c.direct(1)] },
  // W37 (A1 4C): one composer: take comments and rehearsal notes keep drafts, tag, speak the language, undo a delete.
  composer:       { est: 12,  setup: c => [c.newBand('Schrijfband'), c.direct(1)] },
  kiezen:         { est: 10,  setup: c => [c.newBand('Kiesband'), c.direct(1)] },
  // E87: a coverband's 300 songs, filtered by key, tempo and label at 390 and 1440.
  repfilter:      { est: 40,  setup: c => [c.newBand('Kermisband'), c.direct(1)] },
  import:         { est: 14,  setup: c => [c.newBand('Importband')] },
  sources:        { est: 10,  setup: c => [c.newBand('Bronnenband'), c.direct(1)] },
  bulksources:    { est: 8,   setup: c => [c.newBand('Aanvulband')] },
  // M29: a PDF as a member's own reading view on Podium and in the set, offline.
  pdfread:        { est: 20,  setup: c => [c.newBand('Blazersband'), c.direct(1)] },
  // M30: the own pen on a PDF reading view, per page, private, offline; Vervangen and the page count.
  pdfink:         { est: 25,  setup: c => [c.newBand('Blazersband'), c.direct(1)] },
  docimport:      { est: 20,  setup: c => [c.newBand('Blazersband'), c.direct(1)] },
  chords:         { est: 6,  setup: c => [c.newBand('Schemaband')] },
  history:        { est: 12, setup: c => [c.newBand('Geschiedenisband')] },
  anchor:         { est: 10,  setup: c => [c.newBand('Ankerband')] },
  recformats:     { est: 36,  setup: c => [c.newBand('Formaatband')] },
  social:         { est: 33, setup: c => [c.newBand('Sociaalband'), c.direct(1), c.newBand('Buurband')] },
  align:          { est: 60, setup: c => [c.newBand('Uitlijnband')] },
  tempo:          { est: 12, setup: c => [c.newBand('De Maten')] },
  meetikken:      { est: 14, setup: c => [c.newBand('De Tikkers')] },
  layout:         { est: 16, setup: c => [c.newBand('De Maten')] },
  // Whole labels in English, German and French (S41): Podium, the stage sheet, planner, Vandaag, set page, Beheer.
  labelslang:     { est: 60, setup: c => [c.newBand('Talenband'), c.bin, c.db] },
  tabsheet:       { est: 25, setup: c => [c.newBand('Tabkaart')] },
  tabedit:        { est: 15, setup: c => [c.newBand('Tabband')] },
  aanvullen:      { est: 40, setup: c => [c.newBand('Aanvulband')] },
  aanvullentake:  { est: 15, setup: c => [c.newBand('Telband')] },
  aanvullentools: { est: 30, setup: c => [c.newBand('Gereedschapband')] },
  aanvullentab:   { est: 30, setup: c => [c.newBand('Tabband')] },
  kant:           { est: 9,  setup: c => [c.newBand('Kantlijnband'), c.direct(1)] },
  // Jouw partij (G25 B9): a leader and a new member on alto sax.
  eigenpartij:    { est: 8,  setup: c => [c.newBand('De Kraaien'), c.direct(1)] },
  // Opmerkingen at the words (G25 B5): a leader and a member who sings.
  opmerking:      { est: 10, setup: c => [c.newBand('Zoutband'), c.direct(1)] },
  // Role lanes, mapping through alignment, Podium for my part (G25 B8): a leader and the second voice.
  rolelanes:      { est: 12, setup: c => [c.newBand('Havenband'), c.direct(1)] },
  // The leader's words on the song page, editor and sources (W45, W41): one member.
  songwords:      { est: 6,  setup: c => [c.newBand('Woordband')] },
  ikwoorden:      { est: 8,  setup: c => [c.newBand('Wolven'), c.bin, c.db] },
  pen:            { est: 10, setup: c => [c.newBand('Potloodband'), c.direct(1)] },
  inkband:        { est: 4,  setup: c => [c.newBand('Gumband'), c.direct(1)] },
  printfor:       { est: 8,  setup: c => [c.newBand('Drukband'), c.direct(1)] },
  // W78: a drummer reads Vorm on Blad, Podium and paper, turning on the band's lines; a guitarist picks it to read cold.
  vorm:           { est: 40, setup: c => [c.newBand('Vormband'), c.direct(1)] },
  followset:      { est: 16, setup: c => [c.newBand('Volgers'), c.direct(1)] },
  // W87: a leader in Alleen tekst and a follower in Vorm keep the band's chunk breaks in Samen.
  samenreading:   { est: 6,  setup: c => [c.newBand('Samenleesband'), c.direct(1)] },
  // M33: stops this server (SERVER_PID) twice mid-song and starts its own on the same address and data.
  samenherstart:  { est: 45, env: c => ({ SERVER_PID: String(c.serverPid) }), setup: c => [c.newBand('Herstartband'), c.direct(1), c.bin, c.db, c.addr] },
  recedit:        { est: 29, setup: c => [c.newBand('Montageband'), c.direct(1)] },
  reeks:          { est: 10,  setup: c => [c.newBand('Reeksband')] },
  search:         { est: 12,  setup: c => [c.newBand('Zoekband')] },
  embed:          { est: 12,  setup: c => [c.newBand('Spelerband')] },
  review:         { est: 23,  setup: c => [c.newBand('Reviewband'), c.newBand('Andereband')] },
  crew:           { est: 12, setup: c => [c.newBand('De Wolven'), c.newBand('Koperkapel')] },
  tiers:          { est: 37, setup: c => [c.newBand('Tierband')] },
  profile:        { est: 40, setup: c => [c.newBand('Profielband'), c.direct(1), c.newBand('Andereband')] },
  premiere:       { est: 65, server: ['-fake-frameworks'], setup: c => [c.newBand('Windlicht'), c.newBand('Zuid'), c.newBand('West'), c.db, c.bin, c.direct(1), c.newBand('Noord')] },
  // A band release (releases.go): band 1 releases, band 2 looks on, band 3 is blocked.
  release:        { est: 35, setup: c => [c.newBand('Uitgaveband'), c.direct(1), c.newBand('Buurband'), c.newBand('Blokband'), c.db, c.direct(2), c.direct(2)] },
  // The band's own numbers (numbers.go): band 1 releases, band 2 listens and follows; an invaller and aanhang see nothing.
  cijfers:        { est: 40, setup: c => [c.newBand('Cijferband'), c.newBand('Buurband')] },
  // Following tells you (following.go): band 1 releases, band 2 follows; mail as .eml files.
  // Afweer (abuse.go): a disposable address refused openly, Beheer → Bewaken → Afgeweerd; the lists answered in memory.
  afweer:         { est: 45, server: c => ['-fake-smtp-dir', c.db + '.mail', '-fake-abuse-lists'], setup: c => [c.newBand('De Wolven'), c.bin, c.db, c.db + '.mail'] },
  volgen:         { est: 45, server: c => ['-fake-smtp-dir', c.db + '.mail'], setup: c => [c.newBand('De Wolven'), c.direct(1), c.newBand('Buurband'), c.bin, c.db, c.db + '.mail'] },
  // A band's channel (posts.go): band 1 posts and moderates, band 2 replies.
  kanaal:         { est: 25, setup: c => [c.newBand('Kanaalband'), c.direct(1), c.newBand('Buurband')] },
  // A public release, its feed and embed, and Melden without an account (Anna becomes admin by the CLI).
  luisterenoffline: { est: 27, setup: c => [c.newBand('Nachtbus'), c.direct(1)] },
  luisteren:      { est: 44, setup: c => [c.newBand('Nachtegaal'), c.direct(1), c.direct(1), c.newBand('Anders'), c.bin, c.db] },
  muzikantpagina: { est: 28, setup: c => [c.newBand('Lucht'), c.newBand('Polder'), c.db] },
  // Own work or cover after the upgrade: a band's releases written at schema 0194 (workupgrade.sql), upgraded by this binary.
  workupgrade:    { est: 30, setup: c => { c.legacy(194, 'workupgrade'); return [c.direct(1)] } },
  // One set per gig (M18): a band at schema 0279 (just before 0280) whose gigs share a set (oneset.sql), upgraded by this binary.
  oneset:         { est: 35, setup: c => { c.legacy(279, 'oneset'); return [c.direct(1), c.db] } },
  publicrelease:  { est: 45, server: c => ['-fake-smtp-dir', c.db + '.mail'], setup: c => [c.newBand('Openband'), c.bin, c.db, c.newBand('Zandlicht'), c.db + '.mail'] },
  // The gone page and old links without a band (UX §4an): Anna in both bands, Xander only in Wolven.
  // Moving a band (V10): this server is the old one; the script starts the new one at port+13 and runs `akkoord move-band` on both.
  verhuizen:      { est: 90, setup: c => [c.newBand('De Lantaarns'), c.bin, c.db, c.addr] },
  // A move needs each server's own origin (-public-url).
  verhuizenapp:   { est: 150, server: c => ['-public-url', c.base, '-fake-smtp-dir', c.db + '.mail'], setup: c => [c.newBand('De Lantaarns'), c.bin, c.db, c.addr, c.db + '.mail'] },
  gone:           { est: 20, setup: c => { const w = c.newBand('Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.direct(1)] } },
  // A band switch (W54, design S99): a fresh page, drafts kept per band, Verder luisteren and Verder meespelen on return.
  bandswitch:     { est: 40, setup: c => { const w = c.newBand('Wolven'), k = c.newBand('Koperkapel'); return [w, k] } },
  bands:          { est: 43, setup: c => { const w = c.newBand('Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.direct(2), c.direct(1), c.db] } },
  played:         { est: 11,  setup: c => [c.newBand('Gespeeldband'), c.direct(1)] },
  // Datum prikken with one group link (G18): Jo organises, Pim and Noor are lids.
  prik:           { est: 50,  setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.bin, c.db] },
  // The same group link for a date, a gig offer and a vote (G22): Jo shares, Pim and Noor are lids.
  groepslink:     { est: 45,  setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.bin, c.db] },
  availability:   { est: 39,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('De Kraaien'); return [w, k, c.direct(1), c.direct(2), c.bin, c.db] } },
  // Small media limits (8 MB a file; the band's quota through an admin plan in
  // the script) and a separate media host (-media-url: localhost, the app 127.0.0.1).
  photos:         { est: 11,  server: c => ['-media-max-file', '8', '-media-url', c.base.replace('127.0.0.1', 'localhost')], setup: c => [c.newBand('Fotoband'), c.direct(1), c.bin, c.db] },
  // Photos of the night on the public band page: Anna and Bas lids, Ivo invaller (DESIGN §6.6).
  publicphotos:   { est: 40, setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.bin, c.db] },
  videostandalone: { est: 13, setup: c => [c.newBand('Beeldband'),c.direct(1)] },
  frameworksvideo: { est: 18, server: ['-fake-frameworks'], setup: c => [c.newBand('Beeldband'),c.bin,c.db] },
  videoplacement: { est: 30, server: ['-fake-frameworks'], setup: c => [c.newBand('Beeldband'),c.bin,c.db] },
  videozuinig:    { est: 6, setup: c => [c.newBand('Beeldband')] },
  songrecs:       { est: 40,  setup: c => [c.newBand('Liedopnameband'), c.direct(1)] },
  // S53: the song ⋯ menu, the last take in the head, the rows, the grip panel; Anna in two bands.
  songmenu:       { est: 40,  setup: c => [c.newBand('Wolven'), c.newBand('Koperkapel')] },
  pitch:          { est: 14, setup: c => [c.newBand('Stemtoon'), c.direct(1), 'standard'] },
  pitchnofx:      { est: 14, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('Stemtoon'), c.direct(1), 'noff'] },
  player:         { est: 45,  setup: c => [c.newBand('Spelerband')] },
  partijen:       { est: 17, server: ['-fake-parts', '-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('Oefenruimte'), c.direct(1), c.newBand('Andere band')] },
  playerfull:     { est: 15,  setup: c => [c.newBand('Luisterclub')] },
  nightpage:      { est: 40,  setup: c => [c.newBand('Nachtband'), c.direct(1)] },
  nightlos:       { est: 30,  setup: c => [c.newBand('Losband'), c.direct(1), c.db] },
  signedout:      { est: 25,  setup: c => [c.newBand('Wolven')] },
  // The landing page (J63): a band to seed a public gig, the admin CLI for Band aanvragen and the operator's name.
  landing:        { est: 30,  setup: c => [c.newBand('De Wolven'), c.bin, c.db] },
  i18n:           { est: 75, server: ['-fake-frameworks'], setup: c => [c.newBand('Talen'), c.direct(1), c.direct(1), c.direct(1), c.bin, c.db] },
  jam:            { est: 30,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.direct(1), c.direct(2), c.bin, c.db] } },
  bemiddeling:    { est: 45,  setup: c => [c.newBand('De Kraaien'), c.newBand('Bluesbus'), c.newBand('Bemiddelband'), c.bin, c.db] },
  programma:      { est: 90,  setup: c => [c.newBand('Wolven'), c.newBand('Koperkapel'), c.bin, c.db] },
  invaller:       { est: 40,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'), u = c.newBand('Uilen'), v = c.newBand('Vossen'); return [w, k, u, v, c.direct(4), c.bin, c.db] } },
  repertoire:     { est: 40,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'), u = c.newBand('Uilen'), v = c.newBand('Vossen'); return [w, k, u, v, c.bin, c.db] } },
  // Hoe werkt dit? per place (help.ts): Anna's and Ada's new bands, Bas by a direct link into Anna's.
  uitleg:         { est: 45,  setup: c => [c.newBand('Uitlegband'), c.direct(1), c.newBand('Breedband'), c.bin, c.db] },
  moments:        { est: 40,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'), u = c.newBand('Uilen'); return [w, k, u, c.bin, c.db] } },
  samenspelen:    { est: 30,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'), u = c.newBand('Uilen'), v = c.newBand('Vossen'); return [w, k, u, v, c.bin, c.db] } },
  // One public page per night with Ik wil meespelen (P0-40): Lars also admits musicians (CLI grant).
  avondpagina:    { est: 40,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.bin, c.db] } },
  agenda:         { est: 20,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.bin, c.db] } },
  mijnagenda:     { est: 12,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.direct(2), c.db, c.direct(1)] } },
  ik:             { est: 30,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.direct(2), c.db] } },
  // Browser notifications: the CLI switches push off (admin).
  notify:         { est: 30,  setup: c => [c.newBand('De Wolven'), c.direct(1), c.bin, c.db] },
  // E-mail: every mail an .eml file in <db>.mail, waits of seconds.
  mail:           { est: 40,  server: c => ['-fake-smtp-dir', c.db + '.mail'], setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.bin, c.db, c.db + '.mail'] },
  mailrecover:    { est: 30,  server: c => ['-fake-smtp-dir', c.db + '.mail'], setup: c => [c.newBand('De Wolven'), c.direct(1), c.bin, c.db, c.db + '.mail'] },
  // Outside the app (O08): previews, share lines, .ics, mail (.eml sink) and a public stream (synthetic video service).
  buiten:         { est: 60, server: c => ['-fake-smtp-dir', c.db + '.mail', '-fake-frameworks', '-fake-spotify'], setup: c => [c.newBand('Wolvenband'), c.direct(1), c.bin, c.db, c.db + '.mail'] },
  wbw:            { est: 30,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.direct(1), c.direct(2), c.direct(2), c.bin, c.db] } },
  pot:            { est: 20,  setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('De Kraaien'); return [w, k, c.direct(1), c.direct(1), c.direct(1), c.bin, c.db] } },
  versions:       { est: 40,  setup: c => [c.newBand('Versieband'), c.direct(1)] },
  // J12: Noor, Sam, Ivo (made an invaller by the script) and Lies; one date's agreement.
  dagbezetting:   { est: 90,  setup: c => [c.newBand('Proefband'), c.direct(1), c.direct(1), c.direct(1), c.db] },
  // A home without a band: Niet meer volgen, oud-lid home, Aanhang worden (PERSONAS R8, R10, M2).
  // The phone bar per tier and the chat landing (U50); the db sets the tiers.
  sectiontabs:    { est: 22,  setup: c => [c.newBand('Wolven'), c.newBand('Koperkapel'), c.bin, c.db] },
  // Pick a view (COH-5): the chosen tab or segment in ink, one keyboard behaviour.
  viewpick:       { est: 40,  setup: c => [c.newBand('Wolven')] },
  phonebar:       { est: 40,  setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.direct(1), c.db] },
  widths:         { est: 25,  setup: c => [c.newBand('Wolven'), c.bin, c.db] },
  contrast:       { est: 90,  server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  // Everything tappable looks tappable at a desk (S45): cursor, hover, focus and the menu marker, every page.
  affordance:     { est: 700, timeout: 2400, env: () => ({ TZ: 'Europe/Amsterdam' }), server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  targets:        { est: 60,  server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  // A finger drag on a list scrolls it and never selects its row (M72); Opnames rows line up on a tablet.
  tabletscroll:   { est: 120, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  // What each tier's pages ask in the background (no ffmpeg: recordings without server waveform levels).
  achtergrond:    { est: 240, server: ['-ffmpeg', 'none', '-ffprobe', 'none'], setup: c => [c.newBand('De Demoband'), c.bin, c.db] },
  thuis:          { est: 60,  setup: c => [c.newBand('Thuisband'), c.direct(1), c.direct(1), c.newBand('Buurband')] },
  // The start page per role (Kees becomes admin and Vera bemiddelaar by the CLI).
  // A backup stamp (the script touches it) so a quiet day has nothing waiting for the admin (E57).
  vandaag:        { est: 60,  server: c => ['-backup-stamp', c.db + '.stamp'], setup: c => { const w = c.newBand('De Wolven'), k = c.newBand('Koperkapel'); return [w, k, c.direct(1), c.direct(1), c.direct(2), c.direct(2), c.bin, c.db] } },
  lineup:         { est: 90,  setup: c => [c.newBand('Lijnband'), c.direct(1), c.direct(1), c.direct(1)] },
  // The invaller learns (U48): a notice on assignment, ticks on Oefenen and the start page, Op de werklijst van… (Vera becomes invaller by sqlite3).
  leren:          { est: 30,  setup: c => [c.newBand('De Wolven'), c.direct(1), c.db] },
  // Deleting what is already gone (O20): a song, setlist, collectie and leerlijst removed elsewhere answer 404, the app drops them.
  alreadygone:    { est: 25,  setup: c => [c.newBand('Dubbelband')] },
  // Band opheffen: lids agree, the 30 days, the wipe (sqlite3 moves the date); a second band shares a space;
  // a 1-on-1 (probation lifted by the CLI) that Anna keeps in no band.
  // A read-only band offers no create or edit controls (S38): the CLI pauses it (admin, then plan) and lifts it.
  alleenlezen:    { est: 70,  setup: c => [c.newBand('Pauzeband'), c.bin, c.db, c.direct(1)] },
  bandclose:      { est: 120, setup: c => [c.newBand('Wolven'), c.direct(1), c.direct(1), c.direct(1), c.newBand('Vossen'), c.bin, c.db] },
  // Recordings without a band (ownership step 5): rows detached and moved with sqlite3; Femke leaves as aanhang.
  ownrec:         { est: 30,  setup: c => [c.newBand('Wolven'), c.direct(1), c.direct(1), c.bin, c.db] },
  // Long-unused accounts in Beheer (Anna becomes admin by the CLI; sessions aged with sqlite3).
  inactive:       { est: 30,  setup: c => [c.newBand('Wolven'), c.direct(1), c.direct(1), c.bin, c.db] },
  // Stopping the server and handing it over (Anna becomes admin by the CLI; the last day is moved back with sqlite3).
  shutdown:       { est: 60,  setup: c => [c.newBand('Wolven'), c.direct(1), c.bin, c.db] },
  // In memoriam, deletion for next of kin (Anna becomes admin by the CLI) and the farewell in Account verwijderen.
  memoriam:       { est: 45,  setup: c => [c.newBand('Wolven'), c.direct(1), c.direct(1), c.direct(1), c.bin, c.db] },
  tracks:         { est: 40,  setup: c => [c.newBand('Sporenband'), c.newBand('Buurband')] },
  performance:    { est: 21,  setup: c => [c.newBand('Timingband'), c.direct(1)] },
  tracksplay:     { est: 45,  setup: c => [c.newBand('Sporenband')] },
  samples:        { est: 35,  setup: c => [c.newBand('Voorbeeldband')] },
  gig:            { est: 50,  setup: c => [c.newBand('Gigband'), c.direct(1), c.direct(1), c.direct(1), c.direct(1)] },
  brief:          { est: 20,  setup: c => [c.newBand('Gigband'), c.db] },
  lesbrief:       { est: 20,  setup: c => [c.newBand('Bandklas')] },
  lesinbox:       { est: 20,  setup: c => [c.newBand('Bandklas')] },
  // Passkeys need a domain: localhost and -public-url.
  signin:         { est: 28,  host: 'localhost', server: c => ['-public-url', c.base], setup: c => { const w = c.newBand('Wolven'), k = c.newBand('Koperkapel'); return [w, c.direct(1), c.direct(1), k, c.direct(2), c.db] } },
  // Beheer → Machines: the machine link (a linked machine identity) plus the stand-in catalogue worker.
  machines:       { est: 15, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3), '-fake-catalogue-worker'], setup: c => [c.newBand('Machineband'), c.bin, c.db] },
  // The machine link on a loopback port; the script starts real `akkoord machine` processes.
  machinelink:    { est: 25, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3)], setup: c => [c.newBand('Machineband'), c.bin, c.db] },
  // Vervangen door: two real machines; the originals move from one to the other.
  machinereplace: { est: 40, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3)], setup: c => [c.newBand('Vervangband'), c.bin, c.db] },
  // The last part stops this server and runs the app in a disposable Docker
  // engine (fakedocker.mjs) with the Compose update helper (E47).
  updates:        { est: 200, timeout: 900, env: c => ({ SERVER_PID: String(c.serverPid) }), server: ['-fake-version-check', 'v2099.01.01,v2031.01.01'], setup: c => [c.newBand('De Schakel'), c.bin, c.db, c.addr] },
  // A real `akkoord machine -store` holds database backups (M04).
  // The fake S3 bucket (<db>.s3) is a third backup target (E86).
  backups:        { est: 27, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3), '-fake-s3-dir', c.db + '.s3'], setup: c => [c.newBand('Back-upband'), c.bin, c.db] },
  // Encryption of S3 originals: the fake bucket (<db>.s3) holds them (W90).
  seal:           { est: 20, server: c => ['-fake-s3-dir', c.db + '.s3'], setup: c => [c.newBand('Kluisband'), c.bin, c.db] },
  stores:         { est: 30, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3), '-fake-s3-dir', c.db + '.s3'], setup: c => [c.newBand('Wolven'), c.bin, c.db, c.newBand('Rood')] },
  // A member's own Spotify against the in-process stand-in (Spotify's consent page, token endpoint, Web API).
  livescene: { est: 72, server: ['-fake-frameworks'], setup: c => [c.newBand('Getij'), c.newBand('Licht'), c.newBand('Strand'), c.bin, c.db] },
  livehome: { est: 92, server: ['-fake-frameworks'], setup: c => [c.newBand('Kaartband'), c.direct(1), c.newBand('Licht'), c.bin, c.db] },
  livepublic: { est: 35, server: ['-fake-frameworks'], setup: c => [c.newBand('Avondklok'), c.bin, c.db] },
  kijklink: { est: 50, server: c => ['-fake-frameworks', '-fake-smtp-dir', c.db + '.mail'], setup: c => [c.newBand('De Wolven'), c.bin, c.db, c.newBand('De Buren')] },
  // A night hosted by a person: Openbaar on /uitagenda, a co-host streams it (P0-37).
  hostlive: { est: 40, server: ['-fake-frameworks'], setup: c => [c.newBand('Avondhuis'), c.direct(1), c.bin, c.db] },
  livearchive: { est: 68, server: ['-fake-frameworks'], setup: c => [c.newBand('Avondband'), c.direct(1), c.bin, c.db] },
  livechat: { est: 65, server: ['-fake-frameworks'], setup: c => [c.newBand('Chatband'), c.direct(1), c.direct(1), c.bin, c.db] },
  live: { est: 39, server: ['-fake-frameworks'], setup: c => [c.newBand('Avondband'),c.direct(1),c.bin,c.db] },
  // A lid hands the camera to a helper without an account (E78): Sam, Kees and Noor in De Wolven.
  cameralink: { est: 80, server: ['-fake-frameworks'], setup: c => [c.newBand('De Wolven'), c.direct(1), c.direct(1), c.bin, c.db] },
  frameworksadmin: { est: 18, server: ['-fake-frameworks'], setup: c => [c.newBand('De Poolster'), c.bin, c.db] },
  spotify:        { est: 32, server: ['-fake-spotify'], setup: c => [c.newBand('Spotifyband'), c.bin, c.db, c.direct(1)] },
  // A stand-in storage worker that offers the catalogue, synthetic downloads.
  catworker:      { est: 30, server: ['-fake-catalogue-worker'], setup: c => [c.newBand('Zoekband'), c.bin, c.db] },
  // A fresh server: no admin yet; pauses and the access mode stay here.
  admin:          { est: 28,  setup: c => [c.newBand('Wolven'), c.direct(1), c.bin, c.db] },
  // Admin calls arrive and get answered (S86): problem report and answer, held invite, failed job, Lid aanwijzen, the found update tag.
  admincalls:     { est: 20, server: c => ['-fake-version-check', 'v2099.01.01,v2031.01.01', '-backup-stamp', c.db + '.stamp'], setup: c => [c.newBand('Wolven'), c.direct(1), c.newBand('Kraaien'), c.direct(2), c.bin, c.db] },
  // A band of one and a duo (E95): Band aanvragen → Solo of duo, approved by the admin (CLI grant, sqlite3 for low proof-of-work bits).
  aanvraag:       { est: 30,  setup: c => [c.newBand('Wolven'), c.bin, c.db] },
  // A2 M20, M36: a band's founding week and its draft while the request waits.
  oprichting:     { est: 60,  setup: c => [c.newBand('De Vonk'), c.db] },
  // An admin in no band (J61): Olaf leaves his only band, the CLI makes him admin.
  // A machine listener, so Beheer shows Machines (hidden on one box since E18) and its forms are measured too.
  wideforms:      { est: 125, server: c => ['-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3)], setup: c => [c.newBand('Beuken'), c.direct(1), c.bin, c.db] },
  // Restarts its server behind a local reverse proxy (public address, backup stamp, trusted proxy).
  serverlog:      { est: 12,  env: c => ({ SERVER_PID: String(c.serverPid) }), setup: c => [c.newBand('Wolven'), c.direct(1), c.bin, c.db, c.addr] },
  basis:          { est: 25,  env: c => ({ SERVER_PID: String(c.serverPid) }), setup: c => [c.newBand('Wolven'), c.bin, c.db, c.addr] },
  adminnoband:    { est: 15,  setup: c => [c.newBand('Wolven'), c.direct(1), c.bin, c.db] },
  // Grants its admin and sets plans with the CLI; Bas is the band's second lid.
  plans:          { est: 25,  setup: c => [c.newBand('Wolven'), c.direct(1), c.bin, c.db] },
  invallerend:    { est: 30,  setup: c => [c.newBand('Invalband'), c.db] },
  // Grants its admin and sets the broadcast with the CLI (as deploy.sh does).
  about:          { est: 30,  setup: c => [c.newBand('Wolven'), c.direct(1), c.bin, c.db] },
  trust:          { est: 40,  setup: c => { const w = c.newBand('Wolven'), k = c.newBand('Kraaien'), u = c.newBand('Uilen'); return [w, k, u, c.direct(1), c.direct(1), c.bin, c.db] } },
  gesprek:        { est: 30,  setup: c => { const w = c.newBand('Wolven'), k = c.newBand('Kraaien'), u = c.newBand('Uilen'); return [w, k, u, c.direct(1), c.bin, c.db] } },
  prikbord:       { est: 35,  setup: c => { const w = c.newBand('Wolven'), v = c.newBand('Vlaam'); return [w, v, c.bin, c.db] } },
  avondsamen:     { est: 45, setup: c => { const w = c.newBand('De Wolven'), z = c.newBand('Zoutwater'); return [w, z, c.direct(1), c.bin, c.db] } },
  pleinen:        { est: 30,  setup: c => { const w = c.newBand('De Wolven'), s = c.direct(1), k = c.newBand('Koperkapel'); return [w, s, k, c.bin, c.db] } },
  livepages:      { est: 60,  setup: c => { const w = c.newBand('De Wolven'), b = c.direct(1), f = c.direct(1), v = c.newBand('Vlaam'); return [w, b, f, v, c.bin, c.db] } },
  // A backup stamp file (the script ages it) for the Server panel; Bas becomes admin by the CLI.
  datarights:     { est: 30,  server: c => ['-backup-stamp', c.db + '.stamp'], setup: c => [c.newBand('Wolven'), c.direct(1), c.db + '.stamp', c.bin, c.db] },
  // Stops this server (SERVER_PID) and starts its own on the same address and data.
  install:        { est: 9,   setup: c => [c.newBand('Mobiel'), c.direct(1)] },
  offline:        { est: 17,  env: c => ({ SERVER_PID: String(c.serverPid) }), setup: c => [c.newBand('Offband'), c.bin, c.db, c.addr] },
  offlinenext:    { est: 45,  setup: c => [c.newBand('Gigband')] },
  screenshots:    { est: 45, server: ['-ffmpeg', 'none', '-ffprobe', 'none', '-presence-grace', '2h'], env: () => ({ TZ: 'Europe/Amsterdam' }), setup: c => [c.newBand('De Demoband'), '--check', c.bin, c.db] },
  // Journey reachability (U46): the demo band plus personas; records taps, never judges budgets.
  // The platform audit's crawler (audit-crawl.mjs): long by design, so it runs only when named (--only auditcrawl) and passes at once otherwise.
  auditcrawl:     { est: 2, timeout: 5000, env: () => ({ AUDIT_SELECTED: process.argv.some((a, i) => process.argv[i - 1] === '--only' && a.split(',').includes('auditcrawl')) ? '1' : '' }), server: c => ['-ffmpeg', 'none', '-ffprobe', 'none', '-fake-frameworks', '-fake-spotify', '-fake-smtp-dir', c.db + '.mail'], setup: c => [c.newBand('De Demoband'), c.bin, c.db, c.newBand('Koperkapel'), c.newBand('Bemiddelband'), c.newBand('Leegband'), c.newBand('Wegwerpband')] },
  // A machine listener, as an operator with machines has: without one Machines stays out of sight (E18).
  reach:          { est: 240, timeout: 1500, server: c => ['-ffmpeg', 'none', '-ffprobe', 'none', '-machines-listen', '127.0.0.1:' + (+new URL(c.base).port + 3)], setup: c => [c.newBand('De Demoband'), c.bin, c.db, c.newBand('Koperkapel'), c.newBand('Bemiddelband')] },
};
export const SCRIPTS = Object.keys(JOBS);

// The change map (map.txt) and the rules that narrow shared files: select.mjs.
export const select = (files, map = readMap(join(ROOT, 'test/e2e/map.txt')), ctx) => pick(files, { map, scripts: SCRIPTS, ctx });

// ---------------------------------------------------------------------------
// Process bookkeeping: everything we start is its own process group, killed
// by pid. The browser owner handles Chromium independently.
// ---------------------------------------------------------------------------
const groups = new Set();
function killGroup(pid, sig = 'SIGKILL') { try { process.kill(-pid, sig) } catch { /* gone */ } try { process.kill(pid, sig) } catch { /* gone */ } }
function sweep(dir) {
  // A test may have restarted its private server in a new process group.
  for (const p of processes()) if (jobProcess(p.cmd, dir)) {
    try { process.kill(p.pid, 'SIGKILL') } catch { /* gone */ }
  }
}

// ---------------------------------------------------------------------------
// Running one script.
// ---------------------------------------------------------------------------
const sleep = ms => new Promise(r => setTimeout(r, ms));
let TMP, BIN, LOGS, SHIMS, LOAD;
const TIMEOUT = Number(process.env.E2E_TIMEOUT || 600) * 1000;
const PORT = Number(process.env.PORT || 18100), CDP = Number(process.env.CDP_PORT || 19100);
let seq = 0;

async function runOne(name, lane, slot, tag = '') {
  const job = JOBS[name], id = `${name}${tag}`, dir = join(TMP, `${id}-${++seq}`);
  mkdirSync(join(dir, 'tmp'), { recursive: true });
  // Ten rotating HTTP ports, plus the private machine listener at HTTP+3.
  // Keep the last slots clear of the next lane's first HTTP servers.
  const port = PORT + 16 * lane + slot, cdp = CDP + 16 * lane + slot;
  const host = job.host || '127.0.0.1', base = `http://${host}:${port}`, addr = `127.0.0.1:${port}`, db = join(dir, 'db');
  const log = createWriteStream(join(LOGS, `${id}.log`));
  const started = Date.now();
  const cli = (...a) => execFileSync(BIN, ['invite', ...a, '-data', db, '-base-url', base], { encoding: 'utf8' }).trim();
  const c = {
    bin: BIN, db, base, addr, serverPid: 0,
    newBand: name => cli('-new-workspace', name),
    direct: w => cli('-direct', '-workspace-id', String(w)),
    // Data written before a migration: test/e2e/<name>.sql on a database at
    // schema version upto; the first CLI call or start then upgrades it.
    legacy: (upto, name) => {
      execFileSync('go', ['run', './test/e2e/olddb', '-data', db, '-upto', String(upto)], { input: readFileSync(`test/e2e/${name}.sql`), stdio: 'pipe' });
      return db;
    },
  };
  const res = { name: id, lane, ok: 0, fail: 0, status: 'fail', secs: 0, note: '' };
  let server, script;
  try {
    const args = job.setup(c);
    const flags = typeof job.server === 'function' ? job.server(c) : job.server || [];
    const slog = createWriteStream(join(LOGS, `${id}.server.log`));
    server = spawn(BIN, ['-addr', addr, '-data', db, ...flags], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GOMAXPROCS: process.env.E2E_SERVER_PROCS || '2' } });
    groups.add(server.pid); c.serverPid = server.pid;
    server.stdout.pipe(slog); server.stderr.pipe(slog);
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(`${base}/healthz`)).ok } catch { await sleep(100) } }
    if (!up) throw new Error(`server did not start on ${addr}`);
    const env = { ...process.env, ...(SHIMS ? { PATH: SHIMS + ':' + process.env.PATH } : {}), AKKOORD_E2E_RUNNER: String(process.pid), CDP_PORT: String(cdp), TMPDIR: join(dir, 'tmp'), E2E_TMP: join(dir, 'tmp'), ...(job.env?.(c) || {}) };
    // --diagnostic-dir is harmless and puts our temp dir on the command line (for sweeps and e2e-clean).
    script = spawn(process.execPath, [`--diagnostic-dir=${join(dir, 'tmp')}`, `test/e2e/${job.script || name}.mjs`, base, ...args], { detached: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    groups.add(script.pid);
    let rest = '';
    const count = l => {
      if (job.script === 'reach' && /^(FAIL|FLAKY|reach-\d)/.test(l)) console.log(`[${id}] ${l.slice(0, 340)}`);
      if (l.startsWith('ok  ')) res.ok++; else if (l.startsWith('FAIL')) res.fail++ };
    script.stdout.on('data', d => { log.write(d); const ls = (rest + d).split('\n'); rest = ls.pop(); ls.forEach(count) });
    script.stdout.on('end', () => count(rest));
    script.stderr.on('data', d => log.write(d));
    let timedOut = false;
    const limit = Math.max(TIMEOUT, (job.timeout || 0) * 1000); // a job may ask for more (reach)
    const timer = setTimeout(() => { timedOut = true; log.write(`\nFAIL watchdog: killed after ${limit / 1000}s\n`); killGroup(script.pid) }, limit);
    const code = await new Promise(r => script.on('close', (code, sig) => r(code ?? sig)));
    clearTimeout(timer);
    if (timedOut) { res.fail++; res.note = 'timeout' }
    else if (code !== 0 && !res.fail) { res.fail++; res.note = `exit ${code}` }
    res.status = !timedOut && code === 0 && res.fail === 0 && res.ok > 0 ? 'ok' : 'fail';
    if (res.status === 'fail' && !res.note) res.note = code === 0 ? 'no checks ran' : '';
  } catch (e) {
    log.write(`\nFAIL runner: ${e.message}\n`); res.fail++; res.note = e.message.slice(0, 60);
  } finally {
    for (const p of [script?.pid, server?.pid]) if (p) { killGroup(p); groups.delete(p) }
    sweep(dir);
    await new Promise(r => log.end(r));
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    res.secs = Math.round((Date.now() - started) / 1000);
    res.t0 = started; res.t1 = Date.now();
  }
  return res;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------
function cleanupSync() {
  for (const p of groups) killGroup(p);
  if (TMP) { sweep(TMP); try { rmSync(TMP, { recursive: true, force: true }) } catch { /* busy */ } }
}

async function main() {
  const argv = process.argv.slice(2), opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--changed') opt.changed = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'master';
    else if (a === '--head') opt.head = argv[++i];
    else if (a === '--plain') opt.plain = true;
    else if (a === '--only') opt.only = argv[++i].split(',').map(s => s.trim().replace(/\.mjs$/, '')).filter(Boolean);
    else if (a === '--jobs' || a === '-j') opt.jobs = Number(argv[++i]);
    else if (a === '--rerun-failed') opt.rerun = true;
    else if (a === '--list') opt.list = true;
    else if (a === '--clean') return clean();
    else { console.error(`unknown argument ${a}`); process.exit(2) }
  }

  const names = (opt.only || []).filter(s => s.startsWith('reach:')).map(s => s.slice(6));
  if (names.includes('changed')) {
    if (names.length !== 1 || opt.only.length !== 1) throw Error('Use reach:changed on its own');
    const { mb, files } = changedFiles(opt.changed || 'master', opt.head);
    const ctx = opt.head ? atRef(mb, opt.head) : workTree(ROOT, mb);
    const text = ctx.newText('test/e2e/map.txt');
    const { why } = pick(files, { map: parseMap(text), scripts: SCRIPTS, ctx });
    const matches = changedJourneys(catalogue(), why, text);
    if (!matches.length) return 0;
    names.splice(0, 1, ...matches.map(j => j.id));
  }
  if (names.length) opt.only = [...opt.only.filter(s => !s.startsWith('reach:')), 'reach'];
  let scripts = SCRIPTS;
  if (opt.only) {
    const bad = opt.only.filter(s => !JOBS[s]);
    if (bad.length) { console.error(`unknown script(s): ${bad.join(', ')}; known: ${SCRIPTS.join(' ')}`); process.exit(2) }
    scripts = SCRIPTS.filter(s => opt.only.includes(s));
  } else if (opt.changed) {
    if (opt.head && !opt.list) { console.error('--head only chooses: add --list'); process.exit(2) }
    const { mb, files } = changedFiles(opt.changed, opt.head);
    const ctx = opt.head ? atRef(mb, opt.head) : workTree(ROOT, mb);
    const known = opt.head ? jobNames(ctx.newText('test/e2e/runner.mjs') ?? '') : SCRIPTS;
    const map = opt.head ? parseMap(ctx.newText('test/e2e/map.txt') ?? '') : readMap(join(ROOT, 'test/e2e/map.txt'));
    const sel = pick(files, { map, scripts: known.length ? known : SCRIPTS, ctx: opt.plain ? undefined : ctx });
    console.log(`Changed since ${opt.changed} (merge base)${opt.head ? ' in ' + opt.head : ''}, ${files.length} file(s):`);
    for (const [f, n] of sel.why) console.log(`  ${f} -> ${n.join(' ')}`);
    for (const f of sel.unknown) console.log(`WARNING: ${f} is not in test/e2e/map.txt: running ALL scripts. Add a line for it.`);
    scripts = sel.scripts;
    if (!scripts.length) { console.log('No e2e script covers these changes (docs or unit tests only): nothing to run.'); return 0 }
    console.log(`Selected ${scripts.length}/${known.length || SCRIPTS.length}: ${scripts.join(' ')}${sel.all ? ' (all)' : ''}`);
  }
  const requested = scripts.includes('reach') ? selection(catalogue(), names) : [];
  if (opt.list && names.length) { console.log(requested.map(j => j.id).join('\n')); return 0 }
  if (opt.list) { console.log(scripts.join('\n')); return 0 }

  const shards = [];
  if (requested.length) {
    for (const [i, batch] of partition(requested).entries()) {
      const name = 'reach-' + (i + 1);
      shards.push(name);
      JOBS[name] = { ...JOBS.reach, script: 'reach',
        server: batch.some(j => j.liveNow) ? c => [...JOBS.reach.server(c), '-fake-frameworks'] : JOBS.reach.server,
        env: c => ({
        REACH_SHARD: name, REACH_ONLY: batch.map(j => j.id).join(','), REACH_SERVER: String(c.serverPid),
        REACH_OUT: process.env.REACH_OUT || process.env.E2E_SHOTS || join(LOGS, 'reach'),
        REACH_CAPTURE: process.env.REACH_OUT || process.env.E2E_SHOTS ? '1' : '0',
      }) };
    }
    scripts = scripts.flatMap(s => s === 'reach' ? shards : [s]);
  }

  try { checkLoad(processes()) }
  catch (e) { console.error(e.message); return 2 }
  const cpus = cpuload.cpuLimit() || availableParallelism();
  const lanes = Math.max(1, Math.min(scripts.length, opt.jobs || Number(process.env.E2E_JOBS) || Math.min(4, Math.floor(cpus / 2)) || 1));
  // A lane (browser, server, script) needs about 2.5 CPUs at its peaks: 16 lanes on 32 CPUs kept
  // the quota saturated and the failures came at those moments (Q32).
  if (lanes > 4 && lanes * 2.5 > cpus + 0.01) console.log(`Note: ${lanes} lanes on ${cpus} CPUs (below 2.5 per lane): expect load-sensitive checks to fail.`);
  TMP = mkdtempSync(join(tmpdir(), PREFIX));
  writeFileSync(join(TMP, 'runner.pid'), String(process.pid));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  LOGS = join(ROOT, 'bin/e2e', stamp);
  mkdirSync(LOGS, { recursive: true });
  try { unlinkSync(join(ROOT, 'bin/e2e/last')) } catch { /* none */ }
  try { symlinkSync(stamp, join(ROOT, 'bin/e2e/last')) } catch { /* fine */ }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { console.log(`\n${sig}: stopping, killing what this run started`); cleanupSync(); process.exit(130) });
  process.on('exit', cleanupSync);

  // Scripts call the sqlite3 CLI on a database their server is writing: a shim
  // on their PATH gives every call a busy timeout, so a write waits for the
  // server's instead of failing with "database is locked" (Q32).
  try {
    const real = execFileSync('sh', ['-c', 'command -v sqlite3'], { encoding: 'utf8' }).trim();
    if (real) {
      SHIMS = join(TMP, 'shims'); mkdirSync(SHIMS);
      writeFileSync(join(SHIMS, 'sqlite3'), `#!/bin/sh\nexec ${JSON.stringify(real)} -cmd '.timeout 15000' "$@"\n`);
      chmodSync(join(SHIMS, 'sqlite3'), 0o755);
    }
  } catch { /* no sqlite3: scripts that need it fail as before */ }

  console.log(`Building the server...`);
  BIN = join(TMP, 'akkoord');
  execFileSync('go', ['build', '-o', BIN, './cmd/akkoord'], { stdio: 'inherit' });

  const timesFile = join(ROOT, 'bin/e2e/times.json');
  let times = {}; try { times = JSON.parse(readFileSync(timesFile, 'utf8')) } catch { /* first run */ }
  const est = s => times[s] ?? JOBS[s].est;
  const queue = [...scripts].sort((a, b) => est(b) - est(a));
  console.log(`Running ${scripts.length} script(s) in ${lanes} lane(s), logs in ${LOGS}`);
  const t0 = Date.now(), results = [];
  LOAD = cpuload.start();
  await Promise.all(Array.from({ length: lanes }, async (_, lane) => {
    let slot = 0;
    for (let s; (s = queue.shift());) {
      const r = await runOne(s, lane, slot++ % 10);
      results.push(r);
      const w = r.status === 'ok' ? null : LOAD.window(r.t0, r.t1);
      console.log(`[lane ${lane}] ${r.status === 'ok' ? 'ok  ' : 'FAIL'} ${s} (${r.ok} ok, ${r.fail} fail, ${r.secs}s)${r.note ? ' ' + r.note : ''}${r.status === 'ok' ? '' : ' -> ' + join(LOGS, s + '.log')}${w ? ' [' + cpuload.describe(w) + ']' : ''}`);
      if (r.status === 'ok') times[s] = r.secs;
    }
  }));

  let failed = results.filter(r => r.status !== 'ok').map(r => r.name), flaky = [];
  if (opt.rerun && failed.length) {
    console.log(`\nRerunning ${failed.length} failed script(s) alone: ${failed.join(' ')}`);
    for (const s of failed) {
      const r = await runOne(s, 0, 9, '.rerun');
      results.push(r);
      console.log(`[rerun] ${r.status === 'ok' ? 'ok  ' : 'FAIL'} ${s} (${r.ok} ok, ${r.fail} fail, ${r.secs}s)`);
      if (r.status === 'ok') flaky.push(s);
    }
  }
  if (shards.length) {
    const dest = process.env.REACH_OUT || process.env.E2E_SHOTS || join(LOGS, 'reach');
    try {
      const report = combine(requested, shards.map(n => JSON.parse(readFileSync(join(dest, n + '.json'), 'utf8'))));
      writeFileSync(join(dest, 'reach.json'), JSON.stringify(report, null, 1));
      for (const s of report.shards) console.log(`${s.name}: ${s.journeys} journeys, peak RSS ${s.peakMiB} MiB`);
      for (const j of report.journeys) if (j.noPath) console.log(`noPath ${j.id} (${j.persona}, ${j.moment}): ${j.noPath}`);
      for (const l of report.gaps) console.log(l);
      console.log(`reach: ${report.journeys.length} journeys, ${report.pageErrors.length} page errors, ${report.journeys.filter(j => j.flaky).length} flaky, ${report.exclusions} runtime exclusions, ${report.gaps.length} known gaps`);
    } catch (e) {
      if (!failed.some(s => shards.includes(s))) throw e;
      console.error(e.message);
    }
  }
  const wall = Math.round((Date.now() - t0) / 1000);
  LOAD.stop();
  const loadLine = LOAD.summary();
  try { writeFileSync(timesFile, JSON.stringify(times, null, 1)) } catch { /* fine */ }

  const rows = [['script', 'lane', 'ok', 'fail', 'secs', 'result']].concat(results.map(r => [r.name, String(r.lane), String(r.ok), String(r.fail), String(r.secs),
    (r.status === 'ok' ? 'ok' : 'FAIL') + (r.note ? ` (${r.note})` : '')]));
  const w = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)));
  const table = rows.map(r => r.map((c, i) => c.padEnd(w[i])).join('  ')).join('\n');
  const total = results.filter(r => !r.name.endsWith('.rerun')).reduce((a, r) => [a[0] + r.ok, a[1] + r.fail], [0, 0]);
  const stillFailed = failed.filter(s => !flaky.includes(s));
  const summary = `\n${table}\n\n${scripts.length} script(s), ${total[0]} ok, ${total[1]} fail, ${lanes} lane(s), ${Math.floor(wall / 60)}m${String(wall % 60).padStart(2, '0')}s wall.\n` +
    (loadLine ? loadLine + '\n' : '') +
    (flaky.length ? `FLAKY (failed, then passed alone): ${flaky.join(' ')}\n` : '') +
    (stillFailed.length ? `FAILED: ${stillFailed.join(' ')}\n` : '') + `Logs: ${LOGS}\n`;
  console.log(summary);
  writeFileSync(join(LOGS, 'summary.txt'), summary);
  const bad = stillFailed.length + (process.env.E2E_ALLOW_FLAKY === '1' ? 0 : flaky.length);
  return bad ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => process.exit(code ?? 0), e => { console.error(e); process.exit(1) });
}
