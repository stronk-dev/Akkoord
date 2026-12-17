import { api, esc } from './core.ts';
import { type PracticePart, type PracticeParts } from '../music/workplan.ts';

export async function practiceParts():Promise<PracticeParts> {
  const r=await api<{song:number;parts:PracticePart[]}[]>('GET','/api/songroles',undefined,true);
  return new Map((r.ok?r.j:[]).map(x=>[x.song,(x.parts??[]).filter(p=>p.state!=='skip')]));
}

export function filterHtml(parts:PracticePart[], id:string, value='') {
  if (!parts.length) return '';
  const opts=(prefix:string, names:string[])=>[...new Set(names.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'nl'))
    .map(name=>`<option value="${prefix}${esc(name)}"${value===prefix+name?' selected':''}>${esc(name)}</option>`).join('');
  const instruments=opts('i:',parts.map(p=>p.instrument));
  const distinct=opts('p:',parts.filter(p=>p.label!==p.instrument||!p.instrument).map(p=>p.label));
  return `<select id="${id}" aria-label="Filter op instrument of partij" style="max-width:100%;min-width:0">
    <option value="">Alle partijen</option><option value="mine"${value==='mine'?' selected':''}>Mijn partijen</option>
    ${instruments?`<optgroup label="Instrument">${instruments}</optgroup>`:''}
    ${distinct?`<optgroup label="Partij">${distinct}</optgroup>`:''}
  </select>`;
}

export function partSelect(sel:HTMLSelectElement, parts:PracticePart[], me:number, want?:string) {
  const own=parts.filter(p=>p.players?.some(m=>m.id===me));
  sel.hidden=!parts.length;
  sel.replaceChildren(new Option('Geen specifieke partij',''),...parts.map(p=>new Option(p.label,p.key)));
  sel.value=want??(own.length===1?own[0].key:'');
}
