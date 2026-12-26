// Browser test of Pleinen (docs/DESIGN.md §10.4), the Scene's forum for
// musicians only (SC01): the admin seeds "Utrecht" and "Gear" in /beheer
// (no audience to pick); the pleinen are a Scene tab (/scene/pleinen), gone
// from Overleg's side list, and the old /overleg/plein… links redirect; a musician posts as
// "Sanne · De Wolven" with her band-member picture (16 Dec) and a musician of another band sees
// exactly that, through the message-scoped route; a post als band shows the
// band logo; an aanhang without a Muzikantkaart gets no Pleinen tab, no plein and 403 on a plein's picture, and with
// the card on is a musician: the Pleinen tab, every plein, and posts there; a joined plein's news is a dot on the tab; a lid of another band proposes a plein and the admin approves it;
// Only named moderators manage a plein. A teammate gets editing rights
// only after being added. A band going to rest leaves moderators in place.
// A contributor can accept a transfer and an admin can reassign it. A musician
// without a band proposes a plein. A gig card (K13) follows the
// uitagenda's rules: only a bevestigd gig marked Openbaar (J38), the region not the address, "Gaat niet door" once geschrapt.
// A report about a plein reaches its moderator through the bell, with the guide pinned on top and
// never the reporter; the admin chooses the Café's moderators (E63).
// usage: node test/e2e/pleinen.mjs <baseURL> <Wolven setup> <Wolven direct> <Koperkapel setup> <akkoord binary> <db>   (see run.sh)
import { sceneAction, sceneResult } from './scene-check.mjs';
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, INVK, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOT_DIR; // REMOTE_SHOTS=1 on the runner
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const pleinen = async p => (await call(p, 'GET', '/api/pleinen')).j?.pleinen ?? [];
async function post(p, text) {
  await p.until(`return !!document.querySelector('#tConv .cvf textarea')`);
  check(await p.ev(`return document.querySelector('#tConv .cvaud')?.textContent.includes('Iedereen op Akkoord die muzikant is, leest dit')`), 'M54: a plein\'s composer says every musician reads it');
  await p.type('#tConv .cvf textarea', text);
  await p.ev(`document.querySelector('#tConv .cvf').requestSubmit()`);
  return p.until(`return [...document.querySelectorAll('#tConv .cvm')].some(m=>m.textContent.includes(${JSON.stringify(text)}))`);
}
// A small PNG (a figure on orange, or a square for the logo) PUT to a picture route.
const putPng = (p, path, colour, shape) => p.ev(`const c=document.createElement('canvas');c.width=c.height=96;const g=c.getContext('2d');g.fillStyle=${JSON.stringify(colour)};g.fillRect(0,0,96,96);g.fillStyle='#fff';
  if(${JSON.stringify(shape)}==='face'){g.beginPath();g.arc(48,38,18,0,7);g.fill();g.beginPath();g.arc(48,100,34,0,7);g.fill()}else{g.font='bold 44px sans-serif';g.textAlign='center';g.fillText('DW',48,64)}
  const b=await new Promise(r=>c.toBlob(r,'image/png'));let path=${JSON.stringify(path)};if(path.includes('{me}'))path=path.replace('{me}',(await (await fetch('/api/me')).json()).id);
  return (await fetch(path,{method:'PUT',headers:{'Content-Type':'image/png','X-Akkoord':'1'},body:b})).status`);
const msgOf = (p, text) => p.until(`const m=[...document.querySelectorAll('#tConv .cvm')].find(m=>m.textContent.includes(${JSON.stringify(text)}));return m&&{id:m.dataset.c,name:m.querySelector('.cvname')?.textContent,band:m.querySelector('.cvband')?.textContent,img:!!m.querySelector('img'),src:m.querySelector('img.av')?.getAttribute('src'),loaded:(m.querySelector('img.av')?.naturalWidth??0)>0,band:m.querySelector('img.av.band')?true:false,cls:m.querySelector('.av')?.className,html:m.outerHTML}`);

try {
  const A = await page(), S = await page(), K = await page(), L = await page();
  await A.join(INV, 'Anna'); await S.join(INV2, 'Sanne'); await K.join(INVK, 'Kees');

  // ---- the admin seeds Utrecht and Gear in /beheer (musicians only: no audience to pick) ----
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);
  // Established musicians: a new account's probation (trust.mjs) refuses proposing a plein.
  for (const n of ['Sanne', 'Kees']) cli('trust', '-account', /^(\d+)\s/m.exec(cli('list', '-q', n).split('\n').slice(1).find(l => l.includes(n)) ?? '')?.[1], '-lift-probation');

  // ---- the first day (P0-44): empty Scene screens point to the first action ----
  await S.send('Page.bringToFront');
  await S.go('/scene/pleinen');
  check(await S.until(`const f=document.getElementById('plFirst');return f&&/Nog geen pleinen naast het Café/.test(f.textContent)&&!/De beheerder zet de eerste klaar/.test(document.getElementById('plAll').textContent)`), 'first day: Pleinen says only the Café is there and why', await S.ev(`return document.getElementById('plAll')?.innerText`));
  await sceneAction(S, 'first-propose', '#plFirst [data-first=propose]');
  check(await S.until(`return document.getElementById('plProposeBox')?.open&&document.activeElement===document.querySelector('#plPropose [name=title]')`), 'first day: Stel een plein voor opens the proposal form, ready to type');
  await S.go('/scene/muzikanten');
  check(await S.until(`return !!document.querySelector('#mkFirst a[href="/ik/muzikantkaart"]')&&!!document.querySelector('#mkFirst a[href="/ik/uitnodigen"]')`), 'first day: the Gids without cards offers Zet je kaart aan and an invitation', await S.ev(`return document.getElementById('tMuz')?.innerText`));
  await sceneAction(S, 'first-card', '#mkFirst a[href="/ik/muzikantkaart"]');
  check(await S.until(`return location.pathname.endsWith('/ik/muzikantkaart')`), 'first day: Zet je kaart aan opens the Muzikantkaart');
  // The band gids on a server where no other band is listed: the block shows (E60 review).
  // Set the fixture aside for the check (listings and the beheer badge), then put it back.
  const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
  sql(`CREATE TABLE e60_profiles AS SELECT * FROM band_profiles; UPDATE band_profiles SET listed=0;
    CREATE TABLE e60_badges AS SELECT * FROM band_badges WHERE key='beheer'; DELETE FROM band_badges WHERE key='beheer';`);
  check(((await call(S, 'GET', '/api/directory')).j ?? []).length === 0, 'setup: no other band listed');
  await S.go('/scene/bands');
  check(await S.until(`const f=document.getElementById('dirFirst');return !!f&&/Nog geen andere bands/.test(f.textContent)&&!!f.querySelector('a[href="/ik/uitnodigen"]')`), 'first day: the band gids without bands shows the block with Nodig een muzikant uit', await S.ev(`return document.getElementById('tDir')?.innerText`));
  await sceneAction(S, 'first-bands', '#dirFirst a[href="/ik/uitnodigen"]');
  check(await S.until(`return location.pathname.endsWith('/ik/uitnodigen')`), 'first day: Nodig een muzikant uit opens the invitation');
  // Another band listed: the gids shows it and the block goes away by itself.
  sql(`INSERT INTO band_profiles(workspace_id,listed,updated_at) SELECT id,1,unixepoch() FROM workspaces WHERE slug='koperkapel' ON CONFLICT(workspace_id) DO UPDATE SET listed=1;`);
  await S.go('/scene/bands');
  check(await S.until(`return [...document.querySelectorAll('#tDir [data-band]')].some(li=>li.textContent.includes('Koperkapel'))&&!document.getElementById('dirFirst')`), 'the band gids with a band shows it, without the first-day block', await S.ev(`return document.getElementById('tDir')?.innerText`));
  sql(`DELETE FROM band_profiles; INSERT INTO band_profiles SELECT * FROM e60_profiles; INSERT OR IGNORE INTO band_badges SELECT * FROM e60_badges; DROP TABLE e60_profiles; DROP TABLE e60_badges;`);
  await A.send('Page.bringToFront');
  await A.go('/scene/pleinen');
  check(await A.until(`return !!document.querySelector('#plFirst a[href="/beheer?tab=moderatie&view=pleinen"]')`), 'first day: the admin is pointed to the starter set');
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=moderatie]')`);
  await A.click('#admWrap [data-tab=moderatie]');
  await A.click('[data-view=pleinen]');
  await A.until(`return !!document.getElementById('admPlein')`);
  check(await A.ev(`return !document.querySelector('#admPlein [name=aud]')&&!document.querySelector('[data-paud]')`), 'beheer: no "Voor wie" choice (the forum is for musicians only)');
  check(await A.ev(`const s=document.getElementById('admStarter');return !!s&&s.open&&/Gitaar/.test(s.textContent)&&/Oefenruimtes/.test(s.textContent)&&!!s.querySelector('[name=owner]')`), 'first day: Beheer opens the starter set of instrument and topic pleinen', await A.ev(`return document.getElementById('admStarter')?.outerHTML??'none'`));
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 900); await A.ev(`document.getElementById('admStarter').scrollIntoView({block:'start'})`); await sleep(150); await A.shot(`${SHOTS}/pleinen-starter-${w}.png`) }
  const seed = async (title, kind, region = '') => {
    await A.ev(`const f=document.getElementById('admPlein');f.parentElement.open=true;f.elements.title.value=${JSON.stringify(title)};f.elements.kind.value=${JSON.stringify(kind)};f.dispatchEvent(new Event('change',{bubbles:true}));${region ? `f.elements.region.value=${JSON.stringify(region)};` : ''}f.requestSubmit()`);
    return A.until(`return [...document.querySelectorAll('#admPList [data-plein]')].some(c=>c.querySelector('h3').textContent.includes(${JSON.stringify(title || 'Utrecht')}))`);
  };
  check(await A.ev(`return !document.querySelector('#admPKind option[value=regio]')`),'new pleinen use topic regions instead');
  check(await seed('Utrecht', 'onderwerp'), 'beheer: Utrecht discussion seeded');
  check(await seed('Gear', 'onderwerp'), 'beheer: Gear seeded');
  check((await call(A, 'POST', '/api/admin/pleinen', { title: 'Fans', kind: 'onderwerp', audience: 'iedereen' })).status === 400, 'API: no plein for everyone (aanhang too)');
  const all = await pleinen(A), utrecht = all.find(p => p.title === 'Utrecht'), gear = all.find(p => p.title === 'Gear');
  check(utrecht?.audience === 'muzikanten' && gear?.audience === 'muzikanten' && gear.moderators[0]?.name === 'Anna', 'beheer: audiences and the chosen first moderator', all);

  // ---- the Scene's Pleinen tab; Overleg has none; old links redirect ----
  await S.send('Page.bringToFront');
  await S.go('/scene');
  await S.until(`return document.getElementById('vScene').classList.contains('active')&&!!document.getElementById('scForYou')`);
  check(JSON.stringify(await S.ev(`return [...document.querySelectorAll('#scTabs a')].filter(a=>!a.hidden).map(a=>a.textContent.trim())`)) === JSON.stringify(['Voor jou', 'Uitgebracht', 'Pleinen', 'Prikbord', 'Uitagenda', 'Gids']), 'Scene: tabs Voor jou, Luisteren, Pleinen, Prikbord, Uitagenda, Gids', await S.ev(`return document.getElementById('scTabs')?.textContent`));
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await S.size(w, h);
    await S.go('/scene');
    await S.until(`return !!document.querySelector('#vScene.active #scForYou')`);
    await S.click('#scTabs a[data-tab=pleinen]');
    check(await S.until(`return location.pathname.endsWith('/scene/pleinen')&&document.querySelectorAll('#vScene.active #plAll .plcard').length===3&&!!document.querySelector('#plAll .plcard')?.offsetWidth&&document.querySelectorAll('#scTabs a.on[data-tab=pleinen]').length===1&&!document.querySelector('#vTalk.active')`), `${w}: Scene → Pleinen stays in Scene, with the tab selected and the actual forums visible`);
  }
  await S.size(1280, 900);
  check(await S.ev(`return document.getElementById('plAll').textContent.includes('Sanne · De Wolven')`), 'overview: says who you speak as');
  await S.go('/overleg/inbox');
  check(await S.until(`const s=document.querySelector('#vTalk .tkside');return s&&!!s.querySelector('#tTopics')&&!s.querySelector('#tPleinen,[data-plein]')&&!/Pleinen/.test(s.textContent)`), 'Overleg: no Pleinen in the side list', await S.ev(`return document.querySelector('#vTalk .tkside')?.textContent.replace(/\\s+/g,' ')`));
  await S.go('/overleg/pleinen');
  check(await S.until(`return location.pathname.endsWith('/scene/pleinen')&&!!document.getElementById('plAll')`), 'old link: /overleg/pleinen opens Scene → Pleinen', await S.ev(`return location.pathname`));
  await S.go(`/overleg/plein/${gear.id}`);
  check(await S.until(`return location.pathname.endsWith('/scene/plein/${gear.id}')&&!!document.querySelector('#vScene #tConv')&&document.querySelector('#scTabs a.on')?.dataset.tab==='pleinen'`), 'old link: /overleg/plein/{id} opens the plein in the Scene, Pleinen lit', await S.ev(`return location.pathname`));
  await S.go(`/overleg/${gear.conv}`);
  check(await S.until(`return location.pathname.endsWith('/scene/plein/${gear.id}')&&!!document.querySelector('#vScene #tConv')`), "old link: the plein's conversation id opens it in the Scene", await S.ev(`return location.pathname`));

  // ---- Sanne joins Gear and posts as "Sanne · De Wolven" ----
  await S.go('/scene/pleinen');
  await S.until(`return document.querySelectorAll('#plAll .plcard').length===3`);
  check(await S.ev(`return document.querySelector('#plJoined .plcard')?.dataset.kind==='cafe'`),'the national Café is first for a new musician');
  await S.click('[data-kind=cafe] [data-pa=join]');
  check(await S.until(`return document.querySelector('#plJoined [data-kind=cafe] [data-pa=join]')?.textContent==='Dempen opheffen'`),'mute the Café without leaving');
  await S.click('[data-kind=cafe] .grow>a');
  check(await S.until(`const t=document.querySelector('#plTopics');return t&&t.textContent.includes('Huisregels')&&t.textContent.includes('Stel je voor')&&t.querySelectorAll('li').length===2`),'the Café starts with both pinned topics');
  await S.click('#plActs [data-pa=join]');
  check(await S.until(`return document.querySelector('#plActs [data-pa=join]')?.textContent==='Dempen'`),'unmute inside the Café');
  await S.go('/scene/pleinen');
  await S.click(`.plcard[data-plein="${gear.id}"] [data-pa=join]`);
  check(await S.until(`return !!document.querySelector('#plJoined .plcard[data-plein="${gear.id}"]')`), 'join: Gear under Jouw pleinen');
  await S.click(`#plJoined .plcard[data-plein="${gear.id}"] .grow>a`);
  check(await S.until(`return document.querySelector('#tConv .plhat')?.textContent.includes('Sanne · De Wolven')`), 'composer: "Je post als Sanne · De Wolven"');
  check(await S.ev(`return [...document.querySelectorAll('#plHat option')].map(o=>o.textContent).join('|').includes('De Wolven (als band)')`), 'composer: a lid may post as the band');
  check(await putPng(S, '/api/members/{me}/avatar', '#d9480f', 'face') === 200, 'Sanne has a band-member picture');
  await post(S, 'Wie heeft een goede DI-box over?');
  await K.send('Page.bringToFront');
  await K.go(`/scene/plein/${gear.id}`);
  const picRe = new RegExp(`^/api/(b/[^/]+/)?pleinen/${gear.id}/messages/\\d+/avatar\\?v=\\d+$`);
  const seen = await K.until(`const m=[...document.querySelectorAll('#tConv .cvm')].find(m=>m.textContent.includes('goede DI-box'));const i=m?.querySelector('img.av');return i&&i.complete&&i.naturalWidth>0&&{name:m.querySelector('.cvname')?.textContent,band:m.querySelector('.cvband')?.textContent,src:i.getAttribute('src')}`);
  check(seen && seen.name === 'Sanne' && seen.band === 'De Wolven' && picRe.test(seen.src), 'other band: sees Sanne · De Wolven with her picture from the plein route', seen);
  const raw = (await call(K, 'GET', `/api/convs/${gear.conv}/messages`)).j;
  const m0 = (raw?.messages ?? raw ?? []).find?.(m => (m.body || '').includes('DI-box'));
  check(m0 && picRe.test(m0.pic) && !m0.avatar && !JSON.stringify(raw).includes('/members/') && !JSON.stringify(raw).includes('"unread"'), 'API: a message-scoped picture, no member route, no counts', m0);

  // ---- als band: the band logo (Anna uploads it in Band → Profiel's route) ----
  await A.send('Page.bringToFront');
  check(await putPng(A, '/api/band/logo', '#1c7ed6', 'logo') === 200, 'De Wolven has a logo');
  await S.send('Page.bringToFront');
  await S.go(`/scene/plein/${gear.id}`);
  await S.until(`return !!document.getElementById('plHat')`);
  await S.ev(`document.getElementById('plHat').value='band'`);
  await post(S, 'De Wolven zoeken een oefenruimte');
  await K.send('Page.bringToFront');
  await K.go(`/scene/plein/${gear.id}`);
  const bp = await K.until(`const m=[...document.querySelectorAll('#tConv .cvm')].find(m=>m.textContent.includes('oefenruimte'));const i=m?.querySelector('img.av.band');return i&&i.complete&&i.naturalWidth>0&&{name:m.querySelector('.cvname')?.textContent,src:i.getAttribute('src')}`);
  check(bp && bp.name === 'De Wolven' && picRe.test(bp.src), 'other band: a post als band shows the band logo', bp);
  if (process.env.PLEIN_SHOT) await K.shot(process.env.PLEIN_SHOT); // a look at the pictures (optional)

  // ---- the overview as rows with activity (U56 #20): words, never a count;
  // the last line only for a joined plein; proposing folded; Rust in Instellingen ----
  await S.send('Page.bringToFront');
  await S.go('/scene/pleinen');
  const rows = await S.until(`const r=id=>{const c=document.querySelector('#plAll .plcard[data-plein="'+id+'"]');return c&&{act:c.querySelector('.plact')?.textContent.trim(),last:c.querySelector('.tklast')?.textContent,text:c.textContent}};const g=r(${gear.id}),u=r(${utrecht.id});return g&&u&&{g,u}`);
  check(rows && /^Vandaag actief/.test(rows.g.act) && rows.g.last === 'De Wolven: De Wolven zoeken een oefenruimte' && rows.u.act === 'Nog stil' && !/\d+ (leden|berichten|members)/.test(rows.g.text + rows.u.text), 'overview: activity in words, the last line of a joined plein, no counts', rows);
  check(await S.ev(`const d=document.getElementById('plProposeBox');return !!d&&!d.open&&!!d.querySelector('#plPropose')&&!document.getElementById('plPrefs')&&!!document.querySelector('#plRustLink a[href="/ik/instellingen#plRustH"]')`), 'overview: proposing behind Plein voorstellen, quiet hours moved to Instellingen');
  if (SHOTS) { for (const [w, h] of [[390, 844], [1440, 900]]) { await S.size(w, h); await sleep(300); await S.shot(`${SHOTS}/u60-pleinen-${w}.png`) } await S.size(1280, 900) }
  await S.click('#plRustLink a');
  check(await S.until(`return !!document.querySelector('#ikGroups [data-group=meldingen] [data-row=pleinrust]')`), 'Instellingen: Meldingen has the pleinen row');
  check(await S.ev(`return document.querySelector('[data-row=pleinrust] .srv')?.textContent.includes('Stil 23:00')`), 'Instellingen: the row says the quiet hours in words', await S.ev(`return document.querySelector('[data-row=pleinrust]')?.textContent`));
  if (await S.ev(`return document.querySelector('#sre-pleinrust').hidden`)) await S.click('[data-unfold=pleinrust]');
  await S.until(`return !document.querySelector('#sre-pleinrust').hidden`);
  await S.ev(`const c=document.querySelector('#plPrefs [name=digest]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await S.until(`return document.querySelector('[data-row=pleinrust] .srv')?.textContent.includes('weekoverzicht')&&(await (await fetch('/api/pleinen')).json()).prefs.digest===true`), 'Instellingen: switching on the weekly overview saves and shows in the row');
  if (SHOTS) { for (const [w, h] of [[390, 844], [1440, 900]]) { await S.size(w, h); await sleep(300); await S.ev(`document.querySelector('[data-row=pleinrust]').scrollIntoView({block:'center'})`); await S.shot(`${SHOTS}/u60-pleinrust-${w}.png`) } await S.size(1280, 900) }
  await S.go('/scene/pleinen');
  // M67: Deze week in je pleinen, on top of the Pleinen tab. Only her own posts so far: a quiet week, and the line says it is in her week too.
  const quiet = await S.until(`const d=document.getElementById('plWeek');return d&&{state:d.dataset.state,open:d.open,text:d.querySelector('summary').textContent,weekly:!!d.querySelector('[data-weekly="app"] a[href="/ik#week"]'),before:!!d.closest('#plAll')&&!!document.getElementById('plJoined')&&!!(d.compareDocumentPosition(document.getElementById('plJoined'))&4)}`);
  check(quiet && quiet.state === 'quiet' && !quiet.open && /Deze week in je pleinen/.test(quiet.text) && /Het is stil in je pleinen/.test(quiet.text) && quiet.weekly && quiet.before, 'Pleinen: this week in my pleinen, folded above Jouw pleinen; quiet, and also in my week', quiet);
  await S.ev(`document.getElementById('plWeek').open=true`);
  await S.click('#plWeek [data-weekly] a');
  check(await S.until(`return document.querySelector('#ovWeek')?.open&&!!document.querySelector('#ovWeekBody a[href$="#plRustH"]')`), 'Pleinen opens this week inside Ik');

  // ---- W37 (A1 4C): deleting your own message can be undone for a moment ----
  await S.send('Page.bringToFront');
  await S.go(`/scene/plein/${gear.id}`);
  await S.until(`return !!document.getElementById('plHat')`);
  await S.ev(`document.getElementById('plHat').value='me'`);
  await post(S, 'Oeps, dit hoort op een ander plein');
  const oops = await msgOf(S, 'Oeps, dit hoort');
  await S.ev(`document.querySelector('#tConv [data-c="${oops.id}"] [data-a=more]').click()`);
  await S.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].some(b=>b.textContent.includes('Verwijderen'))`);
  await S.ev(`[...document.querySelectorAll('.ctx [role=menuitem]')].find(b=>b.textContent.includes('Verwijderen')).click()`);
  if (await S.until(`return !!document.querySelector('#tConv .cvconfirm [data-a=cdelyes]')`, 800)) await S.click('#tConv .cvconfirm [data-a=cdelyes]');
  check(await S.until(`return !!document.querySelector('#toast:not([hidden]) button.undo')`, 4000), 'plein: deleting your message offers Ongedaan maken', await S.ev(`return document.getElementById('toast')?.textContent`));
  check(await S.until(`const m=document.querySelector('#tConv [data-c="${oops.id}"]');return !m||m.classList.contains('del')`), 'plein: the message leaves at once');
  if (await S.ev(`return !!document.querySelector('#toast:not([hidden]) button.undo')`)) await S.ev(`document.querySelector('#toast:not([hidden]) button.undo').click()`);
  check(await S.until(`const m=document.querySelector('#tConv [data-c="${oops.id}"]');return !!m&&!m.classList.contains('del')&&m.textContent.includes('Oeps')`), 'plein: Ongedaan maken brings it back');
  await sleep(9000);
  check(((await call(S, 'GET', `/api/convs/${gear.conv}/messages`)).j?.messages ?? []).some(m => m.id === +oops.id && !m.deleted), 'plein: after Ongedaan maken the message is still there');

  // ---- aanhang: musicians only; with the Muzikantkaart on she is one ----
  await A.send('Page.bringToFront');
  const inv = await call(A, 'POST', '/api/invites', { tier: 'aanhang' });
  await L.send('Page.bringToFront');
  await L.go(inv.j.path);
  await L.until(`return !document.querySelector('#inbName').hidden`);
  await L.type('#inbName', 'Lotte'); await L.age16(); await L.click('#inbA .pri');
  const pin = await L.until(`return document.querySelector('#inbT .plate')?.textContent`, 15000);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return [...document.querySelectorAll('#requests .grant')].some(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`, 15000);
  await A.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await L.send('Page.bringToFront');
  await L.until(`return document.getElementById('who')?.textContent.includes('Lotte')`, 15000);
  await L.go('/scene/pleinen');
  check(await L.until(`return location.pathname.endsWith('/scene')&&!!document.getElementById('scListening')`) && await L.ev(`return [...document.querySelectorAll('#scTabs a:not([hidden])')].map(a=>a.dataset.tab).join()==='luisteren,agenda'`), 'aanhang: /scene/pleinen lands on Luisteren with Uitagenda available (UX §4n)', await L.ev(`return [location.pathname, document.getElementById('scTabs')?.hidden]`));
  check((await pleinen(L)).length === 0, 'aanhang: no plein');
  check((await call(L, 'GET', `/api/convs/${gear.conv}/messages`)).status >= 400 && (await call(L, 'GET', `/api/convs/${utrecht.conv}/messages`)).status >= 400, 'aanhang: the pleinen are closed to her');
  check(await L.ev(`return (await fetch(${JSON.stringify(m0.pic.replace(/^\/api\/b\/[^/]+/, '/api'))})).status`) === 403, 'aanhang: 403 on the picture of a plein');
  check((await call(L, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Lotte', instruments: ['zang'], region: 'utrecht' })).status === 200, 'aanhang: puts her Muzikantkaart on');
  await L.go('/scene');
  check(await L.until(`return !document.getElementById('scTabs').hidden&&[...document.querySelectorAll('#scTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab).join()==='voorjou,luisteren,pleinen,prikbord,agenda,gids'`), 'aanhang with a card: a musician, so Agenda, Pleinen, Prikbord and Muzikanten', await L.ev(`return [...document.querySelectorAll('#scTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab).join()`));
  await L.click('#scTabs a[data-tab=pleinen]');
  check(await L.until(`return document.querySelectorAll('#plAll .plcard').length===3`), 'aanhang with a card: both pleinen');
  await L.go(`/scene/plein/${utrecht.id}`);
  check(await post(L, 'Leuk optreden gisteren in Tivoli!'), 'aanhang: posts in Utrecht');
  check(await L.until(`return [...document.querySelectorAll('#tConv .cvband')].some(b=>b.textContent==='Nieuw hier')`), 'a new musician gets a short-lived label on the general discussion too');
  check(await L.ev(`return !document.getElementById('plHat')`), 'aanhang: no "als band" choice');
  // A musician with no band permissions can start a topic and filter on the card's region.
  await L.size(390, 844);
  await L.go(`/scene/plein/${gear.id}`);
  await L.until(`return !!document.querySelector('#plNew')`);
  await L.click('#plNew');
  await L.type('#plStart input', 'Welke snaren voor bas?');
  await L.type('#plStart textarea', 'Ik zoek een warme klank.');
  await L.ev(`document.querySelector('#plStart [name=region]').value='utrecht'`);
  if (SHOTS) await L.shot(`${SHOTS}/topic-new-390.png`);
  await sceneAction(L, 'ask', '#plStart button');
  check(await L.until(`return location.pathname.includes('/scene/onderwerp/') && document.querySelector('#plFollow')?.getAttribute('aria-pressed')==='true' && document.querySelector('#tConv')?.textContent.includes('warme klank')`),
    'topic: opens immediately and the author follows', await L.ev(`return document.querySelector('#plStart [role=alert]')?.textContent`));
  check(await L.ev(`return [...document.querySelectorAll('#tConv .cvband')].some(b=>b.textContent==='Nieuw hier')`), 'the topic shows the same label');
  await sceneResult(L, 'ask', '#plFollow[aria-pressed=true]', '');
  await L.click('#plFollow');
  check(await L.until(`return document.querySelector('#plFollow')?.getAttribute('aria-pressed')==='false'`), 'topic: opt out');
  const other = await call(A,'POST',`/api/pleinen/${gear.id}/topics`,{title:'Oefenruimte',text:'Wie zoekt een oefenruimte?',region:'amsterdam'});
  check(other.status===201, 'topic: second region', other);
  await L.go(`/scene/plein/${gear.id}`);
  check(await L.until(`return document.querySelectorAll('#plTopics a').length===2`),'topic: both regions');
  await L.ev(`const f=document.querySelector('#plTopics select');f.value='mine';f.dispatchEvent(new Event('change'))`);
  check(await L.until(`return document.querySelectorAll('#plTopics a').length===1 && document.querySelector('#plTopics a').textContent.includes('snaren')`),'topic: only my region');
  if (SHOTS) await L.shot(`${SHOTS}/topics-390.png`);
  await L.click('#plNew');
  await L.type('#plStart input', 'snaren');
  check(await L.until(`return document.querySelector('#plSimilar a')?.textContent.includes('snaren')`),'topic: similar title while typing');
  await L.click('#plSimilar a');
  check(await L.until(`return document.querySelector('#plFollow')?.getAttribute('aria-pressed')==='false'`),'topic: same topic, opt-out remembered');
  const followed = await L.ev("return Number(location.pathname.split('/').pop())");
  check((await call(S,'PUT',`/api/topics/${followed}/follow`,{on:true})).status===200,'follow a topic independently of the author');
  await K.size(1440,900);
  await K.go(`/scene/plein/${gear.id}`);
  await K.until(`return !!document.querySelector('#plTopics a')`);
  await K.type('#plTopics input','snaren');
  await K.click('#plTopics a');
  for (const w of [390, 1440]) {
    await K.size(w, w === 390 ? 844 : 900);
    check(await K.until(`const b=document.querySelector('#tConv [data-a=reply]'),r=b?.getBoundingClientRect();
      return r && r.width>=44 && r.height>=44 && r.right<=innerWidth && r.top>=b.closest('li').querySelector('.cvbody').getBoundingClientRect().bottom`),
      `topic: a visible reply below the question, without opening the menu (${w})`);
  }
  await K.click('#tConv [data-a=reply]');
  check(await post(K, 'Probeer flatwounds.'), 'topic: reply with quote');
  check(await K.until(`return document.querySelector('.cvq')?.textContent.includes('warme klank') && document.querySelector('#plFollow')?.getAttribute('aria-pressed')==='true'`),'topic: quote visible and responder follows');
  if (SHOTS) await K.shot(`${SHOTS}/topic-reply-1440.png`);
  // Two ways into the same unread topics. A musician who keeps Oefenen
  // in the phone bar also reaches them from Overleg.
  const cafe = (await pleinen(S)).find(p=>p.kind==='cafe');
  const opening = await call(K,'POST',`/api/pleinen/${cafe.id}/topics`,{title:'Naar het park?',text:'Wie wil buiten spelen?'});
  check(opening.status===201,'start an unpinned Café topic',opening);
  const forumLink = (root,id) => `${root} a[href$="/scene/onderwerp/${id}"]`;
  const fresh = opening.j.id;
  await S.send('Page.bringToFront');
  for (const w of [390,1440]) {
    await S.size(w,w===390?844:900);
    await S.go('/overleg');
    const ask=forumLink('#talkIndex',followed), start=forumLink('#talkIndex',fresh);
    check(await S.until(`const a=document.querySelector('${ask}'),b=document.querySelector('${start}');
      return a?.textContent.includes('Nieuwe reactie')&&a.textContent.includes('Welke snaren')&&b?.textContent.includes('Café')&&
        b.textContent.includes('Nieuw onderwerp')&&!!a.querySelector('.tkixn.dot')&&!!b.querySelector('.tkixn.dot')`),
      `Inbox: a followed reply and a new Café topic have dots (${w})`);
    check(await S.ev(`return document.querySelector('#talkIndex [data-group=Pleinen]')?.textContent.trim()`) === 'Uit pleinen', `M54: Overleg's chip says Uit pleinen; Pleinen is the Scene's tab (${w})`);
    await S.click('#talkIndex [data-group=Pleinen]');
    check(await S.until(`return !!document.querySelector('${ask}')&&!!document.querySelector('${start}')&&
      !document.querySelector('#talkIndex a[href$="/scene/onderwerp/${other.j.id}"]')&&document.documentElement.scrollWidth<=innerWidth+1`),
      `Pleinen filter excludes the unrelated topic and fits (${w})`);
    if (SHOTS) await S.shot(`${SHOTS}/forum-inbox-${w}.png`);
    await S.go('/scene');
    check(await S.until(`return document.querySelector('#scForum h2')?.textContent==='Uit je pleinen'&&
      [${fresh},${followed}].every(id=>document.querySelector('#scForum a[href$="/scene/onderwerp/'+id+'"]')?.offsetHeight>=44)
      &&document.documentElement.scrollWidth<=innerWidth+1`), `Voor jou: the same two topics are touch targets (${w})`);
    if (SHOTS) await S.shot(`${SHOTS}/forum-voorjou-${w}.png`);
  }
  await S.click(forumLink('#scForum',fresh));
  check(await S.until(`return document.querySelector('#vScene #tConv')?.textContent.includes('Wie wil buiten spelen?')`),'Voor jou opens the Café topic');
  const read = id => S.until(`return !(await (await fetch('/api/pleinen')).json()).news.some(n=>n.id===${id})`);
  check(await read(fresh),'reading the Café topic clears its item');
  await S.size(390,844);
  await S.go('/overleg');
  check(await S.until(`return !!document.querySelector('${forumLink('#talkIndex',followed)}')&&!document.querySelector('${forumLink('#talkIndex',fresh)}')`),'the other topic is still unread');
  await S.click(forumLink('#talkIndex',followed));
  check(await S.until(`return location.pathname.endsWith('/scene/onderwerp/${followed}')&&document.querySelector('#vScene #tConv')?.textContent.includes('Probeer flatwounds.')`),'Inbox opens the followed reply in the Scene');
  check(await read(followed),'reading the reply clears its item');
  await S.go('/scene');
  check(await S.until(`return !!document.querySelector('#scForum[hidden]')`),'no empty forum panel when caught up');
  await S.size(1280,900);
  await K.send('Page.bringToFront');
  await K.size(1280,900);
  await L.size(1280,900);
  check((await call(L, 'PUT', '/api/me/muzikantkaart', { on: false, name: 'Lotte', instruments: ['zang'], region: 'utrecht' })).status === 200 && (await pleinen(L)).length === 0, 'aanhang: her card off again, no plein');

  // ---- a lid of Koperkapel proposes, the admin approves ----
  await K.go('/scene/pleinen');
  await K.until(`return !!document.getElementById('plPropose')`);
  await K.ev(`const f=document.getElementById('plPropose');f.elements.title.value='Drummers';f.elements.kind.value='instrument';f.elements.about.value='Stokken, vellen, oefenpads';f.requestSubmit()`);
  check(await K.until(`return document.getElementById('plMine')?.textContent.includes('wacht op de beheerder')`), 'propose: waits for the admin');
  // The proposer can still change it.
  await K.click('#plMine [data-pa=editprop]');
  await K.until(`return !!document.getElementById('plEditF')`);
  check(await K.ev(`const f=document.getElementById('plEditF');return !!f.elements.kind&&!f.querySelector('[name=aud]')&&!f.elements.closed`), 'proposal edit: kind, no audience, no open/gesloten');
  await K.ev(`const f=document.getElementById('plEditF');f.elements.about.value='Stokken, vellen, oefenpads en metronomen';f.requestSubmit()`);
  check(await K.until(`return document.getElementById('plMine')?.textContent.includes('oefenpads en metronomen')`), 'proposal edit: the new description in the waiting list');
  await A.go('/beheer');
  await A.click('#admWrap [data-tab=moderatie]');
  await A.click('[data-view=pleinen]');
  await A.until(`return [...document.querySelectorAll('#admPProps [data-plein]')].some(c=>c.textContent.includes('Drummers'))`, 15000);
  await A.ev(`[...document.querySelectorAll('#admPProps [data-plein]')].find(c=>c.textContent.includes('Drummers')).querySelector('[data-papprove]').click()`);
  check(await A.until(`return [...document.querySelectorAll('#admPList [data-plein]')].some(c=>c.textContent.includes('Drummers'))`), 'beheer: approved, Drummers is open');
  const dr = (await pleinen(K)).find(p => p.title === 'Drummers');
  check(dr?.state === 'open' && dr.moderator && dr.moderators[0]?.name === 'Kees', 'propose: Kees is the first moderator', dr);

  // ---- the moderator hides a post; the author sees why ----
  await K.go(`/scene/plein/${gear.id}`);
  await post(K, 'Koop mijn versterker, 50 euro');
  const km = await msgOf(K, 'Koop mijn versterker');
  // Sanne joined Gear: something new there is a dot on the Scene's Pleinen tab (never a number).
  await S.send('Page.bringToFront');
  await S.go('/scene/prikbord');
  check(await S.until(`const a=document.querySelector('#scTabs a[data-tab=pleinen]');return !!a?.querySelector('.udot')&&!/\\d/.test(a.textContent)`), 'news in a joined plein: a dot on the Pleinen tab', await S.ev(`return document.querySelector('#scTabs a[data-tab=pleinen]')?.outerHTML`));
  // M67: the summary names the topics that moved in Gear this week, who wrote last and one line, newest first; no numbers.
  await S.go('/scene/pleinen');
  await S.until(`return !!document.querySelector('#plWeek[data-state=news]')`);
  if (SHOTS) { await S.size(390, 844); await sleep(300); await S.shot(`${SHOTS}/m67-plweek-folded-390.png`); await S.size(1280, 900) }
  await S.ev(`document.getElementById('plWeek').open=true`);
  const wk = await S.ev(`const d=document.getElementById('plWeek'),g=[...d.querySelectorAll('h4')].find(h=>h.textContent==='${gear.title}');
    const lines=g?[...g.nextElementSibling.querySelectorAll('li')].map(li=>({href:li.querySelector('a').getAttribute('href'),title:li.querySelector('a').textContent,line:li.querySelector('.small').textContent})):[];
    return {summary:d.querySelector('summary').textContent,lines,digits:/\\d/.test(d.querySelector('summary').textContent)}`);
  check(wk && wk.summary.includes(gear.title) && wk.lines.length === 3
    && wk.lines[0].href === `/scene/plein/${gear.id}` && wk.lines[0].title === 'In het plein' && wk.lines[0].line === 'Kees · Koperkapel: Koop mijn versterker, 50 euro'
    && wk.lines[1].href === '/scene/onderwerp/' + followed && wk.lines[1].line === 'Kees · Koperkapel: Probeer flatwounds.'
    && wk.lines[2].href === '/scene/onderwerp/' + other.j.id && wk.lines[2].title === 'Oefenruimte' && /^Anna/.test(wk.lines[2].line)
    && !wk.digits, 'Pleinen: this week names each topic that moved, who wrote and one line, newest first; no count in the summary line', wk);
  if (SHOTS) { for (const theme of ['light', 'dark']) { await S.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); for (const [w, h] of [[390, 844], [1440, 900]]) { await S.size(w, h); await sleep(300); await S.ev(`document.getElementById('plWeek').scrollIntoView({block:'start'})`); await S.shot(`${SHOTS}/m67-plweek-${theme}-${w}.png`) } } await S.send('Emulation.setEmulatedMedia', { features: [] }); await S.size(1280, 900) }
  await S.click(`#plWeek a[href="/scene/onderwerp/${followed}"]`);
  check(await S.until(`return location.pathname.endsWith('/scene/onderwerp/${followed}')&&document.querySelector('#tConv')?.textContent.includes('Probeer flatwounds.')`), 'Pleinen: a line opens its topic');
  await S.go('/ik#week');
  check(await S.until(`return document.querySelector('#ovWeek')?.open&&!!document.querySelector('#ovWeekBody a[href="/scene/onderwerp/${followed}"]')`), 'the week in Ik: the same lines, linking to the topic', await S.ev(`return document.getElementById('ovWeekBody')?.innerHTML`));
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) { await S.size(w, h); await sleep(300); await S.ev(`document.getElementById('ovWeek').scrollIntoView({block:'start'})`); await S.shot(`${SHOTS}/m67-ikweek-${w}.png`) }
  if (SHOTS) await S.size(1280, 900);
  await K.send('Page.bringToFront');
  await A.go(`/scene/plein/${gear.id}`);
  check(await A.until(`return !!document.querySelector('#plActs select[data-pa=slow]')`), 'moderator: slow mode and the log in the header');
  await A.until(`return !!document.querySelector('#tConv [data-c="${km.id}"]')`);
  await A.ev(`document.querySelector('#tConv [data-c="${km.id}"] [data-a=more]').click()`);
  const items = await A.until(`const x=[...document.querySelectorAll('.ctx [role=menuitem]')].map(b=>b.textContent);return x.length&&x`);
  check(items && items.some(t => t.includes('Verbergen')) && items.some(t => t.includes('Melden')), 'moderator: Verbergen and Melden in the menu', items);
  await A.ev(`[...document.querySelectorAll('.ctx [role=menuitem]')].find(b=>b.textContent.includes('Verbergen')).click()`);
  await A.until(`return !!document.getElementById('plHide')`);
  await A.ev(`const f=document.getElementById('plHide');f.elements.reason.value='Verkoop graag in het plein Tweedehands';f.requestSubmit()`);
  check(await A.until(`const m=document.querySelector('#tConv [data-c="${km.id}"]');return m&&!m.textContent.includes('50 euro')&&m.textContent.includes('Verborgen door een moderator')`), 'moderator: the post is hidden for others');
  await K.send('Page.bringToFront');
  await K.go(`/scene/plein/${gear.id}`); // a background tab has no live stream
  check(await K.until(`const m=document.querySelector('#tConv [data-c="${km.id}"]');return m&&m.textContent.includes('Verborgen door Anna: Verkoop graag in het plein Tweedehands')&&m.textContent.includes('50 euro')`, 8000), 'author: sees the reason (and still the text)', await K.ev(`return [document.querySelector('#tConv [data-c="${km.id}"]')?.outerHTML.slice(0,600), JSON.stringify((await (await fetch('/api/convs/${gear.conv}/messages')).json()).messages.find(m=>m.id==${km.id}))]`));
  await K.click(`#tConv [data-c="${km.id}"] [data-a=appeal]`);
  await K.type('#plAppeal textarea', 'Het gaat om een leenversterker.');
  await K.click('#plAppeal .pri');
  check(await K.until(`return !document.querySelector('#plAppeal')`), 'author sends an appeal');
  await S.send('Page.bringToFront');
  await S.go(`/scene/plein/${gear.id}`);
  check(await S.until(`const m=document.querySelector('#tConv [data-c="${km.id}"]');return m&&!m.textContent.includes('50 euro')&&!m.querySelector('[data-a=appeal]')`), 'others: the text and appeal are absent');
  await S.click('#plPublicLog');
  check(await S.until(`const l=document.getElementById('plReaderLog')?.textContent;return l?.includes('Verkoop graag')&&l.includes('Anna')&&!l.includes('50 euro')&&!l.includes('leenversterker')`), 'readers see the moderation reason without snapshots or appeals');
  await A.send('Page.bringToFront');
  await A.click('#plActs [data-pa=log]');
  check(await A.until(`return document.getElementById('plLog')?.textContent.includes('Verkoop graag')`), 'log: the hide with its reason');

  const appeals = JSON.stringify((await call(A, 'GET', '/api/admin/problems')).j);
  check(appeals.includes('leenversterker') && appeals.includes(`bericht #${km.id}`) && !appeals.includes('50 euro'), 'admin receives an appeal without the message body');

  // Moderate the second topic, preserving the address and all messages.
  await A.go(`/scene/onderwerp/${other.j.id}`);
  const moderate = async (label, done) => {
    await A.click('#plTopicMenu');
    check(await A.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.textContent.trim()===${JSON.stringify(label)});b?.click();return !!b`), `topic: ${label} offered`);
    await A.until(`return !!document.querySelector('#plModerate')`);
    await A.ev(`const f=document.querySelector('#plModerate');f.elements.reason.value='Repetitieplek gevonden';if(f.elements.rename)f.elements.rename.value='Oefenruimte gezocht';if(f.elements.target)f.elements.target.value='${utrecht.id}';f.requestSubmit()`);
    check(await A.until(`return !document.querySelector('#plModerate') && (${done})`), `topic: ${label}`, await A.ev(`return document.querySelector('#plModerate [role=alert]')?.textContent`));
  };
  await moderate('Titel aanpassen', `document.querySelector('.pltitle')?.textContent==='Oefenruimte gezocht'`);
  await moderate('Vastzetten', `document.querySelector('#plTopicMenu')?.closest('.tkmain')?.textContent.includes('Vastgezet')`);
  await moderate('Op slot', `document.querySelector('#plLock')?.textContent.includes('Anna: Repetitieplek gevonden') && !!document.querySelector('#tConv .cvclosed')`);
  await moderate('Verplaatsen', `document.querySelector('#scMain header .tkback')?.getAttribute('href')==='/scene/plein/${utrecht.id}' && !!document.querySelector('#plLock') && !document.querySelector('#scMain').textContent.includes('Vastgezet')`);
  await moderate('Heropenen', `!!document.querySelector('#tConv .cvf textarea') && document.querySelector('#tConv').textContent.includes('Wie zoekt een oefenruimte?') && location.pathname.endsWith('/scene/onderwerp/${other.j.id}')`);

  // Sharing Anna's band does not make Sanne a moderator.
  await S.send('Page.bringToFront');
  await S.go(`/scene/plein/${gear.id}`);
  check(await S.until(`return !!document.getElementById('plInfo')&&!document.querySelector('#plEdit,#plActs [data-pa=mods]')`), 'a bandmate has no management rights');
  check((await call(S, 'PUT', `/api/pleinen/${gear.id}`, {title:'Te vroeg'})).status === 403, 'the server also refuses a bandmate');
  await A.send('Page.bringToFront');
  await A.go(`/scene/plein/${gear.id}`);
  await A.until(`return !!document.querySelector('#plActs [data-pa=mods]')`);
  await A.click('#plActs [data-pa=mods]');
  check(await A.until(`return [...document.querySelectorAll('#plMods .check')].some(l=>l.textContent.includes('Sanne · De Wolven'))`), 'a moderator may add a teammate');
  await A.ev(`const f=document.querySelector('#plMods');[...f.querySelectorAll('.check')].find(l=>l.textContent.includes('Sanne · De Wolven')).querySelector('input').checked=true;f.requestSubmit()`);
  check(await A.until(`return document.getElementById('plInfo')?.textContent.includes('Sanne · De Wolven')`), 'the team is listed by name');
  await S.send('Page.bringToFront');
  await S.go(`/scene/plein/${gear.id}`);
  await S.until(`return !!document.getElementById('plEdit')`);
  await S.click('#plEdit');
  const ef = await S.until(`const f=document.getElementById('plEditF');return f&&{title:f.elements.title.value,aud:!!f.querySelector('[name=aud]'),kind:!!f.elements.kind,closed:!!f.elements.closed}`);
  check(ef && ef.title === 'Gear' && !ef.aud && !ef.kind && !ef.closed, 'manager edit: only the title and the description', ef);
  await S.ev(`const f=document.getElementById('plEditF');f.elements.title.value='Gear en pedalen';f.elements.about.value='Versterkers, pedalen, DI-boxen: vraag en deel'`);
  if (process.env.SHOT_DIR) await S.shot(`${process.env.SHOT_DIR}/plein-edit.png`);
  // A fresh tab for Kees: the one in view (live needs a visible tab; older background tabs stay hidden in headless).
  const K2 = await K.newTab();
  await K2.go(`/scene/plein/${gear.id}`);
  await K2.until(`return document.querySelector('#vScene h2.tkh')?.textContent==='Gear'`);
  check(await K2.ev(`return !document.getElementById('plEdit')`), 'non-manager: no Bewerken button');
  await K2.until(`return !document.hidden`, 3000);
  await sleep(400); // the live stream is up
  await S.ev(`document.getElementById('plEditF').requestSubmit()`);
  check(await K2.until(`return document.querySelector('#vScene h2.tkh')?.textContent==='Gear en pedalen'&&document.getElementById('plInfo').textContent.includes('DI-boxen: vraag en deel')`, 8000), 'live: Kees sees the new title and description without reloading', await K2.ev(`return [document.querySelector('#vScene h2.tkh')?.textContent, document.getElementById('plInfo')?.textContent, document.hidden, location.pathname, (await (await fetch('/api/pleinen')).json()).pleinen.map(p=>p.title).join('|')]`));
  check((await call(K, 'PUT', `/api/pleinen/${gear.id}`, { title: 'Gekaapt' })).status === 403, 'non-manager: the API refuses too');
  await K2.closeTab();
  await S.send('Page.bringToFront');
  check(await S.until(`return document.querySelector('#vScene h2.tkh')?.textContent==='Gear en pedalen'`), 'manager: the header shows the new title');
  await A.send('Page.bringToFront');
  await A.go(`/scene/plein/${gear.id}`);
  await A.click('#plActs [data-pa=log]');
  check(await A.until(`return document.getElementById('plLog')?.textContent.includes('titel gewijzigd van “Gear” naar “Gear en pedalen”')`), 'log: the rename, from and to');
  // The admin: Bewerken on a plein card in /beheer.
  await A.go('/beheer');
  await A.click('#admWrap [data-tab=moderatie]');
  await A.click('[data-view=pleinen]');
  await A.until(`return !!document.querySelector('#admPList [data-plein="${utrecht.id}"] [data-pedit-open]')`, 15000);
  await A.click(`#admPList [data-plein="${utrecht.id}"] [data-pedit-open]`);
  await A.ev(`const f=document.querySelector('#admPList [data-plein="${utrecht.id}"] [data-pedit]');f.elements.about.value='Alles over spelen in Utrecht';f.requestSubmit()`);
  check(await A.until(`return document.querySelector('#admPList [data-plein="${utrecht.id}"]')?.textContent.includes('Alles over spelen in Utrecht')`), 'beheer: Bewerken changes the description');

  // ---- phone ----
  await S.send('Page.bringToFront');
  await S.size(390, 800);
  await S.go(`/scene/plein/${gear.id}`);
  const ph = await S.until(`const f=document.querySelector('#tConv .cvf');return f&&{wide:document.scrollingElement.scrollWidth<=innerWidth+1,form:f.getBoundingClientRect().right<=innerWidth+1,hat:document.querySelector('.plhat').getBoundingClientRect().right<=innerWidth+1,head:document.getElementById('plActs').getBoundingClientRect().right<=innerWidth+1}`);
  check(ph && ph.wide && ph.form && ph.hat && ph.head, 'phone: a plein fits', ph);
  await S.go('/scene/pleinen');
  const po = await S.until(`const c=document.querySelectorAll('#plAll .plcard');return c.length&&{wide:document.scrollingElement.scrollWidth<=innerWidth+1,cards:[...c].every(x=>x.getBoundingClientRect().right<=innerWidth+1)}`);
  check(po && po.wide && po.cards, 'phone: the overview fits', po);

  // A band going to rest no longer dismisses a moderator.
  await S.go(`/scene/plein/${dr.id}`);
  check(await post(S, 'Welke stokken gebruiken jullie?'), 'a future moderator participates first');
  check(await S.ev(`return !document.querySelector('#plHandover')`), 'contributing alone grants no rights');
  await S.size(1280, 900);
  await K.send('Page.bringToFront');
  const rv = await call(K, 'POST', '/api/rust/vote');
  check(rv.status === 200 && rv.j?.changed, 'rusten: Koperkapel rests', rv);
  await S.go(`/scene/plein/${dr.id}`);
  check(await S.until(`return document.getElementById('plInfo')?.textContent.includes('moderatie: Kees') && !document.getElementById('plInfo')?.textContent.includes('Geen moderator')`), 'Kees continues to moderate independently of his band');
  check(await post(S, 'Nog iemand met een oefenpad?'), 'members can still post');
  check((await call(K, 'POST', '/api/rust/wake')).j?.changed, 'wekken: Koperkapel is awake');
  await K.go(`/scene/plein/${dr.id}`);
  await K.until(`return !!document.querySelector('#plHandover')`);
  check((await K.text('#plHandover')).includes('Plein overdragen'), 'handing over the forum names the object');
  await K.click('#plHandover');
  const hv = await K.until(`const f=document.getElementById('plHandF');return f&&[...f.querySelectorAll('.check')].map(c=>c.textContent.trim())`);
  check(hv && hv.length === 1 && hv[0] === 'Sanne · De Wolven', 'hand-over: who wrote here, from another band', hv);
  await K.ev(`document.getElementById('plHandF').requestSubmit()`);
  check(await K.until(`return document.getElementById('plState')?.textContent.includes('Plein overdragen aan Sanne · De Wolven')`), 'hand-over: offered, waiting for an answer');
  // Sanne gets the offer and takes it on.
  await S.send('Page.bringToFront');
  await S.go('/scene/pleinen');
  await S.until(`const b=document.getElementById('noticeBtn');return b&&!b.hidden&&!!b.querySelector('.nb')`, 15000);
  await S.click('#noticeBtn');
  check(await S.until(`return [...document.querySelectorAll('#inspB .ntl li')].some(l=>l.textContent.includes('Kees · Koperkapel')&&l.textContent.includes('Drummers')&&l.textContent.includes('Neem je het aan'))`), 'Sanne: the offer in the bell');
  await S.ev(`[...document.querySelectorAll('#inspB .ntl li button')].find(b=>b.textContent.includes('Neem je het aan')).click()`);
  check(await S.until(`return !!document.querySelector('#plState [data-pa=accept]')`), 'Sanne: the plein asks her to take it on');
  if (SHOTS) { await S.size(390, 800); await S.shot(`${SHOTS}/plein-offer-390.png`); await S.size(1280, 900) }
  check(await S.ev(`const s=document.getElementById('plState');return s.getBoundingClientRect().right<=innerWidth+1&&document.scrollingElement.scrollWidth<=innerWidth+1`), 'the offer box fits');
  await S.click('#plState [data-pa=accept]');
  const tk = await S.until(`const i=document.getElementById('plInfo')?.textContent||'';return i.includes('moderatie: Sanne · De Wolven')&&document.getElementById('plState').hidden&&i`);
  check(tk, 'accepted: Sanne moderates, the state is gone', await S.ev(`return [document.getElementById('plInfo')?.textContent, document.getElementById('plState')?.outerHTML.slice(0,300)]`));
  check(await S.until(`return !!document.querySelector('#plActs select[data-pa=slow]')`), 'Sanne: moderator tools in the header');
  // Reassignment is to a specific person.
  await A.send('Page.bringToFront');
  await A.go('/beheer?tab=moderatie&view=pleinen');
  await A.until(`return !!document.querySelector('#admPList [data-plein="${dr.id}"] [data-passign]')`, 15000);
  await A.ev(`const f=document.querySelector('#admPList [data-plein="${dr.id}"] [data-passign]');const o=[...f.elements.moderator.options].find(o=>o.textContent==='Kees · Koperkapel');f.elements.moderator.value=o.value;f.requestSubmit()`);
  check(await A.until(`return document.querySelector('#admPList [data-plein="${dr.id}"]')?.textContent.includes('Moderatie: Kees · Koperkapel')`), 'beheer: Toewijzen gives Drummers to Kees');
  const back = (await pleinen(K)).find(p => p.id === dr.id);
  check(back && !back.orphan && back.moderator && back.moderators[0]?.name === 'Kees', 'assigned: Kees moderates again', back);

  // ---- K13: a gig card follows the uitagenda's rules (store.PromoGig): only a bevestigd gig,
  // the band's region and never the planner place, "Gaat niet door" once geschrapt ----
  await A.send('Page.bringToFront');
  check((await call(A, 'PUT', '/api/band/page', { region: 'utrecht' })).status === 200, 'promo: De Wolven are from Utrecht e.o.');
  await S.send('Page.bringToFront');
  await S.size(1280, 900);
  const gig = (await call(S, 'POST', '/api/planner/events', { day: '2027-06-12', part: 'avond', kind: 'optreden', state: 'voorstel', start: '21:00', place: 'Achterom 7, zolder' })).j;
  const gigState = async state => { const cur = (await call(S, 'GET', `/api/planner/events/${gig.id}`)).j; return (await call(S, 'PUT', `/api/planner/events/${gig.id}/state`, { state, rev: cur.rev })).status };
  await S.go(`/scene/plein/${utrecht.id}`);
  const shareOpts = async () => {
    await S.until(`return !!document.querySelector('#tConv [data-a=share]')`);
    await S.click('#tConv [data-a=share]');
    return S.until(`const l=document.querySelector('.cvshare .shlist');return l&&[...l.querySelectorAll('.shopt')].map(o=>o.textContent.replace(/\\s+/g,' ').trim())`);
  };
  const gigOpt = o => /^Optreden .*\(promo\)/.test(o);
  let so = await shareOpts();
  check(so && !so.some(gigOpt), 'promo: a voorstel is not offered in the plein', so);
  await S.ev(`document.querySelector('.cvshare .cvpopclose')?.click()`);
  check(await gigState('optie') === 200, 'promo: the gig is an optie');
  so = await shareOpts();
  check(so && !so.some(gigOpt), 'promo: an optie is not offered either', so);
  await S.ev(`document.querySelector('.cvshare .cvpopclose')?.click()`);
  check(await gigState('bevestigd') === 200, 'promo: the gig is bevestigd');
  // Only an Openbaar gig (band leader, 20 Dec 2026, J38): a bevestigd gig that is not
  // Openbaar is listed but off, with one line why and the way to make it Openbaar.
  so = await shareOpts();
  const offRow = await S.ev(`const r=[...document.querySelectorAll('.cvshare .shopt.shoff')].find(o=>/^Optreden .*\\(promo\\)/.test(o.textContent.trim()));return r&&{text:r.textContent.replace(/\\s+/g,' '),button:r.tagName==='BUTTON',link:r.querySelector('a[data-openbaar]')?.getAttribute('href')}`);
  check(offRow && !offRow.button && /Alleen openbare optredens/.test(offRow.text) && offRow.link === `/scene/${gig.id}?aankondigen=1`, 'promo: a gig that is not Openbaar is shown off, with why and "Openbaar maken"', offRow);
  check(!(await S.ev(`return [...document.querySelectorAll('.cvshare button.shopt')].some(o=>/^Optreden/.test(o.textContent.trim()))`)), 'promo: it cannot be picked');
  const refused = await call(S, 'POST', `/api/convs/${utrecht.conv}/messages`, { text: 'x', card: { kind: 'event', id: gig.id } });
  check(refused.status === 400, 'promo: the server refuses a gig that is not Openbaar', refused);
  // The disabled card opens the same audience sheet as the planner.
  await S.ev(`document.querySelector('.cvshare a[data-openbaar]').click()`);
  check(await S.until(`return location.pathname.endsWith('/scene/${gig.id}')&&!!document.querySelector('#gigAnnounce')`), 'promo: Openbaar maken opens the gig audience sheet');
  await S.ev(`const f=document.querySelector('#gigAnnounce');f.querySelector('[name=audience][value=public]').click();f.elements.promo.click();f.elements.plein.value='${utrecht.id}';f.elements.region.value='utrecht';f.elements.blurb.value='Komen jullie 12 juni?';`);
  check(await S.ev(`const f=document.querySelector('#gigAnnounce');return f.elements.audience.value==='public'&&f.elements.promo.checked`),'promo: public and Scene are explicit before saving');
  if (SHOTS) { for(const w of [390,1440]) { await S.size(w,w===390?844:900);await sleep(250);await S.shot(`${SHOTS}/gig-announce-${w}.png`) } await S.size(1280,900) }
  await sceneAction(S, 'announce', '#gigAnnounce button.pri');
  check(await S.until(`return !document.querySelector('#gigAnnounce')&&document.querySelector('#gigAudience')?.textContent.includes('openbaar')`), 'promo: one save updates the audience line',await S.ev(`return document.querySelector('#gigAnnounce [role=alert]')?.textContent`));
  await sceneResult(S, 'announce', '#gigAudience', 'openbaar');
  await S.go(`/scene/plein/${utrecht.id}`);
  so = await shareOpts();
  const opt = so && so.find(gigOpt);
  check(opt && !opt.includes('Achterom') && opt.includes('Laten weten'), 'promo: public gigs link back to the same sheet without the planner place', so);
  await S.ev(`document.querySelector('.cvshare .cvpopclose')?.click()`);
  await K.send('Page.bringToFront');
  await K.go(`/scene/plein/${utrecht.id}`);
  const gc = () => K.until(`const m=[...document.querySelectorAll('#tConv .cvm')].find(m=>m.textContent.includes('Komen jullie 12 juni'));const c=m?.querySelector('.cvcard.k-event');return c&&{text:c.textContent.replace(/\\s+/g,' '),off:c.classList.contains('off'),gone:c.classList.contains('gone')}`);
  let card = await gc();
  check(card && card.text.includes('promo') && card.text.includes('Utrecht e.o.') && card.text.includes('21:00') && !card.text.includes('Achterom') && !card.off, 'other band: the gig card shows day, time and region, never the address', card);
  const rawConv = JSON.stringify((await call(K, 'GET', `/api/convs/${utrecht.conv}`)).j);
  check(!rawConv.includes('Achterom'), 'API: the planner place never reaches another band');
  check(await gigState('geschrapt') === 200, 'promo: the gig is geschrapt');
  await K.go(`/scene/plein/${utrecht.id}`);
  card = await K.until(`const m=[...document.querySelectorAll('#tConv .cvm')].find(m=>m.textContent.includes('Komen jullie 12 juni'));const c=m?.querySelector('.cvcard.k-event.off');return c&&{text:c.textContent.replace(/\\s+/g,' ')}`);
  check(card && card.text.includes('Gaat niet door') && card.text.includes('Utrecht e.o.'), 'other band: a geschrapt gig says "Gaat niet door"', card);
  if (SHOTS) { for (const w of [390, 1440]) { await K.size(w, w === 390 ? 844 : 900); await sleep(300); await K.ev(`[...document.querySelectorAll('#tConv .cvcard.k-event')].pop()?.scrollIntoView({block:'center'})`); await K.shot(`${SHOTS}/k13-plein-gig-off-${w}.png`) } await K.size(1280, 900) }
  check(await gigState('voorstel') === 200, 'promo: the gig is a voorstel again');
  await K.go(`/scene/plein/${utrecht.id}`);
  card = await K.until(`const m=[...document.querySelectorAll('#tConv .cvm')].find(m=>m.textContent.includes('Komen jullie 12 juni'));const c=m?.querySelector('.cvcard.k-event');return c&&{gone:c.classList.contains('gone'),text:c.textContent.replace(/\\s+/g,' ')}`);
  check(card && card.gone && !card.text.includes('juni'), 'other band: no longer bevestigd, the card is gone', card);
  // The musician card supplies a name for a moderator without a band.
  await L.send('Page.bringToFront');
  cli('trust', '-account', String((await call(L, 'GET', '/api/me')).j.account), '-lift-probation');
  await L.send('Page.navigate', {url: BASE + '/healthz'});
  await L.until(`return location.pathname==='/healthz' && document.readyState==='complete'`);
  check((await call(L,'POST','/api/band/leave')).status<300, 'Lotte leaves her only band');
  check((await call(L,'GET','/api/me')).j?.tier==='geen', 'no band');
  check((await call(L,'PUT','/api/me/muzikantkaart',{on:true,name:'Lotte',instruments:['zang'],region:'utrecht'})).status===200,'sets up a musician card');
  await L.go('/scene/pleinen');
  await L.until(`return !!document.querySelector('#plProposeBox summary')`);
  await L.click('#plProposeBox summary');
  await L.type('#plPropose input[name=title]', 'Samen zingen');
  await L.click('#plPropose button.pri');
  check(await L.until(`return document.getElementById('plMine')?.textContent.includes('Samen zingen')`), 'a musician with no band can propose a plein');
  await A.go('/beheer?tab=moderatie&view=pleinen');
  check(await A.until(`return [...document.querySelectorAll('#admPProps [data-plein]')].some(c=>c.textContent.includes('Samen zingen')&&c.textContent.includes('Eerste moderator: Lotte'))`), 'the admin sees the musician as first moderator');
  await A.ev(`[...document.querySelectorAll('#admPProps [data-plein]')].find(c=>c.textContent.includes('Samen zingen')).querySelector('[data-papprove]').click()`);
  check(await A.until(`return [...document.querySelectorAll('#admPList [data-plein]')].some(c=>c.textContent.includes('Samen zingen'))`), 'approved');
  const singing = (await pleinen(L)).find(p=>p.title==='Samen zingen');
  check(singing?.manager && singing.moderators[0]?.name==='Lotte' && !singing.moderators[0].band, 'the proposer manages the new plein in her own name', singing);

  // ---- the starter set, later on: what is still missing opens in one tap, once ----
  await A.send('Page.bringToFront');
  await A.go('/beheer?tab=moderatie&view=pleinen');
  check(await A.until(`const s=document.getElementById('admStarter');return !!s&&!s.open`), 'starter set: folded once pleinen exist');
  await A.ev(`document.getElementById('admStarter').open=true`);
  await A.click('#admStarterForm button');
  check(await A.until(`return !document.getElementById('admStarter')&&[...document.querySelectorAll('#admPList [data-plein] h3')].some(h=>h.textContent.includes('Gitaar'))`), 'starter set: made in one tap, then the card is gone');
  const made = await pleinen(A);
  const named = t => made.filter(p => p.title === t);
  check(named('Gitaar').length === 1 && named('Gitaar')[0].kind === 'instrument' && named('Toetsen').length === 1 && named("Oefenruimtes en studio's")[0]?.kind === 'onderwerp' && named('Opnemen en mixen').length === 1 && named('Gitaar')[0].moderators[0]?.name === 'Anna', 'starter set: instruments and topics, Anna first moderator', made.map(p => p.title + ':' + p.kind));
  check((await call(A, 'POST', '/api/admin/pleinen/starter', { moderator: named('Gitaar')[0].moderators[0].id, pleinen: [{ title: 'gitaar', kind: 'instrument' }] })).j?.made?.length === 0, 'starter set: a second tap makes no duplicate');
  await S.send('Page.bringToFront');
  await S.go('/scene/pleinen');
  check(await S.until(`return !document.getElementById('plFirst')&&[...document.querySelectorAll('#plAll h4.plkind')].some(h=>h.textContent==='Instrumenten')&&document.getElementById('plAll').textContent.includes('Gitaar')`), 'starter set: musicians see the instrument pleinen, and no first-day block');
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 900); await A.go('/beheer?tab=moderatie&view=pleinen'); await A.until(`return !!document.getElementById('admPList')`); await A.shot(`${SHOTS}/pleinen-starter-done-${w}.png`) }
  // ---- Moderation a place can delegate (E63): a report about Drummers reaches Kees, its
  // moderator, not beheer's count; the guide is pinned on top; never who reported ----
  await S.send('Page.bringToFront');
  await S.size(1280, 900);
  await S.go(`/scene/plein/${dr.id}`);
  await post(S, 'Volg mijn kanaal voor gratis volgers');
  const spamMsg = await msgOf(S, 'gratis volgers');
  await L.send('Page.bringToFront');
  await L.go(`/scene/plein/${dr.id}`);
  await L.until(`return !!document.querySelector('#tConv [data-c="${spamMsg.id}"]')`);
  await L.ev(`document.querySelector('#tConv [data-c="${spamMsg.id}"] [data-a=more]').click()`);
  await L.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].some(b=>b.textContent.includes('Melden'))`);
  await L.ev(`[...document.querySelectorAll('.ctx [role=menuitem]')].find(b=>b.textContent.includes('Melden')).click()`);
  check(await L.until(`return document.querySelector('#reportDlg form > p.small')?.textContent.includes('moderatoren van dit plein')`), 'Melden in a plein: the dialog says its moderators get it, and beheer');
  await L.ev(`document.querySelector('#reportDlg [name=cat][value=spam]').checked=true;document.querySelector('#reportDlg textarea').value='Steeds dezelfde reclame'`);
  await L.ev(`document.getElementById('reportSend').click()`);
  check(await L.until(`return /moderatoren van dit plein kijken ernaar/.test(document.getElementById('toast')?.textContent??'')`), 'Melden in a plein: the toast says the moderators look at it');
  // Kees's bell: the report waits for him; it opens the plein's Meldingen.
  await K.send('Page.bringToFront');
  await K.go('/scene/pleinen');
  await K.until(`return !document.getElementById('noticeBtn')?.hidden`);
  await K.click('#noticeBtn');
  check(await K.until(`return [...document.querySelectorAll('#insp .ntl [data-n]')].some(b=>b.textContent.includes('Er is iets gemeld in Drummers'))`, 15000), 'moderator: the bell says a report waits in Drummers', await K.ev(`return document.querySelector('#insp .ntl')?.textContent.slice(0,400)`));
  await K.ev(`[...document.querySelectorAll('#insp .ntl [data-n]')].find(b=>b.textContent.includes('Er is iets gemeld in Drummers')).click()`);
  const panel = await K.until(`const r=document.getElementById('plReports'),g=document.querySelector('#insp [data-mod-guide]');return location.pathname.endsWith('/scene/plein/${dr.id}')&&r&&g&&r.querySelector('[data-plrep]')&&{guideFirst:g.compareDocumentPosition(r)===Node.DOCUMENT_POSITION_FOLLOWING,guide:g.textContent,text:document.getElementById('insp').textContent,count:document.querySelector('#plReportsBtn .plcount')?.textContent}`, 15000);
  check(panel && panel.guideFirst && /Zo modereer je/.test(panel.guide) && /nooit wie er meldde/.test(panel.guide) && /bezwaar/.test(panel.guide) && /jonger dan 16/.test(panel.guide), 'moderator: the bell opens Meldingen with the short guide pinned on top', panel);
  check(panel && /Over Sanne · De Wolven/.test(panel.text) && /gratis volgers/.test(panel.text) && /Steeds dezelfde reclame/.test(panel.text) && !/Lotte/.test(panel.text) && panel.count === '1', 'moderator: the report with what was sent along, never who reported; the button counts 1', panel);
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) { await K.size(w, h); await sleep(400); await K.shot(`${SHOTS}/e63-meldingen-${w}.png`) }
  await K.size(1280, 900);
  check((await call(K, 'GET', `/api/pleinen/${gear.id}/reports`)).status === 403, "moderator: another plein's reports stay closed");
  check(!JSON.stringify((await call(K, 'GET', `/api/pleinen/${dr.id}/reports`)).j).includes('Lotte'), 'API: the moderator never gets the reporter');
  await K.ev(`document.querySelector('#plReports [data-plrep] [data-rep-act=hide]').click()`);
  check(await K.until(`return /Geef een reden/.test(document.querySelector('#plReports [data-plrep] [role=alert]')?.textContent??'')`), 'moderator: hiding asks a reason for the writer');
  await K.ev(`const i=document.querySelector('#plReports [data-plrep] [data-why]');i.value='Geen reclame voor volgers';document.querySelector('#plReports [data-plrep] [data-rep-act=hide]').click()`);
  check(await K.until(`return !!document.querySelector('#plReports .pldone [data-plrep][data-state=actioned]')&&!!document.querySelector('#plReports [data-reports-empty]')&&!document.querySelector('#plReportsBtn .plcount')`), 'moderator: handled, under Afgehandeld, the count gone');
  await K.click('#plActs [data-pa=log]');
  check(await K.until(`return /melding: verborgen/.test(document.getElementById('plLog')?.textContent??'')`), "moderator: the answer is in the plein's log");
  await S.send('Page.bringToFront');
  await S.go(`/scene/plein/${dr.id}`);
  check(await S.until(`const m=document.querySelector('#tConv [data-c="${spamMsg.id}"]');return m&&m.textContent.includes('Verborgen door Kees: Geen reclame voor volgers')&&!!m.querySelector('[data-a=appeal]')`, 8000), 'author: sees the reason and may object, as with any hide');
  // Beheer keeps seeing it, labelled with the plein; the moderators answered it.
  await A.send('Page.bringToFront');
  await A.go('/beheer?tab=moderatie&view=meldingen&category=all');
  check(await A.until(`return [...document.querySelectorAll('#admReports [data-report-card]')].some(c=>c.textContent.includes('Drummers · de moderatoren handelen dit af')&&c.textContent.includes('Kees · moderator'))`, 15000), 'beheer: the report with its plein and who handled it', await A.ev(`return document.getElementById('admReports')?.textContent.slice(0,500)`));
  // The Café: the admin chooses its moderators (here Kees); he moderates, he does not manage it.
  await A.go('/beheer?tab=moderatie&view=pleinen');
  check(await A.until(`const c=document.querySelector('[data-cafe] [data-cafe-mods]');return c&&/Nog niemand/.test(c.textContent)`), 'beheer: the Café card has its moderators, none yet');
  await A.ev(`const f=document.querySelector('[data-cafe-mods]'),o=[...f.elements.add.options].find(o=>o.textContent==='Kees · Koperkapel');f.elements.add.value=o.value;f.requestSubmit()`);
  check(await A.until(`return [...document.querySelectorAll('[data-cafe-mods] [name=m]:checked')].some(i=>i.closest('label').textContent.includes('Kees'))`), 'beheer: Kees moderates the Café');
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) { await A.size(w, h); await sleep(300); await A.until(`const c=document.querySelector('[data-cafe]');if(!c)return false;c.scrollIntoView({block:'start'});return true`); await A.shot(`${SHOTS}/e63-cafe-beheer-${w}.png`) }
  await A.size(1280, 900);
  await K.send('Page.bringToFront');
  await K.go(`/scene/plein/${cafe.id}`);
  check(await K.until(`return !!document.getElementById('plReportsBtn')&&!!document.querySelector('#plActs select[data-pa=slow]')&&!document.querySelector('#plActs [data-pa=mods]')&&!document.getElementById('plEdit')&&/beheer en Kees · Koperkapel/.test(document.getElementById('plInfo')?.textContent??'')`), 'Café moderator: Meldingen, slow mode and the log; no Moderatoren or Bewerken; the info line names beheer and Kees', await K.ev(`return document.getElementById('plInfo')?.textContent`));
  await A.send('Page.bringToFront');
  await A.ev(`const f=document.querySelector('[data-cafe-mods]');f.querySelectorAll('[name=m]').forEach(i=>i.checked=false);f.requestSubmit()`);
  check(await A.until(`return /Nog niemand/.test(document.querySelector('[data-cafe-mods]')?.textContent??'')`), 'beheer: the Café back to beheer only (none is allowed)');
  check((await call(K, 'GET', `/api/pleinen/${cafe.id}/reports`)).status === 403, 'a former Café moderator no longer sees its reports');

  // The host plays bass. Their own jam can still have an open bass spot,
  // but it must not look like a recommendation to join their own evening.
  await S.send('Page.bringToFront');
  check((await call(S,'PUT','/api/me/muzikantkaart',{on:true,name:'Sanne',instruments:['bas'],region:'utrecht'})).status===200,'bass player in Utrecht');
  const today=(await call(S,'GET','/api/scene/voorjou')).j.today;
  const monday=new Date(today);
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const dateAt=i=>new Date(+monday+i*86400000).toISOString().slice(0,10);
  const evening=async (day,part,kind)=>{
    const event=await call(S,'POST','/api/planner/events',{day,part,state:'bevestigd',kind:kind==='gig'?'optreden':'repetitie'});
    check(event.status===201,'schedule '+kind+' on '+day);
    const exposed=await call(S,'PUT','/api/scene/events/'+event.j.id,{visibility:'hub',kind,region:'utrecht',...(kind==='jam'?{instruments:{bas:1}}:{})});
    check(exposed.status===200,'share '+kind+' in the scene');
    return event.j.id;
  };
  const show=await evening(today,'middag','gig'), jam=await evening(today,'avond','jam'), next=await evening(dateAt(7),'avond','gig');
  for(const w of [390,1440]){
    await S.size(w,w===390?844:900);
    await S.go('/scene');
    await S.until(`return !!document.querySelector('.scene-score time')`);
    const score=await S.ev(`const s=document.querySelector('.scene-score'),bars=s.querySelectorAll('.scene-measure');
      const own=(bar,id)=>{const a=bars[bar].querySelector('a[href="/scene/'+id+'"]');return a?.querySelector('ellipse')?.getAttribute('fill')==='var(--st-ink)'&&!a.hasAttribute('data-spot')&&!a.querySelector('circle')&&!a.getAttribute('aria-label').includes('plek voor')};
      return {first:bars[0].querySelector('time').dateTime,second:bars[1].querySelector('time').dateTime,
        show:own(0,${show}),jam:own(0,${jam}),next:own(1,${next}),legend:s.innerText.includes('open podium'),
        visible:s.getBoundingClientRect().top>=0&&s.getBoundingClientRect().bottom<=innerHeight&&s.scrollWidth<=s.clientWidth+1}`);
    check(score.first===dateAt(0)&&score.second===dateAt(7),w+' calendar weeks begin on the correct Mondays',score);
    check(score.show&&score.jam&&score.next,w+' own gigs and jam in ink, no open spot invitation to the host',score);
    check(score.visible&&score.legend,w+' scene score and open stage legend in the first viewport',score);
    if(SHOTS)await S.shot(`${SHOTS}/scene-week-${w}.png`);
  }
} catch (e) { finish(e) }
finish();
