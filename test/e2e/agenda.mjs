// Browser test of the public agenda (DESIGN §7.0.3, UX §4n): De Wolven's
// host ticks Openbaar under Scene in Organiseren; a visitor without an
// account sees the jam on /uitagenda (kind, band, day, region, text; never
// the address, the planner place or who comes), filters by region, gets the
// .ics and the feeds; Ik wil meespelen opens the night's own page, whose
// Al een account? opens the event page, which asks to sign in with a line on why; the admin switch (CLI) gives 404 and hides the tick;
// unticking takes it off the page.
// usage: node test/e2e/agenda.mjs <baseURL> <newWolven> <newKoperkapel> <bin> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { sceneAction } from './scene-check.mjs';
const [BASE, NEW_W, NEW_K, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const page = () => newPage(BASE);
const W = 'de-wolven', K = 'koperkapel';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
// Without a session, from outside the browser (the pages' CSP allows no fetch).
const fetchText = async (_, path) => { const r = await fetch(BASE + path); return { status: r.status, type: r.headers.get('content-type') ?? '', t: await r.text() } };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = iso(new Date(Date.now() + 2 * 864e5));
// A server page (no app): navigate and wait for the document only.
async function plain(p, path) {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  await p.until(`return document.readyState === 'complete'`);
}

try {
  const L = await page(), S = await page(), V = await page();
  await L.join(NEW_W, 'Lars');
  await S.join(NEW_K, 'Sanne');
  cli('trust', '-account', /^(\d+)\s/m.exec(cli('list', '-q', 'Sanne').split('\n').slice(1).find(l => l.includes('Sanne')) ?? '')?.[1] ?? '0', '-lift-probation');
  // ---------- the first day (P0-44): nothing on yet ----------
  await plain(V, '/uitagenda');
  check(await V.ev(`const h=document.querySelector('#empty #host'),a=document.querySelector('#empty a#hostNight');return !!h&&/Organiseer je zelf een avond/.test(h.textContent)&&a?.getAttribute('href')==='/scene/spelen?organiseren=1'`), 'empty uitagenda: a hosting line says how a night gets here, with Een avond organiseren', await V.ev(`return document.getElementById('empty')?.innerText ?? document.body.innerText.slice(0,400)`));
  for (const w of [390, 1440]) {
    await V.size(w, w === 390 ? 844 : 1000);
    await sleep(150);
    check(await V.ev(`const a=document.getElementById('hostNight'),r=a?.getBoundingClientRect();return !!r&&r.width>=44&&r.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth+1`), `empty uitagenda: Een avond organiseren fits at ${w}`);
    if (process.env.SHOTS) await V.shot(`${process.env.SHOTS}/agenda-firstday-${w}.png`);
  }
  await L.send('Page.bringToFront');
  await L.go('/scene/spelen');
  check(await L.until(`const f=document.getElementById('scFirst');return !!f&&/Zet een vaste avond op/.test(f.textContent)&&f.querySelector('a')?.getAttribute('href')==='/scene/spelen?vaste-avond=1'&&!/Nog niets gedeeld/.test(document.getElementById('scList').textContent)`), 'first day: Spelen offers a band lid Zet een vaste avond op', await L.ev(`return document.getElementById('scList')?.innerText`));
  await sceneAction(L, 'first-series', '#scFirst a');
  // The one Vaste avond form (E60 review): who hosts, when, who sees it and Herhalen in one sheet.
  check(await L.until(`const f=document.querySelector('#scSeriesNew #scHost');return !!f&&!!f.querySelector('[name=host][value=band]:checked')&&!!f.querySelector('[name=host][value=self]')&&!!f.querySelector('[name=vis][value=hub]')&&+f.elements.monthly_count.value>=2&&!f.querySelector('[name=monthly_count] option[value="0"]')&&f.elements.kind.value==='jam'`, 8000), 'Zet een vaste avond op: one sheet with the host, who sees it, the date and Herhalen', await L.ev(`return document.getElementById('scMain')?.innerText.slice(0,600)`));
  await L.ev(`const f=document.querySelector('#scSeriesNew #scHost');f.elements.host.value='self';f.querySelector('[name=host][value=self]').dispatchEvent(new Event('change',{bubbles:true}))`);
  // Lars is new here: hosting as himself waits for the end of his probation, and the sheet says so.
  check(await L.until(`const w=document.querySelector('#scSeriesNew #scWhy');return !!w&&/proeftijd/.test(w.textContent)&&!!document.querySelector('#scSeriesNew [name=host][value=self]:checked')&&!document.querySelector('#scSeriesNew #scHost')`), 'Ikzelf during probation: the choice stays and the sheet says when', await L.ev(`return document.getElementById('scSeriesNew')?.innerText`));
  await L.ev(`document.querySelector('#scSeriesNew [name=host][value=band]').click()`);
  check(await L.until(`return !!document.querySelector('#scSeriesNew #scHost [name=vis][value=hub]')`), 'back to the band: its audience choice returns');
  const ev = (await call(L, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'Oefenhok Noord', note: 'Geheime notitie' })).j;

  // ---------- the host: Openbaar under Scene ----------
  await L.go(`/b/${W}/scene/${ev.id}`);
  check(await L.until(`return !!document.getElementById('scHost')`), 'host: Organiseren');
  check(await L.ev(`return !!document.querySelector('#gigAudience [data-a=announce]') && document.querySelector('[data-visibility]').hidden`), 'a gig uses one audience line');
  await L.ev(`const k=document.querySelector('#scHost [name=kind]');k.value='jam';k.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.ev(`return document.getElementById('scPublic')?.hidden===true`), 'Openbaar hidden while the event is band-only');
  await L.ev(`document.querySelector('#scHost [name=vis][value=hub]').click()`);
  check(await L.until(`return document.getElementById('scPublic')?.hidden===false`), 'choosing Scene shows Openbaar');
  check(await L.ev(`return !document.querySelector('#scPublic [name=public]').checked&&document.getElementById('scPublic').textContent.includes('Ook zichtbaar voor mensen zonder account')`), 'Openbaar: off by default, with what it means');
  // The jam's instruments are rows of the one list (J57), as in jam.mjs.
  await L.ev(`const fill=(f,l)=>{const ol=f.querySelector('.scinsts');while(ol.children.length<l.length)f.querySelector('[data-sc=addinst]').click();while(ol.children.length>l.length)ol.lastElementChild.remove();l.forEach(([w,n],i)=>{const li=ol.children[i];li.querySelector('select').value=w;li.querySelector('[name=jcap]').value=n||''})};const f=document.getElementById('scHost');f.querySelector('[name=kind]').value='jam';f.elements.kind.dispatchEvent(new Event('change',{bubbles:true}));fill(f,[['gitaar',3],['drums',1]]);f.querySelector('[name=region]').value='utrecht';
    f.querySelector('[name=address]').value='Kerkstraat 12';f.querySelector('[name=blurb]').value='Blues en funk, iedereen welkom. Neem je eigen kabel mee.';
    f.querySelector('[name=public]').checked=true;f.requestSubmit()`);
  check(await L.until(`return !!document.getElementById('scIsPublic')&&document.querySelector('#scPublic [name=public]')?.checked`), 'host: saved as Openbaar');
  if (process.env.SHOTS) {
    await L.size(1440, 1000);
    await L.ev(`document.getElementById('scPublic').closest('fieldset').scrollIntoView({block:'center'})`);
    await sleep(200);
    await L.shot(`${process.env.SHOTS}/agenda-organiseren.png`);
  }
  // Someone from another band comes: their name never goes public.
  check((await call(S, 'PUT', `/api/scene/events/${ev.id}/rsvp`, { category: 'publiek', show_name: true })).status === 200, 'Sanne signs up (show name)');

  // A gig Openbaar on the band page is on the public agenda too (the band page's region, never its place).
  const gig = (await call(L, 'POST', '/api/planner/events', { day: iso(new Date(Date.now() + 9 * 864e5)), part: 'avond', kind: 'optreden', start: '21:00', place: 'Café De Kroeg' })).j;
  check((await call(L, 'PUT', '/api/band/page', { region: 'amsterdam', public: { on: true, gigs: true } })).status === 200
    && (await call(L, 'PUT', `/api/band/page/gigs/${gig.id}`, { public: true })).status === 204, 'setup: a gig Openbaar on the band page');

  // ---------- the visitor: /uitagenda ----------
  await plain(V, '/uitagenda');
  check(await V.ev(`return !document.querySelector('form, .month [href^="/aanvragen"], [href^="/i/"]')`), 'a visitor cannot send requests to a band from the public agenda');
  check(await V.ev(`const links=[...document.querySelectorAll('[href^="/aanvragen"]')];
    return links.length===2 && links.every(a=>a.closest('section.sub')) &&
      ['/aanvragen','/aanvragen?muzikant=1'].every(path=>links.some(a=>a.getAttribute('href')===path))`),
    'the public agenda offers only the two general requests for the admin');
  const card = `#e${ev.id}`;
  check(await V.ev(`return !!document.querySelector('${card}')`), 'visitor: the jam is on /uitagenda');
  const txt = await V.ev(`return document.querySelector('${card}').textContent`);
  check(txt.includes('Open jam') && txt.includes('De Wolven') && txt.includes('Regio: Utrecht e.o.') && txt.includes('20:30') && txt.includes('Blues en funk'), 'card: kind, band, time, region, text', txt);
  const html = await V.ev(`return document.documentElement.outerHTML`);
  check(await V.ev(`return document.querySelector('#e${gig.id}')?.textContent.includes('Regio: Amsterdam e.o.')&&!!document.querySelector('#e${gig.id} a[href^="/p/"]')`), 'the band page gig: listed, linking to the band page');
  check(!['Kerkstraat', 'Oefenhok', 'Café De Kroeg', 'Geheime', 'Sanne', 'Koperkapel'].some(w => html.includes(w)), 'never the address, the place, the note or who comes');
  check(await V.ev(`return document.title==='Uitagenda · Akkoord'&&!!document.querySelector('meta[property="og:title"]')&&document.querySelector('meta[name=description]').content.includes('2 evenementen')`), 'title, description and OpenGraph');
  check(await V.ev(`return !!document.querySelector('#regions a[href="/uitagenda?regio=utrecht"]')`), 'region filter: Utrecht offered');
  // An organiser finds the door from the agenda (one tap). Without a Bemiddelaar it leads to the bands
  // (Vraag een band of muzikant, E59); with one, Avond aanvragen, and on a band page only when the band is Boekbaar.
  check(await V.ev(`const a=document.querySelector('header.top a#avond[href="/avond?via=uitagenda"]'),r=a?.getBoundingClientRect();return !!r&&r.width>0&&r.bottom<innerHeight&&a.textContent.includes('Vraag een band of muzikant')`), 'organiser: the door in the agenda header, above the fold, to the bands while nobody mediates');
  const pub = (await call(L, 'GET', '/api/band/page')).j?.public_url;
  await plain(V, pub);
  check(pub && await V.ev(`return !!document.querySelector('h1')&&!document.querySelector('a[href^="/avond"]')`), 'band page: no Avond aanvragen while the band is not Boekbaar', pub);
  // The public pages link to each other (P0-45): the band page to the agenda, the agenda never to itself.
  check(await V.ev(`return !!document.querySelector('footer a#doorAgenda[href="/uitagenda"]')`), 'band page: its footer links the Uitagenda');
  await V.ev(`document.getElementById('doorAgenda').click()`);
  check(await V.until(`return location.pathname==='/uitagenda'&&!!document.querySelector('${card}')`, 8000) && await V.ev(`return !document.getElementById('doorAgenda')&&!document.getElementById('doorHouse')&&document.querySelector('h1').textContent==='Uitagenda'`), 'band page → Uitagenda in one tap; no place name set: just Uitagenda');
  await plain(V, pub);
  check((await call(L, 'PUT', '/api/band/boekbaar', { on: true, kinds: ['feest'], region: 'amsterdam' })).status === 200, 'setup: the band turns Boekbaar on');
  await plain(V, pub);
  check(await V.ev(`return !document.querySelector('a[href^="/avond"]')&&!!document.querySelector('#askJump')`), 'band page: Boekbaar but no Bemiddelaar on the server: Vraag het de band, no mediated door');
  const lars = /^(\d+)\s/m.exec(cli('list', '-q', 'Lars').split('\n').slice(1).find(l => l.includes('Lars')) ?? '')?.[1];
  cli('mediator', '-account', lars);
  await plain(V, '/uitagenda');
  check(await V.ev(`return document.querySelector('a#avond')?.textContent.includes('Vraag een avond aan')`), 'with a Bemiddelaar: Vraag een avond aan in the header');
  await plain(V, pub);
  check(await V.ev(`const a=document.querySelector('.actions a#avond'),r=a?.getBoundingClientRect();return !!r&&r.width>0&&r.bottom<innerHeight&&a.textContent.includes('Deze band vragen voor een avond')&&a.getAttribute('href').startsWith('/avond?via=')`), 'band page: Avond aanvragen in the hero once Boekbaar');
  await V.ev(`document.querySelector('a#avond').click()`);
  check(await V.until(`return location.pathname==='/avond'&&!!document.getElementById('avForm')&&document.querySelector('#avForm [name=via]')?.value.length>0`, 8000), 'the link opens the request form, noting where it came from');
  check(await V.ev(`const b=new URLSearchParams(location.search).get('band');return !!b&&document.querySelector('#avWishes').value.includes(b)&&document.querySelector('#avForm').innerText.includes('voorkeur')`), 'the band is an editable wish with an explanation, never a booking');
  await plain(V, '/uitagenda');
  if (process.env.SHOTS) {
    await V.size(1440, 1000); await sleep(200); await V.shot(`${process.env.SHOTS}/agenda-1440.png`);
    await V.size(390, 844); await sleep(200); await V.shot(`${process.env.SHOTS}/agenda-390.png`);
    await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(100); await V.shot(`${process.env.SHOTS}/agenda-390-light.png`);
    await V.size(1440, 1000); await sleep(200); await V.shot(`${process.env.SHOTS}/agenda-1440-light.png`);
    await V.send('Emulation.setEmulatedMedia', { features: [] });
  }
  await plain(V, '/uitagenda?regio=zwolle');
  check(await V.ev(`return !!document.getElementById('empty')&&!document.querySelector('${card}')&&document.querySelector('#regions [aria-current]')?.textContent==='Zwolle e.o.'`), 'region filter: Zwolle has nothing');
  if (process.env.SHOTS) { await V.shot(`${process.env.SHOTS}/agenda-empty.png`) }
  await plain(V, '/uitagenda?regio=utrecht');
  check(await V.ev(`return !!document.querySelector('${card}')&&!document.querySelector('#e${gig.id}')&&document.querySelector('#feedUrl').textContent.endsWith('/uitagenda.ics?regio=utrecht')`), 'region filter: Utrecht, and the feed link follows it');

  // ---------- feeds ----------
  const one = await fetchText(V, `/uitagenda.ics?id=${ev.id}`);
  check(one.status === 200 && one.type.startsWith('text/calendar') && one.t.includes(`UID:agenda-${ev.id}@`) && one.t.includes('STATUS:CONFIRMED') && !one.t.includes('Kerkstraat'), 'In je agenda zetten: one event, no address', one.t);
  const rss = await fetchText(V, '/uitagenda.rss');
  check(rss.status === 200 && await L.ev(`const d=new DOMParser().parseFromString(${JSON.stringify(rss.t)},'application/xml');return !d.querySelector('parsererror')&&d.querySelectorAll('item').length===2&&d.querySelector('item title').textContent.includes('Open jam · De Wolven')`), 'RSS: valid, two items');

  // ---------- Ik wil meespelen: the night's page, then sign in with a reason (P0-40) ----------
  await plain(V, '/uitagenda');
  await V.click(`${card} a[href="/uitagenda/${ev.id}#meespelen"]`);
  check(await V.until(`return location.pathname==='/uitagenda/${ev.id}'&&!!document.getElementById('play')`, 10000), 'Ik wil meespelen opens the night\'s own page');
  await V.click('#haveAccount');
  check(await V.until(`return location.pathname==='/scene/${ev.id}'&&!!document.getElementById('loginScene')`, 10000), 'Al een account? opens the event page and asks to sign in');
  check(await V.ev(`return document.getElementById('loginH').textContent.includes('Inloggen om je aan te melden')&&!!document.querySelector('#loginSceneNew a[href="/uitagenda/${ev.id}"]')`), 'the dialog says why, and leads back to that night (M49)');
  if (process.env.SHOTS) { await V.shot(`${process.env.SHOTS}/agenda-signin.png`); await V.size(390, 844); await sleep(200); await V.shot(`${process.env.SHOTS}/agenda-signin-390.png`); await V.size(1440, 1000) }
  // Signed in (Sanne), the same address opens the event itself.
  await S.go(`/scene/${ev.id}`);
  check(await S.until(`return !!document.getElementById('scEvent')&&!document.getElementById('loginCard')?.open`), 'signed in: /scene/{id} is the event page');
  // An old link (an Aanmelden from before the move) still lands on the event.
  await S.go(`/overleg/scene/${ev.id}`);
  check(await S.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')==='/scene/${ev.id}'&&!!document.getElementById('scEvent')`), 'signed in: /overleg/scene/{id} redirects to /scene/{id}');

  // ---------- the admin switch ----------
  cli('set', 'public_agenda', 'off');
  check((await fetchText(V, '/uitagenda')).status === 404 && (await fetchText(V, '/uitagenda.ics')).status === 404 && (await fetchText(V, '/uitagenda.rss')).status === 404, 'admin off: page and feeds 404');
  await L.go(`/b/${W}/scene/${ev.id}`);
  check(await L.until(`return !!document.getElementById('scHost')`) && !(await L.ev(`return !!document.getElementById('scPublic')`)), 'admin off: no Openbaar tick');
  cli('set', 'public_agenda', 'on');
  await L.go(`/b/${W}/scene/${ev.id}`);
  await L.until(`return !!document.querySelector('#scPublic [name=public]')`);
  await L.ev(`const f=document.getElementById('scHost');f.querySelector('[name=public]').checked=false;f.requestSubmit()`);
  check(await L.until(`return !document.getElementById('scIsPublic')`), 'host: unticks Openbaar');
  await plain(V, '/uitagenda');
  check(await V.ev(`return !document.querySelector('${card}')&&!!document.querySelector('#e${gig.id}')`), 'unticked: off the public agenda (the gig stays)');
  // One announcement from the planner. A later date starts with the same choices.
  await L.send('Page.bringToFront');
  const planGig = async offset => (await call(L, 'POST', '/api/planner/events', { day: iso(new Date(Date.now()+offset*864e5)), part:'avond', kind:'optreden', state:'bevestigd', start:'20:15', place:'Besloten adres' })).j;
  const next = await planGig(15);
  const open = async item => {
    await L.go(`/b/${W}/planner/${item.day.slice(0,7)}?event=${item.id}`);
    await L.until(`return !!document.querySelector('[data-a=announce][data-id="${item.id}"]')`);
    await L.click(`[data-a=announce][data-id="${item.id}"]`);
  };
  await open(next);
  check(await L.until(`return !!document.querySelector('#gigAnnounce [name=followers]')`),'planner: Laten weten');
  await L.ev(`const f=document.querySelector('#gigAnnounce');f.querySelector('[name=audience][value=public]').click();f.elements.followers.click();f.elements.region.value='utrecht';f.requestSubmit()`);
  check(await L.until(`return !document.querySelector('#gigAnnounce')`),'planner: announcement saved');
  const later = await planGig(20);
  await open(later);
  check(await L.until(`const f=document.querySelector('#gigAnnounce');return f&&f.elements.audience.value==='band'&&!f.elements.followers.checked&&!f.elements.promo.checked&&f.elements.promo.disabled&&f.elements.followers.disabled`), 'planner: a new gig starts inside the band even after a public announcement');
  const laterScene = await call(L, 'GET', `/api/scene/events/${later.id}`);
  check(!laterScene.j.event.public,'planner: suggested choices have not published anything');
  check((await call(S,'PUT',`/api/scene/events/${next.id}/rsvp`,{category:'publiek',show_name:false})).status===200,'guest signs up without showing their name');
  const prev = iso(new Date(Date.now()-2*864e5));
  const moved = await call(L,'PUT',`/api/planner/events/${next.id}`,{day:prev,rev:next.rev,kind:'optreden',start:'20:15',part:'avond',state:'bevestigd'});
  check(moved.status===200,'setup: past gig',moved.status);
  await open({day:prev,id:next.id});
  check(await L.until(`return document.getElementById('inspB').textContent.includes('Hoe ging het')&&document.getElementById('inspB').textContent.includes('Sanne')`),'planner: RSVP name in the band-only recap');
  finish();
} catch (e) { finish(e) }
