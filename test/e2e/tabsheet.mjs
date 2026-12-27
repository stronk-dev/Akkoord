import { newTab, partChoice, toggleChordMove } from './editor-ui.mjs';
// One card at a desk and at rehearsal. Fictional song and tab fragments.
import {page, check, finish} from './cdp.mjs';
const [base,invite] = process.argv.slice(2);
const p = await page(base);
const request = (method,path,data) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${data?JSON.stringify(JSON.stringify(data)):'undefined'}});
  if(!r.ok)throw new Error(r.status+' '+await r.text());return await r.json()`);
const src = () => p.ev(`return document.getElementById('src').value`);
const place = needle => p.ev(`const t=document.getElementById('src'),i=t.value.indexOf(${JSON.stringify(needle)});
  if(i<0) throw Error('missing target');t.focus();t.setSelectionRange(i,i)`);
const paste = (sel,text) => p.ev(`const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(text)});
  const ev=new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true});
  document.querySelector(${JSON.stringify(sel)}).dispatchEvent(ev);return ev.defaultPrevented`);
const pick = (sel,v) => p.ev(`const t=document.querySelector('${sel}');t.value=${JSON.stringify(v)};
  if(!t.value)throw Error('missing choice');t.dispatchEvent(new Event('change',{bubbles:true}))`);
const historyStep = redo => p.ev(`const t=document.getElementById('src');t.focus();
  t.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,shiftKey:${!!redo},cancelable:true,bubbles:true}))`);
const action = a => p.click(`#tabEdit [data-a="${a}"]`);
const key = k => p.click(`#tabEdit [data-k="${k}"]`);
const open = () => p.until(`return !!document.querySelector('#tabEdit[open] .tgx')`,4000);
const discard = async () => {
  await action('cancel');
  check(await p.until(`return document.querySelector('dialog[open]:not(#tabEdit) h2')?.textContent==='Weggooien?'`),'unsaved changes ask before closing');
  await p.click('dialog[open]:not(#tabEdit) button[value=ok]');
  await p.until(`return !document.querySelector('#tabEdit')`);
};
const edit = async () => {
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1'||document.getElementById('pEdit').click();
    document.querySelector('.ptabs [data-tab=text]')?.click()`);
  await p.until(`return document.getElementById('src').offsetWidth>0`);
};
const guitar = ['e|-------|','B|-------|','G|-------|','D|-2-----|','A|-2-----|','E|-0-----|'];
const drop = [...guitar.slice(0,5),'D|-0-----|'].join('\n');
const bass5 = [...guitar.slice(2),'B|-2-----|'].join('\n');
const copied = guitar.join('\n')+'\nOnder de brug\n'+guitar.join('\n');
try {
  await p.join(invite,'Fien');
  const me = await request('GET','/api/me');
  for (const [w,h] of [[390,844],[1440,900]]) {
    await p.size(w,h);
    await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
    const song = ['Title: Lantaarns '+w,'','[Intro]','| C | D |','','[Vers]','G','Aan het water','D','In de avond','Am','Langs de kade'].join('\n');
    const id = (await request('POST','/api/songs',{body:song})).id;
    const path='/api/songroles/'+id;
    const lineup=await request('GET',path);
    await request('PUT',path,{key:'',base:lineup.base,part:{label:'Bas',instrument:'bas',cue:'',players:[{id:me.id}],state:'assigned'}});
    await p.go('/liedjes/'+id);
    await p.until(`return !!document.querySelector('#pages .ak-sh[data-hr="2"]')`);
    await p.click('#pages .ak-sh[data-hr="2"]');
    check(await p.until(`return [...document.querySelectorAll('#secBar button')].some(b=>b.textContent.includes('Tab hieronder'))`),'the intro menu offers a tab at '+w);
    await p.ev(`[...document.querySelectorAll('#secBar button')].find(b=>b.textContent.includes('Tab hieronder')).click()`);
    check(await open() && await p.ev(`return document.querySelectorAll('#tabEdit .tgm').length===2 && document.getElementById('tgWhere').selectedOptions[0].textContent.includes('| C | D |')`),'the intro keeps both measures');
    await action('ok');
    check(await src()===song,'opening then accepting an empty card leaves the original intact');

    await edit();
    // The bar settles (Volgen moves into Gereedschap on a narrow pane) before it is measured.
    await p.until(`const b=document.getElementById('edTools');return b&&b.offsetWidth&&b.scrollWidth<=b.clientWidth+1&&[...b.children].every(n=>!n.offsetWidth||n.scrollWidth<=n.clientWidth+1)`, 3000);
    const toolbar=await p.ev(`const b=document.getElementById('edTools'), visible=[...b.children].filter(n=>n.offsetWidth);
      return {over:b.scrollWidth-b.clientWidth,pane:b.clientWidth,cut:visible.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.id+':'+(n.scrollWidth-n.clientWidth)).join(' '),widths:visible.map(n=>n.id+':'+Math.round(n.getBoundingClientRect().width)).join(' '),order:visible.map(n=>n.id).join(' '),ids:visible.sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left).map(n=>n.id).join(' '),
        fit:b.scrollWidth<=b.clientWidth+1&&visible.every(n=>n.getBoundingClientRect().bottom<=b.getBoundingClientRect().bottom+1 &&
          n.scrollWidth<=n.clientWidth+1 && (innerWidth>700 || Math.min(n.offsetWidth,n.offsetHeight)>=44)),
        clear:!document.getElementById('toolDock')?.offsetHeight&&!document.getElementById('edAlign')}`);
    check(toolbar.fit && toolbar.clear && toolbar.order===toolbar.ids && toolbar.ids===(w===390?'edAdd toolPal edFill edMore':toolbar.pane<600?'edAdd edTab edNote edField toolPal edFill edParts edHelp':'edAdd edTab edNote edField toolPal edFill edParts edFollow edHelp'),'one toolbar row in keyboard order and no idle dock at '+w+' (a narrow editor keeps Volgen in Gereedschap)',toolbar);
    check(await toggleChordMove(p,true) && await toggleChordMove(p,false),'The editor toggles chord movement, preserves text and reports the new state at '+w);
    await place('In de avond'); await newTab(p);
    check(await open() && await p.ev(`return document.getElementById('tgPart').selectedOptions[0].textContent==='Bas (jij)' &&
      document.getElementById('tgWhere').selectedOptions[0].textContent.includes('In de avond') &&
      document.querySelectorAll('#tabEdit .tgn').length===4`),'assigned bass and placement under the second sung line at '+w);
    check(await p.ev(`const d=document.getElementById('tabEdit'), b=d.querySelector('.ovBody'), pad=d.querySelector('.tgpad'), ok=d.querySelector('[data-a=ok]');
      b.scrollTop=b.scrollHeight;return d.scrollWidth<=d.clientWidth+1&&ok.getBoundingClientRect().top>=0&&pad.getBoundingClientRect().bottom<=innerHeight+1&&
      (innerWidth>700||d.clientWidth>=innerWidth-1)&&d.querySelector('.tgg').scrollWidth<=d.querySelector('.tgg').clientWidth+1`),'the eight slots fit and the pad and Klaar stay visible at '+w);
    await key('3'); await discard();
    check(await src()===song,'discard keeps the song unchanged');
    await place('In de avond'); await newTab(p); await key('3'); await action('ok');
    const first = await src();
    check(await p.ev(`return document.getElementById('srcHl').textContent.includes('G|-3')`),'the player’s own new part stays open');
    check(first.includes('In de avond\nBas:\nG|-3') && first.includes('|\nAm\nLangs de kade'),'bass under line two, line three still sung',first);
    check(await p.until(`return (await (await fetch('/api/songs/${id}')).json()).body===${JSON.stringify(first)}`,8000),'one revision saves the tab');
    await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
    await p.go('/liedjes/'+id);
    const fret='#pages .ak-sf[data-fret-row="11"][data-col="3"]';
    check(await p.until(`return !!document.querySelector('${fret}')`),'sheet exposes the individual fret');
    await p.click(fret);
    check(await p.until(`return document.querySelector('#tabEdit.tgfix .tgsel')?.textContent.includes('G · maat 1')`),'one tap on the sheet opens the correct note');
    await key('7');await action('ok');
    check(await src()===first.replace('G|-3','G|-7'),'the compact fix changes just the selected fret');
    await edit(); await place('Aan het water');
    const before=await src();
    check(await paste('#src',copied) && await src()===before,'clipboard preview does not edit the text');
    check(await p.ev(`return document.querySelector('#cpOffer [data-cp=yes]').textContent.includes('Toevoegen voor Gitaar')&&document.querySelector('#cpOffer pre').textContent.includes('Onder de brug')`),'two systems and the sung line have a preview');
    await p.click('#cpOffer [data-cp=yes]');
    const after=await src();
    check(after.split('Gitaar:').length===3 && after.includes('\nOnder de brug\nGitaar:\n'),'the sung line sits outside both staves',after);
    for(const [text,strings] of [[drop,'e B G D A D'],[bass5,'G D A E B']]){
      await place('In de avond');await newTab(p);
      check(await paste('#tabEdit .tgx.on',text),'paste in the grid opens the text preview');
      check(await p.ev(`return document.getElementById('tgStrings').value===${JSON.stringify(strings)}`),'recognized strings '+strings);
      await action('raster');
      check(await p.ev(`return [...document.querySelectorAll('#tabEdit .tgm[data-m="0"] .tgn')].map(e=>e.textContent).join(' ')===${JSON.stringify(strings)}`),'grid matches the recognized tuning');
      await discard();
    }
    await place('Langs de kade');await newTab(p);await pick('#tgPart','Blazers');
    for (const [i,n] of ['F#','A','B'].entries()) {
      await p.click(`#tabEdit .tgx[data-m="0"][data-i="${i}"]`);await key(n);
    }
    await action('ok');
    check((await src()).includes('Langs de kade\nBlazers:\n| F# A B . |'),'horns use notes per bar without frets at '+w);
    check(await p.ev(`return document.getElementById('srcHl').textContent.includes('▸ Blazers ·')`),'a newly entered part for somebody else folds immediately');
    const withHorns = await src();
    await partChoice(p,'Alles open');
    await historyStep(false);
    check(await src()===after,'Ctrl+Z after expanding removes the new part, never a lyric');
    await partChoice(p,'Alles ingeklapt');
    await historyStep(true);
    check(await src()===withHorns,'redo restores the full staff across another fold');
    await partChoice(p,'Mijn partij open, rest ingeklapt');
    await place('Langs de kade');
    const beforePaste=await src();
    for(const [text,action] of [['{start_of_chorus}\n[D]Bij de brug\n{end_of_chorus}','Omzetten'],['[Verse]\n[ch]D[/ch]Bij de brug','Opschonen']]){
      check(await paste('#src',text) && await src()===beforePaste,'mid-song paste waits for its preview');
      check(await p.ev(`return document.querySelector('#cpOffer [data-cp=yes]').textContent.includes('${action}')`),'the correct conversion is offered for '+action);
      await p.click('#cpOffer [data-cp=cancel]');
      check(await src()===beforePaste,'cancelling never changes the song');
    }

    const old = ['Title: Nachtwal '+w,'','[Intro]',...guitar.slice(2),'','[Vers]',...guitar,'','[Brug]','HH|x-x-x-|','SD|--o---|','BD|o---o-|'].join('\n');
    const other=(await request('POST','/api/songs',{body:old})).id;
    await p.go('/liedjes/'+other);await p.until(`return document.getElementById('src')?.value.includes('Nachtwal')`);
    await edit();
    await partChoice(p,'Tabs zonder partij labelen…');
    check(await p.until(`return [...document.querySelectorAll('#edLabels select')].map(e=>e.value).join('|')==='Bas||Drums'&&document.querySelector('#edLabels .pri').disabled`),'bass and drums suggested, ambiguous guitar needs a choice');
    await pick('#edLabels select:has(option[value=""]:checked)','Gitaar');
    check(await src()===old,'a preview choice cannot autosave');
    await p.click('#edLabels .pri');
    const labelled = await src();
    check(labelled===old.replace('[Intro]','[Intro]\nBas:').replace('[Vers]','[Vers]\nGitaar:').replace('[Brug]','[Brug]\nDrums:'),'one proposal labels every system in place',labelled);
    await partChoice(p,'Alles open');
    await historyStep(false);
    check(await src()===old,'one undo restores all three staves');
    await partChoice(p,'Mijn partij open, rest ingeklapt');
  }
  // E32. A mark on a tab line prints with the set: the guitarist circles a fret run on
  // the staff, prints the set for the binder and finds the circle on the same staff line.
  {
    await p.size(1440,900);
    const tabSong=['Title: Steiger','','[Vers]','G','Aan de steiger','Gitaar:',...guitar,'D','Waar de boten slapen'].join('\n');
    const tid=(await request('POST','/api/songs',{body:tabSong})).id;
    await p.go('/liedjes/'+tid);
    const k=await p.until(`const l=[...document.querySelectorAll('#pages .ak-b[data-s="Vers"] [data-k]')].find(e=>/ak-st|ak-tb/.test(e.className));return l?.dataset.k`);
    check(!!k,'the staff line has an anchor for ink',k);
    const cur=(await request('GET','/api/ink/'+tid)).find(l=>l.layer===me.id);
    await request('PUT','/api/ink/'+tid+'/'+me.id,{base:cur?cur.rev:0,strokes:[{id:'e32t',tool:'pen',color:'#c0392b',w:0.12,s:'Vers',o:0,k,p:[[2,0.2],[6,0.8]]}]});
    const set=(await request('POST','/api/setlists',{name:'Steigerset',items:[{song:tid}]})).id;
    // This guitarist chose Meeprinten earlier (Tekenen -> Lagen).
    await p.ev(`localStorage.setItem('akkoord.ink',JSON.stringify({...JSON.parse(localStorage.getItem('akkoord.ink')||'{}'),print:true}))`);
    await p.go('/setlijsten/'+set);
    await p.until(`return !!document.querySelector('#lMain [data-a=print]')`);
    await p.ev(`window.__printed=0;window.print=()=>{window.__printed++};document.querySelector('#lMain [data-a=print]').click()`);
    check(await p.until(`return !!document.querySelector('dialog #setPaper [data-pink][data-v=true].on')`,4000),'the set print dialog shows Pen on, as chosen with Meeprinten');
    await p.click('dialog[open] .pri');
    const got=await p.until(`if(!window.__printed)return;const box=document.getElementById('print'),old=box.style.cssText;box.style.cssText='display:block;position:absolute;left:0;top:0';
      const x=box.querySelector('svg.ak-ink path[data-id=e32t]'),pg=x?.closest('.ak-page');
      const ln=pg&&[...pg.querySelectorAll('[data-k]')].find(e=>e.dataset.k===${JSON.stringify(k)}&&e.closest('.ak-b')?.dataset.s==='Vers');
      const b=x?.getBoundingClientRect(),r=ln?.getBoundingClientRect();
      const out={ink:!!x,line:!!ln,dy:b&&r?Math.round(b.top-r.top):null,h:r?Math.round(r.height):null};box.style.cssText=old;return out`,6000);
    check(got&&got.ink&&got.line&&got.dy>=-2&&got.dy<=got.h,'the printed set carries the mark on its staff line',got);
  }
  finish();
} catch(e){finish(e)}
