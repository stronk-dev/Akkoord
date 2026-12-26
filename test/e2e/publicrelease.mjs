// Browser test of a public release (DESIGN §7.0.5, P4): a lid releases an
// eigen werk take for everyone from the take's menu (Iedereen and
// Downloaden only once Eigen werk is ticked; with the public band page off
// the form warns and switches it on in place); the app shows the public link
// and the embed code. A visitor without an account finds it on the public
// band page, plays it, downloads it, follows the RSS feed (an enclosure that
// plays) and sees the player framed on another page. Never song text,
// chords or member names. The visitor reports it through /melden (no
// script: a timed form, a reference code); the admin hides it in Beheer →
// Meldingen with a reason; the code page shows the decision and the
// release is gone. Screenshots at 1440 and 390.
// Volgen per e-mail: no form on the release page while the server has no
// mail; once the admin switches it on, a listener follows from the release
// page and gets the confirm mail.
// usage: node test/e2e/publicrelease.mjs <baseURL> <invite (new band)> <akkoord binary> <db> <second invite> <mail dir>
import { clip, releaseClip } from './video-standalone.mjs';
import { execFileSync } from 'node:child_process';
import { page as newPage, sleep, check, finish, browserSend } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [BASE, INV, BIN, DB, OTHER, MAILDIR] = process.argv.slice(2);
const DAY = '2026-12-05';
const LYRIC = 'Zing de geheime regel van de nacht';
const CHORDS = 'Cmaj7/G    F#m7b5    Bbsus4';
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;
const fits = `return document.documentElement.scrollWidth<=innerWidth+1`;
const toast = `return document.getElementById('toast')?.textContent||''`;
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql1 = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
// Fetch as a visitor from the test itself: keep the browser's sessions out of public route checks.
const get = (path, headers = {}) => fetch(new URL(path, BASE), { headers, redirect: 'manual' });

// A server page (no app): navigate and wait for the document only.
async function plain(p, path) {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: path.startsWith('http') || path.startsWith('about:') ? path : BASE + path });
  await sleep(300);
  await p.until(`return document.readyState === 'complete'`);
}

async function shot(P, name) {
  if (!SHOTS) return;
  for (const w of [1440, 390]) {
    await P.send('Page.bringToFront');
    await P.size(w, w === 390 ? 844 : 1000);
    await sleep(250);
    check(await P.ev(fits), `${name} fits at ${w}`);
    await P.shot(`${SHOTS}/publicrelease-${name}-${w}.png`);
  }
  await P.size(1280, 900);
}

try {
  const A = await newPage(BASE), V = await newPage(BASE);
  await A.join(INV, 'Anna');
  for (const P of [A, V]) await P.size(1280, 900);

  // Established publisher. The probation guard is covered in publicsecret_test.go.
  sql1("UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Anna')");
  // ----- the take: a song with lyrics and chords, one published chapter -----
  await A.go('/opnames');
  const song = await A.ev(req('POST', '/api/songs', { body: `Title: Lantaarn\nLink: https://lantaarn.bandcamp.com/track/weg · demo\n\n[Couplet]\n${CHORDS}\n${LYRIC}\n` }));
  const src = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    return r`);
  const done = await A.until(`const r=await (await fetch('/api/recordings/${src.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const saved = await A.ev(req('PUT', `/api/recordings/${src.id}`, { name: 'Repetitie', day: DAY, part: 'avond', state: 'draft', duration: done?.duration ?? 12, rev: done?.rev ?? 0, chapters: [{ start: 1, end: 9, title: 'Lantaarn', song: song.j.id }], skips: [] }));
  check((await A.ev(req('POST', `/api/recordings/${src.id}/publish`, { rev: saved.j?.rev ?? 0 }))).status === 200, 'the take is published');
  const take = await A.until(`const l=await (await fetch('/api/recordings')).json();return l.find(r=>r.take&&r.state!=='uploading')`, 30000);
  check(take?.id > 0, 'the take exists', take);

  // The band's public page shows its bio and takes, but is still off.
  const pageOff = await A.ev(req('PUT', '/api/band/page', { public: { on: false, bio: true, takes: true } }));
  check(pageOff.status === 200 && !pageOff.j?.public?.on, 'the public band page is off', pageOff);

  // ----- Uitbrengen… for everyone -----
  await A.go(`/opnames/${take.id}`);
  const proposal=(await A.ev(req('GET','/api/band/releases/public-page'))).j;
  check(proposal?.url?.startsWith('/p/')&&!proposal.on,'the first public release has a proposed band page address');
  const offer=await A.until(`return !!document.querySelector('[data-release-take]:not([disabled])')?.offsetWidth`,4500);
  check(offer,'there is a direct Uitbrengen action on the take');
  if(!offer)throw Error('Missing take release action');
  await A.click('[data-release-take]');
  await A.until(`return document.getElementById('relDlg')?.open`);
  check(await A.ev(`return document.querySelector('#relDlg [name=aud][value=public]').disabled&&document.querySelector('#relDlg [name=down]').disabled`),'public and download wait for own work');
  await A.click('#relDlg [name=own]');
  await A.click('#relDlg [name=aud][value=public]');
  check(await A.until(`return document.querySelector('#relPublicWarn')?.innerText.includes('${proposal?.url}')&&document.querySelector('#relSave').disabled`),'the public address is shown before consent');
  await A.ev(`document.getElementById('relMore').open=true;const f=document.querySelector('#relDlg form');f.down.click();f.title.value='Lantaarn';f.note.value='Opgenomen in de oefenruimte, december.'`);
  check(!(await A.ev(req('GET','/api/band/page'))).j.page.public.on,'selecting public alone cannot publish the band page');
  // A cover image: a picture made in the page, as if picked.
  await A.ev(`const c=document.createElement('canvas');c.width=600;c.height=400;const g=c.getContext('2d');g.fillStyle='#d9480f';g.fillRect(0,0,600,400);g.fillStyle='#fff';g.fillRect(250,150,100,100);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'hoes.png',{type:'image/png'}));
    const i=document.querySelector('#relDlg [name=file]');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`return document.querySelector('#relDlg [name=cover][value=image]').checked&&document.getElementById('relFileName').textContent==='hoes.png'`), 'picking a file selects Eigen afbeelding and names it');
  check(await A.ev(`return document.querySelector('#relDlg [name=links]')?.value==='https://lantaarn.bandcamp.com/track/weg'`), 'prefilled only the song URL');
  await A.click('#relSave');
  check(await A.ev(`return document.querySelector('#relDlg')?.open&&!document.querySelector('#relDlg [name=rights]').checked`), 'everyone on the recording must agree');
  await A.click('#relDlg [name=rights]');
  await A.click('#relSave');
  check(await A.until(`return !!document.querySelector('#relDone [data-done-share]')?.offsetWidth`,10000),'a public release finishes on the confirmation card',await A.ev(toast));
  check(await A.ev(`const d=document.querySelector('#relDone[open]');return d?.innerText.includes('Nog niemand volgt jullie')&&!/[0-9]+ mensen/.test(d.innerText)`),'a band nobody follows yet is told to share the link, not given a count');
  const pageOn=await A.ev(req('GET','/api/band/page'));
  const slug=pageOn.j?.page?.public?.slug;
  check(pageOn.j?.page?.public?.on&&pageOn.j.page.public.bio&&pageOn.j.page.public.takes&&proposal.url==='/p/'+slug,'consent activates the announced page with its existing choices');
  await A.click('#relDone [data-done-share]');
  const rel = (await A.ev(req('GET', '/api/band/releases'))).j?.releases?.[0];
  const pub = `/p/${slug}/r/${rel?.id}`;
  check(rel?.audience === 'public' && rel.allow_download && rel.public_url === pub, 'stored: public, download, its public address', rel);

  check(await A.until(`return document.querySelector('#relShare[open] [data-copy]')?.dataset.copy===location.origin+${JSON.stringify(pub)}&&!!document.querySelector('#relQR svg')`),'public release opens Delen with the public URL and QR code');
  check(await A.until(`const d=document.querySelector('#relSecret');return d?.querySelector('[name=days]')?.value==='14'&&d.querySelector('[name=plays]')?.value==='20'`),
    'a private preview starts with fourteen days and twenty plays');
  check(await A.ev(`const d=document.querySelector('#relShare');return d.querySelector('[data-share-card]')?.innerText.includes('Lantaarn')&&
    d.querySelectorAll('[data-copy]:not(details *)').length===1&&!d.querySelector('input[readonly]')`),'one link beneath the preview');
  check(await A.ev(`const d=document.querySelector('#relShare');return !d.querySelector('#relQR').open&&!d.querySelector('#relEmbed').open&&
    !d.querySelector('#relSecret details').open&&!d.querySelector('#relSecret [name=plays]').checkVisibility()`),'advanced choices start folded');
  await shot(A, 'delen');
  await A.click('#relSecret summary');
  check(await A.ev(`const n=document.querySelector('#relSecret [name=plays]');n.value='3';n.dispatchEvent(new Event('input'));
    return n.checkVisibility()&&document.querySelector('#relSecret [data-secret-create]').innerText.includes('3 keer')`),'opening the limits lets the publisher change the play count');
  await A.click('#relSecret [data-secret-create]');
  const privateURL=await A.until(`return document.querySelector('#relSecret [data-issued] input')?.value`);
  check(privateURL?.startsWith(BASE+'/geheim/'),'the owner gets a private link');
  await A.click('#relSecret [data-secret-copy]');
  await plain(V,privateURL);
  check(await V.ev(`return document.querySelector('audio')?.preload==='none'&&document.querySelector('h1')?.textContent==='Lantaarn'&&!document.querySelector('script,iframe,[download]')&&!/geheime regel|Cmaj7|Anna|Repetitie/.test(document.body.textContent)`),
    'a private visitor gets only the player and title');
  check(await V.ev(`const a=document.querySelector('audio');a.muted=true;await a.play();return !a.paused`),'the visitor plays without an account');
  const previewAudio=await V.ev(`return document.querySelector('audio').src`);
  await shot(V,'priveluisteren');
  await V.click('a[href^="/melden"]');
  check(await V.until(`return document.querySelector('#noticeItem')?.textContent.includes('Geheime link')&&!document.querySelector('#noticeForm input[name=u]')?.value.includes(${JSON.stringify(privateURL.split('/').pop())})`),
    'reporting references only the separate notice handle');
  await A.send('Page.bringToFront');
  await A.click('#relShare .dlga button');
  await A.go('/scene/luisteren');
  const share = `[data-listen=eigen] [data-release="${rel.id}"] [data-ls-share]`;
  check(await A.until(`return !!document.querySelector('${share}')?.checkVisibility()`),'the owner can share without opening the row menu');
  await A.click(share);
  check(await A.until(`return document.querySelector('#relShare[open] textarea')?.value.includes('/embed')`),'Van jou uses the same sheet');
  check(await A.until(`return !!document.querySelector('#relSecret [data-revoke]')&&!document.querySelector('#relSecret [data-issued] input')`),'the share sheet remembers the link without its secret');
  await A.click('#relSecret [data-revoke]');
  await A.click('#relSecret [data-revoke]');
  check(await A.until(`return /ingetrokken/.test(document.querySelector('#relSecret [role=status]')?.textContent)`),'owner can revoke the preview');
  check((await get(previewAudio,{Range:'bytes=1-20'})).status===404&&(await get(privateURL)).status===410,'revocation stops even an existing stream');
  await A.click('#relShare .dlga button');

  // The app's release page: the public link and, for a lid, the embed code.
  await A.go(`/scene/bands/1/r/${rel.id}`);
  await A.until(`return !!document.querySelector('#relPage [data-rel-share]')`);
  await A.click('#relPage [data-rel-share]');
  check(await A.until(`return !document.querySelector('#relPublic')&&document.querySelector('#relShare [data-copy]')?.dataset.copy===location.origin+${JSON.stringify(pub)}&&/\\/embed/.test(document.querySelector('#relEmbed textarea')?.value)`, 8000),
    'the app shows the public page and the embed code');

  // ----- a visitor without an account -----
  await plain(V, `/p/${slug}`);
  check(await V.until(`return !!document.querySelector('#uitgaven a[href=${JSON.stringify(pub)}]')&&!!document.getElementById('feedLink')&&!!document.getElementById('melden')&&!!document.querySelector('#uitgaven audio[controls]')&&document.querySelector('#uitgaven h2')?.innerText==='Luisteren'`),
    'visitor: the band page lists the release, the feed and Melden');
  await V.ev(`document.querySelector('#uitgaven a[href=${JSON.stringify(pub)}]').click()`);
  await sleep(300);
  await V.until(`return location.pathname===${JSON.stringify(pub)}&&document.readyState==='complete'`);
  check(await V.ev(`return document.getElementById('title')?.textContent==='Lantaarn'&&/december/.test(document.getElementById('note')?.textContent)&&!!document.getElementById('player')`),
    'visitor: title, note and player');
  check(await V.ev(`const m=p=>document.querySelector('meta[property="og:'+p+'"]')?.content;return m('title')==='Lantaarn · Openband'&&/^(Demo|Live|Studio|Single) · [0-9]+:[0-9]{2} · Luister op Akkoord$/.test(m('description'))`),'link previews carry title and band, kind, length and where to listen as og:title and og:description',await V.ev(`return ['title','description'].map(p=>document.querySelector('meta[property="og:'+p+'"]')?.content)`));
  check(await V.ev(`return document.querySelector('meta[property="og:image"]')?.content.includes('/og.jpg')&&document.querySelector('meta[name="twitter:card"]')?.content==='summary_large_image'&&!!document.querySelector('a[href="https://lantaarn.bandcamp.com/track/weg"]')&&!document.querySelector('iframe')`), 'link previews use the uploaded cover, Ook op is a plain link');
  const pageText = await V.ev(`return document.documentElement.outerHTML`);
  check(!/geheime regel|Cmaj7|F#m7b5|Bbsus4|Anna|Repetitie/i.test(pageText) && !/<script src|<textarea/i.test(pageText), 'no song text, chords, member names, session, remote script or embed form on the page');
  check(await V.until(`const a=document.getElementById('player');if(a.preload!=='metadata'){a.preload='metadata';a.load()}return a.readyState>=1&&a.duration>5`, 10000), 'visitor: the player loads the take');
  const img=await V.ev(`return document.querySelector('meta[property="og:image"]').content`);
  check((await get(img)).headers.get('Content-Type')==='image/jpeg'&&await V.ev(`const i=new Image();i.src=${JSON.stringify(img)};await i.decode();return i.naturalWidth===1200&&i.naturalHeight===630`),'social preview is a 1200 by 630 JPEG');
  check(await V.ev(`return !!document.querySelector('#listen svg path[d]')&&document.querySelector('#followAcct')?.innerText.includes('Heb je al een account? Log in')&&!!document.querySelector('#feed')&&!!document.querySelector('#ask[href$="#vraag"]')`),'a guest can listen, sign in to follow, subscribe or ask the band');
  await V.click('#listen button');
  check(await V.until(`return player.currentTime>0 && Number(document.querySelector('#listen input')?.value)>0`),'the public waveform advances with playback');
  await V.click('#listen button');
  // E83: one real listen, once per browser. A moment and a seek to the end
  // are no listen; the whole (short) release is one; the browser remembers
  // it sent one and a second listen sends nothing.
  const listens = () => Number(sql1(`SELECT coalesce(sum(people),0) FROM release_listens WHERE release_id=${rel.id}`));
  check(listens() === 0, 'a moment of playback and the file requests count nothing', listens());
  await V.ev(`window.__listens=[];const f=window.fetch;window.fetch=(u,o)=>{if(String(u).endsWith('/listen'))__listens.push(String(u));return f(u,o)};player.currentTime=Math.max(0,player.duration-.4);await player.play();return 1`);
  await V.until(`return player.ended||player.paused`, 8000);
  await sleep(500);
  check(listens() === 0 && await V.ev(`return __listens.length===0`), 'a seek to the end is no listen', listens());
  await V.ev(`player.currentTime=0;return 1`);
  // The server remembers a signed-out address per clock hour (numbers.go listenMemo): note the hour of each
  // signed-out listen, so a run across the turn of the hour expects the second one to count.
  const hourNow = () => Math.floor(Date.now() / 3600e3);
  const firstHour = [hourNow()];
  await V.click('#listen button');
  check(await V.until(`return localStorage.getItem('ak-listened:${pub}')==='1'`, 15000) && (firstHour.push(hourNow()), listens() === 1) && await V.ev(`return __listens.length===1&&__listens[0]===${JSON.stringify(pub + '/listen')}`), 'listening through the release on the public page counts one person', [listens(), await V.ev(`return __listens`)]);
  await V.until(`return player.ended||player.paused`, 8000);
  await plain(V, pub);
  await V.ev(`window.__listens=[];const f=window.fetch;window.fetch=(u,o)=>{if(String(u).endsWith('/listen'))__listens.push(String(u));return f(u,o)};player.currentTime=0;await player.play();return 1`);
  await V.until(`return player.ended||player.paused&&player.currentTime>3`, 10000);
  await sleep(500);
  check(listens() === 1 && await V.ev(`return __listens.length===0`), 'the same browser listening again sends nothing and counts nothing', listens());
  const B=await newPage(BASE);await B.join(OTHER,'Nova');
  sql1("UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Nova')");
  await plain(B,pub);await B.click('button#follow');
  check(await B.until(`return document.querySelector('button#follow')?.getAttribute('aria-pressed')==='true'`),'a signed-in listener follows in one tap');
  // S84: signed out, the account door opens a sign-in that can be closed and
  // returns to the release; signing in there lands back on the release too.
  check((await B.ev(req('PUT', '/api/account/password', { username: 'nova.luistert', password: 'een lang wachtwoord' }))).status === 200, 'Nova has a password');
  await B.ev(req('POST', '/api/logout'));
  await plain(B, pub);
  check(await B.ev(`const a=document.querySelector('#followAcct a#follow');return !!a&&a.getAttribute('href')==='/?terug='+encodeURIComponent(${JSON.stringify(pub)})&&document.querySelectorAll('.btn.pri').length<=1`), 'signed out without mail: "Heb je al een account? Log in" is the release\'s own sign-in line, one primary button (M49)', await B.ev(`return document.querySelector('#followAcct')?.outerHTML`));
  await B.click('a#follow');
  check(await B.until(`const d=document.getElementById('loginCard');return d?.open&&!!document.getElementById('loginClose')?.offsetWidth&&!!document.getElementById('loginReturn')?.offsetWidth`, 8000), 'the sign-in opens over the landing page, closable, saying a fan without an account goes back');
  if (SHOTS) for (const dark of [false, true]) {
    await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    for (const w of [1440, 390]) { await B.size(w, w === 390 ? 844 : 1000); await sleep(300); check(await B.ev(fits), `signin ${dark ? 'dark' : 'light'} fits at ${w}`); await B.shot(`${SHOTS}/publicrelease-signin-${dark ? 'dark' : 'light'}-${w}.png`) }
  }
  await B.send('Emulation.setEmulatedMedia', { features: [] }); await B.size(1280, 900);
  await B.click('#loginClose');
  check(await B.until(`return location.pathname===${JSON.stringify(pub)}&&document.readyState==='complete'&&!!document.getElementById('title')`, 8000), 'Terug returns to the release');
  await B.click('a#follow');
  await B.until(`return document.getElementById('loginCard')?.open&&!!document.getElementById('loginPw')`, 8000);
  await B.ev(`document.getElementById('loginPw').open=true`);
  await B.type('#loginUser', 'nova.luistert'); await B.type('#loginPass', 'een lang wachtwoord');
  await B.ev(`document.getElementById('loginPwForm').requestSubmit()`);
  check(await B.until(`return location.pathname===${JSON.stringify(pub)}&&document.querySelector('button#follow')?.getAttribute('aria-pressed')==='true'`, 10000), 'signing in returns to the release, where Nova already follows', await B.ev(`return location.href`));
  await B.click('#listen button');
  check(await B.until(`return localStorage.getItem('ak-listened:${pub}')==='1'`, 15000) && listens() === 2, 'a signed-in musician of another band listening on the public page counts as a second person', listens());
  await B.go(rel.page);
  await B.until(`return !!document.querySelector('#relPage [data-rel-share]')`);
  await B.click('#relPage [data-rel-share]');
  check(await B.until(`return !!document.querySelector('#relShare [data-recommend]')&&!document.querySelector('#relSecret')`),'another artist can recommend without access to secret links');
  await B.click('#relShare [data-recommend]');
  check(await B.until(`return !!document.querySelector('#recDlg[open] [type=submit]')`),'recommendation is a separate choice');
  const player = await V.ev(`return document.getElementById('player').src`);
  check((await get(player, { Range: 'bytes=0-15' })).status === 206, 'and serves ranges');
  const dl = await get(await V.ev(`return document.getElementById('download').href`));
  check(dl.status === 200 && /^attachment/.test(dl.headers.get('content-disposition') ?? ''), 'visitor: Downloaden gives the file', [dl.status, dl.headers.get('content-disposition')]);
  check((await get(pub + '/audio')).status === 404, 'an unsigned audio address is a 404');
  await shot(V, 'page');

  // The press kit (E98, C29): a lid switches it on in Band → Bandpagina; Muziek (already
  // public) starts ticked (S43) and she ticks Contact; a programmer without an account opens it from the band
  // page: the release and the booking line, nothing unticked, no names, printable.
  check((await get(`/p/${slug}/perskit`)).status === 404 && !(await (await get(`/p/${slug}`)).text()).includes('/perskit'), 'press kit: off by default, no link on the band page');
  await A.size(1280, 900);
  await A.go('/band/bandpagina');
  check(await A.until(`return !!document.querySelector('#bpKitBlk #bpKitOn:not(:checked)')&&!document.querySelector('#bpKitParts')`, 10000), 'press kit: the Perskit block in Bandpagina, off, no parts yet');
  check(await A.ev(`const a=document.querySelector('#bPageTop [data-kit-jump]');return !!a&&!a.hidden&&a.offsetWidth>0&&a.getAttribute('href').endsWith('#bpKitBlk')`), 'press kit: a Perskit jump link at the top of Bandpagina');
  await A.click('#bpKitOn');
  // S43: what the band page already shows publicly (here the release) starts ticked; Podiumplan and Contact wait for a tick.
  check(await A.until(`return document.querySelectorAll('#bpKitParts [data-kit]').length===6&&document.querySelector('#bpKitParts [data-kit=tracks]').checked&&!document.querySelector('#bpKitParts [data-kit=plot]').checked&&!document.querySelector('#bpKitParts [data-kit=contact]').checked&&!!document.querySelector('#bpKitUrl a[href$="/perskit"]')`, 8000), 'press kit: switched on, six parts, the already public release ticked, Podiumplan and Contact not; the link to view and copy', await A.ev(`return [...document.querySelectorAll('#bpKitParts [data-kit]')].map(i=>i.dataset.kit+':'+i.checked).join()`));
  const kitHas = (await A.ev(req('GET', '/api/band/presskit'))).j;
  check(kitHas?.kit?.tracks === kitHas.has.tracks > 0 && kitHas.kit.bio === kitHas.has.bio && kitHas.kit.photos === kitHas.has.photos && kitHas.kit.live === kitHas.has.live > 0 && !kitHas.kit.plot && !kitHas.kit.contact, 'press kit: every part already public with content starts ticked, saved for the band', kitHas);
  for (const part of ['contact']) {
    await A.click(`#bpKitParts [data-kit=${part}]`);
    await A.until(`return document.querySelector('#bpKitParts [data-kit=${part}]')?.checked&&!document.querySelector('#bpKitParts [data-kit=${part}]').disabled`, 8000);
  }
  await A.type('#bpKitForm [name=contact_text]', 'Boekingen: bel de band, boek@lantaarn.example');
  await A.ev(`document.getElementById('bpKitForm').requestSubmit()`);
  check(await A.until(`return document.querySelector('#bpKitForm [name=contact_text]')?.value.includes('boek@lantaarn.example')&&!document.getElementById('bpKitForm').dataset.dirty`, 8000), 'press kit: the booking line is kept');
  const kitState = await A.ev(req('GET', '/api/band/presskit'));
  check(kitState.j?.kit?.on && kitState.j.kit.tracks && kitState.j.kit.contact && kitState.j.kit.bio === kitState.j.has.bio && kitState.j.kit.photos === kitState.j.has.photos && !kitState.j.kit.plot && kitState.j.kit.live === kitState.j.has.live > 0, 'press kit: only what was ticked or already public is on', kitState.j);
  if (SHOTS) for (const [w, h] of [[1440, 1000], [390, 844]]) for (const scheme of ['light', 'dark']) {
    await A.send('Page.bringToFront');
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await A.size(w, h);
    await sleep(300);
    await A.ev(`document.getElementById('bpKitBlk').scrollIntoView({block:'start'})`);
    await sleep(200);
    check(await A.ev(fits), `press kit editor fits at ${w} ${scheme}`);
    await A.shot(`${SHOTS}/perskit-editor-${w}-${scheme}.png`);
    // The last control of the block can be reached and tapped.
    check(await A.ev(`const b=document.querySelector('#bpKitForm button.pri');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.height>=32&&!!e&&b.contains(e)`), `press kit editor: Contact bewaren reachable and tappable at ${w} ${scheme}`);
  }
  await A.send('Emulation.setEmulatedMedia', { features: [] });
  await A.size(1280, 900);

  await plain(V, `/p/${slug}`);
  check(await V.until(`return !!document.querySelector('#kitLink[href$="/perskit"]')`), 'press kit: the band page links it');
  await V.click('#kitLink');
  await sleep(300);
  await V.until(`return document.readyState==='complete'&&location.pathname.endsWith('/perskit')`);
  const kit = await V.ev(`return document.body.innerText`);
  check(await V.ev(`return !!document.querySelector('#kitTracks .rel a')&&document.querySelector('#kitTracks')?.textContent.includes('Lantaarn')&&!!document.querySelector('#kitTracks audio')&&document.getElementById('kitContactText')?.textContent.includes('boek@lantaarn.example')`), 'press kit: the visitor sees the release with a player and the booking line', kit.slice(0, 400));
  check(await V.ev(`return ${!kitState.j.kit.bio}===!document.getElementById('kitBio')&&${!kitState.j.kit.photos}===!document.getElementById('kitPhotos')&&!document.getElementById('kitPlot')&&${!kitState.j.kit.live}===!document.getElementById('kitLive')`), 'press kit: unticked parts are not on the page');
  check(!kit.includes('Anna') && !kit.includes(LYRIC) && !kit.includes('Cmaj7'), 'press kit: no member names, no song text, no chords');
  check(await V.ev(`return document.querySelector('meta[property="og:title"]')?.content.startsWith('Perskit')&&performance.getEntriesByType('resource').every(e=>new URL(e.name).origin===location.origin)&&!document.querySelector('script')`), 'press kit: a link preview title, no script, nothing from elsewhere');
  if (SHOTS) for (const [w, h] of [[1440, 1000], [390, 844]]) for (const scheme of ['light', 'dark']) {
    await V.send('Page.bringToFront');
    await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await V.size(w, h);
    await sleep(250);
    await V.ev(`scrollTo(0,0)`);
    check(await V.ev(fits), `press kit fits at ${w} ${scheme}`);
    await V.shot(`${SHOTS}/perskit-page-${w}-${scheme}.png`);
    check(await V.ev(`const a=document.getElementById('kitPage');a.scrollIntoView({block:'end'});const r=a.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.height>=44&&!!e&&a.contains(e)`), `press kit: the last link (the full band page) reachable and tappable at ${w} ${scheme}`);
    await V.shot(`${SHOTS}/perskit-page-end-${w}-${scheme}.png`);
  }
  // Print: no players, no buttons, the kit's address and the links written out.
  await V.size(1000, 1300);
  await V.send('Emulation.setEmulatedMedia', { media: 'print' });
  await sleep(200);
  check(await V.ev(`const vis=e=>!!e&&getComputedStyle(e).display!=='none';return !vis(document.querySelector('#kitTracks audio'))&&!vis(document.querySelector('.foot'))&&vis(document.querySelector('.printurl'))&&getComputedStyle(document.querySelector('#kitTracks .rel a'),'::after').content.includes('/r/')`), 'press kit print: players and footer hidden, the address and the release link written out');
  if (SHOTS) {
    await V.shot(`${SHOTS}/perskit-print.png`);
    const pdf = await V.send('Page.printToPDF', { printBackground: true });
    (await import('node:fs')).writeFileSync(`${SHOTS}/perskit-print.pdf`, Buffer.from(pdf.data, 'base64'));
  }
  await V.send('Emulation.setEmulatedMedia', { media: '', features: [] });
  await V.size(1280, 900);
  // Every part ticked, with a bio, a group photo, a logo and a stage plot: the full kit, reachable to its end.
  await A.ev(`const H={'Content-Type':'application/json','X-Akkoord':'1'};
    await fetch('/api/band',{method:'PATCH',headers:H,body:JSON.stringify({bio:'Wij spelen eigen liedjes over de nacht en de stad. Vier mensen, akoestisch en elektrisch.'})});
    const c=document.createElement('canvas');c.width=640;c.height=480;const g=c.getContext('2d');g.fillStyle='#3a6b5e';g.fillRect(0,0,640,480);g.fillStyle='#ffc071';g.beginPath();g.arc(320,240,150,0,7);g.fill();
    const jpg=await new Promise(r=>c.toBlob(r,'image/jpeg',.9));
    await fetch('/api/band/photo',{method:'PUT',headers:{'Content-Type':'image/jpeg','X-Akkoord':'1'},body:jpg});
    const l=document.createElement('canvas');l.width=l.height=256;const lg=l.getContext('2d');lg.fillStyle='#172523';lg.fillRect(0,0,256,256);lg.fillStyle='#ff744e';lg.font='bold 120px sans-serif';lg.fillText('L',90,170);
    await fetch('/api/band/logo',{method:'PUT',headers:{'Content-Type':'image/png','X-Akkoord':'1'},body:await new Promise(r=>l.toBlob(r,'image/png'))});
    await fetch('/api/planner/roles',{method:'PUT',headers:H,body:JSON.stringify({roles:['zang','gitaar']})});
    await fetch('/api/stageplot',{method:'PUT',headers:H,body:JSON.stringify({rev:0,body:{auto:true,items:[{k:'drums',x:50,y:20}],inputs:[{ch:1,src:'Zang',mic:'SM58'},{ch:2,src:'Akoestische gitaar',mic:'DI'}],note:'Twee monitoren, één voor zang.'}})});
    return 1`);
  await A.ev(req('PUT', '/api/band/presskit', { on: true, bio: true, photos: true, tracks: true, live: true, plot: true, contact: true, contact_text: 'Boekingen: bel de band, boek@lantaarn.example' }));
  await plain(V, `/p/${slug}/perskit`);
  check(await V.until(`return !!document.querySelector('#kitBio')&&!!document.querySelector('#kitPhotos img')&&!!document.querySelector('#kitPlot .stage')&&!!document.querySelector('#kitDownloads a[download]')`), 'press kit with every part: bio, photo and logo with downloads, the stage plot');
  check(!(await V.ev(`return document.getElementById('kitPlot').innerText`)).includes('Anna'), 'press kit: the stage plot names roles, not Anna');
  if (SHOTS) for (const [w, h] of [[1440, 1000], [390, 844]]) {
    await V.send('Page.bringToFront');
    await V.size(w, h);
    await sleep(300);
    await V.ev(`scrollTo(0,0)`);
    check(await V.ev(fits), `full press kit fits at ${w}`);
    await V.shot(`${SHOTS}/perskit-full-${w}.png`);
    const full = await V.send('Page.getLayoutMetrics');
    await V.size(w, Math.min(6000, Math.ceil(full.cssContentSize?.height ?? h)));
    await sleep(300);
    await V.shot(`${SHOTS}/perskit-full-long-${w}.png`);
    await V.size(w, h);
    check(await V.ev(`const a=document.getElementById('kitPage');a.scrollIntoView({block:'end'});const r=a.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.height>=44&&!!e&&a.contains(e)`), `full press kit: the last link reachable and tappable at ${w}`);
  }
  await V.size(1000, 1300);
  await V.send('Emulation.setEmulatedMedia', { media: 'print' });
  await sleep(200);
  if (SHOTS) { const pdf = await V.send('Page.printToPDF', { printBackground: false }); (await import('node:fs')).writeFileSync(`${SHOTS}/perskit-full-print.pdf`, Buffer.from(pdf.data, 'base64')) }
  await V.send('Emulation.setEmulatedMedia', { media: '', features: [] });
  await V.size(1280, 900);

  // The clip (W75, leader 24 Dec; M63 as-is, 25 Dec): a lid picks the public release in the
  // Perskit block; the kit and the public band page play it from the chosen second to the end, without song
  // text; when the release stops being public (beheer hides it, below) the clip is gone from both.
  check(!(await (await get(`/p/${slug}/perskit`)).text()).includes('id="kitClip"') && !(await (await get(`/p/${slug}`)).text()).includes('id="pubClip"'), 'clip: none until a lid picks one');
  await A.send('Page.bringToFront');
  await A.go('/band/bandpagina#bpKitBlk');
  check(await A.until(`const s=document.querySelector('#bpClipForm select[name=clip]');return !!s&&[...s.options].some(o=>o.value.startsWith('release:')&&o.textContent.includes('Lantaarn'))&&s.value===''`, 10000), 'clip: the Perskit block offers the public release, no clip yet', await A.ev(`return document.getElementById('bpClipForm')?.outerHTML.slice(0,600)`));
  await A.ev(`const s=document.querySelector('#bpClipForm select[name=clip]');s.value=[...s.options].find(o=>o.value.startsWith('release:')).value;s.dispatchEvent(new Event('input',{bubbles:true}))`);
  await A.ev(`const i=document.querySelector('#bpClipForm [name=start]');i.value='';i.focus()`);
  await A.type('#bpClipForm [name=start]', '0:02');
  await A.ev(`document.getElementById('bpClipForm').requestSubmit()`);
  check(await A.until(`return document.querySelector('#bpClipForm select')?.value.startsWith('release:')&&document.querySelector('#bpClipForm [name=start]').value==='0:02'&&!document.getElementById('bpClipForm').dataset.dirty`, 8000), 'clip: picked and kept in the editor', await A.ev(toast));
  const clipKit = (await A.ev(req('GET', '/api/band/presskit'))).j;
  check(clipKit?.kit?.clip_kind === 'release' && clipKit.kit.clip_start === 2 && clipKit.clip_ok === true, 'clip: saved for the band, from 0:02', clipKit?.kit);
  if (SHOTS) for (const [w, h] of [[1440, 1000], [390, 844]]) for (const scheme of ['light', 'dark']) {
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await A.size(w, h);
    await sleep(300);
    await A.ev(`document.getElementById('bpClipForm').scrollIntoView({block:'center'})`);
    await sleep(200);
    check(await A.ev(fits), `clip editor fits at ${w} ${scheme}`);
    await A.shot(`${SHOTS}/perskit-clip-editor-${w}-${scheme}.png`);
    check(await A.ev(`const b=document.querySelector('#bpClipForm button.pri');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.height>=32&&!!e&&b.contains(e)`), `clip editor: Clip bewaren reachable and tappable at ${w} ${scheme}`);
  }
  await A.send('Emulation.setEmulatedMedia', { features: [] });
  await A.size(1280, 900);
  const clipPlays = `const a=document.querySelector(SEL+' audio');if(!a)return 'no player';if(!/\\/audio\\?/.test(a.src)||!/#t=2$/.test(a.src))return a.src;a.preload='metadata';a.load();
    for(let i=0;i<60&&a.readyState<1;i++)await new Promise(r=>setTimeout(r,100));return a.readyState>=1&&Math.abs(a.currentTime-2)<0.5?'ok':'state '+a.readyState+' at '+a.currentTime`;
  await plain(V, `/p/${slug}/perskit`);
  const kitClip = await V.ev(clipPlays.replace('SEL', `'#kitClip'`));
  check(kitClip === 'ok' && await V.ev(`return document.getElementById('kitClip').textContent.includes('Lantaarn')&&document.getElementById('kitClip').textContent.includes('0:02')`), 'clip: the kit plays the release from 0:02 through its signed route', kitClip);
  check(!(await V.ev(`return document.body.innerText`)).includes(LYRIC), 'clip: no song text in the kit');
  if (SHOTS) for (const [w, h] of [[1440, 1000], [390, 844]]) for (const scheme of ['light', 'dark']) {
    await V.send('Page.bringToFront');
    await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await V.size(w, h);
    await sleep(250);
    await V.ev(`document.getElementById('kitClip').scrollIntoView({block:'center'})`);
    check(await V.ev(fits), `kit with clip fits at ${w} ${scheme}`);
    await V.shot(`${SHOTS}/perskit-clip-page-${w}-${scheme}.png`);
  }
  await V.send('Emulation.setEmulatedMedia', { media: 'print' });
  check(await V.ev(`const vis=e=>!!e&&getComputedStyle(e).display!=='none';return vis(document.getElementById('kitClip'))&&!vis(document.querySelector('#kitClip audio'))&&getComputedStyle(document.querySelector('#kitClip a'),'::after').content.includes('/r/')`), 'clip print: the title and the release link written out, no player');
  await V.send('Emulation.setEmulatedMedia', { media: '', features: [] });
  await V.size(1280, 900);
  await plain(V, `/p/${slug}`);
  const pageClip = await V.ev(clipPlays.replace('SEL', `'#pubClip'`));
  check(pageClip === 'ok', 'clip: the public band page plays it too', pageClip);
  if (SHOTS) for (const [w, h] of [[1440, 1000], [390, 844]]) for (const scheme of ['light', 'dark']) {
    await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await V.size(w, h);
    await sleep(250);
    await V.ev(`scrollTo(0,0)`);
    check(await V.ev(fits), `band page with clip fits at ${w} ${scheme}`);
    await V.shot(`${SHOTS}/perskit-clip-bandpage-${w}-${scheme}.png`);
  }
  await V.send('Emulation.setEmulatedMedia', { media: '', features: [] });
  await V.size(1280, 900);

  // The feed: an item with an enclosure that plays.
  const feed = await (await get(`/p/${slug}/feed.rss`)).text();
  const enc = /<enclosure url="([^"]+)"/.exec(feed)?.[1]?.replaceAll('&amp;', '&');
  check(/<title>Lantaarn<\/title>/.test(feed) && enc && !/geheime regel|Cmaj7/.test(feed), 'the feed lists it with an enclosure, no song text', feed.slice(0, 400));
  check((await get(enc ?? '/', { Range: 'bytes=0-15' })).status === 206, 'the enclosure plays');

  // The embed, framed by another page.
  await plain(V, 'about:blank');
  await V.ev(`const f=document.createElement('iframe');f.src=${JSON.stringify(BASE + pub + '/embed')};f.width=560;f.height=152;document.body.append(f)`);
  await sleep(1200);
  const tree = await V.send('Page.getFrameTree');
  const targets = (await browserSend('Target.getTargets')).targetInfos ?? [];
  const child = tree.frameTree.childFrames?.[0]?.frame?.url || targets.find(t => t.type === 'iframe' && t.url.includes('/embed'))?.url || '';
  check(child.endsWith(pub + '/embed'), 'another page frames the player', child);
  await plain(V, pub + '/embed');
  check(await V.ev(`return document.getElementById('title')?.textContent==='Lantaarn'&&!!document.getElementById('player')`), 'the embed: title and player');
  // E83: the embed has the same listen report; this browser already counted
  // on the page, so it sends nothing. Without that memory it reports one,
  // which the server takes once per address per hour.
  await V.ev(`window.__listens=[];const f=window.fetch;window.fetch=(u,o)=>{if(String(u).endsWith('/listen'))__listens.push(String(u));return f(u,o).then(r=>{__listens.push(r.status);return r})};player.currentTime=0;await player.play();return 1`);
  await V.until(`return player.ended||player.paused&&player.currentTime>3`, 10000);
  await sleep(400);
  check(await V.ev(`return __listens.length===0`) && listens() === 2, 'the embed in a browser that already listened sends nothing', await V.ev(`return __listens`));
  await V.ev(`localStorage.removeItem('ak-listened:${pub}');location.reload();return 1`);
  await sleep(400);
  await V.until(`return document.readyState==='complete'&&!!document.getElementById('player')`);
  const embedHour = [hourNow()];
  await V.ev(`window.__listens=[];const f=window.fetch;window.fetch=(u,o)=>{if(String(u).endsWith('/listen'))__listens.push(String(u));return f(u,o).then(r=>{__listens.push(r.status);return r})};player.currentTime=0;await player.play();return 1`);
  const embedSent = await V.until(`return __listens.length===2`, 15000);
  embedHour.push(hourNow());
  // Same hour on both sides: 2; the hour turned between them: 3; unsure (a listen straddled the turn): either.
  const sure = firstHour[0] === firstHour[1] && embedHour[0] === embedHour[1];
  const want = sure ? [firstHour[0] === embedHour[0] ? 2 : 3] : [2, 3];
  if (want[0] === 3 || want.length > 1) console.log('note: the hour turned during the run; the embed\'s listen counts again ' + JSON.stringify({ firstHour, embedHour }));
  check(embedSent && await V.until(`return __listens.length===2&&__listens[0]===${JSON.stringify(pub + '/listen')}&&__listens[1]===204&&localStorage.getItem('ak-listened:${pub}')==='1'`, 15000) && want.includes(listens()),
    'the embed reports a listen; the same address within the hour is not counted twice', [await V.ev(`return __listens`), listens()]);
  if (SHOTS) { await V.size(560, 152); await sleep(200); await V.shot(`${SHOTS}/publicrelease-embed.png`); await V.size(1280, 900) }

  await A.send('Page.bringToFront');
  await A.go(`/scene/bands/1/r/${rel.id}`);
  check(await A.until(`const s=document.querySelector('#relPage [data-release-status]');const n=String(${listens()});return s?.dataset.listened===n&&${JSON.stringify(want)}.includes(+n)&&s.textContent.includes(n+' mensen luisterden 30 s of langer')`, 8000), "the lid's release page counts the visitor and the signed-in musician: 2 people (3 when the hour turned)", await A.ev(`return document.querySelector('#relPage [data-release-status]')?.textContent`));

  // ----- Melden without an account -----
  await plain(V, pub);
  await V.ev(`document.getElementById('melden').click()`);
  await sleep(300);
  await V.until(`return location.pathname==='/melden'&&document.readyState==='complete'`);
  check(await V.ev(`return document.getElementById('noticeItem')?.textContent.includes('Lantaarn')`), 'Melden: the form names the release');
  check(await V.ev(`const f=document.getElementById('noticeForm');return !f.name.required&&!f.contact.required&&/geen antwoord/.test(document.getElementById('noticeAnon')?.textContent)`),
    'Melden: name and contact optional, and an anonymous notice gets no answer');
  await shot(V, 'form');
  await V.ev(`const f=document.getElementById('noticeForm');f.querySelector('[name=category][value=auteursrecht]').checked=true;
    f.explanation.value='Dit is mijn nummer, niet van deze band.';f.work.value='Lantaarn, van een fictieve maker';
    f.querySelector('[name=role][value=rechthebbende]').checked=true;f.name.value='Mila Voorbeeld';f.contact.value='mila@example.org';f.good_faith.checked=true`);
  await V.ev(`document.getElementById('noticeSend').click()`); // within seconds of opening the form
  await sleep(500);
  await V.until(`return document.readyState==='complete'&&!!document.getElementById('noticeError')`);
  check(await V.ev(`return /snel/.test(document.getElementById('noticeError')?.textContent)&&document.getElementById('noticeForm').contact.value==='mila@example.org'`),
    'Melden: a form sent within seconds is refused, keeping what was typed');
  await sleep(5500);
  await V.ev(`document.getElementById('noticeSend').click()`);
  await sleep(500);
  const code = await V.until(`return /^\\/melden\\/[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(location.pathname)&&document.getElementById('noticeState')?.textContent==='Ontvangen'&&document.getElementById('noticeCode').textContent`, 8000);
  check(!!code, 'Melden: sent, with a reference code', await V.ev(`return location.pathname+' '+(document.getElementById('noticeError')?.textContent||'')`));
  await shot(V, 'received');

  // ----- Beheer → Meldingen: the admin hides it -----
  cli('grant', '-account', sql1(`SELECT account_id FROM members WHERE display_name = 'Anna'`));
  // ----- Volgen per e-mail on the release page -----
  check(!(await (await get(pub)).text()).includes('id="volgForm"'), 'no Volg per e-mail on the release page while the server has no mail');
  let relay = (await A.ev(req('GET', '/api/admin/mail'))).j;
  await A.ev(req('PUT', '/api/admin/mail', { rev: relay?.rev ?? 0, host: 'smtp.voorbeeld.nl', port: 587, mode: 'starttls', user: 'akkoord', password: 'e2e-geheim', from: 'akkoord@voorbeeld.nl', from_name: 'Akkoord' }));
  check((await A.ev(req('POST', '/api/admin/mail/test', { to: 'beheer@voorbeeld.nl' }))).j?.ok, 'a mail relay with a passed test mail');
  relay = (await A.ev(req('GET', '/api/admin/mail'))).j;
  check((await A.ev(req('PUT', '/api/admin/mail', { rev: relay?.rev, fans: true }))).j?.fans === true, 'the admin switches Volgen per e-mail on');
  await plain(V, pub);
  check(await V.until(`const f=document.getElementById('volgForm');return !!f&&f.getAttribute('action')===${JSON.stringify(`/p/${slug}/volgen?r=${rel?.id}`)}`), 'the release page offers Volg per e-mail');
  check(await V.ev(`const m=document.getElementById('volgForm'),a=document.querySelector('#followAcct a#follow');return !!m&&!!a&&!!(m.compareDocumentPosition(a)&Node.DOCUMENT_POSITION_FOLLOWING)&&!document.querySelector('#download.pri')&&document.querySelectorAll('.btn.pri').length===0`), 'signed out with mail: the mail form comes first, "Heb je al een account? Log in" second; Downloaden steps back (M49, R2-1)');
  await shot(V, 'follow-release');
  await V.ev(`document.getElementById('volgAddr').value='luisteraar@voorbeeld.nl';document.getElementById('volgForm').requestSubmit()`);
  check(await V.until(`return location.pathname===${JSON.stringify(pub)}&&!!document.getElementById('volgSent')`, 30000), 'sent from the release page: back on the release, asked to confirm from the mail');
  let confirmMail = '';
  for (const end = Date.now() + 15000; !confirmMail && Date.now() < end; await sleep(250)) {
    try { for (const n of (await import('node:fs')).readdirSync(MAILDIR)) { const t = (await import('node:fs')).readFileSync(MAILDIR + '/' + n, 'utf8'); if (/luisteraar@voorbeeld\.nl/.test(t) && /\/m\/volg\//.test(t)) confirmMail = t } } catch { }
  }
  check(!!confirmMail && /Openband|Lantaarn|volgen/i.test(confirmMail), 'the listener gets a confirm mail');
  // The host can list public releases together. A visitor uses either the
  // signed player or the feed, then both lose the item after moderation.
  check((await get('/luisteren')).status === 404 && (await get('/luisteren/feed.rss')).status === 404, 'public discovery starts off');
  const openDiscovery = async () => {
    await A.go('/beheer?tab=publiek&view=luisteren');
    check(await A.until(`return !!document.querySelector('#admDiscover [name=discover]')`), 'Beheer → Publiek → Luisteren');
  };
  await openDiscovery();
  await A.click('#admDiscover [name=discover]');
  check(await A.until(`return document.querySelector('#admDiscover a[href="/luisteren"]')?.offsetWidth>0 && !document.querySelector('#admDiscover [name=discover]').disabled`), 'operator can open the public list');
  await A.go('/scene/luisteren');
  check(await A.until(`return document.querySelector('[data-listen=nieuw] [data-discover]')?.offsetWidth>0`), 'Nieuw links to the public list');
  await plain(V, '/luisteren');
  const listed = await V.ev(`const a=document.querySelector('article h2 a[href=${JSON.stringify(pub)}]');return {title:a?.textContent,audio:a?.closest('article').querySelector('audio')?.src,html:document.documentElement.outerHTML}`);
  check(listed.title==='Lantaarn' && !listed.html.includes(LYRIC) && !listed.html.includes('Cmaj7') && !listed.html.includes('<script'), 'public discovery shows the release without lyrics or application scripts');
  check((await get(listed.audio ?? '/', { Range: 'bytes=0-15' })).status === 206, 'public list signs the player');
  const publicFeed = await (await get('/luisteren/feed.rss')).text();
  check(publicFeed.includes('Lantaarn') && publicFeed.includes('<enclosure') && !publicFeed.includes(LYRIC), 'the public RSS feed carries the release');
  for(const w of [1440,390]) {
    await V.size(w,w===390?844:960);
    await sleep(120);
    check(await V.ev(fits) && await V.ev(`return [...document.querySelectorAll('form button,form input,form select,article a,article audio')].every(e=>e.offsetHeight>=44 && e.getBoundingClientRect().right<=innerWidth+1)`),'public controls and player fit at '+w);
    if(SHOTS) await V.shot(`${SHOTS}/publicrelease-listen-${w}.png`);
  }
  await V.ev(`document.querySelector('[name=genre]').value='Geen resultaten';document.querySelector('form button').click()`);
  check(await V.until(`return location.search.includes('genre=') && document.body.textContent.includes('Geen releases met deze filters')`), 'a visitor filters without JavaScript');
  await V.size(1280,900);
  await A.go('/beheer?tab=publiek&view=covers');
  check(await A.until(`return !!document.querySelector('#admSecretCaps [name=plays]')`),'Beheer shows the private link limits');
  await A.ev(`document.querySelector('#admSecretCaps [name=plays]').value='8'`);
  await A.click('#admSecretCaps button');
  check(await A.until(`return document.querySelector('#admSecretCaps [role=status]')?.textContent.includes('opgeslagen')`),'operator saves a tighter limit');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=moderatie]')`, 10000);
  await A.ev(`document.querySelector('#admWrap [data-tab=moderatie]').click()`);
  const card = await A.until(`return document.querySelector('#admReports [data-notice="${code}"]')?.closest('[data-report-card]')?.textContent`, 8000);
  check(/Lantaarn/.test(card) && /Auteursrecht/.test(card) && /mila@example\.org/.test(card) && /rechthebbende/.test(card), 'beheer: the notice with its code, category and contact', card);
  await A.type('#admReports [data-why]', 'Geen eigen werk van de band');
  await A.ev(`document.querySelector('#admReports [data-act=hide]').click()`);
  check(await A.until(`return !document.querySelector('#admReports [data-notice="${code}"]')`, 8000), 'beheer: handled');
  await plain(V, `/melden/${code}`);
  check(await V.ev(`return document.getElementById('noticeState')?.textContent==='Beslist'&&/verborgen/.test(document.getElementById('noticeDecision')?.textContent)&&/Geen eigen werk/.test(document.getElementById('noticeReasons')?.textContent)`),
    'the code page shows the decision and the reason');
  await shot(V, 'decided');
  check((await get(pub)).status === 404, 'the release page is gone');
  check(!/Lantaarn/.test(await (await get(`/p/${slug}/feed.rss`)).text()), 'and out of the feed');
  // W75: the clip's source is no longer public, so the clip is gone from the kit and the band page; the editor says why.
  check(!(await (await get(`/p/${slug}/perskit`)).text()).includes('id="kitClip"') && !(await (await get(`/p/${slug}`)).text()).includes('id="pubClip"'), 'clip: gone from the kit and the band page once its release is hidden');
  await A.go('/band/bandpagina#bpKitBlk');
  check(await A.until(`return !!document.getElementById('bpClipGone')`, 10000), 'clip: the editor says the source is no longer public');
  if (SHOTS) { await A.size(390, 844); await A.ev(`document.getElementById('bpClipForm').scrollIntoView({block:'center'})`); await sleep(200); await A.shot(`${SHOTS}/perskit-clip-gone-390.png`); await A.size(1280, 900) }
  for (const p of ['/luisteren','/luisteren/feed.rss']) {
    const response = await get(p);
    check(response.status===200 && !(await response.text()).includes('Lantaarn'), 'moderation removes the release from '+p);
  }
  await openDiscovery();
  await A.click('#admDiscover [name=discover]');
  check(await A.until(`return document.querySelector('#admDiscover .admrow')?.hidden && !document.querySelector('#admDiscover [name=discover]').disabled`) && (await get('/luisteren')).status===404 && (await get('/luisteren/feed.rss')).status===404, 'switching off closes both routes');
  const mine = (await A.ev(req('GET', '/api/band/releases'))).j?.releases?.[0];
  check(mine?.hidden === true, 'the band sees it as hidden by beheer', mine);
  await A.send('Page.bringToFront');
  await A.go('/band/videos');
  const videoID=await clip(A,'#bVideos','Tegenlicht','orange');
  const film=await releaseClip(A,`#bVideos [data-video-id="${videoID}"]`,videoID,false,true);
  await plain(V,film.public_url);
  check(await V.ev(`const a=document.querySelector('#player');return !!a?.getAttribute('src')&&a.src.includes('/audio?')&&
    document.body.textContent.includes('Alleen geluid')&&!document.querySelector('video,#film')&&!document.body.innerHTML.includes('/api/media/')`),'public release without Frameworks exposes only a signed listening copy');
  const sound=await get(await V.ev(`return document.querySelector('#player').src`),{Range:'bytes=0-15'});
  const localVideo=await get(film.video);
  check(sound.status===206&&sound.headers.get('Content-Type')==='audio/mp4'&&(await sound.arrayBuffer()).byteLength===16&&localVideo.status===401,'anonymous audio works and the local video remains private');
  await shot(V,'video-sound');
  await A.go(film.page);
  await A.until(`return !!document.querySelector('#relPage [data-rel-share]')`);
  await A.size(390,844);await A.click('#relPage [data-rel-share]');
  check(await A.until(`return !!document.querySelector('#relShare [data-share-card]')&&!!document.querySelector('#relSecret [data-secret-create]')`),'a video release offers a secret listening link');
  await A.click('#relSecret [data-secret-create]');
  const filmSecret=await A.until(`return document.querySelector('#relSecret [data-issued] input')?.value`);
  await plain(V,filmSecret);
  check(await V.ev(`return document.body.innerText.includes('Alleen geluid')&&!!document.querySelector('audio')&&!document.querySelector('video,[download],iframe')&&!document.body.innerHTML.includes('/api/media/')`),'video preview gives only a revocable listening copy when Frameworks is off');

  // ----- W83: a phone recording released as it is keeps its place and phone to the band -----
  // The phone wrote where and on what it recorded into the file (a RIFF LIST/INFO
  // comment here). Shared with the band and released for everyone, the public audio
  // and download carry none of it; the band's own recording route still has the original.
  const LOC = '+52.0907+005.1214/', DEV = 'Pixel 8 Pro';
  const phone = await A.ev(`${MAKE_WAV}
    const t=new TextEncoder().encode(${JSON.stringify(LOC + ' ' + DEV)}), pl=t.length+t.length%2;
    const list=new Uint8Array(20+pl), lv=new DataView(list.buffer), put=(o,s)=>[...s].forEach((c,i)=>list[o+i]=c.charCodeAt(0));
    put(0,'LIST');lv.setUint32(4,12+pl,true);put(8,'INFO');put(12,'ICMT');lv.setUint32(16,t.length,true);list.set(t,20);
    const w=new Uint8Array(b.length+list.length);w.set(b);w.set(list,b.length);new DataView(w.buffer).setUint32(4,w.length-8,true);
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Telefoon',day:'${DAY}',part:'avond',size:w.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:w});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:${H},body:JSON.stringify({band:true})});
    return r`);
  await A.until(`const r=await (await fetch('/api/recordings/${phone.id}')).json();return r.state!=='uploading'&&r.visibility==='band'`, 30000);
  const own = await A.ev(`const b=new Uint8Array(await (await fetch('/api/recordings/${phone.id}/audio')).arrayBuffer());return new TextDecoder('latin1').decode(b).includes(${JSON.stringify(LOC)})`);
  check(own, "the band's own route still serves the original with its tags");
  const phoneRel = await A.ev(req('POST', '/api/band/releases', { recording: phone.id, title: 'Telefoon', audience: 'public', rights: true, own_work: true, download: true }));
  check(phoneRel.status === 201 && phoneRel.j?.public_url, 'the phone recording is released for everyone', phoneRel);
  const relHTML = await (await get(phoneRel.j.public_url)).text();
  const urls = [...relHTML.matchAll(/(?:src|href)="(\/p\/[^"]+\/(?:audio|download)\?[^"]+)"/g)].map(m => m[1].replaceAll('&amp;', '&'));
  check(urls.length === 2, 'the release page links its audio and download', urls);
  for (const u of urls) {
    const res = await get(u);
    const text = new TextDecoder('latin1').decode(new Uint8Array(await res.arrayBuffer()));
    check(res.status === 200 && text.startsWith('RIFF') && text.includes('data') && !text.includes(LOC) && !text.includes(DEV), `a visitor's ${u.includes('/download') ? 'download' : 'audio'} carries no location or device`, res.status);
  }

  // ----- W92: audio off the page budget, and a friendly page when busy -----
  // A venue on one wifi is one address: the page views run out at 60 a minute,
  // the audio's range requests keep their own budget, and the visitor over the
  // limit gets a short page in Dutch with Retry-After, not a plain-text line.
  let busy = null;
  for (let i = 0; i < 80 && !busy; i++) { const r = await get(`/p/${slug}`); if (r.status === 429) busy = r; else await r.arrayBuffer(); }
  check(busy && /^\d+$/.test(busy.headers.get('retry-after') || '') && +busy.headers.get('retry-after') <= 60 && /text\/html/.test(busy.headers.get('content-type') || ''), 'over the page views: 429 with Retry-After as a page', busy && [...busy.headers]);
  const ranged = await get(urls[0], { Range: 'bytes=0-99' });
  check(ranged.status === 206, 'with the page views used up, the audio still plays its ranges', ranged.status);
  await plain(V, `/p/${slug}`);
  const bp = await V.ev(`return {t:document.body.innerText,lang:document.documentElement.lang,btn:document.querySelector('a.btn')?.getAttribute('href')}`);
  check(/Even rustig aan/.test(bp.t) && /Probeer het over \d+ seconden opnieuw/.test(bp.t) && bp.lang === 'nl' && bp.btn === `/p/${slug}`, 'the busy page says in Dutch when to try again, with Opnieuw proberen', bp);
  if (SHOTS) for (const theme of ['light', 'dark']) {
    await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await shot(V, `busy-${theme}`);
  }
  await V.send('Emulation.setEmulatedMedia', { features: [] });
  finish();
} catch (e) { finish(e) }
