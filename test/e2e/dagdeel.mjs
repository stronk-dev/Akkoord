// One answer covers every date of its dagdeel (S96 B5; leader 23 Dec, Q2:
// availability stays per dagdeel). Anna and Pim play in one band. On one
// evening there is a rehearsal at 19:00 and a try-out at 21:30.
//   - Pim, who has not answered: Vandaag's Kom je?, the day sheet's Kom je?
//     and the afspraak page's Kom je? line each say *Geldt voor beide* and
//     name both dates; Vandaag asks once, not once per date.
//   - Pim taps Kan on Vandaag: one answer, the evening's; neither date asks
//     him again, and the day sheet and both afspraak pages show it with the line.
//   - Anna, who may manage both: Vandaag's regelaar lines (W23) give the
//     evening one line with one Herinner, naming both dates.
//   - A third date that evening: *Geldt voor alle 3*; cancelled, it drops out.
//   - A day with one date says nothing.
// At 390 and 1440, light and dark (E2E_SHOTS for screenshots).
// usage: node test/e2e/dagdeel.mjs <baseURL> <newBand> <directLid>   (see runner.mjs)
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = n => iso(new Date(Date.now() + n * 86400000));
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {ok:r.ok,status:r.status,j:t?JSON.parse(t):null}`);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
/** Light and dark (the system scheme), with sel scrolled into the middle of its view. */
const shots = async (p, name, sel) => {
  if (!SHOTS) return;
  if (sel) await p.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
  for (const dark of [false, true]) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
    await p.shot(`${SHOTS}/dagdeel-${name}${dark ? '-dark' : ''}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] });
};
const SIZES = [[390, 844], [1440, 900]];
const text = (p, sel) => p.ev(`return document.querySelector(${JSON.stringify(sel)})?.textContent.replace(/\\s+/g,' ').trim()??''`);
/** The element is visible, inside the viewport's width, and nothing scrolls sideways. */
const fits = (p, sel) => p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;const r=e.getBoundingClientRect();
  return r.width>0&&r.height>0&&r.left>=-1&&r.right<=document.documentElement.clientWidth+1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`);
const BOTH = /Geldt voor beide: repetitie 19:00 · optreden 21:30/;
const D = day(3), MONTH = D.slice(0, 7), SINGLE = day(5);
const vandaag = async p => { await p.go('/'); await p.until(`return document.getElementById('vToday')?.classList.contains('active')&&!!document.querySelector('#vToday .tkop')`, 9000) };
const daySheet = async (p, d) => {
  await p.go(`/planner/${d.slice(0, 7)}`);
  await p.until(`return !!document.querySelector('.pday[data-day="${d}"] .dn')`);
  await p.click(`.pday[data-day="${d}"] .dn`);
  await p.until(`return !!document.querySelector('#inspB .plkom')`);
};

try {
  const A = await page(base), B = await page(base);
  await A.join(one, 'Anna'); await B.join(two, 'Pim');
  const pim = (await api(B, 'GET', '/api/me')).j.id;
  const reh = (await api(A, 'POST', '/api/planner/events', { day: D, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:00', place: 'Oefenruimte Zuid' })).j;
  const gig = (await api(A, 'POST', '/api/planner/events', { day: D, part: 'avond', kind: 'optreden', state: 'voorstel', start: '21:30', place: 'Café De Brug' })).j;
  const lone = (await api(A, 'POST', '/api/planner/events', { day: SINGLE, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '20:00' })).j;
  check(reh?.id && gig?.id && lone?.id, 'setup: two dates on one evening, one on another', { reh, gig, lone });

  // ---------- Pim, not answered: Vandaag asks once and says what the answer covers ----------
  await vandaag(B);
  for (const [w, h] of SIZES) {
    await B.size(w, h); await sleep(300);
    const v = await B.ev(`const k=document.querySelectorAll('#tKom'),c=document.querySelector('.tkcov');return {kom:k.length,cov:c?.textContent.replace(/\\s+/g,' ').trim()??'',ans:document.querySelectorAll('[data-kom-ans]').length}`);
    check(v.kom === 1 && v.ans === 2, `Vandaag ${w}: one Kom je? with Kan and Kan niet for the evening, not one per date`, v);
    check(BOTH.test(v.cov), `Vandaag ${w}: Geldt voor beide names both dates under Kom je?`, v);
    check(await fits(B, '.tkcov'), `Vandaag ${w}: the line fits, nothing scrolls sideways`);
    await shots(B, `vandaag-${w}`, '#tKom');
    // Begin hier's Zeg of je komt answers in place too (W67 open point, integ-93): the same line.
    const bg = await B.ev(`const r=document.querySelector('#jdBegin .bgrow.bgask');return r?{ans:r.querySelectorAll('[data-begin-ans]').length,cov:r.querySelector('.bgcov')?.textContent.replace(/\\s+/g,' ').trim()??''}:null`);
    check(bg && bg.ans === 2 && BOTH.test(bg.cov), `Begin hier ${w}: Zeg of je komt carries Kan and Kan niet and Geldt voor beide`, bg);
    check(await fits(B, '#jdBegin .bgcov'), `Begin hier ${w}: the line fits`);
    await shots(B, `begin-${w}`, '#jdBegin .bgask');
  }

  // ---------- the day sheet: the line under Kom je?'s answers ----------
  for (const [w, h] of SIZES) {
    await B.size(w, h); await sleep(200);
    await daySheet(B, D);
    const s = await B.ev(`const k=document.querySelector('#inspB .plkom'),c=k?.querySelector('.plkcov'),a=k?.querySelector('.plkans');
      return {cov:c?.textContent.replace(/\\s+/g,' ').trim()??'',under:!!(a&&c)&&c.getBoundingClientRect().top>=a.getBoundingClientRect().bottom-1,koms:document.querySelectorAll('#inspB .plkom').length}`);
    check(BOTH.test(s.cov) && s.under, `day sheet ${w}: Geldt voor beide under Kom je?'s answers`, s);
    check(s.koms === 1, `day sheet ${w}: one Kom je? for the evening`, s);
    check(await fits(B, '#inspB .plkcov'), `day sheet ${w}: the line fits`);
    await shots(B, `daysheet-${w}`);
  }
  // A day with one date: no line.
  await daySheet(B, SINGLE);
  check(!(await B.ev(`return !!document.querySelector('#inspB .plkcov')`)), 'day sheet: a day with one date says nothing about covering');

  // ---------- the afspraak page's Kom je? line ----------
  for (const [w, h] of SIZES) {
    await B.size(w, h); await sleep(200);
    await B.go(`/afspraak/${gig.id}`);
    const cov = await B.until(`const c=document.querySelector('#vAfspraak .afkomcov');return c&&c.textContent.replace(/\\s+/g,' ').trim()`);
    check(BOTH.test(cov || ''), `afspraak page ${w}: Geldt voor beide under the Kom je? line`, cov);
    check(await fits(B, '#vAfspraak .afkomcov'), `afspraak page ${w}: the line fits`);
    await shots(B, `afspraak-${w}`, '#vAfspraak .afkomcov');
  }

  // ---------- Anna, who may manage: one regelaar line for the evening (W23) ----------
  await vandaag(A);
  for (const [w, h] of SIZES) {
    await A.size(w, h); await sleep(300);
    const r = await A.ev(`const rows=[...document.querySelectorAll('.tregel')].filter(x=>x.querySelector('[data-day="${D}"]'));
      return {n:rows.length,text:rows[0]?.textContent.replace(/\\s+/g,' ').trim()??'',remind:rows[0]?.querySelectorAll('[data-regel-remind],.tregeldone').length??0,all:[...document.querySelectorAll('.tregel')].map(x=>x.textContent.replace(/\\s+/g,' ').trim())}`);
    check(r.n === 1 && r.remind === 1, `regelaar ${w}: the evening is one line with one Herinner (or Herinnerd: the new date already asked today)`, r);
    check(/Repetitie/i.test(r.text) && /Optreden/i.test(r.text) && /19:00/.test(r.text) && /21:30/.test(r.text), `regelaar ${w}: the line names both dates`, r);
    await shots(A, `regel-${w}`, '.tregel');
  }

  // ---------- Pim answers Kan on Vandaag: one answer covers both ----------
  await B.size(390, 844); await vandaag(B);
  await B.click('[data-kom-ans=kan]');
  const av = await B.until(`const j=await (await fetch('/api/planner?from=${D}&to=${D}')).json();const a=j.availability.filter(x=>x.member===${pim}&&x.day==='${D}');return a.length?a:false`);
  check(av && av.length === 1 && av[0].part === 'avond' && av[0].answer === 'kan', 'one tap stores one answer: the evening', av);
  const start = (await api(B, 'GET', '/api/me/start')).j;
  check(!(start.next ?? []).some(e => e.day === D && e.waits), 'neither date waits for Pim any more', start.next);
  await vandaag(B);
  check(!(await B.ev(`return [...document.querySelectorAll('#tKom')].some(k=>k.dataset.day==='${D}')`)), 'Vandaag no longer asks about that evening');
  for (const id of [reh.id, gig.id]) {
    await B.go(`/afspraak/${id}`);
    const l = await B.until(`const b=document.querySelector('#vAfspraak .afkomline[data-mine=kan]'),c=document.querySelector('#vAfspraak .afkomcov');return b&&c&&{line:b.textContent.replace(/\\s+/g,' ').trim(),cov:c.textContent.replace(/\\s+/g,' ').trim()}`);
    check(l && /kan/i.test(l.line) && BOTH.test(l.cov), `afspraak ${id === reh.id ? 'rehearsal' : 'try-out'}: Jij: kan, and the line says it covers both`, l);
  }
  await daySheet(B, D);
  const after = await B.ev(`const k=document.querySelector('#inspB .plkom');return {on:k?.querySelector('[data-ans=kan]')?.getAttribute('aria-pressed'),cov:k?.querySelector('.plkcov')?.textContent.replace(/\\s+/g,' ').trim()??''}`);
  check(after.on === 'true' && BOTH.test(after.cov), 'day sheet: Kan on, and the line under it', after);
  await shots(B, 'daysheet-answered-390');

  // ---------- a third date: alle 3; cancelled, it drops out ----------
  const late = (await api(A, 'POST', '/api/planner/events', { day: D, part: 'avond', kind: 'optreden', state: 'optie', start: '23:00' })).j;
  await daySheet(B, D);
  check(/Geldt voor alle 3: repetitie 19:00 · optreden 21:30 · optreden 23:00/.test(await text(B, '#inspB .plkcov')), 'day sheet: Geldt voor alle 3 names the three', await text(B, '#inspB .plkcov'));
  await B.size(1440, 900); await sleep(200); await shots(B, 'daysheet-three-1440');
  const off = await api(A, 'PUT', `/api/planner/events/${late.id}/state`, { state: 'geschrapt', rev: late.rev });
  check(off.ok, 'Anna cancels the third date', off);
  await daySheet(B, D);
  check(BOTH.test(await text(B, '#inspB .plkcov')), 'day sheet: a cancelled date drops out, Geldt voor beide again', await text(B, '#inspB .plkcov'));
} catch (e) {
  check(false, 'script error: ' + e.message);
}
finish();
