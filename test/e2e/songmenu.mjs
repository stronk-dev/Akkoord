// Browser test of the song's own menu, head and row after the core persona
// audit (S53, docs/UX.md §4ah "Liedacties"):
// - the song ⋯ menu has one between-band entry, *Naar een andere band…*
//   (a copy to another band of yours, or showing it in a shared space), not
//   three; *Samenvoegen met…* sits under Beheren; one door to the help;
// - the song head has one line with the band's last take of this song and
//   plays it in one tap (Bram at home: "last rehearsal's take");
// - a Liedjes row shows the artist, the status as a quiet label (not a
//   dropdown per row) and the next confirmed date whose set has the song
//   (Jules the night before: "is it on Saturday");
// - the grip panel has no Weergave fold (Ik → Instellingen keeps it).
// Shots at 390 and 1440, light and dark, when E2E_SHOTS is set.
// usage: node test/e2e/songmenu.mjs <baseURL> <inviteWolven> <inviteKoperkapel>
import { songMenu } from './song-actions.mjs';
import { mkdirSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {status:r.status,j:t?JSON.parse(t):null}`);
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
// 30 s at 8 kHz mono: one tone of 12 s.
const UPLOAD = meta => `
  const rate=8000, sec=30, n=rate*sec, data=new Int16Array(n);
  for(let i=0;i<n;i++){const t=i/rate;data[i]=t>=1&&t<13?Math.round(9000*Math.sin(2*Math.PI*220*t)):0}
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const rec=await (await fetch('/api/b/wolven/recordings',{method:'POST',headers:H,body:JSON.stringify({...${JSON.stringify(meta)},size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/b/wolven/recordings/'+rec.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/b/wolven/recordings/'+rec.id+'/complete',{method:'POST',headers:H});
  return rec.id;`;
const SIZES = [[390, 844], [1440, 900]];
const THEMES = ['light', 'dark'];

try {
  const A = await newPage(BASE);
  await A.join(INV1, 'Anna');
  // Anna is also in Koperkapel: a song of Wolven can go there.
  await A.go(INV2.replace(BASE, ''));
  await A.until(`return !!document.querySelector('#inbA .pri')`, 15000);
  await A.age16(); await A.click('#inbA .pri');
  await A.until(`return location.pathname.startsWith('/b/koperkapel/')`, 15000);
  await A.go('/b/wolven/liedjes');
  await A.until(`return location.pathname.startsWith('/b/wolven/')`);
  const P = '/b/wolven';
  const mk = async (title, artist) => (await call(A, 'POST', '/api/b/wolven/songs', { body: `Title: ${title}\nArtist: ${artist}\nKey: C\n\n[Couplet]\nC       G\nde nacht is lang\nAm      F\nen niemand slaapt\n` })).j.id;
  const song = await mk('Nachtbus', 'Kees de Vries'), quiet = await mk('Stille weg', 'Mira Bos');

  // A rehearsal four days ago, shared with the band, with the song on it.
  const rep = (await call(A, 'POST', '/api/b/wolven/planner/events', { day: day(-4), part: 'avond', kind: 'repetitie', place: 'Oefenruimte', state: 'bevestigd' })).j;
  const rid = await A.ev(UPLOAD({ name: 'Repetitie', day: day(-4), part: 'avond', event: rep.id }));
  const done = await A.until(`const r=await (await fetch('/api/b/wolven/recordings/${rid}')).json();return r.state!=='uploading'&&r`, 30000);
  const put = (await call(A, 'PUT', `/api/b/wolven/recordings/${rid}`, { name: 'Repetitie', day: day(-4), part: 'avond', event: rep.id, state: 'draft', duration: 30, rev: done.rev, chapters: [{ start: 1, end: 13, title: '', song }], skips: [] })).j;
  const shared = await call(A, 'POST', `/api/b/wolven/recordings/${rid}/share`, { band: true, rev: put.rev });
  check(shared.status < 300, 'setup: the rehearsal recording is shared with the band', shared.status);
  // A gig in three days whose set has Nachtbus (second) and not Stille weg.
  const filler = await mk('Opener', 'De Wolven');
  const set = (await call(A, 'POST', '/api/b/wolven/setlists', { name: 'Kerstset', items: [{ song: filler }, { song }] })).j;
  const gig = (await call(A, 'POST', '/api/b/wolven/planner/events', { day: day(3), part: 'avond', kind: 'optreden', start: '20:30', place: 'De Kelder', state: 'bevestigd', setlist: set.id })).j;
  check(!!gig?.id, 'setup: a confirmed gig with the set', gig);

  const shoot = async name => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await sleep(350); await A.shot(`${SHOTS}/songmenu-${name}.png`) } };
  // The colour scheme of the device (kept across page loads; the app follows it by default).
  const theme = t => A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] });
  const closeMenus = () => A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.querySelectorAll('.pop.ctx').forEach(p=>p.remove())`);
  const menuIds = `return [...document.querySelectorAll('.pop.ctx:not([hidden]) [role=menuitem]')].map(b=>b.dataset.a||b.textContent.trim())`;

  for (const [W, H] of SIZES) for (const t of THEMES) {
    const tag = `${W} ${t}`;
    await A.size(W, H); await theme(t);
    // ---------- the Liedjes rows ----------
    await A.go(P + '/liedjes');
    await A.until(`return document.querySelectorAll('#sList [data-k^=b]').length>=3`);
    await A.until(`return !!document.querySelector('#sList [data-k="b${song}"] .sl-meta')`);
    await sleep(300);
    await shoot(`rows-${W}-${t}`);
    const row = await A.ev(`const b=document.querySelector('#sList [data-k="b${song}"]'),s=b.querySelector('.small'),st=b.querySelector('.stw'),nx=b.querySelector('.sl-next');
      const cs=st&&getComputedStyle(st);
      return {artist:!!s&&s.offsetWidth>0&&s.textContent.includes('Kees de Vries'),status:st?.textContent.trim(),border:cs?.borderTopWidth,bg:cs?.backgroundColor,after:st&&getComputedStyle(st,'::after').content,
        next:nx&&nx.offsetWidth?nx.textContent.trim():''}`);
    check(row.artist, `rows (${tag}): the artist shows on the row`, row);
    check(!!row.status && row.border === '0px' && /rgba\(0, 0, 0, 0\)|transparent/.test(row.bg) && (row.after === 'none' || row.after === 'normal'), `rows (${tag}): the status is a quiet label, not a control`, row);
    check(/Optreden/.test(row.next) && /\d/.test(row.next), `rows (${tag}): the row names the next date the song is on`, row);
    check(!(await A.ev(`const nx=document.querySelector('#sList [data-k="b${quiet}"] .sl-next');return !!nx&&nx.offsetWidth>0`)), `rows (${tag}): a song on no set names no date`);
    // A tap on the status word opens the song, not a status menu.
    await A.ev(`document.querySelector('#sList [data-k="b${quiet}"] .stw')?.click()`);
    await sleep(400);
    check(!(await A.ev(`return !!document.querySelector('.pop.ctx:not([hidden])')`)), `rows (${tag}): tapping the status opens no dropdown`);
    await closeMenus();
    // The status still changes deliberately, from the row's ⋯ (Status first).
    await A.go(P + '/liedjes');
    await A.until(`return !!document.querySelector('#sList [data-song-menu="${quiet}"]')`);
    await A.click(`#sList [data-song-menu="${quiet}"]`);
    check(!!(await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(b=>/^Klaar/.test(b.textContent.trim()))`)), `rows (${tag}): the row ⋯ still offers the status`);
    await closeMenus();

    // ---------- the song head: the last take ----------
    await A.go(`${P}/liedjes/${song}`);
    await A.until(`return !!document.querySelector('#vSongs.active.has-song')`);
    const line = await A.until(`const b=document.getElementById('sLastTake');return b&&!b.hidden&&b.offsetWidth>0&&b.textContent.trim()`, 8000);
    await shoot(`head-${W}-${t}`);
    check(/Laatste take/.test(line || '') && /Repetitie|repetitie/.test(line || ''), `head (${tag}): one line with the last take of this song`, line);
    if (line) {
      const box = await A.ev(`const b=document.getElementById('sLastTake').getBoundingClientRect();return {w:b.width,h:b.height,r:b.right,vw:innerWidth,cursor:getComputedStyle(document.getElementById('sLastTake')).cursor}`);
      check(box.h >= (W < 700 ? 40 : 30) && box.r <= box.vw && box.cursor === 'pointer', `head (${tag}): the line is a whole tap target inside the screen`, box);
      await A.click('#sLastTake');
      check(!!(await A.until(`return document.getElementById('sLastTake').getAttribute('aria-pressed')==='true'&&!!(document.querySelector('#recNow')?.offsetWidth||document.querySelector('#recMini')?.offsetWidth)`, 10000)), `head (${tag}): one tap plays the take (the line shows pause, the player is open)`);
      await shoot(`head-playing-${W}-${t}`);
      await A.click('#sLastTake');
      check(!!(await A.until(`return document.getElementById('sLastTake').getAttribute('aria-pressed')==='false'`, 4000)), `head (${tag}): a second tap pauses it`);
      await A.ev(`document.querySelector('#recNow [data-a=close]')?.click()`);
    }
    // A song without takes has no such line.
    await A.go(`${P}/liedjes/${quiet}`);
    await A.until(`return !!document.querySelector('#vSongs.active.has-song')`);
    await sleep(800);
    check(!(await A.ev(`const b=document.getElementById('sLastTake');return !!b&&!b.hidden&&b.offsetWidth>0`)), `head (${tag}): no line on a song without takes`);

    // ---------- the song ⋯ menu ----------
    await A.go(`${P}/liedjes/${song}`);
    await A.until(`return !!document.querySelector('#vSongs.active.has-song')`);
    await sleep(900); // Hoe werkt dit? settles between head and menu
    await songMenu(A);
    await sleep(250);
    const ids = await A.ev(menuIds);
    await shoot(`menu-${W}-${t}`);
    console.log(`info: song menu (${tag}) has ${ids.length} entries: ${ids.join(', ')}`);
    check(ids.includes('otherband') && !ids.includes('copyto') && !ids.includes('space') && !ids.includes('toband'), `menu (${tag}): one *Naar een andere band…* instead of three`, ids);
    // A release starts from a take, never from the song (leader, 23 Dec, changes T40's song entry).
    check(ids.length > 0 && !ids.includes('release'), `menu (${tag}): no *Iets uitbrengen* on the song`, ids);
    const label = await A.ev(`return document.querySelector('.pop.ctx [data-a=otherband]')?.textContent.trim()||''`);
    check(/^Naar een andere band/.test(label), `menu (${tag}): the entry reads Naar een andere band…`, label);
    const iMerge = ids.indexOf('merge'), iDel = ids.indexOf('del'), iTags = ids.indexOf('tags');
    check(iMerge > iTags && iMerge < iDel && iTags >= 0, `menu (${tag}): Samenvoegen met… sits under Beheren (labels, merge, delete)`, ids);
    const heads = await A.ev(`return [...document.querySelectorAll('.pop.ctx:not([hidden]) .ctxh, .pop.ctx:not([hidden]) [role=presentation]')].map(e=>e.textContent.trim()).filter(Boolean)`);
    const helpInMenu = ids.filter(x => /Hoe werkt dit/.test(x)).length;
    await closeMenus();
    const helpInHead = await A.ev(`return [...document.querySelectorAll('.helpbox .helpbtn')].filter(b=>b.offsetWidth>0).length`);
    check(helpInMenu + helpInHead <= 1, `menu (${tag}): one door to Hoe werkt dit? (head ${helpInHead}, menu ${helpInMenu})`, heads);
    // The submenu: my other band, and the shared space.
    await songMenu(A);
    await A.ev(`document.querySelector('.pop.ctx [data-a=otherband]')?.click()`);
    const sub = await A.until(`const m=[...document.querySelectorAll('.pop.ctx:not([hidden])')].at(-1);const t=m?.textContent||'';return t.includes('Koperkapel')&&t`, 4000);
    await shoot(`menu-sub-${W}-${t}`);
    check(!!sub && /gedeelde ruimte/.test(sub), `menu (${tag}): the entry offers Koperkapel and a shared space`, sub);
    await closeMenus();
  }

  // ---------- copying through the one entry still works ----------
  await A.size(1440, 900); await theme('light');
  await A.go(`${P}/liedjes/${song}`);
  await A.until(`return !!document.querySelector('#vSongs.active.has-song')`);
  await songMenu(A);
  await A.ev(`(document.querySelector('.pop.ctx [data-a=otherband]')||document.querySelector('.pop.ctx [data-a=copyto]'))?.click()`);
  const to = `[...document.querySelectorAll('.pop.ctx:not([hidden]) [role=menuitem]')].find(b=>b.textContent.includes('Koperkapel'))`;
  if (await A.until(`return !!${to}`)) {
    await A.ev(`${to}.click()`);
    if (await A.until(`return !!document.querySelector('dialog.dlg form')`)) await A.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
  }
  check(!!(await A.until(`const l=await (await fetch('/api/b/koperkapel/songs')).json();return l.some(s=>s.title==='Nachtbus')`)), 'copy: Nachtbus lands in Koperkapel');

  // ---------- the grip panel: no Weergave fold ----------
  for (const [W, H] of SIZES) for (const t of THEMES) {
    await A.size(W, H); await theme(t);
    await A.go(`${P}/liedjes/${song}`);
    await A.until(`return !!document.querySelector('#pages .ak-c[data-c="G"]')`, 8000);
    await A.ev(`const c=document.querySelector('#pages .ak-c[data-c="G"]');c.scrollIntoView({block:'center'});c.click()`);
    const look = await A.until(`return !!document.querySelector('#chordLook button')`, 5000);
    if (look) await A.click('#chordLook button');
    const panel = await A.until(`return !!document.querySelector('#inspB .vgrid')`, 5000);
    await shoot(`grip-${W}-${t}`);
    check(look && panel, `grip panel (${W} ${t}): opens from a chord on the sheet`, { look, panel });
    check(!(await A.ev(`return !!document.querySelector('#inspB .lookc, #inspB [data-hand]')`)), `grip panel (${W} ${t}): no Weergave fold`);
    await A.ev(`document.getElementById('inspX')?.click()`);
  }
  finish();
} catch (e) { finish(e) }
