// Browser test of joining a band, collecties sync, share links, devices, members.
// usage: node test/e2e/band.mjs <baseURL> <invite1>   (see test/e2e/run.sh)
// CHROME=/path/to/chromium overrides the browser.
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1] = process.argv.slice(2);
// SHOTS=dir: screenshots of the camera parts at phone, iPad portrait/landscape and desktop widths.
const SHOTS = process.env.SHOTS;
const SIZES = [[390, 844, 'phone'], [820, 1180, 'ipad'], [1180, 820, 'ipad-land'], [1400, 900, 'desktop']];
async function shots(P, name, before = async () => {}) {
  if (!SHOTS) return;
  for (const [w, h, n] of SIZES) { await P.size(w, h); await before(); await sleep(250); await P.shot(`${SHOTS}/${name}-${n}.png`) }
  await P.size(1400, 900);
}
// Foto maken: a webcam window on a laptop (Chromium's fake camera, cdp.mjs flags); the capture input on touch.
const PICK_SPY = `window.__clicked=[];window.__click??=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){window.__clicked.push(this.id)}`;
const PICK_REAL = `HTMLInputElement.prototype.click=window.__click`;
const TOUCH = `window.__mm??=window.matchMedia;window.matchMedia=q=>q==='(pointer:coarse)'?{matches:true,media:q,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}:window.__mm.call(window,q)`;
const NO_TOUCH = `window.matchMedia=window.__mm`;
const CAM_OPEN = `const d=document.getElementById('camDlg');return d?.open&&!d.querySelector('[data-c=snap]').disabled&&d.querySelector('video').videoWidth>0&&(window.__cam=d.querySelector('video').srcObject)&&true`;
const CAM_SHOT = `const d=document.getElementById('camDlg');return !d.querySelector('canvas').hidden&&d.querySelector('video').hidden&&!d.querySelector('[data-c=again]').hidden&&!d.querySelector('[data-c=use]').hidden&&d.querySelector('[data-c=snap]').hidden`;
const CAM_GONE = `return !document.getElementById('camDlg')&&window.__cam.getTracks().length>0&&window.__cam.getTracks().every(t=>t.readyState==='ended')`;
const page = () => newPage(BASE);
const selectSet = (p, re) => p.ev(`const o=[...document.querySelectorAll('#gSets option')].find(o=>${re}.test(o.textContent)&&!o.textContent.includes('alleen hier'));const s=document.getElementById('gSets');s.value=o.value;s.dispatchEvent(new Event('change'))`);

try {
  const A = await page(), B = await page(), C = await page();

  await A.go('/band');
  check(await A.until(`const d=document.getElementById('loginCard');return d?.open&&d.matches(':modal')&&document.getElementById('vSkel').classList.contains('active')`), 'logged out: /band is a skeleton under the Inloggen dialog');
  await A.go('/grepen');
  check((await A.setNames()).length === 1, 'logged out: sample collectie present');

  // Settings from before they followed the account: this device's old values seed the account on joining.
  await A.ev(`localStorage.setItem('akkoord.settings', JSON.stringify({chordBold:false}))`);
  await A.go(INV1.replace(BASE, ''));
  check(!(await A.ev(`return document.getElementById('inbox').hidden`)), 'invite: banner shown');
  check((await A.text('#inbT')).includes('Testband'), 'invite: names the band');
  await A.type('#inbName', 'Anna'); await A.age16(); await A.ev(`document.querySelector('#inbA .pri').click()`);
  check(await A.until(`return document.getElementById('bandBtn')?.textContent.includes('Testband')`), 'joined: shell shows band');
  check(await A.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`) === '/vandaag', 'joined: lands on Vandaag');
  check(await A.until(`const r=await (await fetch('/api/me/settings')).json();return r.rev===1&&r.settings.chordBold===false`), 'settings: old device settings seed the account',
    await A.ev(`return (await fetch('/api/me/settings')).json()`));

  // Ik-menu: the picture in the header opens a short menu of quick things (also on right click);
  // the rest of Ik is its rail item.
  await A.click('#whoBtn');
  let items = await A.until(`const m=[...document.querySelectorAll('.ctx button')].map(b=>b.textContent);return m.length?m:null`);
  check(['Overal', 'Per band', 'Dit apparaat', 'Account', 'Probleem melden', 'Wat is nieuw', 'Uitloggen'].every(l => (items||[]).some(t => t.startsWith(l))) && !(items||[]).some(t => /^(Mijn profiel|Privacy|Ingrijpend)/.test(t)), 'ik-menu: the four settings tabs by scope (S97 V2), report, what is new, sign out (no profile, privacy or Ingrijpend)', items);
  check(await A.ev(`return document.querySelectorAll('#who .av').length`) === 1, 'ik-menu: one picture in the header');
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Overal')).click()`);
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/ik/instellingen'&&document.getElementById('vIk').classList.contains('active')&&document.querySelector('#ikSettings [data-field=instrument]')?.offsetWidth>0`), 'ik-menu: Overal opens Instellingen with the instrument (grips follow you everywhere)');
  const [wx, wy] = await A.ev(`const r=document.getElementById('whoBtn').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]`);
  for (const type of ['mousePressed', 'mouseReleased']) await A.send('Input.dispatchMouseEvent', { type, x: wx, y: wy, button: 'right', buttons: 2, clickCount: 1 });
  items = await A.until(`const m=[...document.querySelectorAll('.ctx button')].map(b=>b.textContent);return m.length?m:null`);
  check((items||[]).some(t => t.startsWith('Probleem melden')), 'ik-menu: right click opens it too', items);
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>(b.querySelector('.mi-l')?.firstChild?.textContent??b.textContent).trim()==='Account').click()`);
  check(await A.until(`return location.pathname.endsWith('/ik/instellingen')&&!!document.querySelector('#ikAccount #personal')&&document.getElementById('ikAccount').offsetWidth>0`), 'ik-menu: Account opens recovery');
  await A.click('nav.rail a[data-nav=ik]');
  await A.until(`return !!document.querySelector('#ikTabs a[data-tab=instellingen]')&&document.getElementById('vIk').classList.contains('active')`);
  check(await A.ev(`return !document.querySelector('#ikTabs a[data-tab=account],#ikTabs a[data-tab=privacy]')`), 'ik: no Account or Privacy tab (groups of Instellingen)');
  await A.click('#ikTabs a[data-tab=instellingen]');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/ik/instellingen'&&!!document.querySelector('#ikAccount #personal')&&!!document.querySelector('[data-group=apparaten] #devices')`), 'ik: Instellingen holds Account (recovery) and Apparaten (devices)');
  await A.go('/ik/profiel');
  check(await A.until(`return document.getElementById('prName')?.offsetWidth>0&&!!document.querySelector('[data-group=jij] #ikProfile')&&document.querySelector('#ikTabs a.on')?.dataset.tab==='instellingen'`), 'ik: /ik/profiel is Jij in {band}, a group of Instellingen');
  await A.go('/grepen');
  check((await A.setNames())[0].includes('alleen hier'), 'joined: pre-existing collectie is device-only', await A.setNames());
  check((await A.sheets()).length === 0, 'joined: nothing uploaded without asking');

  await A.click('[data-gtab=coll]'); await A.click('#gUp');
  let sh = await A.until(`const s=await (await fetch('/api/sheets')).json();return s.length===1&&s`);
  check(sh && sh[0].chords.length === 4, 'upload: collectie shared with band', sh);
  // Add a grip from the library via the inspector.
  await A.click('[data-gtab=lib]');
  await A.click('#gGrid .gb'); await sleep(200);
  check(!(await A.ev(`return document.getElementById('insp').hidden`)), 'library: tapping a grip opens the inspector');
  await A.click('#inspB [data-a=addcoll]');
  sh = await A.until(`const s=await (await fetch('/api/sheets')).json();return s[0].chords.length===5&&s`);
  check(sh && sh[0].rev === 2, 'edit: added chord synced', sh && sh.map(s => [s.rev, s.chords.length]));

  // Instrument per device: ukulele shows 4-string grips, and its picks say so.
  await A.go('/ik/instellingen'); await A.until(`const s=document.querySelector('#ikSettings .ikinst select');if(!s)return false;s.value='ukulele';s.dispatchEvent(new Event('change',{bubbles:true}));return true`); // the one list, grouped (J57)
  await A.go('/grepen'); await A.click('[data-gtab=lib]');
  check(await A.until(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')?.startsWith('0 0 108 ')`), 'ukulele: library shows 4-string diagrams',
    await A.ev(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')`));
  await A.click('#gGrid .gb'); await sleep(200);
  await A.click('#inspB [data-a=addcoll]');
  sh = await A.until(`const s=await (await fetch('/api/sheets')).json();return s[0].chords.length===6&&s`);
  check(sh && sh[0].chords[5].i === 'ukulele' && sh[0].chords[5].f.length === 4, 'ukulele: grip stored with its instrument', sh && sh[0].chords[5]);
  await A.ev(`document.getElementById('inspX').click()`);
  await A.go('/ik/instellingen'); await A.until(`const s=document.querySelector('#ikSettings .ikinst select');if(!s)return false;s.value='guitar';s.dispatchEvent(new Event('change',{bubbles:true}));return true`); // the one list, grouped (J57)
  await A.go('/grepen'); await A.click('[data-gtab=coll]');
  check(await A.until(`return [...document.querySelectorAll('#gCards .inst')].map(e=>e.textContent).join()==='Ukelele'`), 'guitar: the ukulele grip in a collectie is labelled');
  check(await A.ev(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')?.startsWith('0 0 148 ')`), 'guitar: library back to 6 strings');

  await A.go('/band/leden');
  // Leden: Uitnodigen is the first row, above the members, with the tier as a chip; picking one says what it grants.
  check(await A.until(`const u=document.getElementById('uitnodigen'),l=document.querySelector('#bLeden .members');return u&&l&&!u.hidden&&u.offsetHeight>0&&u.compareDocumentPosition(l)&Node.DOCUMENT_POSITION_FOLLOWING&&!!u.querySelector('.lninvrow [data-b=inv]')`), 'leden: Uitnodigen is the first row, the link one tap away');
  await A.ev(`document.querySelector('input[name=invTier][value=aanhang]').click()`);
  check(await A.until(`return document.querySelector('#invTier label.on input')?.value==='aanhang'&&document.getElementById('invHint').textContent.includes('Nooit teksten')`), 'leden: the tier chip says what aanhang gets');
  await A.ev(`document.querySelector('input[name=invTier][value=lid]').click()`);
  await A.click('[data-b=inv]');
  const invite = await A.until(`return document.querySelector('#bMsg .plate')?.textContent`);
  check(/^testband\/[a-z]+-\d\d-[a-z]+-\d\d$/.test(invite), 'invite: readable band code');
  await B.size(375, 750);
  await B.go('/band');
  await B.type('#linkCode', invite.replace(/[\/-]/g, ' '));
  await B.click('#codeForm button');
  check(await B.until(`return !document.querySelector('#inbName').hidden`), 'invite: spoken code accepted');
  await B.type('#inbName', 'Bas'); await B.age16(); await B.click('#inbA .pri');
  const pin = await B.until(`return document.querySelector('#inbT .plate')?.textContent`);
  check(/^\d{4}$/.test(pin) && await B.ev(`return (await fetch('/api/me')).status === 401`), 'approval: waiting without a session');
  await B.go('/band');
  check(await B.until(`return document.querySelector('#inbT .plate')?.textContent===${JSON.stringify(pin)}`), 'approval: survives reload');
  // Reopening Akkoord on its start page says the request still waits, with Verzoek intrekken (J36).
  await B.go('/');
  check(await B.until(`return document.querySelector('#inbT .plate')?.textContent===${JSON.stringify(pin)}&&/aanvraag bij .+ wacht/.test(document.getElementById('inbPending')?.textContent||'')&&[...document.querySelectorAll('#inbA button')].some(b=>b.textContent==='Verzoek intrekken')`), 'approval: reopening Akkoord shows the waiting request', await B.ev(`return document.getElementById('inbT')?.textContent`));
  // It stays until a lid decides (J38): no end time, the day it was asked, and the lid's list says so too.
  check(await B.ev(`const t=document.getElementById('inbT').textContent;return /tot een lid beslist/.test(t)&&/Gevraagd op/.test(t)&&!/Geldig tot/.test(t)`), 'approval: the request waits until someone decides', await B.ev(`return document.getElementById('inbT')?.textContent`));
  // A set link a bandmate posted in the group chat, opened while the request waits (J36): the strip with the
  // four digits and Verzoek intrekken stays above the Inloggen dialog, usable (not under a modal), and
  // withdrawing works from there. A second asker, so Bas's request goes on below.
  {
    const D = await page(), setLink = '/b/' + invite.split('/')[0] + '/setlijsten/3';
    await D.size(390, 844);
    await D.go('/i/' + invite);
    await D.until(`return !document.getElementById('inbName').hidden`);
    await D.type('#inbName', 'Daan'); await D.age16(); await D.click('#inbA .pri');
    const pin2 = await D.until(`return document.querySelector('#inbT .plate')?.textContent`);
    const up = `const i=document.getElementById('inbox'),d=document.getElementById('loginCard'),b=[...document.querySelectorAll('#inbA button')].find(b=>b.textContent==='Verzoek intrekken');if(!b||i.hidden||!d?.open||d.hidden)return false;const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return document.querySelector('#inbT .plate')?.textContent===${JSON.stringify(pin2)}&&/aanvraag bij .+ wacht/.test(document.getElementById('inbPending')?.textContent||'')&&!document.querySelector(':modal')&&!b.closest('[inert]')&&(hit===b||b.contains(hit))&&i.getBoundingClientRect().bottom<=d.getBoundingClientRect().top+1&&!!d.querySelector('#loginForm')&&document.getElementById('vSkel').classList.contains('active')&&location.pathname===${JSON.stringify(setLink)}`;
    const seen = () => D.ev(`const d=document.getElementById('loginCard');return [location.pathname,document.getElementById('inbox').hidden,document.getElementById('inbT')?.textContent,d?.open,d?.matches(':modal'),document.getElementById('inbox').getBoundingClientRect().bottom,d?.getBoundingClientRect().top]`);
    await D.go(setLink);
    check(/^\d{4}$/.test(pin2) && await D.until(up), 'approval: a set link at 390 shows the waiting strip above the Inloggen dialog', await seen());
    const OUT = process.env.E2E_SHOTS || SHOTS;
    if (OUT) await D.shot(`${OUT}/wacht-setlink-390.png`);
    await D.size(1440, 900);
    await D.go(setLink);
    check(await D.until(up), 'approval: a set link at 1440 shows the waiting strip above the Inloggen dialog', await seen());
    if (OUT) await D.shot(`${OUT}/wacht-setlink-1440.png`);
    await D.ev(`[...document.querySelectorAll('#inbA button')].find(b=>b.textContent==='Verzoek intrekken')?.click()`);
    check(await D.until(`const d=document.getElementById('loginCard');return document.getElementById('inbox').hidden&&d?.open&&d.matches(':modal')&&!localStorage.getItem('akkoord.pending')&&location.pathname===${JSON.stringify(setLink)}`), 'approval: Verzoek intrekken from a set link withdraws, the dialog stays', await seen());
    check(await A.until(`const r=await (await fetch('/api/requests')).text();return r.includes(${JSON.stringify(pin)})&&!r.includes(${JSON.stringify(pin2)})`), 'approval: the withdrawn request is gone from the lid\'s list', await A.ev(`return (await (await fetch('/api/requests')).text()).slice(0,300)`));
    await D.close?.();
  }
  await A.send('Page.bringToFront');
  await A.pull();
  check(await A.until(`return document.querySelector('#requests .plate')?.textContent===${JSON.stringify(pin)}`), 'approval: numbers match', await A.ev(`return [location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), document.getElementById('requests')?.outerHTML.slice(0,300), (await (await fetch('/api/requests')).text()).slice(0,300), document.querySelector('.view.active')?.id]`));
  check(await A.ev(`const t=document.querySelector('#requests [data-asked]')?.textContent||'';return /Gevraagd/.test(t)&&/wacht tot iemand beslist/.test(t)&&!/Geldig tot/.test(t)`), 'approval: the lid sees when it was asked, no expiry', await A.ev(`return document.querySelector('#requests [data-asked]')?.textContent`));
  await A.click('[data-allow]');
  await B.send('Page.bringToFront');
  check(await B.until(`return document.getElementById('who').textContent.includes('Bas')`, 9000), 'approval: applicant joins');
  await B.size(1280, 900);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('#activeLinks [data-revoke]')`);
  // Right click on a link: revoke from the menu, then confirm on the button.
  const [lx, ly] = await A.ev(`const g=document.querySelector('#activeLinks .grant');g.scrollIntoView({block:'center'});await new Promise(r=>setTimeout(r,50));const r=g.getBoundingClientRect();return [r.x+20,r.y+10]`);
  for (const type of ['mousePressed', 'mouseReleased']) await A.send('Input.dispatchMouseEvent', { type, x: lx, y: ly, button: 'right', buttons: 2, clickCount: 1 });
  items = await A.until(`const m=[...document.querySelectorAll('.ctx button')].map(b=>b.textContent);return m.length?m:null`);
  check((items||[]).some(t => t.startsWith('Kenmerk kopiëren')) && (items||[]).some(t => t.startsWith('Intrekken')), 'links: right click offers copy and revoke', items);
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Intrekken')).click()`);
  await A.click('#activeLinks [data-revoke]');
  check(await A.until(`return (await fetch('/api/invites/'+${JSON.stringify(invite)})).status===404`), 'invite revoked');
  await B.go('/grepen');
  check(await B.until(`return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent.startsWith('ii–V–I in C')&&!o.textContent.includes('alleen'))`), 'member B: pulled band collectie', await B.setNames());
  await B.go('/band/leden');
  check(await B.until(`return document.querySelector('.members').textContent.includes('Anna')`), 'member B: sees Anna in member list');
  // Band profile: a gallery of members with avatar, roles, presence and a "nieuw" badge.
  await B.go('/band');
  check(await B.until(`const c=[...document.querySelectorAll('#bGallery .mcard')];return c.length===2&&c.some(x=>x.textContent.includes('Anna'))&&c.some(x=>x.textContent.includes('Bas'))&&c.every(x=>x.querySelector('.av'))`), 'gallery: both members with an avatar',
    await B.ev(`return document.getElementById('bGallery')?.textContent`));
  check(await B.ev(`return [...document.querySelectorAll('#bGallery .mcard')].every(x=>x.querySelector('.badge')?.textContent==='nieuw')`), 'gallery: new members marked nieuw');
  check(await B.until(`return !!document.querySelector('#bGallery .mcard .ondot')`), 'gallery: online presence');
  check(await B.ev(`return document.querySelector('#bTabs a.on')?.dataset.tab==='overzicht'&&[...document.querySelectorAll('#bTabs a')].map(a=>a.dataset.tab).join()==='overzicht,leden,bandpagina,pot,podium,spullen,instellingen'`), 'band: seven tabs, Overzicht / Leden / Bandpagina / Geld / Podium / Spullen / Instellingen (I09: Video\'s live in Opnames)', await B.ev(`return [...document.querySelectorAll('#bTabs a')].map(a=>a.dataset.tab).join()`));
  // The band tabs (16 Dec): never cut off from 701 px. At each width every tab is wholly inside the bar, or the bar
  // scrolls (fading at the edge that has more) with the current tab in view; no tab is wider than its label.
  const tabsFit = w => B.ev(`await new Promise(r=>setTimeout(r,250));const n=document.getElementById('bTabs'),nb=n.getBoundingClientRect(),as=[...n.querySelectorAll('a')];
    const on=n.querySelector('a.on').getBoundingClientRect(),scroll=n.scrollWidth>n.clientWidth+1;
    const clipped=as.filter(a=>a.scrollWidth>a.clientWidth+1).map(a=>a.dataset.tab);
    const outside=scroll?[]:as.filter(a=>{const r=a.getBoundingClientRect();return r.left<nb.left-1||r.right>nb.right+1}).map(a=>a.dataset.tab);
    return {w:${w},bar:Math.round(nb.width),scroll,clipped,outside,onIn:on.left>=nb.left-1&&on.right<=nb.right+1,fade:!scroll||n.classList.contains('fade-r')||n.classList.contains('fade-l'),page:document.documentElement.scrollWidth<=innerWidth}`);
  for (const [w, h] of [[768, 1024], [1366, 860]]) {
    await B.size(w, h);
    for (const t of ['/band/instellingen', '/band/spullen', '/band']) {
      await B.go(t);
      const f = await tabsFit(w);
      check(f && !f.clipped.length && !f.outside.length && f.onIn && f.fade && f.page, `band tabs: seven tabs, none cut off at ${w}px (${t})`, f);
      if (process.env.E2E_SHOTS && (w === 390 || w === 1366)) await B.shot(`${process.env.E2E_SHOTS}/bandtabs-${w}${t === '/band' ? '' : '-' + t.split('/').pop()}.png`);
    }
  }
  check(await B.ev(`const a=document.querySelector('#bTabs a[data-tab=instellingen]');return a.getAttribute('aria-label')==='Bandinstellingen'&&a.textContent.trim()==='Instellingen'`), 'band tabs: "Instellingen", read out as Bandinstellingen');
  // U92 (UX §4ad, U78 M8): up to 700 px the strip gives way. /band lists the sections under the readiness
  // line, one row per tab with a live summary; a section opens with "‹ Band" and its name, the header folded.
  // Nothing on these pages scrolls sideways.
  // The page, the view and every strip in it that scrolls sideways (the old tab strip was one).
  const sideways = `const v=document.getElementById('vBand'),strips=[...v.querySelectorAll('*')].filter(e=>e.offsetWidth&&e.scrollWidth>e.clientWidth+1&&/auto|scroll/.test(getComputedStyle(e).overflowX)).map(e=>e.id||e.className);
    return document.documentElement.scrollWidth<=innerWidth+1&&v.scrollWidth<=v.clientWidth+1&&!strips.length||{page:document.documentElement.scrollWidth,view:v.scrollWidth,strips}`;
  for (const [w, h] of [[320, 640], [360, 780], [390, 844]]) {
    await B.size(w, h);
    await B.go('/band');
    const l = await B.until(`const n=document.getElementById('bSecs');if(!n?.offsetWidth)return null;const rows=[...n.querySelectorAll('a.secrow')],sum=k=>n.querySelector('[data-sum='+k+']')?.textContent||'';
      if(!/^In kas /.test(sum('pot'))||!/podium|input|leeg/i.test(sum('podium'))||!/ding|Nog niets/.test(sum('spullen')))return null;
      return {strip:document.getElementById('bTabs').offsetWidth,rows:rows.map(r=>r.dataset.tab).join(),sums:rows.map(r=>r.dataset.tab+': '+sum(r.dataset.tab)),
        h:Math.min(...rows.map(r=>r.offsetHeight)),back:!!document.getElementById('bBack')?.offsetWidth,head:!!document.querySelector('#bBand .bhead')?.offsetWidth,
        tiles:[...document.querySelectorAll('#bProf .tgrid>.tile')].filter(t=>t.offsetWidth).map(t=>t.id).join()}`, 10000);
    check(l && l.strip === 0 && l.rows === 'leden,bandpagina,pot,podium,spullen,instellingen' && l.h >= 44 && !l.back && l.head && /^leden: \d+ (lid|leden)/.test(l.sums[0]),
      `band ${w}px: a section list instead of the tab strip, a live line per row, rows of 44 px or more`, l);
    check(l && !/bRelTile|bPlanTile/.test(l.tiles), `band ${w}px: the tiles the list already answers (Releases, Plan en opslag) step aside`, l?.tiles);
    { const x = await B.ev(sideways); check(x === true, `band ${w}px: /band scrolls nowhere sideways`, x) }
    if (process.env.E2E_SHOTS && w === 390) await B.shot(`${process.env.E2E_SHOTS}/band-secties-390.png`);
  }
  await B.ev(`document.querySelector('#bSecs a[data-tab=spullen]').click()`);
  const sec = await B.until(`return location.pathname.endsWith('/band/spullen')&&document.getElementById('bBack')?.offsetWidth&&!document.getElementById('bSecs').offsetWidth&&document.querySelector('#bGear #gearNew')?{title:document.querySelector('#bBack h2').textContent,back:document.querySelector('#bBack a').textContent.trim(),head:document.querySelector('#bBand .bhead').offsetWidth,gear:!!document.querySelector('#bGear #gearNew')}:null`, 8000);
  check(sec && sec.title === 'Spullen' && sec.back === 'Band' && sec.head === 0 && sec.gear, 'band 390px: a row opens its section with "‹ Band", the header folded', sec);
  { const x = await B.ev(sideways); check(x === true, 'band 390px: Spullen scrolls nowhere sideways', x) }
  await B.click('#bBack a');
  check(await B.until(`return ${JSON.stringify('/band')}===location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')&&document.getElementById('bSecs')?.offsetWidth>0`), 'band 390px: ‹ Band returns to the list');
  for (const t of ['/band/leden', '/band/instellingen', '/band/geld', '/band/podium', '/band/bandpagina']) {
    await B.size(360, 780); await B.go(t);
    const d = await B.until(`return document.getElementById('bBack')?.offsetWidth>0&&!document.getElementById('bSecs').offsetWidth?document.querySelector('#bBack h2')?.textContent:null`, 8000);
    check(!!d, `band 360px: the deep link ${t} opens the section directly, with its back row`, d);
    await sleep(400);
    { const x = await B.ev(sideways); check(x === true, `band 360px: ${t} scrolls nowhere sideways`, x) }
  }
  await B.size(1366, 860); await B.go('/band');
  check(await B.until(`return document.getElementById('bTabs').offsetWidth>0&&!document.getElementById('bSecs').offsetWidth&&!document.getElementById('bBack').offsetWidth`), 'band 1366px: the tabs stay, no section list or back row');
  await B.size(390, 844); await B.go('/band');
  // The old tabs land on their sections: the parent tab, the new URL with an anchor, scrolled there.
  for (const [old, to, sec] of [['/band/kroniek', '/band', 'kroniek'], ['/band/afspraken', '/band/leden', 'afspraken'], ['/band/leerlijst', '/band/leden', 'leerlijst']]) {
    await B.go(old);
    // The section's own content has loaded and the view has scrolled to it (it may settle for a moment).
    const at = `const s=document.getElementById('${sec}'),v=document.getElementById('vBand');if(!s||s.hidden||!s.querySelector('.bpane')?.childElementCount)return null;const t=s.getBoundingClientRect().top-v.getBoundingClientRect().top;
      return {path:location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''),hash:location.hash,tab:document.querySelector('#bTabs a.on')?.dataset.tab,top:Math.round(t),st:Math.round(v.scrollTop),max:v.scrollHeight-v.clientHeight,empty:s.hasAttribute('data-empty'),scrolled:s.hasAttribute('data-empty')?v.scrollTop<=2:t>=-2&&(t<200||v.scrollTop>=v.scrollHeight-v.clientHeight-2)}`; // at the top, or the page ends below it; an empty section (Werklijsten with none given, M54) stays out of sight and Leden opens at its top
    const r = await B.until(`const r=await (async()=>{${at}})();return r?.scrolled?r:null`, 8000) || await B.ev(at);
    check(r && r.path === to && r.hash === '#' + sec && r.tab === (to === '/band' ? 'overzicht' : 'leden') && r.scrolled, `band tabs: ${old} opens ${to}#${sec}, scrolled to the section`, r);
  }
  await B.go('/band/leden#bezetting');
  check(await B.until(`return document.querySelector('#bezettingH')?.innerText.includes('Wie speelt wat')`,2500),'band roles have a question musicians recognise');
  await B.go('/band/podiumplan');
  check(await B.until(`return location.pathname.endsWith('/band/podiumplan')&&document.querySelector('#bTabs a.on')?.dataset.tab==='podium'&&!!document.querySelector('#bPodium #bPlot:not([hidden])')`), 'band tabs: /band/podiumplan is the Podiumplan tab');
  check(await B.ev(`return !!document.querySelector('#kroniek')?.hidden&&!document.getElementById('bTabs').hidden`), 'band tabs: Podiumplan keeps the tab bar, the other sections hide');

  for(const w of [390,1440]){
    await B.size(w,w===390?844:900);
    check(await B.ev(`const items=[...document.querySelectorAll('.pppal [data-add]')];return items.length>0&&items.every(b=>['mic','monitor','di','versterker','stroom','overig','persoon'].includes(b.dataset.add))`),'equipment palette avoids duplicate role spots at '+w);
  }
  await B.size(390,844);
  // U40d (UX §4ad): Bandpagina holds everything others see, Leden starts with what waits,
  // Instellingen is the row pattern of Ik in five groups. B is a lid, on a phone first.
  const rel = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
  const fitsNow = `document.scrollingElement.scrollWidth<=innerWidth+1`;
  await B.go('/band#bPageBox');
  check(await B.until(`return ${rel}==='/band/bandpagina'&&document.querySelector('#bTabs a.on')?.dataset.tab==='bandpagina'&&!document.getElementById('bPageBox').hidden`), 'bandpagina: the old /band#bPageBox opens the Bandpagina tab');
  await B.go('/band/bandpagina'); // a fresh visit, not scrolled to an anchor
  const bp = await B.until(`const s=document.getElementById('bpState');if(!s||s.hidden||!document.getElementById('opdebandpagina'))return null;
    const order=['bpState','kanaal','uitgaven','bPageBox','gevonden'].map(id=>document.getElementById(id));
    const k=document.getElementById('kanaal'),post=k?.querySelector('#bPost'),kr=k?.getBoundingClientRect();
    return {head:k.querySelector('h3')?.textContent.trim(),state:s.textContent.trim(),edit:!!document.querySelector('#bPageBox #overdeband [data-bp=edit][data-blk=hero]'),
      post:post?.textContent.trim()==='Bericht plaatsen'&&post.getAttribute('aria-controls')==='bChannelPanel',kanaalTop:kr&&kr.top<innerHeight,order:order.every((e,i)=>!i||order[i-1].compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING),
      gids:!!document.querySelector('#gevonden #bGids'),fits:${fitsNow}}`, 8000);
  check(bp && bp.head==='Berichten van de band' && /Alleen voor ingelogde bands/.test(bp.state) && bp.edit && bp.post && bp.kanaalTop && bp.order && bp.gids && bp.fits, 'bandpagina (390): state line, Berichten van de band with Bericht plaatsen above the fold, Releases, the page edited in place with a pencil on its hero, Gevonden worden, fitting', bp);
  // The composer opens in place on Bandpagina.
  await B.click('#bPost');
  check(await B.until(`return ${rel}==='/band/bandpagina'&&document.activeElement?.closest('#kanaal #knCompose')!=null`, 8000), 'bandpagina: Bericht plaatsen opens the channel with the composer focused');
  await B.go('/band/instellingen#bandgids');
  check(await B.until(`return ${rel}==='/band/bandpagina'&&!!document.querySelector('#gevonden #tProfile [name=listed]')`, 8000), 'bandpagina: the old /band/instellingen#bandgids lands on Gevonden worden');
  if (process.env.E2E_SHOTS) await B.shot(`${process.env.E2E_SHOTS}/bandpagina-390.png`);
  // W57 (W50's affordance walk): the state line is not a click target (only its copy button is), and
  // Mijn foto erbij looks tappable only when its tick can be used; Statistiek's month bars take a
  // pointer, focus and Enter, which reads the month out on a phone.
  for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
    await B.size(w, w === 390 ? 844 : 900);
    await B.go('/band/bandpagina');
    await B.until(`return !!document.getElementById('bpPhotoRow')&&!document.getElementById('bpState')?.hidden`, 8000);
    await B.ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`); await sleep(150);
    const a = await B.ev(`const s=document.getElementById('bpState'),r=document.getElementById('bpPhotoRow'),i=document.getElementById('bpPhoto');return {stateClick:typeof s.onclick==='function',stateCursor:getComputedStyle(s).cursor,dis:i.disabled,rowCursor:getComputedStyle(r).cursor,focusable:!i.disabled&&i.tabIndex>=0}`);
    check(!a.stateClick && /^(auto|default|text)$/.test(a.stateCursor) && (a.dis ? a.rowCursor === 'default' : a.rowCursor === 'pointer' && a.focusable), `W57 bandpagina ${w} ${theme}: the state line has no click of its own, Mijn foto erbij is tappable only when its tick works`, a);
    if (process.env.E2E_SHOTS) { await B.ev(`document.getElementById('bpPhotoRow').scrollIntoView({block:'center'})`); await sleep(150); await B.shot(`${process.env.E2E_SHOTS}/w57-bandpagina-photo-${w}-${theme}.png`); await B.ev(`scrollTo(0,0)`); await sleep(100); await B.shot(`${process.env.E2E_SHOTS}/w57-bandpagina-state-${w}-${theme}.png`) }
    await B.go('/band/statistiek');
    await B.until(`return !!document.querySelector('.stchart g.stbar')`, 8000);
    await B.ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`); await sleep(150);
    const st = await B.ev(`const b=[...document.querySelectorAll('.stchart g.stbar')].at(-1);b.focus();document.querySelector('.stread').textContent='';b.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));const o=document.querySelector('.stread');return {n:document.querySelectorAll('.stchart g.stbar').length,cursor:getComputedStyle(b).cursor,tab:b.tabIndex,focused:document.activeElement===b,read:o.textContent===b.getAttribute('aria-label'),shown:getComputedStyle(o).display!=='none'}`);
    check(st.n >= 6 && st.cursor === 'pointer' && st.tab === 0 && st.focused && st.read && st.shown === (w === 390), `W57 statistiek ${w} ${theme}: a month bar takes a pointer, focus and Enter (the readout on a phone)`, st);
    if (process.env.E2E_SHOTS) { await B.ev(`document.querySelector('.stchart').scrollIntoView({block:'center'})`); await sleep(150); await B.shot(`${process.env.E2E_SHOTS}/w57-statistiek-${w}-${theme}.png`) }
    await B.ev(`delete document.documentElement.dataset.theme`);
  }
  await B.size(390, 844);
  await B.go('/band/leden');
  // Persona audit 23 Dec (S50, UX §4ad): Noor opens Leden to see or invite people, so the page reads Wacht op jullie,
  // the members with Uitnodigen and Links en zoeken, then Wie speelt wat and Vaste crew (its copy speaks to the lid).
  const lnCheck = `const g=id=>document.getElementById(id);if(!g('ledenlijst')||!g('activeLinks')||!g('bCrewSeats')?.querySelector('.crewActions'))return null;
    const order=['wacht','ledenlijst','uitnodigen','links','bezetting','vastecrew','afspraken','leerlijst'].map(g);
    const v=g('vBand').getBoundingClientRect(),h=g('ledenlijstH').getBoundingClientRect();
    return {wacht:getComputedStyle(g('wacht')).display,chip:getComputedStyle(document.querySelector('.lnjump a[href$="#wacht"]')).display,chips:[...document.querySelectorAll('.lnjump a')].filter(a=>a.offsetParent).map(a=>a.textContent.trim()),
      order:order.every((e,i)=>e&&(!i||order[i-1].compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING)),links:!!g('links').contains(g('activeLinks'))&&g('ledenlijst').contains(g('uitnodigen'))&&g('uitnodigen').compareDocumentPosition(document.querySelector('#ledenlijst .members'))&Node.DOCUMENT_POSITION_FOLLOWING,
      membersFirst:h.top>=v.top-2&&h.bottom<=Math.min(innerHeight,v.bottom),crewToLid:/jullie/.test(g('bCrewSeats').querySelector('p')?.textContent??'')&&!/^Je ziet/.test(g('bCrewSeats').querySelector('p')?.textContent??''),
      toegang:g('lnToegang')?.textContent.includes('Wie uitnodigt, beslist')&&g('lnToegang').querySelector('a')?.getAttribute('href').endsWith('/band/instellingen#toegang'),fits:${fitsNow}}`;
  const ln = await B.until(lnCheck, 8000);
  check(ln && ln.wacht === 'none' && ln.chip === 'none' && ln.chips.join() === 'Leden,Links en zoeken,Bezetting,Bandregels,Werklijsten' && ln.order && ln.links && ln.toegang && ln.fits,
    'leden (390): nothing waits so no Wacht op jullie; the members with Uitnodigen, Links en zoeken, then Wie speelt wat and Vaste crew; chips in that order; a Toegang line', ln);
  check(ln && ln.membersFirst && ln.crewToLid, 'leden (390): the members heading in the first screen, not below the crew; Vaste crew explains itself to the lid', ln);
  // S50 visual review: Leden at 390 and 1440, light and dark, the first screen and the line-up further down.
  if (process.env.E2E_SHOTS) {
    for (const [w, h] of [[390, 844], [1440, 900]]) for (const theme of ['light', 'dark']) {
      await B.size(w, h);
      await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await B.go('/band/leden'); await B.until(lnCheck, 8000); await sleep(300);
      await B.shot(`${process.env.E2E_SHOTS}/s50-leden-${w}-${theme}.png`);
      await B.ev(`document.getElementById('bezetting').scrollIntoView()`); await sleep(300);
      await B.shot(`${process.env.E2E_SHOTS}/s50-leden-${w}-${theme}-bezetting.png`);
    }
    await B.send('Emulation.setEmulatedMedia', { features: [] });
    await B.size(390, 844);
  }
  // U81: each member row is one tap target (face, name, roles, tier as a word); the tier chip and Uit de band halen live in the member's card.
  const rows = await B.until(`const l=[...document.querySelectorAll('#bLeden .members li')];if(l.length<2)return null;
    return {n:l.length,ctl:l.map(li=>li.querySelectorAll('button,a,input,select').length),words:l.every(li=>!!li.querySelector('.mtier .tierpill,.mtier [data-memoriam]')),
      inline:document.querySelectorAll('#bLeden .members [data-tier],#bLeden .members [data-rm],#bLeden .members [data-until-of]').length,fits:l.every(li=>li.getBoundingClientRect().right<=innerWidth+1)}`);
  check(rows && rows.ctl.every(n => n === 1) && rows.words && !rows.inline && rows.fits, 'leden (390): one tap target per member, the tier as a word, no inline tier or remove controls', rows);
  await B.ev(`[...document.querySelectorAll('#bLeden .members [data-person]')].find(b=>b.textContent.includes('Anna')).click()`);
  const crd = await B.until(`const b=document.getElementById('inspB');if(!b.querySelector('.mcardp'))return null;
    return {title:document.getElementById('inspT').textContent,tiers:b.querySelectorAll('[data-tier-seg] [data-tier]').length,rm:!!b.querySelector('[data-rm]'),leave:[...b.querySelectorAll('[data-ci]')].some(x=>x.textContent.includes('Anna vertrekt')),fits:b.scrollWidth<=b.clientWidth+1}`);
  check(crd && crd.title === 'Anna' && crd.tiers === 4 && crd.rm && crd.leave && crd.fits, 'leden (390): the row opens the card with Soort lid, Anna vertrekt… and Uit de band halen', crd);
  await B.ev(`document.getElementById('inspX').click()`);
  await B.go('/band/instellingen');
  const set = await B.until(`const j=[...document.querySelectorAll('#bJump a')];if(!j.length)return null;return {jump:j.filter(a=>a.offsetParent).map(a=>a.dataset.jump).join(),groups:[...document.querySelectorAll('#bGroups .sgroup')].filter(g=>g.offsetParent).length,fits:${fitsNow}}`);
  check(set && set.jump === 'band,toegang,plan,gegevens,ingrijpend' && set.groups === 0 && set.fits, 'instellingen (390): a list of five groups, Ingrijpend last', set);
  await B.click('#bJump a[data-jump=toegang]');
  check(await B.until(`const g=[...document.querySelectorAll('#bGroups .sgroup')].filter(g=>g.offsetParent).map(g=>g.dataset.group);return location.hash==='#toegang'&&g.join()==='toegang'&&!document.querySelector('#bJump').offsetParent&&!!document.querySelector('[data-row=nieuweleden] .srv')?.textContent.includes('Wie uitnodigt')`), 'instellingen (390): Toegang opens as its own page, with its current value');
  await B.click('#bGroups .sgroup[data-group=toegang] .sgback');
  check(await B.until(`return !location.hash&&!!document.querySelector('#bJump').offsetParent`), 'instellingen (390): back to the list of groups');
  await B.size(1280, 900); await B.go('/band/instellingen');
  const wide = await B.until(`const g=[...document.querySelectorAll('#bGroups .sgroup')].filter(g=>g.offsetParent);const v=document.getElementById('bPlanVal')?.textContent.trim();if(g.length<5||!v||v==='…')return null;
    return {groups:g.map(x=>x.dataset.group).join(),jump:!!document.getElementById('bJump').offsetParent,danger:g.at(-1).classList.contains('sgdanger'),plan:v,folded:document.querySelector('[data-row=plan] .sred').hidden,export:!!document.querySelector('[data-row=exporteren] #bExport'),code:!!document.querySelector('#bConf #codeForm')}`, 8000);
  check(wide && wide.groups === 'band,toegang,plan,gegevens,ingrijpend' && !wide.jump && wide.danger && / · [0-9]/.test(wide.plan) && wide.folded && wide.export && !wide.code,
    'instellingen (1280): five groups without a jump list, Ingrijpend last; Plan folded behind "{plan} · {used}"; Exporteren; no Code of link invoeren', wide);
  if (process.env.E2E_SHOTS) await B.shot(`${process.env.E2E_SHOTS}/bandinstellingen-1280.png`);
  await B.go('/band/instellingen#plan');
  check(await B.until(`const r=document.querySelector('[data-row=plan]');return r&&!r.querySelector('.sred').hidden&&!!r.querySelector('#plan [data-plan-label]')`, 8000), 'instellingen: #plan unfolds Plan en gebruik');
  await B.size(1280, 900); await B.go('/band');
  // A presence update replaces the gallery, so re-read the live card after
  // scrolling. A detached card would return a zero rect and click (0,0).
  const annaCard = `[...document.querySelectorAll('#bGallery .mcard')].find(x=>x.textContent.includes('Anna'))`;
  const point = await B.until(`const c=${annaCard};if(!c)return false;
    c.scrollIntoView({block:'center',behavior:'instant'});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const live=${annaCard};if(!live)return false;
    const r=live.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
    return r.width>0 && r.height>0 && live.contains(document.elementFromPoint(x,y)) && [x,y]`);
  if (!point) throw Error('Anna’s member card is not reachable at its centre');
  const [cx, cy] = point;
  for (const type of ['mousePressed', 'mouseReleased']) await B.send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: 'right', buttons: 2, clickCount: 1 });
  items = await B.until(`const m=[...document.querySelectorAll('.ctx button')].map(b=>b.textContent);return m.length?m:null`);
  check(['Profiel bekijken', 'Naam kopiëren', 'Uit de band halen'].every(l => (items||[]).some(t => t.startsWith(l))), 'gallery: right click on a member', items);
  await B.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Profiel bekijken')).click()`);
  check(await B.until(`return document.getElementById('inspT').textContent==='Anna'&&document.getElementById('inspB').textContent.includes('Rollen')`), 'gallery: member profile in the inspector');
  await B.ev(`document.getElementById('inspX').click()`);

  // Planner: A can on an evening, B sees it; a covered required role turns it green; plan a gig.
  const day = await A.ev(`const d=new Date();d.setDate(d.getDate()+3);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  const cell = `.pday[data-day="${day}"] .pp[data-part=avond]`;
  await A.send('Page.bringToFront');
  await A.go('/planner/' + day.slice(0, 7));
  check(await A.until(`return document.querySelectorAll('.pday').length>=7&&document.querySelector('[data-nav=planner]').classList.contains('on')`), 'planner: month grid');
  // The date opens the day; the answer is a choice there too (a part flips it, S74).
  await A.click(`.pday[data-day="${day}"] .dn`);
  await A.until(`return !!document.querySelector('#inspB .plpart[data-part=avond] .plmine [data-ans=kan]')`);
  await A.click('#inspB .plpart[data-part=avond] .plmine [data-ans=kan]');
  check(await A.until(`const p=await (await fetch('/api/planner?from=${day}&to=${day}')).json();return p.availability.length===1&&p.availability[0].answer==='kan'`), 'planner: tap the day, Kan = kan');
  await B.send('Page.bringToFront');
  await B.go('/planner/' + day.slice(0, 7));
  check(await B.until(`return document.querySelector(${JSON.stringify(cell + ' .cnt')})?.textContent==='1/2'`), 'planner: B sees that A can', await B.ev(`return document.querySelector(${JSON.stringify(cell)})?.textContent`));
  check(!(await B.ev(`return document.querySelector(${JSON.stringify(cell)}).classList.contains('ok')`)), 'planner: not everyone can, not green');
  // U80: Bas's first planner visit. Anna's tap is history from before it, so
  // there is no change list and no highlight; the header is the month, its
  // arrows and the Filter button (G24; Statistiek lives in Band,
  // the agenda link in Ik → Agenda). Hints follow the pointer. On a phone the
  // Agenda strip (Komend · Maand · Setlijsten, U85) sits above it: navigation
  // between places, not a planner control, so it is not counted. A lid also
  // has Delen beside Meerdere dagen (G18: Datum prikken).
  check(await B.ev(`return !document.querySelector('.plchg')&&!document.querySelector('#plGrid .pp.new')`), 'planner: a first visit shows no change list', await B.ev(`return document.querySelector('.plchg')?.textContent`));
  const plCount = `const g=document.getElementById('plGrid').getBoundingClientRect().top;return [...document.querySelectorAll('#vPlan :is(button,a[href],summary,input,select)')].filter(e=>!e.closest('.agseg,.helpbox')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom<=g+1}).map(e=>(e.getAttribute('aria-label')||e.textContent).trim().slice(0,20))`;
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await B.size(w, h); await sleep(250);
    const c = await B.ev(plCount);
    check(c.length === 7 && c.includes('Meerdere dagen') && c.includes('Datum prikken') && c.some(x => x.startsWith('Filter')) && !(await B.ev(`return !!document.querySelector('#plHead :is([data-a=stats],[data-a=feed],.plrolesd)')`)), `planner ${w}: ${c.length} controls above the grid, Filter beside Datum prikken, no roles block, Statistiek or Agenda`, c.join(' | '));
  }
  await B.size(1280, 900);
  const pointer = fine => B.ev(`window.__mm??=window.matchMedia;window.matchMedia=q=>q==='(hover:hover) and (pointer:fine)'?{matches:${fine},media:q,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}:window.__mm.call(window,q);document.querySelector('#plHead [data-a=prev]').click();document.querySelector('#plHead [data-a=next]').click()`);
  await pointer(false);
  check(await B.until(`const l=document.querySelector(${JSON.stringify(cell)})?.getAttribute('aria-label')||'';return l.includes('Tik om je antwoord te wisselen')&&!/rechtsklik/i.test(l+document.querySelector('.dn').dataset.tip)`), 'planner, touch: "Tik om je antwoord te wisselen" (S74), no right-click hint', await B.ev(`return document.querySelector(${JSON.stringify(cell)})?.getAttribute('aria-label')`));
  await pointer(true);
  check(await B.until(`return (document.querySelector(${JSON.stringify(cell)})?.getAttribute('aria-label')||'').includes('Klik om je antwoord te wisselen, rechtsklik voor het vorige')`), 'planner, mouse: a click flips the answer, a right click steps back (S74)');
  await B.ev(`window.matchMedia=window.__mm`);
  await A.send('Page.bringToFront');
  // Roles live in the profile (header name); the planner shows them read-only.
  check(!(await A.ev(`return !!document.querySelector('#plHead [data-role]')`)), 'planner: own roles are not edited here');
  await A.click('nav.rail a[data-nav=ik]');
  check(await A.until(`return document.querySelector('#ikTabs a.on[data-tab=instellingen]')?.offsetWidth>0`), 'Ik returns to the last settings tab');
  await A.click('#ikTabs a[data-tab=overzicht]');
  await A.until(`return document.querySelector('#ikOverview .ovpic')?.offsetWidth>0`);
  await A.click('#ikOverview .ovpic');
  await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/ik/profiel'&&document.querySelector('#ikProfile [data-prole="zang"]')?.offsetWidth>0`);
  await A.click('[data-prole="zang"]');
  await A.until(`return document.querySelector('[data-prole="zang"]')?.classList.contains('on')`);
  await A.go('/planner/' + day.slice(0, 7));
  // G24: a role someone plays is a Gedekt chip in the planner's filter.
  await A.until(`return !!document.querySelector('#plHead [data-a=filter]')`);
  await A.click('#plHead [data-a=filter]');
  check(await A.until(`return !!document.querySelector('#plFilter [data-frole="zang"]')`), 'profile: role edit shows in the planner\'s filter (Gedekt: zang)',
    await A.ev(`return [...document.querySelectorAll('#plFilter [data-frole]')].map(b=>b.dataset.frole).join()`));
  await A.click('#plFilter [data-a=fdone]');
  await A.go('/ik/profiel');
  // Avatar: no picture yet = initials; upload one (downscaled in the page) = an <img> everywhere.
  check(await A.ev(`return document.querySelector('#whoBtn span.av')?.textContent==='A'`), 'avatar: initials before upload');
  await A.ev(`const c=document.createElement('canvas');c.width=600;c.height=400;const g=c.getContext('2d');g.fillStyle='#e2462c';g.fillRect(0,0,600,400);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'me.png',{type:'image/png'}));
    const i=document.getElementById('prFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const i=document.querySelector('#whoBtn img.av');return i&&i.complete&&i.naturalWidth===256&&document.querySelector('#ikProfile img.prav')`), 'avatar: upload shows an <img> (256 px)',
    await A.ev(`return document.getElementById('who').innerHTML.slice(0,300)`));
  // Foto maken next to Foto kiezen: the front camera for a member picture.
  check(await A.ev(`const b=document.querySelector('#ikProfile [data-p=take]'),i=document.getElementById('prCam');return b?.textContent.trim()==='Foto maken'&&b.previousElementSibling?.dataset.p==='pick'&&i?.getAttribute('capture')==='user'&&i.accept==='image/*'&&i.hidden`),
    'camera: Foto maken next to Foto kiezen, with a front-camera capture input', await A.ev(`return document.querySelector('#ikProfile .prhead')?.innerHTML.slice(0,600)`));
  await A.send('Page.bringToFront');
  const av0 = await A.ev(`return (await (await fetch('/api/me')).json()).avatar`);
  await A.click('#ikProfile [data-p=take]');
  check(await A.until(CAM_OPEN, 10000), 'camera (desktop): a webcam window with the live camera', await A.ev(`return document.getElementById('camDlg')?.textContent`));
  check(await A.ev(`return document.querySelector('#camDlg .camv').classList.contains('mirror')&&document.querySelector('#camDlg h2').textContent.includes('Foto maken')`), 'camera: the front camera is shown mirrored');
  await shots(A, 'camera-webcam');
  await A.click('#camDlg [data-c=snap]');
  check(await A.until(CAM_SHOT), 'camera: a frame taken, with Opnieuw and Gebruiken');
  await shots(A, 'camera-taken');
  await A.click('#camDlg [data-c=again]');
  check(await A.until(`const d=document.getElementById('camDlg');return !d.querySelector('video').hidden&&d.querySelector('canvas').hidden&&!d.querySelector('[data-c=snap]').hidden&&d.querySelector('[data-c=use]').hidden`), 'camera: Opnieuw goes back to the camera');
  await A.click('#camDlg [data-c=snap]');
  await A.until(CAM_SHOT);
  await A.click('#camDlg [data-c=use]');
  check(await A.until(CAM_GONE), 'camera: Gebruiken closes the window and the camera stops');
  check(await A.until(`const a=(await (await fetch('/api/me')).json()).avatar;return a>0&&a!==${av0}&&document.querySelector('#whoBtn img.av')?.naturalWidth===256`, 8000), 'camera: the frame becomes the picture (same square shrink and upload)');
  // Cancel stops the camera too.
  await A.click('#ikProfile [data-p=take]');
  await A.until(CAM_OPEN, 10000);
  await A.click('#camDlg [data-c=cancel]');
  check(await A.until(CAM_GONE), 'camera: Annuleren closes and stops the camera');
  // No permission: a short message, and Foto kiezen still works.
  await A.ev(`window.__gum=navigator.mediaDevices.getUserMedia;navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'))`);
  await A.click('#ikProfile [data-p=take]');
  check(await A.until(`const d=document.getElementById('camDlg');return d?.open&&d.querySelector('.camerr').textContent.includes('Geen toegang tot de camera')&&!d.querySelector('[data-c=pick]').hidden&&d.querySelector('[data-c=snap]').hidden&&d.querySelector('.camv').hidden`),
    'camera denied: a short Dutch message and Foto kiezen', await A.ev(`return document.getElementById('camDlg')?.textContent`));
  await shots(A, 'camera-denied');
  await A.ev(PICK_SPY);
  await A.click('#camDlg [data-c=pick]');
  check(await A.until(`return !document.getElementById('camDlg')&&window.__clicked.includes('prFile')`), 'camera denied: Foto kiezen opens the ordinary file picker');
  await A.ev(`navigator.mediaDevices.getUserMedia=window.__gum`);
  // Phone or iPad: the camera app through the capture input, no webcam window.
  await A.ev(TOUCH); await A.ev(PICK_SPY);
  await A.click('#ikProfile [data-p=take]');
  check(await A.until(`return window.__clicked.join()==='prCam'`) && !(await A.ev(`return !!document.getElementById('camDlg')`)), 'camera (touch): Foto maken opens the capture input, not the webcam window');
  const av1 = await A.ev(`return (await (await fetch('/api/me')).json()).avatar`);
  await A.ev(`const c=document.createElement('canvas');c.width=480;c.height=640;const g=c.getContext('2d');g.fillStyle='#2f9e44';g.fillRect(0,0,480,640);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg'));const dt=new DataTransfer();dt.items.add(new File([b],'image.jpg',{type:'image/jpeg'}));
    const i=document.getElementById('prCam');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const a=(await (await fetch('/api/me')).json()).avatar;return a>0&&a!==${av1}`, 8000), 'camera (touch): the photo from the camera app becomes the picture');
  await A.ev(NO_TOUCH); await A.ev(PICK_REAL);
  await shots(A, 'camera-profile');
  await A.go('/planner/' + day.slice(0, 7));
  check(await A.until(`return !!document.querySelector(${JSON.stringify(cell + ' .plcf img.av')})`), 'avatar: planner cell shows who can',
    await A.ev(`return document.querySelector(${JSON.stringify(cell)})?.innerHTML.slice(0,400)`));
  // One button confirms the whole schedule, any time.
  check(await A.ev(`return document.querySelector('#plHead [data-a=confirmAll]')?.textContent.includes('Alles klopt nog')&&document.querySelector('#plHead [data-a=confirmAll]')?.dataset.tip.includes('Beschikbaarheid bevestigen')&&document.getElementById('plConfAt').textContent.includes('nog nooit')`), 'planner: confirm button always there');
  check(await A.ev(`return !document.querySelector('[data-a=confirmAll]').closest('details') && document.querySelector('[data-a=confirmAll]').checkVisibility()`), 'the schedule can be confirmed outside the folded roles');
  await A.click('#plHead [data-a=confirmAll]');
  check(await A.until(`return document.getElementById('plConfAt')?.textContent.startsWith('Laatst bevestigd ')`), 'planner: shows when last confirmed', await A.ev(`return document.getElementById('plConfAt')?.textContent`));
  // The standing line-up (K47, UX §4as) replaced Vereist: one part, zang, played by the member who can.
  await A.ev(`const me=(await (await fetch('/api/me')).json()).id;await fetch('/api/planner/lineup',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({slots:[{role:'zang',member:me}]})})`);
  await A.go('/planner/' + day.slice(0, 7));
  check(await A.until(`return document.querySelector(${JSON.stringify(cell)})?.classList.contains('ok')`), 'planner: every part of the line-up played, green');
  await A.click(`.pday[data-day="${day}"] .dn`);
  await A.until(`return !!document.querySelector('#inspB .plpart[data-part=avond] [data-a=plan]')`);
  await A.click('#inspB .plpart[data-part=avond] [data-a=plan]');
  await A.ev(`const f=document.getElementById('plForm');f.querySelector('[data-kind=optreden]').click();f.start.value='20:30';f.place.value='Café de Zon';f.requestSubmit()`);
  check(await A.until(`return document.querySelector('#inspB .plev')?.textContent.includes('Café de Zon')`), 'planner: gig planned');
  // Right mouse button on the selected day closes it; on a day part it steps back.
  const right = async (P, sel) => {
    const [x, y] = await P.ev(`const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:"center"});await new Promise(r=>setTimeout(r,50));const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]`);
    for (const type of ['mousePressed', 'mouseReleased']) await P.send('Input.dispatchMouseEvent', { type, x, y, button: 'right', buttons: 2, clickCount: 1 });
  };
  await A.size(1280, 900); // room for the grid next to the inspector
  await right(A, `.pday[data-day="${day}"] .dnn`);
  check(await A.until(`return document.getElementById('insp').hidden&&!document.querySelector('.pday.sel,.pop.ctx')`), 'planner: right-click deselects the day without leaving a menu over the grid');
  const cell2 = `.pday[data-day="${day}"] .pp[data-part=middag]`;
  await right(A, cell2);
  check(await A.until(`const p=await (await fetch('/api/planner?from=${day}&to=${day}')).json();return p.availability.some(a=>a.part==='middag'&&a.answer==='niet')`), 'planner: right-click on an empty day part steps back to kan niet (S74)');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?.click()`);
  check(await A.until(`const p=await (await fetch('/api/planner?from=${day}&to=${day}')).json();return !p.availability.some(a=>a.part==='middag')`), 'planner: Ongedaan maken clears it again');
  await A.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await A.until(`return !document.querySelector('.pop.ctx')`);
  await A.click(`.pday[data-day="${day}"] .dn`);
  await A.until(`return !!document.querySelector('.pday.sel')`);
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
  check(await A.until(`return document.getElementById('insp').hidden&&!document.querySelector('.pday.sel')`), 'planner: Esc deselects the day');
  await B.send('Page.bringToFront'); await B.pull();
  check(await B.until(`const c=document.querySelector(${JSON.stringify(cell)});return c.classList.contains('ok')&&c.querySelector('.evb')?.textContent.includes('Optreden 20:30')`), 'planner: B sees green and the gig', await B.ev(`return document.querySelector(${JSON.stringify(cell)})?.outerHTML.slice(0,300)`));
  await B.click(`.pday[data-day="${day}"] .dn`);
  await B.until(`return !!document.querySelector('#inspB .plkom[data-part=avond] [data-ans=kan]')`);
  await B.click('#inspB .plkom[data-part=avond] [data-ans=kan]');
  check(await B.until(`return document.querySelector(${JSON.stringify(cell + ' .cnt')})?.textContent==='2/2'`), 'planner: B taps the day, Kan in Kom je?, 2/2');
  await B.ev(`document.querySelector('#plLegend .plexpl').open=true`); // the band's link sits under Uitleg (U80)
  await B.click('#plLegend [data-a=feed]'); await B.click('#inspB [data-f=new]');
  const feed = await B.until(`return document.getElementById('plFeedUrl')?.value`);
  const ics = await B.ev(`const r=await fetch(new URL(${JSON.stringify(feed || '')}).pathname);return r.headers.get('content-type')+'|'+await r.text()`);
  check(ics.startsWith('text/calendar') && ics.includes('LOCATION:Café de Zon'), 'planner: calendar feed', ics.slice(0, 200));
  await B.ev(`document.getElementById('inspX').click()`);

  // B's tap after A's visit: A gets a badge, and the cell + list are highlighted on reopening.
  await A.send('Page.bringToFront');
  await A.go('/liedjes');
  // The badge counts only what needs A (U85): B's tap is a change, not A's to-do (both answered the gig).
  await sleep(400);
  check(await A.ev(`return document.getElementById('planBadge').hidden`), 'planner: no badge for B\'s change (only open answers count)', await A.ev(`return document.getElementById('planBadge').outerHTML`));
  await A.click('[data-nav=planner]');
  check(await A.until(`return location.pathname.endsWith('/agenda') && !!document.querySelector('#vAgenda [data-agseg=maand]')`), 'the rail opens Komend before visiting the month');
  await A.click('#vAgenda [data-agseg=maand]');
  check(await A.until(`return document.querySelector(${JSON.stringify(cell)}).classList.contains('new')&&document.querySelector('.plchg')?.textContent.includes('Bas')`), 'planner: change since last visit highlighted', await A.ev(`return document.querySelector('.plchg')?.textContent`));
  // The change list (U51): one row per day part, the names in it; on a phone the folded line stays one line.
  check(await A.ev(`const li=[...document.querySelectorAll('.plchg li')];return li.length===1&&li[0].textContent.includes('Bas')&&/avond:/.test(li[0].textContent)`), 'planner: changes grouped per day part', await A.ev(`return document.querySelector('.plchg ul')?.textContent`));
  await A.size(390, 844); await sleep(250);
  check(await A.ev(`const s=document.querySelector('.plchg summary');return getComputedStyle(s.querySelector('.plsince')).display==='none'&&s.getBoundingClientRect().height<=48&&s.getBoundingClientRect().right<=innerWidth+1`), 'planner, phone: the change line is one line', await A.ev(`return Math.round(document.querySelector('.plchg summary').getBoundingClientRect().height)`));
  await A.size(1280, 900);
  await A.click('[data-a=seen]');
  check(await A.until(`return !document.querySelector('.plchg')&&!document.querySelector('#plGrid .pp.new')`), 'planner: gezien clears the highlights');

  // Joining under an existing name warns first.
  await A.send('Page.bringToFront');
  await A.go('/band/leden'); await A.click('[data-b=inv]');
  const inv2 = await A.until(`return document.querySelector('#bMsg .plate')?.textContent`);
  await C.go('/i/' + inv2);
  await C.type('#inbName', 'anna'); await C.age16(); await C.click('#inbA .pri');
  check(await C.until(`return document.getElementById('inbT').textContent.includes('Ben jij anna?')`), 'join: same name warns', await C.text('#inbT'));
  check(await C.ev(`return document.querySelector('#inbA .pri')?.id==='inbLogin'`), 'join: sign in is the first choice on a duplicate name');
  await C.ev(`[...document.querySelectorAll('#inbA button')].find(b=>b.textContent==='Niet nu').click()`);
  check(await C.ev(`return (await fetch('/api/me')).status`) === 401, 'join: warning did not log in');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('[data-revoke]')`);
  await A.click('[data-revoke]'); await A.click('[data-revoke]');
  await A.until(`return !document.querySelector('[data-revoke]')`);

  // B renames, A pulls.
  await B.go('/grepen'); await B.click('[data-gtab=coll]');
  await selectSet(B, /^ii/); await B.type('#gName', 'Door Bas'); await sleep(1200);
  await A.click('[data-gtab=coll]'); await A.pull();
  check(await A.until(`return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent==='Door Bas')`), 'pull: A sees B\'s rename', await A.setNames());

  // Concurrent edits -> one conflict copy, visible to both.
  await selectSet(A, /^Door Bas$/);
  await A.type('#gName', 'Versie A'); await B.type('#gName', 'Versie B'); await sleep(1500);
  const both = `return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent.includes('(mijn versie)'))`;
  for (let i = 0; i < 20 && !((await A.ev(both)) && (await B.ev(both))); i++) { await A.pull(); await B.pull(); await sleep(400) }
  const an = await A.setNames(), bn = await B.setNames();
  const copies = [...an, ...bn].filter(n => n.includes('(mijn versie)'));
  check(new Set(copies).size === 1 && an.some(n => n.includes('(mijn versie)')) && bn.some(n => n.includes('(mijn versie)')), 'conflict: one "(mijn versie)" copy, visible to both', { an, bn });
  check((await A.sheets()).length === 2, 'conflict: copy also became a band collectie');

  // Short share link, opened anonymously.
  await selectSet(A, /^Versie [AB]$/);
  await A.click('#gShare'); await A.click('#inspB [data-a=link]');
  const link = await A.until(`return document.querySelector('#inspB .code').value`);
  check(/\/s\/[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+$/.test(link), 'share: short /s/ link', link);
  await C.go(link.replace(BASE, ''));
  check((await C.text('#inbT')).includes('collectie met je gedeeld'), 'share: anonymous visitor offered the collectie');
  await C.age16(); await C.ev(`document.querySelector('#inbA .pri').click()`); await sleep(400);
  check(await C.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`) === '/grepen' && (await C.setNames()).some(n => /^Versie [AB]$/.test(n)), 'share: imported for anonymous visitor', await C.setNames());
  check(await C.ev(`return (await fetch('/api/sheets')).status`) === 401, 'share: anonymous has no API access');

  // Legacy code links still import.
  await A.click('#gShare'); await A.click('#inspB [data-a=code]');
  const code = await A.until(`return document.querySelector('#inspB .code').value`);
  check(/^ak2z?-/.test(code), 'legacy: code is ak2 format', code.slice(0, 10));
  await C.go('/#' + code);
  check(await C.until(`return !document.getElementById('inbox').hidden&&document.getElementById('inbT').textContent.includes('collectie met je gedeeld')`), 'legacy: #ak2 hash still imports', await C.ev(`return [location.href, document.getElementById('inbT').textContent]`));

  // Delete propagates.
  await A.ev(`document.getElementById('inspX').click()`);
  const before = (await A.sheets()).length;
  await A.click('#gDel'); await A.click('#gDel');
  check(await A.until(`return (await (await fetch('/api/sheets')).json()).length===${before - 1}`), 'delete: removed on server');
  await B.pull();
  const band = l => l.filter(n => !n.includes('alleen hier')).sort().join('|');
  for (let i = 0; i < 10 && band(await B.setNames()) !== band(await A.setNames()); i++) { await B.pull(); await sleep(300) }
  check(band(await B.setNames()) === band(await A.setNames()), 'delete: B follows', { a: await A.setNames(), b: await B.setNames() });

  // Device link: second device logs in as Anna, no new member.
  await A.go('/ik/account'); await A.until(`return document.querySelector('[data-b=dev]')`);
  await A.click('[data-b=dev]');
  const dev = await A.until(`return document.querySelector('#devMsg a')?.pathname`);
  check(/^\/d\/[2-9A-Z]{8}$/.test(dev), 'device link: short typeable code', dev);
  const D = await page();
  await D.go(dev);
  check((await D.text('#inbT')).includes('inloggen'), 'device link: offers to sign in', await D.text('#inbT'));
  check(await D.ev(`return document.getElementById('inbName').hidden`), 'device link: no name asked');
  await D.age16(); await D.click('#inbA .pri');
  const dme = await D.until(`const r=await fetch('/api/me');return r.ok&&(await r.json())`);
  check(dme && dme.name === 'Anna', 'device link: second device is Anna');
  check((await A.ev(`return (await (await fetch('/api/members')).json()).length`)) === 2, 'device link: no new member');

  // Settings follow the account: set on one device, shown on the other (live, no reload).
  await D.go('/liedjes');
  check(await D.until(`return getComputedStyle(document.documentElement).getPropertyValue('--ak-chord-w').trim()==='400'`), 'settings: second device starts from the account (seeded chordBold)');
  await A.send('Page.bringToFront');
  await A.go('/ik/instellingen');
  await A.click('[data-set=chordColor][data-v=blue]');
  check(await A.until(`const r=await (await fetch('/api/me/settings')).json();return r.settings.chordColor==='blue'`), 'settings: saved to the account');
  check(await A.until(`return document.getElementById('ikSync').textContent.includes('Bewaard in je account')`), 'settings: says it is in the account');
  // (Headless background pages are hidden, so their live channel is closed: open the page again.)
  await D.go('/liedjes');
  check(await D.until(`return getComputedStyle(document.documentElement).getPropertyValue('--ak-chord').trim()==='#1f45c7'`, 9000), 'settings: second device of the same member follows',
    await D.ev(`return [getComputedStyle(document.documentElement).getPropertyValue('--ak-chord'), localStorage.getItem('akkoord.settings'), localStorage.getItem('akkoord.settings.sync'), document.hidden, location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), await (await fetch('/api/me/settings')).text(), await (await fetch('/api/me')).text()]`));
  check(await B.ev(`return (await (await fetch('/api/me/settings')).json()).settings.chordColor===undefined`), 'settings: another member is not affected');
  // Device override: stage letters only on this device; the account value elsewhere is untouched.
  await D.send('Page.bringToFront');
  await D.size(390, 844);
  await D.go('/ik/instellingen');
  const screenFromSettings = async page => {
    await page.click('#ikSetTabs a[data-settab=overal]'); // the sheet link lives in Overal → Grepen en akkoorden (S97 §4)
    check(await page.until(`return document.querySelector('#ikMuziek a[data-blad]')?.checkVisibility() &&
      !document.querySelector('#ikSettings [data-field=stageScale], #ikSettings [data-field=stageLayout]')`), 'settings offers one link for sheet and stage layout');
    await page.click('#ikMuziek a[data-blad]');
    check(await page.until(`return pTabScreen.getAttribute('aria-selected')==='true' && pLpScreen.checkVisibility() &&
      document.querySelector('#pLpScreen [data-pv=stageScale]')?.checkVisibility() && !location.search.includes('opmaak')`), 'the link opens Opmaak on Dit scherm');
  };
  await screenFromSettings(D);
  for (let i=0; i<2; i++) await D.click('#pLpScreen [data-pstep=stageScale][data-d="1"]');
  check(await D.until(`return document.querySelector('#pLpScreen [data-pv=stageScale]').textContent==='150%' &&
    JSON.parse(localStorage.getItem('akkoord.settings.device')).stageScale===1.5`), 'override: stage letters stay on this device');
  await A.send('Page.bringToFront');
  await screenFromSettings(A);
  await A.click('#pLpScreen [data-pstep=stageScale][data-d="-1"]');
  await A.click('#pScreenSync summary');
  await A.click('#pScreenSync [data-screen-default=save]');
  check(await A.until(`return (await (await fetch('/api/me/settings')).json()).settings.stageScale===0.8`), 'override: the other device saves the account value');
  await A.go('/ik/instellingen');
  await A.click('[data-set=lefty][data-v="true"]');
  await A.until(`return (await (await fetch('/api/me/settings')).json()).settings.lefty===true`);
  await D.send('Page.bringToFront');
  await D.size(1280, 900);
  await D.go('/ik/instellingen');
  check(await D.until(`return document.querySelector('[data-set=lefty][data-v="true"]')?.classList.contains('on')`, 9000), 'override: account changes still arrive on the overriding device');
  await screenFromSettings(D);
  check(await D.ev(`return document.querySelector('#pLpScreen [data-pv=stageScale]').textContent==='150%' &&
    JSON.parse(localStorage.getItem('akkoord.settings')).stageScale===0.8`), 'override: this device keeps its own value');
  await D.click('#pScreenSync summary');
  await D.click('#pScreenSync [data-screen-default=restore]');
  check(await D.until(`return document.querySelector('#pLpScreen [data-pv=stageScale]').textContent==='80%' &&
    JSON.parse(localStorage.getItem('akkoord.settings.device')||'{}').stageScale===undefined`), 'override: restoring follows the account again');
  await A.send('Page.bringToFront');
  await A.click('[data-set=lefty][data-v="false"]');

  // Band profile: bio and logo (a lid) in the band page's hero (the pencil), band name under Instellingen → Band; B sees it.
  await A.go('/band/bandpagina');
  await A.click('#overdeband [data-bp=edit][data-blk=hero]');
  await A.until(`return document.getElementById('bBio')`);
  await A.ev(`document.getElementById('bBio').value='Wij spelen op vrijdag.\\nVooral eigen werk.'`);
  await A.ev(`const c=document.createElement('canvas');c.width=500;c.height=300;const g=c.getContext('2d');g.fillStyle='#1f45c7';g.fillRect(0,0,500,300);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'logo.png',{type:'image/png'}));
    const i=document.getElementById('bLogoFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const i=document.querySelector('.bhead img.blogo');return i&&i.complete&&i.naturalWidth===256`), 'band profile: logo uploaded (256 px)');
  // Foto maken for the band logo: the back camera on a phone, the webcam window here.
  check(await A.ev(`const b=document.querySelector('#bEdit [data-bp=takelogo]'),i=document.getElementById('bLogoCam');return b?.textContent.trim()==='Foto maken'&&i?.getAttribute('capture')==='environment'&&i.accept==='image/*'`), 'camera: Foto maken for the band logo, with a back-camera capture input');
  await shots(A, 'camera-bandlogo');
  const logo0 = await A.ev(`return (await (await fetch('/api/band')).json()).logo`);
  await A.click('#bEdit [data-bp=takelogo]');
  check(await A.until(CAM_OPEN, 10000) && await A.ev(`return document.querySelector('#camDlg h2').textContent.includes('Logo maken')&&!document.querySelector('#camDlg .camv').classList.contains('mirror')`), 'camera: the band photo window (not mirrored)');
  await A.click('#camDlg [data-c=snap]');
  await A.until(CAM_SHOT);
  await A.click('#camDlg [data-c=use]');
  check(await A.until(CAM_GONE), 'camera: the band photo window closes and the camera stops');
  check(await A.until(`const l=(await (await fetch('/api/band')).json()).logo;return l>0&&l!==${logo0}`, 8000), 'camera: the frame becomes the band logo');
  await A.ev(`document.getElementById('bEdit').requestSubmit()`);
  check(await A.until(`return document.querySelector('.bhead .bbio')?.textContent==='Wij spelen op vrijdag.\\nVooral eigen werk.'&&!document.getElementById('bEdit')`), 'band profile: bio saved',
    await A.ev(`return document.querySelector('.bhead')?.textContent`));
  await A.go('/band/instellingen#bandnaam');
  check(await A.until(`const r=document.querySelector('[data-row=bandnaam]');return r&&!r.querySelector('.sred').hidden&&r.querySelector('.srv').textContent.trim().startsWith('Testband')`), 'band settings: #bandnaam unfolds the Bandnaam row with the name as its value');
  await A.type('#bNameIn', 'Testband Plus');
  check(await A.until(`return document.getElementById('bandBtn').textContent.includes('Testband Plus')&&document.getElementById('bName').textContent==='Testband Plus'`), 'band settings: rename shows in the header');
  await B.send('Page.bringToFront'); await B.go('/band');
  check(await B.until(`return document.getElementById('bName')?.textContent==='Testband Plus'&&document.querySelector('.bhead .bbio')?.textContent.startsWith('Wij spelen')&&!!document.querySelector('.bhead img.blogo')`), 'band profile: B sees name, bio and logo');
  await A.send('Page.bringToFront');

  // Revoke another device, then recover from a clean browser with no active sessions.
  await A.send('Page.bringToFront');
  await A.go('/ik/account');
  check(await A.until(`return !!document.querySelector('[data-signout]')`), 'devices: paired browser listed');
  await A.click('[data-signout]'); await A.click('[data-signout]');
  check(await D.until(`return (await fetch('/api/me')).status===401`), 'devices: paired browser signed out');
  await A.until(`return !document.querySelector('[data-signout]')`);
  await A.click('#generate');
  const words = await A.until(`const w=[...document.querySelectorAll('#draft .words span')];return w.length===12&&w.map(s=>s.lastChild.textContent.trim()).join(' ')`);
  check(!!words, 'recovery: twelve words');
  check(await A.ev(`return !JSON.stringify([localStorage,sessionStorage,location.href]).includes(${JSON.stringify(words)})`),'recovery: no phrase in storage or URL');
  await A.click('#activate');
  check(await A.until(`return document.querySelector('#personal').textContent.includes('Herstelcode actief') && !document.querySelector('.words')`), 'recovery: confirmed and hidden');

  // Logout drops band collecties from the device.
  await A.go('/ik/instellingen#apparaten');
  await A.click('[data-b=out]');
  check(await A.until(`return location.pathname==='/'&&document.body.classList.contains('landing')&&document.getElementById('who').textContent.includes('Niet aangemeld')`), 'logout from Apparaten returns to the public landing page');
  await A.go('/ik/account');
  check(await A.until(`return !!document.querySelector('#ikAccount #restoreForm')`), 'after logout Account still offers recovery');
  await A.go('/band');
  check(await A.until(`return document.getElementById('loginCard')?.open&&!document.getElementById('vBand').classList.contains('active')`), 'logout: /band is behind the Inloggen dialog');
  await A.go('/grepen');
  check(!(await A.setNames()).some(n => n.startsWith('Versie')), 'logout: band collecties removed from device', await A.setNames());
  check(await A.ev(`return (await fetch('/api/me')).status`) === 401, 'logout: session gone');

  await D.send('Page.bringToFront');
  await D.size(375,750);
  await D.go('/ik/account');
  await D.type('#restoreWords', words);
  await D.click('#restoreForm button');
  check(await D.until(`const r=await fetch('/api/me');return r.ok&&(await r.json()).id===${dme.id}&&!!document.querySelector('#generate')`), 'recovery: original member restored, can create a fresh code');
  check(await D.ev(`return (await (await fetch('/api/members')).json()).length===2`),'recovery: no duplicate member');
  await D.click('#generate');
  check(await D.until(`return !!document.querySelector('#activate') && document.querySelector('#vIk').scrollWidth<=375`),'recovery: words fit mobile');
  await D.click('#discard');
  await D.size(1280,900);
  // Bas removes Anna (two clicks): her other device is logged out too.
  // The row opens Anna's card; Uit de band halen sits there (U81), armed by a second tap.
  await B.go('/band/leden'); await B.until(`return !!document.querySelector('#bLeden [data-person="${dme.id}"]')`);
  check(!(await B.ev(`return !!document.querySelector('#bLeden .members [data-rm]')`)), 'remove member: no remove button on the rows');
  await B.ev(`document.querySelector('#bLeden [data-person="${dme.id}"]').click()`);
  await B.until(`return document.querySelector('#inspB [data-rm="${dme.id}"]')`);
  await B.click('#inspB [data-rm]'); await B.click('#inspB [data-rm]');
  check(await D.until(`return (await fetch('/api/me')).status===401`), 'remove member: their devices are logged out');

  // ---------- Klaar voor {dag}? on the gig itself (U45, I09: one home per question) ----------
  // Bas leads the band now (the gig two days out comes before Café de Zon). The gig's own page answers
  // "is the band ready for the gig?" on top; Band → Overzicht and Straks only point there, one line each.
  await B.send('Page.bringToFront'); await B.size(1440, 1000);
  const api = (method, path, body) => B.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
  const s1 = (await api('POST', '/api/songs', { body: 'Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door\n' })).j.id;
  const s2 = (await api('POST', '/api/songs', { body: 'Title: Lantaarn\n\n[Couplet]\neen licht dat blijft\n' })).j.id;
  await api('PATCH', '/api/songs/' + s1, { status: 'klaar' });
  await api('PATCH', '/api/songs/' + s2, { status: 'oefenen' });
  const wset = (await api('POST', '/api/setlists', { name: 'Winter', items: [{ song: s1 }, { song: s2 }] })).j.id;
  const gd = new Date(Date.now() + 2 * 864e5), gday = `${gd.getFullYear()}-${String(gd.getMonth() + 1).padStart(2, '0')}-${String(gd.getDate()).padStart(2, '0')}`;
  const gev = (await api('POST', '/api/planner/events', { day: gday, part: 'avond', kind: 'optreden', start: '21:30', place: 'Café De Ruif', setlist: wset, state: 'bevestigd' })).j;
  await api('PUT', '/api/planner/availability', { day: gday, part: 'avond', answer: 'kan' });
  await B.go('/band');
  const ready = `const t=document.getElementById('bReady');return t&&t.textContent.replace(/\\s+/g,' ')`;
  check(await B.until(`const t=document.getElementById('bReady')?.textContent||'';return /Volgende optreden/.test(t)&&t.includes('1 van 2 klaar')`), 'overzicht: one line "Volgende optreden: {dag} · 1 van 2 klaar"', await B.ev(ready));
  check(await B.ev(`const t=document.getElementById('bReady');return !!t&&!t.querySelector('.brrows')&&!/Lantaarn|1 kan/.test(t.textContent)`), 'overzicht: no set, songs or answers of its own: they sit on the gig (I09)', await B.ev(ready));
  check(await B.ev(`return document.querySelector('#bReady a')?.getAttribute('href')?.endsWith('/afspraak/${gev.id}')`), 'overzicht: the line opens the gig page', await B.ev(`return document.querySelector('#bReady a')?.getAttribute('href')`));
  // Muziek maken moved here from Vandaag (P0-24): the band's song loop, under the pointer to the gig.
  check(await B.until(`const l=document.getElementById('wLoop');return !!l&&/^(full|explain)$/.test(l.dataset.mode)&&l.querySelectorAll('.lpst').length===6&&[...l.querySelectorAll('.lpchip')].some(c=>c.textContent.includes('Lantaarn'))&&!/laatste bus|licht dat blijft/.test(l.textContent)`), 'overzicht: Muziek maken, the band\'s loop with its songs (never song text)');
  check(await B.ev(`return [...document.querySelectorAll('#bProf .tgrid>.tile')].map(t=>t.id).join()`) === 'wLoop,bLedenTile,bYear,bRelTile,bPlanTile', 'overzicht: after the pointer: Muziek maken, Leden, Dit jaar, Releases, Plan en opslag', await B.ev(`return [...document.querySelectorAll('#bProf .tgrid>.tile')].map(t=>t.id).join()`));
  check(await B.ev(`return document.querySelector('#bYear a.tmain')?.getAttribute('href')==='/band/statistiek'&&!!document.querySelector('#bLedenTile #bGallery .mcard')&&!document.getElementById('kroniek').hidden`), 'overzicht: Dit jaar opens Statistiek, the faces sit in Leden, the Kroniek follows');
  if (process.env.E2E_SHOTS) { await sleep(300); await B.shot(process.env.E2E_SHOTS + '/u45-band-overzicht-1440.png') }
  await B.size(390, 844); await B.go('/band'); await B.until(`return !!document.getElementById('wLoop')`);
  check(await B.ev(`const t=document.getElementById('wLoop'),r=t.getBoundingClientRect(),d=[...t.querySelectorAll('.lpdot')].map(x=>x.getBoundingClientRect());return r.width>0&&r.right<=innerWidth+1&&t.scrollWidth<=t.clientWidth+1&&d.every((x,i)=>!i||x.top>d[i-1].top+10)`), 'overzicht, phone: Muziek maken fits, its stations run down');
  for (const [w, h] of [[1440, 1000], [390, 844]]) {
    await B.size(w, h); await B.go('/band'); await B.until(`return !!document.querySelector('#bReady a')`);
    await B.click('#bReady a');
    const block = '#vAfspraak [data-b=klaar]';
    check(await B.until(`return location.pathname.endsWith('/afspraak/${gev.id}')&&/Klaar voor/.test(document.querySelector('${block}')?.textContent||'')`), `${w}: one tap opens the gig with Klaar voor on top`, await B.ev(`return location.pathname+location.search`));
    check(await B.until(`const t=document.querySelector('${block}')?.textContent.replace(/\\s+/g,' ')||'';return t.includes('1 van 2')&&t.includes('Lantaarn')&&t.includes('1 kan')`), `${w}: the gig's Klaar voor: the set, the open song and the answers`, await B.ev(`return document.querySelector('${block}')?.textContent.replace(/\\s+/g,' ')`));
    check(!(await B.ev(`return /Bas|Anna/.test(document.querySelector('${block}').textContent)`)), `${w}: band totals only, no names in Klaar voor`);
    check(await B.ev(`const b=document.querySelector('${block}'),r=b.getBoundingClientRect(),all=[...document.querySelectorAll('#vAfspraak .afb:not([hidden])')].filter(x=>x.offsetHeight);
      return r.top>=0&&r.top<innerHeight-120&&document.documentElement.scrollWidth<=innerWidth+1&&all.every(x=>x===b||x.getBoundingClientRect().top>=r.top-1)`), `${w}: Klaar voor is the first block, on screen, nothing sideways`,
      await B.ev(`return [...document.querySelectorAll('#vAfspraak .afb')].filter(x=>x.offsetHeight).map(x=>x.dataset.b+':'+Math.round(x.getBoundingClientRect().top)).join()`));
    if (process.env.E2E_SHOTS) await B.shot(process.env.E2E_SHOTS + `/i09-gig-klaar-${w}.png`);
  }
  await B.size(1280, 900);
  const st = await api('GET', '/api/me/start');
  check(!st.j?.widgets?.some(w => w.id === 'loop'), 'start page: no Muziek maken on Vandaag (it is on Band → Overzicht)');
  check(!!st.j?.widgets?.find(w => w.id === 'straks')?.data?.ready, 'start page: Straks carries the readiness of this week\'s gig');
  // Straks only points to the gig: one line, no figures of its own.
  await B.size(390, 844); await B.go('/vandaag');
  check(await B.until(`const a=document.querySelector('#tStraks #tReady');return a&&/^Klaar voor .+\\? 1 van 2$/.test(a.textContent.trim())`), 'start page: Straks has one line "Klaar voor {dag}? 1 van 2" and nothing more', await B.ev(`return document.getElementById('tStraks')?.textContent.replace(/\\s+/g,' ')`));
  check(!(await B.ev(`return /kunnen|taak open|liedjes ·/.test(document.getElementById('tStraks').textContent)`)), 'start page: no answers or tasks in Straks');
  await B.click('#tStraks #tReady');
  check(await B.until(`return location.pathname.endsWith('/afspraak/${gev.id}')&&!!document.querySelector('#vAfspraak [data-b=klaar]')`), 'start page: one tap opens Klaar voor on the gig', await B.ev(`return location.pathname+location.hash`));
  await B.size(1280, 900);
  finish();
} catch (e) {
  finish(e);
}
