// The ways into the tour and the explanations (I20 F18, design §5), at 390 and 1440.
//   - Anna founds De Wolven: on Vandaag a line in the Kop says her band is
//     still empty and offers Rondleiding (44 px); nothing opens by itself.
//     One tap opens the book. × hides the line with the toast that points
//     at Hulp; it stays away after a reload and on the server.
//   - Hulp in the avatar menu (question mark, hint) opens /hulp: the chapters
//     (Voor jou), Hoe werkt … per domain with a search field ("pot" finds
//     Band → Geld with Ga erheen and Laat het zien), the setting Uitleg bij
//     het eerste bezoek, Wat is nieuw, Probleem melden, Over Akkoord. One
//     column at 390, two at 1440. A tap on a chapter starts it.
//   - Zoeken finds the explanation ("pot") and the chapters ("plannen").
//   - The footer of Ik is a link Hulp en rondleiding to /hulp.
//   - Kees joins as a lid: his line says "Nieuw in De Wolven?" with Alleen het
//     hoognodige. A member who was there before the tour reads "Nieuw: een
//     rondleiding in korte hoofdstukken" once: opened from the line, it goes.
// usage: node test/e2e/hulp.mjs <baseURL> <founder invite> <member invite> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, FOUNDER, KEES, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const today = async p => { await p.go('/vandaag'); await p.until(`return !!document.querySelector('#vToday.active .tkop')`, 10000) };
const line = p => p.ev(`const l=document.querySelector('#vToday.active .tkop #tourLine');if(!l)return null;
  const bs=[...l.querySelectorAll('button')];
  return {text:l.querySelector('.tlText').textContent,buttons:bs.map(b=>b.textContent.trim()).filter(Boolean),small:bs.filter(b=>b.getBoundingClientRect().height<44).length,
    x:!!l.querySelector('.tlX[aria-label]'),compass:!!l.querySelector('.tlIc svg'),wide:document.documentElement.scrollWidth>innerWidth+1,
    inKop:l.parentElement.classList.contains('tkop'),before:l.getBoundingClientRect().bottom<=(document.querySelector('#vToday.active [data-w]')?.getBoundingClientRect().top??1e9)+1}`);
// The last item of a place can be scrolled to and tapped: in view, on top, not under the phone bar (F22).
// Scrolled the way a person does (the wheel or a swipe over the page), not by script: a container that
// cannot scroll by hand (overflow hidden) fails here, where scrollIntoView would still move it.
const reach = async (p, sel) => {
  for (let k = 0; k < 40; k++) {
    const at = await p.ev(`const all=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>{if(!e.getClientRects().length)return false;const d=e.closest('details:not([open])');return !d||e.closest('summary')?.parentElement===d});const e=all[all.length-1];if(!e)return null;
      const r=e.getBoundingClientRect(), nav=document.querySelector('nav.rail')?.getBoundingClientRect(), bottom=nav&&innerWidth<=700&&nav.top>innerHeight/2?nav.top:innerHeight;
      return r.bottom<=bottom-2?null:{x:Math.round(innerWidth/2),y:Math.round(Math.min(bottom,innerHeight)/2)}`);
    if (!at) break;
    await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 400 });
    await sleep(120);
  }
  return reachNow(p, sel);
};
const reachNow = (p, sel) => p.ev(`const all=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>{if(!e.getClientRects().length)return false;const d=e.closest('details:not([open])');return !d||e.closest('summary')?.parentElement===d});const e=all[all.length-1];if(!e)return {none:true};
  await new Promise(r=>setTimeout(r,250));
  const r=e.getBoundingClientRect(), x=r.left+Math.min(r.width/2,20), y=r.top+r.height/2, top=document.elementFromPoint(x,y);
  const nav=document.querySelector('nav.rail')?.getBoundingClientRect(), under=!!nav&&innerWidth<=700&&nav.top>innerHeight/2&&r.bottom>nav.top+1;
  return {ok:r.top>=0&&r.bottom<=innerHeight+1&&!!top&&(top===e||e.contains(top))&&!under,top:r.top,bottom:r.bottom,h:innerHeight,hit:top?.tagName+'#'+(top?.id||'')+'.'+(top?.className?.baseVal??top?.className??'')+' in '+(top?.closest('[id]')?.id||''),under}`);
const typeQ = q => `const i=document.querySelector('#srch input');i.value=${JSON.stringify(q)};i.dispatchEvent(new Event('input',{bubbles:true}))`;

try {
  // ---- Anna founds De Wolven (390) ----
  const A = await page(BASE);
  await A.size(390, 844);
  await A.join(FOUNDER, 'Anna');
  await today(A);
  let l = await A.until(`return document.querySelector('#vToday.active #tourLine')`, 10000) && await line(A);
  check(l?.text.startsWith('Je band is nog leeg.') && l.buttons.includes('Rondleiding') && l.x && l.compass && l.small === 0,
    'a new founder: the line says her band is empty, with Rondleiding (44 px), a compass and ×', l);
  check(l?.inKop && l.before && !l.wide, 'the line stands in the Kop, above the first tile, nothing wider than the phone', l);
  check(await A.ev(`return !document.querySelector('#appTour,#tourBook')`), 'the line starts nothing by itself');
  if (SHOTS) await A.shot(`${SHOTS}/hulp-line-390.png`);
  // One tap from Vandaag: the book.
  await A.ev(`[...document.querySelectorAll('#tourLine button')].find(b=>b.textContent.trim()==='Rondleiding').click()`);
  check(await A.until(`return !!document.querySelector('#tourBook [data-chapter=akkoord]')`, 6000), 'Rondleiding on the line opens the chapters in one tap');
  await A.click('#tourBook [data-close]');
  await A.until(`return !document.querySelector('#tourBook')`, 4000);
  // ×: gone, with the toast pointing at Hulp; it stays gone.
  await A.click('#tourLine .tlX');
  check(await A.until(`return !document.querySelector('#tourLine')&&document.getElementById('toast')?.textContent.includes('De rondleiding staat altijd bij Hulp, achter je avatar.')`, 6000),
    '× hides the line, the toast says where the tour is', await A.ev(`return document.getElementById('toast')?.textContent`));
  check(await A.until(`return (await (await fetch('/api/me/tour')).json()).line?.show===false`, 6000), 'the server keeps × for this membership');
  await A.go('/liedjes'); await today(A);
  check(await A.until(`return !!document.querySelector('#vToday.active [data-w]')`, 8000) && await A.ev(`return !document.querySelector('#tourLine')`), 'after × the line does not come back');

  // ---- Hulp in the avatar menu ----
  await A.click('#whoBtn');
  const item = await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem],.pop.ctx button')].find(b=>b.querySelector('.mi-l')?.firstChild?.textContent.trim()==='Hulp');
    if(!b)return null;const all=[...document.querySelectorAll('.pop.ctx button')].map(x=>x.querySelector('.mi-l')?.firstChild?.textContent.trim());
    return {hint:b.textContent.includes('Rondleiding, uitleg per pagina, wat is nieuw'),icon:!!b.querySelector('svg'),above:all.indexOf('Hulp')<all.indexOf('Probleem melden')&&all.indexOf('Hulp')<all.indexOf('Wat is nieuw'),both:all.includes('Probleem melden')&&all.includes('Wat is nieuw')}`, 6000);
  check(item?.hint && item.icon && item.above && item.both, 'the avatar menu has Hulp with its hint, above Wat is nieuw and Probleem melden (which stay)', item);
  await A.ev(`[...document.querySelectorAll('.pop.ctx button')].find(b=>b.querySelector('.mi-l')?.firstChild?.textContent.trim()==='Hulp').click()`);
  check(await A.until(`return location.pathname.endsWith('/hulp')&&!!document.querySelector('#vHulp.active #hulpTour [data-list=voor-jou] [data-chapter=akkoord]')`, 8000),
    'Hulp opens /hulp with the chapters Voor jou (two taps from any page)');
  const page390 = await A.ev(`const c=[...document.querySelectorAll('#vHulp .hulpcol')];
    return {cols:new Set(c.map(x=>Math.round(x.getBoundingClientRect().left))).size,wide:document.documentElement.scrollWidth>innerWidth+1,
      parts:['#hulpTour','#hulpPlaces','#hulpSetting [data-help-auto]','#hulpMore a[href="/nieuw"]','#hulpMore [data-hulp=problem]','#hulpMore a[href="/over"]'].filter(s=>!document.querySelector(s)),
      groups:[...document.querySelectorAll('#hulpList .hulpgroup h3')].map(h=>h.textContent)}`);
  check(page390.cols === 1 && !page390.wide && page390.parts.length === 0, '390: Hulp is one column with the tour, Hoe werkt …, the setting and the links', page390);
  check(page390.groups.includes('De band') && page390.groups.includes('Ik'), 'Hoe werkt … is grouped per domain', page390.groups);
  // The search field: "pot" finds Band → Geld.
  await A.type('#hulpQ', 'pot');
  const pot = await A.until(`const v=[...document.querySelectorAll('#hulpList .hulpplace')].filter(d=>!d.hidden);
    return v.length?{ids:v.map(d=>d.dataset.place),open:v[0].open,name:v[0].querySelector('summary').textContent,go:v[0].querySelector('[data-go]')?.getAttribute('href'),show:!!v[0].querySelector('[data-show]')}:null`, 4000);
  check(pot?.ids[0] === 'bandPot' && pot.ids.length === 1 && pot.open && pot.name === 'Band → Geld' && pot.go === '/band/geld' && pot.show,
    '"pot" finds Band → Geld, open, with Ga erheen and Laat het zien', pot);
  // Ik → Invalwerk has its explanation too (E92): Laat het zien starts Invallen (15).
  await A.type('#hulpQ', 'invalwerk');
  const dep = await A.until(`const v=[...document.querySelectorAll('#hulpList .hulpplace')].filter(d=>!d.hidden);
    return v.length?{ids:v.map(d=>d.dataset.place),name:v[0].querySelector('summary').textContent,go:v[0].querySelector('[data-go]')?.getAttribute('href')}:null`, 4000);
  check(dep?.ids.includes('ikInvalwerk') && dep.name === 'Ik → Invalwerk' && dep.go === '/ik/invalwerk', '"invalwerk" finds Ik → Invalwerk with Ga erheen', dep);
  await A.type('#hulpQ', 'zzqx');
  check(await A.until(`return !document.getElementById('hulpNone').hidden`, 3000), 'nothing found says so');
  await A.type('#hulpQ', '');
  if (SHOTS) await A.shot(`${SHOTS}/hulp-page-390.png`);
  // The setting Uitleg bij het eerste bezoek: the same as in Ik → Instellingen.
  await A.click('#hulpSetting [data-help-auto="0"]');
  check(await A.until(`return (await (await fetch('/api/me/help')).json()).auto===false`, 6000), 'the setting on Hulp saves the account setting');
  await A.click('#hulpSetting [data-help-auto="1"]');
  await A.until(`return (await (await fetch('/api/me/help')).json()).auto===true`, 6000);
  // A chapter starts from Hulp.
  await A.click('#hulpTour [data-chapter=akkoord]');
  check(await A.until(`return !!document.querySelector('#appTour[data-step^="akkoord."]')`, 10000), 'a tap on a chapter in Hulp starts it');
  await A.ev(`document.querySelector('#appTour [data-later]')?.click()`);
  await A.until(`return !document.querySelector('#appTour')`, 8000);

  // ---- 1440: two columns; Zoeken finds the explanation and the chapters ----
  await A.size(1440, 900);
  await A.go('/hulp');
  await A.until(`return !!document.querySelector('#vHulp.active #hulpTour [data-chapter]')`, 8000);
  const page1440 = await A.ev(`const c=[...document.querySelectorAll('#vHulp .hulpcol')];return {cols:new Set(c.map(x=>Math.round(x.getBoundingClientRect().left))).size,resume:document.querySelector('#hulpResume')?.textContent}`);
  check(page1440.cols === 2, '1440: Hulp is two columns', page1440);
  check(/Verder waar je was/.test(page1440.resume ?? ''), 'Later verder: Hulp offers Verder waar je was', page1440);
  if (SHOTS) await A.shot(`${SHOTS}/hulp-page-1440.png`);
  await A.go('/planner');
  await A.ev(`document.body.focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await A.until(`return !document.getElementById('srch').hidden`, 4000);
  await A.ev(typeQ('pot'));
  check(await A.until(`return !!document.querySelector('#srch a[href="/hulp?uitleg=bandPot"]')`, 4000), 'Zoeken: "pot" finds the explanation of Band → Geld');
  await A.ev(typeQ('plannen'));
  check(await A.until(`return !!document.querySelector('#srch a[href="/hulp?hoofdstuk=plannen"]')`, 4000), 'Zoeken: "plannen" finds the chapter');
  await A.ev(typeQ('pot'));
  await A.until(`return !!document.querySelector('#srch a[href="/hulp?uitleg=bandPot"]')`, 4000);
  await A.click('#srch a[href="/hulp?uitleg=bandPot"]');
  check(await A.until(`return location.pathname.endsWith('/hulp')&&document.getElementById('hulpPlace-bandPot')?.open`, 8000), 'the hit opens Hulp at that explanation, unfolded');

  // ---- Reachability (F22): the last item of Hulp, the chapter list and the line, at 390 and 1440, light and dark ----
  for (const theme of ['light', 'dark']) for (const w of [390, 1440]) {
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/hulp');
    await A.until(`return !!document.querySelector('#vHulp.active #hulpTour [data-chapter]')&&!!document.querySelector('#hulpList .hulpplace')`, 8000);
    const last = await reach(A, '#vHulp.active .hulpcol:last-child .hulpplace > summary, #vHulp.active .hulpcol:first-child #hulpMore .hulplinks > *');
    check(last.ok, `${theme} ${w}: the last item on Hulp scrolls into view and can be tapped, not under the phone bar`, last);
    const lastPlace = await reach(A, '#vHulp.active #hulpList .hulpplace > summary');
    check(lastPlace.ok, `${theme} ${w}: the last Hoe werkt … explanation on Hulp scrolls into view and can be tapped`, lastPlace);
    if (SHOTS) await A.shot(`${SHOTS}/hulp-end-${theme}-${w}.png`);
    await A.ev(`document.querySelector('#hulpTour [data-chapter]')&&window.scrollTo(0,0)`);
    await today(A);
    await A.ev(`(document.querySelector('[data-tour-start]')||document.querySelector('#tourLine button'))?.click()`);
    if (!await A.until(`return !!document.querySelector('#tourBook [data-chapter]')`, 4000)) { await A.go('/hulp'); await A.until(`return !!document.querySelector('#hulpTour [data-chapter]')`, 8000) }
    if (await A.ev(`return !!document.querySelector('#tourBook')`)) {
      await A.ev(`document.querySelectorAll('#tourBook details').forEach(d=>d.open=true)`);
      const book = await reach(A, '#tourBook [data-chapter], #tourBook [data-close]');
      check(book.ok, `${theme} ${w}: the chapter list's last button scrolls into view and can be tapped`, book);
      if (SHOTS) await A.shot(`${SHOTS}/hulp-book-${theme}-${w}.png`);
      await A.ev(`document.querySelector('#tourBook [data-close]')?.click()`);
    } else {
      // The Rondleiding button may have started the first chapter: pause it, then the list is the page's own.
      await A.ev(`document.querySelector('#appTour [data-later]')?.click()`);
      await A.until(`return !document.querySelector('#appTour')`, 4000);
      if (!await A.ev(`return !!document.querySelector('#vHulp.active')`)) { await A.go('/hulp'); await A.until(`return !!document.querySelector('#hulpTour [data-chapter]')`, 8000) }
      const rows = await reach(A, '#vHulp.active #hulpTour .tbRow');
      if (SHOTS) await A.shot(`${SHOTS}/hulp-rows-${theme}-${w}.png`);
      check(rows.ok, `${theme} ${w}: the last chapter on Hulp scrolls into view and can be tapped`, rows);
    }
  }
  await A.send('Emulation.setEmulatedMedia', { features: [] });

  // ---- The footer of Ik ----
  await A.go('/ik');
  const foot = await A.until(`const a=document.querySelector('#vIk.active #ikFoot #ikTour');return a&&{tag:a.tagName,href:a.getAttribute('href'),text:a.textContent.trim()}`, 8000);
  check(foot?.tag === 'A' && foot.href === '/hulp' && foot.text === 'Hulp en rondleiding', 'the footer of Ik is the link Hulp en rondleiding', foot);

  // ---- Kees, a new lid (390) ----
  const K = await page(BASE);
  await K.size(390, 844);
  await K.join(KEES, 'Kees');
  await today(K);
  let k = await K.until(`return document.querySelector('#vToday.active #tourLine')`, 10000) && await line(K);
  check(/^Nieuw in De Wolven\?/.test(k?.text ?? '') && k.buttons.includes('Rondleiding') && k.buttons.includes('Alleen het hoognodige') && k.small === 0,
    'a new lid: "Nieuw in De Wolven?" with Rondleiding and Alleen het hoognodige', k);
  // A member who was there before the tour: "Nieuw: …", once.
  sql(`INSERT OR REPLACE INTO tour_line(account_id, member, existing) SELECT account_id, id, 1 FROM members WHERE display_name='Kees'`);
  await K.go('/liedjes'); await today(K);
  k = await K.until(`return document.querySelector('#vToday.active #tourLine .tlText')?.textContent.startsWith('Nieuw:')`, 10000) && await line(K);
  check(k?.text === 'Nieuw: een rondleiding in korte hoofdstukken.', 'an existing member reads "Nieuw: een rondleiding in korte hoofdstukken."', k);
  await K.ev(`[...document.querySelectorAll('#tourLine button')].find(b=>b.textContent.trim()==='Rondleiding').click()`);
  check(await K.until(`return !!document.querySelector('#tourBook')`, 6000), 'the existing member opens the book from the line');
  await K.click('#tourBook [data-close]');
  await K.go('/liedjes'); await today(K);
  check(await K.until(`return !!document.querySelector('#vToday.active [data-w]')`, 8000) && await K.ev(`return !document.querySelector('#tourLine')`),
    'once: after opening it, the existing member does not see the line again');
  finish();
} catch (e) { finish(e) }
