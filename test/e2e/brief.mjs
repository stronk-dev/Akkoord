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
// usage: node test/e2e/brief.mjs <baseURL> <invite> <db> (screenshots: E2E_SHOTS)
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { checkOrganiserSet } from './organiser-set.mjs';
import { checkBriefOutside } from './briefbuiten.mjs';
import { checkPublicLanguage } from './publang.mjs';
import { execFileSync } from 'node:child_process';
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
  finish();
} catch (e) { finish(e) }
