import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// One word per concept in Ik, Beheer, the Scene and the public pages
// (leader, 23 Dec, W41; A1 synthesis §5). The song page's words are pinned in
// songwords.test.ts, Agenda's and Band's in planwords.test.ts.
// - Plek is a seat in the band only. The Spotify app's user-list slot is
//   Spotify-toegang, a turn to play at an evening a Speelbeurt, a venue a
//   Locatie and where files live Opslag.
// - /ik/privacy is Contact en blokkeren; the signed-out Privacy is the policy.
// - /afspraken is Beloftes ("Wat deze server belooft"), beside /huisregels.
// - Kanaal is a band's own channel; its public posts are Berichten.
// - Helpers in a private round Meehelpen; Meekijken is live viewing.
// - Meldingen is the bell; what people report is Gemeld (melden stays the verb).
// - The note with a scene answer is a Toelichting.
const LANGS = ['nl', 'en', 'de', 'fr'] as const;
type Cat = Record<string, string>;
const cat = (l: string): Cat => JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8'));
const cats = Object.fromEntries(LANGS.map(l => [l, cat(l)])) as Record<(typeof LANGS)[number], Cat>;
const nl = cats.nl;
const src = (f: string) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
function sources(dir: URL, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const u = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) sources(u, out);
    else if (/\.ts$/.test(e.name) && !/[._]test\.|\.d\.ts$/.test(e.name)) out.push(fileURLToPath(u));
  }
  return out;
}
// Search words are never shown and may keep the old term, so a search for it still lands.
const searchWords = new Set(sources(new URL('../', import.meta.url)).flatMap(f => [...readFileSync(f, 'utf8').matchAll(/(?:keywords\(|words: uiText\()\s*'([\w.]+)'/g)].map(m => m[1])));
const glossary = (l: string): Cat => JSON.parse(readFileSync(new URL(`../../i18n/glossary/${l}.json`, import.meta.url), 'utf8'));

test('the glossaries name the decided words, and the catalogues use them', () => {
  for (const l of ['en', 'de', 'fr']) {
    const g = glossary(l);
    for (const term of ['Contact en blokkeren', 'Beloftes', 'Gemeld', 'Spotify-toegang', 'Meehelpen', 'speelbeurt']) assert.ok(g[term], `${l}: the glossary names ${term}`);
    assert.ok(!('Een plek voor Spotify vragen' in g), `${l}: no Spotify plek in the glossary`);
    const c = cats[l as 'en'];
    assert.equal(c['ik.tabPrivacy'], g['Contact en blokkeren'], `${l}: the Ik group`);
    for (const k of ['invite.age16Terms', 'landing.footTerms', 'landing.navAfspraken']) assert.equal(c[k], g.Beloftes, `${l}: ${k}`);
    for (const k of ['beheerRoute.reports', 'modr.button']) assert.equal(c[k], g.Gemeld, `${l}: ${k}`);
    assert.equal(c['round.help'], g.Meehelpen, `${l}: round.help`);
  }
});

test('Ik → Instellingen calls the block and contact group Contact en blokkeren everywhere', () => {
  assert.equal(nl['ik.tabPrivacy'], 'Contact en blokkeren');
  const bad = Object.entries(nl).filter(([, v]) => /(Instellingen|Ik) → Privacy\b/.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
  for (const k of ['uiError.own_block', 'livechat.blockNote', 'firstday.myPrivacy']) assert.match(nl[k], /Contact en blokkeren/, k);
  // The server's own refusal says the same (gesprekken.go).
  assert.match(readFileSync(new URL('../../../internal/server/gesprekken.go', import.meta.url), 'utf8'), /Ik → Instellingen → Contact en blokkeren/);
  // A search for the old word still lands there.
  assert.match(src('places.ts'), /href: '\/ik\/privacy', words: '[^']*privacy[^']*contact/);
});

test('/afspraken is Beloftes, and nothing else calls it Huisregels', () => {
  assert.equal(nl['invite.age16Terms'], 'Beloftes');
  assert.equal(nl['landing.promiseH'], 'Wat deze server belooft');
  const bad = Object.entries(nl).filter(([, v]) => /huisregels van de server/i.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
  assert.equal(nl['common.houseRules'], 'Huisregels', '/huisregels keeps its name');
  // The jam's own rules on the Scene are not the landing's nav label.
  assert.doesNotMatch(src('scene.ts'), /landing\.navAfspraken/);
  assert.equal(nl['scene.jamRules'], 'Huisregels van de jam');
  const html = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /Huisregels van de server/);
});

test('Plek is only a seat in the band on the screens of Ik, Beheer, the Scene and the public pages', () => {
  const OWN = /^(ik|uiIk|beheer|uiBeheer|beheerRoute|adm|adminMsg|adminCalls|bpolicy|bfolder|bcheck|replace|machReady|hostkit|basis|journeyAdmin|slot|spotifyWhy|privacyView|uiError|uiScene|scene|night|prog|firstscene|landing|uiLanding|pub|menu|mediation|coffee|modr)\./;
  // A seat in the band (claim, reclaim, hand over) and idioms ("op één plek").
  const SEAT = new Set([
    'login.recoverLast', 'login.waitBody', 'login.waitBodyAs', 'account.signedOut', 'adminMsg.request', 'adminCalls.noCandidates',
    'uiIk.zelfVanafHetAccountWaar', 'uiIk.erGaatAlleenDePlek', 'uiIk.goedgekeurdNa72UurIs', 'uiIk.jeOudeAccountZatOok', 'uiIk.vraagJePlekTerug',
    'uiIk.jePlekIn', 'uiIk.krijgenJeVraagKeurenZe', 'uiIk.goedgekeurdOver72UurGaat', 'uiIk.zettenJouwPlekInDe', 'uiIk.hetOverzettenVanJouwPlek',
    'uiIk.inEenAndereBandWordt', 'uiIk.voorEenLidDatAl', 'uiIk.terugVanafHetAccountWaar', 'uiIk.gaatDePlekOver', 'uiIk.krijgJeJePlekIn', 'uiIk.zatJeOudeAccountOok',
    'landing.rolH', // your place in a band decides what you see
    'landing.sidesEye', 'landing.erLead', 'prog.makeLead', // idioms: one place, a place without spam
  ]);
  const bad = Object.entries(nl).filter(([k, v]) => OWN.test(k) && !SEAT.has(k) && /\bplek(ken)?\b/i.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
  for (const k of SEAT) assert.match(nl[k], /\bplek(ken)?\b/i, `${k} no longer says plek: take it off SEAT`);
});

test('the Spotify slot is Spotify-toegang, the evening slot a Speelbeurt, the venue a Locatie', () => {
  assert.equal(nl['slot.title'], 'Spotify-toegang vragen');
  assert.equal(nl['slot.ask'], 'Spotify-toegang vragen');
  assert.equal(nl['copy.seatsSaved'], 'Spotify-toegang bewaard.');
  assert.doesNotMatch(nl['slot.tier'], /toegang/i, 'the Spotify app type is not the access');
  for (const k of ['uiScene.plekVoor', 'firstscene.spot', 'night.full', 'night.room', 'prog.shareTick', 'prog.addressLater', 'uiScene.volJeStaatOpDe2', 'uiScene.latenLiggenErIsWeer']) assert.match(nl[k], /speelbeurt/i, k);
  for (const k of ['uiAgenda.naamVanDePlekHet', 'uiAgenda.nogGeenPlek', 'uiAgenda.weHebbenEenPlek', 'uiScene.eigenPlekVanDeOrganisator', 'uiScene.nogGeenPlek', 'mediation.ownPlace', 'uiLanding.huisNaam']) assert.match(nl[k], /locatie/i, k);
  for (const k of ['uiAgenda.naamVanDePlekHet', 'uiAgenda.nogGeenPlek', 'uiAgenda.weHebbenEenPlek']) assert.doesNotMatch(nl[k], /\bplek\b/i, k);
});

test('where files live is Opslag, never the bare Ruimte that bands share', () => {
  // A Dutch value saying "ruimte" while its English says storage or disk space.
  const STORE = /\b(storage|disk|free space|space on|space left|out of space|room for your own|enough space|too little space|room on|video space)\b/i;
  const PAPER = new Set(['uiLiedjes.extraRuimteAanDeKant']); // the print margin beside the punch holes
  const bad = Object.entries(nl).filter(([k, v]) => !searchWords.has(k) && !PAPER.has(k) && /\bruimte\b/i.test(v) && STORE.test(cats.en[k] ?? '')).map(([k, v]) => `${k}: ${v} | ${cats.en[k]}`);
  assert.deepEqual(bad, []);
  for (const k of ['bandset.planIntro', 'uiBand.deOpslagIsVolNieuwe', 'uiIk.deOpslagVanDezeBand', 'ov.noFree', 'adminMsg.low', 'bpolicy.why_none']) assert.match(nl[k], /opslag/i, k);
});

test('the private round has helpers who Meehelpen; Meekijken is live viewing only', () => {
  const bad = Object.entries(nl).filter(([k, v]) => k.startsWith('uiOpnames.') && /meekijk|kijkt mee|kijken mee|mee te kijken/i.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
  assert.equal(nl['round.help'], 'Meehelpen');
  assert.equal(nl['uiOpnames.wieMagMeekijkenEnHelpen'], 'Wie mag meehelpen?');
  const rec = src('recordings.ts');
  assert.doesNotMatch(rec, /premfilm\.join/, 'the helpers button has its own word');
  assert.doesNotMatch(src('follow.ts'), /premfilm\.join/, "the dock names a helper's take Meehelpen");
  assert.doesNotMatch(rec, /'kijkt' : 'kijken'|Eigen ronde: |\(met \$\{/, 'no Dutch literal for the round');
  for (const l of ['en', 'de', 'fr'] as const) assert.doesNotMatch(cats[l]['uiOpnames.jijKijktMee'], /view|seh|consult/i, `${l}: a helper helps`);
});

test('what people report is Gemeld; Meldingen stays the bell', () => {
  assert.equal(nl['beheerRoute.reports'], 'Gemeld');
  assert.equal(nl['beheerRoute.notices'], 'Meldingen', 'the notification settings keep the bell word');
  assert.doesNotMatch(src('beheer.ts'), /list\(\{title:uiText\('shell\.noticesLabel'\)/, "Beheer's reports list is headed Gemeld, not the bell's word");
  assert.equal(nl['modr.button'], 'Gemeld');
  assert.match(nl['modr.title'], /^Gemeld · \{plein\}$/);
  const bad = Object.entries(nl).filter(([k, v]) => k.startsWith('modr.') && /\bmelding(en)?\b/i.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
  assert.doesNotMatch(nl['uiBeheer.meldingZonderAccountKenmerk'], /melding/i);
  assert.doesNotMatch(nl['uiBeheer.beheerVanDezeServerAanvragen'], /melding/i);
  // The admins' bell line for reports says the same (noticephrases.go).
  const phrases = readFileSync(new URL('../../../internal/server/noticephrases.go', import.meta.url), 'utf8');
  assert.match(phrases, /"reports": +\{"Gemeld: %d/);
  assert.doesNotMatch(phrases, /plek voor Spotify|melding(en)? wacht(en)? op beoordeling/);
});

test('a band public posts are Berichten; Kanaal is only a band channel inside', () => {
  for (const k of ['pub.p.bookLinks', 'pub.p.bookNone']) assert.doesNotMatch(nl[k], /kana(a)?l/i, k);
  assert.equal(nl['firstchannel.channel'], 'Berichten');
  assert.equal(nl['firstchannel.posts'], 'Berichten');
});

test('the note with a scene answer is a Toelichting', () => {
  assert.equal(nl['uiScene.opmerkingMagLeeg'], 'Toelichting (mag leeg)');
  assert.equal(nl['uiScene.opmerkingBijJeAntwoord'], 'Toelichting bij je antwoord');
  for (const l of LANGS) assert.ok(cats[l]['uiScene.opmerkingMagLeeg'], l);
});

test("an invaller's paid dates are Invalbeurten; Klussen stay the crew's tasks", () => {
  const dep = Object.keys(nl).filter(k => /^(dep\.|ov\.dep|help\.ikInvalwerk\.|hulp\.w\.ikInvalwerk)/.test(k));
  assert.ok(dep.length > 15, 'the Invalwerk keys are found');
  assert.deepEqual(dep.filter(k => /\bklus(sen)?\b/i.test(nl[k])), [], 'no klus in Invalwerk');
  assert.equal(nl['dep.add'], 'Invalbeurt toevoegen');
  assert.match(nl['dep.intro'], /^Je invalbeurten/);
  assert.equal(nl['myCrew.title'], 'Mijn klussen', 'crew tasks keep Klussen');
  for (const [l, c, crew, word] of [['en', cats.en, /\btasks?\b/i, /stand-in gig/i], ['de', cats.de, /Aufgabe/, /Aushilfseinsatz|Aushilfseinsätze/], ['fr', cats.fr, /tâche/i, /date(s)? de remplacement/]] as const) {
    assert.match(c['dep.add'], word, `${l}: dep.add`);
    for (const k of dep) assert.doesNotMatch(c[k], crew, `${l}: ${k} does not borrow the crew's word`);
  }
  assert.doesNotMatch(readFileSync(new URL('../../../internal/server/datarights.go', import.meta.url), 'utf8'), /klussen als invaller/);
});
