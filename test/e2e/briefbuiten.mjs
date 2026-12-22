// What a person outside the app receives from a personal gig brief (E14): the
// WhatsApp preview (the page's Open Graph lines, read as a link preview
// fetches them, without cookies), the page itself with the set as scat and
// never lyrics, and the calendar entry from the link. Written as a family of
// outside-app checks so O08's buiten.mjs can import and run it as is.
// usage: await checkBriefOutside(O, url, { person, role, fee, title, never }, shots, tag)
//   O      a signed-out page (cdp.mjs page() in a fresh context); the preview
//          and the calendar file are fetched by this process, as outside apps do
//   url    the personal link
import { sleep, check } from './cdp.mjs';

export async function checkBriefOutside(O, url, want, shots, tag = 'brief') {
  // The link preview: a chat app's crawler fetches the HTML itself, without a
  // session, a browser or script (from this test process, not the page).
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'WhatsApp/2.23 (link preview)' } });
  const html = await res.text();
  const meta = (attr, name) => (new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(html)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  const head = { status: res.status, cc: res.headers.get('cache-control'), title: meta('property', 'og:title'), desc: meta('property', 'og:description'), robots: meta('name', 'robots') };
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

  // The calendar entry from the link, as a phone's calendar fetches it.
  const link = await O.ev(`const a=document.querySelector('a.cal');return {href:a.href,h:a.getBoundingClientRect().height}`);
  const cr = await fetch(link.href);
  const cal = { status: cr.status, type: cr.headers.get('content-type') || '', t: await cr.text(), h: link.h };
  check(cal.status === 200 && /^text\/calendar/.test(cal.type) && /BEGIN:VEVENT/.test(cal.t) && /STATUS:CONFIRMED/.test(cal.t) && cal.h >= 44, `${tag}: In je agenda zetten gives one calendar entry`, cal);
  check(!want.never.some(w => cal.t.includes(w)), `${tag}: the calendar entry carries no notes or members`, cal.t);
  return view;
}
