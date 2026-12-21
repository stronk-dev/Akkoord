// Rehearsal fixture only. No real venue details or outgoing phone links.
import { api, esc, toast } from './core.ts';
import { t } from './i18n.ts';
import { euro, parseEuro } from './potmoney.ts';

interface Line { k:string; one:string; many:string; n:number; brought_n:number }
interface Plan { id:number; rev:number; day:string; start?:string; place?:string }
interface Choice {
  rev:number; day:string; room:string; phase:string; start:string; until:string;
  amount:number; deadline:string; checked:string; recorded:boolean; review:boolean;
}
const equipment:Record<string,number>={'drumstel':1,'mic:zang':2};
const rooms=[{id:'A',size:3,price:3000},{id:'B',size:8,price:4500}];

export async function showVenue(el:HTMLElement,e:Plan) {
  const url=`/api/planner/events/${e.id}/venue`;
  const r=await api<{enabled:boolean;choice:Choice;kan:number;lines:Line[]}>('GET',url);
  if(!el.isConnected || !r.ok || !r.j.enabled) return;
  const {choice:v,lines,kan}=r.j;
  const active=v.phase==='pending'||v.phase==='confirmed';
  const ask=(lines??[]).filter(l=>l.n-l.brought_n>(equipment[l.k]??0))
    .map(l=>`${l.n-l.brought_n} ${esc(l.n-l.brought_n===1?l.one:l.many)}`);
  let start=(v.review?e.start:v.start)||'19:00', until=v.until||'22:00', count=Math.max(1,kan);
  let room=active?v.room:'', amount=v.amount, deadline=v.deadline, review=false, busy=false;
  el.hidden=false;
  const name=(id:string)=>`Studio Demo · ${t('venue.room')} ${id}`;
  el.innerHTML=`${v.phase?`<p><b>${esc(name(v.room))} · ${v.phase==='lost'?t('venue.lost'):v.phase==='pending'?t('venue.pending'):t('venue.confirmed')}</b><br>
    ${v.day} · ${v.start}–${v.until} · ${euro(v.amount)} · ${esc(v.checked)}
    ${v.deadline?`<br>${t('venue.deadline')} · ${v.deadline}`:''}
    ${v.review?`<br><strong>${t('venue.review')}</strong>`:''}</p>`:''}
    ${v.recorded?`<p>${t('venue.paid')}</p>`:''}
    <details><summary>${active?t('venue.change'):t('venue.find')}</summary>
    <p class="small">${t('venue.demo')}</p>
    <div class="row"><label>${t('venue.people')} <input style="width:5em" type="number" min="1" value="${count}" name="people"></label>
    <label>${t('venue.from')} <input type="time" name="from" value="${start}"></label>
    <label>${t('venue.until')} <input type="time" name="end" value="${until}"></label></div>
    <div data-options></div>
    ${active?`<details><summary>${t('venue.lost')}</summary><button type="button" data-v="lost">${t('venue.release')}</button></details>`:''}
    <p role="status"></p></details>`;
  const field=(key:string)=>el.querySelector<HTMLInputElement>(`[name="${key}"]`)!;
  const options=el.querySelector<HTMLElement>('[data-options]')!;
  const status=el.querySelector<HTMLElement>('[role=status]')!;
  const draw=()=>{
    status.textContent='';
    if(!start||!until||start>=until){options.innerHTML='';status.textContent=t('venue.hours');return}
    const selected=rooms.find(x=>x.id===room);
    options.innerHTML=selected && count<=selected.size && count>=1 ? `<p><b>${name(room)}</b> · ${e.day} · ${start}–${until}</p>
      ${review?`<p>${esc(e.place)} ${esc(e.start)}<br>→ ${t('venue.agenda')} · ${name(room)} · ${e.day} ${start}</p>
      <div class="row"><label>${t('venue.amount')} <input name="total" inputmode="decimal" style="width:7em" value="${(amount/100).toFixed(2)}"></label>
      <label>${t('venue.deadline')} <input name="deadline" type="date" max="${e.day}" value="${deadline}"></label></div>
      <button type="button" class="pri" data-v="confirmed">${t('venue.save')}</button>`:
      `<div class="row">${v.phase==='confirmed'?'':`<button type="button" data-v="pending">${t('venue.wait')}</button>`}
      <button type="button" data-v="yes">${t('venue.yes')}</button></div>`}
      <button type="button" class="sm" data-v="back">${t('venue.back')}</button>` :
      `<p>Studio Demo · ${t('venue.details')}</p>${rooms.map(x=>`<p style="border-top:1px solid var(--line);padding-block:10px"><b>${name(x.id)}</b> · ${t('venue.people')} ${x.size} · <br>${euro(x.price)}
      <br>${t('venue.kit')}${ask.length?`<br>${t('venue.ask')} · ${ask.join(', ')}`:''}
      <br>${count>x.size?`<strong>${t('venue.small')}</strong>`:`<button type="button" data-v="call" data-id="${x.id}" ${count<1?'disabled':''}>${t('venue.call')}</button>`}</p>`).join('')}`;
  };
  draw();
  el.oninput=ev=>{
    const f=ev.target as HTMLInputElement;
    if(f.name==='total'||f.name==='deadline') return;
    start=field('from').value;until=field('end').value;count=Number(field('people').value);
    room='';review=false;draw();
  };
  el.onclick=async ev=>{
    const btn=(ev.target as Element).closest<HTMLButtonElement>('[data-v]');
    if(!btn||busy)return;
    const phase=btn.dataset.v;
    if(phase==='call'){
      room=btn.dataset.id!;amount=rooms.find(x=>x.id===room)!.price;deadline='';draw();return;
    }
    if(phase==='back'){room='';review=false;draw();return}
    if(phase==='yes'){review=true;draw();return}
    if(phase==='confirmed'){
      const total=parseEuro(field('total').value);
      if(total===null){field('total').focus();return}
      if(!field('deadline').reportValidity())return;
      amount=total;deadline=field('deadline').value;
    }
    busy=true;btn.disabled=true;
    const save=await api<{error?:string}>('PUT',url,{event_rev:e.rev,rev:v.rev,day:e.day,phase,room,start,until,deadline,amount});
    busy=false;btn.disabled=false;
    if(save.ok||save.status===409 && save.j?.error==='stale'){
      if(!save.ok)toast(t('venue.stale'));
      if(el.isConnected)location.reload();
    }else status.textContent=t(save.status===409?'venue.clash':'venue.retry');
  };
}
