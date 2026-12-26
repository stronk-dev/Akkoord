import { keepThrough } from './keepview.ts';
import { type Seat, type CrewGig, seatInvite, seatOnly, standingCrew, confirmLeaving, previewSeat } from './crewseats.ts';
import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Gig tasks stay out of the cached planner. Only the server knows whether a
// member or invited musician may still see a task and its handover.
import { formDialog, $, api, app, bp, copy, esc, here, modal, on, owner } from './core.ts';
import { icon } from './icons.ts';
import { t, locale } from './i18n.ts';
import { crewRole } from './firstday.ts';
import { onLive, onLiveOpen } from './live.ts';

interface Gig { id:number; rev?:number; day:string; state:string; place:string; start:string }
type State = 'asked' | 'pending' | 'confirmed' | 'declined';
interface Person { seat?:number; id:number; name:string; state:State; outside:boolean; guest?:boolean }
interface Asset { id:number; name:string; video:boolean }
interface Job { seat?:number; event?:number;
  id:number; role:string; day:string; place:string; band:string; start:string;
  expires:number; rev:number; filled:boolean; mine?:State; brief?:string; contact?:string;
  media?:Asset[]; times?:Record<string,string>; titles?:string[]; plot?:boolean; address?:string; parking?:string;
  invite?:boolean; people?:Person[];
}
interface Board { seats?:Seat[]; gigs?:CrewGig[]; event?:number; rev?:number; expires?:number; host:boolean; jobs:Job[]; media?:Asset[] }
const roles: Record<string,string> = {
  welcome:'smile', door:'key', merch:'card', photo:'camera', sound:'sliders', house:'note', close:'archive',
};
const times = uiTable(() => ({load_in:uiText('uiBand.ladenEnLossen'), soundcheck:uiText('chart.soundcheck'), doors:uiText('chart.doors'), set_start:uiText('chart.begin'), curfew:uiText('firstday.end')}));
const date = (d:Date) => d.toLocaleDateString(locale(),{weekday:'short',day:'numeric',month:'short',year:'numeric'});
const when = (e:Gig|Job|CrewGig) => [date(new Date(e.day+'T12:00')),e.start,e.place].filter(Boolean).join(' · ');
const roleName = (role:string) => roles[role] ? crewRole(role) : t('myCrew.task');
const button = (action:string, text:string, primary=false, person?:number) =>
  `<button type="button" class="sm${primary?' pri':''}" data-crew="${action}" ${person?'data-person="'+person+'"':''}>${text}</button>`;

export function crewButton(e:Gig) {
  const end = new Date(e.day+'T12:00');
  end.setDate(end.getDate()+1);
  if (e.state !== 'bevestigd' || +end <= Date.now()) return '';
  return `<button class="sm" data-crew-event="${e.id}" data-rev="${e.rev??''}" data-when="${esc(when(e))}" aria-haspopup="dialog">${icon('people')} ${uiText('uiBand.taken')}</button>`;
}

// A login redirect can carry a fragment. Never save a token in history state,
// local storage or a query string, or consume the invitation just by opening it.
export const crewInvite = () => /^\/ik\/?$/.test(here()) && (seatInvite() || location.hash.startsWith('#crew='));
export function crewInbox() {
  const standing = seatInvite();
  const token = crewInvite() ? location.hash.slice(standing?11:6) : '';
  const params = new URLSearchParams(location.search);
  const job = Number(params.get('crew'));
  if (!crewInvite() && !params.has('crew')) return;
  params.delete('crew');
  history.replaceState(history.state,'',here()+(params.size?'?'+params:''));
  openBoard(undefined,job,token,standing);
}
export function myCrew() { openBoard() }
/** The gig page's Crew block (I09): per task who confirmed, in the band's own order. */
export async function crewSummary(event:number): Promise<{ role:string; who:string[] }[]> {
  const r = await api<Board>('GET','/api/crew?event='+event,undefined,true);
  if (!r.ok) return [];
  return (r.j.jobs ?? []).filter(j => !j.event || j.event === event).map(j => ({ role:j.role, who:(j.people ?? []).filter(p => p.state === 'confirmed').map(p => p.name) }));
}
export function openCrew(e:Gig, job:number) { openBoard({id:e.id,rev:e.rev,caption:when(e)},job) }

interface GearLine {label:string;n:number;room:number;open:number}
function equipment(seat:number,event:number) {
  return `<details data-tech-gear="/api/me/crew/seats/${seat}/events/${event}/gear"><summary>${t('daypanel.gear')}</summary><div role="status"></div></details>`;
}
async function loadEquipment(box:HTMLDetailsElement) {
  const who=owner();
  const result=await api<GearLine[]>('GET',box.dataset.techGear!,undefined,true);
  if (!box.open||!box.isConnected||owner()!==who) return;
  box.querySelector('div')!.innerHTML=!result.ok?t('uiBand.takenLadenLuktNuNiet'):
    result.j.length?result.j.map(l=>`<p><b>${l.n} × ${esc(l.label)}</b> · ${t('crewSeat.counts',{room:l.room,band:l.n-l.room-l.open,open:l.open})}</p>`).join(''):t('crewSeat.noGear');
}

function details(j:Job) {
  const rows = Object.entries(times).filter(([k])=>j.times?.[k]);
  const path = j.seat?'/api/me/crew/'+j.id:bp('/api/crew/'+j.id);
  // The gig link's place block (A2 BC-23): where to go and where to park, once the job is theirs.
  const where = j.address || j.parking ? ([[t('pub.g.place'),j.place],[t('pub.g.address'),j.address],[t('pub.g.parking'),j.parking]] as [string,string|undefined][]).filter((x):x is [string,string]=>!!x[1]) : [];
  return `${j.brief ? `<p class="crewBrief">${esc(j.brief)}</p>` : ''}
    ${j.contact ? `<p><b>${uiText('firstcard.contactButton')}</b> · ${esc(j.contact)}</p>` : ''}
    ${rows.length ? `<dl>${rows.map(([k,label])=>`<div><dt>${label}</dt><dd>${esc(j.times![k])}</dd></div>`).join('')}</dl>` : ''}
    ${where.length ? `<dl data-crew-where>${where.map(([label,v])=>`<div><dt>${label}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
    ${j.titles?.length ? `<details><summary>${uiText('uiBand.setlijst')} ${j.titles.length}</summary><ol>${j.titles.map(t=>`<li>${esc(t)}</li>`).join('')}</ol></details>` : ''}
    ${j.seat&&j.event&&j.role==='sound'?equipment(j.seat,j.event):''}
    ${j.plot ? `<a target="_blank" rel="noopener noreferrer" href="${path}/plot">${icon('layout')} ${uiText('uiBand.podiumplanEnPriklijst')}</a>` : ''}
    ${(j.media??[]).map(a=>`<a target="_blank" rel="noopener noreferrer" href="${path}/media/${a.id}">${icon(a.video?'video':'image')} ${esc(a.name)}</a>`).join('')}`;
}

function hostControls(j:Job,seats:Seat[]) {
  const people = j.people??[];
  const row = (p:Person) => `<div class="crewPerson">
    <span><b>${esc(p.name)}</b> ${p.guest?`<small>${t('crewLink.guest')}</small>`:p.outside?`<small>${uiText('uiBand.gast')}</small>`:''}<br><small>${p.state==='asked'?t('crewSeat.asked'):p.state==='confirmed'?uiText('venue.confirmed'):p.state==='declined'?uiText('myCrew.declined'):j.filled?'Reserve':uiText('myCrew.pending')}</small></span>
    ${p.state==='pending' ? button('accept',j.filled?'In plaats hiervan kiezen':uiText('agenda.confirm'),!j.filled,p.id)+button('decline',uiText('uiScene.afwijzen'),false,p.id)
    : p.state==='confirmed' ? (p.guest?button('unguest',uiText('uiBand.plekVrijmaken')):button('remove',uiText('uiBand.plekVrijmaken'),false,p.id)) : ''}
  </div>`;
  const declined = people.filter(p=>p.state==='declined');
  return `${people.filter(p=>p.state==='confirmed').map(row).join('')}
    ${people.filter(p=>p.state==='pending').map(row).join('')}
    ${people.filter(p=>p.state==='asked').map(row).join('')}
    ${seats.filter(s=>s.role===j.role&&!people.some(p=>p.seat===s.id)).map(s=>`<div class="crewPerson"><span>${esc(s.name)} · ${t('crewSeat.title')}</span>
      <button class="sm" data-crew="ask" data-seat="${s.id}">${t('crewSeat.ask')}</button></div>`).join('')}
    ${declined.length ? `<details><summary>${uiText('uiBand.afgewezen')} ${declined.length}</summary>${declined.map(row).join('')}</details>` : ''}
    <div class="crewActions">
      ${button('edit',icon('pencil')+` ${uiText('uiBand.taakBewerken')}`)}
      ${button('invite',icon('link')+(j.invite?` ${uiText('uiBand.linkVervangen')}`:` ${uiText('uiBand.gastUitnodigen')}`))}
      ${j.invite?button('revoke',uiText('bill.venueOff')):''}
      ${button('cancel',uiText('uiBand.taakSchrappen2'))}
    </div>`;
}

function jobCard(j:Job, host:boolean, own:boolean,seats:Seat[]=[]) {
  const state = j.mine==='asked'?t('crewSeat.asked'):j.mine==='confirmed'?t('myCrew.confirmed'):j.mine==='declined'?t('myCrew.declined'):
    j.mine==='pending' ? t(j.filled?'myCrew.reserve':'myCrew.pending') : (j.filled?uiText('firstday.busy'):uiText('uiBand.open'));
  return `<article data-crew-job="${j.id}" tabindex="-1">
    <div class="crewHead"><h3>${icon(roles[j.role]??'user')} ${esc(roleName(j.role))}</h3>
      <strong class="crewState" data-state="${j.mine??''}">${state}</strong></div>
    ${own ? `<p><b>${esc(j.band)}</b><br>${esc(when(j))}</p>` : ''}
    ${host || j.mine==='confirmed' ? details(j) : ''}
    ${j.mine==='confirmed'?`<p class="small">${uiText('uiBand.beschikbaarTot')} ${esc(new Date(j.expires*1000).toLocaleString(locale(),{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}))}.</p>`:''}
    ${j.mine==='asked'?`<div class="crewActions">${button('apply',t('uiBand.ikHelpMee'),true)}${button('decline',t('crewSeat.pass'))}</div>`:''}
    ${j.mine==='pending' || j.mine==='confirmed' ? `<div>${button('withdraw',j.mine==='pending'?'Aanmelding intrekken':'Afmelden')}</div>` :
      !j.mine ? `<div>${button('apply',j.filled?uiText('uiBand.alsReserveAanmelden'):host?uiText('uiBand.mezelfAanmelden'):uiText('uiBand.ikHelpMee'),!host)}</div>` : ''}
    ${host ? hostControls(j,seats) : ''}
  </article>`;
}

function formHTML(b:Board, j?:Job) {
  return `<form id="crewForm" autocomplete="off">
    ${j ? `<h3>${esc(roleName(j.role))} ${uiText('uiBand.bewerken')}</h3>` :
    `<label>${uiText('myCrew.task')}<select id="crewRole">${Object.keys(roles).map(v=>`<option value="${v}">${esc(roleName(v))}</option>`).join('')}</select></label>`}
    <p class="small">${icon('lock')} ${uiText('uiBand.naBevestigingZietDeHelper')}</p>
    <p id="crewScope" class="small"></p>
    <label>${uiText('uiBand.instructies')}<textarea id="crewBrief" rows="3" maxlength="400" placeholder="${uiAttribute('uiBand.waarEnHoeLaatSpreken')}">${esc(j?.brief)}</textarea></label>
    <label>${uiText('uiBand.contactVoorDezeTaak')}<input id="crewContact" maxlength="160" value="${esc(j?.contact)}" placeholder="${uiAttribute('uiBand.naamEnBereikbaarheid')}"></label>
    ${b.media?.length ? `<fieldset><legend>${uiText('uiBand.fotoSEnVideoS')}</legend>
      ${b.media.map(a=>`<label><input type="checkbox" name="media" value="${a.id}" ${j?.media?.some(m=>m.id===a.id)?'checked':''}>${icon(a.video?'video':'image')} ${esc(a.name)}</label>`).join('')}</fieldset>`:''}
    <div class="crewActions"><button type="submit" class="pri" data-crew="save">${j?uiText('firstday.save'):uiText('uiBand.taakPlaatsen')}</button>${button('back',uiText('venue.back'))}</div>
  </form>`;
}


type EventRef = {id:number; rev?:number; caption:string};
let active: {close:()=>void; refresh:()=>void; hide:()=>void} | undefined;
export const closeCrew = () => active?.close();
export function initCrew() {
  document.addEventListener('click',e=>{
    const b = (e.target as Element).closest<HTMLElement>('[data-crew-event]');
    if (b) openBoard({id:Number(b.dataset.crewEvent),rev:Number(b.dataset.rev),caption:b.dataset.when!});
  });
  on('me',closeCrew);
  window.addEventListener('pagehide',closeCrew);
  window.addEventListener('offline',closeCrew);
  document.addEventListener('visibilitychange',()=>document.hidden ? active?.hide() : active?.refresh());
  onLiveOpen(()=>active?.refresh());
  onLive(e=>{
    if (e.type==='changed' && ['crew','notices','members','bands','planner','media','setlists','plot','trust'].includes(e.topic??'')) active?.refresh();
  });
}

function openBoard(event?:EventRef, target=0, token='', standing=false) {
  closeCrew();
  const invitation = !!token;
  let filter=0;
  const accountPath='/api/me/crew';
  const who = owner();
  if (!who) return;
  const {dialog,show}=formDialog('panel');
  dialog.className = 'dlg';
  dialog.id = 'crewDialog';
  dialog.setAttribute('aria-labelledby','crewTitle');
  dialog.innerHTML = `<header><h2 id="crewTitle">${icon('people')} <span></span></h2>
    <button data-crew="close" aria-label="${uiAttribute('firstcard.close')}" autofocus>${icon('x')}</button></header>
    <div id="crewMessage" role="status"></div><div id="crewBody"></div>`;
  document.body.append(dialog);
  const title = dialog.querySelector('#crewTitle span')!;
  const body = $('crewBody'), msg = $('crewMessage');
  let view:Board|undefined, expiry = 0, serial = 0, busy = false;
  let link: {id:number;url:string;rev?:number}|undefined;
  let draft: {id:number; rev:number; role:string; brief:string; contact:string; media:number[]; changed?:boolean}|undefined;
  // Unsaved edits ask in the app's own dialog before they go (never the browser's confirm).
  const discard = async () => !draft?.changed || !!await modal({ title:uiText('uiBand.aanpassingenWeggooien'), icon:'warn', ok:uiText('firstday.throw'), cancel:uiText('firstday.resume'),
    note:uiText('uiBand.watJeAanDezeTaak') });
  const valid = () => dialog.open && owner()===who;
  // A different band's events are not guaranteed to reach this tab's stream.
  const poll = window.setInterval(()=>{ if (view && !document.hidden) { keepThrough(); refresh() } },15000);
  function hide() {
    serial++;
    clearTimeout(expiry);
    view = undefined;
    body.replaceChildren();
    msg.textContent = '';
    busy = false;
  }
  function close() {
    if (active?.close!==close) return;
    active = undefined;
    clearInterval(poll);
    hide();
    token = ''; draft = link = undefined;
    dialog.close(); dialog.remove();
    if (!event && !invitation && here() === '/ik') document.getElementById('ikCrew')?.focus();
  }
  function unavailable(reason:string,retry=false) {
    hide();
    draft = link = undefined;
    body.innerHTML = `<p>${reason}</p>${retry?button('retry',uiText('learn.retry')):''}`;
    body.inert = false;
  }
  function schedule(board:Board) {
    const seats = board.seats??[];
    if (filter&&!seats.some(s=>s.id===filter)) filter=0;
    const gigs=(board.gigs??[]).filter(g=>!filter||g.seat===filter);
    const overlap=(g:Job|CrewGig)=>g.start && board.gigs?.some(x=>x.seat!==g.seat&&x.day===g.day&&x.start===g.start);
    const list=board.jobs.filter(j=>!filter||j.seat===filter).map(j=>({day:j.day+j.start,card:(overlap(j)?`<strong>${t('crewSeat.overlap')}</strong>`:'')+jobCard(j,false,true)}));
    for (const g of gigs) {
      const job=board.jobs.find(j=>j.seat===g.seat&&j.event===g.event);
      if (job&&(!g.shared||job.mine==='confirmed')) continue;
      const link='/api/me/crew/seats/'+g.seat+'/events/'+g.event+'/plot';
      list.push({day:g.day+g.start,card:`<article><b>${esc(g.band)}</b>${esc(when(g))}${!job&&overlap(g)?`<strong>${t('crewSeat.overlap')}</strong>`:''}
        ${g.shared?`<span>${t('crewSeat.shared')}</span>${g.plot?`<a href="${link}" target="_blank" rel="noopener noreferrer">${t('uiBand.podiumplanEnPriklijst')}</a>`:''}
        ${equipment(g.seat,g.event)}`:`<small>${t('crewSeat.notAsked')}</small>`}</article>`});
    }
    const picker=seats.length?`<select id="crewBandFilter" aria-label="${t('crewSeat.all')}"><option value="0">${t('crewSeat.all')}</option>
      ${seats.map(s=>`<option value="${s.id}" ${filter===s.id?'selected':''}>${esc(s.band)}</option>`).join('')}</select>`:'';
    return picker+standingCrew(seats)+(list.sort((a,b)=>a.day.localeCompare(b.day)).map(i=>i.card).join('')||`<p>${t('myCrew.empty')}</p>`);
  }
  function draw(note='') {
    if (!view) return;
    const {host,jobs} = view;
    msg.textContent = note;
    body.inert = false;
    title.textContent = token?uiText('uiBand.uitnodigingOmTeHelpen'):event?uiText('uiBand.takenBijDitOptreden'):t('myCrew.title');
    if (standing && token) {
      title.textContent=t('crewSeat.title');
      body.innerHTML=previewSeat(view.seats![0]);
      const form=$<HTMLFormElement>('seatJoin');
      form.onsubmit=e=>{
        e.preventDefault();
        const name = String(new FormData(form).get('name')??'').trim();
        if (name) void write({action:'join',token,name});
      };
      return;
    }
    const intro = event ? `<p>${esc(event.caption)}</p>` : '';
    if (draft && host) {
      const job = jobs.find(j=>j.id===draft!.id);
      if ((draft.id ? job?.rev : view.rev)===draft.rev) {
        const d = draft;
        body.innerHTML = intro+formHTML(view,job);
        const form = $<HTMLFormElement>('crewForm');
        const role = $<HTMLSelectElement>('crewRole');
        const brief = $<HTMLTextAreaElement>('crewBrief'), contact = $<HTMLInputElement>('crewContact');
        if (role) role.value = d.role;
        brief.value = d.brief;
        contact.value = d.contact;
        const media = [...form.querySelectorAll<HTMLInputElement>('input[name=media]')];
        for (const a of media) a.checked = d.media.includes(+a.value);
        function snapshot() {
          d.role = role?.value ?? d.role;
          d.brief = brief.value;
          d.contact = contact.value;
          d.media = media.filter(a=>a.checked).map(a=>+a.value);
          $('crewScope').textContent = d.role==='sound'?uiText('uiBand.deHelperKrijgtOokHet'):'';
        }
        form.oninput = () => { d.changed=true; snapshot() };
        snapshot();
        form.onsubmit = e => {
          e.preventDefault();
          snapshot();
          const {role,brief,contact,media} = d;
          if (media.length>100) { msg.textContent=uiText('uiBand.kiesMaximaal100Bestanden'); return }
          void write(job ? {action:'edit',id:job.id,rev:d.rev,brief,contact,media} :
            {action:'create',event:event!.id,rev:d.rev,role,brief,contact,media});
        };
        return;
      }
      msg.textContent = uiText('uiBand.deTaakIsIntussenGewijzigd');
      if (job && draft.changed) {
        // A signup also changes the revision. Keep a draft available only
        // while the same host may still read this job. Never rebase silently.
        const selected = (view.media??[]).filter(a=>draft!.media.includes(a.id));
        body.innerHTML = intro+`<h3>${uiText('uiBand.nuOpgeslagen')}</h3><section>${details(job)||uiText('uiBand.geenInstructies')}</section>
          <h3>${uiText('uiBand.jeEigenInvoer')}</h3><p class="crewBrief">${esc(draft.brief)}</p><p>${esc(draft.contact)}</p>
          <p>${selected.map(a=>esc(a.name)).join(' · ')}</p>
          <div class="crewActions">${button('resume',uiText('uiBand.verderMetMijnInvoer'),true)}${button('back',uiText('uiBand.mijnInvoerWeggooien'))}</div>`;
        return;
      }
    }
    draft = undefined;
    const explanation = token ? `${uiText('uiBand.jeMeldtJeAanAls')} <b>${esc(app.me?.name)}</b>${uiText('uiBand.deBandZietJeNaam')}` :
      host ? uiText('uiBand.perTaakBevestigJeEen') :
      event ? uiText('uiBand.deBandZietJeNaam2') :
      t('myCrew.note');
    const seats=view.seats??[];
    const tech=host?seats.filter(s=>s.role==='sound').map(s=>`<div class="crewPerson"><span>${esc(s.name)} · ${esc(roleName(s.role))}</span>
      <button class="sm" data-crew="${s.shared?'unshare':'share'}" data-seat="${s.id}">${t(s.shared?'crewSeat.unshare':'crewSeat.share')}</button></div>`).join(''):'';
    body.innerHTML = `${intro}${tech}<div class="crewActions"><p class="small">${explanation}</p>${host?button('create',icon('plus')+` ${uiText('uiBand.taakPlaatsen')}`,true):''}</div>
      ${!event&&!token?schedule(view):jobs.length ? jobs.map(j=>jobCard(j,host,!event,seats)).join('') :
      `<p>${event?uiText('uiBand.voorDitOptredenZijnNog'):t('myCrew.empty')}</p>`}`;
    for (const box of body.querySelectorAll<HTMLDetailsElement>('[data-tech-gear]')) {
      box.ontoggle=()=>{if(box.open)void loadEquipment(box);else box.querySelector('div')!.replaceChildren()};
    }
    const picker=body.querySelector<HTMLSelectElement>('#crewBandFilter');
    if (picker) picker.onchange=()=>{filter=Number(picker.value);draw();$('crewBandFilter')?.focus()};
    const card = (id:number)=>body.querySelector<HTMLElement>(`[data-crew-job="${id}"]`);
    if (link) {
      const j = jobs.find(j=>j.id===link!.id);
      if (host && j?.invite && (!link.rev || link.rev===j.rev)) {
        link.rev = j.rev;
        card(j.id)!.insertAdjacentHTML('beforeend',`<div class="crewShare"><p>${uiText('uiBand.deelDezePrivelinkMetEen')}</p>
          <div class="crewActions"><input id="crewLink" readonly autocomplete="off" aria-label="${uiAttribute('uiBand.privelink')}">${button('copy',icon('copy')+` ${uiText('gigsub.copy')}`,true)}</div></div>`);
        $<HTMLInputElement>('crewLink').value = link.url;
      } else link = undefined;
    }
    if (target>0) {
      const selection = card(target);
      if (selection) { selection.focus({preventScroll:true}); selection.scrollIntoView({block:'nearest'}) }
      else if (!note) msg.textContent = uiText('uiBand.dezeTaakIsNietMeer');
      target = 0;
    }
  }

  async function refresh(note='') {
    if (!valid() || document.hidden || busy) return;
    if (!navigator.onLine) { unavailable(uiText('uiBand.deTakenZijnAlleenOnline'),true); return }
    const request = ++serial;
    const account = !event&&!token;
    const preview = standing&&token ? await api<Seat>('POST',accountPath,{action:'preview',token},true) : undefined;
    const r = preview ? {...preview,j:{host:false,jobs:[],seats:[preview.j]} as Board} :
      account&&seatOnly() ? {ok:true,status:200,j:{host:false,jobs:[]} as Board} :
      token ? await api<Board>('POST','/api/crew/preview',{token},true) :
      await api<Board>('GET','/api/crew'+(event?'?event='+event.id:''),undefined,true);
    if (r.ok && account && valid() && serial===request) {
      const extra=await api<Board>('GET',accountPath,undefined,true);
      if (!valid() || serial!==request) return;
      if (!extra.ok) { unavailable(uiText('uiBand.takenLadenLuktNuNiet'),true);return }
      r.j.seats=extra.j.seats??[];
      r.j.gigs=extra.j.gigs??[];
      r.j.jobs=[...(r.j.jobs??[]),...(extra.j.jobs??[])];
    }
    if (!valid() || serial!==request) return;
    if (!r.ok) {
      const retry = !r.status || r.status>=500 || r.status===429;
      unavailable(retry?uiText('uiBand.takenLadenLuktNuNiet') :
        token?uiText('uiBand.dezeUitnodigingIsOngeldigVerlopen'):uiText('uiBand.jeHebtHierGeenToegang'),retry);
      return;
    }
    const b = r.j;
    b.jobs ??= [];
    if (event?.rev && b.rev && b.rev!==event.rev) {
      unavailable(uiText('uiBand.hetOptredenIsGewijzigdSluit'));
      return;
    }
    const end = Math.min((b.expires||Infinity)*1000,...b.jobs.map(j=>j.expires*1000),...(b.gigs??[]).map(g=>g.expires*1000));
    clearTimeout(expiry);
    if (end<=Date.now()) { unavailable(uiText('uiBand.dezeTaakIsVerlopen'),true); return }
    if (end-Date.now()<2147483647) expiry = window.setTimeout(()=>{hide(); draft=link=undefined; void refresh()},end-Date.now()+1);
    // Keep an active editor and keyboard focus intact on routine rechecks.
    if (!note && JSON.stringify(view)===JSON.stringify(b)) {
      for (const box of body.querySelectorAll<HTMLDetailsElement>('[data-tech-gear][open]')) void loadEquipment(box);
      return;
    }
    view = b;
    draw(note);
  }

  async function write(payload:{action:string;id?:number;[k:string]:unknown}) {
    if (!valid() || !view || busy) return;
    const request = ++serial;
    busy = body.inert = true;
    const personal = !event && (!!payload.seat || ['join','leave'].includes(payload.action));
    const r = await api<{token?:string}>('POST',personal?accountPath:'/api/crew',payload,true);
    if (!valid() || request!==serial) return;
    busy = body.inert = false;
    if (!r.ok) {
      if (!r.status || r.status>=500) { unavailable(uiText('uiBand.opslaanIsNietBevestigdControleer'),true); return }
      if (r.status===400 || r.status===429) { msg.textContent = r.status===429?uiText('uiBand.probeerHetOverEenMinuut'):uiText('uiBand.controleerDeIngevuldeGegevens'); return }
      await refresh(r.status===409?uiText('uiBand.iemandHeeftDeTaakAl'):uiText('uiBand.dezeActieIsNietMeer'));
      return;
    }
    const action = payload.action;
    // The task's link opens the gig page without an account (one gig link, /optreden/…).
    if (action==='invite' && r.j.token) link = {id:payload.id!,url:location.origin+'/optreden/'+r.j.token};
    if (action==='apply'||action==='join') token = '';
    if (action==='leave') filter=0;
    if (personal&&action==='decline') { view=undefined; body.replaceChildren();await refresh(t('crewSeat.pass'));return }
    draft = view = undefined;
    target = ['cancel','leave'].includes(action) ? 0 : payload.id??0;
    body.replaceChildren();
    await refresh(({join:t('crewSeat.wait'),ask:t('crewSeat.asked'),create:uiText('uiBand.taakGeplaatst'),edit:uiText('uiBand.taakBijgewerkt'),cancel:uiText('uiBand.taakGeschrapt'),apply:uiText('uiBand.aangemeldJeVindtDeTaak'),withdraw:'Afgemeld.',revoke:uiText('uiBand.linkIngetrokken'),invite:uiText('uiBand.privelinkGemaakt'),accept:uiText('uiBand.helperBevestigd'),decline:uiText('uiBand.aanmeldingAfgewezen'),remove:uiText('uiBand.deTaakIsWeerOpen'),unguest:uiText('uiBand.deTaakIsWeerOpen')} as Record<string,string>)[action]);
    if (action==='invite' && valid()) $('crewLink')?.focus();
  }

  dialog.onclick = async e=>{
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-crew]');
    const action = b?.dataset.crew;
    if (!action || action==='save') return;
    if (action==='close') return; // the overlay checks for edits
    if (action==='retry') { void refresh(); return }
    if (!view || busy) return;
    const j = view.jobs.find(j=>j.id===Number(b!.closest<HTMLElement>('[data-crew-job]')?.dataset.crewJob));
    if (action==='back') { if (await discard()) { draft=undefined; draw() } return }
    if (action==='resume' && draft && view.host) {
      const current = view.jobs.find(x=>x.id===draft!.id);
      if (current) { draft.rev=current.rev; draw(); $('crewBrief')?.focus() }
      return;
    }
    if (action==='create' || action==='edit') {
      draft = {id:j?.id??0,rev:j?.rev??view.rev!,role:j?.role??'welcome',brief:j?.brief??'',contact:j?.contact??'',media:j?.media?.map(a=>a.id)??[]};
      draw();
      ($('crewRole')??$('crewBrief')).focus();
      return;
    }
    const seat=view.seats?.find(s=>s.id===Number(b!.dataset.seat));
    if (seat&&action==='leave') {
      if (await confirmLeaving(seat)) await write({action,id:seat.id,rev:seat.rev});
      return;
    }
    if (seat&&event&&view.host&&(action==='share'||action==='unshare')) {
      const rev=view.rev;
      if (action==='share'&&!await modal({title:t('crewSeat.share'),note:t('crewSeat.scope',{name:esc(seat.name)}),ok:t('crewSeat.share')})) return;
      await write({action,event:event.id,rev,seat:seat.id,seat_rev:seat.rev});
      return;
    }
    if (!j) return;
    if (action==='ask' && seat) {await write({action,id:j.id,rev:j.rev,seat:seat.id});return}
    if (action==='copy' && link) {
      const input = $<HTMLInputElement>('crewLink');
      const done = await copy(link.url);
      if (!input.isConnected) return;
      if (!done) { input.focus(); input.select() }
      msg.textContent = done?uiText('uiBand.privelinkGekopieerd'):uiText('uiBand.kopieerDeGeselecteerdeLink');
      return;
    }
    const person = Number(b!.dataset.person);
    const name = j.people?.find(p=>p.id===person)?.name;
    const replacing = j.people?.find(p=>p.state==='confirmed');
    const guest = j.people?.find(p=>p.guest)?.name ?? '';
    const nm = esc(name ?? uiText('uiBand.deHelper')), prev = esc(replacing?.name ?? uiText('uiBand.deVorigeHelper'));
    const question:Record<string,{title:string;ok:string;note:string}|undefined> = {
      cancel:{title:uiText('uiBand.taakSchrappen'), ok:uiText('uiBand.taakSchrappen2'), note:uiText('uiBand.deTaakEnAlleAanmeldingen')},
      withdraw:j.mine==='confirmed'?{title: uiText('copy.leave'), ok: uiText('uiScene.afmelden'), note:uiText('uiBand.deTaakKomtWeerVrij')}:undefined,
      unguest:{title:uiText('uiBand.vanDeKlusHalenNaam', {name: guest}), ok:uiText('uiBand.vanDeTaakHalen2'), note:t('crewLink.unguestNote',{name:esc(guest)})},
      remove:{title:uiText('uiBand.vanDeKlusHalenNaam', {name: name ?? uiText('uiBand.deHelper')}), ok:uiText('uiBand.vanDeTaakHalen2'), note:uiText('uiBand.verliestToegangPlekOpen', {name: nm})},
      decline:{title: uiText('copy.rejectSignUp'), ok: uiText('uiLiedjes.afwijzen'), note:uiText('uiBand.aanmeldingGaatWeg', {name: nm})},
      accept:replacing ? {title: uiText('copy.replaceHelper'), ok: uiText('copy.replace'), note:uiText('uiBand.komtInDePlaatsVanZin', {name: nm, prev})} : undefined,
      invite:j.invite?{title:uiText('uiBand.nieuwePrivelink'), ok: uiText('copy.replace'), note:uiText('uiBand.deHuidigePrivelinkWerktDaarna')}:undefined,
    };
    const q = j.seat && action==='decline'?undefined:question[action];
    if (q && !await modal({ title:q.title, icon:'warn', ok:q.ok, note:q.note })) return;
    await write({action,id:j.id,rev:j.rev,...(person?{person}:{}),...(j.seat?{seat:j.seat}:{}),...(token && action==='apply'?{token}:{})});
  };
  active = {close, hide, refresh};
  dialog.onclose = close;
  show({head:dialog.querySelector('header')!,busy:()=>busy,dirty:()=>false,onDismiss:()=>{void discard().then(go=>{if(go)close()})}});
  title.textContent = uiText('uiBand.takenBijOptredens');
  msg.textContent = uiText('uiBand.takenLaden');
  void refresh();
}
