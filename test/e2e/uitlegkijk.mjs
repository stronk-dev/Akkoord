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
  const mb=[...document.querySelectorAll('main .view.active [data-help]:not(.helpbox *)')].find(e=>e.getClientRects().length&&e.matches('button'));
  const menu=!!mb, why=document.querySelector('main')?.dataset.helpAt||'';
  if(mb)mb.dataset.kijkMenu='1';
  if(!h)return {none:true,menu,why};
  const b=h.querySelector('.helpbtn')||h, r=b.getBoundingClientRect();
  const row=h.parentElement, kids=[...row.children].filter(e=>e!==h&&e.getClientRects().length&&getComputedStyle(e).position!=='absolute');
  const over=kids.filter(e=>{const k=e.getBoundingClientRect();return k.width>0&&k.height>0&&r.left<k.right-1&&k.left<r.right-1&&r.top<k.bottom-1&&k.top<r.bottom-1}).map(e=>e.tagName+'.'+e.className);
  // Lines of the title and of the row's controls.
  const title=row.querySelector('h1,h2,.objtitle');
  const lines=el=>{if(!el)return 0;const rg=document.createRange();rg.selectNodeContents(el);return new Set([...rg.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top))).size};
  // Every control stays on its line: the tops with the button and without it (a head that wraps by design, as
  // Statistiek's Gespeeld markeren on a phone, keeps its lines; the button never adds or moves one).
  const ctl=kids.filter(e=>e.matches('button,a,.seg,select,input,[role=tablist]'));
  const topsNow=ctl.map(e=>Math.round(e.getBoundingClientRect().top));
  h.style.display='none';const topsOff=ctl.map(e=>Math.round(e.getBoundingClientRect().top));h.style.display='';
  const moved=topsNow.filter((y,i)=>Math.abs(y-topsOff[i])>6).length;
  // Last on its own line: no control after it on the same line.
  const after=[...row.children].slice([...row.children].indexOf(h)+1).filter(e=>e.getClientRects().length&&e.matches('button,a,.seg')&&Math.abs(e.getBoundingClientRect().top+e.getBoundingClientRect().height/2-(r.top+r.height/2))<r.height/2);
  return {mode:h.dataset.mode,inhead:h.classList.contains('inhead'),menu,bw:Math.round(r.width),hgt:Math.round(r.height),off:r.right>innerWidth+1||r.left<-1,
    over,titleLines:lines(title),moved,between:after.length,why,label:b.getAttribute('aria-label')||b.textContent.trim(),icon:!!b.querySelector('svg')}`);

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
        console.log(`WHERE ${theme} ${w} ${path}: ${s.none ? (s.menu ? 'menu' : 'hulp') : s.mode === 'closed' ? (s.inhead ? 'head' : 'ROW') : s.mode} (${s.why})`);
        if (!s.none && s.mode === 'closed') {
          check(s.inhead, `${theme} ${w} ${path}: closed, Hoe werkt dit? stands in the place's head, never on a row of its own`, s);
          if (s.inhead) check(s.bw === 44 && s.hgt === 44 && s.icon && s.label === 'Hoe werkt dit?', `${theme} ${w} ${path}: the same 44 px icon button with its name`, s);
          if (s.inhead) check(!s.over.length && !s.off && s.titleLines <= 1 && s.moved === 0 && s.between === 0,
            `${theme} ${w} ${path}: it wraps no title, pushes nothing to a new line, overlaps nothing and is the last control of its row`, s);
        }
        // One way in (F24, UX §4n2): no second "Hoe werkt …" control of the page's own beside Hoe werkt dit?.
        const twin = await A.ev(`return [...document.querySelectorAll('main .view.active button, main .view.active a')].filter(e=>e.getClientRects().length&&!e.closest('.helpbox,#helpCard')&&/^Hoe werkt/.test((e.getAttribute('aria-label')||e.textContent||'').trim())).map(e=>e.id||e.className)`);
        check(!twin.length, `${theme} ${w} ${path}: one way to the explanation, no second Hoe werkt … control`, twin);
        // In the ⋯ menu: the menu shows Hoe werkt dit? as an item, and it opens the explanation (F23).
        if (s.none && s.menu) {
          await A.ev(`document.querySelector('[data-kijk-menu]').click()`);
          const item = await A.until(`return [...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.trim()==='Hoe werkt dit?')?'1':''`, 4000);
          check(!!item, `${theme} ${w} ${path}: the ⋯ menu has Hoe werkt dit?`, s.why);
          if (item) await A.ev(`[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.trim()==='Hoe werkt dit?').scrollIntoView({block:'nearest'})`);
          if (shots && item) await A.shot(`${shots}/kijk-${name}-${w}-${theme}-menu.png`);
          if (item) {
            await A.ev(`[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.trim()==='Hoe werkt dit?').click()`);
            check(!!await A.until(`return document.querySelector('main .view.active #helpCard')?'1':''`, 4000), `${theme} ${w} ${path}: Hoe werkt dit? in the menu opens the explanation`);
            await A.ev(`document.querySelector('main .view.active #helpCard [data-help=got]')?.click()`);
            await sleep(300);
          } else await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
        }
        if (shots) await A.shot(`${shots}/kijk-${name}-${w}-${theme}.png`);
      }
    }
  }
  // The Uitagenda (F24): its own ⓘ and intro are gone; their words are in its one explanation, opened from
  // the head or the ⋯ menu, whichever UX §4n2 picks at that width.
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/scene/spelen'); await sleep(900);
    check(await A.ev(`return !document.getElementById('scInfoBtn')&&!document.getElementById('scIntro')`), `${w} Uitagenda: no ⓘ and no intro line of its own`);
    const s = await probe(A);
    if (!s.none && s.mode === 'closed') await A.ev(`(document.querySelector('main .view.active .helpbox .helpbtn')||document.querySelector('main .view.active .helpbox')).click()`);
    else if (s.none && s.menu) {
      await A.ev(`document.querySelector('[data-kijk-menu]').click()`);
      await A.until(`return [...document.querySelectorAll('[role=menuitem]')].some(b=>b.textContent.trim()==='Hoe werkt dit?')`, 4000);
      await A.ev(`[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.trim()==='Hoe werkt dit?').click()`);
    }
    check(!!await A.until(`const c=document.querySelector('main .view.active #helpCard');return c&&/Ik kom/.test(c.textContent)&&/volgt/.test(c.textContent)?'1':''`, 4000), `${w} Uitagenda: Hoe werkt dit? (${s.none ? 'menu' : 'head'}) explains Ik kom and the bands you follow first`);
    if (shots) await A.shot(`${shots}/f24-uitagenda-help-${w}.png`);
    await A.ev(`document.querySelector('main .view.active #helpCard [data-help=got]')?.click()`); await sleep(300);
  }
} catch (e) { finish(e); process.exit(1) }
finish();
