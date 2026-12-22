import { editorTool, newTab, partChoice, tapEditorLine } from './editor-ui.mjs';
// From a chord row to a staff in one undoable edit. The same card
// fills the band's grips, reads pasted systems and receives uneven
// staves from the bar tool. Fictional songs only.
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
const toolOn = () => p.ev(`return document.getElementById('toolPal')?.dataset.tool ?? null`);
const cell = (m, s, i) => `#tabEdit .tgx[data-m="${m}"][data-s="${s}"][data-i="${i}"]`;
const openAt = async (needle,key=false) => {
  await p.ev(`const ta=document.getElementById('src'), i=ta.value.indexOf(${JSON.stringify(needle)});
    if(i<0)throw Error('missing target');ta.focus();ta.setSelectionRange(i,i);ta.blur()`);
  if (key) await p.ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'b',bubbles:true}))`);
  else await newTab(p);
  return editorOpen();
};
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

    const intro = await rowOf('| E5'), n0=(await revs(id)).length;
    await p.click('#edAdd');
    check(await p.until(`const entries=[...document.querySelectorAll('.ctx [role=menuitem]')].filter(e=>e.offsetWidth&&e.querySelector('.mi-l')?.firstChild.textContent==='Tab');
      const direct=edTab.offsetWidth>0;
      return (direct?entries.length===0 && edTab.getAttribute('aria-keyshortcuts')==='B':entries.length===1 && entries[0].querySelector('kbd')?.textContent==='B') &&
        !document.querySelector('#toolPal [data-tool=tab]')`),'a single Tab action with its shortcut');
    await p.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    check(await p.until("return !document.querySelector('.ctx') && document.activeElement.id==='edAdd'"),'Escape returns focus to Invoegen');
    let title=await openAt('| E5',w===1440);
    check(title==='Tab invoegen','B at a desk or the toolbar button opens the card',title);
    check(await p.ev(`const d=document.getElementById('tabEdit');return d.querySelectorAll('.tgm').length===4&&
      d.querySelector('.tgpreview').textContent.includes('| E5 | G5 A5 | E5 | D5 C5 |')&&
      [...d.querySelectorAll('.tgm[data-m="0"] .tgn')].map(e=>e.textContent).join('')==='eBGDAE'`),'one measure per bar, original chords in the preview and the song strings');
    await shot('editor-' + w);
    await p.click(cell(1, 4, 0)); await pad('5');
    await p.click('#tabEdit [data-a=ok]');
    await editorGone();
    let v = (await src()).split('\n');
    check(v[intro] === '| E5 | G5 A5 | E5 | D5 C5 |' && v[intro+1]==='Gitaar:' && /^e\|/.test(v[intro + 2]) && /^E\|/.test(v[intro + 7]) && v[intro + 8] === '' && v.filter(l => /^A\|/.test(l)).some(l => /\|-5-+\|/.test(l)),
      'Klaar puts the strings under the chord row, the row untouched, the typed note in measure 2', v.slice(intro, intro + 8));
    check((v[intro + 2].match(/\|/g) || []).length === 5, 'four measures in the staff', v[intro + 1]);
    let b = await saved(id, `b=>b.split('\\n').filter(l=>/^[eBGDAE]\\|/.test(l)).length===12`);
    check(!!b && b.split('\n').filter(l => /^[eBGDAE]\|/.test(l)).length === 12, 'saved for the band', b);
    check((await revs(id)).length > n0, 'as a revision');
    check((await toolOn()) === null,'the card leaves no active tool');
    if (w === 1440) {
      title=await openAt('Am C');
      check(title==='Tab invoegen','open the chord row of the bridge');
      await p.click('#tabEdit [data-a=grips]');
      const col = await p.ev(`return [0,1,2,3,4,5].map(s=>document.querySelector('#tabEdit .tgx[data-m="0"][data-s="'+s+'"][data-i="0"]')?.textContent||'').join(',')`);
      check(col === '0,1,2,2,0,x', 'the Am grip stands as a column where the chord starts (x02210, top string first)', col);
      await p.click('#tabEdit [data-a=ok]');
      await editorGone();
      b = await saved(id, `b=>b.split('\\n').filter(l=>/^[eBGDAE]\\|/.test(l)).length===18`);
      check(!!b && b.includes('Am C\nGitaar:\ne|-0'), 'the grip staff is saved under the Brug row', b);

      // ---- Plakken under a section header without a chord row ----
      await openAt('[Solo]');
      await p.click('#tabEdit [data-a=text]');
      const fillText = text=>p.ev(`const t=document.getElementById('tgText');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}))`);
      await fillText('Een regel zonder tab');
      check(await p.ev(`return !!document.querySelector('#tabEdit [data-a=ok]:disabled') && !!document.querySelector('.tgwarn [data-a=keep]')`),'unreadable text needs an explicit choice');
      await fillText(PASTE);
      await p.click('#tabEdit [data-a=raster]');
      check(await p.ev(`const low=[...document.querySelectorAll('#tabEdit .tgx[data-m="0"][data-s="5"]')].map(c=>c.textContent).join('');return document.querySelectorAll('#tabEdit .tgm').length===2 && low==='0'`), 'read as written: two measures, its notes');
      await p.click('#tabEdit [data-a=ok]');
      await editorGone();
      v = (await src()).split('\n');
      const solo = v.indexOf('[Solo]');
      check(/E5\s+G5/.test(v[solo + 2]) && /^e\|/.test(v[solo + 3]) && /^E\|-+0/.test(v[solo + 8]), 'under a header without chords the pasted staff keeps its chord line', v.slice(solo, solo + 8));

      // ---- Maatstrepen hier on a staff that does not divide evenly → the tab editor ----
      await partChoice(p,'Alles open');
      await editorTool(p,'Maatstrepen hier');
      await tapEditorLine(p,'B|-------------------------------|');
      title = await editorOpen();
      check(title === 'Tab bewerken' && (await msg()).includes('tab-editor'), 'Maatstrepen hier on an uneven staff says so and opens the tab editor', { title, msg: await msg() });
      await p.click('#tabEdit [data-a=cancel]');
      await editorGone();

      await p.click('#toolOpt [data-tool-off]');
      check((await toolOn()) === null,'Klaar puts the bar tool away');
      await p.click('#edFill');
      await p.until(`return !!document.getElementById('fillPane')`,4000);
      check(await p.ev(`return !document.getElementById('edAdd').offsetWidth&&[...document.querySelectorAll('#edTools button')].filter(b=>b.offsetWidth).map(b=>b.id).join(' ')==='toolPal edFill'&&!document.getElementById('tabEdit')`),'a proposal locks staff insertion');
      await p.click('#tryBack');
      await p.until(`return !document.getElementById('fillPane')`,4000);
    }
    check(await p.ev(`return document.scrollingElement.scrollWidth<=innerWidth+1`), 'no sideways scroll at ' + w);
  }
  finish();
} catch (e) { finish(e) }
