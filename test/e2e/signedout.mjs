// Browser test of the signed-out app (docs/UX.md §3): the shell with the
// requested page as skeleton blocks, the Inloggen dialog over it (modal, not
// dismissable, the page behind inert, no band data fetched), signing in by
// code keeps the route (also a deep link), the bottom sheet on a phone, and
// the pages that stay full pages (/aanvragen, share links).
// usage: node test/e2e/signedout.mjs <baseURL> <invite>   (see runner.mjs)
import { songAction } from './song-actions.mjs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { readFileSync } from 'node:fs';
const [BASE, INV] = process.argv.slice(2);
const page = opts => newPage(BASE, opts);
const bare = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const key = async (P, k, code, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await P.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }) };
// Every /api path this page asked for (resource timing).
const apis = P => P.ev(`return performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname).filter(p=>p.startsWith('/api/'))`);
const BAND_API = /^\/api\/(b\/|songs|setlists|sheets|recordings|events|sessies|threads|media|members|rehearsal|planner|practice|played|stats|library)/;
const modal = `const d=document.getElementById('loginCard');return !!d&&d.open&&d.matches(':modal')&&!d.hidden`;

async function deviceCode(A) {
  await A.go('/ik/account');
  await A.until(`return !!document.querySelector('[data-b=dev]')`);
  const old = await A.ev(`return document.getElementById('devCode')?.textContent||''`);
  await A.click('[data-b=dev]');
  return A.until(`const c=document.getElementById('devCode')?.textContent;return c&&c!==${JSON.stringify(old)}&&c`);
}
async function signIn(P, code) {
  await P.type('#loginCode', code);
  await P.ev(`document.getElementById('loginForm').requestSubmit()`);
}

try {
  // A member with a song and a recording on a day (a session page to deep-link to).
  const A = await page();
  await A.join(INV, 'Anna');
  await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: Maanlied\\n\\n[Couplet]\\nC   G\\nla la'})})).json()`);
  await A.ev(`const headers={'Content-Type':'application/json','X-Akkoord':'1'};
    const r=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Avondopname',day:'2024-01-12',size:128})})).json();
    const data=new Uint8Array(128);data.set([73,68,51,4]);
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:data});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}});`);
  const slug = await A.until(`const m=await (await fetch('/api/me')).json();return m.workspace?.slug||m.bands?.[0]?.slug`);

  // ---------- signed out at /: the landing page ----------
  const L = await page();
  await L.go('/');
  check(await L.until(`return document.getElementById('vLanding')?.classList.contains('active')&&document.getElementById('lndH')?.textContent.includes('waar muziek samenkomt')`), '/ signed out: the landing page with the pitch');
  check(await L.ev(`const t=document.getElementById('vLanding').textContent;return t.includes('Wat deze server belooft')&&t.includes('Geen advertenties')&&t.includes('Geen tracking')&&t.includes('AI')&&t.includes('Songteksten blijven in de band')`), 'landing: Huisregels van de server (no ads, no tracking, no AI training, lyrics never public)');
  check(await L.ev(`const t=document.getElementById('vLanding').textContent;return t.includes('De enige cookies zijn nodig om de app te laten werken (zie Cookies).')&&!t.includes('Het enige cookie')&&!!document.querySelector('#lnd-afspraken a[href="/cookies"]')`), 'landing: Geen tracking says the only cookies are needed for the app, with a link to Cookies');
  check(await L.ev(`return document.getElementById('lndAanvraag').getAttribute('href')==='/aanvragen'&&document.getElementById('lndSelf').getAttribute('href')==='#lnd-zelf'&&document.getElementById('lndSource').href==='https://github.com/stronk-dev/Akkoord'&&['/afspraken','/privacy','/over','/nieuw'].every(h=>!!document.querySelector('.lndFoot a[href="'+h+'"]'))`), 'landing: the doors (Band aanvragen, Zelf draaien to its section, the source) and the footer links');
  check(await L.ev(`const d=document.getElementById('loginCard');return (!d||!d.open)&&!document.getElementById('vSkel').classList.contains('active')&&getComputedStyle(document.querySelector('nav.rail')).display==='none'`), 'landing: no dialog, no skeleton, no rail');
  check(await L.ev(`return performance.getEntriesByType('resource').every(e=>new URL(e.name).origin===location.origin)`), 'landing: no external requests (AGENTS rule 5)', await L.ev(`return performance.getEntriesByType('resource').map(e=>e.name).filter(n=>!n.startsWith(location.origin))`));
  const lasked = await apis(L);
  check(!lasked.some(p => BAND_API.test(p)), 'landing: no band data requested', lasked);
  await L.click('#lndInvite');
  check(await L.until(modal) && await L.ev(`return !!document.getElementById('loginCode')&&document.getElementById('vLanding').classList.contains('active')`), 'landing: "Ik heb een uitnodiging" opens the Inloggen dialog');
  await key(L, 'Escape', 'Escape', 27);
  check(await L.until(`return !document.getElementById('loginCard').open`), 'landing: Esc closes the dialog there (the page behind is usable)');
  await L.size(390, 844);
  await L.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  check(await L.until(`const bg=getComputedStyle(document.body).backgroundColor.match(/\\d+/g).map(Number);return bg[0]<60&&document.documentElement.scrollWidth<=innerWidth+1&&document.getElementById('lndInvite').getBoundingClientRect().right<=innerWidth`), 'landing: dark and on a phone, nothing overflows');

  // ---------- one language across the app and the public pages (P0-45) ----------
  {
    const G = await page();
    await G.send('Emulation.setUserAgentOverride', { userAgent: await G.ev('return navigator.userAgent'), acceptLanguage: 'de-DE,de' });
    await G.send('Page.navigate', { url: BASE + '/uitagenda' }); await sleep(700);
    check(await G.until(`return document.documentElement.lang==='de'&&document.querySelector('#pubLangs [aria-current]')?.textContent==='Deutsch'`), 'a German browser: the public agenda in German, the switch in the footer',
      await G.ev(`return [document.documentElement.lang,document.querySelector('#pubLangs')?.innerText]`));
    await G.go('/avond');
    check(await G.until(`return document.documentElement.lang==='de'&&document.getElementById('avLangSel')?.value==='de'&&!!document.querySelector('#avLangSel option[value=fr]')`), '/avond: in German, with the language choice below the request',
      await G.ev(`return [document.documentElement.lang,document.getElementById('avLangSel')?.outerHTML?.slice(0,200)]`));
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await G.size(w, h);
      check(await G.ev(`const s=document.getElementById('avLangSel').getBoundingClientRect(),f=document.querySelector('#avWrap>section,#avWrap>form,#avWrap>*:not(:empty)')?.getBoundingClientRect();return document.documentElement.scrollWidth<=innerWidth+1&&s.height>=44&&s.right<=innerWidth&&!!f&&s.bottom<=f.top+1&&s.right<=f.right+17`), `/avond: the language choice fits at ${w}, above the request and aligned with it`);
      if (process.env.E2E_SHOTS) await G.shot(`${process.env.E2E_SHOTS}/avond-lang-${w}.png`);
    }
    check(await G.until(`const t=document.getElementById('avWrap')?.innerText||'';return (!document.getElementById('avForm')||t.includes(${JSON.stringify(JSON.parse(readFileSync(new URL('../../web/i18n/de.json', import.meta.url), 'utf8'))['avond.kindFeest'])}))&&!!t.trim()&&!/Iemand voor het geluid|Bruiloft of bedrijfsfeest/.test(t)`), '/avond in German: the kinds of evening and what is there are German too', await G.ev(`const t=document.getElementById('avWrap')?.innerText||'';return [document.documentElement.lang,(t.match(/.{0,40}(Iemand voor het geluid|Bruiloft of bedrijfsfeest).{0,40}/)||[''])[0],t.slice(0,160)]`));
    await G.ev(`const s=document.getElementById('avLangSel');s.value='fr';s.dispatchEvent(new Event('change'))`);
    check(await G.until(`return document.documentElement.lang==='fr'&&/(?:^|; )ak_lang=fr/.test(document.cookie)`, 8000), '/avond: Français reloads the page in French and keeps it for the public pages');
    await G.send('Page.navigate', { url: BASE + '/uitagenda' }); await sleep(700);
    check(await G.until(`return document.documentElement.lang==='fr'&&document.querySelector('#pubLangs [aria-current]')?.textContent==='Français'`), 'the public agenda follows the choice made in the app');
    await G.ev(`[...document.querySelectorAll('#pubLangs a')].find(a=>a.lang==='en').click()`);
    await G.until(`return document.documentElement.lang==='en'`);
    await G.go('/avond');
    check(await G.until(`return document.documentElement.lang==='en'&&${JSON.stringify((en => [en['landing.d4Btn'], en['door.h']])(JSON.parse(readFileSync(new URL('../../web/i18n/en.json', import.meta.url), 'utf8'))))}.some(x=>document.title.startsWith(x))`), "the app follows the choice made on a public page's switch", await G.ev(`return [document.documentElement.lang,document.title,document.cookie]`));
  }

  // ---------- signed out on /liedjes: skeleton + modal ----------
  const P = await page();
  await P.size(1366, 860);
  await P.go('/liedjes');
  check(await P.until(modal), 'signed out /liedjes: the Inloggen dialog is open (modal)');
  check(await P.ev(`const v=document.getElementById('vSkel');const r=v.getBoundingClientRect();const b=[...v.querySelectorAll('.sk')].filter(e=>e.getBoundingClientRect().width>0);return v.classList.contains('active')&&r.width>600&&r.height>400&&b.length>15&&!!v.querySelector('.skside')&&!!v.querySelector('.sksheet')`), 'signed out /liedjes: skeleton blocks shaped like the song list and sheet');
  check(await P.ev(`return !document.getElementById('vSongs').classList.contains('active')&&!document.getElementById('vSkel').textContent.trim()&&document.querySelector('[data-nav=liedjes]').classList.contains('on')`), 'signed out /liedjes: no real page content, the rail shows the page');
  const asked = await apis(P);
  check(!asked.some(p => BAND_API.test(p)), 'signed out /liedjes: no band data requested (/api/songs and the rest)', asked);
  check(await P.ev(`return document.title`) === 'Liedjes · Akkoord', 'signed out /liedjes: the title names the page', await P.ev(`return document.title`));
  check(await P.ev(`return ['header.top','nav.rail','main'].every(s=>document.querySelector(s).inert)`), 'signed out: the shell behind the dialog is inert');
  check(await P.ev(`const a=document.querySelector('[data-nav=setlijsten]').getBoundingClientRect();const e=document.elementFromPoint(a.x+a.width/2,a.y+a.height/2);return !e?.closest('nav.rail')`), 'signed out: a click on the rail does not reach it');
  check(await P.ev(`const h=document.getElementById('loginH');return h.textContent.includes('Inloggen')&&!!h.querySelector('akkoord-mascot')&&!!document.getElementById('loginCode')&&!!document.querySelector('#loginCard [data-l=pair]')&&!!document.querySelector('#loginCard [data-l=restore]')&&!!document.getElementById('loginPwForm')&&document.getElementById('loginAanvraag')?.getAttribute('href')==='/aanvragen'&&!document.querySelector('#loginCard [data-l=later]')`), 'dialog: code, pairing, reclaim/recovery, password, Band aanvragen; no "Niet nu"');
  await key(P, 'Escape', 'Escape', 27); await sleep(200); await key(P, 'Escape', 'Escape', 27); await sleep(200);
  check(await P.ev(modal), 'dialog: Esc does not dismiss it');
  await P.ev(`document.getElementById('loginPw').open=true`);
  await key(P, 'Escape', 'Escape', 27); await sleep(200);
  check(await P.ev(`return !document.getElementById('loginPw').open`) && await P.ev(modal), 'dialog: Esc closes the password sub-step only');
  await P.click('#loginCard [data-l=pair]');
  await P.until(`return !!document.getElementById('pairCode')`);
  await key(P, 'Escape', 'Escape', 27);
  check(await P.until(`return !!document.getElementById('loginForm')&&!document.getElementById('pairCode')`) && await P.ev(modal), 'dialog: Esc steps back from "Koppel dit apparaat" to the form');
  check(await P.ev(`const s=getComputedStyle(document.querySelector('#vSkel .sk'),'::after');return s.animationName==='skshine'`), 'skeleton: shimmers');
  await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  check(await P.until(`return getComputedStyle(document.querySelector('#vSkel .sk'),'::after').display==='none'`), 'skeleton: no shimmer with reduced motion');
  await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  check(await P.until(`const d=document.getElementById('loginCard'),bg=getComputedStyle(d).backgroundColor,m=bg.match(/\\d+/g).map(Number);return m[0]<60&&m[1]<60&&m[2]<60`), 'dark theme: the dialog is dark');
  await P.send('Emulation.setEmulatedMedia', { features: [] });

  // ---------- other pages: their own shapes ----------
  await P.go('/planner');
  check(await P.until(`return document.getElementById('vSkel').classList.contains('active')&&!!document.querySelector('#vSkel .skgrid')&&document.title==='Agenda · Akkoord'`) && await P.ev(modal), 'signed out /planner: a planner grid skeleton under the dialog');
  await P.go('/setlijsten');
  check(await P.until(`return !!document.querySelector('#vSkel .skrows .skdot')&&document.title==='Setlijsten · Akkoord'`), 'signed out /setlijsten: setlist rows skeleton');

  // ---------- the Scene: the place's public door, not a login wall (P0-45) ----------
  const D = await page();
  await D.go('/scene');
  check(await D.until(`return !!document.getElementById('scDoor')`) && await D.ev(`const d=document.getElementById('loginCard');return (!d||!d.open)&&!document.querySelector('main').inert&&document.getElementById('scDoorH').textContent==='De Scene'&&!!document.querySelector('#scDoor a#scDoorAgenda[href="/uitagenda"]')&&!document.getElementById('scDoorListen')&&document.getElementById('scDoorAsk')?.getAttribute('href')==='/aanvragen?muzikant=1'&&document.title==='Scene · Akkoord'`),
    'signed out /scene: a public view (Uitagenda, Inloggen, Erbij vragen), no dialog', await D.ev(`return document.getElementById('vScene')?.innerText.slice(0,300)`));
  const dasked = await apis(D);
  check(!dasked.some(p => BAND_API.test(p) || p.startsWith('/api/scene')), 'signed out /scene: no band or Scene data requested', dasked);
  await D.go('/scene/prikbord');
  check(await D.until(`return !!document.getElementById('scDoor')`) && await D.ev(`const d=document.getElementById('loginCard');return !d||!d.open`), 'signed out on a Scene tab (/scene/prikbord): the same door');
  await D.click('#scDoorLogin');
  check(await D.until(modal), 'the door: Inloggen opens the dialog');
  const code0 = await deviceCode(A);
  await signIn(D, code0);
  check(await D.until(`return ${bare}==='/scene/prikbord'&&document.body.dataset.ready==='1'&&!document.getElementById('scDoor')&&!!document.getElementById('scTabs')`, 12000), 'signed in from the door: the Scene itself, same tab', await D.ev(`return location.pathname`));

  // ---------- sign in by code: /liedjes loads with real data ----------
  const code = await deviceCode(A);
  await P.go('/liedjes');
  await P.until(modal);
  await signIn(P, code);
  check(await P.until(`return ${bare}==='/liedjes'&&location.pathname.startsWith('/b/${slug}/')&&document.body.dataset.ready==='1'&&document.getElementById('vSongs').classList.contains('active')&&document.getElementById('sList').textContent.includes('Maanlied')`, 12000),
    'sign in by code: the songs page loads at /liedjes with the band\'s songs', await P.ev(`return [location.pathname, document.getElementById('sList')?.textContent.slice(0,120)]`));
  check(await P.ev(`const d=document.getElementById('loginCard');return (!d||!d.open)&&!document.getElementById('vSkel').classList.contains('active')&&!document.querySelector('main').inert`), 'signed in: the dialog is gone and the page is live');

  // ---------- a deep link keeps its route ----------
  const night = 'n2024-01-12__0';
  const Q = await page();
  await Q.go(`/b/${slug}/opnames/sessie/${night}`);
  check(await Q.until(modal) && await Q.ev(`return !!document.querySelector('#vSkel .skwave')&&document.title==='Opnames · Akkoord'&&document.querySelector('[data-nav=opnames]').classList.contains('on')`), 'deep link signed out: the Opnames skeleton under the dialog');
  const code2 = await deviceCode(A);
  await signIn(Q, code2);
  // The old address follows its night after sign-in (W60): a loose night opens its own page, /afspraak/los/{id}.
  check(await Q.until(`return (location.pathname==='/b/${slug}/opnames/sessie/${night}'&&document.getElementById('vRec').classList.contains('active')||/^\\/b\\/${slug}\\/afspraak\\/los\\/\\d+$/.test(location.pathname)&&document.getElementById('vAfspraak')?.classList.contains('active'))&&document.body.dataset.ready==='1'&&!document.getElementById('loginCard')?.open`, 12000),
    'deep link: /opnames/sessie/… leads to its night after sign-in', await Q.ev(`return location.pathname`));

  // ---------- phone: a bottom sheet over the skeleton ----------
  const R = await page();
  await R.size(390, 844);
  await R.go('/opnames');
  check(await R.until(modal), 'phone: the dialog is open');
  const ph = await R.ev(`const r=document.getElementById('loginCard').getBoundingClientRect();const s=document.querySelector('#vSkel .skside').getBoundingClientRect();return {b:r.bottom,w:r.width,t:r.top,vh:innerHeight,vw:innerWidth,side:s.width,over:document.documentElement.scrollWidth>innerWidth+1}`);
  check(Math.abs(ph.b - ph.vh) < 2 && Math.abs(ph.w - ph.vw) < 2 && ph.t > 80, 'phone: a bottom sheet', ph);
  check(ph.side > 300 && !ph.over, 'phone: the skeleton list fills the width behind it, nothing overflows', ph);
  check(await R.ev(`const c=document.getElementById('loginPair').getBoundingClientRect();return c.bottom<=innerHeight&&c.right<=innerWidth`), 'phone: Koppel dit apparaat is on screen (A2 M47)');

  // ---------- full pages: /aanvragen and share links ----------
  const S = await page();
  await S.go('/aanvragen');
  check(await S.until(`return document.getElementById('vAanvraag').classList.contains('active')&&!!document.getElementById('aqH')`) && await S.ev(`const d=document.getElementById('loginCard');return (!d||!d.open)&&!document.querySelector('main').inert`), '/aanvragen: a full page, no dialog over it');
  const song = (await A.ev(`return (await fetch('/api/songs')).json()`)).find(s => s.title === 'Maanlied');
  await A.go(`/liedjes/${song.id}`);
  await A.until(`return document.getElementById('sTitle')?.textContent.includes('Maanlied')`);
  await songAction(A,'scat'); await A.until(`return !!document.querySelector('#inspB [data-a=scat]')`); await A.click('#inspB [data-a=scat]');
  const scat = await A.until(`return document.getElementById('scatLink')?.getAttribute('href')`);
  await S.go(scat);
  check(await S.until(`return !!document.querySelector('#scatView .ak-page')`) && await S.ev(`const d=document.getElementById('loginCard');return !d||!d.open`), 'share link: the scat sheet, no dialog over it', scat);
  check(await S.ev(`const b=document.getElementById('scatBand');return !!b?.offsetWidth&&b.textContent.includes('Gedeeld door Wolven')&&!document.getElementById('scatPage')`), 'share link: names the band that shared it; no band page link while it has none (S84)', await S.ev(`return document.querySelector('#scatView .bar')?.innerText`));
  await S.go('/grepen');
  check(await S.until(`return document.getElementById('vGrepen').classList.contains('active')`) && await S.ev(`const d=document.getElementById('loginCard');return !d||!d.open`), '/grepen: the chord library stays a full page (share-code imports)');
  await S.go('/ik/account');
  check(await S.until(`return !!document.querySelector('#ikAccount #restoreForm')`) && await S.ev(`const d=document.getElementById('loginCard');return !d||!d.open`), '/ik/account: Account herstellen stays a full page');
  // Ik in the rail signed out: Instellingen (this device) and Account herstellen, nothing personal.
  check(await S.ev(`const a=document.querySelector('nav.rail a[data-nav=ik]');return !!a&&a.offsetWidth>0&&a.classList.contains('on')&&a.getAttribute('href').endsWith('/ik/instellingen')`), 'signed out: Ik in the rail (lit), pointing at Instellingen');
  check(JSON.stringify(await S.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab)`)) === '["instellingen"]' && JSON.stringify(await S.ev(`return [...document.querySelectorAll('#ikGroups .sgroup')].map(g=>g.dataset.group)`)) === '["weergave","muziek","luisteren","dit-apparaat","account"]' && JSON.stringify(await S.ev(`return [...document.querySelectorAll('#ikSetTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.settab)`)) === '["overal","apparaat","veilig"]', 'signed out: Ik shows only Instellingen, with Weergave, grips and chords, Luisteren, this device and Account herstellen (no Per band)', await S.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab)`));
  // From there, Inloggen in the Ik menu brings the dialog back.
  await S.click('#whoBtn');
  await S.until(`return [...document.querySelectorAll('.ctx button')].some(b=>b.textContent.startsWith('Inloggen'))`);
  const so = await S.ev(`return [...document.querySelectorAll('.ctx [role=menuitem]')].map(b=>b.querySelector('.mi-l').firstChild.textContent.trim())`);
  check(JSON.stringify(so) === JSON.stringify(['Inloggen', 'Instellingen', 'Herstelcode gebruiken', 'Over Akkoord', 'Privacy en huisregels']), 'signed out: the Ik menu is short', so);
  await S.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Inloggen')).click()`);
  check(await S.until(`return ${bare}==='/liedjes'&&document.getElementById('loginCard')?.open`), 'Ik menu → Inloggen: back to the dialog over the songs skeleton');

  // The public band page for someone without an account: on a server
  // without mail there is no Volg per e-mail (no form, no jump, no route).
  const pub = await A.ev(`return (await (await fetch('/api/band/page',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({public:{on:true,bio:true,gigs:true}})})).json())?.public?.slug`);
  const html = pub ? await (await fetch(BASE + '/p/' + pub)).text() : '';
  check(/<h1>/.test(html) && !/id="volgForm"|id="volgJump"/.test(html), 'signed out: the public band page has no Volg per e-mail while the server has no mail', pub);
  const post = pub ? await fetch(BASE + '/p/' + pub + '/volgen', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'same-origin' }, body: 'address=fan%40voorbeeld.nl', redirect: 'manual' }) : null;
  check(post?.status === 404, 'and its follow route is closed', post?.status);
  // S84: with the band page public, the shared song links to it.
  await S.go(scat);
  check(await S.until(`const a=document.getElementById('scatPage');return !!a?.offsetWidth&&a.getAttribute('href')===${JSON.stringify('/p/' + pub)}`), 'share link: Naar de bandpagina once the band page is public', await S.ev(`return document.querySelector('#scatView .bar')?.innerHTML`));
  if (process.env.E2E_SHOTS) for (const [w, h, dark] of [[390, 844, false], [1440, 900, false], [390, 844, true], [1440, 900, true]]) {
    await S.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await S.size(w, h); await sleep(300);
    await S.shot(`${process.env.E2E_SHOTS}/signedout-scat-${dark ? 'dark' : 'light'}-${w}.png`);
  }
  await S.send('Emulation.setEmulatedMedia', { features: [] });
  await S.click('#scatPage');
  check(await S.until(`return location.pathname===${JSON.stringify('/p/' + pub)}&&!!document.querySelector('h1')`), 'Naar de bandpagina opens the public band page');

  // The press kit (E98): off by default; switched on with nothing ticked it
  // shows the name only; a ticked part shows; it goes with the public page.
  const kitPut = body => A.ev(`return (await fetch('/api/band/presskit',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body))}})).status`);
  check(pub && (await fetch(BASE + '/p/' + pub + '/perskit')).status === 404, 'signed out: no press kit while the band has not switched it on');
  await A.ev(`return (await fetch('/api/band',{method:'PATCH',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({bio:'Wij spelen liedjes over de maan.'})})).status`);
  check(await kitPut({ on: true, contact_text: 'Boekingen via de band' }) === 200, 'a lid switches the press kit on, nothing ticked');
  const bare0 = await (await fetch(BASE + '/p/' + pub + '/perskit')).text();
  check(/<h1>/.test(bare0) && !bare0.includes('over de maan') && !bare0.includes('Boekingen via de band') && !bare0.includes('Anna') && !bare0.includes('la la') && bare0.includes('id="kitEmpty"'), 'signed out: the kit with nothing ticked shows the name and says nothing was picked; no bio, contact, names or song text');
  await kitPut({ on: true, bio: true, contact: true, contact_text: 'Boekingen via de band' });
  const K = await page();
  await K.size(390, 844);
  await K.send('Page.navigate', { url: BASE + '/p/' + pub + '/perskit' });
  check(await K.until(`return document.readyState==='complete'&&document.getElementById('kitBio')?.textContent.includes('over de maan')&&document.getElementById('kitContactText')?.textContent.includes('Boekingen via de band')`), 'signed out in a browser: the ticked bio and contact on the kit');
  check(await K.ev(`const d=document.getElementById('loginCard');return !d&&document.documentElement.scrollWidth<=innerWidth+1&&!document.querySelector('script')`), 'signed out: the kit is a plain page at 390, no sign-in dialog, no script, nothing overflows');
  await A.ev(`return (await fetch('/api/band/page',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({public:{on:false}})})).status`);
  check((await fetch(BASE + '/p/' + pub + '/perskit')).status === 404, 'signed out: the kit goes with the public page');

} catch (e) { finish(e) }
finish();
