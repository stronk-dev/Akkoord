// Browser test of the event brief link (U14): a lid opens the day sheet of a
// confirmed gig, ticks the contact and the setlist titles, makes a link, and
// a signed-out browser (crew without an account) sees the times, place,
// contact and titles, never lyrics, notes, member names or the unticked
// catering and stage plot; a second link with Catering ticked shows it.
// Revoking the first link makes it stop. A gig that is only an
// optie offers no link.
// One link per outsider (E14): on the gig page a lid taps Briefing on the
// open guitar part, names the friend who stands in and the fee, and Delen
// hands the link to the phone's share sheet (two taps). Signed out, that
// person gets their part, the set as scat, the fee and an agenda entry
// (briefbuiten.mjs, O08's family); their own row then says so; a member's
// row gets their own link; Intrekken in the same sheet stops it.
// What changed (S87): the room link ticks what the band needs from the room;
// a set change tells Vera, the invaller on the gig, in her bell, and her
// page and the room's say "Gewijzigd op {dag}: set, tijden" on top.
// A rehearsal briefing (W33, R4 Henk who reads paper, R5 a dep): on a
// confirmed rehearsal's page Briefing sits on the line-up row too, without a
// fee; the page says Repetitie, when it begins, where and the set as scat;
// the crew and room link stays a gig's.
// Met echte tekst (W85): ticked on Tess's link, her page alone shows the
// lyrics, once she taps Songtekst tonen; no preview crawler, HEAD or
// prefetch ever gets them (W91); withdrawn it shows nothing. Per song (W86): Vera sits out the song
// whose bass Anna takes that evening.
// usage: node test/e2e/brief.mjs <baseURL> <invite> <db> (screenshots: E2E_SHOTS)
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { checkOrganiserSet } from './organiser-set.mjs';
import { checkBriefOutside } from './briefbuiten.mjs';
import { checkPublicLanguage } from './publang.mjs';
import { execFileSync } from 'node:child_process';
import { CRAWLERS, fetchAs } from './buiten-lib.mjs';
const [BASE, INV, DB] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const sql = q => execFileSync('sqlite3', [DB, '.timeout 3000', q], { encoding: 'utf8' }).trim();
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j,t}})()`;
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = ymd(new Date(Date.now() + 20 * 864e5)), OPT = ymd(new Date(Date.now() + 21 * 864e5));

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.size(1440, 900);
  await A.go('/liedjes');
  const song = (await A.ev(req('POST', '/api/songs', { body: 'Title: Kadelicht\nComposer: Vera Vos\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts in de stille straat\n' }))).j.id;
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Winterset', items: [{ song, note: 'maanlicht intro' }] }))).j;
  await A.ev(req('PUT', '/api/stageplot', { body: { items: [{ k: 'drums', x: 50, y: 20 }], inputs: [{ ch: 1, src: 'Kick', mic: 'Beta 52' }] }, rev: 0 }));
  const ev = (await A.ev(req('POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'De Kroeg', note: 'geheimpje van de band', setlist: set.id,
    details: { load_in: '17:30', doors: '20:00', contact: 'Joost', phone: '06-12345678', address: 'Markt 1, Utrecht', parking: 'Achterom', catering: 'Zilverspoorsoep', notes: 'Gage contant' } }))).j;
  const opt = (await A.ev(req('POST', '/api/planner/events', { day: OPT, part: 'avond', kind: 'optreden', place: 'Het Café', state: 'optie' }))).j;
  check(ev?.id && opt?.id, 'a confirmed gig and an optie', [ev, opt]);

  // ---------- the lid makes the link from the gig's Draaiboek (I09) ----------
  // I09: the Draaiboek and its Brief live on the gig's page; the day sheet no longer has them behind ⋯.
  await A.go(`/afspraak/${ev.id}?fase=voor`);
  await A.until(`return document.querySelector('#vAfspraak [data-b=draaiboek] [data-g=brief]')`, 8000);
  await A.click('#vAfspraak [data-b=draaiboek] [data-g=brief]');
  check(await A.until(`return document.querySelector('#gsBrief [data-b=make]')`, 8000), 'the day sheet of a confirmed gig offers Briefing zonder account', await A.ev(`return document.getElementById('gsBrief')?.innerText`));
  const notice = await A.text('#gsBrief');
  check(/Geen liedteksten of interne notities/.test(notice) && /Werkt tot en met/.test(notice), 'the brief excludes lyrics and internal notes and shows its expiry', notice);
  check(await A.ev(`const plot=document.querySelector('#gsBrief input[name=plot]');return !!plot && !plot.checked && /voornamen, inputlijst en aanwijzingen voor de techniek/.test(plot.labels[0].textContent)`), 'including first names and technical details in the stage plan requires an explicit tick', notice);
  await A.ev(`document.querySelector('#gsBrief input[name=contact]').click();document.querySelector('#gsBrief input[name=setlist]').click()`);
  await A.click('#gsBrief [data-b=make]');
  const url = await A.until(`return document.getElementById('gbUrl')?.value`);
  check(/\/optreden\/[A-Za-z0-9_-]+$/.test(url || ''), 'a read-only link for the crew', url);
  check(/contact, setlijst/.test(await A.text('#gbLinks')), 'the list says what the link shows', await A.text('#gbLinks'));
  if (SHOTS) { await A.ev(`document.getElementById('gsBrief').scrollIntoView()`); await A.shot(SHOTS + '/brief-sheet-1440.png') }
  await A.size(390, 844); await sleep(200);
  if (SHOTS) { await A.ev(`document.getElementById('gsBrief').scrollIntoView()`); await A.shot(SHOTS + '/brief-sheet-390.png') }
  // W57: a tick in a small label is a whole checkbox (no squeezed dot) on a 44 px row, in both themes.
  for (const theme of ['light', 'dark']) {
    await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`); await sleep(100);
    const box = await A.ev(`return [...document.querySelectorAll('#gsBrief .gbpick input[type=checkbox]')].map(i=>{const r=i.getBoundingClientRect(),l=i.closest('label').getBoundingClientRect();return {n:i.name,w:Math.round(r.width),h:Math.round(r.height),row:Math.round(l.height)}})`);
    check(box.length >= 3 && box.every(b => b.w >= 13 && b.h >= 13 && Math.abs(b.w - b.h) <= 2 && b.row >= 44), 'the brief\'s ticks are whole checkboxes on 44 px rows at 390 (' + theme + ')', box);
    if (SHOTS) { await A.ev(`document.querySelector('#gsBrief .gbpick').scrollIntoView({block:'center'})`); await A.shot(SHOTS + `/w57-brief-ticks-390-${theme}.png`) }
  }
  await A.ev(`delete document.documentElement.dataset.theme`);
  check(await A.ev(`const b=document.querySelector('#gsBrief [data-b=make]').getBoundingClientRect();return b.right<=390&&document.getElementById('gigSheet').scrollWidth<=document.getElementById('gigSheet').clientWidth+1`), 'fits a phone without sideways scrolling');
  await A.size(1440, 900);

  // ---------- signed out: what the crew sees ----------
  const O = await newPage(BASE); // a fresh browser context: signed out
  await O.size(390, 844);
  await O.send('Page.navigate', { url }); await sleep(800);
  const view = await O.ev(`return document.body.innerText`);
  check(/Optreden · Gigband/.test(view) && /De Kroeg/.test(view) && /17:30/.test(view) && /20:30/.test(view) && /Markt 1, Utrecht/.test(view) && /Achterom/.test(view), 'signed out: times, place, address, parking', view);
  check(/Joost/.test(view) && await O.ev(`return !!document.querySelector('a[href="tel:0612345678"]')`) && /Kadelicht/.test(view), 'the ticked contact (tel: link) and setlist titles', view);
  check(!/Vera Vos|vlinderkoorts|stille straat|maanlicht|geheimpje|Zilverspoor|Gage|Anna|Winterset|Beta 52|Inputlijst/.test(view), 'no lyrics, notes, member names or the unticked catering and stage plot', view);
  check(!(await O.ev(`return !!document.querySelector('script')`)) && await O.ev(`return document.querySelector('meta[name=robots]')?.content==='noindex'`), 'no script, noindex');
  check(await O.ev(`return document.documentElement.scrollWidth<=390`), 'the brief fits a phone');
  if (SHOTS) await O.shot(SHOTS + '/brief-public-390.png');
  check(await O.ev(`return document.documentElement.lang==='nl'&&document.querySelector('#pubLangs [aria-current]')?.textContent==='Nederlands'`), 'a Dutch browser reads it in Dutch, with the language switch in the footer');
  // The sound engineer abroad (P0-45): the same link in their browser's language.
  await checkPublicLanguage(newPage, BASE, url, { name: 'brief', keys: ['pub.g.times', 'pub.g.where', 'pub.g.setlist', 'pub.g.contact', 'pub.g.footBrief'], never: ['Tijden', 'Setlijst', 'Alleen lezen'], shots: SHOTS });

  // ---------- a second link with the catering ticked ----------
  await A.ev(`document.querySelector('#gsBrief input[name=catering]').click()`);
  await A.click('#gsBrief [data-b=make]');
  const url2 = await A.until(`const v=document.getElementById('gbUrl')?.value;return v&&v!==${JSON.stringify(url)}&&v`);
  check(/catering/.test(await A.text('#gbLinks')), 'the list says the second link shows the catering', await A.text('#gbLinks'));
  await O.send('Page.navigate', { url: url2 }); await sleep(800);
  const view2 = await O.ev(`return document.body.innerText`);
  check(/Catering/.test(view2) && /Zilverspoorsoep/.test(view2) && !/Joost|Kadelicht|Gage/.test(view2), 'ticked catering shows; the unticked contact and titles do not', view2);

  // ---------- revoke ----------
  // I09: the Draaiboek and its Brief live on the gig's page; the day sheet no longer has them behind ⋯.
  await A.go(`/afspraak/${ev.id}?fase=voor`);
  await A.until(`return document.querySelector('#vAfspraak [data-b=draaiboek] [data-g=brief]')`, 8000);
  await A.click('#vAfspraak [data-b=draaiboek] [data-g=brief]');
  await A.until(`return document.querySelector('#gbLinks [data-b=revoke]')`, 8000);
  await A.click('#gbLinks [data-b=revoke]'); await sleep(100);
  await A.click('#gbLinks [data-b=revoke]');
  check(await A.until(`const r=await (await fetch('/api/planner/events/${ev.id}/briefs')).json();return r.links.length===1&&r.links[0].catering`), 'Intrekken removes the first link');
  await O.send('Page.navigate', { url }); await sleep(800);
  check(/werkt niet meer/.test(await O.ev(`return document.body.innerText`)), 'the revoked link no longer works');
  await A.ev(`document.getElementById('gigSheet')?.close()`);

  // ---------- an optie: no link yet ----------
  // I09: the Draaiboek and its Brief live on the gig's page; the day sheet no longer has them behind ⋯.
  await A.go(`/afspraak/${opt.id}?fase=voor`);
  await A.until(`return document.querySelector('#vAfspraak [data-b=draaiboek] [data-g=brief]')`, 8000);
  await A.click('#vAfspraak [data-b=draaiboek] [data-g=brief]');
  check(await A.until(`return /pas als het optreden bevestigd is/.test(document.getElementById('gsBrief')?.textContent||'')`, 8000) && !(await A.ev(`return !!document.querySelector('#gsBrief [data-b=make]')`)), 'an optie offers no link yet');
  // The direct booking has exactly one organiser line. Neither the public
  // brief nor this independent, revocable code unlocks the private set.
  const past = (await A.ev(req('POST', '/api/planner/events', { day: ymd(new Date(Date.now() - 2*864e5)),
    part: 'avond', kind: 'optreden', place: 'Kade', state: 'bevestigd', start: '20:00', note: 'Binnenkomst zijdeur', setlist: set.id }))).j;
  await A.go('/afspraak/' + past.id);
  await A.until(`return !!document.querySelector('#afAgreement summary')`);
  await A.click('#afAgreement summary');
  await A.until(`return !!document.querySelector('#afTerms')`);
  for (const w of [390,1440]) {
    await A.size(w,w===390?844:960);
    check(await A.ev(`const f=document.querySelector('#afTerms');return f.elements.set_start.value==='20:00'&&f.scrollWidth<=f.clientWidth+1&&f.getBoundingClientRect().right<=innerWidth+1&&[...f.querySelectorAll('input')].every(i=>i.offsetHeight>=44)`), `${w}: direct booking form fits and inherits the agreed start`);
  }
  await A.type('#afTerms [name=label]', 'Café Kade');
  await A.type('#afTerms [name=fee]', '175.50');
  await A.type('#afTerms [name=included]', 'Geluid');
  await A.click('#afTerms [type=submit]');
  check(await A.until(`return document.querySelectorAll('#afAgreement .afline').length===1&&!!document.querySelector('#afAgreement .afline[data-party=organisator]')`), 'only the organiser line');
  await A.click('#afAgreement [data-share]');
  const code = await A.until(`return document.querySelector('[data-direct-code]')?.textContent`);
  check(/^DIRECT-/.test(code), 'the band shares a separate agreement code');
  await O.go('/avond');
  await O.until(`return !!document.querySelector('#avWrap [data-q=other]')`);
  await O.click('#avWrap [data-q=other]');
  await O.type('#avTyped', code);
  await O.click('#avOpen');
  await O.until(`return !!document.querySelector('#avWrap .afcard [data-confirm]')`);
  check(/175,50/.test(await O.text('#avWrap')) && !/Vera Vos|Kadelicht|vlinderkoorts|zijdeur|Buma|Anna|Winterset/.test(await O.text('#avWrap')), 'organiser sees the fee and no set, notes, members or unrelated fields');
  for (const w of [390,1440]) {
    for (const [p,sel] of [[A,'#afAgreement'],[O,'#avWrap']]) {
      await p.size(w,w===390?844:960);
      check(await p.ev(`const c=document.querySelector('${sel} .afcard');c.scrollIntoView();return c.textContent.includes('Café Kade')&&c.textContent.includes('Geluid')&&c.scrollWidth<=c.clientWidth+1&&c.getBoundingClientRect().right<=innerWidth+1`), `${w}: organiser card fits on ${sel}`);
    }
    if (SHOTS) await O.shot(`${SHOTS}/brief-organiser-${w}.png`);
  }
  await O.click('#avWrap [data-confirm]');
  check(await O.until(`return !!document.querySelector('#avWrap .afline .ok')`), 'organiser confirms without signing in');
  await A.go('/afspraak/' + past.id + '?afspraken=1');
  check(await A.until(`return !!document.querySelector('#afAgreement .afline .ok')`), 'band sees the confirmation on the gig');
  await A.click('#afAgreement [data-revoke]');
  await A.until(`return !document.querySelector('#afAgreement [data-revoke]')`);
  check((await O.ev(req('POST','/api/avond/direct',{code}))).status===404, 'revoking the agreement code stops access');
  await checkOrganiserSet(A, past.id, 'Kadelicht — Vera Vos', SHOTS, 'brief');

  // ---------- one link per outsider: a personal gig brief from the line-up ----------
  const annaId = (await A.ev(`return (await (await fetch('/api/me')).json()).id`));
  check((await A.ev(req('PUT', `/api/planner/events/${ev.id}/lineup`, { slots: [{ role: 'zang', member: annaId }, { role: 'gitaar' }] }))).status === 200, 'the gig has an open guitar part');
  await A.size(390, 844);
  await A.go('/afspraak/' + ev.id);
  const open = `.plslot [data-a=brief][data-member="0"][data-role="gitaar"]`;
  check(await A.until(`return !!document.querySelector('${open}')`, 8000), 'the open part offers Briefing', await A.ev(`return document.querySelector('.plslots')?.innerText`));
  await A.ev(`window.__shared=null;Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.__shared=d}})`);
  await A.ev(`document.querySelector('${open}').scrollIntoView({block:'center'})`);
  await A.click(open); // tap 1
  check(await A.until(`return !!document.querySelector('#pbDlg[open] [data-b=share]')`), 'the personal brief sheet opens');
  const sheet = await A.text('#pbDlg');
  check(/gitaar/.test(sheet) && /zonder account/.test(sheet) && /klanken in plaats van songtekst/.test(sheet), 'the sheet says who, what it carries and that it has no lyrics', sheet);
  await A.type('#pbName', 'Ruben');
  await A.type('#pbFee', '50');
  check(await A.ev(`const d=document.querySelector('#pbDlg');return d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().right<=innerWidth+1&&document.querySelector('#pbDlg [data-b=share]').offsetHeight>=44`), '390: the sheet fits with a full-size Delen');
  if (SHOTS) await A.shot(SHOTS + '/brief-person-sheet-390.png');
  await A.click('#pbDlg [data-b=share]'); // tap 2
  const shared = await A.until(`return window.__shared`);
  check(/\/optreden\/[A-Za-z0-9_-]+$/.test(shared?.url || '') && /Ruben/.test(shared?.text || ''), 'Delen hands the personal link to the share sheet', shared);
  const personal = shared.url;
  await A.size(1440, 900); await sleep(200);
  if (SHOTS) await A.shot(SHOTS + '/brief-person-sheet-1440.png');
  await A.ev(`document.getElementById('pbDlg').close()`);
  check(await A.until(`return /Ruben/.test(document.querySelector('${open}')?.textContent||'')`), 'the row now says the part has a briefing for Ruben', await A.ev(`return document.querySelector('${open}')?.textContent`));
  const never = ['vlinderkoorts', 'stille straat', 'maanlicht', 'geheimpje', 'Gage contant', 'Winterset', 'Anna', 'Vera Vos'];
  await checkBriefOutside(O, personal, { person: 'Ruben', role: 'gitaar', fee: '€ 50,00', title: 'Kadelicht', never }, SHOTS, 'brief-person');
  await checkPublicLanguage(newPage, BASE, personal, { name: 'brief-person', keys: ['pub.g.times', 'pub.g.setlist'], never: ['Tijden', 'Setlijst', 'Speel je mee?'], shots: SHOTS });

  // The band picks a reference take after the link went out: a chapter of a
  // longer rehearsal. Until this server has cut it, the page says it is being
  // prepared (the cut itself: Go TestPersonalBriefReferenceCut, real ffmpeg).
  sql(`INSERT INTO recordings(workspace_id,day,size,state,visibility,shared_at,duration,chapters_json)
    SELECT workspace_id,'${DAY}',1,'published','band',unixepoch(),300,'[{"start":13.6,"end":77,"song":${song},"id":"take"}]' FROM songs WHERE id=${song};
    INSERT INTO song_refs(workspace_id,song_id,recording_id,chapter,set_at)
    SELECT workspace_id,${song},id,'take',unixepoch()*1000 FROM recordings WHERE id=last_insert_rowid()`);
  await O.size(390, 844);
  await O.send('Page.navigate', { url: personal }); await sleep(800);
  const pending = await O.ev(`const r=document.querySelector('#s1 .ref');return {text:r?.textContent||'',audio:!!document.querySelector('#s1 audio'),fits:document.documentElement.scrollWidth<=390}`);
  check(/wordt klaargezet/.test(pending.text) && !pending.audio && pending.fits, 'a reference take still being cut: the page says so, no player yet', pending);
  if (SHOTS) await O.shot(SHOTS + '/brief-person-pending-390.png');

  // Ik speel mee (leader's decision, 22 Dec): the part counts as filled only
  // once Ruben confirms on his page; until then the row says so.
  const row = `.plslot:has([data-a=brief][data-member="0"][data-role="gitaar"])`;
  check(await A.until(`return /nog niet bevestigd/.test(document.querySelector('${open}')?.textContent||'') && document.querySelector('${row}')?.dataset.state==='open'`),
    'before Ruben confirms: "Briefing: Ruben, nog niet bevestigd" and the part stays open', await A.ev(`return document.querySelector('${row}')?.innerText`));
  const ask = await O.ev(`const b=document.querySelector('#meedoen button[value=ja]');return {q:document.querySelector('#meedoen')?.innerText||'',h:b?.offsetHeight||0,fits:document.documentElement.scrollWidth<=390}`);
  check(/Speel je mee\?/.test(ask.q) && ask.h >= 44 && ask.fits, 'his page asks "Speel je mee?" with a full-size Ik speel mee', ask);
  await O.click('#meedoen button[value=ja]'); // one tap, signed out: the link is the authority
  check(await O.until(`return /Je speelt mee\./.test(document.querySelector('#meedoen')?.innerText||'') && !!document.querySelector('#meedoen button[value=nee]')`, 8000),
    'Ik speel mee: the page says he plays and offers Toch niet', await O.ev(`return document.querySelector('#meedoen')?.innerText`));
  if (SHOTS) await O.shot(SHOTS + '/brief-person-confirmed-390.png');
  check(await A.until(`const r=document.querySelector('${row}');return r?.dataset.state==='invaller' && /speelt mee/.test(r.querySelector('[data-a=brief]')?.textContent||'') && /Ruben/.test(r.querySelector('.plsn')?.textContent||'')`, 10000),
    'the line-up counts the guitar part as filled by Ruben, live', await A.ev(`return document.querySelector('${row}')?.outerHTML`));
  const bell = await A.ev(`return (await (await fetch('/api/notices')).json()).filter(n=>n.kind==='event'&&n.what==='playing').map(n=>n.subject)`);
  check(bell.length === 1 && bell[0] === 'Ruben', 'the regelaar who made the link gets a notice', bell);
  // Toch niet opens the part again; Ik speel toch mee fills it again.
  await O.click('#meedoen button[value=nee]');
  check(await A.until(`const r=document.querySelector('${row}');return r?.dataset.state==='open' && /speelt niet mee/.test(r.querySelector('[data-a=brief]')?.textContent||'')`, 10000), 'Toch niet: the part is open again');
  await O.until(`return !!document.querySelector('#meedoen button[value=ja]')`);
  await O.click('#meedoen button[value=ja]');
  check(await A.until(`return document.querySelector('${row}')?.dataset.state==='invaller'`, 10000), 'Ik speel toch mee: filled again');

  // A member's own row: their own link, with the part from the line-up.
  await A.click(`.plslot [data-a=brief][data-member="${annaId}"]`);
  await A.until(`return !!document.querySelector('#pbDlg[open] [data-b=share]')`);
  check(!(await A.ev(`return !!document.getElementById('pbName')`)), "a member's row needs no name");
  await A.click('#pbDlg [data-b=share]');
  const own = (await A.until(`return window.__shared?.url!==${JSON.stringify(personal)}&&window.__shared?.url`));
  await A.ev(`document.getElementById('pbDlg').close()`);
  await O.send('Page.navigate', { url: own }); await sleep(800);
  const ownView = await O.ev(`return document.body.innerText`);
  check(/Voor Anna/.test(ownView) && /zang/.test(ownView) && !/Ruben|50,00/.test(ownView), "the member's page has their part and not the other person's fee", ownView);

  // Intrekken from the same sheet.
  await A.click(open);
  await A.until(`return !!document.querySelector('#pbDlg[open] #pbOld:not([hidden]) [data-b=revoke]')`);
  await A.click('#pbDlg [data-b=revoke]'); await sleep(100);
  await A.click('#pbDlg [data-b=revoke]');
  await A.until(`return document.querySelector('#pbDlg #pbOld').hidden`);
  await A.ev(`document.getElementById('pbDlg').close()`);
  await O.send('Page.navigate', { url: personal }); await sleep(800);
  check(/werkt niet meer/.test(await O.ev(`return document.body.innerText`)), "the withdrawn personal link no longer works");
  check(await A.until(`return !/Ruben/.test(document.querySelector('${open}')?.textContent||'x')`), 'the row drops the name once withdrawn');
  check(await A.until(`return document.querySelector('${row}')?.dataset.state==='open'`), 'revoking the confirmed link opens the part again', await A.ev(`return document.querySelector('${row}')?.outerHTML`));

  // ---------- W85: Met echte tekst on one person's link (AGENTS.md rule 1) ----------
  // Tess fills in on guitar and sings a backing line: the lid ticks Met echte
  // tekst; only her link shows the lyrics, and withdrawing it stops it.
  await A.size(390, 844);
  await A.ev(`window.__shared=null`);
  await A.click(open);
  await A.until(`return !!document.querySelector('#pbDlg[open] [data-b=share]')`);
  const tick = await A.ev(`const i=document.getElementById('pbLyrics');return {on:!!i, checked:!!i?.checked, line:document.getElementById('pbLyr')?.innerText||''}`);
  check(tick.on && !tick.checked && /Met echte tekst/.test(tick.line) && /Alleen deze link toont dan de songtekst/.test(tick.line), 'the sheet offers Met echte tekst, off, with one plain line', tick);
  await A.type('#pbName', 'Tess');
  await A.click('#pbLyrics');
  check(await A.until(`return /met de songtekst/.test(document.querySelector('#pbDlg .pbhas')?.innerText||'')`), 'ticked: the list says the chords come with the lyrics', await A.text('#pbDlg .pbhas'));
  for (const [w, h] of [[390, 844], [1440, 900]]) for (const theme of ['light', 'dark']) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await sleep(250);
    check(await A.ev(`const d=document.querySelector('#pbDlg'),l=document.getElementById('pbLyr').getBoundingClientRect();return d.scrollWidth<=d.clientWidth+1&&l.right<=d.getBoundingClientRect().right+1&&l.height>=20`), `${w} ${theme}: the tick and its line fit the sheet`);
    if (SHOTS) await A.shot(`${SHOTS}/brief-lyrics-tick-${w}-${theme}.png`);
  }
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await A.click('#pbDlg [data-b=share]');
  const tessUrl = await A.until(`return window.__shared?.url`);
  check(await A.ev(`return document.getElementById('pbLyrics').disabled`), 'once made, the tick is fixed for that link (a change is a new link)');
  await A.ev(`document.getElementById('pbDlg').close()`);
  check((await A.ev(req('GET', `/api/planner/events/${ev.id}/briefs`))).j.links.some(l => l.person === 'Tess' && l.lyrics === true), 'the tick is stored on Tess\'s link');
  // W91: no link preview ever gets the text: every chat app's crawler, a HEAD
  // and a prefetch get the page with scat; so does a browser until Tess taps
  // Songtekst tonen (a POST no preview fetcher makes), then her device keeps it.
  for (const [app, ua] of Object.entries({ ...CRAWLERS, slack: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', discord: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', imessage: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0', x: 'Twitterbot/1.0' })) {
    const r = await fetchAs(BASE, tessUrl, ua);
    check(r.status === 200 && !/vlinderkoorts|stille straat/.test(r.text) && r.headers.get('cache-control') === 'no-store' && /noindex/.test(r.headers.get('x-robots-tag') || ''), `the ${app} preview fetch of Tess's ticked link gets no lyrics, no-store, noindex`, { status: r.status, cc: r.headers.get('cache-control') });
  }
  for (const [what, hdr] of [['HEAD', null], ['prefetch', { 'Sec-Purpose': 'prefetch' }]]) {
    const r = hdr ? await fetchAs(BASE, tessUrl, 'Mozilla/5.0', hdr) : await fetch(tessUrl, { method: 'HEAD', headers: { 'User-Agent': 'Mozilla/5.0' } }).then(async x => ({ status: x.status, text: await x.text() }));
    check(r.status === 200 && !/vlinderkoorts|stille straat/.test(r.text), `a ${what} of Tess's ticked link gets no lyrics`, r.status);
  }
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await O.size(w, h);
    await O.send('Page.navigate', { url: tessUrl }); await sleep(800);
    const gate = await O.ev(`return {all:document.body.innerText,btn:!!document.querySelector('form#tekst button'),fits:document.documentElement.scrollWidth<=innerWidth}`);
    check(gate.btn && /Songtekst tonen/.test(gate.all) && !/vlinderkoorts|stille straat/.test(gate.all) && gate.fits, `${w}: before the tap Tess's page shows scat and Songtekst tonen, no lyrics`, gate);
    await O.ev(`document.querySelector('#tekst').scrollIntoView({block:'center'})`);
    if (SHOTS) await O.shot(`${SHOTS}/brief-lyrics-gate-${w}.png`);
  }
  await O.size(390, 844);
  await O.click('form#tekst button');
  check(await O.until(`return /vlinderkoorts in de stille straat/.test(document.body.innerText)&&location.hash==='#s1'`), 'one tap on Songtekst tonen shows the lyrics, at the first song');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await O.size(w, h);
    await O.send('Page.navigate', { url: tessUrl }); await sleep(800);
    const tp = await O.ev(`return {all:document.body.innerText,robots:document.querySelector('meta[name=robots]')?.content,fits:document.documentElement.scrollWidth<=innerWidth}`);
    check(/vlinderkoorts in de stille straat/.test(tp.all) && /Met de songtekst/.test(tp.all) && tp.robots === 'noindex' && tp.fits, `${w}: Tess's page shows the lyrics, says they are for her, noindex, fits`, tp);
    check(await O.ev(`const l=document.querySelector('#s1 .ly');return !!l&&parseFloat(getComputedStyle(l).fontSize)>=16&&l.getBoundingClientRect().right<=innerWidth+1`), `${w}: the lyrics read as text at 16 px, inside the screen`);
    await O.ev(`document.querySelector('#s1').scrollIntoView({block:'start'})`);
    if (SHOTS) for (const theme of ['light', 'dark']) {
      await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await sleep(200);
      await O.shot(`${SHOTS}/brief-lyrics-page-${w}-${theme}.png`);
    }
  }
  await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await O.size(390, 844);
  await A.size(390, 844);
  await A.click(open);
  await A.until(`return !!document.querySelector('#pbDlg[open] #pbOld:not([hidden]) [data-b=revoke]')`);
  check(/met echte tekst/.test(await A.text('#pbDlg #pbOld')), 'the sheet says the existing link carries the lyrics', await A.text('#pbDlg #pbOld'));
  await A.click('#pbDlg [data-b=revoke]'); await sleep(100);
  await A.click('#pbDlg [data-b=revoke]');
  await A.until(`return document.querySelector('#pbDlg #pbOld').hidden`);
  await A.ev(`document.getElementById('pbDlg').close()`);
  await O.send('Page.navigate', { url: tessUrl }); await sleep(800);
  const gone = await O.ev(`return document.body.innerText`);
  check(/werkt niet meer/.test(gone) && !/vlinderkoorts/.test(gone), 'withdrawn, the ticked link shows nothing', gone);

  // ---------- what changed (S87, A1 proposal 1F) ----------
  // Vera, the band's invaller, plays bass on this gig; the room gets one link
  // with the times, the set, the stage plot and what the band needs from it.
  const vInv = (await A.ev(req('POST', '/api/invites', { tier: 'invaller', for: 'Vera' }))).j;
  const V = await newPage(BASE);
  await V.join(vInv.path, 'Vera');
  const veraId = await V.ev(`return (await (await fetch('/api/me')).json()).id`);
  check((await A.ev(req('PUT', `/api/planner/events/${ev.id}/lineup`, { slots: [{ role: 'zang', member: annaId }, { role: 'bas', member: veraId }] }))).status === 200, 'Vera plays bass on the gig');
  let nv = (await A.ev(req('GET', `/api/planner/events/${ev.id}/needs`))).j;
  nv = (await A.ev(req('PUT', `/api/planner/events/${ev.id}/needs`, { rev: nv.rev, op: { op: 'extra', item: { k: 'monitor', n: 2 } } }))).j;
  await A.ev(req('PUT', `/api/planner/events/${ev.id}/needs`, { rev: nv.rev, op: { op: 'extra', item: { k: 'stroom', n: 1 }, member: annaId } }));
  await A.size(1440, 900);
  await A.go(`/afspraak/${ev.id}?fase=voor`);
  await A.until(`return document.querySelector('#vAfspraak [data-b=draaiboek] [data-g=brief]')`, 8000);
  await A.click('#vAfspraak [data-b=draaiboek] [data-g=brief]');
  check(await A.until(`const n=document.querySelector('#gsBrief input[name=needs]');return !!n&&!n.checked&&/nodig/.test(n.labels[0].textContent)&&/geen namen/.test(n.labels[0].textContent)`, 8000), 'the room link offers what we need from the room, unticked, counts without names', await A.text('#gsBrief'));
  await A.ev(`for (const n of ['setlist','plot','needs']) document.querySelector('#gsBrief input[name='+n+']').click()`);
  await A.click('#gsBrief [data-b=make]');
  const roomUrl = await A.until(`const v=document.getElementById('gbUrl')?.value;return v&&v!==${JSON.stringify(url2)}&&v`);
  check(/podiumplan, setlijst, spullen/.test(await A.text('#gbLinks')), 'the list says the room link carries the plot, the set and the gear', await A.text('#gbLinks'));
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await sleep(250);
    await A.ev(`document.querySelector('#gsBrief input[name=needs]').scrollIntoView({block:'center'})`);
    check(await A.ev(`const l=document.querySelector('#gsBrief input[name=needs]').labels[0].getBoundingClientRect();return l.right<=innerWidth+1&&l.height>=20`), `${w} ${theme}: the needs tick is whole`);
    if (SHOTS) await A.shot(`${SHOTS}/brief-needs-tick-${w}-${theme}.png`);
  }
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await A.ev(`document.getElementById('gigSheet')?.close()`);
  // Vera's own link went out an hour ago; the room's too.
  // The page was reloaded above: the share sheet stand-in goes back in.
  await A.ev(`window.__shared=null;Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.__shared=d}})`);
  await A.until(`return !!document.querySelector('.plslot [data-a=brief][data-member="${veraId}"]')`, 8000);
  await A.ev(`document.querySelector('.plslot [data-a=brief][data-member="${veraId}"]').scrollIntoView({block:'center'})`);
  await A.click(`.plslot [data-a=brief][data-member="${veraId}"]`);
  await A.until(`return !!document.querySelector('#pbDlg[open] [data-b=share]')`);
  await A.click('#pbDlg [data-b=share]');
  const veraUrl = await A.until(`return window.__shared?.url`);
  check(/\/optreden\//.test(veraUrl || ''), "Vera's own link went out", veraUrl);
  await A.ev(`document.getElementById('pbDlg').close()`);
  sql(`UPDATE event_brief_links SET created_at = created_at - 3600 WHERE event_id = ${ev.id}`);
  await O.size(390, 844);
  await O.send('Page.navigate', { url: veraUrl }); await sleep(800);
  check(!(await O.ev(`return !!document.querySelector('.changed')`)), 'before any change the page says nothing changed');

  // Two days before the gig the set changes: Vera hears it, the links say it.
  const cur = (await A.ev(req('GET', `/api/setlists/${set.id}`))).j;
  const song2 = (await A.ev(req('POST', '/api/songs', { body: 'Title: Havenlicht\nKey: D\n\n[Intro]\nD\n' }))).j.id;
  check((await A.ev(req('PUT', `/api/setlists/${set.id}`, { name: cur.name, rev: cur.rev, items: [{ song: song2 }, ...cur.items] }))).status === 200, 'Anna adds an opener to the set');
  await V.size(390, 844);
  await V.go('/liedjes');
  await V.until(`return !!document.getElementById('noticeBtn')`);
  check(await V.until(`const n=(await (await fetch('/api/notices')).json()).filter(n=>n.kind==='event'&&n.what==='set'&&n.event===${ev.id});return n.length===1`, 8000), 'Vera, the invaller on the gig, gets one notice that the set changed');
  check(await A.ev(`return !(await (await fetch('/api/notices')).json()).some(n=>n.what==='set')`), 'Anna, who changed it, gets none');
  await V.click('#noticeBtn');
  const setLine = await V.until(`const b=[...document.querySelectorAll('#insp button,#insp a')].find(x=>/De set van het optreden van .* is gewijzigd door Anna/.test(x.textContent));return b&&b.textContent`, 8000);
  check(!!setLine && !/Havenlicht|Kadelicht/.test(setLine), 'the bell says the gig\'s set changed and who, never a title', setLine);
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
    await V.size(w, h); await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await sleep(250);
    if (SHOTS) await V.shot(`${SHOTS}/brief-set-notice-${w}-${theme}.png`);
  }
  await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await V.size(390, 844); await sleep(200);
  await V.ev(`[...document.querySelectorAll('#insp button,#insp a')].find(x=>/De set van het optreden van/.test(x.textContent)).click()`);
  check(await V.until(`return location.pathname.endsWith('/afspraak/${ev.id}')`, 8000), 'the notice opens the gig', await V.ev(`return location.pathname`));

  await O.send('Page.navigate', { url: veraUrl }); await sleep(800);
  const vPage = await O.ev(`return {c:document.querySelector('.changed')?.textContent||'',fits:document.documentElement.scrollWidth<=390}`);
  check(/^Gewijzigd op .*: set$/.test(vPage.c) && vPage.fits, "Vera's page says the set changed today, on top, and fits a phone", vPage);
  if (SHOTS) { await O.shot(`${SHOTS}/brief-changed-dep-390.png`); await O.size(1440, 900); await sleep(200); await O.shot(`${SHOTS}/brief-changed-dep-1440.png`); await O.size(390, 844) }
  // The times move: the room's link says set and times, with the needs and no names.
  const e1 = (await A.ev(req('GET', `/api/planner/events/${ev.id}`))).j;
  check((await A.ev(req('PUT', `/api/planner/events/${ev.id}`, { ...e1, start: '21:00', details: { ...e1.details, load_in: '18:00' }, rev: e1.rev }))).status === 200, 'Anna moves the load-in and the start');
  await O.send('Page.navigate', { url: roomUrl }); await sleep(800);
  const rPage = await O.ev(`return {c:document.querySelector('.changed')?.textContent||'',ask:document.querySelector('.needs .ask')?.textContent||'',bring:document.querySelector('.needs .bring')?.textContent||'',all:document.body.innerText,fits:document.documentElement.scrollWidth<=390}`);
  check(/^Gewijzigd op .+: set, tijden$/.test(rPage.c), 'the room link says set and times changed', rPage.c);
  check(/2 monitors/.test(rPage.ask) && /stekkerdoos/.test(rPage.bring) && !/Anna|Vera/.test(rPage.all) && rPage.fits, 'the room link carries what the band needs from the room, counts only, and fits a phone', rPage);
  check(/Havenlicht/.test(rPage.all) && /Beta 52/.test(rPage.all), 'beside the set titles and the stage plot', rPage.all);
  if (SHOTS) { await O.shot(`${SHOTS}/brief-changed-room-390.png`); await O.size(1440, 900); await sleep(200); await O.shot(`${SHOTS}/brief-changed-room-1440.png`); await O.size(390, 844) }
  await O.send('Page.navigate', { url: url2 }); await sleep(800);
  const cPage = await O.ev(`return document.querySelector('.changed')?.textContent||''`);
  check(/: tijden$/.test(cPage), 'a link without the set says only that the times changed', cPage);

  // W86: the brief follows each song's own Bezetting. Anna takes the bass in
  // Havenlicht that evening: Vera's page says she sits that song out.
  const evening = `?set=${set.id}&event=${ev.id}`;
  const roles = (await A.ev(req('GET', `/api/songroles/${song2}${evening}`))).j;
  const bas = roles.parts.find(p => p.label === 'bas');
  check(!!bas && (await A.ev(req('PUT', `/api/songroles/${song2}${evening}`, { base: roles.base, key: bas.key, part: { ...bas, players: [{ id: annaId }] } }))).status === 200, 'Anna takes the bass in Havenlicht that evening');
  await O.send('Page.navigate', { url: veraUrl }); await sleep(800);
  const perSong = await O.ev(`return {s1:document.querySelector('#s1')?.innerText||'',s2:document.querySelector('#s2')?.innerText||'',who:document.querySelector('.who')?.innerText||''}`);
  check(/Havenlicht/.test(perSong.s1) && /niet mee/.test(perSong.s1) && !/niet mee/.test(perSong.s2) && /bas/.test(perSong.who), "Vera's page follows each song's part: she sits out Havenlicht, plays bass in Kadelicht", perSong);
  await O.ev(`document.querySelector('#s1').scrollIntoView({block:'start'})`);
  if (SHOTS) { await O.shot(`${SHOTS}/brief-songpart-390.png`); await O.size(1440, 900); await sleep(200); await O.shot(`${SHOTS}/brief-songpart-1440.png`); await O.size(390, 844) }

  // ---------- W33: the personal briefing for a rehearsal ----------
  const RDAY = ymd(new Date(Date.now() + 6 * 864e5));
  const reh = (await A.ev(req('POST', '/api/planner/events', { day: RDAY, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenruimte Noord', note: 'geheimpje van de band', setlist: set.id }))).j;
  check((await A.ev(req('PUT', `/api/planner/events/${reh.id}/lineup`, { slots: [{ role: 'zang', member: annaId }, { role: 'bas', member: veraId }] }))).status === 200, 'Vera plays bass at the rehearsal');
  check((await A.ev(req('POST', `/api/planner/events/${reh.id}/briefs`, { contact: true }))).status === 409, 'a rehearsal has no crew or room link');
  await A.size(390, 844);
  await A.go(`/afspraak/${reh.id}?fase=voor`);
  const rb = `.plslot [data-a=brief][data-member="${veraId}"]`;
  check(await A.until(`return !!document.querySelector('${rb}')`, 8000), "the rehearsal's line-up row offers Briefing", await A.ev(`return document.querySelector('.plslots')?.innerText`));
  await A.ev(`window.__shared=null;Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.__shared=d}})`);
  await A.ev(`document.querySelector('${rb}').scrollIntoView({block:'center'})`);
  await A.click(rb);
  check(await A.until(`return !!document.querySelector('#pbDlg[open] [data-b=share]')`), 'the briefing sheet opens on a rehearsal');
  check(await A.ev(`return !document.querySelector('#pbDlg #pbFee,#pbDlg #pbFeeFixed')`), 'a rehearsal briefing asks no fee', await A.text('#pbDlg'));
  check(await A.ev(`const d=document.querySelector('#pbDlg');return d.scrollWidth<=d.clientWidth+1&&document.querySelector('#pbDlg [data-b=share]').offsetHeight>=44`), '390: the rehearsal sheet fits');
  if (SHOTS) await A.shot(SHOTS + '/w33-brief-reh-sheet-390.png');
  await A.click('#pbDlg [data-b=share]');
  const rehUrl = await A.until(`return window.__shared?.url`);
  check(/\/optreden\//.test(rehUrl || '') && /Vera/.test((await A.ev(`return window.__shared?.text`)) || ''), "Vera's rehearsal briefing went out", rehUrl);
  await A.ev(`document.getElementById('pbDlg').close()`);
  await O.size(390, 844);
  await O.send('Page.navigate', { url: rehUrl }); await sleep(800);
  const rv = await O.ev(`return {t:document.body.innerText,fits:document.documentElement.scrollWidth<=390,yes:!!document.querySelector('#meedoen button[value=ja]')}`);
  check(/Repetitie · Gigband/.test(rv.t) && /Oefenruimte Noord/.test(rv.t) && /Begint/.test(rv.t) && /19:30/.test(rv.t) && /Havenlicht/.test(rv.t) && /bas/i.test(rv.t), 'Vera reads Repetitie, when it begins, where, her part and the set', rv.t);
  check(!/Optreden ·|Gage|geheimpje|vlinderkoorts|stille straat|Winterset|Anna/.test(rv.t) && rv.fits && rv.yes, 'no fee, lyrics, notes or names; Ik speel mee; fits a phone', rv);
  if (SHOTS) { for (const theme of ['light', 'dark']) { await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await O.size(390, 844); await sleep(200); await O.shot(`${SHOTS}/w33-brief-reh-page-390-${theme}.png`); await O.size(1440, 900); await sleep(200); await O.shot(`${SHOTS}/w33-brief-reh-page-1440-${theme}.png`) } }
  await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  // ---------- W81: the brief follows the invaller's own part ----------
  // R5 Tess stands in on trumpet and has no account: she opens her link from
  // the chat and reads the form first, the chords and the horn line in B-flat,
  // her lane open and the band's other parts folded; a tap opens one.
  const lanes = (await A.ev(req('POST', '/api/songs', { body: 'Title: Drie sporen\nKey: C\nTempo: 100\n\n[Intro]\n| C . . . | G . . . |\n\n[Refrein]\nC            G\nzeppelinwolken boven het kanaal\nDrums: let op "kanaal"\nHH|x-x-x-x-|\nSD|--o---o-|\nBD|o---o---| x4\nBlazers:\n| F#  A  B  . | A  .  .  . |\n\n[Refrein]\nC            G\nzeppelinwolken boven het kanaal\n' }))).j.id;
  const lset = (await A.ev(req('POST', '/api/setlists', { name: 'Koperset', items: [{ song: lanes }] }))).j;
  const lgig = (await A.ev(req('POST', '/api/planner/events', { day: ymd(new Date(Date.now() + 9 * 864e5)), part: 'avond', kind: 'optreden', start: '21:00', place: 'Het Veerhuis', setlist: lset.id }))).j;
  const mk = async (name, role) => (await A.ev(req('POST', `/api/planner/events/${lgig.id}/briefs`, { person: { name, role } }))).j?.url;
  const tess = await mk('Tess', 'trompet'), dries = await mk('Dries', 'drums');
  check(tess && dries, 'personal links for a trumpet and a drum part', [tess, dries]);
  await O.size(390, 844);
  await O.send('Page.navigate', { url: tess }); await sleep(800);
  const tv = await O.ev(`const s=document.querySelector('#s1');const f=s.querySelector('.form'),sec=s.querySelector('.sec');
    return {t:document.body.innerText,meta:s.querySelector('.meta')?.textContent||'',formFirst:!!f&&!!sec&&(f.compareDocumentPosition(sec)&Node.DOCUMENT_POSITION_FOLLOWING)>0,
      form:f?.textContent||'',mine:[...s.querySelectorAll('.form li.mine')].map(l=>l.textContent),
      open:[...s.querySelectorAll('details.lane[open] summary')].map(x=>x.textContent),shut:[...s.querySelectorAll('details.lane:not([open]) summary')].map(x=>x.textContent),
      horns:s.querySelector('details.lane.mine .ln')?.textContent||'',bars:[...s.querySelectorAll('.bar')].map(b=>b.textContent),fits:document.documentElement.scrollWidth<=390}`);
  check(/Toonsoort D/.test(tv.meta) && /B♭ · klinkt in C/.test(tv.meta) && tv.bars.includes('D') && !tv.bars.includes('C') && /G#/.test(tv.horns) && !/F#/.test(tv.horns), 'Tess reads the chords and her horn line in B♭, and what it sounds in', tv);
  check(tv.formFirst && /Intro\s*2 maten/.test(tv.form) && /Refrein\s*×2/.test(tv.form) && tv.mine.some(m => /Refrein/.test(m)), 'the form comes first, with bars, repeats and where she plays', tv);
  check(tv.open.length === 1 && /Blazers/.test(tv.open[0]) && /jouw partij/.test(tv.open[0]) && tv.shut.some(x => /Drums/.test(x)) && /tik op een andere partij/.test(tv.t), 'her lane is open, the drum lane folded', tv);
  check(!/zeppelin|wolken|kanaal|let op/.test(tv.t) && tv.fits, 'never a lyric or a lane remark quoting one; fits a phone', tv.t);
  const shoot = async name => { if (!SHOTS) return; for (const theme of ['light', 'dark']) { await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); for (const [w, h] of [[390, 844], [1440, 900]]) { await O.size(w, h); await sleep(200); await O.ev(`document.getElementById('s1').scrollIntoView()`); await O.shot(`${SHOTS}/w81-${name}-${w}-${theme}.png`) } } await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await O.size(390, 844) };
  await shoot('trompet');
  await O.click('#s1 details.lane:not([open]) summary');
  check(await O.until(`return document.querySelectorAll('#s1 details.lane[open]').length===2&&/HH\\|/.test(document.querySelector('#s1').innerText)`), 'a tap on Drums shows that part too');
  await shoot('trompet-alles');
  await O.send('Page.navigate', { url: dries }); await sleep(800);
  const dv = await O.ev(`const s=document.querySelector('#s1');return {meta:s.querySelector('.meta')?.textContent||'',open:[...s.querySelectorAll('details.lane[open] summary')].map(x=>x.textContent),bars:[...s.querySelectorAll('.bar')].map(b=>b.textContent)}`);
  check(/Toonsoort C/.test(dv.meta) && !/klinkt in/.test(dv.meta) && dv.bars.includes('C') && dv.open.length === 1 && /Drums/.test(dv.open[0]), 'Dries reads concert pitch with only his drum lane open', dv);
  await shoot('drums');

  // ---------- W99: the road map is Vorm's, and the singer's own lines stand out ----------
  // R5 Noor stands in as a singer the night before: the road map plays in the
  // band's Order:, the intro twice, the refrein's hits named; her cue and her
  // lines are marked like the signed-in sheet marks them (W79), Merel's not.
  const kust = (await A.ev(req('POST', '/api/songs', { body: 'Title: Kustlijn\nKey: G\nOrder: Intro, Couplet, Refrein, Couplet, Refrein\n\n[Intro] x2\n| G . . . | D . . . |\n\n[Couplet]\n> Zang: Noor\nG              D\nmeeuwengeschreeuw over de dijk\n> Zang: Merel\nC        G\nzilverzand onder de voet\n\n[Refrein]\n> Zang: Noor + Merel\n| C | D | HIT | STOP |\nzoutkorrels op de lippen\n' }))).j.id;
  const kset = (await A.ev(req('POST', '/api/setlists', { name: 'Kustset', items: [{ song: kust }] }))).j;
  const kgig = (await A.ev(req('POST', '/api/planner/events', { day: ymd(new Date(Date.now() + 11 * 864e5)), part: 'avond', kind: 'optreden', start: '21:00', place: 'Het Paviljoen', setlist: kset.id }))).j;
  const noor = (await A.ev(req('POST', `/api/planner/events/${kgig.id}/briefs`, { person: { name: 'Noor', role: 'zang' } }))).j?.url;
  check(!!noor, 'a personal link for a singer', noor);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await O.size(w, h);
    await O.send('Page.navigate', { url: noor }); await sleep(800);
    const nv = await O.ev(`const s=document.querySelector('#s1');const px=e=>e&&getComputedStyle(e);
      return {t:document.body.innerText,stops:[...s.querySelectorAll('.form li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim()),
        cues:[...s.querySelectorAll('.cue')].map(c=>({t:c.textContent,mine:c.classList.contains('mine'),w:px(c).fontWeight})),
        own:[...s.querySelectorAll('.ln.mine')].map(l=>({w:px(l).fontWeight,bg:px(l).backgroundColor})),lines:s.querySelectorAll('.ln').length,
        fits:document.documentElement.scrollWidth<=innerWidth,formIn:s.querySelector('.form').getBoundingClientRect().right<=innerWidth+1}`);
    check(JSON.stringify(nv.stops) === JSON.stringify(['Intro 2 maten ×2', 'Couplet', 'Refrein 4 maten HIT · STOP', 'Couplet', 'Refrein 4 maten HIT · STOP']), `${w}: the road map plays in Order:, the intro ×2, the refrein's bars and hits`, nv.stops);
    check(nv.cues.length === 3 && nv.cues[0].mine && !nv.cues[1].mine && nv.cues[2].mine && +nv.cues[0].w >= 700, `${w}: her cue and the shared one stand out, Merel's does not`, nv.cues);
    // M31: a personal link keeps the singers' names, as the band wrote them.
    check(JSON.stringify(nv.cues.map(c => c.t)) === JSON.stringify(['Zang: Noor', 'Zang: Merel', 'Zang: Noor + Merel']) && !/zanger \d/.test(nv.t), `${w}: the personal link names the singers`, nv.cues);
    check(nv.own.length === 2 && nv.own.every(o => +o.w >= 700 && o.bg !== 'rgba(0, 0, 0, 0)'), `${w}: her two sung lines are marked, the other is not`, nv);
    check(!/meeuwen|dijk|zilverzand|zoutkorrels|lippen/.test(nv.t) && nv.fits && nv.formIn, `${w}: scat only, and it fits`, nv.t);
    if (SHOTS) for (const theme of ['light', 'dark']) {
      await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await sleep(200);
      await O.ev(`document.getElementById('s1').scrollIntoView()`); await O.shot(`${SHOTS}/w99-roadmap-${w}-${theme}.png`);
    }
    await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  }
  finish();
} catch (e) { finish(e) }
