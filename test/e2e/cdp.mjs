// Minimal CDP driver over Node's built-in WebSocket: headless Chromium, one
// browser context (= separate cookie jar) per page().
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { existsSync } from 'node:fs';
const BRAVE = process.env.CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(existsSync);
if (!BRAVE) { console.error('no Chromium-based browser found; set CHROME'); process.exit(2) }
// The runner sets CDP_PORT per lane and E2E_TMP to its own temp dir (e2e-clean finds the profile by it).
const port = Number(process.env.CDP_PORT || 19099);
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Only retry a failed browser launch. Once a test has a session, failures
// propagate normally. Never leave a stalled process holding the lane port.
async function launch() {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const prof = mkdtempSync(join(process.env.E2E_TMP || tmpdir(), 'prof-'));
    const br = spawn(BRAVE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run',
      '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', 'about:blank'], { stdio: 'ignore' });
    const exited = new Promise(resolve => br.once('exit', () => {
      try { rmSync(prof, { recursive: true, force: true }) } catch { /* runner also cleans its temp dir */ }
      resolve();
    }));
    const until = Date.now() + 20000;
    let reason = 'startup timed out';
    while (Date.now() < until && br.exitCode === null && br.signalCode === null) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
        const ver = await res.json();
        if (ver.webSocketDebuggerUrl) return { br, prof, url: ver.webSocketDebuggerUrl };
      } catch (e) { reason = e.message }
      await sleep(200);
    }
    if (br.exitCode !== null || br.signalCode !== null) reason = 'exited ' + (br.signalCode ?? br.exitCode);
    else br.kill('SIGKILL');
    await exited;
    console.error(`Browser launch ${attempt} on port ${port} failed: ${reason}`);
  }
  throw new Error('Chromium never exposed its debugging endpoint');
}
const { br, prof, url } = await launch();

// A single Chromium profile can keep 90 MB of cache after a test run.
export function close() {
  ws.close();
  const cleanup = () => {
    rmSync(prof, { recursive: true, force: true, maxRetries: 3 });
    process.exit(fails ? 1 : 0);
  };
  if (br.exitCode !== null || br.signalCode !== null) return cleanup();
  br.once('exit', cleanup);
  br.kill();
}
const ws = new WebSocket(url);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => { br.kill(); reject(new Error('Cannot open Chromium debugging socket')) };
});
let seq = 0; const waits = new Map(); export const errors = [];
/** Raw CDP event listeners (e.g. Fetch.requestPaused): f(message). */
export const listeners = new Set();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && waits.has(m.id)) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.rej(new Error(JSON.stringify(m.error))) : w.res(m.result) }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value).join(' '));
  if (m.method) for (const f of listeners) f(m);
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; waits.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })) });
/** A browser-level CDP command (e.g. Browser.grantPermissions). */
export const browserSend = (method, params = {}) => send(method, params);
/** A CDP command to another attached target (a service worker, say), by its session. */
export const sessionSend = (sessionId, method, params = {}) => send(method, params, sessionId);

// opts.with: another page whose browser context (cookies, storage, service
// worker) this one shares, like a second tab of the same browser; or
// opts.browserContextId directly.
export async function page(BASE, opts = {}) {
  opts ??= {};
  const { browserContextId } = opts.with ? { browserContextId: opts.with.ctx } : opts.browserContextId ? opts : await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId); await send('Page.enable', {}, sessionId);
  const p = {
    ctx: browserContextId,
    newTab: () => page(BASE, { browserContextId }),
    closeTab: () => send('Target.closeTarget', { targetId }),
    send: (method, params = {}) => send(method, params, sessionId),
    sessionId,
    async go(path) {
      await send('Page.bringToFront', {}, sessionId); // background tabs get no animation frames
      await send('Page.navigate', { url: BASE + path }, sessionId);
      await sleep(300);
      await p.until(`return document.readyState === 'complete'`);
      await p.until(`return document.body.dataset.ready === '1'`, 8000); // app finished booting
      await sleep(150);
    },
    // Poll an async expression until it is truthy (or time out); returns its last value.
    async until(expr, ms = 6000) {
      const end = Date.now() + ms; let v;
      while (Date.now() < end) { try { v = await p.ev(expr) } catch { v = undefined } if (v) return v; await sleep(150) }
      return v;
    },
    async ev(expr) {
      const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    click: sel => p.ev(`document.querySelector(${JSON.stringify(sel)}).click()`),
    text: sel => p.ev(`return document.querySelector(${JSON.stringify(sel)}).textContent`),
    async type(sel, v) { await p.ev(`const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))`) },
    sheets: () => p.ev(`return (await fetch('/api/sheets')).json()`),
    setNames: () => p.ev(`return [...document.querySelectorAll('#gSets option')].map(o=>o.textContent)`),
    async join(inv, name) { await p.go(inv.replace(BASE, '')); if (name) await p.type('#inbName', name); await p.ev(`document.querySelector('#inbA .pri').click()`); await p.until(`return !!(await fetch('/api/me')).ok`) },
    async size(width, height) { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 }, sessionId) },
    async shot(file) { const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId); (await import('node:fs')).writeFileSync(file, Buffer.from(r.data, 'base64')) },
    pull: () => p.ev(`document.dispatchEvent(new Event('visibilitychange',{bubbles:true}))`),
  };
  return p;
}


let fails = 0;
export const check = (ok, msg, extra) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}${ok || extra === undefined ? '' : ' :: ' + JSON.stringify(extra)}`); if (!ok) fails++ };
export function finish(e) {
  if (e) { console.log('FAIL exception', e.message); fails++ }
  check(errors.length === 0, 'no page errors', errors);
  close();
}
