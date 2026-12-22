// Compleet and the member count (K24). The band leader checks on a weekday
// whether the gig at the end of the week is complete. Anna and Pim are
// leden, Vera is an invaller on bass, Fem is aanhang.
// Since the line-up (K47, UX §4as) Compleet means every part is played:
// - nobody asked Vera: her silence keeps nothing open, "Compleet";
// - the band asks her for this gig (a leerlijst for it): the date counts her
//   among those it waits for (2/3, Vera under Nog geen antwoord); bass is
//   still played by Pim, so the part stays Compleet;
// - Anna fills in Vera's "kan" from the group chat (E12): the date stops
//   waiting for her, marked "via Anna"; aanhang and an invaller may not;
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

  // E12 (UX §4ay): Anna read Vera's "ik kan" in the group chat and fills it in for her on the day
  // sheet: the name under Nog geen antwoord, then Kan. The date no longer waits for Vera; she shows
  // "via Anna". Refused: aanhang, and an invaller answering for someone else.
  const ids = Object.fromEntries((await call(a, 'GET', `/api/planner?from=${day}&to=${day}`)).members.map(m => [m.name, m.id]));
  const status = (x, body) => x.ev(`return (await fetch('/api/planner/availability',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body))}})).status`);
  check(await status(f, { day, part: 'avond', answer: 'kan', for: ids.Vera }) === 403, 'aanhang cannot fill in a bandmate\'s answer');
  check(await status(v, { day, part: 'avond', answer: 'kan', for: ids.Pim }) === 403, 'an invaller cannot fill in someone else\'s answer');
  await a.size(390, 844); await sleep(200);
  s = await panel();
  const face = `#inspB .plpart[data-part=avond] .plwho [data-for="${ids.Vera}"]`;
  const target = await a.until(`const b=document.querySelector('${face}');if(!b)return false;const r=b.getBoundingClientRect();return {h:Math.round(r.height),w:Math.round(r.width),label:b.getAttribute('aria-label'),hint:document.querySelector('#inspB .plpart[data-part=avond] .plforhint')?.textContent??''}`);
  check(target && target.h >= 44 && target.w >= 44 && target.label === 'Invullen voor Vera' && target.hint.includes('groepsapp'), 'phone: Vera under Nog geen antwoord is a 44 px target, Invullen voor Vera, with one line why', target);
  check(!(await a.ev(`return !!document.querySelector('#inspB .plpart[data-part=avond] .plwho [data-for="${ids.Pim}"]')`)), 'phone: Pim answered himself, his name is not a target');
  check(await a.ev(`return !!document.querySelector('#inspB .plpart[data-part=middag] [data-for="${ids.Pim}"]')`), 'phone: on an afternoon without an appointment Pim (no answer there) can be filled in too (G23: a round of open dates)', await a.ev(`return document.querySelector('#inspB .plpart[data-part=middag] .plwho')?.outerHTML.slice(0,400)`));
  await a.click(face);
  const sheet = await a.until(`const m=document.querySelector('.pop.ctx');return m&&{head:m.textContent.includes('Wat zei Vera?'),items:[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())}`);
  check(sheet && sheet.head && sheet.items.join('|') === 'Kan|Misschien|Kan niet', 'phone: Wat zei Vera? Kan, Misschien, Kan niet', sheet);
  await a.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.trim()==='Kan').click()`);
  s = await panel();
  const via = await a.ev(`const dd=document.querySelector('#inspB .plpart[data-part=avond] .plwho dt.a-kan')?.nextElementSibling;return [...(dd?.querySelectorAll('.pname')??[])].find(x=>x.textContent.includes('Vera'))?.textContent.replace(/\\s+/g,' ').trim()??''`);
  check(s.green && s.text.includes('3/3') && !s.geen.includes('Vera') && via.includes('via Anna'), 'phone: Vera counts as kan (3/3), marked via Anna; the date waits for nobody', { via, geen: s.geen });
  // The trail, as Pim reads it on the same day (Anna's own act is not news to her).
  await p.go('/planner/' + day.slice(0, 7));
  await p.click(`.pday[data-day="${day}"] .dn`);
  const trail = await p.until(`return document.querySelector('#inspB .plpart[data-part=avond] .plrec')?.textContent`);
  check(trail?.includes('Vera: kan (via Anna)'), 'the trail names who answered for her', trail);
  // Vera hears it in her bell only (no push): Anna, kan, the day; nobody else does.
  const fills = async x => (await call(x, 'GET', '/api/notices')).filter(n => n.kind === 'invullen');
  const vn = await fills(v);
  check(vn.length === 1 && vn[0].by === 'Anna' && vn[0].what === 'kan' && vn[0].day === day && !vn[0].alert, 'Vera gets one bell notice "Anna vulde voor je in: kan", never a push', vn);
  check((await fills(a)).length === 0 && (await fills(p)).length === 0, 'only Vera hears of it');
  if (process.env.E2E_SHOTS) await a.shot(`${process.env.E2E_SHOTS}/compleet-via-390.png`);
  await a.size(1440, 900); await sleep(200);
  s = await panel();
  check(await a.ev(`return !!document.querySelector('#inspB .plwho [data-for="${ids.Vera}"] .plvia')`), '1440: via Anna on the day panel, and Anna may still correct it');
  if (process.env.E2E_SHOTS) await a.shot(`${process.env.E2E_SHOTS}/compleet-via-1440.png`);

  // Pim cannot, Vera can: Pim has a stand-in, the gig is complete again.
  await call(p, 'PUT', '/api/planner/availability', { day, part: 'avond', answer: 'niet' });
  await call(v, 'PUT', '/api/planner/availability', { day, part: 'avond', answer: 'kan' });
  s = await panel();
  check(s.green && s.text.includes('Compleet: elke partij wordt gespeeld.') && s.text.includes('Vera: kan'), 'the invaller who can replaces the lid who cannot: every part played', s);
  check((await fills(v)).length === 0, 'her own answer ends the bell notice');
  if (process.env.E2E_SHOTS) await a.shot(`${process.env.E2E_SHOTS}/compleet-1440.png`);

  // Band's header counts who plays, the same numbers as the Leden tile.
  await a.go('/band');
  const head = await a.until(`return document.getElementById('bCount')?.textContent`);
  check(head === '2 leden · 1 invaller', 'Band header: 2 leden · 1 invaller (aanhang is not counted)', head);
  finish();
} catch (e) { finish(e) }
