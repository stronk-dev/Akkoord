// Lid terugkoppelen in Band → Leden (DESIGN §6.3): a lid starts it from a
// member's menu, a second lid approves (or the only other lid alone), a lid
// hands the person the code; then the 72-hour wait and the audit trail.
import { api, app, esc, modal, toast, copy, tier } from './core.ts';
import { icon } from './icons.ts';
import { when, type Reclaim } from './security.ts';
import { onLive } from './live.ts';

const codes = new Map<number, string>(); // codes shown in this tab (never stored)
let list: Reclaim[] = [];

const STATE: Record<string, string> = {
  approving: 'Wacht op een tweede lid', code: 'Code klaar: nog niet gebruikt', waiting: 'Code gebruikt: 72 uur wachten',
  done: 'Overgezet', cancelled: 'Gestopt', expired: 'Verlopen',
};
const HOW: Record<string, string> = { old_account: 'door het oude account', other_band: 'door een lid van een andere band', band_lid: '', expired: '', moved: '' };

function row(r: Reclaim) {
  const open = r.state === 'approving' || r.state === 'code' || r.state === 'waiting';
  const oks = (r.approvals ?? []).map(a => `${esc(a.name)} (${esc(when(a.at))})`).join(', ');
  const code = codes.get(r.id);
  return `<div class="grant reclaim" data-reclaim="${r.id}" data-state="${r.state}"><div>
      <b>${esc(r.member_name)} · ${STATE[r.state] ?? r.state}</b>
      <span class="small">${r.asked ? `Gevraagd door ${esc(r.member_name)} zelf, vanaf het account waar een andere band de plek al naartoe zette` : `Gestart door ${esc(r.started_by ?? '?')}`} op ${esc(when(r.created))}. Akkoord: ${oks || 'nog niemand'}${r.need ? ` (${(r.approvals ?? []).length} van ${r.need})` : ''}.${r.asked && r.state === 'approving' ? ' Na jullie akkoord wacht het 72 uur; er is geen code nodig.' : ''}</span>
      ${r.state === 'code' && r.code_until ? `<span class="small">De code werkt tot ${esc(when(r.code_until))}.</span>` : ''}
      ${r.redeemed ? `<span class="small">Code gebruikt op ${esc(when(r.redeemed))}${r.state === 'waiting' && r.due ? `; overzetten op ${esc(when(r.due))}` : ''}.</span>` : ''}
      ${r.ended ? `<span class="small">${r.state === 'done' ? 'Overgezet' : r.state === 'expired' ? 'Verlopen' : 'Gestopt'} op ${esc(when(r.ended))}${r.state === 'cancelled' && r.ended_by ? ' door ' + esc(r.ended_by) : ''}${HOW[r.ended_how ?? ''] && r.state === 'cancelled' && !r.ended_by ? ' ' + HOW[r.ended_how!] : ''}.</span>` : ''}
      ${code && r.state === 'code' ? `<div class="rcode"><span class="small">Geef deze code persoonlijk aan ${esc(r.member_name)} (niet via een kanaal waar een ander meeleest). Typ hem in op het nieuwe apparaat, in het vak Inloggen:</span>
        <strong class="plate" data-code>${esc(code)}</strong></div>` : ''}
    </div>
    ${open ? `<div class="row">${r.can_approve ? `<button class="pri" data-rcok="${r.id}">Goedkeuren</button>` : ''}
      ${r.can_code ? `<button data-rccode="${r.id}">${code ? 'Nieuwe code' : 'Code tonen (nieuw)'}</button>` : ''}
      ${code ? `<button data-rccopy="${r.id}">Kopiëren</button>` : ''}
      ${r.can_cancel ? `<button data-rcstop="${r.id}">Stoppen</button>` : ''}</div>` : ''}</div>`;
}

/** Band → Leden: open reclaims first, then what happened (lids only). */
export async function refreshReclaims() {
  const box = document.getElementById('reclaims');
  if (!box || !app.me || tier() !== 'lid') { if (box) box.hidden = true; return }
  const r = await api<Reclaim[]>('GET', '/api/reclaims', undefined, true);
  if (!r.ok || !box.isConnected) return;
  list = r.j;
  draw(box);
}

/** band.ts re-rendered Leden: put the last list back. */
export function redrawReclaims() { const box = document.getElementById('reclaims'); if (box && tier() === 'lid' && !box.dataset.html) draw(box) }

function draw(box: HTMLElement) {
  box.hidden = !list.length;
  const open = list.filter(r => ['approving', 'code', 'waiting'].includes(r.state)), done = list.filter(r => !open.includes(r));
  const html = list.length ? `<h3>${icon('users')} Terugkoppelen</h3>
    <p class="small">Voor een lid dat al zijn manieren om in te loggen kwijt is. Na het gebruik van de code duurt het 72 uur; het oude account en de andere bands van die persoon kunnen het stoppen. Alleen de plek in deze band gaat over.</p>
    ${open.map(row).join('')}
    ${done.length ? `<details class="rclog"><summary class="small">Eerder (${done.length})</summary>${done.map(row).join('')}</details>` : ''}` : '';
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
}

/** The member menu: "Lid terugkoppelen…". */
export async function startReclaim(m: { id: number; name: string }) {
  const band = esc(app.me?.workspace.name ?? 'de band');
  const ok = await modal({ title: `${m.name} terugkoppelen?`, icon: 'users', ok: 'Starten',
    note: `Alleen doen als <b>${esc(m.name)}</b> echt alle manieren om in te loggen kwijt is (apparaten, passkey, wachtwoord en herstelcode) en het je zelf heeft gevraagd.
      <br><br>Een tweede lid moet akkoord geven (in een band met één ander lid beslis je alleen). Daarna geef je ${esc(m.name)} een code. Na het gebruik van de code wacht het 72 uur; het oude account krijgt een melding en kan het stoppen.
      <br><br>Er gaat alleen de plek in <b>${band}</b> over: naam, rollen, geschiedenis, opnames en beschikbaarheid. De andere bands en de rest van het oude account blijven waar ze zijn.` });
  if (ok !== true) return;
  const r = await api<Reclaim>('POST', `/api/members/${m.id}/reclaim`);
  if (!r.ok) { toast(r.status === 409 ? `Voor ${m.name} loopt al een terugkoppeling.` : r.status === 429 ? 'Deze week zijn er al drie gestart. Probeer het later.' : 'Starten lukte niet.', 6000, 'shake'); return }
  if (r.j.code) codes.set(r.j.id, r.j.code);
  toast(r.j.code ? `Code klaar voor ${m.name}.` : 'Gestart. Een tweede lid moet nu goedkeuren (onder Leden).', 6000, 'nod');
  await refreshReclaims();
  document.querySelector(`[data-reclaim="${r.j.id}"]`)?.scrollIntoView({ block: 'nearest' });
}

// ---------- "Vraag je plek terug": after a band moved your seat, each other band decides ----------

interface OtherSeat { band: number; name: string; member: string; reclaim?: Reclaim }
let seats: OtherSeat[] = [];
const SEAT_STATE: Record<string, string> = { approving: 'Gevraagd: wacht op de leden van die band', waiting: 'Goedgekeurd: na 72 uur is je plek terug', done: 'Terug', cancelled: 'Gestopt', expired: 'Verlopen' };

function seatsHtml() {
  if (!seats.length) return '';
  return `<section class="otherseats" aria-labelledby="otherSeatsH"><h3 id="otherSeatsH">${icon('users')} Je andere bands</h3>
    <p class="small">Je oude account zat ook in deze bands. Een band zet alleen zijn eigen plek over, dus elke band beslist zelf: vraag het hieronder, de leden van die band keuren het goed en daarna wacht het 72 uur. Je oude account wordt nooit door een band overgezet; dat krijg je terug met je passkey, e-mail of herstelcode (Ik → Instellingen → Account → Ik had al een account).</p>
    ${seats.map(s => {
      const r = s.reclaim, open = r && ['approving', 'waiting'].includes(r.state);
      return `<div class="grant" data-seat="${s.band}"><div><b>${esc(s.name)}</b><span class="small">Als ${esc(s.member)}${r ? ' · ' + (SEAT_STATE[r.state] ?? r.state) + (r.state === 'waiting' && r.due ? ' (' + esc(when(r.due)) + ')' : '') : ''}</span></div>
        ${open ? '' : `<button class="sm pri" data-askseat="${s.band}">Vraag je plek terug</button>`}</div>`;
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
    const ok = await modal({ title: `Je plek in ${s.name} terugvragen?`, icon: 'users', ok: 'Vragen',
      note: `De leden van <b>${esc(s.name)}</b> krijgen je vraag. Keuren ze het goed, dan wacht het 72 uur en krijgt je oude account een melding. Daarna is de plek van <b>${esc(s.member)}</b> in ${esc(s.name)} weer van jou. Je oude account zelf gaat niet mee.` });
    if (ok !== true) return;
    b.disabled = true;
    const r = await api<Reclaim>('POST', `/api/reclaim/others/${s.band}/ask`);
    b.disabled = false;
    if (!r.ok) { toast(r.status === 409 ? (r.j?.no_lids ? `In ${s.name} is niemand die het kan goedkeuren.` : 'Dat loopt al.') : r.status === 429 ? 'Die band heeft deze week al drie keer teruggekoppeld. Probeer het later.' : 'Vragen lukte niet.', 6000, 'shake'); return }
    toast(`Gevraagd. De leden van ${s.name} krijgen een melding.`, 6000, 'nod');
    refreshOtherSeats();
  });
  onLive(e => { if (e.type === 'changed' && (e.topic === 'security' || e.topic === 'bands') && document.getElementById('otherSeats')?.isConnected) refreshOtherSeats() });
  onLive(e => { if (e.type === 'changed' && (e.topic === 'security' || e.topic === 'members') && document.getElementById('reclaims')?.isConnected) refreshReclaims() });
  document.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('#reclaims button');
    if (!b) return;
    const box = document.getElementById('reclaims')!;
    if (b.dataset.rccopy) { toast(await copy(codes.get(+b.dataset.rccopy) ?? '') ? 'Code gekopieerd.' : 'Kopiëren lukte niet.'); return }
    const id = +(b.dataset.rcok ?? b.dataset.rccode ?? b.dataset.rcstop ?? 0);
    if (!id) return;
    if (b.dataset.rcstop && !b.dataset.armed) {
      b.dataset.armed = '1'; b.textContent = 'Echt stoppen?';
      setTimeout(() => { if (b.dataset.armed) { delete b.dataset.armed; b.textContent = 'Stoppen' } }, 4000);
      return;
    }
    b.disabled = true;
    const path = b.dataset.rcok ? 'approve' : b.dataset.rccode ? 'code' : 'cancel';
    const r = await api<Reclaim>('POST', `/api/reclaims/${id}/${path}`);
    b.disabled = false;
    if (!r.ok) { toast(r.status === 409 ? 'Dat is al gebeurd.' : 'Dat lukte niet.', 5000, 'shake'); refreshReclaims(); return }
    if (r.j?.code) codes.set(id, r.j.code);
    if (path === 'cancel') codes.delete(id);
    toast(path === 'cancel' ? 'Gestopt.' : r.j?.code ? 'Code klaar.' : r.j?.state === 'waiting' ? 'Goedgekeurd. Over 72 uur gaat de plek over, tenzij iemand het stopt.' : 'Goedgekeurd. Wacht op het volgende lid.', 4000, 'nod');
    delete box.dataset.html;
    refreshReclaims();
  });
}
