import { pairRow } from './settingsui.ts';
import { t } from './i18n.ts';
import { revealRequest, may, actToast, nav } from './core.ts';
// Band access, pairing and revocable collection links.
// Band → Leden shows people asking to join and makes invites; Band →
// Band → Leden lists the active links; Ik → Instellingen → Apparaten pairs your own devices.
import { $, api, app, arm, copy, esc, on, toast, onCtx, tier, TIER_NAME, TIER_HINT, type Tier } from './core.ts';
import { pairCode, grouped } from './login.ts';
import { refusedText } from './badges.ts';
import { verb } from './touch.ts';

interface Request { id: number; device: boolean; name: string; check: string; expires: number; asked?: number; tier?: Tier }
/** A raise to invaller or lid waiting for a second lid (store/tiers.go). */
export interface Approval { id: number; member: number; name: string; from: Tier; tier: Tier; asked_by?: number; asker?: string; joining?: boolean; kind?: 'tier' | 'one_lid'; via?: string; note?: string; at: number; can_decide: boolean; mine: boolean }
let approvalList: Approval[] = [];
/** The band's "Een tweede lid keurt goed" as last loaded (band.ts sets it). */
let secondLid = false;
export const setSecondLid = (on: boolean) => { secondLid = on };
/** The open approvals as last loaded (Leden marks the members they are about). */
export const openApprovals = () => approvalList;
interface Link { ref: string; kind: 'device' | 'invite' | 'direct' | 'share' | 'scat'; name: string; creator: string; created: number; expires: number; uses: number }
const types = { device: 'Apparaat', invite: 'Uitnodiging', direct: 'Directe toegang', share: 'Collectie', scat: 'Zonder tekst' };
const time = (sec: number) => new Date(sec * 1000).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const enterCode = `<form id="codeForm">
  <h3><label for="linkCode">Code of link invoeren</label></h3>
  <div class="row"><input id="linkCode" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="band/kroket-42-disco-87" required>
  <button class="pri">Openen</button></div>
  <p class="small">Vul de bandnaam en de code in, of alleen de apparaatcode of deelcode. Spaties mogen ook.</p></form>`;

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
    } else if (!open()) toast('Nieuwe aanvraag. Open Band → Leden om de code te controleren.', 6500, 'nod');
  }
  last = ids;
  const render = (box: HTMLElement | null, qs: Request[], title: string) => {
    if (!box) return;
    box.hidden = !qs.length;
    changed(box, qs.length ? `<h3>${title}</h3><p class="small">Vergelijk het nummer met de aanvrager. Alleen bij hetzelfde nummer geef je toegang.</p>` + qs.map(q =>
      `<div class="grant"><div><b>${q.device ? 'Je eigen apparaat koppelen' : esc(q.name) + (q.tier && q.tier !== 'lid' ? ` wil erbij als ${TIER_NAME[q.tier].toLowerCase()}` : ' wil meespelen')}</b>
        <span class="small" data-asked>${q.expires ? 'Geldig tot ' + time(q.expires) : (q.asked ? 'Gevraagd ' + time(q.asked) + ' · ' : '') + 'wacht tot iemand beslist'}</span></div><strong class="plate">${esc(q.check)}</strong>
        <div class="row"><button class="pri" data-allow="${q.id}">${q.device ? 'Koppelen' : 'Toelaten'}</button>
        <button data-deny="${q.id}">Weigeren</button></div></div>`).join('') : '');
  };
  if (mine()) render(document.getElementById('devRequests'), dev, 'Apparaat koppelen');
  if (!open()) return;
  render(document.getElementById('requests'), join, 'Aanvragen');
  renderApprovals(document.getElementById('approvals'));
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
    <span class="small">${esc(l.creator || 'Beheerder')} · ${time(l.created)} · ${esc(l.ref.slice(0, 4))}</span>
    <span class="small">${l.expires ? 'Tot ' + time(l.expires) : 'Geen einddatum'}${l.kind === 'invite' ? ' · ' + l.uses + '× gebruikt' : ''}</span></div>
    <button class="sm" data-revoke="${esc(l.ref)}">Intrekken</button></div>`).join('') || '<span class="small">Geen actieve links.</span>');
}

/** Goedkeuren / Afwijzen of a tier (a new member waiting, or a raise). */
function renderApprovals(box: HTMLElement | null) {
  renderOneLid(document.getElementById('oneLidReq'));
  if (!box) return;
  const qs = approvalList.filter(q => q.kind !== 'one_lid');
  box.hidden = !qs.length;
  const page = qs.some(q => q.via === 'page'), raised = qs.some(q => q.via !== 'page');
  changed(box, qs.length ? `<h3>Wacht op goedkeuring</h3>
    ${raised ? '<p class="small">Invaller of lid worden vraagt het akkoord van een tweede lid: niet degene die het vroeg.</p>' : ''}
    ${page ? '<p class="small">Via de bandpagina vroegen mensen om aanhang te worden. Eén lid keurt goed of wijst af; ze zien dan optredens, het kanaal Aanhang en opnames voor aanhang, nooit teksten.</p>' : ''}` + qs.map(q =>
    `<div class="grant" data-approval="${q.id}"${q.via === 'page' ? ' data-page' : ''}><div><b>${esc(q.name)} ${q.via === 'page' ? 'wil aanhang worden' : `${q.joining ? 'wil erbij als' : 'van ' + esc(TIER_NAME[q.from].toLowerCase()) + ' naar'} ${esc(TIER_NAME[q.tier].toLowerCase())}`}</b>
      ${q.via === 'page' && q.note ? `<span class="small fannote">“${esc(q.note)}”</span>` : ''}
      <span class="small">${q.via === 'page' ? 'Gevraagd via de bandpagina · ' : q.asker ? 'Gevraagd door ' + (q.mine ? 'jou' : esc(q.asker)) + ' · ' : ''}${esc(TIER_HINT[q.tier])}</span></div>
      <div class="row">${q.can_decide ? `<button class="pri" data-tapprove="${q.id}">Goedkeuren</button><button data-treject="${q.id}">Afwijzen</button>`
        : q.mine ? `<span class="small">Wacht op een ander lid.</span><button data-treject="${q.id}">Intrekken</button>` : '<span class="small">Wacht op een ander lid.</span>'}</div></div>`).join('') : '');
}

/** A lid asked to switch "Een tweede lid keurt goed" off (Bandinstellingen). */
function renderOneLid(box: HTMLElement | null) {
  if (!box) return;
  const q = approvalList.find(a => a.kind === 'one_lid');
  const pending = approvalList.filter(a => a.kind !== 'one_lid');
  box.hidden = !q;
  changed(box, q ? `<div class="grant" data-approval="${q.id}"><div><b>${q.mine ? 'Je vroeg' : esc(q.name) + ' vraagt'} om terug te gaan naar: wie uitnodigt, beslist</b>
      <span class="small">${q.mine ? 'Een ander lid moet dat goedkeuren. Tot dan keurt een tweede lid nieuwe leden en invallers goed.' : 'Keur je het goed, dan is één lid weer genoeg; wat nu op goedkeuring wacht, gaat dan door.'}</span>
      ${pending.length ? `<div class="small" data-pending-tiers>Na goedkeuring ook meteen actief<ul>${pending.map(a =>
        `<li>${esc(a.name)} · ${a.joining ? 'nieuw als' : 'van ' + esc(TIER_NAME[a.from].toLowerCase()) + ' naar'} ${esc(TIER_NAME[a.tier].toLowerCase())}</li>`).join('')}</ul></div>` : ''}</div>
      <div class="row">${q.can_decide ? `<button class="pri" data-tapprove="${q.id}">Goedkeuren</button><button data-treject="${q.id}">Afwijzen</button>`
        : q.mine ? `<button data-treject="${q.id}">Intrekken</button>` : '<span class="small">Wacht op een ander lid.</span>'}</div></div>` : '');
}

/** The tier picked for a new invite (Band → Leden). */
const inviteTier = () => (document.querySelector<HTMLInputElement>('input[name="invTier"]:checked')?.value ?? 'lid') as Tier;

async function makeLink(button: HTMLButtonElement, device: boolean) {
  const me = app.me;
  button.disabled = true;
  const t = inviteTier();
  // An invaller invite may carry an end date (Band → Leden, store/invallerend.go).
  const end = t === 'invaller' ? { until: (document.getElementById('invUntilDate') as HTMLInputElement | null)?.value ?? '',
    after: document.querySelector<HTMLInputElement>('input[name="invAfter"]:checked')?.value ?? 'aanhang' } : {};
  const r = await api('POST', device ? '/api/devices' : '/api/invites', device ? undefined : { tier: t, ...end });
  button.disabled = false;
  if (!me || me.id !== app.me?.id || !button.isConnected) return;
  if (!r.ok) {
    const why = refusedText(r.j);
    if (r.j?.date && !device) { toast('Kies als laatste dag vandaag of later.', 6000, 'shake'); document.getElementById('invUntilDate')?.focus(); return }
    if (why && !device) { const h = $('bMsg'); h.hidden = false; h.innerHTML = `<span class="small" id="bRefused">${why}</span>`; delete h.dataset.ref }
    toast(why ?? 'Link maken lukte niet.', 8000, 'shake');
    return;
  }
  const url = location.origin + r.j.path;
  const holder = $(device ? 'devMsg' : 'bMsg');
  const copied = await copy(url);
  ++current;
  holder.hidden = false;
  holder.innerHTML = (device ? `<div class="pairCode" id="devCode">${esc(grouped(r.j.token))}</div>
    <span class="small">Typ deze code op je andere apparaat in het vak <b>Inloggen</b> (staat op elke pagina zolang je niet bent ingelogd). Eén keer geldig, 5 minuten. Je komt daar binnen in al je bands.</span>` : `<strong class="plate">${esc(r.j.token)}</strong>
    <span class="small">Uitnodiging als <b>${esc(TIER_NAME[t].toLowerCase())}</b>${r.j.until ? ` tot en met <b>${esc(new Date(r.j.until + 'T12:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }))}</b>, daarna ${r.j.after === 'oud-lid' ? 'oud-lid' : 'aanhang'}` : ''}. 14 dagen geldig. Een lid laat elke aanvraag toe door het nummer te vergelijken${t === 'aanhang' || !secondLid ? '' : '; daarna keurt een tweede lid het goed (in een band met één lid ben jij dat)'}.</span>${r.j.held ? '<span class="small" id="bHeld"><b>Deze link wacht eerst op beheer.</b> Nieuwe uitnodigingen van jullie band gaan voorlopig langs de beheerders van deze server; de link werkt zodra die hem goedkeuren.</span>' : ''}`) + `
    <a class="small" href="${esc(r.j.path)}">${esc(url)}</a>
    <div class="row"><button class="sm" data-copy-link>${copied ? 'Link gekopieerd' : 'Link kopiëren'}</button>
    <span class="small">Kenmerk ${esc(r.j.ref.slice(0, 4))}</span></div>`;
  holder.querySelector('button')!.onclick = async () => {
    toast(await copy(url) ? 'Link gekopieerd.' : 'Kopieer de link hierboven.');
  };
  holder.dataset.ref = r.j.ref;
  holder.scrollIntoView({block:'nearest'});
  refreshAccess();
}

function revoke(b: HTMLElement, ref: string) {
  arm(b, 'Echt intrekken?', async () => {
    const r = await api('DELETE', '/api/links/' + ref);
    const msg = document.getElementById('bMsg');
    if (msg && msg.dataset.ref === ref) { msg.hidden = true; msg.replaceChildren() }
    toast(r.ok ? 'Link ingetrokken.' : 'Intrekken lukte niet.');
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
      { label: 'Kenmerk kopiëren', icon: 'copy', hint: 'De link zelf is alleen te zien bij het maken', run: async () => toast(await copy(l.ref.slice(0, 4)) ? 'Kenmerk gekopieerd.' : 'Kopiëren lukte niet.') },
      { label: 'Intrekken', icon: 'x', danger: true, hint: `${verb('click')} daarna nog een keer op Intrekken`, run: () => { revoke(btn, l.ref); btn.focus() } }];
  });
  root.addEventListener('submit', e => {
    if ((e.target as HTMLElement).id !== 'codeForm') return;
    e.preventDefault();
    const path = codePath($<HTMLInputElement>('linkCode').value);
    if (path) location.assign(path);
    else toast('Controleer de code. Gebruik bij een uitnodiging ook de bandnaam.', 6000, 'shake');
  });
  const click = async (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const { allow, deny, revoke: ref, b: action, tapprove, treject } = b.dataset;
    if (action === 'inv' || action === 'dev') return makeLink(b, action === 'dev');
    if (tapprove || treject) {
      const q = approvalList.find(a => a.id === +(tapprove || treject)!);
      const go = async () => {
        b.disabled = true;
        const r = await api('POST', '/api/approvals/' + (tapprove || treject), { approve: !!tapprove });
        b.disabled = false;
        toast(!r.ok ? 'Dat lukte niet; misschien besliste een ander lid al.' : q?.kind === 'one_lid' ? (tapprove ? 'Goedgekeurd: wie uitnodigt, beslist weer.' : q.mine ? 'Ingetrokken.' : 'Afgewezen: een tweede lid blijft goedkeuren.')
          : tapprove ? `${q?.name ?? 'Het lid'} is nu ${TIER_NAME[q?.tier ?? 'lid'].toLowerCase()}.`
          : q?.mine ? 'Ingetrokken.' : q?.joining ? `${q.name} is niet toegelaten.` : 'Afgewezen.', 5000, r.ok && tapprove ? 'nod' : undefined);
        refreshAccess(); refreshMembers();
      };
      if (treject && q?.joining && !q.mine) arm(b, 'Echt afwijzen?', go); else go();
      return;
    }
    if (allow || deny) {
      b.disabled = true;
      const r = await api('POST', '/api/requests/' + (allow || deny), { approve: !!allow });
      b.disabled = false;
      toast(r.ok ? (allow ? 'Goedgekeurd. De aanvrager kan nu inloggen.' : 'Aanvraag geweigerd.') : 'Controleer of de aanvraag nog actief is.');
      refreshAccess();
    }
    if (ref) revoke(b, ref);
  };
  root.addEventListener('click', click);
  $('ikSettings').addEventListener('click', click); // Instellingen → Apparaten: approving your own device
  on('me', () => {
    ++current;
    last = '';
    $('requestBadge').hidden = true;
    if (app.me) refreshAccess();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAccess() });
  setInterval(() => {
    if (document.hidden || !app.me) return;
    refreshAccess();
    if (open()) refreshMembers();
  }, 5000);
}
