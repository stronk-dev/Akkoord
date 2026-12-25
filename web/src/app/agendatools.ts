import { locale, t as uiText, tn, uiAttribute } from './i18n.ts';
// The agenda has one writer (repetitie.ts). These two compact views only
// prepare operations for it. No private worklist data is posted or cached here.
import { t as labelText } from './i18n.ts';
import { api, esc, owner, toast } from './core.ts';
import { icon } from './icons.ts';
import { isoLocal } from './quorum.ts';
import { overlay } from './workqueue.ts';
import { splitWork, type PGig, type WorkItem } from '../music/practice.ts';
import { suggestions, insertSuggestions, moveBeside, type Item, type Op } from './agenda.ts';

type View = {
  items:()=>Item[];
  current:()=>string;
  title:(it:Item)=>string;
  hasSong:(id:number)=>boolean;
  apply:(op:Op)=>void;
  load:(ids:number[])=>void;
};
let dialog:HTMLDialogElement|undefined;
let sync:(()=>void)|undefined;
export function refreshTools() { if(dialog?.open)sync?.() }
export function closeTools() { dialog?.close() }
addEventListener('popstate',closeTools);

function open(title:string, trigger:string) {
  closeTools();
  sync=undefined;
  const d=dialog=document.createElement('dialog');
  d.className='dlg rTool';
  d.setAttribute('aria-labelledby','rToolTitle');
  d.innerHTML=`<header><h2 id="rToolTitle">${title}</h2><button aria-label="${uiAttribute('firstcard.close')}" autofocus>${icon('x')}</button></header>
    <div class="rtBody"><p class="small">${uiText('firstguide.loading')}</p></div><footer hidden></footer>`;
  document.body.append(d);
  d.querySelector('button')!.onclick=()=>d.close();
  d.onclose=()=>{
    d.remove();
    if(dialog===d) {
      dialog=undefined; sync=undefined;
      document.querySelector<HTMLElement>('#vReh.active [data-a="'+trigger+'"]')?.focus({preventScroll:true});
    }
  };
  d.showModal();
  return d;
}

export async function suggestAgenda(view:View) {
  const who=owner();
  const d=open(labelText('runband.suggest'),'suggest');
  const body=d.querySelector<HTMLElement>('.rtBody')!;
  const r=await api<{gig?:PGig;work:WorkItem[]}>('GET','/api/practice?today='+isoLocal(new Date()),undefined,true);
  if(!d.open||who!==owner())return;
  if(!r.ok){body.textContent=uiText('uiAgenda.voorstellenOphalenLukteNietProbeer');return}
  const before=view.items();
  const gig=r.j.gig;
  const rows=suggestions(before,gig?.songs??[],splitWork(overlay(r.j.work??[])).open).filter(s=>view.hasSong(s.song));
  const gigCount=rows.filter(s=>s.gig).length;
  const choices=(from:number,to:number)=>rows.slice(from,to).map((s,i)=>{
    const info=[s.gig?'Nr. '+s.gig:'',s.section,s.practice&&s.gig?uiText('uiAgenda.ookOpMijnWerklijst'):'',s.present?labelText('runband.inPlan'):''].filter(Boolean).join(' · ');
    return `<label class="rtChoice"><input type="checkbox" value="${from+i}" ${s.present?'disabled':''}>
      <span><b>${esc(view.title({id:'',song:s.song}))}</b>${info?`<small>${esc(info)}</small>`:''}</span></label>`;
  }).join('');
  const date=gig?new Date(gig.day+'T12:00').toLocaleDateString(locale(),{day:'numeric',month:'short'}):'';
  body.innerHTML=`<p class="small">${labelText('runband.suggestHint')}</p>
    <section><h3>${uiText('learn.nextGig')}${gig?' · '+esc(date):''}</h3>
      ${gigCount?`<p class="small">${esc(gig?.setlist_name||uiText('agenda.setlist'))}</p>${choices(0,gigCount)}`:`<p class="small">${uiText('uiAgenda.geenKomendOptredenMetLiedjes')}</p>`}
    </section>
    <section><h3>${uiText('learn.mine')}</h3>${choices(gigCount,rows.length)||`<p class="small">${rows.some(s=>s.practice)?uiText('uiAgenda.jeLiedjesStaanAlBij'):uiText('uiAgenda.geenOpenLiedjesOfSecties')}</p>`}</section>`;
  const foot=d.querySelector('footer')!;
  foot.hidden=false;
  foot.innerHTML=`<span class="small" role="status"></span><button class="pri" disabled>${uiText('firstbook.add')}</button>`;
  const add=foot.querySelector('button')!;
  const selected=()=>[...body.querySelectorAll<HTMLInputElement>('input:checked:not(:disabled)')].map(b=>rows[+b.value]);
  sync=()=>{
    const n=selected().length, room=100-view.items().length;
    add.disabled=!n||n>room;
    foot.querySelector('span')!.textContent=n>room?tn('uiAgenda.nogPlekVoorPunten',room):tn('uiAgenda.puntenGekozen',n);
  };
  sync();
  body.onchange=sync;
  add.onclick=()=>{
    const chosen=selected().filter(r=>view.hasSong(r.song));
    const op=insertSuggestions(before,chosen);
    d.close();
    if(!op({rev:0,current:'',started:0,items:view.items()})){
      toast(labelText('runband.already'));
      return;
    }
    view.apply(op);
    view.load(chosen.map(s=>s.song));
  };
}

/** A compact ordering view keeps all the regular controls out of the drag path.
 * Only the handle captures touches. Keep the existing DOM during a gesture so
 * a live update cannot break pointer capture or change the drop target. */
export function orderAgenda(view:View) {
  const d=open(uiText('setlist.arrange'),'order');
  const body=d.querySelector<HTMLElement>('.rtBody')!;
  body.innerHTML=`<p class="small" id="rtHelp">${uiText('uiAgenda.sleepEenRegelAanDe')}</p>
    <ol class="rtOrder"></ol><span class="rtAnnounce" role="status"></span>`;
  const list=body.querySelector('ol')!;
  const status=body.querySelector<HTMLElement>('[role=status]')!;
  const rows=()=>[...list.querySelectorAll<HTMLElement>('li')];
  let dragging=false, cancel:(()=>void)|undefined;
  const render=()=>{
    if(dragging)return;
    const focus=list.contains(document.activeElement)?document.activeElement as HTMLElement:null;
    const id=focus?.closest<HTMLElement>('li')?.dataset.id;
    const items=view.items();
    list.innerHTML=items.map((it,i)=>{
      const label=esc([view.title(it),it.section].filter(Boolean).join(' · '));
      const info=[it.id===view.current()?uiText('uiAgenda.nuBezig'):'',it.minutes?it.minutes+' min':'',it.moved?'doorgeschoven':it.done?labelText('learn.ready'):''].filter(Boolean).join(' · ');
      return `<li data-id="${esc(it.id)}">
        <button class="rtGrab" aria-describedby="rtHelp" aria-label="${uiAttribute('uiAgenda.verplaats')} ${label}, plek ${i+1} ${uiText('uiAgenda.van')} ${items.length}" aria-keyshortcuts="ArrowUp ArrowDown Home End">
          <span aria-hidden="true">${i+1}</span><i aria-hidden="true"></i></button>
        <span><b>${label}</b>${info?`<small>${info}</small>`:''}</span>
        <button data-step="-1" aria-label="${label} ${uiAttribute('uiAgenda.omhoog')}" ${!i?'disabled':''}>${icon('up')}</button>
        <button data-step="1" aria-label="${label} ${uiAttribute('uiAgenda.omlaag')}" ${i===items.length-1?'disabled':''}>${icon('down')}</button>
      </li>`;
    }).join('');
    if(!id)return;
    const row=rows().find(el=>el.dataset.id===id);
    const step=focus?.dataset.step;
    const btn=(step?row?.querySelector<HTMLElement>(`[data-step="${step}"]:enabled`):null)??row?.querySelector<HTMLElement>('.rtGrab')??d.querySelector('button')!;
    btn.focus({preventScroll:true});
    btn.scrollIntoView({block:'nearest'});
  };
  sync=render;
  render();
  const move=(row:HTMLElement,to:number)=>{
    const all=rows(),from=all.indexOf(row),anchor=all[to];
    if(!anchor||anchor===row){render();return}
    const id=row.dataset.id!,other=anchor.dataset.id!;
    if(![id,other].every(k=>view.items().some(x=>x.id===k))){
      render();
      status.textContent=labelText('runband.choose');
      return;
    }
    view.apply(moveBeside(id,other,to>from));
    const i=view.items().findIndex(it=>it.id===id);
    status.textContent=uiText('agendaTools.position',{title:view.title(view.items()[i]),n:i+1,total:view.items().length});
  };
  list.onclick=e=>{
    const b=(e.target as HTMLElement).closest<HTMLElement>('[data-step]');
    if(!b||dragging)return;
    const row=b.closest('li')!;
    move(row,rows().indexOf(row)+Number(b.dataset.step));
  };
  list.onkeydown=e=>{
    const row=(e.target as HTMLElement).closest('.rtGrab')?.closest('li');
    if(!row||dragging)return;
    const i=rows().indexOf(row);
    const target=({ArrowUp:i-1,ArrowDown:i+1,Home:0,End:rows().length-1} as Record<string,number>)[e.key];
    if(typeof target==='number'){e.preventDefault();move(row,target)}
  };
  d.oncancel=e=>{if(cancel){e.preventDefault();cancel()}};
  d.addEventListener('close',()=>cancel?.());
  list.onpointerdown=e=>{
    const handle=(e.target as HTMLElement).closest<HTMLElement>('.rtGrab');
    if(!handle||e.button!==0||!e.isPrimary||dragging)return;
    const row=handle.closest('li')!,all=rows(),from=all.indexOf(row),start=e.clientY;
    handle.setPointerCapture(e.pointerId);
    handle.focus({preventScroll:true});
    dragging=true;
    let y=start,to=from,frame=0;
    const update=()=>{
      row.style.transform='';
      const box=body.getBoundingClientRect();
      const delta=y<box.top+40?-10:y>box.bottom-40?10:0;
      const before=body.scrollTop;
      if(delta)body.scrollTop+=delta;
      let pos=0;
      for(const [index,el] of all.entries()){
        if(el===row)continue;
        const r=el.getBoundingClientRect();
        // The middle third of a neighbouring row always counts as that row,
        // even at a fractional pixel boundary or with unequal row heights.
        if(y>r.top+r.height*(index<from?2/3:1/3))pos++;
      }
      row.style.transform='translateY('+(y-handle.getBoundingClientRect().top-offset)+'px)';
      all[to].classList.remove('before','after');
      to=pos;
      if(to!==from)all[to].classList.add(to>from?'after':'before');
      frame=before!==body.scrollTop?requestAnimationFrame(update):0;
    };
    const offset=start-handle.getBoundingClientRect().top;
    handle.onpointermove=ev=>{
      if(ev.pointerId!==e.pointerId||Math.abs(ev.clientY-start)<4&&!row.classList.contains('dragging'))return;
      y=ev.clientY;
      row.classList.add('dragging');
      if(!frame)frame=requestAnimationFrame(update);
    };
    const finish=(commit:boolean)=>{
      if(!dragging)return;
      if(commit&&row.classList.contains('dragging')){cancelAnimationFrame(frame);update()}
      cancelAnimationFrame(frame);
      row.style.transform='';
      row.classList.remove('dragging');
      all[to].classList.remove('before','after');
      handle.onpointerup=handle.onpointermove=handle.onpointercancel=handle.onlostpointercapture=null;
      if(handle.hasPointerCapture(e.pointerId))handle.releasePointerCapture(e.pointerId);
      dragging=false;cancel=undefined;
      if(commit&&d.open)move(row,to);
      else if(d.open)render();
    };
    cancel=()=>finish(false);
    handle.onpointercancel=handle.onlostpointercapture=cancel;
    handle.onpointerup=ev=>{if(ev.pointerId===e.pointerId){y=ev.clientY;finish(true)}};
  };
}
