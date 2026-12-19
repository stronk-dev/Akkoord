// Meetikken (AANVULLEN.md A7): from the song's Meespelen dock the member taps
// the first beat of every bar while a source plays; the taps become bar lines
// for the chord rows in Aanvullen's proposal. The meter is asked once unless
// Time: gives it; nothing is saved to the song by tapping alone. Local,
// silent audio: no network, nothing third-party loads.
// usage: node test/e2e/meetikken.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;

const SONG = `Title: Tikker
Artist: De Testband
Tempo: 120

[Intro]
C G Am F

[Couplet]
C        G
wij tikken mee
Am       F
de hele dag

[Slot]
F G C
`;

try {
  const A = await newPage(BASE);
  const gesture = sel => A.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });
  await A.join(INV, 'Tess');
  const post = (path, j) => A.ev(`const r=await fetch('/api/${path}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(j))}});if(!r.ok)throw Error('fixture '+r.status);return r.json()`);
  const { id: song } = await post('songs', { body: SONG });
  const rev0 = await A.ev(`return (await(await fetch('/api/songs/${song}')).json()).rev`);

  const openDockWithFile = async () => {
    await A.go('/liedjes/' + song);
    await A.until(`return !!document.querySelector('#sLinks [data-play]')&&src.value.includes('Tikker')`);
    await gesture('#sLinks [data-play]');
    await A.until(`return !!document.querySelector('#recNow.np-along')`);
    // A 40 s silent WAV picked as a device file (an object URL, no upload).
    await A.ev(`
      const sr=8000,n=sr*40,b=new ArrayBuffer(44+n),v=new DataView(b),w=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
      w(0,'RIFF');v.setUint32(4,36+n,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
      v.setUint32(24,sr,true);v.setUint32(28,sr,true);v.setUint16(32,1,true);v.setUint16(34,8,true);w(36,'data');v.setUint32(40,n,true);
      new Uint8Array(b,44).fill(128);
      const dt=new DataTransfer();dt.items.add(new File([b],'take.wav',{type:'audio/wav'}));
      const i=document.getElementById('dkFile');i.files=dt.files;i.dispatchEvent(new Event('change'))`);
    return A.until(`const a=document.getElementById('plAudio');return a&&a.duration>39`);
  };

  // Without a source the button is not there: Meetikken needs a clock.
  await A.go('/liedjes/' + song);
  await A.until(`return !!document.querySelector('#sLinks [data-play]')`);
  await gesture('#sLinks [data-play]');
  await A.until(`return !!document.querySelector('#recNow.np-along')`);
  check(await A.ev(`return document.getElementById('dkTap').hidden`), 'no Meetikken before something plays');

  check(await openDockWithFile(), 'a local file plays in Meespelen');
  check(await A.until(`return !document.getElementById('dkTap').hidden`), 'Meetikken offered once a source plays');
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900); await sleep(250);
    if (w === 390) await A.ev(`const m=document.getElementById('dkMore');if(m.getAttribute('aria-expanded')!=='true')m.click()`);
    await sleep(150);
    check(await A.ev(`const b=document.getElementById('dkTap').getBoundingClientRect();return b.width>0&&b.height>=40&&b.left>=0&&b.right<=innerWidth+1`), 'Meetikken reachable in the dock at ' + w + (w === 390 ? ' (behind Meer)' : ''));
  }

  await gesture('#dkTap');
  check(await A.until(`return document.getElementById('meetikken')?.open`), 'the tap screen opens');
  check(await A.ev(`return document.querySelector('#meetikken .mt-one').disabled&&document.querySelector('#meetikken [role=status]').textContent.includes('maatsoort')`), 'without Time: the meter is asked first');
  check(await A.ev(`return document.querySelector('#meetikken header').textContent.includes('Tikker')`), 'the screen names the song');
  await A.ev(`const r=document.querySelector('#meetikken input[name=mtMeter][value="0"]');r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return !document.querySelector('#meetikken .mt-one').disabled`), '4/4 picked: the big button is live');

  // Tapping while nothing plays only explains.
  await A.ev(`document.querySelector('#meetikken .mt-one').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  check(await A.until(`return document.querySelector('#meetikken [role=status]').textContent.includes('Start eerst')`), 'a tap before playing asks to start');

  await gesture('#meetikken [data-mt=play]');
  check(await A.until(`const a=document.getElementById('plAudio');return a&&!a.paused`), 'Afspelen in the tap screen plays the source');
  // Taps on the first beats every 2 s (120 bpm in 4/4): the clock is the file's position.
  const tapAt = async (t, how = 'pointer') => {
    await A.ev(`const a=document.getElementById('plAudio');a.currentTime=${t}`);
    await sleep(60);
    if (how === 'space') await A.ev(`document.getElementById('meetikken').dispatchEvent(new KeyboardEvent('keydown',{code:'Space',key:' ',bubbles:true}))`);
    else await A.ev(`document.querySelector('#meetikken .mt-one').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  };
  for (const t of [0.05, 2, 4, 6, 8]) await tapAt(t);
  await tapAt(8.03); // a bounce
  for (const t of [10, 12]) await tapAt(t, 'space');
  check(await A.until(`return document.querySelector('#meetikken [role=status]').textContent.startsWith('6 maten')`), 'taps counted, a bounce ignored, space works', await A.text('#meetikken [role=status]'));
  await tapAt(13); // a slip
  await A.click('#meetikken [data-mt=undo]');
  check(await A.until(`return document.querySelector('#meetikken [role=status]').textContent.startsWith('6 maten')`), 'Laatste tik weg takes the slip back');
  for (const t of [14, 16, 18, 20, 22, 24, 26]) await tapAt(t);
  check(await A.until(`return /^13 maten · ongeveer 120 bpm/.test(document.querySelector('#meetikken [role=status]').textContent)`), 'the summary shows bars and tempo', await A.text('#meetikken [role=status]'));
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900); await sleep(250);
    check(await A.ev(`const d=document.getElementById('meetikken'),one=d.querySelector('.mt-one').getBoundingClientRect(),k=d.querySelector('[data-mt=done]').getBoundingClientRect();
      return one.height>=140&&one.right<=innerWidth+1&&k.bottom<=innerHeight+1&&k.width>0&&document.documentElement.scrollWidth<=innerWidth+1`), 'the tap screen fits at ' + w);
    if (shots) await A.shot(shots + '/meetikken-' + w + '.png');
  }
  await A.click('#meetikken [data-mt=done]');
  check(await A.until(`return !document.getElementById('meetikken')`), 'Klaar closes the screen');
  // The taps open Aanvullen's proposal with them as the bar-line source (P47).
  check(await A.until(`return document.querySelector('#fillPane .fplan')?.textContent.includes('Meetikken')&&document.querySelectorAll('#fillPane .fch.k-bars').length===2`), 'the result: the Aanvullen proposal opens with bar lines for both chord rows',
    await A.ev(`return document.querySelector('#fillPane .fplan')?.textContent ?? 'no proposal'`));
  check(await A.ev(`return (await(await fetch('/api/songs/${song}')).json()).rev===${rev0}`), 'tapping alone saves nothing to the song');
  await A.click('#tryBack');
  check(await A.until(`return !document.getElementById('fillPane')`), 'Terug leaves the proposal without saving');

  // Cancel keeps nothing; Escape closes.
  await gesture('#dkTap');
  await A.until(`return document.getElementById('meetikken')?.open`);
  check(await A.ev(`return !!document.querySelector('#meetikken input[name=mtMeter]')`), 'the meter is asked again for a sheet without Time:');
  await A.ev(`document.getElementById('meetikken').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return !document.getElementById('meetikken')`), 'Escape closes without a result');

  // With Time: in the sheet the meter is not asked.
  const body2 = SONG.replace('Tempo: 120', 'Tempo: 120\nTime: 3/4');
  await A.ev(`const s=await(await fetch('/api/songs/${song}')).json();const r=await fetch('/api/songs/${song}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(body2)},base:s.rev})});if(!r.ok)throw Error('put '+r.status)`);
  check(await openDockWithFile(), 'the dock again, after Time: was added');
  await A.until(`return !document.getElementById('dkTap').hidden`);
  await gesture('#dkTap');
  await A.until(`return document.getElementById('meetikken')?.open`);
  check(await A.ev(`const d=document.getElementById('meetikken');return !d.querySelector('input[name=mtMeter]')&&d.textContent.includes('Maatsoort 3/4, uit het blad')&&!d.querySelector('.mt-one').disabled`), 'Time: gives the meter; no question');
  await A.click('#meetikken [data-mt=cancel]');
  check(await A.until(`return !document.getElementById('meetikken')`), 'Annuleren closes');
  finish();
} catch (e) { finish(e) }
