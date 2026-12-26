// Minimal CDP driver over Node's built-in WebSocket: headless Chromium, one
// browser context (= separate cookie jar) per page().
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

if (process.platform === 'darwin' && process.env.AKKOORD_E2E_LOCAL !== '1' &&
    Number(process.env.AKKOORD_E2E_RUNNER) !== process.ppid) {
  console.error('Direct headless browser launch disabled on macOS. Use make e2e-remote ONLY=<script> REMOTE=<ssh-alias> or explicitly set AKKOORD_E2E_LOCAL=1.');
  process.exit(2);
}
const supervisor = fileURLToPath(new URL('./browser-owner.mjs', import.meta.url));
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

// Waits for a busy runner (Q32): the default of until(), and how long click/text/type wait
// for their element and ev() rereads an element that is not drawn yet. A wait that holds
// returns at once, so only a step that would have failed takes longer.
const UNTIL_MS = 12000, WAIT_MS = 10000;
const RETRY = '__akkoordE2eNotYet';
const NULLISH = String(/^Cannot (read|set) properties of (null|undefined)/);
// Counts what an evaluated expression did to the page (clicks, events, focus, input values,
// requests, storage, history, dialogs); DOM changes come from a MutationObserver. ev() only
// rereads an expression that threw before any of these. Installed once per document.
const FX = '__akkoordE2eFx';
const FX_INSTALL = `if(!window.${FX}){const fx={n:0,mo:new MutationObserver(()=>{})};fx.mo.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
const bump=(o,k)=>{const f=o&&o[k];if(typeof f==='function')o[k]=function(...a){fx.n++;return f.apply(this??o,a)}};
const set=(o,k)=>{const d=o&&Object.getOwnPropertyDescriptor(o,k);if(d&&d.set)Object.defineProperty(o,k,{...d,set(v){fx.n++;d.set.call(this,v)}})};
bump(HTMLElement.prototype,'click');bump(HTMLElement.prototype,'focus');bump(HTMLElement.prototype,'blur');bump(EventTarget.prototype,'dispatchEvent');
bump(HTMLFormElement.prototype,'submit');bump(HTMLFormElement.prototype,'requestSubmit');bump(window,'fetch');bump(XMLHttpRequest.prototype,'send');
bump(Storage.prototype,'setItem');bump(Storage.prototype,'removeItem');bump(Storage.prototype,'clear');bump(History.prototype,'pushState');bump(History.prototype,'replaceState');
bump(HTMLDialogElement.prototype,'showModal');bump(HTMLDialogElement.prototype,'show');bump(HTMLDialogElement.prototype,'close');
set(HTMLInputElement.prototype,'value');set(HTMLInputElement.prototype,'checked');set(HTMLTextAreaElement.prototype,'value');
set(HTMLSelectElement.prototype,'value');set(HTMLSelectElement.prototype,'selectedIndex');set(HTMLOptionElement.prototype,'selected');
Object.defineProperty(window,'${FX}',{value:fx})}`;

// Only retry a failed browser launch. Once a test has a session, failures
// propagate normally. Never leave a stalled process holding the lane port.
async function launch() {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const br = spawn(process.execPath, [supervisor], {
      detached: true, stdio: ['pipe', 'ignore', 'inherit'],
      env: { ...process.env, AKKOORD_CDP_PID: String(process.pid), CHROME: BRAVE, CDP_PORT: String(port) },
    });
    const exited = new Promise(resolve => br.once('exit', resolve));
    const until = Date.now() + 20000;
    let reason = 'startup timed out';
    while (Date.now() < until && br.exitCode === null && br.signalCode === null) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
        const ver = await res.json();
        if (ver.webSocketDebuggerUrl) return { br, url: ver.webSocketDebuggerUrl };
      } catch (e) { reason = e.message }
      await sleep(200);
    }
    if (br.exitCode !== null || br.signalCode !== null) reason = 'exited ' + (br.signalCode ?? br.exitCode);
    else br.stdin.end();
    await exited;
    console.error(`Browser launch ${attempt} on port ${port} failed: ${reason}`);
  }
  throw new Error('Chromium never exposed its debugging endpoint');
}
const { br, url } = await launch();

// A single Chromium profile can keep 90 MB of cache after a test run.
export function close() {
  ws.close();
  const done = () => process.exit(fails ? 1 : 0);
  if (br.exitCode !== null || br.signalCode !== null) return done();
  br.once('exit', done);
  br.stdin.end();
}
const ws = new WebSocket(url);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => { br.stdin.end(); reject(new Error('Cannot open Chromium debugging socket')) };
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
  // Right after joining, Akkoord asks once for a second way in (K54, secondway.ts) unless this
  // device said "Later" lately. Scripts that test something else start as if it did;
  // page(BASE, { secondWay: true }) gets the sheet (signin.mjs).
  if (!opts.secondWay) await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.getItem('akkoord.secondWayLater')||localStorage.setItem('akkoord.secondWayLater',String(Date.now()))}catch(e){}` }, sessionId);
  // Hoe werkt dit? (help.ts) opens by itself on a new account's first visit of each place.
  // Scripts that test something else start on a device that asked for quiet (the button
  // and the short card on an empty place stay); page(BASE, { help: true }) gets the real first visit (uitleg.mjs).
  if (!opts.help) await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('akkoord.helpQuiet','1')}catch(e){}` }, sessionId);
  const evalOnce = async (expr, guard) => {
    const expression = guard ? `(async()=>{${FX_INSTALL}const __fx=window.${FX},__n0=__fx.n;__fx.mo.takeRecords();` +
      `try{return await (async()=>{${expr}})()}catch(e){if(__fx.n===__n0&&!__fx.mo.takeRecords().length&&e instanceof TypeError&&${NULLISH}.test(e.message))return {${RETRY}:String(e&&e.stack||e)};throw e}})()`
      : `(async()=>{${expr}})()`;
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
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
    // The default leaves room for a busy runner (Q32): a wait that holds returns at once.
    async until(expr, ms = UNTIL_MS) {
      const end = Date.now() + ms; let v;
      while (Date.now() < end) { try { v = await evalOnce(expr) } catch { v = undefined } if (v) return v; await sleep(150) }
      return v;
    },
    // Evaluate once. When the expression dereferences an element that is not there yet
    // (a TypeError on null or undefined) before it did anything to the page, read it again
    // until it is there or WAIT_MS passed, then throw as before: a busy runner draws later,
    // never differently (Q32). An expression that clicked, typed, fetched or changed the
    // page before it threw is never repeated.
    async ev(expr) {
      const end = Date.now() + WAIT_MS;
      for (;;) {
        const v = await evalOnce(expr, true);
        if (!(v && typeof v === 'object' && RETRY in v)) return v;
        if (Date.now() >= end) throw new Error(v[RETRY]);
        await sleep(150);
      }
    },
    // A selector the next step needs may still be drawing: wait for it (up to WAIT_MS),
    // then act once. Nothing there by then fails exactly as before.
    // Read an expression until two reads 250 ms apart agree (layout, a list that is still
    // filling), then return it: a measurement taken while the page settles reads the settled page.
    async settled(expr, ms = WAIT_MS) {
      const end = Date.now() + ms; let last = JSON.stringify(await p.ev(expr)), v;
      while (Date.now() < end) { await sleep(250); v = await p.ev(expr); const now = JSON.stringify(v); if (now === last) return v; last = now }
      return v ?? JSON.parse(last);
    },
    async present(sel, ms = WAIT_MS) { return !!await p.until(`return !!document.querySelector(${JSON.stringify(sel)})`, ms) },
    async click(sel) { await p.present(sel); return p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)throw Error('click: nothing matches '+${JSON.stringify(JSON.stringify(sel))}+' on '+location.pathname);e.click()`) },
    async text(sel) { await p.present(sel); return p.ev(`return document.querySelector(${JSON.stringify(sel)}).textContent`) },
    async type(sel, v) { await p.present(sel); await p.ev(`const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))`) },
    sheets: () => p.ev(`return (await fetch('/api/sheets')).json()`),
    setNames: () => p.ev(`return [...document.querySelectorAll('#gSets option')].map(o=>o.textContent)`),
    // Tick "Ik ben 16 jaar of ouder" when the invitation shows it (a new account, U12).
    age16: () => p.ev(`const b=document.getElementById('inbAgeBox');if(b&&!document.getElementById('inbAge').hidden)b.checked=true`),
    // The join page may still be drawing on a busy runner, and after joining the app opens the band
    // page on its own: wait for both, so the caller's next step does not race that navigation.
    async join(inv, name) {
      await p.go(inv.replace(BASE, ''));
      await p.until(`return !!document.querySelector('#inbA .pri')`, 15000);
      if (name) await p.type('#inbName', name);
      await p.age16();
      await p.ev(`document.querySelector('#inbA .pri').click()`);
      await p.until(`return !!(await fetch('/api/me')).ok`, 15000);
      await p.until(`return !/^\\/i\\//.test(location.pathname)&&document.readyState==='complete'&&document.body.dataset.ready==='1'`, 15000);
      await sleep(200);
    },
    async size(width, height) { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 }, sessionId) },
    async shot(file) { const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId); (await import('node:fs')).writeFileSync(file, Buffer.from(r.data, 'base64')) },
    pull: () => p.ev(`document.dispatchEvent(new Event('visibilitychange',{bubbles:true}))`),
  };
  return p;
}


let fails = 0;
export const check = (ok, msg, extra) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}${ok || extra === undefined ? '' : ' :: ' + JSON.stringify(extra)}`); if (!ok) fails++ };
export function finish(e) {
  if (e) {
    // Name the script's own line, so a failure can be read from the log alone.
    const at = String(e.stack || '').split('\n').find(l => /\/test\/e2e\/(?!cdp\.mjs)[^/]+\.mjs:\d+/.test(l));
    console.log('FAIL exception', e.message.split('\n')[0] + (at ? ' @ ' + at.trim().replace(/^at /, '').replace(/^.*\/test\/e2e\//, '') : '')); fails++;
  }
  check(errors.length === 0, 'no page errors', errors);
  close();
}
