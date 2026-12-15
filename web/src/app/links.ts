// Band access, pairing and revocable collection links.
import { $, api, app, arm, copy, esc, on, toast } from './core.ts';

interface Request { id: number; device: boolean; name: string; check: string; expires: number }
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
  if (/^[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+$/.test(s)) return '/s/' + s;
  const band = /^([a-z0-9-]+)[/-]([a-z]+-\d\d-[a-z]+-\d\d)$/.exec(s);
  return band ? '/i/' + band[1] + '/' + band[2] : '';
}

let last = '';
let current = 0;
const open = () => $('vBand').classList.contains('active');

function changed(el: HTMLElement, html: string) {
  // Avoid replacing focused buttons on every refresh.
  if (el.dataset.rendered === html) return;
  el.dataset.rendered = html;
  el.innerHTML = html;
}

export async function refreshAccess() {
  const who = app.me;
  if (!who) return;
  const seq = ++current;
  const r = await api<Request[]>('GET', '/api/requests');
  if (seq !== current || app.me?.id !== who.id || !r.ok) return;
  const badge = $('requestBadge');
  badge.hidden = !r.j.length;
  badge.textContent = String(r.j.length);
  const ids = r.j.map(v => v.id).join(',');
  if (ids && ids !== last && !open()) toast('Nieuwe aanvraag. Open Band om de code te controleren.', 6500, 'nod');
  last = ids;
  if (!open()) return;
  const box = document.getElementById('requests');
  if (!box) return;
  box.hidden = !ids;
  changed(box, ids ? `<h3>Aanvragen</h3><p class="small">Vergelijk het nummer met de aanvrager. Alleen bij hetzelfde nummer geef je toegang.</p>` + r.j.map(q =>
    `<div class="grant"><div><b>${q.device ? 'Je eigen apparaat koppelen' : esc(q.name) + ' wil meespelen'}</b>
      <span class="small">Geldig tot ${time(q.expires)}</span></div><strong class="plate">${esc(q.check)}</strong>
      <div class="row"><button class="pri" data-allow="${q.id}">${q.device ? 'Koppelen' : 'Toelaten'}</button>
      <button data-deny="${q.id}">Weigeren</button></div></div>`).join('') : '');
  const links = await api<Link[]>('GET', '/api/links');
  const list = document.getElementById('activeLinks');
  if (seq !== current || app.me?.id !== who.id || !list || !links.ok) return;
  const msg = document.getElementById('bMsg');
  if (msg?.dataset.ref && !links.j.some(l => l.ref === msg.dataset.ref)) {
    msg.hidden = true;
    msg.replaceChildren();
    delete msg.dataset.ref;
  }
  changed(list, links.j.map(l => `<div class="grant">
    <div><b>${types[l.kind]}${l.name ? ' · ' + esc(l.name) : ''}</b>
    <span class="small">${esc(l.creator || 'Beheerder')} · ${time(l.created)} · ${esc(l.ref.slice(0, 4))}</span>
    <span class="small">${l.expires ? 'Tot ' + time(l.expires) : 'Geen einddatum'}${l.kind === 'invite' ? ' · ' + l.uses + '× gebruikt' : ''}</span></div>
    <button class="sm" data-revoke="${esc(l.ref)}">Intrekken</button></div>`).join('') || '<span class="small">Geen actieve links.</span>');
}

async function makeLink(button: HTMLButtonElement, device: boolean) {
  const me = app.me;
  button.disabled = true;
  const r = await api('POST', device ? '/api/devices' : '/api/invites');
  button.disabled = false;
  if (!me || me.id !== app.me?.id || !button.isConnected) return;
  if (!r.ok) { toast('Link maken lukte niet.', 4000, 'shake'); return }
  const url = location.origin + r.j.path;
  const holder = $('bMsg');
  const copied = await copy(url);
  ++current;
  holder.hidden = false;
  holder.innerHTML = `<strong class="plate">${esc(r.j.token)}</strong>
    <span class="small">${device ? 'Eén keer geldig, 5 minuten. Bevestig hier het nummer van je andere apparaat.' : '14 dagen geldig. Een bandlid moet elke aanvraag goedkeuren.'}</span>
    <a class="small" href="${esc(r.j.path)}">${esc(url)}</a>
    <div class="row"><button class="sm" data-copy-link>${copied ? 'Link gekopieerd' : 'Link kopiëren'}</button>
    <span class="small">Kenmerk ${esc(r.j.ref.slice(0, 4))}</span></div>`;
  holder.querySelector('button')!.onclick = async () => {
    toast(await copy(url) ? 'Link gekopieerd.' : 'Kopieer de link hierboven.');
  };
  holder.dataset.ref = r.j.ref;
  refreshAccess();
}

export function initAccess(refreshMembers: () => void) {
  const root = $('bBand');
  root.addEventListener('submit', e => {
    if ((e.target as HTMLElement).id !== 'codeForm') return;
    e.preventDefault();
    const path = codePath($<HTMLInputElement>('linkCode').value);
    if (path) location.assign(path);
    else toast('Controleer de code. Gebruik bij een uitnodiging ook de bandnaam.', 6000, 'shake');
  });
  root.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const { allow, deny, revoke, b: action } = b.dataset;
    if (action === 'inv' || action === 'dev') return makeLink(b, action === 'dev');
    if (allow || deny) {
      b.disabled = true;
      const r = await api('POST', '/api/requests/' + (allow || deny), { approve: !!allow });
      b.disabled = false;
      toast(r.ok ? (allow ? 'Goedgekeurd. De aanvrager kan nu inloggen.' : 'Aanvraag geweigerd.') : 'Controleer of de aanvraag nog actief is.');
      refreshAccess();
    }
    if (revoke) arm(b, 'Echt intrekken?', async () => {
      const r = await api('DELETE', '/api/links/' + revoke);
      const msg = document.getElementById('bMsg');
      if (msg && msg.dataset.ref === revoke) { msg.hidden = true; msg.replaceChildren() }
      toast(r.ok ? 'Link ingetrokken.' : 'Intrekken lukte niet.');
      refreshAccess();
    });
  });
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
