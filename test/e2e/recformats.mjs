// Browser test of decoding recordings in pieces (music/containers.ts): each
// small test tone (testdata/audio: MP3, ADTS AAC, M4A, fragmented M4A, FLAC,
// Ogg Opus, Ogg Vorbis, WebM Opus) is uploaded, analysed again from the
// server copy in pieces of 4 KB, and exported as WAV. The export must be as
// long as the file and continuous: no silent gaps and no jumps where pieces meet.
// Then a session with short silence before the first song and after the last
// (made by ffmpeg as MP3 and M4A) is uploaded through the page: both ends must
// come out as skipped pauses reaching the ends, every song selectable in the
// publish dialog; and a stored document with a played tail is repaired on open.
// usage: node test/e2e/recformats.mjs <baseURL> <invite>
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toSegments } from '../../web/src/music/timeline.ts';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const FILES = ['tone.mp3', 'tone.aac', 'tone.m4a', 'tone-frag.m4a', 'tone.flac', 'tone.opus.ogg', 'tone.vorbis.ogg', 'tone.webm'];

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.go('/opnames');
  await A.ev(`localStorage.setItem('akkoord.test.piece','4096')`);
  for (const name of FILES) {
    const b64 = readFileSync(new URL(`../../testdata/audio/${name}`, import.meta.url)).toString('base64');
    const id = await A.ev(`const b=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0)),h={'Content-Type':'application/json','X-Akkoord':'1'};
      const r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-01',size:b.length})})).json();
      await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
      await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}});
      return r.id`);
    await A.go(`/opnames/${id}/bewerken`);
    await A.until(`return document.querySelector('#reSugg [data-e=propose]')`);
    await A.ev(`document.getElementById('reSugg').open=true;document.querySelector('#reSugg [data-e=propose]').click()`);
    const rec = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.peaks?.length&&r.duration>0&&r`, 20000);
    check(rec && Math.abs(rec.duration - 4) < 0.15 && rec.peaks.length >= 8, `${name}: analysed in pieces`, rec && { d: rec.duration, peaks: rec.peaks.length });
    // Keep everything (a tone is no song: the proposal skips it all), then export.
    await A.until(`const b=document.querySelector('#reSide .re-segs button.skip');if(!b)return true;b.click();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'o',bubbles:true}));return false`, 8000);
    await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.skips.length===0`, 8000);
    // Kept everything, then Opnieuw voorstellen on a fresh page (the analysis runs again, its answer comes later):
    // the answer is a suggestion; it must not skip the parts the editor just kept.
    await A.go(`/opnames/${id}/bewerken`);
    await A.until(`return document.querySelector('#reSugg [data-e=propose]')`);
    await A.ev(`window.__toasts=[];new MutationObserver(()=>{const t=document.getElementById('toast');if(t&&t.textContent)__toasts.push(t.textContent)}).observe(document.body,{subtree:true,childList:true,characterData:true});
      document.getElementById('reSugg').open=true;document.querySelector('#reSugg [data-e=propose]').click()`);
    const answered = await A.until(`return __toasts.find(t=>/Inschatting klaar|nummers? gevonden|Geen nummers gevonden/.test(t))`, 20000);
    await sleep(1500);
    const kept = await A.ev(`return (await (await fetch('/api/recordings/${id}')).json()).skips.length`);
    check(answered && kept === 0, `${name}: Opnieuw voorstellen after keeping everything only suggests (nothing is skipped by itself)`, { answered, kept });
    await A.click('[data-e=done]');
    await A.until(`return document.querySelector('#rMain [data-a=export]')`);
    await A.click('[data-a=export]');
    await A.until(`return document.querySelector('#rExport [data-a=exgo]:not([disabled])')`);
    await A.click('#rExport [data-a=exgo]');
    const w = await A.until(`const a=document.getElementById('rExLink');if(!a)return null;const v=new DataView(await (await fetch(a.href)).arrayBuffer());
      const rate=v.getUint32(24,true),n=v.getUint32(40,true)/2,x=new Int16Array(n);for(let i=0;i<n;i++)x[i]=v.getInt16(44+2*i,true);
      let run=0,longest=0,jump=0,gapAt=0,jumpAt=0;const a0=Math.round(rate*0.1),a1=n-Math.round(rate*0.1);
      for(let i=a0;i<a1;i++){if(Math.abs(x[i])<30){run++;if(run>longest){longest=run;gapAt=i/rate}}else run=0;const j=Math.abs(x[i]-x[i-1]);if(j>jump){jump=j;jumpAt=i/rate}}
      return {seconds:n/rate,gap:longest/rate,gapAt,jump,jumpAt}`, 20000);
    check(w && Math.abs(w.seconds - rec.duration) < 0.05 && w.gap < 0.003 && w.jump < 5000, `${name}: exported WAV is continuous`, w ?? await A.ev(`return [location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), document.getElementById('rExport')?.textContent.replace(/\\s+/g,' ').slice(0,300)]`));
    await A.click('[data-a=export]');
  }

  // ----- trailing (and leading) silence: one skipped pause to the true end -----
  let ff = true;
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }) } catch { ff = false }
  if (ff) {
    await A.ev(`localStorage.removeItem('akkoord.test.piece')`);
    const dir = mkdtempSync(join(tmpdir(), 'akk-tail-'));
    try {
      // 1 s silence, a song (1-51 s), 9 s silence, a song (60-110 s), 1.2 s silence: both ends shorter than the shortest skip
      const E = '0.15*(sin(2*PI*220*t)+sin(2*PI*277*t)+sin(2*PI*330*t))*(1+0.3*sin(2*PI*2*t))+0.6*sin(2*PI*60*t)*exp(-20*mod(t,0.5))+0.3*(random(0)-0.5)*exp(-40*mod(t+0.25,0.5))';
      const wav = join(dir, 'sessie.wav');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='(${E})*(between(t,1,51)+between(t,60,110))+0.003*(random(1)-0.5)':s=44100:d=111.2`, '-ac', '2', wav]);
      const files = [['sessie.mp3', ['-c:a', 'libmp3lame', '-b:a', '96k']], ['sessie.m4a', ['-c:a', 'aac', '-b:a', '96k']]];
      for (const [name, args] of files) {
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', wav, ...args, join(dir, name)]);
        await A.go('/opnames');
        await A.click('#rNew');
        await A.until(`return document.getElementById('rFile')`);
        const { root } = await A.send('DOM.getDocument', { depth: -1 });
        const { nodeId } = await A.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#rFile' });
        await A.send('DOM.setFileInputFiles', { nodeId, files: [join(dir, name)] });
        await A.until(`return !document.querySelector('#rForm [type=submit]').disabled`);
        // Hold the opening read across upload completion. With small files
        // the comments can still be loading when the last chunk lands.
        if (name === 'sessie.m4a') await A.ev(`
          const original = window.fetch;
          let opened, release;
          const read = new Promise(resolve => opened = resolve);
          const completed = new Promise(resolve => release = resolve);
          let held = false;
          window.fetch = async (...args) => {
            const path = new URL(args[0]?.url ?? args[0], location.href).pathname;
            if (path.endsWith('/complete')) {
              await read;
              const res = await original(...args);
              window.fetch = original;
              const json = res.json.bind(res);
              res.json = async () => {
                const doc = await json();
                window.finishedUpload = doc.id;
                requestAnimationFrame(() => release());
                return doc;
              };
              return res;
            }
            if (!held && args[1]?.method === 'GET' && /\\/recordings\\/\\d+$/.test(path)) {
              held = true;
              const res = await original(...args);
              window.heldUpload = await res.clone().json();
              opened();
              await completed;
              return res;
            }
            return original(...args);
          }`);
        await A.click('#rForm [type=submit]');
        if (name === 'sessie.m4a') check(await A.until(`return window.heldUpload?.state==='uploading' && window.finishedUpload===window.heldUpload.id`, 10000),
          'm4a: the first uploading snapshot was held until completion');
        const id = await A.until(`const m=/^\\/opnames\\/(\\d+)(?:\\/bewerken)?$/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&+m[1]`, 8000);
        const r = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state==='draft'&&r.probed&&r.peak_rate&&r.chapters.length===2&&r`, 90000);
        if (!r) {
          const state = await A.ev(`const r=await (await fetch('/api/recordings/${id}')).json();
            return [r.state, r.rev, r.probed, r.peak_rate, r.chapters?.length, r.skips?.length, document.getElementById('rState')?.textContent]`);
          throw new Error(name + ': missing analysed draft ' + JSON.stringify(state));
        }
        const segs = toSegments(r, r.duration);
        const first = segs[0], last = segs[segs.length - 1];
        check(r && first.kind === 'pause' && first.skip && first.start === 0 && last.kind === 'pause' && last.skip && last.end === r.duration && segs.filter(s => s.kind === 'pause' && !s.skip).length === 0,
          `${name}: silence before the first song and after the last is skipped, the last skip reaching the measured end`, r && { d: r.duration, segs: segs.map(s => `${s.kind}${s.skip ? '-' : '+'}${s.start}-${s.end}`) });
        // A stored document with a played tail (older analyses, or a duration measured longer later) is repaired on open.
        await A.ev(`const r=await (await fetch('/api/recordings/${id}')).json();r.skips[r.skips.length-1].end=Math.round((r.duration-0.6)*1000)/1000;r.skips.shift();
          await fetch('/api/recordings/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({...r,rev:r.rev})})`);
        await A.go('/opnames/' + id);
        const fixed = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();const k=r.skips;return k.length===3&&k[0].start===0&&k[2].end===r.duration&&r`, 10000);
        check(fixed && JSON.stringify(fixed.chapters.map(c => [c.start, c.end])) === JSON.stringify(r.chapters.map(c => [c.start, c.end])), `${name}: a played tail and lead-in are skipped on open, the chapters untouched`, fixed?.skips ?? await A.ev(`return (await (await fetch('/api/recordings/${id}')).json()).skips`));
        // Every song is selectable in the publish dialog, with its length.
        await A.go('/opnames/' + id + '/bewerken');
        await A.until(`return document.querySelector('#rePub:not([disabled])')`, 10000);
        await A.click('#rePub');
        await A.until(`return document.querySelectorAll('#rReview .rReviewList input').length===2`);
        const dlg = await A.ev(`return [...document.querySelectorAll('#rReview .rReviewList label')].map(l=>({on:!l.querySelector('input').disabled,len:l.querySelector('.rtime').textContent}))`);
        check(dlg.length === 2 && dlg.every(x => x.on && /^0:[45]\d$/.test(x.len)), `${name}: every song is selectable in the publish dialog, with its length`, dlg);
        await A.ev(`document.querySelector('#rReview [data-pick=cancel]').click()`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  } else console.log('skip trailing-silence uploads: no ffmpeg');
  finish();
} catch (e) {
  finish(e);
}
