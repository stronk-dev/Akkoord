// Browser test of a song's Opnames panel (the song bar's Opnames in Liedjes,
// AUDIT "Liedjes (16 Dec): the sidebar that opens when you click on the
// opnames…"): one song played at three sessions (two takes, a session shared
// whole, the uploader's own round), opened next to the song's sheet. Each line
// has the date and part of the day (to the sessie) and its pills, newest first
// with the reference and favourites on top; the buttons are aligned and inside
// the panel; the header has the title, a count and close; Esc closes it; the
// width is draggable and remembered; on a phone it is a bottom sheet.
// usage: node test/e2e/songrecs.mjs <baseURL> <invite1> <invite2> [screenshot dir] [screenshot prefix]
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
  const mk = async t => (await A.ev(req('POST', '/api/songs', { body: `Title: ${t}\n\n[Couplet]\nC G\nZomaar een regel\nAm F\nNog een regel\n\n[Refrein]\nF G C\nLa la la\n` }))).j.id;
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
  for (const s of sessions) {
    const ev = s.kind ? (await A.ev(req('POST', '/api/planner/events', { day: s.day, part: s.part, kind: s.kind, place: s.place }))).j : null;
    const meta = { name: s.kind ? `Sessie ${s.day}` : 'Eigen ronde', day: s.day, part: s.part, ...(ev ? { event: ev.id } : {}) };
    const id = await A.ev(UPLOAD(meta));
    const done = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`, 30000);
    if (!done) throw new Error('upload: ' + JSON.stringify(await A.ev(req('GET', `/api/recordings/${id}`))).slice(0, 300));
    const chapters = [{ start: 1, end: 13, title: s.own ? 'heel rustig' : '', song }, { start: 16, end: 28, title: '', song: other }];
    const put = (await A.ev(req('PUT', `/api/recordings/${id}`, { ...meta, state: 'draft', duration: 30, rev: done.rev, chapters, skips: [] }))).j;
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

  const open = async (P) => {
    await P.go(`/liedjes/${song}`);
    await P.until(`const b=document.getElementById('sRecBtn');return b&&!b.hidden&&/\\d/.test(b.textContent)`, 8000);
    await P.click('#sRecBtn');
    return P.until(`return document.querySelectorAll('#sRecs .rtl > li [data-rp]').length>=3`, 8000);
  };
  const shot = async (P, name) => { if (SHOTS) { await sleep(400); await P.shot(`${SHOTS}/${PREFIX}-${name}.png`) } };

  // ----- wide: the panel next to the sheet -----
  check(await open(A), 'Liedjes: the song bar\'s Opnames opens the panel with the song\'s versions');
  check(await A.ev(`return document.querySelector('#inspT').textContent.includes('Bronnen') &&
    !!document.querySelector('#sRecs [data-along^="take:"]') &&
    !document.querySelector('#sLinks [data-karaoke]') && document.querySelectorAll('.song-job[role=group]').length===3`),'Bronnen groups playable takes and link search by song');
  await shot(A, '1440');
  const n = await A.ev(`return document.querySelectorAll('#sRecs .rtl > li [data-rp]').length`);
  check(await A.ev(`return document.querySelectorAll('#sRecs .rtl .sr-timing[href*="uitlijnen="]').length===4`),'owner can align each linked chapter');
  check(n === 4, 'every version once: two takes, the shared session, the own round (published chapters not twice)', n);

  // Header: the song's title, a count, close.
  check(await A.ev(`return document.getElementById('inspT').textContent.includes('Lange avond')&&!document.getElementById('inspX').hidden`), 'header: the song title and a close button', await A.ev(`return document.getElementById('inspT').textContent`));
  check(await A.ev(`return document.querySelector('#sRecs .srh-n')?.textContent.trim()==='${n} versies'`), 'the panel counts the versions', await A.ev(`return document.querySelector('#sRecs .srh-n')?.textContent`));
  check(await A.ev(`return !document.querySelector('#sRecs h2,#sRecs h3.srdup')`), 'no second title inside the panel');

  // Each line: a date and part of the day, linking to the sessie.
  const lines = await A.ev(`return [...document.querySelectorAll('#sRecs .rtl > li.sr-t')].map(l=>({when:l.querySelector('.rl-when')?.textContent.trim()||'',href:l.querySelector('.rl-when a')?.getAttribute('href')||'',ref:l.classList.contains('isref'),fav:l.querySelector('.rfav b')?.textContent==='1',dur:l.querySelector('.rtime')?.textContent.trim()||''}))`);
  check(lines.length === n && lines.every(l => /\d{1,2} [a-z]{3}\.? 2026/.test(l.when)), 'each line shows its date', lines);
  check(lines.every(l => /middag|avond/.test(l.when)), 'and the part of the day', lines.map(l => l.when));
  check(lines.filter(l => l.href).every(l => l.href.startsWith('/opnames/sessie/')) && lines.filter(l => l.href).length >= n - 1, 'the date links to the sessie', lines.map(l => l.href));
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

  check(await A.ev(`const n=document.querySelector('#sRecBtn .tkn');return n.offsetHeight<24&&n.getBoundingClientRect().right<=innerWidth`),'recording count stays on one line');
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
  await shot(B, 'phone');
  const ph = await B.ev(`const p=document.getElementById('insp').getBoundingClientRect();return {l:p.left,r:p.right,b:p.bottom,t:p.top,h:innerHeight,w:innerWidth,modal:document.getElementById('insp').getAttribute('aria-modal')}`);
  check(ph.l <= 1 && ph.r >= ph.w - 1 && ph.b >= ph.h - 2 && ph.t > 40 && ph.modal === 'true', 'phone: a bottom sheet over the full width', ph);
  g = await B.ev(geo);
  check(!g.out.length && !g.sw && g.play === 1, 'phone: nothing sticks out, the play buttons aligned', g);
  const tall = await B.ev(`return [...document.querySelectorAll('#sRecs .rtl > li.sr-t')].every(l=>l.querySelector('.rl-when')&&l.getBoundingClientRect().height<130)`);
  check(tall, 'phone: each line still has its date, compact',await B.ev(`return [...document.querySelectorAll('#sRecs li.sr-t')].map(l=>l.offsetHeight)`));
  check(!ff || await B.ev(`return [...document.querySelectorAll('#sRecs .rtl .sr-timing')].every(a=>a.href.includes('uitlijnen=${whole[0]}:'))&&document.querySelectorAll('#sRecs .rtl .sr-timing').length===1`),'member sees Timing only for the editable shared round');
  await B.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await B.until(`return document.getElementById('insp').hidden`), 'phone: Esc closes the sheet');

  await B.click('#sActions');
  await shot(B, 'header-390');
  check(await B.ev(`return [...document.querySelectorAll('.song-job')].every(g=>g.scrollWidth<=g.clientWidth+1&&g.offsetHeight>0)`),'expanded phone groups fit');
  // The other theme: the panel uses the theme's colours.
  await A.size(1440, 900);
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await open(A);
  await shot(A, 'light');
  check(await A.ev(`const bg=getComputedStyle(document.getElementById('insp')).backgroundColor,light=matchMedia('(prefers-color-scheme: light)').matches,li=document.querySelector('#sRecs .rtl > li.sr-t');return light&&bg===getComputedStyle(document.body).backgroundColor&&getComputedStyle(li).color===getComputedStyle(document.body).color`), 'light theme: the panel follows the theme');
  finish();
} catch (e) { finish(e) }
