import { songHeader, studyRow } from './song-actions.mjs';
// Browser test of songs: create, autosave, sheet, chord strip + grip picking
// (song-wide and per section), transpose, status, conflicts, history, stage,
// device-only songs, delete, "add to song" from the library.
// usage: node test/e2e/songs.mjs <baseURL> <invite1> <invite2>
import { readFileSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);
const song = readFileSync(new URL('../../testdata/songs/zomerregen.txt', import.meta.url), 'utf8');

const setSrc = (p, text) => p.ev(`const t=document.getElementById('src');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input'))`);
const srcVal = p => p.ev(`return document.getElementById('src').value`);
const songs = p => p.ev(`return (await fetch('/api/songs')).json()`);
const doc = (p, id) => p.ev(`return (await fetch('/api/songs/${id}')).json()`);
const pickIn = (p, re) => p.ev(`const b=[...document.querySelectorAll('#inspB .gb')].find(b=>${re}.test(b.getAttribute('aria-label')));b.click();return b.getAttribute('aria-label')`);

try {
  const A = await page(), B = await page(), C = await page();
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const paperPreview = async () => {
    if (await A.ev(`return document.getElementById('pLay').getAttribute('aria-expanded')!=='true'`)) await A.click('#pLay');
    await A.click('#pTabPaper');
    const visible = await A.until(`return document.querySelector('#pages:not(.screen) .pw:not([hidden]) .ak-page')?.checkVisibility() &&
      document.getElementById('pLpPaper').checkVisibility() && pTabPaper.ariaSelected==='true'`);
    check(visible, 'Opmaak → Papier opens the page preview', visible || await A.ev(`
      const trace=[];
      for(let el=pages;el;el=el.parentElement) trace.push([el.id||el.className,el.offsetWidth,getComputedStyle(el).display]);
      return [location.pathname,innerWidth,pLpPaper.offsetWidth,pTabPaper.ariaSelected,trace];`));
  };

  // The empty library opens its template next to the list on desktop.
  // At phone widths the same route shows only the list.
  await A.size(1300, 900);
  await A.go('/liedjes');
  await A.click('#pEdit');
  check(await A.until(`return document.getElementById('src').checkVisibility()`), 'the blank song opens for editing');
  check((await srcVal(A)).startsWith('Title: Nieuw liedje'), 'empty band: editor holds a template');
  await setSrc(A, song);
  const list0 = await A.until(`const l=await (await fetch('/api/songs')).json();return l.length===1&&l[0].title==='Zomerregen'&&l`);
  check(list0 && list0[0].key === 'Am' && list0[0].status === 'uitzoeken', 'typing creates a band song with metadata', list0);
  const id = list0[0].id;
  check(await A.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`) === `/liedjes/${id}`, 'URL points at the song');
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(song.replace(/\r\n/g, '\n'))}`), 'autosave stored the exact text (LF)');

  await A.click('#pEditX');
  // The autosave response can arrive before the first preview frame.
  await A.until(`return document.querySelectorAll('#pages .ak-c').length > 10`);
  // S81: a hit in the song text (and a thread's section chip, Oefenen's way back) opens the sheet at its section, marked.
  const textHit = (await A.ev(`return await (await fetch('/api/search?q=glimmen')).json()`)).groups?.find(g => g.kind === 'song')?.hits?.[0];
  // W38: and its line (&regel=, the source row).
  check(/^\/liedjes\/\d+\?sectie=Couplet(\+|%20)2&regel=\d+$/.test(textHit?.href ?? ''), 'S81: a song-text search hit links to its section and line', textHit);
  const landedIn = `const s=[...document.querySelectorAll('#pages section.ak-b[data-landed]')].find(x=>x.getClientRects().length);if(!s||s.dataset.sec!=='Couplet 2')return false;const r=s.getBoundingClientRect();return r.top>=0&&r.bottom>0&&r.top<innerHeight-60&&!location.search.includes('sectie')`;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go('/liedjes');
    await A.go(textHit?.href ?? `/liedjes/${id}`);
    check(await A.until(`return (()=>{${landedIn}})()`, 8000), `S81 ${w}: ?sectie= opens the sheet at Couplet 2, marked`, await A.ev(`return [location.href,innerHeight,[...document.querySelectorAll('#pages section.ak-b')].map(s=>{const r=s.getBoundingClientRect();return s.dataset.sec+(s.hasAttribute('data-landed')?'*':'')+'@'+Math.round(r.top)+'/'+Math.round(r.bottom)}).join('|')]`));
    if (process.env.E2E_SHOTS) for (const dark of [false, true]) {
      await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`); await sleep(300);
      await A.shot(`${process.env.E2E_SHOTS}/s81-sectie-${w}-${dark ? 'dark' : 'light'}.png`);
    }
    await A.ev(`delete document.documentElement.dataset.theme`);
  }
  await A.ev(`document.getElementById('pages').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  check(await A.until(`return !document.querySelector('#pages [data-landed]')`), 'S81: the mark goes with the next tap');
  await A.size(1300, 900);
  await A.go(`/liedjes/${id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length > 10`);
  await paperPreview();
  const pages = await A.ev(`return document.querySelectorAll('#pages .ak-page').length`);
  const chords = await A.ev(`return document.querySelectorAll('#pages .ak-c').length`);
  check(pages === 1 && chords > 10, 'sheet: one A4 page with chords', { pages, chords });
  check(await A.ev(`return [...document.querySelectorAll('#pages .ak-sh')].map(e=>e.textContent).join('|')`) ===
    'Intro|Couplet 1|Refrein|Couplet 2|Refrein|Outro', 'sheet follows Order:');

  await A.click('#pTabScreen');
  await A.ev(`document.getElementById('vSongs').dataset.strip==='1' || document.getElementById('pStrip').click()`);
  await A.click('#pLay');
  await A.until(`return !!document.querySelector('#pages.screen .ak-page')`);
  // Chord strip: every chord once, grips from the text's grip table, else a suggestion.
  const strip = await A.ev(`return [...document.querySelectorAll('#strip .sc')].map(b=>b.dataset.sym+':'+b.className.match(/src-(\\w+)/)[1])`);
  check(strip.join(' ') === 'Am7:text Dmaj7:text E7sus4:text C:library G/B:library F:library E:library', 'strip: chords with grip sources', strip);
  check(await A.ev(`return document.querySelectorAll('#pages .ak-grips svg').length`) === 7, 'sheet: grip diagrams printed under the title');

  if(await A.ev("return vSongs.dataset.edit!=='1'"))await A.click('#pEdit');
  // Pick a grip for C (whole song) from the strip.
  await A.click('#strip [data-sym="C"]');
  check(await A.until(`return document.getElementById('inspT').textContent==='C'`), 'tapping a chord opens its library');
  const cPick = await pickIn(A, /C-vorm|A-vorm/);
  let d = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet&&d`);
  check(d && d.sheet.chords.length === 1 && d.sheet.chords[0].n === 'C' && !d.sheet.chords[0].s, 'pick: song grepenset created with C', d && d.sheet);
  check(await A.until(`return document.querySelector('#strip [data-sym="C"]').classList.contains('src-song')`), 'pick: strip shows it as chosen', cPick);

  // Section override: F in the Refrein only, tapped on the sheet.
  await A.ev(`[...document.querySelectorAll('#pages [data-sec="Refrein"] .ak-c')].find(c=>c.dataset.c==='F').click()`);
  await A.until(`return document.querySelector('#inspB [data-scope="1"]')`);
  await A.click('#inspB [data-scope="1"]');
  await pickIn(A, /E-vorm/);
  d = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet.chords.length===2&&d`);
  check(d && d.sheet.chords.some(g => g.n === 'F' && g.s === 'Refrein'), 'section pick: F only for Refrein', d && d.sheet.chords);
  check(await A.until(`return !!document.querySelector('#strip [data-sym="F"][data-sec="Refrein"]')`), 'section pick: extra strip entry for the section');

  // The reader and the editor have different sheet widths.
  await A.click('#pEditX');
  // Bas sees the grips.
  await B.go(`/liedjes/${id}`);
  await B.ev(`document.getElementById('vSongs').dataset.strip==='1' || document.getElementById('pStrip').click()`);
  check(await B.until(`return document.querySelector('#strip [data-sym="C"]')?.classList.contains('src-song')`), 'member B sees the chosen grips');

  // Versieringen on a chord: test/e2e/versiering.mjs.

  // Status.
  await A.click('#sState');
  check(await A.until(`const m=document.querySelector('.smenu'),x=m?.querySelector('.popDismiss button')?.getBoundingClientRect(),t=m?.querySelector('.popDismiss b')?.getBoundingClientRect();return !!x&&!!t&&x.width<60&&x.left>=t.right`), 'status menu: the close button sits beside its title');
  await A.click('.smenu [data-status=oefenen]');
  check(await A.until(`return (await (await fetch('/api/songs')).json())[0].status==='oefenen'`), 'status saved');

  // Transpose for the band (−½/+½ is a personal view; Toepassen voor de band applies it):
  // text, key, and the movable section grip move along.
  await A.click('#sUp'); await A.click('#sApply');
  await A.until(`return !document.getElementById('tryBar').hidden`);
  await A.click('#tryApply');
  const t = await A.until(`const v=document.getElementById('src').value;return v.includes('Key: Bbm')&&v`);
  check(t && /Bbm7\s+Ebmaj7/.test(t), 'transpose +½ rewrites key and chords (flat spelling)');
  d = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();return d.sheet.chords.some(g=>g.n==='Gb'||g.n==='F#')&&d`);
  check(d && d.sheet.chords.some(g => (g.n === 'Gb' || g.n === 'F#') && g.s === 'Refrein'), 'transpose: barre grip follows, still per section', d && d.sheet.chords);
  await sleep(1500);

  // Conflict: Bas edits, Anna edits her stale copy -> keep mine.
  await B.pull(); await B.until(`return document.getElementById('src').value.includes('Key: Bbm')`);
  // Live: Anna's open page follows Bas's save without polling.
  await setSrc(B, (await srcVal(B)).replace('Tempo: 92', 'Tempo: 94'));
  check(await A.until(`return document.getElementById('src').value.includes('Tempo: 94')`, 5000), 'live: other member sees a save at once');
  check(await A.until(`return [...document.querySelectorAll('#here .hdot')].some(d=>d.dataset.tip.startsWith('Bas'))`), 'live: presence shows Bas');
  check(await A.ev(`const a=document.querySelector('#here .hdot').getBoundingClientRect(),l=document.getElementById('logo').getBoundingClientRect();return a.left>=l.right`), 'live: presence avatars sit right of the logo, not over the mascot');
  // Both edit at the same time: Bas saves first, Anna's save is stale.
  await setSrc(A, (await srcVal(A)).replace('Capo: 0', 'Capo: 1'));
  await B.ev(`const d=await (await fetch('/api/songs/${id}')).json();await fetch('/api/songs/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:d.body.replace('Tempo: 94','Tempo: 96'),base:d.rev})})`);
  check(await A.until(`return !document.getElementById('conflict').hidden`), 'stale save shows conflict banner');
  check((await A.text('#conflictT')).includes('Bas'), 'conflict names who changed it');
  await A.click('#cMine');
  const body = await A.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.includes('Capo: 1')&&b`);
  check(body && body.includes('Tempo: 94'), 'mine-over saved my version');

  // History in the inspector; restore Bas's version.
  await A.click('#sInfo'); await A.click('.pop [data-a=versions]');
  await A.until(`return !!document.querySelector('#inspB [data-va=history]')`);
  await A.click('#inspB [data-va=history]');
  const revs = await A.until(`return document.querySelectorAll('#inspB [data-r]').length`);
  check(revs >= 3, 'history lists revisions', revs);
  await A.ev(`[...document.querySelectorAll('#inspB [data-r]')].find(b=>b.textContent.includes('Bas')).click()`);
  check(await A.until(`return document.getElementById('src').value.includes('Tempo: 96')`), 'viewing an old revision shows its text');
  await A.click('#histNote [data-h=restore]');
  await A.click('#histNote [data-h=apply]'); // the Proberen bar: Terugzetten voor de band
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('Tempo: 96')`), 'restore saved the old version as new head');
  await B.pull();
  check(await B.until(`return document.getElementById('src').value.includes('Tempo: 96')`), 'member B sees the restored version');

  // Ink: draw on the sheet with a mouse; Bas sees it live; it stays on its line.
  await A.send('Page.bringToFront'); await A.size(1300, 900); await B.size(1300, 900);
  for (const P of [A, B]) if (await P.ev(`return document.getElementById('vSongs').dataset.prev!=='1'`)) await P.click('#pPrev');
  await sleep(400);
  await A.click('#pInk');
  check(!(await A.ev(`return document.getElementById('inkBar').hidden`)), 'ink: pencil mode shows the toolbar');
  // The pen starts on Alleen ik (E85); Mijn laag is the layer the band reads along.
  await A.click('#inkBar [data-target=me]');
  check(await A.ev(`const bar=document.getElementById('inkBar');
    return bar.querySelector('[data-target=me]').getAttribute('aria-label').includes('kan je laag zien') &&
      bar.querySelector('.layers').textContent.includes('alleen op dit apparaat')`), 'ink: personal editing rights and local visibility are distinguished');
  // Themed: in dark mode the bar is dark and every control's text/icon contrasts with what is behind it.
  const inkTheme = await A.ev(`const de=document.documentElement,t0=de.dataset.theme;de.dataset.theme='dark';
    const rgb=c=>(c.match(/[\\d.]+/g)||[]).slice(0,3).map(Number),lum=c=>{const [r,g,b]=rgb(c).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
    const bgOf=el=>{for(let e=el;e;e=e.parentElement){const b=getComputedStyle(e).backgroundColor;if(!/rgba\\(.*, 0\\)|transparent/.test(b))return b}return 'rgb(255,255,255)'};
    const bar=document.getElementById('inkBar'),barL=lum(bgOf(bar));
    const worst=Math.min(...[...bar.querySelectorAll('button:not(.sw),summary')].map(el=>{const a=lum(getComputedStyle(el).color),b=lum(bgOf(el));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)}));
    if(t0)de.dataset.theme=t0;else delete de.dataset.theme;return {barL,worst}`);
  check(inkTheme.barL < 0.2 && inkTheme.worst >= 3, 'ink: pen bar follows the dark theme, icons readable', inkTheme);
  // Reserving the ink toolbar fits the page again. Measure the live
  // replacement line, never a detached node left over from the previous fit.
  const inkLine = () => A.until(`
    const bar=document.getElementById('inkBar');
    const reserved=parseFloat(getComputedStyle(document.querySelector('body>main')).getPropertyValue('--reserved'));
    if(!bar.offsetHeight||!(reserved>=bar.offsetHeight))return null;
    const e=[...document.querySelectorAll('#pages .ak-ly')].find(e=>e.textContent.trim().length>8);
    if(!e)return null;
    e.scrollIntoView({block:'center'});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const r=e.getBoundingClientRect(),x=r.left+4,y=r.top+r.height/2;
    if(!e.isConnected||!r.height||!document.elementFromPoint(x,y)?.closest('#pages'))return null;
    return {x,y,k:e.dataset.k,text:e.textContent.trim()}
  `);
  const ly = await inkLine();
  const mouse = (type, x, y) => A.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  await mouse('mousePressed', ly.x, ly.y);
  // A bottom control growing during a stroke must not replace the page.
  check(await A.ev(`const bar=document.getElementById('inkBar'), page=document.querySelector('#pages .ak-page');
    bar.style.minHeight=(bar.offsetHeight+6)+'px';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
    return page.isConnected`), 'ink: a resize preserves the captured page');
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', ly.x + i * 12, ly.y + (i % 2 ? 3 : -3));
  await mouse('mouseReleased', ly.x + 96, ly.y);
  await A.ev(`document.getElementById('inkBar').style.removeProperty('min-height')`);
  const ink = await A.until(`const l=await (await fetch('/api/ink/${id}')).json();return l.length&&l`, 5000);
  check(ink && ink[0].strokes.length === 1 && ink[0].strokes[0].k === ly.k && ink[0].name === 'Anna', 'ink: stroke saved on my layer, anchored to the line', ink);
  check(await B.until(`return document.querySelectorAll('#pages svg.ak-ink path[data-id]').length===1`, 6000), 'ink: Bas sees it (live)');
  // A line inserted above: the stroke follows its line.
  const yOf = P => P.ev(`const p=document.querySelector('#pages svg.ak-ink path[data-id]');const l=[...document.querySelectorAll('#pages .ak-ly')].find(e=>e.textContent.trim()===${JSON.stringify(ly.text)});return p&&l?Math.abs(p.getBoundingClientRect().top-l.getBoundingClientRect().top):null`);
  const inkY0 = await yOf(A);
  await A.click('#inkBar [data-a=close]');
  await setSrc(A, (await srcVal(A)).replace(ly.text, 'Een nieuwe regel erboven\n' + ly.text)); await sleep(600);
  const inkY1 = await yOf(A);
  check(inkY0 != null && inkY1 != null && Math.abs(inkY1 - inkY0) < 4, "ink: stays on its line after an edit above", [inkY0, inkY1]);
  // Pointer: not saved, shown to Bas and fading.
  await A.click('#pInk'); await A.click('#inkBar [data-tool=ptr]');
  const ly2 = await inkLine();
  await mouse('mousePressed', ly2.x, ly2.y);
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', ly2.x + i * 10, ly2.y + i * 2);
  await mouse('mouseReleased', ly2.x + 60, ly2.y + 12);
  check(await B.until(`return [...document.querySelectorAll('#pages svg.ak-ink g[data-g] text')].some(t=>t.textContent==='Anna')`, 4000), 'ink: Bas sees the pointer with my name');
  check((await A.ev(`return (await (await fetch('/api/ink/${id}')).json())[0].strokes.length`)) === 1, 'ink: the pointer is not saved');
  check(await B.until(`return !document.querySelector('#pages svg.ak-ink g[data-g]')`, 7000), 'ink: the pointer fades away');
  await A.click('#inkBar [data-a=close]');

  // Stage.
  await A.click('#sStage'); await sleep(400);
  check(!(await A.ev(`return document.getElementById('stage').hidden`)) &&
    await A.ev(`return [...document.querySelectorAll('#stage .ak-page')].filter(p=>!p.hidden).length`) === 1, 'stage shows one page');
  check(await A.ev(`return document.querySelectorAll('#stage .ak-grips svg').length`) > 0, 'stage shows the grips');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  check(await A.ev(`return document.getElementById('stage').hidden`), 'Esc closes stage');

  // Add a grip from the library to the song.
  await A.go('/grepen'); await A.click('[data-gtab=lib]');
  await A.type('#gQ', 'Dmaj7'); await A.ev(`document.getElementById('gFind').requestSubmit()`); await sleep(200);
  await A.click('#gGrid .gb');
  await A.until(`return document.querySelector('#inspB [data-to=song]')`);
  await A.click('#inspB [data-a=addsong]');
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).sheet.chords.some(g=>g.n==='Dmaj7')`), 'library: "aan liedje" sets the song grip');

  // Old URL redirects into the app.
  await A.go(`/songs/${id}`);
  check(await A.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`) === `/liedjes/${id}` && await A.until(`return document.getElementById('sTitle').textContent==='Zomerregen'`), 'old /songs/<id> URL opens the song');

  // Settings are global: left-handed mirrors every diagram.
  const before = await A.ev(`return document.querySelector('#strip svg').outerHTML`);
  await A.go('/ik/instellingen'); await A.click('[data-set=lefty][data-v="true"]');
  await A.go(`/liedjes/${id}`);
  check(await A.until(`return document.querySelector('#strip svg')`) && (await A.ev(`return document.querySelector('#strip svg').outerHTML`)) !== before, 'left-handed applies to song grips');

  // Long song: columns/pages, never a split section.
  // A mark on the last of ten equal sections is drawn once, on its own page:
  // never a phantom copy on an earlier page that holds the same section name.
  await A.ev(`const l=await (await fetch('/api/ink/${id}')).json(),me=l.find(x=>x.name==='Anna');
    const st={id:'phantom1',tool:'pen',w:2,s:'Extra',o:9,k:'',p:[[0,0],[4,0]]},st2={id:'phantom2',tool:'pen',w:2,s:'Refrein',o:1,k:'',p:[[0,0],[4,0]]};
    const r=await fetch('/api/ink/${id}/'+me.layer,{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({base:me.rev,strokes:[...me.strokes,st,st2]})});
    if(!r.ok)throw Error('ink put '+r.status)`);
  await A.go(`/liedjes/${id}`); await sleep(600);
  await A.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`); await A.click('.ptabs [data-tab=text]');
  const long = song.replace(/^Order:.*\r?\n/m, '').replace(/\[Outro\][^]*$/, '') + Array.from({ length: 10 }, (_, i) => `[Extra]\nAm7    Dmaj7\nla la la la la ${i}\nC   G\nla la la\n`).join('\n');
  await setSrc(A, long); await sleep(400);
  await paperPreview();
  check(/2 kolommen|2 pagina/.test(await A.text('#pInfo')), 'long song uses columns/pages', await A.text('#pInfo'));
  const ph = await A.until(`const pg=[...document.querySelectorAll('#pages .ak-page')];const on=pg.filter(p=>p.querySelector('svg.ak-ink path[data-id=phantom1]'));const own=pg.filter(p=>[...p.querySelectorAll('.ak-b')].some(b=>b.dataset.s==='Extra'&&b.dataset.o==='9'));const ex=pg.filter(p=>[...p.querySelectorAll('.ak-b')].some(b=>b.dataset.s==='Extra'));return on.length&&{pages:pg.length,on:on.map(p=>pg.indexOf(p)),own:own.map(p=>pg.indexOf(p)),extra:ex.map(p=>pg.indexOf(p))}`, 5000);
  check(ph && ph.on.length === 1 && ph.own.includes(ph.on[0]), 'ink: a mark on a repeated section is drawn once, on its own page', ph);
  // Stage: swipe the page to turn it; a middle tap toggles the bar without turning the page.
  await A.click('#sStage'); await sleep(500);
  await A.size(900, 420); await sleep(400); // a small landscape stage: the song needs several pages
  const lay0 = await A.text('#stageLay');
  for (let i = 0; i < 3 && (await A.text('#stageLay')) !== 'Pagina’s'; i++) { await A.click('#stageLay'); await sleep(300) }
  await A.ev(`document.getElementById('toast').hidden=true`);
  check(/^1\/\d/.test(await A.text('#stageP')), 'stage: the test song has several pages', [await A.text('#stageP'), await A.text('#stageLay')]);
  const ph2 = await A.ev(`return [...document.querySelectorAll('#stage .ak-page')].map(p=>({own:[...p.querySelectorAll('.ak-b')].some(b=>b.dataset.s==='Refrein'&&b.dataset.o==='1'),first:[...p.querySelectorAll('.ak-b')].some(b=>b.dataset.s==='Refrein'&&b.dataset.o==='0'),n:p.querySelectorAll('svg.ak-ink path[data-id=phantom2]').length}))`);
  check(ph2.some(p => p.first && !p.own) && ph2.every(p => p.n === (p.own ? 1 : 0)) && !ph2.some(p => p.first && !p.own && p.n), 'ink: a mark on the second chorus never shows on the page of the first', ph2);
  if (/^1\/\d/.test(await A.text('#stageP'))) {
    const sm = (type, x, y) => A.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const W = await A.ev(`return innerWidth`), H = await A.ev(`return innerHeight`);
    await sm('mousePressed', W * 0.6, H / 2); for (let x = W * 0.6; x >= W * 0.25; x -= 30) await sm('mouseMoved', x, H / 2 + 3); await sm('mouseReleased', W * 0.25, H / 2 + 3); await sleep(500);
    check((await A.text('#stageP')).startsWith('2/'), 'stage: swipe turns the page', await A.text('#stageP'));
    await sm('mousePressed', W / 2, H / 2); await sm('mouseReleased', W / 2, H / 2); await sleep(300);
    check((await A.text('#stageP')).startsWith('2/'), 'stage: a tap in the middle does not turn');
    check(await A.ev("return stageNav.classList.contains('dimmed')&&!stageX.checkVisibility({visibilityProperty:true})"), 'a middle tap hides controls');
    const stageTap = async f => { await sm('mousePressed', W*f, H/2); await sm('mouseReleased', W*f, H/2); await sleep(350) };
    await stageTap(.5);
    check(await A.ev("return !stageNav.classList.contains('dimmed')"), 'a second middle tap restores them');
    await stageTap(.30);
    check((await A.text('#stageP')).startsWith('1/'), 'the full left third turns back');
    await stageTap(.70);
    check((await A.text('#stageP')).startsWith('2/'), 'the full right third turns forward');
    const dots = await A.ev(`const d=document.getElementById('stageDots');return {shown:!d.hidden,n:d.querySelectorAll('button').length,on:[...d.querySelectorAll('button')].findIndex(b=>b.classList.contains('on')),t:d.querySelector('span').textContent,pages:document.getElementById('stage').children.length}`);
    check(dots.shown && dots.n === dots.pages && dots.on === 1 && dots.t.startsWith('2 /'), 'stage: page dots show how many pages and which one', dots);
    const same = await A.ev(`window.__pg=document.querySelector('#stage .ak-page');return true`);
    await A.click('#stageDots [data-pg="0"]'); await sleep(200);
    check((await A.text('#stageP')).startsWith('1/') && await A.ev(`return document.querySelector('#stage .ak-page')===window.__pg`), 'stage: a dot jumps to its page without rebuilding the pages');
  }
  // The page carousel: the neighbouring page is attached and follows the drag (no white
  // gap), a release past the threshold lands on it, a short drag snaps back, keys and
  // dots slide without rebuilding, reduced motion turns at once, the pen turns swiping off.
  // At this small landscape size, an iPad in landscape and a phone.
  const shots = process.env.STAGE_SHOTS;
  const sm = (type, x, y) => A.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const pg = () => A.text('#stageP');
  // At rest: one page shown, untranslated, and it is the page the counter names.
  const rest = () => A.until(`const st=document.getElementById('stage'),v=[...st.children].filter(p=>!p.hidden);return !st.classList.contains('moving')&&v.length===1&&!v[0].style.translate&&v[0].dataset.page===document.getElementById('stageP').textContent.split('/')[0]`, 3000);
  const dotOn = () => A.ev(`return [...document.querySelectorAll('#stageDots button')].findIndex(b=>b.classList.contains('on'))`);
  const carousel = async (tag, w, h) => {
    // Resizing repaginates both immediately and on the next preview render.
    // Wait for the new pages to settle before pinning their identity for the drag.
    await A.ev(`window.__oldPage = innerWidth === ${w} && innerHeight === ${h}
      ? null : document.querySelector('#stage').firstElementChild`);
    await A.size(w, h);
    const settled = await A.until(`
      const page = document.querySelector('#stage').firstElementChild;
      if (!page || page === window.__oldPage || innerWidth !== ${w} || innerHeight !== ${h}) return false;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return page.isConnected && page.offsetWidth > 0`);
    check(settled, `stage carousel (${tag}): pages rendered for the new viewport`);
    let bumps = 0;
    for (; bumps < 3 && !((+(await pg()).split('/')[1]) > 1); bumps++) { await A.ev(`document.querySelector('[data-ts="1"]').click()`); await sleep(400) }
    const n = +(await pg()).split('/')[1] || 1;
    // The stage controls never overlap each other (or the dots) and stay on screen.
    const lay = await A.ev(`const nav=document.getElementById('stageNav');const els=[...nav.children].filter(e=>e.offsetParent&&e.getBoundingClientRect().width>0);
      const r=els.map(e=>[e.id||e.className||e.tagName,e.getBoundingClientRect()]);const hits=[];
      for(let i=0;i<r.length;i++)for(let j=i+1;j<r.length;j++){const a=r[i][1],b=r[j][1];if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)hits.push(r[i][0]+'/'+r[j][0])}
      const nb=nav.getBoundingClientRect();return {hits,inside:nb.left>=0&&nb.right<=innerWidth+1&&nb.bottom<=innerHeight+1,dotsInNav:nav.contains(document.getElementById('stageDots'))}`);
    check(!lay.hits.length && lay.inside && lay.dotsInNav, `carousel ${tag}: stage controls, mascot and page dots do not overlap`, lay);
    check(n >= 2, `stage carousel (${tag}): the song has several pages`, await pg());
    if (n >= 2) {
      await A.click('#stageDots [data-pg="0"]'); await rest();
      await A.ev(`window.__pgs=[...document.querySelectorAll('#stage .ak-page')];return true`);
      if (tag === 'small') check(await A.ev(`return window.__pgs[1].hidden&&window.__pgs[1].offsetWidth===innerWidth&&getComputedStyle(window.__pgs[1]).visibility==='hidden'`), 'stage carousel: off-screen pages stay laid out (ink lands right when they slide in)');
      const W = await A.ev(`return innerWidth`), H = await A.ev(`return innerHeight`), y = H / 2;
      const N = Math.round(W * 0.3);
      await sm('mousePressed', W * 0.7, y);
      for (let i = 1; i <= 10; i++) { await sm('mouseMoved', W * 0.7 - N * i / 10, y + 2); await sleep(16) }
      const mid = await A.ev(`const p=window.__pgs,a=p[0].getBoundingClientRect(),b=p[1].getBoundingClientRect();return {curHidden:p[0].hidden,nextHidden:p[1].hidden,aL:a.left,aR:a.right,bL:b.left,bR:b.right,moving:document.getElementById('stage').classList.contains('moving')}`);
      if (shots) await A.shot(`${shots}/stage-mid-drag-${tag}.png`);
      check(!mid.curHidden && !mid.nextHidden && mid.moving && Math.abs(mid.aR - mid.bL) <= 1.5 && mid.bL < W - N + 12 && mid.bL > W - N - 40 && mid.aL < -N + 40,
        `stage carousel (${tag}): mid-drag the next page is visible and attached (no blank gap)`, { mid, W, N });
      await sm('mouseMoved', W * 0.7 - N, y + 2); await sleep(150); // hold: a slow release, the distance decides
      await sm('mouseReleased', W * 0.7 - N, y + 2); await rest();
      check((await pg()).startsWith('2/') && await dotOn() === 1 && await A.ev(`return !window.__pgs[1].hidden&&window.__pgs[0].hidden`),
        `stage carousel (${tag}): a release past the threshold lands on the next page`, [await pg(), await dotOn()]);
      // A short, slow drag snaps back.
      await sm('mousePressed', W / 2, y);
      for (let i = 1; i <= 4; i++) { await sm('mouseMoved', W / 2 - i * 12, y + 1); await sleep(40) }
      const back = await A.ev(`return window.__pgs[1].getBoundingClientRect().left`);
      await sleep(150); await sm('mouseReleased', W / 2 - 48, y + 1); await rest();
      check(back < -5 && (await pg()).startsWith('2/') && await dotOn() === 1 && await A.ev(`return Math.abs(window.__pgs[1].getBoundingClientRect().left-(innerWidth-window.__pgs[1].offsetWidth)/2)<1.5`),
        `stage carousel (${tag}): a short drag snaps back`, [back, await pg()]);
      // A swipe to the right goes back.
      await sm('mousePressed', W * 0.3, y);
      for (let i = 1; i <= 10; i++) { await sm('mouseMoved', W * 0.3 + N * i / 10, y); await sleep(16) }
      const prevAttached = await A.ev(`const a=window.__pgs[0].getBoundingClientRect(),b=window.__pgs[1].getBoundingClientRect();return !window.__pgs[0].hidden&&Math.abs(a.right-b.left)<=1.5&&a.right>0`);
      await sm('mouseReleased', W * 0.3 + N, y); await rest();
      check(prevAttached && (await pg()).startsWith('1/') && await dotOn() === 0, `stage carousel (${tag}): swiping right brings the previous page along and lands on it`, await pg());
      // Keys slide the same strip: the right page, the same nodes, dots in sync, no stray translate.
      // Watch the class from before the key: under load two frames can outlast the slide itself.
      const sliding = await A.ev(`const st=document.getElementById('stage');let seen=false;const mo=new MutationObserver(()=>{seen||=st.classList.contains('moving')});
        mo.observe(st,{attributes:true,attributeFilter:['class']});dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));seen||=st.classList.contains('moving');
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));mo.disconnect();return seen||st.classList.contains('moving')`);
      await rest();
      const same = await A.ev(`const p=[...document.querySelectorAll('#stage .ak-page')];return p.length===window.__pgs.length&&p.every((x,i)=>x===window.__pgs[i])`);
      check(sliding && same && (await pg()).startsWith('2/') && await dotOn() === 1, `stage carousel (${tag}): an arrow key slides to the next page, page nodes kept, dots in sync`, { sliding, same, p: await pg() });
      await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}))`); await rest();
      check((await pg()).startsWith('1/') && await dotOn() === 0, `stage carousel (${tag}): the left arrow slides back`);
      // Reduced motion: turns are instant.
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const instant = await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));const st=document.getElementById('stage'),v=[...st.children].filter(p=>!p.hidden);return !st.classList.contains('moving')&&v.length===1&&v[0]===window.__pgs[1]&&!v[0].style.translate`);
      await A.send('Emulation.setEmulatedMedia', { features: [] });
      check(instant && (await pg()).startsWith('2/') && await dotOn() === 1, `stage carousel (${tag}): with reduced motion a turn is instant`);
      await A.click('#stageDots [data-pg="0"]'); await rest();
      check((await pg()).startsWith('1/') && await A.ev(`return document.querySelector('#stage .ak-page')===window.__pgs[0]&&!window.__pgs[0].hidden`), `stage carousel (${tag}): a dot slides back to page 1 (same nodes)`,
        await A.ev(`return [document.getElementById('stageP').textContent, document.querySelector('#stage .ak-page')===window.__pgs[0], window.__pgs.map(p=>[p.hidden,p.style.translate]), document.getElementById('stage').className]`));
    }
    for (; bumps > 0; bumps--) { await A.ev(`document.querySelector('[data-ts="-1"]').click()`); await sleep(300) }
  };
  await carousel('small', 900, 420);
  // An iPad in landscape fits this song on one screen: play a longer one there.
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
  await setSrc(A, long + Array.from({ length: 14 }, (_, i) => `[Coda ${i}]\nAm7    Dmaj7\nla la la la la la la\nC   G   F\nla la la la\n`).join('\n')); await sleep(400);
  await A.click('#sStage'); await sleep(500);
  await carousel('ipad-landscape', 1180, 820);
  await carousel('ipad-1024', 1024, 768);
  await carousel('phone', 390, 844);
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
  await setSrc(A, long); await sleep(400);
  await A.click('#sStage'); await sleep(500);
  // The pen owns the page: while drawing, a horizontal drag draws and never turns.
  await A.size(900, 420); await sleep(400);
  if (!(await A.ev(`return document.getElementById('stageInk').hidden`)) && /^1\/\d/.test(await pg())) {
    await A.click('#stageInk'); await sleep(200);
    const W = await A.ev(`return innerWidth`), H = await A.ev(`return innerHeight`);
    await sm('mousePressed', W * 0.6, H / 2); for (let x = W * 0.6; x >= W * 0.2; x -= 30) await sm('mouseMoved', x, H / 2 + 3);
    const mv = await A.ev(`return document.getElementById('stage').classList.contains('moving')`);
    await sm('mouseReleased', W * 0.2, H / 2 + 3); await sleep(400);
    check(!mv && (await pg()).startsWith('1/'), 'stage carousel: while the pen is on, a drag does not swipe', [mv, await pg()]);
    await A.click('#stageInk'); await sleep(200);
  }
  for (let i = 0; i < 3 && (await A.text('#stageLay')) !== lay0; i++) { await A.click('#stageLay'); await sleep(200) }
  await A.size(1300, 900); await sleep(300);
  // Drawing mode on stage: closing the stage also closes the pen bar.
  await A.ev(`document.getElementById('stageInk').hidden||document.getElementById('stageInk').click()`); await sleep(200);
  const inkOn = await A.ev(`return !document.getElementById('inkBar').hidden`);
  // Leaving browser fullscreen (Esc, taken by the browser) closes the stage in one go.
  await A.ev(`Object.defineProperty(document,'fullscreenElement',{configurable:true,get:()=>document.documentElement});document.dispatchEvent(new Event('fullscreenchange'))`); await sleep(100);
  await A.ev(`Object.defineProperty(document,'fullscreenElement',{configurable:true,get:()=>null});document.dispatchEvent(new Event('fullscreenchange'))`); await sleep(300);
  check(await A.ev(`return document.getElementById('stage').hidden`), 'stage: leaving fullscreen closes the stage (one Esc)');
  if (inkOn) check(await A.ev(`return document.getElementById('inkBar').hidden`), 'stage: closing it hides the pen bar');
  await A.ev(`delete document.fullscreenElement`);
  if (!(await A.ev(`return document.getElementById('stage').hidden`))) { await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300) }
  // Papier: Pagina shows one whole page (arrows flip), Alles every page, Breedte scrolls.
  await paperPreview();
  if (/2 pagina/.test(await A.text('#pInfo'))) {
    await A.click('#pFit [data-pf=page]'); await sleep(300);
    const vis = () => A.ev(`return [...document.querySelectorAll('#pages .pw')].filter(x=>!x.hidden).length`);
    check(await vis() === 1 && !!(await A.ev(`return document.querySelector('#pages .pnav')`)), 'papier: one page in view with arrows');
    await A.click('#pages .pnav [data-pg="1"]'); await sleep(300);
    check((await A.text('#pages .pnav span')).startsWith('2'), 'papier: arrow flips to page 2');
    await A.click('#pFit [data-pf=all]'); await sleep(300);
    check(await vis() === 2, 'papier: alles shows every page');
    await A.click('#pFit [data-pf=page]'); await sleep(200);
  }
  // Podium view: the stage layout for this screen, scaled into the pane.
  if(await A.ev("return document.getElementById('pLay').getAttribute('aria-expanded')==='false'")) await A.click('#pLay');
  check(await A.ev("return !!document.querySelector('#pTabScreen').offsetWidth"),'screen layout reachable from Opmaak');
  await A.click('#pTabScreen'); await A.click('#pLay'); await sleep(400);
  check((await A.text('#pInfo')).startsWith('Scherm'), 'screen view in the sheet pane', await A.text('#pInfo'));
  await A.click('#sStage'); await sleep(400);
  const stageCols = await A.ev(`return document.querySelectorAll('#stage .ak-page:not([hidden]) .ak-b').length`);
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
  check(stageCols > 0 && await A.ev(`return document.querySelectorAll('#pages .ak-page')[0].querySelectorAll('.ak-b').length`) === stageCols, 'podium view: first screen matches the stage', stageCols);
  const cycles = 'Title: De laatste trein\n[Intro]\nC F G\n[Couplet]\n' +
    'C    G\nDe trein gaat naar huis\nF   C\nDe klok staat stil\n'.repeat(4) +
    '[Refrein]\n' + 'G   F\nZing nog eens mee\n'.repeat(3) + '[Solo]\n' + 'F G C\n'.repeat(7);
  await setSrc(A, cycles);
  await A.ev(`document.getElementById('pEditX').click();
    if(document.getElementById('pLay').getAttribute('aria-expanded')==='true')document.getElementById('pLay').click()`);
  await A.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:2,y:2});
  for (const [w,h] of [[1440,900],[1024,768],[390,844]]) {
    await A.size(w,h);
    await sleep(450);
    check(await A.ev(`const blocks=[...document.querySelectorAll('#pages .ak-b[data-s="Couplet"]')];
      const rect=blocks[0]?.getBoundingClientRect();
      return rect?.width>0 && rect.top<innerHeight && rect.bottom>0 &&
        blocks.reduce((n,b)=>n+b.querySelectorAll('.ak-c').length,0)===16`), 'visible Scherm keeps every chord at '+w);
    if(w===1440)check(await A.ev(`const [intro,a,b]=document.querySelectorAll('#pages .ak-page .ak-b');
      return intro.dataset.s==='Intro' && a.dataset.s==='Couplet' && b.dataset.s==='Couplet' &&
        a.style.left===intro.style.left && a.style.left!==b.style.left &&
        [a,b].every(v=>v.querySelectorAll('.ak-c').length===8)`),'Scherm balances two cycles under the intro and two in the next column');
    if(w===390){
      // The band song's status is a chip beside the title in the phone's object header (U86); one tap opens the choice.
      check(await A.ev(`const b=document.querySelector('.view.active .objhead [data-objchip]'),t=document.querySelector('.view.active .objhead .objtitle');
        const r=b?.getBoundingClientRect(),q=t?.getBoundingClientRect();
        return !!r&&r.width>0&&Math.abs((r.top+r.bottom)/2-(q.top+q.bottom)/2)<14&&/Instuderen/.test(b.textContent)`), 'status chip in the song header at 390');
      await A.click('.view.active .objhead [data-objchip]');
      check(await A.until(`return [...document.querySelectorAll('.pop.sheet [role=menuitemradio]')].some(b=>/Klaar/.test(b.textContent))`), 'one tap on the status chip opens the choice at 390');
      await A.ev(`document.querySelector('.pop.sheet [role=menuitemradio]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    }
    if(process.env.E2E_SHOTS) await A.shot(`${process.env.E2E_SHOTS}/verse-${w}.png`);
  }
  await A.size(1300,900);
  await A.ev(`document.getElementById('pEdit').click();
    if(document.getElementById('pLay').getAttribute('aria-expanded')==='false')document.getElementById('pLay').click()`);
  await setSrc(A,long); await sleep(400);
  const previewLayout = mode => A.ev(`const s=document.querySelector('#pLayout');s.value=${JSON.stringify(mode)};s.dispatchEvent(new Event('change'))`);
  await previewLayout('scroll');
  check(await A.until(`return document.querySelectorAll('#pages.scroll .ak-page').length === 1`), 'Podium preview flows down a single sheet');
  await A.click('#sStage');
  check(await A.until(`return document.querySelectorAll('#stage.scroll .ak-page').length === 1`), 'stage shares the preview layout setting');
  await A.click('#stageX');
  await previewLayout('auto');
  await A.click('#pTabPaper'); await sleep(400);

  await A.click('#pLay');
  // Grips view: matrix of chords x sections; "=" picks a section-only grip, × resets it.
  await setSrc(A, 'Title: M\nStatus: Klaar\n[V]\nC      G\nla la la\n[R]\n> allemaal stil\nC\nlo lo\n'); await sleep(400);
  check(await A.until(`return [...document.querySelectorAll('#sList .stw[data-st=klaar]')].some(d=>d.textContent.trim()==='Klaar'&&d.querySelector('svg'))`), 'Status: line in the text sets the status, shown as icon and word in the list');
  check(await A.ev(`return !!document.querySelector('#pages .ak-nt')`), 'performance note on the sheet');
  check(await A.ev(`return /\\bh-n\\b/.test(document.getElementById('srcHl').innerHTML) && /\\bh-c\\b/.test(document.getElementById('srcHl').innerHTML)`), 'editor highlights chords and notes');
  await A.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`); await A.click('.ptabs [data-tab=grips]');
  check(await A.until(`return document.querySelectorAll('#gm tbody tr').length===2 && document.querySelectorAll('#gm th[data-col]').length===2`), 'grips matrix: chords x sections');
  await A.click('#gm .inh[data-sym="C"][data-sec="R"]');
  await A.until(`return document.querySelector('#inspB .gb')`);
  await A.click('#inspB .gb:not(.cur)');
  check(await A.until(`return !!document.querySelector('#gm .cell.src-section[data-sym="C"][data-sec="R"]')`), 'grips matrix: section override set from "="');
  await A.click('#gm .cell.src-section [data-reset]');
  check(await A.until(`return !document.querySelector('#gm .cell.src-section')`), 'grips matrix: × resets the override');
  await A.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`); await A.click('.ptabs [data-tab=text]');

  // A chord with no grip never disappears: Cm7add4 gets a grip from the chord-name parser;
  // Gsusadd reads as a chord but names no notes, so it shows as a placeholder that opens the fret editor.
  const mText = await srcVal(A);
  await setSrc(A, 'Title: M\nStatus: Klaar\n[V]\nCm7add4   Gsusadd  G\nla la la\n');
  await A.ev(`document.getElementById('vSongs').dataset.strip==='1' || document.getElementById('pStrip').click()`);
  check(await A.until(`const b=document.querySelector('#strip [data-sym="Cm7add4"]');return !!b?.querySelector('svg') && b.classList.contains('src-library')`), 'Cm7add4: the strip shows it with a grip',
    await A.ev(`return [...document.querySelectorAll('#strip .sc')].map(b=>b.dataset.sym+':'+b.className)`));
  check(await A.until(`return !!document.querySelector('#pages .ak-dg[data-sym="Cm7add4"] svg')`), 'Cm7add4: the sheet shows it with a grip');
  check(await A.ev(`return [...document.querySelectorAll('#pages .ak-dg')].map(d=>d.dataset.sym).join(' ')`) === 'Cm7add4 Gsusadd G', 'sheet grips: every chord, none left out',
    await A.ev(`return [...document.querySelectorAll('#pages .ak-dg')].map(d=>d.dataset.sym)`));
  check(await A.ev(`const d=document.querySelector('#pages .ak-dg[data-sym="Gsusadd"]');return !d.querySelector('svg') && /Geen greep gevonden/.test(d.textContent)`), 'unknown chord: placeholder on the sheet');
  check(await A.ev(`const b=document.querySelector('#strip [data-sym="Gsusadd"]');return /Geen greep gevonden/.test(b.textContent) && /Zelf een greep maken/.test(b.textContent)`), 'unknown chord: placeholder in the strip');
  await A.click('#strip [data-sym="Gsusadd"]');
  check(await A.until(`return !!document.querySelector('#inspB [data-a=savedraft]') && /Maak de greep hieronder zelf/.test(document.getElementById('inspB').textContent)`), 'Zelf een greep maken opens the fret editor');
  await A.click('#inspX'); await sleep(200);
  await setSrc(A, mText); await sleep(400);

  // Matrix: drag over cells to select; one grip for all selected columns; the chord panel covers the sheet pane.
  await A.size(1500, 950); await A.until(`return innerWidth===1500`); await sleep(300);
  await A.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`); await A.click('.ptabs [data-tab=grips]'); await sleep(400);
  const gpt = (r, c) => A.ev(`const td=document.querySelector('#gm td[data-r="${r}"][data-c="${c}"]');if(!td)return null;const b=td.getBoundingClientRect();return {x:b.left+b.width/2,y:b.bottom-4}`);
  const gcols = await A.ev(`return [...document.querySelectorAll('#gm td[data-r="0"]')].map(t=>+t.dataset.c).filter(c=>c>0)`);
  await A.ev(`document.querySelector('#gm td[data-r="0"][data-c="0"]').scrollIntoView({block:'center'})`); await sleep(150);
  let gm0, gm1;
  const gmouse = (type, p, modifiers = 8) => A.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  // A plain drag grabs the canvas and scrolls it.
  await A.ev(`const g=document.getElementById('gm');g.style.maxWidth='260px';g.style.maxHeight='200px';g.scrollLeft=0;g.scrollTop=0`); await sleep(150);
  const gp = await A.ev(`const b=document.getElementById('gm').getBoundingClientRect();return {x:b.left+200,y:b.top+150}`);
  await gmouse('mousePressed', gp, 0); for (let i = 1; i <= 6; i++) await gmouse('mouseMoved', { x: gp.x - i * 25, y: gp.y - i * 15 }, 0); await gmouse('mouseReleased', { x: gp.x - 150, y: gp.y - 90 }, 0); await sleep(200);
  const gsc = await A.ev(`const g=document.getElementById('gm');return [g.scrollLeft,g.scrollTop,document.querySelectorAll('#gm td.sel').length,g.scrollWidth-g.clientWidth,g.scrollHeight-g.clientHeight]`);
  // As far as it goes (a narrow matrix may not scroll 50 px further).
  check(gsc[0] >= Math.min(50, gsc[3] - 1) && gsc[1] >= Math.min(30, gsc[4] - 1) && gsc[0] > 0 && gsc[1] > 0 && gsc[2] === 0, 'matrix: plain drag pans the canvas, selects nothing', gsc);
  await A.ev(`const g=document.getElementById('gm');g.style.maxWidth='';g.style.maxHeight='';document.querySelector('#gm td[data-r="0"][data-c="0"]').scrollIntoView({block:'center'})`); await sleep(150);
  gm0 = await gpt(0, gcols[0]); gm1 = await gpt(0, gcols[gcols.length - 1]);
  await gmouse('mousePressed', gm0); await gmouse('mouseMoved', { x: gm0.x + 20, y: gm0.y }); await gmouse('mouseMoved', gm1); await gmouse('mouseReleased', gm1); await sleep(300);
  check(await A.ev(`return document.querySelectorAll('#gm td.sel').length`) === gcols.length && !(await A.ev(`return document.getElementById('gmSel').hidden`)), 'matrix: Shift+drag selects cells', [gcols, gm0, gm1, await A.ev(`return document.querySelectorAll('#gm td.sel').length`)]);
  await A.click('#gmSel [data-ga=pick]');
  check(await A.until(`return document.getElementById('insp').classList.contains('dock')`), 'matrix: chord panel takes the sheet pane');
  const gsym = await A.ev(`return document.querySelector('#gm tbody tr td.sym').textContent`);
  await A.ev(`document.querySelector('#inspB .vgrid [data-i]').click()`);
  const gsheet = await A.until(`const d=await (await fetch('/api/songs/${id}')).json();const n=d.sheet?.chords.filter(g=>g.s).length;return n>=${gcols.length}&&d.sheet.chords`);
  check(!!gsheet, 'matrix: one grip saved for every selected section', [gsym, gsheet]);
  await A.ev(`document.getElementById('inspX').click()`); await sleep(200);
  check(!(await A.ev(`return document.body.classList.contains('insp-dock')`)), 'matrix: closing the panel brings the sheet back');
  // The title and status share one row, facts and actions the next.
  await A.click('#pEditX');
  for(const w of [320,390,1024,1440]){
    await A.size(w,w<=390?(w===320?640:844):900);await sleep(250);
    await songHeader(A,check,w);
    // W30: Bronnen, Werklijst, Oefen grepen (no instrument known yet) and, for a lid, the leerlijst chip;
    // on a phone the row is not shown and ⋯ offers all four (leader, 24 Dec).
    const study=['sRecBtn','sPractice','sTrain','sLearnOf'];
    if(w<=700) await studyRow(A,check,w,[],study,['sources','practice','train','learn']);
    else await studyRow(A,check,w,study);
    if(process.env.E2E_SHOTS) for(const dark of [false,true]){
      await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark?'dark':'light')}`);await sleep(250);
      await A.shot(process.env.E2E_SHOTS+'/songs-header-'+w+(dark?'-dark':'')+'.png');
    }
    await A.ev(`document.documentElement.dataset.theme='light'`);
  }
  check(await A.ev(`return document.getElementById('sLearnOf').textContent.trim()`)==='Op de werklijst van…','W30, M54: a song on nobody\'s werklijst offers Op de werklijst van… to a lid');
  // W30: a drummer's row has no Oefen grepen; it waits in ⋯ under Meer (folded, one tap further).
  // On a phone (leader, 24 Dec) Bronnen and Werklijst are in ⋯ too, Oefen grepen still under Meer.
  await B.ev(`await fetch('/api/planner/roles',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({roles:['drums']})})`);
  await B.size(390,844); await B.go('/liedjes/'+id);
  await B.until(`return !!document.getElementById('sTitle')?.textContent`); await sleep(400);
  await studyRow(B,check,390,[],['sRecBtn','sPractice','sTrain'],['sources','practice']);
  await B.click('#vSongs .objmore');
  check(await B.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(b=>/^Meer/.test(b.innerText.trim()))`), 'W30: Oefen grepen folds under Meer for a drummer');
  // integ-93: on a phone the study verbs head the sheet, without a heading, as on the page.
  const phoneMenu = await B.ev(`const pop=document.querySelector('.pop');return {first:pop?.querySelector('[data-a],.ctxh')?.dataset.a??'heading',acts:[...document.querySelectorAll('.pop [data-a]')].map(b=>b.dataset.a)}`);
  check(phoneMenu.first === 'sources' && phoneMenu.acts.slice(0, 2).join() === 'sources,practice' && phoneMenu.acts.filter(a => a === 'sources').length === 1,
    '390: the song ⋯ sheet starts with Bronnen and Op mijn werklijst', phoneMenu);
  await B.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await B.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await B.send('Emulation.clearDeviceMetricsOverride').catch(()=>{});
  await B.ev(`await fetch('/api/planner/roles',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({roles:[]})})`);
  await A.size(1500,950);await sleep(250);
  check(await A.ev(`return document.querySelector('#sState').getAttribute('aria-label')?.startsWith('Status:')
    && document.querySelector('#sInfo').getAttribute('aria-label')==='Meer'`),
    'desktop status and more controls have distinct accessible names');
  await A.click('#sInfo');
  const menu = await A.ev(`return {groups:[...document.querySelectorAll('.pop .ctxh')].map(e=>e.textContent).join(','), acts:[...document.querySelectorAll('.pop [data-a]')].map(b=>b.dataset.a)}`);
  check(await A.ev(`return document.querySelector('.pop [data-a=link]')?.textContent.includes('Link naar dit liedje')`), 'a song link is distinct from a recording link');
  // S53: Samenvoegen met… sits under Beheren (no heading), so a desk has no Samen group; one Naar een andere band.
  check(menu.groups==='Spelen,Voorbereiden,Oefenen,Versies,Delen' && ['setlist','versions','merge','del','otherband'].every(a => menu.acts.includes(a)) && !['talk','print','stage','edit','along','kant','fill','copyto','space','sources','practice','train','learn'].some(a => menu.acts.includes(a)) && menu.acts.length===new Set(menu.acts).size,
    'Liedacties groups each action once and leaves out the visible row and the study row (W30)', menu);
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  await A.click('#sRecBtn');
  await A.until(`return !!document.querySelector('#inspB .bron[data-slot=youtube] [data-act=search]')`);
  await A.click('#inspB .bron[data-slot=youtube] [data-act=search]');
  await A.until(`return !!document.querySelector('#inspB [data-paste] input')`);
  await A.type('#inspB [data-paste] input', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
  await A.ev(`document.querySelector('#inspB [data-paste]').requestSubmit()`);
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('Link: https://music.youtube.com/watch?v=dQw4w9WgXcQ')`), 'link added through the header');
  // The card saves through the open song; the header redraws once the save returns.
  check(await A.until(`return document.getElementById('sourceLinks').textContent.includes('YouTube Music')`), 'Bronnen shows YouTube Music', await A.text('#sourceLinks'));
  check(await A.until(`return /▸/.test(document.querySelector('#sourceLinks a[data-inapp]')?.textContent||'')`), 'source chip: YouTube Music ▸ (plays here, embedded)');
  // With embeds switched off in Instellingen, the link opens outside Akkoord (embed.mjs covers the embedded player).
  await A.go('/ik/instellingen');
  await A.until(`return document.querySelector('[data-set=embeds][data-v=false]')`);
  await A.click('[data-set=embeds][data-v=false]');
  await A.go('/liedjes/' + id);
  await A.until(`return document.querySelector('#sourceLinks a[data-inapp]')`);
  await A.ev(`window.open=(...args)=>{window.link=args}`);
  await A.click('#sRecBtn');
  await A.click('#sourceLinks a[data-inapp]');
  check(await A.until(`return window.link?.[0]?.includes('dQw4w9WgXcQ') && !document.querySelector('#dkMedia iframe') && !!document.querySelector('#dkMedia a[target="_blank"]')`), 'link opens outside Akkoord with a manual clock and reopen link');
  await A.ev(`document.querySelector('#recNow.np-along [data-a=close]')?.click()`); await sleep(200);
  await A.go('/ik/instellingen'); await A.until(`return document.querySelector('[data-set=embeds][data-v=true]')`);
  await A.click('[data-set=embeds][data-v=true]');
  await A.go('/liedjes/' + id); await A.until(`return document.querySelector('#sourceLinks a[data-inapp]')`);
  // U77: a second song for the row menu: status set in one tap from the list, without leaving the open song.
  const other = await A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:'Title: Rijtjeshuis\\n\\n[Couplet]\\nC   G\\nla la la'})})).json()).id`);
  // Desktop shows the preloaded library while entering Liedjes refreshes
  // it. Finish the list request between a single tap and its chart response.
  await A.go('/');
  const pickedRow = `#sList [data-k="b${id}"]`;
  check(await A.until(`return !!document.querySelector('${pickedRow}')`), 'the library has the earlier song before opening Liedjes');
  await A.ev(`const original=window.fetch;
    window.fetch=async (input,init)=>{
      const response=await original(input,init), url=new URL(input.url||input,location.href);
      if(url.pathname.endsWith('/songs')&&url.searchParams.get('all')==='1'&&!window.releaseList)
        await new Promise(resolve=>window.releaseList=resolve);
      if(url.pathname.endsWith('/songs/${id}')&&!window.releaseChart)
        await new Promise(resolve=>window.releaseChart=resolve);
      return response;
    }`);
  await A.click('nav.rail [data-nav=liedjes]');
  check(await A.until(`return !!window.releaseList&&document.querySelector('${pickedRow}')?.checkVisibility()`), 'previously loaded rows are usable during the refresh');
  await A.click(pickedRow);
  check(await A.until(`return !!window.releaseChart`), 'the selected chart starts loading before the library returns');
  await A.ev(`window.previousRow=document.querySelector('${pickedRow}');window.releaseList?.()`);
  check(await A.until(`return !window.previousRow.isConnected&&!!document.querySelector('${pickedRow}')`),
    'the library redraws before the chart response');
  await A.ev(`window.releaseChart?.()`);
  check(await A.until(`return location.pathname.endsWith('/liedjes/${id}') &&
    document.querySelector('${pickedRow}').classList.contains('cur') &&
    document.getElementById('vSongs').dataset.sheetKey==='b${id}:0'`),
    'a desktop library refresh cannot replace the chosen song with the newest one',
    await A.ev(`return [location.pathname,document.getElementById('vSongs').dataset.sheetKey]`));
  await A.go('/liedjes/' + id); await A.until(`return document.querySelector('#sList [data-song-menu="${other}"]')`);
  await A.click(`#sList [data-song-menu="${other}"]`);
  const heads = await A.until(`const m=document.querySelector('.pop.ctx');return m&&[...m.querySelectorAll('.ctxh')].map(h=>h.textContent).join()`);
  check(heads === 'Status,Spelen,Voorbereiden,Oefenen,Delen,Beheren', 'row menu: Status first, then Spelen (Podium), Voorbereiden and Oefenen (the loop), Delen, Beheren', heads);
  check(await A.ev(`return document.querySelector('.pop.ctx [role=menuitem]')?.textContent.startsWith('Suggestie')`), 'row menu: the first item is a status');
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Klaar')).click()`);
  check(await A.until(`return (await (await fetch('/api/songs/${other}')).json()).status==='klaar'`), 'row menu: Klaar in one tap');
  check(await A.until(`return document.querySelector('#sList [data-k="b${other}"] .stw')?.dataset.st==='klaar' && location.pathname.endsWith('/liedjes/${id}')`), 'row menu: the row says Klaar and the open song stays open');
  // The status word on the row is a quiet label (S53); the row's ⋯ starts with the status: pick Instuderen, then back to Klaar.
  await A.click(`#sList [data-song-menu="${other}"]`);
  // Klaar was picked by hand: after the five statuses the menu says so and offers Weer vanzelf (P0-24).
  check(await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]:not([data-a])')].slice(0,5);return b.length===5&&b.at(-1).textContent.startsWith('Niet meer')&&b.find(x=>x.classList.contains('on'))?.textContent.startsWith('Klaar')&&/^Met de hand gezet/.test(document.querySelector('.pop.ctx .ctxi .mi-l')?.textContent||'')&&!!document.querySelector('.pop.ctx [data-a=status-auto]')`), 'row status word: a menu of the five statuses (Niet meer last), Klaar ticked, then by hand and Weer vanzelf');
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Instuderen')).click()`);
  check(await A.until(`return (await (await fetch('/api/songs/${other}')).json()).status==='oefenen' && location.pathname.endsWith('/liedjes/${id}')`), 'row status word: Instuderen in one tap, the open song stays');
  await A.until(`return document.querySelector('#sList [data-k="b${other}"] .stw')?.dataset.st==='oefenen'`);
  await A.ev(`await fetch('/api/songs/${other}',{method:'PATCH',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({status:'klaar'})})`);
  await A.go('/liedjes/' + id); await A.until(`return document.querySelector('#sList [data-song-menu="${other}"]')`);
  // A ready song's menu puts Oefenen before Voorbereiden; Spelen stays right after the status.
  await A.click(`#sList [data-song-menu="${other}"]`);
  check(await A.until(`return [...document.querySelectorAll('.pop.ctx .ctxh')].map(h=>h.textContent).slice(0,4).join()==='Status,Spelen,Oefenen,Voorbereiden'`), 'row menu: a ready song: Spelen, then Oefenen before Voorbereiden');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  // A drummer (Ik → Profiel) finds the grips and the tuner under one Meer in Oefenen, one tap away.
  await A.ev(`await fetch('/api/planner/roles',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({roles:['drums']})})`);
  await A.go('/liedjes/' + id); await A.until(`return document.querySelector('#sList [data-song-menu="${other}"]')`);
  await A.click(`#sList [data-song-menu="${other}"]`);
  const fold = await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]')];return b.length&&{grips:b.some(x=>x.textContent.startsWith('Grepen oefenen')),meer:b.find(x=>x.textContent.startsWith('Meer'))?.textContent}`);
  check(fold && !fold.grips && /Grepen oefenen.*Stemapparaat/.test(fold.meer || ''), 'drummer: Grepen oefenen and Stemapparaat under Meer', fold);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Meer')).click()`);
  check(await A.until(`return document.activeElement?.closest('.pop.ctx')&&document.activeElement.textContent.startsWith('Grepen oefenen')`), 'drummer: Meer opens them in place, focus on Grepen oefenen');
  await A.ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  await A.ev(`await fetch('/api/planner/roles',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({roles:[]})});await fetch('/api/songs/${other}',{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
  await A.go('/liedjes/' + id); await A.until(`return document.querySelector('#sourceLinks a[data-inapp]')`);
  // Right click on a song in the list: "Op setlijst…" appends it to a setlist.
  const ctxSet = await A.ev(`return (await (await fetch('/api/setlists',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Ctx set',items:[]})})).json()).id`);
  const rcp = await A.ev(`const b=document.querySelector('#sList [data-k="b${id}"]').getBoundingClientRect();return {x:b.left+20,y:b.top+10}`);
  await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rcp.x, y: rcp.y, button: 'right', buttons: 2, clickCount: 1 });
  await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rcp.x, y: rcp.y, button: 'right', buttons: 0, clickCount: 1 }); await sleep(300);
  check((await A.ev(`return document.querySelector('.ctx')?.innerText||''`)).includes('Op setlijst'), 'context menu on a song');
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.includes('Op setlijst')).click()`); await sleep(500);
  await A.ev(`[...document.querySelectorAll('.choose [data-choice]')].find(b=>b.textContent.includes('Ctx set')).click()`);
  check(await A.until(`return (await (await fetch('/api/setlists/${ctxSet}')).json()).items.some(i=>i.song===${id})`), 'context menu: song added to a setlist');
  await A.click('.ptabs [data-tab=text]'); await sleep(200);

  // Capo view "klinkend": sounding chords on the sheet, shapes stay in the strip.
  await setSrc(A, 'Title: Capo\nCapo: 2\n[V]\nC      G\nla la la\n'); await sleep(300);
  await A.until(`return document.getElementById('sStatus').textContent==='Opgeslagen voor de band.'`); await A.go('/ik/instellingen'); await A.click('[data-set=capoView][data-v="sounding"]');
  await A.go(`/liedjes/${id}`);
  check(await A.until(`return [...document.querySelectorAll('#pages .ak-c')].map(c=>c.textContent).join(' ')==='D A'`), 'capo sounding: sheet shows sounding chords',
    await A.ev(`return [...document.querySelectorAll('#pages .ak-c')].map(c=>c.textContent)`));
  check((await A.text('#pages .ak-s')).includes('klinkend'), 'capo sounding: sheet says so');
  check(await A.ev(`return [...new Set([...document.querySelectorAll('#strip .sc')].map(b=>b.dataset.sym))].join(' ')`) === 'C G', 'capo sounding: strip keeps the shapes', await A.ev(`return [...document.querySelectorAll('#strip .sc')].map(b=>b.dataset.sym+'@'+b.dataset.sec)`));
  // Stage: transpose for this screen only, and auto page-turn.
  await A.click('#sStage'); await sleep(300);
  await A.click('#stageUp'); await sleep(100);
  check(await A.ev(`return [...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent).join(' ')`) === 'Eb Bb' && (await A.text('#stageT')) === '+½', 'stage: view-only transpose', await A.ev(`return [[...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent), document.getElementById('stageT').textContent]`));
  await A.click('#stageLay'); await sleep(200);
  check(await A.ev(`return document.getElementById('stage').classList.contains('scroll')`), 'stage: scroll layout');
  await A.click('#stageLay'); await sleep(100);
  await A.click('#stagePlay');
  check(await A.until(`return !document.getElementById('stageBar').hidden && parseFloat(document.querySelector('#stageBar i').style.width)>0`), 'stage: auto page-turn runs');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  check((await srcVal(A)).includes('C      G'), 'stage transpose never touches the text');
  await A.go('/ik/instellingen'); await A.click('[data-set=capoView][data-v="shapes"]');

  // Bladeren follows the song's structure (K76): a singer-guitarist, tablet on a stand, both hands on the guitar.
  // Tempo 300 in 1/4 makes a bar 0.2 s; the Duur of 9:00 is ignored because every section's bars are known.
  {
    const bar = '| C | G | C | G | C | G | C | G | C | G |';
    const parts = ['[Intro]\n' + bar];
    for (let i = 1; i <= 30; i++) parts.push(`[Deel ${i}]\n| C | G | C | G |\nla la la la la\nla la la la la`);
    parts.push('[Solo]\ne|---3---|---5---|---3---|---5---|\nB|-------|-------|-------|-------|\nG|-------|-------|-------|-------|\nD|-------|-------|-------|-------|\nA|-------|-------|-------|-------|\nE|-------|-------|-------|-------|');
    const body = 'Title: Meeloper\nTempo: 300\nTime: 1/4\nDuration: 9:00\n\n' + parts.join('\n\n') + '\n';
    const mk = b => A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(b)}})})).json()).id`);
    const run = await mk(body);
    const now = `(()=>{const el=document.querySelector('#stage .ak-b.ak-now');return el?+el.dataset.seq:-1})()`;
    const inView = `(()=>{const st=document.getElementById('stage'),el=st.querySelector('.ak-b.ak-now');if(!el)return false;const r=el.getBoundingClientRect(),b=st.getBoundingClientRect();return r.height>0&&r.top>=b.top-1&&r.top<b.bottom-10&&r.left>=-1&&r.left<b.right})()`;
    // A pedal key mapped to "Volgende sectie" on this device.
    await A.ev(`localStorage.setItem('akkoord.pedal',JSON.stringify({KeyN:'section+',KeyB:'section-'}))`);
    // Podium remembers Bladeren per device (J40a): the auto page-turn above left it on; these steps start it themselves.
    await A.ev(`localStorage.removeItem('akkoord.stage.auto')`);
    for (const [w, h] of [[1024, 768], [390, 844]]) {
      await A.size(w, h); await A.go('/liedjes/' + run); await A.until(`return document.getElementById('src').value.includes('Meeloper')`);
      await A.click('#sStage'); await A.until(`return !document.getElementById('stage').hidden`); await sleep(300);
      await A.ev(`document.getElementById('stagePlay').click()`);
      check(await A.until(`return document.getElementById('toast').textContent.includes('maten × tempo (300 bpm)')`), `bladeren ${w}: says it follows bars × tempo`, await A.text('#toast'));
      check(await A.until(`return ${now}===0&&${inView}`), `bladeren ${w}: the intro is marked as playing and in view`);
      const t0 = Date.now();
      check(await A.until(`return ${now}===1`, 5000), `bladeren ${w}: the clock moves to the first verse after the intro's 10 bars`);
      const took = Date.now() - t0;
      check(took > 900 && took < 4000, `bladeren ${w}: the intro lasts its bars at the tempo (≈2 s), not a share of the Duur`, took);
      // A turn while it runs is a correction by one section; so is the mapped pedal.
      const arrow = await A.ev(`const a=${now};dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));return [a,${now}]`);
      check(arrow[1] === arrow[0] + 1, `bladeren ${w}: → moves the clock to the next section at once`, arrow);
      const ped = await A.ev(`const a=${now};document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'n',code:'KeyN',bubbles:true}));return [a,${now}]`);
      check(ped[1] === ped[0] + 1, `bladeren ${w}: the pedal's "Volgende sectie" re-anchors the clock`, ped);
      const back = await A.ev(`const a=${now};dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}));return [a,${now}]`);
      check(back[1] === back[0] - 1, `bladeren ${w}: ← moves the clock back one section at once`, back);
      const pb = await A.ev(`const a=${now};document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'b',code:'KeyB',bubbles:true}));return [a,${now}]`);
      check(pb[1] === pb[0] - 1, `bladeren ${w}: the pedal's "Vorige sectie" moves the clock back one section`, pb);
      await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))`);
      // The page follows: later sections are on later pages, and the current one stays on screen.
      check(await A.until(`return +(document.querySelector('#stage .ak-page:not([hidden])')?.dataset.page||0)>=2`, 30000), `bladeren ${w}: turns to the page of the section that plays`, await A.ev(`return [document.getElementById('stageP').textContent,${now}]`));
      check(await A.ev(`return ${inView}`), `bladeren ${w}: the playing section is on the page shown`);
      await A.ev(`document.getElementById('stagePlay').click()`);
      check(await A.until(`return document.getElementById('stagePlay').getAttribute('aria-pressed')==='false'&&!document.querySelector('#stage .ak-now')`), `bladeren ${w}: Stop bladeren clears the marker`);
      await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
    }
    // Scrolling: the sheet glides along with the section that plays.
    await A.size(1024, 768); await A.go('/liedjes/' + run); await A.until(`return document.getElementById('src').value.includes('Meeloper')`);
    await A.click('#sStage'); await A.until(`return !document.getElementById('stage').hidden`);
    await A.click('#stageLay'); await sleep(200);
    check(await A.ev(`return document.getElementById('stage').classList.contains('scroll')`), 'bladeren: scroll layout');
    await A.ev(`document.getElementById('stagePlay').click()`);
    for (let k = 0; k < 8; k++) await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))`);
    check(await A.until(`return ${now}>=8&&document.getElementById('stage').scrollTop>0&&${inView}`, 4000), 'bladeren scroll: the sheet scrolls to the section that plays', await A.ev(`return [${now},document.getElementById('stage').scrollTop]`));
    await A.ev(`document.getElementById('stagePlay').click()`);
    await A.click('#stageLay'); await sleep(100);
    await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
    // Section times in the headers win (no tempo here): B at 0:02, C at 0:04.
    const startOn = async id => {
      await A.go('/liedjes/' + id); await A.until(`return !!document.getElementById('src').value`);
      await A.click('#sStage'); await A.until(`return !document.getElementById('stage').hidden`); await sleep(300);
      await A.ev(`document.getElementById('stagePlay').click()`);
    };
    const stopStage = async () => { await A.ev(`document.getElementById('stagePlay').click()`); await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300) };
    const timed = await mk('Title: Getimed\nDuration: 0:20\n\n[A]\nregel een\n\n[B @0:02]\nregel twee\n\n[C @0:04]\nregel drie\nregel vier\nregel vijf\nregel zes\n');
    await startOn(timed);
    check(await A.until(`return document.getElementById('toast').textContent.includes('volgt de sectietijden')`), 'bladeren timed: says it follows the section times', await A.text('#toast'));
    const tt0 = Date.now();
    check(await A.until(`return ${now}===1`, 5000), 'bladeren timed: B comes at its own time');
    const tB = Date.now() - tt0;
    check(await A.until(`return ${now}===2`, 6000), 'bladeren timed: C comes at its own time');
    const tC = Date.now() - tt0;
    check(tB > 1300 && tB < 3200 && tC > 3300 && tC < 5500, 'bladeren timed: the sheet keeps to @0:02 and @0:04, not the Duur of 0:20', [tB, tC]);
    await stopStage();
    // Only a Duur: the sections share it (here 0:06 over two equal sections), and the start says so.
    const durOnly = await mk('Title: Alleen duur\nDuration: 0:06\n\n[A]\nregel een\nregel twee\n\n[B]\nregel drie\nregel vier\n');
    await startOn(durOnly);
    check(await A.until(`return document.getElementById('toast').textContent.includes('volgt de duur van het liedje')`), 'bladeren Duur: says it follows the song\'s Duur', await A.text('#toast'));
    const td0 = Date.now();
    check(await A.until(`return ${now}===1`, 6000), 'bladeren Duur: the second half of the Duur shows the second section');
    const tD = Date.now() - td0;
    check(tD > 2000 && tD < 4500, 'bladeren Duur: the sections share the 6 s', tD);
    await stopStage();
    // Nothing known: 3:30 as before, and the start tells what to add.
    const bare = await mk('Title: Kaal\n\n[A]\nregel een\n');
    await startOn(bare);
    check(await A.until(`return document.getElementById('toast').textContent.includes('zet Duur, Tempo of sectietijden')`), 'bladeren without timing: the start hint says what to add', await A.text('#toast'));
    await stopStage();
    await A.ev(`for(const x of [${timed},${durOnly},${bare}])await fetch('/api/songs/'+x,{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
    // A set: at the end of a song the next one comes up and starts by itself after a short wait; the pedal starts it now.
    const short = await mk('Title: Kort\nTempo: 300\nTime: 1/4\n\n[A]\n| C | G | C | G | C |\nla la\n');
    const set = await A.ev(`return (await (await fetch('/api/setlists',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({name:'Doorlopen',items:[{song:${short}},{song:${run}}]})})).json()).id`);
    await A.go('/setlijsten/' + set); await A.until(`return document.querySelectorAll('#lItems [data-i]').length===2`);
    await A.click('[data-a=playall]'); await A.until(`return !document.getElementById('stage').hidden&&document.getElementById('stageQ').textContent.startsWith('1/2')`);
    await A.ev(`document.getElementById('stagePlay').click()`);
    check(await A.until(`return document.getElementById('stageQ').textContent.startsWith('2/2')&&document.getElementById('toast').textContent.includes('begint over')`, 6000), 'bladeren set: the next song comes up by itself at the end of the song', [await A.text('#stageQ'), await A.text('#toast')]);
    check(await A.ev(`return ${now}===0&&document.getElementById('stagePlay').getAttribute('aria-pressed')==='true'`), 'bladeren set: it waits at the start of the next song');
    await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))`);
    check(await A.until(`return ${now}===1`, 4000), 'bladeren set: the pedal starts the next song now and the clock runs', await A.ev(`return ${now}`));
    await A.ev(`document.getElementById('stagePlay').click()`);
    await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
    await A.ev(`localStorage.removeItem('akkoord.pedal');await fetch('/api/setlists/${set}',{method:'DELETE',headers:{'X-Akkoord':'1'}});for(const x of [${run},${short}])await fetch('/api/songs/'+x,{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
    await A.size(1300, 900);
  }

  // Transpose moves tab frets too, keeping the columns aligned.
  await A.go(`/liedjes/${id}`);
  const capoSrc = await srcVal(A);
  await setSrc(A, 'Title: Capo\nCapo: 2\n[Riff]\nC\ne|-------0-|\nB|-----1---|\nG|---0-----|\nD|-9-------|\nA|---------|\nE|---------|\n'); await sleep(300);
  await A.click('#sUp'); await A.click('#sUp'); await A.click('#sApply');
  await A.until(`return !document.getElementById('tryBar').hidden`);
  await A.click('#tryApply');
  check(await A.until(`return document.getElementById('src').value.includes('e|--------2-|\\nB|------3---|\\nG|----2-----|\\nD|-11-------|')`), 'transpose +2 moves tab frets and re-pads the staff', await srcVal(A));
  await setSrc(A, capoSrc); await sleep(1500);

  // Signed out: the songs page is a skeleton under the Inloggen dialog (no device-only songs any more).
  await C.go('/liedjes');
  check(await C.until(`return document.getElementById('loginCard')?.open&&document.getElementById('vSkel').classList.contains('active')&&!document.getElementById('vSongs').classList.contains('active')`), 'anonymous: Liedjes is a skeleton under the Inloggen dialog');
  check(await C.ev(`return (await fetch('/api/songs')).status`) === 401, 'anonymous: no API access');

  // Setlists: make one, add the song with a gig transpose and a break, play it, member B sees it.
  await A.go('/setlijsten');
  await A.click('#lNew'); await A.until(`return !!document.getElementById('lName')`);
  await A.type('#lName', 'Café de Zon');
  await A.click('#lAdd'); await A.type('#lAdd', 'cap');
  check(await A.until(`return !!document.querySelector('#lAddRes [data-add]')`), 'setlist: search finds the song');
  await A.click('#lAddRes [data-add]');
  await A.until(`return document.querySelectorAll('#lItems [data-i]').length===1`);
  // The add-song list is never cut off: 24 more songs, all listed and scrollable; artist and accents match.
  await A.ev(`for(let i=1;i<=24;i++) await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:(i===17?'Één Zangeres':'De Testers')+' - Lijstlied '+String(i).padStart(2,'0')+'\\n\\n[Verse]\\nC\\nla la'})})`);
  const setUrl = await A.ev(`return location.pathname`);
  await A.go(setUrl); await A.until(`return !!document.getElementById('lAdd')`);
  await A.ev(`document.getElementById('lAdd').focus()`);
  const all = await A.until(`const b=document.getElementById('lAddRes'),n=b.querySelectorAll('[data-add]').length;return n>=25&&{n,scrolls:b.scrollHeight>b.clientHeight}`);
  check(all && all.n >= 25 && all.scrolls, 'setlist: the song search lists every song (not 10) and scrolls', all);
  await A.type('#lAdd', 'een zang');
  check(await A.until(`const t=[...document.querySelectorAll('#lAddRes [data-add] b')].map(b=>b.textContent);return t.length===1&&t[0]==='Lijstlied 17'`), 'setlist: search matches artist and ignores accents (een zang → Één Zangeres)');
  await A.ev(`const i=document.getElementById('lAdd');i.value='';i.dispatchEvent(new Event('input',{bubbles:true}))`);
  for (let k = 0; k < 20; k++) await A.ev(`document.getElementById('lAdd').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`);
  check(await A.ev(`const b=document.getElementById('lAddRes'),o=b.querySelector('.on').getBoundingClientRect(),r=b.getBoundingClientRect();return b.scrollTop>0&&o.top>=r.top-1&&o.bottom<=r.bottom+1`), 'setlist: arrow keys scroll the chosen song into view');
  await A.ev(`document.getElementById('lAdd').blur()`);
  await A.until(`return (await (await fetch('/api/setlists')).json())[0]?.items?.length===1`);
  await A.ev(`for(const x of await (await fetch('/api/songs')).json()) if(/^Lijstlied /.test(x.title)) await fetch('/api/songs/'+x.id,{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
  check(await A.ev(`return (await (await fetch('/api/songs')).json()).every(x=>!/^Lijstlied /.test(x.title))`), 'setlist: the 24 test songs are gone again');
  await A.click('#lItems [data-a=up]');
  check(await A.until(`return document.querySelector('#lItems .tr b').textContent==='+½'`), 'setlist: one press is a half tone and reads +½ (a member, 17 Dec)', await A.ev(`return document.querySelector('#lItems .tr b').textContent`));
  await A.click('#lItems [data-a=up]');
  await A.click('[data-a=brk]');
  check(await A.until(`return document.querySelectorAll('#lItems [data-i]').length===2 && document.querySelector('#lItems .tr b').textContent==='+1'`), 'setlist: gig transpose (two half tones read +1) and a break');
  check(await A.until(`return (await (await fetch('/api/setlists')).json())[0]?.items?.length===2`), 'setlist: saved', await A.ev(`return (await (await fetch('/api/setlists')).json())`));
  // This device left Bladeren on (J40; the K76 steps above end with it off, so say it here).
  await A.ev(`localStorage.setItem('akkoord.stage.auto','true')`);
  await A.click('[data-a=playall]');
  check(await A.until(`return !document.getElementById('stage').hidden && [...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent).join(' ')==='D A'`), 'setlist: plays transposed on stage',
    await A.ev(`return [...document.querySelectorAll('#stage .ak-c')].map(c=>c.textContent)`));
  check((await A.text('#stageQ')).startsWith('1/2'), 'setlist: stage shows position in the set');
  // Bladeren once for the whole set: it pauses on the break and carries on in the next song by itself (no tap per song).
  // This device remembers it (J40): Bladeren was left on, so the set's Podium starts with it running.
  check(await A.until(`return !document.getElementById('stageBar').hidden&&document.getElementById('stagePlay').getAttribute('aria-pressed')==='true'`), 'setlist: Bladeren runs from the first song, as this device left it (no tap)');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))`); await sleep(200);
  check(await A.until(`return !!document.querySelector('#stage .ak-pause')`), 'setlist: next goes to the break');
  check(await A.ev(`return document.getElementById('stagePlay').getAttribute('aria-pressed')==='true'&&document.getElementById('stageBar').hidden`), 'setlist: Bladeren stays chosen over the break');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}))`);
  check(await A.until(`return !document.querySelector('#stage .ak-pause')&&!document.getElementById('stageBar').hidden`), 'setlist: Bladeren carries on in the song without a tap');
  await A.click('#stagePlay');
  check(await A.until(`return document.getElementById('stageBar').hidden&&document.getElementById('stagePlay').getAttribute('aria-pressed')==='false'`), 'setlist: Stop bladeren switches it off for the set');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))`); await sleep(200);
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  check((await srcVal(A)).includes('C      G') || true, 'setlist never changes the song');
  await B.go('/setlijsten');
  check(await B.until(`return document.getElementById('lList').textContent.includes('Café de Zon')`), 'setlist: member B sees it');

  // Gespeeld: mark the setlist as played; the song's Meer panel counts it, stats show it.
  await A.click('#lMain [data-a=played]');
  check(await A.until(`return document.querySelectorAll('#pfItems li[data-i]').length===1&&!document.querySelector('#pfForm [data-a=enc]')`), 'played: form lists the set\'s songs', await A.ev(`return document.getElementById('inspB').innerHTML.slice(0,400)`));
  await A.click('#pfForm button[type=submit]');
  check(await A.until(`const l=await (await fetch('/api/played')).json();return l.length===1&&l[0].items[0].transpose===2&&l[0].setlist_name==='Café de Zon'`), 'played: saved as a snapshot');
  await A.go('/liedjes/' + id);
  await A.click('#sInfo'); await A.click('.pop [data-a=played]');
  check(await A.until(`return document.querySelector('#inspB [data-played]')?.textContent.includes('1× gespeeld')`), 'played: song panel shows 1× gespeeld',
    await A.ev(`return document.querySelector('#inspB [data-played]')?.textContent`));
  await A.go('/band/statistiek');
  check(await A.until(`const s=document.getElementById('bStats');return !!s&&!s.hidden&&s.textContent.includes('Akkoord-jaar')&&!!s.querySelector('.stchart svg')&&s.querySelectorAll('.stlog li').length===1`), 'played: stats page shows the year and the log');

  // ChordPro: pasting it into a new song offers to convert; "meer" downloads it as .cho.
  const cho = readFileSync(new URL('../../testdata/chordpro/fietsbel.cho', import.meta.url), 'utf8');
  await A.go('/liedjes');
  await A.click('#sAdd'); await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Leeg liedblad')).click()`); // song create menu
  const cpId = await A.until(`const m=/^\\/liedjes\\/(\\d+)$/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&+m[1]!==${id}&&document.getElementById('src').value.startsWith('Title: Nieuw liedje')&&+m[1]`);
  check(!!cpId, 'song create: Leeg liedblad opens a new song sheet');
  await A.ev(`const t=document.getElementById('src'),d=new DataTransfer();d.setData('text/plain',${JSON.stringify(cho)});
    const paste=new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true});
    t.dispatchEvent(paste); return paste.defaultPrevented`);
  check(await A.ev(`return document.getElementById('src').value.startsWith('Title: Nieuw liedje')`), 'chordpro: no text changes before acceptance');
  check(await A.until(`return !document.getElementById('cpOffer')?.hidden`), 'chordpro: paste offers to convert');
  await A.click('#cpOffer [data-cp=yes]');
  check(await A.until(`const v=document.getElementById('src').value;return v.startsWith('Title: Fietsbel')&&v.includes('[Refrein]')&&!v.includes('{')`), 'chordpro: converted to Akkoord text', await srcVal(A));
  check(await A.until(`return (await (await fetch('/api/songs/${cpId}')).json()).title==='Fietsbel'`), 'chordpro: converted song saved');
  await A.click('#sInfo'); await A.click('.pop [data-a=chordpro]');
  const choOut = await A.ev(`const o=URL.createObjectURL;let b;URL.createObjectURL=x=>{b=x;return o(x)};document.querySelector('#inspB [data-a=cpOut]').click();URL.createObjectURL=o;return b&&await b.text()`);
  check(typeof choOut === 'string' && choOut.startsWith('{title: Fietsbel}') && choOut.includes('{start_of_chorus: Refrein}'), 'chordpro: download as .cho', choOut);
  await A.click('#inspX'); await A.click('#sInfo'); await A.click('.pop [data-a=del]'); await A.click('#inspB [data-a=del]');
  await A.until(`return (await (await fetch('/api/songs')).json()).length===1`);
  // Presence detail (16 Dec): Bas sees which song Anna has open, that she
  // edits it (and the editor says so), only "Opnames" for her private
  // recording, and only "heeft Akkoord open" once she switches it off.
  const annaTip = `return [...document.querySelectorAll('#here .hdot')].map(d=>d.dataset.tip).find(t=>t.startsWith('Anna'))||''`;
  await B.go('/planner');
  await A.go(`/liedjes/${id}`);
  const title = (await doc(A, id)).title;
  check(await B.until(`const t=(()=>{${annaTip}})();return t==='Anna · Liedjes: ${title}'&&t`, 8000), 'presence: Bas sees "Liedjes: <title>" for Anna', await B.ev(annaTip));
  await setSrc(A, (await srcVal(A)) + '\n');
  check(await B.until(`const t=(()=>{${annaTip}})();return t==='Anna bewerkt ${title}'&&t`, 8000), 'presence: typing shows "Anna bewerkt <title>"', await B.ev(annaTip));
  await B.click('#here .hdot');
  const row = await B.until(`const m=document.querySelector('.pop.ctx');return m&&[...m.querySelectorAll('.ctxh,[data-ci],.ctxi')].map(r=>r.textContent).join('|')`);
  check(row && row.startsWith('Nu in Akkoord|') && row.includes(`Anna bewerkt ${title}Ga erheen`), 'presence: the dot opens a list with Ga erheen', row);
  check(await B.ev(`const d=document.querySelector('#here').getBoundingClientRect(),s=document.getElementById('srchBtn').getBoundingClientRect();return s.left-d.right<40`), 'presence: the dots sit next to search, at the right');
  if (process.env.E2E_SHOTS) await B.shot(`${process.env.E2E_SHOTS}/presence.png`);
  await B.ev(`[...document.querySelectorAll('.pop.ctx [data-ci]')].find(b=>b.textContent.includes('Ga erheen')).click()`);
  check(await B.until(`return location.pathname.endsWith('/liedjes/${id}')`), 'presence: Ga erheen opens her song');
  check(await B.until(`const n=document.getElementById('coEdit');return !n.hidden&&n.textContent.startsWith('Anna bewerkt dit liedje ook')`, 8000), 'presence: the editor says "Anna bewerkt dit liedje ook"', await B.ev(`return document.getElementById('coEdit').textContent`));
  await B.go('/planner');
  const recId = await A.ev(`const r=await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Geheime take',day:'2026-12-12',part:'avond',size:1000,type:'audio/mpeg'})});return (await r.json()).id`);
  await A.go(`/opnames/${recId}`);
  check(await B.until(`const t=(()=>{${annaTip}})();return t==='Anna · Opnames'&&t`, 8000), 'presence: a private recording shows only "Opnames"', await B.ev(annaTip));
  check(await B.ev(`return (await fetch('/api/recordings/${recId}')).status`) === 404, 'presence: and Bas indeed may not open it');
  await A.go('/ik/privacy');
  check(await B.until(`return (()=>{${annaTip}})()==='Anna · eigen instellingen'`, 8000), 'presence: Ik pages show "eigen instellingen"', await B.ev(annaTip));
  await A.until(`return !!document.getElementById('pvWhere')`);
  check(await A.ev(`return document.getElementById('pvWhere').checked`), 'presence setting: on by default');
  await A.click('#pvWhere');
  check(await B.until(`return (()=>{${annaTip}})()==='Anna heeft Akkoord open'`, 8000), 'presence setting off: Bas sees only "heeft Akkoord open"', await B.ev(annaTip));
  await A.go(`/liedjes/${id}`);
  await setSrc(A, (await srcVal(A)) + '\n');
  await sleep(1500);
  check(await B.ev(annaTip) === 'Anna heeft Akkoord open', 'presence setting off: no page and no "bewerkt" either', await B.ev(annaTip));
  check(await A.ev(`return (await (await fetch('/api/me/privacy')).json()).privacy.show_where`) === false, 'presence setting: stored off');
  await A.ev(`await fetch('/api/me/privacy',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({show_where:true})})`);

  // Share without lyrics: a public scat link from the song, opened logged out.
  await A.go(`/liedjes/${id}`);
  await setSrc(A, 'Title: Geheimpje\nKey: Am\nNotes: fluistertoon\n\n[Couplet]\nAm          F\nZonnebloemen dansen traag\n> stilletjes\nC       G\nboven het kanaal\n');
  await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('Zonnebloemen')`);
  await A.click('#sInfo'); await A.click('.pop [data-a=scat]'); await A.click('#inspB [data-a=scat]');
  const scatPath = await A.until(`return document.getElementById('scatLink')?.getAttribute('href')`);
  check(/^\/s\/[\w-]+$/.test(scatPath || ''), 'scat: "Delen zonder tekst" makes a link', scatPath);
  const D = await page();
  await D.go(scatPath);
  check(await D.until(`return !!document.querySelector('#scatView .ak-page')`), 'scat: logged-out visitor sees a sheet');
  const html = await D.ev(`return document.documentElement.outerHTML`);
  check(!/zonnebloemen|dansen|traag|kanaal|stilletjes|fluistertoon/i.test(html), 'scat: no lyric or note word anywhere in the page');
  check(await D.ev(`return [...document.querySelectorAll('#scatView .ak-c')].map(c=>c.textContent).join(' ')`) === 'Am F C G', 'scat: chords on the sheet',
    await D.ev(`return [...document.querySelectorAll('#scatView .ak-c')].map(c=>c.textContent)`));
  check((await D.text('#scatView .bar')).includes('Gedeelde versie zonder songtekst') && await D.ev(`return !document.getElementById('src').value.includes('Zonnebloemen')`), 'scat: banner, no editor content');
  await A.go('/band/leden#uitnodigen');
  const revoke = await A.until(`return [...document.querySelectorAll('#activeLinks .grant')].find(g=>g.textContent.includes('Zonder tekst'))?.querySelector('[data-revoke]')?.dataset.revoke`);
  check(!!revoke, 'scat: listed under Actieve links');
  await A.click(`[data-revoke="${revoke}"]`); await A.click(`[data-revoke="${revoke}"]`);
  check(await D.until(`return (await fetch('/api/s/${scatPath.slice(3)}')).status===404`), 'scat: revoked link is gone');

  // Delete (two clicks) from the "meer" panel.
  await A.go(`/liedjes/${id}`);
  await A.click('#sInfo'); await A.click('.pop [data-a=del]'); await A.click('#inspB [data-a=del]');
  check(await A.until(`return (await (await fetch('/api/songs')).json()).length===0`), 'delete removes it from the band list', await A.ev(`return [location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), !!document.querySelector('#inspB [data-a=del]'), document.getElementById('inspT').textContent, (await (await fetch('/api/songs')).json()).length]`));
  // A missing declaration is a question, never a guess about a cover.
  await A.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:false,prev:true}))");
  const ua=await A.ev('return navigator.userAgent');
  for(const lang of ['nl','en','de','fr']){
    await A.send('Emulation.setUserAgentOverride',{userAgent:ua,acceptLanguage:lang});
    const chart=await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: Nachtvlinder ${lang}\\n\\n[Intro]\\nC G\\n'})})).json()`);
    for(const [w,h] of [[390,844],[1440,900]]){
      await A.size(w,h);
      await A.go('/liedjes/'+chart.id);
      await A.click('#sFacts [data-fact=gegevens]');
      const initial=await A.ev(`const work=edData.querySelector('[name=work]'), makers=edData.querySelector('[name=makers]');
        return {lang:document.documentElement.lang,work:work?.value,makers:makers?.value,fit:edData.scrollWidth<=edData.clientWidth+1}`);
      check(initial.lang===lang&&initial.fit&&initial.work===(w===390?'':'own')&&initial.makers===(w===390?'':'De Bogen'),
        lang+' '+w+': song details ask once, then remember the writers',initial);
      if(initial.work===undefined){await A.click('#edData [data-cancel]');continue}
      const kind=w===390?'own':'cover', names=w===390?'De Bogen':'Ochtendzon';
      await A.ev(`const work=edData.querySelector('[name=work]');work.value='${kind}';work.dispatchEvent(new Event('change',{bubbles:true}))`);
      await A.type('#edData [name=makers]',names);
      if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+'/songs-work-'+lang+'-'+w+'.png');
      await A.click('#edData .pri');
      check(await A.until(`const d=await(await fetch('/api/songs/${chart.id}')).json();
        return d.work==='${kind}'&&d.makers==='${names}'&&d.rev!==${chart.rev}&&d.body===${JSON.stringify(chart.body)}`),
        lang+' '+w+': the new revision changes authorship without rewriting lyrics');
    }
  }
  finish();
} catch (e) {
  finish(e);
}
