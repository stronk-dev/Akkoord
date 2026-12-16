// README screenshots (make screenshots, run-screenshots.sh): a demo band with
// only original or public-domain songs from testdata/, shot on desktop and
// phone, light and dark, into docs/img/. Not part of make e2e.
//
//   node test/e2e/screenshots.mjs BASE INVITE OUTDIR
//
// Every song comes from testdata/ (see testdata/songs/README.md: original or
// public domain). Dates are fixed in 2027 so nothing says "today", and the
// version is never on screen.
import { page, sleep, finish, check } from './cdp.mjs';
import fs from 'node:fs';
import { join } from 'node:path';

const [base, inv, dir] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const A = await page(base);

// Original (Akkoord testset) or public domain, as their headers say.
const SONGS = [
  'testdata/songs/zomerregen.txt',      // original, written for this repo
  'testdata/align/lantaarn.txt',        // original
  'testdata/align/fietsen.txt',         // original
  'testdata/scat/nachtbus.txt',         // original
  'testdata/align/paper-boats.txt',     // original
  'testdata/align/northbound.txt',      // original
  'testdata/songs/amazing-grace.txt',   // John Newton (1779), public domain
  'testdata/align/scarborough.txt',     // traditional, public domain
  'testdata/align/clementine.txt',      // traditional (1884), public domain
];
const MONTH = '2027-03';

const DESKTOP = { name: 'desktop', w: 1280, h: 800, scale: 1, mobile: false };
const PHONE = { name: 'phone', w: 390, h: 844, scale: 2, mobile: true };

try {
  await A.join(inv, 'Sanne');
  const api = (method, p, o) => A.ev(`const r=await fetch(${JSON.stringify(p)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${o === undefined ? 'undefined' : JSON.stringify(JSON.stringify(o))}});return r.ok?r.json():{error:r.status}`);
  const ids = {};
  for (const f of SONGS) {
    const body = fs.readFileSync(f, 'utf8');
    const s = await api('POST', '/api/songs', { body });
    check(s.id > 0, `song ${f}`, s);
    ids[f.split('/').pop().replace('.txt', '')] = s.id;
  }
  const song = ids.zomerregen;
  const set = await api('POST', '/api/setlists', { name: 'Voorjaarsconcert', items: ['zomerregen', 'lantaarn', 'nachtbus', 'paper-boats', 'scarborough', 'fietsen', 'northbound'].map(k => ({ song: ids[k] })) });
  check(set.id > 0, 'setlist', set);
  for (const e of [
    { day: `${MONTH}-04`, part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenruimte' },
    { day: `${MONTH}-11`, part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenruimte' },
    { day: `${MONTH}-18`, part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenruimte' },
    { day: `${MONTH}-27`, part: 'avond', kind: 'optreden', start: '21:00', place: 'Buurthuis', setlist: set.id },
  ]) check((await api('POST', '/api/planner/events', e)).id > 0, `event ${e.day}`);
  const share = await api('POST', `/api/songs/${song}/share`, {});
  check(/^\/s\//.test(share.path || ''), 'scat link', share);

  // name: [path, setup expression run after the page is ready]
  const SHOTS = {
    song: [`/liedjes/${song}`, `if(document.getElementById('vSongs')?.dataset.edit==='1')document.querySelector('#pEdit')?.click();document.querySelector('[data-sv=screen]')?.click()`],
    stage: [`/liedjes/${song}`, `document.querySelector('#sStage')?.click()`],
    grips: ['/grepen'],
    setlist: [`/setlijsten/${set.id}`],
    planner: [`/planner/${MONTH}`],
    practice: [`/oefenen?bron=song:${song}`],
    scat: [share.path, null, true], // what someone without an account sees: no lyrics
  };

  for (const dev of [DESKTOP, PHONE]) {
    await A.send('Emulation.setDeviceMetricsOverride', { width: dev.w, height: dev.h, deviceScaleFactor: dev.scale, mobile: dev.mobile });
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: dev.mobile, maxTouchPoints: 5 });
    for (const theme of ['light', 'dark']) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      for (const [name, [path, setup, anon]] of Object.entries(SHOTS)) {
        try {
          const P = anon ? await page(base) : A;
          if (anon) {
            await P.send('Emulation.setDeviceMetricsOverride', { width: dev.w, height: dev.h, deviceScaleFactor: dev.scale, mobile: dev.mobile });
            await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
          }
          // A page that boots signed out now and then (seen on the planner
          // right after a setlist) is loaded again; the shot must show the band.
          for (let i = 0; i < 3; i++) {
            await P.go(path);
            if (anon || await P.until(`return document.querySelector('#whoBtn')?.textContent.includes('Sanne')`, 3000)) break;
          }
          if (!anon && !await P.ev(`return document.querySelector('#whoBtn')?.textContent.includes('Sanne')`)) throw new Error('signed out');
          if (setup) await P.ev(setup);
          await sleep(700);
          // No caret, no hover, no toast in the picture.
          await P.ev(`document.activeElement?.blur();document.querySelectorAll('.toast,#toast').forEach(t=>t.remove())`);
          await sleep(150);
          const r = await P.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: dev.w, height: dev.h, scale: 1 } });
          const file = join(dir, `${name}-${dev.name}-${theme}.png`);
          fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
          check(true, `${name} ${dev.name} ${theme}`);
          if (anon) await P.closeTab();
        } catch (e) { check(false, `${name} ${dev.name} ${theme}: ${e.message.slice(0, 120)}`) }
      }
    }
  }
  finish();
} catch (e) { finish(e) }
