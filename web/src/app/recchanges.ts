import { t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// The recording and the editor share one per-member review queue. Never
// advance its cursor when merely mounting the badge or dismissing the dialog.
import { t as labelText } from './i18n.ts';
import { api, esc, full, toast } from './core.ts';
import { icon } from './icons.ts';
import { ago } from './quorum.ts';
import { drawPeaks, onPeaks } from './recpeaks.ts';
import * as P from './recplayer.ts';
import { clockT } from '../music/viewport.ts';
import { audibleSpans, previewSpan, review, type Edit, type Review, type Snapshot } from '../music/recchanges.ts';
import type { Rec } from './recordings.ts';

interface Host {
  current: () => boolean;
  canReview: () => boolean;
  play: (doc:Edit) => P.PRec;
  save: (doc:Edit, rev:number) => Promise<boolean>;
  title: (song:number) => string;
}
const names = uiTable(() => ({
  added:uiText('uiOpnames.liedjeToegevoegd'),removed:uiText('uiOpnames.liedjeVerwijderd'),split:uiText('uiOpnames.segmentGesplitst'),merged:uiText('uiOpnames.segmentenSamengevoegd'),
  edge:uiText('uiOpnames.grensVerschoven'),rename:uiText('uiOpnames.naamGewijzigd'),link:uiText('uiOpnames.koppelingGewijzigd'),skip:uiText('tour.skip'),gain:uiText('uiOpnames.volumeGewijzigd'),
  norm:'Normaliseren',marks:uiText('uiOpnames.markeringGewijzigd'),omit:uiText('uiOpnames.weglatenBijPubliceren'),keep:uiText('firstcard.save'),
}));
const num = (n:number) => n.toLocaleString('nl-NL',{maximumFractionDigits:3});
const author = (c:Review)=>c.by.name || (c.by.author ? uiText('uiOpnames.eenBandlid') : 'Akkoord');
const fmt = (c: Review, value:string, host:Host) => {
  if(c.kind==='edge')return clockT(+value);
  if(c.kind==='gain')return num(+value)+' dB';
  if(c.kind==='link'){
    const [song,version,item]=value.split('/').map(Number);
    return song ? (host.title(song)||`${uiText('uiLiedjes.liedje')} `+song)+(version?' · versie '+version:'')+(item>=0?' · plek '+(item+1):'') : uiText('uiOpnames.geenLiedje');
  }
  if(['skip','norm','keep','omit'].includes(c.kind))return value==='true'?uiText('common.on'):uiText('firstday.off');
  return value||uiText('uiAgenda.geen');
};
let closeStale: (()=>void) | undefined;
export const checkReview = () => closeStale?.();

const mounted = new WeakMap<HTMLElement,Rec>();
export async function changeBadge(el: HTMLElement, rec: Rec, host: Host) {
  checkReview();
  if (!full() || rec.state==='uploading' || !rec.duration) return;
  const rev=rec.rev, path=`/api/recordings/${rec.id}/changes`;
  if(el.dataset.rev===String(rev) && mounted.get(el)===rec)return;
  mounted.set(el,rec);
  el.dataset.recording=String(rec.id);
  el.dataset.rev=String(rev);
  el.replaceChildren();
  const r=await api<{rev:number; history:Snapshot[]}>('GET',path,undefined,true);
  if(!el.isConnected || !host.current() || rec.rev!==rev || el.dataset.recording!==String(rec.id))return;
  if(!r.ok || r.j.rev!==rev || (r.j.history.length && r.j.history.at(-1)?.rev!==rev)){ delete el.dataset.rev; return }
  const history=r.j.history;
  const items=review(history);
  if(!items.length)return;
  const authors=[...new Set(items.map(author))];
  const count=tn('recChanges.count',items.length);
  el.innerHTML=`<div><span>${count} ${uiText('uiOpnames.sindsJeLaatsteKeer')} <small>${uiText('uiAgenda.door')} ${esc(authors[0])}${authors.length>1?' '+uiText('recChanges.andOthers'):''}</small></span>
    <button class="sm">${uiText('uiOpnames.wijzigingenBekijken')} ${icon('right')}</button></div>`;
  el.querySelector('button')!.onclick=()=>{
    if(!host.current() || rec.rev!==rev || !host.canReview()) {toast(uiText('uiOpnames.wachtTotDeOpnameIs'));return}
    openChanges(rec,rev,host,history,items,async()=>{
      const res=await api('POST',path+'/seen',{rev},true);
      if(!res.ok){toast(res.status===409?uiText('uiOpnames.erZijnNieuweWijzigingenOpen'):uiText('uiOpnames.gezienOpslaanIsNietGelukt'));return false}
      if(el.dataset.rev===String(rev))el.replaceChildren();
      return true;
    });
  };
}

let repaint: (()=>void)|undefined;
onPeaks(()=>repaint?.());

function openChanges(r:Rec,rev:number,host:Host,history:Snapshot[],items:Review[],seen:()=>Promise<boolean>) {
  const d=document.createElement('dialog');
  d.id='recReview';
  d.setAttribute('aria-labelledby','rcTitle');
  d.innerHTML=`<header><strong id="rcTitle">${uiText('uiOpnames.wijzigingenBekijken')}</strong><button class="sm" data-action="close" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></header>
   <div class="rc-body">
    <article aria-live="polite"></article>
    <div class="rc-graph"><canvas aria-label="${uiAttribute('uiOpnames.golfvormMetDeOudeEn')}"></canvas><i hidden></i></div>
    <div class="rc-play"><button data-action="before" aria-keyshortcuts="V"></button><button data-action="after" aria-keyshortcuts="N"></button></div>
    <p class="rc-status small" role="status"></p>
    <div class="rc-actions"><button data-action="restore">${icon('undo')} ${uiText('uiLiedjes.terugzetten')}</button><button data-action="seen">${icon('check')} ${uiText('uiOpnames.allesGezien')}</button></div>
   </div>
   <footer><button data-action="prev" aria-keyshortcuts="ArrowLeft">${icon('left')} ${uiText('firstmovie.prev')}</button><button class="pri" data-action="next" aria-keyshortcuts="ArrowRight"></button></footer>`;
  document.body.append(d);
  const $=(key:string)=>d.querySelector<HTMLButtonElement>(`[data-action="${key}"]`)!;
  const status=d.querySelector<HTMLElement>('.rc-status')!;
  const canvas=d.querySelector('canvas')!, line=d.querySelector('i')!;
  const docs=[history[0].edit,history.at(-1)!.edit];
  const original=P.editMode(), position=P.playing()?.id===r.id?P.pos():0;
  let idx=0, side=1, active=-1, busy=false, frame=0, touched=false;
  const current=()=>host.current() && rev===r.rev && host.canReview();
  const change=()=>items[idx];
  const span=()=>previewSpan(change(),r.duration);
  function paint() {
    const {start,end}=span(), sec=end-start;
    const W=canvas.clientWidth,H=canvas.clientHeight, scale=Math.min(devicePixelRatio,2);
    if(!W || !H || sec<=0)return;
    const g=canvas.getContext('2d')!, style=getComputedStyle(canvas);
    canvas.width=W*scale; canvas.height=H*scale; g.scale(scale,scale);
    const x=(t:number)=>Math.max(0,Math.min(W,W*(t-start)/sec));
    const accent=style.getPropertyValue('--acc').trim()||'#c8552a';
    g.fillStyle=style.color;
    drawPeaks(g,{id:r.id,peaks:r.peaks,duration:r.duration,W,seconds:sec,mid:H/2,amp:(H-74)/2,
      at:i=>[start+i*sec/W,start+(i+1)*sec/W]});
    for(const [i,doc] of docs.entries()){
      const y=i?H-33:11;
      g.strokeStyle=i?accent:style.color;g.lineWidth=1.5;
      g.setLineDash(i?[]:[4,3]);
      for(const ch of doc.chapters){
        if(ch.end<=start||ch.start>=end)continue;
        const a=x(ch.start),b=x(ch.end);
        if(i){g.fillStyle=accent;g.globalAlpha=.24;g.fillRect(a,y,b-a,22);g.globalAlpha=1}
        g.strokeRect(a+1,y,Math.max(1,b-a-2),22);
        if(b-a>40){g.fillStyle=style.color;g.font='600 12px Inter, sans-serif';g.fillText(ch.title||uiText('uiLiedjes.liedje'),a+5,y+15,b-a-10)}
      }
      for(const k of doc.skips) {
        const a=x(k.start),b=x(k.end);
        if(b<=a)continue;
        g.fillStyle=style.color;g.globalAlpha=.35;g.fillRect(a,y,b-a,22);g.globalAlpha=1;
        g.strokeRect(a,y,b-a,22);
      }
    }
    const c=change(), x0=x(c.start), x1=x(c.end);
    g.fillStyle=accent;g.globalAlpha=.18;g.fillRect(x0,34,Math.max(2,x1-x0),H-68);
    g.globalAlpha=1;g.fillRect(x0,34,2,H-68);g.fillRect(x1-2,34,2,H-68);
  }
  function controls(){
    for(const [i,k] of ['before','after'].entries()){
      $(k).innerHTML=icon(active===i?'pause':'play')+(i?` ${uiText('copy.after')}`:` ${uiText('copy.before')}`)+` <kbd>${i?'N':'V'}</kbd>`;
      $(k).setAttribute('aria-pressed',String(active===i));
    }
  }
  function stop(){
    cancelAnimationFrame(frame);
    if(touched && P.playing()?.id===r.id){ P.pause();P.seek(position) }
    active=-1;line.hidden=true;controls();
  }
  function play(i:number){
    const was=active===i;
    stop();
    if(was||!current())return;
    const doc=docs[i], at=span(), pieces=audibleSpans(at,doc.skips);
    side=i;
    if(!pieces.length){status.textContent=uiText('uiOpnames.ditHeleStukWordtOvergeslagen');return}
    touched=true;P.pause();
    P.loadRec({...host.play(doc),short:null});
    P.setEditMode('all');
    P.playPlan(pieces);
    active=i;controls();
    function tick(){
      if(!d.open)return;
      if(!P.auditioning() || !P.isPlaying()){active=-1; controls();line.hidden=true;return}
      line.hidden=false;
      line.style.left=100*Math.max(0,Math.min(1,(P.pos()-at.start)/(at.end-at.start)))+'%';
      frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
  }
  function draw(){
    stop();
    const c=change(), s=span();
    const title=names[c.kind]+(c.delta!=null?` (${c.delta>0?'+':''}${num(c.delta)} s)`:'');
    d.querySelector('article')!.innerHTML=`<div class="rc-meta"><b>${idx+1} ${uiText('uiAgenda.van')} ${items.length}</b><span>${esc(author(c))} · ${ago(Date.now()-c.by.at*1000)}</span></div>
      <h2>${title}</h2><div class="rc-diff"><span><small>${uiText('copy.before')}</small>${esc(fmt(c,c.from,host))}</span><span><small>${uiText('copy.after')}</small>${esc(fmt(c,c.to,host))}</span></div>`;
    status.textContent=`${clockT(s.start)} – ${clockT(s.end)} ${uiText('uiOpnames.bovenOudOnderNieuw')}`;
    $('prev').disabled=idx===0;
    $('next').innerHTML=idx===items.length-1?labelText('runband.finish')+' '+icon('check'):`${uiText('firstmovie.next')} `+icon('right');
    $('restore').hidden=!!r.read_only && c.kind!=='marks';
    paint();
  }
  async function act(k:string){
    if(busy)return;
    if(k==='close'){d.close();return}
    if(!current()){d.close();toast(uiText('uiOpnames.deOpnameIsGewijzigdOpen'));return}
    if(k==='before'||k==='after'){ play(k==='before'?0:1);return }
    if(k==='prev'||(k==='next'&&idx<items.length-1)){
      idx=Math.max(0,idx+(k==='prev'?-1:1));draw();return;
    }
    busy=true;stop();
    try {
      if(k==='restore'){
        if(await host.save(change().restore(),rev)){ d.close();toast(uiText('uiOpnames.wijzigingTeruggezetDeAndereBewerkingen')) }
      } else if(await seen()) d.close();
    } finally {busy=false}
  }
  d.onclick=e=>{const b=(e.target as HTMLElement).closest<HTMLElement>('[data-action]');if(b)void act(b.dataset.action!)};
  d.onkeydown=e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    const k=({ArrowLeft:'prev',ArrowRight:'next',v:'before',V:'before',n:'after',N:'after',' ':side?'after':'before'} as Record<string,string>)[e.key];
    if(k){e.preventDefault();e.stopPropagation();if(!e.repeat)void act(k)}
  };
  const observer=new ResizeObserver(paint);
  const leave=()=>d.close();
  window.addEventListener('popstate',leave);
  d.onclose=()=>{
    window.removeEventListener('popstate',leave);
    stop();observer.disconnect();repaint=undefined;closeStale=undefined;
    if(touched&&P.playing()?.id===r.id){ P.setEditMode(original); if(host.current())P.sync(host.play(r)) }
    d.remove();
  };
  closeStale=()=>{if(!current()&&!busy)d.close()};
  d.showModal();observer.observe(canvas);repaint=paint;draw();
}

export const CHANGES_CSS=`
.rc-badge:empty{display:none}
.rc-badge:not(:empty){width:100%;margin:6px 0}
.rc-badge>div,.rc-meta,.rc-actions,#recReview header,#recReview footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.rc-badge>div{border:1px solid var(--line);background:var(--card);padding:8px 10px;border-radius:12px;font-size:14px}
.rc-badge small{color:var(--mut)}
#recReview{box-sizing:border-box;width:min(650px,calc(100vw - var(--safe-l) - var(--safe-r) - 24px));max-width:none;max-height:calc(100dvh - var(--safe-y) - var(--safe-end) - 24px);overflow:auto;border:1px solid var(--line);margin:auto;padding:0;border-radius:18px;background:var(--bg);color:var(--ink);box-shadow:0 18px 60px #0003}
#recReview::backdrop{background:#12161fb3}
#recReview header,#recReview footer{position:sticky;z-index:1;background:var(--bg);padding:12px 18px}
#recReview header{top:0;border-bottom:1px solid var(--line)}
#recReview footer{bottom:0;border-top:1px solid var(--line)}
.rc-body{padding:18px}.rc-meta,.rc-status{color:var(--mut);font-size:14px;overflow-wrap:anywhere}
.rc-body h2{margin:8px 0 16px;font-size:22px;line-height:1.2}
.rc-diff,.rc-play{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.rc-diff>span{display:grid;gap:3px;align-content:start;padding:9px 12px;background:var(--card);overflow-wrap:anywhere;border-radius:9px;border:1px solid var(--line)}
.rc-diff small{color:var(--mut);font-weight:600}.rc-diff>span+span{border-left:3px solid var(--acc)}
.rc-graph{position:relative;overflow:hidden;background:var(--card);border-radius:9px;margin:12px 0}
.rc-graph canvas{width:100%;height:164px;display:block}
.rc-graph i{position:absolute;top:0;bottom:0;width:2px;background:var(--ink)}
.rc-status{margin:10px 0 16px}.rc-actions button{font-size:14px}
.rc-play button[aria-pressed=true]{color:var(--bg);background:var(--ink)}
.rc-play kbd{font-size:12px;border:1px solid var(--line);border-radius:5px;padding:2px 6px}
@media(max-width:600px){
  #recReview header,#recReview footer,.rc-body{padding:12px}
  .rc-body h2{font-size:19px;margin:10px 0}.rc-graph canvas{height:124px}
  .rc-actions button{padding-inline:7px}.rc-play kbd{display:none}
  .rc-badge button{width:100%}.rc-badge small{display:block}
  #recReview button{min-height:42px}
}
`;
