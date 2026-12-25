// Browser test of a home without a band and the ways in and out of one
// (docs/PERSONAS.md R8, R10, M2; tiers.go homeRoutes, fanrequests.go):
//   - aanhang stops following their only band from the band menu (Niet meer
//     volgen): out of the band, still signed in with the no-band start page (Ik, own
//     Gesprekken under Overleg, the bell and how to get back into a band) and,
//     let in once, the whole home (U35: Scene → Prikbord, Ik → Muzikantkaart);
//   - a lid leaves through the Vertrek: as oud-lid the Afscheid page offers
//     her home; she edits her Muzikantkaart, opens the Prikbord and Gesprekken,
//     and nothing of the band; a bandmate writes her and Overleg and the
//     Gesprek show the unread dot;
//   - a stranger asks on the public band page to become aanhang, waits, and
//     withdraws: never let in, so no home (no Scene, no Prikbord); another asks
//     and a lid approves in Band → Leden.
// At 1440 and 390 px (E2E_SHOTS for screenshots).
// usage: node test/e2e/thuis.mjs <baseURL> <invite> <direct1> <direct2> <invite2>   (see run.sh)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { mkdirSync } from 'node:fs';
const [BASE, INV, D1, D2, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const tierOf = async p => (await call(p, 'GET', '/api/me')).j?.tier;
const railShown = p => p.ev(`return [...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.nav)`);
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/thuis-${name}.png`) } };
// Both widths: a shot each, and nothing wider than the screen at 390.
async function both(p, name, sel) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(250);
    if (w === 390) check(await p.ev(`return document.documentElement.scrollWidth<=392`), `${name}: no sideways scroll at 390`, await p.ev(`return document.documentElement.scrollWidth`));
    if (sel) check(await p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1`), `${name}: ${sel} fits at ${w}`);
    await shot(p, `${name}-${w}`);
  }
  await p.size(1440, 900);
}
// A page outside the app (the public band page has no app to wait for).
async function open(p, url) {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: BASE + url });
  await sleep(300);
  await p.until(`return document.readyState === 'complete'`);
}
const menuItem = (p, text) => p.until(`const b=[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.includes(${JSON.stringify(text)}));if(b){b.click();return true}`);
const confirm = p => p.until(`const b=document.querySelector('dialog[open] .pri');if(b){b.click();return true}`);

try {
  const A = await page(), S = await page(), J = await page(), K = await page();
  await A.join(INV, 'Anna');
  await S.join(D1, 'Sanne');
  await J.join(D2, 'Joris');
  await K.join(INV2, 'Kees');
  const joris = (await call(J, 'GET', '/api/me')).j.id;
  // Every refused API call of Joris's pages, kept across page loads: the empty home must ask nothing it may not.
  await J.send('Page.addScriptToEvaluateOnNewDocument', { source: `{const f=window.fetch;window.fetch=async(...a)=>{const r=await f(...a);if(r.status===403){const u=String(a[0]?.url??a[0]);const l=JSON.parse(sessionStorage.getItem('e2e403')||'[]');l.push(u);sessionStorage.setItem('e2e403',JSON.stringify(l))}return r}}` });
  const refused = async () => { const l = await J.ev(`return JSON.parse(sessionStorage.getItem('e2e403')||'[]')`); await J.ev(`sessionStorage.removeItem('e2e403')`); return l };

  // ---- aanhang stops following their only band (U10) ----
  check((await call(A, 'PUT', `/api/members/${joris}/tier`, { tier: 'aanhang' })).status === 200, 'Joris becomes aanhang');
  await J.size(390, 844);
  await J.go('/agenda');
  check(await tierOf(J) === 'aanhang', 'aanhang: Joris');
  // A lid cannot use it (the server says Vertrek).
  check((await call(A, 'POST', '/api/band/leave')).status === 409, 'leave: a lid gets 409 (Vertrek)');
  await J.click('#bandBtn');
  check(await menuItem(J, 'Uit de aanhang'), 'aanhang: the band menu offers Uit de aanhang');
  check(await J.until(`return document.querySelector('dialog[open]')?.textContent.includes('Je blijft ingelogd')`), 'aanhang: the confirmation says it is the last band and they stay signed in');
  await shot(J, 'nietmeervolgen-390');
  await confirm(J);
  check(await J.until(`return document.getElementById('vToday').classList.contains('active')&&!!document.querySelector('#tErbij [data-code]')&&!!document.querySelector('#tErbij a[href="/aanvragen"]')&&document.querySelector('.tkctx')?.textContent.includes('geen band')`, 9000), 'aanhang: left the only band, the no-band start page shows the ways back in', await J.ev(`return location.pathname`));
  check(await tierOf(J) === 'geen', 'aanhang: still signed in, in no band');
  check(await J.ev(`return !document.querySelector('[id^=wLoop]')`), 'no band: no Muziek maken (U96)');
  check((await call(J, 'GET', '/api/account')).status === 200 && (await call(J, 'GET', '/api/songs')).status === 403 && (await call(J, 'GET', '/api/members')).status === 403, 'no band: the account answers, nothing of the band');
  check((await call(J, 'GET', '/api/me')).j?.home === true && (await call(J, 'GET', '/api/prikbord')).status === 200 && (await call(J, 'GET', '/api/me/muzikantkaart')).status === 200, 'no band, let in once: the home answers (card, Prikbord)');
  // Their own Gesprekken stay theirs in no band (route C), and the home (U35): Ik, Overleg, Scene, and the bell.
  check(JSON.stringify(await railShown(J)) === '["vandaag","overleg","scene","ik"]', 'no band: Vandaag, Overleg (own Gesprekken), Scene and Ik in the rail', await railShown(J));
  check(await J.ev(`return document.getElementById('srchBtn')?.hidden!==false&&!document.getElementById('noticeBtn').hidden`), 'no band: no search, but the bell in the header');
  // The words that name Ik and the no-band page match what is there (E57: no "alleen Ik", no Overzicht-only tip).
  check(await J.ev(`const tip=document.getElementById('railIk')?.dataset.tip||'';return tip.includes('geld')&&tip.includes('muzikantkaart')`), 'no band: the Ik tip names its tabs', await J.ev(`return document.getElementById('railIk')?.dataset.tip`));
  await J.ev(`document.getElementById('whoBtn').click()`);
  const ikRow = await J.until(`const b=document.querySelector('.pop.ctx [role=menuitem]');return b&&b.textContent.trim()`);
  check(!!ikRow && ikRow.includes('geld') && ikRow.includes('muzikantkaart') && !/Jouw pagina: overzicht/.test(ikRow), 'no band: the name row of the Ik menu says what is behind it', ikRow);
  await J.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await both(J, 'geenband', '#tErbij');
  await J.click('#tErbij a[href="/aanvragen"]');
  check(await J.until(`return !!document.querySelector('#vAanvraag.active #aqForm #aqBand')?.offsetWidth&&document.querySelector('#aqWrap').textContent.includes('beheerder')&&(await (await fetch('/api/me')).json()).band_start==='request'`), 'without a band: starting a band opens the approval form');
  await J.go('/vandaag');
  await J.until(`return !!document.querySelector('#vToday.active #tErbij')`);
  await J.click('nav.rail a[data-nav=ik]');
  // The same Ik as anyone's (UX §4ad): Overzicht, without a band; the ways back in stay on the start page.
  check(await J.until(`return location.pathname==='/ik'&&document.querySelector('#ikTabs a.on')?.dataset.tab==='overzicht'&&/geen band/.test(document.querySelector('#ikOverview .tkctx')?.textContent||'')&&!!document.getElementById('ovAccount')`), 'no band: Ik opens on Overzicht, who you are and your account', await J.ev(`return location.pathname`));
  check(await J.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab).join(',')`) === 'overzicht,agenda,wiebetaaldwat,muzikantkaart,uitnodigen,opnames,instellingen', 'no band: Ik includes the personal agenda, shared expenses and Mijn opnames (where to add one, as on a phone, M69)');
  check(await J.ev(`return document.querySelector('#ovAccount [data-string=recovery][data-tuned=false]')?.offsetWidth>0 &&
    !!document.querySelector('#ovAccount [data-string=device]')`), 'no band: the account tuner is personal');
  // The home in no band (U35): the card editor, and Scene → Prikbord as themselves.
  await refused();
  await J.click('#ikTabs a[data-tab=muzikantkaart]');
  check(await J.until(`return location.pathname==='/ik/muzikantkaart'&&!!document.getElementById('mkForm')`), 'no band: Ik → Muzikantkaart opens the editor', await J.ev(path));
  await J.ev(`const f=document.getElementById('mkForm');document.getElementById('mkOn').checked=true;f.elements.namedItem('instruments').value='gitaar';f.querySelector('.pri').click()`);
  check(await A.until(`const r=await fetch('/api/muzikanten');const c=r.ok?await r.json():[];return c.some(x=>x.name==='Joris'&&!x.bands.length)`), 'no band: the card is on for others, without a band');
  check(await J.until(`return !document.getElementById('ivOptIn').hidden`), 'no band: the invallerlijst opt-in shows on the card page');
  await both(J, 'geenband-kaart', '#mkForm');
  await J.click('nav.rail a[data-nav=scene]');
  check(await J.until(`return location.pathname.endsWith('/scene')&&!!document.getElementById('scWeek')`), 'no band: Scene opens on Voor jou', await J.ev(path));
  check(await J.ev(`return [...document.querySelectorAll('#scTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab||'').join(',')`) === 'voorjou,luisteren,pleinen,prikbord,agenda,gids', 'no band: with the card on, Scene shows Pleinen, Prikbord, Spelen and Muzikanten');
  await J.click('#scTabs a[data-tab=agenda]');
  check(await J.until(`return !!document.querySelector('#scOrganize')`), 'a musician without a band can find the organizer form');
  await J.click('#scOrganize');
  check(await J.until(`const el=document.querySelector('#scNewNight');return !!el && (!!el.querySelector('[name=venue]') || el.textContent.includes('proeftijd'))`), 'the form or the end of probation');
  await J.click('#scTabs a[data-tab=prikbord]');
  await J.until(`return !!document.querySelector('#pkMine')`);
  await both(J, 'geenband-prikbord', '#pkBoard');
  const homeRefused = await refused();
  check(homeRefused.length === 0, 'no band: the card and the Prikbord ask nothing the server refuses', homeRefused);
  await J.click('nav.rail a[data-nav=ik]');
  await J.until(`return location.pathname==='/ik'`);
  await J.click('#ikTabs a[data-tab=instellingen]');
  check(await J.until(`return location.pathname==='/ik/instellingen'&&!!document.querySelector('#ikAccount #personal')`), 'no band: Instellingen, with Account');
  check(await J.ev(`const g=[...document.querySelectorAll('#ikGroups .sgroup')].map(g=>g.dataset.group);return !g.includes('jij')&&g.includes('privacy')&&g.includes('account')&&g.includes('gegevens')&&!g.includes('vertrekken')&&!g.includes('bandmeldingen')&&!document.querySelector('#ikSetTabs a[data-settab=band]:not([hidden])')`), 'no band: Instellingen includes Privacy and Je gegevens, no Per band tab (S97 §4)');
  check(await J.until(`return !!document.querySelector('#ikPrivacy #pvOpen') && !!document.querySelector('#pvBlocks') && !document.querySelector('#pvFind, #pvWhere, #pvBusy')`), 'no band: manage requests and blocks without band-specific settings');
  await both(J, 'geenband-ik');
  // Herstelcode maken works on the account alone.
  await refused();
  await J.go('/ik/account');
  check(await J.until(`return !!document.getElementById('generate')`), 'no band: Account offers Herstelcode maken');
  await J.until(`return !!document.querySelector('#accountTuner [data-string=recovery]')`);
  await J.click('#accountTuner [data-string=recovery]');
  check(await J.until(`return document.getElementById('generate')?.offsetWidth>0`), 'no band: the recovery string opens the editor');
  await J.click('#generate');
  check(await J.until(`return !!document.getElementById('activate')&&document.querySelectorAll('#draft .words span').length===12`), 'no band: the twelve words show');
  await J.click('#activate');
  check(await J.until(`return (await (await fetch('/api/account')).json()).recovery===true`), 'no band: the recovery code is saved', await J.ev(`return document.querySelector('#draft [role=alert]')?.textContent`));
  check(await J.until(`return !!document.querySelector('#accountTuner [data-string=recovery][data-tuned=true]') &&
    document.querySelector('#accountTuner .tuneGauge')?.getAttribute('href').endsWith('/ik/account?tweede=1')`),
    'no band: recovery is now in tune, the needle now opens the second way in');
  await J.go('/ik/instellingen');
  await J.until(`return !document.getElementById('ikSettings').hidden&&!!document.querySelector('#ikSettings select, #ikSettings input')`);
  await sleep(800);
  const no = await refused();
  check(no.length === 0, 'no band: Ik (Account, Instellingen) asks nothing the server refuses', no);
  const ms = (await call(A, 'GET', '/api/members')).j;
  check(!ms.some(m => m.id === joris), 'the lid no longer sees Joris in the band', ms.map(m => m.name));

  // ---- a lid leaves; as oud-lid she keeps her home (U09) ----
  // While they play together, Anna once wrote Sanne directly.
  const sanne = (await call(S, 'GET', '/api/me')).j.id;
  const gesprek = (await call(A, 'POST', `/api/members/${sanne}/gesprek`, null)).j?.conv;
  check(!!gesprek, 'Anna opens a Gesprek with Sanne');
  const d = (await call(S, 'POST', '/api/departures', {})).j;
  check((await call(A, 'POST', `/api/departures/${d.id}/finish`, { afscheid: false })).status === 200, 'Vertrek finished by a lid');
  // Under load the account can read as without a band for a moment after the finish:
  // open the app once the server says she is an oud-lid.
  await S.until(`return (await (await fetch('/api/me')).json()).tier==='oud-lid'`, 15000);
  await S.go('/liedjes');
  check(await S.until(`${path}==='/afscheid'&&!!document.getElementById('byeHome')`), 'oud-lid: the Afscheid page offers the home', await S.ev(path));
  const rail = await railShown(S);
  check(['overleg', 'scene', 'ik'].every(n => rail.includes(n)) && !rail.includes('liedjes'), 'oud-lid: the rail has Overleg, Scene and Ik, no band pages', rail);
  await both(S, 'afscheid', '#byeHome');
  await S.click('#byeCard');
  check(await S.until(`${path}==='/ik/muzikantkaart'&&!!document.getElementById('mkForm')`), 'oud-lid: Mijn Muzikantkaart opens the editor');
  check(await S.ev(`return document.querySelectorAll('#mkForm [name=band]').length`) === 0, 'oud-lid: the card offers no band she left');
  await S.ev(`const f=document.getElementById('mkForm');document.getElementById('mkOn').checked=true;f.elements.namedItem('instruments').value='bas, zang';f.elements.namedItem('availability').value='doordeweeks';f.querySelector('.pri').click()`);
  check(await K.until(`const r=await fetch('/api/muzikanten');const c=r.ok?await r.json():[];return c.some(x=>x.name==='Sanne'&&x.availability==='doordeweeks'&&!x.bands.length)`), 'oud-lid: the edited card is on for others, without a band');
  check(await S.until(`return !document.getElementById('ivOptIn').hidden`), 'oud-lid: the invallerlijst opt-in shows on the card page');
  await both(S, 'muzikantkaart', '#mkForm');
  await S.go('/scene/prikbord');
  check(await S.until(`return !!document.getElementById('pkMine')&&location.pathname.endsWith('/scene/prikbord')`), 'oud-lid: the Prikbord opens', await S.ev(path));
  check(await S.ev(`return [...document.querySelectorAll('#scTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab||'').join(',')`) === 'voorjou,luisteren,pleinen,prikbord,agenda,gids', 'oud-lid: with the card on, Scene shows Pleinen, Prikbord, Spelen and Muzikanten');
  await both(S, 'prikbord', '#pkBoard');
  await S.go('/overleg/inbox');
  check(await S.until(`return !!document.querySelector('#vTalk .tkside')&&(!!document.getElementById('tNoDirects')||!!document.querySelector('#vTalk [data-direct]'))`), 'oud-lid: Overleg opens with her Gesprekken');
  check(await S.ev(`return !document.querySelector('#vTalk .tkside a[href^="/overleg/"][data-conv]:not([data-direct])')`), 'oud-lid: no band channel in the side list');
  check((await call(S, 'GET', '/api/songs')).status === 403 && (await call(S, 'GET', '/api/convs')).status === 403, 'oud-lid: the band stays closed');
  // Someone writes her: Overleg and the Gesprek show the dot (O15).
  check((await call(A, 'POST', `/api/convs/${gesprek}/messages`, { text: 'Hoe gaat het nu met je?' })).status === 201, 'Anna writes the former member directly');
  check((await call(A, 'POST', `/api/convs`, { kind: 'topic', title: 'Setlijst zaterdag', text: 'eerst het nieuwe nummer' })).status === 201, 'the band talks on without her');
  await S.go('/scene');
  const sCounts = await call(S, 'GET', '/api/convs/counts');
  check(sCounts.status === 200 && sCounts.j.directs?.[gesprek] === 1 && sCounts.j.topics === 0 && !Object.keys(sCounts.j.songs ?? {}).length, 'oud-lid: the counts answer with her own Gesprek only', sCounts);
  check(await S.until(`return document.querySelector('[data-nav="overleg"]')?.classList.contains('tkunread')`, 9000), 'oud-lid: the Overleg rail shows the unread dot');
  await S.go('/overleg/inbox');
  check(await S.until(`return !!document.querySelector('#vTalk [data-direct="${gesprek}"].unread .udot')`, 9000), 'oud-lid: her Gesprek with Anna shows the dot');
  await both(S, 'oudlid-gesprek-dot');
  await S.click(`#vTalk [data-direct="${gesprek}"]`);
  check(await S.until(`return /Hoe gaat het nu met je/.test(document.getElementById('vTalk').textContent)`, 9000), 'oud-lid: she reads it');
  check(await S.until(`const r=await fetch('/api/convs/counts');return r.ok&&!(await r.json()).directs?.[${gesprek}]`, 9000), 'oud-lid: opening the Gesprek marks it read');
  await S.go('/scene');
  check(await S.until(`return !document.querySelector('[data-nav="overleg"]')?.classList.contains('tkunread')`, 9000), 'oud-lid: read, the dot goes');
  await S.go('/planner');
  check(await S.until(`${path}==='/afscheid'`), 'oud-lid: a band page leads to Afscheid');
  // `/` is her start page: the ways back in, her card and the farewell, nothing new from the band.
  await S.go('/');
  check(await S.until(`${path}==='/vandaag'&&document.querySelector('#tErbij')?.textContent.includes('Bij een band komen')&&!!document.querySelector('#tAfscheid a[href$="/afscheid"]')&&!!document.querySelector('#tKaart')`, 9000), 'oud-lid: the start page has Bij een band komen, the Muzikantkaart and Afscheid', await S.ev(`return [location.pathname, ...[...document.querySelectorAll('#vToday .tile')].map(t=>t.id+'>'+[...t.querySelectorAll('a')].map(a=>a.getAttribute('href')).join(','))].join(' | ')`));
  check(await S.ev(`return !document.querySelector('#tStraks,#jdCatchup,#jdWrapUp')`), 'oud-lid: no Straks, Gemist or Afronden of the band');
  check((await railShown(S)).includes('vandaag'), 'oud-lid: Vandaag in the rail');
  check(await S.ev(`return !document.querySelector('[id^=wLoop]')`), 'oud-lid: no Muziek maken (U96)');
  await both(S, 'oudlid-start', '#tErbij');
  check(await S.ev(`return (await (await fetch('/api/me')).json()).band_start==='direct'&&!document.querySelector('#tErbij a[href="/aanvragen"]')&&!!document.querySelector('#bandBtn')?.offsetWidth`), 'former member with direct access gets no competing approval link');
  // What waits for you comes first (UX §4af, J44): the way back into a band is in view without
  // scrolling, above Afscheid and the Muzikantkaart, at both widths.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await S.size(w, h); await sleep(300);
    const y = await S.ev(`for(let a=document.getElementById('vToday');a;a=a.parentElement)a.scrollTop=0;scrollTo(0,0);
      let fold=innerHeight;for(let a=document.getElementById('jdTiles').parentElement;a&&a!==document.body;a=a.parentElement){const s=getComputedStyle(a);if(/(auto|scroll)/.test(s.overflowY))fold=Math.min(fold,a.getBoundingClientRect().bottom)}
      const top=id=>Math.round(document.getElementById(id)?.getBoundingClientRect().top??-1),code=document.querySelector('#tErbij [data-code]').getBoundingClientRect();
      return {fold:Math.round(fold),erbij:top('tErbij'),code:Math.round(code.top),afscheid:top('tAfscheid'),kaart:top('tKaart'),mine:document.getElementById('tErbij').closest('[data-w]')?.hasAttribute('data-mine')}`);
    check(y.mine && y.code + 24 < y.fold && y.erbij <= y.afscheid && y.erbij <= y.kaart, `oud-lid (${w}): Bij een band komen is yours, in view without scrolling, above Afscheid and the Muzikantkaart`, y);
  }
  await S.size(1440, 900);

  // ---- Aanhang worden from the public band page (U21), withdraw (U10) ----
  const pg = (await call(A, 'PUT', '/api/band/page', { public: { on: true } })).j;
  check(!!pg?.public?.slug, 'the band page is public', pg);
  const V = await page();
  await V.size(390, 844);
  await open(V, `/p/${pg.public.slug}`);
  check(await V.until(`return document.getElementById('fanJoin')?.getAttribute('href')==='/aanhang/${pg.public.slug}'`), 'public page: Aanhang worden');
  await shot(V, 'bandpagina-390');
  await V.click('#fanJoin');
  check(await V.until(`return !!document.getElementById('fjForm')`, 9000), 'Aanhang worden: the form opens signed out');
  await both(V, 'aanhangworden', '#fjForm');
  await V.type('#fjName', 'Lotte');
  await V.type('#fjNote', 'Ik kom naar elk optreden.');
  await V.ev(`document.getElementById('fjAgeBox').checked=true`);
  await V.click('#fjSend');
  check(await V.until(`return !!document.getElementById('waitTitle')&&!!document.getElementById('waitWithdraw')`, 20000), 'Aanhang worden: sent, signed in and waiting', await V.ev(`return location.pathname`));
  check(await V.ev(`return document.getElementById('waitWrap').textContent.includes('aanhang')`), 'waiting: the screen says what was asked');
  await both(V, 'wacht', '#waitWithdraw');
  await A.size(1440, 900);
  await A.go('/band/leden');
  check(await A.until(`const g=document.querySelector('#approvals [data-page]');return g&&g.textContent.includes('Lotte')&&g.textContent.includes('elk optreden')`, 12000), 'lid: the request with its note under Wacht op goedkeuring',
    await A.ev(`return [location.pathname, document.getElementById('approvals')?.hidden, document.getElementById('approvals')?.textContent.slice(0,300)]`));
  await V.click('#waitWithdraw');
  await confirm(V);
  check(await V.until(`return !!document.querySelector('#vToday.active #tErbij')`, 9000), 'waiting: withdrawn, still signed in with the no-band start page');
  // Never let in: no home (U35): no Scene, no Muzikantkaart tab, the home's routes refused.
  check(!(await call(V, 'GET', '/api/me')).j?.home && (await call(V, 'GET', '/api/prikbord')).status === 403 && (await call(V, 'GET', '/api/me/muzikantkaart')).status === 403, 'never let in: no home on the server');
  check(!(await V.ev(`return [...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.nav)`)).includes('scene'), 'never let in: no Scene in the bar');
  check(await A.until(`return !document.querySelector('#approvals [data-page]')`, 9000), 'lid: the withdrawn request is gone (live)', await A.ev(`return document.getElementById('approvals')?.textContent.slice(0,300)`));

  const W = await page();
  await W.size(1440, 900);
  await W.go(`/aanhang/${pg.public.slug}`);
  await W.until(`return !!document.getElementById('fjForm')`, 9000);
  await W.type('#fjName', 'Femke');
  await W.ev(`document.getElementById('fjAgeBox').checked=true`);
  await W.click('#fjSend');
  check(await W.until(`return !!document.getElementById('waitTitle')`, 20000), 'second visitor: waiting');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('[data-page] [data-tapprove]')`);
  await A.click('[data-page] [data-tapprove]');
  check(await W.until(`return (await (await fetch('/api/me')).json()).tier==='aanhang'`, 9000), 'a lid approves: Femke is aanhang');
  await W.go('/agenda');
  check(await W.until(`return !document.getElementById('waitTitle')&&location.pathname.endsWith('/agenda')`), 'approved: the band opens as aanhang', await W.ev(path));
} catch (e) { finish(e); process.exit() }
finish();
