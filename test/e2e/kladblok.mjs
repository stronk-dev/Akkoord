// The kladblok of an evening (UX §4kb, DESIGN §10.17): loose typed lines
// during a rehearsal, at a loose evening and afterwards at the evening's page.
// A line starts as Alleen ik, Band is one tap and holds for the evening; band
// lines reach the other member live; a line typed offline waits on the device;
// an invaller reads band lines, aanhang reads nothing; the panel is a sheet on
// a phone and a side panel on a desktop, beside Samen and Podium.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep, browserSend, sessionSend } from './cdp.mjs';
const [base, one, two, three, db, other] = process.argv.slice(2);
const pad2 = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
// The evening's day (until 04:00 the evening before), as the app counts it.
const evening = () => { const d = new Date(); if (d.getHours() < 4) d.setDate(d.getDate() - 1); return iso(d) };
const later = n => { const d = new Date(evening() + 'T12:00'); d.setDate(d.getDate() + n); return iso(d) };
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {ok:r.ok,status:r.status,j:t?JSON.parse(t):null}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/kladblok-${name}.png`) };
const sql = q => execFileSync('sqlite3', [db, q]);
const key = (p, k) => p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: 'Key' + k.toUpperCase(), text: k }).then(() => p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: 'Key' + k.toUpperCase() }));
const write = async (p, text) => { await p.type('#padIn', text); await p.ev(`document.querySelector('#pad .padF').requestSubmit()`) };
const lineWith = text => `[...document.querySelectorAll('#pad .padLines li')].find(l=>l.textContent.includes(${JSON.stringify(text)}))`;
// The network off (or on) for the page and for its service worker: a page the worker
// controls sends its requests through it, and page emulation alone does not reach
// those. Then wait for the real signal: a request from the page fails (or gets through).
const swSessions = new Map();
const network = async (p, offline) => {
  const cond = { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
  await p.send('Network.enable'); await p.send('Network.emulateNetworkConditions', cond);
  const { targetInfos } = await browserSend('Target.getTargets');
  for (const t of targetInfos.filter(t => t.type === 'service_worker' && t.browserContextId === p.ctx)) {
    if (!swSessions.has(t.targetId)) swSessions.set(t.targetId, (await browserSend('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId);
    const sid = swSessions.get(t.targetId);
    await sessionSend(sid, 'Network.enable'); await sessionSend(sid, 'Network.emulateNetworkConditions', cond);
  }
  const probe = `try{await fetch('/healthz?'+Math.random(),{cache:'no-store'});await fetch('/api/pad/today',{method:'POST',headers:{'X-Akkoord':'1'}});return ${!offline}}catch{return ${offline}&&!navigator.onLine}`;
  if (!await p.until(probe, 8000)) throw new Error('network ' + (offline ? 'off' : 'on') + ': the page still ' + (offline ? 'reaches' : 'misses') + ' the server');
};
const menuLabels = p => p.until(`const m=document.querySelector('.pop [role=menu],.pop[role=menu]');return !!m&&[...document.querySelectorAll('.pop [role=menuitem]')].map(i=>i.textContent.replace(/\\s+/g,' ').trim())`);
const closeMenu = p => p.ev(`document.querySelector('.pop [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`).then(() => p.until(`return !document.querySelector('.pop [role=menuitem]')`));
// The lines still in this device's queues (every band, every member).
const queued = p => p.ev(`return Object.keys(localStorage).filter(k=>k.startsWith('akkoord.pad.queue.')).flatMap(k=>JSON.parse(localStorage.getItem(k)||'[]').map(x=>x.body))`);

try {
  const A = await page(base), B = await page(base), C = await page(base);
  // Between 02:00 and 04:00 no evening can be running by the app's rule (an evening
  // runs until three hours after its start, and the session day ends at 04:00), so a run
  // near that window (from 01:00) moves the browsers' clock back to 00:xx of the same session day.
  const h = new Date().getHours(), shift = h >= 1 && h < 4 ? -h * 3600e3 : 0;
  if (shift) for (const P of [A, B, C]) await P.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const D=Date,o=${shift};class S extends D{constructor(...a){if(a.length)super(...a);else super(D.now()+o)}static now(){return D.now()+o}}window.Date=S})()` });
  await A.join(one, 'Anna'); await B.join(two, 'Pim');
  const now = new Date(), start = `${pad2(now.getHours() < 4 ? 23 : now.getHours())}:${pad2(now.getHours() < 4 ? 0 : now.getMinutes())}`;
  const reh = (await api(A, 'POST', '/api/planner/events', { day: evening(), part: 'avond', kind: 'repetitie', state: 'bevestigd', start, place: 'De Ruif' })).j;
  const next = (await api(A, 'POST', '/api/planner/events', { day: later(7), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'De Ruif' })).j;
  const song = (await api(A, 'POST', '/api/songs', { body: 'Title: Zomerregen\n\n[Refrein]\nAm G\n' })).j.id;
  const set = (await api(A, 'POST', '/api/setlists', { name: 'Vanavond', items: [{ song }] })).j.id;
  check(reh?.id && next?.id && song && set, 'setup: a rehearsal now, the next one in a week, a song and a set', { reh, next });
  const night = (await api(A, 'GET', `/api/pad/today?day=${evening()}`)).j.events.find(e => e.event === reh.id)?.key;
  check(!!night, 'today lists the rehearsal with its evening key', night);

  // ---- desktop: the header button, the side panel, Alleen ik first ----
  await A.size(1440, 900); await B.size(1440, 900);
  await A.go('/');
  check(await A.until(`return document.getElementById('padBtn')?.offsetWidth>0`), '1440: Kladblok in the header during the rehearsal');
  await A.click('#padBtn');
  check(await A.until(`const p=document.getElementById('pad'),r=p.getBoundingClientRect();return !p.hidden&&Math.round(r.width)===400&&Math.round(r.right)===innerWidth&&document.activeElement?.id==='padIn'`),
    '1440: a 400px panel on the right, the field focused');
  check(await A.ev(`return document.querySelector('#pad .padEv').textContent.includes('Repetitie')&&document.querySelector('#pad .padEv').textContent.includes('De Ruif')`), 'the chip names the rehearsal');
  check(await A.ev(`return document.querySelector('#pad [data-scope=me]').getAttribute('aria-pressed')==='true'&&padIn.placeholder==='Voor jezelf…'`), 'a line starts as Alleen ik');
  check(await A.ev(`return document.querySelector('#pad .padHint').textContent.includes('Alleen jij ziet deze regel.')`), 'the hint says who reads it');
  await write(A, 'drummer sneller bij de brug');
  check(await A.until(`const l=${lineWith('drummer sneller')};return !!l&&l.textContent.includes('alleen jij')&&!l.textContent.includes('nog niet verstuurd')`), 'the line is saved as alleen jij');
  check(await A.ev(`return document.activeElement?.id==='padIn'&&padIn.value===''`), 'Enter keeps the field open for the next line');
  const bSees = async text => (await api(B, 'GET', '/api/pad/night/' + night)).j.lines.some(l => l.body.includes(text));
  check(!(await bSees('drummer sneller')), 'Pim does not get the private line');

  // ---- Band in one tap, held for the evening, live at the other member ----
  await B.go('/');
  await B.until(`return document.getElementById('padBtn')?.offsetWidth>0`);
  await key(B, 'k');
  check(await B.until(`return !document.getElementById('pad').hidden`), 'K opens the kladblok');
  await A.click('#pad [data-scope=band]');
  check(await A.ev(`return padIn.placeholder==='Voor de band…'&&document.querySelector('#pad .padHint').textContent.includes('Leden en invallers')`), 'Band: the hint names leden and invallers');
  await write(A, 'Volgende keer met de ballad beginnen');
  check(await B.until(`const l=[...document.querySelectorAll('#pad .padLines li')].find(l=>l.textContent.includes('met de ballad'));return !!l&&l.textContent.includes('Anna')`, 8000), 'the band line reaches Pim live, with the name');
  check(await B.ev(`return !document.querySelector('#pad').textContent.includes('drummer sneller')`), 'Pim never sees the private line');
  await shot(A, 'panel-1440');
  await A.go('/liedjes');
  await A.click('#padBtn');
  check(await A.until(`return !document.getElementById('pad').hidden&&document.querySelector('#pad [data-scope=band]').getAttribute('aria-pressed')==='true'`), 'the Band choice holds for the evening');
  await A.ev(`document.getElementById('pad').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return document.getElementById('pad').hidden&&!document.body.classList.contains('padOpen')`), 'Escape closes the panel');

  // ---- the actions of a line ----
  await A.click('#padBtn');
  await A.until(`return !!${lineWith('drummer sneller')}`);
  await A.ev(`${lineWith('drummer sneller')}.querySelector('.padT').click()`);
  check(await A.until(`const l=${lineWith('drummer sneller')};return ['flip','edit','agenda','werk','overleg','del'].every(a=>l.querySelector('[data-act='+a+']'))`), 'own line: Naar Band, Bewerken, three forwards, Verwijderen');
  await A.ev(`${lineWith('drummer sneller')}.querySelector('[data-act=agenda]').click()`);
  check(await A.until(`return document.body.textContent.includes('Op de agenda van')`), 'Op de volgende repetitie: put on its agenda');
  check((await api(A, 'GET', '/api/pad/night/' + night)).j.lines.some(l => l.body.includes('drummer sneller')), 'the line stays in the kladblok');
  await A.ev(`${lineWith('drummer sneller')}.querySelector('.padT').click()`);
  await A.until(`return !!${lineWith('drummer sneller')}.querySelector('[data-act=flip]')`);
  await A.ev(`${lineWith('drummer sneller')}.querySelector('[data-act=flip]').click()`);
  check(await B.until(`return document.querySelector('#pad').textContent.includes('drummer sneller')`, 8000), 'Naar Band: Pim sees it live');
  await B.ev(`[...document.querySelectorAll('#pad .padLines li')].find(l=>l.textContent.includes('drummer sneller')).querySelector('.padT').click()`);
  check(await B.until(`const l=[...document.querySelectorAll('#pad .padLines li')].find(l=>l.textContent.includes('drummer sneller'));return !!l.querySelector('[data-act=agenda]')&&!l.querySelector('[data-act=edit],[data-act=del],[data-act=flip]')`), "another's line: only the forwards");
  await A.ev(`${lineWith('drummer sneller')}.querySelector('.padT').click()`);
  await A.until(`return !!${lineWith('drummer sneller')}.querySelector('[data-act=edit]')`);
  await A.ev(`${lineWith('drummer sneller')}.querySelector('[data-act=edit]').click()`);
  await A.until(`return !!document.querySelector('#pad .padEdit input')`);
  await A.ev(`const i=document.querySelector('#pad .padEdit input');i.value='drummer rustiger bij de brug';i.form.requestSubmit()`);
  check(await B.until(`return document.querySelector('#pad').textContent.includes('drummer rustiger')`, 8000), 'Bewerken: the edit reaches Pim');

  // ---- forwards: Op mijn werklijst (a song first) and In Overleg; the line stays ----
  const act = async (text, a) => {
    await A.ev(`${lineWith(text)}.querySelector('.padT').click()`);
    await A.until(`return !!${lineWith(text)}.querySelector('[data-act=${a}]')`);
    await A.ev(`${lineWith(text)}.querySelector('[data-act=${a}]').click()`);
  };
  await act('drummer rustiger', 'werk');
  check(await A.until(`const d=document.querySelector('dialog[open] #padWorkT');return !!d&&!!document.querySelector('dialog[open] input[name=song]')`), 'Op mijn werklijst asks which song');
  // M45 (A2 BC-8): the line keeps its section; the chosen song's sections are offered.
  await A.ev(`const i=document.querySelector('dialog[open] input[name=song]');i.value='Zomerregen';i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return document.querySelectorAll('#padWorkSecs option').length>0`), 'the song\'s own sections are offered', await A.ev(`return document.getElementById('padWorkSecs')?.innerHTML`));
  const sec = await A.ev(`return document.querySelector('#padWorkSecs option')?.value`);
  await A.ev(`const i=document.querySelector('dialog[open] input[name=section]');i.value=${JSON.stringify(sec)};i.form.requestSubmit()`);
  check(await A.until(`return document.body.textContent.includes('Op je werklijst gezet bij Zomerregen')`), 'Op mijn werklijst: put on the werklijst with the song');
  const work = (await api(A, 'GET', '/api/practice')).j?.work ?? [];
  check(work.some(w => w.song === song && (w.note ?? '').includes('drummer rustiger') && w.section === sec), 'the werklijst item carries the line as its note, and its section', work);
  await act('drummer rustiger', 'overleg');
  check(await A.until(`return document.body.textContent.includes('In Overleg gezet.')`), 'In Overleg: a topic is made');
  const convs = (await api(A, 'GET', '/api/convs')).j;
  check(JSON.stringify(convs).includes('drummer rustiger bij de brug'), 'the topic has the line as its title', convs);
  check((await api(A, 'GET', '/api/pad/night/' + night)).j.lines.filter(l => l.body.includes('drummer rustiger')).length === 1, 'after both forwards the line is still in the kladblok, once');

  // ---- offline: the line waits on the device ----
  await network(A, true);
  await write(A, 'kabel van de bas vervangen');
  check(await A.until(`const l=${lineWith('kabel van de bas')};return !!l&&l.textContent.includes('nog niet verstuurd')&&!document.querySelector('#pad .padOff').hidden`), 'offline: nog niet verstuurd, and the bar says it stays on this device');
  // A reload without a connection: the app keeps no band data offline unless the
  // member chose that, so it may not open the band; the line stays on the device.
  await A.go('/');
  check((await queued(A)).filter(b => b.includes('kabel van de bas')).length === 1, 'offline: the line survives a reload, on this device', await queued(A));
  await network(A, false);
  await A.go('/');
  await A.click('#padBtn');
  check(await A.until(`const l=${lineWith('kabel van de bas')};return !!l&&!l.textContent.includes('nog niet verstuurd')`, 10000), 'online again: the line is sent');
  check(await bSees('kabel van de bas'), 'and is saved on the server once');
  check((await api(A, 'GET', '/api/pad/night/' + night)).j.lines.filter(l => l.body.includes('kabel van de bas')).length === 1, 'never twice');

  // ---- signing out with a line still on the device asks first ----
  await A.go('/ik/account');
  await A.until(`return !!document.querySelector('[data-b=out]')`);
  await network(A, true);
  await A.ev(`document.activeElement?.blur()`);
  await A.ev(`window.__kLog=[];addEventListener('keydown',e=>{if(e.key==='k')__kLog.push({prevented:e.defaultPrevented,target:e.target?.id||e.target?.localName,dialog:!!document.querySelector('dialog[open]')})},{once:true})`);
  await key(A, 'k');
  check(await A.until(`return !document.getElementById('pad').hidden`), 'K opens the kladblok', await A.ev(`return {k:window.__kLog,active:document.activeElement?.id||document.activeElement?.localName,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id||d.className),path:location.pathname}`));
  await write(A, 'setlijst printen');
  // The real signal: the send was tried and failed, so the line is still queued and marked.
  check(await A.until(`const l=${lineWith('setlijst printen')};return !!l&&l.textContent.includes('nog niet verstuurd')&&!document.querySelector('#pad .padOff').hidden`)
    && (await queued(A)).includes('setlijst printen'), 'offline on Ik: the new line waits on the device', await A.ev(`return {lines:[...document.querySelectorAll('#pad .padLines li')].map(l=>l.textContent.trim().slice(0,60)),input:document.getElementById('padIn')?.value,online:navigator.onLine}`));
  await A.ev(`document.querySelector('#pad .padX').click()`);
  await A.click('[data-b=out]');
  const warned = await A.until(`const d=document.querySelector('dialog[open]');return !!d&&d.textContent.includes('Regels nog niet verstuurd')&&d.textContent.includes('1 kladblokregel')`, 8000);
  check(warned, 'sign-out: warns that a line is only on this device', warned || await A.ev(`return {path:location.pathname,outs:document.querySelectorAll('[data-b=out]').length,
    dialogs:[...document.querySelectorAll('dialog')].map(d=>d.open+':'+d.textContent.trim().slice(0,90)),queue:Object.keys(localStorage).filter(k=>k.startsWith('akkoord.pad.queue')).map(k=>k+'='+localStorage.getItem(k).length),
    toasts:[...document.querySelectorAll('.toast,#toast,[role=status]')].map(t=>t.textContent.trim().slice(0,80)).filter(Boolean),me:!!document.getElementById('who')?.textContent}`));
  await A.ev(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Annuleren')?.click()`);
  check(await A.until(`return !document.querySelector('dialog[open]')&&!!document.querySelector('[data-b=out]')`) && (await A.until(`return !!(await fetch('/api/me')).ok`, 3000) || true), 'Annuleren: still signed in');
  await network(A, false);
  check(await A.until(`return (await (await fetch('/api/pad/night/${night}')).json()).lines.some(l=>l.body.includes('setlijst printen'))`, 10000), 'back online: the line is sent after all');

  // ---- a line the server refuses for good leaves the queue, with its text to copy ----
  await A.ev(`const k=Object.keys(localStorage).find(k=>k.startsWith('akkoord.pad.draft.')).replace('.draft.','.queue.');
    localStorage.setItem(k,JSON.stringify([{client:'e2e-refused-1',night:'geen-avond',scope:'me',body:'refrein in D, niet in E',at:Date.now()},{client:'e2e-after-1',night:'${night}',scope:'me',body:'daarna gewoon verstuurd',at:Date.now()}]));
    dispatchEvent(new Event('online'))`);
  check(await A.until(`return [...document.querySelectorAll('.toast,#toast,[role=status]')].some(t=>t.textContent.includes('refrein in D, niet in E')&&t.textContent.includes('Tekst kopiëren'))`, 8000), 'refused: the notice says so and carries the line with a copy button',
    await A.ev(`return [...document.querySelectorAll('.toast,#toast,[role=status]')].map(t=>t.textContent.trim().slice(0,160))`));
  check(await A.until(`return (await (await fetch('/api/pad/night/${night}')).json()).lines.some(l=>l.body==='daarna gewoon verstuurd')`, 8000) && !(await queued(A)).length, 'refused: the next line is still sent and the queue is empty', await queued(A));

  // ---- the evening's page: Bandkladblok and Mijn kladblok, apart ----
  await A.ev(`document.querySelector('#pad [data-scope=me]').click()`);
  await write(A, 'eigen briefje: capo 2');
  await A.until(`return !!${lineWith('capo 2')}`);
  await A.go(`/afspraak/${reh.id}?fase=dag`);
  check(await A.until(`const b=document.querySelector('#vAfspraak [data-b=kladblok]');return !!b&&b.textContent.includes('Bandkladblok')&&b.textContent.includes('Mijn kladblok')&&b.textContent.includes('capo 2')`), 'the day page: both kladblokken, apart');
  await B.go(`/afspraak/${reh.id}?fase=dag`);
  check(await B.until(`const b=document.querySelector('#vAfspraak [data-b=kladblok]');return !!b&&b.textContent.includes('met de ballad')&&!b.textContent.includes('capo 2')`), "Pim's page: the band lines, never Anna's own");
  await A.go(`/afspraak/${reh.id}?fase=erna`);
  check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=afronden] [data-pad-jump]')&&!!document.querySelector('#vAfspraak [data-b=kladblok] .padNoTask')`), 'Erna: Afronden links to the kladblok, no task and no counter');

  // ---- the invaller reads band lines; aanhang reads nothing ----
  await C.join(three, 'Jesse');
  sql("UPDATE members SET tier='invaller' WHERE display_name='Jesse'");
  const asInvaller = (await api(C, 'GET', '/api/pad/night/' + night)).j;
  check(asInvaller?.lines.some(l => l.body.includes('met de ballad')) && !asInvaller.lines.some(l => l.body.includes('capo 2')), 'invaller: the band lines, not the private ones');
  sql("UPDATE members SET tier='aanhang' WHERE display_name='Jesse'");
  check((await api(C, 'GET', '/api/pad/night/' + night)).status === 403, 'aanhang: no kladblok');
  await C.go('/');
  await sleep(600);
  check(await C.ev(`return !document.getElementById('padBtn')||document.getElementById('padBtn').hidden`), 'aanhang: no Kladblok button');

  // ---- Samen: the first item of its menu; following goes on ----
  await A.go('/liedjes/' + song);
  await A.until(`return document.getElementById('samen')?.offsetWidth>0`);
  await A.click('#samen');
  if (await A.until(`return document.getElementById('samen').dataset.mode==='lead'`, 3000)) await A.click('#samen');
  check(await A.until(`const i=[...document.querySelectorAll('.pop [role=menuitem]')];return i.length>0&&i[0].textContent.includes('Kladblok van vanavond')`), 'Samen: Kladblok van vanavond comes first');
  const mode = await A.ev(`return document.getElementById('samen').dataset.mode`);
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitem]')][0].click()`);
  check(await A.until(`return !document.getElementById('pad').hidden&&document.getElementById('samen').dataset.mode===${JSON.stringify(mode)}`), 'Samen stays as it was while the kladblok is open', mode);
  await A.ev(`document.querySelector('#pad .padX').click()`);

  // ---- Podium: its own button; the song stays ----
  await A.go('/setlijsten/' + set);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&document.getElementById('stagePad')?.offsetWidth>0`), 'Podium: Kladblok in its bar');
  await A.click('#stagePad');
  check(await A.until(`const p=document.getElementById('pad');return !p.hidden&&!stage.hidden&&stage.getBoundingClientRect().right<=p.getBoundingClientRect().left+1`), '1440 Podium: the panel beside the stage, the song visible');
  await shot(A, 'podium-1440');
  await A.ev(`document.querySelector('#pad .padX').click()`);

  // ---- phone: a sheet over the lower half, a loose evening ----
  await B.size(390, 844);
  await B.go('/');
  await B.until(`return document.getElementById('padBtn')?.offsetWidth>0`);
  await B.click('#padBtn');
  check(await B.until(`const p=document.getElementById('pad'),r=p.getBoundingClientRect();return !p.hidden&&Math.round(r.bottom)>=innerHeight-1&&r.height<innerHeight*0.62&&r.height>innerHeight*0.4&&Math.round(r.width)===innerWidth`), '390: a sheet over the lower half');
  const fit = await B.ev(`const p=document.getElementById('pad');return {sideways:p.scrollWidth-p.clientWidth,small:[...p.querySelectorAll('button')].filter(b=>b.offsetWidth&&b.getBoundingClientRect().height<32).map(b=>b.textContent.trim()+':'+Math.round(b.getBoundingClientRect().height))}`);
  check(fit.sideways <= 1 && !fit.small.length, '390: nothing sideways, tap targets fit', fit);
  await shot(B, 'sheet-390');
  await B.click('#pad [data-pad-switch]');
  await B.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(i=>i.textContent.includes('Losse avond'))`);
  await B.ev(`[...document.querySelectorAll('.pop [role=menuitem]')].find(i=>i.textContent.includes('Losse avond')).click()`);
  check(await B.until(`return document.querySelector('#pad .padEv').textContent.includes('Losse avond')&&!!document.querySelector('#pad [data-pad-link]')`), 'a loose evening, with Bij een afspraak zetten');
  await B.click('#pad [data-scope=band]');
  await write(B, 'jam: die groove van Pim onthouden');
  await B.until(`const l=[...document.querySelectorAll('#pad .padLines li')].find(l=>l.textContent.includes('die groove'));return !!l&&!l.textContent.includes('nog niet verstuurd')`);
  const loose = `n${evening()}__0`;
  const looseLines = (await api(A, 'GET', '/api/pad/night/' + loose)).j;
  check(looseLines.lines.some(l => l.body.includes('die groove')), 'the loose evening keeps its band line', [looseLines, (await api(A, 'GET', '/api/nights/resolve?key=' + loose)).j]);
  await B.ev(`document.getElementById('padScrim').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  check(await B.until(`return document.getElementById('pad').hidden`), '390: a tap on the sheet above folds it away');
  await B.go('/opnames/sessie/' + loose);
  check(await B.until(`const s=document.querySelector('#kladblok');return !!s&&s.textContent.includes('die groove')`), 'the loose evening has its own page with the kladblok');
  await shot(B, 'loose-390');

  // ---- phone: the object page's header has Kladblok beside Samen ----
  await A.size(390, 844);
  await A.go('/liedjes/' + song);
  check(await A.until(`const b=document.querySelector('.objhead .objpad');return !!b&&b.offsetWidth>0`), '390 object page: Kladblok in its header during the evening');
  await A.click('.objhead .objpad');
  check(await A.until(`return !document.getElementById('pad').hidden&&document.querySelector('.objhead .objpad').getAttribute('aria-expanded')==='true'`), '390 object page: one tap opens the sheet');
  await A.ev(`document.querySelector('#pad .padX').click()`);
  // S52: during the evening the object ⋯ offers this evening's Kladblok.
  await A.click('.objhead .objmore');
  const during = await menuLabels(A);
  check(Array.isArray(during) && during.some(l => l.startsWith('Kladblok') && l.includes('De avond van nu')), '390 object ⋯ during the evening: Kladblok, de avond van nu', during);
  await closeMenu(A);
  await A.size(1440, 900);

  // ---- a second band: its own kladblok, nothing of the first ----
  const first = (await api(A, 'GET', '/api/me')).j.workspace.slug;
  await A.join(other);
  const slug = await A.until(`return location.pathname.startsWith('/b/koperkapel/')&&document.body.dataset.ready==='1'&&location.pathname.split('/')[2]`, 15000);
  check(!!slug, 'joined a second band', slug);
  await key(A, 'k');
  check(await A.until(`const p=document.getElementById('pad');return !p.hidden&&p.querySelector('.padBand').textContent==='Koperkapel'&&p.querySelector('.padEv').textContent.includes('Losse avond')`), 'second band: its name, a loose evening (no appointment there)');
  check(await A.until(`const t=document.querySelector('#pad .padLines').textContent;return t.includes('Nog niets')&&!t.includes('ballad')&&!t.includes('capo 2')`), "second band: none of the first band's lines");
  await A.click('#pad [data-scope=band]');
  await write(A, 'koperkapel: mondstukken mee');
  await A.until(`const l=${lineWith('mondstukken')};return !!l&&!l.textContent.includes('nog niet verstuurd')`);
  await A.ev(`document.querySelector('#pad .padX').click()`);
  // S52: no appointment in this band, so a song's ⋯ offers no Kladblok (nobody starts a loose
  // evening from a song at home); the account menu still has the loose evening (I14).
  const kSong = (await api(A, 'POST', '/api/b/koperkapel/songs', { body: 'Title: Koperwals\n\n[Couplet]\nC G\n' })).j?.id;
  await A.size(390, 844);
  await A.go(`/b/koperkapel/liedjes/${kSong}`);
  await A.until(`return document.querySelector('.view.active .objhead .objmore')?.offsetWidth>0`, 10000);
  await A.click('.view.active .objhead .objmore');
  const home = await menuLabels(A);
  await shot(A, 'song-menu-home-390');
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await shot(A, 'song-menu-home-390-dark');
  await A.send('Emulation.setEmulatedMedia', { features: [] });
  check(Array.isArray(home) && home.length > 0 && !home.some(l => l.startsWith('Kladblok')), '390 song ⋯ without an evening: no Kladblok', home);
  await closeMenu(A);
  await A.size(1440, 900);
  await A.click('#whoBtn');
  const acct = await menuLabels(A);
  check(Array.isArray(acct) && acct.some(l => l.startsWith('Kladblok') && l.includes('losse avond')), 'the account menu keeps Kladblok: a loose evening of today', acct);
  await closeMenu(A);
  await A.go(`/b/${first}/vandaag`);
  await A.until(`return document.getElementById('padBtn')?.offsetWidth>0`);
  await A.click('#padBtn');
  check(await A.until(`const t=document.querySelector('#pad .padLines').textContent;return t.includes('ballad')&&!t.includes('mondstukken')&&document.querySelector('#pad .padBand').textContent==='De Wolven'`), "back in the first band: its lines, none of the second's");

  // ---- anonymous: nothing ----
  const anon = await page(base);
  await anon.go('/');
  check((await api(anon, 'GET', '/api/pad/night/' + night)).status === 401, 'without an account: nothing');
  finish();
} catch (e) { finish(e) }
