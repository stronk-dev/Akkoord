// Browser test of offline use: the service worker serves the app and the band's
// songs with the server down, and an edit made offline is sent once it is back.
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
  check(await A.until(`return document.getElementById('net').hidden`), 'offline: badge gone');
  await A.size(390,844);
  check(await A.until(`const s=document.querySelector('#vSongs.active .objoffline');return s&&!s.checkVisibility()`),'object no longer shows Offline');
  await dockResize('online');
  await A.go('/ik/instellingen');
  await A.click('[data-ik=clearOffline]');
  check(await A.until(`return !(await caches.keys()).some(k=>k.startsWith('akkoord-data-member-'))`),'offline copies can be removed');
} catch (e) { check(false, 'exception ' + (e.stack || e).toString().split('\n')[0]) }
finally { server?.kill() }
finish();
