// Browser test of an invaller until a date (DESIGN §10.2c): a lid invites
// an invaller with a last day and "daarna aanhang" (the link and the join
// page say so); the invaller joins; the date is within three days, so the
// invaller and the lid find a notice in the bell (with a push text that
// names only the date); the lid moves the date from the member's row
// (1440 and 390), the old notice goes; the day after the end the invaller's
// next page load is aanhang (no songs, no lyric anywhere) and the lid's
// list shows them as aanhang without a date, and the lid gets one "Jesse is
// nu aanhang" notice. A second invaller gets a date
// later, on the member, with "oud-lid": after it they are oud-lid.
// E93: Jesse's own kanttekening and private pen go with him at the end:
// Ik → Eigen aantekeningen lists them by song title and section (1440 tile,
// 390 section row), never a lyric; he deletes one, takes them back on the
// chart once he plays there again, and the band never receives them.
// usage: node test/e2e/invallerend.mjs <baseURL> <setup invite> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const shot = async (p, name) => { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/${name}.png`) } };
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const SECRET = 'vlinderkoorts';
const SONG = `Title: Nachtvlucht\nKey: C\n\n[Couplet]\nC        G\n${SECRET} in de stille straat\n`;
// The ex-invaller's own app leaves for the afscheid when the end date passes:
// a read in that moment loses its page, so it is asked again.
const steady = async f => { for (let i = 0; ; i++) { try { return await f() } catch (e) { if (i > 20 || !/navigated|closed|context/i.test(e.message)) throw e; await sleep(300) } } };
const tierOf = async p => (await call(p, 'GET', '/api/me')).j?.tier;
const invallerNotices = async p => ((await call(p, 'GET', '/api/notices')).j || []).filter(n => n.kind === 'invaller');
const bellItem = text => `[...document.querySelectorAll('.ntl li button')].find(b=>b.textContent.includes(${JSON.stringify(text)}))`;
const row = name => `[...document.querySelectorAll('#bLeden .members li')].find(l=>l.querySelector('.mname b')?.textContent===${JSON.stringify(name)})`;
// Leden's rows carry no controls (U81): the row opens the member's card, where a lid sets the end date.
const card = name => `document.querySelector('#inspB .mcardp b')?.textContent===${JSON.stringify(name)}&&document.querySelector('#inspB .mcardp')`;
const openCard = async (P, name) => { await P.until(`return !!${row(name)}`); await P.ev(`${row(name)}.querySelector('[data-person]').click()`); return P.until(`return !!(${card(name)})`) };

// The lid lets the join in by comparing the number (Band → Leden).
async function letIn(A, P, link, name) {
  await P.send('Page.bringToFront');
  await P.go(link);
  await P.until(`return !document.querySelector('#inbName').hidden`);
  const banner = await P.ev(`return document.getElementById('inbT')?.textContent||document.body.innerText`);
  await P.type('#inbName', name); await P.age16(); await P.click('#inbA .pri');
  const pin = await P.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return [...document.querySelectorAll('#requests .grant')].some(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`);
  await A.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await P.send('Page.bringToFront');
  await P.until(`return document.getElementById('who')?.textContent.includes(${JSON.stringify(name)})`, 9000);
  return banner;
}

try {
  const A = await page(), J = await page(), K = await page();
  await A.join(INV, 'Anna');
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j;
  await A.size(1440, 900);

  // ---- the invite: Invaller, a last day, daarna aanhang ----
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('input[name=invTier][value=invaller]')`);
  check(await A.ev(`return document.getElementById('invUntil').hidden`), 'invite: no end date for a lid invite');
  await A.ev(`document.querySelector('input[name=invTier][value=invaller]').click()`);
  check(await A.until(`return !document.getElementById('invUntil').hidden`), 'invite: an invaller invite offers an end date');
  await A.ev(`document.getElementById('invUntilDate').value=${JSON.stringify(day(2))}`);
  await shot(A, 'invallerend-invite');
  await A.click('[data-b=inv]');
  const link = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.querySelector('a')?.getAttribute('href')`);
  const msg = await A.ev(`return document.getElementById('bMsg').textContent`);
  check(/als invaller tot en met .+, daarna aanhang/.test(msg), 'invite: the link says until when and what follows', msg);

  const banner = await letIn(A, J, link, 'Jesse');
  check(/als invaller tot en met/.test(banner), 'join page: says until when', banner);
  check(await tierOf(J) === 'invaller', 'joined as invaller');
  check((await call(J, 'GET', `/api/songs/${song.id}`)).status === 200, 'invaller: reads the songs until the date');

  // ---- three days before: the invaller and the lid hear of it, once ----
  let jn = await J.until(`const n=(await (await fetch('/api/notices')).json()).filter(n=>n.kind==='invaller');return n.length?n:null`);
  check(jn.length === 1 && jn[0].what === 'self' && jn[0].day === day(2) && jn[0].alert?.kind === 'requests'
    && jn[0].alert.body.startsWith('Je speelt mee als invaller tot en met') && jn[0].alert.path.endsWith('/band/leden'), 'notice: the invaller hears of the end date', jn);
  const an = await invallerNotices(A);
  check(an.length === 1 && an[0].what === 'member' && an[0].subject === 'Jesse' && an[0].alert?.body.includes('Verlengen kan onder Leden'), 'notice: the lid hears of it', an);
  await J.go('/');
  await J.until(`const b=document.getElementById('noticeBtn');return b&&!b.hidden&&!!b.querySelector('.nb')`);
  await J.ev(`document.getElementById('noticeBtn').click()`);
  check(await J.until(`return !!${bellItem('Je speelt mee als invaller tot en met')}`), 'bell: the invaller sees the notice');
  await shot(J, 'invallerend-bell');

  // ---- the lid moves the date from the member's row ----
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  const word = await A.until(`return ${row('Jesse')}?.querySelector('[data-until]')?.textContent.trim()`);
  check(/^t\/m .+, daarna aanhang$/.test(word), 'leden: the row shows the end date as words', word);
  check(!(await A.ev(`return !!document.querySelector('#bLeden .members [data-until-of]')`)), 'leden: no end date button on the rows');
  await openCard(A, 'Anna');
  check(!(await A.ev(`return !!document.querySelector('#inspB [data-until-of]')`)), 'card: a lid has no end date');
  await openCard(A, 'Jesse');
  const btn = await A.until(`return document.querySelector('#inspB [data-until-of]')?.textContent.trim()`);
  check(/^t\/m .+, daarna aanhang$/.test(btn), 'card: the end date button shows the date', btn);
  await A.ev(`document.querySelector('#inspB [data-until-of]').click()`);
  check(await A.until(`return !!document.querySelector('[data-until-form] #untilDate')`), 'leden: the end date form opens');
  await shot(A, 'invallerend-form');
  await A.ev(`const f=document.querySelector('[data-until-form]');f.elements.until.value=${JSON.stringify(day(10))};f.requestSubmit()`);
  check(await A.until(`return !document.querySelector('[data-until-form]')&&document.querySelector('#inspB [data-until-of]')?.textContent.includes('daarna aanhang')&&${row('Jesse')}?.querySelector('[data-until]')?.textContent.includes('daarna aanhang')`), 'leden: saved, the form closes; card and row follow');
  check(sql(`SELECT invaller_until FROM members WHERE display_name='Jesse'`) === day(10), 'leden: the new date is stored');
  check((await invallerNotices(J)).length === 0, 'notice: the old date says nothing any more');
  // Only a lid changes it.
  const jid = sql(`SELECT id FROM members WHERE display_name='Jesse'`);
  check((await call(J, 'PUT', `/api/members/${jid}/invaller`, { until: day(30) })).status === 403, 'only a lid sets the end date');
  // Phone: the row and the form fit.
  await A.size(390, 844);
  await A.go('/band/leden');
  await openCard(A, 'Jesse');
  await A.ev(`document.querySelector('#inspB [data-until-of]').click()`);
  await A.until(`return !!document.querySelector('[data-until-form]')`);
  check(await A.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), 'phone: no horizontal scroll with the form open');
  check(await A.ev(`const f=document.querySelector('[data-until-form]').getBoundingClientRect();return f.left>=0&&f.right<=innerWidth+1`), 'phone: the form fits');
  await shot(A, 'invallerend-phone');
  await A.ev(`document.querySelector('[data-until-cancel]').click()`);
  await A.ev(`document.getElementById('inspX')?.click()`);
  await A.size(1440, 900);

  // ---- E93: his own notes on the chart before the end ----
  const rev = (await call(J, 'GET', `/api/songs/${song.id}`)).j.rev;
  check((await call(J, 'POST', `/api/margin/${song.id}`, { rev_id: rev, from: 4, to: 5, text: 'pas na de kick' })).status === 200, 'own: Jesse keeps a kanttekening for himself');
  check((await call(J, 'PUT', `/api/ink/${song.id}/private`, { base: 0, strokes: [{ id: 'adem', tool: 'pen', w: 0.12, s: 'Couplet', o: 0, k: '', p: [[1, 0.5], [3, 0.6]] }] })).status === 200, 'own: and a private pen stroke');

  // ---- the day after the end: aanhang on the next request ----
  sql(`UPDATE members SET invaller_until='${day(-1)}' WHERE display_name='Jesse'`);
  await J.send('Page.bringToFront');
  await J.go('/');
  check(await tierOf(J) === 'aanhang', 'after the end date: aanhang', await tierOf(J));
  check((await call(J, 'GET', `/api/songs/${song.id}`)).status === 403, 'after the end date: no songs');
  await J.go('/liedjes');
  await J.until(`return location.pathname.includes('/overleg')`);
  check(!(await J.ev(`return document.documentElement.outerHTML.includes(${JSON.stringify(SECRET)})`)), 'after the end date: no lyric in the page');
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  check(await A.until(`const r=${row('Jesse')};return !!r&&r.querySelector('[data-tier-of]')?.dataset.value==='aanhang'&&!r.querySelector('[data-until]')`), 'leden: Jesse is aanhang, without a date');
  const ended = (await invallerNotices(A)).filter(n => n.what === 'ended');
  check(ended.length === 1 && ended[0].subject === 'Jesse' && ended[0].tier === 'aanhang' && ended[0].alert?.body === 'Jesse is nu aanhang'
    && ended[0].alert.kind === 'requests', 'notice: the lid hears once that Jesse is now aanhang', ended);
  check((await invallerNotices(J)).length === 0, 'notice: the ex-invaller has none left');
  await A.go('/');
  await A.ev(`document.getElementById('noticeBtn').click()`);
  check(await A.until(`return !!${bellItem('Jesse is nu aanhang')}`), 'bell: the lid sees "Jesse is nu aanhang"');
  await shot(A, 'invallerend-ended-bell');

  // ---- E93: his own notes stay his, under Ik ----
  const kept = (await call(J, 'GET', '/api/me/aantekeningen')).j || [];
  check(kept.length === 1 && kept[0].band && kept[0].kanttekeningen[0]?.title === 'Nachtvlucht' && kept[0].kanttekeningen[0]?.section === 'Couplet'
    && kept[0].kanttekeningen[0]?.text === 'pas na de kick' && kept[0].eigen_inkt[0]?.strokes === 1 && !kept[0].back, 'kept: by title and section, the pen as a count', kept);
  check(!JSON.stringify(kept).includes(SECRET), 'kept: no lyric in the list');
  check(sql(`SELECT count(*) FROM margin_notes m JOIN members x ON x.id=m.member_id WHERE x.display_name='Jesse'`) === '0', 'kept: nothing of his left on the band\'s songs');
  check(((await call(A, 'GET', '/api/me/aantekeningen')).j || []).length === 0, 'kept: the lid does not receive them');
  check((await call(A, 'DELETE', `/api/me/aantekeningen/${kept[0].id}`)).status === 404, 'kept: the lid cannot delete them');
  await J.send('Page.bringToFront');
  await J.size(1440, 900);
  await J.go('/ik');
  check(await J.until(`return !!document.querySelector('#ovNotes')`), '1440: Ik → Overzicht shows the Eigen aantekeningen tile');
  await J.ev(`(document.querySelector('#ovNotes a[href="/ik/aantekeningen"]')||document.querySelector('#ovNotes')).click()`);
  check(await J.until(`return location.pathname.endsWith('/ik/aantekeningen')&&!!document.querySelector('#ikNotes .kn [data-kn-item=note]')`), '1440: the tile opens the page');
  const txt = await J.ev(`return document.getElementById('ikNotes').innerText`);
  check(/Nachtvlucht/.test(txt) && /Couplet/.test(txt) && /pas na de kick/.test(txt) && /Privé-pen/.test(txt) && /1 streek/.test(txt), '1440: title, section, note and pen', txt);
  check(!(await J.ev(`return document.documentElement.outerHTML.includes(${JSON.stringify(SECRET)})`)), '1440: no lyric in the page');
  check(await J.ev(`return !!document.querySelector('#ikNotes [data-kn-text]')&&!!document.querySelector('#ikNotes [data-kn-all]')&&!document.querySelector('#ikNotes [data-kn-back]')`), '1440: save as text and delete all; no Terugzetten while aanhang');
  await shot(J, 'invallerend-notes-1440');
  await J.size(390, 844);
  await J.go('/ik');
  check(await J.until(`return !!document.querySelector('#ikSecs [data-tab=aantekeningen]')`), '390: the section list has Eigen aantekeningen');
  await J.ev(`document.querySelector('#ikSecs [data-tab=aantekeningen]').click()`);
  check(await J.until(`return location.pathname.endsWith('/ik/aantekeningen')&&!!document.querySelector('#ikNotes [data-kn-item=ink]')`), '390: the row opens the page');
  check(await J.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), '390: no horizontal scroll');
  await shot(J, 'invallerend-notes-390');
  // Delete the pen: armed, then gone; the note stays.
  await J.ev(`document.querySelector('#ikNotes [data-kn-item=ink] [data-kn-drop]').click()`);
  check(await J.until(`return document.querySelector('#ikNotes [data-kn-item=ink] [data-kn-drop]')?.dataset.armed==='1'`), '390: Wissen asks once more');
  await J.ev(`document.querySelector('#ikNotes [data-kn-item=ink] [data-kn-drop]').click()`);
  check(await J.until(`return !document.querySelector('#ikNotes [data-kn-item=ink]')&&!!document.querySelector('#ikNotes [data-kn-item=note]')`), '390: the pen is deleted, the note stays');
  await J.size(1440, 900);

  // ---- a date later on the member, then oud-lid ----
  await A.go('/band/leden');
  await A.ev(`document.querySelector('input[name=invTier][value=invaller]').click()`);
  await A.ev(`document.getElementById('bMsg').hidden=true`);
  await A.click('[data-b=inv]');
  const link2 = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.querySelector('a')?.getAttribute('href')`);
  await letIn(A, K, link2, 'Kees');
  check(await tierOf(K) === 'invaller', 'second invaller: no date, plain invaller');
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await openCard(A, 'Kees');
  check(await A.until(`return document.querySelector('#inspB [data-until-of]')?.textContent.trim()==='Einddatum'`), 'card: an invaller without a date offers one');
  await A.ev(`document.querySelector('#inspB [data-until-of]').click()`);
  await A.until(`return !!document.querySelector('[data-until-form]')`);
  await A.ev(`const f=document.querySelector('[data-until-form]');f.elements.until.value=${JSON.stringify(day(20))};f.querySelector('input[name=after][value="oud-lid"]').click();f.requestSubmit()`);
  check(await A.until(`return ${row('Kees')}?.querySelector('[data-until]')?.textContent.includes('daarna oud-lid')`), 'leden: Kees until a date, then oud-lid');
  sql(`UPDATE members SET invaller_until='${day(-1)}' WHERE display_name='Kees'`);
  const kt = await steady(() => tierOf(K));
  check(kt === 'oud-lid', 'after the end date: oud-lid', kt);
  check((await steady(() => call(K, 'GET', '/api/afscheid'))).status === 200, 'oud-lid: the afscheid opens');
  check((await steady(() => call(K, 'GET', `/api/songs/${song.id}`))).status === 403, 'oud-lid: no songs');
  const kees = (await invallerNotices(A)).filter(n => n.what === 'ended' && n.subject === 'Kees');
  check(kees.length === 1 && kees[0].alert?.body === 'Kees is nu oud-lid', 'notice: the lid hears once that Kees is now oud-lid', kees);

  // ---- E93: asked back, Jesse puts his note back on the chart ----
  check((await call(A, 'PUT', `/api/members/${jid}/tier`, { tier: 'invaller' })).status === 200, 'Jesse is asked back as invaller');
  await J.send('Page.bringToFront');
  await steady(() => J.go('/ik/aantekeningen'));
  check(await J.until(`return !!document.querySelector('#ikNotes [data-kn-back]')`, 9000), 'back in the band: Terugzetten op de kaart');
  await J.ev(`document.querySelector('#ikNotes [data-kn-back]').click()`);
  check(await J.until(`return !!document.getElementById('knEmpty')`), 'put back: the page is empty');
  const back = (await call(J, 'GET', `/api/margin/${song.id}`)).j || [];
  check(back.length === 1 && back[0].text === 'pas na de kick', 'put back: his own kanttekening on the chart again', back);
  check(!JSON.stringify((await call(A, 'GET', `/api/margin/${song.id}`)).j || []).includes('pas na de kick'), 'put back: still not the band\'s');
  finish();
} catch (e) { finish(e) }
