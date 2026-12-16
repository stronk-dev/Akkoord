// Browser test: at the common desktop sizes (1366, 1536, 1920 wide) every
// main page uses its space: the content is centred or fills the area, never a
// narrow column hugging the left with the right side empty. Screenshots with
// SHOT_DIR.
// usage: node test/e2e/widescreen.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);

const SIZES = [[1366, 768], [1536, 864], [1920, 1080]];
const PAGES = ['/liedjes', '/setlijsten', '/planner', '/oefenen', '/opnames', '/overleg', '/scene', '/scene/prikbord', '/scene/muzikanten', '/scene/bands', '/grepen', '/band', '/band/leden', '/band/instellingen', '/ik', '/ik/instellingen'];
// Where the content sits inside the active view: the outermost left and right
// edges of anything visible that is narrower than the view itself.
const MEASURE = `const v=[...document.querySelectorAll('[id^=v].active')].find(e=>e.getBoundingClientRect().width>500)||document.body;
  const vb=v.getBoundingClientRect(); let L=1e9,R=0;
  for (const e of v.querySelectorAll('*')) { if (!e.offsetParent||e.closest('dialog,.toast,[hidden]')) continue; const r=e.getBoundingClientRect(); if (r.width<4||r.height<4||r.width>=vb.width-2||r.bottom<0||r.top>innerHeight) continue; L=Math.min(L,r.left); R=Math.max(R,r.right) }
  return {view:v.id||v.className, left:Math.round(L-vb.left), right:Math.round(vb.right-R), width:Math.round(vb.width)}`;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Wiede');
  const out = [];
  for (const [w, h] of SIZES) {
    await A.size(w, h);
    for (const p of PAGES) {
      await A.go(p); await sleep(700);
      const m = await A.ev(MEASURE);
      out.push([w, p, m]);
      if (process.env.SHOT_DIR) await A.shot(`${process.env.SHOT_DIR}/wide-${w}${p.replaceAll('/', '-')}.png`);
    }
  }
  for (const [w, p, m] of out) console.log('WIDE', w, p, JSON.stringify(m));
  for (const [w, p, m] of out) check(m && m.right - m.left < Math.max(200, m.width * 0.15), `${p} at ${w}: not a column hugging the left (left ${m?.left}px, right ${m?.right}px empty)`, m);
} catch (e) { finish(e) }
finish();
