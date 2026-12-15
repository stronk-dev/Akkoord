// Browser test of joining a band, collecties sync, share links, devices, members.
// usage: node test/e2e/band.mjs <baseURL> <invite1>   (see test/e2e/run.sh)
// CHROME=/path/to/chromium overrides the browser.
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1] = process.argv.slice(2);
const page = () => newPage(BASE);
const selectSet = (p, re) => p.ev(`const o=[...document.querySelectorAll('#gSets option')].find(o=>${re}.test(o.textContent)&&!o.textContent.includes('alleen hier'));const s=document.getElementById('gSets');s.value=o.value;s.dispatchEvent(new Event('change'))`);

try {
  const A = await page(), B = await page(), C = await page();

  await A.go('/band');
  check(await A.until(`return document.getElementById('bBand').textContent.includes('Niet aangemeld')`), 'logged out: band view says not in a band');
  await A.go('/grepen');
  check((await A.setNames()).length === 1, 'logged out: sample collectie present');

  await A.go(INV1.replace(BASE, ''));
  check(!(await A.ev(`return document.getElementById('inbox').hidden`)), 'invite: banner shown');
  check((await A.text('#inbT')).includes('Testband'), 'invite: names the band');
  await A.type('#inbName', 'Anna'); await A.ev(`document.querySelector('#inbA .pri').click()`);
  check(await A.until(`return document.getElementById('who').textContent.includes('Testband')`), 'joined: shell shows band');
  check(await A.ev(`return location.pathname`) === '/liedjes', 'joined: lands on Liedjes');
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
  await A.go('/band'); await A.click('[data-set=instrument][data-v=ukulele]');
  await A.go('/grepen'); await A.click('[data-gtab=lib]');
  check(await A.until(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')?.startsWith('0 0 108 ')`), 'ukulele: library shows 4-string diagrams',
    await A.ev(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')`));
  await A.click('#gGrid .gb'); await sleep(200);
  await A.click('#inspB [data-a=addcoll]');
  sh = await A.until(`const s=await (await fetch('/api/sheets')).json();return s[0].chords.length===6&&s`);
  check(sh && sh[0].chords[5].i === 'ukulele' && sh[0].chords[5].f.length === 4, 'ukulele: grip stored with its instrument', sh && sh[0].chords[5]);
  await A.ev(`document.getElementById('inspX').click()`);
  await A.go('/band'); await A.click('[data-set=instrument][data-v=guitar]');
  await A.go('/grepen'); await A.click('[data-gtab=coll]');
  check(await A.until(`return [...document.querySelectorAll('#gCards .inst')].map(e=>e.textContent).join()==='Ukelele'`), 'guitar: the ukulele grip in a collectie is labelled');
  check(await A.ev(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')?.startsWith('0 0 148 ')`), 'guitar: library back to 6 strings');

  await A.go('/band');
  await A.click('[data-b=inv]');
  const invite = await A.until(`return document.querySelector('#bMsg .plate')?.textContent`);
  check(/^testband\/[a-z]+-\d\d-[a-z]+-\d\d$/.test(invite), 'invite: readable band code');
  await B.size(375, 750);
  await B.go('/band');
  await B.type('#linkCode', invite.replace(/[\/-]/g, ' '));
  await B.click('#codeForm button');
  check(await B.until(`return !document.querySelector('#inbName').hidden`), 'invite: spoken code accepted');
  await B.type('#inbName', 'Bas'); await B.click('#inbA .pri');
  const pin = await B.until(`return document.querySelector('#inbT .plate')?.textContent`);
  check(/^\d{4}$/.test(pin) && await B.ev(`return (await fetch('/api/me')).status === 401`), 'approval: waiting without a session');
  await B.go('/band');
  check(await B.until(`return document.querySelector('#inbT .plate')?.textContent===${JSON.stringify(pin)}`), 'approval: survives reload');
  await A.send('Page.bringToFront');
  await A.pull();
  check(await A.until(`return document.querySelector('#requests .plate')?.textContent===${JSON.stringify(pin)}`), 'approval: numbers match', await A.ev(`return [location.pathname, document.getElementById('requests')?.outerHTML.slice(0,300), (await (await fetch('/api/requests')).text()).slice(0,300), document.querySelector('.view.active')?.id]`));
  await A.click('[data-allow]');
  await B.send('Page.bringToFront');
  check(await B.until(`return document.getElementById('who').textContent.includes('Bas')`, 9000), 'approval: applicant joins');
  await B.size(1280, 900);
  await A.send('Page.bringToFront');
  await A.until(`return !!document.querySelector('[data-revoke]')`);
  await A.click('[data-revoke]'); await A.click('[data-revoke]');
  check(await A.until(`return (await fetch('/api/invites/'+${JSON.stringify(invite)})).status===404`), 'invite revoked');
  await B.go('/grepen');
  check(await B.until(`return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent.startsWith('ii–V–I in C')&&!o.textContent.includes('alleen'))`), 'member B: pulled band collectie', await B.setNames());
  await B.go('/band');
  check(await B.until(`return document.querySelector('.members').textContent.includes('Anna')`), 'member B: sees Anna in member list');

  // Planner: A can on an evening, B sees it; a covered required role turns it green; plan a gig.
  const day = await A.ev(`const d=new Date();d.setDate(d.getDate()+3);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  const cell = `.pday[data-day="${day}"] .pp[data-part=avond]`;
  await A.send('Page.bringToFront');
  await A.go('/planner/' + day.slice(0, 7));
  check(await A.until(`return document.querySelectorAll('.pday').length>=28&&document.querySelector('[data-nav=planner]').classList.contains('on')`), 'planner: month grid');
  await A.click(cell);
  check(await A.until(`const p=await (await fetch('/api/planner?from=${day}&to=${day}')).json();return p.availability.length===1&&p.availability[0].answer==='kan'`), 'planner: tap = kan');
  await B.send('Page.bringToFront');
  await B.go('/planner/' + day.slice(0, 7));
  check(await B.until(`return document.querySelector(${JSON.stringify(cell + ' .cnt')})?.textContent==='1/2'`), 'planner: B sees that A can', await B.ev(`return document.querySelector(${JSON.stringify(cell)})?.textContent`));
  check(!(await B.ev(`return document.querySelector(${JSON.stringify(cell)}).classList.contains('ok')`)), 'planner: not everyone can, not green');
  await A.send('Page.bringToFront');
  // Roles live in the profile (header name); the planner shows them read-only.
  check(!(await A.ev(`return !!document.querySelector('#plHead [data-role]')`)), 'planner: own roles are not edited here');
  await A.click('#whoBtn');
  await A.until(`return document.getElementById('inspT').textContent==='Mijn profiel'&&!!document.querySelector('[data-prole="zang"]')`);
  await A.click('[data-prole="zang"]');
  check(await A.until(`return document.querySelector('[data-prole="zang"]')?.classList.contains('on')&&document.querySelector('.plmyroles')?.textContent.includes('zang')`), 'profile: role edit shows in planner',
    await A.ev(`return document.querySelector('.plmyroles')?.textContent`));
  // Avatar: no picture yet = initials; upload one (downscaled in the page) = an <img> everywhere.
  check(await A.ev(`return document.querySelector('#whoBtn span.av')?.textContent==='A'`), 'avatar: initials before upload');
  await A.ev(`const c=document.createElement('canvas');c.width=600;c.height=400;const g=c.getContext('2d');g.fillStyle='#e2462c';g.fillRect(0,0,600,400);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'me.png',{type:'image/png'}));
    const i=document.getElementById('prFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const i=document.querySelector('#whoBtn img.av');return i&&i.complete&&i.naturalWidth===256&&document.querySelector('#inspB img.prav')`), 'avatar: upload shows an <img> (256 px)',
    await A.ev(`return document.getElementById('who').innerHTML.slice(0,300)`));
  check(await A.until(`return !!document.querySelector(${JSON.stringify(cell + ' .avs img.av')})`), 'avatar: planner cell shows who can',
    await A.ev(`return document.querySelector(${JSON.stringify(cell)})?.innerHTML.slice(0,400)`));
  await A.ev(`document.getElementById('inspX').click()`);
  // One button confirms the whole schedule, any time.
  check(await A.ev(`return document.querySelector('#plHead [data-a=confirmAll]')?.textContent.includes('Mijn rooster bevestigen')&&document.getElementById('plConfAt').textContent.includes('nog nooit')`), 'planner: confirm button always there');
  await A.click('#plHead [data-a=confirmAll]');
  check(await A.until(`return document.getElementById('plConfAt')?.textContent.includes('laatst bevestigd')`), 'planner: shows when last confirmed', await A.ev(`return document.getElementById('plConfAt')?.textContent`));
  await A.click('[data-req="zang"]');
  check(await A.until(`return document.querySelector(${JSON.stringify(cell)}).classList.contains('ok')`), 'planner: required role covered, green');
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
  await right(A, `.pday[data-day="${day}"] .dn`);
  check(await A.until(`return document.getElementById('insp').hidden&&!document.querySelector('.pday.sel')`), 'planner: right-click deselects the day');
  const cell2 = `.pday[data-day="${day}"] .pp[data-part=middag]`;
  await right(A, cell2);
  check(await A.until(`const p=await (await fetch('/api/planner?from=${day}&to=${day}')).json();return p.availability.some(a=>a.part==='middag'&&a.answer==='niet')`), 'planner: right-click on a day part = previous answer');
  await A.click(cell2);
  check(await A.until(`const p=await (await fetch('/api/planner?from=${day}&to=${day}')).json();return !p.availability.some(a=>a.part==='middag')`), 'planner: and a tap undoes it');
  await A.click(`.pday[data-day="${day}"] .dn`);
  await A.until(`return !!document.querySelector('.pday.sel')`);
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
  check(await A.until(`return document.getElementById('insp').hidden&&!document.querySelector('.pday.sel')`), 'planner: Esc deselects the day');
  await B.send('Page.bringToFront'); await B.pull();
  check(await B.until(`const c=document.querySelector(${JSON.stringify(cell)});return c.classList.contains('ok')&&c.querySelector('.evb')?.textContent.includes('Optreden 20:30')`), 'planner: B sees green and the gig', await B.ev(`return document.querySelector(${JSON.stringify(cell)})?.outerHTML.slice(0,300)`));
  await B.click(cell);
  check(await B.until(`return document.querySelector(${JSON.stringify(cell + ' .cnt')})?.textContent==='2/2'`), 'planner: B taps, 2/2');
  await B.click('[data-a=feed]'); await B.click('#inspB [data-f=new]');
  const feed = await B.until(`return document.getElementById('plFeedUrl')?.value`);
  const ics = await B.ev(`const r=await fetch(new URL(${JSON.stringify(feed || '')}).pathname);return r.headers.get('content-type')+'|'+await r.text()`);
  check(ics.startsWith('text/calendar') && ics.includes('LOCATION:Café de Zon'), 'planner: calendar feed', ics.slice(0, 200));
  await B.ev(`document.getElementById('inspX').click()`);

  // B's tap after A's visit: A gets a badge, and the cell + list are highlighted on reopening.
  await A.send('Page.bringToFront');
  await A.go('/liedjes');
  check(await A.until(`return document.getElementById('planBadge').textContent==='1'&&!document.getElementById('planBadge').hidden`), 'planner: badge counts B\'s change', await A.ev(`return document.getElementById('planBadge').outerHTML`));
  await A.click('[data-nav=planner]');
  check(await A.until(`return document.querySelector(${JSON.stringify(cell)}).classList.contains('new')&&document.querySelector('.plchg')?.textContent.includes('Bas')`), 'planner: change since last visit highlighted', await A.ev(`return document.querySelector('.plchg')?.textContent`));
  check(await A.ev(`return document.getElementById('planBadge').hidden`), 'planner: badge cleared on visit');
  await A.click('[data-a=seen]');
  check(await A.until(`return !document.querySelector('.plchg')&&!document.querySelector('#plGrid .pp.new')`), 'planner: gezien clears the highlights');

  // Joining under an existing name warns first.
  await A.send('Page.bringToFront');
  await A.go('/band'); await A.click('[data-b=inv]');
  const inv2 = await A.until(`return document.querySelector('#bMsg .plate')?.textContent`);
  await C.go('/i/' + inv2);
  await C.type('#inbName', 'anna'); await C.click('#inbA .pri');
  check(await C.until(`return document.getElementById('inbT').textContent.includes('Ben jij anna?')`), 'join: same name warns', await C.text('#inbT'));
  await C.ev(`[...document.querySelectorAll('#inbA button')].find(b=>b.textContent==='Niet nu').click()`);
  check(await C.ev(`return (await fetch('/api/me')).status`) === 401, 'join: warning did not log in');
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
  await C.ev(`document.querySelector('#inbA .pri').click()`); await sleep(400);
  check(await C.ev(`return location.pathname`) === '/grepen' && (await C.setNames()).some(n => /^Versie [AB]$/.test(n)), 'share: imported for anonymous visitor', await C.setNames());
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
  await A.go('/band'); await A.until(`return document.querySelector('[data-b=dev]')`);
  await A.click('[data-b=dev]');
  const dev = await A.until(`return document.querySelector('#bMsg a')?.pathname`);
  check(/^\/d\/[a-z]+-\d\d-[a-z]+$/.test(dev), 'device link: readable code');
  const D = await page();
  await D.go(dev);
  check((await D.text('#inbT')).includes('koppelen'), 'device link: offers pairing');
  check(await D.ev(`return document.getElementById('inbName').hidden`), 'device link: no name asked');
  await D.click('#inbA .pri');
  const devicePin = await D.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await A.send('Page.bringToFront'); await A.pull();
  check(await A.until(`return document.querySelector('#requests .plate')?.textContent===${JSON.stringify(devicePin)}`), 'pairing: owner sees matching number');
  await A.click('[data-allow]');
  await D.send('Page.bringToFront');
  const dme = await D.until(`const r=await fetch('/api/me');return r.ok&&(await r.json())`);
  check(dme && dme.name === 'Anna', 'device link: second device is Anna');
  check((await A.ev(`return (await (await fetch('/api/members')).json()).length`)) === 2, 'device link: no new member');

  // Revoke another device, then recover from a clean browser with no active sessions.
  await A.send('Page.bringToFront');
  await A.click('#myDevices summary');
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
  await A.click('[data-b=out]');
  check(await A.until(`return document.getElementById('bBand').textContent.includes('Niet aangemeld')`), 'logout: back to logged out');
  await A.go('/grepen');
  check(!(await A.setNames()).some(n => n.startsWith('Versie')), 'logout: band collecties removed from device', await A.setNames());
  check(await A.ev(`return (await fetch('/api/me')).status`) === 401, 'logout: session gone');

  await D.send('Page.bringToFront');
  await D.size(375,750);
  await D.go('/band'); await D.click('#restore summary');
  await D.type('#restoreWords', words);
  await D.click('#restoreForm button');
  check(await D.until(`const r=await fetch('/api/me');return r.ok&&(await r.json()).id===${dme.id}&&!!document.querySelector('#generate')`), 'recovery: original member restored, can create a fresh code');
  check(await D.ev(`return (await (await fetch('/api/members')).json()).length===2`),'recovery: no duplicate member');
  await D.click('#generate');
  check(await D.until(`return !!document.querySelector('#activate') && document.querySelector('#vBand').scrollWidth<=375`),'recovery: words fit mobile');
  await D.click('#discard');
  await D.size(1280,900);
  // Bas removes Anna (two clicks): her other device is logged out too.
  await B.go('/band'); await B.until(`return document.querySelector('[data-rm]')`);
  await B.click('[data-rm]'); await B.click('[data-rm]');
  check(await D.until(`return (await fetch('/api/me')).status===401`), 'remove member: their devices are logged out');
  finish();
} catch (e) {
  finish(e);
}
