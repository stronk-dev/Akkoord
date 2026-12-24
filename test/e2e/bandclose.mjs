// Browser test of Band opheffen (docs/DESIGN.md §10.2e, UX §4q):
//   - Anna (lid) reads in Bandinstellingen what closing means for lids,
//     invallers, aanhang and the shared space; proposing waits for the export.
//   - After the export she proposes; Bas says no and it is off the table.
//   - She proposes again, Bas agrees: the band is read-only and every tier
//     sees the date in the band's bar; the invaller and aanhang have no
//     controls; Carla's band reads it in the shared space.
//   - Anna undoes it; they close it again; once the 30 days are over (moved
//     in the database) the server wipes the band: Anna, in no other band,
//     stays signed in with an empty home, Bas too; Carla's space stays,
//     with Anna's line under her name and without the band's notes.
//   - A musician who left their last band opens Privé (ownership step
//     3): Anna, in no band, still finds Overleg → Privé and the bell,
//     reads her 1-on-1 with Carla, writes in it, and Carla reads that.
// Phone (390) and desktop (1440) layouts of the section and the bar.
// usage: node test/e2e/bandclose.mjs <baseURL> <invite> <direct1> <direct2> <direct3> <invite band 2> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, D1, D2, D3, INV2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const page = () => newPage(BASE);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const armClick = async (p, sel) => { await p.click(sel); await sleep(120); await p.click(sel) };
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/bandclose-${name}.png`) };
const fits = (p, w) => p.ev(`return document.documentElement.scrollWidth<=${w}`);
const settings = async p => { await p.go('/band/instellingen#opheffen'); await p.until(`return !!document.getElementById('closeBox')`) };
const bar = p => p.ev(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden?b.textContent:''`);

try {
  const A = await page(), B = await page(), I = await page(), F = await page(), C = await page();
  await A.join(INV, 'Anna');
  await B.join(D1, 'Bas');
  await I.join(D2, 'Ivo');
  await F.join(D3, 'Fien');
  await C.join(INV2, 'Carla');
  const iid = (await call(I, 'GET', '/api/me')).j.id, fid = (await call(F, 'GET', '/api/me')).j.id;
  check((await call(A, 'PUT', `/api/members/${iid}/tier`, { tier: 'invaller' })).status < 300, 'Ivo is invaller');
  check((await call(A, 'PUT', `/api/members/${fid}/tier`, { tier: 'aanhang' })).status < 300, 'Fien is aanhang');
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Havenlicht\nKey: C\n\n[Couplet]\nC        G\nla la la la\n' })).j.id;
  // A 1-on-1 between Anna and Carla (a contact request, Alleen wij tweeën), before
  // their bands share a space (then they are already in touch).
  for (const n of ['Anna', 'Carla']) cli('trust', '-account', acct(n), '-lift-probation');
  check((await call(A, 'PUT', '/api/directory/profile', { listed: true, city: 'Utrecht' })).status === 200, 'setup: Wolven is in the band directory');
  await call(A, 'PUT', '/api/me/privacy', { findable: true });
  const ask = await call(C, 'POST', '/api/contact', { to: (await call(A, 'GET', '/api/me')).j.id, text: 'Hoi Anna, zin om te jammen?' });
  check(ask.status === 201, 'setup: Carla asks Anna for contact', ask);
  const pair = await call(A, 'POST', `/api/contact/${ask.j.id}`, { action: 'accept' });
  check(pair.status === 200 && pair.j.mode === 'pair' && pair.j.conv > 0, 'setup: a Gesprek between Anna and Carla', pair);
  const dm = pair.j.conv;
  check((await call(A, 'POST', `/api/convs/${dm}/messages`, { text: 'Graag, Carla' })).status === 201, 'setup: Anna answers');
  const sp = (await call(A, 'POST', '/api/spaces', { name: 'Wolven en Vossen' })).j;
  const inv = (await call(A, 'POST', `/api/spaces/${sp.id}/invites`)).j;
  check((await call(C, 'POST', `/api/space-invites/${inv.token}`)).status === 200, 'Vossen join the shared space');
  const sc = (await call(C, 'GET', `/api/convs?space=${sp.id}`)).j[0].id;
  await call(C, 'POST', `/api/convs/${sc}/messages`, { text: 'Hallo van de vossen' });
  await call(A, 'POST', `/api/convs/${sc}/messages`, { text: 'Hallo van de wolven' });

  // ---- what it means, and the export first ----
  for (const w of [1440, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    await settings(A);
    check(await A.until(`return document.getElementById('closeH')?.textContent==='Band opheffen'`), `${w}: Band → Instellingen → Ingrijpend has Band opheffen`);
    check(await A.ev(`const t=document.getElementById('closeWhat').textContent;return t.includes('30 dagen')&&t.includes('Mijn opnames')&&t.includes('Leden en invallers')&&t.includes('Aanhang')&&t.includes('Wolven en Vossen')&&t.includes('Privé')`), `${w}: it says what happens to lids, invallers, aanhang, the shared space and Privé`);
    check(await A.ev(`return document.getElementById('closeGo').disabled&&document.getElementById('closeExported').textContent.includes('Nog niet')`), `${w}: proposing waits for the export`);
    await A.ev(`document.getElementById('closeWhat').open=true;document.getElementById('closeBox').scrollIntoView()`);
    check(await fits(A, w), `${w}: the section fits`);
    await shot(A, `before-${w}`);
  }
  // ---- a live redraw keeps what Anna opened, focused and scrolled to (S36) ----
  // Someone asks to join through a link and Bas lets them in while Anna reads the
  // section: the band's lists redraw live, and the open part, the focus and the place stay.
  const where = `const v=document.getElementById('vBand'),s=document.scrollingElement;return {view:Math.round(v.scrollTop),doc:Math.round(s.scrollTop)}`;
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await settings(A);
    await A.until(`return !!document.getElementById('closeWhat')`);
    await A.ev(`document.getElementById('closeWhat').open=false`);
    await A.click('#closeWhat summary');
    check(await A.until(`return document.getElementById('closeWhat').open`), `${w}: Anna opens Wat er gebeurt`);
    await A.ev(`const e=document.getElementById('closeExport');e.scrollIntoView({block:'center'});e.focus({preventScroll:true});document.getElementById('closeWhat').dataset.before='1'`);
    await sleep(300);
    const at = await A.ev(where), group = await A.ev(`return document.getElementById('bSet').dataset.at`);
    const link = await call(A, 'POST', '/api/invites', { tier: 'aanhang' });
    check(link.status === 200 && !!link.j?.path, `setup ${w}: an invite link`, link);
    // An invite from a member asks first: the newcomer's request waits, Bas lets them in.
    const N = await page(), who = w === 390 ? 'Noor' : 'Nout';
    await N.go(link.j.path);
    await N.until(`return !!document.querySelector('#inbA .pri')`, 15000);
    await N.type('#inbName', who); await N.age16(); await N.click('#inbA .pri');
    // Joining reloads the newcomer's page (login.ts): a call during that reload has no page to run in, so it counts as not yet.
    for (let i = 0; i < 40 && (await call(N, 'GET', '/api/me').catch(() => ({ status: 0 }))).status !== 200; i++) {
      const rq = (await call(B, 'GET', '/api/requests')).j;
      const x = Array.isArray(rq) && rq.find(r => r.name === who);
      if (x) await call(B, 'POST', `/api/requests/${x.id}`, { approve: true });
      await sleep(400);
    }
    const redrawn = await A.until(`return !!document.getElementById('closeWhat')&&!document.getElementById('closeWhat').dataset.before`, 9000);
    check(redrawn, `${w}: the newcomer redraws Anna's Bandinstellingen live`, redrawn || { newcomer: await call(N, 'GET', '/api/me').then(r => [r.status, r.j?.tier]), path: await N.ev('return location.pathname'), live: await A.ev(`return document.getElementById('net')?.hidden`) });
    await sleep(400);
    check(await A.ev(`return document.getElementById('closeWhat').open`), `${w}: Wat er gebeurt stays open through the live redraw`);
    check(await A.ev(`return document.activeElement?.id==='closeExport'`), `${w}: the focus stays on Export downloaden`, await A.ev(`return document.activeElement?.id||document.activeElement?.tagName`));
    const after = await A.ev(where);
    check(Math.abs(after.view - at.view) <= 4 && Math.abs(after.doc - at.doc) <= 4, `${w}: the scroll position stays`, { at, after });
    check(await A.ev(`return document.getElementById('bSet').dataset.at`) === group, `${w}: the open group stays`);
    if (SHOTS) for (const scheme of ['light', 'dark']) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await sleep(300); await shot(A, `live-kept-${w}-${scheme}`);
    }
    if (SHOTS) await A.send('Emulation.setEmulatedMedia', { features: [] });
    // A second live redraw (the newcomer leaves again) keeps it too.
    await A.ev(`document.getElementById('closeWhat').dataset.before='1'`);
    const left = await call(N, 'POST', '/api/band/leave');
    check(left.status === 200, `setup ${w}: the newcomer leaves`, left);
    await A.until(`return !!document.getElementById('closeWhat')&&!document.getElementById('closeWhat').dataset.before`, 9000);
    await sleep(400);
    check(await A.ev(`return document.getElementById('closeWhat').open&&document.activeElement?.id==='closeExport'`), `${w}: a second redraw keeps it open and focused`);
    // What Anna closes herself stays closed.
    await A.click('#closeWhat summary');
    check(await A.until(`return !document.getElementById('closeWhat').open`), `${w}: Anna closes it herself`);
  }
  await A.size(1440, 900);
  check(await A.ev(`const r=await fetch(document.getElementById('closeExport').getAttribute('href'));const b=new Uint8Array(await r.arrayBuffer());return r.status===200&&b[0]===0x50&&b[1]===0x4b`), 'the export downloads');
  await settings(A);
  check(await A.until(`return !document.getElementById('closeGo')?.disabled&&document.getElementById('closeExported')?.textContent.includes('Gedownload door Anna')`), 'after the export: proposing is open');

  // ---- Anna proposes; Bas says no ----
  await armClick(A, '#closeGo');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('Voorgesteld')`), 'proposed');
  check(await A.until(`const t=document.getElementById('closeState')?.textContent||'';return t.includes('Akkoord: Anna')&&t.includes('Nog niet: Bas')`), 'Anna sees who still has to agree');
  // Bas has it in his bell (and as a push under requests); it leads to the section.
  const note = await B.until(`return (await (await fetch('/api/notices')).json()).find(n=>n.kind==='opheffen')`, 9000);
  check(note?.alert?.kind === 'requests' && note.alert.title === 'Wolven' && note.alert.path.endsWith('/band/instellingen#opheffen') && note.alert.body.includes('voorgesteld'), 'Bas: a bell notice and push under requests with the band, the fact and the path', note);
  check(!(await call(A, 'GET', '/api/notices')).j.some(n => n.kind === 'opheffen') && !(await call(I, 'GET', '/api/notices')).j.some(n => n.kind === 'opheffen'), 'not for the proposer or the invaller');
  await B.go('/liedjes');
  await B.click('#noticeBtn');
  check(await B.until(`return document.querySelector('.ntl [data-n="${note.id}"]')?.textContent.includes('Opheffen van de band voorgesteld')`), 'the bell says it');
  await B.click(`.ntl [data-n="${note.id}"]`);
  check(await B.until(`return location.pathname.endsWith('/band/instellingen')&&document.getElementById('closeState')?.textContent.includes('Anna stelt voor')`, 9000), 'Bas follows it to the proposal');
  check(await call(B, 'GET', '/api/convs?kind=channel').then(r => Promise.all(r.j.map(c => call(B, 'GET', `/api/convs/${c.id}/messages`)))).then(rs => rs.some(r => JSON.stringify(r.j).includes('stelt voor de band op te heffen'))), 'the lids read the proposal in a channel');
  await armClick(B, '#closeNo');
  check(await B.until(`return document.getElementById('toast')?.textContent.includes('van tafel')`), 'Bas says no: off the table');
  check((await call(A, 'GET', '/api/band/opheffen')).j.phase === '', 'no proposal left');
  check(!(await call(B, 'GET', '/api/notices')).j.some(n => n.kind === 'opheffen'), 'the notice is gone once the proposal ended');

  // ---- again; Bas agrees: read-only, the bar on every tier ----
  await settings(A);
  await A.until(`return !document.getElementById('closeGo')?.disabled`);
  await armClick(A, '#closeGo');
  await A.until(`return document.getElementById('closeState')?.textContent.includes('Akkoord: Anna')`);
  await settings(B);
  await B.until(`return !!document.getElementById('closeAgree')`);
  check((await call(B, 'GET', '/api/notices')).j.some(n => n.kind === 'opheffen'), 'the new proposal is in Bas\'s bell again');
  await armClick(B, '#closeAgree');
  check(await B.until(`return document.getElementById('closeState')?.textContent.includes('wordt op')`, 12000), 'every lid agreed: the date shows');
  check(!(await call(B, 'GET', '/api/notices')).j.some(n => n.kind === 'opheffen'), 'answered: the notice is gone');
  check(await B.until(`return document.getElementById('bandPausedBar')?.textContent.includes('opgeheven')`), 'the lids\' bar says so');
  const ed = await call(A, 'PUT', `/api/songs/${song}`, { body: 'Title: x', base: 1 });
  check(ed.status === 403 && ed.j?.reason === 'opheffen', 'edits are refused', ed);
  for (const w of [390, 1440]) {
    for (const [p, who, words] of [[I, 'invaller', 'Een lid kan het tot die dag terugdraaien'], [F, 'aanhang', 'verdwijnt de band']]) {
      await p.size(w, w === 390 ? 844 : 900);
      await p.go(who === 'aanhang' ? '/overleg' : '/band');
      check(await p.until(`const b=document.getElementById('bandPausedBar');return !!b&&!b.hidden&&b.textContent.includes('opgeheven')&&b.textContent.includes(${JSON.stringify(words)})`, 9000), `${w}: the ${who} sees the date and what it means`, await bar(p));
      check(await p.ev(`const b=document.getElementById('bandPausedBar').getBoundingClientRect(),m=document.querySelector('body>main').getBoundingClientRect();return b.width>=innerWidth-2&&b.bottom<=m.top+1&&b.height<200`), `${w}: the bar is a full-width row above the page`,
        await p.ev(`return JSON.stringify([document.getElementById('bandPausedBar').getBoundingClientRect(),document.querySelector('body>main').getBoundingClientRect()])`));
      check(await fits(p, w), `${w}: the ${who}'s page fits`);
      await shot(p, `${who}-${w}`);
    }
  }
  check((await call(I, 'GET', '/api/band/opheffen')).status === 403 && (await call(F, 'DELETE', '/api/band/opheffen')).status === 403, 'invaller and aanhang cannot decide');
  await I.go('/band/instellingen');
  await sleep(600);
  check(!(await I.ev(`return !!document.getElementById('closeH')`)), 'the invaller has no Band opheffen section');
  await C.go(`/overleg/${sc}`);
  check(await C.until(`return document.getElementById('tConv')?.textContent.includes('wordt op')&&document.getElementById('tConv').textContent.includes('Deze ruimte blijft')`, 9000), 'the shared space reads it');
  await A.size(390, 844);
  await settings(A);
  await A.until(`return !!document.getElementById('closeUndo')`);
  check(await fits(A, 390), 'phone: the closing section fits');
  await shot(A, 'closing-390');

  // ---- Anna undoes it ----
  await armClick(A, '#closeUndo');
  check(await A.until(`return !(document.getElementById('bandPausedBar')?.textContent||'').includes('opgeheven')&&!!document.getElementById('closeGo')`, 12000), 'undone: the band is back');
  check((await call(A, 'POST', '/api/songs', { body: 'Title: Toch door\n\n[Couplet]\nC\nla\n' })).status === 201, 'undone: edits work again');

  // ---- for good: the 30 days pass ----
  await call(A, 'POST', '/api/band/opheffen');
  check((await call(B, 'POST', '/api/band/opheffen')).j?.started, 'closed again');
  sql(`UPDATE band_closures SET wipe_at = 1`);
  check(await A.until(`return (await (await fetch('/api/me')).json()).tier==='geen'`, 75000), 'after the 30 days the band is gone: Anna, in no other band, stays signed in without a band');
  check((await call(B, 'GET', '/api/me')).j?.tier === 'geen', 'Bas too');
  check(sql(`SELECT count(*) FROM songs`) === '0' && sql(`SELECT count(*) FROM members WHERE display_name IN ('Anna','Bas','Ivo','Fien')`) === '0', 'no song or member of the band is left');
  await C.go(`/overleg/${sc}`);
  check(await C.until(`const t=document.getElementById('tConv')?.textContent||'';return t.includes('Hallo van de vossen')&&t.includes('Hallo van de wolven')&&!t.includes('wordt op')`, 9000), 'the space stays for Vossen: Anna\'s line stays, the band\'s notes went');
  const spm = (await call(C, 'GET', `/api/convs/${sc}/messages`)).j.messages ?? [];
  const wl = spm.find(m => m.body === 'Hallo van de wolven');
  check(wl?.author_name === 'Anna' && !wl.band, 'Anna\'s line in the space is under her name, without the band', wl);

  // ---- a musician who left their last band opens Privé ----
  for (const w of [1440, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/overleg');
    check(await A.until(`const a=document.querySelector('nav.rail [data-nav="overleg"]');return !!a&&a.offsetWidth>0`, 9000), `${w}: Anna, in no band, has Overleg`);
    check(await A.until(`return !!document.querySelector('.tkside a[href="/overleg/${dm}"]')`, 9000), `${w}: Overleg → Privé lists her 1-on-1 with Carla`, await A.ev(`return document.querySelector('.tkside')?.textContent||location.pathname`));
    check(await A.ev(`const b=document.getElementById('noticeBtn');return !!b&&!b.hidden`), `${w}: the bell is there`);
    check(await fits(A, w), `${w}: Overleg fits`);
    await shot(A, `bandless-overleg-${w}`);
  }
  await A.size(1440, 900);
  await A.go(`/overleg/${dm}`);
  check(await A.until(`const t=document.querySelector('#vTalk .tkmain')?.textContent||'';return t.includes('zin om te jammen')&&t.includes('Graag, Carla')&&!!document.querySelector('.cvf textarea')`, 9000), 'she reads the 1-on-1, her own line included, and can write',
    await A.ev(`return (document.querySelector('#vTalk .tkmain')?.textContent||'').slice(0,300)`));
  // She was let in, so her home stays in no band (U35): she reacts as herself.
  check(await A.ev(`return !!document.querySelector('#vTalk .cvbar [data-a=reactpick]')`), 'reacting without a band, as herself (U35)');
  check(await A.ev(`const li=[...document.querySelectorAll('#vTalk li[data-c]')].find(l=>l.textContent.includes('Graag, Carla'));return !!li?.querySelector('[data-a=cedit]')`), 'her own line is hers: she can edit it');
  await A.type('.cvf textarea', 'Nog steeds hier, zonder band');
  await A.ev(`document.querySelector('.cvf').requestSubmit()`);
  check(await A.until(`return document.querySelector('#vTalk .tkmain')?.textContent.includes('Nog steeds hier')`, 9000), 'she writes in it');
  check(await C.until(`return (await (await fetch('/api/convs/${dm}/messages')).json()).messages.some(m=>m.body==='Nog steeds hier, zonder band'&&m.author_name==='Anna'&&!m.mine)`, 9000), 'Carla reads it, from Anna');
  await call(C, 'POST', `/api/convs/${dm}/messages`, { text: '@Anna fijn' });
  // A 1-on-1 always notifies, as one 'dm' notice per conversation (K50), mention or not.
  check(await A.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='dm'&&n.conv===${dm})`, 9000), 'a private message reaches Anna\'s bell without a band');
  await shot(A, 'bandless-gesprek-1440');
  await A.go('/ik');
  check(await A.until(`return document.body.dataset.ready==='1'`, 9000), 'Anna\'s app still opens');
  await shot(A, 'after-390');
  finish();
} catch (e) { finish(e) }
