// A shared cue contains only relative positions and a few known read panels.
// Each device renders its own permitted contents. Never copy DOM or filters.
import { $, closeInspector, inspectorOpen } from './core.ts';
import { followPanes } from './songs.ts';
import type { Destination } from './sessionroute.ts';

function songPanel():Destination['panel'] {
  if(!inspectorOpen())return;
  if($('inspB').querySelector(':scope > [data-song-actions]'))return 'actions';
  if($('inspB').querySelector(':scope > #sRecs'))return 'sources';
}
function areas(d:Destination){
  const view=document.querySelector<HTMLElement>('.view.active');
  const inside=(selector:string)=>view?.querySelector<HTMLElement>(selector);
  const side=['liedjes','song','setlijsten','set'].includes(d.view)?inside('.slist'):
    ['recording','night','opnames','album'].includes(d.view)?inside('#rList'):null;
  // Only these split panes own their own scroll. For example Planner and
  // Scene scroll the view itself, not their inner content wrappers.
  const main=d.view==='song'||d.view==='liedjes'||d.view==='slot'?null:
    inside(':scope > .setl,:scope > .recm')||view;
  const panel=(d.view==='planner'&&(d.id||d.day)||d.panel)&&inspectorOpen()?$('inspB'):null;
  return {main,side,panel};
}
type Area=HTMLElement|null|undefined;
function fraction(el:Area){
  if(el && el.clientHeight && el.scrollHeight>el.clientHeight)
    return Math.max(0,Math.min(10000,Math.round(el.scrollTop*10000/(el.scrollHeight-el.clientHeight))))||undefined;
}
function scroll(el:Area,at=0){
  if(el && el.clientHeight)el.scrollTop=at*(el.scrollHeight-el.clientHeight)/10000;
}
export function withPanes(d?:Destination):Destination|undefined{
  if(!d || d.podium || d.view==='slot')return d;
  if(d.view==='song'){
    d.library=innerWidth>900?($('vSongs').dataset.list==='1'?'open':'closed'):undefined;
    d.panel=songPanel();
  }
  const {main,side,panel}=areas(d);
  if(main)d.scroll=fraction(main);
  if(d.view!=='song'||d.library==='open')d.side=fraction(side);
  d.panelScroll=fraction(panel);
  return d;
}

let sharedPanel:Destination['panel'];
let late:MutationObserver|undefined;
function clearPanel(){
  if(sharedPanel && sharedPanel===songPanel())closeInspector();
  sharedPanel=undefined;
}
export function resetPanes(keep=false){
  late?.disconnect();
  followPanes();
  if(keep)sharedPanel=undefined;else clearPanel();
}
export function followLayout(d:Destination){
  late?.disconnect();
  followPanes(d.view==='liedjes'?'only':d.view==='song'?d.library||'auto':undefined);
  if(sharedPanel!==d.panel)clearPanel();
}
export function followPositions(d:Destination){
  // The song has mounted and its sources are bound to this version.
  if(d.view==='song' && d.panel && d.panel!==songPanel() && !inspectorOpen()){
    const button=$(d.panel==='actions'?'sInfo':'sRecBtn');
    if(!button.hidden){button.click();sharedPanel=songPanel()}
  }
  const align=()=>{
    const {main,side,panel}=areas(d);
    scroll(main,d.scroll);
    scroll(side,d.side);
    if(!d.panel||d.panel===songPanel())scroll(panel,d.panelScroll);
  };
  align();
  // Sources and lists can arrive in batches after the route has returned.
  // Never run an old callback after a new cue or after leaving following.
  late?.disconnect();
  if(d.side||d.scroll||d.panelScroll){
    const {main,side,panel}=areas(d);
    const observer=late=new MutationObserver(align);
    for(const area of [d.scroll&&main,d.side&&side,d.panelScroll&&panel]){
      if(area)observer.observe(area,{childList:true,subtree:true});
    }
  }
}

const sharedArea='.view.active,.slist,.setl,.recm,#rList,#inspB';
export function watchPanes(changed:()=>void,manual:()=>void){
  const observer=new MutationObserver(changed);
  observer.observe($('insp'),{attributes:true,attributeFilter:['hidden']});
  observer.observe($('inspB'),{childList:true});
  addEventListener('scroll',e=>{
    if(e.target instanceof HTMLElement && e.target.matches(sharedArea))changed();
  },{capture:true,passive:true});
  // Scroll events alone cannot distinguish a remote cue from local input.
  for(const event of ['wheel','touchmove'])addEventListener(event,e=>{
    if(!(e.target instanceof Element)||e.target.closest('#pages,#stage,#recNow,#recMini,.pop,dialog'))return;
    if(e.target.closest(sharedArea))manual();
  },{capture:true,passive:true});
  addEventListener('click',e=>{
    if(e.isTrusted && e.target instanceof Element && e.target.closest('#sInfo,#sRecBtn,#inspX,#pEdit,#sBack,#sAdd,#sFind,#sFilter'))manual();
  },true);
}
