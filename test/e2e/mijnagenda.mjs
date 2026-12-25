// Browser test of the personal agenda feed (Ik → Mijn agenda → Abonneren,
// DESIGN §7.0.1): Anna is lid of De Wolven and aanhang of Koperkapel. She
// makes one secret .ics link for both bands: De Wolven's rehearsal and optie
// are in it, of Koperkapel only the confirmed gig (no optie, no rehearsal, no
// note), never a proposal; Ik → Mijn agenda shows aanhang the same. The link is shown once; a new link stops the old
// one, and Intrekken gives 404.
// usage: node test/e2e/mijnagenda.mjs <baseURL> <newWolven> <newKoperkapel> <directKoperkapel> <db> <directWolven>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIRECT_K, DB, DIRECT_W] = process.argv.slice(2);
const page = () => newPage(BASE);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS; // optional folder for screenshots
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' });
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
// The calendar app: no session, from outside the browser.
const fetchText = async path => { const r = await fetch(BASE + path); return { status: r.status, type: r.headers.get('content-type') ?? '', t: await r.text() } };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = iso(new Date(Date.now() + 5 * 864e5));
const openDay = async (p, day) => { await p.click(`.pday[data-day="${day}"] .dn`); await p.until(`return !!document.querySelector('#inspB .plpart[data-part=avond]')`) };
const plan = async (p, slug, kind, state, place, note = '') =>
  check((await call(p, 'POST', `/api/b/${slug}/planner/events`, { day: DAY, part: 'avond', kind, state, place, note, start: '20:00' })).status === 201, `setup: ${kind} ${state} at ${place}`);
const openFeed = async A => {
  await A.go('/b/de-wolven/ik/agenda');
  check(await A.until(`return !!document.getElementById('agFeed')`), 'Ik → Mijn agenda shows Abonneren');
  await A.ev(`document.querySelector('#agFeed summary').click()`);
  return A.until(`return document.querySelector('#agFeedB [data-af=new]')?.textContent`);
};

try {
  const K = await page(), A = await page();
  await K.join(NEW_K, 'Karel');
  await A.join(NEW_W, 'Anna');
  await A.go(DIRECT_K.replace(BASE, ''));
  check(await A.until(`return document.getElementById('inbT')?.textContent.includes('Meedoen als')`), 'signed in: joins Koperkapel as herself');
  await A.age16(); await A.click('#inbA .pri');
  check(await A.until(`return location.pathname.startsWith('/b/koperkapel/')`), 'Anna is in Koperkapel too');
  sql(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Anna' AND workspace_id = (SELECT id FROM workspaces WHERE slug = 'koperkapel')`);
  // Karel joins De Wolven as a second lid: a band's only lid is never asked (E95), and Anna's
  // questions are what this test reads.
  await K.go(DIRECT_W.replace(BASE, ''));
  check(await K.until(`return document.getElementById('inbT')?.textContent.includes('Meedoen als')`), 'setup: Karel joins De Wolven');
  await K.age16(); await K.click('#inbA .pri');
  check(await K.until(`return location.pathname.startsWith('/b/de-wolven/')`), 'setup: Karel is a second lid of De Wolven');

  await plan(A, 'de-wolven', 'repetitie', 'bevestigd', 'Oefenhok Noord', 'Wolvennotitie');
  await plan(A, 'de-wolven', 'optreden', 'optie', 'Wolvenoptie');
  await plan(A, 'de-wolven', 'optreden', 'voorstel', 'Wolvenvoorstel');
  await plan(K, 'koperkapel', 'optreden', 'bevestigd', 'Paradiso Zaal', 'Geheime notitie');
  await plan(K, 'koperkapel', 'optreden', 'optie', 'Koperoptie');
  await plan(K, 'koperkapel', 'repetitie', 'bevestigd', 'Koperhok');

  // ---------- make the link ----------
  check(await openFeed(A) === 'Link maken', 'no link yet: Link maken');
  // In the app too, aanhang see only Koperkapel's confirmed gig.
  check(await A.until(`const t=document.querySelector('.agList')?.textContent||'';return t.includes('Paradiso Zaal')&&t.includes('Wolvenoptie')`), 'Ik → Mijn agenda lists both bands');
  check(await A.ev(`const t=document.querySelector('.agList').textContent;return !t.includes('Koperoptie')&&!t.includes('Koperhok')`), 'Ik → Mijn agenda: no optie or rehearsal of the aanhang band');
  check(await A.until(`return document.querySelectorAll('#agOpen a').length===1 && !!document.querySelector('#agOpen a[href^="/b/de-wolven/planner/"]')`),
    'one answer covers three bookings in De Wolven, aanhang never gets asked');
  await A.click('#agFeedB [data-af=new]');
  const url = await A.until(`return document.getElementById('agFeedUrl')?.value`);
  check(/^https?:\/\/[^/]+\/cal\/[\w-]+\.ics$/.test(url || ''), 'the link is shown once', url);
  check(await A.ev(`return document.querySelector('#agFeedB a[href^="webcal://"]')?.getAttribute('href').endsWith(new URL(${JSON.stringify(url)}).pathname)`), 'Openen in agenda-app (webcal)');
  if (SHOTS) {
    for (const [w, h] of [[1440, 1000], [390, 844]]) { await A.size(w, h); await sleep(250); await A.shot(`${SHOTS}/mijnagenda-${w}.png`) }
    await A.size(1440, 1000);
  }
  const path = new URL(url).pathname;
  let r = await fetchText(path);
  check(r.status === 200 && r.type.startsWith('text/calendar'), 'the feed is a calendar', r.status, r.type);
  for (const w of ['Oefenhok Noord', 'Wolvennotitie', 'Wolvenoptie', 'STATUS:TENTATIVE', 'Paradiso Zaal', '· De Wolven', '· Koperkapel'])
    check(r.t.includes(w), `feed has ${w}`);
  for (const w of ['Wolvenvoorstel', 'Koperoptie', 'Koperhok', 'Geheime notitie'])
    check(!r.t.includes(w), `feed leaves out ${w}`);

  // ---------- a reload: the link is not shown again ----------
  check(await openFeed(A) === 'Nieuwe link maken', 'after a reload: an active link, Nieuwe link maken');
  check(await A.ev(`return !document.getElementById('agFeedUrl')&&document.getElementById('agFeedB').textContent.includes('Er is een actieve agenda-link')`), 'the old link is not shown again');
  // A new link (two taps) stops the old one.
  await A.click('#agFeedB [data-af=new]');
  check(await A.until(`return document.querySelector('#agFeedB [data-af=new]')?.textContent==='Oude link stopt. Zeker?'`), 'a new link asks once more');
  await A.click('#agFeedB [data-af=new]');
  const url2 = await A.until(`return document.getElementById('agFeedUrl')?.value`);
  check(url2 && url2 !== url, 'a new link');
  check((await fetchText(path)).status === 404, 'the old link stops');
  const path2 = new URL(url2).pathname;
  check((await fetchText(path2)).status === 200, 'the new link works');

  // ---------- Intrekken ----------
  await A.click('#agFeedB [data-af=revoke]');
  await A.click('#agFeedB [data-af=revoke]');
  check(await A.until(`return document.getElementById('agFeedB').textContent.includes('Er is nog geen agenda-link')`), 'Intrekken: no link');
  check((await fetchText(path2)).status === 404, 'a revoked link gives 404');
  check((await call(A, 'GET', '/api/me/agenda/feed')).j?.on === false, 'state: off');
  // One trip through two bands. Both play on the same evening, so automatic
  // busy hints must not swallow a hand answer, including the same answer.
  // A plain invaller is asked up to her last day (S93, G26 Q4): Anna deps for Koperkapel this season.
  sql(`UPDATE members SET tier = 'invaller', invaller_until = date('now', '+90 days') WHERE display_name = 'Anna' AND workspace_id = (SELECT id FROM workspaces WHERE slug = 'koperkapel')`);
  await A.go('/b/de-wolven/ik/agenda');
  check(await A.until(`return document.querySelectorAll('#agOpen a').length===2`), 'an invaller can answer too');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    check(await A.until(`const rows=[...document.querySelectorAll('#agOpen a')];return rows.length===2 && rows.every(a => {
      const r=a.getBoundingClientRect();return r.height>=44 && r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth && a.scrollWidth<=a.clientWidth+1;
    })`), `${w}: both personal questions are in view and tappable`);
    if (SHOTS) await A.shot(`${SHOTS}/mijnagenda-open-${w}.png`);
  }
  const questions = async () => (await call(A, 'GET', '/api/me/agenda?open='+DAY)).j;
  const [first, second] = await questions();
  const bar = e => `#inspB .plkom[data-ev="${e.id}"][data-part="avond"]`;
  const arrived = e => A.until(`const k=document.querySelector('${bar(e)}');return location.pathname.startsWith('/b/${e.slug}/planner/') && !!k && !k.querySelector('[aria-pressed=true],[data-band-link]') && [...k.querySelectorAll('[data-ans]')].filter(a=>{
    const r=a.getBoundingClientRect();return r.height>=44 && r.bottom<=innerHeight && r.top>=0 && r.left>=0 && r.right<=innerWidth;
  }).length===3`);
  await A.click(`#agOpen a[href^="/b/${first.slug}/planner/"]`);
  check(await arrived(first), 'phone: the exact event opens at Kom je?');
  await A.click(`${bar(first)} [data-ans=kan]`);
  const next = `${bar(first)} .plknext[data-band-link]`;
  check(await A.until(`const a=document.querySelector('${next}');if(!a)return false;const r=a.getBoundingClientRect();return a.textContent.includes('Volgende') && a.textContent.includes('${second.band}') && r.height>=44 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth`), 'Volgende names the other band after saving',
    await A.ev(`const a=document.querySelector('${next}');return [a?.textContent,a?.getBoundingClientRect()]`));
  const remaining = await questions();
  check(remaining.length===1 && remaining[0].id===second.id, 'the first answer has been saved only in its own band');
  await A.size(1440, 900);
  await A.click(next);
  check(await arrived(second), 'desktop: Volgende changes band on the same evening, straight to Kom je?');
  // M42: a tap made while the first answer still saves is queued and saved after it, never swallowed.
  await A.ev(`window.__f??=window.fetch;window.fetch=async(u,o)=>{if(String(u).includes('/planner/availability')&&o?.method==='PUT')await new Promise(r=>setTimeout(r,1500));return window.__f(u,o)}`);
  await A.click(`${bar(second)} [data-ans=kan]`);
  await sleep(250);
  check(await A.ev(`const b=document.querySelector('${bar(second)} [data-ans=niet]');return !!b&&!b.disabled`), 'M42: the answers stay tappable while one saves');
  await A.click(`${bar(second)} [data-ans=niet]`);
  check(await A.until(`return document.querySelector('${bar(second)} [data-ans=niet]')?.getAttribute('aria-pressed')==='true'`, 1200), 'M42: the second tap shows at once');
  const back = `${bar(second)} .plknext[href$="/ik/agenda"]`;
  check(await A.until(`return !!document.querySelector('${back}')`, 8000) && (await questions()).length===0, 'last hand answer clears the personal list');
  await A.ev(`window.fetch=window.__f`);
  const sp = (await call(A, 'GET', `/api/b/${second.slug}/planner?from=${second.day}&to=${second.day}`)).j;
  const anna = sp.members.find(m => m.name === 'Anna')?.id;
  check(sp.availability.find(x => x.member === anna && x.part === 'avond')?.answer === 'niet' && await A.ev(`return document.querySelector('${bar(second)} [data-ans=niet]')?.getAttribute('aria-pressed')==='true'`), 'M42: the queued tap is what was saved and what shows', sp.availability);
  await A.click(back);
  check(await A.until(`return !!document.querySelector('#agWeeks .agWeek') && !document.querySelector('#agOpen a')`), 'the week is still there after both answers');

  // ---------- M27: one personal afwezig for every band and for invalwerk ----------
  // Anna (lid of De Wolven, invaller in Koperkapel) enters her holiday once in Ik → Mijn agenda.
  const AW = [20, 26].map(n => iso(new Date(Date.now() + n * 864e5))), MID = iso(new Date(Date.now() + 22 * 864e5));
  check(await A.until(`return !!document.querySelector('#agAway #agAwayForm') && !!document.getElementById('agAwayEmpty')`), 'M27: Mijn agenda has Afwezig, empty');
  await A.ev(`const f=document.getElementById('agAwayForm');f.from.value=${JSON.stringify(AW[0])};f.from.dispatchEvent(new Event('change'));f.to.value=${JSON.stringify(AW[1])}`);
  await A.click('#agAwayAdd');
  check(await A.until(`return document.querySelectorAll('#agAwayList li').length===1`), 'M27: the period is saved and listed');
  check(await A.ev(`return [...document.querySelectorAll('#agAwayBands input')].map(c=>c.checked+':'+c.parentElement.textContent.trim()).join('|')==='true:De Wolven|true:Koperkapel'`), 'M27: Telt in lists both bands, on');
  const slotOfAnna = async (P, slug) => { const j = (await call(P, 'GET', `/api/b/${slug}/planner?from=${MID}&to=${MID}`)).j; const id = j.members.find(m => m.name === 'Anna')?.id; return j.availability.find(x => x.member === id && x.part === 'avond') };
  const ks = await slotOfAnna(K, 'koperkapel');
  check(ks?.answer === 'niet' && ks.auto && ks.busy?.length === 1 && ks.busy[0].state === 'afwezig' && !ks.busy[0].band && !ks.busy[0].name, 'M27: Koperkapel sees kan niet, only afwezig', ks);
  check((await slotOfAnna(K, 'de-wolven'))?.busy?.[0]?.state === 'afwezig', 'M27: De Wolven too');
  // Karel's day sheet in Koperkapel says afwezig, nothing else about where.
  await K.go(`/b/koperkapel/planner/${MID.slice(0, 7)}`);
  await openDay(K, MID);
  check(await K.until(`const t=document.querySelector('#inspB .plpart[data-part=avond]')?.textContent||'';return !!document.querySelector('#inspB [data-busy-away]') && !t.includes('De Wolven')`), 'M27: the regelaar reads afwezig, not where');
  // Anna's own sheet in Koperkapel: where it comes from, and Telt hier niet.
  await A.go(`/b/koperkapel/planner/${MID.slice(0, 7)}`);
  await openDay(A, MID);
  check(await A.until(`const p=document.querySelector('#inspB .plpart[data-part=avond] [data-away-mine]');return !!p && !!p.querySelector('a[href="/ik/agenda#agAway"]') && !!p.querySelector('[data-away-off]')`), 'M27: her own line links Mijn agenda and offers Telt hier niet');
  if (SHOTS) for (const dark of [false, true]) {
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await K.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await A.size(w, h); await K.size(w, h); await sleep(250);
      await A.ev(`document.querySelector('#inspB [data-away-mine]')?.scrollIntoView({block:'center'})`);
      await K.ev(`document.querySelector('#inspB [data-busy-away]')?.scrollIntoView({block:'center'})`);
      await A.shot(`${SHOTS}/m27-mine-${w}${dark ? '-dark' : ''}.png`); await K.shot(`${SHOTS}/m27-regelaar-${w}${dark ? '-dark' : ''}.png`);
    }
  }
  await A.size(1440, 900);
  await A.click('#inspB [data-away-off]');
  check(await A.until(`return !document.querySelector('#inspB [data-away-mine]')`), 'M27: Telt hier niet takes it off this band');
  check(!(await slotOfAnna(K, 'koperkapel'))?.busy?.some(b => b.state === 'afwezig') && (await slotOfAnna(K, 'de-wolven'))?.busy?.[0]?.state === 'afwezig', 'M27: off in Koperkapel only');
  await A.go('/b/de-wolven/ik/agenda');
  check(await A.until(`return [...document.querySelectorAll('#agAwayBands input')].map(c=>c.checked).join()==='true,false'`), 'M27: Ik shows Koperkapel off');
  if (SHOTS) for (const dark of [false, true]) {
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(250); await A.ev(`document.getElementById('agAway').scrollIntoView({block:'start'})`); await A.shot(`${SHOTS}/m27-ik-${w}${dark ? '-dark' : ''}.png`) }
  }
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await A.size(1440, 900);
  // Back on: switching the box on again counts in Koperkapel.
  await A.click('#agAwayBands input[data-name="Koperkapel"]');
  check(await A.until(`return document.querySelector('#agAwayBands input[data-name="Koperkapel"]')?.checked===true`) && (await slotOfAnna(K, 'koperkapel'))?.busy?.[0]?.state === 'afwezig', 'M27: Telt in Koperkapel again');
  // Weghalen lifts it at once.
  await A.click('#agAwayList [data-away-del]');
  check(await A.until(`return !!document.getElementById('agAwayEmpty')`), 'M27: Weghalen empties the list');
  check(!(await slotOfAnna(K, 'koperkapel')), 'M27: Koperkapel no longer sees afwezig');
  finish();
} catch (e) { finish(e) }
