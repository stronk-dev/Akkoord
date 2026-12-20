// The line-up (K47 step 2, UX §4as): one answer to "who plays?". The band's
// standing line-up in Band → Leden (the former Vereist and Vast together);
// each date follows it until it gets its own copy; "kan niet" opens that
// part; an invaller of the band plays one date; Compleet, the role slots,
// Kom je? and Klaar voor all read the same line-up.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, three] = process.argv.slice(2);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = n => iso(new Date(Date.now() + n * 86400000));
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {ok:r.ok,status:r.status,j:t?JSON.parse(t):null}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/bezetting-${name}.png`) };
const slot = (p, role) => p.ev(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role="${role}"]');return s&&{state:s.dataset.state,open:s.classList.contains('open'),text:s.textContent.replace(/\\s+/g,' ').trim(),find:!!s.querySelector('[data-a=findsub]')}`);
const plan = p => api(p, 'GET', `/api/planner?from=${day(0)}&to=${day(10)}`).then(r => r.j);

try {
  const N = await page(base), B = await page(base), V = await page(base);
  await N.join(one, 'Noor'); await B.join(two, 'Bram'); await V.join(three, 'Vera');
  await api(N, 'PUT', '/api/planner/roles', { roles: ['zang'] });
  await api(B, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  await api(V, 'PUT', '/api/planner/roles', { roles: ['basgitaar'] });
  const vera = (await api(V, 'GET', '/api/me')).j.id;
  check((await api(N, 'PUT', `/api/members/${vera}/tier`, { tier: 'invaller' })).status < 300, 'setup: Vera is an invaller of the band');
  const gig = (await api(N, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Café De Brug' })).j;
  check(gig?.id, 'setup: a gig on Saturday', gig);

  // 1. Band → Leden: the standing line-up, automatic until a lid saves one.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await N.size(w, h);
    await N.go('/band/leden#bezetting');
    check(await N.until(`const b=document.querySelector('#bLineup');return b&&b.textContent.includes('Noor')&&b.textContent.includes('Bram')&&b.textContent.includes('Nog niet ingesteld')`), `Band → Leden: the automatic line-up, every lid on their role (${w})`);
    await N.ev(`document.getElementById('bezetting')?.scrollIntoView({block:'start'})`); await sleep(200);
    await shot(N, `leden-${w}`);
  }
  await N.size(1440, 900);
  await N.click('#bLineup [data-lineup-band]');
  check(await N.until(`return document.querySelectorAll('dialog.lued .luedl li').length===2`), 'Bezetting aanpassen: one row per part');
  await N.click('dialog.lued [data-add]');
  await N.type('dialog.lued .luedl li:last-child .luedr', 'drums');
  await shot(N, 'dialoog-band-1440');
  await N.ev(`document.querySelector('dialog.lued form').requestSubmit()`);
  check(await N.until(`const b=document.querySelector('#bLineup');return !document.querySelector('dialog.lued')&&b&&b.textContent.includes('drums')&&b.textContent.includes('open')&&!b.textContent.includes('Nog niet ingesteld')`), 'saved: drums is a part nobody plays yet');
  let p = await plan(N);
  check(p.lineup_set && p.lineup.length === 3 && p.events.find(e => e.id === gig.id)?.lineup?.length === 3, 'the gig follows the standing line-up', p.lineup);
  await V.go('/band/leden#bezetting');
  check(await V.until(`return document.querySelector('#bLineup')?.textContent.includes('drums')&&!document.querySelector('#bLineup [data-lineup-band]')`), 'an invaller reads the line-up but does not change it');

  // 2. The gig's page reads it: role slots, Mist, and an open part with Invaller zoeken.
  await api(N, 'PUT', '/api/planner/availability', { day: gig.day, part: 'avond', answer: 'kan' });
  await api(B, 'PUT', '/api/planner/availability', { day: gig.day, part: 'avond', answer: 'kan' });
  await N.go(`/afspraak/${gig.id}`);
  check(await N.until(`return !!document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=drums]')`), 'the gig page: one slot per part');
  let s = await slot(N, 'drums');
  check(s?.open && s.find, 'drums: open and dashed, with its own Invaller zoeken', s);
  check((await slot(N, 'bas'))?.state === 'speelt', 'bas: Bram plays', await slot(N, 'bas'));
  check(await N.until(`return document.querySelector('#vAfspraak .plkom .plkc')?.textContent.includes('mist: drums')`), 'Kom je? says what is missing: drums', await N.ev(`return document.querySelector('#vAfspraak .plkom .plkc')?.textContent`));

  // 3. "Kan niet" makes that part open, at once.
  await api(B, 'PUT', '/api/planner/availability', { day: gig.day, part: 'avond', answer: 'niet' });
  check(await N.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.dataset.state==='open'&&s.textContent.includes('kan niet')`, 8000), 'Bram says kan niet: bas is open (live)', await slot(N, 'bas'));

  // 4. This date only: Vera on bass, and no drums (an acoustic set).
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await N.size(w, h);
    await N.go(`/afspraak/${gig.id}`);
    check(await N.until(`const b=document.querySelector('#vAfspraak [data-b=kom] [data-a=lineup]');return !!b&&b.getBoundingClientRect().width>0`), `Bezetting aanpassen on the gig page (${w})`);
    if (w === 390) { await shot(N, `afspraak-eigen-${w}`); continue }
    await N.click('#vAfspraak [data-b=kom] [data-a=lineup]');
    check(await N.until(`return document.querySelectorAll('dialog.lued .luedl li').length===3&&!document.querySelector('dialog.lued [data-reset]')`), 'the dialog holds the standing line-up; no reset yet');
    await N.ev(`const li=[...document.querySelectorAll('dialog.lued .luedl li')];const bas=li.find(l=>l.querySelector('.luedr').value==='bas');const sel=bas.querySelector('.luedm');sel.value='${vera}';sel.dispatchEvent(new Event('change',{bubbles:true}))`);
    await N.ev(`const li=[...document.querySelectorAll('dialog.lued .luedl li')];li.find(l=>l.querySelector('.luedr').value==='drums').querySelector('[data-del]').click()`);
    check(await N.until(`return document.querySelectorAll('dialog.lued .luedl li').length===2&&[...document.querySelectorAll('dialog.lued .luedm')].some(s=>s.value==='${vera}')`), 'drums left out, Vera on bass (the choice survives the redraw)');
    await shot(N, `dialoog-datum-${w}`);
    await N.ev(`document.querySelector('dialog.lued form').requestSubmit()`);
    check(await N.until(`return !document.querySelector('dialog.lued')&&document.querySelector('#vAfspraak [data-b=kom] .plown')?.textContent.includes('Eigen bezetting')&&!document.querySelector('#vAfspraak .plslot[data-role=drums]')`), 'saved for this date: own line-up, no drums');
  }
  await N.size(1440, 900); await N.go(`/afspraak/${gig.id}`);
  s = await N.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.dataset.state==='wacht'&&s.textContent.includes('Vera')&&{text:s.textContent}`);
  check(s, 'bas: Vera, waiting for her answer (the date waits for her)', await slot(N, 'bas'));
  p = await plan(N);
  check(p.lineup.length === 3 && p.events.find(e => e.id === gig.id)?.lineup_own, 'the standing line-up is unchanged; the gig has its own', p.lineup);

  // 5. Vera answers on the same page: the date is Compleet.
  await V.go(`/afspraak/${gig.id}`);
  check(await V.until(`return !!document.querySelector('#vAfspraak .plkom [data-ans=kan]')`), 'Vera: Kom je? on the gig page');
  check(await V.ev(`return !document.querySelector('#vAfspraak [data-a=lineup]')`), 'Vera did not plan the gig: no Bezetting aanpassen');
  await V.click('#vAfspraak .plkom [data-ans=kan]');
  check(await N.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s?.dataset.state==='speelt'&&document.querySelector('#vAfspraak .plkom .plkc')?.textContent.includes('elke partij gespeeld')`, 8000), 'Noor sees Vera play bass and every part played (live)', await N.ev(`return document.querySelector('#vAfspraak .plkom .plkc')?.textContent`));
  await shot(N, 'afspraak-compleet-1440');
  // The Planner's day sheet says the same.
  await N.go(`/planner/${gig.day.slice(0, 7)}`);
  await N.click(`.pday[data-day="${gig.day}"] .dn`);
  check(await N.until(`return document.querySelector('#inspB .plpart[data-part=avond] .plok')?.textContent.includes('Compleet: elke partij wordt gespeeld')`), 'the Planner: Compleet, from the same line-up');
  check(await N.until(`const c=document.querySelector('.pday[data-day="${gig.day}"] .pp[data-part=avond]');return !!c&&c.classList.contains('ok')`), 'the grid cell is green', await N.ev(`return document.querySelector('.pday[data-day="${gig.day}"] .pp[data-part=avond]')?.className`));
  // Klaar voor reads it too.
  await N.go('/band');
  check(await N.until(`return document.querySelector('.brlineup')?.textContent.includes('compleet')`), 'Band → Overzicht, Klaar voor: Bezetting compleet', await N.ev(`return document.querySelector('#bReady')?.textContent`));

  // 6. Back to the standing line-up: drums is missing again.
  await N.go(`/afspraak/${gig.id}`);
  await N.until(`return !!document.querySelector('#vAfspraak [data-a=lineup]')`);
  await N.click('#vAfspraak [data-b=kom] [data-a=lineup]');
  await N.until(`return !!document.querySelector('dialog.lued [data-reset]')`);
  await N.click('dialog.lued [data-reset]');
  check(await N.until(`return !document.querySelector('dialog.lued')&&!!document.querySelector('#vAfspraak .plslot[data-role=drums]')&&!document.querySelector('#vAfspraak .plown')`), 'Terug naar de vaste bezetting: drums is back, own line-up gone');
  check(await N.until(`return document.querySelector('#vAfspraak .plkom .plkc')?.textContent.includes('mist')`), 'and the date is no longer complete');
} catch (e) { console.error(e); check(false, 'threw: ' + e.message) }
finish();
