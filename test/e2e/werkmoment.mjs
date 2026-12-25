// Browser test of M45 (A2 BC-8): a werklijst item carries a take moment.
//   - on a take, after listening to the spot where it went wrong, "Op mijn
//     werklijst" puts the song on the werklijst with that moment of the take
//     (start and end around the playhead) and says so;
//   - without listening first it stays the song alone, as before;
//   - on Oefenen the row offers "Speel dat moment" with its times, and a tap
//     plays that take from that start in the player;
//   - at 390 and 1440, light and dark.
// usage: node test/e2e/werkmoment.mjs <base> <newDemoband> <bin> <db>
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';

const [BASE, NEW, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shots = async (p, name) => {
  if (!SHOTS) return;
  for (const theme of ['light', 'dark']) { await p.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(300); await p.shot(`${SHOTS}/werkmoment-${name}-${theme}.png`) }
};
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const work = async p => (await call(p, 'GET', '/api/practice')).j?.work ?? [];

try {
  const A = await page(BASE);
  await A.size(390, 844);
  const demo = await seedDemo(A, BASE, NEW, BIN, DB);
  const take = ((await call(A, 'GET', '/api/recordings')).j ?? []).find(r => r.take && r.song === demo.song);
  check(take, 'setup: a published take of the song');
  for (const w of (await work(A)).filter(w => w.song === demo.song)) await call(A, 'DELETE', `/api/practice/work/${w.id}`);

  // Without listening: the song alone, as before.
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`return !!document.querySelector('#rnBody [data-a=practiceTake]')&&!!document.getElementById('rCanvas')`, 10000), '390: the take opens with Op mijn werklijst');
  await A.click('#rnBody [data-a=practiceTake]');
  check(await A.until(`return (await (await fetch('/api/practice')).json()).work.some(x=>x.song===${demo.song}&&!x.take)`), '390: not played yet: the song goes on alone');
  for (const w of (await work(A)).filter(w => w.song === demo.song)) await call(A, 'DELETE', `/api/practice/work/${w.id}`);

  // Listen to the spot, then put it on the list: the moment comes along.
  await A.go(`/opnames/${take.id}`);
  await A.until(`return !!document.getElementById('rCanvas')&&document.getElementById('recAudio')?.readyState>=1`, 10000);
  await A.click('#rPlay');
  await sleep(400);
  const at = await A.ev(`const a=document.getElementById('recAudio');const t=Math.min(40,Math.max(6,a.duration/2));a.currentTime=t;a.pause();return t`);
  await sleep(300);
  await A.click('#rnBody [data-a=practiceTake]');
  check(await A.until(`return (await (await fetch('/api/practice')).json()).work.some(x=>x.song===${demo.song}&&x.take===${take.id})`, 6000), '390: played: the item carries the take');
  const it = (await work(A)).find(w => w.song === demo.song && w.take === take.id);
  check(it && it.start <= at && it.end > at && it.end - it.start <= 120, '390: its moment spans the playhead', { at, it });
  check(await A.until(`return [...document.querySelectorAll('.toast,#toast,[role=status]')].some(e=>/met dat moment/.test(e.textContent))`, 4000), '390: the toast says the moment came along');
  await shots(A, 'take-390');

  // On Oefenen: Speel dat moment.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.ev(`document.getElementById('recAudio')?.pause()`);
    await A.go('/oefenen?lijst=1');
    check(await A.until(`const b=document.querySelector('[data-moment="${it.id}"]');return !!b&&b.checkVisibility()&&/Speel dat moment/.test(b.textContent)&&/\\d:\\d\\d–\\d:\\d\\d/.test(b.textContent)`, 10000), `${w}: the row offers Speel dat moment with its times`, await A.ev(`return document.querySelector('#prLijst')?.innerText.slice(0,400)`));
    const box = await A.ev(`const r=document.querySelector('[data-moment="${it.id}"]').getBoundingClientRect();return {h:r.height,right:r.right,vw:innerWidth}`);
    check(box.h >= 32 && box.right <= box.vw, `${w}: the button fits the row`, box);
    await A.ev(`document.querySelector('[data-moment="${it.id}"]').scrollIntoView({block:'center'})`);
    await shots(A, `row-${w}`);
  }
  await A.click(`[data-moment="${it.id}"]`);
  check(await A.until(`const a=document.getElementById('recAudio');return !!a&&(a.dataset.src||'').includes('/${take.id}')&&a.currentTime>=${it.start}-0.5&&!document.getElementById('recMini')?.hidden`, 8000), '1440: a tap plays that take from that moment in the player',
    await A.ev(`const a=document.getElementById('recAudio');return {src:a?.dataset.src,t:a?.currentTime,mini:document.getElementById('recMini')?.hidden}`));
  await A.ev(`document.getElementById('recAudio')?.pause()`);
  await shots(A, 'playing-1440');
  finish();
} catch (e) {
  finish(e);
}
