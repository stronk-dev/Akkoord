// Browser test of Privé (DESIGN §10.10, UX "Privé"): 1-on-1s
// across bands. Kees (Kraaien, also in Uilen) sends Anna (Wolven) a contact
// request; Anna accepts with the chooser ("Alleen wij tweeën" chosen, one
// line for each option) and lands in the 1-on-1; it is under Privé
// ("Naam · Band") in her side list, and in both of Kees's bands; Bas (Anna's
// bandmate) cannot open it. Kees writes from his other band with an
// @mention: Anna's unread dot and bell. Melden sits in the message menu;
// cards are not offered. "Met onze bands verder" opens a space between
// Wolven and Kraaien (not Uilen) that Bas then sees. The export holds
// gesprekken.json. Anna blocks Kees from the header: the 1-on-1 leaves her list.
// SHOTS=<dir>: the chooser, a 1-on-1 and Privé in the side list at 1440 and 390.
// usage: node test/e2e/gesprek.mjs <baseURL> <Wolven invite> <Kraaien invite> <Uilen invite> <Wolven direct> <bin> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV_W, INV_K, INV_U, DIR_W, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = p => p.ev(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')`);
const SHOTS = process.env.SHOTS;
async function shots(p, name) {
  if (!SHOTS) return;
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(350);
    await p.shot(`${SHOTS}/gesprek-${name}-${w}.png`);
  }
  await p.size(1280, 900); await sleep(200);
}
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });

try {
  const A = await newPage(BASE), B = await newPage(BASE), K = await newPage(BASE);
  for (const p of [A, B, K]) await visible(p);
  await A.join(INV_W, 'Anna');
  await B.join(DIR_W, 'Bas');
  await K.join(INV_K, 'Kees');
  await K.go(INV_U.replace(BASE, ''));
  await K.until(`return !!document.querySelector('#inbA .pri')`);
  await K.age16(); await K.ev(`document.querySelector('#inbA .pri').click()`);
  check(await K.until(`return location.pathname.startsWith('/b/uilen/')`), 'setup: Kees is in Kraaien and Uilen');
  for (const n of ['Anna', 'Bas', 'Kees']) cli('trust', '-account', acct(n), '-lift-probation');
  check((await call(A, 'PUT', '/api/directory/profile', { listed: true, city: 'Utrecht' })).status === 200, 'setup: Wolven is in the band directory');
  await call(A, 'PUT', '/api/me/privacy', { findable: true });
  const anna = (await call(A, 'GET', '/api/me')).j.id;
  const sent = await call(K, 'POST', '/api/b/kraaien/contact', { to: anna, text: 'Hoi Anna, zin om eens samen te jammen?' });
  check(sent.status === 201, 'setup: Kees sends Anna a contact request', sent);

  // ---- accept with the chooser ----
  await A.go('/overleg/inbox');
  check(await A.until(`return !!document.querySelector('#talkIndex > :first-child #pvIn [data-pv=accept]')`), 'a request starts the inbox');
  await A.ev(`document.querySelector('#pvIn [data-pv=accept]').click()`);
  check(await A.until(`const d=document.querySelector('.pairdlg');return d&&d.open&&d.querySelector('.pairpick input:checked')?.value==='pair'`), 'accept: the chooser opens with "Alleen wij tweeën" chosen');
  const opts = await A.ev(`return [...document.querySelectorAll('.pairdlg .pairpick label')].map(l=>l.textContent.replace(/\\s+/g,' ').trim())`);
  check(opts.length === 2 && /Alleen wij tweeën.*Niemand uit jullie bands/.test(opts[0]) && /Met onze bands.*Wolven en Kraaien/.test(opts[1]), 'accept: one line for each option, with the two bands', opts);
  await A.ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Gezien'&&b.offsetWidth)?.click()`); // the request's alert, for the pictures
  await shots(A, 'chooser');
  await A.ev(`document.querySelector('.pairdlg form').requestSubmit()`);
  const conv = await A.until(`return /^\\/overleg\\/(\\d+)$/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!conv, 'accept: Anna lands in the 1-on-1', await path(A));
  check(await A.until(`return document.querySelector('#vTalk .tkmain h2')?.textContent==='Kees · Kraaien'&&!!document.querySelector('.tkdirect')&&document.body.textContent.includes('samen te jammen')`), 'the header names "Kees · Kraaien", "Alleen jullie twee", and the request is the first message', await A.ev(`return location.pathname+' | '+(document.querySelector('#vTalk .tkmain')?.innerHTML||'').slice(0,400)`));
  check(await A.until(`const h=[...document.querySelectorAll('#vTalk .tkside h4')].find(x=>x.textContent==='Privé');return !!h&&document.querySelector('#vTalk .tkside [data-direct="${conv}"]')?.textContent.includes('Kees · Kraaien')`), 'side list: a "Privé" section with "Kees · Kraaien"');
  check(await A.ev(`return !document.querySelector('.cvf [data-a=share]')`), 'composer: no "Delen…" (text only)');
  // J08: no photos, files or voice messages in a 1-on-1 (the other is outside the band).
  check(await A.ev(`return !document.querySelector('.cvf [data-a=attpic],.cvf [data-a=attfile],.cvf [data-a=voice]')`), 'composer: no photo, file or voice message in a 1-on-1');
  check((await call(A, 'POST', `/api/convs/${conv}/attachments`, { name: 'x.jpg', size: 10, client_key: 'g1' })).status === 400, 'privacy: the server refuses an attachment in a 1-on-1');
  await shots(A, 'conversation');
  for (const [w,h] of [[1280,900],[390,844]]) {
    await A.size(w,h);
    await A.go('/overleg/inbox');
    const filter = '#talkIndex button[data-group="Privé"]';
    check(await A.until(`const b=document.querySelector('${filter}'); return b?.checkVisibility() && b.textContent==='Privé'`),
      `${w}: the private message filter uses the same name as the side list`);
    await A.click(filter);
    const row = `#talkIndex a.tkix[href$="/overleg/${conv}"]`;
    check(await A.until(`return new URLSearchParams(location.search).get('groep')==='Privé' &&
      document.querySelectorAll('#talkIndex a.tkix').length===1 && document.querySelector('${row}')?.textContent.includes('Kees · Kraaien')`),
      `${w}: Privé shows the accepted conversation without band channels`);
    await A.click(row);
    check(await A.until(`return location.pathname.endsWith('/overleg/${conv}') && document.querySelector('.tkdirect')?.checkVisibility()`),
      `${w}: the private row reopens the original conversation`);
  }
  await A.size(1280,900);
  const out = (await call(K, 'GET', '/api/contact')).j.outgoing;
  check(out?.[0]?.state === 'accepted' && out[0].conv === +conv, 'Kees sees it was accepted as a 1-on-1', out);

  // ---- Bas (Anna's bandmate) cannot read it ----
  check((await call(B, 'GET', `/api/convs/${conv}`)).status === 404, 'privacy: Bas gets 404 on the 1-on-1');
  await B.go('/overleg');
  await B.until(`return !!document.querySelector('#vTalk .tkside h4')`);
  check(await B.ev(`return ![...document.querySelectorAll('#vTalk .tkside h4')].some(x=>x.textContent==='Privé')`), 'privacy: Bas has no Privé');

  // ---- Kees, from his other band, with an @mention (Anna is elsewhere) ----
  await A.go('/overleg/onderwerpen');
  await K.go(`/b/uilen/overleg`);
  check(await K.until(`return document.querySelector('#vTalk .tkside [data-direct="${conv}"]')?.textContent.includes('Anna · Wolven')`), 'Kees (in Uilen): the 1-on-1 is under Privé too', await K.ev(`return location.pathname+' | '+(document.querySelector('#vTalk .tkside')?.textContent||'')+' | '+JSON.stringify(await (await fetch('/api/convs/counts')).json().catch(()=>0))`));
  await K.ev(`document.querySelector('#vTalk .tkside [data-direct="${conv}"]').click()`);
  await K.until(`return !!document.querySelector('.cvf textarea')&&document.querySelector('#vTalk .tkmain h2')?.textContent==='Anna · Wolven'`);
  await K.type('.cvf textarea', 'Graag @Anna, donderdag?');
  await K.ev(`document.querySelector('.cvf').requestSubmit()`);
  check(await K.until(`return [...document.querySelectorAll('.cvl li')].some(li=>li.textContent.includes('donderdag?'))`), 'Kees posts from Uilen');
  const ms = (await call(A, 'GET', `/api/convs/${conv}/messages`)).j.messages;
  check(ms.at(-1)?.author_name === 'Kees' && !ms.at(-1).band && !JSON.stringify(ms).includes('Uilen'), 'Anna sees Kees, never his other band', ms.at(-1));
  check(await A.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='dm'&&n.conv===${conv}&&!n.read&&n.alert?.body==='Kees stuurde je een bericht'&&n.alert?.title==='Kraaien')`), 'the bell: every message of a Gesprek is told (K50), titled with the band, never the text', await A.ev(`return JSON.stringify((await (await fetch('/api/notices')).json()).slice(0,2))`));
  check(await A.until(`return !!document.querySelector('#vTalk .tkside [data-direct="${conv}"] .udot')`, 10000), 'unread: a dot on the 1-on-1', await A.ev(`return JSON.stringify(await (await fetch('/api/convs/counts')).json())`));
  check(await A.until(`return document.querySelector('[data-nav="overleg"]')?.classList.contains('tkunread')`, 10000), 'unread: a dot on Overleg in the rail');
  if (SHOTS) { // the side list: at 390 it is Overleg's start page
    await A.size(1440, 900); await sleep(350); await A.shot(`${SHOTS}/gesprek-sidelist-1440.png`);
    await A.size(390, 844); await A.go('/overleg/kanalen'); await A.until(`return !!document.querySelector('#vTalk .tkside [data-direct]')`); await sleep(350);
    await A.shot(`${SHOTS}/gesprek-sidelist-390.png`);
    await A.size(1280, 900); await A.go('/overleg/onderwerpen'); await A.until(`return !!document.querySelector('#vTalk .tkside [data-direct="${conv}"]')`);
  }
  await A.ev(`document.querySelector('#vTalk .tkside [data-direct="${conv}"]').click()`);
  check(await A.until(`return !document.querySelector('#vTalk .tkside [data-direct="${conv}"] .udot')`, 8000), 'unread: reading clears the dot');

  // ---- Melden in the message menu ----
  const mid = ms.at(-1).id;
  await A.until(`return !!document.getElementById('m${mid}')`);
  await A.ev(`const el=document.querySelector('#m${mid} .cvmb')||document.getElementById('m${mid}');const r=el.getBoundingClientRect();el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+5,clientY:r.top+5}))`);
  const items = await A.until(`const m=document.querySelector('[role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
  check(items?.some(t => t.startsWith('Melden')), 'Melden: in the message menu', items);
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);

  // ---- Met onze bands verder (Kees, from Uilen: the space is Kraaien & Wolven) ----
  await K.until(`return !!document.getElementById('tToBands')`);
  await K.ev(`document.getElementById('tToBands').click()`);
  await K.ev(`document.getElementById('tToBands')?.click()`);
  const sp = await K.until(`return /^\\/overleg\\/ruimte\\/(\\d+)/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!sp, 'Met onze bands verder: Kees lands in a shared space', await path(K));
  const bands = (await call(B, 'GET', `/api/spaces/${sp}`)).j?.space?.bands?.map(b => b.name).sort();
  check(JSON.stringify(bands) === '["Kraaien","Wolven"]', 'the space is between Wolven and Kraaien (Bas sees it; not Uilen)', bands);
  check((await call(B, 'GET', `/api/convs/${conv}`)).status === 404, 'the 1-on-1 stays theirs');
  await A.go(`/overleg/${conv}`);
  check(await A.until(`return !!document.getElementById('tToSpace')&&document.body.textContent.includes('gedeelde ruimte')`), 'the 1-on-1 says so and links to the space');

  // ---- export ----
  const zip = await A.ev(`const b=await (await fetch('/api/account/export')).arrayBuffer();return new TextDecoder('latin1').decode(b).includes('gesprekken.json')`);
  check(zip, 'export: gesprekken.json is in Anna\'s data');

  // ---- block from the header ----
  await A.until(`return !!document.querySelector('[data-a=dblock]')`);
  await A.ev(`document.querySelector('[data-a=dblock]').click()`);
  await A.until(`return !!document.querySelector('dialog.dlg[open] .pri')`);
  await A.ev(`document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await A.until(`return !document.querySelector('#vTalk .tkside [data-direct="${conv}"]')&&(await (await fetch('/api/gesprekken')).json()).length===0`), 'block: the 1-on-1 leaves Anna\'s list');
  const kp = await call(K, 'POST', `/api/b/kraaien/convs/${conv}/messages`, { text: 'hallo?' });
  check(kp.status === 403 && kp.j?.reach === 'blocked', 'block: Kees can no longer write in it', kp);

  // ---- Bericht to a bandmate (K50): Band → Leden → Bas's card → Bericht ----
  const bas = (await call(B, 'GET', '/api/me')).j.id;
  const chans = (await call(A, 'GET', '/api/convs?kind=channel')).j.length;
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('[data-person="${bas}"]')`);
  await A.ev(`document.querySelector('[data-person="${bas}"]').click()`);
  check(await A.until(`return [...document.querySelectorAll('#inspB [data-ci]')].some(b=>b.textContent.trim()==='Bericht')`), "Leden: Bas's card offers Bericht");
  await A.ev(`[...document.querySelectorAll('#inspB [data-ci]')].find(b=>b.textContent.trim()==='Bericht').click()`);
  const dm = await A.until(`return /^\\/overleg\\/(\\d+)$/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!dm && dm !== conv && await A.until(`return document.querySelector('#vTalk .tkmain h2')?.textContent==='Bas · Wolven'&&!!document.querySelector('.tkdirect')&&!!document.querySelector('.cvf textarea')`), 'Bericht: the one-on-one with Bas opens, header and composer, no form', await path(A));
  check((await call(A, 'GET', '/api/convs?kind=channel')).j.length === chans, 'Bericht: no channel was made');
  check((await call(B, 'GET', '/api/gesprekken')).j.length === 0, 'Bericht: nothing for Bas until Anna writes');
  await A.type('.cvf textarea', 'Neem jij de DI-box mee?');
  await A.ev(`document.querySelector('.cvf').requestSubmit()`);
  check(await A.until(`return [...document.querySelectorAll('.cvl li')].some(li=>li.textContent.includes('DI-box'))`), 'Anna writes Bas');
  await B.go('/vandaag');
  check(await B.until(`return document.querySelector('#jdChat')?.textContent.includes('Wie schreef me')&&
    [...document.querySelectorAll('#jdChat [data-kind=gesprek]')].some(r=>r.textContent.includes('Gesprek met Anna · Wolven')&&r.href.endsWith('/overleg/${dm}'))&&
    !document.querySelector('#vToday :is(#jdTodo,#jdAccount,#jdDecide) [data-kind=gesprek]')`, 10000), 'Bas (a band member): Vandaag → Wie schreef me has the Gesprek only once', await B.ev(`return document.querySelector('.view.active')?.textContent.slice(0,600)`));
  await B.ev(`document.getElementById('noticeBtn')?.click()`);
  check(await B.until(`return [...document.querySelectorAll('#inspB .ntl li')].some(li=>/Anna\\s*· Wolven stuurde je een bericht/.test(li.textContent))`), 'Bas: the bell says "Anna · Wolven stuurde je een bericht"', await B.ev(`return document.getElementById('inspB')?.textContent.slice(0,400)`));
  await shots(B, 'bandmate-bell');
  await B.ev(`[...document.querySelectorAll('#inspB .ntl li button')].find(b=>b.textContent.includes('stuurde je'))?.click()`);
  check(await B.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')==='/overleg/${dm}'&&document.body.textContent.includes('DI-box')`), 'Bas: the notice opens the Gesprek', await path(B));

  // ---- J40: the same one-on-one from Overleg, where messages are read: + on a phone, Bericht aan een bandlid from 701 px ----
  for (const [w, h, opener] of [[390, 844, '#tkInboxAdd'], [1280, 900, '#talkIndex [data-dmpick]']]) {
    await A.size(w, h); await sleep(250);
    await A.go('/overleg');
    await A.until(`const b=document.querySelector('${opener}');return !!b&&b.checkVisibility()`);
    await A.click(opener);
    const item = await A.until(`const m=document.querySelector('.pop[role=menu]');const b=m&&[...m.querySelectorAll('[role=menuitem]')].find(x=>x.querySelector('.mi-l')?.textContent.trim().startsWith('Bas'));if(!b)return false;const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth+1`);
    check(item, `${w}: Overleg lists the bandmates to message (Bas)`);
    await A.ev(`[...document.querySelectorAll('.pop[role=menu] [role=menuitem]')].find(x=>x.querySelector('.mi-l')?.textContent.trim().startsWith('Bas')).click()`);
    check(await A.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')==='/overleg/${dm}'&&!!document.querySelector('.tkdirect')`), `${w}: a bandmate from Overleg opens the same Gesprek, no new one`, await path(A));
  }
  await A.size(1280, 900);
  finish();
} catch (e) { finish(e) }
