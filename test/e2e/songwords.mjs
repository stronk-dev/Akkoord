// W45: the leader's words (W41) on the song page, the editor and the take
// sources. Kanttekening is the band's text, Mijn notitie the note only I see
// (the margin "+", the bar, the line menu, Mijn notities), Kopnotitie the
// remark after a section header, Geschiedenis the revision panel, Partijen the
// separated parts of a recording (song tracks go by their kind), and a ">" line
// is an Aanwijzing. 1440 and 390, light and dark.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
const shot = async (p, name) => { if (shots) await p.shot(shots + '/songwords-' + name + '.png') };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const theme = async (p, dark) => { await p.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`); await sleep(250) };
const song = `Title: Woordenlijst
Key: Am

[Couplet 1] rustig
>> Fuzz aan
Am        F
Regen op het dak
C         G
valt zacht op straat

[Refrein]
F         G
Laat maar komen
Am        F
alles wat er komt
`;
const lyric = text => `[...document.querySelectorAll('#pages .ak-ly')].find(x=>x.textContent.includes(${JSON.stringify(text)}))`;
const header = name => `[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith(${JSON.stringify(name)}))`;
const esc = p => p.ev("(document.activeElement||document).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
const plusOn = (p, el) => p.until(`const e=${el};const r=e.getBoundingClientRect();e.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:r.left+8,clientY:r.top+4}));
  const b=document.getElementById('kantPlus');return b&&!b.hidden&&b.textContent.trim()`, 3000);
const pressPlus = p => p.ev(`const b=document.getElementById('kantPlus'),r=b.getBoundingClientRect(),o={bubbles:true,pointerType:'mouse',pointerId:1,clientX:r.left+5,clientY:r.top+5};
  b.dispatchEvent(new PointerEvent('pointerdown',o));b.dispatchEvent(new PointerEvent('pointerup',o));b.dispatchEvent(new MouseEvent('click',o))`);
const lineMenu = p => p.until(`const l=${lyric('Laat maar komen')};if(!document.querySelector('.ctx')){const r=l.getBoundingClientRect();l.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+5,clientY:r.top+5}))}
  const c=document.querySelector('.ctx');return c&&[...c.querySelectorAll('button .mi-l')].map(b=>b.firstChild.textContent.trim())`, 3000);
const menuPick = (p, label) => p.until(`const m=document.querySelector('.pop[role=menu]');if(!m)return;const b=[...m.querySelectorAll('[role=menuitem]')].find(x=>x.querySelector('.mi-l')?.firstChild.textContent.trim()===${JSON.stringify(label)});if(b){b.click();return true}`, 3000);

try {
  const p = await page(base);
  await p.join(invite, 'Noor');
  const id = (await call(p, 'POST', '/api/songs', { body: song })).j.id;
  check(!!id, 'the song is in the band', id);

  for (const w of [1440, 390]) {
    await p.size(w, w === 390 ? 844 : 900);
    await p.ev(`localStorage.removeItem('akkoord.songs.view')`);
    await p.go('/liedjes/' + id);
    await p.until("return !!document.querySelector('#pages .ak-sh[data-hr]')", 8000);

    // The margin "+" starts a note for me alone where one can be kept (P61 B), and says so.
    if (w === 1440) {
      const plus = await plusOn(p, lyric('valt zacht op straat'));
      check(plus === 'Mijn notitie', `${w}: the margin "+" says Mijn notitie`, plus);
      await pressPlus(p);
    } else {
      // The phone: the line menu is the way in.
      const items = await lineMenu(p);
      check(items && items.indexOf('Mijn notitie') === items.indexOf('Kanttekening') + 1, `${w}: the line menu offers Kanttekening and Mijn notitie`, items);
      for (const dark of [false, true]) { await theme(p, dark); await shot(p, `menu-${w}-${dark ? 'dark' : 'light'}`) }
      await p.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.querySelector('.mi-l')?.firstChild.textContent.trim()==='Mijn notitie')?.click()`);
    }
    const what = await p.until(`const b=document.getElementById('kantBar');return b&&!b.hidden&&b.querySelector('[data-kb-what]')?.textContent`, 3000);
    check(/^Mijn notitie bij /.test(what ?? ''), `${w}: the bar names a note for me alone Mijn notitie`, what);
    check(await p.ev("return document.getElementById('kantBar').textContent.includes('Alleen jij ziet hem, op je eigen apparaten')"), `${w}: and says only I see it, not that it is for the band`);
    for (const dark of [false, true]) { await theme(p, dark); await shot(p, `own-bar-${w}-${dark ? 'dark' : 'light'}`) }
    await p.ev("document.querySelector('#kantBar [data-aud=band]')?.click()");
    check(await p.until("const b=document.getElementById('kantBar');return b.querySelector('[data-kb-what]')?.textContent.startsWith('Kanttekening')&&b.textContent.includes('alleen voor de band')", 2000), `${w}: for the band it says Kanttekening, for the band only`);
    await p.ev("document.querySelector('#kantBar [data-aud=me]')?.click()");
    await p.ev(`const i=document.querySelector('#kantBar input');i.value='adem hier';i.form.requestSubmit(i.form.querySelector('.pri'))`);
    await p.until(`const r=await fetch('/api/margin/${id}');return r.ok&&(await r.json()).some(n=>n.text==='adem hier')`, 6000);
    await p.until("return document.getElementById('kantBar').hidden", 3000);

    // The line menu at a desk: both readers side by side.
    if (w === 1440) {
      const items = await lineMenu(p);
      check(items && items.indexOf('Mijn notitie') === items.indexOf('Kanttekening') + 1, `${w}: the line menu offers Kanttekening and Mijn notitie`, items);
      for (const dark of [false, true]) { await theme(p, dark); await shot(p, `menu-${w}-${dark ? 'dark' : 'light'}`) }
      await esc(p); check(await p.until("return !document.querySelector('.ctx')", 2000), `${w}: Escape closes the line menu`);
    }

    // The section header in Bewerken: Naam en kopnotitie (1440, as kant.mjs).
    if (w === 1440) {
      await p.click('#pEdit');
      await p.until(`return document.getElementById('vSongs').dataset.edit==='1'&&!!${header('Couplet 1')}`, 5000);
      await p.ev(`${header('Couplet 1')}.click()`);
      check(await p.until("const b=document.querySelector('#secBar [data-sb=name]');if(b){b.click();return true}", 3000), `${w}: the section panel offers its name`);
      const form = await p.until("const f=document.querySelector('#secBar [data-sb-form]');return f&&[...f.querySelectorAll('label')].map(l=>l.firstChild.textContent.trim())", 3000);
      check(form && form.includes('Kopnotitie'), `${w}: the header's remark is the Kopnotitie`, form);
      for (const dark of [false, true]) { await theme(p, dark); await shot(p, `kopnotitie-${w}-${dark ? 'dark' : 'light'}`) }
      await p.ev("document.querySelector('#secBar [data-sb=cancel]')?.click()");
      await esc(p); await sleep(200);
      await p.click('#pEdit');
      await p.until("return document.getElementById('vSongs').dataset.edit!=='1'", 5000);
    }

    // ⋯ → Mijn notities.
    await p.click('.view.active .objhead .objmore');
    check(await menuPick(p, 'Mijn notities'), `${w}: ⋯ lists Mijn notities`);
    const mine = await p.until("const t=document.getElementById('inspT');return !document.getElementById('insp').hidden&&t.textContent===\'Mijn notities\'&&document.getElementById('inspB').textContent", 4000);
    check(mine && mine.includes('adem hier') && mine.includes('Mijn notities tonen op dit scherm'), `${w}: Mijn notities lists the note`, mine);
    for (const dark of [false, true]) { await theme(p, dark); await shot(p, `mynotes-${w}-${dark ? 'dark' : 'light'}`) }

    // ⋯ → Versies en geschiedenis → Geschiedenis: the revision panel is titled Geschiedenis.
    await p.ev("document.getElementById('inspX')?.click()");
    await p.click('.view.active .objhead .objmore');
    check(await menuPick(p, 'Versies en geschiedenis…'), `${w}: ⋯ lists Versies en geschiedenis`);
    await p.until("return document.getElementById('inspT').textContent==='Versies en geschiedenis'&&document.querySelector('#inspB [data-va=history]')", 4000);
    await p.ev("document.querySelector('#inspB [data-va=history]').click()");
    check(await p.until("return document.getElementById('inspT').textContent==='Geschiedenis'&&document.querySelectorAll('#inspB [data-r]').length>0", 4000), `${w}: the revision panel is titled Geschiedenis`, await p.ev("return document.getElementById('inspT').textContent"));
    for (const dark of [false, true]) { await theme(p, dark); await shot(p, `history-${w}-${dark ? 'dark' : 'light'}`) }
    await p.ev("document.getElementById('inspX')?.click()");

    // Bronnen: song tracks by their kind, the parts as Partijen.
    await p.ev("document.getElementById('sRecBtn')?.click()");
    const tracks = await p.until("const s=document.querySelector('#sRecs .sporen');return s&&{head:s.querySelector('.srh-n')?.textContent.trim(),label:s.getAttribute('aria-label'),add:[...s.querySelectorAll('[data-tadd]')].map(b=>b.textContent.trim())}", 8000);
    check(tracks?.head === 'Origineel, instrumentaal, karaoke en partijen' && tracks.label === tracks.head && tracks.add.includes('Partijen toevoegen'), `${w}: Bronnen names the song tracks by kind and adds Partijen`, tracks);
    await p.ev("document.querySelector('#sRecs .sporen')?.scrollIntoView({block:'center'})");
    for (const dark of [false, true]) { await theme(p, dark); await shot(p, `bronnen-${w}-${dark ? 'dark' : 'light'}`) }
    await theme(p, false);
  }

  // The editor at a desk: the ">" line is an Aanwijzing.
  await p.size(1440, 900);
  // My part on the bar (Partijen · Bas) fills the narrow pane, as for a bass player (M78).
  const me = (await call(p, 'GET', '/api/me')).j;
  const lineup = (await call(p, 'GET', '/api/songroles/' + id)).j;
  await call(p, 'PUT', '/api/songroles/' + id, { key: '', base: lineup.base, part: { label: 'Bas', instrument: 'bas', cue: '', players: [{ id: me.id }], state: 'assigned' } });
  await p.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({sheet:'paper',edit:true,prev:true,list:true,strip:true}))`);
  await p.go('/liedjes/' + id);
  const note = await p.until("const b=document.getElementById('edNote');return b&&b.offsetWidth&&b.textContent.trim()", 8000);
  // Like + Sectie and + Tab it carries the plus, and its caret marks the menu (affordance, M78).
  check(note === '+ Aanwijzing ▾', 'the editor adds an Aanwijzing above the line', note);
  const barAt = () => p.ev(`const b=document.getElementById('edTools'),v=[...b.children].filter(n=>n.offsetWidth);
    return {pane:b.clientWidth,ids:v.map(n=>n.id).join(' '),adds:['edAdd','edTab','edNote'].map(id=>document.getElementById(id).innerText.trim()).join('|'),follow:b.dataset.follow||'',
      cut:v.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.id+':'+(n.scrollWidth-n.clientWidth)).join(' '),
      fit:b.scrollWidth<=b.clientWidth+1&&v.every(n=>n.getBoundingClientRect().bottom<=b.getBoundingClientRect().bottom+1&&n.scrollWidth<=n.clientWidth+1)}`);
  const adds = /^\+ [^|]+ ▾\|\+ [^|]+\|\+ [^|]+ ▾$/;
  // A narrow pane beside the list and the preview: the three add controls in one row, Volgen in Gereedschap (M78).
  await p.until("return document.getElementById('edParts').textContent.includes('Bas')", 8000);
  await sleep(300);
  const narrow = await barAt();
  check(narrow.fit && adds.test(narrow.adds) && !narrow.ids.includes('edFollow') && narrow.follow === 'menu', 'a narrow editor keeps + Sectie ▾, + Tab and + Aanwijzing ▾ in one row and moves Volgen to Gereedschap', narrow);
  for (const dark of [false, true]) { await theme(p, dark); await shot(p, `editor-1440-${dark ? 'dark' : 'light'}`) }
  await theme(p, false);
  await p.click('#toolPal');
  const inMenu = await p.until(`const b=[...document.querySelectorAll('.ctx [role=menuitem]')].find(e=>e.offsetWidth&&e.querySelector('.mi-l')?.firstChild?.textContent==='Akkoorden meeschuiven met tekst');
    if(b)b.scrollIntoView({block:'nearest'});return b&&b.querySelector('.mi-b')?.textContent`, 3000);
  check(inMenu === 'Aan' || inMenu === 'Uit', 'Gereedschap shows Volgen with its state on a narrow editor', inMenu);
  const firstItem = await p.ev(`return [...document.querySelectorAll('.ctx [role=menuitem]')].find(e=>e.offsetWidth)?.querySelector('.mi-l')?.firstChild?.textContent`);
  check(firstItem === 'Akkoorden meeschuiven met tekst', 'Volgen is the first item of Gereedschap, never below the fold', firstItem);
  for (const dark of [false, true]) { await theme(p, dark); await shot(p, `editor-1440-tools-${dark ? 'dark' : 'light'}`) }
  await theme(p, false);
  await esc(p);
  await sleep(200);
  // A wide pane (no preview beside it): Volgen stays on the bar, in the same row.
  await p.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({sheet:'paper',edit:true,prev:false,list:true,strip:true}))`);
  await p.go('/liedjes/' + id);
  await p.until("const b=document.getElementById('edNote');return b&&b.offsetWidth", 8000);
  await sleep(300);
  const wide = await barAt();
  check(wide.fit && adds.test(wide.adds) && wide.ids.includes('edFollow') && wide.follow === '', 'a wide editor keeps Volgen on the bar beside the three add controls', wide);
  for (const dark of [false, true]) { await theme(p, dark); await shot(p, `editor-1440-wide-${dark ? 'dark' : 'light'}`) }
  await theme(p, false);
  await p.ev(`localStorage.removeItem('akkoord.songs.view')`);
  finish();
} catch (e) { finish(e) }
