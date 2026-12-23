// Standing crew are account contacts. They never enter the musician roster.
import { api, app, copy, esc, modal, owner } from './core.ts';
import { t } from './i18n.ts';
import { crewRole } from './firstday.ts';

export interface Seat {
  id:number; name?:string; role:string; rev:number; band:string;
  state:'invite'|'pending'|'active'; jobs?:number[]; shared?:boolean;
}
export interface CrewGig {
  event:number; seat:number; day:string; start:string; place:string; band:string;
  expires:number; shared?:boolean; plot?:boolean;
}
export const seatInvite = () => location.hash.startsWith('#crew-seat=');
export const seatOnly = () => !['lid','aanhang','invaller'].includes(app.me?.tier ?? 'lid');
export const seatRoles = ['welcome','door','merch','photo','sound','house','close'];
const rights = () => `<p class="small">${t('crewSeat.rights')}</p>`;
/** The same rights told to a lid in Band → Leden (persona audit 23 Dec): what a standing crew member sees. */
const rightsLid = () => `<p class="small">${t('crewSeat.rightsLid')}</p>`;
const remove = (s:Seat,leave=false) => modal({
  title:t(leave?'crewSeat.leave':'crewSeat.remove'),icon:'warn',
  note:t('crewSeat.ends',{name:esc(leave?s.band:s.name||crewRole(s.role)),n:s.jobs?.length??0}),
  ok:t(leave?'crewSeat.leave':'crewSeat.remove'),
});

export async function manageSeats(root:HTMLElement|null) {
  if (!root) return;
  const who = owner();
  const valid = () => root.isConnected && who===owner();
  const path = '/api/crew/seats';
  let invitation = '', busy = false;
  const draw = async (message='') => {
    const r = await api<{seats:Seat[]}>('GET',path,undefined,true);
    if (!valid()) return;
    if (!r.ok) {
      root.innerHTML=`<button data-seat-action="retry">${t('uiBand.takenLadenLuktNuNiet')} ${t('crewSeat.retry')}</button>`;
      root.onclick=()=>void draw();
      return;
    }
    const seats = r.j.seats??[];
    root.innerHTML = rightsLid()+`<div class="crewActions">
      <select aria-label="${esc(t('myCrew.task'))}">${seatRoles.map(role=>`<option value="${role}">${esc(crewRole(role))}</option>`).join('')}</select>
      <button class="sm" data-seat-action="invite">${t('crewSeat.invite')}</button></div>
      <div role="status">${esc(message)}</div>
      ${invitation?`<div class="crewActions"><input readonly aria-label="${esc(t('crewSeat.link'))}" value="${esc(invitation)}">
        <button class="sm" data-seat-action="copy">${t('crewSeat.copy')}</button></div>`:''}
      ${seats.map(s=>`<div class="crewPerson" data-seat="${s.id}"><span><b>${esc(s.name||t('crewSeat.invited'))}</b>
      · ${esc(crewRole(s.role))}</span>
      ${s.state==='pending'?`<button class="sm pri" data-seat-action="accept">${t('agenda.confirm')}</button>`:''}
      <button class="sm" data-seat-action="remove">${t('crewSeat.remove')}</button></div>`).join('')}`;
    root.onclick=async e=>{
      const btn=(e.target as Element).closest<HTMLElement>('[data-seat-action]');
      const action=btn?.dataset.seatAction;
      if (!action || busy || !valid()) return;
      if (action==='copy') {
        const ok=await copy(invitation);
        if (!valid()) return;
        if (!ok) root.querySelector('input')?.select();
        root.querySelector('[role=status]')!.textContent=t(ok?'uiBand.privelinkGekopieerd':'uiBand.kopieerDeGeselecteerdeLink');
        return;
      }
      const seat=seats.find(s=>s.id===Number(btn?.closest<HTMLElement>('[data-seat]')?.dataset.seat));
      if (action!=='invite'&&!seat) return;
      if (seat&&action==='remove'&&!await remove(seat)) return;
      if (!valid()) return;
      busy=root.inert=true;
      const result=await api<{token?:string}>('POST',path,seat?{action,id:seat.id,rev:seat.rev}:{action,role:root.querySelector('select')?.value},true);
      if (!valid()) return;
      invitation=result.ok&&result.j?.token?location.origin+'/ik#crew-seat='+result.j.token:'';
      await draw(!result.ok?t('uiBand.dezeActieIsNietMeer'):invitation?t('uiBand.privelinkGemaakt'):'');
      busy=root.inert=false;
      if (invitation) root.querySelector('input')?.focus();
    };
  };
  await draw();
}

export function previewSeat(s:Pick<Seat,'band'|'role'>) {
  return `<p><b>${esc(s.band)}</b> · ${esc(crewRole(s.role))}</p>${rights()}
    <form id="seatJoin"><label>${t('crewSeat.name')} <input required maxlength="80" name="name" autocomplete="name" value="${esc(app.me?.name??'')}"></label>
    <button class="pri" type="submit">${t('crewSeat.request')}</button></form>`;
}

export function standingCrew(seats:Seat[]) {
  if (!seats.length) return '';
  return `<details id="crewStanding"><summary>${t('crewSeat.mine')} · ${seats.length}</summary>${rights()}
    ${seats.map(s=>`<div class="crewPerson"><span>${esc(s.band)} · ${esc(crewRole(s.role))} ${s.state==='pending'?t('myCrew.pending'):''}</span>
    <button class="sm" data-crew="leave" data-seat="${s.id}">${t('crewSeat.leave')}</button></div>`).join('')}</details>`;
}
export const confirmLeaving = (s:Seat) => remove(s,true);
