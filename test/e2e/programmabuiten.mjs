// What people outside the app get from a committee's programme (S39, J16):
// the slot link a band gets in a DM, the helpers link in the neighbourhood
// group and the draaiboek link for the sound person. Each is fetched as the
// chat apps' link preview fetches it (no cookies) and opened on a phone
// signed out. The preview names only the programme, the day and the time or
// "Help mee", never names, phone, fee or address; the pages work without an
// account (the helpers page without script); a shift's calendar entry
// carries that shift only. Written as a family of outside-app checks so
// O08's buiten.mjs runs it as is (cases programma-plek, programma-helpen,
// programma-draaiboek), like crewbuiten.mjs.
// usage: await checkProgrammeOutside(O, base, links, want, shots, tag)
//   O      a signed-out page (cdp.mjs page() in a fresh context)
//   links  { plek, helpen, draaiboek } paths
//   want   { title, town, task, never: [...] }  never: words no preview or page may carry before its time
import { createHash } from 'node:crypto';
import { sleep, check } from './cdp.mjs';
import { CRAWLERS, fetchAs, metaTags, previewText, leaks, icsLint, icsEvents, icsText } from './buiten-lib.mjs';

/** Solve the /avond proof of work in node: SHA-256(challenge ":" nonce) with `bits` leading zero bits. */
export function pow(challenge, bits) {
  for (let n = 0; ; n++) {
    const h = createHash('sha256').update(`${challenge}:${n}`).digest();
    let z = 0;
    for (const b of h) { if (b === 0) { z += 8; continue } z += Math.clz32(b) - 24; break }
    if (z >= bits) return String(n);
  }
}

/** Make a programme through the API as the form does (proof of work, the 5 s floor). */
export async function makeProgramme(base, body) {
  const f = await (await fetch(base + '/api/avond/form')).json();
  await sleep(f.min_seconds * 1000 + 300);
  const r = await fetch(base + '/api/avond/programma', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1' },
    body: JSON.stringify({ challenge: f.challenge, nonce: pow(f.challenge, f.bits), adult: true, ...body }) });
  return { status: r.status, j: await r.json().catch(() => null) };
}

/** A committee action by code (POST /api/avond/programma/{action}). */
export async function act(base, key, action, body = {}) {
  const r = await fetch(base + '/api/avond/programma/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1' }, body: JSON.stringify({ ...key, ...body }) });
  return { status: r.status, j: await r.json().catch(() => null) };
}

export async function checkProgrammeOutside(O, base, links, want, shots, tag = 'programma') {
  const never = want.never ?? [];
  for (const [kind, path] of Object.entries(links)) {
    for (const [app, ua] of Object.entries(CRAWLERS)) {
      const r = await fetchAs(base, path, ua);
      const m = metaTags(r.text);
      const card = Object.values(m).join(' ');
      check(r.status === 200 && (m['og:title'] || '').includes(want.title) && /^https?:\/\//.test(m['og:image'] || '') && m['twitter:card'] === 'summary_large_image',
        `${tag}-${kind}: the ${app} preview names the programme, with Akkoord's card image`, { status: r.status, title: m['og:title'] });
      check(!leaks(card, never).length, `${tag}-${kind}: the ${app} preview carries no names, phone, fee or address`, leaks(card, never));
      check(r.headers.get('cache-control') === 'no-store' && /noindex/.test(r.text), `${tag}-${kind}: noindex, not cached`);
    }
  }
  // the slot link on a phone: a band without Akkoord says yes with two names
  await O.size(390, 844);
  await O.send('Page.navigate', { url: base + links.plek }); await sleep(700);
  let view = await O.ev(`return document.body.innerText`);
  check(view.includes(want.title) && view.includes(want.town) && !(await O.ev(`return !!document.querySelector('#loginCard')`)), `${tag}-plek: the slot link opens the programme, not a login`, view.slice(0, 300));
  check(!leaks(view, never).length, `${tag}-plek: before a yes no other band, no phone, no address`, leaks(view, never));
  const fit = await O.ev(`const b=document.getElementById('progJa'),i=document.getElementById('progBand');return {w:document.documentElement.scrollWidth,b:b?.getBoundingClientRect().height,i:i?.getBoundingClientRect().height}`);
  check(fit.w <= 390 && fit.b >= 44 && fit.i >= 44, `${tag}-plek: fits a phone, 44 px targets`, fit);
  if (shots) await O.shot(`${shots}/${tag}-plek-390.png`);
  await O.ev(`document.getElementById('progBand').value=${JSON.stringify(want.band)};document.getElementById('progName').value=${JSON.stringify(want.name)};document.getElementById('progYes').submit()`);
  await sleep(900);
  view = await O.ev(`return document.body.innerText`);
  check(view.includes(want.name) && !!(await O.ev(`return !!document.getElementById('progWithdraw')`)), `${tag}-plek: Ja, wij spelen → "Jullie zeiden ja (${want.name})", Toch niet stays`, view.slice(0, 300));

  // the helpers link: no script, a name per task, then the shift's calendar entry
  await O.send('Page.navigate', { url: base + links.helpen }); await sleep(700);
  view = await O.ev(`return document.body.innerText`);
  const h = await O.ev(`return {script:!!document.querySelector('script'),w:document.documentElement.scrollWidth,btn:document.querySelector('#progTasks .pri')?.getBoundingClientRect().height}`);
  check(view.includes(want.task) && !h.script && h.w <= 390 && h.btn >= 44, `${tag}-helpen: tasks by time, no script, fits a phone`, h);
  check(!leaks(view, never).length, `${tag}-helpen: before signing up no address or phone`, leaks(view, never));
  if (shots) await O.shot(`${shots}/${tag}-helpen-390.png`);
  await O.ev(`const f=document.querySelector('#progTasks form.f');f.querySelector('[name=name]').value=${JSON.stringify(want.helper)};f.submit()`);
  await sleep(900);
  view = await O.ev(`return document.body.innerText`);
  check(!!(await O.ev(`return !!document.getElementById('progMine')&&!!document.querySelector('.names li.me')`)), `${tag}-helpen: "Je staat bij …" and jij at the top`, view.slice(0, 300));
  const ics = await O.ev(`return document.querySelector('#progMine a[href*="agenda.ics"]')?.getAttribute('href')`);
  const cal = ics && await (await fetch(base + ics)).text();
  const evs = cal ? icsEvents(cal) : [];
  check(!!cal && !icsLint(cal).length && evs.length === 1 && icsText(evs[0].props.SUMMARY).includes(want.task) && !!evs[0].props.DTEND && !leaks(cal, [want.helper, ...never]).length,
    `${tag}-helpen: In mijn agenda is that one shift, linted, without names`, cal ? icsLint(cal) : ics);

  // the draaiboek: read only, printable, one calendar entry
  await O.send('Page.navigate', { url: base + links.draaiboek }); await sleep(700);
  view = await O.ev(`return document.body.innerText`);
  check(view.includes(want.title) && view.includes(want.helper) && !leaks(view, want.money ?? []).length, `${tag}-draaiboek: the day's rows and who helps, no money or phone`, leaks(view, want.money ?? []));
  check(await O.ev(`return document.documentElement.scrollWidth<=390&&!!document.getElementById('progPrint')&&!document.querySelector('form')`), `${tag}-draaiboek: fits a phone, Afdrukken, nothing to fill in`);
  if (shots) await O.shot(`${shots}/${tag}-draaiboek-390.png`);
  const dc = await (await fetch(base + links.draaiboek + '/agenda.ics')).text();
  check(!icsLint(dc).length && icsEvents(dc).length === 1 && icsText(icsEvents(dc)[0].props.SUMMARY).includes(want.title), `${tag}-draaiboek: one calendar entry for the programme`, icsLint(dc));
}
