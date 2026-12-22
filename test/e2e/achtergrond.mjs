// Browser test: the app asks only what the tier may read (UX §4i; the
// server's gates in internal/server/tiers.go). A page's own background calls
// (the band list for presence, the songs behind Opnames, the waveform levels,
// the free cost on Wie betaalde wat, the card's Prikbord) must not end in a
// 4xx for anyone who opens it the normal way:
//   - Sanne (lid), Noor (lid and server admin), Vera (invaller), Joris
//     (aanhang, with one take shared for aanhang), Femke (a former member),
//     Puck (in no band, a musician invited by a lid) and Daan (in no band,
//     with a crew seat of the band) and Wim (joined, waiting for a second
//     lid's OK: tier wacht);
//   - on Vandaag, Opnames (the list, a recording, a session and a song),
//     every Ik page and Overleg, at 1440 and 390; Wim also through an old
//     link to a song (no /b/: which band has it?);
//   - the server has no ffmpeg (-ffmpeg none), so recordings carry no server
//     waveform levels: "no levels" is an answer, not an error.
// usage: node test/e2e/achtergrond.mjs <baseURL> <newDemo> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';
const [BASE, NEW_DEMO, BIN, DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const admin = (...a) => execFileSync(BIN, ['admin', ...a, '-data', DB], { encoding: 'utf8' }).trim();
const direct = () => execFileSync(BIN, ['invite', '-direct', '-workspace-id', '1', '-base-url', BASE, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const must = async (p, method, path, body) => { const r = await call(p, method, path, body); if (r.status >= 300) throw Error(`${method} ${path} ${r.status} ${JSON.stringify(r.j)}`); return r.j };
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const memberId = name => sql(`SELECT id FROM members WHERE display_name='${name}' AND workspace_id=1`);
const accountOf = name => sql(`SELECT account_id FROM members WHERE display_name='${name}' LIMIT 1`);
// Every 4xx answer to the page's own fetches, kept across page loads in this tab.
const SPY = `(()=>{if(window.__bg)return;window.__bg=1;const f=window.fetch;window.fetch=async(...a)=>{const r=await f(...a);try{const u=new URL(String(a[0]&&a[0].url||a[0]),location.href);
  if(u.pathname.includes('/api/')&&r.status>=400&&r.status<500){const l=JSON.parse(sessionStorage.getItem('e2e4xx')||'[]');
  l.push(((a[1]&&a[1].method)||(a[0]&&a[0].method)||'GET')+' '+u.pathname.replace(/^\\/api\\/b\\/[^/]+/,'/api')+u.search+' '+r.status+' on '+location.pathname.replace(/^\\/b\\/[^/]+/,''));sessionStorage.setItem('e2e4xx',JSON.stringify(l))}}catch{}return r}})()`;
const bare = async p => { await p.send('Page.navigate', { url: BASE + '/healthz' }); await sleep(300) };
async function person(name, link) {
  const p = await newPage(BASE);
  if (link) {
    await bare(p);
    await must(p, 'POST', '/api/join', { token: new URL(link, BASE).pathname.replace(/^\/i\//, ''), name, age16: true });
  }
  return p;
}

try {
  admin('set', '-pow-bits', '8');
  const S = await newPage(BASE);
  const demo = await seedDemo(S, BASE, NEW_DEMO, BIN, DB, { keep: true });
  const N = demo.pages.Noor;
  for (const n of ['Jules', 'Finn']) await demo.pages[n].closeTab();
  // The tiers: Vera invaller, Joris aanhang, Femke leaves (oud-lid).
  const P = { Sanne: S, Noor: N };
  for (const n of ['Vera', 'Joris', 'Femke', 'Wim']) P[n] = await person(n, direct());
  sql(`UPDATE members SET tier='wacht' WHERE display_name='Wim' AND workspace_id=1`); // waits for a second lid (UX J8)
  await must(S, 'PUT', `/api/members/${memberId('Vera')}/tier`, { tier: 'invaller' });
  await must(S, 'PUT', `/api/members/${memberId('Joris')}/tier`, { tier: 'aanhang' });
  const dep = await must(P.Femke, 'POST', '/api/departures', {});
  await must(S, 'POST', `/api/departures/${dep.id}/finish`, { afscheid: true });
  // Puck and Daan: musicians without a band, invited by Sanne; Daan holds a crew seat of the band.
  for (const n of ['Puck', 'Daan']) {
    const inv = await must(S, 'POST', '/api/me/uitnodigingen', { note: 'voor ' + n });
    P[n] = await newPage(BASE);
    await bare(P[n]);
    await must(P[n], 'POST', '/api/join', { token: inv.token || inv.path.replace(/^\/i\//, ''), name: n, instruments: ['gitaar'], region: 'utrecht', age16: true });
  }
  {
    const { token, seat } = await must(S, 'POST', '/api/crew/seats', { action: 'invite', role: 'sound' });
    await must(P.Daan, 'POST', '/api/me/crew', { action: 'join', token, name: 'Daan' });
    const s = (await must(S, 'GET', '/api/crew/seats')).seats.find(x => x.id === seat.id);
    await must(S, 'POST', '/api/crew/seats', { action: 'accept', id: s.id, rev: s.rev });
  }
  admin('grant', '-account', accountOf('Noor'));
  // One take of Zomerregen for aanhang (Opnames → a take Joris may hear).
  const take = ((await call(S, 'GET', '/api/recordings')).j ?? []).find(r => r.take && r.song === demo.ids.zomerregen);
  check(!!take, 'fixture: a take of Zomerregen');
  await must(S, 'PUT', `/api/recordings/${take.id}/aanhang`, { on: true });
  // Everyone established: no newcomer probation or welcome in the way.
  sql(`UPDATE accounts SET probation_off=unixepoch(), created_at=created_at-30*86400`);
  sql(`UPDATE members SET planner_seen_at=coalesce(planner_seen_at, created_at*1000), created_at=created_at-30*86400`);
  const tiers = Object.fromEntries(await Promise.all(Object.entries(P).map(async ([n, p]) => [n, (await call(p, 'GET', '/api/me')).j?.tier])));
  check(tiers.Sanne === 'lid' && tiers.Noor === 'lid' && tiers.Vera === 'invaller' && tiers.Joris === 'aanhang' && tiers.Femke === 'oud-lid' && tiers.Puck === 'geen' && tiers.Daan === 'geen' && tiers.Wim === 'wacht', 'fixture: lid, admin, invaller, aanhang, oud-lid, two in no band and one waiting', tiers);
  check((await call(N, 'GET', '/api/admin/badge')).status === 200, 'fixture: Noor runs the server');
  check(!(await call(S, 'GET', `/api/recordings/${demo.recording}`)).j?.peak_rate, 'fixture: no server waveform levels without ffmpeg');

  const IK = ['/ik', '/ik/profiel', '/ik/instellingen', '/ik/account', '/ik/agenda', '/ik/privacy', '/ik/muzikantkaart', '/ik/uitnodigen', '/ik/wiebetaaldwat', '/ik/opnames'];
  const band = ['/vandaag', '/opnames', `/opnames/${demo.recording}`, `/opnames/sessie/${demo.night}`, `/opnames/liedje/${demo.song}`, ...IK, '/overleg'];
  const pages = {
    Sanne: band, Noor: band, Vera: band,
    Joris: ['/vandaag', '/opnames', `/opnames/${take.id}`, `/opnames/liedje/${demo.song}`, ...IK, '/overleg'],
    Wim: ['/vandaag', ...IK, '/overleg', `/liedjes/${demo.song}`],
    Femke: ['/vandaag', ...IK, '/overleg'], Puck: ['/vandaag', ...IK, '/overleg'], Daan: ['/vandaag', ...IK, '/overleg'],
  };
  const role = { Sanne: 'lid', Noor: 'admin', Vera: 'invaller', Joris: 'aanhang', Femke: 'oud-lid', Puck: 'geen', Daan: 'geen (crew)', Wim: 'wacht' };
  for (const [n, list] of Object.entries(pages)) {
    const p = P[n];
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
    await p.send('Page.bringToFront');
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await p.size(w, h);
      for (const path of list) {
        await p.go(path);
        await sleep(1500); // the page's own background calls (badges, presence, waveform levels)
      }
    }
    const got = await p.ev(`const l=JSON.parse(sessionStorage.getItem('e2e4xx')||'[]');sessionStorage.removeItem('e2e4xx');return l`);
    // One line per call (the summary keeps only the start of a line): the call, then the pages that asked it.
    const by = {};
    for (const g of got) { const [c, at] = g.split(' on '); (by[c] ??= new Set()).add(at) }
    check(!got.length, `${role[n]} (${n}): Vandaag, Opnames, Ik and Overleg ask nothing that ends in a 4xx`, Object.keys(by));
    for (const [c, at] of Object.entries(by)) console.log(`  ${n}: ${c} on ${[...at].join(', ')}`);
  }
} catch (e) { finish(e); process.exit() }
finish();
