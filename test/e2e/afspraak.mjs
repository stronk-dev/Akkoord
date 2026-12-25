// The afspraak page (K47 step 1, UX §4ar): one page per rehearsal or gig with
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
// The same view in the light and the dark theme (W22's visual review).
const shots = async (p, name) => { if (!process.env.E2E_SHOTS) return; await shot(p, name); await p.ev(`document.documentElement.dataset.theme='dark'`); await sleep(200); await shot(p, name + '-dark'); await p.ev(`delete document.documentElement.dataset.theme`); await sleep(100) };
// The element is on the first screen, outside any menu, and nothing scrolls sideways.
const onScreen = (p, sel) => p.ev(`const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const r=el.getBoundingClientRect(), v=document.getElementById('vAfspraak');
  return r.width>0&&r.top>=0&&r.bottom<=innerHeight&&v.scrollWidth<=v.clientWidth+1`);

// J68: an Agenda view (Komend, Maand, Geweest) is the one scroll owner under the header. It fills that
// space and the column's width (up to 1200px), scrolls when its content is taller, brings its last item
// fully into sight and never scrolls sideways; at 390, 1024 and 1440.
const agendaFits = async (p, view, last, name, mustScroll = true) => {
  for (const [w, h] of [[390, 844], [1024, 768], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    const m = await p.ev(`const v=document.querySelector('${view}'),main=document.querySelector('main'),wrap=v.firstElementChild;
      v.scrollTop=0;
      const vr=v.getBoundingClientRect(),mr=main.getBoundingClientRect(),tall=wrap.scrollHeight>v.clientHeight+1;
      v.scrollTop=v.scrollHeight;await new Promise(r=>setTimeout(r,150));
      const scrolled=v.scrollTop>0,l=[...document.querySelectorAll('${last}')].map(e=>e.getBoundingClientRect()).sort((a,b)=>b.bottom-a.bottom)[0],r=v.getBoundingClientRect();
      const floor=Math.min(r.bottom,innerWidth<=700?document.querySelector('nav.rail').getBoundingClientRect().top:innerHeight);
      const seen=!!l&&l.height>0&&l.top>=r.top-1&&l.bottom<=floor+1;
      v.scrollTop=0;
      return {tall,scrolled,ovY:getComputedStyle(v).overflowY,seen,last:l&&[Math.round(l.top),Math.round(l.bottom),Math.round(floor)],
        fillH:+(vr.height/mr.height).toFixed(2),fillW:+(wrap.getBoundingClientRect().width/Math.min(v.clientWidth,1200)).toFixed(2),
        xo:Math.max(document.documentElement.scrollWidth-innerWidth,v.scrollWidth-v.clientWidth)}`);
    check((mustScroll ? m.tall : true) && (!m.tall || m.scrolled) && /auto|scroll/.test(m.ovY), `${name} ${w}: the view itself scrolls its content`, m);
    check(m.seen, `${name} ${w}: the last item comes fully into sight after scrolling`, m);
    check(m.xo <= 1, `${name} ${w}: nothing scrolls sideways`, m);
    check(m.fillH >= 0.9 && m.fillW >= 0.9, `${name} ${w}: the view fills the space under the header`, m);
  }
};

try {
  const A = await page(base), B = await page(base);
  await A.join(one, 'Anna'); await B.join(two, 'Pim');
  const song = (await api(A, 'POST', '/api/songs', { body: 'Title: Zomerregen\n\n[Refrein]\nAm G\n' })).j.id;
  const set = (await api(A, 'POST', '/api/setlists', { name: 'Zaterdag', items: [{ song }] })).j.id;
  const reh = (await api(A, 'POST', '/api/planner/events', { day: day(3), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenruimte Zuid', setlist: set })).j;
  const gig = (await api(A, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Café De Brug', setlist: set,
    details: { load_in: '17:30', soundcheck: '18:30', doors: '20:00', curfew: '00:30', address: 'Brugstraat 4', contact: 'Kees' } })).j;
  const past = (await api(A, 'POST', '/api/planner/events', { day: day(-2), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenruimte Zuid' })).j;
  check(reh?.id && gig?.id && past?.id, 'setup: a rehearsal, a gig and a past rehearsal', { reh, gig, past });

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await B.size(w, h);
    // The explicit calendar destination must return to the same event at
    // both widths, including the phone's menu and direct-entry back arrow.
    await A.go(`/afspraak/${reh.id}`);
    const toCalendar = w === 390 ? '.pop [role=menuitem]' : '#vAfspraak .afacts a';
    if (w === 390) {
      check(await A.until(`return document.querySelector('#vAfspraak .objback')?.dataset.tip.includes('Agenda')`),
        'the back arrow names Agenda');
      await A.click('#vAfspraak .objmore');
    }
    check(await A.until(`const a=document.querySelector('${toCalendar}');return a?.offsetWidth>0 && a.textContent.includes('In de Agenda')`),
      `${w}: In de Agenda is a visible action`);
    await A.click(toCalendar);
    check(await A.until(`return document.querySelector('#vPlan.active [data-agseg=maand][aria-selected=true]')?.offsetWidth>0 &&
      !!document.querySelector('#inspB [data-afspraak="${reh.id}"]')`), `${w}: Agenda opens this rehearsal on Maand`);
    const workspace = await A.ev("return location.pathname.split('/planner')[0]");
    await A.go(workspace + '/afspraak/987654321');
    const fallback = '#vAfspraak.active a[href$="/planner"]';
    check(await A.until(`return document.querySelector('${fallback}')?.innerText.trim()==='Naar de Agenda'`), `${w}: missing event offers Agenda`);
    await A.click(fallback);
    check(await A.until("return !!document.querySelector('#vPlan.active #plGrid .pday')"), `${w}: missing event returns to the calendar`);
    // The day sheet opens the page. Sessie openen is gone.
    await A.go(`/planner/${reh.day.slice(0, 7)}`);
    await A.click(`.pday[data-day="${reh.day}"] .dn`);
    check(await A.until(`return !!document.querySelector('#inspB [data-afspraak="${reh.id}"]')&&!document.querySelector('#inspB [data-session]')`), `day sheet: Afspraak openen, no Sessie openen (${w})`);
    await A.click(`#inspB [data-afspraak="${reh.id}"]`);
    check(await A.until(`return location.pathname.endsWith('/afspraak/${reh.id}')&&document.getElementById('vAfspraak')?.classList.contains('active')`), `the page opens at /afspraak/{id} (${w})`);
    check(await A.until(`return document.querySelector('#vAfspraak [data-fase=voor]')?.getAttribute('aria-selected')==='true'`), `a coming rehearsal opens on Vóór (${w})`);
    // I09: Kom je? is answered on the day sheet only. The page shows one line that opens it, on the first screen.
    check(await A.until(`const l=document.querySelector('#vAfspraak [data-b=kom] .afkomline[data-ev="${reh.id}"]');return !!l&&/Kom je\?|Jij: /.test(l.textContent)`), `Kom je? as one line on the page (${w})`);
    check(await A.ev(`return !document.querySelector('#vAfspraak [data-ans]')`), `no second set of answer buttons on the page (${w})`);
    check(await onScreen(A, '#vAfspraak .afkomline'), `the Kom je? line without scrolling, nothing sideways (${w})`);
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=agenda] #vReh.active .rAgendaHead')&&!!document.querySelector('#vAfspraak [data-b=needs] .ndBox h3')`), `the programme and Wat we nodig hebben, until now under Opnames (${w})`);
    check(await A.until(`return document.querySelector('#vAfspraak [data-b=set]')?.textContent.includes('Zomerregen')`), `the setlist with its songs (${w})`);
    await shot(A, `repetitie-voor-${w}`);
    if (w === 1440) {
      // The line opens the day sheet over the page (one implementation, one place); the page stays.
      await A.click('#vAfspraak .afkomline');
      check(await A.until(`return !document.getElementById('insp').hidden&&!!document.querySelector('#inspB .plkom[data-ev="${reh.id}"] [data-ans=kan]')&&location.pathname.endsWith('/afspraak/${reh.id}')`), 'the line opens the day sheet over the page');
      check(await A.until(`return !!document.querySelector('#inspB .plrangeday [data-a=range]')`), 'the day sheet offers Meer dagen tegelijk');
      await A.click('#inspB .plkom [data-ans=kan]');
      check(await A.until(`return document.querySelector('#inspB .plkom [data-ans=kan]')?.getAttribute('aria-pressed')==='true'`), 'Kan shows as chosen');
      check(await A.until(`return document.querySelector('#vAfspraak .afkomline')?.dataset.mine==='kan'&&/Jij: kan/.test(document.querySelector('#vAfspraak .afkomline').textContent)`), 'the page\'s line follows: Jij: kan');
      await A.click('#inspX');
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
      // K27 (20 Dec): the night page is only its recordings; an old plan link opens this page.
      await B.go(`/opnames/sessie/n${reh.day}_avond_${reh.id}?deel=plan`);
      check(await B.until(`return location.pathname.endsWith('/afspraak/${reh.id}')&&[...document.querySelectorAll('#vAfspraak #vReh .ritem')].some(r=>r.textContent.includes('Tweede couplet'))`), 'an old session-plan link opens the page with the same agenda');
      // Back on the page after the session: the agenda mounts again.
      await B.go(`/afspraak/${reh.id}`);
      check(await B.until(`return [...document.querySelectorAll('#vAfspraak #vReh .ritem')].some(r=>r.textContent.includes('Tweede couplet'))`), 'B: the agenda on the page');
      await B.go(`/opnames/sessie/n${reh.day}_avond_${reh.id}?deel=plan`);
      check(await B.until(`return location.pathname.endsWith('/afspraak/${reh.id}')&&!!document.querySelector('#vAfspraak #vReh .ritem')`), 'and again: the agenda is there');
    }
    // The phases.
    await A.go(`/afspraak/${reh.id}`);
    await A.until(`return !!document.querySelector('#vAfspraak [data-fase=dag]')`);
    await A.click('#vAfspraak [data-fase=dag]');
    check(await A.until(`return location.search==='?fase=dag'&&!!document.querySelector('#vAfspraak [data-b=agenda] #vReh')&&!!document.querySelector('#vAfspraak [data-b=opnemen] a[href*="microfoon=1"]')`), `De dag: the agenda (Nu bezig) and Opnemen (${w})`);
    // W33: the rehearsal's set on the day, as a gig has it in its Draaiboek: the songs, Openen and Oefenen.
    check(await A.until(`const s=document.querySelector('#vAfspraak [data-b=set]');return !!s&&/Zomerregen/.test(s.textContent)&&!!s.querySelector('a[href*="/setlijsten/${set}"]')&&!!s.querySelector('a[href*="voor=setlist:${set}"]')`, 8000),
      `De dag of a rehearsal: the set block with its songs (${w})`, await A.ev(`return [...document.querySelectorAll('#vAfspraak [data-b]')].map(b=>b.dataset.b)`));
    check(await A.ev(`const s=document.querySelector('#vAfspraak [data-b=set]').getBoundingClientRect(),v=document.getElementById('vAfspraak');return s.width>0&&s.right<=innerWidth+1&&v.scrollWidth<=v.clientWidth+1`), `De dag: the set block fits (${w})`);
    if (process.env.E2E_SHOTS) { await A.ev(`document.querySelector('#vAfspraak [data-b=set]').scrollIntoView({block:'center'})`); await shots(A, `w33-reh-dag-set-${w}`) }
    // integ-90 on W33: at a desk the side column asks Kom je? before the set; the phone keeps the set under the agenda.
    check(await A.until(`const k=document.querySelector('#vAfspraak [data-b=kom]'),s=document.querySelector('#vAfspraak [data-b=set]');if(!k||!s||!k.offsetHeight)return false;const desk=innerWidth>900,above=k.getBoundingClientRect().top<s.getBoundingClientRect().top;return desk?above&&k.parentElement===s.parentElement&&k.parentElement.classList.contains('afside'):!above`, 8000),
      `De dag of a rehearsal: Kom je? ${w > 900 ? 'above' : 'below'} the set (${w})`, await A.ev(`return [...document.querySelectorAll('#vAfspraak .afb')].filter(x=>x.offsetHeight).map(x=>x.dataset.b+':'+Math.round(x.getBoundingClientRect().top)).join()`));
    await A.click('#vAfspraak [data-fase=erna]');
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=takes] .aftakes h3')&&!!document.querySelector('#vAfspraak [data-b=afronden] #rnCheck')&&!document.querySelector('#vAfspraak [data-b=kom]')`), `Erna: takes and Afronden, no Kom je? (${w})`);
    // The evening's thread.
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=overleg] [data-topic]')`), `Overleg on the page (${w})`);

    // A gig: the Draaiboek inline, first on the day.
    await B.go(`/afspraak/${gig.id}`);
    check(await B.until(`return !!document.querySelector('#vAfspraak [data-b=needs] .ndBox h3')&&!document.querySelector('#vAfspraak #afRooms') && !document.querySelector('#vAfspraak .ndBox').textContent.includes('Niet bereikbaar')`),`gig: equipment without rehearsal room bookings (${w})`);
    check(await B.until(`const d=document.querySelector('#vAfspraak [data-b=draaiboek]');return d&&d.textContent.includes('17:30')&&d.textContent.includes('Brugstraat 4')&&!!d.querySelector('[data-g=print]')`), `gig: the Draaiboek inline with times and address (${w})`);
    check(await B.until(`return !!document.querySelector('#vAfspraak .afkomline')`), `gig: the Kom je? line for a member (${w})`);
    // I09: the gig's page is the gig: Klaar voor on top, the plan for this night and the crew as blocks.
    check(await B.until(`const v=document.getElementById('vAfspraak'),k=v.querySelector('[data-b=klaar]');return !!k&&/Klaar voor/.test(k.textContent)&&/Beschikbaar/.test(k.querySelector('.brrows')?.textContent??'')`), `gig: Klaar voor with the answers (${w})`);
    check(await B.until(`const p=document.querySelector('#vAfspraak [data-b=podium]');return !!p&&/Podiumplan voor deze avond/.test(p.textContent)&&!!p.querySelector('a[href$="/band/podiumplan?event=${gig.id}"]')`), `gig: the plan for this night as a block (${w})`);
    check(await B.until(`const c=document.querySelector('#vAfspraak [data-b=crew]');return !!c&&!!c.querySelector('[data-crew-event="${gig.id}"]')`), `gig: Crew with its Taken dialog on the page (${w})`);
    check(await B.ev(`const order=[...document.querySelectorAll('#vAfspraak .afb')].filter(x=>x.offsetHeight).sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top||a.getBoundingClientRect().left-b.getBoundingClientRect().left).map(x=>x.dataset.b);return order[0]==='klaar'`), `gig: Klaar voor is the first block (${w})`,
      await B.ev(`return [...document.querySelectorAll('#vAfspraak .afb')].filter(x=>x.offsetHeight).map(x=>x.dataset.b+':'+Math.round(x.getBoundingClientRect().top)).join()`));
    await shot(B, `optreden-voor-${w}`);
    await B.click('#vAfspraak [data-b=crew] [data-crew-event]');
    check(await B.until(`return !!document.querySelector('dialog[open], .modal:not([hidden])')`), `gig: Klussen opens the crew dialog (${w})`);
    await B.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); await B.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); await B.ev("document.querySelectorAll('dialog[open]').forEach(d=>d.close())");
    check(await B.until(`const strip=document.querySelector('#vAfspraak .afphase + .afcues');
      return strip?.querySelector('svg[role=img]')?.getAttribute('aria-label').includes('Nog 5 dagen') &&
        [...strip.querySelectorAll('button[data-afcue]')].map(b=>b.dataset.afcue).join('')==='ABCDE' &&
        [...strip.querySelectorAll('.afmark')].every(b=>b.offsetWidth>=44&&b.offsetHeight>=44)`),
      `gig: five Draaiboek marks and touch targets under the phases (${w})`);
    await B.click('#vAfspraak [data-afcue=B]');
    check(await B.until(`return document.activeElement?.dataset.cue==='B' && document.activeElement.textContent==='18:30'`), `B lands on soundcheck (${w})`);
    await B.ev(`document.getElementById('vAfspraak').scrollTop=0`);
    for (const theme of ['light','dark']) {
      await B.ev(`document.documentElement.dataset.theme='${theme}'`);
      await shot(B, `repetitieletters-${theme}-${w}`);
    }
    await B.ev(`document.documentElement.dataset.theme='light'`);
    await B.click('#vAfspraak [data-fase=dag]');
    check(await B.until(`return document.querySelector('#vAfspraak [data-b]')?.dataset.b==='draaiboek'||getComputedStyle(document.querySelector('#vAfspraak [data-b=draaiboek]')).order==='0'`), `gig, De dag: the Draaiboek first (${w})`);
    await B.until(`return !!document.querySelector('#vAfspraak [data-b=draaiboek] .gs-time dt')`);
    check(await onScreen(B, '#vAfspraak [data-b=draaiboek] .gs-time dt'), `gig, De dag: the first time on the first screen (${w})`);
    await shot(B, `optreden-dag-${w}`);
    await B.click('#vAfspraak [data-fase=erna]');
    // I09: Gage en kosten on the gig's Erna, a way into Band → Geld.
    check(await B.until(`const g=document.querySelector('#vAfspraak [data-b=geld]');return !!g&&/Gage en kosten/.test(g.textContent)&&!!g.querySelector('#afGeld[href*="/band/geld?gage=${gig.id}"]')`), `gig, Erna: Gage en kosten points into Geld (${w})`);
    await B.click('#vAfspraak [data-afcue=E]');
    check(await B.until(`return document.activeElement?.dataset.cue==='E'&&document.activeElement.textContent==='00:30'`), `Erna opens the curfew after midnight (${w})`);
    await B.click('#vAfspraak .afcues a');
    // One set per gig (M18): the rehearsal holds the set, so the gig links its own copy.
    check(await B.until(`return location.pathname.endsWith('/setlijsten/${gig.setlist}')`), `the score opens the linked set in one tap (${w})`);

    // A past rehearsal opens on Erna, with Afronden.
    await A.go(`/afspraak/${past.id}`);
    check(await A.until(`return document.querySelector('#vAfspraak [data-fase=erna]')?.getAttribute('aria-selected')==='true'&&!!document.querySelector('#vAfspraak #rnCheck:not([hidden])')`), `a past rehearsal opens on Erna with Afronden (${w})`);
    await shot(A, `repetitie-erna-${w}`);
    await B.go(`/afspraak/${past.id}?fase=voor`);
    check(await B.until(`const k=document.querySelector('#vAfspraak .afkomline[data-ev="${past.id}"]');return !!k&&!k.textContent.includes('Kom je?')&&!document.querySelector('#vAfspraak [data-ans]')&&document.querySelector('#vAfspraak .objhead,.afhead')?.textContent.includes('19:30')`),
      `a visitor to an earlier rehearsal sees its details without an empty attendance question (${w})`);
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
  // ----- K27 (20 Dec): a studio day is a third kind, planned like a rehearsal -----
  const studio = (await api(A, 'POST', '/api/planner/events', { day: day(6), part: 'middag', kind: 'studio', state: 'bevestigd', start: '11:00', place: 'Studio Noord', setlist: set })).j;
  check(studio?.kind === 'studio', 'a studio day is an appointment', studio);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go(`/afspraak/${studio.id}`);
    check(await A.until(`const v=document.getElementById('vAfspraak');return v.querySelector('.afkind')?.textContent.includes('Studiodag')&&!!v.querySelector('[data-b=kom] .afkomline')&&!!v.querySelector('[data-b=agenda] .rAgendaHead')&&!!v.querySelector('[data-b=set]')&&!v.querySelector('[data-b=needs]')`), `studio day, Vóór: Kom je?, the programme and the set (${w})`);
    await shot(A, `studio-voor-${w}`);
    await A.click('#vAfspraak [data-fase=erna]');
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=studio] h3')&&document.querySelector('#vAfspraak [data-b=studio]').textContent.includes('Studiodag')`), `studio day, Erna: the studio card (${w})`);
  }
  await A.size(1440, 900);
  await A.go(`/planner/${day(6).slice(0, 7)}`);
  await A.click(`.pday[data-day="${day(6)}"] .dn`);
  check(await A.until(`return !!document.querySelector('#inspB .plev.ev-studio')&&document.querySelector('#inspB').textContent.includes('Studiodag')`), 'the day sheet names the Studiodag');
  await A.click('#inspB [data-a=plan]');
  check(await A.until(`return !!document.querySelector('#plForm [data-kind=studio]')`), 'Plannen offers Studiodag next to Repetitie and Optreden');
  await A.ev(`document.querySelector('#plForm [data-a=cancel]')?.click()`);

  // ----- K27 journey C: Gespeeld without a recording, "Zoals de setlijst" in one tap -----
  const setPast = (await api(A, 'POST', '/api/planner/events', { day: day(-4), part: 'avond', kind: 'repetitie', state: 'bevestigd', place: 'Oefenruimte Zuid', setlist: set })).j;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go(`/afspraak/${setPast.id}?fase=erna`);
    if (w === 390) {
      check(await A.until(`return !!document.querySelector('#vAfspraak #rnPlayed [data-a=asset]')`), 'Afronden offers Zoals de setlijst while nothing is logged (390)');
      await shot(A, 'zoals-setlijst-390');
      await A.click('#vAfspraak #rnPlayed [data-a=asset]');
      check(await A.until(`return document.querySelector('#vAfspraak #rnPlayed a[href$="/liedjes/${song}"]')?.textContent==='Zomerregen'`), 'one tap: the set is logged as played');
      const log = (await api(A, 'GET', `/api/played?event=${setPast.id}`)).j;
      check(log?.[0]?.items?.length === 1 && log[0].items[0].song === song, 'the played log holds the set', log);
    } else check(await A.until(`return !document.querySelector('#vAfspraak #rnPlayed [data-a=asset]')&&!!document.querySelector('#vAfspraak #rnPlayed a')`), 'once logged, Zoals de setlijst is gone (1440)');
  }

  // ----- Bevestigen and Klopt nog in sight (band leader, 20 Dec 2026) -----
  const prop = (await api(A, 'POST', '/api/planner/events', { day: day(8), part: 'avond', kind: 'repetitie', state: 'voorstel', place: 'Zaal West' })).j;
  const opt = (await api(A, 'POST', '/api/planner/events', { day: day(9), part: 'avond', kind: 'repetitie', state: 'optie', place: 'Zaal Oost' })).j;
  check(prop?.state === 'voorstel' && opt?.state === 'optie', 'setup: a voorstel and an optie', { prop, opt });
  // Pim's own answers, to re-confirm.
  await api(B, 'PUT', '/api/planner/availability', { day: reh.day, part: 'avond', answer: 'kan' });
  await api(B, 'PUT', '/api/planner/availability', { day: day(8), part: 'avond', answer: 'misschien' });
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h); await B.size(w, h);
    await A.go('/vandaag');
    await A.click(`nav.rail [data-nav=${w===390 ? 'agenda' : 'planner'}]`);
    check(await A.until(`return location.pathname.endsWith('/agenda')&&!!document.querySelector('#vAgenda .agseg [data-agseg=komend][aria-selected=true]')`), `the rail opens Komend at ${w}`);
    const row = id => `#agList [data-gig="${id}"]`;
    check(await A.until(`return !!document.querySelector('${row(prop.id)} .agconf[data-confirm="${prop.id}"]')&&!!document.querySelector('${row(opt.id)} .agconf[data-confirm="${opt.id}"]')`), `Komend: Bevestigen on each open date, outside any menu (${w})`);
    check(await A.ev(`const b=document.querySelector('${row(prop.id)} .agconf'),r=b.getBoundingClientRect();return r.width>0&&r.height>=40&&r.right<=innerWidth+1&&!b.closest('.pop')`), `Komend: the button is a real target (${w})`);
    check(await A.ev(`const r=document.querySelector('${row(gig.id)}');return r?.querySelector('.agload')?.textContent.includes('Laden 17:30 · Brugstraat 4') && r.querySelector('.agset')?.textContent.includes('van 1 klaar') && r.querySelector('a.agmiss')?.textContent.includes('Mist') && !r.querySelector('.agline')?.textContent.includes('Mist') && !!document.querySelector('#agList .agperiod')`), `gig row: load-in, address, set progress and line-up at ${w}`);
    check(await A.ev(`const s=document.querySelector('#vAgenda ol.deMaat'), n=s?.querySelector('[data-note="${gig.id}"]');
      const weeks=[...(s?.children||[])].filter(x=>x.offsetWidth);
      return weeks.length===${w===390?8:16} && (${w}>390 || s.scrollWidth>s.clientWidth)
        && n?.getAttribute('href')?.endsWith('/afspraak/${gig.id}') && n.getAttribute('aria-label').includes('Mist')
        && n.querySelector('b')?.textContent==='Zaterdag' && n.querySelector('ellipse')?.getAttribute('fill')==='var(--st-missing)'
        && s.querySelector('[data-note="${prop.id}"] ellipse')?.getAttribute('fill')==='none'
        && [...s.querySelectorAll('a')].every(a=>a.hasAttribute('aria-label') && (!a.offsetWidth || a.offsetWidth>=44))`),
      `Komend: weekly bars, named gig, open proposal and separate labelled targets (${w})`);
    await shot(A, `komend-bevestigen-${w}`);
    await A.click(`${row(gig.id)} .agwhen`);
    check(await A.until(`return location.pathname.endsWith('/afspraak/${gig.id}')&&!!document.querySelector('#vAfspraak [data-b=kom] .afkomline')`), `the date opens the appointment at ${w}`);
    await B.go('/agenda');
    check(await B.until(`return !!document.querySelector('#agStill [data-still-all]')&&!!document.querySelector('${row(reh.id)} .agmine')&&!document.querySelector('#agList [data-still]')`), `Komend: Alles klopt nog once, on top; a row says the answer only (I09) (${w})`);
    await shot(B, `komend-kloptnog-${w}`);
  }
  await A.go('/agenda/geweest');
  const previous = `#snRhythm [data-note="${past.id}"]`;
  check(await A.until(`const weeks=[...document.querySelectorAll('#snRhythm .dmWeek')].filter(x=>x.offsetWidth);
    return weeks.length===16 && weeks[12].classList.contains('dmNow') && document.querySelector('${previous}')?.getAttribute('href')?.endsWith('/afspraak/${past.id}?fase=erna')`),
    'Geweest mirrors the bars and links to the past rehearsal');
  await A.click(previous);
  check(await A.until(`return location.pathname.endsWith('/afspraak/${past.id}')&&!!document.querySelector('#vAfspraak.active .afphase')`), 'a note opens the rehearsal');
  await A.go('/agenda');
  check(await A.until(`return !!document.querySelector('.deMaat a.dmRest')`),'a free week opens planning');
  const rest = await A.ev(`return new URL(document.querySelector('.deMaat a.dmRest').href).searchParams.get('dag')`);
  await A.click('.deMaat a.dmRest');
  check(await A.until(`return location.pathname.endsWith('/planner/${rest.slice(0,7)}') && !!document.querySelector('#inspB [data-part=avond] #plForm')`),
    'a rest opens the evening planning form in the right month');
  // One tap confirms; the row then says who did.
  await A.size(390, 844);
  await A.go('/agenda');
  await A.until(`return !!document.querySelector('#agList .agconf[data-confirm="${prop.id}"]')`);
  await A.click(`#agList .agconf[data-confirm="${prop.id}"]`);
  check(await A.until(`const e=(await (await fetch('/api/planner/events/${prop.id}')).json());return e.state==='bevestigd'&&e.state_by==='Anna'`), 'one tap on Komend: the date is confirmed, by Anna');
  check(await A.until(`return document.querySelector('#agList [data-gig="${prop.id}"] .agok')?.textContent.includes('Bevestigd door Anna')`), 'the row says Bevestigd door Anna');
  // Maand on the desk: Nog te bevestigen, one tap each; the day sheet shows Bevestigen for an optie too, on a phone.
  await A.size(1440, 900);
  await A.go(`/planner/${opt.day.slice(0, 7)}`);
  check(await A.until(`return !!document.querySelector('#plConfirm:not([hidden]) [data-confirm-ev="${opt.id}"]')`), 'Maand: Nog te bevestigen with the optie, in sight');
  await shot(A, 'maand-bevestigen-1440');
  await A.size(390, 844);
  await A.go(`/planner/${opt.day.slice(0, 7)}?event=${opt.id}`);
  await A.click(`.pday[data-day="${opt.day}"] .dn`);
  check(await A.until(`const b=document.querySelector('#inspB .plkom .plkconf[data-id="${opt.id}"]');return !!b&&b.getBoundingClientRect().height>=40`), 'phone day sheet: Bevestigen of an optie in the bar, not behind ⋯');
  await A.click(`#inspB .plkom .plkconf[data-id="${opt.id}"]`);
  check(await A.until(`return !!document.querySelector('#inspB .plkom .plkby')&&document.querySelector('#inspB .plkom').textContent.includes('Bevestigd door Anna')`), 'the day sheet then says Bevestigd door Anna');
  // Alles klopt nog re-confirms every answer without telling the band about a change (one place, I09).
  await B.size(390, 844);
  await B.go('/agenda');
  await B.until(`return !!document.querySelector('#agStill [data-still-all]')`);
  const pim = (await api(B, 'GET', '/api/me')).j.id;
  const before = (await api(B, 'GET', `/api/planner?from=${reh.day}&to=${reh.day}`)).j.availability.find(a => a.member === pim && a.day === reh.day);
  await sleep(1100);
  await B.click('#agStill [data-still-all]');
  check(await B.until(`return !!document.querySelector('#agStill')&&document.querySelector('#agStill').textContent.includes('Laatst bevestigd') && (await (await fetch('/api/planner?from=${reh.day}&to=${reh.day}')).json()).my_confirmed>0`), 'Alles klopt nog: every answer confirmed, the line calm');
  check(await B.until(`const a=(await (await fetch('/api/planner?from=${reh.day}&to=${reh.day}')).json()).availability.find(a=>a.member===${pim}&&a.day==='${reh.day}'&&a.answer==='kan');return a&&a.confirmed_at>${before?.confirmed_at ?? 0}`), 'Alles klopt nog: the same answer, confirmed again', before);

  // ----- J68: Komend and Maand fill the screen and scroll (band leader, 20 Dec 2026) -----
  for (let i = 10; i < 34; i++) await api(A, 'POST', '/api/planner/events', { day: day(i), part: 'middag', kind: i % 5 ? 'repetitie' : 'optreden', state: 'bevestigd', place: 'Zaal met een vrij lange naam ' + i, setlist: set });
  await B.size(390, 844);
  await B.go('/agenda');
  await B.until(`return document.querySelectorAll('#agList > li[data-gig]').length>=24&&!!document.querySelector('#agStill')`);
  check(await B.ev(`const s=document.querySelector('#vAgenda .agseg').getBoundingClientRect(),b=document.querySelector('#agStill [data-still-all]').getBoundingClientRect(),t=document.querySelector('#agStill span').getBoundingClientRect();
    return s.left>=0&&s.right<=innerWidth&&s.height>=44&&b.height>=40&&b.right<=innerWidth&&b.bottom<innerHeight&&t.width>100`), 'Komend 390: the tabs and the Alles klopt nog line fit, the line reads beside its tick');
  await agendaFits(B, '#vAgenda', '#agList > li:last-child', 'Komend');
  await B.go('/planner');
  await B.until(`return !!document.querySelector('#plGrid .pday')&&!!document.querySelector('#plLegend').childElementCount`);
  // G24: the list follows the month (under it, or beside it from 1180 px): the lower of the two ends the view.
  await agendaFits(B, '#vPlan', '#plLegend, #plList > :last-child', 'Maand');
  // A tall screen: the weeks take the height, without a gap below the month.
  await B.size(1440, 1400);
  await sleep(250);
  check(await B.ev(`const v=document.getElementById('vPlan'),g=document.getElementById('plGrid').getBoundingClientRect(),l=document.getElementById('plLegend').getBoundingClientRect();
    return v.scrollHeight<=v.clientHeight+1&&l.bottom>=v.getBoundingClientRect().bottom-120&&g.height>v.clientHeight*.6`), 'Maand 1440x1400: the month fills the height');

  const annaId=(await api(A,'GET','/api/me')).j.id;
  await api(A,'PUT','/api/planner/lineup',{slots:[{member:pim,role:'bas'}]});
  await api(B,'PUT','/api/planner/availability',{day:reh.day,part:'avond',answer:'niet'});
  await api(A,'PUT','/api/planner/events/'+reh.id+'/lineup',{slots:[{member:annaId,role:'bas'}]});
  for(const w of [390,1440]){
    await A.size(w,w===390?844:900);
    await A.go('/afspraak/'+reh.id);
    check(await A.until(`return document.querySelector('#vAfspraak .plslot[data-member="${pim}"]')?.innerText.includes('kan niet') && !!document.querySelector('#vAfspraak .plslot[data-member="${annaId}"]')`),'the rehearsal retains the absence next to the replacement at '+w);
  }
  // ----- W22 (A1 2A): the gig page writes what it shows -----
  // R1, the setlist maker and planner: set, run sheet, Herinner and via on the page, without the planner.
  const w22 = (await api(A, 'POST', '/api/planner/events', { day: day(15), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '20:30', place: 'Zaal Noord' })).j;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go(`/afspraak/${w22.id}`);
    check(await A.until(`const b=document.querySelector('#vAfspraak [data-b=set] [data-a=pickset]');return !!b&&b.offsetWidth>0&&/^Setlijst kiezen of maken/.test(b.textContent.trim())&&!document.querySelector('#vAfspraak [data-b=set]').textContent.includes('Koppel er een via')`),
      `W22 ${w}: the set block offers Setlijst kiezen of maken, no pointer to the planner`);
    check(await A.until(`const d=document.querySelector('#vAfspraak [data-b=draaiboek]'),b=d?.querySelector('[data-g=edit]');return !!b&&b.textContent.includes('Tijden invullen')&&!d.textContent.includes('vul het draaiboek in bij het optreden')`),
      `W22 ${w}: the Draaiboek offers Tijden invullen and no dead-end text`);
    check(await A.until(`const b=document.querySelector('#vAfspraak [data-b=kom] .plwait [data-remind="${w22.id}"]');return !!b&&b.offsetWidth>0`), `W22 ${w}: Herinner beside who has not answered, on the page`);
    check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=kom] .plwho [data-for="${pim}"]')`), `W22 ${w}: an open face fills in for the bandmate (via)`);
    check(await A.ev(`const a=document.querySelector('#vAfspraak .objback');return a.getAttribute('href')==='/agenda'&&a.dataset.tip.includes('Agenda')`), `W22 ${w}: opened cold, Back falls back to Komend`);
    await shots(A, `w22-voor-${w}`);
    await A.ev(`document.querySelector('#vAfspraak [data-b=set]').scrollIntoView({block:'start'})`);
    await shots(A, `w22-set-${w}`);
    await A.ev(`document.querySelector('#vAfspraak [data-b=kom]').scrollIntoView({block:'start'})`);
    await shots(A, `w22-kom-${w}`);
  }
  // Setlijst kiezen: two taps, the set block fills in place.
  await A.click('#vAfspraak [data-b=set] [data-a=pickset]');
  await A.until(`return !!document.querySelector('dialog.choose [data-choice="${set}"]:not([data-lead])')`);
  await shots(A, 'w22-pickset-1440');
  await A.click(`dialog.choose [data-choice="${set}"]:not([data-lead])`);
  // The set is held by other dates (M18): the date links its own copy, under the same name.
  check(await A.until(`return document.querySelector('#vAfspraak [data-b=set] h3')?.textContent.includes('Zaterdag')&&(await (await fetch('/api/planner/events/${w22.id}')).json()).setlist>0`), 'W22: a set picked on the page is linked and shown there');
  const w22set = (await api(A, 'GET', `/api/planner/events/${w22.id}`)).j.setlist;
  check(await A.until(`return document.querySelector('#vAfspraak [data-b=set] [data-a=pickset]')?.textContent.includes('Andere setlijst')`), 'W22: with a set, Andere setlijst');
  // Tijden invullen: the planner form's own fields over the page; the block redraws with the times.
  await A.until(`return !!document.querySelector('#vAfspraak [data-b=draaiboek] [data-g=edit]')`);
  await A.click('#vAfspraak [data-b=draaiboek] [data-g=edit]');
  check(await A.until(`const d=document.getElementById('dbEdit');return !!d?.open&&!!d.querySelector('.pldb [name=d_load_in]')&&d.querySelector('[name=d_set_start]').value==='20:30'`), 'W22: Tijden invullen opens the draaiboek fields, set start from the date');
  await A.ev(`const d=document.getElementById('dbEdit');d.querySelector('[name=d_load_in]').value='18:15';d.querySelector('[name=d_address]').value='Noordkade 9'`);
  await shots(A, 'w22-tijden-1440');
  await A.click('#dbEdit [type=submit]');
  check(await A.until(`const d=document.querySelector('#vAfspraak [data-b=draaiboek]');return !document.getElementById('dbEdit')&&d?.textContent.includes('18:15')&&d.textContent.includes('Noordkade 9')&&d.querySelector('[data-g=edit]')?.textContent.includes('Draaiboek aanpassen')`), 'W22: the times are saved and shown on the page');
  check(await A.until(`const e=await (await fetch('/api/planner/events/${w22.id}')).json();return e.details?.load_in==='18:15'&&e.setlist===${w22set}&&e.place==='Zaal Noord'`), 'W22: only the details changed (set and place kept)');
  await A.ev(`document.querySelector('#vAfspraak [data-b=draaiboek]').scrollIntoView({block:'start'})`);
  await shots(A, 'w22-filled-1440');
  // Via: Anna fills in what Pim said in the group chat.
  await A.until(`return !!document.querySelector('#vAfspraak [data-b=kom] .plwho [data-for="${pim}"]')`);
  await A.click(`#vAfspraak [data-b=kom] .plwho [data-for="${pim}"]`);
  await A.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(x=>x.textContent.trim()==='Kan')`);
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitem]')].find(x=>x.textContent.trim()==='Kan').click()`);
  check(await A.until(`return document.querySelector('#vAfspraak [data-b=kom] .plwho')?.textContent.includes('via Anna')`), 'W22: the answer filled in on the page reads via Anna');
  await A.size(390, 844);
  await A.ev(`document.querySelector('#vAfspraak [data-b=kom]').scrollIntoView({block:'start'})`);
  await shots(A, 'w22-via-390');
  await A.size(1440, 900);
  // Herinner (another open date, so somebody still has to answer).
  const w22b = (await api(A, 'POST', '/api/planner/events', { day: day(16), part: 'avond', kind: 'optreden', state: 'bevestigd', place: 'Zaal Zuid' })).j;
  await A.go(`/afspraak/${w22b.id}`);
  await A.until(`return !!document.querySelector('#vAfspraak [data-b=kom] [data-remind="${w22b.id}"]')`);
  await A.click(`#vAfspraak [data-b=kom] [data-remind="${w22b.id}"]`);
  check(await A.until(`const b=document.querySelector('#vAfspraak [data-b=kom] [data-remind="${w22b.id}"]');return b?.hasAttribute('disabled')&&b.textContent.includes('herinnerd')`), 'W22: Herinner on the page sends the reminder');
  // Nieuwe setlijst: made, linked and opened; its back returns to the date.
  await A.until(`return !!document.querySelector('#vAfspraak [data-b=set] [data-a=pickset]')`);
  await A.click('#vAfspraak [data-b=set] [data-a=pickset]');
  await A.until(`return !!document.querySelector('dialog.choose [data-new]')`);
  await A.click('dialog.choose [data-new]');
  check(await A.until(`return [...document.querySelectorAll('dialog.dlg input[name=v]')].some(i=>i.value.includes('Zaal Zuid'))`), 'W22: Nieuwe setlijst is named after the date');
  await A.ev(`[...document.querySelectorAll('dialog.dlg')].find(d=>d.querySelector('input[name=v]')).querySelector('.pri').click()`);
  check(await A.until(`return location.pathname.includes('/setlijsten/')&&location.search.includes('event=${w22b.id}')`), 'W22: the new set opens to add songs');
  check(await A.until(`const e=await (await fetch('/api/planner/events/${w22b.id}')).json();return e.setlist>0&&e.setlist!==${set}`), 'W22: the new set is linked to the date');
  await A.ev(`history.back()`);
  check(await A.until(`return location.pathname.endsWith('/afspraak/${w22b.id}')`), 'W22: back from the set returns to the date');

  // ----- W23 (A1 2B, F7): Komend's gaps are taps to the fix, for whoever may change the date -----
  // R1 scanning Komend: *Nog geen setlijst* opens the gig page's Setlijst kiezen in place; *Mist: bas* opens the
  // gig page with Kom je? on top (Herinner for who has not answered, Invaller zoeken on a part whose player cannot).
  const w23 = (await api(A, 'POST', '/api/planner/events', { day: day(40), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Zaal Oost' })).j;
  const row23 = `#agList [data-gig="${w23.id}"]`;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go('/agenda');
    await A.until(`return !!document.querySelector('${row23}')`);
    await A.ev(`document.querySelector('${row23}').scrollIntoView({block:'center'})`);
    check(await A.until(`const r=document.querySelector('${row23}'),b=r?.querySelector('button.agnoset[data-pickset]'),m=r?.querySelector('a.agmiss');if(!b||!m)return false;const x=b.getBoundingClientRect(),y=m.getBoundingClientRect();
      return /Nog geen setlijst/.test(b.textContent)&&/^Mist: bas/.test(m.textContent.trim())&&x.height>=44&&y.height>=44&&x.right<=innerWidth+1&&y.right<=innerWidth+1&&!r.querySelector('a.agwhen').textContent.includes('Mist:')&&document.documentElement.scrollWidth<=innerWidth+1`),
      `W23 ${w}: Komend's Nog geen setlijst and Mist: bas are 44 px taps outside the row's link`);
    await shots(A, `w23-komend-${w}`);
  }
  check(await A.ev(`return document.querySelector('${row23} a.agmiss').getAttribute('href')==='/afspraak/${w23.id}?mist='`), 'W23: a part that waits for an answer opens the gig with no part to search for');
  // Nog geen setlijst: the set sheet in place; the row then shows the set.
  await A.go('/agenda');
  await A.until(`return !!document.querySelector('${row23} [data-pickset]')`);
  await A.ev(`document.querySelector('${row23}').scrollIntoView({block:'center'})`);
  await A.click(`${row23} [data-pickset]`);
  check(await A.until(`return !!document.querySelector('dialog.choose [data-choice="${set}"]:not([data-lead])')`), 'W23: Nog geen setlijst opens Setlijst kiezen');
  await A.click(`dialog.choose [data-choice="${set}"]:not([data-lead])`);
  check(await A.until(`return !!document.querySelector('${row23} a.agset')&&!document.querySelector('${row23} [data-pickset]')&&(await (await fetch('/api/planner/events/${w23.id}')).json()).setlist>0`), 'W23: the set is linked from Komend and the row shows it');
  check(await A.until(`const e=await (await fetch('/api/planner/events/${w23.id}')).json();return e.place==='Zaal Oost'&&e.start==='21:00'`), 'W23: linking keeps the date as it was');
  // Mist: bas, once the bass player cannot: the gig page with Kom je? on top and Invaller zoeken on bas.
  await api(B, 'PUT', '/api/planner/availability', { day: w23.day, part: 'avond', answer: 'niet' });
  await A.go('/agenda');
  await A.until(`return document.querySelector('${row23} a.agmiss')?.getAttribute('href')==='/afspraak/${w23.id}?mist=bas'`);
  await A.ev(`document.querySelector('${row23}').scrollIntoView({block:'center'})`);
  await A.click(`${row23} a.agmiss`);
  check(await A.until(`const k=document.querySelector('#vAfspraak [data-b=kom]');return location.pathname.endsWith('/afspraak/${w23.id}')&&!!k&&(k.style.order||k.style.getPropertyValue('--o'))==='0'&&!!k.querySelector('.plslot')`), 'W23: Mist: bas opens the gig with Kom je? on top');
  await sleep(400);
  check(await A.ev(`const r=document.querySelector('#vAfspraak [data-b=kom]').getBoundingClientRect();return r.top<innerHeight&&r.bottom>0`), 'W23: and Kom je? is in view');
  await shots(A, 'w23-mist-1440');

  // A missing appointment says so.
  await A.go('/afspraak/999999');
  check(await A.until(`return document.getElementById('vAfspraak').textContent.includes('bestaat niet')`), 'an unknown appointment says it does not exist');
  await sleep(100);
} catch (e) { console.error(e); check(false, 'threw: ' + e.message) }
finish();
