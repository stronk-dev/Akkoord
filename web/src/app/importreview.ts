import {t, tn} from './i18n.ts';
import type { Change, Hints } from '../music/estimate.ts';
import { placements } from '../song/review.ts';
import {slotName, isLinkSlot, type Change as Source} from '../song/slots.ts';
import { fmtClock } from '../song/parse.ts';

// The summary follows the actual preview and the checked source slots.
// Draft changes and unchecked suggestions are not yet a band revision.
export function coverSummary(title:string,artist:string,lines:number,chords:number,sources:Source[]){
  const links=sources.flatMap(c=>isLinkSlot(c.slot)?[slotName(c.slot)]:[]);
  return [title,artist,t('cover.counts',{lines,chords}),...new Set(links)].filter(Boolean).join(' · ');
}

function button(text:string, action:()=>void) {
  const b=document.createElement('button');
  b.type='button'; b.className='sm'; b.textContent=text; b.onclick=action;
  return b;
}

export function reviewPlacements(root:HTMLDetailsElement, output:HTMLTextAreaElement,
                                 tools:HTMLDetailsElement, seek?:(t:number)=>void) {
  const issues=output.readOnly ? [] : placements(output.value);
  const checks=issues.filter(x=>x.severity==='check').length;
  root.hidden=!issues.length;
  root.replaceChildren();
  if (!issues.length) return;
  const title=document.createElement('summary');
  title.textContent='Akkoordposities · '+[checks ? checks+' controleren' : '',issues.length>checks ? (issues.length-checks)+' geschat' : ''].filter(Boolean).join(' · ');
  const list=document.createElement('div');
  list.className='imParts';
  list.style.display='grid';
  list.style.gap='4px';
  const lines=output.value.split('\n');
  const offsets=[0];
  for (const line of lines) offsets.push(offsets.at(-1)!+line.length+1);
  const source=output.value;
  for (const p of issues) {
    const b=button(p.part+' · '+p.chord+' · '+p.reason,()=>{
      if (output.value!==source) return;
      const pos=offsets[p.row]+p.col;
      tools.open=true;
      output.focus(); output.setSelectionRange(pos,pos+p.chord.length);
      output.scrollTop=Math.max(0,p.row-2)*parseFloat(getComputedStyle(output).lineHeight);
      output.scrollLeft=Math.max(0,p.col-10)*parseFloat(getComputedStyle(output).fontSize)*.6;
      output.scrollIntoView({block:'nearest'});
      if (seek && p.at!==undefined) seek(p.at-.5);
    });
    b.classList.add('imJump');
    b.title=lines[p.row+1];
    list.append(b);
  }
  root.append(title,list);
}

export function reviewAudio(root:HTMLElement, changes:Change[], hints:Hints, seek:(t:number)=>void) {
  root.replaceChildren();
  function group(label:string) {
    const details=document.createElement('details'), summary=document.createElement('summary');
    summary.textContent=label;
    const list=document.createElement('div');
    list.className='row imParts';
    details.append(summary,list); root.append(details);
    return list;
  }
  if (hints.tempos?.length) {
    const list=group(tn('importReview.tempoChanges',hints.tempos.length));
    for (const s of hints.tempos) list.append(button(fmtClock(s.start)+' · '+s.bpm+' BPM',()=>seek(s.start)));
  }
  for (const p of hints.patterns||[]) {
    const list=group(p.name+' · '+p.chords.join('  ')+' · '+p.starts.length+'×');
    for (const start of p.starts) list.append(button(fmtClock(changes[start].at),()=>seek(changes[start].at)));
  }
  if (hints.uncertain.length) {
    const list=group(tn('importReview.checkChanges',hints.uncertain.length));
    for (const t of hints.uncertain) list.append(button(fmtClock(t),()=>seek(t-1)));
  }
}
