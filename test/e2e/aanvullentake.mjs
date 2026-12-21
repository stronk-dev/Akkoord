// Browser test of Aanvullen's bar-line sources (AANVULLEN.md A6, A7): in the
// proposal, *Maatstrepen uit tellen* offers *Uit de opname* (the band's take:
// its Timing from the server, the size asked before any audio download) and
// *Meetikken* (tap the first beat of each bar while Meespelen plays). The
// result refreshes the proposal; the plan line names what was used; nothing
// is saved before Selectie opslaan. The take's server data is answered here;
// Meetikken taps over a silent local WAV. Fictional songs only.
// usage: node test/e2e/aanvullentake.mjs <baseURL> <invite>
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const SONG = ['Title: Wals voor de buren', 'Artist: De Testband', 'Time: 3/4', '', '[Intro]', 'C G7 C F', '', '[Couplet]', 'C                G7',
  'wij draaien rond in de keuken', 'G7               C', 'de pan op het vuur en de ketel', '', '[Slot]', 'F C G7 C', ''].join('\n');

const p = await page(base);
const shots = process.env.E2E_SHOTS;
const shot = async n => { if (shots) await p.shot(shots + '/aanvullentake-' + n + '.png') };
const gesture = sel => p.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });
const api = (method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const revs = async id => (await api('GET', `/api/songs/${id}/revisions`)).j;
const tapOn = async sel => { const ok = await p.until(`return !!document.querySelector(${JSON.stringify(sel)})`, 3000); check(!!ok, 'on screen: ' + sel); if (ok) await p.click(sel) };
const plan = () => p.text('#fillPane .fplan');
async function openEditor(id) {
  await p.go('/liedjes/' + id);
  await p.until(`return !!document.getElementById('src') && document.querySelectorAll('#pages .ak-c').length>0`, 8000);
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  await p.ev(`document.querySelector('.ptabs [data-tab=text]')?.click()`);
  await p.until(`return document.getElementById('edFill')?.offsetWidth>0`, 4000);
  await p.click('#edFill');
  return p.until(`return !!document.querySelector('#fillPane [data-card=bars]')`, 4000);
}

try {
  await p.join(invite, 'Wout');
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");

  // ---- Uit de opname: the take's Timing, the size asked before the audio ----
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(200);
    const id = (await api('POST', '/api/songs', { body: SONG.replace('Wals voor de buren', `Wals ${w}`) })).j.id, n0 = (await revs(id)).length;
    check(await openEditor(id), 'the proposal offers Maatstrepen uit tellen at ' + w);
    check((await p.text('#fillPane [data-card=bars]')).includes('Nu: uit de tekst'), 'the bars come from the text first');
    // The take and its Timing, as the server would give them; the audio answers with its size only.
    await p.ev(`const orig=window.fetch;window.asked=[];
      window.fetch=async (url,o)=>{const u=String(url);asked.push({u,range:o?.headers?.Range||''});
        if(u.includes('/songs/${id}/tracks'))return Response.json({takes:[{kind:'take',recording:901,chapter:'',skips:[],day:'2026-12-12',title:'Repetitie',name:'Take 1',audio_rev:1,reference:true,start:0,end:20.6}]});
        if(u.includes('/songs/${id}/alignments'))return Response.json({items:[{source:'take:901:',signature:'',rev:1,song_rev:1,writable:true,blocks:[{seq:0,start:2},{seq:1,start:8,lines:[8,11]},{seq:2,start:14}]}]});
        if(u.includes('/recordings/901/peaks'))return new Response(null,{status:404});
        if(u.includes('/recordings/901/audio'))return new Response(new Uint8Array(1),{status:206,headers:{'Content-Range':'bytes 0-0/4200000'}});
        return orig(url,o)}`);
    await p.ev(`localStorage.removeItem('akkoord.take.download')`);
    await tapOn('#fillPane [data-bars=take]');
    // The size prompt comes before any audio download; Niet nu keeps the server's numbers only.
    check(await p.until(`return [...document.querySelectorAll('dialog[open]')].some(d=>d.textContent.includes('Opname ophalen?')&&/\\d+ MB/.test(d.textContent))`, 5000), 'the size is asked before the take is downloaded at ' + w);
    check(await p.ev(`return !asked.some(a=>a.u.includes('/audio')&&a.range!=='bytes=0-0')`), 'only the size was asked of the audio');
    await shot('prompt-' + w);
    await p.ev(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Niet nu').click()`);
    check(await p.until(`return document.querySelector('#fillPane .fplan')?.textContent.includes('Uit de opname · Referentie')`, 6000), 'the plan line names the take', await plan());
    const pl = await plan();
    check(pl.includes('secties uit Timing') && pl.includes('regeltijden uit Timing'), 'and what was used from it', pl);
    check(await p.ev(`return document.querySelectorAll('#fillPane .fch.k-bars').length>=1`), 'bar lines come from the take');
    check(await p.ev(`return !asked.some(a=>a.u.includes('/audio')&&a.range!=='bytes=0-0')`), 'Niet nu: no audio downloaded');
    check((await revs(id)).length === n0, 'nothing saved');
    await shot('take-' + w);
    await tapOn('#fillPane [data-bars=text]');
    check(await p.until(`return document.querySelector('#fillPane [data-card=bars]').textContent.includes('Nu: uit de tekst')`), 'Uit de tekst goes back');
    await p.click('#tryBack');
    await p.until(`return !document.getElementById('fillPane')`);
  }

  // ---- Meetikken from the proposal: the taps refresh it ----
  await p.size(1440, 900); await sleep(200);
  const id = (await api('POST', '/api/songs', { body: SONG.replace('Wals voor de buren', 'Wals getikt') })).j.id, n0 = (await revs(id)).length;
  check(await openEditor(id), 'the proposal is open');
  await tapOn('#fillPane [data-bars=tap]');
  check(await p.until(`return !!document.querySelector('#recNow.np-along')`, 5000), 'Meetikken opens Meespelen to pick what plays');
  await p.ev(`
    const sr=8000,n=sr*30,b=new ArrayBuffer(44+n),v=new DataView(b),w=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
    w(0,'RIFF');v.setUint32(4,36+n,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,sr,true);v.setUint32(28,sr,true);v.setUint16(32,1,true);v.setUint16(34,8,true);w(36,'data');v.setUint32(40,n,true);
    new Uint8Array(b,44).fill(128);
    const dt=new DataTransfer();dt.items.add(new File([b],'take.wav',{type:'audio/wav'}));
    const i=document.getElementById('dkFile');i.files=dt.files;i.dispatchEvent(new Event('change'))`);
  check(await p.until(`const a=document.getElementById('plAudio');return a&&a.duration>29`, 6000), 'a local file plays');
  check(await p.until(`return !document.getElementById('dkTap').hidden`), 'Meetikken is offered in the dock');
  check(!!(await p.ev(`return document.getElementById('fillPane')`)), 'the proposal stays open meanwhile');
  await gesture('#dkTap');
  check(await p.until(`return document.getElementById('meetikken')?.open`), 'the tap screen opens (Time: gives the meter)');
  await gesture('#meetikken [data-mt=play]');
  await p.until(`const a=document.getElementById('plAudio');return a&&!a.paused`);
  // Bars of 1.5 s (3/4 at 120 bpm).
  for (const t of [0.5, 2, 3.5, 5, 6.5, 8, 9.5, 11, 12.5, 14, 15.5, 17, 18.5]) {
    await p.ev(`document.getElementById('plAudio').currentTime=${t}`); await sleep(50);
    await p.ev(`document.querySelector('#meetikken .mt-one').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  }
  await tapOn('#meetikken [data-mt=done]');
  check(await p.until(`return document.querySelector('#fillPane .fplan')?.textContent.includes('Meetikken')`, 5000), 'the taps refresh the open proposal', await plan());
  check((await plan()).includes('getikte maten'), 'the plan line says the bars were tapped', await plan());
  check(await p.ev(`return document.querySelectorAll('#fillPane .fch.k-bars').length===2`), 'bar lines for both chord rows without singing');
  check((await revs(id)).length === n0, 'tapping saves nothing');
  await shot('tapped-1440');
  await p.ev(`document.querySelectorAll('#fillPane .fch.k-bars [data-take]').forEach(b=>b.click())`);
  await p.click('#tryApply');
  check(await p.until(`return !document.getElementById('fillPane')`, 6000), 'Selectie opslaan saves');
  const body = (await api('GET', `/api/songs/${id}`)).j.body;
  check(/^\|.*C.*\|/m.test(body) && !/\|.*keuken/.test(body), 'the tapped bars are written on chord rows only', body);
  check((await revs(id)).length === n0 + 1, 'one revision');
  finish();
} catch (e) { finish(e) }
