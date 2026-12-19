// Browser test of Tab invoegen (AANVULLEN.md §7.4, A10, P42): the fifth tool
// of Gereedschap. Pick it, tap a riff's chord row (in the text or on the
// sheet): P32's tab editor opens on a staff with one measure per bar and the
// chords above their measure; Klaar puts the strings under the row as one
// undoable edit, saved as a revision, the chord row untouched. The options
// line offers Leeg, Uit de grepen (the band's grip of each chord as a column)
// and Plakken (a staff copied from elsewhere). A tap on an existing staff opens
// it to edit; Maatstrepen hier on a staff that does not divide evenly hands
// it to the tab editor. At 390 the tool sits in the dock at the bottom.
// Fictional songs only.
// usage: node test/e2e/aanvullentab.mjs <baseURL> <invite>
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);

const SONG = ['Title: Riff', 'Artist: De Testband', 'Tempo: 100', 'Time: 4/4', 'Key: E', '',
  '[Intro]', '| E5 | G5 A5 | E5 | D5 C5 |', '',
  '[Couplet]', 'Em               C', 'De lantaarn knippert in de straat', '',
  '[Brug]', 'Am C', '',
  '[Solo]', '',
  '[Outro]', 'e|-----3-----5-----7-----8-----|', 'B|-------------------------------|', 'G|-------------------------------|',
  'D|-------------------------------|', 'A|-------------------------------|', 'E|-------------------------------|', ''].join('\n');
const PASTE = ['  E5      G5', 'e|-------|-------|', 'B|-------|-------|', 'G|-------|-------|', 'D|-2-----|-5-----|', 'A|-2-----|-5-----|', 'E|-0-----|-3-----|'].join('\n');

const p = await page(base);
const shots = process.env.E2E_SHOTS;
const shot = async n => { if (shots) await p.shot(shots + '/aanvullentab-' + n + '.png') };
const api = (method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const make = async body => (await api('POST', '/api/songs', { body })).j.id;
const doc = async id => (await api('GET', `/api/songs/${id}`)).j;
const revs = async id => (await api('GET', `/api/songs/${id}/revisions`)).j;
const src = () => p.ev(`return document.getElementById('src').value`);
const rowOf = async start => (await src()).split('\n').findIndex(l => l.startsWith(start));
const toolOn = () => p.ev(`return document.querySelector('#toolPal [aria-pressed=true]')?.dataset.tool ?? null`);
const tapRow = row => p.ev(`const ta=document.getElementById('src'),cs=getComputedStyle(ta),lh=parseFloat(cs.lineHeight);ta.scrollTop=Math.max(0,${row}*lh-40);
  const r=ta.getBoundingClientRect(),y=r.top+parseFloat(cs.paddingTop)+(${row}+.5)*lh-ta.scrollTop,x=r.left+parseFloat(cs.paddingLeft)+12;
  ta.focus();const at=ta.value.split('\\n').slice(0,${row}).join('\\n').length+1;ta.setSelectionRange(at,at);ta.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:x,clientY:y}))`);
const cell = (m, s, i) => `#tabEdit .tgx[data-m="${m}"][data-s="${s}"][data-i="${i}"]`;
const pad = k => p.click(`#tabEdit .tgpad [data-k="${k}"]`);
const editorOpen = () => p.until(`return document.querySelector('#tabEdit[open] h2')?.textContent || ''`, 4000);
const editorGone = () => p.until(`return !document.getElementById('tabEdit')`, 3000);
const msg = () => p.ev(`return document.getElementById('toolMsg')?.textContent || ''`);

async function openSong(id) {
  await p.go('/liedjes/' + id);
  await p.until(`return !!document.getElementById('src') && document.querySelectorAll('#pages .ak-c').length>0`, 8000);
}
async function bewerken() {
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  await p.ev(`document.querySelector('.ptabs [data-tab=text]')?.click()`);
  return p.until(`return document.getElementById('toolPal')?.offsetWidth>0`, 4000);
}
const saved = (id, test) => p.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return (${test})(b)&&b`, 8000);

try {
  await p.join(invite, 'Sanne');
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(250);
    const S = SONG.replace('Title: Riff', `Title: Riff ${w}`);
    const id = await make(S);
    await openSong(id);
    check(await bewerken(), 'Bewerken shows the tool palette at ' + w);

    // ---- the fifth tool ----
    const t = await p.ev(`const b=document.querySelector('#toolPal [data-tool=tab]');return b&&{label:b.getAttribute('aria-label'),tip:b.dataset.tip,icon:!!b.querySelector('svg'),hit:Math.min(b.offsetWidth,b.offsetHeight),docked:!!b.closest('#toolDock'),n:document.querySelectorAll('#toolPal [data-tool]').length}`);
    check(t && t.label === 'Tab invoegen (B)' && t.icon && t.tip.startsWith('Tab invoegen:') && t.n === 5, 'Tab invoegen is the fifth tool, with an icon, a tooltip and key B', t);
    if (w === 390) check(t.docked && t.hit >= 40, 'on a phone it sits in the dock, thumb-sized', t);
    await p.click('#toolPal [data-tool=tab]');
    const opt = await p.ev(`return {on:document.querySelector('#toolPal [data-tool=tab]').getAttribute('aria-pressed'),starts:[...document.querySelectorAll('#toolOpt [data-tab-start]')].map(b=>b.textContent+':'+b.getAttribute('aria-pressed')).join(),hint:document.querySelector('#toolOpt .tohint')?.textContent}`);
    check(opt.on === 'true' && opt.starts === 'Leeg:true,Uit de grepen:false,Plakken:false' && opt.hint.includes('akkoordregel'), 'the options line: Leeg (default), Uit de grepen, Plakken', opt);
    await shot('options-' + w);
    const n0 = (await revs(id)).length;

    // ---- J7: Leeg on the intro's chord row ----
    const intro = await rowOf('| E5');
    if (w === 1440) await p.ev(`[...document.querySelectorAll('#pages .ak-b > div[data-r],#pages .ak-b > div[data-ln]')].find(d=>(d.dataset.r??d.dataset.ln)==='${intro}').click()`);
    else await tapRow(intro);
    let title = await editorOpen();
    check(title === 'Tab invoegen · Intro', `a tap on the intro's chord row ${w === 1440 ? 'on the sheet' : 'in the text'} opens the tab editor for the Intro`, title);
    const g = await p.ev(`return {m:document.querySelectorAll('#tabEdit .tgm').length,chords:[...document.querySelectorAll('#tabEdit [data-chord]')].map(i=>i.value),names:[...document.querySelectorAll('#tabEdit .tgm[data-m="0"] .tgn')].map(n=>n.textContent).join('')}`);
    check(g.m === 4 && g.chords.join('|') === 'E5|G5 A5|E5|D5 C5' && g.names === 'eBGDAE', 'one measure per bar, the chords above their measure, the song\'s strings', g);
    await shot('editor-' + w);
    await p.click(cell(1, 4, 0)); await pad('5');
    await p.click('#tabEdit [data-a=ok]');
    await editorGone();
    let v = (await src()).split('\n');
    check(v[intro] === '| E5 | G5 A5 | E5 | D5 C5 |' && /^e\|/.test(v[intro + 1]) && /^E\|/.test(v[intro + 6]) && v[intro + 7] === '' && v.filter(l => /^A\|/.test(l)).some(l => /\|-5-+\|/.test(l)),
      'Klaar puts the strings under the chord row, the row untouched, the typed note in measure 2', v.slice(intro, intro + 8));
    check((v[intro + 1].match(/\|/g) || []).length === 5, 'four measures in the staff', v[intro + 1]);
    let b = await saved(id, `b=>b.split('\\n').filter(l=>/^[eBGDAE]\\|/.test(l)).length===12`);
    check(!!b && b.split('\n').filter(l => /^[eBGDAE]\|/.test(l)).length === 12, 'saved for the band', b);
    check((await revs(id)).length > n0, 'as a revision');
    check((await toolOn()) === 'tab', 'the tool stays active');

    // ---- a second tap on the same row opens that staff instead of a second one ----
    await tapRow(intro);
    title = await editorOpen();
    check(title === 'Tab bewerken', 'a tap on a chord row with a staff under it opens that staff', title);
    await p.click('#tabEdit [data-a=cancel]');
    await editorGone();

    if (w === 1440) {
      // ---- Uit de grepen on the Brug: the grip of each chord as a column ----
      await p.click('#toolOpt [data-tab-start=grips]');
      await tapRow(await rowOf('Am C'));
      title = await editorOpen();
      check(title === 'Tab invoegen · Brug', 'Uit de grepen opens the editor for the Brug', title);
      const col = await p.ev(`return [0,1,2,3,4,5].map(s=>document.querySelector('#tabEdit .tgx[data-m="0"][data-s="'+s+'"][data-i="0"]')?.textContent||'').join(',')`);
      check(col === '0,1,2,2,0,x', 'the Am grip stands as a column where the chord starts (x02210, top string first)', col);
      await p.click('#tabEdit [data-a=ok]');
      await editorGone();
      b = await saved(id, `b=>b.split('\\n').filter(l=>/^[eBGDAE]\\|/.test(l)).length===18`);
      check(!!b && b.includes('Am C\ne|-0'), 'the grip staff is saved under the Brug row', b);

      // ---- Plakken under a section header without a chord row ----
      await p.click('#toolOpt [data-tab-start=paste]');
      check(await p.ev(`return document.activeElement?.id==='toolPaste'`), 'Plakken shows a box for the staff, focused');
      await tapRow(await rowOf('[Solo]'));
      check(await p.until(`return document.getElementById('toolMsg')?.textContent.includes('Plak eerst')`, 2000), 'an empty box says to paste first', await msg());
      await p.ev(`const t=document.getElementById('toolPaste');t.value='Een regel zonder tab';t.dispatchEvent(new Event('input',{bubbles:true}))`);
      await tapRow(await rowOf('[Solo]'));
      check(await p.until(`return document.getElementById('toolMsg')?.textContent.includes('Hierin staat geen tab')`, 2000), 'text without a staff is refused', await msg());
      await p.ev(`const t=document.getElementById('toolPaste');t.value=${JSON.stringify(PASTE)};t.dispatchEvent(new Event('input',{bubbles:true}))`);
      await tapRow(await rowOf('[Solo]'));
      title = await editorOpen();
      check(title === 'Tab invoegen · Solo', 'a pasted staff opens in the editor for the Solo', title);
      check(await p.ev(`const low=[...document.querySelectorAll('#tabEdit .tgx[data-m="0"][data-s="5"]')].map(c=>c.textContent).join('');return document.querySelectorAll('#tabEdit .tgm').length===2 && low==='0'`), 'read as written: two measures, its notes');
      await p.click('#tabEdit [data-a=ok]');
      await editorGone();
      v = (await src()).split('\n');
      const solo = v.indexOf('[Solo]');
      check(/E5\s+G5/.test(v[solo + 1]) && /^e\|/.test(v[solo + 2]) && /^E\|-+0/.test(v[solo + 7]), 'under a header without chords the pasted staff keeps its chord line', v.slice(solo, solo + 8));

      // ---- Maatstrepen hier on a staff that does not divide evenly → the tab editor ----
      await p.click('#toolPal [data-tool=bars]');
      await tapRow(await rowOf('B|-------------------------------|'));
      title = await editorOpen();
      check(title === 'Tab bewerken' && (await msg()).includes('tab-editor'), 'Maatstrepen hier on an uneven staff says so and opens the tab editor', { title, msg: await msg() });
      await p.click('#tabEdit [data-a=cancel]');
      await editorGone();

      // ---- inside an open proposal Tab invoegen waits ----
      await p.click('#toolPal [data-tool=tab]');
      await p.click('#toolOpt [data-tab-start=empty]');
      await p.click('#edFill');
      await p.until(`return !!document.getElementById('fillPane')`, 4000);
      await p.ev(`[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith('Couplet'))?.click()`);
      check(await p.until(`return document.getElementById('toolMsg')?.textContent.startsWith('Tab invoegen kan weer na')`, 2000) && !(await p.ev(`return !!document.getElementById('tabEdit')`)), 'inside a proposal the tool says it waits', await msg());
      await p.click('#tryBack');
      await p.until(`return !document.getElementById('fillPane')`, 4000);
    }
    check(await p.ev(`return document.scrollingElement.scrollWidth<=innerWidth+1`), 'no sideways scroll at ' + w);
    await p.click('#toolOpt [data-tool-off]');
    check((await toolOn()) === null, 'Klaar puts the tool away at ' + w);
  }
  finish();
} catch (e) { finish(e) }
