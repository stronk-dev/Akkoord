// Browser test of offline use: the service worker serves the app and the band's
// songs with the server down, and an edit made offline is sent once it is back.
// A grip picked offline waits on the device, survives a reload and goes to the
// band when the connection returns; a grip the band changed meanwhile is asked,
// never overwritten (S35, AGENTS.md rule 4).
// usage: node test/e2e/offline.mjs <baseURL> <invite> <binary> <dataDir> <addr>
import { spawn } from 'node:child_process';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, BIN, DATA, ADDR] = process.argv.slice(2);
let server = null;
const start = async () => {
  server = spawn(BIN, ['-addr', ADDR, '-data', DATA], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/healthz')).ok) return } catch { /* not yet */ } await sleep(100) }
};

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Olga');
  const body = 'Title: Offline proef\n\n[Verse]\nC       G\nla la la\n';
  const id = await A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:${JSON.stringify(body)}})})).json()).id`);
  // The grip panel docked over the sheet at 1440, then the window narrows to a
  // phone: the panel leaves the dock and the editor keeps the width (S36).
  const dockResize = async label => {
    await A.size(1440, 900);
    await A.go(`/liedjes/${id}`);
    await A.until(`return document.getElementById('src').value.includes('Offline proef')`);
    if (await A.ev("return vSongs.dataset.edit!=='1'")) await A.click('#pEdit');
    await A.ev(`document.getElementById('vSongs').dataset.strip==='1' || document.getElementById('pStrip').click()`);
    await A.until(`return !!document.querySelector('#strip [data-sym="C"]')`);
    await A.click('#strip [data-sym="C"]');
    check(await A.until(`return document.getElementById('inspT').textContent==='C'&&document.getElementById('insp').classList.contains('dock')`), `${label}: the grip panel docks over the sheet at 1440`);
    await A.size(390, 844); await sleep(800);
    const lay = () => A.ev(`const m=document.querySelector('body>main').getBoundingClientRect(),i=document.getElementById('insp');return {main:Math.round(m.width),dock:i.classList.contains('dock'),body:document.body.classList.contains('insp-dock'),src:Math.round(document.getElementById('src').getBoundingClientRect().width)}`);
    const narrow = await lay();
    check(narrow.main >= 380 && !narrow.dock && !narrow.body, `${label}: resized to 390 the page keeps its width and the panel leaves the dock`, narrow);
    const shots = async w => { if (process.env.E2E_SHOTS) for (const scheme of ['light', 'dark']) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await sleep(400); await A.shot(`${process.env.E2E_SHOTS}/offline-dock-${label}-${w}-${scheme}.png`);
    } await A.send('Emulation.setEmulatedMedia', { features: [] }) };
    await shots(390);
    await A.size(1440, 900); await sleep(800);
    const wide = await lay();
    await shots(1440);
    check(wide.dock && wide.main > 1000, `${label}: back at 1440 the panel docks over the sheet again`, wide);
    await A.ev(`document.getElementById('inspX')?.click()`);
  };
  const gbody = 'Title: Greep proef\n\n[Verse]\nC       G\nla la la\n';
  const gid = await A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:${JSON.stringify(gbody)}})})).json()).id`);
  // The grip of C on the server, and the one waiting on this device.
  const serverC = () => A.ev(`const d=await (await fetch('/api/songs/${gid}')).json();return JSON.stringify(d.sheet?.chords?.find(g=>g.n==='C')?.f??null)`);
  const queuedC = () => A.ev(`const k=Object.keys(localStorage).find(k=>k.startsWith('akkoord.songs.grips.')&&k.endsWith('.${gid}'));
    return k?JSON.stringify(JSON.parse(localStorage.getItem(k)).after.find(g=>g.n==='C')?.f??null):''`);
  const openC = async () => {
    await A.go(`/liedjes/${gid}`);
    await A.until(`return document.getElementById('src').value.includes('Greep proef')`);
    if (await A.ev("return vSongs.dataset.edit!=='1'")) await A.click('#pEdit');
    await A.ev(`document.getElementById('vSongs').dataset.strip==='1' || document.getElementById('pStrip').click()`);
    await A.until(`return !!document.querySelector('#strip [data-sym="C"]')`);
    await A.click('#strip [data-sym="C"]');
    return A.until(`return document.getElementById('inspT').textContent==='C' && document.querySelectorAll('#inspB .gb').length>2`);
  };
  // The S35 states at 390 and 1440, light and dark (E2E_SHOTS only).
  const shots = async (name, sizes = [[390, 844], [1440, 900]]) => {
    if (!process.env.E2E_SHOTS) return;
    for (const scheme of ['light', 'dark']) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      for (const [w, h] of sizes) { await A.size(w, h); await sleep(1200); await A.shot(`${process.env.E2E_SHOTS}/${name}-${w}-${scheme}.png`) }
    }
    await A.send('Emulation.setEmulatedMedia', { features: [] });
  };
  const pickC = async i => { await A.ev(`document.querySelectorAll('#inspB .gb')[${i}].click()`) };
  // A rehearsal in three days: the offline planner copy carries it to the start page.
  const day = new Date(Date.now() + 3 * 864e5), DAY = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  check(await A.ev(`return (await fetch('/api/planner/events',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({day:'${DAY}',part:'avond',kind:'repetitie',state:'bevestigd',place:'Oefenhok Noord'})})).status`) === 201, 'offline: a rehearsal planned');
  await A.go('/ik/instellingen');
  check(await A.until(`return !!navigator.serviceWorker.controller`, 8000), 'offline: service worker controls the page');
  await A.click('[data-ik=offline]');
  check(await A.until(`return document.body.textContent.includes('klaar voor offline gebruik')`, 8000), 'offline: songs stored for offline use');

  await A.go('/overleg');
  await A.until("return !!document.querySelector('.tkside')");
  check(await A.ev(`const keys=(await caches.keys()).filter(k=>k.startsWith('akkoord-data'));
    const paths=(await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).map(q=>new URL(q.url).pathname.replace(RegExp('^/api/b/[a-z0-9-]+/'),'/api/'))))).flat();
    return paths.includes('/api/songs/${id}') && !paths.some(p=>/^\\/api\\/(?:convs|threads|spaces|notices|directory|recordings)/.test(p))`),'offline library includes the song and excludes discussions and spaces');
  await A.ev(`setTimeout(()=>location.assign('/uitagenda'),0)`);
  check(await A.until(`return location.pathname==='/uitagenda' && document.title.includes('Uitagenda')`), 'offline: visit public agenda before losing connectivity');
  process.kill(Number(process.env.SERVER_PID)); await sleep(400);
  await A.go(`/liedjes/${id}`);
  check(await A.until(`return document.getElementById('src').value.includes('Offline proef')`), 'offline: song opens with the server down');
  check(!(await A.ev(`return document.getElementById('net').hidden`)), 'offline: badge shown');
  for (const [w,h] of [[390,844],[360,740],[1440,900]]) {
    await A.size(w,h);
    check(await A.until(`const s=document.querySelector('#vSongs.active .objoffline'),n=document.getElementById('net');
      if(!s||s.checkVisibility()!==${w<700}||n.checkVisibility()!==${w>700})return false;
      const badge=${w<700} ? s : n,r=badge.getBoundingClientRect();
      return badge.textContent.trim()==='Offline'&&r.x>=0&&r.right<=innerWidth&&r.y>=0&&badge.scrollWidth<=badge.clientWidth+1&&
        (${w>700}||s.closest('.objhead').offsetHeight<=47)`), `${w}: one visible offline indicator without an extra row above the song`);
    if(process.env.E2E_SHOTS)await A.shot(`${process.env.E2E_SHOTS}/offline-header-${w}.png`);
  }
  // `/` still opens the start page offline, with Straks from the offline planner copy (UX §4ad, C13).
  await A.go('/');
  check(await A.until(`return location.pathname.endsWith('/vandaag')&&!!document.getElementById('jdOffline')`, 9000), 'offline: / opens the start page with the offline line', await A.ev(`return [location.pathname, document.getElementById('vToday')?.textContent.slice(0,200)]`));
  check(await A.until(`return !!document.querySelector('#tStraks a.tmain')&&document.querySelector('#tStraks').textContent.includes('Oefenhok Noord')`), 'offline: Straks from the offline planner copy');
  check(await A.ev(`return !!document.querySelector('#jdOffline a[href="/liedjes"]')`), 'offline: Je liedjes staan klaar links to the songs');
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.getElementById('src').value.includes('Offline proef')`);
  await A.ev(`if(!document.getElementById('src').offsetWidth)pEdit.click()`);
  await A.ev(`const t=document.getElementById('src');t.value+='la la laatste\\n';t.dispatchEvent(new Event('input'))`);
  check(await A.until(`return document.getElementById('sStatus').textContent.includes('veilig')`, 5000), 'offline: edit kept on the device');

  check(await A.until(`return edSaved.offsetWidth>0 && edSaved.textContent==='Niet bewaard (offline)'`),'offline: visible save chip distinguishes the draft from a completed revision');
  await dockResize('offline');

  // A grip picked in the basement (S35): kept on the device, not lost.
  check(await openC(), 'offline: the grip library opens for C');
  await pickC(1);
  check(await A.until(`return document.getElementById('sStatus').textContent.includes('zodra je weer online bent')`, 5000), 'offline: the grip pick waits on the device',
    await A.ev(`return [document.getElementById('sStatus').textContent, document.getElementById('toast').textContent]`));
  check(await A.until(`return document.getElementById('toast').textContent.includes('voor de band zodra je weer online bent')&&!!document.querySelector('#toast button.undo')`), 'offline: the undo toast says when it reaches the band',
    await A.ev(`return document.getElementById('toast').textContent`));
  check(await A.until(`return edSaved.textContent==='Niet bewaard (offline)'`), 'offline: the save chip says the pick is not with the band yet', await A.ev('return edSaved.textContent'));
  const mine = await queuedC();
  check(mine && mine !== 'null', 'offline: the pick is queued with its grip', mine);
  await shots('offline-grip');
  check(await openC(), 'offline: after a reload the song opens again');
  check(await A.until(`return !!document.querySelector('#inspB [data-a=clear]') && [...document.querySelectorAll('#inspB .gb')].findIndex(b=>b.classList.contains('cur'))===1`),
    'offline: after a reload the picked grip is still on the sheet', await A.ev(`return [...document.querySelectorAll('#inspB .gb')].map(b=>b.className)`));
  check(await A.ev(`return document.getElementById('sStatus').textContent.includes('zodra je weer online bent')`), 'offline: after a reload it still says it waits');
  // The phone in the basement: the song opened at 390 after the reload.
  if (process.env.E2E_SHOTS) {
    await A.size(390, 844); await A.go(`/liedjes/${gid}`);
    await A.until(`return document.getElementById('src').value.includes('Greep proef')`);
    await shots('offline-grip-reload', [[390, 844]]);
    await A.size(1440, 900);
  }

  // A setting changed offline waits on the device and goes to the account later.
  await A.go('/ik/instellingen');
  await A.click('[data-set=chordColor][data-v=blue]');
  check(await A.until(`return document.getElementById('ikSync')?.textContent.includes('Nog niet in je account')`, 5000), 'offline: setting kept on the device, waiting',
    await A.ev(`return document.getElementById('ikSync')?.textContent`));
  check(await A.ev(`return getComputedStyle(document.documentElement).getPropertyValue('--ak-chord').trim()==='#1f45c7'`), 'offline: setting applies at once');

  await start();
  await A.ev(`dispatchEvent(new Event('online'))`);
  check(await A.until(`const r=await fetch('/api/me/settings');return r.ok&&!r.headers.get('X-Akkoord-Offline')&&(await r.json()).settings.chordColor==='blue'`, 9000), 'offline: setting sent to the account when back online');
  check(await A.until(`return document.getElementById('ikSync')?.textContent.includes('Bewaard in je account')`), 'offline: settings say saved again');
  await A.go(`/liedjes/${id}`);
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('laatste')`, 9000), 'offline: edit sent when back online');
  await A.go(`/liedjes/${gid}`);
  check(await A.until(`return (await (await fetch('/api/songs/${gid}')).json()).sheet?.chords?.find(g=>g.n==='C')?.f?.join(',')===${JSON.stringify(JSON.parse(mine || 'null')?.join(','))}`, 9000), 'offline: the grip pick reaches the band when back online',
    await serverC());
  check(await A.until(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.grips.'))`), 'offline: nothing waits any more');
  check(await A.until(`return document.getElementById('net').hidden`), 'offline: badge gone');
  await A.size(390,844);
  check(await A.until(`const s=document.querySelector('#vSongs.active .objoffline');return s&&!s.checkVisibility()`),'object no longer shows Offline');
  await dockResize('online');

  // Offline again; meanwhile a bandmate picks another C (S35, rule 4).
  server.kill(); await sleep(400);
  check(await openC(), 'offline again: the grip library opens');
  await pickC(2);
  check(await A.until(`return document.getElementById('sStatus').textContent.includes('zodra je weer online bent')`, 5000), 'offline again: the second pick waits');
  const mine2 = await queuedC();
  await start();
  const theirs = [[-1, 3, 5, 5, 5, 3], [8, 10, 10, 9, 8, 8], [-1, 3, 2, 0, 1, 0]].map(f => JSON.stringify(f)).find(f => f !== mine2 && f !== mine);
  check(await A.ev(`const d=await (await fetch('/api/songs/${gid}')).json();
    const chords=d.sheet.chords.map(g=>g.n==='C'&&!g.s?{...g,f:${theirs}}:g);
    return (await fetch('/api/songs/${gid}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:d.body,base:d.rev,sheet:{id:d.sheet.id,rev:d.sheet.rev,chords},kind:'grips'})})).status`) === 200, 'a bandmate picks another C meanwhile');
  await A.ev(`dispatchEvent(new Event('online'))`);
  check(await A.until(`return !!document.querySelector('#toast:not([hidden]) .grip-mine')&&document.getElementById('toast').textContent.includes('Welke blijft')`, 9000), 'back online: the clash is asked',
    await A.ev(`return document.getElementById('toast').textContent`));
  check(await serverC() === theirs, 'back online: the bandmate\'s grip is not overwritten', await serverC());
  // Online now: the save chip says the pick waits for a choice, not for the network.
  check(await A.until(`return edSaved.textContent==='Wacht op je keuze'&&edSaved.classList.contains('warn')`, 5000), 'back online: the save chip waits for your choice, not for a connection',
    await A.ev(`return edSaved.textContent`));
  await shots('offline-grip-clash');
  // The toast may be gone by now: the chip asks again.
  await A.ev(`document.getElementById('toast').hidden=true`);
  await A.click('#edSaved');
  check(await A.until(`return !!document.querySelector('#toast:not([hidden]) .grip-mine')`, 5000), 'the save chip asks the clash again');
  await A.click('#toast .grip-mine');
  check(await A.until(`return (await (await fetch('/api/songs/${gid}')).json()).sheet.chords.find(g=>g.n==='C'&&!g.s)?.f?.join(',')===${JSON.stringify(JSON.parse(mine2 || 'null')?.join(','))}`, 9000), 'Mijn greep: my pick becomes the band\'s, by choice',
    await serverC());
  check(await A.until(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.grips.'))`), 'the choice empties the queue');
  check(await A.until(`return edSaved.textContent!=='Wacht op je keuze'&&!edSaved.classList.contains('warn')`, 5000), 'after the choice the save chip no longer waits', await A.ev(`return edSaved.textContent`));

  // J11 Q2: Toepassen voor de band while offline keeps the trial on this device,
  // across a reload; online again it asks, never applies by itself; a song the
  // band changed meanwhile says who and offers the change again.
  const tbody = 'Title: Proef offline\nKey: C\n\n[Verse]\nC       G\nla la la\n';
  const tid = await A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:${JSON.stringify(tbody)}})})).json()).id`);
  const serverBody = () => A.ev(`return (await (await fetch('/api/songs/${tid}',{cache:'no-store'})).json()).body`);
  const tryBar = () => A.ev(`const b=document.getElementById('tryBar');return b.hidden?null:{t:document.getElementById('tryT').textContent,a:document.getElementById('tryApply').textContent,dis:document.getElementById('tryApply').disabled,state:b.dataset.state||''}`);
  const openT = async () => { await A.go(`/liedjes/${tid}`); await A.until(`return document.getElementById('src').value.includes('Proef offline')`) };
  await A.size(1440, 900);
  await openT();
  server.kill(); await sleep(400);
  await openT();
  await A.click('#sUp');
  await A.until(`return !document.getElementById('sApply').hidden`);
  await A.click('#sApply');
  const off1 = await A.until(`const b=document.getElementById('tryBar');return !b.hidden&&document.getElementById('tryApply').textContent`);
  check(off1 === 'Toepassen zodra je online bent', 'offline trial: the button says it applies once online', off1);
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const scheme of ['light', 'dark']) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await sleep(300); await A.shot(`${process.env.E2E_SHOTS}/proberen-offline-${w}-${scheme}.png`);
  }
  await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1440, 900);
  await A.click('#tryApply');
  const kept = await A.until(`const b=document.getElementById('tryBar');return !b.hidden&&b.dataset.state==='queued'&&document.getElementById('tryT').textContent`);
  check(/wacht op dit apparaat tot je weer online bent/.test(kept || ''), 'offline trial: kept, the bar says it waits', kept);
  check(await A.ev(`return Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.try.')&&k.endsWith('.${tid}'))`), 'offline trial: kept on this device');
  await openT();
  check(await A.until(`return document.getElementById('tryBar').dataset.state==='queued'&&!document.getElementById('tryBar').hidden`), 'offline trial: a reload keeps it', await tryBar());
  await start();
  await A.ev(`dispatchEvent(new Event('online'))`);
  const ask = await A.until(`const b=document.getElementById('tryBar');return b.dataset.state==='ask'&&document.getElementById('tryT').textContent`, 9000);
  check(/Nu toepassen voor de band\?/.test(ask || ''), 'online again: it asks', ask || await tryBar());
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(300); await A.shot(`${process.env.E2E_SHOTS}/proberen-ask-${w}.png`) }
  await A.size(1440, 900);
  await sleep(1200);
  check(await serverBody() === tbody, 'online again: nothing applied by itself', await serverBody());
  await A.click('#tryApply');
  check(await A.until(`const b=(await (await fetch('/api/songs/${tid}',{cache:'no-store'})).json()).body;return b.includes('Key: C#')||b.includes('Key: Db')`, 9000), 'Toepassen: transposed for the band', await serverBody());
  check(await A.until(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.try.'))`), 'Toepassen empties the kept trial');
  // Stale: kept offline, meanwhile a bandmate saves.
  const t2 = await A.ev(`return (await (await fetch('/api/songs/${tid}',{cache:'no-store'})).json())`);
  await A.click('#sUp'); await A.until(`return !document.getElementById('sApply').hidden`);
  server.kill(); await sleep(400);
  await A.click('#sApply');
  await A.until(`return !document.getElementById('tryBar').hidden`);
  await A.click('#tryApply');
  await A.until(`return document.getElementById('tryBar').dataset.state==='queued'`);
  await start();
  check(await A.ev(`return (await fetch('/api/songs/${tid}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:${JSON.stringify('Tempo: 88\n')}+${JSON.stringify(t2.body)},base:${t2.rev}})})).status`) === 200, 'a bandmate saves meanwhile');
  await A.ev(`dispatchEvent(new Event('online'))`);
  const st = await A.until(`const b=document.getElementById('tryBar');return b.dataset.state==='stale'&&{t:document.getElementById('tryT').textContent,a:document.getElementById('tryApply').textContent}`, 9000);
  check(st && /Intussen heeft .* het liedje veranderd/.test(st.t) && /Opnieuw proberen/.test(st.a), 'online again on a changed song: it says so and offers it again', st || await tryBar());
  await sleep(800);
  check((await serverBody()).includes('Tempo: 88'), 'the bandmate\'s change is never overwritten');
  await A.click('#tryBack');
  check(await A.until(`return document.getElementById('tryBar').hidden&&document.getElementById('src').value.includes('Tempo: 88')`), 'Terug: the band\'s newer song is shown');

  await A.go('/ik/instellingen');
  await A.click('[data-ik=clearOffline]');
  check(await A.until(`return !(await caches.keys()).some(k=>k.startsWith('akkoord-data-member-'))`),'offline copies can be removed');
} catch (e) { check(false, 'exception ' + (e.stack || e).toString().split('\n')[0]) }
finally { server?.kill() }
finish();
