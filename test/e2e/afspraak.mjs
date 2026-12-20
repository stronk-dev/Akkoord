// The afspraak page (K47 step 1, UX §4ak): one page per rehearsal or gig with
// the phases Vóór, De dag and Erna. The Planner's day sheet, Vandaag's next
// appointment and the thread open it; Kom je? on it is the day sheet's own,
// so an answer there is the Planner's answer.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = n => iso(new Date(Date.now() + n * 86400000));
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {ok:r.ok,status:r.status,j:t?JSON.parse(t):null}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/afspraak-${name}.png`) };
// The element is on the first screen, outside any menu, and nothing scrolls sideways.
const onScreen = (p, sel) => p.ev(`const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const r=el.getBoundingClientRect(), v=document.getElementById('vAfspraak');
  return r.width>0&&r.top>=0&&r.bottom<=innerHeight&&v.scrollWidth<=v.clientWidth+1`);

try {
  const A = await page(base), B = await page(base);
  await A.join(one, 'Anna'); await B.join(two, 'Pim');
  const song = (await api(A, 'POST', '/api/songs', { body: 'Title: Zomerregen\n\n[Refrein]\nAm G\n' })).j.id;
  const set = (await api(A, 'POST', '/api/setlists', { name: 'Zaterdag', items: [{ song }] })).j.id;
  const reh = (await api(A, 'POST', '/api/planner/events', { day: day(3), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenruimte Zuid', setlist: set })).j;
  const gig = (await api(A, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Café De Brug', setlist: set,
    details: { load_in: '17:30', soundcheck: '18:30', address: 'Brugstraat 4', contact: 'Kees' } })).j;
  const past = (await api(A, 'POST', '/api/planner/events', { day: day(-2), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenruimte Zuid' })).j;
  check(reh?.id && gig?.id && past?.id, 'setup: a rehearsal, a gig and a past rehearsal', { reh, gig, past });

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await B.size(w, h);
    // The Planner's day sheet opens the page; Sessie openen is gone.
    await A.go(`/planner/${reh.day.slice(0, 7)}`);
    await A.click(`.pday[data-day="${reh.day}"] .dn`);
    check(await A.until(`return !!document.querySelector('#inspB [data-afspraak="${reh.id}"]')&&!document.querySelector('#inspB [data-session]')`), `day sheet: Afspraak openen, no Sessie openen (${w})`);
    await A.click(`#inspB [data-afspraak="${reh.id}"]`);
    check(await A.until(`return location.pathname.endsWith('/afspraak/${reh.id}')&&document.getElementById('vAfspraak')?.classList.contains('active')`), `the page opens at /afspraak/{id} (${w})`);
    check(await A.until(`return document.querySelector('#vAfspraak [data-fase=voor]')?.getAttribute('aria-selected')==='true'`), `a coming rehearsal opens on Vóór (${w})`);
    // Kom je? is the day sheet's bar, on the first screen.
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=kom] .plkom[data-ev="${reh.id}"] [data-ans=kan]')`), `Kom je? on the page (${w})`);
    check(await onScreen(A, '#vAfspraak .plkom [data-ans=kan]'), `Kom je? without scrolling, nothing sideways (${w})`);
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=agenda] #vReh.active .rAgendaHead')&&!!document.querySelector('#vAfspraak [data-b=needs] .ndBox h3')`), `the programme and Wat we nodig hebben, until now under Opnames (${w})`);
    check(await A.until(`return document.querySelector('#vAfspraak [data-b=set]')?.textContent.includes('Zomerregen')`), `the setlist with its songs (${w})`);
    await shot(A, `repetitie-voor-${w}`);
    if (w === 1440) {
      // An answer on the page is the Planner's answer (one implementation).
      await A.click('#vAfspraak .plkom [data-ans=kan]');
      check(await A.until(`return document.querySelector('#vAfspraak .plkom [data-ans=kan]')?.getAttribute('aria-pressed')==='true'`), 'Kan shows as chosen');
      const saved = await A.until(`const r=await (await fetch('/api/planner?from=${reh.day}&to=${reh.day}')).json();return r.availability.some(a=>a.day==='${reh.day}'&&a.part==='avond'&&a.answer==='kan')`);
      check(saved, 'the answer is saved for that day part');
      await A.go(`/planner/${reh.day.slice(0, 7)}`);
      await A.click(`.pday[data-day="${reh.day}"] .dn`);
      check(await A.until(`return !!document.querySelector('#inspB .plpart[data-part=avond] .plmine [data-ans=kan].on, #inspB .plkom [data-ans=kan].on')`), 'the Planner shows the same answer');
      // The rehearsal agenda is the same live document as under Opnames.
      await A.go(`/afspraak/${reh.id}`);
      await A.until(`return !!document.querySelector('#vAfspraak #rTopic')`);
      await A.type('#vAfspraak #rTopic', 'Tweede couplet');
      await A.ev(`document.getElementById('rTopicF').requestSubmit()`);
      check(await A.until(`const a=await (await fetch('/api/agenda/${reh.id}')).json();return a.items.some(i=>i.topic==='Tweede couplet')`), 'a topic added on the page is on the rehearsal agenda');
      await B.go(`/opnames/sessie/n${reh.day}_avond_${reh.id}?deel=plan`);
      check(await B.until(`return [...document.querySelectorAll('#vRec #vReh .ritem')].some(r=>r.textContent.includes('Tweede couplet'))`), 'the session plan under Opnames shows the same agenda');
      check(await B.until(`return !!document.querySelector('#rnSession a[href$="/afspraak/${reh.id}"]')`), 'the session plan links to the appointment page');
      // Back on the page after the session: the agenda mounts again.
      await B.go(`/afspraak/${reh.id}`);
      check(await B.until(`return [...document.querySelectorAll('#vAfspraak #vReh .ritem')].some(r=>r.textContent.includes('Tweede couplet'))`), 'B: the agenda on the page');
      await B.go(`/opnames/sessie/n${reh.day}_avond_${reh.id}?deel=plan`);
      check(await B.until(`return !!document.querySelector('#vRec #vReh .ritem')`), 'and back under Opnames the agenda is there again');
    }
    // The phases.
    await A.go(`/afspraak/${reh.id}`);
    await A.until(`return !!document.querySelector('#vAfspraak [data-fase=dag]')`);
    await A.click('#vAfspraak [data-fase=dag]');
    check(await A.until(`return location.search==='?fase=dag'&&!!document.querySelector('#vAfspraak [data-b=agenda] #vReh')&&!!document.querySelector('#vAfspraak [data-b=opnemen] a[href*="microfoon=1"]')`), `De dag: the agenda (Nu bezig) and Opnemen (${w})`);
    await A.click('#vAfspraak [data-fase=erna]');
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=takes] .aftakes h3')&&!!document.querySelector('#vAfspraak [data-b=afronden] #rnCheck')&&!document.querySelector('#vAfspraak [data-b=kom]')`), `Erna: takes and Afronden, no Kom je? (${w})`);
    // The evening's thread.
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=overleg] [data-topic]')`), `Overleg on the page (${w})`);

    // A gig: the Draaiboek inline, first on the day.
    await B.go(`/afspraak/${gig.id}`);
    check(await B.until(`const d=document.querySelector('#vAfspraak [data-b=draaiboek]');return d&&d.textContent.includes('17:30')&&d.textContent.includes('Brugstraat 4')&&!!d.querySelector('[data-g=print]')`), `gig: the Draaiboek inline with times and address (${w})`);
    check(await B.until(`return !!document.querySelector('#vAfspraak .plkom [data-ans=kan]')`), `gig: Kom je? for a member (${w})`);
    await B.click('#vAfspraak [data-fase=dag]');
    check(await B.until(`return document.querySelector('#vAfspraak [data-b]')?.dataset.b==='draaiboek'||getComputedStyle(document.querySelector('#vAfspraak [data-b=draaiboek]')).order==='0'`), `gig, De dag: the Draaiboek first (${w})`);
    await B.until(`return !!document.querySelector('#vAfspraak [data-b=draaiboek] .gs-time dt')`);
    check(await onScreen(B, '#vAfspraak [data-b=draaiboek] .gs-time dt'), `gig, De dag: the first time on the first screen (${w})`);
    await shot(B, `optreden-dag-${w}`);

    // A past rehearsal opens on Erna, with Afronden.
    await A.go(`/afspraak/${past.id}`);
    check(await A.until(`return document.querySelector('#vAfspraak [data-fase=erna]')?.getAttribute('aria-selected')==='true'&&!!document.querySelector('#vAfspraak #rnCheck:not([hidden])')`), `a past rehearsal opens on Erna with Afronden (${w})`);
    await shot(A, `repetitie-erna-${w}`);
  }

  // Vandaag: the next appointment opens its page; no separate Repetitie voorbereiden.
  await A.size(1440, 900);
  await A.go('/vandaag');
  check(await A.until(`return !!document.querySelector('#tStraks a[href$="/afspraak/${reh.id}"]')`), 'Vandaag: Straks opens the page of the next appointment');
  check(await A.ev(`return !document.getElementById('tStraks')?.textContent.includes('Repetitie voorbereiden')`), 'Vandaag: no separate Repetitie voorbereiden');
  // A thread about the evening links back to it.
  await A.go(`/afspraak/${reh.id}`);
  await A.until(`return !!document.querySelector('#vAfspraak [data-b=overleg] [data-topic]')`);
  await A.click('#vAfspraak [data-b=overleg] [data-topic]');
  check(await A.until(`return !!document.querySelector('#inspB .tknew')`), 'Nieuw onderwerp opens tied to the date');
  // A missing appointment says so.
  await A.go('/afspraak/999999');
  check(await A.until(`return document.getElementById('vAfspraak').textContent.includes('bestaat niet')`), 'an unknown appointment says it does not exist');
  await sleep(100);
} catch (e) { console.error(e); check(false, 'threw: ' + e.message) }
finish();
