// Browser test of the one session page (band leader, 16 Dec 2026; UX §4d "The night page"): every entry lands on the night's page
// (/opnames/sessie/{night}) with the right publisher's group highlighted; the page is the night's header, its
// whole recording and every take grouped by who published it; Bewerken switches the same page into the
// editor in place (Klaar back, a deep link for edit mode); on a phone the takes come first, the recording
// one line until tapped, editing the full window; aanhang has no Bewerken; a recording without a night
// still opens. Also the library's Sessies header (16 Dec):
// the recording's facts and Bekijken + Bewerken on the header, no sub-lines.
// usage: node test/e2e/nightpage.mjs <baseURL> <invite (new band)> <invite2 (same band, direct)>
import { sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const DAY = '2026-12-05';
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS; // optional folder for screenshots

// A short WAV (mono, 22 kHz): talk, a song, silence, talk, a song.
const MAKE_WAV = `
  const rate=22050, sec=130, n=rate*sec, data=new Int16Array(n);
  let seed=7; const r=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32};
  const put=(i,v)=>{data[i]=Math.max(-32767,Math.min(32767,Math.round(v*32767)))};
  const chords=[[110,138.6,164.8],[98,123.5,146.8],[87.3,110,130.8],[82.4,103.8,123.5]];
  const music=(a,b)=>{for(let i=a*rate;i<b*rate;i++){const t=i/rate,ch=chords[Math.floor(t/2)%4];let s=0;
    for(const f of ch)for(let h=1;h<=4;h++)s+=0.05/h*Math.sin(2*Math.PI*f*h*t);
    const bt=t%0.5;s+=bt<0.12?Math.exp(-bt*30)*(0.35*Math.sin(2*Math.PI*55*bt)+0.25*(r()*2-1)):0;put(i,s)}};
  const talk=(a,b)=>{let i=a*rate;const end=b*rate;while(i<end){const syl=3+Math.floor(r()*6);
    for(let k=0;k<syl&&i<end;k++){const len=Math.round((0.1+r()*0.15)*rate),f0=100+r()*80,amp=0.15+r()*0.2;let ph=0;
      for(let j=0;j<len&&i+j<end;j++){const env=Math.sin(Math.PI*j/len)**2;ph+=f0/rate;put(i+j,amp*env*(2*(ph%1)-1)*0.6)}
      i+=len+Math.round((0.04+r()*0.08)*rate)}
    i+=Math.round((0.3+r()*0.6)*rate)}};
  const quiet=(a,b)=>{for(let i=a*rate;i<b*rate;i++)put(i,(r()*2-1)*0.0003)};
  talk(0,15); music(15,65); quiet(65,72); talk(72,80); music(80,130);
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  window.__wav=new File([b],'avond.wav',{type:'audio/wav',lastModified:Date.parse('${DAY}T21:00:00')});`;
const pick = `const dt=new DataTransfer();dt.items.add(window.__wav);const i=document.querySelector('#rFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`;
const post = (path, body, method = 'POST') => `return (await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})})).json()`;
// The path without the band's /b/{slug} prefix, and the query.
const path = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const qp = k => `new URLSearchParams(location.search).get(${JSON.stringify(k)})`;

// invite (tiers.mjs): the lid A picks a tier in Band → Leden and makes a link; who joins asks; the approver lets them in.
async function invite(A, approver, P, tier, name) {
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
  await approver.send('Page.bringToFront');
  await approver.go('/band/leden');
  await approver.until(`return [...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`);
  await approver.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await P.send('Page.bringToFront');
  // The approval reloads the joiner's page into the band (main.ts welcome, location.assign): wait for
  // that page, or a page opened next is replaced by it under load.
  await P.until(`return location.pathname.startsWith('/b/')&&document.body.dataset.ready==='1'&&document.getElementById('who')?.textContent.includes(${JSON.stringify(name)})`, 12000);
}

// Upload the WAV for DAY (the form picks the day's event), link its chapters to the setlist, publish them all with a line.
async function uploadAndPublish(P, event, text, helper) {
  await P.send('Page.bringToFront');
  await P.go('/opnames?dag=' + DAY);
  await P.until(`return document.getElementById('rFile')`);
  await P.ev(MAKE_WAV); await P.ev(pick);
  if (!await P.until(`const f=document.getElementById('rForm');return f&&!f.querySelector('[type=submit]').disabled&&+f.querySelector('[name=event]').value===${event.id}`))
    throw new Error('upload form did not select the planned event ' + event.id);
  // Start the assignment scenario with the editor open. On loopback the
  // upload can finish before openRec has selected the recording, leaving
  // the listening page open. Let the initial read land before /complete.
  await P.ev(`
    const original=fetch;
    const opened=new Promise(resolve=>window.openedRecording=()=>{window.fetch=original;resolve()});
    window.fetch=async (url,opt)=>{
      if(typeof url==='string' && url.endsWith('/complete')) await opened;
      return original(url,opt);
    };
  `);
  await P.click('#rForm [type=submit]');
  const id = await P.until(`const m=/\\/opnames\\/(\\d+)/.exec(location.pathname);return m&&+m[1]`, 8000);
  await P.ev('window.openedRecording()');
  if (!id) throw new Error('recording did not open after submit');
  const an = await P.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state==='draft'&&r.chapters.length===2&&r.peaks?.length&&r`, 60000);
  if (!an) throw new Error('analysis: ' + JSON.stringify(await P.ev(`const r=await (await fetch('/api/recordings/${id}')).json();return [r.state,r.chapters,r.event]`)));
  if (an.event !== event.id || !an.setlist) throw new Error('missing event or setlist: ' + JSON.stringify([an.event, an.setlist]));
  if (!await P.until(`return !document.getElementById('recEd').hidden && document.querySelectorAll('#reSide .re-segs [data-si]').length>=2 && !!document.querySelector('[data-e=assign]:not([hidden])')`, 10000))
    throw new Error('editor not ready for assignment: ' + await P.ev('return location.pathname'));
  // A helper change refreshes the open recording without changing its
  // chapter list. Hold the setlist response until that refresh has landed.
  if (helper) {
    await P.ev(`
      const original=fetch;
      window.fetch=async (url,opt)=>{
        const result=await original(url,opt);
        if(!window.releaseAssignment && url==='/api/setlists/${an.setlist}') await new Promise(resolve=>window.releaseAssignment=resolve);
        if(url==='/api/recordings/${id}' && opt?.method==='GET' && (await result.clone().json()).helpers?.includes(${helper})) {
          requestAnimationFrame(()=>window.sawHelper=true);
        }
        return result;
      };
    `);
  }
  await P.click('[data-e=assign]');
  if (helper) {
    await P.until('return !!window.releaseAssignment');
    await P.ev(post(`/api/recordings/${id}/helpers`,{members:[helper]},'PUT'));
    check(await P.until('return window.sawHelper'), 'the active recording refreshes during setlist assignment');
    await P.ev('window.releaseAssignment()');
  }
  const rec = await P.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.chapters[0]?.song&&r.chapters[1]?.song&&r`, 8000);
  if (!rec?.rev) throw new Error('assign: ' + JSON.stringify(await P.ev(`return (await (await fetch('/api/recordings/${id}')).json()).chapters`)));
  if (helper) await P.ev(post(`/api/recordings/${id}/helpers`,{members:[]},'PUT'));
  await P.click('[data-e=done]');
  await P.until(`return document.getElementById('recEd').hidden`);
  await P.ev(post(`/api/recordings/${id}/publish`, { rev: rec.rev, text, post: true }));
  const takes = await P.until(`const r=await (await fetch('/api/recordings')).json();const t=r.filter(x=>x.take&&x.uploader===${rec.uploader});return t.length===2&&t`, 60000);
  return { id, rec, takes, batch: takes[0].batch };
}

try {
  const A = await newPage(BASE), B = await newPage(BASE), G = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  for (const P of [A, B, G]) await P.size(1440, 900);
  await A.go('/liedjes');
  const s1 = await A.ev(post('/api/songs', { body: 'Title: Avondlied\n\n[Couplet]\nC G\nDe avond valt\n\n[Refrein]\nF G\nZing nog even mee\n' }));
  const s2 = await A.ev(post('/api/songs', { body: 'Title: Nachtlied\n\n[Intro]\nAm F\n' }));
  const set = await A.ev(post('/api/setlists', { name: 'Avondset', items: [{ song: s1.id }, { song: s2.id }] }));
  const ev = await A.ev(post('/api/planner/events', { day: DAY, part: 'avond', kind: 'repetitie', start: '20:00', place: 'Zolder', setlist: set.id }));
  // I09: a plain night link lands on the evening; ?deel=opnames opens its recordings side by side, this page.
  const NIGHT = `n${DAY}_avond_${ev.id}`;
  // One night, two publishers: Anna and Bas each recorded it and published both songs.
  const a = await uploadAndPublish(A, ev, 'Anna haar opname', await B.ev(`return (await fetch('/api/me').then(r=>r.json())).id`));
  const b = await uploadAndPublish(B, ev, 'Bas zijn opname');
  check(a.batch > 0 && b.batch > 0 && a.batch !== b.batch, 'two publishers, two batches of the same night', { a: a.batch, b: b.batch });
  check((await B.ev(`return (await (await fetch('/api/sessies/${a.batch}')).json()).night`)) === NIGHT, 'the batch names its night (the API)');
  const aTake = a.takes.find(t => t.song === s2.id), bTake = b.takes.find(t => t.song === s1.id);
  const onNight = (P, group = 0) => P.until(`return ${path}==='/opnames/sessie/${NIGHT}'&&${group ? `${qp('groep')}==='${group}'&&document.querySelector('#rnTakes .rl-bg.hi[data-batch="${group}"]')&&document.querySelectorAll('#rnTakes .rl-bg.hi').length===1` : 'true'}&&document.querySelector('#rnHead .rl-night')`, 8000);
  const why = P => P.ev(`return [${path}+location.search, [...document.querySelectorAll('#rnTakes .rl-bg')].map(g=>g.dataset.batch+(g.classList.contains('hi')?'*':'')), !!document.querySelector('#rnHead .rl-night')]`);

  // ----- the avondstrook on the date page (K27 step 2): Erna opens with the evening as a strip -----
  // Bas aligned his Avondlied take (Meespelen): Couplet from 0 s, Refrein from 20 s. Seeded through the alignment API.
  const aligned = await B.ev(`const l=await (await fetch('/api/songs/${s1.id}/alignments')).json();
    const it=l.items.find(i=>i.source==='t${bTake.id}')||l.items.find(i=>i.source.startsWith('take:${b.id}:'));if(!it)return {error:'no source',items:l.items.map(i=>i.source)};
    const r=await fetch('/api/songs/${s1.id}/alignments',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},
      body:JSON.stringify({source:it.source,rev:it.rev,song_rev:it.song_rev,signature:it.signature,blocks:[{seq:0,start:0,lines:[]},{seq:1,start:20,lines:[]}]})});
    return {status:r.status,source:it.source,body:r.ok?'':await r.text()}`);
  check(aligned?.status === 200, 'setup: Bas\'s take of Avondlied is aligned (Couplet, Refrein)', aligned);
  await B.go(`/afspraak/${ev.id}?fase=erna`);
  const strip = `document.querySelector('#vAfspraak .af-strook')`;
  check(await B.until(`const s=${strip};return s&&!s.hidden&&!!s.querySelector('.sk.sk-h')&&s.querySelectorAll('.sk-lanes span').length===2&&s.querySelectorAll('.sk-b[data-strook-play]').length>=4`, 12000),
    'Erna: the avondstrook, songs as blocks, the two recordings of the night as two lanes', await B.ev(`const s=${strip};return s&&[s.hidden,s.querySelectorAll('.sk-b').length,s.querySelectorAll('.sk-lanes span').length]`));
  check(await B.ev(`const s=${strip},t=document.querySelector('#vAfspraak [data-b=takes]');return s.getBoundingClientRect().bottom<=t.getBoundingClientRect().top+1&&[...s.querySelectorAll('.sk-b b')].some(b=>b.textContent==='Avondlied')`), 'the strip comes before the takes and names the songs');
  check(await B.ev(`const s=${strip};return s.scrollWidth<=s.clientWidth+1&&document.getElementById('vAfspraak').scrollWidth<=document.getElementById('vAfspraak').clientWidth+1`), 'the strip fits the page width at 1440');
  await B.click(`#vAfspraak .af-strook .sk-b[data-strook-play^="take:"]`);
  check(await B.until(`const au=[...document.querySelectorAll('audio')].find(a=>!a.paused);return !!au&&!!document.querySelector('#vAfspraak .sk-b.sk-on')&&!document.querySelector('#vAfspraak .sk-head').hidden`, 8000), 'a tap on a block plays that take, the play head runs over the strip');
  if (SHOTS) await B.shot(`${SHOTS}/strook-1440.png`);
  // W43 (W51 affordance walk): a song block answers the mouse, and the Kladblok card is no control of its own.
  {
    const c = await B.ev(`const b=document.querySelector('#vAfspraak .af-strook .sk-b[data-strook-play]:not(.sk-on)');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,before:getComputedStyle(b).filter}`);
    await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
    await sleep(150);
    const after = await B.ev(`const b=document.querySelector('#vAfspraak .af-strook .sk-b[data-strook-play]:not(.sk-on)');return {filter:getComputedStyle(b).filter,shadow:getComputedStyle(b).boxShadow,hover:b.matches(':hover')}`);
    check(after.hover && after.filter !== c.before && /brightness/.test(after.filter), 'W43: a song block on the strip answers on hover', { c, after });
    if (SHOTS) await B.shot(`${SHOTS}/w43-strook-hover-1440.png`);
    await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    const pad = await B.ev(`const k=document.querySelector('#vAfspraak #kladblok');return k&&{onclick:k.onclick===null,cursor:getComputedStyle(k).cursor,tab:k.tabIndex,role:k.getAttribute('role')}`);
    check(pad && pad.onclick && pad.cursor !== 'pointer' && pad.tab < 0 && !pad.role, 'W43: the Kladblok card is no control of its own (its lines and Schrijven are the buttons)', pad);
  }
  // Section chips of the aligned take, inside its block on the wide strip; a chip plays from that section.
  const chipsOf = `[...document.querySelectorAll('#vAfspraak .af-strook .sk-chip')].filter(c=>c.closest('.sk-b')?.dataset.strookPlay==='take:${bTake.id}').map(c=>c.textContent)`;
  check(await B.until(`return ${chipsOf}.join('|')==='Couplet|Refrein'`, 10000), '1440: the aligned take shows its section chips in its block', await B.ev(`return ${chipsOf}`));
  await B.send('Runtime.evaluate', { expression: `[...document.querySelectorAll('#vAfspraak .af-strook .sk-chip')].find(c=>c.textContent==='Refrein'&&c.closest('.sk-b')?.dataset.strookPlay==='take:${bTake.id}').click()`, userGesture: true });
  check(await B.until(`const a=document.getElementById('recAudio');return !a.paused&&/recordings\\/${bTake.id}\\//.test(a.src)&&a.currentTime>=19`, 10000), 'a tap on Refrein plays that take from the chorus',
    await B.ev(`const a=document.getElementById('recAudio');return [a.src,a.currentTime,a.paused]`));
  await B.ev(`for(const a of document.querySelectorAll('audio'))a.pause()`);
  await B.size(390, 844);
  await B.go(`/afspraak/${ev.id}?fase=erna`);
  check(await B.until(`const s=${strip};return s&&!s.hidden&&!!s.querySelector('.sk.sk-v')&&[...s.querySelectorAll('.sk-b')].every(b=>b.getBoundingClientRect().height>=43.5)`, 12000), 'at 390 the strip runs vertically, every block at least 44 px high');
  check(await B.ev(`const v=document.getElementById('vAfspraak');return v.scrollWidth<=v.clientWidth+1`), 'nothing scrolls sideways at 390');
  check(await B.until(`return ${chipsOf}.join('|')==='Couplet|Refrein'`, 10000), '390: the section chips sit by the aligned take\'s block', await B.ev(`return ${chipsOf}`));
  if (SHOTS) await B.shot(`${SHOTS}/strook-390.png`);
  await B.size(1440, 900);
  // The night page's Afronden tab is gone: De avond opens the date page (one Afronden, there).
  await B.go(`/opnames/sessie/${NIGHT}?deel=opnames`);
  check(await B.until(`return !!document.querySelector('#rnSession a[href$="/afspraak/${ev.id}?fase=erna"]')&&!document.querySelector('#rnSession a[href*="deel=gespeeld"]')&&!document.querySelector('#rnSession #rnCheck')`), 'the night page links De avond and has no Afronden of its own');

  // A new take in Gemist links directly to the exact block on the evening strip.
  await B.go('/vandaag');
  const missed = `#jdCatchup a[data-news=recording][href$="take=${a.takes[0].id}"]`;
  check(await B.until(`return !!document.querySelector('${missed}')`), 'a published take is in Gemist');
  await B.click(missed);
  const onDate = (P, takes) => P.until(`const q=new URLSearchParams(location.search);return ${path}==='/afspraak/${ev.id}'&&q.get('fase')==='erna'&&${JSON.stringify(takes.map(t => String(t.id)))}.includes(q.get('take'))&&document.querySelector('#vAfspraak .af-strook .sk-b.sk-on[data-strook-play="take:'+q.get('take')+'"]')`, 12000);
  check(await onDate(B, [a.takes[0]]), 'a take in Gemist lands on the evening\'s page, the strip with Anna\'s take marked', await why(B));
  await B.go(`/opnames/sessie/${NIGHT}?groep=${a.batch}`);
  check(await onNight(B, a.batch), 'the night page still shows Anna\'s group highlighted', await why(B));
  check(await B.ev(`return document.querySelectorAll('#rnTakes .rl-bg').length===2&&/Gepubliceerd door Anna/.test(document.querySelector('#rnTakes .rl-bg[data-batch="${a.batch}"] .rl-bl').textContent)&&/Bas zijn opname/.test(document.querySelector('#rnTakes .rl-bg[data-batch="${b.batch}"] .rl-bl').textContent)`), 'the takes grouped by who published them, with their line');
  check(await B.ev(`return !!document.querySelector('#rnRec .rhead h2')&&!!document.getElementById('rCanvas')&&!!document.querySelector('#rLib').offsetParent`), 'the night page: its whole recording (Bas sees his own) with the waveform, beside the library');
  // The order on desktop: header, the recording expanded, the takes.
  check(await B.ev(`const h=document.getElementById('rnHead').getBoundingClientRect(),r=document.getElementById('rnBody').getBoundingClientRect(),t=document.getElementById('rnTakes').getBoundingClientRect();return h.bottom<=r.top+1&&r.bottom<=t.top+1&&r.height>200`), 'desktop: header, then the recording expanded, then the takes');
  if (SHOTS) await B.shot(`${SHOTS}/night-1440.png`);

  // ----- the sessie card in Algemeen -----
  const alg = await B.ev(`return (await (await fetch('/api/convs')).json()).find(c=>c.kind==='channel'&&c.title==='Algemeen').id`);
  await B.go('/overleg/' + alg);
  await B.until(`return [...document.querySelectorAll('#tConv .cvcard.k-sessie a.cvctitle')].find(a=>a.getAttribute('href').includes('groep=${b.batch}'))`);
  // W42 (one word per meaning): the card names the evening, never Sessie.
  check(await B.ev(`const k=[...document.querySelectorAll('#tConv .cvcard.k-sessie .cvck')];return k.length&&k.every(x=>x.textContent.startsWith('Avond')&&!/sessie/i.test(x.textContent))`), 'the night card in Algemeen reads Avond, no Sessie', await B.ev(`return [...document.querySelectorAll('#tConv .cvcard.k-sessie .cvck')].map(x=>x.textContent)`));
  if (SHOTS) for (const on of [false, true]) {
    await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) { await B.size(w, h); await sleep(350); await B.ev(`document.querySelector('#tConv .cvcard.k-sessie')?.scrollIntoView({block:'center'})`); await sleep(100); await B.shot(`${SHOTS}/w42-avondkaart-${w}-${on ? 'dark' : 'light'}.png`) }
  }
  if (SHOTS) { await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await B.size(1440, 900); await sleep(200) }
  await B.ev(`[...document.querySelectorAll('#tConv .cvcard.k-sessie a.cvctitle')].find(a=>a.getAttribute('href').includes('groep=${b.batch}')).click()`);
  check(await onNight(B, b.batch), 'the sessie card in Algemeen lands on the night page, its publisher highlighted', await why(B));

  // ----- an old batch URL redirects -----
  await B.go('/opnames/sessie/' + b.batch);
  check(await onDate(B, b.takes), 'an old /opnames/sessie/{batch} URL opens the evening\'s page, Bas\'s take marked on the strip', await why(B));

  // ----- K27 (20 Dec): the evenings are in Agenda → Geweest; Opnames is per song. The night page stays as
  // "Alle opnames van de avond". -----
  await B.go(`/opnames/sessie/${NIGHT}?deel=opnames`);
  check(await onNight(B), 'the night page opens directly', await why(B));
  // W43 (one word per meaning, leader 23 Dec): the night is named for its afspraak, kind first and the short day
  // (*Repetitie za 5 dec*), its tab title too; nothing on the page says Sessie; Meer reads *Meer van deze avond*.
  const NAME = /^Repetitie za 5 dec( 2026)?$/;
  const w43 = `const v=document.getElementById('vRec'),h=document.querySelector('#rnHead .rl-night h2')?.textContent.trim()??'';
    return {h,title:document.title,old:(v.innerText.match(/\\bsessies?\\b/i)||[''])[0],tips:[...v.querySelectorAll('[data-tip],[aria-label]')].filter(e=>e.offsetWidth).map(e=>(e.dataset.tip||'')+' '+(e.getAttribute('aria-label')||'')).filter(t=>/\\bsessies?\\b/i.test(t)),
      back:document.querySelector('#rnSession .sessBack')?.textContent.trim(),more:document.querySelector('.view.active .objhead .objmore')?.dataset.label??''}`;
  {
    const r = await B.until(`const r=(()=>{${w43}})();return r.h&&r`, 8000);
    check(/^Repetitie za 5 dec( 2026)? · Avondset$/.test(r.h) && /^Repetitie za 5 dec( 2026)? · Avondset · Akkoord$/.test(r.title), 'W43: the night page is named for its afspraak (Repetitie za 5 dec · Avondset), its tab title too', r);
    check(!r.old && !r.tips.length && r.back === 'De avond', 'W43: no Sessie on the night page, in its text or its tips; back reads De avond', r);
  }
  await B.size(390, 844); await sleep(300);
  {
    const r = await B.until(`const r=(()=>{${w43}})();return r.more&&r`, 8000);
    const head = await B.ev(`return {t:document.querySelector('.view.active .objhead .objtitle')?.textContent.trim(),b:document.querySelector('.view.active .objhead .objback')?.dataset.tip??''}`);
    check(r.more === 'Meer van deze avond' && NAME.test(head.t) && !r.old, '390 W43: the object header names the afspraak, ⋯ is Meer van deze avond', { r, head });
    if (SHOTS) for (const on of [false, true]) {
      await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
      for (const [w, h] of [[390, 844], [1440, 900]]) { await B.size(w, h); await sleep(350); await B.ev(`scrollTo(0,0);document.querySelector('#vRec')?.scrollTo?.(0,0)`); await B.shot(`${SHOTS}/w43-night-${w}-${on ? 'dark' : 'light'}.png`) }
    }
    if (SHOTS) await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  }
  await B.size(1440, 900); await sleep(200);
  // A take line on the night page: plays in the mini player (▶) and is highlighted.
  await B.until(`return document.querySelector('#rnTakes .rl-t[data-id="${aTake.id}"] .rl-play')`);
  await B.send('Runtime.evaluate', { expression: `document.querySelector('#rnTakes .rl-t[data-id="${aTake.id}"] .rl-play').click()`, userGesture: true });
  check(await B.until(`const a=document.getElementById('recAudio');return !a.paused&&/recordings\\/${aTake.id}\\//.test(a.src)&&document.querySelector('#rnTakes .rl-t.cur[data-id="${aTake.id}"]')`, 8000), 'a take played from the library plays in the mini player, highlighted on the night page');
  await B.ev(`document.querySelector('#rnTakes .rl-t[data-id="${aTake.id}"] .rl-tn').click()`);
  check(await B.until(`return ${path}==='/opnames/${aTake.id}'&&document.querySelector('#rnHead .rl-night')&&document.querySelector('#rnTakes .rl-t.cur[data-id="${aTake.id}"]')&&document.querySelector('#rnRec .rhead h2 .tname')?.textContent==='Nachtlied'&&!document.getElementById('recAudio').paused`), 'a take opened from the library: on its night page, highlighted, still playing');
  await B.ev(`document.getElementById('recAudio').pause()`);

  // ----- "Hele opname" on a take's page: the night's recording in the same page -----
  check(await B.until(`return document.querySelector('#rnRec .rn-pick [data-a=npick][data-id="${b.id}"]')`), 'a take\'s page offers the night\'s whole recording');
  await B.click(`#rnRec .rn-pick [data-a=npick][data-id="${b.id}"]`);
  check(await B.until(`return ${path}==='/opnames/sessie/${NIGHT}'&&!${qp('rec')}&&document.getElementById('rCanvas')&&document.querySelector('#rnRec .rbadge.own')`), '"Hele opname": the recording within the night page', await why(B));

  // ----- the Sessie pill on a take -----
  await B.go('/opnames/' + aTake.id);
  await B.until(`return document.querySelector('#rnRec .rpills .tpill[data-href^="/opnames/sessie/"]')`);
  await B.ev(`document.querySelector('#rnRec .rpills .tpill[data-href^="/opnames/sessie/"]').click()`);
  check(await onNight(B, a.batch), 'the Sessie pill lands on the night page, the take\'s publisher highlighted', await why(B));

  // ----- K27: Liedjes → a song → a dot → Naar de herkomst: the night page, the take's publisher highlighted -----
  await B.go('/opnames');
  await B.until(`return document.querySelector('#rList .rs-row .gl-dot[data-dot^="${bTake.id}:"]')`);
  await B.ev(`document.querySelector('#rList .rs-row .gl-dot[data-dot^="${bTake.id}:"]').closest('.rs-row').click()`);
  await B.until(`return document.querySelector('#rSongPane .gl-big .gl-dot[data-dot^="${bTake.id}:"]')`);
  await B.ev(`document.querySelector('#rSongPane .gl-big .gl-dot[data-dot^="${bTake.id}:"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  await B.until(`return document.querySelector('#rSongPane .gl-tip a.btn[href*="/afspraak/"]')`);
  await B.click('#rSongPane .gl-tip a.btn[href*="/afspraak/"]');
  check(await onDate(B, [bTake]), 'Liedjes: Naar de herkomst of a take opens its place in the avondstrook, the take marked', await why(B));

  // ----- the planner day -----
  await B.go('/planner/' + DAY.slice(0, 7));
  await B.until(`return !!document.querySelector('#plGrid .pday')`); await B.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  await B.click(`.pday[data-day="${DAY}"] .dn`);
  await B.until(`return document.querySelector('#plRecs a.rday[href*="groep=${a.batch}"]')`);
  await B.click(`#plRecs a.rday[href*="groep=${a.batch}"]`);
  check(await onNight(B, a.batch), 'the planner day\'s sessie row lands on the night page, that group highlighted', await why(B));

  // ----- the song's Opnames panel: a take there opens on its night page -----
  await B.go('/liedjes/' + s2.id);
  await B.until(`return document.getElementById('sRecBtn') && !document.getElementById('sRecBtn').hidden`);
  await sources(B);
  await B.until(`return document.querySelector('a[href^="/opnames/${aTake.id}"]')`);
  await B.ev(`document.querySelector('a[href^="/opnames/${aTake.id}"]').click()`);
  check(await B.until(`return ${path}==='/opnames/${aTake.id}'&&document.querySelector('#rnHead .rl-night[data-key="${NIGHT}"]')&&document.querySelector('#rnTakes .rl-t.cur[data-id="${aTake.id}"]')`), 'the song\'s Opnames: a take opens on its night page, highlighted');

  // ----- Bewerken switches the page in place; Klaar returns -----
  await B.go(`/opnames/sessie/${NIGHT}?deel=opnames`);
  const visibleEdit = `[...document.querySelectorAll('#rnHead [data-sa=edit],#rnBody [data-a=edit]')].filter(e=>e.offsetWidth)`;
  check(await B.until(`return ${visibleEdit}.length===1 && document.querySelector('#rnHead [data-sa=arch]')?.offsetWidth>0 &&
    !document.querySelector('#rList .rl-s.cur .rl-sa')?.offsetWidth`), 'the active night has a single visible edit and archive action across both panes');
  await B.ev(`${visibleEdit}[0].click()`);
  check(await B.until(`const e=document.getElementById('recEd');return ${path}==='/opnames/sessie/${NIGHT}/bewerken'&&!e.hidden&&e.parentElement?.id==='rnRec'&&document.querySelector('#rnHead .rl-night')&&document.querySelector('#rnTakes .rl-bg')&&document.getElementById('rLib').offsetParent&&!document.getElementById('rLib').closest('[inert]')&&e.getAttribute('aria-modal')==='false'`),
    'Bewerken: the same page switches into edit mode in place (night URL, header and takes stay, the library beside it)', await why(B));
  check(await B.ev(`return !!document.querySelector('#recEd #rePub')&&!!document.querySelector('#recEd #reMain')`), 'edit mode: the editor with publishing and the waveform');
  if (SHOTS) await B.shot(`${SHOTS}/night-edit-1440.png`);
  await B.click('[data-e=done]');
  check(await B.until(`return ${path}==='/opnames/sessie/${NIGHT}'&&document.getElementById('recEd').hidden&&document.getElementById('rCanvas')&&document.querySelector('#rnRec [data-a=edit]')`), 'Klaar: back to view mode on the same page');
  await B.click('#rnRec [data-a=edit]');
  check(await B.until(`return ${path}==='/opnames/sessie/${NIGHT}/bewerken'&&document.getElementById('recEd').parentElement?.id==='rnRec'&&!document.getElementById('recEd').hidden`), 'Bewerken (the recording\'s): also in place');
  await B.ev(`history.back()`);
  check(await B.until(`return ${path}==='/opnames/sessie/${NIGHT}'&&document.getElementById('recEd').hidden`), 'back leaves edit mode');
  // Deep links for edit mode.
  await B.go(`/opnames/sessie/${NIGHT}/bewerken`);
  check(await B.until(`return document.getElementById('recEd').parentElement?.id==='rnRec'&&!document.getElementById('recEd').hidden&&document.querySelector('#rnHead .rl-night')&&document.querySelector('#reMain')`), 'the edit deep link /opnames/sessie/{night}/bewerken opens the night page in edit mode');
  await B.go(`/opnames/${b.id}/bewerken`);
  check(await B.until(`return document.getElementById('recEd').parentElement?.id==='rnRec'&&!document.getElementById('recEd').hidden&&document.querySelector('#rnHead .rl-night[data-key="${NIGHT}"]')`), '/opnames/{id}/bewerken: the same page in edit mode');
  await B.go(`/opnames/sessie/${NIGHT}/bewerken`);
  check(await B.until(`return ${path}==='/opnames/sessie/${NIGHT}/bewerken'&&document.getElementById('recEd').parentElement?.id==='rnRec'&&!document.getElementById('recEd').hidden`), 'the night page in edit mode');
  await B.click('[data-e=done]');
  await B.until(`return document.getElementById('recEd').hidden`);

  // ----- a recording without a night still opens (same component, without the night's parts) -----
  {
    const T = await B.newTab();
    await T.size(1440, 900);
    await T.send('Page.addScriptToEvaluateOnNewDocument', { source: `const f0=window.fetch;window.fetch=(u,o)=>String(u).includes('night=')?Promise.resolve(new Response(JSON.stringify({rows:[],total:0,count:0,groups:{}}),{headers:{'Content-Type':'application/json'}})):f0(u,o)` });
    await T.go('/opnames/' + b.id);
    check(await T.until(`return document.querySelector('#rNight #rnRec .rhead h2')&&document.getElementById('rCanvas')&&!document.querySelector('#rnHead .rl-night')&&document.getElementById('rnTakes').innerHTML===''`), 'a recording without a night still opens (/opnames/{id}): the same page, its recording only');
    await T.click('#rnRec [data-a=edit]');
    check(await T.until(`return ${path}==='/opnames/${b.id}/bewerken'&&document.getElementById('recEd').parentElement?.id==='rnRec'`), '… and edits in place there');
    await T.click('[data-e=done]');
    await T.closeTab();
  }

  // ----- phone: the recording first, folding to one line; editing the full window -----
  await B.send('Page.bringToFront');
  await B.size(390, 844);
  await B.go(`/opnames/sessie/${NIGHT}?deel=opnames`);
  // U90: the player comes first, open; its bar folds it to one line plus the chapter waveform (U56 #15), above the takes.
  check(await B.until(`const bar=document.querySelector('#rnRec .rn-tog'),body=document.getElementById('rnBody');
    return bar&&bar.getAttribute('aria-expanded')==='true'&&getComputedStyle(body).display!=='none'&&document.getElementById('rCanvas')?.getBoundingClientRect().width>300&&document.querySelector('#rnBody .rtrans').offsetHeight>0`),
    'phone: the recording opens first, with its waveform and transport');
  check(await B.ev(`const t=document.querySelector('#rnRec .rn-tog').textContent;return /2:10/.test(t)&&/2 hoofdstukken/.test(t)`), 'phone: the bar names the length and the chapter count');
  await B.click('#rnRec .rn-tog');
  check(await B.until(`const bar=document.querySelector('#rnRec .rn-tog'),body=document.getElementById('rnBody'),t=document.getElementById('rnTakes'),w=body?.querySelector('.rwave');
    return bar&&bar.offsetParent&&w&&w.offsetHeight>0&&w.offsetHeight<100&&[...body.children].every(e=>e===w||!e.offsetHeight)&&t.getBoundingClientRect().top>w.getBoundingClientRect().bottom&&bar.getBoundingClientRect().height<70&&bar.getAttribute('aria-expanded')==='false'&&!!document.querySelector('#rnRec .rn-play').offsetParent`),
    'phone: folded, the recording is one line with play plus its waveform, above the takes', await B.ev(`return [document.querySelector('#rnRec .rn-tog')?.getBoundingClientRect().height, document.getElementById('rnTakes').getBoundingClientRect().top]`));
  if (SHOTS) await B.shot(`${SHOTS}/night-390.png`);
  await B.click('#rnRec .rn-tog');
  check(await B.until(`const body=document.getElementById('rnBody');return getComputedStyle(body).display!=='none'&&document.getElementById('rCanvas')?.getBoundingClientRect().width>300&&document.querySelector('#rnRec .rn-tog').getAttribute('aria-expanded')==='true'`), 'phone: tapping it opens the waveform again');
  if (SHOTS) await B.shot(`${SHOTS}/night-open-390.png`);
  check(await B.ev(`const visible=sel=>[...document.querySelectorAll(sel)].filter(e=>e.offsetWidth).length;
    return visible('#rNight [data-m=add]')===1 && visible('#rnHead [data-sa=edit],#rnBody [data-a=edit]')===1 &&
      !visible('#rnRec .rn-play')`),'expanded source: one photo upload, one edit action and no duplicate play shortcut');
  await B.click('#rnBody [data-a=edit]');
  check(await B.until(`const e=document.getElementById('recEd'),r=e.getBoundingClientRect();return !e.hidden&&r.left<=1&&r.width>=380&&r.top<=60&&e.getAttribute('aria-modal')==='true'&&${path}==='/opnames/sessie/${NIGHT}/bewerken'`), 'phone: edit mode is the full screen');
  if (SHOTS) await B.shot(`${SHOTS}/night-edit-390.png`);
  await B.click('[data-e=done]');
  check(await B.until(`return document.getElementById('recEd').hidden&&${path}==='/opnames/sessie/${NIGHT}'&&document.querySelector('#rnTakes .rl-bg')`), 'phone: Klaar back to the night page');
  await B.size(1440, 900);

  // ----- a photo of the evening is a pin on the strip, at the moment it was taken (K27 step 2) -----
  check(await B.ev(`return (await fetch('/api/media/clock?recording=${b.id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({start:Date.parse('${DAY}T21:00:00'),src:'start'})})).ok`), 'setup: Bas\'s recording started at 21:00 by its clock');
  await B.go(`/opnames/sessie/${NIGHT}?deel=opnames`);
  await B.until(`return document.querySelector('#rMain .malb[data-night="${NIGHT}"] [data-m=add]')`, 10000);
  await B.ev(`const c=document.createElement('canvas');c.width=640;c.height=480;const g=c.getContext('2d');g.fillStyle='#c84';g.fillRect(0,0,640,480);
    const bl=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));window.__files=[new File([bl],'zaal.jpg',{type:'image/jpeg',lastModified:Date.parse('${DAY}T21:00:30')})];
    const dt=new DataTransfer();for(const f of window.__files)dt.items.add(f);const el=document.querySelector('#rMain .malb[data-night="${NIGHT}"]');
    el.dispatchEvent(new DragEvent('dragover',{dataTransfer:dt,bubbles:true,cancelable:true}));el.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));return true`);
  await B.until(`return document.querySelectorAll('#mUp li.done').length===1`, 30000);
  await B.until(`return document.querySelector('#rMain [data-m=share]')`, 10000);
  await B.click('#rMain [data-m=share]');
  check(await B.until(`return document.querySelectorAll('#rMain .malb > .mgrid .mtile').length===1`, 10000), 'setup: the photo is shared with the band');
  await B.go(`/afspraak/${ev.id}?fase=erna`);
  check(await B.until(`const p=document.querySelector('#vAfspraak .af-strook .sk-photo[data-photo]');return !!p&&p.getBoundingClientRect().width>0`, 12000), 'the photo is a pin on the strip',
    await B.ev(`return (await (await fetch('/api/recordings/strook?night=${NIGHT}')).json()).lanes.map(l=>[l.label,l.clock,l.photos])`));
  await B.size(390, 844);
  await B.go(`/afspraak/${ev.id}?fase=erna`);
  check(await B.until(`return !!document.querySelector('#vAfspraak .af-strook .sk-v .sk-photo[data-photo]')`, 12000), '390: the photo pin on the vertical strip too');
  await B.size(1440, 900);

  // ----- aanhang: Bekijken, never Bewerken -----
  await A.ev(post(`/api/recordings/${aTake.id}/aanhang`, { on: true }, 'PUT'));
  await invite(A, A, G, 'aanhang', 'Groupie');
  await G.go(`/opnames/sessie/${NIGHT}?deel=opnames`);
  check(await G.until(`return ${path}==='/opnames/sessie/${NIGHT}'&&document.querySelector('#rnTakes .rl-t[data-id="${aTake.id}"]')&&document.querySelectorAll('#rnTakes .rl-t').length===1`), 'aanhang: the night page with only the take marked for aanhang');
  check(await G.ev(`return !document.querySelector('#rMain [data-sa=edit],#rMain [data-a=edit]')&&document.getElementById('rnRec').hidden`), 'aanhang: no Bewerken and no whole recording on the night page');
  await G.go(`/opnames/sessie/${NIGHT}/bewerken`);
  check(await G.until(`return document.querySelector('#rnHead .rl-night')`) && await G.ev(`return document.getElementById('recEd').hidden`), 'aanhang: the edit deep link does not open an editor');
  finish();
} catch (e) {
  finish(e);
}
