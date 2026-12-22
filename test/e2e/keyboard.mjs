// Browser test: Tab reaches every control of a page (O23). A reporter on
// /melden and an organiser on /avond fill in a whole form with the keyboard
// alone, signed out; a member does the same on /avond and on a set's page.
// The walk (keywalk.mjs) expects every shown, enabled control with a
// tabIndex of 0 or more, a radio group as one stop, and treats the parts of
// a date or time field as stops inside that field. A control Tab never
// reaches is named in the FAIL line. On /melden the arrow keys move inside a
// radio group, the way a keyboard user picks a category. When a bandmate's
// save redraws the list of sets, focus stays on the set it was on.
// usage: node test/e2e/keyboard.mjs <base> <invite (new band)> <direct invite to it>
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { tabWalk } from './keywalk.mjs';

const [BASE, INV, MATE] = process.argv.slice(2);

async function plain(p, path) {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  await p.until(`return document.readyState === 'complete'`);
}

async function walk(p, name, opts = {}) {
  const w = await tabWalk(p, opts);
  check(w.expected >= (opts.min ?? 3), `${name}: the walk finds the page's controls (${w.expected} stops expected)`, w);
  check(w.missed.length === 0, `${name}: Tab reaches all ${w.expected} stops (${w.stops} in all, ${w.inner} inside fields, ${w.end})`, { missed: w.missed, order: w.order });
  check(w.untabbable.length === 0, `${name}: no control is taken out of the Tab order outside a widget with arrow keys`, w.untabbable);
  check(w.end === 'wrapped', `${name}: focus comes back to the start after the last control, no trap`, { end: w.end, order: w.order.slice(-6) });
  if (opts.inner) check(w.inner > 0, `${name}: the date and time fields are passed through part by part`, { inner: w.inner });
  return w;
}

try {
  const V = await newPage(BASE);
  await V.size(1440, 900);

  // /melden: a server page without the app, signed out.
  await plain(V, '/melden');
  await V.until(`return !!document.getElementById('noticeSend')`);
  await walk(V, '/melden signed out', { scope: 'body', min: 8 });
  // A category is picked with the arrow keys inside its radio group.
  const picked = await V.ev(`const r=document.querySelector('input[name=category]');r.focus();return r.value`);
  await V.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  await V.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  const moved = await V.ev(`const r=document.querySelector('input[name=category]:checked');return r&&r===document.activeElement?r.value:''`);
  check(moved && moved !== picked, '/melden: the arrow keys move to the next category and pick it', { picked, moved });

  // /avond: the organiser's request form, signed out, at 1440 and 390.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await V.size(w, h);
    await V.go('/avond');
    await V.until(`return !!document.getElementById('avSend')`, 10000);
    await walk(V, `/avond signed out at ${w}`, { min: 20, inner: true });
  }

  // A member: /avond and a set's page (its date field first).
  const M = await newPage(BASE);
  await M.size(1440, 900);
  await M.join(INV, 'Ilse');
  await M.go('/avond');
  await M.until(`return !!document.getElementById('avSend')`, 10000);
  await walk(M, '/avond signed in', { min: 20, inner: true });
  const songs = [];
  for (const t of ['Toets een', 'Toets twee']) songs.push((await M.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:${JSON.stringify(`Title: ${t}\n\n[Couplet]\nC G\nla la la\n`)}})});return (await r.json()).id`)));
  const mkSet = (name, date) => M.ev(`const r=await fetch('/api/setlists',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:${JSON.stringify(name)},date:${JSON.stringify(date)},place:'De Kade',items:${JSON.stringify(songs.map(song => ({ song })))}})});return (await r.json()).id`);
  const set = await mkSet('Toetsset', '2027-02-06');
  const other = await mkSet('Tweede set', '2027-03-13');
  await M.go('/setlijsten/' + set);
  await M.until(`return !!document.querySelector('.view.active #lDate')`, 10000);
  await walk(M, 'Setlijst', { min: 8, inner: true });

  // A bandmate saves the other set while Ilse's keyboard focus is on it in the
  // list: the list redraws, and focus stays on that set instead of falling
  // back to the top of the page.
  const B = await newPage(BASE);
  await B.size(1440, 900);
  await B.join(MATE, 'Bram');
  await M.go('/setlijsten/' + set);
  await M.until(`return !!document.querySelector('#lList [data-id="${other}"]')`, 10000);
  await M.ev(`document.activeElement?.blur();window.scrollTo(0,0)`);
  let onIt = false;
  for (let i = 0; i < 120 && !onIt; i++) {
    await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    onIt = await M.ev(`return document.activeElement?.matches('#lList [data-id="${other}"]')`);
  }
  check(onIt, 'Setlijst: Tab reaches the other set in the list');
  const saved = await B.ev(`const g=await (await fetch('/api/setlists/${other}')).json();
    const r=await fetch('/api/setlists/${other}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({...g,name:'Tweede set, nieuw'})});return r.status`);
  check(saved === 200, 'Setlijst: the bandmate renames the other set', saved);
  const redrawn = await M.until(`return /Tweede set, nieuw/.test(document.getElementById('lList').textContent)`, 10000);
  check(redrawn, 'Setlijst: the list shows the new name without a reload');
  const kept = await M.ev(`const e=document.activeElement;return e&&e!==document.body?(e.closest('#lList')?'list:'+e.dataset.id:(e.id||e.tagName)):'body'`);
  check(kept === 'list:' + other, 'Setlijst: keyboard focus stays on that set after the list redraws', kept);
  finish();
} catch (e) {
  finish(e);
}
