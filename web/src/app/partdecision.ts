import { locale, t as uiText } from './i18n.ts';
import { formDialog, api, app, esc, owner, may } from './core.ts';
import { avatar } from './avatar.ts';
import { roleIcon } from './roleicon.ts';
import { icon } from './icons.ts';
import { byChoice, decisionLabel, type Thread } from './threads.ts';
import { songRolesPath, type SongPart, type SongRoles } from './songroles.ts';

const date=(at:number)=>esc(new Date(at).toLocaleString(locale(),{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}));
const person=(id:number,name:string,offer=false)=>`<span class="tkPerson">${avatar({id,name},24)}<span>${esc(name)}${offer?' · aanbod':''}</span></span>`;
function partLine(p:SongPart,names:Record<number,string>) {
  const players=p.players.map(a=>person(a.id,names[a.id]||uiText('gigsub.former'),a.offer)).join('');
  return `<div class="tkPart">${roleIcon(p.instrument||p.label)}<div>
    <div><b>${esc(p.label)}</b>${p.instrument.toLowerCase()!==p.label.toLowerCase()?` <span class="small">· ${esc(p.instrument)}</span>`:''}</div>
    <div class="tkPlayers">${players||(p.state==='skip'?uiText('uiLiedjes.nietNodig'):uiText('uiLiedjes.nogNiemandToegewezen'))}</div>
    ${p.cue?`<span class="small">${esc(p.cue)}</span>`:''}</div></div>`;
}

export function decisionHtml(t:Thread,waiting='') {
  const d=t.decision!,g=byChoice(t.votes);
  const mine=t.votes?.find(v=>v.member===app.me?.id)?.choice;
  const open=d.state==='pending'&&Date.now()<d.deadline;
  const canEdit=may('beheer')&&app.me?.band_status?.state!=='readonly';
  const canAct=open&&canEdit;
  const scope=d.target.event?uiText('uiLiedjes.alleenDezeAvond'):d.target.set?uiText('uiLiedjes.alleenDezeSet'):d.target.version?uiText('uiLiedjes.alleenDezeVersie'):uiText('uiLiedjes.voorDitLiedje');
  const volunteers=d.volunteers??[],offered=volunteers.includes(app.me!.id);
  const x=d.change;
  const assignment=!x&&d.after.state==='open';
  const actor=d.decided_by?(d.names[d.decided_by]||uiText('gigsub.former')):'';
  const method=d.method==='unanimous'?uiText('uiLiedjes.iedereenAkkoord'):d.method==='unanswered'?uiText('guestProposal.noneAgreed'):actor?
    (d.method==='reject'?`${uiText('uiLiedjes.afgewezenDoor')} `:d.state==='stale'?`${uiText('uiLiedjes.pogingDoor')} `:`${uiText('uiLiedjes.toegepastDoor')} `)+actor:
    d.method==='deadline'?'Deadline bereikt':'';
  const notice=x&&d.state==='stale'?uiText('uiLiedjes.hetLiedjeDeSetlijstOf'):
    x&&d.state==='blocked'?uiText('uiLiedjes.hetVoorstelIsNietToegepast'):
    x&&open&&g.nee.length?uiText('uiLiedjes.bijDitBezwaarBlijftAlles'):
    d.state==='stale'?uiText('uiLiedjes.deEerdereAfspraakOfDe'):
    d.state==='blocked'?uiText('uiLiedjes.deBezettingIsNietVeranderd'):
    d.state==='pending'?(open?(g.nee.length?uiText('uiLiedjes.bijDitBezwaarBlijftDe'):
      d.guest?uiText('guestProposal.rule'):uiText('uiLiedjes.iedereenAkkoordDanGaatDit')):uiText('uiLiedjes.deServerVerwerktDeUitslag')):
    d.state==='undone'?`${uiText('uiLiedjes.teruggedraaidDoor')} `+(t.closer||uiText('uiLiedjes.eenLid')):'';
  const change=x?t.title:!d.before?uiText('uiLiedjes.nieuwePartij'):d.before.label===d.after.label&&d.before.instrument===d.after.instrument&&d.before.cue===d.after.cue?uiText('uiLiedjes.spelersWijzigen'):uiText('uiLiedjes.partijWijzigen');
  return `<section class="tkp tkDecision" data-state="${d.state}" data-review="${d.review}">
    ${x?`<div class="tkDelta"><span class="small">${x.kind==='setlist'?uiText('uiLiedjes.alleenDezeSetlijst'):x.kind==='stop'||x.kind==='reference'?uiText('uiLiedjes.voorDeBand'):uiText('uiLiedjes.bandversie')}</span>
      <span>${esc(x.before||uiText('uiLiedjes.nogNietIngevuld'))} → <strong>${esc(x.after)}</strong></span>
      ${x.recording?`<a href="/opnames/${x.recording}?t=${x.start??0}">${icon('play')} ${uiText('uiLiedjes.luisterNaarDezeTake')}</a>`:''}</div>`:`
    <div class="tkDecisionStatus"><strong>${change}</strong><span class="small">${scope}</span></div>
    ${d.before?`<div class="tkWas"><span class="small">${uiText('uiLiedjes.vooraf')}</span>${partLine(d.before,d.names)}</div><span class="small">${uiText('firstday.proposal')}</span>`:''}
    ${partLine(d.after,d.names)}
    ${d.state==='pending'||d.state==='applied'||d.state==='stale'?`<details data-arrangement><summary>${d.state==='pending'?uiText('uiLiedjes.bekijkDitInDeBezetting'):uiText('uiLiedjes.huidigeBezetting')}</summary><div></div></details>`:''}
    ${volunteers.length?`<div><span class="small">${uiText('uiLiedjes.aangebodenOmTeSpelen')}</span><div class="tkPlayers">${volunteers.map(id=>person(id,d.names[id]||uiText('gigsub.former'))).join('')}</div></div>`:''}
    ${canAct&&assignment?`<div class="tkOffer"><button class="sm" data-decision="${offered?'retract':'volunteer'}">${offered?uiText('uiLiedjes.aanbodIntrekken'):uiText('uiLiedjes.ikWilDitSpelen')}</button><span class="small">${uiText('uiLiedjes.eenAanbodIsGeenStem')}</span></div>`:''}
    ${d.state==='applied'&&assignment?'<div data-current></div>':''}`}
    <div class="tkDecisionStatus tkResult" role="status"><strong>${esc(decisionLabel(t))}</strong>${d.state==='pending'?`<time datetime="${new Date(d.deadline).toISOString()}">${uiText('venue.until')} ${date(d.deadline)}</time>`:''}</div>
    ${method?`<p>${esc(method)}${d.decided_at?' · '+date(d.decided_at):''}</p>`:''}
    ${notice?`<p>${esc(notice)}</p>`:''}
    ${g.nee.length?`<p class="tkObjection">${uiText('uiLiedjes.bezwaarVan')} ${esc(g.nee.map(v=>v.name).join(', '))}</p>`:''}
    ${g.ja.length||open?`<p class="small" role="status">${mine==='ja'&&open?`${uiText('uiLiedjes.jeStemIsOpgeslagen')} `:''}${open?`${g.ja.length} ${uiText('uiAgenda.van')} ${t.members} akkoord`:'Akkoord'}${g.ja.length?' · '+esc(g.ja.map(v=>v.name).join(', ')):''}</p>`:''}
    ${canAct?`<div class="tkReply"><button data-vote="${mine==='ja'?'neutraal':'ja'}" aria-pressed="${mine==='ja'}">${mine==='ja'?'Akkoord intrekken':'Akkoord'}</button>
      <button data-vote="${mine==='nee'?'neutraal':'nee'}" aria-pressed="${mine==='nee'}">${mine==='nee'?'Bezwaar intrekken':'Bezwaar'}</button></div>
      ${waiting}
      <details class="tkResolve"><summary>${uiText('uiLiedjes.nuBeslissenAlsBandlid')}</summary>
      <p>${uiText('uiLiedjes.jeBeslistNamensDeBand')}</p>
      <div class="tkReply"><button data-decision="apply">${uiText('uiLiedjes.nuToepassen')}</button><button data-decision="reject">${uiText('uiLiedjes.afwijzen')}</button></div></details>`:''}
    <div class="tkDecisionTools">
      ${!x&&canEdit&&d.state==='stale'&&!d.before?`<button class="sm" data-decision="revisit">${uiText('uiLiedjes.partijOpnieuwBekijken')}</button>`:''}
      ${x?'':`<button class="sm" data-decision="home">${icon('users')} ${uiText('firstday.standing')}</button>`}
      <button class="sm" data-decision="${d.muted?'unmute':'mute'}">${d.muted?uiText('uiLiedjes.dempenUit'):uiText('context.mute')}</button>
      ${(canAct||open&&d.guest)&&t.created_by===app.me?.id?`<button class="sm" data-decision="withdraw">${uiText('uiLiedjes.voorstelIntrekken')}</button>`:''}
      ${d.state==='applied'?`<button class="sm" data-decision="undo">${uiText('uiLiedjes.terugdraaien')}</button>`:''}
    </div>
  </section>`;
}

// This is the current lineup, fetched separately from the immutable vote.
// Never present a historical open part as a vacancy after a later assignment.
export function showArrangement(root:HTMLElement,t:Thread){
  const d=t.decision!,details=root.querySelector<HTMLDetailsElement>('[data-arrangement]');
  if(!details)return;
  const current=root.querySelector<HTMLElement>('[data-current]');
  const identity=owner();
  const refresh=async()=>{
    const r=await api<SongRoles>('GET',songRolesPath(d.target));
    if(!details.isConnected||identity!==owner())return;
    const out=details.querySelector('div')!;
    if(!r.ok){out.textContent=uiText('uiLiedjes.deBezettingKonNietWorden');return}
    const names=Object.fromEntries(r.j.members.map(m=>[m.id,m.name]));
    const other=r.j.parts.filter(p=>p.key!==d.after.key);
    const actual=r.j.parts.find(p=>p.key===d.after.key);
    if(current)current.innerHTML=actual?.state==='open'?`<button class="pri" data-decision="assign">${uiText('uiLiedjes.spelerKiezen')}</button>`:
      actual?`<b>${uiText('firstday.now')}</b>${partLine(actual,names)}`:uiText('uiLiedjes.dezePartijStaatNietMeer');
    out.innerHTML=d.state==='pending'?`<span class="small">${uiText('uiLiedjes.overigePartijenVanDitMoment')}</span>${other.map(p=>partLine(p,names)).join('')||`<p>${uiText('uiLiedjes.geenAnderePartijen')}</p>`}`:
      r.j.parts.map(p=>partLine(p,names)).join('')||`<p>${uiText('uiLiedjes.geenPartijen')}</p>`;
  };
  details.ontoggle=()=>{if(details.open)void refresh()};
  if(current)void refresh();
}

export function confirmResolution(t:Thread,apply:boolean){
  const d=t.decision!,no=byChoice(t.votes).nee;
  const { dialog, show: showForm } = formDialog('ask');
  dialog.className='dlg tkConfirm';
  dialog.setAttribute('aria-labelledby','tkConfirmTitle');
  dialog.innerHTML=`<form method="dialog"><h2 id="tkConfirmTitle">${apply?uiText('uiLiedjes.nuToepassen2'):uiText('uiLiedjes.voorstelAfwijzen')}</h2>
    <p>${esc(t.song_title||t.setlist_name)} · ${esc(d.change? t.title+' → '+d.change.after : d.after.label)}</p>
    <p>${no.length?`${uiText('uiLiedjes.bezwaarVan')} `+esc(no.map(v=>v.name).join(', ')):uiText('uiLiedjes.erZijnGeenBezwaren')}</p>
    <p>${d.change?(apply?uiText('uiLiedjes.hetVoorstelGaatMeteenIn'):uiText('uiLiedjes.hetVoorstelGaatNietDoor')):apply?uiText('uiLiedjes.deBezettingVerandertMeteen'):uiText('uiLiedjes.deBezettingBlijftZoalsDie')} ${uiText('uiLiedjes.deBandZietDat')} ${esc(app.me?.name)} ${uiText('uiLiedjes.ditHeeftBesloten')}</p>
    <div class="dlga"><button value="cancel" autofocus>${uiText('firstsub.cancel')}</button><button class="pri" value="confirm">${apply?uiText('uiLiedjes.nuToepassen'):uiText('uiLiedjes.afwijzenKnop')}</button></div></form>`;
  document.body.append(dialog);
  return new Promise<boolean>(resolve=>{
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='confirm')};
    showForm();
  });
}
