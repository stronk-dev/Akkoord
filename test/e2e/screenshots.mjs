// README images only. The wrapper supplies a fresh local server + database.
// For a quick preview, use SHOT_DEVICE=phone SHOT_THEME=light
// SHOT_VIEWS=today,recordings SHOTS_OUT=/tmp/preview make screenshots.
import { page, sleep, finish, check } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';
import fs from 'node:fs';
import { join } from 'node:path';

const [base, inv, dir, bin, db] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const A = await page(base);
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
  await P.ev('recAudio.currentTime=5');
}

try {
  const { song,set,month,night,recording,channel,jam,share } = await seedDemo(A,base,inv,bin,db);
  const views = {
    song: [`/liedjes/${song}`, async P => {
      if (await P.ev(`return document.getElementById('vSongs')?.dataset.edit==='1'`)) await P.click('#pEdit');
      await ready(P, '!!document.querySelector("#pages .ak-page")');
      await P.ev(`document.querySelector('.pctl [data-sv=screen]').click()`);
      await ready(P, 'document.getElementById("pInfo").textContent.startsWith("Scherm")');
    }],
    stage: [`/liedjes/${song}`, async (P, theme) => {
      await P.click('#sStage');
      // Podium has its own light setting, independent of the shell theme.
      const light = theme==='dark' ? 'amber' : 'normal';
      for (let n=0; n<2 && await P.ev(`return stage.dataset.light!=='${light}'`); n++) await P.click('#stageLight');
      await ready(P, `stage.dataset.light==='${light}' && !!document.querySelector('#stage .ak-page')`);
    }],
    grips: ['/grepen'],
    setlist: [`/setlijsten/${set}`, P => ready(P, `!!document.querySelector('.setTimes [data-pos="1"]')`)],
    planner: [`/planner/${month}`, async P => {
      await ready(P, `!!document.querySelector('#plGrid .has-ev')`);
      await P.ev(`document.querySelector('[data-a=seen]')?.click()`);
    }],
    practice: [`/oefenen?bron=song:${song}`],
    today: ['/vandaag', P => ready(P, `!!document.querySelector('#tStraks a.tmain')`)],
    recordings: ['/opnames?tab=momenten', async P => {
      await ready(P, `document.querySelectorAll('#rList .rl-s').length===3`);
      await P.ev(`const row=document.querySelectorAll('#rList .rl-s')[1];if(!row.classList.contains('open'))row.querySelector('.rl-sh').click()`);
      await ready(P, `document.querySelectorAll('#rList .rl-s.open .rl-t').length===2`);
    }],
    session: [`/opnames/sessie/${night}`, async P => {
      await ready(P, `!!document.querySelector('#rnHead [data-judge-night]')`);
      await P.ev(`document.querySelector('#rnRec .rn-tog[aria-expanded=false]')?.click()`);
    }],
    player: [`/opnames/${recording}`, player],
    overleg: [`/overleg/${channel}`, P => ready(P, `document.querySelector('#tConv')?.textContent.includes('Goed plan!')`)],
    scene: ['/scene', P => ready(P, `!!document.querySelector('#scList [data-ev="${jam}"]')`)],
    scat: [share, P => ready(P, `!!document.querySelector('#scatView .ak-page') && !document.body.innerText.includes('De stoep')`)],
  };
  const names = process.env.SHOT_VIEWS?.split(',') ?? Object.keys(views);
  for (const dev of [DESKTOP, PHONE]) {
    if (process.env.SHOT_DEVICE && dev.name!==process.env.SHOT_DEVICE) continue;
    for (const theme of ['light', 'dark']) {
      if (process.env.SHOT_THEME && theme!==process.env.SHOT_THEME) continue;
      for (const name of names) {
        const [path, setup] = views[name];
        const anon = name==='scat';
        const P = anon ? await page(base) : A;
        try {
          await P.send('Emulation.setDeviceMetricsOverride', { width: dev.w, height: dev.h, deviceScaleFactor: dev.scale, mobile: dev.mobile });
          await P.send('Emulation.setTouchEmulationEnabled', { enabled: dev.mobile, maxTouchPoints: 5 });
          await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
          await P.go(path);
          if (!anon) await ready(P, `document.querySelector('#whoBtn')?.textContent.includes('Sanne')`);
          if (setup) await setup(P, theme);
          await P.ev(`await document.fonts.ready;document.activeElement?.blur();document.querySelectorAll('.toast,#toast').forEach(t=>t.remove())`);
          await sleep(400);
          const r = await P.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: dev.w, height: dev.h, scale: 1 } });
          const file = join(dir, `${name}-${dev.name}-${theme}.png`);
          fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
          check(true, `${name} ${dev.name} ${theme}`);
        } catch (e) {
          check(false, `${name} ${dev.name} ${theme}: ${e.message.slice(0, 160)}`);
        } finally {
          if (anon) await P.closeTab();
          if (name==='player') await P.ev('document.querySelector("#recAudio")?.pause()');
        }
      }
    }
  }
  finish();
} catch (e) { finish(e) }
