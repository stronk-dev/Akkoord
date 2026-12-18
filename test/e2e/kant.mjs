// P44. Kanttekeningen: a margin note beside a section or a line, added from
// the sheet in a few taps, kept in the song text as a ">>" line under what it
// belongs to, shown in the margin at 1440 (and on stage and paper) and as a
// marker that opens on a tap at 390. The scat drops them (Go: internal/scat).
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const p = await page(base);
const shot = async name => { if (process.env.E2E_SHOTS) await p.shot(process.env.E2E_SHOTS + '/kant-' + name + '.png') };
const body = (id) => p.ev(`return (await (await fetch('/api/songs/${id}')).json()).body`);
const song = `Title: Kantlijn
Key: Am

[Couplet 1]
Am        F
Regen op het dak
C         G
valt zacht op straat

[Refrein]
F         G
Laat maar komen
Am        F
alles wat er komt
`;
// Pick a menu item by its label (the shared context menu).
const pick = (label) => p.until(`const b=[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.includes(${JSON.stringify(label)}));if(b){b.click();return true}`, 3000);
const answer = async (text) => {
  check(await p.until("return !!document.querySelector('dialog.dlg[open] input[name=v]')", 3000), 'the kanttekening field opens in place');
  await p.ev(`const i=document.querySelector('dialog.dlg[open] input[name=v]');i.value=${JSON.stringify(text)};i.form.requestSubmit(i.form.querySelector('.pri'))`);
};

try {
  await p.join(invite, 'Noor');
  await p.size(1440, 900); await sleep(250);
  const id = await p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(song)}})});return (await r.json()).id`);
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  await p.go('/liedjes/' + id);
  check(await p.until("return !!document.querySelector('#pages .ak-sh[data-hr]')"), 'the sheet is drawn');
  check(await p.ev("return !document.querySelector('#pages .ak-km')"), 'no margin while the song has no kanttekening');

  // Journey 1 (1440): tap the Refrein header, Kanttekening…, type, Bewaren.
  await p.ev(`[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith('Refrein')).click()`);
  check(await pick('Kanttekening'), 'a tap on a section header offers Kanttekening');
  await answer('Fuzz aan · ingetogen, bouwt op');
  check(await p.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('[Refrein]\\n>> Fuzz aan · ingetogen, bouwt op\\nF')`, 8000), 'saved as a ">>" line right under the header');
  const side = await p.until(`const n=document.querySelector('#pages .ak-kt.ak-ks'); if(!n) return;
    const sec=n.closest('.ak-b'), h=sec.querySelector('.ak-sh'), lines=[...sec.querySelectorAll('.ak-ly,.ak-cl')];
    const nr=n.getBoundingClientRect(), hr=h.getBoundingClientRect(), right=Math.max(...lines.map(l=>l.getBoundingClientRect().right));
    return {text:n.textContent, level:Math.abs(nr.top-hr.top)<hr.height, beside:nr.left>=right-1, bracket:!!sec.querySelector('.ak-kb'), whole:n.scrollHeight<=n.clientHeight+1,
      wide:lines.filter(l=>l.scrollWidth>l.clientWidth+1).length}`, 4000);
  check(side?.text === 'Fuzz aan · ingetogen, bouwt op' && side.level && side.beside && side.bracket && side.whole && !side.wide,
    'at 1440 the section note sits in the margin level with its header, with a bracket, whole, the text untouched', side);

  // Journey 2: a personal cue on one line, from the line's own menu.
  await p.ev(`const l=[...document.querySelectorAll('#pages .ak-ly')].find(x=>x.textContent.includes('alles wat er komt'));
    const r=l.getBoundingClientRect();l.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+4}))`);
  check(await pick('Kanttekening'), "a line's menu offers Kanttekening");
  await answer('stop op 4, gitaar alleen');
  check(await p.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('alles wat er komt\\n>> stop op 4, gitaar alleen')`, 8000), 'a line note is saved under its lyric');
  const tick = await p.until(`const n=[...document.querySelectorAll('#pages .ak-kt:not(.ak-ks)')].find(x=>x.textContent.startsWith('stop op 4'));
    const l=[...document.querySelectorAll('#pages .ak-ly')].find(x=>x.textContent.includes('alles wat er komt'));
    if(!n||!l) return; const a=n.getBoundingClientRect(), b=l.getBoundingClientRect(); return {level:Math.abs(a.top-b.top)<b.height}`, 4000);
  check(tick?.level, 'the line note sits level with its line', tick);
  await sleep(300);
  await shot('sheet-1440');

  // Editing: tap the note, Bewerken…, change it; the undo bar comes along.
  await p.ev(`document.querySelector('#pages .ak-kt.ak-ks').click()`);
  check(await pick('Bewerken'), 'tapping a kanttekening offers Bewerken');
  await answer('Fuzz aan');
  check(await p.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.includes('[Refrein]\\n>> Fuzz aan\\nF') && b.split('>> ').length===3`, 8000), 'editing replaces the line, never adds one');
  check(await p.until("return !document.getElementById('sheetUndo').hidden", 2000), 'Ongedaan maken is offered after the edit');

  // Stage and paper.
  await p.click('#sStage');
  check(await p.until("return [...document.querySelectorAll('#stage:not([hidden]) .ak-kt')].map(n=>n.textContent).join('|').includes('Fuzz aan')", 4000), 'the stage shows the kanttekening in its margin');
  await sleep(300); await shot('stage-1440');
  await p.click('#stageX'); await p.until("return document.getElementById('stage').hidden");
  await p.ev("window.print=()=>{};document.getElementById('sPrint').click()");
  check(await p.until("return [...document.querySelectorAll('#print .ak-kt')].length===2", 3000), 'the printed sheet carries both kanttekeningen');

  // Journey 3 (390): a chip on the header, a marker at the line; a tap shows it.
  await p.size(390, 844); await sleep(400);
  const phone = await p.until(`const c=document.querySelector('#pages .ak-kc'), d=document.querySelector('#pages .ak-kd'); if(!c||!d) return;
    const pages=document.getElementById('pages');
    return {chip:c.textContent.trim(), marker:d.getAttribute('aria-label'), side:pages.scrollWidth>pages.clientWidth+1, margin:!document.querySelector('#pages .ak-kt')}`, 4000);
  check(phone?.chip === 'Fuzz aan' && phone.marker === 'Kanttekening: stop op 4, gitaar alleen' && !phone.side && phone.margin,
    'at 390 the section note rides on its header and the line note is a marker; nothing scrolls sideways', phone);
  await shot('sheet-390');
  await p.click('#pages .ak-kd');
  check(await p.until("return [...document.querySelectorAll('.ctx .ctxi')].some(x=>x.textContent.includes('stop op 4, gitaar alleen'))", 2000), 'tapping the marker shows the whole note');
  await shot('open-390');
  // Removing it from the same place.
  check(await pick('Weghalen'), 'the marker menu offers Weghalen');
  check(await p.until(`return !(await (await fetch('/api/songs/${id}')).json()).body.includes('stop op 4')`, 8000), 'Weghalen removes the line from the text');
  check(await p.until("return !document.querySelector('#pages .ak-kd')", 3000), 'and the marker from the sheet');
  check((await body(id)).includes('>> Fuzz aan'), 'the section note stays');
  finish();
} catch (e) { finish(e) }
