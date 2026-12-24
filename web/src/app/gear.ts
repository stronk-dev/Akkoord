import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// The physical handover is deliberately separate from a reservation.
import { api, app, arm, esc, owner, may } from './core.ts';
import { icon } from './icons.ts';
import { onLive, onLiveOpen } from './live.ts';

interface Loan {
  id:number; borrower:number; who:string; from:string; until:string; state:string;
  overdue:boolean; by:string; at:number; actions:string[]|null;
}
interface Item {
  id:number; name:string; keeper:number; owner:string; band:boolean; base:number;
  retired:boolean; loans:Loan[]|null; actions:string[]|null;
}
export interface GearBoard { today:string; items:Item[] }

const names:Record<string,string> = uiTable(() => ({
  asked:'Aangevraagd', reserved:'Gereserveerd', out:'Uitgeleend', cancelled:'Geannuleerd',
  expired:'Verlopen', returned:uiText('venue.back'), declined:uiText('myCrew.declined')
}));
const moves:Record<string,string> = uiTable(() => ({
  handover:'Meegeven', reserve:'Reserveren', decline:'Afwijzen', cancel:uiText('firstsub.cancel'),
  return:uiText('uiBand.terugOntvangen'), archive:uiText('talk.archive'), claim:uiText('uiBand.beheerOvernemen')
}));
const confirm:Record<string,string> = uiTable(() => ({
  handover:'Echt meegegeven?', return:'Weer in handen?', archive:'Echt archiveren?',
  decline:uiText('uiBand.echtAfwijzen'), cancel:uiText('uiAgenda.echtAnnuleren')
}));
const day=(d:string)=>new Date(d+'T12:00').toLocaleDateString(locale(),{day:'numeric',month:'short',year:d.slice(0,4)===String(new Date().getFullYear())?undefined:'numeric'});
const dates=(l:Loan)=>l.from===l.until?day(l.from):day(l.from)+' t/m '+day(l.until);
const current=(l:Loan)=>['asked','reserved','out'].includes(l.state);
const buttons=(actions:string[]|null)=> (actions||[]).filter(a=>a!=='ask').map(a=>
  `<button type="button" class="sm ${['reserve','return','handover'].includes(a)?'pri':''}" data-move="${a}">${moves[a]}</button>`).join('');

export function gearTasks(b:GearBoard) {
  return b.items.flatMap(g=>(g.loans||[]).flatMap(l=>{
    const action = l.overdue ? uiText('uiReview.late') : l.actions?.includes('reserve') ? 'Leenverzoek' :
      l.actions?.includes('handover') ? 'Meegeven' :
      l.borrower===app.me?.id && l.state==='reserved' && l.from<=b.today ? uiText('uiBand.ophalen') :
      l.state==='out' && l.borrower===app.me?.id && l.until===b.today ? 'Vandaag terugbrengen' : '';
    return action ? [{item:g.id,title:action+' · '+g.name,hint:l.who+' · '+dates(l)}] : [];
  }));
}

function entry(g:Item,l:Loan) {
  const overlap = l.actions?.includes('reserve') && g.loans?.some(o=>o.id!==l.id && o.state==='asked' && o.from<=l.until && o.until>=l.from);
  const blocked = l.state==='reserved' && g.loans?.some(o=>o.state==='out');
  return `<div class="gearLoan" data-loan="${l.id}" data-state="${l.state}" data-from="${l.from}" data-until="${l.until}" data-mine="${l.borrower===app.me?.id}">
    <div><b>${esc(l.who)}${l.borrower===app.me?.id?` ${uiText('firstcard.me')}`:''}</b> · ${dates(l)}
      <div class="small">${l.overdue?`<strong>${uiText('uiBand.teLaatTerug')}</strong>`:names[l.state]}${l.state==='out'&&l.borrower===app.me?.id?` ${uiText('uiBand.laatEenAnderBandlidDe')}`:''}
        ${overlap?' · Reserveren wijst overlappende aanvragen af.':''}${blocked?` ${uiText('uiBand.eerstHetUitgeleendeExemplaarTerugnemen')}`:''}</div>
    </div>${l.actions?.length?`<div class="gearMoves">${buttons(l.actions)}</div>`:''}
  </div>`;
}

function card(g:Item,b:GearBoard,date:string) {
  const active=(g.loans||[]).filter(current), past=(g.loans||[]).filter(l=>!current(l)).reverse();
  const out=active.find(l=>l.state==='out');
  const held=active.find(l=>l.state==='reserved'&&l.from<=date&&l.until>=date);
  const status=out?.overdue?'uiReview.late':held?'uiReview.reserved':out&&out.until>=date?'uiReview.onLoan':'landing.pinAvail';
  const label=g.retired?uiText('uiBand.eigenaarVertrokken'):g.band?uiText('learn.band')+(g.owner?' · '+g.owner+` ${uiText('uiBand.beheertDit')}`:` ${uiText('uiBand.geenBeheerder')}`):g.keeper===app.me?.id?uiText('uiBand.vanJou'):`${uiText('venue.from')} `+g.owner;
  return `<article class="gearCard" id="spul-${g.id}" data-item="${g.id}" data-base="${g.base}" tabindex="-1">
    <div class="gearHead"><span class="gearCase">${icon('equipment')}</span>
      <div><h4>${esc(g.name)}</h4><span class="small">${esc(label)}</span></div>
      <span class="gearStatus" data-free="${status==='landing.pinAvail'}">${uiText(status)}</span>
    </div>
    ${active.map(l=>entry(g,l)).join('')}
    ${g.actions?.includes('ask')?`<details class="gearAsk">
      <summary>${icon('calendar')} ${uiText('uiBand.lenenAanvragen')}</summary>
      <form data-form="ask"><label>${uiText('uiBand.ophalen')}<input type="date" name="from" min="${b.today}" value="${date}" required></label>
      <label>${uiText('uiBand.terugOp')}<input type="date" name="until" min="${date}" value="${date}" required></label>
      <button class="pri">${uiText('uiBand.aanvragen')}</button><span class="small" role="status"></span></form>
    </details>`:''}
    ${past.length?`<details class="gearPast"><summary>${uiText('uiBand.recenteAanvragen')}</summary>${past.sort((a,b)=>b.at-a.at).map(l=>
      `<p>${esc(l.who)} · ${dates(l)}<br><span class="small">${l.by?esc(uiText('gearView.stateBy',{state:names[l.state],name:l.by})):names[l.state]} · ${new Date(l.at*1000).toLocaleDateString(locale())}</span></p>`).join('')}</details>`:''}
    ${buttons(g.actions)?`<div class="gearMoves">${buttons(g.actions)}</div>`:''}
  </article>`;
}

function availability(f:HTMLFormElement){
  const from=f.querySelector<HTMLInputElement>('[name=from]')!.value;
  const until=f.querySelector<HTMLInputElement>('[name=until]')!.value;
  const rows=f.closest('.gearCard')!.querySelectorAll<HTMLElement>('.gearLoan');
  const overlap=Array.from(rows).find(({dataset:d})=>
    (d.state!=='asked'||d.mine==='true') && d.from! <= until && d.until! >= from);
  f.querySelector('button')!.disabled=!!overlap;
  f.querySelector('[role=status]')!.textContent=overlap?
    (overlap.dataset.state==='asked'?uiText('uiBand.jeHebtDezePeriodeAl'):uiText('uiBand.dezePeriodeIsAlBezet')):'';
}

function markup(b:GearBoard){
  const asked=new URLSearchParams(location.search).get('dag')||'';
  const date=/^\d{4}-\d\d-\d\d$/.test(asked)&&asked>=b.today?asked:b.today;
  const priority=new Set(gearTasks(b).map(x=>x.item));
  const readonly=app.me?.band_status?.state==='readonly';
  const items=b.items.slice().sort((x,y)=>Number(priority.has(y.id))-Number(priority.has(x.id)));
  return `<div class="gearTitle"><div><h3>${uiText('bandtab.spullen')}</h3><p class="small">${uiText('uiBand.alleenVoorVasteBandleden')} ${date===b.today?'vandaag':day(date)}</p></div>
      <button type="button" ${readonly?'hidden':''} data-new-gear aria-controls="gearNew" aria-expanded="${!items.length}">${icon('plus')} ${uiText('firstbook.add')}</button></div>
    <form id="gearNew" data-form="add" ${items.length||readonly?'hidden':''}>
      <label>${uiText('uiBand.watLeenJeUit')}<input name="name" maxlength="80" placeholder="${uiAttribute('uiBand.bijvBasversterker')}" required></label>
      <label>${uiText('uiBand.vanWie')}<select name="ownership"><option value="me">${uiText('uiBand.vanMij')}</option><option value="band">${uiText('learn.band')}</option></select></label>
      <button class="pri">${uiText('firstday.save')}</button><span class="small" role="status"></span>
      <p class="small">${uiText('uiBand.voegElkExemplaarApartToe')}</p>
    </form>
    <div class="gearMsg" role="status" hidden></div>
    ${items.length?`<div class="gearGrid">${items.map(g=>card(g,b,date)).join('')}</div>`:
     `<p class="small">${uiText('uiBand.nogGeenSpullenZodraJe')}</p>`}`;
}

let turn=0;
function present(box:HTMLElement) {
  return box.isConnected && !box.hidden && !!box.closest('#vBand.active') && may('beheer') && !!app.me;
}
export async function showGear(box:HTMLElement,focus=0,live=false){
  const who=owner(), n=++turn;
  if(!app.me||!may('beheer')){box.textContent=uiText('uiBand.alleenVasteBandledenKunnenSpullen');return}
  if(!live&&!focus) box.textContent=uiText('uiBand.spullenLaden');
  const res=await api<GearBoard>('GET','/api/gear',undefined,true);
  if(n!==turn||who!==owner()||!present(box))return;
  if(!res.ok){
    if(!live || res.status===403) box.innerHTML=`<p>${uiText('uiBand.spullenZijnNuNietBereikbaar')}</p><button data-gear-refresh>${uiText('learn.retry')}</button>`;
    return;
  }
  const adding=box.querySelector<HTMLInputElement>('#gearNew:not([hidden]) input');
  if(live && (box.querySelector('details[open], [data-armed]') || adding && (adding.value || adding.form?.matches(':focus-within')))){
    const msg=box.querySelector<HTMLElement>('.gearMsg')!;
    msg.hidden=false;
    msg.innerHTML=`${uiText('uiBand.deLijstIsGewijzigd')} <button class="sm" data-gear-refresh>${uiText('uiLiedjes.vernieuwen')}</button>`;
    return;
  }
  box.innerHTML=markup(res.j);
  box.querySelectorAll<HTMLFormElement>('.gearAsk form').forEach(availability);
  if(app.me?.band_status?.state==='readonly') box.querySelectorAll('.gearMoves,.gearAsk').forEach(el=>el.remove());
  const id=focus || (!live && Number(location.hash.match(/^#spul-(\d+)$/)?.[1]));
  if(id)box.querySelector<HTMLElement>('#spul-'+id)?.focus();
}

async function submit(box:HTMLElement,el:HTMLElement,action:string,extra:object={}){
  if(box.dataset.saving||!present(box)||app.me?.band_status?.state==='readonly')return;
  const g=el.closest<HTMLElement>('[data-item]')?.dataset, loan=el.closest<HTMLElement>('[data-loan]')?.dataset.loan;
  const who=owner(), item=Number(g?.item||0);
  box.dataset.saving='1';
  const r=await api('POST','/api/gear',{action,item,base:Number(g?.base||0),loan:Number(loan||0),...extra});
  delete box.dataset.saving;
  if(!present(box)||who!==owner())return;
  if(r.ok){await showGear(box,item);return}
  if(!el.isConnected)return;
  const msg=el.querySelector<HTMLElement>('[role=status]')||box.querySelector<HTMLElement>('.gearMsg')!;
  msg.hidden=false;
  msg.textContent=r.status===409?`${uiText('uiBand.dezeDataZijnBezetOf')} `:r.status===400?`${uiText('uiBand.controleerDeNaamOfDatums')} `:
    r.status===403||r.status===404?`${uiText('uiBand.ditKanNietMeer')} `:`${uiText('uiBand.geenVerbindingControleerDeLijst')} `;
  if(r.status!==400) msg.insertAdjacentHTML('beforeend',`<button type="button" class="sm" data-gear-refresh>${uiText('uiLiedjes.vernieuwen')}</button>`);
  msg.scrollIntoView({block:'nearest'});
}

export function initGear(){
  const style=document.createElement('style');style.textContent=styles;document.head.append(style);
  const root=document.getElementById('bBand')!;
  root.addEventListener('click',e=>{
    const btn=(e.target as Element).closest<HTMLButtonElement>('#bGear button');
    if(!btn)return;
    const box=btn.closest<HTMLElement>('#bGear')!;
    if(btn.hasAttribute('data-gear-refresh')){void showGear(box);return}
    if(btn.hasAttribute('data-new-gear')){
      const f=box.querySelector<HTMLFormElement>('#gearNew')!;
      f.hidden=!f.hidden;btn.setAttribute('aria-expanded',String(!f.hidden));
      if(!f.hidden)f.querySelector('input')?.focus();return;
    }
    const a=btn.dataset.move;
    if(!a)return;
    const run=()=>void submit(box,btn,a);
    if(confirm[a])arm(btn,confirm[a],run);else run();
  });
  // Keep the request inline. Flag an occupied range before submitting it.
  root.addEventListener('change',e=>{
    const input=(e.target as Element).closest<HTMLInputElement>('#bGear [type=date]');
    if(!input?.value)return;
    const until=input.form!.querySelector<HTMLInputElement>('[name=until]')!;
    if(input.name==='from'){
      until.min=input.value;
      if(until.value<input.value)until.value=input.value;
    }
    availability(input.form!);
  });
  root.addEventListener('submit',e=>{
    const f=e.target as HTMLFormElement;
    if(!f.matches('#bGear form'))return;
    e.preventDefault();
    const data=new FormData(f);
    void submit(f.closest<HTMLElement>('#bGear')!,f,f.dataset.form!,f.dataset.form==='add'?
      {name:data.get('name'),band:data.get('ownership')==='band'}:{from:data.get('from'),until:data.get('until')});
  });
  const refresh=()=>{
    const box=document.getElementById('bGear');
    if(box&&present(box)&&!box.dataset.saving)void showGear(box,0,true);
  };
  onLive(e=>{if(e.type==='changed'&&(e.topic==='gear'||e.topic==='members'))refresh()});
  onLiveOpen(refresh);
}

const styles=`
#bBand #bGear{gap:14px;container-type:inline-size}
#bGear :is(h3,h4){margin:0}
.gearTitle,.gearHead,.gearMoves{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.gearTitle{justify-content:space-between}
.gearTitle>div{flex:1;min-width:145px}
.gearTitle h3{font-size:22px}
.gearGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr));gap:14px;align-items:start}
.gearCard{min-width:0;padding:16px;border:1px solid var(--line);border-radius:16px;display:grid;gap:12px;background:var(--bg)}
.gearHead>div{flex:1;min-width:112px}
.gearHead h4{font-size:17px}
.gearCase{display:grid;place-items:center;background:var(--card);border-radius:12px;width:42px;height:42px;color:var(--accent-text)}
.gearCase .ic{width:24px;height:24px}
.gearStatus{padding:5px 9px;border-radius:20px;background:var(--card);color:var(--accent-text);font-size:13px;font-weight:600}
.gearStatus[data-free=true]{color:light-dark(#216036,#91e8a9);background:light-dark(#e9f5e9,#183321)}
.gearLoan{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--line);font-size:15px}
.gearLoan strong,#bGear form [role=status]{color:var(--accent-text)}
.gearMoves{gap:6px}
#bGear [data-move=archive]:not([data-armed]){border-color:transparent;background:transparent;color:var(--mut);padding-inline:3px}
#bGear [data-move=archive]:hover{text-decoration:underline}
#bGear form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr)) auto;gap:10px;align-items:end;padding:14px;background:var(--card);border-radius:12px}
#bGear form label{display:grid;gap:5px;min-width:0;font-size:14px}
#bGear form :is(input,select){width:100%;min-width:0;max-width:100%;font-size:16px;min-height:44px;background:var(--bg)}
#bGear form :is(span,p){grid-column:1/-1}
#bGear form [role=status]:empty{display:none}
#bGear summary{cursor:pointer;min-height:44px;display:flex;align-items:center;gap:7px;font-size:15px;font-weight:600}
#bGear summary:after{content:'+';margin-left:auto}
#bGear details[open] summary:after{content:'−'}
#bGear .gearPast{font-size:14px;color:var(--mut)}
#bGear .gearPast p{padding:6px 0}
#bGear button{min-height:44px}
#bGear .gearAsk form{grid-template-columns:repeat(2,minmax(0,1fr))}
.gearAsk button{grid-column:1/-1}
@container(max-width:540px){#bGear #gearNew{grid-template-columns:minmax(0,1fr)}.gearCard{padding:12px}}
@container(max-width:370px){#bGear .gearAsk form{grid-template-columns:minmax(0,1fr)}}
`;
