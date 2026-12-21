import { editorTool, chooseEditorItem } from './editor-ui.mjs';
// Browser test of Gereedschap (AANVULLEN.md §5.3, A5): the tool palette next
// to the Aanvullen icon in the text editor (docked at the bottom on a phone),
// four tools with an icon, a tooltip and a key: Maatstrepen hier (M), Wissen
// (W), Transponeren hier (P), Uitlijnen (U), Akkoorden hier opnieuw (A), Tekst hier ophalen (T).
// Pick a tool, tap a line or a
// section header: the result opens as a review for that spot only, with
// Overnemen and Laten; nothing is saved before Overnemen, which saves one
// labelled revision with undo. The tool stays active until Esc or Klaar.
// Inside an open Aanvullen proposal a tool's change joins it and replaces
// what it overlaps. Without a tool the section header opens its panel (P53)
// (Kanttekening, P44). Fictional songs only.
// usage: node test/e2e/aanvullentools.mjs <baseURL> <invite>
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);

const SONG = ['Title: Gereedschap', 'Artist: De Testband', 'Tempo: 96', 'Time: 4/4', 'Key: Am', '',
  '[Intro]', 'Am F C G', '',
  '[Couplet]', 'Am               F', 'De lantaarn knippert in de straat', 'C                G', 'de fiets staat scheef tegen het hek', '',
  '[Brug]', 'Dm          E7', 'we wachten op de laatste tram', '',
  '[Solo]', 'Am F C G Am F G G', ''].join('\n');

const p = await page(base);
const shots = process.env.E2E_SHOTS;
const shot = async n => { if (shots) await p.shot(shots + '/aanvullentools-' + n + '.png') };
const api = (method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const make = async body => (await api('POST', '/api/songs', { body })).j.id;
const doc = async id => (await api('GET', `/api/songs/${id}`)).j;
const revs = async id => (await api('GET', `/api/songs/${id}/revisions`)).j;
const src = () => p.ev(`return document.getElementById('src').value`);
const rowOf = async start => (await src()).split('\n').findIndex(l => l.startsWith(start));
const ids = () => p.ev(`return [...document.querySelectorAll('#fillPane .fch')].map(b=>b.dataset.id)`);
const toolOn = () => p.ev(`return document.getElementById('toolPal')?.dataset.tool ?? null`);
const key = k => p.ev(`(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true}))`);
// A tap on a row of the editor's text (the point under the finger, caret collapsed there).
const tapRow = async row => {
  const point = await p.ev(`const ta=document.getElementById('src'),cs=getComputedStyle(ta),lh=parseFloat(cs.lineHeight);
    ta.scrollTop=Math.max(0,${row}*lh-40);
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const r=ta.getBoundingClientRect(),y=r.top+parseFloat(cs.paddingTop)+(${row}+.5)*lh-ta.scrollTop,x=r.left+parseFloat(cs.paddingLeft)+12;
    if(document.elementFromPoint(x,y)!==ta)throw Error('Editor row is covered');
    return {x,y}`);
  for (const type of ['mousePressed','mouseReleased'])
    await p.send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
};
const reviewOpen = () => p.until(`return !!document.querySelector('#fillPane .fch') && !document.getElementById('tryBar').hidden`, 4000);
const reviewGone = () => p.until(`return !document.getElementById('fillPane') && document.getElementById('tryBar').hidden`, 6000);

async function pasteHere(kind, value) {
  const panel = `#fillPane [data-card="${kind}"]`;
  check(await p.until(`return !!document.querySelector('${panel} [data-card-tab=paste]')`),'the explicit source card opens for '+kind);
  await p.click(panel+' [data-card-tab=paste]');
  await p.ev(`const el=document.querySelector('${panel} textarea');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}))`);
  await p.click(panel+' [data-use-paste]');
}

async function openSong(id) {
  await p.go('/liedjes/' + id);
  await p.until(`return !!document.getElementById('src') && document.querySelectorAll('#pages .ak-c').length>0`, 8000);
}
async function bewerken() {
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  await p.ev(`document.querySelector('.ptabs [data-tab=text]')?.click()`);
  return p.until(`return document.getElementById('toolPal')?.offsetWidth>0`, 4000);
}

try {
  await p.join(invite, 'Mila');
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");

  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(250);
    const S = SONG.replace('Title: Gereedschap', `Title: Gereedschap ${w}`);
    const id = await make(S);
    await openSong(id);
    // Opening source cards and using paste never contacts a catalogue or lyric provider.
    await p.ev(`const original=window.fetch;window.toolSearches=0;
      window.fetch=(req,opts)=>{
        const url=new URL(req instanceof Request?req.url:req,location.href);
        if(url.hostname==='lrclib.net'||['/api/catalogue/search','/api/song-lookup'].includes(url.pathname)){
          window.toolSearches++;return Promise.resolve(new Response(null,{status:503}));
        }
        return original(req,opts);
      }`);

    // ---- the palette: next to the Aanvullen icon, docked at the bottom on a phone ----
    check(await bewerken(), 'Bewerken shows the tool palette at ' + w);
    await p.click('#toolPal');
    const pal = await p.ev(`const pal=document.getElementById('toolPal'),fill=document.getElementById('edFill'),dock=document.getElementById('toolDock');
      return {inBar:pal.parentElement.id==='edTools'&&pal.nextElementSibling===fill,dockHidden:!dock?.offsetHeight,
        tools:[...document.querySelectorAll('.ctx [role=menuitem]')].map(b=>({label:b.querySelector('.mi-l')?.firstChild.textContent,key:b.querySelector('kbd')?.textContent,tip:b.querySelector('.small')?.textContent,icon:!!b.querySelector('svg'),hit:Math.min(b.offsetWidth,b.offsetHeight)})),
        head:pal.dataset.tip}`);
    check(pal.tools.map(t=>t.label).join('|')==='Maatstrepen hier|Wissen|Transponeren hier|Uitlijnen|Akkoorden hier opnieuw|Tekst hier ophalen','one menu lists all six tools',pal.tools);
    check(pal.tools.every(t=>t.icon&&t.tip)&&pal.tools.map(t=>t.key).join('')==='MWPUAT','each tool shows its key, icon and explanation',pal.tools);
    check(pal.head?.startsWith('Gereedschap: één plek op het blad verbeteren'),'the menu says what it is for',pal.head);
    check(pal.inBar && pal.dockHidden && (w>700 || pal.tools.every(t=>t.hit>=40)),'tools have one entry and take no space below the editor when idle',pal);
    const n0 = (await revs(id)).length;

    // ---- J5 · Wissen on the Brug: tool, header, Overnemen ----
    await chooseEditorItem(p,'Wissen');
    const mode = await p.ev(`const ta=document.getElementById('src');return {on:document.getElementById('toolPal').dataset.tool,opt:!document.getElementById('toolOpt').hidden&&document.getElementById('toolOpt').textContent,cls:ta.classList.contains('tooling'),im:ta.getAttribute('inputmode')}`);
    check(mode.on === 'erase' && mode.opt.includes('Wissen') && mode.opt.includes('De tekst blijft staan') && mode.cls && mode.im === 'none', 'picking Wissen: the options line, tool taps in the editor, no keyboard', mode);
    if(w===390)check(await p.ev(`const d=document.getElementById('toolDock').getBoundingClientRect(),t=document.getElementById('textPane').getBoundingClientRect();return d.height>40&&d.bottom<=innerHeight+1&&Math.abs(d.bottom-t.bottom)<4`),'active options dock below the text on a phone');
    await shot('palette-' + w);
    await tapRow(await rowOf('[Brug]'));
    check(await reviewOpen(), 'a tap on the Brug header opens the review for that spot at ' + w);
    check(await p.ev(`const b=document.getElementById('secBar');return document.body.classList.contains('tooling')&&(!b||b.hidden)`), 'with a tool on, the header tap selects the section and the section panel stays shut at ' + w);
    const tr = await p.ev(`return {title:document.querySelector('#fillPane .fttl b')?.textContent,apply:document.getElementById('tryApply').textContent,tool:document.querySelectorAll('#fillPane .fch.ftool').length,gone:!!document.querySelector('#fillPane .fgone'),scope:!!document.getElementById('fScope')}`);
    check(tr.title === 'Wissen · Brug' && tr.apply === 'Selectie opslaan (1)' && tr.tool === 1 && tr.gone && !tr.scope, 'the review shows the one spot, its tool and Overnemen', tr);
    let t = await src();
    check(!t.includes('Dm          E7') && t.includes('we wachten op de laatste tram'), 'the preview erases the chords and keeps the words');
    check((await revs(id)).length === n0, 'nothing is saved before Overnemen');
    const fit = await p.ev(`return document.scrollingElement.scrollWidth<=innerWidth+1`);
    check(fit, 'no sideways scroll at ' + w);
    await shot('wissen-' + w);
    await p.click('#tryApply');
    check(await reviewGone(), 'Overnemen closes the review at ' + w);
    let d = await doc(id), rl = await revs(id);
    check(!d.body.includes('Dm          E7') && d.body.includes('we wachten op de laatste tram') && d.body.includes('Am               F'), 'saved: only the Brug chords are gone', d.body);
    check(rl.length === n0 + 1 && rl.some(r => r.label === 'Gewist: akkoorden · Brug'), 'one labelled revision', rl.map(r => r.label));
    check(await p.until(`return !!document.querySelector('#toast:not([hidden]) .undo')`, 3000), 'with an undo toast');
    check((await toolOn()) === 'erase', 'the tool stays active after Overnemen');

    // ---- Maatstrepen hier: review just the chords above a sung line; Esc leaves ----
    await key('m');
    check((await toolOn()) === 'bars', 'the key M picks Maatstrepen hier');
    await tapRow(await rowOf('De lantaarn'));
    check(await reviewOpen() && await p.ev(`return document.getElementById('tryApply').disabled && document.querySelector('.fch.ftool .fnew').textContent.includes('|')`), 'the paired chord row gets an unchecked preview');
    await p.click('.fch.ftool [data-take]');
    check((await src()).includes('Am             | F\nDe lantaarn knippert in de straat'), 'the divider leaves both anchors and the words untouched');
    await key('Escape');
    check(await reviewGone(), 'dismiss the paired preview');
    await p.ev(`document.getElementById('src').blur()`);
    await key('m');
    await tapRow(await rowOf('Am F C G'));
    check(await reviewOpen(), 'a chord row gets a review of its bar lines');
    check((await src()).split('\n').some(l => l.startsWith('| Am | F | C | G |')), 'the preview shows the bars', await src());
    await key('Escape');
    check(await reviewGone(), 'Esc leaves the review');
    check((await toolOn()) === null && !(await p.ev(`return document.getElementById('src').classList.contains('tooling')`)), 'and puts the tool away: typing again');
    check((await revs(id)).length === n0 + 1 && (await doc(id)).body === d.body, 'Esc saves nothing');

    // A source tool on an existing pair: the chart changes, the words stay.
    await editorTool(p, 'Akkoorden hier opnieuw');
    await tapRow(await rowOf('de fiets'));
    await pasteHere('chords', 'Am F');
    check(await reviewOpen() && await p.ev(`return document.querySelectorAll('.fch.ftool').length===1 && !!document.querySelector('[data-change-repair]') && document.querySelector('.fch .fold').textContent.includes('de fiets')`), 'a replacement and its old pair, with a choice of source');
    await p.click('.fch.ftool [data-take]');
    check((await src()).includes('de fiets staat scheef tegen het hek') && !(await src()).includes('C                G'), 'the selected chord line changes without replacing lyrics');
    await key('Escape');
    check(await reviewGone() && (await doc(id)).body===d.body,'leaving the chart preview writes nothing');

    // ---- Transponeren hier by key, +1, on the Solo ----
    await p.ev(`document.getElementById('src').blur()`);
    await key('p');
    check((await toolOn()) === 'transpose', 'the key P picks Transponeren hier');
    await p.click('#toolOpt [data-semis="1"]');
    check((await p.text('#toolSemis')) === '+1', 'the options line steps by a half tone', await p.text('#toolSemis'));
    await tapRow(await rowOf('[Solo]'));
    check(await reviewOpen(), 'a tap on the Solo header opens its transposition');
    await p.click('#tryApply');
    check(await reviewGone(), 'Overnemen saves it');
    d = await doc(id); rl = await revs(id);
    check(d.body.includes('Bm G D A Bm G A A') && d.body.includes('[Intro]\nAm F C G') && d.body.includes('Key: Am'), 'only the Solo moved; Key: stays', d.body);
    check(rl.some(r => r.label === 'Getransponeerd +1 · Solo'), 'labelled with the tool and the part', rl.map(r => r.label));

    // ---- inside an open proposal: the tool's change joins it ----
    await p.click('#toolOpt [data-tool-off]');
    check((await toolOn()) === null, 'Klaar puts the tool away');
    await p.click('#edFill');
    check(await reviewOpen(), 'Aanvullen opens the proposal');
    const before = await ids();
    check(before.some(x => x.startsWith('bars:')) && (await p.ev(`return document.getElementById('toolPal').offsetWidth>0`)), 'the palette stays at hand in the proposal', before);
    // Focus sits on the proposal's Deel select, so the palette is tapped here, not keyed.
    await editorTool(p,'Wissen');
    check((await toolOn()) === 'erase', 'a tool can be picked while the proposal is open');
    const soloRow = await rowOf('[Solo]');
    if (w === 1440) await p.ev(`[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith('Solo')).click()`);
    else await p.ev(`[...document.querySelectorAll('#fillPane [data-scope-section]')].find(x=>x.textContent.startsWith('[Solo]')).click()`);
    const after = await p.until(`const l=[...document.querySelectorAll('#fillPane .fch')].map(b=>b.dataset.id);return l.some(x=>x.startsWith('tool:erase:'))&&l`, 3000);
    check(after && !after.includes(`bars:${soloRow + 1}`) && after.includes(`tool:erase:${soloRow + 1}`) && after.includes(before.find(x => x.startsWith('bars:') && x !== `bars:${soloRow + 1}`)),
      `a tap on the Solo ${w === 1440 ? 'on the sheet' : 'in the review'} replaces its bar lines with the erase, the rest stays`, { before, after });
    check((await p.text('#tryApply')).startsWith('Selectie opslaan (') && (await p.ev(`return document.querySelectorAll('#fillPane .fch.ftool .ftl').length`)) === 1, 'the proposal keeps a single save action; the tool change carries its marker');
    await editorTool(p,'Tekst hier ophalen');
    await p.ev(`[...document.querySelectorAll('#fillPane [data-scope-section]')].find(x=>x.textContent.startsWith('[Couplet]')).click()`);
    await pasteHere('lyrics', 'Een lichtje in de verte\nRimpels op de gracht');
    const joined = await ids();
    check(joined.filter(x=>x.startsWith('tool:words:')).length===2 && after.every(id=>joined.includes(id)), 'a section source joins the proposal without dropping the other tool or unused changes',joined);
    check((await src()).includes('Rimpels op de gracht') && (await src()).includes('we wachten op de laatste tram'), 'only the requested section has new words');
    await shot('proposal-tool-' + w);
    await p.click('#tryBack');
    check(await reviewGone(), 'Terug leaves the proposal');
    check((await revs(id)).length === rl.length, 'and saves nothing');

    // ---- Uitlijnen opens the line view on the tapped sung line ----
    await key('u');
    check((await toolOn()) === 'align', 'the key U picks Uitlijnen');
    await tapRow(await rowOf('de fiets'));
    check(await p.until(`return !!document.querySelector('#alignDlg[open]')`, 3000), 'a tap on a sung line opens Uitlijnen');
    await p.ev(`document.getElementById('alignDlg').close();document.getElementById('alignDlg').remove()`);
    await p.click('#toolOpt [data-tool-off]');

    // A fragment to replace just the second sung pair, as a single revision.
    await editorTool(p,'Tekst hier ophalen');
    await tapRow(await rowOf('de fiets'));
    await pasteHere('lyrics', 'De nachtboot draait het water op');
    check(await reviewOpen() && (await revs(id)).length===rl.length,'text replacement is private to the preview');
    await p.click('#tryApply');
    check(await reviewGone() && (await revs(id)).length===rl.length+1, 'accepting the words saves one revision');
    check(await p.ev('return window.toolSearches===0'), 'opening the cards and previewing pasted fragments sends no search request');
    const changed = (await doc(id)).body;
    check(changed.includes('De nachtboot draait het water op') && !changed.includes('de fiets') && changed.includes('De lantaarn knippert in de straat'), 'only the chosen line is replaced in the saved song');
    await p.click('#toolOpt [data-tool-off]');

    if (w === 1440) {
      // ---- P53: without a tool a tap on the section header opens the section panel ----
      check(!await p.ev(`return document.body.classList.contains('tooling')`), 'Klaar clears body.tooling');
      await p.ev(`[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith('Couplet')).click()`);
      check(await p.until(`const b=document.getElementById('secBar');return !!b&&!b.hidden&&!!b.querySelector('.sb-nm')&&b.textContent.includes('Dupliceren')&&!b.querySelector('.sb-tile')`, 3000), 'without a tool a tap on a header opens the editing panel');
      await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    }
  }
  finish();
} catch (e) { finish(e) }
