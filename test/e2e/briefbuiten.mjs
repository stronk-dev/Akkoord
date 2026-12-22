// What a person outside the app receives from a personal gig brief (E14): the
// WhatsApp preview (the page's Open Graph lines, read as a link preview
// fetches them, without cookies), the page itself with the set as scat and
// never lyrics, and the calendar entry from the link. Written as a family of
// outside-app checks so O08's buiten.mjs can import and run it as is.
// usage: await checkBriefOutside(O, url, { person, role, fee, title, never }, shots, tag)
//   O      a signed-out page (cdp.mjs page() in a fresh context)
//   url    the personal link
import { sleep, check } from './cdp.mjs';

export async function checkBriefOutside(O, url, want, shots, tag = 'brief') {
  // The link preview: a crawler fetches the HTML without a session or script.
  const head = await O.ev(`const r=await fetch(${JSON.stringify(url)},{credentials:'omit'});const t=await r.text();const d=new DOMParser().parseFromString(t,'text/html');
    return {status:r.status,cc:r.headers.get('cache-control'),title:d.querySelector('meta[property="og:title"]')?.content||'',desc:d.querySelector('meta[property="og:description"]')?.content||'',robots:d.querySelector('meta[name=robots]')?.content||''}`);
  check(head.status === 200 && /^Optreden · /.test(head.title) && head.desc.includes(want.person) && head.robots === 'noindex' && head.cc === 'no-store',
    `${tag}: the chat preview names the gig and the person, noindex, not cached`, head);
  check(!want.never.some(w => (head.title + head.desc).includes(w)), `${tag}: the preview carries no lyrics, notes or other members`, head);

  // The page, as the person opens it on their phone.
  await O.size(390, 844);
  await O.send('Page.navigate', { url }); await sleep(800);
  const view = await O.ev(`return document.body.innerText`);
  check(view.includes('Voor ' + want.person) && (!want.role || view.includes(want.role)), `${tag}: the page is for ${want.person}${want.role ? ' on ' + want.role : ''}`, view);
  check(view.includes(want.title) && /Toonsoort /.test(view) && await O.ev(`return document.querySelectorAll('.song .sec .bar').length>0`), `${tag}: the set with key and chord bars`, view);
  if (want.fee) check(view.includes(want.fee), `${tag}: their own fee`, view);
  check(!want.never.some(w => view.includes(w)), `${tag}: no lyrics, notes, other members or other fees`, { view, never: want.never });
  check(await O.ev(`return [...document.querySelectorAll('.song .ln')].every(l=>/^[a-z -]+$/.test(l.textContent.trim()))`), `${tag}: where the text was, only scat syllables`, await O.ev(`return [...document.querySelectorAll('.song .ln')].map(l=>l.textContent)`));
  check(!(await O.ev(`return !!document.querySelector('script')`)) && await O.ev(`return document.documentElement.scrollWidth<=390`), `${tag}: no script, fits a phone`);
  if (shots) await O.shot(`${shots}/${tag}-public-390.png`);
  await O.size(1440, 900); await sleep(150);
  if (shots) await O.shot(`${shots}/${tag}-public-1440.png`);
  await O.size(390, 844);

  // The calendar entry from the link.
  const cal = await O.ev(`const a=document.querySelector('a.cal');const r=await fetch(a.href,{credentials:'omit'});return {status:r.status,type:r.headers.get('content-type'),t:await r.text(),h:a.getBoundingClientRect().height}`);
  check(cal.status === 200 && /^text\/calendar/.test(cal.type) && /BEGIN:VEVENT/.test(cal.t) && /STATUS:CONFIRMED/.test(cal.t) && cal.h >= 44, `${tag}: In je agenda zetten gives one calendar entry`, cal);
  check(!want.never.some(w => cal.t.includes(w)), `${tag}: the calendar entry carries no notes or members`, cal.t);
  return view;
}
