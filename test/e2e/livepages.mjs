// Browser test of live updates on the pages that showed band or scene data
// without listening (W39, A1 4E, F24). Each check has one person looking at a
// page while someone else changes what it shows, through the API, and the
// page must follow within a few seconds, with what the person opened, typed
// or scrolled to kept (S36):
//   - R1 Anna on Band → Leden: Bas refuses a newcomer's request; the request
//     leaves her list (Leden's own five-second poll is switched off here, so
//     only the live channel can do it);
//   - R1 Anna on Band → Bandpagina with the Links block open and half typed:
//     Bas saves a new bio; the hero shows it and her typing stays;
//   - Anna on a song with Versies open: Bas makes a new version; the switcher
//     and the open panel list it;
//   - R10 Femke, in no band with her Muzikantkaart on, on her own Beschikbaar:
//     Anna's band shows Interesse and the post shows it; on the Prikbord a new
//     Gezocht from Kees's band appears; on Pleinen a new plein appears; on the
//     Uitagenda a new open evening appears.
// E2E_SHOTS=dir saves each page after the live change at 390 and 1440, light and dark.
// usage: node test/e2e/livepages.mjs <baseURL> <Wolven invite> <direct> <direct> <Vlaam invite> <bin> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV_W, D_BAS, D_FEMKE, INV_V, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const LIVE = 4000; // within the live channel's reach, under any poll the page may still have
// The observer's page keeps every timer but Leden's five-second poll (links.ts), so a
// request that leaves the list can only have been told by the live channel.
const NO_POLL = `{const si=window.setInterval;window.setInterval=(f,ms,...a)=>ms===5000?0:si(f,ms,...a)}`;
const day = n => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10) };
async function shots(p, name, sel) {
  if (!SHOTS) return;
  for (const [w, h] of [[390, 844], [1440, 900]]) for (const scheme of ['light', 'dark']) {
    await p.size(w, h);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await sleep(350);
    if (sel) await p.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
    await sleep(150);
    await p.shot(`${SHOTS}/livepages-${name}-${w}-${scheme}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.size(1440, 900); await sleep(200);
}

try {
  const A = await newPage(BASE), B = await newPage(BASE), F = await newPage(BASE), K = await newPage(BASE);
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: NO_POLL });
  for (const p of [A, B, F, K]) await p.size(1440, 900);
  await A.join(INV_W, 'Anna'); await B.join(D_BAS, 'Bas'); await F.join(D_FEMKE, 'Femke'); await K.join(INV_V, 'Kees');
  const acct = async p => String((await call(p, 'GET', '/api/me')).j.account);
  for (const p of [A, B, F, K]) cli('trust', '-account', await acct(p), '-lift-probation');
  cli('grant', '-account', await acct(A));

  // ---- R10: Femke leaves the band she came in through and keeps her home, Muzikantkaart on ----
  const femke = (await call(F, 'GET', '/api/me')).j.id;
  check((await call(A, 'PUT', `/api/members/${femke}/tier`, { tier: 'aanhang' })).status === 200, 'setup: Femke is aanhang of De Wolven');
  // The app moves her page as soon as she is out (live 'bands'): the call may not see its answer.
  await sleep(800);
  for (let i = 0; i < 4 && (await call(F, 'GET', '/api/me').catch(() => null))?.j?.tier !== 'geen'; i++) {
    await call(F, 'POST', '/api/band/leave').catch(() => null);
    await sleep(1200);
  }
  await F.go('/vandaag');
  check((await call(F, 'GET', '/api/me')).j?.tier === 'geen', 'setup: Femke is in no band', (await call(F, 'GET', '/api/me')).j?.tier);
  check((await call(F, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Femke', instruments: ['bas'], region: 'utrecht' })).status === 200, 'setup: Femke turns her Muzikantkaart on');
  await call(A, 'PUT', '/api/band/page', { region: 'utrecht', genres: ['folk'] });

  // ---- R1 Anna on Leden: Bas refuses a newcomer, the request leaves her list ----
  const link = await call(A, 'POST', '/api/invites', { tier: 'aanhang' });
  check(link.status === 200 && !!link.j?.path, 'setup: an invite link from Anna', link);
  const N = await newPage(BASE);
  await N.go(link.j.path);
  await N.until(`return !!document.querySelector('#inbA .pri')`, 15000);
  await N.type('#inbName', 'Noor'); await N.age16(); await N.click('#inbA .pri');
  await A.go('/band/leden');
  check(await A.until(`return [...document.querySelectorAll('#requests .grant')].some(g=>g.textContent.includes('Noor'))`, 9000), 'Leden: Noor asks and Anna sees the request');
  const rq = (await call(B, 'GET', '/api/requests')).j?.find(r => r.name === 'Noor');
  check(!!rq, 'setup: Bas sees the same request', rq);
  await A.ev(`document.querySelector('#requests [data-deny]')?.focus()`);
  check((await call(B, 'POST', `/api/requests/${rq?.id}`, { approve: false })).status === 204, 'Bas refuses Noor');
  check(await A.until(`return !document.querySelector('#requests .grant')&&document.getElementById('requests').hidden`, LIVE), 'Leden: the refused request leaves Anna\'s list at once (live, not the poll)', await A.ev(`return document.getElementById('requests')?.innerText`));
  check(await A.ev(`return !document.getElementById('bReqN')||document.getElementById('bReqN').hidden`), 'Leden: the tab count follows');
  await shots(A, 'leden', '#wacht');

  // ---- R1 Anna on Bandpagina, typing a link: Bas saves a new bio ----
  await A.go('/band/bandpagina');
  check(await A.until(`return !!document.querySelector('#bpEditor [data-bp=edit][data-blk=links]')`, 9000), 'Bandpagina: Anna has the editor');
  await A.click('#bpEditor [data-bp=edit][data-blk=links]');
  await A.until(`return !!document.querySelector('#bpLinks [name=website]')`);
  await A.ev(`const i=document.querySelector('#bpLinks [name=website]');i.focus();i.value='https://dewolven.example';i.dispatchEvent(new Event('input',{bubbles:true}))`);
  const pg = (await call(B, 'GET', '/api/band/page')).j;
  check((await call(B, 'PUT', '/api/band/page', { ...pg.page, bio: 'Folk uit Utrecht, sinds 2019.', city: pg.city, profile_rev: pg.profile_rev })).status === 200, 'Bas saves a new bio');
  check(await A.until(`return document.getElementById('bpBio')?.textContent.includes('Folk uit Utrecht')`, LIVE), 'Bandpagina: the new bio shows in Anna\'s editor live', await A.ev(`return document.querySelector('#overdeband')?.innerText`));
  check(await A.ev(`const i=document.querySelector('#bpLinks [name=website]');return i?.value==='https://dewolven.example'`), 'Bandpagina: Anna\'s half-typed link stays');
  check(await A.ev(`return document.activeElement?.name==='website'`), 'Bandpagina: and her cursor stays in it', await A.ev(`return document.activeElement?.outerHTML?.slice(0,80)`));
  await shots(A, 'bandpagina', '#bpLinksBlk');
  await A.click('#bpLinks [data-bp=noedit]');

  // ---- Anna on a song with Versies open: Bas makes a new version ----
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Langs de Vecht\nArtist: De Wolven\nKey: G\n\n[Couplet]\nG        D\nla la la la la\n' })).j;
  check(!!song?.id, 'setup: a song');
  const v1 = await call(B, 'POST', `/api/songs/${song.id}/versions`, { from: 0, base: song.rev, name: 'Elektrisch' });
  check(v1.status === 201 || v1.status === 200, 'setup: Bas makes a second version', v1);
  await A.go(`/liedjes/${song.id}`);
  check(await A.until(`return !document.getElementById('sVer').hidden`, 9000), 'Versies: the switcher shows two versions');
  await A.click('#sVer');
  check(await A.until(`return document.querySelectorAll('#inspB .verlist li[data-ver]').length===2`), 'Versies: the panel lists both');
  const head = (await call(B, 'GET', `/api/songs/${song.id}`)).j;
  const v2 = await call(B, 'POST', `/api/songs/${song.id}/versions`, { from: 0, base: head.rev, name: 'Akoestisch' });
  check(v2.status === 201 || v2.status === 200, 'Bas makes a third version, Akoestisch', v2);
  check(await A.until(`return [...document.querySelectorAll('#inspB .verlist li[data-ver]')].some(l=>l.textContent.includes('Akoestisch'))`, LIVE), 'Versies: the open panel lists Akoestisch live', await A.ev(`return document.getElementById('inspB')?.innerText`));
  const renamed = await call(B, 'PATCH', `/api/songs/${song.id}/versions/${v2.j?.id}`, { name: 'Unplugged' });
  check(renamed.status === 200, 'Bas renames it Unplugged', renamed);
  check(await A.until(`return [...document.querySelectorAll('#inspB .verlist li[data-ver]')].some(l=>l.textContent.includes('Unplugged'))`, LIVE), 'Versies: the rename shows live in the open panel');
  await shots(A, 'versies', '#inspB');

  // ---- R10 Femke on her Beschikbaar: Anna's band shows Interesse ----
  const gez = await call(A, 'POST', '/api/prikbord', { kind: 'gezocht', commitments: ['invaller'], instruments: ['bas'], region: 'utrecht', genres: ['folk'], text: 'Bassist gezocht voor folk.' });
  check(gez.status === 201 || gez.status === 200, 'setup: De Wolven look for a bassist', gez);
  const mine = await call(F, 'POST', '/api/prikbord', { kind: 'beschikbaar', commitments: ['invaller'], instruments: ['bas'], region: 'utrecht', genres: ['folk'], text: 'Bassist, val graag in.' });
  check(mine.status === 201 || mine.status === 200, 'setup: Femke places a Beschikbaar', mine);
  await F.go(`/scene/prikbord/${mine.j?.id}`);
  check(await F.until(`return !!document.getElementById('pkPost')`, 9000), 'Prikbord: Femke opens her post');
  check(await F.ev(`return !document.querySelector('#pkInterests [data-interest]')`), 'Prikbord: no interest yet');
  const intr = await call(A, 'POST', `/api/prikbord/${mine.j?.id}/interest`, { about: gez.j?.id });
  check(intr.status === 200 || intr.status === 201, 'Anna\'s band shows Interesse', intr);
  check(await F.until(`return !!document.querySelector('#pkInterests [data-interest]')`, LIVE), 'Prikbord: the interest shows on Femke\'s post live', await F.ev(`return document.getElementById('pkPost')?.innerText`));
  check(await F.ev(`return !/Wolven|Anna/.test(document.getElementById('pkInterests').textContent)`), 'Prikbord: still anonymous');
  await shots(F, 'prikbord-post', '#pkInterests');

  // ---- R10 Femke on the board: Kees's band places a Gezocht ----
  await F.go('/scene/prikbord');
  check(await F.until(`return document.querySelectorAll('#pkList .pkcard').length>=1`, 9000), 'Prikbord: Femke sees the board');
  const before = await F.ev(`return document.querySelectorAll('#pkList .pkcard').length`);
  await F.ev(`window.scrollTo(0,0);document.getElementById('pkSumBtn')?.focus()`);
  const kp = await call(K, 'POST', '/api/prikbord', { kind: 'gezocht', commitments: ['invaller'], instruments: ['bas'], region: 'utrecht', genres: ['folk'], text: 'Invaller bas voor zaterdag.' });
  check(kp.status === 201 || kp.status === 200, 'Kees\'s band places a Gezocht', kp);
  check(await F.until(`return document.querySelectorAll('#pkList .pkcard').length===${before + 1}&&document.getElementById('pkList').textContent.includes('Vlaam')`, LIVE), 'Prikbord: the new Gezocht appears on Femke\'s board live', await F.ev(`return document.getElementById('pkList')?.innerText.slice(0,400)`));
  check(await F.ev(`return document.activeElement?.id==='pkSumBtn'`), 'Prikbord: her focus stays on the filter line');
  await shots(F, 'prikbord-bord', '#pkList');

  // ---- R10 Femke on Pleinen: a new plein opens ----
  await F.go('/scene/pleinen');
  check(await F.until(`return !!document.getElementById('plAll')`, 9000), 'Pleinen: Femke sees the overview');
  const pl = await call(A, 'POST', '/api/admin/pleinen', { title: 'Lage tonen', kind: 'onderwerp' });
  check(pl.status === 200 || pl.status === 201, 'the admin opens the plein Lage tonen', pl);
  check(await F.until(`return document.getElementById('plAll')?.textContent.includes('Lage tonen')`, LIVE), 'Pleinen: the new plein appears for Femke live', await F.ev(`return document.getElementById('plAll')?.innerText.slice(0,400)`));
  await shots(F, 'pleinen', '#plAll');

  // ---- R10 Femke on the Uitagenda: Kees organises an open evening ----
  await F.go('/scene/spelen');
  check(await F.until(`return !!document.getElementById('scAgenda')&&!!document.getElementById('scList')`, 9000), 'Uitagenda: Femke sees the agenda');
  const night = await call(K, 'POST', '/api/scene/avonden', { visibility: 'hub', day: day(3), part: 'avond', start: '20:00', region: 'utrecht', venue: 'Café De Vlaamse Hoek', city: 'Utrecht', kind: 'jam', blurb: 'Iedereen welkom', instruments: { bas: 1 } });
  check(night.status === 200 || night.status === 201, 'Kees organises an open evening', night);
  check(await F.until(`return document.getElementById('scList')?.textContent.includes('Vlaamse Hoek')`, LIVE), 'Uitagenda: the evening appears for Femke live', await F.ev(`return document.getElementById('scList')?.innerText.slice(0,400)`));
  await shots(F, 'uitagenda', '#scList');
} catch (e) { finish(e) }
finish();
