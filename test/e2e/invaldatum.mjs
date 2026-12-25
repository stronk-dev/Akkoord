// An invaller for one date (K47 step 3, UX §4as). Bram cannot play the gig;
// on the gig's page Noor invites Vera, someone she knows, for bass on that
// date only: the dialog says what it does (the part in that date's line-up,
// the set as leerlijst, access through the day after); Vera joins with the
// link and finds the gig with "Leren voor dit optreden"; the gig's line-up
// names her on bass, the evening's per-song Bezetting follows (a song
// decision for Bram names Vera that night, not on another date), and the
// next gig still has Bram. "Ik neem over": on another gig Sanne, who also
// plays bass, takes Bram's open part with one tap.
// usage: node test/e2e/invaldatum.mjs <baseURL> <invite Noor> <direct Bram> <direct Sanne>
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, three] = process.argv.slice(2);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) };
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=t?JSON.parse(t):null}catch{};return {ok:r.ok,status:r.status,j}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) { await sleep(250); await p.shot(`${process.env.E2E_SHOTS}/invaldatum-${name}.png`) } };
const slot = (p, role) => p.ev(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role="${role}"]');return s&&{state:s.dataset.state,text:s.textContent.replace(/\\s+/g,' ').trim(),invite:!!s.querySelector('[data-a=invitedate]'),take:!!s.querySelector('[data-a=takeover]')}`);

try {
  const N = await page(base), B = await page(base), S = await page(base), V = await page(base);
  await N.join(one, 'Noor'); await B.join(two, 'Bram'); await S.join(three, 'Sanne');
  await api(N, 'PUT', '/api/planner/roles', { roles: ['zang'] });
  await api(B, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  await api(S, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  const [noor, bram, sanne] = await Promise.all([N, B, S].map(async p => (await api(p, 'GET', '/api/me')).j.id));
  check((await api(N, 'PUT', '/api/planner/lineup', { slots: [{ role: 'zang', member: noor }, { role: 'bas', member: bram }] })).ok, 'setup: the standing line-up is Noor on zang, Bram on bas (Sanne is the reserve)');
  const song = (await api(N, 'POST', '/api/songs', { body: 'Title: Kadelicht\nKey: G\n\n[Couplet]\nG        D\nla la la la la\n' })).j;
  const set = (await api(N, 'POST', '/api/setlists', { name: 'Kade', items: [{ song: song.id }] })).j;
  const gig = (await api(N, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Café De Brug', setlist: set.id })).j;
  const next = (await api(N, 'POST', '/api/planner/events', { day: day(9), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Het Veerhuis', setlist: set.id })).j;
  check(song?.id && set?.id && gig?.id && next?.id, 'setup: a song, a set and two gigs', { song, set, gig, next });
  // A song decision for the band: Bram plays bass in this song, with a cue.
  const root = `/api/songroles/${song.id}`;
  const r0 = (await api(N, 'GET', root)).j;
  check((await api(N, 'PUT', root, { base: r0.base, key: 'role:bas', part: { key: 'role:bas', label: 'bas', instrument: 'bas', cue: 'Slap', state: 'assigned', players: [{ id: bram }] } })).ok, 'setup: Bram plays bass in Kadelicht (a song decision)');
  await api(N, 'PUT', '/api/planner/availability', { day: gig.day, part: 'avond', answer: 'kan' });
  await api(B, 'PUT', '/api/planner/availability', { day: gig.day, part: 'avond', answer: 'niet' });

  // 1. Noor on the bus (390): the gig's bass is open; Iemand uitnodigen.
  await N.size(390, 844);
  await N.go(`/afspraak/${gig.id}`);
  check(await N.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.dataset.state==='open'&&s.querySelector('[data-a=invitedate]')`), 'the gig page: bass is open, with Iemand uitnodigen', await slot(N, 'bas'));
  await N.ev(`document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]').scrollIntoView({block:'center'})`);
  await shot(N, 'open-390');
  await N.click('#vAfspraak [data-b=kom] .plslot[data-role=bas] [data-a=invitedate]');
  const until = day(6);
  const longUntil = await N.ev(`return new Date('${until}T12:00').toLocaleDateString('nl-NL',{weekday:'long',day:'numeric',month:'long'})`);
  const dlg = await N.until(`const d=document.querySelector('#trialInvite');return d&&d.open&&d.textContent.replace(/\\s+/g,' ')`);
  check(dlg && dlg.includes('Invaller voor deze datum') && dlg.includes('bas') && dlg.includes('werklijst') && dlg.includes(longUntil) && dlg.includes('andere datums blijven'), 'the dialog says what it does: that part on that date, the set as leerlijst, access through the day after', dlg);
  await shot(N, 'dialoog-390');
  await N.click('#trialInvite [data-create]');
  const link = await N.until(`return document.querySelector('#trialResult input')?.value`);
  check(link && link.includes('/i/'), 'Link maken: an invite link to send', link);
  await N.ev(`document.querySelector('#trialInvite').close()`);

  // 2. Vera joins with the link; Noor compares the number, Bram (the second lid) agrees.
  await V.go(link.replace(/^https?:\/\/[^/]+/, ''));
  await V.until(`return !document.querySelector('#inbName').hidden`);
  await V.type('#inbName', 'Vera'); await V.age16(); await V.click('#inbA .pri');
  const pin = await V.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await N.size(1440, 900);
  await N.go('/band/leden');
  await N.until(`return [...document.querySelectorAll('#requests .grant')].some(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`);
  await N.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await V.until(`return document.getElementById('who')?.textContent.includes('Vera')`, 9000);
  for (const q of (await api(B, 'GET', '/api/approvals')).j || []) await api(B, 'POST', `/api/approvals/${q.id}`, { approve: true });
  const me = (await api(V, 'GET', '/api/me')).j;
  const vera = me.id;
  const row = ((await api(N, 'GET', '/api/members')).j || []).find(m => m.id === vera);
  check(me.tier === 'invaller' && row?.invaller_until === until, `Vera is an invaller through ${until}, the day after the gig`, { tier: me.tier, row });

  // 3. Vera's moment: the gig's page, with her part and the songs to learn.
  await V.size(390, 844);
  await V.go(`/afspraak/${gig.id}`);
  check(await V.until(`return document.querySelector('#vAfspraak a.pllearn')?.textContent.includes('Leren voor dit optreden · 1 te gaan')`), 'Vera: the gig page says Leren voor dit optreden · 1 te gaan', await V.ev(`return document.querySelector('#vAfspraak [data-b=kom]')?.textContent.replace(/\\s+/g,' ').slice(0,300)`));
  check(await V.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.textContent.includes('Vera (jij)')`), 'Vera: she is on bass in the gig\'s line-up', await slot(V, 'bas'));
  await api(V, 'PUT', '/api/planner/availability', { day: gig.day, part: 'avond', answer: 'kan' });
  check(await V.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.dataset.state==='speelt'`, 8000), 'Vera says kan: bass is played', await slot(V, 'bas'));
  await shot(V, 'vera-390');

  // 4. The line-up and the per-song Bezetting follow the date; the next gig does not change.
  const p = (await api(N, 'GET', `/api/planner?from=${day(0)}&to=${day(12)}`)).j;
  const g1 = p.events.find(e => e.id === gig.id), g2 = p.events.find(e => e.id === next.id);
  check(g1?.lineup_own && g1.lineup.find(s => s.role === 'bas')?.member === vera, 'the gig keeps its own line-up: Vera on bass', g1?.lineup);
  check(!g2?.lineup_own && g2?.lineup.find(s => s.role === 'bas')?.member === bram, 'the next gig still has Bram on bass', g2?.lineup);
  // One set per gig (M18): the next gig links its own copy of the set.
  const bassOf = async ev => ((await api(N, 'GET', `${root}?set=${ev === next.id ? next.setlist : set.id}${ev ? `&event=${ev}` : ''}`)).j?.parts || []).find(x => x.key === 'role:bas');
  const b1 = await bassOf(gig.id), b2 = await bassOf(next.id);
  check(b1?.players?.length === 1 && b1.players[0].id === vera && b1.cue === 'Slap', 'Kadelicht that evening: Vera plays bass, the cue stays', b1);
  check(b2?.players?.[0]?.id === bram, 'Kadelicht on the next gig: Bram', b2);
  await N.go(`/afspraak/${gig.id}`);
  check(await N.until(`return (document.querySelector('#vAfspraak [data-b=kom] .plslots')?.getAttribute('aria-label')||'').includes('elke partij gespeeld')&&document.querySelector('#vAfspraak .plown')`), 'Noor: the gig is complete, with its own line-up', await N.ev(`return document.querySelector('#vAfspraak .plkom .plkc')?.textContent`));
  await shot(N, 'compleet-1440');

  // 5. Ik neem over: on the next gig Bram cannot; Sanne plays bass and takes it.
  await api(B, 'PUT', '/api/planner/availability', { day: next.day, part: 'avond', answer: 'niet' });
  await N.go(`/afspraak/${next.id}`);
  check(await N.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.dataset.state==='open'&&s.querySelector('[data-a=invitedate]')`, 8000), 'Noor: bass is open on the next gig', await slot(N, 'bas'));
  check(!(await slot(N, 'bas'))?.take, 'Noor (zang) is not offered Ik neem over on bass');
  await S.size(1440, 900);
  await S.go(`/afspraak/${next.id}`);
  check(await S.until(`return document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas] [data-a=takeover]')`), 'Sanne: the open bass part offers Ik neem over', await slot(S, 'bas'));
  await shot(S, 'overnemen-1440');
  await S.click('#vAfspraak [data-b=kom] .plslot[data-role=bas] [data-a=takeover]');
  check(await S.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.dataset.state==='speelt'&&s.textContent.includes('Sanne (jij)')`, 8000), 'one tap: Sanne plays bass that night, her answer is Kan', await slot(S, 'bas'));
  // The take-over writes the line-up, then the answer (store.TakeOverPart): read it until it is there, and say what
  // the planner returned when it is not (integ-95 saw no row for Sanne once under 16 lanes).
  let pl = null, av;
  for (const t0 = Date.now(); Date.now() - t0 < 8000; await sleep(300)) {
    pl = await api(S, 'GET', `/api/planner?from=${next.day}&to=${next.day}`);
    av = (pl.j?.availability || []).find(a => a.member === sanne);
    if (av?.answer === 'kan') break;
  }
  check(av?.answer === 'kan', 'Sanne\'s answer for that night is Kan', { av, status: pl?.status, availability: pl?.j?.availability, toast: await S.ev(`return document.getElementById('toast')?.textContent||''`) });
  await N.go(`/afspraak/${next.id}`);
  check(await N.until(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role=bas]');return s&&s.textContent.includes('Sanne')`, 8000), 'Noor sees Sanne on bass for that gig', await slot(N, 'bas'));
  const p2 = (await api(N, 'GET', `/api/planner?from=${day(0)}&to=${day(12)}`)).j;
  check(p2.lineup.find(s => s.role === 'bas')?.member === bram, 'the standing line-up still has Bram', p2.lineup);
  await shot(S, 'overgenomen-1440');
} catch (e) { check(false, 'crashed: ' + (e.stack || e)) }
finish();
