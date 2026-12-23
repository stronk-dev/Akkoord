// Browser test of Wie betaalde wat (DESIGN §10.7, UX §4p). De Wolven host an
// open jam tonight; Sanne and Kees (Koperkapel) play. In the event's Kosten
// section Sanne enters the pizza: € 48 for four people from two bands, by
// weights 2, 2, 1, 1, with the euros per person live (and the cents adding
// up). Kees sees what he owes in Ik → Wie betaalde wat and records a
// Betaling; Sanne confirms it (klopt). Lars's band lowers its red flag and
// Lars sees the flag with the suggested payment, which fills in a Betaling.
// Lars adds strings and a cab from Ik → Wie betaalde wat, at no event (J36).
// Piet (Koperkapel, not at the jam) sees no Kosten and gets a 404.
// usage: node test/e2e/wbw.mjs <baseURL> <newWolven> <newKoperkapel> <directWolven> <directKoperkapel> <directKoperkapel> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIR_W, DIR_K1, DIR_K2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const page = () => newPage(BASE);
const W = 'de-wolven', K = 'koperkapel';
const SHOTS = process.env.WBW_SHOTS || process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = iso(new Date());
const per = (p, id) => p.ev(`return document.querySelector('#scCosts [data-per="${id}"]')?.textContent??''`);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
const cents = t => Math.round(+t.replace(/[^\d,]/g, '').replace(',', '.') * 100);

try {
  const L = await page(), J = await page(), S = await page(), Kp = await page(), P = await page();
  for (const p of [L, J, S, Kp, P]) await visible(p);
  await L.join(NEW_W, 'Lars');
  await S.join(NEW_K, 'Sanne');
  await J.join(DIR_W, 'Joris');
  await Kp.join(DIR_K1, 'Kees');
  await P.join(DIR_K2, 'Piet');
  for (const n of ['Sanne', 'Kees', 'Piet']) cli('trust', '-account', acct(n), '-lift-probation');
  const id = async p => (await call(p, 'GET', '/api/me')).j.id;
  const [lars, joris, sanne, kees] = [await id(L), await id(J), await id(S), await id(Kp)];

  // ---------- the jam: De Wolven host, Sanne and Kees play ----------
  const ev = (await call(L, 'POST', '/api/planner/events', { day: TODAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'Oefenhok' })).j;
  const put = await call(L, 'PUT', `/api/scene/events/${ev.id}`, { visibility: 'hub', kind: 'jam', region: 'Utrecht', instruments: { gitaar: 0 } });
  check(put.status === 200, 'setup: the jam is on the scene', put);
  for (const p of [S, Kp]) check((await call(p, 'PUT', `/api/scene/events/${ev.id}/rsvp`, { category: 'meespelen', instrument: 'gitaar', rules: true })).status === 200, 'setup: signed up to play');

  // ---------- Sanne: the pizza, by weights ----------
  await S.size(1280, 1500);
  await S.go(`/b/${K}/scene/${ev.id}`);
  check(await S.until(`return !document.getElementById('scCosts')?.hidden&&!!document.querySelector('#scCosts [data-w=new]')`, 10000), 'event page: a Kosten section for who was there');
  await S.click('#scCosts [data-w=new]');
  await S.until(`return !!document.querySelector('#scCosts .wbwform')`);
  const ppl = await S.ev(`return [...document.querySelectorAll('#scCosts [data-p]')].map(li=>+li.dataset.p).sort((a,b)=>a-b).join(',')`);
  check(ppl === [lars, joris, sanne, kees].sort((a, b) => a - b).join(','), 'form: the host band and the players from Koperkapel can be ticked', ppl);
  check(await S.ev(`return document.querySelector('#scCosts [name=payer]').value`) === String(sanne), 'form: paid by me, by default');
  await S.type('#scCosts [name=description]', 'Pizza na de jam');
  await S.type('#scCosts [name=amount]', '48');
  check(await per(S, lars) === '€ 12,00' && await per(S, kees) === '€ 12,00', 'live: equal by default, € 12,00 each', [await per(S, lars), await per(S, kees)]);
  // Sanne and Kees 2, Lars and Joris 1 (they left early).
  for (const m of [sanne, kees]) await S.click(`#scCosts [data-p="${m}"] [data-w=up]`);
  const w = await S.ev(`return [...document.querySelectorAll('#scCosts [data-p] output')].map(o=>o.textContent).join(',')`);
  check(w.split(',').filter(x => x === '2').length === 2 && w.split(',').filter(x => x === '1').length === 2, 'stepper: two at 2, two at 1', w);
  const amounts = {};
  for (const m of [lars, joris, sanne, kees]) amounts[m] = await per(S, m);
  check(amounts[sanne] === '€ 16,00' && amounts[kees] === '€ 16,00' && amounts[lars] === '€ 8,00' && amounts[joris] === '€ 8,00', 'live: € 16, € 16, € 8, € 8', amounts);
  check((await S.text('#wbwSum')).includes('Samen € 48,00'), 'live: adds up to € 48,00', await S.text('#wbwSum'));
  // Odd cents: € 48,01 still adds up to the cent.
  await S.type('#scCosts [name=amount]', '48,01');
  let sum = 0;
  for (const m of [lars, joris, sanne, kees]) sum += cents(await per(S, m));
  check(sum === 4801 && (await S.text('#wbwSum')).includes('€ 48,01'), 'live: € 48,01 splits to the cent', sum);
  await S.type('#scCosts [name=amount]', '48');
  // A half step exists too (½), and back.
  await S.click(`#scCosts [data-p="${lars}"] [data-w=dn]`);
  check(await S.ev(`return document.querySelector('#scCosts [data-p="${lars}"] output').textContent`) === '½', 'stepper: ½');
  await S.click(`#scCosts [data-p="${lars}"] [data-w=up]`);
  if (SHOTS) { await sleep(200); await S.ev(`document.getElementById('scCosts').scrollIntoView()`); await S.shot(`${SHOTS}/wbw-form.png`) }
  await S.ev(`document.querySelector('#scCosts .wbwform').requestSubmit()`);
  check(await S.until(`return !document.querySelector('#scCosts .wbwform')&&document.querySelector('#scCosts .wbwx')?.textContent.includes('Pizza na de jam')`), 'saved: the pizza is in the Kosten list');
  const line = await S.ev(`return document.querySelector('#scCosts .wbwx').textContent.replace(/\\s+/g,' ')`);
  check(line.includes('€ 48,00') && line.includes('je krijgt € 32,00') && line.includes('Lars € 8,00'), 'list: the amount, my part and everyone\'s', line);

  // ---------- Kees: what he owes, a bell notice, and a Betaling ----------
  const ns = (await call(Kp, 'GET', '/api/notices')).j ?? [];
  check(ns.some(n => n.kind === 'scene-wbw' && n.what === 'expense'), 'Kees: a bell notice for the expense', ns.map(n => n.kind));
  await Kp.go(`/b/${K}/ik/wiebetaaldwat`);
  check(await Kp.until(`return document.querySelector('#ikTabs a[data-tab=wiebetaaldwat].on')&&document.querySelector('#wbwPeople li[data-m="${sanne}"]')?.textContent.includes('Jij geeft nog € 16,00')`, 10000), 'Kees: Ik → Wie betaalde wat, he gives Sanne € 16,00, in words');
  check(await Kp.ev(`const li=document.querySelector('#wbwPeople li[data-m="${sanne}"]');return li.classList.contains('gives')&&!!li.querySelector('.wbwbarl i')&&!li.querySelector('.wbwbarr i')`), 'Kees: the bar for Sanne points to "jij geeft"');
  check((await Kp.text('#wbwTotal')).includes('Je geeft in totaal nog € 16,00'), 'Kees: the overall total');
  check(await Kp.ev(`return !!document.querySelector('#wbwList a[href="/scene/${ev.id}"]')&&!document.querySelector('#wbwList a[href*="/repetitie/"]')`),'cross-band costs retain their Scene link');
  // E53: Kees owes Sanne and she has no number: his line says so; her page asks. Once she adds one, only
  // Kees (who owes her) sees it under her line, with Kopieer, the amount and "Wie betaalde wat".
  check(await Kp.ev(`return /Sanne heeft geen rekeningnummer ingevuld/.test(document.querySelector('#wbwPeople li[data-m="${sanne}"]').textContent)&&!document.querySelector('#wbwPeople .paybox')`), 'E53 Kees: Sanne has no number yet, so he asks her');
  await S.go(`/b/${K}/ik/wiebetaaldwat`);
  check(await S.until(`return !!document.querySelector('#wbwTotal .payask a[href="/ik/profiel#prIban"]')&&!document.querySelector('.paybox')`, 10000), 'E53 Sanne is owed: Wie betaalde wat asks for her account number, shows her no block');
  check((await call(S, 'PUT', '/api/me/rekening', { iban: 'BE68 5390 0754 7034', name: 'S. Peeters' })).status === 200, 'E53 Sanne adds her number');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await Kp.size(w, h);
    await Kp.go(`/b/${K}/ik/wiebetaaldwat`);
    const box = await Kp.until(`const b=document.querySelector('#wbwPeople li[data-m="${sanne}"] .paybox');return b&&{t:b.textContent.replace(/\\s+/g,' '),copies:[...b.querySelectorAll('[data-copy]')].map(x=>x.dataset.copy),fits:document.documentElement.scrollWidth<=innerWidth+1&&b.scrollWidth<=b.clientWidth+1}`, 10000);
    check(box && box.t.includes('BE68 5390 0754 7034') && box.t.includes('S. Peeters') && box.t.includes('€ 16,00') && box.fits && JSON.stringify(box.copies) === JSON.stringify(['BE68539007547034', '16,00', 'Wie betaalde wat']), `E53 Kees at ${w}: Sanne's number under her line, with Kopieer, the amount and the description`, box);
    if (SHOTS) { await Kp.ev(`document.querySelector('#wbwPeople').scrollIntoView({block:'center'})`); await sleep(250); await Kp.shot(`${SHOTS}/e53-wbw-${w}.png`) }
  }
  await Kp.size(1280, 900);
  await S.go(`/b/${K}/ik/wiebetaaldwat`);
  check(await S.until(`return !!document.querySelector('#wbwPeople')&&!document.querySelector('.paybox')&&!document.querySelector('.payask')`, 10000), 'E53 Sanne, who is owed: no block, and no ask now');
  check(!/BE68/.test(JSON.stringify((await call(P, 'GET', '/api/wbw')).j ?? '')), 'E53 Piet, who owes her nothing, never gets Sanne\'s number');
  await Kp.click(`#wbwPeople li[data-m="${sanne}"] [data-w=fill]`);
  check(await Kp.until(`return document.querySelector('#wbwPayForm [name=amount]')?.value==='16,00'&&document.querySelector('#wbwPayForm [name=other]').value==='${sanne}'`), 'Kees: Betaling invullen prefills € 16,00 to Sanne');
  await Kp.ev(`document.getElementById('wbwPayForm').requestSubmit()`);
  check(await Kp.until(`return document.querySelector('#wbwPay [data-pay]')?.textContent.includes('wacht op de ander')&&!document.querySelector('#wbwPeople li[data-m="${sanne}"]')`), 'Kees: the Betaling waits for Sanne, and his balance is square');
  check(await Kp.ev(`const t=document.getElementById('wbwTotal');return t?.tagName==='P'&&t.textContent.includes('Alles verrekend')&&!document.getElementById('wbwPeople')`), 'Kees: square with everyone is one line, "Alles verrekend"', await Kp.ev(`return document.getElementById('wbwTotal')?.outerHTML.slice(0,200)`));
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await Kp.size(w, h); await sleep(250);
    check(await Kp.ev(`return document.scrollingElement.scrollWidth<=innerWidth+1`), `Kees: "Alles verrekend" fits at ${w}`);
    if (SHOTS) await Kp.shot(`${SHOTS}/wbw-quits-${w}.png`);
  }
  await Kp.size(1280, 900);

  // ---------- Sanne confirms ----------
  await S.go(`/b/${K}/ik/wiebetaaldwat`);
  check(await S.until(`return document.querySelector('#wbwConfirm [data-pay]')?.textContent.includes('Kees')`, 10000), 'Sanne: "Klopt dit?" with Kees\'s Betaling');
  if (SHOTS) { await sleep(200); await S.shot(`${SHOTS}/wbw-betaling.png`) }
  await S.click('#wbwConfirm [data-w=klopt]');
  check(await S.until(`return !document.getElementById('wbwConfirm')&&document.querySelector('#wbwPay [data-pay]')?.textContent.includes('klopt')`), 'Sanne: klopt');
  const sb = await S.ev(`return [...document.querySelectorAll('#wbwPeople li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim())`);
  check(sb.length === 2 && sb.every(t => t.includes('Jij krijgt nog € 8,00')), 'Sanne: she still gets € 8,00 from Lars and from Joris, in words', sb);
  check(await S.ev(`return [...document.querySelectorAll('#wbwPeople li')].every(l=>l.classList.contains('gets')&&l.querySelector('.wbwbarr i'))`), 'Sanne: both bars point to "jij krijgt"');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await S.size(w, h); await sleep(250);
    await S.ev(`document.getElementById('wbwTotal')?.scrollIntoView({block:'start'})`);
    check(await S.ev(`const b=document.querySelector('#wbwPeople li .wbwbar').getBoundingClientRect();return document.scrollingElement.scrollWidth<=innerWidth+1&&b.width>=100`), `Sanne: the rows and bars fit at ${w}`);
    if (SHOTS) await S.shot(`${SHOTS}/wbw-people-${w}.png`);
  }
  await S.size(1280, 1500);
  const kn = (await call(Kp, 'GET', '/api/notices')).j ?? [];
  check(kn.some(n => n.kind === 'scene-wbw' && n.what === 'klopt'), 'Kees: a notice that it klopt');

  // ---------- the red flag: De Wolven flag from € 5 ----------
  await L.size(1280, 1500);
  await L.go(`/b/${W}/ik/wiebetaaldwat`);
  check(await L.until(`return !!document.querySelector('#wbwTotal')&&!document.getElementById('wbwRed')`, 10000), 'Lars: € 8,00 is under the default flag of € 30');
  await L.ev(`document.getElementById('wbwRedSet').open=true`);
  await L.type('#wbwRedForm [name=cents]', '5');
  await L.ev(`document.getElementById('wbwRedForm').requestSubmit()`);
  check(await L.until(`return document.getElementById('wbwRed')?.textContent.includes('Jij betaalt € 8,00 aan Sanne')`), 'Lars: red flag with the suggested payment', await L.ev(`return document.getElementById('wbwTotal')?.textContent`));
  if (SHOTS) { await sleep(200); await L.shot(`${SHOTS}/wbw-overview.png`) }
  await L.click('#wbwRed [data-w=fill]');
  check(await L.until(`return document.querySelector('#wbwPayForm [name=amount]')?.value==='8,00'&&document.querySelector('#wbwPayForm [name=dir]:checked')?.value==='1'`), 'red flag: offers the Betaling, filled in');

  // ---------- Lars: a cost at no event, from Ik (J36) ----------
  // Strings and a cab for Joris and himself: the event's Uitgave form in Ik → Wie betaalde wat, the evening optional.
  for (const [w, h] of [[390, 844], [1280, 1500]]) {
    await L.size(w, h);
    await L.go(`/b/${W}/ik/wiebetaaldwat`);
    check(await L.until(`return !document.getElementById('wbwAdd')?.hidden&&!!document.querySelector('#wbwAdd [data-w=new]')`, 10000), `Lars ${w}: Ik → Wie betaalde wat offers Uitgave toevoegen`);
    if (SHOTS) { await L.ev(`document.getElementById('wbwAdd').scrollIntoView()`); await L.shot(`${SHOTS}/wbw-ik-add-${w}.png`) }
  }
  await L.click('#wbwAdd [data-w=new]');
  check(await L.until(`return !!document.querySelector('#wbwAdd .wbwform [name=ev]')&&document.querySelector('#wbwAdd [name=ev]').value==='0'&&!!document.querySelector('#wbwAdd [name=day]')`), 'form: Geen avond by default, with a date');
  const opts = await L.ev(`return [...document.querySelectorAll('#wbwAdd [name=ev] option')].map(o=>o.value)`);
  check(opts.includes(String(ev.id)), 'form: the band\'s evenings to pick from', opts);
  const free = await L.ev(`return [...document.querySelectorAll('#wbwAdd [data-p]')].map(li=>+li.dataset.p).sort((a,b)=>a-b).join(',')`);
  check(free === [lars, joris].sort((a, b) => a - b).join(','), 'form, no evening: the band\'s own people', free);
  await L.type('#wbwAdd [name=description]', 'Snaren en een taxi');
  await L.type('#wbwAdd [name=amount]', '30');
  // Picking the jam brings its players; back to Geen avond keeps what was typed.
  await L.ev(`const s=document.querySelector('#wbwAdd [name=ev]');s.value='${ev.id}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.until(`return document.querySelectorAll('#wbwAdd [data-p]').length===4&&!document.querySelector('#wbwAdd [name=day]')&&document.querySelector('#wbwAdd [name=description]').value==='Snaren en een taxi'`), 'form: at the jam, its players too, what was typed stays');
  await L.ev(`const s=document.querySelector('#wbwAdd [name=ev]');s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.until(`return document.querySelectorAll('#wbwAdd [data-p]').length===2&&!!document.querySelector('#wbwAdd [name=day]')`), 'form: back to Geen avond');
  await L.ev(`document.querySelector('#wbwAdd .wbwform').requestSubmit()`);
  check(await L.until(`return !document.querySelector('#wbwAdd .wbwform')&&[...document.querySelectorAll('#wbwList .wbwx')].some(x=>x.textContent.includes('Snaren en een taxi')&&x.textContent.includes('De Wolven'))`, 10000), 'saved: in Ik\'s list, with its day and band');
  const jo = (await call(J, 'GET', '/api/wbw')).j?.overview;
  check(jo?.expenses.some(x => x.description === 'Snaren en een taxi' && !x.event && x.mine === -1500), 'Joris: his € 15,00 share, at no event', jo?.expenses);
  // E52: costs among De Wolven's own people count in the band's running balance (Band → Pot, Verrekenen), not between people here.
  check(jo?.bands?.length === 1 && jo.bands[0].name === 'De Wolven' && jo.bands[0].balance === -1500 && !jo.people.some(p => p.member === lars), 'Joris: the € 15,00 is his stand in De Wolven, not a debt to Lars', jo);
  const stand = await L.until(`const b=document.querySelector('#ikGeldBands li[data-band="${W}"]');return b&&{t:b.textContent.replace(/\\s+/g,' '),href:b.querySelector('a')?.getAttribute('href')}`, 10000);
  check(stand && stand.t.includes('De Wolven') && stand.t.includes('€ 15,00') && stand.href === `/b/${W}/band/geld`, 'Lars: his stand in De Wolven under Per band (Ik → Geld, I09), a tap to the band\'s Geld', stand);
  check(await L.ev(`return !document.querySelector('#wbwPeople li[data-m="${joris}"]')&&[...document.querySelectorAll('#wbwList .wbwx')].some(x=>x.textContent.includes('Snaren en een taxi')&&!!x.querySelector('[data-inband]'))`), 'Lars: no second balance with Joris; the cost says where it counts');
  await L.click(`#ikGeldBands li[data-band="${W}"] a`);
  check(await L.until(`return location.pathname.endsWith('/band/geld')&&!!document.querySelector('#potSettle #potSettleGo')`, 10000), 'Lars: Verrekenen in De Wolven opens the band\'s Pot');
  await L.go(`/b/${W}/ik/wiebetaaldwat`);

  // ---------- Piet was not there ----------
  check((await call(P, 'GET', `/api/wbw/events/${ev.id}`)).status === 404, 'Piet (not at the jam): 404 on the event\'s costs');
  await P.go(`/b/${K}/scene/${ev.id}`);
  await P.until(`return !!document.getElementById('scEvent')`, 10000);
  await sleep(600);
  check(await P.ev(`return !document.getElementById('scCosts')||document.getElementById('scCosts').hidden`), 'Piet: no Kosten on the event page');
  const pov = (await call(P, 'GET', '/api/wbw')).j?.overview;
  check(pov && pov.expenses.length === 0 && pov.people.length === 0 && !JSON.stringify(pov).includes('Pizza'), 'Piet: nothing in his overview', pov);
  // The planner: Lars sees the Kosten under the event, too.
  await L.go(`/b/${W}/planner/${TODAY.slice(0, 7)}`);
  await L.click(`.pday[data-day="${TODAY}"] .dn`);
  await L.until(`return !!document.querySelector('#inspB [data-afspraak="${ev.id}"]')`);
  await L.click(`#inspB [data-afspraak="${ev.id}"]`);
  await L.until(`return !!document.querySelector('#vAfspraak [data-fase=erna]')`);
  await L.click('#vAfspraak [data-fase=erna]');
  // K27 step 2: the costs are part of the one Afronden on the evening's page.
  check(await L.until(`return document.querySelector('#vAfspraak [data-b=afronden] [data-wbw="${ev.id}"] .wbwx')?.textContent.includes('Pizza na de jam')`, 10000), 'planner: the event shows its Kosten');
  // One receipt, one ledger. The public jam's guests do not see its host's ledger.
  const costs=`#vAfspraak [data-b=afronden] [data-wbw="${ev.id}"] `;
  await L.click(costs+'[data-w=new]');
  await L.type(costs+'[name=description]','Huur mengpaneel');
  await L.type(costs+'[name=amount]','39,50');
  for(const [w,h] of [[1440,900],[390,844]]){
    await L.size(w,h);
    await L.click(costs+'[name=pot][value="1"]');
    check(await L.until(`const f=document.querySelector('${costs}.wbwform');
      return f && f.scrollWidth<=f.clientWidth+1 && f.querySelectorAll('.wbwroute input').length===2 &&
        f.querySelector('[data-privacy]').textContent.includes('Bandleden')&&!f.querySelector('.wbwsplit').offsetWidth`),
      'a band cost has one destination and no personal split at '+w);
    await L.ev(`document.querySelector('${costs}.wbwform').scrollIntoView({block:'center',behavior:'instant'})`);
    const placement=await L.ev(`const f=document.querySelector('${costs}.wbwform').getBoundingClientRect(),
      c=document.querySelector('#afronden .afcontext').getBoundingClientRect(),
      l=document.querySelector('#afronden #rnCheck').getBoundingClientRect(),v=document.querySelector('#vAfspraak').getBoundingClientRect();
      return {width:f.width,inside:f.left>=v.left&&f.right<=v.right+1,side:c.right<=f.left&&l.right<=f.left+1&&c.top>=v.top-1,below:c.bottom<=f.top}`);
    check(placement.inside && (w===1440 ? placement.width>=540 && placement.side : placement.width>=280 && placement.below),
      'the receipt uses the page with date and summary beside it on desktop, stacked on a phone at '+w,placement);
    if(SHOTS)await L.shot(SHOTS+'/gig-cost-'+w+'.png');
    await L.click(costs+'[name=pot][value="0"]');
    check(await L.ev(`const f=document.querySelector('${costs}.wbwform');return f.elements.amount.value==='39,50'&&
      f.elements.description.value==='Huur mengpaneel'&&!!f.querySelector('.wbwsplit').offsetWidth`),'switching back retains the exact receipt at '+w);
  }
  await L.click(costs+'[name=pot][value="1"]');
  await L.click(costs+'.wbwform button.pri');
  const present=`const row=document.querySelector('${costs}[data-booked]');return row?.textContent.includes('in de pot')&&row.textContent.includes('Huur mengpaneel')&&row.textContent.includes('39,50')`;
  check(await L.until(present),'the gig keeps its in de pot line');
  await L.go(`/b/${W}/afspraak/${ev.id}?fase=erna#afronden`);
  check(await L.until(present),'the ledger line survives reloading the evening');
  const at=`/api/wbw/events/${ev.id}`;
  const posted=(await call(L,'GET',at)).j;
  check(posted.pot_costs?.length===1&&!posted.expenses.some(x=>x.description==='Huur mengpaneel'),'only one cost, outside the private advances');
  check(!(await call(S,'GET',at)).j.pot_costs,'attending musicians in another band cannot see the host ledger');
  await L.go(`/b/${W}/band/pot`);
  await L.until(`return !!document.querySelector('[data-p=new][data-kind=kosten]')`);
  await L.click('[data-p=new][data-kind=kosten]');
  await L.type('#potForm [name=event]',String(ev.id));
  check(await L.until(`const n=potForm.querySelector('[data-cost-note]');return !n.hidden&&
    n.textContent.includes('Huur mengpaneel')&&n.textContent.includes('Pizza na de jam')`),'Pot shows this member’s existing gig costs and visible advances');
  await L.type('#potForm [name=description]','huur mengpaneel');
  await L.type('#potForm [name=amount]','39.50');
  for(const [w,h] of [[390,844],[1440,900]]){
    await L.size(w,h);
    check(await L.ev(`const n=potForm.querySelector('[data-cost-note]');
      return n.innerText.includes('Staat dit er al?') && n.scrollWidth<=n.clientWidth+1 && !potForm.checkValidity()`),
      'a matching cost needs explicit confirmation at '+w);
  }
  await L.click('#potForm [data-cost-confirm]');
  check(await L.ev(`return potForm.querySelector('[data-cost-confirm]').checked`),'a separate equal receipt is still possible');
  await L.type('#potForm [name=event]','0');
  check(await L.ev(`return potForm.querySelector('[data-cost-note]').hidden && !potForm.querySelector('[data-cost-confirm]').required`),
    'no warning follows the cost to an unrelated evening');
  finish();
} catch (e) { finish(e) }
