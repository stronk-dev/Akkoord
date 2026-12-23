// Hoe werkt dit? sits in one consistent spot per place (F22, UX §8 "Hoe werkt
// dit? in a place's head"). For every place, at 390 and 1440, light and dark,
// with the explanation closed: the button is a 44 px icon at the end of the
// place's own head row, or (when that row has no room) an item in the place's
// ⋯ menu. In the head it never wraps the title, never pushes a control to a
// new line, never overlaps anything and never stands between unrelated
// controls (it is the last control of its row). SHOTS: one image per place
// and width and theme, for the visual review.
// usage: node test/e2e/uitlegkijk.mjs <base> <invite (new band)>
import { page, check, finish, sleep } from './cdp.mjs';
import { mkdirSync, appendFileSync } from 'node:fs';

const [base, invite] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const post = (p, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});return r.json().catch(()=>null)`);
const pad = n => String(n).padStart(2, '0');
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };

// Where Hoe werkt dit? is and whether its row still fits.
const probe = p => p.ev(`const h=[...document.querySelectorAll('main .view.active .helpbox')].find(e=>e.getClientRects().length);
  const menu=!!document.querySelector('main .view.active .objmore[data-help]');
  if(!h)return {none:true,menu};
  const b=h.querySelector('.helpbtn')||h, r=b.getBoundingClientRect();
  const row=h.parentElement, kids=[...row.children].filter(e=>e!==h&&e.getClientRects().length&&getComputedStyle(e).position!=='absolute');
  const over=kids.filter(e=>{const k=e.getBoundingClientRect();return k.width>0&&k.height>0&&r.left<k.right-1&&k.left<r.right-1&&r.top<k.bottom-1&&k.top<r.bottom-1}).map(e=>e.tagName+'.'+e.className);
  // Lines of the title and of the row's controls.
  const title=row.querySelector('h1,h2,.objtitle');
  const lines=el=>{if(!el)return 0;const rg=document.createRange();rg.selectNodeContents(el);return new Set([...rg.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top))).size};
  const tops=new Set(kids.filter(e=>e.matches('button,a,.seg,select,input,[role=tablist]')).map(e=>Math.round(e.getBoundingClientRect().top/8)));
  const after=[...row.children].slice([...row.children].indexOf(h)+1).filter(e=>e.getClientRects().length&&e.matches('button,a,.seg'));
  return {mode:h.dataset.mode,inhead:h.classList.contains('inhead'),menu,bw:Math.round(r.width),hgt:Math.round(r.height),off:r.right>innerWidth+1||r.left<-1,
    over,titleLines:lines(title),rowLines:tops.size,between:after.length,label:b.getAttribute('aria-label')||b.textContent.trim(),icon:!!b.querySelector('svg')}`);

try {
  const A = await page(base);
  await A.join(invite, 'Anna');
  const songs = [];
  for (const t of ['Riet langs de rivier', 'Haven bij nacht', 'Mist over het veld'])
    songs.push(await post(A, '/api/songs', { body: `Title: ${t}\nKey: G\n\n[Intro]\nG D\n` }));
  const set = await post(A, '/api/setlists', { name: 'Zaterdag', items: songs.filter(s => s?.id).map(s => ({ song: s.id })) });
  const ev = await post(A, '/api/planner/events', { day: day(3), part: 'avond', kind: 'optreden', start: '20:00', place: 'De Kelder', state: 'optie' });
  await post(A, '/api/planner/events', { day: day(5), part: 'avond', kind: 'repetitie', start: '20:00', place: 'Het Hok', state: 'optie' });
  const PLACES = ['/vandaag', '/liedjes', `/liedjes/${songs[0]?.id}`, '/oefenen', '/grepen', '/setlijsten', `/setlijsten/${set?.id}`, '/agenda', '/planner',
    `/afspraak/${ev?.id ?? ev?.event?.id}`, '/opnames', '/overleg', '/overleg/kanalen', '/band', '/band/leden', '/band/bandpagina', '/band/geld', '/band/podiumplan',
    '/band/spullen', '/band/instellingen', '/band/statistiek', '/ik', '/ik/agenda', '/ik/wiebetaaldwat', '/ik/muzikantkaart', '/ik/instellingen',
    '/scene', '/scene/spelen', '/scene/prikbord', '/scene/pleinen', '/scene/muzikanten', '/scene/bands'];
  for (const theme of ['light', 'dark']) {
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    for (const w of [390, 1440]) {
      await A.size(w, w === 390 ? 844 : 900);
      for (const path of PLACES) {
        await A.go(path);
        await sleep(900);
        const s = await probe(A);
        console.log('PLACE ' + JSON.stringify({ theme, w, path, ...s }));
        if (shots) appendFileSync(`${shots}/kijk-places.jsonl`, JSON.stringify({ theme, w, path, ...s }) + '\n');
        const name = path.replace(/^\//, '').replace(/\/\d+/, '-id').replace(/\//g, '-') || 'root';
        // Where it is: the head, the ⋯ menu, or (a place whose head has no room and no menu) only in Hulp.
        console.log(`WHERE ${theme} ${w} ${path}: ${s.none ? (s.menu ? 'menu' : 'hulp') : s.mode === 'closed' ? (s.inhead ? 'head' : 'ROW') : s.mode}`);
        if (!s.none && s.mode === 'closed') {
          check(s.inhead, `${theme} ${w} ${path}: closed, Hoe werkt dit? stands in the place's head, never on a row of its own`, s);
          if (s.inhead) check(s.bw === 44 && s.hgt === 44 && s.icon && s.label === 'Hoe werkt dit?', `${theme} ${w} ${path}: the same 44 px icon button with its name`, s);
          if (s.inhead) check(!s.over.length && !s.off && s.titleLines <= 1 && s.rowLines <= 1 && s.between === 0,
            `${theme} ${w} ${path}: it wraps no title, pushes nothing to a new line, overlaps nothing and is the last control of its row`, s);
        }
        if (shots) await A.shot(`${shots}/kijk-${name}-${w}-${theme}.png`);
      }
    }
  }
} catch (e) { finish(e); process.exit(1) }
finish();
