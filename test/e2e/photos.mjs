import { listenShots } from './listenshots.mjs';
// Browser test of session photos and videos (docs/SESSION_PHOTOS.md): a
// sessie (a take published from a rehearsal), photos and a generated video
// dropped on its album, the uploader's private tray (the other member sees
// nothing, not even over the API), "Delen met band" with one left out, the
// other member's live update, the lightbox (arrows, Esc, the video, download),
// the cover in the library, the "Ook voor aanhang" switch, a lid deleting
// someone else's photo, a camera mark on the take's waveform that opens the
// lightbox, the clock nudge in the editor, the thumbnails on the sessie card
// in Overleg, and the phone layout. The video parts need ffmpeg (skipped
// without it). The server runs with -media-max-file 8 and -media-url on
// localhost (runner.mjs): files come from the media host with signed links,
// never cached; at the end an admin plan sets a small band quota: the 80%
// warning, the refusal over it, 413 over the file limit, and raising it.
// usage: node test/e2e/photos.mjs <baseURL> <invite1> <invite2> <bin> <db>
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
// A media file's URL: the signed link on the media host (-media-url) or the API path.
const MHOST = BASE.replace('127.0.0.1', 'localhost');
const mre = (id, v) => `/^${MHOST.replace(/[/.]/g, '\\$&')}\\/m\\/\\d+\\/${id}\\/${v}\\?e=\\d+&t=/`;
const DAY = '2026-12-12', NIGHT = 'n2026-12-12_avond_0';
const START = Date.parse('2026-12-12T20:00:00Z'); // the rehearsal recording's start (device clock)
const SHOTS = process.env.SHOTS; // optional folder: screenshots of the quick Foto/video at phone, iPad and desktop widths
const SIZES = [[390, 844, 'phone'], [820, 1180, 'ipad'], [1180, 820, 'ipad-land'], [1400, 900, 'desktop']];
async function shots(P, name, before = async () => {}) {
  if (!SHOTS) return;
  for (const [w, h, n] of SIZES) { await P.size(w, h); await before(); await sleep(300); await P.shot(`${SHOTS}/${name}-${n}.png`) }
  await P.size(1400, 900);
}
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
  await A.go(`/opnames/sessie/${NIGHT}?deel=opnames`); // the library page (W60: without deel a loose night opens /afspraak/los)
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
  await B.go(`/opnames/sessie/${NIGHT}?deel=opnames`); // the library page (W60: without deel a loose night opens /afspraak/los)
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
  // J08: a photo sent in the band chat is the chat's, never the album's or a night's.
  const chat = await A.ev(`const H=${H};const alg=(await (await fetch('/api/convs')).json()).find(c=>c.title==='Algemeen').id;
    const c=Object.assign(document.createElement('canvas'),{width:80,height:60});c.getContext('2d').fillRect(0,0,80,60);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg'));
    const it=await (await fetch('/api/convs/'+alg+'/attachments',{method:'POST',headers:H,body:JSON.stringify({name:'chatfoto.jpg',size:b.size,client_key:'chatfoto'})})).json();
    await fetch('/api/media/'+it.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    await fetch('/api/media/'+it.id+'/complete',{method:'POST',headers:H});
    const m=await (await fetch('/api/convs/'+alg+'/messages',{method:'POST',headers:H,body:JSON.stringify({text:'',attachments:[it.id]})})).json();
    return {id:it.id,sent:m.attachments?.length}`);
  check(chat?.sent === 1, 'chat: a photo sent in Algemeen', chat);
  const albums = await B.ev(`return JSON.stringify([await (await fetch('/api/media?night=${NIGHT}')).json(),await (await fetch('/api/media/nights')).json(),await (await fetch('/api/videos')).json()])`);
  check(!albums.includes('chatfoto') && !albums.includes('"id":' + chat?.id + ','), 'chat: the chat photo is in no album, night or video list', albums.slice(0, 300));
  check(await B.ev(`return (await fetch('/api/media/${chat?.id}/file?v=t')).status`) === 200, 'chat: Bas opens it through the chat');

  // ----- the lightbox -----
  await B.click(`#rMain .malb .mth[data-id="${solo.id}"]`);
  check(await B.until(`const d=document.querySelector('dialog.mlb');return d?.open&&${mre(solo.id, 'd')}.test(d.querySelector('.mlb-i')?.src)`), 'the lightbox opens on the photo (display copy)');
  check(await B.ev(`return document.querySelector('.mlb-f').textContent.includes('Anna')&&document.querySelector('.mlb-f').textContent.includes('1 van ${nFiles - 1}')`), 'who and which');
  check(await B.ev(`return /dl=1/.test(document.querySelector('.mlb a[download]').href)&&document.querySelector('.mlb a[download]').textContent.includes('Origineel downloaden')`), 'download the original');
  await B.ev(`document.querySelector('dialog.mlb').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
  check(await B.until(`return document.querySelector('.mlb-f').textContent.includes('2 van ${nFiles - 1}')`), 'arrow right: the next one');
  await B.ev(`document.querySelector('dialog.mlb').dispatchEvent(new KeyboardEvent('keydown',{key:'+',bubbles:true}))`);
  if (clip) {
    await B.ev(`document.querySelector('dialog.mlb').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
    // A constrained connection may automatically pick the signed low-bandwidth copy.
    check(await B.until(`const v=document.querySelector('.mlb video.mlb-v');
      if(!v)return false;
      const low=!!v.closest('dialog').querySelector('[data-low-copy]');
      return low ? ${mre(video.id, 'z')}.test(v.src) : ${mre(video.id, '[so]')}.test(v.src)`),
      'the lightbox uses the signed variant for this video and labels a low-bandwidth copy');
    check(await B.until(`const v=document.querySelector('.mlb video.mlb-v');return v&&v.readyState>=1&&v.duration>1`, 15000), 'the video loads (Range requests)');
    await listenShots(B, 'video', '.mlb video.mlb-v');
  }
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await B.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await B.until(`return !document.querySelector('dialog.mlb')?.open`), 'Esc closes the lightbox');

  // ----- the cover in the library, the aanhang switch -----
  // K27 (20 Dec): the evenings are in Agenda → Geweest; the night's row says what was captured, its photos included.
  await B.go('/agenda/geweest');
  check(await B.until(`const r=[...document.querySelectorAll('#snPast a.snLine')].find(a=>a.getAttribute('href').includes('${NIGHT}')||/\\/afspraak\\/los\\/\\d+/.test(a.getAttribute('href'))&&a.textContent.includes('12 dec'));return !!r&&/\\d+ (foto|video)/.test(r.textContent)`, 8000), 'Geweest row: the night says its photos (W60: a loose night links its own page)',
    await B.ev(`return document.querySelector('#snPast')?.textContent.slice(0,600)`));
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
  check(await B.until(`return document.querySelector('dialog.mlb')?.open&&${mre(solo.id, 'd')}.test(document.querySelector('.mlb-i')?.src)`), 'clicking the mark opens the photo');
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

  // The clock nudge (only the recording's uploader has it).
  await A.go(`/opnames/${src.id}/bewerken`);
  check(await A.until(`return document.querySelector('#mClock summary')`, 10000), 'editor: the "Foto\'s op de tijdlijn" card');
  await A.ev(`document.getElementById('mClock').open=true`);
  await A.click('#mClock [data-m=nudge][data-d="-1"]');
  check(await A.until(`const m=await (await fetch('/api/media/marks?recording=${take.id}')).json();return m.marks.find(x=>x.id===${solo.id})?.t===4`), 'one second earlier on the clock: the photo one second later in the song');

  // ----- Overleg: the sessie card shows thumbnails -----
  // Overleg lands on the Inbox (U99c): the card is in Algemeen.
  await B.go('/overleg');
  await B.until(`return !!document.querySelector('#vTalk .tkside .tch')`);
  await B.ev(`[...document.querySelectorAll('#vTalk .tkside .tch')].find(a=>a.textContent.includes('Algemeen')).click()`);
  check(await B.until(`return document.querySelectorAll('.cvcard.k-sessie .cvmedia img').length>=1`, 10000), 'Overleg: the sessie card shows the night\'s thumbnails');
  check(await B.ev(`return ![...document.querySelectorAll('.cvcard.k-sessie .cvmedia img')].some(i=>i.src.includes('/${secret.id}/'))`), '… never a tray item');

  // ----- the phone -----
  await B.size(390, 844);
  await B.go(`/opnames/album/${NIGHT}`);
  check(await B.until(`return document.querySelectorAll('#rMain .malb .mgrid .mtile').length>=1`), 'phone: the album');
  check(await B.ev(`const g=document.querySelector('#rMain .malb .mgrid');return getComputedStyle(g).gridTemplateColumns.split(' ').length===3&&document.documentElement.scrollWidth<=390`), 'phone: three columns, nothing wider than the screen');
  await B.click(`#rMain .mth[data-id="${solo.id}"]`);
  check(await B.until(`const d=document.querySelector('dialog.mlb');if(!d?.open)return false;const r=d.getBoundingClientRect(),f=d.querySelector('.mlb-f').getBoundingClientRect();return r.width===390&&f.bottom<=844&&getComputedStyle(d.querySelector('.mlb-nav')||document.body).display!=='flex'`), 'phone: the lightbox fills the screen, the footer fits');
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(100);

  // ----- the media host: signed links, never cached -----
  const thumb = (await A.ev(`return (await (await fetch('/api/media?night=${NIGHT}')).json()).items.find(i=>i.id===${solo.id})?.src?.t`));
  check(new RegExp(mre(solo.id, 't').slice(1, -1)).test(thumb ?? ''), '-media-url: the item\'s URL is a signed link on the media host', thumb);
  const signed = await fetch(thumb);
  check(signed.status === 200 && /no-store/.test(signed.headers.get('cache-control') ?? '') && /private/.test(signed.headers.get('cache-control') ?? ''),
    'media host: the signed link works without a cookie and is never cached', [signed.status, signed.headers.get('cache-control')]);
  check((await fetch(thumb.replace(/t=[^&]+/, 't=AAAAAAAAAAAAAAAAAAAAAAAA'))).status === 404, 'media host: a forged token is 404');
  const api = await B.ev(`const r=await fetch('/api/media/${solo.id}/file?v=t');return {s:r.status,c:r.headers.get('Cache-Control')}`);
  check(api.s === 200 && /private/.test(api.c) && /no-store/.test(api.c), 'the API path: private, no-store too', api);

  // ----- limits: per file (-media-max-file 8 MB here) and the band quota (an admin plan) -----
  const mpost = (size, key) => A.ev(`const r=await fetch('/api/media',{method:'POST',headers:${H},body:JSON.stringify({night:'${NIGHT}',name:'vulling.jpg',size:${size},client_key:'${key}'})});return {s:r.status,j:await r.json().catch(()=>null)}`);
  const quota = async () => (await A.ev(`return (await (await fetch('/api/media?night=${NIGHT}')).json()).quota`));
  const big = await mpost(9 << 20, 'big');
  check(big.s === 413 && big.j?.max === 8 << 20, 'a file over the server\'s file limit is refused (413)', big);
  cli('plan', '-key', 'klein', '-label', 'Klein', '-media-mb', '20');
  cli('band', '-id', '1', '-plan', 'klein');
  let q = await quota();
  check(q?.max === 20 << 20 && !q.warn, 'an admin plan sets the band\'s media quota (no warning yet)', q);
  for (let i = 0; q && q.used < 0.85 * q.max && i < 10; i++) {
    const r = await mpost(Math.min(8 << 20, Math.ceil(0.85 * q.max) - q.used), 'fill' + i);
    if (r.s !== 201) { check(false, 'filling towards the quota', r); break }
    q = await quota();
  }
  check(q?.warn && q.used >= 0.8 * q.max, 'from 80% the band sees the quota warning (API)', q);
  await A.go(`/opnames/album/${NIGHT}`);
  check(await A.until(`return document.querySelector('#rMain .malb .rnote')?.textContent.includes('bijna op')`, 8000), 'from 80%: the warning on the album');
  const over = await mpost(q.max - q.used + 1, 'over');
  check(over.s === 507 && over.j?.error === 'quota', 'over the quota: refused (507 quota)', over);
  cli('plan', '-key', 'klein', '-label', 'Klein', '-media-mb', '1000');
  q = await quota();
  check(q?.max === 1000 << 20 && !q.warn, 'the admin raises the plan: room again, no warning', q);
  check((await mpost(1 << 20, 'after')).s === 201, 'after raising: uploads are accepted again');

  // ----- during a session: the quick Foto/video into tonight's album -----
  // Tonight's rehearsal in the planner (the session day: before 04:00 it is still last night).
  await A.size(1400, 900); await A.send('Page.bringToFront');
  const TONIGHT = await A.ev(`const n=new Date();if(n.getHours()<4)n.setDate(n.getDate()-1);return n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0')`);
  const reh = await A.ev(`return (await fetch('/api/planner/events',{method:'POST',headers:${H},body:JSON.stringify({day:'${TONIGHT}',part:'avond',kind:'repetitie',state:'bevestigd',start:'20:00',place:'Oefenruimte'})})).json()`);
  const EVN = `n${TONIGHT}_avond_${reh.id}`;
  const tray = n => `return (await (await fetch('/api/media?night=${n}')).json()).tray.length`;
  // The camera itself cannot open headless: record what is clicked, then hand the input a photo as the camera app would.
  const SHOOT = (name, hue) => `const c=document.createElement('canvas');c.width=800;c.height=600;const g=c.getContext('2d');g.fillStyle='hsl(${hue} 70% 50%)';g.fillRect(0,0,800,600);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));const dt=new DataTransfer();dt.items.add(new File([b],'${name}.jpg',{type:'image/jpeg',lastModified:Date.now()}));
    const i=document.getElementById('mShot');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));return true`;
  const TOAST = `const t=document.getElementById('toast');return !t.hidden&&[...t.querySelectorAll('button')].map(b=>b.textContent.trim()).join('|')==='Bekijk album|Nog een'&&t.textContent`;
  await A.go('/planner/' + TONIGHT.slice(0, 7));
  await A.click(`.pday[data-day="${TONIGHT}"] .dn`);
  check(await A.until(`const b=document.querySelector('#inspB .plnow[data-ev="${reh.id}"] [data-m=shot]');return b&&b.dataset.night==='${EVN}'&&b.textContent.trim()==='Foto/video'&&b.querySelector('svg')&&document.querySelector('#inspB .plday').firstElementChild.classList.contains('plnow')`), 'planner: tonight\'s rehearsal on top of its day, with Foto/video (camera icon) for its night',
    await A.ev(`return document.querySelector('#inspB .plday')?.innerHTML.slice(0,500)`));
  await shots(A, 'shot-planner', async () => { await A.click(`.pday[data-day="${TONIGHT}"] .dn`); await A.until(`return document.querySelector('#inspB [data-m=shot]')`) });
  await A.ev(`window.__clicked=[];window.__click??=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){window.__clicked.push(this.id)}`);
  await A.click(`#inspB .plnow[data-ev="${reh.id}"] [data-m=shot]`);
  check(await A.until(`const i=document.getElementById('mShot');return window.__clicked.includes('mShot')&&i.getAttribute('capture')==='environment'&&i.accept==='image/*,video/*'&&i.dataset.night==='${EVN}'`),
    'Foto/video opens the camera: photo or video, the back camera', await A.ev(`return document.getElementById('mShot')?.outerHTML`));
  await A.ev(SHOOT('shot1', 30));
  const t1 = await A.until(TOAST, 15000);
  check(t1 && /Foto in je uploads van vanavond/.test(t1), 'after the upload: a toast with Bekijk album and Nog een', await A.ev(`return document.getElementById('toast').textContent`));
  check(await A.until(`${tray(EVN)}===1`), 'the shot is in tonight\'s album (the uploader\'s tray)');
  await shots(A, 'shot-toast', async () => { await A.ev(`const t=document.getElementById('toast');t.hidden=false`) });
  // Several in a row: Nog een opens the camera again.
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Nog een')).click()`);
  check(await A.until(`return window.__clicked.filter(x=>x==='mShot').length===2`), 'Nog een opens the camera again');
  await A.ev(SHOOT('shot2', 200));
  check(await A.until(`${tray(EVN)}===2`, 15000) && await A.until(TOAST, 15000), 'a second shot lands too, and the toast offers the next');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Bekijk album')).click()`);
  check(await A.until(`return ${bare}==='/opnames/album/${EVN}'&&document.querySelectorAll('#rMain .mtray .mtile').length===2`, 8000), 'Bekijk album: tonight\'s album with both shots in the tray');

  // The recording screen: while recording, next to Stoppen; just after, in the night's header.
  await A.go('/opnames');
  await A.click('#rNew');
  await A.until(`return document.querySelector('#rForm [data-a=record]')`);
  // K27: Toevoegen asks "Wat is het?" first; a rehearsal is an evening.
  await A.click('#rForm [data-origin=avond]');
  await A.until(`return document.querySelector('#rForm [name=name]')&&document.querySelector('#rForm [data-a=record]')`);
  await A.ev(`document.querySelector('#rForm [name=name]').value='Avondopname'`);
  await A.send('Runtime.evaluate', { expression: `document.querySelector('#rForm [data-a=record]').click()`, userGesture: true });
  await A.until("return !!document.querySelector('#micStart:enabled')");
  await A.click('#micStart');
  const recId = await A.until(`const m=/^\\/opnames\\/(\\d+)$/.exec(${bare});return m&&document.getElementById('rRecT')&&+m[1]`, 10000);
  check(recId > 0, 'recording in the browser');
  const recNight = await A.ev(`const r=await (await fetch('/api/recordings/${recId}')).json();return 'n'+r.day+'_'+(r.part||'')+'_'+(r.event||0)`);
  check(recNight === EVN, 'a browser recording started tonight lands on tonight\'s planner event, not the plain day night', recNight);
  check(await A.until(`const b=document.querySelector('#rMain .rrec [data-m=shot]');return b&&b.dataset.night==='${recNight}'&&b.previousElementSibling?.dataset.a==='recstop'`), 'while recording: Foto/video next to Stoppen, for the recording\'s night',
    await A.ev(`return document.querySelector('#rMain .rrec')?.innerHTML.slice(-600)`));
  check(await A.ev(`return !document.querySelector('#rnHead [data-m=shot]')`), 'while recording: only once on the screen');
  await shots(A, 'shot-recording');
  await A.ev(`window.__clicked=[];window.__click??=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){window.__clicked.push(this.id)}`);
  await A.click('#rMain .rrec [data-m=shot]');
  await A.until(`return window.__clicked.includes('mShot')`);
  const before = await A.ev(tray(recNight));
  await A.ev(SHOOT('rec1', 300));
  check(await A.until(`${tray(recNight)}===${before + 1}`, 15000) && before === 2, 'a shot while recording lands in the recording\'s night: tonight\'s album, with the planner\'s two', recNight);
  await A.click('[data-a=recstop]');
  await A.click('[data-a=recstop]');
  await A.until(`const r=await (await fetch('/api/recordings/${recId}')).json();return r.state==='draft'`, 30000);
  check(await A.until(`const b=document.querySelector('#rnHead [data-m=shot]');return b&&b.dataset.night==='${recNight}'`, 10000), 'just after: Foto/video in the night\'s header (tonight)',
    await A.ev(`return document.getElementById('rnHead')?.innerHTML.slice(0,500)`));
  await shots(A, 'shot-after');
  await A.ev(`HTMLInputElement.prototype.click=window.__click`);

  // Aanhang never add: no Foto/video, and the server refuses.
  const bas = await A.ev(`return (await (await fetch('/api/members')).json()).find(m=>m.name==='Bas').id`);
  check(await A.ev(`return (await fetch('/api/members/${bas}/tier',{method:'PUT',headers:${H},body:JSON.stringify({tier:'aanhang'})})).status`) === 200, 'Bas becomes aanhang');
  await A.ev(`const i=document.querySelector('#rMain .maanh input');if(i&&!i.checked){i.checked=true;i.dispatchEvent(new Event('change',{bubbles:true}))}`);
  await A.ev(`return (await fetch('/api/media/night?night=${EVN}',{method:'PUT',headers:${H},body:JSON.stringify({aanhang:true})})).status`);
  await B.size(1400, 900);
  await B.go(`/opnames/album/${EVN}`);
  check(await B.until(`return document.querySelector('#rMain .malb-h')`, 8000) && await B.ev(`return !document.querySelector('[data-m=shot]')&&!document.querySelector('#rMain [data-m=add]')`), 'aanhang: no Foto/video and no add on tonight\'s album');
  check(await B.ev(`return (await fetch('/api/media',{method:'POST',headers:${H},body:JSON.stringify({night:'${EVN}',name:'x.jpg',size:10,type:'image/jpeg',client_key:'x'})})).status`) === 403, 'aanhang: the server refuses an upload');
  finish();
} catch (e) { finish(e) }
