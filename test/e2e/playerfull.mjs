// Brief 13. Exercise the real transport, capture tracks and playback element.
// usage: node test/e2e/playerfull.mjs <baseURL> <invite> [screenshot dir]
import { page, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, SHOTS = process.env.E2E_SHOTS] = process.argv.slice(2);
const meta = { name: 'Vrijdagavond in de studio', day: '2026-12-11', part: 'avond' };
const upload = `
  const rate=16000, n=60*rate, wav=new Uint8Array(44+n*2), dv=new DataView(wav.buffer);
  const tag=(i,s)=>[...s].forEach((c,j)=>wav[i+j]=c.charCodeAt(0));
  const u=(i,x)=>dv.setUint32(i,x,true);
  tag(0,'RIFF');u(4,36+n*2);tag(8,'WAVEfmt ');u(16,16);u(20,65537);
  u(24,rate);u(28,rate*2);u(32,1048578);tag(36,'data');u(40,n*2);
  // A short looping chord with harmonics and a little deterministic noise.
  for(let i=0;i<rate;i++){
    const a=2*Math.PI*i/rate;
    const x=Math.sin(110*a)+Math.sin(165*a)+Math.sin(262*a)+.5*Math.sin(440*a)+.2*Math.sin(1320*a)+.05*Math.sin(i*i);
    dv.setInt16(44+2*i,3700*x*(.65+.35*Math.cos(a*2)),true)
  }
  for(let i=1;i<60;i++) wav.copyWithin(44+i*rate*2,44,44+rate*2);
  const headers={'Content-Type':'application/json','X-Akkoord':'1'};
  const r=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({...${JSON.stringify(meta)},size:wav.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:wav});
  await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers});
  return r.id;`;
try {
  const A = await page(BASE);
  const api = (path, body, method = body ? 'POST' : 'GET') => A.ev(`const r=await fetch('/api/'+${JSON.stringify(path)},{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})});if(!r.ok)throw Error(await r.text());return r.json()`);
  const key = async k => {
    const code = k === 'Escape' ? k : (+k ? 'Digit' : 'Key') + k.toUpperCase();
    for (const type of ['rawKeyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: k === 'Escape' ? 27 : k.toUpperCase().charCodeAt(0) });
  };
  const button = name => A.click(`#recNow [data-n="${name}"]`);
  const shot = async name => { if (SHOTS) { await sleep(220); await A.shot(`${SHOTS}/playerfull-${name}.png`) } };
  await A.join(INV, 'Yara');
  await A.size(1440, 900);
  await A.go('/liedjes');
  const ff = (await api('recordings/caps')).ffmpeg;
  const id = await A.ev(upload);
  const rec = `recordings/${id}`;
  const ready = await A.until(`const r=await (await fetch('/api/${rec}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`, 30000);
  const chapters = [{ title: 'Noorderlicht', start: 0, end: 18, marks: [{ t: 8, label: 'Gitaar valt in' }] },
    { title: 'Lange lijnen', start: 22, end: 40 }, { title: 'Vuurwerk', start: 40, end: 60 }];
  for (const chapter of chapters) {
    const { id } = await api('songs', { body: `Title: ${chapter.title}\n\n[Intro]\nC G Am F\n` });
    chapter.song = id;
  }
  const saved = await api(rec, { ...meta, rev: ready.rev, chapters, skips: [{ start: 18, end: 22 }], norm: false, state: 'draft', duration: 60 }, 'PUT');
  const conv = await api(rec + '/conv', {});
  await api(`convs/${conv.id}/messages`, { text: 'Mooie overgang naar het refrein', at: 29 });
  await A.go('/opnames/' + id);
  await A.until(`return !!document.querySelector('#rPlay')`);
  await A.click('#rPlay');
  await A.until('return !recAudio.paused && recAudio.currentTime > 0');
  await A.click('nav.rail a[href="/liedjes"]');
  await A.until('return !recMini.hidden');
  await A.click('#recMini [data-m=expand]');
  await A.ev(`window.firstAudio=recAudio;window.tracks=[];window.realCapture=recAudio.captureStream;
    recAudio.captureStream=function(){const stream=realCapture.call(this);tracks.push(...stream.getTracks());return stream}`);
  const advancing = async (label, capture, rate = 1, muted = false, volume = 1) => {
    const start = await A.ev('return recAudio.currentTime');
    const ok = await A.until(`const a=document.querySelector('#recAudio'), p=akListen.probe(a);
      return a===firstAudio && !a.paused && a.currentTime>${start}+.05 && a.currentTime<${start}+4 && !p.routed
        && a.playbackRate===${rate} && p.muted===${muted} && Math.abs(p.volume-${volume})<.01
        && tracks.filter(t=>t.readyState==='live').length===${capture ? 1 : 0}
        && [...document.querySelectorAll('audio')].filter(el=>!el.paused).length===1`, 2300);
    check(ok, label, ok || await A.ev('return [recAudio.currentTime,recAudio.playbackRate,akListen.probe(recAudio),tracks.map(t=>t.readyState)]'));
  };
  const art = async mode => {
    const ok = await A.until(`const c=document.querySelector('#playerFull .pf-art');if(!c||c.dataset.mode!=='${mode}'||!c.offsetWidth)return false;
      const t=document.createElement('canvas');t.width=120;t.height=60;
      const g=t.getContext('2d');g.drawImage(c,0,0,120,60);
      const data=g.getImageData(0,0,120,60).data;let pixels=0;
      for(let i=3;i<data.length;i+=4) if(data[i]>8)pixels++;
      return pixels>150 && pixels`, 2000);
    check(ok, `${mode} draws on the visible canvas during playback`, ok || await A.ev(`return document.querySelector('.pf-art')?.dataset.mode`));
  };
  await advancing('plain playback at 100% before opening', false);
  await button('full');
  check(await A.until(`return document.querySelector('#playerFull[open] .pf-blocks')?.childElementCount===3 && document.querySelector('.pf-next').textContent.includes('Lange lijnen') && document.querySelector('.pf-context').textContent.includes('Yara')`), 'Vergroten shows the session, uploader, chapters and next song');
  await advancing('one advancing native stream while analysing', true);
  await art('bars');
  const reduce = on => A.send('Emulation.setEmulatedMedia',{features:on?[{name:'prefers-reduced-motion',value:'reduce'}]:[]});
  await reduce(true);
  await art('meter');
  check(await A.ev("return document.querySelector('[data-n=visual]').title.includes('minder beweging')"), 'meter explains the system default');
  await reduce(false);
  await art('bars');
  await A.ev("tracks.find(t=>t.readyState==='live').stop()");
  await advancing('an ended capture is renewed without replacing the native player', true);
  check(await A.until(`return document.querySelectorAll('.pf-points button').length===2 && document.querySelector('#pfPanel').textContent.includes('Gitaar valt in') && document.querySelector('#pfPanel').textContent.includes('Mooie overgang')`), 'permitted timed comments and markers appear in the lane and sidebar');
  check(!(await api('recordings/judge')).takes.length && !await A.ev(`return !!document.querySelector('#pfPanel [data-judge-key]')`), 'a private source with song links has no rating controls even for its uploader');
  for (const [w,h] of [[1440,900],[1024,768],[1366,768],[1920,1080],[820,1180],[390,844]]) {
    await A.size(w,h); await sleep(100);
    const fit = await A.ev(`const visible=e=>e.top>=0&&e.left>=0&&e.right<=innerWidth+1&&e.bottom<=innerHeight+1;
      return [...document.querySelectorAll('#playerFull [data-exit],#recNow .np-ctl button,#npVol,#playerFull .pf-art')].every(e=>visible(e.getBoundingClientRect())&&e.offsetWidth>0)
        && document.querySelector('.pf-main').scrollWidth<=document.querySelector('.pf-main').clientWidth+1`);
    check(fit, `${w}: art, all transport controls, volume and exit fit on screen`);
    await shot(w);
  }
  await A.click('#playerFull [data-panel]');
  check(await A.ev(`return !pfPanel.hidden && document.activeElement.matches('[data-fold]')`), 'phone opens a sheet with its own close button');
  await shot('sheet');
  await key('Escape');
  check(await A.ev(`return pfPanel.hidden && playerFull.open`), 'first Esc returns from the sheet');
  await A.size(1440,900);
  for (const mode of ['scope','ring','echo','meter']) {
    if (mode === 'scope') await A.click('[data-n=visual]'); else await key('v');
    await art(mode);
    await shot(mode);
  }
  await key('v');
  check(await A.ev(`return playerFull.classList.contains('pf-static') && document.querySelector('.np-wave').clientHeight>100`), 'Uit keeps a large, seekable waveform');
  await advancing('Uit releases capture without seeking or rerouting', false);
  await key('v');
  await reduce(true);
  await art('bars');
  await A.click('#playerFull [data-pitch]');
  await A.click('#pitchDialog [data-tm-rate="0.75"]');
  await A.click('#pitchDialog [data-close-pitch]');
  check(await A.until(`return playerFull.open && npRate.value==='0.75'`), 'the sheet adjusts the full-screen transport in place');
  await A.type('#npVol .vc-r', '65');
  await A.click('#npVol .vc-b');
  const B = await A.newTab();
  await B.send('Page.bringToFront');
  check(await A.until('return document.hidden'), 'another tab hides the player');
  await advancing('hidden releases analysis and preserves rate and mute', false, .75, true, 1);
  await A.send('Page.bringToFront');
  await B.closeTab();
  await A.click('#npVol .vc-b');
  await advancing('visible resumes only one analyser at the previous volume', true, .75, false, .65);
  await key('v');
  await key('Escape');
  check(await A.ev(`return !document.querySelector('#playerFull') && document.activeElement.matches('[data-n=full]')`), 'Esc returns focus to Vergroten');
  await advancing('after exit the same playing element is native with speed and volume intact', false, .75, false, .65);
  await key('f');
  await art('scope');
  await reduce(false);
  await art('scope');
  await button('play');
  await A.until('return recAudio.paused');
  await A.click('.pf-blocks button:nth-child(2)');
  const at = async n => Math.abs(await A.ev('return recAudio.currentTime') - n) < .25;
  check(await at(22), 'chapter click crosses the skipped four seconds');
  // One skip pair, ±15 (the leader, 23 Dec); ← keeps its 5 s step.
  check(await A.ev(`return !document.querySelector('#recNow [data-n=b5],#recNow [data-n=f5]')`), 'Vergroten: one skip pair, ±15');
  await A.ev(`document.activeElement?.blur()`);
  for (const type of ['rawKeyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  check(await at(13), '← −5 follows line time');
  await button('f15'); check(await at(32), '+15 follows line time');
  await button('next'); check(await at(40), 'next chapter');
  await button('prev'); check(await at(22), 'previous chapter');
  await A.click('.pf-points button:nth-child(2)'); check(await at(29), 'comment seeks in the recording');
  await button('ab'); await button('f15'); await button('ab');
  check(await A.ev(`return !!document.querySelector('#recNow [data-n=abx].on')`), 'two taps set A and B');
  await button('abx');
  const rect = await A.ev(`const b=document.querySelector('.np-wave').getBoundingClientRect();return [b.x,b.y+b.height/2,b.width]`);
  for (const [type,v] of [['mousePressed',11],['mouseMoved',24],['mouseReleased',24]]) {
    await A.send('Input.dispatchMouseEvent',{ type, x:rect[0]+rect[2]*v/56, y:rect[1], button:'left', clickCount:1 });
  }
  check(await at(11) && await A.ev(`return Math.abs(parseFloat(document.querySelector('.np-loop').style.width)-13/56*100)<1`), 'drag sets a loop across a skip on the same line');
  await button('abx');
  await A.click('#playerFull [data-exit]');
  await A.ev('recAudio.captureStream=undefined;recAudio.mozCaptureStream=undefined');
  await button('play'); await button('full');
  check(await A.until(`return playerFull.classList.contains('pf-static') && document.querySelector('.np-head').offsetHeight>0`), 'without reversible analysis the waveform and playhead remain');
  await advancing('fallback preserves playback', false, .75, false, .65);
  await A.type('#npVol .vc-r', '155');
  check(await A.until('return akListen.probe(recAudio).routed && akListen.state().limiter && !recAudio.paused'), 'intentional boost still uses the shared limiter');
  await A.type('#npVol .vc-r', '100');
  await key('Escape');
  const ratingKey = `document.querySelector('#pfPanel [data-judge-key]')?.dataset.judgeKey`;
  if (ff) {
    await api(rec + '/publish', { rev: saved.rev });
    const takes = await A.until(`const r=await (await fetch('/api/${rec}')).json();return r.published?.filter(p=>p.take).length===3`, 35000);
    check(takes, 'three published takes available for the queue');
    await A.go('/opnames/sessie/n2026-12-11_avond_0?deel=opnames'); // the library's night page (W60: without deel the address follows the night)
    await A.until(`return !!document.querySelector('#rnHead [data-sa=all]')`);
    await A.click('#rnHead [data-sa=all]');
    await A.until('return !recMini.hidden && !recAudio.paused');
    await A.click('#recMini [data-m=expand]'); await button('full');
    check(await A.ev(`return document.querySelectorAll('#pfPanel [data-item]').length===3 && !pfPanel.textContent.includes('Mooie overgang')`), 'Alles afspelen shows the queue without the private source comment');
    const src = await A.ev('return recAudio.src');
    await A.click('#pfPanel [data-item="1"]');
    check(await A.until(`return recAudio.src!==${JSON.stringify(src)} && !recAudio.paused && document.querySelector('[data-item="1"]').hasAttribute('aria-current')`), 'choosing a queue row updates the same player');
    await key('Escape');
    await button('full');
    check(await A.ev(`return document.querySelector('[data-item="1"]').hasAttribute('aria-current') && !recAudio.paused`), 'the active queue entry survives reopening');
    const first = await A.until(`return ${ratingKey}`);
    check(first, 'the current band take has the real rating control');
    const mode = await A.ev(`return document.querySelector('.pf-art').dataset.mode`);
    await A.click('#pfPanel [data-judge-key]');
    await A.until(`return !!document.querySelector('#judge[open] [data-jnote]')`);
    await key('1');
    check(await A.until(`return document.querySelector('#judge [data-jrate="1"]')?.getAttribute('aria-pressed')==='true'`), 'the rating shortcut saves Goed on the selected take');
    await key('n');
    await key('v'); await key('f');
    check(await A.ev(`return playerFull.open && document.querySelector('.pf-art').dataset.mode==='${mode}' && document.activeElement.matches('#judge [data-jnote]')`), 'V and F never change the player while editing the note');
    const note = 'Veel ruimte voor de tweede stem';
    await A.type('#judge [data-jnote]', note);
    await A.click('#judge [data-jpost]');
    check(await A.until(`return document.querySelector('#pfPanel .jmine')?.textContent.includes('Goed') && document.querySelector('#pfPanel .jexcerpt')?.textContent.includes('${note}')`), 'the saved vote and band note update in the full-screen sidebar');
    await key('Escape');
    check(await A.until(`return playerFull.open && !document.querySelector('#judge[open]')`), 'Esc closes only the rating dialog');
    const snapshot = await api('recordings/judge');
    const rated = snapshot.takes.find(t => t.key === first);
    check(rated.votes[0].note === note && !snapshot.takes.some(t => t.recording === id || t.aliases?.some(x => x.recording === id)), 'the shared ballot has no link to the private session');
    check(await A.ev(`const r=await fetch('/api/recordings/judge',{credentials:'omit'});return !r.ok && !(await r.text()).includes('${note}')`), 'anonymous requests cannot get the band note');
    const peaks = await A.until(`const r=await fetch('/api/recordings/${rated.recording}/peaks');return r.ok && (await r.json()).levels?.length`);
    check(peaks && await A.until(`const c=document.querySelector('#recNow .np-wave canvas'), g=c.getContext('2d');
      const data=g.getImageData(0,Math.floor(c.height*.43),c.width,1).data;
      return data.filter((x,i)=>i%4===3 && x>140).length > c.width/5`),
      'the summary-only queue item repaints actual amplitudes after the server peak index arrives', {peaks});
    const moving = await A.until(`const c=document.querySelector('.pf-art');
      const t=document.createElement('canvas');t.width=120;t.height=60;
      const g=t.getContext('2d');g.drawImage(c,0,0,120,60);
      return [...g.getImageData(0,0,120,28).data].some(v=>v>20)`);
    check(moving, 'the oscilloscope shows actual audio after switching takes',
      await A.ev(`return [recAudio.currentTime,akListen.probe(recAudio),recAudio.src,document.querySelector('.pf-art').dataset.mode]`));
    await shot('rated');
    await A.size(390,844);
    await A.click('#playerFull [data-panel]');
    check(await A.ev(`const b=document.querySelector('#pfPanel [data-judge-key]').getBoundingClientRect();return b.width>0 && b.right<=innerWidth && b.top>=0 && pfPanel.scrollWidth<=pfPanel.clientWidth+1`), 'the phone sheet keeps the rating controls in bounds');
    await shot('rated-phone');
    await A.click('#pfPanel [data-item="0"]');
    check(await A.until(`return pfPanel.hidden && ${ratingKey} && ${ratingKey}!=='${first}' && !pfPanel.textContent.includes('${note}')`), 'changing take clears the previous note and selects the new ballot');
    await A.size(1440,900);
    await button('next');
    check(await A.until(`return ${ratingKey}==='${first}' && pfPanel.textContent.includes('${note}')`), 'next returns to the note for that exact take');
    const other = snapshot.takes.find(t => t.key !== first);
    await api('recordings/refs', { song: rated.song, recording: rated.recording, chapter: rated.chapter }, 'PUT');
    const set = await api('setlists', { name: 'Avond aan de kade', items: [{song:rated.song},{song:other.song}] });
    await A.go('/setlijsten/' + set.id);
    await A.until(`return !!document.querySelector('#lMain [data-a=listen]')`);
    await A.click('#lMain [data-a=listen]');
    await A.until('return !recMini.hidden && !plAudio.paused');
    await A.click('#recMini [data-m=expand]'); await button('full');
    check(await A.until(`return ${ratingKey}==='${first}' && document.querySelectorAll('#pfPanel [data-item]').length===2
      && pfPanel.textContent.includes('${note}') && pfPanel.textContent.includes('Referentie-take van de band') && plAudio.src.includes('/recordings/${rated.recording}/')`),
      'setlist Luisteren opens the exact rated reference and its queue');
    await A.click('#pfPanel [data-item="1"]');
    check(await A.until(`return ${ratingKey}==='${other.key}' && !pfPanel.textContent.includes('${note}') && plAudio.paused && plAudio.src.includes('/recordings/${other.recording}/')`), 'setlist selection changes audio and ballot together');
  }
  // A full session has both real chapters and time between them. The
  // recording is deliberately shared only after checking source privacy.
  await api(rec + '/share', { band: true, rev: (await api(rec)).rev });
  await A.go('/opnames/' + id);
  await A.until(`return !!document.querySelector('#rPlay')`);
  await A.click('#rPlay');
  await A.until('return !recAudio.paused && recAudio.currentTime > 0');
  await A.click('nav.rail a[href="/liedjes"]');
  await A.until('return !recMini.hidden');
  await A.click('#recMini [data-m=expand]'); await button('full');
  await button('play');
  await button('all');
  const beforeGap = await A.until(`return ${ratingKey}`);
  check(beforeGap, 'the first linked chapter of a shared session has its own ballot');
  await A.ev('recAudio.currentTime=20');
  check(await A.until(`return !${ratingKey} && !document.querySelector('.pf-song') && !document.querySelector('.pf-rating').textContent`), 'a gap in Alles afspelen clears the preceding ballot, note and song link');
  await A.ev('recAudio.currentTime=25');
  check(await A.until(`return ${ratingKey} && ${ratingKey}!=='${beforeGap}' && document.querySelector('.pf-song')?.href.endsWith('/liedjes/${chapters[1].song}')`), 'the next chapter shows only its own rating and song');
  finish();
} catch (e) { finish(e) }
