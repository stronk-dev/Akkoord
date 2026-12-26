// Browser test: a live redraw keeps what the person is doing (Q32). A bandmate's
// change redraws the part of the page the person is typing in, or the part
// with a section they opened, while they keep typing. The field keeps its
// focus, its text and the caret; the open section stays open. Three pages:
// a set (the add field inside the redrawn set), Band → Bandpagina (the bio in
// the redrawn editor) and Band → Instellingen (Wat er gebeurt open while the
// band name is being typed).
// usage: node test/e2e/redrawkeep.mjs <base> <invite> <second-invite>
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, SECOND] = process.argv.slice(2);
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}`;
const song = (title, key) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\n\n[Couplet]\n${key} ${key}\nla la la\n`;

// Real key presses (keydown, input, keyup), as a person types.
async function press(p, ch) {
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
}
async function typeText(p, text) { for (const ch of text) { await press(p, ch); await sleep(25) } }
// Keep typing (one letter every ~40 ms) until `done()` holds or the time is up; returns what was typed.
async function keepTyping(p, done, ms = 9000) {
  let typed = '';
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await press(p, 'a'); typed += 'a';
    await sleep(40);
    if (typed.length % 5 === 0 && await done()) break;
  }
  // A few letters more after the redraw: they land in the kept field.
  for (let i = 0; i < 3; i++) { await press(p, 'b'); typed += 'b'; await sleep(40) }
  return typed;
}
const state = (p, sel) => p.ev(`const e=document.querySelector(${JSON.stringify(sel)});const a=document.activeElement;return {focused:!!e&&a===e,active:a?.id||a?.tagName,value:e?.value,caret:e?[e.selectionStart,e.selectionEnd]:null,len:e?.value.length,shown:e?e.getClientRects().length:0}`);

try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(INV, 'Sanne');
  await B.join(SECOND, 'Noor');
  const ids = {};
  for (const [t, k] of [['Havenlicht', 'G'], ['Lantaarn', 'D']]) ids[t] = (await A.ev(req('POST', '/api/songs', { body: song(t, k) }))).j.id;
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Kroeg zaterdag', items: [{ song: ids.Havenlicht }] }))).j;
  check(ids.Havenlicht && ids.Lantaarn && set?.id, 'seed: two songs and a set', { ids, set });

  // ---- 1. A set: typing in its add field while a bandmate renames the set ----
  let n = 0;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go('/setlijsten/' + set.id);
    check(await A.until(`return !!document.querySelector('#lMain #lAdd')&&!!document.querySelector('.objmore:not([hidden])')`), `${w} set: the set is drawn`);
    // On a phone the add field shows while arranging (⋯ → Volgorde aanpassen).
    if (!await A.ev(`return document.querySelector('#lAdd').getClientRects().length`)) {
      await A.ev(`document.querySelector('.objmore:not([hidden])').click()`);
      await A.until(`const m=[...document.querySelectorAll('.pop.ctx')].find(x=>x.getClientRects().length);const b=m&&[...m.querySelectorAll('[role=menuitem],[role=menuitemcheckbox]')].find(b=>/Volgorde aanpassen/.test(b.textContent));if(b)b.click();return !!b`);
    }
    check(await A.until(`return !!document.querySelector('#lAdd')?.getClientRects().length`), `${w} set: the add field is on screen`);
    await A.ev(`const f=document.querySelector('#lAdd');f.scrollIntoView({block:'center'});f.focus();window.__old=f`);
    await typeText(A, 'Lant');
    // The bandmate renames the set while Sanne goes on typing: the set redraws live, the field is a new one.
    let renamed = false;
    const typed = await keepTyping(A, async () => {
      if (!renamed) {
        renamed = true;
        const cur = (await B.ev(req('GET', '/api/setlists/' + set.id))).j;
        await B.ev(req('PUT', '/api/setlists/' + set.id, { ...cur, name: 'Kroeg zaterdag ' + (++n) }));
      }
      return A.ev(`return !window.__old.isConnected&&!!document.querySelector('#lAdd')`);
    });
    check(await A.ev(`return !window.__old.isConnected`), `${w} set: the bandmate's rename redrew the set (the field is drawn anew)`);
    const s = await state(A, '#lAdd');
    check(s.focused, `${w} set: the add field keeps the focus through the live redraw`, s);
    check(s.value === 'Lant' + typed, `${w} set: what was typed is still in it, the letters after the redraw too`, { s, want: 'Lant' + typed });
    check(s.caret?.[0] === s.len && s.caret?.[1] === s.len, `${w} set: the caret stays at the end of the text`, s);
    await A.ev(`document.activeElement?.blur()`);
  }

  // ---- 2. Band → Bandpagina: typing the bio while a bandmate's band change redraws the editor ----
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go('/band/bandpagina');
    await A.until(`const b=document.querySelector('#bPageBox [data-bp=edit][data-blk=hero]');if(b&&!document.querySelector('#bBio'))b.click();return !!document.querySelector('#bBio')`);
    check(await A.until(`return !!document.querySelector('#bBio')`), `${w} bandpagina: the bio field is drawn (Bewerken on the top block)`);
    await A.ev(`const f=document.querySelector('#bBio');f.value='';f.scrollIntoView({block:'center'});f.focus();document.querySelector('#bPageBox').firstElementChild.dataset.before='1'`);
    await typeText(A, 'Wij spelen');
    let poked = false;
    const typed = await keepTyping(A, async () => {
      if (!poked) { poked = true; await B.ev(req('PATCH', '/api/band', { kind: 'band' })) }
      return A.ev(`return !document.querySelector('#bPageBox').firstElementChild?.dataset.before`);
    });
    check(await A.ev(`return !document.querySelector('#bPageBox').firstElementChild?.dataset.before`), `${w} bandpagina: the bandmate's change redrew the editor`);
    const s = await state(A, '#bBio');
    check(s.focused, `${w} bandpagina: the bio keeps the focus through the live redraw`, s);
    check(s.value === 'Wij spelen' + typed, `${w} bandpagina: the bio keeps every letter typed`, { s, want: 'Wij spelen' + typed });
    check(s.caret?.[0] === s.len, `${w} bandpagina: the caret stays at the end`, s);
    await A.ev(`const f=document.querySelector('#bBio');f.value='';f.form&&delete f.form.dataset.dirty;f.blur()`);
  }

  // ---- 2b. A scroll the page makes itself between two live redraws is the place to keep ----
  // (a chat that brings its last message into view, a followed leader's scroll; the watch put the old place back)
  {
    await A.size(390, 844);
    await A.go('/band/bandpagina');
    await A.until(`return !!document.querySelector('#bPageBox')?.firstElementChild`);
    const SC = `[document.querySelector('.view.active'),document.scrollingElement].find(e=>e&&e.scrollHeight>e.clientHeight+200)`;
    check(await A.until(`return !!${SC}`), 'scroll: Bandpagina is longer than the phone screen');
    await A.ev(`const s=${SC};s.scrollTop=0;document.querySelector('#bPageBox').firstElementChild.dataset.before='1'`);
    const redrawn = async () => A.until(`return !document.querySelector('#bPageBox').firstElementChild?.dataset.before`, 8000);
    await B.ev(req('PATCH', '/api/band', { kind: 'band' }));
    check(await redrawn(), 'scroll: a bandmate\'s change redraws the editor (the watch starts at the top)');
    // The page scrolls itself (no tap, key or wheel): to its foot.
    const want = await A.ev(`const s=${SC};s.scrollTop=Math.round((s.scrollHeight-s.clientHeight)/2);document.querySelector('#bPageBox').firstElementChild.dataset.before='1';return s.scrollTop`);
    await sleep(300);
    await B.ev(req('PATCH', '/api/band', { kind: 'band' }));
    check(await redrawn(), 'scroll: a second change redraws it again');
    await sleep(400);
    const top = await A.ev(`return ${SC}.scrollTop`);
    check(Math.abs(top - want) <= 40, 'scroll: the place the page scrolled to stays (not back to the top)', { top, want });
  }

  // ---- 3. Band → Instellingen: Wat er gebeurt open while the band name is being typed ----
  // (Wide only: a phone shows one group of Instellingen at a time, and the name and Opheffen are in two.)
  for (const [w, h] of [[1440, 900]]) {
    await A.size(w, h);
    await A.go('/band/instellingen');
    await A.until(`const f=document.getElementById('bNameIn');if(f&&!f.getClientRects().length)document.querySelector('[data-unfold=bandnaam]')?.click();return !!f&&!!f.getClientRects().length`);
    check(await A.until(`return !!document.getElementById('closeWhat')&&!!document.getElementById('bNameIn')?.getClientRects().length`), `${w} instellingen: Wat er gebeurt and the band name (Hernoemen) are drawn`);
    await A.ev(`const d=document.getElementById('closeWhat');d.open=true;d.dataset.before='1';const f=document.getElementById('bNameIn');f.scrollIntoView({block:'center'});f.focus();f.setSelectionRange(f.value.length,f.value.length);window.__name=f.value`);
    // The page's reads after the live event take a moment (a busy phone): Sanne's keys land in between.
    await A.ev(`if(!window.__slowed){window.__slowed=1;const f=window.fetch;window.fetch=async(u,o)=>{if(window.__slow&&!(o?.method&&o.method!=='GET')&&/\\/api\\/(band|members|rust|moves)/.test(String(u)))await new Promise(r=>setTimeout(r,700));return f(u,o)}};window.__slow=1`);
    let poked = false;
    const typed = await keepTyping(A, async () => {
      if (!poked) { poked = true; await B.ev(req('PATCH', '/api/band', { kind: 'band' })) }
      return A.ev(`return !!document.getElementById('closeWhat')&&!document.getElementById('closeWhat').dataset.before`);
    });
    await A.ev(`window.__slow=0`);
    check(await A.ev(`return !document.getElementById('closeWhat').dataset.before`), `${w} instellingen: the bandmate's change redrew Wat er gebeurt`);
    check(await A.ev(`return document.getElementById('closeWhat').open`), `${w} instellingen: Wat er gebeurt stays open while the name is typed`);
    const s = await state(A, '#bNameIn');
    check(s.focused && s.value === ((await A.ev('return window.__name')) + typed).slice(0, 60), `${w} instellingen: the band name keeps focus and every letter`, s);
    await A.ev(`const f=document.getElementById('bNameIn');f.value=window.__name;f.blur()`);
    await sleep(300);
  }
  finish();
} catch (e) { finish(e) }
