// A GPU host's readiness in its Details (Beheer → Machines): the NVIDIA
// driver and the CUDA it supports, per card the free NVENC sessions and why
// video or Sporen wait now, and which Sporen models are in place. Measured
// on the machine every 30 s (internal/machine/ready.go); while the machine
// is out of contact the last measurement is labelled as such, never shown
// as the current state.
import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { bytes } from './units.ts';
import { modelsLine } from './machineinstall.ts';

// Pure (node tests): its own escape, as bandoverzicht.ts.
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export interface ReadyGPU { index:number; name?:string; busy:number; encode:number; decode:number; free:number; nvenc_used:number; video:string; parts:string }
export interface Ready {
  at:number; nvidia:'ok'|'missing'|'failed'|'off'; driver?:string; cuda?:string; nvenc_limit?:number; gpus:ReadyGPU[];
  parts?:{ script:boolean; python:boolean; models:{name:string; ok:boolean}[] };
}

const videoWhy:Record<string,string>=uiTable(() => ({ sessions:uiText('machReady.videoSessions'), video:uiText('machReady.videoBusy'), memory:uiText('machReady.memory'), unknown:uiText('machReady.unknown') }));
const partsWhy:Record<string,string>=uiTable(() => ({ video:uiText('machReady.partsVideo'), memory:uiText('machReady.memory'), busy:uiText('machReady.partsBusy'), unknown:uiText('machReady.unknown') }));

function gpuLine(g:ReadyGPU, limit:number) {
  const name=`GPU ${g.index}${g.name?' · '+esc(g.name):''}`;
  const sessions=g.nvenc_used<0?uiText('machReady.sessionsUnknown'):uiText('machReady.sessions',{free:String(Math.max(0,limit-g.nvenc_used)),limit:String(limit)});
  const video=g.video?uiText('machReady.videoWait',{why:videoWhy[g.video]||g.video}):uiText('machReady.videoNow');
  const parts=g.parts?uiText('machReady.partsWait',{why:partsWhy[g.parts]||g.parts}):uiText('machReady.partsNow');
  return `<li data-ready-gpu="${g.index}"><b>${name}</b><span class="small">${esc(sessions)} · ${esc(uiText('machReady.free',{size:bytes(g.free*1048576)}))}</span>
    <span class="small"${g.video?' data-wait':''}>${esc(video)}</span><span class="small"${g.parts?' data-wait':''}>${esc(parts)}</span></li>`;
}

/** The readiness block, as HTML; '' for a machine that reports none.
 *  stale: the machine is out of contact. when: a locale time formatter. */
export function readyHTML(r:Ready|undefined|null, o:{stale:boolean; image:string; when:(t:number)=>string; copyIcon:string}) {
  if(!r)return '';
  const out:string[]=[];
  if(r.nvidia==='ok'){
    out.push(`<p data-ready-driver>${esc(uiText('machReady.driver',{driver:r.driver||'?',cuda:r.cuda||'?'}))}</p>`);
    out.push(r.gpus.length?`<ul data-ready-gpus>${r.gpus.map(g=>gpuLine(g,r.nvenc_limit||1)).join('')}</ul>`:`<p class="small warn">${uiText('machReady.noCards')}</p>`);
  } else if(r.nvidia==='off'){
    out.push(`<p data-ready-driver>${uiText('machReady.off')}</p>`);
  } else {
    out.push(`<p class="warn" data-ready-driver>${r.nvidia==='failed'?uiText('machReady.failed'):uiText('machReady.noDriver')}</p>`);
    out.push(`<p class="small">${uiText('machReady.noDriverHint')}</p>`);
  }
  const p=r.parts;
  if(p){
    const have=p.models.filter(m=>m.ok).length, missing=p.models.filter(m=>!m.ok).map(m=>m.name);
    const runtime=!p.script?uiText('machReady.noScript'):!p.python?uiText('machReady.noPython'):'';
    out.push(`<div data-ready-models>
      <p${missing.length||runtime?' class="warn"':''}>${esc(missing.length?uiText('machReady.modelsMissing',{n:String(have),total:String(p.models.length),missing:new Intl.ListFormat(locale(),{type:'conjunction'}).format(missing)}):uiText('machReady.modelsAll',{n:String(have),total:String(p.models.length)}))}</p>
      ${runtime?`<p class="small warn">${esc(runtime)}</p>`:''}
      ${missing.length?`<p class="small">${uiText('machReady.modelsHint')}</p><div class="admreadycopy"><code>${esc(modelsLine(o.image))}</code><button type="button" class="sm" data-copy-models aria-label="${uiAttribute('machReady.copyModels')}">${o.copyIcon}</button></div>`:''}</div>`);
  }
  out.push(`<p class="small${o.stale?' warn':''}" data-ready-at>${esc(o.stale?uiText('machReady.stale',{time:o.when(r.at)}):uiText('machReady.measured',{time:o.when(r.at)}))}</p>`);
  return `<section class="admready" data-ready${o.stale?' data-stale':''}><h5>${uiText('machReady.title')}</h5>${out.join('')}</section>`;
}

/** What a redraw of the cards should notice: states, not the live load. */
export function readyKey(r:Ready|undefined|null) {
  return r?[r.nvidia,r.driver,r.cuda,r.nvenc_limit,r.gpus.map(g=>[g.index,g.nvenc_used,g.video,g.parts]),r.parts?.script,r.parts?.python,r.parts?.models.map(m=>m.ok)]:null;
}
