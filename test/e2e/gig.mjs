// Browser test of the gig-band gaps (Gig-band gaps, 16 Dec):
// Verhuizen naar Akkoord (a zip with three songs and a duplicate, a PDF typed
// over), the draaiboek with computed set times and print, the stage pack (set
// clock, volgende card, Podiumlicht, a pedal key mapped to next song, the
// lock), the stage plot with a read-only link seen signed out and revoked, and
// the tuner on a fake microphone reading A4.
// usage: node test/e2e/gig.mjs <baseURL> <invite> <bass> <wind> <kit> <sub> [screenshot dir]
import { sources } from './song-actions.mjs';
import { readFileSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, BASS, WIND, KIT, SUB, SHOTS] = process.argv.slice(2);
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j,t}})()`;
const fx = n => readFileSync(new URL('../../testdata/bulk/' + n, import.meta.url), 'utf8');
const friday = new Date();
friday.setUTCDate(friday.getUTCDate() + 7 + (12 - friday.getUTCDay()) % 7);
const DAY = friday.toISOString().slice(0, 10);

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.size(1280, 860);
  await A.go('/liedjes');
  const mk = async body => (await A.ev(req('POST', '/api/songs', { body }))).j.id;
  await mk('Title: De Oude Molen\nKey: Am\n\n[Couplet]\nAm F\nal jaren hier\n');

  // ---------- Verhuizen naar Akkoord: a zip ----------
  check(await A.ev(`return !document.getElementById('sBulk').hidden`), 'Verhuizen naar Akkoord on the Liedjes list');
  await A.click('#sAdd'); await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Hele map of zip')).click()`);
  check(await A.until(`return !!document.querySelector('#bulkImport[open][data-overlay=panel] .ovClose')?.offsetWidth`), 'song create: Hele map of zip opens Verhuizen naar Akkoord');
  // Build the zip in the page (zip.ts writes deflated entries) and hand it to the file input.
  const files = [
    { name: 'Charts/kade.onsong', data: fx('kade.onsong') }, { name: 'Charts/fiets.txt', data: fx('fiets.txt') },
    { name: 'Charts/molen.cho', data: fx('molen.cho') }, { name: 'Charts/Schets_Nieuw.pdf', data: '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n' },
    { name: 'Charts/Library.backup', data: 'binary' }, { name: '__MACOSX/Charts/._kade.onsong', data: 'x' },
  ];
  await A.ev(`
    const enc=new TextEncoder(), files=${JSON.stringify(files)};
    // A stored zip, written here: the app's own reader must open it.
    const crcT=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcT[n]=c>>>0}
    const crc=d=>{let c=0xffffffff;for(const x of d)c=crcT[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0};
    const parts=[],dir=[];let off=0;
    for(const f of files){
      const data=enc.encode(f.data),name=enc.encode(f.name);
      const cs=new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw')));const body=new Uint8Array(await cs.arrayBuffer());
      const loc=new Uint8Array(30+name.length),lv=new DataView(loc.buffer);
      lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);lv.setUint16(8,8,true);lv.setUint32(14,crc(data),true);lv.setUint32(18,body.length,true);lv.setUint32(22,data.length,true);lv.setUint16(26,name.length,true);loc.set(name,30);
      const cen=new Uint8Array(46+name.length),cv=new DataView(cen.buffer);
      cv.setUint32(0,0x02014b50,true);cv.setUint16(8,0x800,true);cv.setUint16(10,8,true);cv.setUint32(16,crc(data),true);cv.setUint32(20,body.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,off,true);cen.set(name,46);
      parts.push(loc,body);dir.push(cen);off+=loc.length+body.length;
    }
    const dl=dir.reduce((a,d)=>a+d.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);
    ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,dl,true);ev.setUint32(16,off,true);
    const file=new File([...parts,...dir,end],'oude-bieb.zip',{type:'application/zip'});
    const dt=new DataTransfer();dt.items.add(file);
    const inp=document.getElementById('biFiles');inp.files=dt.files;inp.dispatchEvent(new Event('change',{bubbles:true}));`);
  check(await A.until(`return document.querySelectorAll('#biList .bi-row').length===5`), 'review list: five files (macOS junk left out)', await A.ev(`return document.getElementById('biList')?.innerText`));
  const verdicts = `return [...document.querySelectorAll('#biList .bi-row')].map(r=>r.querySelector('.bi-t').textContent+'='+r.dataset.verdict).join('|')`;
  const v = await A.ev(verdicts);
  check(v.includes('De Oude Molen=dubbel') && v.includes('Langs de Kade=nieuw') && v.includes('Fiets in de Regen=nieuw') && v.includes('Schets Nieuw=nieuw') && v.includes('Library.backup=overslaan'),
    'nieuw / mogelijk dubbel / overgeslagen per file', v);
  check(await A.ev(`return /4 bestand|5 bestanden gevonden/.test(document.getElementById('biSum').textContent)&&/1 ChordPro, 1 OnSong, 1 Tekst, 1 PDF/.test(document.getElementById('biSum').textContent)`), 'summary counts the formats', await A.ev(`return document.getElementById('biSum').textContent`));
  check(await A.ev(`const r=[...document.querySelectorAll('#biList .bi-row')].find(r=>r.dataset.verdict==='dubbel');return r.querySelector('[data-r=skip]').classList.contains('on')&&/zelfde titel/.test(r.textContent)`), 'the duplicate defaults to Overslaan and names the existing song');
  check(await A.ev(`return /OnSong/.test([...document.querySelectorAll('#biList .bi-row')].find(r=>r.dataset.verdict==='overslaan').textContent)`), 'the .backup says why it is skipped');
  await A.ev(`[...document.querySelectorAll('#biList .bi-row')].find(r=>r.textContent.includes('Langs de Kade')).querySelector('[data-r=pre]').click()`);
  check(await A.until(`return /Verse 1/.test(document.querySelector('#biList .bi-pre')?.textContent||'')`), 'Voorbeeld shows the converted text');
  check(await A.ev(`return document.getElementById('biGo').textContent.trim()`) === '3 liedjes importeren', 'the button counts three songs');
  if (SHOTS) await A.shot(SHOTS + '/gig-bulk-review.png');
  await A.click('#biGo');
  check(await A.until(`return /3 van 3 geïmporteerd/.test(document.getElementById('biProgress').textContent)`, 15000), 'three imported', await A.ev(`return document.getElementById('biProgress').textContent`));
  const songs = (await A.ev(req('GET', '/api/songs'))).j;
  const titles = songs.map(s => s.title).sort().join('|');
  check(titles === 'De Oude Molen|Fiets in de Regen|Langs de Kade|Schets Nieuw', 'the band has the three new songs and the duplicate once', titles);
  const kade = songs.find(s => s.title === 'Langs de Kade'), pdfSong = songs.find(s => s.title === 'Schets Nieuw');
  const revs = (await A.ev(req('GET', `/api/songs/${kade.id}/revisions`))).j;
  check(Array.isArray(revs) && revs.length === 1, 'each imported song is saved as its first revision', revs);
  const k = (await A.ev(req('GET', `/api/songs/${kade.id}`))).j;
  check(/^Key: G$/m.test(k.body) && /\[Chorus\]/.test(k.body), 'OnSong metadata and sections came along');
  const pf = (await A.ev(req('GET', `/api/songs/${pdfSong.id}/files`))).j;
  check(pf?.length === 1 && pf[0].name === 'Schets_Nieuw.pdf', 'the PDF is attached to its song', pf);
  await A.ev(`document.getElementById('bulkImport').close()`);

  // ---------- overtypen beside the PDF ----------
  await A.go('/liedjes/' + pdfSong.id);
  await sources(A);
  check(await A.until(`return document.querySelector('#sFiles [data-file]')`), 'the song shows its PDF');
  // The chip opens its menu (M29): Overtypen naar tekst is one of its items.
  await A.click('#sFiles [data-file]');
  await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].some(b=>b.textContent.includes('Overtypen naar tekst'))`);
  await A.ev(`[...document.querySelectorAll('.ctx [role=menuitem]')].find(b=>b.textContent.includes('Overtypen naar tekst')).click()`);
  check(await A.until(`const f=document.querySelector('#pdfSplit[data-overlay=panel] iframe');return f&&/\\/api\\/b\\/[a-z0-9-]+\\/songs\\/${pdfSong.id}\\/files\\/\\d+$/.test(f.getAttribute('src'))`), 'overtypen: the PDF in a frame beside the text', await A.ev(`return document.querySelector('#pdfSplit iframe')?.getAttribute('src')`));
  await A.ev(`const t=document.getElementById('psText');t.value=t.value.replace('[Couplet]\\n','[Couplet]\\nC        G\\nde regel uit de PDF\\n');t.dispatchEvent(new Event('input',{bubbles:true}))`);
  await A.click('#pdfSplit [data-o=save]');
  check(await A.until(`const r=await (await fetch('/api/songs/${pdfSong.id}')).json();return r.body.includes('de regel uit de PDF')`, 8000), 'Bewaren writes it into the song (a new revision)');
  await A.ev(`document.getElementById('pdfSplit')?.close()`);

  // ---------- draaiboek ----------
  const s1 = await mk('Title: Een\nKey: C\nDuration: 4:00\n\n[Couplet]\nC G\nla la\n');
  const s2 = await mk('Title: Twee\nKey: D\nDuration: 3:00\n\n[Couplet]\nD A\nla la\n');
  const s3 = await mk('Title: Drie\nKey: E\nDuration: 5:00\n\n[Couplet]\nE B\nla la\n');
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Winterset', items: [{ song: s1, bpm: 107 }, { song: s2 }, { break: true, note: '15 min' }, { song: s3 }] }))).j;
  const ev = (await A.ev(req('POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'De Kroeg', setlist: set.id }))).j;
  await A.go('/planner/' + DAY.slice(0, 7));
  await A.click(`.pday[data-day="${DAY}"] .dn`);
  await A.until(`return document.querySelector('[data-a=edit][data-id="${ev.id}"]')`);
  await A.click(`[data-a=edit][data-id="${ev.id}"]`);
  check(await A.until(`const f=document.querySelector('#plForm .pldb');return f&&!f.hidden`), 'the gig form has a Draaiboek');
  await A.ev(`const f=document.getElementById('plForm');const set=(n,v)=>{f.querySelector('[name='+n+']').value=v};
    set('d_load_in','17:30');set('d_soundcheck','18:15');set('d_doors','20:00');set('d_set_start','20:30');set('d_curfew','23:00');
    set('d_contact','Joost');set('d_phone','06-12345678');set('d_address','Markt 1, Utrecht');set('d_parking','Achterom');
    f.requestSubmit()`);
  const saved = await A.until(`const p=await (await fetch('/api/planner?from=${DAY}&to=${DAY}')).json();return p.events[0]?.details?.load_in&&p.events[0].details`);
  check(saved && saved.load_in === '17:30' && saved.phone === '06-12345678' && saved.address === 'Markt 1, Utrecht', 'draaiboek fields saved with the event', saved);
  check(await A.until(`return /Laden 17:30 · Soundcheck 18:15/.test(document.querySelector('[data-ev="${ev.id}"] .pltimes')?.textContent||'')`), 'the event card shows the times');
  // I09: the Draaiboek lives on the gig's page (inline), not behind the day sheet's ⋯.
  await A.go(`/afspraak/${ev.id}?fase=voor`);
  await A.until(`return !!document.querySelector('#vAfspraak [data-b=draaiboek] .gs-time dt')`, 8000);
  const lines = `return [...document.querySelectorAll('#vAfspraak [data-b=draaiboek] .gs-time dt')].map((d,i)=>d.textContent+' '+document.querySelectorAll('#vAfspraak [data-b=draaiboek] .gs-time dd b')[i].textContent).join('|')`;
  check(await A.until(`return (${lines.replace('return ', '')})==='17:30 Laden|18:15 Soundcheck|20:00 Deuren open|20:30 Set 1|20:37 Pauze|20:52 Set 2|20:57 Einde|23:00 Uiterlijk klaar'`, 8000), 'set times computed from the setlist (durations, the break)', await A.ev(lines));
  check(await A.ev(`return [...document.querySelectorAll('#vAfspraak [data-b=draaiboek] .gs-songs li')].map(l=>l.querySelector('.t').textContent).join(' ')==='20:30 20:34 20:37 20:52'`), 'each song has its planned time');
  // A date with a set and no start time: the songs carry no empty time column (it left a 48 px gap on a phone).
  {
    const bare = (await A.ev(req('POST', '/api/planner/events', { day: DAY, part: 'middag', kind: 'optreden', place: 'Het Plein', setlist: set.id }))).j;
    await A.go(`/afspraak/${bare.id}?fase=voor`);
    await A.until(`return document.querySelectorAll('#vAfspraak [data-b=draaiboek] .gs-songs li').length===4`, 8000);
    for (const w of [390, 1440]) {
      await A.size(w, w === 390 ? 844 : 900);
      check(await A.ev(`const ol=document.querySelector('#vAfspraak [data-b=draaiboek] .gs-songs');return !ol.querySelector('.t')&&[...ol.children].every(li=>li.textContent.trim()!=='')`), `${w}: a set without a start time has no empty time column`);
      if (process.env.E2E_SHOTS) for (const dark of [false, true]) {
        await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
        await A.ev(`document.querySelector('#vAfspraak [data-b=draaiboek] .gs-songs')?.scrollIntoView({block:'center'})`);
        await A.shot(`${process.env.E2E_SHOTS}/gig-set-zonder-tijd-${w}${dark ? '-dark' : ''}.png`);
      }
    }
    await A.send('Emulation.setEmulatedMedia', { features: [] });
    await A.size(1280, 860);
    await A.go(`/afspraak/${ev.id}?fase=voor`);
    await A.until(`return !!document.querySelector('#vAfspraak [data-b=draaiboek] .gs-songs .t')`, 8000);
  }
  check(await A.ev(`return !!document.querySelector('#vAfspraak [data-b=draaiboek] a[href^="tel:"]')&&!!document.querySelector('#vAfspraak [data-b=draaiboek] a[href^="/band/podiumplan?event="]')`), 'contact phone and the stage plot link on the sheet');
  await A.ev(`window.__printed=0;window.print=()=>{window.__printed++}`);
  await A.click('#vAfspraak [data-b=draaiboek] [data-g=print]');
  check(await A.ev(`return window.__printed===1&&/Draaiboek · Gigband/.test(document.getElementById('print').textContent)&&/20:52/.test(document.getElementById('print').textContent)`), 'Afdrukken prints the day sheet');
  if (SHOTS) await A.shot(SHOTS + '/gig-draaiboek.png');

  // ---------- stage: set clock, volgende, Podiumlicht ----------
  check((await A.text('#vAfspraak [data-b=draaiboek]')).includes('107 bpm'), 'saved slot tempo reaches the day sheet');
  await A.click('#vAfspraak [data-b=draaiboek] [data-g=stage]');
  check(await A.until(`return !document.getElementById('stage').hidden&&!document.getElementById('stageClock').hidden`), 'the set on stage with the set clock');
  check((await A.text('#stage')).includes('107 bpm'), 'day sheet carries its saved slot tempo into Podium');
  check(await A.until(`return /nog 7 min tot pauze · op schema/.test(document.getElementById('stageClock').textContent)`), 'set clock: nog 7 min tot pauze, on schedule', await A.ev(`return document.getElementById('stageClock').textContent`));
  check(await A.until(`const n=document.getElementById('stageNext');return !n.hidden&&/Twee/.test(n.textContent)&&/D/.test(n.querySelector('.sn-key')?.textContent||'')&&n.querySelector('.sn-first b')?.textContent==='D'`), 'volgende card: the next song, its key and first chord', await A.ev(`return document.getElementById('stageNext').textContent`));
  await A.ev(`const real=Date.now.bind(Date);window.__dn=real;Date.now=()=>real()+5*60000`);
  check(await A.until(`return /nog 3 min tot pauze · 1 min uitloop/.test(document.getElementById('stageClock').textContent)&&document.getElementById('stageClock').dataset.pace==='over'`, 4000), 'five minutes into a 4-minute song: one minute over', await A.ev(`return document.getElementById('stageClock').textContent`));
  await A.ev(`Date.now=window.__dn`);
  await A.click('#stageLight');
  check(await A.ev(`const s=document.getElementById('stage');return s.dataset.light==='amber'&&getComputedStyle(s).backgroundColor==='rgb(0, 0, 0)'&&getComputedStyle(s).color==='rgb(255, 179, 74)'`), 'Podiumlicht: amber on black');
  await A.click('#stageLight');
  check(await A.ev(`return document.getElementById('stage').dataset.light==='red'`), 'and red');
  if (SHOTS) await A.shot(SHOTS + '/gig-stage-red.png');
  await A.click('#stageLight');
  check(await A.ev(`return stage.dataset.light==='dark'`), 'a white-on-black stage is also available');
  await A.click('#stageLight');
  check(await A.ev(`return stage.dataset.light==='normal' && stagePrev.disabled && !stageSkip.disabled`), 'back to normal at the start of the set');
  await A.click('#stageSkip');
  check(await A.until(`return stageQ.textContent.startsWith('2/')&&!stagePrev.disabled`), 'one tap skips the rest of the song');
  await A.click('#stageSkip');
  check(await A.until(`return stageQ.textContent.startsWith('4/')&&stageSkip.disabled`), 'the next song arrow skips a break and stops at the last song');
  await A.click('#stagePrev'); await A.click('#stagePrev');

  // ---------- pedal: map a key to "volgend liedje" ----------
  const key = async (k, code, vk) => { await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk }); await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }) };
  await A.click('#stagePedal');
  check(await A.until(`return document.getElementById('pedalDlg')?.open`), 'the pedal page opens from the stage');
  await key('b', 'KeyB', 66);
  check(await A.until(`return document.getElementById('pdLast')?.textContent==='B'`), 'pedal test: shows which key arrived');
  await A.click('#pedalDlg [data-p=set][data-a="song+"]');
  await key('b', 'KeyB', 66);
  check(await A.until(`return JSON.parse(localStorage.getItem('akkoord.pedal')||'{}').KeyB==='song+'`), 'B mapped to Volgend liedje (this device)');
  await A.ev(`document.getElementById('pedalDlg').close()`);
  await A.ev(`document.getElementById('stage').focus()`);
  const q = `return document.getElementById('stageQ').textContent`;
  check((await A.ev(q)).startsWith('1/4'), 'on the first song', await A.ev(q));
  await key('b', 'KeyB', 66);
  check(await A.until(`return document.getElementById('stageQ').textContent.startsWith('2/4')`), 'the pedal key goes to the next song', await A.ev(q));

  check(await A.until(`return stageNav.classList.contains('dimmed') && getComputedStyle(stageQ).visibility==='visible' &&
    getComputedStyle(stageX).visibility==='hidden'`, 5500), 'the pedal dims the bar and leaves the set position visible');
  await A.ev(`stage.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:innerWidth/2}))`);
  check(await A.until(`return !stageNav.classList.contains('dimmed')`), 'a middle tap brings the controls back');

  // ---------- the performance lock ----------
  await A.click('#stageLockBtn');
  check(await A.until(`return !document.getElementById('stageLock').hidden`), 'locked: the lock covers the stage');
  const mouse = async (type, x, y) => A.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const tap = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y) };
  await tap(1200, 400); await sleep(300);
  const x = await A.ev(`const r=document.getElementById('stageX').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]`);
  await tap(x[0], x[1]); await sleep(300);
  check(await A.ev(`return !document.getElementById('stage').hidden&&document.getElementById('stageQ').textContent.startsWith('2/4')`), 'taps (page turn, Sluiten) do nothing while locked', await A.ev(q));
  await key('Escape', 'Escape', 27); await sleep(200);
  check(await A.ev(`return !document.getElementById('stage').hidden`), 'Esc does not close the locked stage');
  await A.click('#stageX');
  check(await A.ev(`Object.defineProperty(document,'fullscreenElement',{configurable:true,value:document.documentElement});
    document.dispatchEvent(new Event('fullscreenchange'));
    Object.defineProperty(document,'fullscreenElement',{configurable:true,value:null});
    document.dispatchEvent(new Event('fullscreenchange'));delete document.fullscreenElement;
    return !stage.hidden&&!stageLock.hidden&&stageNav.inert&&toast.textContent.includes('Op slot')`),
    'neither a close action nor a browser fullscreen exit bypasses the lock');
  await key('b', 'KeyB', 66);
  check(await A.until(`return document.getElementById('stageQ').textContent.startsWith('3/4')`), 'the pedal still works while locked', await A.ev(q));
  const u = await A.ev(`const r=document.getElementById('stageUnlock').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]`);
  await mouse('mousePressed', u[0], u[1]); await sleep(1800); await mouse('mouseReleased', u[0], u[1]);
  check(await A.until(`return document.getElementById('stageLock').hidden`), 'holding the lock 1.5 s unlocks');
  check(await A.until(`return /pauze: nog/.test(document.getElementById('stageClock').textContent)`), 'the clock counts down the break');
  await A.click('#stageX');
  check(await A.until(`return document.getElementById('stage').hidden&&document.getElementById('stageClock').hidden`), 'closing the stage stops the clock');

  // A single sheet has no queue. A key alone must not replace the music.
  for (const width of [390, 1440]) {
    await A.size(width, 860);
    await A.go('/liedjes/' + s2);
    await A.until(`return document.getElementById('sStage')?.checkVisibility()`);
    await A.click('#sStage');
    await A.until(`return !document.getElementById('stage').hidden`);
    await key('b', 'KeyB', 66);
    check(await A.until(`const b=document.querySelector('#toast.act button.stage-offer');if(!b?.checkVisibility())return false;
      const r=b.getBoundingClientRect();return b.textContent.includes('Speel de set van vr')&&r.left>=0&&r.right<=innerWidth+1&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))&&!document.getElementById('stageQ').textContent`),
      `${width}: a pedal on a single sheet offers Friday’s set without starting it`);
    await A.click('#toast .stage-offer');
    check(await A.until(`return document.getElementById('stageQ').textContent.startsWith('1/4')`), `${width}: accepting the offer starts the linked set`);
    await A.click('#stageX');
    await A.until(`return document.getElementById('stage').hidden`);
  }
  await A.size(1280, 860);

  // ---------- the tuner on a fake microphone (an A4 oscillator) ----------
  // The tuner lives in Oefenen's header (one tap); Instellingen keeps only the pedal test.
  await A.go('/ik/instellingen');
  await A.until(`return document.querySelector('[data-ik=pedal]')`);
  check(await A.ev(`return !document.querySelector('[data-ik=tuner]')`), 'Instellingen no longer holds the tuner');
  await A.go('/oefenen');
  await A.ev(`navigator.mediaDevices.getUserMedia=async()=>{const ac=new AudioContext();await ac.resume();const o=ac.createOscillator();o.frequency.value=440;const d=ac.createMediaStreamDestination();o.connect(d);o.start();return d.stream}`);
  check(await A.until(`const b=document.getElementById('prTune'),r=b?.getBoundingClientRect();return !!r&&r.width>0&&r.bottom<innerHeight&&/Stemapparaat/.test(b.textContent)`), 'Oefenen: Stemapparaat in the header, above the fold');
  await A.click('#prTune');
  check(await A.until(`return document.getElementById('tunerDlg')?.open&&/microfoon/.test(document.getElementById('tuAsk').textContent)&&/niets opgenomen of verstuurd/.test(document.getElementById('tuAsk').textContent)`), 'the tuner explains the microphone before asking');
  await A.click('#tuStart');
  check(await A.until(`return document.getElementById('tuNote').textContent==='A4'&&/zuiver/.test(document.getElementById('tuCents').textContent)`, 8000), 'the tuner reads A4, in tune',
    await A.ev(`return [document.getElementById('tuNote')?.textContent, document.getElementById('tuCents')?.textContent, document.getElementById('tuHz')?.textContent, document.getElementById('tuErr')?.textContent]`));
  await A.ev(`const i=document.getElementById('tuA4');i.value='442';i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return /−?-?8 cent|-8 cent|te laag/.test(document.getElementById('tuCents').textContent)`, 5000), 'with A4 = 442 Hz the same tone reads low', await A.ev(`return document.getElementById('tuCents').textContent`));
  await A.ev(`document.getElementById('tunerDlg').close()`);

  // ---------- stage plot + the read-only link, signed out ----------
  // An empty plan starts from the members' fixed roles: one tap puts the line-up on the stage.
  const rolesBefore = await A.ev(`const me=await (await fetch('/api/me')).json();const ms=await (await fetch('/api/members')).json();const m=ms.find(x=>x.id===me.id);return m?{roles:m.roles??[],usual:m.usual??m.roles??[]}:null`);
  check((await A.ev(req('PUT', '/api/planner/roles', { roles: ['zang', 'gitaar'], usual: ['zang', 'gitaar'] }))).status < 300, 'fixed roles for the plot');
  const players={};
  const player=async (invite,name)=>{
    const tab=await newPage(BASE);
    await tab.join(invite,name); players[name]=tab;
    return (await tab.ev(req('GET','/api/me'))).j.id;
  };
  const anna=(await A.ev(req('GET','/api/me'))).j.id;
  const [bram,lies,jules,vera]=await Promise.all([player(BASS,'Bram'),player(WIND,'Lies'),player(KIT,'Jules'),player(SUB,'Vera')]);
  check((await A.ev(req('PUT',`/api/members/${vera}/tier`,{tier:'invaller'}))).status<300,'the stand-in only plays the gig');
  const parts=(member,...roles)=>roles.map((role,i)=>({member,role,lead:i===0,own_part:role==='zang'}));
  const others=[...parts(anna,'gitaar','zang'),...parts(lies,'altsaxofoon','toetsen'),...parts(jules,'drums','backings')];
  check((await A.ev(req('PUT','/api/planner/lineup',{slots:[...others,...parts(bram,'bas','zang')]}))).status===200,'four players with two parts each');
  await A.go(`/band/podium?event=${ev.id}`);
  check(await A.until(`return location.pathname.endsWith('/band/podiumplan') && location.search==='?event=${ev.id}' && !!document.querySelector('#ppGrid')`), 'the Podiumplan alias retains the selected date');
  await A.go("/band/podiumplan");
  check(await A.until(`return document.querySelector('#ppStart [data-p=fill]')&&document.getElementById('ppStart').textContent.includes('Begin met jullie bezetting')`), 'Podiumplan: an empty plan offers Begin met jullie bezetting');
  await A.click('#ppStart [data-p=fill]');
  const filled = await A.until(`const p=await (await fetch('/api/stageplot')).json();return p.rev>0&&p.body.items.length>=2&&p.body`, 8000);
  const bass=filled?.items?.find(i=>i.m===bram);
  check(filled?.items?.length===4 && filled.inputs.length===12 && bass?.roles.length===2 && filled.items.some(i=>i.m===jules && i.y<25) && !filled.items.some(i=>i.m===vera),'four players, twelve channels and the singing drummer stays at the back',filled);
  check(filled?.inputs?.some(i=>i.who==='Bram' && i.mic==='DI') && filled.inputs.some(i=>i.who==='Bram' && i.mic==='SM58'),'both the bass and vocal microphone have an owner');
  for(const w of [390,1440]){
    await A.size(w,w===390?844:900);
    check(await A.until(`const people=[...document.querySelectorAll('#ppGrid .k-persoon')];
      const inputs=[...document.querySelectorAll('#ppIn tbody td:not(:last-child)')];
      return !document.querySelector('.pppal [data-add=bas]')&&people.length===4&&people.every(p=>/kana(?:al|len) [0-9]/i.test(p.innerText))&&inputs.length===72&&
      (innerWidth>600||inputs.every(td=>td.querySelector('.ppfield')?.offsetWidth))`,2000),'people have named channels and every phone field has a visible label at '+w);
    if(process.env.E2E_SHOTS){await A.ev(`document.querySelector('#ppIn').scrollIntoView()`);await A.shot(`${process.env.E2E_SHOTS}/plot-inputs-${w}.png`)}
  }
  const availability=async(tab,answer)=>check((await tab.ev(req('PUT','/api/planner/availability',{day:DAY,part:'avond',answer}))).status<300,'answer '+answer);
  await availability(players.Bram,'niet');
  await availability(players.Jules,'misschien');
  const absent=(await A.ev(req('GET',`/api/stageplot?event=${ev.id}`))).j;
  check(!absent.own && absent.body.items.some(i=>i.m===bram && i.out && i.x===bass.x) && absent.body.inputs.filter(i=>i.who==='Bram'&&i.out).length===2 && absent.body.items.some(i=>i.m===jules&&!i.out),'only a firm absence silences the channels before any line-up edit');
  await A.go(`/band/podiumplan?event=${ev.id}`);
  for(const w of [390,1440]){
    await A.size(w,w===390?844:900);
    check(await A.until(`return [...document.querySelectorAll('#ppGrid .ppout')].some(i=>i.textContent.includes('Bram') && getComputedStyle(i).textDecorationLine==='line-through')&&document.querySelector('.pppeople')?.textContent.includes('niet deze avond')`,2500),'absent spot and reason at '+w);
    if(process.env.E2E_SHOTS){await A.ev(`document.querySelector('#ppGrid')?.scrollIntoView()`);await A.shot(`${process.env.E2E_SHOTS}/gig-absent-${w}.png`)}
  }
  await A.go('/agenda');
  for(const w of [390,1440]){
    await A.size(w,w===390?844:900);
    check(await A.until(`const r=document.querySelector('#agList [data-gig="${ev.id}"] .agline');
      const marks=[...r?.querySelectorAll('.agmark')??[]],drum=marks.find(m=>m.textContent.includes('Jules'));
      // W23: for whoever may manage the date the missing parts are a tap of their own (.agmiss), beside the line.
      const gap=document.querySelector('#agList [data-gig="${ev.id}"] .agmiss')?.textContent??'', all=(r?.textContent??'')+' '+gap;
      return marks.length===4 && drum?.classList.contains('maybe') && drum.querySelectorAll('svg').length===2 && r.textContent.includes('+ 1?')&&!/Mist:.*drums/i.test(all) && all.includes('bas')`,3000),'a drummer who also sings appears once, doubtful, while bass is missing at '+w);
    if(process.env.E2E_SHOTS){await A.ev(`document.querySelector('#agList [data-gig="${ev.id}"]')?.scrollIntoView()`);await A.shot(`${process.env.E2E_SHOTS}/gig-komend-${w}.png`)}
  }
  await A.go('/band/podiumplan');
  check(await A.until(`return !document.querySelector('#ppGrid .ppout')&&document.querySelector('#ppGrid')?.textContent.includes('Bram')`),'the regular plan remains unchanged');
  check((await A.ev(req('PUT',`/api/planner/events/${ev.id}/lineup`,{slots:[...others,...parts(vera,'bas')]}))).status===200,'the gig has its own line-up');
  const tonight=(await A.ev(req('GET',`/api/stageplot?event=${ev.id}`))).j;
  check(!tonight.own && tonight.body.items.some(i=>i.m===vera && i.x===bass?.x && i.for==='Bram') && tonight.body.inputs.some(i=>i.who==='Vera' && i.out),'the stand-in takes the bass position and the omitted mic is struck');
  await A.ev(`window.print=()=>{};document.querySelector('#bPlot [data-p=print]').click()`);
  check(await A.ev(`return document.querySelectorAll('#print .k-persoon').length===4 && document.querySelector('#print thead')?.textContent.includes('Wie')`),'the printout has names, parts and channels');
  await A.size(390,844);
  check(await A.until(`const grid=document.querySelector('#ppGrid'),row=document.querySelector('#ppIn tbody tr');return grid && row && Math.abs(grid.clientWidth/grid.clientHeight-4/3)<0.04 && getComputedStyle(row).display==='grid' && row.getBoundingClientRect().right<=390 && [...grid.querySelectorAll('.k-persoon')].every(i=>i.offsetHeight>=44)`),'phone: full-width 4:3 stage, readable cards and touch targets');
  const engineer=await newPage(BASE);
  const readLink=(await A.ev(req('POST','/api/stageplot/links'))).j;
  await engineer.size(390,844);
  await engineer.send('Page.navigate',{url:readLink.url});
  check(await engineer.until(`return document.querySelectorAll('.stage .k-persoon').length===4 && document.querySelector('.channels thead')?.textContent.includes('Wie') && [...document.querySelectorAll('.channels tbody tr')].filter(row=>row.textContent.includes('Bram')).length===2 && document.documentElement.scrollWidth<=390`),'signed out: the engineer can see both parts on a phone');
  await A.ev(req('DELETE',`/api/stageplot/links/${readLink.ref}`));
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(400); await A.ev(`document.querySelector('#bPlot')?.scrollIntoView({block:'start'})`); await sleep(250); await A.shot(`${process.env.E2E_SHOTS}/u66-podium-${w}.png`) }
  await A.size(1280, 860);
  const cur = (await A.ev(req('GET', '/api/stageplot'))).j;
  check((await A.ev(req('PUT', '/api/stageplot', { body: { items: [], inputs: [] }, rev: cur.rev }))).status === 200, 'plot emptied again');
  if (rolesBefore) await A.ev(req('PUT', '/api/planner/roles', rolesBefore));
  await A.go("/band/podium");
  check(await A.until(`return document.getElementById('bPlot')&&!document.getElementById('bPlot').hidden&&document.querySelector('[data-add=mic]')`), 'the Podium tab: stage plot and input list');
  await A.click('[data-add=mic]'); await sleep(100);
  await A.ev(`const i=document.getElementById('ppLabel');i.value='Anna';i.dispatchEvent(new Event('input',{bubbles:true}))`);
  await A.click('[data-add=monitor]'); await sleep(100);
  const g = await A.ev(`const g=document.getElementById('ppGrid').getBoundingClientRect(),d=document.querySelector('[data-it="1"]').getBoundingClientRect();return {gx:g.x,gy:g.y,gw:g.width,gh:g.height,x:d.x+d.width/2,y:d.y+d.height/2}`);
  await mouse('mousePressed', g.x, g.y);
  for (let i = 1; i <= 5; i++) await mouse('mouseMoved', g.x + (g.gx + g.gw * 0.5 - g.x) * i / 5, g.y + (g.gy + g.gh * 0.2 - g.y) * i / 5);
  await mouse('mouseReleased', g.gx + g.gw * 0.5, g.gy + g.gh * 0.2);
  await A.click('[data-p=addin]'); await sleep(100);
  await A.ev(`const r=document.querySelector('#ppIn tbody tr:last-child');const s=(f,v)=>{const i=r.querySelector('[data-f='+f+']');i.value=v;i.dispatchEvent(new Event('input',{bubbles:true}))};s('src','Kick');s('mic','Beta 52');s('stand','kort')`);
  const plot = await A.until(`const p=await (await fetch('/api/stageplot')).json();return p.rev>0&&p.body.items.length===2&&p.body.inputs[0]?.mic==='Beta 52'&&p.body`, 8000);
  check(plot && plot.items[0].l === 'Anna' && Math.abs(plot.items[1].x - 50) <= 2 && Math.abs(plot.items[1].y - 20) <= 2, 'positions placed, labelled and dragged; the input list saved', { plot, g });
  if (SHOTS) { await A.ev(`document.getElementById('bPlot').scrollIntoView()`); await A.shot(SHOTS + '/gig-plot-top.png') }
  await A.click('[data-p=link]');
  const url = await A.until(`return document.getElementById('ppUrl')?.value`);
  check(/\/optreden\/[A-Za-z0-9_-]+$/.test(url || ''), 'a read-only link for the sound engineer: the one gig link', url);
  if (SHOTS) await A.shot(SHOTS + '/gig-plot.png');
  const O = await newPage(BASE); // a fresh browser context: signed out
  await O.send('Page.navigate', { url }); await sleep(800);
  const view = await O.ev(`return document.body.innerText`);
  check(/Podiumplan · Gigband/.test(view) && /Anna/.test(view) && /Monitor/.test(view) && /Beta 52/.test(view), 'signed out: the plot and the input list', view);
  check(!/Wij lopen|al jaren hier|la la|06-12345678|Joost/.test(view) && !(await O.ev(`return !!document.querySelector('script')`)), 'no lyrics, no contacts, no script');
  // A link saved before the merge (/podiumplan/{token}) lands on the same page.
  const old = url.replace('/optreden/', '/podiumplan/');
  await O.send('Page.navigate', { url: old }); await sleep(800);
  check(await O.ev(`return location.pathname.startsWith('/optreden/')`) && /Podiumplan · Gigband/.test(await O.ev(`return document.body.innerText`)), 'an old /podiumplan link redirects to the gig link', old);
  await A.ev(`document.querySelector('[data-p=revoke]').click()`); await sleep(100);
  await A.ev(`document.querySelector('[data-p=revoke]').click()`);
  check(await A.until(`const p=await (await fetch('/api/stageplot')).json();return p.links.length===0`), 'Intrekken removes the link');
  await O.send('Page.navigate', { url }); await sleep(800);
  check(/werkt niet meer/.test(await O.ev(`return document.body.innerText`)), 'the revoked link no longer works');
  finish();
} catch (e) { finish(e) }
