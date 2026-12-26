import { keepThrough } from './keepview.ts';
import { locale, localizeLabel, t as uiText, uiTable } from './i18n.ts';
import { pairRow } from './settingsui.ts';
import { t } from './i18n.ts';
import { revealRequest, may, actToast, nav } from './core.ts';
// Band access, pairing and revocable collection links.
// Band → Leden shows people asking to join and makes invites; Band →
// Band → Leden lists the active links; Ik → Instellingen → Apparaten pairs your own devices.
import { $, api, app, arm, copy, esc, formDialog, on, toast, onCtx, tier, TIER_NAME, TIER_HINT, tierLabel, type Tier, type TierLabel } from './core.ts';
import { pairCode, grouped } from './login.ts';
import { refusedText } from './badges.ts';
import { verb } from './touch.ts';
import { shareButton, shareLink } from './delen.ts';
import { inviteLine } from './delenpure.ts';
import { qrSvg } from './qr.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';

interface Request { id: number; device: boolean; name: string; check: string; expires: number; asked?: number; tier?: Tier }
/** A raise to invaller or lid waiting for a second lid (store/tiers.go). */
export interface Approval { id: number; member: number; name: string; from: Tier; tier: Tier; asked_by?: number; asker?: string; joining?: boolean; kind?: 'tier' | 'one_lid'; via?: string; note?: string; at: number; can_decide: boolean; mine: boolean;
  /** they would become tier as a coach, and are one now (DESIGN §10.2 "Coach") */ coach?: boolean; from_coach?: boolean }
let approvalList: Approval[] = [];
/** The band's "Een tweede lid keurt goed" as last loaded (band.ts sets it). */
let secondLid = false;
export const setSecondLid = (on: boolean) => { secondLid = on };
/** The open approvals as last loaded (Leden marks the members they are about). */
export const openApprovals = () => approvalList;
interface Link { ref: string; kind: 'device' | 'invite' | 'personal' | 'direct' | 'share' | 'scat' | 'set'; name: string; creator: string; created: number; expires: number; uses: number }
/** Someone a personal invite let in, while the lids may still refuse them (store/personal.go). */
interface Joined { member: number; name: string; for: string; tier: Tier; by?: string; at: number; until: number; /** took over a seat (V12): refusing gives it back */ seat?: boolean; /** came in through the founding group link (M20) */ group?: boolean }
const types = uiTable(() => ({ device: 'Apparaat', invite: uiText('uiShell.uitnodiging'), personal: uiText('personal.linkKind'), direct: uiText('uiShell.directeToegang'), share: uiText('learn.collection'), scat: uiText('uiShell.zonderTekst'), set: uiText('uiShell.setZonderTekst') }));
const time = (sec: number) => new Date(sec * 1000).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export let enterCode: string;
localizeLabel(() => { enterCode = `<form id="codeForm">
  <h3><label for="linkCode">${uiText('uiShell.codeOfLinkInvoeren')}</label></h3>
  <div class="row"><input id="linkCode" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="band/kroket-42-disco-87" required>
  <button class="pri">${uiText('set.open')}</button></div>
  <p class="small">${uiText('uiShell.vulDeBandnaamEnDe')}</p></form>` });

// Construct only local paths. Never navigate to an arbitrary pasted URL.
export function codePath(value: string) {
  let s = value.trim();
  if (/^https?:/i.test(s)) {
    try { s = new URL(s).pathname } catch { return '' }
  }
  if (/^\/(?:i\/(?:[a-z0-9-]+\/)?|d\/|s\/)[\w-]+\/?$/.test(s)) return s.replace(/\/$/, '');
  s = s.toLowerCase().replace(/\s*\/\s*/g, '/').replace(/[\s–—]+/g, '-');
  if (/^[a-z]+-\d\d-[a-z]+$/.test(s)) return '/d/' + s;
  const pc = pairCode(value);
  if (pc) return '/d/' + pc;
  if (/^[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+$/.test(s)) return '/s/' + s;
  if (/^[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+-\d\d$/.test(s)) return '/i/' + s; // a musician invite (no band)
  const band = /^([a-z0-9-]+)[/-]([a-z]+-\d\d-[a-z]+-\d\d)$/.exec(s);
  return band ? '/i/' + band[1] + '/' + band[2] : '';
}

let last = '';
let current = 0;
const open = () => $('vBand').classList.contains('active');
const mine = () => $('vIk').classList.contains('active');
let linkList: Link[] = [];

function changed(el: HTMLElement, html: string) {
  // Avoid replacing focused buttons on every refresh.
  if (el.dataset.rendered === html) return;
  el.dataset.rendered = html;
  el.innerHTML = html;
}

export async function refreshAccess() {
  const who = app.me;
  if (!who || who.tier === 'geen') return; // in no band: no requests or approvals
  const seq = ++current;
  const [r, ap] = await Promise.all([api<Request[]>('GET', '/api/requests'), api<Approval[]>('GET', '/api/approvals')]);
  if (seq !== current || app.me?.id !== who.id || !r.ok) return;
  if (ap.ok) approvalList = ap.j;
  const decide = approvalList.filter(a => a.can_decide).length;
  const badge = $('requestBadge');
  badge.hidden = !(r.j.length + decide);
  badge.textContent = String(r.j.length + decide);
  const ids = r.j.map(v => v.id).join(',');
  const dev = r.j.filter(q => q.device), join = r.j.filter(q => !q.device);
  if (ids && ids !== last) {
    if (dev.length && !join.length) {
      if (!document.getElementById('devRequests')?.offsetWidth)
        actToast(t('device.pending'), [{ label: pairRow.label(), run: () => nav('/ik/instellingen#' + pairRow.id) }], 6500, 'nod');
    } else if (!open()) toast(uiText('uiShell.nieuweAanvraagOpenBandLeden'), 6500, 'nod');
  }
  last = ids;
  const render = (box: HTMLElement | null, qs: Request[], title: string) => {
    if (!box) return;
    box.hidden = !qs.length;
    changed(box, qs.length ? `<h3>${title}</h3><p class="small">${uiText('uiShell.vergelijkHetNummerMetDe')}</p>` + qs.map(q =>
      `<div class="grant"><div><b>${q.device ? uiText('uiShell.jeEigenApparaatKoppelen') : esc(q.name) + (q.tier && q.tier !== 'lid' ? ` ${uiText('uiShell.wilErbijAls')} ${TIER_NAME[q.tier].toLowerCase()}` : ` ${uiText('uiShell.wilMeespelen')}`)}</b>
        <span class="small" data-asked>${q.expires ? uiText('kijk.term') + ' ' + time(q.expires) : (q.asked ? uiText('links.askedAt', { time: time(q.asked) }) + ' · ' : '') + uiText('uiShell.wachtTotIemandBeslist')}</span></div><strong class="plate">${esc(q.check)}</strong>
        <div class="row"><button class="pri" data-allow="${q.id}">${q.device ? uiText('invite.link') : uiText('links.admit')}</button>
        <button data-deny="${q.id}">${uiText('uiBeheer.weigeren')}</button></div></div>`).join('') : '');
  };
  if (mine()) render(document.getElementById('devRequests'), dev, uiText('account.approve'));
  if (!open()) return;
  render(document.getElementById('requests'), join, uiText('links.requests'));
  renderApprovals(document.getElementById('approvals'));
  if (who.tier === 'lid') {
    const pj = await api<Joined[]>('GET', '/api/personal-joins');
    if (seq !== current || app.me?.id !== who.id) return;
    if (pj.ok) { joinedList = pj.j; redrawJoined() }
  }
  revealRequest(document.getElementById('vBand')!, 'approval');
  const n = document.getElementById('bReqN');
  if (n) { n.hidden = !(join.length + decide); n.textContent = String(join.length + decide) }
  if (!may('beheer')) return; // links are band management
  const links = await api<Link[]>('GET', '/api/links');
  const list = document.getElementById('activeLinks');
  if (seq !== current || app.me?.id !== who.id || !list || !links.ok) return;
  const msg = document.getElementById('bMsg');
  if (msg?.dataset.ref && !links.j.some(l => l.ref === msg.dataset.ref)) {
    msg.hidden = true;
    msg.replaceChildren();
    delete msg.dataset.ref;
  }
  linkList = links.j;
  changed(list, links.j.map(l => `<div class="grant" data-link="${esc(l.ref)}">
    <div><b>${types[l.kind]}${l.name ? ' · ' + esc(l.name) : ''}</b>
    <span class="small">${esc(l.creator || uiText('landing.rAdmH'))} · ${time(l.created)} · ${esc(l.ref.slice(0, 4))}</span>
    <span class="small">${l.expires ? `${uiText('venue.until')} ` + time(l.expires) : uiText('uiBand.geenEinddatum')}${l.kind === 'invite' ? ' · ' + uiText('links.used', { n: l.uses }) : ''}</span></div>
    <button class="sm" data-revoke="${esc(l.ref)}">${uiText('firstchannel.withdraw')}</button></div>`).join('') || `<span class="small">${uiText('uiShell.geenActieveLinks')}</span>`);
}

/** Net binnen: who a personal invite let in, with Toch weigeren until the window closes (DESIGN §6.1).
 *  The list and the armed second tap live here, so a redraw of Leden (presence, a member change) keeps both. */
let joinedList: Joined[] = [];
let armedJoin = { member: 0, until: 0 };
export function redrawJoined() { renderJoined(document.getElementById('joined'), joinedList) }
function renderJoined(box: HTMLElement | null, qs: Joined[]) {
  if (!box) return;
  const armed = (id: number) => armedJoin.member === id && armedJoin.until > Date.now();
  box.hidden = !qs.length;
  changed(box, qs.length ? `<h3>${uiText('personal.joinedTitle')}</h3><p class="small">${uiText(qs.some(q => q.seat) ? 'seat.joinedHint' : qs.every(q => q.group) ? 'personal.joinedHintGroup' : 'personal.joinedHint')}</p>` + qs.map(q =>
    `<div class="grant" data-joined="${q.member}"${q.seat ? ' data-seat="1"' : ''}><div><b>${esc(uiText(q.seat ? 'seat.joinedAs' : 'personal.joinedAs', { name: q.name, tier: TIER_NAME[q.tier].toLowerCase() }))}</b>
      <span class="small">${esc(q.seat ? uiText(q.by ? 'seat.linkForBy' : 'seat.linkFor', { by: q.by ?? '' }) : q.group ? uiText('personal.viaGroup') : uiText(q.by ? 'personal.linkForBy' : 'personal.linkFor', { name: q.for, by: q.by ?? '' }))} · ${esc(time(q.at))}</span>
      <span class="small">${esc(uiText('personal.refuseUntil', { time: time(q.until) }))}</span></div>
      <div class="row"><button data-refuse="${q.member}" data-name="${esc(q.name)}"${armed(q.member) ? ' data-armed="1"' : ''}>${uiText(armed(q.member) ? 'personal.refuseSure' : 'personal.refuse')}</button></div></div>`).join('') : '');
}

/** Goedkeuren / Afwijzen of a tier (a new member waiting, or a raise). */
function renderApprovals(box: HTMLElement | null) {
  renderOneLid(document.getElementById('oneLidReq'));
  if (!box) return;
  const qs = approvalList.filter(q => q.kind !== 'one_lid');
  box.hidden = !qs.length;
  const page = qs.some(q => q.via === 'page'), raised = qs.some(q => q.via !== 'page');
  changed(box, qs.length ? `<h3>${uiText('wait.title')}</h3>
    ${raised ? `<p class="small">${uiText('uiShell.invallerOfLidWordenVraagt')}</p>` : ''}
    ${page ? `<p class="small">${uiText('uiShell.viaDeBandpaginaVroegenMensen')}</p>` : ''}` + qs.map(q =>
    `<div class="grant" data-approval="${q.id}"${q.via === 'page' ? ' data-page' : ''}><div><b>${esc(q.name)} ${q.via === 'page' ? uiText('uiShell.wilAanhangWorden') : q.joining ? `${uiText('uiShell.wilErbijAls')} ${esc(TIER_NAME[tierLabel(q.tier, q.coach)].toLowerCase())}` : uiText('links.fromTo', { from: esc(TIER_NAME[tierLabel(q.from, q.from_coach)].toLowerCase()), to: esc(TIER_NAME[tierLabel(q.tier, q.coach)].toLowerCase()) })}</b>
      ${q.via === 'page' && q.note ? `<span class="small fannote">“${esc(q.note)}”</span>` : ''}
      <span class="small">${q.via === 'page' ? `${uiText('uiShell.gevraagdViaDeBandpagina')} ` : q.asker ? `${uiText('uiShell.gevraagdDoor')} ` + (q.mine ? uiText('links.you') : esc(q.asker)) + ' · ' : ''}${esc(TIER_HINT[tierLabel(q.tier, q.coach)])}</span></div>
      <div class="row">${q.can_decide ? `<button class="pri" data-tapprove="${q.id}">${uiText('uiBeheer.goedkeuren')}</button><button data-treject="${q.id}">${uiText('uiBeheer.afwijzen')}</button>`
        : q.mine ? `<span class="small">${uiText('uiShell.wachtOpEenAnderLid')}</span><button data-treject="${q.id}">${uiText('firstchannel.withdraw')}</button>` : `<span class="small">${uiText('uiShell.wachtOpEenAnderLid')}</span>`}</div></div>`).join('') : '');
}

/** A lid asked to switch "Een tweede lid keurt goed" off (Bandinstellingen). */
function renderOneLid(box: HTMLElement | null) {
  if (!box) return;
  const q = approvalList.find(a => a.kind === 'one_lid');
  const pending = approvalList.filter(a => a.kind !== 'one_lid');
  box.hidden = !q;
  changed(box, q ? `<div class="grant" data-approval="${q.id}"><div><b>${q.mine ? uiText('uiShell.jeVroeg') : uiText('links.asks', { name: esc(q.name) })} ${uiText('uiShell.omTerugTeGaanNaar')}</b>
      <span class="small">${q.mine ? uiText('uiShell.eenAnderLidMoetDat') : uiText('uiShell.keurJeHetGoedDan')}</span>
      ${pending.length ? `<div class="small" data-pending-tiers>${uiText('uiShell.naGoedkeuringOokMeteenActief')}<ul>${pending.map(a =>
        `<li>${esc(a.name)} · ${a.joining ? `${uiText('uiShell.nieuwAls')} ${esc(TIER_NAME[tierLabel(a.tier, a.coach)].toLowerCase())}` : uiText('links.fromTo', { from: esc(TIER_NAME[tierLabel(a.from, a.from_coach)].toLowerCase()), to: esc(TIER_NAME[tierLabel(a.tier, a.coach)].toLowerCase()) })}</li>`).join('')}</ul></div>` : ''}</div>
      <div class="row">${q.can_decide ? `<button class="pri" data-tapprove="${q.id}">${uiText('uiBeheer.goedkeuren')}</button><button data-treject="${q.id}">${uiText('uiBeheer.afwijzen')}</button>`
        : q.mine ? `<button data-treject="${q.id}">${uiText('firstchannel.withdraw')}</button>` : `<span class="small">${uiText('uiShell.wachtOpEenAnderLid')}</span>`}</div></div>` : '');
}

/** The tier picked for a new invite (Band → Leden). */
const inviteTier = () => (document.querySelector<HTMLInputElement>('input[name="invTier"]:checked')?.value ?? 'lid') as TierLabel;

async function makeLink(button: HTMLButtonElement, device: boolean) {
  const me = app.me;
  button.disabled = true;
  const t = inviteTier();
  // An invaller invite may carry an end date (Band → Leden, store/invallerend.go).
  const end = t === 'invaller' || t === 'coach' ? { until: (document.getElementById('invUntilDate') as HTMLInputElement | null)?.value ?? '',
    after: document.querySelector<HTMLInputElement>('input[name="invAfter"]:checked')?.value ?? 'aanhang' } : {};
  // A name makes the link personal: single use, in at once (DESIGN §6.1).
  const forField = document.getElementById('invFor') as HTMLInputElement | null;
  const forName = device ? '' : forField?.value.trim() ?? '';
  const r = await api('POST', device ? '/api/devices' : '/api/invites', device ? undefined : { tier: t, ...end, ...(forName ? { for: forName } : {}) });
  button.disabled = false;
  if (!me || me.id !== app.me?.id || !button.isConnected) return;
  if (!r.ok) {
    const why = refusedText(r.j);
    if (r.j?.date && !device) { toast(uiText('uiShell.kiesAlsLaatsteDagVandaag'), 6000, 'shake'); document.getElementById('invUntilDate')?.focus(); return }
    if (why && !device) { const h = $('bMsg'); h.hidden = false; h.innerHTML = `<span class="small" id="bRefused">${why}</span>`; delete h.dataset.ref }
    toast(why ?? uiText('firstday.noLink'), 8000, 'shake');
    return;
  }
  const url = location.origin + r.j.path;
  const holder = $(device ? 'devMsg' : 'bMsg');
  const copied = await copy(url);
  ++current;
  holder.hidden = false;
  holder.innerHTML = (device ? `<div class="pairCode" id="devCode">${esc(grouped(r.j.token))}</div>
    <span class="small">${uiText('uiShell.typDezeCodeOpJe')} <b>${uiText('invite.signIn')}</b> ${uiText('uiShell.staatOpElkePaginaZolang')}</span>` : `<strong class="plate">${esc(r.j.token)}</strong>
    <span class="small">${r.j.for ? `${esc(uiText('personal.madeFor', { name: r.j.for }))} ` : ''}${uiText('uiShell.uitnodigingAls')} <b>${esc(TIER_NAME[t].toLowerCase())}</b>${r.j.until ? ` ${uiText('uiShell.totEnMetDaarna', { day: `<b>${esc(new Date(r.j.until + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }))}</b>`, after: uiText(r.j.after === 'oud-lid' ? 'ov.afterOud' : 'ov.afterAanhang') })}` : ''}${r.j.for
      ? esc(uiText(t === 'aanhang' || !secondLid ? 'personal.madeHint' : 'personal.madeHintFourEyes', { name: r.j.for, until: time(r.j.expires) }))
      : r.j.founding_until ? esc(uiText('founding.madeHint', { date: new Date(r.j.founding_until * 1000).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }) }))
      : uiText('uiShell.n14DagenGeldigEenLid') + (t === 'aanhang' || !secondLid ? '' : uiText('uiShell.daarnaKeurtEenTweedeLid')) + '.'}</span>${r.j.held ? `<span class="small" id="bHeld"><b>${uiText('uiShell.dezeLinkWachtEerstOp')}</b> ${uiText('uiShell.nieuweUitnodigingenVanJullieBand')}</span>` : ''}`) + `
    <a class="small" href="${esc(r.j.path)}">${esc(url)}</a>
    <div class="row">${device ? '' : `${shareButton('data-share-invite', 'sm pri')}<button type="button" class="sm" data-invite-qr>${icon('camera')} ${esc(uiText('prik.qrShow'))}</button>`}<button class="sm" data-copy-link>${copied ? uiText('live.camCopied') : uiText('context.copyLink')}</button>
    <span class="small">${uiText('uiShell.kenmerk')} ${esc(r.j.ref.slice(0, 4))}</span></div>`;
  holder.querySelector<HTMLButtonElement>('[data-copy-link]')!.onclick = async () => {
    toast(await copy(url) ? uiText('context.copied') : uiText('copy.linkAbove'));
  };
  // A2 FT-3: the invite leaves as a date does, by the share sheet with a ready line, or as a QR in the room.
  if (!device) {
    const band = me.workspace?.name ?? '', forName = r.j.for ?? '';
    holder.querySelector<HTMLButtonElement>('[data-share-invite]')!.onclick = () => void shareLink(inviteLine(band, forName), url, uiText('delen.inviteQrTitle', { band }));
    holder.querySelector<HTMLButtonElement>('[data-invite-qr]')!.onclick = () => inviteQr(band, url);
  }
  holder.dataset.ref = r.j.ref;
  if (forField && r.j.for) forField.value = ''; // one person per personal link
  holder.scrollIntoView({block:'nearest'});
  refreshAccess();
}

/** The invite as a QR for the rehearsal room (A2 FT-3), drawn here (qr.ts, rule 5: no service). */
function inviteQr(band: string, url: string) {
  let svg = '';
  try { svg = qrSvg(url, 440) } catch { return }
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg invqrdlg';
  d.setAttribute('aria-labelledby', 'invQrTitle');
  d.innerHTML = `<form method="dialog"><h2 id="invQrTitle">${esc(t('delen.inviteQrTitle', { band }))}</h2>
    <div class="invqr" role="img" aria-label="${esc(t('delen.inviteQrLabel', { band }))}">${svg}</div><p class="small">${esc(t('delen.inviteQrScan'))}</p>
    <div class="dlga"><button class="pri" value="ok" data-close>${esc(t('delen.done'))}</button></div></form>`;
  document.body.append(d);
  let done = false;
  const end = () => { if (done) return; done = true; if (d.open) d.close(); d.remove() };
  d.querySelector('form')!.onsubmit = e => { e.preventDefault(); end() };
  d.onclose = end;
  show({ onDismiss: end });
  d.querySelector<HTMLElement>('[data-close]')?.focus();
}

function revoke(b: HTMLElement, ref: string) {
  arm(b, uiText('uiBeheer.echtIntrekken'), async () => {
    const r = await api('DELETE', '/api/links/' + ref);
    const msg = document.getElementById('bMsg');
    if (msg && msg.dataset.ref === ref) { msg.hidden = true; msg.replaceChildren() }
    toast(r.ok ? uiText('uiShell.linkIngetrokken') : uiText('uiBeheer.intrekkenLukteNiet'));
    refreshAccess();
  });
}

let refreshMembers: () => void = () => {};
export function initAccess(onMembers: () => void) {
  refreshMembers = onMembers;
  const root = $('bBand');
  // Right click (long press) on a link: copy its reference, or revoke it.
  onCtx(root, t => {
    const g = t.closest<HTMLElement>('[data-link]'), l = g && linkList.find(x => x.ref === g.dataset.link);
    if (!g || !l) return null;
    const btn = g.querySelector<HTMLElement>('[data-revoke]')!;
    return [{ label: `${types[l.kind]}${l.name ? ' · ' + l.name : ''}` }, '-',
      { label: uiText('uiShell.kenmerkKopieren'), icon: 'copy', hint: uiText('uiShell.deLinkZelfIsAlleen'), run: async () => toast(await copy(l.ref.slice(0, 4)) ? uiText('uiShell.kenmerkGekopieerd') : uiText('uiBeheer.kopierenLukteNiet')) },
      { label: uiText('firstchannel.withdraw'), icon: 'x', danger: true, hint: `${verb('click')} ${uiText('uiShell.daarnaNogEenKeerOp')}`, run: () => { revoke(btn, l.ref); btn.focus() } }];
  });
  root.addEventListener('submit', e => {
    if ((e.target as HTMLElement).id !== 'codeForm') return;
    e.preventDefault();
    const path = codePath($<HTMLInputElement>('linkCode').value);
    if (path) location.assign(path);
    else toast(uiText('uiShell.controleerDeCodeGebruikBij'), 6000, 'shake');
  });
  const click = async (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const { allow, deny, revoke: ref, b: action, tapprove, treject, refuse } = b.dataset;
    if (refuse) { // two taps, like every removal: Toch weigeren, then Echt weigeren? within 4 s
      const id = +refuse, name = b.dataset.name ?? '';
      if (!(armedJoin.member === id && armedJoin.until > Date.now())) {
        armedJoin = { member: id, until: Date.now() + 4000 };
        redrawJoined();
        document.querySelector<HTMLButtonElement>(`#joined [data-refuse="${id}"]`)?.focus();
        setTimeout(() => { if (armedJoin.member === id && armedJoin.until <= Date.now()) { armedJoin = { member: 0, until: 0 }; redrawJoined() } }, 4100);
        return;
      }
      armedJoin = { member: 0, until: 0 };
      b.disabled = true;
      const seat = joinedList.find(j => j.member === id)?.seat;
      const r = await api('POST', `/api/personal-joins/${id}/refuse`);
      if (r.ok) joinedList = joinedList.filter(j => j.member !== id);
      redrawJoined();
      toast(r.ok ? uiText(seat ? 'seat.refused' : 'personal.refused', { name }) : uiText('personal.refuseClosed'), 6000, r.ok ? 'nod' : 'shake');
      refreshAccess(); refreshMembers();
      return;
    }
    if (action === 'inv' || action === 'dev') return makeLink(b, action === 'dev');
    if (tapprove || treject) {
      const q = approvalList.find(a => a.id === +(tapprove || treject)!);
      const go = async () => {
        b.disabled = true;
        const r = await api('POST', '/api/approvals/' + (tapprove || treject), { approve: !!tapprove });
        b.disabled = false;
        toast(!r.ok ? uiText('uiShell.datLukteNietMisschienBesliste') : q?.kind === 'one_lid' ? (tapprove ? uiText('uiShell.goedgekeurdWieUitnodigtBeslistWeer') : q.mine ? uiText('request.withdrawn') : uiText('uiShell.afgewezenEenTweedeLidBlijft'))
          : tapprove ? `${q?.name ?? uiText('uiShell.hetLid')} ${uiText('uiBand.isNu')} ${TIER_NAME[q?.tier ?? 'lid'].toLowerCase()}.`
          : q?.mine ? uiText('request.withdrawn') : q?.joining ? `${q.name} ${uiText('uiShell.isNietToegelaten')}` : 'Afgewezen.', 5000, r.ok && tapprove ? 'nod' : undefined);
        refreshAccess(); refreshMembers();
      };
      if (treject && q?.joining && !q.mine) arm(b, uiText('uiBand.echtAfwijzen'), go); else go();
      return;
    }
    if (allow || deny) {
      b.disabled = true;
      const r = await api('POST', '/api/requests/' + (allow || deny), { approve: !!allow });
      b.disabled = false;
      toast(r.ok ? (allow ? uiText('uiShell.goedgekeurdDeAanvragerKanNu') : uiText('uiShell.aanvraagGeweigerd')) : uiText('uiShell.controleerOfDeAanvraagNog'));
      refreshAccess();
    }
    if (ref) revoke(b, ref);
  };
  root.addEventListener('click', click);
  // Enter in "Voor wie?" makes the link, like the button next to it.
  root.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target as HTMLElement).id === 'invFor') { e.preventDefault(); root.querySelector<HTMLButtonElement>('[data-b=inv]')?.click() }
  });
  $('ikSettings').addEventListener('click', click); // Instellingen → Apparaten: approving your own device
  on('me', () => {
    ++current;
    last = '';
    $('requestBadge').hidden = true;
    if (app.me) refreshAccess();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAccess() });
  // A bandmate decided a request or withdrew a link (links.go requestsChanged): the lists follow now, not at the next poll.
  onLive(e => { if (e.type === 'changed' && e.topic === 'requests') refreshAccess() });
  setInterval(() => {
    if (document.hidden || !app.me) return;
    keepThrough();
    refreshAccess();
    if (open()) refreshMembers();
  }, 5000);
}
