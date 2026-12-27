// The tour's example layer (I20 design §6, DESIGN §4c-bis). While a chapter
// runs, an empty place in the band is filled with examples marked Voorbeeld:
// real first, an example only where the real list is empty. An example is
// always drawn by the real view's own renderer (the answer is filled in, the
// page draws it); the layer adds only its labels (the chip, the strip) and
// never a frame, panel or screen of its own (F22). The examples live only in this
// page's memory (one Map), never in localStorage, sessionStorage, IndexedDB,
// the Cache API or the service worker, and never go to the server:
// - GET answers are filled in here, between the fetch and the drawing; an
//   example id never reaches the network (it is answered here or refused);
// - every POST, PUT, PATCH and DELETE is refused here during a chapter,
//   before it reaches the network (the card says Niet in de rondleiding);
// - storage writes during a chapter go to a shadow that is dropped at the end.
// The end (Klaar, Later verder, Nu echt, signing out, another band, closing
// the tab) clears the Map and draws the page again from the server.
// When nobody maintains the examples (builder rule 7): they are fixed, their
// dates are counted from today, so they never go stale or claim anything
// about the band.
import { app, here, on, owner } from './core.ts';
import { hooks } from './tourbook.ts';
import { t, locale } from './i18n.ts';
import { buildMock, EX, EX_BASE, isExampleId, MOCK_NEEDS, type MockNeed, type MockSet } from './tourmockdata.ts';
import { SONG_TEXTS } from './tourmocksongs.ts';

export type { MockNeed };
export { MOCK_NEEDS };

/** Mutations a chapter may still send: the tour's own progress (F10, `PUT /api/me/tour`), which holds no example. */
const ALLOW = [/^\/api\/me\/tour(?:\/|$|\?)/];

const layer = new Map<string, unknown>(); // the only place examples live
let needs = new Set<MockNeed>(), active = false, gen = 0;
/** The band's own songs when the chapter began: examples that point at example songs (a set, a
 *  worklist, a session, the dates with their set) are only shown in a band without songs, so the
 *  real view never draws an example beside real songs it cannot resolve (F22). */
let realSongs = 0;
/** A band with songs but no takes: the one example take, on no song (its song is not in the band). */
let looseTake = false;
/** The example songs were added only for examples that point at them (not asked by the chapter). */
let autoSongs = false;
const loose = () => ({ ...mock()!.susannaTake, song: undefined, song_title: undefined, chapters: [] });
const SONG_REFS = new Set<MockNeed>(['worklist', 'set', 'session', 'events']);
const served = new Set<string>(), real = new Set<string>(); // a need, or need:place
let who = '', redraw: (() => Promise<void> | void) | null = null, blockedAt = 0, realAt = 0;
/** Writes a chapter holds instead of refusing (holdWrites): answered here, kept for its Nu echt. */
let holding: RegExp[] = [];
/** Writes a chapter lets through for real (passWrites): a tap that does what it says. */
let passing: ((path: string, method: string, body: any) => boolean)[] = [];
const held: { method: string; path: string; body: unknown }[] = [];

const mock = () => layer.get('set') as MockSet | undefined;
/** A chapter with examples is running. */
export const examplesOn = () => active && !!mock();
/** An example is on screen now (the strip, presence and the write guard read this). */
export const exampleShown = () => examplesOn() && served.size > 0;

/** A step that lets the person change a real setting in the browser only (11.3): a write
 *  to a path matching re is answered here with its own body, not sent, and kept until the
 *  chapter's Nu echt sends it for real (takeHeld). Klaar or Later verder drop it. */
export function holdWrites(re: RegExp) { if (examplesOn()) holding.push(re) }
/** The held writes, oldest first, once: for the chapter's Nu echt. */
export function takeHeld() { const out = held.splice(0); holding = []; return out }
/** Drop the held writes (the chapter ended without Nu echt). */
export function dropHeld() { held.length = 0; holding = [] }
/** A step whose tap saves for real (A2 FT-4: Het hoognodige's Kan on the band's real next
 *  date): a write the test accepts goes to the server as it would outside the chapter.
 *  Only for this chapter; never a write about an example. */
export function passWrites(ok: (path: string, method: string, body: any) => boolean) { if (examplesOn()) passing.push(ok) }

// ---------- start and end ----------
/** Start a chapter's examples. The chapter's `mock` list (tourbook.ts) names the gaps it may fill. */
export async function startExamples(list: readonly MockNeed[]) {
  if (!app.me) return;
  endQuiet();
  realSongs = 0; looseTake = false;
  gen++;
  // A chapter without gaps to fill still runs under the write guard: nothing is saved during a chapter.
  active = true;
  holding = []; held.length = 0; passing = [];
  who = owner();
  layer.set('set', buildMock(SONG_TEXTS, new Date(), k => t(k), { id: app.me.id, name: t('tourmock.you') },
    iso => new Date(iso + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })));
  needs = new Set(list.filter(n => MOCK_NEEDS.includes(n) && !(realSongs && SONG_REFS.has(n))));
  // A worklist, a set, a session or a sheet points only at example songs (§6.5).
  if (['sheet', 'worklist', 'set', 'session', 'events', 'fan'].some(n => needs.has(n as MockNeed))) needs.add('sheet');
  // A place whose examples point at example songs needs those songs in the band's list (the list is empty then).
  autoSongs = !list.includes('songs') && ['worklist', 'set', 'session', 'events'].some(n => needs.has(n as MockNeed));
  if (autoSongs) needs.add('songs');
  css();
  watch();
  // A band with songs: no example that points at example songs (read once; the chapter waits for it).
  if (list.some(n => SONG_REFS.has(n))) {
    const g = gen;
    try {
      const r = await fetch('/api/songs?all=1', { credentials: 'same-origin'});
      const j = r.ok ? await r.json() : [];
      realSongs = Array.isArray(j) ? j.filter((x: { id: number }) => !isExampleId(x.id)).length : 0;
    } catch { /* offline: as an empty band */ }
    if (g !== gen || !realSongs) return;
    for (const n of SONG_REFS) needs.delete(n);
    if (!list.includes('songs') && !list.includes('sheet')) { needs.delete('songs'); needs.delete('sheet') }
    // A take to listen to and remark on (7.3, 19.3) stays possible: one loose example take, in the real take view.
    if (list.includes('session')) { needs.add('session'); looseTake = true }
  }
}

/** End the examples: empty the Map and the shadow storage, then draw the page again from the server.
 *  True when the page loads anew to clear a screen that kept an example. */
export async function endExamples(): Promise<boolean> {
  // On an example's own page, let the route go back first: redrawing it would ask the server for an example.
  if (active && EXAMPLE_ID.test(location.pathname)) {
    const g = gen;
    await new Promise<void>(res => {
      const t = setTimeout(res, 1500);
      addEventListener('popstate', () => { clearTimeout(t); setTimeout(res, 300) }, { once: true });
    });
    if (g !== gen) return false; // the next chapter began meanwhile: its examples stay
  }
  const had = served.size > 0, m = mock();
  // What only an example says (people by role, the venue, the set), in this language.
  const marks = m ? [...m.people.map(p => p.name), t('tourmock.venue'), t('tourmock.setName'), t('tourmock.bio')] : [];
  endQuiet();
  if (!had) return false;
  dispatchEvent(new Event('akkoord-tour-cleared'));
  await redraw?.();
  // A screen that kept an example in its own memory, or a hidden view that still holds one:
  // load the page anew from the server, so nothing of an example stays anywhere.
  if (EXAMPLE_ID.test(document.body.innerHTML) || marks.some(x => document.body.innerText.includes(x) || document.body.innerHTML.includes(x))) {
    // The chapter handed focus back (Rondleiding, the step's control): it stays there after the reload.
    const f = document.activeElement?.id;
    if (f) try { sessionStorage.setItem(FOCUS, f) } catch { /* private mode */ }
    dispatchEvent(new Event('akkoord-tour-reload'));
    location.reload();
    return true;
  }
  return false;
}

function endQuiet() {
  layer.clear(); needs = new Set(); active = false; served.clear(); real.clear(); shadow.clear(); who = '';
  passing = [];
  observer?.disconnect(); observer = null;
  document.getElementById('vbStrip')?.remove();
  for (const el of document.querySelectorAll('[data-vb]')) { el.removeAttribute('data-vb'); el.classList.remove('vbrow') }
  for (const el of document.querySelectorAll('.vbchip')) el.remove();
}

// ---------- the network ----------
const EXAMPLE_ID = new RegExp(`\\b${String(EX_BASE).slice(0, 12)}\\d{4}\\b`);
const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json', 'X-Akkoord-Example': '1' } });
const apiPath = (p: string) => p.replace(/^\/api\/b\/[a-z0-9-]+\//, '/api/');

// A refused write says so on the strip only when the person just acted: the app's own background
// writes (seen marks, read receipts) are refused quietly, never a "Niet in de rondleiding" out of nowhere.
let gestureAt = 0;
for (const k of ['pointerdown', 'keydown'] as const) addEventListener(k, e => { if (!(e.target as Element | null)?.closest?.('#appTour')) gestureAt = Date.now() }, { capture: true, passive: true });
function refuse(path: string) {
  if (Date.now() - gestureAt < 1500) blockedAt = Date.now();
  dispatchEvent(new CustomEvent('akkoord-tour-blocked', { detail: { path } }));
  strip();
  return json({ error: t('tourmock.blocked'), tour: true }, 423);
}

/** A list the layer fills: true when the real answer counts as empty for this place. */
function overlay(path: string, q: URLSearchParams, j: any): any {
  const m = mock()!;
  const want = (n: MockNeed, key: string = n) => needs.has(n) && !real.has(key);
  // One need may fill several places (talk: the channel and the topics): each place turns real on its own.
  const take = (n: MockNeed, empty: boolean, filled: () => any, sub = '') => {
    const key = sub ? `${n}:${sub}` : n;
    if (!want(n, key)) return j;
    if (!empty) {
      if (served.has(key)) becameReal(key);
      // The band has dates of its own (design §6.5: a real date wins): no example dates for the rest of the
      // chapter, also where a narrower window (the pot's year near its end) holds none of them.
      if (n === 'events' && !served.has(key)) needs.delete('events');
      // The band's own dates, set or takes: no example songs beside them either (quietly, F22).
      if (autoSongs && SONG_REFS.has(n) && needs.has('songs')) {
        needs.delete('songs');
        if (served.delete('songs')) {
          dispatchEvent(new CustomEvent('akkoord-tour-real', { detail: { need: 'songs', place: 'songs' } }));
          if (!exampleShown() && !real.size) document.getElementById('vbStrip')?.remove();
        }
      }
      return j;
    }
    served.add(key); return filled();
  };
  const songsShown = () => served.has('songs');
  if (path === '/api/songs' && !q.has('archived') && Array.isArray(j)) {
    if (want('songs') && !j.length) return take('songs', true, () => m.infos);
    if (want('songs') && j.length && served.has('songs')) becameReal('songs');
    // A picker on another screen (Oefenen, a set) needs the example songs its examples point at.
    if ((!q.has('all') || !j.length) && (served.has('worklist') || served.has('set') || served.has('session') || served.has('events')) && !songsShown()) return [...j, ...m.infos];
    return j;
  }
  if (path === '/api/practice' && j && Array.isArray(j.work)) return take('worklist', !j.work.length, () => ({ ...j, work: m.work }));
  if (path === '/api/setlists' && !q.has('upcoming') && Array.isArray(j)) return take('set', !j.length, () => [m.set]);
  if (path === '/api/planner' && j && Array.isArray(j.events)) {
    const n: MockNeed = needs.has('events') ? 'events' : 'fan';
    return take(n, !j.events.length, () => {
      const from = q.get('from') ?? '', to = q.get('to') ?? '9999';
      const events = (n === 'fan' ? [m.gig] : [m.rehearsal, m.gig]).filter(e => e.day >= from && e.day <= to);
      return { ...j, events, members: [...(j.members ?? []), ...m.people], availability: [...(j.availability ?? []), ...m.availability] };
    });
  }
  if (path === '/api/recordings' && q.has('overview') && j && Array.isArray(j.records)) {
    // Opnames' overview by scope: the songs' takes, the night's whole recording, loose ones.
    const empty = !j.records.length && !Object.values(j.counts ?? {}).some(Boolean);
    return take(needs.has('session') ? 'session' : 'fan', empty, () => {
      if (!needs.has('session') || q.get('q')) return j;
      // A band with songs: only the one loose example take, under Jams en losse stukken.
      if (looseTake) return { ...j, records: q.get('overview') === 'loose' ? [loose()] : [], counts: { songs: 0, whole: 0, loose: 1 } };
      const by: Record<string, unknown[]> = { songs: m.takes, whole: [m.session], loose: [] };
      return { ...j, records: by[q.get('overview') ?? 'songs'] ?? [], counts: { songs: m.takes.length, whole: 1, loose: 0 } };
    });
  }
  if (path === '/api/recordings' && Array.isArray(j) && looseTake) return take('session', !j.length, () => [loose()]);
  if (path === '/api/recordings/library' && looseTake) return j;
  if (path === '/api/recordings' && Array.isArray(j)) return take(needs.has('session') ? 'session' : 'fan', !j.length, () => needs.has('session') ? [m.session, ...m.takes] : [m.fanTake]);
  if (path === '/api/recordings/library' && j && Array.isArray(j.rows) && !q.get('q') && q.get('archived') !== 'only' && !+(q.get('offset') ?? 0))
    return take(needs.has('session') ? 'session' : 'fan', !j.rows.length && !j.total, () => needs.has('session') ? { ...j, ...m.library } : j);
  // Onderwerpen en voorstellen: the suggestion Lantaarn to vote on (12.3) and the change proposal with a deadline.
  if (path === '/api/threads' && !q.has('song') && Array.isArray(j)) return take('talk', !j.length, () => [m.suggestion, m.topic], 'threads');
  if (/^\/api\/convs\/\d+$/.test(path) && j?.conv?.kind === 'channel' && j.conv.scope === 'band' && Array.isArray(j.messages)) {
    return take('talk', !j.messages.length, () => ({ ...j, messages: [...m.messages, m.notice].sort((a, b) => a.created_at - b.created_at).map(x => ({ ...x, conv: j.conv.id })), more: false }), 'channel');
  }
  if (path === '/api/pot' && j && Array.isArray(j.entries)) return take('pot', !j.entries.length, () => {
    const names = { ...(j.names ?? {}), ...Object.fromEntries(m.people.map(p => [p.id, p.name])) };
    return { ...j, names, entries: m.entries, balances: m.balances, kas: 24300, money: m.money, members: [...(j.members ?? []), ...m.people.map(p => ({ id: p.id, name: p.name }))],
      summary: { ...(j.summary ?? {}), income: 30000, costs: 5700, result: 24300, gigs: 1 } };
  });
  if (path === '/api/gear' && j && Array.isArray(j.items)) return take('gear', !j.items.length, () => ({ ...j, items: m.gear.items }));
  if (path === '/api/stageplot' && j) return take('plot', !(j.body?.items?.length), () => ({ ...j, body: m.plot.body }));
  if (path === '/api/band/page' && j?.band) {
    const empty = !j.band.bio && !j.gigs?.length && !j.takes?.length;
    return take('bandpage', empty, () => ({ ...j, band: { ...j.band, bio: m.bandpage.bio }, gigs: [m.bandpage.gig], takes: [m.bandpage.take] }));
  }
  if (path === '/api/scene/agenda' && j && Array.isArray(j.items)) return take('jam', !j.items.length, () => ({ ...j, items: [m.jamItem] }));
  return j;
}

/** Answers for the example objects themselves (/api/songs/{example id} and the like): never sent. */
function local(path: string, q: URLSearchParams): Response {
  const m = mock()!;
  // A date, a set or a recording of the examples only while this chapter shows that place (F22):
  // in a band with songs, there is no example set or date to open.
  const off = (n: MockNeed) => !needs.has(n);
  if (/^\/api\/(planner\/events|agenda)\//.test(path) && off('events') && !(path.includes(String(EX.gig)) && needs.has('fan'))) return json({ error: t('tourmock.blocked'), example: true }, 404);
  if (/^\/api\/setlists\//.test(path) && off('set') && off('events')) return json({ error: t('tourmock.blocked'), example: true }, 404);
  if (/^\/api\/recordings\/\d+$/.test(path) && off('session') && off('fan')) return json({ error: t('tourmock.blocked'), example: true }, 404);
  const id = +(EXAMPLE_ID.exec(path)?.[0] ?? q.toString().match(EXAMPLE_ID)?.[0] ?? 0);
  const doc = m.docs.find(d => d.id === id);
  let r: RegExpExecArray | null;
  if (doc && /^\/api\/songs\/\d+$/.test(path)) return json(doc);
  if ((r = /^\/api\/songs\/\d+\/(\w+)/.exec(path))) {
    const empty: Record<string, unknown> = { myview: { semis: 0, capo: null }, versions: { band: 0, merges: [], song: id, versions: [] }, revisions: [],
      tracks: { backing: [], home: [], karaoke: [], original: [], stem: [] }, alignments: { automatic: false, reason: 'server', items: [], writable: false } };
    if (r[1] in empty) return json(empty[r[1]]);
  }
  if (/^\/api\/songroles\/\d+$/.test(path)) return json(id === EX.nachtbus ? m.roles : { ...m.roles, song: id, title: doc?.title ?? '', parts: [] });
  if (path === '/api/threads') return json(id === EX.lantaarn ? [m.suggestion] : []);
  if (/^\/api\/(recordings\/refs|convs|myviews|songroles)$/.test(path)) return json([]);
  if (path === `/api/setlists/${EX.set}`) return json(m.set);
  if ((r = /^\/api\/planner\/events\/(\d+)$/.exec(path))) { const e = [m.rehearsal, m.gig].find(x => x.id === +r![1]); if (e) return json(e) }
  // The rehearsal's Repetitieplan and Wat we nodig hebben; Invaller zoeken on the gig (8.4, 9.5).
  if (path === `/api/agenda/${EX.rehearsal}`) return json(m.plan);
  if ((r = /^\/api\/planner\/events\/(\d+)\/needs$/.exec(path))) { const e = [m.rehearsal, m.gig].find(x => x.id === +r![1]); if (e) return json({ ...m.needs, event: e.id, gig: e.kind === 'optreden', day: e.day }) }
  if (path === `/api/planner/events/${EX.gig}/invaller`) return json(m.inval);
  if (looseTake && path === `/api/recordings/${EX.susannaTake}`) return json(loose());
  if (looseTake && /^\/api\/recordings\/\d+$/.test(path)) return json({ error: t('tourmock.blocked'), example: true }, 404);
  if ((r = /^\/api\/recordings\/(\d+)$/.exec(path))) { const x = [m.session, ...m.takes, m.fanTake, m.susannaTake].find(y => y.id === +r![1]); if (x) return json(x) }
  // The example evening's own page (chapter 18): its host's view, answered here.
  if (path === `/api/scene/events/${EX.jam}`) return json(m.jamPage);
  if (path === `/api/convs/${EX.topic}` || path === `/api/threads/${EX.topic}`) return json({ thread: m.topic, conv: m.topic, messages: [], more: false });
  // The example gig's live controls (chapter 13.5, only while live is on at this server): set up, never started.
  if (path === '/api/live/options' && id === EX.gig) return json({ settings: { enabled: false, audience: 'band' }, budget: { live: true, hours: 0, seconds: 0 }, audiences: {}, window: false, is_cohost: false });
  if (new RegExp(`^/api/live/events/${EX.gig}/replays$`).test(path)) return json([]);
  // Anything else about an example: nothing to show, and nothing was asked of the server.
  return json({ error: t('tourmock.blocked'), example: true }, 404);
}

/** A probeer step on an example (I20 F12, F13): the screen's write is answered in this page, as
 *  the server would, and kept only in the layer's Map; a write a step holds (holdWrites) is kept
 *  for its Nu echt. Anything else is refused. */
function localWrite(path: string, method: string, body: BodyInit | null): Response | null {
  const m = mock()!;
  let b: any = {};
  try { b = typeof body === 'string' ? JSON.parse(body) : {} } catch { /* not JSON: nothing to echo */ }
  let r: RegExpExecArray | null;
  // Transposing for yourself (3.3): the view is the person's own and changes only on screen.
  if (method === 'PUT' && /^\/api\/songs\/\d+\/myview$/.test(path)) return json({ semis: 0, capo: null, ...b });
  // The account's settings follow the device's (prefs.ts): what changed during a chapter is in the shadow storage and dropped with it.
  if (method === 'PUT' && path === '/api/me/settings') return json({ rev: b.rev ?? 0, settings: b.settings ?? {} });
  // Where this page is (live presence): during a chapter nothing is told to the band, and nothing is refused.
  if (method === 'POST' && path === '/api/live') return new Response(null, { status: 204, headers: { 'X-Akkoord-Example': '1' } });
  // Opening an example set says it was seen: nothing to tell anyone.
  if (method === 'POST' && /^\/api\/setlists\/\d+\/seen$/.test(path)) return json({});
  // The set's own key or order (6.2).
  if (method === 'PUT' && path === `/api/setlists/${EX.set}`) {
    Object.assign(m.set, { name: b.name ?? m.set.name, items: Array.isArray(b.items) ? b.items : m.set.items, rev: m.set.rev + 1 });
    return json(m.set);
  }
  // A reaction on the example suggestion (5.2): yours next to the two of the example members.
  if (method === 'POST' && (r = /^\/api\/threads\/(\d+)\/vote$/.exec(path)) && +r[1] === EX.suggestion && typeof b.choice === 'string' && app.me) {
    const me = app.me.id, th = m.suggestion as any;
    th.votes = [...th.votes.filter((v: { member: number }) => v.member !== me), { member: me, name: t('tourmock.you'), choice: b.choice }];
    th.waiting = (th.waiting ?? []).filter((v: { member: number }) => v.member !== me);
    return json(th);
  }
  const said = () => dispatchEvent(new CustomEvent('akkoord-tour-local', { detail: { path, body: b } }));
  // Kom je? on the example rehearsal or gig: the answer changes the example only.
  if (method === 'PUT' && path === '/api/planner/availability' && served.has('events') && !b.weekly && !b.for &&
      [m.rehearsal, m.gig].some(e => e.day === b.day && e.part === b.part)) {
    const me = app.me?.id ?? 0, keep = m.availability.filter(a => !(a.member === me && a.day === b.day && a.part === b.part));
    if (b.answer) keep.push({ member: me, day: b.day, part: b.part, answer: b.answer });
    m.availability.splice(0, m.availability.length, ...keep);
    said();
    return json({ ok: true });
  }
  if (typeof body === 'string' && holding.some(re => re.test(path))) {
    held.push({ method, path, body: b });
    said();
    return json(b);
  }
  return null;
}

/** A reaction on the band's own suggestion during a chapter (5.2): shown on the card, never sent. */
async function localVote(realFetch: typeof fetch, url: URL, body: BodyInit | null): Promise<Response> {
  let b: { choice?: string } = {};
  try { b = typeof body === 'string' ? JSON.parse(body) : {} } catch { /* not JSON */ }
  const r = await realFetch(url.href.replace(/\/vote$/, ''), { headers: { 'X-Akkoord-Client': '1' } }).catch(() => null);
  if (!r?.ok || !app.me || typeof b.choice !== 'string') return refuse(url.pathname);
  const th = await r.json(), me = app.me.id;
  th.votes = [...(th.votes ?? []).filter((v: { member: number }) => v.member !== me), { member: me, name: app.me.name, choice: b.choice }];
  th.waiting = (th.waiting ?? []).filter((v: { member: number }) => v.member !== me);
  return json(th);
}

function becameReal(key: string) {
  real.add(key); served.delete(key); realAt = Date.now();
  dispatchEvent(new CustomEvent('akkoord-tour-real', { detail: { need: key.split(':')[0], place: key } }));
  strip();
}

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    if (!examplesOn()) {
      // A late read of an example's page (a panel that loads after a delay) once the chapter ended:
      // an example id never reaches the server; it is simply not there.
      const u = new URL(req ? req.url : String(input), location.href);
      if (u.origin === location.origin && u.pathname.startsWith('/api/') && EXAMPLE_ID.test(u.pathname + u.search)) return json({ error: 'not found' }, 404);
      return realFetch(input, init);
    }
    const url = new URL(req ? req.url : String(input), location.href);
    const method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    const path = apiPath(url.pathname);
    if (method !== 'GET' && method !== 'HEAD') {
      if (ALLOW.some(re => re.test(path)) && !EXAMPLE_ID.test(url.href)) return realFetch(input, init);
      if (passing.length && !EXAMPLE_ID.test(url.href)) {
        let b: any = {};
        try { b = typeof init?.body === 'string' ? JSON.parse(init.body) : {} } catch { /* not JSON */ }
        if (passing.some(ok => ok(path, method, b))) return realFetch(input, init);
      }
      // A try on an example answers here, as the real screen would, and nothing leaves the page.
      // Your own view of a sheet and a set seen are answered in the page for a real song too (nothing is saved in a chapter).
      const vote = /^\/api\/threads\/(\d+)\/vote$/.exec(path);
      if (method === 'POST' && vote && +vote[1] !== EX.suggestion) return localVote(realFetch, url, init?.body ?? null);
      return localWrite(path, method, init?.body ?? null) || refuse(path);
    }
    if (url.origin !== location.origin) return realFetch(input, init);
    if (EXAMPLE_ID.test(url.pathname + url.search)) return local(path, url.searchParams);
    // Only the app's own reads (core.ts api(): X-Akkoord-Client) are filled in; the offline
    // copy (offline.ts) and downloads read the server as it is.
    const headers = new Headers(init?.headers ?? req?.headers);
    if (!headers.has('X-Akkoord-Client') || headers.has('X-Akkoord-Download')) return realFetch(input, init);
    const res = await realFetch(input, init);
    if (!res.ok || !examplesOn() || !(res.headers.get('Content-Type') ?? '').includes('json')) return res;
    let j: unknown;
    try { j = await res.clone().json() } catch { return res }
    const out = overlay(path, url.searchParams, j);
    if (out === j) return res;
    strip(); queueMicrotask(decorate);
    return json(out);
  };
  // Storage: during a chapter every write goes to a shadow, read back while it runs and dropped at its end.
  const S = Storage.prototype, get = S.getItem, set = S.setItem, del = S.removeItem;
  S.setItem = function (this: Storage, k: string, v: string) { if (examplesOn()) { shadow.set(this === localStorage ? 'l' + k : 's' + k, String(v)); return } set.call(this, k, v) };
  S.removeItem = function (this: Storage, k: string) { if (examplesOn()) { shadow.set(this === localStorage ? 'l' + k : 's' + k, null); return } del.call(this, k) };
  S.getItem = function (this: Storage, k: string) { const key = (this === localStorage ? 'l' : 's') + k; return examplesOn() && shadow.has(key) ? shadow.get(key)! : get.call(this, k) };
  // IndexedDB and the Cache API: nothing is written while examples are on.
  const refuseWrite = <T extends (...a: any[]) => any>(orig: T) => function (this: unknown, ...a: unknown[]) {
    if (examplesOn()) throw new DOMException(t('tourmock.blocked'), 'ReadOnlyError');
    return orig.apply(this, a);
  };
  if (typeof IDBObjectStore !== 'undefined') for (const k of ['put', 'add', 'delete', 'clear'] as const) (IDBObjectStore.prototype as any)[k] = refuseWrite((IDBObjectStore.prototype as any)[k]);
  if (typeof Cache !== 'undefined') for (const k of ['put', 'add', 'addAll'] as const) {
    const orig = (Cache.prototype as any)[k];
    (Cache.prototype as any)[k] = function (this: Cache, ...a: unknown[]) { return examplesOn() ? Promise.reject(new DOMException(t('tourmock.blocked'), 'ReadOnlyError')) : orig.apply(this, a) };
  }
}
const shadow = new Map<string, string | null>();

// ---------- marking: the chip, the hatch, the strip (§6.3) ----------
let observer: MutationObserver | null = null, pending = 0;
function watch() {
  observer?.disconnect();
  observer = new MutationObserver(() => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; decorate() }) });
  observer.observe(document.body, { childList: true, subtree: true });
}
/** Where each kind of example is shown (paths without the band). */
const PLACE: Partial<Record<MockNeed, RegExp>> = { songs: /^\/liedjes/, worklist: /^\/oefenen/, set: /^\/setlijsten/, events: /^\/(planner|agenda|afspraak)/, fan: /^\/(agenda|opnames|vandaag)/,
  session: /^\/opnames/, talk: /^\/overleg/, pot: /^\/band\/pot/, gear: /^\/band\/spullen/, plot: /^\/band\/(podiumplan|podium)/, bandpage: /^\/band\/bandpagina/, jam: /^\/scene/ };
const chip = () => `<span class="vbchip" data-vb-chip>${t('tourmock.chip')}</span>`;
const ROW = 'li, tr, article, [role=row], .card, .evrow, .potrow';
function decorate() {
  if (!examplesOn()) return;
  observer?.disconnect();
  try {
    for (const root of document.querySelectorAll<HTMLElement>('.view.active, dialog[open], #insp:not([hidden]), .pop')) {
      for (const el of root.querySelectorAll<HTMLElement>('*')) {
        if (el.closest('[data-vb-chip]') || el.tagName === 'OPTION' || el.tagName === 'INPUT') continue;
        if (![...el.attributes].some(a => EXAMPLE_ID.test(a.value))) continue;
        // Only a row gets the label: a loose element (a graph's label, a count) is covered by the page's label.
        const row = el.closest<HTMLElement>(ROW);
        if (row) mark(row);
      }
      // A whole page about an example (its sheet, its date, its session), or a place whose
      // examples carry no id of their own (the stage plot): the chip beside the page's title.
      const place = [...served].some(n => PLACE[n.split(':')[0] as MockNeed]?.test(here()));
      // A chip in a hidden pane of the same view (Band's Pot while Podiumplan shows) does not count.
      const seen = [...root.querySelectorAll<HTMLElement>('[data-vb-chip]')].some(c => c.getClientRects().length);
      if (root.matches('.view.active') && (EXAMPLE_ID.test(location.pathname) && !seen || place && !seen)) {
        // In an object page's head the label stands beside the title, never inside it (a short title would collide).
        const id = [...root.querySelectorAll<HTMLElement>('.objhead .objidentity')].find(x => x.getClientRects().length);
        const h = id ? null : [...root.querySelectorAll<HTMLElement>('h1, h2, h3')].find(x => x.getClientRects().length);
        if (id && !id.querySelector('[data-vb-chip]')) id.insertAdjacentHTML('beforeend', chip());
        else if (h && !h.querySelector('[data-vb-chip]')) { h.insertAdjacentHTML('beforeend', ' ' + chip()); h.dataset.vb = '1' }
      }
    }
  } finally { observer?.observe(document.body, { childList: true, subtree: true }) }
}
function mark(row: HTMLElement) {
  if (row.dataset.vb) return;
  row.dataset.vb = '1';
  row.classList.add('vbrow');
  // Beside the row's title, never inside its date block (the agenda's day number is a <b> too).
  const dateish = (e: Element) => !!e.closest('[class*=date],[class*=day],[class*=dag],time,.tkday') && e.closest('[class*=date],[class*=day],[class*=dag],time,.tkday') !== row;
  const at = ['.title, h3, h4', 'strong', 'b'].map(q => [...row.querySelectorAll<HTMLElement>(q)].find(e => !dateish(e))).find(Boolean) ?? row;
  if (!row.querySelector('[data-vb-chip]')) at.insertAdjacentHTML('beforeend', ' ' + chip());
}

/** The strip on top while a chapter shows examples (§6.3.1); it also says when a write was refused or the real list arrived. */
function strip() {
  if (!exampleShown() && !real.size) return;
  let el = document.getElementById('vbStrip');
  if (!el) {
    el = document.createElement('div');
    el.id = 'vbStrip'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
    const top = document.querySelector('header.top');
    (top?.parentElement ?? document.body).insertBefore(el, top?.nextSibling ?? document.body.firstChild);
  }
  const now = Date.now();
  const line = now - blockedAt < 4000 ? t('tourmock.blocked') : now - realAt < 6000 ? t('tourmock.real') : t('tourmock.strip');
  if (el.textContent !== line) el.textContent = line;
  if (now - blockedAt < 4000 || now - realAt < 6000) setTimeout(strip, 4100);
}

let styled = false;
function css() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.id = 'vbCss';
  // The chip: a dotted border and grey letters (§6.3.2); the hatch at 4 % (§6.3.3).
  s.textContent = `
.vbchip{display:inline-block;margin-left:6px;padding:0 6px;border:1px dashed var(--mut);border-radius:999px;color:var(--mut);font-size:12px;font-weight:600;line-height:18px;vertical-align:middle;white-space:nowrap!important;flex:none;overflow-wrap:normal;word-break:normal}
.vbrow{background-image:repeating-linear-gradient(135deg,color-mix(in srgb,var(--ink) 4%,transparent) 0 1px,transparent 1px 8px)}
#vbStrip{position:sticky;top:0;z-index:30;padding:8px 14px;background:var(--card);border-bottom:1px dashed var(--mut);color:var(--ink);font-size:14px;line-height:1.35}
/* On a desk the shell is a grid (rail and page): the strip floats over the page's foot instead of taking a cell of the rail. */
@media(min-width:701px){#vbStrip{position:fixed;top:auto;left:100px;bottom:12px;max-width:min(440px,calc(100vw - 120px));z-index:960;border:1px dashed var(--mut);border-radius:10px;box-shadow:0 6px 20px #0002;pointer-events:none}body:has(#stage:not([hidden])) #vbStrip{display:none}}
`;
  document.head.append(s);
}

// ---------- wiring ----------
/** Install the guard and the end triggers. route: draws the current page from the server (main.ts). */
const FOCUS = 'akkoord.tour.focus';
/** After the reload of endExamples: focus where the chapter left it, once the page has drawn it. */
function refocus() {
  let id: string | null = null;
  try { id = sessionStorage.getItem(FOCUS); sessionStorage.removeItem(FOCUS) } catch { return }
  if (!id) return;
  const until = Date.now() + 8000;
  const tick = () => {
    const el = document.getElementById(id!);
    if (el?.getClientRects().length) el.focus({ preventScroll: true });
    else if (Date.now() < until) setTimeout(tick, 100);
  };
  tick();
}

export function initTourMock(route: () => Promise<void> | void) {
  redraw = route;
  install();
  refocus();
  // Signed out or another member in this tab: the examples go at once.
  on('me', () => { if (examplesOn() && (!app.me || owner() !== who)) void endExamples() });
  addEventListener('pagehide', () => endQuiet());
  // The engine (tour.ts) starts a chapter's examples before it plans the steps (first of its hooks,
  // so a chapter's own begin hook already reads the filled lists) and ends them whenever it stops.
  hooks.begin.unshift(c => startExamples(c.mock ?? []));
  hooks.end.push(() => endExamples());
  // The engine (tourbook.ts) calls the functions; the same three actions as events, for chapters and tests.
  addEventListener('akkoord-tour-mock', e => {
    const d = (e as CustomEvent).detail ?? {};
    if (Array.isArray(d.start)) startExamples(d.start);
    else if (d.end) void endExamples();
  });
}
