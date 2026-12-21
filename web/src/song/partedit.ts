// History retains only actual source edits. Projected staff markers,
// highlights and folding preferences never enter it.
import { parseSong, rowOf } from './parse.ts';
import { staffGroups } from './staff.ts';
import { drumRow, LEGACY_SHARED_PART } from './lanes.ts';

export interface Selection { start:number; end:number; scroll:number }
export interface Frame extends Selection { value:string }
export function sourceHistory(initial: Frame) {
  let current = initial, lastTime=0, lastType='';
  const previous:Frame[]=[], next:Frame[]=[];
  const reset = (state:Frame) => {current=state; previous.length=next.length=0; lastType=''};
  const select = (selection:Selection) => {current={...current,...selection}};
  function record(state:Frame, type='', time=0) {
    if (state.value===current.value) return;
    // Merge consecutive typed characters, never a paste, a selection
    // replacement, a toolbar action or typing at another caret.
    const merge = type==='insertText' && type===lastType && time-lastTime<800 &&
      current.start===current.end && state.start===current.end+1 && state.start===state.end &&
      state.value.length===current.value.length+1;
    if (!merge) {
      previous.push(current);
      if (previous.length>100) previous.shift();
    }
    current=state;
    next.length=0;
    lastTime=time;
    lastType=type;
  }
  function move(redo:boolean):Frame|undefined {
    const target=(redo?next:previous).pop();
    if (!target) return;
    (redo?previous:next).push(current);
    current=target; lastType='';
    return current;
  }
  return {
    reset,record,move,
    before(selection:Selection) {
      if (selection.start!==current.start || selection.end!==current.end) lastType='';
      select(selection);
    },
    breakGroup() {lastType=''},
    value:()=>current.value,
  };
}

export interface UnlabelledStaff {
  row:number;
  section:string;
  count:number;
  suggested:string;
  preview:string;
}

/** Preserve every row in place, including annotations and the chord
 * above. A staff already inside any named part is never proposed. */
export function unlabelledStaves(source:string, labels:readonly string[]=[]):UnlabelledStaff[] {
  const song=parseSong(source,labels);
  const out:UnlabelledStaff[]=[];
  for(const s of song.sections) {
    const labelled = new Set(s.lanes?.flatMap(l=>l.lines));
    for (const g of staffGroups(s.lines)) {
      const first=g.from+Number(g.chord!==undefined), line=s.lines[first];
      const row=rowOf.get(line);
      if (row===undefined || labelled.has(line)) continue;
      const lines=s.lines.slice(first,g.to).flatMap(l=>l.kind==='tab'?[l.text]:[]);
      const count=g.staff?.rows.filter(r=>!r.annot).length ?? lines.length;
      const suggested=lines.some(l=>drumRow.test(l))?'Drums':count===4 || count===5?'Bas':'';
      out.push({row,section:s.name,count,suggested,preview:lines.join('\n')});
    }
  }
  return out;
}

export function labelStaves(source:string, proposals:UnlabelledStaff[], parts:string[]):string {
  const rows=source.split('\n');
  for(let i=proposals.length-1;i>=0;i--) {
    const label=parts[i]?.trim();
    if (label && label!==LEGACY_SHARED_PART && !/[:\r\n]/.test(label)) rows.splice(proposals[i].row,0,label+':');
  }
  return rows.join('\n');
}
