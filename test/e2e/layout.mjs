// T08. Original charts only. Check both the rendered preview and the actual
// print tree, including off-screen pages that a screenshot would miss.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const sizes = [[1440,900], [1024,768], [390,844]];
const staff = Array.from('eBGDAE', (s,i) => s+'|'+('--'+i+'--3--5---').repeat(6)+'|').join('\n');
// A drawn staff: chords above, palm mute, hammer-on, bend, slide, mute, vibrato, two bars per line.
const riff = ['   D5'+' '.repeat(20)+'C5',
  '     PM------',
  'e|---------------------|---------------------|---------------------|',
  'B|---------------------|---------------------|-------8b10r8--------|',
  'G|---------------------|-------5h7-----------|-----7/9-------------|',
  'D|-7-----7-----7---7---|-5-----5-----5---5---|-7---------7~~~------|',
  'A|-5---x-5-----5---5---|-3---x-3-----3---3---|-5---x-----5---------|',
  'E|---------------------|---------------------|---------------------|'].join('\n');
const verse = 'C     G\nKoffie op de trap\nF     C\nDe stoelen staan al klaar\n';
const charts = [
  { title:'Een trap', music:'[Intro]\nC F G C\n', chords:4 },
  { title:'Ver gezicht', music:'[Regel]\nC          F                              Am                 G\nWe kijken vanaf deze brug naar de schepen aan de kade en blijven zitten tot de laatste vrachtboot vertrekt\n', chords:4 },
  { title:'Hele nacht', music:'[Lang]\n'+Array.from({length:60}, (_,i)=>'C       F\nWij tellen tot '+(i+1)+' in de nacht\n').join(''), chords:120 },
  { title:'Zes snaren', music:'[Solo]\n'+(staff+'\n').repeat(16), chords:0, tabs:96 },
  { title:'Eigen riff', music:'[Riff]\n'+riff+'\n\n[Los]\ne|--3--0--|\n', chords:2, tabs:8 },
  { title:'Terug naar af', music:'[Intro]\nC F G\n[Couplet]\n'+verse.repeat(4)+'[Refrein]\n'+verse.repeat(2)+'[Uit]\nC G C\n', chords:30 },
];

const p = await page(base);
const post = (url, value) => p.ev(`const r=await fetch('${url}',{method:'POST',
  headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(value)})});
  if (!r.ok) throw Error(await r.text());return (await r.json()).id`);
async function shot(name) {
  if (process.env.E2E_SHOTS) await p.shot(process.env.E2E_SHOTS+'/layout-'+name+'.png');
}
async function resize(w,h) {
  await p.size(w,h);
  await sleep(280);
}
async function open(c) {
  await p.go('/liedjes/'+c.id);
  if (!await p.until(`return document.querySelector('#pages .ak-t')?.textContent===${JSON.stringify(c.title)}`))
    throw Error('Missing sheet: '+c.title);
  await p.ev("await document.fonts.ready");
}

// A page may be hidden, scaled or part of the print-only container. Measure
// a copy at its native sheet size to compare the actual row and page boxes.
async function inspect(target,c) {
  const doc = await p.ev(`const root=document.querySelector('${target}');
    const tmp=document.createElement('div');
    tmp.style.cssText='position:fixed;top:0;left:0;visibility:hidden;pointer-events:none';
    for (const page of root.querySelectorAll('.ak-page')) {
      const o=page.cloneNode(true);
      o.hidden=false; o.style.transform='none'; o.style.translate='none';
      tmp.append(o);
    }
    document.body.append(tmp);
    const pages=[...tmp.children].map(o=>{
      const r=o.getBoundingClientRect(), blocks=[...o.querySelectorAll('.ak-b')];
      const b=blocks.map(el=>el.getBoundingClientRect());
      return {
        blocks:b.length,
        fill:Math.round(100*Math.max(0,...b.map(x=>x.bottom-r.top))/r.height),
        crop:b.some(x=>x.bottom>r.bottom+1 || x.right>r.right+1 || x.left<r.left-1 || x.top<r.top-1),
        wide:[...o.querySelectorAll('.ak-cl,.ak-ly,.ak-tb')].filter(el=>el.scrollWidth>el.clientWidth+1).length,
        staff:blocks.every(el=>el.querySelectorAll('.ak-st:not(.ak-pm)').length%6===0)
      }
    });
    const data={pages,chords:tmp.querySelectorAll('.ak-b .ak-c').length,tabs:tmp.querySelectorAll('.ak-tb[data-r]').length,
      lines:tmp.querySelectorAll('.ak-ly[data-k]').length};
    tmp.remove();return data`);
  check(doc.chords===c.chords && doc.tabs===(c.tabs||0) && (c.chords!==120 || doc.lines===60),
    c.title+' '+target+' retains all anchors and strings',doc);
  check(doc.pages.length && doc.pages.every(x=>x.blocks && !x.crop && !x.wide && x.staff),
    c.title+' '+target+' keeps content on the page and tab staves together',doc);
  if (c.chords===120 || c.tabs>=96) check(doc.pages[0].fill>=50, c.title+' '+target+' uses the opening page',doc);
}

async function endOfStage(label, set=false) {
  await p.ev(`const s=document.getElementById('stage');
    if(s.classList.contains('scroll')) s.scrollTop=s.scrollHeight;
    else document.querySelector('#stageDots:not([hidden]) button:last-of-type')?.click()`);
  const result = await p.until(`const s=document.getElementById('stage');
    if (s.classList.contains('moving')) return;
    const page=s.querySelector('.ak-page:last-child:not([hidden])');
    if (!page) return;
    const line=page.querySelector('.ak-b:last-of-type > div:last-child')?.getBoundingClientRect();
    const box=id=>document.getElementById(id).getBoundingClientRect();
    const nav=box('stageNav'), x=box('stageX'), clock=box('stageClock'), next=box('stageNext');
    const stage=box('stage');
    return {w:innerWidth, scroll:s.classList.contains('scroll'), bottom:line?.bottom, top:line?.top,
      clear:line && line.bottom<=Math.min(nav.top,stage.bottom)+1 && line.top>=stage.top-1,
      tools:nav.left>=-1 && nav.right<=innerWidth+1 && nav.bottom<=innerHeight+1 && x.width>0 &&
        !!document.elementFromPoint(x.x+x.width/2,x.y+x.height/2)?.closest('#stageX'),
      cues:clock.width>0 && next.width>0 && Math.max(clock.bottom,next.bottom)<=stage.top+1 &&
        (clock.right<=next.left+1 || clock.bottom<=next.top+1) && next.right<=innerWidth+1 &&
        document.getElementById('stageNext').textContent.includes('Een trap')
    }`,2000);
  check(result?.clear && result?.tools, label+' final line above reachable controls', result);
  if (set) check(result?.cues, label+' clock and upcoming song stay out of the music',result);
  return result;
}

try {
  await p.join(invite,'Max');
  await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await resize(...sizes[0]);
  for (const c of charts) c.id=await post('/api/songs',{body:'Title: '+c.title+'\nKey: C\nDuration: 3:10\n\n'+c.music});
  const set=await post('/api/setlists',{name:'Op de kade',items:[{song:charts[2].id},{song:charts[0].id}]});
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  for (const c of charts) {
    await open(c);
    await inspect('#pages',c);
    await p.ev("window.print=()=>{};document.getElementById('sPrint').click()");
    await inspect('#print',c);
    if(c.chords===120) {
      await p.click('#pOptions');
      await p.click('.pctl [data-sv=paper]');
      check(await p.until("return !document.querySelector('#pages.screen') && document.querySelector('#pages .ak-ly')?.offsetWidth>0"),'paper preview is visible');
      await shot('print-1440');
      await p.click('.pctl [data-sv=screen]');
      await p.click('#pOptions');
      await p.until("return !!document.querySelector('#pages.screen')");
    }
    await p.click('#sStage');
    await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-page')");
    await inspect('#stage',c);
    await endOfStage(c.title);
    if(c.tabs>=96) await shot('tabs-1440');
    await p.click('#stageX');
    await p.until("return document.getElementById('stage').hidden");
  }

  // A typed staff is drawn: string lines, frets, bars across the staff and
  // its techniques, with the original lines as the text alternative. A lone
  // line stays text. At 390 the stage wraps it at a bar instead of scrolling.
  const riffChart = charts.find(c=>c.title==='Eigen riff');
  await open(riffChart);
  for (const [w,h] of [[1440,900],[390,844]]) for (const t of ['light','dark']) {
    await resize(w,h);
    await p.ev(`document.documentElement.dataset.theme='${t}'`);
    await sleep(200);
    const st = await p.until(`const rows=[...document.querySelectorAll('#pages .ak-st')];
      if(rows.length<7) return;
      const src=${JSON.stringify(riff.split('\n').slice(1))};
      const page=document.querySelector('#pages .ak-page');
      return {rows:rows.length, strings:rows[1].querySelectorAll('.ak-sl').length, frets:document.querySelectorAll('#pages .ak-sf').length,
        bars:document.querySelectorAll('#pages .ak-sb').length, arcs:document.querySelectorAll('#pages .ak-sc').length,
        mutes:document.querySelectorAll('#pages .ak-sx').length, pm:!!document.querySelector('#pages .ak-sa'),
        alt:rows.filter(r=>r.dataset.r).map(r=>r.querySelector('.ak-sr').textContent).join('\n')===src.join('\n'),
        lone:[...document.querySelectorAll('#pages .ak-tb:not(.ak-st)')].map(r=>r.textContent).join(),
        chordOver:(()=>{const c=document.querySelector('#pages .ak-cl .ak-c'), f=Math.min(...[...document.querySelectorAll('#pages .ak-sf')].map(x=>x.getBoundingClientRect().left));
          return c ? Math.round(c.getBoundingClientRect().left-f) : null})(),
        wide:[...document.querySelectorAll('#pages .ak-st,#pages .ak-cl')].filter(el=>el.scrollWidth>el.clientWidth+1).length,
        side:document.getElementById('pages').scrollWidth>document.getElementById('pages').clientWidth+1}`, 4000);
    check(st && st.strings>=1 && st.frets>=30 && st.bars>=20 && st.arcs>=4 && st.mutes>=3 && st.pm && st.alt,
      'a typed staff is drawn with strings, frets, bars and techniques at '+w+' '+t, st);
    check(st?.lone==='e|--3--0--|', 'a lone staff-like line stays text', st?.lone);
    check(st && !st.wide && !st.side && Math.abs(st.chordOver ?? 99) <= 2, 'the chord above sits over its note and nothing scrolls sideways at '+w, st);
    await shot('staff-'+w+'-'+t);
    await p.click('#sStage');
    await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-st')");
    await sleep(300);
    const sg = await p.ev(`const s=document.getElementById('stage'), rows=[...s.querySelectorAll('.ak-page:not([hidden]) .ak-st')];
      return {rows:rows.length, pieces:rows.filter(r=>!r.dataset.r).length,
        wide:rows.filter(el=>el.scrollWidth>el.clientWidth+1).length, side:s.scrollWidth>s.clientWidth+1}`);
    check(sg.rows>=7 && !sg.wide && !sg.side && (w>400 || sg.pieces>=6), 'the stage draws the staff and wraps it at a bar at '+w+' '+t, sg);
    await shot('staff-stage-'+w+'-'+t);
    await p.click('#stageX');
    await p.until("return document.getElementById('stage').hidden");
  }
  await p.ev(`delete document.documentElement.dataset.theme`);
  await resize(...sizes[0]);
  await open(charts[0]);

  // A desktop monitor does not imply a landscape preview. Narrow and widen
  // the editor using the same keyboard separator exposed to the musician.
  await p.click('#pEdit');
  await p.ev("for(let i=0;i<5;i++)document.getElementById('split').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))");
  check(await p.until(`const b=document.getElementById('pages');
    return b.clientWidth>0 && b.clientWidth<410 && b.classList.contains('scroll') &&
      b.scrollWidth<=b.clientWidth+1 && document.getElementById('pLayout').value==='auto'`),'Auto flows in a narrow pane on a wide desktop');
  await p.click('#pOptions');
  check(await p.until(`const box=document.querySelector('.pinfo'), r=box.getBoundingClientRect();
    return ['pLayout','pOptions'].every(id=>{const b=document.getElementById(id).getBoundingClientRect();
      return b.width && b.left>=r.left-1 && b.right<=r.right+1 && b.bottom<=innerHeight})`),'layout toolbar fits the narrow pane');
  await shot('pane-1440');
  await p.click('#pOptions');
  await p.click('#pEditX');
  check(await p.until("return !!document.querySelector('#pages.screen:not(.scroll)')"),'Auto returns to pages when the pane expands');

  await p.go('/setlijsten/'+set);
  await p.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await p.click('#lMain [data-a=playall]');
  await p.until("return !!document.querySelector('#stage.in-set .ak-page')");
  for (const [w,h] of [...sizes,[844,390],[390,844]]) {
    await resize(w,h);
    const state=await endOfStage('Set '+w+'×'+h,true);
    check(state?.w===w && state?.scroll===(w<h), 'Auto follows rotation at '+w+'×'+h,state);
    check(await p.ev("return stageTools.scrollWidth<=stageTools.clientWidth+1 && stageTools.scrollHeight<=stageTools.clientHeight+1"),'set toolbar shows whole controls at '+w);
    await shot('set-'+w);
    if(w<=1220) {
      check(await p.ev("return !!stageMore.offsetWidth && !stageTune.offsetWidth"),'secondary controls use More at '+w);
      await p.click('#stageMore');
      check(await p.ev("return !!stageTune.offsetWidth && !!stageLay.offsetWidth && stageTools.scrollWidth<=stageTools.clientWidth+1 && stageTune.getBoundingClientRect().right<=stageX.getBoundingClientRect().left"),'More keeps tuning and layout reachable at '+w);
      if(w===390) await shot('tools-390');
      await p.click('#stageMore');
    }
  }
  await p.click('#stageX');
  finish();
} catch (e) { finish(e) }
