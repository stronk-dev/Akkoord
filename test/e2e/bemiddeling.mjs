// Browser test of the first mediated evening (store/mediation.go). Fictional
// people throughout. Olga (no account) asks for a party through /avond and
// gets a private code. Marit holds the Bemiddelaar role: in Bemiddeling she
// cannot ask bands before she ticks Gebeld; she sees only Boekbaar bands that
// fit and are free, and asks De Kraaien and Bluesbus. Kees (De Kraaien)
// switches on Boekbaar in Bandinstellingen and answers Interesse from
// Vandaag: a voorstel marked Bemiddeling lands in the planner. Marit composes
// the proposal (De Kraaien picked: optie; Bluesbus on the reservelijst).
// Olga says Zo is het goed and confirms her line, Kees confirms the band's,
// Marit the production line: the card is Rond, the gig bevestigd in the
// planner, and the gage waits in Pot until Kees accepts it into the pot.
// A change after Rond keeps the gigs bevestigd; only the changed line asks
// again. Marit's role is switched on in Beheer → Mensen by the admin.
// Then Olga deletes her request (U39): it asks first and says what goes; the
// code stops working, her details are blank, De Kraaien and Marit see
// "Verwijderd door de organisator".
// Then the term passes (U73): the same request, marked as the purge marks it,
// reads "Verlopen; gegevens gewist" for De Kraaien and for Marit. The purge
// itself (when, what it erases) is pinned by eveningpurge_test.go.
// Every screen is checked at 1440 and 390 for horizontal scroll.
// SHOTS=<dir>: screenshots of S1–S4 and the handoff at both widths.
// usage: node test/e2e/bemiddeling.mjs <baseURL> <newKraaien> <newBluesbus> <newBemiddel> <bin> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { checkOrganiserSet } from './organiser-set.mjs';
const [BASE, NEW_K, NEW_B, NEW_M, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = iso(new Date(Date.now() + 40 * 864e5));
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&${re}.test(t.textContent)&&t.textContent`);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
const noScroll = p => p.ev(`const v=document.querySelector('.view.active');return document.scrollingElement.scrollWidth<=innerWidth+1&&(!v||v.scrollWidth<=v.clientWidth+1)`);
async function both(p, name, el, label) {
  for (const [w, h] of [[1440, 1000], [390, 844]]) {
    await p.size(w, h); await sleep(300);
    if (el) await p.ev(`document.querySelector(${JSON.stringify(el)})?.scrollIntoView({block:'start'})`);
    await sleep(150);
    check(await noScroll(p), `${label}: no horizontal scroll at ${w}`, await p.ev(`const v=document.querySelector('.view.active');return [document.scrollingElement.scrollWidth,innerWidth,v?.id,v?.scrollWidth,v?.clientWidth]`));
    if (SHOTS) for (const t of ['light', 'dark']) { // S85: both themes for the visual review
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await sleep(200);
      await p.shot(`${SHOTS}/bemiddeling-${name}-${w}${t === 'dark' ? '-dark' : ''}.png`);
    }
    if (SHOTS) await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  }
  await p.size(1280, 900); await sleep(200);
}

try {
  const O = await newPage(BASE), K = await newPage(BASE), B = await newPage(BASE), M = await newPage(BASE);
  for (const p of [O, K, B, M]) { await visible(p); await p.size(1280, 900) }
  await K.join(NEW_K, 'Kees');
  await B.join(NEW_B, 'Bo');
  await M.join(NEW_M, 'Marit');
  for (const n of ['Kees', 'Bo', 'Marit']) cli('trust', '-account', acct(n), '-lift-probation');
  cli('set', '-pow-bits', '8');

  // ---------- Kees: Boekbaar in Bandinstellingen ----------
  await K.go('/band/bandpagina#boekbaar');
  check(await K.until(`return !!document.querySelector('#bkForm [data-edit-profile]:enabled')`, 8000), 'Bandpagina → Gevonden worden: the Boekbaar section');
  check(await K.ev(`return !document.querySelector('#bkForm [name=on]').checked&&document.querySelector('[data-slot=boekbaar-settings]').textContent.includes('Standaard staat dit uit')`), 'Boekbaar: off by default, says so');
  await K.click('#bkForm [data-edit-profile]');
  check(await K.until(`return document.activeElement===document.querySelector('#bEdit [name=region]')&&!document.querySelector('#bkForm [name=region]')`), 'the region is edited once in the profile');
  await K.type('#bEdit [name=region]','utrecht');
  await K.click('#bEdit .pri');
  check(await K.until(`return document.querySelector('#bkForm')?.dataset.region==='utrecht'`),'the booking preview follows the profile');
  await K.ev(`const f=document.getElementById('bkForm');f.elements.on.checked=true;for(const k of ['feest','cafe'])f.querySelector('[name=kinds][value='+k+']').checked=true;
    f.elements.min_fee.value='80';f.elements.own_pa.value='150';f.elements.set_length.value='2×45';f.elements.contact.selectedIndex=1;f.elements.contact_phone.value='06 5555 0101';f.requestSubmit()`);
  check(await toast(K, /boekbaar via bemiddeling/), 'save: "Jullie zijn boekbaar via bemiddeling"');
  const kb = (await call(K, 'GET', '/api/band/boekbaar')).j.boekbaar;
  check(kb.on && kb.region === 'utrecht' && kb.min_fee === 8000 && kb.kinds.slice().sort().join() === 'cafe,feest', 'saved: feest and café, Utrecht, €80 per musician', kb);
  await both(K, 'boekbaar', '[data-slot=boekbaar-settings]', 'Boekbaar');
  check((await call(B, 'PUT', '/api/band/boekbaar', { on: true, kinds: ['feest'], region: 'utrecht', for_fun: true, min_fee: 0 })).status === 200, 'Bluesbus: Boekbaar (API)');

  // ---------- Olga before anyone mediates: the door leads to the bands (E59) ----------
  await O.go('/avond');
  check(await O.until(`return !!document.getElementById('avDoor')`, 8000) && !(await O.ev(`return !!document.getElementById('avForm')`)), '/avond without a Bemiddelaar: no request form, the door to the bands', await O.ev(`return document.getElementById('avWrap')?.textContent.slice(0,200)`));
  check(await O.ev(`return !!document.getElementById('avDoorEmpty')&&!!document.querySelector('#avDoor a[href="/uitagenda"]')&&!!document.querySelector('[data-q=other]')`), 'nobody with a public page to ask yet: says so, links the uitagenda, a code still opens');
  const refused = await call(O, 'POST', '/api/avond', { kind: 'feest', day: DAY, start: '20:00', end: '01:00', town: 'Houten', region: 'utrecht', name: 'Olga', phone: '06 1234 5678', adult: true, bands: 1 });
  check(refused.status === 409 && refused.j?.code === 'no_mediator' && sql(`SELECT count(*) FROM evening_requests`) === '0', 'the API takes no request nobody would read', refused);
  await both(O, 'door-empty', '#avDoor', 'De deur zonder bemiddelaar');
  const kp0 = (await call(K, 'GET', '/api/band/page')).j.page;
  check((await call(K, 'PUT', '/api/band/page', { ...kp0, public: { ...kp0.public, on: true, ask: true } })).status === 200, 'De Kraaien: a public page with Vraag het de band (API)');
  await O.go('/avond');
  check(await O.until(`const a=document.querySelector('#avDoor [data-ask-band]'),li=a?.closest('li');return !!a&&/^\\/p\\/[a-z0-9-]+#vraag$/.test(a.getAttribute('href'))&&li.textContent.includes('De Kraaien')&&li.textContent.includes('Speelt op avonden')`, 8000), 'the door lists De Kraaien, marked as playing evenings, with Vraag het de band', await O.ev(`return document.getElementById('avDoor')?.innerHTML.slice(0,400)`));
  await both(O, 'door', '#avDoor', 'De deur met een band');
  await O.ev(`document.querySelector('#avDoor [data-ask-band]').click()`);
  check(await O.until(`return location.pathname.startsWith('/p/')&&!!document.querySelector('#vraag textarea')&&!document.querySelector('a#avond')`, 8000), 'one tap: the band page at Vraag het de band, no mediated door on it');
  // The rest of this script follows a band without a public page: the proposal names it, links nothing.
  check((await call(K, 'PUT', '/api/band/page', { ...kp0, public: { ...kp0.public, on: false } })).status === 200, 'De Kraaien: the public page off again');

  // ---------- Marit: Bemiddeling (S2) ----------
  check((await call(M, 'GET', '/api/bemiddeling')).status === 404, 'before the role: Bemiddeling does not exist');
  // Bo is the server's admin: Beheer → Mensen → Accounts, the Bemiddelaar switch.
  cli('grant', '-account', acct('Bo'));
  await B.go('/beheer?tab=mensen&view=accounts&q=Marit');
  check(await B.until(`const c=[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Marit'));return c&&!!c.querySelector('[data-mediator]')&&!c.querySelector('[data-mediator]').checked`, 8000), 'Beheer → Mensen: a Bemiddelaar switch per account, off', await B.ev(`return document.getElementById('admAccts')?.textContent.slice(0,300)`));
  await B.ev(`const c=[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Marit')).querySelector('[data-mediator]');c.checked=true;c.dispatchEvent(new Event('change'))`);
  check(await toast(B, /Bemiddelaar gemaakt/), 'switched on: "Bemiddelaar gemaakt"');
  check(await B.until(`const c=[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Marit'));return c&&c.querySelector('[data-mediator]').checked&&!!c.querySelector('[data-mediator-pill]')`), 'the account shows Bemiddelaar');
  await both(B, 'beheer', '#admAccts', 'Beheer → Mensen');
  check(sql(`SELECT count(*) FROM accounts WHERE mediator_at IS NOT NULL`) === '1', 'one mediator; Bo, the admin, is not one');

  // ---------- Olga: Avond aanvragen (S1) ----------
  await O.go('/avond');
  check(await O.until(`return !!document.getElementById('avForm')`, 8000), '/avond: the form, signed out');
  check(await O.ev(`return !document.getElementById('loginCard')?.open`), 'no sign-in dialog over it');
  await both(O, 'form', '#avForm', 'Avond aanvragen');
  await O.ev(`const f=document.getElementById('avForm');f.elements.day.value=${JSON.stringify(DAY)};f.elements.place.value='Feestkeet De Hooiberg';f.elements.town.value='Houten';
    f.elements.region.value='utrecht';f.elements.guests.value='120';f.querySelector('[name=present][value=stroom]').checked=true;f.elements.style.value='Rock';
    f.elements.budget.value='900';f.elements.wishes.value='Iets om op te dansen';f.elements.name.value='Olga';f.elements.phone.value='06 1234 5678'`);
  await O.ev(`document.getElementById('avForm').requestSubmit()`);
  check(await O.until(`return document.getElementById('avMsg')?.textContent.includes('18 of ouder')`), 'without the 18+ tick: refused in the page');
  await O.ev(`document.getElementById('avAdult').checked=true;document.getElementById('avForm').requestSubmit()`);
  check(await O.until(`return !!document.getElementById('avCode')`, 15000), 'sent: the code, shown once', await O.ev(`return document.getElementById('avMsg')?.textContent`));
  const code = await O.ev(`return document.getElementById('avCode').textContent`);
  await O.ev(`document.querySelector('[data-q=status]').click()`);
  check(await O.until(`return document.getElementById('avState')?.dataset.state==='nieuw'`), 'status: Ontvangen');
  check(sql(`SELECT count(*) FROM evening_requests`) === '1', 'one request stored');

  // ---------- S85: the new request reaches Marit's bell (A1 1D) ----------
  const medNotes = async () => ((await call(M, 'GET', '/api/notices')).j ?? []).filter(n => n.kind === 'scene-bemiddeling');
  const fresh = (await medNotes())[0];
  check(fresh?.what === 'nieuw' && fresh.alert?.kind === 'requests' && /^\/bemiddeling\?aanvraag=\d+$/.test(fresh.alert.path) && !/Olga|1234|Houten|Hooiberg/.test(JSON.stringify(fresh)),
    'Marit: a new request in her bell (push and mail under Verzoeken), the day only, never the organiser or the place', fresh);
  await M.go('/vandaag');
  await M.click('#noticeBtn');
  check(await M.until(`const r=document.querySelector('.ntl [data-n="${fresh?.id}"]');return !!r&&/Bemiddeling: Nieuwe aanvraag voor/.test(r.textContent)`, 8000), 'the bell: Bemiddeling: Nieuwe aanvraag voor …', await M.ev(`return document.querySelector('.ntl')?.textContent.slice(0,300)`));
  await both(M, 'bell-new', '.ntl', 'Marit\'s bell');
  await M.click(`.ntl [data-n="${fresh?.id}"]`);
  check(await M.until(`return /^(\\/b\\/[a-z0-9-]+)?\\/bemiddeling$/.test(location.pathname)&&new URLSearchParams(location.search).get('aanvraag')==='${fresh?.request}'&&!!document.getElementById('medBands')`, 8000), 'one tap: Bemiddeling opens on that request');
  check(await M.until(`const a=document.getElementById('medOrgTel');return !!a&&a.getAttribute('href')==='tel:0612345678'&&a.textContent==='06 1234 5678'`), 'the organiser\'s number is a tel: link, one tap to call');

  await M.go('/bemiddeling');
  check(await M.until(`return !document.getElementById('railMed').hidden&&!!document.querySelector('.medq [data-req]')`, 8000), 'the role: Bemiddeling in the rail, the queue');
  await M.until(`return !!document.getElementById('medBands')`);
  const slots = () => M.ev(`return [...document.querySelectorAll('#medSlots .medslot')].map(s=>[s.dataset.slotKey,s.classList.contains('fill')?'fill':s.classList.contains('maybe')?'maybe':'open',s.querySelector('b').textContent.trim()])`);
  const s0 = await slots();
  check(JSON.stringify(s0.map(x => x[0] + ':' + x[1])) === JSON.stringify(['band:open', 'band:open', 'plek:fill', 'geluid:open', 'techniek:open', 'podium:open']) && s0[2][2].includes('Hooiberg')
    && (await M.text('#medSlots')).includes('Nog 5 van 6 te regelen') && (await M.text('.medfacts')).includes('06 1234 5678'), 'request: the evening as places to fill (Band 1, Band 2, the place filled, Geluid, Techniek, Podium) and the phone for the mediator', s0);
  check(await M.ev(`const t=document.getElementById('medBands').textContent;return t.includes('De Kraaien')&&t.includes('Bluesbus')&&!t.includes('Bemiddelband')`), 'Bands: the two that fit and are free');
  check(await M.ev(`return document.querySelector('[data-pick]').disabled&&document.getElementById('medAsk').disabled`), 'Vragen: impossible before Gebeld');
  await M.ev(`document.getElementById('medCallNote').value='Gesproken, feest voor de buurt';const c=document.getElementById('medCalled');c.checked=true;c.dispatchEvent(new Event('change'))`);
  check(await M.until(`return document.getElementById('medCalled')?.disabled&&!document.querySelector('[data-pick]').disabled`), 'Gebeld: ticked, bands can be picked');
  await M.ev(`for(const b of document.querySelectorAll('[data-pick]')){b.checked=true;b.dispatchEvent(new Event('change'))}`);
  check(await M.ev(`return document.getElementById('medAsk').textContent.includes('2 geselecteerd')`), 'Vragen (2 geselecteerd)');
  await both(M, 'queue', '#medWrap', 'Bemiddeling');
  await M.ev(`document.getElementById('medAsk').click()`);
  check(await M.until(`return document.querySelectorAll('[data-ask]').length===2`), 'asked: both bands listed as Gevraagd');
  check(await M.until(`const r=[...document.querySelectorAll('#medBands [data-ask]')].find(r=>r.textContent.includes('De Kraaien'));const a=r?.querySelector('.medcontact a[href^="tel:"]');return !!a&&a.getAttribute('href')==='tel:0655550101'&&r.querySelector('.medcontact').textContent.includes('Contact: Kees')`),
    'the Kraaien row: their Boekbaar contact Kees with a tel: link', await M.ev(`return document.getElementById('medBands')?.textContent.replace(/\\s+/g,' ').slice(0,400)`));
  check(!/5555/.test(JSON.stringify((await call(B, 'GET', '/api/band/bemiddeling')).j)), 'another band never sees that phone');
  await both(M, 'asked', '#medBands', 'Gevraagd with the contact');
  check((await medNotes()).length === 0, 'called: the new-request notice left Marit\'s bell');
  await O.ev(`document.querySelector('[data-q=again]').click()`);
  check(await O.until(`const s=document.getElementById('avState');return s?.dataset.state==='gebeld'&&s.textContent.includes('Marit')`), 'Olga: In behandeling: Marit (bemiddelaar)');

  // ---------- Kees: the ask in his bell (S85), then the calm request in Vandaag (S3) ----------
  const askNotes = async p => ((await call(p, 'GET', '/api/notices')).j ?? []).filter(n => n.kind === 'bemiddeling');
  const kn = (await askNotes(K))[0];
  check(kn?.what === 'ask' && kn.alert?.kind === 'requests' && /^\/b\/[a-z0-9-]+\/vandaag$/.test(kn.alert.path) && !/Olga|Houten|Bluesbus/.test(JSON.stringify(kn)), 'Kees: a notice that the band was asked, opening Vandaag; no organiser, place or other band', kn);
  await K.go('/liedjes');
  await K.click('#noticeBtn');
  check(await K.until(`const r=document.querySelector('.ntl [data-n="${kn?.id}"]');return !!r&&/Een bemiddelaar vraagt of jullie .+ kunnen spelen/.test(r.textContent)`, 8000), 'the bell: Een bemiddelaar vraagt of jullie … kunnen spelen', await K.ev(`return document.querySelector('.ntl')?.textContent.slice(0,300)`));
  await both(K, 'bell-ask', '.ntl', 'Kees\'s bell');
  await K.click(`.ntl [data-n="${kn?.id}"]`);
  check(await K.until(`return !!document.querySelector('#jdTodo .bkreq')`, 8000), 'Vandaag → Te doen: the request card');
  const card = await K.ev(`return document.querySelector('#jdTodo .bkreq').textContent`);
  check(/Houten/.test(card) && /€\s?405–€\s?495 per muzikant/.test(card) && !/1234|Olga|900|Hooiberg|Bluesbus/.test(card), 'card: town and own fee range; no phone, organiser, budget, place or other band', card);
  await both(K, 'request', '#jdTodo .bkreq', 'Te doen');
  await K.ev(`document.querySelector('#jdTodo [data-note]').value='Graag!';document.querySelector('#jdTodo [data-answer=interesse]').click()`);
  check(await toast(K, /als voorstel in de agenda/), 'Interesse: "De datum staat als voorstel in de agenda"');
  const kp = (await call(K, 'GET', `/api/planner?from=${DAY}&to=${DAY}`)).j.events;
  check(kp.length === 1 && kp[0].state === 'voorstel' && kp[0].mediated > 0, 'planner: a voorstel marked Bemiddeling', kp);
  check((await call(B, 'POST', `/api/band/bemiddeling/${kp[0].mediated}`, { answer: 'interesse' })).status === 200, 'Bluesbus: Interesse (API)');
  check((await askNotes(K)).length === 0, 'answered: the ask notice left Kees\'s bell');

  check((await call(K,'PUT','/api/planner/availability',{day:DAY,part:kp[0].part,answer:'kan'})).status===204, 'one musician can make the requested slot');

  // ---------- Marit: the proposal ----------
  await M.go('/bemiddeling');
  check(await M.until(`return !!document.getElementById('medCompose')`, 8000), 'Voorstel: compose from the Interesse bands');
  check(await M.ev(`const rows=[...document.querySelectorAll('#medBands [data-ask]')];return rows.some(r=>r.textContent.includes('De Kraaien')&&r.querySelector('.medFree')?.textContent==='1 van 1 leden kunnen')&&rows.some(r=>r.textContent.includes('Bluesbus')&&r.querySelector('.medFree')?.textContent==='0 van 1 leden kunnen')&&!rows.some(r=>{const c=r.cloneNode(true);c.querySelector('.medcontact')?.remove();return /Kees/.test(c.textContent)})`), 'interest shows counts for the requested slot without member names (only the Boekbaar contact the band named, S85)');
  check(await M.ev(`return document.getElementById('medBands').textContent.includes('“Graag!”')`), 'the Interesse note comes back');
  await M.ev(`const c=document.querySelector('[data-comp] [data-use]');const el=c.closest('[data-comp]');if(!el.textContent.includes('De Kraaien'))throw 'order';c.checked=true;
    el.querySelector('[data-k=set_start]').value='22:15';el.querySelector('[data-k=set_end]').value='23:15';el.querySelector('[data-k=fee]').value='400';el.querySelector('[data-k=fee_note]').value='4 × €100';
    document.getElementById('medProdAdd').click();const p=document.querySelector('#medProd .medcompose');p.querySelector('[data-p=label]').value='Geluidsman';p.querySelector('[data-p=fee]').value='150'`);
  await M.ev(`document.getElementById('medSend').click()`);
  check(await M.until(`return !!document.querySelector('.afcard')`, 8000), 'sent: the agreement card');
  const s1 = await slots();
  check(s1[0][1] === 'fill' && s1[0][2].includes('De Kraaien') && s1[1][1] === 'open' && s1.find(x => x[0] === 'techniek')?.[2].includes('Geluidsman') && s1.find(x => x[0] === 'geluid')?.[1] === 'open',
    'places: De Kraaien fills Band 1, the Geluidsman fills Techniek, Band 2 and Geluid stay open', s1);
  check(await M.ev(`const t=document.querySelector('.afcard').textContent;return t.includes('De Kraaien')&&t.includes('Geluidsman')&&t.includes('Organisator')&&/^€\\s?0(?![\\d,])/.test(document.querySelector('.afline[data-party=bemiddeling] .affee').textContent)`), 'card: band, production, organiser and the mediation line at €0', await M.ev(`return document.querySelector('.afcard')?.textContent.replace(/\\s+/g,' ')`));
  const kev = (await call(K, 'GET', `/api/planner?from=${DAY}&to=${DAY}`)).j.events[0];
  check(kev.state === 'optie', 'Kraaien: the gig is an optie', kev.state);
  const bb = (await call(B, 'GET', '/api/band/bemiddeling')).j.asks[0];
  check(bb.state === 'reserve' && !bb.card, 'Bluesbus: Niet gekozen, on the reservelijst, no card', bb);

  // ---------- S85: chosen, Vandaag asks the lid to confirm the band's line ----------
  await K.go('/vandaag');
  check(await K.until(`const a=document.querySelector('#jdDecide a[data-kind=regel],#jdTodo a[data-kind=regel],a[data-kind=regel]');return !!a&&a.textContent.includes('Bevestig jullie regel')&&a.getAttribute('href').endsWith('/afspraak/${kev.id}')`, 8000),
    'Vandaag: Bevestig jullie regel, to the gig where the card is', await K.ev(`return [...document.querySelectorAll('[data-kind]')].map(a=>a.dataset.kind+':'+(a.getAttribute('href')||'')).join(' ')`));
  await both(K, 'regel', 'a[data-kind=regel]', 'Bevestig jullie regel');

  // ---------- Olga: the proposal, Zo is het goed, her line ----------
  await O.ev(`document.querySelector('[data-q=again]').click()`);
  check(await O.until(`return document.getElementById('avState')?.dataset.state==='voorstel'&&!!document.querySelector('.afcard a[href^="/p/"]')===false&&document.querySelector('.afcard').textContent.includes('De Kraaien')`), 'Olga: the proposal with De Kraaien');
  check(await O.ev(`return document.querySelector('#avSchedule')?.innerText.includes('De Kraaien')&&!document.querySelector('#avSchedule')?.innerText.includes('Bluesbus')`), 'organiser schedule includes only the selected band');
  await both(O,'schedule','#avSchedule','Run sheet');
  const orgText = await O.ev(`return document.body.textContent`);
  check(!/Kees|Bluesbus|Graag|Gesproken/.test(orgText), 'Olga: no member names, other asked bands, notes', orgText.match(/Kees|Bluesbus|Graag|Gesproken/)?.[0]);
  await O.ev(`document.querySelector('[data-a=goed]').click()`);
  check(await O.until(`return !!document.querySelector('.afline[data-party=organisator] [data-confirm]')`), 'Zo is het goed: her own line can be confirmed');
  await O.ev(`document.querySelector('.afline[data-party=organisator] [data-confirm]').click()`);
  check(await O.until(`return !!document.querySelector('.afline[data-party=organisator] .ok')`), 'Olga: her line Bevestigd');

  // ---------- Kees: his line on the card (S4) ----------
  await K.go('/band/bandpagina#boekbaar');
  check(await K.until(`return !!document.getElementById('bkForm') && !document.getElementById('bkAsks')`), 'Boekbaar only has the settings');
  await K.go('/afspraak/' + kev.id);
  check(await K.until(`return document.querySelector('#vAfspraak .afhead')?.textContent.includes('22:15–23:15 · Feestkeet De Hooiberg')`), 'Kees: the agreed slot and venue head the gig');
  check(await K.until(`const t=document.querySelector('#vAfspraak [data-b=draaiboek]')?.textContent||''; return ['Feestkeet De Hooiberg','22:15','23:15'].every(v=>t.includes(v))`), 'Draaiboek: the band’s set and venue');
  await K.click('#afAgreement summary');
  check(await K.until(`return !!document.querySelector('#afAgreement .afline.mine [data-confirm]')`), 'the card: his own line to confirm; all lines open');
  check(await K.ev(`return document.querySelector('#afAgreement .afcard').textContent.includes('Geluidsman')`), 'Kees sees the other lines too');
  // Each band sees only its own fee (band leader's decision, 20 Dec 2026): the production's €150 never reaches Kees.
  const kc = await K.ev(`const c=document.querySelector('#afAgreement .afcard');return {prod:c.querySelector('.afline[data-party=productie] .affee')?.textContent.trim(),own:document.getElementById('afOwnFee')?.textContent,note:!!document.getElementById('afOwnOnly'),
    leak:/150|Totaal/.test(c.textContent),changed:/Gewijzigd op \\d/.test(c.querySelector('.afstate').textContent),rev:/\\brev\\b/.test(c.querySelector('header').textContent)}`);
  check(kc.prod === 'Bedrag alleen voor organisator en bemiddelaar' && /400/.test(kc.own) && kc.note && !kc.leak && kc.changed && !kc.rev, 'Kees: his own gage (€400), the production line without its amount, no total; the head says Gewijzigd op', kc);
  check(await K.ev(`return document.querySelector('#afAgreement .afcard').textContent.includes('Iets om op te dansen')`), 'the organiser’s wishes are on the gig');
  const kraw = await K.ev(`const r=await fetch('/api/band/bemiddeling/${kp[0].mediated}/card');return r.text()`);
  check(!/"fee":15000/.test(kraw) && /"fee_hidden":true/.test(kraw) && /"fee":40000/.test(kraw), 'Kees: the server sends no other line\'s amount', kraw.slice(0, 300));
  await both(K, 'card', '#afAgreement .afcard', 'Voorwaarden van de avond');
  await K.ev(`document.querySelector('#afAgreement .afline.mine [data-confirm]').click()`);
  check(await K.until(`return !!document.querySelector('#afAgreement .afline.mine .ok')`), 'Kees: the band\'s line Bevestigd');
  check(!((await call(K, 'GET', '/api/me/start')).j?.todo ?? []).some(t => t.kind === 'regel'), 'confirmed: Bevestig jullie regel leaves Vandaag');

  // ---------- W34: the band puts its stage plot and an aanspreekpunt on the organiser's run sheet ----------
  check(await K.until(`return !!document.querySelector('#afAgreement #bkOrg [name=plot]')&&!!document.querySelector('#afAgreement #bkOrg [name=phone]')`), 'W34 Kees: Voor de organisator under the card: the stage plot tick and a phone for the day');
  await call(K, 'PUT', '/api/stageplot', { body: { items: [{ k: 'drums', x: 50, y: 20 }], inputs: [{ ch: 1, src: 'Kick', mic: 'Beta 52' }] }, rev: 0 });
  await K.ev(`const f=document.getElementById('bkOrg');f.plot.checked=true;f.phone.value='06 5555 0101';f.requestSubmit()`);
  check(await toast(K, '/organisator/'), 'W34 Kees: saved for the organiser');
  await both(K, 'orgline', '#bkOrg', 'Voor de organisator');
  await O.ev(`document.querySelector('[data-q=again]').click()`);
  check(await O.until(`const c=document.querySelector('#avSchedule [data-contact]');const a=c?.querySelector('a[href^="tel:"]');return !!a&&a.getAttribute('href')==='tel:0655550101'&&/Kees/.test(c.textContent)&&!!document.querySelector('#avSchedule [data-plot]')`, 8000),
    'W34 Olga: the run sheet names the band\'s aanspreekpunt with a tel: link and offers its stage plot', await O.ev(`return document.getElementById('avSchedule')?.innerText`));
  await O.click('#avSchedule [data-plot]');
  check(await O.until(`return /Beta 52/.test(document.querySelector('#avSchedule .avplot')?.textContent||'')`, 8000), 'W34 Olga: Podiumplan en inputlijst opens the band\'s plot and inputs');
  check(await O.ev(`return !!document.querySelector('#avSchedule a[href^="/p/"]')===false||[...document.querySelectorAll('#avSchedule a[href^="/p/"]')].every(a=>a.target==='_blank')`), 'W34 a band page on the run sheet opens beside the status page');
  await both(O, 'schedule-band', '#avSchedule', 'Run sheet with the band\'s plot and contact');
  // ---------- W34: Overnemen on the status page; Nieuwe aanvraag starts from the last request ----------
  check(await O.ev(`return !!document.querySelector('.avnews [data-q=claim]')`), 'W34 the status page offers Aanvragen overnemen');
  await O.click('.avnews [data-q=claim]');
  check(await O.until(`return !!document.getElementById('avClaim')`), 'W34 Overnemen opens the transfer form from the status page');
  await O.click('#avBack');
  check(await O.until(`return !!document.getElementById('avState')`, 8000), 'W34 Terug from Overnemen returns to the status page');
  await O.click('.avnews [data-q=new]');
  await O.until(`return !!document.getElementById('avForm')`, 8000);
  check(await O.until(`const f=document.getElementById('avForm');return f.elements.town.value==='Houten'&&f.elements.name.value==='Olga'&&f.elements.place.value==='Feestkeet De Hooiberg'&&f.elements.day.value===''&&f.elements.wishes.value===''&&!document.getElementById('avPrefilled').hidden`, 8000),
    'W34 Nieuwe aanvraag: the place, town and who you are from the last request; the date and wishes empty', await O.ev(`const f=document.getElementById('avForm');return [f.elements.town.value,f.elements.name.value,f.elements.day.value]`));
  await both(O, 'prefill', '#avPrefilled', 'Nieuwe aanvraag, prefilled');
  await O.click('[data-q=back]');
  await O.until(`return !!document.getElementById('avState')`, 8000);
  // Kees takes the plot and the contact off again: the run sheet loses them.
  await K.ev(`const f=document.getElementById('bkOrg');f.plot.checked=false;f.phone.value='';f.requestSubmit()`);
  await toast(K, '/organisator/');
  await O.ev(`document.querySelector('[data-q=again]').click()`);
  check(await O.until(`return !!document.getElementById('avSchedule')&&!document.querySelector('#avSchedule [data-contact]')&&!document.querySelector('#avSchedule [data-plot]')`, 8000), 'W34 unticked: the contact and the plot leave the run sheet');

  // ---------- Marit: the production line; Rond ----------
  await M.go('/bemiddeling');
  await M.until(`return !!document.querySelector('.afline[data-party=productie] [data-confirm]')`, 8000);
  await both(M, 'cardmed', '.afcard', 'Bemiddeling card');
  check(await M.ev(`const c=document.querySelector('.afcard');return /150/.test(c.querySelector('.afline[data-party=productie] .affee').textContent)&&/Totaal/.test(c.textContent)&&!document.getElementById('afOwnOnly')`), 'Marit: every amount and the total');
  check((await M.text('#medSlots [data-slot-key=band]')).includes('bevestigd'), 'Band 1: bevestigd once Kees confirmed');
  await both(M, 'slots', '#medSlots', 'Bemiddeling places');
  await M.ev(`document.querySelector('.afline[data-party=productie] [data-confirm]').click()`);
  check(await M.until(`return document.querySelector('.afstate')?.dataset.s==='rond'`), 'the card: Rond');

  // ---------- a change after Rond: only that line waits, the gig stays bevestigd ----------
  await M.ev(`document.querySelector('.afline[data-party=productie] [data-edit]').click()`);
  check(await M.until(`return !!document.querySelector('.afline[data-party=productie] form [name=fee]')`), 'Wijzigen: the line opens for editing');
  await M.ev(`const i=document.querySelector('.afline[data-party=productie] form [name=fee]');i.value='175';i.closest('form').requestSubmit()`);
  check(await M.until(`return /alleen de (gewijzigde regel vraagt|\\d+ gewijzigde regels vragen) een nieuwe bevestiging/.test(document.querySelector('.afcard [data-reopened]')?.textContent||'')&&document.querySelector('.afstate').textContent.includes('Gewijzigd na rond')`), 'the card: "Was rond. De optredens blijven bevestigd", "Gewijzigd na rond"', await M.ev(`return document.querySelector('.afcard')?.textContent.replace(/\\s+/g,' ').slice(0,400)`));
  check(await M.ev(`return !!document.querySelector('.afline[data-party=productie] .afchg')&&!!document.querySelector('.afline[data-party=band] .ok')`), 'only the changed line asks again; the band line stays Bevestigd');
  check((await call(K, 'GET', `/api/planner?from=${DAY}&to=${DAY}`)).j.events[0].state === 'bevestigd', 'Kraaien: the gig stays bevestigd');
  await both(M, 'reopened', '.afcard', 'Gewijzigd na rond');
  // W63: the reopened line is one message in the reader's language, never Dutch fragments.
  { const ua = await M.ev('return navigator.userAgent');
    await M.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'en' }); await M.send('Page.reload', {}); await sleep(800);
    check(await M.until(`return /only the changed line needs confirming again\\.$/.test(document.querySelector('.afcard [data-reopened]')?.textContent.trim()||'')`, 9000), 'W63: the reopened line in English, no Dutch fragment', await M.ev(`return document.querySelector('.afcard [data-reopened]')?.textContent`));
    await both(M, 'reopened-en', '.afcard', 'Reopened line in English');
    await M.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'nl' }); await M.send('Page.reload', {}); await sleep(800);
    check(await M.until(`return !!document.querySelector('.afcard .afline[data-party=productie] [data-confirm]')&&/Was rond/.test(document.querySelector('.afcard [data-reopened]')?.textContent||'')`, 9000), 'W63: back in Dutch'); }
  await M.ev(`document.querySelector('.afline[data-party=productie] [data-confirm]').click()`);
  check(await M.until(`return document.querySelector('.afstate')?.dataset.s==='rond'&&!document.querySelector('.afcard [data-reopened]')`), 'confirmed again: Rond');

  // A revised band line reaches the open gig, including the end time.
  // The card redraws once more when the confirmation's live update lands: wait for its band line's edit button.
  check(await M.until(`const b=document.querySelector('.afline[data-party=band] [data-edit]');if(!b)return false;b.click();return true`, 10000), 'the band line can be edited again', await M.ev(`return document.querySelector('.afcard')?.innerText.slice(0,300)`));
  // A live redraw may close the form between waiting and filling it: find, fill and send in one step, reopening it if needed.
  check(await M.until(`const f=document.querySelector('.afline[data-party=band] form');if(f&&f.elements.set_start){f.elements.set_start.value='22:30';f.elements.set_end.value='23:30';f.requestSubmit();return true}document.querySelector('.afline[data-party=band] [data-edit]')?.click();return false`, 10000), 'the revised band line is sent');
  check(await K.until(`return document.querySelector('#vAfspraak .afhead')?.textContent.includes('22:30–23:30')&&!!document.querySelector('#afAgreement .afline.mine [data-confirm]')`,10000), 'the open gig follows the new times and asks for a fresh confirmation');
  await K.click('#afAgreement .afline.mine [data-confirm]');
  check(await K.until(`return document.querySelector('#afAgreement .afstate')?.dataset.s==='rond'`), 'Kees: agreed again on the gig');
  // ---------- the handoff: planner and pot ----------
  const done = (await call(K, 'GET', `/api/planner?from=${DAY}&to=${DAY}`)).j.events[0];
  check(done.state === 'bevestigd', 'Kraaien: the gig is bevestigd', done.state);
  await K.go('/planner/' + DAY.slice(0, 7));
  await K.until(`return !!document.querySelector('.pday[data-day="${DAY}"] .dn')`, 8000);
  await K.click(`.pday[data-day="${DAY}"] .dn`);
  check(await K.until(`return !!document.querySelector('.plev .plmed')`), 'planner: the gig marked Bemiddeling');
  await both(K, 'planner', '.plev', 'Planner');
  await K.ev(`document.querySelector('.plev .plmed a').click()`);
  check(await K.until(`return location.pathname.endsWith('/afspraak/${kev.id}')&&!!document.querySelector('#afAgreement[open] .afcard')`), 'planner: the card link opens the agreement on this specific gig');
  await K.go('/band/pot');
  check(await K.until(`return !document.getElementById('potGage')?.hidden&&document.getElementById('potGage').textContent.includes('400')`, 8000), 'Pot: Gage via bemiddeling, €400');
  await both(K, 'pot', '#potGage', 'Pot');
  await K.ev(`document.querySelector('#potGage [data-gacc="1"]').click()`);
  check(await toast(K, /gage staat in de pot/), 'accepted: "De gage staat in de pot"');
  check(await K.until(`return document.getElementById('potGage')?.hidden`), 'the proposal leaves Pot once accepted');
  const pe = sql(`SELECT amount || '|' || kind || '|' || category || '|' || description || '|' || (event_id IS NOT NULL) FROM pot_entries`);
  check(/^40000\|inkomst\|gage\|Gage via bemiddeling: Feest, Houten\|1$/.test(pe), 'the pot: a normal Gage line of €400 on the gig', pe);

  // Advance only this gig to Erna, leaving the mediated request and
  // planner handoff intact for the cancellation and retention checks below.
  const title = (await call(K, 'POST', '/api/songs', {body:'Title: Avondbrug\nComposer: Ria Vos\n\n[Refrein]\nG D\nHet schip vertrekt\n'})).j.id;
  const list = (await call(K, 'POST', '/api/setlists', {name:'Onze lijst',items:[{song:title,note:'Zachter'}]})).j.id;
  check((await call(K, 'GET', `/api/planner/events/${kev.id}/agreements`)).status===404, 'mediated gigs cannot acquire a second agreement');
  sql(`UPDATE events SET day='${iso(new Date(Date.now()-2*864e5))}',setlist_id=${list} WHERE id=${kev.id}`);
  await checkOrganiserSet(K, kev.id, 'Avondbrug — Ria Vos', SHOTS, 'bemiddeling');
  sql(`UPDATE events SET day='${DAY}',setlist_id=NULL WHERE id=${kev.id}`);

  // ---------- Olga deletes her request and her details (U39) ----------
  await O.go('/avond');
  check(await O.until(`return document.getElementById('avState')?.dataset.state==='rond'&&!!document.querySelector('[data-q=delete]')`, 8000), 'the status page offers Aanvraag verwijderen');
  await O.click('[data-q=delete]');
  const ask = await O.until(`const d=document.getElementById('avDelete');return !d.hidden&&d.textContent`);
  check(/naam, organisatie, telefoonnummer en e-mailadres/.test(ask) && /wensen/.test(ask) && /code/.test(ask) && /gaat dan niet door/.test(ask) && /Verwijderd door de organisator/.test(ask), 'it asks first and says what goes, and what bands see', ask);
  await both(O, 'delete', '#avDelete', 'Aanvraag verwijderen');
  await O.click('[data-q=delno]');
  check(await O.ev(`return document.getElementById('avDelete').hidden`) && sql(`SELECT name FROM evening_requests`) === 'Olga', 'Laten staan: nothing happens');
  await O.click('[data-q=delete]');
  await O.click('[data-q=delyes]');
  check(await O.until(`return document.getElementById('avState')?.dataset.state==='verwijderd'`, 8000), 'Verwijderd: the request and the details are gone');
  const off = (await medNotes())[0];
  check(off?.what === 'ingetrokken' && off.alert?.path === '/bemiddeling?aanvraag=' + kp[0].mediated && !/Olga|1234/.test(JSON.stringify(off)), 'Marit: the organiser called the evening off, in her bell', off);
  check(await O.ev(`return !localStorage.getItem('akkoord.avond')`) && (await call(O, 'POST', '/api/avond/status', { code })).status === 404, 'the code no longer works, and this browser forgot it');
  check(sql(`SELECT name || '|' || phone || '|' || place || '|' || wishes || '|' || (deleted_at IS NOT NULL) FROM evening_requests`) === '||||1', 'the stored name, phone, place and wishes are blank');
  await K.go('/afspraak/' + kev.id);
  check(await K.until(`return /Verwijderd door de organisator/.test(document.querySelector('#vAfspraak [data-deleted]')?.textContent||'')`, 8000), 'De Kraaien: "Verwijderd door de organisator"');
  await M.go('/bemiddeling');
  check(await M.until(`return /Verwijderd door de organisator/.test(document.querySelector('.medq')?.textContent||'')&&!/06 1234 5678/.test(document.getElementById('medWrap').textContent)`, 8000), 'Bemiddeling: the request shows it, without the phone');

  // ---------- the term passes: "Verlopen; gegevens gewist" (U73) ----------
  sql(`UPDATE evening_requests SET purged_at = deleted_at`);
  await K.go('/afspraak/' + kev.id);
  check(await K.until(`return /Verlopen; gegevens gewist/.test(document.querySelector('#vAfspraak [data-purged]')?.textContent||'')`, 8000), 'De Kraaien: "Verlopen; gegevens gewist"');
  await both(K, 'purged', '#vAfspraak [data-purged]', 'Expired agreement');
  await M.go('/bemiddeling');
  check(await M.until(`return /Verlopen; gegevens gewist/.test(document.querySelector('.medq')?.textContent||'')`, 8000), 'Bemiddeling: the request reads Verlopen; gegevens gewist');
  // A new committee inherits two active requests. No access to the
  // deleted request or combining by phone number, IP or organisation.
  await O.go('/avond');
  for(const town of ['Amersfoort','Zeist']){
    check(await O.until(`return !!document.querySelector('#avForm')`,8000),'form for '+town);
    await O.ev(`const f=document.querySelector('#avForm');f.elements.day.value=${JSON.stringify(DAY)};f.elements.town.value=${JSON.stringify(town)};f.elements.region.value='utrecht';f.elements.name.value='Olga';f.elements.phone.value='06 1234 5678';f.elements.adult.checked=true;f.requestSubmit()`);
    check(await O.until(`return !!document.querySelector('#avCode')`,15000),'sent request for '+town);
    await O.click('[data-q=status]');
    check(await O.until(`return !!document.querySelector('#avState')`),'open status for '+town);
    if(town==='Amersfoort') await O.click('[data-q=new]');
  }
  check(await O.ev(`return document.querySelector('#avRequests')?.options.length===2`),'both requests under one code');
  const old=await O.ev(`return localStorage.getItem('akkoord.avond')`);
  await O.ev(`const s=document.querySelector('#avRequests');s.selectedIndex=1;s.dispatchEvent(new Event('change'))`);
  check(await O.until(`return document.querySelector('#avH')?.closest('section')?.querySelector('p')?.textContent.includes('Amersfoort')`),'return to the first request');
  await O.click('#avOffer summary');
  await O.click('[data-q=offer]');
  const claim=await O.until(`return document.querySelector('#avOffered')?.textContent`);
  check(!!claim&&claim!==old,'fresh handover code');
  await both(O,'handover','#avOffer','Handover');
  const N=await newPage(BASE);
  await N.go('/avond');
  check(await N.until(`return !!document.querySelector('[data-q=claim]')`,8000),'new contact can claim on a fresh device');
  await N.click('[data-q=claim]');
  await both(N,'claim','#avClaim','Take over requests');
  await N.ev(`const f=document.querySelector('#avClaim');f.elements.claim.value=${JSON.stringify(claim)};f.elements.name.value='Noor';f.elements.phone.value='06 5555 1111';f.querySelector('[type=checkbox]').checked=true;f.requestSubmit()`);
  check(await N.until(`return !!document.querySelector('#avCode')`,8000),'the successor gets a private code');
  await N.click('[data-q=status]');
  check(await N.until(`return document.querySelector('#avRequests')?.options.length===2&&!document.querySelector('#avWrap').innerText.includes('Olga')`),'two requests without the prior contact');
  check((await call(O,'POST','/api/avond/status',{code:old})).status===404,'the original device loses access');
  finish();
} catch (e) { finish(e) }
