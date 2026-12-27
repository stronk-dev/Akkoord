// Browser test of the abuse defences (server/abuse.go, Beheer → Bewaken →
// Afgeweerd). A visitor without an account types a disposable address into
// De Wolven's follow form and is told openly to use a permanent address; a
// question with a disposable contact keeps what was typed. Anna, the admin,
// opens Afgeweerd: the counts for 24 hours and 7 days, the current ban (a
// documentation address the test instance starts with) with Opheffen, the
// three switches off by default (each list download answered in memory by
// -fake-abuse-lists, with its fetch time and size), the allow list and the
// hourly mail caps. Allowing the domain lets the visitor follow. Shots at 390
// and 1440, light and dark.
// usage: node test/e2e/afweer.mjs <baseURL> <new Wolven> <bin> <db> <mail dir>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;
const fits = `return document.documentElement.scrollWidth<=innerWidth+1`;
const LINE = 'Gebruik een vast e-mailadres; tijdelijke adressen werken hier niet.';

// A public page is server-rendered: no app boot to wait for.
async function open(P, path) {
  await P.send('Page.bringToFront');
  await P.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  await P.until(`return document.readyState==='complete'`);
}

async function shots(P, name, at, app) {
  if (!SHOTS) return;
  for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
    await P.send('Page.bringToFront');
    await P.size(w, w === 390 ? 844 : 1000);
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    if (app) await P.ev(`document.documentElement.dataset.theme='${theme}'`);
    if (at) await P.ev(`document.querySelector(${JSON.stringify(at)})?.scrollIntoView({block:'start',behavior:'instant'})`);
    await sleep(250);
    check(await P.ev(fits), `${name} fits at ${w} (${theme})`);
    await P.shot(`${SHOTS}/afweer-${name}-${w}-${theme}.png`);
  }
  await P.send('Emulation.setEmulatedMedia', { features: [] });
  if (app) await P.ev(`delete document.documentElement.dataset.theme`);
  await P.size(1280, 900);
}

try {
  const A = await newPage(BASE), V = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.size(1280, 900); await V.size(1280, 900);

  // ----- Anna: admin, mail with following on, a public page with Volgen and Vraag het de band -----
  execFileSync(BIN, ['admin', 'grant', '-account', String((await A.ev(req('GET', '/api/me'))).j.account), '-data', DB]);
  let st = (await A.ev(req('GET', '/api/admin/mail'))).j;
  st = (await A.ev(req('PUT', '/api/admin/mail', { rev: st.rev, host: 'smtp.voorbeeld.nl', port: 587, mode: 'starttls', user: 'akkoord', password: 'e2e-geheim', from: 'akkoord@voorbeeld.nl', from_name: 'Akkoord' }))).j;
  check((await A.ev(req('POST', '/api/admin/mail/test', { to: 'beheer@voorbeeld.nl' }))).j?.ok, 'the test mail goes out');
  st = (await A.ev(req('GET', '/api/admin/mail'))).j;
  check((await A.ev(req('PUT', '/api/admin/mail', { rev: st.rev, fans: true }))).status === 200, 'following by mail is on');
  const pg = await A.ev(req('PUT', '/api/band/page', { public: { on: true, bio: true, ask: true, follow: true } }));
  const slug = pg.j?.public?.slug;
  check(!!slug, 'the band page is public', pg);

  // ----- the visitor: a disposable address on the follow form -----
  await open(V, `/p/${slug}`);
  check(await V.until(`return !!document.getElementById('volgForm')`), 'the band page has the follow form');
  await V.ev(`document.getElementById('volgAddr').value='fan@mailinator.com';document.getElementById('volgForm').requestSubmit()`);
  check(await V.until(`return /volgen=tijdelijk/.test(location.search)&&document.readyState==='complete'&&document.getElementById('volgErr')?.textContent===${JSON.stringify(LINE)}`, 10000),
    'a disposable address is refused openly, in Dutch, before any puzzle', await V.ev(`return location.href+' '+(document.getElementById('volgErr')?.textContent||'')`));
  check(await V.ev(`return document.getElementById('volgErr').getAttribute('role')==='alert'`), 'the refusal is announced');
  check(await V.ev(`return document.getElementById('volgAddr').value==='fan@mailinator.com'&&!location.href.includes('mailinator')`), 'the typed address is kept in the form, never in the address bar');
  await shots(V, 'volgen', '#volgen');

  // ----- Vraag het de band with a disposable contact: refused, the text kept -----
  await open(V, `/p/${slug}#vraag`);
  await sleep(4500); // the form's minimum age
  await V.ev(`const f=document.getElementById('askForm');f.elements.name.value='Kees';f.elements.contact.value='kees@yopmail.com';f.elements.body.value='Spelen jullie op ons feest in mei?';f.requestSubmit()`);
  check(await V.until(`return document.readyState==='complete'&&document.getElementById('askErr')?.textContent===${JSON.stringify(LINE)}&&document.querySelector('#askForm textarea')?.value.includes('feest in mei')&&document.querySelector('#askForm [name=name]').value==='Kees'`, 10000),
    'Vraag het de band refuses a disposable contact and keeps the question');
  await shots(V, 'vraag', '#vraag');

  // ----- Anna: Beheer → Bewaken → Afgeweerd -----
  await A.send('Page.bringToFront');
  await A.go('/beheer?tab=bewaken&view=afgeweerd');
  check(await A.until(`return !!document.getElementById('admAbuse')&&document.querySelector('.admsubs a[aria-current=page]')?.dataset.view==='afgeweerd'`), 'Afgeweerd is a view of Bewaken');
  const counts = await A.until(`const r=document.querySelector('#admAbuseCounts tr[data-layer=disposable]');return r&&[...r.querySelectorAll('td')].map(td=>+td.textContent)`);
  check(counts && counts[0] >= 2 && counts[1] >= 2, 'the disposable refusals are counted for 24 hours and 7 days', counts);
  check(await A.ev(`return !!document.querySelector('#admAbuseBans [data-ban="203.0.113.9"]')&&/Tastte de server af/.test(document.getElementById('admAbuseBans').textContent)`), 'the current ban shows its address and reason');
  check(await A.ev(`return ['disposable_fetch','tor_fetch','mx'].every(n=>!document.querySelector('#admAbuse [name='+n+']').checked)`), 'the three switches are off by default');
  await shots(A, 'beheer', '#admAbuse', true);
  await shots(A, 'beheer-lijsten', '#admAbuseLists', true);

  // The switches: each list is fetched at once and says when and how many.
  await A.click('#admAbuse [name=disposable_fetch]');
  check(await A.until(`const s=document.querySelector('#admAbuse [name=disposable_fetch]');return s?.checked&&/Opgehaald .* domeinen extra/.test(s.closest('.afwswitch').textContent)`), 'the disposable lists are fetched, with time and size');
  await A.click('#admAbuse [name=tor_fetch]');
  check(await A.until(`const s=document.querySelector('#admAbuse [name=tor_fetch]');return s?.checked&&/200 adressen/.test(s.closest('.afwswitch').textContent)`), 'the Tor list is fetched, with time and size');
  await A.click('#admAbuse [name=mx]');
  check(await A.until(`return document.querySelector('#admAbuse [name=mx]')?.checked`), 'the MX check is on');
  const view = (await A.ev(req('GET', '/api/admin/abuse'))).j;
  check(view.disposable.on && view.tor.on && view.mx && view.tor.size === 200, 'the server keeps the switches', view);
  await shots(A, 'beheer-aan', '#admAbuseLists', true);

  // Opheffen.
  await A.click('#admAbuseBans [data-lift="203.0.113.9"]');
  check(await A.until(`return !!document.querySelector('#admAbuseBans [data-bans-none]')`), 'Opheffen lifts the ban');

  // The caps: bounded, saved.
  await A.type('#admAbuse [name=public_hourly]', '30');
  await A.click('#admAbuseCaps button[type=submit]');
  check(await A.until(`return (await (await fetch('/api/admin/abuse')).json()).public_hourly===30`), 'the hourly cap is saved');

  // The allow list: a bad name says so; the domain lets the visitor follow.
  await A.type('#admAbuseAllowList', 'geen domein!');
  await A.click('#admAbuseAllow button[type=submit]');
  check(await A.until(`return !document.querySelector('[data-allow-error]').hidden`), 'a bad domain is explained');
  await A.type('#admAbuseAllowList', 'mailinator.com');
  await A.click('#admAbuseAllow button[type=submit]');
  check(await A.until(`return (await (await fetch('/api/admin/abuse')).json()).allow.join()==='mailinator.com'`), 'the domain is allowed');
  const log = await A.ev(`return (await (await fetch('/api/admin/log')).json())`);
  check(!JSON.stringify(log).includes('203.0.113'), 'the audit log never names an address');

  await open(V, `/p/${slug}`);
  await V.ev(`document.getElementById('volgAddr').value='fan@mailinator.com';document.getElementById('volgForm').requestSubmit()`);
  check(await V.until(`return /volgen=verstuurd/.test(location.search)&&!!document.getElementById('volgSent')`, 30000), 'an allowed domain follows through the gate as usual');
  finish();
} catch (e) { finish(e) }
