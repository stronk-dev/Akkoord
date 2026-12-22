// The tour's example layer (I20 design §6, DESIGN §4c-bis). While a chapter
// runs, an empty place in the band is filled with examples marked Voorbeeld:
// real first, an example only where the real list is empty, otherwise in a
// frame of its own above the real list. The examples live only in this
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
/** Frames a step can ask for when the real list exists but lacks what it shows. */
export type Frame = 'suggestie';

const layer = new Map<string, unknown>(); // the only place examples live
let needs = new Set<MockNeed>();
const served = new Set<MockNeed>(), real = new Set<MockNeed>(), frames = new Set<Frame>();
let who = '', redraw: (() => Promise<void> | void) | null = null, blockedAt = 0, realAt = 0;
/** Writes a chapter holds instead of refusing (holdWrites): answered here, kept for its Nu echt. */
let holding: RegExp[] = [];
const held: { method: string; path: string; body: unknown }[] = [];

const mock = () => layer.get('set') as MockSet | undefined;
/** A chapter is running: the write guard is on, and the examples it named fill the empty places. */
export const examplesOn = () => !!mock();
/** An example is on screen now (the strip, presence and the write guard read this). */
export const exampleShown = () => examplesOn() && (served.size > 0 || frames.size > 0);

/** A step that lets the person change a real setting in the browser only (11.3): a write
 *  to a path matching re is answered here with its own body, not sent, and kept until the
 *  chapter's Nu echt sends it for real (takeHeld). Klaar or Later verder drop it. */
export function holdWrites(re: RegExp) { if (examplesOn()) holding.push(re) }
/** The held writes, oldest first, once: for the chapter's Nu echt. */
export function takeHeld() { const out = held.splice(0); holding = []; return out }
/** Drop the held writes (the chapter ended without Nu echt). */
export function dropHeld() { held.length = 0; holding = [] }

// ---------- start and end ----------
/** Start a chapter's examples. The chapter's `mock` list (tourbook.ts) names the gaps it may fill. */
export function startExamples(list: readonly MockNeed[]) {
  if (!app.me) return;
  endQuiet();
  holding = []; held.length = 0;
  who = owner();
  layer.set('set', buildMock(SONG_TEXTS, new Date(), k => t(k), { id: app.me.id, name: t('tourmock.you') },
    iso => new Date(iso + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })));
  needs = new Set(list.filter(n => MOCK_NEEDS.includes(n)));
  // A worklist, a set, a session or a sheet points only at example songs (§6.5).
  if (['sheet', 'worklist', 'set', 'session', 'events', 'fan'].some(n => needs.has(n as MockNeed))) needs.add('sheet');
  css();
  watch();
}

/** End the examples: empty the Map and the shadow storage, then draw the page again from the server. */
export async function endExamples() {
  const had = served.size > 0 || frames.size > 0, m = mock();
  // What only an example says (people by role, the venue, the set), in this language.
  const marks = m ? [...m.people.map(p => p.name), t('tourmock.venue'), t('tourmock.setName'), t('tourmock.bio')] : [];
  endQuiet();
  if (!had) return;
  dispatchEvent(new Event('akkoord-tour-cleared'));
  await redraw?.();
  // A screen that kept an example in its own memory, or a hidden view that still holds one:
  // load the page anew from the server, so nothing of an example stays anywhere.
  if (EXAMPLE_ID.test(document.body.innerHTML) || marks.some(x => document.body.innerText.includes(x) || document.body.innerHTML.includes(x))) {
    // The chapter handed focus back (Rundleiding, the step's control): it stays there after the reload.
    const f = document.activeElement?.id;
    if (f) try { sessionStorage.setItem(FOCUS, f) } catch { /* private mode */ }
    location.reload();
  }
}

function endQuiet() {
  layer.clear(); needs = new Set(); served.clear(); real.clear(); frames.clear(); shadow.clear(); who = '';
  observer?.disconnect(); observer = null;
  document.getElementById('vbStrip')?.remove();
  for (const el of document.querySelectorAll('[data-vb-frame]')) el.remove();
  for (const el of document.querySelectorAll('[data-vb]')) { el.removeAttribute('data-vb'); el.classList.remove('vbrow') }
  for (const el of document.querySelectorAll('.vbchip')) el.remove();
}

/** Show or take away a frame of examples above a real list (§6.5): never an example row between real rows. */
export function exampleFrame(kind: Frame, show = true) {
  if (!examplesOn()) return;
  if (show) frames.add(kind); else frames.delete(kind);
  decorate();
}

// ---------- the network ----------
const EXAMPLE_ID = new RegExp(`\\b${String(EX_BASE).slice(0, 12)}\\d{4}\\b`);
const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json', 'X-Akkoord-Example': '1' } });
const apiPath = (p: string) => p.replace(/^\/api\/b\/[a-z0-9-]+\//, '/api/');

function refuse(path: string) {
  blockedAt = Date.now();
  dispatchEvent(new CustomEvent('akkoord-tour-blocked', { detail: { path } }));
  strip();
  return json({ error: t('tourmock.blocked'), tour: true }, 423);
}

/** A list the layer fills: true when the real answer counts as empty for this place. */
function overlay(path: string, q: URLSearchParams, j: any): any {
  const m = mock()!;
  const want = (n: MockNeed) => needs.has(n) && !real.has(n);
  const take = (n: MockNeed, empty: boolean, filled: () => any) => {
    if (!want(n)) return j;
    if (!empty) { if (served.has(n)) becameReal(n); return j }
    served.add(n); return filled();
  };
  const songsShown = () => served.has('songs');
  if (path === '/api/songs' && !q.has('archived') && Array.isArray(j)) {
    if (want('songs') && !j.length) return take('songs', true, () => m.infos);
    if (want('songs') && j.length && served.has('songs')) becameReal('songs');
    // A picker on another screen (Oefenen, a set) needs the example songs its examples point at.
    if (!q.has('all') && (served.has('worklist') || served.has('set') || served.has('session') || served.has('events')) && !songsShown()) return [...j, ...m.infos];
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
      const by: Record<string, unknown[]> = { songs: m.takes, whole: [m.session], loose: [] };
      return { ...j, records: by[q.get('overview') ?? 'songs'] ?? [], counts: { songs: m.takes.length, whole: 1, loose: 0 } };
    });
  }
  if (path === '/api/recordings' && Array.isArray(j)) return take(needs.has('session') ? 'session' : 'fan', !j.length, () => needs.has('session') ? [m.session, ...m.takes] : [m.fanTake]);
  if (path === '/api/recordings/library' && j && Array.isArray(j.rows) && !q.get('q') && q.get('archived') !== 'only' && !+(q.get('offset') ?? 0))
    return take(needs.has('session') ? 'session' : 'fan', !j.rows.length && !j.total, () => needs.has('session') ? { ...j, ...m.library } : j);
  if (path === '/api/threads' && !q.has('song') && Array.isArray(j)) return take('talk', !j.length, () => [m.topic]);
  if (/^\/api\/convs\/\d+$/.test(path) && j?.conv?.kind === 'channel' && j.conv.scope === 'band' && Array.isArray(j.messages)) {
    return take('talk', !j.messages.length, () => ({ ...j, messages: [...m.messages, m.notice].sort((a, b) => a.created_at - b.created_at).map(x => ({ ...x, conv: j.conv.id })), more: false }));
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
  if ((r = /^\/api\/recordings\/(\d+)$/.exec(path))) { const x = [m.session, ...m.takes, m.fanTake].find(y => y.id === +r![1]); if (x) return json(x) }
  if (path === `/api/convs/${EX.topic}` || path === `/api/threads/${EX.topic}`) return json({ thread: m.topic, conv: m.topic, messages: [], more: false });
  // Anything else about an example: nothing to show, and nothing was asked of the server.
  return json({ error: t('tourmock.blocked'), example: true }, 404);
}

/** A write the example answers itself (§2.3 Probeer het): Kom je? on an example date, and the
 *  writes a step holds (holdWrites). Nothing is sent; null refuses it as any other write. */
function localWrite(method: string, path: string, raw: unknown): Response | null {
  let body: any = null;
  try { body = typeof raw === 'string' ? JSON.parse(raw) : null } catch { /* not ours */ }
  const m = mock()!, me = app.me?.id ?? 0;
  const said = () => dispatchEvent(new CustomEvent('akkoord-tour-local', { detail: { path, body } }));
  // Kom je? on the example rehearsal or gig: the answer changes the example only.
  if (method === 'PUT' && path === '/api/planner/availability' && body && served.has('events') && !body.weekly && !body.for &&
      [m.rehearsal, m.gig].some(e => e.day === body.day && e.part === body.part)) {
    const keep = m.availability.filter(a => !(a.member === me && a.day === body.day && a.part === body.part));
    if (body.answer) keep.push({ member: me, day: body.day, part: body.part, answer: body.answer });
    m.availability.splice(0, m.availability.length, ...keep);
    said();
    return json({ ok: true });
  }
  if (body && holding.some(re => re.test(path))) {
    held.push({ method, path, body });
    said();
    return json(body);
  }
  return null;
}

function becameReal(n: MockNeed) {
  real.add(n); served.delete(n); realAt = Date.now();
  dispatchEvent(new CustomEvent('akkoord-tour-real', { detail: { need: n } }));
  strip();
}

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!examplesOn()) return realFetch(input, init);
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input), location.href);
    const method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    const path = apiPath(url.pathname);
    if (method !== 'GET' && method !== 'HEAD') {
      if (ALLOW.some(re => re.test(path)) && !EXAMPLE_ID.test(url.href)) return realFetch(input, init);
      return localWrite(method, path, init?.body) ?? refuse(path);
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

// ---------- marking: the chip, the hatch, the strip, the frame (§6.3) ----------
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
        if (el.closest('[data-vb-chip], [data-vb-frame] ul') || el.tagName === 'OPTION' || el.tagName === 'INPUT') continue;
        if (![...el.attributes].some(a => EXAMPLE_ID.test(a.value))) continue;
        mark(el.closest<HTMLElement>(ROW) ?? el);
      }
      // A whole page about an example (its sheet, its date, its session), or a place whose
      // examples carry no id of their own (the stage plot): the chip beside the page's title.
      const place = [...served].some(n => PLACE[n]?.test(here()));
      // A chip in a hidden pane of the same view (Band's Pot while Podiumplan shows) does not count.
      const seen = [...root.querySelectorAll<HTMLElement>('[data-vb-chip]')].some(c => c.getClientRects().length);
      if (root.matches('.view.active') && (EXAMPLE_ID.test(location.pathname) && !seen || place && !seen)) {
        const h = [...root.querySelectorAll<HTMLElement>('h1, h2, h3')].find(x => x.getClientRects().length);
        if (h && !h.querySelector('[data-vb-chip]')) { h.insertAdjacentHTML('beforeend', ' ' + chip()); h.dataset.vb = '1' }
      }
    }
    frame();
  } finally { observer?.observe(document.body, { childList: true, subtree: true }) }
}
function mark(row: HTMLElement) {
  if (row.dataset.vb) return;
  row.dataset.vb = '1';
  row.classList.add('vbrow');
  const at = row.querySelector<HTMLElement>('b, strong, h3, h4, .title') ?? row;
  if (!row.querySelector('[data-vb-chip]')) at.insertAdjacentHTML('beforeend', ' ' + chip());
}
function frame() {
  const list = document.getElementById('sList');
  const need = frames.has('suggestie') && !!list && !served.has('songs') && document.getElementById('vSongs')?.classList.contains('active');
  const cur = document.querySelector<HTMLElement>('[data-vb-frame="suggestie"]');
  if (!need) { cur?.remove(); return }
  if (cur?.isConnected && list!.firstElementChild === cur) return;
  cur?.remove();
  const s = mock()!.suggestion;
  list!.insertAdjacentHTML('afterbegin', `<section class="vbframe" data-vb-frame="suggestie" aria-label="${t('tourmock.chip')}"><h3>${t('tourmock.chip')}</h3>
    <ul><li class="vbrow" data-vb="1"><button data-k="b${EX.lantaarn}"><b>Lantaarn ${chip()}</b><span class="small">${t('tourmock.suggestedBy', { name: t('tourmock.guitarist') })} · ${t('tourmock.voteUntil', { day: dayName(s.vote_until) })}</span></button></li></ul></section>`);
}
const dayName = (iso: string) => new Date(iso + 'T12:00').toLocaleDateString(locale(), { weekday: 'long' });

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
  // The chip: a dotted border and grey letters (§6.3.2); the hatch at 4 % (§6.3.3); the frame (§6.3.4).
  s.textContent = `
.vbchip{display:inline-block;margin-left:6px;padding:0 6px;border:1px dashed var(--mut);border-radius:999px;color:var(--mut);font-size:12px;font-weight:600;line-height:18px;vertical-align:middle;white-space:nowrap}
.vbrow{background-image:repeating-linear-gradient(135deg,color-mix(in srgb,var(--ink) 4%,transparent) 0 1px,transparent 1px 8px)}
.vbframe{margin:8px 0 12px;padding:6px 10px 2px;border:1px dashed var(--mut);border-radius:10px}
.vbframe h3{margin:2px 0 4px;font-size:13px;color:var(--mut);text-transform:none}
.vbframe ul{margin:0;padding:0;list-style:none}
#vbStrip{position:sticky;top:0;z-index:30;padding:8px 14px;background:var(--card);border-bottom:1px dashed var(--mut);color:var(--ink);font-size:14px;line-height:1.35}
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
  // The engine's hooks (tourbook.ts): the examples start before a chapter plans its steps (first,
  // so a chapter's own look ahead reads what the person will see) and end when it stops.
  hooks.begin.unshift(c => startExamples(c.mock ?? []));
  hooks.end.push(() => void endExamples());
  // The engine (tourbook.ts) calls the functions; the same three actions as events, for chapters and tests.
  addEventListener('akkoord-tour-mock', e => {
    const d = (e as CustomEvent).detail ?? {};
    if (Array.isArray(d.start)) startExamples(d.start);
    else if (d.end) void endExamples();
    else if (d.frame) exampleFrame(d.frame, d.show !== false);
  });
}
