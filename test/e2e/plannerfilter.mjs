// The planner's month and list (G24; UX §4ay, Maand and the list). A band of four plans the
// coming month: Anna (zang, the founder), Bram (bas), Cas (gitaar) and Jules
// (gitaar, and drums when needed). Next month:
//   - day 3 avond: everyone can            → green, "Iedereen kan"
//   - day 4 avond: three can, Jules cannot → his face grey with a red ×,
//                                            "Jules kan niet", a red dot on the phone; still a candidate
//   - day 5 avond: two can
//   - day 6: a rehearsal on the avond, Bram can on the middag → the middag stays a normal candidate
//   - day 7 middag: only Jules can (drums covered through his other role)
//   - day 8 avond: two can; Anna fills in for Cas from a face, then Cas answers himself
// The date and the space around the parts open the day: a pointer, a hover
// outline with "Openen ›", a focus ring. From 701 px one tap on a part flips my
// answer (kan, misschien, kan niet, open) with Ongedaan maken (S74); on a phone
// the whole day opens it. Every date of this month keeps its cell; a past day
// and a part the filter drops stay in place, greyed and hatched (S74). Filter opens a bar (Minstens, Gedekt, Dagdelen);
// parts that fail fade with their reason and fold into "Valt af door je
// filter"; the filter is kept in the account per band; Delen starts from it;
// Wissen clears it. Phone (390) and desktop (1440); with E2E_SHOTS light and
// dark shots of each state for the visual review.
// usage: node test/e2e/plannerfilter.mjs <baseURL> <newBand> <direct> <direct> <direct>   (see runner.mjs)
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { clipped } from './labels.mjs';
const [base, one, two, three, four] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
// The French planner's word for an open answer (W57: one line under a face's name).
const OPEN_FR = 'attente';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const pad = n => String(n).padStart(2, '0');
const now = new Date(), next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
const MONTH = `${next.getFullYear()}-${pad(next.getMonth() + 1)}`;
const D = n => `${MONTH}-${pad(n)}`;
const cell = (n, part = 'avond') => `#plGrid .pday[data-day="${D(n)}"] .pp[data-part=${part}]`;
const row = (n, part = 'avond') => `#plList .plrow[data-day="${D(n)}"][data-part=${part}]`;
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shown = (p, sel) => p.ev(`const e=document.querySelector(${JSON.stringify(sel)});return !!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'`);
const box = (p, sel) => p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2}`);

try {
  const A = await page(base), B = await page(base), C = await page(base), J = await page(base);
  // Name the expression behind an exception (an intermittent one after the filter section, seen since S74).
  for (const k of ['ev', 'until']) { const f = A[k].bind(A); A[k] = async (c, ...r) => { try { return await f(c, ...r) } catch (e) { console.log('FAIL DEBUG ' + k + ': ' + String(c).replace(/\s+/g, ' ').slice(0, 300)); throw e } } }
  await A.join(one, 'Anna'); await B.join(two, 'Bram'); await C.join(three, 'Cas'); await J.join(four, 'Jules');
  const band = (await call(A, 'GET', '/api/me')).j.workspace.id;
  await call(A, 'PUT', '/api/planner/roles', { roles: ['zang'], usual: ['zang'] });
  await call(B, 'PUT', '/api/planner/roles', { roles: ['bas'], usual: ['bas'] });
  await call(C, 'PUT', '/api/planner/roles', { roles: ['gitaar'], usual: ['gitaar'] });
  await call(J, 'PUT', '/api/planner/roles', { roles: ['gitaar', 'drums'], usual: ['gitaar'] });
  const say = async (p, n, part, answer) => (await call(p, 'PUT', '/api/planner/availability', { day: D(n), part, answer })).status;
  for (const p of [A, B, C, J]) await say(p, 3, 'avond', 'kan');
  for (const p of [A, B, C]) await say(p, 4, 'avond', 'kan');
  await say(J, 4, 'avond', 'niet');
  for (const p of [A, B]) await say(p, 5, 'avond', 'kan');
  await say(B, 6, 'middag', 'kan');
  await say(J, 7, 'middag', 'kan');
  for (const p of [A, B]) await say(p, 8, 'avond', 'kan');
  const ev = await call(A, 'POST', '/api/planner/events', { day: D(6), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '20:00' });
  check(ev.status === 201, 'setup: four members, answers next month and a rehearsal', ev);

  const open = async (p, w) => {
    await p.size(w, w < 700 ? 844 : 900);
    await p.go(`/planner/${MONTH}`);
    return p.until(`return !!document.querySelector(${JSON.stringify(cell(3))})&&!!document.querySelector(${JSON.stringify(row(3))})`, 9000);
  };

  // ---------- 1440: the whole cell is a target ----------
  check(await open(A, 1440), '1440: Maand opens next month with the list beside it');
  const lay = await A.ev(`const g=document.querySelector('.plmonth').getBoundingClientRect(),l=document.getElementById('plList').getBoundingClientRect();return {side:l.left>=g.right-1&&l.width>=380,top:Math.abs(l.top-g.top)<40}`);
  check(lay.side, '1440: the list stands beside the month', lay);
  const dn = await A.ev(`const d=document.querySelector('.pday[data-day="${D(5)}"]'),b=d.querySelector('.dn');const r=d.getBoundingClientRect(),q=b.getBoundingClientRect();return {cover:Math.abs(r.width-q.width)<3&&Math.abs(r.height-q.height)<3,cur:getComputedStyle(b).cursor,pp:getComputedStyle(d.querySelector('.pp')).cursor}`);
  check(dn.cover && dn.cur === 'pointer' && dn.pp === 'pointer', '1440: the date button covers the whole cell; the pointer shows on it and on the parts', dn);
  const c5 = await box(A, `.pday[data-day="${D(5)}"] .dnn`);
  await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c5.cx + 30, y: c5.cy + 2, button: 'none', buttons: 0 });
  await sleep(350);
  // A headless browser has no hovering pointer, so (hover:hover) never matches there. Check that
  // the mouse is over the day, then apply the page's own hover rules as they are to see their effect.
  const hov = await A.ev(`const d=document.querySelector('.pday[data-day="${D(5)}"]');const on=d.matches(':hover');const out=[];
    for(const sh of document.styleSheets){let rs;try{rs=sh.cssRules}catch{continue}for(const r of rs)if(r.media&&/hover:\\s*hover/.test(r.conditionText||'')&&/\\.pday:hover/.test(r.cssText))for(const x of r.cssRules)out.push(x.cssText)}
    if(!matchMedia('(hover:hover)').matches){const st=document.createElement('style');st.id='hoverNow';st.textContent=out.join('');document.head.append(st)}
    await new Promise(r=>setTimeout(r,250));
    return {on,rules:out.length,o:getComputedStyle(d.querySelector('.dno')).opacity,text:d.querySelector('.dno').textContent.trim(),ring:getComputedStyle(d).boxShadow,cursor:getComputedStyle(d.querySelector('.dn')).cursor}`);
  check(hov.on && hov.rules >= 2 && hov.o === '1' && /Openen/.test(hov.text) && hov.ring !== 'none', '1440: hovering a day outlines it and says Openen ›', hov);
  if (SHOTS) { await A.shot(`${SHOTS}/g24-hover-1440-light.png`) }
  await A.ev(`document.getElementById('hoverNow')?.remove()`);
  await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5, button: 'none', buttons: 0 });
  await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await A.ev(`document.querySelector('.pday[data-day="${D(5)}"] .dn').focus()`);
  check(await A.until(`return getComputedStyle(document.querySelector('.pday[data-day="${D(5)}"]')).outlineStyle==='solid'`, 2000), '1440: a focused day shows a ring');

  // A cell's faces: who can, and Jules grey with a red ×.
  const f4 = await A.ev(`const c=document.querySelector(${JSON.stringify(cell(4))});return {can:c.querySelectorAll('.plcf>.av').length,no:c.querySelectorAll('.plcf .plno').length,x:!!c.querySelector('.plno .plx'),fade:c.classList.contains('s-fade')}`);
  check(f4.can === 3 && f4.no === 1 && f4.x && !f4.fade, '1440: day 4 shows three faces and Jules grey with a red ×; it stays a candidate', f4);
  check(await A.ev(`const c=document.querySelector(${JSON.stringify(cell(3))});return c.classList.contains('ok')&&c.querySelectorAll('.plcf>.av').length===4`), '1440: day 3 (everyone can) is green with four faces');
  const six = await A.ev(`const m=document.querySelector(${JSON.stringify(cell(6, 'middag'))}),a=document.querySelector(${JSON.stringify(cell(6))});return {m:m.className,a:a.className,ev:a.querySelector('.evb')?.textContent}`);
  check(/s-answered/.test(six.m) && !/s-fade|s-event/.test(six.m) && /s-event/.test(six.a) && /Repetitie/.test(six.ev), 'day 6: the rehearsal on the avond; the middag stays a normal candidate', six);

  // One tap on a part flips my answer (S74; the leader: "it was very nice to
  // quickly flip dates"), with Ongedaan maken; a tap on the date opens the day.
  const mine = async () => JSON.stringify((await call(A, 'GET', `/api/planner?from=${D(5)}&to=${D(5)}`)).j.availability.filter(x => x.part === 'middag'));
  const was = await mine();
  const ppCss = await A.ev(`const out=[];for(const sh of document.styleSheets){let rs;try{rs=sh.cssRules}catch{continue}const walk=rs=>{for(const r of rs){if(r.cssRules&&!r.selectorText)walk(r.cssRules);else if(r.selectorText&&/\\.pp:(hover|active)/.test(r.selectorText)&&/background/.test(r.cssText))out.push(r.selectorText)}};walk(rs)}return out`);
  check(ppCss.some(x => /\.pp:active/.test(x)) && ppCss.some(x => /\.pp:hover/.test(x)), '1440: a part has its own hover and pressed look, so it reads as a button', ppCss);
  await A.click(cell(5, 'middag'));
  check(await A.until(`return document.querySelector(${JSON.stringify(cell(5, 'middag'))})?.dataset.mine==='kan'&&!!document.querySelector(${JSON.stringify(cell(5, 'middag') + ' .me.a-kan')})&&[...document.querySelectorAll('#toast button')].some(b=>/Ongedaan/.test(b.textContent))`), '1440: one tap on the middag flips my answer to kan, shows it in the part and offers Ongedaan maken');
  check(await A.until(`return !document.body.classList.contains('insp-open')`, 1500), '1440: the tap on a part does not open the day');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s74-flip-1440-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);
  // The save runs behind the toast; on a busy machine it can take a few seconds.
  let saved = '';
  for (let i = 0; i < 20 && !/"kan"/.test(saved); i++) { await sleep(500); saved = await mine() }
  check(/"kan"/.test(saved), '1440: the flip is saved', saved);
  await A.click(cell(5, 'middag'));
  check(await A.until(`return document.querySelector(${JSON.stringify(cell(5, 'middag'))})?.dataset.mine==='misschien'`), '1440: a second tap goes on to misschien');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent)).click()`);
  check(await A.until(`return document.querySelector(${JSON.stringify(cell(5, 'middag'))})?.dataset.mine==='kan'`), '1440: Ongedaan maken puts kan back');
  await A.click(cell(5, 'middag')); await A.until(`return document.querySelector(${JSON.stringify(cell(5, 'middag'))})?.dataset.mine==='misschien'`);
  await A.click(cell(5, 'middag')); await A.until(`return document.querySelector(${JSON.stringify(cell(5, 'middag'))})?.dataset.mine==='niet'`);
  await A.click(cell(5, 'middag'));
  check(await A.until(`return document.querySelector(${JSON.stringify(cell(5, 'middag'))})?.dataset.mine===''`), '1440: the round ends empty again (kan, misschien, kan niet, open)');
  // The taps' saves go out one after another (planner putChain): wait for the last to land, not a fixed pause.
  let end5 = await mine();
  for (const t0 = Date.now(); end5 !== was && Date.now() - t0 < 15000; end5 = await mine()) await sleep(300);
  check(end5 === was, '1440: back to no answer on the server', { was, now: end5 });
  // The date opens the day.
  const d5 = await box(A, `.pday[data-day="${D(5)}"] .dnn`);
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: d5.cx, y: d5.cy, button: 'left', buttons: 1, clickCount: 1 });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: d5.cx, y: d5.cy, button: 'left', buttons: 0, clickCount: 1 });
  check(await A.until(`return document.querySelector('.pday.sel')?.dataset.day==='${D(5)}'&&!!document.querySelector('#inspB .plpart[data-part=middag]')`), '1440: a tap on the date opens day 5');
  await sleep(400);
  check(await mine() === was, '1440: opening the day changed no answer');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-day-1440-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);
  await A.ev(`document.getElementById('inspX').click()`);
  await A.until(`return !document.body.classList.contains('insp-open')`);

  // ---------- the list ----------
  const r3 = await A.ev(`const r=document.querySelector(${JSON.stringify(row(3))});return {tag:r.querySelector('.pltag.ok')?.textContent,faces:[...r.querySelectorAll('.plf')].map(f=>f.querySelector('.plnm').textContent+':'+f.querySelector('.w').textContent)}`);
  check(r3.tag === 'Iedereen kan' && r3.faces.length === 4 && r3.faces.includes('Jij:kan'), 'list: day 3 says Iedereen kan with four faces, names and words', r3);
  const r4 = await A.ev(`const r=document.querySelector(${JSON.stringify(row(4))});return {no:r.querySelector('.pltag.no')?.textContent.trim(),st:r.querySelector('.plst2').textContent,jules:[...r.querySelectorAll('.plf')].find(f=>f.textContent.includes('Jules'))?.className}`);
  check(r4.no === 'Jules kan niet' && /3 van 4/.test(r4.st) && /f-niet/.test(r4.jules), 'list: day 4 says "Jules kan niet" in red, 3 van 4 kunnen', r4);
  const evRow = await A.ev(`const h=[...document.querySelectorAll('#plList h2')].map(x=>x.textContent);const r=document.querySelector(${JSON.stringify(row(6))});const m=document.querySelector(${JSON.stringify(row(6, 'middag'))});return {h,ev:r?.classList.contains('isev')&&r.querySelector('.pltag.ev')?.textContent,evFirst:r&&r.compareDocumentPosition(document.querySelectorAll('#plList h2')[1])&Node.DOCUMENT_POSITION_FOLLOWING,mid:!!m&&!m.classList.contains('isev')}`);
  check(/^Afspraken/.test(evRow.h[0]) && /^Ingevuld/.test(evRow.h[1]) && evRow.ev === 'Repetitie 20:00' && evRow.evFirst && evRow.mid, 'list: Afspraken first (the rehearsal), then Ingevuld with day 6 middag', evRow);
  // My own answer in a row, with Ongedaan maken.
  await A.click(`${row(5)} .plans [data-ans=misschien]`);
  check(await A.until(`return document.querySelector(${JSON.stringify(row(5) + ' [data-ans=misschien]')})?.getAttribute('aria-pressed')==='true'&&[...document.querySelectorAll('#toast button')].some(b=>/Ongedaan/.test(b.textContent))`), 'list: Misschien in the row, with Ongedaan maken');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent)).click()`);
  check(await A.until(`return document.querySelector(${JSON.stringify(row(5) + ' [data-ans=kan]')})?.getAttribute('aria-pressed')==='true'`), 'list: Ongedaan maken puts kan back');
  // A face: Invullen voor Cas (E12; G23's mode, entered from the face). The list's buttons become his until Klaar.
  await A.ev(`[...document.querySelectorAll(${JSON.stringify(row(8) + ' [data-face]')})].find(f=>f.textContent.includes('Cas')).click()`);
  const fm = await A.until(`const m=document.querySelector('.pop.ctx');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
  check(fm && fm.some(x => x.startsWith('Invullen voor Cas')), 'list: Cas\'s face offers Invullen voor Cas', fm);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.trim().startsWith('Invullen voor Cas')).click()`);
  const strip = await A.until(`const s=document.querySelector('#plList .plforstrip');return s&&s.textContent.trim()`);
  check(/Je vult in voor Cas/.test(strip || '') && /Klaar/.test(strip || ''), 'list: a strip "Je vult in voor Cas · Klaar"', strip);
  check(await A.ev(`return !!document.querySelector(${JSON.stringify(row(8) + ' .plans[data-for]')})&&document.querySelector(${JSON.stringify(row(8) + ' .plans [data-ans=kan]')}).getAttribute('aria-pressed')==='false'`), 'list: row 8 shows Cas\'s (empty) answer, not mine');
  await A.click(`${row(8)} .plans [data-ans=niet]`);
  check(await A.until(`const f=[...document.querySelectorAll(${JSON.stringify(row(8) + ' .plf')})].find(f=>f.textContent.includes('Cas'));return f&&f.classList.contains('f-niet')&&/via Anna/.test(f.textContent)&&[...document.querySelectorAll('#toast button')].some(b=>/Ongedaan/.test(b.textContent))`), 'list: Kan niet for Cas, via Anna, with Ongedaan maken');
  check(await A.ev(`const p=document.querySelector(${JSON.stringify(row(3))} + ' .plself');return p&&p.textContent.replace(/\\s+/g,' ').trim()`) === 'Cas zelf: kan', 'list: where Cas answered himself it reads "Cas zelf: kan", without buttons');
  if (SHOTS) { await A.ev(`document.querySelector(${JSON.stringify(row(8))}).scrollIntoView({block:'center'})`); await sleep(250); await A.shot(`${SHOTS}/g24-forwho-1440-light.png`) }
  await A.click('#plList [data-a=fordone]');
  check(await A.until(`return !document.querySelector('#plList .plforstrip')&&document.querySelector(${JSON.stringify(row(8) + ' .plans [data-ans=kan]')})?.getAttribute('aria-pressed')==='true'`), 'list: Klaar: the buttons are mine again');
  // His own answer still wins.
  await say(C, 8, 'avond', 'kan');
  await A.go(`/planner/${MONTH}`); await A.until(`return !!document.querySelector(${JSON.stringify(row(8))})`);
  check(await A.ev(`const f=[...document.querySelectorAll(${JSON.stringify(row(8) + ' .plf')})].find(f=>f.textContent.includes('Cas'));return f.classList.contains('f-kan')&&!/via/.test(f.textContent)`), 'list: Cas\'s own answer replaces what Anna filled in');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-maand-1440-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);

  // ---------- M77: candidate dates ranked by how many can ----------
  // A member: "kandidaat-datums ordenen op meeste mogelijkheden". Bram adds a
  // misschien on day 7 middag. Ingevuld then reads 3 (4 kan), 8 (3 kan), 4 (3
  // kan, Jules kan niet), 5 (2), 7 middag (1 kan, 1 misschien), 6 middag (1 kan):
  // most kan, then most misschien, then fewest kan niet, then the earlier date.
  await say(B, 7, 'middag', 'misschien');
  await A.go(`/planner/${MONTH}`); await A.until(`return !!document.querySelector(${JSON.stringify(row(7, 'middag'))})`);
  const order = () => A.ev(`const h=[...document.querySelectorAll('#plList h2')][1];const out=[];for(let n=h.closest('.plhrow')?.nextElementSibling??h.nextElementSibling;n&&n.matches('.plrow');n=n.nextElementSibling)out.push(n.dataset.day.slice(8)+n.dataset.part[0]);return out.join(' ')`);
  const ranked = '03a 08a 04a 05a 07m 06m', byDate = '03a 04a 05a 06m 07m 08a';
  const o1 = await order();
  check(o1 === ranked, 'M77 list: Ingevuld ranks by most kan, then misschien, then fewest kan niet, then the date', o1);
  const sw = await A.ev(`const s=document.querySelector('#plList .plsort');return s&&[...s.querySelectorAll('[data-plsort]')].map(b=>b.textContent+':'+b.getAttribute('aria-pressed')).join('|')`);
  check(sw === 'Meeste kunnen:true|Op datum:false', 'M77 list: Volgorde Meeste kunnen · Op datum beside the heading, Meeste kunnen on', sw);
  const st = await A.ev(`return [${JSON.stringify(row(8))},${JSON.stringify(row(7, 'middag'))},${JSON.stringify(row(4))}].map(s=>document.querySelector(s+' .plst2').textContent)`);
  check(st[0] === '3 van 4 kunnen · 1 nog niet' && st[1] === '1 van 4 kunnen · 1 misschien · 2 nog niet' && /^3 van 4 kunnen$/.test(st[2]), 'M77 list: each row counts kan, misschien and nog niet (silence is not kan niet)', st);
  await A.click('#plList [data-plsort=date]');
  check(await A.until(`return [...document.querySelectorAll('#plList [data-plsort]')].map(b=>b.getAttribute('aria-pressed')).join()==='false,true'`), 'M77 list: Op datum switches');
  const o2 = await order();
  check(o2 === byDate, 'M77 list: Op datum puts the rows back in date order', o2);
  check(await A.until(`const r=await (await fetch('/api/me/settings')).json();return r.settings.planSort==='date'`), 'M77 list: the order is kept in the account');
  await A.click('#plList [data-plsort=most]');
  check(await A.until(`return document.querySelector('#plList [data-plsort=most]')?.getAttribute('aria-pressed')==='true'`) && (await order()) === ranked, 'M77 list: Meeste kunnen ranks again');
  // Answering in the list keeps the order: day 8 drops to 2 kan with my kan niet, yet stays where it was.
  await A.click(`${row(8)} .plans [data-ans=niet]`);
  check(await A.until(`return document.querySelector(${JSON.stringify(row(8) + ' [data-ans=niet]')})?.getAttribute('aria-pressed')==='true'`), 'M77 list: my kan niet on day 8');
  const o3 = await order();
  check(o3 === ranked, 'M77 list: the rows hold still while I answer (no jump under the finger)', o3);
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?.click()`);
  check(await A.until(`return document.querySelector(${JSON.stringify(row(8) + ' [data-ans=kan]')})?.getAttribute('aria-pressed')==='true'`), 'M77 list: Ongedaan maken puts my kan back');
  const anna = (await call(A, 'GET', '/api/me')).j.id;
  for (let i = 0, a8 = ''; i < 30 && a8 !== 'kan'; i++) { await sleep(300); a8 = (await call(A, 'GET', `/api/planner?from=${D(8)}&to=${D(8)}`)).j.availability.find(x => x.part === 'avond' && x.member === anna)?.answer ?? '' }
  if (SHOTS) for (const w of [1440, 390]) for (const t of [false, true]) { await A.size(w, w < 700 ? 844 : 900); await dark(A, t); await sleep(250); await A.ev(`document.querySelector('#plList .plhrow')?.scrollIntoView({block:'start'})`); await sleep(200); await A.shot(`${SHOTS}/m77-list-${w}-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false); await A.size(1440, 900);
  // Datum prikken's dates rank the same way, with the same words; the letters stay in date order.
  await A.go(`/planner/${MONTH}`); await A.until(`return !!document.querySelector(${JSON.stringify(row(3))})`);
  await A.click('#plHead [data-a=prik]');
  const fo = await A.until(`const bs=[...document.querySelectorAll('.prikform [data-date]')];if(bs.length<12)return false;return bs.slice(0,6).map(b=>b.dataset.date.slice(8,10)+b.dataset.date.split(' ')[1][0]).join(' ')`, 9000);
  check(fo === ranked, 'M77 Datum prikken: the dates rank by most can', fo);
  const fl = await A.ev(`const b=s=>document.querySelector('.prikform [data-date="'+s+'"]');return {l3:b('${D(3)} avond').querySelector('b').textContent,c3:b('${D(3)} avond').querySelector('.small').textContent,c7:b('${D(7)} middag').querySelector('.small').textContent,c1:b('${D(1)} middag').querySelector('.small').textContent,sw:[...document.querySelectorAll('.prikform [data-psort]')].map(x=>x.getAttribute('aria-pressed')).join()}`);
  check(fl.l3 === 'F' && fl.c3 === '4 kan' && fl.c7 === '1 kan · 1 misschien · 2 nog niet' && fl.c1 === '0 kan · 4 nog niet' && fl.sw === 'true,false', 'M77 Datum prikken: counts per date, nog niet for silence, letters by date', fl);
  if (SHOTS) for (const w of [390, 1440]) for (const t of [false, true]) { await A.size(w, w < 700 ? 844 : 900); await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/m77-prik-${w}-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false); await A.size(1440, 900);
  await A.click('.prikform [data-psort=date]');
  check(await A.until(`const b=document.querySelector('.prikform [data-date]');return b?.dataset.date==='${D(1)} middag'&&b.querySelector('b').textContent==='A'`), 'M77 Datum prikken: Op datum lists by date');
  await A.click('.prikform [data-psort=most]');
  await A.until(`return document.querySelector('.prikform [data-date]')?.dataset.date==='${D(3)} avond'`);
  await A.ev(`document.querySelector('.prikform [data-close]').click()`);
  await sleep(300);

  // ---------- the filter ----------
  check(await A.ev(`const b=document.querySelector('#plHead [data-a=filter]');return !!b&&b.getAttribute('aria-expanded')==='false'&&!document.getElementById('plFilter')`), 'filter: a Filter button in the head, the bar closed');
  await A.click('#plHead [data-a=filter]');
  check(await A.until(`return document.querySelector('#plHead [data-a=filter]').getAttribute('aria-expanded')==='true'&&!!document.querySelector('#plFilter [data-fmin="1"]')`), 'filter: the button opens a bar');
  const chips = await A.ev(`return [...document.querySelectorAll('#plFilter [data-frole]')].map(b=>b.dataset.frole).join('|')`);
  check(chips === 'bas|drums|gitaar|zang', 'filter: Gedekt offers every role anyone plays, drums too', chips);
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-filterbar-1440-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);
  for (let i = 0; i < 3; i++) { await A.click('#plFilter [data-fmin="1"]'); await sleep(150) }
  check(await A.until(`return document.querySelector('#plFilter output')?.textContent==='3'`), 'filter: Minstens 3');
  const f5 = await A.until(`const c=document.querySelector(${JSON.stringify(cell(5))});return c?.classList.contains('s-fade')&&c.querySelector('.why')?.textContent`);
  check(/^2 van 3/.test(f5 || ''), 'filter: day 5 fades, "2 van 3 kunnen"', f5);
  const h5 = await A.ev(`const c=document.querySelector(${JSON.stringify(cell(5))}),o=document.querySelector(${JSON.stringify(cell(3))});return {bg:getComputedStyle(c).backgroundImage,h:Math.round(c.getBoundingClientRect().height),oh:Math.round(o.getBoundingClientRect().height)}`);
  check(/repeating-linear-gradient/.test(h5.bg) && h5.h >= 40, 'filter: day 5 stays in place, greyed and hatched, as a part of normal size (S74)', h5);
  check(await A.ev(`return !document.querySelector(${JSON.stringify(cell(4))}).classList.contains('s-fade')`), 'filter: day 4 (three can, one cannot) still passes');
  await A.click('#plFilter [data-frole=drums]');
  const f4d = await A.until(`const c=document.querySelector(${JSON.stringify(cell(4))});return c?.classList.contains('s-fade')&&c.querySelector('.why')?.textContent`);
  check(f4d === 'Jules kan niet', 'filter: with drums covered, day 4 fades: "Jules kan niet" (he alone drums)', f4d);
  const tip4 = await A.ev(`const c=document.querySelector(${JSON.stringify(cell(4))});return {tip:c.dataset.tip,label:c.getAttribute('aria-label')}`);
  check(tip4.tip === 'Geen drums: Jules kan niet' && /Geen drums: Jules kan niet/.test(tip4.label), 'filter: the cell\'s tooltip and name say the whole sentence', tip4);
  check(await A.ev(`return !document.querySelector(${JSON.stringify(cell(3))}).classList.contains('s-fade')`), 'filter: day 3 passes (Jules plays drums when needed)');
  await A.click('#plFilter [data-fpart=middag]');
  check(await A.until(`return document.querySelector(${JSON.stringify(cell(6, 'middag'))})?.classList.contains('s-fade')`), 'filter: middag off, the middagen fade');
  check(await A.ev(`return document.querySelector('#plFilter [data-fpart=avond]').click(),new Promise(r=>setTimeout(()=>r(document.querySelector('#plFilter [data-fpart=avond]')?.getAttribute('aria-pressed')==='true'),300))`), 'filter: the last day part cannot be switched off');
  await A.click('#plFilter [data-a=fdone]');
  const sum = await A.until(`const s=document.querySelector('#plHead .plfsum');return !document.getElementById('plFilter')&&s&&{t:s.textContent.trim(),n:document.querySelector('#plHead [data-a=filter] .plfn')?.textContent}`);
  check(sum && /Minstens 3/.test(sum.t) && /drums/.test(sum.t) && /avond/.test(sum.t) && /Wissen/.test(sum.t) && sum.n === '3', 'filter: Klaar closes the bar; the button counts 3 and a summary line with Wissen follows', sum);
  const lst = await A.ev(`const h=[...document.querySelectorAll('#plList h2')].map(x=>x.textContent);const d=document.querySelector('#plList details[data-fold=faded]');const r_=r=>r.querySelector('.r')?.textContent??('no .r: '+r.outerHTML.slice(0,160));return {h:h[1],fold:d?.querySelector('summary')?.textContent??(d&&'no summary: '+d.outerHTML.slice(0,200)),rows:[...(d?.querySelectorAll('.plfrow[data-day]')??[])].map(r=>r.dataset.day+' '+r.dataset.part+': '+r_(r)),off:[...(d?.querySelectorAll('.plfrow[data-offpart]')??[])].map(r=>r.dataset.offpart+': '+r_(r))}`);
  check(/^Past bij je filter/.test(lst.h) && /Valt af door je filter/.test(lst.fold) && lst.rows.some(r => r === `${D(4)} avond: Geen drums: Jules kan niet`) && lst.rows.some(r => r === `${D(5)} avond: 2 van de 3 die je zoekt kunnen`), 'filter: the list shows what fits; the rest folds with its reason under Valt af door je filter', lst);
  // A day part that is off as a whole (S65): one line in the fold, not a row per day.
  check(!lst.rows.some(r => / middag:/.test(r)) && lst.off.join('|') === 'middag: Middagen staan uit in je filter', 'filter: the middagen fold into one line "Middagen staan uit in je filter", no row per day', lst.off);
  // The line keeps its words when the offline badges repaint (S70): it was marked
  // data-off, the offline badges' own marker, and a repaint emptied it.
  const painted = await A.ev(`dispatchEvent(new Event('offline'));await new Promise(r=>setTimeout(r,150));const t=document.querySelector('#plList details[data-fold=faded] .plfoff')?.textContent.trim();dispatchEvent(new Event('online'));await new Promise(r=>setTimeout(r,150));return t??null`);
  check(/^Middagen staan uit in je filter/.test(painted || ''), `filter: the middagen line keeps its words when the offline badges repaint ("${painted}")`, painted);
  // The fold's head counts what the member sees there (S70): the part that is off
  // by name, then the dates that drop out for a reason of their own.
  const head = lst.fold?.match(/Valt af door je filter\s*(.*)$/)?.[1] ?? '';
  check(head.startsWith(`middagen uit · ${lst.rows.length} avonden · `), `filter: the fold's head reads "${head}", the middagen by name and the ${lst.rows.length} avonden listed below it`, { head, rows: lst.rows.length });
  const offCells = await A.ev(`const m=[...document.querySelectorAll('#plGrid .pday:not(.past) .pp[data-part=middag]')];return {n:m.length,fade:m.filter(e=>e.classList.contains('s-fade')).length,why:m.filter(e=>e.querySelector('.why')).length,tip:document.querySelector(${JSON.stringify(cell(6, 'middag'))}).dataset.tip}`);
  check(offCells.n >= 10 && offCells.fade === offCells.n && offCells.why === 0 && offCells.tip === 'Dit dagdeel staat uit in je filter', 'filter: every middag shows only the dashed fade, no repeated "dagdeel uit"; the tooltip keeps the sentence', offCells);
  await A.ev(`const d=document.querySelector('#plList details[data-fold=faded]');if(d&&!d.open)d.querySelector('summary').click()`);
  await A.ev(`document.querySelector('#plList .plfrow[data-offpart=middag]')?.click()`);
  check(await A.until(`return !!document.getElementById('plFilter')&&document.querySelector('#plFilter [data-fpart=middag]')?.getAttribute('aria-pressed')==='false'`), 'filter: the line opens the filter bar, where Middag can be switched back on');
  await A.ev(`document.querySelector('#plFilter [data-a=fdone]')?.click()`);
  await A.until(`return !document.getElementById('plFilter')`);
  await A.ev(`const d=document.querySelector('#plList details[data-fold=faded]');if(d?.open)d.querySelector('summary').click()`);
  const kept = await A.until(`const r=await (await fetch('/api/me/settings')).json();const f=r.settings.planFilter?.[${JSON.stringify(String(band))}];return f&&f.min===3&&f.roles.join()==='drums'&&f.parts.join()==='avond'&&JSON.stringify(f)`);
  check(kept, 'filter: kept in the account for this band', kept);
  await A.go(`/planner/${MONTH}`);
  check(await A.until(`return !!document.querySelector('#plHead .plfsum')&&document.querySelector(${JSON.stringify(cell(5))})?.classList.contains('s-fade')`), 'filter: still set after a reload');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-filterset-1440-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);

  // ---------- Week (S79; the leader: "je hebt MEER ruimte ... nog geeneens de hoofdjes") ----------
  // Agenda → Week: seven days side by side at a desk, per day part the faces
  // with names grouped kan / misschien / kan niet / nog niet, the appointment
  // whole, the filter's fade hatched in place, and my own answer flipped with
  // one click and Ongedaan maken. At 390 the days are a list with 44 px targets.
  const mon = (() => { const d = new Date(D(4) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10) })();
  const plus = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) };
  const wp = (day, part = 'avond') => `#plGrid .plwd[data-day="${day}"] .plwp[data-part=${part}]`;
  const openWeek = async (p, w, day = mon) => {
    await p.size(w, w < 700 ? 844 : 900);
    await p.go(`/planner/week/${day}`);
    return p.until(`return !!document.querySelector(${JSON.stringify(wp(day))})`, 9000);
  };
  // The week that holds day n (days 4 to 7 usually share one; a month that starts late splits them).
  const at = async n => { if (!(await A.ev(`return !!document.querySelector(${JSON.stringify(wp(D(n)))})`))) await openWeek(A, await A.ev('return innerWidth'), D(n)) };
  check(await openWeek(A, 1440), 'week: /planner/week/<day> opens Week on that week');
  const wtabs = await A.ev(`return {tabs:[...document.querySelectorAll('#vPlan .agseg a')].map(a=>a.textContent).slice(0,4).join('|'),on:document.querySelector('#vPlan .agseg [aria-selected=true]')?.dataset.agseg,title:document.getElementById('plTitle')?.textContent,days:[...document.querySelectorAll('#plGrid .plwd')].map(d=>d.dataset.day)}`);
  check(wtabs.tabs === 'Komend|Week|Maand|Geweest' && wtabs.on === 'week', 'week: the tabs read Komend · Week · Maand · Geweest, Week selected', wtabs);
  check(wtabs.days.length === 7 && wtabs.days[0] === mon && wtabs.days[6] === plus(mon, 6), 'week: seven days, Monday first', wtabs);
  const side = await A.ev(`const ds=[...document.querySelectorAll('#plGrid .plwd')].map(d=>d.getBoundingClientRect());return {tops:[...new Set(ds.map(r=>Math.round(r.top)))].length,lr:ds.every((r,i)=>!i||r.left>=ds[i-1].right-1),w:Math.round(ds[0].width)}`);
  check(side.tops === 1 && side.lr && side.w >= 110, '1440 week: the seven days stand side by side', side);
  // Faces with names, grouped by answer (the filter is set: Minstens 3, drums, avond).
  const g4 = await A.ev(`const p=document.querySelector(${JSON.stringify(wp(D(4)))});const g=k=>[...p.querySelectorAll('.plwg[data-g='+k+'] .plf .plnm')].map(e=>e.textContent);return {kan:g('kan'),niet:g('niet'),av:p.querySelectorAll('.plwg .plf .av').length,head:p.querySelector('.plwg[data-g=niet] .plwgh')?.textContent.trim()}`);
  check(g4.kan.length === 3 && g4.kan.includes('Jij') && g4.niet.join() === 'Jules' && g4.av === 4 && /kan niet/.test(g4.head || ''), 'week: day 4 avond shows three faces with names under kan and Jules under kan niet', g4);
  await at(6);
  const ev6 = await A.ev(`const e=document.querySelector(${JSON.stringify(wp(D(6)) + ' .plwev')});if(!e)return null;const r=document.createRange();r.selectNodeContents(e);const t=r.getBoundingClientRect(),b=e.getBoundingClientRect(),p=e.closest('.plwp').getBoundingClientRect();return {text:e.textContent.replace(/\\s+/g,' ').trim(),cut:e.scrollWidth>e.clientWidth+1||t.right>b.right+1||b.right>p.right+1}`);
  check(ev6 && /Repetitie/.test(ev6.text) && /20:00/.test(ev6.text) && !ev6.cut, 'week: day 6 avond shows "Repetitie 20:00" whole', ev6);
  await at(5);
  const fd = await A.ev(`const p=document.querySelector(${JSON.stringify(wp(D(5)))}),o=document.querySelector('#plGrid .plwd .plwp[data-part=avond]'),m=document.querySelector(${JSON.stringify(wp(D(5), 'middag'))});return {fade:p.classList.contains('s-fade'),bg:getComputedStyle(p).backgroundImage,why:p.querySelector('.plwhy')?.textContent,faces:p.querySelectorAll('.plf').length,mid:m.classList.contains('s-fade')&&/repeating-linear-gradient/.test(getComputedStyle(m).backgroundImage),same:Math.abs(p.getBoundingClientRect().top-o.getBoundingClientRect().top)<2}`);
  check(fd.fade && /repeating-linear-gradient/.test(fd.bg) && /2 van/.test(fd.why || '') && fd.faces >= 2 && fd.mid && fd.same, 'week: what the filter drops stays in place, hatched, with its reason and its faces', fd);
  // One click flips my answer, with Ongedaan maken (S74's code).
  const flip = wp(D(7)) + ' [data-a=flip]';
  const mine7 = async () => JSON.stringify((await call(A, 'GET', `/api/planner?from=${D(7)}&to=${D(7)}`)).j.availability.filter(x => x.part === 'avond').map(x => [x.member, x.answer]));
  await at(7);
  const was7 = await mine7();
  const fb = await box(A, flip);
  check(fb && fb.h >= 36, 'week: my own answer is a button in the part', fb);
  await A.click(flip);
  check(await A.until(`return document.querySelector(${JSON.stringify(flip)})?.dataset.mine==='kan'&&[...document.querySelectorAll('#toast button')].some(b=>/Ongedaan/.test(b.textContent))`), 'week: one click flips my answer to kan, with Ongedaan maken');
  check(await A.until(`return [...document.querySelectorAll(${JSON.stringify(wp(D(7)) + ' .plwg[data-g=kan] .plnm')})].some(e=>e.textContent==='Jij')`), 'week: my face moves under kan');
  check(!(await A.ev(`return document.body.classList.contains('insp-open')`)), 'week: the flip does not open the day');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s79-flip-1440-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);
  await A.click(flip);
  check(await A.until(`return document.querySelector(${JSON.stringify(flip)})?.dataset.mine==='misschien'`), 'week: a second click goes on to misschien');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent)).click()`);
  check(await A.until(`return document.querySelector(${JSON.stringify(flip)})?.dataset.mine==='kan'`), 'week: Ongedaan maken puts kan back');
  for (const want of ['misschien', 'niet', '']) { await A.click(flip); await A.until(`return document.querySelector(${JSON.stringify(flip)})?.dataset.mine===${JSON.stringify(want)}`) }
  // The taps' saves go out one after another (planner putChain); on a busy runner the last lands seconds later.
  // Wait for it before the page is left, as a fixed pause let the next navigation drop the queued saves.
  let end7 = await mine7();
  for (const t0 = Date.now(); end7 !== was7 && Date.now() - t0 < 15000; end7 = await mine7()) await sleep(300);
  check(end7 === was7, 'week: the round ends empty again on the server', { was7, now: end7 });
  // The date opens the day; ‹ › step a week; Vandaag goes to this week.
  await openWeek(A, 1440);
  await A.click(`#plGrid .plwd[data-day="${D(4)}"] .plwdn`);
  check(await A.until(`return document.body.classList.contains('insp-open')&&!!document.querySelector('#inspB .plpart')`), 'week: the date opens the day');
  await A.ev(`document.getElementById('inspX').click()`); await A.until(`return !document.body.classList.contains('insp-open')`);
  await A.click('#plHead [data-a=next]');
  check(await A.until(`return location.pathname.endsWith('/planner/week/${plus(mon, 7)}')&&document.querySelector('#plGrid .plwd')?.dataset.day==='${plus(mon, 7)}'`), 'week: › steps to the next week');
  await A.click('#plHead [data-a=prev]');
  check(await A.until(`return document.querySelector('#plGrid .plwd')?.dataset.day==='${mon}'`), 'week: ‹ steps back');
  await A.click('#plHead [data-a=today]');
  const thisMon = (() => { const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 12)); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10) })();
  check(await A.until(`return document.querySelector('#plGrid .plwd')?.dataset.day==='${thisMon}'&&!!document.querySelector('#plGrid .plwd.today')`), 'week: Vandaag goes to this week', thisMon);
  // The phone: the seven days as a list with large rows, 44 px targets and faces.
  check(await openWeek(A, 390, D(4)), '390 week: Week opens');
  const ph7 = await A.ev(`const ds=[...document.querySelectorAll('#plGrid .plwd')].map(d=>d.getBoundingClientRect());const f=document.querySelector('#plGrid [data-a=flip]').getBoundingClientRect(),dn=document.querySelector('#plGrid .plwd .plwdn').getBoundingClientRect();return {stack:ds.every((r,i)=>!i||r.top>=ds[i-1].bottom-1),full:ds.every(r=>r.width>=340),flip:Math.round(f.height),dn:Math.round(dn.height),faces:document.querySelectorAll(${JSON.stringify(wp(D(4)) + ' .plf .av')}).length,wide:document.documentElement.scrollWidth<=document.documentElement.clientWidth+1}`);
  check(ph7.stack && ph7.full && ph7.flip >= 44 && ph7.dn >= 44 && ph7.faces === 4 && ph7.wide, '390 week: the days stack as a list, 44 px targets, faces shown, no sideways scroll', ph7);
  await at(7);
  await A.click(flip);
  check(await A.until(`return document.querySelector(${JSON.stringify(flip)})?.dataset.mine==='kan'&&[...document.querySelectorAll('#toast button')].some(b=>/Ongedaan/.test(b.textContent))`), '390 week: one tap flips my answer, with Ongedaan maken');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent)).click()`);
  check(await A.until(`return document.querySelector(${JSON.stringify(flip)})?.dataset.mine===''`), '390 week: Ongedaan maken clears it again');
  for (const t0 = Date.now(); await mine7() !== was7 && Date.now() - t0 < 15000;) await sleep(300);
  const lastDay = await A.ev(`const d=[...document.querySelectorAll('#plGrid .plwd')].pop();d.scrollIntoView({block:'end'});await new Promise(x=>setTimeout(x,300));const b=d.querySelector('[data-a=flip]')?.getBoundingClientRect()??d.getBoundingClientRect();const bar=document.querySelector('nav.rail');const top=bar?bar.getBoundingClientRect().top:innerHeight;return {ok:b.bottom<=top+1,bottom:b.bottom,top}`);
  check(lastDay.ok, '390 week: Sunday can be reached above the bottom bar', lastDay);
  await A.size(1440, 900);
  // The reason is whole wherever it shows (S61): short in a desk cell ("2 van 3",
  // "Jules kan niet", "dagdeel uit"), never clipped or ellipsised; the sentence in
  // the fold Valt af door je filter. In Dutch and German, at 1221, 1280 and 1440.
  const lang = async l => {
    await A.go('/ik/instellingen#weergave');
    await A.until(`return !!document.querySelector('[data-lang="${l}"]')`, 12000);
    await A.click(`[data-lang="${l}"]`);
    return A.until(`return document.documentElement.lang===${JSON.stringify(l)}&&document.querySelector('[data-lang="${l}"]')?.classList.contains('on')`, 15000);
  };
  // W57: French too, its open face word: "pas encore" read as two lines at a desk, like German "noch nicht"; now "attente".
  for (const l of ['nl', 'de', 'fr']) {
    if (l !== 'nl') check(await lang(l), `${l}: the language is set`);
    for (const w of [390, 1221, 1280, 1440]) {
      check(await open(A, w), `${l} ${w}: Maand opens with the filter set`);
      // Every face's word in the list is whole (S65): "nog niet" under the
      // faces of the rehearsal nobody answered yet, never "nog ni…"; in German
      // "offen", the planner's own word for an open answer (S95).
      const words = await A.ev(`const ws=[...document.querySelectorAll('#plList .plf .w')].filter(e=>e.getClientRects().length);return {n:ws.length,set:[...new Set(ws.map(e=>e.textContent))],cut:ws.filter(e=>{const r=document.createRange();r.selectNodeContents(e);const t=r.getBoundingClientRect(),f=e.closest('.plf').getBoundingClientRect();return e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1||t.right>f.right+1||t.left<f.left-1}).map(e=>e.textContent+':'+e.clientWidth+'<'+e.scrollWidth)}`);
      check(words.n >= 8 && words.set.includes({ nl: 'nog niet', de: 'offen', fr: OPEN_FR }[l]) && !words.cut.length, `${l} ${w}: every face's word in the list is whole (${words.set.join(' | ')})`, words);
      // ... and on one line under its name (S95): "Du / noch / nicht" read as three lines in German at a desk.
      const stacked = await A.ev(`return [...document.querySelectorAll('#plList .plf .w')].filter(e=>e.getClientRects().length).filter(e=>e.getClientRects().length>1||e.getBoundingClientRect().height>parseFloat(getComputedStyle(e).lineHeight)*1.5).map(e=>e.closest('.plf').querySelector('.plnm').textContent+' '+e.textContent+':'+Math.round(e.getBoundingClientRect().height))`);
      check(!stacked.length, `${l} ${w}: every face's word sits on one line under its name`, stacked.slice(0, 6));
      if (w > 700) {
      // The faces of a list row sit on one line at a desk, the answer buttons
      // beside them on the right (S70); in German "Jules" wrapped below.
      const lines = await A.ev(`return [...document.querySelectorAll('#plList .plrow')].filter(r=>r.querySelector('.plans')&&r.getClientRects().length).map(r=>{const fs=[...r.querySelectorAll('.plfaces2 .plf')].map(f=>f.getBoundingClientRect()),b=r.querySelector('.plans').getBoundingClientRect(),rr=r.getBoundingClientRect(),pad=parseFloat(getComputedStyle(r).paddingRight)+parseFloat(getComputedStyle(r).borderRightWidth);return {row:r.dataset.day.slice(8)+' '+r.dataset.part,faces:fs.length,tops:new Set(fs.map(f=>Math.round(f.top))).size,side:b.left>=Math.max(...fs.map(f=>f.right))&&b.top<Math.max(...fs.map(f=>f.bottom))&&b.bottom>Math.min(...fs.map(f=>f.top)),right:Math.abs(b.right-(rr.right-pad))<=2}})`);
      const bad = lines.filter(x => x.tops !== 1 || !x.side || !x.right);
      check(lines.length >= 2 && lines.every(x => x.faces === 4) && !bad.length, `${l} ${w}: in every list row the four faces sit on one line, the answer buttons beside them on the right (${lines.length} rows)`, bad.slice(0, 4));
      // The appointment chip shows its kind and time whole (S65), never "Repetitie …".
      const chip = await A.ev(`const e=document.querySelector(${JSON.stringify(cell(6) + ' .evb')});if(!e)return null;const r=document.createRange();r.selectNodeContents(e);const t=r.getBoundingClientRect(),b=e.getBoundingClientRect(),p=e.closest('.pp').getBoundingClientRect();return {text:e.textContent,w:Math.round(b.width),cut:e.scrollWidth>e.clientWidth+1||t.right>b.right+1||t.bottom>b.bottom+1||b.right>p.right+1||b.bottom>p.bottom+1}`);
      check(chip && /20:00/.test(chip.text) && !chip.cut, `${l} ${w}: the appointment chip reads "${chip?.text}" whole`, chip);
      // A day part off as a whole shows only the dashed fade (S65).
      const off = await A.ev(`const m=[...document.querySelectorAll('#plGrid .pday:not(.past) .pp[data-part=middag]')].filter(e=>e.getClientRects().length);return {n:m.length,fade:m.filter(e=>e.classList.contains('s-fade')).length,why:m.filter(e=>e.querySelector('.why')).length}`);
      check(off.n >= 10 && off.fade === off.n && !off.why, `${l} ${w}: every middag is a dashed fade without a repeated reason`, off);
      const fades = await A.ev(`return [...document.querySelectorAll('#plGrid .pp.s-fade')].filter(e=>e.getClientRects().length&&e.querySelector('.why')).map(e=>'#plGrid .pday[data-day="'+e.closest('.pday').dataset.day+'"] .pp[data-part='+e.dataset.part+']')`);
      const cut = [];
      // The reason itself (the cell's change dot sits on its corner on purpose).
      for (const sel of fades) for (const c of await A.ev(clipped(sel + ' .why'))) cut.push(sel.slice(25) + ' ' + c);
      const ell = await A.ev(`return [...document.querySelectorAll('#plGrid .pp.s-fade .why')].filter(e=>getComputedStyle(e).textOverflow==='ellipsis'||(()=>{const r=document.createRange();r.selectNodeContents(e);const t=r.getBoundingClientRect(),b=e.closest('.pp').getBoundingClientRect();return t.right>b.right+1||t.bottom>b.bottom+1})()).map(e=>e.textContent)`);
      const whys = await A.ev(`return [...new Set([...document.querySelectorAll('#plGrid .pp.s-fade .why')].map(e=>e.textContent))]`);
      check(fades.length >= 2 && !cut.length && !ell.length, `${l} ${w}: every faded cell with a reason of its own shows it whole, no ellipsis (${fades.length} cells: ${whys.join(' | ')})`, { cut: cut.slice(0, 6), ell: ell.slice(0, 6) });
      if (l === 'nl') {
        const four = await A.ev(`return [document.querySelector(${JSON.stringify(cell(4) + ' .why')})?.textContent,document.querySelector(${JSON.stringify(cell(5) + ' .why')})?.textContent,document.querySelector(${JSON.stringify(cell(6, 'middag') + ' .why')})?.textContent??'-']`);
        check(four.join('|') === 'Jules kan niet|2 van 3|-', `nl ${w}: the short reasons read "Jules kan niet", "2 van 3"; the middag none`, four);
      }
      }
      await A.ev(`const d=document.querySelector('#plList details[data-fold=faded]');if(d&&!d.open)d.querySelector('summary').click()`);
      await sleep(200);
      const fold = await A.ev(clipped('#plList details[data-fold=faded]'));
      const offRow = await A.ev(`return [...document.querySelectorAll('#plList details[data-fold=faded] .plfrow')].map(r=>r.dataset.offpart?'off:'+r.dataset.offpart:r.dataset.part)`);
      check(!fold.length && await shown(A, '#plList details[data-fold=faded] .plfrow') && offRow[0] === 'off:middag' && !offRow.includes('middag'), `${l} ${w}: the fold Valt af door je filter shows every reason whole, the middagen as one line on top`, { cut: fold.slice(0, 6), rows: offRow.slice(0, 6) });
      const fhead = await A.ev(`return document.querySelector('#plList details[data-fold=faded] summary .small')?.textContent`);
      const nEve = offRow.filter(x => x === 'avond').length;
      check(fhead?.startsWith({ nl: `middagen uit · ${nEve} avonden · `, de: `Nachmittage aus · ${nEve} Abende · `, fr: `après-midi exclus · ${nEve} soirées · ` }[l]), `${l} ${w}: the fold's head counts the ${nEve} rows it lists ("${fhead}")`, fhead);
      if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s65-why-${l}-${w}-${t ? 'dark' : 'light'}.png`) }
      if (SHOTS) { await A.ev(`document.querySelector('#plList details[data-fold=faded]').scrollIntoView({block:'start'})`); await sleep(250); for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s65-fold-${l}-${w}-${t ? 'dark' : 'light'}.png`) } }
      if (SHOTS) { await A.ev(`document.querySelector(${JSON.stringify(row(6))}).scrollIntoView({block:'center'})`); await sleep(250); for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s65-row-${l}-${w}-${t ? 'dark' : 'light'}.png`) } }
      await dark(A, false);
      await A.ev(`const d=document.querySelector('#plList details[data-fold=faded]');if(d?.open)d.querySelector('summary').click()`);
      // Week (S79): every label whole in this language and width, with the filter set.
      if (w !== 1280) {
        check(await openWeek(A, w, D(4)), `${l} ${w}: Week opens`);
        // (A face's answer badge sits on its corner on purpose, as in the list.)
        const wc = (await A.ev(clipped('#plGrid .plwk'))).filter(x => !/^plfp:/.test(x));
        check(!wc.length, `${l} ${w}: every label in Week is whole`, wc.slice(0, 6));
        if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s79-week-${l}-${w}-${t ? 'dark' : 'light'}.png`) }
        if (SHOTS && w < 700) { await A.ev(`[...document.querySelectorAll('#plGrid .plwd')][3].scrollIntoView({block:'start'})`); await sleep(250); for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s79-week-${l}-${w}-mid-${t ? 'dark' : 'light'}.png`) } }
        await dark(A, false);
      }
    }
  }
  check(await lang('nl'), 'nl: back to Dutch');
  await A.size(1440, 900);
  await A.go(`/planner/${MONTH}`); await A.until(`return !!document.querySelector(${JSON.stringify(cell(5))})`);
  // Delen starts from the filter.
  await A.click('#plHead [data-a=prik]');
  const pk = await A.until(`const f=document.querySelector('.prikform form');if(!f||!f.querySelector('[data-role=drums]'))return false;return {min:f.querySelector('[data-minout]').textContent,drums:f.querySelector('[data-role=drums]').getAttribute('aria-pressed'),mid:f.querySelector('[data-part=middag]').getAttribute('aria-pressed'),eve:f.querySelector('[data-part=avond]').getAttribute('aria-pressed')}`, 9000);
  check(pk && pk.min === '3' && pk.drums === 'true' && pk.mid === 'false' && pk.eve === 'true', 'Delen: the round starts from the filter (3, drums, avond)', pk);
  await A.ev(`document.querySelector('.prikform [data-close]').click()`);
  await sleep(300);
  // Opnieuw delen (G19) on an open round starts from the same filter: Cas and
  // Jules have not answered days 5 and 8, where only two can.
  const rd = await call(A, 'POST', '/api/planner/rounds', { title: 'Repetitie', options: [{ day: D(5), part: 'avond' }, { day: D(8), part: 'avond' }] });
  await A.go(`/planner/${MONTH}`);
  await A.until(`return !!document.querySelector('#plPrik [data-prik=again]')`, 9000);
  await A.click('#plPrik [data-prik=again]');
  const ag = await A.until(`const f=document.querySelector('.prikform form');if(!f||!f.querySelector('[data-role=drums]')||!f.querySelector('[data-opt]'))return false;return {min:f.querySelector('[data-minout]').textContent,drums:f.querySelector('[data-role=drums]').getAttribute('aria-pressed'),off:[...f.querySelectorAll('[data-opt]')].every(b=>b.disabled),share:f.querySelector('[data-share]').disabled,text:document.getElementById('prikAgainText').textContent}`, 9000);
  check(ag && ag.min === '3' && ag.drums === 'true' && ag.off && ag.share, 'Opnieuw delen: starts from the filter (3, drums); days 5 and 8 fall out, so nothing to share', ag);
  await A.ev(`document.querySelector('.prikform [data-close]').click()`);
  await call(A, 'POST', `/api/planner/rounds/${rd.j.id}/stop`);
  await sleep(300);

  // The filter bar on a phone, and Wissen.
  check(await open(A, 390), '390: Maand opens with the filter set');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-filterset-390-${t ? 'dark' : 'light'}.png`) }
  // At 390 the cell is a bar; the reason is in the list's fold, whole (S61).
  await A.ev(`const d=document.querySelector('#plList details[data-fold=faded]');if(d&&!d.open)d.querySelector('summary').click()`);
  await sleep(200);
  const r390 = await A.ev(`return [...document.querySelectorAll('#plList details[data-fold=faded] .plfrow')].map(r=>r.dataset.day+' '+r.dataset.part+': '+r.querySelector('.r').textContent)`);
  const c390 = await A.ev(clipped('#plList details[data-fold=faded]'));
  check(r390.includes(`${D(4)} avond: Geen drums: Jules kan niet`) && !c390.length, '390: the fold gives each faded part its whole reason', { cut: c390.slice(0, 4), d4: r390.find(r => r.startsWith(D(4))) });
  if (SHOTS) { await A.ev(`document.querySelector('#plList details[data-fold=faded]').scrollIntoView({block:'start'})`); await sleep(250); for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s61-fold-390-${t ? 'dark' : 'light'}.png`) } await dark(A, false) }
  await A.ev(`const d=document.querySelector('#plList details[data-fold=faded]');if(d?.open)d.querySelector('summary').click()`);
  await dark(A, false);
  await A.click('#plHead [data-a=filter]');
  check(await A.until(`return !!document.getElementById('plFilter')`), '390: the bar opens');
  check(await A.ev(`const w=document.documentElement.clientWidth;return [...document.querySelectorAll('#plFilter button')].every(b=>{const r=b.getBoundingClientRect();return r.right<=w+1&&r.left>=-1&&r.height>=36})`), '390: the bar fits the width, its buttons large enough');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-filterbar-390-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);
  await A.click('#plFilter [data-a=fclear]');
  check(await A.until(`return !document.querySelector(${JSON.stringify(cell(5))}).classList.contains('s-fade')&&!document.querySelector('#plHead [data-a=filter] .plfn')`), 'Wissen: nothing fades, the count goes');
  check(await A.until(`const r=await (await fetch('/api/me/settings')).json();const f=r.settings.planFilter?.[${JSON.stringify(String(band))}];return !f||(f.min===0&&!f.roles.length&&f.parts.length===2)`), 'Wissen: the account forgets the filter');
  await A.click('#plFilter [data-a=fdone]');
  // ---------- phone ----------
  check(await open(A, 390), '390: Maand opens (no filter)');
  const ph = await A.ev(`const d=document.querySelector('.pday[data-day="${D(4)}"]');const p=d.querySelector('.pp[data-part=avond]');return {bar:Math.round(p.getBoundingClientRect().height),kc:d.querySelector('.kc').textContent,dot:!!d.querySelector('.nd')&&getComputedStyle(d.querySelector('.nd')).display!=='none',wide:document.documentElement.scrollWidth<=document.documentElement.clientWidth+1}`);
  // Which rules size the bar (so a failure names its culprit).
  if (ph.bar > 12) ph.rules = await A.ev(`const el=document.querySelector('.pday[data-day="${D(4)}"] .pp[data-part=avond]');const out=[];const walk=(rules,m)=>{for(const r of rules){if(r.cssRules&&!r.selectorText)walk(r.cssRules,(r.conditionText||r.media?.mediaText||'')+' '+m);else if(r.selectorText){try{if(el.matches(r.selectorText)&&(r.style.minHeight||r.style.height))out.push(m+' '+r.selectorText+' '+r.style.minHeight+'/'+r.style.height)}catch{}}}};for(const sh of document.styleSheets){try{walk(sh.cssRules,'')}catch{}}return out.join(' | ')+' :: '+getComputedStyle(el).minHeight+'/'+getComputedStyle(el).height`);
  check(ph.bar <= 12 && ph.dot && ph.wide, '390: a heat bar per part, a red dot where someone cannot, no sideways scroll', ph);
  check(await A.ev(`return document.querySelector('.pday[data-day="${D(3)}"] .kc').textContent`) === '4/4', '390: "4/4" under day 3');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-maand-cells-390-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);
  // Pressed: the cell gives way under the finger.
  const t3 = await box(A, `.pday[data-day="${D(3)}"] .dn`);
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: t3.cx, y: t3.cy, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(300);
  const pressed = await A.ev(`return getComputedStyle(document.querySelector('.pday[data-day="${D(3)}"]')).transform`);
  if (SHOTS) await A.shot(`${SHOTS}/g24-pressed-390-light.png`);
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: t3.cx, y: t3.cy, button: 'left', buttons: 0, clickCount: 1 });
  check(pressed && pressed !== 'none', '390: a pressed day gives way (scale)', pressed);
  check(await A.until(`return document.querySelector('.pday.sel')?.dataset.day==='${D(3)}'&&!!document.querySelector('#inspB .plpart')`), '390: the tap opens day 3');
  if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/g24-day-390-${t ? 'dark' : 'light'}.png`) }
  await dark(A, false);
  await A.ev(`document.getElementById('inspX').click()`); await sleep(300);
  if (SHOTS) {
    for (const [w, h] of [[390, 844], [1440, 900]]) for (const t of [false, true]) {
      await A.size(w, h); await dark(A, t);
      await A.go(`/planner/${MONTH}`); await A.until(`return !!document.querySelector(${JSON.stringify(row(3))})`); await sleep(300);
      await A.shot(`${SHOTS}/g24-maand-${w}-${t ? 'dark' : 'light'}.png`);
      // The last row of the list is reachable.
      await A.ev(`const r=[...document.querySelectorAll('#plList > *')].pop();r.scrollIntoView({block:'end'})`); await sleep(250);
      await A.shot(`${SHOTS}/g24-maand-${w}-${t ? 'dark' : 'light'}-end.png`);
      await A.go('/agenda'); await sleep(900); await A.shot(`${SHOTS}/g24-komend-${w}-${t ? 'dark' : 'light'}.png`);
      await A.go('/agenda/geweest'); await sleep(900); await A.shot(`${SHOTS}/g24-geweest-${w}-${t ? 'dark' : 'light'}.png`);
      await A.go(`/planner/${now.getFullYear()}-${pad(now.getMonth() + 1)}`); await sleep(700); await A.shot(`${SHOTS}/g24-thismonth-${w}-${t ? 'dark' : 'light'}.png`);
      // Week without a filter (S79): next month's week, then this week with today and the past days.
      await A.go(`/planner/week/${D(4)}`); await A.until(`return !!document.querySelector('#plGrid .plwd')`); await sleep(400); await A.shot(`${SHOTS}/s79-week-plain-${w}-${t ? 'dark' : 'light'}.png`);
      await A.go('/planner/week'); await A.until(`return !!document.querySelector('#plGrid .plwd.today')`); await sleep(400); await A.shot(`${SHOTS}/s79-thisweek-${w}-${t ? 'dark' : 'light'}.png`);
      if (w < 700) { await A.ev(`document.querySelector('#plGrid .plwd.today').scrollIntoView({block:'start'})`); await sleep(300); await A.shot(`${SHOTS}/s79-thisweek-${w}-today-${t ? 'dark' : 'light'}.png`) }
    }
    await dark(A, false);
  }
  // S78: in a desk month cell every face is whole, the fourth too (and the
  // red × of who cannot): at 1221, 1280 and 1440 none ends past its part.
  for (const w of [1221, 1280, 1440]) {
    await A.size(w, 900); await A.go(`/planner/${MONTH}`); await A.until(`return !!document.querySelector(${JSON.stringify(cell(3))})`, 9000); await sleep(300);
    const f = await A.ev(`const out=[];let n=0;for(const fc of document.querySelectorAll('#plGrid .plcf')){if(!fc.getClientRects().length)continue;n++;
        const b=fc.getBoundingClientRect(),pp=fc.closest('.pp').getBoundingClientRect(),clip=getComputedStyle(fc).overflowX!=='visible';
        for(const a of fc.querySelectorAll('.av,.plx')){const r=a.getBoundingClientRect();if((clip&&(r.right>b.right+.5||r.left<b.left-.5))||r.right>pp.right-1)out.push({day:fc.closest('.pday').dataset.day,face:a.textContent,right:Math.round(r.right),box:Math.round(b.right),pp:Math.round(pp.right)})}}
      const c3=document.querySelector(${JSON.stringify(cell(3))});return {n,out,four:c3.querySelectorAll('.plcf>.av').length,w:Math.round(c3.getBoundingClientRect().width)}`);
    check(f.n >= 3 && f.four === 4 && !f.out.length, `S78 ${w}: every face in a desk month cell is whole, the fourth and the red × too`, f);
    if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s78-faces-${w}-${t ? 'dark' : 'light'}.png`) }
    await dark(A, false);
  }
  // This month (S74; the leader: "where are the days?"): every date keeps its
  // cell, a past day greyed and hatched in its place, at the size of the others.
  const THIS = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`, nDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  for (const w of [390, 1280, 1440]) {
    await A.size(w, w < 700 ? 844 : 900);
    await A.go(`/planner/${THIS}`); await A.until(`return !!document.querySelector('#plGrid .pday')`, 9000); await sleep(300);
    const g = await A.ev(`const ds=[...document.querySelectorAll('#plGrid .pday')].filter(d=>d.dataset.day.startsWith(${JSON.stringify(THIS)})&&d.getClientRects().length);
      const past=ds.filter(d=>d.classList.contains('past')),live=ds.filter(d=>!d.classList.contains('past'));
      const h=e=>Math.round(e.getBoundingClientRect().height);
      return {n:ds.length,days:[...new Set(ds.map(d=>d.dataset.day))].length,gone:!!document.querySelector('#plGrid .plgone'),past:past.length,
        hatch:past.filter(d=>/repeating-linear-gradient/.test(getComputedStyle(d).backgroundImage)).length,
        ph:[...new Set(past.map(h))],lh:Math.min(...live.map(h))}`);
    check(g.days === nDays && !g.gone, `${w}: this month shows all ${nDays} dates, none folded away`, g);
    check(g.hatch === g.past && (!g.past || Math.max(...g.ph) >= g.lh - 1), `${w}: a past day stays in its place, greyed and hatched, as tall as the others`, g);
    if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s74-thismonth-${w}-${t ? 'dark' : 'light'}.png`) }
    await dark(A, false);
    // With a filter (Minstens 2) every date still has its cell; what it drops is hatched in place.
    await A.click('#plHead [data-a=filter]'); await A.until(`return !!document.querySelector('#plFilter [data-fmin="1"]')`);
    for (let i = 0; i < 2; i++) { await A.click('#plFilter [data-fmin="1"]'); await sleep(150) }
    await A.click('#plFilter [data-a=fdone]'); await A.until(`return !document.getElementById('plFilter')`);
    const gf = await A.until(`const ds=[...document.querySelectorAll('#plGrid .pday')].filter(d=>d.dataset.day.startsWith(${JSON.stringify(THIS)})&&d.getClientRects().length);const f=[...document.querySelectorAll('#plGrid .pp.s-fade')].filter(e=>e.getClientRects().length);return f.length&&{days:new Set(ds.map(d=>d.dataset.day)).size,fade:f.length,hatch:f.filter(e=>/repeating-linear-gradient/.test(getComputedStyle(e).backgroundImage)).length}`, 4000);
    check(gf && gf.days === nDays && gf.hatch === gf.fade, `${w}: with a filter this month still shows all ${nDays} dates, every dropped part hatched`, gf);
    if (SHOTS) for (const t of [false, true]) { await dark(A, t); await sleep(250); await A.shot(`${SHOTS}/s74-thismonth-filter-${w}-${t ? 'dark' : 'light'}.png`) }
    await dark(A, false);
    await A.click('#plHead [data-a=filter]'); await A.until(`return !!document.querySelector('#plFilter [data-a=fclear]')`);
    await A.click('#plFilter [data-a=fclear]'); await sleep(200); await A.click('#plFilter [data-a=fdone]'); await sleep(200);
  }
  // The last row is reachable at 390 (above the bottom bar).
  await A.size(390, 844); await A.go(`/planner/${MONTH}`); await A.until(`return !!document.querySelector(${JSON.stringify(row(3))})`);
  const last = await A.ev(`const r=[...document.querySelectorAll('#plList .plrow')].pop();r.scrollIntoView({block:'end'});await new Promise(x=>setTimeout(x,300));const b=r.querySelector('[data-ans=niet]').getBoundingClientRect();const bar=document.querySelector('nav.rail');const top=bar?bar.getBoundingClientRect().top:innerHeight;const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return {ok:b.bottom<=top+1&&!!hit&&r.contains(hit)&&b.height>=44,h:b.height,bottom:b.bottom,top}`);
  check(last.ok, '390: the last row\'s buttons (44 px, the phone\'s quick answer) can be reached above the bottom bar', last);
  finish();
} catch (e) { finish(e) }
