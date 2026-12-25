// Pick a view (UX "Pick a view", COH-5): every tab strip and segmented filter shows the
// chosen one in the ink colour (an underline on tabs, a fill on segments), in light and
// dark, at 1440 and 390; the keyboard moves through every tablist the same way.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const p = await page(base);
const q = JSON.stringify;
const SONG = '{title: Lantaarnlied}\n{artist: De Wolven}\n[Couplet]\nC        G\nla la la la\n';

// The colours each chosen element shows, next to the ink of the page it sits on.
const measure = `const probe=document.createElement('i');probe.style.color='var(--ink)';document.body.append(probe);
  const ink=getComputedStyle(probe).color;probe.remove();
  const vis=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const tabs=[...document.querySelectorAll('.tabs a.on,.ptabs [role=tab][aria-selected=true],.prtabs [role=tab][aria-selected=true]')].filter(vis)
    .map(e=>({kind:'tab',at:(e.closest('[id]')?.id||'')+' '+e.textContent.trim().slice(0,20),line:getComputedStyle(e).borderBottomColor,text:getComputedStyle(e).color,ok:getComputedStyle(e).borderBottomColor===ink&&getComputedStyle(e).color===ink}));
  const segs=[...document.querySelectorAll('.seg>:is(.on,[aria-pressed=true],[aria-selected=true]),.agseg>[aria-selected=true]')].filter(vis)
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

try {
  await p.join(invite, 'Mira');
  await p.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${q(SONG)}})})).json()`);
  for (const theme of ['light', 'dark']) {
    await p.size(1440, 900);
    await p.go('/');
    await p.ev(`document.documentElement.dataset.theme=${q(theme)}`);
    const tag = `1440 ${theme}`;
    // Sections of one page: underline tabs.
    if (await view('scene', '#scTabs a.on')) await chosenInk(`${tag} Scene`, ['tab']);
    else check(false, `${tag}: Scene shows its tabs`);
    if (await view('ik', '#ikTabs a.on')) await chosenInk(`${tag} Ik`, ['tab']);
    else check(false, `${tag}: Ik shows its tabs`);
    // Narrowing one list: the segmented filter.
    if (await view('planner', '.agseg [aria-selected=true]')) await chosenInk(`${tag} Agenda`, ['seg']);
    else check(false, `${tag}: Agenda shows its strip`);
    if (await view('liedjes', '#sFilter .sfstatus [aria-pressed=true]')) await chosenInk(`${tag} Liedjes`, ['seg']);
    else check(false, `${tag}: Liedjes shows the status filter as a segmented filter`);
    if (await view('oefenen', '#vPrac .seg[role=tablist] [role=tab][aria-selected=true]')) await chosenInk(`${tag} Oefenen`, ['seg']);
    else check(false, `${tag}: Oefenen shows its tablist`);
    // Opnames' scope and Mijn agenda's list or week: the same segment, no blue frame.
    await view('opnames', '#vRec.active');
    const scope = await p.ev(`const box=document.createElement('div');box.innerHTML='<div class="seg rs-scope"><button aria-pressed="true">a</button><button aria-pressed="false">b</button></div><div class="seg agViews" style="display:flex"><button class="sm" aria-pressed="true">c</button></div>';
      document.getElementById('vRec').append(box);const probe=document.createElement('i');probe.style.color='var(--ink)';box.append(probe);const ink=getComputedStyle(probe).color;
      const r=[...box.querySelectorAll('[aria-pressed=true]')].map(b=>({fill:getComputedStyle(b).backgroundColor,shadow:getComputedStyle(b).boxShadow}));box.remove();return {ink,r}`);
    check(scope.r.every(x => x.fill === scope.ink && x.shadow === 'none'), `${tag}: Opnames' scope and Mijn agenda's view use the segmented fill`, scope);
  }
  await p.ev(`delete document.documentElement.dataset.theme`);

  // One keyboard behaviour: Right and Left choose the neighbour, Home and End the ends.
  await p.size(1440, 900);
  await view('oefenen', '#vPrac .seg[role=tablist] [aria-selected=true]');
  await p.ev(`document.querySelector('#vPrac .seg[role=tablist] [aria-selected=true]').focus()`);
  const first = await p.ev(`return document.querySelector('#vPrac .seg[role=tablist] [aria-selected=true]').dataset.tab`);
  await key('ArrowRight');
  const moved = await p.until(`const a=document.activeElement;return a?.matches('#vPrac [role=tab][aria-selected=true]')&&a.dataset.tab!==${q(first)}&&a.dataset.tab`);
  check(!!moved, 'Oefenen: Right chooses the next tab and keeps the focus on it', { first, moved });
  await key('ArrowLeft');
  check(await p.until(`const a=document.activeElement;return a?.matches('#vPrac [role=tab][aria-selected=true]')&&a.dataset.tab===${q(first)}`), 'Oefenen: Left goes back');
  await key('End');
  check(await p.until(`const t=[...document.querySelectorAll('#vPrac .seg[role=tablist] [role=tab]')];return document.activeElement===t.at(-1)&&t.at(-1).getAttribute('aria-selected')==='true'`), 'Oefenen: End chooses the last tab');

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
    await chosenInk('390 Agenda', ['seg']);
    await p.ev(`document.querySelector('#vAgenda.active .agseg [aria-selected=true]').focus()`);
    await key('ArrowRight');
    check(await p.until(`return document.activeElement?.matches('.agseg [aria-selected=true]')&&document.activeElement.dataset.agseg!=='komend'`), '390 Agenda: Right opens the next view of the strip', await p.ev(`return location.pathname`));
  } else check(false, '390: Agenda shows its strip');

  // Instellingen on a phone: two columns of underline tabs, no boxed cells.
  await p.go('/ik/instellingen');
  if (await p.until(`return !!document.querySelector('#ikSetTabs a')?.getClientRects().length`, 10000)) {
    await p.ev(`document.querySelector('#ikSetTabs a')?.click()`);
    await p.until(`return !!document.querySelector('#ikSetTabs a.on')`);
    const cell = await p.ev(`const a=document.querySelector('#ikSetTabs a.on'),s=getComputedStyle(a);return {top:s.borderTopWidth,radius:s.borderTopLeftRadius}`);
    check(cell.top === '0px', '390 Instellingen: the tabs are underlined, not boxed', cell);
    await chosenInk('390 Instellingen', ['tab']);
  } else check(false, '390: Instellingen shows its tabs');
  finish();
} catch (error) { finish(error) }
