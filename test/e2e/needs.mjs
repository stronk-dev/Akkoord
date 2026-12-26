// What the band needs from a rehearsal room (G15, DESIGN §10.6b). Fictional
// band De Kade rehearses on Thursday: four can, Eva maybe. The band sets up
// what each role needs, Cas brings his own bass amp, Bram his cymbals and
// snare. Anna opens the rehearsal, sees the derived list, adds congas, takes
// the keyboard stand off, copies the text for the room (counts only) and
// marks it asked; a changed answer then shows the difference. Two devices
// editing different lines both keep theirs; the same line asks. The shared
// room's list (Pot) fills "Oefenruimte heeft" and a second band in the room sees
// that list but none of De Kade's lines. The planner chip, Vandaag task and
// a stand-in's read-only view follow. Nothing reaches the calendar feed.
// usage: node test/e2e/needs.mjs <base> <newKade> <d1> <d2> <d3> <d4> <newBuren> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_K, D1, D2, D3, D4, NEW_B, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const page = opts => newPage(BASE, opts);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) };
const DAY = inDays(3);
const lineText = (p, key) => p.ev(`return document.querySelector('.ndBox [data-key="${key}"]')?.textContent.replace(/\\s+/g,' ').trim()??''`);
const block = p => p.ev(`return document.querySelector('.ndBox')?.textContent.replace(/\\s+/g,' ')??''`);
async function shots(p, name, sel, scope) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await p.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'start'})`);
    await sleep(250);
    check(await p.ev(`const el=document.querySelector(${JSON.stringify(sel)}),r=el.getBoundingClientRect(),root=document.querySelector(${JSON.stringify(scope)});
      return r.width>0&&r.left>=0&&r.right<=innerWidth+1&&root.scrollWidth<=root.clientWidth+1&&[...el.querySelectorAll('button,a,input,select')].filter(b=>b.offsetParent).every(b=>b.getBoundingClientRect().right<=innerWidth+1)`), `${name} fits at ${w}`);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/needs-${name}-${w}.png`);
  }
  await p.size(1440, 900);
}

try {
  const A = await page(); await A.join(NEW_K, 'Anna');
  const B = await page(); await B.join(D1, 'Bram');
  const C = await page(); await C.join(D2, 'Cas');
  const D = await page(); await D.join(D3, 'Dewi');
  const E = await page(); await E.join(D4, 'Eva');
  const N = await page(); await N.join(NEW_B, 'Noor');
  cli('trust', '-account', acct('Noor'), '-lift-probation');
  const id = async p => (await call(p, 'GET', '/api/me')).j.id;
  const [bram, cas, dewi] = [await id(B), await id(C), await id(D)];
  const roles = { A: ['zang', 'gitaar'], B: ['drums'], C: ['bas'], D: ['zang', 'toetsen'], E: ['gitaar', 'backings'] };
  for (const [k, p] of Object.entries({ A, B, C, D, E })) await call(p, 'PUT', '/api/planner/roles', { roles: roles[k], usual: roles[k] });
  const ev = (await call(A, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'repetitie', start: '19:00', place: 'Zaal B' })).j;
  const answer = (p, a) => call(p, 'PUT', '/api/planner/availability', { day: DAY, part: 'avond', answer: a });
  for (const p of [A, B, C, D]) await answer(p, 'kan');
  await answer(E, 'misschien');
  const session = `/opnames/sessie/n${DAY}_avond_${ev.id}?deel=plan`;
  const path = `/api/planner/events/${ev.id}/needs`;

  // ---------- no profile yet: the block says where to set it up ----------
  await A.go(session);
  check(await A.until(`return document.querySelector('.ndBox .ndWarn a[href="/band/spullen#needs"]')`, 10000), 'Repetitie: the block points to the band profile first');
  check((await block(A)).includes('4 kunnen, 1 misschien'), 'four can and one maybe', await block(A));
  await A.click('.ndBox .ndWarn a');
  check(await A.until(`return document.querySelector('#bNeeds .ndRole[data-role=gitaar] [data-np=edit]')`, 10000), 'Band → Spullen: every role in the band');
  check((await A.text('#bNeeds .ndRole[data-role=gitaar]')).includes('inschatting: 1 gitaarversterker'), 'a suggestion from the role name, not yet saved');
  await A.click('#bNeeds .ndRole[data-role=gitaar] [data-np=edit]');
  check(await A.ev(`return document.querySelector('#bNeeds .ndRole[data-role=gitaar] select').value==='versterker:gitaar'`), 'the editor starts from the suggestion');
  await shots(A, 'profile', '#bNeeds', '#vBand');
  // Meanwhile Bram sets drums on another device: Anna's save is re-applied, both kept.
  const p0 = (await call(B, 'GET', '/api/needs/profile')).j;
  check((await call(B, 'PUT', '/api/needs/profile', { rev: p0.rev, role: 'drums', items: [{ k: 'drumstel', n: 1 }] })).status === 200, 'Bram sets the drums');
  await A.ev(`document.querySelector('#bNeeds .ndRole[data-role=gitaar] button[value=save]').click()`);
  check(await A.until(`return document.querySelector('#bNeeds .ndRole[data-role=gitaar]')?.dataset.set==='true'&&document.querySelector('#bNeeds .ndRole[data-role=drums]')?.dataset.set==='true'`), 'stale profile save re-applied: guitar and drums both kept');
  // Voorstellen overnemen: the four roles left take their suggestion in one tap.
  check(await A.until(`return document.querySelector('#bNeeds .ndSuggest')?.textContent.includes('4 rollen nog niet ingesteld')`), 'Spullen: four roles not set up, one button for all');
  await A.click('#bNeeds [data-np=suggested]');
  check(await A.until(`return !document.querySelector('#bNeeds .ndSuggest')&&[...document.querySelectorAll('#bNeeds .ndRole[data-role]')].filter(r=>r.dataset.role).every(r=>r.dataset.set==='true')`), 'Voorstellen overnemen: every role set, the button gone');
  let prof = (await call(A, 'GET', '/api/needs/profile')).j;
  check(Object.keys(prof.profile.roles).length === 6 && prof.profile.roles.bas?.[0]?.k === 'versterker:bas', 'every role set up', prof.profile.roles);

  // ---------- what members bring ----------
  await C.go('/ik/profiel');
  check(await C.until(`return document.querySelector('#prBrings .ndBring[data-role=bas] input[value="versterker:bas"]')`, 10000), 'Ik: Wat neem je zelf mee? per role');
  await C.ev(`const i=document.querySelector('#prBrings .ndBring[data-role=bas] input');i.checked=true;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await C.until(`return (await (await fetch('/api/needs/brings')).json())[0].brings[0]==='versterker:bas'`), 'Cas brings his own bass amp');
  await shots(C, 'brings', '#prBrings', '#vIk');
  await B.go('/ik/profiel');
  await B.until(`return document.querySelector('#prBrings .ndBring[data-role=drums] input[value=snare]')`, 10000);
  await B.ev(`for(const v of ['bekkens','snare']){const i=document.querySelector('#prBrings .ndBring[data-role=drums] input[value='+v+']');i.checked=true;i.dispatchEvent(new Event('change',{bubbles:true}))}`);
  check(await B.until(`return (await (await fetch('/api/needs/brings')).json())[0].brings.length===2`), 'Bram brings cymbals and snare');
  check((await call(A, 'PUT', '/api/needs/brings', { role: 'bas', kinds: ['versterker:bas'] })).status === 400, 'another member cannot set what Cas brings');

  // ---------- the derived list ----------
  await A.go(session);
  await A.until(`return document.querySelector('.ndBox [data-key="drumstel"]')`, 10000);
  check((await lineText(A, 'versterker:gitaar')).includes('1 gitaarversterker') && (await lineText(A, 'versterker:gitaar')).includes('+1 misschien') && (await lineText(A, 'versterker:gitaar')).includes('Eva*'), 'guitar amps: one for Anna, Eva apart', await lineText(A, 'versterker:gitaar'));
  check((await lineText(A, 'mic:zang')).includes('2 zangmicrofoons op de PA'), 'two vocal mics', await lineText(A, 'mic:zang'));
  check((await lineText(A, 'versterker:bas')).includes('Cas neemt mee'), 'bass amp: Cas brings it');
  check((await lineText(A, 'drumstel')).includes('drumstel zonder bekkens en snare'), 'kit without cymbals and snare');
  // Band → Spullen: the coming rehearsal as a who-brings-what checklist, with faces.
  await A.go('/band/spullen');
  const night = await A.until(`const n=document.querySelector('#wieneemtwat .ndNight[data-event="${ev.id}"]');const bas=n?.querySelector('[data-key="versterker:bas"]');return bas&&{bas:bas.textContent.replace(/\\s+/g,' '),face:!!bas.querySelector('.avs .av'),open:bas.dataset.open,coming:n.querySelector('.ndComing').textContent.replace(/\\s+/g,' '),href:n.querySelector('.ndNightHead').getAttribute('href')}`, 10000);
  check(night && night.bas.includes('Cas') && night.face && night.open === 'false' && night.coming.includes('4 komen') && night.href.endsWith(`/afspraak/${ev.id}#needs`), 'Spullen: Wie neemt wat mee, Cas with his face on the bass amp, four coming, a tap to the evening', night);
  await shots(A, 'wieneemtwat', '#wieneemtwat', '#vBand');
  await A.go(session);
  await A.until(`return document.querySelector('.ndBox [data-key="drumstel"]')`, 10000);
  // Live: Eva says she cannot; the block updates without a reload.
  await answer(E, 'niet');
  check(await A.until(`return document.querySelector('.ndBox')?.textContent.includes('4 kunnen ·')&&!document.querySelector('.ndBox [data-key="versterker:gitaar"]')?.textContent.includes('misschien')`, 10000), 'a changed answer updates the block live');
  await answer(E, 'misschien');
  await A.until(`return document.querySelector('.ndBox [data-key="versterker:gitaar"]')?.textContent.includes('+1 misschien')`, 10000);

  // ---------- per evening: an extra, a removed line ----------
  await A.click('.ndBox [data-nd=extra]');
  check(await A.until(`return document.querySelector('dialog.ndSheet [name=l]')`), '+ Extra opens a sheet');
  await A.type('dialog.ndSheet [name=l]', 'Congas');
  await A.type('dialog.ndSheet [name=who]', String(dewi));
  await A.ev(`document.querySelector('dialog.ndSheet button[value=save]').click()`);
  check(await A.until(`return [...document.querySelectorAll('.ndBox .ndLines li')].some(l=>l.textContent.includes('Congas')&&l.textContent.includes('Dewi neemt mee'))`), 'congas: Dewi brings them');
  await A.ev(`document.querySelector('.ndBox [data-key="standaard:toetsen"] button').click()`);
  await A.until(`return document.querySelector('dialog.ndSheet button[value=remove]')`);
  await shots(A, 'sheet', 'dialog.ndSheet', 'body');
  check(await A.ev(`return document.querySelector('dialog.ndSheet [data-gear-day]')?.getAttribute('href')`) === `/band/spullen?dag=${DAY}`, 'band gear can be borrowed for the day from the sheet');
  await A.ev(`document.querySelector('dialog.ndSheet button[value=remove]').click()`);
  check(await A.until(`return !document.querySelector('.ndBox .ndLines [data-key="standaard:toetsen"]') && document.querySelector('.ndBox .ndRemoved')?.textContent.includes('keyboardstandaard')`), 'keyboard stand off for this evening, can be put back');

  // ---------- two devices ----------
  // Bram saves on another device while Anna's sheet is open.
  const other = async op => { const cur = (await call(B, 'GET', path)).j; return (await call(B, 'PUT', path, { rev: cur.rev, op })).status };
  await A.ev(`document.querySelector('.ndBox [data-key="di"] button').click()`);
  await A.until(`return document.querySelector('dialog.ndSheet [data-step="-1"]')`);
  check(await other({ op: 'room', key: 'drumstel', state: 'heeft' }) === 200, 'Bram: the room has a kit (other device)');
  await A.click('dialog.ndSheet [data-step="-1"]');
  await A.ev(`document.querySelector('dialog.ndSheet button[value=save]').click()`);
  check(await A.until(`return document.querySelector('.ndBox [data-key="di"]')?.textContent.includes('1 kanaal op de PA') && document.querySelector('.ndBox [data-key="drumstel"]')?.textContent.includes('Oefenruimte heeft')`), 'different lines: both changes kept');
  await A.ev(`document.querySelector('.ndBox [data-key="di"] button').click()`);
  await A.until(`return document.querySelector('dialog.ndSheet [data-step="1"]')`);
  await other({ op: 'count', key: 'di', n: 3 });
  await A.click('dialog.ndSheet [data-step="1"]');
  await A.ev(`document.querySelector('dialog.ndSheet button[value=save]').click()`);
  check(await A.until(`return [...document.querySelectorAll('dialog')].some(d=>d.textContent.includes('Iemand anders paste deze regel'))`), 'same line: Anna chooses');
  await A.ev(`[...document.querySelectorAll('dialog')].find(d=>d.textContent.includes('Iemand anders')).querySelector('button.pri').click()`);
  check(await A.until(`return document.querySelector('.ndBox [data-key="di"]')?.textContent.includes('2 kanalen op de PA')`), 'her choice saved on the newer list');

  // ---------- the text for the room ----------
  await A.ev(`Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.ndCopied=t}},configurable:true})`);
  await A.click('.ndBox [data-nd=copy]');
  const text = await A.until(`return window.ndCopied`);
  const when = await A.ev(`return new Date('${DAY}T12:00').toLocaleDateString('nl-NL',{weekday:'short',day:'numeric',month:'short'}).replace(/\\./g,'')`);
  const want = `Repetitie ${when}, 19:00, 4 personen.\nGraag aanwezig: 1 gitaarversterker, 2 zangmicrofoons op de PA, 2 kanalen op de PA (DI), drumstel zonder bekkens en snare.\nNemen we zelf mee: basversterker, bekkens, snare, Congas.\nMisschien komt er 1 persoon bij: dan ook 1 gitaarversterker en 1 zangmicrofoon op de PA.`;
  check(text === want, 'copied text equals the fixture', text);
  check(!['Anna', 'Bram', 'Cas', 'Dewi', 'Eva'].some(n => text.includes(n)), 'no names in the text for the room');
  check(await A.until(`return !document.querySelector('.ndAsk').hidden`), 'asks whether it was sent');
  await A.click('.ndBox [data-nd=asked]');
  check(await A.until(`return document.querySelector('.ndBox .ndAsked')?.textContent.includes('door Anna')`), 'Gevraagd: kept with name and date');
  await shots(A, 'block', '.ndBox', '#vRec');
  await answer(D, 'niet');
  check(await A.until(`return document.querySelector('.ndBox .ndChanged')?.textContent.includes('1 zangmicrofoon op de PA minder')`, 10000), 'Gewijzigd sinds je het vroeg: one mic fewer');
  // The DI count was changed for this evening: without Dewi it stays, marked.
  check(await A.until(`return document.querySelector('.ndBox [data-key="di"]')?.textContent.includes('Niemand meer die dit gebruikt')`, 10000), 'edited line stays: Niemand meer die dit gebruikt');
  await shots(A, 'changed', '.ndBox', '#vRec');
  await answer(D, 'kan');
  check(await A.until(`return !document.querySelector('.ndBox [data-key="di"]')?.textContent.includes('Niemand meer') && document.querySelector('.ndBox [data-key="di"]')?.textContent.includes('Dewi')`, 10000), 'marker gone once Dewi comes again');

  // ---------- private: not in the feed or the event ----------
  const feed = (await call(A, 'POST', '/api/planner/feed')).j;
  const ics = await A.ev(`return await (await fetch(${JSON.stringify(feed.path)})).text()`);
  check(ics.includes('BEGIN:VEVENT') && !/Congas|versterker|zangmicrofoon|Gevraagd/i.test(ics), 'calendar feed has none of the lines');
  const evJson = JSON.stringify((await call(A, 'GET', `/api/planner/events/${ev.id}`)).j);
  check(!/Congas|versterker/i.test(evJson), 'the appointment itself carries none of it');

  // ---------- the shared room ----------
  const room = (await call(A, 'POST', '/api/rooms', { name: 'De Kelder' })).j;
  await call(A, 'POST', `/api/rooms/${room.id}/bookings`, { day: DAY, start: '19:00', until: '22:00', note: 'sleutel bij Cas' });
  await A.go(`/afspraak/${ev.id}#oefenruimte`);
  check(await A.until(`const n=document.querySelector('#vAfspraak .ndBox');return n?.querySelector('[data-nd=copy]')?.textContent.includes('Oefenruimte vragen') && n.querySelector('.ndPreview').textContent.includes('19:00') && n.querySelector('.ndPreview').textContent.includes('personen')`),'the rehearsal offers a room request with time and head count');
  check(await A.until(`return document.querySelector('.ndRoomGear details summary')`, 10000), 'Rehearsal: Wat staat er in the room');
  await A.click('.ndRoomGear details summary');
  await A.click('.ndRoomGear [data-np=add]');
  await A.type('.ndRoomGear .ndItem select', 'versterker:gitaar');
  await A.type('.ndRoomGear .ndItem [name=n]', '2');
  await A.ev(`document.querySelector('.ndRoomGear form').requestSubmit()`);
  check(await A.until(`return document.querySelector('.ndRoomGear p')?.textContent.includes('2 gitaarversterkers')`, 8000), 'room list saved');
  await shots(A, 'room', '.ndRoomGear', '#vAfspraak');
  await A.go(session);
  check(await A.until(`return document.querySelector('.ndBox [data-key="versterker:gitaar"]')?.textContent.includes('Oefenruimte heeft')`, 10000), 'guitar amp line: Oefenruimte heeft');
  check((await block(A)).includes('gedeelde oefenruimte De Kelder'), 'the block names the shared room');
  const code = (await call(A, 'POST', `/api/rooms/${room.id}/code`)).j.code;
  check((await call(N, 'POST', '/api/rooms/join', { code })).status === 200, 'Buren join the room');
  const neighbours=(await call(N,'POST','/api/planner/events',{day:DAY,part:'avond',kind:'repetitie',start:'20:00'})).j;
  await N.go(`/afspraak/${neighbours.id}#oefenruimte`);
  check(await N.until(`return document.querySelector('.ndRoomGear p')?.textContent.includes('2 gitaarversterkers')`, 10000), 'the other band sees the room list');
  const seenByN = await N.ev(`return document.querySelector('#vAfspraak').innerText`);
  check(!/Congas|\bCas\b|Dewi|sleutel/.test(seenByN), 'but none of De Kade\'s lines or names', seenByN.slice(0, 400));
  check((await call(N, 'GET', path)).status === 404, 'and not the evening list');

  // ---------- planner chip and Vandaag ----------
  await A.go(`/planner/${DAY.slice(0, 7)}?event=${ev.id}`);
  check(await A.until(`return document.querySelector('[data-needs="${ev.id}"]:not([hidden])')?.textContent.includes('Spullen:')`, 10000), 'planner card: Spullen chip', await A.ev(`return document.querySelector('[data-needs]')?.outerHTML`));
  const atNeeds = `const b=document.querySelector('#vAfspraak.active .ndBox[data-event="${ev.id}"]');
    if(!location.pathname.endsWith('/afspraak/${ev.id}')||location.hash!=='#needs'||!b?.querySelector('[data-key]'))return false;
    const r=b.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0`;
  await A.click(`[data-needs="${ev.id}"]`);
  check(await A.until(atNeeds, 10000), 'the planner chip opens this rehearsal’s room list');
  await A.go('/vandaag');
  check(await A.until(`return [...document.querySelectorAll('#jdTodo a')].some(a=>a.textContent.includes('Spullen regelen'))`, 10000), 'Vandaag: Spullen regelen for the one who asked', await A.ev(`return {todo:document.querySelector('#jdTodo')?.innerText.slice(0,600),tasks:await (await fetch('/api/needs/tasks')).json(),late:(await (await fetch('/api/me/start')).json()).late,path:location.pathname}`));
  await A.ev(`[...document.querySelectorAll('#jdTodo a')].find(a=>a.textContent.includes('Spullen regelen')).click()`);
  check(await A.until(atNeeds, 10000), 'the task opens the block in view');
  await A.size(390, 844);
  await A.go(session + '#needs');
  check(await A.until(atNeeds, 10000), 'a saved session link reaches the same list on a phone');
  await A.size(1440, 900);

  // ---------- a stand-in reads, sets only what they bring ----------
  check((await call(A, 'PUT', `/api/members/${bram}/tier`, { tier: 'invaller' })).status === 200, 'Bram becomes a stand-in');
  // Follow the live tier change through the reload before opening the evening.
  // B's tab comes to the front, as the stand-in picks up the phone (a background tab on a busy runner may lag the live event).
  await B.send('Page.bringToFront');
  if (!await B.until(`return document.body?.dataset.tier==='invaller'`, 5000)) await B.pull().catch(() => {});
  check(await B.until(`return document.body?.dataset.tier==='invaller' && document.body.dataset.ready==='1'`,20000),
    'the stand-in session is ready before opening the evening');
  await B.go(session);
  check(await B.until(`return document.querySelector('.ndBox [data-key="drumstel"]')`, 20000), 'stand-in sees the list');
  check(await B.until(`const l=document.querySelector('.ndBox .ndLine');return !!l && l.disabled && !document.querySelector('.ndBox [data-nd=copy]') && !!document.querySelector('.ndBox a[href$="/ik/profiel#prBrings"]')`, 10000), 'read-only, with a link to what they bring');
  check((await call(B, 'PUT', path, { rev: 99, op: { op: 'remove', key: 'di' } })).status === 403, 'stand-in cannot change the evening');

  // ---------- Podiumplan: preview first, Overnemen changes the profile ----------
  const items = [['versterker', 'gitaar 1'], ['versterker', 'gitaar 2'], ['versterker', 'gitaar 3'], ['mic', ''], ['mic', ''], ['mic', ''], ['mic', '']].map(([k, l], i) => ({ k, l, x: 10 + i * 10, y: 50 }));
  check((await call(A, 'PUT', '/api/stageplot', { rev: 0, body: { items, inputs: [] } })).status === 200, 'a Podiumplan with 3 amps and 4 mics');
  await A.go('/band/spullen');
  check(await A.until(`return document.querySelector('#bNeeds .ndPlot')?.textContent.includes('3 gitaarversterkers')`, 10000), 'preview counts from the Podiumplan', await A.ev(`return document.querySelector('#bNeeds .ndPlot')?.textContent`));
  check((await call(A, 'GET', '/api/needs/profile')).j.profile.extras.length === 0, 'nothing changed before Overnemen');
  await A.click('#bNeeds [data-np=plot]');
  check(await A.until(`return (await (await fetch('/api/needs/profile')).json()).profile.extras.length===2`), 'Overnemen adds the surplus as fixed extras');
  check(await A.until(`return !!document.querySelector('#bGear .gearTitle')`), 'the inventory still renders below the profile');
  // The room pilot is invisible until the fixture explicitly opts in.
  const venue=`/api/planner/events/${ev.id}/venue`;
  check((await call(A,'GET',venue)).j.enabled===false,'no pilot by default');
  const sql=q=>execFileSync('sqlite3',[DB,'.timeout 5000',q],{encoding:'utf8'}).trim();
  sql(`INSERT INTO venue_pilot SELECT workspace_id FROM events WHERE id=${ev.id}`);
  check(!(await call(N,'GET',venue)).j?.enabled && (await call(B,'GET',venue)).status===403,'another band and a stand-in cannot read a room choice');
  const current=()=>sql(`SELECT rev FROM events WHERE id=${ev.id}`);
  const base=Number(current());
  await A.go(`/afspraak/${ev.id}#oefenruimte`);
  const root='[data-venue]';
  const open=async()=>{
    check(await A.until(`return !!document.querySelector('[data-venue] summary')`,10000),'room discovery on the rehearsal');
    await A.click(root+' summary');
  };
  await open();
  await A.ev(`const n=document.querySelector('[data-venue] [name=people]');n.value='5';n.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await A.ev(`return document.querySelector('[data-venue]').textContent.includes('Te klein') && document.querySelectorAll('[data-v=call]').length===1`),'capacity excludes the small room');
  await shots(A,'rooms',root,root);
  await A.click('[data-v=call]');
  await A.click('[data-v=pending]');
  const state=phase=>A.until(`return (await (await fetch('${venue}')).json()).choice.phase==='${phase}'`,10000);
  await sleep(600);
  check(await state('pending') && Number(current())===base,'phone enquiry leaves the plan untouched');
  await open();
  await A.click('[data-v=yes]');
  await shots(A,'terms',root,root);
  await A.click('[data-v=confirmed]');
  await sleep(600);
  check(await state('confirmed') && Number(current())===base+1,'confirmed room updates the same appointment once');
  const plan={event_rev:base,rev:1,phase:'confirmed',day:DAY,start:'19:00',until:'22:00',room:'B',amount:4500};
  check((await call(A,'PUT',venue,plan)).status===409,'stale phone review is refused');
  const costs=`/api/wbw/events/${ev.id}`;
  const before=await call(A,'GET',costs);
  check(before.j?.venue?.amount===4500,'only the reviewed price is offered',JSON.stringify(before.j)?.slice(0,200));
  const payer=await id(A);
  const charge={venue_rev:2,payer,amount:4500,description:'Studio Demo',mode:'weights',parts:[{member:payer,weight:2},{member:cas,weight:2}]};
  const first=await call(A,'POST',costs+'/expenses',charge);
  check(first.status===201,'record an advance once',JSON.stringify(first.j)?.slice(0,180));
  const again=await call(A,'POST',costs+'/expenses',{...charge,pot:true});
  check(again.status===409 && sql(`SELECT count(*) FROM pot_entries WHERE event_id=${ev.id} AND description='Studio Demo'`)==='0','a retry through the other ledger rolls back');
  check((await call(A,'PUT',venue,{event_rev:base+1,rev:3,phase:'lost'})).status===200,'release just this room');
  check(sql(`SELECT place='' AND state!='geschrapt' FROM events WHERE id=${ev.id}`)==='1' && (await call(A,'GET',venue)).j.choice.recorded,'rehearsal and paid cost survive');
  finish();
} catch (e) { finish(e) }
