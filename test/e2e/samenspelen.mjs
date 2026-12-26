// Browser test of "Nog eens spelen?" (DESIGN §7.0.3, UX §4n). De
// Wolven hosted an open jam yesterday; Sanne (Koperkapel), Piet (Uilen) and
// Anna (Vossen) played. Today each sees the others on the jam's page with a
// private tick, and the bell has one prompt. Sanne ticks Piet: Piet sees
// nothing of it (page, API, bell). Piet ticks back: both get "Jullie willen
// allebei nog eens spelen", the card shows it, and "Speelde al met je"
// shows next to each other in Wie komt er and the Muzikantkaart list. Sanne
// gets in touch without a request step: she picks "Alleen wij tweeën" (the
// default) and a 1-on-1 opens with her message, under Gesprekken for both. Piet hides the hint for himself only. A tick is withdrawn freely.
// SHOTS=<dir>: screenshots of the card, the mutual notice and the hint at
// 1440 and 390 wide.
// usage: node test/e2e/samenspelen.mjs <baseURL> <newWolven> <newKoperkapel> <newUilen> <newVossen> <bin> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, NEW_U, NEW_V, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const page = () => newPage(BASE);
const W = 'de-wolven', K = 'koperkapel', U = 'uilen', V = 'vossen';
const SHOTS = process.env.SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const YESTERDAY = iso(new Date(Date.now() - 864e5));
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
const row = name => `[...document.querySelectorAll('#scSamen .smrow')].find(r=>r.querySelector('.smwho b')?.textContent===${JSON.stringify(name)})`;
// Click a button of a person's row once it is there (the card may redraw).
const press = (p, name, sm) => p.until(`const b=${row(name)}?.querySelector('[data-sm=${sm}]');if(!b)return false;b.click();return true`);
const shot = async (p, w, h, file) => { if (!SHOTS) return; await p.size(w, h); await new Promise(r => setTimeout(r, 250)); await p.shot(`${SHOTS}/${file}`) };

try {
  const L = await page(), S = await page(), P = await page(), A = await page();
  for (const p of [L, S, P, A]) await visible(p);
  await L.join(NEW_W, 'Lars');
  await S.join(NEW_K, 'Sanne');
  await P.join(NEW_U, 'Piet');
  await A.join(NEW_V, 'Anna');
  for (const n of ['Sanne', 'Piet', 'Anna']) cli('trust', '-account', acct(n), '-lift-probation');
  const id = async p => (await call(p, 'GET', '/api/me')).j.id;
  const sid = await id(S), pid = await id(P), aid = await id(A);

  // ---------- yesterday's jam (made through the API: jam.mjs covers the forms) ----------
  const ev = (await call(L, 'POST', '/api/planner/events', { day: YESTERDAY, part: 'avond', kind: 'optreden', start: '20:30', state: 'bevestigd' })).j;
  const set = await call(L, 'PUT', `/api/scene/events/${ev.id}`, { visibility: 'hub', kind: 'jam', region: 'utrecht', instruments: { gitaar: 0, bas: 0, zang: 0 } });
  check(set.status === 200, 'setup: an open jam on the scene', set);
  for (const [p, inst] of [[S, 'gitaar'], [P, 'bas'], [A, 'zang']]) {
    const r = await call(p, 'PUT', `/api/scene/events/${ev.id}/rsvp`, { category: 'meespelen', instrument: inst, show_name: true, rules: true });
    check(r.status === 200 && r.j.status === 'going', `setup: ${inst} signed up`, r);
  }
  await call(L, 'POST', `/api/scene/events/${ev.id}/pool`, { title: 'Stormy Monday' });

  // ---------- the day after: the card and one prompt in the bell ----------
  await S.go(`/b/${K}/scene`);
  check(await S.until(`return document.querySelector('#scWait a[href="/scene/${ev.id}"]')?.textContent.includes('Nog eens spelen?')`), 'Voor jou links a participant back to yesterday’s jam');
  await S.click(`#scWait a[href="/scene/${ev.id}"]`);
  check(await S.until(`return !!document.getElementById('scSamen')`), 'Sanne: the card "Nog eens spelen?" on the jam page');
  check(await S.ev(`return document.querySelector('#scSamen h3').textContent.includes('Nog eens spelen?')`), 'card: the question as its title');
  check(await S.ev(`return [...document.querySelectorAll('#scSamen .smwho b')].map(b=>b.textContent).sort().join()`) === 'Anna,Piet', 'card: the people she shared a line-up with');
  check(await S.ev(`return document.querySelector('#scSamen').textContent.includes('Alleen jij ziet je vinkjes')`), 'card: says ticks are private');
  check(await S.ev(`return /Aanvinken kan tot en met/.test(document.querySelector('#scSamen .smfoot')?.textContent||'')`), 'card: says until when');
  check(await S.ev(`return document.querySelector('#scSamen').compareDocumentPosition(document.getElementById('scWho'))===Node.DOCUMENT_POSITION_FOLLOWING`), 'card: above Wie komt er');
  check(await S.ev(`return document.querySelectorAll('#scSamen [data-coffee]').length===2 && !!document.querySelector('#scLineup [data-coffee]') && !document.querySelector('#scLineup [data-coffee][data-with="Sanne"]')`), 'coffee: next to the named co-players on the card and in the jam line-up');
  await S.click('#noticeBtn');
  check(await S.until(`return [...document.querySelectorAll('#inspB .ntl li')].filter(l=>l.textContent.includes('Nog eens spelen?')).length===1`), 'bell: one prompt');
  check(await S.ev(`return [...document.querySelectorAll('#inspB .ntl li')].find(l=>l.textContent.includes('Nog eens spelen?')).textContent.includes('2 muzikanten')`), 'bell: how many people, no names');
  await S.ev(`[...document.querySelectorAll('#inspB .ntl li button')].find(b=>b.textContent.includes('Nog eens spelen?')).click()`);
  check(await S.until(`return location.pathname.endsWith('/scene/${ev.id}')&&!!document.getElementById('scSamen')`), 'bell: the prompt opens the jam page');

  // ---------- a one-sided tick is invisible ----------
  const before = JSON.stringify((await call(P, 'GET', `/api/scene/events/${ev.id}`)).j);
  const pietBell = (await call(P, 'GET', '/api/notices')).j.length;
  await press(S, 'Piet', 'tick');
  check(await S.until(`return ${row('Piet')}.querySelector('[data-sm=tick]').getAttribute('aria-pressed')==='true'`), 'Sanne ticks Piet');
  await new Promise(r => setTimeout(r, 300));
  check(JSON.stringify((await call(P, 'GET', `/api/scene/events/${ev.id}`)).j) === before, "Piet's page (API) is byte for byte the same after Sanne's tick");
  check((await call(P, 'GET', '/api/notices')).j.length === pietBell, 'Piet: no notice from a one-sided tick');
  await P.go(`/b/${U}/scene/${ev.id}`);
  await P.until(`return !!document.getElementById('scSamen')`);
  check(await P.ev(`return ${row('Sanne')}.querySelector('[data-sm=tick]').getAttribute('aria-pressed')==='false'&&!document.querySelector('#scSamen .smboth')`), 'Piet: Sanne unticked, nothing mutual');
  check(!(await P.ev(`return document.body.textContent.includes('Speelde al met je')`)), 'Piet: no hint yet');
  await shot(S, 1440, 1000, 'samen-card-1440.png');
  await shot(S, 390, 844, 'samen-card-390.png');
  await S.size(1280, 900);

  // Withdraw freely: Sanne ticks Anna and takes it back.
  await press(S, 'Anna', 'tick');
  await S.until(`return ${row('Anna')}.querySelector('[data-sm=tick]').getAttribute('aria-pressed')==='true'`);
  await press(S, 'Anna', 'tick');
  check(await S.until(`return ${row('Anna')}.querySelector('[data-sm=tick]').getAttribute('aria-pressed')==='false'`), 'Sanne withdraws her tick of Anna');
  // The page shows the withdrawal at once; reload only once the band's server holds it.
  await S.until(`const j=await (await fetch('/api/b/${K}/scene/events/${ev.id}')).json();const a=(j.samen?.people||[]).find(x=>x.name==='Anna');return !!a&&a.ticked===false`, 8000);
  await S.go(`/b/${K}/scene/${ev.id}`);
  check(await S.until(`return ${row('Anna')}?.querySelector('[data-sm=tick]').getAttribute('aria-pressed')==='false'`), 'withdrawn: stays withdrawn after a reload');

  // ---------- mutual ----------
  await press(P, 'Sanne', 'tick');
  check(await P.until(`return !!${row('Sanne')}?.querySelector('.smboth')`), 'Piet ticks back: "Jullie allebei" on his card');
  check(await P.ev(`return ${row('Sanne')}.querySelector('[data-sm=contact]').textContent.includes('Contact opnemen')`), 'Piet: Contact opnemen');
  check(await S.until(`return !!${row('Piet')}?.querySelector('.smboth')`, 8000), 'Sanne: her card shows it live');
  const sb = (await call(S, 'GET', '/api/scene/events/' + ev.id)).j.samen.people.find(x => x.name === 'Piet');
  check(sb.mutual && (await call(S, 'PUT', `/api/scene/events/${ev.id}/samen/${pid}`, { tick: false })).status === 409, 'a mutual tick cannot be withdrawn');
  check(!(await call(A, 'GET', `/api/scene/events/${ev.id}`)).j.samen.people.some(x => x.ticked || x.mutual), 'Anna: learns nothing');
  await S.click('#noticeBtn');
  check(await S.until(`return [...document.querySelectorAll('#inspB .ntl li')].some(l=>l.textContent.includes('Jullie willen allebei nog eens spelen')&&l.textContent.includes('Piet · Uilen'))`), 'Sanne: "Jullie willen allebei nog eens spelen" in the bell');
  await shot(S, 1440, 900, 'samen-mutual-bell-1440.png');
  await shot(S, 390, 844, 'samen-mutual-bell-390.png');
  await S.size(1280, 900);
  await S.ev(`document.getElementById('inspX').click()`);
  await P.click('#noticeBtn');
  check(await P.until(`return [...document.querySelectorAll('#inspB .ntl li')].some(l=>l.textContent.includes('Jullie willen allebei')&&l.textContent.includes('Sanne · Koperkapel'))`), 'Piet: the same notice, naming Sanne');
  await P.ev(`document.getElementById('inspX').click()`);

  // ---------- Speelde al met je ----------
  await S.go(`/b/${K}/scene/${ev.id}`);
  await S.until(`return !!document.getElementById('scPeople')`);
  const pill = (p, name) => p.ev(`return [...document.querySelectorAll('#scPeople li')].find(l=>l.textContent.startsWith(${JSON.stringify(name)}))?.querySelector('.smhint')?.textContent||''`);
  check(await pill(S, 'Piet') === 'Speelde al met je', 'Wie komt er: "Speelde al met je" next to Piet');
  check(!(await pill(S, 'Anna')), 'Wie komt er: not next to Anna');
  await A.go(`/b/${V}/scene/${ev.id}`);
  await A.until(`return !!document.getElementById('scPeople')`);
  check(!(await A.ev(`return !!document.querySelector('#scPeople .smhint')`)), 'Anna: no hints at all');
  await shot(S, 1440, 1100, 'samen-mutual-card-1440.png');
  await S.size(390, 844);
  await S.ev(`document.getElementById('scSamen').scrollIntoView()`);
  await shot(S, 390, 844, 'samen-mutual-card-390.png');
  await S.ev(`document.getElementById('scWho').scrollIntoView()`);
  await shot(S, 390, 844, 'samen-hint-390.png');
  await S.size(1280, 900);
  for (const [p, n, i] of [[P, 'Piet', 'bas'], [A, 'Anna', 'zang']]) await call(p, 'PUT', '/api/me/muzikantkaart', { on: true, name: n, instruments: [i], region: 'utrecht', genres: ['blues'] });
  await S.go(`/b/${K}/scene/muzikanten`);
  check(await S.until(`return [...document.querySelectorAll('#mkList .mkcard')].some(c=>c.textContent.includes('Piet')&&c.querySelector('.smhint'))`), 'Muzikantkaart list: "Speelde al met je" on Piet\'s card');
  check(!(await S.ev(`return [...document.querySelectorAll('#mkList .mkcard')].find(c=>c.textContent.includes('Anna'))?.querySelector('.smhint')`)), 'Muzikantkaart list: not on Anna\'s');
  await S.ev(`document.getElementById('tMuz').scrollIntoView()`);
  await shot(S, 1440, 900, 'samen-hint-cards-1440.png');
  await S.size(1280, 900);

  // ---------- getting in touch: no request step ----------
  await S.go(`/b/${K}/scene/${ev.id}`);
  await S.until(`return !!${row('Piet')}?.querySelector('[data-sm=contact]')`);
  await press(S, 'Piet', 'contact');
  check(await S.until(`return !!document.querySelector('#smContact textarea')`), 'Contact opnemen: a message form');
  check(await S.ev(`return document.getElementById('inspB').textContent.includes('geen verzoek nodig')`), 'the form says there is no request step');
  check(await S.ev(`return document.querySelector('#smContact .pairpick input:checked')?.value==='pair'&&document.querySelector('#smContact .pairpick').textContent.includes('Met onze bands')`), 'Contact opnemen: the chooser, "Alleen wij tweeën" chosen');
  check(await S.ev(`const label=document.querySelector('#smContact input[value=bands]').closest('label').textContent;return label.includes('Koperkapel') && label.includes('Uilen') && !label.includes('jouw band')`), 'the shared room names both participating bands');
  await shot(S, 1440, 900, 'samen-chooser-1440.png'); await shot(S, 390, 844, 'samen-chooser-390.png'); await S.size(1280, 900);
  await S.ev(`const f=document.getElementById('smContact');f.elements.text.value='Zin in een sessie volgende week?';f.requestSubmit()`);
  check(await S.until(`return /\\/overleg\\/\\d+$/.test(location.pathname)&&document.body.textContent.includes('Zin in een sessie volgende week?')&&!!document.querySelector('.tkdirect')`, 10000), 'Sanne lands in the new 1-on-1 with her message', await S.ev(`return location.pathname+' | '+(document.getElementById('toast')?.textContent||'')+' | '+(document.querySelector('#vTalk .tkmain')?.textContent||'').slice(0,300)`));
  const pc = (await call(P, 'GET', '/api/contact')).j;
  check(!(pc.incoming ?? []).length, 'Piet: no request to accept');
  check(JSON.stringify((await call(P, 'GET', '/api/gesprekken')).j ?? '').includes('Sanne · Koperkapel'), 'Piet: the 1-on-1 is under Privé');
  check(!JSON.stringify((await call(P, 'GET', '/api/spaces')).j ?? '').includes('Koperkapel'), 'Piet: no space between the bands');

  // ---------- hiding the hint: for yourself only ----------
  await P.go(`/b/${U}/scene/${ev.id}`);
  await P.until(`return !!${row('Sanne')}?.querySelector('[data-sm=hide]')`);
  check(await P.until(`return !!document.querySelector('#scPeople .smhint')`), 'Piet: the hint next to Sanne');
  await press(P, 'Sanne', 'hide');
  check(await P.until(`return ${row('Sanne')}?.querySelector('[data-sm=hide]')?.textContent==='Hint tonen'&&!document.querySelector('#scPeople .smhint')`), 'Piet hides the hint: gone for him');
  await S.go(`/b/${K}/scene/${ev.id}`);
  await S.until(`return !!document.getElementById('scPeople')`);
  check(await pill(S, 'Piet') === 'Speelde al met je', 'Sanne still sees it');
  finish();
} catch (e) { finish(e) }
