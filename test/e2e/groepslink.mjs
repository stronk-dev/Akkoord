// Browser test of the same group link for a date, a gig offer and a vote (G22, UX §4bb).
// - Jo (regelaar, 390) taps Delen on a confirmed rehearsal's page and in the
//   planner's day sheet: the line as before, now with the group link /prik/a…;
// - a signed-out visitor (the passive member, from the chat) opens it: the
//   date, time and place, Kom je?, first names, three answers per row; one
//   tap answers (no name question), marked via de groepslink; the lit answer
//   again clears it; nothing of the band beyond that;
// - Pim signed in: his row first; his tap on Noor's row is door Pim;
// - a gig offer (an optie): Kun je?, Optie: nog niet bevestigd;
// - Jo shares an open song proposal from Overleg: "Kadelicht (De Golven)
//   erbij? Stem hier → /stemmen/…"; signed out a vote is one tap, the app's
//   own choices, the tally; Pim votes for Noor (door Pim) and the app shows it;
// - without JavaScript a vote still saves; a read-only band reads, no taps;
//   a cancelled date's link says it is off;
// - S89: every link page links to /privacy; a vote via the link reads
//   (via de groepslink) in the app with Terugdraaien, one tap takes it back.
// usage: node test/e2e/groepslink.mjs <baseURL> <newBand> <direct> <direct> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW, DIR1, DIR2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const page = opts => newPage(BASE, opts);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const W = 'de-wolven';
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ahead = n => ymd(new Date(Date.now() + n * 864e5));
const REH = ahead(9), GIG = ahead(16);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
const open = async (p, path) => {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  return p.until(`return document.readyState==='complete'&&!!document.getElementById('prik')`, 8000);
};
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
async function shots(p, name, sizes = [[390, 844], [1440, 900]], after) {
  if (!SHOTS) return;
  for (const [w, h] of sizes) for (const dk of [false, true]) {
    await p.size(w, h); await dark(p, dk); await sleep(250);
    if (after) await after();
    await p.shot(`${SHOTS}/groepslink-${name}-${w}${dk ? '-dark' : ''}.png`);
  }
  await dark(p, false);
}
const noSideways = p => p.ev(`return document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`);
/** The row of a first name on a link page, and its answer buttons. */
const row = name => `[...document.querySelectorAll('#prikList li')].find(l=>l.querySelector('.who b')?.textContent===${JSON.stringify(name)})`;
const choice = (name, i) => `${row(name)}.querySelectorAll('.seg .ch')[${i}]`;

try {
  const J = await page(); await visible(J); await J.join(NEW, 'Jo Lakens');
  const P = await page(); await visible(P); await P.join(DIR1, 'Pim de Vries');
  const N = await page(); await visible(N); await N.join(DIR2, 'Noor');
  const pimId = (await call(P, 'GET', '/api/me')).j.id, noorId = (await call(N, 'GET', '/api/me')).j.id;
  const reh = (await call(J, 'POST', '/api/planner/events', { day: REH, part: 'avond', kind: 'repetitie', start: '19:30', place: 'Oefenhok Noord', note: 'Notitie GIRAF' })).j;
  const gig = (await call(J, 'POST', '/api/planner/events', { day: GIG, part: 'avond', kind: 'optreden', state: 'optie', start: '20:30', place: 'De Kroeg' })).j;
  check(reh?.id && gig?.id, 'a confirmed rehearsal and a gig offer (optie)', { reh, gig });

  // ---------- Jo shares the date from its page and from the day sheet ----------
  await J.size(390, 844);
  await J.go(`/b/${W}/afspraak/${reh.id}`);
  await J.ev(`window.__shared=[];navigator.share=async d=>{window.__shared.push(d)}`);
  const shared = await J.until(`const b=[...document.querySelectorAll('#vAfspraak.active [data-share]')].find(b=>b.offsetWidth);if(!b)return null;b.click();await new Promise(r=>setTimeout(r,600));return window.__shared[0]?.text||null`, 10000);
  const link = ((shared || '').match(/\/prik\/a\d+-[A-Za-z0-9_-]+/) || [''])[0];
  check(/^Repetitie \S+ \d+ \S+ · 19:30 · Oefenhok Noord · Kom je\? → https?:\/\/\S+\/prik\/a\d+-[A-Za-z0-9_-]{24}$/.test(shared || '') && !/GIRAF/.test(shared || ''), 'Delen on the date: the same line, now with the group link', shared);
  await J.go(`/b/${W}/planner/${REH.slice(0, 7)}?event=${reh.id}`);
  await J.ev(`window.__shared=[];navigator.share=async d=>{window.__shared.push(d)}`);
  const plShared = await J.until(`const b=document.querySelector('.plev[data-ev="${reh.id}"] [data-share]');if(!b?.offsetWidth)return null;b.click();await new Promise(r=>setTimeout(r,600));return window.__shared[0]?.text||null`, 10000);
  check(plShared === shared, 'the day sheet shares the same line and link', plShared);
  await J.go(`/b/${W}/afspraak/${gig.id}`);
  await J.ev(`window.__shared=[];navigator.share=async d=>{window.__shared.push(d)}`);
  const gigShared = await J.until(`const b=[...document.querySelectorAll('#vAfspraak.active [data-share],#vAfspraak.active [data-a=delen]')].find(b=>b.offsetWidth);if(!b)return null;b.click();await new Promise(r=>setTimeout(r,600));return window.__shared[0]?.text||null`, 10000);
  const gigLink = ((gigShared || '').match(/\/prik\/a\d+-[A-Za-z0-9_-]+/) || [''])[0];
  check(/Kun je\? → \S+\/prik\/a/.test(gigShared || '') && gigLink && gigLink !== link, 'a gig offer shares Kun je? with its own group link', gigShared);

  // ---------- the passive member, signed out, from the chat ----------
  const crawl = await (await fetch(BASE + link, { headers: { 'User-Agent': 'WhatsApp/2.23', 'Accept-Language': 'nl' } })).text();
  check((crawl.match(/og:title" content="([^"]*)"/) || [])[1] === 'Een afspraak van je band · Akkoord', 'the preview card is the generic date card');
  const V = await page(); await visible(V); await V.size(390, 844);
  check(await open(V, link), 'signed out, the date link opens (no sign-in)');
  const vt = await V.ev(`return document.body.innerText`);
  check(/Repetitie · Kom je\?/.test(vt) && /19:30/.test(vt) && /Oefenhok Noord/.test(vt) && /0 van 3 ingevuld/.test(vt) && /Geen antwoord telt niet mee\./.test(vt), 'the date, time, place, Kom je? and the count', vt.slice(0, 300));
  check(!/Wolven|GIRAF|Lakens|de Vries|Alles kan|Wie vult er in/.test(vt), 'no band name, note, surnames, Alles kan or name question', vt);
  check(await V.ev(`return document.querySelectorAll('#prikList li').length===3&&[...document.querySelectorAll('#prikList li')].every(l=>l.querySelectorAll('.seg button.ch').length===3)`), 'one row per lid, three answers each');
  check(await V.ev(`const l=${row('Noor')};return [...l.querySelectorAll('.seg .ch')].map(b=>b.textContent.trim()).join('|')==='Kan|Misschien|Kan niet'`), 'the planner\'s statuses: Kan, Misschien, Kan niet');
  const privacy = p => p.ev(`const a=document.getElementById('prikPrivacy');return a?.getAttribute('href')==='/privacy'&&a.textContent==='Privacy'&&a.offsetWidth>0`);
  check(await privacy(V), 'S89: the date link page links to /privacy');
  check(await noSideways(V), '390: no sideways scroll');
  await shots(V, 'date', [[390, 844], [1440, 900]]);
  await V.size(390, 844);
  await V.ev(`${choice('Noor', 2)}.click()`);
  check(await V.until(`const l=${row('Noor')};const b=l?.querySelectorAll('.seg .ch')[2];return b&&b.classList.contains('on')&&b.getAttribute('aria-pressed')==='true'&&l.querySelector('.mk')?.textContent==='via de groepslink'`), "one tap: Noor kan niet, via de groepslink");
  check(await V.ev(`return document.getElementById('prikSaved').textContent==='Opgeslagen'&&document.getElementById('prikCount').textContent==='1 van 3 ingevuld'`), 'Opgeslagen, 1 van 3 ingevuld');
  const noorAns = async () => ((await call(J, 'GET', `/api/planner?from=${REH}&to=${REH}`)).j.availability || []).find(a => a.member === noorId && a.part === 'avond');
  const na = await noorAns();
  check(na?.answer === 'niet' && na.by === -1, "the planner has Noor's answer on that date, via the link", na);
  await V.ev(`${choice('Noor', 2)}.click()`);
  check(await V.until(`const b=${choice('Noor', 2)};return b&&!b.classList.contains('on')&&document.getElementById('prikCount').textContent==='0 van 3 ingevuld'`), 'the lit answer again takes it back');
  await V.ev(`${choice('Noor', 0)}.click()`);
  await V.until(`return ${choice('Noor', 0)}?.classList.contains('on')`);
  await shots(V, 'date-answered', [[390, 844], [1440, 900]]);

  // ---------- Pim, signed in ----------
  await P.size(390, 844);
  check(await open(P, link), 'Pim opens the date link signed in');
  check(await P.ev(`const f=document.querySelector('#prikList li');return f.id==='prikMe'&&f.textContent.includes('(jij)')`), 'his row first, (jij)');
  await P.ev(`${choice('Noor', 1)}.click()`);
  check(await P.until(`const l=${row('Noor')};return l?.querySelectorAll('.seg .ch')[1].classList.contains('on')&&l.querySelector('.mk')?.textContent==='door Pim'`), "his tap on Noor's row: door Pim");
  await P.ev(`document.querySelector('#prikMe .seg .ch').click()`);
  check(await P.until(`return document.querySelector('#prikMe .seg .ch')?.classList.contains('on')&&document.querySelector('#prikMe .mk')?.textContent==='zelf'`), 'his own tap: zelf');
  await shots(P, 'date-member', [[390, 844], [1440, 900]]);

  // ---------- the gig offer ----------
  check(await open(V, gigLink), 'the gig offer opens signed out');
  const gt = await V.ev(`return document.body.innerText`);
  check(/Optreden · Kun je\?/.test(gt) && /Optie: nog niet bevestigd/.test(gt) && /20:30/.test(gt) && /De Kroeg/.test(gt), 'the offer: Kun je?, Optie: nog niet bevestigd, time and place', gt.slice(0, 200));
  await shots(V, 'offer', [[390, 844], [1440, 900]]);
  await V.size(390, 844);

  // ---------- the vote ----------
  const prop = (await call(J, 'POST', '/api/threads', { kind: 'add', title: 'Kadelicht', artist: 'De Golven', link: 'https://example.org/GEHEIM', text: 'Bericht WALVIS' })).j;
  await J.size(390, 844);
  await J.go(`/b/${W}/overleg/onderwerpen`);
  await J.until(`return [...document.querySelectorAll('#bTalk li.tkpl')].some(l=>l.textContent.includes('Kadelicht'))`, 10000);
  await J.ev(`[...document.querySelectorAll('#bTalk li.tkpl')].find(l=>l.textContent.includes('Kadelicht')).querySelector('.tkrow').click()`);
  check(await J.until(`return !!document.querySelector('#inspB .tkp [data-a=stemdelen]')?.offsetWidth`), 'the open proposal offers Delen beside Herinner and Afsluiten');
  await J.ev(`window.__shared=[];navigator.share=async d=>{window.__shared.push(d)}`);
  await J.click('#inspB .tkp [data-a=stemdelen]');
  const vShared = await J.until(`return window.__shared[0]?.text||null`);
  const vlink = ((vShared || '').match(/\/stemmen\/\d+-[A-Za-z0-9_-]+/) || [''])[0];
  check(/^Kadelicht \(De Golven\) erbij\? Stem hier → https?:\/\/\S+\/stemmen\/\d+-[A-Za-z0-9_-]{24}$/.test(vShared || ''), 'the vote line for the group app, with its link', vShared);
  check(await open(V, vlink), 'signed out, the vote link opens');
  const st = await V.ev(`return document.body.innerText`);
  check(/Kadelicht erbij\?/.test(st) && /De Golven/.test(st) && /Open · 0 ja · 0 nee · 0 maakt niet uit/.test(st) && /0 van 3 gestemd/.test(st), 'the proposal, its tally and count', st.slice(0, 300));
  check(!/GEHEIM|WALVIS|Wolven|Lakens/.test(st), 'no link, message, band or surname', st);
  check(/Geen antwoord telt niet mee\./.test(st), 'silence counts nothing on a vote too (band leader, 23 Dec)', st);
  check(await privacy(V), 'S89: the vote link page links to /privacy');
  check(await V.ev(`return [...${row('Noor')}.querySelectorAll('.seg .ch')].map(b=>b.textContent.trim()).join('|')==='Ja|Nee|Maakt niet uit'`), "the app's own choices");
  await V.ev(`${choice('Noor', 0)}.click()`);
  check(await V.until(`const l=${row('Noor')};return l?.querySelectorAll('.seg .ch')[0].classList.contains('on')&&l.querySelector('.mk')?.textContent==='via de groepslink'&&/Aangenomen · 1 ja · 0 nee/.test(document.body.innerText)&&/1 van 3 gestemd/.test(document.body.innerText)`), 'one tap: Noor ja, via de groepslink; one ja of three carries, as silence counts nothing');
  check(await V.ev(`return ${row('Pim')}.querySelectorAll('button.ch').length===3`), 'the link stays open for the others after the standing turns');
  await shots(V, 'vote', [[390, 844], [1440, 900]]);
  await V.size(390, 844);
  // Pim signed in votes for Noor: door Pim; Jo's open thread shows it.
  check(await open(P, vlink), 'Pim opens the vote link signed in');
  await P.ev(`${choice('Noor', 1)}.click()`);
  check(await P.until(`return ${row('Noor')}?.querySelector('.mk')?.textContent==='door Pim'`), "Pim's vote for Noor: door Pim");
  await J.send('Page.bringToFront');
  check(await J.until(`return [...document.querySelectorAll('#inspB .tkp .tkav')].some(a=>a.textContent.includes('Noor')&&a.textContent.includes('(door Pim)'))`, 10000), 'the app\'s vote list: Noor (door Pim), live');
  check(await J.until(`const p=document.querySelector('#inspB .tkp');return p?.querySelector('.tkst')?.textContent==='Verworpen'&&/Geen antwoord telt niet mee/.test(p.textContent)&&!!p.querySelector('[data-a=stemdelen]')&&!!p.querySelector('[data-remind]')&&!p.querySelector('[data-vote=ja]').disabled`), 'in the app one nee of three is the standing, the silence line says why, and voting, Herinner and Delen stay');
  await shots(J, 'vote-app', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  // Noor's own vote in the app replaces the mark.
  await call(N, 'POST', `/api/threads/${prop.id}/vote`, { choice: 'ja' });
  check(await open(V, vlink), 'the vote link again');
  check(await V.ev(`return ${row('Noor')}.querySelector('.mk')?.textContent==='zelf'`), "her own vote: zelf");
  await V.ev(`${choice('Noor', 1)}.click()`);
  check(await V.until(`return document.getElementById('prikConfirm')?.textContent.includes('Noor stemde zelf. Toch wijzigen?')`), 'another hand on her own vote asks first');
  await V.click('#prikNo'); await sleep(400);

  // ---------- without JavaScript ----------
  const X = await page(); await X.send('Emulation.setScriptExecutionDisabled', { value: true }); await X.size(390, 844);
  await X.send('Page.navigate', { url: BASE + vlink }); await sleep(800);
  const realClick = async (p, sel) => {
    const { root } = await p.send('DOM.getDocument');
    const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
    if (!nodeId) return false;
    await p.send('DOM.scrollIntoViewIfNeeded', { nodeId });
    const { model } = await p.send('DOM.getBoxModel', { nodeId });
    const [x1, y1, , , x3, y3] = model.content, x = (x1 + x3) / 2, y = (y1 + y3) / 2;
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    return true;
  };
  await realClick(X, `#prikList li[data-member="${pimId}"] .seg .ch:nth-child(3)`); await sleep(900);
  const th = (await call(J, 'GET', `/api/threads/${prop.id}`)).j?.thread;
  const pv = th?.votes?.find(v => v.member === pimId);
  check(pv?.choice === 'neutraal' && pv.by === -1, 'without script: the form post stores Pim\'s vote, via the link', pv);

  // ---------- S89 (band leader, 23 Dec): a vote via the link is visible and one tap undoes it ----------
  await J.send('Page.bringToFront'); await J.size(390, 844);
  const undoRow = `[...document.querySelectorAll('#inspB .tkp .tkav')].find(a=>a.textContent.includes('Pim'))`;
  check(await J.until(`const a=${undoRow};const b=a?.querySelector('[data-undo-vote]');return !!a&&a.textContent.includes('(via de groepslink)')&&b?.offsetHeight>=32&&b.textContent.trim()==='Terugdraaien'&&b.getAttribute('aria-label')==='Stem voor Pim de Vries via de groepslink terugdraaien'`, 10000), "the app's vote list: Pim (via de groepslink) with Terugdraaien");
  check(await J.ev(`return document.querySelectorAll('#inspB .tkp [data-undo-vote]').length===1`), 'only the vote via the link carries Terugdraaien (not an own vote)');
  check(await noSideways(J), '390: the vote list with Terugdraaien has no sideways scroll');
  await shots(J, 'vote-undo', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  await J.ev(`document.querySelector('#inspB .tkp [data-undo-vote]').click()`);
  check(await J.until(`return !${undoRow}&&!document.querySelector('#inspB .tkp [data-undo-vote]')`, 8000), "one tap: Pim's vote via the link is gone from the list");
  const th2 = (await call(J, 'GET', `/api/threads/${prop.id}`)).j?.thread;
  check(th2 && !th2.votes?.some(v => v.member === pimId), 'the server dropped the vote via the link', th2?.votes);
  check((await call(J, 'DELETE', `/api/threads/${prop.id}/vote/${noorId}`)).status === 404, "Noor's own vote is not undone this way");

  // ---------- read-only band, and a cancelled date ----------
  const ws = (await call(J, 'GET', '/api/me')).j.workspace.id;
  cli('band', '-id', String(ws), '-pause');
  check(await open(V, link), 'paused: the date link reads');
  check(await V.ev(`return !!document.getElementById('prikPaused')&&!document.querySelector('#prikList button')`), 'paused: the date link offers no answer and says why');
  check(await V.ev(`return [...document.querySelectorAll('#prikList span.ch')].every(c=>{const s=getComputedStyle(c);return s.borderTopColor==='rgba(0, 0, 0, 0)'&&s.cursor!=='pointer'})`), 'paused: the choices look flat, not tappable');
  await shots(V, 'date-paused', [[390, 844]]);
  await V.size(390, 844);
  check(await open(V, vlink), 'paused: the vote link reads');
  check(await V.ev(`return !!document.getElementById('prikPaused')&&!document.querySelector('#prikList button')&&/1 van 3|2 van 3|3 van 3/.test(document.getElementById('prikCount').textContent)`), 'paused: the vote link offers no vote and keeps the count');
  cli('band', '-id', String(ws), '-unpause');
  await call(J, 'PUT', `/api/planner/events/${gig.id}/state`, { state: 'geschrapt', rev: gig.rev });
  const off = await fetch(BASE + gigLink);
  const offText = await off.text();
  check(off.status === 404 && offText.includes('Deze afspraak gaat niet door.'), 'a cancelled date\'s link says it is off', off.status);
  check(offText.includes('href="/privacy"'), 'S89: the page of a link that stopped working links to /privacy too');

  // ---------- M21: a set's group link, like the date's ----------
  // Jo puts the set of the rehearsal in the group chat; Noor, the passive
  // member, opens it from the chat in a browser without her session: the
  // order with keys and lengths, the break, and each song as a scat sheet
  // with the singers numbered; never a lyric, a name or the set's note.
  const s1 = (await call(J, 'POST', '/api/songs', { body: 'Title: Kadelicht\nKey: G\nDuration: 3:30\n\n[Couplet]\n> Zang: Noor\nG        D\nvlinderkoorts in de stille straat\n> Zang: Pim + 2e stem\nEm   C\nmaanlicht over het plein\n\n[Refrein]\nC   G\nzilverspoor zingt mee\n' })).j;
  const s2 = (await call(J, 'POST', '/api/songs', { body: 'Title: Tweede Liedje\nKey: C\nDuration: 4:05\n\n[Couplet]\nC   F\nnachtvlinder danst\n' })).j;
  const rset = (await call(J, 'POST', '/api/setlists', { name: 'Repetitieset', date: REH, place: 'Oefenhok Noord', items: [{ song: s1.id, note: 'Noor begint GIRAF' }, { break: true }, { song: s2.id }] })).j;
  await J.size(390, 844);
  await J.go('/setlijsten/' + rset.id);
  await J.ev(`window.__shared=[];navigator.share=async d=>{window.__shared.push(d)}`);
  await J.until(`return document.querySelector('.view.active .objhead .objmore')?.offsetWidth`, 8000);
  await J.click('.view.active .objhead .objmore');
  const setShared = await J.until(`const i=[...document.querySelectorAll('[role=menuitem]')].find(b=>b.offsetWidth&&b.textContent.trim()==='Naar de groepsapp');if(!i)return null;i.click();await new Promise(r=>setTimeout(r,600));const d=window.__shared[0];return d?[d.text,d.url].filter(Boolean).join(' '):null`, 10000);
  const setLink = ((setShared || '').match(/https?:\/\/\S+/) || [''])[0].replace(BASE, '');
  check(/Repetitieset/.test(setShared || '') && /^\/setlijst\/l[\w-]{24}$/.test(setLink), 'Delen on a set: its line with the set group link /setlijst/…', setShared);
  const SV = await page(); await SV.size(390, 844);
  await SV.send('Page.navigate', { url: BASE + setLink }); await sleep(600);
  await SV.until(`return document.readyState==='complete'`, 8000);
  const sv = await SV.ev(`return {t:document.body.innerText,order:[...document.querySelectorAll('.order li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim()),cues:[...document.querySelectorAll('.cue')].map(c=>c.textContent),
    script:!!document.querySelector('script'),fits:document.documentElement.scrollWidth<=innerWidth,app:document.querySelector('.member a')?.getAttribute('href')||''}`);
  check(JSON.stringify(sv.order) === JSON.stringify(['1. KadelichtG3:30', 'Pauze', '2. Tweede LiedjeC4:05']) && /2 nummers · 8 min/.test(sv.t) && /Oefenhok Noord/.test(sv.t), 'signed out: the order with keys, lengths and the break, the set\'s size', sv.order);
  check(JSON.stringify(sv.cues) === JSON.stringify(['Zang: zanger 1', 'Zang: zanger 2 + 2e stem']) && !/vlinderkoorts|maanlicht|zilverspoor|nachtvlinder|Noor|Pim|Jo Lakens|GIRAF/.test(sv.t) && !sv.script && sv.fits, 'signed out: scat sheets with the singers numbered; no lyric, name or note; no script; fits a phone', sv);
  check(sv.app.endsWith('/setlijsten/' + rset.id), 'a member without their session here: one link to the set in the app', sv.app);
  await shots(SV, 'set', [[390, 844], [1440, 900]]);
  // Pim, signed in on this device: the set in the app.
  await P.send('Page.navigate', { url: BASE + setLink });
  check(await P.until(`return location.pathname.endsWith(${JSON.stringify('/setlijsten/' + rset.id)})&&!!document.querySelector('#lMain')`, 10000), 'signed in, Pim lands on the set in the app', await P.ev(`return location.pathname`));
  // Jo revokes it in Band → Leden → Links: the page ends with a reason.
  await J.go('/band/leden#links');
  const linkRow = await J.until(`const r=[...document.querySelectorAll('[data-revoke]')].map(b=>b.closest('div,li')).find(d=>d&&/Setlijst zonder tekst/.test(d.textContent)&&/Repetitieset/.test(d.textContent));return r?r.textContent.replace(/\\s+/g,' ').trim():null`, 10000);
  check(!!linkRow, 'Band → Leden → Links lists the set group link by the set\'s name', linkRow);
  const lk = (await call(J, 'GET', '/api/links')).j.find(x => x.kind === 'set');
  check((await call(J, 'DELETE', `/api/links/${lk?.ref}`)).status === 204, 'a lid revokes the set group link');
  const gone = await fetch(BASE + setLink);
  check(gone.status === 404 && (await gone.text()).includes('Deze link naar de setlijst is ingetrokken'), 'the revoked set link says so', gone.status);
} catch (e) { finish(e) }
finish();
