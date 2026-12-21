import { formDialog, api, app, esc, owner, may } from './core.ts';
import { avatar } from './avatar.ts';
import { roleIcon } from './roleicon.ts';
import { icon } from './icons.ts';
import { byChoice, decisionLabel, type Thread } from './threads.ts';
import { songRolesPath, type SongPart, type SongRoles } from './songroles.ts';

const date=(at:number)=>esc(new Date(at).toLocaleString('nl-NL',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}));
const person=(id:number,name:string,offer=false)=>`<span class="tkPerson">${avatar({id,name},24)}<span>${esc(name)}${offer?' · aanbod':''}</span></span>`;
function partLine(p:SongPart,names:Record<number,string>) {
  const players=p.players.map(a=>person(a.id,names[a.id]||'Oud-lid',a.offer)).join('');
  return `<div class="tkPart">${roleIcon(p.instrument||p.label)}<div>
    <div><b>${esc(p.label)}</b>${p.instrument.toLowerCase()!==p.label.toLowerCase()?` <span class="small">· ${esc(p.instrument)}</span>`:''}</div>
    <div class="tkPlayers">${players||(p.state==='skip'?'Niet nodig':'Nog niemand toegewezen')}</div>
    ${p.cue?`<span class="small">${esc(p.cue)}</span>`:''}</div></div>`;
}

export function decisionHtml(t:Thread,waiting='') {
  const d=t.decision!,g=byChoice(t.votes);
  const mine=t.votes?.find(v=>v.member===app.me?.id)?.choice;
  const open=d.state==='pending'&&Date.now()<d.deadline;
  const canEdit=may('beheer')&&app.me?.band_status?.state!=='readonly';
  const canAct=open&&canEdit;
  const scope=d.target.event?'Alleen deze avond':d.target.set?'Alleen deze set':d.target.version?'Alleen deze versie':'Voor dit liedje';
  const volunteers=d.volunteers??[],offered=volunteers.includes(app.me!.id);
  const x=d.change;
  const assignment=!x&&d.after.state==='open';
  const actor=d.decided_by?(d.names[d.decided_by]||'Oud-lid'):'';
  const method=d.method==='unanimous'?'Iedereen akkoord':actor?
    (d.method==='reject'?'Afgewezen door ':d.state==='stale'?'Poging door ':'Toegepast door ')+actor:
    d.method==='deadline'?'Deadline bereikt':'';
  const notice=x&&d.state==='stale'?'Het liedje, de setlijst of je toegang is gewijzigd. Het voorstel is niet toegepast.':
    x&&d.state==='blocked'?'Het voorstel is niet toegepast.':
    x&&open&&g.nee.length?'Bij dit bezwaar blijft alles zoals het is.':
    d.state==='stale'?'De eerdere afspraak of de toegang kon niet meer worden bevestigd. De bezetting is niet aangepast.':
    d.state==='blocked'?'De bezetting is niet veranderd.':
    d.state==='pending'?(open?(g.nee.length?'Bij dit bezwaar blijft de bezetting op de deadline ongewijzigd.':
      'Iedereen akkoord? Dan gaat dit meteen in. Anders geldt de deadline, tenzij iemand bezwaar maakt.'):'De server verwerkt de uitslag.'):
    d.state==='undone'?'Teruggedraaid door '+(t.closer||'een lid'):'';
  const change=x?t.title:!d.before?'Nieuwe partij':d.before.label===d.after.label&&d.before.instrument===d.after.instrument&&d.before.cue===d.after.cue?'Spelers wijzigen':'Partij wijzigen';
  return `<section class="tkp tkDecision" data-state="${d.state}" data-review="${d.review}">
    ${x?`<div class="tkDelta"><span class="small">${x.kind==='setlist'?'Alleen deze setlijst':x.kind==='stop'||x.kind==='reference'?'Voor de band':'Bandversie'}</span>
      <span>${esc(x.before||'Nog niet ingevuld')} → <strong>${esc(x.after)}</strong></span>
      ${x.recording?`<a href="/opnames/${x.recording}?t=${x.start??0}">${icon('play')} Luister naar deze take</a>`:''}</div>`:`
    <div class="tkDecisionStatus"><strong>${change}</strong><span class="small">${scope}</span></div>
    ${d.before?`<div class="tkWas"><span class="small">Vooraf</span>${partLine(d.before,d.names)}</div><span class="small">Voorstel</span>`:''}
    ${partLine(d.after,d.names)}
    ${d.state==='pending'||d.state==='applied'||d.state==='stale'?`<details data-arrangement><summary>${d.state==='pending'?'Bekijk dit in de bezetting':'Huidige bezetting'}</summary><div></div></details>`:''}
    ${volunteers.length?`<div><span class="small">Aangeboden om te spelen</span><div class="tkPlayers">${volunteers.map(id=>person(id,d.names[id]||'Oud-lid')).join('')}</div></div>`:''}
    ${canAct&&assignment?`<div class="tkOffer"><button class="sm" data-decision="${offered?'retract':'volunteer'}">${offered?'Aanbod intrekken':'Ik wil dit spelen'}</button><span class="small">Een aanbod is geen stem of toewijzing.</span></div>`:''}
    ${d.state==='applied'&&assignment?'<div data-current></div>':''}`}
    <div class="tkDecisionStatus tkResult" role="status"><strong>${esc(decisionLabel(t))}</strong>${d.state==='pending'?`<time datetime="${new Date(d.deadline).toISOString()}">Tot ${date(d.deadline)}</time>`:''}</div>
    ${method?`<p>${esc(method)}${d.decided_at?' · '+date(d.decided_at):''}</p>`:''}
    ${notice?`<p>${esc(notice)}</p>`:''}
    ${g.nee.length?`<p class="tkObjection">Bezwaar van ${esc(g.nee.map(v=>v.name).join(', '))}</p>`:''}
    ${g.ja.length||open?`<p class="small" role="status">${mine==='ja'&&open?'Je stem is opgeslagen. ':''}${open?`${g.ja.length} van ${t.members} akkoord`:'Akkoord'}${g.ja.length?' · '+esc(g.ja.map(v=>v.name).join(', ')):''}</p>`:''}
    ${canAct?`<div class="tkReply"><button data-vote="${mine==='ja'?'neutraal':'ja'}" aria-pressed="${mine==='ja'}">${mine==='ja'?'Akkoord intrekken':'Akkoord'}</button>
      <button data-vote="${mine==='nee'?'neutraal':'nee'}" aria-pressed="${mine==='nee'}">${mine==='nee'?'Bezwaar intrekken':'Bezwaar'}</button></div>
      ${waiting}
      <details class="tkResolve"><summary>Nu beslissen als bandlid</summary>
      <p>Je beslist namens de band, ook als iemand bezwaar heeft. De band ziet je naam bij het besluit.</p>
      <div class="tkReply"><button data-decision="apply">Nu toepassen</button><button data-decision="reject">Afwijzen</button></div></details>`:''}
    <div class="tkDecisionTools">
      ${!x&&canEdit&&d.state==='stale'&&!d.before?'<button class="sm" data-decision="revisit">Partij opnieuw bekijken</button>':''}
      ${x?'':`<button class="sm" data-decision="home">${icon('users')} Bezetting</button>`}
      <button class="sm" data-decision="${d.muted?'unmute':'mute'}">${d.muted?'Dempen uit':'Dempen'}</button>
      ${canAct&&t.created_by===app.me?.id?'<button class="sm" data-decision="withdraw">Voorstel intrekken</button>':''}
      ${d.state==='applied'?'<button class="sm" data-decision="undo">Terugdraaien</button>':''}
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
    if(!r.ok){out.textContent='De bezetting kon niet worden opgehaald.';return}
    const names=Object.fromEntries(r.j.members.map(m=>[m.id,m.name]));
    const other=r.j.parts.filter(p=>p.key!==d.after.key);
    const actual=r.j.parts.find(p=>p.key===d.after.key);
    if(current)current.innerHTML=actual?.state==='open'?'<button class="pri" data-decision="assign">Speler kiezen</button>':
      actual?`<b>Nu</b>${partLine(actual,names)}`:'Deze partij staat niet meer in de bezetting.';
    out.innerHTML=d.state==='pending'?`<span class="small">Overige partijen van dit moment</span>${other.map(p=>partLine(p,names)).join('')||'<p>Geen andere partijen.</p>'}`:
      r.j.parts.map(p=>partLine(p,names)).join('')||'<p>Geen partijen.</p>';
  };
  details.ontoggle=()=>{if(details.open)void refresh()};
  if(current)void refresh();
}

export function confirmResolution(t:Thread,apply:boolean){
  const d=t.decision!,no=byChoice(t.votes).nee;
  const { dialog, show: showForm } = formDialog('ask');
  dialog.className='dlg tkConfirm';
  dialog.setAttribute('aria-labelledby','tkConfirmTitle');
  dialog.innerHTML=`<form method="dialog"><h2 id="tkConfirmTitle">${apply?'Nu toepassen?':'Voorstel afwijzen?'}</h2>
    <p>${esc(t.song_title||t.setlist_name)} · ${esc(d.change? t.title+' → '+d.change.after : d.after.label)}</p>
    <p>${no.length?'Bezwaar van '+esc(no.map(v=>v.name).join(', ')):'Er zijn geen bezwaren.'}</p>
    <p>${d.change?(apply?'Het voorstel gaat meteen in.':'Het voorstel gaat niet door.'):apply?'De bezetting verandert meteen.':'De bezetting blijft zoals die is.'} De band ziet dat ${esc(app.me?.name)} dit heeft besloten.</p>
    <div class="dlga"><button value="cancel" autofocus>Annuleren</button><button class="pri" value="confirm">${apply?'Nu toepassen':'Afwijzen'}</button></div></form>`;
  document.body.append(dialog);
  return new Promise<boolean>(resolve=>{
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='confirm')};
    showForm();
  });
}
