// The platform audit's crawler (AUDIT-PLAN layer a). It seeds a fictional
// world with every role of the audit, then opens every surface
// (audit-surfaces.mjs, plus same-origin links found on the way) as every
// role, in a base configuration and in rows of a pairwise covering array over
// width, theme, language, network, data and integrations. On each page it
// records findings: console errors and exceptions, failed requests and HTTP
// errors, links to pages that do not exist, horizontal overflow, contrast
// below WCAG AA, raw i18n keys, Dutch left in en/de/fr and English in nl,
// raw ISO dates, lists without an empty state, keyboard reach and focus
// rings, tap targets below 44 px, a role landing where it should not (or not
// where it should), and band A's lyric or chat markers reaching anyone
// outside band A (rule 1). In the base configurations it also activates every
// safe action (tabs, toggles, menus, details, buttons that open something),
// with every mutating request blocked; a destructive pass (AUDIT_DESTRUCTIVE=1)
// runs separately on a throwaway band.
//
// Findings are data: the script prints `ok` per state it measured and FAIL
// only when the crawler itself breaks. Output (AUDIT_OUT, else E2E_SHOTS/audit,
// else bin/e2e/audit): findings.jsonl, scorecard.tsv, progress.jsonl (the
// states done, for AUDIT_RESUME), summary.json and shots/<role>/*.jpg.
//
// It runs only when named: `make e2e-remote ONLY=auditcrawl REMOTE_SHOTS=1`
// (the results come back in the screenshot archive, under audit/). In a full
// or changed-file run it passes at once.
//
// Environment (make e2e-remote forwards these, except AUDIT_RESUME and
// AUDIT_OUT; an empty value keeps the default), for example
// make e2e-remote ONLY=auditcrawl AUDIT_SURFACES='^(afscheid|overleg/.*)$':
//   AUDIT_ROWS      rotate:K (default rotate:3: each role×surface gets its two
//                   base configurations plus K pairwise rows, rotating so all
//                   16 rows are used across pairs) | all (all 16 rows per
//                   pair: the plan's full matrix, shard it) | none
//   AUDIT_ROLES     comma list of roles (default all)
//   AUDIT_SURFACES  regexp on surface ids
//   AUDIT_SHARD     i/n: this shard's share of the role×surface pairs
//   AUDIT_LIMIT     stop after this many states (smoke runs)
//   AUDIT_ACTIONS   safe actions per surface and base configuration (default 15)
//   AUDIT_DISCOVER  extra discovered paths per role (default 25)
//   AUDIT_CONC      roles crawled at once (default 3)
//   AUDIT_DEADLINE  minutes after start to stop and write (default 72)
//   AUDIT_RESUME    a progress.jsonl (or findings.jsonl) whose states are skipped
//   AUDIT_SHOTS     0 to skip screenshots
//   AUDIT_DESTRUCTIVE 1 adds the destructive pass on the throwaway band
//
// Integration profiles: the server runs with the fakes (-fake-frameworks,
// -fake-spotify, -fake-smtp-dir) and the fixture connects the video
// connector. Profile `on` is that; `off` switches Frameworks, mail and push
// off with `akkoord admin set … off` for its phase; `failing` keeps them on
// and answers every integration API request with 503 in the browser.
//
// usage: node test/e2e/audit-crawl.mjs <base> <newDemoband> <bin> <db> <newKoperkapel> <newBemiddelband> <newLeegband> <newWegwerpband>
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync } from 'node:fs';
import { browserSend, page as newPage, check, close, sleep, errors, listeners } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';
import { SURFACES, ROLES, LYRIC_READERS, BAND_A, fill } from './audit-surfaces.mjs';
import { PROBE, ACTIONS, DESTRUCTIVE, pairwiseRows, missingPairs, catalogues, BASE_WIDE, BASE_PHONE, HEIGHT, cfgKey, severity, RANK } from './audit-checks.mjs';

const [BASE, NEW_DEMO, BIN, DB, NEW_KOPER, NEW_MED, NEW_LEEG, NEW_WEG] = process.argv.slice(2);
// A full or changed-file run passes at once: the crawl takes an hour and runs only when named.
if (process.env.AKKOORD_E2E_RUNNER && process.env.AUDIT_SELECTED !== '1') {
  check(true, 'audit-crawl: not named in --only, skipped (make e2e-remote ONLY=auditcrawl REMOTE_SHOTS=1)');
  close();
  await new Promise(() => {});
}
const DEFAULTS = { rows: 'rotate:3', actions: 15, discover: 25, conc: 3, deadline: 72, limit: 0, shots: 1, destructive: 0 };
// An empty value (an unset make or remote variable) keeps the default.
const env = (k, d) => process.env[k] || d;
const OPT = {
  rows: env('AUDIT_ROWS', DEFAULTS.rows),
  roles: env('AUDIT_ROLES', '').split(',').filter(Boolean),
  surfaces: env('AUDIT_SURFACES', '') ? new RegExp(env('AUDIT_SURFACES')) : null,
  shard: (env('AUDIT_SHARD', '') || '0/1').split('/').map(Number),
  limit: +env('AUDIT_LIMIT', DEFAULTS.limit),
  actions: +env('AUDIT_ACTIONS', DEFAULTS.actions),
  discover: +env('AUDIT_DISCOVER', DEFAULTS.discover),
  conc: Math.max(1, +env('AUDIT_CONC', DEFAULTS.conc)),
  deadline: Date.now() + 60000 * +env('AUDIT_DEADLINE', DEFAULTS.deadline),
  resume: env('AUDIT_RESUME', ''),
  shots: env('AUDIT_SHOTS', String(DEFAULTS.shots)) !== '0',
  destructive: env('AUDIT_DESTRUCTIVE', String(DEFAULTS.destructive)) === '1',
};
const OUT = env('AUDIT_OUT', process.env.E2E_SHOTS ? process.env.E2E_SHOTS + '/audit' : 'bin/e2e/audit');
mkdirSync(OUT + '/shots', { recursive: true });
const started = Date.now();
const log = (...a) => { const l = `[${Math.round((Date.now() - started) / 1000)}s] ` + a.join(' '); console.log(l); appendFileSync(OUT + '/crawl.log', l + '\n') };

const cli = (...a) => execFileSync(BIN, a, { encoding: 'utf8' }).trim();
const admin = (...a) => cli('admin', ...a, '-data', DB);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const acct = name => sql(`SELECT account_id FROM members WHERE display_name='${name}' LIMIT 1`);
const memberId = (name, ws) => sql(`SELECT id FROM members WHERE display_name='${name}' AND workspace_id=${ws} LIMIT 1`);
const direct = ws => cli('invite', '-direct', '-workspace-id', String(ws), '-base-url', BASE, '-data', DB);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const must = async (p, method, path, body) => { const r = await call(p, method, path, body); if (r.status >= 300) throw Error(`fixture ${method} ${path}: ${r.status} ${JSON.stringify(r.j)}`); return r.j };
const soft = async (what, f) => { try { return await f() } catch (e) { log('fixture note:', what, String(e.message).slice(0, 200)); return null } };
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-') };

// Unique words that only band A's members may ever receive (rule 1 and the band's own chat).
const LYRIC = ['Zilverwalvis', 'kwartelzacht'];
const PRIVATE = ['Oranjeboomgeheim'];

// ---------------------------------------------------------------------------
// Pages: one browser context per person, parked as cookies and storage.
// ---------------------------------------------------------------------------
const INIT = `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});window.open=()=>null;window.__auditMarkers=${JSON.stringify([...LYRIC, ...PRIVATE])};`;
const snapshots = new Map();
async function prepare(p) {
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
  await p.send('Network.enable', {}); await p.send('Log.enable', {});
  await p.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  p.events = []; p.reqs = new Map(); p.block = false; p.failing = false; p.blocked = [];
  return p;
}
const INTEGRATION = /\/api\/(admin\/)?(frameworks|spotify|live|broadcast|video|mail|song-lookup|lookup|catalogue|push|oauth|machines|streams?)\b/;
listeners.add(m => {
  const p = bySession.get(m.sessionId);
  if (!p) return;
  const at = Date.now();
  if (m.method === 'Fetch.requestPaused') {
    const { requestId, request } = m.params;
    const path = new URL(request.url).pathname;
    if (p.block && request.method !== 'GET' && request.method !== 'HEAD') {
      p.blocked.push(`${request.method} ${path}`);
      p.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    } else if (p.failing && INTEGRATION.test(path)) {
      p.events.push({ at, kind: 'failing-injected', url: path });
      p.send('Fetch.fulfillRequest', { requestId, responseCode: 503, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from('{"error":"audit: integration failing"}').toString('base64') }).catch(() => {});
    } else p.send('Fetch.continueRequest', { requestId }).catch(() => {});
    return;
  }
  if (m.method === 'Network.requestWillBeSent') p.reqs.set(m.params.requestId, { url: m.params.request.url, method: m.params.request.method });
  else if (m.method === 'Network.responseReceived') {
    const s = m.params.response.status;
    if (s >= 400) p.events.push({ at, kind: s >= 500 ? 'http-5xx' : 'http-4xx', url: m.params.response.url, status: s, method: p.reqs.get(m.params.requestId)?.method });
  } else if (m.method === 'Network.loadingFailed') {
    if (m.params.canceled || /ERR_ABORTED|BLOCKED_BY_CLIENT/.test(m.params.errorText)) return;
    p.events.push({ at, kind: 'request-failed', url: p.reqs.get(m.params.requestId)?.url, err: m.params.errorText });
  } else if (m.method === 'Runtime.exceptionThrown') {
    p.events.push({ at, kind: 'exception', text: (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 300) });
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    p.events.push({ at, kind: 'console-error', text: m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
  } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && m.params.entry.source !== 'network') {
    p.events.push({ at, kind: 'console-error', text: (m.params.entry.text || '').slice(0, 300), url: m.params.entry.url });
  } else if (m.method === 'Page.javascriptDialogOpening') {
    p.send('Page.handleJavaScriptDialog', { accept: !!p.acceptDialogs }).catch(() => {});
  }
});
const bySession = new Map();
async function fresh() {
  const p = await newPage(BASE);
  bySession.set(p.sessionId, p);
  return prepare(p);
}
async function open(p, path, ms = 9000) {
  await p.send('Page.bringToFront').catch(() => {});
  await p.ev('window.__leaving=true').catch(() => {});
  await p.send('Page.navigate', { url: BASE + path });
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ok = await p.ev(`return !window.__leaving && document.readyState==='complete' && (document.body?.dataset.ready==='1'||!document.querySelector('nav.rail'))`).catch(() => false);
    if (ok) return true;
    await sleep(50);
  }
  return false;
}
const settle = (p, ms = 2500) => p.ev(`const end=Date.now()+${ms};let last=-1,same=0;
  while(Date.now()<end){const n=document.body?document.body.innerHTML.length:0;if(n===last){if(++same>=2)break}else same=0;last=n;await new Promise(r=>setTimeout(r,120))}return true`).catch(() => false);
async function snapshot(name, p) {
  const { cookies } = await browserSend('Storage.getCookies', { browserContextId: p.ctx });
  const local = await p.ev(`return location.origin===${JSON.stringify(BASE)} ? {...localStorage} : {}`).catch(() => ({}));
  snapshots.set(name, { cookies, local });
}
async function dispose(p) { bySession.delete(p.sessionId); await browserSend('Target.disposeBrowserContext', { browserContextId: p.ctx }).catch(() => {}) }
async function park(name, p) { await snapshot(name, p); await dispose(p) }
async function restore(name) {
  const p = await fresh();
  const s = snapshots.get(name);
  if (s?.cookies.length) await browserSend('Storage.setCookies', { browserContextId: p.ctx, cookies: s.cookies });
  if (s && Object.keys(s.local).length) {
    await open(p, '/healthz');
    await p.ev(`for(const [k,v] of Object.entries(${JSON.stringify(s.local)}))localStorage.setItem(k,v)`);
  }
  return p;
}
async function joinFixture(p, link, name) {
  await open(p, '/healthz');
  const token = new URL(link, BASE).pathname.replace(/^\/i\//, '');
  await must(p, 'POST', '/api/join', { token, name, age16: true });
}
async function person(name, link) {
  const p = await fresh();
  await p.size(1440, 900);
  if (link) await joinFixture(p, link, name);
  return p;
}

// ---------------------------------------------------------------------------
// The fixture world (fictional): band A "De Demoband" with Sanne (leider),
// Jules (lid), Noor (lid and server admin), Finn (lid), Vera (invaller),
// Joris (aanhang), Femke (left: oud-lid), Bo (signed out, a join request not
// yet let in: ticket), Wout (joined with a lid invite once "Een tweede lid
// keurt goed" is on, waiting for a second lid: wacht); Daan
// (no band, a crew seat of band A); Puck (a musician without a band); Marit
// (Bemiddelband, mediator); Tom (Koperkapel: another band); Lies (Leegband:
// a new, empty band); Wim (Wegwerpband: the throwaway band for the
// destructive pass).
// ---------------------------------------------------------------------------
async function fixture() {
  admin('set', '-pow-bits', '8');
  const S = await fresh(); await S.size(1440, 900);
  const demo = await seedDemo(S, BASE, NEW_DEMO, BIN, DB, { keep: true });
  for (const [n, p] of Object.entries(demo.pages)) if (p !== S) { bySession.set(p.sessionId, p); await prepare(p); await park(n, p) }
  log('demo ready');
  const ws = 1, id = n => memberId(n, ws);
  const ids = { ...demo.ids, band: (await must(S, 'GET', '/api/me')).workspace.slug, song: demo.ids.zomerregen, set: demo.set, month: demo.month, rehearsal: demo.rehearsal, gig: demo.gig, last: demo.last, recording: demo.recording,
    night: demo.night, channel: demo.channel, jam: demo.jam, share: demo.share, n: 404 };
  // Rule 1 sentinel: a song whose lyric words exist nowhere else, its scat share link and a set with it.
  const sentinel = await must(S, 'POST', '/api/songs', { body: `Title: Walvislied\nArtist: De Demoband\n\n[Couplet]\nC        G\n${LYRIC.join(' ')} onder de brug\nAm       F\n${LYRIC.join(' ')} langs de kade\n\n[Refrein]\nF G C\nZing maar mee, ${LYRIC[0]}\n` });
  ids.sentinelSong = sentinel.id;
  ids.sentinelShare = (await must(S, 'POST', `/api/songs/${sentinel.id}/share`, {})).path;
  const walvisSet = await must(S, 'POST', '/api/setlists', { name: 'Walvisset', date: day(20), place: 'De Haven', items: [{ song: sentinel.id }, { song: ids.song }] });
  // Band A's private chat marker.
  await must(S, 'POST', `/api/convs/${demo.channel}/messages`, { text: `Afspraak voor de zolder: ${PRIVATE[0]}` });
  // Members with their tiers.
  const P = {};
  for (const n of ['Vera', 'Joris', 'Femke']) { P[n] = await person(n, direct(ws)) }
  P.Tom = await person('Tom', NEW_KOPER);
  P.Marit = await person('Marit', NEW_MED);
  P.Lies = await person('Lies', NEW_LEEG);
  const leeg = (await must(P.Lies, 'GET', '/api/me')).workspace.id;
  P.Lot = await person('Lot', direct(leeg));
  if (OPT.destructive && NEW_WEG) P.Wim = await person('Wim', NEW_WEG);
  sql(`UPDATE accounts SET probation_off=unixepoch()`);
  sql(`UPDATE workspaces SET created_at=created_at-30*86400`);
  await must(S, 'PUT', `/api/members/${id('Vera')}/tier`, { tier: 'invaller' });
  await soft('invaller until', () => must(S, 'PUT', `/api/members/${id('Vera')}/invaller`, { until: day(12), after: 'aanhang' }));
  await must(S, 'PUT', `/api/members/${id('Joris')}/tier`, { tier: 'aanhang' });
  await soft('leerlijst', () => must(S, 'POST', '/api/leerlijsten', { member: +id('Vera'), song: ids.song }));
  await soft('marit card', () => must(P.Marit, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Marit', instruments: ['bas'], region: 'utrecht' }));
  sql(`UPDATE accounts SET mediator_at=unixepoch() WHERE id=${acct('Marit')}`);
  ids.card = (await soft('marit card id', () => must(P.Marit, 'GET', '/api/me/muzikantkaart')))?.card?.id;
  // Femke leaves with a farewell: oud-lid.
  await soft('femke card', () => call(P.Femke, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Femke', instruments: ['gitaar'], region: 'utrecht' }));
  await soft('femke departs', async () => { const dep = await must(P.Femke, 'POST', '/api/departures', {}); await must(S, 'POST', `/api/departures/${dep.id}/finish`, { afscheid: true }) });
  // Puck and Daan: musicians without a band (invited by Jules); Daan holds a crew seat of band A.
  const J = await restore('Jules');
  for (const n of ['Puck', 'Daan']) {
    const inv = await soft('musician invite ' + n, () => must(J, 'POST', '/api/me/uitnodigingen', { note: 'voor ' + n }));
    if (inv) { P[n] = await fresh(); await P[n].size(1440, 900); await open(P[n], '/healthz'); await soft('join ' + n, () => must(P[n], 'POST', '/api/join', { token: inv.token || inv.path.replace(/^\/i\//, ''), name: n, instruments: ['gitaar'], region: 'utrecht', age16: true })) }
  }
  if (P.Daan) await soft('crew seat', async () => {
    const { token, seat } = await must(S, 'POST', '/api/crew/seats', { action: 'invite', role: 'sound' });
    await must(P.Daan, 'POST', '/api/me/crew', { action: 'join', token, name: 'Daan' });
    const s = (await must(S, 'GET', '/api/crew/seats')).seats.find(x => x.id === seat.id);
    await must(S, 'POST', '/api/crew/seats', { action: 'accept', id: s.id, rev: s.rev });
  });
  // Bo asks to join through Jules's band invite, signed out, and nobody lets him in yet (ticket).
  await soft('bo waits', async () => {
    const inv = await must(J, 'POST', '/api/invites', { tier: 'lid' });
    const B = await fresh(); await B.size(1440, 900);
    await B.go(inv.path);
    await B.until(`return !!document.querySelector('#inbA .pri')`, 15000);
    await B.type('#inbName', 'Bo'); await B.age16();
    await B.ev(`document.querySelector('#inbA .pri').click()`);
    await B.until(`return !!localStorage.getItem('akkoord.pending')`, 15000);
    sql(`UPDATE join_requests SET expires_at = unixepoch() + 7200`);
    await B.ev(`const p=JSON.parse(localStorage.getItem('akkoord.pending'));p.expires=Math.floor(Date.now()/1000)+7200;localStorage.setItem('akkoord.pending',JSON.stringify(p))`);
    P.Bo = B;
  });
  // Wout: the band turns "Een tweede lid keurt goed" on; Jules invites him as lid and
  // lets his request in himself, so a second lid still has to approve (wacht).
  await soft('wout waits', async () => {
    await must(S, 'PATCH', '/api/band', { second_lid: true });
    const inv = await must(J, 'POST', '/api/invites', { tier: 'lid' });
    const W = await fresh(); await W.size(1440, 900);
    await W.go(inv.path);
    await W.until(`return !!document.querySelector('#inbA .pri')`, 15000);
    await W.type('#inbName', 'Wout'); await W.age16();
    await W.ev(`document.querySelector('#inbA .pri').click()`);
    await W.until(`return !!localStorage.getItem('akkoord.pending')`, 15000);
    const req = (await must(J, 'GET', '/api/requests')).find(r => r.name === 'Wout');
    await must(J, 'POST', `/api/requests/${req.id}`, { approve: true });
    const tier = await W.until(`const r=await fetch('/api/me');return r.ok&&(await r.json()).tier`, 20000);
    if (tier !== 'wacht') throw Error('Wout is ' + tier + ', not wacht');
    P.Wout = W;
  });
  // Noor runs the server; a plein and a topic; Jules's calendar feed.
  admin('grant', '-account', acct('Noor'));
  const N = await restore('Noor');
  const pl = await soft('plein', () => must(N, 'POST', '/api/admin/pleinen', { title: 'Utrecht', kind: 'onderwerp', moderator: +id('Finn') }));
  if (pl) { ids.plein = pl.id; ids.topic = (await soft('topic', () => must(N, 'POST', `/api/pleinen/${pl.id}/topics`, { title: 'Snaren voor de bas', text: 'Welke snaren klinken warm?', region: 'utrecht' })))?.id }
  // Integrations on: the fake video connector, connected by the admin.
  await soft('frameworks connect', () => must(N, 'POST', '/api/admin/frameworks', { action: 'connect', endpoint: 'https://frameworks.test/graphql', token: 'valid-token-test', rev: 0, confirm: true }));
  ids.cal = (await soft('calendar feed', () => must(J, 'POST', '/api/me/agenda/feed', {})))?.path;
  // The public face: band page, a public post, a public gig, a release and its secret link.
  await soft('band page', () => must(S, 'PUT', '/api/band/page', { public: { on: true, bio: true, takes: true, gigs: true } }));
  ids.slug = (await call(S, 'GET', '/api/band/page')).j?.page?.public?.slug || '';
  ids.post = (await soft('public post', () => must(S, 'POST', '/api/band/posts', { body: 'Zaterdag spelen we in de Kade. Kom langs!', audience: 'public', as_band: true })))?.id;
  await soft('public gig', async () => { await call(S, 'PUT', `/api/band/page/gigs/${demo.gig}`, { shared: true, public: true }); await call(S, 'PUT', `/api/scene/events/${demo.gig}`, { visibility: 'public', kind: 'gig', region: 'utrecht', blurb: 'Live aan de kade.' }) });
  const take = ((await call(S, 'GET', '/api/recordings')).j ?? []).find(r => r.take && r.song === demo.ids.lantaarn);
  if (take) {
    const rel = await soft('release', () => must(S, 'POST', '/api/band/releases', { recording: take.id, audience: 'public', own_work: true, rights: true, title: 'Lantaarn' }));
    ids.release = rel?.id;
    if (rel) ids.secret = (await soft('secret link', () => must(S, 'POST', '/api/band/releases/secret-links/' + rel.id, {})))?.path;
  }
  const zr = ((await call(S, 'GET', '/api/recordings')).j ?? []).find(r => r.take && r.song === demo.ids.zomerregen);
  if (zr) await soft('aanhang take', () => must(S, 'PUT', `/api/recordings/${zr.id}/aanhang`, { on: true }));
  // The sound engineer's brief (a plan without a login).
  await soft('brief', async () => {
    await must(S, 'PUT', `/api/stageplot?event=${demo.gig}`, { rev: 0, body: { items: [{ k: 'drums', x: 50, y: 20 }], inputs: [{ ch: 1, src: 'Kick', who: 'Jules', mic: 'Beta 52' }] } });
    ids.brief = (await must(S, 'POST', `/api/planner/events/${demo.gig}/briefs`, { plot: true })).path;
  });
  // A Lesbrief of the set with the sentinel song (the teacher's path, as lesbrief.mjs).
  await soft('lesbrief', async () => {
    await S.go('/setlijsten/' + walvisSet.id);
    await S.until(`return document.querySelector('[data-a=options]')`);
    await S.click('[data-a=options]');
    await S.until(`return document.querySelector('[data-a=lesbrief]')`);
    await S.click('[data-a=lesbrief]');
    await S.until(`return document.querySelector('#lbPanel [data-b=make]')`, 8000);
    await S.ev(`const t=document.querySelector('#lbPanel input[name=times]');if(t){t.value='Dinsdag 15:00-16:00';t.dispatchEvent(new Event('input',{bubbles:true}))}`);
    await S.click('#lbPanel [data-b=make]');
    ids.lesbrief = new URL(await S.until(`return document.getElementById('lbUrl')?.value`, 8000)).pathname;
  });
  // Everyone established (no newcomer probation or welcome in the way).
  sql(`UPDATE members SET planner_seen_at=coalesce(planner_seen_at, created_at*1000), created_at=created_at-30*86400`);
  sql(`UPDATE accounts SET created_at=created_at-30*86400`);
  // Park everyone. Leider: Sanne; empty data: Lies.
  await park('Sanne', S); await park('Jules', J); await park('Noor', N);
  for (const [n, p] of Object.entries(P)) await park(n, p);
  const who = { admin: 'Noor', leider: 'Sanne', lid: 'Jules', invaller: 'Vera', aanhang: 'Joris', crew: 'Daan', wacht: 'Wout', ticket: 'Bo', oudlid: 'Femke', bandless: 'Puck',
    signedout: null, public: null, mediator: 'Marit', crossband: 'Tom' };
  for (const [r, n] of Object.entries(who)) if (n && !snapshots.has(n)) { log(`fixture note: no ${n} for ${r}; role skipped`); who[r] = undefined }
  return { ids, who };
}

// ---------------------------------------------------------------------------
// Findings.
// ---------------------------------------------------------------------------
const CAT = catalogues('.');
const FINDINGS = OUT + '/findings.jsonl', PROGRESS = OUT + '/progress.jsonl';
const done = new Set();
if (OPT.resume && existsSync(OPT.resume)) {
  for (const l of readFileSync(OPT.resume, 'utf8').split('\n')) if (l.trim()) { try { const o = JSON.parse(l); if (o.state) done.add(o.state) } catch { /* partial line */ } }
  log(`resume: ${done.size} states already done`);
}
const card = new Map(); // surface id -> scorecard row
const counts = { states: 0, findings: 0, actionsFound: 0, actionsDone: 0, skipped: 0, byType: {}, bySev: {} };
function score(sid) {
  if (!card.has(sid)) card.set(sid, { roles: new Set(), reached: new Set(), states: 0, green: 0, actionsFound: 0, actionsDone: 0, types: {}, sev: {} });
  return card.get(sid);
}
function report(f) {
  const sev = f.severity || severity(f.type, f.config);
  const row = { ...f, severity: sev };
  appendFileSync(FINDINGS, JSON.stringify(row) + '\n');
  counts.findings++; counts.byType[f.type] = (counts.byType[f.type] || 0) + 1; counts.bySev[sev] = (counts.bySev[sev] || 0) + 1;
  const sc = score(f.surface); sc.types[f.type] = (sc.types[f.type] || 0) + 1; sc.sev[sev] = (sc.sev[sev] || 0) + 1;
  return sev;
}
// Did the role land where the surface is? The view, and the requested path (a band path may gain /b/{slug}).
const bare = p => (p || '').replace(/^\/b\/[a-z0-9-]+(?=\/|$)/, '') || '/';
// A surface with a `mark` is judged by that element (a strip over whatever page), `redirect` by its view alone.
const judged = surface => !!(surface.view || surface.mark);
const reached = (surface, path, probe) => !!probe && (surface.mark ? !!probe.mark : new RegExp(`^(${surface.view})$`).test(probe.view) && (surface.redirect || bare(probe.path).split('?')[0].replace(/\/$/, '') === path.split('?')[0].replace(/\/$/, '')));
// Turn one state's probe and events into findings. Returns the worst severity.
function judge(ctx, probe, events) {
  const { role, surface, path, config, shot } = ctx;
  const base = { role, surface: surface.id, path, landed: probe?.path, config, shot };
  const out = [];
  const add = (type, detail, extra = {}) => out.push({ ...base, type, detail, ...extra });
  const offline = config.net === 'offline';
  const once = new Map();
  let answered = false; // a server page with an expected status (404 while its feature is off) gave it
  for (const e of events) { const k = e.kind + '|' + (e.text || e.url || '') + '|' + (e.status || ''); if (once.has(k)) once.get(k).n++; else once.set(k, { ...e, n: 1 }) }
  for (const e of once.values()) {
    if (e.kind === 'failing-injected') continue;
    if (offline && (e.kind === 'request-failed' || e.kind === 'console-error')) continue;
    if (config.prof === 'failing' && e.url && INTEGRATION.test(new URL(e.url, BASE).pathname)) continue;
    if (e.kind === 'console-error' && /Failed to load resource/.test(e.text)) continue; // the network event has it
    // A refusal of the page itself to a role it is not for, or 401 to someone signed out, is the gate working.
    if (e.kind === 'http-4xx' && e.url) {
      const u = new URL(e.url, BASE).pathname;
      if (surface.status && u === path.split('?')[0] && e.status === surface.status) { answered = true; continue }
      if ((u === path.split('?')[0] && surface.allow && !surface.allow.has(role)) || (e.status === 401 && ['signedout', 'public', 'ticket'].includes(role))) { add('refused', `${e.method || 'GET'} ${u} ${e.status}`); continue }
    }
    add(e.kind, e.text || `${e.method || ''} ${e.url ? new URL(e.url, BASE).pathname : ''} ${e.status || e.err || ''}`.trim(), e.n > 1 ? { count: e.n } : {});
  }
  if (!probe) { add('render-blank', 'no probe result (navigation or evaluation failed)'); return out }
  if (surface.status && !answered && !offline) add('access-unexpected', `${path} should answer ${surface.status} for ${role}, but did not`);
  if (probe.view === 'vGone' && !/^gone(\/|$)/.test(surface.id) && !(surface.own && !BAND_A.has(role))) add('dead-link', `${path} opens the page-not-found view`, { from: ctx.from });
  if (judged(surface) && !offline) {
    const want = reached(surface, path, probe);
    if (want && !surface.allow.has(role) && !surface.own) add('access-unexpected', `${role} lands on ${probe.view} at ${probe.path}`);
    if (!want && surface.allow.has(role) && probe.view !== 'vGone') add('access-missing', `${role} expected ${surface.view || surface.mark}, got ${probe.view || 'no view'} at ${probe.path}`);
  }
  if (!probe.bodyText && !surface.status) add(offline ? 'offline-blank' : 'render-blank', `no visible text at ${probe.path} (view ${probe.view || '-'})`);
  for (const m of probe.markers) {
    if (LYRIC.includes(m) && !LYRIC_READERS.has(role)) add('lyric-leak', `rule 1: "${m}" in the page for ${role}`);
    if (PRIVATE.includes(m) && !BAND_A.has(role)) add('private-leak', `band A's chat marker "${m}" in the page for ${role}`, role === 'aanhang' ? { severity: 'high', note: 'aanhang: check whether this message kind is meant for the aanhang' } : {});
  }
  if (probe.docOverflow) add('overflow', `page scrolls sideways by ${probe.docOverflow}px`, { samples: probe.overflow });
  else if (probe.overflow.length) add('overflow', `${probe.overflow.length} element(s) past the right edge`, { samples: probe.overflow });
  if (probe.contrast.length) add('contrast', `${probe.contrast.length} text element(s) below AA of ${probe.contrastChecked}`, { samples: probe.contrast });
  const keys = probe.texts.filter(t => CAT.keys.has(t));
  if (keys.length) add('raw-key', keys.slice(0, 6).join(' | '), { count: keys.length });
  if (config.lang !== 'nl') {
    const dutch = probe.texts.filter(t => CAT.dutchIn[config.lang].has(t));
    if (dutch.length) add('dutch-untranslated', dutch.slice(0, 6).join(' | '), { count: dutch.length, keys: dutch.slice(0, 6).map(t => CAT.dutchIn[config.lang].get(t)) });
  } else {
    const en = probe.texts.filter(t => CAT.englishInNl.has(t));
    if (en.length) add('english-in-nl', en.slice(0, 6).join(' | '), { count: en.length, keys: en.slice(0, 6).map(t => CAT.englishInNl.get(t)) });
  }
  if (probe.lang && probe.lang !== config.lang && probe.view) add('lang-mismatch', `<html lang=${probe.lang}> for ${config.lang}`);
  if (probe.iso.length) add('iso-date', probe.iso.slice(0, 4).join(' | '));
  if (probe.empty.length) add('empty-state', 'list without items or message: ' + probe.empty.join('; '));
  if ((config.w === 390 || config.w === 768) && probe.taps) add('tap-target', `${probe.taps} target(s) below 44x44`, { samples: probe.tapSamples });
  return out;
}

// ---------------------------------------------------------------------------
// Visiting one state.
// ---------------------------------------------------------------------------
let stateCount = 0, stop = false;
async function configure(p, c) {
  await p.size(c.w, HEIGHT[c.w]);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: c.theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  p.ua ??= await p.ev('return navigator.userAgent').catch(() => 'Mozilla/5.0');
  await p.send('Emulation.setUserAgentOverride', { userAgent: p.ua, acceptLanguage: c.lang });
  p.failing = c.prof === 'failing';
}
async function visit(p, role, surface, path, config, extra = {}) {
  const state = `${role}|${surface.id}|${path}|${cfgKey(config)}`;
  if (done.has(state)) return null;
  if (stop || (OPT.limit && stateCount >= OPT.limit) || Date.now() > OPT.deadline) { stop = true; return null }
  stateCount++;
  const sc = score(surface.id); sc.roles.add(role); sc.states++;
  await configure(p, config);
  p.events = [];
  let probe = null, note = '';
  try {
    if (surface.file) {
      // A file (the calendar feed): fetched without cookies, as a calendar app would.
      const res = await fetch(BASE + path); const t = (await res.text()).toLowerCase();
      const r = { status: res.status, len: t.length, markers: [...LYRIC, ...PRIVATE].filter(m => t.includes(m.toLowerCase())) };
      probe = { view: '', path, texts: [], iso: [], empty: [], overflow: [], contrast: [], contrastChecked: 0, taps: 0, tapSamples: [], links: [], external: [], markers: r.markers, bodyText: r.len, docOverflow: 0 };
      if (r.status >= 400) p.events.push({ kind: r.status >= 500 ? 'http-5xx' : 'http-4xx', url: path, status: r.status });
    } else {
      if (config.net === 'offline') {
        await open(p, path); await settle(p, 1500);
        await p.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        p.events = [];
        await open(p, path, 6000);
      } else if (!(await open(p, path))) note = 'navigation timed out';
      await settle(p);
      probe = await p.ev(PROBE).catch(e => { note = 'probe: ' + e.message.slice(0, 120); return null });
      if (probe && surface.mark) probe.mark = await p.ev(`return !!document.querySelector(${JSON.stringify(surface.mark)})`).catch(() => false);
    }
  } finally {
    if (config.net === 'offline') await p.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
  }
  let shot;
  if (OPT.shots && !surface.file) {
    shot = `shots/${role}/${surface.id.replace(/[^a-zA-Z0-9]+/g, '_')}__${cfgKey(config)}.jpg`;
    try { const r = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 40 }); mkdirSync(`${OUT}/shots/${role}`, { recursive: true }); writeFileSync(`${OUT}/${shot}`, Buffer.from(r.data, 'base64')) } catch { shot = undefined }
  }
  const fs = judge({ role, surface, path, config, shot, from: extra.from }, probe, p.events);
  // Not ready within the wait but drawn after all: slow, not blank (the runner shares three CPUs between three roles).
  if (note) fs.push({ role, surface: surface.id, path, config, type: note.startsWith('navigation') && probe?.view && probe.bodyText ? 'slow-ready' : 'render-blank', detail: note, shot });
  let worst = 9;
  for (const f of fs) worst = Math.min(worst, RANK[report(f)]);
  if (worst > RANK.medium) sc.green++;
  if (probe && judged(surface) && reached(surface, path, probe)) sc.reached.add(role);
  counts.states++;
  appendFileSync(PROGRESS, JSON.stringify({ state, findings: fs.length, view: probe?.view, landed: probe?.path }) + '\n');
  check(true, `${role} ${surface.id} ${cfgKey(config)}: ${probe?.view || (surface.file ? 'file' : '-')} ${fs.length} finding(s)`);
  return { probe, state };
}

// Safe actions on the state just visited (base configurations only).
const BADWORDS = DESTRUCTIVE;
async function activate(p, role, surface, path, config) {
  if (!OPT.actions || stop) return;
  const list = await p.ev(`const PATTERN=${JSON.stringify(BADWORDS)};` + ACTIONS).catch(() => []);
  const sc = score(surface.id);
  const todo = list.filter(a => !a.skip);
  sc.actionsFound += todo.length; counts.actionsFound += todo.length;
  p.block = true;
  try {
    for (const a of todo.slice(0, OPT.actions)) {
      if (Date.now() > OPT.deadline) break;
      p.events = []; p.blocked = [];
      const press = i => p.ev(`const e=document.querySelector('[data-audit-act="${i}"]');if(!e||!e.isConnected)return false;e.scrollIntoView({block:'center'});e.click();return true`).catch(() => false);
      let clicked = await press(a.i);
      if (!clicked) { // the page drew again since the list was made: find the same control by its label
        const again = await p.ev(`const PATTERN=${JSON.stringify(BADWORDS)};` + ACTIONS).catch(() => []);
        const same = again.find(x => !x.skip && x.label === a.label && x.kind === a.kind);
        if (same) clicked = await press(same.i);
      }
      if (!clicked) continue;
      sc.actionsDone++; counts.actionsDone++;
      await sleep(250); await settle(p, 1200);
      const after = await p.ev(`const d=document.querySelector('dialog[open],.pop,[role=menu]');return {path:location.pathname+location.search,dialog:d?(d.id||d.className||d.tagName):'',
        over:d?d.scrollWidth>d.clientWidth+1||d.getBoundingClientRect().right>innerWidth+1:false,doc:document.scrollingElement.scrollWidth>innerWidth+1}`).catch(() => null);
      const base = { role, surface: surface.id, path, config, action: a.label, kind: a.kind };
      if (p.blocked.length) report({ ...base, type: 'action-mutates', detail: [...new Set(p.blocked)].join(', ') });
      else for (const e of p.events) if (/exception|console-error|http-5xx/.test(e.kind)) report({ ...base, type: e.kind === 'exception' ? 'exception' : e.kind === 'http-5xx' ? 'http-5xx' : 'action-error', detail: e.text || `${e.url} ${e.status || ''}` });
      if (after?.over || after?.doc) report({ ...base, type: 'action-overflow', detail: after.dialog ? `opened ${after.dialog} overflows` : 'page overflows after the action' });
      // Close what opened; go back when the action navigated.
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
      await p.ev(`document.querySelectorAll('dialog[open]').forEach(d=>d.close())`).catch(() => {});
      if (after && after.path !== path) { await open(p, path); await settle(p, 1500) }
    }
  } finally { p.block = false }
}

// Keyboard: Tab through the page, count how much of it the focus reaches and whether a ring shows.
async function keyboard(p, role, surface, path, config, focusable) {
  if (!focusable) return;
  await p.ev(`document.activeElement?.blur();window.scrollTo(0,0)`).catch(() => {});
  const seen = new Set(); let ring = 0, inView = 0, repeat = '';
  const max = Math.min(60, focusable + 10);
  for (let i = 0; i < max; i++) {
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    const f = await p.ev(`const e=document.activeElement;if(!e||e===document.body)return null;if(!e.dataset.auditKey)e.dataset.auditKey=String(Math.random()).slice(2,9);
      const s=getComputedStyle(e);const v=document.querySelector('.view.active');
      const t=(e.getAttribute('aria-label')||e.innerText||e.id||e.tagName).replace(/\s+/g,' ').trim().slice(0,40);
      return {k:e.dataset.auditKey,t:e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+' "'+t+'"',inView:!v||v.contains(e),ring:(s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>0)||s.boxShadow!=='none'}`).catch(() => null);
    if (!f) continue;
    if (seen.has(f.k)) { repeat = f.t; break }
    seen.add(f.k); if (f.inView) { inView++; if (f.ring) ring++ }
  }
  const base = { role, surface: surface.id, path, config };
  if (inView && ring === 0) report({ ...base, type: 'no-focus-ring', detail: `none of ${inView} focused elements in the view shows a focus ring` });
  if (seen.size >= max - 1) return; // focus kept moving: more stops than the sample
  const missed = focusable - inView;
  if (missed > 2 && missed / focusable > 0.25) report({ ...base, type: 'keyboard-unreached', detail: `Tab reached ${inView} of ${focusable} focusable elements in the view (${seen.size} stops in all) before focus came back to ${repeat || 'the start'}` });
}

// ---------------------------------------------------------------------------
// The plan: role × surface pairs, configurations per pair.
// ---------------------------------------------------------------------------
const ROWS = pairwiseRows();
const surfacesFor = role => SURFACES.filter(s => {
  if (OPT.surfaces && !OPT.surfaces.test(s.id)) return false;
  if (s.only && !s.only.includes(role)) return false;
  // public: the token and share links only; signed out: everything else; signed-in
  // roles outside band A: the share links too (never the calendar file).
  if (role === 'public') return !!s.token;
  if (s.token) return role !== 'signedout' && role !== 'ticket' && !s.file && !LYRIC_READERS.has(role);
  return true;
});
function configsFor(pairIndex, surface) {
  const cs = [BASE_WIDE, BASE_PHONE];
  if (surface.file) return [BASE_WIDE];
  if (OPT.rows === 'all') cs.push(...ROWS);
  else if (OPT.rows.startsWith('rotate')) {
    const k = Math.max(1, Math.min(16, +(OPT.rows.split(':')[1] || 1)));
    for (let j = 0; j < k; j++) cs.push(ROWS[(pairIndex * k + j) % ROWS.length]);
  }
  return cs;
}

let pairIndex = 0;
// A surface the role does not reach (redirected or refused at the wide base) gets no further configurations.
const unreached = new Map(); // role -> Set(surface id)
async function crawlRole(role, who, ids) {
  const name = who[role];
  if (name === undefined && !['signedout', 'public'].includes(role)) return;
  const list = surfacesFor(role);
  const units = [];
  for (const s of list) {
    const i = pairIndex++;
    if (i % OPT.shard[1] !== OPT.shard[0]) continue;
    const path = fill(s.path, ids);
    if (!path) { score(s.id).skipped = (score(s.id).skipped || 0) + 1; counts.skipped++; continue }
    for (const c of configsFor(i, s)) units.push({ s, path, c });
  }
  // One profile at a time across all roles (see phases below).
  return units;
}

async function runUnits(role, name, emptyName, units, phase) {
  let p = name ? await restore(name) : await fresh();
  let pe = null; // Lies (empty band) for data=empty rows of band roles
  const seenPatterns = new Set(), discovered = [];
  try {
    for (let u of units) {
      if (stop) break;
      if (u.c.prof !== phase) continue;
      const gone = unreached.get(role) ?? unreached.set(role, new Set()).get(role);
      if (gone.has(u.s.id)) { score(u.s.id).notReached = (score(u.s.id).notReached || 0) + 1; continue }
      if (phase === 'on' && Date.now() > OPT.deadline - 10 * 60000) break; // leave time for the other profiles
      let page = p;
      // Empty data: the leider and lid of a new band with nothing in it (not for band A's ids);
      // for other roles the data factor does not apply.
      if (u.c.data === 'empty') {
        if (emptyName && !u.s.own) { pe ??= await restore(emptyName); page = pe }
        else u = { ...u, c: { ...u.c, data: 'n/a' } };
      }
      const r = await visit(page, role, u.s, u.path, u.c).catch(e => { check(false, `crawler ${role} ${u.s.id}: ${e.message.slice(0, 200)}`); log('visit error', role, u.s.id, e.stack); return null });
      if (!r?.probe) continue;
      if (u.c.base && u.c.w === 1440 && judged(u.s) && !reached(u.s, u.path, r.probe)) gone.add(u.s.id);
      if (u.c.base && page === p) {
        if (u.c.w === 1440) {
          for (const l of r.probe.links) {
            const pat = l.replace(/\d+/g, '#').replace(/\?.*/, '');
            if (!seenPatterns.has(pat)) { seenPatterns.add(pat); discovered.push({ path: l, from: u.s.id }) }
          }
          for (const h of r.probe.external) report({ role, surface: u.s.id, path: u.path, config: u.c, type: 'external-host', detail: h });
          await keyboard(p, role, u.s, u.path, u.c, r.probe.focusable).catch(() => {});
        }
        await activate(p, role, u.s, u.path, u.c).catch(e => log('actions', role, u.s.id, e.message.slice(0, 120)));
      }
    }
    // Discovered same-origin paths whose shape no surface covers: once, at the wide base.
    if (phase === 'on' && OPT.discover) {
      const known = new Set(units.map(u => u.path.replace(/\d+/g, '#').replace(/\?.*/, '')));
      let n = 0;
      for (const d of discovered) {
        if (stop || n >= OPT.discover) break;
        const pat = d.path.replace(/\d+/g, '#').replace(/\?.*/, '');
        if (known.has(pat) || /^\/(api|healthz|fonts|assets|static|brand|sw\.js|i\/|d\/)/.test(d.path) || /\.(js|css|png|jpg|svg|webp|ics|json|woff2?|xml|rss|mp3|mp4|wav|pdf)$/.test(d.path.replace(/\?.*/, ''))) continue;
        known.add(pat); n++;
        const s = { id: 'discovered:' + pat, path: d.path, view: null, allow: new Set() };
        await visit(p, role, s, d.path, BASE_WIDE, { from: d.from }).catch(e => check(false, `crawler ${role} ${d.path}: ${e.message.slice(0, 200)}`));
      }
    }
  } finally {
    if (name) await snapshot(name, p).catch(() => {});
    if (emptyName && pe) await snapshot(emptyName, pe).catch(() => {});
    await dispose(p); if (pe) await dispose(pe);
  }
}

// Integration profile phases: the server-wide switches change between phases only.
function profile(phase) {
  for (const k of ['frameworks', 'mail', 'push']) { try { admin('set', k, phase === 'off' ? 'off' : 'on') } catch (e) { log('profile note:', k, e.message.slice(0, 80)) } }
}

async function destructivePass(ids) {
  if (!snapshots.has('Wim')) return log('destructive pass: no throwaway band');
  const p = await restore('Wim');
  p.acceptDialogs = true;
  const BAD = new RegExp(DESTRUCTIVE, 'i');
  for (const s of SURFACES.filter(s => s.view && !s.own && /^(band|liedjes|setlijsten|planner|agenda|oefenen|opnames|overleg|ik)/.test(s.id))) {
    if (Date.now() > OPT.deadline) break;
    const path = fill(s.path, ids); if (!path) continue;
    await configure(p, BASE_WIDE); await open(p, path); await settle(p);
    const list = await p.ev(`const PATTERN='$^';` + ACTIONS).catch(() => []);
    for (const a of list.filter(a => !a.skip && BAD.test(a.label)).slice(0, 4)) {
      p.events = [];
      await p.ev(`document.querySelector('[data-audit-act="${a.i}"]')?.click()`).catch(() => {});
      await sleep(300); await settle(p, 1500);
      await p.ev(`const d=document.querySelector('dialog[open]');const b=d&&[...d.querySelectorAll('button')].find(b=>/pri|danger|ok/.test(b.className)||b.value==='ok');b?.click()`).catch(() => {});
      await sleep(300); await settle(p, 1500);
      for (const e of p.events) if (/exception|http-5xx/.test(e.kind)) report({ role: 'leider@wegwerp', surface: s.id, path, config: BASE_WIDE, action: a.label, destructive: true, type: e.kind === 'exception' ? 'exception' : 'http-5xx', detail: e.text || `${e.url} ${e.status}` });
      report({ role: 'leider@wegwerp', surface: s.id, path, config: BASE_WIDE, action: a.label, destructive: true, type: 'destructive-run', detail: `${p.events.length} event(s)` });
      await open(p, path); await settle(p, 1200);
    }
  }
  await dispose(p);
}

function writeScorecard() {
  const types = [...new Set([...card.values()].flatMap(r => Object.keys(r.types)))].sort();
  const sevs = ['blocker', 'high', 'medium', 'low', 'polish', 'info'];
  const lines = [['surface', 'roles_visited', 'roles_reached', 'states', 'states_green', 'actions_found', 'actions_activated', 'skipped_no_fixture', 'skipped_not_reached', ...sevs, ...types].join('\t')];
  for (const [id, r] of [...card.entries()].sort()) lines.push([id, [...r.roles].join(','), [...r.reached].join(','), r.states, r.green, r.actionsFound, r.actionsDone, r.skipped || 0, r.notReached || 0,
    ...sevs.map(s => r.sev[s] || 0), ...types.map(t => r.types[t] || 0)].join('\t'));
  writeFileSync(OUT + '/scorecard.tsv', lines.join('\n') + '\n');
  writeFileSync(OUT + '/summary.json', JSON.stringify({ ...counts, seconds: Math.round((Date.now() - started) / 1000), stoppedEarly: stop, options: { ...OPT, surfaces: String(OPT.surfaces), deadline: undefined }, rows: ROWS, missingPairs: missingPairs(ROWS) }, null, 1));
}

// ---------------------------------------------------------------------------
const watchdog = setInterval(() => { if (Date.now() > OPT.deadline + 5 * 60000) { log('watchdog: past deadline'); writeScorecard(); process.exit(1) } }, 10000);
try {
  check(missingPairs(ROWS).length === 0, `pairwise rows cover every pair of levels (${ROWS.length} rows)`);
  const { ids, who } = await fixture();
  writeFileSync(OUT + '/fixture.json', JSON.stringify({ ids, who }, null, 1));
  log('fixture ready', JSON.stringify(ids).slice(0, 400));
  const roles = (OPT.roles.length ? OPT.roles : ROLES).filter(r => ROLES.includes(r));
  const plan = [];
  for (const r of roles) { const units = await crawlRole(r, who, ids); if (units?.length) plan.push({ r, units }) }
  log(`plan: ${plan.length} roles, ${plan.reduce((n, x) => n + x.units.length, 0)} states before discovery`);
  for (const phase of ['on', 'off', 'failing']) {
    if (stop) break;
    profile(phase);
    const queue = plan.filter(x => x.units.some(u => u.c.prof === phase));
    const work = async () => {
      for (let x; (x = queue.shift());) {
        const empty = { leider: 'Lies', lid: 'Lot' }[x.r] || null;
        await runUnits(x.r, who[x.r], empty, x.units, phase).catch(e => check(false, `crawler role ${x.r} ${phase}: ${e.message.slice(0, 200)}`));
        log(`${phase}: ${x.r} done, ${counts.states} states, ${counts.findings} findings`);
        writeScorecard();
        errors.length = 0;
      }
    };
    await Promise.all(Array.from({ length: OPT.conc }, work));
  }
  profile('on');
  if (OPT.destructive) await destructivePass(ids);
  writeScorecard();
  log(`done: ${counts.states} states, ${counts.actionsDone}/${counts.actionsFound} actions, ${counts.findings} findings`, JSON.stringify(counts.bySev));
  check(counts.states > 0, 'the crawler measured states');
} catch (e) {
  check(false, 'crawler: ' + (e.stack || e.message).slice(0, 600));
  log('FATAL', e.stack || e.message);
  try { writeScorecard() } catch { /* nothing to write */ }
}
clearInterval(watchdog);
errors.length = 0;
close();
