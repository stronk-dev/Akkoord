// Browser test of the band's own numbers (DESIGN §7.0.5, U29, E17). Journey:
// a lid wants to know who a release reached. The overview tile (on a phone,
// the Bandpagina row) says what is out and public. Bandpagina → Releases
// shows the anonymous follower total and says that listens are not counted
// yet: no play or download count, no weekly bars, no "nieuw" for plays,
// until one real listen counts once per person. A musician from another
// band plays the file and follows (a second follower after the aanhang, who
// follows automatically); nothing about the play reaches the band. An
// invaller and the aanhang see no numbers and get 403 from the endpoint.
// Screenshots at 1440 and 390.
// usage: node test/e2e/cijfers.mjs <baseURL> <invite (new band)> <invite2 (another band)>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const DAY = '2026-12-05';
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;
const fits = `return document.documentElement.scrollWidth<=innerWidth+1`;
const PLAYCOUNT = `/afgespeeld|gedownload|beluisterd|luisterbeurt|deze week|[0-9]+ keer|\\bnieuw\\b/i`;

// invite: as in release.mjs (tiers.mjs): Band → Leden, a link for a tier, the lid lets them in.
async function invite(A, P, tier, name) {
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('input[name=invTier][value=${tier}]')`);
  await A.ev(`document.querySelector('input[name=invTier][value=${tier}]').click()`);
  await A.ev(`document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
  await A.click('[data-b=inv]');
  const link = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.querySelector('a')?.getAttribute('href')`);
  await P.send('Page.bringToFront');
  await P.go(link);
  await P.until(`return !document.querySelector('#inbName').hidden`);
  await P.type('#inbName', name); await P.age16(); await P.click('#inbA .pri');
  const pin = await P.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return [...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`);
  await A.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await P.send('Page.bringToFront');
  await P.until(`return document.getElementById('who')?.textContent.includes(${JSON.stringify(name)})`, 9000);
}

// fromStart: the lid's real taps from / to the numbers; returns the count.
async function fromStart(A, w) {
  await A.send('Page.bringToFront');
  await A.size(w, w === 390 ? 844 : 1000);
  await A.go('/');
  await A.until(`return document.querySelector('nav.rail [data-nav=band]')`, 8000);
  let taps = 0;
  if (await A.ev(`const a=document.querySelector('nav.rail [data-nav=band]');return !!(a&&a.offsetWidth&&a.getClientRects().length)`)) {
    await A.click('nav.rail [data-nav=band]'); taps++;
  } else {
    await A.click('#railMore'); taps++;
    await A.until(`return [...document.querySelectorAll('.pop [role=menuitem],.pop button')].find(b=>/(^|\\s)Band(\\s|$)/.test(b.textContent))`, 4000);
    await A.ev(`[...document.querySelectorAll('.pop [role=menuitem],.pop button')].find(b=>/(^|\\s)Band(\\s|$)/.test(b.textContent)).click()`); taps++;
  }
  const target = w === 390 ? '#bSecs [data-tab=bandpagina]' : '#bRelTile a.tmain';
  check(await A.until(`const a=document.querySelector('${target}');return a?.offsetWidth>0 && /releases/.test(a.innerText) &&
    !${PLAYCOUNT}.test(a.innerText)`, 8000),
    `${w}: the visible overview says what is out, with no play count and no "nieuw" for plays`, await A.ev(`return document.querySelector('${target}')?.innerText`));
  await A.ev(`document.querySelector('${target}').scrollIntoView({block:'center'})`);
  await A.click(target); taps++;
  check(await A.until(`const n=document.getElementById('relNums');return n?.offsetWidth>0&&!document.getElementById('uitgaven').hidden&&location.pathname.endsWith('/band/bandpagina')`, 8000), `${w}: the overview opens Band → Bandpagina with Releases`);
  check(taps <= 3, `${w}: at most 3 taps to the page with the numbers`, taps);
  // On a phone the row leads to the whole page. Use its visible section shortcut.
  if (w === 390) {
    const link = '#bPageTop a[href$="#uitgaven"]';
    check(await A.until(`return document.querySelector('${link}')?.offsetWidth>0 && document.querySelector('${link}').textContent.trim()==='Releases'`), 'the phone offers a visible Releases shortcut');
    await A.click(link); taps++;
  }
  check(await A.until(`const r=document.getElementById('relNums')?.getBoundingClientRect();return r?.top>=0&&r.bottom<=innerHeight`), `${w}: the numbers are on screen on arrival`);
  check(await A.ev(fits), `${w}: no sideways scroll`);
  console.log(`taps from the start page at ${w}: ${taps}`);
  const budget = w === 390 ? 4 : 2;
  check(taps <= budget, `${w}: within ${budget} taps from the start page`, taps);
  if (SHOTS) await A.shot(`${SHOTS}/cijfers-uitgaven-${w}.png`);
  return taps;
}

try {
  const A = await newPage(BASE), X = await newPage(BASE), V = await newPage(BASE), G = await newPage(BASE);
  await A.join(INV1, 'Anna'); await X.join(INV2, 'Xander');
  for (const P of [A, X, V, G]) await P.size(1280, 900);
  await invite(A, V, 'invaller', 'Vera');
  await invite(A, G, 'aanhang', 'Fan');
  check((await V.ev(req('GET', '/api/me'))).j?.tier === 'invaller' && (await G.ev(req('GET', '/api/me'))).j?.tier === 'aanhang', 'an invaller and an aanhang member joined');

  // ----- a published take, released to the scene -----
  await A.send('Page.bringToFront');
  await A.go('/opnames');
  const song = await A.ev(req('POST', '/api/songs', { body: 'Title: Lantaarn\n\n[Couplet]\nAm F C\n' }));
  const src = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    return r`);
  const done = await A.until(`const r=await (await fetch('/api/recordings/${src.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const saved = await A.ev(req('PUT', `/api/recordings/${src.id}`, { name: 'Repetitie', day: DAY, part: 'avond', state: 'draft', duration: done?.duration ?? 12, rev: done?.rev ?? 0, chapters: [{ start: 1, end: 6, title: 'Lantaarn', song: song.j.id }, { start: 6, end: 11, title: 'Lantaarn encore', song: song.j.id }], skips: [] }));
  check((await A.ev(req('POST', `/api/recordings/${src.id}/publish`, { rev: saved.j?.rev ?? 0 }))).status === 200, 'the take is published');
  const takes = await A.until(`const l=(await (await fetch('/api/recordings')).json()).filter(r=>r.take&&r.state!=='uploading');return l.length===2&&l`, 30000);
  const [take, encore] = takes;
  const made = await A.ev(req('POST', '/api/band/releases', { recording: take.id, title: 'Lantaarn (live)', audience: 'scene' }));
  check(made.status === 201, 'released to everyone signed in', made);
  const rel = made.j;
  const quiet = await A.ev(req('POST', '/api/band/releases', { recording: encore.id, title: 'Lantaarn (encore)', audience: 'scene' }));
  check(quiet.status === 201, 'a second release with no plays or downloads', quiet);

  // ----- before anyone listened -----
  await A.go('/band/bandpagina#uitgaven');
  check(await A.until(`return /1 volger\\b/.test(document.getElementById('relFollowers')?.textContent||'')&&!!document.querySelector('#bRelList [data-release="${rel.id}"]')`, 8000),
    'Releases: the aanhang already follows (1 volger)');
  check(await A.ev(`return !document.querySelector('#relWeek,#uitgaven .relplays,#uitgaven .relbars')&&!${PLAYCOUNT}.test(document.getElementById('uitgaven').innerText.replace(/telt Akkoord nog niet[^.]*\\./,''))`),
    'Releases shows no play count, weekly bars or activity marker', await A.ev(`return document.getElementById('uitgaven').innerText`));

  // ----- a musician of another band listens and follows -----
  await X.send('Page.bringToFront');
  await X.go(`/scene/bands/1/r/${rel.id}`);
  const url = await X.until(`return document.querySelector('#relPage ak-preview')?.dataset.url`, 8000);
  check(!!url, 'the listener sees the release with a player');
  const st = await X.ev(`const u=${JSON.stringify(url)};const a=(await fetch(u,{headers:{Range:'bytes=0-15'}})).status,b=(await fetch(u,{headers:{Range:'bytes=0-15'}})).status,c=(await fetch(u,{headers:{Range:'bytes=20-40'}})).status;return [a,b,c]`);
  check(st.every(s => s === 206), 'two starts and a seek are served', st);
  check((await X.ev(req('PUT', '/api/scene/follow/1', { on: true }))).status === 200, 'and follows the band');
  check((await X.ev(req('GET', '/api/band/numbers'))).j?.followers === 0, "the listener's own band numbers say nothing about band 1");

  // ----- the lid's own listening does not count -----
  await A.send('Page.bringToFront');
  await A.ev(`await fetch(${JSON.stringify(url)},{headers:{Range:'bytes=0-15'}});return 1`);
  const nums = (await A.ev(req('GET', '/api/band/numbers'))).j;
  check(JSON.stringify(nums) === '{"followers":2}', 'the numbers are the follower total only (the aanhang and the listener), no plays', nums);
  const ov = (await A.ev(req('GET', '/api/band/overzicht'))).j, mineRel = (await A.ev(req('GET', `/api/releases/${rel.id}`)));
  check(ov?.releases && !('week_plays' in ov.releases) && !/plays/.test(JSON.stringify(mineRel.j)), 'the overview and the release carry no play count', [ov?.releases, mineRel.status]);
  check(!/Xander|Buurband|account|name/i.test(JSON.stringify(nums)), 'the numbers never say who', nums);

  // ----- the journey from the start page, at 1440 and at 390 -----
  for (const w of [1440,390]) {
    await fromStart(A, w);
    check(await A.ev(`return /2 volgers/.test(document.getElementById('relFollowers').textContent)&&!document.getElementById('relWeek')`), `${w}: two followers, no weekly play total`);
    check(await A.ev(`return [${rel.id},${quiet.j.id}].every(id=>{const r=document.querySelector('#bRelList [data-release="'+id+'"]');return r?.offsetWidth>0&&!r.querySelector('.relplays,.relbars,[role=img]')&&!${PLAYCOUNT}.test(r.innerText)})`),
      `${w}: neither release's row shows a play count or chart, listened to or not`);
    check(await A.ev(`return /telt Akkoord nog niet/.test(document.getElementById('relNumsWhy').textContent)&&!/Xander/.test(document.getElementById('uitgaven').textContent)`), `${w}: says listens are not counted yet, nobody named`);
  }
  await A.size(1280, 900);

  // ----- an invaller and the aanhang: no numbers -----
  for (const [P, who] of [[V, 'invaller'], [G, 'aanhang']]) {
    await P.send('Page.bringToFront');
    check((await P.ev(req('GET', '/api/band/numbers'))).status === 403, `the ${who} gets 403 from the numbers`);
  }
  await V.go('/band');
  check(await V.until(`return document.getElementById('bYear')`, 8000) && !(await V.ev(`return !!document.getElementById('bRelTile')`)), 'the invaller has no Releases tile');
  await V.go('/band/bandpagina');
  await sleep(800);
  check(await V.ev(`return document.getElementById('uitgaven')?.hidden!==false&&!document.getElementById('relNums')`), 'nor the numbers on Bandpagina');
  finish();
} catch (e) { finish(e) }
