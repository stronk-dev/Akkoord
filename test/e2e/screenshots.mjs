// README images only. The wrapper supplies a fresh local server + database.
// For a quick preview, use SHOT_DEVICE=phone SHOT_THEME=light
// SHOT_VIEWS=today,recordings SHOTS_OUT=/tmp/preview make screenshots.
//
// Two runs on the same commit and day give the same pixels, so make release
// can tell which images really changed (gallery.mjs install): the browser's
// clock starts at 09:00 on each page in one time zone, randomness is seeded,
// motion is reduced, and the server's stored times from the seeding are
// rewritten to fixed times before that hour. The date itself stays real:
// the server decides what is upcoming by its own clock.
import { page, sleep, finish, check } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';

const [base, inv, dir, bin, db] = process.argv.slice(2);
const selectorsOnly = dir === '--check';
if (!selectorsOnly) fs.mkdirSync(dir, { recursive: true });
const ZONE = 'Europe/Amsterdam';
if (process.env.TZ !== ZONE) throw Error('run with TZ=' + ZONE + ' (run-screenshots.sh sets it)');
const today = new Date();
const NINE = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 9).getTime();

// In the page, before any of its scripts: a clock that starts at 09:00:00 and
// runs normally from there, and a seeded Math.random (mascot, ink, live).
function stabilize(start) {
  const Real = Date, offset = start - Real.now();
  globalThis.Date = class extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + offset); }
    static now() { return Real.now() + offset; }
  };
  let s = 0x2545f491;
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
async function steady(P) {
  await P.send('Emulation.setTimezoneOverride', { timezoneId: ZONE });
  await P.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${stabilize})(${NINE})` });
  return P;
}

// Every number the seeding stored as a time (unix seconds or ms, found by
// value, whatever the column) moves to a fixed slot before 09:00 that keeps
// their order: the n-th of N distinct times becomes 08:59 - N + n seconds.
// Older times (the band's age) shift with them by whole minutes.
function settle(from, to) {
  const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 3000', '-separator', '\t', db, q], { encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
  const lo = Math.floor(from / 1000) - 2, hi = Math.ceil(to / 1000) + 2, old = lo - 40 * 86400;
  const terms = [];
  for (const t of sql(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`).split('\n'))
    for (const c of sql(`SELECT name FROM pragma_table_info('${t}')`).split('\n'))
      terms.push(`SELECT DISTINCT '${t}','${c}',"${c}" FROM "${t}" WHERE typeof("${c}") IN ('integer','real') AND ("${c}" BETWEEN ${old} AND ${hi} OR "${c}" BETWEEN ${old}000 AND ${hi}999)`);
  const found = [];
  for (let i = 0; i < terms.length; i += 400) {
    const rows = sql(terms.slice(i, i + 400).join(' UNION ALL '));
    for (const line of rows ? rows.split('\n') : []) {
      const [t, c, v] = line.split('\t'), n = Number(v), ms = n > 1e11;
      found.push({ t, c, v, ms, sec: ms ? n / 1000 : n });
    }
  }
  const recent = found.filter(f => f.sec >= lo).sort((a, b) => a.sec - b.sec || a.t.localeCompare(b.t) || a.c.localeCompare(b.c));
  const first = Math.floor(NINE / 1000) - 60 - recent.length;
  recent.forEach((f, i) => f.to = first + i);
  const shift = Math.round((first - lo) / 60) * 60;
  for (const f of found) if (f.sec < lo) f.to = Math.round(f.sec) + shift;
  const byColumn = new Map();
  for (const f of found) byColumn.set(f.t + '\0' + f.c, [...byColumn.get(f.t + '\0' + f.c) ?? [], f]);
  const updates = [...byColumn.values()].map(list => {
    const { t, c } = list[0];
    return `UPDATE "${t}" SET "${c}" = CASE "${c}" ${list.map(f => `WHEN ${f.v} THEN ${f.ms ? f.to * 1000 : f.to}`).join(' ')} ELSE "${c}" END WHERE "${c}" IN (${list.map(f => f.v).join(',')});`;
  });
  sql('BEGIN;' + updates.join('') + 'COMMIT;');
  return found.length;
}

const A = await steady(await page(base));
const DESKTOP = { name: 'desktop', w: 1280, h: 800, scale: 1, mobile: false };
const PHONE = { name: 'phone', w: 390, h: 844, scale: 2, mobile: true };

async function ready(P, expr) {
  if (!await P.until('return '+expr)) throw Error('missing '+expr);
}

async function player(P) {
  await ready(P, `!!document.querySelector('#rPlay')`);
  await P.click('#rPlay');
  await ready(P, '!recAudio.paused && recAudio.currentTime>0');
  await P.click('nav.rail a[href="/liedjes"]');
  await ready(P, '!recMini.hidden');
  await P.click('#recMini [data-m=expand]');
  await P.click('#recNow [data-n=full]');
  await ready(P, `!!document.querySelector('#playerFull[open] .pf-art') && !!document.querySelector('#pfPanel [data-judge-key]')`);
  // Keep it playing (the pause button shows) but barely moving.
  await P.ev('recAudio.playbackRate=0.0625;recAudio.currentTime=5');
}

try {
  const seeding = Date.now();
  const { song,set,month,night,recording,channel,jam,share } = await seedDemo(A,base,inv,bin,db);
  // The scat seed comes from the link's random ref: fix it for the image.
  execFileSync('sqlite3', ['-cmd', '.timeout 3000', db, `UPDATE share_links SET ref='${'5'.repeat(24)}' WHERE kind='song'`]);
  check(settle(seeding, Date.now()) > 0, 'seeded times moved before 09:00');
  const views = {
    song: [`/liedjes/${song}`, async P => {
      if (await P.ev(`return document.getElementById('vSongs')?.dataset.edit==='1'`)) await P.click('#pEdit');
      await ready(P, '!!document.querySelector("#pages .ak-page")');
      await P.ev(`if(document.getElementById('pLay').getAttribute('aria-expanded')==='true')document.getElementById('pLay').click()`);
      await ready(P, 'document.getElementById("pInfo").textContent.startsWith("Scherm")');
    }],
    stage: [`/liedjes/${song}`, async (P, theme) => {
      await P.click('#sStage');
      // Podium has its own light setting, independent of the shell theme.
      const light = theme==='dark' ? 'amber' : 'normal';
      for (let n=0; n<2 && await P.ev(`return stage.dataset.light!=='${light}'`); n++) await P.click('#stageLight');
      await ready(P, `stage.dataset.light==='${light}' && !!document.querySelector('#stage .ak-page')`);
    }],
    grips: ['/grepen', P => ready(P, `!!document.querySelector('.view.active [data-gtab=coll]')`)],
    setlist: [`/setlijsten/${set}`, P => ready(P, `!!document.querySelector('#lCurve .vlb[data-pos="1"]')`)],
    planner: [`/planner/${month}`, async P => {
      await ready(P, `!!document.querySelector('#plGrid .has-ev')`);
      await P.ev(`document.querySelector('[data-a=seen]')?.click()`);
    }],
    practice: [`/oefenen?bron=song:${song}`, P => ready(P, `!!document.querySelector('.view.active #prChanges')`)],
    today: ['/vandaag', P => ready(P, `!!document.querySelector('#tStraks a.tmain')`)],
    // Opnames is per song (K27, 20 Dec); the evenings are in Agenda → Geweest.
    recordings: ['/opnames', P => ready(P, `!!document.querySelector('#rList .rs-row')`)],
    geweest: ['/agenda/geweest', P => ready(P, `document.querySelectorAll('#snPast a.snLine').length>=1`)],
    session: [`/opnames/sessie/${night}`, async P => {
      await ready(P, `!!document.querySelector('#rnHead [data-judge-night]')`);
      await P.ev(`document.querySelector('#rnRec .rn-tog[aria-expanded=false]')?.click()`);
    }],
    player: [`/opnames/${recording}`, player],
    overleg: [`/overleg/${channel}`, P => ready(P, `document.querySelector('#tConv')?.textContent.includes('Goed plan!')`)],
    // Scene opens on Voor jou since wave 28; the README shows the hub agenda.
    scene: ['/scene/agenda', P => ready(P, `!!document.querySelector('#scList [data-ev="${jam}"]')`)],
    scat: [share, P => ready(P, `!!document.querySelector('#scatView .ak-page') && !document.body.innerText.includes('De stoep')`)],
  };
  const names = selectorsOnly ? Object.keys(views) : process.env.SHOT_VIEWS?.split(',') ?? Object.keys(views);
  for (const dev of [DESKTOP, PHONE]) {
    if (!selectorsOnly && process.env.SHOT_DEVICE && dev.name!==process.env.SHOT_DEVICE) continue;
    for (const theme of ['light', 'dark']) {
      if (!selectorsOnly && process.env.SHOT_THEME && theme!==process.env.SHOT_THEME) continue;
      for (const name of names) {
        const [path, setup] = views[name];
        const anon = name==='scat';
        const P = anon ? await steady(await page(base)) : A;
        try {
          await P.send('Emulation.setDeviceMetricsOverride', { width: dev.w, height: dev.h, deviceScaleFactor: dev.scale, mobile: dev.mobile });
          await P.send('Emulation.setTouchEmulationEnabled', { enabled: dev.mobile, maxTouchPoints: 5 });
          await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
          await P.go(path);
          if (!anon) await ready(P, `document.querySelector('#whoBtn')?.textContent.includes('Sanne')`);
          if (setup) await setup(P, theme);
          if (selectorsOnly) {
            check(true, `${name} ${dev.name} ${theme} ready`);
            continue;
          }
          await P.ev(`await document.fonts.ready;document.activeElement?.blur();document.querySelectorAll('.toast,#toast').forEach(t=>t.remove())`);
          await sleep(400);
          const r = await P.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: dev.w, height: dev.h, scale: 1 } });
          const file = join(dir, `${name}-${dev.name}-${theme}.png`);
          fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
          check(true, `${name} ${dev.name} ${theme}`);
        } catch (e) {
          check(false, `${name}-${dev.name}-${theme}.png: ${e.message.slice(0, 160)}`);
        } finally {
          if (anon) await P.closeTab();
          if (name==='player') await P.ev('document.querySelector("#recAudio")?.pause()');
        }
      }
    }
  }
  finish();
} catch (e) { finish(e) }
