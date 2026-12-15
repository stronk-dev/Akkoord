// Headless end-to-end check of the band sync, driven over CDP.
// usage: node test/e2e/band.mjs <baseURL> <invite1> <invite2>   (see test/e2e/run.sh)
// CHROME=/path/to/chromium overrides the browser.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [BASE, INV1, INV2] = process.argv.slice(2);
import { existsSync } from 'node:fs';
const BRAVE = process.env.CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(existsSync);
if (!BRAVE) { console.error('no Chromium-based browser found; set CHROME'); process.exit(2) }
const port = 9333;
const prof = mkdtempSync(join(tmpdir(), 'prof-'));
const br = spawn(BRAVE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let ver;
for (let i = 0; i < 50; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break } catch { await sleep(200) } }
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let seq = 0; const waits = new Map(); const errors = [];
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && waits.has(m.id)) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.rej(new Error(JSON.stringify(m.error))) : w.res(m.result) }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value).join(' '));
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; waits.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })) });

async function page() {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId); await send('Page.enable', {}, sessionId);
  const p = {
    async go(path) { await send('Page.navigate', { url: BASE + path }, sessionId); await sleep(1200) },
    async ev(expr) {
      const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    click: sel => p.ev(`document.querySelector(${JSON.stringify(sel)}).click()`),
    text: sel => p.ev(`return document.querySelector(${JSON.stringify(sel)}).textContent`),
    async type(sel, v) { await p.ev(`const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))`) },
    sheets: () => p.ev(`return (await fetch('/api/sheets')).json()`),
    setNames: () => p.ev(`return [...document.querySelectorAll('#sets option')].map(o=>o.textContent)`),
    pull: () => p.ev(`document.dispatchEvent(new Event('visibilitychange',{bubbles:true}))`),
  };
  return p;
}

let fails = 0;
const check = (ok, msg, extra) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}${ok || extra === undefined ? '' : ' :: ' + JSON.stringify(extra)}`); if (!ok) fails++ };

try {
  const A = await page(), B = await page(), C = await page();

  await A.go('/');
  check((await A.text('#bandInfo')).includes('niet aangemeld'), 'logged out: band panel says not in a band');
  check((await A.setNames()).length === 1, 'logged out: sample set present');

  await A.go(INV1.replace(BASE, ''));
  check(!(await A.ev(`return document.getElementById('inbox').hidden`)), 'invite: banner shown');
  check((await A.text('#inbT')).includes('Testband'), 'invite: names the band');
  await A.type('#inbName', 'Anna'); await A.click('#inbY'); await sleep(800);
  check((await A.text('#bandInfo')).includes('Testband'), 'joined: band panel shows band');
  check(await A.ev(`return location.pathname`) === '/', 'joined: URL cleaned');
  check((await A.setNames())[0].includes('alleen hier'), 'joined: pre-existing set is device-only', await A.setNames());
  check((await A.sheets()).length === 0, 'joined: nothing uploaded without asking');

  await A.ev(`document.querySelector('[data-b=up]').click()`); await sleep(1200);
  let sh = await A.sheets();
  check(sh.length === 1 && sh[0].chords.length === 4, 'upload: set shared with band', sh);
  await A.click('#add'); await sleep(1200);
  sh = await A.sheets();
  check(sh[0].chords.length === 5 && sh[0].rev === 2, 'edit: added chord synced', sh.map(s => [s.rev, s.chords.length]));

  await B.go(INV2.replace(BASE, ''));
  await B.type('#inbName', 'Bas'); await B.click('#inbY'); await sleep(1500);
  const bn = await B.setNames();
  check(bn.some(n => n.startsWith('ii–V–I in C')), 'member B: pulled band set', bn);
  check((await B.text('#memList')).includes('Anna'), 'member B: sees Anna in member list');

  // B renames the band set (selecting it first), A pulls.
  await B.ev(`const o=[...document.querySelectorAll('#sets option')].find(o=>o.textContent.startsWith('ii')&&!o.textContent.includes('alleen hier'));const s=document.getElementById('sets');s.value=o.value;s.dispatchEvent(new Event('change'))`);
  await B.type('#sn', 'Door Bas'); await sleep(1200);
  await A.pull(); await sleep(800);
  check((await A.setNames()).includes('Door Bas'), 'pull: A sees B\'s rename', await A.setNames());

  // Concurrent edits: both rename before either syncs -> one gets a conflict copy.
  await A.type('#sn', 'Versie A'); await B.type('#sn', 'Versie B'); await sleep(1500);
  await A.pull(); await B.pull(); await sleep(1000);
  const an = await A.setNames(), bn2 = await B.setNames();
  const copies = [...an, ...bn2].filter(n => n.includes('(mijn versie)'));
  check(new Set(copies).size === 1 && an.some(n => n.includes('(mijn versie)')) && bn2.some(n => n.includes('(mijn versie)')), 'conflict: one "(mijn versie)" copy, visible to both', { an, bn2 });
  sh = await A.sheets();
  check(sh.length === 2, 'conflict: copy also became a band set', sh.map(s => s.name));

  // Short share link, opened anonymously.
  await A.ev(`const o=[...document.querySelectorAll('#sets option')].find(o=>/^Versie [AB]$/.test(o.textContent));const s=document.getElementById('sets');s.value=o.value;s.dispatchEvent(new Event('change'))`);
  await A.click('#lnk'); await sleep(600);
  const link = await A.ev(`return document.getElementById('code').value`);
  check(/\/s\/[\w-]{20,}$/.test(link), 'share: short /s/ link', link);
  await C.go(link.replace(BASE, ''));
  check((await C.text('#inbT')).includes('Er is een set met je gedeeld'), 'share: anonymous visitor offered the set');
  await C.click('#inbY'); await sleep(300);
  check((await C.setNames()).some(n => /^Versie [AB]$/.test(n)), 'share: imported for anonymous visitor');
  check(await C.ev(`return (await fetch('/api/sheets')).status`) === 401, 'share: anonymous has no API access');

  // Legacy code links still import.
  await A.click('#cpy'); await sleep(300);
  const code = await A.ev(`return document.getElementById('code').value`);
  check(/^ak2z?-/.test(code), 'legacy: code is ak2 format', code.slice(0, 10));
  await C.go('/#' + code);
  check((await C.text('#inbT')).includes('Er is een set met je gedeeld'), 'legacy: #ak2 hash still imports');

  // Delete propagates.
  await A.pull(); await sleep(800);
  const before = (await A.sheets()).length;
  await A.click('#delset'); await A.click('#confY'); await sleep(1200);
  check((await A.sheets()).length === before - 1, 'delete: removed on server');
  await B.pull(); await sleep(800);
  const band = l => l.filter(n => !n.includes('alleen hier')).sort().join('|');
  check(band(await B.setNames()) === band(await A.setNames()), 'delete: B follows', { a: await A.setNames(), b: await B.setNames() });

  // Logout drops band sets from the device.
  await A.ev(`document.querySelector('[data-b=out]').click()`); await sleep(1200);
  check((await A.text('#bandInfo')).includes('niet aangemeld'), 'logout: back to logged out');
  check(!(await A.setNames()).some(n => n.startsWith('Versie')), 'logout: band sets removed from device', await A.setNames());
  check(await A.ev(`return (await fetch('/api/me')).status`) === 401, 'logout: session gone');
} catch (e) {
  console.log('FAIL exception', e.message); fails++;
} finally {
  check(errors.length === 0, 'no page errors', errors);
  ws.close(); br.kill();
  process.exit(fails ? 1 : 0);
}
