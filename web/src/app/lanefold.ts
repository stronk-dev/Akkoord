import { LEGACY_SHARED_PART } from '../song/lanes.ts';
import { t as uiText, tn, uiAttribute } from './i18n.ts';
// The native editing buffer holds a single character for a folded block.
// Every consumer of #src (save, drafts, transpose, diff and alignment) reads
// expanded text and uses offsets into that text. Only painting and hit tests
// need the mapping between the two sets of rows.
import { meets } from '../music/instruments.ts';
import { sourceHistory, type Frame } from '../song/partedit.ts';
import { parseSong, rowOf } from '../song/parse.ts';
import { esc, undoToast, type CtxItem } from './core.ts';

interface Fold { line:string; count:number; part:string; section:string; summary:string }
const key = 'akkoord.ed.lanes';
const marker = /[\uE100-\uF8FF]/g;
export function folding(ta: HTMLTextAreaElement, parts:()=>{mine:string[];names:string[]}, highlight:()=>void, edit:(row:number)=>void) {
  const names = () => parts().names;
  const tokens = new Map<string,Fold>();
  const proto = HTMLTextAreaElement.prototype;
  const property = (k:string) => Object.getOwnPropertyDescriptor(proto,k)!;
  const native = property('value'), read = ():string => native.get!.call(ta);
  const position = (k:string):number => property(k).get!.call(ta);
  const expand = (v:string) => tokens.size ? v.replace(marker,m=>tokens.get(m)?.line??m) : v;
  const visible = new Map<number,boolean>();
  const stored = localStorage.getItem(key);
  let mode = stored==='show'||stored==='hide' ? stored : 'mine';
  const display = new Map<number,{at:number; fold:Fold}>();
  const hidden = new Set<number>();
  const actions=document.createElement('div');
  actions.className='edPartActions';
  ta.after(actions);
  const positionActions=()=>{ actions.style.transform=`translateY(${-ta.scrollTop}px)` };
  ta.addEventListener('scroll',positionActions);
  actions.addEventListener('click',e=>{
    const b=(e.target as Element).closest<HTMLElement>('[data-staff]');
    if (b && !ta.readOnly) edit(+b.dataset.staff!);
  });
  function heading() {
    const mine=parts().mine[0];
    return uiText('uiLiedjes.partijen2')+(mode==='mine' && mine ? ' · '+mine : '');
  }
  function paintActions() {
    actions.innerHTML=[...display.entries()].map(([row,info])=>
      `<button type="button" class="sm" data-staff="${row}" aria-label="${esc(info.fold.part)} ${uiAttribute('uiLiedjes.bewerken')}" style="top:${info.at*1.45}em">${uiText('firstchannel.edit')}</button>`).join('');
    positionActions();
  }
  const selection=()=>({start:ta.selectionStart,end:ta.selectionEnd,scroll:ta.scrollTop});
  const snapshot=():Frame=>({value:ta.value,...selection()});
  const history=sourceHistory(snapshot());
  let replay=false, program=false;
  function move(redo:boolean) {
    if (ta.readOnly || history.value()!==ta.value) return false;
    const frame=history.move(redo);
    if (!frame) return false;
    replay=true;
    try {
      put(frame.value); ta.setSelectionRange(frame.start,frame.end); ta.scrollTop=frame.scroll;
      ta.dispatchEvent(new Event('input',{bubbles:true}));
    } finally { replay=false }
    return true;
  }
  document.addEventListener('keydown',e=>{
    if (e.defaultPrevented || (!e.ctrlKey&&!e.metaKey) || e.altKey || ta.readOnly || !ta.offsetWidth ||
        document.querySelector('dialog[open]')) return;
    const target=e.target as HTMLElement;
    if (target!==ta && target!==document.body && !target.closest?.('#edTools,.edPartActions')) return;
    const k=e.key.toLowerCase();
    if (k!=='z' && k!=='y') return;
    e.preventDefault();
    move(k==='y'||e.shiftKey);
  });
  let memory = '', unfolded = '';
  function sync() {
    const v=read();
    if(v===memory)return;
    memory=v; unfolded=expand(v);
    display.clear(); hidden.clear();
    if(!tokens.size)return;
    let row=0;
    for(const [at,line] of v.split('\n').entries()){
      const fold=tokens.get(line);
      if(fold) {
        display.set(row,{at,fold});
        for(let i=1;i<fold.count;i++)hidden.add(row+i);
      }
      row+=fold?.count??1;
    }
  }
  function put(value:string) {
    tokens.clear(); display.clear(); hidden.clear(); memory=unfolded='';
    const lines=value.split('\n'), song=parseSong(value,names());
    let id=0xe100;
    const every=song.sections.flatMap(s=>{
      const inLane=new Set(s.lanes?.flatMap(l=>l.lines));
      const rows=s.lines.filter(l=>!inLane.has(l)&&['chords','pair','lyric'].includes(l.kind));
      return (s.lanes??[]).map(l=>({l,section:s.name,anchor:rows.findIndex(line=>rowOf.get(line)===l.anchor)+1}));
    });
    const mine=parts().mine;
    for(const {l,section,anchor} of every.reverse()){
      const own=l.part===LEGACY_SHARED_PART||mine.some(m=>m.toLowerCase()===l.part.toLowerCase()||meets(m,l.part));
      if(visible.get(l.row) ?? (mode==='show'||mode==='mine'&&own))continue;
      while(id<=0xf8ff&&value.includes(String.fromCharCode(id)))id++;
      if(id>0xf8ff)break;
      const ch=String.fromCharCode(id++), block=lines.splice(l.row,l.end-l.row,ch);
      const n=Math.max(1,...block.slice(1).map(s=>(s.match(/\|+/g)?.length??0)-1));
      tokens.set(ch,{line:block.join('\n'),count:block.length,part:l.part,section,summary:l.part+' · '+tn('tabsheet.measures',n)+(anchor?' · '+uiText('tabsheet.underLine',{n:anchor}):'')});
    }
    native.set!.call(ta,lines.join('\n'));
    sync();paintActions();
  }
  const docPos = (i:number) => tokens.size ? expand(read().slice(0,i)).length : i;
  const foldPos = (i:number) => {
    if(!tokens.size)return i;
    const raw=read();
    for(const m of raw.matchAll(marker)){
      const n=tokens.get(m[0])?.line.length;
      if(!n||i<=m.index!)continue;
      i=Math.max(m.index!,i-n+1);
    }
    return i;
  };
  const screenRow = (row:number) => {
    sync(); let n=row;
    for(const [r,{fold}] of display) if(row>r)n-=Math.min(fold.count-1,row-r);
    return n;
  };
  const sourceRow = (row:number) => {
    sync(); let n=row;
    for(const {at,fold} of display.values()) if(row>at)n+=fold.count-1;
    return n;
  };
  const redraw = () => {
    const {value,selectionStart:a,selectionEnd:b,scrollTop}=ta;
    history.breakGroup(); put(value); ta.setSelectionRange(a,b); ta.scrollTop=scrollTop; positionActions(); highlight();
  };
  // Programmatic edits may address a cell in a folded staff, e.g. a
  // chord moved on the sheet. Reveal it before mapping the selection.
  function revealRange(a:number,b:number) {
    sync();
    if(!display.size)return;
    const raw=read();
    let changed=false, extra=0;
    for(const m of raw.matchAll(marker)) {
      const f=tokens.get(m[0]);
      if(!f)continue;
      const start=m.index!+extra;
      extra+=f.line.length-1;
      if([a,b].some(i=>start<i && i<start+f.line.length)){
        const row=sourceRow(raw.slice(0,m.index).split('\n').length-1);
        visible.set(row,true);
        changed=true;
      }
    }
    if(changed)redraw();
  }
  const toggle = (row:number) => {
    if(!display.has(row) && !parseSong(ta.value,names()).sections.some(s=>s.lanes?.some(l=>l.row===row)))return false;
    visible.set(row,display.has(row));
    redraw();
    return true;
  };
  // Only this editor uses a projection. Never change the native prototype.
  Object.defineProperty(ta,'value',{get(){sync();return unfolded},set(v:string){visible.clear();put(v);history.reset(snapshot())},configurable:true});
  for(const k of ['selectionStart','selectionEnd'])Object.defineProperty(ta,k,{
    get:()=>docPos(position(k)),set:(i:number)=>property(k).set!.call(ta,foldPos(i)),configurable:true,
  });
  ta.setSelectionRange=(a,b,d)=>proto.setSelectionRange.call(ta,foldPos(a),foldPos(b),d);
  ta.setRangeText=(s,a=ta.selectionStart,b=ta.selectionEnd,mode='preserve')=>{
    revealRange(a,b);
    proto.setRangeText.call(ta,s,foldPos(a),foldPos(b),mode);
  };
  const copy = (e:ClipboardEvent)=>{
    const selection=read().slice(position('selectionStart'),position('selectionEnd'));
    if(!e.clipboardData||selection===expand(selection))return;
    e.preventDefault();e.clipboardData.setData('text/plain',expand(selection));
    if(e.type==='cut'&&!ta.readOnly)document.execCommand('delete');
  };
  ta.addEventListener('copy',copy);ta.addEventListener('cut',copy);
  ta.addEventListener('beforeinput',e=>{
    if (e.inputType==='historyUndo' || e.inputType==='historyRedo') {
      if (e.cancelable) {e.preventDefault();move(e.inputType==='historyRedo')}
      return;
    }
    if (!program) history.before(selection());
    if(!tokens.size||ta.selectionStart!==ta.selectionEnd)return;
    const i=position('selectionStart'), raw=read();
    if(e.inputType?.startsWith('insert') && e.inputType!=='insertLineBreak'&&(tokens.has(raw[i])||tokens.has(raw[i-1]))){
      e.preventDefault(); toggle(sourceRow(raw.slice(0,i).split('\n').length-1));
    }
  });
  ta.addEventListener('input',e=>{
    if (replay) {paintActions();return}
    const now=read(), before=memory;
    for(const [ch,f] of tokens)if(!program && before.includes(ch)&&!now.includes(ch)&&!now.includes(f.line)){
      undoToast(f.section?uiText('tabsheet.removedSection',{part:f.part,section:f.section}):uiText('tabsheet.removed',{part:f.part}),()=>{
        if(ta.value!==expand(now))return;
        ta.focus(); move(false);
      });
      break;
    }
    sync();
    // Joining two lines with Backspace can leave a marker in mid-line.
    // Restore the editable text while retaining the expanded caret offsets.
    if(tokens.size && now.split('\n').some(l=>l.length>1&&expand(l)!==l)) {
      const {selectionStart:a,selectionEnd:b}=ta;
      tokens.clear();
      native.set!.call(ta,unfolded);
      ta.setSelectionRange(a,b);
      sync();
    }
    const type=(e as InputEvent).inputType;
    if (type==='historyUndo'||type==='historyRedo') {
      // A non-cancellable native undo (including execCommand) has already
      // changed the buffer. Reconcile it with the projected source.
      if (history.move(type==='historyRedo')?.value!==ta.value) history.reset(snapshot());
    } else history.record(snapshot(),program?'':type,Date.now());
    paintActions();
  },true);
  function menuItems():CtxItem[] {
    return [['mine',uiText('uiLiedjes.mijnPartijOpenRestIngeklapt')],['show',uiText('uiLiedjes.allesOpen')],['hide',uiText('uiLiedjes.allesIngeklapt')]].map(([value,label])=>({
      label,on:mode===value,run:()=>{
        mode=value;visible.clear();localStorage.setItem(key,mode);redraw();
        ta.focus({preventScroll:true});
      },
    }));
  }
  return {heading,toggle,revealRange,screenRow,sourceRow,redraw,menuItems,move,
    beginEdit(){history.before(selection());history.breakGroup();program=true},
    endEdit(){program=false},
    paint(row:number){
    const info=display.get(row);
    if(info)return '<span class="h-k h-summary">▸ '+esc(info.fold.summary)+'</span>';
    return hidden.has(row)?'':null;
  }};
}
