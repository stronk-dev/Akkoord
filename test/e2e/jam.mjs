import { sceneAction, sceneResult } from './scene-check.mjs';
import { listenShots } from './listenshots.mjs';
// Browser test of social events and the open jam (DESIGN §7.0.2, UX §4n).
// De Wolven host a jam tonight; Sanne (Koperkapel) signs up on guitar and
// votes; Joris (De Wolven's aanhang) comes as publiek; the line-up shows;
// Kees (Koperkapel, not signed up) sees the region but no address; Sanne
// sees chords + scat and never the words, until the host shares the words
// of their own eigen werk (and then only that one); the host edits the time,
// address and text on the event page and Sanne hears it moved. The host
// shares a backing track of a pool song with the players (Sanne hears it, Kees not).
// usage: node test/e2e/jam.mjs <baseURL> <newWolven> <newKoperkapel> <directWolven> <directKoperkapel> <bin> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIR_W, DIR_K, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const page = () => newPage(BASE);
const W = 'de-wolven', K = 'koperkapel';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = iso(new Date()), MONTH = TODAY.slice(0, 7);
const ORIG = 'vlinderkoorts', ORIG2 = 'maanlichtdans', COVER = 'zilverspoor';
const SONG = `Title: Nachtvlucht\nKey: C\n\n[Couplet]\nC        G\n${ORIG} in de stille straat\nAm       F\n${ORIG2} tot de ochtend gaat\n`;
const SONG2 = `Title: Waterweg\nKey: G\n\n[Couplet]\nG        D\n${COVER} over het water\n`;
// Every /api response the page reads, recorded before the app starts.
const SPY = `(()=>{const f=window.fetch;window.__net=[];window.fetch=async(...a)=>{const r=await f(...a);try{const u=String(a[0]&&a[0].url||a[0]);if(u.includes('/api/'))r.clone().text().then(t=>window.__net.push([u,r.status,t])).catch(()=>{})}catch{}return r}})()`;
const leak = (p, words) => p.ev(`const w=${JSON.stringify(words)};const hit=s=>w.find(x=>String(s).toLowerCase().includes(x));
  return {dom:hit(document.documentElement.outerHTML)||'',net:(window.__net||[]).filter(n=>hit(n[2])).map(n=>n[0])}`);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });

// S90 review shots: 390 and 1440, light and dark, only with E2E_SHOTS.
const s90shots = async (P, name, sel) => {
  if (!process.env.E2E_SHOTS) return;
  for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
    await P.size(w, w === 390 ? 844 : 1000);
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await P.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
    await new Promise(r => setTimeout(r, 400));
    await P.shot(`${process.env.E2E_SHOTS}/s90-${name}-${w}-${theme}.png`);
  }
  await P.send('Emulation.setEmulatedMedia', { features: [] });
  await P.send('Emulation.clearDeviceMetricsOverride');
};
try {
  const L = await page(), S = await page(), G = await page(), Kp = await page();
  for (const p of [L, S, G, Kp]) await visible(p);
  for (const p of [S, Kp]) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  await L.join(NEW_W, 'Lars');
  await S.join(NEW_K, 'Sanne');
  await G.join(DIR_W, 'Joris');
  await Kp.join(DIR_K, 'Kees');
  // Established musicians: a new account's probation (trust.mjs) would hold Sanne's signup for the host.
  for (const n of ['Sanne', 'Kees']) cli('trust', '-account', acct(n), '-lift-probation');
  // Joris is De Wolven's aanhang (lowering a tier is immediate).
  const gid = (await call(G, 'GET', '/api/me')).j.id;
  check((await call(L, 'PUT', `/api/members/${gid}/tier`, { tier: 'aanhang' })).status === 200, 'setup: Joris is aanhang');
  const orig = (await call(L, 'POST', '/api/songs', { body: SONG })).j;
  const cover = (await call(L, 'POST', '/api/songs', { body: SONG2 })).j;
  const ev = (await call(L, 'POST', '/api/planner/events', { day: TODAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'Oefenhok' })).j;

  // ---------- the host band makes it a jam on the scene ----------
  await L.go(`/b/${W}/planner/${MONTH}`);
  await L.click(`.pday[data-day="${TODAY}"] .dn`);
  check(await L.until(`return !!document.querySelector('#inspB [data-scene="${ev.id}"]')`), 'planner: the event has a Scene link');
  await L.click(`#inspB [data-scene="${ev.id}"]`);
  check(await L.until(`return location.pathname.endsWith('/scene/${ev.id}')&&!!document.getElementById('scHost')`), 'Scene link opens the event page with the host form');
  // The jam's instruments are rows of the one list (J57): an instrument and its places.
  await L.ev(`const fill=(f,l)=>{const ol=f.querySelector('.scinsts');while(ol.children.length<l.length)f.querySelector('[data-sc=addinst]').click();while(ol.children.length>l.length)ol.lastElementChild.remove();l.forEach(([w,n],i)=>{const li=ol.children[i];li.querySelector('select').value=w;li.querySelector('[name=jcap]').value=n||''})};const f=document.getElementById('scHost');f.querySelector('[name=vis][value=hub]').click();f.querySelector('[name=kind]').value='jam';f.elements.kind.dispatchEvent(new Event('change',{bubbles:true}));f.elements.level.value='beginners';fill(f,[['gitaar',3],['drums',1]]);
    f.querySelector('[name=region]').value='utrecht';f.querySelector('[name=address]').value='Kerkstraat 12';f.querySelector('[name=blurb]').value='Blues en funk, iedereen welkom';f.requestSubmit()`);
  check(await L.until(`return !!document.querySelector('#scHost .scinst select')&&document.getElementById('scTitle').textContent.includes('Open jam')`), 'host: saved as an open jam on the scene');
  check(await L.ev(`return document.getElementById('scLevelText').textContent==='Beginners welkom' && !!document.querySelector('[data-sc=share]')`), 'a beginner-friendly evening can be shared by signed-in link');
  check(await L.ev(`return [...document.querySelectorAll('#scHost .scinst select optgroup')].map(g=>g.label).join('|').includes('Blazers')`), 'host: the instruments come from the one list, grouped by family');
  await L.ev(`const fill=(f,l)=>{const ol=f.querySelector('.scinsts');while(ol.children.length<l.length)f.querySelector('[data-sc=addinst]').click();while(ol.children.length>l.length)ol.lastElementChild.remove();l.forEach(([w,n],i)=>{const li=ol.children[i];li.querySelector('select').value=w;li.querySelector('[name=jcap]').value=n||''})};const f=document.getElementById('scHost');fill(f,[['gitaar',2],['drums',1]]);f.querySelector('[name=rules]').value='Speel zacht als een ander soleert.';
    f.elements.monthly_count.value='3'; f.elements.monthly_count.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.ev(`return /Elke [1-5]e/.test(document.querySelector('#scDates').textContent) && document.querySelector('#scDates').textContent.split(' · ').length===3`), 'host previews three dates before publishing');
  const previewShots = process.env.SHOTS || process.env.E2E_SHOTS;
  if (previewShots) {
    for (const w of [390,1440]) {
      await L.size(w,w===390?844:1000);
      await L.ev(`document.querySelector('#scDates').scrollIntoView({block:'center'})`);
      check(await L.ev(`const r=document.getElementById('scDates').getBoundingClientRect();return r.width>0 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight`), 'the dates fit at '+w);
      await L.shot(`${previewShots}/jam-repeat-${w}.png`);
    }
    await L.size(1280,900);
  }
  await L.ev(`document.getElementById('scHost').requestSubmit()`);
  check(await L.until(`return document.querySelector('#scSeries')?.textContent.includes('Vaste avond') && !document.querySelector('[name=monthly_count]')`), 'host edits a single evening after saving the series');
  check(await L.until(`return [...document.querySelectorAll('#scHost .scinst')].some(li=>li.querySelector('select').value==='gitaar'&&li.querySelector('[name=jcap]').value==='2')`), 'host: instruments with places and house rules');
  // The pool: two songs of the band; one marked as their own original.
  for (const s of [orig, cover]) {
    await L.until(`const x=document.getElementById('scHostSong');if(!x||x.options.length<3)return false;x.value='${s.id}';x.form.requestSubmit();return true`);
    await L.until(`return document.querySelectorAll('#scPool [data-pool]').length===${s === orig ? 1 : 2}`);
  }
  check(await L.ev(`return document.querySelectorAll('#scPool [data-pool]').length`) === 2, 'host: two songs in the pool');
  // Eigen werk is the song's own mark (G26 Q1): no per-jam tick; the pool reads it from the song.
  check(!(await L.ev(`return !!document.querySelector('#scPool [data-sc=orig]')`)), 'host: no per-jam "eigen nummer" tick');
  check((await call(L, 'PATCH', `/api/songs/${orig.id}`, { work: 'own', base: orig.rev })).status === 200, 'host: Nachtvlucht is marked eigen werk on the song');
  const poolIds = await L.ev(`return [...document.querySelectorAll('#scPool [data-pool]')].map(li=>+li.dataset.pool)`);
  await call(L, 'PUT', `/api/scene/events/${ev.id}/pool/${poolIds[1]}`, { original: true }); // an old client's tick on the cover decides nothing
  await L.go(`/b/${W}/scene/${ev.id}`);
  check(await L.until(`const li=document.querySelectorAll('#scPool [data-pool]');return li.length===2&&li[0].textContent.includes('eigen werk van de host')&&!li[1].textContent.includes('eigen werk')`), 'host: the pool reads eigen werk from the song, the cover stays repertoire',
    await L.ev(`return document.getElementById('scPool')?.textContent`));
  check(await L.until(`return document.getElementById('scShareLyricsHint')?.textContent.includes('echte tekst')&&document.getElementById('scShareLyricsHint').textContent.includes('Covers blijven akkoorden en scat')`), 'host: Tekst delen says plainly that other bands see the real lyrics of eigen werk only');
  await s90shots(L, 'jam-host-pool', '#scPool');
  await s90shots(L, 'jam-share-lyrics', '#scShareLyricsHint');

  // ---------- a musician of another band signs up on guitar ----------
  check((await call(S, 'PUT', '/api/planner/roles', { roles: ['gitaar'], usual: ['gitaar'] })).status === 200, 'Sanne plays guitar');
  await S.go(`/b/${K}/scene`);
  check(await S.until(`return !!document.querySelector('#scWeek a[href="/scene/${ev.id}"]')`),'Voor jou includes the jam this week');
  check(await S.ev(`const marks=document.querySelectorAll('#scWeek .scene-measure time');
    const link=document.querySelector('#scWeek .scene-measure a[data-spot][href="/scene/${ev.id}"]');
    return marks.length===14 && link?.offsetWidth>=44 && link.offsetHeight>=44 && link.getAttribute('aria-label').includes('Speelbeurt voor jou')`),
    'two weeks of evenings show a matching guitar place and link to that jam');
  await S.click('#scTabs [data-tab=agenda]');
  check(await S.until(`return !!document.querySelector('#scAgenda')&&!!document.querySelector('#scList [data-ev="${ev.id}"]')`), 'Sanne: the scene agenda lists the jam');
  check(await S.ev(`return document.querySelector('#scList [data-ev="${ev.id}"]').textContent.includes('Utrecht e.o.')`), 'agenda: region shown (its label from the one list)');
  check(await S.ev(`return document.querySelector('#scRegion option[value=utrecht]')?.textContent==='Utrecht e.o.'`), 'agenda: the region filter offers it by id');
  const dates = await S.ev(`return [...document.querySelectorAll('#scList [data-ev]')].filter(a=>a.textContent.includes('van de maand')).map(a=>a.dataset.ev)`);
  check(new Set(dates).size===3, 'three distinct dates on the scene agenda');
  check(await S.ev(`return document.querySelector('#scList [data-ev="${ev.id}"] .scgap')?.textContent==='Speelbeurt voor gitaar'`), 'a place that matches her instrument');
  for (const w of [390, 1440]) {
    await S.size(w, w === 390 ? 844 : 1000);
    check(await S.until(`const d=document.querySelector('#scDays');return d?.children.length===7 && !!d.offsetWidth===${w===1440} && document.querySelector('#scDays [data-day="${TODAY}"]:enabled') && document.documentElement.scrollWidth<=window.innerWidth`), `Uitagenda: seven-day strip only on desktop and no page overflow at ${w}`);
  }
  await S.click('#scPeriods [data-period=tonight]');
  check(await S.until(`return document.querySelectorAll('#scList [data-ev]').length===1 && !!document.querySelector('#scList [data-ev="${ev.id}"]')`), 'only tonight');
  await S.click('#scPeriods [data-period=series]');
  check(await S.until(`return document.querySelectorAll('#scList [data-ev]').length===3`), 'recurring evenings');
  await S.click(`#scList [data-series="${ev.id}"]`);
  check(await S.until(`return document.querySelectorAll('#scList [data-series][aria-pressed=true]').length===3`), 'following one date follows the series');
  await S.go('/scene/spelen');
  check(await S.until(`return !!document.querySelector('#scPeriods [data-period=series][aria-pressed=true]')`), 'remember the selected period');
  check(await S.ev(`return document.querySelectorAll('#scList [data-series][aria-pressed=true]').length===3`), 'follow remembered across reloads');
  await S.click('#scPeriods [data-period=week]');
  for (let i=0; i<2; i++) await call(S, 'GET', '/api/convs/counts');
  const prompts = async () => (await call(S, 'GET', '/api/notices')).j.filter(n => n.kind === 'scene-event' && n.what === 'series');
  const reminders = await prompts();
  check(reminders.length === 1 && reminders[0].event === ev.id, 'one prompt for this week');
  await S.click('#noticeBtn');
  const invitation = `.ntl [data-n="${reminders[0].id}"]`;
  check(await S.until(`return document.querySelector('${invitation}')?.textContent.includes('Ik speel mee')`), 'the jam invitation in the bell');
  await S.click(invitation);
  check(await S.until(`return location.hash==='#meespelen' && document.querySelector('#scRsvp [name=cat][value=meespelen]')?.checked && !document.querySelector('#scStatus')`), 'go to sign-up for this date without answering yet');
  check(await S.ev(`return document.querySelector('#scFollow[aria-pressed=false]') && !!document.querySelector('#scSeries [data-series][aria-pressed=true]')`), 'following the jam does not follow the band');
  await S.click('#scSeries [data-series]');
  check(await S.until(`return !!document.querySelector('#scSeries [data-series][aria-pressed=false]')`) && !(await prompts()).length, 'unfollow the series on a single date');
  check(!(await S.ev(`return document.getElementById('scEvent').textContent.includes('Kerkstraat')`)), 'Sanne before signing up: no address');
  await S.ev(`const f=document.getElementById('scRsvp');f.querySelector('[name=cat][value=meespelen]').click();f.querySelector('[name=instrument]').value='gitaar';
    f.querySelector('[name=rules]').checked=true`);
  await sceneAction(S, 'join', '#scRsvp [type=submit]');
  check(await S.until(`return document.getElementById('scStatus')?.textContent.includes('Je bent aangemeld')`), 'Sanne: signed up on guitar');
  await sceneResult(S, 'join', '#scStatus', 'Je bent aangemeld');
  check(await S.until(`return document.getElementById('scAddress')?.textContent==='Kerkstraat 12'`), 'Sanne (accepted): sees the address');
  const later = (await call(S, 'GET', '/api/scene/events/'+dates.find(id=>+id!==ev.id))).j;
  check(later?.event?.kind==='jam' && !later.mine && !later.event.address && later.instruments.some(x=>x.instrument==='gitaar' && x.cap===2 && !x.going), 'next evening has the same places and independent signup and address access');
  await S.until(`return document.querySelectorAll('#scPool [data-sc=vote]').length===2`);
  await S.ev(`document.querySelectorAll('#scPool [data-sc=vote]')[1].click()`);
  check(await S.until(`return document.querySelectorAll('#scPool [data-sc=vote]')[1]?.getAttribute('aria-pressed')==='true'`), 'Sanne: votes for a song');
  check(await S.until(`return document.getElementById('scLineup')?.textContent.includes('gitaar: Sanne · Koperkapel')`), 'line-up: Sanne on guitar', await S.ev(`return document.getElementById('scLineup')?.textContent`));
  check(await S.ev(`return document.querySelector('#scLineup tr th')?.textContent.includes('Waterweg')`), 'line-up: the voted song first');
  check(await S.ev(`return !document.getElementById('scNight')`), 'a player sees the proposed line-up without the host controls');
  check(await S.ev(`return document.querySelector('#scPeople .scpill')?.textContent.includes('Sanne') && !document.querySelector('#scRsvp [name=anonymous]').checked`), 'musicians grouped by instrument with names by default');
  for (const hide of [true, false]) {
    await S.ev(`const f=document.querySelector('#scRsvp');f.querySelector('[name=anonymous]').checked=${hide};f.requestSubmit()`);
    check(await S.until(`return !!document.querySelector('#scWho') && !!document.querySelector('#scPeople .scpill')===${!hide}`), `Zonder naam aanmelden: ${hide}`);
  }
  // The agenda tile (U65): she goes and shows her name, so she sees who else does; In je agenda.
  await S.click('#scMain a[aria-label="Terug naar de Uitagenda"]');
  check(await S.until(`return location.pathname.endsWith('/scene/spelen')&&!!document.querySelector('#scAgenda')`), 'an event returns to Uitagenda');
  check(await S.until(`const t=document.querySelector('#scList [data-item="${ev.id}"]');return t&&t.querySelector('.scfaces')?.textContent.includes('Sanne')&&!/1 gaat/.test(t.textContent)&&!!t.querySelector('a[href="/ik/agenda"]')&&!t.querySelector('[data-come]')`), 'agenda tile: her name, no count, In je agenda');
  const tileShots = process.env.SHOTS || process.env.E2E_SHOTS; // the remote runner sets E2E_SHOTS
  if (tileShots) { for (const w of [390, 1440]) { await S.size(w, w === 390 ? 844 : 1000); await new Promise(r => setTimeout(r, 200)); await S.shot(`${tileShots}/jam-agenda-tile-${w}.png`) } await S.size(1280, 900) }
  await S.go(`/b/${K}/scene/${ev.id}`);
  await S.until(`return document.querySelectorAll('#scPool [data-sc=vote]').length===2`);
  if (process.env.SHOTS) { await S.size(1280, 1400); await S.shot(`${process.env.SHOTS}/jam-sanne.png`); await L.size(1280, 1800); await L.go(`/b/${W}/scene/${ev.id}`); await L.shot(`${process.env.SHOTS}/jam-host.png`); await S.go(`/b/${K}/scene/agenda`); await S.shot(`${process.env.SHOTS}/jam-agenda.png`); await S.go(`/b/${K}/scene/${ev.id}`) }

  // ---------- chords and scat, never the words ----------
  await S.ev(`document.querySelectorAll('#scPool [data-sc=open]')[0].click()`);
  check(await S.until(`return !!document.querySelector('#scatView .pages .ak-page')`), 'Sanne: a pool song opens as a sheet (chords + scat)');
  check(await S.ev(`return document.querySelector('#scatView').textContent.includes('Nachtvlucht')`), 'scat sheet: the title');
  await S.ev(`document.getElementById('scatX').click()`);
  let l = await leak(S, [ORIG, ORIG2, COVER]);
  check(!l.dom && !l.net.length, 'no lyrics in the HTML or any JSON Sanne got', l);

  // ---------- aanhang: publiek ----------
  await G.go(`/b/${W}/scene`);
  check(await G.until(`return document.querySelector('#scTabs [data-tab=luisteren][aria-current=page]') &&
    document.querySelector('#scTabs [data-tab=agenda]:not([hidden])')`), 'a fan enters via Luisteren and can switch to Uitagenda');
  await G.click('#scTabs [data-tab=agenda]');
  check(await G.until(`return !!document.querySelector('#scList [data-ev="${ev.id}"]')`), 'Joris (aanhang): the agenda lists the jam');
  check(await G.ev(`const t=document.querySelector('#scList [data-item="${ev.id}"]');return !!t.querySelector('[data-come="${ev.id}"]')&&!t.querySelector('.scfaces')&&!/1 gaat/.test(t.textContent)`), 'agenda tile: Ik kom, no names or count for a fan');
  await G.go(`/b/${W}/scene/${ev.id}`);
  await G.until(`return !!document.getElementById('scRsvp')`);
  check(await G.ev(`return document.querySelector('#scRsvp [name=cat][value=meespelen]').disabled`), 'aanhang: meespelen is not offered');
  await G.ev(`const f=document.getElementById('scRsvp');f.querySelector('[name=cat][value=publiek]').click();f.requestSubmit()`);
  check(await G.until(`return document.getElementById('scStatus')?.textContent.includes('als publiek')`), 'Joris: comes as publiek');
  check(!(await G.ev(`return !!document.getElementById('scPool')`)), 'publiek: no song pool');
  const asPlayer = await call(G, 'PUT', `/api/scene/events/${ev.id}/rsvp`, { category: 'meespelen', instrument: 'drums', rules: true });
  check(asPlayer.status === 403, 'aanhang cannot sign up to play (server)', asPlayer.status);
  check(await S.until(`return document.getElementById('scAudience')?.textContent.includes('Ook publiek')`, 8000), 'Sanne sees audience presence live');
  check(await G.ev(`return !document.querySelector('#scPeople')`) && !JSON.stringify((await call(G, 'GET', '/api/scene/events/'+ev.id)).j).includes('Sanne'), 'no musician name reaches the fan');

  // ---------- a non-participant ----------
  await Kp.go(`/b/${K}/scene/${ev.id}`);
  await Kp.until(`return !!document.getElementById('scEvent')`);
  const kt = await Kp.ev(`return document.getElementById('scEvent').textContent`);
  const kj = JSON.stringify((await call(Kp, 'GET', `/api/scene/events/${ev.id}`)).j);
  check(kt.includes('Utrecht') && !kt.includes('Kerkstraat') && !kj.includes('Kerkstraat') && !kj.includes('Oefenhok'), 'Kees (not signed up): the region, no address', kt);
  check(!(await Kp.ev(`return !!document.getElementById('scPool')`)) && (await call(Kp, 'GET', `/api/scene/events/${ev.id}/pool/1`)).status === 403, 'Kees: no pool, no songs');

  // ---------- the host shares the words of their own original ----------
  await L.ev(`const f=document.getElementById('scHost');f.querySelector('[name=share_lyrics]').checked=true;f.requestSubmit()`);
  await L.until(`return document.querySelector('#scHost [name=share_lyrics]')?.checked`);
  await S.go(`/b/${K}/scene/${ev.id}`);
  await S.until(`return document.querySelectorAll('#scPool [data-sc=open]').length===2`);
  await S.ev(`document.querySelectorAll('#scPool [data-sc=open]')[0].click()`);
  check(await S.until(`return document.getElementById('scLyrics')?.textContent.includes('${ORIG}')`), 'shared original: Sanne sees its words');
  await S.ev(`document.querySelectorAll('#scPool [data-sc=open]')[1].click()`);
  check(await S.until(`return !!document.querySelector('#scatView .pages .ak-page')`), 'the other song stays scat');
  await S.ev(`document.getElementById('scatX').click()`);
  l = await leak(S, [COVER]);
  check(!l.dom && !l.net.length, 'the cover\'s words never reach Sanne', l);
  l = await leak(Kp, [ORIG, COVER]);
  check(!l.dom, 'Kees: no words at all', l);

  // ---------- a backing track for the night's players (TRACKS.md, the jam exception) ----------
  // Lars uploads an instrumental of the cover and shares it with the band; in
  // the pool he ticks it for the jam. Sanne (playing) gets a player in the
  // scat sheet; Kees (not playing) gets nothing. Expiry: Go TestJamBackingTracks.
  const bt = await L.ev(`const rate=8000,n=rate*2,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++)v.setInt16(44+2*i,Math.round(8000*Math.sin(2*Math.PI*220*i/rate)),true);
    const h={'Content-Type':'application/json','X-Akkoord':'1'};
    const r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:'Waterweg instrumentaal',kind:'backing',song:${cover.id},size:b.length,day:'${TODAY}'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:h});
    await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:h,body:JSON.stringify({band:true})});
    return r.id`);
  await L.go(`/b/${W}/scene/${ev.id}`);
  await L.until(`return document.querySelectorAll('#scPool [data-sc=open]').length===2`);
  await L.ev(`document.querySelectorAll('#scPool [data-sc=open]')[1].click()`);
  check(await L.until(`return !!document.querySelector('#scJamTracks [data-jt="${bt}"]')`, 8000), 'host: the pool song offers the band\'s backing track to share');
  await L.ev(`document.querySelector('#scJamTracks [data-jt="${bt}"]').click()`);
  check(await L.until(`return !!document.querySelector('#scJamTracks [data-jt="${bt}"]:checked')&&!!document.querySelector('#scJamTracks ak-preview')`), 'host: shared with the players');
  await L.ev(`document.getElementById('scatX').click()`);
  await S.go(`/b/${K}/scene/${ev.id}`);
  await S.until(`return document.querySelectorAll('#scPool [data-sc=open]').length===2`);
  await S.ev(`document.querySelectorAll('#scPool [data-sc=open]')[1].click()`);
  check(await S.until(`return !!document.querySelector('#scatView .pages .ak-page')&&document.querySelector('#scJamTracks ak-preview')?.dataset.url?.endsWith('/tracks/${bt}/audio')`), 'Sanne (playing): the backing track plays in the scat sheet');
  check(!(await S.ev(`return !!document.querySelector('#scJamTracks [data-jt]')`)), 'Sanne: listen only, no share switch');
  const sa = await S.ev(`const r=await fetch(document.querySelector('#scJamTracks ak-preview').dataset.url);return {s:r.status,c:r.headers.get('Cache-Control')}`);
  check(sa.s === 200 && /no-store/.test(sa.c), 'Sanne: the audio streams, never cached', sa);
  await S.send('Page.bringToFront');
  await S.click('#scJamTracks [data-listen]');
  check(await S.until(`const a=document.querySelector('#recAudio');return a.src.endsWith('/tracks/${bt}/audio') && a.currentTime>0 && !a.paused`),'shared transport plays authorised backing in scat');
  await S.click('#scJamTracks [data-listen]');
  check(await S.until(`return document.querySelector('#recAudio').paused && !document.querySelector('#scJamTracks .pv-track').hidden`),'pause and seek without closing the chart');
  await listenShots(S,'jam','#scJamTracks ak-preview');
  await S.ev(`document.getElementById('scatX').click()`);
  check(await S.until(`return !document.querySelector('#recAudio').hasAttribute('src')`),'closing jam sheet releases scoped source');
  l = await leak(S, [COVER]);
  check(!l.dom && !l.net.length, 'with the backing track: still no words of the cover', l);
  const ka = await Kp.ev(`return (await fetch('/api/scene/events/${ev.id}/pool/2/tracks/${bt}/audio')).status`);
  check(ka !== 200, 'Kees (not playing): no backing track', ka);


  // ---------- the host edits it on the event page: time, place, text ----------
  // (16 Dec — the sweep: an event's
  // time was only in the planner.) Sanne, signed up, hears it moved.
  await L.send('Page.bringToFront');
  await L.go(`/b/${W}/scene/${ev.id}`);
  await L.until(`return !!document.querySelector('#scHost [name=start]')`);
  check(await L.ev(`const f=document.getElementById('scHost');return f.elements.day.value===${JSON.stringify(TODAY)}&&f.elements.start.value==='20:30'&&f.elements.part.value==='avond'`), 'host form: the date, day part and start of the event');
  await L.ev(`const f=document.getElementById('scHost');f.elements.start.value='21:15';f.elements.blurb.value='Blues, funk en soul';f.elements.address.value='Kerkstraat 14';f.requestSubmit()`);
  check(await L.until(`const t=document.querySelector('#scEvent .scfacts')?.textContent||'';return t.includes('21:15')&&t.includes('Blues, funk en soul')&&t.includes('Kerkstraat 14')`), 'host: the new time, text and address on the event page');
  const pe = (await call(L, 'GET', `/api/planner?from=${TODAY}&to=${TODAY}`)).j;
  check(JSON.stringify(pe ?? '').includes('21:15'), 'planner: the event moved there too');
  const sn = (await call(S, 'GET', '/api/notices')).j;
  check((sn?.notices ?? sn ?? []).some?.(n => n.kind === 'scene-event' && n.what === 'moved'), 'Sanne (signed up): a notice that it moved', sn);

  // ---------- Volgen: followed bands first, no counts ----------
  await S.click('#scFollow');
  check(await S.until(`return document.getElementById('scFollow')?.textContent.includes('Volgend')`), 'Sanne follows De Wolven');
  await S.go(`/b/${K}/scene/agenda`);
  check(await S.until(`return location.pathname.endsWith('/scene/spelen') && document.querySelector('#scList [data-ev="${ev.id}"]')?.textContent.includes('Je volgt deze band')`), 'old agenda link: followed band marked on its date');
  check(!JSON.stringify((await call(L, 'GET', `/api/scene/events/${ev.id}`)).j).includes('follow_count'), 'the host sees no follower count');
  // A second guitarist plays after the voter. The controls only move this tab.
  const play = {category:'meespelen',instrument:'gitaar',rules:true,show_name:true};
  const join = await call(Kp,'PUT',`/api/scene/events/${ev.id}/rsvp`,play);
  check(join.status===200,'a second guitarist joins the evening', join.status);
  const guitar = `const row=[...document.querySelectorAll('#scNight .nightpart')].find(x=>x.querySelector('b').textContent==='gitaar');
    const names=[...(row?.querySelectorAll('span')||[])].map(x=>x.textContent.split(' · ')[0]);`;
  for (const w of [390,1440]) {
    await L.size(w,w===390?844:900);
    await L.go(`/b/${W}/scene/${ev.id}`);
    await L.click('#scNight summary');
    check(await L.until(`${guitar} return names.join('|')==='Sanne|Kees' && document.querySelector('.nightpair strong').textContent==='Waterweg'`),`${w}: current and next player follow votes and fair rotation`);
    check(await L.ev(`const n=document.querySelector('#scNight');return n.scrollWidth<=n.clientWidth+1&&[...n.querySelectorAll('summary,button')].every(x=>x.getBoundingClientRect().height>=48)`),`${w}: the host can use the night list one-handed`, await L.ev(`const n=document.querySelector('#scNight');return [n.scrollWidth,n.clientWidth,[...n.querySelectorAll('summary,button')].filter(x=>x.getBoundingClientRect().height<48).map(x=>(x.className||x.tagName)+':'+Math.round(x.getBoundingClientRect().height)+':'+x.textContent.trim().slice(0,20))]`));
    if (tileShots) await L.shot(`${tileShots}/jam-night-${w}.png`);
    await L.click('#scNight [data-step="1"]');
    check(await L.ev(`${guitar} return names.join('|')==='Kees|—' && document.querySelector('#scNight [data-step="1"]').disabled`),`${w}: next stops at the last song`);
    await L.go(`/b/${W}/scene/${ev.id}`);
    await L.click('#scNight summary');
    check(await L.ev(`${guitar} return names[0]==='Kees'`),`${w}: the host can resume after reloading`);
    await L.click('#scNight [data-step="-1"]');
    check(await L.ev(`${guitar} return names[0]==='Sanne'`),`${w}: undo an accidental advance`);
  }
  await call(S,'PUT',`/api/scene/events/${later.event.id}/rsvp`,play);
  await L.go(`/b/${W}/scene/${later.event.id}`);
  await L.click('#scNight summary');
  check(await L.ev(`${guitar} return names.join('|')==='Sanne|Sanne' && document.querySelector('.nightpair strong').textContent==='Ronde 1'`),'without a pool only this date’s confirmed players rotate');

  // ---------- walk-ins on the night list; invite for the next time (P0-41) ----------
  // Femke walks in tonight without signing up. Lars (still on probation) puts
  // her on the list on drums: she plays in the rotation, Sanne never sees her.
  // Off probation he invites her for the next time from the list; she opens
  // the link signed out, finds her name and instrument filled in, and lands
  // on the series' next date.
  const nightShots = process.env.SHOTS || process.env.E2E_SHOTS;
  await L.size(390,844);
  await L.go(`/b/${W}/scene/${ev.id}`);
  await L.click('#scNight summary');
  check(await L.until(`return !!document.querySelector('#scNight[open] #scWalkIns #scWalkForm input[name=wname]')`),'390: the night list has a place for walk-ins');
  await L.ev(`const f=document.getElementById('scWalkForm');f.elements.wname.value='Femke';f.requestSubmit()`);
  check(await L.until(`const t=document.getElementById('toast');return t&&/instrument/i.test(t.textContent)`),'a walk-in needs an instrument too');
  await L.ev(`const f=document.getElementById('scWalkForm');f.querySelector('select[name=winst]').value='drums';f.requestSubmit()`);
  const drums = `const row=[...document.querySelectorAll('#scNight .nightpart')].find(x=>x.querySelector('b').textContent==='drums');
    const names=[...(row?.querySelectorAll('span')||[])].map(x=>x.textContent.split(' · ')[0]);`;
  check(await L.until(`${drums} return document.querySelector('#scNight').open && names.includes('Femke') && document.querySelector('#scWalkIns [data-walkin]')?.textContent.includes('Femke')`),'host adds a walk-in by name and instrument: she plays on drums in the rotation');
  check(await L.ev(`return /Uitnodigen kan vanaf/.test(document.querySelector('[data-walk-why]')?.textContent||'') && !document.querySelector('[data-walk=invite]')`),'on probation the list says from when the host may invite, before a tap');
  await S.go(`/b/${K}/scene/${ev.id}`);
  await S.until(`return !!document.getElementById('scEvent')`);
  l = await leak(S, ['femke']);
  check(!l.dom && !l.net.length,'a player never sees the walk-in, not on the page and not in the line-up', l);
  cli('trust', '-account', acct('Lars'), '-lift-probation');
  await L.go(`/b/${W}/scene/${ev.id}`);
  await L.click('#scNight summary');
  check(await L.until(`return !!document.querySelector('#scWalkIns [data-walk=invite]')`),'off probation: Nodig uit voor de volgende keer on her row');
  await L.ev(`window.__walkShare=null;navigator.share=async d=>{window.__walkShare=d}`);
  await L.click('#scWalkIns [data-walk=invite]');
  const walkShare = await L.until(`return window.__walkShare`);
  check(/\/i\//.test(walkShare?.url||'') && /Femke/.test(walkShare?.text||'') && /De Wolven/.test(walkShare?.text||''),'the share sheet gets a line for Femke from De Wolven and her own link', walkShare);
  check(await L.until(`const r=document.querySelector('#scWalkIns [data-walkin]');return /Uitgenodigd/.test(r?.textContent||'') && r.querySelector('.made input')?.value.includes('/i/') && !r.querySelector('[data-walk=invite]')`),'the row says invited, with the link to share again while this page is open');
  if (nightShots) for (const w of [390,1440]) {
    await L.size(w,w===390?844:900);
    await L.ev(`document.getElementById('scWalkIns').scrollIntoView({block:'center'})`);
    check(await L.ev(`const n=document.querySelector('#scNight');return n.scrollWidth<=n.clientWidth+1&&[...n.querySelectorAll('#scWalkIns button,#scWalkIns input,#scWalkIns select')].filter(x=>x.offsetWidth).every(x=>x.getBoundingClientRect().height>=44)`),`${w}: the walk-ins fit and stay one-handed`);
    await L.shot(`${nightShots}/jam-walkins-${w}.png`);
  }
  check((await call(L,'GET','/api/me/uitnodigingen')).j?.invites?.open?.some(o=>o.note==='Femke · drums'),'the invite counts on the host’s own quota, named for Femke under Ik → Uitnodigen');
  const F = await page();
  await visible(F);
  await F.size(390,844);
  await F.go(new URL(walkShare.url).pathname);
  check(await F.until(`return document.getElementById('mjName')?.value==='Femke' && document.getElementById('mjInst')?.value==='drums' && /volgende keer/.test(document.getElementById('mjLead')?.textContent||'')`, 10000),'the link opens with her name and instrument filled in, for the next time');
  await F.age16();
  await F.ev(`(document.querySelector('#inbA .pri')||document.querySelector('#inbA button')).click()`);
  const landed = await F.until(`return location.pathname.startsWith('/scene/') && document.getElementById('scEvent')?.dataset.id`, 15000);
  check(landed && +landed !== ev.id && dates.includes(String(landed)) && await F.ev(`return !!document.getElementById('scSeries')`),'she lands on the next date of the series, where she signs up', { landed, ev: ev.id, dates, path: await F.ev('return location.pathname'), series: await F.ev(`return !!document.getElementById('scSeries')`), text: await F.ev(`return document.querySelector('main,.view.active')?.innerText.slice(0,300)`) });
  await L.go(`/b/${W}/scene/${ev.id}`);
  await L.click('#scNight summary');
  check(await L.until(`return /Heeft nu een account/.test(document.querySelector('#scWalkIns [data-walkin]')?.textContent||'')`),'the host’s list says Femke has an account now');
  // ---------- the jam board (E96, leader 22 Dec, C23) ----------
  // The next date, in rounds: Sanne and Kees signed up on guitar, Mila walked
  // in with a guitar too, nobody plays drums. Lars sees the balance, moves
  // Mila into round 1 by tap, leaves round 2's guitar open for the house band,
  // and the rest shifts fairly; his choices hold after a reload and stay his:
  // Sanne's page never carries them.
  check((await call(Kp,'PUT',`/api/scene/events/${later.event.id}/rsvp`,play)).status===200,'board: Kees signs up on guitar for the next date');
  const mila = (await call(L,'POST',`/api/scene/events/${later.event.id}/walkins`,{name:'Mila',instrument:'gitaar'})).j;
  check(mila?.id>0,'board: Mila walks in with a guitar', mila);
  const boardShots = process.env.SHOTS || process.env.E2E_SHOTS;
  const cellOf = (at, inst) => `[...document.querySelectorAll('#scNight [data-cell="${at}"]')].find(b=>b.dataset.inst==='${inst}')`;
  const cellText = (at, inst) => `return (${cellOf(at, inst)})?.textContent.trim()`;
  const openBoard = async () => { await L.go(`/b/${W}/scene/${later.event.id}`); await L.click('#scNight summary'); await L.until(`return !!document.querySelector('#scNight[open] [data-cell]')`) };
  for (const w of [390,1440]) {
    await L.size(w,w===390?844:900);
    await L.ev(`sessionStorage.clear()`);
    await openBoard();
    check(await L.ev(`const b=[...document.querySelectorAll('#scNight .nightbal li')].map(x=>x.textContent.replace(/\\s+/g,' ').trim());return b.some(x=>/gitaar 3\\/2/i.test(x)) && b.some(x=>/drums: niemand/i.test(x)) && !!document.querySelector('#scNight .nightbal li.none svg')`),`${w}: the balance shows three guitarists for two places and nobody on drums, in words`);
    check(await L.ev(`${cellText(0,'gitaar')}`)==='Sanne · Koperkapel' && await L.ev(`${cellText(1,'gitaar')}`)==='Kees · Koperkapel',`${w}: round 1 Sanne, round 2 Kees: the rotation in sign-up order`);
    // Mila goes first: tap Sanne under Nu, then Mila.
    await L.ev(`(${cellOf(0,'gitaar')}).click()`);
    check(await L.until(`const p=document.querySelector('#scNight .nightpick');return p&&[...p.querySelectorAll('[data-place]')].map(b=>b.textContent.trim()).join('|')`)
      .then(t=>/Sanne · Koperkapel\s*nog niet gespeeld\|Kees · Koperkapel\s*nog niet gespeeld\|Mila\s*nog niet gespeeld\|Open laten/.test(t)),`${w}: one tap shows the guitarists with their turns, and Open laten`);
    await L.ev(`[...document.querySelectorAll('#scNight .nightpick [data-place]')].find(b=>b.textContent.includes('Mila')).click()`);
    check(await L.until(`const c=${cellOf(0,'gitaar')};return c&&c.textContent.trim()==='Mila'&&c.classList.contains('set')&&!document.querySelector('#scNight .nightpick')`),`${w}: a second tap puts Mila in round 1, marked as picked by hand`);
    check(await L.ev(`${cellText(1,'gitaar')}`)==='Sanne · Koperkapel',`${w}: round 2 shifts fairly: Sanne, who has not played yet`);
    // Round 2's guitar stays open for the house band.
    await L.ev(`(${cellOf(1,'gitaar')}).click()`);
    await L.until(`return !!document.querySelector('#scNight .nightpick [data-place="0"]')`);
    await L.ev(`document.querySelector('#scNight .nightpick [data-place="0"]').click()`);
    check(await L.until(`return (${cellOf(1,'gitaar')})?.textContent.trim()==='Open (huisband)'`),`${w}: Open laten leaves round 2 to the house band`);
    // Dark café: the names stay readable and every target is thumb-sized.
    await L.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});
    check(await L.ev(`const lum=c=>{const m=c.match(/[\\d.]+/g).map(Number);const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(m[0])+.7152*f(m[1])+.0722*f(m[2])};
      const bg=el=>{for(let e=el;e;e=e.parentElement){const c=getComputedStyle(e).backgroundColor;if(!/rgba\\(.*, 0\\)|transparent/.test(c))return c}return 'rgb(255,255,255)'};
      const b=${cellOf(0,'gitaar')};const a=lum(getComputedStyle(b).color),z=lum(bg(b));const ratio=(Math.max(a,z)+.05)/(Math.min(a,z)+.05);
      const n=document.querySelector('#scNight');return matchMedia('(prefers-color-scheme: dark)').matches&&ratio>=7&&parseFloat(getComputedStyle(b).fontSize)>=18&&n.scrollWidth<=n.clientWidth+1&&[...n.querySelectorAll('.nightrows button,.nightsteps button')].every(x=>x.getBoundingClientRect().height>=48&&x.scrollWidth<=x.clientWidth+1)`),`${w}: in the dark the names have 7:1 contrast at 18 px, every name fits its button, and every button is 48 px`);
    if (boardShots) await L.shot(`${boardShots}/jam-board-${w}-dark.png`);
    await L.send('Emulation.setEmulatedMedia',{features:[]});
    // The places are the night's: they hold after a reload, on any host phone.
    await openBoard();
    check(await L.ev(`${cellText(0,'gitaar')}`)==='Mila' && await L.ev(`${cellText(1,'gitaar')}`)==='Open (huisband)',`${w}: after a reload the board keeps Mila and the open place`);
    await L.click('#scNight [data-step="1"]');
    check(await L.ev(`${cellText(0,'gitaar')}`)==='Open (huisband)' && await L.ev(`${cellText(1,'gitaar')}`)==='Sanne · Koperkapel' && await L.ev(`return document.querySelector('.nightpair strong').textContent`)==='Ronde 2',`${w}: on to round 2: open now, Sanne next`);
    if (boardShots) { await L.click('#scNight [data-step="-1"]'); await L.ev(`(${cellOf(0,'gitaar')}).click()`); await L.until(`return !!document.querySelector('#scNight .nightpick')`); await L.shot(`${boardShots}/jam-board-${w}-pick.png`) }
    // Back to the rotation: Automatisch on both.
    await L.ev(`sessionStorage.clear()`);
    await openBoard();
    for (const at of [0,1]) {
      await L.ev(`(${cellOf(at,'gitaar')}).click()`);
      await L.until(`return !!document.querySelector('#scNight .nightpick [data-place=auto]')`);
      await L.ev(`document.querySelector('#scNight .nightpick [data-place=auto]').click()`);
      await L.until(`return !document.querySelector('#scNight .nightpick')`);
    }
    check(await L.until(`return (${cellOf(0,'gitaar')})?.textContent.trim()==='Sanne · Koperkapel' && (${cellOf(1,'gitaar')})?.textContent.trim()==='Kees · Koperkapel' && !document.querySelector('#scNight [data-cell].set')`),`${w}: Automatisch gives both places back to the rotation`);
  }
  // Only the host: Sanne's page carries no places and no walk-in.
  await call(L,'PUT',`/api/scene/events/${later.event.id}/places`,{step:'r3',instrument:'gitaar',player:-mila.id});
  const sp = (await call(S,'GET',`/api/scene/events/${later.event.id}`)).j;
  check(sp && !('places' in sp) && !JSON.stringify(sp).includes('Mila'),'a player never sees the board’s places or the walk-in');
  check((await call(S,'PUT',`/api/scene/events/${later.event.id}/places`,{step:'r0',instrument:'gitaar',player:0})).status===403,'a player cannot set a place');
  await L.size(1280,900);
  // The host can also run a separate evening without giving that role to their band.
  await S.go(`/b/${K}/scene/spelen`);
  await S.click('#scOrganize');
  // Gigs stay with the band; a person's night may go on /uitagenda under the
  // host's name (P0-37), but only when ticked: hostlive follows that listing.
  check(await S.until(`const f=document.querySelector('#scNewNight #scHost');return !!f && !f.querySelector('[name=kind] option[value=gig]') && !f.querySelector('[name=public]:checked')`),'organize as a person: gigs stay with the band, Openbaar is not ticked by default');
  await S.ev(`const f=document.querySelector('#scNewNight #scHost'); f.elements.venue.value='De Kelder'; f.elements.city.value='Zeist'; f.elements.address.value='Bosweg 28'; f.elements.region.value='utrecht'; f.elements.level.value='beginners'; f.querySelector('.scinst select').value='gitaar'; f.requestSubmit()`);
  check(await S.until(`return document.getElementById('scVenue')?.textContent.includes('Sanne') && !!document.querySelector('#scCancelNight') && !!document.querySelector('#scNight') && !document.querySelector('#scEvent a[href^="/planner"]')`),'a named organizer, with the night list and no band-only tools');
  const evening = await S.ev(`return document.getElementById('scEvent').dataset.id`);
  // A host without a band runs the night list too: Ilse walks in on Sanne's
  // own night, plays in the rotation and is invited on Sanne's own quota.
  for (const w of [390,1440]) {
    await S.size(w,w===390?844:900);
    await S.go(`/b/${K}/scene/${evening}`);
    await S.click('#scNight summary');
    if (w===390) {
      check(await S.until(`return !!document.querySelector('#scNight[open] #scWalkIns #scWalkForm input[name=wname]')`),'390: a person’s night list has a place for walk-ins');
      await S.ev(`const f=document.getElementById('scWalkForm');f.elements.wname.value='Ilse';f.querySelector('select[name=winst]').value='drums';f.requestSubmit()`);
    }
    check(await S.until(`${drums} return document.querySelector('#scNight').open && names.includes('Ilse') && document.querySelector('#scWalkIns [data-walkin]')?.textContent.includes('Ilse') && !!document.querySelector('#scWalkIns [data-walk=invite]')`),`${w}: on a person’s night the walk-in plays on drums in the rotation, with Nodig uit on her row`);
    await S.ev(`document.getElementById('scWalkIns').scrollIntoView({block:'center'})`);
    check(await S.ev(`const n=document.querySelector('#scNight');return n.scrollWidth<=n.clientWidth+1&&[...n.querySelectorAll('#scWalkIns button,#scWalkIns input,#scWalkIns select')].filter(x=>x.offsetWidth).every(x=>x.getBoundingClientRect().height>=44)`),`${w}: a person’s walk-ins fit and stay one-handed`);
    if (nightShots) await S.shot(`${nightShots}/jam-person-walkins-${w}.png`);
  }
  await S.ev(`window.__walkShare=null;navigator.share=async d=>{window.__walkShare=d}`);
  await S.click('#scWalkIns [data-walk=invite]');
  const personShare = await S.until(`return window.__walkShare`);
  check(/\/i\//.test(personShare?.url||'') && /Ilse/.test(personShare?.text||'') && /Sanne/.test(personShare?.text||''),'the invite for the next time names Ilse and Sanne, with her own link', personShare);
  check((await call(S,'GET','/api/me/uitnodigingen')).j?.invites?.open?.some(o=>o.note==='Ilse · drums'),'it counts on Sanne’s own quota');
  await S.size(1280,900);
  await Kp.go(`/b/${K}/scene/spelen`);
  check(await Kp.until(`return !!document.querySelector('#scList [data-ev="${evening}"]')`),'the unfiltered evening appears');
  await Kp.click('#scLevel [data-level=advanced]');
  check(await Kp.ev(`return !document.querySelector('#scList [data-ev="${evening}"]')`),'an advanced-only filter excludes this event');
  await Kp.click('#scLevel [data-level=beginners]');
  await Kp.click(`#scList [data-ev="${evening}"]`);
  check(await Kp.until(`return document.getElementById('scVenue')?.textContent.includes('Zeist') && !!document.querySelector('[data-report=event]') && !document.querySelector('#scAddress,#scHost,#scFollow')`),'even her bandmate only sees the town and can report the evening');
  await Kp.click('#scRsvp [type=submit]');
  check(await Kp.until(`return document.getElementById('scAddress')?.textContent==='Bosweg 28'`),'the address opens after confirmation');

  // ---------- one Vaste avond form (E60 review): a band and a host without a band ----------
  const LATER = iso(new Date(Date.now() + 3 * 864e5));
  const fillSeries = (who, extra) => `const f=document.querySelector('#scSeriesNew #scHost');${who ? `f.querySelector('[name=host][value=${who}]').click();` : ''}
    ${extra}f.elements.day.value='${LATER}';f.elements.day.dispatchEvent(new Event('change',{bubbles:true}));f.elements.monthly_count.value='3';f.elements.monthly_count.dispatchEvent(new Event('change',{bubbles:true}));
    f.elements.region.value='utrecht';f.querySelector('.scinst select').value='gitaar';`;
  const seriesOf = async (p, blurb) => ((await call(p, 'GET', '/api/scene/agenda')).j?.items ?? []).filter(i => i.blurb === blurb);
  await L.go(`/b/${W}/scene/spelen`);
  check(await L.until(`return document.querySelector('#scVaste')?.getAttribute('href')==='/scene/spelen?vaste-avond=1'`), 'Spelen: Vaste avond next to Een avond organiseren');
  await L.click('#scVaste');
  check(await L.until(`const f=document.querySelector('#scSeriesNew #scHost');return !!f&&f.querySelector('[name=host][value=band]')?.checked&&f.querySelector('[name=host][value=band]').closest('label').textContent.includes('De Wolven')&&!!f.querySelector('[name=vis][value=hub]')&&!!f.querySelector('#scDates')`), 'the band lid gets the band as host, its audience and Herhalen in one sheet');
  await L.ev(`${fillSeries('', `f.querySelector('[name=vis][value=hub]').click();f.elements.blurb.value='Elke maand funk bij De Wolven';`)}`);
  check(await L.until(`return document.querySelector('#scSeriesNew #scDates')?.textContent.split(' · ').length===3`), 'the sheet previews the three dates');
  if (tileShots) for (const w of [390, 1440]) { await L.size(w, w === 390 ? 844 : 900); await L.ev(`document.querySelector('#scSeriesNew [name=monthly_count]').scrollIntoView({block:'center'})`); await L.shot(`${tileShots}/jam-vaste-avond-${w}.png`) }
  await L.ev(`document.querySelector('#scSeriesNew #scHost').requestSubmit()`);
  check(await L.until(`return /\\/scene\\/\\d+$/.test(location.pathname)&&document.querySelector('#scSeries')?.textContent.includes('Vaste avond')`, 10000), 'saved: the band\'s first date opens with its Vaste avond line');
  const bandSeries = await seriesOf(Kp, 'Elke maand funk bij De Wolven');
  check(bandSeries.length === 3 && bandSeries.every(i => i.series && i.band_name === 'De Wolven' && i.kind === 'jam'), 'three dates of the band on the scene, planned in the band agenda in one go', bandSeries.map(i => [i.day, i.band_name]));
  // Sanne, a lid of Koperkapel, runs her own vaste avond without giving it to her band.
  await S.go(`/b/${K}/scene/spelen?vaste-avond=1`);
  check(await S.until(`return !!document.querySelector('#scSeriesNew [name=host][value=self]')`), 'a lid may also host as herself');
  await S.ev(`document.querySelector('#scSeriesNew [name=host][value=self]').click()`);
  check(await S.until(`const f=document.querySelector('#scSeriesNew #scHost');return !!f?.elements.venue&&!f.querySelector('[name=vis]')&&!!f.elements.monthly_count`), 'Ikzelf: venue and town, the scene as audience, Herhalen stays');
  await S.ev(`${fillSeries('', `f.elements.venue.value='Het Souterrain';f.elements.city.value='Zeist';f.elements.blurb.value='Elke maand een jam in Zeist';`)}f.requestSubmit()`);
  check(await S.until(`return /\\/scene\\/\\d+$/.test(location.pathname)&&document.querySelector('#scSeries')?.textContent.includes('Vaste avond')&&document.getElementById('scVenue')?.textContent.includes('Sanne')`, 10000), 'saved: her own first date opens with its Vaste avond line, under her name');
  const own = await seriesOf(Kp, 'Elke maand een jam in Zeist');
  check(own.length === 3 && own.every(i => i.series && i.band_name === 'Sanne' && !i.band), 'three dates under her own name, no band', own.map(i => [i.day, i.band_name, i.band]));
  await Kp.go(`/b/${K}/scene/${own[0]?.id}`);
  check(await Kp.until(`const b=document.querySelector('#scSeries [data-series]');return !!b&&b.getAttribute('aria-pressed')==='false'`), 'a musician sees Volgen on her vaste avond');
  await Kp.click('#scSeries [data-series]');
  check(await Kp.until(`return document.querySelector('#scSeries [data-series]')?.getAttribute('aria-pressed')==='true'`), 'Volgen: he follows her vaste avond');
  check((await seriesOf(Kp, 'Elke maand een jam in Zeist')).every(i => i.series?.following), 'every date shows that he follows');
  l = await leak(Kp, ['ilse']);
  check(!l.dom && !l.net.length,'her bandmate never sees the walk-in on Sanne’s night, not after signing up either', l);
  finish();
} catch (e) { finish(e) }
