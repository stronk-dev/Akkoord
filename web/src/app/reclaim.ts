import { t as uiText, uiTable } from './i18n.ts';
// Lid terugkoppelen in Band → Leden (DESIGN §6.3): a lid starts it from a
// member's menu, a second lid approves (or the only other lid alone), a lid
// hands the person the code; then the 72-hour wait and the audit trail.
import { api, app, esc, modal, toast, copy, may } from './core.ts';
import { icon } from './icons.ts';
import { when, type Reclaim } from './security.ts';
import { onLive } from './live.ts';

const codes = new Map<number, string>(); // codes shown in this tab (never stored)
let list: Reclaim[] = [];

const STATE: Record<string, string> = uiTable(() => ({
  approving: uiText('uiIk.wachtOpEenTweedeLid'), code: uiText('uiIk.codeKlaarNogNietGebruikt'), waiting: uiText('uiIk.codeGebruikt72UurWachten'),
  done: uiText('adminMsg.moved'), cancelled: uiText('adminMsg.stop'), expired: uiText('adminMsg.expired'),
}));
const HOW: Record<string, string> = uiTable(() => ({ old_account: uiText('uiIk.doorHetOudeAccount'), other_band: uiText('uiIk.doorEenLidVanEen'), band_lid: '', expired: '', moved: '' }));

function row(r: Reclaim) {
  const open = r.state === 'approving' || r.state === 'code' || r.state === 'waiting';
  const oks = (r.approvals ?? []).map(a => `${esc(a.name)} (${esc(when(a.at))})`).join(', ');
  const code = codes.get(r.id);
  return `<div class="grant reclaim" data-reclaim="${r.id}" data-state="${r.state}"><div>
      <b>${esc(r.member_name)} · ${STATE[r.state] ?? r.state}</b>
      <span class="small">${r.asked ? `${uiText('uiShell.gevraagdDoor')} ${esc(r.member_name)} ${uiText('uiIk.zelfVanafHetAccountWaar')}` : `${uiText('uiOverleg.gestartDoor')} ${esc(r.started_by ?? '?')}`} ${uiText('adminMsg.approvalAt', {time:esc(when(r.created))})} ${oks || uiText('uiAgenda.nogNiemand')}${r.need ? ` (${(r.approvals ?? []).length} ${uiText('uiBeheer.van')} ${r.need})` : ''}.${r.asked && r.state === 'approving' ? ` ${uiText('uiIk.naJullieAkkoordWachtHet')}` : ''}</span>
      ${r.state === 'code' && r.code_until ? `<span class="small">${uiText('adminMsg.valid', {until:esc(when(r.code_until))})}</span>` : ''}
      ${r.redeemed ? `<span class="small">${uiText('uiIk.codeGebruiktOp')} ${esc(when(r.redeemed))}${r.state === 'waiting' && r.due ? uiText('adminMsg.transferAt', {date:esc(when(r.due))}) : ''}.</span>` : ''}
      ${r.ended ? `<span class="small">${r.state === 'done' ? uiText('adminMsg.moved') : r.state === 'expired' ? uiText('adminMsg.expired') : uiText('adminMsg.stop')} ${uiText('adminMsg.when', {time:esc(when(r.ended))})}${r.state === 'cancelled' && r.ended_by ? ' ' + uiText('adminMsg.by', {name:esc(r.ended_by)}) : ''}${HOW[r.ended_how ?? ''] && r.state === 'cancelled' && !r.ended_by ? ' ' + HOW[r.ended_how!] : ''}.</span>` : ''}
      ${code && r.state === 'code' ? `<div class="rcode"><span class="small">${uiText('uiIk.geefDezeCodePersoonlijkAan')} ${esc(r.member_name)} ${uiText('uiIk.nietViaEenKanaalWaar')}</span>
        <strong class="plate" data-code>${esc(code)}</strong></div>` : ''}
    </div>
    ${open ? `<div class="row">${r.can_approve ? `<button class="pri" data-rcok="${r.id}">${uiText('uiBeheer.goedkeuren')}</button>` : ''}
      ${r.can_code ? `<button data-rccode="${r.id}">${code ? uiText('uiIk.nieuweCode') : uiText('uiIk.codeTonenNieuw')}</button>` : ''}
      ${code ? `<button data-rccopy="${r.id}">${uiText('gigsub.copy')}</button>` : ''}
      ${r.can_cancel ? `<button data-rcstop="${r.id}">${uiText('learn.stop')}</button>` : ''}</div>` : ''}</div>`;
}

/** Band → Leden: open reclaims first, then what happened (lids only). */
export async function refreshReclaims() {
  const box = document.getElementById('reclaims');
  if (!box || !app.me || !may('beheer')) { if (box) box.hidden = true; return }
  const r = await api<Reclaim[]>('GET', '/api/reclaims', undefined, true);
  if (!r.ok || !box.isConnected) return;
  list = r.j;
  draw(box);
}

/** band.ts re-rendered Leden: put the last list back. */
export function redrawReclaims() { const box = document.getElementById('reclaims'); if (box && may('beheer') && !box.dataset.html) draw(box) }

function draw(box: HTMLElement) {
  box.hidden = !list.length;
  const open = list.filter(r => ['approving', 'code', 'waiting'].includes(r.state)), done = list.filter(r => !open.includes(r));
  const html = list.length ? `<h3>${icon('users')} ${uiText('uiIk.terugkoppelen')}</h3>
    <p class="small">${uiText('uiIk.voorEenLidDatAl')}</p>
    ${open.map(row).join('')}
    ${done.length ? `<details class="rclog"><summary class="small">${uiText('uiIk.eerder')}${done.length})</summary>${done.map(row).join('')}</details>` : ''}` : '';
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
}

/** The member menu: "Lid terugkoppelen…". */
export async function startReclaim(m: { id: number; name: string }) {
  const band = esc(app.me?.workspace.name ?? uiText('firstday.theBand'));
  const ok = await modal({ title: uiText('adminMsg.restore', {name:m.name}), icon: 'users', ok: uiText('copy.start'),
    note: `${uiText('adminMsg.lost', {name:`<b>${esc(m.name)}</b>`})}
      <br><br>${uiText('adminMsg.approval', {name:esc(m.name)})}
      <br><br>${uiText('uiIk.erGaatAlleenDePlek')} <b>${band}</b> ${uiText('uiIk.overNaamRollenGeschiedenisOpnames')}` });
  if (ok !== true) return;
  const r = await api<Reclaim>('POST', `/api/members/${m.id}/reclaim`);
  if (!r.ok) { toast(r.status === 409 ? `${uiText('copy.for')} ${m.name} ${uiText('uiIk.looptAlEenTerugkoppeling')}` : r.status === 429 ? uiText('uiIk.dezeWeekZijnErAl') : uiText('uiAgenda.startenLukteNiet'), 6000, 'shake'); return }
  if (r.j.code) codes.set(r.j.id, r.j.code);
  toast(r.j.code ? `${uiText('uiIk.codeKlaarVoor')} ${m.name}.` : uiText('uiIk.gestartEenTweedeLidMoet'), 6000, 'nod');
  await refreshReclaims();
  document.querySelector(`[data-reclaim="${r.j.id}"]`)?.scrollIntoView({ block: 'nearest' });
}

// ---------- "Vraag je plek terug": after a band moved your seat, each other band decides ----------

interface OtherSeat { band: number; name: string; member: string; reclaim?: Reclaim }
let seats: OtherSeat[] = [];
const SEAT_STATE: Record<string, string> = uiTable(() => ({ approving: uiText('uiIk.gevraagdWachtOpDeLeden'), waiting: uiText('uiIk.goedgekeurdNa72UurIs'), done: uiText('venue.back'), cancelled: uiText('adminMsg.stop'), expired: uiText('adminMsg.expired') }));

function seatsHtml() {
  if (!seats.length) return '';
  return `<section class="otherseats" aria-labelledby="otherSeatsH"><h3 id="otherSeatsH">${icon('users')} ${uiText('uiIk.jeAndereBands')}</h3>
    <p class="small">${uiText('uiIk.jeOudeAccountZatOok')}</p>
    ${seats.map(s => {
      const r = s.reclaim, open = r && ['approving', 'waiting'].includes(r.state);
      return `<div class="grant" data-seat="${s.band}"><div><b>${esc(s.name)}</b><span class="small">${uiText('uiIk.als2')} ${esc(s.member)}${r ? ' · ' + (SEAT_STATE[r.state] ?? r.state) + (r.state === 'waiting' && r.due ? ' (' + esc(when(r.due)) + ')' : '') : ''}</span></div>
        ${open ? '' : `<button class="sm pri" data-askseat="${s.band}">${uiText('uiIk.vraagJePlekTerug')}</button>`}</div>`;
    }).join('')}</section>`;
}

/** Band → Overzicht: the other bands of the account a reclaim moved your seat from. */
export async function refreshOtherSeats() {
  const box = document.getElementById('otherSeats');
  if (!box || !app.me) return;
  const r = await api<OtherSeat[]>('GET', '/api/reclaim/others', undefined, true);
  if (!r.ok) return;
  seats = r.j;
  redrawOtherSeats();
}
export function redrawOtherSeats() {
  const box = document.getElementById('otherSeats');
  if (!box) return;
  const html = seatsHtml();
  box.hidden = !html;
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
}

export function initReclaims() {
  document.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-askseat]');
    if (!b) return;
    const s = seats.find(x => x.band === +b.dataset.askseat!);
    if (!s) return;
    const ok = await modal({ title: uiText('adminMsg.request', {name:s.name}), icon: 'users', ok: uiText('firstsub.ask'),
      note: `${uiText('uiIk.deLedenVan')} <b>${esc(s.name)}</b> ${uiText('uiIk.krijgenJeVraagKeurenZe')} <b>${esc(s.member)}</b> in ${esc(s.name)} ${uiText('uiIk.weerVanJouJeOude')}` });
    if (ok !== true) return;
    b.disabled = true;
    const r = await api<Reclaim>('POST', `/api/reclaim/others/${s.band}/ask`);
    b.disabled = false;
    if (!r.ok) { toast(r.status === 409 ? (r.j?.no_lids ? uiText('adminMsg.nobody', {name:s.name}) : uiText('uiIk.datLooptAl')) : r.status === 429 ? uiText('uiIk.dieBandHeeftDezeWeek') : uiText('firstsub.askFailed'), 6000, 'shake'); return }
    toast(`${uiText('uiIk.gevraagdDeLedenVan')} ${s.name} ${uiText('uiIk.krijgenEenMelding')}`, 6000, 'nod');
    refreshOtherSeats();
  });
  onLive(e => { if (e.type === 'changed' && (e.topic === 'security' || e.topic === 'bands') && document.getElementById('otherSeats')?.isConnected) refreshOtherSeats() });
  onLive(e => { if (e.type === 'changed' && (e.topic === 'security' || e.topic === 'members') && document.getElementById('reclaims')?.isConnected) refreshReclaims() });
  document.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('#reclaims button');
    if (!b) return;
    const box = document.getElementById('reclaims')!;
    if (b.dataset.rccopy) { toast(await copy(codes.get(+b.dataset.rccopy) ?? '') ? uiText('adminMsg.copied') : uiText('uiBeheer.kopierenLukteNiet')); return }
    const id = +(b.dataset.rcok ?? b.dataset.rccode ?? b.dataset.rcstop ?? 0);
    if (!id) return;
    if (b.dataset.rcstop && !b.dataset.armed) {
      b.dataset.armed = '1'; b.textContent = uiText('adminMsg.stopSure');
      setTimeout(() => { if (b.dataset.armed) { delete b.dataset.armed; b.textContent = uiText('learn.stop') } }, 4000);
      return;
    }
    b.disabled = true;
    const path = b.dataset.rcok ? 'approve' : b.dataset.rccode ? 'code' : 'cancel';
    const r = await api<Reclaim>('POST', `/api/reclaims/${id}/${path}`);
    b.disabled = false;
    if (!r.ok) { toast(r.status === 409 ? uiText('uiIk.datIsAlGebeurd') : uiText('firstsub.failed'), 5000, 'shake'); refreshReclaims(); return }
    if (r.j?.code) codes.set(id, r.j.code);
    if (path === 'cancel') codes.delete(id);
    toast(path === 'cancel' ? uiText('adminMsg.stopDone') : r.j?.code ? uiText('uiIk.codeKlaar') : r.j?.state === 'waiting' ? uiText('uiIk.goedgekeurdOver72UurGaat') : uiText('uiIk.goedgekeurdWachtOpHetVolgende'), 4000, 'nod');
    delete box.dataset.html;
    refreshReclaims();
  });
}
