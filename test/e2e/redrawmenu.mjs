// Browser test: an open menu survives a live redraw of the page behind it (Q32).
// A bandmate's change elsewhere redraws the list a menu was opened from; the
// trigger button is replaced by an identical one. The person was choosing:
// the menu stays open (a phone sheet and a desktop popover), still against
// its trigger, and a pick from it still acts on the song it was opened for.
// A menu whose song a bandmate deleted closes (nothing left to act on).
// usage: node test/e2e/redrawmenu.mjs <base> <invite> <second-invite>
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, SECOND] = process.argv.slice(2);
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}`;
const song = (title, key) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\nTempo: 110\n\n[Couplet]\n${key} ${key}\nla la la\n`;
const MENU = `const m=[...document.querySelectorAll('.pop.ctx')].find(x=>x.getClientRects().length);`;

try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(INV, 'Sanne');
  await B.join(SECOND, 'Noor');
  const ids = {};
  for (const [t, k] of [['Havenlicht', 'G'], ['Lantaarn', 'D'], ['Zoutwater', 'A']]) ids[t] = (await A.ev(req('POST', '/api/songs', { body: song(t, k) }))).j.id;
  check(ids.Havenlicht && ids.Lantaarn && ids.Zoutwater, 'seed: three songs', ids);
  let n = 0;

  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go('/liedjes');
    const btn = `document.querySelector('[data-song-menu="${ids.Lantaarn}"]')`;
    check(await A.until(`return !!${btn}`), `${w}: Lantaarn's row has its menu button`);
    await A.ev(`const b=${btn};b.scrollIntoView({block:'center'});window.__old=b;b.click()`);
    check(await A.until(`${MENU}return !!m&&/Status/.test(m.textContent)`), `${w}: the row menu opens`);
    const before = await A.ev(`${MENU}const r=m.getBoundingClientRect();return {top:Math.round(r.top),left:Math.round(r.left)}`);

    // A bandmate adds a song: Liedjes redraws its list live, the trigger is a new button. The page's live
    // stream may still be connecting right after it opened: a later change then brings the redraw.
    let redrew = false, title = '';
    for (let k = 0; k < 3 && !redrew; k++) {
      title = 'Nieuwkomer ' + (++n);
      check((await B.ev(req('POST', '/api/songs', { body: song(title, 'E') }))).status < 300, `${w}: a bandmate adds ${title}`);
      redrew = !!await A.until(`return [...document.querySelectorAll('#sList li')].some(li=>li.textContent.includes(${JSON.stringify(title)}))&&!window.__old.isConnected`, 6000);
    }
    check(redrew, `${w}: the list redrew live (the trigger was replaced)`, await A.ev(`return {old:window.__old.isConnected,rows:document.querySelectorAll('#sList li').length}`));
    // A scroll that comes with the redraw (the page grew, the browser keeps the row in place) is not the person's.
    await A.ev(`dispatchEvent(new Event('scroll'));document.dispatchEvent(new Event('scroll',{bubbles:true}))`);
    await sleep(600);
    const after = await A.ev(`${MENU}if(!m)return null;const r=m.getBoundingClientRect();return {top:Math.round(r.top),left:Math.round(r.left),exp:${btn}?.getAttribute('aria-expanded')}`);
    check(after, `${w}: the menu is still open after the live redraw`);
    if (w > 700 && after) {
      const t = await A.ev(`const r=${btn}.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom)}`);
      const box = await A.ev(`${MENU}const r=m.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom)}`);
      check(Math.abs(box.top - t.bottom) <= 12 || Math.abs(box.bottom - t.top) <= 12, `${w}: the popover stays against its trigger`, { box, t, before });
      check(after.exp === 'true', `${w}: the new trigger says its menu is open`, after);
    }
    // The pick still acts on Lantaarn.
    if (after) {
      await A.ev(`${MENU}const b=[...m.querySelectorAll('[role=menuitem],[role=menuitemradio]')].find(x=>/^\\s*Klaar/.test(x.textContent));b?b.click():[...m.querySelectorAll('[role=menuitem]')].find(x=>/Status/.test(x.textContent))?.click()`);
      const st = await A.until(`const l=await (await fetch('/api/songs/${ids.Lantaarn}')).json();return l.status==='klaar'&&l.status`);
      check(st === 'klaar', `${w}: a pick from the surviving menu sets Lantaarn's status`, st);
      await A.ev(req('PATCH', '/api/songs/' + ids.Lantaarn, { status: 'uitzoeken' }));
    }
    await A.ev(`document.querySelector('.pop.ctx')&&document.querySelector('.pop.ctx').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(300);
  }

  // A context menu (right click on the row) stays too: its row is drawn anew.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go('/liedjes');
    await A.until(`return !!document.querySelector('#sList [data-k="b${ids.Havenlicht}"]')`);
    await A.ev(`const b=document.querySelector('#sList [data-k="b${ids.Havenlicht}"]');b.scrollIntoView({block:'center'});window.__row=b;
      const r=b.getBoundingClientRect();b.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10,button:2}))`);
    check(await A.until(`${MENU}return !!m`), `${w}: right click on a row opens its context menu`);
    let redrew = false;
    for (let k = 0; k < 3 && !redrew; k++) {
      const title = 'Nieuwkomer ' + (++n);
      await B.ev(req('POST', '/api/songs', { body: song(title, 'E') }));
      redrew = !!await A.until(`return [...document.querySelectorAll('#sList li')].some(li=>li.textContent.includes(${JSON.stringify(title)}))&&!window.__row.isConnected`, 6000);
    }
    check(redrew, `${w}: context menu: the list redrew live`);
    await A.ev(`dispatchEvent(new Event('scroll'));document.dispatchEvent(new Event('scroll',{bubbles:true}))`);
    await sleep(1500);
    check(await A.ev(`${MENU}return !!m`), `${w}: the context menu is still open after the live redraw`);
    await A.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(300);
  }

  // A set's ⋯ menu taps the page's own controls (Oefenen): after a bandmate's change redrew the page, the
  // pick taps the control as drawn now (before, the old one, gone from the page, did nothing).
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Kroeg zaterdag', items: [{ song: ids.Havenlicht }, { song: ids.Lantaarn }] }))).j;
  check(set?.id, 'set: seeded', set);
  await A.size(390, 844);
  await A.go('/setlijsten/' + set.id);
  check(await A.until(`return !!document.querySelector('#lMain [data-a=train]')&&!!document.querySelector('.objmore:not([hidden])')`), 'set: the page and its ⋯ are drawn');
  await A.ev(`window.__train=document.querySelector('#lMain [data-a=train]');document.querySelector('.objmore:not([hidden])').click()`);
  check(await A.until(`${MENU}return !!m&&[...m.querySelectorAll('[role=menuitem]')].some(b=>/Oefenen/.test(b.textContent))`), 'set: ⋯ offers Oefenen');
  let setRedrew = false;
  for (let k = 0; k < 3 && !setRedrew; k++) {
    const cur = (await B.ev(req('GET', '/api/setlists/' + set.id))).j;
    await B.ev(req('PUT', '/api/setlists/' + set.id, { ...cur, name: 'Kroeg zaterdag ' + (k + 2) }));
    setRedrew = !!await A.until(`return !window.__train.isConnected&&!!document.querySelector('#lMain [data-a=train]')`, 6000);
  }
  check(setRedrew, 'set: a bandmate\'s change redrew the page');
  check(await A.ev(`${MENU}return !!m`), 'set: the ⋯ menu is still open');
  await A.ev(`${MENU}[...m.querySelectorAll('[role=menuitem]')].find(b=>/Oefenen/.test(b.textContent))?.click()`);
  check(await A.until(`return /oefenen/.test(location.pathname)`, 8000), 'set: Oefenen from the surviving menu opens practice', await A.ev('return location.pathname'));

  // The song itself goes: its menu closes once the list no longer has it.
  await A.size(1440, 900);
  await A.go('/liedjes');
  await A.ev(`const b=document.querySelector('[data-song-menu="${ids.Zoutwater}"]');b.scrollIntoView({block:'center'});b.click()`);
  check(await A.until(`${MENU}return !!m`), 'deleted: the row menu opens');
  check((await B.ev(req('DELETE', '/api/songs/' + ids.Zoutwater))).status < 300, 'deleted: a bandmate deletes the song');
  check(await A.until(`return !document.querySelector('[data-song-menu="${ids.Zoutwater}"]')`), 'deleted: the row left the list');
  await A.ev(`dispatchEvent(new Event('scroll'));document.dispatchEvent(new Event('scroll',{bubbles:true}))`);
  check(await A.until(`${MENU}return !m`, 4000), 'deleted: its menu closed');
  finish();
} catch (e) { finish(e) }
