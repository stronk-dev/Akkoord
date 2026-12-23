// Browser test of Proberen-dan-toepassen for the band's edits (J11, docs/UX.md §4b3):
// one tap that changes many places opens the Proberen bar (nothing saved, the
// result on this device only, Toepassen voor de band saves one labelled revision
// with an undo); one tap that changes the thing under your finger saves at once
// with the shared undo toast "… voor de band." A stale Toepassen never
// overwrites: the bar says who changed the song and offers the change again.
// An invaller (Vera) and a coach (Dirk) offer a transpose trial with Als
// voorstel aan de band (S66): only the key, seen by the members and them,
// never applied by silence.
// usage: node test/e2e/proberen.mjs <baseURL> <invite1> <invite2> <invite3> <invite4> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2, INV3, INV4, DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const SHOTS = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SONG = 'Title: Proefliedje\nKey: Am\n\n[Couplet]\nAm       C        G\nla la la la la la la\n\n[Refrein]\nAm       F        G\nlo lo lo lo lo lo lo\n\n[Brug]\nAm       C\nli li li li\n';
const g = (n, f, s) => ({ n, b: 1, f, g: f.map(() => 0), ...(s ? { s } : {}) });
const AM = g('Am', [-1, 0, 2, 2, 1, 0]), AM5 = [5, 7, 7, 5, 5, 5];
const doc = (p, id) => call(p, 'GET', `/api/songs/${id}`).then(r => r.j);
const revs = (p, id) => p.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json())`);
const toastText = p => p.ev(`const t=document.getElementById('toast');return t.hidden?'':t.textContent`);
const undo = async p => { await p.until(`return !!document.querySelector('#toast:not([hidden]) .undo')`); await p.click('#toast .undo') };
const ctx = (p, sel, sec) => p.ev(`const e=[...document.querySelectorAll('#pages [data-sec="${sec}"] ${sel}')][0];if(!e)return false;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+3,clientY:r.y+3}));return true`);
const pick = (p, label) => p.until(`const b=[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.includes(${JSON.stringify(label)}));if(b){b.click();return true}`);
// S95: at 390 Toepassen voor de band keeps real room around its words (wrapping if it must) and 44 px.
const applyRoom = async P => { await P.size(390, 844); await sleep(300); return P.ev(`const b=document.getElementById('tryApply'),r=b.getBoundingClientRect(),g=document.createRange();g.selectNodeContents(b);const t=g.getBoundingClientRect();
  return {t:b.innerText.replace(/\\s+/g,' ').trim(),h:Math.round(r.height),left:Math.round(t.left-r.left),right:Math.round(r.right-t.right),fits:b.scrollWidth<=b.clientWidth+1&&r.right<=innerWidth+0.5&&document.getElementById('tryBar').scrollWidth<=document.getElementById('tryBar').clientWidth+1}`) };
const roomOk = r => r && r.h >= 44 && r.left >= 12 && r.right >= 12 && r.fits;
const bar = p => p.ev(`const b=document.getElementById('tryBar');return b.hidden?null:{t:document.getElementById('tryT').textContent,apply:document.getElementById('tryApply').textContent,state:b.dataset.state||''}`);

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  for (const P of [A, B]) await P.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({sheet:'paper',edit:true,prev:true,list:true,strip:true}))`);
  const id = (await call(A, 'POST', '/api/songs', { body: SONG })).j.id;
  check((await call(A, 'POST', `/api/songs/${id}/sheet`, { name: '', chords: [AM, g('Am', AM5, 'Refrein')] })).status < 300, 'setup: Am for the song and its own Am in the Refrein');
  await A.size(1440, 900);
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length>=6`);

  // ---- Row 21: Deze greep in alle secties opens Proberen ----
  const n0 = (await revs(A, id)).length;
  check(await ctx(A, '.ak-c[data-c="Am"]', 'Couplet'), 'the Couplet\'s Am has a menu');
  check(await pick(A, 'Deze greep in alle secties'), 'Deze greep in alle secties is offered');
  const b1 = await A.until(`const b=document.getElementById('tryBar');return !b.hidden&&document.getElementById('tryT').textContent`);
  check(/Proberen.*Greep Am in alle secties.*1 wijziging/.test(b1 || ''), 'one tap on many sections opens Proberen: wat · n wijzigingen', b1);
  check(await A.ev(`return document.getElementById('vSongs').classList.contains('trying')`), 'the sheet gets the amber edge');
  await sleep(500);
  check((await revs(A, id)).length === n0 && (await doc(A, id)).sheet.chords.some(c => c.s === 'Refrein'), 'nothing is saved while trying');
  for (const type of ['rawKeyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await A.until(`return document.getElementById('tryBar').hidden && !document.getElementById('vSongs').classList.contains('trying')`), 'Esc = Terug: the bar goes, nothing changed');
  await ctx(A, '.ak-c[data-c="Am"]', 'Couplet'); await pick(A, 'Deze greep in alle secties');
  await A.until(`return !document.getElementById('tryBar').hidden`);
  const shots = async name => { if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const scheme of ['light', 'dark']) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await sleep(300); await A.shot(`${SHOTS}/proberen-${name}-${w}-${scheme}.png`);
  } await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1440, 900) };
  await shots('bar');
  // At 390 the bar wraps to two lines: the short label on top, Terug and Toepassen side by side, 44 px.
  await A.size(390, 844); await sleep(250);
  const m = await A.ev(`const r=id=>document.getElementById(id).getBoundingClientRect();const b=r('tryBack'),a=r('tryApply'),t=r('tryT'),bar=r('tryBar');
    return {same:Math.abs(b.top-a.top)<2,h:Math.min(b.height,a.height),below:b.top>=t.bottom-1,text:document.getElementById('tryT').innerText,lines:Math.round(bar.height),fits:document.getElementById('tryBar').scrollWidth<=document.getElementById('tryBar').clientWidth+1}`);
  check(m.same && m.h >= 44 && m.below && m.fits && /^Proberen · 1 wijziging$/.test(m.text.trim()), '390: label shortens to Proberen · n wijzigingen, Terug and Toepassen 44 px on one row below it', m);
  await A.size(1440, 900); await sleep(250);
  await A.click('#tryApply');
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return !d.sheet.chords.some(c=>c.s)`), 'Toepassen voor de band saves it');
  const r1 = (await revs(A, id))[0];
  check(r1.kind === 'grips' && /overal dezelfde greep/.test(r1.label), 'one labelled grips revision', r1);
  check(/voor de band\./.test(await toastText(A)), 'the shared toast says voor de band', await toastText(A));
  await undo(A);
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet.chords.some(c=>c.s==='Refrein')`), 'Ongedaan maken brings the Refrein\'s Am back as a new revision');

  // ---- Stale: Bas saves while Anna tries; her Toepassen never overwrites ----
  await sleep(400);
  await ctx(A, '.ak-c[data-c="Am"]', 'Couplet'); await pick(A, 'Deze greep in alle secties');
  await A.until(`return !document.getElementById('tryBar').hidden`);
  const d1 = await doc(B, id);
  check((await call(B, 'PUT', `/api/songs/${id}`, { body: d1.body.replace('li li li li', 'li li la li'), base: d1.rev })).status === 200, 'Bas changes the Brug meanwhile');
  await A.click('#tryApply');
  const st = await A.until(`const b=document.getElementById('tryBar');return b.dataset.state==='stale'&&{t:document.getElementById('tryT').textContent,a:document.getElementById('tryApply').textContent}`);
  check(st && /Intussen heeft Bas het liedje veranderd/.test(st.t) && /Opnieuw proberen/.test(st.a), 'stale: the bar says who changed it and offers it again', st);
  await shots('stale');
  await A.size(390, 844); await sleep(250);
  const sr = await A.ev(`const b=document.getElementById('tryApply'),r=b.getBoundingClientRect();return {t:b.innerText.replace(/\\s+/g,' ').trim(),h:r.height,fits:b.scrollWidth<=b.clientWidth+1&&r.right<=innerWidth&&document.getElementById('tryBar').scrollWidth<=document.getElementById('tryBar').clientWidth+1}`);
  check(sr.t === 'Opnieuw proberen op de nieuwe versie' && sr.h >= 44 && sr.fits, '390: the retry reads Opnieuw proberen op de nieuwe versie, whole, and fits', sr);
  await A.size(1440, 900); await sleep(250);
  check((await doc(A, id)).body.includes('li li la li') && (await doc(A, id)).sheet.chords.some(c => c.s === 'Refrein'), 'stale: Bas\'s change stays, nothing overwritten');
  await A.click('#tryApply');
  check(await A.until(`return document.getElementById('src').value.includes('li li la li') && !document.getElementById('tryBar').hidden && !document.getElementById('tryBar').dataset.state?.startsWith('stale')`), 'Opnieuw proberen: Bas\'s version loaded, the trial on it');
  await A.click('#tryApply');
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return !d.sheet.chords.some(c=>c.s)&&d.body.includes('li li la li')`), 'then Toepassen saves on top of Bas\'s change');

  // ---- Row 23: Terug naar hele liedje over a row of the matrix ----
  check((await call(A, 'PUT', `/api/sheets/${(await doc(A, id)).sheet.id}`, { name: '', chords: [AM, g('Am', AM5, 'Refrein'), g('Am', AM5, 'Brug')], rev: (await doc(A, id)).sheet.rev })).status === 200, 'setup: Am of its own in Refrein and Brug');
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length>=6`);
  await A.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`); await A.click('.ptabs [data-tab=grips]');
  await A.until(`return !!document.querySelector('#gm td[data-r]')`);
  const amRow = await A.ev(`const tr=[...document.querySelectorAll('#gm tr')].find(tr=>tr.querySelector('.sym')?.textContent.trim().startsWith('Am')&&tr.querySelector('td[data-r]'));return tr?tr.querySelector('td[data-r]').dataset.r:-1`);
  await A.ev(`const td=document.querySelector('#gm td[data-r="${amRow}"][data-c="1"]');const r=td.getBoundingClientRect();td.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+4,clientY:r.y+4}))`);
  check(await pick(A, 'Hele rij selecteren'), 'matrix: select the Am row');
  await A.until(`return !document.getElementById('gmSel').hidden`);
  const n1 = (await revs(A, id)).length;
  await A.click('#gmSel [data-ga=reset]');
  const b3 = await A.until(`return !document.getElementById('tryBar').hidden&&document.getElementById('tryT').textContent`);
  check(/Grepen terugzetten \(2\)/.test(b3 || ''), 'matrix: a reset over two sections opens Proberen', b3);
  await sleep(400);
  check((await revs(A, id)).length === n1, 'matrix: nothing saved while trying');
  await A.click('#tryApply');
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return !d.sheet.chords.some(c=>c.s)`), 'matrix: Toepassen sets every section back');
  await A.ev(`document.getElementById('pEditX')?.click()`);

  // ---- Row 3: a section moved is a touch: saved at once with the shared toast ----
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length>=6`);
  await A.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  await A.until(`return !!document.querySelector('#pages .ak-sh[data-hr]')`);
  await A.ev(`const h=[...document.querySelectorAll('#pages [data-sec="Brug"] .ak-sh[data-hr]')][0];h.scrollIntoView({block:'center'});h.click()`);
  check(await A.until(`const b=[...document.querySelectorAll('#secBar button')].find(b=>b.textContent.startsWith('Sectie omhoog'));if(b){b.click();return true}`), 'section menu: Sectie omhoog');
  check(await A.until(`return /Sectie Brug omhoog voor de band\\./.test(document.getElementById('toast').textContent)`), 'the shared toast: Sectie Brug omhoog voor de band.', await toastText(A));
  check(await A.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.indexOf('[Brug]')<b.indexOf('[Refrein]')`, 8000), 'the move is saved for the band');
  check((await revs(A, id))[0].label === 'Volgorde', 'Geschiedenis names it Volgorde', (await revs(A, id))[0]);
  check(await A.ev(`return document.getElementById('sheetUndo')?.hidden ?? true`), 'one undo, the shared toast, not the sheet\'s own button');
  await undo(A);
  check(await A.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.indexOf('[Brug]')>b.indexOf('[Refrein]')`, 8000), 'Ongedaan maken puts it back, saved');

  // ---- Row 27: Automatisch on the status gets an undo ----
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length>=6`);
  await A.click('#sState');
  await A.until(`return !!document.querySelector('.pop [role=menuitemradio]')`);
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitemradio],.pop [role=menuitem]')].find(b=>b.dataset.status==='oefenen'||/^Oefenen/.test(b.textContent)).click()`);
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.status==='oefenen'`), 'setup: Oefenen chosen by hand');
  await sleep(300);
  await A.ev(`document.getElementById('toast').hidden=true`);
  await A.click('#sState');
  check(await A.until(`const a=document.querySelector('.pop [data-a=status-auto]');if(a){a.click();return true}`), 'status menu: Weer vanzelf laten gaan');
  check(await A.until(`return /voor de band\\./.test(document.getElementById('toast').textContent) && !!document.querySelector('#toast .undo')`), 'Automatisch: the shared toast with Ongedaan maken', await toastText(A));
  await undo(A);
  check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.status==='oefenen'&&d.status_from?.kind==='manual'`), 'Ongedaan maken: Oefenen by hand again', (await doc(A, id))?.status_from);

  // ---- Row 9: Gegevens with makers ----
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length>=6`);
  const before9 = await doc(A, id);
  await A.ev(`(document.querySelector('#vSongs [data-fact=gegevens]')||document.getElementById('sFacts')).click()`);
  const hasMakers = await A.until(`const d=document.getElementById('edData');return d?.open&&!!d.querySelector('[name=makers]')`, 4000);
  if (hasMakers) {
    await A.ev(`const d=document.getElementById('edData'),w=d.querySelector('[name=work]');w.value=[...w.options].find(o=>o.value).value;w.dispatchEvent(new Event('change',{bubbles:true}));const m=d.querySelector('[name=makers]');m.value='Noor Vos';m.dispatchEvent(new Event('input',{bubbles:true}));const t=d.querySelector('[name=tempo]');if(t){t.value='96';t.dispatchEvent(new Event('input',{bubbles:true}))}`);
    await A.ev(`const d=document.getElementById('edData');(d.querySelector('button.pri[type=submit],button.pri')).click()`);
    check(await A.until(`return /Gegevens bewaard voor de band\\./.test(document.getElementById('toast').textContent)`), 'Gegevens with makers: the shared toast', await toastText(A));
    await undo(A);
    check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return (d.makers||'')===${JSON.stringify(before9.makers || '')}&&d.body===${JSON.stringify(before9.body)}`), 'Ongedaan maken: text and makers as before');
  } else check(false, 'Gegevens opens with a makers field');

  // ---- Row 24 (one grip): Grepen → Aan liedje gets an undo ----
  const s24 = await doc(A, id);
  await A.go('/grepen');
  await A.until(`return !!document.querySelector('#gGrid [data-i], #gGrid button')`);
  await A.ev(`(document.querySelector('#gGrid [data-i]')||document.querySelector('#gGrid button')).click()`);
  const addOk = await A.until(`return !!document.querySelector('#inspB [data-a=addsong]')`, 5000);
  check(addOk, 'Grepen: a grip offers Aan liedje');
  if (addOk) {
    await A.ev(`const s=document.querySelector('#inspB [data-to=song]');s.value='${id}';document.querySelector('#inspB [data-a=addsong]').click()`);
    check(await A.until(`return /gekozen in “Proefliedje” voor de band\\./.test(document.getElementById('toast').textContent)`), 'Aan liedje: the shared toast names the chord and the song', await toastText(A));
    await undo(A);
    check(await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return JSON.stringify(d.sheet.chords)===${JSON.stringify(JSON.stringify(s24.sheet.chords))}`), 'Ongedaan maken: the song\'s grips as before');
  }

  // ---- Row 18: a fix on Podium to a song that is not open gets one tap back ----
  const s18 = (await call(A, 'POST', '/api/songs', { body: 'Title: Podiumlied\nKey: C\n\n[Couplet]\nC        F\nzo zo zo zo\n' })).j;
  const set18 = (await call(A, 'POST', '/api/setlists', { name: 'Avond', items: [{ song: s18.id }] })).j;
  await A.go(`/setlijsten/${set18.id}`);
  await A.until(`return !!document.querySelector('#lItems [data-a=play]')`);
  await A.click('#lItems [data-a=play]');
  await A.until(`return !document.getElementById('stage').hidden && [...document.querySelectorAll('#stage .ak-c')].some(c=>c.dataset.c==='F')`);
  await A.ev(`const c=[...document.querySelectorAll('#stage .ak-c')].find(c=>c.dataset.c==='F');const r=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+3,clientY:r.y+3}))`);
  check(await pick(A, 'Akkoord aanpassen'), 'Podium: a chord offers Akkoord aanpassen');
  await A.until(`return document.getElementById('stageFix')?.open`);
  await A.ev(`const t=document.getElementById('sfText');t.value=t.value.replace('C        F','C        G');t.dispatchEvent(new Event('input',{bubbles:true}))`);
  await A.click('#stageFix [data-a=save]');
  check(await A.until(`return (await (await fetch('/api/songs/${s18.id}')).json()).body.includes('C        G')`), 'Podium: the fix is saved');
  check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes('Verbeterd in “Podiumlied” voor de band.')&&!!t.querySelector('.undo')`), 'Podium: the shared undo toast, on Podium itself', await toastText(A));
  if (SHOTS) for (const scheme of ['light', 'dark']) { await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }); await sleep(250); await A.shot(`${SHOTS}/proberen-stagefix-1440-${scheme}.png`) }
  await A.send('Emulation.setEmulatedMedia', { features: [] });
  await undo(A);
  check(await A.until(`return (await (await fetch('/api/songs/${s18.id}')).json()).body.includes('C        F')`), 'Podium: Ongedaan maken puts the chord back as a new revision');
  for (const type of ['rawKeyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(300);

  // ---- Als voorstel aan de band on a band transpose trial ----
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length>=6`);
  await A.click('#sUp');
  await A.until(`return !document.getElementById('sApply').hidden`);
  await A.click('#sApply');
  check(await A.until(`return !document.getElementById('tryBar').hidden && !document.getElementById('tryPropose').hidden`), 'transpose trial: Als voorstel aan de band is offered next to Toepassen');
  const room = await applyRoom(A);
  check(roomOk(room) && room.t === 'Toepassen voor de band', 'S95: at 390 Toepassen voor de band has room around its words (12 px or more each side) and is 44 px high', room);
  await A.size(1440, 900); await sleep(200);
  await shots('propose');
  await A.click('#tryPropose');
  check(await A.until(`const d=document.querySelector('dialog.tkChange[open]');return d&&d.querySelector('[name=kind]')?.value==='key'&&d.querySelector('[name=steps]')?.value==='1'`), 'it opens the change proposal with the key already chosen');
  check(await A.ev(`return document.getElementById('tryBar').hidden`), 'and the trial is closed, nothing saved');
  await A.ev(`document.querySelector('dialog.tkChange[open] [data-cancel]')?.click()`);
  await sleep(300);
  // S95 in German: Für die Band übernehmen beside Als Vorschlag an die Band.
  await A.ev(`document.cookie='ak_lang=de; path=/'`);
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.documentElement.lang==='de'&&document.querySelectorAll('#pages .ak-c').length>=6`);
  await A.click('#sUp');
  await A.until(`return !document.getElementById('sApply').hidden`);
  await A.click('#sApply');
  await A.until(`return !document.getElementById('tryBar').hidden && !document.getElementById('tryPropose').hidden`);
  const roomDe = await applyRoom(A);
  check(roomOk(roomDe) && /Für die Band/.test(roomDe.t), 'S95 de: at 390 "Für die Band übernehmen" has room around its words and is 44 px high', roomDe);
  await shots('propose-de');
  await A.click('#tryBack');
  await A.until(`return document.getElementById('tryBar').hidden`);
  await A.ev(`document.cookie='ak_lang=; path=/; max-age=0'`);
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.documentElement.lang==='nl'&&document.querySelectorAll('#pages .ak-c').length>=6`);

  // ---- S66: an invaller and a coach offer the transpose as a proposal ----
  const V = await newPage(BASE), D = await newPage(BASE);
  await V.join(INV3, 'Vera'); await D.join(INV4, 'Dirk');
  const meId = async p => (await call(p, 'GET', '/api/me')).j.id;
  const [vid, did] = [await meId(V), await meId(D)];
  sql(`UPDATE members SET tier='invaller' WHERE id=${vid}; UPDATE members SET tier='invaller', coach=1 WHERE id=${did}`);
  const before = (await doc(A, id)).body;
  const guest = async (P, who, name) => {
    await P.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({sheet:'paper',edit:true,prev:true,list:true,strip:true}))`);
    await P.size(1440, 900);
    await P.go(`/liedjes/${id}`);
    await P.until(`return document.querySelectorAll('#pages .ak-c').length>=6`);
    await P.click('#sUp');
    await P.until(`return !document.getElementById('sApply').hidden`);
    await P.click('#sApply');
    check(await P.until(`return !document.getElementById('tryBar').hidden && !document.getElementById('tryPropose').hidden`), `${who}: the transpose trial offers Als voorstel aan de band`);
    const room = await applyRoom(P);
    check(roomOk(room), `S95 ${who}: at 390 the bar's Toepassen has room around its words and is 44 px high`, room);
    await P.size(1440, 900); await sleep(200);
    if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const scheme of ['light', 'dark']) {
      await P.size(w, h); await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await sleep(300); await P.shot(`${SHOTS}/proberen-${name}-bar-${w}-${scheme}.png`);
    }
    await P.size(1440, 900);
    await P.click('#tryPropose');
    const f = await P.until(`const d=document.querySelector('dialog.tkChange[open]');const k=d?.querySelector('[name=kind]');return d&&k&&d.querySelector('[name=steps]')?.value==='1'&&{kinds:[...k.options].map(o=>o.value),aud:d.querySelector('[data-audience]').textContent}`);
    check(f && f.kinds.join() === 'key' && /Alleen de leden en jij/.test(f.aud) && /Geen antwoord telt niet mee/.test(f.aud), `${who}: the proposal offers only the key, says who sees it and that silence does not count`, f);
    if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const scheme of ['light', 'dark']) {
      await P.size(w, h); await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await sleep(300); await P.shot(`${SHOTS}/proberen-${name}-form-${w}-${scheme}.png`);
    }
    await P.size(1440, 900);
    await P.ev(`document.querySelector('dialog.tkChange[open] [type=submit]').click()`);
    const tid = await P.until(`const m=/onderwerp=(\\d+)/.exec(location.search);return m&&+m[1]`);
    check(!!tid, `${who}: Voorstel doen opens it in Overleg`, await P.ev(`return location.href`));
    const seen = await P.until(`const s=document.querySelector('.tkDecision');return s&&{rule:/Gaat alleen door als een lid akkoord geeft/.test(s.textContent),wait:/Wacht op akkoord van een lid/.test(s.textContent),kind:[...document.querySelectorAll('.tkkind')].some(e=>/Voorstel · de leden en jij/.test(e.textContent)),withdraw:!!s.querySelector('[data-decision=withdraw]'),vote:!!s.querySelector('[data-vote]'),apply:!!s.querySelector('[data-decision=apply]')}`);
    check(seen && seen.rule && seen.wait && seen.kind && seen.withdraw && !seen.vote && !seen.apply, `${who}: they see their own proposal (Voorstel · de leden en jij, Wacht op akkoord van een lid), the rule and Voorstel intrekken, never Akkoord, Bezwaar or Nu toepassen`, seen);
    if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const scheme of ['light', 'dark']) {
      await P.size(w, h); await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await sleep(300); await P.ev(`document.querySelector('.tkDecision')?.scrollIntoView({block:'center'})`); await sleep(150); await P.shot(`${SHOTS}/proberen-${name}-overleg-${w}-${scheme}.png`);
    }
    await P.send('Emulation.setEmulatedMedia', { features: [] }); await P.size(1440, 900);
    return tid;
  };
  const t1 = await guest(V, 'invaller', 'invaller');
  check((await doc(A, id)).body === before, 'invaller: nothing changed for the band');
  const lid = await call(A, 'GET', `/api/threads/${t1}`);
  check(lid.status === 200 && lid.j.thread?.decision?.guest === true, 'a lid sees the invaller\'s proposal, marked a guest\'s', lid.status);
  check((await call(D, 'GET', `/api/threads/${t1}`)).status === 404, 'the coach does not see the invaller\'s proposal');
  check((await call(V, 'POST', `/api/threads/${t1}/vote`, { choice: 'ja' })).status === 403, 'the invaller does not vote on their own proposal');
  await A.go(`/overleg/onderwerpen?onderwerp=${t1}`);
  check(await A.until(`const s=document.querySelector('.tkDecision');return s&&!!s.querySelector('[data-vote=ja]')&&/Gaat alleen door als een lid akkoord geeft/.test(s.textContent)`), 'a lid gets Akkoord and Bezwaar and the same rule');
  await V.click('.tkDecision [data-decision=withdraw]');
  await sleep(300);
  await V.click('.tkDecision [data-decision=withdraw]'); // armed: the second tap is Echt intrekken
  check(await V.until(`return (await (await fetch('/api/threads/${t1}')).json()).thread?.decision?.state==='withdrawn'`), 'the invaller withdraws it');
  const t2 = await guest(D, 'coach', 'coach');
  check((await call(V, 'GET', `/api/threads/${t2}`)).status === 404, 'the invaller does not see the coach\'s proposal');
  check((await call(D, 'POST', `/api/threads/${t2}/decision`, { action: 'apply', review: 1 })).status === 403, 'the coach cannot apply it');
  const tempo = await call(D, 'POST', '/api/threads/change', { kind: 'tempo', song: id, base: (await doc(A, id)).rev, bpm: 120, deadline: Date.now() + 3600e3 });
  check(tempo.status === 403, 'the coach proposes no other kind', tempo.status);
  check((await doc(A, id)).body === before, 'coach: nothing changed for the band');
  finish();
} catch (e) { finish(e) }
