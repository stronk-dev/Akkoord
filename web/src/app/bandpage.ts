// The band page (DESIGN §6.5): Band → Profiel, under the members. A lid sets
// region, genres and links (plain links, never fetched or embedded), picks
// confirmed gigs and published takes for it, and may switch on the public
// page at /p/{slug} (off by default) with exactly what it shows. A take goes
// Openbaar only as the band's own work, with a warning that sung words are
// audible; everything is revocable here at any time. Every member decides
// for themselves whether their name is on the public page.

import { $, api, esc, toast, tier, app } from './core.ts';
import { icon } from './icons.ts';
import { regionOptions, regionName } from './regions.ts';

interface Links { spotify?: string; bandcamp?: string; youtube?: string; instagram?: string; website?: string }
interface PublicPage { on: boolean; slug?: string; bio: boolean; links: boolean; logo: boolean; gigs: boolean; takes: boolean; indexable: boolean }
interface Page { region: string; genres: string[]; links: Links; public: PublicPage }
interface Gig { event: number; day: string; part: string; start?: string; place?: string; shared: boolean; public: boolean }
interface Take { id: number; name: string; day: string; pinned: boolean; public: boolean; own_work: boolean }
interface Doc { page: Page; gigs: Gig[]; takes: Take[]; names: { member: number; name: string }[]; my_name: boolean; public_allowed: boolean; public_refused: string; public_url?: string }

export const LINKS: [keyof Links, string, string][] = [
  ['spotify', 'Spotify', 'https://open.spotify.com/artist/…'], ['bandcamp', 'Bandcamp', 'https://jullieband.bandcamp.com'],
  ['youtube', 'YouTube', 'https://www.youtube.com/@…'], ['instagram', 'Instagram', 'https://www.instagram.com/…'], ['website', 'Website', 'https://…'],
];
const SHOW: [keyof PublicPage, string][] = [['bio', 'Over de band'], ['logo', 'Logo'], ['links', 'Links'], ['gigs', 'Optredens die openbaar zijn (met een .ics)'], ['takes', 'Takes die Openbaar zijn']];

let doc: Doc | null = null;
let asking = 0; // the take whose "Openbaar" is being confirmed

const day = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

/** The band's region, genres and links as one line of HTML (the band header). */
export function pageFacts(p: Page | null) {
  if (!p) return '';
  const meta = [regionName(p.region), p.genres.join(', ')].filter(Boolean).join(' · ');
  const links = LINKS.filter(([k]) => p.links[k]).map(([k, label]) => `<a href="${esc(p.links[k])}" target="_blank" rel="noopener nofollow" data-band-link>${esc(label)}</a>`).join(' · ');
  return [meta && `<span class="small">${esc(meta)}</span>`, links && `<span class="small bplinks">${links}</span>`].filter(Boolean).join('<br>');
}

export async function showBandPage(el: HTMLElement) {
  const r = await api<Doc>('GET', '/api/band/page', undefined, true);
  if (!r.ok) { el.innerHTML = ''; doc = null; fillFacts(); return }
  doc = r.j;
  draw(el);
  fillFacts();
}

/** The band header's slot: region, genres and links. */
export function fillFacts() {
  const slot = document.querySelector<HTMLElement>('#bHeadBox [data-slot="directory"]');
  if (!slot) return;
  const h = pageFacts(doc?.page ?? null);
  if (slot.dataset.html !== h) { slot.dataset.html = h; slot.innerHTML = h }
  slot.hidden = !h;
}

function draw(el: HTMLElement) {
  const d = doc!, p = d.page, lid = tier() === 'lid';
  const gigs = d.gigs.length ? `<ul class="bplist" id="bpGigs">${d.gigs.map(g => `<li data-gig="${g.event}"><span class="grow"><b>${esc(day(g.day))}</b> · ${esc(g.start || g.part)}${g.place ? `<br><span class="small">${esc(g.place)}</span>` : ''}</span>
      <label class="small"><input type="checkbox" data-bp="gshare"${g.shared ? ' checked' : ''}${lid ? '' : ' disabled'}> Op de bandpagina</label>
      <label class="small"><input type="checkbox" data-bp="gpub"${g.public ? ' checked' : ''}${lid ? '' : ' disabled'}> Openbaar</label></li>`).join('')}</ul>`
    : '<p class="small">Geen bevestigde optredens in de planner.</p>';
  const takes = d.takes.length ? `<ul class="bplist" id="bpTakes">${d.takes.map(t => `<li data-take="${t.id}"><span class="grow"><b>${esc(t.name)}</b> <span class="small">${esc(day(t.day))}</span></span>
      <label class="small" data-tip="Andere bands (ingelogd) kunnen hem afspelen op jullie bandpagina"><input type="checkbox" data-bp="pin"${t.pinned ? ' checked' : ''}${lid ? '' : ' disabled'}> Vastgepind</label>
      <label class="small"><input type="checkbox" data-bp="tpub"${t.public ? ' checked' : ''}${lid ? '' : ' disabled'}> Openbaar</label>
      ${asking === t.id ? `<div class="bpask" id="bpAsk"><p>${icon('warn')} <b>Openbaar</b> betekent: iedereen met de link kan deze take afspelen, ook zonder account. Gezongen woorden zijn te horen. Je kunt het altijd weer uitzetten.</p>
        <label class="check"><input type="checkbox" id="bpOwn"><span>Eigen werk / we mogen dit delen<span class="small">Geen cover zonder toestemming.</span></span></label>
        <div class="row"><button class="sm pri" data-bp="pubok">Openbaar maken</button><button class="sm" data-bp="pubno">Annuleren</button></div></div>` : ''}</li>`).join('')}</ul>`
    : '<p class="small">Nog geen gepubliceerde takes.</p>';
  const pub = !d.public_allowed ? `<p class="small" id="bpOff">${icon('lock')} ${d.public_refused === 'plan' ? 'Jullie plan heeft geen openbare bandpagina.' : 'Openbare bandpagina’s staan op deze server uit.'}</p>`
    : `<label class="check"><input type="checkbox" id="bpOn"${p.public.on ? ' checked' : ''}${lid ? '' : ' disabled'}><span>Openbare bandpagina<span class="small">Voor mensen zonder account, op een eigen adres. Nooit teksten, akkoorden, setlijsten of namen van leden (behalve wie dat zelf aanzet).</span></span></label>
      ${p.public.on ? `<p id="bpUrl">${d.public_url ? `<a href="${esc(d.public_url)}" target="_blank" rel="noopener" data-band-link>${icon('open')} ${esc(location.origin + d.public_url)}</a>` : ''}</p>
      <fieldset class="bpshow"><legend class="small">Wat staat erop</legend>${SHOW.map(([k, l]) => `<label class="check"><input type="checkbox" data-show="${k}"${p.public[k] ? ' checked' : ''}${lid ? '' : ' disabled'}><span>${esc(l)}</span></label>`).join('')}
        <label class="check"><input type="checkbox" data-show="indexable"${p.public.indexable ? ' checked' : ''}${lid ? '' : ' disabled'}><span>Vindbaar voor zoekmachines<span class="small">Uit: de pagina vraagt zoekmachines hem over te slaan.</span></span></label></fieldset>` : ''}`;
  el.innerHTML = `<h3>${icon('globe')} Bandpagina</h3>
    <p class="small">Wat andere bands op deze server zien als jullie in de bandgids staan of een ruimte delen. ${lid ? '' : 'Alleen leden passen dit aan.'}</p>
    <form id="bpForm" class="form">
      <label class="field"><span>Regio</span><select name="region"${lid ? '' : ' disabled'}>${regionOptions(p.region)}</select></label>
      <label class="field"><span>Genres</span><input name="genres" maxlength="200" value="${esc(p.genres.join(', '))}" placeholder="bv. folk, americana"${lid ? '' : ' disabled'}></label>
      ${LINKS.map(([k, label, ph]) => `<label class="field"><span>${label}</span><input name="${k}" type="url" maxlength="500" value="${esc(p.links[k] ?? '')}" placeholder="${esc(ph)}"${lid ? '' : ' disabled'}></label>`).join('')}
      <p class="small">Gewone links: Akkoord haalt er niets op en sluit niets in.</p>
      ${lid ? `<div class="actions"><button class="pri">${icon('check')} Bewaren</button></div>` : ''}
    </form>
    <h3>Optredens op de bandpagina</h3>${gigs}
    <h3>Takes op de bandpagina</h3>${takes}
    <h3>Openbaar</h3>${pub}
    <label class="check" id="bpMine"><input type="checkbox" id="bpName"${d.my_name ? ' checked' : ''}><span>Mijn naam${app.me ? ` (${esc(app.me.name)})` : ''} op de openbare pagina<span class="small">Alleen jij zet dit aan of uit, met je rollen erbij.</span></span></label>`;
}

async function savePage(patch: Partial<Page> & { public?: PublicPage }) {
  const p = { ...doc!.page, ...patch };
  const r = await api('PUT', '/api/band/page', p);
  if (!r.ok) {
    toast(r.j?.link ? `Die ${r.j.link}-link klopt niet.` : r.status === 403 ? 'Openbare pagina’s mogen hier niet.' : 'Bewaren lukte niet.', 5000, 'shake');
    return false;
  }
  return true;
}

export function initBandPage(el: HTMLElement) {
  const reload = () => showBandPage(el);
  el.addEventListener('submit', async e => {
    const f = e.target as HTMLFormElement;
    if (f.id !== 'bpForm') return;
    e.preventDefault();
    const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
    const links: Links = {};
    for (const [k] of LINKS) links[k] = v(k);
    if (await savePage({ region: v('region'), genres: v('genres').split(',').map(x => x.trim()).filter(Boolean), links })) { toast('Bandpagina bewaard.', 3000, 'nod'); reload() }
  });
  el.addEventListener('change', async e => {
    const t = e.target as HTMLInputElement, d = doc;
    if (!d) return;
    if (t.id === 'bpName') {
      const r = await api('PUT', '/api/band/page/name', { on: t.checked });
      if (!r.ok) { t.checked = !t.checked; toast('Lukte niet.') } else toast(t.checked ? 'Je naam staat op de openbare pagina.' : 'Je naam staat er niet meer op.', 3000);
      return;
    }
    if (t.id === 'bpOn' || t.dataset.show) {
      const pub = { ...d.page.public };
      if (t.id === 'bpOn') pub.on = t.checked; else (pub as any)[t.dataset.show!] = t.checked;
      if (await savePage({ public: pub })) { if (t.id === 'bpOn') toast(t.checked ? 'De openbare bandpagina staat aan.' : 'De openbare bandpagina staat uit.', 4000, 'nod'); reload() } else t.checked = !t.checked;
      return;
    }
    const gig = t.closest<HTMLElement>('[data-gig]');
    if (gig && (t.dataset.bp === 'gshare' || t.dataset.bp === 'gpub')) {
      const other = gig.querySelector<HTMLInputElement>(t.dataset.bp === 'gshare' ? '[data-bp=gpub]' : '[data-bp=gshare]')!.checked;
      const shared = t.dataset.bp === 'gshare' ? t.checked : t.checked || other, pub = t.dataset.bp === 'gpub' ? t.checked : t.checked && other;
      const r = await api('PUT', `/api/band/page/gigs/${gig.dataset.gig}`, { shared, public: pub });
      if (!r.ok) toast('Lukte niet.', 4000, 'shake');
      reload();
      return;
    }
    const tk = t.closest<HTMLElement>('[data-take]');
    if (tk && (t.dataset.bp === 'pin' || t.dataset.bp === 'tpub')) {
      const x = { id: +tk.dataset.take! };
      if (t.dataset.bp === 'tpub' && t.checked) { t.checked = false; asking = x.id; draw(el); return } // confirm first
      const body = t.dataset.bp === 'pin' ? { pinned: t.checked } : { public: false };
      const r = await api('PUT', `/api/band/page/takes/${x.id}`, body);
      if (!r.ok) toast('Lukte niet.', 4000, 'shake'); else if (t.dataset.bp === 'tpub') toast('Niet meer openbaar. De link werkt niet meer.', 4000);
      reload();
    }
  });
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-bp=pubok],[data-bp=pubno]');
    if (!b || !doc) return;
    e.preventDefault();
    if (b.dataset.bp === 'pubno') { asking = 0; draw(el); return }
    if (!$<HTMLInputElement>('bpOwn').checked) { toast('Vink eerst aan dat het eigen werk is (of dat jullie het mogen delen).', 5000, 'shake'); return }
    const x = { id: asking };
    const r = await api('PUT', `/api/band/page/takes/${x.id}`, { public: true, own_work: true });
    asking = 0;
    toast(r.ok ? 'Openbaar. Uitzetten kan altijd.' : 'Lukte niet.', 4000, r.ok ? 'nod' : 'shake');
    reload();
  });
}
