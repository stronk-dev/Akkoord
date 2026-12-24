// Browser test of a band of one and a duo (E95, docs/DESIGN.md §6.4
// "Solo of duo", UX "A band of one, and a duo"), the way a singer-songwriter
// meets it:
// - signed out on /aanvragen at 390 and 1440: "Wat begin je?" Band or Solo
//   of duo, the name field relabels, the request goes to the admin with the
//   kind, and the start code makes the act with Lotte as its only lid;
// - Band → Leden opens the invite on Invaller with the line about hiring
//   someone; a hired guitarist joins as invaller from a personal link;
// - her own gig asks nothing of her (no badge, no "Nog jouw antwoord", no
//   Straks question) while the hired invaller is asked;
// - Bandafspraken, Rusten and four eyes read "alleen" at one lid; Soort in
//   Band → Instellingen;
// - a duo partner joins as lid: the words say "allebei" and both are asked.
// usage: node test/e2e/aanvraag.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});let j=null;try{j=await r.json()}catch{}return {status:r.status,j}`);
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) };
const sizes = [[390, 844], [1440, 900]];

/** A personal invite from Band → Leden (the tier picked, or the preset when none). */
async function personal(p, name, tier) {
  await p.go('/band/leden');
  await p.until(`return !!document.getElementById('invFor')&&!!document.querySelector('input[name=invTier]:checked')`);
  if (tier) await p.ev(`document.querySelector('input[name=invTier][value=${tier}]').click()`);
  await p.ev(`const m=document.getElementById('bMsg');if(m){m.hidden=true;m.innerHTML=''}`);
  await p.type('#invFor', name);
  await p.click('[data-b=inv]');
  return p.until(`const m=document.getElementById('bMsg');return m&&!m.hidden&&m.textContent.includes(${JSON.stringify('Voor ' + name)})&&m.querySelector('a')?.getAttribute('href')`);
}

try {
  const A = await page(), L = await page(), V = await page(), N = await page();
  await A.join(INV, 'Anna');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);
  sql(`INSERT INTO server_settings(key, value) VALUES ('pow_bits', '8') ON CONFLICT(key) DO UPDATE SET value = excluded.value`);

  // ---------- Band aanvragen: Wat begin je? ----------
  for (const [w, h] of sizes) {
    await L.size(w, h);
    await L.go('/aanvragen');
    await L.until(`return !!document.getElementById('aqKind')`);
    const m = await L.ev(`const ls=[...document.querySelectorAll('#aqKind label')];const r=ls.map(l=>l.getBoundingClientRect());
      return {n:ls.length,band:document.querySelector('#aqKind input[value=band]').checked,legend:document.querySelector('#aqKind legend').textContent,
        names:ls.map(l=>l.querySelector('b').textContent),tall:r.every(x=>x.height>=44),side:r.length===2&&Math.abs(r[0].top-r[1].top)<2,
        fits:r.every(x=>x.right<=innerWidth+1),label:document.getElementById('aqBandLabel').textContent}`);
    check(m.n === 2 && m.band && m.legend === 'Wat begin je?' && m.names.join('|') === 'Band|Solo of duo' && m.tall && m.fits && m.label === 'Naam van de band',
      `aanvragen ${w}: "Wat begin je?" offers Band (picked) or Solo of duo, 44 px targets`, m);
    check(m.side === (w > 700), `aanvragen ${w}: the two choices ${w > 700 ? 'side by side' : 'stacked'}`, m);
    await L.click('#aqKind input[value=solo]');
    check(await L.until(`return document.getElementById('aqBandLabel').textContent==='Naam waaronder je speelt'`), `aanvragen ${w}: Solo of duo relabels the name field`);
  }
  await L.type('#aqName', 'Lotte');
  await L.type('#aqBand', 'Lotte Zingt');
  await L.type('#aqNote', 'Ik schrijf eigen liedjes en speel in cafés, soms met een gitarist.');
  await L.ev(`document.getElementById('aqAge').checked=true`);
  await L.click('#aqSend');
  const code = await L.until(`return document.getElementById('aqCode')?.textContent`, 90000);
  check(/^[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/.test(code ?? ''), 'aanvragen: sent, the status code shown once', code);
  const q = (await call(A, 'GET', '/api/admin/requests')).j ?? [];
  const req = q.find(r => r.band === 'Lotte Zingt');
  check(req?.kind === 'solo', 'admin: the request says Solo of duo', req);
  await A.go('/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs');
  check(await A.until(`return [...document.querySelectorAll('#admReqs [data-req]')].some(c=>c.textContent.includes('Lotte Zingt')&&!!c.querySelector('[data-kind=solo]'))`, 15000), 'admin: the request row carries the Solo of duo label');
  check((await call(A, 'POST', '/api/admin/requests/' + req.id, { approve: true })).status === 204, 'admin: approved');
  await L.go('/aanvragen');
  await L.until(`return document.getElementById('aqState')?.dataset.state==='approved'`);
  await L.ev(`document.querySelector('[data-q=start]').click()`);
  check(await L.until(`return location.pathname.startsWith('/b/lotte-zingt/band/leden')&&document.body.dataset.ready==='1'`, 12000), 'start: the act is made, Lotte lands on Leden', await L.ev(`return location.pathname`));
  const me = (await call(L, 'GET', '/api/me')).j;
  check(me.tier === 'lid' && me.band_kind === 'solo' && me.band_lids === 1, 'start: Lotte is the only lid of a Solo of duo', me);

  // ---------- Leden: the invite opens on Invaller ----------
  for (const [w, h] of sizes) {
    await L.size(w, h);
    await L.go('/band/leden');
    const inv = await L.until(`const c=document.querySelector('input[name=invTier]:checked');const s=document.getElementById('invSolo');return c&&s&&{tier:c.value,solo:s.textContent,until:!document.getElementById('invUntil').hidden,fits:s.getBoundingClientRect().right<=innerWidth+1}`);
    check(inv?.tier === 'invaller' && /Huur je iemand in/.test(inv.solo) && inv.until && inv.fits, `leden ${w}: the invite opens on Invaller with the hiring line and the end date`, inv);
  }
  await L.size(390, 844);
  const vlink = await personal(L, 'Vera');
  await V.size(390, 844);
  await V.go(vlink);
  await V.until(`return document.getElementById('inbName')?.value==='Vera'`);
  await V.age16(); await V.click('#inbA .pri');
  check(await V.until(`return (await (await fetch('/api/me')).json()).tier==='invaller'`, 12000), 'a hired guitarist joins as invaller from the personal link');

  // ---------- her own gig asks nothing of her ----------
  const gig = await call(L, 'POST', '/api/b/lotte-zingt/planner/events', { day: day(5), part: 'avond', kind: 'optreden', state: 'bevestigd', place: 'Café De Ruif', start: '21:00' });
  check(gig.status === 201, 'setup: a gig in five days', gig);
  check((await call(L, 'GET', '/api/planner/open?today=' + day(0))).j?.count === 0, 'the only lid is not asked about her own gig');
  check((await call(V, 'GET', '/api/planner/open?today=' + day(0))).j?.count === 0, 'the hired invaller is not asked while the gig does not book her (S93)');
  for (const [w, h] of sizes) {
    await L.size(w, h);
    await L.go('/vandaag');
    await L.until(`return document.body.dataset.ready==='1'&&!!document.getElementById('vToday')`);
    await sleep(600);
    const s = await L.ev(`return {badge:document.getElementById('planBadge')?.hidden!==false,ask:/nog jouw antwoord/i.test(document.getElementById('vToday').textContent)}`);
    check(s.badge && !s.ask, `vandaag ${w}: no badge and no "Nog jouw antwoord" for her own gig`, s);
    await L.go('/agenda');
    await L.until(`return document.body.dataset.ready==='1'&&!!document.querySelector('#agList [data-gig]')`, 12000);
    const a = await L.ev(`const g=document.querySelector('#agList [data-gig]');return {open:!!g.querySelector('.agopen'),line:/Nog jouw antwoord/.test(document.getElementById('agWrap').textContent),ready:!!g.querySelector('.agline.ready')||/Compleet/.test(g.textContent)||!g.querySelector('.agline.missing')}`);
    check(!a.open && !a.line && a.ready, `agenda ${w}: the gig is not "missing" her and asks nothing`, a);
  }
  // A date asks an invaller once it books her (S93, G26 Q4): Lotte puts Vera on guitar for the gig.
  const vera = (await call(V, 'GET', '/api/me')).j?.id;
  const put = await call(L, 'PUT', `/api/b/lotte-zingt/planner/events/${gig.j?.id}/lineup`, { slots: [{ member: vera, role: 'gitaar' }] });
  check(put.status < 300, 'setup: Vera plays guitar on the gig', put);
  check((await call(V, 'GET', '/api/planner/open?today=' + day(0))).j?.count === 1, 'the hired invaller is asked');

  // ---------- one lid: the rules read "alleen" ----------
  for (const [w, h] of sizes) {
    await L.size(w, h);
    await L.go('/band/leden#afspraken');
    const ag = await L.until(`const p=document.getElementById('agRule');return p&&{rule:p.dataset.rule,text:p.textContent}`);
    check(ag?.rule === 'alone' && /enige lid: je versie geldt meteen/.test(ag.text), `afspraken ${w}: one lid, her version holds at once`, ag);
    await L.go('/band/instellingen#rusten');
    const rs = await L.until(`const p=document.getElementById('rustRule');return p&&{rule:p.dataset.rule,text:p.textContent,votes:!!document.getElementById('rustVotes'),btn:document.getElementById('restBtn')?.textContent.trim()}`);
    check(rs?.rule === 'alone' && /jij beslist alleen/.test(rs.text) && !rs.votes && rs.btn === 'Laten rusten', `rusten ${w}: "jij beslist alleen", no vote count`, rs);
    const four = await L.ev(`return {alone:!!document.getElementById('secondAlone'),kind:document.querySelector('[data-row=soort]')?.textContent||''}`);
    check(four.alone && /Solo of duo/.test(four.kind), `instellingen ${w}: four eyes counts from a second lid; Soort says Solo of duo`, four);
  }
  const agree = await call(L, 'PUT', '/api/b/lotte-zingt/afspraken', { base: 0, body: 'Gage: voor mij.' });
  check(agree.j?.current?.version === 1, 'afspraken: one lid, accepted at once', agree.j);

  // ---------- a duo: a partner joins as lid ----------
  const nlink = await personal(L, 'Noor', 'lid');
  await N.size(390, 844);
  await N.go(nlink);
  await N.until(`return document.getElementById('inbName')?.value==='Noor'`);
  await N.age16(); await N.click('#inbA .pri');
  check(await N.until(`return (await (await fetch('/api/me')).json()).tier==='lid'`, 12000), 'duo: Noor joins as lid');
  check((await call(L, 'GET', '/api/me')).j?.band_lids === 2, 'duo: two lids now');
  check((await call(L, 'GET', '/api/planner/open?today=' + day(0))).j?.count === 1 && (await call(N, 'GET', '/api/planner/open?today=' + day(0))).j?.count === 1, 'duo: both lids are asked Kom je?');
  for (const [w, h] of sizes) {
    await L.size(w, h);
    await L.go('/band/leden#afspraken');
    const ag = await L.until(`const p=document.getElementById('agRule');return p&&p.dataset.rule==='both'&&p.textContent`);
    check(/allebei ja zeggen/.test(ag || ''), `afspraken ${w}: a duo, "als jullie allebei ja zeggen"`, ag);
    await L.go('/band/instellingen#rusten');
    const rs = await L.until(`const p=document.getElementById('rustRule');return p&&p.dataset.rule==='both'&&{text:p.textContent,votes:document.getElementById('rustVotes')?.textContent||'',alone:!!document.getElementById('secondAlone')}`);
    check(/allebei willen/.test(rs?.text || '') && /2 nodig/.test(rs?.votes || '') && !rs?.alone, `rusten ${w}: a duo rests when both want it`, rs);
  }
  // Soort back to Band: the invite opens on Lid again; the words still follow the lids.
  await L.go('/band/instellingen#soort');
  await L.until(`return !!document.querySelector('input[name=bandKind][value=band]')`);
  await L.ev(`document.querySelector('input[name=bandKind][value=band]').click()`);
  check(await L.until(`return (await (await fetch('/api/band')).json()).kind==='band'`), 'Soort: back to Band');
  await L.go('/band/leden');
  check(await L.until(`return document.querySelector('input[name=invTier]:checked')?.value==='lid'&&!document.getElementById('invSolo')`), 'Soort Band: the invite opens on Lid, no hiring line');
} catch (e) { finish(e) }
finish();
