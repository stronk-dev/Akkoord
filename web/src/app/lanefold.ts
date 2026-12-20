// The native editing buffer holds a single character for a folded block.
// Every consumer of #src (save, drafts, transpose, diff and alignment) reads
// expanded text and uses offsets into that text. Only painting and hit tests
// need the mapping between the two sets of rows.
import { parseSong } from '../song/parse.ts';
import { esc, undoToast } from './core.ts';

interface Fold { line:string; count:number; part:string; section:string; summary:string }
const key = 'akkoord.ed.lanes';
const marker = /[\uE100-\uF8FF]/g;
export function folding(ta: HTMLTextAreaElement, names:()=>readonly string[], highlight:()=>void) {
  const tokens = new Map<string,Fold>();
  const proto = HTMLTextAreaElement.prototype;
  const property = (k:string) => Object.getOwnPropertyDescriptor(proto,k)!;
  const native = property('value'), read = ():string => native.get!.call(ta);
  const position = (k:string):number => property(k).get!.call(ta);
  const expand = (v:string) => tokens.size ? v.replace(marker,m=>tokens.get(m)?.line??m) : v;
  const visible = new Set<number>();
  let all = localStorage.getItem(key)==='show';
  const display = new Map<number,{at:number; fold:Fold}>();
  const hidden = new Set<number>();
  const button = document.getElementById('edFold')!;
  function state(hasParts:boolean) {
    button.hidden=!hasParts;
    button.textContent=all?'Partijen inklappen':'Partijen uitklappen';
    button.setAttribute('aria-expanded',String(all));
  }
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
    const every=song.sections.flatMap(s=>(s.lanes??[]).map(l=>({l,section:s.name})));
    state(every.length>0);
    for(const {l,section} of every.reverse()){
      if(visible.has(l.row)!==all)continue;
      while(id<=0xf8ff&&value.includes(String.fromCharCode(id)))id++;
      if(id>0xf8ff)break;
      const ch=String.fromCharCode(id++), block=lines.splice(l.row,l.end-l.row,ch);
      const n=Math.max(1,...block.slice(1).map(s=>(s.match(/\|+/g)?.length??0)-1));
      tokens.set(ch,{line:block.join('\n'),count:block.length,part:l.part,section,summary:l.part+' · '+n+(n===1?' maat':' maten')});
    }
    native.set!.call(ta,lines.join('\n'));
    sync();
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
    put(value); ta.setSelectionRange(a,b); ta.scrollTop=scrollTop; highlight();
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
        if(all)visible.delete(row);else visible.add(row);
        changed=true;
      }
    }
    if(changed)redraw();
  }
  const toggle = (row:number) => {
    if(!display.has(row) && !parseSong(ta.value,names()).sections.some(s=>s.lanes?.some(l=>l.row===row)))return false;
    if(display.has(row)===all)visible.delete(row);else visible.add(row);
    redraw();
    return true;
  };
  // Only this editor uses a projection. Never change the native prototype.
  Object.defineProperty(ta,'value',{get(){sync();return unfolded},set(v:string){visible.clear();put(v)},configurable:true});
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
    if(!tokens.size||ta.selectionStart!==ta.selectionEnd)return;
    const i=position('selectionStart'), raw=read();
    if(e.inputType?.startsWith('insert') && e.inputType!=='insertLineBreak'&&(tokens.has(raw[i])||tokens.has(raw[i-1]))){
      e.preventDefault(); toggle(sourceRow(raw.slice(0,i).split('\n').length-1));
    }
  });
  ta.addEventListener('input',()=>{
    const now=read(), before=memory;
    for(const [ch,f] of tokens)if(before.includes(ch)&&!now.includes(ch)&&!now.includes(f.line)){
      undoToast(f.part+(f.section?' in '+f.section:'')+' weggehaald.',()=>{
        if(read()!==now)return;
        ta.focus(); document.execCommand('undo');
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
    if(button.hidden || !display.size)state(unfolded.includes(':')&&parseSong(unfolded,names()).sections.some(s=>s.lanes?.length));
  },true);
  button.onclick=()=>{all=!all;visible.clear();localStorage.setItem(key,all?'show':'hide');redraw()};
  return {toggle,revealRange,screenRow,sourceRow,redraw,paint(row:number){
    const info=display.get(row);
    if(info)return '<span class="h-k">▸ '+esc(info.fold.summary)+'</span>';
    return hidden.has(row)?'':null;
  }};
}
