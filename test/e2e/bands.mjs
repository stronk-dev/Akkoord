// Browser test of one person in several bands (docs/BANDS.md) and of signing
// in on another device by code (§15):
// - join a second band while signed in (same login, band chip, Alt+n);
// - two bands in two tabs of one browser: lists, service-worker buckets and
//   drafts stay per band; removed from a band, its cache goes (wipe on leave);
// - copying a song to another band of yours (rights notice once, origin);
// - linking two accounts of one person (koppelcode): the folded account's
//   card and address come along, and the other device sees the notice;
// - log in by typing a code (both directions), a wrong code, an expired code,
//   and the rate limit (last: it blocks this IP for the rest of the minute).
// usage: node test/e2e/bands.mjs <baseURL> <inviteBand1> <inviteBand2> <directBand2> <inviteBand1b> <db>   (see run.sh)
import { songAction, sources } from './song-actions.mjs';
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { WIDTHS, THEMES, key, theme, menuState, checkMenu, checkKeys, checkDismiss, checkModal } from './menus.mjs';
const [BASE, INV1, INV2, DIRECT2, INV1B, DB] = process.argv.slice(2);
const page = opts => newPage(BASE, opts);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = p => p.ev(`return location.pathname`);
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' });

// S90 review shots: 390 and 1440, light and dark, only with E2E_SHOTS.
const s90shots = async (P, name, sel) => {
  if (!process.env.E2E_SHOTS) return;
  for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
    await P.size(w, w === 390 ? 844 : 1000);
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await P.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
    await new Promise(r => setTimeout(r, 400));
    await P.shot(`${process.env.E2E_SHOTS}/s90-${name}-${w}-${theme}.png`);
  }
  await P.send('Emulation.setEmulatedMedia', { features: [] });
  await P.send('Emulation.clearDeviceMetricsOverride');
};
try {
  // ---------- join a second band while signed in ----------
  const A = await page();
  await A.join(INV1, 'Anna');
  check(/^\/b\/wolven\//.test(await A.until(`return location.pathname.startsWith('/b/wolven/')&&location.pathname`)), 'join: lands under /b/wolven/', await path(A));
  check(await A.until(`return document.querySelector('#bandBtn .bn')?.textContent==='Wolven'`), 'band chip shows the band');
  const me1 = (await call(A, 'GET', '/api/me')).j;
  await A.go(INV2.replace(BASE, ''));
  check(await A.until(`return document.getElementById('inbT').textContent.includes('Meedoen als')&&document.getElementById('inbT').textContent.includes('Wolven')`), 'signed-in invite: asks to join as yourself, keeps your band', await A.text('#inbT'));
  check(await A.ev(`return document.getElementById('inbName').value`) === 'Anna', 'signed-in invite: name prefilled');
  await A.age16(); await A.click('#inbA .pri');
  check(await A.until(`return location.pathname.startsWith('/b/koperkapel/')&&document.querySelector('#bandBtn .bn')?.textContent==='Koperkapel'`), 'join: in the new band, chip follows', await path(A));
  const me2 = (await call(A, 'GET', '/api/me')).j;
  check(me2.account === me1.account && me2.bands.length === 2 && me2.id !== me1.id, 'join: same account, a member in each band', me2);
  check((await call(A, 'GET', '/api/account')).j.devices.length === 1, 'join: still one device (no second login)');
  // The band menu lists both; Alt+1 switches.
  await A.click('#bandBtn');
  check(await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(b=>b.textContent).join('|').includes('Wolven')`), 'band menu lists my bands');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.querySelector('.pop.ctx')?.remove()`);
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{code:'Digit1',key:'1',altKey:true,bubbles:true}))`);
  check(await A.until(`return location.pathname.startsWith('/b/wolven/')&&document.body.dataset.ready==='1'`, 8000), 'Alt+1: switches to the first band');

  const altFirst = () => A.ev(`dispatchEvent(new KeyboardEvent('keydown',{code:'Digit1',key:'1',altKey:true,bubbles:true}))`);
  const inMonth = (slug, name) => A.until(`return document.body.dataset.ready==='1'&&location.pathname==='/b/${slug}/planner/2028-02'&&document.querySelector('#bandBtn .bn')?.textContent==='${name}'&&!!document.querySelector('#vPlan.active #plGrid .pday[data-day="2028-02-15"]')?.offsetWidth`, 10000);
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 920);
    await A.go('/b/wolven/planner/2028-02');
    check(await inMonth('wolven', 'Wolven'), `${w}: start in February in the first band`);
    await A.click('#bandBtn');
    await A.until(`return !!document.querySelector('.pop.ctx')`);
    await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Koperkapel')).click()`);
    check(await inMonth('koperkapel', 'Koperkapel'), `${w}: band menu opens the second band's actual February calendar`, await path(A));
    await altFirst();
    check(await inMonth('wolven', 'Wolven'), `${w}: keyboard switch keeps the same month too`, await path(A));
  }
  await A.size(1280, 900);
  // S81: Geld (both forms) and Hulp keep their page on a switch; the menu names a coach a coach.
  const switchTo = async name => {
    await A.click('#bandBtn');
    await A.until(`return !!document.querySelector('.pop.ctx')`);
    await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes(${JSON.stringify(name)})).click()`);
  };
  for (const p of ['/band/geld', '/ik/geld', '/hulp']) {
    await A.go('/b/wolven' + p);
    await A.until(`return document.body.dataset.ready==='1'&&location.pathname==='/b/wolven${p}'`);
    await switchTo('Koperkapel');
    check(await A.until(`return document.body.dataset.ready==='1'&&location.pathname==='/b/koperkapel${p}'&&document.querySelector('#bandBtn .bn')?.textContent==='Koperkapel'`, 10000), `S81: switching on ${p} stays on ${p}`, await path(A));
  }
  sql(`UPDATE members SET tier='invaller', coach=1 WHERE id=${me2.id}`);
  await A.go('/b/wolven/band/geld');
  await A.until(`return document.body.dataset.ready==='1'`);
  await A.click('#bandBtn');
  const coachItem = `[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Koperkapel'))`;
  check(await A.until(`const b=${coachItem};return !!b&&b.textContent.includes('Coach')&&!b.textContent.includes('Invaller')`), 'S81: the band menu names a coach Coach', await A.ev(`return ${coachItem}?.textContent`));
  if (process.env.E2E_SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await A.ev(`document.querySelector('.pop.ctx')?.remove()`);
    await A.size(w, h); await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`);
    await A.click('#bandBtn'); await A.until(`return !!${coachItem}`); await sleep(300);
    await A.shot(`${process.env.E2E_SHOTS}/s81-switcher-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Koperkapel')).click()`);
  check(await A.until(`return document.body.dataset.ready==='1'&&location.pathname==='/b/koperkapel/vandaag'`, 10000), 'S81: a coach switching from Band → Geld lands on Vandaag, never the money', await path(A));
  await A.ev(`delete document.documentElement.dataset.theme`); await A.size(1280, 900);
  sql(`UPDATE members SET tier='lid', coach=0 WHERE id=${me2.id}`);
  await A.go('/b/wolven/liedjes');
  await A.until(`return document.body.dataset.ready==='1'`);

  // ---------- song copy between my bands ----------
  const s1 = (await call(A, 'POST', '/api/b/wolven/songs', { body: 'Title: Huilen naar de maan\nKey: Am\n\n[Couplet]\nAm      F\nhet bos is stil vannacht\n' })).j;
  await A.go(`/b/wolven/liedjes/${s1.id}`);
  await A.until(`return !!document.querySelector('#vSongs.active.has-song')`);
  await A.click('#bandBtn');
  await A.until(`return !!document.querySelector('.pop.ctx')`);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Koperkapel')).click()`);
  check(await A.until(`return location.pathname==='/b/koperkapel/vandaag'&&!!document.querySelector('#vToday.active')?.offsetWidth&&document.querySelector('#bandBtn .bn')?.textContent==='Koperkapel'`, 10000), 'a song belongs to the old band: switching shows Vandaag for the new band', await path(A));
  await A.go(`/b/wolven/liedjes/${s1.id}`);
  const copyToBand = async () => {
    // One way to another band (S53): Naar een andere band… ▸ Een eigen kopie voor ▸ Koperkapel.
    await songAction(A,'otherband');
    const to = `[...document.querySelectorAll('.pop:not([hidden]) [role=menuitem]')].find(b=>b.textContent.includes('Koperkapel'))`;
    check(await A.until(`return !!${to}?.offsetWidth`), 'song: copy to Koperkapel offered');
    await A.ev(`${to}.click()`);
  };
  await copyToBand();
  check(await A.until(`return document.querySelector('dialog.dlg')?.textContent.includes('zelf verantwoordelijk voor de rechten')`), 'song copy: rights notice');
  await A.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
  const copied = await A.until(`const l=await (await fetch('/api/b/koperkapel/songs')).json();return l.find(s=>s.title==='Huilen naar de maan')`);
  check(copied && copied.origin === 'Wolven' && copied.id !== s1.id, 'song copy: in the other band, origin kept', copied);
  await copyToBand();
  check(await A.until(`const l=await (await fetch('/api/b/koperkapel/songs')).json();return l.filter(s=>s.title==='Huilen naar de maan').length===2`) && !(await A.ev(`return !!document.querySelector('dialog.dlg')`)), 'song copy: the notice shows once');
  await A.go(`/b/koperkapel/liedjes/${copied.id}`);
  await sources(A);
  check(await A.until(`return document.querySelector('#inspB .origin')?.textContent.includes('Gekopieerd uit Wolven')`), 'song copy: origin shown (no link)');

  // ---------- the menus and modals: one primitive, anchored, themed, keyboard ----------
  // The band chip, Ik and Meer menus, the song menu's "Naar een andere band" submenu, and
  // the band modals, at three widths in both themes.
  const pick = async (P, text) => P.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes(${JSON.stringify(text)})).click()`);
  // On the song list: a song page on a phone swaps the top bar (band chip, Ik) for its object header (U86).
  await A.go('/b/wolven/liedjes');
  for (const [W, H, w] of WIDTHS) for (const t of THEMES) {
    await A.size(W, H); await theme(A, t); await sleep(150);
    const bar = await A.ev(`return {path: location.pathname, preview: !!document.querySelector('#vSongs.active.has-song'),
      visible: ['bandBtn','whoBtn'].every(id=>document.getElementById(id)?.offsetWidth>0)}`);
    check(bar.visible && (W >= 1100 || !bar.preview), `library keeps both menu triggers visible (${w}, ${t})`, bar);
    const s = await checkMenu(A, 'band menu', '#bandBtn', () => A.click('#bandBtn'), { w, t });
    if (s) {
      const rows = await A.ev(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].slice(0,2).map(b=>({mark:!!b.querySelector('.mi-i .bmark'),kbd:b.querySelector('kbd')?.textContent,on:b.classList.contains('on'),check:!!b.querySelector('.mi-r .ic')}))`);
      check(rows[0].mark && rows[0].kbd === 'Alt+1' && rows[1].kbd === 'Alt+2' && rows[0].on && rows[0].check && !rows[1].on, `band menu (${w}, ${t}): band marks, Alt+n hints, the current band ticked`, rows);
      await checkKeys(A, `band menu (${w}, ${t})`, '#bandBtn');
    }
    if (await checkMenu(A, 'Ik menu', '#whoBtn', () => A.click('#whoBtn'), { align: 'end', w, t })) await checkKeys(A, `Ik menu (${w}, ${t})`, '#whoBtn');
    if (w === 'phone') { // Meer uses the same bottom sheet as the top bar.
      const m = await checkMenu(A, 'Meer menu', '#railMore', () => A.click('#railMore'), { align: 'end', w, t });
      check(m && m.topOf && m.box.b === m.vh, `Meer menu (${w}, ${t}): sheet covers the tab bar`, m?.box);
      await key(A, 'Escape');
    }
    // Modals from the band menu: cancelled, focus back on the chip.
    await A.click('#bandBtn'); await A.until(`return !!document.querySelector('.pop.ctx')`); await pick(A, 'Nieuwe band beginnen');
    await checkModal(A, 'Nieuwe band beginnen', { w, t, back: '#bandBtn' });
    await A.click('#bandBtn'); await A.until(`return !!document.querySelector('.pop.ctx')`); await pick(A, 'Bij een band komen');
    await checkModal(A, 'Bij een band komen', { w, t, back: '#bandBtn' });
  }
  await A.size(1440, 900); await theme(A, 'dark');
  await checkDismiss(A, 'band menu', '#bandBtn', () => A.click('#bandBtn'));
  // A submenu: Naar een andere band ▸ my other band, beside its row; ArrowRight opens, ArrowLeft goes back.
  for (const [W, H, w] of WIDTHS) {
    await A.size(W, H); await A.go('/b/wolven/liedjes'); await sleep(200);
    await A.ev(`const e=document.querySelector('#sList [data-k^=b]');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))`);
    await A.until(`return !!document.querySelector('.pop.ctx')`);
    await A.ev(`[...document.querySelectorAll('.pop.ctx button')].find(b=>b.textContent.startsWith('Naar een andere band')).focus()`);
    await key(A, 'ArrowRight');
    const sub = await menuState(A);
    const row = await A.ev(`const r=[...document.querySelectorAll('.pop.ctx button')].find(b=>b.textContent.startsWith('Naar een andere band')).getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom}`);
    // A phone has one sheet at a time. A wider menu stays beside its parent.
    const phoneSheet = w==='phone' && await A.ev(`const [first,second]=document.querySelectorAll('.pop.ctx');
      return first.hidden && !!second.querySelector('.ovBack')?.offsetWidth && second.classList.contains('sheet')`);
    const beside = sub && (sub.box.l >= row.r - 4 || sub.box.r <= row.l + 4 || sub.box.t >= row.b - 1 || sub.box.b <= row.t + 1);
    check(sub && sub.n === 2 && sub.focus === 0 && (w === 'phone' ? phoneSheet : beside) && sub.box.l >= 0 && sub.box.r <= sub.vw && sub.box.b <= sub.vh, `song menu (${w}): Naar een andere band opens the next menu level, focused, in the viewport`, [sub, row]);
    check(await A.ev(`return [...document.querySelectorAll('.pop.ctx')][1].textContent.includes('Koperkapel')`), `song menu (${w}): the submenu lists my other band`);
    await key(A, 'ArrowLeft');
    check(await A.ev(`return document.querySelectorAll('.pop.ctx').length===1&&document.activeElement.textContent.startsWith('Naar een andere band')&&document.activeElement.getAttribute('aria-expanded')==='false'`), `song menu (${w}): ArrowLeft closes the submenu, focus back on its row`);
    await key(A, 'Escape');
    check(!(await A.ev(`return !!document.querySelector('.pop.ctx')`)), `song menu (${w}): Esc closes`);
  }
  await A.send('Emulation.clearDeviceMetricsOverride'); await A.ev(`delete document.documentElement.dataset.theme`);

  // ---------- personal things follow the person; band things stay ----------
  const B = await page();
  await B.join(DIRECT2, 'Bert'); // Koperkapel
  const sheet = (await call(A, 'POST', '/api/b/wolven/sheets', { name: 'Mijn barré', chords: [], personal: true })).j;
  check((await call(A, 'GET', '/api/b/koperkapel/sheets')).j.some(x => x.id === sheet.id && x.personal), 'personal collectie: also in my other band');
  check(!(await call(B, 'GET', '/api/sheets')).j.some(x => x.id === sheet.id), 'personal collectie: not for the other members');
  const png = await A.ev(`const c=document.createElement('canvas');c.width=c.height=64;c.getContext('2d').fillRect(0,0,64,64);return [...new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/png'))).arrayBuffer())]`);
  const annaW = (await call(A, 'GET', '/api/b/wolven/me')).j.id;
  check(await A.ev(`return (await fetch('/api/b/wolven/members/${annaW}/avatar',{method:'PUT',headers:{'Content-Type':'image/png','X-Akkoord':'1'},body:new Uint8Array(${JSON.stringify(png)})})).ok`), 'picture: uploaded in Wolven');
  check(await B.until(`const l=await (await fetch('/api/members')).json();return l.find(m=>m.name==='Anna')?.avatar>0`), 'picture: Koperkapel sees the same picture');
  await A.go('/b/koperkapel/ik/instellingen');
  await A.until(`const s=document.querySelector('#ikSettings .ikinst select');if(!s)return false;s.value='bass';s.dispatchEvent(new Event('change',{bubbles:true}));return true`); // the one list, grouped (J57)
  check(await A.until(`return (await (await fetch('/api/b/koperkapel/me')).json()).instrument==='bass'`) && (await call(A, 'GET', '/api/b/wolven/me')).j.instrument === '', 'instrument: per band (bass in Koperkapel only)');
  // One bell: Bert mentions Anna in Koperkapel; she sees it while in Wolven and it opens there.
  const kAlg = (await call(B, 'GET', '/api/convs')).j.find(c => c.title === 'Algemeen').id;
  await call(B, 'POST', `/api/convs/${kAlg}/messages`, { text: '@Anna repetitie om acht?' });
  await A.go('/b/wolven/liedjes');
  check(await A.until(`return +(document.querySelector('#noticeBtn .nb')?.textContent||0)>=1`), 'bell: a mention in my other band counts here');
  await A.click('#noticeBtn');
  check(await A.until(`return [...document.querySelectorAll('#inspB .ntl li')].some(li=>li.textContent.includes('noemde je')&&li.querySelector('.ntband')?.textContent==='Koperkapel')`), 'bell: the notice says which band', await A.ev(`return document.getElementById('inspB').textContent`));
  await A.ev(`[...document.querySelectorAll('#inspB .ntl li button')].find(b=>b.textContent.includes('noemde je')).click()`);
  check(await A.until(`return location.pathname==='/b/koperkapel/overleg/${kAlg}'&&document.body.dataset.ready==='1'`, 10000), 'bell: opens in that band', await path(A));
  // The agenda over both bands (read only), with a clash marked.
  await call(A, 'POST', '/api/b/wolven/planner/events', { day: '2027-01-15', part: 'avond', kind: 'repetitie' });
  await call(B, 'POST', '/api/planner/events', { day: '2027-01-15', part: 'avond', kind: 'optreden' });
  await A.go('/ik/agenda');
  check(await A.until(`const l=[...document.querySelectorAll('.agList li')];return l.filter(li=>li.classList.contains('clash')).length===2&&l.some(li=>li.textContent.includes('Wolven'))&&l.some(li=>li.textContent.includes('Koperkapel'))`, 8000), 'agenda: both bands, the clash marked', await A.ev(`return document.getElementById('ikAgenda').textContent`));
  check((await call(B, 'GET', '/api/me/agenda?from=2027-01-01&to=2027-01-31')).j.every(e => e.band === 'Koperkapel'), 'agenda: Bert sees only his band');
  // A space between two of my own bands; a song in it may be copied.
  const sp = (await call(A, 'POST', '/api/b/wolven/spaces', { name: 'Samen' })).j;
  const sinv = (await call(A, 'POST', `/api/b/wolven/spaces/${sp.id}/invites`)).j;
  await A.go(sinv.path);
  check(await A.until(`return [...document.querySelectorAll('#inbA button')].some(b=>b.textContent==='Accepteren')&&document.getElementById('inbT').textContent.includes('Koperkapel')`), 'own-band space: offers to accept for my other band', await A.text('#inbT'));
  await A.ev(`[...document.querySelectorAll('#inbA button')].find(b=>b.textContent==='Accepteren').click()`);
  check(await A.until(`return location.pathname==='/b/koperkapel/overleg/ruimte/${sp.id}'&&document.body.dataset.ready==='1'`, 10000), 'own-band space: accepted as Koperkapel', await path(A));
  check(await A.until(`const n=await (await fetch('/api/notices')).json();return n.filter(x=>x.kind==='space').length>=1`), 'own-band space: a notice about it');
  const sAlg = (await call(A, 'GET', `/api/b/wolven/convs?space=${sp.id}`)).j[0].id;
  await call(A, 'POST', `/api/b/wolven/convs/${sAlg}/messages`, { card: { kind: 'song', id: s1.id } });
  await A.go(`/b/wolven/overleg/ruimte/${sp.id}`);
  await A.until(`return !!document.querySelector('[data-a=copyable]')`);
  // Not marked eigen werk (G26 Q1): the tick says the copy carries chords and scat, no lyrics.
  check(await A.ev(`const l=document.querySelector('[data-a=copyable]').closest('label');return l.dataset.copyLyrics==='no'&&l.textContent.includes('akkoorden en scat, zonder tekst')`), 'space: the tick says a cover goes without lyrics',
    await A.ev(`return document.querySelector('[data-a=copyable]').closest('label').textContent`));
  await s90shots(A, 'space-tick', '#tItems');
  // W57: the space's copy tick is a whole checkbox (no squeezed dot) on a 44 px row at 390, in both themes.
  {
    const was = await A.ev(`return [innerWidth, innerHeight]`);
    await A.size(390, 844); await sleep(250);
    for (const theme of ['light', 'dark']) {
      await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`); await sleep(100);
      const b = await A.ev(`const i=document.querySelector('[data-a=copyable]'),r=i.getBoundingClientRect(),l=i.closest('label').getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height),row:Math.round(l.height)}`);
      check(b.w >= 13 && b.h >= 13 && Math.abs(b.w - b.h) <= 2 && b.row >= 44, 'space: the copy tick is a whole checkbox on a 44 px row at 390 (' + theme + ')', b);
      if (process.env.E2E_SHOTS) { await A.ev(`document.querySelector('[data-a=copyable]').scrollIntoView({block:'center'})`); await A.shot(`${process.env.E2E_SHOTS}/w57-space-tick-390-${theme}.png`) }
    }
    await A.ev(`delete document.documentElement.dataset.theme`);
    await A.size(was[0], was[1]); await sleep(200);
  }
  await A.click('[data-a=copyable]');
  check(await A.until(`const r=await (await fetch('/api/spaces/${sp.id}')).json();return r.items.some(i=>i.copyable)`), 'space: the sharing band allows a copy');
  await A.go(`/b/koperkapel/overleg/ruimte/${sp.id}`);
  check(await A.until(`return !!document.querySelector('[data-a=takecopy]')`), 'space: the other band sees "Kopie nemen"');
  check(await A.ev(`return document.querySelector('[data-a=takecopy] + [data-copy-lyrics=no]')?.textContent.includes('akkoorden en scat')`), 'space: Kopie nemen says it brings chords and scat');
  await s90shots(A, 'space-takecopy', '#tItems');
  await A.click('[data-a=takecopy]');
  check(await A.until(`const l=await (await fetch('/api/songs')).json();return l.filter(s=>s.title==='Huilen naar de maan').length===3`), 'space: the copy lands in Koperkapel');
  const spaceCopy = await A.ev(`const l=await (await fetch('/api/songs')).json();const ids=l.filter(s=>s.title==='Huilen naar de maan').map(s=>s.id).sort((a,b)=>b-a);return (await (await fetch('/api/songs/'+ids[0])).json()).body`);
  check(!spaceCopy.includes('het bos is stil') && spaceCopy.includes('Am'), 'space: a song not marked eigen werk is copied as chords and scat, never its words', spaceCopy);

  // ---------- two bands in two tabs ----------
  const A2 = await page({ with: A });
  await A.go('/b/wolven/liedjes');
  await A2.go('/b/koperkapel/liedjes');
  await call(A2, 'POST', '/api/songs', { body: 'Title: Koperlied\n\n[Couplet]\nC\nalleen voor de kapel\n' });
  await A.go('/b/wolven/liedjes'); await A2.go('/b/koperkapel/liedjes');
  const list = p => p.ev(`return [...document.querySelectorAll('#sList li, #sList [data-id]')].map(x=>x.textContent).join('|')`);
  check(!(await list(A)).includes('Koperlied') && (await list(A2)).includes('Koperlied'), 'two tabs: each lists only its band', [await list(A), await list(A2)]);
  check(await A.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`) === 'wolven' && await A2.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`) === 'koperkapel', 'two tabs: each asks for its own band');
  // Service worker: after Offline bewaren in each band, one bucket per band,
  // the other band's lyrics never in it.
  const bucket = async slug => { const me = (await call(A, 'GET', `/api/b/${slug}/me`)).j; return `akkoord-data-member-${me.workspace.id}.${me.id}` };
  const bW = await bucket('wolven'), bK = await bucket('koperkapel');
  for (const [P, slug] of [[A, 'wolven'], [A2, 'koperkapel']]) {
    await P.go(`/b/${slug}/ik/instellingen`);
    await P.until(`return !!navigator.serviceWorker.controller`, 8000);
    await P.click('[data-ik=offline]');
    await P.until(`return document.body.textContent.includes('klaar voor offline gebruik')`, 8000);
  }
  const keys = await A.until(`const k=await caches.keys();return k.includes('${bW}')&&k.includes('${bK}')&&k`, 8000);
  check(keys, 'service worker: a cache per band', await A.ev(`return caches.keys()`));
  const leak = await A.ev(`const c=await caches.open('${bW}');let t='';for(const r of await c.keys()) t+=await (await c.match(r)).text();return t.includes('alleen voor de kapel')`);
  check(!leak, 'service worker: the Wolven bucket holds nothing of Koperkapel');
  // An offline draft in Koperkapel is kept under that band.
  await A2.ev(`localStorage.setItem('akkoord.songs.draft.koperkapel.999999',JSON.stringify({body:'x',base:1,t:Date.now()}))`);
  // Removed from Koperkapel (by Bert): the tab there wipes the band and moves on.
  const annaIn2 = (await call(B, 'GET', '/api/members')).j.find(m => m.name === 'Anna');
  check((await call(B, 'DELETE', `/api/members/${annaIn2.id}`)).status === 204, 'removal: Bert removes Anna from Koperkapel');
  await A2.send('Page.reload');
  check(await A2.until(`return location.pathname.startsWith('/b/wolven/')&&document.body.dataset.ready==='1'`, 10000), 'removed: the tab moves to a band you are still in', await path(A2));
  check(await A2.until(`const k=await caches.keys();return !k.includes('${bK}')&&k.includes('${bW}')`, 8000), 'removed: that band\'s cache is wiped, the other stays', await A2.ev(`return caches.keys()`));
  check(await A2.ev(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.draft.koperkapel.'))`), 'removed: that band\'s drafts are wiped');
  check((await call(A2, 'GET', '/api/b/koperkapel/songs')).status === 404, 'removed: the band\'s API is 404 for Anna');
  check((await call(A2, 'GET', '/api/bands')).j.length === 1, 'removed: one band left, still signed in');

  // ---------- link two accounts of one person ----------
  const C = await page(), D = await page();
  await C.join(INV1B, 'Carla');
  const inv = (await call(B, 'POST', '/api/invites')).j;
  await D.go(inv.path);
  await D.type('#inbName', 'Carla'); await D.age16(); await D.click('#inbA .pri');
  // An approval invite: Bert lets her in.
  const req = await B.until(`const r=await (await fetch('/api/requests')).json();return r.find(x=>x.name==='Carla')`);
  await call(B, 'POST', `/api/requests/${req.id}`, { approve: true });
  check(await D.until(`return location.pathname.startsWith('/b/koperkapel/')&&document.body.dataset.ready==='1'`, 10000), 'link: Carla is also in Koperkapel, as another account', await path(D));
  // The account that folds in has a Muzikantkaart and a confirmed address (J39).
  const cAcct = (await call(C, 'GET', '/api/me')).j.account;
  check((await call(C, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Carla', instruments: ['bas'], region: 'utrecht', about: 'Speelt al twintig jaar.' })).status === 200, 'link: the folding account has a Muzikantkaart');
  sql(`INSERT INTO mail_addresses(account_id, address, lookup, verified_at, added_at) VALUES (${cAcct}, 'carla@example.org', randomblob(16), 1, 1)`);
  await C.go('/ik/account');
  await C.until(`return !!document.querySelector('[data-b=linkMake]')`);
  check(await C.ev(`return !!document.querySelector('[data-b=linkUse]') && !document.getElementById('bMerge')`), 'link: one account repair path');
  await C.click('[data-b=linkMake]');
  const lcode = await C.until(`return document.querySelector('#linkMsg code')?.textContent`);
  await D.go('/ik/account');
  await D.until(`return !!document.querySelector('[data-b=linkUse]')`);
  await D.click('[data-b=linkUse]');
  await D.until(`return !!document.querySelector('dialog.dlg input')`);
  await D.type('dialog.dlg input', lcode);
  await D.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
  check(await D.until(`return document.getElementById('linkMsg')?.textContent.includes('Gekoppeld')`), 'link: done', await D.ev(`return [document.getElementById('linkMsg')?.textContent, document.getElementById('toast')?.textContent]`));
  const cm = (await call(C, 'GET', '/api/me')).j, dm = (await call(D, 'GET', '/api/me')).j;
  check(cm.account === dm.account && dm.bands.length === 2, 'link: one account, both bands on both devices', [cm, dm]);
  check(await D.ev(`return document.getElementById('linkHead')?.textContent.includes('Alles van beide accounts blijft')`), 'link: the card says what comes along');
  const card = (await call(D, 'GET', '/api/me/muzikantkaart')).j?.card;
  check(card?.name === 'Carla' && card?.about === 'Speelt al twintig jaar.', 'link: the Muzikantkaart came along', card);
  check(sql(`SELECT count(*) FROM accounts WHERE id = ${cAcct}`).trim() === '0' && sql(`SELECT address FROM mail_addresses WHERE account_id = ${dm.account}`).trim() === 'carla@example.org', 'link: the folded account is empty and gone, its address kept');
  // The other device hears it as a security notice.
  await C.go('/ik/account');
  check(await C.until(`return document.getElementById('secAlerts')?.textContent.includes('samengevoegd')`, 8000), 'link: the other device sees the notice', await C.ev(`return document.getElementById('secAlerts')?.textContent`));
  await C.ev(`document.querySelector('#secAlerts [data-seen]')?.click()`);

  // ---------- log in on another device by typing a code ----------
  await A.go('/ik/instellingen#pair');
  check(await A.until(`return document.querySelector('[data-group=apparaten] [data-row=pair] [data-b=dev]')?.checkVisibility()`), 'a login code is made in the linked Devices row');
  await A.click('[data-b=dev]');
  const code = await A.until(`return document.getElementById('devCode')?.textContent`);
  check(/^[2-9A-HJKMNP-TW-Z]{4}-[2-9A-HJKMNP-TW-Z]{4}$/.test(code), 'device code: short, grouped, unambiguous', code);
  const E = await page();
  // A second band's link on another device. Neither opening the dialog nor
  // signing in should submit a membership request or consume the invitation.
  const second = (await call(B, 'POST', '/api/invites')).j;
  await E.size(390, 844);
  await E.go(second.path);
  // The invitation card (M47): the name first, then Ik heb al een account · Inloggen; the name field takes no focus while signing in is offered.
  check(await E.until(`const b=document.getElementById('inbLogin'),n=document.getElementById('inbName');return !!b&&!!n&&b.checkVisibility()&&document.activeElement!==n`), 'invite: Inloggen is offered beside the new name, which takes no focus');
  await E.click('#inbLogin');
  check(await E.until(`return !!document.querySelector('#loginCard[open] #loginCode')`), 'invite: sign in without losing the invitation');
  await E.click('#loginClose');
  check(await E.until(`return !document.querySelector('#loginCard[open]')&&!document.getElementById('inbox').hidden`), 'invite: cancelling returns to the choice');
  await E.size(1440, 900);
  await E.click('#inbLogin');
  await E.type('#loginCode', code.toLowerCase().replace('-', ' '));
  await E.ev(`document.getElementById('loginForm').requestSubmit()`);
  check(await E.until(`return document.getElementById('inbT')?.textContent.includes('Meedoen als')&&document.getElementById('inbName')?.value==='Anna'`, 10000), 'code login: lower case with a space, confirm as Anna', await path(E));
  const resumed = (await call(E, 'GET', '/api/me')).j;
  check((await path(E)) === second.path && resumed.account === me1.account && resumed.bands.length === 1, 'invite: back on the same link with the existing account');
  await E.click('#inbA .pri');
  const pending = await B.until(`return (await (await fetch('/api/requests')).json()).find(x=>x.name==='Anna')`);
  check(!!pending, 'invite: only confirmation submits the request');
  await call(B, 'POST', `/api/requests/${pending.id}`, { approve: true });
  check(await E.until(`return location.pathname.startsWith('/b/koperkapel/')&&document.body.dataset.ready==='1'`, 12000), 'invite: admitted into the second band');
  const joined = (await call(E, 'GET', '/api/me')).j;
  check(joined.account === me1.account && joined.bands.length === 2, 'invite: still the same account in both bands');
  // Used once.
  const F = await page();
  await F.go('/liedjes');
  await F.type('#loginCode', code); await F.ev(`document.getElementById('loginForm').requestSubmit()`);
  check(await F.until(`return document.getElementById('loginMsg')?.textContent.includes('klopt niet')`), 'code login: a used code is refused', await F.ev(`return document.getElementById('loginMsg')?.textContent`));
  // Expired.
  await A.click('[data-b=dev]');
  const code2 = await A.until(`const c=document.getElementById('devCode')?.textContent;return c!==${JSON.stringify(code)}&&c`);
  sql(`UPDATE invites SET expires_at=1 WHERE member_id IS NOT NULL AND expires_at>unixepoch()`);
  await F.type('#loginCode', code2); await F.ev(`document.getElementById('loginForm').requestSubmit()`);
  await sleep(400);
  check(await F.until(`return document.getElementById('loginMsg')?.textContent.includes('verlopen')`) && !(await call(F, 'GET', '/api/me')).j?.name, 'code login: an expired code is refused');

  // ---------- the other way round: this device shows a code ----------
  const G = await page();
  await G.go('/liedjes');
  await G.ev(`document.querySelector('#loginCard [data-l=pair]').click()`);
  const shown = await G.until(`return document.getElementById('pairCode')?.textContent`);
  check(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(shown) && await G.ev(`return !!document.querySelector('.pairQr svg path')`), 'pairing: code and QR shown', shown);
  check(await G.ev(`return document.querySelector('#loginCard').textContent.includes('Ik → Instellingen → Apparaten → Apparaat koppelen')`), 'the new device names the actual approval button');
  await A.size(390, 844);
  await A.go('/ik/instellingen#pair');
  check(await A.until(`return document.querySelector('[data-group=apparaten] [data-row=pair] [data-b=approve]')?.checkVisibility()`), 'the pair anchor opens the right group on a phone');
  await A.click('[data-b=approve]');
  await A.until(`return !!document.querySelector('dialog.dlg input')`);
  await A.type('dialog.dlg input', shown.toLowerCase());
  await A.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
  await G.send('Page.bringToFront');
  check(await G.until(`return location.pathname.startsWith('/b/')&&document.body.dataset.ready==='1'&&(await (await fetch('/api/me')).json()).name==='Anna'`, 12000), 'pairing: the waiting device is signed in as Anna', await path(G));
  const bandSlugs = async p => (await call(p, 'GET', '/api/bands')).j.map(b => b.slug).sort().join(',');
  check(await bandSlugs(G) === 'koperkapel,wolven', 'pairing includes the original band and the one just rejoined');
  // A wrong approval code.
  await A.send('Page.bringToFront');
  await A.click('[data-b=approve]');
  await A.until(`return !!document.querySelector('dialog.dlg input')`);
  await A.type('dialog.dlg input', 'K7QM-3XPA');
  await A.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
  check(await A.until(`return [...document.querySelectorAll('.toast,#toast')].some(t=>t.textContent.includes('klopt niet'))`), 'pairing: a wrong code is refused');

  // ---------- start a band from the menu ----------
  await A.send('Page.bringToFront');
  await A.go('/aanvragen');
  check(await A.until(`return !!document.querySelector('#vAanvraag.active [data-q=direct]')?.offsetWidth&&!document.querySelector('#aqForm')&&!!document.querySelector('#aqWrap [data-q=other]')`), 'a saved request link still accepts a status code and points an approved member to direct creation');
  await A.go('/liedjes');
  await A.click('#bandBtn');
  await A.until(`return !!document.querySelector('.pop.ctx')`);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Nieuwe band beginnen')).click()`);
  await A.until(`return !!document.querySelector('dialog.dlg input')`);
  check(me2.band_start === 'direct' && await A.ev(`return document.querySelectorAll('dialog.dlg[open] input').length===1&&!document.querySelector('#aqForm')&&document.querySelector('dialog.dlg').textContent.includes('Je begint direct')`), 'an approved member gets the direct form only');
  await A.type('dialog.dlg input', 'Derde Band');
  await A.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
  check(await A.until(`return location.pathname==='/b/derde-band/band/leden'&&document.body.dataset.ready==='1'&&document.querySelector('#bandBtn .bn')?.textContent==='Derde Band'`, 10000), 'new band: started from the menu, you are in it', await path(A));
  check(await bandSlugs(A) === 'derde-band,koperkapel,wolven', 'starting a third band keeps both existing memberships');

  // ---------- the rate limit (last) ----------
  const H = await page();
  await H.go('/liedjes');
  let msg = '';
  // The limit counts failures per IP per clock minute: start well inside one, so the
  // guesses do not straddle the turn (that reset the count and made this flaky).
  if (Date.now() % 60000 > 40000) await sleep(60000 - Date.now() % 60000 + 500);
  for (let i = 0; i < 20 && !msg.includes('Te veel'); i++) {
    await H.type('#loginCode', 'K7QM-3XP' + 'ABCDEFGHJKMNPQRSTWXYZ'[i]);
    await H.ev(`document.getElementById('loginForm').requestSubmit()`);
    // Each answer before the next guess (a fixed pause read the cleared message under load).
    msg = await H.until(`return document.getElementById('loginMsg').textContent`, 8000) || '';
  }
  check(msg.includes('Te veel pogingen'), 'code login: guessing hits the rate limit', msg);
  // This server is the script's own (run.sh starts one per script): no need to wait the limit out.
} catch (e) { finish(e) }
finish();
