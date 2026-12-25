// T08. Original charts only. Check both the rendered preview and the actual
// print tree, including off-screen pages that a screenshot would miss.
import { readFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { clipped, wrapped, widths } from './labels.mjs';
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
  // After a resize the stage lays its pages out again, which can land after
  // a first jump to the end (under load it did, and the jump was undone).
  // Go to the end on every poll until the last page is the one shown.
  const result = await p.until(`const s=document.getElementById('stage');
    if (s.classList.contains('moving')) return;
    if (s.classList.contains('scroll')) s.scrollTop=s.scrollHeight;
    const page=s.querySelector('.ak-page:last-child:not([hidden])');
    if (!page) { document.querySelector('#stageDots:not([hidden]) button:last-of-type')?.click(); return }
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
    }`);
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
      await p.click('#pLay');
      await p.click('#pTabPaper');
      check(await p.until("return !document.querySelector('#pages.screen') && document.querySelector('#pages .ak-ly')?.offsetWidth>0"),'paper preview is visible');
      await shot('print-1440');
      await p.click('#pTabScreen');
      await p.click('#pLay');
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

  // A player on a dark stage needs both the bass line and the chord shapes.
  // Read the colours of the actual marks against the sheet, before and after
  // choosing the stage light. A filter would invalidate those measurements.
  const media = theme => p.send('Emulation.setEmulatedMedia',{features:[
    {name:'prefers-reduced-motion',value:'reduce'},{name:'prefers-color-scheme',value:theme}]});
  const bass = {title:'Na achten'};
  bass.id = await post('/api/songs',{body:'Title: '+bass.title+'\n\n[Intro]\nC  Am\nBas:\nG|------|------|\nD|------|------|\nA|-3----|-0----|\nE|----3-|----0-|'});
  // E31. Pen and highlighter marks on the band layer, in the four pen colours as stored.
  // On a dark stage (and the screen sheet in the dark theme) they recolour when drawn,
  // and print keeps the colours as stored.
  const inkPens = ['#1d1a17','#c0392b','#2f5fa7','#2e8b57'];
  const inkStrokes = [...inkPens.map((color,i)=>({id:'e31p'+i, tool:'pen', color, w:0.12, s:'Intro', o:0, k:'', p:[[1,0.6+i*0.5],[9,0.7+i*0.5]]})),
    {id:'e31h', tool:'hl', color:'#f5c400', w:0.8, s:'Intro', o:0, k:'', p:[[1,1.2],[11,1.2]]}];
  await p.ev(`const r=await fetch('/api/ink/${bass.id}/0',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify({base:0,strokes:${JSON.stringify(inkStrokes)}})});if(!r.ok)throw Error(await r.text())`);
  // The ink of a page as drawn: each pen's contrast with the page, and the highlighter's
  // composite (its colour, opacity and blend over the paper) against the bare paper.
  const inkOn = sel => p.ev(`const page=[...document.querySelectorAll('${sel}')].find(x=>x.querySelector('svg.ak-ink path[data-id]')&&(x.getClientRects().length||x.closest('#print')));
      if(!page) return null;
      const rgb=v=>(v.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);
      const lum=c=>c.reduce((sum,v,i)=>{const x=v/255;return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)},0);
      const ratio=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
      const bg=rgb(getComputedStyle(page).backgroundColor||'rgb(255,255,255)'), paper=bg.length===3&&!/rgba\\(0, 0, 0, 0\\)/.test(getComputedStyle(page).backgroundColor)?bg:[255,255,255];
      const paths=[...page.querySelectorAll('svg.ak-ink path[data-id]')];
      const pens=paths.filter(x=>!x.dataset.id.startsWith('e31h')), hl=paths.find(x=>x.dataset.id==='e31h');
      const kept=paths.every(x=>{const c=rgb(getComputedStyle(x).stroke), h=hex(x.getAttribute('stroke'));return c.every((v,i)=>v===h[i])});
      let hlc=null, blend=null, alpha=null;
      if(hl){const cs=getComputedStyle(hl);blend=cs.mixBlendMode;alpha=+cs.opacity;const c=rgb(cs.stroke).map(v=>v/255), b=paper.map(v=>v/255);
        const mixed=c.map((v,i)=>blend==='multiply'?v*b[i]:blend==='screen'?v+b[i]-v*b[i]:v);
        hlc=+ratio(lum(mixed.map((v,i)=>255*(b[i]+alpha*(v-b[i])))),lum(paper)).toFixed(2)}
      return {n:paths.length, paper, kept, blend, alpha, hl:hlc,
        pen:+Math.min(...pens.map(x=>ratio(lum(rgb(getComputedStyle(x).stroke)),lum(paper)))).toFixed(2),
        strokes:paths.map(x=>getComputedStyle(x).stroke)}`);
  // M59: amber and red leave one hue, so the four pens draw four different lines there (the
  // default red pen solid); the dark stage keeps every line solid and the colours apart.
  async function penLines(label, light) {
    const dash = await p.ev(`return ${JSON.stringify(inkPens)}.map((c,i)=>{const x=document.querySelector('#stage .ak-page:not([hidden]) svg.ak-ink path[data-id="e31p'+i+'"]');return x?getComputedStyle(x).strokeDasharray:''})`);
    const mono = light==='amber' || light==='red';
    check(dash.every(Boolean) && (mono ? new Set(dash).size===4 && dash[1]==='none' : dash.every(d=>d==='none')),
      'M59: '+(mono ? 'each pen draws its own line' : 'every pen line is solid')+' on Podium, '+label, dash);
  }
  async function stageContrast(w,light,automatic=false) {
    const label=(automatic?'automatic ':'chosen ')+light+' at '+w;
    const data=await p.ev(`const sheet=document.querySelector('#stage .ak-page:not([hidden])');
      const luminance=rgb=>rgb.match(/[\\d.]+/g).slice(0,3).reduce((sum,v,i)=>{
        const c=v/255;return sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
      },0);
      const bg=luminance(getComputedStyle(sheet).backgroundColor);
      const contrast=(selector,prop)=>{
        const marks=[...sheet.querySelectorAll(selector)].filter(n=>n.getClientRects().length);
        return marks.length && Math.min(...marks.map(n=>{
          const fg=luminance(getComputedStyle(n)[prop]);
          return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
        }));
      };
      return {bg,light:stage.dataset.light,filter:getComputedStyle(stage).filter,
        frets:contrast('.ak-sf','color'), names:contrast('.ak-sn','color'),
        bars:contrast('.ak-sb','borderLeftColor'), strings:contrast('.ak-sl','borderTopColor'),
        grips:contrast('.ak-dg svg line','stroke')}`);
    check(data.light===light && data.bg===0 && data.filter==='none' &&
      data.frets>=4.5 && data.names>=4.5 && data.bars>=3 && data.strings>=3 && data.grips>=3,
      'bass tab and grip diagrams contrast with black on Podium, '+label,data);
    const ink = await inkOn('#stage .ak-page:not([hidden])');
    check(ink && ink.n===5 && ink.pen>=4.5 && ink.hl>=1.8 && ink.blend!=='multiply',
      'pen ink reads at 4.5:1 or more and the highlighter shows on Podium, '+label, ink);
    await penLines(label, light);
    await shot('bass-'+w+'-'+(automatic?'auto':light));
  }
  // A typed staff is drawn: string lines, frets, bars across the staff and
  // its techniques, with the original lines as the text alternative. A lone
  // line stays text. At 390 the stage wraps it at a bar instead of scrolling.
  const riffChart = charts.find(c=>c.title==='Eigen riff');
  await open(riffChart);
  for (const [w,h] of [[1440,900],[390,844]]) for (const t of ['light','dark']) {
    await resize(w,h);
    await media(t);
    await sleep(200);
    const st = await p.until(`const rows=[...document.querySelectorAll('#pages .ak-st')];
      if(rows.length<7) return;
      const src=${JSON.stringify(riff.split('\n').slice(1))};
      const page=document.querySelector('#pages .ak-page');
      return {rows:rows.length, strings:rows[1].querySelectorAll('.ak-sl').length, frets:document.querySelectorAll('#pages .ak-sf').length,
        bars:document.querySelectorAll('#pages .ak-sb').length, arcs:document.querySelectorAll('#pages .ak-sc').length,
        mutes:document.querySelectorAll('#pages .ak-sx').length, pm:!!document.querySelector('#pages .ak-sa'),
        alt:rows.filter(r=>r.dataset.r).map(r=>r.querySelector('.ak-sr').textContent).join('|')===src.join('|'),
        lone:[...document.querySelectorAll('#pages .ak-tb:not(.ak-st)')].map(r=>r.textContent).join(),
        chordOver:(()=>{const c=document.querySelector('#pages .ak-cl .ak-c'), f=Math.min(...[...document.querySelectorAll('#pages .ak-sf')].map(x=>x.getBoundingClientRect().left));
          return c ? Math.round(c.getBoundingClientRect().left-f) : null})(),
        wide:[...document.querySelectorAll('#pages .ak-st,#pages .ak-cl')].filter(el=>el.scrollWidth>el.clientWidth+1).length,
        side:document.getElementById('pages').scrollWidth>document.getElementById('pages').clientWidth+1}`, 4000);
    check(st && st.strings>=1 && st.frets>=25 && st.bars>=20 && st.arcs>=4 && st.mutes>=3 && st.pm && st.alt,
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
  for(const automatic of [true,false]) {
    await media(automatic?'dark':'light');
    for(const [w,h] of [[1440,900],[390,844]]) {
      await resize(w,h);
      await open(bass);
      // The screen sheet: in the dark theme the ink recolours like on Podium, in the light one it is drawn as stored.
      const sheetInk = await p.until(`return !!document.querySelector('#pages.screen .ak-page svg.ak-ink path[data-id]')`, 4000) && await inkOn('#pages.screen .ak-page');
      if(automatic) check(sheetInk && sheetInk.n===5 && sheetInk.pen>=4.5 && sheetInk.hl>=1.8,
        'pen ink reads at 4.5:1 or more and the highlighter shows on the dark screen sheet at '+w, sheetInk);
      else check(sheetInk && sheetInk.n===5 && sheetInk.kept && sheetInk.blend==='multiply',
        'on the light screen sheet the ink keeps its stored colours at '+w, sheetInk);
      await p.click('#sStage');
      await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-sf')");
      if(automatic) await stageContrast(w,'dark',true);
      else {
        for(const light of ['amber','red','dark','normal']) {
          if(w===390) {
            await p.click('#stageMore');
            const choice='#stageLights [data-light='+light+']';
            check(await p.until(`return !!document.querySelector('${choice}')?.offsetWidth`),'light choice in More: '+light);
            await p.click(choice);
            await p.click('#stageMore');
          } else await p.click('#stageLight');
          if(light!=='normal') await stageContrast(w,light);
        }
      }
      await p.click('#stageX');
      await p.until("return document.getElementById('stage').hidden");
    }
  }
  // M59: a phone held sideways on the stand, in the normal light and in red: the grip diagrams
  // stay at least 56 px and the pens keep their own lines in red.
  await media('light');
  await resize(844,390);
  for (const light of ['normal','red']) {
    await p.ev(`const k='akkoord.settings.device';localStorage.setItem(k,JSON.stringify({...JSON.parse(localStorage.getItem(k)||'{}'),stageLight:'${light}'}))`);
    await open(bass);
    await p.click('#sStage');
    const up = await p.until(`return !!document.querySelector('#stage:not([hidden]) .ak-page:not([hidden]) .ak-dg')&&document.getElementById('stage').dataset.light==='${light}'`);
    check(up, 'M59: Podium opens sideways at 844x390 in the '+light+' light');
    await sleep(250);
    const dw = await p.ev(`return [...document.querySelectorAll('#stage .ak-page:not([hidden]) .ak-dg')].map(d=>Math.round(d.getBoundingClientRect().width))`);
    check(dw.length===2 && dw.every(x=>x>=56), 'M59: grip diagrams at least 56 px on a sideways phone, '+light, dw);
    if (light==='red') await penLines('sideways 844x390', light);
    await shot('bass-844x390-'+light);
    await p.click('#stageX');
    await p.until("return document.getElementById('stage').hidden");
  }
  await p.ev(`const k='akkoord.settings.device';const s=JSON.parse(localStorage.getItem(k)||'{}');delete s.stageLight;localStorage.setItem(k,JSON.stringify(s))`);
  // E31. Printed with ink (Tekenen -> Lagen -> Meeprinten) while the screen is dark:
  // the paper keeps the ink as stored, the highlighter multiplied into the paper.
  {
    await media('dark');
    await open(bass);
    await p.click('#pInk');
    await p.until("return !document.getElementById('inkBar').hidden");
    await p.ev("document.querySelector('#inkBar details.layers summary').click()");
    await p.until("return !!document.querySelector('#inkBar [data-print]')?.offsetWidth");
    await p.ev("const c=document.querySelector('#inkBar [data-print]');if(!c.checked)c.click()");
    await p.ev("document.querySelector('#inkBar [data-a=close]')?.click()");
    await p.ev("window.print=()=>{};document.getElementById('sPrint').click()");
    await p.until("return !!document.querySelector('#print .ak-page svg.ak-ink path[data-id]')", 4000);
    await p.send('Emulation.setEmulatedMedia',{media:'print',features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'prefers-color-scheme',value:'dark'}]});
    const printed = await inkOn('#print .ak-page');
    await p.send('Emulation.setEmulatedMedia',{media:'',features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'prefers-color-scheme',value:'light'}]});
    check(printed && printed.n===5 && printed.kept && printed.blend==='multiply',
      'print keeps the ink as stored, also from a dark screen', printed);
    await media('light');
  }

  // P48. A staff with bars only at its ends cannot wrap, so a narrow column
  // shrinks it to fit. Its strings and bars keep the stroke weight of the
  // page's text instead of thinning out to faint lines, in the sheet, the
  // paper preview, the stage and print, at 390 and 1440.
  {
    const fade = { title:'Lege kamer' };
    fade.id = await post('/api/songs',{body:readFileSync(new URL('../../testdata/staff/fade.txt', import.meta.url),'utf8')});
    await open(fade);
    // Per drawn string row: its stroke widths on screen (a scaled preview
    // included) and, for a row shrunk below the page's text, the stroke factor.
    const strokes = sel => p.ev(`const rows=[...document.querySelectorAll('${sel} .ak-st:not(.ak-pm)')].filter(r=>r.closest('.ak-page:not([hidden])')||r.closest('#print'));
      if(!rows.length) return null;
      const px=(el,prop)=>parseFloat(getComputedStyle(el)[prop]);
      const one=r=>{const page=r.closest('.ak-page'), pf=px(page,'fontSize'), rf=px(r,'fontSize'), sl=r.querySelector('.ak-sl'), sb=r.querySelector('.ak-sb');
        const zoom=page.offsetWidth?page.getBoundingClientRect().width/page.offsetWidth:1, sw=parseFloat(getComputedStyle(r).getPropertyValue('--ak-sw'))||1;
        return {page:+pf.toFixed(2), row:+rf.toFixed(2), zoom:+zoom.toFixed(3), sw, string:sl?+(px(sl,'borderTopWidth')*zoom).toFixed(2):0, bar:sb?+(px(sb,'borderLeftWidth')*zoom).toFixed(2):0}};
      const all=rows.map(one);
      return {rows:rows.length, strings:rows.every(r=>r.querySelector('.ak-sl')), worst:all.reduce((a,b)=>Math.min(b.string,b.bar)<Math.min(a.string,a.bar)?b:a),
        weight:all.every(x=>Math.abs(x.row*x.sw/x.page-1)<0.02), frets:+Math.min(...all.map(x=>x.row/x.page)).toFixed(3),
        pieces:rows.filter(r=>!r.dataset.r).length/6+1, tails:document.querySelectorAll('${sel} .ak-page:not([hidden]) .ak-st2').length}`);
    // At least one screen pixel, and a shrunk row draws its strokes at the page's text weight.
    // Frets at 85% of the page's text or more: a staff that would shrink further wraps at a rest.
    const sturdy = (m, label) => {
      check(m && m.strings && m.rows>=6 && m.worst.string>=0.95 && m.worst.bar>=0.95 && m.weight,
        'a shrunk or scaled staff keeps whole-pixel strings and bars in '+label, m);
      check(m && m.frets>=0.85 && m.rows===6*m.pieces, 'the staff stays readable, wrapped into whole pieces of six strings, in '+label, m);
    };
    for (const [w,h] of [[390,844],[1440,900]]) {
      await resize(w,h);
      await p.until(`return !!document.querySelector('#pages .ak-st')`);
      const sheet = await strokes('#pages');
      sturdy(sheet, 'the sheet at '+w);
      if (w===390) check(sheet?.pieces>=2 && sheet.tails===1, 'on a phone the staff wraps at a rest instead of shrinking, the count with the last piece', sheet);
      // The repeat count reads after the closing bar, clear of the notes.
      const tail = await p.ev(`const t=document.querySelector('#pages .ak-st2');
        if(!t) return null;
        const row=t.closest('.ak-st'), r=t.getBoundingClientRect(), x=v=>Math.round(v);
        const bar=Math.max(...[...row.querySelectorAll('.ak-sb')].map(b=>b.getBoundingClientRect().right));
        const note=Math.max(...[...row.querySelectorAll('.ak-sf')].map(b=>b.getBoundingClientRect().right));
        return {text:t.textContent, left:x(r.left), bar:x(bar), note:x(note)}`);
      check(tail?.text==='×4' && tail.left>=tail.bar-1 && tail.left>tail.note, 'the repeat count sits after the closing bar at '+w, tail);
      await shot('fade-sheet-'+w);
      await p.click('#pLay');
      await p.click('#pTabPaper');
      await p.until("return !document.querySelector('#pages.screen') && !!document.querySelector('#pages .ak-st')");
      await sleep(200);
      sturdy(await strokes('#pages'), 'the paper preview at '+w);
      await shot('fade-paper-'+w);
      await p.click('#pTabScreen');
      await p.click('#pLay');
      await p.until("return !!document.querySelector('#pages.screen .ak-st')");
      await p.click('#sStage');
      await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-st')");
      await sleep(300);
      const stage = await strokes('#stage');
      sturdy(stage, 'the stage at '+w);
      if (w===390) check(stage?.pieces>=2, 'Podium wraps the staff on a phone too', stage);
      await shot('fade-stage-'+w);
      await p.click('#stageX');
      await p.until("return document.getElementById('stage').hidden");
    }
    await p.ev("window.print=()=>{};document.getElementById('sPrint').click()");
    await p.until("return !!document.querySelector('#print .ak-st')");
    sturdy(await strokes('#print'), 'print');
  }
  // P51. A short chart with a drawn staff and big grip diagrams (a member's
  // Instellingen at 160%) flows without blank bands in Scherm and on Podium:
  // a column beside the strip starts under the title, a section that does not
  // fit what is left of a column continues in the next one instead of leaving
  // it empty, and the strip wraps exactly as counted. Paper keeps its rules.
  {
    const vamp = { title:'Meneer Mist' };
    vamp.id = await post('/api/songs',{body:readFileSync(new URL('../../testdata/stage/vamp.txt', import.meta.url),'utf8')});
    await p.ev(`delete document.documentElement.dataset.theme;localStorage.setItem('akkoord.settings.device',JSON.stringify({diaSize:1.6}))`);
    // Vertical gaps between what a page draws, in rows of its text: from the head
    // (title, or the diagrams over that column) to the first block, and between blocks.
    const bands = sel => p.ev(`const out=[];
      for (const pg of document.querySelectorAll('${sel} .ak-page')) {
        if (pg.closest('[hidden]') || !pg.offsetWidth) continue;
        const pr=pg.getBoundingClientRect(), z=pr.width/pg.offsetWidth, row=parseFloat(getComputedStyle(pg).fontSize)*1.2*z;
        const rel=r=>({l:r.left-pr.left,r:r.right-pr.left,t:(r.top-pr.top)/row,b:(r.bottom-pr.top)/row});
        const head=[...pg.querySelectorAll('.ak-head .ak-t,.ak-head .ak-s,.ak-grips .ak-dg')].map(e=>rel(e.getBoundingClientRect()));
        const cols=new Map();
        for (const b of pg.querySelectorAll('.ak-b')) { const r=rel(b.getBoundingClientRect()); const k=Math.round(r.l); if(!cols.has(k)) cols.set(k,[]); cols.get(k).push(r) }
        const gaps=[];
        for (const [k,bs] of cols) {
          bs.sort((a,b)=>a.t-b.t);
          const over=head.filter(h=>h.l<bs[0].r-1 && h.r>bs[0].l+1);
          const top=over.length?Math.max(...over.map(h=>h.b)):bs[0].t;
          gaps.push({col:k,from:'head',rows:+(bs[0].t-top).toFixed(2)});
          for (let i=1;i<bs.length;i++) gaps.push({col:k,from:i,rows:+(bs[i].t-bs[i-1].b).toFixed(2)});
        }
        const fill=[...cols.values()].map(bs=>+(Math.max(...bs.map(b=>b.b))/(pr.height/row)).toFixed(2));
        out.push({page:+pg.dataset.page, worst:gaps.reduce((a,g)=>g.rows>a.rows?g:a,{rows:0}), fill});
      }
      const pageN=out.length, wrap=[...document.querySelectorAll('${sel} .ak-grips')].every(g=>{const d=[...g.querySelectorAll('.ak-dg')], r=g.getBoundingClientRect();
        return d.every(x=>{const q=x.getBoundingClientRect();return q.bottom<=r.bottom+1 && q.right<=r.right+1})});
      return {pages:out, pageN, wrap}`);
    const flows = (m, label) => {
      check(m && m.pageN && m.pages.every(pg=>pg.worst.rows<=1.5), 'no blank band over 1.5 rows between blocks in '+label, m);
      check(m && m.wrap, 'every grip diagram of the strip is drawn inside it in '+label, m);
      // A column is never left mostly empty while the song goes on on the next screen.
      check(m && m.pages.slice(0,-1).every(pg=>pg.fill.every(f=>f>=0.5)), 'no screen leaves a column empty before the next in '+label, m);
    };
    for (const [w,h] of sizes) {
      await resize(w,h);
      await open(vamp);
      await p.until("return !!document.querySelector('#pages.screen .ak-st')");
      flows(await bands('#pages'), 'Scherm at '+w);
      await shot('vamp-screen-'+w);
      if (w===1024) {
        // The Opmaak panel above the sheet leaves a page that can be read.
        if (await p.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await p.click('#pLay');
        await p.until("return !!document.getElementById('pLayBar').offsetWidth");
        await sleep(300);
        const pv = await p.ev(`const pg=document.querySelector('#pages .ak-page:not([hidden])'), r=pg?.getBoundingClientRect();
          return r && {h:Math.round(r.height), zoom:+(r.width/pg.offsetWidth).toFixed(3), lay:document.querySelector('#vSongs .prev').dataset.lay}`);
        check(pv && pv.h>=150 && pv.zoom>=0.2, 'with the Opmaak panel open the sheet stays readable beside it at 1024', pv);
        flows(await bands('#pages'), 'Scherm with Opmaak at 1024');
        await shot('vamp-opmaak-1024');
        await p.click('[data-ly=close]');
      }
      await p.click('#sStage');
      await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-st')");
      await sleep(300);
      flows(await bands('#stage'), 'Podium at '+w);
      await inspect('#stage', { ...vamp, chords:14, tabs:6 });
      await shot('vamp-stage-'+w);
      await p.click('#stageX');
      await p.until("return document.getElementById('stage').hidden");
    }
    await resize(1440,900);
    await p.click('#pLay');
    await p.click('#pTabPaper');
    await p.until("return !document.querySelector('#pages.screen') && !!document.querySelector('#pages .ak-st')");
    const paper = await bands('#pages');
    check(paper?.pageN && paper.pages.every(pg=>pg.worst.rows<=1.5), 'paper has no blank band over 1.5 rows either', paper);
    await p.click('#pTabScreen');
    await p.click('#pLay');
    await p.ev("localStorage.removeItem('akkoord.settings.device')");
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
  await p.click('#pLay');
  check(await p.until(`const box=document.querySelector('#pLayBar'), r=box.getBoundingClientRect();
    return ['pLayout','pTabScreen'].every(id=>{const b=document.getElementById(id).getBoundingClientRect();
      return b.width && b.left>=r.left-1 && b.right<=r.right+1 && b.bottom<=innerHeight})`),'layout toolbar fits the narrow pane');
  await shot('pane-1440');
  await p.click('#pLay');
  await p.click('#pEditX');
  check(await p.until("return !!document.querySelector('#pages.screen:not(.scroll)')"),'Auto returns to pages when the pane expands');

  // P33/P49. A song's own layout, from the Opmaak panel: a page goal, columns,
  // text (names follow it) and Akkoorden (the grip diagrams), saved for the
  // band as an "Opmaak" revision; a set prints every song with its own layout;
  // the stage follows it. Smaller diagrams give the text room in the fit.
  {
    // Eight verses of long lines: automatic is one page of small, wrapped text.
    const verse = n => Array.from({length:4},(_,i)=>'Am          F           C          G\nWe lopen langs de haven en het water is nog stil '+n+i+'\n').join('');
    const long = { title:'Lange avond', chords:128 }, info = () => p.text('#pInfo');
    long.id = await post('/api/songs',{body:'Title: Lange avond\nKey: Am\n\n'+Array.from({length:8},(_,i)=>'[Couplet '+(i+1)+']\n'+verse(i)).join('\n')});
    const set2 = await post('/api/setlists',{name:'Lange set',items:[{song:long.id},{song:charts[0].id}]});
    // A diagram's width as a share of its page: the preview's own scale drops out.
    const dg = "const d=document.querySelector('#pages .ak-page .ak-grips .ak-dg');return d && d.getBoundingClientRect().width/d.closest('.ak-page').getBoundingClientRect().width";
    await open(long);
    await p.click('#pLay');
    check(await p.until(`const bar=document.getElementById('pLayBar'), tabs=[...bar.querySelectorAll('[role=tab]')];
      return bar.offsetWidth && tabs.map(t=>t.textContent).join()==='Dit scherm,Voor de band,Papier' &&
        tabs[0].getAttribute('aria-selected')==='true' && document.querySelectorAll('#pLayBar [role=tabpanel]:not([hidden])').length===1 &&
        ['pLayout','pStrip','pList'].every(id=>document.getElementById(id).checkVisibility()) && !pLayBar.contains(pPrev) &&
        document.querySelector('#pLpScreen [data-pstep=stageScale]')?.checkVisibility() && !document.getElementById('pOptions')`),
      'Opmaak opens with only this screen’s choices, with named tabs for the band and paper');
    for (const [id, attr] of [['pStrip','strip'],['pList','list']]) {
      const was = await p.ev(`return vSongs.dataset.${attr}`);
      await p.click('#'+id);
      check(await p.until(`return vSongs.dataset.${attr}!==${JSON.stringify(was)} && pLpScreen.checkVisibility()`),id+' changes the pane without closing Opmaak');
      await p.click('#'+id);
      check(await p.until(`return vSongs.dataset.${attr}===${JSON.stringify(was)}`),id+' restores the pane');
    }
    // Blad sits beside Bewerken while editing (S72), not in Opmaak.
    await p.click('#pPrev');
    check(await p.until(`return !pLayBar.checkVisibility() && vSongs.dataset.prev==='0' && vSongs.dataset.edit==='1'`),'the sheet toggle leaves the editor open');
    await p.click('#pLay');
    check(await p.until(`return pLpScreen.checkVisibility() && vSongs.dataset.prev==='1'`),'Opmaak reopens the sheet even from editor only');
    await p.click('#pEditX');
    await p.click('#pLpScreen [data-pstep=stageScale][data-d="1"]');
    check(await p.until(`return document.querySelector('#pLpScreen [data-pv=stageScale]').textContent==='125%' &&
      JSON.parse(localStorage.getItem('akkoord.settings.device')||'{}').stageScale===1.25`), 'Letters enlarges the sheet on this device');
    await p.click('#pLpScreen [data-pstep=stageScale][data-d="-1"]');
    await p.ev("pTabScreen.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
    check(await p.until("return document.activeElement===pTabSong && pLpSong.checkVisibility() && !pLpScreen.checkVisibility() && !pLpPaper.checkVisibility()"),
      'arrow keys move focus and the selected tab together');
    await p.click('#pTabScreen');
    check(await p.ev("return document.querySelector('#pLayBar #pInfo .psum')?.checkVisibility()"),'the fit summary lives inside Opmaak');
    // The automatic paper fit first, then one page more.
    await p.click('#pTabPaper');
    const auto = await p.until("const m=/^(\\d+) pagina.*?([\\d.]+)pt/.exec(document.getElementById('pInfo').textContent);return m && {pages:+m[1],font:+m[2],now:pLayNow.textContent}");
    check(auto && auto.now.includes(auto.pages+' pagina') && Math.abs(parseFloat(((/tekst ([\d,]+) pt/.exec(auto.now)||[])[1]||'').replace(',','.'))-auto.font)<0.1,'Automatisch koos names the pages and text size the sheet shows',auto);
    const grip100 = await p.until(dg);
    await p.click('#pTabSong');
    await p.until("return !!document.querySelector('#pages.screen')");
    const target = auto.pages+1;
    await p.click(`[data-lp=pages][data-n="${target}"]`);
    check(await p.until("return !!document.querySelector('#pages.screen .ak-page') && pLpSong.checkVisibility()"),'a page goal leaves the screen readable until Papier opens');
    await p.click('#pTabPaper');
    check(await p.until("return !document.querySelector('#pages.screen') && !!document.querySelector('#pages .ak-page')"),'Papier shows the new page goal');
    const more = await p.until(`const m=/^(\\d+) pagina.*?([\\d.]+)pt/.exec(document.getElementById('pInfo').textContent);return m && +m[2]>${auto.font} && {pages:+m[1],font:+m[2],on:document.querySelector('[data-lp=pages].on')?.dataset.n}`);
    check(more && more.pages<=target && more.on===String(target), 'one more page makes the text larger', {auto, more, info: await info()});
    await p.click('#pTabSong');
    await p.click('[data-ly=chords][data-d="1"]'); await p.click('[data-ly=chords][data-d="1"]');
    await p.click('#pTabPaper');
    const big = await p.until(`if(document.querySelector('[data-lv=chords]').textContent!=='120%')return;const w=(()=>{${dg}})();return w>${grip100}*1.1 && {w,ck:!!document.querySelector('#pages .ak-ck')}`);
    check(big && Math.abs(big.w/grip100-1.2)<0.05 && !big.ck,'Akkoorden 120% draws the grip diagrams 20% larger and leaves the chord names at the text size',{big,grip100});
    check(await p.ev("return !document.getElementById('pLayBar').querySelector('.lact').hidden && /Nog niet bewaard/.test(pLayNote.textContent) && /^Nu:/.test(pLayNow.textContent)"),'the tried layout says it is not saved yet');
    await p.click('#pTabSong');
    await shot('opmaak-1440');
    await p.click('[data-ly=save]');
    const saved = await p.until(`const s=await (await fetch('/api/songs/${long.id}')).json();
      const r=await (await fetch('/api/songs/${long.id}/revisions')).json();
      return /\\nOpmaak: ${target} pagina's · akkoorden 120%\\n/.test(s.body) && r[0]?.label==='Opmaak' && {rev:r[0].label}`,8000);
    check(saved,'Bewaren writes the Opmaak line as a revision labelled Opmaak',saved);
    check(await p.until("return document.getElementById('pLayBar').querySelector('.lact').hidden && /Bewaard voor de band/.test(pLayNote.textContent) && pLay.classList.contains('own')"),'after saving the panel shows the song layout');
    // The stage draws the song's diagrams at its size too.
    await p.click('#sStage');
    check(await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-page .ak-grips .ak-dg')"),'the stage draws the song with its diagrams');
    await inspect('#stage',long);
    await p.click('#stageX');
    await p.until("return document.getElementById('stage').hidden");
    // A set prints every song with its own layout.
    await p.go('/setlijsten/'+set2);
    await p.until("return !!document.querySelector('#lMain [data-a=print]')");
    await p.ev("window.print=()=>{};document.querySelector('#lMain [data-a=print]').click()");
    // P56: Afdrukken first shows my paper (the Papier rows), then prints.
    check(await p.until("return !!document.querySelector('dialog #setPaper [data-ps=punch].on')"),'the set print asks with the Papier rows, showing my choices');
    await p.click('dialog[open] .pri');
    const printed = await p.until(`const pages=[...document.querySelectorAll('#print .ak-page:not(.ak-cover)')];
      if(!pages.length)return;
      const t=pages.map(pg=>pg.querySelector('.ak-t')?.textContent||'');
      const dw=pages.map(pg=>pg.querySelector('.ak-grips .ak-dg')?.style.width).filter(Boolean);
      return {long:t.filter(x=>!x||x==='Lange avond').length, titles:t.filter(Boolean), dw}`);
    check(printed && printed.long>=1 && printed.long<=target && printed.titles.join()==='Lange avond,Een trap' && printed.dw.join()==='48pt,40pt','the set print keeps each song its own layout',printed);
    // Terug naar automatisch takes the line out again.
    await open(long);
    await p.until("return !!document.getElementById('pLay')");
    if (await p.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await p.click('#pLay');
    await p.click('#pTabSong');
    await p.click('[data-ly=auto]');
    await p.click('[data-ly=save]');
    check(await p.until(`const s=await (await fetch('/api/songs/${long.id}')).json();return !/Opmaak:/.test(s.body)`,8000),'Terug naar automatisch removes the layout line');

    // P49. Smaller diagrams fit a song of many chords on one page: 24 chords
    // in seven verses take two pages at 100% and one at 60%. Every control
    // shares a row with its label and value, at both widths.
    const names = 'C D E F G A B Cm Dm Em Fm Gm Am Bm C7 D7 E7 F7 G7 A7 B7 Cmaj7 Dmaj7 Emaj7'.split(' ');
    let body = 'Title: Vierentwintig\n\n';
    for (let s = 0; s < 7; s++) { body += `[Couplet ${s+1}]\n`; for (let l = 0; l < 6; l++) { const at = ((s*6+l)*3)%24; body += names.slice(at, at+3).map(x=>x.padEnd(14)).join('') + '\nWe lopen langs de haven en het water ' + l + '\n' } body += '\n' }
    const many = { title:'Vierentwintig' };
    many.id = await post('/api/songs',{body});
    for (const [w,h] of [[1440,900],[390,844]]) {
      await resize(w,h);
      await open(many);
      await p.until("return !!document.getElementById('pLay')");
      if (await p.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await p.click('#pLay');
      check(await p.until("return pTabScreen.getAttribute('aria-selected')==='true' && pLpScreen.checkVisibility() && pages.classList.contains('screen')"),
        'every open starts on Dit scherm at '+w);
      if (w===390) {
        const mobile = await p.until(`const pg=document.getElementById('pages'), page=pg.querySelector('.ak-page'), r=page?.getBoundingClientRect();
          if(!pg.classList.contains('scroll')||!r||!page.offsetWidth)return;
          return {ratio:r.width/page.offsetWidth, panel:pLayBar.offsetHeight/innerHeight, height:pg.clientHeight, canScroll:pg.scrollHeight>pg.clientHeight}`);
        check(mobile && mobile.ratio>.95 && mobile.panel>.42 && mobile.panel<.47 && mobile.height>120 && mobile.canScroll,
          'the phone keeps the sheet at reading width and scrolls over the 45% panel',mobile);
      }
      await p.click('#pTabPaper');
      const at100 = await p.until(`const m=/^(\\d+) pagina/.exec(pInfo.textContent);const w=(()=>{${dg}})();return m && w && {pages:+m[1],w}`);
      if (w===1440) await shot('many100-'+w);
      await p.click('#pTabSong');
      for (let i=0;i<4;i++) await p.click('[data-ly=chords][data-d="-1"]');
      await p.click('#pTabPaper');
      const at60 = await p.until(`if(document.querySelector('[data-lv=chords]').textContent!=='60%')return;const m=/^(\\d+) pagina/.exec(pInfo.textContent);const w=(()=>{${dg}})();return m && w<${at100.w}*0.7 && {pages:+m[1],w,now:pLayNow.textContent}`);
      check(at60 && Math.abs(at60.w/at100.w-0.6)<0.05,'Akkoorden 60% draws the diagrams at 60% at '+w,{at100,at60});
      check(at100.pages===2 && at60?.pages===1 && /1 pagina/.test(at60.now),'the smaller diagrams fit the song on one page at '+w,{at100,at60});
      await p.click('#pTabSong');
      await p.until(`return !!document.querySelector('#pages.screen .ak-page')`);
      const rows = await p.ev(`const bar=document.getElementById('pLayBar'),br=bar.getBoundingClientRect();
        return {fits:br.width>0 && br.left>=-1 && br.right<=innerWidth+1 && bar.scrollWidth<=bar.clientWidth+1,
          small:[...bar.querySelectorAll('button')].filter(x=>x.offsetWidth && x.getBoundingClientRect().height<31).length,
          rows:[...bar.querySelectorAll('#pLpSong .lg')].filter(g=>g.offsetWidth).map(g=>{const l=g.querySelector('.ll').getBoundingClientRect(),c=g.lastElementChild.getBoundingClientRect();
            return {label:g.querySelector('.ll').firstChild.textContent.trim(),value:(g.querySelector('[data-lv]')||g.querySelector('.on'))?.textContent,
              oneRow:Math.abs((l.top+l.bottom)/2-(c.top+c.bottom)/2)<14 && c.left>=l.right-1}}),
          // The device settings have their own tab.
          screen:!!document.querySelector('#pLpScreen')?.offsetWidth}`);
      check(rows.fits && rows.small===0 && !rows.screen && rows.rows.map(r=>r.label).join()==="Pagina’s,Kolommen,Tekst,Diagrammen" && rows.rows.every(r=>r.oneRow && r.value),
        'each Opmaak control shares a row with its label and value at '+w,rows);
      if (w===390) check(await p.ev("const b=pLayBar.getBoundingClientRect(),pg=document.getElementById('pages').getBoundingClientRect();return pg.bottom<=b.top+1 && pg.height>120"),'on a phone the panel docks under a smaller live page');
      else check(await p.ev("const b=pLayBar.getBoundingClientRect(),pg=document.getElementById('pages').getBoundingClientRect();return b.left>=pg.right-1"),'on a wide screen the panel sits beside the sheet');
      await shot('many60-'+w);
      await p.click('[data-ly=chords][data-d="-1"]');
      check(await p.until(`return document.querySelector('[data-lv=chords]').textContent==='50%' &&
        document.querySelector('[data-ly=chords][data-d="-1"]').disabled && !!document.querySelector('#pages .ak-grips .ak-dg')`),
        'the band size stepper stops at the minimum with diagrams still visible at '+w);
      await p.click('[data-ly=undo]');
      check(await p.until("return document.querySelector('[data-lv=chords]').textContent==='100%' && document.getElementById('pLayBar').querySelector('.lact').hidden"),'Niet bewaren returns to the saved layout at '+w);
      if (w===390) await shot('opmaak-390');
      await p.click('#pTabPaper');
      await p.until(`return !pages.classList.contains('screen')`);
      await p.click('[data-ly=close]');
      check(await p.until("return pLay.getAttribute('aria-expanded')==='false' && !pLayBar.offsetWidth"),'the close button folds the panel away at '+w);
      check(await p.until(`return !!document.querySelector('#pages.screen .ak-page') && !pInfo.checkVisibility()`),'closing Papier restores reading and hides the panel summary at '+w);
    }
    await resize(...sizes[0]);
  }

  // P56. Opmaak → Papier and Scherm: paper size, margins, binder holes and
  // double-sided printing in the layout, the preview, the print tree and the
  // PDF; the room around the sheet on this screen only; a set double-sided
  // starts every song on a new sheet.
  {
    // Long lines in many sections: one column, more than one page.
    const line = n => 'Am            F             C             G\nWe lopen samen langs de haven en het water blijft nog lang heel stil '+n+'\n';
    const nacht = { title:'Lange map' }, trap = charts[0];
    nacht.id = await post('/api/songs',{body:'Title: Lange map\nKey: Am\nOpmaak: 3 pagina\'s\n\n'+Array.from({length:14},(_,i)=>'[Couplet '+(i+1)+']\n'+Array.from({length:8},(_,j)=>line(i*8+j)).join('')).join('\n')});
    await resize(1440,900);
    await open(nacht);
    if (await p.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await p.click('#pLay');
    await p.click('#pLayBar [data-lt=paper]');
    check(await p.until(`return ['maxPages','columns'].every(k=>document.querySelectorAll('#pLpPaper [data-ps='+k+'].on').length===1 &&
      document.querySelector('#pLpPaper [data-ps='+k+'].on').checkVisibility() && !document.querySelector('#vSongs select[data-v='+k+']')) &&
      pFit.checkVisibility() && !pLpScreen.checkVisibility()`),'one control per print default alongside the preview fit on Papier');
    await p.click('#pLpPaper [data-ps=maxPages][data-v="3"]');
    check(await p.until(`return JSON.parse(localStorage.getItem('akkoord.settings')).maxPages===3 &&
      JSON.parse(localStorage.getItem('akkoord.settings.device')||'{}').maxPages===undefined`),'default page limit follows the account');
    await p.click('#pLpPaper [data-ps=maxPages][data-v="2"]');
    await p.click('#pLpPaper [data-ps=columns][data-v="1"]');
    check(await p.until(`return JSON.parse(localStorage.getItem('akkoord.settings')).columns==='1' &&
      JSON.parse(localStorage.getItem('akkoord.settings.device')||'{}').columns===undefined`),'default column count follows the account');
    await p.click('#pLpPaper [data-ps=columns][data-v=auto]');
    for (let i=0; i<3; i++) await p.click('#pLpPaper [data-pstep=textSize][data-d="1"]');
    check(await p.until(`return document.getElementById('toast').textContent.includes("Opmaak → Papier → Max. pagina's") &&
      document.querySelector('#pLpPaper [data-pv=textSize]').textContent==='Extra groot'`),'the size limit gives the actual route to more pages');
    for (let i=0; i<2; i++) await p.click('#pLpPaper [data-pstep=textSize][data-d="-1"]');
    check(await p.until("return !document.querySelector('#pages.screen') && !!document.querySelector('#pages .ak-page') && !!document.querySelector('#pLpPaper [data-ps=punch]')?.offsetWidth"),'Papier opens the paper rows and shows the paper preview');
    for (const [k,v] of [['paper','letter'],['margin','normal'],['punch','4'],['duplex','true'],['printFoot','true']]) await p.click(`#pLpPaper [data-ps=${k}][data-v="${v}"]`);
    await p.until("const pg=document.querySelectorAll('#pages .ak-page');return pg.length>1 && pg[0].style.width==='612.00pt' && !!pg[0].querySelector('.ak-holes')");
    const prev = await p.ev(`const pg=[...document.querySelectorAll('#pages .ak-page')];if(!pg.length)return {none:true, info:pInfo.textContent};
      const holes=pg.map(x=>[...x.querySelectorAll('.ak-holes i')].map(i=>i.style.left?'L':'R'));
      return {n:pg.length, w:pg[0].style.width, info:pInfo.textContent, h0:holes[0].join(''), h1:(holes[1]||[]).join(''), hint:document.querySelector('#pLpPaper [data-sideshint]').textContent,
        acct:JSON.parse(localStorage.getItem('akkoord.settings')||'{}')}`);
    check(prev && prev.h0==='LLLL' && prev.h1==='RRRR' && /voorkant/.test(prev.hint) && prev.acct.punch==='4' && prev.acct.duplex===true && prev.acct.paper==='letter',
      'the preview is Letter with four holes left on the front and right on the back, and the choices follow the account', prev);
    // Print this song from the panel.
    await p.ev("window.print=()=>{};document.querySelector('#pLayBar [data-ly=print]').click()");
    const g = Math.round(22*72/25.4-36);
    const tree = await p.until(`const pg=[...document.querySelectorAll('#print .ak-page')];if(pg.length<2)return;
      const lefts=pg.map(x=>Math.min(...[...x.querySelectorAll('.ak-b')].map(b=>parseFloat(b.style.left))));
      const foot=pg.map(x=>{const f=x.querySelector('.ak-pn');return f?(f.style.left?'L':'R')+':'+f.textContent:''});
      return {n:pg.length, lefts, foot, holes:document.querySelectorAll('#print .ak-holes').length, rule:document.getElementById('pageRule')?.textContent}`);
    check(tree && tree.lefts[0]===36+g && tree.lefts[1]===36 && tree.holes===0 && tree.rule==='@page{size:letter portrait;margin:0}',
      'the print tree: binding gutter left on page 1 and right on page 2, no holes drawn, @page sets Letter', {tree, g});
    check(tree && /^R:1\//.test(tree.foot[0]) && tree.foot[1].startsWith('L:Lange map · 2/'), 'the footer sits in the outer corner, with the title from page 2', tree);
    // The PDF: one Letter page per sheet page, and the content box where the print tree put it.
    await p.send('Emulation.setEmulatedMedia',{media:'print',features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    const box = await p.ev(`return [...document.querySelectorAll('#print .ak-page')].map(pg=>{const r=pg.getBoundingClientRect(),k=72/96;
      const bs=[...pg.querySelectorAll('.ak-b')].map(b=>b.getBoundingClientRect());
      return {w:Math.round(r.width*k), left:Math.round((Math.min(...bs.map(b=>b.left))-r.left)*k), right:Math.round((r.right-Math.max(...bs.map(b=>b.right)))*k)}})`);
    const pdf = Buffer.from((await p.send('Page.printToPDF',{preferCSSPageSize:true,printBackground:true})).data,'base64').toString('latin1');
    await p.send('Emulation.setEmulatedMedia',{media:'',features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    const pdfPages = (pdf.match(/\/Type\s*\/Page(?!s)/g)||[]).length, boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(m=>Math.round(+m[1])+'x'+Math.round(+m[2]));
    check(pdfPages===tree?.n && boxes.length>=pdfPages && boxes.every(b=>b==='612x792'), 'the PDF has one Letter page per sheet page', {pdfPages, boxes:[...new Set(boxes)], n:tree?.n});
    check(box.length>=2 && box[0].w===612 && box[0].left===36+g && box[1].left===36 && box[1].right>=36+g-1, 'printed, the content box keeps the margins and the binding gutter on alternate sides', box);
    // Scherm: the room around the sheet, on this device only.
    await p.click('#pLayBar [data-lt=screen]');
    await p.until("return !!document.querySelector('#pages.screen .ak-page .ak-b')");
    await p.click('#pLpScreen [data-ps=screenMargin][data-v=wide]');
    await p.until("return parseFloat(document.querySelector('#pages.screen .ak-page .ak-b')?.style.left)===36");
    const scr = await p.ev(`const b=document.querySelector('#pages .ak-page .ak-b');
      return {left:b?.style.left, screen:!!document.querySelector('#pages.screen'), on:document.querySelector('#pLpScreen [data-ps=screenMargin].on')?.dataset.v, dev:JSON.parse(localStorage.getItem('akkoord.settings.device')||'{}').screenMargin, acct:JSON.parse(localStorage.getItem('akkoord.settings')||'{}').screenMargin}`);
    check(scr && parseFloat(scr.left)===36 && scr.dev==='wide' && scr.acct!=='wide', 'Scherm → Rand gives the sheet room on this device only', scr);
    await p.click('#pLpScreen [data-ps=screenMargin][data-v=normal]');
    // A set double-sided: the running order, a blank back, then every song on a new sheet.
    const set3 = await post('/api/setlists',{name:'Map',items:[{song:nacht.id},{song:trap.id}]});
    await p.go('/setlijsten/'+set3);
    await p.until("return !!document.querySelector('#lMain [data-a=print]')");
    await p.ev("window.print=()=>{};document.querySelector('#lMain [data-a=print]').click()");
    check(await p.until(`return !!document.querySelector('dialog #setPaper [data-ps=duplex][data-v=true].on') &&
      !!document.querySelector('dialog #setPaper [data-ps=columns][data-v=auto].on') &&
      !!document.querySelector('dialog #setPaper [data-ps=maxPages][data-v="2"].on')`),'the set uses the same page and column defaults');
    await p.click('dialog[open] .pri');
    const set = await p.until(`const pg=[...document.querySelectorAll('#print .ak-page')];if(!pg.some(x=>x.querySelector('.ak-t')?.textContent==='Een trap'))return;
      return pg.map((x,i)=>({i:i+1, kind:x.classList.contains('ak-cover')?'index':x.classList.contains('ak-blank')?'blank':x.querySelector('.ak-t')?.textContent||'',
        left:Math.min(...[...x.querySelectorAll('.ak-b')].map(b=>parseFloat(b.style.left))), pad:x.style.paddingLeft}))`);
    const starts = (set||[]).filter(x=>x.kind && !['index','blank'].includes(x.kind));
    check(set && set[0].kind==='index' && set[0].pad===(36+g)+'pt' && set[1].kind==='blank' && starts.map(x=>x.kind).join()==='Lange map,Een trap' && starts.every(x=>x.i%2===1 && x.left===36+g),
      'double-sided, the set starts every song on a front with the gutter on the punched side', set);
    // Back to the defaults for the rest of the script.
    await open(nacht);
    if (await p.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await p.click('#pLay');
    await p.click('#pLayBar [data-lt=paper]');
    for (const [k,v] of [['paper','a4'],['punch','none'],['duplex','false']]) await p.click(`#pLpPaper [data-ps=${k}][data-v="${v}"]`);
    await p.click('#pLayBar [data-lt=screen]');
    await p.click('[data-ly=close]');
  }

  // K81. Solonoten: a member hides a solo's tab (a [Solo] section, or tab
  // under a "Solo:" line) and keeps the riff they play and the chords under
  // the solo, on the sheet, in the print tree and on Podium, at 1440 and 390.
  // The choice follows the account; with Tabs hidden it is greyed out.
  {
    const st = n => Array.from('eBGDAE', (s,i) => s+'|-'+((n+i)%10)+'---'+((n+i+2)%10)+'---|').join('\n');
    const solo = { title:'Solo op de kade' };
    solo.id = await post('/api/songs',{body:'Title: Solo op de kade\nKey: C\n\n[Intro]\nRiff\n'+st(1)+'\n\n[Couplet]\nC     G\nKoffie op de trap\nSolo:\n'+st(3)+'\nF     C\nDe stoelen staan al klaar\n\n[Solo]\n| Am | E7 |\n'+st(5)+'\n'});
    const all = { ...solo, chords:6, tabs:18 }, kept = { ...solo, chords:6, tabs:6 };
    const marks = sel => p.ev(`return [...document.querySelectorAll('${sel} .ak-page .ak-rm')].map(e=>e.textContent.trim()).filter(t=>/solonoten verborgen/.test(t)).length`);
    await resize(1440,900);
    await open(solo);
    await inspect('#pages', all);
    if (await p.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await p.click('#pLay');
    await p.click('#pLayBar [data-lt=screen]');
    check(await p.until("const b=document.querySelector('#pLpScreen [data-ps=hideSolos][data-v=true]');return !!b?.offsetWidth && !b.disabled && /tab onder \\[Solo\\]/.test(document.getElementById('pLlSolos').textContent)"),'Opmaak → Scherm offers Solonoten next to Tabs');
    await p.click('#pLpScreen [data-ps=hideSolos][data-v=true]');
    check(await p.until("return document.querySelectorAll('#pages .ak-page .ak-tb[data-r]').length===6"),'Solonoten: Verbergen leaves only the riff staff on the sheet');
    await inspect('#pages', kept);
    const sheet = await p.ev(`const secs=[...document.querySelectorAll('#pages .ak-page .ak-b')].map(b=>({sec:b.dataset.sec, tabs:b.querySelectorAll('.ak-tb[data-r]').length, chords:b.querySelectorAll('.ak-c').length}));
      return {secs, acct:JSON.parse(localStorage.getItem('akkoord.settings')||'{}').hideSolos, dev:JSON.parse(localStorage.getItem('akkoord.settings.device')||'{}').hideSolos}`);
    check(sheet.secs.filter(b=>b.tabs).every(b=>b.sec==='Intro') && sheet.secs.some(b=>b.sec==='Solo' && b.chords===2) && sheet.dev===true && sheet.acct!==true,
      'the riff stays, the solo keeps its chords, and the choice stays on this device', sheet);
    check(await marks('#pages')===2, 'both headers with a hidden solo say solonoten verborgen', await marks('#pages'));
    await p.ev("window.print=()=>{};document.getElementById('sPrint').click()");
    await inspect('#print', kept);
    check(await marks('#print')===2, 'the print tree marks the hidden solos too');
    await p.click('[data-ly=close]');
    await p.click('#sStage');
    await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-page')");
    await inspect('#stage', kept);
    await p.click('#stageX');
    await p.until("return document.getElementById('stage').hidden");
    await resize(390,844);
    await open(solo);
    await inspect('#pages', kept);
    await p.click('#sStage');
    await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-page')");
    await inspect('#stage', kept);
    await shot('solos-stage-390');
    await p.click('#stageX');
    await p.until("return document.getElementById('stage').hidden");
    // Tabs: Verbergen hides every staff; Solonoten has nothing left and is greyed out.
    await resize(1440,900);
    await open(solo);
    if (await p.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await p.click('#pLay');
    await p.click('#pLayBar [data-lt=screen]');
    await p.click('#pLpScreen [data-ps=hideTabs][data-v=true]');
    check(await p.until("return document.querySelectorAll('#pages .ak-page .ak-tb[data-r]').length===0 && document.querySelector('#pLpScreen [data-ps=hideSolos][data-v=false]').disabled"),'with Tabs hidden every staff goes and Solonoten is greyed out');
    await p.click('#pLpScreen [data-ps=hideTabs][data-v=false]');
    await p.click('#pLpScreen [data-ps=hideSolos][data-v=false]');
    check(await p.until("return document.querySelectorAll('#pages .ak-page .ak-tb[data-r]').length===18"),'Solonoten: Tonen brings the solo staves back');
    await p.click('#pLayBar [data-lt=screen]');
    await p.click('[data-ly=close]');
  }

  // P36. Two columns on paper end at about the same height: a short song set
  // to two columns prints two sections in each, not four in the first.
  {
    const body = Array.from({length:4},(_,i)=>'[Couplet '+(i+1)+']\n'+'C       F\nWe zingen op de kade '+i+'\n'.repeat(1)+'G       C\nTot de lichten aangaan\n'.repeat(3)).join('\n');
    const two = { title:'Twee kolommen' };
    two.id = await post('/api/songs',{body:'Title: Twee kolommen\nKey: C\nOpmaak: 2 kolommen\n\n'+body});
    await open(two);
    await p.ev("window.print=()=>{};document.getElementById('sPrint').click()");
    const cols = await p.until(`const pg=document.querySelector('#print .ak-page');if(!pg)return;
      const bs=[...pg.querySelectorAll('.ak-b')];if(bs.length!==4)return;
      const lefts=[...new Set(bs.map(b=>b.style.left))];
      const per=lefts.map(l=>bs.filter(b=>b.style.left===l).map(b=>b.dataset.sec));
      return {lefts:lefts.length, per}`);
    check(cols?.lefts===2 && cols.per[0].join()==='Couplet 1,Couplet 2' && cols.per[1].join()==='Couplet 3,Couplet 4',
      'a two-column print shares the sections over both columns, in order and whole', cols);
  }

  // P54. The head of a screen: title and facts in the left third and the grip diagrams in the right
  // two thirds on a wide screen; with many chords smaller or in two rows; on a phone under the title.
  // The head never pushes a line off the screen, on the sheet (Scherm) or on Podium.
  // M59: a diagram is never smaller than 56 px, the size that reads from a stand at arm's length
  // (a phone with many chords gets more rows), also on a sideways phone.
  {
    const chordsSong = (title, list) => 'Title: '+title+'\nArtist: Voorbeeld\nKey: C\nCapo: 2\nTempo: 100\n\n[Couplet]\n'+
      Array.from({length:Math.ceil(list.length/2)},(_,i)=>(list[2*i]+'          '+(list[2*i+1]||list[0]))+'\nWe zingen regel '+(i+1)+' van dit lied\n').join('')+'\n[Refrein]\n'+list[0]+'       '+list[1]+'\nEn dan nog een keer\n';
    const sets = [['Drie',['C','F','G']],['Acht',['C','Am','F','G','Em','Dm','G7','E7']],
      ['Zestien',['Dmaj7','Bm7','Em9','A13','F#m7','Bbmaj7','Gmaj7','Gm6','E7/G#','Em7','A7sus4','A7','F#7','Bm','G6','Gm']]];
    await p.ev(`localStorage.setItem('akkoord.settings.device',JSON.stringify({diaSize:1}))`);
    const heads = sel => p.ev(`const pg=[...document.querySelectorAll('${sel} .ak-page')].find(x=>!x.closest('[hidden]')&&x.offsetWidth);if(!pg)return;
      const r=pg.getBoundingClientRect(),t=pg.querySelector('.ak-head .ak-t')?.getBoundingClientRect(),g=pg.querySelector('.ak-grips')?.getBoundingClientRect();
      const d=[...pg.querySelectorAll('.ak-grips .ak-dg')].map(x=>x.getBoundingClientRect());
      const lines=[...pg.querySelectorAll('.ak-b>div')].map(x=>x.getBoundingClientRect()).filter(x=>x.height);
      const hit=(x,y)=>x.left<y.right-1&&x.right>y.left+1&&x.top<y.bottom-1&&x.bottom>y.top+1, heads=[t,...d].filter(Boolean);
      return {w:pg.offsetWidth,beside:!!(t&&g&&g.left>=t.right-1),under:!!(t&&g&&g.top>=t.bottom-1),n:d.length,rows:new Set(d.map(x=>Math.round(x.top))).size,
        inside:lines.every(x=>x.bottom<=r.bottom+1&&x.right<=r.right+1&&!heads.some(y=>hit(x,y))),dw:Math.round(d[0]?.width||0),scale:+(r.width/pg.offsetWidth).toFixed(3)}`);
    for (const [name,list] of sets) {
      const c={title:name+' akkoorden'}; c.id=await post('/api/songs',{body:chordsSong(c.title,list)});
      for (const [w,h] of [[390,844],[844,390],[1180,820],[1440,900]]) {
        await resize(w,h); await open(c);
        await p.click('#sStage');
        await p.until("return !!document.querySelector('#stage:not([hidden]) .ak-page .ak-grips .ak-dg')");
        await sleep(250);
        const m=await heads('#stage');
        check(m && m.n===list.length && m.inside, `${name} chords on Podium at ${w}: every diagram drawn, no line under the head or off the screen`, m);
        check(m && m.dw>=56, `M59 ${name} chords on Podium at ${w}x${h}: every diagram at least 56 px wide`, m);
        if (m?.w>=640) check(m?.beside && m.rows<=2, `${name} chords at ${w}: the diagrams sit beside the title (at most two rows)`, m);
        else check(m?.under && (m.rows<=2 || m.dw<=57), `${name} chords at ${w}: the diagrams sit under the title (two rows, more only at the smallest size)`, m);
        await shot(`head-${name.toLowerCase()}-${w}`);
        await p.click('#stageX'); await p.until("return document.getElementById('stage').hidden");
        // The same head rule on the normal sheet (Scherm).
        await p.until("return !!document.querySelector('#pages .ak-page .ak-grips .ak-dg')");
        const sh=await heads('#pages');
        check(sh && sh.n===list.length && sh.inside, `${name} chords on the sheet at ${w}: every diagram drawn, no line under the head or off the page`, sh);
        // The sheet shows Podium's page, scaled into its column beside the rail on a wide screen.
        check(sh && sh.dw>=56*sh.scale-1, `M59 ${name} chords on the sheet at ${w}x${h}: every diagram at least 56 px on Podium's page (as shown, x${sh?.scale})`, sh);
        if (sh?.w>=640) check(sh.beside && sh.rows<=2, `${name} chords on the sheet at ${w}: beside the title (at most two rows)`, sh);
        else check(sh?.under && (sh.rows<=2 || sh.dw<=57), `${name} chords on the sheet at ${w}: under the title (two rows, more only at the smallest size)`, sh);
      }
    }
  }

  await p.go('/setlijsten/'+set);
  await p.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await p.click('#lMain [data-a=playall]');
  await p.until("return !!document.querySelector('#stage.in-set .ak-page')");
  for (const [w,h] of [...sizes,[1280,800],[1279,800],[844,390],[390,844]]) {
    await resize(w,h);
    const state=await endOfStage('Set '+w+'×'+h,true);
    check(state?.w===w && state?.scroll===false, 'Podium turns pages at '+w+'×'+h+' (portrait too)',state);
    check(await p.ev(`const controls=[...stageStrip.querySelectorAll('button')].filter(e=>e.offsetWidth&&!stageDots.contains(e));
      const rects=controls.map(e=>e.getBoundingClientRect());
      const fits=rects.every((r,i)=>r.left>=0 && r.right<=innerWidth+1 && r.height>=36 && rects.every((b,j)=>i===j||b.right<=r.left+1||b.left>=r.right-1));
      return stageStrip.scrollWidth<=stageStrip.clientWidth+1 && fits && stagePrev.disabled && !stageSkip.disabled &&
        (innerWidth<=1279 ? controls.map(e=>e.id).filter(id=>id!=='stagePad').join()==='stagePrev,stageSkip,stagePlay,stageMore,stageX' && rects.every(r=>r.height===48)
                         : stageMore.offsetWidth>0&&stageBigger.offsetWidth>0&&stageLockBtn.offsetWidth>0&&stageTune.offsetWidth>0&&stagePlayAlong.offsetWidth>0)`),
      'set bar shows complete, distinct buttons at '+w);
    { const cut=await p.ev(clipped('#stageStrip')); check(cut.length===0,'set bar at '+w+': no label cut off (S37)',cut);
      if(cut.length) for(const part of (await p.ev(widths('#stageStrip'))).match(/.{1,200}(\s|$)/g)) console.log('FAIL   widths '+w+': '+part.trim()); }
    await shot('set-'+w);
    if(w>1279) {
      // S51: between two songs the desk bar shows what a glance needs; Toon, Delen, Pagina's,
      // Licht, Tekenen and Pedaal wait behind Meer, in the phone sheet's groups.
      const RARE="['stageUp','stageDn','stageShare','stageLay','stageLight','stageInk','stagePedal']";
      check(await p.ev(`return ${RARE}.every(id=>!document.getElementById(id).offsetWidth) && stageMore.compareDocumentPosition(stageLockBtn)&Node.DOCUMENT_POSITION_FOLLOWING`),
        'desk bar at '+w+': the rare controls are not in the bar, Meer sits before Vergrendelen (S51)',
        await p.ev(`return ${RARE}.filter(id=>document.getElementById(id).offsetWidth)`));
      await p.click('#stageMore');
      check(await p.until(`const m=document.getElementById('stageDesk');if(!m?.matches(':popover-open'))return false;const r=m.getBoundingClientRect(),bar=stageStrip.getBoundingClientRect();
        return stageMore.getAttribute('aria-expanded')==='true' && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=bar.top+1 &&
          [...m.querySelectorAll('section h3')].filter(h=>h.offsetWidth).sort((x,y)=>x.getBoundingClientRect().top-y.getBoundingClientRect().top).map(h=>h.textContent).join()==='Dit liedje,Blad,Licht,Gereedschap' &&
          stageUp.offsetWidth>0 && stageLay.offsetWidth>0 && stagePedal.offsetWidth>0 && document.querySelectorAll('#stageDesk #stageLights [data-light]').length===4 &&
          [...document.querySelectorAll('#stageDesk #stageLights [data-light]')].every(b=>b.offsetWidth>0) && !stageLight.offsetWidth`),
        'desk Meer at '+w+': Toon, Pagina\'s, the four lights and Pedaal in the phone sheet\'s groups, above the bar (S51)',
        await p.ev(`const m=document.getElementById('stageDesk');return {open:m?.matches(':popover-open'),h:[...(m?.querySelectorAll('section h3')||[])].map(h=>h.textContent+':'+h.offsetWidth),r:m&&JSON.stringify(m.getBoundingClientRect())}`));
      { const wrap=await p.ev(wrapped('#stageDesk')),cut=await p.ev(clipped('#stageDesk')); check(!wrap.length&&!cut.length,'desk Meer at '+w+': every label on one line and whole (S51)',{wrap,cut}); }
      await shot('desk-meer-'+w);
      const before=await p.text('#stageT');
      await p.click('#stageUp');
      check(await p.until(`return stageT.textContent!==${JSON.stringify(before)} && document.getElementById('stageDesk').matches(':popover-open')`),'desk Meer at '+w+': +½ changes the key and the menu stays open');
      await p.click('#stageDn');
      await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await p.click('#stageMore');
      check(await p.until(`return !document.getElementById('stageDesk').matches(':popover-open') && !stage.hidden`),'desk Meer at '+w+': Meer again closes the menu, Podium stays open');
    }
    if(w<=1279) {
      check(await p.ev("return !!stageMore.offsetWidth && !stageTune.offsetWidth"),'secondary controls use More at '+w);
      await p.click('#stageMore');
      check(await p.ev(`return !!stageTune.offsetWidth && !!stageLay.offsetWidth && stageTools.scrollWidth<=stageTools.clientWidth+1 &&
        stageTools.getBoundingClientRect().bottom<=stageX.getBoundingClientRect().top+1 &&
        stageTools.dataset.overlay==='menu' && stageLockBtn.getBoundingClientRect().bottom<=stageSongTools.getBoundingClientRect().top &&
        [...stageTools.querySelectorAll('section:not(#stageSwap) h3')].map(e=>e.textContent).join()==='Dit liedje,Blad,Licht,Gereedschap' &&
        (stageSwap.hidden || stageSwap.getBoundingClientRect().bottom<=stageLockBtn.getBoundingClientRect().top+1)`),
        'More groups all tools above the fixed bar at '+w);
      { const wrap=await p.ev(wrapped('#stageTools')),cut=await p.ev(clipped('#stageTools')); check(!wrap.length&&!cut.length,'More: every label on one line and whole at '+w+' (S37)',{wrap,cut}); }
      if(w===390) {
        const before=await p.text('#stageScale');
        const account=await p.ev(`const {stageScale,stageLayout}=JSON.parse(localStorage.getItem('akkoord.settings')||'{}');return JSON.stringify([stageScale,stageLayout])`);
        await p.click('#stageBigger');
        check(await p.until(`return stageScale.textContent!==${JSON.stringify(before)} &&
          stageScale.textContent===Math.round(JSON.parse(localStorage.getItem('akkoord.settings.device')).stageScale*100)+'%'`),'one tap in More makes the letters larger on this device');
        await p.click('#stageSmaller');
        await p.click('#stageLay');
        check(await p.until(`const a=JSON.parse(localStorage.getItem('akkoord.settings')||'{}');return stageLay.textContent==='Scrollen' &&
          stageLay.getAttribute('aria-label').includes('pagina’s') &&
          !stageTools.querySelector('select[aria-label*=indeling i]') &&
          JSON.parse(localStorage.getItem('akkoord.settings.device')).stageLayout==='scroll' &&
          JSON.stringify([a.stageScale,a.stageLayout])===${JSON.stringify(account)}`),'Podium switches layout once without changing other devices');
        await p.click('#stageLay');
        check(await p.until(`return stageLay.textContent==='Pagina’s' && stageLay.getAttribute('aria-label').includes('scrollen')`),'the same button returns to pages');
        await p.click('#stageLights [data-light=dark]');
        check(await p.ev(`const page=stage.querySelector('.ak-page');
          return stage.dataset.light==='dark'&&getComputedStyle(stage).filter==='none'&&getComputedStyle(page).color==='rgb(255, 255, 255)'&&
            getComputedStyle(page).backgroundColor==='rgb(0, 0, 0)'&&stageLights.querySelector('[aria-pressed=true]').dataset.light==='dark'`),
          'dark stage uses white type on black without filtering the chart');
        await p.click('#stageLights [data-light=normal]');
      }
      if(w===390) await shot('tools-390');
      await p.click('#stageMore');
    }
  }
  await p.click('#stageX');
  finish();
} catch (e) { finish(e) }
