// Browser test of presence across a tab switch (docs/UX.md, presence states).
// Bas looks at the top bar while Anna's tab goes to the background and back:
// she stays listed, dimmed and without a place while hidden. Her page drops
// (she navigates away): "net nog hier", then gone after the grace. A hidden
// tab past the away limit stops counting. With Ik → Privacy off Bas sees
// "heeft Akkoord open", and the hidden state reveals nothing more. At 1440
// and 390. Anna's second tab shares the first one's stream: one stream for
// the device, the band sees the tab she looks at, and closing the leading tab
// hands the stream over without "net nog hier". The server runs with a short
// grace and away limit (runner.mjs).
// usage: node test/e2e/presence.mjs <baseURL> <invite1> <invite2>
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const GRACE = 8000, AWAY = 14000; // the runner's -presence-grace and -presence-away

// Anna's tab can be hidden and shown like a real tab switch.
const INIT = `let H=false;Object.defineProperty(Document.prototype,'hidden',{get:()=>H});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>H?'hidden':'visible'});
window.__hide=v=>{H=v;document.dispatchEvent(new Event('visibilitychange'))};
window.__es=[];const E=window.EventSource;window.EventSource=class extends E{constructor(...a){super(...a);__es.push(this)}};`;
const streams = p => p.ev(`return (window.__es||[]).filter(e=>e.readyState!==2).length`);
const role = p => p.ev(`return document.documentElement.dataset.live||''`);
// Anna as Bas sees her: the top bar's dot, or on a phone (where Samen takes
// the dots' place) her line in the Samen menu, opened and closed again.
const dot = `const d=[...document.querySelectorAll('#here .hdot')].find(d=>d.dataset.tip.startsWith('Anna'));`;
const READ = `const annaNow=async()=>{
  if(document.getElementById('here').offsetWidth>0){${dot}return d?{tip:d.dataset.tip,cls:d.className,op:+getComputedStyle(d).opacity,at:'top'}:null}
  const wait=async f=>{for(let i=0;i<20&&!f();i++)await new Promise(r=>setTimeout(r,50))};
  if(!document.querySelector('.pop.ctx'))document.getElementById('samen').click();
  await wait(()=>document.querySelector('.pop.ctx'));
  const m=document.querySelector('.pop.ctx'),row=m&&[...m.querySelectorAll('.ctxi,[data-ci]')].find(r=>r.querySelector('.mi-l')?.textContent.startsWith('Anna')),st=row&&row.querySelector('.hstate');
  const out=row?{tip:row.querySelector('.mi-l').childNodes[0].textContent,cls:st?st.className:'',op:st?+getComputedStyle(st).opacity:1,at:'samen',row:row.textContent}:null;
  dispatchEvent(new Event('blur'));await wait(()=>!document.querySelector('.pop.ctx'));await new Promise(r=>setTimeout(r,60));return out};`;
const anna = p => p.ev(`${READ}return annaNow()`);
const waitAnna = (p, ok, ms = 8000) => p.until(`${READ}const a=await annaNow();return (${ok})(a)&&(a||'gone')`, ms);

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');

  // One song, three activities. Check the observer's actual line, including
  // pause and close, so a stale activity cannot hide behind an enum test.
  await A.size(1440, 900); await B.size(1440, 900);
  await A.go('/liedjes'); await B.go('/planner');
  await A.until(`return !!document.querySelector('#sList [data-smp=add]')`);
  await A.click('#sList [data-smp=add]');
  const key = await A.until(`return [...document.querySelectorAll('#sList li button[data-k]')].find(b=>b.textContent.includes('Kortjakje'))?.dataset.k`, 15000);
  check(/^b\d+$/.test(key), 'presence fixture has a sample song with a backing track');
  await A.click(`#sList li button[data-k="${key}"]`);
  await A.until(`return document.getElementById('sTitle').textContent.includes('Kortjakje') && !!document.querySelector('#sLinks [data-play]')`);
  const tap = sel => A.send('Runtime.evaluate', {expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true});
  await tap('#sLinks [data-play]');
  await A.until(`return !document.getElementById('dkSing').hidden && !!document.querySelector('#recNow.np-along [data-a=sing]')`);
  await tap('#recNow.np-along [data-a=sing]');
  await A.until(`return document.getElementById('plAudio').duration>40 && !!document.querySelector('#sing [data-sg=play]')`, 10000);
  await tap('#sing [data-sg=play]');
  check(await waitAnna(B, a => a?.tip.startsWith('Anna zingt mee met Altijd is Kortjakje')), 'Bas sees Meezingen during playback', await anna(B));
  await tap('#sing [data-sg=play]');
  check(await waitAnna(B, a => a?.tip.startsWith('Anna · Liedjes: Altijd is Kortjakje')), 'pausing the backing track clears singing', await anna(B));
  await tap('#sing [data-sg=play]');
  check(await waitAnna(B, a => a?.tip.startsWith('Anna zingt mee met Altijd is Kortjakje')), 'resuming restores singing', await anna(B));
  await tap('#sing [data-sg=close]');
  check(await waitAnna(B, a => a?.tip.startsWith('Anna speelt mee met Altijd is Kortjakje')), 'closing Meezingen lets Meespelen continue', await anna(B));
  await A.go(`/oefenen?bron=song:${key.slice(1)}`);
  await A.until(`return !!document.querySelector('#prChanges [data-drill]')`);
  await A.click('#prChanges [data-drill]');
  check(await waitAnna(B, a => a?.tip === 'Anna · Oefenen'), 'opening the trainer is not active practice', await anna(B));
  await A.click('#prGo');
  check(await waitAnna(B, a => a?.tip === 'Anna oefent'), 'Bas sees a running drill', await anna(B));
  await A.click('#prStop');
  check(await waitAnna(B, a => a?.tip === 'Anna · Oefenen'), 'stopping a drill clears the activity', await anna(B));

  for (const w of [1440, 390]) {
    const at = ` (${w})`;
    await B.size(w, w < 700 ? 844 : 900); await A.size(w, 900);
    await A.go('/planner'); await B.go('/liedjes');

    // Visible: as before, with where.
    check(await waitAnna(B, a => a && a.tip === 'Anna · Agenda' && !/away|left/.test(a.cls)), 'visible tab: Bas sees "Anna · Agenda"' + at, await anna(B));

    // Hidden: still listed, dimmed, no place; the popover has no Ga erheen.
    await A.ev(`__hide(true)`);
    const away = await waitAnna(B, a => a && a.cls.includes('away'));
    check(away && away.tip === 'Anna · op de achtergrond' && away.op < 1, 'hidden tab: Anna stays, dimmed, "op de achtergrond"' + at, away || await anna(B));
    check(away && away.at === (w > 600 ? 'top' : 'samen'), 'hidden tab: shown where presence lives at this width' + at, away);
    if (w > 600) {
      const box = await B.ev(`${dot}const r=d.getBoundingClientRect();return {l:r.left,r:r.right,w:r.width,dw:document.documentElement.clientWidth}`);
      check(box.w > 0 && box.l >= 0 && box.r <= box.dw + 1, 'hidden tab: the dot is on screen' + at, box);
      await B.ev(`${dot}d.click()`);
    } else await B.click('#samen');
    const rows = await B.until(`const m=document.querySelector('.pop.ctx');return m&&[...m.querySelectorAll('[data-ci],.ctxi')].map(r=>r.textContent).join('|')`);
    check(rows && rows.includes('Anna · op de achtergrond') && !rows.includes('Ga erheen'), 'hidden tab: the list says so, without Ga erheen' + at, rows);
    if (SHOTS) await B.shot(`${SHOTS}/presence-away-${w}.png`);
    await B.ev(`dispatchEvent(new Event('blur'))`);
    await sleep(GRACE / 2);
    check((await anna(B))?.cls.includes('away'), 'hidden tab: no "net nog hier" flicker from the switch' + at, await anna(B));

    // Back: bright again, with where.
    await A.ev(`__hide(false)`);
    check(await waitAnna(B, a => a && a.tip === 'Anna · Agenda' && !/away|left/.test(a.cls) && a.op === 1), 'tab shown again: "Anna · Agenda", not dimmed' + at, await anna(B));

    // Dropped: the page goes away (as a frozen phone's stream would).
    await A.send('Page.navigate', { url: 'about:blank' });
    const left = await waitAnna(B, a => a && a.cls.includes('left'));
    check(left && left.tip === 'Anna · net nog hier' && left.op < 1, 'dropped stream: "Anna · net nog hier", dimmed' + at, left || await anna(B));
    if (SHOTS) { if (w <= 600) await B.click('#samen'); await sleep(150); await B.shot(`${SHOTS}/presence-left-${w}.png`); await B.ev(`dispatchEvent(new Event('blur'))`) }
    check(await waitAnna(B, a => !a, GRACE + 6000) === 'gone', 'after the grace: Anna is gone' + at, await anna(B));
    await A.go('/planner');
    check(await waitAnna(B, a => a && !a.cls.includes('left')), 'back: Anna listed again' + at, await anna(B));
  }

  // A forgotten hidden tab: past the away limit it stops counting, and comes back when shown.
  await A.ev(`__hide(true)`);
  check(await waitAnna(B, a => a && a.cls.includes('away')), 'forgotten tab: away at first', await anna(B));
  check(await waitAnna(B, a => !a, AWAY + 6000) === 'gone', 'forgotten tab: gone after the away limit, without "net nog hier"', await anna(B));
  await A.ev(`__hide(false)`);
  check(await waitAnna(B, a => a && a.tip === 'Anna · Agenda'), 'forgotten tab shown again: back as "Anna · Agenda"', await anna(B));

  // Ik → Privacy off: only "heeft Akkoord open", and hidden says nothing more.
  await A.go('/ik/privacy');
  await A.until(`return !!document.getElementById('pvWhere')`);
  await A.click('#pvWhere');
  check(await waitAnna(B, a => a && a.tip === 'Anna heeft Akkoord open'), 'privacy off: Bas sees "Anna heeft Akkoord open"', await anna(B));
  await A.ev(`__hide(true)`);
  check(await waitAnna(B, a => a && a.tip === 'Anna · op de achtergrond'), 'privacy off, hidden: "op de achtergrond", no place', await anna(B));
  await A.ev(`__hide(false)`);
  check(await waitAnna(B, a => a && a.tip === 'Anna heeft Akkoord open'), 'privacy off, shown again: still no place', await anna(B));
  await A.ev(`await fetch('/api/me/privacy',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({show_where:true})})`);

  // One stream per device: a second tab follows the first one's stream.
  await B.size(1440, 900); await B.go('/liedjes');
  await A.go('/planner');
  const A2 = await A.newTab();
  await A2.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
  await A2.size(1440, 900); await A2.go('/liedjes');
  check(await A.until(`return document.documentElement.dataset.live==='leader'`) && await A2.until(`return document.documentElement.dataset.live==='follower'`), 'two tabs: one leads, the other follows', [await role(A), await role(A2)]);
  check(await A.until(`return (window.__es||[]).filter(e=>e.readyState===1).length===1`) && await streams(A2) === 0, 'two tabs: one stream for the device', [await streams(A), await streams(A2)]);
  check(await waitAnna(B, a => a && a.tip.startsWith('Anna · Liedjes') && !/away|left/.test(a.cls)), 'two tabs: Bas sees the tab Anna looked at last', await anna(B));
  check(await A2.until(`return [...document.querySelectorAll('#here .hdot')].some(d=>d.dataset.tip.startsWith('Bas'))`), 'two tabs: the following tab hears the band too');
  await A2.ev(`__hide(true)`);
  check(await waitAnna(B, a => a && a.tip === 'Anna · Agenda' && !/away|left/.test(a.cls)), 'two tabs: one hidden, the device shows the visible one', await anna(B));
  await A.ev(`__hide(true)`);
  check(await waitAnna(B, a => a && a.cls.includes('away')), 'two tabs: both hidden, Anna is away', await anna(B));
  await A2.ev(`__hide(false)`);
  check(await waitAnna(B, a => a && a.tip.startsWith('Anna · Liedjes') && !/away|left/.test(a.cls)), 'two tabs: the follower shown again, Anna is back', await anna(B));
  check(await streams(A2) === 0, 'two tabs: still one stream', [await streams(A), await streams(A2)]);
  await A.closeTab();
  check(await A2.until(`return document.documentElement.dataset.live==='leader'&&(window.__es||[]).some(e=>e.readyState===1)`), 'leader closed: the other tab takes the stream', [await role(A2), await streams(A2)]);
  await sleep(GRACE / 2);
  check(await waitAnna(B, a => a && a.tip.startsWith('Anna · Liedjes') && !/away|left/.test(a.cls)), 'leader closed: no "net nog hier", Anna stays', await anna(B));
  finish();
} catch (e) {
  finish(e);
}
