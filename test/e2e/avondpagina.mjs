// Browser test of one public page per night (band leader's decision of 22 Dec 2026, P0-40; DESIGN
// §7.0.3): De Wolven's host makes an open jam Openbaar; a musician without an account opens the
// night's link as from a group chat (/uitagenda/{id}): kind, host, day and time, region, text, the
// instruments with a place left, a preview card; never the address, the planner place or note,
// or who comes. Ik wil meespelen opens Erbij vragen with the night attached (its instruments,
// its house rules ticked); the admin sees the night beside the request; once the account is
// made it lands on the night, signed up to play and waiting for the host, who gets a notice.
// The page speaks English to an English browser; a cancelled night says so and takes no
// sign-up; a night that is no longer Openbaar is a 404 pointing to the agenda.
// usage: node test/e2e/avondpagina.mjs <baseURL> <newWolven> <newKoperkapel> <bin> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const page = () => newPage(BASE);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
// From outside any browser session (a link preview bot, a visitor's first request).
const fetchRaw = async (path, headers = {}) => { const r = await fetch(BASE + path, { headers }); return { status: r.status, type: r.headers.get('content-type') ?? '', buf: Buffer.from(await r.arrayBuffer()) } };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = iso(new Date(Date.now() + 4 * 864e5));
// A server page (no app): navigate and wait for the document only.
async function plain(p, path) {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  await p.until(`return document.readyState === 'complete'`);
}
// The width and height of a baseline JPEG (the SOF0/SOF2 marker).
function jpegSize(b) {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m === 0xc0 || m === 0xc2) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

try {
  const L = await page(), S = await page(), V = await page();
  await L.join(NEW_W, 'Lars');
  await S.join(NEW_K, 'Sanne');
  const ids = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1] ?? '0';
  cli('trust', '-account', ids('Lars'), '-lift-probation');
  cli('trust', '-account', ids('Sanne'), '-lift-probation');
  cli('grant', '-account', ids('Lars')); // Lars also runs this server: he admits musicians

  // ---------- the host: an open jam, Openbaar, with instruments and house rules ----------
  const ev = (await call(L, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', state: 'bevestigd', start: '20:30', place: 'Oefenhok Noord', note: 'Geheime notitie' })).j;
  const set = await call(L, 'PUT', `/api/scene/events/${ev.id}`, { visibility: 'hub', kind: 'jam', region: 'utrecht', address: 'Kerkstraat 12', blurb: 'Blues en funk, iedereen welkom.',
    rules: 'Twee nummers per ronde.', instruments: { gitaar: 1, drums: 0, bas: 2 }, public: true, rev: ev.rev, scene_rev: 0 });
  check(set.status === 200, 'host: the jam is Openbaar on the scene', set);
  check((await call(S, 'PUT', `/api/scene/events/${ev.id}/rsvp`, { category: 'meespelen', instrument: 'gitaar', show_name: true, rules: true })).status === 200, 'Sanne takes the one guitar place');
  const path = `/uitagenda/${ev.id}`;
  // The host finds the night's link to share where the night is.
  await L.go(`/b/de-wolven/scene/${ev.id}`);
  check(await L.until(`return document.querySelector('#scIsPublic a')?.getAttribute('href')==='${path}'&&!!document.querySelector('[data-share-night]')`), 'host: Avondlink delen beside "ook openbaar"');

  // ---------- a musician opens the link from a group chat ----------
  await V.size(390, 844);
  await plain(V, path);
  const txt = await V.ev(`return document.getElementById('night')?.innerText ?? ''`);
  check(['Open jam', 'De Wolven', '20:30', 'Regio Utrecht', 'Blues en funk'].every(w => txt.includes(w)), 'night: kind, host, time, region and text', txt);
  check(await V.ev(`return document.getElementById('wanted')?.textContent.includes('Drums')&&document.getElementById('wanted').textContent.includes('Bas')&&!document.getElementById('wanted').textContent.includes('Gitaar')`), 'night: the instruments with a place left (guitar is full)');
  const html = await V.ev(`return document.documentElement.outerHTML`);
  check(!['Kerkstraat', 'Oefenhok', 'Geheime', 'Sanne', 'Koperkapel', 'Twee nummers'].some(w => html.includes(w)), 'never the address, the place, the note, the rules or who comes');
  check(await V.ev(`const m=n=>document.querySelector('meta[property="'+n+'"]')?.content??'';return m('og:title')==='Open jam · De Wolven'&&m('og:description').includes('Drums')&&m('og:image').endsWith('${path}/og.jpg')&&m('og:url').endsWith('${path}')&&document.querySelector('meta[name="twitter:card"]').content==='summary_large_image'`), 'preview: title, description, card and url');
  const card = await fetchRaw(`${path}/og.jpg`);
  const size = jpegSize(card.buf);
  check(card.status === 200 && card.type === 'image/jpeg' && size?.w === 1200 && size?.h === 630, 'preview card: a 1200×630 JPEG', { status: card.status, type: card.type, size });
  check(await V.ev(`const b=document.getElementById('play'),r=b?.getBoundingClientRect();return !!r&&r.width>0&&r.bottom<=innerHeight*1.6&&b.getAttribute('href')==='/aanvragen?muzikant=1&avond=${ev.id}'`), 'Ik wil meespelen: near the top on a phone, to Erbij vragen with the night');
  check(await V.ev(`return document.getElementById('haveAccount')?.getAttribute('href')==='/scene/${ev.id}'&&!!document.getElementById('newAccount')`), 'with an account: sign in on the night; without: what happens explained');
  check(await V.ev(`return document.scrollingElement.scrollWidth<=innerWidth+1`), 'night: no sideways scroll at 390');
  if (SHOTS) {
    await V.shot(`${SHOTS}/avondpagina-390.png`);
    await V.size(1440, 1000); await sleep(200); await V.shot(`${SHOTS}/avondpagina-1440.png`); await V.size(390, 844);
  }
  const en = (await fetchRaw(path, { 'Accept-Language': 'en-GB,en;q=0.9' })).buf.toString();
  check(en.includes('lang="en"') && en.includes('I want to play') && en.includes('Wanted: Drums') && !en.includes('Ik wil meespelen'), 'an English browser gets the page in English');
  // The agenda's card leads to the night's page.
  await plain(V, '/uitagenda');
  check(await V.ev(`return !!document.querySelector('#e${ev.id} a[href="${path}#meespelen"]')&&!!document.querySelector('#e${ev.id} h3 a[href="${path}"]')`), 'uitagenda: the card leads to the night and its Ik wil meespelen');

  // ---------- Ik wil meespelen → Erbij vragen with the night ----------
  await plain(V, path);
  await V.click('#play');
  check(await V.until(`return location.pathname==='/aanvragen'&&!!document.querySelector('#aqNight[data-night="${ev.id}"]')`, 10000), 'Erbij vragen opens with the night attached');
  check(await V.ev(`const n=document.getElementById('aqNight');return n.textContent.includes('Open jam')&&n.textContent.includes('De Wolven')&&document.getElementById('aqRules').textContent.includes('Twee nummers')`), 'the night: label and its house rules');
  check(await V.ev(`const o=[...document.querySelectorAll('#aqNightInst option')].map(o=>o.value).filter(Boolean);return o.includes('drums')&&o.includes('bas')&&!o.includes('gitaar')`), 'the night: pick among the instruments with a place left');
  check(await V.ev(`return document.getElementById('aqRegion').value==='utrecht'`), 'the night: its region preselected');
  await V.type('#aqName', 'Robin');
  await V.ev(`const p=document.querySelector('#aqInst select');p.value='basgitaar';p.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('aqAge').checked=true;document.getElementById('aqNightInst').value='bas'`);
  await V.type('#aqNote', 'Ik speel bas en kom graag naar de jam van De Wolven, ook al ken ik nog niemand hier.');
  await V.click('#aqSend');
  check(await V.until(`return document.getElementById('aqMsg')?.textContent.includes('huisregels')`, 4000), 'without the house rules ticked: asked to tick them');
  if (SHOTS) await V.shot(`${SHOTS}/avondpagina-aanvraag-390.png`);
  await V.ev(`document.getElementById('aqNightRules').checked=true`);
  await V.click('#aqSend');
  const link = await V.until(`return document.getElementById('aqLink')?.href`, 90000);
  check(!!link && await V.ev(`return !!document.getElementById('aqNightSent')?.querySelector('a[href="${path}"]')`), 'sent: the status link, and what happens with the night', link);

  // ---------- the admin sees the night beside the request ----------
  await L.go('/beheer?tab=toelaten&view=aanvragen&category=open');
  check(await L.until(`const c=document.querySelector('#admReqs [data-req-night="${ev.id}"]');return c&&c.textContent.includes('De Wolven')&&c.textContent.includes('Open jam')`, 10000), 'admin: the night beside the request');
  check(!(await call(L, 'GET', '/api/notices')).j?.some(n => n.kind === 'scene-request' && n.event === ev.id), 'host: nothing yet before the account exists');
  await L.click('#admReqs [data-musician]');
  await L.until(`return !!document.querySelector('dialog[open] button[value=ok]')`);
  await L.click('dialog[open] button[value=ok]');
  check(await L.until(`return !document.querySelector('#admReqs [data-musician]')`), 'admin admits the musician');

  // ---------- the account is made: on the night, waiting for the host ----------
  await V.go(new URL(link).pathname + new URL(link).search + new URL(link).hash);
  check(await V.until(`return !!document.getElementById('aqWelcome')&&!!document.querySelector('#aqNightSent a[href="${path}"]')`, 10000), 'status: the welcome form, still with the night');
  await V.click('#aqCreate');
  check(await V.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')==='/scene/${ev.id}'&&!!document.getElementById('scEvent')`, 15000), 'the new account lands on the night', await V.ev(`return location.pathname`));
  const mine = (await call(V, 'GET', `/api/scene/events/${ev.id}`)).j;
  check(mine?.mine?.status === 'pending' && mine.mine.category === 'meespelen' && mine.mine.instrument === 'bas', 'signed up to play bass, waiting for the host', mine?.mine);
  check(await V.until(`return document.getElementById('scEvent').textContent.includes('Wacht op de host')`), 'the night says it waits for the host');
  if (SHOTS) await V.shot(`${SHOTS}/avondpagina-aangemeld-390.png`);
  const told = await L.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='scene-request'&&n.event===${ev.id})`, 8000);
  check(told, 'host: a notice that someone asks to play');

  // ---------- cancelled, then no longer Openbaar ----------
  const cur = (await call(L, 'GET', `/api/scene/events/${ev.id}`)).j;
  check((await call(L, 'PUT', `/api/planner/events/${ev.id}`, { day: DAY, part: 'avond', kind: 'optreden', start: '20:30', state: 'geschrapt', rev: cur.event.rev })).status === 200, 'setup: the host cancels the night');
  await plain(V, path);
  check(await V.ev(`return document.getElementById('state')?.textContent.includes('gaat niet door')&&!document.getElementById('meespelen')`), 'cancelled: says so, no sign-up');
  cli('set', 'public_agenda', 'off');
  const gone = await fetchRaw(path);
  check(gone.status === 404 && gone.buf.toString().includes('href="/uitagenda"'), 'agenda off: the night is a 404 that points to the agenda');
  cli('set', 'public_agenda', 'on');
  finish();
} catch (e) { finish(e) }
