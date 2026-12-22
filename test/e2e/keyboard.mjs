// Browser test: Tab reaches every control of a page (O23). A reporter on
// /melden and an organiser on /avond fill in a whole form with the keyboard
// alone, signed out; a member does the same on /avond and on a set's page.
// The walk (keywalk.mjs) expects every shown, enabled control with a
// tabIndex of 0 or more, a radio group as one stop, and treats the parts of
// a date or time field as stops inside that field. A control Tab never
// reaches is named in the FAIL line. On /melden the arrow keys move inside a
// radio group, the way a keyboard user picks a category.
// usage: node test/e2e/keyboard.mjs <base> <invite (new band)>
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { tabWalk } from './keywalk.mjs';

const [BASE, INV] = process.argv.slice(2);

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
  const set = await M.ev(`const r=await fetch('/api/setlists',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Toetsset',date:'2027-02-06',place:'De Kade',items:${JSON.stringify(songs.map(song => ({ song })))}})});return (await r.json()).id`);
  await M.go('/setlijsten/' + set);
  await M.until(`return !!document.querySelector('.view.active #lDate')`, 10000);
  await walk(M, 'Setlijst', { min: 8, inner: true });
  finish();
} catch (e) {
  finish(e);
}
