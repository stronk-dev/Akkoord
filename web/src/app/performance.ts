import { t as uiText, uiAttribute } from './i18n.ts';
// Timing edits the selected performance. The source player remains mounted.
import { esc, api } from './core.ts';
import { t as tr } from './i18n.ts';
import { icon } from './icons.ts';
import { drawPeaks, loadOverview, onPeaks } from './recpeaks.ts';
import type { WaveSource } from './recplayer.ts';
import { arranged, fmtClock, type Song } from '../song/parse.ts';
import { spanAt } from '../song/timeline.ts';
import { performanceSpans, performanceLines, validBlocks, moveBlock, ms, type Block, type Alignment } from '../song/performance.ts';

interface Host {
  current:Alignment; path:string; title:string; song:Song; duration:number;
  available:{name:string;blocks:Block[]}[]; initial:Block[]; copy:boolean; changed:boolean;
  waves: WaveSource[]; recording?:number; automaticReason?:'plan'|'server'; toRaw(t:number):number;
  time():number; playing():boolean; toggle():void; seek(t:number):void;
  saved(a:Alignment):void; valid():boolean;
}

const css=`
#timingEditor{padding:0;border:1px solid var(--line);border-radius:18px;background:var(--bg);color:var(--ink);width:min(920px,94vw);max-height:min(92dvh,var(--safe-h));height:790px;box-shadow:0 12px 60px #0004}
#timingEditor::backdrop{background:#15100c77}
#timingEditor[open]{display:flex;flex-direction:column;overflow:hidden}
#timingEditor *{box-sizing:border-box}
#timingEditor :is(header,footer,.te-row){display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#timingEditor :is(header,footer){padding:12px 18px;flex:none}
#timingEditor header{border-bottom:1px solid var(--line);flex-wrap:nowrap}
#timingEditor header>div{flex:1;min-width:0}
#timingEditor header b{font-size:20px}
#timingEditor header span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#timingEditor button{min-height:38px;justify-content:center}
#timingEditor :is(input,select){min-width:0;max-width:100%;height:39px}
#timingEditor input[type=number]{width:90px;font-variant-numeric:tabular-nums}
#timingEditor main{padding:12px 18px;display:block;overflow:auto;min-height:0;flex:1;overscroll-behavior:contain}
#timingEditor .te-wave{position:relative;margin:14px 20px 4px;flex:none;background:var(--panel,var(--bg));height:96px;border-radius:8px;isolation:isolate;touch-action:none}
#timingEditor canvas{width:100%;height:100%;cursor:crosshair}
#timingEditor .te-edge{position:absolute;top:0;bottom:0;transform:translateX(-50%);padding:0 7px;min-width:0;border:none;background:none;cursor:ew-resize;touch-action:none;border-radius:0}
#timingEditor .te-edge:before{content:'';position:absolute;top:0;bottom:0;width:2px;background:var(--ink);opacity:.5;left:50%}
#timingEditor .te-edge.on{z-index:2}
#timingEditor .te-edge.on:before{background:#c33216;width:3px;opacity:1}
#timingEditor .te-edge i{position:absolute;top:0;left:50%;background:var(--ink);color:var(--bg);font:600 11px/19px system-ui;min-width:17px;border-radius:4px}
#timingEditor .te-edge.on i{background:#c33216;color:white}
#timingEditor .te-head{position:absolute;top:0;bottom:0;pointer-events:none;width:2px;background:#2266f3;z-index:3}
#timingEditor .te-head:after{content:'';position:absolute;width:10px;height:10px;left:-4px;bottom:0;border-radius:50%;background:inherit}
#timingEditor .te-transport{padding:5px 16px 12px;border-bottom:1px solid var(--line)}
#timingEditor .te-transport output{font-variant-numeric:tabular-nums;margin-right:auto;font-size:13px}
#timingEditor .te-block{border:1px solid var(--line);background:var(--panel,var(--bg));border-radius:12px;margin:6px 0;overflow:hidden}
#timingEditor .te-block.selected{border-color:var(--ink)}
#timingEditor .te-label{padding:10px;display:flex;align-items:center;gap:10px;width:100%;background:none;border:0;color:inherit;justify-content:flex-start;text-align:left}
#timingEditor .te-label b{flex:1;min-width:0;overflow-wrap:anywhere}
#timingEditor .te-n{font-variant-numeric:tabular-nums;padding:3px 6px;border-radius:5px;background:var(--line)}
#timingEditor .te-block.active .te-n{background:#2152cc;color:white}
#timingEditor .te-details{padding:4px 10px 12px}
#timingEditor .te-details .te-row{margin-top:7px}
#timingEditor .te-lyric{flex:1;min-width:76px;text-align:left;overflow-wrap:anywhere}
#timingEditor .te-preview{padding:12px 16px;font-size:19px;line-height:1.55}
#timingEditor .te-preview pre{font:600 16px/1.35 monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0}
#timingEditor .te-preview .active{color:#2152cc;background:#4c85ff1c;border-radius:5px}
#timingEditor details{padding:7px 0}
#timingEditor summary{cursor:pointer;font-weight:600}
#timingEditor footer{border-top:1px solid var(--line)}
#timingEditor footer span{flex:1;min-width:88px;overflow-wrap:anywhere}
#timingEditor [data-te=preview]{margin-left:auto}
#timingEditor .te-purpose{margin:0 0 10px;line-height:1.45}
#timingEditor .te-purpose b{color:var(--ink)}
#timingEditor .te-notice{margin:0 0 8px;padding:8px;background:#f0a03018;border-radius:8px}
@media(max-width:600px){
dialog#timingEditor{inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);width:var(--safe-w);max-width:var(--safe-w);height:var(--safe-h);max-height:var(--safe-h);border-radius:0;margin:0}
#timingEditor :is(main,header,footer,.te-transport){padding:9px 12px}
#timingEditor .te-wave{height:67px;margin:10px 16px 0}
#timingEditor .te-transport{gap:5px}
#timingEditor .te-details>.te-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
#timingEditor .te-details>.te-row label{display:flex;align-items:center;gap:6px;white-space:nowrap}
#timingEditor .te-details>.te-row :is(button,input){width:100%;padding-inline:6px;white-space:normal}
#timingEditor .te-details>.te-row [data-te=remove]{color:var(--red,var(--ink))}
#timingEditor .te-transport button{padding-inline:10px}
#timingEditor button{min-height:42px}
}
@media(max-height:500px){
#timingEditor .te-wave{height:32px;margin-top:3px}
#timingEditor :is(header,footer,.te-transport){padding-block:3px}
#timingEditor header span{display:none}
}
`;

let closeEditor: (()=>void)|undefined;
export function dismissTiming(){ closeEditor?.() }
export function editTiming(h:Host){
  if(!h.valid()||!h.initial.length||closeEditor)return;
  const dlg=document.createElement('dialog');
  dlg.id='timingEditor';dlg.setAttribute('aria-labelledby','teHeading');
  dlg.setAttribute('aria-describedby','tePurpose');
  const sections=arranged(h.song), length=h.duration;
  const list=h.available;
  let blocks=structuredClone(h.initial),selected=0,line=-1,preview=false,saving=false,changed=h.changed;
  const history:Block[][]=[];
  const btn=(action:string,text:string,extra='')=>`<button type="button" class="sm" data-te="${action}" ${extra}>${text}</button>`;
  dlg.innerHTML=`<style>${css}</style><header><div><b id="teHeading">${uiText('uiLiedjes.timing')}</b><span class="small">${esc(h.title)}</span></div>
    ${btn('exit',icon('x'),`aria-label="${uiAttribute('firstcard.close')}"`)}</header>
    <div class="te-wave"><canvas aria-label="${uiAttribute('uiLiedjes.tijdbalk')}"></canvas><div class="te-handles"></div><i class="te-head"></i></div>
    <div class="te-row te-transport">${btn('play',icon('play'),`aria-label="${uiAttribute('context.play')}"`)}<output></output>
    <button class="pri" data-te="tap" aria-keyshortcuts="Space">${uiText('uiLiedjes.begintNu')}</button></div>
    <main>
    <div class="te-notice small" hidden></div>
    <p class="te-purpose small" id="tePurpose"><b>${esc(tr('timing.question'))}</b> ${esc(tr('timing.align'))}</p>
    <div class="te-row">${btn('undo',uiText('performance.undo'))}${btn('preview',uiText('performance.previewSheet'))}</div>
    <div class="te-options">
    ${list.length?`<details class="te-copy" ${h.copy?'open':''}><summary>${uiText('uiOpnames.beginVanaf')}</summary><p class="small">${uiText('uiLiedjes.neemDeIndelingOverVerschuif')}</p><div class="te-row">
      <select aria-label="${uiAttribute('uiLiedjes.bronOmTeKopieren')}">${list.map((x,i)=>`<option value="${i}">${esc(x.name)}</option>`).join('')}</select>
      <label>${uiText('uiLiedjes.verschuif')} <input type="number" step=".1" value="0" aria-label="${uiAttribute('uiLiedjes.verschuivingInSeconden')}"></label>${btn('copy',uiText('songKey.use'))}</div></details>`:''}
    ${h.recording&&h.automaticReason&&!h.current.proposal?`<p class="small">${uiText('uiLiedjes.automatischeTimingStaatUit')} ${h.automaticReason==='plan'?uiText('uiLiedjes.voorDezeBand'):uiText('uiLiedjes.opDezeServer')}${uiText('uiLiedjes.jeKuntZelfDeTijden')}</p>`:''}
    ${h.current.proposal?.blocks.length?`<p class="te-row">${btn('proposal',uiText('guess.view'))}<span class="small">${h.current.proposal.vocal?uiText('family.vocals'):'Mix'} ${uiText('uiLiedjes.nogNalopen')}</span></p>`:''}
    ${h.current.rev>1?`<details class="te-history"><summary>${uiText('uiAgenda.eerdereVersies')}</summary><div class="te-row"></div></details>`:''}
    <p class="small">${uiText('uiLiedjes.tikOpBegintNuOf')}</p></div>
    <div class="te-list"></div></main>
    <footer><span class="small" role="status"></span>${btn('cancel',uiText('firstsub.cancel'))}<button class="pri" data-te="save">${h.current.private?uiText('uiLiedjes.voorMijOpslaan'):uiText('firstday.save')}</button></footer>`;
  document.body.append(dlg);
  const el=<T extends HTMLElement=HTMLElement>(s:string)=>dlg.querySelector<T>(s)!;
  const action=(a:string)=>el<HTMLButtonElement>('[data-te="'+a+'"]');
  const message=(s:string)=>el('[role=status]').textContent=s;
  const wave=el('.te-wave'),cv=el<HTMLCanvasElement>('canvas');
  const names=(b:Block)=>sections[b.seq]?.name??uiText('uiLiedjes.nietInHetBlad');
  const position=(t:number)=>100*Math.min(1,Math.max(0,t/length))+'%';
  function paint(){
    const w=wave.clientWidth,height=wave.clientHeight,dpr=devicePixelRatio||1;
    if(!w||!height)return;
    cv.width=Math.round(w*dpr);cv.height=Math.round(height*dpr);
    const g=cv.getContext('2d')!;
    g.setTransform(dpr,0,0,dpr,0,0);
    blocks.forEach((b,i)=>{
      const x=w*b.start/length;
      g.fillStyle=b.seq<0?'#77777725':i===selected?'#5688fa37':i%2?'#aa80581c':'#aa805809';
      g.fillRect(x,0,w*(blocks[i+1]?.start??length)/length-x,height);
    });
    g.fillStyle='#817368';
    const step=length/w;
    for(const src of h.waves) drawPeaks(g,{
      id:src.id,peaks:src.peaks,duration:src.duration||length,
      W:w,mid:height/2,amp:height/2-4,seconds:length,
      at:i=>{const t=h.toRaw(i*step);return [t,Math.min(t+step,src.line?.hi??length)]}
    });
  }
  let active=-2,spans=performanceSpans(h.song,blocks,length,true);
  function tick(){
    if(!h.valid()){dismissTiming();return}
    const t=h.time(),p=h.playing(),a=action('play');
    if(a.dataset.on!==String(p)){a.dataset.on=String(p);a.innerHTML=icon(p?'pause':'play');a.setAttribute('aria-label',p?uiText('uiLiedjes.pauze'):uiText('context.play'))}
    el('output').textContent=fmtClock(t)+' / '+fmtClock(length);
    el('.te-head').style.left=position(t);
    const idx=spanAt(spans,t);
    if(active!==idx){
      active=idx;
      for(const row of dlg.querySelectorAll<HTMLElement>('[data-pass]'))row.classList.toggle('active',+row.dataset.pass! === idx);
      if(preview)el('.te-preview [data-pass].active')?.scrollIntoView({block:'center'});
    }
    if(preview)for(const l of dlg.querySelectorAll<HTMLElement>('[data-from]'))l.classList.toggle('active',t>=+l.dataset.from!&&t<+l.dataset.to!);
  }
  function draw(){
    spans=performanceSpans(h.song,blocks,length,true);
    const timing=performanceLines(h.song,blocks,length);
    el('.te-handles').innerHTML=blocks.map((b,i)=>`<button class="te-edge ${selected===i?'on':''}" aria-label="${uiAttribute('uiLiedjes.grens')} ${i+1} · ${esc(names(b))}" data-edge="${i}" style="left:${position(b.start)}"><i>${i+1}</i></button>`).join('');
    action('undo').disabled=!history.length||preview;
    action('preview').textContent=preview?uiText('firstchannel.edit'):uiText('performance.previewSheet');
    action('tap').hidden=preview;
    action('tap').textContent=line>=0?uiText('uiLiedjes.regelBegintNu'):uiText('uiLiedjes.begintNu');
    el('.te-options').hidden=preview;
    const panel=el('.te-list');
    panel.classList.toggle('te-preview',preview);
    panel.innerHTML=blocks.map((b,i)=>{
      const rows=timing.filter(l=>l.seq===i);
      if(preview){
        let j=0;
        return `<section data-pass="${i}"><strong>${esc(names(b))}</strong>${(sections[b.seq]?.lines??[]).map(l=>{
          const row=(l.kind==='pair'||l.kind==='lyric')&&l.lyric.trim()?rows[j++]:null;
          return (l.kind==='pair'||l.kind==='chords'?`<pre>${esc(l.chords)}</pre>`:'')+(row?`<div data-from="${row.start}" data-to="${row.end}">${esc(row.text)}</div>`:'');
        }).join('')}</section>`;
      }
      return `<section class="te-block ${selected===i?'selected':''}" data-pass="${i}"><button class="te-label" data-te="select" aria-expanded="${i===selected}"><span class="te-n">${i+1}</span><b>${esc(names(b))}</b>${fmtClock(b.start)} ${icon('down')}</button>
      ${i!==selected?'':`<div class="te-details"><div class="te-row">
        <select data-section aria-label="${uiAttribute('uiLiedjes.sectieInHetBlad')}"><option value="-1" ${b.seq<0?'selected':''}>${uiText('uiLiedjes.nietInHetBlad')}</option>${sections.map((s,k)=>`<option value="${k}" ${k===b.seq?'selected':''}>${k+1} · ${esc(s.name)}</option>`).join('')}</select>
        <label>${uiText('uiLiedjes.startS')} <input data-start aria-label="${uiAttribute('uiLiedjes.startInSeconden')}" type="number" step=".1" min="0" value="${ms(b.start)}"></label>
        ${btn('listen',icon('play')+' '+uiText('uiLiedjes.hierheen'))}${btn('repeat',uiText('uiLiedjes.herhalen'))}${btn('gap',uiText('uiLiedjes.nietInHetBlad'))}${btn('remove',uiText('tour.skip'),blocks.length===1?'disabled':'')}</div>
        <details ${line>=0?'open':''} ${!rows.length?'hidden':''}><summary>${uiText('uiLiedjes.timingPerRegel')}${rows.length})</summary>
          ${rows.map((r,j)=>`<div class="te-row" data-line="${j}">${btn('line',esc(r.text),`aria-pressed="${line===j}" style="flex:1;text-align:left;white-space:normal;overflow-wrap:anywhere"`)}
            <input data-line-time type="number" step=".1" min="0" aria-label="${uiAttribute('align.line')} ${j+1} in seconden" value="${ms(r.start)}">
            ${btn('now',uiText('firstday.now'),`aria-label="${esc(uiText('uiLiedjes.regelNBegintNu',{n:j+1}))}"`)}</div>`).join('')}</details></div>`}
      </section>`;
    }).join('');
    active=-2;paint();tick();
  }
  function apply(next:Block[],pick=selected,row=-1){
    if(!validBlocks(next,sections.length,length)){message(uiText('uiLiedjes.controleerDeVolgordeEnDe'));return}
    history.push(blocks);if(history.length>80)history.shift();
    changed=true;blocks=next;selected=pick;line=row;
    message(uiText('uiLiedjes.nogNietOpgeslagen'));draw();
  }
  function mark(t:number,row=-1,advance=false){
    const next=structuredClone(blocks),b=next[selected];
    let pick=selected,follow=-1;
    t=ms(t);
    if(row>=0){
      const n=performanceLines(h.song,blocks,length).filter(l=>l.seq===selected).length;
      b.lines??=Array(n).fill(-1);
      while(b.lines.length<n)b.lines.push(-1);
      b.lines[row]=t;
      if(b.ends)b.ends[row]=-1;
      follow=advance?(row+1<n?row+1:-1):row;
    }else{
      next[selected]=moveBlock(b,t-b.start);
      if(advance&&selected+1<blocks.length){
        pick++;
        // Keep tapping past an estimate after a long intro. Never silently
        // move a confirmed cue, a proposal's lyrics or a manual line.
        if(t>=blocks[pick].start && !h.current.rev && !next.some(x=>x.lines?.length)){
          for(let j=pick;j<next.length;j++)next[j].start=ms(t+(blocks[j].start-b.start)*(length-t)/(length-b.start));
        }
      }
    }
    apply(next,pick,follow);
    if(advance)el('.selected')?.scrollIntoView({block:'nearest'});
  }
  async function save(){
    if(saving||!h.valid()||!validBlocks(blocks,sections.length,length))return;
    saving=true;action('save').disabled=true;message(uiText('setlist.saving'));
    const {source,rev,song_rev,signature}=h.current;
    const r=await api<Alignment>('PUT',h.path,{source,rev,song_rev,signature,blocks},true);
    if(!dlg.isConnected||!h.valid())return;
    saving=false;action('save').disabled=false;
    if(r.ok){finish();h.saved(r.j);return}
    const warn=el('.te-notice');warn.hidden=false;
    warn.textContent=r.status===409?uiText('uiLiedjes.deBronOfDeTiming'):
      r.status===404||r.status===403?uiText('uiLiedjes.geenToegangMeerTotDeze'):uiText('uiLiedjes.opslaanLuktNietControleerJe');
    el('main').scrollTop=0;message(uiText('uiLiedjes.nietOpgeslagen'));
  }
  // History is private to the source audience. Load it only on demand.
  // Restoring is a draft and still saves against the current revision.
  const versions:Alignment[]=[];
  const old=dlg.querySelector<HTMLDetailsElement>('.te-history');
  let loadingVersions=false;
  if(old)old.ontoggle=async()=>{
    if(!old.open||versions.length||loadingVersions)return;
    loadingVersions=true;
    const box=el('.te-history .te-row');
    box.textContent='Versies ophalen…';
    const r=await api<{items:Alignment[]}>('GET',h.path+'/history?source='+encodeURIComponent(h.current.source),undefined,true);
    loadingVersions=false;
    if(!dlg.isConnected||!h.valid())return;
    if(!r.ok){box.textContent=uiText('uiLiedjes.versiesOphalenLuktNuNiet');return}
    versions.push(...r.j.items.filter(x=>x.rev<h.current.rev&&x.blocks.length));
    box.innerHTML=versions.length?`<select aria-label="${uiAttribute('uiLiedjes.versieVanDeTiming')}">${versions.map((x,i)=>
      `<option value="${i}">${uiText('firstday.version')} ${x.rev} · ${esc(x.author)}${x.stale?' · nalopen':''}</option>`).join('')}</select>
      ${btn('restore',uiText('uiLiedjes.inladen'))}`:uiText('uiLiedjes.geenEerdereTimingBeschikbaar');
  };
  function finish(){clearInterval(timer);observer.disconnect();unsubscribe();dlg.close();dlg.remove();closeEditor=undefined}
  function exit(){
    if(saving)return;
    if(!changed){finish();return}
    const warn=el('.te-notice');warn.hidden=false;
    warn.innerHTML=`${uiText('uiLiedjes.jeWijzigingenZijnNogNiet')} `+btn('discard',uiText('firstday.throw'))+' '+btn('stay',uiText('uiLiedjes.verderWerken'));
    el('main').scrollTop=0;action('stay').focus();
  }
  dlg.oncancel=e=>{e.preventDefault();exit()};
  dlg.onchange=e=>{
    const f=e.target as HTMLInputElement;
    if(f.matches('[data-section]')){
      const next=structuredClone(blocks);
      next[selected]={seq:+f.value,start:blocks[selected].start};
      apply(next);
      f.value=String(blocks[selected].seq);
    }
    if(f.matches('[data-start],[data-line-time]')){
      const row=f.closest<HTMLElement>('[data-line]');
      if(f.value!=='')mark(f.valueAsNumber,row?+row.dataset.line!:-1);
      // A rejected time must never look like it will be saved.
      if(f.isConnected)f.value=f.defaultValue;
    }
  };
  dlg.onclick=e=>{
    const target=e.target as HTMLElement,b=target.closest<HTMLElement>('[data-te]');
    if(!b||saving)return;
    const i=selected,j=+(target.closest<HTMLElement>('[data-line]')?.dataset.line??-1);
    const next=structuredClone(blocks);
    switch(b.dataset.te){
      case 'exit': case 'cancel': exit();break;
      case 'discard':finish();break;
      case 'stay':el('.te-notice').hidden=true;break;
      case 'play':h.toggle();break;
      case 'save':void save();break;
      case 'tap':mark(h.time(),line,true);break;
      case 'listen':h.seek(blocks[i].start);break;
      case 'preview':preview=!preview;draw();el('main').scrollTop=0;break;
      case 'select':selected=+b.closest<HTMLElement>('[data-pass]')!.dataset.pass!;line=-1;draw();break;
      case 'repeat':case 'gap':{
        const start=blocks[i].start,end=blocks[i+1]?.start??length;
        const split=h.time()>start&&h.time()<end?h.time():(start+end)/2;
        next.splice(i+1,0,{seq:b.dataset.te==='gap'?-1:blocks[i].seq,start:ms(split)});
        apply(next,i+1);break;
      }
      case 'remove':next.splice(i,1);apply(next,Math.min(i,next.length-1));break;
      case 'line':line=j;draw();break;
      case 'now':mark(h.time(),j,true);break;
      case 'proposal':apply(structuredClone(h.current.proposal!.blocks),0);break;
      case 'restore':{
        const prev=versions[el<HTMLSelectElement>('.te-history select').selectedIndex];
        apply(structuredClone(prev.blocks),0);break;
      }
      case 'copy':{
        const src=list[el<HTMLSelectElement>('.te-copy select').selectedIndex];
        const diff=el<HTMLInputElement>('.te-copy input').valueAsNumber;
        apply(src.blocks.map(b=>moveBlock(b,diff)),0);break;
      }
      case 'undo':if(history.length){blocks=history.pop()!;selected=Math.min(selected,blocks.length-1);line=-1;draw()}break;
    }
  };
  dlg.onkeydown=e=>{
    if(e.key==='Escape')e.stopPropagation();
    if((e.target as HTMLElement).matches('input,select'))return;
    if(e.code==='Space'&&!e.repeat&&!preview){e.preventDefault();e.stopPropagation();mark(h.time(),line,true)}
  };
  const timeAt=(e:PointerEvent)=>Math.max(0,Math.min(length,(e.clientX-wave.getBoundingClientRect().left)*length/wave.clientWidth));
  wave.onpointerdown=e=>{
    const edge=(e.target as HTMLElement).closest<HTMLElement>('[data-edge]');
    if(!edge){h.seek(timeAt(e));return}
    const id=+edge.dataset.edge!,x=e.clientX;
    wave.setPointerCapture(e.pointerId);
    wave.onpointermove=ev=>{edge.style.left=position(timeAt(ev))};
    wave.onpointerup=ev=>{
      wave.onpointermove=wave.onpointerup=null;
      selected=id;line=-1;
      if(Math.abs(x-ev.clientX)>3&&!preview)mark(timeAt(ev));
      draw();
    };
    wave.onpointercancel=()=>{wave.onpointermove=wave.onpointerup=null;draw()};
  };
  closeEditor=finish;
  const unsubscribe=onPeaks(paint);
  const observer=new ResizeObserver(paint);observer.observe(wave);
  const timer=window.setInterval(tick,100);
  dlg.showModal();draw();
  message(changed?uiText('uiLiedjes.controleerDeCorrectieVoorJe'):h.current.private?uiText('firstchannel.private'):uiText('uiLiedjes.voorDeBand'));
  const current=()=>dlg.isConnected&&h.valid();
  for(const src of h.waves) void loadOverview(src,current).then(loaded=>{if(loaded&&current())paint()});
}
