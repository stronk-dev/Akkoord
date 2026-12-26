// Browser test of the band pot and shared costs (DESIGN §10.6). A ledger
// only: no payments. De Wolven play a café gig: €300 split equally among the
// four who played (from the planner's "kan"), minus the room (Jan paid €40)
// and Sanne's 80 km at €0,21 first; the balances; Sanne pays Jan out
// (verrekend); the CSV and the year summary. Then De Wolven and De Kraaien
// share a jam room cost, each band accepts its share in its own pot, and a
// shared rehearsal room (joined with a lid-to-lid code) shows a booking clash.
// usage: node test/e2e/pot.mjs <baseURL> <newWolven> <newKraaien> <direct1> <direct1> <direct1> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, D1, D2, D3, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const page = opts => newPage(BASE, opts);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const YEAR = String(new Date().getFullYear()), DAY = `${YEAR}-01-14`, JAM = `${YEAR}-01-20`;
const bal = (p, id) => p.ev(`return document.querySelector('#potBal li[data-m="${id}"]')?.textContent.replace(/\\s+/g,' ').trim()??''`);
const submitForm = p => p.ev(`document.getElementById('potForm').requestSubmit()`);
const newEntry = async (p, kind) => { await p.click(`[data-p=new][data-kind=${kind}]`); await p.until(`return !!document.getElementById('potForm')`) };
const entries = p => p.ev(`return document.querySelectorAll('#potList > li').length`);
const openPot = async p => { await p.go('/band/pot'); await p.until(`return !!document.querySelector('#potBal')`, 15000) };

try {
  const S = await page(); await S.join(NEW_W, 'Sanne');
  const J = await page(); await J.join(D1, 'Jan');
  const E = await page(); await E.join(D2, 'Eva');
  const B = await page(); await B.join(D3, 'Bas');
  const K = await page(); await K.join(NEW_K, 'Kees');
  // Established: a new account's probation (trust.mjs) refuses joining a room with a code.
  cli('trust', '-account', acct('Kees'), '-lift-probation');
  const id = async p => (await call(p, 'GET', '/api/me')).j.id;
  const [sanne, jan, eva, bas, kees] = [await id(S), await id(J), await id(E), await id(B), await id(K)];

  // ---------- the gig, and who said "kan" ----------
  const ev = (await call(S, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', place: 'Café De Ster' })).j;
  for (const p of [S, J, E, B]) await call(p, 'PUT', '/api/planner/availability', { day: DAY, part: 'avond', answer: 'kan' });

  await openPot(S);
  check(await S.until(`return !!document.querySelector('#bTabs a[data-tab=pot].on')`), 'Band → Pot: a tab of its own');
  check(await S.until(`return document.querySelector('.potwrap')?.textContent.includes('Akkoord betaalt en int niets')`), 'Pot: a ledger, says it moves no money');

  // Gage: €300 cash with Sanne, the four who played prefilled from the planner.
  await newEntry(S, 'inkomst');
  await S.type('#potForm [name=event]', String(ev.id));
  const picked = await S.ev(`return [...document.querySelectorAll('#potForm input[name=part]:checked')].map(c=>+c.value).sort((a,b)=>a-b).join(',')`);
  check(picked === [sanne, jan, eva, bas].sort((a, b) => a - b).join(','), 'gage: the four who said "kan" are ticked', picked);
  check(await S.ev(`return document.querySelector('#potForm [name=day]').value`) === DAY, 'gage: the day follows the gig');
  await S.type('#potForm [name=amount]', '300');
  await S.type('#potForm [name=holder]', String(sanne));
  await submitForm(S);
  check(await S.until(`return document.querySelectorAll('#potList > li').length===1`), 'gage: in the list');

  // Room cost paid by Jan, and Sanne's driving.
  await newEntry(S, 'kosten');
  await S.type('#potForm [name=event]', String(ev.id));
  await S.type('#potForm [name=category]', 'oefenruimte');
  await S.type('#potForm [name=description]', 'Zaalhuur');
  await S.type('#potForm [name=amount]', '40');
  await S.type('#potForm [name=holder]', String(jan));
  await submitForm(S);
  await S.until(`return document.querySelectorAll('#potList > li').length===2`);
  await newEntry(S,'kosten');
  await S.type('#potForm [name=event]',String(ev.id));
  check(await S.until(`return potForm.querySelector('[data-cost-note]')?.innerText.includes('Zaalhuur')`),'Kosten with a gig selected lists existing costs');
  await S.type('#potForm [name=description]','Zaalhuur');
  await S.type('#potForm [name=amount]','40');
  await submitForm(S);
  check(await S.ev(`return !!potForm.querySelector('[data-cost-confirm]:required:invalid')`)&&await entries(S)===2,'a possible duplicate was not posted');
  await S.click('#potForm [data-p=cancel]');
  await newEntry(S, 'rijden');
  await S.type('#potForm [name=event]', String(ev.id));
  await S.type('#potForm [name=km]', '80');
  await S.type('#potForm [name=rate]', '0,21');
  await S.type('#potForm [name=seats]', '3');
  await S.type('#potForm [name=holder]', String(sanne));
  await submitForm(S);
  check(await S.until(`return document.querySelectorAll('#potList > li').length===3`), 'room cost and driving added');
  check((await call(S, 'GET', `/api/pot?year=${YEAR}`)).j.entries.every(e => e.day === DAY), 'costs at the gig take its day');
  const km = await S.ev(`return [...document.querySelectorAll('#potList > li')].find(l=>l.textContent.includes('80 km'))?.textContent.replace(/\\s+/g,' ')??''`);
  check(km.includes('€ 16,80') && km.includes('80 km × € 0,21') && km.includes('gaat eerst van de gage af'), 'driving: 80 km × € 0,21 = € 16,80, off the gage first', km);
  const gage = await S.ev(`return [...document.querySelectorAll('#potList > li')].find(l=>l.textContent.includes('Gage'))?.textContent.replace(/\\s+/g,' ')??''`);
  check(gage.includes('na kosten € 243,20') && gage.includes('Eva € 60,80'), 'gage: € 243,20 after costs, € 60,80 each', gage);

  // Balances: who is owed what.
  check((await bal(S, jan)).includes('krijgt nog € 100,80'), 'Jan gets € 100,80 (his share and the room)', await bal(S, jan));
  check((await bal(S, eva)).includes('krijgt nog € 60,80'), 'Eva gets € 60,80', await bal(S, eva));
  check((await bal(S, sanne)).includes('moet nog € 222,40 afdragen'), 'Sanne holds the cash: still has to pay out € 222,40', await bal(S, sanne));

  // De mengtafel (J53-6): each member a centre-zero fader beside their amount in words, the pot a VU meter of the kas.
  // The treasurer at the desk (1440) and a member on the phone (390), light and dark, with and without motion.
  const api = (await call(S, 'GET', `/api/pot?year=${YEAR}`)).j;
  const mixState = () => S.ev(`const u=document.querySelector('#potBal ul.potmix');if(!u)return null;const ch=id=>{const l=u.querySelector('li[data-m="'+id+'"]'),f=l?.querySelector('svg.pmfader'),k=f?.querySelector('.pmknob rect'),t=l?.querySelector('.pmtxt'),r=t?.getBoundingClientRect();
    return l&&{cls:f?.getAttribute('class'),label:f?.getAttribute('aria-label'),ky:k?+k.getAttribute('y')+6:null,text:t.textContent.replace(/\\s+/g,' ').trim(),fs:parseFloat(getComputedStyle(t).fontSize),vis:r.width>0&&r.height>0,name:l.querySelector('.pmname')?.textContent}};
    const box=document.getElementById('potBal'),m=u.querySelector('li[data-m="0"]');
    return {label:u.getAttribute('aria-label'),motion:u.dataset.motion,n:u.querySelectorAll('li[data-m]').length,jan:ch(${jan}),sanne:ch(${sanne}),eva:ch(${eva}),
      master:m&&{text:m.textContent.replace(/\\s+/g,' '),vu:m.querySelector('svg.pmvu')?.getAttribute('aria-label'),segs:m.querySelectorAll('.pmseg').length,lit:m.querySelectorAll('.pmseg.on').length},
      fit:box.scrollWidth<=box.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,
      taps:[...u.querySelectorAll('a,button,[tabindex],[data-p]')].map(b=>b.closest('li')?.dataset.m+':'+b.dataset.p).join(','),
      inks:[getComputedStyle(u.querySelector('.pmname')).color,getComputedStyle(u.querySelector('.pmname')).backgroundColor],
      status:[getComputedStyle(u.querySelector('li[data-m="${jan}"] .pmtxt')).color,getComputedStyle(u.querySelector('li[data-m="${sanne}"] .pmtxt')).color]}`);
  const media = (features) => S.send('Emulation.setEmulatedMedia', { features });
  const lit = api.summary?.income > 0 && api.kas > 0 ? Math.max(1, Math.round(Math.min(1, api.kas / api.summary.income) * 12)) : 0;
  for (const [w, h, theme, reduce] of [[1440, 900, 'light', false], [390, 844, 'dark', true], [390, 844, 'light', false], [1440, 900, 'dark', true]]) {
    const tag = `${w} ${theme}${reduce ? ' reduced motion' : ''}`;
    await media([{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }]);
    await S.size(w, h); await openPot(S);
    const mx = await S.until(`return document.querySelector('#potBal ul.potmix li[data-m="0"]')&&1`) && await mixState();
    check(mx && mx.n === 5 && mx.jan && mx.sanne && mx.eva, `mengtafel ${tag}: a channel per member with a balance, and De pot`, mx);
    check(mx.jan.cls.includes('pos') && mx.jan.ky < 60 && mx.sanne.cls.includes('neg') && mx.sanne.ky > 60, `mengtafel ${tag}: Jan's fader above 0 (krijgt nog), Sanne's below (moet nog)`, [mx.jan, mx.sanne]);
    check(mx.sanne.ky === 104 && mx.eva.ky > mx.jan.ky, `mengtafel ${tag}: the largest balance (Sanne) is full travel; Eva gets less than Jan, so her fader sits lower`, [mx.sanne.ky, mx.jan.ky, mx.eva.ky]);
    check(mx.jan.text === 'krijgt nog € 100,80' && mx.sanne.text === 'moet nog € 222,40 afdragen' && mx.jan.vis && mx.jan.fs >= 12 && mx.jan.name === 'Jan', `mengtafel ${tag}: the amounts stay as readable text beside the faders`, mx.jan);
    check(mx.jan.label === 'Jan krijgt nog € 100,80' && mx.label.startsWith('Wie krijgt wat, als mengtafel: ') && mx.label.includes('Sanne moet nog € 222,40 afdragen') && mx.label.includes('de pot in kas'), `mengtafel ${tag}: the accessible name says it in words`, mx.label);
    check(mx.master.text.includes('in kas') && mx.master.text.includes('van € 300,00 binnen') && mx.master.segs === 12 && mx.master.lit === lit && mx.master.vu.startsWith('De pot: in kas'), `mengtafel ${tag}: De pot as a VU meter of the kas against this year's € 300 income`, [mx.master, api.kas]);
    check(mx.fit, `mengtafel ${tag}: fits the width, no sideways scroll`);
    check(mx.taps === [sanne, jan, eva, bas].map(m => m + ':who').join(','), `mengtafel ${tag}: each member's channel is one tap target, De pot none`, mx.taps);
    check(mx.motion === (reduce ? 'off' : 'on'), `mengtafel ${tag}: the fader recall runs only when motion is allowed`, mx.motion);
    check(mx.inks[0] !== mx.inks[1], `mengtafel ${tag}: the channel names read in this theme`, mx.inks);
    // --ok and --warn (app.html): light-dark tokens with at least 4.5:1 on the card in both themes; the balance text uses them.
    check(JSON.stringify(mx.status) === JSON.stringify(theme === 'dark' ? ['rgb(92, 194, 122)', 'rgb(240, 138, 93)'] : ['rgb(42, 115, 70)', 'rgb(168, 72, 26)']), `mengtafel ${tag}: krijgt nog in --ok, moet nog in --warn, for this theme`, mx.status);
    if (!reduce) {
      // A redraw (another year picked, a live update) keeps the faders still: the recall plays once per opening.
      await S.ev(`const y=document.getElementById('potYear');y.dispatchEvent(new Event('change',{bubbles:true}))`);
      check(await S.until(`const u=document.querySelector('#potBal ul.potmix');return u&&u.dataset.motion==='off'`), `mengtafel ${tag}: no second recall on a redraw`);
    }
    // "Why is Jan where he is?": a tap on his channel shows only his lines, with Verrekend ready for what is open.
    await S.click(`#potBal li[data-m="${jan}"] button.pmbtn`);
    const want = api.entries.filter(e => e.holder === jan || (e.kind === 'verrekend' && e.to === jan) || e.shares.some(x => x.member === jan && x.amount !== 0)).length;
    const only = await S.until(`const c=document.querySelector('#potRegels .potwhochip');return c&&{chip:c.textContent.trim(),n:document.querySelectorAll('#potList > li').length,pressed:document.querySelector('#potBal li[data-m="${jan}"] .pmbtn').getAttribute('aria-pressed'),
      settle:(b=>b&&{t:b.textContent.trim(),h:b.dataset.holder,to:b.dataset.to,a:b.dataset.amount})(document.querySelector('#potRegels [data-kind=verrekend]'))}`);
    check(only && only.chip === 'Alleen Jan' && only.n === want && want > 0 && only.pressed === 'true', `mengtafel ${tag}: a tap on Jan's channel shows only Jan's lines under an "Alleen Jan" chip`, [only, want]);
    check(only.settle && only.settle.t === 'Verrekend met Jan' && only.settle.h === '0' && only.settle.to === String(jan) && only.settle.a === '10080', `mengtafel ${tag}: Jan is owed, so Verrekend from De pot to Jan for € 100,80 is ready`, only.settle);
    await S.click('#potRegels [data-kind=verrekend]');
    const pre = await S.until(`const f=document.getElementById('potForm');return f&&{h:f.querySelector('[name=holder]').value,to:f.querySelector('[name=to]').value,a:f.querySelector('[name=amount]').value}`);
    check(pre && pre.h === '0' && pre.to === String(jan) && pre.a === '100,80', `mengtafel ${tag}: the Verrekend form opens filled in`, pre);
    await S.click('#potForm [data-p=cancel]');
    await S.click('#potRegels .potwhox');
    check(await S.until(`return !document.querySelector('#potRegels .potwhochip')&&document.querySelectorAll('#potList > li').length===3`), `mengtafel ${tag}: the x shows all lines again`);
    if (process.env.E2E_SHOTS) { await sleep(1000); await S.ev(`document.querySelector('#potBal')?.scrollIntoView({block:'start'})`); await sleep(250); await S.shot(`${process.env.E2E_SHOTS}/j53-mengtafel-${w}-${theme}.png`) }
  }
  await media([]); await S.size(1440, 900);

  // Verrekend: Sanne pays Jan (cash, outside the app).
  await newEntry(S, 'verrekend');
  await S.type('#potForm [name=holder]', String(sanne));
  await S.type('#potForm [name=to]', String(jan));
  await S.type('#potForm [name=amount]', '100,80');
  await submitForm(S);
  check(await S.until(`return document.querySelectorAll('#potList > li').length===4&&!document.querySelector('#potBal li[data-m="${jan}"]')`), 'verrekend: Jan is square', await bal(S, jan));
  check((await bal(S, sanne)).includes('€ 121,60'), 'verrekend: Sanne still owes the others € 121,60', await bal(S, sanne));

  // CSV and the year summary.
  const csv = await S.ev(`return await (await fetch(document.getElementById('potCsv').getAttribute('href'))).text()`);
  check(csv.includes('Datum;Soort;Categorie') && csv.includes('300,00') && csv.includes('80 x 0,21') && csv.includes('Sanne -> Jan') && csv.split('\r\n').filter(Boolean).length === 5, 'CSV: a header and four rows, Dutch decimals', csv.slice(0, 400));
  const sum = await S.ev(`const s=document.getElementById('potSum');return s&&{t:s.textContent.replace(/\\s+/g,' '),href:s.querySelector('a[href*="belastingdienst.nl"]')?.href}`);
  check(sum && /Inkomsten\s*€ 300,00/.test(sum.t) && /Resultaat\s*€ 243,20/.test(sum.t) && sum.t.includes('80 km') && sum.t.includes('Geen belastingadvies') && /bron-van-inkomen$/.test(sum.href ?? ''), 'year summary: income, costs, result, km and the Belastingdienst page', sum);
  // Per maand: January's money as bars (in up, costs down), the totals in words; the gage links to its gig.
  const months = await S.ev(`const m=document.getElementById('potMonths');return m&&{t:m.textContent.replace(/\\s+/g,' '),jan:!!m.querySelector('g[data-month="${YEAR}-01"] .in')&&!!m.querySelector('g[data-month="${YEAR}-01"] .out'),label:m.querySelector('svg').getAttribute('aria-label')}`);
  check(months && months.jan && months.t.includes('In € 300,00') && months.t.includes('Saldo') && months.label.startsWith('Per maand: jan in € 300,00'), 'Per maand: January in and out as bars, in words too', months);
  const link = await S.ev(`return [...document.querySelectorAll('#potList > li')].find(l=>l.textContent.includes('Gage'))?.querySelector('a[data-pot-event]')?.getAttribute('href')??''`);
  check(link === `/afspraak/${ev.id}?fase=erna`, 'gage: linked to its gig, the evening (I09)', link);
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await S.size(w, h); await sleep(400); await S.ev(`document.querySelector('#potBal')?.scrollIntoView({block:'start'})`); await sleep(250); await S.shot(`${process.env.E2E_SHOTS}/u66-pot-${w}.png`) }
  await S.size(1440, 900);

  // Eva (lid) sees the same; nothing for another band.
  await openPot(E);
  check((await bal(E, eva)).includes('krijgt nog € 60,80'), 'Eva sees her balance');

  // ---------- Verrekenen (E52): one running balance, the fewest transfers, Betaald by who receives ----------
  // Bas only plays this gig: an invaller. After the gig Eva paid € 24 of pizza for Sanne, Bas and herself
  // (Ik → Wie betaalde wat, no evening): the band's own outing counts in the same balance as the gage.
  check((await call(S, 'PUT', `/api/members/${bas}/tier`, { tier: 'invaller' })).status < 300, 'verrekenen setup: Bas is an invaller');
  const pizza = await call(E, 'POST', '/api/wbw/expenses', { description: 'Pizza na het optreden', amount: 2400, payer: eva, mode: 'weights', parts: [sanne, eva, bas].map(member => ({ member, weight: 2 })) });
  check(pizza.status === 201, 'verrekenen setup: Eva paid the pizza', pizza);
  await openPot(S);
  check(await S.until(`return document.querySelector('#potBal li[data-m="${eva}"]')?.textContent.includes('krijgt nog € 76,80')`), 'one balance: Eva gets her € 60,80 share and € 16,00 of the pizza', await bal(S, eva));
  check((await bal(S, sanne)).includes('€ 129,60') && (await bal(S, bas)).includes('krijgt nog € 52,80'), 'one balance: Sanne holds € 129,60, Bas gets € 52,80', [await bal(S, sanne), await bal(S, bas)]);
  check(await S.until(`return !!document.querySelector('#potSettle #potSettleGo')`), 'Verrekenen: one button on the Pot');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await S.size(w, h);
    await S.click('#potSettle [data-p=stgo]');
    const sug = await S.until(`const l=[...document.querySelectorAll('#potSuggest li')].map(x=>x.textContent.replace(/\\s+/g,' ').trim());return l.length&&l`);
    check(JSON.stringify(sug) === JSON.stringify(['Jij maakt € 76,80 over aan Eva', 'Jij maakt € 52,80 over aan Bas']), `Verrekenen at ${w}: the fewest transfers, in words`, sug);
    check(await S.ev(`const c=document.getElementById('potSettle');return c.scrollWidth<=c.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1&&!c.querySelector('a[href^="http"]')&&!/iban|tikkie|betaalverzoek/i.test(c.textContent)&&!!c.querySelector('[data-p=stsend]')&&!!c.querySelector('[data-p=strun]')`), `Verrekenen at ${w}: fits, send or let it run on, no payment link`);
    if (process.env.E2E_SHOTS) { await S.ev(`document.getElementById('potSettle').scrollIntoView({block:'center'})`); await sleep(250); await S.shot(`${process.env.E2E_SHOTS}/e52-verrekenen-${w}.png`) }
    await S.click('#potSettle [data-p=strun]');
    check(await S.until(`return !document.querySelector('#potSuggest')&&!!document.querySelector('#potSettleGo')&&!document.querySelector('#potOpen')`), `Laat doorlopen at ${w}: nothing is sent, the balance runs on`);
  }
  check((await call(S, 'GET', `/api/pot?year=${YEAR}`)).j.money.open.length === 0, 'Laat doorlopen: no transfer was stored');
  await S.click('#potSettle [data-p=stgo]');
  await S.click('#potSettle [data-p=stsend]');
  const sent = await S.until(`const l=[...document.querySelectorAll('#potOpen li')].map(x=>x.textContent.replace(/\\s+/g,' ').trim());return l.length===2&&l`);
  check(sent && sent[0].includes('Jij maakt € 76,80 over aan Eva') && sent[0].includes('wacht tot Eva Betaald zet'), 'sent: each transfer waits for its receiver', sent);
  check(await S.ev(`return !document.querySelector('#potOpen [data-p=stpaid]')`), 'sent: Sanne, who pays, cannot mark it Betaald');
  check((await bal(S, eva)).includes('krijgt nog € 76,80'), 'sent: a transfer does not count before Betaald');

  // ---------- E53: an optional own account number, shown only to who owes ----------
  // Eva is owed € 76,80 and has no number yet: her Pot asks; the link opens Ik → Instellingen → Jij → Rekeningnummer.
  // She types a wrong digit (the check says so), corrects it and saves. Sanne, who pays, then sees the number with
  // Kopieer, the amount and a description; Bas has none, so Sanne sees that; Bas and Jan never see Eva's number.
  const EVA_IBAN = 'NL91 ABNA 0417 1643 00';
  check(!JSON.stringify((await call(S, 'GET', `/api/pot?year=${YEAR}`)).j).includes('NL91'), 'E53 red-first guard: no number anywhere before Eva adds one');
  await openPot(E);
  check(await E.until(`return !!document.querySelector('#potSettle .payask a[href="/ik/profiel#prIban"]')&&!document.querySelector('#potSettle .paybox')`), 'E53 Eva, owed and without a number: the Pot asks for it, no block for her');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await E.size(w, h);
    await E.go('/band/pot');
    await E.until(`return !!document.querySelector('#potSettle .payask a')`, 15000);
    await E.click('#potSettle .payask a');
    check(await E.until(`const i=document.getElementById('prIbanNr');return location.pathname.endsWith('/ik/profiel')&&i&&!i.disabled&&i.getClientRects().length>0`, 10000), `E53 at ${w}: the ask opens the Rekeningnummer row, ready to type`);
    check(await E.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&/Alleen wie jou geld schuldig is/.test(document.querySelector('[data-row="jij-iban"]').textContent)`), `E53 at ${w}: the row fits and says who sees it`);
    if (process.env.E2E_SHOTS) { await E.ev(`document.querySelector('[data-row="jij-iban"]').scrollIntoView({block:'center'})`); await sleep(250); await E.shot(`${process.env.E2E_SHOTS}/e53-rekeningnummer-${w}.png`) }
  }
  await E.type('#prIbanNr', 'NL91 ABNA 0417 1643 01');
  check(await E.until(`return /klopt niet/.test(document.getElementById('prIbanMsg').textContent)&&document.getElementById('prIbanNr').getAttribute('aria-invalid')==='true'`), 'E53 a wrong digit: "klopt niet" as it is typed');
  await E.ev(`document.getElementById('prIban').requestSubmit()`);
  await sleep(400);
  check((await call(E, 'GET', '/api/me/rekening')).j.iban === '', 'E53 a wrong number is not saved');
  check((await call(E, 'PUT', '/api/me/rekening', { iban: 'NL91ABNA0417164301' })).status === 400, 'E53 the server refuses it too (mod 97)');
  await E.type('#prIbanNr', 'nl91abna0417164300');
  check(await E.until(`return document.getElementById('prIbanMsg').textContent.trim()==='Klopt.'`), 'E53 the right number: Klopt');
  // Sanne has her Pot open while Eva saves: it follows without a reload (the live channel tells only who pays Eva).
  await S.size(1440, 900);
  await openPot(S);
  const evaLi = `[...document.querySelectorAll('#potOpen li')].find(l=>l.textContent.includes('aan Eva'))`;
  check(await S.until(`return !!${evaLi}?.querySelector('.paynone')`, 10000), 'E53 live: Sanne\'s open Pot says Eva has no number yet');
  await S.ev(`window.__e53live=1`);
  await E.type('#prIbanName', 'E. Jansen');
  await E.ev(`document.getElementById('prIban').requestSubmit()`);
  check(await E.until(`return document.getElementById('prIbanVal')?.textContent.includes('${EVA_IBAN}')&&document.getElementById('prIbanVal').textContent.includes('E. Jansen')`), 'E53 saved: the row shows the number grouped, with the name');
  check(await S.until(`return window.__e53live===1&&${evaLi}?.querySelector('.paybox')?.textContent.includes('${EVA_IBAN}')`, 10000), 'E53 live: Eva adds her number, Sanne\'s open Pot shows it without a reload');
  const OTHER_IBAN = 'DE89 3704 0044 0532 0130 00';
  check((await call(E, 'PUT', '/api/me/rekening', { iban: OTHER_IBAN, name: 'E. Jansen' })).status === 200, 'E53 live: Eva changes her number');
  check(await S.until(`const b=${evaLi}?.querySelector('.paybox')?.textContent??'';return window.__e53live===1&&b.includes('${OTHER_IBAN}')&&!b.includes('${EVA_IBAN}')`, 10000), 'E53 live: Sanne\'s open Pot shows the changed number without a reload');
  check((await call(E, 'PUT', '/api/me/rekening', { iban: EVA_IBAN, name: 'E. Jansen' })).status === 200, 'E53 live: Eva puts the first number back');
  check(await S.until(`return window.__e53live===1&&${evaLi}?.querySelector('.paybox')?.textContent.includes('${EVA_IBAN}')`, 10000), 'E53 live: and Sanne\'s Pot follows again');
  // Sanne pays: the number, the holder, the amount and the description, each with Kopieer.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await S.size(w, h);
    await openPot(S);
    const box = await S.until(`const li=[...document.querySelectorAll('#potOpen li')].find(l=>l.textContent.includes('aan Eva'));const b=li?.querySelector('.paybox');return b&&{t:b.textContent.replace(/\\s+/g,' '),copies:[...b.querySelectorAll('[data-copy]')].map(x=>x.dataset.copy),link:!!b.querySelector('a'),fits:document.documentElement.scrollWidth<=innerWidth+1&&b.scrollWidth<=b.clientWidth+1}`, 10000);
    check(box && box.t.includes(EVA_IBAN) && box.t.includes('E. Jansen') && box.t.includes('€ 76,80') && box.t.includes('Verrekening De Wolven') && !box.link && box.fits, `E53 Sanne at ${w}: Eva's number, holder, amount and description, no link, fits`, box);
    check(JSON.stringify(box?.copies) === JSON.stringify(['NL91ABNA0417164300', '76,80', 'Verrekening De Wolven']), `E53 Sanne at ${w}: Kopieer copies the number, the amount and the description`, box?.copies);
    check(await S.ev(`return [...document.querySelectorAll('#potOpen li')].find(l=>l.textContent.includes('aan Bas'))?.textContent.includes('Bas heeft geen rekeningnummer ingevuld')`), `E53 Sanne at ${w}: Bas has none, so she asks him`);
    if (process.env.E2E_SHOTS) { await S.ev(`document.getElementById('potOpen').scrollIntoView({block:'center'})`); await sleep(250); await S.shot(`${process.env.E2E_SHOTS}/e53-betalen-${w}.png`) }
  }
  const copied = await S.ev(`let got='';const c=navigator.clipboard,prior=c.writeText;c.writeText=async v=>{got=v};try{document.querySelector('#potOpen .paybox [data-copy]').click();await new Promise(r=>setTimeout(r,200))}finally{c.writeText=prior}return got`);
  check(copied === 'NL91ABNA0417164300', 'E53 Kopieer puts the number on the clipboard', copied);
  check(await S.until(`return /Gekopieerd: rekeningnummer/.test(document.getElementById('toast')?.textContent??document.body.textContent)`), 'E53 Kopieer says what it copied');
  await S.size(1440, 900);
  // Nobody else: Bas (invaller, receives), Jan (lid, not in it); not Eva herself in her Pot.
  for (const [p, who] of [[B, 'Bas'], [J, 'Jan']]) {
    const r = await call(p, 'GET', `/api/pot?year=${YEAR}`);
    check(!JSON.stringify(r.j ?? {}).includes('NL91ABNA') && !JSON.stringify(r.j ?? {}).includes('NL91 ABNA'), `E53 ${who} never gets Eva's number`);
  }
  await openPot(E);
  check(await E.until(`return document.querySelector('#potOpen li')?.textContent.includes('Sanne maakt € 76,80 aan je over')&&!document.querySelector('#potSettle .paybox')&&!document.querySelector('#potSettle .payask')`), 'E53 Eva, the receiver: no block and no ask once she has a number');
  // Eva receives: Betaald, and she is square.
  await openPot(E);
  check(await E.until(`return document.querySelector('#potOpen li')?.textContent.includes('Sanne maakt € 76,80 aan je over')&&!!document.querySelector('#potOpen [data-p=stpaid]')`), 'Eva: her transfer with Betaald');
  if (process.env.E2E_SHOTS) { await E.ev(`document.getElementById('potSettle').scrollIntoView({block:'center'})`); await sleep(250); await E.shot(`${process.env.E2E_SHOTS}/e52-betaald-1440.png`) }
  await E.click('#potOpen [data-p=stpaid]');
  check(await E.until(`return !document.querySelector('#potBal li[data-m="${eva}"]')&&[...document.querySelectorAll('#potOpen li')].length===1`), 'Eva: Betaald, she is square; Bas\'s transfer still waits');
  // Bas, the invaller, on his phone: only his own line, from Sanne, and his own Betaald.
  // His bell, push and mail line: the band and a fixed line, no amount; a tap opens the band's Pot.
  const sentNotice = ((await call(B, 'GET', '/api/notices')).j ?? []).find(n => n.kind === 'scene-wbw' && n.what === 'verrekenen');
  check(sentNotice?.alert?.kind === 'wbw' && sentNotice.alert.title === 'Verrekenen' && sentNotice.alert.body === 'De Wolven verrekent: er staat een overboeking met jou klaar' && /^\/b\/[^/]+\/band\/geld$/.test(sentNotice.alert.path) && !/€|\d/.test(sentNotice.alert.body), 'Bas: a bell notice that a transfer is coming, its own push and mail line without the amount, to Geld', sentNotice);
  await B.size(390, 844);
  await B.go('/ik');
  await B.click('#noticeBtn');
  check(await B.until(`return !!document.querySelector('.ntl [data-n="${sentNotice?.id}"]')`), 'Bas: the Verrekenen notice is in his bell');
  await B.click(`.ntl [data-n="${sentNotice?.id}"]`);
  check(await B.until(`return location.pathname.endsWith('/band/geld')&&!!document.querySelector('#potOpen li')`, 15000), 'Bas: a tap on the notice opens the Pot with his transfer', await B.ev(`return location.pathname`));
  const bv = await B.until(`const l=[...document.querySelectorAll('#potOpen li')];return l.length&&{n:l.length,t:l[0].textContent.replace(/\\s+/g,' '),pay:!!l[0].querySelector('[data-p=stpaid]'),del:!!document.querySelector('#potSettle [data-p=stdel]'),go:!!document.querySelector('#potSettleGo')}`);
  check(bv && bv.n === 1 && bv.t.includes('Sanne maakt € 52,80 aan je over') && bv.pay && !bv.del && !bv.go, 'Bas (invaller): only his own transfer, Betaald, nothing else', bv);
  if (process.env.E2E_SHOTS) { await B.ev(`document.getElementById('potSettle').scrollIntoView({block:'center'})`); await sleep(250); await B.shot(`${process.env.E2E_SHOTS}/e52-invaller-390.png`) }
  await B.click('#potOpen [data-p=stpaid]');
  check(await B.until(`return !document.querySelector('#potOpen')&&!document.querySelector('#potBal li[data-m="${bas}"]')`), 'Bas: Betaald, square');
  const paidNotice = ((await call(S, 'GET', '/api/notices')).j ?? []).find(n => n.kind === 'scene-wbw' && n.what === 'betaald');
  check(paidNotice?.alert?.body === 'De Wolven zette je overboeking op Betaald' && /^\/b\/[^/]+\/band\/geld$/.test(paidNotice.alert.path), 'Sanne: a Betaald notice with its own push and mail line, to Geld', paidNotice);
  await openPot(S);
  check(await S.until(`return !document.querySelector('#potBal li[data-m]:not([data-m="0"])')&&!document.querySelector('#potSettleGo')&&document.querySelectorAll('#potSettle .potpaid li').length===2`), 'everyone square: no Verrekenen, two transfers under Eerder betaald');
  check(!(await call(B, 'POST', '/api/pot/verrekenen', { transfers: [] })).status.toString().startsWith('2'), 'an invaller cannot send transfers');
  // In Ik → Wie betaalde wat the pizza counts in De Wolven, not between Eva and Sanne.
  await E.go('/ik/wiebetaaldwat');
  check(await E.until(`return [...document.querySelectorAll('#wbwList .wbwx')].some(x=>x.textContent.includes('Pizza na het optreden')&&x.querySelector('[data-inband]')?.textContent.includes('De Wolven'))`, 10000), 'Ik → Wie betaalde wat: the pizza counts in De Wolven');
  check(await E.ev(`return !document.querySelector('#wbwPeople li[data-m="${sanne}"]')`), 'Ik → Wie betaalde wat: no second balance with Sanne');
  // Invalwerk (E92): Bas keeps his own dep ledger in Ik, never in the band's Pot. Wie betaalde wat points there.
  check(await E.ev(`return !!document.querySelector('#wbwDeps a[href$="/ik/invalwerk"]')`), 'Ik → Wie betaalde wat ends with the way to Invalwerk');
  const before = (await call(S, 'GET', `/api/pot?year=${YEAR}`)).j;
  await B.go('/ik/invalwerk');
  await B.until(`return !!document.querySelector('#ikDeps [data-dp=new]')`, 10000);
  await B.click('#ikDeps [data-dp=new]');
  await B.until(`return !!document.querySelector('#dpForm [name=day]')`);
  await B.ev(`const f=document.getElementById('dpForm');f.elements.day.value='${DAY}';f.elements.band.value='Bruiloftsband Noord';f.elements.fee.value='95';f.elements.note.value='Contant gekregen';f.elements.paid.checked=true;f.requestSubmit()`);
  check(await B.until(`const r=document.querySelector('#dpPaid .dprow');return r&&r.textContent.includes('Bruiloftsband Noord')&&r.textContent.includes('€ 95,00')&&r.querySelector('[data-dp=paid][aria-pressed=true]')`), 'Bas (390): a job off Akkoord, already paid, in his own Invalwerk');
  check(await B.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), 'Bas (390): Invalwerk fits');
  const after = (await call(S, 'GET', `/api/pot?year=${YEAR}`)).j;
  check(after.entries.length === before.entries.length && JSON.stringify(after.balances) === JSON.stringify(before.balances) && !JSON.stringify(after).includes('Bruiloftsband'),
    'the band\'s Pot is unchanged: a dep\'s own job or Betaald is never a Pot entry or balance');
  check(((await call(S, 'GET', '/api/me/invalwerk')).j?.jobs ?? [1]).length === 0, 'Sanne (lid) sees only her own Invalwerk, empty');
  await S.size(1440, 900);
  // Done with Jan, Eva and Bas: their tabs go, so their live streams don't hold the browser's connections to the server.
  for (const p of [J, E, B]) await p.closeTab();
  const kp = (await call(K, 'GET', `/api/pot?year=${YEAR}`)).j;
  check(kp.entries.length === 0 && !JSON.stringify(kp).includes('Ster'), 'De Kraaien never see De Wolven\'s pot', kp);

  // ---------- a jam room cost shared with De Kraaien ----------
  const sp = await call(S, 'POST', '/api/spaces', { name: 'Jamavond' });
  const inv = await call(S, 'POST', `/api/spaces/${sp.j?.id}/invites`);
  check((await call(K, 'POST', `/api/space-invites/${inv.j?.token}`)).status === 200, 'De Kraaien join the space', [sp, inv]);
  const cands = await call(S, 'GET', '/api/shared-costs/candidates');
  check(cands.j?.length === 1 && cands.j[0].name === 'De Kraaien', 'De Kraaien can share costs with De Wolven', cands);
  const jam = (await call(S, 'POST', '/api/planner/events', { day: JAM, part: 'avond', kind: 'optreden', place: 'Jamzaal' })).j;
  await openPot(S);
  await S.until(`return !!document.querySelector('#scBox')`, 10000);
  await S.ev(`document.getElementById('scBox').open=true`);
  await S.type('#scForm [name=event]', String(jam.id));
  await S.type('#scForm [name=description]', 'Zaalhuur jam');
  await S.type('#scForm [name=amount]', '150');
  await S.ev(`document.querySelector('#scForm input[name=band]').checked=true`);
  await S.ev(`document.getElementById('scForm').requestSubmit()`);
  check(await S.until(`return [...document.querySelectorAll('#potShared .potshared [data-b]')].map(r=>r.textContent.replace(/\\s+/g,' ')).join('|').match(/€ 75,00/g)?.length===2`), 'shared: € 150 split equally, € 75 per band');
  check(await S.until(`return !!document.querySelector('#potProps [data-sc]')`), 'De Wolven: their own share is a proposal too');

  await openPot(K);
  const prop = await K.until(`const p=document.querySelector('#potProps [data-sc]');return p&&p.textContent.replace(/\\s+/g,' ')`);
  check(prop && prop.includes('van De Wolven') && prop.includes('Jullie deel: € 75,00') && !prop.includes('Ster'), 'De Kraaien: the proposal, its split, nothing of the pot', prop);
  await K.click('#potProps [data-p=accept]');
  await K.until(`return !!document.querySelector('#potProps form.potacc')`);
  await K.type('#potProps form.potacc [name=holder]', String(kees));
  await K.ev(`document.querySelector('#potProps form.potacc').requestSubmit()`);
  check(await K.until(`return !document.querySelector('#potProps')&&[...document.querySelectorAll('#potList > li')].some(l=>l.textContent.includes('gedeeld met De Wolven')&&l.textContent.includes('€ 75,00'))`), 'De Kraaien accept: € 75 as a cost in their own pot');

  // The shared list's first read (from opening the pot) answers late, after the accept's own reload: the
  // older answer must not draw over the newer one (it left the share a proposal on screen).
  await S.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{if(!sessionStorage.getItem('e2e.slowShared'))return;sessionStorage.removeItem('e2e.slowShared');
    const real=window.fetch;let held=false;window.fetch=async function(u,o){const path=new URL(String(u&&u.url||u),location.href).pathname;
      const r=await real.apply(this,arguments);if(!held&&(!o||!o.method||o.method==='GET')&&path.endsWith('/shared-costs')){held=true;await new Promise(z=>setTimeout(z,5000))}return r}})()` });
  await S.ev(`sessionStorage.setItem('e2e.slowShared','1')`);
  await openPot(S);
  await S.click('#potProps [data-p=accept]');
  await S.until(`return !!document.querySelector('#potProps form.potacc')`);
  await S.type('#potProps form.potacc [name=holder]', String(jan));
  await S.ev(`document.querySelector('#potProps form.potacc').requestSubmit()`);
  check(await S.until(`return !document.querySelector('#potProps')&&document.querySelectorAll('#potShared .potst.st-geaccepteerd').length===2`, 12000), 'De Wolven accept theirs; both shares accepted',
    await S.ev(`return {props:document.querySelector('#potProps')?.textContent.replace(/\\s+/g,' ').slice(0,200)??null,form:!!document.querySelector('#potProps form.potacc'),shared:[...document.querySelectorAll('#potShared .potst')].map(x=>x.textContent),toast:document.getElementById('toast')?.textContent??'',server:await (await fetch('/api/shared-costs')).json().then(l=>l.map(c=>c.bands.map(b=>b.status)))}`)); // the accept saves, then the shared list reloads
  // The held first read answers 5 s after the pot opened: it must not draw the share back as a proposal.
  await sleep(6000);
  check(await S.ev(`return document.querySelectorAll('#potShared .potst.st-geaccepteerd').length===2`), 'the late first read leaves both shares accepted',
    await S.ev(`return [...document.querySelectorAll('#potShared .potst')].map(x=>x.textContent)`));

  // ---------- a shared rehearsal room ----------
  await S.until(`return !!document.getElementById('roomNew')`);
  await S.type('#roomNew [name=name]', 'De Kelder');
  await S.type('#roomNew [name=rent]', '300');
  await S.ev(`document.getElementById('roomNew').requestSubmit()`);
  await S.until(`return !!document.querySelector('.potroom [data-r=code]')`);
  await S.click('.potroom [data-r=code]');
  const code = await S.until(`return document.querySelector('.potroom .potcode')?.textContent`);
  check(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code ?? ''), 'room: a join code for another band\'s lid', code);
  await openPot(K);
  await K.until(`return !!document.getElementById('roomJoin')`);
  await K.type('#roomJoin [name=code]', code);
  await K.ev(`document.getElementById('roomJoin').requestSubmit()`);
  check(await K.until(`return document.querySelectorAll('.potroom .roomShares [data-share]').length===2`), 'De Kraaien joined: two bands share De Kelder');

  const day = new Date(); day.setDate(day.getDate() + 7);
  const BOOK = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const rehearsal=async (p,start)=>(await call(p,'POST','/api/planner/events',{day:BOOK,part:'avond',kind:'repetitie',start,place:'De Kelder'})).j.id;
  const wolven=await rehearsal(S,'19:00'), kraaien=await rehearsal(K,'21:00');
  const atRoom=(p,id)=>p.go(`/afspraak/${id}#oefenruimte`);
  await atRoom(S,wolven);
  check(await S.until(`const f=document.querySelector('#afRooms .roomBook');return f && f.elements.day.value==='${BOOK}' && f.elements.start.value==='19:00' && f.elements.until.value==='22:00'`),'the rehearsal carries the date and time');
  await S.ev(`document.querySelector('.roomBook').requestSubmit()`);
  check(await S.until(`return document.querySelectorAll('.potbook li').length===1`), 'De Wolven book 19:00–22:00');
  await atRoom(K,kraaien);
  check(await K.until(`return document.querySelector('#afRooms .potbook li')?.textContent.includes('De Wolven')`),'the other band sees the first booking before choosing a slot');
  await K.type('.roomBook [name=until]', '23:00');
  await K.ev(`document.querySelector('.roomBook').requestSubmit()`);
  const clash = await K.until(`const l=[...document.querySelectorAll('.potbook li.potclash')];return l.length===2&&l.map(x=>x.textContent.replace(/\\s+/g,' ')).join('|')`);
  check(clash && clash.includes('Botst met De Wolven 19:00–22:00') && clash.includes('Botst met De Kraaien 21:00–23:00'), 'booking conflict: shown on both slots', clash);
  await atRoom(S,wolven);
  check(await S.until(`return document.querySelectorAll('.potbook li.potclash').length===2`, 12000), 'De Wolven see the clash too');

  // One list of what stands in the room, for every band in it (G15).
  await S.until(`return !!document.querySelector('.ndRoomGear details summary')`);
  await S.click('.ndRoomGear details summary');
  await S.click('.ndRoomGear [data-np=add]');
  await S.type('.ndRoomGear .ndItem select', 'drumstel');
  await S.ev(`document.querySelector('.ndRoomGear form').requestSubmit()`);
  check(await S.until(`return document.querySelector('.ndRoomGear p')?.textContent.includes('drumstel')`, 8000), 'room: Wat staat er saved');
  await atRoom(K,kraaien);
  check(await K.until(`return document.querySelector('.ndRoomGear p')?.textContent.includes('drumstel')`, 8000), 'room: the other band sees the same list');
  await K.click('.ndRoomGear details summary');
  await K.click('.ndRoomGear [data-np=add]');
  await K.ev(`const rows=document.querySelectorAll('.ndRoomGear .ndItem');const s=rows[rows.length-1].querySelector('select');s.value='versterker:bas';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await K.ev(`document.querySelector('.ndRoomGear form').requestSubmit()`);
  check(await K.until(`return document.querySelector('.ndRoomGear p')?.textContent.includes('1 basversterker')`, 8000), 'room: the other band can add to it');
  await atRoom(S,wolven);
  check(await S.until(`return document.querySelector('.ndRoomGear p')?.textContent.includes('drumstel, 1 basversterker')`, 8000), 'room: De Wolven see the addition');
  await S.go(`/planner/${BOOK.slice(0,7)}?event=${wolven}`);
  check(await S.until(`return document.querySelector('.plev[data-ev="${wolven}"] [data-room-summary]')?.textContent.includes('Botst met De Kraaien 21:00–23:00')`),'the planner shows the conflict directly on the rehearsal');
  await openPot(S);
  check(await S.until(`return !!document.querySelector('#potRooms .roomRent')&&!document.querySelector('#potRooms .roomBook,#potRooms .potbook')`),'rent stays in the Pot without a second calendar');
  if (process.env.SHOTS) { await S.size(1280, 1600); await sleep(300); await S.shot(`${process.env.SHOTS}/pot.png`) }

  // ---------- I09: one home for money ----------
  // The old address lands on Band → Geld; the tab says Geld.
  check(await S.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')==='/band/geld'&&document.querySelector('#bTabs a[data-tab=pot].on')?.textContent.trim()==='Geld'`), 'Band → Pot became Band → Geld; /band/pot lands there');
  // A gig yesterday, strings Jan paid for: Vandaag says Geld for a while, the gig page has Gage en kosten.
  const yday = new Date(Date.now() - 864e5), YDAY = `${yday.getFullYear()}-${String(yday.getMonth()+1).padStart(2,'0')}-${String(yday.getDate()).padStart(2,'0')}`;
  const late = (await call(S, 'POST', '/api/planner/events', { day: YDAY, part: 'avond', kind: 'optreden', state: 'bevestigd', place: 'Café De Maan' })).j;
  check((await call(S, 'POST', '/api/pot/entries', { kind: 'kosten', category: 'gear', day: YDAY, event: late.id, amount: 2000, holder: jan, description: 'Snaren', split: 'equal',
    shares: [sanne, jan, eva, bas].map(m => ({ member: m, weight: 1 })) })).status === 201, 'the strings for last night');
  const Jn = await page({ browserContextId: J.ctx }); // Jan's first tab closed above; his sign-in stays
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await Jn.size(w, h);
    await Jn.go('/vandaag');
    check(await Jn.until(`const a=document.querySelector('#tStraks #tMoney');return !!a&&/jij krijgt nog/.test(a.textContent)&&a.getAttribute('href').endsWith('/band/geld')`, 12000), `Vandaag: one Geld line after the gig, to Band → Geld (${w})`,
      await Jn.ev(`return document.getElementById('tStraks')?.textContent`));
    await Jn.go(`/afspraak/${late.id}?fase=erna`);
    check(await Jn.until(`const g=document.querySelector('#vAfspraak [data-b=geld]');return !!g&&g.textContent.includes('Snaren')&&g.textContent.includes('20,00')&&!!g.querySelector('#afGeld[href*="/band/geld?gage=${late.id}"]')`, 12000), `the gig page: Gage en kosten with its lines (${w})`);
    if (process.env.SHOTS) await Jn.shot(`${process.env.SHOTS}/geld-gig-${w}.png`);
    // Ik → Geld: per band your stand, a tap opens that band's Geld.
    await Jn.go('/ik/wiebetaaldwat');
    check(await Jn.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')==='/ik/geld'&&!!document.querySelector('#ikGeldBands li[data-band] a[href$="/band/geld"]')&&/jij krijgt nog/.test(document.getElementById('ikGeldBands').textContent)`, 12000), `Ik → Geld: your stand per band (${w})`);
    if (process.env.SHOTS) await Jn.shot(`${process.env.SHOTS}/geld-ik-${w}.png`);
  }
  finish();
} catch (e) { finish(e) }
