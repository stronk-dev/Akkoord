// What a helper outside the app receives from a crew task's link (E15, the
// one gig link): the WhatsApp preview (the page's Open Graph lines, fetched
// as a link preview does, without cookies), the page on a phone before and
// after taking the task by name, and the calendar entry from the link.
// Written as a family of outside-app checks so O08's buiten.mjs can import
// and run it as is, like briefbuiten.mjs.
// usage: await checkCrewLinkOutside(O, url, { name, role, place, brief, contact, title, never }, shots, tag)
//   O    a signed-out page (cdp.mjs page() in a fresh context)
//   url  the task's link (/optreden/{token})
import { sleep, check } from './cdp.mjs';

export async function checkCrewLinkOutside(O, url, want, shots, tag = 'crewlink') {
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'WhatsApp/2.23 (link preview)' } });
  const html = await res.text();
  const meta = (attr, name) => (new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(html)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  const head = { status: res.status, cc: res.headers.get('cache-control'), title: meta('property', 'og:title'), desc: meta('property', 'og:description'), robots: meta('name', 'robots') };
  check(head.status === 200 && /^Optreden · /.test(head.title) && head.desc.includes(want.role) && head.robots === 'noindex' && head.cc === 'no-store',
    `${tag}: the chat preview names the gig and the task, noindex, not cached`, head);
  check(![...want.never, want.contact].some(w => (head.title + head.desc).includes(w)), `${tag}: the preview carries no contact, lyrics or notes`, head);

  // The page as the helper opens it on a phone: no login, no account.
  await O.size(390, 844);
  await O.send('Page.navigate', { url }); await sleep(800);
  let view = await O.ev(`return document.body.innerText`);
  check(!(await O.ev(`return !!document.querySelector('#loginCard')`)) && view.includes(want.place) && view.includes(want.role) && view.includes(want.brief),
    `${tag}: the link opens the gig and the task, not a login`, view);
  check(!view.includes(want.contact) && (!want.title || !view.includes(want.title)), `${tag}: the handover waits for the claim`, view);
  check(!want.never.some(w => view.includes(w)), `${tag}: no lyrics, notes, other contacts or fees`, { view, never: want.never });
  const fit = await O.ev(`const b=document.querySelector('#claim button'),i=document.querySelector('#name');return {w:document.documentElement.scrollWidth,b:b?.getBoundingClientRect().height,i:i?.getBoundingClientRect().height,script:!!document.querySelector('script')}`);
  check(fit.w <= 390 && fit.b >= 44 && fit.i >= 44 && !fit.script, `${tag}: fits a phone, 44 px targets, no script`, fit);
  if (shots) await O.shot(`${shots}/${tag}-open-390.png`);
  await O.size(1440, 900); await sleep(150);
  if (shots) await O.shot(`${shots}/${tag}-open-1440.png`);
  await O.size(390, 844);

  const cal = await O.ev(`return document.querySelector('a.cal')?.href`);
  const cr = await fetch(cal);
  const ics = await cr.text();
  check(cr.status === 200 && /^text\/calendar/.test(cr.headers.get('content-type') || '') && /BEGIN:VEVENT/.test(ics) && !want.never.some(w => ics.includes(w)) && !ics.includes(want.contact),
    `${tag}: In je agenda zetten gives one calendar entry without notes or contacts`, ics);

  // Take the task by name, as the helper does: type and tap.
  await O.ev(`const i=document.querySelector('#name');i.focus();i.value=${JSON.stringify(want.name)}`);
  await O.ev(`document.querySelector('#claim button').click()`); await sleep(900);
  view = await O.ev(`return document.body.innerText`);
  check(view.includes(want.name) && view.includes('Genoteerd') && view.includes(want.contact) && (!want.title || view.includes(want.title)) && view.includes('Ik kan toch niet'),
    `${tag}: after Ik doe dit the page shows the name, the contact and the set`, view);
  check(!want.never.some(w => view.includes(w)), `${tag}: still no lyrics, notes or fees after the claim`, view);
  if (shots) await O.shot(`${shots}/${tag}-claimed-390.png`);
  await O.size(1440, 900); await sleep(150);
  if (shots) await O.shot(`${shots}/${tag}-claimed-1440.png`);
  await O.size(390, 844);
  return view;
}
