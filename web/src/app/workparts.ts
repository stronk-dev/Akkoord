import { t as msg, locale } from './i18n.ts';
import { api, esc } from './core.ts';
import { exact } from '../music/instruments.ts';
import { assignedTo, type PracticePart, type PracticeParts } from '../music/workplan.ts';

export async function practiceParts():Promise<PracticeParts> {
  const r=await api<{song:number;parts:PracticePart[]}[]>('GET','/api/songroles',undefined,true);
  return new Map((r.ok?r.j:[]).map(x=>[x.song,(x.parts??[]).filter(p=>p.state!=='skip')]));
}

export function filterHtml(parts:PracticePart[], id:string, value='', dated=false) {
  if (!parts.length) return '';
  const label=(prefix:string,name:string)=>{
    const inst=dated && prefix==='i:' ? exact(name)?.inst : undefined;
    if(inst && (!inst.part || !locale().startsWith('nl')))return msg('instrument.'+inst.id);
    return dated ? name.slice(0,1).toLocaleUpperCase(locale())+name.slice(1) : name;
  };
  const opts=(prefix:string, names:string[])=>[...new Set(names.filter(Boolean))].sort((a,b)=>a.localeCompare(b,locale()))
    .map(name=>`<option value="${prefix}${esc(name)}"${value===prefix+name?' selected':''}>${esc(label(prefix,name))}</option>`).join('');
  const instruments=opts('i:',parts.map(p=>p.instrument));
  const distinct=opts('p:',parts.filter(p=>(dated?p.label.toLowerCase():p.label)!==p.instrument||!p.instrument).map(p=>p.label));
  return `<select id="${id}" aria-label="${esc(msg('learn.filter'))}" style="max-width:100%;min-width:0">
    <option value="">${msg(dated?'practiceDate.whole':'learn.parts')}</option><option value="mine"${value==='mine'?' selected':''}>${msg('learn.myParts')}</option>
    ${instruments?`<optgroup label="${esc(msg('learn.instrument'))}">${instruments}</optgroup>`:''}
    ${distinct?`<optgroup label="${esc(msg('learn.part'))}">${distinct}</optgroup>`:''}
  </select>`;
}

export function partSelect(sel:HTMLSelectElement, parts:PracticePart[], me:number, want?:string) {
  const own=parts.filter(p=>assignedTo(p,me));
  sel.hidden=!parts.length;
  sel.replaceChildren(new Option(msg('learn.noTarget'),''),...parts.map(p=>new Option(p.label,p.key)));
  sel.value=want??(own.length===1?own[0].key:'');
}
