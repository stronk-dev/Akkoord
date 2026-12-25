// Every band library is kept by default. Exercise a band with event
// material, one without any setlists, and a separate aanhang account.
// usage: node test/e2e/offlinenext.mjs <baseURL> <invite>   (SHOTS=dir for screenshots)
import { page as newPage, sleep, check, finish, browserSend, sessionSend } from './cdp.mjs';
import { uploadRound } from './listenshots.mjs';
const [BASE, INV] = process.argv.slice(2);
const SHOTS = process.env.SHOTS;
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}})()`;
const pad = n => String(n).padStart(2, '0');
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };
// Band-relative paths in this member's offline bucket.
const CACHED = `const ks=(await caches.keys()).filter(k=>k.startsWith('akkoord-data-member-'));
  return (await Promise.all(ks.map(async k=>(await (await caches.open(k)).keys()).map(q=>{const u=new URL(q.url);return u.pathname.replace(RegExp('^/api/b/[a-z0-9-]+/'),'/api/')+u.search})))).flat()`;

/** Poll the cached paths until f(paths) holds. */
const cachedUntil = async (A, f, ms = 10000) => { const end = Date.now() + ms; let p = []; while (Date.now() < end) { p = await A.ev(CACHED); if (f(p)) return true; await sleep(250) } return false };

try {
  let A = await newPage(BASE);
  await A.join(INV, 'Olga');
  await A.size(1440, 900);
  const mk = async body => (await A.ev(req('POST', '/api/songs', { body }))).j.id;
  const s1 = await mk('Title: Eerste stap\nKey: C\nDuur: 3:10\nLink: https://youtu.be/0123456789A\n\n[Couplet]\n> Toetsen: orgel\nC       G\nla la lente\n');
  const s2 = await mk('Title: Tweede ronde\nKey: Am\n\n[Refrein]\nAm      F\nhey ho zomer\n');
  const s3 = await mk('Title: Oude meuk\n\n[Couplet]\nD\nna na herfst\n');
  const s4 = await mk('Title: Los liedje\n\n[Couplet]\nE\nwinter tralala\n');
  // W99 (A2 BC-7): my own sound for the band's keys cue and the remarks on the sheet go along offline.
  await A.ev(req('PUT', '/api/planner/roles', { roles: ['toetsen'] }));
  check((await A.ev(req('PUT', `/api/songs/${s1}/mysound`, { cue: 'orgel', patch: 'A12 Hammond' }))).j?.patch === 'A12 Hammond', 'setup: my own sound beside the band\'s "orgel"');
  const rev1 = (await A.ev(req('GET', `/api/songs/${s1}`))).j.rev;
  const mark = (await A.ev(req('POST', `/api/songs/${s1}/comments`, { text: 'lang aanhouden', anchor: { kind: 'text', rev: rev1, row: 8, col: 6, row2: 8, col2: 11 } }))).j;
  const settled = (await A.ev(req('POST', `/api/songs/${s1}/comments`, { text: 'al geregeld', anchor: { kind: 'text', rev: rev1, row: 7, col: 0, row2: 7, col2: 1 } }))).j;
  check(!!mark?.id && !!settled?.id && (await A.ev(req('POST', `/api/comments/${settled.id}/done`, { done: true }))).status < 300, 'setup: an open remark on "lente" and one marked Klaar', [mark, settled]);
  const timingPath='/api/songs/'+s1+'/alignments';
  const {source,signature,song_rev,rev}=(await A.ev(req('GET',timingPath))).j.items[0];
  check((await A.ev(req('PUT',timingPath,{source,signature,song_rev,rev,blocks:[{seq:0,start:4}]}))).status===200,'setup: confirm source timing');
  const songPath = '/api/songs/'+s2;
  const bandSong = (await A.ev(req('GET',songPath))).j;
  const fork = (await A.ev(req('POST',songPath+'/versions',{name:'Akoestisch',base:bandSong.rev}))).j;
  const pin = (await A.ev(req('GET','/api/songs/'+fork.id))).j;
  check((await A.ev(req('PUT','/api/songs/'+fork.id,{base:pin.rev,body:pin.body.replace('zomer','avondzon')}))).status===200,'setup: distinct ending for the pinned chart');
  const round = await uploadRound(A, 'Inspelen');
  const range = `const r=await fetch('/api/recordings/${round.id}/audio',{cache:'no-store',headers:{Range:'bytes=0-4'}});return r.ok&&(await r.arrayBuffer()).byteLength>0`;
  check(await A.ev(range), 'setup: the player can read the private recording online');
  const GIG = day(5), REP = day(2), PAST = day(-3);
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Café de Zon', date: GIG, place: 'Utrecht', items: [{ song: s1, bpm: 107 }, { break: true, note: '15 min' }, { song: s2, version: fork.id }] }))).j;
  const old = (await A.ev(req('POST', '/api/setlists', { name: 'Vorige week', date: PAST, items: [{ song: s3 }] }))).j;
  const gig = (await A.ev(req('POST', '/api/planner/events', { day: GIG, part: 'avond', kind: 'optreden', start: '21:00', place: 'Café de Zon', setlist: set.id, details: { load_in: '18:00', address: 'Markt 1, Utrecht' } }))).j;
  const rep = (await A.ev(req('POST', '/api/planner/events', { day: REP, part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenhok', setlist: set.id }))).j;
  await A.ev(req('POST', '/api/planner/events', { day: PAST, part: 'avond', kind: 'optreden', place: 'Vorige zaal', setlist: old.id }));
  check(!!gig?.id && !!rep?.id, 'setup: a gig with a setlist, a rehearsal and a past gig', [gig, rep]);

  const other = (await A.ev(req('POST','/api/bands',{name:'Losse liedjes'}))).j;
  const elsewhere = '/api/b/'+other.slug;
  const loose = [];
  for (const word of ['eik','iep']) {
    const song = (await A.ev(req('POST',elsewhere+'/songs',{body:`Title: De ${word}\n\n[Couplet]\nD\nboom ${word}\n`}))).j;
    loose.push([song.id, word]);
  }
  await A.ev(req('POST',elsewhere+'/sheets',{name:'Bosgrepen',chords:[{n:'C',f:[-1,3,2,0,1,0],g:[0,3,2,0,1,0],b:1}]}));
  await A.ev(req('POST',elsewhere+'/planner/events',{day:REP,part:'avond',kind:'repetitie',place:'Bosrand'}));
  const me = (await A.ev(req('GET','/api/me'))).j;
  const home = '/b/'+me.workspace.slug;
  // No setting: the next gig's setlist says it is ready.
  await A.go(`/setlijsten/${set.id}`);
  check(await A.until(`return !!navigator.serviceWorker.controller`, 8000), 'service worker controls the page');
  check(await A.until(`return document.querySelector('#lMain [data-off="set:${set.id}"]')?.dataset.st==='klaar'`, 20000), 'setlist: Klaar voor offline without any setting',
    await A.ev(`return document.querySelector('#lMain [data-off]')?.outerHTML`));
  check(await A.ev(`return document.querySelector('#lMain [data-off="set:${set.id}"]').textContent.includes('Klaar voor offline')`), 'setlist: the badge reads Klaar voor offline');
  check(await A.ev(`return document.querySelector('#lList [data-off="set:${set.id}"]')?.dataset.st==='klaar' && document.querySelector('#lList [data-off="set:${old.id}"]')?.dataset.st==='klaar'`), 'setlist list: every set is kept, including past performances');
  let paths = await A.ev(CACHED);
  check([`/api/songs/${s1}`, `/api/songs/${s2}`, `/api/setlists/${set.id}`, `/api/songs/${s1}/myview`, `/api/agenda/${rep.id}`, '/api/sheets'].every(p => paths.includes(p)) && paths.some(p => p.startsWith('/api/planner?from=')),
    'cache: the set, its songs, my view, the rehearsal agenda, grips and the planner month', paths);
  check(await cachedUntil(A, p => p.includes('/api/mysounds') && p.includes(`/api/songs/${s1}/comments`)), 'cache: my own sounds and the song\'s remarks', await A.ev(CACHED));
  const keptLayer = await A.ev(`for(const k of (await caches.keys()).filter(k=>k.startsWith('akkoord-data-member-'))){const c=await caches.open(k);for(const q of await c.keys())if(new URL(q.url).pathname.endsWith('/songs/${s1}/comments'))return (await c.match(q)).json()}return null`);
  check(keptLayer?.items?.length === 1 && keptLayer.items[0].id === mark.id && keptLayer.items[0].state === 'open' && !!keptLayer.items[0].place, 'cache: only the open, placed remark is kept, not the settled one', keptLayer);
  check(paths.includes(`/api/songs/${s3}`) && paths.includes(`/api/setlists/${old.id}`) && !paths.some(p => /recordings|tracks|audio|convs|notices/.test(p)), 'cache: past material, never audio or talk', paths);
  check(await A.ev(`const k=Object.keys(localStorage).filter(k=>k.startsWith('akkoord.offline.warm.')&&k.endsWith('.next'));return k.length>=1&&k.every(x=>!/lente|zomer|Utrecht|Markt/.test(localStorage.getItem(x)))`), 'device note: ids and days only, no lyrics or places');
  if (SHOTS) { await sleep(300); await A.shot(`${SHOTS}/offline-setlist-1440.png`) }

  // The planner event carries the badge too.
  await A.go(`/planner/${GIG.slice(0, 7)}?dag=${GIG}`);
  check(await A.until(`return document.querySelector('.plev [data-off="ev:${gig.id}"]')?.dataset.st==='klaar'`, 10000), 'planner: the gig says Klaar voor offline',
    await A.ev(`return document.querySelector('.plev')?.outerHTML?.slice(0,400)`));
  if (SHOTS) { await sleep(300); await A.shot(`${SHOTS}/offline-planner-1440.png`) }
  await A.go('/ik/instellingen');
  check(await A.until(`return document.getElementById('ikOff')?.textContent.includes('Offline in deze band: 4 liedjes, 3 setlijsten')`, 8000), 'Ik: the summary names what is kept', await A.ev(`return document.getElementById('ikOff')?.textContent`));
  check(await A.ev(`return document.querySelector('[data-ik=autoOn]').classList.contains('on')&&!document.querySelector('[data-ik=offlineOff]')`), 'Ik: one device switch on by default');
  if (SHOTS) { await A.ev(`document.querySelector('.ikoff').scrollIntoView({block:'center'})`); await sleep(300); await A.shot(`${SHOTS}/offline-settings-1440.png`) }

  check(await A.until(`const t=document.getElementById('ikOff').textContent;return t.includes(' MB')&&/Blijft bewaard|kan dit opruimen/.test(t)`), 'Ik: device estimate and storage persistence');
  check(await cachedUntil(A,p=>loose.every(([id])=>p.includes('/api/songs/'+id))), 'second membership without setlists cached before visiting');
  check(await A.ev(`return (await caches.keys()).filter(k=>k.startsWith('akkoord-data-member-')).length===2`),'separate buckets');
  // No repeat downloads of unchanged song bodies after a successful refresh.
  await A.ev(`window.reads=[];const f=window.fetch;window.fetch=(url,...args)=>{if(/^[/]api[/]b[/].+[/]songs[/][0-9]+$/.test(url))window.reads.push(url);return f(url,...args)}`);
  await A.click('[data-ik=offline]');
  check(await A.until(`return !document.querySelector('[data-ik=offline]').disabled && window.reads.length===0`), 'revision check skips all unchanged text', await A.ev('return window.reads'));
  const looseSong = (await A.ev(req('GET',`/api/songs/${s4}`))).j;
  await A.ev(req('PUT',`/api/songs/${s4}`,{base:looseSong.rev,body:looseSong.body+'nieuw'}));
  await A.click('[data-ik=offline]');
  check(await A.until(`return !document.querySelector('[data-ik=offline]').disabled && window.reads.length===1&&window.reads[0].endsWith('/songs/${s4}')`), 'only the changed song is fetched again', await A.ev('return window.reads'));

  // Phone width.
  await A.size(390, 844);
  await A.go(`/setlijsten/${set.id}`);
  await A.until(`return document.querySelector('#lMain [data-off="set:${set.id}"]')?.dataset.st==='klaar'`, 10000);
  if (SHOTS) { await sleep(300); await A.shot(`${SHOTS}/offline-setlist-390.png`) }
  await A.go(`/planner/${GIG.slice(0, 7)}?dag=${GIG}`);
  await A.until(`return document.querySelector('.plev [data-off="ev:${gig.id}"]')?.dataset.st==='klaar'`, 10000);
  if (SHOTS) { await A.ev(`document.querySelector('.plev [data-off]').scrollIntoView({block:'center'})`); await sleep(300); await A.shot(`${SHOTS}/offline-planner-390.png`) }
  await A.go('/ik/instellingen');
  if (SHOTS) { await A.until(`return document.getElementById('ikOff')?.textContent.includes('Klaar')`, 8000); await A.ev(`document.querySelector('.ikoff').scrollIntoView({block:'start'})`); await sleep(300); await A.shot(`${SHOTS}/offline-settings-390.png`) }
  await A.size(1440, 900);

  // Network off for the page and its service worker.
  const swSessions = new Map(); // targetId → session: emulation stays per session
  const net = async (off, latency = 0) => {
    const cond = { offline: off, latency, downloadThroughput: -1, uploadThroughput: -1 };
    await A.send('Network.enable'); await A.send('Network.emulateNetworkConditions', cond);
    const { targetInfos } = await browserSend('Target.getTargets');
    for (const t of targetInfos.filter(t => t.type === 'service_worker' && t.url.startsWith(BASE))) {
      if (!swSessions.has(t.targetId)) swSessions.set(t.targetId, (await browserSend('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId);
      const sessionId = swSessions.get(t.targetId);
      await sessionSend(sessionId, 'Network.enable'); await sessionSend(sessionId, 'Network.emulateNetworkConditions', cond);
    }
  };
  await net(true);
  const cachedTiming=await A.ev(`const r=await fetch('/api${home}${timingPath.slice(4)}',{headers:{'X-Akkoord-Owner':'${me.workspace.id}.${me.id}'}});
    return r.headers.has('X-Akkoord-Offline')&&(await r.json()).items`);
  check(cachedTiming?.length===1 && cachedTiming[0].blocks[0]?.start===4 && cachedTiming[0].writable===false && !cachedTiming[0].proposal,'offline: confirmed read-only timing without proposals',cachedTiming);
  check(!(await A.ev(`try{await fetch('/healthz',{cache:'no-store'});return true}catch{return false}`)), 'offline: the network is off');
  // Start with a new document and an empty JS heap, retaining only this browser profile.
  const previous = A;
  A = await previous.newTab();
  await previous.closeTab();
  await A.size(390,844);
  await net(true);
  await A.go(`/setlijsten/${set.id}`);
  check(await A.ev(`try{${range}}catch{return false}`)===false,'offline: keeping the set does not keep a private recording');
  check(await A.until(`return document.querySelectorAll('#lItems li:not(.lset)').length===3&&document.getElementById('lItems').textContent.includes('Tweede ronde')`, 10000), 'offline: the next gig\'s setlist opens', await A.ev(`return document.getElementById('lMain')?.textContent.slice(0,200)`));
  check(await A.until(`return !document.getElementById('net').hidden`), 'offline: the Offline pill shows');
  check(await A.until(`return document.querySelector('#lMain [data-off="set:${set.id}"]')?.textContent.includes('Offline beschikbaar')`, 8000), 'offline: the badge says Offline beschikbaar',
    await A.ev(`return document.querySelector('#lMain [data-off]')?.outerHTML`));
  await A.size(1440,900);
  if (SHOTS) { await sleep(300); await A.shot(`${SHOTS}/offline-setlist-offline-1440.png`) }
  await A.click('[data-a=playall]');
  check(await A.until("return stage.textContent.includes('107 bpm')"), 'offline Podium uses the packaged set tempo');
  check(await A.until(`return !document.getElementById('stage').hidden&&document.getElementById('stage').textContent.includes('lente')`, 8000), 'offline: Podium plays the first song');
  check(await A.until(`return document.getElementById('stageSkip').getAttribute('aria-label').includes('Volgende: Tweede ronde')`), 'offline: Podium knows the next song', await A.ev(`return document.getElementById('stageQ').textContent`));
  await A.click('#stageX');
  await A.click('#lItems [data-i="2"] [data-a=play]');
  check(await A.until(`return !document.getElementById('stage').hidden&&document.getElementById('stage').textContent.includes('avondzon')`, 8000), 'offline: Podium opens the exact pinned version of the second song');
  await A.click('#stageX');
  await A.go(`/liedjes/${s1}`);
  check(await A.until(`return document.getElementById('src').value.includes('lente')`, 8000), 'offline: a kept song opens on its own');
  // Cold start on stage: my own sound and the remark mark are still on the sheet.
  await A.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  await A.go(`/liedjes/${s1}`);
  check(await A.until(`return document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patch')?.textContent==='A12 Hammond'`, 10000), 'offline: my own sound stands beside "orgel"',
    await A.ev(`return document.querySelector('#pages .ak-cue')?.outerHTML`));
  check(await A.until(`return !!document.querySelector('#pages .ak-rmk [data-remark="${mark.id}"]')&&!document.querySelector('#pages .ak-rmk [data-remark="${settled.id}"]')`, 10000), 'offline: the open remark is drawn on the sheet',
    await A.ev(`return document.querySelectorAll('#pages .ak-rmk [data-remark]').length`));
  await A.go(`/planner/${GIG.slice(0, 7)}?dag=${GIG}`);
  check(await A.until(`return !!document.querySelector('.plev [data-off="ev:${gig.id}"]')&&document.querySelector('.plev').textContent.includes('Café de Zon')`, 10000), 'offline: the planner shows the gig with its badge');
  const path = '/b/'+other.slug;
  for (const [id,word] of loose) {
    await A.go(path+'/liedjes/'+id);
    check(await A.until(`return document.getElementById('src').value.includes('boom ${word}')`), 'offline: unplanned song '+word);
  }
  await A.go(path+'/grepen');
  check(await A.until(`return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent.includes('Bosgrepen'))`), 'offline: grip collection in a band with no setlist', await A.setNames());
  await A.go(path+'/planner/'+REP.slice(0,7)+'?dag='+REP);
  check(await A.until(`return document.querySelector('.plev')?.textContent.includes('Bosrand')`), 'offline: unlinked rehearsal in second band');
  await A.go(home+'/liedjes/'+s4);
  check(await A.until(`return document.getElementById('src').value.includes('nieuw')`),'offline: changed song recovered in first band');

  // A song that did not make it (evicted by the browser, say): the badge says so, with the reason.
  await A.go(`/setlijsten/${set.id}`);
  await A.ev(`for(const k of (await caches.keys()).filter(k=>k.startsWith('akkoord-data-member-'))){const c=await caches.open(k);for(const q of await c.keys())if(new URL(q.url).pathname.endsWith('/songs/${s2}'))await c.delete(q)}`);
  await A.go(`/setlijsten/${set.id}`);
  check(await A.until(`const b=document.querySelector('#lMain [data-off="set:${set.id}"]');return b?.dataset.st==='deels'&&b.textContent.includes('Niet alles offline')&&b.textContent.includes('1 liedje nog niet bewaard')`, 10000), 'offline: a missing song gives Niet alles offline with the reason',
    await A.ev(`return document.querySelector('#lMain [data-off]')?.textContent`));
  check(await A.ev(`return document.querySelector('#lList [data-off="set:${set.id}"]')?.dataset.st==='deels'`), 'offline: the list marks it too');
  if (SHOTS) { await sleep(300); await A.shot(`${SHOTS}/offline-partial-1440.png`); await A.size(390, 844); await sleep(400); await A.shot(`${SHOTS}/offline-partial-390.png`); await A.size(1440, 900) }
  // Back online, slowly: Bezig… while it fills in, then ready again.
  await net(false, 1500);
  await A.ev(`dispatchEvent(new Event('online'))`);
  check(await A.until(`return document.querySelector('#lMain [data-off="set:${set.id}"]')?.dataset.st==='bezig'`, 8000), 'back online: Bezig… while it is kept again');
  if (SHOTS) await A.shot(`${SHOTS}/offline-busy-1440.png`);
  check(await A.until(`return document.querySelector('#lMain [data-off="set:${set.id}"]')?.dataset.st==='klaar'`, 30000), 'back online: Klaar voor offline again');
  await net(false);

  // The switch: off wipes this band's copies, on brings them back.
  await A.go('/ik/instellingen');
  await A.click('[data-ik=autoOff]');
  check(await cachedUntil(A, p => !p.some(x => x.startsWith('/api/songs/'))), 'switch off: the copies are wiped', await A.ev(CACHED));
  check(await A.until(`return document.getElementById('ikOff')?.textContent.includes('Uit op dit apparaat')`), 'switch off: Ik says so');
  await A.go(`/setlijsten/${set.id}`);
  await sleep(4000);
  check(await A.ev(`return !document.querySelector('#lMain [data-off]')?.dataset.st`), 'switch off: no badge');
  await A.go('/ik/instellingen');
  await A.click('[data-ik=autoOn]');
  check(await A.until(`return document.getElementById('ikOff')?.textContent.includes('Klaar voor offline')`, 15000), 'switch on: kept again', await A.ev(`return [document.getElementById('ikOff')?.textContent, document.getElementById('who').textContent, localStorage.getItem('akkoord.offline.auto'), location.pathname, navigator.onLine, (await fetch('/api/me')).status]`));
  check(await cachedUntil(A, p => p.includes(`/api/songs/${s2}`)), 'switch on: the songs are back in the cache');

  const G = await newPage(BASE);
  await G.go('/liedjes');
  const inv = (await A.ev(req('POST','/api/invites',{tier:'aanhang'}))).j;
  const pending = (await G.ev(req('POST','/api/join',{token:inv.token,name:'Gast',age16:true}))).j;
  const requests = (await A.ev(req('GET','/api/requests'))).j;
  await A.ev(req('POST','/api/requests/'+requests.find(r=>r.name==='Gast').id,{approve:true}));
  await G.ev(req('POST','/api/claim',pending));
  await G.go(home+'/agenda');
  check((await G.ev(req('GET','/api/me'))).j.tier==='aanhang','guest signed in as aanhang');
  await G.ev(`dispatchEvent(new Event('online'))`);
  await sleep(650);
  check(!(await G.ev(CACHED)).length && (await G.ev(req('GET','/api/offline?from='+REP))).status===403, 'aanhang has no offline band data or index access');

  // Sign-out clears it.
  await A.go('/ik/account');
  await A.until(`return !!document.querySelector('[data-b=out]')`);
  await A.click('[data-b=out]');
  check(await A.until(`return document.getElementById('who').textContent.includes('Niet aangemeld')`), 'sign-out');
  check(await A.until(`return !(await caches.keys()).some(k=>k.startsWith('akkoord-data'))||!(await Promise.all((await caches.keys()).filter(k=>k.startsWith('akkoord-data')).map(async k=>(await (await caches.open(k)).keys()).length))).some(n=>n)`, 8000), 'sign-out: no band data left in the browser caches');
  check(await A.ev(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.offline.warm'))`), 'sign-out: the device note is gone');
} catch (e) { check(false, 'exception ' + (e.stack || e).toString().split('\n')[0]) }
finish();
