// Browser test of touch targets on a touch screen (U88, U78 M4, WCAG 2.5.5, COH-12):
//   - at 390×844, 768×1024 (a tablet on a music stand) and 844×390 (a phone
//     held sideways) with touch emulation (pointer:coarse, hover:none), walk the
//     main pages of the demo band as a lid: Vandaag, Liedjes, a song,
//     Oefenen, Agenda, Overleg, Opnames, a take, Band and Ik;
//   - the top bar is measured as well (SC16): the logo (a link to Vandaag,
//     a div with role=link) and the faces of who is here, one button; the
//     demo's three bandmates stay signed in so the faces show on every page;
//   - every visible button, link, summary, select, tab and checkbox must own
//     a 44×44 square that takes its taps: either its own box is that big, or
//     a hit-area expansion (padding, ::before/::after, a wrapping label)
//     makes it so. The page around each control is sampled every 2 px with
//     elementFromPoint, so a neighbour that covers part of the square counts
//     against it. Past the screen edge counts as the control's (the glass
//     stops a finger too);
//   - the rest of a phone day (O22): Ik → Instellingen (the setting rows'
//     buttons, the filter and the way back from a group), the planner with
//     its quiet events, Agenda → Geweest, the inbox filter, Nieuw kanaal,
//     Scene → Spelen and /avond as a member; signed out the landing page,
//     /avond, /melden, the policy pages, the Uitagenda and the public band
//     page, header and footer links included;
//   - with a mouse (pointer:fine) from 701 px up the controls keep their
//     desktop size (the band menu stays a compact pill, a small button 32 px),
//     at 1440×900 and at 900×700: the bigger hit area is a finger's;
//   - the hints a phone user reads say "tik" and "lang drukken", never
//     "rechtsklik" (the empty werklijst says "tik op een sectiekop"; the
//     song page and Oefenen carry no "rechtsklik" anywhere).
//
// Allowlist (documented, kept small):
//   - inline text links inside prose (an inline <a> in a sentence), as
//     WCAG 2.5.8 exempts them;
//   - controls that are not in the page flow on a phone: the skip link and
//     anything inside a closed or inert part;
//   - ALLOW below: selectors with a reason each.
// TARGETS_OUT=<dir> writes targets.json with every control measured; with
// E2E_SHOTS each walked page is also saved, light, and a few pages dark.
// usage: node test/e2e/targets.mjs <baseURL> <newDemoband> <bin> <db>
import { mkdirSync, writeFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';

const [base, invite, bin, db] = process.argv.slice(2);
const OUT = process.env.TARGETS_OUT || process.env.E2E_SHOTS;
const SHOTS = process.env.E2E_SHOTS;
const SIZES = [[390, 844], [768, 1024], [844, 390]];
const TOUCH = [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }, { name: 'any-pointer', value: 'coarse' }, { name: 'any-hover', value: 'none' }];
async function touch(q, w, h, scheme = 'light') {
  await q.size(w, h);
  await q.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await q.send('Emulation.setEmulatedMedia', { features: [...TOUCH, { name: 'prefers-color-scheme', value: scheme }] });
}
async function mouse(q, w, h, scheme = 'light') {
  await q.size(w, h);
  await q.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await q.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
}
const slug = s => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const shot = async (q, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await sleep(150); await q.shot(`${SHOTS}/targets-${slug(name)}.png`) } };

// Each entry: a selector and why it may stay under 44 px on a phone.
const ALLOW = [
  ['#bReady .brline a', 'Band → readiness names the songs still to practise inline in one line ("Nog oefenen: A, B"), like text links in a sentence'],
  ['.verloop .vlb', 'a block of the set\'s tempo curve is as wide as the song is long: the size is the data (WCAG 2.5.8, essential); the audit crawler exempts it too'],
];

const MEASURE = `
  const ALLOW = ${JSON.stringify(ALLOW.map(a => a[0]))};
  const SEL = 'button,a[href],summary,select,[role=button],[role=tab],[role=menuitem],input[type=checkbox],input[type=radio],#logo';
  document.getElementById('tip')?.setAttribute('hidden','');
  const label = el => (el.getAttribute('aria-label') || el.textContent || el.title || el.id || el.name || el.localName).replace(/\\s+/g,' ').trim().slice(0,40);
  const path = el => { const p=[]; for(let e=el;e&&e!==document.body&&p.length<4;e=e.parentElement){ p.unshift(e.id?'#'+e.id:e.localName+(e.classList[0]?'.'+e.classList[0]:'')); if(e.id)break } return p.join('>') };
  // An inline link inside a sentence: text of its own around it (WCAG 2.5.8 exempts it).
  const prose = el => {
    if (el.localName!=='a' || getComputedStyle(el).display!=='inline') return false;
    return [...(el.parentElement?.childNodes ?? [])].some(n => n.nodeType === 3 && /\\p{L}{2}/u.test(n.textContent));
  };
  const shown = el => {
    if (!el.getClientRects().length || el.disabled || el.closest('[inert],[hidden],[aria-hidden=true]')) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility==='hidden' || cs.pointerEvents==='none' || +cs.opacity===0) return false;
    if (el.matches('input') && cs.opacity < 0.05) return false;
    return true;
  };
  const owns = (el, h) => {
    if (!h) return false;
    if (h===el || el.contains(h)) return true;
    const l = h.closest('label'); if (l && (l.control===el || l.contains(el))) return true;
    return false;
  };
  const rows = [];
  for (const el of document.querySelectorAll(SEL)) {
    if (!shown(el)) continue;
    // A checkbox inside its label: the label is the target.
    if (el.matches('input') && el.closest('label')?.matches(SEL)) continue;
    const allowed = ALLOW.find(s => el.matches(s)) || (prose(el) ? 'prose link' : '');
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.left >= innerWidth || r.bottom <= 0 || r.top >= innerHeight) continue; // off screen (skip link)
    // Sample 44 px around the control every 2 px and look for a 44×44 square that is all its own
    // (22 samples in a row: 42 px between the first and the last, so a 44 px area always holds them).
    const S = 2, P = 44, K = 22, nx = Math.floor((r.width + 2*P) / S) + 1, ny = Math.floor((r.height + 2*P) / S) + 1;
    let best = 0; const foreign = new Map();
    if (r.width >= 43.5 && r.height >= 43.5) best = K;
    else {
      const dp = new Uint16Array(nx * ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = r.left - P + i*S, y = r.top - P + j*S;
        let o = true;
        if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) { // past the screen edge counts as the control's
          const h = document.elementFromPoint(x, y);
          o = owns(el, h);
          if (!o) { const k = h ? path(h).split('>').slice(-2).join('>') : 'none'; foreign.set(k, (foreign.get(k) ?? 0) + 1) }
        }
        const v = o ? 1 + Math.min(j ? dp[(j-1)*nx+i] : 0, i ? dp[j*nx+i-1] : 0, i && j ? dp[(j-1)*nx+i-1] : 0) : 0;
        dp[j*nx+i] = v; if (v > best) best = v;
      }
    }
    const lost = [...foreign].sort((a, b) => b[1] - a[1]).slice(0, 3).map(f => f[0]);
    rows.push({ label: label(el), path: path(el), w: Math.round(r.width), h: Math.round(r.height), side: Math.min(44, (best - 1) * S), lost, ok: best >= K, allowed });
  }
  return rows;
`;

async function run() {
  const p = await page(base);
  const { song, pages: mates } = await seedDemo(p, base, invite, bin, db, { keep: true }); // the bandmates stay online: the faces in the top bar are measured too
  const others = Object.values(mates).filter(q => q !== p);
  // A background tab in headless Chrome hides and soon stops counting as here (live.ts): the bandmates' tabs, and this one,
  // stay visible, as people who have Akkoord open in front of them (the same override as presence.mjs).
  const VISIBLE = `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});`;
  for (const q of [p, ...others]) await q.send('Page.addScriptToEvaluateOnNewDocument', { source: VISIBLE });
  for (const q of others) await q.go('/liedjes'); // each bandmate on a page of the band, its stream open
  await p.go('/');
  const seen = await p.until(`return !document.getElementById('here').hidden`, 15000);
  if (!seen) console.log('diag:', JSON.stringify(await Promise.all(others.map(q => q.ev(`return {hidden:document.hidden,path:location.pathname,me:document.body.dataset.tier}`)))));
  check(seen, 'setup: the bandmates show in the top bar', await p.ev(`return document.getElementById('here').outerHTML.slice(0,200)`));
  const take = (await p.ev(`return (await (await fetch('/api/recordings')).json())`)).find(r => r.take && r.song === song)?.id;
  check(take, 'setup: a published take of the song', take);
  const pages = [
    ['Vandaag', '/', `return document.getElementById('vToday').classList.contains('active')&&!!document.querySelector('#vToday .tkop')`],
    ['Liedjes', '/liedjes', `return document.getElementById('vSongs').classList.contains('active')&&!!document.querySelector('#vSongs .song, #vSongs [data-id]')`],
    ['Liedje', `/liedjes/${song}`, `return document.getElementById('vSongs').classList.contains('active')&&!!document.getElementById('sTitle')?.textContent.trim()&&!!document.querySelector('#pages *')`],
    ['Oefenen', '/oefenen', `return !!document.getElementById('prGrips')`],
    ['Agenda', '/agenda', `return document.getElementById('vAgenda').classList.contains('active')&&!!document.querySelector('#agList')`],
    ['Overleg', '/overleg', `return !!document.querySelector('#tConv li[data-c], #vTalk .tkside .tch')`],
    ['Opnames', '/opnames', `return !!document.querySelector('#rList .rl-sh, #rList li, #rList .rs-row, #rList .rl-empty')`],
    ['Take', `/opnames/${take}`, `return document.getElementById('vRec')?.classList.contains('active')&&!!document.querySelector('#vRec button')`],
    ['Band', '/band', `return document.getElementById('vBand')?.classList.contains('active')&&!!document.querySelector('#vBand button, #vBand a')`],
    ['Ik', '/ik', `return document.getElementById('vIk').classList.contains('active')&&!!document.querySelector('#vIk button, #vIk a')`],
  ];
  const active = `return (document.querySelector('.view.active')?.innerText.trim().length ?? 0)>20`;
  pages.push(
    ['Planner', '/planner', `return !!document.querySelector('.view.active .pp, .view.active .pday')`],
    ['Agenda → Geweest', '/agenda/geweest', active],
    ['Overleg → Inbox', '/overleg/inbox', `return !!document.querySelector('#vTalk .tkside .tch')&&(document.querySelector('#vTalk')?.innerText.length??0)>40`],
    ['Nieuw kanaal', '/overleg/nieuw', `return !!document.querySelector('#tNew input')`],
    ['Ik → Instellingen', '/ik/instellingen', `return !!document.querySelector('.view.active .srbtn')&&!!document.getElementById('ikFilter')`],
    ['Ik → Instellingen, een groep', '/ik/instellingen', `return !!document.querySelector('.view.active .srbtn')`,
      async () => { await p.ev(`document.querySelector('.view.active a[data-jump]:not(.sgback):not([data-jump=""])')?.click()`); await p.until(`return !!document.querySelector('.view.active .sgback')?.offsetWidth`, 4000) }],
    ['Band → Leden', '/band/leden', active],
    ['Scene → Spelen', '/scene/spelen', active],
    ['Avond (lid)', '/avond', active],
  );
  const all = {};
  for (const [w, h] of SIZES) {
  await touch(p, w, h);
  for (const [page0, path, ready, then] of pages) {
    const name = w === 390 ? page0 : `${page0} ${w}×${h}`;
    await p.go(path);
    check(await p.until(ready, 9000), `${name}: the page opens at ${w}×${h}`, await p.ev(`return location.pathname`));
    // A fresh page hears who is here a moment after its stream opens: wait for the faces (where the top bar shows).
    // Below 601 px Samen takes the faces' place once a bandmate is here (app.html; who is here is then in the Samen menu).
    const bar = await p.until(`const t=document.querySelector('body>.top'),v=e=>!!e&&e.offsetWidth>0;return !t.offsetWidth?'none':v(document.getElementById('samen'))?'samen':v(document.getElementById('here'))?'here':''`, 10000);
    if (then) await then();
    await sleep(500);
    const rows = await p.ev(MEASURE);
    all[name] = rows;
    // The top bar's own targets are in the walk (SC16): the logo, and the faces once a bandmate is here.
    const top = rows.filter(r => /^#(logo|here)$/.test(r.path));
    if (bar !== 'none') check(top.some(r => r.path === '#logo') && (bar === 'samen' ? rows.some(r => r.path.endsWith('#samen') && r.ok) : top.some(r => r.path === '#here')), `${name}: the logo is measured, and who is here (the faces, or Samen in their place)`, { bar, top });
    const bad = rows.filter(r => !r.ok && !r.allowed);
    // One line per control that is too small, so a long list stays readable.
    for (const r of bad) check(false, `${name}: ${r.path} “${r.label}” ${r.w}×${r.h}, at most ${r.side}×${r.side} its own (next to ${r.lost.join(', ')})`);
    check(rows.length > 3 && bad.length === 0, `${name}: every control takes a 44×44 tap (${rows.length} measured, ${rows.filter(r => r.allowed).length} allowed, ${bad.length} too small)`);
    if (name === 'Oefenen' || name === 'Liedje') {
      const said = await p.ev(`return [...document.querySelectorAll('[data-tip]')].map(e=>e.dataset.tip).concat(document.querySelector('.view.active')?.innerText??'').join(' ')`);
      check(!/rechtsklik/i.test(said), `${name}: no "rechtsklik" for a phone user`, said.match(/.{0,40}rechtsklik.{0,40}/i)?.[0]);
    }
    await p.ev(`scrollTo(0,0);document.querySelector('.view.active')?.scrollTo?.(0,0)`);
    await shot(p, `${page0}-${w}x${h}-light`);
  }
  }
  // Signed out: the landing page, the organiser's form, the report form, the policy pages, the
  // Uitagenda and the public band page (their header and footer links are controls too).
  await p.ev(`await fetch('/api/band/page',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({public:{on:true,bio:true,takes:true,gigs:true}})})`);
  const slug = await p.ev(`return (await (await fetch('/api/band/page')).json())?.page?.public?.slug||''`);
  check(slug, 'setup: the band page is public', slug);
  const out = await page(base);
  const text = `return document.body.innerText.trim().length>40`;
  const outside = [
    ['Landing', '/', `return !!document.querySelector('.lnd')&&document.body.innerText.trim().length>40`],
    // Without anyone taking requests on this server, /avond opens on the door (ask a band yourself).
    ['Avond (bezoeker)', '/avond', `return !!document.getElementById('avForm')||!!document.getElementById('avConsent')||(document.getElementById('avWrap')?.innerText.trim().length>40)`],
    ['Melden', '/melden', `return !!document.querySelector('input[type=radio]')`],
    ['Privacy', '/privacy', `return !!document.getElementById('policy')`],
    ['Cookies', '/cookies', `return !!document.getElementById('policy')`],
    ['Uitagenda', '/uitagenda', text],
    ['Bandpagina', `/p/${slug}`, text],
  ];
  for (const [w, h] of SIZES) {
  await touch(out, w, h);
  for (const [page0, path, ready] of outside) {
    const name = w === 390 ? page0 : `${page0} ${w}×${h}`;
    await out.go(path);
    check(await out.until(ready, 9000), `${name}: the page opens at ${w}×${h}, signed out`, await out.ev(`return location.pathname`));
    await sleep(400);
    const rows = await out.ev(MEASURE);
    all[name] = rows;
    const bad = rows.filter(r => !r.ok && !r.allowed);
    for (const r of bad) check(false, `${name}: ${r.path} “${r.label}” ${r.w}×${r.h}, at most ${r.side}×${r.side} its own (next to ${r.lost.join(', ')})`);
    check(rows.length > 1 && bad.length === 0, `${name}: every control takes a 44×44 tap (${rows.length} measured, ${rows.filter(r => r.allowed).length} allowed, ${bad.length} too small)`);
    if (w !== 390) { await out.ev(`scrollTo(0,0)`); await shot(out, `${page0}-${w}x${h}-light`) }
  }
  }
  // With a mouse from 701 px up the look stays: the band menu a compact pill, a setting row's small button 32 px,
  // a small button in a toolbar 32 px; the same page with a finger at that width takes 44 px taps (COH-12).
  for (const [w, h] of [[1440, 900], [900, 700]]) {
    await mouse(p, w, h);
    await p.go('/ik/instellingen');
    await p.until(`return !!document.querySelector('.view.active .srbtn')`, 9000);
    const desk = await p.ev(`const h=s=>{const e=document.querySelector(s);return e?Math.round(e.getBoundingClientRect().height):0};return {band:h('#bandBtn'),row:h('.view.active .srbtn'),filter:h('#ikFilter')}`);
    check(desk.band > 0 && desk.band < 40 && desk.row > 0 && desk.row <= 34, `at ${w} with a mouse the band menu and a setting row's small button keep their desktop size`, desk);
    await touch(p, w, h);
    await p.go('/ik/instellingen');
    await p.until(`return !!document.querySelector('.view.active .srbtn')`, 9000);
    const finger = await p.ev(`const h=s=>{const e=document.querySelector(s);return e?Math.round(e.getBoundingClientRect().height):0};return {row:h('.view.active .srbtn')}`);
    check(finger.row >= 44, `at ${w} with a finger a setting row's small button is 44 px`, finger);
  }
  // Light and dark at every size, mouse at 1440, for the visual review (no measuring).
  if (SHOTS) for (const scheme of ['light', 'dark']) for (const [w, h, fine] of [...SIZES, [1440, 900, true]]) {
    if (fine) await mouse(p, w, h, scheme); else await touch(p, w, h, scheme);
    if (scheme === 'light' && !fine) continue; // walked above
    for (const [page0, path, ready] of pages.filter(x => ['Vandaag', 'Liedje', 'Agenda', 'Opnames', 'Ik', 'Ik → Instellingen', 'Planner', 'Overleg'].includes(x[0]))) {
      await p.go(path); await p.until(ready, 9000); await sleep(400);
      await shot(p, `${page0}-${w}x${h}-${scheme}`);
    }
  }
  await touch(p, 390, 844);
  // The faces themselves, where a phone shows them (601 to 700 px): one 44 px target (SC16).
  await p.size(650, 900); await p.go('/');
  check(await p.until(`return document.getElementById('here').offsetWidth>0`, 10000), 'Vandaag 650: the faces of who is here show in the top bar');
  const wide = (await p.ev(MEASURE)).filter(r => /^#(logo|here)$/.test(r.path));
  check(wide.length === 2 && wide.every(r => r.ok), 'Vandaag 650: the logo and the faces each take a 44×44 tap', wide);
  await p.size(390, 844);
  // The empty werklijst speaks touch (U78: "of rechtsklik op een sectie").
  const work = (await p.ev(`return (await (await fetch('/api/practice')).json())`))?.work ?? [];
  for (const w of work.filter(w => !w.done)) await p.ev(`await fetch('/api/practice/work/${w.id}',{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
  await p.go('/oefenen');
  const empty = await p.until(`return document.querySelector('#vPrac .empty')?.textContent`, 6000);
  check(empty && /tik op een sectiekop/i.test(empty) && !/rechtsklik/i.test(empty), 'Oefenen: the empty werklijst says "tik op een sectiekop" on touch (the header opens the section panel with Werklijst)', empty);
  if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/targets.json`, JSON.stringify(all, null, 1)) }
}
try { await run(); finish() } catch (e) { finish(e) }
