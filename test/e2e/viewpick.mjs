// Pick a view (UX "Pick a view", COH-5): every tab strip and segmented filter shows the
// chosen one in the ink colour (an underline on tabs, a fill on segments), in light and
// dark, at 1440 and 390; the keyboard moves through every tablist the same way.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const p = await page(base);
const q = JSON.stringify;
const SONG = 'Title: Lantaarnlied\nArtist: De Wolven\n\n[Couplet]\nC        G\nla la la la\n';

// The colours each chosen element shows, next to the ink of the page it sits on.
const measure = `const probe=document.createElement('i');probe.style.color='var(--ink)';document.body.append(probe);
  const ink=getComputedStyle(probe).color;probe.remove();
  const vis=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const tabs=[...document.querySelectorAll('.tabs a.on,.ptabs [role=tab][aria-selected=true],.prtabs [role=tab][aria-selected=true]')].filter(vis)
    .map(e=>({kind:'tab',at:(e.closest('[id]')?.id||'')+' '+e.textContent.trim().slice(0,20),line:getComputedStyle(e).borderBottomColor,text:getComputedStyle(e).color,ok:getComputedStyle(e).borderBottomColor===ink&&getComputedStyle(e).color===ink}));
  const segs=[...document.querySelectorAll('.seg :is(button,a):is(.on,[aria-pressed=true],[aria-selected=true]),.agseg>[aria-selected=true]')].filter(vis)
    .filter(e=>!e.closest('.prRole'))
    .map(e=>({kind:'seg',at:(e.closest('[id]')?.id||'')+' '+e.textContent.trim().slice(0,20),fill:getComputedStyle(e).backgroundColor,ok:getComputedStyle(e).backgroundColor===ink}));
  return {ink,all:[...tabs,...segs]}`;

async function view(nav, sel) {
  await p.ev(`document.querySelector(${q(`nav.rail a[data-nav=${nav}]`)})?.click()`);
  return p.until(`return !!document.querySelector(${q(sel)})?.getClientRects().length`, 10000);
}
async function chosenInk(where, expect) {
  const r = await p.ev(measure);
  const bad = r.all.filter(x => !x.ok), kinds = new Set(r.all.map(x => x.kind));
  check(expect.every(k => kinds.has(k)) && !bad.length, `${where}: the chosen ${expect.join(' and ')} drawn in the ink colour`, { ink: r.ink, bad, found: r.all.length });
}
async function key(k) {
  const code = { ArrowRight: 39, ArrowLeft: 37, Home: 36, End: 35 }[k];
  for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code });
  await sleep(250);
}

const shot = async name => { const dir = process.env.SHOTS || process.env.E2E_SHOTS; if (dir) { await sleep(300); await p.shot(`${dir}/viewpick-${name}.png`) } };
// A playable WAV of a few seconds (Opnames shows its scope once the band has a take).
const WAV = `const rate=8000,n=rate*4,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*220*i/rate)),true);`;

try {
  await p.join(invite, 'Mira');
  const song = await p.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${q(SONG)}})})).json()`);
  const take = await p.ev(`${WAV}
    const h={'X-Akkoord':'1','Content-Type':'application/json'};
    const r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:'Lantaarnlied thuis',day:new Date(Date.now()-3*864e5).toISOString().slice(0,10),kind:'home',song:${song.id},origin:'thuis',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  check(!!song?.id && !!take?.id, 'fixture: a song with a take', { song: song?.id, take: take?.id });
  for (const theme of ['light', 'dark']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    const tag = `${w} ${theme}`, phone = w < 700;
    await p.size(w, h);
    await p.go('/');
    await p.ev(`document.documentElement.dataset.theme=${q(theme)}`);
    // Sections of one page: underline tabs.
    if (await view('scene', '#scTabs a.on')) { await chosenInk(`${tag} Scene`, ['tab']); await shot(`scene-${w}-${theme}`) }
    else check(false, `${tag}: Scene shows its tabs`);
    if (!phone) {
      if (await view('ik', '#ikTabs a.on')) { await chosenInk(`${tag} Ik`, ['tab']); await shot(`ik-${w}-${theme}`) }
      else check(false, `${tag}: Ik shows its tabs`);
    }
    // Narrowing one list: the segmented filter.
    if (await view(phone ? 'agenda' : 'planner', '.view.active .agseg [aria-selected=true]')) { await chosenInk(`${tag} Agenda`, ['seg']); await shot(`agenda-${w}-${theme}`) }
    else check(false, `${tag}: Agenda shows its strip`);
    if (await view('liedjes', '#sFilter .sfstatus [aria-pressed=true]')) { await chosenInk(`${tag} Liedjes`, ['seg']); await shot(`liedjes-${w}-${theme}`) }
    else check(false, `${tag}: Liedjes shows the status filter as a segmented filter`);
    if (await view('oefenen', '#vPrac .seg[role=tablist] [role=tab][aria-selected=true]')) { await chosenInk(`${tag} Oefenen`, ['seg']); await shot(`oefenen-${w}-${theme}`) }
    else check(false, `${tag}: Oefenen shows its tablist`);
    if (await view('opnames', '#vRec.active .seg.rs-scope [aria-pressed=true]')) { await chosenInk(`${tag} Opnames`, ['seg']); await shot(`opnames-${w}-${theme}`) }
    else check(false, `${tag}: Opnames shows its scope as a segmented filter`);
    // The song editor's tabs (Tekst, Greeptabel).
    await p.go(`/liedjes/${song.id}`);
    await p.ev(`document.documentElement.dataset.theme=${q(theme)}`);
    await p.until(`return !!document.querySelector('#pEdit')?.getClientRects().length`, 10000);
    await p.ev(`const b=document.getElementById('pEdit');if(b.getAttribute('aria-pressed')!=='true')b.click()`);
    if (await p.until(`return !!document.querySelector('.ptabs [role=tab][aria-selected=true]')?.getClientRects().length`, 8000)) { await chosenInk(`${tag} song editor`, ['tab']); await shot(`editor-${w}-${theme}`) }
    else check(false, `${tag}: the song editor shows its tabs`);
    await p.ev(`const b=document.getElementById('pEdit');if(b.getAttribute('aria-pressed')==='true')b.click()`);
    // Instellingen: underline tabs, on a phone in two columns without boxed cells.
    await p.go('/ik/instellingen');
    await p.ev(`document.documentElement.dataset.theme=${q(theme)}`);
    if (await p.until(`return !!document.querySelector('#ikSetTabs a')?.getClientRects().length`, 10000)) {
      if (!await p.ev(`return !!document.querySelector('#ikSetTabs a.on')`)) await p.ev(`document.querySelector('#ikSetTabs a').click()`);
      await p.until(`return !!document.querySelector('#ikSetTabs a.on')`);
      const cell = await p.ev(`const s=getComputedStyle(document.querySelector('#ikSetTabs a.on'));return {top:s.borderTopWidth,left:s.borderLeftWidth}`);
      check(cell.top === '0px' && cell.left === '0px', `${tag} Instellingen: the tabs are underlined, not boxed`, cell);
      await chosenInk(`${tag} Instellingen`, ['tab']);
      await shot(`instellingen-${w}-${theme}`);
    } else check(false, `${tag}: Instellingen shows its tabs`);
  }
  await p.go('/');
  // Mijn agenda's list or week is the same segment, no blue frame (its switch needs dates in two bands).
  const probe = await p.ev(`const box=document.createElement('div');box.innerHTML='<div class="seg agViews" style="display:flex"><button class="sm" aria-pressed="true">c</button></div>';
    document.querySelector('.view.active')?.append(box);const i=document.createElement('i');i.style.color='var(--ink)';box.append(i);const ink=getComputedStyle(i).color;
    const b=box.querySelector('button'),r={ink,fill:getComputedStyle(b).backgroundColor,border:getComputedStyle(b).borderTopWidth};box.remove();return r`);
  check(probe.fill === probe.ink && probe.border === '0px', "Mijn agenda's list or week uses the segmented fill", probe);

  // One keyboard behaviour: Right and Left choose the neighbour, Home and End the ends.
  await p.size(1440, 900);
  await view('oefenen', '#vPrac .prhead .seg[role=tablist] [aria-selected=true]');
  await p.ev(`document.querySelector('#vPrac .prhead .seg[role=tablist] [aria-selected=true]').focus()`);
  const first = await p.ev(`return document.querySelector('#vPrac .prhead .seg[role=tablist] [aria-selected=true]').dataset.tab`);
  await key('ArrowRight');
  const moved = await p.until(`const a=document.activeElement;return a?.matches('#vPrac .prhead [role=tab][aria-selected=true]')&&a.dataset.tab!==${q(first)}&&a.dataset.tab`);
  check(!!moved, 'Oefenen: Right chooses the next tab and keeps the focus on it', { first, moved });
  await key('ArrowLeft');
  check(await p.until(`const a=document.activeElement;return a?.matches('#vPrac .prhead [role=tab][aria-selected=true]')&&a.dataset.tab===${q(first)}`), 'Oefenen: Left goes back');
  await key('End');
  check(await p.until(`const t=[...document.querySelectorAll('#vPrac .prhead .seg[role=tablist] [role=tab]')];return document.activeElement===t.at(-1)&&t.at(-1).getAttribute('aria-selected')==='true'`), 'Oefenen: End chooses the last tab');

  // A tab strip of links (Ik) moves the same way and opens the section.
  await view('ik', '#ikTabs a.on');
  await p.ev(`document.querySelector('#ikTabs a.on').focus()`);
  const from = await p.ev(`return location.pathname`);
  await key('ArrowRight');
  check(await p.until(`return location.pathname!==${q(from)}&&document.activeElement?.matches('#ikTabs a.on')`), 'Ik: Right opens the next section and keeps the focus on its tab', await p.ev(`return [location.pathname,document.activeElement?.outerHTML.slice(0,80)]`));

  // The Agenda strip (links in a tablist) on a phone.
  await p.size(390, 844);
  await p.go('/');
  await p.ev(`document.querySelector('nav.rail a[data-nav=agenda]')?.click()`);
  if (await p.until(`return !!document.querySelector('#vAgenda.active .agseg [aria-selected=true]')?.getClientRects().length`, 10000)) {
    await p.ev(`document.querySelector('#vAgenda.active .agseg [aria-selected=true]').focus()`);
    await key('ArrowRight');
    check(await p.until(`return document.activeElement?.matches('.agseg [aria-selected=true]')&&document.activeElement.dataset.agseg!=='komend'`), '390 Agenda: Right opens the next view of the strip', await p.ev(`const a=document.activeElement;return [location.pathname,a?.outerHTML.slice(0,120),a?.getClientRects().length,[...document.querySelectorAll('.agseg [aria-selected=true]')].map(x=>x.closest('.view')?.id+':'+x.dataset.agseg+':'+x.getClientRects().length)]`));
  } else check(false, '390: Agenda shows its strip');

  finish();
} catch (error) { finish(error) }
