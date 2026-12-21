// The places the audit crawler (audit-crawl.mjs) visits: every non-overlay
// surface of the platform audit's surfaces inventory (views, sub-views and
// server pages; overlays are reached through actions), with the path the
// crawler opens, the app view it should land on and the roles that should
// reach it. `{name}` placeholders are fixture ids filled in at run time; a
// surface whose placeholder has no fixture value is recorded as skipped.
//
// Roles (ROLES): admin (a lid who runs the server), leider (the founder lid),
// lid, invaller, aanhang, crew (a crew seat, in no band), wacht (asked to join,
// waiting), oudlid (left the band), bandless (a musician without a band),
// signedout, public (token and share links, signed out), mediator (a lid of
// another band with the mediator role) and crossband (a lid of another band,
// opening band A's ids).
//
// allow: who should land on the view. Members of other bands (mediator,
// crossband) count as members for paths without an id, as they reach their own
// band's page there. For id paths of band A (`own: 'A'`), landing is not judged
// by itself; the crawler scans the page for band A's private markers instead.
// A disagreement is a finding to triage, whichever side is wrong.

export const ROLES = ['admin', 'leider', 'lid', 'invaller', 'aanhang', 'crew', 'wacht', 'oudlid', 'bandless', 'signedout', 'public', 'mediator', 'crossband'];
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
const PUBLIC = ['signedout', 'public', ...SIGNED];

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
  ['grepen', '/grepen', 'vGrepen', FULL],
  ['opnames', '/opnames', 'vRec', [...FULL, 'aanhang']],
  ['opnames/recording', '/opnames/{recording}', 'vRec', FULLA, { own: 'A' }],
  ['opnames/recording-edit', '/opnames/{recording}/bewerken', 'vRec', FULLA, { own: 'A' }],
  ['opnames/sessie', '/opnames/sessie/{night}', 'vRec', FULLA, { own: 'A' }],
  ['opnames/album', '/opnames/album/{night}', 'vRec', FULLA, { own: 'A' }],
  ['opnames/liedje', '/opnames/liedje/{song}', 'vRec', FULLA, { own: 'A' }],
  ['band', '/band', 'vBand', FULL],
  ...['statistiek', 'podium', 'podiumplan', 'leden', 'leerlijst', 'afspraken', 'kroniek', 'bandpagina', 'videos', 'instellingen', 'pot', 'spullen']
    .map(s => ['band/' + s, '/band/' + s, 'vBand', FULL]),
  ['ik/overzicht', '/ik', 'vIk', SIGNED],
  ...['profiel', 'instellingen', 'account', 'agenda', 'privacy', 'muzikantkaart', 'uitnodigen', 'wiebetaaldwat', 'opnames']
    .map(s => ['ik/' + s, '/ik/' + s, 'vIk', SIGNED]),
  ['overleg/home', '/overleg', 'vTalk', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['overleg/inbox', '/overleg/inbox', 'vTalk', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['overleg/conv', '/overleg/{channel}', 'vTalk', FULLA, { own: 'A' }],
  ['overleg/topics', '/overleg/onderwerpen', 'vTalk', [...FULL, 'aanhang']],
  ['overleg/newspace', '/overleg/ruimte/nieuw', 'vTalk', FULL],
  ['overleg/new', '/overleg/nieuw', 'vTalk', FULL],
  ['scene/voorjou', '/scene', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/luisteren', '/scene/luisteren', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/sceneEvent', '/scene/{jam}', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/pleinen', '/scene/pleinen', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/plein', '/scene/plein/{plein}', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/topic', '/scene/onderwerp/{topic}', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/prikbord', '/scene/prikbord', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/muzikanten', '/scene/muzikanten', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/muzikant', '/scene/muzikanten/{card}', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/bands', '/scene/bands', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['scene/spelen', '/scene/spelen', 'vScene', [...FULL, 'aanhang', 'oudlid', 'bandless', 'crew']],
  ['wacht', '/vandaag', 'vWait', ['wacht'], { only: ['wacht'] }],
  ['afscheid', '/afscheid', 'vBye', ['oudlid']],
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
  ['skeleton', '/liedjes', 'vSkel', ['signedout', 'public'], { only: ['signedout'] }],
  ['gone', '/bestaat-niet-{n}', 'vGone', ALL],
  ['legacy/sessies', '/sessies', 'vAgenda', [...FULL, 'aanhang'], { redirect: true }],
  ['share-scat', '{share}', null, PUBLIC, { token: true }],
  ['share-scat/sentinel', '{sentinelShare}', null, PUBLIC, { token: true }],
  // Server-rendered pages.
  ['server:/privacy', '/privacy', null, PUBLIC],
  ['server:/huisregels', '/huisregels', null, PUBLIC],
  ['server:/cookies', '/cookies', null, PUBLIC],
  ['server:/licenties', '/licenties', null, PUBLIC],
  ['server:/uitagenda', '/uitagenda', null, PUBLIC],
  ['server:/luisteren', '/luisteren', null, PUBLIC],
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
