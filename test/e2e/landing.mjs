// Browser test of the signed-out landing page (docs/UX.md §3, J63): one long
// page with a sticky bar. At 390 and 1440, light and dark: every section
// anchor is there, Inloggen stays in view while scrolling (and opens the
// dialog), the example buttons change state on a tap (and on Enter), the
// sample sheet shows only made-up syllables and no song text of the band, nothing is
// requested from another origin, nothing overflows sideways. Server facts:
// the next public gigs appear with a seeded public gig and the block goes
// away without one; Band aanvragen follows the requests pause; the operator's
// name shows once set. The FAQ names the groups Akkoord does not serve yet and
// invites them to talk only when the operator set a contact. The musician door leads to the musician-invite explanation;
// the fan door to the public pages, with the place's name (P0-45).
// Motion only without prefers-reduced-motion.
// usage: node test/e2e/landing.mjs <baseURL> <invite> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep, listeners } from './cdp.mjs';
const [BASE, INV, BIN, DB] = process.argv.slice(2);
const admin = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const SECTIONS = ['lnd-band', 'lnd-week', 'lnd-doet', 'lnd-rollen', 'lnd-scene', 'lnd-erbij', 'lnd-afspraken', 'lnd-zelf', 'lnd-vragen'];
const LYRIC = 'Zilveren maan boven het stille water';
const SCAT = /^(da|dum|ba|na|du|wa|dei|oh|la|di|ba-da|du-wa|,)+$/;

// Every request a page sends (CDP Network), by session.
const sent = new Map();
listeners.add(m => { if (m.method === 'Network.requestWillBeSent') { const a = sent.get(m.sessionId) ?? []; a.push(m.params.request.url); sent.set(m.sessionId, a) } });

async function landing(P) {
  await P.go('/');
  return P.until(`return document.getElementById('vLanding')?.classList.contains('active')&&!!document.getElementById('lnd-vragen')`, 8000);
}
// Wait for the three server facts to land (the page draws first, then patches).
const settled = P => P.until(`return performance.getEntriesByType('resource').filter(e=>/\\/api\\/(about|band-requests\\/form|uitagenda)$/.test(new URL(e.name).pathname)).length>=3`, 6000);

try {
  // ---------- a band with a song text and, later, a public gig ----------
  const A = await newPage(BASE);
  await A.join(INV, 'Noor');
  await call(A, 'POST', '/api/songs', { body: `Title: Maanlied\n\n[Couplet]\nC   G\n${LYRIC}` });
  const id = /^(\d+)\s/m.exec(admin('list', '-q', 'Noor').split('\n').slice(1).find(l => l.includes('Noor')) ?? '')?.[1];
  admin('grant', '-account', id);

  // ---------- the layout at each width and theme ----------
  const L = await newPage(BASE);
  await L.send('Network.enable');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    for (const scheme of ['light', 'dark']) {
      const tag = `${w} ${scheme}`;
      await L.size(w, h);
      await L.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
      if (w === 390) await L.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      check(await landing(L), `${tag}: the landing page`);
      await settled(L);
      check(await L.ev(`return /live/i.test(document.querySelector('#lnd-scene .lead').textContent)&&/live/i.test(document.querySelector('#vLanding .side:last-child ul').textContent)`),`${tag}: the Scene explains live shows and going live`);
      // C16: the Aanhang role is the inner circle (partners, family, close friends), never fans.
      check(await L.ev(`const t=document.getElementById('vLanding').textContent;return t.includes('Partner, familie of goede vriend')&&!t.includes('vriend of fan')`), `${tag}: Aanhang is the inner circle on the landing page`);
      const bg = await L.ev(`return getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number)[0]`);
      check(scheme === 'dark' ? bg < 60 : bg > 200, `${tag}: the theme follows the system`, bg);
      const missing = await L.ev(`return ${JSON.stringify(SECTIONS)}.filter(id=>{const e=document.getElementById(id);return !e||!e.closest('#vLanding')})`);
      check(missing.length === 0, `${tag}: every section anchor exists`, missing);
      check(await L.ev(`const chips=[...document.querySelectorAll('#vLanding [data-sec]')].filter(a=>a.offsetWidth);return chips.length===9&&new Set(chips.map(a=>Math.round(a.getBoundingClientRect().top))).size===1&&chips.every((a,i)=>a.scrollWidth<=a.clientWidth+1&&(i===0||a.getBoundingClientRect().left>=chips[i-1].getBoundingClientRect().right-1))&&document.querySelector('#vLanding .bar').getBoundingClientRect().height<=110`), `${tag}: nine section chips in one row of the bar`,
        await L.ev(`return [document.querySelector('#vLanding .bar').getBoundingClientRect().height,[...document.querySelectorAll('#vLanding [data-sec]')].filter(a=>a.offsetWidth).map(a=>Math.round(a.getBoundingClientRect().top))]`));
      check(await L.ev(`return !document.querySelector('header.top')?.offsetWidth&&!document.querySelector('nav.rail')?.offsetWidth`), `${tag}: no app header or rail over the page`);
      // Inloggen in view at every section, while the page scrolls.
      const hidden = [];
      for (const s of ['top', ...SECTIONS, 'bottom']) {
        await L.ev(`const v=document.getElementById('vLanding');${s === 'top' ? "v.scrollTo({top:0,behavior:'instant'})" : s === 'bottom' ? "v.scrollTo({top:v.scrollHeight,behavior:'instant'})" : `document.getElementById('${s}').scrollIntoView({block:'start',behavior:'instant'})`}`);
        await sleep(80);
        const ok = await L.ev(`const b=document.getElementById('lndBarLogin'),r=b.getBoundingClientRect();if(!r.width||r.top<0||r.bottom>innerHeight||r.right>innerWidth)return false;const e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!e&&b.contains(e)`);
        if (!ok) hidden.push(s);
      }
      check(hidden.length === 0, `${tag}: Inloggen stays visible while scrolling`, hidden);
      check(await L.ev(`const v=document.getElementById('vLanding');return v.scrollTop>1000`), `${tag}: the page is long and scrolls`);
      await L.ev(`document.getElementById('lnd-erbij').scrollIntoView({block:'start',behavior:'instant'})`);
      check(await L.until(`return [...document.querySelectorAll('#vLanding [data-sec].on')].filter(a=>a.offsetWidth).map(a=>a.dataset.sec).join()==='lnd-erbij'`, 3000), `${tag}: the chip of the section in view is lit`);
      await L.ev(`document.getElementById('vLanding').scrollTo({top:0,behavior:'instant'})`);
      check(await L.until(`return !document.querySelector('#vLanding [data-sec].on')`, 3000), `${tag}: back at the top, no chip is lit`);
      const over = await L.ev(`const v=document.getElementById('vLanding');const wide=[...v.querySelectorAll('*')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+1&&!e.closest('.chips,.chipsM,.term')}).slice(0,5).map(e=>e.className||e.tagName);return {doc:document.documentElement.scrollWidth-innerWidth,view:v.scrollWidth-v.clientWidth,wide}`);
      check(over.doc <= 1 && over.view <= 1 && over.wide.length === 0, `${tag}: no horizontal overflow`, over);
      // Groups not served yet (E99): said plainly, a small group may start as a band, no route without a contact.
      const groups = `const d=document.getElementById('lnd-q-groepen');if(!d)return 'missing';d.open=true;d.scrollIntoView({block:'center',behavior:'instant'});
        const t=d.textContent,r=d.getBoundingClientRect(),talk=document.getElementById('lndGroupsTalk'),q=d.querySelector('summary').textContent;
        const out={inFaq:!!d.closest('#lnd-vragen .faq'),q,miss:['akkoorden boven de tekst','harmonie','fanfare','orkest','koren','rooster','klanten','dweilorkest'].filter(x=>!t.includes(x)),talk:talk?talk.hidden:'none',fit:r.left>=0&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1};d.open=false;return out`;
      const g = await L.ev(groups);
      check(g.inFaq && /koor/.test(g.q) && g.miss.length === 0 && g.talk === true && g.fit, `${tag}: the FAQ says which groups Akkoord does not serve yet, without a route while no contact is set`, g);
      if (SHOTS) {
        for (const s of ['top', 'lnd-doet', 'lnd-rollen', 'lnd-erbij', 'lnd-afspraken']) {
          await L.ev(`const v=document.getElementById('vLanding');${s === 'top' ? "v.scrollTo({top:0,behavior:'instant'})" : `document.getElementById('${s}').scrollIntoView({block:'start',behavior:'instant'})`}`);
          await sleep(250);
          await L.shot(`${SHOTS}/landing-${w}-${scheme}-${s}.png`);
        }
      }
    }
    // The flip cards: a tap shows the second state and hides the first; another tap flips back.
    // (Reduced motion here only so scrolling is instant and the tap lands where measured.)
    await L.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await L.ev(`document.getElementById('lnd-doet').scrollIntoView({block:'start',behavior:'instant'})`);
    check(await L.ev(`const group=document.querySelector('#lnd-doet details.examples');return group.open===(innerWidth>=1000)&&group.querySelectorAll('.dm').length===7&&[...document.querySelectorAll('#lnd-doet .wrap>.dgrid>.dm')].filter(e=>e.offsetWidth).map(e=>e.id).join()==='lnd-ex-samen,lnd-ex-takes,lnd-ex-parts'`), `${w}: follow a rehearsal through to home practice`);
    await L.click('[data-how="grip"]');
    check(await L.until(`const el=document.getElementById('lnd-ex-grip');return el.offsetWidth>0&&el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().top<innerHeight`), `${w}: the week opens a collapsed example`);
    const cards = await L.ev(`return [...document.querySelectorAll('#lnd-doet .demoSwitch')].map(b=>b.closest('.dm').id)`);
    check(cards.length === 5 && await L.ev(`return [...document.querySelectorAll('#lnd-doet button')].every(b=>b.closest('.dm').querySelector('.ex').id===b.getAttribute('aria-controls')&&b.offsetHeight>=44)`), `${w}: five explicit controls with full tap targets`, cards);
    check(await L.ev(`const v=document.getElementById('vLanding');return v.scrollWidth<=v.clientWidth+1&&!v.querySelector('#lnd-doet input,#lnd-doet select,#lnd-doet audio,#lnd-doet video')`), `${w}: expanded examples fit and contain no media players`);
    // A card either swaps two states (.s1/.s2) or restyles what is there (Partijen: all lanes back on);
    // the fingerprint is what is visible: the rendered text plus each element's colour and opacity.
    const state = id => `const c=document.getElementById('${id}');const vis=e=>!!e&&getComputedStyle(e).display!=='none'&&e.getClientRects().length>0;
      const ex=c.querySelector('.ex');const fp=ex.innerText+'|'+[...ex.querySelectorAll('*')].map(e=>{const s=getComputedStyle(e);return s.opacity+s.backgroundColor+s.color}).join();
      return {label:c.querySelector('button').textContent,pressed:String(c.classList.contains('alt')),two:!!c.querySelector('.s1'),s1:[...c.querySelectorAll('.s1')].some(vis),s2:[...c.querySelectorAll('.s2')].some(vis),fp}`;
    const changed = f => f.before.pressed === 'false' && f.after.pressed === 'true' && f.before.label !== f.after.label && f.before.fp !== f.after.fp
      && (!f.before.two || (f.before.s1 && !f.before.s2 && !f.after.s1 && f.after.s2));
    const flipped = [];
    for (const c of cards) {
      // A real tap at 390 (touch), a click at 1440; the mouse is moved away first so hover does not count.
      await L.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      const before = await L.ev(state(c));
      await L.ev(`document.getElementById('${c}').querySelector('button').scrollIntoView({block:'center',behavior:'instant'})`);
      await sleep(80);
      const pt = await L.ev(`const r=document.getElementById('${c}').querySelector('button').getBoundingClientRect();return {x:Math.round(r.left+10),y:Math.round(r.top+r.height/2)}`);
      if (w === 390) {
        await L.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
        await L.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await L.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pt });
        const hover = await L.ev(state(c));
        check(hover.fp === before.fp && hover.label === before.label, `${c}: pointing leaves the example alone`);
        for (const type of ['mousePressed', 'mouseReleased']) await L.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        await L.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      }
      await sleep(450);
      const after = await L.ev(state(c));
      flipped.push({ c, before, after });
    }
    const stuck = flipped.filter(f => !changed(f)).map(({ c, before, after }) => ({ c, before: { ...before, fp: undefined }, after: { ...after, fp: undefined }, same: before.fp === after.fp }));
    check(flipped.length === 5 && stuck.length === 0, `${w}: every flip card changes state on a tap`, stuck);
    // The keyboard: Enter flips back.
    await L.ev(`document.getElementById('${cards[0]}').querySelector('button').focus()`);
    for (const type of ['keyDown', 'keyUp']) await L.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : '' });
    check((await L.ev(state(cards[0]))).pressed === 'false', `${w}: Enter flips a card back`);
    await L.ev(`document.getElementById('${cards[1]}').querySelector('button').focus()`);
    for (const type of ['rawKeyDown', 'keyUp']) await L.send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    check((await L.ev(state(cards[1]))).pressed === 'false', `${w}: Space switches back to the practice mix`);
    await L.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }

  check(await L.ev(`const lines=[...document.querySelectorAll('#vLanding .lndSheet .l')];return lines.length===4&&lines.every(l=>l.textContent.trim().split(/\\s+/).every(w=>${SCAT}.test(w)))`), 'hero sheet uses made-up syllables only');
  check(await L.ev(`return !document.getElementById('vLanding').textContent.includes(${JSON.stringify(LYRIC.split(' ').slice(0, 3).join(' '))})`), 'landing: no song text of the band anywhere on the page');

  // Signed-out visitors see a fictional rhythm, never the band's text.
  for(const lang of ['nl','en','de','fr']){
    const guest=await newPage(BASE);
    await guest.send('Emulation.setUserAgentOverride',{userAgent:await guest.ev('return navigator.userAgent'),acceptLanguage:lang});
    for(const [w,h] of [[390,844],[1440,900]]){
      const label=lang+' '+w;
      await guest.size(w,h);
      await landing(guest);await settled(guest);
      check(await guest.ev(`return document.documentElement.lang.startsWith('${lang}')&&document.querySelector('#vLanding header.hero')?.nextElementSibling?.id==='lnd-band'&&
        document.querySelector('#vLanding [data-sec]')?.dataset.sec==='lnd-band'`),label+' both sides follow the hero, including the first navigation chip');
      if(w===390)await guest.click('#lnd-doet details.examples summary');
      check(await guest.ev(`return [...document.querySelectorAll('#lnd-doet .dm')].filter(e=>e.offsetWidth).length===10`),label+' ten examples visible');
      const available=await guest.ev(`return !!document.querySelector('#lnd-ex-scat button')?.offsetWidth`);
      check(available,label+' song privacy example available');
      if(!available)continue;
      check(await guest.ev(`const c=document.querySelector('#lnd-ex-scat');
        c.scrollIntoView({block:'center',behavior:'instant'});
        return c.querySelector('.s1').offsetWidth>0&&!c.querySelector('.s2').offsetWidth&&
         !document.documentElement.outerHTML.includes(${JSON.stringify(LYRIC)})`),label+' band side has placeholders only');
      await guest.click('#lnd-ex-scat button');
      check(await guest.ev(`const c=document.querySelector('#lnd-ex-scat'),r=c.getBoundingClientRect();
        const data=await(await fetch('/api/about')).json();
        const lines=[...c.querySelectorAll('.s2 [data-scat]')];
        return c.querySelector('.s2').offsetWidth>0&&!c.querySelector('.s1').offsetWidth&&r.left>=0&&r.right<=innerWidth+1&&c.scrollWidth<=c.clientWidth+1&&
          lines.length===2&&lines.every((x,i)=>x.innerText.trim()===data.landing_scat?.[i]&&x.closest('[translate=no]'))&&
          !JSON.stringify(data).includes(${JSON.stringify(LYRIC)})&&!document.documentElement.outerHTML.includes(${JSON.stringify(LYRIC)})`),label+' public side shows only the server scat in the chosen language layout');
      if(SHOTS)await guest.shot(`${SHOTS}/landing-scat-${lang}-${w}.png`);
    }
    await guest.closeTab();
  }

  // ---------- nothing external ----------
  const origin = u => { try { return new URL(u).origin } catch { return u } };
  const urls = (sent.get(L.sessionId) ?? []).filter(u => /^(https?|wss?):/.test(u));
  const foreign = urls.filter(u => origin(u) !== origin(BASE));
  check(urls.length > 0 && foreign.length === 0, 'landing: no external requests (network log)', foreign);
  const apis = [...new Set(urls.filter(u => origin(u) === origin(BASE)).map(u => new URL(u).pathname).filter(p => p.startsWith('/api/')))];
  check(!apis.some(p => /^\/api\/(b\/|songs|setlists|sheets|recordings|events|planner|sessies|threads|media|members|practice)/.test(p)) && ['/api/about', '/api/band-requests/form', '/api/uitagenda'].every(p => apis.includes(p)), 'landing: only the three server facts, no band data', apis);
  check(await L.ev(`return [...document.querySelectorAll('#vLanding a[href]')].map(a=>new URL(a.getAttribute('href'),location.href).href).every(h=>h.startsWith(location.origin+'/')||h.startsWith('https://github.com/stronk-dev/Akkoord'))`), 'landing: every link is this server or the repository');
  check(await L.ev(`return ['/afspraken','/privacy','/over','/nieuw','/uitagenda','/grepen','/aanvragen','/avond'].every(h=>!!document.querySelector('#vLanding a[href="'+h+'"]'))`), 'landing: links the existing pages (afspraken, privacy, over, nieuw, uitagenda, grepen, aanvragen, avond)');
  check(await L.ev(`return !document.getElementById('vLanding').textContent.includes('Alleen voor je band')`), 'landing: the old "Alleen voor je band" line is gone');

  // ---------- motion only without prefers-reduced-motion ----------
  await L.size(1440, 900);
  await L.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await sleep(100);
  check(await L.ev(`return getComputedStyle(document.querySelector('#vLanding .playhead')).animationName==='lndPh'`), 'motion: the playhead moves by default');
  await L.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(100);
  check(await L.ev(`return ['.playhead','.wave u','.lanes .ph2'].every(s=>getComputedStyle(document.querySelector('#vLanding '+s)).animationName==='none')`), 'motion: nothing moves with prefers-reduced-motion');
  await L.send('Emulation.setEmulatedMedia', { features: [] });

  // ---------- the musician door: the musician-invite explanation ----------
  await L.ev(`document.getElementById('lnd-erbij').scrollIntoView({block:'start'})`);
  await L.click('#lndMusician');
  check(await L.until(`const q=document.getElementById('lnd-q-muzikant'),r=q.getBoundingClientRect();return q.open&&r.top>=0&&r.top<innerHeight&&q.textContent.includes('Uitnodigen')&&q.textContent.includes('14 dagen')&&q.textContent.includes('zonder band')`), 'musician door: "Hoe werkt dat?" opens the musician-invite explanation');
  check(await L.ev(`return location.pathname==='/'&&!location.hash`), 'an anchor scrolls the page and leaves the address alone');
  // The hero's second door and a deep link.
  await L.ev(`document.getElementById('vLanding').scrollTop=0`);
  await L.click('#lndHow');
  check(await L.until(`const r=document.getElementById('lnd-erbij').getBoundingClientRect();return r.top>=0&&r.top<200`), 'hero: "Hoe kom ik erbij?" goes to Erbij komen in one tap');
  // Inloggen in the bar opens the dialog over the page.
  await L.click('#lndBarLogin');
  check(await L.until(`const d=document.getElementById('loginCard');return !!d&&d.open&&!!document.getElementById('loginCode')`), 'bar: Inloggen opens the Inloggen dialog');
  for (const type of ['rawKeyDown', 'keyUp']) await L.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await L.until(`return !document.getElementById('loginCard').open`);

  // ---------- server facts: Band aanvragen ----------
  const shown = idSel => `const e=document.getElementById('${idSel}');return !!e&&!e.hidden&&e.getClientRects().length>0`;
  check(await L.until(shown('lndAanvraag')) && !(await L.ev(shown('lndAanvraagDicht'))), 'requests open: Band aanvragen is offered');
  admin('pause', '-what', 'requests', '-message', 'Even vol');
  await landing(L); await settled(L);
  check(await L.until(shown('lndAanvraagDicht')) && !(await L.ev(shown('lndAanvraag'))), 'requests paused: no Band aanvragen, a line says they are closed');
  admin('unpause', '-what', 'requests');

  // ---------- server facts: the operator ----------
  check(!(await L.ev(shown('lndOp'))), 'no operator name set: nothing in the footer');
  const about = (await call(A, 'GET', '/api/admin/about')).j;
  check((await call(A, 'PUT', '/api/admin/about', { ...about, operator_name: 'Kees Beheer' })).status < 300, 'setup: the admin names the operator');
  await landing(L); await settled(L);
  check(await L.until(`return document.getElementById('lndOp')?.textContent.includes('Kees Beheer')&&!document.getElementById('lndOp').hidden&&document.getElementById('lndOpErbij').textContent.includes('Kees Beheer')`), 'the operator\'s name in the footer and at Erbij komen');
  check(await L.ev(shown('lndAanvraag')), 'requests open again: Band aanvragen is back');
  // The groups entry (E99): a name alone gives no route; a contact does, linked like on Over Akkoord; cleared, gone.
  const talk = `const d=document.getElementById('lnd-q-groepen');d.open=true;const e=document.getElementById('lndGroupsTalk'),a=e?.querySelector('a');return {shown:!!e&&!e.hidden&&e.getClientRects().length>0,text:e?.textContent,href:a?.getAttribute('href'),blank:a?.target==='_blank'&&/noopener/.test(a.rel),inside:!!e&&d.contains(e),fit:d.scrollWidth<=d.clientWidth+1}`;
  check(!(await L.ev(talk)).shown, 'groups entry: the operator\'s name alone offers no route');
  check((await call(A, 'PUT', '/api/admin/about', { ...about, operator_name: 'Kees Beheer', operator_contact: 'Mail of bel via https://kelder.example/contact' })).status < 300, 'setup: the admin sets a contact');
  await landing(L); await settled(L);
  const tk = await L.until(`const r=(()=>{${talk}})();return r.shown&&r`);
  check(tk && tk.inside && /beheerder/.test(tk.text) && tk.text.includes('Mail of bel via') && tk.href === 'https://kelder.example/contact' && tk.blank && tk.fit, 'groups entry: with a contact, the invitation to talk and the linked contact', tk || await L.ev(talk));
  if (SHOTS) for (const w of [390, 1440]) { await L.size(w, w === 390 ? 844 : 900); await L.ev(`const d=document.getElementById('lnd-q-groepen');d.open=true;d.scrollIntoView({block:'start',behavior:'instant'})`); await sleep(300); await L.shot(`${SHOTS}/landing-${w}-groepen.png`) }
  check((await call(A, 'PUT', '/api/admin/about', { ...about, operator_name: 'Kees Beheer', operator_contact: '' })).status < 300, 'setup: the contact is cleared');
  await landing(L); await settled(L);
  check(!(await L.ev(talk)).shown, 'groups entry: contact cleared, the route goes with it');

  // ---------- server facts: the next public gigs ----------
  check(!(await L.ev(shown('lndGigs'))), 'no public gigs: no gigs block (never an empty list)');
  const gig = (await call(A, 'POST', '/api/planner/events', { day: iso(new Date(Date.now() + 6 * 864e5)), part: 'avond', kind: 'optreden', start: '21:00', place: 'Geheime Kelder 7' })).j;
  if (gig?.state && gig.state !== 'bevestigd') await call(A, 'PUT', `/api/b/de-wolven/planner/events/${gig.id}/state`, { state: 'bevestigd', rev: gig.rev });
  check((await call(A, 'PUT', '/api/band/page', { region: 'utrecht', public: { on: true, gigs: true } })).status === 200
    && (await call(A, 'PUT', `/api/band/page/gigs/${gig.id}`, { public: true })).status === 204, 'setup: a gig Openbaar on the band page');
  await landing(L); await settled(L);
  check(await L.until(`${shown('lndGigs')}&&document.getElementById('lndGigList').textContent.includes('De Wolven')`), 'a public gig: the gigs block lists it', await L.ev(`return document.getElementById('lndGigs')?.outerHTML.slice(0,400)`));
  check(await L.ev(`const t=document.getElementById('lndGigList').textContent;return t.includes('21:00')&&t.includes('Utrecht')&&!t.includes('Geheime Kelder')&&!!document.querySelector('#lndGigList a[href^="/p/"]')`), 'the gig: time, region and the band page, never the place');
  if (SHOTS) { await L.ev(`document.getElementById('lndGigs').scrollIntoView({block:'center'})`); await sleep(250); await L.shot(`${SHOTS}/landing-1440-gigs.png`) }
  check((await call(A, 'PUT', `/api/band/page/gigs/${gig.id}`, { public: false })).status === 204, 'setup: the gig is no longer public');
  await landing(L); await settled(L);
  check(!(await L.ev(shown('lndGigs'))) && await L.ev(`return document.getElementById('lndGigList').children.length===0`), 'no public gig left: the block goes away');
  // The public agenda switched off: no gigs and no Uitagenda link.
  admin('set', 'public_agenda', 'off');
  await landing(L); await settled(L);
  check(await L.until(`return document.getElementById('lndUit')?.hidden===true`), 'public agenda off: no Uitagenda link');
  admin('set', 'public_agenda', 'on');

  // ---------- the fan door (P0-45): the public pages, linked, with the place's name ----------
  await landing(L); await settled(L);
  check(await L.until(`${shown('lnd-door-fan')}&&document.querySelector('#lnd-door-fan a#lndFanAgenda')?.getAttribute('href')==='/uitagenda'`) && !(await L.ev(shown('lndFanListen'))) && !(await L.ev(shown('lndListen'))),
    'fan door: Je bent fan, with the Uitagenda; Luisteren only while that page is on', await L.ev(`return document.getElementById('lnd-door-fan')?.outerHTML.slice(0,300)`));
  // The heading fits a door that needs no account; the line about invitations sits with the account doors only.
  check(await L.ev(`const h=document.getElementById('lnd-erbij-h')?.textContent,lead=[...document.querySelectorAll('#lnd-erbij .lead')].find(e=>e.textContent.includes('geen open aanmelding')),acc=lead?.closest('[data-doors]'),free=document.getElementById('lnd-door-fan').closest('[data-doors]');return h==='Zo kom je binnen'&&acc?.dataset.doors==='account'&&!!acc.querySelector('#lnd-door-1')&&free?.dataset.doors==='free'&&!free.contains(lead)&&!free.textContent.includes('via iemand')`),
    'Erbij komen: Zo kom je binnen, the invitation line only over the account doors', await L.ev(`return document.getElementById('lnd-erbij')?.outerHTML.slice(0,600)`));
  // At 1440 no door sits alone on its row.
  await L.size(1440, 900);
  const alone = `const ds=[...document.querySelectorAll('#lnd-erbij .dr')].filter(d=>!d.hidden&&d.getClientRects().length),top=d=>Math.round(d.getBoundingClientRect().top);return ds.filter(d=>!ds.some(o=>o!==d&&Math.abs(top(o)-top(d))<3)).map(d=>d.id)`;
  check(await L.until(`return (()=>{${alone}})().length===0`), '1440: no door alone on its row', await L.ev(alone));
  // The admin names the place in Beheer → Publiek → Server en steun, and turns Luisteren on.
  await A.go('/beheer?tab=publiek&view=informatie');
  check(await A.until(`return !!document.getElementById('admHouseName')&&!!document.getElementById('admHouseIntro')`), 'Beheer: the place\'s name and intro under Server en steun');
  await A.ev(`document.getElementById('admHouseName').value='Poppodium De Kelder';document.getElementById('admHouseIntro').value='Elke donderdag een open jam.';document.getElementById('admHouse').requestSubmit()`);
  check(await A.until(`return (await (await fetch('/api/about')).json()).public?.name==='Poppodium De Kelder'`), 'Beheer: the name is saved');
  check((await call(A, 'PUT', '/api/admin/public-discover', { on: true })).status === 204, 'setup: Luisteren on');
  await landing(L); await settled(L);
  check(await L.until(`${shown('lndFanListen')}&&document.getElementById('lndHouse')?.textContent.includes('Poppodium De Kelder: Elke donderdag')`) && await L.ev(shown('lndListen')), 'fan door: Luisteren, and the place\'s name and intro');
  if (SHOTS) for (const w of [1440, 390]) { await L.size(w, w === 390 ? 844 : 900); await L.ev(`document.getElementById('lnd-door-fan').scrollIntoView({block:'center',behavior:'instant'})`); await sleep(700); await L.ev(`document.getElementById('lnd-door-fan').scrollIntoView({block:'center',behavior:'instant'})`); await sleep(300); await L.shot(`${SHOTS}/landing-${w}-fandoor.png`) }
  await L.size(1440, 900);
  await L.ev(`document.getElementById('lndFanAgenda').click()`);
  check(await L.until(`return location.pathname==='/uitagenda'&&document.querySelector('h1')?.textContent==='Uitagenda van Poppodium De Kelder'&&document.getElementById('houseIntro')?.textContent.includes('open jam')`, 8000), 'fan door → the Uitagenda, carrying the place\'s name and intro');
  check(await L.ev(`return !!document.querySelector('a#toListen[href="/luisteren"]')&&!!document.querySelector('footer a#doorListen[href="/luisteren"]')&&!document.getElementById('doorAgenda')`), 'Uitagenda: links Luisteren (never itself)');
  await L.ev(`document.getElementById('toListen').click()`);
  check(await L.until(`return location.pathname==='/luisteren'&&document.getElementById('house')?.textContent==='Poppodium De Kelder'&&!!document.querySelector('a#toAgenda[href="/uitagenda"]')&&!document.getElementById('doorListen')`, 8000), 'Uitagenda → Luisteren, which links back');
  // Signed out on the Scene: the place's door, not a login wall.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await L.size(w, h);
    await L.go('/scene');
    check(await L.until(`return document.getElementById('scDoorH')?.textContent==='De Scene van Poppodium De Kelder'`) && await L.ev(`const d=document.getElementById('loginCard');return (!d||!d.open)&&!!document.querySelector('#scDoor a#scDoorAgenda[href="/uitagenda"]')&&!!document.querySelector('#scDoor a#scDoorListen[href="/luisteren"]')&&document.getElementById('scDoorLead').textContent.includes('open jam')&&document.documentElement.scrollWidth<=innerWidth+1`),
      `signed-out /scene at ${w}: the place's door (Uitagenda, Luisteren), no dialog, nothing overflows`);
    if (SHOTS) await L.shot(`${SHOTS}/scene-door-${w}.png`);
  }
  await L.click('#scDoorLogin');
  check(await L.until(`const d=document.getElementById('loginCard');return !!d&&d.open&&!!document.getElementById('loginCode')`), 'signed-out Scene: Inloggen opens the dialog');
  for (const type of ['rawKeyDown', 'keyUp']) await L.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await L.until(`return !document.getElementById('loginCard').open&&!!document.getElementById('scDoor')`), 'Esc closes it again over the door');
  await L.size(1440, 900);
  // Nobody keeps it up: an empty name gives the pages back their own words.
  check((await call(A, 'PUT', '/api/admin/public-house', { name: '', intro: '' })).status === 204 && (await call(A, 'PUT', '/api/admin/public-discover', { on: false })).status === 204, 'setup: name cleared, Luisteren off');
  await landing(L); await settled(L);
  check(await L.until(`return document.getElementById('lndHouse')?.hidden===true`) && !(await L.ev(shown('lndFanListen'))), 'no name: no line; Luisteren off: no link');

  // ---------- a deep link to a section ----------
  await L.go('/afspraken');
  await L.go('/#erbij');
  check(await L.until(`const r=document.getElementById('lnd-erbij').getBoundingClientRect();return r.top>=-2&&r.top<200`), 'a link to /#erbij opens the page at Erbij komen');
  await L.ev(`document.getElementById('vLanding').scrollTo({top:0,behavior:'instant'});location.hash='#afspraken'`);
  check(await L.until(`const r=document.getElementById('lnd-afspraken').getBoundingClientRect();return r.top>=-2&&r.top<200`), 'a changed address (#afspraken) on the open page goes to that section');
} catch (e) { finish(e) }
finish();
