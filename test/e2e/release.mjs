// Browser test of a band release (DESIGN §7.0.5, P1): a lid turns a
// published take into a release from Van jou or the take in Opnames (title,
// cover image, note, audience); a note that quotes a line of the song is
// refused. A bandmate and an aanhang member see it on the band page and on
// its own page; a musician of another band gets the 404 page until the
// release goes to the scene; a band the lids blocked and a visitor without an
// account never see it. Band → Bandpagina → Releases edits and withdraws it; a
// withdrawn release is gone for everyone. Screenshots at 1440 and 390.
// usage: node test/e2e/release.mjs <baseURL> <invite (new band)> <invite2 (same band, direct)> <invite3 (another band)> <invite4 (a band to block)> <db> <invite5,6 (direct, band 2)>
import { execFileSync } from 'node:child_process';
import { clip, releaseClip } from './video-standalone.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
import { sources } from './song-actions.mjs';
const [BASE, INV1, INV2, INV3, INV4, DB, INV5, INV6] = process.argv.slice(2);
const DAY = '2026-12-05';
const LYRIC = 'Zing de geheime regel van de nacht';
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS; // optional folder for screenshots
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
// E17: no count of file requests anywhere; E83: the owner sees the people
// who listened (one real listen, once per person; DESIGN §7.0.5).
const PLAYCOUNT = `/afgespeeld|gedownload|beluisterd|keer gespeeld|luisterbeurt|deze week/i`;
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
    if(name==='done'||name==='scheduled')check(await P.ev(`const r=document.getElementById('relDone').getBoundingClientRect();
      return Math.abs(r.width-Math.min(innerWidth,440))<=1&&Math.abs(r.left+r.right-innerWidth)<=1`),`${name} uses the sheet width at ${w}`);
    await P.shot(`${SHOTS}/release-${name}-${w}.png`);
  }
  await P.size(1280, 900);
}

try {
  const A = await newPage(BASE), B = await newPage(BASE), X = await newPage(BASE), Y = await newPage(BASE), G = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas'); await X.join(INV3, 'Xander'); await Y.join(INV4, 'Yara');
  for (const P of [A, B, X, Y, G]) await P.size(1280, 900);
  await invite(A, G, 'aanhang', 'Fan');
  const U=await newPage(BASE), V2=await newPage(BASE);
  await U.join(INV5,'Mira'); await V2.join(INV6,'Jess');
  for(const p of [U,V2,Y]) check((await p.ev(req('PUT','/api/scene/follow/1',{on:true}))).status===200,'a listener follows before publication');
  await Y.ev(req('PUT', '/api/directory/profile', { listed: true }));
  check((await A.ev(req('POST', '/api/blocks', { band: 3 }))).status === 204, 'the band blocks Blokband');
  check((await G.ev(req('GET', '/api/me'))).j?.tier === 'aanhang', 'the fan is aanhang');

  check((await B.ev(req('PUT','/api/me/muzikantkaart',{on:true,name:'Baslijn',instruments:['bas']}))).status===200,'a bandmate has an active card');
  await A.go('/scene/luisteren');
  const start = '#vScene [data-release-start]';
  check(await A.until(`return !!document.querySelector('${start}')`,2000),'Scene offers one release entry above the current tab');
  const begin=async()=>{
    await A.click(start);
    check(await A.until(`return document.querySelectorAll('#releaseStart [data-source]').length===3 && !!document.querySelector('#releaseStart input[type=file]')`),'choose a file, take or video');
    check(await A.ev(`const tiles=[...document.querySelectorAll('#releaseStart [data-source]')];
      const rects=tiles.map(el=>el.getBoundingClientRect());
      return tiles.every((el,i)=>el.querySelector('svg path,svg rect')&&rects[i].height>=64
        &&(!i||(innerWidth<=590?rects[i].top>=rects[i-1].bottom:rects[i].left>=rects[i-1].right)))`),'each source has a distinct icon and room for its hint');
    if(SHOTS)await A.shot(`${SHOTS}/release-sources-${await A.ev('return innerWidth')}.png`);
    await A.click('#releaseStart [data-source=take]');
  };
  await A.until(`return !!document.querySelector('${start}')`);
  await begin();
  check(await A.until(`return !!document.querySelector('#bpPick[data-purpose=release] #bpPickList button')`), 'an empty chooser offers a file');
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

  // Source entry points stay on the page where the musician starts.
  // A release starts from a take, not from the song (leader, 23 Dec 2026): no entry in the song's ⋯.
  await A.go('/liedjes/'+song.j.id);await A.until(`return !!document.querySelector('#sInfo')?.offsetWidth`);await A.click('#sInfo');
  check(await A.until(`return !!document.querySelector('.pop [data-a]')`)&&!(await A.ev(`return !!document.querySelector('.pop [data-a=release]')`)),'no release entry in the song menu');
  await A.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  // Opnames has no entry in its head (the leader, 23 Dec: only at the take, its Uitbrengen).
  await A.go('/opnames');
  check(await A.until(`return !!document.querySelector('#vRec #rNew')?.offsetWidth`)&&await A.ev(`return !document.querySelector('#vRec [data-release-start]')`),'the Opnames head carries no Iets uitbrengen');
  for(const [route,button] of [['/band','#bProf [data-release-start]']]){
    await A.go(route);
    if(route.startsWith('/liedjes/')){await A.until(`return !!document.querySelector('#sInfo')?.offsetWidth`);await A.click('#sInfo')}
    check(await A.until(`return !!document.querySelector('${button}')?.offsetWidth`),'release entry is visible on '+route);
    await A.click(button);
    check(await A.until(`return !!document.querySelector('#releaseStart[open] [data-source=file]')`),'same source picker from '+route);
    if(route.startsWith('/liedjes/')){
      await A.click('#releaseStart [data-source=take]');
      check(await A.until(`return +document.querySelector('#bpPickList [data-pick]')?.dataset.pick===${take.id}`),'the current song leads the picker');
      await A.click('#bpPick [data-bp=pickno]');
    }
    await A.click('#releaseStart [data-close]');
  }
  // Start at the original call to action. Neither picking a take nor leaving
  // the release editor may widen access, even after opening the form.
  const pick = `#bpPickList [data-pick="${take.id}"]`;
  for (const width of [390, 1440]) {
    await A.size(width, width === 390 ? 844 : 1000);
    await A.go('/scene/luisteren');
    await A.until(`return !!document.querySelector('${start}')`);
    const tabs=await A.ev(`return [...document.querySelectorAll('#scTabs a')].filter(a=>a.offsetWidth).map(a=>a.dataset.tab)`);
    for(const tab of [...tabs.filter(x=>x!=='luisteren'),'luisteren']){
      await A.click('#scTabs [data-tab='+tab+']');
      check(await A.until(`const b=document.querySelector('${start}'),box=b?.getBoundingClientRect();
        return b?.offsetWidth && box.right<=innerWidth+1 && box.left>=0 && box.bottom<=innerHeight && b.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))`),'reachable release button on '+tab+' at '+width);
    }
    await begin();
    check(await A.until(`return document.querySelectorAll('#bpPickList [data-pick]').length===1 && !!document.querySelector('${pick}')`), 'only the shared take is offered at ' + width);
    if (width === 390) {
      await A.type('#bpPickQ', 'Lantaarn');
      await A.until(`return !!document.querySelector('${pick}')`);
    }
    if (SHOTS) await A.shot(`${SHOTS}/release-picker-${width}.png`);
    await A.click(pick);
    check(await A.until(`return location.pathname.endsWith('/scene/luisteren') && !document.querySelector('#ladAsk') && document.querySelector('#relDlg[open] [name=title]')?.value==='Lantaarn'`), 'choosing a take opens the release sheet without a detour at ' + width);
    await A.until(`return !!document.querySelector('#relDlg[open]')`);
    for(const mode of ['light','dark']){
      await A.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mode}]});
      check(await A.ev(`const d=document.querySelector('#relDlg'),b=d.querySelector('#relSave').getBoundingClientRect();
        return d.scrollTop===0 && d.offsetWidth<=440 && d.scrollWidth<=d.clientWidth+1 && b.bottom<=innerHeight && b.height>=44 && b.top>=0 && d.querySelectorAll('[name=aud]').length===3 && d.querySelectorAll('[data-when]').length===3 && !d.querySelector('#relMore')?.open && !!d.querySelector('[data-source-preview]')`),'three audiences and times with visible action at '+width+' '+mode);
      if(SHOTS)await A.shot(`${SHOTS}/release-sheet-${mode}-${width}.png`);
    }
    await A.send('Emulation.setEmulatedMedia',{features:[]});
    if(width===390)await A.type('#relDlg [name=title]','Lantaarn bij nacht');
    await A.click('#relDlg [data-rel=no]');
    check(await A.until(`return !document.querySelector('#relDlg') && location.pathname.endsWith('/scene/luisteren')`), 'close returns to the original page');
    const before = (await A.ev(req('GET', `/api/recordings/${take.id}`))).j;
    check(before && !before.aanhang && !before.hub && !before.band_page && !before.release, 'cancelling leaves the audience unchanged at ' + width);
    // The shared draft is the one typed on the phone; the desk visit after it changes nothing.
    check(await A.until(`const d=await (await fetch('/api/band/releases/drafts')).json();return d.length===1&&JSON.stringify(d[0]).includes('Lantaarn bij nacht')`),'the band draft holds the title typed at 390 after closing at '+width);
  }
  await B.go('/scene/luisteren');
  await B.size(1440,900);
  await B.click(start);
  check(await B.until(`return document.querySelector('#releaseStart [data-resume]')?.innerText.includes('Lantaarn bij nacht')`),'a bandmate finds the draft from the phone');
  await B.click('#releaseStart [data-resume]');
  check(await B.until(`return document.querySelector('#relDlg [name=title]')?.value==='Lantaarn bij nacht'`),'resume the same title and source');
  await B.click('#relDlg [data-rel=no]');
  await B.click(start);
  check(await B.until(`return !!document.querySelector('#releaseStart[open] [data-discard]')`),'the resumed draft remains available until discarded');
  await B.click('#releaseStart [data-discard]');
  check(await B.until(`return !document.querySelector('#releaseStart [data-resume]')`),'discard the shared draft without releasing');
  await B.click('#releaseStart [data-close]');
  await A.send('Page.bringToFront');
  // The band's lineup (Band → Leden → Bezetting) names who plays what; the
  // sheet ticks those members as credits with their part (T66 Meer).
  const annaID=(await A.ev(req('GET','/api/me'))).j?.id, basID=(await B.ev(req('GET','/api/me'))).j?.id;
  check((await A.ev(req('PUT','/api/planner/lineup',{slots:[{member:annaID,role:'zang'},{member:basID,role:'bas'}]}))).status<300,'the band lineup names zang and bas');
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`const w=document.querySelector('#rMain .rwave'),l=document.querySelector('#rMain .rladder');return w&&l&&!!(w.compareDocumentPosition(l)&Node.DOCUMENT_POSITION_FOLLOWING)&&document.querySelector('#rMain .lad-step.here')?.dataset.step==='band'`, 10000),
    'the take leads with its waveform; Wie hoort dit? stands at Band');
  check(await A.until(`return !document.querySelector('#ladAsk') && document.querySelector('#rMain [data-release-take]:not([disabled])')?.textContent.includes('Uitbrengen')`), 'a normal visit offers Uitbrengen and waits for a choice');
  await A.click('#rMain [data-release-take]');
  check(await A.until(`const d=document.getElementById('relDlg');return d?.open&&d.querySelector('[name=title]').value==='Lantaarn'&&d.querySelector('[name=aud][value=aanhang]').checked&&!d.querySelector('[name=down]').checked&&d.querySelector('[name=down]').disabled`),
    'the song title, Aanhang en volgers, no download before the work question');
  check(await A.ev(`return !document.querySelector('#relDlg [name=own]:checked')&&document.querySelector('#relSave').disabled`),'a linked song without a declaration asks once');
  check(await A.until(`const d=document.querySelector('#relDlg'),p=d.querySelector('#relPeople');if(!p)return false;
    const row=s=>d.querySelector(s)?.closest('.row'),bas=row('[data-musician]'),anna=row('[data-credit-member]');
    return !d.querySelector('#relMore').open&&d.querySelector('[name=kind]').value==='demo'&&d.querySelector('[name=day]').value==='${DAY}'&&
      p.open&&bas?.querySelector('input[type=checkbox]').checked&&bas.querySelector('[data-role]').value==='bas'&&
      anna?.querySelector('input[type=checkbox]').checked&&anna.querySelector('[data-role]').value==='zang'`),
    'Meer (folded): the kind derived from a rehearsal take, the take\'s own date and the lineup ticked as credits with their parts');
  await A.click('#relDlg [name=own][value=own]');
  await A.ev(`const f=document.querySelector('#relDlg form');f.title.value='Lantaarn (live)';f.note.value='Live in de oefenruimte. ${LYRIC.toUpperCase()}!'`);
  check(await A.ev(`const d=document.querySelector('#relPeople');if(!d)return false;document.querySelector('#relMore').open=d.open=true;
    const c=d.querySelector('[data-musician]'),m=d.querySelector('[data-credit-member]');if(!c||!m)return false;
    c.checked=m.checked=true;c.closest('.row').querySelector('[data-role]').value='Bas';m.closest('.row').querySelector('[data-role]').value='Zang';return d.innerText.includes('Wie werkte mee')`),'request a musician credit and credit the singer without a card');
  await A.click('#relPeople [data-add-name]');
  await A.type('#relPeople [data-credit-name]','Joris de Vries');
  await A.type('#relPeople [data-credit-role]','mix');
  await shot(A,'credits','#relPeople');
  // A cover image: a picture made in the page, as if picked.
  await A.ev(`const c=document.createElement('canvas');c.width=600;c.height=400;const g=c.getContext('2d');g.fillStyle='#d9480f';g.fillRect(0,0,600,400);g.fillStyle='#fff';g.fillRect(250,150,100,100);
    const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'hoes.png',{type:'image/png'}));
    const i=document.querySelector('#relDlg [name=file]');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`return document.querySelector('#relDlg [name=cover][value=image]').checked&&document.getElementById('relFileName').textContent==='hoes.png'`), 'picking a file selects Eigen afbeelding and names it');
  await shot(A, 'dialog');
  await A.click('#relSave');
  check(await A.until(`return /Geen songtekst/.test(document.querySelector('#relDlg[open] [role=alert]')?.innerText)`), 'a note with a line of the song is refused in the sheet');
  await A.ev(`document.querySelector('#relDlg form').note.value='Live in de oefenruimte, december.'`);
  await A.click('#relSave');
  check(await A.until(`const d=document.querySelector('#relDone[open]');return d?.innerText.includes('Lantaarn (live) is uit')&&/3 mensen.*1 van je aanhang en 2 volgers/s.test(d.innerText)&&!/(Mira|Jess|Yara|Fan)/.test(d.innerText)&&!${PLAYCOUNT}.test(d.innerText)&&d.querySelector('[data-done-share]')?.offsetWidth`,10000),'only the three eligible listeners count, without names or a play count');
  await shot(A,'done');
  await A.click('#relDone [data-done-share]');
  check(await A.until(`return !!document.querySelector('#relShare[open] #relSecret')&&!document.querySelector('#relEmbed')`),'the artist can share a private preview from the done card');
  await A.click('#relShare .dlga button');
  check(await A.until(`return !!document.querySelector('#rMain .rladder #rReleased') && document.querySelector('#rMain .lad-step.here')?.dataset.step==='band' && !document.querySelector('#rMain .rladder [data-release-take]')`), 'release management is separate from the recording audience',
    await A.ev(`return [...document.querySelectorAll('#rReleased,#rMain [data-release-take],#rMain .lad-step.here')].map(e=>[e.parentElement.className,e.outerHTML.slice(0,164)])`));
  const songPath='/api/songs/'+song.j.id;
  const attributed=(await A.ev(req('GET',songPath))).j;
  check(attributed.work==='own','the first release saves attribution on the song');
  // Simulate the missing declaration on an existing release. The migration
  // fixture separately verifies the original artist and take backfill.
  const unknown=await A.ev(req('PATCH',songPath,{base:attributed.rev,work:'',makers:''}));
  check(unknown.status===200,'an existing release may have unknown authorship');
  const rel = (await A.ev(req('GET', '/api/band/releases'))).j?.releases?.[0];
  check(rel?.title === 'Lantaarn (live)' && rel.cover === 'image' && rel.audience === 'aanhang', 'stored: title, image cover, aanhang', rel);
  const sourceAccess = async label => {
    const r = (await A.ev(req('GET', `/api/recordings/${take.id}`))).j;
    check(r && !r.aanhang && !r.hub && !r.band_page, label + ' keeps the take band-only', {aanhang:r?.aanhang,hub:r?.hub,band_page:r?.band_page});
  };
  check(await A.ev(`return document.querySelector('#rReleased a, a#rReleased')?.getAttribute('href')===${JSON.stringify(rel.page)}`),'Uitgebracht opens the release itself');
  await sourceAccess('immediate release');
  const page = `/scene/bands/1/r/${rel?.id}`;

  await A.go('/band/bandpagina');
  check(await A.until(`const row=document.querySelector('#bRelList [data-release="${rel.id}"]');return row&&!/\\bcover\\b/i.test(row.innerText)`),'no cover label for an unmarked original in the release list');
  await A.go(page);
  check(await A.until(`const row=document.querySelector('#relPage [data-rel-share]');return row&&!/\\bcover\\b/i.test(document.querySelector('#relPage').innerText)`),'no cover label on the release page');
  await A.click('#relPage [data-rel-share]');
  check(await A.until(`const share=document.querySelector('#relShare[open]');
    return share&&!/\\bcover\\b/i.test(share.innerText)&&!document.querySelector('#relEmbed')&&!!document.querySelector('#relSecret')`),
    'a missing work declaration allows a private preview without declaring a cover or allowing a public embed');
  check(rel.song_id===song.j.id&&rel.work===''&&!rel.cover_only,'an unmarked original carries the song, with no cover claim');
  await A.click('#relShare .dlga button');
  const restored=await A.ev(req('PATCH',songPath,{base:unknown.j.rev,work:'own',makers:''}));
  check(restored.status===200,'the artist answers the song question');
  await A.go('/opnames/'+take.id);
  await A.until(`return !!document.querySelector('#rReleased')`);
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
  check(await B.ev(`const s=document.querySelector('#relPage [data-release-status]')?.textContent||'';return /Uit sinds.*3 meldingen · Nog niemand luisterde 30 s of langer$/.test(s)&&!${PLAYCOUNT}.test(document.getElementById('relPage').innerText)`),'the release status is visible to the band: notices and nobody listened yet', await B.ev(`return document.querySelector('#relPage [data-release-status]')?.textContent`));
  check(await B.ev(`return !document.body.innerText.includes('geheime regel')&&!/Repetitie/.test(document.getElementById('relPage').innerText)&&document.querySelector('#relPeopleList')?.innerText.includes('Anna · Zang (wacht op akkoord)')`), 'only the band sees pending names, without song text or session');
  await G.go(page);
  check(await G.until(`const l=document.querySelector('#relPeopleList');return l?.innerText.includes('Joris de Vries · mix')&&!l.innerText.includes('Anna')&&!l.querySelector('a')`),'a guest name has no link and a pending name stays private');
  await A.send('Page.bringToFront');
  await A.click('#noticeBtn');
  check(await A.until(`return !!document.querySelector('.ntl [data-nt-credit][data-reply=yes]')`),'a member without a card receives the request');
  await A.click('.ntl [data-nt-credit][data-reply=yes]');
  await A.until(`return !document.querySelector('.ntl [data-nt-credit]')`);
  await G.go(page);
  check(await G.until(`return document.querySelector('#relPeopleList')?.innerText.includes('Anna · Zang')`),'the artist accepts in the bell without creating a card');
  await B.send('Page.bringToFront');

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
  check(await G.ev(`return !document.querySelector('#relPage [data-release-status]')`),'the listener sees no counts');
  // E83: the aanhang listens all the way through in the app: one person.
  await G.click('#relPage ak-preview [data-listen]');
  check(await G.until(`return document.getElementById('recAudio')?.currentTime>0`, 8000), 'the aanhang plays the release');
  check(await A.until(`return (await (await fetch('/api/releases/${rel.id}')).json()).listened===1`, 20000), 'one person listened, counted for the band');
  check(await G.ev(`return !document.querySelector('#relPage [data-release-status]')&&(await (await fetch('/api/releases/${rel.id}')).json()).listened===undefined`), 'the aanhang still gets no count');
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
  check(await A.ev(`return !/\\bcover\\b/i.test(document.querySelector('#bRelList [data-release="${rel.id}"]').innerText)`),'the band list does not call an unmarked original a cover');
  check(await A.ev(`return /Uit sinds.*3 meldingen · 1 persoon luisterde 30 s of langer/.test(document.querySelector('#bRelList [data-release="${rel.id}"] [data-release-status]')?.textContent)&&!${PLAYCOUNT}.test(document.getElementById('bRelList').innerText+document.getElementById('relNums').innerText)&&!document.querySelector('#uitgaven .relplays,#relWeek')`),'the management row shows the notices and the one listener, no file-request count', await A.ev(`return document.getElementById('uitgaven').innerText`));
  await A.size(390,844);
  await A.go('/scene/luisteren');
  check(await A.until(`const b=document.querySelector('[data-fresh-release="${rel.id}"] [data-ls-share]');return b?.offsetWidth&&b.getBoundingClientRect().bottom<=innerHeight&&/Uit sinds.*3 meldingen/.test(document.querySelector('[data-listen=eigen] [data-release-status]')?.textContent)&&!${PLAYCOUNT}.test(document.querySelector('[data-listen=eigen]').innerText)`),'Net uit keeps Delen above the fold at 390 and Van jou shows the status without a play count');
  await shot(A,'fresh');
  // T67: Net uit is for the first week. Eight days on, the strip is gone
  // and the release stays in Van jou.
  const week=8*86400000;
  execFileSync('sqlite3',[DB,`UPDATE releases SET created_at=created_at-${week} WHERE id=${rel.id}`]);
  await A.go('/scene/luisteren');
  check(await A.until(`return !!document.querySelector('[data-listen=eigen] [data-release-status]')&&!document.querySelector('[data-fresh-release]')`),'Net uit is gone after seven days');
  execFileSync('sqlite3',[DB,`UPDATE releases SET created_at=created_at+${week} WHERE id=${rel.id}`]);
  await A.go('/band/bandpagina');
  await A.until(`return !!document.querySelector('#uitgaven [data-band-release]')`);
  await A.click('#uitgaven [data-band-release]');
  check(await A.until(`return !!document.querySelector('#releaseStart[open] [data-source=take]')`),'Band releases opens the same picker');
  await A.click('#releaseStart [data-source=take]');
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
  // T68: the whole action row. A listener of another band plays, saves,
  // recommends and shares; the band plays, saves, shares and edits.
  // An established listener band (probation keeps a new account from signing a recommendation).
  execFileSync('sqlite3',[DB,"UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Xander')"]);
  const row = want => `const a=document.querySelector('#relPage [data-release-actions]');if(!a)return false;
    const els=${JSON.stringify(['ak-preview','[data-save-release]','[data-recommend]','[data-rel-share]','[data-edit-release]'])}.map(s=>a.querySelector(s));
    return els.every((e,i)=>${JSON.stringify(want)}[i]?(()=>{if(!e?.offsetWidth)return false;const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1})():!e)
      &&document.documentElement.scrollWidth<=innerWidth+1`;
  for (const w of [390,1440]) {
    await X.size(w,w===390?844:1000); await X.go(page);
    const shown=`return [...document.querySelectorAll('#relPage [data-release-actions] > *')].map(e=>e.tagName+(e.dataset&&Object.keys(e.dataset).join('/'))+':'+e.offsetWidth)`;
    check(await X.until(row([1,1,1,1,0])),'a listener of another band: Afspelen, Bewaren, Aanraden and Delen at '+w,await X.ev(shown));
    await A.size(w,w===390?844:1000); await A.go(page);
    check(await A.until(row([1,1,0,1,1])),'the band: Afspelen, Bewaren, Delen and Bewerken at '+w,await A.ev(shown));
  }
  await X.size(1280,900);
  // T63: Releases, the release page and its share sheet in English, German
  // and French: no Dutch interface words, nothing wider than the screen.
  const DUTCH = /\b(Uit sinds|meldingen|Delen|Bewerken|Bewaren|Bewaard|Aanraden|Aangeraden|Reacties|Wie werkte mee|Uitgebracht|Geheime link|Kopiëren|Intrekken|Afspelen|Downloaden|Voor iedereen|Aanhang)\b/;
  const ua = await A.ev('return navigator.userAgent');
  for (const lang of ['en','de','fr']) {
    await A.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: lang });
    for (const w of [390,1440]) {
      await A.size(w,w===390?844:1000);
      await A.go('/band/bandpagina');
      const list = await A.until(`return document.documentElement.lang==='${lang}'&&document.querySelector('#bRelList [data-release="${rel.id}"]')?.innerText`);
      check(list && !DUTCH.test(list) && await A.ev(fits), `${lang} ${w}: the band's release list`, list);
      await A.go(page);
      const text = await A.until(`return document.documentElement.lang==='${lang}'&&document.querySelector('#relPage [data-rel-share]')&&document.querySelector('#relPage').innerText`);
      check(text && !DUTCH.test(text) && await A.ev(fits), `${lang} ${w}: the release page`, text?.match(DUTCH)?.[0] ?? text);
      await A.click('#relPage [data-rel-share]');
      const share = await A.until(`return document.querySelector('#relShare[open]')?.innerText`);
      check(share && !DUTCH.test(share) && await A.ev(`const d=document.querySelector('#relShare');return d.scrollWidth<=d.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`), `${lang} ${w}: the share sheet`, share?.match(DUTCH)?.[0] ?? share);
      await A.click('#relShare .dlga button');
      await A.until(`return !document.querySelector('#relShare[open]')`);
    }
  }
  await A.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'nl' });
  await A.size(1280,900);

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
  for(const mode of ['light','dark']){
    await G.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mode}]});
    for(const w of [390,1440]){
      await G.size(w,w===390?844:960);
      check(await G.until(`const v=document.querySelector('#relPage');if(!v)return false;
        v.scrollIntoView({block:'start'});return v.querySelectorAll('svg.relwave path[d]').length===1&&v.querySelector('.relTimeline [data-pin]')&&
        v.querySelector('[data-release-day]')?.dateTime?.slice(0,10)!=='${DAY}'&&!!v.querySelector('[data-release-day]')&&
        !!document.querySelector('#scTabs [data-tab=luisteren].on')&&!v.querySelector('[data-at-now],#relPublic')&&
        document.documentElement.scrollWidth<=innerWidth+1`,3000),mode+' '+w+' one waveform and the publication date in Luisteren');
      if(SHOTS)await G.shot(`${SHOTS}/release-discussion-${mode}-${w}.png`);
    }
  }
  await G.send('Emulation.setEmulatedMedia',{features:[]});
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
  await Y.go(page);
  check(await Y.until(`return document.getElementById('relGone')`, 8000), 'a blocked band gets the not-found page');
  check((await Y.ev(req('GET', `/api/releases/${rel.id}`))).status === 404, 'and a 404');
  const V = await newPage(BASE);
  await V.send('Page.navigate', { url: BASE + '/' });
  await sleep(400);
  const out = await V.ev(req('GET', `/api/releases/${rel.id}`));
  check(out.status !== 200 && !JSON.stringify(out.j ?? '').includes('Lantaarn'), 'signed out: no release', out.status);
  check((await V.ev(`return (await fetch('/p/uitgaveband/r/${rel.id}')).status`)) === 404, 'no public page for it');

  // An established publisher. Probation itself has a separate fixture.
  execFileSync('sqlite3',[DB,"UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Anna')"]);
  // A change on the song reaches a release even when the editor was closed.
  const path='/api/songs/'+song.j.id;
  const beforeWork=(await A.ev(req('GET',path))).j;
  const own=await A.ev(req('PATCH',path,{base:beforeWork.rev,work:'own',makers:'De Bogen'}));
  check(own.status===200&&own.j.work==='own','writers set once at the song');
  if(own.status===200){
    check((await A.ev(req('PUT','/api/band/releases/'+rel.id,{audience:'public',rights:true,download:true}))).status===200,'a confirmed original can be downloaded');
    const before=(await A.ev(req('GET','/api/releases/'+rel.id))).j;
    check(before.audience==='public'&&before.download,'the release inherits the song declaration');
    const cover=await A.ev(req('PATCH',path,{base:own.j.rev,work:'cover',makers:'Ochtendzon'}));
    check(cover.status===200&&cover.j.work==='cover','correcting the attribution on the song');
    const after=(await A.ev(req('GET','/api/releases/'+rel.id))).j;
    check(after.audience==='scene'&&after.cover_only&&!after.download&&!after.allow_download&&after.work==='cover','the corrected cover leaves public access and disables downloads',after);
    check((await A.ev(req('PATCH',path,{base:own.j.rev,work:'own',makers:'De Bogen'}))).status===409,'a stale answer cannot reopen the public release');
    check(!(await G.ev(`return (await fetch('/api/releases/${rel.id}/download')).ok`)),'the old download URL also closes');
    // T69: the share sheet says so only for a cover, and offers the private way.
    await A.go(page);
    await A.until(`return !!document.querySelector('#relPage [data-rel-share]')`);
    await A.click('#relPage [data-rel-share]');
    check(await A.until(`const d=document.querySelector('#relShare[open]');return d?.innerText.includes('Dit is een cover.')&&!!d.querySelector('#relSecret')&&!d.querySelector('#relEmbed')`),'a cover song\'s share sheet carries the honest cover line and the geheime link');
    await A.click('#relShare .dlga button');
  }

  // ----- correct and withdraw in place -----
  await A.go(page);
  check(await A.until(`return !!document.querySelector('#relPage [data-release-actions] [data-edit-release]')`),'a lid can edit on the release itself');
  await A.click('[data-edit-release]');
  await A.until(`return !!document.querySelector('#relDlg[open] [name=title]')`);
  check(await A.ev(`const d=document.querySelector('#relDlg');return d.querySelector('#rsAsk').hidden&&!d.querySelector('#rsWork').hidden&&/Cover/.test(d.querySelector('#rsWork').innerText)`),
    'editing a release of a declared song does not ask the work question again');
  await A.type('#relDlg [name=title]','Lantaarn in de zaal');
  await A.click('#relSave');
  check(await A.until(`return location.pathname.endsWith('${page}')&&document.querySelector('#relTitle')?.textContent==='Lantaarn in de zaal'&&!document.querySelector('#relDlg[open]')`),'title edit keeps the release open');
  await A.click('[data-edit-release]');
  await A.until(`return !!document.querySelector('#relDlg[open] [data-withdraw-release]')`);
  await A.click('#relDlg [data-withdraw-release]');
  await A.click('#relDlg [data-withdraw-release]');
  check(await A.until(`return document.querySelector('#relGone [data-reissue]')&&/ingetrokken door/i.test(document.querySelector('#relGone').innerText)&&!document.querySelector('#relPage')`),'the artist can reissue a withdrawn release');
  await A.click('[data-reissue]');
  check(await A.until(`return document.querySelector('#relDlg[open] [name=title]')?.value==='Lantaarn in de zaal'`),'reissuing starts with the withdrawn title');
  await A.click('#relDlg [data-rel=no]');
  await X.go(page);
  check(await X.until(`return /ingetrokken door/i.test(document.querySelector('#relGone')?.innerText)&&!!document.querySelector('#relGone a')&&!document.querySelector('[data-reissue],#relPage')`),'a listener gets a withdrawal message and no source');
  await G.go('/scene/bands/1');
  check(await G.until(`return document.getElementById('tCardName')||document.querySelector('.tkpanel')`, 8000) && !(await G.ev(`return !!document.querySelector('#tCardReleases')`)), 'and from the band page for the aanhang');
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`return document.querySelector('#rMain button[data-release-take]:not([disabled])')&&!document.getElementById('rReleased')`, 10000), 'the take can be released again');
  await sourceAccess('withdrawal');
  // Reserve the withdrawn take again, without showing it to the previous audience.
  await A.size(390,844);
  await A.click('#rMain [data-release-take]');
  check(await A.until(`return document.querySelector('#relDlg[open] [name=when][value=schedule]')`), 'a new release offers scheduling after loading suggestions');
  await A.click('#relDlg [name=when][value=schedule]');
  check(await A.ev(`const e=document.querySelector('#relPlan input');if (!e?.offsetWidth) return false;
    const d=new Date(Date.now()+86400000); e.value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);return true`), 'a local release time');
  const atDraft=await A.ev(`return document.querySelector('#relPlan input').value`);
  await A.click('#relDlg [data-rel=no]');
  check(await A.until(`return !document.querySelector('#relDlg')`),'closing a scheduled draft saves the local time');
  await B.size(1440,900);
  await B.go('/scene/luisteren');
  await B.click(start);
  check(await B.until(`return !!document.querySelector('#releaseStart [data-resume]')`),'another member sees the planned release');
  await B.click('#releaseStart [data-resume]');
  check(await B.until(`return document.querySelector('#relPlan input')?.value===${JSON.stringify(atDraft)}&&document.querySelector('#relDlg [name=when][value=schedule]')?.checked&&!document.querySelector('#relDlg [name=rights]')?.checked`),'time, but no rights consent, carries over');
  await B.click('#relSave');
  check(await B.until(`const d=document.querySelector('#relDone[open]');return /staat klaar voor.*[0-9][0-9]:[0-9][0-9]/.test(d?.innerText)&&d.querySelector('[data-done-secret].pri')?.offsetWidth`),'a scheduled release names the moment and offers a secret link');
  await shot(B,'scheduled');
  check(await B.until(`return !(await (await fetch('/api/band/releases/drafts')).json()).length`),'publishing consumes the draft');
  await A.size(1280,900);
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
      !!document.querySelector('#relPage ak-preview')&&!!document.querySelector('#relPage svg.relwave path[d]')&&!document.querySelector('.liveChat')`),w+' fan opens a video release and can also choose sound only');
    check(await G.ev(`return (await fetch('${film.video}',{headers:{Range:'bytes=0-7'}})).status===206&&!(await fetch('/api/media/${videoID}')).ok`),w+' release access does not expose the original');
    if(SHOTS) await G.shot(`${SHOTS}/release-video-${w}.png`);
  }
  check((await A.ev(req('PUT','/api/band/releases/'+film.id,{state:'withdrawn'}))).status===200,'withdraw a video release');
  check(await G.ev(`return (await fetch('${film.video}')).status===404&&(await fetch('${film.audio}')).status===404`),'withdrawing closes both players');
  // A finished studio file never has to pass through the take ladder.
  await A.send('Page.bringToFront');
  const studio=await A.ev(req('POST','/api/songs',{body:'Title: Lichtjaar\n\n[Intro]\nC G\n'}));
  const declaration=await A.ev(req('PATCH','/api/songs/'+studio.j.id,{base:studio.j.rev,work:'own',makers:'De Bogen'}));
  check(declaration.status===200,'declare the song once');
  check((await X.ev(req('PUT','/api/scene/follow/1',{on:true}))).status===200,'an independent follower');
  // T64: the aanhang stops following on the band page; the next release
  // then rings nobody's bell there, while a follower still hears of it.
  await G.send('Page.bringToFront'); await G.size(1440,900);
  await G.go('/scene/bands/1');
  check(await G.until(`return document.querySelector('#tCardFollow [data-aanhang-follow][aria-pressed=true]')?.textContent.includes('Niet meer volgen')`),'the aanhang can stop following on the band page');
  await G.click('#tCardFollow [data-aanhang-follow]');
  check(await G.until(`return !!document.querySelector('#tCardFollow [data-aanhang-follow][aria-pressed=false]')`),'the aanhang no longer follows the band');
  await A.send('Page.bringToFront');
  let firstMaster=null;
  for(const later of [false,true]){
    await A.size(later?1440:390,later?1000:844);
    await A.go('/scene/luisteren');
    await A.click(start);
    check(await A.until(`return !!document.querySelector('#releaseStart [data-source=file]')`),'Bestand in the chooser');
    if(!later){
      check(await A.ev(`const i=document.querySelector('#releaseStart input[type=file]'),dt=new DataTransfer();
        dt.items.add(new File(['bad'],'track.txt',{type:'text/plain'}));i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));
        return /wav.*flac.*mp3.*m4a/i.test(document.querySelector('#releaseStart [role=status]').innerText)&&i.files.length===0;`),
        'an unsupported file explains which formats work and allows another choice');
    }
    await A.click('#releaseStart [data-source=file]');
    // The server installed the last byte, but the tab lost its reply.
    // Retry must still release that same recording.
    if(later)await A.ev(`const send=window.fetch;
      window.fetch=async (input,init)=>{
        const url=new URL(input.url||input,location.href);
        const r=await send(input,init);
        if(r.ok&&url.pathname.endsWith('/complete')&&url.pathname.includes('/recordings/')){
          window.fetch=send;window.completedMaster=Number(url.pathname.split('/').at(-2));
          throw TypeError('response lost');
        }
        return r;
      }`);
    await A.ev(`${MAKE_WAV}
      const i=document.querySelector('#releaseStart input[type=file]'),dt=new DataTransfer();
      dt.items.add(new File([b],'01 - Lichtjaar (master) 24bit.wav',{type:'audio/wav'}));
      i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
    check(await A.until(`const d=document.querySelector('#relDlg[open]');return d?.querySelector('[name=title]')?.value==='Lichtjaar'
      && +d.querySelector('[name=song_id]')?.value===${studio.j.id}`,10000),
      'the master has the clean title and exact song');
    // T66: a band's uploaded file is a studio master; Meer says so before saving.
    check(await A.ev(`const d=document.querySelector('#relDlg[open]');return d.querySelector('[name=kind]').value==='studio'&&/Studio/.test(d.querySelector('#relMore summary small')?.textContent)`),
      'Meer (folded): the kind derived from an uploaded file is Studio',
      await A.ev(`const d=document.querySelector('#relDlg[open]');return [d.querySelector('[name=kind]').value,d.querySelector('#relMore summary small')?.textContent]`));
    await A.click('#relDlg [name=aud][value=aanhang]');
    if(later){
      check(await A.until(`return !!document.querySelector('#relDlg [data-retry]:not([hidden])')`,10000),'interrupted master offers retry');
      await A.click('#relDlg [data-retry]');
      await A.click('#relDlg [name=when][value=schedule]');
    check(await A.ev(`const d=new Date(document.querySelector('#relPlan [name=release_at]').value);
      return d.getDay()===5&&d.getHours()===20&&!d.getMinutes()&&+d>Date.now()&&+d<Date.now()+8*86400000&&document.querySelectorAll('#relDlg [name=when]:checked').length===1`),
      'one scheduling choice pre-fills the next Friday at eight in local time');
      await A.ev(`const d=new Date(Date.now()+86400000),e=document.querySelector('#relDlg input[type=datetime-local]');
        e.value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);e.dispatchEvent(new Event('input',{bubbles:true}))`);
    }
    await A.until(`return !!document.querySelector('#relSave:enabled')`,10000);
    check(await A.until(`const c=document.querySelector('#relDlg [data-source-preview] canvas');
      return c?.offsetWidth&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((n,i)=>i%4===3&&n>0)`,10000),
      'the measured master has a real waveform before play');
    if(SHOTS)await A.shot(SHOTS+'/release-master-'+(later?'1440':'390')+'.png');
    await A.click('#relSave');
    check(await A.until(`return document.querySelector('#relDone[open]')?.innerText.includes('Lichtjaar')`,12000),'the confirmation names the released master');
    await A.click('#relDone [data-done-close]');
    const master=await A.until(`return (await (await fetch('/api/band/releases')).json()).releases?.find(x=>x.title==='Lichtjaar'&&!!x.release_at===${later})`,12000);
    check(master?.recording&&master.song_id===studio.j.id&&master.work==='own'&&master.include_followers,'file released with the song attribution',master);
    check(master?.kind==='studio','the uploaded file is stored as a Studio release',master?.kind);
    if(!master)break;
    if(later)check(master.recording===await A.ev('return window.completedMaster'),'retry reuses the completed studio upload');
    const source='/api/recordings/'+master.recording, link='/api/releases/'+master.id;
    const original=(await A.ev(req('GET',source))).j;
    check(original?.master&&original.release_master&&original.state==='published'&&original.origin==='studio'&&original.kind==='home'&&original.song===studio.j.id&&!original.take&&!original.aanhang&&!original.band_page&&!original.hub,'Studio Master stays with the band');
    check(original?.chapters?.length===1&&original.chapters[0].song===studio.j.id&&original.chapters[0].end===12,
      'the studio file plays as one complete recording in the song’s Opnames panel');
    for(const listener of [G,X]){
      check((await listener.ev(req('GET',link))).status===(later?404:200),'release only after the chosen time');
      const status=await listener.ev(`return (await fetch('${link}/audio',{headers:{Range:'bytes=0-7'}})).status`);
      check(status===(later?404:206),'the release player obeys the time gate',status);
      check(await listener.ev(`return !(await fetch('${source}')).ok&&!(await fetch('${source}/audio')).ok`),'listeners cannot read the master');
    }
    await A.go('/opnames/'+master.recording);
    const masterHead='#rMain .rhead h2';
    check(await A.until(`const h=document.querySelector('${masterHead}');return h?.querySelector('.rkind')?.innerText.includes('Studio')&&/Master/.test(h.innerText)&&!/Thuisopname/.test(h.innerText)`),
      'the studio origin and master label agree',await A.ev(`return [...document.querySelectorAll('#rMain h2')].map(h=>h.innerText)`));
    await shot(A,later?'master-plan-preview':'master-preview',masterHead);
    if(later)continue;
    firstMaster=master;
    const bell=async P=>{await P.send('Page.bringToFront');await P.go('/scene');await P.click('#noticeBtn');
      await P.until(`return !!document.querySelector('.ntl')`);await sleep(300);return P.ev(`return [...document.querySelectorAll('.ntl li')].some(l=>l.textContent.includes('Lichtjaar'))`)};
    check(await bell(X),'a follower gets the bell notice for the new release');
    check(!(await bell(G)),'after Niet meer volgen the aanhang gets no bell notice for it');
    await A.send('Page.bringToFront');
    // T65: the origin label agrees between the Opnames list and the page.
    const pageKind=await A.ev(`return document.querySelector('${masterHead} .rkind')?.innerText.trim()`);
    await A.go('/opnames/liedje/'+studio.j.id);
    const listed=`const p=document.querySelector('#rSongPane');const dot=p&&[...p.querySelectorAll('.gl-dot')].find(d=>d.dataset.dot?.startsWith('${master.recording}:'));
      const link=p?.querySelector('a.sr-o[href^="/opnames/${master.recording}"]');return {dot:dot?.getAttribute('aria-label')??'',chip:link?.closest('li')?.querySelector('[data-master]')?.innerText??''}`;
    check(await A.until(`const r=(()=>{${listed}})();return r.dot.includes(${JSON.stringify(pageKind)})&&/master/i.test(r.dot)&&/Master/.test(r.chip)&&r`),
      'the song\'s list in Opnames names the same origin as the page, and Master',[pageKind,await A.ev(listed)]);
    // T40 V3: the released file is the song's Master in its Opnames panel.
    for(const w of [390,1440]){
      await A.size(w,w===390?844:1000);
      await A.go('/liedjes/'+studio.j.id);
      await A.until(`return !!document.querySelector('#sInfo')?.offsetWidth`);
      await sources(A);
      check(await A.until(`const a=document.querySelector('#inspB #sRecs a[href^="/opnames/${master.recording}"]');const chip=a?.closest('li')?.querySelector('[data-master]');
        return chip?.offsetWidth>0&&/Master/.test(chip.innerText)&&chip.getBoundingClientRect().right<=innerWidth+1`),'a lid finds the released file as Master in the song\'s Opnames at '+w);
    }
    // T68: the generated cover when the band picked no image.
    await A.go('/scene/bands/1/r/'+master.id);
    check(await A.until(`const c=document.querySelector('#relPage .relcov.relart');return c?.offsetWidth>0&&c.innerText.includes('Lichtjaar')&&!document.querySelector('#relPage img.relcov')`),'a release without a picture shows the generated cover with its title');
    check(await A.ev(`return /·\\s*Studio\\b/.test(document.querySelector('#relPage .relheading p.small')?.innerText??'')`),'the release page names the uploaded file Studio',
      await A.ev(`return document.querySelector('#relPage .relheading p.small')?.innerText`));
    // T65: the fan and a member of another band never open the source.
    for(const P of [G,X]){
      await P.send('Page.bringToFront');
      await P.go('/opnames/'+master.recording);
      check(await P.until(`return !!document.querySelector('.view.active')&&!/Lichtjaar/.test(document.querySelector('#rMain')?.innerText??'')&&!document.querySelector('audio[src*="/recordings/${master.recording}"]')`)&&
        !(await P.ev(`return (await fetch('/api/recordings/${master.recording}')).ok||(await fetch('/api/recordings/${master.recording}/audio')).ok`)),
        (P===G?'the aanhang':'a member of another band')+' cannot open the released file in Opnames',await P.ev('return location.pathname+" "+document.querySelector(".view.active")?.id'));
    }
    await A.send('Page.bringToFront');
  }
  // T40 V3, lids only: an invaller (Bas, moved to invaller here) gets no Master.
  if(firstMaster){
    execFileSync('sqlite3',[DB,"UPDATE members SET tier='invaller' WHERE display_name='Bas' AND workspace_id=1"]);
    await B.send('Page.bringToFront'); await B.size(1440,900);
    check(!(await B.ev(`return (await fetch('/api/recordings/${firstMaster.recording}')).ok`)),'an invaller cannot fetch the released file');
    await B.go('/opnames/'+firstMaster.recording);
    check(await B.until(`return !!document.querySelector('.view.active')&&!/Lichtjaar/.test(document.querySelector('#rMain')?.innerText??'')&&!document.querySelector('audio[src*="/recordings/${firstMaster.recording}"]')`),'an invaller cannot open it in Opnames');
    await B.go('/liedjes/'+studio.j.id);
    const opened=await B.until(`return !!document.querySelector('#sInfo')?.offsetWidth`)&&await sources(B).then(()=>true,()=>false);
    check(!opened||await B.until(`return document.querySelector('#inspB #sRecs')?.textContent.length>0&&!document.querySelector('#inspB #sRecs a[href^="/opnames/${firstMaster.recording}"],#inspB #sRecs [data-master]')`),
      'an invaller sees no Master in the song\'s Opnames');
  }
  finish();
} catch (e) { finish(e) }
