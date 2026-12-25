// Browser test of the songs of a date (M23; leader 25 Dec, A2 R1-5
// "Programma telt mee"): a rehearsal without a set reads its programme.
//   - Liedjes: a programme song is Instuderen and its status menu says
//     "Vanzelf: op het programma van …"; a song on nothing says so;
//   - the date page: no set, but the programme counts, with Oefenen;
//   - Oefenen opens the programme's songs in order, each with its section,
//     and the line on Oefenen without a date leads to it;
//   - the personal brief lists the programme's songs, never a topic;
//   - screens at 390 and 1440, light and dark.
// usage: node test/e2e/programmatelt.mjs <base> <invite> (screenshots: E2E_SHOTS)
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {ok:r.ok,status:r.status,j,t}`);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/programmatelt-${name}.png`); await dark(p, true); await sleep(300); await p.shot(`${SHOTS}/programmatelt-${name}-dark.png`); await dark(p, false) } };
const song = (title, key) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\n\n[Couplet]\n${key} ${key}\nla la la\n\n[Refrein]\n${key}\nlo lo\n`;

try {
  const A = await page(BASE);
  await A.join(INV, 'Sanne');
  await A.size(1440, 900);
  const ids = {};
  for (const [t, k] of [['Havenlicht', 'G'], ['Lantaarn', 'D'], ['Slotlied', 'C']]) ids[t] = (await api(A, 'POST', '/api/songs', { body: song(t, k) })).j.id;
  const d = new Date(); d.setDate(d.getDate() + 3);
  const ev = (await api(A, 'POST', '/api/planner/events', { day: ymd(d), part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenruimte' })).j;
  check(ev?.id && !ev.setlist, 'seed: a rehearsal without a set', ev);
  const put = await api(A, 'PUT', `/api/agenda/${ev.id}`, { rev: 0, items: [{ id: 'a', topic: 'Merch bespreken' }, { id: 'b', song: ids.Lantaarn, section: 'Refrein' }, { id: 'c', song: ids.Havenlicht }] });
  check(put.ok, 'seed: its programme holds a topic, Lantaarn (Refrein) and Havenlicht', put.status);

  // ---------- Liedjes: the status reads the programme ----------
  await A.go('/liedjes');
  await A.until(`return !!document.querySelector('#sList [data-song-menu="${ids.Lantaarn}"]')`);
  const menuLine = `return document.querySelector('.pop .ctxi .mi-l')?.textContent||''`;
  const closeMenu = () => A.ev(`(document.querySelector('.pop')||document).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return document.querySelector('#sList [data-k="b${ids.Lantaarn}"] .stw')?.dataset.st==='oefenen'`), 'Liedjes: Lantaarn is Instuderen (on the programme of a date to come)');
  await A.click(`#sList [data-song-menu="${ids.Lantaarn}"]`);
  check(/^Vanzelf: op het programma van /.test(await A.until(menuLine)), 'the status menu names the programme as the fact', await A.ev(menuLine));
  await shot(A, 'status-1440');
  await closeMenu(); await sleep(200);
  await A.click(`#sList [data-song-menu="${ids.Slotlied}"]`);
  check(/nog op geen set of programma/.test(await A.until(menuLine)), 'a song on nothing: not on a set or programme', await A.ev(menuLine));
  await closeMenu();

  // ---------- the date page: the programme counts, Oefenen opens it ----------
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go(`/afspraak/${ev.id}`);
    check(await A.until(`return !!document.getElementById('afProg')`, 8000), `date page ${w}: says the programme counts`);
    const t = await A.text('#afProg');
    check(/Geen set: het programma van de repetitie telt, 2 liedjes/.test(t), `date page ${w}: two songs, the topic is none`, t);
    check(await A.ev(`return document.getElementById('afProgPractice')?.getAttribute('href')`) === `/oefenen?voor=programma&event=${ev.id}`, `date page ${w}: Oefenen opens the programme`);
    check(await A.ev(`return document.documentElement.scrollWidth<=innerWidth`), `date page ${w}: nothing scrolls sideways`);
    await A.ev(`document.getElementById('afProg').scrollIntoView({block:'center'})`);
    await shot(A, `afspraak-${w}`);
  }
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    if (w === 390) await A.click('#afProgPractice');
    else await A.go(`/oefenen?voor=programma&event=${ev.id}`);
    check(await A.until(`return !!document.getElementById('prDate')`, 8000), `Oefenen ${w}: the date's view`);
    check(/Programma van de repetitie/.test(await A.text('#prDate .jhead')), `Oefenen ${w}: it says the songs come from the programme`, await A.text('#prDate .jhead'));
    if (await A.ev(`return !!document.getElementById('prDateAll')`)) await A.click('#prDateAll');
    await A.until(`return document.querySelectorAll('#prDate li').length===2`, 8000);
    const rows = await A.ev(`return [...document.querySelectorAll('#prDate li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim())`);
    check(/Lantaarn · Refrein/.test(rows[0]) && /Havenlicht/.test(rows[1]) && !rows.some(r => /Merch|Slotlied/.test(r)), `Oefenen ${w}: the programme in order with its section, no topic`, rows);
    check(/sectie=Refrein/.test(await A.ev(`return document.querySelector('#prDate li a').getAttribute('href')`)), `Oefenen ${w}: the row opens its section`);
    check(await A.ev(`return document.documentElement.scrollWidth<=innerWidth`), `Oefenen ${w}: nothing scrolls sideways`);
    await shot(A, `oefenen-${w}`);
  }
  await A.go('/oefenen');
  check(await A.until(`return (document.getElementById('prNext')?.getAttribute('href')||'').includes('voor=programma')`, 8000), 'Oefenen without a date: the next date line leads to the programme', await A.ev(`return document.getElementById('prNext')?.getAttribute('href')`));

  // ---------- the personal brief ----------
  const brief = await api(A, 'POST', `/api/planner/events/${ev.id}/briefs`, { person: { name: 'Ruben', role: 'gitaar' } });
  check(brief.ok && brief.j?.path, 'a personal link for Ruben', brief.status);
  const page2 = await A.ev(`return await (await fetch(${JSON.stringify(brief.j?.path || '/')}, {credentials:'omit'})).text()`);
  const h = page2.indexOf('Lantaarn'), hv = page2.indexOf('Havenlicht');
  check(h > 0 && hv > h && !/Merch bespreken|Slotlied/.test(page2), 'the brief lists the programme in order, never a topic');
} catch (e) { check(false, String(e?.stack || e)) }
finish();
