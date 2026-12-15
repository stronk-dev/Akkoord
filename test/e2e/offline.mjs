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
  await A.go('/band');
  check(await A.until(`return !!navigator.serviceWorker.controller`, 8000), 'offline: service worker controls the page');
  await A.click('[data-b=offline]');
  check(await A.until(`return document.body.textContent.includes('klaar voor offline gebruik')`, 8000), 'offline: songs stored for offline use');

  process.kill(Number(process.env.SERVER_PID)); await sleep(400);
  await A.go(`/liedjes/${id}`);
  check(await A.until(`return document.getElementById('src').value.includes('Offline proef')`), 'offline: song opens with the server down');
  check(!(await A.ev(`return document.getElementById('net').hidden`)), 'offline: badge shown');
  await A.ev(`const t=document.getElementById('src');t.value+='la la laatste\\n';t.dispatchEvent(new Event('input'))`);
  check(await A.until(`return document.getElementById('sStatus').textContent.includes('veilig')`, 5000), 'offline: edit kept on the device');

  await start();
  await A.ev(`dispatchEvent(new Event('online'))`);
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('laatste')`, 9000), 'offline: edit sent when back online');
  check(await A.until(`return document.getElementById('net').hidden`), 'offline: badge gone');
} catch (e) { check(false, 'exception ' + (e.stack || e).toString().split('\n')[0]) }
finally { server?.kill() }
finish();
