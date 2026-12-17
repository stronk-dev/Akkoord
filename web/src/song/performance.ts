// The performance clock is in playable seconds, regardless of playback rate.
// seq identifies the written section. Array position identifies this pass.
import { arranged, type Song } from './parse.ts';
import { lineTimeline, type LineTime } from './linetime.ts';
import { timeline, type TimelineOpts, type Span } from './timeline.ts';

export interface Block { seq:number; start:number; lines?:number[]; ends?:number[] }
export interface Alignment {
  source:string; signature:string; rev:number; song_rev:number; blocks:Block[];
  writable:boolean; stale?:boolean; private?:boolean; original?:boolean; author?:string;
  proposal?: { blocks:Block[]; vocal?:boolean };
}
export const ms = (s:number) => Math.round(s*1000)/1000;

export function unstamped(song:Song):Song {
  return {...song, meta:{...song.meta,'line times':'',duration:''},
    sections:song.sections.map(s=>({...s,at:undefined,reps:undefined}))};
}
export function legacy(song:Song, opts:TimelineOpts):Block[] {
  const spans=timeline(song,opts);
  if (!spans.some(x=>x.timed) && !song.meta['line times']) return [];
  const lines=lineTimeline(song,opts);
  return spans.map((s,seq)=>{
    const rows=lines.filter(x=>x.seq===seq);
    const times=rows.map(l=>l.timed ? ms(l.start) : -1);
    // A lyric import can have cue times but no section headings with times.
    const start=!s.timed && times[0]>=0 ? times[0] : s.start;
    return {seq,start:ms(start),...(times.some(x=>x>=0)?{lines:times}:{})};
  });
}
export function estimated(song:Song, opts:TimelineOpts, duration=0):Block[] {
  const tl=timeline(unstamped(song),opts);
  const factor=duration>0 && tl.length ? duration/tl[tl.length-1].end : 1;
  return tl.map((s,seq)=>({seq,start:ms(s.start*factor)}));
}
export function moveBlock(b:Block, delta:number):Block {
  const shift=(x:number)=>x<0 ? -1 : ms(x+delta);
  return {...b,start:ms(b.start+delta),lines:b.lines?.map(shift),ends:b.ends?.map(shift)};
}
export function validBlocks(blocks:Block[],count:number,duration=Infinity) {
  return blocks.length>0 && blocks.some(b=>b.seq>=0) && blocks.every((b,i)=>{
    const end=blocks[i+1]?.start??duration;
    if(!Number.isInteger(b.seq)||b.seq< -1||b.seq>=count||!Number.isFinite(b.start)||b.start<0||b.start>=end||b.start>=duration)return false;
    let prev=-1;
    for(const [j,t] of (b.lines??[]).entries()){
      if(t===-1)continue;
      if(!Number.isFinite(t)||t<b.start||t<=prev||t>=end)return false;
      const until=b.ends?.[j]??-1;
      if(until!==-1&&(!Number.isFinite(until)||until<=t||until>end))return false;
      prev=until>t?until-1e-6:t;
    }
    return true;
  });
}
export function performanceSpans(song:Song, blocks:Block[], duration:number, timed:boolean):Span[] {
  const sections=arranged(song),seen=new Map<object,number>();
  return blocks.map((b,i)=>{
    const sec=sections[b.seq],occ=sec ? seen.get(sec)??0 : 0;
    if(sec)seen.set(sec,occ+1);
    return {start:b.start,end:blocks[i+1]?.start??Math.max(duration,b.start+0.001),name:sec?.name??'Niet in het blad',occ,timed};
  });
}

// Interpolate missing starts only within the current block. An explicit
// instrumental break ends the previous lyric before the next one begins.
export function performanceLines(song:Song,blocks:Block[],duration:number):LineTime[] {
  const plain=unstamped(song),base=lineTimeline(plain),spans=timeline(plain);
  const result:LineTime[]=[];
  for(const [pass,b] of blocks.entries()){
    if(b.seq<0)continue;
    const rows=base.filter(l=>l.seq===b.seq),s=spans[b.seq];
    if(!rows.length||!s)continue;
    const end=blocks[pass+1]?.start??duration;
    const weight=(j:number)=>j===rows.length?s.end:rows[j].start;
    let a=s.start,t=b.start;
    for(let i=0;i<rows.length;){
      const fixed=b.lines?.[i]??-1;
      if(fixed>=0){a=weight(i);t=fixed}
      let j=i+1;
      while(j<rows.length&&(b.lines?.[j]??-1)<0)j++;
      const until=j===rows.length?end:b.lines![j];
      const at=(w:number)=>t+(until-t)*Math.max(0,Math.min(1,(w-a)/Math.max(.001,weight(j)-a)));
      for(;i<j;i++){
        const line=rows[i],start=at(line.start),stop=b.ends?.[i]??-1;
        result.push({...line,seq:pass,start,end:stop>start?Math.min(stop,until):at(line.end),timed:(b.lines?.[i]??-1)>=0});
      }
    }
  }
  return result;
}

export function corrected(blocks:Block[],lines:LineTime[],duration:number):Block[] {
  const out=blocks.map((b,i)=>{
    const own=lines.filter(l=>l.seq===i);
    if(!own.length)return {...b};
    return {seq:b.seq,start:ms(Math.max(0,Math.min(b.start,own[0].start))),
      lines:own.map(l=>ms(Math.max(0,l.start))),ends:own.map(l=>ms(Math.min(duration,l.end)))};
  });
  for(let i=0;i<out.length;i++){
    const b=out[i],last=b.ends?.at(-1),next=out[i+1];
    if(last!==undefined&&next&&last>next.start)next.start=last;
  }
  return out;
}
