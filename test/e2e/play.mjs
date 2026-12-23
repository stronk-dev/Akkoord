// Browser test of play-along: timed sections on the sheet, the dock with a
// local (generated, silent) audio file, seeking and section follow, source timing,
// the metronome clock and stage follow. No network: nothing third-party loads.
// usage: node test/e2e/play.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);

const SONG = `Title: Meespelen
Tempo: 120
Time: 4/4
Link: https://youtu.be/dQw4w9WgXcQ
Order: Intro, Refrein, Couplet, Refrein

[Intro @0:00]
C   G

[Refrein @0:10 @0:30]
F       G
la la la

[Couplet]
Am      F
lo lo lo
`;

try {
  const A = await newPage(BASE);
  // Clicks as if by the user (Web Audio and media need a gesture).
  const tap = sel => A.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });
  const now = () => A.ev(`return [...document.querySelectorAll('#pages .ak-now')].map(e=>e.dataset.seq).join(',')`);

  await A.join(INV, 'Anna'); // Liedjes needs a band (signed out it is a skeleton)
  // This script is about the manual clock: embedded players off (Instellingen).
  await A.go('/ik/instellingen'); await A.until(`return document.querySelector('[data-set=embeds][data-v=false]')`); await A.click('[data-set=embeds][data-v=false]');
  await A.until(`return (await (await fetch('/api/me/settings')).json()).settings?.embeds===false`);
  await A.go('/liedjes');
  await A.ev(`const t=document.getElementById('src');t.value=${JSON.stringify(SONG)};t.dispatchEvent(new Event('input'))`);
  await A.until(`return document.querySelectorAll('#pages .ak-sh').length===4`);
  const heads = await A.ev(`return [...document.querySelectorAll('#pages .ak-sh')].map(h=>h.firstChild.textContent.trim()+'|'+(h.querySelector('.ak-at')?.textContent??'')+'|'+h.closest('[data-seq]').dataset.seq)`);
  check(heads.join(' ') === 'Intro|0:00|0 Refrein|0:10|1 Couplet||2 Refrein|0:30|3', 'timed sections: names stay clean, badge per play, play-order index', heads);

  await A.until(`return !!document.querySelector('#sLinks [data-play]')`);
  await tap('#sLinks [data-play]');
  check(await A.until(`return !!document.querySelector('#recNow.np-along')`), 'Meespelen opens from the song links');
  check(await A.ev(`return !!document.querySelector('#recNow.np-along [data-src=m0]') && !document.querySelector('script[src*="youtube"],script[src*="spotify"],iframe')`), 'YouTube link offered, nothing third-party loaded');

  await A.ev(`window.open=(...args)=>{window.link=args}`);
  await tap('#recNow.np-along [data-src=m0]');
  check(await A.ev(`return window.link?.[0]?.includes('dQw4w9WgXcQ') && window.link[2]==='noopener,noreferrer' && !document.querySelector('iframe,script[src*="youtube"]') && !document.getElementById('dkHint').hidden`), 'external source opens separately, with a manual clock');
  // A 40 s silent WAV from this page, picked as a "device file".
  await A.ev(`
    const sr=8000,n=sr*40,b=new ArrayBuffer(44+n),v=new DataView(b),w=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
    w(0,'RIFF');v.setUint32(4,36+n,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,sr,true);v.setUint32(28,sr,true);v.setUint16(32,1,true);v.setUint16(34,8,true);w(36,'data');v.setUint32(40,n,true);
    new Uint8Array(b,44).fill(128);
    const dt=new DataTransfer();dt.items.add(new File([b],'test.wav',{type:'audio/wav'}));
    const i=document.getElementById('dkFile');i.files=dt.files;i.dispatchEvent(new Event('change'))`);
  check(await A.until(`const a=document.getElementById('plAudio');return a&&a.duration>39`), 'local file loads (object URL, no upload)');
  check(await A.until(`return document.getElementById('dkTime').textContent==='0:00 / 0:40'`), 'transport shows position and length');
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='0'`), 'follow: first section highlighted at 0:00');

  check(await A.ev(`return !document.querySelector('#recNow [data-n=b5],#recNow [data-n=f5]')`), 'Meespelen: one skip pair, ±15');
  await tap('#recNow.np-along [data-a=fwd]');
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='1'`), 'seek +15 s: Refrein highlighted', await now());
  check((await A.text('#dkSec')) === 'Refrein', 'transport names the current section', await A.text('#dkSec'));
  await A.ev(`document.getElementById('plAudio').currentTime=20`); // no 5 s button any more (one skip pair, ±15)
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='2'`), 'seek to 0:20: untimed Couplet (spread between stamps)', await now());
  check(await A.ev(`return !document.querySelector('[data-a=mark]')&&!document.getElementById('src').value.includes('[Couplet @0:20]')`), 'a local file cannot stamp the shared song');
  await tap('#pages [data-seq="3"] .ak-sh');
  check(await A.until(`return Math.abs(document.getElementById('plAudio').currentTime-30)<0.01 && document.querySelector('#pages .ak-now')?.dataset.seq==='3'`), 'tapping a section title seeks there (second Refrein, 0:30)');

  // Metronome: its own clock, from where the file was.
  await A.ev(`const b=document.getElementById('dkCount');b.getAttribute('aria-pressed')==='true'&&b.click()`);
  await tap('#recNow.np-along [data-src=metro]');
  check(await A.until(`return !document.getElementById('plAudio') && document.querySelector('#recNow.np-along [data-src=metro]').getAttribute('aria-pressed')==='true'`), 'metronome replaces the file');
  check((await A.text('#dkBpm')) === '120' && (await A.text('#dkMeter')) === '4/4', 'metronome: tempo and meter from the song');
  await tap('#pages [data-seq="3"] .ak-sh'); // 0:30
  await tap('#recNow.np-along [data-a=back]'); // 0:15
  await tap('#dkPlay');
  const t1 = await A.text('#dkTime'); await sleep(700);
  const t2 = await A.text('#dkTime');
  check(await A.ev(`return document.querySelector('#dkPlay').dataset.on==='true'`) && t1 !== t2, 'metronome runs and the clock moves', [t1, t2]);
  check(await A.ev(`return document.querySelector('#pages .ak-now')?.dataset.seq==='1'`), 'metronome at 0:15: still in the first Refrein', await now());
  // Stage follows too.
  await A.click('#sStage');
  check(await A.until(`return !!document.querySelector('#stage .ak-now')`), 'stage highlights the current section');
  check(await A.until(`return document.querySelector('#stage .ak-now')?.dataset.seq==='2'`, 9000), 'metronome reaches 0:20: Couplet highlighted on stage', await A.ev(`return [document.getElementById('dkTime').textContent, document.querySelector('#stage .ak-now')?.dataset.seq]`));
  await tap('#dkPlay');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  await tap('#recNow.np-along [data-a=close]');
  check(await A.until(`return !document.querySelector('#recNow.np-along') && !document.querySelector('.ak-now')`), 'closing Meespelen stops and clears the highlight');
  check(await A.ev(`return !document.querySelector('script[src*="youtube"],script[src*="spotify"],iframe')`), 'still nothing third-party loaded');
  finish();
} catch (e) {
  finish(e);
}
