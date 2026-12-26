// Browser test of Nu speelt, the expanded mini player (16 Dec):
// a 60 s session with three songs and skips
// (talk between them, a cough inside the second). One chapter played from the
// song's Opnames panel: Nu speelt's scrubber spans only that chapter, ±5/±15
// clamp to it, the overview strip jumps to another chapter. The whole session:
// the line has the skips taken out, +15 near a boundary lands in the next song,
// never in a skip; Alles afspelen makes it the full recording. A take has its
// own timeline. The player keys work anywhere but not while typing in the song
// editor. On a phone: a bottom sheet, double-tap ±10 s. Collapsing and
// expanding keeps playing across a navigation. The listening volume in Nu
// speelt (Player volume, 16 Dec): its control, ↑/↓ with the focus in
// the panel (on the scrubber they still seek), the phone's pop-out button.
// usage: node test/e2e/player.mjs <baseURL> <invite> [screenshot dir]
import { sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, SHOTS = process.env.E2E_SHOTS] = process.argv.slice(2);
const strip = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();return {status:r.status,j:t?JSON.parse(t):null}})()`;
// 60 s at 8 kHz mono: three songs (tones) at 2–18, 22–38, 42–58, quiet talk between them.
const UPLOAD = (meta) => `
  const rate=8000, sec=60, n=rate*sec, data=new Int16Array(n), songs=[[2,18,220],[22,38,330],[42,58,440]];
  for(let i=0;i<n;i++){const t=i/rate,s=songs.find(s=>t>=s[0]&&t<s[1]);data[i]=s?Math.round(9000*Math.sin(2*Math.PI*s[2]*t)*(0.6+0.4*Math.sin(t*3))):Math.round(400*Math.sin(2*Math.PI*150*t))}
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const rec=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({...${JSON.stringify(meta)},size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+rec.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+rec.id+'/complete',{method:'POST',headers:H});
  return rec.id;`;
const SKIPS = [{ start: 0, end: 2 }, { start: 18, end: 22 }, { start: 28, end: 30 }, { start: 38, end: 42 }, { start: 58, end: 60 }];
const inSkip = t => SKIPS.some(s => t > s.start + 0.05 && t < s.end - 0.05);
const au = `document.getElementById('recAudio')`;
const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.size(1440, 900);
  await A.go('/liedjes');
  const mk = async t => (await A.ev(req('POST', '/api/songs', { body: `Title: ${t}\n\n[Couplet]\nC G\nZomaar een regel\nAm F\nNog een regel\n` }))).j.id;
  const s1 = await mk('Eerste lied'), s2 = await mk('Tweede lied'), s3 = await mk('Derde lied');
  const ff = (await A.ev(req('GET', '/api/recordings/caps'))).j?.ffmpeg;
  const ev = (await A.ev(req('POST', '/api/planner/events', { day: '2026-12-12', part: 'avond', kind: 'repetitie', place: 'Oefenruimte' }))).j;
  const meta = { name: 'Repetitie vr 12 dec', day: '2026-12-12', part: 'avond', event: ev.id };
  const id = await A.ev(UPLOAD(meta));
  const done = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`, 30000);
  const chapters = [{ start: 2, end: 18, title: '', song: s1 }, { start: 22, end: 38, title: '', song: s2 }, { start: 42, end: 58, title: '', song: s3 }];
  const put = (await A.ev(req('PUT', `/api/recordings/${id}`, { ...meta, state: 'draft', duration: 60, rev: done.rev, chapters, skips: SKIPS }))).j;
  check(put?.chapters?.length === 3 && put.skips.length === 5, 'a session of three songs with skips', put && { ch: put.chapters?.length, sk: put.skips?.length });
  const shot = async (P, name) => { if (SHOTS) { await sleep(450); await P.shot(`${SHOTS}/${name}.png`) } };
  const nowT = () => A.ev(`return ${au}.currentTime`);
  const npv = P => P.ev(`const w=document.querySelector('#recNow .np-wave');return w&&{now:+w.getAttribute('aria-valuenow'),max:+w.getAttribute('aria-valuemax'),text:w.getAttribute('aria-valuetext'),role:w.getAttribute('role')}`);
  const pause = async P => { await P.ev(`${au}.pause()`); await P.until(`return ${au}.paused`) };

  // Same paused 60 s recording, with a full-width timeline on each surface.
  // Read the box again each time: committing a loop can rebuild the player.
  async function gestures(label, selector, clear) {
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    for (const [width, height] of [[390,844], [1440,900]]) {
      await A.size(width, height); await sleep(280);
      for (const touch of [false, true]) {
        const name = label + ' ' + width + (touch ? ' touch' : ' mouse');
        const act = async (start, end) => {
          const [left, y, w] = await A.ev(`const el=document.querySelector('${selector}');
            el.scrollIntoView({block:'center',behavior:'instant'});
            const r=el.getBoundingClientRect();return [r.left,r.top+r.height/2,r.width]`);
          const x = t => left + w * t / 60;
          if (touch) {
            const send = (type,t) => A.send('Input.dispatchTouchEvent', {type,touchPoints:t ? [{x:x(t),y,id:1}] : []});
            await send('touchStart', start);
            if (end) await send('touchMove', end);
            await send('touchEnd');
          } else {
            const send = (type,t) => A.send('Input.dispatchMouseEvent', {type,x:x(t),y,button:'left',clickCount:1});
            await send('mousePressed', start);
            if (end) await send('mouseMoved', end);
            await send('mouseReleased', end ?? start);
          }
        };
        const repeating = clear ? `!!document.querySelector('${clear}')` : `recMiniT.textContent.includes('herhalen')`;
        const at = (t,loop=false) => A.until(`return Math.abs(recAudio.currentTime-${t})<.45 && ${repeating}===${loop}`, 1600);
        await act(10);
        check(await at(10), name + ' tap seeks', await nowT());
        await act(10, 25);
        check(await at(25), name + ' dragging the head scrubs', await nowT());
        await act(49, 34);
        if (!clear) {
          check(await at(34), name + ' dragging anywhere on the mini bar only seeks', await nowT());
          continue;
        }
        check(await at(34, true), name + ' a reverse drag loops from its lower edge', await nowT());
        await A.ev(`document.querySelector('${clear}')?.click()`);
      }
    }
    await A.send('Emulation.setTouchEmulationEnabled', { enabled:false });
  }

  // ----- one chapter, from the song's Opnames panel -----
  await A.go(`/liedjes/${s2}`);
  await A.until(`const b=document.getElementById('sRecBtn');return b&&!b.hidden`, 8000);
  await sources(A);
  await A.until(`return document.querySelector('#sRecs [data-rp]')`, 8000);
  await A.click('#sRecs [data-rp]');
  check(await A.until(`return !${au}.paused&&${au}.currentTime>=21.9&&!document.getElementById('recMini').hidden`, 8000), 'the chapter plays in the mini player', await A.ev(`return [${au}.currentTime,${au}.paused]`));
  await A.click('#inspX');
  // The shared session takes exclusive ownership, including pending starts.
  await A.click('#sLinks [data-play]');
  check(await A.until(`return recAudio.paused&&!recAudio.hasAttribute('src')&&!!recNow.matches('.np-along')&&!recNow.hidden`),'Meespelen retires the playing chapter in Nu speelt');
  await A.click('#dkSrc [data-src=metro]');
  await A.click('#dkPlay');
  check(await A.until(`return dkPlay.dataset.on==='true'&&(!navigator.mediaSession||navigator.mediaSession.metadata?.title==='Tweede lied')`),'the chosen song owns media controls during count-in');
  await A.click('#dkMin');
  await sources(A);
  await A.until(`return document.querySelector('#sRecs [data-rp]')`);
  await A.click('#sRecs [data-rp]');
  check(await A.until(`return !recAudio.paused&&!document.querySelector('#recNow.np-along')&&!recMini.hidden&&!document.querySelector('.ak-now')`),'playing a recording closes Meespelen, the click and its sheet highlight');
  await A.click('#inspX');
  const miniT = await A.until(`const t=document.getElementById('recMiniT')?.textContent||'';return /\\/ 0:14/.test(t)&&t`);
  check(!!miniT, 'mini player: the time runs over the chapter (16 s minus its 2 s cough)', await A.ev(`return document.getElementById('recMiniT')?.textContent`));
  const bar = await A.ev(`const b=document.querySelector('#recMini .rmbar');const r=b.getBoundingClientRect();return {role:b.getAttribute('role'),max:+b.getAttribute('aria-valuemax'),h:r.height,x:r.left,w:r.width,y:r.top+r.height/2}`);
  check(bar.role === 'slider' && bar.max === 14 && bar.h >= 14, 'mini player: its bar is a slider over the chapter with a wide hit area', bar);
  await shot(A, 'desktop-mini');
  // The mini bar scrubs: a drag to 75 % lands at line 10.5 s: 22 + 10.5, past the 28–30 cough.
  await pause(A);
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bar.x + 5, y: bar.y, button: 'left', clickCount: 1 });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bar.x + bar.w * 0.75, y: bar.y, button: 'left' });
  check(await A.ev(`const b=document.getElementById('npBub');return !b.hidden&&/^0:10/.test(b.textContent)&&b.textContent`), 'mini bar: a time bubble while dragging', await A.ev(`return document.getElementById('npBub').textContent`));
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bar.x + bar.w * 0.75, y: bar.y, button: 'left', clickCount: 1 });
  check(near(await nowT(), 22 + 10.5 + 2), 'mini bar: the audio follows on release (within the chapter, past its skip)', await nowT());

  // Expand.
  await A.click('#recMini [data-m=expand]');
  check(await A.until(`const n=document.getElementById('recNow');return !n.hidden&&document.getElementById('recMini').offsetParent===null`), 'the chevron expands Nu speelt in place of the mini player');
  const head = await A.ev(`return {ctx:document.querySelector('#recNow .np-ctx').textContent,title:document.querySelector('#recNow .np-title').textContent,links:[...document.querySelectorAll('#recNow .np-links a')].map(a=>a.getAttribute('href'))}`);
  check(head.ctx.startsWith('Hoofdstuk 2 van Repetitie vr 12 dec') && head.title === 'Tweede lied', 'header: "Hoofdstuk 2 van Repetitie vr 12 dec" and the song', head);
  check(head.links.includes(`/opnames/${id}`) && head.links.some(h => h.startsWith('/opnames/sessie/') || /^\/afspraak\/\d+\?fase=erna$/.test(h)) && head.links.includes(`/liedjes/${s2}`), 'links to the recording, the sessie and the song', head.links);
  let w = await npv(A);
  check(w.role === 'slider' && w.max === 14 && /Tweede lied/.test(w.text), 'the scrubber spans only the chapter (a slider with the time and the chapter name)', w);
  check(await A.ev(`const o=[...document.querySelectorAll('#recNow .np-ovc')];return o.length===3&&o[1].classList.contains('on')&&o[1].getAttribute('aria-current')==='true'`), 'an overview strip of the whole recording, the current chapter highlighted');
  await shot(A, 'desktop-chapter');

  // Drag-scrub on the waveform: a bubble while dragging, the audio follows on release.
  const wr = await A.ev(`const r=document.querySelector('#recNow .np-wave').getBoundingClientRect();return {x:r.left,y:r.top+r.height/2,w:r.width}`);
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: wr.x + wr.w * 0.75, y: wr.y, button: 'left', clickCount: 1 });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: wr.x + wr.w * 0.25, y: wr.y, button: 'left' });
  const bub = await A.ev(`const b=document.getElementById('npBub');return !b.hidden&&b.textContent`);
  check(/^0:03 · Tweede lied$/.test(bub || ''), 'drag: a time bubble with the chapter', bub);
  await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: wr.x + wr.w * 0.5, y: wr.y, button: 'left' });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: wr.x + wr.w * 0.5, y: wr.y, button: 'left', clickCount: 1 });
  w = await npv(A);
  check(near(w.now, 7, 1) && near(await nowT(), 31), 'release: line 7 s is 31 s in the recording (the cough at 28–30 is not on the line)', { w, t: await nowT() });

  const key = async (P, k, code, vk, mods = 0) => {
    await P.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(k.length === 1 ? { text: k } : {}) });
    if (k.length === 1) await P.send('Input.dispatchKeyEvent', { type: 'char', key: k, code, text: k, modifiers: mods });
    await P.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await sleep(60);
  };
  // One skip pair, ±15 (the leader, 23 Dec); ←/→ keep the 5 s step. Both clamp to the chapter.
  const arrow = async right => { await A.ev(`document.activeElement?.blur()`); await key(A, right ? 'ArrowRight' : 'ArrowLeft', right ? 'ArrowRight' : 'ArrowLeft', right ? 39 : 37) };
  check(await A.ev(`return !document.querySelector('#recNow [data-n=b5],#recNow [data-n=f5]')&&!!document.querySelector('#recNow [data-n=b15]')&&!!document.querySelector('#recNow [data-n=f15]')`), 'Nu speelt: one skip pair, ±15');
  await A.click('#recNow [data-n=f15]');
  check(near(await nowT(), 38, 0.3), '+15 near the end stops at the end of the chapter', await nowT());
  await A.click('#recNow [data-n=b15]'); await A.click('#recNow [data-n=b15]');
  check(near(await nowT(), 22, 0.3), '−15 twice stops at its start', await nowT());
  await arrow(true);
  check(near(await nowT(), 27, 0.3), '→ +5 from the start', await nowT());
  await arrow(true);
  check(near(await nowT(), 34, 0.3), '→ +5 again crosses the cough (27 → 34, not into 28–30)', await nowT());
  await arrow(false);
  check(near(await nowT(), 27, 0.3), '← −5 back across it', await nowT());
  // Playing on: playback stops at the end of the chapter.
  await A.click('#recNow [data-n=f15]'); await arrow(false);
  await A.ev(`${au}.play()`);
  check(await A.until(`return ${au}.paused&&${au}.currentTime>=37.8&&${au}.currentTime<38.6`, 9000), 'played on, it stops at the end of the chapter', await nowT());

  const clickSlot = '#recNow [data-audio-click]:not([hidden])';
  await A.ev(`document.querySelector('${clickSlot}').click()`);
  await A.click('#acTap'); await A.click('#acClose');
  check(await A.ev(`return document.querySelector('${clickSlot}').textContent.includes('100')&&recAudio.paused`), 'a recording can set a personal pulse while paused');

  // The overview strip: another chapter becomes the context.
  await A.click('#recNow .np-ovc[data-i="2"]');
  await A.until(`return document.querySelector('#recNow .np-ctx').textContent.startsWith('Hoofdstuk 3')`);
  w = await npv(A);
  check(near(await nowT(), 42, 0.3) && w.max === 16 && /Derde lied/.test(w.text), 'the strip jumps to chapter 3, now the context', { t: await nowT(), w });
  check(await A.ev(`return document.querySelector('${clickSlot}').textContent==='Klik'`), 'another chapter does not inherit the click');
  await A.click('#recNow [data-n=prev]');
  check(await A.until(`return document.querySelector('#recNow .np-ctx').textContent.startsWith('Hoofdstuk 2')`) && near(await nowT(), 22, 0.3), 'previous chapter: chapter 2 is the context', await nowT());
  // Speed and A–B inside the chapter.
  const rate = value => A.ev(`const rate=document.getElementById('npRate');rate.value="${value}";rate.dispatchEvent(new Event('change',{bubbles:true}))`);
  await rate(1.25);
  check(await A.ev(`return ${au}.playbackRate===1.25&&npRate.value==='1.25'`), 'speed 1,25×');
  await rate(1);
  await A.click('#recNow [data-n=ab]'); await A.click('#recNow [data-n=f15]'); await A.click('#recNow [data-n=ab]');
  check(await A.until(`return !document.querySelector('#recNow .np-loop').hidden&&document.querySelector('#recNow [data-n=abx]')`), 'A–B: a loop set from two points, shown on the waveform');
  await A.click('#recNow [data-n=abx]');
  check(await A.ev(`return document.querySelector('#recNow .np-loop').hidden&&!!document.querySelector('#recNow [data-n=ab]')`), 'A–B cleared');

  // ----- the listening volume (listen.ts) in Nu speelt -----
  const vkey = async k => { for (const type of ['rawKeyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'ArrowUp' ? 38 : 40 }); await sleep(60) };
  check(await A.ev(`const v=document.querySelector('#recNow #npVol');return !!v&&!!v.querySelector('[data-lvb][aria-pressed=false]')&&v.querySelector('.vc-r').max==='200'&&getComputedStyle(v.querySelector('.vc-s')).display!=='none'`), 'Nu speelt: the volume control (speaker and a 0–200 % slider)');
  await A.ev(`document.querySelector('#recNow [data-n=play]').focus()`);
  await vkey('ArrowUp');
  check(await A.until(`return akListen.state().vol===1.05&&document.querySelector('#npVol .vc-r').value==='105'`), '↑ with the focus in Nu speelt: the volume 105 %', await A.ev(`return akListen.state()`));
  await A.ev(`document.querySelector('#recNow .np-wave').focus()`);
  const tv = await nowT();
  await vkey('ArrowUp');
  check(await A.ev(`return akListen.state().vol`) === 1.05 && !near(await nowT(), tv, 1), 'on the scrubber ↑ still seeks (a slider\'s own arrows): the volume stays', [tv, await nowT()]);
  await vkey('ArrowDown');
  await A.ev(`document.querySelector('#recNow [data-n=play]').focus()`);
  await vkey('ArrowDown');
  check(await A.until(`return akListen.state().vol===1`), '↓: back to 100 %');

  // ----- keys: anywhere, but not while typing -----
  await A.ev(`document.activeElement?.blur()`);
  await A.click('#recNow [data-n=f15]'); await arrow(false); // line 9: 33
  let t0 = await nowT();
  await key(A, 'ArrowLeft', 'ArrowLeft', 37);
  check(near(t0, 33, 0.3) && near(await nowT(), 26, 0.3), '← 5 s back (33 → 26: the cough at 28–30 is not counted)', [t0, await nowT()]);
  await key(A, 'ArrowRight', 'ArrowRight', 39, 8);
  check(near(await nowT(), 38, 0.3), 'Shift+→ 15 s on, clamped to the chapter', await nowT());
  await key(A, 'j', 'KeyJ', 74);
  check(near(await nowT(), 26, 0.3), 'J 10 s back (across the cough)', await nowT());
  await key(A, '.', 'Period', 190);
  check(near(await nowT(), 27, 0.3), '. one second on', await nowT());
  await key(A, ',', 'Comma', 188);
  check(near(await nowT(), 26, 0.3), ', one second back', await nowT());
  await key(A, ' ', 'Space', 32);
  check(await A.until(`return !${au}.paused`), 'space plays');
  await key(A, 'k', 'KeyK', 75);
  check(await A.until(`return ${au}.paused`), 'K pauses');
  await key(A, ']', 'BracketRight', 221);
  check(await A.until(`return document.querySelector('#recNow .np-ctx').textContent.startsWith('Hoofdstuk 3')`), '] next chapter');
  await key(A, '[', 'BracketLeft', 219);
  check(await A.until(`return document.querySelector('#recNow .np-ctx').textContent.startsWith('Hoofdstuk 2')`), '[ previous chapter');
  // Typing in the song editor: the keys are the editor's.
  if (!(await A.ev(`return !!document.getElementById('src').offsetParent`))) await A.click('#pEdit');
  const ed = await A.until(`const t=document.getElementById('src');if(!t||!t.offsetParent)return false;t.focus();t.setSelectionRange(0,0);return document.activeElement===t`);
  check(ed, 'the song editor is there to type in');
  t0 = await nowT();
  const before = await A.ev(`return document.getElementById('src').value`);
  await key(A, ' ', 'Space', 32); await key(A, 'ArrowRight', 'ArrowRight', 39); await key(A, 'j', 'KeyJ', 74); await key(A, '.', 'Period', 190);
  check(near(await nowT(), t0, 0.05) && await A.ev(`return ${au}.paused`), 'typing in the song editor: the player keys do nothing', [t0, await nowT()]);
  check(await A.ev(`return document.getElementById('src').value`) !== before, 'and the text gets them');
  await A.ev(`document.getElementById('src').value=${JSON.stringify(before)};document.getElementById('src').dispatchEvent(new Event('input'));document.activeElement.blur()`);
  // Esc collapses.
  await A.ev(`document.querySelector('#recNow [data-n=collapse]').focus()`);
  await key(A, 'Escape', 'Escape', 27);
  check(await A.until(`return document.getElementById('recNow').hidden&&!document.getElementById('recMini').hidden`), 'Esc collapses back to the mini player');

  // ----- the whole session, as the band hears it -----
  await A.go(`/opnames/${id}`);
  await A.until(`return document.getElementById('rPlay')`, 8000);
  await A.until('return recAudio.readyState>=1 && recAudio.paused');
  await gestures('Opnames', '#rCanvas', '.rtrans [data-a=loop][aria-pressed=true]');
  await A.ev('recAudio.currentTime=2');
  await A.send('Runtime.evaluate', { expression: `document.getElementById('rPlay').click()`, userGesture: true });
  await A.until(`return !${au}.paused`);
  await A.click('nav.rail a[href="/liedjes"]');
  await A.until(`return ${strip}.startsWith('/liedjes')&&!document.getElementById('recMini').hidden`);
  // The mini player never hides: not on its own recording, not beside an open inspector (band leader, 17 Dec).
  {
    const vis = `const m=document.getElementById('recMini');return !m.hidden&&m.getBoundingClientRect().width>0&&getComputedStyle(m).display!=='none'`;
    const nav = href => A.ev(`const a=document.createElement('a');a.href=${JSON.stringify(href)};document.body.append(a);a.click();a.remove()`);
    await A.click('#recMini .rmt');
    await A.until(`return ${strip}==='/opnames/${id}'`);
    check(await A.until(vis), 'the mini player stays on the recording that is playing');
    await nav(`/liedjes/${s2}`);
    // The persistent song toolbar can still belong to the previous route.
    check(await A.until(`return ${strip}==='/liedjes/${s2}' && document.getElementById('sTitle').textContent==='Tweede lied'
      && (!!document.querySelector('#sInfo')?.offsetWidth || !!document.querySelector('#vSongs .objmore')?.offsetWidth)`, 8000), 'the second song and its actions are visible');
    await sources(A);
    check(await A.until(`return document.querySelector('#insp #sRecs [data-rp]')?.offsetWidth>0`, 8000), 'the song inspector is open with a playable take');
    for (const [w, h] of [[1440, 900], [1366, 768], [1024, 768]]) {
      await A.size(w, h); await sleep(250);
      const g = await A.ev(`const m=document.getElementById('recMini'),i=document.getElementById('insp');if(m.hidden||!m.getBoundingClientRect().width)return null;const r=m.getBoundingClientRect(),q=i.getBoundingClientRect();return {mr:r.right,ml:r.left,il:q.left,iw:q.width,w:innerWidth}`);
      check(!!g && g.mr <= g.il + 1 && g.ml >= 88, `${w}: the mini player stays, beside the inspector`, g);
    }
    await shot(A, 'mini-beside-inspector');
    await A.size(820, 1180); await sleep(250);
    const height = await A.ev('return insp.offsetHeight');
    await A.click('#recMini [data-m=expand]'); await sleep(250);
    check(await A.ev(`const r=recNow.getBoundingClientRect(),q=insp.getBoundingClientRect();
      return r.width>300&&r.left>=88&&r.right<=q.left&&q.height===${height}&&q.bottom>=innerHeight-1&&recNow.scrollWidth<=recNow.clientWidth+1`),
      'tablet inspector keeps its full height beside either size of the player');
    await shot(A,'floating-inspector-820');
    await A.click('#recNow [data-n=collapse]');
    await A.size(1440, 900); await A.click('#inspX'); await A.until(`return document.getElementById('insp').hidden`);
  }
  await A.click('#recMini [data-m=expand]');
  await A.until(`return !document.getElementById('recNow').hidden`);
  // With classic (always visible) scrollbars, as on Windows or macOS with "always show": a short window
  // gives the expanded player a vertical scrollbar; it must never get a horizontal one too.
  await A.ev(`document.head.append(Object.assign(document.createElement('style'),{id:'classicSb',textContent:'::-webkit-scrollbar{width:15px;height:15px;background:#888}'}))`);
  for (const [w, h] of [[1440, 360], [1366, 420], [390, 420]]) {
    await A.size(w, h); await sleep(300);
    const sb = await A.ev(`const n=document.getElementById('recNow');return {v:n.scrollHeight>n.clientHeight,sw:n.scrollWidth,cw:n.clientWidth,ox:getComputedStyle(n).overflowX}`);
    check(sb.sw <= sb.cw + 1 && sb.ox === 'hidden', `expanded player at ${w}×${h} with classic scrollbars: no horizontal scrollbar`, sb);
  }
  await A.ev(`document.getElementById('classicSb').remove()`); await A.size(1440, 900); await sleep(200);
  const sess = await A.ev(`return {ctx:document.querySelector('#recNow .np-ctx').textContent,marks:[...document.querySelectorAll('#recNow .np-mk')].map(m=>[m.textContent,parseFloat(m.style.left)]),ov:!!document.querySelector('#recNow .np-ov')}`);
  w = await npv(A);
  check(sess.ctx.startsWith('Hele opname, zonder overgeslagen stukken') && !sess.ov, 'whole recording: "Hele opname, zonder overgeslagen stukken"', sess);
  check(w.max === 46, 'the line is the session as played: 60 s minus 14 s of skips', w);
  check(sess.marks.length === 3 && sess.marks.map(m => m[0]).join() === 'Eerste lied,Tweede lied,Derde lied' && near(sess.marks[1][1], 16 / 46 * 100, 0.5), 'chapter marks with names at their place on the line', sess.marks);
  check(!!(await A.ev(`return document.querySelector('#recNow .np-pos').dataset.tip`)).match(/^In de opname: \d/), 'the recording time in the tooltip');
  await pause(A);
  // Drag to line 15 (17 s, the end of the first song), then +15: into the second song, never into the talk.
  const wr2 = await A.ev(`const r=document.querySelector('#recNow .np-wave').getBoundingClientRect();return {x:r.left,y:r.top+r.height/2,w:r.width}`);
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: wr2.x + wr2.w * 15 / 46, y: wr2.y, button: 'left', clickCount: 1 });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: wr2.x + wr2.w * 15 / 46, y: wr2.y, button: 'left', clickCount: 1 });
  check(near(await nowT(), 17, 0.4), 'a click on the line seeks (line 15 = 17 s)', await nowT());
  await key(A, 'ArrowRight', 'ArrowRight', 39);
  check(near(await nowT(), 26, 0.4) && !inSkip(await nowT()), '→ +5 near the end of a song crosses into the next, not into the talk', await nowT());
  // From line 13 (15 s, near the end of the first song): +15 three times.
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: wr2.x + wr2.w * 13 / 46, y: wr2.y, button: 'left', clickCount: 1 });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: wr2.x + wr2.w * 13 / 46, y: wr2.y, button: 'left', clickCount: 1 });
  const seen = [+(await nowT()).toFixed(2)];
  for (let i = 0; i < 3; i++) { await A.click('#recNow [data-n=f15]'); seen.push(+(await nowT()).toFixed(2)) }
  check(seen.every(t => !inSkip(t)) && near(seen[0], 15, 0.4) && near(seen[1], 36, 0.4) && near(seen[2], 55, 0.4) && near(seen[3], 60, 0.4), '+15 crosses chapter boundaries smoothly (15 → 36 → 55 → the end), never into a skip', seen);
  const ctxNow = await A.ev(`return document.querySelector('#recNow .np-title').textContent`);
  check(ctxNow === 'Derde lied', 'the title follows the chapter', ctxNow);
  await A.click('#recNow [data-n=prev]');
  check(near(await nowT(), 42, 0.3), 'previous: back to the start of this song', await nowT());
  await A.click('#recNow [data-n=prev]');
  check(near(await nowT(), 22, 0.3), 'previous again: the song before', await nowT());
  await shot(A, 'desktop-session');
  // Everything: the full recording.
  await A.click('#recNow input[data-n=all]');
  await A.until(`return document.querySelector('#recNow .np-ctx').textContent.startsWith('Hele opname')`);
  w = await npv(A);
  check(w.max === 60, 'Alles afspelen: the line is the full recording', w);
  await gestures('Nu speelt', 'body>#recNow .np-wave', '#recNow [data-n=abx]');
  await A.click('#recNow [data-n=full]');
  await gestures('Vergroten', '#playerFull .np-wave', '#recNow [data-n=abx]');
  await A.click('#playerFull [data-exit]');
  await A.click('#recNow [data-n=collapse]');
  await gestures('Mini', '#recMini .rmbar');
  await A.click('#recMini [data-m=expand]');
  await A.click('#recNow input[data-n=all]');
  w = await A.until(`const w=document.querySelector('#recNow .np-wave');return +w.getAttribute('aria-valuemax')===46&&w`);
  check(!!w, 'and back: the session as played');

  // ----- collapse and expand keep playing across navigation -----
  await A.ev(`${au}.play()`);
  await A.click('nav.rail a[href="/setlijsten"]');
  check(await A.until(`return ${strip}.startsWith('/setlijsten')&&!document.getElementById('recNow').hidden&&!${au}.paused`), 'expanded, it stays and plays on another page');
  await A.click('#recNow [data-n=collapse]');
  await A.click('nav.rail a[data-nav=planner]');
  check(await A.until(`return ${strip}.startsWith('/agenda')&&!document.getElementById('recMini').hidden&&document.getElementById('recNow').hidden&&!${au}.paused`), 'collapsed, the mini player plays on after a navigation');
  await A.click('#recMini [data-m=expand]');
  check(await A.until(`return !document.getElementById('recNow').hidden&&!${au}.paused`), 'expanded again: still playing');
  await pause(A);

  // A populated set exposed the original clipping bug. Exercise real rows,
  // the sheet and a rehearsal while the same expanded session stays open.
  const list=(await A.ev(req('POST','/api/setlists',{name:'Vrijdagavond',items:[s1,s2,s3,s2,s3,s1].map(song=>({song}))}))).j.id;
  const visit=async (href,ready)=>{
    await A.ev(`const a=document.createElement('a');a.href=${JSON.stringify(href)};document.body.append(a);a.click();a.remove()`);
    if (href.startsWith('/liedjes/')) {
      // The keyboard test left the editor open. At tablet size it replaces
      // the preview, so explicitly return to reading as a musician would.
      await A.until('return vSongs.matches(".active.has-song")&&sTitle.textContent==="Eerste lied"');
      await A.ev("if(vSongs.dataset.edit==='1')pEditX.click()");
    }
    check(await A.until(`return !recNow.hidden&&document.querySelector('${ready}')?.offsetHeight>0`),'opened '+href+' during expanded playback');
  };
  await A.ev('window.floatingAudio=recAudio');
  for(const [href,ready,scroll,label] of [
    ['/setlijsten/'+list,'#vSets.active #lItems [data-i="5"]','.setl','set'],
    ['/liedjes/'+s1,'#vSongs.active #pages .pw:not([hidden])','#pages','song'],
    // The rehearsal's old address opens its appointment page (K47, K27): the agenda block scrolls with #vAfspraak.
    ['/repetitie/'+ev.id,'#vAfspraak.active #vReh .rAgendaHead','#vAfspraak','rehearsal']
  ]){
    await visit(href,ready);
    for(const [w,h] of [[1440,900],[1366,768],[1024,768]]){
      await A.size(w,h); await sleep(285);
      const state=await A.ev(`const m=document.querySelector('main'),v=m.querySelector('.view.active'),s=document.querySelector('${scroll}');
        const pos=recNow.getBoundingClientRect(),r=s.getBoundingClientRect();
        const controls=[...s.querySelectorAll('#lItems li[data-i],#lAdd,.pw:not([hidden]),.rwrap > *')].filter(e=>e.offsetHeight);
        if(!controls.length)return {missing:'content'};
        const before=s.scrollTop;
        s.scrollTop=s.scrollHeight;
        const last=controls.at(-1),end=last.getBoundingClientRect().bottom;
        s.scrollTop=0;
        const reachable=controls.every(el=>{
          if(!el.offsetHeight)return false;
          const box=el.getBoundingClientRect();
          s.scrollTop+=box.top-r.top-15;
          const b=el.getBoundingClientRect();
          return b.top<pos.top&&b.bottom>r.top;
        });
        s.scrollTop=before;
        return {height:v.clientHeight,main:m.clientHeight,bottom:m.getBoundingClientRect().bottom,
          same:floatingAudio===recAudio,top:pos.top,end,reachable,count:controls.length}`);
      check(state?.same&&state.height===state.main&&Math.abs(state.bottom-h)<2&&state.end<=state.top+2&&state.reachable&&
        (label!=='set'||state.count===7),label+' content reaches above the expanded player at '+w,state);
      await shot(A,'floating-'+label+'-'+w);
      if(label==='set'){
        await A.ev('const s=document.querySelector(".setl");s.scrollTop=s.scrollHeight');
        check(await A.ev('return lAdd.getBoundingClientRect().bottom<=recNow.getBoundingClientRect().top'),'add-song field clears the expanded player at '+w);
        await shot(A,'floating-set-bottom-'+w);
        await A.ev('document.querySelector(".setl").scrollTop=0');
      }
    }
  }

  // ----- the phone: a bottom sheet, double-tap -----
  const B = await newPage(BASE, { with: A });
  await B.size(390, 844);
  await B.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await B.go(`/liedjes/${s2}`);
  await B.until(`const b=document.getElementById('sRecBtn');return b&&!b.hidden`, 8000);
  await sources(B);
  await B.until(`return document.querySelector('#sRecs [data-rp]')`, 8000);
  await B.click('#sRecs [data-rp]');
  await B.until(`return !${au}.paused`, 8000);
  check(await B.until(`const m=document.getElementById('recMini');return !m.hidden&&m.getBoundingClientRect().width>0&&getComputedStyle(m).display!=='none'&&!document.getElementById('insp').hidden`), 'phone: the mini player stays over the song sheet');
  check(await B.until(`return insp.getBoundingClientRect().bottom<=recMini.getBoundingClientRect().top+1&&insp.offsetHeight>250`), 'phone: the inspector ends above the mini player');
  await shot(B, 'phone-mini-over-sheet');
  const sheetHeight = await B.ev('return insp.offsetHeight');
  await B.click('#recMini [data-m=expand]'); await sleep(270);
  check(await B.ev(`inspB.scrollTop=inspB.scrollHeight;
    const h=inspX.getBoundingClientRect(), last=[...inspB.children].filter(e=>e.offsetHeight).at(-1);
    return !recNow.hidden&&insp.offsetHeight===${sheetHeight}&&h.top>=0&&h.bottom<recNow.getBoundingClientRect().top&&
      last.getBoundingClientRect().bottom<=recNow.getBoundingClientRect().top+1`),
    'phone inspector stays put when expanding playback and can scroll its last item clear');
  await shot(B,'floating-inspector-390');
  await B.click('#recNow [data-n=collapse]'); await sleep(150);
  await B.click('#inspX');
  await B.until(`return !document.getElementById('recMini').hidden&&document.getElementById('insp').hidden`);
  await shot(B, 'phone-mini');
  await B.click('#recMini .rmt');
  check(await B.until(`return !document.getElementById('recNow').hidden`), 'phone: a tap on the mini player opens the sheet');
  const sheet = await B.until(`const r=recNow.getBoundingClientRect(),nav=document.querySelector('nav.rail').getBoundingClientRect();return r.bottom<=nav.top&&{l:r.left,r:r.right,b:r.bottom,w:innerWidth,top:nav.top}`);
  check(sheet && sheet.l <= 1 && sheet.r >= sheet.w - 1 && sheet.top - sheet.b <= 12, 'phone: a full-width sheet above navigation', sheet);
  check(await B.ev(`return document.querySelector('#recNow .np-ctx').textContent.startsWith('Hoofdstuk 2')`), 'phone: the chapter context');
  check(await B.ev(`const v=document.querySelector('#recNow #npVol');return !!v&&getComputedStyle(v.querySelector('.vc-s')).display==='none'&&v.querySelector('[data-lvb]').getAttribute('aria-haspopup')==='dialog'`), 'phone: Nu speelt has the speaker button; the slider pops out from it');
  await B.ev(`${au}.pause()`);
  await B.until(`return ${au}.paused`);
  await shot(B, 'phone-chapter');
  await B.ev(`document.querySelector('#recNow [data-n=b15]').click();document.querySelector('#recNow [data-n=b15]').click()`); // the chapter's start: 22
  await B.until(`const n=document.getElementById('recNow');return !n.getAnimations().length&&n.getBoundingClientRect().bottom<=document.querySelector('nav.rail').getBoundingClientRect().top`); // the sheet has slid in
  const pw = await B.ev(`const r=document.querySelector('#recNow .np-wave').getBoundingClientRect();return {x:r.left+r.width*0.8,y:r.top+r.height/2}`);
  const touch = async (x, y) => {
    await B.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await B.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(40);
  };
  t0 = await B.ev(`return ${au}.currentTime`);
  await touch(pw.x, pw.y); await touch(pw.x, pw.y);
  const b1 = await B.ev(`const b=document.getElementById('npBub');return !b.hidden&&b.textContent`);
  const t1 = await B.ev(`return ${au}.currentTime`);
  check(b1 === '+10 s' && near(t1, t0 + 10 + 2, 0.3), 'phone: a double tap on the right half: +10 s (past the cough), "+10 s"', { b1, t0, t1 });
  await touch(pw.x, pw.y);
  const b2 = await B.ev(`return document.getElementById('npBub').textContent`);
  check(b2 === '+20 s' && near(await B.ev(`return ${au}.currentTime`), 38, 0.3), 'a third tap adds up: "+20 s", clamped to the chapter', { b2, t: await B.ev(`return ${au}.currentTime`) });
  await sleep(600);
  const lw = await B.ev(`const r=document.querySelector('#recNow .np-wave').getBoundingClientRect();return {x:r.left+r.width*0.2,y:r.top+r.height/2}`);
  // The actual pause event can land between taps and repaint the waveform.
  // Force that ordering while keeping the real CDP touches and elapsed time.
  await B.ev(`window.beforePause=document.querySelector('#recNow .np-wave');
    window.beforePause.addEventListener('pointerup',()=>${au}.dispatchEvent(new Event('pause')),{once:true})`);
  await touch(lw.x, lw.y); await touch(lw.x, lw.y);
  check(await B.ev('return !window.beforePause.isConnected'),'the player redrew between taps on the same chapter');
  check(await B.ev(`return document.getElementById('npBub').textContent`) === '−10 s' && near(await B.ev(`return ${au}.currentTime`), 26, 0.3), 'a double tap on the left half: −10 s (38 → 26, the cough not counted)', await B.ev(`return ${au}.currentTime`));
  // The whole session on the phone.
  await B.go(`/opnames/${id}`);
  await B.until(`return document.getElementById('rPlay')`, 8000);
  await B.send('Runtime.evaluate', { expression: `document.getElementById('rPlay').click()`, userGesture: true });
  await B.until(`return !${au}.paused`);
  await B.click('nav.rail a[href="/liedjes"]');
  check(await B.until(`return ${strip}.startsWith('/liedjes')&&!document.getElementById('recMini').hidden`), 'phone: the session plays on in the mini player on another page');
  await B.click('#recMini .rmt');
  await B.until(`return !document.getElementById('recNow').hidden`);
  await B.ev(`${au}.pause()`);
  check(await B.ev(`return document.querySelector('#recNow .np-ctx').textContent.startsWith('Hele opname, zonder')`), 'phone: the whole session');
  await shot(B, 'phone-session');
  await B.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await B.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await B.until(`return document.getElementById('recNow').hidden&&!document.getElementById('recMini').hidden`), 'phone: Esc collapses the sheet');
  // The actual recording player over different shell layouts. Keep the
  // same audio element while navigating, expanding and folding it.
  await B.ev('window.handoffAudio=recAudio');
  const geometry = () => B.settled(`const main=document.querySelector('body>main'),view=main.querySelector('.view.active');
    return [main.offsetHeight,view.offsetHeight,main.getBoundingClientRect().top,view.scrollTop,
      ...[...view.querySelectorAll('.recm,.rl-body,.setl,.slist,.tkmain,.tkside')].map(e=>e.clientHeight)]`);
  for(const [w,h] of [[390,844],[1440,900]]){
    await B.size(w,h);
    for(const [href,view] of [['/setlijsten','vSets'],['/planner','vPlan'],['/opnames/'+id,'vRec'],['/overleg','vTalk'],['/oefenen','vPrac'],['/ik/instellingen','vIk']]){
      await B.ev(`const a=document.createElement('a');a.href=${JSON.stringify(href)};document.body.append(a);a.click();a.remove()`);
      check(await B.until(`return document.getElementById('${view}').classList.contains('active')&&recMini.offsetHeight>0&&recAudio===handoffAudio`),'recording mini reaches '+view+' at '+w);
      await sleep(220);
      if(view==='vIk')await B.ev('vIk.scrollTop=100');
      const start=await geometry();
      if(view==='vPlan'||view==='vRec')await shot(B,'mini-'+view+'-'+w);
      check(await B.ev(`const r=document.querySelector('main').getBoundingClientRect(),nav=document.querySelector('nav.rail');
        return Math.abs(r.bottom-(innerWidth<=700?nav.getBoundingClientRect().top:innerHeight))<2`),'mini keeps full viewport at '+view+' '+w,start);
      await B.click('#recMini [data-m=expand]');
      await sleep(240);
      const expanded=await geometry();
      check(await B.ev(`return recNow.offsetHeight>0&&recNow.offsetHeight<=Math.ceil(innerHeight*(innerWidth<=700 ? .38 : .48))&&recAudio===handoffAudio&&!!recNow.querySelector('.np-move').offsetWidth===(innerWidth>700)`) &&
        JSON.stringify(start)===JSON.stringify(expanded),'expanded player leaves '+view+' in place at '+w,{start,expanded});
      if(view==='vRec'){
        check(await B.ev(`return document.querySelectorAll('.rtrans .np-ctl button').length===recNow.querySelectorAll('.np-ctl button').length&&rSpeed.innerHTML===npRate.innerHTML`),'same recording workspace and panel controls at '+w);
        check(await B.ev(`npRate.value='0.75';npRate.dispatchEvent(new Event('change',{bubbles:true}));
          const slower=rSpeed.value==='0.75'&&recAudio.playbackRate===0.75;
          rSpeed.value='1';rSpeed.dispatchEvent(new Event('change',{bubbles:true}));
          return slower&&npRate.value==='1'&&recAudio.playbackRate===1`),'workspace and panel speed follow each other at '+w);
      }
      if(view==='vIk')check(await B.ev(`vIk.scrollTop=vIk.scrollHeight;const clear=vIk.querySelector('.pagewrap').lastElementChild.getBoundingClientRect().bottom<=recNow.getBoundingClientRect().top+1; vIk.scrollTop=100;return clear`),'last settings control scrolls above player at '+w);
      if(['vRec','vPlan','vTalk','vSets'].includes(view))await shot(B,'floating-'+view+'-'+w);
      if(w===390&&view==='vSets')continue; // next route must fold the sheet itself
      await B.click('#recNow [data-n=collapse]');
      await sleep(160);
      check(JSON.stringify(start)===JSON.stringify(await geometry()),'folding leaves '+view+' in place at '+w);
    }
  }

  // ----- a take: its own timeline -----
  if (ff) {
    const cur = (await A.ev(req('GET', `/api/recordings/${id}`))).j;
    await A.ev(req('POST', `/api/recordings/${id}/publish`, { rev: cur.rev }));
    const pubs = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();const p=(r.published||[]).filter(x=>x.take);return p.length===3&&p`, 60000);
    const take = pubs?.find?.(p => p.chapter === cur.chapters[0].id)?.take;
    const td = await A.until(`const r=await (await fetch('/api/recordings/${take}')).json();return r.duration&&r.probed&&r.duration`, 30000);
    await A.go(`/opnames/${take}`); // (brings A's tab to the front)
    await A.until(`return document.getElementById('rPlay')`, 8000);
    await A.send('Runtime.evaluate', { expression: `document.getElementById('rPlay').click()`, userGesture: true });
    await A.until(`return !${au}.paused&&${au}.src.includes('/${take}/')`);
    await A.click('nav.rail a[href="/liedjes"]');
    await A.until(`return !document.getElementById('recMini').hidden`);
    await A.click('#recMini [data-m=expand]');
    await A.until(`return !document.getElementById('recNow').hidden`);
    const tk = await A.ev(`return {ctx:document.querySelector('#recNow .np-ctx').textContent,links:[...document.querySelectorAll('#recNow .np-links a')].map(a=>a.getAttribute('href'))}`);
    w = await npv(A);
    check(tk.ctx.startsWith('Take') && near(w.max, td, 1) && tk.links.includes(`/opnames/${take}`), 'a take: its own timeline', { tk, w, td });
    await shot(A, 'desktop-take');
    await pause(A);
  } else check(true, 'a take: skipped (no ffmpeg on this server)');

  finish();
} catch (e) { finish(e) }
