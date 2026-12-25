// Browser test of a committee's programme (S39, J16; store/programme.go).
// Fictional people throughout. Ilse (no account) runs the buurtfeest of the
// Buurtvereniging Oosterpark on a server without a Bemiddelaar: on /avond
// she taps Programma maken, gets a code, spreads four sets with Tijden
// verdelen (no changeover preselected), adds the Loterij and soundchecks
// (last band first) and sees an overlap warned, not blocked. She invites
// Henk's band (not on Akkoord), De Wolven and Koperkapel with a DM text per
// slot. Henk says Ja via the link (never bevestigd); Bram, a lid of De
// Wolven, says Ja voor De Wolven: a voorstel in the planner, a line on the
// card, the programme on the afspraak with every row, Koperkapel's name but
// never its money, and Neemt mee. Bram and Kees confirm, Ilse confirms her
// line: Rond, bevestigd, the fee proposals in Pot. A time change asks only
// De Wolven again and tells its members; Alles erna opschuiven moves the rest.
// The fourth band says Kunnen niet; once the server has a Bemiddelaar, Zoek
// een band voor ons puts that one slot in the mediator's queue. Vrijwilligers:
// + Taak, the group link, Sanne signs up, a neighbour as reserve, Weghalen
// with Ongedaan maken, the committee sees via de link. Draaiboek: the shared
// link, Uitloop +10 on every page, the band's Setlijst voor de organisator.
// Joris gets the commissielink: edits, sees fees, no phone, cannot delete or
// make links. Volgend jaar opnieuw copies without bands and names; Programma
// verwijderen erases names and links, the band sees Verwijderd.
// Every screen at 1440 and 390 without horizontal scroll, light and dark.
// SHOTS=<dir>: screenshots of every screen at both widths and both schemes.
// usage: node test/e2e/programma.mjs <baseURL> <newWolven> <newKoperkapel> <bin> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { checkOrganiserSet } from './organiser-set.mjs';
import { checkProgrammeOutside, act } from './programmabuiten.mjs';
const [BASE, NEW_W, NEW_K, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = iso(new Date(Date.now() + 45 * 864e5)), NEXT = iso(new Date(Date.now() + 410 * 864e5));
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&!t.hidden&&${re}.test(t.textContent)&&t.textContent`);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
const noScroll = p => p.ev(`const v=document.querySelector('.view.active');return document.scrollingElement.scrollWidth<=innerWidth+1&&(!v||v.scrollWidth<=v.clientWidth+1)`);
async function both(p, name, el, label, dark = true, prep = null) {
  for (const scheme of dark ? ['light', 'dark'] : ['light']) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const [w, h] of [[1440, 1000], [390, 844]]) {
      await p.size(w, h); await sleep(300);
      if (prep) await prep();
      if (el) await p.ev(`document.querySelector(${JSON.stringify(el)})?.scrollIntoView({block:'start'})`);
      await sleep(150);
      check(await noScroll(p), `${label}: no horizontal scroll at ${w} (${scheme})`, await p.ev(`return [document.scrollingElement.scrollWidth,innerWidth]`));
      if (SHOTS) await p.shot(`${SHOTS}/programma-${name}-${w}${scheme === 'dark' ? '-dark' : ''}.png`);
    }
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.size(1280, 900); await sleep(200);
}
const rowOf = (p, i) => p.ev(`const r=[...document.querySelectorAll('#prRows>li[data-kind=optreden]')][${i}];return r&&{id:+r.dataset.row,state:r.dataset.state,text:r.innerText}`);
const view = async p => (await call(p, 'POST', '/api/avond/programma/view', await p.ev(`return window.__key`))).j;

try {
  const I = await newPage(BASE), W = await newPage(BASE), K = await newPage(BASE), H = await newPage(BASE), S = await newPage(BASE), J = await newPage(BASE), X = await newPage(BASE);
  for (const p of [I, W, K, H, S, J, X]) { await visible(p); await p.size(1280, 900) }
  await W.join(NEW_W, 'Bram');
  await K.join(NEW_K, 'Kees');
  for (const n of ['Bram', 'Kees']) cli('trust', '-account', acct(n), '-lift-probation');
  cli('set', '-pow-bits', '8');
  const wsW = sql(`SELECT workspace_id FROM members WHERE display_name='Bram'`);
  const wsK = sql(`SELECT workspace_id FROM members WHERE display_name='Kees'`);

  // ---------- Ilse: /avond without a Bemiddelaar → Programma maken ----------
  check(sql('SELECT count(*) FROM accounts WHERE mediator_at IS NOT NULL') === '0', 'this server has no Bemiddelaar');
  await I.go('/avond');
  check(await I.until(`return !!document.getElementById('avDoor')&&!!document.getElementById('avProgramma')`, 8000), '/avond without a mediator: the door and, above it, Programma maken');
  check((await I.text('#avProg')).includes('meerdere optredens'), 'the line says what it is for: several sets on one afternoon or evening', await I.text('#avProg'));
  await both(I, 'entry', '#avProg', 'Entry');
  await I.click('#avProgramma');
  check(await I.until(`return !!document.querySelector('#prMake #avForm')`, 8000), 'Programma maken: one form');
  await both(I, 'form', '#prMake', 'Programma maken');
  // S95: the date field follows the member's language; the chosen day and times also read in words beside it.
  const longDay = (l, d) => new Intl.DateTimeFormat(l, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(d + 'T12:00'));
  const dayWords = p => p.ev(`const i=document.querySelector('#prMake #avDay');i.value='${DAY}';i.dispatchEvent(new Event('input',{bubbles:true}));const o=document.getElementById('avDayWords');return {lang:document.documentElement.lang,words:o?.textContent.trim()??null,beside:!!o&&i.closest('.avgrid')?.contains(o)}`);
  const dw = await dayWords(I);
  check(dw.lang === 'nl' && dw.words === longDay('nl', DAY) + ' · 14:00–18:00' && dw.beside, `S95: Programma maken's date in words beside the field ("${dw.words}")`, dw);
  await both(I, 'form-woorden', '#avDay', 'Programma maken, the day in words', true, () => dayWords(I));
  await I.ev(`document.cookie='ak_lang=de; path=/'`);
  await I.go('/avond');
  await I.until(`return document.documentElement.lang==='de'&&!!document.getElementById('avProgramma')`, 8000);
  await I.click('#avProgramma');
  await I.until(`return !!document.querySelector('#prMake #avForm')`, 8000);
  const dwDe = await dayWords(I);
  check(dwDe.lang === 'de' && dwDe.words === longDay('de', DAY) + ' · 14:00–18:00', `S95 de: the date in German words ("${dwDe.words}")`, dwDe);
  await both(I, 'form-de', '#avDay', 'Programma maken, German', true, () => dayWords(I));
  await I.ev(`document.cookie='ak_lang=; path=/; max-age=0'`);
  await I.go('/avond');
  await I.until(`return document.documentElement.lang==='nl'&&!!document.getElementById('avProgramma')`, 8000);
  await I.click('#avProgramma');
  await I.until(`return !!document.querySelector('#prMake #avForm')`, 8000);
  await I.size(1440, 1000); await sleep(200);
  check(await I.ev(`return [...document.querySelectorAll('#prMake .prtick')].every(l=>l.getBoundingClientRect().height<60&&l.getBoundingClientRect().width>500)`), 'the tick lines read whole at 1440', await I.ev(`return [...document.querySelectorAll('#prMake .prtick')].map(l=>{const r=l.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)]})`));
  await I.ev(`const f=document.getElementById('avForm');f.elements.day.value='${DAY}';f.elements.start.value='14:00';f.elements.end.value='18:00';f.elements.place.value='Speeltuin De Eik';
    f.elements.town.value='Utrecht';f.elements.region.value='utrecht';f.elements.kind.value='buurtfeest';f.elements.title.value='Buurtfeest Oosterpark';f.elements.slots.value='4';
    f.querySelector('[name=present][value=pa]').checked=true;f.querySelector('[name=present][value=stroom]').checked=true;
    f.elements.name.value='Ilse';f.elements.org.value='Buurtvereniging Oosterpark';f.elements.phone.value='06 1111 2222';f.elements.share_contact.checked=true;f.elements.adult.checked=true;f.requestSubmit()`);
  check(await I.until(`return document.getElementById('avCode')?.textContent.length>10`, 20000), 'the code shows once', await I.ev(`return document.getElementById('avMsg')?.textContent`));
  check((await I.text('#avWrap')).includes('beheert het programma'), '"Bewaar deze code. Wie hem heeft, beheert het programma."');
  const code = await I.text('#avCode');
  await both(I, 'code', '#avCode', 'Code', false);
  await I.click('[data-q=status]');
  check(await I.until(`return document.querySelectorAll('#prRows>li[data-kind=optreden]').length===4`, 8000), 'the programme: four sets');
  const req = +sql(`SELECT id FROM evening_requests WHERE mode='programma'`);
  await I.ev(`window.__key={code:${JSON.stringify(code)},request:${req}}`);
  check((await rowOf(I, 0)).text.includes('Tijd volgt nog') && (await I.text('#prBounds')).includes('14:00') && (await I.text('#prCount')).includes('0 van 4'), 'every set: Optreden n · Tijd volgt nog, between Begin and Einde', await rowOf(I, 0));
  await both(I, 'empty', '#prHeader', 'Programme, empty');

  // ---------- Tijdschema ----------
  await I.click('#prVerdelen');
  check(await I.until(`return document.querySelectorAll('#prVerdeelPanel [data-ombouw]').length===4&&!document.querySelector('#prVerdeelPanel [aria-pressed=true],#prVerdeelPanel .pri')`), 'Tijden verdelen: 10, 15, 20, 30 min, none preselected');
  check((await I.text('#prVerdeelPanel')).includes('15–30 minuten'), 'one line: a full changeover often takes 15–30 minutes');
  await I.click('#prVerdeelPanel [data-ombouw="10"]');
  check(await I.until(`return [...document.querySelectorAll('#prRows>li[data-kind=optreden] time')].map(t=>t.textContent).join()==='14:00–14:52,15:02–15:54,16:04–16:56,17:06–17:58'`), 'four sets spread evenly with 10 min changeover', await I.ev(`return [...document.querySelectorAll('#prRows time')].map(t=>t.textContent)`));
  await I.click('#prOnderdeel');
  check(await I.until(`return !!document.querySelector('#prRows .predit [name=label]')`), '+ Onderdeel opens the new row');
  await I.ev(`const f=document.querySelector('#prRows .predit');f.elements.label.value='Loterij';f.elements.start.value='14:45';f.elements.end.value='15:00';f.requestSubmit()`);
  check(await I.until(`const r=[...document.querySelectorAll('#prRows>li[data-kind=onderdeel]')][0];return r&&r.innerText.includes('Loterij')&&r.innerText.includes('Overlapt met')`), 'the Loterij overlaps set 1: "Overlapt met …", saved anyway');
  await I.click('#prSoundcheck');
  await I.click('#prSoundPanel [data-sc="20"]');
  check(await I.until(`const s=[...document.querySelectorAll('#prRows>li[data-kind=soundcheck] time')].map(t=>t.textContent);return s.join()==='12:40–13:00,13:00–13:20,13:20–13:40,13:40–14:00'`), '+ Soundcheck: four 20-minute rows ending at Begin', await I.ev(`return [...document.querySelectorAll('#prRows>li[data-kind=soundcheck]')].map(t=>t.innerText)`));
  check(await I.ev(`const s=[...document.querySelectorAll('#prRows>li[data-kind=soundcheck]')];return s[0].innerText.includes('Optreden 4')&&s[3].innerText.includes('Optreden 1')`), 'last band first');
  // invitations: a DM per slot
  const invite = async (i, band) => {
    const r = await rowOf(I, i);
    await I.click(`#prRows>li[data-row="${r.id}"] .prhead`);
    await I.until(`return !!document.querySelector('#prWho [name=band]')`);
    await I.ev(`document.querySelector('#prWho [name=band]').value=${JSON.stringify(band)};document.querySelector('#prWho [data-who=uitgenodigd]').click()`);
    check(await I.until(`return document.querySelector('#prRows>li[data-row="${r.id}"]')?.dataset.state==='uitgenodigd'`), `${band}: Uitnodiging verstuurd`);
    check(await I.until(`return !!document.querySelector('#prRows>li[data-row="${r.id}"] .prdm')`), `${band}: the row stays open with the text for the DM`);
    const dm = await I.ev(`return document.querySelector('#prRows .prdm').value`);
    check(/^Hoi! Willen jullie op .+ van \d\d:\d\d tot \d\d:\d\d spelen op Buurtfeest Oosterpark\? Kijk en zeg ja of nee: http/.test(dm), `${band}: the DM text with day, time and link`, dm);
    if (i === 1) await both(I, 'invite', '#prRows .predit', 'Invitation');
    await I.click('#prRows .predit [data-close]');
    return new URL(dm.match(/https?:\/\/\S+/)[0]).pathname;
  };
  const henk = await invite(0, "Henk's Hoeve"), wolven = await invite(1, 'Wolven'), koper = await invite(2, 'Koperkapel'), vierde = await invite(3, 'Zangkoor');
  // fee for De Wolven and Koperkapel
  for (const [i, fee] of [[1, '250'], [2, '300']]) {
    const r = await rowOf(I, i);
    await I.click(`#prRows>li[data-row="${r.id}"] .prhead`);
    await I.until(`return !!document.querySelector('#prRows .predit [name=fee]')`);
    await I.ev(`const f=document.querySelector('#prRows .predit');f.elements.fee.value='${fee}';f.requestSubmit()`);
    await I.until(`return !document.querySelector('#prRows .predit')`);
  }
  await both(I, 'tijdschema', '#pr-tijd', 'Tijdschema');

  // ---------- the bands ----------
  // Henk (no account) answers on the link: never bevestigd.
  await H.go(henk);
  check(await H.until(`return !!document.getElementById('progJa')`), 'Henk: the slot page signed out with Ja, wij spelen');
  check(!(await H.text('body')).includes('06 1111 2222') && (await H.text('#progOrder')).includes('1 van 4'), 'Henk: "Optreden 1 van 4", no phone before a yes');
  await both(H, 'plek', '#prog', 'Slot page');
  await H.ev(`document.getElementById('progBand').value="Henk's Hoeve";document.getElementById('progName').value='Henk';document.getElementById('progYes').submit()`);
  check(await H.until(`return !!document.getElementById('progWithdraw')&&document.body.innerText.includes('06 1111 2222')`), 'Henk: said yes, now sees Vragen? Bel Ilse, and Toch niet');
  await both(H, 'plek-ja', '#prog', 'Slot page after yes');
  // Bram: Ja voor De Wolven
  await W.go(wolven);
  check(await W.until(`return !!document.querySelector('#progLid button[name=ws]')`), 'Bram (a lid): Ja, voor Wolven');
  check((await W.text('#progFee')).includes('250'), 'Bram: the slot\'s fee');
  await W.click('#progLid button[name=ws]');
  check(await W.until(`return !!document.getElementById('progPlanner')&&!!document.getElementById('progAfspraak')`), 'Bram: "In jullie planner gezet" with Naar de afspraak');
  const ev = sql(`SELECT id||'|'||state||'|'||note FROM events WHERE workspace_id=${wsW} AND kind='optreden'`).split('|');
  check(ev[1] === 'voorstel' && ev[2].includes('Buurtfeest Oosterpark'), 'the gig is a voorstel in the planner, marked Programma', ev);
  await both(W, 'plek-lid', '#prog', 'Slot page, lid');
  await K.go(koper);
  await K.until(`return !!document.querySelector('#progLid button[name=ws]')`);
  await K.click('#progLid button[name=ws]');
  check(await K.until(`return !!document.getElementById('progPlanner')`), 'Kees: Ja voor Koperkapel');
  // the fourth: Kunnen niet
  await X.go(vierde);
  await X.until(`return !!document.getElementById('progNee')`);
  await X.click('#progNee');
  check(await X.until(`return document.body.innerText.includes('andere band')`), 'Kunnen niet: "De commissie vraagt een andere band"');
  await I.go('/avond');
  check(await I.until(`return document.querySelectorAll('#prRows>li[data-kind=optreden]').length===4`, 8000), 'Ilse reloads her programme from the code in this browser');
  const st = [];
  for (let i = 0; i < 4; i++) st.push((await rowOf(I, i)).text.replace(/\s+/g, ' '));
  check(st[0].includes('Ja (via de link, Henk)') && st[1].includes('Ja') && st[1].includes('Bram') && st[3].includes('Kan niet'), 'the rows: Ja (via de link, Henk), Ja · Wolven, Bram, Kan niet', st);

  // ---------- the band's afspraak ----------
  await W.go('/afspraak/' + ev[0] + '?afspraken=1');
  check(await W.until(`return !!document.getElementById('bkProgramme')`, 10000), 'De Wolven: Programma van de middag on the afspraak');
  const bp = await W.text('#bkProgramme');
  check(bp.includes("Henk's Hoeve") && bp.includes('Koperkapel') && bp.includes('Loterij') && bp.includes('Soundcheck'), 'every row; other bands named after their yes', bp);
  const card = await call(W, 'GET', `/api/band/bemiddeling/${req}/card`);
  check(card.j.card.lines.filter(l => l.party === 'band' && l.band !== +wsW).every(l => !l.fee && l.fee_hidden) && card.j.card.lines.find(l => l.band === +wsW).fee === 25000, 'the card: Koperkapel\'s money never reaches De Wolven (server-side)', card.j.card.lines);
  check(!(await W.text('#afAgreement')).includes('300'), 'and the page shows no other fee');
  // S95: no mediator on this programme: the hidden amount names only the organiser.
  const hidden = p => p.ev(`return [...document.querySelectorAll('#afAgreement .afhid'),document.getElementById('afOwnOnly')].map(e=>e?.textContent.trim()??'-')`);
  const hid = await hidden(W);
  check(hid.length >= 2 && hid.slice(0, -1).every(t => t === 'Bedrag alleen voor organisator') && hid.at(-1) === 'Je ziet alleen jullie eigen gage. De organisator ziet alle bedragen.', 'S95: without a mediator the card reads "Bedrag alleen voor organisator" and its foot names only the organiser', hid);
  await W.ev(`document.cookie='ak_lang=de; path=/'`);
  await W.go('/afspraak/' + ev[0] + '?afspraken=1');
  await W.until(`return document.documentElement.lang==='de'&&!!document.querySelector('#afAgreement .afhid')`, 10000);
  const hidDe = await hidden(W);
  check(hidDe.length >= 2 && hidDe.slice(0, -1).every(t => t === 'Betrag nur für den Veranstalter sichtbar') && !/Mediator/.test(hidDe.at(-1)), 'S95 de: "Betrag nur für den Veranstalter sichtbar"', hidDe);
  await both(W, 'kaart-de', '#afAgreement .afcard', 'Agreement card, German');
  // W57: the card's foot says the evening's span in the reader's language, never a Dutch word in de, en or fr.
  const foot = p => p.ev(`return document.querySelector('#afAgreement .affoot')?.textContent.replace(/\\s+/g,' ').trim()??''`);
  const footDe = await foot(W);
  check(footDe.includes('Ganzer Abend') && !footDe.includes('Hele avond'), 'W57 de: the card\'s foot reads Ganzer Abend', footDe);
  for (const [lng, word] of [['en', 'Whole evening'], ['fr', 'Toute la soirée']]) {
    await W.ev(`document.cookie='ak_lang=${lng}; path=/'`);
    await W.go('/afspraak/' + ev[0] + '?afspraken=1');
    await W.until(`return document.documentElement.lang==='${lng}'&&!!document.querySelector('#afAgreement .affoot')`, 10000);
    const f = await foot(W);
    check(f.includes(word) && !f.includes('Hele avond'), `W57 ${lng}: the card's foot reads ${word}`, f);
  }
  await W.ev(`document.cookie='ak_lang=; path=/; max-age=0'`);
  await W.go('/afspraak/' + ev[0] + '?afspraken=1');
  await W.until(`return document.documentElement.lang==='nl'&&!!document.getElementById('bkBrings')`, 10000);
  await both(W, 'kaart', '#afAgreement .afcard', 'Agreement card');
  check((await foot(W)).includes('Hele avond'), 'W57 nl: the card\'s foot still reads Hele avond', await foot(W));
  await W.ev(`const f=document.getElementById('bkBrings');f.querySelector('[value=drumstel]').checked=true;f.dispatchEvent(new Event('change'))`);
  await toast(W, /Bewaard/);
  check(sql(`SELECT brings FROM evening_lines WHERE workspace_id=${wsW}`).includes('drumstel'), 'Neemt mee: drumstel');
  await both(W, 'afspraak', '#bkProgramme', 'Afspraak programme');
  await W.click('#afAgreement .afline.mine [data-confirm]');
  await W.until(`return !document.querySelector('#afAgreement .afline.mine [data-confirm]')`);
  check(sql(`SELECT state FROM events WHERE id=${ev[0]}`) === 'optie', 'Bevestigen voor Wolven: optie');
  const kev = sql(`SELECT id FROM events WHERE workspace_id=${wsK} AND kind='optreden'`);
  await K.go('/afspraak/' + kev + '?afspraken=1');
  await K.until(`return !!document.querySelector('#afAgreement .afline.mine [data-confirm]')`, 10000);
  await K.click('#afAgreement .afline.mine [data-confirm]');
  await K.until(`return !document.querySelector('#afAgreement .afline.mine [data-confirm]')`);
  await I.go('/avond');
  await I.until(`return !!document.querySelector('#prCard [data-confirm]')`, 8000);
  await I.click('#prCard [data-confirm]');
  check(await I.until(`return document.querySelector('#prCard .afstate')?.dataset.s==='rond'`, 8000), 'Ilse confirms her line: Rond');
  check(sql(`SELECT state FROM events WHERE id=${ev[0]}`) === 'bevestigd' && sql(`SELECT fee_state FROM evening_asks WHERE request_id=${req} AND workspace_id=${wsW}`) === 'voorstel', 'the gig bevestigd, the fee a proposal in Pot');
  check((await rowOf(I, 0)).state === 'ja', "Henk's yes via the link is never bevestigd");
  // a time change: only De Wolven asks again; Alles erna opschuiven
  const before = sql(`SELECT count(*) FROM notices n JOIN members m ON m.id=n.member_id WHERE m.display_name='Bram'`);
  const r1 = await rowOf(I, 1);
  await I.click(`#prRows>li[data-row="${r1.id}"] .prhead`);
  await I.until(`return !!document.querySelector('#prRows .predit [name=start]')`);
  // W57: the row's begin and end read in words beside the fields (the browser's own time field may show 03:32 PM).
  const rowWords = (form, a, b) => I.ev(`const f=document.querySelector(${JSON.stringify(form)});f.elements.start.value='${a}';f.elements.end.value='${b}';f.elements.end.dispatchEvent(new Event('input',{bubbles:true}));const o=f.querySelector('.avwords');return {words:o?.textContent.trim()??null,desc:!!o?.id&&f.elements.start.getAttribute('aria-describedby')===o.id&&f.elements.end.getAttribute('aria-describedby')===o.id}`);
  const sw = await rowWords('#prRows .predit', '15:32', '16:24');
  check(sw.words === longDay('nl', DAY) + ' · 15:32–16:24' && sw.desc, `W57: a row's times in words beside the fields ("${sw.words}")`, sw);
  await both(I, 'rij-woorden', '#prRows .predit', 'Row editor, the times in words', true, () => rowWords('#prRows .predit', '15:32', '16:24'));
  await I.size(1280, 900);
  await I.ev(`const f=document.querySelector('#prRows .predit');f.elements.start.value='15:32';f.elements.end.value='16:24';f.requestSubmit()`);
  check(await toast(I, /Wolven moet deze tijd opnieuw bevestigen/), '"Wolven moet deze tijd opnieuw bevestigen"');
  check(sql(`SELECT count(*) FROM notices n JOIN members m ON m.id=n.member_id WHERE m.display_name='Bram'`) > before, 'De Wolven\'s members get the change notice');
  const bell = JSON.stringify((await call(W, 'GET', '/api/notices')).j ?? {});
  check(bell.includes('"event"') && !/"fee|€ ?250|250,00/.test(bell), 'the bell has the change, without the fee', bell.slice(0, 400));
  await I.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('opschuiven')).click()`);
  check(await I.until(`return [...document.querySelectorAll('#prRows>li[data-kind=optreden] time')].map(t=>t.textContent.slice(0,5)).join()==='14:00,15:32,16:34,17:36'`), 'Alles erna opschuiven: the later sets follow 30 min', await I.ev(`return [...document.querySelectorAll('#prRows>li[data-kind=optreden] time')].map(t=>t.textContent)`));
  check(sql(`SELECT state FROM events WHERE id=${ev[0]}`) === 'bevestigd', 'after Rond the gig stays bevestigd');

  // ---------- Zoek een band voor ons (only with a Bemiddelaar) ----------
  const r3 = await rowOf(I, 3);
  await I.click(`#prRows>li[data-row="${r3.id}"] .prhead`);
  check(await I.until(`return !!document.querySelector('#prWho')&&!document.querySelector('#prWho [data-who=zoek]')`), 'without a Bemiddelaar: no Zoek een band voor ons');
  sql(`INSERT INTO accounts(username, mediator_at) VALUES ('mila-bemiddelt', 1)`);
  await I.go('/avond');
  await I.until(`return document.querySelectorAll('#prRows>li[data-kind=optreden]').length===4`, 8000);
  await I.click(`#prRows>li[data-row="${r3.id}"] .prhead`);
  check(await I.until(`return !!document.querySelector('#prWho [data-who=zoek]')`), 'with a Bemiddelaar: Zoek een band voor ons');
  await I.click('#prWho [data-who=zoek]');
  check(await I.until(`return document.querySelector('#prRows>li[data-row="${r3.id}"]')?.dataset.state==='gezocht'`), 'the slot: Bemiddelaar zoekt');
  check(sql(`SELECT count(*) FROM evening_requests WHERE mode='' AND state='nieuw'`) === '1', 'one mediated request for that one slot');

  // ---------- Vrijwilligers ----------
  await I.size(390, 844);
  await I.click('[data-tab=hulp]');
  check(await I.until(`return getComputedStyle(document.getElementById('pr-hulp')).display!=='none'&&getComputedStyle(document.getElementById('pr-tijd')).display==='none'&&!!document.getElementById('prHelpEmpty')`), 'Vrijwilligers (390): "Wie helpt? …"');
  await both(I, 'hulp-empty', '#pr-hulp', 'Vrijwilligers, empty');
  await I.size(390, 844);
  await I.click('#prTaskAdd');
  await I.until(`return !!document.getElementById('prTaskForm')`);
  const tw = await rowWords('#prTaskForm', '14:00', '16:00');
  check(tw.words === longDay('nl', DAY) + ' · 14:00–16:00' && tw.desc, `W57: a task's times in words beside the fields ("${tw.words}")`, tw);
  await both(I, 'taak-woorden', '#prTaskForm', 'Task form, the times in words', true, () => rowWords('#prTaskForm', '14:00', '16:00'));
  await I.size(390, 844);
  await I.ev(`const f=document.getElementById('prTaskForm');const c=f.querySelector('[name=chip][value=bar]');c.checked=true;c.dispatchEvent(new Event('change'));f.elements.start.value='14:00';f.elements.end.value='16:00';f.elements.places.value='1';f.elements.info.value='Muntjes bij de kassa';f.requestSubmit()`);
  check(await I.until(`return document.querySelector('#prTasks tr[data-task]')?.innerText.includes('Bar')`), '+ Taak: Bar 14:00–16:00, 1');
  await I.click('#prHelpLink');
  await I.until(`return !!document.getElementById('prText-helpen')`);
  const helpText = await I.ev(`return document.getElementById('prText-helpen').value`);
  check(/Help je mee op Buurtfeest Oosterpark van .+\? Zet je naam bij een klus: http/.test(helpText), 'the group text with the link', helpText);
  const helpen = new URL(helpText.match(/https?:\/\/\S+/)[0]).pathname;
  await I.ev(`Object.defineProperty(navigator,'share',{value:undefined,configurable:true});Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.copied=t},configurable:true})`);
  await I.click('#prOpenText');
  check(await I.until(`return window.copied?.startsWith('Nog open: Bar 14:00–16:00 (1).')`), '"Nog open: Bar 14:00–16:00 (1). link"', await I.ev(`return window.copied`));
  // Sanne signs up; a neighbour as reserve; Weghalen with undo
  await S.go(helpen);
  await S.ev(`const f=document.querySelector('#progTasks form.f');f.querySelector('[name=name]').value='Sanne';f.submit()`);
  check(await S.until(`return !!document.getElementById('progMine')&&document.body.innerText.includes('06 1111 2222')`), 'Sanne: "Je staat bij Bar", the contact (tick on)');
  await S.ev(`const d=document.querySelector('#progTasks details:last-of-type form');d.querySelector('[name=name]').value='Kees';d.submit()`);
  await S.until(`return document.querySelectorAll('#progTasks .names li').length===2`);
  check((await S.text('#progTasks')).includes('reserve'), 'full: Kees is a reserve');
  await both(S, 'helpen', '#prog', 'Helpers page');
  await S.ev(`document.querySelector('#progTasks .names li:not(.me) form').submit()`);
  check(await S.until(`return !!document.getElementById('progUndo')`), 'Weghalen: Ongedaan maken');
  await S.click('#progUndo');
  check(await S.until(`return document.querySelectorAll('#progTasks .names li').length===2`), 'Ongedaan maken puts Kees back');
  await I.go('/avond');
  await I.until(`return !!document.getElementById('prTasks')`, 8000);
  check((await I.text('#prTasks')).includes('via de link'), 'the committee sees via de link');
  await I.ev(`const f=document.querySelector('[data-name-add]');f.querySelector('input').value='Truus';f.requestSubmit()`);
  check(await I.until(`return document.getElementById('prTasks').innerText.includes('Truus')&&document.getElementById('prTasks').innerText.includes('via de commissie')`), 'Ilse adds Truus: via de commissie');
  await both(I, 'hulp', '#pr-hulp', 'Vrijwilligers');

  // ---------- Draaiboek and Uitloop ----------
  await I.click('[data-tab=boek]');
  await I.click('#prDraaiLink');
  await I.until(`return !!document.getElementById('prText-draaiboek')`);
  const draai = new URL((await I.ev(`return document.getElementById('prText-draaiboek').value`)).match(/https?:\/\/\S+/)[0]).pathname;
  sql(`UPDATE evening_requests SET day='${iso(new Date())}' WHERE id=${req}`);
  check((await call(I, 'POST', '/api/avond/programma/uitloop', { code, request: req, minutes: 10 })).status === 200, 'on the day: Uitloop +10');
  await I.go('/avond');
  check(await I.until(`return document.getElementById('prLate')?.textContent.includes('10 min')`, 8000), 'the committee sees "Loopt 10 min uit"');
  await S.go(helpen);
  check((await S.text('body')).includes('Loopt 10 min uit'), 'the helpers page shows the uitloop');
  await J.go(draai);
  check((await J.text('body')).includes('Loopt 10 min uit') && (await J.text('body')).includes('Sanne') && (await J.text('body')).includes('Drumstel'), 'the draaiboek: uitloop, who helps, Neemt mee', await J.text('body'));
  await both(J, 'draaiboek', '#prog', 'Draaiboek page');
  await W.go('/afspraak/' + ev[0] + '?afspraken=1');
  check(await W.until(`return document.getElementById('bkProgramme')?.innerText.includes('Loopt 10 min uit')`, 10000), 'the band\'s afspraak shows the uitloop');
  await I.go('/avond');
  await I.until(`return !!document.getElementById('pr-boek')`, 8000);
  await I.click('[data-tab=boek]');
  await both(I, 'draaiboek-tab', '#pr-boek', 'Draaiboek tab');
  sql(`UPDATE evening_requests SET day='${DAY}' WHERE id=${req}`);
  // the band's Setlijst voor de organisator stays the existing Erna action
  const song = (await call(W, 'POST', '/api/songs', { body: 'Title: Speeltuinlied\nComposer: Anna Mol\n\n[Refrein]\nG D\nDe schommel gaat\n' })).j.id;
  const list = (await call(W, 'POST', '/api/setlists', { name: 'Buurtfeest', items: [{ song }] })).j.id;
  sql(`UPDATE events SET day='${iso(new Date(Date.now() - 2 * 864e5))}',setlist_id=${list} WHERE id=${ev[0]}`);
  await checkOrganiserSet(W, ev[0], 'Speeltuinlied — Anna Mol', SHOTS, 'programma');
  sql(`UPDATE events SET day='${DAY}',setlist_id=NULL WHERE id=${ev[0]}`);

  // ---------- the commissielink (Joris) ----------
  await I.go('/avond');
  await I.until(`return !!document.getElementById('prMore')`, 8000);
  await I.ev(`document.getElementById('prMore').open=true`);
  await I.click('#prCommLink');
  check(await I.until(`return !!document.getElementById('prText-commissie')`), 'Commissielink maken');
  const comm = new URL((await I.ev(`return document.getElementById('prText-commissie').value`)).match(/https?:\/\/\S+/)[0]).pathname;
  await J.go(comm);
  check(await J.until(`return document.querySelectorAll('#prRows>li[data-kind=optreden]').length===4`, 8000), 'Joris opens the commissielink: the programme');
  check(!(await J.text('#avWrap')).includes('06 1111 2222') && !(await J.ev(`return !!document.querySelector('[data-q=delete],#prCommLink')`)) && (await J.text('#prCard')).includes('250'), 'no phone, no delete, no commissielink; the fees', await J.text('#prHeader'));
  const tok = comm.split('/').pop();
  check((await call(J, 'POST', '/api/avond/programma/link', { link: tok, kind: 'commissie' })).status === 403 && (await call(J, 'POST', '/api/avond/delete', { link: tok })).status === 404, 'the API agrees (403/404)');
  await both(J, 'commissie', '#prHeader', 'Commissielink');

  // ---------- Volgend jaar, then Programma verwijderen ----------
  await I.go('/avond');
  await I.until(`return !!document.getElementById('prNextYear')`, 8000);
  await I.ev(`document.getElementById('prMore').open=true;const f=document.getElementById('prNextYear');f.querySelector('input').value='${NEXT}';f.requestSubmit()`);
  check(await toast(I, /zonder bands en namen/), 'Volgend jaar opnieuw');
  const ny = sql(`SELECT id FROM evening_requests WHERE mode='programma' AND day='${NEXT}'`);
  check(sql(`SELECT count(*) FROM evening_slots WHERE request_id=${ny} AND kind='optreden' AND band<>''`) === '0' && sql(`SELECT count(*) FROM evening_task_names t JOIN evening_tasks k ON k.id=t.task_id WHERE k.request_id=${ny}`) === '0', 'copied without bands and names');
  // ---------- outside the app (O08 cases, also in buiten.mjs), on next year's programme ----------
  {
    const key = { code, request: +ny };
    let v = (await act(BASE, key, 'view')).j;
    const first = v.slots.find(x => x.kind === 'optreden');
    v = (await act(BASE, key, 'band', { rev: v.rev, slot: first.id, how: 'uitgenodigd', band: 'Nieuwe band' })).j;
    const plek = '/avond/plek/' + v.slots.find(x => x.id === first.id).link;
    const h = (await act(BASE, key, 'link', { kind: 'helpen' })).j.tokens.helpen, d = (await act(BASE, key, 'link', { kind: 'draaiboek' })).j.tokens.draaiboek;
    await checkProgrammeOutside(H, BASE, { plek, helpen: '/avond/helpen/' + h, draaiboek: '/avond/draaiboek/' + d },
      { title: 'Buurtfeest Oosterpark', town: 'Utrecht', task: 'Bar', band: "Henk's Hoeve", name: 'Henk', helper: 'Wim', money: ['250', '300'], never: ['06 1111 2222', 'Eikstraat'] }, SHOTS, 'programma-volgendjaar');
  }
  await I.go('/avond');
  await I.until(`return !!document.getElementById('avRequests')`, 8000);
  await I.ev(`const s=document.getElementById('avRequests');s.value='${req}';s.dispatchEvent(new Event('change'))`);
  await I.until(`return document.getElementById('prTitle')&&!!document.querySelector('#prRows [data-state=ja]')`, 8000);
  // the picked programme redraws once it has loaded; ask when it stands still
  await I.until(`return document.getElementById('avRequests')?.value==='${req}'&&!!document.querySelector('#prFoot [data-q=delete]')`, 8000);
  await sleep(600);
  await I.click('#prFoot [data-q=delete]');
  check(await I.until(`return !document.getElementById('avDelete').hidden`), 'Programma verwijderen asks first and says what goes');
  await both(I, 'delete', '#avDelete', 'Delete', true, async () => {
    check(await I.ev(`return !!document.getElementById('avDelete')&&!document.getElementById('avDelete').hidden`), 'the delete question stays open when the window changes size');
  });
  await I.click('[data-q=delyes]');
  await I.until(`return !document.getElementById('avDelete')||document.getElementById('avDelete').hidden`, 8000);
  check(sql(`SELECT count(*) FROM evening_task_names t JOIN evening_tasks k ON k.id=t.task_id WHERE k.request_id=${req}`) === '0' && sql(`SELECT count(*) FROM evening_links WHERE request_id=${req}`) === '0' && sql(`SELECT phone FROM evening_requests WHERE id=${req}`) === '', 'erased: names, links, phone');
  const asks = (await call(W, 'GET', '/api/band/bemiddeling')).j?.asks ?? [];
  check(asks.some(a => a.request === req && a.state === 'verwijderd'), 'De Wolven sees Verwijderd door de organisator', asks);
  const gone = await fetch(BASE + helpen);
  check(gone.status === 404, 'the helpers link is gone');
  finish();
} catch (e) { finish(e) }
