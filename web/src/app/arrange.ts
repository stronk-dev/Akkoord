import { t as uiText, tn } from './i18n.ts';
import { esc } from './core.ts';
import { arranged, fmtClock, headerLine, headerName, parseSong } from '../song/parse.ts';
import { vocalNames, planImport, type Imported, type MergeOptions } from '../song/import.ts';
import { verb } from './touch.ts';

type Plan = ReturnType<typeof planImport>;

// All reflows start from the original chart, never a previously expanded
// preview. Once the draft is edited manually, do not overwrite those edits.
export function arrange(root:HTMLElement, original:string, data:Imported, output:HTMLTextAreaElement,
                        changed:(body:string)=>void, local=false) {
  const song=parseSong(original);
  const names=[...new Set(arranged(song).map(s=>s.name).filter(Boolean))];
  const voices=vocalNames(song);
  const existing=arranged(song).some(s=>s.lines.some(l=>l.kind==='lyric'||l.kind==='pair'));
  const opts:MergeOptions={replace:true,voices,starts:{},useTimes:!existing || !!song.meta['line times']};
  const timed=data.cues.some(c=>c.at!==undefined);
  const savedTimes=song.sections.some(s=>s.at!==undefined);
  let plan:Plan|undefined;
  const details=document.createElement('details');
  const summary=document.createElement('summary');
  const list=document.createElement('div');
  const notice=document.createElement('div');
  const config=document.createElement('details');
  const compare=document.createElement('details');
  const originalText=document.createElement('pre');
  notice.className='small';
  list.className='imParts';
  config.innerHTML=`<summary>${uiText('uiLiedjes.zangsectiesKiezen')}</summary><div class="imChoices"></div>`;
  compare.innerHTML=`<summary>${uiText('uiLiedjes.oorspronkelijkBladBekijken')}</summary>`;
  originalText.textContent=original;
  compare.append(originalText);
  details.append(summary,notice,config,list,compare);
  root.replaceChildren(details);
  const toggle=document.createElement('input');
  toggle.type='checkbox'; toggle.checked=!!opts.useTimes;
  if (timed && savedTimes) {
    const label=document.createElement('label');
    label.append(toggle,` ${uiText('uiLiedjes.bestaandeStarttijdenVolgen')}`);
    config.append(label);
  }
  for (const name of names) {
    const label=document.createElement('label'), box=document.createElement('input');
    box.type='checkbox'; box.checked=voices.includes(name); box.value=name;
    // Local reflow already includes these words. Never also leave a copy
    // of them in an excluded part.
    box.disabled=local && !!song.sections.find(s=>s.name===name)?.lines.some(l=>l.kind==='pair'||l.kind==='lyric');
    label.append(box,' '+name); config.querySelector('div')!.append(label);
  }
  function draw() {
    list.replaceChildren();
    summary.textContent=plan ? `${uiText('uiLiedjes.indelingAanpassen')} `+plan.mapping.length+' zangsecties' : uiText('uiLiedjes.kiesDeZangsecties');
    if (!plan) { details.open=config.open=true; return }
    for (const [i,part] of plan.mapping.entries()) {
      const row=document.createElement('div'), cue=data.cues[part.start];
      const time=cue.at===undefined?'':' · '+fmtClock(cue.at);
      row.innerHTML=`<button type="button" class="imJump"><b>${esc(part.name)} · ${part.start+1}–${part.end}${time}</b>
        <span class="small">${part.reason} · ${esc(cue.text.slice(0,100))}</span></button>`;
      row.querySelector('button')!.onclick=()=>{
        let at=0, pos=-1;
        for (const l of output.value.split('\n')) { const h=headerLine(l); if (h && headerName(h.raw).name===part.name) { pos=at+l.indexOf('['); break } at+=l.length+1 }
        if (pos>=0) {
          output.focus(); output.setSelectionRange(pos,pos);
          output.scrollTop=(output.value.slice(0,pos).split('\n').length-1)*parseFloat(getComputedStyle(output).lineHeight);
        }
      };
      if (i) for (const step of [-1,1]) {
        const button=document.createElement('button');
        button.type='button'; button.className='sm'; button.textContent=step<0?'−1':'+1';
        button.title=uiText(step<0?'arrange.startEarlier':'arrange.startLater',{name:part.name});
        button.setAttribute('aria-label',button.title);
        button.disabled=step<0?part.start<=plan.mapping[i-1].start+1:part.start+1>=part.end;
        button.onclick=()=>{
          if (!canReflow()) return;
          opts.starts![i]=part.start+step;
          update();
          list.children[i]?.querySelectorAll('button')[step<0?1:2]?.focus({preventScroll:true});
        };
        row.append(button);
      }
      list.append(row);
    }
  }
  function canReflow() {
    if (!plan || output.value===plan.body) return true;
    notice.textContent=uiText('uiLiedjes.jeHebtHetVoorbeeldAangepast');
    const reset=document.createElement('button');
    reset.className='sm'; reset.textContent='Handmatige wijzigingen wissen';
    reset.onclick=()=>{ changed(plan!.body); notice.replaceChildren() };
    notice.append(' ',reset);
    return false;
  }
  function update() {
    try {
      plan=planImport(original,data,opts);
      notice.textContent=local && !timed ? uiText('uiLiedjes.geenRegeltijdenBewaardControleerDe') :
        `${uiText('uiLiedjes.verplaatsDeEersteRegelMet')} ${verb('click')} ${uiText('uiLiedjes.opEenSectieOmErheen')}`;
      const long=plan.mapping.find(part=>part.end-part.start>=10 && plan!.mapping.some(other=>
        other.name.replace(/ \d+$/,'')===part.name.replace(/ \d+$/,'') && part.end-part.start>2*(other.end-other.start)));
      if (long) {
        const after=plan.order[plan.order.indexOf(long.name)+1];
        notice.textContent+=' '+tn('arrange.checkLong',long.end-long.start,{name:long.name});
        if (after && names.includes(after) && !opts.voices?.includes(after)) {
          notice.textContent+=` ${uiText('uiLiedjes.kiesOok')} `+after+` ${uiText('uiLiedjes.alsDaarGezongenWordt')}`;
          const include=document.createElement('button');
          include.className='sm'; include.textContent='+ '+after;
          include.onclick=()=>Array.from(config.querySelectorAll<HTMLInputElement>('.imChoices input')).find(b=>b.value===after)?.click();
          notice.append(' ',include);
        }
      }
    } catch (e) { plan=undefined; notice.textContent=(e as Error).message }
    draw(); changed(plan?.body||'');
  }
  config.onchange=e=>{
    if (!canReflow()) {
      const box=e.target as HTMLInputElement; box.checked=!box.checked;
      return;
    }
    opts.voices=Array.from(config.querySelectorAll<HTMLInputElement>('.imChoices input:checked'),b=>b.value);
    opts.useTimes=toggle.checked;
    opts.starts={}; update();
  };
  if (local) details.open=true;
  update();
  return {existing, valid:()=>!!plan};
}
