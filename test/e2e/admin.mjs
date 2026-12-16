// Browser test of the server admin tooling (docs/DESIGN.md §6.4) on its own
// fresh server: the first lid is offered admin; the admin is granted by the
// CLI; /beheer is a 404 for everyone else; pausing invites shows the pause
// message to a member who invites, unpausing lifts it; a public "Band
// aanvragen" (proof of work in the browser) is approved and its start code
// makes the band and signs in; allowlist mode blocks invites of a band not on
// the list; `akkoord admin claim` → the code in Ik → Account → Beheer
// appears; a second admin added in Beheerders; a band badged Officieel shows
// in the directory and on its band page; phone layouts.
// usage: node test/e2e/admin.mjs <baseURL> <setup invite> <direct invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const status = (p, url) => p.ev(`return (await fetch(${JSON.stringify(url)})).status`);
const whoItems = async p => {
  await p.ev(`document.getElementById('whoBtn').click()`);
  const items = await p.until(`const m=document.querySelector('.ctx[role=menu], [role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
  await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(150);
  return items || [];
};
async function tab(p, name) {
  await p.until(`return !!document.querySelector('#admWrap [data-tab=${name}]')`);
  await p.ev(`document.querySelector('#admWrap [data-tab=${name}]').click()`);
  await sleep(300);
}
async function makeInvite(p) {
  await p.go('/band/leden');
  await p.until(`return !!document.querySelector('[data-b=inv]')`);
  await p.ev(`const m=document.getElementById('bMsg');if(m){m.hidden=true;m.innerHTML=''}`);
  await p.click('[data-b=inv]');
  return p.until(`const m=document.getElementById('bMsg');return m&&!m.hidden&&m.textContent.trim()`);
}

try {
  const A = await page(), B = await page(), P = await page();
  await A.join(INV, 'Anna');
  await B.join(INV2, 'Bas');

  // ---- the first lid of a fresh server is offered admin (once) ----
  await A.go('/ik/account');
  check(await A.until(`return document.getElementById('admOffer')?.textContent.includes('Maak mij beheerder')`), 'fresh server: the first lid is offered "Maak mij beheerder"');
  await B.go('/ik/account');
  check(await B.until(`return !!document.getElementById('admClaim')`) && !(await B.ev(`return !!document.getElementById('admOffer')`)), 'fresh server: a later member is not offered it (only "Beheerder worden" with a code)');

  // ---- non-admins: a plain 404 ----
  check(await status(B, '/beheer') === 404 && await status(B, '/api/admin') === 404 && await status(B, '/api/admin/bands') === 404, 'non-admin: /beheer and /api/admin are 404');
  await P.go('/');
  check(await status(P, '/beheer') === 404 && await status(P, '/api/admin') === 404, 'signed out: /beheer and /api/admin are 404');
  check(!(await whoItems(B)).some(t => t.includes('Beheer')), 'non-admin: no Beheer in the Ik menu (only the header lock, for admins)');
  check(await B.ev(`return document.getElementById('admBtn')?.hidden!==false`), 'non-admin: no Beheer button in the header');

  // ---- the CLI grants (ids from `admin list`) ----
  const list = cli('list', '-q', 'Anna');
  const id = /^(\d+)\s/m.exec(list.split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  check(!!id && list.includes('Wolven'), 'CLI: admin list shows names and bands', list);
  cli('grant', '-account', id);
  await A.go('/liedjes');
  check(!(await whoItems(A)).some(t => t.includes('Beheer')), 'admin: Beheer is not in the Ik menu (the header lock is the way in)');
  check(await A.until(`const b=document.getElementById('admBtn'),s=document.getElementById('srchBtn');return b&&!b.hidden&&b.getBoundingClientRect().width>0&&(!s||b.getBoundingClientRect().right<=s.getBoundingClientRect().left+1)`), 'admin: a Beheer button in the header, left of search');
  await A.go('/beheer');
  check(await A.until(`return document.getElementById('vAdmin').classList.contains('active')&&document.getElementById('admH')?.textContent.includes('Beheer')`), 'admin: /beheer opens', await A.ev(path));
  check(await A.ev(path) === '/beheer', 'admin: the URL stays /beheer (band prefix tolerated)', await A.ev(path));

  // ---- pause invites: Bas's invite shows the message; unpause ----
  await A.until(`return !!document.querySelector('[data-pause=invites]')`);
  // A page can fit and still have detached labels or staggered number fields.
  for (const [w,cols] of [[1366,2],[768,2],[320,1],[390,1]]) {
    await A.size(w, 844);
    const layout = await A.ev(`
      const all = sel => [...document.querySelectorAll(sel)], rect = el => el.getBoundingClientRect();
      const near = (a,b) => Math.abs(a-b)<2;
      const cards = all('#admPauses form').map(rect), tabs = all('.admtabs button').map(rect);
      const n = cards.filter(c=>near(c.top,cards[0].top)).length;
      const planRows = all('.admplanfields').map(row=>[...row.querySelectorAll('input[type=number]')].map(rect));
      return {
        columns:n,
        tabs:tabs.length===9 && tabs.every(t=>near(t.height,tabs[0].height) && t.right<=innerWidth+1),
        pauses:cards.length===4 && cards.every((c,i)=>near(c.left,cards[i%n].left)) &&
          all('#admPauses form').every(f=>{const b=rect(f.querySelector('button')), t=rect(f.querySelector('input[name=message]'));
            return near(b.bottom,t.bottom) || (b.top>=t.bottom && near(b.left,t.left))}),
        numbers:planRows.length>=2 && planRows.every(row=>row.length===3 && row.every((r,i)=>
          near(r.top,row[0].top) && near(r.left,planRows[0][i].left) && r.width>=60 && r.right<=innerWidth)),
        hit:all('#admBtn,#noticeBtn,#srchBtn').every(b=>rect(b).width>=30),
        fits:all('#admBody form, #vAdmin').every(f=>f.scrollWidth<=f.clientWidth+1)
      }`);
    check(layout.columns===cols && layout.tabs && layout.pauses && layout.numbers && layout.hit && layout.fits,
      `Beheer ${w}px: aligned pause cards, tabs, plan limits and header targets`,layout);
  }
  await A.size(1366,860);
  await A.type('#pm-bands','Nog niet opgeslagen');
  await A.type('#pm-invites', 'Even dicht tot maandag');
  await A.ev(`const c=document.querySelector('[data-pause=invites] [name=on]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return document.querySelector('[data-pause=invites]')?.classList.contains('on')`), 'pause invites: the switch is on');
  check(await A.ev(`return document.getElementById('pm-bands').value==='Nog niet opgeslagen'`),'saving one pause keeps the neighbouring draft');
  await A.ev(`const f=document.querySelector('form[data-plan=""]'); f.elements.key.value='proef'; f.elements.label.value='Proef'; f.requestSubmit()`);
  check(await A.until(`return document.querySelector('form[data-plan=proef] input[name=label]')?.value==='Proef' && document.getElementById('pm-bands').value==='Nog niet opgeslagen'`), 'a plan is added without resetting other forms');
  await A.ev(`const f=document.querySelector('form[data-plan=proef]');f.elements.max_members.value='8';f.requestSubmit()`);
  check(await A.until(`return document.querySelector('form[data-plan=proef] input[name=max_members]')?.defaultValue==='8'`),'the updated plan reflects the stored limit');
  await B.send('Page.bringToFront');
  const refused = await makeInvite(B);
  check(/staat op deze server even stil/.test(refused) && refused.includes('Even dicht tot maandag'), 'pause invites: a member who invites sees the pause message', refused);
  await A.send('Page.bringToFront');
  await A.ev(`const c=document.querySelector('[data-pause=invites] [name=on]');c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return !document.querySelector('[data-pause=invites]')?.classList.contains('on')`), 'unpause invites: the switch is off');
  await B.send('Page.bringToFront');
  const ok = await makeInvite(B);
  check(/14 dagen geldig/.test(ok), 'unpause invites: the invite is made again', ok);

  // ---- Band aanvragen: public, proof of work, approved, start code ----
  await P.send('Page.bringToFront');
  await P.go('/');
  check(await P.until(`return document.getElementById('lndAanvraag')?.getAttribute('href')==='/aanvragen'`), 'signed out: the landing page links to Band aanvragen');
  await P.go('/liedjes');
  check(await P.until(`return document.querySelector('#loginCard #loginAanvraag')?.getAttribute('href')==='/aanvragen'`), 'signed out: the Inloggen dialog links to Band aanvragen');
  await P.ev(`document.getElementById('loginAanvraag').click()`);
  check(await P.until(`return document.getElementById('vAanvraag').classList.contains('active')&&!!document.getElementById('aqForm')`), 'Band aanvragen: the form opens', await P.ev(path));
  check(await P.ev(`return location.pathname`) === '/aanvragen' && await P.ev(`return document.getElementById('loginCard')?.hidden!==false`), 'Band aanvragen: plain /aanvragen, no login card over it');
  check(await P.ev(`const h=document.querySelector('#aqForm [name=website]');const r=h.closest('.hp').getBoundingClientRect();return r.right<0||r.width<=1`), 'Band aanvragen: the honeypot field is out of sight');
  await P.type('#aqName', 'Lotte'); await P.type('#aqBand', 'De Nieuwe');
  await P.type('#aqNote', 'Ik speel bas en wil een band beginnen.'); await P.type('#aqContact', 'Instagram @lotte');
  await P.click('#aqSend');
  // The proof of work is CPU-bound in the page: on a busy machine (parallel lanes) it can take a minute.
  const code = await P.until(`return document.getElementById('aqCode')?.textContent`, 90000);
  check(/^[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/.test(code ?? ''), 'Band aanvragen: sent (proof of work solved), the status code shown once', code);
  check(await P.ev(`return localStorage.getItem('akkoord.aanvraag')`) === code, 'Band aanvragen: this browser keeps the code');
  await P.ev(`document.querySelector('[data-q=status]').click()`);
  check(await P.until(`return document.getElementById('aqState')?.dataset.state==='open'`), 'Band aanvragen: status "Wacht op de beheerder"');
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await tab(A, 'aanvragen');
  const req = await A.until(`const c=document.querySelector('#admReqs [data-req]');return c&&c.textContent`);
  check(req && req.includes('De Nieuwe') && req.includes('Instagram @lotte') && req.includes('Ik speel bas'), 'admin: the request is in the queue with note and contact', req);
  check(await A.until(`const n=document.querySelector('#admBtn .nb');return n&&+n.textContent>=1&&document.getElementById('admBtn').getAttribute('aria-current')==='page'`, 70000), 'admin: the header button counts the waiting request and is marked on /beheer');
  if (process.env.SHOTS) await A.shot(`${process.env.SHOTS}/admin-header.png`);
  await A.ev(`document.querySelector('#admReqs [data-approve]').click()`);
  check(await A.until(`return !document.querySelector('#admReqs [data-approve]')`), 'admin: approved');
  await P.send('Page.bringToFront');
  await P.go('/aanvragen');
  check(await P.until(`return document.getElementById('aqState')?.dataset.state==='approved'&&/^[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/.test(document.getElementById('aqStart')?.textContent)`), 'Band aanvragen: approved, with a start code');
  await P.ev(`document.querySelector('[data-q=start]').click()`);
  check(await P.until(`return location.pathname.startsWith('/b/de-nieuwe/band/leden')`, 9000), 'start code: the band is made, signed in, on its Leden page', await P.ev(`return location.pathname`));
  await P.until(`return document.body.dataset.ready==='1'`);
  const me = (await call(P, 'GET', '/api/me')).j;
  check(me?.name === 'Lotte' && me?.tier === 'lid' && me?.workspace?.name === 'De Nieuwe', 'start code: Lotte is the first lid of De Nieuwe', me);
  check(await P.ev(`return localStorage.getItem('akkoord.aanvraag')`) === null, 'start code: the stored code is gone');

  // ---- allowlist mode: a band not on the list cannot invite ----
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('[name=access][value=allowlist]')`);
  await A.ev(`const r=document.querySelector('[name=access][value=allowlist]');r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return (await fetch('/api/admin')).ok&&(await (await fetch('/api/admin')).json()).config.access==='allowlist'`), 'allowlist: switched on');
  await B.send('Page.bringToFront');
  const blocked = await makeInvite(B);
  check(/alleen toegestane bands/.test(blocked), 'allowlist: Wolven (not allowed) cannot invite', blocked);
  await P.send('Page.bringToFront');
  const allowed = await makeInvite(P);
  check(/14 dagen geldig/.test(allowed), 'allowlist: De Nieuwe (an approved request) may invite', allowed);
  await call(A, 'PUT', '/api/admin/access', { mode: 'open' });

  // ---- akkoord admin claim → the code in Ik → Account ----
  const claim = cli('claim');
  check(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(claim), 'CLI: admin claim prints a one-time code', claim);
  await P.go('/ik/account');
  await P.until(`return !!document.getElementById('admClaim')`);
  await P.ev(`document.getElementById('admClaim').open=true`);
  await P.type('#admCode', claim.toLowerCase());
  await P.ev(`document.querySelector('#admClaimForm .pri').click()`);
  check(await P.until(`return document.getElementById('aAdmin')?.textContent.includes('Je bent beheerder')`), 'claim: Lotte is admin ("Je bent beheerder van deze server")');
  await P.go('/beheer');
  check(await P.until(`return document.getElementById('vAdmin').classList.contains('active')&&!!document.querySelector('#admWrap [data-tab=bands]')`), 'claim: /beheer appears for Lotte');
  check(await P.until(`return [...document.querySelectorAll('#secAlerts [data-kind], #secList [data-alert]')].length>0||(await (await fetch('/api/account/alerts')).json()).some(a=>a.kind==='admin_granted')`), 'claim: a notice for her devices');

  // ---- a second admin, from Beheerders ----
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await tab(A, 'beheerders');
  await A.type('#admAcctQ [name=q]', 'Bas');
  await A.ev(`document.querySelector('#admAcctQ button').click()`);
  const grant = await A.until(`const c=[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Bas'));return c&&c.querySelector('[data-grant]')&&c.textContent`);
  check(grant && grant.includes('Wolven'), 'Beheerders: search finds Bas with his band', grant);
  await A.ev(`[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Bas')).querySelector('[data-grant]').click()`);
  await A.ev(`[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Bas')).querySelector('[data-grant]').click()`);
  check(await B.until(`return (await (await fetch('/api/me')).json()).admin===true`), 'Beheerders: Bas is admin now');
  const alerts = (await call(B, 'GET', '/api/account/alerts')).j;
  check(alerts?.[0]?.kind === 'admin_granted', 'Beheerders: Bas gets a notice', alerts);
  const log = (await call(A, 'GET', '/api/admin/log')).j ?? [];
  check(log.some(e => e.action === 'admin_grant' && e.actor === 'CLI') && log.some(e => e.action === 'admin_grant' && e.actor === 'Anna') && log.some(e => e.action === 'request_approve'), 'audit log: CLI grant, Anna\'s grant, the approval', log.slice(0, 6));

  // ---- a band badge: Officieel in the directory and on the band page ----
  await call(P, 'PUT', '/api/directory/profile', { listed: true, city: 'Utrecht', style: 'funk' });
  await A.go('/beheer');
  await tab(A, 'bands');
  await A.until(`return [...document.querySelectorAll('#admBands [data-band]')].some(c=>c.textContent.includes('De Nieuwe'))`);
  await A.ev(`[...document.querySelectorAll('#admBands [data-band]')].find(c=>c.textContent.includes('De Nieuwe')).querySelector('[data-badges]').click()`);
  await A.until(`return !!document.querySelector('#admBadgeDlg [value=officieel]')`);
  await A.ev(`document.querySelector('#admBadgeDlg [value=officieel]').checked=true;document.querySelector('#admBadgeDlg .pri').click()`);
  check(await A.until(`const c=[...document.querySelectorAll('#admBands [data-band]')].find(c=>c.textContent.includes('De Nieuwe'));return c&&!!c.querySelector('[data-badge=officieel]')`), 'badge: De Nieuwe shows Officieel in Beheer → Bands');
  const nieuweId = (await call(A, 'GET', '/api/admin/bands')).j.find(b => b.name === 'De Nieuwe').id;
  await B.send('Page.bringToFront');
  await B.go('/scene/bands');
  check(await B.until(`const li=[...document.querySelectorAll('#tDir li')].find(l=>l.textContent.includes('De Nieuwe'));return li&&li.querySelector('[data-badge=officieel]')?.textContent.includes('Officieel')`), 'badge: Officieel in the directory');
  await B.go('/scene/bands/' + nieuweId);
  check(await B.until(`return document.querySelector('#tCardBadges [data-badge=officieel]')?.textContent.includes('Officieel')`), 'badge: Officieel on the band page');
  check((await call(B, 'GET', '/api/directory')).j.find(p => p.name === 'De Nieuwe')?.badges?.[0]?.key === 'officieel', 'badge: in the directory JSON');

  // ---- band state: read-only (plan expired) refuses edits, keeps reads and export ----
  const song = (await call(B, 'POST', '/api/songs', { body: 'Title: Zon\n\n[Couplet]\nC\nla la' })).j;
  const feed = (await call(B, 'POST', '/api/planner/feed')).j;
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await tab(A, 'bands');
  await A.until(`return [...document.querySelectorAll('#admBands [data-band]')].some(c=>c.textContent.includes('Wolven'))`);
  await A.ev(`[...document.querySelectorAll('#admBands [data-band]')].find(c=>c.textContent.includes('Wolven')).querySelector('[data-statebtn]').click()`);
  await A.until(`return !!document.querySelector('#admStateDlg [name=state][value=readonly]')`);
  await A.ev(`const d=document.getElementById('admStateDlg');d.querySelector('[name=state][value=readonly]').checked=true;d.querySelector('[name=reason]').value='plan';d.querySelector('[name=note]').value='Verlengen kan bij Anna';d.querySelector('.pri').click()`);
  check(await A.until(`const c=[...document.querySelectorAll('#admBands [data-band]')].find(c=>c.textContent.includes('Wolven'));return c&&c.querySelector('[data-state=readonly]')?.textContent.includes('plan verlopen')`), 'band state: Wolven set read-only (plan verlopen) in Beheer → Bands');
  await B.send('Page.bringToFront');
  await B.go('/liedjes');
  const bar = await B.until(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden&&b.dataset.state==='readonly'&&b.textContent`);
  check(bar && bar.includes('plan van deze band is verlopen') && bar.includes('Verlengen kan bij Anna'), 'read-only: the band sees a bar with the reason and note', bar);
  const save = await call(B, 'PUT', `/api/songs/${song.id}`, { body: 'Title: Zon\n\n[Couplet]\nG\nla la', base: song.rev });
  check(save.status === 403 && save.j?.readonly && save.j?.reason === 'plan', 'read-only: a song save is refused (403, reason plan)', save);
  const up = await call(B, 'POST', '/api/recordings', { name: 'Repetitie', day: '2026-12-12', part: 'avond', size: 1000, type: 'audio/mpeg' });
  check(up.status === 403 && up.j?.readonly, 'read-only: an upload is refused', up);
  const inv = await makeInvite(B);
  check(/alleen-lezen/.test(inv), 'read-only: inviting says the band is read-only', inv);
  check((await call(B, 'GET', `/api/songs/${song.id}`)).status === 200 && (await call(B, 'GET', `/api/songs/${song.id}/revisions`)).status === 200, 'read-only: songs still read');
  check(await status(B, feed.path) === 200, 'read-only: the calendar export still works');
  await call(A, 'PUT', `/api/admin/bands/1`, { status: { state: 'active' } });
  await B.go('/liedjes');
  check(await B.until(`return document.getElementById('bandPausedBar')?.hidden!==false`) && (await call(B, 'PUT', `/api/songs/${song.id}`, { body: 'Title: Zon\n\n[Couplet]\nG\nla la', base: song.rev })).status === 200, 'active again: the bar is gone, the song saves');

  // ---- phone ----
  await A.size(390, 844);
  await A.go('/beheer');
  const phone = await A.until(`const t=[...document.querySelectorAll('#admWrap [data-tab]')];return t.length>=8&&{fit:t.every(x=>x.getBoundingClientRect().right<=innerWidth+1),wide:document.scrollingElement.scrollWidth<=innerWidth+1&&document.getElementById('vAdmin').scrollWidth<=innerWidth+1,cards:[...document.querySelectorAll('#admPauses .admcard')].every(c=>c.getBoundingClientRect().right<=innerWidth+1)}`);
  check(phone && phone.fit && phone.wide && phone.cards, 'phone: /beheer tabs and pause cards fit', phone);
  await tab(A, 'bands');
  const pb = await A.until(`const c=[...document.querySelectorAll('#admBands [data-band]')];return c.length&&{fit:c.every(x=>x.getBoundingClientRect().right<=innerWidth+1),wide:document.getElementById('vAdmin').scrollWidth<=innerWidth+1}`);
  check(pb && pb.fit && pb.wide, 'phone: Beheer → Bands fits', pb);
  // On a phone the tabs are a select (Onderdeel): choosing Pleinen opens it.
  await A.ev(`const s=document.querySelector('.admSelect select'); s.value='pleinen'; s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return !!document.querySelector('#admPKind') && getComputedStyle(document.querySelector('.admtabs')).display==='none'`),'phone: the Onderdeel select replaces the tabs and opens Pleinen');
  await A.ev(`const k=document.querySelector('#admPKind'); k.value='regio'; k.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`const fields=[...document.querySelectorAll('#admPlein label.field :is(select,input)')].map(x=>x.getBoundingClientRect());
    return fields.length===5&&fields.every(r=>r.width>0&&Math.abs(r.left-fields[0].left)<1&&Math.abs(r.width-fields[0].width)<1)`),'phone: conditional region aligns with all the other fields');
  const Q = await page();
  await Q.size(390, 844);
  await Q.go('/aanvragen');
  const pf = await Q.until(`const f=document.getElementById('aqForm');return f&&{fit:[...f.querySelectorAll('input:not([name=website]),textarea,button')].every(x=>x.getBoundingClientRect().right<=innerWidth+1),wide:document.scrollingElement.scrollWidth<=innerWidth+1&&document.getElementById('vAanvraag').scrollWidth<=innerWidth+1}`);
  check(pf && pf.fit && pf.wide, 'phone: the Band aanvragen form fits', pf);
  finish();
} catch (e) { finish(e) }
