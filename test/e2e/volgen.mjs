// Browser test of following (DESIGN §7.0.5, "Following and telling"). Xander
// (a musician of another band) finds De Wolven in the bandgids (Volgen on the
// row, the name opens the page), taps Volgen on De Wolven's band card and
// chooses "Nieuw van wie je volgt" for e-mail; push has the same kind, off by
// default. De Wolven release two takes on one day: Xander gets one bell
// notice ("2 nieuwe opnames") and one mail with the fixed line, never a title
// or the note; Bas, a member of the band, gets nothing. Niet meer volgen is in
// the notice; the release page and a Muzikantkaart have Volgen too. Nobody
// sees who follows. Screenshots at 1440 and 390.
// usage: node test/e2e/volgen.mjs <baseURL> <new Wolven> <direct Wolven> <new Buurband> <bin> <db> <mail dir>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEml } from './eml.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [BASE, INV_A, INV_B, INV_X, BIN, DB, MAILDIR] = process.argv.slice(2);
const DAY = '2026-12-05';
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;
const fits = `return document.documentElement.scrollWidth<=innerWidth+1`;
const toast = `return document.getElementById('toast')?.textContent||''`;

function mails() {
  let names = [];
  try { names = readdirSync(MAILDIR).filter(n => n.endsWith('.eml') && !n.startsWith('.')).sort() } catch { }
  return names.map(n => ({ name: n, ...parseEml(readFileSync(join(MAILDIR, n), 'utf8')) }));
}
async function mailTo(addr, has, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = mails().filter(m => m.to.toLowerCase().includes(addr) && has(m));
    if (m.length) return m[m.length - 1];
    await sleep(250);
  }
  return null;
}
const linkIn = (m, path) => (m?.text.match(new RegExp('https?://[^\\s]*' + path + '[^\\s]*')) || [])[0];

async function shot(P, name, at) {
  if (!SHOTS) return;
  for (const w of [1440, 390]) {
    await P.send('Page.bringToFront');
    await P.size(w, w === 390 ? 844 : 1000);
    if (at) await P.ev(`document.querySelector(${JSON.stringify(at)})?.scrollIntoView({block:'start'})`);
    await sleep(250);
    check(await P.ev(fits), `${name} fits at ${w}`);
    await P.shot(`${SHOTS}/volgen-${name}-${w}.png`);
  }
  await P.size(1280, 900);
}

try {
  const A = await newPage(BASE), B = await newPage(BASE), X = await newPage(BASE);
  await A.join(INV_A, 'Anna'); await B.join(INV_B, 'Bas'); await X.join(INV_X, 'Xander');
  for (const P of [A, B, X]) await P.size(1280, 900);
  const wolven = (await A.ev(req('GET', '/api/me'))).j.workspace.id;

  // ----- the operator's mail (as mail.mjs does it in Beheer), and Xander's confirmed address -----
  execFileSync(BIN, ['admin', 'grant', '-account', String((await A.ev(req('GET', '/api/me'))).j.account), '-data', DB]);
  let st = (await A.ev(req('GET', '/api/admin/mail'))).j;
  st = (await A.ev(req('PUT', '/api/admin/mail', { rev: st.rev, host: 'smtp.voorbeeld.nl', port: 587, mode: 'starttls', user: 'akkoord', password: 'e2e-geheim', from: 'akkoord@voorbeeld.nl', from_name: 'Akkoord' }))).j;
  check((await A.ev(req('POST', '/api/admin/mail/test', { to: 'beheer@voorbeeld.nl' }))).j?.ok, 'the test mail goes out');
  st = (await A.ev(req('GET', '/api/admin/mail'))).j;
  check((await A.ev(req('PUT', '/api/admin/mail', { rev: st.rev, notices: true }))).status === 200, 'notice mail on');
  check((await X.ev(req('PUT', '/api/mail/address', { address: 'xander@voorbeeld.nl' }))).status < 300, 'Xander adds his address');
  const vlink = linkIn(await mailTo('xander@voorbeeld.nl', m => !!linkIn(m, '/m/v/')), '/m/v/');
  const T = await X.newTab();
  await T.send('Page.navigate', { url: vlink });
  await T.until(`return document.readyState==='complete'&&document.querySelector('#mailPage button')`, 8000);
  await T.ev(`document.querySelector('#mailPage button').click()`);
  check(await T.until(`return document.getElementById('mailPage')?.dataset.state==='verified'`, 8000), 'his address is confirmed');
  await T.closeTab();

  // ----- Ik → Instellingen: "Nieuw van wie je volgt", off by default, for push and for mail -----
  await X.send('Page.bringToFront');
  await X.go('/ik/instellingen');
  check(await X.until(`const p=document.querySelector('[data-ntkind=volgen]'),m=document.querySelector('#ntGrid [data-mailkind=volgen]');return p&&m&&!p.checked&&!m.checked`),
    'Nieuw van wie je volgt is a push kind and a mail kind, both off by default');
  check(await X.ev(`return /Nieuw van wie je volgt/.test(document.querySelector('#ntGrid [data-ntrow=volgen]').textContent)`), 'labelled in Dutch');
  await X.ev(`const c=document.querySelector('#ntGrid [data-mailkind=volgen]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await X.until(`return (await (await fetch('/api/mail')).json()).kinds.includes('volgen')`), 'he chooses it for mail');

  // ----- Volgen on De Wolven's band card -----
  check((await A.ev(req('PUT', '/api/directory/profile', { listed: true }))).status === 200, 'De Wolven are in the band directory');
  // The bandgids row (J36): Volgen on the row, and the name opens the band page.
  await X.go('/scene/bands');
  check(await X.until(`const li=document.querySelector('#tDir li[data-band="${wolven}"]');return li&&li.querySelector('[data-volg=band]')?.getAttribute('aria-pressed')==='false'&&!!li.querySelector('a[href="/scene/bands/${wolven}"]')`, 8000), 'bandgids: the row offers Volgen and links the band page');
  await shot(X, 'bandgids', '#tDir');
  await X.click(`#tDir li[data-band="${wolven}"] a[href="/scene/bands/${wolven}"]`);
  check(await X.until(`return location.pathname.endsWith('/scene/bands/${wolven}')&&!!document.querySelector('#tCardFollow [data-volg=band]')`, 8000), 'bandgids: the name opens the band page');
  check(await X.until(`const b=document.querySelector('#tCardFollow [data-volg=band]');return b&&b.getAttribute('aria-pressed')==='false'&&/Volgen/.test(b.textContent)`, 8000), 'the band card offers Volgen');
  check(await X.ev(`return document.getElementById('tCardFollow').textContent.includes('Volgen: je hoort nieuws. Aanhang: je zit erbij.')`), 'the band card explains following and joining');
  check(await X.ev(`return /niet wie volgt/.test(document.getElementById('tCardFollow').textContent)`), 'it says following is private');
  await X.click('#tCardFollow [data-volg=band]');
  check(await X.until(`return document.querySelector('#tCardFollow [data-volg=band]')?.getAttribute('aria-pressed')==='true'&&document.querySelector('#tCardFollow [data-volg=band]').textContent.trim()==='Volgend'&&/Je volgt De Wolven/.test(${toast.slice(7)})`), 'Volgend, with a toast');
  await shot(X, 'bandcard', '#tCardFollow');
  await B.go(`/scene/bands/${wolven}`);
  check(await B.until(`return document.getElementById('tCardOwn')`, 8000) && !(await B.ev(`return !!document.querySelector('[data-volg]')`)), 'a member sees no Volgen on their own band');
  check((await B.ev(req('PUT', `/api/scene/follow/${wolven}`, { on: true }))).status === 200, 'Bas follows his own band anyway (API)');

  // ----- two takes released the same day -----
  await A.send('Page.bringToFront');
  await A.go('/opnames');
  const src = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    return r`);
  const done = await A.until(`const r=await (await fetch('/api/recordings/${src.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const saved = await A.ev(req('PUT', `/api/recordings/${src.id}`, { name: 'Repetitie', day: DAY, part: 'avond', state: 'draft', duration: done?.duration ?? 12, rev: done?.rev ?? 0,
    chapters: [{ start: 1, end: 5, title: 'Nachtbus' }, { start: 6, end: 10, title: 'Avondrood' }], skips: [] }));
  check((await A.ev(req('POST', `/api/recordings/${src.id}/publish`, { rev: saved.j?.rev ?? 0 }))).status === 200, 'two takes are published');
  const takes = await A.until(`const l=(await (await fetch('/api/recordings')).json()).filter(r=>r.take&&r.state!=='uploading');return l.length===2&&l`, 30000);
  check(takes?.length === 2, 'two takes', takes);
  const NOTE = 'Opgenomen met de nieuwe KROKODIL-microfoon';
  const r1 = await A.ev(req('POST', '/api/band/releases', { recording: takes[0].id, title: 'Nachtbus', note: NOTE, audience: 'scene' }));
  check(r1.status === 201, 'the first release', r1);
  check(await X.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='scene-release')`, 8000), 'Xander has a notice');
  const r2 = await A.ev(req('POST', '/api/band/releases', { recording: takes[1].id, title: 'Avondrood', audience: 'scene' }));
  check(r2.status === 201, 'the second release, the same day', r2);
  const ns = await X.until(`const l=(await (await fetch('/api/notices')).json()).filter(n=>n.kind==='scene-release');return l.length===1&&l[0].count===2&&l`, 8000);
  check(ns?.[0]?.what === 'Avondrood' && ns[0].alert?.kind === 'volgen' && ns[0].alert.body === 'De Wolven bracht 2 nieuwe opnames uit', 'one notice for two releases; the alert has the fixed line', ns);
  check(!(await B.ev(req('GET', '/api/notices'))).j.some(n => n.kind === 'scene-release'), 'Bas, in the band, gets no follow notice');

  // ----- the mail: after the wait, unread; the band and the fixed line, never a title or the note -----
  const m = await mailTo('xander@voorbeeld.nl', m => /De Wolven bracht/.test(m.text), 30000);
  check(!!m, 'a follow mail comes while the notice is unread', mails().map(x => x.subject));
  check(!!m && !/KROKODIL|Nachtbus|Avondrood/.test(m.text + m.html + m.head), 'never the title or the note', m?.text);
  check(!!m && /soort=volgen/.test(m.text) && /Nieuw van wie je volgt/.test(m.text) && /^<https?:\/\/.*\/m\/u\/.*>$/.test(m.hdr('List-Unsubscribe')), 'with an unsubscribe link for this kind', m?.text);

  // ----- the bell: one line, Niet meer volgen -----
  await X.send('Page.bringToFront');
  await X.go('/vandaag');
  await X.until(`return !document.getElementById('noticeBtn')?.hidden`, 8000);
  await X.click('#noticeBtn');
  const line = await X.until(`const b=[...document.querySelectorAll('.ntl li')].find(l=>/De Wolven/.test(l.textContent)&&/2 nieuwe opnames/.test(l.textContent));return b&&b.textContent`, 8000);
  check(/Avondrood/.test(line || '') && !/KROKODIL/.test(line || ''), 'the bell: De Wolven bracht 2 nieuwe opnames uit, als laatste Avondrood', line);
  check(await X.ev(`return [...document.querySelectorAll('.ntl li')].filter(l=>/De Wolven/.test(l.textContent)).length===1&&!!document.querySelector('.ntl [data-unfollow]')`), 'one line, with Niet meer volgen');
  await shot(X, 'bell', '.ntl');
  await X.click('.ntl [data-unfollow]');
  check(await X.until(`return /niet meer/.test(${toast.slice(7)})&&!document.querySelector('.ntl [data-unfollow]')`, 8000), 'Niet meer volgen, from the notice');
  check((await X.ev(req('GET', `/api/directory/${wolven}`))).j?.followed === false, 'he no longer follows');

  // ----- the release page: Volgen there too -----
  // The bell redraws after Niet meer volgen: wait for its De Wolven row before the tap.
  await X.until(`return [...document.querySelectorAll('.ntl li')].some(l=>/De Wolven/.test(l.textContent)&&l.querySelector('button[data-n]'))`, 8000);
  await X.ev(`[...document.querySelectorAll('.ntl li')].find(l=>/De Wolven/.test(l.textContent)).querySelector('button[data-n]').click()`);
  check(await X.until(`return document.getElementById('relTitle')?.textContent==='Avondrood'`, 8000), 'the notice opens the latest release');
  check(await X.until(`const b=document.querySelector('#relPage [data-volg=band]');return b&&b.getAttribute('aria-pressed')==='false'`), 'the release page offers Volgen');
  await X.click('#relPage [data-volg=band]');
  check(await X.until(`return document.querySelector('#relPage [data-volg=band]')?.getAttribute('aria-pressed')==='true'`), 'and follows again');
  await shot(X, 'release', '#relPage');
  await A.go(`/scene/bands/${wolven}/r/${r2.j.id}`);
  check(await A.until(`return document.getElementById('relTitle')`, 8000) && !(await A.ev(`return !!document.querySelector('#relPage [data-volg]')`)), 'a lid sees no Volgen on the band\'s own release');

  // ----- nobody sees who follows -----
  for (const path of ['/api/band/releases', `/api/directory/${wolven}/channel`, `/api/directory/${wolven}`]) {
    const body = JSON.stringify((await A.ev(req('GET', path))).j);
    check(!/Xander|Bas|follower/i.test(body), `${path} never says who follows`, body.slice(0, 200));
  }

  // ----- a Muzikantkaart can be followed -----
  check((await B.ev(req('PUT', '/api/me/muzikantkaart', { on: true, name: 'Bas', instruments: ['bas'], genres: [], bands: [] }))).status === 200, 'Bas turns his Muzikantkaart on');
  await X.go('/scene/muzikanten');
  check(await X.until(`const b=document.querySelector('.mkcard [data-volg=card]');return b&&b.getAttribute('aria-pressed')==='false'`, 8000), 'his card offers Volgen');
  await X.click('.mkcard [data-volg=card]');
  check(await X.until(`return document.querySelector('.mkcard [data-volg=card]')?.getAttribute('aria-pressed')==='true'`), 'Volgend');
  await X.go('/scene/muzikanten');
  check(await X.until(`return document.querySelector('.mkcard [data-volg=card]')?.getAttribute('aria-pressed')==='true'`, 8000), 'still Volgend after a reload');
  await shot(X, 'muzikant', '.mkcard');
  await B.go('/scene/muzikanten');
  check(await B.until(`return document.querySelector('.mkcard')`, 8000) && !(await B.ev(`return !!document.querySelector('.mkcard [data-volg]')`)), 'no Volgen on your own card');
  // An existing personal follow is retained after a stay in the audience.
  const me=(await B.ev(req('GET','/api/me'))).j;
  check((await A.ev(req('PUT','/api/members/'+me.id+'/tier',{tier:'aanhang'}))).status===200,'the explicit follower joins the audience');
  // A lid's change reaches Bas's open page live and reloads it into the aanhang's shape
  // (tiers.ts recheck): let that reload settle before Ik opens, so the two never cross.
  const reloaded = await B.until(`return document.body.dataset.tier==='aanhang'&&document.body.dataset.ready==='1'`,5000);
  await B.go('/ik');
  const stopHere = await B.until(`return !!document.querySelector('#ovBands [data-aanhang-follow]')?.offsetWidth`,15000);
  // Seen only under a full run's load (Q32): on a miss, say where Bas is and what Ik and the server hold.
  check(stopHere,'a personal follow can also be stopped from Ik', stopHere ? '' : await B.ev(`const r=await fetch('/api/me/overzicht',{headers:{'X-Akkoord':'1'}});const o=await r.json().catch(e=>String(e));
    return {reloaded:${!!reloaded},path:location.pathname,tier:document.body.dataset.tier,ready:document.body.dataset.ready,visible:document.visibilityState,
      ik:!document.getElementById('vIk')?.classList.contains('active')?'not shown':document.getElementById('ikOverview')?.innerText?.slice(0,300),
      tile:document.querySelector('#ovBands')?.innerText?.slice(0,200),status:r.status,offline:r.headers.get('X-Akkoord-Offline'),bands:o?.bands}`).catch(e => String(e)));
  check(!(await B.ev(req('GET','/api/notices'))).j.some(n=>n.kind==='scene-aanhang'),'an existing follower is never told they just started following');
  check((await B.ev(req('POST','/api/band/leave'))).status<300,'the supporter leaves');
  const retained=execFileSync('sqlite3',['-cmd','.timeout 5000',DB,`SELECT count(*) FROM band_follows WHERE account_id=${me.account} AND workspace_id=${wolven}`],{encoding:'utf8'}).trim();
  check(retained==='1','leaving preserves a personal follow');
  finish();
} catch (e) { finish(e) }
