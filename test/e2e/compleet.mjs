// Compleet and the member count (K24). The band leader checks on a weekday
// whether the gig at the end of the week is complete. Anna and Pim are
// leden, Vera is an invaller on bass, Fem is aanhang.
// Since the line-up (K47, UX §4as) Compleet means every part is played:
// - nobody asked Vera: her silence keeps nothing open, "Compleet";
// - the band asks her for this gig (a leerlijst for it): the date counts her
//   among those it waits for (2/3, Vera under Nog geen antwoord); bass is
//   still played by Pim, so the part stays Compleet;
// - Pim (bass) cannot and Vera can: Vera plays bass, Compleet;
// - Band's header counts who plays: 2 leden · 1 invaller, as the Leden tile.
// usage: node test/e2e/compleet.mjs <baseURL> <newBand> <direct> <direct> <direct> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, three, four, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', [db, '.timeout 3000', q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});if(!r.ok)throw Error(r.status+' '+await r.text());return r.status===204?null:r.json().catch(()=>null)`);
const date = n => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };

try {
  const a = await page(base), p = await page(base), v = await page(base), f = await page(base);
  await a.join(one, 'Anna'); await p.join(two, 'Pim'); await v.join(three, 'Vera'); await f.join(four, 'Fem');
  sql(`UPDATE members SET tier='invaller' WHERE display_name='Vera'`);
  sql(`UPDATE members SET tier='aanhang' WHERE display_name='Fem'`);
  await call(p, 'PUT', '/api/planner/roles', { roles: ['bas'], usual: ['bas'] });
  await call(v, 'PUT', '/api/planner/roles', { roles: ['bas'], usual: ['bas'] });
  const day = date(3);
  const { id } = await call(a, 'POST', '/api/planner/events', { day, part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Café De Hoek' });
  for (const x of [a, p]) await call(x, 'PUT', '/api/planner/availability', { day, part: 'avond', answer: 'kan' });

  const cell = `.pday[data-day="${day}"] .pp[data-part=avond]`;
  const panel = async () => {
    await a.go('/planner/' + day.slice(0, 7));
    await a.until(`return !!document.querySelector('${cell}')`);
    const green = await a.ev(`return document.querySelector('${cell}').classList.contains('ok')`);
    await a.click(`.pday[data-day="${day}"] .dn`);
    const part = await a.until(`const s=document.querySelector('#inspB .plpart[data-part=avond]');return s&&{text:s.textContent.replace(/\\s+/g,' '),geen:s.querySelector('.plwho dt.a-geen')?.nextElementSibling.textContent??''}`);
    return { green, ...part };
  };

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await a.size(w, h); await sleep(200);
    const s = await panel();
    check(s.green && s.text.includes('Compleet: elke partij wordt gespeeld.') && !s.geen.includes('Vera'),
      `nobody asked the invaller: her silence keeps nothing open, Compleet at ${w}`, s);
  }
  await a.size(1440, 900);

  // The band asks Vera for this gig: now the date waits for her answer.
  sql(`INSERT INTO learn_lists(workspace_id,member_id,event_id,created_at) SELECT workspace_id,id,${id},1 FROM members WHERE display_name='Vera'`);
  let s = await panel();
  check(s.green && s.text.includes('2/3') && s.geen.includes('Vera'), 'asked for this gig: the date waits for the invaller (2/3), bass is still played', s);

  // Pim cannot, Vera can: Pim has a stand-in, the gig is complete again.
  await call(p, 'PUT', '/api/planner/availability', { day, part: 'avond', answer: 'niet' });
  await call(v, 'PUT', '/api/planner/availability', { day, part: 'avond', answer: 'kan' });
  s = await panel();
  check(s.green && s.text.includes('Compleet: elke partij wordt gespeeld.') && s.text.includes('Vera: kan'), 'the invaller who can replaces the lid who cannot: every part played', s);
  if (process.env.E2E_SHOTS) await a.shot(`${process.env.E2E_SHOTS}/compleet-1440.png`);

  // Band's header counts who plays, the same numbers as the Leden tile.
  await a.go('/band');
  const head = await a.until(`return document.getElementById('bCount')?.textContent`);
  check(head === '2 leden · 1 invaller', 'Band header: 2 leden · 1 invaller (aanhang is not counted)', head);
  finish();
} catch (e) { finish(e) }
