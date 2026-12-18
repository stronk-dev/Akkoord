// Browser test of presence across a tab switch (docs/UX.md, presence states).
// Bas looks at the top bar while Anna's tab goes to the background and back:
// she stays listed, dimmed and without a place while hidden. Her page drops
// (she navigates away): "net nog hier", then gone after the grace. A hidden
// tab past the away limit stops counting. With Ik → Privacy off Bas sees
// "heeft Akkoord open", and the hidden state reveals nothing more. At 1440
// and 390. The server runs with a short grace and away limit (runner.mjs).
// usage: node test/e2e/presence.mjs <baseURL> <invite1> <invite2>
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const GRACE = 8000, AWAY = 14000; // the runner's -presence-grace and -presence-away

// Anna's tab can be hidden and shown like a real tab switch.
const INIT = `let H=false;Object.defineProperty(Document.prototype,'hidden',{get:()=>H});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>H?'hidden':'visible'});
window.__hide=v=>{H=v;document.dispatchEvent(new Event('visibilitychange'))};`;
const dot = `const d=[...document.querySelectorAll('#here .hdot')].find(d=>d.dataset.tip.startsWith('Anna'));`;
const anna = p => p.ev(`${dot}return d?{tip:d.dataset.tip,cls:d.className,op:+getComputedStyle(d).opacity}:null`);
const waitAnna = (p, ok, ms = 8000) => p.until(`${dot}const a=d?{tip:d.dataset.tip,cls:d.className,op:+getComputedStyle(d).opacity}:null;return (${ok})(a)&&(a||'gone')`, ms);

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');

  for (const w of [1440, 390]) {
    const at = ` (${w})`;
    await B.size(w, w < 700 ? 844 : 900); await A.size(w, 900);
    await A.go('/planner'); await B.go('/liedjes');

    // Visible: as before, with where.
    check(await waitAnna(B, a => a && a.tip === 'Anna · Planner' && !/away|left/.test(a.cls)), 'visible tab: Bas sees "Anna · Planner"' + at, await anna(B));

    // Hidden: still listed, dimmed, no place; the popover has no Ga erheen.
    await A.ev(`__hide(true)`);
    const away = await waitAnna(B, a => a && a.cls.includes('away'));
    check(away && away.tip === 'Anna · op de achtergrond' && away.op < 1, 'hidden tab: Anna stays, dimmed, "op de achtergrond"' + at, away || await anna(B));
    const box = await B.ev(`${dot}const r=d.getBoundingClientRect(),h=document.getElementById('here').getBoundingClientRect();return {l:r.left,r:r.right,w:r.width,iw:innerWidth,dw:document.documentElement.clientWidth,hl:h.left,hr:h.right,disp:getComputedStyle(d).display}`);
    check(box.w > 0 && box.l >= 0 && box.r <= box.dw + 1, 'hidden tab: the dot is on screen' + at, box);
    await B.ev(`${dot}d.click()`);
    const rows = await B.until(`const m=document.querySelector('.pop.ctx');return m&&[...m.querySelectorAll('[data-ci],.ctxi')].map(r=>r.textContent).join('|')`);
    check(rows && rows.includes('Anna · op de achtergrond') && !rows.includes('Ga erheen'), 'hidden tab: the list says so, without Ga erheen' + at, rows);
    if (SHOTS) await B.shot(`${SHOTS}/presence-away-${w}.png`);
    await B.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(GRACE / 2);
    check((await anna(B))?.cls.includes('away'), 'hidden tab: no "net nog hier" flicker from the switch' + at, await anna(B));

    // Back: bright again, with where.
    await A.ev(`__hide(false)`);
    check(await waitAnna(B, a => a && a.tip === 'Anna · Planner' && !/away|left/.test(a.cls) && a.op === 1), 'tab shown again: "Anna · Planner", not dimmed' + at, await anna(B));

    // Dropped: the page goes away (as a frozen phone's stream would).
    await A.send('Page.navigate', { url: 'about:blank' });
    const left = await waitAnna(B, a => a && a.cls.includes('left'));
    check(left && left.tip === 'Anna · net nog hier' && left.op < 1, 'dropped stream: "Anna · net nog hier", dimmed' + at, left || await anna(B));
    if (SHOTS) await B.shot(`${SHOTS}/presence-left-${w}.png`);
    check(await waitAnna(B, a => !a, GRACE + 6000) === 'gone', 'after the grace: Anna is gone' + at, await anna(B));
    await A.go('/planner');
    check(await waitAnna(B, a => a && !a.cls.includes('left')), 'back: Anna listed again' + at, await anna(B));
  }

  // A forgotten hidden tab: past the away limit it stops counting, and comes back when shown.
  await A.ev(`__hide(true)`);
  check(await waitAnna(B, a => a && a.cls.includes('away')), 'forgotten tab: away at first', await anna(B));
  check(await waitAnna(B, a => !a, AWAY + 6000) === 'gone', 'forgotten tab: gone after the away limit, without "net nog hier"', await anna(B));
  await A.ev(`__hide(false)`);
  check(await waitAnna(B, a => a && a.tip === 'Anna · Planner'), 'forgotten tab shown again: back as "Anna · Planner"', await anna(B));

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
  finish();
} catch (e) {
  finish(e);
}
