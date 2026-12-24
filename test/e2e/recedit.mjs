import { listenShots } from './listenshots.mjs';
// Browser test of the recording editor (recstudio.ts, /opnames/{id}/bewerken):
// a quiet generated WAV (talk, a song, silence, talk, a song) is uploaded and
// opens in the editor; then segments and their verbs (split, merge, skip,
// link, remove) with previews and undo, dragging and nudging a boundary,
// navigation when zoomed (wheel pans, Ctrl+wheel zooms, the overview window,
// click to seek, scrubbing the playhead, pinch on a touch screen), playback
// of skipped parts in the editor and as the band hears it, levels
// (normalising, the recording's volume, clipping), detection suggestions,
// the context menu, the shortcut overlay and the selection for an edition.
// usage: node test/e2e/recedit.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, OTHER] = process.argv.slice(2);

// 130 s mono WAV at 22.05 kHz, deliberately quiet (about -30 dBFS).
const MAKE_WAV = `
  const rate=22050, sec=130, n=rate*sec, data=new Int16Array(n), Q=0.06;
  let seed=11; const r=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32};
  const put=(i,v)=>{data[i]=Math.max(-32767,Math.min(32767,Math.round(v*Q*32767)))};
  const chords=[[110,138.6,164.8],[98,123.5,146.8],[87.3,110,130.8],[82.4,103.8,123.5]];
  const music=(a,b)=>{for(let i=a*rate;i<b*rate;i++){const t=i/rate,ch=chords[Math.floor(t/2)%4];let s=0;
    for(const f of ch)for(let h=1;h<=4;h++)s+=0.05/h*Math.sin(2*Math.PI*f*h*t);
    const bt=t%0.5,e8=t%0.25;s+=bt<0.12?Math.exp(-bt*30)*(0.35*Math.sin(2*Math.PI*55*bt)+0.25*(r()*2-1)):0;s+=e8<0.04?Math.exp(-e8*90)*0.08*(r()*2-1):0;put(i,s)}};
  const talk=(a,b)=>{let i=a*rate;const end=b*rate;while(i<end){const syl=3+Math.floor(r()*6);
    for(let k=0;k<syl&&i<end;k++){const len=Math.round((0.1+r()*0.15)*rate),f0=100+r()*80,amp=0.15+r()*0.2;let ph=0;
      for(let j=0;j<len&&i+j<end;j++){const env=Math.sin(Math.PI*j/len)**2;ph+=f0/rate;put(i+j,amp*env*(2*(ph%1)-1)*0.6)}
      i+=len+Math.round((0.04+r()*0.08)*rate)}
    i+=Math.round((0.3+r()*0.6)*rate)}};
  const quiet=(a,b)=>{for(let i=a*rate;i<b*rate;i++)put(i,(r()*2-1)*0.003)};
  talk(0,15); music(15,65); quiet(65,72); talk(72,80); music(80,130);
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  window.__wav=new File([b],'stille-repetitie.wav',{type:'audio/wav'});`;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.size(1440, 900);
  const song = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:'Title: Zachte ballade\\n\\n[Intro]\\nC G\\n'})})).json()`);
  const arrangement = await A.ev(`return (await fetch('/api/songs/${song.id}/versions',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Akoestisch',base:${song.rev}})})).json()`);
  check(arrangement.id>0, 'an alternate arrangement to tag');
  await A.go('/opnames');
  await A.click('#rNew');
  await A.until(`return document.getElementById('rFile')`);
  await A.ev(MAKE_WAV);
  await A.ev(`const dt=new DataTransfer();dt.items.add(window.__wav);const i=document.getElementById('rFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.until(`return !document.querySelector('#rForm [type=submit]').disabled`);
  await A.click('#rForm [type=submit]');
  const id = await A.until(`const m=/^\\/opnames\\/(\\d+)/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&+m[1]`, 8000);
  const rec = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state==='draft'&&r.chapters.length===2&&r`, 60000);
  check(rec && rec.chapters.length === 2, 'upload analysed: two songs', rec?.chapters);
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/${id}/bewerken'&&!document.getElementById('recEd').hidden&&document.getElementById('reMain')`, 10000), 'after the upload the editor opens (its own full-window shell, own route)');
  check(rec && rec.peak_ref < -15 && rec.peak_ref > -40, 'levels: the analysis measured how quiet the file is (peak_ref)', rec?.peak_ref);

  const au = `document.getElementById('recAudio')`;
  const R = `(await (await fetch('/api/recordings/${id}')).json())`;
  const view = () => A.ev(`return document.getElementById('recEd').dataset.view.split(',').map(Number)`);
  const key = (k, o = {}) => A.ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,...${JSON.stringify(o)}}))`);
  const seg = () => A.ev(`return [...document.querySelectorAll('#reSide .re-segs [data-si]')].map(b=>b.textContent)`);
  await A.until(`return ${au}.readyState>=1`, 8000);

  // ----- one timeline of segments -----
  const segs0 = await seg();
  check(segs0.length >= 4 && segs0.filter(t => t.startsWith('Nummer')).length === 2 && segs0.filter(t => t.startsWith('Pauze')).every(t => t.includes('overslaan')), 'segments: songs and pauses on one timeline, talk skipped', segs0);
  check(await A.ev(`return document.querySelector('#reSrc .rbadge.own')?.textContent.includes('Privé bron')`), 'the private source is marked as such');

  // ----- the verbs: preview, split, undo, merge, skip, link, remove -----
  await listenShots(A, 'studio', '#recEd');
  await A.ev(`${au}.currentTime=30`); await sleep(200);
  await A.ev(`document.querySelector('[data-v=split]').dispatchEvent(new FocusEvent('focusin',{bubbles:true}))`);
  check((await A.text('#reHint')).startsWith('Voorbeeld — Splitsen: “Nummer 1” wordt twee liedjes'), 'pointing at a verb previews what it will do', await A.text('#reHint'));
  await A.ev(`document.querySelector('[data-v=split]').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))`);
  check(await A.ev(`return document.querySelector('[data-v=merge]').dataset.tip.includes('Samenvoegen')&&document.querySelector('[data-v=skip]').dataset.tip.includes('de band')`), 'every verb has a plain Dutch tooltip');
  await key('s');
  check(await A.until(`return ${R}.chapters.length===3`, 8000), 'S splits the song at the playhead into two songs');
  await key('z', { ctrlKey: true });
  check(await A.until(`return ${R}.chapters.length===2`, 8000), 'Ctrl+Z undoes it');
  await key('z', { ctrlKey: true, shiftKey: true });
  check(await A.until(`return ${R}.chapters.length===3`, 8000), 'Shift+Ctrl+Z redoes it');
  await A.ev(`document.querySelector('#reSide [data-si="1"]').click()`);
  await key('v');
  check(await A.until(`const r=${R};return r.chapters.length===2&&r.chapters[0].end>60`, 8000), 'V merges the selected song with the next one');
  // the pause between the songs: hear it in the band's playback (O), then skip it again
  const pause = await A.ev(`const b=[...document.querySelectorAll('#reSide [data-si]')].find(b=>b.textContent.startsWith('Pauze')&&+b.dataset.si>1);b.click();return +b.dataset.si`);
  await key('o');
  check(await A.until(`return ${R}.skips.every(s=>s.start<60||s.start>75)`, 8000), 'O turns skipping off for the selected pause');
  await key('o');
  check(await A.until(`return ${R}.skips.some(s=>s.start>60&&s.start<70)`, 8000), 'O again: skipped');
  // link the second song to a band song
  await A.ev(`document.querySelector('#reSide [data-si="${pause + 1}"]').click()`);
  const label = () => A.ev(`const l=document.getElementById('reTitleL');return l&&[l.firstChild.textContent.trim(),l.querySelector('input').placeholder,l.querySelector('input').value]`);
  const l0 = await label();
  check(l0 && l0[0] === 'Naam van het stuk', 'an unlinked segment: a piece can have its own name', l0);
  await A.ev(`const s=document.getElementById('reSong');s.value='${song.id}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const r=${R};return r.chapters[1].song===${song.id}&&r.chapters[1].title===''`, 8000), 'Koppelen: the song is linked; it names the segment, no subtitle');
  check(await A.until(`return document.querySelector('#reVersion')?.options.length===2`), 'a linked song offers both versions');
  await A.ev(`const s=document.querySelector('#reVersion');s.value='${arrangement.id}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return ${R}.chapters[1].version===${arrangement.id}`,8000), 'the chosen arrangement is saved on the chapter');
  for (const w of [390,1440]) {
    await A.size(w,w===390?844:900);
    await A.ev(`document.querySelector('#reVersion').scrollIntoView({block:'center'})`);
    check(await A.ev(`const v=document.querySelector('#reVersion');return v.getBoundingClientRect().right<=innerWidth+1&&v.value==='${arrangement.id}'`),'the chosen version fits at '+w);
    if(process.env.SHOTS) { await sleep(180); await A.shot(process.env.SHOTS+'/chapter-version-'+w+'.png') }
  }
  const l1 = await A.until(`const l=document.getElementById('reTitleL');return l&&l.firstChild.textContent.trim()==='Ondertitel'&&[l.querySelector('input').placeholder,l.querySelector('input').value,document.querySelector('#reSide .re-songh b')?.textContent]`);
  check(l1 && l1[0].includes('eerste poging') && l1[1] === '' && l1[2] === 'Zachte ballade', 'linked: the song is the heading and the field becomes "Ondertitel (bv. eerste poging, warming-up)"', l1);
  await key('Delete');
  check(await A.until(`return ${R}.chapters.length===1`, 8000), 'Delete: the song becomes a pause (the audio stays)');
  await key('z', { ctrlKey: true });
  check(await A.until(`return ${R}.chapters.length===2`, 8000), 'and back with undo');
  // Naming (takename.ts): a subtitle on the linked song, a title on the unlinked one.
  {
    const pick = (start) => A.ev(`[...document.querySelectorAll('#reSide .re-segs [data-si]')].find(b=>b.textContent.startsWith(${JSON.stringify(start)})).click()`);
    const type = (v) => A.ev(`const i=document.getElementById('reTitle');i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}))`);
    await pick('Zachte ballade');
    await type('warmup');
    check(await A.until(`return ${R}.chapters[1].title==='warmup'`, 8000), 'the subtitle is saved as the segment\'s own title');
    await pick('Nummer');
    check((await label())?.[0] === 'Naam van het stuk', 'back on the unlinked segment: "Naam van het stuk"');
    await type('Jam in E');
    check(await A.until(`return ${R}.chapters[0].title==='Jam in E'`, 8000), 'an unlinked segment keeps its own title');
    await pick('Zachte ballade');
    const names = await seg();
    check(names.some(t => t.startsWith('Zachte ballade · warmup')) && names.some(t => t.startsWith('Jam in E')), 'segments: "Zachte ballade · warmup" and "Jam in E"', names);
    // the title equal to the song's name shows no subtitle
    await type('zachte ballade');
    await A.until(`return ${R}.chapters[1].title==='zachte ballade'`, 8000);
    await pick('Jam in E'); await pick('Zachte ballade');
    check((await label())?.[2] === '' && (await seg()).some(t => t.startsWith('Zachte ballade') && !t.includes('·')), 'a title equal to the song: kept, shown as no subtitle', await label());
    await type('warmup');
    await A.until(`return ${R}.chapters[1].title==='warmup'`, 8000);
  }

  // ----- navigation when zoomed -----
  const box = await A.ev(`const r=document.getElementById('reMain').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}`);
  const wheel = (dy, mods = 0, dx = 0) => A.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x + box.w / 2, y: box.y + box.h / 2, deltaX: dx, deltaY: dy, modifiers: mods });
  const [s0, w0] = await view();
  check(s0 === 0 && Math.abs(w0 - 130) < 1, 'the whole recording in view at first', [s0, w0]);
  await wheel(-300, 2); // Ctrl + wheel
  await sleep(150);
  const [s1, w1] = await view();
  check(w1 < w0 / 4 && s1 > 0, 'Ctrl + wheel zooms in at the pointer', [s1, w1]);
  await wheel(200); await sleep(150);
  const [s2] = await view();
  check(s2 > s1, 'zoomed in, the plain wheel pans (never stuck)', [s1, s2]);
  await wheel(0, 0, -200); await sleep(150);
  check((await view())[0] < s2, 'a sideways trackpad scroll pans back');
  const pe = (sel, type, x, y, o = {}) => `{const c=document.querySelector(${JSON.stringify(sel)}),r=c.getBoundingClientRect();c.dispatchEvent(new PointerEvent('${type}',{bubbles:true,pointerId:${o.id ?? 1},pointerType:'${o.pt ?? 'mouse'}',clientX:r.left+${x},clientY:r.top+${y},button:0,isPrimary:${o.id ? o.id === 1 : true},shiftKey:${!!o.shift},altKey:${!!o.alt}}))}`;
  // drag the background: pans, does not seek
  await A.ev(`${au}.currentTime=50`); await sleep(100);
  // A fixed 300px can land on the chapter handle when the sidebar changes width.
  const [s3, w3] = await view();
  const first = await A.ev(`return ${R}.chapters[0]`);
  const pan = box.w * 0.2;
  check(s3 + w3 * 0.2 > first.start && s3 + w3 * 0.2 < first.end, 'pan starts inside the song', {s3, w3, pan});
  await A.ev(`${pe('#reMain', 'pointerdown', pan, 200)};${pe('#reMain', 'pointermove', pan + 60, 200)};${pe('#reMain', 'pointermove', pan + 200, 200)};${pe('#reMain', 'pointerup', pan + 200, 200)}`);
  const [s4] = await view();
  check(s4 < s3 && Math.abs((await A.ev(`return ${au}.currentTime`)) - 50) < 0.05, 'dragging the background pans without seeking', [s3, s4]);
  // the overview window drags the view
  const ov = await A.ev(`const r=document.getElementById('reOv').getBoundingClientRect();return {w:r.width}`);
  const [s5, w5] = await view();
  const wx = (s5 / 130) * ov.w + 3;
  await A.ev(`${pe('#reOv', 'pointerdown', wx, 20)};${pe('#reOv', 'pointermove', wx + ov.w * 0.3, 20)};${pe('#reOv', 'pointerup', wx + ov.w * 0.3, 20)}`);
  const [s6] = await view();
  check(Math.abs(s6 - Math.min(130 - w5, s5 + 39)) < 1.5, 'dragging the overview window pans', [s5, s6]);
  // a click seeks
  await A.ev(`${pe('#reMain', 'pointerdown', 200, 200)};${pe('#reMain', 'pointerup', 200, 200)}`);
  const clicked = await A.ev(`return ${au}.currentTime`);
  check(Math.abs(clicked - ((await view())[0] + (200 / box.w) * (await view())[1])) < 0.3, 'a click seeks there', clicked);
  // dragging the playhead scrubs (and plays while scrubbing)
  await A.ev(`${pe('#reMain', 'pointerdown', 200, 10)};${pe('#reMain', 'pointermove', 260, 10)}`);
  await sleep(120);
  await A.ev(`${pe('#reMain', 'pointermove', 400, 10)}`);
  const scrubbing = await A.ev(`return [${au}.currentTime,!${au}.paused]`);
  await A.ev(`${pe('#reMain', 'pointerup', 400, 10)}`);
  check(scrubbing[0] > clicked + 0.5 && scrubbing[1], 'dragging the playhead scrubs, audibly', { clicked, scrubbing });
  check(await A.until(`return ${au}.paused`), 'and stops when let go');
  // zoom buttons and fit
  await A.click('[data-e=fitall]');
  check((await view())[1] > 129, 'Alles: the whole recording');
  await A.ev(`document.querySelector('#reSide [data-si="1"]').click()`);
  await A.click('[data-e=fitseg]');
  const [fs, fw] = await view(), r1 = await A.ev(`return ${R}`);
  check(fs <= r1.chapters[0].start && fs + fw >= r1.chapters[0].end && fw < 80, 'Segment: the selected segment fills the view', [fs, fw]);

  // ----- a boundary: drag (snaps to silence), then nudge with the keyboard -----
  const end0 = r1.chapters[0].end;
  check(end0 === first.end, 'panning and seeking preserve the chapter boundary');
  const bx = ((end0 - fs) / fw) * box.w;
  await A.ev(`${pe('#reMain', 'pointerdown', bx, 40)};${pe('#reMain', 'pointermove', bx - 20, 40)};${pe('#reMain', 'pointermove', bx - 40, 40, { alt: true })};${pe('#reMain', 'pointerup', bx - 40, 40, { alt: true })}`);
  const end1 = await A.until(`const c=${R}.chapters[0];return Math.abs(c.end-${end0})>0.5&&c.end`, 8000);
  check(end1 && Math.abs(end1 - (end0 - (40 / box.w) * fw)) < 0.2, 'dragging a boundary moves it (Alt: exactly where let go)', { end0, end1 });
  await key('ArrowRight');
  check(await A.until(`return Math.abs(${R}.chapters[0].end-${end1 + 0.1})<0.002`, 8000), '→ nudges the chosen boundary by 0,1 s');
  await key('Escape');
  await key('z', { ctrlKey: true }); await key('z', { ctrlKey: true });
  check(await A.until(`return Math.abs(${R}.chapters[0].end-${end0})<0.002`, 8000), 'undo puts it back');

  // ----- playback: the editor plays skipped parts; "as the band hears it" skips them -----
  await A.ev(`${au}.currentTime=3;window.__t=[];${au}.addEventListener('timeupdate',()=>window.__t.push(${au}.currentTime))`);
  await A.send('Runtime.evaluate', { expression: `document.getElementById('rePlay').click()`, userGesture: true });
  await sleep(1500);
  const heard = await A.ev(`return window.__t`);
  check(heard.length > 2 && heard.every(t => t < 6), 'the editor plays a skipped part (seeking into it plays it)', heard.slice(0, 6));
  await A.ev(`const c=document.getElementById('reBand');c.click()`);
  await sleep(1200);
  check((await A.ev(`return ${au}.currentTime`)) > 14, '"Speel zoals de band hoort" skips it', await A.ev(`return ${au}.currentTime`));
  await A.ev(`const c=document.getElementById('reBand');c.click()`);
  check(await A.until(`return Math.abs(Number(document.getElementById('reMeterTxt').textContent.replace('−','-').replace(',','.')))<60`, 3000), 'the level meter moves while playing', await A.text('#reMeterTxt'));
  await A.ev(`${au}.pause()`);

  // ----- levels: normalising, volume, clipping -----
  check(await A.ev(`return document.getElementById('reNorm').getAttribute('aria-pressed')`) === 'true', 'Normaliseren is on (the band hears it at a good level)');
  const boost = await A.ev(`return document.querySelector('#reNorm + .small').textContent`);
  check(+(/\+(\d+(?:,\d)?)/.exec(boost)?.[1] ?? '0').replace(',', '.') > 15, 'a quiet recording: normalising boosts it a lot', boost);
  await A.click('[data-gd="6"]');
  check(await A.until(`return ${R}.gain===6`, 8000), 'the recording\'s volume is saved in the edit document');
  check(await A.until(`return document.getElementById('reLvlStat').textContent.includes('te hard op')`), 'too loud: clipping is shown', await A.text('#reLvlStat'));
  await A.click('[data-e=clipfix]');
  check(await A.until(`const r=${R};return r.gain<6&&!document.getElementById('reLvlStat').textContent.includes('te hard op')&&r`, 8000), '"Oplossen" lowers the volume until nothing clips',
    await A.ev(`return [${R}.gain,document.getElementById('reLvlStat').textContent]`));
  await A.click('#reNorm');
  check(await A.until(`return ${R}.norm===false`, 8000), 'Normaliseren off is saved too');
  await key('z', { ctrlKey: true });
  check(await A.until(`return ${R}.norm===true`, 8000), 'and undone');

  // ----- detection suggestions -----
  await A.ev(`document.querySelector('#reSide [data-si="3"]').click()`);
  await key('Delete');
  await A.until(`return ${R}.chapters.length===1`, 8000);
  await A.ev(`document.getElementById('reSugg').open=true`);
  await A.click('[data-e=propose]');
  check(await A.until(`return document.querySelectorAll('#reSugg [data-sga]').length>0`, 8000), 'Opnieuw voorstellen: the detection suggests what differs');
  await A.click('#reSugg [data-sga="0"]');
  check(await A.until(`return ${R}.chapters.length===2`, 8000), 'a suggestion accepted brings the song back');

  // ----- context menu, shortcuts -----
  await A.ev(`const c=document.getElementById('reMain'),r=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+200,clientY:r.top+200}))`);
  check(await A.until(`return [...document.querySelectorAll('.ctxm button, #ctx button, [role=menu] button')].some(b=>b.textContent.includes('Splitsen hier'))`), 'right-click: a menu with the segment\'s actions');
  await key('Escape');
  await A.ev(`document.body.click()`);
  await key('?');
  check(await A.until(`return !document.getElementById('reHelp').hidden&&document.getElementById('reHelp').textContent.includes('Samenvoegen')`), '? shows the shortcuts');
  check(await A.ev(`return !!document.activeElement.closest('#reHelp') && document.querySelector('.re-top').inert`), 'shortcuts own focus and disable tools underneath');
  const beforeHelp = await A.text('#reTime');
  await key('ArrowRight');
  check(await A.text('#reTime') === beforeHelp, 'arrow keys in help do not seek the recording');
  await key('Escape');
  check(await A.ev(`return !!document.querySelector('.re-top [data-e=done]') && !document.querySelector('.re-top [data-e=back]')`), 'Klaar is the single exit from the editor toolbar');
  await A.ev(`document.getElementById('recEd').focus()`);
  for (const type of ['keyDown','keyUp']) await A.send('Input.dispatchKeyEvent', { type, key:'Tab', code:'Tab', windowsVirtualKeyCode:9 });
  check(await A.ev(`return document.activeElement.id==='reName'`), 'Tab enters the editor at the recording name');
  await A.ev(`document.getElementById('recEd').focus()`);

  // ----- the selection for an edition (each song its own take; recordings.mjs publishes) -----
  await A.ev(`window.__ed=null;addEventListener('akkoord:edition',e=>{window.__ed={...e.detail,taken:e.defaultPrevented}})`);
  const songs = await A.ev(`return [...document.querySelectorAll('#reSide .re-segs [data-pick]')].map(i=>i.dataset.pick)`);
  for (const k of songs) await A.ev(`document.querySelector('#reSide [data-si="${k}"]').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))`);
  check(await A.until(`return !document.getElementById('rePub').disabled&&document.getElementById('rePubN').textContent==='(2)'`), 'Shift-click picks songs for an edition');
  await A.click('#rePub');
  const ed = await A.until(`return window.__ed`);
  const ids = (await A.ev(`return ${R}`)).chapters.map(c => c.id);
  check(ed && ed.recording === id && JSON.stringify(ed.chapters) === JSON.stringify(ids), '"Selectie publiceren als eigen opname" hands over the chosen chapter ids', ed);
  check(ed?.taken && await A.until(`const d=document.getElementById('rReview');return d?.open&&[...d.querySelectorAll('.rReviewList input')].filter(i=>i.checked).length===${ids.length}`), 'the publishing dialog takes it, with those songs ticked', ed);
  await A.click('#rReview [data-pick=cancel]');
  await A.until(`return !document.getElementById('rReview')`);

  // ----- touch (iPad): pinch zooms -----
  await A.size(820, 1180);
  await A.click('[data-e=fitall]');
  await sleep(200);
  const tb = await A.ev(`const r=document.getElementById('reMain').getBoundingClientRect();return {w:r.width,h:r.height}`);
  check(tb.h > 200, 'iPad portrait: a large waveform', tb);
  await A.ev(`${pe('#reMain', 'pointerdown', 300, 150, { id: 1, pt: 'touch' })};${pe('#reMain', 'pointerdown', 400, 150, { id: 2, pt: 'touch' })};${pe('#reMain', 'pointermove', 200, 150, { id: 1, pt: 'touch' })};${pe('#reMain', 'pointermove', 500, 150, { id: 2, pt: 'touch' })};${pe('#reMain', 'pointerup', 200, 150, { id: 1, pt: 'touch' })};${pe('#reMain', 'pointerup', 500, 150, { id: 2, pt: 'touch' })}`);
  const [, pw] = await view();
  check(pw < 50, 'two fingers apart: pinch zooms in', pw);
  await A.size(1440, 900);

  // ----- Klaar: back to listening, which skips again -----
  await A.click('[data-e=done]');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/${id}'&&document.getElementById('recEd').hidden&&document.querySelector('#rMain [data-a=edit]')`), 'Klaar: back to the simple listening view');
  await A.ev(`${au}.currentTime=3`);
  await A.send('Runtime.evaluate', { expression: `document.getElementById('rPlay').click()`, userGesture: true });
  check(await A.until(`return ${au}.currentTime>14`, 4000), 'listening skips the talk again', await A.ev(`return ${au}.currentTime`));
  await A.ev(`${au}.pause()`);
  await A.click('#rMain [data-a=edit]');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/${id}/bewerken'&&!document.getElementById('recEd').hidden`), 'Bewerken opens the editor again');
  await A.ev(`history.back()`);
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/${id}'&&document.getElementById('recEd').hidden`), 'the browser\'s back button leaves the editor');
  // The session's workspace: from the library (Mijn bronnen) a private source opens straight in the editor,
  // whose toolbar holds the publishing; its listening view has no list of buttons per song.
  check(await A.until(`const m=document.getElementById('rMain');return m.querySelector('.reds')&&!m.querySelector('#rChaps,[data-a=cplay],[data-a=ckeep],[data-a=fav]')`), 'the source\'s listening view: a summary, no per-song buttons');
  // K27 (20 Dec): Opnames is per song and the evenings are in Agenda → Geweest; the source's night page opens in edit mode.
  const src = await A.ev(`return (await (await fetch('/api/recordings/${id}')).json())`);
  await A.go(`/opnames/sessie/n${src.day}_${src.part || ''}_${src.event || 0}/bewerken`);
  check(await A.until(`const p=location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'');return /^\\/opnames\\/sessie\\/n[0-9-]+_[a-z]*_\\d+\\/bewerken$/.test(p)&&!document.getElementById('recEd').hidden&&document.getElementById('recEd').parentElement.id==='rnRec'&&document.querySelector('#rePub')&&document.querySelector('#reSide .re-segs .re-chip.none')`),
    'the source\'s night page opens in edit mode, with "Selectie publiceren" and a chip per song');
  // The editor opens beside the library (desktop and tablet): the library stays usable, its divider works, it hides.
  check(await A.until(`const e=document.getElementById('recEd'),l=document.getElementById('rLib');return e.closest('#vRec')&&l.offsetParent&&!l.inert&&e.getAttribute('aria-modal')==='false'&&e.getBoundingClientRect().left>=l.getBoundingClientRect().right-1`), 'editor beside the library: not modal, the library not inert');
  await A.click('#rlHide');
  check(await A.until(`const v=document.getElementById('vRec').getBoundingClientRect();return getComputedStyle(document.getElementById('rLib')).display==='none'&&document.getElementById('recEd').getBoundingClientRect().left-v.left<130`), 'the library hides: the editor takes the width');
  await A.click('#rLibShow');
  await A.until(`return document.getElementById('rLib').offsetParent`);
  // A phone: the editor is a full window again, the rest inert.
  await A.size(390, 844);
  check(await A.until(`const e=document.getElementById('recEd').getBoundingClientRect();return e.left<=1&&e.top<=60&&e.width>=380&&document.getElementById('recEd').getAttribute('aria-modal')==='true'&&document.getElementById('rLib').closest('[inert]')`), 'phone: the editor is a full window (modal)');
  await A.size(1400, 900);
  // Detection above recreated the second segment from audio alone.
  await A.click(`#reSide [data-si="${songs[1]}"]`);
  await A.ev(`const s=document.getElementById('reSong');s.value='${song.id}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`const r=${R};return !r.chapters[0].song&&r.chapters[1].song===${song.id}`), 'a named jam and a linked take before publishing');
  // Publish both pieces of the uploaded WAV. One was cut and named without a song.
  const B = await newPage(BASE);
  await B.join(OTHER, 'Tess');
  await A.until("return document.querySelector('#rePub:not([disabled])')");
  await A.click('#rePub');
  await A.until("return document.querySelectorAll('#rReview .rReviewList input:checked').length===2");
  await A.click('#rReview [data-pick=publish]');
  const jam = await B.until(`const rs=await (await fetch('/api/recordings')).json();return rs.find(r=>r.take&&r.chapters[0]?.title==='Jam in E')?.id`,60000);
  if (!jam) throw Error('unlinked piece missing after publication: '+JSON.stringify(await A.ev(`return ${R}.chapters.map(c=>[c.title,c.song,c.omit])`)));
  // Wait for both publication jobs and the linked take's peaks before leaving the editor.
  const linked=await B.until(`const rs=await (await fetch('/api/recordings')).json();
    const t=rs.find(r=>r.take&&r.chapters[0]?.song===${song.id});
    if(!t)return false;const r=await(await fetch('/api/recordings/'+t.id)).json();
    return (r.peak_rate||r.peaks?.length)&&r.id`,30000);
  if(!linked)throw Error('Missing published song or peaks: '+JSON.stringify(await B.ev(`return (await(await fetch('/api/recordings')).json()).map(r=>[r.id,r.peak_rate,r.chapters[0]?.song,r.jobs?.map(j=>[j.kind,j.state])])`)));
  const row=`#rList .rs-loose [data-loose="${jam}"]`;
  const named = (p,name) => p.until(`return document.querySelector('${row} .rs-ln')?.textContent==='${name}'`);
  // S54: Per liedje lists songs only; jams and loose pieces have their own tab.
  const loose = async p => { await p.until("return !!document.querySelector('#vRec.active [data-oscope=loose]')"); await p.click('#vRec.active [data-oscope=loose]'); };
  await A.go('/opnames'); await B.go('/opnames'); await loose(A); await loose(B);
  check(await named(A,'Jam in E')&&await named(B,'Jam in E'),'the named jam is on both devices after reload');
  check(await B.ev(`return !document.querySelector('${row} [data-lrename]')`),'only the uploader sees the rename action');
  await A.click(row+' [data-lrename]');
  await A.until("return document.querySelector('dialog.dlg[open] [name=v]')");
  await A.type('dialog.dlg[open] [name=v]','Jam in F');
  await A.click('dialog.dlg[open] [value=ok]');
  check(await named(A,'Jam in F'),'rename from the jam row');
  await B.go('/opnames'); await loose(B);
  check(await named(B,'Jam in F')&&await A.ev(`return ${R}.chapters[0].title==='Jam in F'`),'source and second device agree after reload');

  // Inspect the actual waveform and the moving cursor on the linked take.
  for (const [width,height] of [[390,844],[1440,900]]) {
    await B.size(width,height);
    await B.go(`/opnames/liedje/${song.id}`);
    if (!await B.until("return !!document.querySelector('.sr-t .sr-wave svg rect')",15000)) throw Error('Take waveform missing: '+await B.ev("return JSON.stringify(document.querySelector('#rSongPane')?.innerText.slice(0,320))"));
    // The side list fills from its own request, after the take's waveform.
    if (width === 1440 && await B.until("return !!document.querySelector('#vRec.active [data-oscope=loose]')?.offsetWidth",15000)) await B.click('#vRec.active [data-oscope=loose]'); // S54: jams have their own tab
    if (width === 1440) check(await B.until(`const row=document.querySelector('${row}');const p=row?.querySelector('.rl-play'),l=row?.querySelector('.rs-ln');return !!p&&!!l&&p.getBoundingClientRect().right<=l.getBoundingClientRect().left`,15000),'the jam title clears the play button beside a take');
    await B.click('.sr-t [data-rp]');
    await B.until("return !document.querySelector('#recAudio').paused && document.querySelector('#recAudio').duration>10");
    // currentTime reflects the requested position before timeupdate paints
    // the playhead. Wait for the player to finish this particular seek.
    await B.ev(`const a=document.querySelector('#recAudio');
      delete a.dataset.seekDone;
      a.addEventListener('seeked',()=>{a.dataset.seekDone='1'},{once:true});
      a.currentTime=18`);
    check(await B.until(`const a=document.querySelector('#recAudio');
      return a.dataset.seekDone==='1'&&!a.seeking&&a.currentTime>=18`,15000),width+' linked take finishes seeking'); // a range request on a busy server
    for (const theme of ['light','dark']) {
      await B.ev(`document.documentElement.dataset.theme='${theme}';document.querySelector('.sr-wave').scrollIntoView({block:'center',behavior:'instant'})`);
      const contrast=await B.until(`const head=document.querySelector('.sr-wave .sw-head:not([hidden])');
        if(!head?.offsetWidth || document.querySelector('#recAudio').currentTime<18) return null;
        const wave=head.parentElement.querySelector('svg');
        const rgb=x=>x.match(/[0-9.]+/g).map(Number);
        const lum=x=>rgb(x).slice(0,3).map(n=>n/255).reduce((a,c,i)=>a+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4),0);
        let bg=wave.parentElement;
        while(bg.parentElement&&getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)')bg=bg.parentElement;
        const L=lum(getComputedStyle(bg).backgroundColor);
        const ratio=c=>(Math.max(L,lum(c))+.05)/(Math.min(L,lum(c))+.05);
        return [ratio(getComputedStyle(wave).fill),ratio(getComputedStyle(head).backgroundColor),head.offsetWidth,parseFloat(head.style.left)]`);
      check(contrast?.every((n,i)=>i===3?n>25&&n<85:n>=3),`${width} ${theme}: waveform and moving playhead contrast at least 3:1`,contrast);
      if(process.env.E2E_SHOTS)await B.shot(`${process.env.E2E_SHOTS}/jam-wave-${theme}-${width}.png`);
    }
  }
  finish();
} catch (e) {
  finish(e);
}
