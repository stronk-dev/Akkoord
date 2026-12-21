// Browser test of a band release (DESIGN §7.0.5, P1): a lid turns a
// published take into a release from Van jou or the take in Opnames (title,
// cover image, note, audience); a note that quotes a line of the song is
// refused. A bandmate and an aanhang member see it on the band page and on
// its own page; a musician of another band gets the 404 page until the
// release goes to the scene; a band the lids blocked and a visitor without an
// account never see it. Band → Bandpagina → Releases edits and withdraws it; a
// withdrawn release is gone for everyone. Screenshots at 1440 and 390.
// usage: node test/e2e/release.mjs <baseURL> <invite (new band)> <invite2 (same band, direct)> <invite3 (another band)> <invite4 (a band to block)>
import { clip, releaseClip } from './video-standalone.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [BASE, INV1, INV2, INV3, INV4] = process.argv.slice(2);
const DAY = '2026-12-05';
const LYRIC = 'Zing de geheime regel van de nacht';
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS; // optional folder for screenshots
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;
const fits = `return document.documentElement.scrollWidth<=innerWidth+1`;
const toast = `return document.getElementById('toast')?.textContent||''`;

// invite: the lid picks a tier in Band → Leden and makes a link; who joins
// asks with a name; the lid compares the number and lets them in (tiers.mjs).
async function invite(A, P, tier, name) {
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('input[name=invTier][value=${tier}]')`);
  await A.ev(`document.querySelector('input[name=invTier][value=${tier}]').click()`);
  await A.ev(`document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
  await A.click('[data-b=inv]');
  const link = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.querySelector('a')?.getAttribute('href')`);
  await P.send('Page.bringToFront');
  await P.go(link);
  await P.until(`return !document.querySelector('#inbName').hidden`);
  await P.type('#inbName', name); await P.age16(); await P.click('#inbA .pri');
  const pin = await P.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return [...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`);
  await A.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await P.send('Page.bringToFront');
  await P.until(`return document.getElementById('who')?.textContent.includes(${JSON.stringify(name)})`, 9000);
}

async function shot(P, name, at) {
  if (!SHOTS) return;
  for (const w of [1440, 390]) {
    await P.send('Page.bringToFront');
    await P.size(w, w === 390 ? 844 : 1000);
    if (at) await P.ev(`document.querySelector(${JSON.stringify(at)})?.scrollIntoView({block:'start'})`);
    await sleep(250);
    check(await P.ev(fits), `${name} fits at ${w}`);
    await P.shot(`${SHOTS}/release-${name}-${w}.png`);
  }
  await P.size(1280, 900);
}

try {
  const A = await newPage(BASE), B = await newPage(BASE), X = await newPage(BASE), Y = await newPage(BASE), G = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas'); await X.join(INV3, 'Xander'); await Y.join(INV4, 'Yara');
  for (const P of [A, B, X, Y, G]) await P.size(1280, 900);
  await invite(A, G, 'aanhang', 'Fan');
  check((await G.ev(req('GET', '/api/me'))).j?.tier === 'aanhang', 'the fan is aanhang');

  check((await B.ev(req('PUT','/api/me/muzikantkaart',{on:true,name:'Baslijn',instruments:['bas']}))).status===200,'a bandmate has an active card');
  await A.go('/scene/luisteren');
  const start = '#scListenOwn [data-band-release]';
  await A.until(`return !!document.querySelector('${start}')`);
  await A.click(start);
  check(await A.until(`return !!document.querySelector('#bpPick[data-purpose=release] [data-pick-recordings][href$="/opnames"]')`), 'an empty chooser offers the recordings library');
  await A.click('#bpPick [data-bp=pickno]');
  // ----- the take: a song with lyrics, a recording, one published chapter -----
  await A.go('/opnames');
  const song = await A.ev(req('POST', '/api/songs', { body: `Title: Lantaarn\n\n[Couplet]\nAm      F       C\n${LYRIC}\n` }));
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

  // Start at the original call to action. Neither picking a take nor leaving
  // the release editor may widen access, even after opening the form.
  const pick = `#bpPickList [data-pick="${take.id}"]`;
  for (const width of [390, 1440]) {
    await A.size(width, width === 390 ? 844 : 1000);
    await A.go('/scene/luisteren');
    await A.until(`return !!document.querySelector('${start}')`);
    await A.click(start);
    check(await A.until(`return document.querySelectorAll('#bpPickList [data-pick]').length===1 && !!document.querySelector('${pick}')`), 'only the shared take is offered at ' + width);
    if (width === 390) {
      await A.type('#bpPickQ', 'Lantaarn');
      await A.until(`return !!document.querySelector('${pick}')`);
    }
    if (SHOTS) await A.shot(`${SHOTS}/release-picker-${width}.png`);
    await A.click(pick);
    check(await A.until(`return location.pathname.endsWith('/opnames/${take.id}') && !location.search.includes('uitbrengen') && !document.querySelector('#ladAsk') && document.querySelector('#relDlg[open] [name=title]')?.value==='Lantaarn'`), 'choosing a take carries the release action to that recording at ' + width);
    await A.until(`return !!document.querySelector('#relDlg[open]')`);
    await A.click('#relDlg [data-rel=no]');
    check(await A.until(`return !document.querySelector('#relDlg') && document.querySelector('#rMain .lad-step.here')?.dataset.step==='band'`), 'cancel returns to that take');
    const before = (await A.ev(req('GET', `/api/recordings/${take.id}`))).j;
    check(before && !before.aanhang && !before.hub && !before.band_page && !before.release, 'cancelling leaves the audience unchanged at ' + width);
  }
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`const w=document.querySelector('#rMain .rwave'),l=document.querySelector('#rMain .rladder');return w&&l&&!!(w.compareDocumentPosition(l)&Node.DOCUMENT_POSITION_FOLLOWING)&&document.querySelector('#rMain .lad-step.here')?.dataset.step==='band'`, 10000),
    'the take leads with its waveform; Wie hoort dit? stands at Band');
  check(await A.until(`return !document.querySelector('#ladAsk') && document.querySelector('#rMain [data-step=release]:not([disabled])')?.textContent.includes('Uitbrengen')`), 'a normal visit offers Uitbrengen and waits for a choice');
  await A.click('#rMain [data-step=release]');
  check(await A.until(`const d=document.getElementById('relDlg');return d?.open&&d.querySelector('[name=title]').value==='Lantaarn'&&d.querySelector('[name=aud][value=aanhang]').checked&&!d.querySelector('[name=down]').checked&&d.querySelector('[name=down]').disabled`),
    'the form: the song title, Band en aanhang, no download (not eigen werk)');
  await A.ev(`const f=document.querySelector('#relDlg form');f.title.value='Lantaarn (live)';f.note.value='Live in de oefenruimte. ${LYRIC.toUpperCase()}!'`);
  check(await A.ev(`const d=document.querySelector('#relPeople');if(!d)return false;d.open=true;const c=d.querySelector('[data-musician]');if(!c)return false;c.checked=true;d.querySelector('[data-role]').value='Bas';return true`),'request a musician credit');
  // A cover image: a picture made in the page, as if picked.
  await A.ev(`const c=document.createElement('canvas');c.width=600;c.height=400;const g=c.getContext('2d');g.fillStyle='#d9480f';g.fillRect(0,0,600,400);g.fillStyle='#fff';g.fillRect(250,150,100,100);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'hoes.png',{type:'image/png'}));
    const i=document.querySelector('#relDlg [name=file]');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`return document.querySelector('#relDlg [name=cover][value=image]').checked&&document.getElementById('relFileName').textContent==='hoes.png'`), 'picking a file selects Eigen afbeelding and names it');
  await shot(A, 'dialog');
  await A.click('#relSave');
  check(await A.until(`return /Geen songtekst/.test(${toast.slice(7)})&&document.getElementById('relDlg')?.open`), 'a note with a line of the song is refused', await A.ev(toast));
  await A.ev(`document.querySelector('#relDlg form').note.value='Live in de oefenruimte, december.'`);
  await A.click('#relSave');
  check(await A.until(`return !document.getElementById('relDlg')&&/Uitgebracht/.test(${toast.slice(7)})`, 10000), 'released', await A.ev(toast));
  check(await A.until(`return !!document.querySelector('#rReleased') && document.querySelector('#rMain .lad-step.here')?.dataset.step==='band' && !document.querySelector('#rMain [data-step=release]')`), 'release management is separate from the recording audience');
  const rel = (await A.ev(req('GET', '/api/band/releases'))).j?.releases?.[0];
  check(rel?.title === 'Lantaarn (live)' && rel.cover === 'image' && rel.audience === 'aanhang', 'stored: title, image cover, aanhang', rel);
  const sourceAccess = async label => {
    const r = (await A.ev(req('GET', `/api/recordings/${take.id}`))).j;
    check(r && !r.aanhang && !r.hub && !r.band_page, label + ' keeps the take band-only', {aanhang:r?.aanhang,hub:r?.hub,band_page:r?.band_page});
  };
  await sourceAccess('immediate release');
  const page = `/scene/bands/1/r/${rel?.id}`;

  check(await A.until(`return document.querySelector('#relShare[open]')?.textContent.includes('cover')&&!document.querySelector('#relEmbed')&&!!document.querySelector('#relSecret')`),'a cover can have a private preview but no public embed');
  await A.click('#relShare .dlga button');
  await shot(A,'audience','#rMain .rladder');
  for (const width of [390,1440]) {
    await A.size(width,width===390?844:1000);
    check(await A.until(`const steps=[...document.querySelectorAll('#rMain .lad-step, #rReleased')];
    return document.querySelector('#rMain .lad-step.here')?.dataset.step==='band' && steps.length===5 && steps.every(b=>{
      const style=getComputedStyle(b), r=b.getBoundingClientRect();
      const label=[...b.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());
      if(!label)return false;
      const word=document.createRange();word.selectNodeContents(label);
      return word.getClientRects().length===1 && style.color!==style.backgroundColor &&
        r.height>=(innerWidth<=600?44:38) && r.width>=44 && r.left>=0 && r.right<=innerWidth+1 && b.scrollWidth<=b.clientWidth+1;
    })`), 'recording access stays at Band and the release is separate at '+width,
    await A.ev(`return [...document.querySelectorAll('#rMain .lad-step, #rReleased')].map(b=>[b.textContent,b.getBoundingClientRect().toJSON(),getComputedStyle(b).color,getComputedStyle(b).backgroundColor])`));
  }
  await A.size(1280,900);
  // ----- a bandmate: the band page and the release page -----
  await B.go('/scene/bands/1');
  check(await B.until(`return document.querySelector('#tCardReleases [data-release="${rel.id}"] a')?.textContent==='Lantaarn (live)'`, 8000), 'a bandmate sees it on the band page');
  await B.click(`#tCardReleases [data-release="${rel.id}"] a`);
  check(await B.until(`return document.getElementById('relTitle')?.textContent==='Lantaarn (live)'&&document.querySelector('#relPage img.relcov')?.naturalWidth>0&&document.querySelector('#relPage ak-preview')&&/december/.test(document.getElementById('relNote')?.textContent)`, 8000),
    'and on its own page: cover, title, note, player');
  check(await B.ev(`return !document.body.innerText.includes('geheime regel')&&!/Anna|Repetitie/.test(document.getElementById('relPage').innerText)`), 'no song text, member names or session on the page');

  check(await B.ev(`return !document.querySelector('#relPage a[href*="/scene/muzikanten/"]')&&!!document.querySelector('#relCredit')`), 'the invitee decides, the credit is not displayed yet');
  await B.click('#noticeBtn');
  check(await B.until(`return !!document.querySelector('.ntl [data-nt-credit][data-reply=yes]')`),'the bell offers consent');
  await B.click('.ntl [data-nt-credit][data-reply=yes]');
  check(await B.until(`return !document.querySelector('.ntl [data-nt-credit]')`),'one tap answers and clears the request');
  await B.go(page);
  check(await B.until(`return document.querySelector('#relPage a[href*="/scene/muzikanten/"]')?.textContent==='Baslijn'&&!document.querySelector('#relCredit [name=creditPublic]').checked`),'credit is signed-in only by default');
  await B.click('#relCredit [data-credit=no]');
  check(await B.until(`return !!document.querySelector('#relCredit')&&!document.querySelector('#relPage a[href*="/scene/muzikanten/"]')`),'revoked without the publisher');

  // ----- the aanhang -----
  await G.go('/scene/bands/1');
  check(await G.until(`return document.querySelector('#tCardReleases [data-release="${rel.id}"]')&&document.getElementById('tCardName')?.textContent==='Uitgaveband'`, 8000), 'the aanhang sees the band page with the release');
  await G.go(page);
  check(await G.until(`return document.getElementById('relTitle')?.textContent==='Lantaarn (live)'`, 8000), 'and the release page');
  await shot(G, 'aanhang');
  check(await G.ev(`const audio=await fetch('/api/releases/${rel.id}/audio',{headers:{Range:'bytes=0-63'}});
    return audio.ok && (await audio.arrayBuffer()).byteLength>0 && !(await fetch('/api/recordings/${take.id}')).ok`), 'a fan can play the release without access to the recording');
  check(await A.ev(`return !(await (await fetch('/api/pleinen/hubtakes')).json()).some(t=>t.id===${take.id})`), 'the take is unavailable to the forum card picker');
  await X.go('/scene/bands/1');
  check(await X.until(`return (document.querySelector('#tCardName')?.textContent==='Uitgaveband'||document.body.innerText.includes('niet voor jullie zichtbaar')) && !document.querySelector('#tCardTakes, #tCardReleases')`), 'another band sees neither take nor release on the band page');
  check(await X.ev(`return [403,404].includes((await fetch('/api/recordings/${take.id}')).status)`), 'another band cannot fetch the recording');

  // ----- another band: nothing while it is for the aanhang -----
  await X.go(page);
  check(await X.until(`return document.getElementById('relGone')`, 8000), 'another band gets the not-found page');
  check((await X.ev(req('GET', `/api/releases/${rel.id}`))).status === 404, 'and a 404 from the server');

  // ----- Band → Bandpagina → Releases: to the scene -----
  await A.go('/band/bandpagina');
  check(await A.until(`return document.querySelector('#bRelList [data-release="${rel.id}"]')&&!document.getElementById('uitgaven').hidden`, 8000), 'Band → Bandpagina lists the release');
  await A.click('#uitgaven [data-band-release]');
  check(await A.until(`return !!document.querySelector('${pick}[data-manage]:enabled')`), 'a released take can be managed from the chooser');
  await A.click(pick);
  check(await A.until(`return location.hash==='#release-${rel.id}' && document.activeElement?.id==='bRelease-${rel.id}' && !document.querySelector('#ladAsk')`), 'the existing release gets focus instead of creating a duplicate');
  await shot(A, 'uitgaven', '#uitgaven');
  await A.click(`#bRelList [data-release="${rel.id}"] [data-rel=edit]`);
  await A.until(`return document.getElementById('relDlg')?.open`);
  await A.ev(`document.querySelector('#relDlg [name=aud][value=scene]').click()`);
  await A.click('#relSave');
  check(await A.until(`const r=(await (await fetch('/api/band/releases')).json()).releases[0];return !document.getElementById('relDlg')&&r.audience==='scene'`), 'edited: for everyone signed in');
  await X.go(page);
  check(await X.until(`return document.getElementById('relTitle')?.textContent==='Lantaarn (live)'&&document.querySelector('#relPage [data-report=release]')`, 8000), 'another band sees it now, with Melden');
  check((await X.ev(`return (await fetch(document.querySelector('#relPage ak-preview').dataset.url,{headers:{Range:'bytes=0-15'}})).status`)) === 206, 'and may play it');
  await shot(X, 'scene');

  // A fan marks the solo on a phone. Another listener jumps to the
  // same instant, then answers without having to key a timestamp.
  await G.size(390,844); await G.go(page);
  check(await G.until(`return !!document.querySelector('#releaseComments form:not([hidden])')&&document.querySelector('#releaseComments [data-reach]').textContent.includes('Fan')`),'the sender sees their name before posting');
  const at=await G.ev(`const bar=document.querySelector('.relScrub input');bar.value=String(Math.round(Number(bar.max)*0.4));bar.dispatchEvent(new Event('input'));return +bar.value`);
  await G.click('[data-at-comment]');
  check(at>0 && await G.ev(`return document.activeElement===document.querySelector('#releaseComments textarea')`),'pick a time on the waveform and focus the reply');
  await G.type('#releaseComments textarea','De solo begint hier!');
  await G.click('#releaseComments [type=submit]');
  check(await G.until(`return !!document.querySelector('.relTimeline [data-pin="${at}"]')&&document.querySelector('#releaseComments [data-comments]').textContent.includes('solo begint')`),'a saved comment adds its waveform marker');
  for(const w of [390,1440]){
    await G.size(w,w===390?844:960);
    check(await G.until(`const pin=document.querySelector('.relTimeline [data-pin]');if(!pin)return;pin.scrollIntoView({block:'center'});const r=pin.getBoundingClientRect();return document.documentElement.scrollWidth<=innerWidth+1&&r.width>=44&&r.height>=44&&pin.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`),'the time marker receives a tap at '+w);
  }
  await X.go(page);
  check(await X.until(`return !!document.querySelector('.relTimeline [data-pin="${at}"]')`),'a listener sees the mark on the waveform');
  await X.click('.relTimeline [data-pin]');
  check(await X.until(`return !!document.querySelector('#relPage ak-preview[data-current]')&&document.activeElement?.dataset.line`),'the marker starts the shared player and goes to the comment');
  await X.click('#releaseComments [data-answer]');
  await X.type('#releaseComments textarea','Mooi samenspel.');
  await X.click('#releaseComments [type=submit]');
  check(await X.until(`return document.querySelectorAll('#releaseComments [data-jump="${at}"]').length===2&&document.querySelectorAll('.relTimeline [data-pin]').length===1`),'the answer stays with the same instant');
  await B.go(page);
  check(await B.until(`return document.querySelectorAll('#releaseComments [data-line]').length===2`),'the releasing band can moderate replies');
  await B.click('#releaseComments [data-line]:last-child [data-report-line]');
  check(await B.until(`return !!document.querySelector('dialog[open] [name=ctx]')`),'report includes a choice of nearby context');
  await B.click('dialog[open] .dlga button[type=button]');
  await B.click('#releaseComments [data-line]:last-child [data-hide-comment]');
  check(await B.until(`return document.querySelector('#releaseComments [data-comments]').textContent.includes('Terugzetten')`),'the owner can hide a reply and restore it');
  await G.go(page);
  check(await G.until(`return document.querySelectorAll('#releaseComments [data-line]').length===1&&!document.querySelector('#releaseComments [data-comments]').textContent.includes('samenspel')`),'the hidden text is gone for the other listener');

  // ----- a band the lids blocked, and a visitor without an account -----
  await Y.ev(req('PUT', '/api/directory/profile', { listed: true }));
  check((await A.ev(req('POST', '/api/blocks', { band: 3 }))).status === 204, 'the band blocks Blokband');
  await Y.go(page);
  check(await Y.until(`return document.getElementById('relGone')`, 8000), 'a blocked band gets the not-found page');
  check((await Y.ev(req('GET', `/api/releases/${rel.id}`))).status === 404, 'and a 404');
  const V = await newPage(BASE);
  await V.send('Page.navigate', { url: BASE + '/' });
  await sleep(400);
  const out = await V.ev(req('GET', `/api/releases/${rel.id}`));
  check(out.status !== 200 && !JSON.stringify(out.j ?? '').includes('Lantaarn'), 'signed out: no release', out.status);
  check((await V.ev(`return (await fetch('/p/uitgaveband/r/${rel.id}')).status`)) === 404, 'no public page for it');

  // ----- withdraw: gone for everyone -----
  await A.go('/band/bandpagina');
  await A.until(`return document.querySelector('#bRelList [data-release="${rel.id}"] [data-rel=withdraw]')`, 8000);
  await A.click(`#bRelList [data-release="${rel.id}"] [data-rel=withdraw]`);
  await A.click(`#bRelList [data-release="${rel.id}"] [data-rel=withdraw]`);
  check(await A.until(`return document.querySelector('#bRelList [data-release="${rel.id}"].gone')&&/Ingetrokken/.test(document.getElementById('bRelList').textContent)`), 'withdrawn: listed as Ingetrokken');
  await X.go(page);
  check(await X.until(`return document.getElementById('relGone')`, 8000), 'the page is gone for another band');
  await G.go('/scene/bands/1');
  check(await G.until(`return document.getElementById('tCardName')||document.querySelector('.tkpanel')`, 8000) && !(await G.ev(`return !!document.querySelector('#tCardReleases')`)), 'and from the band page for the aanhang');
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`return document.querySelector('#rMain button[data-step=release]:not([disabled])')&&!document.getElementById('rReleased')`, 10000), 'the take can be released again');
  await sourceAccess('withdrawal');
  // Reserve the withdrawn take again, without showing it to the previous audience.
  await A.click('#rMain [data-step=release]');
  check(await A.until(`return document.querySelector('#relDlg[open] [name=schedule]')`), 'a new release offers scheduling after loading suggestions');
  await A.click('#relDlg [name=schedule]');
  check(await A.ev(`const e=document.querySelector('#relPlan input');if (!e?.offsetWidth) return false;
    const d=new Date(Date.now()+86400000); e.value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);return true`), 'a local release time');
  await A.click('#relSave');
  const scheduled=await A.until(`return (await (await fetch('/api/band/releases')).json()).releases?.find(x=>x.release_at>Date.now())`);
  check(scheduled && !scheduled.public_url && (await G.ev(req('GET', '/api/releases/'+scheduled.id))).status===404,'only the band sees the scheduled release');
  await A.send('Page.bringToFront');
  await sourceAccess('scheduling');
  await A.go('/band/videos');
  const videoID=await clip(A,'#bVideos','Tegenlicht','orange');
  const film=await releaseClip(A,`#bVideos [data-video-id="${videoID}"]`,videoID,false,false);
  for (const w of [390,1440]) {
    await G.size(w,w===390?844:900);
    await G.send('Page.bringToFront');
    await G.go(film.page);
    check(await G.until(`const v=document.querySelector('#relPage video[controls]');
      return v?.offsetWidth&&v.getBoundingClientRect().right<=innerWidth+1&&v.src.includes('/releases/${film.id}/video?')&&
      !!document.querySelector('#relPage ak-preview')&&!document.querySelector('.liveChat')`),w+' fan opens a video release and can also choose sound only');
    check(await G.ev(`return (await fetch('${film.video}',{headers:{Range:'bytes=0-7'}})).status===206&&!(await fetch('/api/media/${videoID}')).ok`),w+' release access does not expose the original');
    if(SHOTS) await G.shot(`${SHOTS}/release-video-${w}.png`);
  }
  check((await A.ev(req('PUT','/api/band/releases/'+film.id,{state:'withdrawn'}))).status===200,'withdraw a video release');
  check(await G.ev(`return (await fetch('${film.video}')).status===404&&(await fetch('${film.audio}')).status===404`),'withdrawing closes both players');
  finish();
} catch (e) { finish(e) }
