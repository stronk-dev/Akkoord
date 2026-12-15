// Band access, pairing and revocable collection links.
// Band → Leden shows people asking to join and makes invites; Band →
// Bandinstellingen lists the active links; Ik → Account pairs your own devices.
import { $, api, app, arm, copy, esc, on, toast, onCtx } from './core.ts';
import { pairCode, grouped } from './login.ts';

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
  const pc = pairCode(value);
  if (pc) return '/d/' + pc;
  if (/^[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+$/.test(s)) return '/s/' + s;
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
  if (!who) return;
  const seq = ++current;
  const r = await api<Request[]>('GET', '/api/requests');
  if (seq !== current || app.me?.id !== who.id || !r.ok) return;
  const badge = $('requestBadge');
  badge.hidden = !r.j.length;
  badge.textContent = String(r.j.length);
  const ids = r.j.map(v => v.id).join(',');
  const dev = r.j.filter(q => q.device), join = r.j.filter(q => !q.device);
  if (ids && ids !== last && !(dev.length ? mine() : open()))
    toast(dev.length && !join.length ? 'Iemand wil een apparaat aan jouw account koppelen. Open Account (je foto rechtsboven) om het nummer te controleren.' : 'Nieuwe aanvraag. Open Band → Leden om de code te controleren.', 6500, 'nod');
  last = ids;
  const render = (box: HTMLElement | null, qs: Request[], title: string) => {
    if (!box) return;
    box.hidden = !qs.length;
    changed(box, qs.length ? `<h3>${title}</h3><p class="small">Vergelijk het nummer met de aanvrager. Alleen bij hetzelfde nummer geef je toegang.</p>` + qs.map(q =>
      `<div class="grant"><div><b>${q.device ? 'Je eigen apparaat koppelen' : esc(q.name) + ' wil meespelen'}</b>
        <span class="small">Geldig tot ${time(q.expires)}</span></div><strong class="plate">${esc(q.check)}</strong>
        <div class="row"><button class="pri" data-allow="${q.id}">${q.device ? 'Koppelen' : 'Toelaten'}</button>
        <button data-deny="${q.id}">Weigeren</button></div></div>`).join('') : '');
  };
  if (mine()) render(document.getElementById('devRequests'), dev, 'Apparaat koppelen');
  if (!open()) return;
  render(document.getElementById('requests'), join, 'Aanvragen');
  const n = document.getElementById('bReqN');
  if (n) { n.hidden = !join.length; n.textContent = String(join.length) }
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

async function makeLink(button: HTMLButtonElement, device: boolean) {
  const me = app.me;
  button.disabled = true;
  const r = await api('POST', device ? '/api/devices' : '/api/invites');
  button.disabled = false;
  if (!me || me.id !== app.me?.id || !button.isConnected) return;
  if (!r.ok) { toast('Link maken lukte niet.', 4000, 'shake'); return }
  const url = location.origin + r.j.path;
  const holder = $(device ? 'devMsg' : 'bMsg');
  const copied = await copy(url);
  ++current;
  holder.hidden = false;
  holder.innerHTML = (device ? `<div class="pairCode" id="devCode">${esc(grouped(r.j.token))}</div>
    <span class="small">Typ deze code op je andere apparaat in het vak <b>Inloggen</b> (staat op elke pagina zolang je niet bent ingelogd). Eén keer geldig, 5 minuten. Je komt daar binnen in al je bands.</span>` : `<strong class="plate">${esc(r.j.token)}</strong>
    <span class="small">14 dagen geldig. Een bandlid moet elke aanvraag goedkeuren.</span>`) + `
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

export function initAccess(refreshMembers: () => void) {
  const root = $('bBand');
  // Right click (long press) on a link: copy its reference, or revoke it.
  onCtx(root, t => {
    const g = t.closest<HTMLElement>('[data-link]'), l = g && linkList.find(x => x.ref === g.dataset.link);
    if (!g || !l) return null;
    const btn = g.querySelector<HTMLElement>('[data-revoke]')!;
    return [{ label: `${types[l.kind]}${l.name ? ' · ' + l.name : ''}` }, '-',
      { label: 'Kenmerk kopiëren', icon: 'copy', hint: 'De link zelf is alleen te zien bij het maken', run: async () => toast(await copy(l.ref.slice(0, 4)) ? 'Kenmerk gekopieerd.' : 'Kopiëren lukte niet.') },
      { label: 'Intrekken', icon: 'x', danger: true, hint: 'Klik daarna nog een keer op Intrekken', run: () => { revoke(btn, l.ref); btn.focus() } }];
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
    const { allow, deny, revoke: ref, b: action } = b.dataset;
    if (action === 'inv' || action === 'dev') return makeLink(b, action === 'dev');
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
  $('ikAccount').addEventListener('click', click);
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
