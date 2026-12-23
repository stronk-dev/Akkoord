// The tour as a book of chapters (I20 F10): the chapter list, chapter 1
// "Zo werkt Akkoord" on the real screens at 390 and 1440 (in an empty band
// the status step points at the example songs; rondleidingband checks a
// step whose control is not there skipped and not counted), Later verder on one device
// and Verder on another landing on the same step, Esc and the back button as
// Later verder, Klaar, the screen reader's region and focus, and the old
// per-device "seen" moved once to the account. No animation sleeps beyond
// the ring's own two seconds before it moves to the avatar.
// usage: node test/e2e/rondleiding.mjs <base> <invite (new band)> <direct invite to it>
import { page, check, finish, browserSend, sleep } from './cdp.mjs';
import { mkdirSync, readFileSync } from 'node:fs';

const [base, founder, member] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const cat = lang => JSON.parse(readFileSync(new URL('../../web/i18n/' + lang + '.json', import.meta.url)));
const nl = cat('nl');
const present = sel => `return !!document.querySelector(${JSON.stringify(sel)})?.getClientRects().length`;
const click = async (p, sel) => {
  if (!await p.until(present(sel), 10000)) throw Error('Missing ' + sel + ' on ' + await p.ev('return location.pathname'));
  await p.click(sel);
};
const tourState = p => p.ev(`return (await fetch('/api/me/tour')).json()`);
// A chapter has ended: clearing its examples may load the page anew (F11), and the
// app marks the page while it ends (html[data-tour-ending]) and after that load until it is done.
const ended = p => p.until(`return document.readyState==='complete'&&document.body.dataset.ready==='1'&&!document.querySelector('#appTour')&&!document.documentElement.dataset.tourEnding&&!sessionStorage.getItem('akkoord.tourAfter')`, 15000);
const key = async (p, k, code, vk, shift = false) => {
  const mod = shift ? 8 : 0;
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod });
};

/** Wait until step `step` of chapter akkoord is drawn and placed, then check the card. */
async function step(p, idx, n, total, lang, width) {
  const c = cat(lang);
  const ok = await p.until(`const d=document.querySelector('#appTour[data-step="akkoord.${idx}"][data-ready]');
    if(!d)return false;
    const card=d.querySelector('.tourCard'), b=card.getBoundingClientRect(), ring=d.querySelector('.tourRing');
    const r=ring.hidden?null:ring.getBoundingClientRect();
    const overlap=r&&b.left<r.right&&r.left<b.right&&b.top<r.bottom&&r.top<b.bottom;
    return !!r && !overlap && b.left>=0 && b.right<=innerWidth+1 && b.top>=0 && b.bottom<=innerHeight+1 &&
      d.querySelector('#tourCount').textContent===${JSON.stringify(c['tour.cardCount'])}.replace('{chapter}',${JSON.stringify(c['tour.chAkkoord'])}).replace('{n}','${n}').replace('{total}','${total}') &&
      [...card.querySelectorAll('button')].filter(e=>e.offsetWidth).every(e=>e.offsetHeight>=44)`, 12000);
  check(!!ok, `${lang} ${width} step ${n} of ${total}: the card names the chapter and the count, stays on screen and off the ring, buttons of 44 px`,
    ok ? undefined : await p.ev(`const d=document.querySelector('#appTour');return [location.pathname,d?.dataset.step,d?.dataset.ready,d?.querySelector('#tourCount')?.textContent,'card',${rect('#appTour .tourCard')},'ring',${rect('#appTour .tourRing')},[...d.querySelectorAll('.tourCard button')].filter(e=>e.offsetWidth).map(e=>e.textContent+':'+e.offsetHeight)]`));
  if (shots) await p.shot(`${shots}/rondleiding-${lang}-${width}-${idx}.png`);
}
// The ring is around the control: fully, or (a control taller than the room)
// across its width from its top down to the card or the edge of the screen.
const ringAround = (p, sel) => p.until(`const rings=[...document.querySelectorAll('#appTour .tourRing')].filter(x=>!x.hidden);if(!rings.length)return false;return rings.some(r=>{const a=r.getBoundingClientRect();
  const els=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.getClientRects().length);
  return els.length>0&&els.every(e=>{const b=e.getBoundingClientRect();return b.left>=a.left-1&&b.right<=a.right+1&&(b.top>=a.top-1||a.top<=70)&&(b.bottom<=a.bottom+1||a.height>=60)})})`, 6000);
// A chapter ends: its examples go, and a view that still held one loads the page anew (F11).
// Do what ends it, then wait for that reload (or 5 s without one) before reading the page.
async function leaving(p, act) {
  await p.ev('window.__e2eKeep=1');
  await act();
  for (const end = Date.now() + 5000; Date.now() < end;) {
    let same = true;
    try { same = await p.ev('return window.__e2eKeep===1') } catch { same = false }
    if (!same) {
      for (const stop = Date.now() + 15000; Date.now() < stop;) {
        try { if (await p.ev(`return document.readyState==='complete'&&document.body.dataset.ready==='1'`)) return } catch { /* still loading */ }
        await sleep(200);
      }
      return;
    }
    await sleep(250);
  }
}
const rect = sel => `(()=>{const r=document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect();return r&&[r.left,r.top,r.width,r.height].map(Math.round)})()`;

try {
  // ---- Merel founds an empty band, on her phone (390, Dutch) ----
  const a = await page(base);
  await a.size(390, 844);
  await a.join(founder, 'Merel');
  // The line on Vandaag (F18) offers the tour; Begin hier has no button of its own for it.
  check(await a.until(present('#tourLine #tourLineGo')) && await a.ev('return !document.querySelector("#appTour,#tourBook")&&!document.querySelector("#jdBegin [data-tour-start]")'), 'a founder chooses whether to start: nothing opens by itself');
  await click(a, '#tourLineGo');
  check(await a.until(`const d=document.querySelector('dialog#tourBook[open]');if(!d)return false;const r=d.getBoundingClientRect();
    return r.height>=innerHeight-60&&r.width>=innerWidth-2&&d.querySelector('#tourBookH').textContent===${JSON.stringify(nl['tour.bookTitle'])}&&d.textContent.includes(${JSON.stringify(nl['tour.bookIntro'])})`),
    '390: Rondleiding opens the chapter list as a sheet of full height, with what it is', await a.ev(`return document.querySelector('#tourBook')?.getBoundingClientRect()`));
  check(await a.ev(`const l=document.querySelector('#tourBook [data-list=voor-jou]');const r=l?.querySelector('[data-chapter=akkoord]');
    return !!r&&l.previousElementSibling.textContent===${JSON.stringify(nl['tour.bookForYou'])}&&r.textContent.includes('Zo werkt Akkoord')&&r.textContent.includes('3 stappen')&&r.offsetHeight>=44`),
    'Voor jou: a founder of an empty band starts with Zo werkt Akkoord, 3 stappen');
  if (shots) await a.shot(`${shots}/rondleiding-boek-390.png`);
  await click(a, '#tourBook [data-chapter=akkoord]');
  // Empty band: the step about the songs' status points at the example songs (F11), marked Voorbeeld.
  await step(a, 0, 1, 3, 'nl', 390);
  check(await ringAround(a, '#vToday.active .tile:not([hidden])') || await ringAround(a, '#vToday.active .jcard'), '390 step 1: the ring is around the top tile of Vandaag',
    await a.ev(`return [${rect('#appTour .tourRing')}, ${rect('#vToday.active .jcard')}]`));
  const parts = await a.ev(`const d=document.querySelector('#appTour'),c=d.querySelector('.tourCard').getBoundingClientRect(),bar=document.querySelector('nav.rail').getBoundingClientRect();
    const t={bar:c.bottom<=bar.top+1,high:c.height<=innerHeight*0.45+2,inert:!!document.querySelector('main')?.closest('[inert]'),focus:document.activeElement?.id==='tourTitle',
      live:!!d.querySelector('[aria-live=polite] #tourTitle'),region:d.querySelector('.tourCard').getAttribute('role')==='region',prev:d.querySelector('[data-prev]').disabled,
      next:d.querySelector('[data-next]').textContent===${JSON.stringify(nl['tour.next'])},lead:d.querySelector('#tourText b')?.textContent===${JSON.stringify(nl['tour.akkoord1Lead'])}};
    return Object.keys(t).filter(k=>!t[k])`);
  check(!parts.length, '390: the card sits above the phone bar at most 45 % high, the page behind is inert, focus on the title in a polite live region, Terug off on the first step',
    parts.length ? [parts, await a.ev(`return [document.querySelector('#appTour').dataset.inert,[...document.body.children].map(e=>e.tagName+(e.id?'#'+e.id:'')+':'+e.inert).join(' ')]`)] : undefined);
  // A tap beside the card does nothing (kijk): the page stays.
  await a.ev(`const b=document.querySelector('#appTour .tourBlock');b.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:200,clientY:200}))`);
  check(await a.ev(`return !!document.querySelector('#appTour[data-step="akkoord.0"]')&&location.pathname.endsWith('/vandaag')`), 'a tap beside the card changes nothing');
  await click(a, '#appTour [data-next]');
  await step(a, 1, 2, 3, 'nl', 390);
  check(await ringAround(a, '#sList [data-tour~=status]') && await a.ev(`return [...document.querySelectorAll('#sList [data-tour~=status]')].slice(0,3).every(s=>s.closest('li')?.querySelector('.vbchip'))`),
    '390 empty band: the status step rings the example songs, each marked Voorbeeld');
  await click(a, '#appTour [data-next]');
  await step(a, 2, 3, 3, 'nl', 390);
  const bar = await a.ev(`return [...document.querySelectorAll('nav.rail a[data-nav]')].filter(x=>x.offsetWidth).map(x=>[...x.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim())`);
  check(await a.ev(`const t=document.querySelector('#tourText').textContent;return ${JSON.stringify(bar)}.every(n=>t.includes(n))&&t.includes('Meer')&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.cardDone'])}`),
    '390 step 3: the text names the real tabs of the phone bar and what sits under Meer; the last step says Klaar', { bar, text: await a.text('#tourText') });
  check(await ringAround(a, 'nav.rail'), '390: the ring is around the phone bar first');
  check(await ringAround(a, '#whoBtn'), '390: then the ring moves to the avatar');
  check(await a.ev(`const c=document.querySelector('#appTour .tourCard').getBoundingClientRect(),r=document.querySelector('#appTour .tourRing').getBoundingClientRect();return !(c.left<r.right&&r.left<c.right&&c.top<r.bottom&&r.top<c.bottom)`),
    '390: the card never covers the ring when it moves');
  if (shots) await a.shot(`${shots}/rondleiding-nl-390-2-avatar.png`);
  // Esc is Later verder: back on Vandaag, the step kept in the account.
  await leaving(a, () => key(a, 'Escape', 'Escape', 27));
  check(await a.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/vandaag')&&!document.querySelector('main').inert`), 'Esc: Later verder, back where the chapter began, nothing inert');
  let st = await a.until(`const s=await (await fetch('/api/me/tour')).json();return s.resume?.chapter==='akkoord'&&s.resume.step===2&&s`);
  check(!!st, 'Later verder keeps chapter and step in the account', await tourState(a));
  check(await a.ev(`const list=await (await fetch('/api/songs')).json();return Array.isArray(list)&&!list.length`), 'the chapter created no song');

  // ---- Device B: the same account in another browser (no shared storage), 1440, German ----
  const b = await page(base);
  const { cookies } = await browserSend('Storage.getCookies', { browserContextId: a.ctx });
  await browserSend('Storage.setCookies', { browserContextId: b.ctx, cookies });
  const ua = await b.ev('return navigator.userAgent');
  await b.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'de' });
  await b.size(1440, 900);
  await b.go('/vandaag');
  const de = cat('de');
  // The line on Vandaag (F18) says Weiter: <chapter>, Schritt 3 and resumes at once.
  const goOn = de['tour.lineGoOn'].replace('{chapter}', de['tour.chAkkoord']).replace('{n}', '3'); // step 3 of 3
  check(await b.until(`return document.documentElement.lang==='de'&&document.querySelector('#tourLineGo')?.textContent.trim()===${JSON.stringify(goOn)}`),
    'device B, German: the line on Vandaag offers Verder at the same step', await b.ev(`return document.querySelector('#tourLine')?.textContent`));
  await click(b, '#tourLineGo');
  await step(b, 2, 3, 3, 'de', 1440);
  const desk = await b.ev(`const s=document.querySelector('#appTour .tourStrip'),r=s.getBoundingClientRect(),c=document.querySelector('#appTour .tourCard');
    const t={wide:r.width>=innerWidth-1,text:s.querySelector('.tsText').textContent===${JSON.stringify(de['tour.cardStrip'].replace('{chapter}', de['tour.chAkkoord']).replace('{n}', '3').replace('{total}', '3'))},
      dots:s.querySelectorAll('.tsDots i').length===3,later:!!s.querySelector('[data-later]')?.offsetWidth&&!c.querySelector('[data-later]').offsetWidth,w360:Math.round(c.getBoundingClientRect().width)===360,side:c.dataset.side==='left',
      lead:document.querySelector('#tourText b').textContent===${JSON.stringify(de['tour.akkoord3LeadDesk'])}};
    return Object.keys(t).filter(k=>!t[k])`);
  check(!desk.length, '1440: a strip (Rundgang · chapter · step 3 of 3, dots, Später weiter), the card of 360 px beside the rail with its arrow, the desk text', desk);
  check(await ringAround(b, 'nav.rail'), '1440: the ring is around the rail');
  check(await ringAround(b, '#whoBtn') && await b.until(`return document.querySelector('#appTour').classList.contains('stripLow')`),
    '1440: then around the avatar, and the strip gives way to the bottom');
  // Terug, Volgende, Klaar.
  await click(b, '#appTour .tourCard [data-prev]');
  await step(b, 1, 2, 3, 'de', 1440);
  await click(b, '#appTour .tourCard [data-prev]');
  await step(b, 0, 1, 3, 'de', 1440);
  check(await b.ev(`const s=document.querySelector('#appTour .tourStrip').getBoundingClientRect();return document.querySelector('#appTour .tourCard').dataset.side!=='none'&&s.top<=1&&s.height>=44&&
    document.querySelector('#appTour .tsDots i.on')===document.querySelector('#appTour .tsDots i')`), '1440: step 1 has the strip on top (first dot on) and the card beside the heading',
    await b.ev(`return [${rect('#appTour .tourStrip')}, document.querySelector('#appTour .tourCard').dataset.side]`));
  check(await ringAround(b, '#vToday.active header.tkop'), '1440 step 1: the ring is around the heading of Vandaag');
  await click(b, '#appTour [data-next]');
  await step(b, 1, 2, 3, 'de', 1440);
  await click(b, '#appTour [data-next]');
  await step(b, 2, 3, 3, 'de', 1440);
  // The examples go: a view that still holds one is loaded anew (F11), and focus comes back to Rundgang.
  await leaving(b, () => click(b, '#appTour [data-next]'));
  check(await b.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/vandaag')&&document.activeElement?.id==='tourLineGo'`, 8000), 'Klaar returns to Vandaag, focus back on the line');
  st = await b.until(`const s=await (await fetch('/api/me/tour')).json();return !s.resume&&s.chapters.some(c=>c.chapter==='akkoord'&&c.done_at)&&s`);
  check(!!st, 'Klaar: the chapter is done in the account and the resume point is gone', await tourState(b));
  await click(b, '#tourLineGo');
  check(await b.until(`const d=document.querySelector('dialog#tourBook[open]'),r=d?.getBoundingClientRect();return !!d&&Math.abs(r.width-420)<=2&&r.right>=innerWidth-1`),
    '1440: the list is a 420 px panel on the right', await b.ev(`return document.querySelector('#tourBook')?.getBoundingClientRect().width`));
  if (shots) await b.shot(`${shots}/rondleiding-boek-1440.png`);
  check(await b.until(`const r=document.querySelector('#tourBook [data-chapter=akkoord]');return !!r&&!!r.querySelector('.tbDone')&&!document.querySelector('#tourBook [data-resume]')`), 'the list ticks the chapter, no Verder');
  await b.ev(`document.querySelector('#tourBook [data-close]').click()`);

  // ---- The back button on device A: Later verder ----
  await a.go('/vandaag');
  await a.until(present('#tourLineGo'), 8000);
  await click(a, '#tourLineGo');
  await click(a, '#tourBook [data-chapter=akkoord]');
  await step(a, 0, 1, 3, 'nl', 390);
  await leaving(a, () => a.ev('history.back()'));
  check(await a.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/vandaag')`), 'the back button: Later verder, back on Vandaag');
  st = await a.until(`const s=await (await fetch('/api/me/tour')).json();return s.resume?.step===0&&s.chapters.find(c=>c.chapter==='akkoord')?.done_at&&s`);
  check(!!st, 'the step is kept, and the chapter keeps its tick while done again', await tourState(a));

  // ---- Noa joins the band, which now has three songs (390, English) ----
  for (const title of ['Riet langs de rivier', 'Kortjakje', 'Haven bij nacht'])
    await a.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(`Title: ${title}\nKey: C\n\n[Couplet]\nC G\n`)}})})).status`);
  const n = await page(base);
  // A device that finished the six-step tour before: that counts as chapter 1 done, once.
  const { identifier } = await n.send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('akkoord.tour.1.9','true')}catch(e){}` });
  const ua2 = await n.ev('return navigator.userAgent');
  await n.send('Emulation.setUserAgentOverride', { userAgent: ua2, acceptLanguage: 'en' });
  await n.size(390, 844);
  await n.join(member, 'Noa');
  check(await n.until(`const s=await (await fetch('/api/me/tour')).json();return s.chapters.some(c=>c.chapter==='akkoord'&&c.done_at)`), 'the old tour seen on this device counts as chapter 1 done in the account');
  await n.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  check(await n.ev(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.tour.'))`), 'and the old key is gone from the device');
  const en = cat('en');
  // Hulp (F18): the chapters on the page itself.
  await n.go('/hulp');
  check(await n.until(`const r=document.querySelector('#vHulp.active #hulpTour [data-list=voor-jou] [data-chapter=akkoord]');return !!r&&!!r.querySelector('.tbDone')`), 'a new member of a nearly empty band: Zo werkt Akkoord first in For you on Help, ticked');
  await click(n, '#hulpTour [data-chapter=akkoord]');
  await step(n, 0, 1, 3, 'en', 390);
  await click(n, '#appTour [data-next]');
  await step(n, 1, 2, 3, 'en', 390);
  check(await ringAround(n, '#sList [data-tour~=status]') && await n.ev(`return document.querySelectorAll('#sList [data-tour~=status]').length===3`), 'with songs: the ring is around the status of the top three songs',
    await n.ev(`return {ring:${rect('#appTour .tourRing')},els:[...document.querySelectorAll('#sList [data-tour~=status]')].map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(Math.round)}),path:location.pathname,step:document.querySelector('#appTour')?.dataset.step,help:!!document.querySelector('.helpbox[data-mode=open]'),line:!!document.querySelector('#tourLine')}`));
  check(await n.ev(`const t=document.querySelector('#tourText').textContent;return ${JSON.stringify([en['songs.stSuggestie'], en['songs.stUitzoeken'], en['songs.stOefenen'], en['songs.stKlaar']])}.every(s=>t.includes(s))`),
    'the round names the statuses as the app shows them', await n.text('#tourText'));
  // Later verder by its button.
  await click(n, '#appTour .tourCard [data-later]');
  check(await n.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/hulp')`), 'Continue later returns to where the chapter began');
  check(await n.until(`const s=await (await fetch('/api/me/tour')).json();return s.resume?.chapter==='akkoord'&&s.resume.step===1`), 'and keeps step 2');
  finish();
} catch (e) { finish(e) }
