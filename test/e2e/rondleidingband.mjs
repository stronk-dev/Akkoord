// The band chapters of the tour (I20 design §3, row F13): 8 Plannen, 9 Het
// optreden, 10 Geld and 11 De band erin, end to end in an empty band (with
// examples marked Voorbeeld) and in a full band (real, no examples), at 390
// and 1440. During a chapter the network stays silent: no writing request
// but the tour's own progress (CDP log), no other host, no microphone. Kom
// je? (8.3) on an example date is answered in the browser only; on a real
// date the step is kijk and Nu echt answers it for real. 11.3 changes a real
// setting in the browser only and saves it after Nu echt. A step about
// something the band lacks (Verrekenen without anything to settle) is skipped
// and not counted. Nu echt opens the real action without examples.
// usage: node test/e2e/rondleidingband.mjs <base> <invite: empty band> <invite: full band>
import { page, check, finish, listeners, sleep } from './cdp.mjs';
import { mkdirSync, readFileSync } from 'node:fs';

const [base, emptyBand, fullBand] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const nl = JSON.parse(readFileSync(new URL('../../web/i18n/nl.json', import.meta.url)));
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? `{${k}}`);
// The fixture's ids (web/src/app/tourmockdata.ts: EX_BASE and up).
const B = 9007199254740000, EX = { rehearsal: B + 201, gig: B + 202 };
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) };
const present = sel => `return !!document.querySelector(${JSON.stringify(sel)})?.getClientRects().length`;
const click = async (p, sel, ms = 10000) => {
  if (!await p.until(present(sel), ms)) throw Error('Missing ' + sel + ' on ' + await p.ev('return location.pathname+location.search'));
  await p.click(sel);
};
const rect = sel => `(()=>{const r=document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect();return r&&[r.left,r.top,r.width,r.height].map(Math.round)})()`;
// A block taller than the room: the ring keeps to the part beside the card (tour.ts place()), so
// its edge may stop at the top bar or just past the card instead of at the block's own edge.
const ringAround = (p, sel) => p.until(`const rings=[...document.querySelectorAll('#appTour .tourRing')].filter(x=>!x.hidden);if(!rings.length)return false;return rings.some(r=>{const a=r.getBoundingClientRect();
  const c=document.querySelector('#appTour .tourCard')?.getBoundingClientRect();
  const byCard=edge=>!!c&&c.height>0&&Math.abs(edge)<=30;
  const els=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.getClientRects().length);
  return els.length>0&&els.every(e=>{const b=e.getBoundingClientRect();return b.left>=a.left-1&&b.right<=a.right+1&&(b.top>=a.top-1||a.top<=70||byCard(a.top-c.bottom))&&(b.bottom<=a.bottom+1||a.height>=60||byCard(c.top-a.bottom))})})`, 6000);
const NAME = { plannen: 'tour.chPlannen', optreden: 'tour.chOptreden', geld: 'tour.chGeld', band: 'tour.chBand' };

/** Wait until step idx of chapter ch is drawn and placed; the card names the chapter and n of total. */
async function step(p, ch, idx, n, total, w) {
  const count = fill(nl['tour.cardCount'], { chapter: nl[NAME[ch]], n, total });
  const ok = await p.until(`const d=document.querySelector('#appTour[data-step="${ch}.${idx}"][data-ready]');
    if(!d)return false;
    const card=d.querySelector('.tourCard'), b=card.getBoundingClientRect(), ring=d.querySelector('.tourRing');
    const r=ring.hidden?null:ring.getBoundingClientRect();
    const overlap=r&&b.left<r.right&&r.left<b.right&&b.top<r.bottom&&r.top<b.bottom;
    return !!r && !overlap && b.left>=0 && b.right<=innerWidth+1 && b.top>=0 && b.bottom<=innerHeight+1 &&
      d.querySelector('#tourCount').textContent===${JSON.stringify(count)} &&
      [...card.querySelectorAll('button')].filter(e=>e.offsetWidth).every(e=>e.offsetHeight>=44)`, 15000);
  check(!!ok, `${w} ${ch} step ${n} of ${total}: on screen, off the ring, the count, buttons of 44 px`,
    ok ? undefined : await p.ev(`const d=document.querySelector('#appTour');return [location.pathname+location.search,d?.dataset.step,d?.dataset.ready,d?.querySelector('#tourCount')?.textContent,${rect('#appTour .tourCard')},${rect('#appTour .tourRing')}]`));
  if (shots) await p.shot(`${shots}/band-${ch}-${w}-${idx}.png`);
  return !!ok;
}
const next = p => click(p, '#appTour [data-next]');
// A chapter ends: its examples go, and a view that still held one loads the page anew (F11).
// Do what ends it, then wait for that reload (or 5 s without one) before reading the page.
async function leaving(p, act) {
  await p.ev('window.__e2eKeep=1');
  await act();
  for (const end = Date.now() + 5000; Date.now() < end;) {
    let same = true;
    try { same = await p.ev('return window.__e2eKeep===1') } catch { same = false }
    if (!same) {
      for (const stop = Date.now() + 15000; Date.now() < stop;) {
        try { if (await p.ev(`return document.readyState==='complete'&&document.body.dataset.ready==='1'`)) return } catch { /* still loading */ }
        await sleep(200);
      }
      return;
    }
    await sleep(250);
  }
}
const cardText = p => p.ev(`return (document.querySelector('#appTour #tourTitle')?.textContent||'')+' | '+(document.querySelector('#appTour #tourText')?.textContent||'')`);
const vb = p => p.ev(`return document.querySelectorAll('.vbchip').length+(document.getElementById('vbStrip')?1:0)`);
async function open(p, ch) {
  await p.go('/ik');
  await p.until(present('#vIk.active'), 10000);
  // The book as a dialog: the line on Vandaag or [data-tour-start] opens it (Hulp shows the same list on its page, F18).
  await p.ev(`document.getElementById('probeStart')?.remove();const b=document.createElement('button');b.type='button';b.dataset.tourStart='';b.id='probeStart';b.textContent='Rondleiding';document.body.append(b);b.click()`);
  await click(p, `#tourBook [data-chapter=${ch}]`);
}

// The network during a chapter: every writing request and every other host.
const watched = new Map();
let muts = [], foreign = [];
async function watch(p, who) {
  await p.send('Network.enable');
  watched.set(p.sessionId, who);
  // A microphone or camera would ask getUserMedia: count it.
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `try{const g=navigator.mediaDevices&&navigator.mediaDevices.getUserMedia;if(g)navigator.mediaDevices.getUserMedia=function(){window.__gum=(window.__gum||0)+1;return g.apply(this,arguments)}}catch(e){}` });
}
listeners.add(m => {
  if (!watched.has(m.sessionId) || m.method !== 'Network.requestWillBeSent') return;
  const r = m.params.request, u = new URL(r.url);
  if (!/^(https?|wss?):$/.test(u.protocol)) return;
  if (u.origin !== new URL(base).origin) foreign.push(r.url);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method)) muts.push(r.method + ' ' + u.pathname.replace(/^\/api\/b\/[^/]+\//, '/api/'));
});
const silent = (where) => {
  const bad = muts.filter(m => m !== 'PUT /api/me/tour');
  check(bad.length === 0 && foreign.length === 0, `${where}: the network stayed silent (only the tour's own progress, no other host)`, { bad, foreign });
  muts = []; foreign = [];
};
// What the server holds, read without the example layer (no X-Akkoord-Client header).
const server = (p, path) => p.ev(`return (await fetch(${JSON.stringify(path)})).json()`);

try {
  // ======== An empty band (examples), Noor founds it on her phone ========
  const a = await page(base);
  await a.size(390, 844);
  await a.join(emptyBand, 'Noor');
  await watch(a, 'noor');
  const me = (await server(a, '/api/me')).id;

  // ---- 8 Plannen at 390 ----
  muts = []; foreign = [];
  await open(a, 'plannen');
  // 8.3 on a real date is skipped here (the band has none): five steps.
  await step(a, 'plannen', 0, 1, 5, 390);
  check(await ringAround(a, `#agList li.agrow[data-gig="${EX.rehearsal}"]`) && await a.ev(`return !!document.querySelector('#agList li.agrow[data-gig="${EX.rehearsal}"] .vbchip')`),
    '390 8.1: Komend lists the example rehearsal, marked Voorbeeld, with the ring around it', await a.ev(`return [location.pathname,document.querySelector('#agList')?.innerText.slice(0,200)]`));
  const t1 = await cardText(a);
  check([nl['agenda.upcoming'], nl['agenda.month'], nl['firstday.proposal'], nl['firstday.firm']].every(x => t1.includes(x)), '8.1 names Komend, Maand, Voorstel and Bevestigd as the app shows them', t1);
  await next(a);
  await step(a, 'plannen', 1, 2, 5, 390);
  check(await ringAround(a, '#plGrid [data-tour~=calendar]'), '390 8.2: the ring is around today in Maand');
  const t2 = await cardText(a);
  check(t2.includes(`kies ${nl['firstday.plan']}`) && t2.includes(nl['firstday.remind']), '8.2 names Plannen and Herinner', t2);
  await next(a);
  await step(a, 'plannen', 2, 3, 5, 390);
  check(await a.ev(`return document.querySelector('#appTour').dataset.kind==='probeer'&&location.pathname.endsWith('/afspraak/${EX.rehearsal}')`), '8.3 on the example rehearsal is a probeer step on its page');
  check(await a.until(`return document.querySelector('#tourTry')?.textContent.includes(${JSON.stringify(fill(nl['tour.plannen3Say'], { antwoorden: nl['onehome.answer'], kan: nl['agenda.can'] }))})`), '8.3 says: Tik Antwoorden en dan Kan.', await a.text('#tourTry'));
  // Kom je?'s one home is the day sheet (I09): the page's line opens it, the ring follows to its answers.
  check(await ringAround(a, '#vAfspraak [data-b=kom] .afkomline'), '8.3: the ring is around the Kom je? line on the date page');
  await click(a, '#vAfspraak [data-b=kom] .afkomline');
  check(await a.until(`return !!document.querySelector('#insp:not([hidden]) #inspB .plkom [data-tour~=komje] [data-ans=kan]')`, 6000), '8.3: the line opens the day sheet over the page, with Kom je?');
  check(await a.until(`const r=document.querySelector('#appTour .tourRing'),k=document.querySelector('#inspB .plkom [data-tour~=komje]');if(!r||r.hidden||!k)return false;const a=r.getBoundingClientRect(),b=k.getBoundingClientRect();return b.left>=a.left-1&&b.right<=a.right+1&&b.top>=a.top-1&&b.bottom<=a.bottom+1`, 4000),
    '8.3: the ring moves to the answers in the sheet', await a.ev(`return [${rect('#appTour .tourRing')},${rect('#inspB .plkom [data-tour~=komje]')}]`));
  await click(a, '#inspB .plkom [data-tour~=komje] [data-ans=kan]');
  check(await a.until(`return document.querySelector('#tourTry')?.textContent===${JSON.stringify(nl['tour.plannen3Done'])}&&document.querySelector('#inspB .plkom [data-tour~=komje] [data-ans=kan]')?.classList.contains('on')`),
    '8.3: Kan turns on and the card confirms it, in the example only', await a.text('#tourTry'));
  const real = await server(a, `/api/planner?from=${inDays(0)}&to=${inDays(60)}`);
  check((real.events ?? []).length === 0 && !(real.availability ?? []).some(x => x.member === me), 'the server has neither the example date nor the answer', real.availability);
  silent('8.1–8.3');
  await next(a);
  await step(a, 'plannen', 4, 4, 5, 390);
  // Both blocks are taller than the phone: the ring spans their width and covers the Repetitieplan where it shows.
  check(await a.until(`const r=document.querySelector('#appTour .tourRing');if(!r||r.hidden)return false;const a=r.getBoundingClientRect(),b=document.querySelector('#vAfspraak [data-b=agenda]').getBoundingClientRect();
    return b.left>=a.left-1&&b.right<=a.right+1&&a.top<b.bottom&&b.top<a.bottom&&a.height>=60`, 6000), '390 8.4: the ring takes in the Repetitieplan', await a.ev(`return [${rect('#appTour .tourRing')},${rect('#vAfspraak [data-b=agenda]')},${rect('#vAfspraak [data-b=needs]')}]`));
  check(await a.until(`const t=document.querySelector('#vAfspraak [data-b=agenda]')?.innerText||'';return t.includes('Nachtbus')&&t.includes('Fietsen')`) &&
    await a.until(`return (document.querySelector('#vAfspraak [data-b=needs] .ndLines')?.textContent||'').toLowerCase().includes('basversterker')`),
    '390 8.4: the Repetitieplan holds Nachtbus and Fietsen, Wat we nodig hebben the bass amplifier', await a.ev(`const n=document.querySelector('#vAfspraak [data-b=needs]');return [n?.querySelector('.ndLines')?.outerHTML.slice(0,300),(n?.textContent||'').replace(/\\s+/g,' ').slice(100,400)]`));
  await next(a);
  await step(a, 'plannen', 5, 5, 5, 390);
  check(await ringAround(a, '[data-tour~=meerdere-dagen]'), '390 8.5: the ring is around Meerdere dagen');
  const t5 = await cardText(a);
  check(t5.includes(nl['firstday.range']) && t5.includes(nl['firstday.subscribe']) && t5.includes(nl['firstday.myCalendar']), '8.5 names Meerdere dagen and Ik → Agenda → In je eigen agenda', t5);
  const nuEcht = fill(nl['tour.cardReal'], { action: nl['tour.plannenRealPlan'] });
  check(await a.ev(`return document.querySelector('#appTour [data-real]')?.textContent===${JSON.stringify(nuEcht)}`), 'the last step offers Nu echt: plan de eerste repetitie', await a.text('#appTour .tcEnd'));
  silent('8.4–8.5');
  await leaving(a, () => click(a, '#appTour [data-real]'));
  check(await a.until(`return !document.querySelector('#appTour')&&/\\/planner/.test(location.pathname)&&!!document.querySelector('#plForm')`, 15000) && await vb(a) === 0,
    'Nu echt opens the real planning form, without examples', await a.ev(`return [location.pathname+location.search,document.querySelectorAll('.vbchip').length]`));
  check(!muts.some(m => m === 'PUT /api/planner/availability'), 'the example answer was never sent, also not afterwards', muts);
  muts = []; foreign = [];

  // ---- 9 Het optreden at 390 ----
  await open(a, 'optreden');
  await step(a, 'optreden', 0, 1, 5, 390);
  check(await a.until(`const t=document.querySelector('#vAfspraak [data-b=draaiboek]')?.innerText||'';return t.includes('18:30')&&t.includes('19:00')`) && await ringAround(a, '#vAfspraak [data-b=draaiboek]'),
    '390 9.1: the ring is around the example gig’s Draaiboek with load-in and soundcheck', await a.ev(`const R=e=>{if(!e)return null;const b=e.getBoundingClientRect();return [b.left,b.top,b.right,b.bottom].map(Math.round)};return {ring:R(document.querySelector('#appTour .tourRing')),els:[...document.querySelectorAll('#vAfspraak [data-b=draaiboek]')].map(e=>[e.getClientRects().length,R(e),e.parentElement?.className]),step:document.querySelector('#appTour')?.dataset.step,vw:innerWidth,sw:document.documentElement.scrollWidth}`));
  await next(a);
  await step(a, 'optreden', 1, 2, 5, 390);
  const t92 = await cardText(a);
  // F22: the tasks are the Crew block on the gig's own page, not behind the day sheet's Meer.
  check(t92.includes(nl['onehome.crew']) && !t92.includes(nl['firstday.more']) && await a.ev(`return location.pathname.includes('/afspraak/')`), '9.2 stands on the gig page and names its Crew block', t92);
  check(await a.ev(`return !document.querySelector('#vAfspraak.active [data-b=crew]:not([hidden])')||!!document.querySelector('#appTour .tourRing')`), '9.2: the ring is on the Crew block when the page shows it');
  await next(a);
  await step(a, 'optreden', 2, 3, 5, 390);
  check(await ringAround(a, '[data-tour~=techniek-link]') && (await cardText(a)).includes(nl['uiOpnames.nieuweLinkVoorDeTechniek']), '390 9.3: the ring is around Nieuwe link voor de techniek, and the card names it');
  await next(a);
  await step(a, 'optreden', 3, 4, 5, 390);
  check(await ringAround(a, '#bGear .gearCard') && await a.ev(`const v=document.querySelector('#vBand.active');return !!v&&v.innerText.includes('Basversterker')&&[...v.querySelectorAll('.vbchip')].some(c=>c.getClientRects().length)`), '390 9.4: Spullen shows the example amplifier, marked Voorbeeld, ringed');
  await next(a);
  await step(a, 'optreden', 4, 5, 5, 390);
  check(await ringAround(a, `#vAfspraak [data-inval="${EX.gig}"] [data-iv=open]`), '390 9.5: the ring is around Invaller zoeken on the example gig',
    await a.ev(`return document.querySelector('#vAfspraak [data-inval]')?.outerHTML.slice(0,300)`));
  silent('9.1–9.5');
  await leaving(a, () => click(a, '#appTour [data-real]'));
  check(await a.until(`return !document.querySelector('#appTour')&&!!document.querySelector('#plForm')`, 15000) && await vb(a) === 0, 'Nu echt: plan een optreden opens the real form, without examples');
  muts = []; foreign = [];

  // ---- 10 Geld at 1440 ----
  await a.size(1440, 900);
  await open(a, 'geld');
  await step(a, 'geld', 0, 1, 3, 1440);
  check(await ringAround(a, '#potBal') && await a.until(`return (document.querySelector('#vBand')?.innerText||'').includes('Gage Voorbeeldzaal')`), '1440 10.1: the pot with the example lines, the ring around Wie krijgt wat');
  await next(a);
  await step(a, 'geld', 1, 2, 3, 1440);
  check(await ringAround(a, '[data-tour~=pot-nieuw]'), '1440 10.2: the ring is around Gage of inkomst and Kosten');
  await next(a);
  await step(a, 'geld', 2, 3, 3, 1440);
  check(await ringAround(a, '#potSettle') && (await cardText(a)).includes(nl['settle.go']), '1440 10.3: the ring is around Verrekenen');
  check(await a.ev(`return !document.querySelector('#appTour [data-real]')?.offsetWidth&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.cardDone'])}`), 'Geld ends with Klaar only');
  await leaving(a, () => next(a));
  check(await a.until(`return !document.querySelector('#appTour')`) && await a.until(`return document.querySelectorAll('.vbchip').length===0&&!document.getElementById('vbStrip')`, 8000), 'Klaar: no example is left');
  silent('10');

  // ---- 11 De band erin at 1440 ----
  const before = await server(a, '/api/me');
  await open(a, 'band');
  await step(a, 'band', 0, 1, 3, 1440);
  check(await ringAround(a, '[data-tour~=uitnodigen]'), '1440 11.1: the ring is around the invite box');
  const t111 = await cardText(a);
  check([nl['uiBand.uitnodigenAls'], nl['landing.whoLid'], nl['firstday.sub'], nl['gigsub.fan']].every(x => t111.includes(x)), '11.1 names Uitnodigen als, Lid, Invaller, Aanhang', t111);
  // Nobody waits in a new band: Wacht op jullie is not on the page, so its step is left out (F22),
  // never a card about it over the links.
  await next(a);
  await step(a, 'band', 2, 2, 3, 1440);
  check(await a.ev(`return document.querySelector('#appTour').dataset.kind==='probeer'`), '11.3 is a probeer step');
  const zang = '#prRoles [data-instrument=zang][data-choice=sometimes]';
  const was = await a.ev(`return document.querySelector('#prRoles [data-instrument=zang].on')?.dataset.choice`);
  await click(a, was === 'sometimes' ? '#prRoles [data-instrument=zang][data-choice=usual]' : zang);
  const want = was === 'sometimes' ? 'usual' : 'sometimes';
  check(await a.until(`return document.querySelector('#tourTry')?.textContent===${JSON.stringify(nl['tour.band3Done'])}&&document.querySelector('#prRoles [data-instrument=zang].on')?.dataset.choice==='${want}'`),
    '11.3: the choice shows at once and the card confirms it', await a.text('#tourTry'));
  const mid = await server(a, '/api/me');
  check(JSON.stringify(mid.roles ?? []) === JSON.stringify(before.roles ?? []) && JSON.stringify(mid.usual ?? []) === JSON.stringify(before.usual ?? []), '11.3: the server still has the old roles (nothing saved before Nu echt)', [before.roles, mid.roles]);
  silent('11.1–11.3');
  await next(a);
  await step(a, 'band', 3, 3, 3, 1440);
  check(await ringAround(a, '#kroniekH'), '1440 11.4: the ring takes in the Kroniek');
  const t114 = await cardText(a);
  check([nl['bandset.history'], nl['bandset.stats']].every(x => t114.includes(x)), '11.4 names Kroniek and Statistiek', t114);
  silent('11.4');
  await leaving(a, () => click(a, '#appTour [data-real]'));
  check(await a.until(`return !document.querySelector('#appTour')&&/\\/band\\/leden/.test(location.pathname)&&!!document.querySelector('#lnInvite')?.getClientRects().length`, 15000), 'Nu echt: the Leden tab with Uitnodigen');
  const after = await a.until(`const m=await (await fetch('/api/me')).json();return ${want === 'sometimes' ? `m.roles?.includes('zang')&&!m.usual?.includes('zang')` : `m.usual?.includes('zang')`}&&m`, 8000);
  check(!!after && muts.includes('PUT /api/planner/roles'), '11.3 is saved after Nu echt', [after?.roles, after?.usual, muts]);
  check(await a.ev(`return (await (await fetch('/api/me/tour')).json()).chapters.filter(c=>c.done_at).map(c=>c.chapter).sort().join()`) === 'band,geld,optreden,plannen', 'the four chapters are done in the account');
  check(await a.ev('return window.__gum||0') === 0, 'no microphone was asked for');

  // ======== A full band (real, no examples), Sam at 1440 then 390 ========
  const b = await page(base);
  await b.size(1440, 900);
  await b.join(fullBand, 'Sam');
  await watch(b, 'sam');
  const seeded = [];
  const post = async (path, body, method = 'POST') => {
    const r = await b.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})});return {s:r.status,j:await r.json().catch(()=>null)}`);
    seeded.push(method + ' ' + path + ' ' + r.s + (r.s >= 300 ? ' ' + JSON.stringify(r.j) : ''));
    return r.j ?? {};
  };
  const reh = await post('/api/planner/events', { day: inDays(5), part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenhok Noord', state: 'voorstel' });
  const gig = await post('/api/planner/events', { day: inDays(12), part: 'avond', kind: 'optreden', start: '21:00', place: 'De Kelder', state: 'bevestigd', details: { load_in: '18:00', soundcheck: '19:15' } });
  const meB = (await server(b, '/api/me')).id;
  await post('/api/pot/entries', { kind: 'kosten', day: inDays(0), description: 'Zaalhuur', holder: meB, event: reh.id, category: 'oefenruimte', amount: 5000, split: 'equal', shares: [{ member: meB }] });
  await post('/api/gear', { action: 'add', item: 0, base: 0, loan: 0, name: 'Zangmicrofoon', band: true });
  await post('/api/stageplot', { body: { items: [{ k: 'drums', x: 50, y: 20 }], inputs: [{ ch: 1, src: 'Kick', mic: 'Beta 52' }] }, rev: 0 }, 'PUT');
  check(!!reh.id && !!gig.id && seeded.every(x => / 20\d/.test(x)), 'the full band has a rehearsal, a gig, a pot line, gear and a stage plot of its own', seeded);
  muts = []; foreign = [];

  // ---- 8 Plannen at 1440: real dates, 8.3 is kijk ----
  await open(b, 'plannen');
  await step(b, 'plannen', 0, 1, 5, 1440);
  check(await ringAround(b, `#plGrid .pday[data-day="${inDays(5)}"]`) && await vb(b) === 0, '1440 8.1: Maand with the band’s own rehearsal ringed, no example anywhere');
  await next(b);
  await step(b, 'plannen', 1, 2, 5, 1440);
  await next(b);
  await step(b, 'plannen', 3, 3, 5, 1440);
  check(await b.ev(`return document.querySelector('#appTour').dataset.kind==='kijk'&&location.pathname.endsWith('/afspraak/${reh.id}')`) && await ringAround(b, '#vAfspraak [data-b=kom] .afkomline'),
    '1440 8.3 on a real date: kijk, the ring around the Kom je? line on its own page', await b.ev(`return [document.querySelector('#appTour')?.dataset.kind,location.pathname,${rect('#appTour .tourRing')},${rect('#vAfspraak [data-b=kom] .afkomline')},${rect('#appTour .tourCard')}]`));
  await next(b);
  await step(b, 'plannen', 4, 4, 5, 1440);
  await next(b);
  await step(b, 'plannen', 5, 5, 5, 1440);
  check(await b.ev(`return document.querySelector('#appTour [data-real]')?.textContent===${JSON.stringify(fill(nl['tour.cardReal'], { action: nl['tour.plannenRealAnswer'] }))}`), 'on a real date Nu echt says: zeg of je komt');
  check(await vb(b) === 0, 'the full band never shows an example');
  silent('full band, 8');
  await leaving(b, () => click(b, '#appTour [data-real]'));
  check(await b.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/afspraak/${reh.id}')&&!!document.querySelector('#insp:not([hidden]) #inspB .plkom [data-ans=kan]')?.getClientRects().length`, 15000), 'Nu echt opens Kom je? on the real rehearsal: its day sheet over the page (I09)');
  await click(b, '#inspB .plkom [data-ans=kan]');
  check(await b.until(`const r=await (await fetch('/api/planner?from=${inDays(0)}&to=${inDays(30)}')).json();return (r.availability||[]).some(x=>x.member===${meB}&&x.day==='${inDays(5)}'&&x.answer==='kan')`, 8000),
    'after Nu echt, Kan is saved for real');
  muts = []; foreign = [];

  // ---- 10 Geld at 390: nothing to settle, so Verrekenen is skipped and not counted ----
  await b.size(390, 844);
  await open(b, 'geld');
  await step(b, 'geld', 0, 1, 2, 390);
  check(await b.until(`return (document.querySelector('#vBand')?.innerText||'').includes('Zaalhuur')`) && await vb(b) === 0, '390 10.1: the band’s own pot, no example',
    await b.ev(`return [document.querySelectorAll('.vbchip').length,!!document.getElementById('vbStrip'),(document.querySelector('#vBand')?.innerText||'').replace(/\\s+/g,' ').slice(0,300)]`));
  await next(b);
  await step(b, 'geld', 1, 2, 2, 390);
  await next(b);
  check(await b.until(`return !document.querySelector('#appTour')`), 'the chapter ends after two steps');
  silent('full band, 10');

  // ---- 9 Het optreden at 390: the band’s own gig ----
  await open(b, 'optreden');
  await step(b, 'optreden', 0, 1, 5, 390);
  check(await b.until(`return location.pathname.endsWith('/afspraak/${gig.id}')&&(document.querySelector('#vAfspraak [data-b=draaiboek]')?.textContent||'').includes('19:15')`) && await vb(b) === 0, '390 9.1: the Draaiboek of the band’s own gig',
    await b.ev(`return [location.pathname,document.querySelectorAll('.vbchip').length,!!document.getElementById('vbStrip'),(document.querySelector('#vAfspraak [data-b=draaiboek]')?.textContent||'').replace(/\\s+/g,' ').slice(0,300)]`));
  for (const [i, n] of [[1, 2], [2, 3], [3, 4], [4, 5]]) { await next(b); await step(b, 'optreden', i, n, 5, 390) }
  check(await vb(b) === 0, '390 9.2–9.5 on real data, no example', await b.ev(`return [location.pathname,[...document.querySelectorAll('.vbchip')].map(c=>c.parentElement?.textContent.slice(0,60)),!!document.getElementById('vbStrip')]`));
  silent('full band, 9');
  await click(b, '#appTour [data-later]').catch(() => b.ev(`document.querySelector('#appTour .tourStrip [data-later],#appTour [data-later]')?.click()`));
  check(await b.until(`return !document.querySelector('#appTour')`), 'Later verder leaves the chapter');
  check(await b.ev('return window.__gum||0') === 0, 'no microphone was asked for');
  finish();
} catch (e) { finish(e) }
