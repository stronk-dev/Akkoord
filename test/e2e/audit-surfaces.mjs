// The places the audit crawler (audit-crawl.mjs) visits: every non-overlay
// surface of the platform audit's surfaces inventory (views, sub-views and
// server pages; overlays are reached through actions), with the path the
// crawler opens, the app view it should land on and the roles that should
// reach it. `{name}` placeholders are fixture ids filled in at run time; a
// surface whose placeholder has no fixture value is recorded as skipped.
// Extras: `redirect` judges the view only, not the landed path (an alias or a
// page that always lands elsewhere, like /overleg on the Inbox); `mark` judges
// by an element on the page instead of a view; `status` is the answer a
// server page should give (404 while its feature is off).
//
// Roles (ROLES): admin (a lid who runs the server), leider (the founder lid),
// lid, invaller, aanhang, crew (a crew seat, in no band), wacht (signed in,
// joined with a lid invite in a band where "Een tweede lid keurt goed" is on,
// waiting for a second lid), ticket (signed out, holding a join request that
// waits to be let in), oudlid (left the band), bandless (a musician without a
// band), signedout, public (token and share links, signed out), mediator (a lid
// of another band with the mediator role) and crossband (a lid of another
// band, opening band A's ids).
//
// allow: who should land on the view. Members of other bands (mediator,
// crossband) count as members for paths without an id, as they reach their own
// band's page there. For id paths of band A (`own: 'A'`), landing is not judged
// by itself; the crawler scans the page for band A's private markers instead.
// A disagreement is a finding to triage, whichever side is wrong.

export const ROLES = ['admin', 'leider', 'lid', 'invaller', 'aanhang', 'crew', 'wacht', 'ticket', 'oudlid', 'bandless', 'signedout', 'public', 'mediator', 'crossband'];
// Roles that may read band A's lyrics (rule 1). Everyone else is scanned for the sentinel lyric line.
export const LYRIC_READERS = new Set(['admin', 'leider', 'lid', 'invaller']);
// Roles that may see band A's private chat and notes.
export const BAND_A = new Set(['admin', 'leider', 'lid', 'invaller']);

const FULL = ['admin', 'leider', 'lid', 'invaller', 'mediator', 'crossband'];
const FULLA = ['admin', 'leider', 'lid', 'invaller'];
const SIGNED = ['admin', 'leider', 'lid', 'invaller', 'aanhang', 'crew', 'wacht', 'oudlid', 'bandless', 'mediator', 'crossband'];
const SIGNED_NOWAIT = SIGNED.filter(r => r !== 'wacht');
const ALL = [...ROLES];
const ADMIN = ['admin'];
const OUT = ['signedout', 'ticket']; // signed out, with or without a join request
const PUBLIC = [...OUT, 'public', ...SIGNED];
// The Scene for people outside a band: the home (oud-lid, geen) reaches
// Prikbord and Muzikanten; pleinen and their topics need a Muzikantkaart that
// is on (store.PleinReader); aanhang reaches neither without one. In the
// fixture only the oud-lid (Femke) and the mediator have a card on.
const SCENE_HOME = [...FULL, 'oudlid', 'bandless', 'crew'];
const SCENE_CARD = [...FULL, 'oudlid'];

// [id, path, view element id (or null for a server page), allow, extra]
const S = [
  ['vandaag', '/vandaag', 'vToday', ['admin', 'leider', 'lid', 'invaller', 'aanhang', 'oudlid', 'bandless', 'crew', 'mediator', 'crossband']],
  ['liedjes', '/liedjes', 'vSongs', FULL],
  ['liedjes/song-sheet', '/liedjes/{song}', 'vSongs', FULLA, { own: 'A' }],
  ['liedjes/sentinel-song', '/liedjes/{sentinelSong}', 'vSongs', FULLA, { own: 'A' }],
  ['setlijsten', '/setlijsten', 'vAgenda|vSets', FULL],
  ['setlijsten/set', '/setlijsten/{set}', 'vAgenda|vSets', FULLA, { own: 'A' }],
  ['planner', '/planner', 'vAgenda|vPlan', FULL],
  ['planner/month', '/planner/{month}', 'vAgenda|vPlan', FULL],
  ['agenda', '/agenda', 'vAgenda', [...FULL, 'aanhang']],
  ['agenda/geweest', '/agenda/geweest', 'vAgenda', [...FULL, 'aanhang']],
  ['afspraak', '/afspraak/{rehearsal}', 'vAfspraak', FULLA, { own: 'A' }],
  ['afspraak/gig', '/afspraak/{gig}', 'vAfspraak', FULLA, { own: 'A' }],
  ['afspraak/erna', '/afspraak/{last}?deel=erna', 'vAfspraak', FULLA, { own: 'A' }],
  ['repetitie', '/repetitie/{rehearsal}', 'vAfspraak|vRec', FULLA, { own: 'A', redirect: true }],
  ['oefenen', '/oefenen', 'vPrac', FULL],
  ['grepen', '/grepen', 'vGrepen', [...FULL, ...OUT]], // signed out it is the chord library (login.ts OPEN)
  ['opnames', '/opnames', 'vRec', [...FULL, 'aanhang']],
  ['opnames/recording', '/opnames/{recording}', 'vRec', FULLA, { own: 'A' }],
  ['opnames/recording-edit', '/opnames/{recording}/bewerken', 'vRec', FULLA, { own: 'A' }],
  ['opnames/sessie', '/opnames/sessie/{night}', 'vRec', FULLA, { own: 'A' }],
  ['opnames/album', '/opnames/album/{night}', 'vRec', FULLA, { own: 'A' }],
  ['opnames/liedje', '/opnames/liedje/{song}', 'vRec', FULLA, { own: 'A' }],
  ['band', '/band', 'vBand', FULL],
  ...['statistiek', 'podium', 'podiumplan', 'leden', 'leerlijst', 'afspraken', 'kroniek', 'bandpagina', 'instellingen', 'geld', 'pot', 'spullen']
    .map(s => ['band/' + s, '/band/' + s, 'vBand', FULL, ['podium', 'leerlijst', 'afspraken', 'kroniek', 'pot'].includes(s) ? { redirect: true } : {}]), // aliases into Podiumplan, Leden, Overzicht and Geld
  // Band → Video's folded into the library (I09): the old address lands on Opnames → Video's.
  ['band/videos', '/band/videos', 'vRec', FULL, { redirect: true }],
  ['ik/overzicht', '/ik', 'vIk', SIGNED],
  // Instellingen (this device) and Account (Account herstellen) are open signed out too (login.ts OPEN).
  ...['instellingen', 'account'].map(s => ['ik/' + s, '/ik/' + s, 'vIk', [...SIGNED, ...OUT]]),
  ...['profiel', 'agenda', 'privacy', 'muzikantkaart', 'uitnodigen', 'geld', 'wiebetaaldwat', 'opnames']
    .map(s => ['ik/' + s, '/ik/' + s, 'vIk', SIGNED, s === 'wiebetaaldwat' ? { redirect: true } : {}]), // Wie betaalde wat became Ik → Geld (I09)
  ['overleg/home', '/overleg', 'vTalk', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew'], { redirect: true }], // always lands on the Inbox
  ['overleg/inbox', '/overleg/inbox', 'vTalk', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['overleg/conv', '/overleg/{channel}', 'vTalk', FULLA, { own: 'A' }],
  // Onderwerpen needs /api/threads: lid and invaller (other bands' lids reach their own).
  ['overleg/topics', '/overleg/onderwerpen', 'vTalk', FULL],
  // Making a space needs beheer, a lid (tierrules.go); an invaller lands on the Inbox.
  ['overleg/newspace', '/overleg/ruimte/nieuw', 'vTalk', FULL.filter(r => r !== 'invaller')],
  ['overleg/new', '/overleg/nieuw', 'vTalk', FULL],
  ['scene/voorjou', '/scene', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/luisteren', '/scene/luisteren', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/sceneEvent', '/scene/{jam}', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/pleinen', '/scene/pleinen', 'vScene', SCENE_CARD],
  ['scene/plein', '/scene/plein/{plein}', 'vScene', SCENE_CARD],
  ['scene/topic', '/scene/onderwerp/{topic}', 'vScene', SCENE_CARD],
  ['scene/prikbord', '/scene/prikbord', 'vScene', SCENE_HOME],
  ['scene/muzikanten', '/scene/muzikanten', 'vScene', SCENE_HOME],
  ['scene/muzikant', '/scene/muzikanten/{card}', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/bands', '/scene/bands', 'vScene', FULL],
  ['scene/spelen', '/scene/spelen', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['wacht', '/vandaag', 'vWait', ['wacht'], { only: ['wacht'] }], // every band path shows the waiting page
  // A signed-out join request sees its strip (the check number) at / and /band only.
  ['ticket', '/band', null, ['ticket'], { only: ['ticket'], mark: '#inbox:not([hidden]) #inbT .plate' }],
  ['afscheid', '/afscheid', 'vBye', ['oudlid']], // the others land on Vandaag
  ['beheer', '/beheer', 'vAdmin', ADMIN],
  ...['overzicht', 'toelaten', 'bewaken', 'inrichten', 'publiek', 'bands', 'plannen', 'mensen', 'moderatie', 'machines', 'logboek']
    .map(t => ['beheer/' + t, '/beheer?tab=' + t, 'vAdmin', ADMIN]),
  ...[['bewaken', 'status'], ['bewaken', 'taken'], ['bewaken', 'problemen'], ['inrichten', 'liedjes'], ['inrichten', 'spotify'], ['inrichten', 'partijen'],
    ['inrichten', 'meldingen'], ['inrichten', 'email'], ['inrichten', 'video'], ['inrichten', 'overdragen'], ['publiek', 'informatie'], ['publiek', 'agenda'],
    ['publiek', 'luisteren'], ['publiek', 'covers'], ['publiek', 'beleid'], ['mensen', 'accounts'], ['mensen', 'keten'], ['moderatie', 'meldingen'],
    ['moderatie', 'pleinen'], ['moderatie', 'geschiedenis']].map(([t, v]) => [`beheer/${t}/${v}`, `/beheer?tab=${t}&view=${v}`, 'vAdmin', ADMIN]),
  ['bemiddeling', '/bemiddeling', 'vMed', ['mediator']],
  ['aanvragen', '/aanvragen', 'vAanvraag', ALL],
  ['aanhang-join', '/aanhang/{slug}', 'vFan', ALL],
  ['avond', '/avond', 'vAvond', ALL],
  ['over', '/over', 'vOver', ALL],
  ['over/afspraken', '/afspraken', 'vOver', ALL],
  ['over/nieuw', '/nieuw', 'vOver', ALL],
  ['landing', '/', 'vLanding', ['signedout', 'public']],
  ['skeleton', '/liedjes', 'vSkel', [...OUT, 'public'], { only: OUT }],
  ['gone', '/bestaat-niet-{n}', 'vGone', ALL],
  // Under band A's prefix: for whoever belongs to band A or has no band of their own.
  // Members of another band land in their own band; signed out, a band path asks to sign in first.
  ['gone/band', '/b/{band}/bestaat-niet-{n}', 'vGone', SIGNED.filter(r => r !== 'mediator' && r !== 'crossband')],
  ['legacy/sessies', '/sessies', 'vAgenda', [...FULL, 'aanhang'], { redirect: true }],
  ['share-scat', '{share}', null, PUBLIC, { token: true }],
  ['share-scat/sentinel', '{sentinelShare}', null, PUBLIC, { token: true }],
  // Server-rendered pages.
  ['server:/privacy', '/privacy', null, PUBLIC],
  ['server:/huisregels', '/huisregels', null, PUBLIC],
  ['server:/cookies', '/cookies', null, PUBLIC],
  ['server:/licenties', '/licenties', null, PUBLIC],
  ['server:/uitagenda', '/uitagenda', null, PUBLIC],
  ['server:/luisteren', '/luisteren', null, PUBLIC, { status: 404 }], // public discovery is off by default
  ['server:/melden', '/melden', null, PUBLIC],
  ['server:/p/{slug}', '/p/{slug}', null, PUBLIC],
  ['server:/p/{slug}/r/{rid}', '/p/{slug}/r/{release}', null, PUBLIC],
  ['server:/p/{slug}/r/{rid}/embed', '/p/{slug}/r/{release}/embed', null, PUBLIC],
  ['server:/p/{slug}/bericht/{pid}', '/p/{slug}/bericht/{post}', null, PUBLIC],
  ['server:/p/{slug}/take/{id}', '/p/{slug}/take/{publicTake}', null, PUBLIC],
  ['server:/muzikant/{slug}', '/muzikant/{cardSlug}', null, PUBLIC],
  ['server:/geheim/{token}', '{secret}', null, PUBLIC, { token: true }],
  ['server:/lesbrief/{token}', '{lesbrief}', null, PUBLIC, { token: true }],
  ['server:/optreden/{token}', '{brief}', null, PUBLIC, { token: true }],
  ['server:/cal/{file}', '{cal}', null, PUBLIC, { token: true, file: true }],
];

export const SURFACES = S.map(([id, path, view, allow, extra = {}]) => ({ id, path, view, allow: new Set(allow), ...extra }));

/** Fill `{name}` placeholders from the fixture; null when one is missing. */
export function fill(path, ids) {
  let missing = false;
  const out = path.replace(/\{(\w+)\}/g, (_, k) => {
    const v = ids[k];
    if (v === undefined || v === null || v === '' || v === 0) { missing = true; return '' }
    return String(v);
  });
  return missing ? null : out;
}
