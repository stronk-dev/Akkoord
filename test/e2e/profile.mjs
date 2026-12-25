import { listenShots, MAKE_WAV } from './listenshots.mjs';
import { oneTransport } from './onetransport.mjs';
// Browser test of the band page and the public band page (DESIGN §6.5, docs/SOCIAL.md §6; band leader, 16 Dec
// 2026: "a walled garden for SIGNED IN. but some public features like a public profile, with specific
// recordings, or links to spotify"): a lid edits the profile in Band → Bandpagina (bio, region, genres, links),
// marks a confirmed gig public, switches on the public page and marks a published take Openbaar (own work,
// with the sung-words warning). Takes on the band page (16 Dec):
// the editor lists only the chosen takes, "Take kiezen…" searches the published ones and adds one, and a
// take's own menu in Opnames puts it on or off the page; Openbaar asks for "Eigen werk" wherever. A visitor without an account opens /p/{slug}: the server page, the take plays,
// the lyrics are nowhere in the HTML. Revoking the take kills its URL; switching the page off gives a 404.
// Another band (signed in) sees the band page with the pinned take. The Muzikantkaart: off by default,
// opted in under Ik → Muzikantkaart, visible to another band's member under Bands zoeken, gone when off;
// initials until "Foto tonen" is ticked, then the member picture through the card's own route.
// A public post (U47) shows under Berichten, on its own page without script and in the feed, never with replies.
// usage: node test/e2e/profile.mjs <baseURL> <invite (new band)> <invite2 (same band, direct)> <invite3 (another band)>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2, INV3] = process.argv.slice(2);
const DAY = '2026-12-05';
const LYRIC = 'Zing de geheime regel van de nacht';
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS; // optional folder for screenshots (the remote runner sets E2E_SHOTS)
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;

// A visitor's page: no app, so no "ready" flag; CSP bypassed only so the test may fetch() from it.
async function visit(V, path) {
  await V.send('Page.bringToFront');
  await V.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  await V.until(`return document.readyState === 'complete'`);
}

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  for (const P of [A, B]) await P.size(1280, 900);

  // ----- the band's material: a song with lyrics, a confirmed gig with a note, a published take -----
  await A.go('/opnames');
  const song = await A.ev(req('POST', '/api/songs', { body: `Title: Lantaarn\n\n[Couplet]\nAm      F       C\n${LYRIC}\n` }));
  check(song.status === 201, 'a song with lyrics', song);
  const gig = await A.ev(req('POST', '/api/planner/events', { day: '2099-03-14', part: 'avond', kind: 'optreden', start: '21:00', place: 'Café De Kroeg', note: 'Geheime notitie' }));
  check(gig.j?.state === 'bevestigd', 'a confirmed gig', gig);
  // E53: Anna's own account number, which only someone who owes her may ever see: never on a public page,
  // her Muzikantkaart or the member list (checked below).
  const IBAN = await A.ev(req('PUT', '/api/me/rekening', { iban: 'NL91 ABNA 0417 1643 00', name: 'A. Kuipers' }));
  check(IBAN.status === 200 && IBAN.j?.iban === 'NL91 ABNA 0417 1643 00', 'E53 Anna adds her account number', IBAN);
  const noIban = t => !/NL91\s?ABNA|A\. Kuipers/.test(t);
  const src = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    return r`);
  const done = await A.until(`const r=await (await fetch('/api/recordings/${src.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const saved = await A.ev(req('PUT', `/api/recordings/${src.id}`, { name: 'Repetitie', day: DAY, part: 'avond', state: 'draft', duration: done?.duration ?? 12, rev: done?.rev ?? 0, chapters: [{ start: 1, end: 9, title: 'Lantaarn', song: song.j.id }], skips: [] }));
  const pub = await A.ev(req('POST', `/api/recordings/${src.id}/publish`, { rev: saved.j?.rev ?? 0 }));
  check(pub.status === 200, 'the take is published', pub.status);
  const take = await A.until(`const l=await (await fetch('/api/recordings')).json();return l.find(r=>r.take&&r.state!=='uploading')`, 30000);
  check(take?.id > 0, 'the take exists', take);

  // ----- Band → Bandpagina, edited in the page itself: a pencil per block (band leader, 19 Dec) -----
  await A.go('/band/bandpagina');
  check(await A.until(`return document.querySelector('#bpEditor .bpview #overdeband [data-bp=edit][data-blk=hero]')&&!document.getElementById('bpForm')`, 8000), 'Band → Bandpagina shows the page with a pencil on its hero, not a form');
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 1000); await sleep(150); await A.shot(`${SHOTS}/bp-editor-empty-${w}.png`) }
  await A.size(1280, 900);
  await A.click('#overdeband [data-bp=edit][data-blk=hero]');
  await A.until(`return document.getElementById('bBio')`);
  await A.type('#bBio', 'Wij spelen folk uit de polder.');
  await A.type('#bEdit [name=city]', 'Gidsplaats');
  await A.ev(`const f=document.getElementById('bEdit');f.region.value='utrecht';f.genres.value='folk, americana'`);
  // A group photo next to the logo: picked in the hero, shown at once.
  await A.ev(`const c=document.createElement('canvas');c.width=800;c.height=500;const g=c.getContext('2d');g.fillStyle='#c4572b';g.fillRect(0,0,800,500);g.fillStyle='#1f3b37';g.fillRect(120,120,560,260);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg'));const dt=new DataTransfer();dt.items.add(new File([b],'groep.jpg',{type:'image/jpeg'}));
    const i=document.getElementById('bPhotoFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const i=document.getElementById('bpPhotoImg');return i&&i.complete&&i.naturalWidth===800&&document.getElementById('bBio')?.value.includes('polder')`, 8000), 'the band photo shows in the hero (not cropped), the bio being typed stays');
  await A.ev(`document.querySelector('#bEdit .pri').click()`);
  check(await A.until(`return document.querySelector('#bHeadBox .bbio')?.textContent.includes('folk uit de polder')&&!document.getElementById('bEdit')&&document.getElementById('bpBio')?.textContent.includes('polder')`), 'the hero saves bio, region and genres in one go');
  check(await A.until(`return /Utrecht e\\.o\\. · folk, americana/.test(document.getElementById('bFacts')?.textContent)&&[...document.querySelectorAll('#bpChips span')].map(x=>x.textContent).join('|')==='Utrecht e.o.|folk|americana'`), 'the header and the hero show region and genres');
  // Links: the pencil opens the fields in the block; "+ Instagram" opens them at that field.
  await A.click('#bpLinksBlk [data-bp=edit]');
  await A.until(`return document.getElementById('bpLinks')`);
  await A.ev(`const f=document.getElementById('bpLinks');f.spotify.value='https://open.spotify.com/artist/abc';f.website.value='https://profielband.example/';f.querySelector('.pri').click()`);
  check(await A.until(`return document.querySelector('#bFacts a[href^="https://open.spotify.com"]')&&document.querySelector('#bpLinkPills a[data-kind=spotify]')&&!document.getElementById('bpLinks')`), 'the links are saved and show as pills in the block');
  await A.click('#bpLinksBlk [data-focus=instagram]');
  check(await A.until(`return document.activeElement?.name==='instagram'`), '"+ Instagram" opens the link fields at Instagram');
  await A.ev(`const f=document.getElementById('bpLinks');f.instagram.value='https://evil.example/x';f.querySelector('.pri').click()`);
  check(await A.until(`return /instagram-link klopt niet/.test(document.getElementById('toast')?.textContent)`), 'an Instagram link elsewhere is refused');
  await A.ev(`document.getElementById('bpLinks').instagram.value=''`);

  // The same audience selector as the planner, from Bandpagina.
  async function audience(id,value) {
    const row=`#bpGigs [data-gig="${id}"]`;
    check(await A.until(`return !!document.querySelector('${row} [data-bp=audience]')`),'the confirmed gig has one audience action');
    await A.click(row+' [data-bp=audience]');
    check(await A.until(`const f=document.querySelector('#gigAnnounce');return f && f.querySelector('legend').textContent==='Wie mag dit zien?' &&
      [...f.querySelectorAll('[name=audience]')].map(e=>e.value).join(' ')==='band aanhang scene public'`),'same audience ladder from the band page');
    await A.click(`#gigAnnounce [name=audience][value=${value}]`);
    await A.click('#gigAnnounce button.pri');
    check(await A.until(`return !document.querySelector('#gigAnnounce')&&document.querySelector('${row} [data-audience]')?.textContent==='${value==='public'?'Iedereen':'Alleen de band'}'`),'the band page reflects the saved audience');
  }
  await audience(gig.j.id,'public');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();return d.gigs.find(g=>g.event===${gig.j.id})?.public`), 'the gig is public');

  // The public page on.
  await A.until(`return document.getElementById('bpOn')`);
  await A.type('#bpLinks input[name=instagram]', 'https://instagram.com/voorbeeld');
  await A.click('#bpOn');
  const url = await A.until(`return document.querySelector('#bpUrl a')?.getAttribute('href')`);
  check(/^\/p\/[a-z0-9-]+$/.test(url ?? ''), 'switched on: the page has its address', url);

  check(await A.ev(`return document.querySelector('#bpLinks [name=instagram]')?.value==='https://instagram.com/voorbeeld'&&!!document.querySelector('#bpUrl [data-bp=copy]')`), 'publishing keeps unsaved links separate and offers a copy action');
  await A.click('#bpLinks [data-bp=noedit]');
  // A second gig is a separate choice. No bulk publishing.
  const gig2 = await A.ev(req('POST', '/api/planner/events', { day: '2099-04-03', part: 'avond', kind: 'optreden', start: '20:30', place: 'Podium Oost' }));
  await A.go('/band/bandpagina');
  check(await A.until(`return /1 optreden niet openbaar/.test(document.getElementById('bpGigsHidden')?.textContent)&&document.querySelector('[data-bp=view][data-v=public].on')`, 8000), 'the editor says how many gigs are not public, looking as a visitor');
  // Marked, not faded: words keep AA contrast (O21), a dashed outline says it is hidden.
  check(await A.ev(`const o=id=>getComputedStyle(document.querySelector('#bpGigs [data-gig="'+id+'"]')).outlineStyle;return o(${gig2.j.id})==='dashed'&&o(${gig.j.id})!=='dashed'`), 'as a visitor, the hidden gig is marked');
  await A.click('[data-bp=view][data-v=bands]');
  check(await A.until(`return document.querySelector('.bpview[data-view=bands]')&&getComputedStyle(document.querySelector('#bpGigs [data-gig="${gig2.j.id}"]')).opacity==='1'`), 'Bekijken als ingelogde bands: nothing dimmed');
  await A.click('[data-bp=view][data-v=public]');
  check(await A.ev(`return !document.querySelector('[data-bp=gall]')`),'no bulk publishing');
  await audience(gig2.j.id,'public');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();return d.gigs.every(g=>g.public)&&!document.getElementById('bpGigsHidden')`), 'both gigs public after two explicit choices');
  await audience(gig2.j.id,'band');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();const g=d.gigs.find(g=>g.event===${gig2.j.id});return g&&!g.public&&!g.shared`), 'and one back off the page');
  await A.ev(`Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.bpCopied=text}},configurable:true});document.querySelector('#bpUrl [data-bp=copy]').click()`);
  check(await A.until(`return window.bpCopied===location.origin+'${url}'`),'copy uses the public address without a band or invite token');
  await A.ev(`delete navigator.clipboard`);
  // Takes: the editor lists only what is on the page; nothing yet, so one sentence and "Take kiezen…".
  check(await A.until(`return document.getElementById('bpNoTakes')&&!document.getElementById('bpTakes')&&document.querySelector('[data-bp=tpick]')`), 'the editor lists no takes until one is chosen');
  check((await A.ev(req('GET', '/api/band/page'))).j?.takes?.length === 0, 'the editor JSON has only the takes on the page (none)');
  await A.click('[data-bp=tpick]');
  check(await A.until(`return document.getElementById('bpPick')?.open&&document.querySelector('#bpPickList [data-pick="${take.id}"]')`), 'Take kiezen: the picker lists the published take');
  await A.type('#bpPickQ', 'zzz');
  check(await A.until(`return /Geen gepubliceerde take gevonden/.test(document.getElementById('bpPickList')?.textContent)`), 'a search without hits says so');
  await A.type('#bpPickQ', 'lantaarn');
  check(await A.until(`return document.querySelector('#bpPickList [data-pick="${take.id}"]')&&document.querySelectorAll('#bpPickList [data-pick]').length===1`), 'searching by song finds it');
  if (SHOTS) await A.shot(`${SHOTS}/bp-takes-picker.png`);
  await A.click(`#bpPickList [data-pick="${take.id}"]`);
  check(await A.until(`return !document.getElementById('bpPick')&&document.querySelector('#bpTakes [data-take="${take.id}"] [data-bp=tbands].on')`), 'picked: on the page for signed-in bands');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();const t=d.takes.find(t=>t.id===${take.id});return t?.pinned&&!t.public`), 'pinned, not public');
  await A.click('[data-bp=tpick]');
  check(await A.until(`return document.querySelector('#bpPickList [data-pick="${take.id}"]:disabled')&&/Staat erop/.test(document.getElementById('bpPickList').textContent)`), 'the picker marks a take already on the page');
  await A.click('[data-bp=pickno]');
  await A.until(`return !document.getElementById('bpPick')`);

  // Openbaar asks first (own work, sung words audible).
  await A.click(`#bpTakes [data-take="${take.id}"] [data-bp=tpub]`);
  check(await A.until(`return document.getElementById('bpAsk')?.open&&/Gezongen woorden zijn te horen/.test(document.getElementById('bpAsk').textContent)`), 'Openbaar warns that sung words are audible');
  await A.click('[data-bp=pubok]');
  check(await A.until(`return /eigen werk/.test(document.getElementById('toast')?.textContent)`), 'not without ticking "eigen werk / we mogen dit delen"');
  check(!(await A.ev(`const d=await (await fetch('/api/band/page')).json();return d.takes.find(t=>t.id===${take.id})?.public`)), 'the take is still not public');
  await A.click('#bpOwn'); await A.click('[data-bp=pubok]');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();const t=d.takes.find(t=>t.id===${take.id});return t?.public&&t.pinned`), 'the take is Openbaar (and still there for signed-in bands)');
  check(await A.until(`return document.querySelector('#bpTakes [data-take="${take.id}"] [data-bp=tpub].on')`), 'the line shows Openbaar');
  if (SHOTS) { await A.ev(`document.querySelector('#bpTakes').scrollIntoView({block:'center'})`); await sleep(200); await A.shot(`${SHOTS}/bp-takes-editor.png`) }

  // ----- a visitor without an account -----
  const V = await newPage(BASE);
  await V.send('Page.setBypassCSP', { enabled: true });
  await visit(V, url);
  check(await V.ev(`return document.querySelector('h1')?.textContent==='Profielband'&&!document.querySelector('script')&&!document.querySelector('#vBand')`), 'the server page: the band name, no script, not the app');
  check(await V.ev(`return (await fetch('/api/me')).status===401`), 'the visitor is not signed in');
  const pageText = await V.ev(`return document.body.innerText`);
  check(!/Gidsplaats/.test(pageText), 'a guide-only town never appears on the public page');
  check(/folk uit de polder/.test(pageText) && /Utrecht e\.o\./.test(pageText) && /21:00/.test(pageText) && !/Café De Kroeg/.test(pageText) && /Lantaarn/.test(pageText), 'bio, region, the public gig and the take are on it', pageText);
  check(await V.ev(`return !!document.querySelector('a[href="https://open.spotify.com/artist/abc"]')&&/Muzikant\\? Log in/.test(document.body.textContent)&&document.querySelector('meta[name=robots]')?.content.includes('noindex')&&!!document.querySelector('meta[property="og:title"]')`), 'the Spotify link, "Muzikant? Log in", noindex and OpenGraph tags');
  check(await V.ev(`return !document.querySelector('form:not(#askForm), [href^="/i/"], [href^="/aanvragen"]')&&document.querySelector('#aanhang #fanJoin')?.getAttribute('href')?.startsWith('/aanhang/')&&!!document.querySelector('.art .label')&&!document.querySelector('a[href*="instagram"]')`),'Aanhang worden as the only way in, initials, no unpublished links');
  check(await V.ev(`const i=document.getElementById('bandPhoto');return !!i&&i.complete&&i.naturalWidth>0&&i.src.includes('/photo?v=')&&document.querySelector('meta[property="og:image"]').content.includes('/og.jpg?v=photo-')`), 'the group photo is the hero next to the initials, and the share preview card');
  // The card a chat app shows (O10): the group photo cropped to a 1200×630 JPEG.
  check(await V.ev(`const r=await fetch(document.querySelector('meta[property="og:image"]').content);const b=await r.blob();const i=await createImageBitmap(b);return r.ok&&b.type==='image/jpeg'&&i.width===1200&&i.height===630&&b.size<600*1024`), 'the share card is the group photo as a 1200×630 JPEG');
  check(await V.ev(`return document.querySelector('meta[property="og:image"]').content.startsWith(location.origin+'/')&&document.querySelector('meta[property="og:description"]').content.includes('folk uit de polder')`),'local share preview uses public information');
  for (const w of [1440,390]) {
    await V.size(w,w===390?844:1000);
    check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth && ['#takes','#gigs'].every(id=>document.querySelector('a[href="'+id+'"]')&&document.querySelector(id)) && document.querySelector('audio').offsetWidth>220 && document.querySelector('.calendar').href.endsWith('/agenda.ics')`), 'public poster, featured audio and calendar fit at '+w);
    if (SHOTS) { await sleep(120); await V.shot(`${SHOTS}/poster-${w}.png`) }
  }
  // Vraag het de band: a form on the page, no e-mail address; it lands in Algemeen as a card for the band.
  check(await V.ev(`return !!document.querySelector('#vraag #askForm [name=contact]')&&document.querySelector('#askJump')?.getAttribute('href')==='#vraag'&&!/[\\w.+-]+@[\\w-]+\\.[a-z]{2,}/i.test(document.body.innerText)`), 'the page asks a question without showing an e-mail address');
  await V.ev(`const f=document.getElementById('askForm');f.name.value='Mila Voorbeeld';f.contact.value='mila@example.org';f.period.value='zaterdag 14 maart';f.body.value='Spelen jullie op ons buurtfeest?'`);
  if (SHOTS) for (const w of [390, 1440]) { await V.size(w, w === 390 ? 844 : 1000); await V.ev(`document.getElementById('vraag').scrollIntoView({block:'start'})`); await sleep(150); await V.shot(`${SHOTS}/poster-ask-${w}.png`) }
  await sleep(4200); // the form's token is at least 4 seconds old (no script, no captcha)
  await V.ev(`document.getElementById('askForm').submit()`);
  // W34: sending lands on the asker's own status page on /avond, with a private code to keep (shown once, kept on this device, not in the address).
  check(await V.until(`return location.pathname==='/avond'&&/^VRAAG-/.test(document.getElementById('avCode')?.textContent||'')&&document.querySelector('#avState')?.dataset.state==='verstuurd'&&/Profielband/.test(document.getElementById('avH')?.textContent||'')&&/buurtfeest/.test(document.getElementById('avQuestion')?.textContent||'')`, 10000), 'W34 sent: the asker lands on their status page with a VRAAG code, the band and their question');
  check(await V.ev(`return /^VRAAG-/i.test(localStorage.getItem('akkoord.vraag')||'')&&!location.href.includes('VRAAG')&&!document.body.innerText.includes('mila@example.org')`), 'W34 the code is kept on this device, not in the address, and the page shows no contact');
  const shotsQ = async (name) => { if (!SHOTS) return; for (const dark of [false, true]) for (const w of [390, 1440]) { await V.size(w, w === 390 ? 844 : 1000); await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(200); await V.shot(`${SHOTS}/vraag-status-${name}-${w}${dark ? '-dark' : ''}.png`) } await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }) };
  await shotsQ('sent');
  await A.send('Page.bringToFront');
  const alg = await A.until(`const l=await (await fetch('/api/convs')).json();return l.find(c=>c.title==='Algemeen')?.id`);
  await A.go(`/overleg/${alg}`);
  check(await A.until(`const c=document.querySelector('.cvcard.k-vraag');return c&&/Mila Voorbeeld/.test(c.textContent)&&c.querySelector('a[href="mailto:mila@example.org"]')&&/buurtfeest/.test(c.textContent)&&/zaterdag 14 maart/.test(c.textContent)`, 10000), 'the question lands in Algemeen as a card: name, a mail link, when and the question');
  check(await A.ev(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='vraag'&&n.conv===${alg})`), 'every lid gets a notice');
  // W34: the lid answers on the card; the answer shows on the asker's status page.
  check(await A.until(`return !!document.querySelector('.cvcard.k-vraag [data-vraag-reply]')&&!!document.querySelector('.cvcard.k-vraag [data-vraag-gig]')`), 'W34 the card offers Antwoorden and Maak er een optreden van to a lid');
  if (SHOTS) for (const dark of [false, true]) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 1000); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await A.ev(`document.querySelector('.cvcard.k-vraag').scrollIntoView({block:'center'})`); await sleep(150); await A.shot(`${SHOTS}/vraag-card-${w}${dark ? '-dark' : ''}.png`) }
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await A.size(1280, 900);
  await A.click('.cvcard.k-vraag [data-vraag-reply]');
  await A.ev(`const f=document.querySelector('.cvcard.k-vraag [data-vraag-replyform]');f.querySelector('textarea').value='Leuk! We bellen je deze week.';f.requestSubmit()`);
  check(await A.until(`return /We bellen je/.test(document.querySelector('.cvcard.k-vraag [data-vraag-answer]')?.textContent||'')`), 'W34 Antwoorden: the card shows the band\'s answer');
  await V.send('Page.bringToFront');
  await V.click('[data-q=again]');
  check(await V.until(`return document.querySelector('#avState')?.dataset.state==='antwoord'&&/We bellen je/.test(document.getElementById('avAnswerBand')?.textContent||'')`), 'W34 the asker sees the band\'s answer on the status page');
  await shotsQ('answer');
  // W34: Maak er een optreden van: a voorstel on the day the lid picks, then the gig's page; the agreement starts with the asker as organiser.
  await A.send('Page.bringToFront');
  await A.click('.cvcard.k-vraag [data-vraag-gig]');
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 1000); await A.ev(`document.querySelector('.cvcard.k-vraag [data-vraag-gigform]').scrollIntoView({block:'center'})`); await sleep(150); await A.shot(`${SHOTS}/vraag-card-gig-${w}.png`) }
  await A.size(1280, 900);
  await A.ev(`const f=document.querySelector('.cvcard.k-vraag [data-vraag-gigform]');f.day.value='2099-06-13';f.start.value='21:00';f.requestSubmit()`);
  check(await A.until(`return /\\/afspraak\\/\\d+$/.test(location.pathname)`, 10000), 'W34 Maak er een optreden van opens the new gig', await A.ev(`return location.pathname`));
  const qGig = +(await A.ev(`return location.pathname.match(/\\/afspraak\\/(\\d+)$/)?.[1]`));
  const qEv = await A.ev(req('GET', `/api/planner/events/${qGig}`));
  check(qEv.j?.kind === 'optreden' && qEv.j?.state === 'voorstel' && qEv.j?.day === '2099-06-13' && qEv.j?.agreement === 'direct', 'W34 the gig is a voorstel on that day with a direct agreement', qEv.j);
  const qAg = await A.ev(req('GET', `/api/planner/events/${qGig}/agreements`));
  check(qAg.j?.asked_by === 'Mila Voorbeeld' && qAg.j?.card?.lines?.[0]?.label === 'Mila Voorbeeld', 'W34 the agreement starts with the asker as organiser', qAg.j);
  const qSaved = await A.ev(req('POST', `/api/planner/events/${qGig}/agreements`, { action: 'save', rev: 0, event_rev: qEv.j.rev, terms: { label: 'Mila Voorbeeld', set_start: '21:00', fee: 25000, included: 'Eigen geluid' } }));
  const shared = await A.ev(req('POST', `/api/planner/events/${qGig}/agreements`, { action: 'share', rev: qSaved.j?.card?.rev, event_rev: qEv.j.rev }));
  check(shared.status === 200 && shared.j?.shared, 'the band shares the agreement', shared);
  await V.send('Page.bringToFront');
  await V.click('[data-q=again]');
  check(await V.until(`return document.querySelector('#avState')?.dataset.state==='afspraken'&&!!document.querySelector('.afcard.direct [data-confirm]')&&/250/.test(document.querySelector('.afcard.direct')?.textContent||'')&&!/\\d{4}-\\d{2}-\\d{2}/.test(document.querySelector('.afcard.direct h3')?.textContent||'')`), 'W34 once shared, the asker sees the agreement on the same status page, with their line to confirm');
  await shotsQ('card');
  await V.click('.afcard.direct [data-confirm]');
  check(await V.until(`return document.querySelector('#avState')?.dataset.state==='rond'`), 'W34 the asker confirms their line: Rond');
  await A.send('Page.bringToFront');
  await A.go(`/overleg/${alg}`);
  check(await A.until(`const c=document.querySelector('.cvcard.k-vraag');return !!c&&c.querySelector('[data-vraag-gigopen]')?.getAttribute('href')==='/afspraak/${qGig}'&&!c.querySelector('[data-vraag-gig]')`, 10000), 'W34 the card now leads to its gig instead of making another');
  await A.click('.cvcard.k-vraag [data-vraag-del]');
  check(await A.until(`return document.querySelector('.cvcard.k-vraag.gone')&&!document.querySelector('a[href="mailto:mila@example.org"]')`), 'Nu weghalen: the card says it is gone');
  await V.send('Page.bringToFront');
  await V.click('[data-q=again]');
  check(await V.until(`return document.querySelector('#avState')?.dataset.state==='weg'&&!localStorage.getItem('akkoord.vraag')`), 'W34 a removed question: the status page says so and forgets the code');
  await A.go('/band/bandpagina');
  await A.until(`return document.getElementById('bpAskBlk')`, 8000);
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 1000); await A.ev(`scrollTo(0,0);document.getElementById('bPageBox').scrollIntoView({block:'start'})`); await sleep(200); await A.shot(`${SHOTS}/bp-editor-${w}.png`) }
  await A.size(1280, 900);
  await V.send('Page.bringToFront');
  await visit(V, url);
  const html = await V.ev(`return await (await fetch(location.href)).text()`);
  check(!html.includes(LYRIC) && !html.includes('geheime regel') && !html.includes('Geheime notitie') && !html.includes('Anna') && !html.includes('Bas'), 'the raw HTML has no lyrics, notes or member names');
  check(noIban(html), 'E53 the public band page has no account number');
  await V.send('Page.bringToFront');
  const started = await V.ev(`const a=document.querySelector('audio');if(!a)return 'no audio';try{return await Promise.race([a.play().then(()=>true),new Promise(r=>setTimeout(()=>r(a.paused?'play() pending':true),5000))])}catch(e){return String(e)}`);
  const played = started === true && await V.until(`const a=document.querySelector('audio');return a.currentTime>0.3&&!a.error`, 8000);
  check(played === true, 'the take plays for the visitor', { started, t: await V.ev(`return document.querySelector('audio')?.currentTime`) });
  const audioSrc = await V.ev(`const a=document.querySelector('audio');a.pause();return a.src`);
  check(await V.ev(`return (await fetch(${JSON.stringify(audioSrc)},{headers:{Range:'bytes=0-15'}})).status`) === 206, 'its signed URL answers Range requests');
  const ics = await V.ev(`return await (await fetch('${url}/agenda.ics')).text()`);
  check(/BEGIN:VEVENT/.test(ics) && /20990314/.test(ics) && !/Café De Kroeg|Geheime/.test(ics), 'the public .ics has the date and excludes both private location and note');
  // W34 (F5): without Vraag het de band and without a mediator, the page says how to reach the band.
  check(await V.ev(`return !document.getElementById('boeken')`), 'W34 no booking line beside the question form');
  await A.send('Page.bringToFront');
  const pg = await A.ev(req('GET', '/api/band/page'));
  await A.ev(req('PUT', '/api/band/page', { ...pg.j.page, public: { ...pg.j.page.public, ask: false } }));
  await V.send('Page.bringToFront');
  await visit(V, url);
  check(await V.ev(`return !document.getElementById('askForm')&&!!document.querySelector('#boeken #bookLinks')&&!!document.querySelector('#boeken a[href="https://open.spotify.com/artist/abc"]')&&document.getElementById('bookDoor')?.getAttribute('href')?.startsWith('/avond')`), 'W34 Vraag off: the booking line points at the band\'s own links and at bands that take questions');
  if (SHOTS) for (const w of [390, 1440]) { await V.size(w, w === 390 ? 844 : 1000); await V.ev(`document.getElementById('boeken').scrollIntoView({block:'center'})`); await sleep(150); await V.shot(`${SHOTS}/poster-booking-${w}.png`) }
  await A.send('Page.bringToFront');
  await A.ev(req('PUT', '/api/band/page', { ...pg.j.page, public: { ...pg.j.page.public, ask: true } }));
  await V.send('Page.bringToFront');
  await visit(V, url);

  // ----- a public post (U47): on the page under Berichten, its own page, the feed; never replies or song text -----
  await A.send('Page.bringToFront');
  const lyr = await A.ev(req('POST', '/api/band/posts', { body: 'Meezingen: ' + LYRIC, audience: 'public' }));
  check(lyr.status === 400 && lyr.j?.lyrics, 'a public post with a line of a song is refused', lyr);
  const pp = await A.ev(req('POST', '/api/band/posts', { body: 'Zaterdag spelen we in Café De Kroeg.\nKom langs!', audience: 'public', replies: 'on' }));
  check(pp.status === 201 && pp.j?.public === `${url}/bericht/${pp.j.id}`, 'the post has its public page', pp);
  await B.send('Page.bringToFront');
  check((await B.ev(req('POST', `/api/convs/${pp.j.id}/messages`, { text: 'Ik neem de buren mee' }))).status === 201, 'a reply in the app');
  await visit(V, url);
  check(await V.ev(`const b=document.getElementById('berichten');return !!b&&/Café De Kroeg/.test(b.textContent)&&!!b.querySelector('a[href="${url}/bericht/${pp.j.id}"]')&&!!document.querySelector('link[type="application/rss+xml"]')`), 'Berichten on the public page, with a link and the feed');
  await V.ev(`document.querySelector('#berichten a[href$="/bericht/${pp.j.id}"]').click()`);
  await V.until(`return location.pathname.endsWith('/bericht/${pp.j.id}')&&document.readyState==='complete'`, 8000);
  check(await V.ev(`return /Kom langs!/.test(document.getElementById('body')?.textContent||'')&&!document.querySelector('script')&&!/buren/.test(document.body.textContent)&&document.getElementById('author').textContent==='Profielband'&&document.getElementById('melden').getAttribute('href')==='/melden?u=${url}/bericht/${pp.j.id}'`), 'the post page: the text, the band, Melden; no script, no reply');
  for (const w of [1440, 390]) {
    await V.size(w, w === 390 ? 844 : 1000);
    check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth`), 'the public post fits at ' + w);
    if (SHOTS) { await sleep(120); await V.shot(`${SHOTS}/public-post-${w}.png`) }
  }
  const feed = await V.ev(`return await (await fetch('${url}/feed.rss')).text()`);
  check(/<guid[^>]*>post-/.test(feed) && /Zaterdag spelen we in Café De Kroeg\.<\/title>/.test(feed) && !/buren/.test(feed) && !feed.includes(LYRIC), 'the feed has the post, not its reply', feed.slice(0, 600));

  // ----- another band, signed in: the band page with the pinned take -----
  await A.ev(req('PUT', '/api/directory/profile', { listed: true, city: 'Utrecht', style: 'folk', about: '' }));
  const X = await newPage(BASE);
  await X.join(INV3, 'Xander');
  await X.size(1280, 900);
  await X.go('/scene/bands/1');
  check(await X.until(`return /Utrecht e\\.o\\./.test(document.getElementById('tCardFacts')?.textContent)&&document.querySelector('#tCardLinks a[href^="https://open.spotify.com"]')&&document.querySelector('#tCardTakes ak-preview')`, 8000), 'another band sees region, links and the pinned take');
  check(await X.ev(`return [...document.querySelectorAll('#tCardFacts span')].map(x=>x.textContent).join('|')`) === 'Utrecht e.o.|folk|americana', 'one set of chips for matching directory and band facts');
  check(await X.ev(`return !!document.querySelector('#tCardLinks a[data-kind=spotify] svg')&&!!document.querySelector('#tCardGigs time b')&&!!document.querySelector('.bphero .blogo,.bphero .bpini')`), 'links with their icon, gigs as a timeline, a hero with logo or initials');
  check(await X.ev(`return !document.getElementById('tCardFaces')&&!document.querySelector('[src*="/members/"]')`), 'no members on the card before anyone opts in');
  // In a multi-window run Chromium defers media loading for hidden listeners.
  await X.send('Page.bringToFront');
  await X.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  check(await X.until("return document.visibilityState === 'visible'"), 'listener tab visible for playback');
  await X.send('Runtime.evaluate',{expression:"document.querySelector('#tCardTakes [data-listen]').click()",userGesture:true});
  check(await X.until(`return document.querySelector('#recAudio').currentTime>0 && document.querySelector('#recMini .rmvia')?.textContent.includes('Profielband')`),'pinned take uses the shared transport and band context', await X.ev(`const a=document.querySelector('#recAudio');return [document.visibilityState,document.hasFocus(),a.currentTime,a.paused,a.readyState,a.networkState,a.error?.message,document.querySelector('#recMini .rmvia')?.textContent]`));
  check(await X.ev(`return (await fetch(document.querySelector('#tCardTakes ak-preview').dataset.url,{headers:{Range:'bytes=0-15'}})).status`) === 206, 'and may play it');
  await listenShots(X,'bandcard','#tCardTakes ak-preview');
  await X.click('#scTabs a[data-tab=agenda]');
  check(await X.until(`return !!document.querySelector('#scAgenda')&&!document.querySelector('#recAudio').hasAttribute('src')`),'leaving the band card clears its preview');

  // ----- Wie spelen er: a member's own name and photo (band leader, 19 Dec: "my photo isn't even on the public band page?") -----
  await A.send('Page.bringToFront');
  const annaId = await A.ev(`return (await (await fetch('/api/me')).json()).id`);
  check(await A.ev(`const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');g.fillStyle='#2a7';g.fillRect(0,0,64,64);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));return (await fetch('/api/members/${annaId}/avatar',{method:'PUT',headers:{'Content-Type':'image/png','X-Akkoord':'1'},body:b})).ok`), 'Anna has a band picture');
  await A.go('/band/bandpagina');
  check(await A.until(`return document.querySelector('#bpName:not(:checked)')&&document.querySelector('#bpPhoto:disabled')`, 8000), 'the photo tick waits for the name');
  await A.click('#bpName');
  check(await A.until(`return document.querySelector('#bpPhoto:enabled:not(:checked)')`), 'name on: the photo can be ticked');
  await A.click('#bpPhoto');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();return d.my_name&&d.my_photo`), 'name and photo on');
  if (SHOTS) { await A.ev(`document.getElementById('bpWho').scrollIntoView({block:'start'})`); await sleep(200); await A.shot(`${SHOTS}/bp-who-editor.png`) }
  await visit(V, url);
  check(await V.until(`const i=document.querySelector('#names img.face');return i&&i.complete&&i.naturalWidth>0&&i.src.includes('/member/${annaId}/photo')&&/Anna/.test(document.getElementById('names').textContent)&&!!document.querySelector('.faces img')`), 'the visitor sees Anna with her photo under Wie spelen er and in the hero');
  check(await V.ev(`return [...document.querySelectorAll('.links a')].every(a=>a.querySelector('svg'))&&!!document.querySelector('#gigs .timeline .when b')`), 'links carry an icon, gigs are a timeline');
  for (const w of [390, 1440]) {
    await V.size(w, w === 390 ? 844 : 1000);
    check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth`), 'the page with members fits at ' + w);
    if (SHOTS) { await sleep(120); await V.shot(`${SHOTS}/poster-names-${w}.png`); await V.ev(`document.getElementById('names').scrollIntoView({block:'center'})`); await sleep(120); await V.shot(`${SHOTS}/poster-names-low-${w}.png`); await V.ev(`scrollTo(0,0)`) }
  }
  await X.send('Page.bringToFront');
  await X.go('/scene/bands/1');
  check(await X.until(`const i=document.querySelector('#tCardFaces [data-member="${annaId}"] img.av');return i&&i.complete&&i.naturalWidth>0`, 8000), 'another band sees Anna with her photo on the band card');
  for (const w of [390, 1440]) {
    await X.size(w, w === 390 ? 844 : 1000);
    check(await X.ev(`return document.documentElement.scrollWidth<=innerWidth`), 'the band card fits at ' + w);
    if (SHOTS) { await sleep(150); await X.shot(`${SHOTS}/bandcard-${w}.png`); await X.ev(`document.getElementById('tCardNames').scrollIntoView({block:'center'})`); await sleep(120); await X.shot(`${SHOTS}/bandcard-low-${w}.png`) }
  }
  await X.size(1280, 900);
  await A.send('Page.bringToFront');
  await A.click('#bpPhoto');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();return d.my_name&&!d.my_photo`), 'photo off, name stays');
  await visit(V, url);
  check(await V.ev(`return !document.querySelector('#names img')&&!!document.querySelector('#names span.face')&&(await fetch('${url}/member/${annaId}/photo')).status===404`), 'unticked: initials, and the photo URL is gone');
  await A.click('#bpName');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();return !d.my_name&&!d.my_photo&&document.querySelector('#bpPhoto:disabled')`), 'name off takes the photo with it');

  // ----- revoke: the take, then the page -----
  await A.send('Page.bringToFront');
  await A.click(`#bpTakes [data-take="${take.id}"] [data-bp=tbands]`);
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();const t=d.takes.find(t=>t.id===${take.id});return t?.public===false&&t.pinned`), 'Openbaar off: back to signed-in bands only');
  check(await V.ev(`return (await fetch(${JSON.stringify(audioSrc)})).status`) === 404, 'the revoked take\'s URL is gone (404)');
  for (const key of ['gigs','bio','links','ask']) {
    await A.until(`return !!document.querySelector('#bpOn:enabled')`);
    await A.ev(`document.querySelector('[data-show="${key}"]').click()`);
    check(await A.until(`return !!document.querySelector('[data-show="${key}"]:enabled:not(:checked)') && !(await (await fetch('/api/band/page')).json()).page.public.${key}`),'visibility saved for '+key);
  }
  await visit(V,url);
  check(await V.ev(`return !document.querySelector('.program,.actions a:not(#volgJump),.links,#bio,audio,#askForm')&&!document.documentElement.outerHTML.includes('folk uit de polder')&&!!document.querySelector('#aanhang')`),'sparse profile omits disabled sections and private preview fields');
  for (const w of [390,1440]) {
    await V.size(w,w===390?844:1000);
    check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth&&!!document.querySelector('h1')`),'sparse poster fits at '+w);
    if (SHOTS) { await sleep(100); await V.shot(`${SHOTS}/minimal-${w}.png`) }
    await A.size(w,w===390?844:1000);
    await A.ev(`document.querySelector('.bpPublic').scrollIntoView({block:'center'})`);
    check(await A.ev(`const c=document.querySelector('.bpPublic');return c.scrollWidth<=c.clientWidth+1&&c.getBoundingClientRect().right<=innerWidth+1`),'publishing controls fit at '+w);
    if (SHOTS) { await A.send('Page.bringToFront'); await sleep(150); await A.shot(`${SHOTS}/publisher-${w}.png`); await V.send('Page.bringToFront') }
  }
  await A.send('Page.bringToFront');
  await A.until(`return document.getElementById('bpOn')?.checked`);
  await A.click('#bpOn');
  check(await A.until(`return !document.getElementById('bpUrl')`), 'the public page is off');
  await visit(V, url);
  check(await V.ev(`return (await fetch(location.href)).status`) === 404 && /bestaat niet/.test(await V.ev(`return document.body.textContent`)), 'signed out, /p/{slug} is now 404');
  check(await V.ev(`return (await fetch('${url}/bericht/${pp.j.id}')).status`) === 404, 'and so is the public post');

  // ----- from the take itself: its menu in Opnames -----
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`return /Op de bandpagina/.test(document.getElementById('rBandPage')?.textContent)`, 10000), 'the take says it is on the band page');
  await A.click('#rMain [data-a=more]');
  await A.until(`return document.querySelector('#rMain [data-a=bpdel]')`);
  await A.click('#rMain [data-a=bpdel]');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();return d.takes.length===0&&!document.getElementById('rBandPage')`), 'Van de bandpagina halen: off the page');
  // Wie hoort dit?: Bandpagina is a step of the ladder; it asks first, naming who can hear it.
  await A.until(`return document.querySelector('#rMain .rladder [data-step=bandpagina]:not([disabled],[aria-disabled=true])')`);
  await A.click('#rMain [data-step=bandpagina]');
  check(await A.until(`return document.getElementById('ladAsk')?.open&&/ingelogde bands op jullie bandpagina/.test(ladAsk.textContent)&&/de aanhang/.test(ladAsk.textContent)`), 'the ladder asks before the band page and names who can hear it');
  await A.click('#ladAsk [data-lad=ok]');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();const t=d.takes.find(t=>t.id===${take.id});return t?.pinned&&!t.public&&/Op de bandpagina/.test(document.getElementById('rBandPage')?.textContent)`), 'Op de bandpagina zetten: on it for signed-in bands');
  if (!(await A.ev(`return !!document.querySelector('#rMain [data-a=bppub]')`))) await A.click('#rMain [data-a=more]');
  await A.until(`return document.querySelector('#rMain [data-a=bppub]')`);
  await A.click('#rMain [data-a=bppub]');
  check(await A.until(`return document.getElementById('bpAsk')?.open&&/Gezongen woorden/.test(document.getElementById('bpAsk').textContent)`), 'Openbaar from the take menu asks the same');
  await A.click('[data-bp=pubok]');
  check(await A.until(`return /eigen werk/.test(document.getElementById('toast')?.textContent)`), 'and needs "Eigen werk" there too');
  await A.click('[data-bp=pubno]');
  check(await A.until(`const d=await (await fetch('/api/band/page')).json();return !document.getElementById('bpAsk')&&d.takes.find(t=>t.id===${take.id})?.public===false`), 'cancelled: not public');
  await A.go('/band/bandpagina');
  check(await A.until(`return document.querySelector('#bpTakes [data-take="${take.id}"]')&&document.querySelectorAll('#bpTakes [data-take]').length===1`, 8000), 'the editor lists the take put on from Opnames');
  await A.click(`#bpTakes [data-take="${take.id}"] [data-bp=tdel]`);
  check(await A.until(`return document.getElementById('bpNoTakes')`), 'the editor\'s remove button takes it off');

  // ----- the Muzikantkaart: off by default, visible to another band when on -----
  await X.go('/scene/muzikanten');
  check(await X.until(`return /Nog niemand/.test(document.getElementById('mkList')?.textContent)`), 'no cards while everyone is off');
  await A.go('/ik/muzikantkaart');
  check(await A.until(`return document.getElementById('mkOn')&&!document.getElementById('mkOn').checked`), 'Ik → Muzikantkaart: off by default');
  await A.ev(`const f=document.getElementById('mkForm');f.name.value='Anna K';f.instruments.value='bas, zang';f.region.value='utrecht';f.availability.value='di-avond en weekends';f.dispatchEvent(new Event('input'))`);
  check(await A.until(`const p=document.getElementById('mkPreview');return p&&/staat uit/.test(p.textContent)&&[...p.querySelectorAll('.mkchips span')].map(x=>x.textContent).join('|')==='bas|zang|Utrecht e.o.'&&p.querySelector('.mkav')?.textContent==='AK'&&!p.querySelector('[data-volg]')`), 'the editor previews the card as others see it, and says it is off');
  await A.ev(`const f=document.getElementById('mkForm');document.getElementById('mkOn').checked=true;f.dispatchEvent(new Event('change'))`);
  check(await A.until(`return /Zo zien andere muzikanten/.test(document.getElementById('mkPreview').textContent)`), 'on: the preview says others see it');
  // Niveau per instrument (U65): optional, four steps in words, a short line; never a number.
  check(await A.until(`const r=document.querySelector('#mkLevels .mklvrow[data-lvinst=bas]');return r&&r.querySelector('[data-lv=step]').value===''&&r.querySelector('[data-lv=line]').hidden&&!!document.querySelector('#mkLevels .mklvrow[data-lvinst=zang]')`), 'levels: a row per instrument, empty by default');
  check(await A.ev(`return [...document.querySelectorAll('#mkLevels [data-lvinst=bas] [data-lv=step] option')].map(o=>o.textContent).join('|')==='Niet invullen|Aan het leren|Speelt mee|Speelt op podia|Ervaren'`), 'levels: four steps in words');
  await A.ev(`const s=document.querySelector('#mkLevels [data-lvinst=bas] [data-lv=step]');s.value='podium';s.dispatchEvent(new Event('change',{bubbles:true}));const l=document.querySelector('#mkLevels [data-lvinst=bas] [data-lv=line]');l.value='tweede stem';l.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await A.until(`const c=document.querySelector('#mkPreview .mkchips span');return c&&c.querySelectorAll('.mkdots i.on').length===3&&c.textContent==='bas'`), 'the preview shows the level as dots beside bas');
  check(await A.ev(`const hint=document.getElementById('mkSampleHint').textContent, s=document.getElementById('mkSample');
    return hint.includes('Mijn opnames')&&hint.includes('release')&&document.querySelector('#mkLibrary')?.getAttribute('href')==='/ik/opnames'&&s.options.length===1&&s.value===''`), 'Zo klinkt het: an empty picker links to personal recordings and explains band releases');
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 1000); await sleep(150); await A.shot(`${SHOTS}/muzikantkaart-editor-${w}.png`) }
  await A.size(1280, 900);
  await A.ev(`document.querySelector('#mkForm .pri').click()`);
  check(await A.until(`return /Muzikantkaart staat aan/.test(document.getElementById('toast')?.textContent)`), 'saved and on');
  await X.go('/scene/muzikanten');
  check(await X.until(`const l=document.getElementById('mkList');return l&&/Anna K/.test(l.textContent)&&[...l.querySelectorAll('.mkchips span')].map(x=>x.textContent).join('|')==='bas|zang|Utrecht e.o.'&&/di-avond/.test(l.textContent)&&!l.querySelector('img')&&l.querySelector('.mkav')?.textContent==='AK'`), 'another band sees the card: instruments, region, availability, initials, no photo');
  check(await X.ev(`return !/Profielband/.test(document.getElementById('mkList').textContent)`), 'no bands on it unless ticked');
  check((await A.ev(`return (await (await fetch('/api/me/muzikantkaart')).json()).card.levels.bas`))?.step === 'podium', 'the level is saved in words');
  await X.click('#mkViews [name=sub]');
  check(await X.until(`return /Geen muzikanten/.test(document.querySelector('#mkList')?.textContent)`), 'a card with availability is not automatically a stand-in');
  await A.click('#mkSubLabel');
  check(await A.until(`return /di-avond en weekends #invaller/.test(document.querySelector('#mkPreview')?.textContent)`), 'the musician sees the label before saving');
  await A.click('#mkForm .pri');
  check(await A.until(`return (await (await fetch('/api/me/muzikantkaart')).json()).card.availability.endsWith('#invaller')`), 'stand-in label saved on the visible card');
  await X.go('/scene/muzikanten');
  check(await X.until(`return document.querySelector('#mkViews [name=sub]')?.checked && !!document.querySelector('#mkList .mkname')`), 'only an explicitly labelled card now matches');
  await X.ev(`for(const [name,value] of [['instrument','bas'],['region','utrecht']]){
    const s=document.querySelector('#mkViews [name='+name+']');s.value=value;s.dispatchEvent(new Event('change',{bubbles:true}));
  }`);
  await X.click('#mkViews [data-mode=bord]');
  for (const w of [390,1440]) {
    await X.size(w,w===390?844:900);
    await X.go('/scene/muzikanten');
    check(await X.until(`const q=s=>document.querySelector('#mkViews '+s),l=document.querySelector('#mkList.guideboard');
      return l?.querySelectorAll('a.mkname').length===1 && q('[name=instrument]').value==='bas' && q('[name=region]').value==='utrecht'
        && q('[name=sub]').checked && q('[role=status]').textContent==='1 resultaat' && l.scrollWidth<=l.clientWidth+1`), `${w}: Gids restores board and all three filters with the right count`);
    if (SHOTS) await X.shot(`${SHOTS}/gids-${w}.png`);
  }
  await X.click('#mkViews .guidefilters button');
  await X.click('#mkViews [data-mode=lijst]');
  check(await X.ev(`return !document.querySelector('#mkViews [name=sub]').checked && !document.querySelector('#mkViews [name=instrument]').value && !document.querySelector('#mkViews [name=region]').value`), 'clearing filters restores the whole directory');
  await A.click('#mkSubLabel');
  check(await A.ev(`return document.querySelector('#mkForm [name=availability]').value==='di-avond en weekends'`), 'removing the label keeps the availability text');
  // The page per musician (U65): Scene (1) → Gids (2) → the name (3).
  await X.click('#mkList .mkcard a.mkname');
  check(await X.until(`return /^\\/scene\\/muzikanten\\/\\d+$/.test(location.pathname.replace(/^\\/b\\/[^/]+/,''))&&document.getElementById('mpTitle')?.textContent==='Anna K'&&document.querySelector('#scTabs a.on')?.dataset.tab==='gids'&&document.querySelector('#scGuide a.on')?.dataset.tab==='muzikanten'`), 'the name opens her page under Gids → Muzikanten');
  check(await X.ev(`const l=document.querySelector('#mpPage .mklevels li');return l&&/bas/.test(l.textContent)&&/Speelt op podia · tweede stem/.test(l.textContent)&&!/\\d/.test(l.textContent)`), 'her page: the level in words with her own line, no number');
  check(await X.ev(`return !!document.getElementById('mpContact')&&!!document.querySelector('#mpPage [data-volg=card]')&&!document.getElementById('mpBands')&&!document.getElementById('mpSample')`), 'her page: Contact and Volgen; no band and no sample unless she chose them');
  check(noIban(await X.ev(`return document.body.innerHTML`)) && noIban(JSON.stringify((await X.ev(req('GET', '/api/muzikanten'))).j ?? '')), 'E53 her Muzikantkaart and the Gids never show her account number');
  check(noIban(JSON.stringify((await B.ev(req('GET', '/api/members'))).j)) && noIban(JSON.stringify((await B.ev(req('GET', '/api/pot'))).j ?? '')), 'E53 a band mate who owes her nothing never gets it');
  if (SHOTS) for (const w of [390, 1440]) { await X.size(w, w === 390 ? 844 : 1000); await sleep(150); await X.shot(`${SHOTS}/muzikant-page-${w}.png`) }
  await X.size(1280, 900);
  check(await X.ev(`return !document.querySelector('#mpPage [data-coffee]')`), 'new musician: coffee is unavailable on probation');
  await X.click('#mpContact');
  check(await X.until(`return document.getElementById('mpContactForm')?.closest('dialog')?.open`), 'Contact: one message in a dialog');
  if (SHOTS) for (const w of [390, 1440]) { await X.size(w, w === 390 ? 844 : 1000); await sleep(150); await X.shot(`${SHOTS}/muzikant-contact-${w}.png`) }
  await X.size(1280, 900);
  await X.ev(`document.querySelector('#mpContactForm [type=button]').click()`);
  await A.go('/scene/muzikanten/' + (await A.ev(`return (await (await fetch('/api/me/muzikantkaart')).json()).card.id`)));
  check(await A.until(`return !!document.querySelector('#mpPage a[href="/ik/muzikantkaart"]')&&!document.getElementById('mpContact')`), 'her own page: a link to edit it, no Contact');
  await A.go('/ik/muzikantkaart');
  await A.until(`return !!document.getElementById('mkPhoto')`);
  await X.go('/scene/muzikanten');
  await X.until(`return !!document.querySelector('#mkList .mkcard')`);
  // "Foto tonen": off by default (initials, above); on, the picture of the first band on the card.
  check(await A.ev(`const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');g.fillStyle='#2f9e44';g.fillRect(0,0,64,64);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));const me=await (await fetch('/api/me')).json();
    return (await fetch('/api/members/'+me.id+'/avatar',{method:'PUT',headers:{'Content-Type':'image/png','X-Akkoord':'1'},body:b})).status`) === 200, 'Anna has a band-member picture');
  check(await X.ev(`return !document.querySelector('#mkList img')`), 'Foto tonen off: still initials, picture or not');
  check(await A.ev(`return document.getElementById('mkPhoto')?.checked===false`), 'Foto tonen: off by default');
  await A.ev(`document.querySelector('#mkForm [name=band]').checked=true;document.getElementById('mkPhoto').checked=true;document.querySelector('#mkForm .pri').click()`);
  check(await A.until(`const d=await (await fetch('/api/me/muzikantkaart')).json();return d.card.photo===true&&d.card.bands.length===1`), 'Foto tonen saved with a band on the card');
  await X.go('/scene/muzikanten');
  const ph = await X.until(`const i=document.querySelector('#mkList img.mkav');return i&&i.complete&&i.naturalWidth>0&&i.getAttribute('src')`);
  check(ph && /^\/api\/(b\/[^/]+\/)?muzikanten\/\d+\/photo\?v=\d+$/.test(ph), 'Foto tonen on: another band sees the picture from the card route', ph);
  if (SHOTS) for (const w of [390, 1440]) { await X.size(w, w === 390 ? 844 : 1000); await sleep(150); await X.shot(`${SHOTS}/muzikanten-${w}.png`) }
  await X.size(1280, 900);
  check(await A.until(`document.getElementById('mkForm').dispatchEvent(new Event('change'));return !!document.querySelector('#mkPreview img.mkav')`), 'the preview shows the picture once Foto tonen and the band are ticked');
  // Personal recordings: Ik → Mijn opnames → Opname toevoegen; private until chosen as Zo klinkt het.
  const annaCard = await A.ev(`return (await (await fetch('/api/me/muzikantkaart')).json()).card.id`);
  check(await A.until(`return !!document.getElementById('mkLibrary')&&!document.querySelector('#mkForm input[type=file]')`), 'the card links to the library without duplicating management');
  await A.ev(`document.getElementById('mkLibrary').click()`);
  check(await A.until(`return !!document.getElementById('ownFile')`), 'Mijn opnames is available even before the first upload');
  await A.ev(`${MAKE_WAV}
    const dt=new DataTransfer();dt.items.add(new File([b],'Oefenen thuis.wav',{type:'audio/wav'}));
    const i=document.getElementById('ownFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  const own = await A.until(`const d=await (await fetch('/api/me/opnames')).json();const r=d.recordings[0];return r&&r.state==='ready'&&!r.working&&r.shareable&&r.id`, 30000);
  check(own, 'the recording is uploaded and ready to share');
  check(await A.until(`return /Oefenen thuis/.test(document.getElementById('ownRecs')?.textContent)&&!!document.querySelector('#ownRecs ak-preview')`), 'the library lists the upload with a player');
  await oneTransport(A, 'Ik → Opnames', `#ownRecs [data-rec="${own}"]`);
  await A.go('/ik/muzikantkaart');
  check(await A.until(`return !!document.querySelector('#mkSample option[value="o:${own}"]')`), 'the recording is offered for Zo klinkt het');
  check(await X.ev(`return (await fetch('/api/muzikanten/${annaCard}/opname')).status`) === 404, 'private: another band cannot play it before it is chosen');
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 1000); await sleep(150); await A.ev(`document.getElementById('mkSampleField').scrollIntoView({block:'start'})`); await sleep(100); await A.shot(`${SHOTS}/muzikantkaart-own-${w}.png`) }
  await A.size(1280, 900);
  await A.ev(`const s=document.getElementById('mkSample');s.value='o:${own}';s.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#mkForm .pri').click()`);
  check(await A.until(`const d=await (await fetch('/api/me/muzikantkaart')).json();return d.card.sample_rec===${own}&&d.card.sample===0`), 'chosen as Zo klinkt het');
  check(await A.until(`return !!document.querySelector('#mkListen ak-preview')`), 'the card plays the chosen recording to check it');
  await oneTransport(A, 'Muzikantkaart → Zo klinkt het', '#mkListen');
  await X.go('/scene/muzikanten/' + annaCard);
  check(await X.until(`const s=document.getElementById('mpSample');return s&&/Oefenen thuis/.test(s.textContent)&&/eigen opname/.test(s.textContent)&&(s.querySelector('ak-preview')?.dataset.url||'').endsWith('/muzikanten/${annaCard}/opname')&&!s.querySelector('a')`), 'her page plays her own recording as Zo klinkt het');
  await oneTransport(X, 'musician page → Zo klinkt het', '#mpSample');
  check(await X.ev(`return (await fetch('/api/muzikanten/${annaCard}/opname')).status`) === 200, 'another band hears it once chosen');
  if (SHOTS) for (const w of [390, 1440]) { await X.size(w, w === 390 ? 844 : 1000); await sleep(150); await X.shot(`${SHOTS}/muzikant-own-sample-${w}.png`) }
  await X.size(1280, 900);
  await A.ev(`document.getElementById('mkOn').checked=false;document.querySelector('#mkForm .pri').click()`);
  await A.until(`return /staat uit/.test(document.getElementById('toast')?.textContent)`);
  await X.go('/scene/muzikanten');
  check(await X.until(`return /Nog niemand/.test(document.getElementById('mkList')?.textContent)`), 'switched off: gone again');
  check(await X.ev(`return (await fetch('/api/muzikanten/${annaCard}/opname')).status`) === 404, 'switched off: the own recording is not played either');
  // Kaart verwijderen (K14): the app's own dialog names what goes and that the own recordings stay;
  // cancelling keeps everything; confirming removes only the card.
  await A.go('/ik/muzikantkaart');
  await A.until(`return !!document.getElementById('mkDelete')`);
  await A.ev(`window.confirm=()=>{throw new Error('native confirm')};document.getElementById('mkDelete').click()`);
  check(await A.until(`const t=document.querySelector('dialog.dlg[open]')?.textContent||'';return /Kaart verwijderen\\?/.test(t)&&/eigen opname blijft/.test(t)&&/Mijn opnames/.test(t)&&/laten zien/.test(t)&&/niet ongedaan/.test(t)`), 'Kaart verwijderen asks in the app dialog: what goes, the own recording stays, or switch it off');
  if (SHOTS) for (const w of [390, 1440]) { await A.size(w, w === 390 ? 844 : 1000); await sleep(150); await A.shot(`${SHOTS}/muzikantkaart-delete-${w}.png`) }
  await A.size(1280, 900);
  await A.ev(`document.querySelector('dialog.dlg[open] button[type=button]').click()`);
  check(await A.until(`const d=await (await fetch('/api/me/muzikantkaart')).json();return !document.querySelector('dialog.dlg[open]')&&d.card.id===${annaCard}`), 'Annuleren keeps the card');
  await A.ev(`document.getElementById('mkDelete').click()`);
  await A.until(`return !!document.querySelector('dialog.dlg[open] .pri')`);
  await A.ev(`document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await A.until(`const d=await (await fetch('/api/me/muzikantkaart')).json();return !d.card.id&&d.own.recordings.length===1&&d.own.recordings[0].id===${own}&&!!document.querySelector('#mkSample option[value="o:${own}"]')&&!document.getElementById('mkDelete')`), 'Kaart verwijderen removes the card; the own recording stays available to the new card');
  check(await A.ev(`return (await fetch('/api/me/opnames/${own}/audio')).status`) === 200, 'the kept recording still plays for its owner');
  check(await X.ev(`return (await fetch('/api/muzikanten/${annaCard}/opname')).status`) === 404, 'nobody else hears it once the card is gone');
  // Deleting one own recording also asks in the app dialog.
  await A.go('/ik/opnames');
  check(await A.until(`return !!document.querySelector('#ownRecs [data-upload="true"] ak-preview')`), 'the recording stays in Mijn opnames after deleting the card');
  await A.ev(`document.querySelector('#ownRecs [data-upload="true"] [data-drop-rec="${own}"]').click()`);
  check(await A.until(`const t=document.querySelector('dialog.dlg[open]')?.textContent||'';return /Oefenen thuis verwijderen\\?/.test(t)&&/niet ongedaan/.test(t)`), 'deleting an own recording asks in the app dialog');
  await A.ev(`document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await A.until(`const d=await (await fetch('/api/me/opnames')).json();return d.recordings.length===0&&!!document.getElementById('ownNone')`), 'confirmed: the recording is gone');
  finish();
} catch (e) { finish(e) }
