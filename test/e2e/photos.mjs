// Browser test of session photos and videos (docs/SESSION_PHOTOS.md): a
// sessie (a take published from a rehearsal), photos and a generated video
// dropped on its album, the uploader's private tray (the other member sees
// nothing, not even over the API), "Delen met band" with one left out, the
// other member's live update, the lightbox (arrows, Esc, the video, download),
// the cover in the library, the "Ook voor aanhang" switch, a lid deleting
// someone else's photo, a camera mark on the take's waveform that opens the
// lightbox, the clock nudge in the editor, the thumbnails on the sessie card
// in Overleg, and the phone layout. The video parts need ffmpeg (skipped
// without it).
// usage: node test/e2e/photos.mjs <baseURL> <invite1> <invite2>
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const DAY = '2026-12-12', NIGHT = 'n2026-12-12_avond_0';
const START = Date.parse('2026-12-12T20:00:00Z'); // the rehearsal recording's start (device clock)
const bare = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;

// A generated clip (ffmpeg testsrc), or none.
let clip = '';
const tmp = mkdtempSync(join(tmpdir(), 'photos-'));
try {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y', join(tmp, 'clip.mp4')]);
  clip = readFileSync(join(tmp, 'clip.mp4')).toString('base64');
} catch { console.log('skip: no ffmpeg here, the video parts are left out') }
rmSync(tmp, { recursive: true, force: true });

// 12 s of tones as a WAV, the rehearsal.
const MAKE_WAV = `
  const rate=22050, n=rate*12, data=new Int16Array(n);
  for(let i=0;i<n;i++){const t=i/rate;data[i]=Math.round(8000*Math.sin(2*Math.PI*(t<1||t>9?0:220)*t))}
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);`;
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
// Photos drawn in the page; their file time places them on the rehearsal's clock.
const MAKE_FILES = (video) => `
  const shot=async(w,h,hue,name,at)=>{const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');
    g.fillStyle='hsl('+hue+' 70% 50%)';g.fillRect(0,0,w,h);g.fillStyle='#fff';g.font='bold 120px sans-serif';g.fillText(name,40,200);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));return new File([b],name+'.jpg',{type:'image/jpeg',lastModified:at})};
  window.__files=[await shot(1600,1000,10,'solo',${START + 4000}),await shot(1000,1500,120,'publiek',${START + 60000}),await shot(1200,900,220,'geheim',${START + 70000})];
  ${video ? `const v=Uint8Array.from(atob(${JSON.stringify(video)}),c=>c.charCodeAt(0));window.__files.push(new File([v],'clip.mp4',{type:'video/mp4',lastModified:${START + 80000}}));` : ''}
  return window.__files.length`;
const DROP = (sel) => `const dt=new DataTransfer();for(const f of window.__files)dt.items.add(f);const el=document.querySelector(${JSON.stringify(sel)});
  el.dispatchEvent(new DragEvent('dragover',{dataTransfer:dt,bubbles:true,cancelable:true}));el.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));return true`;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const nFiles = clip ? 4 : 3;

  // ----- a sessie: a rehearsal recording, one song published as a take -----
  await A.go('/opnames');
  const src = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    return r`);
  check(src?.id > 0, 'a rehearsal recording uploaded', src);
  const srcDone = await A.until(`const r=await (await fetch('/api/recordings/${src.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const saved = await A.ev(`return (await fetch('/api/recordings/${src.id}',{method:'PUT',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',state:'draft',duration:${srcDone?.duration ?? 12},rev:${srcDone?.rev ?? 0},chapters:[{start:1,end:9,title:'Eerste nummer'}],skips:[]})})).json()`);
  const pub = await A.ev(`return (await fetch('/api/recordings/${src.id}/publish',{method:'POST',headers:${H},body:JSON.stringify({rev:${saved?.rev ?? 0},post:true,text:'Fijne avond'})})).status`);
  check(pub === 200, 'the song is published', { pub, saved: saved?.rev });
  const take = await A.until(`const l=await (await fetch('/api/recordings')).json();return l.find(r=>r.take&&r.batch&&r.state!=='uploading')`, 30000);
  check(take?.batch > 0, 'the take and its sessie exist', take);
  // The rehearsal started at 20:00 by the recording device's clock (what a browser recording sends by itself).
  check(await A.ev(`return (await fetch('/api/media/clock?recording=${src.id}',{method:'PUT',headers:${H},body:JSON.stringify({start:${START},src:'start'})})).ok`), 'the recording\'s clock is set');

  // ----- the album on the sessie page: drop photos (and a video) -----
  await A.go(`/opnames/sessie/${NIGHT}`);
  check(await A.until(`return document.querySelector('#rMain .malb[data-night="${NIGHT}"] [data-m=add]')`), 'the night\'s sessie page (library v2 key): an album with "Foto\'s/video\'s toevoegen"');
  check(await A.ev(`return document.querySelector('#rMain .malb [data-m=add]').textContent.includes("Foto's/video's toevoegen")`), 'the add button says so in Dutch');
  check(await A.ev(MAKE_FILES(clip)) === nFiles, 'photos (and a video) made in the page');
  await A.ev(DROP(`#rMain .malb[data-night="${NIGHT}"]`));
  check(await A.until(`return document.querySelectorAll('#mUp li').length===${nFiles}`), 'per-file progress for every dropped file');
  check(await A.until(`return document.querySelectorAll('#mUp li.done').length===${nFiles}`, 30000), 'every upload finished', await A.ev(`return document.getElementById('mUp')?.textContent`));
  check(await A.until(`return document.querySelectorAll('#rMain .mtray .mtile').length===${nFiles}&&document.querySelector('#rMain .mtray-h').textContent.includes('Mijn uploads, nog niet gedeeld (${nFiles})')`, 10000), 'the tray: "Mijn uploads, nog niet gedeeld"', await A.ev(`return document.querySelector('#rMain .malb')?.textContent`));
  check(await A.ev(`return document.querySelectorAll('#rMain .malb > .mgrid').length===0`), 'nothing in the band\'s album yet');
  const mine = await A.ev(`return (await (await fetch('/api/media?night=${NIGHT}')).json()).tray`);
  const secret = mine.find(it => it.name.startsWith('geheim')), solo = mine.find(it => it.name.startsWith('solo')), video = mine.find(it => it.kind === 'video');
  check(solo?.taken_src === 'file' && solo.taken_at === START + 4000, 'the capture time read before upload (file time without EXIF)', solo);

  // Bas: nothing, not even through the API.
  await B.go(`/opnames/sessie/${NIGHT}`);
  check(await B.until(`return document.querySelector('#rMain .malb .mempty')`), 'Bas: the album is empty');
  const braw = await B.ev(`return JSON.stringify([await (await fetch('/api/media?night=${NIGHT}')).json(),await (await fetch('/api/media/nights')).json()])`);
  check(!braw.includes('geheim') && !braw.includes('"id":' + secret.id) && !braw.includes('solo'), 'Bas: the raw JSON holds none of Anna\'s tray', braw.slice(0, 300));
  check(await B.ev(`return (await fetch('/api/media/${solo.id}/file?v=t')).status`) === 404, 'Bas: a tray file is 404');
  check(await B.ev(`return !!document.querySelector('#rMain .malb [data-m=add]')`), 'Bas: can add his own too');

  // Anna leaves "geheim" out and shares the rest.
  await A.ev(`const i=document.querySelector('#rMain .mtray input[data-m=pick][data-id="${secret.id}"]');i.checked=false;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return document.querySelector('#rMain [data-m=share]')?.textContent.includes('(${nFiles - 1})')`), 'Delen met band counts the selection');
  if (clip) await A.until(`return !document.querySelector('#rMain .mtray input[data-m=pick]:disabled')`, 30000); // the video is ready to share
  await A.click('#rMain [data-m=share]');
  check(await A.until(`return document.querySelectorAll('#rMain .malb > .mgrid .mtile').length===${nFiles - 1}&&document.querySelectorAll('#rMain .mtray .mtile').length===1`), 'shared: the band\'s album has them, the tray keeps one');
  check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&/gedeeld met de band/.test(t.textContent)`), 'a toast says so');

  // Bas sees them come in (live), but not the one left in the tray.
  check(await B.until(`return document.querySelectorAll('#rMain .malb .mgrid .mtile').length===${nFiles - 1}`, 8000), 'Bas: the shared items arrive live');
  check(await B.ev(`return !document.querySelector('#rMain .malb [data-id="${secret.id}"]')&&(await fetch('/api/media/${secret.id}')).status===404`), 'Bas: still nothing of the one left in the tray');

  // ----- the lightbox -----
  await B.click(`#rMain .malb .mth[data-id="${solo.id}"]`);
  check(await B.until(`const d=document.querySelector('dialog.mlb');return d?.open&&d.querySelector('.mlb-i')?.src.includes('/media/${solo.id}/file?v=d')`), 'the lightbox opens on the photo (display copy)');
  check(await B.ev(`return document.querySelector('.mlb-f').textContent.includes('Anna')&&document.querySelector('.mlb-f').textContent.includes('1 van ${nFiles - 1}')`), 'who and which');
  check(await B.ev(`return /dl=1/.test(document.querySelector('.mlb a[download]').href)&&document.querySelector('.mlb a[download]').textContent.includes('Origineel downloaden')`), 'download the original');
  await B.ev(`document.querySelector('dialog.mlb').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
  check(await B.until(`return document.querySelector('.mlb-f').textContent.includes('2 van ${nFiles - 1}')`), 'arrow right: the next one');
  await B.ev(`document.querySelector('dialog.mlb').dispatchEvent(new KeyboardEvent('keydown',{key:'+',bubbles:true}))`);
  if (clip) {
    await B.ev(`document.querySelector('dialog.mlb').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
    check(await B.until(`const v=document.querySelector('.mlb video.mlb-v');return v&&/\\/media\\/${video.id}\\/file\\?v=[so]/.test(v.src)`), 'the video plays in the lightbox');
    check(await B.until(`const v=document.querySelector('.mlb video.mlb-v');return v&&v.readyState>=1&&v.duration>1`, 15000), 'the video loads (Range requests)');
  }
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await B.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await B.until(`return !document.querySelector('dialog.mlb')?.open`), 'Esc closes the lightbox');

  // ----- the cover in the library, the aanhang switch -----
  await B.go('/opnames');
  check(await B.until(`const c=document.querySelector('#rList .rl-sh[data-key="${NIGHT}"] .mchip-c img');return c&&c.src.includes('/media/${solo.id}/file?v=t')`, 8000), 'library row: the session shows its cover thumbnail (the first landscape photo)',
    await B.ev(`return document.querySelector('#rList .rl-sh')?.outerHTML.slice(0,600)`));
  check(await B.ev(`return document.querySelector('#rList .rl-sh[data-key="${NIGHT}"] .mchip-c').textContent.trim()==='${nFiles - 1}'`), 'library row: and its count');
  await B.click('#rLib [data-view=grid]');
  check(await B.until(`const c=document.querySelector('#rList .rl-card[data-key="${NIGHT}"] [data-cover] img');return c&&c.src.includes('/media/${solo.id}/file?v=t')`, 8000), 'library grid: the card\'s cover slot shows the cover');
  await B.click('#rLib [data-view=rows]');
  await A.go(`/opnames/album/${NIGHT}`);
  check(await A.until(`return ${bare}==='/opnames/album/${NIGHT}'&&document.querySelectorAll('#rMain .malb .mgrid .mtile').length>=${nFiles - 1}`), 'the album page of the night');
  await A.ev(`const i=document.querySelector('#rMain .maanh input');i.checked=true;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return (await (await fetch('/api/media?night=${NIGHT}')).json()).night.aanhang===true`), '"Ook voor aanhang" switched on for the night');

  // ----- Bas (a lid) deletes Anna's portrait photo -----
  await B.go(`/opnames/album/${NIGHT}`);
  const portrait = (await B.ev(`return (await (await fetch('/api/media?night=${NIGHT}')).json()).items`)).find(it => it.name.startsWith('publiek'));
  await B.until(`return document.querySelector('#rMain .mth[data-id="${portrait.id}"]')`);
  await B.click(`#rMain .mth[data-id="${portrait.id}"]`);
  await B.until(`return document.querySelector('dialog.mlb')?.open`);
  await B.click('.mlb [data-m=lbdel]');
  check(await B.ev(`return document.querySelector('.mlb [data-m=lbdel]').textContent.includes('Echt?')`), 'deleting someone else\'s photo asks first');
  await B.click('.mlb [data-m=lbdel]');
  check(await B.until(`return (await fetch('/api/media/${portrait.id}')).status===404`), 'a lid deletes another member\'s photo');
  check(await A.until(`return !document.querySelector('#rMain .mth[data-id="${portrait.id}"]')`, 8000), 'Anna sees it gone (live)');
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

  // ----- a camera mark on the take's waveform -----
  await B.go(`/opnames/${take.id}`);
  check(await B.until(`return document.querySelector('#rCl .mmk[data-mm="${solo.id}"]')`, 10000), 'the take\'s waveform has a camera mark for the photo taken during the song',
    await B.ev(`return (await (await fetch('/api/media/marks?recording=${take.id}')).json())`));
  check(await B.ev(`return !document.querySelector('#rCl .mmk[data-mm="${secret.id}"]')`), 'no mark for a tray item');
  const at = await B.ev(`return (await (await fetch('/api/media/marks?recording=${take.id}')).json()).marks.find(m=>m.id===${solo.id})?.t`);
  check(at === 3, 'the mark sits where it was taken (4 s into the rehearsal, 3 s into the song)', at);
  await B.ev(`document.querySelector('#rCl .mmk[data-mm="${solo.id}"]').click()`);
  check(await B.until(`return document.querySelector('dialog.mlb')?.open&&document.querySelector('.mlb-i')?.src.includes('/media/${solo.id}/')`), 'clicking the mark opens the photo');
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

  // The clock nudge (only the recording's uploader has it).
  await A.go(`/opnames/${src.id}/bewerken`);
  check(await A.until(`return document.querySelector('#mClock summary')`, 10000), 'editor: the "Foto\'s op de tijdlijn" card');
  await A.ev(`document.getElementById('mClock').open=true`);
  await A.click('#mClock [data-m=nudge][data-d="-1"]');
  check(await A.until(`const m=await (await fetch('/api/media/marks?recording=${take.id}')).json();return m.marks.find(x=>x.id===${solo.id})?.t===4`), 'one second earlier on the clock: the photo one second later in the song');

  // ----- Overleg: the sessie card shows thumbnails -----
  await B.go('/overleg');
  check(await B.until(`return document.querySelectorAll('.cvcard.k-sessie .cvmedia img').length>=1`, 10000), 'Overleg: the sessie card shows the night\'s thumbnails');
  check(await B.ev(`return ![...document.querySelectorAll('.cvcard.k-sessie .cvmedia img')].some(i=>i.src.includes('/media/${secret.id}/'))`), '… never a tray item');

  // ----- the phone -----
  await B.size(390, 844);
  await B.go(`/opnames/album/${NIGHT}`);
  check(await B.until(`return document.querySelectorAll('#rMain .malb .mgrid .mtile').length>=1`), 'phone: the album');
  check(await B.ev(`const g=document.querySelector('#rMain .malb .mgrid');return getComputedStyle(g).gridTemplateColumns.split(' ').length===3&&document.documentElement.scrollWidth<=390`), 'phone: three columns, nothing wider than the screen');
  await B.click(`#rMain .mth[data-id="${solo.id}"]`);
  check(await B.until(`const d=document.querySelector('dialog.mlb');if(!d?.open)return false;const r=d.getBoundingClientRect(),f=d.querySelector('.mlb-f').getBoundingClientRect();return r.width===390&&f.bottom<=844&&getComputedStyle(d.querySelector('.mlb-nav')||document.body).display!=='flex'`), 'phone: the lightbox fills the screen, the footer fits');
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(100);
  finish();
} catch (e) { finish(e) }
