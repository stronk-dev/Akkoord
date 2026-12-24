// Browser test of a song's Opnames panel (the song bar's Opnames in Liedjes,
// 16 Dec): one song played at three sessions (two takes, a session shared
// whole, the uploader's own round), opened next to the song's sheet. Each line
// has the date and part of the day (to the sessie) and its pills, newest first
// with the reference and favourites on top; the buttons are aligned and inside
// the panel; the header has the title, a count and close; Esc closes it; the
// width is draggable and remembered; on a phone it is a bottom sheet.
// usage: node test/e2e/songrecs.mjs <baseURL> <invite1> <invite2> [screenshot dir] [screenshot prefix]
import { songHeader, songMenu, sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2, SHOTS = process.env.E2E_SHOTS, PREFIX = 'songrecs'] = process.argv.slice(2);
const strip = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();return {status:r.status,j:t?JSON.parse(t):null}})()`;
// 30 s at 8 kHz mono: two tones of 12 s.
const UPLOAD = (meta) => `
  const rate=8000, sec=30, n=rate*sec, data=new Int16Array(n);
  for(let i=0;i<n;i++){const t=i/rate,k=Math.floor(t/15),inSong=t%15>=1&&t%15<13;data[i]=inSong?Math.round(9000*Math.sin(2*Math.PI*(220+k*55)*t)):0}
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const rec=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({...${JSON.stringify(meta)},size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+rec.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+rec.id+'/complete',{method:'POST',headers:H});
  return rec.id;`;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1440, 900); await B.size(1440, 900);
  await A.go('/liedjes');
  const mk = async t => (await A.ev(req('POST', '/api/songs', { body: `Title: ${t}\nKey: C\nTempo: 101\nDuration: 3:10\nLink: https://open.spotify.com/track/0123456789ABCDEFGHIJKL\n\n[Couplet]\nC G\nZomaar een regel\nAm F\nNog een regel\n\n[Refrein]\nF G C\nLa la la\n` }))).j.id;
  const song = await mk('Lange avond'), other = await mk('Korte dag');
  const ff = (await A.ev(req('GET', '/api/recordings/caps'))).j?.ffmpeg;

  // Three sessions: a rehearsal (published as takes), a gig (published), a jam shared whole; and Anna's own round.
  const sessions = [
    { day: '2026-10-03', part: 'avond', kind: 'repetitie', place: 'Oefenruimte', publish: true },
    { day: '2026-11-14', part: 'middag', kind: 'optreden', place: 'Café de Zon', publish: true },
    { day: '2026-12-05', part: 'avond', kind: 'jam', place: 'Zolder', share: true },
    { day: '2026-12-12', part: 'middag', own: true },
  ];
  const takes = [], whole = [];
  let own;
  for (const s of sessions) {
    const ev = s.kind ? (await A.ev(req('POST', '/api/planner/events', { day: s.day, part: s.part, kind: s.kind, place: s.place }))).j : null;
    const meta = { name: s.kind ? `Sessie ${s.day}` : 'Eigen ronde', day: s.day, part: s.part, ...(ev ? { event: ev.id } : {}) };
    const id = await A.ev(UPLOAD(meta));
    const done = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`, 30000);
    if (!done) throw new Error('upload: ' + JSON.stringify(await A.ev(req('GET', `/api/recordings/${id}`))).slice(0, 300));
    const chapters = [{ start: 1, end: 13, title: s.own ? 'heel rustig' : '', song }, { start: 16, end: 28, title: '', song: other }];
    // A browser overview with a loud passage at recording seconds 4–7.
    const peaks = s.own ? Array.from({length: 30}, (_, i) => i >= 4 && i < 7 ? [-112,112] : [-8,8]).flat() : undefined;
    const put = (await A.ev(req('PUT', `/api/recordings/${id}`, { ...meta, state: 'draft', duration: 30, rev: done.rev, chapters, skips: [], peaks }))).j;
    if (s.own) own = id + ':' + put.chapters[0].id;
    if (s.publish && ff) {
      await A.ev(req('POST', `/api/recordings/${id}/publish`, { rev: put.rev }));
      const pubs = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();const p=(r.published||[]).filter(x=>x.take);return p.length===2&&p`, 60000);
      takes.push(pubs.find(p => p.chapter === put.chapters[0].id).take);
    }
    if (s.share) { await A.ev(req('POST', `/api/recordings/${id}/share`, { band: true, rev: put.rev })); whole.push(id) }
  }
  check(!ff || takes.length === 2, 'two takes of the song published, a session shared whole, an own round', { takes, whole });
  // The older take is the band's reference; Bas's favourite is the newer one; the older one is kept.
  if (takes.length === 2) {
    await A.ev(req('PUT', '/api/recordings/refs', { song, recording: takes[0] }));
    const t1 = (await B.ev(req('GET', `/api/recordings/${takes[1]}`))).j;
    await B.ev(req('PUT', '/api/recordings/takes', { song, recording: takes[1], chapter: t1.chapters[0].id }));
    await A.ev(req('PUT', `/api/recordings/${takes[0]}/keep`, { kept: true }));
  }

  // The shared chapter has confirmed cues. Those can start a private draft.
  const timing = `/api/songs/${song}/alignments`;
  const {source, rev, song_rev, signature} = (await A.ev(req('GET', timing))).j.items.find(x => x.source.startsWith('take:' + whole[0] + ':'));
  const saved = await A.ev(req('PUT', timing, {source, rev, song_rev, signature, blocks: [{seq:0,start:2},{seq:1,start:7}]}));
  check(saved.status === 200 && saved.j.author === 'Anna', 'shared chapter has a confirmed timing', saved.status);

  const open = async (P) => {
    await P.go(`/liedjes/${song}`);
    await P.until(`const b=document.getElementById('sRecBtn');return b&&!b.hidden&&/\\d/.test(b.textContent)`, 8000);
    await sources(P);
    return P.until(`return document.querySelectorAll('#sRecs .rtl > li [data-rp]').length>=${P === A ? 4 : ff ? 3 : 1}`, 8000);
  };
  const shot = async (P, name) => { if (SHOTS) { await sleep(400); await P.shot(`${SHOTS}/${PREFIX}-${name}.png`) } };

  for(const [P,w,theme] of [[A,390,'light'],[B,1440,'dark']]) {
    await P.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]});
    await P.size(w,w===390?844:900);
    await P.go('/liedjes/'+song);
    await P.until("return /[0-9]/.test(sRecBtn.textContent) && !!document.querySelector('#pages .ak-c')");
    await shot(P,'header-'+w);
    await songHeader(P,check,w);
    await P.click('#sLinks [data-play]');
    const take='#dkSrc .dk-picks [data-src]';
    const picker=await P.until(`return document.querySelector('#dkSrc [data-src=m0]')?.innerText.includes('Spotify') &&
      !!document.querySelector('${take}')?.offsetWidth`);
    check(picker,'Luisteren offers both Spotify and a band recording at '+w);
    if(picker) {
      await P.click(take);
      const ready=await P.until("return document.querySelector('#plAudio')?.readyState>=1 && dkPlay.offsetWidth>0",8000);
      if(ready) await P.click('#dkPlay');
      check(ready && await P.until("return plAudio.currentTime>0 && !plAudio.paused",10000),
        'the selected recording plays at '+w);
    }
    await P.ev("document.querySelector('#recNow.np-along [data-a=close]')?.click()");
    await P.send('Emulation.setEmulatedMedia',{features:[]});
    await P.size(1440,900);
  }
  // ----- wide: the panel next to the sheet -----
  check(await open(A), 'Liedjes: Bronnen opens the panel with the song\'s versions');
  check(await A.ev(`return document.querySelector('#inspT').textContent.includes('Bronnen') &&
    !!document.querySelector('#sRecs [data-along^="take:"]') &&
    !document.querySelector('#sLinks [data-karaoke]') && !!document.querySelector('#inspB .bron-part[data-part=koppelen] .bron[data-slot=spotify]')`),'Bronnen groups playable takes and link search by song');
  const parts = `return [...document.querySelectorAll('#inspB section.bron-part')].map(s=>s.dataset.part+':'+!!s.querySelector(s.dataset.part==='luisteren'?'#sRecs [data-rp]':'.bron[data-slot=spotify]')).join()`;
  check(await A.until(`return (${parts.slice(7)})==='luisteren:true,koppelen:true'`), 'one panel: Luisteren with the takes, then Koppelen with the services', await A.ev(parts));
  // U56: the technical facts sit behind Details on each take.
  const closed = await A.ev(`return [...document.querySelectorAll('#sRecs .rtl > li.sr-t')].map(row=>{const d=row.querySelector('details.sr-det');return {d:!!d,open:d?.open,seen:d?.querySelector('.source-facts')?.checkVisibility()}})`);
  check(closed.length && closed.every(r => r.d && !r.open && !r.seen), 'each take keeps its facts behind Details', closed);
  await A.ev(`document.querySelectorAll('#sRecs details.sr-det').forEach(d=>d.open=true)`);
  const details = await A.ev(`return [...document.querySelectorAll('#sRecs .rtl > li.sr-t')].map(row=>{
    const f=row.querySelector('.source-facts');
    return {source:'take:'+row.dataset.k, text:f?.offsetHeight ? f.innerText : ''};
  })`);
  check(details.length===4 && details.every(d => d.text.includes('Blad in C') && d.text.includes('Toonsoort bron onbekend') &&
    d.text.includes('Snelheid · herhalen · toonhoogte') &&
    d.text.includes(d.source===source ? 'Uitgelijnd door Anna' : 'Secties geschat')),
    'each take shows sheet and source keys, its own timing and controls in visible text', details);
  await A.ev(`document.querySelectorAll('#sRecs details.sr-det').forEach(d=>d.open=false)`);
  if (ff) check(await A.until(`return [...document.querySelectorAll('#sRecs .rtl > li.sr-t .sr-wave')].filter(w=>w.querySelectorAll('svg rect').length===64&&w.querySelector('.sw-bands i')).length>=2`, 8000),
    'takes show a mini waveform with the song\'s sections', await A.ev(`return [...document.querySelectorAll('#sRecs .sr-wave')].map(w=>w.innerHTML.length)`));
  await shot(A, '1440');
  const n = await A.ev(`return document.querySelectorAll('#sRecs .rtl > li [data-rp]').length`);
  check(await A.ev(`return document.querySelectorAll('#sRecs .rtl .sr-timing[href*="uitlijnen="]').length===4`),'owner can align each linked chapter');
  check(n === 4, 'every version once: two takes, the shared session, the own round (published chapters not twice)', n);
  // J40: in Liedjes the row's "2 takes" is the way in: it opens the song with its takes in Bronnen (no ⋯ first).
  if (ff) {
    await A.go('/liedjes');
    const chip = `#sList [data-k="b${song}"] [data-takes]`;
    check(await A.until(`return document.querySelector(${JSON.stringify(chip)})?.textContent.includes('2 takes')`, 8000), 'Liedjes: the row says 2 takes', await A.ev(`return document.querySelector('#sList [data-k="b${song}"]')?.textContent`));
    await A.click(chip);
    check(await A.until(`return location.pathname.endsWith('/liedjes/${song}')&&document.querySelectorAll('#sRecs .rtl > li [data-rp]').length===${n}`, 8000), 'Liedjes: a tap on the row\'s takes opens the song with its takes in Bronnen',
      await A.ev(`return [location.pathname, document.querySelectorAll('#sRecs .rtl > li [data-rp]').length]`));
  }

  check(await A.ev(`const marks=[...document.querySelectorAll('#sRecs .roll-track button')];
    return marks.length===${n} && marks.at(-1)?.dataset.dot===${JSON.stringify(own)} && marks.every(m=>m.offsetWidth>=44&&m.offsetHeight>=44)`),
    'the timeline includes the owner’s private round, with a large target for each take');
  if (ff) {
    await A.click('#sRecs [data-latest-ab]');
    check(await A.until(`const keys=[...document.querySelectorAll('#sRecs .sr-t:has([data-ab][aria-pressed=true])')].map(e=>e.dataset.k);
      return keys.length===2 && keys.some(k=>k.startsWith('${takes[0]}:')) && keys.includes(${JSON.stringify(own)}) && document.querySelector('#sRecs [data-abx]')`),
      'one action pairs the newest take with the reference');
    await A.click('#sRecs [data-abc]');
  }

  // Header: the song's title, a count, close.
  check(await A.ev(`return document.getElementById('inspT').textContent.includes('Lange avond')&&!document.getElementById('inspX').hidden`), 'header: the song title and a close button', await A.ev(`return document.getElementById('inspT').textContent`));
  check(await A.ev(`return document.querySelector('#sRecs .srh-n')?.textContent.trim()==='${n} uitvoeringen in beeld'`), 'the panel counts the versions', await A.ev(`return document.querySelector('#sRecs .srh-n')?.textContent`));
  check(await A.ev(`return !document.querySelector('#sRecs h2,#sRecs h3.srdup')`), 'no second title inside the panel');

  // Each line: a date and part of the day, linking to the sessie.
  const lines = await A.ev(`return [...document.querySelectorAll('#sRecs .rtl > li.sr-t')].map(l=>({when:l.querySelector('.rl-when')?.textContent.trim()||'',href:l.querySelector('.rl-when a')?.getAttribute('href')||'',ref:l.classList.contains('isref'),fav:l.querySelector('.rfav b')?.textContent==='1',dur:l.querySelector('.rtime')?.textContent.trim()||''}))`);
  check(lines.length === n && lines.every(l => /\d{1,2} [a-z]{3}\.? 2026/.test(l.when)), 'each line shows its date', lines);
  check(lines.every(l => /middag|avond/.test(l.when)), 'and the part of the day', lines.map(l => l.when));
  // I09: a date of an evening with an appointment opens that evening ("do 18 dec ›"); a loose one its sessie.
  check(lines.filter(l => l.href).every(l => l.href.startsWith('/opnames/sessie/') || /^\/afspraak\/\d+\?fase=erna$/.test(l.href)) && lines.filter(l => l.href).length >= n - 1, 'the date links to the evening or the sessie', lines.map(l => l.href));
  check(lines.every(l => /^\d+:\d\d$/.test(l.dur)), 'each line shows its length', lines.map(l => l.dur));
  if (ff) {
    check(lines[0].ref && lines[0].when.includes('3 okt'), 'the reference on top', lines);
    check(lines[1].fav && lines[1].when.includes('14 nov'), 'then the favourites', lines);
    check(lines[2].when.includes('12 dec') && lines[3].when.includes('5 dec'), 'then the rest newest first', lines.map(l => l.when));
    check(await A.ev(`return !!document.querySelector('#sRecs .rtl > li.isref .tpill')`), 'a take carries its context pills (sessie, event)', await A.ev(`return document.querySelector('#sRecs .rtl > li.isref')?.innerHTML`));
  }

  // Buttons stay inside the panel and line up in columns.
  const geo = `const p=document.getElementById('insp').getBoundingClientRect(),ls=[...document.querySelectorAll('#sRecs .rtl > li.sr-t')];
    const out=[...document.querySelectorAll('#sRecs button,#sRecs .tpill')].filter(b=>b.offsetWidth).filter(b=>{const r=b.getBoundingClientRect();return r.left<p.left-0.5||r.right>p.right+0.5});
    const col=s=>new Set(ls.map(l=>l.querySelector(s)).filter(Boolean).map(b=>Math.round(b.getBoundingClientRect().left)));
    const colR=s=>new Set(ls.map(l=>l.querySelector(s)).filter(Boolean).map(b=>Math.round(b.getBoundingClientRect().right)));
    const sw=document.getElementById('inspB').scrollWidth>document.getElementById('inspB').clientWidth+1;
    return {out:out.map(b=>b.outerHTML.slice(0,80)),play:col('[data-rp]').size,loop:colR('[data-rl]').size,ab:colR('[data-ab]').size,sw}`;
  let g = await A.ev(geo);
  check(!g.out.length && !g.sw, 'buttons and pills stay inside the panel (no sideways scroll)', g);
  check(g.play === 1 && g.loop === 1 && g.ab === 1, 'play buttons and actions are aligned in columns', g);

  // The width: dragged, remembered across a reload.
  const w0 = await A.ev(`return document.getElementById('insp').offsetWidth`);
  const grip = await A.ev(`const r=document.querySelector('#insp>.vgrip').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grip.x, y: grip.y, button: 'left', clickCount: 1 });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip.x - 120, y: grip.y, button: 'left' });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grip.x - 120, y: grip.y, button: 'left', clickCount: 1 });
  const w1 = await A.until(`const w=document.getElementById('insp').offsetWidth;return w>${w0 + 60}&&w`);
  check(w1 > w0 + 60, 'the divider drags the panel wider', { w0, w1 });
  g = await A.ev(geo);
  check(!g.out.length && g.play === 1 && g.loop === 1, 'wider: still aligned, inside', g);
  check(await open(A) && Math.abs(await A.ev(`return document.getElementById('insp').offsetWidth`) - w1) < 3, 'the width is remembered (after a reload)');

  // Esc closes it, the focus goes back.
  await A.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await A.until(`return document.getElementById('insp').hidden`), 'Esc closes the panel');
  check(await A.ev(`return ${strip}==='/liedjes/${song}'`), 'and the song stays open');

  // W30: Bronnen is on the page with its count; ⋯ no longer repeats it.
  check(await A.ev(`const b=document.getElementById('sRecBtn'),n=b?.querySelector('.tkn');
    return b?.checkVisibility() && n?.offsetWidth>0 && /[0-9]/.test(n.textContent) && b.getBoundingClientRect().right<=innerWidth`),'recording count shows on Bronnen in the study row');
  await songMenu(A);
  check(await A.ev(`return !document.querySelector('.pop [data-a=sources]')`),'the song menu does not repeat Bronnen');
  await A.send('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  await A.send('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
  await shot(A, 'header-1440');
  await A.size(1024, 800);
  await open(A);
  await shot(A,'1024');
  // ----- 1100 px: an overlay beside the sheet -----
  await A.ev(`dispatchEvent(new Event('resize'))`);
  await A.size(1100, 800);
  await open(A);
  await shot(A, '1100');
  g = await A.ev(geo);
  check(!g.out.length && !g.sw && g.play === 1 && g.loop === 1, '1100 px: inside the panel and aligned', g);
  await A.click('#inspX');
  check(await A.until(`return document.getElementById('insp').hidden`), 'the close button closes it');

  // ----- phone: a bottom sheet -----
  await B.size(390, 844);
  check(await open(B), 'phone: the panel opens');
  check(await B.ev(`const roll=document.querySelector('#sRecs .roll-track');
    return !!roll && ![...roll.querySelectorAll('button')].some(b=>b.dataset.dot===${JSON.stringify(own)}) &&
      roll.querySelector('[data-latest]')?.dataset.dot.startsWith('${whole[0]}:')`),
    'a bandmate’s timeline ends at the newest shared recording, before the private round');
  check(await B.until(`return (${parts.slice(7)})==='luisteren:true,koppelen:true'`), 'phone: the same two parts in the sheet', await B.ev(parts));
  await shot(B, 'phone');
  const ph = await B.ev(`const p=document.getElementById('insp').getBoundingClientRect();return {l:p.left,r:p.right,b:p.bottom,t:p.top,h:innerHeight,w:innerWidth,modal:document.getElementById('insp').getAttribute('aria-modal')}`);
  check(ph.l <= 1 && ph.r >= ph.w - 1 && ph.b >= ph.h - 2 && ph.t > 40 && ph.modal === 'true', 'phone: a bottom sheet over the full width', ph);
  g = await B.ev(geo);
  check(!g.out.length && !g.sw && g.play === 1, 'phone: nothing sticks out, the play buttons aligned', g);
  await B.ev(`document.querySelectorAll('#sRecs details.sr-det').forEach(d=>d.open=true)`);
  const rows = await B.ev(`return [...document.querySelectorAll('#sRecs .rtl > li.sr-t')].map(l=>{
    const info=l.querySelector('.source-facts'), wave=l.querySelector('.sr-wave');
    return {height:l.offsetHeight, info:info?.offsetHeight, wave:wave?.offsetHeight||0, date:!!l.querySelector('.rl-when a')};
  })`);
  // On a phone the five 44 px actions have a line of their own under the facts (O22): 44 px more.
  check(rows.length && rows.every(r=>r.date && r.info>0 && r.info<=53 && r.height-r.info-r.wave<234),
    'phone: compact dated rows with at most three lines of source details under Details', rows);
  await B.ev(`document.querySelectorAll('#sRecs details.sr-det').forEach(d=>d.open=false)`);
  check(!ff || await B.ev(`return [...document.querySelectorAll('#sRecs .rtl .sr-timing')].every(a=>a.href.includes('uitlijnen=${whole[0]}:'))&&document.querySelectorAll('#sRecs .rtl .sr-timing').length===1`),'member sees Timing only for the editable shared round');
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await B.until(`return document.getElementById('insp').hidden`), 'phone: Esc closes the sheet');

  // On a phone the study row stays in ⋯ (leader, 24 Dec): Bronnen is in the song's sheet, with the count and what it means.
  check(await B.ev(`return !document.getElementById('sRecBtn')?.checkVisibility()`),'phone: no study row under the head');
  await B.click('.view.active .objhead .objmore');
  await shot(B, 'header-390');
  check(await B.until(`const b=[...document.querySelectorAll('.pop.sheet [role=menuitem]')].find(b=>/^Bronnen/.test(b.textContent.trim()));return !!b&&!!b.querySelector('.mi-b')&&/opname/.test(b.textContent)`),'phone shows Bronnen in ⋯ with what the recording count means');
  await B.ev(`document.querySelector('.pop.sheet [role=menuitem]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await B.ev(`const bar=document.querySelector('#songButtons');return bar.scrollWidth<=bar.clientWidth+1`),'phone song row fits');
  if (ff) {
    await open(B);
    await B.click('#sRecs [data-latest]');
    check(await B.until(`return document.querySelector('#sRecs [data-latest][aria-pressed=true]') &&
      document.querySelector('#sRecs .gl-tip [data-gmee]') &&
      document.querySelector('#recMini:not([hidden]) a.rmt[href="/opnames/${whole[0]}"]') &&
      !recAudio.paused && recAudio.currentTime > 1`),
      'one tap starts the newest visible performance and keeps the follow-up actions available',
      await B.ev(`return [recAudio.paused,recAudio.currentTime,document.querySelector('#recMini a.rmt')?.pathname,document.querySelector('#sRecs [data-latest]')?.getAttribute('aria-pressed')]`));
    await B.click('#sRecs [data-latest]');
  }
  // W25 (G25 B3): reaching a take to comment. Bas has two remarks on the newer take and Anna one reply; Anna's own
  // round carries a remark only she and her helpers read. A take row in Opnames opens the take (its play button only
  // plays) and says how many remarks it has; Takes on the song page opens the dock on the takes, and one loads with
  // its lane and composer beside the sheet. Two taps from Opnames or the song.
  if (ff) {
    const c1 = (await B.ev(req('POST', `/api/recordings/${takes[1]}/comments`, { at: 3, body: 'deze 2e stem hier' }))).j;
    await B.ev(req('POST', `/api/recordings/${takes[1]}/comments`, { at: 6, body: 'te snel' }));
    await A.ev(req('POST', `/api/recordings/${takes[1]}/comments`, { parent: c1.id, body: 'klopt' }));
    const ownRec = +own.split(':')[0];
    await A.ev(req('POST', `/api/recordings/${ownRec}/comments`, { at: 2, body: 'alleen voor mij' }));
    const rowSel = `#rSongPane .sRecs li.sr-t[data-take][data-k^="${takes[1]}:"]`;
    for (const [w, theme] of [[1440, 'light'], [390, 'dark'], [1440, 'dark'], [390, 'light']]) {
      await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await B.size(w, w === 390 ? 844 : 900);
      await B.go('/opnames');
      await B.until(`return !!document.querySelector('.view.active .rs-row[data-song="${song}"]')`, 8000);
      await B.click(`.view.active .rs-row[data-song="${song}"]`);
      check(await B.until(`return document.querySelector(${JSON.stringify(rowSel + ' .sr-cmn')})?.textContent.trim()==='2 opmerkingen'`, 8000),
        `W25 ${w} ${theme}: the take row says 2 opmerkingen (replies not counted)`, await B.ev(`return document.querySelector(${JSON.stringify(rowSel)})?.textContent`));
      check(await B.ev(`return !document.querySelector('#rSongPane li.sr-t[data-k^="${ownRec}:"]') && [...document.querySelectorAll('#rSongPane li.sr-t:not([data-k^="${takes[1]}:"]) .sr-cmn')].length===0`),
        `W25 ${w}: no count on takes without remarks, and Anna's own round not in Bas's list`);
      await shot(B, `w25-rows-${w}-${theme}`);
      if (w === 1440 && theme === 'light') {
        // The play button only plays: the page stays.
        await B.click(`${rowSel} [data-rp]`);
        check(await B.until(`return !recAudio.paused && ${strip}.startsWith('/opnames') && !/^\\/opnames\\/\\d+/.test(${strip})`, 8000), 'W25: the row\'s play button plays and stays in the list', await B.ev(`return ${strip}`));
        await B.ev(`recAudio.pause()`);
      }
      // A tap on the row (its length, away from links and buttons) opens the take, not playing yet, its composer there.
      await B.click(`${rowSel} > .rtime`);
      check(await B.until(`return ${strip}==='/opnames/${takes[1]}' && !!document.querySelector('#vRec .rcfs > form.rcbar textarea[placeholder^="Opmerking bij"]')`, 8000),
        `W25 ${w} ${theme}: the row opens the take with its composer`, await B.ev(`return ${strip}`));
    }
    // Playing along on the song page: Takes ▾ beside the dock's source chip, then the take; it loads in the dock
    // with its lane and composer, beside the sheet.
    const runs = [[1440, 'light'], [390, 'dark'], [1440, 'dark'], [390, 'light']];
    for (const [w, theme] of runs) {
      await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await B.size(w, w === 390 ? 844 : 900);
      await B.go('/liedjes/' + song);
      await B.until(`return !!document.querySelector('#sLinks [data-play]')`, 8000);
      await B.click('#sLinks [data-play]');
      check(await B.until(`return !!document.querySelector('#recNow.np-along #dkTakes:not([hidden])')`, 8000),
        `W25 ${w}: Takes beside the dock's source chip`, await B.ev(`return document.querySelector('#recNow .np-h')?.textContent`));
      await B.click('#dkTakes');
      check(await B.until(`const rows=[...document.querySelectorAll('#dkSrc:not([hidden]) #dkTake .dk-take')];return rows.length===3&&rows[1].dataset.src.startsWith('take:${takes[1]}:')&&rows[1].textContent.includes('2 opmerkingen')&&!rows[0].querySelector('.dk-takecm')`, 8000),
        `W25 ${w} ${theme}: the dock lists the takes newest first with their remarks`,
        await B.ev(`return [...document.querySelectorAll('#dkTake .dk-take')].map(b=>b.dataset.src+' '+b.textContent)`));
      await shot(B, `w25-dock-takes-${w}-${theme}`);
      await B.click(`#dkTake .dk-take[data-src^="take:${takes[1]}:"]`);
      check(await B.until(`const l=document.querySelector('#dkLanes:not([hidden])');return !!l&&l.querySelectorAll('.rcl .rcm').length===2&&!!l.querySelector('.rcfs > form.rcbar textarea[placeholder^="Opmerking bij"]')&&!!l.querySelector('a[href="/opnames/${takes[1]}"]')&&${strip}==='/liedjes/${song}'`, 8000),
        `W25 ${w} ${theme}: the take loads in the dock with its two remarks on the lane, the composer and Naar de take`,
        await B.ev(`return document.querySelector('#dkLanes')?.outerHTML.slice(0,400)`));
      await shot(B, `w25-dock-lane-${w}-${theme}`);
      if (w === 390 && theme === 'light') {
        // Writing in the dock posts on the take at the recording's moment; the page and the sheet stay.
        await B.ev(`const ta=document.querySelector('#dkLanes .rcbar textarea');ta.focus();ta.value='vanuit het blad';ta.dispatchEvent(new Event('input',{bubbles:true}))`);
        await B.click('#dkLanes .rcbar [type=submit]');
        check(await B.until(`return document.querySelectorAll('#dkLanes .rcl .rcm').length===3&&${strip}==='/liedjes/${song}'`, 8000), 'W25: a remark written in the dock lands on the take\'s lane, the song stays open');
        const list = (await B.ev(req('GET', `/api/recordings/${takes[1]}/comments`))).j;
        check(list.some(c => c.body === 'vanuit het blad' && c.member && c.at >= 0 && c.at <= 13), 'W25: the remark is on the take, at a moment inside it', list);
        await shot(B, `w25-dock-posted-${w}-${theme}`);
      }
      await B.click('#recNow.np-along [data-a=close]');
    }
    // Anna's own round is a chapter of a whole recording: its row lists, but claims none of the recording's remarks
    // (they belong to no one chapter); the server never counts them for Bas (Go TestTakeCommentCounts).
    await A.size(1440, 900);
    await A.go('/opnames');
    await A.until(`return !!document.querySelector('.view.active .rs-row[data-song="${song}"]')`, 8000);
    await A.click(`.view.active .rs-row[data-song="${song}"]`);
    check(await A.until(`const r=document.querySelector('#rSongPane li.sr-t[data-k^="${ownRec}:"]');return !!r&&!r.querySelector('.sr-cmn')&&document.querySelector(${JSON.stringify(rowSel + ' .sr-cmn')})?.textContent.trim()==='3 opmerkingen'`, 8000), 'W25: the uploader\'s round row claims no remarks; the take row has its three (one written in the dock)');
  }
  // The other theme: the panel uses the theme's colours.
  await A.size(1440, 900);
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await open(A);
  await shot(A, 'light');
  check(await A.ev(`const bg=getComputedStyle(document.getElementById('insp')).backgroundColor,light=matchMedia('(prefers-color-scheme: light)').matches,li=document.querySelector('#sRecs .rtl > li.sr-t');return light&&bg===getComputedStyle(document.body).backgroundColor&&getComputedStyle(li).color===getComputedStyle(document.body).color`), 'light theme: the panel follows the theme');
  // The normal runner has ffmpeg. Hide only this recording's server levels
  // so both canvases must use its real stored overview and chapter clock.
  const id = own.split(':')[0];
  await A.send('Page.addScriptToEvaluateOnNewDocument', {source: `{
    const original=window.fetch;
    window.fetch=async (input,opts)=>{
      const url=new URL(input.url||input,location.href);
      if(url.pathname.endsWith('/recordings/${id}/peaks'))return Response.json({error:'no peaks'},{status:404});
      return original(input,opts);
    };
  }`});
  await A.go('/liedjes/'+song+'?uitlijnen='+own);
  check(await A.until(`const label=document.querySelector('#timingEditor[open] .te-copy summary');
    if(!label?.textContent.includes('Begin vanaf'))return false;
    const r=label.getBoundingClientRect();
    return r.height>0 && label.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`),
    'Begin vanaf is visible when another chapter has a confirmed timing');
  check(await A.until(`return ['.te-wave canvas','#recNow .np-wave canvas'].every(sel=>{
    const c=document.querySelector(sel);
    if(!c?.offsetHeight)return false;
    const ink=t=>c.getContext('2d').getImageData(Math.floor(c.width*t/12),Math.floor(c.height*.25),1,1).data[3]>160;
    return !ink(2.5)&&ink(3.5)&&ink(5.5)&&!ink(6.5);
  })`), 'Timing and Nu speelt show the stored peaks at playable seconds 3–6 without server levels');
  await shot(A, 'timing-overview');
  await A.click('.te-copy summary');
  await A.click('[data-te=copy]');
  check(await A.ev(`return document.querySelector('#timingEditor [data-start]').value==='2' &&
    document.querySelector('#timingEditor [data-te=save]').textContent==='Voor mij opslaan'`),
    'Begin vanaf loads the shared cues into a private draft');
  if(ff){
    await B.send('Page.bringToFront');
    await B.go('/ik/instellingen');
    await B.until(`return !!document.querySelector('[data-lang="en"]')`);
    await B.click('[data-lang="en"]');
    await B.until(`return document.documentElement.lang==='en'`);
    await open(B);
    const copy=await B.ev(`const r=document.querySelector('#sRecs .gl-wrap');
      return [r?.innerText,r?.querySelector('[data-latest]')?.getAttribute('aria-label')].join(' ')`);
    check(/reference/i.test(copy)&&/latest/i.test(copy)&&!/(nieuw|favoriet|referentie|beoordeeld|\\d{4}-\\d{2}-\\d{2})/i.test(copy),'the take history, comparison and accessible labels use the selected language',copy);
    await shot(B,'takes-en');
  }
  finish();
} catch (e) { finish(e) }
