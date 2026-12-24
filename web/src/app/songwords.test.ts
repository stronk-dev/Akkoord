import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// One word per concept on the song page, the editor, the takes and Podium
// (leader, 23 Dec, W41; A1 synthesis §5):
// - Partij is what one role plays: in the Bezetting, as lines on the sheet and
//   as the separated audio of a take. *Spoor* is the learning route only; song
//   tracks are named by their kind (Origineel, Instrumentaal, Karaoke); *stem*
//   is a voice part (2e stem).
// - Opmerking is talk at a place (words, bars, a moment in a take), with
//   replies; Kanttekening is the band's agreement in the text; Mijn notitie is
//   the private note; Kopnotitie is the remark after a section header.
// - The revision panel is Geschiedenis; Podium is play mode and Podiumplan the
//   stage plot.
const LANGS = ['nl', 'en', 'de', 'fr'] as const;
type Cat = Record<string, string>;
const cat = (l: string): Cat => JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8'));
const cats = Object.fromEntries(LANGS.map(l => [l, cat(l)])) as Record<(typeof LANGS)[number], Cat>;
const nl = cats.nl;

function sources(dir: URL, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const u = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) sources(u, out);
    else if (/\.ts$/.test(e.name) && !/[._]test\.|\.d\.ts$/.test(e.name)) out.push(fileURLToPath(u));
  }
  return out;
}
// Search words are never shown and may keep the old term, so a search for it still lands.
const searchWords = new Set(sources(new URL('../', import.meta.url)).flatMap(f => [...readFileSync(f, 'utf8').matchAll(/keywords\(\s*'([\w.]+)'/g)].map(m => m[1])));

// Left for the vocabulary items that own these screens: Beheer, machines and
// the public pages (E74, W47; W64 is moving Beheer's Dutch). Each exact key
// still uses the old word, so the list shrinks when one is fixed.
const KNOWN_PREFIX = ['uiBeheer.', 'machReady.', 'landing.', 'journeyAdmin.', 'basis.', 'replace.', 'hostkit.'];
const KNOWN = new Set([
  'uiOpnames.sporenWachtrijEnApparaten', 'uiOpnames.geenVerbindingMetDeMachine', 'uiOpnames.sporenMakenOp', // Beheer → Machines (stemload.ts)
  'uiLiedjes.dezeSelectieGeldtVoorBands', 'uiLiedjes.bestaandeSporenBlijvenBewaardDeze', 'uiLiedjes.instellingVoorSporenBewaard', // Beheer (partpolicy.ts)
]);
const known = (k: string) => KNOWN.has(k) || KNOWN_PREFIX.some(p => k.startsWith(p));
// The learning route keeps its name (C15).
const ROUTE = new Set(['firstday.step']);

test('the glossary names the decided words and no longer "Sporen"', () => {
  for (const l of ['en', 'de', 'fr']) {
    const g = JSON.parse(readFileSync(new URL(`../../i18n/glossary/${l}.json`, import.meta.url), 'utf8'));
    for (const term of ['Partijen', 'Kanttekening', 'Mijn notitie', 'Kopnotitie', 'Geschiedenis', 'Podiumplan']) assert.ok(g[term], `${l}: the glossary names ${term}`);
    assert.ok(!('Sporen' in g), `${l}: the glossary names no Sporen`);
  }
});

test('the separated audio of a take is Partijen in every language, never Sporen or stems', () => {
  const OLD: Record<string, RegExp> = { nl: /\bsporen\b|\bspoor\b|\bstems\b/i, en: /\bstems?\b/i }; // nl stem is a vote or a voice part
  const bad: string[] = [];
  for (const l of ['nl', 'en'] as const) {
    for (const [k, v] of Object.entries(cats[l])) {
      if (known(k) || ROUTE.has(k) || searchWords.has(k)) continue;
      if (OLD[l].test(v)) bad.push(`${l} ${k}: ${v}`);
    }
  }
  // Where the Dutch says partij, the translations say part, Stimme, partie (not track, Spur, piste).
  for (const [k, v] of Object.entries(nl)) {
    if (!/\bpartij(en)?\b/i.test(v) || searchWords.has(k)) continue;
    if (/\b(stems?|tracks?)\b/i.test(cats.en[k] ?? '')) bad.push(`en ${k}: ${cats.en[k]}`);
    if (/\bSpur(en)?\b/.test(cats.de[k] ?? '')) bad.push(`de ${k}: ${cats.de[k]}`);
    if (/\bpistes?\b/i.test(cats.fr[k] ?? '')) bad.push(`fr ${k}: ${cats.fr[k]}`);
  }
  assert.deepEqual(bad, []);
  for (const k of KNOWN) assert.match(nl[k], /sporen|spoor/i, `${k} was fixed: take it off KNOWN`);
  for (const p of KNOWN_PREFIX) assert.ok(Object.entries(nl).some(([k, v]) => k.startsWith(p) && OLD.nl.test(v)), `${p} was fixed: take it off KNOWN_PREFIX`);
  assert.equal(nl['music.stems'], 'Partijen');
  for (const l of LANGS) assert.equal(cats[l]['music.stems'], cats[l]['uiLiedjes.partijen2'], `${l}: the take's parts and the sheet's parts share one word`);
});

test('the private note is Mijn notitie and the remark after a header is Kopnotitie', () => {
  const bad = Object.entries(nl).filter(([k, v]) => !searchWords.has(k) && /eigen kanttekening|mijn kanttekening/i.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
  for (const l of LANGS) assert.equal(cats[l]['ownNotes.ownNote'], cats[l]['remark.myNote'], `${l}: one word for the private note`);
  assert.equal(nl['ownNotes.ownNote'], 'Mijn notitie');
  assert.equal(nl['ownNotes.myNotes'], 'Mijn notities');
  assert.equal(nl['uiLiedjes.opmerkingAchterDeKop'], 'Kopnotitie');
  assert.match(nl['uiLiedjes.naamEnOpmerkingWijzigen'], /kopnotitie/);
  // A private note in the margin bar is named as one; the band's text keeps Kanttekening.
  const kant = readFileSync(new URL('./kantbar.ts', import.meta.url), 'utf8');
  assert.match(kant, /'remark\.myNote'/, 'kantbar.ts names a private note Mijn notitie');
  assert.doesNotMatch(kant, /'Kanttekening'|\(hele sectie\)|\} regels`/, 'kantbar.ts writes no Dutch literal');
  // The band's note removed is said as the band's; the private one as a note.
  assert.equal(nl['ownNotes.removed'], 'Notitie weggehaald.');
});

test('a remark on a take is an Opmerking; its replies are reacties', () => {
  const keys = (f: string) => [...readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8').matchAll(/\b(?:uiText|uiAttribute)\(\s*'([\w.]+)'/g)].map(m => m[1]);
  const bad: string[] = [];
  for (const f of ['knip', 'playerfull', 'reccomments']) {
    for (const k of keys(f)) if (/\breacties?\b/i.test(nl[k] ?? '')) bad.push(`${f}.ts ${k}: ${nl[k]}`);
  }
  // One translation each: Remark, Anmerkung, Remarque.
  const REM: Record<string, RegExp> = { en: /remark/i, de: /anmerkung/i, fr: /remarque/i };
  for (const [k, v] of Object.entries(nl)) {
    if (!/^(uiOpnames\.|remark\.|rcbar\.|refLane\.|roleLane\.|takeReach\.|copy\.reaction)/.test(k) || !/\bopmerking(en)?\b/i.test(v)) continue;
    for (const l of ['en', 'de', 'fr']) if (!REM[l].test(cats[l as 'en'][k] ?? '')) bad.push(`${l} ${k}: ${cats[l as 'en'][k]}`);
  }
  assert.deepEqual(bad, []);
  assert.match(nl['tour.coach3Lead'], /blad/, 'the coach tour says where a remark goes on a song: on its sheet');
});

test('the revision panel is Geschiedenis; Podium is play mode, Podiumplan the stage plot', () => {
  const songs = readFileSync(new URL('./songs.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(songs, /inspector\(uiText\('musicMsg\.versions'\)/, 'the history panel is not titled Versies en geschiedenis');
  assert.match(songs, /inspector\(uiText\('uiLiedjes\.geschiedenis'\)/);
  for (const l of LANGS) assert.notEqual(cats[l]['uiLiedjes.geschiedenis'], cats[l]['musicMsg.versions'], l);
  assert.equal(nl['songs.stage'], 'Podium');
  assert.equal(nl['bandtab.podium'], 'Podiumplan');
  assert.match(nl['onehome.plotTitle'], /^Podiumplan\b/);
});

test('no Dutch literal in the song, take and Podium modules writes Sporen', () => {
  const FILES = ['tracks', 'trackplay', 'follow', 'recstudio', 'recordings', 'recparts', 'toonmix', 'nowplaying', 'kantbar', 'secbar', 'songs', 'ownmargin', 'remarkpop', 'editor', 'songpanels', 'lesbrief'];
  const bad: string[] = [];
  for (const f of FILES) {
    const code = readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8').split('\n').map(l => /^\s*(?:\/\/|\/\*|\*)/.test(l) ? '' : l).join('\n');
    for (const m of code.matchAll(/'[^'\n]*'|`[^`]*`/g)) {
      const lit = m[0].replace(/class="[^"]*"/g, '').replace(/\.sporen\b|\.sp-[\w-]+/g, '');
      if (/(?<![\w.-])[Ss]poren\b|\b[Ll]os spoor\b|[Ee]igen kanttekening/.test(lit)) bad.push(`${f}.ts: ${lit.slice(0, 80)}`);
    }
    if (/'stem', 'stems'/.test(code)) bad.push(`${f}.ts counts stems in Dutch`);
  }
  assert.deepEqual(bad, []);
});
